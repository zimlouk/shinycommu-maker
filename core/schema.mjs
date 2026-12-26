function randomUuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = Math.random() * 16 | 0;
    return (ch === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

export const PROJECT_VERSION = 2;
export const VIEWER_AUTO_BASE_WAIT_MS = 800;

export const projectIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/;
export const studioVoicePattern = /^studio\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,95})$/;
export const studioMediaPattern = studioVoicePattern;

export const INTERNAL_ROW_KEYS = new Set(['uid', '_studio', '_meta', 'dur']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function newUid(prefix = 'r') {
  return `${prefix}_${randomUuid().replace(/-/g, '').slice(0, 12)}`;
}

export function slugifyId(input, fallback = 'item') {
  const cleaned = String(input || '')
    .normalize('NFKC')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned && /^[a-zA-Z0-9]/.test(cleaned) ? cleaned : `${fallback}_${randomUuid().slice(0, 8)}`;
}

export const dialogue = row => Boolean(row && (row.text || row.text_ja || row.text_cn || row.zh));
export const japanese = row => (row?.text_ja ?? row?.text ?? '');
export const chinese = row => (row?.text_cn ?? row?.zh ?? row?._meta?.zh ?? '');

export function collapseInlineBreaks(text) {
  return String(text || '').replace(/\r\n|\r|\n/g, '').trim();
}

export function normalizeJaLineBreaks(text) {
  return String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
}

export function ensureRowUid(row, seen = null) {
  const copy = structuredClone(isPlainObject(row) ? row : {});
  let uid = typeof copy.uid === 'string' && copy.uid.trim() ? copy.uid.trim()
    : (typeof copy._meta?.uid === 'string' && copy._meta.uid.trim() ? copy._meta.uid.trim() : '');
  if (!uid || (seen && seen.has(uid))) {
    do { uid = newUid('r'); } while (seen && seen.has(uid));
  }
  copy.uid = uid;
  if (seen) seen.add(uid);

  // Lift legacy zh / _meta hints into canonical fields
  if (copy.text_cn === undefined && typeof copy.zh === 'string') {
    copy.text_cn = copy.zh;
    delete copy.zh;
  }
  if (copy.text_cn === undefined && typeof copy._meta?.zh === 'string') {
    copy.text_cn = copy._meta.zh;
  }
  if (isPlainObject(copy._meta)) {
    const studio = isPlainObject(copy._studio) ? { ...copy._studio } : {};
    if (copy._meta['x-sourceStartMs'] !== undefined && studio.sourceStartMs === undefined) {
      studio.sourceStartMs = Number(copy._meta['x-sourceStartMs']);
    }
    if (copy._meta['x-sourceEndMs'] !== undefined && studio.sourceEndMs === undefined) {
      studio.sourceEndMs = Number(copy._meta['x-sourceEndMs']);
    }
    if (copy._meta['x-slotMs'] !== undefined && studio.slotMs === undefined) {
      studio.slotMs = Number(copy._meta['x-slotMs']);
    }
    if (copy._meta['x-postGapMs'] !== undefined && studio.postGapMs === undefined) {
      studio.postGapMs = Number(copy._meta['x-postGapMs']);
    }
    if (copy._meta.offScreen !== undefined && studio.offScreen === undefined) {
      studio.offScreen = Boolean(copy._meta.offScreen);
    }
    if (typeof copy._meta.note === 'string' && copy._meta.note && !studio.note) {
      studio.note = copy._meta.note;
    }
    if (Object.keys(studio).length) copy._studio = studio;
    delete copy._meta;
  }
  return copy;
}

export function createAct(number, rows = [{}], name = `第 ${number} 幕`, id = newUid('act')) {
  const seen = new Set();
  const normalizedRows = (Array.isArray(rows) ? rows : [{}]).map(row => ensureRowUid(row, seen));
  return { id, name, rows: normalizedRows };
}

export const CHAPTER_POPUP_TYPES = ['idol', 'support', 'produce', 'after'];

export function normalizeChapterPopup(raw) {
  if (!isPlainObject(raw)) {
    return { enabled: false, name: '', catIcon: 'idol', cardId: '', iconAsset: '' };
  }
  const catIcon = CHAPTER_POPUP_TYPES.includes(raw.catIcon) ? raw.catIcon : 'idol';
  return {
    enabled: Boolean(raw.enabled),
    name: String(raw.name || '').trim().slice(0, 80),
    catIcon,
    cardId: String(raw.cardId || '').trim().slice(0, 64),
    iconAsset: String(raw.iconAsset || '').trim().replace(/^\/+/, '').slice(0, 200),
  };
}

export function defaultSettings(overrides = {}) {
  const merged = {
    previewMode: 'transCover',
    timingMode: 'standard',
    viewerAutoBaseWaitMs: VIEWER_AUTO_BASE_WAIT_MS,
    ...overrides,
  };
  merged.chapterPopup = normalizeChapterPopup(overrides?.chapterPopup);
  return merged;
}

export function defaultMedia(overrides = {}) {
  return {
    voice: { ...(overrides?.voice || {}) },
    bgm: { ...(overrides?.bgm || {}) },
    se: { ...(overrides?.se || {}) },
    bg: { ...(overrides?.bg || {}) },
  };
}

export function createProject(input = '未命名作品', legacyRows = undefined) {
  const opts = typeof input === 'string'
    ? { title: input, rows: legacyRows }
    : (isPlainObject(input) ? input : {});
  const now = new Date().toISOString();
  const id = typeof opts.id === 'string' && projectIdPattern.test(opts.id)
    ? opts.id
    : randomUuid();
  const title = typeof opts.title === 'string' ? opts.title : '未命名作品';
  const seen = new Set();
  let acts;
  if (Array.isArray(opts.acts) && opts.acts.length) {
    acts = opts.acts.map((act, idx) => ({
      id: typeof act.id === 'string' && act.id ? act.id : newUid('act'),
      name: typeof act.name === 'string' ? act.name : `第 ${idx + 1} 幕`,
      rows: (Array.isArray(act.rows) ? act.rows : []).map(row => ensureRowUid(row, seen)),
    }));
  } else {
    const initialRows = Array.isArray(opts.rows) && opts.rows.length ? opts.rows : [{}];
    acts = [{
      id: newUid('act'),
      name: '第 1 幕',
      rows: initialRows.map(row => ensureRowUid(row, seen)),
    }];
  }
  return {
    version: PROJECT_VERSION,
    id,
    revision: Number.isInteger(opts.revision) && opts.revision >= 0 ? opts.revision : 1,
    title,
    createdAt: typeof opts.createdAt === 'string' ? opts.createdAt : now,
    updatedAt: typeof opts.updatedAt === 'string' ? opts.updatedAt : now,
    settings: defaultSettings(opts.settings),
    cast: Array.isArray(opts.cast) ? structuredClone(opts.cast) : [],
    media: defaultMedia(opts.media),
    acts,
  };
}

export function upgradeProject(raw, expectedId = raw?.id) {
  if (!isPlainObject(raw)) throw new Error('工程格式无效');
  if (raw.version === 1) {
    const now = new Date().toISOString();
    const seen = new Set();
    const upgraded = {
      version: PROJECT_VERSION,
      id: expectedId || raw.id,
      revision: 1,
      title: typeof raw.title === 'string' ? raw.title : '未命名作品',
      createdAt: raw.createdAt || now,
      updatedAt: raw.updatedAt || now,
      settings: defaultSettings(),
      cast: [],
      media: defaultMedia(),
      acts: (Array.isArray(raw.acts) ? raw.acts : []).map((act, index) => ({
        id: typeof act?.id === 'string' && act.id ? act.id : newUid('act'),
        name: typeof act?.name === 'string' ? act.name : `第 ${index + 1} 幕`,
        rows: (Array.isArray(act?.rows) ? act.rows : []).map(row => ensureRowUid(row, seen)),
      })),
    };
    return validateProject(upgraded, expectedId);
  }
  if (raw.version === PROJECT_VERSION) {
    const normalized = structuredClone(raw);
    normalized.settings = defaultSettings(normalized.settings);
    normalized.media = defaultMedia(normalized.media);
    if (!Array.isArray(normalized.cast)) normalized.cast = [];
    if (!Number.isInteger(normalized.revision) || normalized.revision < 0) normalized.revision = 1;
    const now = new Date().toISOString();
    if (typeof normalized.createdAt !== 'string') normalized.createdAt = now;
    if (typeof normalized.updatedAt !== 'string') normalized.updatedAt = now;
    const seen = new Set();
    if (Array.isArray(normalized.acts)) {
      for (const act of normalized.acts) {
        if (isPlainObject(act) && Array.isArray(act.rows)) {
          act.rows = act.rows.map(row => ensureRowUid(row, seen));
        }
      }
    }
    return validateProject(normalized, expectedId);
  }
  throw new Error(`不支持的工程版本：${raw.version}`);
}

export function validateProject(value, expectedId = value?.id) {
  if (!isPlainObject(value) || value.version !== PROJECT_VERSION) {
    throw new Error('工程格式无效');
  }
  if (typeof expectedId !== 'string' || !projectIdPattern.test(expectedId) || value.id !== expectedId) {
    throw new Error('工程 ID 无效或不匹配');
  }
  if (typeof value.title !== 'string') throw new Error('工程标题无效');
  if (!Number.isInteger(value.revision) || value.revision < 0) throw new Error('工程版本号无效');
  if (!Array.isArray(value.acts) || !value.acts.length) throw new Error('工程至少需要包含一幕');
  if (!isPlainObject(value.media) || !isPlainObject(value.media.voice) ||
      !isPlainObject(value.media.bgm) || !isPlainObject(value.media.se)) {
    throw new Error('工程媒体清单无效');
  }
  if (!Array.isArray(value.cast)) throw new Error('工程角色表无效');

  const actIds = new Set();
  const rowUids = new Set();
  for (const act of value.acts) {
    if (!isPlainObject(act) || typeof act.id !== 'string' || !act.id || actIds.has(act.id) ||
        typeof act.name !== 'string' || !Array.isArray(act.rows)) {
      throw new Error('幕结构无效或幕 ID 重复');
    }
    actIds.add(act.id);
    for (const row of act.rows) {
      if (!isPlainObject(row) || typeof row.uid !== 'string' || !row.uid || rowUids.has(row.uid)) {
        throw new Error('事件行无效或 uid 重复');
      }
      rowUids.add(row.uid);
    }
  }
  return value;
}

export function importScenario(value, titleOrOpts = '导入剧情') {
  if (!Array.isArray(value) || !value.length || !value.every(isPlainObject)) {
    throw new Error('剧情 JSON 必须是非空的事件行数组');
  }
  const opts = typeof titleOrOpts === 'string' ? { title: titleOrOpts } : (titleOrOpts || {});
  const cloned = structuredClone(value);
  let liftedPopup = null;
  for (const row of cloned) {
    if (isPlainObject(row.chapterPopup) && row.chapterPopup.name && !liftedPopup) {
      liftedPopup = normalizeChapterPopup({ enabled: true, ...row.chapterPopup });
    }
    delete row.chapterPopup;
  }
  return createProject({
    id: opts.id,
    title: opts.title || '导入剧情',
    settings: liftedPopup ? { chapterPopup: liftedPopup } : undefined,
    rows: cloned,
  });
}

export function cleanTrackForViewer(row) {
  const result = {};
  for (const [key, value] of Object.entries(row)) {
    if (INTERNAL_ROW_KEYS.has(key) || value === undefined || value === null) continue;
    if (key === 'zh') continue;
    result[key] = structuredClone(value);
  }
  const ja = japanese(row);
  const cn = chinese(row);
  if (ja || cn) {
    result.text = ja ? normalizeJaLineBreaks(ja) : collapseInlineBreaks(cn);
    if (cn) result.text_cn = collapseInlineBreaks(cn);
    else delete result.text_cn;
  } else {
    delete result.text;
    delete result.text_cn;
  }
  if (!result.select && (row.select_ja || row.select_cn)) {
    result.select = row.select_ja || row.select_cn;
  }
  return result;
}

export function viewerRows(project) {
  const valid = validateProject(project);
  const rows = valid.acts.flatMap(act => act.rows.map(cleanTrackForViewer));
  const popup = normalizeChapterPopup(valid.settings?.chapterPopup);
  if (popup.enabled && popup.name && rows.length) {
    rows[0] = {
      chapterPopup: {
        name: popup.name,
        catIcon: popup.catIcon,
        ...(popup.cardId ? { cardId: popup.cardId } : {}),
        ...(popup.iconAsset ? { iconAsset: popup.iconAsset } : {}),
      },
      ...rows[0],
    };
  }
  return rows;
}

export function validateViewerRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.every(row => !Object.keys(row).length)) {
    throw new Error('请先添加台词或演出');
  }
  const labels = new Set();
  for (const row of rows) {
    if (!row.label) continue;
    if (labels.has(row.label)) throw new Error(`跳转标签重复：${row.label}`);
    labels.add(row.label);
  }
  for (const row of rows) {
    if (row.nextLabel && !labels.has(row.nextLabel)) {
      throw new Error(`找不到跳转目标：${row.nextLabel}`);
    }
    if (row.select && !row.nextLabel) throw new Error('有选项尚未设置跳转目标');
  }
  return rows;
}

export function batchVoiceMatches(rows, files) {
  const voiceRows = rows.flatMap((row, index) => dialogue(row) ? [{ index, uid: row.uid }] : []);
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  return ordered.map((file, index) => ({
    file,
    rowIndex: voiceRows[index]?.index ?? null,
    uid: voiceRows[index]?.uid ?? null,
  }));
}
