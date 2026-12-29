import {
  VIEWER_AUTO_BASE_WAIT_MS,
  cleanTrackForViewer,
  defaultSettings,
  dialogue,
  ensureRowUid,
  japanese,
  chinese,
  newUid,
  normalizeChapterPopup,
  validateProject,
} from './schema.mjs';

export function flattenRows(project) {
  const list = [];
  let flatIndex = 0;
  for (let actIndex = 0; actIndex < project.acts.length; actIndex += 1) {
    const act = project.acts[actIndex];
    for (let rowIndex = 0; rowIndex < act.rows.length; rowIndex += 1) {
      const row = act.rows[rowIndex];
      list.push({
        flatIndex,
        actIndex,
        actId: act.id,
        actName: act.name,
        rowIndex,
        uid: row.uid,
        row,
      });
      flatIndex += 1;
    }
  }
  return list;
}

export function findRowByUid(project, uid) {
  let flatIndex = 0;
  for (let actIndex = 0; actIndex < project.acts.length; actIndex += 1) {
    const act = project.acts[actIndex];
    for (let rowIndex = 0; rowIndex < act.rows.length; rowIndex += 1) {
      const row = act.rows[rowIndex];
      if (row.uid === uid) {
        return { flatIndex, actIndex, act, rowIndex, row };
      }
      flatIndex += 1;
    }
  }
  return null;
}

export function findActById(project, actId) {
  const actIndex = project.acts.findIndex(act => act.id === actId);
  if (actIndex < 0) return null;
  return { actIndex, act: project.acts[actIndex] };
}

function collectAllUids(project) {
  const set = new Set();
  for (const act of project.acts) {
    for (const row of act.rows) set.add(row.uid);
  }
  return set;
}

