import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  VIEWER_AUTO_BASE_WAIT_MS,
  createProject,
  ensureRowUid,
  slugifyId,
} from './schema.mjs';
import { syncAutoWaitTimes } from './scenario-model.mjs';

const IDOL_COLORS = {
  '001': '#ffbad6', '002': '#144384', '003': '#ffe012', '004': '#f84cad',
  '005': '#a846fb', '006': '#006047', '007': '#3b91c4', '008': '#d9f2ff',
  '009': '#e5461c', '010': '#f93b90', '011': '#ffc602', '012': '#89c3eb',
  '013': '#90e667', '014': '#f54275', '015': '#e75bec', '016': '#fbfafa',
  '017': '#f30100', '018': '#5ce626', '019': '#ff00ff', '020': '#50d0d0',
  '021': '#be1e3e', '022': '#7967c3', '023': '#ffc639', '024': '#ccf3dc',
  '025': '#ffdbdb', '026': '#e9e3e1', '027': '#e0b5d3', '028': '#dcc571',
  '091': '#88c9a1', ceo: '#5a6e8c',
};

/**
 * Losslessly import a legacy .scpack directory (pack.json + stories/*.scproj.json + assets/*)
 * into ShinyCommu Maker scenario project format, ingesting all custom voice/bgm/se audio.
 */
