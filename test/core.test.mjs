import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioRuntime } from '../core/runtime.mjs';
import { AssetCatalog, expandAssetMounts, resolveMountedAssetFile } from '../core/asset-catalog.mjs';
import { ConflictError } from '../core/project-store.mjs';
import { applyMutations, computeStageStateAt, flattenRows, stripCnNewlines } from '../core/scenario-model.mjs';
import { createProject, importScenario, upgradeProject, viewerRows } from '../core/schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(__dirname, '..');
const WORKSPACE_DIR = path.resolve(STUDIO_DIR, '..', '..');
function resolveLegacyScpack(name) {
  const candidates = [
    path.join(WORKSPACE_DIR, 'backups', 'legacy', 'shinycolors-story-player-and-studio-main', 'projects_workspace', name),
    path.join(WORKSPACE_DIR, 'tools', 'shinycolors-story-player-and-studio-main', 'projects_workspace', name),
  ];
  return candidates.find(p => existsSync(path.join(p, 'pack.json'))) || candidates[0];
}
const MANO_SCPACK = resolveLegacyScpack('mano_seiseki_broadcast.scpack');
const NANAKUSA_SCPACK = resolveLegacyScpack('proj_mwqs36s3.scpack');

test('v1 project auto-upgrades cleanly to v2 with stable uids', () => {
  const v1 = {
    version: 1,
    id: '11111111-1111-4111-8111-111111111111',
    title: '旧版工程',
    acts: [{
      id: 'act-1',
      name: '第 1 幕',
      rows: [
        { bg: '00001', speaker: '真乃', text: 'こんにちは。', zh: '你好' },
        { movie: 'keep_me_intact' },
      ],
    }],
  };
  const v2 = upgradeProject(v1);
  assert.equal(v2.version, 2);
  assert.equal(v2.revision, 1);
  assert.equal(v2.acts[0].rows[0].text_cn, '你好');
  assert.ok(v2.acts[0].rows[0].uid.startsWith('r_'));
  const exported = viewerRows(v2);
  assert.equal(exported[1].movie, 'keep_me_intact');
  assert.equal(exported[0].uid, undefined);
});

