import { createInterface } from 'node:readline';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createStudioRuntime } from './core/runtime.mjs';
import { flattenRows } from './core/scenario-model.mjs';
import { validateViewerRows, viewerRows } from './core/schema.mjs';
import { ConflictError } from './core/project-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'shinycommu-maker', version: '2.0.0' };

export const MCP_TOOLS = [
  {
    name: 'studio_list_projects',
    description: '列出 シャニマスコミュ制作器（ShinyCommu Maker）中所有已保存的剧情工程（含 id、标题、revision、幕数、总行数与更新时间）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'studio_get_project',
    description: '读取工程元信息、分幕大纲、角色表、自制媒体清单，以及按幕或行范围分页的事件行（含稳定 uid）。',
    inputSchema: {
      type: 'object',
      required: ['projectId'],
      properties: {
        projectId: { type: 'string', description: '工程 ID' },
        actId: { type: 'string', description: '可选：仅返回指定幕的行' },
        offset: { type: 'integer', minimum: 0, description: '行分页起始偏移（默认 0）' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: '最多返回行数（默认 60；传 0 时仅返回大纲）' },
        outlineOnly: { type: 'boolean', description: '为 true 时仅返回分幕大纲与统计，不返回逐行明细' },
      },
    },
  },
  {
    name: 'studio_search_assets',
    description: '按中文关键词、分类、时段、情绪或角色名检索本地游戏资产（bg/bgm/se/spine/anim_combos/fg/text_frame/card_icon/still）及工程自定义音频；也可读取指定 Spine 的真实动作列表。',
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['bg', 'bgm', 'se', 'spine', 'anim_combos', 'spine_anims', 'fg', 'text_frame', 'card_icon', 'still'] },
        query: { type: 'string', description: '中文/日文曲名/乐器/ID 搜索词（空格分词）' },
        kind: { type: 'string', enum: ['music', 'ambient', 'special', 'custom', 'unclassified'], description: 'BGM 大类筛选：music（旋律配乐）、ambient（环境循环音）、special（静音/现场/特殊）、custom（工程自制）、unclassified（未标注）' },
        category: { type: 'string', description: '分类筛选（BG 场景 / SE 类别 / BGM 情绪或环境场景分类）' },
        timeOfDay: { type: 'string', description: 'BG 时段（day/sunset/night 等）' },
        emotion: { type: 'string', description: 'BGM 情绪/分类筛选（兼容旧参数，可与 category 互换）' },
        tempo: { type: 'string', enum: ['slow', 'medium', 'fast', 'free'], description: 'BGM 节奏速度筛选（仅 music）' },
        intro: { type: 'string', enum: ['soft_fade', 'direct', 'strong'], description: 'BGM 起手方式筛选（soft_fade 柔入适合 L-Cut、direct 平稳直入、strong 强起）' },
        character: { type: 'string', description: '角色键或中文名（如 mano / nichika / 樱木真乃）' },
        unit: { type: 'string', description: 'Spine 283 组合筛选（如 illumination_stars / shhis 等）' },
        spineKey: { type: 'string', description: 'type=spine_anims 时传入 type/category/id（如 characters/stand/024）' },
        projectId: { type: 'string', description: '可选：把该工程的自定义 BGM/SE 置顶纳入检索' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        offset: { type: 'integer', minimum: 0 },
      },
    },
  },
  {
    name: 'studio_create_or_import',
    description: '新建空白工程，或从本地文件路径导入官方/Viewer 剧情 JSON 数组或旧版 .scpack 目录（无损保留配音/自定义 BGM/SE 与计时）。',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['create', 'import_json', 'import_scpack'], default: 'create' },
        projectId: { type: 'string', description: '可选：自定义工程 ID（字母数字下划线连字符）' },
        title: { type: 'string', description: '作品标题' },
        jsonPath: { type: 'string', description: 'mode=import_json 时的本地 JSON 文件路径' },
        scpackDir: { type: 'string', description: 'mode=import_scpack 时的本地 .scpack 目录路径' },
        groupByBeat: { type: 'boolean', description: '导入 .scpack 时是否按 x-beatTitle 自动分幕（默认 true）' },
      },
    },
  },
  {
    name: 'studio_mutate_rows',
    description: '按稳定 uid 原子批量修改工程（insert/update/batch_update/delete/move/merge/split/add_act/rename_act/delete_act/reorder_act/upsert_cast/update_settings[含 chapterPopup 开场章节弹窗]/update_title）。强制校验 expectedRevision 并在写入前自动保存可回滚快照。',
    inputSchema: {
      type: 'object',
      required: ['projectId', 'expectedRevision', 'operations'],
      properties: {
        projectId: { type: 'string' },
        expectedRevision: { type: 'integer', description: '上次读取到的工程 revision（防覆盖冲突）' },
        reason: { type: 'string', description: '快照备注，例如「修正 132-134 背景与立绘」' },
        dryRun: { type: 'boolean', description: '为 true 时仅预览变更摘要而不落盘' },
        operations: {
          type: 'array',
          minItems: 1,
          items: { type: 'object' },
        },
      },
    },
  },
  {
    name: 'studio_attach_media',
    description: '从本机文件路径导入单条或批量 voice/bgm/se 音频（自动 M4A 直通或 PyAV 转码并测时长），并按 uid 绑定到对应事件行（自动留快照）。',
    inputSchema: {
      type: 'object',
      required: ['projectId', 'expectedRevision', 'items'],
      properties: {
        projectId: { type: 'string' },
        expectedRevision: { type: 'integer' },
        reason: { type: 'string' },
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['filePath'],
            properties: {
              kind: { type: 'string', enum: ['voice', 'bgm', 'se'], default: 'voice' },
              filePath: { type: 'string', description: '本地音频绝对路径' },
              uid: { type: 'string', description: '可选：绑定到该事件行 uid' },
              slug: { type: 'string', description: '可选：自定义短标识' },
              title: { type: 'string', description: '可选：展示名称' },
              once: { type: 'boolean', description: 'kind=bgm 时若为 true，同时给目标行写 bgmLoop: false' },
            },
          },
        },
      },
    },
  },
  {
    name: 'studio_normalize_and_lint',
    description: '执行工程静态体检（缺素材/标签/整轨 0ms 漂移/退场换景残影/单次动作口型/句末句号），并可选自动去句末「。」或按 x-slotMs 同步 Viewer autoWaitTime。',
    inputSchema: {
      type: 'object',
      required: ['projectId'],
      properties: {
        projectId: { type: 'string' },
        expectedRevision: { type: 'integer', description: '执行写入型规范化时传入' },
        stripPeriods: { type: 'boolean', description: '去除日文台词句末「。」' },
        syncTiming: { type: 'boolean', description: '按 _studio.slotMs 重算 autoWaitTime 并校验 0ms 漂移' },
        dryRun: { type: 'boolean' },
      },
    },
  },
  {
    name: 'studio_snapshots',
    description: '列出工程历史版本快照，或一键恢复到指定快照（恢复前自动先留一份安全快照）。',
    inputSchema: {
      type: 'object',
      required: ['projectId', 'action'],
      properties: {
        projectId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'create', 'restore'] },
        snapshotId: { type: 'string', description: 'action=restore 时必填' },
        expectedRevision: { type: 'integer', description: 'action=restore 时可选乐观锁' },
        reason: { type: 'string', description: 'action=create 时的快照说明' },
      },
    },
  },
  {
    name: 'studio_deliver',
    description: '将工程发布到内置 viewer/（返回可直接打开的双语 URL），或导出干净 Viewer JSON / ZIP 到指定路径。',
    inputSchema: {
      type: 'object',
      required: ['projectId', 'target'],
      properties: {
        projectId: { type: 'string' },
        target: { type: 'string', enum: ['publish_viewer', 'export_zip', 'export_json'] },
        previewMode: { type: 'string', enum: ['transCover', 'ja', 'cn'], default: 'transCover' },
        outputPath: { type: 'string', description: 'export_zip / export_json 时写入的目标文件路径' },
      },
    },
  },
];

