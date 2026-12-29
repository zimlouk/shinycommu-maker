import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createStudioServer } from '../server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_VIEWER_DIR = path.resolve(__dirname, '..', 'viewer');
const WORKSPACE_ASSETS_DIR = path.resolve(__dirname, '..', '..', '..', 'assets', 'enza-assets');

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

async function startEphemeralServer(dataDir, viewerDir, extraAssets = []) {
  const { server, runtime } = createStudioServer({ dataDir, viewerDir, extraAssets });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, runtime, baseUrl, port };
}

test('HTTP API: CRUD, revision conflict, SSE notifications, search, and studioPreview bridge injection', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-api-'));
  const { viewerDir, extraAssets, hasRealAssets } = await resolveTestViewerDir(tmpDir);
  const { server, baseUrl } = await startEphemeralServer(tmpDir, viewerDir, extraAssets);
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
    const bgmSearch = await (await fetch(`${baseUrl}/api/assets/search?type=bgm&kind=music&query=${encodeURIComponent('輝きはじめる')}&limit=5`)).json();
    assert.ok(bgmSearch.total > 0 && bgmSearch.items[0].id === '001');
    const bgmRename = await (await fetch(`${baseUrl}/api/assets/bgm-label`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '001', label: '测试覆盖曲名', kind: 'music', category: '欢快 / 活力' }),
    })).json();
    assert.equal(bgmRename.ok, true);
    assert.equal(bgmRename.resolvedLabel, '测试覆盖曲名');
    const bgmAfterRename = await (await fetch(`${baseUrl}/api/assets/search?type=bgm&query=${encodeURIComponent('测试覆盖曲名')}&limit=5`)).json();
    assert.equal(bgmAfterRename.items[0]?.id, '001');
    const bgmReset = await (await fetch(`${baseUrl}/api/assets/bgm-label`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '001', label: '' }),
    })).json();
    assert.equal(bgmReset.ok, true);
    assert.equal(bgmReset.resolvedLabel, '輝きはじめる私達の日常');
    const badProtoRes = await fetch(`${baseUrl}/api/assets/bgm-label`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: '__proto__', label: 'bad' }),
    });
    assert.equal(badProtoRes.status, 400);
    const appJsRes = await fetch(`${baseUrl}/web/app.mjs`);
    assert.equal(appJsRes.headers.get('cache-control'), 'no-store');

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

    // 7b. Upload custom Chapter Title Popup icon and serve it via /viewer/assets/
    const fakePng = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
    const upIcon = await (await fetch(`${baseUrl}/api/studio/projects/api_demo/popup-icon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'chapter_cover.png' },
      body: fakePng,
    })).json();
    assert.equal(upIcon.ok, true);
    assert.ok(upIcon.iconAsset.startsWith('images/studio-popup/api_demo/'));
    const servedIcon = await fetch(`${baseUrl}${upIcon.thumbUrl}`);
    assert.equal(servedIcon.status, 200);

    // 7c. Config fallback & favicon work cleanly even when viewer/config.json is absent
    const cfgRes = await fetch(`${baseUrl}/viewer/config.json`);
    assert.equal(cfgRes.status, 200);
    const favRes = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(favRes.status, 204);

    // 7c-2. Card icon valid-image filtering + bilingual/alias search + Spine real groups
    if (hasRealAssets) {
      const jpRes = await (await fetch(`${baseUrl}/api/assets/search?type=card_icon&query=${encodeURIComponent('めぐる')}&limit=5`)).json();
      assert.ok(jpRes.total > 0, 'card_icon Japanese kana search "めぐる" must match valid real images');
      assert.ok(jpRes.items[0].groupLabel, 'card_icon item must expose human-readable groupLabel');
      const zhRes = await (await fetch(`${baseUrl}/api/assets/search?type=card_icon&q=${encodeURIComponent('樱木')}&limit=5`)).json();
      assert.ok(zhRes.total > 0, 'card_icon Simplified Chinese search + ?q= alias must match');
      const romajiRes = await (await fetch(`${baseUrl}/api/assets/search?type=card_icon&query=meguru&limit=5`)).json();
      assert.ok(romajiRes.total > 0, 'card_icon romaji search "meguru" must match');
      const spineRes = await (await fetch(`${baseUrl}/api/assets/search?type=spine&limit=10`)).json();
      assert.ok(Array.isArray(spineRes.groupMeta) && spineRes.groupMeta.length > 0, 'spine must expose real groupMeta');
      assert.ok(Array.isArray(spineRes.unitMeta) && spineRes.unitMeta.length >= 8, 'spine must expose 283 unitMeta');
      assert.ok(Array.isArray(spineRes.idolMeta) && spineRes.idolMeta.length >= 28, 'spine must expose idolMeta');
      assert.ok(!spineRes.groupMeta.some(g => g.id === 'cb'), 'spine picker must exclude Q-chibi group');
      assert.ok(spineRes.items.every(i => !i.isCb && !/^cb(?:_|$)|^picture_motion$/i.test(i.category)), 'spine picker must exclude Q-chibi & picture_motion');
      const nichikaSpine = await (await fetch(`${baseUrl}/api/assets/search?type=spine&unit=shhis&character=024&limit=10`)).json();
      assert.ok(nichikaSpine.total > 0 && nichikaSpine.items.every(i => i.idolFilterId === '024'), 'spine unit+character filter must return only Nichika');
      const collabSpine = await (await fetch(`${baseUrl}/api/assets/search?type=spine&unit=collab&limit=50`)).json();
      if (collabSpine.total > 0) {
        assert.ok(collabSpine.items.some(i => i.idolFilterId === '801' && i.idolName === '星野ルビー' && i.charKey === 'ruby'), '801 must be 星野ルビー, never 制作人');
        assert.ok(collabSpine.items.some(i => i.idolFilterId === '802' && i.idolName === '有馬かな' && i.charKey === 'kana'), '802 must be 有馬かな, never 天井社长');
      }
      const fgCam = await (await fetch(`${baseUrl}/api/assets/search?type=fg&query=${encodeURIComponent('摄像机')}&limit=5`)).json();
      assert.ok(fgCam.items.some(i => i.id === '001741'), 'fg visual catalog must label 001741 as camcorder');
      assert.ok(Array.isArray(fgCam.categoryMeta) && fgCam.categoryMeta.length >= 5, 'fg must expose visual categoryMeta');
      const tfRes = await (await fetch(`${baseUrl}/api/assets/search?type=text_frame&limit=50`)).json();
      assert.equal(tfRes.items.find(i => i.id === '0012')?.group, 'silhouette', 'text_frame 0012 must be categorized as silhouette');
    }

    // 7d. Preview & JSON export (with chapterPopup attached)
    await fetch(`${baseUrl}/api/studio/projects/api_demo/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedRevision: 3,
        operations: [{ op: 'update_settings', patch: { chapterPopup: { enabled: true, name: '第一章', catIcon: 'idol', iconAsset: upIcon.iconAsset } } }],
      }),
    });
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
    assert.equal(exportedRows[0].chapterPopup?.name, '第一章');
    assert.equal(exportedRows[0].uid, undefined);

    // 7e. Custom scene BG upload: rejects invalid non-image, accepts valid PNG, serves with image/png MIME, passes lint & ZIP
    const badBgResp = await fetch(`${baseUrl}/api/studio/projects/api_demo/bg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'fake.jpg' },
      body: Buffer.from('<!doctype html>not an image'),
    });
    assert.equal(badBgResp.status, 400);

    const pngMagic = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de', 'hex');
    const upBgResp = await fetch(`${baseUrl}/api/studio/projects/api_demo/bg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent('夕阳走廊.png') },
      body: pngMagic,
    });
    assert.equal(upBgResp.status, 201);
    const upBg = await upBgResp.json();
    assert.match(upBg.id, /^studio\/api_demo\//);
    const servedBg = await fetch(`${baseUrl}${upBg.thumbUrl}`);
    assert.equal(servedBg.status, 200);
    assert.equal(servedBg.headers.get('content-type'), 'image/png');

    // Diagnostics exposed on /api/assets
    const basicAssets = await (await fetch(`${baseUrl}/api/assets`)).json();
    assert.ok(basicAssets.diagnostics && Array.isArray(basicAssets.diagnostics.activeMounts));
    assert.equal(typeof basicAssets.diagnostics.coreReady, 'boolean');
  } finally {
    server.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('TransCoverOverlay deduplicates #sczh-trans-cover DOM nodes and cancels typewriter on immediate scrub updates', async () => {
  const overlaySrc = await readFile(path.join(DEFAULT_VIEWER_DIR, 'scripts', 'TransCoverOverlay.js'), 'utf8');
  const headChildren = [];
  const bodyChildren = [];
  const makeEl = tag => {
    const classes = new Set();
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      textContent: '',
      style: {},
      classList: {
        add: c => classes.add(c),
        remove: c => classes.delete(c),
        contains: c => classes.has(c),
      },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c); },
      getBoundingClientRect: () => ({ width: el.textContent.length * 16, height: 24, left: 0, top: 0 }),
      remove: () => {
        const idx = bodyChildren.indexOf(el);
        if (idx >= 0) bodyChildren.splice(idx, 1);
      },
    };
    return el;
  };

  // Pre-seed a stale duplicate #sczh-trans-cover node to verify deduplication
  const preExisting = makeEl('div');
  preExisting.id = 'sczh-trans-cover';
  preExisting.textContent = '残留旧文本';
  bodyChildren.push(preExisting);

  const timers = new Map();
  let nextTimerId = 1;
  class MockTrackManager {
    constructor(tracks) { this._tracks = tracks; this._current = 0; }
    get currentTrack() { return this._tracks[this._current]; }
  }

  const sandbox = {
    window: {
      location: { search: '?studioPreview=1&transCover=on' },
      innerWidth: 1136,
      innerHeight: 640,
      addEventListener: () => {},
    },
    document: {
      head: { appendChild: el => headChildren.push(el) },
      body: {
        appendChild: el => bodyChildren.push(el),
        contains: el => bodyChildren.includes(el),
      },
      createElement: tag => makeEl(tag),
      getElementById: id => headChildren.find(e => e.id === id) || bodyChildren.find(e => e.id === id) || null,
      querySelectorAll: sel => (sel === '#sczh-trans-cover' ? bodyChildren.filter(e => e.id === 'sczh-trans-cover') : []),
      addEventListener: () => {},
    },
    URLSearchParams,
    TrackManager: MockTrackManager,
    setTimeout: fn => { const id = nextTimerId++; timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    setInterval: fn => { const id = nextTimerId++; timers.set(id, fn); return id; },
    clearInterval: id => timers.delete(id),
  };
  vm.runInNewContext(overlaySrc, sandbox);

  const ctrl = sandbox.window.__sczhTransCover;
  assert.ok(ctrl, 'TransCoverOverlay must expose window.__sczhTransCover');

  // 1. Scrub immediate update reuses existing node instead of creating a second one
  ctrl.setImmediate('吵醒你了吗?');
  assert.equal(bodyChildren.filter(e => e.id === 'sczh-trans-cover').length, 1);
  assert.equal(bodyChildren[0].textContent, '吵醒你了吗?');
  assert.equal(bodyChildren[0].classList.contains('hide'), false);

  // 2. Playback triggers TrackManager.currentTrack typewriter on the same single node
  const tm = new MockTrackManager([
    { text: '飽きねェのか', text_cn: '看不腻吗' },
    { text: '起こしちゃった？', text_cn: '吵醒你了吗?' },
  ]);
  void tm.currentTrack;
  assert.equal(bodyChildren.filter(e => e.id === 'sczh-trans-cover').length, 1);
  assert.equal(timers.size, 1, 'Playback typewriter interval should be active');

  // 3. Scrubbing mid-typewriter cancels the playback interval and renders cleanly without overlap
  ctrl.setImmediate('吵醒你了吗?');
  assert.equal(timers.size, 0, 'Immediate scrub update must cancel pending typewriter timer');
  assert.equal(bodyChildren.filter(e => e.id === 'sczh-trans-cover').length, 1);
  assert.equal(bodyChildren[0].textContent, '吵醒你了吗?');

  // 4. Toggling transCover off hides the single overlay cleanly and skips typewriter timers while disabled
  ctrl.setOptions({ enabled: false });
  assert.equal(bodyChildren[0].classList.contains('hide'), true);
  ctrl.setText('禁用时写入的字幕', 50);
  assert.equal(timers.size, 0, 'Disabled overlay should not spin typewriter intervals');
  ctrl.setOptions({ enabled: true });
  assert.equal(bodyChildren[0].classList.contains('hide'), false);
  assert.equal(bodyChildren[0].textContent, '禁用时写入的字幕');
});
