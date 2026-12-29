import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(__dirname, '..');
const MCP_SCRIPT = path.join(STUDIO_DIR, 'mcp.mjs');
const WORKSPACE_DIR = path.resolve(STUDIO_DIR, '..', '..');
const DEFAULT_VIEWER_DIR = path.join(STUDIO_DIR, 'viewer');
const WORKSPACE_ASSETS_DIR = path.resolve(WORKSPACE_DIR, 'assets', 'enza-assets');
const MANO_SCPACK = [
  path.join(WORKSPACE_DIR, 'backups', 'legacy', 'shinycolors-story-player-and-studio-main', 'projects_workspace', 'mano_seiseki_broadcast.scpack'),
  path.join(WORKSPACE_DIR, 'tools', 'shinycolors-story-player-and-studio-main', 'projects_workspace', 'mano_seiseki_broadcast.scpack'),
].find(p => existsSync(path.join(p, 'pack.json')))
  || path.join(WORKSPACE_DIR, 'backups', 'legacy', 'shinycolors-story-player-and-studio-main', 'projects_workspace', 'mano_seiseki_broadcast.scpack');

async function resolveTestViewerDir(tmpDir) {
  const hasRealAssets = Boolean(await stat(path.join(WORKSPACE_ASSETS_DIR, 'images', 'event', 'bg')).catch(() => null));
  if (hasRealAssets && await stat(path.join(DEFAULT_VIEWER_DIR, 'index.html')).catch(() => null)) {
    return { viewerDir: DEFAULT_VIEWER_DIR, extraAssets: [], hasRealAssets: true };
  }
  const mockAssets = path.join(tmpDir, 'mock-assets');
  await mkdir(path.join(mockAssets, 'images', 'event', 'bg'), { recursive: true });
  await mkdir(path.join(mockAssets, 'sounds', 'bgm'), { recursive: true });
  await mkdir(path.join(mockAssets, 'sounds', 'se', 'event'), { recursive: true });
  await writeFile(path.join(mockAssets, 'images', 'event', 'bg', '00001.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  await writeFile(path.join(mockAssets, 'sounds', 'bgm', '001.m4a'), Buffer.from('00000018667479704d344120', 'hex'));
  await writeFile(path.join(mockAssets, 'sounds', 'se', 'event', '0182.m4a'), Buffer.from('00000018667479704d344120', 'hex'));
  return { viewerDir: DEFAULT_VIEWER_DIR, extraAssets: [mockAssets], hasRealAssets: false };
}

class McpTestClient {
  constructor(proc) {
    this.proc = proc;
    this.nextId = 1;
    this.pending = new Map();
    let buffer = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', chunk => {
      buffer += chunk;
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          entry.resolve(msg);
        }
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout for ${method}`));
      }, 30000);
      this.pending.set(id, {
        resolve: msg => { clearTimeout(timer); resolve(msg); },
      });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  async callTool(name, args = {}) {
    const resp = await this.request('tools/call', { name, arguments: args });
    assert.ok(resp.result, `Expected result from ${name}, got ${JSON.stringify(resp)}`);
    return {
      isError: resp.result.isError,
      data: resp.result.structuredContent || JSON.parse(resp.result.content[0].text),
    };
  }

  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

test('MCP stdio server: full lifecycle, conflict guard, snapshot restore, export, and SSE bridge to HTTP server', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-mcp-'));
  const { viewerDir, extraAssets, hasRealAssets } = await resolveTestViewerDir(tmpDir);
  const { server } = createStudioServer({ dataDir: tmpDir, viewerDir, extraAssets });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const mcpArgs = [MCP_SCRIPT, '--data', tmpDir, '--viewer', viewerDir, '--http-port', String(port)];
  for (const a of extraAssets) mcpArgs.push('--assets', a);
  const proc = spawn(process.execPath, mcpArgs, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const client = new McpTestClient(proc);
  const sseAbort = new AbortController();

  try {
    // 1. Initialize & list tools
    const init = await client.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'shinycommu-maker');

    const listed = await client.request('tools/list');
    assert.equal(listed.result.tools.length, 9);
    const searchTool = listed.result.tools.find(t => t.name === 'studio_search_assets');
    assert.ok(searchTool.inputSchema.properties.kind.enum.includes('unclassified'));
    assert.ok(searchTool.inputSchema.properties.unit);

    // 2. Search assets semantically via MCP
    const bgRes = await client.callTool('studio_search_assets', { type: 'bg', query: hasRealAssets ? '站前' : '00001', limit: 5 });
    assert.equal(bgRes.isError, false);
    assert.ok(bgRes.data.total > 0);

    const seRes = await client.callTool('studio_search_assets', { type: 'se', query: '震动', limit: 5 });
    assert.equal(seRes.isError, false);
    assert.ok(seRes.data.total > 0);

    const bgmRes = await client.callTool('studio_search_assets', { type: 'bgm', kind: 'music', query: '輝きはじめる', limit: 5 });
    assert.equal(bgmRes.isError, false);
    assert.ok(bgmRes.data.total > 0 && bgmRes.data.items[0].id === '001');

    // 3. Connect SSE on HTTP server to verify MCP -> HTTP live push
    const sseRes = await fetch(`${baseUrl}/api/events`, { signal: sseAbort.signal });
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // ready event

    // 4. Create project via MCP
    const created = await client.callTool('studio_create_or_import', { mode: 'create', projectId: 'mcp_story', title: 'MCP 协同测试' });
    assert.equal(created.isError, false);
    assert.equal(created.data.revision, 1);

    const sseMsg1 = decoder.decode((await reader.read()).value);
    assert.ok(sseMsg1.includes('mcp_story'));

    // 5. Read project outline + rows
    const fetched = await client.callTool('studio_get_project', { projectId: 'mcp_story' });
    const uid0 = fetched.data.rows[0].uid;

    // 6. Mutate with dryRun first, then commit
    const dry = await client.callTool('studio_mutate_rows', {
      projectId: 'mcp_story',
      expectedRevision: 1,
      dryRun: true,
      operations: [{ op: 'update', uid: uid0, patch: { bg: '00003', speaker: '真乃', text: 'おはようございます。', text_cn: '早上好' } }],
    });
    assert.equal(dry.data.dryRun, true);
    assert.equal(dry.data.revision, 1);

    const applied = await client.callTool('studio_mutate_rows', {
      projectId: 'mcp_story',
      expectedRevision: 1,
      reason: 'MCP 写入首句与章节弹窗',
      operations: [
        { op: 'update', uid: uid0, patch: { bg: '00003', speaker: '真乃', text: 'おはようございます。', text_cn: '早上好' } },
        { op: 'update_settings', patch: { chapterPopup: { enabled: true, name: '朝の挨拶', catIcon: 'idol' } } },
      ],
    });
    assert.equal(applied.isError, false);
    assert.equal(applied.data.revision, 2);
    assert.ok(applied.data.snapshot);

    // 7. Stale expectedRevision returns structured REVISION_CONFLICT error
    const conflict = await client.callTool('studio_mutate_rows', {
      projectId: 'mcp_story',
      expectedRevision: 1,
      operations: [{ op: 'update_title', title: 'conflict' }],
    });
    assert.equal(conflict.isError, true);
    assert.equal(conflict.data.code, 'REVISION_CONFLICT');
    assert.equal(conflict.data.currentRevision, 2);

    // 8. Normalize & lint via MCP
    const norm = await client.callTool('studio_normalize_and_lint', {
      projectId: 'mcp_story',
      expectedRevision: 2,
      stripPeriods: true,
    });
    assert.equal(norm.isError, false);
    assert.equal(norm.data.normalize.report.strippedPeriods, 1);
    assert.equal(norm.data.lint.errorCount, 0);

    // 9. Export JSON & ZIP via MCP
    const outJson = path.join(tmpDir, 'out.json');
    const outZip = path.join(tmpDir, 'out.zip');
    const deliveredJson = await client.callTool('studio_deliver', { projectId: 'mcp_story', target: 'export_json', outputPath: outJson });
    assert.equal(deliveredJson.isError, false);
    const parsedOut = JSON.parse(await readFile(outJson, 'utf8'));
    assert.equal(parsedOut[0].text, 'おはようございます');
    assert.equal(parsedOut[0].chapterPopup?.name, '朝の挨拶');

    const deliveredZip = await client.callTool('studio_deliver', { projectId: 'mcp_story', target: 'export_zip', outputPath: outZip });
    assert.equal(deliveredZip.isError, false);
    assert.ok(deliveredZip.data.bytes > 100);

    // 10. Snapshot list & restore via MCP
    const snaps = await client.callTool('studio_snapshots', { projectId: 'mcp_story', action: 'list' });
    assert.ok(snaps.data.snapshots.length >= 2);
    const rev1 = snaps.data.snapshots.find(s => s.revision === 1);
    const restored = await client.callTool('studio_snapshots', {
      projectId: 'mcp_story',
      action: 'restore',
      snapshotId: rev1.snapshotId,
      expectedRevision: 3,
    });
    assert.equal(restored.isError, false);
    assert.equal(restored.data.revision, 4);

    // 11. Import Mano .scpack via MCP if present
    if (await stat(path.join(MANO_SCPACK, 'pack.json')).catch(() => null)) {
      const imp = await client.callTool('studio_create_or_import', {
        mode: 'import_scpack',
        scpackDir: MANO_SCPACK,
        projectId: 'mano_via_mcp',
      });
      assert.equal(imp.isError, false);
      assert.equal(imp.data.timingReport.maxDriftMs, 0);
      assert.equal(imp.data.importedMedia.bgm, 3);
    }
  } finally {
    sseAbort.abort();
    client.close();
    server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