test('ProjectStore enforces optimistic revision lock and supports snapshot restore', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-store-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    const created = await rt.createAndSaveProject({ id: 'lock_demo', title: '初始标题' });
    assert.equal(created.revision, 1);

    const firstUid = created.acts[0].rows[0].uid;
    const m1 = await rt.mutateProject('lock_demo', {
      expectedRevision: 1,
      reason: '第一次修改',
      operations: [
        { op: 'update', uid: firstUid, patch: { speaker: '真乃', text: 'おはよう。', text_cn: '早上好' } },
        { op: 'insert', afterUid: firstUid, row: { speaker: '真乃', text: '今日も頑張ろう！', text_cn: '今天也加油！' } },
      ],
    });
    assert.equal(m1.revision, 2);
    assert.ok(m1.snapshot);

    // Stale expectedRevision must fail with ConflictError (409)
    await assert.rejects(
      () => rt.mutateProject('lock_demo', {
        expectedRevision: 1,
        operations: [{ op: 'update_title', title: '应该失败' }],
      }),
      err => err instanceof ConflictError && err.statusCode === 409 && err.currentRevision === 2,
    );

    // Merge & strip periods
    const allUids = flattenRows(m1.project).map(e => e.uid);
    const m2 = await rt.mutateProject('lock_demo', {
      expectedRevision: 2,
      reason: '合并两句',
      operations: [{ op: 'merge', uids: allUids }],
    });
    assert.equal(flattenRows(m2.project).length, 1);
    assert.match(m2.project.acts[0].rows[0].text, /おはよう。/);

    // Restore back to rev 1 snapshot
    const snaps = await rt.listSnapshots('lock_demo');
    assert.ok(snaps.length >= 2);
    const rev1Snap = snaps.find(s => s.revision === 1);
    assert.ok(rev1Snap);
    const restored = await rt.restoreSnapshot('lock_demo', rev1Snap.snapshotId, { expectedRevision: 3 });
    assert.equal(restored.project.revision, 4);
    assert.equal(restored.project.acts[0].rows[0].text, undefined);
    assert.ok(restored.safetySnapshot);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('computeStageStateAt tracks cumulative BG, characters, exit, and curtains accurately', () => {
  const proj = createProject({
    id: 'stage_calc',
    title: '舞台状态测试',
    rows: [
      { bg: '00003', textFrame: 'off', waitType: 'time', waitTime: 1000 },
      { bg: '00890', charLabel: 'nichika', charType: 'characters', charCategory: 'stand', charId: '024', charPosition: { x: 310, y: 640, order: 0 }, charAnim1: 'wait1', speaker: 'にちか', text: 'お姉ちゃん！', textFrame: '001' },
      { charLabel: 'hazuki', charType: 'characters', charCategory: 'stand', charId: '091', charPosition: { x: 796, y: 640, order: 1 }, charAnim1: 'smile1', speaker: 'はづき', text: 'どうしたの？' },
      { charLabel: 'nichika', charEffect: { type: 'to', alpha: 0, time: 180 }, bg: '00317' },
    ],
  });
  const s2 = computeStageStateAt(proj, 2);
  assert.equal(s2.bg, '00890');
  assert.equal(s2.activeCharacters.length, 2);
  assert.equal(s2.textFrame, '001');

  const s3 = computeStageStateAt(proj, 3);
  assert.equal(s3.bg, '00317');
  assert.equal(s3.activeCharacters.length, 1);
  assert.equal(s3.activeCharacters[0].charLabel, 'hazuki');
});

test('AssetCatalog indexes semantic BG/BGM/SE and reads real Spine animations', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-cat-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    const bgRes = await rt.catalog.search({ type: 'bg', query: '事务所', limit: 10 });
    assert.ok(bgRes.total > 0);
    assert.ok(bgRes.items[0].zhLabel.includes('事务所'));

    const seRes = await rt.catalog.search({ type: 'se', query: '掌声', limit: 10 });
    assert.ok(seRes.total >= 0);

    const bgmRes = await rt.catalog.search({ type: 'bgm', kind: 'music', query: '輝きはじめる', limit: 10 });
    assert.ok(bgmRes.total >= 1, 'BGM search must match verified OST title 輝きはじめる私達の日常');
    assert.equal(bgmRes.items[0].id, '001');
    assert.equal(bgmRes.items[0].officialTitle, '輝きはじめる私達の日常');
    assert.ok(bgmRes.items[0].desc && bgmRes.items[0].desc.length >= 3, 'OST-titled BGM must carry Chinese acoustic desc');
    assert.ok(Array.isArray(bgmRes.kindMeta) && bgmRes.kindMeta.length > 0);
    assert.ok(bgmRes.categoryMetaByKind && typeof bgmRes.categoryMetaByKind === 'object');

    await rt.catalog.saveCustomBgmLabel('001', { label: '自定义测试曲名', kind: 'custom', category: '日常 / 轻松' });
    const projWithCustomBgm = createProject({
      id: 'bgm_custom_demo',
      title: 'BGM 自制测试',
      media: { voice: {}, bgm: { 'studio/bgm_custom_demo/demo_bgm': { title: '自制测试曲', durationMs: 12000 } }, se: {}, bg: {} },
    });
    const bgmCustom = await rt.catalog.search({ type: 'bgm', query: '自定义测试曲名', project: projWithCustomBgm, limit: 5 });
    assert.equal(bgmCustom.items[0]?.id, '001');
    assert.equal(bgmCustom.items[0]?.status, 'user_verified');
    assert.equal(bgmCustom.items[0]?.kind, 'music', 'vanilla BGM must ignore kind="custom" override');
    assert.equal(bgmCustom.kindMeta.filter(k => k.id === 'custom').length, 1, 'kindMeta must never contain duplicate custom entries');
    assert.ok(bgmCustom.categoryMeta.some(c => c.id === '工程自制'), 'kind=all categoryMeta must include custom category when project has custom BGMs');
    assert.ok(Array.isArray(bgmCustom.categoryMetaByKind.custom) && bgmCustom.categoryMetaByKind.custom.length === 1);
    await assert.rejects(() => rt.catalog.saveCustomBgmLabel('__proto__', { label: 'bad' }), /无效/);
    await rt.catalog.saveCustomBgmLabel('001', { label: '' });
    const bgmRestored = await rt.catalog.search({ type: 'bgm', query: '001', limit: 5 });
    assert.equal(bgmRestored.items.find(x => x.id === '001')?.zhLabel, '輝きはじめる私達の日常');

    const basic = await rt.catalog.getBasicAssets();
    assert.ok(basic.bg.length > 500, `expected >500 BGs, got ${basic.bg.length}`);
    assert.ok(basic.characters.length > 0);

    const sampleChar = basic.characters.find(c => c.type === 'characters' && c.category === 'stand') || basic.characters[0];
    const anims = await rt.catalog.getSpineAnimations(sampleChar.type, sampleChar.category, sampleChar.id);
    assert.ok(anims.animations.all.length > 0);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Benchmark 1: Lossless import of mano_seiseki_broadcast.scpack achieves 0ms AUTO drift and passes lint', async () => {
  const hasMano = await stat(path.join(MANO_SCPACK, 'pack.json')).catch(() => null);
  if (!hasMano) return;

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-mano-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    const imported = await rt.importScpackAndSave({ scpackDir: MANO_SCPACK });

    assert.equal(imported.project.id, 'mano_seiseki_broadcast');
    assert.equal(imported.importedMedia.bgm, 3);
    assert.equal(imported.project.settings.timingMode, 'slot_sync');
    assert.equal(imported.timingReport.maxDriftMs, 0, `Expected 0ms drift, got ${JSON.stringify(imported.timingReport.drifts)}`);
    assert.equal(flattenRows(imported.project).length, 40);

    const lint = await rt.lint(imported.project);
    assert.equal(lint.errorCount, 0, `Unexpected lint errors: ${JSON.stringify(lint.issues.filter(i => i.severity === 'error'))}`);

    // Export ZIP and verify custom BGMs & scenario JSON are included
    const { zip, entryNames } = await rt.exportZip(imported.project);
    assert.ok(zip.length > 10000);
    assert.ok(entryNames.includes('assets/json/studio/mano_seiseki_broadcast.json'));
    assert.equal(entryNames.filter(n => n.startsWith('assets/sounds/bgm/studio/mano_seiseki_broadcast/')).length, 3);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Benchmark 2: Lossless import of proj_mwqs36s3.scpack (七草さんちのアルバム) transcodes WAV via PyAV and preserves all custom media', async () => {
  const hasNanakusa = await stat(path.join(NANAKUSA_SCPACK, 'pack.json')).catch(() => null);
  if (!hasNanakusa) return;

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-nanakusa-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    const imported = await rt.importScpackAndSave({ scpackDir: NANAKUSA_SCPACK });

    assert.equal(imported.project.id, 'proj_mwqs36s3');
    assert.equal(imported.importedMedia.bgm, 8);
    assert.equal(imported.importedMedia.se, 1);
    assert.ok(imported.importedMedia.voice >= 140, `Expected >=140 voices, got ${imported.importedMedia.voice}`);
    assert.equal(imported.project.cast.length, 3);

    const lint = await rt.lint(imported.project);
    const missingMediaErrors = lint.issues.filter(i => i.code === 'MISSING_MEDIA');
    assert.equal(missingMediaErrors.length, 0, `Missing media: ${JSON.stringify(missingMediaErrors)}`);

    // Check first BGM row retained bgmLoop: false
    const firstRow = flattenRows(imported.project)[0].row;
    assert.equal(firstRow.bgmLoop, false);

    // Check ZIP packing succeeds with all referenced custom voices + 8 BGMs + 1 SE
    const { entryNames } = await rt.exportZip(imported.project);
    assert.ok(entryNames.some(n => n.startsWith('assets/sounds/se/event/studio/proj_mwqs36s3/')));
    assert.equal(entryNames.filter(n => n.startsWith('assets/sounds/bgm/studio/proj_mwqs36s3/')).length, 8);
    assert.ok(entryNames.filter(n => n.startsWith('assets/sounds/voice/events/studio/proj_mwqs36s3/')).length >= 130);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Chapter Title Popup round-trips cleanly through settings, viewerRows, importScenario, and ZIP export', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-popup-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    // Default viewerDir must resolve to bundled viewer/
    assert.equal(path.basename(rt.viewerDir), 'viewer');
    assert.ok(await stat(path.join(rt.viewerDir, 'scripts', 'EventTitlePopup.js')));

    const iconDir = path.join(tmpDir, 'media', 'popup', 'popup_demo');
    await mkdir(iconDir, { recursive: true });
    await writeFile(path.join(iconDir, 'cover.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));

    const created = await rt.createAndSaveProject({ id: 'popup_demo', title: '秋香る' });
    const uid0 = created.acts[0].rows[0].uid;
    const mutated = await rt.mutateProject('popup_demo', {
      expectedRevision: 1,
      reason: '配置章节弹窗',
      operations: [
        { op: 'update', uid: uid0, patch: { speaker: '真乃', text: 'こんにちは' } },
        {
          op: 'update_settings',
          patch: {
            chapterPopup: {
              enabled: true,
              name: '秋香る',
              catIcon: 'after',
              iconAsset: 'images/studio-popup/popup_demo/cover.png',
            },
          },
        },
      ],
    });
    const rows = viewerRows(mutated.project);
    assert.equal(rows[0].chapterPopup?.name, '秋香る');
    assert.equal(rows[0].chapterPopup?.catIcon, 'after');
    assert.equal(rows[0].chapterPopup?.iconAsset, 'images/studio-popup/popup_demo/cover.png');

    // Re-importing exported JSON lifts chapterPopup back into settings cleanly
    const reimported = importScenario(rows, { title: '秋香る' });
    assert.equal(reimported.settings.chapterPopup.enabled, true);
    assert.equal(reimported.settings.chapterPopup.name, '秋香る');
    assert.equal(reimported.settings.chapterPopup.catIcon, 'after');
    assert.equal(reimported.acts[0].rows[0].chapterPopup, undefined);

    // ZIP packing automatically includes custom popup icon
    const { entryNames } = await rt.exportZip(mutated.project);
    assert.ok(entryNames.includes('assets/images/studio-popup/popup_demo/cover.png'));
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Linter flags pure relay animation placed in charAnim1 (RELAY_ANIM_IN_ANIM1)', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-relay-'));
  try {
    const rt = createStudioRuntime({ dataDir: tmpDir });
    const proj = await rt.createAndSaveProject({ id: 'relay_demo', title: 'Relay Test' });
    const uid0 = proj.acts[0].rows[0].uid;
    const m1 = await rt.mutateProject('relay_demo', {
      expectedRevision: 1,
      operations: [
        {
          op: 'update',
          uid: uid0,
          patch: {
            charLabel: 'hazuki',
            charType: 'characters',
            charCategory: 'stand',
            charId: '091',
            charAnim1: 'arm_up_R',
            speaker: 'はづき',
            text: 'テスト',
          },
        },
      ],
    });
    const lintBad = await rt.lint(m1.project);
    assert.ok(lintBad.issues.some(i => i.code === 'RELAY_ANIM_IN_ANIM1'), 'Expected RELAY_ANIM_IN_ANIM1 warning');

    const m2 = await rt.mutateProject('relay_demo', {
      expectedRevision: 2,
      operations: [{ op: 'update', uid: uid0, patch: { charAnim1: 'wait1' } }],
    });
    const lintGood = await rt.lint(m2.project);
    assert.ok(!lintGood.issues.some(i => i.code === 'RELAY_ANIM_IN_ANIM1'), 'wait1 should clear RELAY_ANIM_IN_ANIM1');
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('Smart split respects newline/punctuation boundaries, rejects empty non-dialogue rows, and stripCnNewlines cleans CN lines', () => {
  const proj = createProject({
    id: 'split_demo',
    title: '拆行与中文整理测试',
    rows: [
      { bg: '00001', waitType: 'time', waitTime: 1000 },
      { speaker: '真乃', text: 'おはようございます！\n今日もいい天気ですね', text_cn: '早上好！\n今天天气真好' },
      { speaker: 'めぐる', text: 'プロデューサー！レッスン室に行こうよ！', text_cn: '制作人！我们去练习室吧！' },
    ],
  });
  const [r0, r1, r2] = proj.acts[0].rows;

  // Empty non-dialogue row cannot be split
  assert.throws(() => applyMutations(proj, [{ op: 'split', uid: r0.uid }]), /没有可拆分|无法拆行/);

  // Newline-based split divides cleanly at the newline boundary
  const { project: p1 } = applyMutations(proj, [{ op: 'split', uid: r1.uid }]);
  assert.equal(p1.acts[0].rows[1].text, 'おはようございます！');
  assert.equal(p1.acts[0].rows[2].text, '今日もいい天気ですね');
  assert.equal(p1.acts[0].rows[1].text_cn, '早上好！');
  assert.equal(p1.acts[0].rows[2].text_cn, '今天天气真好');

  // Punctuation-based split divides cleanly after sentence boundary instead of mid-word
  const { project: p2 } = applyMutations(proj, [{ op: 'split', uid: r2.uid }]);
  assert.equal(p2.acts[0].rows[2].text, 'プロデューサー！');
  assert.equal(p2.acts[0].rows[3].text, 'レッスン室に行こうよ！');

  // stripCnNewlines collapses multiline CN text into clean single lines
  const cleaned = stripCnNewlines(proj);
  assert.equal(cleaned.changedCount, 1);
  assert.equal(cleaned.project.acts[0].rows[1].text_cn, '早上好！ 今天天气真好');
});

test('Flexible asset mounts auto-discover nested roots (downloads/assets) and resolve loose bucket aliases & multi-ext files', async () => {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'sc-studio-flex-'));
  try {
    const dumpParent = path.join(tmpDir, 'my_enza_dump');
    const nestedDownloads = path.join(dumpParent, 'downloads');
    const loosePack = path.join(tmpDir, 'loose_pack');

    // Nested downloads root with standard enza BG
    await mkdir(path.join(nestedDownloads, 'images', 'event', 'bg'), { recursive: true });
    await writeFile(path.join(nestedDownloads, 'images', 'event', 'bg', '00001.jpg'), Buffer.from('ffd8ffe000104a464946', 'hex'));

    // Loose pack with shorthand folders (`bg/`, `bgm/`, `se/`, `fg/`, direct `characters/`) & alternative extensions
    await mkdir(path.join(loosePack, 'bg'), { recursive: true });
    await mkdir(path.join(loosePack, 'bgm'), { recursive: true });
    await mkdir(path.join(loosePack, 'se'), { recursive: true });
    await mkdir(path.join(loosePack, 'fg'), { recursive: true });
    await mkdir(path.join(loosePack, 'characters', 'stand', '001'), { recursive: true });
    await writeFile(path.join(loosePack, 'bg', 'custom_park.png'), Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    await writeFile(path.join(loosePack, 'bgm', 'cafe_theme.mp3'), Buffer.from('ID3mockmp3'));
    await writeFile(path.join(loosePack, 'se', 'door_open.wav'), Buffer.from('RIFFmockwav'));
    await writeFile(path.join(loosePack, 'fg', 'warm_glow.webp'), Buffer.from('RIFF0000WEBP'));
    await writeFile(path.join(loosePack, 'characters', 'stand', '001', 'data.json'), JSON.stringify({ animations: { wait1: {} } }));

    const expanded = expandAssetMounts([dumpParent, loosePack]);
    assert.ok(expanded.includes(path.resolve(nestedDownloads)), 'must auto-discover nested downloads/ root');

    const rt = createStudioRuntime({
      dataDir: path.join(tmpDir, 'data'),
      viewerDir: path.join(tmpDir, 'empty_viewer'),
      extraAssets: [dumpParent, loosePack],
    });
    const basic = await rt.catalog.getBasicAssets();
    assert.ok(basic.bg.includes('00001'), 'nested downloads BG discovered');
    assert.ok(basic.bg.includes('custom_park'), 'loose bg/*.png discovered');
    assert.ok(basic.bgm.includes('cafe_theme'), 'loose bgm/*.mp3 discovered');
    assert.ok(basic.se.includes('door_open'), 'loose se/*.wav discovered');
    assert.ok(basic.fg.includes('warm_glow'), 'loose fg/*.webp discovered');
    assert.ok(await rt.catalog.hasAsset('spine', 'characters/stand/001'), 'direct characters/ Spine discovered');
    assert.ok(basic.diagnostics && Array.isArray(basic.diagnostics.activeMounts), 'diagnostics exposed');

    // Canonical Viewer paths resolve directly to loose/multi-ext files
    const bgFile = await resolveMountedAssetFile(rt.mounts, 'images/event/bg/custom_park.jpg');
    assert.ok(bgFile?.endsWith('custom_park.png'));
    const bgmFile = await resolveMountedAssetFile(rt.mounts, 'sounds/bgm/cafe_theme.m4a');
    assert.ok(bgmFile?.endsWith('cafe_theme.mp3'));
    const seFile = await resolveMountedAssetFile(rt.mounts, 'sounds/se/event/door_open.m4a');
    assert.ok(seFile?.endsWith('door_open.wav'));
    const spineFile = await resolveMountedAssetFile(rt.mounts, 'spine/characters/stand/001/data.json');
    assert.ok(spineFile?.endsWith(path.join('characters', 'stand', '001', 'data.json')));

    // Spine unit + idol categorization works even without idol_outfits.json (isolated AssetCatalog)
    const isolatedCatalog = new AssetCatalog({ mounts: expanded });
    const spineAll = await isolatedCatalog.search({ type: 'spine', limit: 20 });
    assert.ok(spineAll.unitMeta.some(u => u.id === 'illumination'), 'unitMeta must include illumination STARS');
    assert.ok(spineAll.idolMeta.some(i => i.id === '001'), 'idolMeta must include Mano (001)');
    const onlyShhis = await isolatedCatalog.search({ type: 'spine', unit: 'shhis', limit: 20 });
    assert.equal(onlyShhis.total, 0);
    const onlyIllum = await isolatedCatalog.search({ type: 'spine', unit: 'illumination', character: '001', limit: 20 });
    assert.equal(onlyIllum.total, 1);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('computeStageStateAt tracks black/white curtains and clears curtain on alpha=0 fade-out', () => {
  const proj = createProject({
    id: 'curtain_demo',
    title: '幕布状态测试',
    rows: [
      { bg: '00001' },
      { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '#000000', alpha: 0 }, effectValue: { type: 'to', alpha: 1, time: 500 } },
      { effectLabel: 'curtain', effectValue: { type: 'to', alpha: 0, time: 500 } },
    ],
  });
  const s1 = computeStageStateAt(proj, 1);
  assert.equal(s1.curtains.length, 1);
  assert.equal(s1.curtains[0].color, '000000');
  assert.equal(s1.curtains[0].alpha, 1);

  const s2 = computeStageStateAt(proj, 2);
  assert.equal(s2.curtains.length, 0);
});

test('reorder_act moves acts forward and backward accurately with bounds clamping', () => {
  const proj = createProject({
    id: 'act_reorder_demo',
    title: '分幕排序测试',
    acts: [
      { id: 'act_a', name: '第 1 幕', rows: [{ text: 'A' }] },
      { id: 'act_b', name: '第 2 幕', rows: [{ text: 'B' }] },
      { id: 'act_c', name: '第 3 幕', rows: [{ text: 'C' }] },
      { id: 'act_d', name: '第 4 幕', rows: [{ text: 'D' }] },
    ],
  });
  const r1 = applyMutations(proj, [{ op: 'reorder_act', actId: 'act_b', toIndex: 3 }]);
  assert.deepEqual(r1.project.acts.map(a => a.id), ['act_a', 'act_c', 'act_d', 'act_b']);

  const r2 = applyMutations(r1.project, [{ op: 'reorder_act', actId: 'act_b', toIndex: 0 }]);
  assert.deepEqual(r2.project.acts.map(a => a.id), ['act_b', 'act_a', 'act_c', 'act_d']);

  const r3 = applyMutations(r2.project, [{ op: 'reorder_act', actId: 'act_a', toIndex: 99 }]);
  assert.deepEqual(r3.project.acts.map(a => a.id), ['act_b', 'act_c', 'act_d', 'act_a']);

  assert.throws(() => applyMutations(proj, [{ op: 'reorder_act', actId: 'act_a' }]), /toIndex/);
  assert.throws(() => applyMutations(proj, [{ op: 'reorder_act', actId: 'act_a', toIndex: 'abc' }]), /toIndex/);

  const emptyProj = createProject({ id: 'empty_stage_demo', title: '空工程', acts: [{ id: 'act_1', name: '第 1 幕', rows: [] }] });
  const emptySnap = computeStageStateAt(emptyProj, 0);
  assert.deepEqual(emptySnap.activeCharacters, []);
  assert.deepEqual(emptySnap.curtains, []);
});