export function applyMutations(project, operations) {
  if (!Array.isArray(operations) || !operations.length) {
    throw new Error('operations 必须是非空数组');
  }
  const next = structuredClone(validateProject(project));
  const seenUids = collectAllUids(next);
  const summary = {
    inserted: 0,
    updated: 0,
    deleted: 0,
    moved: 0,
    merged: 0,
    split: 0,
    touchedUids: [],
    createdUids: [],
  };
  const touch = uid => {
    if (uid && !summary.touchedUids.includes(uid)) summary.touchedUids.push(uid);
  };

  for (const op of operations) {
    if (!op || typeof op !== 'object') throw new Error('操作项格式无效');
    switch (op.op) {
      case 'update_title': {
        if (typeof op.title !== 'string') throw new Error('title 必须是字符串');
        next.title = op.title;
        break;
      }
      case 'update_settings': {
        if (!op.patch || typeof op.patch !== 'object') throw new Error('settings patch 无效');
        const merged = { ...next.settings, ...op.patch };
        if (op.patch.chapterPopup !== undefined) {
          merged.chapterPopup = normalizeChapterPopup({
            ...(next.settings?.chapterPopup || {}),
            ...(op.patch.chapterPopup || {}),
          });
        }
        next.settings = defaultSettings(merged);
        break;
      }
      case 'upsert_cast': {
        const m = op.member;
        if (!m || typeof m !== 'object' || !m.charLabel) throw new Error('cast member 需要 charLabel');
        const idx = next.cast.findIndex(item => item.charLabel === m.charLabel);
        if (idx >= 0) next.cast[idx] = { ...next.cast[idx], ...m };
        else next.cast.push(structuredClone(m));
        break;
      }
      case 'remove_cast': {
        next.cast = next.cast.filter(item => item.charLabel !== op.charLabel);
        break;
      }
      case 'add_act': {
        const id = op.id || newUid('act');
        if (next.acts.some(a => a.id === id)) throw new Error(`幕 ID 已存在：${id}`);
        const rows = (Array.isArray(op.rows) && op.rows.length ? op.rows : [{}]).map(r => {
          const item = ensureRowUid(r, seenUids);
          summary.createdUids.push(item.uid);
          touch(item.uid);
          summary.inserted += 1;
          return item;
        });
        const newAct = { id, name: op.name || `第 ${next.acts.length + 1} 幕`, rows };
        if (op.afterActId) {
          const idx = next.acts.findIndex(a => a.id === op.afterActId);
          if (idx < 0) throw new Error(`找不到幕：${op.afterActId}`);
          next.acts.splice(idx + 1, 0, newAct);
        } else {
          next.acts.push(newAct);
        }
        break;
      }
      case 'rename_act': {
        const target = findActById(next, op.actId);
        if (!target) throw new Error(`找不到幕：${op.actId}`);
        if (typeof op.name !== 'string') throw new Error('幕名称必须是字符串');
        target.act.name = op.name;
        break;
      }
      case 'delete_act': {
        if (next.acts.length <= 1) throw new Error('至少需要保留一幕');
        const target = findActById(next, op.actId);
        if (!target) throw new Error(`找不到幕：${op.actId}`);
        for (const r of target.act.rows) {
          seenUids.delete(r.uid);
          summary.deleted += 1;
        }
        next.acts.splice(target.actIndex, 1);
        break;
      }
      case 'reorder_act': {
        const target = findActById(next, op.actId);
        if (!target) throw new Error(`找不到幕：${op.actId}`);
        const rawToIndex = Number(op.toIndex);
        if (!Number.isFinite(rawToIndex)) throw new Error('reorder_act 需要有效的整数 toIndex');
        const toIndex = Math.max(0, Math.min(next.acts.length - 1, Math.trunc(rawToIndex)));
        const [removed] = next.acts.splice(target.actIndex, 1);
        next.acts.splice(toIndex, 0, removed);
        break;
      }
      case 'insert': {
        const rawList = Array.isArray(op.rows) ? op.rows : (op.row ? [op.row] : [{}]);
        const items = rawList.map(r => {
          if (r && typeof r.uid === 'string' && seenUids.has(r.uid)) {
            throw new Error(`插入行的 uid 已存在：${r.uid}`);
          }
          const item = ensureRowUid(r, seenUids);
          summary.createdUids.push(item.uid);
          touch(item.uid);
          return item;
        });
        let targetAct;
        let insertAt;
        if (op.afterUid) {
          const loc = findRowByUid(next, op.afterUid);
          if (!loc) throw new Error(`找不到行：${op.afterUid}`);
          targetAct = loc.act;
          insertAt = loc.rowIndex + 1;
        } else if (op.beforeUid) {
          const loc = findRowByUid(next, op.beforeUid);
          if (!loc) throw new Error(`找不到行：${op.beforeUid}`);
          targetAct = loc.act;
          insertAt = loc.rowIndex;
        } else {
          const actInfo = op.actId ? findActById(next, op.actId) : { act: next.acts[0] };
          if (!actInfo) throw new Error(`找不到幕：${op.actId}`);
          targetAct = actInfo.act;
          insertAt = Number.isInteger(op.index)
            ? Math.max(0, Math.min(targetAct.rows.length, op.index))
            : targetAct.rows.length;
        }
        targetAct.rows.splice(insertAt, 0, ...items);
        summary.inserted += items.length;
        break;
      }
      case 'update':
      case 'batch_update': {
        const uids = op.op === 'batch_update' ? (op.uids || []) : [op.uid];
        if (!uids.length) throw new Error('缺少目标 uid');
        for (const uid of uids) {
          const loc = findRowByUid(next, uid);
          if (!loc) throw new Error(`找不到行：${uid}`);
          const row = loc.row;
          if (op.patch && typeof op.patch === 'object') {
            for (const [k, v] of Object.entries(op.patch)) {
              if (k === 'uid') continue;
              if (v === undefined || v === null) delete row[k];
              else row[k] = structuredClone(v);
            }
          }
          if (Array.isArray(op.unset)) {
            for (const k of op.unset) {
              if (k !== 'uid') delete row[k];
            }
          }
          if (op.studioPatch && typeof op.studioPatch === 'object') {
            const studio = { ...(row._studio || {}) };
            for (const [k, v] of Object.entries(op.studioPatch)) {
              if (v === undefined || v === null) delete studio[k];
              else studio[k] = structuredClone(v);
            }
            if (Object.keys(studio).length) row._studio = studio;
            else delete row._studio;
          }
          touch(uid);
          summary.updated += 1;
        }
        break;
      }
      case 'delete': {
        const uids = Array.isArray(op.uids) ? op.uids : [op.uid];
        for (const uid of uids) {
          const loc = findRowByUid(next, uid);
          if (!loc) throw new Error(`找不到行：${uid}`);
          loc.act.rows.splice(loc.rowIndex, 1);
          seenUids.delete(uid);
          summary.deleted += 1;
        }
        break;
      }
      case 'move': {
        const loc = findRowByUid(next, op.uid);
        if (!loc) throw new Error(`找不到行：${op.uid}`);
        const [row] = loc.act.rows.splice(loc.rowIndex, 1);
        let destAct = loc.act;
        let destIndex = loc.rowIndex;
        if (op.afterUid) {
          const anchor = findRowByUid(next, op.afterUid);
          if (!anchor) throw new Error(`找不到锚点行：${op.afterUid}`);
          destAct = anchor.act;
          destIndex = anchor.rowIndex + 1;
        } else if (op.beforeUid) {
          const anchor = findRowByUid(next, op.beforeUid);
          if (!anchor) throw new Error(`找不到锚点行：${op.beforeUid}`);
          destAct = anchor.act;
          destIndex = anchor.rowIndex;
        } else {
          if (op.targetActId) {
            const actInfo = findActById(next, op.targetActId);
            if (!actInfo) throw new Error(`找不到目标幕：${op.targetActId}`);
            destAct = actInfo.act;
          }
          destIndex = Number.isInteger(op.toIndex)
            ? Math.max(0, Math.min(destAct.rows.length, op.toIndex))
            : destAct.rows.length;
        }
        destAct.rows.splice(destIndex, 0, row);
        touch(row.uid);
        summary.moved += 1;
        break;
      }
      case 'merge': {
        const uids = Array.isArray(op.uids) ? op.uids : [];
        if (uids.length < 2) throw new Error('merge 至少需要 2 个 uid');
        const locs = uids.map(uid => {
          const loc = findRowByUid(next, uid);
          if (!loc) throw new Error(`找不到行：${uid}`);
          return loc;
        });
        locs.sort((a, b) => a.flatIndex - b.flatIndex);
        const primary = locs[0].row;
        const sepJa = op.separatorJa ?? '\r\n';
        const sepCn = op.separatorCn ?? '';
        const jaParts = locs.map(l => japanese(l.row)).filter(Boolean);
        const cnParts = locs.map(l => chinese(l.row)).filter(Boolean);
        if (jaParts.length) primary.text = jaParts.join(sepJa);
        if (cnParts.length) primary.text_cn = cnParts.join(sepCn);

        const slotTotal = locs.reduce((acc, l) => acc + (Number(l.row._studio?.slotMs) || 0), 0);
        const starts = locs.map(l => l.row._studio?.sourceStartMs).filter(v => typeof v === 'number');
        const ends = locs.map(l => l.row._studio?.sourceEndMs).filter(v => typeof v === 'number');
        if (slotTotal > 0 || starts.length || ends.length) {
          primary._studio = { ...(primary._studio || {}) };
          if (slotTotal > 0) {
            primary._studio.slotMs = slotTotal;
            const baseWait = next.settings?.viewerAutoBaseWaitMs ?? VIEWER_AUTO_BASE_WAIT_MS;
            primary.autoWaitTime = Math.max(1, Math.round(slotTotal) - baseWait);
          }
          if (starts.length) primary._studio.sourceStartMs = Math.min(...starts);
          if (ends.length) primary._studio.sourceEndMs = Math.max(...ends);
        }
        // Delete merged followers in reverse order
        for (const extra of locs.slice(1).reverse()) {
          const curLoc = findRowByUid(next, extra.row.uid);
          if (curLoc) {
            curLoc.act.rows.splice(curLoc.rowIndex, 1);
            seenUids.delete(extra.row.uid);
          }
        }
        touch(primary.uid);
        summary.merged += locs.length - 1;
        break;
      }
      case 'split': {
        const loc = findRowByUid(next, op.uid);
        if (!loc) throw new Error(`找不到行：${op.uid}`);
        const row = loc.row;
        const ja = japanese(row);
        const cn = chinese(row);
        if (!ja && !cn) {
          throw new Error('当前行没有可拆分的台词内容（纯演出/停顿行无法拆行）');
        }
        const smartSplitPos = text => {
          if (!text || text.length < 2) return text.length;
          const mid = text.length / 2;
          // 1. Prefer existing newline closest to midpoint
          const nlMatches = [...text.matchAll(/\r?\n/g)];
          if (nlMatches.length) {
            nlMatches.sort((a, b) => Math.abs((a.index + a[0].length / 2) - mid) - Math.abs((b.index + b[0].length / 2) - mid));
            return nlMatches[0].index + nlMatches[0][0].length;
          }
          // 2. Prefer sentence/clause punctuation within 22%..78% of text
          const minIdx = Math.max(1, Math.floor(text.length * 0.22));
          const maxIdx = Math.min(text.length - 1, Math.ceil(text.length * 0.78));
          let best = -1;
          let bestDist = Infinity;
          for (let i = minIdx; i <= maxIdx; i += 1) {
            if (/[。！？…、，,.!?]/.test(text[i])) {
              const cut = i + 1;
              if (cut >= text.length) continue;
              const d = Math.abs(cut - mid);
              if (d < bestDist) { bestDist = d; best = cut; }
            }
          }
          if (best > 0) return best;
          return Math.floor(text.length / 2);
        };
        const splitJaAt = Number.isInteger(op.atJa) ? op.atJa : smartSplitPos(ja);
        const splitCnAt = Number.isInteger(op.atCn) ? op.atCn : smartSplitPos(cn);
        const firstJa = ja.slice(0, splitJaAt).trim();
        const secondJa = ja.slice(splitJaAt).trim();
        const firstCn = cn.slice(0, splitCnAt).trim();
        const secondCn = cn.slice(splitCnAt).trim();

        const secondRow = ensureRowUid({
          speaker: row.speaker,
          text: secondJa,
          ...(secondCn ? { text_cn: secondCn } : {}),
          ...(row.textCtrl ? { textCtrl: row.textCtrl } : {}),
          ...(row.textFrame ? { textFrame: row.textFrame } : {}),
        }, seenUids);

        row.text = firstJa;
        if (firstCn) row.text_cn = firstCn;
        else delete row.text_cn;

        if (typeof row._studio?.slotMs === 'number' && row._studio.slotMs > 0) {
          const ratio = ja.length > 0 ? Math.max(0.2, Math.min(0.8, firstJa.length / ja.length)) : 0.5;
          const slot1 = Math.round(row._studio.slotMs * ratio);
          const slot2 = Math.max(100, row._studio.slotMs - slot1);
          const baseWait = next.settings?.viewerAutoBaseWaitMs ?? VIEWER_AUTO_BASE_WAIT_MS;
          row._studio.slotMs = slot1;
          row.autoWaitTime = Math.max(1, slot1 - baseWait);
          secondRow._studio = {
            ...(row._studio.offScreen ? { offScreen: true } : {}),
            slotMs: slot2,
            ...(typeof row._studio.sourceStartMs === 'number' ? { sourceStartMs: row._studio.sourceStartMs + slot1 } : {}),
          };
          secondRow.autoWaitTime = Math.max(1, slot2 - baseWait);
        }
        loc.act.rows.splice(loc.rowIndex + 1, 0, secondRow);
        summary.createdUids.push(secondRow.uid);
        touch(row.uid);
        touch(secondRow.uid);
        summary.split += 1;
        break;
      }
      default:
        throw new Error(`不支持的操作类型：${op.op}`);
    }
  }

  return { project: validateProject(next), summary };
}