function notifyHttpServer(port, event) {
  if (!port) return Promise.resolve();
  return new Promise(resolve => {
    const body = Buffer.from(JSON.stringify(event), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port: Number(port),
      path: '/api/internal/notify',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        Host: `127.0.0.1:${port}`,
      },
      timeout: 600,
    }, res => {
      res.resume();
      resolve();
    });
    req.on('error', () => resolve());
    req.on('timeout', () => { req.destroy(); resolve(); });
    req.end(body);
  });
}

export function createMcpHandler({ runtime, httpNotifyPort = null }) {
  const notify = async event => {
    if (httpNotifyPort) await notifyHttpServer(httpNotifyPort, event);
  };

  async function callTool(name, args = {}) {
    switch (name) {
      case 'studio_list_projects': {
        const projects = await runtime.listProjects();
        return { projects, count: projects.length };
      }

      case 'studio_get_project': {
        const project = await runtime.loadProject(args.projectId);
        const outline = project.acts.map((act, idx) => ({
          actIndex: idx,
          actId: act.id,
          name: act.name,
          rowCount: act.rows.length,
        }));
        const totalRows = outline.reduce((s, a) => s + a.rowCount, 0);
        const base = {
          id: project.id,
          title: project.title,
          revision: project.revision,
          updatedAt: project.updatedAt,
          settings: project.settings,
          cast: project.cast,
          mediaCounts: {
            voice: Object.keys(project.media.voice).length,
            bgm: Object.keys(project.media.bgm).length,
            se: Object.keys(project.media.se).length,
          },
          media: project.media,
          totalRows,
          acts: outline,
        };
        if (args.outlineOnly || args.limit === 0) return base;
        let flat = flattenRows(project);
        if (args.actId) flat = flat.filter(e => e.actId === args.actId);
        const offset = Math.max(0, Number(args.offset) || 0);
        const limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
        return {
          ...base,
          offset,
          limit,
          matchedRows: flat.length,
          rows: flat.slice(offset, offset + limit).map(e => ({
            flatIndex: e.flatIndex,
            actId: e.actId,
            rowIndex: e.rowIndex,
            ...e.row,
          })),
        };
      }

      case 'studio_search_assets': {
        if (args.type === 'spine_anims') {
          const parts = String(args.spineKey || '').split('/');
          if (parts.length !== 3) throw new Error('spineKey 格式需为 type/category/id');
          return runtime.catalog.getSpineAnimations(parts[0], parts[1], parts[2]);
        }
        const project = args.projectId ? await runtime.store.tryLoadProject(args.projectId) : null;
        return runtime.catalog.search({
          type: args.type,
          query: args.query || '',
          kind: args.kind || '',
          category: args.category || '',
          timeOfDay: args.timeOfDay || '',
          emotion: args.emotion || '',
          tempo: args.tempo || '',
          intro: args.intro || '',
          character: args.character || '',
          unit: args.unit || '',
          project,
          limit: args.limit || 30,
          offset: args.offset || 0,
        });
      }

      case 'studio_create_or_import': {
        const mode = args.mode || 'create';
        if (mode === 'import_scpack') {
          if (!args.scpackDir) throw new Error('import_scpack 需要 scpackDir');
          const res = await runtime.importScpackAndSave({
            scpackDir: args.scpackDir,
            projectId: args.projectId || null,
            groupByBeat: args.groupByBeat !== false,
            author: 'mcp',
          });
          await notify({ type: 'project-updated', projectId: res.project.id, revision: res.project.revision, author: 'mcp' });
          return {
            projectId: res.project.id,
            title: res.project.title,
            revision: res.project.revision,
            actCount: res.project.acts.length,
            rowCount: res.project.acts.reduce((s, a) => s + a.rows.length, 0),
            importedMedia: res.importedMedia,
            timingReport: res.timingReport,
          };
        }
        if (mode === 'import_json') {
          if (!args.jsonPath) throw new Error('import_json 需要 jsonPath');
          const { readFile } = await import('node:fs/promises');
          const raw = JSON.parse((await readFile(path.resolve(args.jsonPath), 'utf8')).replace(/^\uFEFF/, ''));
          const project = await runtime.importJsonAndSave(raw, {
            id: args.projectId,
            title: args.title || path.basename(args.jsonPath, '.json'),
            author: 'mcp',
          });
          await notify({ type: 'project-created', projectId: project.id, revision: project.revision, author: 'mcp' });
          return {
            projectId: project.id,
            title: project.title,
            revision: project.revision,
            rowCount: project.acts.reduce((s, a) => s + a.rows.length, 0),
          };
        }
        const project = await runtime.createAndSaveProject(
          { id: args.projectId, title: args.title || '未命名作品' },
          { author: 'mcp' },
        );
        await notify({ type: 'project-created', projectId: project.id, revision: project.revision, author: 'mcp' });
        return { projectId: project.id, title: project.title, revision: project.revision };
      }

      case 'studio_mutate_rows': {
        const res = await runtime.mutateProject(args.projectId, {
          expectedRevision: args.expectedRevision,
          operations: args.operations,
          reason: args.reason || 'mcp-mutate',
          author: 'mcp',
          dryRun: Boolean(args.dryRun),
        });
        if (!res.dryRun) {
          await notify({ type: 'project-updated', projectId: args.projectId, revision: res.revision, author: 'mcp', reason: args.reason || 'mcp-mutate' });
        }
        return {
          dryRun: res.dryRun,
          projectId: args.projectId,
          revision: res.revision,
          summary: res.summary,
          snapshot: res.snapshot || null,
        };
      }

      case 'studio_attach_media': {
        const current = await runtime.loadProject(args.projectId);
        if (Number(args.expectedRevision) !== current.revision) {
          throw new ConflictError(
            `工程版本冲突：期望 rev ${args.expectedRevision}，当前最新为 rev ${current.revision}`,
            { currentRevision: current.revision, expectedRevision: Number(args.expectedRevision) },
          );
        }
        const ingested = await runtime.audioIngest.ingestLocalBatch({
          projectId: args.projectId,
          items: args.items.map(it => ({
            kind: it.kind || 'voice',
            filePath: it.filePath,
            slug: it.slug || null,
            title: it.title || null,
            extra: { uid: it.uid || null, once: Boolean(it.once) },
          })),
        });

        const next = structuredClone(current);
        const ops = [];
        for (const item of ingested) {
          next.media[item.kind][item.id] = {
            title: item.title,
            durationMs: item.durationMs ?? null,
            origin: 'mcp-attach',
            ...(item.kind === 'bgm' && item.extra?.once ? { once: true } : {}),
          };
          if (item.extra?.uid) {
            const patch = { [item.kind]: item.id };
            if (item.kind === 'bgm' && item.extra.once) patch.bgmLoop = false;
            ops.push({ op: 'update', uid: item.extra.uid, patch });
          }
        }
        let finalProject = next;
        if (ops.length) {
          const { applyMutations } = await import('./core/scenario-model.mjs');
          finalProject = applyMutations(next, ops).project;
        }
        const attachReason = args.reason || `mcp-attach-media(${ingested.length})`;
        const saved = await runtime.saveProject(finalProject, {
          expectedRevision: args.expectedRevision,
          snapshotReason: attachReason,
          author: 'mcp',
        });
        await notify({ type: 'project-updated', projectId: args.projectId, revision: saved.project.revision, author: 'mcp', reason: attachReason });
        return {
          projectId: args.projectId,
          revision: saved.project.revision,
          snapshot: saved.snapshot,
          attached: ingested.map(x => ({
            id: x.id,
            kind: x.kind,
            title: x.title,
            durationMs: x.durationMs,
            boundUid: x.extra?.uid || null,
          })),
        };
      }

      case 'studio_normalize_and_lint': {
        let normalizeResult = null;
        if (args.stripPeriods || args.syncTiming) {
          normalizeResult = await runtime.normalizeProject(args.projectId, {
            expectedRevision: args.expectedRevision,
            stripPeriods: Boolean(args.stripPeriods),
            syncTiming: Boolean(args.syncTiming),
            author: 'mcp',
            dryRun: Boolean(args.dryRun),
          });
          if (!args.dryRun && normalizeResult.changed) {
            await notify({
              type: 'project-updated',
              projectId: args.projectId,
              revision: normalizeResult.project.revision,
              author: 'mcp',
              reason: 'mcp-normalize',
            });
          }
        }
        const target = normalizeResult ? normalizeResult.project : await runtime.loadProject(args.projectId);
        const lint = await runtime.lint(target);
        return {
          projectId: args.projectId,
          revision: target.revision,
          normalize: normalizeResult ? {
            dryRun: normalizeResult.dryRun,
            changed: normalizeResult.changed,
            report: normalizeResult.report,
            snapshot: normalizeResult.snapshot || null,
          } : null,
          lint,
        };
      }

      case 'studio_snapshots': {
        if (args.action === 'list') {
          return { snapshots: await runtime.listSnapshots(args.projectId) };
        }
        if (args.action === 'create') {
          const current = await runtime.loadProject(args.projectId);
          const snapshot = await runtime.store.createSnapshot(current, {
            reason: args.reason || 'mcp-manual',
            author: 'mcp',
          });
          return { snapshot };
        }
        if (args.action === 'restore') {
          if (!args.snapshotId) throw new Error('restore 需要 snapshotId');
          const res = await runtime.restoreSnapshot(args.projectId, args.snapshotId, {
            expectedRevision: args.expectedRevision,
            author: 'mcp',
          });
          await notify({ type: 'project-updated', projectId: args.projectId, revision: res.project.revision, author: 'mcp', reason: `mcp-restore(${args.snapshotId})` });
          return {
            projectId: args.projectId,
            revision: res.project.revision,
            restoredFrom: res.restoredFrom,
            safetySnapshot: res.safetySnapshot,
          };
        }
        throw new Error(`不支持的快照动作：${args.action}`);
      }

      case 'studio_deliver': {
        const project = await runtime.loadProject(args.projectId);
        if (args.target === 'publish_viewer') {
          return runtime.publish(project, { previewMode: args.previewMode || project.settings?.previewMode || 'transCover' });
        }
        if (args.target === 'export_zip') {
          const { zip, entryNames } = await runtime.exportZip(project);
          if (!args.outputPath) throw new Error('export_zip 需要 outputPath');
          const dest = path.resolve(args.outputPath);
          await writeFile(dest, zip);
          return { outputPath: dest, bytes: zip.length, entryNames };
        }
        if (args.target === 'export_json') {
          const rows = validateViewerRows(viewerRows(project));
          if (!args.outputPath) throw new Error('export_json 需要 outputPath');
          const dest = path.resolve(args.outputPath);
          const text = JSON.stringify(rows, null, 2) + '\n';
          await writeFile(dest, text, 'utf8');
          return { outputPath: dest, trackCount: rows.length };
        }
        throw new Error(`不支持的交付目标：${args.target}`);
      }

      default:
        throw new Error(`未知工具：${name}`);
    }
  }

  return async function handleJsonRpc(msg) {
    if (!msg || typeof msg !== 'object') return null;
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
          },
        };
      }
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
      }
      if (method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: [] } };
      }
      if (method === 'prompts/list') {
        return { jsonrpc: '2.0', id, result: { prompts: [] } };
      }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const data = await callTool(toolName, toolArgs);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
              structuredContent: data,
              isError: false,
            },
          };
        } catch (err) {
          const errPayload = {
            error: err.message,
            ...(err instanceof ConflictError ? {
              code: 'REVISION_CONFLICT',
              currentRevision: err.currentRevision,
              expectedRevision: err.expectedRevision,
            } : {}),
          };
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(errPayload, null, 2) }],
              isError: true,
            },
          };
        }
      }
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err.message || 'Internal error' },
      };
    }
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const envAssets = (process.env.STUDIO_ASSETS || '').split(path.delimiter).map(s => s.trim()).filter(Boolean);
  const { values } = parseArgs({
    options: {
      data: { type: 'string', default: process.env.STUDIO_DATA || path.join(__dirname, '.data') },
      viewer: { type: 'string', default: process.env.STUDIO_VIEWER || path.join(__dirname, 'viewer') },
      assets: { type: 'string', multiple: true, default: envAssets },
      ffmpeg: { type: 'string', default: process.env.STUDIO_FFMPEG || '' },
      python: { type: 'string', default: process.env.STUDIO_PYTHON || '' },
      'http-port': { type: 'string', default: process.env.STUDIO_PORT || '18897' },
    },
  });

  const runtime = createStudioRuntime({
    dataDir: values.data,
    viewerDir: values.viewer,
    extraAssets: values.assets,
    ffmpegPath: values.ffmpeg || null,
    pythonPath: values.python || null,
  });

  const handleJsonRpc = createMcpHandler({
    runtime,
    httpNotifyPort: Number(values['http-port']) || null,
  });

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      }) + '\n');
      return;
    }
    const response = await handleJsonRpc(msg);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  });
}
