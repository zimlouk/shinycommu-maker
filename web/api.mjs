// API client, SSE live-change listener, shared audition player, and official enza character metadata.

export const IDOL_COLORS = {
  '001': '#ffbad6', '002': '#144384', '003': '#ffe012', '004': '#f84cad',
  '005': '#a846fb', '006': '#006047', '007': '#3b91c4', '008': '#7cc4ea',
  '009': '#e5461c', '010': '#f93b90', '011': '#e8b300', '012': '#6bb2e2',
  '013': '#69c842', '014': '#f54275', '015': '#d24fd8', '016': '#c9b7c4',
  '017': '#f30100', '018': '#49c91e', '019': '#db28db', '020': '#34baba',
  '021': '#be1e3e', '022': '#7967c3', '023': '#eab024', '024': '#68c494',
  '025': '#e49d9d', '026': '#8e8490', '027': '#c98bb6', '028': '#c9ad4a',
  '801': '#e8488c', '802': '#c92c3e', '803': '#f0b92b', '804': '#4b6fb8',
  '091': '#76b992', '901': '#76b992', hazuki: '#76b992',
  '902': '#5a6e8c', ceo: '#5a6e8c', producer: '#6b7788',
};

export const SPEAKER_ICON_SUB = {
  'はづき': '901',
  '七草はづき': '901',
  '七草叶月': '901',
  '叶月': '901',
  '社長': '902',
  '天井努': '902',
  '社长': '902',
};

export const SPEAKER_ICON_MAIN = {
  '真乃': '001', '櫻木真乃': '001', '灯織': '002', '風野灯織': '002',
  'めぐる': '003', '八宮めぐる': '003', '恋鐘': '004', '月岡恋鐘': '004',
  '摩美々': '005', '咲耶': '006', '結華': '007', '霧子': '008',
  '果穂': '009', 'カホ': '009', '智代子': '010', 'チヨコ': '010',
  '樹里': '011', 'ジュリ': '011', '凛世': '012', 'リンゼ': '012',
  '夏葉': '013', 'ナツハ': '013', '甘奈': '014', '甜花': '015',
  '千雪': '016', 'あさひ': '017', '冬優子': '018', '愛依': '019',
  '透': '020', '円香': '021', '小糸': '022', '雛菜': '023',
  'にちか': '024', '七草にちか': '024', '美琴': '025', 'ルカ': '026',
  '羽那': '027', 'はるき': '028',
};

const availableIcons = {
  characters: new Set(),
  sub_characters: new Set(),
};

export function setAvailableSpeakerIcons(map) {
  availableIcons.characters = new Set(map?.characters || []);
  availableIcons.sub_characters = new Set(map?.sub_characters || []);
}

function existingIconUrl(kind, id) {
  if (!id || !availableIcons[kind]?.has(id)) return null;
  return `/viewer/assets/images/content/${kind}/icon_circle_l/${id}.png`;
}

export function resolveSpeakerMeta(speaker, cast = []) {
  const raw = String(speaker || '').trim();
  const castMatch = cast.find(c =>
    c.speaker === raw || c.nameZh === raw || c.charLabel === raw,
  );
  if (castMatch) {
    const id = String(castMatch.charId || '').replace(/^091$/, '901').replace(/^ceo$/, '902');
    const isSub = castMatch.charType === 'sub_characters' || id === '901' || id === '902';
    const iconId = isSub ? (id === '091' ? '901' : id === 'ceo' ? '902' : id) : id.padStart(3, '0');
    const iconUrl = existingIconUrl(isSub ? 'sub_characters' : 'characters', iconId);
    return {
      color: castMatch.color || IDOL_COLORS[castMatch.charId] || '#2b82cc',
      iconUrl,
      charLabel: castMatch.charLabel,
    };
  }
  if (SPEAKER_ICON_SUB[raw]) {
    const id = SPEAKER_ICON_SUB[raw];
    return {
      color: IDOL_COLORS[id] || '#76b992',
      iconUrl: existingIconUrl('sub_characters', id),
      charLabel: null,
    };
  }
  if (SPEAKER_ICON_MAIN[raw]) {
    const id = SPEAKER_ICON_MAIN[raw];
    return {
      color: IDOL_COLORS[id] || '#2b82cc',
      iconUrl: existingIconUrl('characters', id),
      charLabel: null,
    };
  }
  if (/放送|广播|アナウンス|ナレーション/i.test(raw)) {
    return { color: '#2b82cc', iconUrl: null, charLabel: null };
  }
  if (/プロデューサー|producer|制作人/i.test(raw)) {
    return { color: '#6b7788', iconUrl: null, charLabel: null };
  }
  return { color: '#8f8699', iconUrl: null, charLabel: null };
}

