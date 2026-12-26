'use strict';

// Zero-invasion live stage bridge injected ONLY by ShinyCommu Maker's /viewer/ proxy
// when ?studioPreview=1 is present. Drives bundled viewer/'s authentic PIXI layers
// for both instant single-row scrubbing (<30ms), 60fps direct character dragging,
// and authentic live playback from any row.
(function () {
  const params = new URLSearchParams(window.location.search || '');
  if (params.get('studioPreview') !== '1') return;

  let app = null;
  let advPlayer = null;
  let converter = null;
  let volumeConfig = {};
  let ready = false;
  let mode = 'idle'; // 'idle' | 'scrub' | 'play'
  let loadQueue = Promise.resolve();
  let pendingLoads = 0;
  let snapshotSeq = 0;
  let playSeq = 0;
  let playPrefixCount = 0;
  let playStartFlatIndex = 0;
  let activeUiHidden = false;
  let activeGreenScreen = false;
  let activeTransCover = ['on', '1', 'true'].includes(String(params.get('transCover') || 'on').toLowerCase());
  let lastCoverText = '';
  let boundTapListeners = [];
  let activePopup = null;
  let popupSeq = 0;
  let availableSpeakerIcons = { characters: new Set(), sub_characters: new Set() };

  function hasAvailableIconUrl(url) {
    const m = /\/images\/content\/(characters|sub_characters)\/icon_circle_l\/([^/.]+)\.png$/i.exec(String(url || ''));
    if (!m) return true;
    return availableSpeakerIcons[m[1]]?.has(m[2]) || false;
  }

  function post(type, payload = {}) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type, ...payload }, window.location.origin);
    }
  }

  function isResourceReady(loader, u) {
    const res = loader.resources[u];
    if (!res || !res.isComplete) return false;
    if (/\/data\.json$/i.test(u) && !res.spineData && !res.error) return false;
    return true;
  }

  function ensureLoaded(urls) {
    const loader = PIXI.Loader.shared;
    const unique = [...new Set((urls || []).filter(Boolean))];
    if (!unique.length) return Promise.resolve();
    if (pendingLoads === 0 && !loader.loading && unique.every(u => isResourceReady(loader, u))) {
      return Promise.resolve();
    }

    pendingLoads += 1;
    const run = loadQueue.then(() => new Promise(resolve => {
      const execute = () => {
        const toAdd = unique.filter(u => !loader.resources[u]);
        const hasUnfinished = unique.some(u => {
          const res = loader.resources[u];
          return res && !res.isComplete;
        });
        if (!toAdd.length && !hasUnfinished) {
          resolve();
          return;
        }
        for (const u of toAdd) {
          try { loader.add(u, u); } catch (_) {}
        }
        loader.load(() => resolve());
      };
      if (loader.loading) {
        loader.onComplete.once(execute);
      } else {
        execute();
      }
    }));
    loadQueue = run.catch(() => {}).finally(() => {
      pendingLoads = Math.max(0, pendingLoads - 1);
    });
    return loadQueue;
  }

  async function ensureCoreAssets() {
    const loader = PIXI.Loader.shared;
    const basePairs = [
      ['uiParts', UI_PARTS_URL],
      ['uiCommonParts', UI_COMMON_PARTS_URL],
      ['uiCommonAtlas', UI_COMMON_ATLAS_URL],
      ['uiInitPop', `${ASSET_PATH}/images/ui/init/parts_pop.json`],
      [UI_TAP_SE_KEY, UI_TAP_SE_URL],
      [UI_CANCEL_SE_KEY, UI_CANCEL_SE_URL],
      [SELECT_ANSWER_SE_KEY, SELECT_ANSWER_SE_URL],
      [TAP_EFFECT_PARTICLES_KEY, TAP_EFFECT_PARTICLES_URL],
      [TAP_EFFECT_PARTICLE_CONFIG_KEY, TAP_EFFECT_PARTICLE_CONFIG_URL],
      [TAP_EFFECT_FEATHER_CONFIG_KEY, TAP_EFFECT_FEATHER_CONFIG_URL],
      [PRODUCER_BUBBLE_KEY, PRODUCER_BUBBLE_URL],
    ];
    for (let i = 1; i <= 5; i += 1) {
      basePairs.push([`selectFrame${i}`, SELECT_FRAME_URL(i)]);
    }
    const toAdd = basePairs.filter(([k]) => !loader.resources[k]);
    if (!toAdd.length) return;
    await new Promise(resolve => {
      for (const [k, u] of toAdd) {
        try { loader.add(k, u); } catch (_) {}
      }
      loader.load(() => resolve());
    });
  }

  function ensureScrubCoverEl() {
    let boxEl = document.getElementById('sczh-trans-cover');
    if (boxEl) return boxEl;
    if (!document.getElementById('sczh-trans-cover-style')) {
      const style = document.createElement('style');
      style.id = 'sczh-trans-cover-style';
      style.textContent = [
        '#sczh-trans-cover {',
        '  color: #575453;',
        '  font-family: "Yuanti", "HummingStd-E-1", "HummingStd-E-2", sans-serif;',
        '  position: fixed;',
        '  transform-origin: left center;',
        '  text-align: left;',
        '  font-size: 18px;',
        '  line-height: 1.35;',
        '  mix-blend-mode: multiply;',
        '  pointer-events: none;',
        '  user-select: none;',
        '  white-space: pre-wrap;',
        '  z-index: 20;',
        '}',
        '#sczh-trans-cover.hide { display: none; }',
      ].join('\n');
      document.head.appendChild(style);
    }
    boxEl = document.createElement('div');
    boxEl.id = 'sczh-trans-cover';
    boxEl.className = 'hide';
    document.body.appendChild(boxEl);
    return boxEl;
  }

  function updateScrubCover(text) {
    lastCoverText = String(text || '').trim();
    const boxEl = ensureScrubCoverEl();
    if (!lastCoverText || !activeTransCover || activeUiHidden) {
      boxEl.textContent = '';
      boxEl.classList.add('hide');
      return;
    }
    const canvas = document.getElementById('ShinyColors');
    const rect = canvas ? canvas.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight, left: 0, top: 0 };
    const cw = rect.width || window.innerWidth;
    const ch = rect.height || window.innerHeight;
    const scale = (cw / 1600) * 1.52;
    boxEl.style.maxWidth = '540px';
    boxEl.style.fontSize = '17px';
    boxEl.style.transform = `scale(${scale.toFixed(3)}) translateY(-50%)`;
    boxEl.style.top = `${Math.floor(rect.top + 0.922 * ch)}px`;
    boxEl.style.visibility = 'visible';
    boxEl.textContent = lastCoverText;
    boxEl.classList.remove('hide');
    const finalW = boxEl.getBoundingClientRect().width;
    const minLeft = rect.left + 0.22 * cw;
    const maxRight = rect.left + 0.80 * cw;
    const idealLeft = rect.left + 0.58 * cw - finalW / 2;
    boxEl.style.left = `${Math.floor(Math.max(minLeft, Math.min(maxRight - finalW, idealLeft)))}px`;
  }

  function resetAdvPlayer() {
    const view = app?.view;
    if (view && boundTapListeners.length) {
      for (const { type, fn, opts } of boundTapListeners) {
        try { view.removeEventListener(type, fn, opts); } catch (_) {}
      }
      boundTapListeners = [];
    }
    if (advPlayer) {
      try { advPlayer.soundController?.removeAll(); } catch (_) {}
      try { advPlayer._characterStage?.reset(); } catch (_) {}
      try { advPlayer._schedule?.clear?.(); } catch (_) {}
      if (advPlayer.stageObj?.parent) {
        advPlayer.stageObj.parent.removeChild(advPlayer.stageObj);
      }
      advPlayer = null;
    }
    // Capture AdvPlayer's global canvas tap listener so repeated scrubs never leak stacked listeners
    if (view) {
      const origAdd = view.addEventListener.bind(view);
      view.addEventListener = (type, fn, opts) => {
        if (type === 'pointerdown') boundTapListeners.push({ type, fn, opts });
        return origAdd(type, fn, opts);
      };
      try {
        advPlayer = new AdvPlayer(app, volumeConfig);
      } finally {
        view.addEventListener = origAdd;
      }
    } else {
      advPlayer = new AdvPlayer(app, volumeConfig);
    }
    app.stage.addChild(advPlayer.stageObj);
    applyVisualFlags();
    return advPlayer;
  }

  function applyVisualFlags() {
    if (app?.renderer) {
      app.renderer.backgroundColor = activeGreenScreen ? 0x00b140 : 0x000000;
    }
    if (!advPlayer) return;
    if (advPlayer._bgLayer?.stageObj) advPlayer._bgLayer.stageObj.visible = !activeGreenScreen;
    if (advPlayer._stillLayer?.stageObj) advPlayer._stillLayer.stageObj.visible = !activeGreenScreen;
    advPlayer._mainController.stageObj.visible = !activeUiHidden && mode === 'play';
    advPlayer._scenarioPlayer.stageObj.visible = !activeUiHidden;
    if (mode === 'scrub') {
      updateScrubCover(lastCoverText);
    } else {
      const coverEl = document.getElementById('sczh-trans-cover');
      if (coverEl) {
        coverEl.style.visibility = activeTransCover && !activeUiHidden ? 'visible' : 'hidden';
      }
    }
  }

  function reportCharacterBounds() {
    if (!advPlayer || !advPlayer._characterStage) return;
    const cs = advPlayer._characterStage;
    const items = [];
    for (const [label, info] of Object.entries(cs._currSpine || {})) {
      const layer = cs._layerMap?.get(info.uid);
      const spine = cs._spineMap?.get(info.uid);
      if (!layer || !spine || !layer.parent || layer.alpha <= 0.01) continue;
      const b = layer.getBounds();
      items.push({
        charLabel: label,
        x: Math.round(layer.position.x),
        y: Math.round(layer.position.y),
        scale: Number(layer.scale.x.toFixed(3)),
        bounds: {
          x: Math.round(b.x),
          y: Math.round(b.y),
          width: Math.round(b.width),
          height: Math.round(b.height),
        },
      });
    }
    post('studio:stageBounds', { characters: items });
  }

  function previewCharTransform({ charLabel, x, y, scale }) {
    if (!advPlayer || !advPlayer._characterStage || !charLabel) return;
    const cs = advPlayer._characterStage;
    const info = cs._currSpine?.[charLabel];
    if (!info) return;
    const layer = cs._layerMap?.get(info.uid);
    if (!layer) return;
    if (typeof x === 'number' && typeof y === 'number') {
      layer.position.set(x, y);
    }
    if (typeof scale === 'number' && scale > 0) {
      layer.scale.set(scale);
    }
    reportCharacterBounds();
  }

  async function renderSnapshot(snapshot) {
    if (!ready || !snapshot) return;
    playSeq += 1;
    const seq = ++snapshotSeq;
    mode = 'scrub';
    const rawTracks = [];

    // 1. Base scene layer setup (instant, no audio auto-start during scrub)
    const base = {};
    if (snapshot.bg) base.bg = snapshot.bg;
    if (snapshot.fg) base.fg = snapshot.fg;
    if (snapshot.middleFg) base.middleFg = snapshot.middleFg;
    if (snapshot.still) base.still = snapshot.still;
    if (snapshot.stillType && snapshot.stillId) {
      base.stillType = snapshot.stillType;
      base.stillId = snapshot.stillId;
    }
    base.textFrame = snapshot.textFrame || '001';
    rawTracks.push(base);

    // 2. Active characters (instant pose/expression, no fade tween)
    for (const ch of snapshot.activeCharacters || []) {
      const t = {
        charLabel: ch.charLabel,
        charType: ch.charType,
        charCategory: ch.charCategory || 'stand',
        charId: ch.charId,
        charPosition: ch.charPosition || { x: 568, y: 640, order: 0 },
      };
      if (ch.charScale && ch.charScale !== 1) t.charScale = ch.charScale;
      if (ch.charAnim1) t.charAnim1 = ch.charAnim1;
      if (ch.charAnim2) t.charAnim2 = ch.charAnim2;
      if (ch.charAnim3) { t.charAnim3 = ch.charAnim3; t.charAnim3Loop = false; }
      if (ch.charAnim4) t.charAnim4 = ch.charAnim4;
      if (ch.charAnim5) t.charAnim5 = ch.charAnim5;
      rawTracks.push(t);
    }

    // 3. Curtains
    for (const c of snapshot.curtains || []) {
      rawTracks.push({
        effectLabel: c.effectLabel,
        effectTarget: { type: 'rect', color: c.color, alpha: c.alpha },
        effectValue: { type: 'to', alpha: c.alpha, time: 1 },
      });
    }

    // 4. Current row text / select
    const cur = snapshot.currentRow || {};
    const finalTrack = {};
    if (cur.speaker !== undefined) finalTrack.speaker = cur.speaker;
    if (cur.text) finalTrack.text = cur.text;
    if (cur.text_cn) finalTrack.text_cn = cur.text_cn;
    if (cur.textFrame !== undefined) finalTrack.textFrame = cur.textFrame;
    if (cur.select) finalTrack.select = cur.select;
    rawTracks.push(finalTrack);

    const converted = converter.convertResourcePaths(rawTracks);
    const urls = converter.extractResourceList(converted).filter(
      u => !/\.(?:mp4|m4a)$/i.test(u) && !/\/(?:icon_circle_l|log_text_frame)\//i.test(u)
    );
    await ensureLoaded(urls);
    if (seq !== snapshotSeq) return; // superseded by newer scrub request

    const player = resetAdvPlayer();
    player._soundController.setSoundDisabled(true);
    player._effectSpeed = 1000;
    player._bgLayer.speed = 1000;
    player._scenarioPlayer.speed = 99999;

    // Apply layers directly using converted[i] (do NOT read tm.currentTrack here,
    // which would trigger TransCoverOverlay's 100ms typewriter interval during scrub).
    player._mainController.init(player._scenarioPlayer.stageObj);
    player._mainController.stageObj.visible = false;

    for (let i = 0; i < converted.length; i += 1) {
      const tr = converted[i];
      if (tr.bg !== undefined) player._bgLayer.control(tr.bg, null, 0, 1000);
      if (tr.middleFg !== undefined) player._middleFgLayer.control(tr.middleFg, null, 0, 1000);
      if (tr.fg !== undefined) player._fgLayer.control(tr.fg, null, 0, 1000);
      if (tr.charStill !== undefined) player._stillLayer.control(tr.charStill, { instant: true });
      if (tr.still !== undefined) player._stillLayer.control(tr.still, { instant: true });
      if (tr.charSpine || tr.charLabel) {
        player._characterStage.control({
          asset: tr.charSpine,
          label: tr.charLabel,
          position: tr.charPosition,
          scale: tr.charScale,
          anim1: tr.charAnim1,
          anim2: tr.charAnim2,
          anim3: tr.charAnim3,
          anim4: tr.charAnim4,
          anim5: tr.charAnim5,
          anim3Loop: tr.charAnim3Loop,
          effectSpeed: 1000,
        });
      }
      if (tr.effectValue) {
        player._effectLayer.control(tr.effectLabel, tr.effectTarget, tr.effectValue, 1000);
      }
      if (tr.textFrame !== undefined) player._scenarioPlayer.controlFrame(tr.textFrame);
      if (tr.speaker !== undefined) player._scenarioPlayer.controlSpeaker(tr.speaker);
      if (tr.text) {
        player._scenarioPlayer.setTextControl('p');
        player._scenarioPlayer.applyTextControl();
        player._scenarioPlayer.play(tr.text, 0);
        player._scenarioPlayer.endText();
      }
    }

    // Preview transient fade-out curtains/flashes (e.g. 白闪转场 / 黑幕渐出) once at real speed on the current row
    if (cur.effectLabel && cur.effectTarget?.type === 'rect' && (cur.effectTarget.alpha ?? 0) > 0 && cur.effectValue?.alpha === 0) {
      player._effectLayer.control(cur.effectLabel, cur.effectTarget, cur.effectValue, 1);
    }

    // Hide blank dialogue box on pure staging rows (unless user explicitly set textFrame)
    const hasDialogue = Boolean(cur.text || cur.speaker || cur.select);
    if (!hasDialogue && cur.textFrame === undefined) {
      player._scenarioPlayer.controlFrame('off');
    }

    const showCover = Boolean(cur.text && cur.text_cn && cur.textFrame !== 'off' && snapshot.textFrame !== 'off');
    updateScrubCover(showCover ? cur.text_cn : '');
    applyVisualFlags();

    requestAnimationFrame(() => {
      if (seq === snapshotSeq) reportCharacterBounds();
    });
    post('studio:scrubDone', { flatIndex: snapshot.flatIndex, uid: snapshot.uid });
  }

  function resolveBridgePopupIconUrl(meta) {
    if (!meta) return null;
    if (meta.iconAsset) {
      const clean = String(meta.iconAsset).replace(/^\/+/, '');
      if (/^assets\//i.test(clean)) return `./${clean}`;
      return `${ASSET_PATH}/${clean}`;
    }
    if (meta.cardId && typeof buildCardIconUrl === 'function') {
      return buildCardIconUrl(meta.cardId);
    }
    return null;
  }

  function killTweensTree(node) {
    if (!node || typeof gsap === 'undefined') return;
    gsap.killTweensOf(node);
    if (node.scale) gsap.killTweensOf(node.scale);
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i += 1) killTweensTree(node.children[i]);
    }
  }

  function clearActivePopup() {
    if (!activePopup) return;
    const p = activePopup;
    activePopup = null;
    try {
      killTweensTree(p);
      if (p.stageObj?.parent) p.stageObj.parent.removeChild(p.stageObj);
      p.destroy();
    } catch (_) {}
  }

  async function showChapterPopup(meta) {
    if (!ready || !app || !meta || !meta.name || typeof EventTitlePopup !== 'function') return;
    const seq = ++popupSeq;
    clearActivePopup();
    const iconUrl = resolveBridgePopupIconUrl(meta);
    if (iconUrl) {
      try { await ensureLoaded([iconUrl]); } catch (_) {}
      if (seq !== popupSeq) return;
    }
    const popup = new EventTitlePopup({
      app,
      cardIconUrl: iconUrl,
      eventName: String(meta.name).trim(),
      eventType: meta.catIcon || 'idol',
    });
    activePopup = popup;
    app.stage.addChild(popup.stageObj);
    app.stage.setChildIndex(popup.stageObj, app.stage.children.length - 1);
    post('studio:popupShown', { name: meta.name, catIcon: meta.catIcon || 'idol' });
    popup.show().then(() => {
      if (activePopup === popup) activePopup = null;
      try {
        if (popup.stageObj?.parent) popup.stageObj.parent.removeChild(popup.stageObj);
        popup.destroy();
      } catch (_) {}
      post('studio:popupDone', {});
    });
  }

  async function playFrom({ tracks, prefixCount = 0, startFlatIndex = 0, autoMode = false, chapterPopup = null }) {
    if (!ready || !Array.isArray(tracks) || !tracks.length) return;
    const myPlaySeq = ++playSeq;
    snapshotSeq += 1;
    mode = 'play';
    lastCoverText = '';
    playPrefixCount = prefixCount;
    playStartFlatIndex = startFlatIndex;

    const converted = converter.convertResourcePaths(tracks);
    for (let i = 0; i < converted.length; i += 1) {
      if (converted[i].speakerIcon && !hasAvailableIconUrl(converted[i].speakerIcon)) {
        delete converted[i].speakerIcon;
      }
    }
    const movieUrls = new Set(converted.flatMap(t => [t.movie, t.gameEventCommunicationMovie]).filter(Boolean));
    const urls = converter.extractResourceList(converted).filter(u => !movieUrls.has(u) && hasAvailableIconUrl(u));
    await ensureLoaded(urls);
    if (myPlaySeq !== playSeq || mode !== 'play') return;

    const player = resetAdvPlayer();
    player.once('end', () => {
      if (myPlaySeq !== playSeq) return;
      mode = 'idle';
      post('studio:playEnd', {});
    });

    const origPlayTrack = player._playTrack.bind(player);
    player._playTrack = function (track) {
      const idx = player._trackManager ? player._trackManager._current : 0;
      if (idx >= playPrefixCount) {
        const flatIndex = playStartFlatIndex + (idx - playPrefixCount);
        post('studio:playTrack', { flatIndex, trackIndex: idx });
      }
      return origPlayTrack(track);
    };

    player.start(converted);
    if (autoMode) {
      player._onControl(CONTROL_PRESETS.AUTO);
    }
    applyVisualFlags();
    if (startFlatIndex === 0 && chapterPopup?.enabled && chapterPopup?.name) {
      showChapterPopup(chapterPopup).catch(() => {});
    }
    post('studio:playStarted', { startFlatIndex, autoMode });
  }

  function stopPlayback() {
    playSeq += 1;
    popupSeq += 1;
    mode = 'idle';
    clearActivePopup();
    if (advPlayer) {
      try { advPlayer.soundController?.removeAll(); } catch (_) {}
      advPlayer.pause();
    }
    post('studio:playStopped', {});
  }

  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'studio:renderSnapshot') {
      renderSnapshot(msg.snapshot).catch(err => post('studio:error', { error: err.message }));
    } else if (msg.type === 'studio:previewCharPos') {
      previewCharTransform(msg);
    } else if (msg.type === 'studio:playFrom') {
      playFrom(msg).catch(err => post('studio:error', { error: err.message }));
    } else if (msg.type === 'studio:stop') {
      stopPlayback();
    } else if (msg.type === 'studio:previewChapterPopup') {
      showChapterPopup(msg.chapterPopup).catch(err => post('studio:error', { error: err.message }));
    } else if (msg.type === 'studio:setOptions') {
      if (msg.transCover !== undefined) activeTransCover = Boolean(msg.transCover);
      if (msg.hideUI !== undefined) activeUiHidden = Boolean(msg.hideUI);
      if (msg.greenScreen !== undefined) activeGreenScreen = Boolean(msg.greenScreen);
      applyVisualFlags();
    }
  });

  window.init = async function studioPreviewInit() {
    PIXI.utils.skipHello();
    gsap.registerPlugin(PixiPlugin);
    PixiPlugin.registerPIXI(PIXI);

    app = new PIXI.Application({ width: 1136, height: 640, backgroundColor: 0x000000 });
    app.view.id = 'ShinyColors';
    document.body.appendChild(app.view);
    resizeCanvas(app);
    window.addEventListener('resize', () => {
      resizeCanvas(app);
      if (mode === 'scrub' && lastCoverText) updateScrubCover(lastCoverText);
    });

    try {
      const resp = await fetch('./config.json', { cache: 'no-cache' });
      if (resp.ok) volumeConfig = await resp.json();
    } catch (_) {}

    try {
      const aResp = await fetch('/api/assets', { cache: 'no-cache' });
      if (aResp.ok) {
        const assets = await aResp.json();
        if (assets?.speakerIcons) {
          availableSpeakerIcons = {
            characters: new Set(assets.speakerIcons.characters || []),
            sub_characters: new Set(assets.speakerIcons.sub_characters || []),
          };
        }
      }
    } catch (_) {}

    try { await loadScenarioFonts('cn'); } catch (_) {}
    converter = new AdvResourceConverter();
    await ensureCoreAssets();

    app.ticker.add(delta => {
      if (!advPlayer) return;
      if (mode === 'play') {
        advPlayer.update(delta);
      } else {
        advPlayer._tapEffectLayer?.update(delta);
      }
    });

    ready = true;
    post('studio:ready', { width: 1136, height: 640 });
  };
})();