export function stripTrailingJapanesePeriod(text) {
  if (typeof text !== 'string' || !text) return text;
  // Remove trailing 。 at string end or right before closing Japanese quotes/parens
  return text
    .replace(/。([」』）\)]*)\s*$/u, '$1');
}

export function stripTrailingPeriods(project, { actId = null, uids = null } = {}) {
  const next = structuredClone(validateProject(project));
  const uidSet = Array.isArray(uids) ? new Set(uids) : null;
  const changedUids = [];
  for (const act of next.acts) {
    if (actId && act.id !== actId) continue;
    for (const row of act.rows) {
      if (uidSet && !uidSet.has(row.uid)) continue;
      if (typeof row.text === 'string') {
        const cleaned = stripTrailingJapanesePeriod(row.text);
        if (cleaned !== row.text) {
          row.text = cleaned;
          if (typeof row.text_ja === 'string') row.text_ja = cleaned;
          changedUids.push(row.uid);
        }
      }
    }
  }
  return { project: next, changedCount: changedUids.length, changedUids };
}

export function stripCnNewlines(project, { actId = null, uids = null } = {}) {
  const next = structuredClone(validateProject(project));
  const uidSet = Array.isArray(uids) ? new Set(uids) : null;
  const changedUids = [];
  for (const act of next.acts) {
    if (actId && act.id !== actId) continue;
    for (const row of act.rows) {
      if (uidSet && !uidSet.has(row.uid)) continue;
      if (typeof row.text_cn === 'string' && /[\r\n]/.test(row.text_cn)) {
        row.text_cn = row.text_cn.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
        changedUids.push(row.uid);
      }
    }
  }
  return { project: next, changedCount: changedUids.length, changedUids };
}