export function bgThumbUrl(bgId) {
  if (!bgId || bgId === 'off') return '';
  const encoded = String(bgId).split('/').map(encodeURIComponent).join('/');
  return `/viewer/assets/images/event/bg/${encoded}.jpg`;
}

export function fgThumbUrl(fgId) {
  if (!fgId || fgId === 'off' || fgId === 'fade_out' || fgId === 'on') return '';
  return `/viewer/assets/images/event/fg/${encodeURIComponent(fgId)}.png`;
}

export function textFrameUrl(frameId) {
  if (!frameId || frameId === 'off' || frameId === 'on') return '';
  return `/viewer/assets/images/event/text_frame/${encodeURIComponent(String(frameId))}.png`;
}

export function popupIconUrl(popup) {
  if (!popup) return '';
  if (popup.iconAsset) {
    const clean = String(popup.iconAsset).replace(/^\/+/, '').replace(/^assets\//i, '');
    return `/viewer/assets/${clean.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (popup.cardId) {
    const folder = String(popup.cardId).startsWith('2') ? 'support_idols' : 'idols';
    return `/viewer/assets/images/content/${folder}/icon/${encodeURIComponent(String(popup.cardId))}.png`;
  }
  return '';
}

export function mediaAudioUrl(kind, id) {
  if (!id || ['off', 'fade_out', 'pause', 'resume', 'on'].includes(id)) return '';
  const encoded = String(id).split('/').map(encodeURIComponent).join('/');
  if (kind === 'voice') return `/viewer/assets/sounds/voice/events/${encoded}.m4a`;
  if (kind === 'bgm') return `/viewer/assets/sounds/bgm/${encoded}.m4a`;
  if (kind === 'se') return `/viewer/assets/sounds/se/event/${encoded}.m4a`;
  return '';
}

export function formatMs(ms) {
  if (ms === undefined || ms === null || Number.isNaN(Number(ms))) return '—';
  const total = Math.max(0, Math.round(Number(ms)));
  const min = Math.floor(total / 60000);
  const sec = ((total % 60000) / 1000).toFixed(1);
  return min > 0 ? `${min}:${sec.padStart(4, '0')}` : `${sec}s`;
}

async function request(url, options = {}) {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let payload = null;
    if (contentType.includes('application/json')) {
      payload = await res.json().catch(() => null);
    }
    const err = new Error(payload?.error || `请求失败 (${res.status})`);
    err.status = res.status;
    err.payload = payload;
    throw err;
  }
  if (contentType.includes('application/json')) return res.json();
  return res;
}

export const api = {
  health: () => request('/api/health'),
  getBasicAssets: () => request('/api/assets'),
  listProjects: () => request('/api/studio/projects'),
  loadProject: id => request(`/api/studio/projects/${encodeURIComponent(id)}`),
  createProject: payload => request('/api/studio/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }),
  saveProject: (project, { expectedRevision, snapshotReason } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (expectedRevision !== undefined) headers['X-Expected-Revision'] = String(expectedRevision);
    if (snapshotReason) headers['X-Snapshot-Reason'] = encodeURIComponent(snapshotReason);
    return request(`/api/studio/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(project),
    });
  },
  lintProject: (id, project) => request(`/api/studio/projects/${encodeURIComponent(id)}/lint`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(project),
  }),
  listSnapshots: id => request(`/api/studio/projects/${encodeURIComponent(id)}/snapshots`),
  createSnapshot: (id, reason = 'manual') => request(`/api/studio/projects/${encodeURIComponent(id)}/snapshots`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  }),
  restoreSnapshot: (id, snapshotId, expectedRevision) =>
    request(`/api/studio/projects/${encodeURIComponent(id)}/snapshots/${encodeURIComponent(snapshotId)}/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision }),
    }),
  searchAssets: params => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    return request(`/api/assets/search?${qs.toString()}`);
  },
  getSpineAnims: (type, category, id) =>
    request(`/api/assets/spine-anims?type=${encodeURIComponent(type)}&category=${encodeURIComponent(category || 'stand')}&id=${encodeURIComponent(id)}`),
  saveCustomSeLabel: (id, { label, category } = {}) => request('/api/assets/se-label', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, label, category }),
  }),
  saveCustomBgmLabel: (id, { label, kind, category } = {}) => request('/api/assets/bgm-label', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, label, kind, category }),
  }),
  uploadMedia: async (projectId, kind, file, { title, slug } = {}) => {
    const ext = file.name.includes('.') ? `.${file.name.split('.').pop().toLowerCase()}` : '.m4a';
    const headers = {
      'Content-Type': 'application/octet-stream',
      'X-Audio-Extension': ext,
      'X-Audio-Filename': encodeURIComponent(file.name),
    };
    if (title) headers['X-Audio-Title'] = encodeURIComponent(title);
    if (slug) headers['X-Audio-Slug'] = slug;
    return request(`/api/studio/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(kind)}`, {
      method: 'POST',
      headers,
      body: file,
    });
  },
  uploadPopupIcon: (projectId, file) =>
    request(`/api/studio/projects/${encodeURIComponent(projectId)}/popup-icon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || 'popup-icon.png'),
      },
      body: file,
    }),
  uploadBg: (projectId, file) =>
    request(`/api/studio/projects/${encodeURIComponent(projectId)}/bg`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name || 'custom-bg.jpg'),
      },
      body: file,
    }),
  publish: (project, previewMode = 'transCover') =>
    request(`/api/studio/projects/${encodeURIComponent(project.id)}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project, previewMode }),
    }),
  downloadBlob: async (project, format) => {
    const res = await request(`/api/studio/projects/${encodeURIComponent(project.id)}/${format}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(project),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
};

