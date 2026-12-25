import { computeStageStateAt, buildStartFromRowTracks } from '/core/scenario-model.mjs';
import { audition, bgThumbUrl, mediaAudioUrl, resolveSpeakerMeta, textFrameUrl } from '/web/api.mjs';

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
  let stageCharacters = [];
  let pendingSnapshot = null;
  let scrubTimer = null;
  const bgLabelCache = new Map();
  const bgmLabelCache = new Map();

  function postToBridge(msg) {
    if (!iframe.contentWindow) return;
    iframe.contentWindow.postMessage(msg, window.location.origin);
  }

  function boot() {
    iframe.src = '/viewer/?studioPreview=1&transCover=on';
  }

  function syncHudVisuals() {
    btnAuto.setAttribute('aria-pressed', String(optAuto));
    btnAuto.textContent = optAuto ? 'Auto ON' : 'Auto OFF';
    btnCover.setAttribute('aria-pressed', String(optTransCover));
    btnHideUi.setAttribute('aria-pressed', String(optHideUi));
    btnGreen.setAttribute('aria-pressed', String(optGreen));
  }

  function syncOptions() {
    syncHudVisuals();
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
      const flatIndex = ctx.getSelectedFlatIndex();
      const snapshot = computeStageStateAt(project, flatIndex);
      renderEvidence(snapshot, project);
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
    });
  }

  function stopIfPlaying() {
    if (playing) postToBridge({ type: 'studio:stop' });
  }

  function setPlayingStopped() {
    playing = false;
    delete btnPlay.dataset.playing;
    btnPlay.textContent = '▶ 播放';
    ctx.setPlayingFlatIndex(null);
    scheduleScrub({ immediate: true });
  }

  function renderOverlay() {
    overlay.innerHTML = '';
    if (playing || !stageCharacters.length) return;
    const project = ctx.getProject();
    const currentRow = ctx.getSelectedRow();
    const cast = project?.cast || [];

    for (const ch of stageCharacters) {
      const b = ch.bounds;
      if (!b || b.width <= 0 || b.height <= 0) continue;
      const box = document.createElement('div');
      box.className = 'stage-char-box';
      box.tabIndex = 0;
      box.setAttribute('role', 'button');
      box.setAttribute('aria-label', `拖动或用方向键微调 ${ch.charLabel} 位置 (${ch.x}, ${ch.y})`);
      const clampedTop = Math.max(0, b.y);
      const maxBottom = currentRow && (currentRow.text || currentRow.speaker) && currentRow.textFrame !== 'off' ? 452 : 636;
      const clampedHeight = Math.max(80, Math.min(b.y + b.height, maxBottom) - clampedTop);
      box.style.left = `${(Math.max(0, b.x) / 1136) * 100}%`;
      box.style.top = `${(clampedTop / 640) * 100}%`;
      box.style.width = `${(Math.min(b.width, 1136 - Math.max(0, b.x)) / 1136) * 100}%`;
      box.style.height = `${(clampedHeight / 640) * 100}%`;
      if (currentRow?.charLabel === ch.charLabel) box.dataset.active = 'true';

      const castInfo = cast.find(c => c.charLabel === ch.charLabel);
      const tag = document.createElement('span');
      tag.className = 'stage-char-tag';
      tag.textContent = `${castInfo?.speaker || ch.charLabel} (${ch.x}, ${ch.y})`;
      box.appendChild(tag);

      box.addEventListener('pointerdown', ev => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        box.setPointerCapture(ev.pointerId);
        box.dataset.dragging = 'true';
        const frameRect = overlay.getBoundingClientRect();
        const startClientX = ev.clientX;
        const startClientY = ev.clientY;
        const origX = ch.x;
        const origY = ch.y;
        const origScale = ch.scale || 1;
        let curX = origX;
        let curY = origY;
        let moved = false;

        dragHud.hidden = false;
        dragHud.textContent = `${castInfo?.speaker || ch.charLabel} · X ${curX} · Y ${curY} · 缩放 ${origScale}`;

        const onMove = moveEv => {
          const dx = ((moveEv.clientX - startClientX) / frameRect.width) * 1136;
          const dy = ((moveEv.clientY - startClientY) / frameRect.height) * 640;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          curX = Math.round(origX + dx);
          curY = Math.round(origY + dy);
          dragHud.textContent = `${castInfo?.speaker || ch.charLabel} · X ${curX} · Y ${curY} · 缩放 ${origScale}`;
          postToBridge({ type: 'studio:previewCharPos', charLabel: ch.charLabel, x: curX, y: curY, scale: origScale });
        };

        const onUp = () => {
          box.removeEventListener('pointermove', onMove);
          box.removeEventListener('pointerup', onUp);
          box.removeEventListener('pointercancel', onUp);
          delete box.dataset.dragging;
          dragHud.hidden = true;
          if (moved) {
            ctx.commitCharacterTransform(ch.charLabel, { x: curX, y: curY });
          } else {
            ctx.focusCharacterEditor(ch.charLabel);
          }
        };

        box.addEventListener('pointermove', onMove);
        box.addEventListener('pointerup', onUp);
        box.addEventListener('pointercancel', onUp);
      });

      box.addEventListener('keydown', ev => {
        const step = ev.shiftKey ? 20 : 5;
        let dx = 0;
        let dy = 0;
        if (ev.key === 'ArrowLeft') dx = -step;
        else if (ev.key === 'ArrowRight') dx = step;
        else if (ev.key === 'ArrowUp') dy = -step;
        else if (ev.key === 'ArrowDown') dy = step;
        else if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ctx.focusCharacterEditor(ch.charLabel);
          return;
        } else {
          return;
        }
        ev.preventDefault();
        ctx.commitCharacterTransform(ch.charLabel, { x: ch.x + dx, y: ch.y + dy });
      });

      overlay.appendChild(box);
    }
  }

  function renderEvidence(snapshot, project) {
    evidenceEl.innerHTML = '';

    // 1. Current BG pill
    const bgBtn = document.createElement('button');
    bgBtn.type = 'button';
    bgBtn.className = 'evidence-pill';
    bgBtn.title = '点击打开背景库切换场景';
    const bgId = snapshot.bg;
    if (bgId) {
      const img = document.createElement('img');
      img.className = 'evidence-thumb';
      img.src = bgThumbUrl(bgId);
      img.alt = '';
      bgBtn.appendChild(img);
    }
    const bgLabel = bgId ? (bgLabelCache.get(bgId) || bgId) : '未设背景';
    bgBtn.insertAdjacentHTML('beforeend', `<span class="evidence-k">景</span><span class="evidence-v">${escapeHtml(bgLabel)}</span>`);
    bgBtn.addEventListener('click', () => ctx.openPicker('bg'));
    evidenceEl.appendChild(bgBtn);

    // 2. Current BGM pill + inline audition
    const bgmPill = document.createElement('div');
    bgmPill.className = 'evidence-pill';
    const bgmId = snapshot.bgm;
    const customBgm = bgmId ? project.media?.bgm?.[bgmId] : null;
    const bgmLabel = bgmId
      ? `${customBgm?.title || bgmLabelCache.get(bgmId) || bgmId}${snapshot.bgmLoop === false ? ' · 单次' : ''}`
      : '静音';
    const bgmPick = document.createElement('button');
    bgmPick.type = 'button';
    bgmPick.style.cssText = 'border:0;background:transparent;display:inline-flex;align-items:center;gap:5px;padding:0 2px;';
    bgmPick.innerHTML = `<span class="evidence-k">♫</span><span class="evidence-v">${escapeHtml(bgmLabel)}</span>`;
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

    // 3. TextFrame visual pill (opens full 38-color enza Dialogue Frame Gallery!)
    const frameBtn = document.createElement('button');
    frameBtn.type = 'button';
    frameBtn.className = 'evidence-pill';
    frameBtn.title = '点击打开全量 38 种原版 enza 对话框样式库';
    const frameId = snapshot.textFrame || '001';
    if (frameId !== 'off') {
      const img = document.createElement('img');
      img.className = 'evidence-thumb frame-preview';
      img.src = textFrameUrl(frameId);
      img.alt = '';
      frameBtn.appendChild(img);
    }
    const frameNames = {
      '001': '001 经典粉',
      '002': '002 晴空蓝',
      '003': '003 淡草绿',
      '015': '015 浅灰白',
      '016': '016 冷银灰',
      off: '隐藏框',
    };
    frameBtn.insertAdjacentHTML('beforeend', `<span class="evidence-v">${escapeHtml(frameNames[frameId] || `框 ${frameId}`)} ▾</span>`);
    frameBtn.addEventListener('click', () => ctx.openPicker('text_frame'));
    evidenceEl.appendChild(frameBtn);

    // 4. Active characters on stage (or Spine picker button if stage has no characters)
    if (snapshot.activeCharacters?.length) {
      for (const ch of snapshot.activeCharacters) {
        const castInfo = (project.cast || []).find(c => c.charLabel === ch.charLabel);
        const speakerName = castInfo?.speaker || ch.charLabel;
        const meta = resolveSpeakerMeta(speakerName, project.cast || []);
        const chBtn = document.createElement('button');
        chBtn.type = 'button';
        chBtn.className = 'evidence-pill';
        chBtn.style.setProperty('--idol-color', meta.color);
        chBtn.innerHTML = `<span class="evidence-dot"></span><span class="evidence-v">${escapeHtml(speakerName)}</span>`;
        chBtn.title = `点击展开 ${speakerName} 动作与走位精调`;
        chBtn.addEventListener('click', () => ctx.focusCharacterEditor(ch.charLabel));
        evidenceEl.appendChild(chBtn);
      }
    } else {
      const spBtn = document.createElement('button');
      spBtn.type = 'button';
      spBtn.className = 'evidence-pill plain-pill';
      spBtn.innerHTML = `<span class="evidence-k">立绘</span><span class="evidence-v">选角 ▾</span>`;
      spBtn.title = '打开 Spine 立绘与服装库';
      spBtn.addEventListener('click', () => ctx.openPicker('spine'));
      evidenceEl.appendChild(spBtn);
    }

    // 5. Overlay / Flashback filter (fg / middleFg) quick picker pill
    const activeFg = snapshot.fg || snapshot.middleFg;
    const fgLayerKind = snapshot.fg ? 'fg' : (snapshot.middleFg ? 'mid' : null);
    const fgBtn = document.createElement('button');
    fgBtn.type = 'button';
    fgBtn.className = 'evidence-pill plain-pill';
    const fgShortNames = { '001921': '暖棕回忆', '001923': '冷灰回想', '001922': '暖棕薄雾', '004731': '扫描线' };
    const fgLabel = activeFg
      ? `${fgShortNames[activeFg] || activeFg}(${fgLayerKind})`
      : '叠加层 ▾';
    fgBtn.innerHTML = `<span class="evidence-k">滤镜</span><span class="evidence-v">${escapeHtml(fgLabel)}</span>`;
    fgBtn.title = '打开前景 / 回忆滤镜叠加层库 (fg / middleFg，共 102 张)';
    fgBtn.addEventListener('click', () => ctx.openPicker('fg'));
    evidenceEl.appendChild(fgBtn);

    // 6. SE quick picker pill (shows current row SE if set)
    const curSe = snapshot.currentRow?.se;
    const seBtn = document.createElement('button');
    seBtn.type = 'button';
    seBtn.className = 'evidence-pill plain-pill';
    const seLabel = curSe ? (project.media?.se?.[curSe]?.title || curSe) : '音效 ▾';
    seBtn.innerHTML = `<span class="evidence-k">SE</span><span class="evidence-v">${escapeHtml(seLabel)}</span>`;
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
    } else if (msg.type === 'studio:playEnd' || msg.type === 'studio:playStopped') {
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
    isPlaying: () => playing,
    cacheLabels: ({ bg = [], bgm = [] }) => {
      for (const item of bg) bgLabelCache.set(item.id, item.zhLabel);
      for (const item of bgm) bgmLabelCache.set(item.id, item.zhLabel);
    },
  };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