export function syncAutoWaitTimes(project, { baseWaitMs = null } = {}) {
  const next = structuredClone(validateProject(project));
  const base = baseWaitMs ?? next.settings?.viewerAutoBaseWaitMs ?? VIEWER_AUTO_BASE_WAIT_MS;
  let updatedCount = 0;
  let slotRowCount = 0;
  const drifts = [];
  let segTime = 0;
  let activeSeg = null;
  let seenDialogueInSeg = false;

  for (const entry of flattenRows(next)) {
    const row = entry.row;
    const studio = row._studio || {};
    if (typeof row.bgm === 'string' && row.bgm && !['off', 'fade_out', 'pause', 'resume'].includes(row.bgm)) {
      activeSeg = row.bgm;
      segTime = 0;
      seenDialogueInSeg = false;
    } else if (row.bgm === 'off' || row.bgm === 'fade_out') {
      activeSeg = null;
      segTime = 0;
      seenDialogueInSeg = false;
    }

    if (dialogue(row)) {
      if (typeof studio.slotMs === 'number' && studio.slotMs > 0) {
        slotRowCount += 1;
        const targetAuto = Math.max(1, Math.round(studio.slotMs) - base);
        if (row.autoWaitTime !== targetAuto) {
          row.autoWaitTime = targetAuto;
          updatedCount += 1;
        }
        if (activeSeg && typeof studio.sourceStartMs === 'number') {
          const driftMs = segTime - Math.round(studio.sourceStartMs);
          if (driftMs !== 0) {
            drifts.push({
              uid: row.uid,
              flatIndex: entry.flatIndex,
              bgm: activeSeg,
              expectedMs: Math.round(studio.sourceStartMs),
              actualMs: segTime,
              driftMs,
            });
          }
        }
        segTime += base + targetAuto;
        seenDialogueInSeg = true;
      }
    } else if (row.waitType === 'time' && typeof row.waitTime === 'number' && activeSeg && !seenDialogueInSeg) {
      segTime += Math.round(row.waitTime);
    }
  }

  const maxDriftMs = drifts.reduce((max, item) => Math.max(max, Math.abs(item.driftMs)), 0);
  return { project: next, updatedCount, slotRowCount, drifts, maxDriftMs };
}