// Shared single-channel audition player so BGM/SE/Voice previews never stack
class AuditionPlayer {
  constructor() {
    this.audio = new Audio();
    this.activeKey = null;
    this.listeners = new Set();
    this.audio.addEventListener('ended', () => {
      this.activeKey = null;
      this._emit();
    });
    this.audio.addEventListener('error', () => {
      this.activeKey = null;
      this._emit();
    });
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) fn(this.activeKey);
  }

  toggle(key, url) {
    if (!url) return;
    if (this.activeKey === key && !this.audio.paused) {
      this.stop();
      return;
    }
    this.audio.pause();
    this.audio.src = url;
    this.audio.currentTime = 0;
    this.activeKey = key;
    this._emit();
    this.audio.play().catch(() => {
      this.activeKey = null;
      this._emit();
    });
  }

  stop() {
    const wasIdle = this.activeKey === null && this.audio.paused;
    this.audio.pause();
    this.activeKey = null;
    if (!wasIdle) this._emit();
  }
}

export const audition = new AuditionPlayer();

export function subscribeEvents(onChange) {
  let es = null;
  try {
    es = new EventSource('/api/events');
    es.addEventListener('change', ev => {
      try {
        onChange(JSON.parse(ev.data));
      } catch (_) {}
    });
  } catch (_) {}
  return () => es?.close();
}