export async function importScpack({
  scpackDir,
  audioIngest,
  projectId = null,
  groupByBeat = true,
} = {}) {
  const root = path.resolve(scpackDir);
  const packFile = path.join(root, 'pack.json');
  const st = await stat(packFile).catch(() => null);
  if (!st?.isFile()) throw new Error(`找不到有效的 .scpack 清单：${packFile}`);

  const pack = JSON.parse(await readFile(packFile, 'utf8'));
  const id = projectId || slugifyId(pack.id || path.basename(root, '.scpack'), 'scpack');
  const title = pack.name || pack.nameZh || id;

  // 1. Build cast table
  const cast = Object.entries(pack.characters || {}).map(([charLabel, info]) => ({
    charLabel,
    speaker: info.name || charLabel,
    nameZh: info.nameZh || info.name || charLabel,
    charType: info.charType || 'characters',
    charCategory: info.charCategory || 'stand',
    charId: info.charId || '',
    color: IDOL_COLORS[info.charId] || '#7cc6ff',
  }));

  // 2. Gather custom media assets to ingest (voice, bgm, se)
  const batchItems = [];
  const oldToNew = { voice: new Map(), bgm: new Map(), se: new Map() };
  const bgmOnceSet = new Set();

  for (const kind of ['voice', 'bgm', 'se']) {
    const entries = Object.entries(pack.assets?.[kind] || {});
    for (const [oldId, info] of entries) {
      if (!info?.file) continue;
      const srcPath = path.join(root, info.file);
      const exists = await stat(srcPath).catch(() => null);
      if (!exists?.isFile()) continue;
      const slug = slugifyId(oldId, kind);
      const newId = `studio/${id}/${slug}`;
      oldToNew[kind].set(oldId, newId);
      if (kind === 'bgm' && info['x-once']) bgmOnceSet.add(oldId);
      batchItems.push({
        kind,
        filePath: srcPath,
        slug,
        title: info.titleZh || info.title || oldId,
        extra: {
          oldId,
          origin: info.origin || 'scpack',
          once: Boolean(info['x-once']),
          sourceStartMs: info['x-sourceStartMs'],
          sourceEndMs: info['x-sourceEndMs'],
        },
      });
    }
  }

  const ingested = batchItems.length
    ? await audioIngest.ingestLocalBatch({ projectId: id, items: batchItems })
    : [];

  const media = { voice: {}, bgm: {}, se: {} };
  for (const item of ingested) {
    media[item.kind][item.id] = {
      title: item.title,
      durationMs: item.durationMs ?? null,
      origin: item.extra?.origin || 'scpack',
      ...(item.kind === 'bgm' && item.extra?.once ? { once: true } : {}),
      ...(item.extra?.sourceStartMs !== undefined ? { sourceStartMs: item.extra.sourceStartMs } : {}),
      ...(item.extra?.sourceEndMs !== undefined ? { sourceEndMs: item.extra.sourceEndMs } : {}),
    };
  }

  // 3. Load stories & convert lines into acts
  const stories = Array.isArray(pack.stories) && pack.stories.length
    ? pack.stories
    : [{ id: 'scene_01', file: 'stories/scene_01.scproj.json', title }];

  const seenUids = new Set();
  const acts = [];
  let hasSlotTiming = false;

  for (let sIdx = 0; sIdx < stories.length; sIdx += 1) {
    const storyMeta = stories[sIdx];
    const storyPath = path.join(root, storyMeta.file);
    const storyJson = JSON.parse(await readFile(storyPath, 'utf8'));
    const rawLines = Array.isArray(storyJson.lines) ? storyJson.lines : [];

    const convertedLines = rawLines.map(raw => {
      const beatId = raw._meta?.['x-beatId'] || null;
      const beatTitle = raw._meta?.['x-beatTitle'] || null;
      const row = ensureRowUid(raw, seenUids);

      // Rewrite custom asset references to studio/<id>/<slug>
      if (typeof row.voice === 'string' && oldToNew.voice.has(row.voice)) {
        row.voice = oldToNew.voice.get(row.voice);
      }
      if (typeof row.bgm === 'string' && oldToNew.bgm.has(row.bgm)) {
        const oldBgm = row.bgm;
        row.bgm = oldToNew.bgm.get(oldBgm);
        if (bgmOnceSet.has(oldBgm) && row.bgmLoop === undefined) {
          row.bgmLoop = false;
        }
      }
      if (typeof row.se === 'string' && oldToNew.se.has(row.se)) {
        row.se = oldToNew.se.get(row.se);
      }
      if (typeof row._studio?.slotMs === 'number' && row._studio.slotMs > 0) {
        hasSlotTiming = true;
      }
      return { row, beatId, beatTitle };
    });

    if (groupByBeat && convertedLines.some(item => item.beatId || item.beatTitle)) {
      let currentAct = null;
      let actSeq = 0;
      for (const item of convertedLines) {
        const groupKey = item.beatId || item.beatTitle || `act_${actSeq}`;
        if (!currentAct || currentAct._groupKey !== groupKey) {
          actSeq += 1;
          currentAct = {
            _groupKey: groupKey,
            id: slugifyId(`${storyMeta.id || 's'}_${groupKey}_${actSeq}`, 'act'),
            name: item.beatTitle || storyMeta.titleZh || storyMeta.title || `第 ${acts.length + 1} 幕`,
            rows: [],
          };
          acts.push(currentAct);
        }
        currentAct.rows.push(item.row);
      }
    } else {
      acts.push({
        id: slugifyId(storyMeta.id || `act_${sIdx + 1}`, 'act'),
        name: storyMeta.titleZh || storyMeta.title || `第 ${sIdx + 1} 幕`,
        rows: convertedLines.map(x => x.row),
      });
    }
  }

  for (const act of acts) delete act._groupKey;

  let project = createProject({
    id,
    title,
    cast,
    media,
    acts: acts.length ? acts : undefined,
    settings: {
      previewMode: 'transCover',
      timingMode: hasSlotTiming ? 'slot_sync' : 'standard',
      viewerAutoBaseWaitMs: VIEWER_AUTO_BASE_WAIT_MS,
    },
  });

  // Sync Viewer-accurate autoWaitTime for slot-based projects (e.g. Mano broadcast)
  let timingReport = null;
  if (hasSlotTiming) {
    const synced = syncAutoWaitTimes(project);
    project = synced.project;
    timingReport = {
      updatedCount: synced.updatedCount,
      maxDriftMs: synced.maxDriftMs,
      drifts: synced.drifts,
    };
  }

  return {
    project,
    importedMedia: {
      voice: Object.keys(media.voice).length,
      bgm: Object.keys(media.bgm).length,
      se: Object.keys(media.se).length,
    },
    timingReport,
  };
}
