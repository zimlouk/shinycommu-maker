import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_VIEWER_DIR = path.resolve(__dirname, '..', '..', 'ShinyScenarioViewer-1.1');

async function resolveTestViewerDir(tmpDir) {
  if (await stat(path.join(DEFAULT_VIEWER_DIR, 'index.html')).catch(() => null)) {
    return { viewerDir: DEFAULT_VIEWER_DIR, hasRealAssets: true };
  }
  const mockViewer = path.join(tmpDir, 'mock-viewer');
  await mkdir(path.join(mockViewer, 'assets', 'images', 'event', 'bg'), { recursive: true });
  await mkdir(path.join(mockViewer, 'assets', 'sounds', 'se', 'event'), { recursive: true });
  await writeFile(path.join(mockViewer, 'index.html'), '<!doctype html><html><body>mock viewer</body></html>', 'utf8');
  await writeFile(path.join(mockViewer, 'assets', 'images', 'event', 'bg', '00001.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  await writeFile(path.join(mockViewer, 'assets', 'sounds', 'se', 'event', '0182.m4a'), Buffer.from('00000018667479704d344120', 'hex'));
  return { viewerDir: mockViewer, hasRealAssets: false };
}

async function startEphemeralServer(dataDir, viewerDir) {
  const { server, runtime } = createStudioServer({ dataDir, viewerDir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, runtime, baseUrl, port };
}

test('HTTP API: CRUD, revision conflict, SSE notifications, search, and studioPreview bridge injection', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-api-'));
  const { viewerDir, hasRealAssets } = await resolveTestViewerDir(tmpDir);
  const { server, baseUrl } = await startEphemeralServer(tmpDir, viewerDir);
  try {
    // 1. Health check
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.version, 2);

    // 2. Zero-invasion Viewer bridge injection ONLY when ?studioPreview=1
    const normalViewerHtml = await (await fetch(`${baseUrl}/viewer/index.html`)).text();
    assert.ok(!normalViewerHtml.includes('studio-stage-bridge.js'));

    const previewViewerHtml = await (await fetch(`${baseUrl}/viewer/index.html?studioPreview=1&transCover=on`)).text();
    assert.ok(previewViewerHtml.includes('<script src="/studio-stage-bridge.js"></script>'));

    const bridgeJs = await (await fetch(`${baseUrl}/studio-stage-bridge.js`)).text();
    assert.ok(bridgeJs.includes('studioPreviewInit'));

    // 3. Create project & mutate via API
    const created = await (await fetch(`${baseUrl}/api/studio/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'api_demo', title: 'HTTP 测试作品' }),
    })).json();
    assert.equal(created.ok, true);
    assert.equal(created.project.revision, 1);
    const uid0 = created.project.acts[0].rows[0].uid;

    // Connect SSE listener and trigger a mutation
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, { signal: sseController.signal });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    const firstChunk = decoder.decode((await reader.read()).value);
    assert.ok(firstChunk.includes('event: ready'));

    const mutated = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedRevision: 1,
        reason: '添加测试台词',
        operations: [
          { op: 'update', uid: uid0, patch: { bg: '00003', speaker: '真乃', text: 'テストです。', text_cn: '测试台词' } },
        ],
      }),
    })).json();
    assert.equal(mutated.ok, true);
    assert.equal(mutated.revision, 2);

    const changeChunk = decoder.decode((await reader.read()).value);
    assert.ok(changeChunk.includes('event: change'));
    assert.ok(changeChunk.includes('api_demo'));
    sseController.abort();

    // 4. Stale PUT returns 409 Conflict
    const conflictRes = await fetch(`${baseUrl}/api/studio/projects/api_demo`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Expected-Revision': '1' },
      body: JSON.stringify(created.project),
    });
    assert.equal(conflictRes.status, 409);

    // 5. Semantic asset search (uses bundled Neon SE labels even in standalone clones)
    const bgSearch = await (await fetch(`${baseUrl}/api/assets/search?type=bg&query=${encodeURIComponent(hasRealAssets ? '咖啡' : '00001')}&limit=5`)).json();
    assert.ok(bgSearch.total > 0);
    const seSearch = await (await fetch(`${baseUrl}/api/assets/search?type=se&query=${encodeURIComponent('震动')}&limit=5`)).json();
    assert.ok(seSearch.total > 0);

    // 6. Lint + normalize (strip trailing 。)
    const lintBefore = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/lint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.ok(lintBefore.issues.some(i => i.code === 'TRAILING_PERIOD'));

    const normRes = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/normalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 2, stripPeriods: true }),
    })).json();
    assert.equal(normRes.report.strippedPeriods, 1);
    assert.equal(normRes.project.acts[0].rows[0].text, 'テストです');

    // 7. Preview & JSON export
    const prev = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startFlatIndex: 0 }),
    })).json();
    assert.ok(prev.url.includes('transCover=on'));

    const exportedRows = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.equal(exportedRows[0].text, 'テストです');
    assert.equal(exportedRows[0].text_cn, '测试台词');
    assert.equal(exportedRows[0].uid, undefined);
  } finally {
    server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
