import { dialogue, japanese } from '/core/schema.mjs';
import { flattenRows } from '/core/scenario-model.mjs';
import { audition, formatMs, mediaAudioUrl, resolveSpeakerMeta } from '/web/api.mjs';

export function createRhythmView(ctx) {
  const root = document.getElementById('rhythm-pane');
  let pxPerSec = 42;
  let lastScrollLeft = 0;
  let lastProjectId = null;
  let lastRenderedSig = null;

  function ensureBlockVisible(scrollEl, targetEl, { smooth = true } = {}) {
    if (!scrollEl || !targetEl) return;
    const left = targetEl.offsetLeft;
    const right = left + targetEl.offsetWidth;
    const viewLeft = scrollEl.scrollLeft;
    const viewWidth = scrollEl.clientWidth || 0;
    if (!viewWidth) return;
    const viewRight = viewLeft + viewWidth;
    const padLeft = 28;
    const padRight = 56;
    if (left < viewLeft + padLeft || right > viewRight - padRight) {
      const nextLeft = Math.max(0, left - Math.round(viewWidth * 0.25));
      if (smooth && typeof scrollEl.scrollTo === 'function') {
        scrollEl.scrollTo({ left: nextLeft, behavior: 'smooth' });
      } else {
        scrollEl.scrollLeft = nextLeft;
      }
      lastScrollLeft = nextLeft;
    }
  }

  function syncActiveHighlights({ scrollToSelected = false } = {}) {
    const scrollEl = root.querySelector('.rhythm-scroll');
    if (!scrollEl) return false;
    const selectedUid = ctx.getSelectedUid();
    const playingFlat = ctx.getPlayingFlatIndex();
    let playingBlock = null;
    let selectedBlock = null;
    for (const el of scrollEl.querySelectorAll('.rhythm-block[data-uid]')) {
      const uid = el.dataset.uid;
      const isSelected = uid === selectedUid;
      const isPlaying = playingFlat != null && el.dataset.flatIndex === String(playingFlat);
      if (isSelected) el.dataset.selected = 'true';
      else delete el.dataset.selected;
      if (isPlaying) el.dataset.playing = 'true';
      else delete el.dataset.playing;
      if (el.dataset.lane === 'dlg') {
        if (isPlaying) playingBlock = el;
        if (isSelected) selectedBlock = el;
      }
    }
    if (scrollToSelected) {
      ensureBlockVisible(scrollEl, playingBlock || selectedBlock, { smooth: true });
    }
    return true;
  }

  function computeTimeline(project) {
    const flat = flattenRows(project);
    const baseWait = project.settings?.viewerAutoBaseWaitMs ?? 800;
    const bgmSegments = [];
    const rowBlocks = [];
    const cueMarkers = [];
    const actStarts = new Map();

    let cursorMs = 0;
    let activeBgmSeg = null;
    let segTime = 0;
    let seenDialogueInSeg = false;
    let maxDriftMs = 0;

    for (const entry of flat) {
      const row = entry.row;
      const studio = row._studio || {};
      if (!actStarts.has(entry.actId)) actStarts.set(entry.actId, cursorMs);

      if (typeof row.bgm === 'string' && row.bgm && !['off', 'fade_out', 'pause', 'resume'].includes(row.bgm)) {
        if (activeBgmSeg) activeBgmSeg.endMs = Math.max(activeBgmSeg.endMs, cursorMs);
        const mediaInfo = project.media?.bgm?.[row.bgm];
        activeBgmSeg = {
          bgm: row.bgm,
          title: mediaInfo?.title || ctx.resolveAssetLabel?.('bgm', row.bgm) || row.bgm,
          once: row.bgmLoop === false,
          startMs: cursorMs,
          endMs: cursorMs + (mediaInfo?.durationMs || 8000),
          mediaDurationMs: mediaInfo?.durationMs || null,
          uid: entry.uid,
        };
        bgmSegments.push(activeBgmSeg);
        segTime = 0;
        seenDialogueInSeg = false;
      } else if (row.bgm === 'off' || row.bgm === 'fade_out') {
        if (activeBgmSeg) activeBgmSeg.endMs = Math.max(activeBgmSeg.startMs + 800, cursorMs);
        activeBgmSeg = null;
        segTime = 0;
        seenDialogueInSeg = false;
      }

      if (row.bg || row.se || row.charLabel || row.effectTarget?.type === 'rect') {
        const parts = [];
        if (row.bg) {
          const bgName = row.bg === 'off' ? '切黑屏' : (ctx.resolveAssetLabel?.('bg', row.bg) || row.bg);
          parts.push(`背景：${bgName}`);
        }
        if (row.se) {
          const seName = project.media?.se?.[row.se]?.title || ctx.resolveAssetLabel?.('se', row.se) || row.se;
          parts.push(`音效：${seName}`);
        }
        if (row.charLabel) {
          const castHit = (project.cast || []).find(c => c.charLabel === row.charLabel);
          const disp = castHit?.speaker || row.charLabel;
          const isExit = row.charEffect?.type === 'to' && row.charEffect.alpha === 0;
          parts.push(`${disp}${isExit ? ' 退场' : ''}`);
        }
        if (row.effectTarget?.type === 'rect') {
          const hex = String(row.effectTarget.color || '000000').replace(/^#/, '').toLowerCase();
          const a = row.effectValue?.alpha ?? row.effectTarget.alpha ?? 1;
          parts.push(hex === 'ffffff' ? (a <= 0 ? '白闪转场' : '白幕') : (a <= 0 ? '黑幕渐出' : '黑幕渐入'));
        }
        cueMarkers.push({ uid: entry.uid, flatIndex: entry.flatIndex, timeMs: cursorMs, label: parts.join(' · ') });
      }

      let durMs = 0;
      let actualDurMs = 0;
      let driftMs = 0;
      const voiceDur = row.voice ? (project.media?.voice?.[row.voice]?.durationMs || 0) : 0;
      if (dialogue(row)) {
        if (typeof studio.slotMs === 'number' && studio.slotMs > 0) {
          const effAuto = typeof row.autoWaitTime === 'number' ? row.autoWaitTime : Math.max(1, studio.slotMs - baseWait);
          durMs = baseWait + effAuto;
          actualDurMs = durMs;
          if (activeBgmSeg && typeof studio.sourceStartMs === 'number') {
            driftMs = segTime - Math.round(studio.sourceStartMs);
            maxDriftMs = Math.max(maxDriftMs, Math.abs(driftMs));
          }
          segTime += durMs;
          seenDialogueInSeg = true;
        } else if (voiceDur > 0) {
          const postWait = typeof row.autoWaitTime === 'number' ? Math.max(0, row.autoWaitTime) : 400;
          durMs = voiceDur + postWait;
          actualDurMs = durMs;
        } else if (typeof row.autoWaitTime === 'number' && row.autoWaitTime > 0) {
          durMs = baseWait + row.autoWaitTime;
          actualDurMs = durMs;
        } else {
          durMs = 2400;
          actualDurMs = durMs;
        }
      } else if (row.waitType === 'time' && typeof row.waitTime === 'number') {
        actualDurMs = Math.max(0, Math.round(row.waitTime));
        durMs = Math.max(100, actualDurMs);
        if (activeBgmSeg && !seenDialogueInSeg) segTime += Math.round(row.waitTime);
      } else if (row.effectTarget?.type === 'rect' && typeof row.effectValue?.time === 'number' && row.effectValue.time > 0) {
        actualDurMs = Math.round(row.effectValue.time);
        durMs = Math.max(100, actualDurMs);
      } else {
        actualDurMs = 450;
        durMs = 450;
      }

      rowBlocks.push({ entry, startMs: cursorMs, durMs, actualDurMs, driftMs, isDialogue: dialogue(row) });
      cursorMs += durMs;
      if (activeBgmSeg) activeBgmSeg.endMs = Math.max(activeBgmSeg.endMs, cursorMs);
    }

    return {
      totalMs: Math.max(cursorMs, ...bgmSegments.map(s => s.endMs), 10000),
      bgmSegments,
      rowBlocks,
      cueMarkers,
      actStarts,
      maxDriftMs,
    };
  }

  let lastActStarts = new Map();

  function render({ keepDom = false, scrollToSelected = false, smoothScroll = true } = {}) {
    if (root.hidden) return;
    const project = ctx.getProject();
    if (!project) return;
    const existingScroll = root.querySelector('.rhythm-scroll');
    if (existingScroll && lastProjectId === project.id) {
      lastScrollLeft = existingScroll.scrollLeft;
    }
    const flatCount = project.acts.reduce((sum, a) => sum + a.rows.length, 0);
    const sig = `${project.id}:${project.revision || 0}:${flatCount}:${pxPerSec}:${audition.activeKey || ''}`;
    if (keepDom && existingScroll && lastRenderedSig === sig) {
      syncActiveHighlights({ scrollToSelected });
      return;
    }
    const isSameProject = lastProjectId === project.id;
    if (!isSameProject) lastScrollLeft = 0;
    lastProjectId = project.id;
    lastRenderedSig = sig;

    const tl = computeTimeline(project);
    lastActStarts = tl.actStarts;
    const selectedUid = ctx.getSelectedUid();
    const selectedRow = ctx.getSelectedRow();
    const playingFlat = ctx.getPlayingFlatIndex();
    const totalPx = Math.max(920, Math.ceil((tl.totalMs / 1000) * pxPerSec) + 80);

    root.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'rhythm-header';
    header.innerHTML = `
      <div class="rhythm-stats">
        <span class="enza-capsule-tag">全剧总轨</span>
        <span>总时长 ${formatMs(tl.totalMs)}</span>
        <span class="cue-tag ${tl.maxDriftMs > 5 ? 'err' : 'voice'}">
          ${tl.maxDriftMs > 5 ? `最大偏移 ${tl.maxDriftMs} ms` : '整轨偏移 0 ms'}
        </span>
      </div>
      <div class="dock-row-ops">
        <span class="rhythm-nudge-label">当前行时长微调：</span>
        <button type="button" class="enza-btn compact" data-nudge="-100">-100ms</button>
        <button type="button" class="enza-btn compact" data-nudge="-50">-50ms</button>
        <button type="button" class="enza-btn compact" data-nudge="50">+50ms</button>
        <button type="button" class="enza-btn compact" data-nudge="100">+100ms</button>
        <select class="enza-select" style="height:26px;padding:0 18px 0 7px;font-size:11.5px" aria-label="时间轴缩放">
          <option value="24" ${pxPerSec === 24 ? 'selected' : ''}>0.5x</option>
          <option value="42" ${pxPerSec === 42 ? 'selected' : ''}>1x</option>
          <option value="84" ${pxPerSec === 84 ? 'selected' : ''}>2x</option>
        </select>
      </div>
    `;
    header.addEventListener('click', ev => {
      const nudgeBtn = ev.target.closest('button[data-nudge]');
      if (!nudgeBtn) return;
      const curProj = ctx.getProject();
      const curRow = ctx.getSelectedRow();
      if (!curProj || !curRow) return;
      const delta = Number(nudgeBtn.dataset.nudge);
      const baseWait = curProj.settings?.viewerAutoBaseWaitMs ?? 800;
      if (typeof curRow._studio?.slotMs === 'number') {
        const nextSlot = Math.max(200, curRow._studio.slotMs + delta);
        ctx.patchSelectedRow({
          _studio: { ...curRow._studio, slotMs: nextSlot },
          autoWaitTime: Math.max(1, nextSlot - baseWait),
        }, `微调槽位 ${delta > 0 ? '+' : ''}${delta}ms`);
      } else if (dialogue(curRow)) {
        const hasVoice = Boolean(curRow.voice && curProj.media?.voice?.[curRow.voice]?.durationMs);
        const curWait = typeof curRow.autoWaitTime === 'number'
          ? curRow.autoWaitTime
          : (hasVoice ? 400 : Math.max(400, 2400 - baseWait));
        const nextWait = Math.max(hasVoice ? 0 : 100, curWait + delta);
        ctx.patchSelectedRow({
          autoWaitTime: nextWait,
          ...(curRow.waitType === 'time' ? { waitType: undefined, waitTime: undefined } : {}),
        }, `微调句末等待 ${delta > 0 ? '+' : ''}${delta}ms`);
      } else {
        const defaultWait = (curRow.effectTarget?.type === 'rect' && typeof curRow.effectValue?.time === 'number' && curRow.effectValue.time > 0)
          ? Math.round(curRow.effectValue.time)
          : 450;
        const curWait = curRow.waitType === 'time' && typeof curRow.waitTime === 'number' ? Math.max(0, Math.round(curRow.waitTime)) : defaultWait;
        const nextWait = Math.max(0, curWait + delta);
        if (nextWait === curWait) {
          ctx.toast('已是最小停顿时长 (0 ms)');
          return;
        }
        ctx.patchSelectedRow({ waitType: 'time', waitTime: nextWait }, `微调停顿 ${delta > 0 ? '+' : ''}${delta}ms`);
      }
    });
    header.querySelector('select').addEventListener('change', ev => {
      pxPerSec = Number(ev.target.value) || 42;
      render({ scrollToSelected: true, smoothScroll: false });
    });
    root.appendChild(header);

    const body = document.createElement('div');
    body.className = 'rhythm-body';
    const labelCol = document.createElement('div');
    labelCol.className = 'rhythm-labels';
    labelCol.innerHTML = `
      <div class="rhythm-label-cell ruler-cell">时间轴</div>
      <div class="rhythm-label-cell lane-bgm">配乐 / BGM</div>
      <div class="rhythm-label-cell lane-dlg">台词与槽位</div>
      <div class="rhythm-label-cell lane-cue">切景 / 音效</div>
    `;
    body.appendChild(labelCol);

    const scroll = document.createElement('div');
    scroll.className = 'rhythm-scroll';
    scroll.addEventListener('scroll', () => { lastScrollLeft = scroll.scrollLeft; }, { passive: true });
    scroll.addEventListener('wheel', ev => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX) && scroll.scrollWidth > scroll.clientWidth) {
        scroll.scrollLeft += ev.deltaY;
        lastScrollLeft = scroll.scrollLeft;
        ev.preventDefault();
      }
    }, { passive: false });
    const tracks = document.createElement('div');
    tracks.className = 'rhythm-tracks';
    tracks.style.width = `${totalPx}px`;

    const ruler = document.createElement('div');
    ruler.className = 'rhythm-ruler';
    const stepSec = pxPerSec >= 80 ? 2 : (pxPerSec >= 40 ? 5 : 10);
    for (let s = 0; s * 1000 <= tl.totalMs; s += stepSec) {
      const tick = document.createElement('span');
      tick.className = 'ruler-tick';
      tick.style.left = `${s * pxPerSec}px`;
      tick.textContent = formatMs(s * 1000);
      ruler.appendChild(tick);
    }
    tracks.appendChild(ruler);

    const bgmLane = document.createElement('div');
    bgmLane.className = 'rhythm-lane lane-bgm';
    for (const seg of tl.bgmSegments) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'rhythm-block bgm-block';
      el.style.left = `${(seg.startMs / 1000) * pxPerSec}px`;
      el.style.width = `${Math.max(46, ((seg.endMs - seg.startMs) / 1000) * pxPerSec - 2)}px`;
      const audKey = `bgm:${seg.bgm}`;
      const isPlaying = audition.activeKey === audKey;
      el.innerHTML = `
        <span class="rhythm-block-title">${isPlaying ? '■ ' : '♫ '}${escapeHtml(seg.title)}</span>
        <span class="rhythm-block-sub">${seg.once ? '单次' : '循环'} · ${formatMs(seg.mediaDurationMs || (seg.endMs - seg.startMs))}</span>
      `;
      el.addEventListener('click', () => {
        ctx.selectRowByUid(seg.uid);
        audition.toggle(audKey, mediaAudioUrl('bgm', seg.bgm));
      });
      bgmLane.appendChild(el);
    }
    tracks.appendChild(bgmLane);

    const rowLane = document.createElement('div');
    rowLane.className = 'rhythm-lane lane-dlg';
    let playingBlock = null;
    let selectedBlock = null;
    for (let bi = 0; bi < tl.rowBlocks.length; bi += 1) {
      const blk = tl.rowBlocks[bi];
      const nextBlk = tl.rowBlocks[bi + 1];
      const row = blk.entry.row;
      const meta = resolveSpeakerMeta(row.speaker, project.cast || []);
      const leftPx = (blk.startMs / 1000) * pxPerSec;
      const rawW = (blk.durMs / 1000) * pxPerSec - 2;
      const exactSpanPx = nextBlk ? ((nextBlk.startMs - blk.startMs) / 1000) * pxPerSec : Infinity;
      const nextSpanPx = nextBlk ? Math.max(2, exactSpanPx - (exactSpanPx > 5 ? 1 : 0.25)) : Infinity;
      const finalW = Math.min(Math.max(2, Math.min(Math.max(26, rawW), nextSpanPx)), nextSpanPx);
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'rhythm-block';
      el.dataset.uid = blk.entry.uid;
      el.dataset.flatIndex = String(blk.entry.flatIndex);
      el.dataset.lane = 'dlg';
      if (finalW < 6) el.dataset.hairline = 'true';
      if (finalW < 18) el.dataset.micro = 'true';
      else if (finalW < 38) el.dataset.compact = 'true';
      el.style.setProperty('--idol-color', meta.color);
      el.style.left = `${leftPx}px`;
      el.style.width = `${finalW}px`;
      if (blk.entry.uid === selectedUid) {
        el.dataset.selected = 'true';
        selectedBlock = el;
      }
      if (playingFlat === blk.entry.flatIndex) {
        el.dataset.playing = 'true';
        playingBlock = el;
      }
      if (Math.abs(blk.driftMs) > 5) el.dataset.drift = 'true';
      const dispMs = blk.actualDurMs ?? blk.durMs;
      const title = finalW < 38
        ? `#${blk.entry.flatIndex + 1}`
        : (blk.isDialogue
          ? (finalW < 64 ? `#${blk.entry.flatIndex + 1} ${japanese(row).slice(0, 12)}` : `${blk.entry.flatIndex + 1}. ${japanese(row).slice(0, 48)}`)
          : `#${blk.entry.flatIndex + 1} ${row.waitType === 'time' ? '停顿' : '演出'}`);
      const shortDur = finalW < 46 && !blk.driftMs ? formatMs(dispMs) : `${dispMs}ms`;
      const sub = blk.driftMs ? `${dispMs}ms (${blk.driftMs > 0 ? '+' : ''}${blk.driftMs}ms)` : shortDur;
      el.title = `#${blk.entry.flatIndex + 1} ${row.speaker || ''} ${japanese(row)}\n开始 ${formatMs(blk.startMs)} · 时长 ${dispMs}ms`;
      el.innerHTML = `<span class="rhythm-block-title">${escapeHtml(title)}</span><span class="rhythm-block-sub">${escapeHtml(sub)}</span>`;
      el.addEventListener('click', () => ctx.selectRowByUid(blk.entry.uid, { scroll: true }));
      rowLane.appendChild(el);
    }
    tracks.appendChild(rowLane);

    const cueLane = document.createElement('div');
    cueLane.className = 'rhythm-lane lane-cue';
    // Merge near-simultaneous cues within 180ms (e.g. exit + cut clusters), then pack across 2 sub-rows with exact non-overlapping caps
    const mergedCues = [];
    for (const mk of tl.cueMarkers) {
      const prev = mergedCues[mergedCues.length - 1];
      if (prev && Math.abs(mk.timeMs - prev.timeMs) < 180) {
        prev.label = `${prev.label} · ${mk.label}`;
        prev.uids.push(mk.uid);
        prev.flatIndices.push(mk.flatIndex);
      } else {
        mergedCues.push({
          ...mk,
          leftPx: (mk.timeMs / 1000) * pxPerSec,
          uids: [mk.uid],
          flatIndices: [mk.flatIndex],
        });
      }
    }
    const subRows = [[], []];
    const rowRightEnd = [-999, -999];
    for (const mk of mergedCues) {
      const estW = Math.min(340, Math.max(48, mk.label.length * 10.5 + 18));
      let slot = 0;
      if (mk.leftPx < rowRightEnd[0] + 6) {
        slot = mk.leftPx >= rowRightEnd[1] + 6 ? 1 : (rowRightEnd[0] <= rowRightEnd[1] ? 0 : 1);
      }
      rowRightEnd[slot] = Math.max(rowRightEnd[slot], mk.leftPx + estW);
      subRows[slot].push(mk);
    }
    for (let slot = 0; slot < 2; slot += 1) {
      const items = subRows[slot];
      for (let j = 0; j < items.length; j += 1) {
        const mk = items[j];
        const nextMk = items[j + 1];
        const openTail = Math.max(120, Math.floor(totalPx - mk.leftPx - 12));
        const availPx = nextMk ? Math.floor(nextMk.leftPx - mk.leftPx - 6) : openTail;
        const isDot = availPx < 24;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'rhythm-block cue-mini-block';
        el.dataset.uid = mk.uid;
        el.dataset.flatIndex = String(mk.flatIndex);
        el.dataset.lane = 'cue';
        el.dataset.row = String(slot);
        if (isDot) el.dataset.dot = 'true';
        el.style.left = `${mk.leftPx}px`;
        if (!isDot) el.style.maxWidth = `${Math.min(360, availPx)}px`;
        el.title = `#${mk.flatIndices.map(n => n + 1).join(',#')} ${mk.label} (${formatMs(mk.timeMs)})`;
        if (mk.uids.includes(selectedUid)) el.dataset.selected = 'true';
        if (playingFlat != null && mk.flatIndices.includes(playingFlat)) el.dataset.playing = 'true';
        el.innerHTML = isDot
          ? `<span class="rhythm-block-title">•</span>`
          : `<span class="rhythm-block-title">${escapeHtml(mk.label)}</span>`;
        el.addEventListener('click', () => ctx.selectRowByUid(mk.uid, { scroll: true }));
        cueLane.appendChild(el);
      }
    }
    tracks.appendChild(cueLane);

    scroll.appendChild(tracks);
    body.appendChild(scroll);
    root.appendChild(body);
    if (isSameProject && lastScrollLeft > 0) {
      scroll.scrollLeft = lastScrollLeft;
    }
    if (scrollToSelected) {
      ensureBlockVisible(scroll, playingBlock || selectedBlock, { smooth: isSameProject && smoothScroll });
    }
  }

  function scrollToAct(actId) {
    const scrollEl = root.querySelector('.rhythm-scroll');
    const startMs = lastActStarts.get(actId);
    if (!scrollEl || startMs == null) return;
    const nextLeft = Math.max(0, Math.round((startMs / 1000) * pxPerSec) - 24);
    scrollEl.scrollLeft = nextLeft;
    lastScrollLeft = nextLeft;
  }

  audition.subscribe(() => { if (!root.hidden) render({ keepDom: true }); });

  return { render, scrollToAct };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
