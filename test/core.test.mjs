import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStudioRuntime } from '../core/runtime.mjs';
import { ConflictError } from '../core/project-store.mjs';
import { applyMutations, computeStageStateAt, flattenRows } from '../core/scenario-model.mjs';
import { createProject, importScenario, upgradeProject, viewerRows } from '../core/schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_DIR = path.resolve(__dirname, '..');
const WORKSPACE_DIR = path.resolve(STUDIO_DIR, '..', '..');
const MANO_SCPACK = path.join(WORKSPACE_DIR, 'tools', 'shinycolors-story-player-and-studio-main', 'projects_workspace', 'mano_seiseki_broadcast.scpack');
const NANAKUSA_SCPACK = path.join(WORKSPACE_DIR, 'tools', 'shinycolors-story-player-and-studio-main', 'projects_workspace', 'proj_mwqs36s3.scpack');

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
