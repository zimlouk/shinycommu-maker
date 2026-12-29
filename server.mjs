import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createStudioRuntime } from './core/runtime.mjs';
import { isValidImageBuffer, resolveMountedAssetFile, resolveStudioBgPath } from './core/asset-catalog.mjs';
import { ConflictError, NotFoundError, jsonBytes } from './core/project-store.mjs';
import {
  projectIdPattern,
  slugifyId,
  studioMediaPattern,
  upgradeProject,
  validateViewerRows,
  viewerRows,
} from './core/schema.mjs';
import { viewerLink } from './core/delivery.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.join(directory, 'web');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
};

function reply(res, status, value, headers = {}) {
  res.writeHead(status, {
    'Content-Type': MIME_TYPES['.json'],
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) throw Object.assign(new Error('请求体过大'), { statusCode: 413 });
  return Buffer.concat(chunks);
}

async function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  const buf = await readBody(req, maxBytes);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function isSafeRelative(relative) {
  return relative.split('/').every(part => part && !part.startsWith('.') && !/[\\:\x00-\x1f]/.test(part));
}

async function serveFile(req, res, file, extraHeaders = {}) {
  let meta;
  try {
    meta = await stat(file);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false;
    throw error;
  }
  if (!meta.isFile()) return false;

  const ext = path.extname(file).toLowerCase();
  const isCodeFile = ext === '.html' || ext === '.js' || ext === '.mjs' || ext === '.css';
  const headers = {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': isCodeFile ? 'no-store' : 'no-cache',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0;
  let end = meta.size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(end, Number(range[2]));
    } else {
      start = Math.max(0, meta.size - Number(range[2]));
    }
    if (start > end || start >= meta.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${meta.size}` }).end();
      return true;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${meta.size}`;
  }
  headers['Content-Length'] = Math.max(0, end - start + 1);
  res.writeHead(headers['Content-Range'] ? 206 : 200, headers);
  if (req.method === 'HEAD' || !meta.size) {
    res.end();
  } else {
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
  return true;
}

async function serveFromRoot(req, res, root, relative) {
  if (!isSafeRelative(relative)) return false;
  return serveFile(req, res, path.join(root, relative));
}

export function createStudioServer(options = {}) {
  const sseClients = new Set();
  const previews = new Map();

  const broadcast = event => {
    const payload = `event: change\ndata: ${JSON.stringify({ ...event, timestamp: new Date().toISOString() })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const runtime = createStudioRuntime({
    ...options,
    onChange: event => broadcast(event),
  });

  const keepalive = setInterval(() => {
    for (const client of sseClients) {
      try { client.write(': ping\n\n'); } catch { sseClients.delete(client); }
    }
  }, 25000);
  keepalive.unref();

  async function serveViewer(req, res, url, relative) {
    // Inject zero-invasion studio stage bridge ONLY in ?studioPreview=1 mode
    if ((relative === 'index.html' || relative === '') && url.searchParams.get('studioPreview') === '1') {
      const indexFile = path.join(runtime.viewerDir, 'index.html');
      let html = await readFile(indexFile, 'utf8');
      const bridgeTag = '    <script src="/studio-stage-bridge.js"></script>\n</body>';
      if (html.includes('</body>')) {
        html = html.replace('</body>', bridgeTag);
      } else {
        html += `\n<script src="/studio-stage-bridge.js"></script>\n`;
      }
      const bytes = Buffer.from(html, 'utf8');
      res.writeHead(200, {
        'Content-Type': MIME_TYPES['.html'],
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') res.end();
      else res.end(bytes);
      return true;
    }

    if (!relative.startsWith('assets/')) {
      if (relative === 'config.json') {
        if (await serveFromRoot(req, res, runtime.viewerDir, 'config.json')) return true;
        return serveFromRoot(req, res, runtime.viewerDir, 'config.example.json');
      }
      if (/^(?:[\w.-]+\.(?:html|js|css|png|json)|(?:lib|scripts)\/[\w.-]+\.js)$/.test(relative)) {
        return serveFromRoot(req, res, runtime.viewerDir, relative);
      }
      return false;
    }

    const asset = relative.slice(7);

    // Studio-managed custom Chapter Title Popup icon images
    const customPopup = /^images\/studio-popup\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,95})$/.exec(asset);
    if (customPopup) {
      const popupFile = path.join(runtime.dataDir, 'media', 'popup', customPopup[1], customPopup[2]);
      if (await serveFile(req, res, popupFile)) return true;
    }

    // In-memory live preview JSON
    const previewMatch = /^json\/studio-preview\/([a-f0-9-]{36})\.json$/.exec(asset);
    if (previewMatch) {
      const content = previews.get(previewMatch[1]);
      if (!content) return false;
      reply(res, 200, content);
      return true;
    }

    // Studio-managed custom audio (voice / bgm / se)
    const customVoice = /^sounds\/voice\/events\/(studio\/[^/]+\/[^/]+)\.m4a$/.exec(asset);
    if (customVoice && studioMediaPattern.test(customVoice[1])) {
      const resolved = await runtime.audioIngest.resolveMediaPath('voice', customVoice[1]);
      if (resolved && await serveFile(req, res, resolved)) return true;
    }
    const customBgm = /^sounds\/bgm\/(studio\/[^/]+\/[^/]+)\.m4a$/.exec(asset);
    if (customBgm && studioMediaPattern.test(customBgm[1])) {
      const resolved = await runtime.audioIngest.resolveMediaPath('bgm', customBgm[1]);
      if (resolved && await serveFile(req, res, resolved)) return true;
    }
    const customSe = /^sounds\/se\/event\/(studio\/[^/]+\/[^/]+)\.m4a$/.exec(asset);
    if (customSe && studioMediaPattern.test(customSe[1])) {
      const resolved = await runtime.audioIngest.resolveMediaPath('se', customSe[1]);
      if (resolved && await serveFile(req, res, resolved)) return true;
    }

    // Studio-managed custom background images (`studio/<projectId>/<slug>`)
    const customBg = /^images\/event\/bg\/(studio\/[^/]+\/[^/]+)\.(?:jpg|jpeg|png|webp)$/.exec(asset);
    if (customBg && studioMediaPattern.test(customBg[1])) {
      const resolved = await resolveStudioBgPath(runtime.dataDir, customBg[1]);
      if (resolved && await serveFile(req, res, resolved)) return true;
    }

    if (!/^(?:json|images|sounds|spine|fonts|particles|movies|thumbnail)\//.test(asset)) return false;
    const resolvedMountFile = await resolveMountedAssetFile(runtime.mounts, asset);
    if (resolvedMountFile && await serveFile(req, res, resolvedMountFile)) return true;
    return false;
  }

  async function serveStaticApp(req, res, pathname) {
    if (pathname === '/studio-stage-bridge.js') {
      return serveFile(req, res, path.join(webDir, 'studio-stage-bridge.js'));
    }
    if (pathname.startsWith('/web/')) {
      return serveFromRoot(req, res, webDir, pathname.slice(5));
    }
    if (pathname.startsWith('/core/')) {
      const rel = pathname.slice(6);
      if (rel === 'schema.mjs' || rel === 'scenario-model.mjs') {
        return serveFromRoot(req, res, path.join(directory, 'core'), rel);
      }
      return false;
    }
    const target = pathname === '/' || pathname === '/proto/' ? 'index.html' : pathname.slice(1);
    return serveFromRoot(req, res, webDir, target);
  }

  async function handle(req, res) {
    const host = req.headers.host;
    const sameOrigin = !req.headers.origin || req.headers.origin === `http://${host}`;
    if (!/^127\.0\.0\.1(?::\d+)?$|^localhost(?::\d+)?$/i.test(host || '') ||
        !sameOrigin || req.headers['sec-fetch-site'] === 'cross-site') {
      return reply(res, 403, { error: '仅允许本机 Studio 请求' });
    }

    const url = new URL(req.url, `http://${host}`);
    const pathname = decodeURIComponent(url.pathname);
    const isRead = req.method === 'GET' || req.method === 'HEAD';

    // 1. Viewer proxy
    if (isRead && pathname.startsWith('/viewer/')) {
      const rel = pathname.slice(8) || 'index.html';
      if (await serveViewer(req, res, url, rel)) return;
      return reply(res, 404, { error: 'Viewer 资源未找到' });
    }

    // 2. SSE live change stream
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, version: 2 })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // 3. Internal localhost notify from mcp.mjs
    if (req.method === 'POST' && pathname === '/api/internal/notify') {
      const event = await readJsonBody(req, 256 * 1024);
      broadcast({ source: 'mcp', ...event });
      return reply(res, 200, { ok: true, clients: sseClients.size });
    }

    // 4. Health & Assets APIs
    if (req.method === 'GET' && pathname === '/api/health') {
      return reply(res, 200, {
        ok: true,
        version: 2,
        pid: process.pid,
        dataDir: runtime.dataDir,
        viewerDir: runtime.viewerDir,
      });
    }

    if (req.method === 'GET' && pathname === '/api/assets') {
      return reply(res, 200, await runtime.catalog.getBasicAssets());
    }

    if (req.method === 'GET' && pathname === '/api/assets/search') {
      const projectId = url.searchParams.get('projectId');
      const project = projectId && projectIdPattern.test(projectId)
        ? await runtime.store.tryLoadProject(projectId)
        : null;
      const result = await runtime.catalog.search({
        type: url.searchParams.get('type') || 'bg',
        query: url.searchParams.get('query') ?? url.searchParams.get('q') ?? '',
        kind: url.searchParams.get('kind') || '',
        category: url.searchParams.get('category') || '',
        timeOfDay: url.searchParams.get('timeOfDay') || '',
        emotion: url.searchParams.get('emotion') || '',
        tempo: url.searchParams.get('tempo') || '',
        intro: url.searchParams.get('intro') || '',
        character: url.searchParams.get('character') || '',
        unit: url.searchParams.get('unit') || '',
        project,
        limit: Number(url.searchParams.get('limit') || 40),
        offset: Number(url.searchParams.get('offset') || 0),
      });
      return reply(res, 200, result);
    }

    if (req.method === 'GET' && pathname === '/api/assets/spine-anims') {
      const type = url.searchParams.get('type') || 'characters';
      const category = url.searchParams.get('category') || 'stand';
      const id = url.searchParams.get('id') || '';
      if (!id) return reply(res, 400, { error: '缺少 Spine id' });
      return reply(res, 200, await runtime.catalog.getSpineAnimations(type, category, id));
    }

    if (req.method === 'PUT' && pathname === '/api/assets/se-label') {
      const body = await readJsonBody(req, 64 * 1024);
      const saved = await runtime.catalog.saveCustomSeLabel(body.id, {
        label: body.label,
        category: body.category || null,
      });
      return reply(res, 200, { ok: true, ...saved });
    }

    if (req.method === 'PUT' && pathname === '/api/assets/bgm-label') {
      const body = await readJsonBody(req, 64 * 1024);
      const saved = await runtime.catalog.saveCustomBgmLabel(body.id, {
        label: body.label,
        kind: body.kind || null,
        category: body.category || null,
      });
      return reply(res, 200, { ok: true, ...saved });
    }

    // 5. Projects collection endpoints
    if (req.method === 'GET' && pathname === '/api/studio/projects') {
      return reply(res, 200, { ok: true, projects: await runtime.listProjects() });
    }

    if (req.method === 'POST' && pathname === '/api/studio/projects') {
      const payload = await readJsonBody(req);
      if (payload.scpackDir) {
        const resImport = await runtime.importScpackAndSave({
          scpackDir: payload.scpackDir,
          projectId: payload.projectId || null,
          groupByBeat: payload.groupByBeat !== false,
          author: payload.author || 'ui',
        });
        return reply(res, 201, { ok: true, ...resImport });
      }
      if (Array.isArray(payload.scenario)) {
        const project = await runtime.importJsonAndSave(payload.scenario, {
          id: payload.id,
          title: payload.title,
          author: payload.author || 'ui',
        });
        return reply(res, 201, { ok: true, project });
      }
      const project = await runtime.createAndSaveProject(payload, { author: payload.author || 'ui' });
      return reply(res, 201, { ok: true, project });
    }

    // 6. Snapshot restore route
    const restoreMatch = /^\/api\/studio\/projects\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/snapshots\/([a-zA-Z0-9._-]+)\/restore$/.exec(pathname);
    if (restoreMatch) {
      if (req.method !== 'POST') return reply(res, 405, { error: '请求方法不受支持' });
      const [, id, snapshotId] = restoreMatch;
      const body = await readJsonBody(req);
      const result = await runtime.restoreSnapshot(id, snapshotId, {
        expectedRevision: body.expectedRevision,
        author: body.author || 'ui',
      });
      return reply(res, 200, { ok: true, ...result });
    }

    // 7. Media upload route (/media/:kind or legacy /voice)
    const mediaMatch = /^\/api\/studio\/projects\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/(?:media\/(voice|bgm|se)|(voice))$/.exec(pathname);
    if (mediaMatch) {
      if (req.method !== 'POST') return reply(res, 405, { error: '请求方法不受支持' });
      const id = mediaMatch[1];
      const kind = mediaMatch[2] || 'voice';
      const ext = String(req.headers['x-audio-extension'] || '').toLowerCase();
      const rawFilename = decodeURIComponent(String(req.headers['x-audio-filename'] || `upload${ext || '.m4a'}`));
      const title = req.headers['x-audio-title'] ? decodeURIComponent(String(req.headers['x-audio-title'])) : null;
      const slug = req.headers['x-audio-slug'] ? String(req.headers['x-audio-slug']) : null;
      const buffer = await readBody(req, 80 * 1024 * 1024);
      const ingested = await runtime.audioIngest.ingestBuffer({
        projectId: id,
        kind,
        buffer,
        filename: rawFilename.endsWith(ext) ? rawFilename : `${rawFilename}${ext}`,
        slug,
        title,
      });
      return reply(res, 201, {
        ok: true,
        id: ingested.id,
        voice: kind === 'voice' ? ingested.id : undefined,
        kind: ingested.kind,
        slug: ingested.slug,
        title: ingested.title,
        durationMs: ingested.durationMs,
        bytes: ingested.bytes,
      });
    }

    // 7b. Upload custom Chapter Title Popup icon (PNG / JPG / WEBP)
    const popupIconMatch = /^\/api\/studio\/projects\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/popup-icon$/.exec(pathname);
    if (req.method === 'POST' && popupIconMatch) {
      const projectId = popupIconMatch[1];
      const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'popup-icon.png'));
      const extMatch = /\.(png|jpe?g|webp)$/i.exec(rawName);
      const ext = extMatch ? `.${extMatch[1].toLowerCase().replace('jpeg', 'jpg')}` : '.png';
      const buffer = await readBody(req, 8 * 1024 * 1024);
      if (!buffer.length || !isValidImageBuffer(buffer)) return reply(res, 400, { error: '请上传有效的 PNG / JPG / WebP 图片' });
      const slug = slugifyId(rawName, 'icon');
      const fileName = `${slug}${ext}`;
      const dir = path.join(runtime.dataDir, 'media', 'popup', projectId);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, fileName), buffer);
      const iconAsset = `images/studio-popup/${projectId}/${fileName}`;
      return reply(res, 201, {
        ok: true,
        iconAsset,
        thumbUrl: `/viewer/assets/${iconAsset}`,
        bytes: buffer.length,
      });
    }

    // 7c. Upload custom scene background image (PNG / JPG / WEBP)
    const customBgMatch = /^\/api\/studio\/projects\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/bg$/.exec(pathname);
    if (req.method === 'POST' && customBgMatch) {
      const projectId = customBgMatch[1];
      const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'custom-bg.jpg'));
      const extMatch = /\.(png|jpe?g|webp)$/i.exec(rawName);
      const ext = extMatch ? `.${extMatch[1].toLowerCase().replace('jpeg', 'jpg')}` : '.jpg';
      const buffer = await readBody(req, 16 * 1024 * 1024);
      if (!buffer.length || !isValidImageBuffer(buffer)) return reply(res, 400, { error: '请上传有效的 PNG / JPG / WebP 背景图片' });
      const slug = slugifyId(rawName, 'bg');
      const title = rawName.replace(/\.[^.]+$/, '') || slug;
      const dir = path.join(runtime.dataDir, 'media', 'bg', projectId);
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, `${slug}${ext}`), buffer);
      const id = `studio/${projectId}/${slug}`;
      return reply(res, 201, {
        ok: true,
        id,
        slug,
        title,
        ext,
        thumbUrl: `/viewer/assets/images/event/bg/${id}.jpg`,
        bytes: buffer.length,
      });
    }

    // 8. Project item operations
    const itemMatch = /^\/api\/studio\/projects\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})(?:\/(mutate|normalize|lint|snapshots|stage-state|preview|json|zip|publish))?$/.exec(pathname);
    if (itemMatch) {
      const [, id, operation] = itemMatch;

      if (req.method === 'GET' && !operation) {
        return reply(res, 200, await runtime.loadProject(id));
      }
      if (req.method === 'GET' && operation === 'snapshots') {
        return reply(res, 200, { ok: true, snapshots: await runtime.listSnapshots(id) });
      }
      if (req.method === 'POST' && operation === 'snapshots') {
        const body = await readJsonBody(req);
        const current = await runtime.loadProject(id);
        const snapshot = await runtime.store.createSnapshot(current, {
          reason: body.reason || 'manual',
          author: body.author || 'ui',
        });
        return reply(res, 201, { ok: true, snapshot });
      }
      if (req.method === 'PUT' && !operation) {
        const payload = await readJsonBody(req);
        const expectedHeader = req.headers['x-expected-revision'];
        const expectedRevision = expectedHeader !== undefined
          ? Number(expectedHeader)
          : (payload._expectedRevision !== undefined ? Number(payload._expectedRevision) : undefined);
        delete payload._expectedRevision;
        const snapshotReason = req.headers['x-snapshot-reason']
          ? decodeURIComponent(String(req.headers['x-snapshot-reason']))
          : null;
        const saved = await runtime.saveProject(payload, {
          expectedRevision,
          snapshotReason,
          author: 'ui',
        });
        return reply(res, 200, { ok: true, revision: saved.project.revision, project: saved.project, snapshot: saved.snapshot });
      }
      if (req.method === 'POST' && operation === 'mutate') {
        const body = await readJsonBody(req);
        const result = await runtime.mutateProject(id, {
          expectedRevision: body.expectedRevision,
          operations: body.operations,
          reason: body.reason || 'api-mutate',
          author: body.author || 'ui',
          dryRun: Boolean(body.dryRun),
        });
        return reply(res, 200, { ok: true, ...result });
      }
      if (req.method === 'POST' && operation === 'normalize') {
        const body = await readJsonBody(req);
        const result = await runtime.normalizeProject(id, {
          expectedRevision: body.expectedRevision,
          stripPeriods: Boolean(body.stripPeriods),
          syncTiming: Boolean(body.syncTiming),
          author: body.author || 'ui',
          dryRun: Boolean(body.dryRun),
        });
        return reply(res, 200, { ok: true, ...result });
      }
      if (req.method === 'POST' && operation === 'lint') {
        const body = await readJsonBody(req);
        const target = body && body.acts ? upgradeProject(body, id) : await runtime.loadProject(id);
        return reply(res, 200, { ok: true, ...(await runtime.lint(target)) });
      }
      if (req.method === 'POST' && operation === 'stage-state') {
        const body = await readJsonBody(req);
        const target = body && body.project ? upgradeProject(body.project, id) : await runtime.loadProject(id);
        const state = runtime.stageStateAt(target, Number(body.flatIndex || 0));
        return reply(res, 200, { ok: true, state });
      }

      if (req.method === 'POST' && ['preview', 'json', 'zip', 'publish'].includes(operation)) {
        const body = await readJsonBody(req);
        const projectObj = body && body.project
          ? upgradeProject(body.project, id)
          : (body && body.acts ? upgradeProject(body, id) : await runtime.loadProject(id));

        if (operation === 'preview') {
          const startFlatIndex = Number.isInteger(body.startFlatIndex) ? body.startFlatIndex : 0;
          const previewMode = body.previewMode || projectObj.settings?.previewMode || 'transCover';
          const built = startFlatIndex > 0
            ? runtime.startFromRowTracks(projectObj, startFlatIndex, { includeBgm: body.includeBgm !== false })
            : { tracks: validateViewerRows(viewerRows(projectObj)), prefixCount: 0, startFlatIndex: 0 };
          const key = randomUUID();
          previews.set(key, jsonBytes(built.tracks));
          if (previews.size > 32) previews.delete(previews.keys().next().value);
          return reply(res, 200, {
            url: viewerLink('studio-preview', key, { previewMode }),
            prefixCount: built.prefixCount,
            startFlatIndex: built.startFlatIndex,
          });
        }
        if (operation === 'json') {
          const rows = validateViewerRows(viewerRows(projectObj));
          return reply(res, 200, jsonBytes(rows), {
            'Content-Disposition': `attachment; filename="${id}.json"`,
          });
        }
        if (operation === 'zip') {
          const { zip } = await runtime.exportZip(projectObj);
          return reply(res, 200, zip, {
            'Content-Type': 'application/zip',
            'Content-Disposition': `attachment; filename="${id}.zip"`,
          });
        }
        if (operation === 'publish') {
          const result = await runtime.publish(projectObj, {
            previewMode: body.previewMode || projectObj.settings?.previewMode || 'transCover',
          });
          return reply(res, 200, { ok: true, ...result });
        }
      }
      return reply(res, 405, { error: '请求方法不受支持' });
    }

    // 9. Static Web App
    if (isRead && pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (isRead && await serveStaticApp(req, res, pathname)) return;
    return reply(res, 404, { error: '未找到' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.destroy();
      const status = error instanceof ConflictError ? 409
        : error instanceof NotFoundError ? 404
        : (error.statusCode || 400);
      const body = { error: error.message };
      if (error instanceof ConflictError) {
        body.currentRevision = error.currentRevision;
        body.expectedRevision = error.expectedRevision;
      }
      reply(res, status, body);
    });
  });

  server.on('close', () => {
    clearInterval(keepalive);
    for (const client of sseClients) {
      try { client.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
  });

  return { server, runtime, broadcast };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const envAssets = (process.env.STUDIO_ASSETS || '').split(path.delimiter).map(s => s.trim()).filter(Boolean);
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: process.env.STUDIO_PORT || '18897' },
      data: { type: 'string', default: process.env.STUDIO_DATA || path.join(directory, '.data') },
      viewer: { type: 'string', default: process.env.STUDIO_VIEWER || path.join(directory, 'viewer') },
      assets: { type: 'string', multiple: true, default: envAssets },
      ffmpeg: { type: 'string', default: process.env.STUDIO_FFMPEG || '' },
      python: { type: 'string', default: process.env.STUDIO_PYTHON || '' },
    },
  });

  const { server } = createStudioServer({
    dataDir: values.data,
    viewerDir: values.viewer,
    extraAssets: values.assets,
    ffmpegPath: values.ffmpeg || null,
    pythonPath: values.python || null,
  });

  server.listen(Number(values.port), '127.0.0.1', function () {
    console.log(`ShinyCommu Maker (シャニマスコミュ制作器) http://127.0.0.1:${this.address().port}/`);
  });
}
