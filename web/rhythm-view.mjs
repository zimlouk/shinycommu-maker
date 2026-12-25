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

    let cursorMs = 0;
    let activeBgmSeg = null;
    let segTime = 0;
    let seenDialogueInSeg = false;
    let maxDriftMs = 0;

    for (const entry of flat) {
      const row = entry.row;
      const studio = row._studio || {};

      if (typeof row.bgm === 'string' && row.bgm && !['off', 'fade_out', 'pause', 'resume'].includes(row.bgm)) {
        if (activeBgmSeg) activeBgmSeg.endMs = Math.max(activeBgmSeg.endMs, cursorMs);
        const mediaInfo = project.media?.bgm?.[row.bgm];
        activeBgmSeg = {
          bgm: row.bgm,
          title: mediaInfo?.title || row.bgm,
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

      if (row.bg || row.se || row.charLabel) {
        const parts = [];
        if (row.bg) parts.push(`景:${row.bg}`);
        if (row.se) parts.push(`音效:${project.media?.se?.[row.se]?.title || row.se}`);
        if (row.charLabel) {
          const castHit = (project.cast || []).find(c => c.charLabel === row.charLabel);
          const disp = castHit?.speaker || row.charLabel;
          const isExit = row.charEffect?.type === 'to' && row.charEffect.alpha === 0;
          parts.push(`${disp}${isExit ? '退' : ''}`);
        }
        cueMarkers.push({ uid: entry.uid, flatIndex: entry.flatIndex, timeMs: cursorMs, label: parts.join(' ') });
      }

      let durMs = 0;
      let driftMs = 0;
      if (dialogue(row)) {
        if (typeof studio.slotMs === 'number' && studio.slotMs > 0) {
          const effAuto = typeof row.autoWaitTime === 'number' ? row.autoWaitTime : Math.max(1, studio.slotMs - baseWait);
          durMs = baseWait + effAuto;
          if (activeBgmSeg && typeof studio.sourceStartMs === 'number') {
            driftMs = segTime - Math.round(studio.sourceStartMs);
            maxDriftMs = Math.max(maxDriftMs, Math.abs(driftMs));
          }
          segTime += durMs;
          seenDialogueInSeg = true;
        } else if (typeof row.autoWaitTime === 'number' && row.autoWaitTime > 0) {
          durMs = baseWait + row.autoWaitTime;
        } else if (row.voice && project.media?.voice?.[row.voice]?.durationMs) {
          durMs = project.media.voice[row.voice].durationMs + 400;
        } else {
          durMs = 2400;
        }
      } else if (row.waitType === 'time' && typeof row.waitTime === 'number') {
        durMs = Math.max(100, row.waitTime);
        if (activeBgmSeg && !seenDialogueInSeg) segTime += Math.round(row.waitTime);
      } else {
        durMs = 450;
      }

      rowBlocks.push({ entry, startMs: cursorMs, durMs, driftMs, isDialogue: dialogue(row) });
      cursorMs += durMs;
      if (activeBgmSeg) activeBgmSeg.endMs = Math.max(activeBgmSeg.endMs, cursorMs);
    }

    return {
      totalMs: Math.max(cursorMs, ...bgmSegments.map(s => s.endMs), 10000),
      bgmSegments,
      rowBlocks,
      cueMarkers,
      maxDriftMs,
    };
  }

  function render({ keepDom = false, scrollToSelected = false } = {}) {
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
    const selectedUid = ctx.getSelectedUid();
    const selectedRow = ctx.getSelectedRow();
    const playingFlat = ctx.getPlayingFlatIndex();
    const totalPx = Math.max(920, Math.ceil((tl.totalMs / 1000) * pxPerSec) + 80);

    root.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'rhythm-header';
    header.innerHTML = `
      <div class="rhythm-stats">
        <span class="enza-capsule-tag">节拍与音频对齐轨</span>
        <span>总时长 ${formatMs(tl.totalMs)}</span>
        <span class="cue-tag ${tl.maxDriftMs > 5 ? 'err' : 'voice'}">
          ${tl.maxDriftMs > 5 ? `最大偏移 ${tl.maxDriftMs} ms` : '整轨偏移 0 ms'}
        </span>
      </div>
      <div class="dock-row-ops">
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
      if (!nudgeBtn || !selectedRow) return;
      const delta = Number(nudgeBtn.dataset.nudge);
      const baseWait = project.settings?.viewerAutoBaseWaitMs ?? 800;
      if (typeof selectedRow._studio?.slotMs === 'number') {
        const nextSlot = Math.max(200, selectedRow._studio.slotMs + delta);
        ctx.patchSelectedRow({
          _studio: { ...selectedRow._studio, slotMs: nextSlot },
          autoWaitTime: Math.max(1, nextSlot - baseWait),
        }, `微调槽位 ${delta > 0 ? '+' : ''}${delta}ms`);
      } else if (selectedRow.waitType === 'time') {
        ctx.patchSelectedRow({ waitType: 'time', waitTime: Math.max(100, (selectedRow.waitTime || 500) + delta) }, '微调停顿');
      } else {
        ctx.patchSelectedRow({ autoWaitTime: Math.max(100, (selectedRow.autoWaitTime || 1200) + delta) }, '微调 AUTO 等待');
      }
    });
    header.querySelector('select').addEventListener('change', ev => {
      pxPerSec = Number(ev.target.value) || 42;
      render();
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
      const maxNonOverlapW = nextBlk ? Math.max(6, ((nextBlk.startMs - blk.startMs) / 1000) * pxPerSec - 2) : Infinity;
      const finalW = Math.max(6, Math.min(Math.max(26, rawW), maxNonOverlapW));
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'rhythm-block';
      el.dataset.uid = blk.entry.uid;
      el.dataset.flatIndex = String(blk.entry.flatIndex);
      el.dataset.lane = 'dlg';
      if (finalW < 22) el.dataset.micro = 'true';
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
      const title = blk.isDialogue
        ? `${blk.entry.flatIndex + 1}. ${japanese(row).slice(0, 18)}`
        : `${blk.entry.flatIndex + 1}. ${row.waitTime ? `停${row.waitTime}ms` : '演出'}`;
      const sub = blk.driftMs ? `${blk.durMs}ms (${blk.driftMs > 0 ? '+' : ''}${blk.driftMs}ms)` : `${blk.durMs}ms`;
      el.title = `#${blk.entry.flatIndex + 1} ${row.speaker || ''} ${japanese(row)}\n开始 ${formatMs(blk.startMs)} · 时长 ${blk.durMs}ms`;
      el.innerHTML = `<span class="rhythm-block-title">${escapeHtml(title)}</span><span class="rhythm-block-sub">${escapeHtml(sub)}</span>`;
      el.addEventListener('click', () => ctx.selectRowByUid(blk.entry.uid, { scroll: true }));
      rowLane.appendChild(el);
    }
    tracks.appendChild(rowLane);

    const cueLane = document.createElement('div');
    cueLane.className = 'rhythm-lane lane-cue';
    for (const mk of tl.cueMarkers) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'rhythm-block';
      el.dataset.uid = mk.uid;
      el.dataset.flatIndex = String(mk.flatIndex);
      el.dataset.lane = 'cue';
      el.style.left = `${(mk.timeMs / 1000) * pxPerSec}px`;
      el.style.width = 'auto';
      el.style.maxWidth = '130px';
      el.style.padding = '1px 6px';
      if (mk.uid === selectedUid) el.dataset.selected = 'true';
      if (playingFlat === mk.flatIndex) el.dataset.playing = 'true';
      el.innerHTML = `<span class="rhythm-block-title">${escapeHtml(mk.label)}</span>`;
      el.addEventListener('click', () => ctx.selectRowByUid(mk.uid, { scroll: true }));
      cueLane.appendChild(el);
    }
    tracks.appendChild(cueLane);

    scroll.appendChild(tracks);
    body.appendChild(scroll);
    root.appendChild(body);
    if (isSameProject && lastScrollLeft > 0) {
      scroll.scrollLeft = lastScrollLeft;
    }
    if (scrollToSelected) {
      ensureBlockVisible(scroll, playingBlock || selectedBlock, { smooth: isSameProject });
    }
  }

  audition.subscribe(() => { if (!root.hidden) render({ keepDom: true }); });

  return { render };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