function isCommand(val) {
  return ['on', 'off', 'pause', 'resume', 'fade_out'].includes(val);
}

/**
 * Compute deterministic cumulative stage state at a target flat row index.
 * Used both for instant single-row Viewer preview (<30ms) and play-from-row setup.
 */
export function computeStageStateAt(project, targetFlatIndex) {
  const flat = flattenRows(project);
  if (!flat.length) {
    return {
      flatIndex: 0,
      actIndex: 0,
      rowIndex: 0,
      uid: null,
      bg: null,
      bgOff: false,
      fg: null,
      middleFg: null,
      still: null,
      stillType: null,
      stillId: null,
      textFrame: '001',
      bgm: null,
      bgmLoop: true,
      activeCharacters: [],
      curtains: [],
      currentRow: null,
    };
  }
  const clamped = Math.max(0, Math.min(flat.length - 1, targetFlatIndex));
  const state = {
    bg: null,
    bgOff: false,
    fg: null,
    middleFg: null,
    still: null,
    stillType: null,
    stillId: null,
    textFrame: '001',
    bgm: null,
    bgmLoop: true,
    characters: {},
    curtains: {},
  };

  for (let i = 0; i <= clamped; i += 1) {
    const row = flat[i].row;
    if (row.bg !== undefined) {
      state.bg = row.bg === 'off' ? null : row.bg;
      state.bgOff = row.bg === 'off';
    }
    if (row.fg !== undefined) {
      state.fg = row.fg === 'off' ? null : row.fg;
    }
    if (row.middleFg !== undefined) {
      state.middleFg = row.middleFg === 'off' ? null : row.middleFg;
    }
    if (row.still !== undefined) {
      state.still = row.still === 'off' ? null : row.still;
      state.stillType = null;
      state.stillId = null;
    }
    if (row.stillType && row.stillId) {
      state.stillType = row.stillType;
      state.stillId = row.stillId;
      state.still = null;
    }
    if (row.stillCtrl === 'off') {
      state.still = null;
      state.stillType = null;
      state.stillId = null;
    }
    if (row.textFrame !== undefined) {
      state.textFrame = row.textFrame;
    }
    if (row.bgm !== undefined) {
      if (row.bgm === 'off' || row.bgm === 'fade_out') {
        state.bgm = null;
        state.bgmLoop = true;
      } else if (!isCommand(row.bgm)) {
        state.bgm = row.bgm;
        state.bgmLoop = row.bgmLoop !== false;
      }
    }
    if (row.charLabel) {
      const prev = state.characters[row.charLabel] || {
        charLabel: row.charLabel,
        charType: null,
        charCategory: 'stand',
        charId: null,
        charPosition: { x: 568, y: 640, order: 0 },
        charScale: 1,
        charAnim1: null,
        charAnim2: null,
        charAnim3: null,
        charAnim4: null,
        charAnim5: null,
        charLipAnim: null,
        visible: true,
      };
      const charState = { ...prev };
      if (row.charType) charState.charType = row.charType;
      if (row.charCategory) charState.charCategory = row.charCategory;
      if (row.charId) {
        charState.charId = row.charId;
        charState.visible = true;
      }
      if (row.charPosition && typeof row.charPosition === 'object') {
        charState.charPosition = { ...charState.charPosition, ...row.charPosition };
      }
      if (typeof row.charScale === 'number') charState.charScale = row.charScale;
      for (const k of ['charAnim1', 'charAnim2', 'charAnim3', 'charAnim4', 'charAnim5', 'charLipAnim']) {
        if (row[k] !== undefined) charState[k] = row[k];
      }
      if (row.charEffect && typeof row.charEffect === 'object') {
        if (row.charEffect.type === 'to' && row.charEffect.alpha === 0) {
          charState.visible = false;
        } else if (row.charEffect.type === 'from' && row.charEffect.alpha === 0) {
          charState.visible = true;
        } else if (row.charEffect.type === 'to' && typeof row.charEffect.alpha === 'number' && row.charEffect.alpha > 0) {
          charState.visible = true;
        }
      }
      state.characters[row.charLabel] = charState;
    }
    if (row.effectLabel && row.effectTarget?.type === 'rect') {
      const alpha = row.effectValue?.alpha ?? row.effectTarget.alpha ?? 1;
      if (alpha <= 0) delete state.curtains[row.effectLabel];
      else {
        const rawColor = String(row.effectTarget.color || '000000').trim().replace(/^#/, '').replace(/^0x/i, '');
        state.curtains[row.effectLabel] = {
          effectLabel: row.effectLabel,
          color: rawColor || '000000',
          alpha,
        };
      }
    } else if (row.effectLabel && state.curtains[row.effectLabel] && typeof row.effectValue?.alpha === 'number') {
      if (row.effectValue.alpha <= 0) delete state.curtains[row.effectLabel];
      else state.curtains[row.effectLabel] = { ...state.curtains[row.effectLabel], alpha: row.effectValue.alpha };
    }
  }

  const target = flat[clamped];
  const activeCharacters = Object.values(state.characters).filter(c => c.visible && c.charType && c.charId);
  return {
    flatIndex: clamped,
    actIndex: target.actIndex,
    actId: target.actId,
    rowIndex: target.rowIndex,
    uid: target.uid,
    bg: state.bg,
    bgOff: state.bgOff,
    fg: state.fg,
    middleFg: state.middleFg,
    still: state.still,
    stillType: state.stillType,
    stillId: state.stillId,
    textFrame: state.textFrame,
    bgm: state.bgm,
    bgmLoop: state.bgmLoop,
    activeCharacters,
    curtains: Object.values(state.curtains),
    currentRow: cleanTrackForViewer(target.row),
  };
}

/**
 * Build synthetic instant-setup prefix tracks + real tracks starting at targetFlatIndex
 * so AdvPlayer can start live playback cleanly from any row.
 */
export function buildStartFromRowTracks(project, targetFlatIndex, { includeBgm = true } = {}) {
  const flat = flattenRows(project);
  if (!flat.length) return { tracks: [], prefixCount: 0, startFlatIndex: 0 };
  const start = Math.max(0, Math.min(flat.length - 1, targetFlatIndex));
  const prefix = [];

  if (start > 0) {
    const prevState = computeStageStateAt(project, start - 1);
    const setupBase = {};
    if (prevState.bg) setupBase.bg = prevState.bg;
    if (prevState.fg) setupBase.fg = prevState.fg;
    if (prevState.middleFg) setupBase.middleFg = prevState.middleFg;
    if (prevState.still) setupBase.still = prevState.still;
    if (prevState.stillType && prevState.stillId) {
      setupBase.stillType = prevState.stillType;
      setupBase.stillId = prevState.stillId;
    }
    if (prevState.textFrame) setupBase.textFrame = prevState.textFrame;
    if (includeBgm && prevState.bgm) {
      setupBase.bgm = prevState.bgm;
      setupBase.bgmLoop = prevState.bgmLoop;
    }
    if (Object.keys(setupBase).length) prefix.push(setupBase);

    for (const ch of prevState.activeCharacters) {
      const charTrack = {
        charLabel: ch.charLabel,
        charType: ch.charType,
        charCategory: ch.charCategory || 'stand',
        charId: ch.charId,
        charPosition: ch.charPosition,
      };
      if (ch.charScale && ch.charScale !== 1) charTrack.charScale = ch.charScale;
      if (ch.charAnim1) charTrack.charAnim1 = ch.charAnim1;
      if (ch.charAnim2) charTrack.charAnim2 = ch.charAnim2;
      prefix.push(charTrack);
    }
    for (const curtain of prevState.curtains) {
      prefix.push({
        effectLabel: curtain.effectLabel,
        effectTarget: { type: 'rect', color: curtain.color, alpha: curtain.alpha },
        effectValue: { type: 'to', alpha: curtain.alpha, time: 1 },
      });
    }
  }

  const tail = flat.slice(start).map(entry => cleanTrackForViewer(entry.row));
  return {
    tracks: [...prefix, ...tail],
    prefixCount: prefix.length,
    startFlatIndex: start,
  };
}
