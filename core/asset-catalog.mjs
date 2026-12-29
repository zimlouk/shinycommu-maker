import { existsSync, statSync } from 'node:fs';
import { open, readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export function isValidImageBuffer(buf) {
  if (!buf || buf.length < 4) return false;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
  // WebP: RIFF....WEBP
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return true;
  return false;
}

export async function isValidImageFile(filePath) {
  let fh = null;
  try {
    fh = await open(filePath, 'r');
    const buf = Buffer.alloc(12);
    const { bytesRead } = await fh.read(buf, 0, 12, 0);
    return isValidImageBuffer(buf.subarray(0, bytesRead));
  } catch {
    return false;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

const ASSET_ROOT_MARKERS = [
  'images', 'sounds', 'spine', 'fonts', 'particles', 'movies', 'json',
  'bg', 'backgrounds', 'fg', 'overlays', 'bgm', 'se', 'still', 'text_frame',
  'characters', 'sub_characters', 'idols', 'support_idols',
];

const NESTED_MOUNT_CANDIDATES = [
  'assets',
  'downloads',
  path.join('assets', 'downloads'),
  path.join('public', 'assets'),
  'resources',
];

function isDirSync(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

function looksLikeAssetRootSync(dir) {
  if (!isDirSync(dir)) return false;
  return ASSET_ROOT_MARKERS.some(m => existsSync(path.join(dir, m)));
}

/**
 * Expand user-provided or default asset roots so pointing `--assets` at a parent
 * folder (containing `assets/`, `downloads/`, `assets/downloads/`, `public/assets/`,
 * or `resources/`) works seamlessly alongside direct roots.
 */
export function expandAssetMounts(rawDirs = []) {
  const out = [];
  const seen = new Set();
  const add = p => {
    const abs = path.resolve(p);
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(abs);
    }
  };
  for (const raw of rawDirs) {
    if (!raw) continue;
    const abs = path.resolve(raw);
    add(abs);
    if (!isDirSync(abs)) continue;
    for (const sub of NESTED_MOUNT_CANDIDATES) {
      const nested = path.join(abs, sub);
      if (looksLikeAssetRootSync(nested)) add(nested);
    }
  }
  return out;
}

const BUCKET_PREFIX_ALIASES = [
  { prefix: 'images/event/bg/', aliases: ['images/event/bg/', 'event/bg/', 'bg/', 'backgrounds/'], exts: ['.jpg', '.jpeg', '.png', '.webp'] },
  { prefix: 'images/event/fg/', aliases: ['images/event/fg/', 'event/fg/', 'fg/', 'overlays/'], exts: ['.png', '.webp', '.jpg', '.jpeg'] },
  { prefix: 'images/event/text_frame/', aliases: ['images/event/text_frame/', 'event/text_frame/', 'text_frame/'], exts: ['.png', '.webp'] },
  { prefix: 'images/event/still/', aliases: ['images/event/still/', 'event/still/', 'still/'], exts: ['.jpg', '.jpeg', '.png', '.webp'] },
  { prefix: 'sounds/bgm/', aliases: ['sounds/bgm/', 'bgm/'], exts: ['.m4a', '.mp3', '.ogg', '.wav'] },
  { prefix: 'sounds/se/event/', aliases: ['sounds/se/event/', 'se/event/', 'se/'], exts: ['.m4a', '.mp3', '.ogg', '.wav'] },
];

const SPINE_DIRECT_RE = /^spine\/((?:idols|characters|sub_characters|support_idols|awake_idols|idol_evolution_skins)\/.+)$/;

function isSafeAssetRelPath(rel) {
  return typeof rel === 'string' && rel.length > 0 && rel.split('/').every(part => part && !part.startsWith('.') && !/[\\:\x00-\x1f]/.test(part));
}

/**
 * Resolve a canonical Viewer asset path (e.g. `images/event/bg/00001.jpg`) across
 * mounted asset roots, supporting both standard enza layout, loose bucket aliases
 * (`bg/`, `bgm/`, `se/`, `fg/`, etc.), and flexible image/audio extensions.
 */
export async function resolveMountedAssetFile(mounts, canonicalRelPath) {
  if (!isSafeAssetRelPath(canonicalRelPath)) return null;
  const candidateRelPaths = [];
  const seenRel = new Set();
  const pushRel = rel => {
    if (!seenRel.has(rel)) {
      seenRel.add(rel);
      candidateRelPaths.push(rel);
    }
  };

  pushRel(canonicalRelPath);

  const matchedBucket = BUCKET_PREFIX_ALIASES.find(b => canonicalRelPath.startsWith(b.prefix));
  if (matchedBucket) {
    const rest = canonicalRelPath.slice(matchedBucket.prefix.length);
    const curExt = path.posix.extname(rest).toLowerCase();
    const stem = curExt ? rest.slice(0, -curExt.length) : rest;
    const extList = curExt ? [curExt, ...matchedBucket.exts.filter(e => e !== curExt)] : matchedBucket.exts;
    for (const alias of matchedBucket.aliases) {
      for (const ext of extList) {
        pushRel(`${alias}${stem}${ext}`);
      }
    }
  } else {
    const spineMatch = SPINE_DIRECT_RE.exec(canonicalRelPath);
    if (spineMatch) pushRel(spineMatch[1]);
  }

  for (const mount of mounts) {
    for (const rel of candidateRelPaths) {
      const full = path.join(mount, rel);
      try {
        const st = await stat(full);
        if (st.isFile()) return full;
      } catch { /* continue */ }
    }
  }
  return null;
}

const STUDIO_BG_ID_RE = /^studio\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,95})$/;

export async function resolveStudioBgPath(dataDir, bgId) {
  if (!dataDir || typeof bgId !== 'string') return null;
  const m = STUDIO_BG_ID_RE.exec(bgId);
  if (!m) return null;
  const [, projectId, slug] = m;
  const dir = path.join(dataDir, 'media', 'bg', projectId);
  for (const ext of ['.jpg', '.jpeg', '.png', '.webp']) {
    const candidate = path.join(dir, `${slug}${ext}`);
    try {
      const st = await stat(candidate);
      if (st.isFile()) return candidate;
    } catch { /* continue */ }
  }
  return null;
}

const SPINE_TYPES = ['idols', 'characters', 'sub_characters', 'support_idols', 'awake_idols', 'idol_evolution_skins'];
const SUB_CHARACTER_NAMES = {
  ceo: '天井努（社长）',
  producer: 'プロデューサー（制作人）',
  hazuki: '七草はづき',
  '091': '七草はづき',
  '901': '七草はづき',
  '902': '天井努（社长）',
  luca: '斑鳩ルカ（旧版常规立绘）',
  luca_costume: '斑鳩ルカ（旧版演出服）',
  staff: '工作人员（剪影）',
  staff_swimsuit: '海边工作人员',
  boy: '少年（路人）',
  girl: '少女（路人）',
  girl2: '少女 2（路人）',
  man: '男性（路人）',
  woman: '女性（路人）',
  oldman: '长者（路人）',
  suitman: '西装男子（路人）',
  security: '保安（路人）',
};

const COLLAB_CHAR_META = {
  '801': { name: '星野ルビー', charKey: 'ruby', aliases: ['星野露比', '露比', 'ruby', 'hoshino', '我推的孩子', '推しの子', '联动'] },
  '802': { name: '有馬かな', charKey: 'kana', aliases: ['有马加奈', '有马佳奈', '加奈', 'kana', 'arima', '我推的孩子', '推しの子', '联动'] },
  '803': { name: 'MEMちょ', charKey: 'memcho', aliases: ['mem啾', 'mem', 'memcho', '我推的孩子', '推しの子', '联动'] },
  '804': { name: '黒川あかね', charKey: 'akane', aliases: ['黑川茜', '茜', 'akane', 'kurokawa', '我推的孩子', '推しの子', '联动'] },
};

const IDOL_UNITS = [
  { id: 'illumination', label: 'illumination STARS', shortLabel: 'イルミネ', members: ['001', '002', '003'] },
  { id: 'lantica', label: "L'Antica", shortLabel: 'アンティーカ', members: ['004', '005', '006', '007', '008'] },
  { id: 'hokago', label: '放課後クライマックスガールズ', shortLabel: '放クラ', members: ['009', '010', '011', '012', '013'] },
  { id: 'alstroemeria', label: 'ALSTROEMERIA', shortLabel: 'アルスト', members: ['014', '015', '016'] },
  { id: 'straylight', label: 'Straylight', shortLabel: 'ストレイ', members: ['017', '018', '019'] },
  { id: 'noctchill', label: 'noctchill', shortLabel: 'ノクチル', members: ['020', '021', '022', '023'] },
  { id: 'shhis', label: 'SHHis', shortLabel: 'シーズ', members: ['024', '025'] },
  { id: 'cometik', label: 'CoMETIK', shortLabel: 'コメティック', members: ['026', '027', '028'] },
  { id: 'collab', label: '【推しの子】联动角色', shortLabel: '联动', members: ['801', '802', '803', '804'] },
  { id: 'staff', label: '283 事务所 / 配角', shortLabel: '事务所', members: ['hazuki', 'ceo', 'producer', 'other_sub'] },
];

const UNIT_BY_IDOL_ID = new Map();
for (const u of IDOL_UNITS) {
  for (const m of u.members) UNIT_BY_IDOL_ID.set(m, u);
}

const IDOL_ORDER_INDEX = new Map();
let _idolOrd = 0;
for (const u of IDOL_UNITS) {
  for (const m of u.members) IDOL_ORDER_INDEX.set(m, _idolOrd++);
}

function isExcludedPickerSpineCategory(category) {
  return /^(?:cb(?:_|$)|picture_motion$)/i.test(String(category || ''));
}

function inferSpineIdolId(ch, outfit) {
  const idStr = String(ch.id || '').toLowerCase();
  if (ch.type === 'sub_characters') {
    if (idStr === 'ceo' || idStr === '902') return 'ceo';
    if (idStr === 'producer') return 'producer';
    if (idStr === 'hazuki' || idStr === '091' || idStr === '901') return 'hazuki';
    if (idStr === 'luca' || idStr === 'luca_costume') return '026';
    return 'other_sub';
  }
  if (idStr === '091' || idStr === '901' || idStr === 'hazuki') return 'hazuki';
  if (/^80[1-4]$/.test(idStr)) return idStr;
  if (/^0(?:0[1-9]|1\d|2[0-8])$/.test(idStr)) return idStr;
  // Standard Shiny Colors card/idol outfit ID: 1RRCCCXXXX, 2RRCCCXXXX, 3RRCCCXXXX (CCC = 001..028 / 091 / 801..804)
  const cardMatch = /^[123]\d{2}(\d{3})\d+$/.exec(idStr);
  if (cardMatch) {
    const ccc = cardMatch[1];
    if (/^0(?:0[1-9]|1\d|2[0-8])$/.test(ccc)) return ccc;
    if (ccc === '091') return 'hazuki';
    if (/^80[1-4]$/.test(ccc)) return ccc;
  }
  const rawCharId = outfit?.idolCharId ? String(outfit.idolCharId) : '';
  if (/^0(?:0[1-9]|1\d|2[0-8])$/.test(rawCharId)) return rawCharId;
  if (/^(?:[1-9]|1\d|2[0-8])$/.test(rawCharId)) return rawCharId.padStart(3, '0');
  if (rawCharId === '091' || rawCharId === '901') return 'hazuki';
  return 'other_sub';
}

const IDOL_CHAR_NAMES = {
  '001': '櫻木真乃', '002': '風野灯織', '003': '八宮めぐる',
  '004': '月岡恋鐘', '005': '田中摩美々', '006': '白瀬咲耶', '007': '三峰結華', '008': '幽谷霧子',
  '009': '小宮果穂', '010': '園田智代子', '011': '西城樹里', '012': '杜野凛世', '013': '有栖川夏葉',
  '014': '大崎甘奈', '015': '大崎甜花', '016': '桑山千雪',
  '017': '芹沢あさひ', '018': '黛冬優子', '019': '和泉愛依',
  '020': '浅倉透', '021': '樋口円香', '022': '福丸小糸', '023': '市川雛菜',
  '024': '七草にちか', '025': '緋田美琴',
  '026': '斑鳩ルカ', '027': '鈴木羽那', '028': '郁田はるき',
};

const IDOL_CHAR_ALIASES = {
  '001': ['樱木真乃', 'mano', 'sakuragi'],
  '002': ['风野灯织', 'hiori', 'kazano'],
  '003': ['八宫巡', '八宫めぐる', 'meguru', 'hachimiya'],
  '004': ['月冈恋钟', 'kogane', 'tsukioka'],
  '005': ['田中摩美美', 'mamimi', 'tanaka'],
  '006': ['白濑咲耶', 'sakuya', 'shirase'],
  '007': ['三峰结华', 'yuika', 'mitsumine'],
  '008': ['幽谷雾子', 'kiriko', 'yukoku'],
  '009': ['小宫果穗', 'kaho', 'komiya'],
  '010': ['园田智代子', 'chiyoko', 'sonoda'],
  '011': ['西城树里', 'juri', 'saijo'],
  '012': ['杜野凛世', 'rinze', 'morino'],
  '013': ['有栖川夏叶', 'natsuha', 'arisugawa'],
  '014': ['大崎甘奈', 'amana', 'osaki'],
  '015': ['大崎甜花', 'tenka', 'osaki'],
  '016': ['桑山千雪', 'chiyuki', 'kuwayama'],
  '017': ['芹泽朝日', '芹泽あさひ', 'asahi', 'serizawa'],
  '018': ['黛冬优子', 'fuyuko', 'mayuzumi'],
  '019': ['和泉爱依', 'mei', 'izumi'],
  '020': ['浅仓透', 'toru', 'tooru', 'asakura'],
  '021': ['樋口圆香', 'madoka', 'higuchi'],
  '022': ['福丸小糸', 'koito', 'fukumaru'],
  '023': ['市川雏菜', 'hinana', 'ichikawa'],
  '024': ['七草日花', '七草日香', 'nichika', 'nanakusa'],
  '025': ['绯田美琴', 'mikoto', 'aketa'],
  '026': ['斑鸠路加', '斑鸠ルカ', 'luca', 'ruka', 'ikaruga'],
  '027': ['铃木羽那', 'hana', 'suzuki'],
  '028': ['郁田春希', '郁田はるき', 'haruki', 'ikuta'],
  hazuki: ['七草叶月', '叶月', 'はづき', 'hazuki', 'nanakusa', '091', '901'],
  ceo: ['天井社长', '社长', '社長', '天井努', 'ceo', 'president', 'amai', '902'],
  producer: ['制作人', 'プロデューサー', 'producer', '剪影'],
  '801': COLLAB_CHAR_META['801'].aliases,
  '802': COLLAB_CHAR_META['802'].aliases,
  '803': COLLAB_CHAR_META['803'].aliases,
  '804': COLLAB_CHAR_META['804'].aliases,
};

const UNIT_LOGO_NAMES = {
  game_logo: '闪耀色彩 官方 Logo',
  logo_1: 'illumination STARS',
  logo_2: "L'Antica",
  logo_3: '放課後クライマックスガールズ',
  logo_4: 'ALSTROEMERIA',
  logo_5: 'Straylight',
  logo_6: 'noctchill',
  logo_7: 'SHHis',
  logo_8: 'CoMETIK',
};

const CARD_ICON_GROUP_LABELS = {
  idol_icon: 'P 卡头像',
  support_icon: 'S 卡头像',
  idol_card: 'P 偶像卡面',
  support_card: 'S 支援卡面',
  unit_logo: '组合 / 徽标',
};

const SPINE_GROUP_LABELS = {
  casual: '私服 / 日常',
  costume: '演出服',
  summer: '夏服 / 泳装',
  special: '特别衣装',
  jersey: '运动 / 练习服',
  sub: '事务所 / 配角',
  other: '其他立绘',
};

const SPINE_GROUP_ORDER = Object.keys(SPINE_GROUP_LABELS);

const BG_CATEGORY_LABELS = {
  office: '283 事务所',
  home_room: '室内 / 房间',
  street: '街道 / 商业区',
  park_nature: '公园 / 自然',
  school: '学校 / 教室',
  stage_live: '舞台 / Live',
  practice_room: '练习室 / 排练',
  cafe_shop: '咖啡厅 / 店铺',
  hall_corridor: '大厅 / 走廊',
  station_transport: '车站 / 交通',
  beach_pool: '海边 / 泳池',
  shrine_temple: '神社 / 寺庙',
  rooftop: '天台 / 屋顶',
  night_sky: '星空 / 夜空',
  hospital: '医院 / 病房',
  abstract_effect: '抽象 / 特效',
  logo_title: '徽标 / 标题底',
  other: '其他场景',
};

const BG_CATEGORY_ORDER = Object.keys(BG_CATEGORY_LABELS);

const BGM_KIND_LABELS = {
  custom: '工程自制',
  music: '旋律配乐',
  ambient: '环境循环',
  special: '特殊 / 空白',
  unclassified: '未标注',
};

const BGM_KIND_ORDER = ['custom', 'music', 'ambient', 'special', 'unclassified'];
const BGM_EDITABLE_KINDS = new Set(['music', 'ambient', 'special', 'unclassified']);
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const BGM_TEMPO_LABELS = {
  slow: '慢速',
  medium: '中速',
  fast: '快节奏',
  free: '自由散板',
};

const BGM_INTRO_LABELS = {
  soft_fade: '柔入',
  direct: '直入',
  strong: '强起',
};

const BGM_LEGACY_EMOTION_MAP = {
  calm: ['日常 / 轻松', '沉静 / 思索', '温暖 / 治愈'],
  happy: ['欢快 / 活力', '日常 / 轻松'],
  sad: ['抒情 / 忧伤'],
  thinking: ['沉静 / 思索', '神秘 / 悬疑'],
  angry: ['紧张 / 冲突', '燃向 / 舞台'],
  surprised: ['紧张 / 冲突', '欢快 / 活力'],
  shy: ['温暖 / 治愈', '抒情 / 忧伤'],
};

const TOD_LABELS = {
  day: '白天',
  sunset: '黄昏',
  night: '夜晚',
  unknown: '不限时段',
};

const FG_GROUP_LABELS = {
  flashback: '回忆 / 暗角滤镜',
  light_fx: '光效 / 光晕',
  weather_fx: '天气 / 粒子',
  color_mood: '色调 / 暗场',
  frame_ui: '取景框 / 屏幕',
  prop_scene: '场景前景物件',
  other: '其他叠加层',
};

const FG_GROUP_ORDER = Object.keys(FG_GROUP_LABELS);

const FG_FALLBACK_LABELS = {
  '001921': { group: 'flashback', label: '暖棕泛黄回忆暗角（Sepia）', desc: '经典温馨回忆 / 怀旧过去', tags: ['回忆', '泛黄', '暖棕'] },
  '001923': { group: 'flashback', label: '冷灰褪色回想暗角', desc: '沉静 / 严肃回想（官方回想常用）', tags: ['回忆', '冷灰', '暗角'] },
  '001922': { group: 'flashback', label: '均匀暖棕泛黄薄雾', desc: '无四周暗角的柔和泛黄回忆', tags: ['回忆', '泛黄', '薄雾'] },
  '004731': { group: 'flashback', label: '全屏显示器扫描线与暗角', desc: '录像 / 电视 / 记忆回放质感', tags: ['扫描线', '暗角', '复古'] },
};

async function safeEntries(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function safeReadJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

function tokenizeQuery(q) {
  return String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchScore(tokens, fields) {
  if (!tokens.length) return 1;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (!hay.includes(token)) return 0;
    score += hay.startsWith(token) ? 3 : 1;
  }
  return score;
}

export class AssetCatalog {
  constructor({ mounts = [], viewerDir, legacyStudioDir = null, dataDir = null, studioRoot = null } = {}) {
    this.mounts = mounts.map(m => path.resolve(m));
    this.viewerDir = viewerDir ? path.resolve(viewerDir) : null;
    this.legacyStudioDir = legacyStudioDir ? path.resolve(legacyStudioDir) : null;
    this.dataDir = dataDir ? path.resolve(dataDir) : null;
    this.studioRoot = studioRoot ? path.resolve(studioRoot) : null;
    this._cachePromise = null;
    this._seLabelsMtimeKey = '';
    this._spineAnimCache = new Map();
  }

  get neonSeLabelsPath() {
    return this.studioRoot ? path.join(this.studioRoot, 'core', 'data', 'se_neon_labels.json') : null;
  }

  get neonBgmLabelsPath() {
    return this.studioRoot ? path.join(this.studioRoot, 'core', 'data', 'bgm_neon_labels.json') : null;
  }

  get fgLabelsPath() {
    return this.studioRoot ? path.join(this.studioRoot, 'core', 'data', 'fg_labels.json') : null;
  }

  get textFrameLabelsPath() {
    return this.studioRoot ? path.join(this.studioRoot, 'core', 'data', 'text_frame_labels.json') : null;
  }

  get customSeLabelsPath() {
    return this.dataDir ? path.join(this.dataDir, 'se_custom_labels.json') : null;
  }

  get customBgmLabelsPath() {
    return this.dataDir ? path.join(this.dataDir, 'bgm_custom_labels.json') : null;
  }

  async saveCustomBgmLabel(id, { label, kind = null, category = null } = {}) {
    if (!this.customBgmLabelsPath) throw new Error('未配置 dataDir，无法保存自定义配乐标注');
    const cleanId = String(id || '').trim();
    const cleanLabel = String(label || '').trim();
    if (!cleanId) throw new Error('缺少配乐 ID');
    if (FORBIDDEN_RECORD_KEYS.has(cleanId)) throw new Error('无效的配乐 ID');
    const existing = (await safeReadJson(this.customBgmLabelsPath)) || {};
    if (!cleanLabel) {
      delete existing[cleanId];
    } else {
      const cleanKind = kind ? String(kind).trim().toLowerCase() : null;
      existing[cleanId] = {
        label: cleanLabel,
        ...(cleanKind && BGM_EDITABLE_KINDS.has(cleanKind) ? { kind: cleanKind } : {}),
        ...(category ? { category: String(category).trim() } : {}),
        updatedAt: new Date().toISOString(),
      };
    }
    await mkdir(path.dirname(this.customBgmLabelsPath), { recursive: true });
    await writeFile(this.customBgmLabelsPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
    this.invalidate();
    const idx = await this._loadIndex();
    const hit = idx.bgmItems.find(x => x.id === cleanId) || null;
    const entry = Object.hasOwn(existing, cleanId) ? existing[cleanId] : null;
    return { id: cleanId, entry, resolvedLabel: hit?.zhLabel || entry?.label || `BGM ${cleanId}` };
  }

  async saveCustomSeLabel(id, { label, category = null } = {}) {
    if (!this.customSeLabelsPath) throw new Error('未配置 dataDir，无法保存自定义音效标注');
    const cleanId = String(id || '').trim();
    const cleanLabel = String(label || '').trim();
    if (!cleanId) throw new Error('缺少音效 ID');
    if (FORBIDDEN_RECORD_KEYS.has(cleanId)) throw new Error('无效的音效 ID');
    const existing = (await safeReadJson(this.customSeLabelsPath)) || {};
    if (!cleanLabel) {
      delete existing[cleanId];
    } else {
      existing[cleanId] = {
        label: cleanLabel,
        ...(category ? { category: String(category).trim() } : {}),
        updatedAt: new Date().toISOString(),
      };
    }
    await mkdir(path.dirname(this.customSeLabelsPath), { recursive: true });
    await writeFile(this.customSeLabelsPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
    this.invalidate();
    const idx = await this._loadIndex();
    const hit = idx.seItems.find(x => x.id === cleanId) || null;
    const entry = Object.hasOwn(existing, cleanId) ? existing[cleanId] : null;
    return { id: cleanId, entry, resolvedLabel: hit?.zhLabel || entry?.label || `SE ${cleanId}` };
  }

  invalidate() {
    this._cachePromise = null;
    this._spineAnimCache.clear();
  }

  async _scanFiles(relatives, pattern) {
    const dirs = Array.isArray(relatives) ? relatives : [relatives];
    const found = new Set();
    for (const mount of this.mounts) {
      for (const relative of dirs) {
        for (const entry of await safeEntries(path.join(mount, relative))) {
          if (entry.isFile() && pattern.test(entry.name)) {
            found.add(entry.name.replace(pattern, ''));
          }
        }
      }
    }
    return [...found].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  }

  async _scanFilesWithExt(relative, pattern, { validateImage = false } = {}) {
    const found = new Map();
    for (const mount of this.mounts) {
      const dir = path.join(mount, relative);
      const entries = (await safeEntries(dir)).filter(e => e.isFile() && pattern.test(e.name));
      if (!entries.length) continue;
      if (validateImage) {
        const checks = await Promise.all(entries.map(async entry => {
          const id = entry.name.replace(pattern, '');
          if (found.has(id)) return null;
          const ok = await isValidImageFile(path.join(dir, entry.name));
          return ok ? { id, fileName: entry.name, relPath: `${relative}/${entry.name}` } : null;
        }));
        for (const item of checks) {
          if (item && !found.has(item.id)) found.set(item.id, item);
        }
      } else {
        for (const entry of entries) {
          const id = entry.name.replace(pattern, '');
          if (!found.has(id)) {
            found.set(id, { id, fileName: entry.name, relPath: `${relative}/${entry.name}` });
          }
        }
      }
    }
    return [...found.values()].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  }

  async _findFirstJsonInMounts(relative) {
    for (const mount of this.mounts) {
      const data = await safeReadJson(path.join(mount, relative));
      if (data) return data;
    }
    return null;
  }

  async _loadMetadataJson(filename) {
    const fromMountMeta = await this._findFirstJsonInMounts(path.join('meta', filename));
    if (fromMountMeta) return fromMountMeta;
    const fromMountRoot = await this._findFirstJsonInMounts(filename);
    if (fromMountRoot) return fromMountRoot;
    if (this.studioRoot) {
      const fromCoreData = await safeReadJson(path.join(this.studioRoot, 'core', 'data', filename));
      if (fromCoreData) return fromCoreData;
    }
    if (this.legacyStudioDir) {
      const fromLegacy = await safeReadJson(path.join(this.legacyStudioDir, 'studio', 'data', filename));
      if (fromLegacy) return fromLegacy;
    }
    return null;
  }

  async _scanCharacters() {
    const found = new Map();
    for (const mount of this.mounts) {
      for (const type of SPINE_TYPES) {
        for (const root of [path.join(mount, 'spine', type), path.join(mount, type)]) {
          for (const category of await safeEntries(root)) {
            if (!category.isDirectory()) continue;
            for (const id of await safeEntries(path.join(root, category.name))) {
              if (!id.isDirectory()) continue;
              const file = path.join(root, category.name, id.name, 'data.json');
              const st = await stat(file).catch(() => null);
              if (!st?.isFile()) continue;
              const key = `${type}/${category.name}/${id.name}`;
              if (!found.has(key)) {
                found.set(key, { key, type, category: category.name, id: id.name, dataPath: file });
              }
            }
          }
        }
      }
    }
    return found;
  }

  async _getSeLabelsMtimeKey() {
    const parts = [];
    for (const p of [
      this.neonSeLabelsPath,
      this.customSeLabelsPath,
      this.neonBgmLabelsPath,
      this.customBgmLabelsPath,
    ]) {
      if (!p) continue;
      const st = await stat(p).catch(() => null);
      parts.push(st ? `${st.mtimeMs}:${st.size}` : '0');
    }
    return parts.join('|');
  }

  async _loadIndex() {
    const mtimeKey = await this._getSeLabelsMtimeKey();
    if (this._cachePromise && mtimeKey !== this._seLabelsMtimeKey) {
      this._cachePromise = null;
    }
    if (!this._cachePromise) {
      this._seLabelsMtimeKey = mtimeKey;
      this._cachePromise = this._buildIndex();
    }
    return this._cachePromise;
  }

  async _buildIndex() {
    const [
      bgIds, bgmIds, seIds, fgIds, stillIds, textFrameIds, charIcons, subIcons,
      pIconFiles, sIconFiles, pCardFiles, sCardFiles, unitLogoFiles,
      charMap, semantics, seZh, neonSe, customSe, neonBgm, customBgm, fgLabelsDoc, tfLabelsDoc, idolOutfits, animCombos,
    ] = await Promise.all([
      this._scanFiles(['images/event/bg', 'event/bg', 'bg', 'backgrounds'], /\.(?:jpg|jpeg|png|webp)$/i),
      this._scanFiles(['sounds/bgm', 'bgm'], /\.(?:m4a|mp3|ogg|wav)$/i),
      this._scanFiles(['sounds/se/event', 'se/event', 'se'], /\.(?:m4a|mp3|ogg|wav)$/i),
      this._scanFiles(['images/event/fg', 'event/fg', 'fg', 'overlays'], /\.(?:png|webp|jpg|jpeg)$/i),
      this._scanFiles(['images/event/still', 'event/still', 'still'], /\.(?:jpg|jpeg|png|webp)$/i),
      this._scanFiles(['images/event/text_frame', 'event/text_frame', 'text_frame'], /\.(?:png|webp)$/i),
      this._scanFiles('images/content/characters/icon_circle_l', /\.png$/i),
      this._scanFiles('images/content/sub_characters/icon_circle_l', /\.png$/i),
      this._scanFilesWithExt('images/content/idols/icon', /\.(?:png|jpg|jpeg|webp)$/i, { validateImage: true }),
      this._scanFilesWithExt('images/content/support_idols/icon', /\.(?:png|jpg|jpeg|webp)$/i, { validateImage: true }),
      this._scanFilesWithExt('images/content/idols/card', /\.(?:jpg|jpeg|png|webp)$/i, { validateImage: true }),
      this._scanFilesWithExt('images/content/support_idols/card', /\.(?:jpg|jpeg|png|webp)$/i, { validateImage: true }),
      this._scanFilesWithExt('images/content/unit/logo_official', /\.(?:png|jpg|jpeg|webp)$/i, { validateImage: true }),
      this._scanCharacters(),
      this._loadMetadataJson('asset_semantics.json'),
      this._findFirstJsonInMounts('sounds/se/index.zh-CN.json'),
      this.neonSeLabelsPath ? safeReadJson(this.neonSeLabelsPath) : null,
      this.customSeLabelsPath ? safeReadJson(this.customSeLabelsPath) : null,
      this.neonBgmLabelsPath ? safeReadJson(this.neonBgmLabelsPath) : null,
      this.customBgmLabelsPath ? safeReadJson(this.customBgmLabelsPath) : null,
      this.fgLabelsPath ? safeReadJson(this.fgLabelsPath) : null,
      this.textFrameLabelsPath ? safeReadJson(this.textFrameLabelsPath) : null,
      this._loadMetadataJson('idol_outfits.json'),
      this._loadMetadataJson('char_anim_combos.json'),
    ]);

    const bgSet = new Set(bgIds);
    const bgmSet = new Set(bgmIds);
    const seSet = new Set(seIds);
    const fgSet = new Set(fgIds);
    const stillSet = new Set(stillIds);
    const textFrameSet = new Set(textFrameIds);

    // Enrich BG list
    const semBg = semantics?.bg || {};
    const bgItems = bgIds.map(id => {
      const meta = semBg[id];
      const validVariants = (meta?.variants || []).filter(v => bgSet.has(v));
      return {
        id,
        zhLabel: meta?.zhLabel || `背景 ${id}`,
        category: meta?.category || 'other',
        timeOfDay: meta?.timeOfDay || 'unknown',
        indoorOutdoor: meta?.indoorOutdoor || 'unknown',
        tags: meta?.tags || [],
        variants: validVariants,
        variantMeta: validVariants.map(vid => {
          const vm = semBg[vid];
          const tod = vm?.timeOfDay || 'unknown';
          const todLabel = tod !== 'unknown' ? (TOD_LABELS[tod] || '') : '';
          return {
            id: vid,
            timeOfDay: tod,
            todLabel,
            zhLabel: vm?.zhLabel || `背景 ${vid}`,
          };
        }),
        usageCount: meta?.usageCount || 0,
        thumbUrl: `/viewer/assets/images/event/bg/${encodeURIComponent(id)}.jpg`,
      };
    });

    // Enrich BGM list with clean 2-tier audio-verified priority (legacy asset_semantics.bgm stats dropped):
    // 1) customBgm (user manual correction) > 2) neonBgm (Neon native audio listening + verified OST titles)
    const neonBgmMap = neonBgm?.items || neonBgm || {};
    const customBgmMap = customBgm || {};
    const bgmItems = bgmIds.map(id => {
      const custom = Object.hasOwn(customBgmMap, id) ? customBgmMap[id] : null;
      const neon = Object.hasOwn(neonBgmMap, id) ? neonBgmMap[id] : null;
      const officialTitle = neon?.officialTitle ? String(neon.officialTitle).trim() : '';
      const acousticDesc = neon?.label ? String(neon.label).trim() : '';
      const rawKind = (custom?.kind && BGM_EDITABLE_KINDS.has(custom.kind) ? custom.kind : null) || neon?.kind || 'unclassified';
      const kind = BGM_EDITABLE_KINDS.has(rawKind) ? rawKind : 'unclassified';
      const category = custom?.category || neon?.category || '未分类';
      const tempo = neon?.tempo || '';
      const tempoLabel = BGM_TEMPO_LABELS[tempo] || '';
      const intro = neon?.intro || '';
      const introLabel = BGM_INTRO_LABELS[intro] || '';
      const instruments = Array.isArray(neon?.instruments) ? neon.instruments : [];

      let zhLabel = `BGM ${id}`;
      let desc = '';
      let status = 'unclassified';
      let sourceLabel = '未标注';

      if (custom?.label) {
        zhLabel = custom.label;
        desc = acousticDesc && acousticDesc !== custom.label ? acousticDesc : '';
        status = 'user_verified';
        sourceLabel = '人工校对';
      } else if (officialTitle) {
        zhLabel = officialTitle;
        desc = acousticDesc;
        status = 'ost_verified';
        sourceLabel = neon?.ost || 'OST 原名';
      } else if (acousticDesc) {
        zhLabel = acousticDesc;
        desc = '';
        status = 'neon_audio';
        sourceLabel = 'AI 听音';
      }

      const tags = [...new Set([
        ...(Array.isArray(neon?.tags) ? neon.tags : []),
        ...instruments,
        ...(tempoLabel ? [tempoLabel] : []),
        ...(introLabel ? [introLabel] : []),
      ])];

      return {
        id,
        zhLabel,
        officialTitle: officialTitle || null,
        desc,
        kind,
        kindLabel: BGM_KIND_LABELS[kind] || kind,
        category,
        emotion: kind === 'music' ? category : kind,
        tempo: tempo || null,
        tempoLabel,
        intro: intro || null,
        introLabel,
        instruments,
        seconds: neon?.seconds ?? null,
        tags,
        status,
        sourceLabel,
        ost: neon?.ost || null,
        audioUrl: `/viewer/assets/sounds/bgm/${encodeURIComponent(id)}.m4a`,
      };
    });

    const bgmIdTier = id => (/^\d{3}$/.test(id) ? 0 : (/^0\d{3}$/.test(id) ? 2 : 1));
    bgmItems.sort((a, b) => {
      const ka = BGM_KIND_ORDER.indexOf(a.kind);
      const kb = BGM_KIND_ORDER.indexOf(b.kind);
      if (ka !== kb) return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb);
      const ta = bgmIdTier(a.id);
      const tb = bgmIdTier(b.id);
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id, 'en', { numeric: true });
    });

    // Enrich SE list with transparent 4-tier priority:
    // 1) customSe (user manual correction) > 2) neonSe (Neon native audio listening)
    // > 3) se/index.zh-CN.json (YAMNet acoustic model) > 4) asset_semantics.json (text guess)
    const seZhById = new Map();
    if (Array.isArray(seZh?.items)) {
      for (const item of seZh.items) {
        if (item.scope === 'event' || !seZhById.has(item.id)) {
          seZhById.set(item.id, item);
        }
      }
    }
    const semSe = semantics?.se || {};
    const neonMap = neonSe?.items || neonSe || {};
    const customMap = customSe || {};
    const seItems = seIds.map(id => {
      const custom = customMap[id];
      const neon = neonMap[id];
      const zh = seZhById.get(id);
      const sem = semSe[id];
      const candidates = (zh?.modelCandidates || []).slice(0, 3).map(c => c.class);

      let zhLabel = `音效 ${id}`;
      let category = '未分类';
      let status = 'unclassified';
      let sourceLabel = '未标注';

      if (custom?.label) {
        zhLabel = custom.label;
        category = custom.category || neon?.category || zh?.category || '人工修正';
        status = 'user_verified';
        sourceLabel = '人工校对';
      } else if (neon?.label) {
        zhLabel = neon.label;
        category = neon.category || zh?.category || '其他音效';
        status = 'neon_audio';
        sourceLabel = 'AI 听音';
      } else if (zh?.label) {
        zhLabel = zh.label;
        category = zh.category || '未分类';
        status = zh.status || 'model_candidate';
        sourceLabel = zh.status === 'code_confirmed' ? '源码确认' : '声学模型';
      } else if (sem?.zhLabel) {
        zhLabel = sem.zhLabel;
        category = sem.matchedCategories?.[0] || '未分类';
        status = 'text_guess';
        sourceLabel = '剧情猜词·请试听';
      }

      const cleanTags = (custom?.label || neon?.label)
        ? [...new Set([...(neon?.tags || [])])]
        : [...new Set([...(sem?.tags || []), ...candidates])];

      return {
        id,
        zhLabel,
        category,
        status,
        sourceLabel,
        seconds: zh?.seconds ?? null,
        tags: cleanTags,
        usageCount: sem?.usageCount || 0,
        audioUrl: `/viewer/assets/sounds/se/event/${encodeURIComponent(id)}.m4a`,
      };
    });

    // Enrich FG / MiddleFG overlay list using visually verified core/data/fg_labels.json
    const fgDict = fgLabelsDoc?.items || fgLabelsDoc || {};
    const fgItems = fgIds.map(id => {
      const meta = fgDict[id] || FG_FALLBACK_LABELS[id] || null;
      const group = meta?.group && FG_GROUP_LABELS[meta.group] ? meta.group : 'other';
      const baseLabel = meta?.label || `前景叠加层 ${id}`;
      return {
        id,
        group,
        groupLabel: FG_GROUP_LABELS[group] || group,
        zhLabel: baseLabel.startsWith(id) ? baseLabel : `${id} ${baseLabel}`,
        shortLabel: baseLabel.startsWith(id) ? baseLabel : `${id} ${baseLabel}`,
        desc: meta?.desc || '半透明前景 / 中景叠加贴图',
        tags: Array.isArray(meta?.tags) ? meta.tags : [],
        thumbUrl: `/viewer/assets/images/event/fg/${encodeURIComponent(id)}.png`,
      };
    });
    fgItems.sort((a, b) =>
      (FG_GROUP_ORDER.indexOf(a.group) < 0 ? 99 : FG_GROUP_ORDER.indexOf(a.group)) -
      (FG_GROUP_ORDER.indexOf(b.group) < 0 ? 99 : FG_GROUP_ORDER.indexOf(b.group)) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }),
    );

    // Enrich TextFrame dialogue box list using visually verified core/data/text_frame_labels.json
    const tfDict = tfLabelsDoc?.items || tfLabelsDoc || {};
    const tfGroupOrder = { basic: 0, silhouette: 1, theme: 2 };
    const textFrameItems = textFrameIds.map(id => {
      const meta = tfDict[id] || null;
      const group = meta?.group || (id.length <= 3 ? 'silhouette' : 'theme');
      const shortName = meta?.short || meta?.label || (id.length <= 3 ? `经典框` : `主题框`);
      const fullName = meta?.label || (id.length <= 3 ? `经典会话框` : `活动主题装饰框`);
      return {
        id,
        group,
        shortLabel: `${id} ${shortName}`,
        label: fullName.startsWith(id) ? fullName : `${id} ${fullName}`,
        desc: meta?.desc || '',
        thumbUrl: `/viewer/assets/images/event/text_frame/${encodeURIComponent(id)}.png`,
      };
    });
    textFrameItems.sort((a, b) =>
      (tfGroupOrder[a.group] ?? 9) - (tfGroupOrder[b.group] ?? 9) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }),
    );

    // Enrich Spine characters using idol_outfits.json
    const outfitByKey = new Map();
    const idolList = [];
    if (idolOutfits?.idols) {
      for (const [charKey, info] of Object.entries(idolOutfits.idols)) {
        idolList.push({ charKey, charId: info.charId, name: info.name });
        for (const outfit of info.outfits || []) {
          outfitByKey.set(outfit.key, {
            charKey,
            idolName: info.name,
            idolCharId: info.charId,
            group: outfit.group || 'casual',
            label: outfit.shortLabel || outfit.label || outfit.key,
          });
        }
      }
    }

    const spineItems = [...charMap.values()]
      .filter(ch => !isExcludedPickerSpineCategory(ch.category))
      .map(ch => {
        const outfit = outfitByKey.get(ch.key);
        const idolFilterId = inferSpineIdolId(ch, outfit);
        const collabMeta = COLLAB_CHAR_META[idolFilterId] || null;
        const unitInfo = UNIT_BY_IDOL_ID.get(idolFilterId) || IDOL_UNITS[IDOL_UNITS.length - 1];
        const canonicalIdolName = collabMeta?.name
          || IDOL_CHAR_NAMES[idolFilterId]
          || (idolFilterId === 'hazuki' ? '七草はづき'
            : (idolFilterId === 'ceo' ? '天井努（社长）'
              : (idolFilterId === 'producer' ? 'プロデューサー（制作人）' : null)));
        const fallbackName = canonicalIdolName || SUB_CHARACTER_NAMES[ch.id] || ch.id;
        const defaultGroup = ch.category === 'stand_costume' ? 'costume'
          : (ch.category === 'stand_jersey' ? 'jersey'
            : (ch.category === 'stand_silhouette' || ch.type === 'sub_characters' ? 'sub'
              : (ch.category === 'stand' ? 'casual' : 'other')));
        const rawGroup = outfit?.group && outfit.group !== 'cb' ? outfit.group : null;
        const group = rawGroup || (idolFilterId === '026' && ch.type === 'sub_characters'
          ? (ch.id === 'luca_costume' ? 'costume' : 'casual')
          : defaultGroup);
        const aliases = [...new Set([
          ...(IDOL_CHAR_ALIASES[idolFilterId] || []),
          ...(outfit?.idolName && !collabMeta ? [outfit.idolName] : []),
        ])];
        const resolvedCharKey = collabMeta?.charKey
          || (idolFilterId === 'ceo' ? 'president'
            : (idolFilterId === 'producer' ? 'producer'
              : (idolFilterId === 'hazuki' ? 'hazuki'
                : (idolFilterId === '026' && ch.type === 'sub_characters' ? 'luca'
                  : (outfit?.charKey || (ch.type === 'sub_characters' ? ch.id : null))))));
        const resolvedIdolCharId = collabMeta ? idolFilterId
          : (idolFilterId === 'hazuki' ? '091'
            : (idolFilterId === 'ceo' ? 'ceo'
              : (idolFilterId === 'producer' ? 'producer'
                : (idolFilterId !== 'other_sub' ? idolFilterId : (ch.type === 'sub_characters' ? ch.id : null)))));
        const categoryShortLabel = ch.category === 'stand_costume' ? '演出服'
          : (ch.category === 'stand_jersey' ? '运动服'
            : (ch.category === 'stand_silhouette' ? '剪影立绘' : '常规立绘'));
        const fallbackLabel = SUB_CHARACTER_NAMES[ch.id] && ch.type === 'sub_characters'
          ? SUB_CHARACTER_NAMES[ch.id]
          : `${categoryShortLabel} (${ch.id})`;
        return {
          key: ch.key,
          type: ch.type,
          category: ch.category,
          id: ch.id,
          charKey: resolvedCharKey,
          idolName: canonicalIdolName || fallbackName,
          idolCanonicalName: canonicalIdolName || fallbackName,
          idolCharId: resolvedIdolCharId,
          idolFilterId,
          unitId: unitInfo.id,
          unitLabel: unitInfo.label,
          aliases,
          group,
          groupLabel: SPINE_GROUP_LABELS[group] || group,
          isCb: false,
          label: outfit?.label || fallbackLabel,
          dataPath: ch.dataPath,
        };
      });

    const combosByCharKey = animCombos?.characters || {};
    const combosByCharId = new Map();
    for (const [k, v] of Object.entries(combosByCharKey)) {
      if (v?.charId) combosByCharId.set(String(v.charId), { charKey: k, ...v });
    }

    const countBy = (arr, fn) => {
      const m = new Map();
      for (const x of arr) {
        const k = fn(x);
        m.set(k, (m.get(k) || 0) + 1);
      }
      return m;
    };
    const spineGroupCounts = countBy(spineItems, i => i.group);
    const spineGroupMeta = [...spineGroupCounts.entries()]
      .sort((a, b) => {
        const ia = SPINE_GROUP_ORDER.indexOf(a[0]);
        const ib = SPINE_GROUP_ORDER.indexOf(b[0]);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || b[1] - a[1];
      })
      .map(([id, count]) => ({ id, label: SPINE_GROUP_LABELS[id] || id, count }));

    const spineUnitCounts = countBy(spineItems, i => i.unitId);
    const spineUnitMeta = IDOL_UNITS
      .filter(u => spineUnitCounts.has(u.id))
      .map(u => ({ id: u.id, label: u.label, shortLabel: u.shortLabel, count: spineUnitCounts.get(u.id) }));

    const spineIdolMap = new Map();
    for (const item of spineItems) {
      const id = item.idolFilterId;
      const cur = spineIdolMap.get(id);
      if (cur) {
        cur.count += 1;
      } else {
        const dispName = id === 'other_sub'
          ? '其他配角 / 路人'
          : (COLLAB_CHAR_META[id]?.name
            || IDOL_CHAR_NAMES[id]
            || (id === 'hazuki' ? '七草はづき'
              : (id === 'ceo' ? '天井努（社长）'
                : (id === 'producer' ? 'プロデューサー（制作人）' : item.idolName))));
        spineIdolMap.set(id, {
          id,
          name: dispName,
          unitId: item.unitId,
          unitLabel: item.unitLabel,
          count: 1,
        });
      }
    }
    const spineIdolMeta = [...spineIdolMap.values()].sort((a, b) => {
      const ia = IDOL_ORDER_INDEX.has(a.id) ? IDOL_ORDER_INDEX.get(a.id) : 999;
      const ib = IDOL_ORDER_INDEX.has(b.id) ? IDOL_ORDER_INDEX.get(b.id) : 999;
      return ia - ib || b.count - a.count;
    });
    const bgCatCounts = countBy(bgItems, i => i.category);
    const bgCategoryMeta = [...bgCatCounts.entries()]
      .sort((a, b) => {
        const ia = BG_CATEGORY_ORDER.indexOf(a[0]);
        const ib = BG_CATEGORY_ORDER.indexOf(b[0]);
        return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || b[1] - a[1];
      })
      .map(([id, count]) => ({ id, label: BG_CATEGORY_LABELS[id] || id, count }));

    const bgTodCounts = countBy(bgItems, i => i.timeOfDay);
    const bgTodMeta = ['day', 'sunset', 'night', 'unknown']
      .filter(id => bgTodCounts.has(id))
      .map(id => ({ id, label: TOD_LABELS[id] || id, count: bgTodCounts.get(id) }));

    const bgmKindCounts = countBy(bgmItems, i => i.kind);
    const bgmKindMeta = BGM_KIND_ORDER
      .filter(k => bgmKindCounts.has(k))
      .map(id => ({ id, label: BGM_KIND_LABELS[id] || id, count: bgmKindCounts.get(id) }));

    const bgmCatCounts = countBy(bgmItems, i => i.category);
    const bgmCategoryMeta = [...bgmCatCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ id, label: id, count }));

    const bgmCategoryMetaByKind = {};
    for (const k of ['music', 'ambient', 'special', 'unclassified']) {
      const subCounts = countBy(bgmItems.filter(i => i.kind === k), i => i.category);
      bgmCategoryMetaByKind[k] = [...subCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id, count]) => ({ id, label: id, count }));
    }
    const bgmEmotionMeta = bgmCategoryMetaByKind.music?.length ? bgmCategoryMetaByKind.music : bgmCategoryMeta;

    const seCatCounts = countBy(seItems, i => i.category);
    const seCategoryMeta = [...seCatCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, count]) => ({ id, label: id, count }));

    const rarityMap = { '02': 'R', '03': 'SR', '04': 'SSR' };
    const charNameById = { ...IDOL_CHAR_NAMES };
    const charAliasesById = {};
    for (const [cid, jpName] of Object.entries(IDOL_CHAR_NAMES)) {
      charAliasesById[cid] = new Set([jpName, ...(IDOL_CHAR_ALIASES[cid] || [])]);
    }
    if (idolOutfits?.idols) {
      for (const [charKey, info] of Object.entries(idolOutfits.idols)) {
        if (!info?.charId) continue;
        const cid = String(info.charId).padStart(3, '0');
        if (!charAliasesById[cid]) charAliasesById[cid] = new Set();
        if (info.name) {
          charNameById[cid] = info.name;
          charAliasesById[cid].add(info.name);
        }
        if (charKey) charAliasesById[cid].add(charKey);
      }
    }
    const buildCardItem = (entry, group) => {
      const m = /^(\d)(\d{2})(\d{3})/.exec(entry.id);
      const rarity = m ? (rarityMap[m[2]] || '') : '';
      const charId = m ? m[3] : '';
      const idolName = group === 'unit_logo'
        ? (UNIT_LOGO_NAMES[entry.id] || entry.id)
        : (charNameById[charId] || '');
      const aliases = group === 'unit_logo'
        ? [entry.id, idolName]
        : [...(charAliasesById[charId] || [])];
      const kindTag = group.startsWith('support') ? 'S卡' : (group === 'unit_logo' ? '组合' : 'P卡');
      const zhLabel = group === 'unit_logo'
        ? idolName
        : `${idolName || '偶像'} ${rarity ? `${rarity} ` : ''}${kindTag} (${entry.id})`;
      return {
        id: entry.id,
        group,
        groupLabel: CARD_ICON_GROUP_LABELS[group] || group,
        charId,
        idolName,
        aliases,
        rarity,
        zhLabel,
        iconAsset: entry.relPath,
        thumbUrl: `/viewer/assets/${entry.relPath.split('/').map(encodeURIComponent).join('/')}`,
      };
    };
    const cardIconItems = [
      ...pIconFiles.map(e => buildCardItem(e, 'idol_icon')),
      ...sIconFiles.map(e => buildCardItem(e, 'support_icon')),
      ...pCardFiles.map(e => buildCardItem(e, 'idol_card')),
      ...sCardFiles.map(e => buildCardItem(e, 'support_card')),
      ...unitLogoFiles.map(e => buildCardItem(e, 'unit_logo')),
    ];
    const cardIconCounts = countBy(cardIconItems, x => x.group);
    const cardIconCategoryMeta = Object.keys(CARD_ICON_GROUP_LABELS)
      .filter(k => cardIconCounts.has(k))
      .map(k => ({ id: k, label: CARD_ICON_GROUP_LABELS[k], count: cardIconCounts.get(k) }));

    const fgCatCounts = countBy(fgItems, x => x.group);
    const fgCategoryMeta = FG_GROUP_ORDER
      .filter(k => fgCatCounts.has(k))
      .map(k => ({ id: k, label: FG_GROUP_LABELS[k], count: fgCatCounts.get(k) }));

    const activeMounts = this.mounts.filter(m => isDirSync(m));
    const coreChecks = [
      { key: 'uiParts', label: '剧情 UI 图集 (images/ui/produce_event/parts_event.json)', rel: 'images/ui/produce_event/parts_event.json' },
      { key: 'uiCommon', label: '通用 UI 图集 (images/ui/start_and_common/parts.json)', rel: 'images/ui/start_and_common/parts.json' },
      { key: 'fonts', label: '原版字体 (fonts/FOT-HummingPro-B.OTF)', rel: 'fonts/FOT-HummingPro-B.OTF' },
      { key: 'tapEffect', label: '点击羽毛特效 (particles/common/tap_effect/images.json)', rel: 'particles/common/tap_effect/images.json' },
    ];
    const missingCore = [];
    for (const chk of coreChecks) {
      const hit = await resolveMountedAssetFile(this.mounts, chk.rel);
      if (!hit) missingCore.push(chk.label);
    }

    return {
      bgIds, bgSet, bgItems,
      bgmIds, bgmSet, bgmItems,
      seIds, seSet, seItems,
      fgIds, fgSet, fgItems, fgCategoryMeta,
      cardIconItems, cardIconCategoryMeta,
      stillIds, stillSet,
      textFrameIds, textFrameSet, textFrameItems,
      speakerIcons: { characters: charIcons, sub_characters: subIcons },
      charMap, spineItems, spineGroupMeta, spineUnitMeta, spineIdolMeta, idolList,
      combosByCharKey, combosByCharId,
      bgCategories: bgCategoryMeta.map(x => x.id),
      bgCategoryMeta,
      bgTodMeta,
      seCategories: seCategoryMeta.map(x => x.id),
      seCategoryMeta,
      bgmEmotions: bgmEmotionMeta.map(x => x.id),
      bgmEmotionMeta,
      bgmKindMeta,
      bgmCategoryMeta,
      bgmCategoryMetaByKind,
      diagnostics: {
        activeMounts,
        coreReady: missingCore.length === 0,
        missingCore,
        counts: {
          bg: bgIds.length,
          spine: spineItems.length,
          bgm: bgmIds.length,
          se: seIds.length,
          fg: fgIds.length,
          textFrame: textFrameIds.length,
          cardIcon: cardIconItems.length,
        },
      },
    };
  }

  async getBasicAssets() {
    const idx = await this._loadIndex();
    return {
      bg: idx.bgIds,
      bgm: idx.bgmIds,
      se: idx.seIds,
      fg: idx.fgIds,
      still: idx.stillIds,
      textFrames: idx.textFrameIds,
      speakerIcons: idx.speakerIcons,
      labels: {
        bg: Object.fromEntries(idx.bgItems.map(x => [x.id, x.zhLabel])),
        bgm: Object.fromEntries(idx.bgmItems.map(x => [x.id, x.zhLabel])),
        se: Object.fromEntries(idx.seItems.map(x => [x.id, x.zhLabel])),
        fg: Object.fromEntries(idx.fgItems.map(x => [x.id, x.shortLabel || x.zhLabel])),
        textFrame: Object.fromEntries(idx.textFrameItems.map(x => [x.id, x.shortLabel || x.label])),
      },
      characters: idx.spineItems.map(({ type, category, id, key, idolName, label, group }) => ({
        type, category, id, key, idolName, label, group,
      })),
      diagnostics: idx.diagnostics,
      meta: {
        bgCount: idx.bgIds.length,
        bgmCount: idx.bgmIds.length,
        seCount: idx.seIds.length,
        spineCount: idx.spineItems.length,
        bgCategories: idx.bgCategories,
        seCategories: idx.seCategories,
        bgmEmotions: idx.bgmEmotions,
      },
    };
  }

  async hasAsset(kind, id) {
    const idx = await this._loadIndex();
    if (kind === 'bg') return idx.bgSet.has(id);
    if (kind === 'bgm') return idx.bgmSet.has(id);
    if (kind === 'se') return idx.seSet.has(id);
    if (kind === 'fg' || kind === 'middleFg') return idx.fgSet.has(id);
    if (kind === 'still') return idx.stillSet.has(id);
    if (kind === 'textFrame') return idx.textFrameSet.has(id);
    if (kind === 'spine') return idx.charMap.has(id);
    return false;
  }

  async search({
    type = 'bg',
    query = '',
    kind = '',
    category = '',
    timeOfDay = '',
    emotion = '',
    tempo = '',
    intro = '',
    character = '',
    unit = '',
    project = null,
    limit = 40,
    offset = 0,
  } = {}) {
    const idx = await this._loadIndex();
    const tokens = tokenizeQuery(query);
    const max = Math.max(1, Math.min(200, Number(limit) || 40));
    const start = Math.max(0, Number(offset) || 0);

    if (type === 'bg') {
      const normTod = timeOfDay === 'evening' ? 'sunset' : timeOfDay;
      const custom = Object.entries(project?.media?.bg || {}).map(([id, info]) => ({
        id,
        zhLabel: info?.title || id,
        category: 'custom',
        timeOfDay: 'unknown',
        tags: ['自定义', '工程背景', '上传'],
        variants: [],
        variantMeta: [],
        usageCount: 999999,
        custom: true,
        thumbUrl: `/viewer/assets/images/event/bg/${id.split('/').map(encodeURIComponent).join('/')}.jpg`,
      }));
      const pool = [...custom, ...idx.bgItems];
      const scored = [];
      for (const item of pool) {
        if (category && category !== 'all' && item.category !== category) continue;
        if (normTod && normTod !== 'all' && item.timeOfDay !== normTod) continue;
        const catZh = item.custom ? '工程自制' : (BG_CATEGORY_LABELS[item.category] || '');
        const todZh = TOD_LABELS[item.timeOfDay] || '';
        const s = matchScore(tokens, [item.id, item.zhLabel, item.category, catZh, item.timeOfDay, todZh, ...item.tags]);
        if (s > 0) scored.push({ item, score: (item.custom ? 1e9 : 0) + s * 100000 + item.usageCount });
      }
      scored.sort((a, b) => b.score - a.score);
      const categoryMeta = custom.length
        ? [{ id: 'custom', label: '工程自制', count: custom.length }, ...idx.bgCategoryMeta]
        : idx.bgCategoryMeta;
      return {
        type: 'bg',
        total: scored.length,
        totalAll: pool.length,
        categories: custom.length ? ['custom', ...idx.bgCategories] : idx.bgCategories,
        categoryMeta,
        timeOfDayMeta: idx.bgTodMeta,
        items: scored.slice(start, start + max).map(x => x.item),
      };
    }

    if (type === 'bgm') {
      const custom = Object.entries(project?.media?.bgm || {}).map(([id, info]) => ({
        id,
        zhLabel: info.title || id,
        officialTitle: null,
        desc: '',
        kind: 'custom',
        kindLabel: '工程自制',
        category: '工程自制',
        emotion: 'custom',
        tempo: null,
        tempoLabel: '',
        intro: null,
        introLabel: '',
        instruments: [],
        seconds: info.durationMs != null ? +(info.durationMs / 1000).toFixed(2) : null,
        tags: ['自定义', '工程配乐'],
        status: 'custom',
        sourceLabel: '工程自制',
        ost: null,
        custom: true,
        once: Boolean(info.once),
        durationMs: info.durationMs ?? null,
        audioUrl: `/viewer/assets/sounds/bgm/${id.split('/').map(encodeURIComponent).join('/')}.m4a`,
      }));
      const pool = [...custom, ...idx.bgmItems];
      const normKind = String(kind || '').trim().toLowerCase();
      const rawCat = String(category || (emotion && emotion !== 'all' ? emotion : '')).trim();
      const legacyCatTargets = rawCat && BGM_LEGACY_EMOTION_MAP[rawCat.toLowerCase()]
        ? new Set(BGM_LEGACY_EMOTION_MAP[rawCat.toLowerCase()])
        : null;
      const normTempo = String(tempo || '').trim().toLowerCase();
      const normIntro = String(intro || '').trim().toLowerCase();

      const scored = [];
      for (let i = 0; i < pool.length; i += 1) {
        const item = pool[i];
        if (normKind && normKind !== 'all' && item.kind !== normKind) continue;
        if (rawCat && rawCat !== 'all') {
          if (legacyCatTargets) {
            if (!legacyCatTargets.has(item.category)) continue;
          } else if (item.category !== rawCat) {
            continue;
          }
        }
        if (normTempo && normTempo !== 'all' && item.tempo !== normTempo) continue;
        if (normIntro && normIntro !== 'all' && item.intro !== normIntro) continue;

        const fields = [
          item.id,
          item.zhLabel,
          item.officialTitle,
          item.desc,
          item.kind,
          item.kindLabel,
          item.category,
          item.tempo,
          item.tempoLabel,
          item.intro,
          item.introLabel,
          ...(item.instruments || []),
          ...(item.tags || []),
        ];
        const s = matchScore(tokens, fields);
        if (s > 0) {
          const directHit = tokens.length
            ? (matchScore(tokens, [item.id, item.zhLabel, item.officialTitle]) > 0 ? 10
              : (matchScore(tokens, [item.desc, item.category, ...(item.instruments || [])]) > 0 ? 5 : 1))
            : 0;
          scored.push({
            item,
            order: i,
            score: (item.custom ? 1e10 : 0) + directHit * 1e6 + s * 1e4 - i,
          });
        }
      }
      if (tokens.length) scored.sort((a, b) => b.score - a.score);

      const kindMeta = custom.length
        ? [{ id: 'custom', label: '工程自制', count: custom.length }, ...idx.bgmKindMeta]
        : idx.bgmKindMeta;
      const customCatEntry = custom.length
        ? [{ id: '工程自制', label: '工程自制', count: custom.length }]
        : [];
      const allCategoryMeta = custom.length
        ? [...customCatEntry, ...idx.bgmCategoryMeta]
        : idx.bgmCategoryMeta;
      const categoryMetaByKind = custom.length
        ? { custom: customCatEntry, ...idx.bgmCategoryMetaByKind }
        : idx.bgmCategoryMetaByKind;
      const scopedCategoryMeta = (normKind && normKind !== 'all')
        ? (categoryMetaByKind[normKind] || [])
        : allCategoryMeta;

      return {
        type: 'bgm',
        total: scored.length,
        totalAll: pool.length,
        kindMeta,
        categoryMeta: scopedCategoryMeta,
        categoryMetaByKind,
        emotions: scopedCategoryMeta.map(x => x.id),
        emotionMeta: scopedCategoryMeta,
        items: scored.slice(start, start + max).map(x => ({
          ...x.item,
          emotionLabel: x.item.category && x.item.category !== '未分类' ? x.item.category : '',
        })),
      };
    }

    if (type === 'se') {
      const custom = Object.entries(project?.media?.se || {}).map(([id, info]) => ({
        id,
        zhLabel: info.title || id,
        category: '工程自定义',
        status: 'custom',
        seconds: info.durationMs != null ? +(info.durationMs / 1000).toFixed(2) : null,
        tags: ['自定义', '工程音效'],
        usageCount: 999999,
        custom: true,
        audioUrl: `/viewer/assets/sounds/se/event/${id.split('/').map(encodeURIComponent).join('/')}.m4a`,
      }));
      const pool = [...custom, ...idx.seItems];
      const scored = [];
      for (const item of pool) {
        if (category && category !== 'all' && item.category !== category) continue;
        const s = matchScore(tokens, [item.id, item.zhLabel, item.category, ...item.tags]);
        if (s > 0) {
          const directHit = tokens.length
            ? (matchScore(tokens, [item.id, item.zhLabel]) > 0 ? 10 : (matchScore(tokens, item.tags) > 0 ? 4 : 1))
            : 1;
          scored.push({ item, score: (item.custom ? 1e10 : 0) + directHit * 1e6 + s * 1e5 + item.usageCount });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      const categoryMeta = custom.length
        ? [{ id: '工程自定义', label: '工程自定义', count: custom.length }, ...idx.seCategoryMeta]
        : idx.seCategoryMeta;
      return {
        type: 'se',
        total: scored.length,
        totalAll: pool.length,
        categories: ['工程自定义', ...idx.seCategories],
        categoryMeta,
        items: scored.slice(start, start + max).map(x => x.item),
      };
    }

    if (type === 'spine') {
      const scored = [];
      const charFilter = String(character || '').trim().toLowerCase();
      const unitFilter = String(unit || '').trim().toLowerCase();
      const charIconSet = new Set(idx.speakerIcons?.characters || []);
      const subIconSet = new Set(idx.speakerIcons?.sub_characters || []);
      const scopedGroupCounts = new Map();
      let scopedTotal = 0;
      const isCanonicalIdolFilter = /^(?:0(?:0[1-9]|1\d|2[0-8])|80[1-4]|hazuki|ceo|producer|other_sub)$/.test(charFilter);
      for (const item of idx.spineItems) {
        if (unitFilter && unitFilter !== 'all' && item.unitId !== unitFilter) continue;
        if (charFilter && charFilter !== 'all') {
          if (isCanonicalIdolFilter) {
            if (item.idolFilterId.toLowerCase() !== charFilter) continue;
          } else {
            const exactIdHit = item.idolFilterId.toLowerCase() === charFilter
              || String(item.idolCharId || '').toLowerCase() === charFilter
              || String(item.charKey || '').toLowerCase() === charFilter;
            const fuzzyHit = exactIdHit || `${item.charKey || ''} ${item.idolName} ${item.idolCanonicalName || ''} ${(item.aliases || []).join(' ')}`.toLowerCase().includes(charFilter);
            if (!fuzzyHit) continue;
          }
        }
        const s = matchScore(tokens, [
          item.key, item.idolName, item.idolCanonicalName, item.charKey, item.label,
          item.group, item.groupLabel, item.unitLabel, item.id, ...(item.aliases || []),
        ]);
        if (s <= 0) continue;
        scopedTotal += 1;
        scopedGroupCounts.set(item.group, (scopedGroupCounts.get(item.group) || 0) + 1);
        if (category && category !== 'all' && item.group !== category && item.type !== category) continue;
        // Prioritize named idols over unnamed numeric NPC IDs (e.g. 803/804), and standing sprites over Q-chibi
        const isNamed = !/^\d+$/.test(String(item.idolName || '').trim()) && item.idolName !== item.id;
        const namedPriority = isNamed ? 200 : -200;
        const catPriority = item.isCb ? -50
          : (item.category === 'stand' ? 40
            : (item.category === 'stand_costume' ? 30
              : (item.category === 'stand_jersey' ? 20 : 10)));
        const typePriority = item.type === 'characters' || item.type === 'sub_characters' ? 12 : 4;
        scored.push({ item, score: s * 1000 + namedPriority * 10 + catPriority * 10 + typePriority });
      }
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const oa = IDOL_ORDER_INDEX.has(a.item.idolFilterId) ? IDOL_ORDER_INDEX.get(a.item.idolFilterId) : 999;
        const ob = IDOL_ORDER_INDEX.has(b.item.idolFilterId) ? IDOL_ORDER_INDEX.get(b.item.idolFilterId) : 999;
        return oa - ob || a.item.key.localeCompare(b.item.key);
      });
      const scopedGroupMeta = [...scopedGroupCounts.entries()]
        .sort((a, b) => {
          const ia = SPINE_GROUP_ORDER.indexOf(a[0]);
          const ib = SPINE_GROUP_ORDER.indexOf(b[0]);
          return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || b[1] - a[1];
        })
        .map(([id, count]) => ({ id, label: SPINE_GROUP_LABELS[id] || id, count }));
      return {
        type: 'spine',
        total: scored.length,
        scopedTotal,
        totalAll: idx.spineItems.length,
        groupMeta: scopedGroupMeta,
        unitMeta: idx.spineUnitMeta,
        idolMeta: idx.spineIdolMeta,
        items: scored.slice(start, start + max).map(({ item }) => {
          const cid = String(item.idolCharId || item.id || '').replace(/^091$/, '901').replace(/^hazuki$/, '901').replace(/^ceo$/, '902');
          const isSub = (item.type === 'sub_characters' && item.idolFilterId !== '026') || cid === '901' || cid === '902';
          const padCid = isSub ? cid : cid.padStart(3, '0');
          const iconUrl = isSub
            ? (subIconSet.has(padCid) ? `/viewer/assets/images/content/sub_characters/icon_circle_l/${padCid}.png` : null)
            : (charIconSet.has(padCid) ? `/viewer/assets/images/content/characters/icon_circle_l/${padCid}.png` : null);
          return {
            key: item.key,
            type: item.type,
            category: item.category,
            id: item.id,
            charKey: item.charKey,
            idolCharId: item.idolCharId || null,
            idolFilterId: item.idolFilterId,
            idolName: item.idolName,
            unitId: item.unitId,
            unitLabel: item.unitLabel,
            group: item.group,
            groupLabel: item.groupLabel,
            isCb: item.isCb,
            iconUrl,
            label: item.label,
          };
        }),
      };
    }

    if (type === 'anim_combos') {
      const key = String(character || query || '').trim().toLowerCase();
      const entry = idx.combosByCharKey[key] || idx.combosByCharId.get(key) ||
        Object.values(idx.combosByCharKey).find(c =>
          c.charLabel?.toLowerCase() === key || String(c.charId) === key,
        );
      return {
        type: 'anim_combos',
        character: entry?.charLabel || key,
        items: (entry?.top20Combos || []).slice(start, start + max),
      };
    }

    if (type === 'text_frame') {
      const filtered = idx.textFrameItems.filter(item =>
        matchScore(tokens, [item.id, item.label, item.shortLabel, item.desc, item.group]) > 0,
      );
      return {
        type: 'text_frame',
        total: filtered.length,
        totalAll: idx.textFrameItems.length,
        items: filtered.slice(start, start + max),
      };
    }

    if (type === 'fg' || type === 'middleFg') {
      const filtered = idx.fgItems.filter(item => {
        if (category && category !== 'all' && item.group !== category) return false;
        return matchScore(tokens, [item.id, item.zhLabel, item.desc, item.group, item.groupLabel, ...(item.tags || [])]) > 0;
      });
      return {
        type: 'fg',
        total: filtered.length,
        totalAll: idx.fgItems.length,
        categoryMeta: idx.fgCategoryMeta,
        items: filtered.slice(start, start + max),
      };
    }

    if (type === 'card_icon') {
      const charFilter = String(character || '').trim().toLowerCase();
      const filtered = idx.cardIconItems.filter(item => {
        if (category && category !== 'all' && item.group !== category) return false;
        if (charFilter && ![item.idolName, ...(item.aliases || []), item.charId, item.id].join(' ').toLowerCase().includes(charFilter)) return false;
        return matchScore(tokens, [item.id, item.zhLabel, item.idolName, ...(item.aliases || []), item.rarity, item.group, item.groupLabel, item.charId]) > 0;
      });
      return {
        type: 'card_icon',
        total: filtered.length,
        totalAll: idx.cardIconItems.length,
        categoryMeta: idx.cardIconCategoryMeta,
        items: filtered.slice(start, start + max),
      };
    }

    if (type === 'still') {
      const filtered = idx.stillIds.filter(id => matchScore(tokens, [id]) > 0);
      return {
        type,
        total: filtered.length,
        items: filtered.slice(start, start + max).map(id => ({ id })),
      };
    }

    throw new Error(`不支持的素材搜索类型：${type}`);
  }

  async getSpineAnimations(type, category, id) {
    const key = `${type}/${category || 'stand'}/${id}`;
    if (this._spineAnimCache.has(key)) return this._spineAnimCache.get(key);
    const idx = await this._loadIndex();
    const record = idx.charMap.get(key);
    if (!record) throw new Error(`找不到 Spine 资源：${key}`);

    const data = await safeReadJson(record.dataPath);
    const animMap = data?.animations || {};
    const names = Object.keys(animMap).sort();
    // Detect pure one-shot relay transition clips (e.g. arm_up_R / arm_down_L):
    // referenced by another animation's "relay" event and lacking a "loop_start" event.
    const relaySet = new Set();
    for (const anim of Object.values(animMap)) {
      for (const ev of (anim?.events || [])) {
        if (ev?.name === 'relay' && ev?.string) relaySet.add(ev.string);
      }
    }
    for (const rName of [...relaySet]) {
      const target = animMap[rName];
      if (target?.events?.some(ev => ev?.name === 'loop_start')) relaySet.delete(rName);
    }
    const groups = {
      body: [],
      face: [],
      lip: [],
      eye: [],
      single: [],
      relay: [],
      other: [],
      all: names,
    };
    for (const name of names) {
      if (/^lip_/i.test(name)) groups.lip.push(name);
      else if (/^face_/i.test(name)) groups.face.push(name);
      else if (/^eye_/i.test(name)) groups.eye.push(name);
      else if (relaySet.has(name) || /^(?:arm_(?:up|down|think)|wait_return_|.*_relay$)/i.test(name)) groups.relay.push(name);
      else if (/^(?:yes|no|nod|hello|touch|skill|idol|wave|bow|clap|jump|shake)\d*$/i.test(name)) groups.single.push(name);
      else if (/^(?:wait|idle|smile|anger|angry|sad|surp|surprise|shy|think|serious|cheer|sigh|sleep|rebellion|excite|trouble|cry)/i.test(name)) groups.body.push(name);
      else if (name !== 'blank') groups.other.push(name);
    }
    const spineItem = idx.spineItems.find(s => s.key === key) || null;
    const comboEntry = idx.combosByCharId.get(String(id))
      || (spineItem?.idolFilterId ? idx.combosByCharId.get(String(spineItem.idolFilterId)) : null)
      || (spineItem?.charKey ? idx.combosByCharKey[spineItem.charKey] : null);
    const result = {
      key,
      animations: groups,
      relayAnims: [...relaySet].sort(),
      recommendedCombos: (comboEntry?.top20Combos || []).filter(c =>
        (!c.charAnim1 || names.includes(c.charAnim1)) &&
        (!c.charAnim2 || c.charAnim2 === 'blank' || names.includes(c.charAnim2)),
      ),
    };
    this._spineAnimCache.set(key, result);
    return result;
  }
}
