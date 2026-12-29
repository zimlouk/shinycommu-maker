import { computeStageStateAt, buildStartFromRowTracks } from '/core/scenario-model.mjs';
import { audition, bgThumbUrl, mediaAudioUrl, resolveSpeakerMeta, textFrameUrl } from '/web/api.mjs';

const ENZA_X_MIN = 120;
const ENZA_X_MAX = 1016;
const ENZA_Y_MIN = 620;
const ENZA_Y_MAX = 780;
const ENZA_X_SNAPS = [
  { x: 284, label: '三人左' },
  { x: 348, label: '双人左' },
  { x: 568, label: '正中' },
  { x: 788, label: '双人右' },
  { x: 852, label: '三人右' },
];
const ENZA_SNAP_THRESHOLD = 12;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function snapEnzaX(rawX, freeMove = false) {
  const clamped = clamp(Math.round(rawX), ENZA_X_MIN, ENZA_X_MAX);
  if (freeMove) return { x: clamped, snapLabel: '' };
  for (const s of ENZA_X_SNAPS) {
    if (Math.abs(clamped - s.x) <= ENZA_SNAP_THRESHOLD) {
      return { x: s.x, snapLabel: s.label };
    }
  }
  return { x: clamped, snapLabel: '' };
}

export function createStagePane(ctx) {
  const iframe = document.getElementById('stage-iframe');
  const overlay = document.getElementById('stage-overlay');
  const loadingEl = document.getElementById('stage-loading');
  const dragHud = document.getElementById('drag-hud');
  const evidenceEl = document.getElementById('stage-evidence');

  // Authentic enza stage-side square HUD buttons
  const btnPlay = document.getElementById('btn-play-row');
  const btnAuto = document.getElementById('btn-hud-auto');
  const btnCover = document.getElementById('btn-hud-cover');
  const btnHideUi = document.getElementById('btn-hud-hideui');
  const btnGreen = document.getElementById('btn-hud-green');

  let bridgeReady = false;
  let playing = false;
  let optAuto = true;
  let optTransCover = true;
  let optHideUi = false;
  let optGreen = false;
  let popupPreviewActive = false;
  let stageCharacters = [];
  let draggingCharLabel = null;
  const overlayBoxes = new Map();
  let pendingSnapshot = null;
  let lastSnapshot = null;
  let scrubTimer = null;
  const bgLabelCache = new Map();
  const bgmLabelCache = new Map();
  const seLabelCache = new Map();
  const fgLabelCache = new Map();
  const textFrameLabelCache = new Map();

  function postToBridge(msg) {
    if (!iframe.contentWindow) return;
    iframe.contentWindow.postMessage(msg, window.location.origin);
  }

  function boot() {
    iframe.src = '/viewer/?studioPreview=1&transCover=on';
  }

  function syncHudVisuals() {
    btnAuto.setAttribute('aria-pressed', String(optAuto));
    btnAuto.textContent = optAuto ? '自动' : '手动';
    btnCover.setAttribute('aria-pressed', String(optTransCover));
    btnHideUi.setAttribute('aria-pressed', String(optHideUi));
    btnGreen.setAttribute('aria-pressed', String(optGreen));
  }

  function syncOptions() {
    syncHudVisuals();
    overlay.hidden = optHideUi || popupPreviewActive;
    postToBridge({
      type: 'studio:setOptions',
      transCover: optTransCover,
      hideUI: optHideUi,
      greenScreen: optGreen,
    });
  }

  function scheduleScrub({ immediate = false } = {}) {
    if (playing) return;
    const run = () => {
      scrubTimer = null;
      const project = ctx.getProject();
      if (!project) return;
      const selectedRow = ctx.getSelectedRow();
      const snapshot = selectedRow
        ? computeStageStateAt(project, ctx.getSelectedFlatIndex())
        : {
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
          textFrame: 'off',
          bgm: null,
          bgmLoop: true,
          activeCharacters: [],
          curtains: [],
          currentRow: null,
        };
      lastSnapshot = snapshot;
      renderEvidence(snapshot, project);
      renderOverlay();
      if (!bridgeReady) {
        pendingSnapshot = snapshot;
        return;
      }
      postToBridge({ type: 'studio:renderSnapshot', snapshot });
    };
    if (scrubTimer) clearTimeout(scrubTimer);
    if (immediate) run();
    else scrubTimer = setTimeout(run, 55);
  }

  function togglePlay() {
    const project = ctx.getProject();
    if (!project) return;
    if (playing) {
      postToBridge({ type: 'studio:stop' });
      return;
    }
    ctx.flushPendingTiming?.();
    audition.stop();
    const startFlatIndex = ctx.getSelectedFlatIndex();
    const built = buildStartFromRowTracks(project, startFlatIndex, { includeBgm: true });
    if (!built.tracks.length) {
      ctx.toast('当前工程暂无可播放内容', 'error');
      return;
    }
    playing = true;
    overlay.innerHTML = '';
    btnPlay.dataset.playing = 'true';
    btnPlay.textContent = '■ 停止';
    postToBridge({
      type: 'studio:playFrom',
      tracks: built.tracks,
      prefixCount: built.prefixCount,
      startFlatIndex: built.startFlatIndex,
      autoMode: optAuto,
      chapterPopup: project.settings?.chapterPopup || null,
    });
  }

  function previewChapterPopup(chapterPopup) {
    if (!bridgeReady) {
      ctx.toast('舞台仍在加载中，请稍候', 'info');
      return;
    }
    postToBridge({ type: 'studio:previewChapterPopup', chapterPopup });
  }

  function stopIfPlaying({ silent = false } = {}) {
    if (!playing) return;
    playing = false;
    popupPreviewActive = false;
    overlay.hidden = optHideUi;
    delete btnPlay.dataset.playing;
    btnPlay.textContent = '▶ 播放';
    postToBridge({ type: 'studio:stop' });
    if (!silent) {
      ctx.setPlayingFlatIndex(null);
      scheduleScrub({ immediate: true });
    }
  }

  function setPlayingStopped() {
    if (!playing) return;
    playing = false;
    delete btnPlay.dataset.playing;
    btnPlay.textContent = '▶ 播放';
    ctx.setPlayingFlatIndex(null);
    scheduleScrub({ immediate: true });
  }

  function applyBoxGeometry(box, ch, currentRow, cast) {
    const b = ch.bounds;
    if (!b || b.width <= 0 || b.height <= 0) return false;
    const clampedTop = Math.max(0, b.y);
    const maxBottom = currentRow && (currentRow.text || currentRow.speaker) && currentRow.textFrame !== 'off' ? 452 : 636;
    const clampedHeight = Math.max(80, Math.min(b.y + b.height, maxBottom) - clampedTop);
    box.style.left = `${(Math.max(0, b.x) / 1136) * 100}%`;
    box.style.top = `${(clampedTop / 640) * 100}%`;
    box.style.width = `${(Math.min(b.width, 1136 - Math.max(0, b.x)) / 1136) * 100}%`;
    box.style.height = `${(clampedHeight / 640) * 100}%`;
    const castInfo = cast.find(c => c.charLabel === ch.charLabel);
    const displayName = castInfo?.speaker || ch.charLabel;
    const tag = box.querySelector('.stage-char-tag');
    if (tag) tag.textContent = `✥ ${displayName} (${ch.x}, ${ch.y})`;
    box.setAttribute('aria-label', `拖动或用方向键微调 ${displayName} 位置 (${ch.x}, ${ch.y})`);
    return true;
  }

  function renderOverlay() {
    const coveredByCurtain = (lastSnapshot?.curtains || []).some(c => (c.alpha ?? 1) >= 0.85);
    if (playing || optHideUi || coveredByCurtain || !stageCharacters.length) {
      if (!draggingCharLabel) {
        overlay.innerHTML = '';
        overlayBoxes.clear();
      }
      return;
    }
    const project = ctx.getProject();
    const currentRow = ctx.getSelectedRow();
    const cast = project?.cast || [];

    // While user is actively dragging a character box, update existing box bounds in place
    // so we NEVER destroy the DOM node holding pointer capture & drag listeners.
    if (draggingCharLabel) {
      for (const ch of stageCharacters) {
        const existing = overlayBoxes.get(ch.charLabel);
        if (existing) applyBoxGeometry(existing, ch, currentRow, cast);
      }
      return;
    }

    overlay.innerHTML = '';
    overlayBoxes.clear();

    for (const ch of stageCharacters) {
      const b = ch.bounds;
      if (!b || b.width <= 0 || b.height <= 0) continue;
      const box = document.createElement('div');
      box.className = 'stage-char-box';
      box.tabIndex = 0;
      box.setAttribute('role', 'button');
      box.title = '左右拖动调整站位（自动磁吸经典位）· 按住 Alt 可上下微调 · 单击展开右侧精调 · 方向键微调';
      if (currentRow?.charLabel === ch.charLabel) box.dataset.active = 'true';

      const castInfo = cast.find(c => c.charLabel === ch.charLabel);
      const displayName = castInfo?.speaker || ch.charLabel;
      const tag = document.createElement('span');
      tag.className = 'stage-char-tag';
      box.appendChild(tag);
      applyBoxGeometry(box, ch, currentRow, cast);

      box.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        draggingCharLabel = ch.charLabel;
        try { box.setPointerCapture(ev.pointerId); } catch (_) {}
        box.dataset.dragging = 'true';
        const frameRect = overlay.getBoundingClientRect();
        const startClientX = ev.clientX;
        const startClientY = ev.clientY;
        const origX = ch.x;
        const origY = ch.y;
        const minY = Math.min(origY, ENZA_Y_MIN);
        const maxY = Math.max(origY, ENZA_Y_MAX);
        const origScale = ch.scale || 1;
        let curX = origX;
        let curY = origY;
        let moved = false;

        dragHud.hidden = false;
        dragHud.textContent = `↔ ${displayName} · X ${curX} · Y ${curY}（按住 Alt 调上下）`;

        const onMove = moveEv => {
          const dx = ((moveEv.clientX - startClientX) / frameRect.width) * 1136;
          const dy = ((moveEv.clientY - startClientY) / frameRect.height) * 640;
          const allowY = moveEv.altKey;
          if (Math.abs(dx) > 2 || (allowY && Math.abs(dy) > 2)) moved = true;
          const snapped = snapEnzaX(origX + dx, moveEv.shiftKey);
          curX = snapped.x;
          curY = allowY ? clamp(Math.round(origY + dy), minY, maxY) : origY;
          const snapText = snapped.snapLabel ? ` [${snapped.snapLabel}]` : '';
          const modeHint = allowY ? ' · Alt 上下微调' : '（按住 Alt 调上下）';
          dragHud.textContent = `↔ ${displayName} · X ${curX}${snapText} · Y ${curY}${modeHint}`;
          postToBridge({ type: 'studio:previewCharPos', charLabel: ch.charLabel, x: curX, y: curY, scale: origScale });
        };

        const onUp = upEv => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          try { box.releasePointerCapture(upEv.pointerId); } catch (_) {}
          delete box.dataset.dragging;
          draggingCharLabel = null;
          dragHud.hidden = true;
          if (moved) {
            ctx.commitCharacterTransform(ch.charLabel, { x: curX, y: curY });
          } else {
            ctx.focusCharacterEditor(ch.charLabel);
            renderOverlay();
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      box.addEventListener('keydown', ev => {
        const step = ev.shiftKey ? 20 : 5;
        let nextX = ch.x;
        let nextY = ch.y;
        const minY = Math.min(ch.y, ENZA_Y_MIN);
        const maxY = Math.max(ch.y, ENZA_Y_MAX);
        if (ev.key === 'ArrowLeft') nextX = clamp(ch.x - step, ENZA_X_MIN, ENZA_X_MAX);
        else if (ev.key === 'ArrowRight') nextX = clamp(ch.x + step, ENZA_X_MIN, ENZA_X_MAX);
        else if (ev.key === 'ArrowUp') nextY = clamp(ch.y - step, minY, maxY);
        else if (ev.key === 'ArrowDown') nextY = clamp(ch.y + step, minY, maxY);
        else if (ev.key === '0' || ev.key === 'Home') { nextX = 568; nextY = 640; }
        else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          ctx.focusCharacterEditor(ch.charLabel);
          return;
        } else {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        ctx.commitCharacterTransform(ch.charLabel, { x: nextX, y: nextY });
      });

      overlayBoxes.set(ch.charLabel, box);
      overlay.appendChild(box);
    }
  }

  function renderEvidence(snapshot, project) {
    evidenceEl.innerHTML = '';

    // 1. Current BG pill (reflects active opaque black/white curtain clearly)
    const bgBtn = document.createElement('button');
    bgBtn.type = 'button';
    bgBtn.className = 'evidence-pill';
    bgBtn.dataset.pill = 'bg';
    const bgId = snapshot.bg;
    const opaqueCurtain = (snapshot.curtains || []).find(c => (c.alpha ?? 1) >= 0.85);
    const baseBgLabel = bgId ? (bgLabelCache.get(bgId) || bgId) : '未设背景';
    if (opaqueCurtain) {
      const hex = String(opaqueCurtain.color || '000000').replace(/^#/, '').toLowerCase();
      const isWhite = hex === 'ffffff';
      const sw = document.createElement('span');
      sw.className = 'evidence-thumb evidence-swatch';
      sw.style.background = `#${hex || '000000'}`;
      bgBtn.appendChild(sw);
      bgBtn.title = `当前舞台被${isWhite ? '白幕' : '黑幕'}遮罩（底层背景仍保留：${baseBgLabel}）；点击可切换背景`;
      bgBtn.insertAdjacentHTML('beforeend', `<span class="evidence-k">背景</span><span class="evidence-v">${isWhite ? '白幕遮罩' : '黑幕遮罩'}</span>`);
    } else if (!bgId && snapshot.bgOff) {
      const sw = document.createElement('span');
      sw.className = 'evidence-thumb evidence-swatch';
      sw.style.background = '#000000';
      bgBtn.appendChild(sw);
      bgBtn.title = '当前背景已主动切为黑屏（bg: off）；点击可选择新背景';
      bgBtn.insertAdjacentHTML('beforeend', `<span class="evidence-k">背景</span><span class="evidence-v">切黑屏</span>`);
    } else {
      bgBtn.title = '点击打开背景库切换场景';
      if (bgId) {
        const img = document.createElement('img');
        img.className = 'evidence-thumb';
        img.src = bgThumbUrl(bgId);
        img.alt = '';
        bgBtn.appendChild(img);
      }
      bgBtn.insertAdjacentHTML('beforeend', `<span class="evidence-k">背景</span><span class="evidence-v">${escapeHtml(baseBgLabel)}</span>`);
    }
    bgBtn.addEventListener('click', () => ctx.openPicker('bg'));
    evidenceEl.appendChild(bgBtn);

    // 2. Current BGM pill + inline audition
    const bgmPill = document.createElement('div');
    bgmPill.className = 'evidence-pill';
    bgmPill.dataset.pill = 'bgm';
    const bgmId = snapshot.bgm;
    const customBgm = bgmId ? project.media?.bgm?.[bgmId] : null;
    const bgmLabel = bgmId
      ? `${customBgm?.title || bgmLabelCache.get(bgmId) || bgmId}${snapshot.bgmLoop === false ? ' · 单次' : ''}`
      : '静音';
    const bgmPick = document.createElement('button');
    bgmPick.type = 'button';
    bgmPick.style.cssText = 'border:0;background:transparent;display:inline-flex;align-items:center;gap:4px;padding:0 2px;min-width:0;max-width:100%;overflow:hidden;';
    bgmPick.innerHTML = `<span class="evidence-k">配乐</span><span class="evidence-v">${escapeHtml(bgmLabel)}</span>`;
    bgmPick.addEventListener('click', () => ctx.openPicker('bgm'));
    bgmPill.appendChild(bgmPick);
    if (bgmId) {
      const audBtn = document.createElement('button');
      audBtn.type = 'button';
      audBtn.className = 'evidence-mini-btn';
      const audKey = `bgm:${bgmId}`;
      const isPlaying = audition.activeKey === audKey;
      audBtn.textContent = isPlaying ? '停' : '听';
      if (isPlaying) audBtn.dataset.playing = 'true';
      audBtn.addEventListener('click', ev => {
        ev.stopPropagation();
        audition.toggle(audKey, mediaAudioUrl('bgm', bgmId));
      });
      bgmPill.appendChild(audBtn);
    }
    evidenceEl.appendChild(bgmPill);

    // 3. TextFrame visual pill (single source of truth on stage bar, opens full 38-style gallery!)
    const frameBtn = document.createElement('button');
    frameBtn.type = 'button';
    frameBtn.className = 'evidence-pill';
    frameBtn.dataset.pill = 'frame';
    frameBtn.title = '点击打开全量 38 种原版 enza 会话框样式库';
    const frameId = snapshot.textFrame || '001';
    if (frameId !== 'off') {
      const img = document.createElement('img');
      img.className = 'evidence-thumb frame-preview';
      img.src = textFrameUrl(frameId);
      img.alt = '';
      frameBtn.appendChild(img);
    }
    const fallbackFrameNames = {
      '001': '001 经典淡粉',
      '002': '002 晴空淡蓝',
      '003': '003 淡草浅绿',
      '015': '015 冷蓝白底',
      '016': '016 冷调银灰',
      off: '隐藏',
    };
    const frameText = frameId === 'off'
      ? '隐藏'
      : (textFrameLabelCache.get(frameId) || fallbackFrameNames[frameId] || frameId);
    frameBtn.insertAdjacentHTML('beforeend', `<span class="evidence-k">会话框</span><span class="evidence-v">${escapeHtml(frameText)} ▾</span>`);
    frameBtn.addEventListener('click', () => ctx.openPicker('text_frame'));
    evidenceEl.appendChild(frameBtn);

    // 4. Active characters on stage + persistent "+ 角色/换装" picker button
    if (snapshot.activeCharacters?.length) {
      for (const ch of snapshot.activeCharacters) {
        const castInfo = (project.cast || []).find(c => c.charLabel === ch.charLabel);
        const speakerName = castInfo?.speaker || ch.charLabel;
        const meta = resolveSpeakerMeta(speakerName, project.cast || []);
        const chBtn = document.createElement('button');
        chBtn.type = 'button';
        chBtn.className = 'evidence-pill';
        chBtn.dataset.pill = 'char';
        if (snapshot.currentRow?.charLabel === ch.charLabel) chBtn.dataset.active = 'true';
        chBtn.style.setProperty('--idol-color', meta.color);
        chBtn.innerHTML = `<span class="evidence-dot"></span><span class="evidence-v">${escapeHtml(speakerName)}</span>`;
        chBtn.title = `点击在右侧精调 ${speakerName} 动作与走位`;
        chBtn.addEventListener('click', () => ctx.focusCharacterEditor(ch.charLabel));
        evidenceEl.appendChild(chBtn);
      }
      const addCharBtn = document.createElement('button');
      addCharBtn.type = 'button';
      addCharBtn.className = 'evidence-pill plain-pill';
      addCharBtn.dataset.pill = 'add-char';
      addCharBtn.innerHTML = `<span class="evidence-k">＋立绘</span>`;
      addCharBtn.title = '打开 Spine 立绘库（新增角色上场或更换服装）';
      addCharBtn.addEventListener('click', () => ctx.openPicker('spine'));
      evidenceEl.appendChild(addCharBtn);
    } else {
      const spBtn = document.createElement('button');
      spBtn.type = 'button';
      spBtn.className = 'evidence-pill plain-pill';
      spBtn.dataset.pill = 'char';
      spBtn.innerHTML = `<span class="evidence-k">立绘</span><span class="evidence-v">选角 ▾</span>`;
      spBtn.title = '打开 Spine 立绘与服装库';
      spBtn.addEventListener('click', () => ctx.openPicker('spine'));
      evidenceEl.appendChild(spBtn);
    }

    // 5a. Foreground layer (fg — above characters) & 5b. Midground layer (middleFg — behind characters)
    const fgId = snapshot.fg;
    const midFgId = snapshot.middleFg;
    const fgBtn = document.createElement('button');
    fgBtn.type = 'button';
    fgBtn.className = 'evidence-pill plain-pill';
    fgBtn.dataset.pill = 'fg';
    if (!fgId) fgBtn.dataset.unset = 'true';
    const fgName = fgId ? (fgLabelCache.get(fgId) || fgId) : '▾';
    fgBtn.innerHTML = `<span class="evidence-k">前景</span><span class="evidence-v">${escapeHtml(fgName)}</span>`;
    fgBtn.title = '前景层（盖住人物与背景）· 点击打开 102 张共享叠加层库';
    fgBtn.addEventListener('click', () => ctx.openPicker('fg'));
    evidenceEl.appendChild(fgBtn);

    const midBtn = document.createElement('button');
    midBtn.type = 'button';
    midBtn.className = 'evidence-pill plain-pill';
    midBtn.dataset.pill = 'midfg';
    if (!midFgId) midBtn.dataset.unset = 'true';
    const midName = midFgId ? (fgLabelCache.get(midFgId) || midFgId) : '▾';
    midBtn.innerHTML = `<span class="evidence-k">中景</span><span class="evidence-v">${escapeHtml(midName)}</span>`;
    midBtn.title = '中景层（仅叠加背景，人物不变色）· 与前景共用 102 张叠加层库';
    midBtn.addEventListener('click', () => ctx.openPicker('middleFg'));
    evidenceEl.appendChild(midBtn);

    // 6. SE quick picker pill (shows current row SE Chinese label if set)
    const curSe = snapshot.currentRow?.se;
    const seBtn = document.createElement('button');
    seBtn.type = 'button';
    seBtn.className = 'evidence-pill plain-pill';
    seBtn.dataset.pill = 'se';
    const seLabel = curSe ? (project.media?.se?.[curSe]?.title || seLabelCache.get(curSe) || curSe) : '选音 ▾';
    seBtn.innerHTML = `<span class="evidence-k">音效</span><span class="evidence-v">${escapeHtml(seLabel)}</span>`;
    seBtn.title = '打开音效库与上传';
    seBtn.addEventListener('click', () => ctx.openPicker('se'));
    evidenceEl.appendChild(seBtn);
  }

  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'studio:ready') {
      bridgeReady = true;
      loadingEl.hidden = true;
      syncOptions();
      if (pendingSnapshot) {
        postToBridge({ type: 'studio:renderSnapshot', snapshot: pendingSnapshot });
        pendingSnapshot = null;
      } else {
        scheduleScrub({ immediate: true });
      }
    } else if (msg.type === 'studio:stageBounds') {
      stageCharacters = msg.characters || [];
      renderOverlay();
    } else if (msg.type === 'studio:playTrack') {
      ctx.setPlayingFlatIndex(msg.flatIndex);
    } else if (msg.type === 'studio:popupShown') {
      popupPreviewActive = true;
      overlay.hidden = true;
    } else if (msg.type === 'studio:popupDone') {
      popupPreviewActive = false;
      overlay.hidden = optHideUi;
    } else if (msg.type === 'studio:playEnd' || msg.type === 'studio:playStopped') {
      popupPreviewActive = false;
      overlay.hidden = optHideUi;
      setPlayingStopped();
    } else if (msg.type === 'studio:error') {
      ctx.toast(`舞台提示：${msg.error}`, 'error');
    }
  });

  btnPlay.addEventListener('click', togglePlay);
  btnAuto.addEventListener('click', () => { optAuto = !optAuto; syncHudVisuals(); });
  btnCover.addEventListener('click', () => { optTransCover = !optTransCover; syncOptions(); });
  btnHideUi.addEventListener('click', () => { optHideUi = !optHideUi; syncOptions(); });
  btnGreen.addEventListener('click', () => { optGreen = !optGreen; syncOptions(); });

  audition.subscribe(() => {
    const project = ctx.getProject();
    if (project) renderEvidence(computeStageStateAt(project, ctx.getSelectedFlatIndex()), project);
  });

  return {
    boot,
    scheduleScrub,
    togglePlay,
    stopIfPlaying,
    previewChapterPopup,
    isPlaying: () => playing,
    cacheLabels: ({ bg = [], bgm = [], se = [], fg = [], textFrame = [], bgMap = null, bgmMap = null, seMap = null, fgMap = null, textFrameMap = null }) => {
      if (bgMap) for (const [id, label] of Object.entries(bgMap)) bgLabelCache.set(id, label);
      if (bgmMap) for (const [id, label] of Object.entries(bgmMap)) bgmLabelCache.set(id, label);
      if (seMap) for (const [id, label] of Object.entries(seMap)) seLabelCache.set(id, label);
      if (fgMap) for (const [id, label] of Object.entries(fgMap)) fgLabelCache.set(id, label);
      if (textFrameMap) for (const [id, label] of Object.entries(textFrameMap)) textFrameLabelCache.set(id, label);
      for (const item of bg) bgLabelCache.set(item.id, item.zhLabel);
      for (const item of bgm) bgmLabelCache.set(item.id, item.zhLabel);
      for (const item of se) seLabelCache.set(item.id, item.zhLabel);
      for (const item of fg) fgLabelCache.set(item.id, item.shortLabel || item.zhLabel);
      for (const item of textFrame) textFrameLabelCache.set(item.id, item.shortLabel || item.label);
      const project = ctx.getProject();
      if (project) renderEvidence(computeStageStateAt(project, ctx.getSelectedFlatIndex()), project);
    },
    getLabel: (kind, id) => {
      if (!id) return null;
      if (kind === 'bg') return bgLabelCache.get(id) || null;
      if (kind === 'bgm') return bgmLabelCache.get(id) || null;
      if (kind === 'se') return seLabelCache.get(id) || null;
      if (kind === 'fg' || kind === 'middleFg') return fgLabelCache.get(id) || null;
      if (kind === 'textFrame') return textFrameLabelCache.get(id) || null;
      return null;
    },
  };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
