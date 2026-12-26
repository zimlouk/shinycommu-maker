import { chinese, dialogue, japanese } from '/core/schema.mjs';
import { computeStageStateAt, flattenRows } from '/core/scenario-model.mjs';
import {
  api,
  audition,
  bgThumbUrl,
  formatMs,
  mediaAudioUrl,
  popupIconUrl,
  resolveSpeakerMeta,
  textFrameUrl,
} from '/web/api.mjs';

function resolveCastDisplayName(project, charLabel) {
  if (!charLabel) return '';
  const hit = (project?.cast || []).find(c => c.charLabel === charLabel);
  return hit?.speaker || charLabel;
}

const ANIM_ZH_MAP = {
  wait: '平静待机', wait1: '待机1', wait2: '待机2', wait3: '待机3', wait4: '待机4',
  wait5: '待机5', wait6: '抬手待机', wait7: '抬手待机2',
  smile: '微笑', smile1: '微笑1', smile2: '开心微笑', smile3: '灿烂笑', smile4: '抬手笑',
  surp: '惊讶', surp1: '惊讶', surp2: '大吃一惊', surprise: '惊讶',
  sad: '失落', sad1: '失落', sad2: '难过',
  anger: '生气', anger1: '生气', anger2: '恼火', angry: '生气',
  shy: '害羞', shy1: '害羞', shy2: '脸红害羞',
  think: '思考', think1: '思考', think2: '沉思',
  serious: '严肃', cheer: '加油欢呼', sigh: '叹气', nod: '点头', yes: '点头', no: '摇头',
  blank: '自然表情', face_wait: '平静脸', face_smile: '微笑脸', face_smile1: '微笑脸', face_smile2: '开心笑脸',
  face_surp: '惊讶脸', face_surprise: '惊讶脸', face_serious: '严肃脸', face_sad: '失落脸',
  face_anger: '生气脸', face_anger1: '生气脸', face_anger2: '恼怒脸', face_angry: '生气脸', face_shy: '害羞脸',
  face_think: '思索脸', face_close: '闭眼', face_wink: '眨眼', face_normal: '平静脸', face_trouble: '困扰脸',
};

function describeAnimName(name) {
  if (!name) return '';
  if (ANIM_ZH_MAP[name]) return ANIM_ZH_MAP[name];
  const base = String(name).replace(/\d+$/, '');
  if (ANIM_ZH_MAP[base]) return ANIM_ZH_MAP[base];
  return name;
}

function describeCombo(c) {
  const a1 = describeAnimName(c.charAnim1);
  const a2 = c.charAnim2 && c.charAnim2 !== 'blank' ? describeAnimName(c.charAnim2) : '';
  if (a1 && a2) return `${a1} · ${a2}`;
  return a1 || a2 || `${c.charAnim1 || ''}`;
}

export function createScriptPane(ctx) {
  const ribbonEl = document.getElementById('dialogue-ribbon');
  const filmstripEl = document.getElementById('filmstrip-view');
  const actTabsEl = document.getElementById('act-tabs');
  const batchBar = document.getElementById('batch-bar');
  const dockRowOps = document.getElementById('dock-row-ops');
  const batchCountEl = document.getElementById('batch-count');
  const btnBatchMerge = document.getElementById('btn-batch-merge');
  const btnRowPrevMove = document.getElementById('btn-row-prev-move');
  const btnRowNextMove = document.getElementById('btn-row-next-move');

  // Collapsible Right enza Side Panel (Deep Inspector OR Scenario Log)
  const sideDock = document.getElementById('side-dock');
  const sideBody = document.getElementById('side-dock-body');
  const tabSideTune = document.getElementById('tab-side-tune');
  const tabSideLog = document.getElementById('tab-side-log');
  const btnSideClose = document.getElementById('btn-side-close');
  const reopenWrap = document.getElementById('stage-dock-reopen');
  const btnHudTune = document.getElementById('btn-hud-tune');
  const btnHudLog = document.getElementById('btn-hud-log');

  let sideMode = null; // null | 'tune' | 'log'
  let logFilterText = '';
  let logOnlyIssues = false;
  let logScope = 'all'; // 'all' | 'act'
  let lastRibbonUid = null;
  let editingActId = null;
  const spineAnimCache = new Map();

  // Horizontal wheel scroll on filmstrip for smooth film-editor scrubbing
  filmstripEl.addEventListener('wheel', ev => {
    if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
      filmstripEl.scrollLeft += ev.deltaY;
      ev.preventDefault();
    }
  }, { passive: false });

  function setSideMode(nextMode) {
    sideMode = nextMode;
    const isOpen = Boolean(sideMode);
    sideDock.hidden = !isOpen;
    if (reopenWrap) reopenWrap.hidden = isOpen;
    document.getElementById('workspace').dataset.side = isOpen ? sideMode : 'closed';
    tabSideTune.setAttribute('aria-selected', String(sideMode === 'tune'));
    tabSideLog.setAttribute('aria-selected', String(sideMode === 'log'));
    if (isOpen) renderSideDock();
  }

  function toggleSideMode(mode) {
    setSideMode(sideMode === mode ? null : mode);
  }

  tabSideTune.addEventListener('click', () => setSideMode('tune'));
  tabSideLog.addEventListener('click', () => setSideMode('log'));
  btnSideClose.addEventListener('click', () => setSideMode(null));
  btnHudTune.addEventListener('click', () => toggleSideMode('tune'));
  btnHudLog.addEventListener('click', () => toggleSideMode('log'));

  function buildIssueMap() {
    const map = new Map();
    for (const issue of ctx.getLintIssues()) {
      if (!issue.uid) continue;
      if (!map.has(issue.uid)) map.set(issue.uid, []);
      map.get(issue.uid).push(issue);
    }
    return map;
  }

  function computeEffectiveBgByUid(project) {
    const map = new Map();
    let curBg = null;
    for (const entry of flattenRows(project)) {
      if (entry.row.bg !== undefined) {
        curBg = entry.row.bg === 'off' ? null : entry.row.bg;
      }
      map.set(entry.uid, curBg);
    }
    return map;
  }

  function summarizeCue(row, project) {
    const parts = [];
    if (row.bg) parts.push(row.bg === 'off' ? '清背景' : `切景 ${ctx.resolveAssetLabel?.('bg', row.bg) || row.bg}`);
    if (row.bgm) parts.push(row.bgm === 'off' || row.bgm === 'fade_out' ? `配乐停止` : '切配乐');
    if (row.se) parts.push(`音效 ${project?.media?.se?.[row.se]?.title || ctx.resolveAssetLabel?.('se', row.se) || row.se}`);
    if (row.charLabel) {
      const disp = resolveCastDisplayName(project, row.charLabel);
      const isExit = row.charEffect?.type === 'to' && row.charEffect.alpha === 0;
      const isEnter = row.charEffect?.type === 'from' && row.charEffect.alpha === 0;
      parts.push(`${disp} ${isExit ? '退场' : (isEnter ? '入场' : '动作')}`);
    }
    if (row.effectTarget?.type === 'rect') parts.push(row.effectTarget.color === '#ffffff' ? '白幕' : '黑幕');
    if (row.waitType === 'time' && row.waitTime) parts.push(`停顿 ${row.waitTime}ms`);
    if (row.select) parts.push(`选项：${row.select}`);
    return parts.join(' · ') || '空演出行';
  }

  let activeCommitTiming = null;

  // ── 1. Always-Handy Live Dialogue Quick-Edit Ribbon ────────
  function renderDialogueRibbon({ force = false } = {}) {
    const project = ctx.getProject();
    const row = ctx.getSelectedRow();
    if (!project || !row) {
      ribbonEl.innerHTML = `<div class="empty-hint" style="grid-column:1/-1;padding:10px">点击底栏「＋插行」添加第一句台词。</div>`;
      lastRibbonUid = null;
      return;
    }

    // Preserve active input focus & cursor while typing on same row
    if (!force && lastRibbonUid === row.uid && ribbonEl.contains(document.activeElement)) {
      return;
    }
    lastRibbonUid = row.uid;

    const meta = resolveSpeakerMeta(row.speaker, project.cast || []);
    ribbonEl.style.setProperty('--idol-color', meta.color);

    const castNames = [...new Set([
      ...(project.cast || []).map(c => c.speaker),
      'プロデューサー',
      '館内放送',
    ].filter(Boolean))];
    const listId = `ribbon-speakers-${row.uid}`;
    const jaVal = japanese(row).replace(/\r\n/g, '\n');
    const cnVal = chinese(row).replace(/\r\n/g, '\n');
    const cnHasNewline = /\n/.test(cnVal);
    const voiceMeta = row.voice ? project.media?.voice?.[row.voice] : null;
    const voiceUrl = mediaAudioUrl('voice', row.voice);
    const baseWait = project.settings?.viewerAutoBaseWaitMs ?? 800;
    const isSlot = typeof row._studio?.slotMs === 'number';
    const isPauseRow = !isSlot && row.waitType === 'time';
    const timingLabel = isSlot ? '槽位时长' : (isPauseRow ? '停顿时长' : 'AUTO 等待');
    const timingHint = isSlot
      ? `整句对齐总时长（含 ${baseWait}ms 基础等待，换算为自动等待时间）`
      : (isPauseRow
        ? '空镜 / 过场停顿等待时间（对应胶片上的「停 xxxx ms」）'
        : '自动播放模式下本句播完后额外等待翻页的时间');
    const timingVal = isSlot ? row._studio.slotMs : (isPauseRow ? (row.waitTime ?? '') : (row.autoWaitTime ?? ''));

    ribbonEl.innerHTML = `
      <div class="ribbon-cell">
        <span class="ribbon-label"><span>说话人 · #${ctx.getSelectedFlatIndex() + 1}</span></span>
        <input class="ribbon-input" type="text" data-r="speaker" list="${listId}" value="${escapeHtml(row.speaker || '')}" placeholder="旁白/留空">
        <datalist id="${listId}">${castNames.map(n => `<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
        <select class="ribbon-select" data-r="textCtrl" aria-label="台词翻页方式" style="height:24px;padding:0 6px;font-size:11.5px">
          <option value="">默认 · 说完等点击翻页</option>
          <option value="p">说完等点击翻页</option>
          <option value="l">说完等点击换行</option>
          <option value="r">自动换行继续播</option>
          <option value="n">同行接着继续播</option>
          <option value="cm">自动清屏继续播</option>
        </select>
      </div>

      <div class="ribbon-cell">
        <span class="ribbon-label"><span>日文原台词</span><span data-cnt="ja">${jaVal.length} 字</span></span>
        <textarea class="ribbon-textarea" data-r="ja" placeholder="输入日文台词（Enter 换行）">${escapeHtml(jaVal)}</textarea>
      </div>

      <div class="ribbon-cell">
        <span class="ribbon-label">
          <span>中文翻译（底栏双语） <button type="button" class="inline-fix-pill" data-r="clean-cn-nl" ${cnHasNewline ? '' : 'hidden'} title="点击合并中文里的换行符">含换行·整理</button></span>
          <span data-cnt="cn">${cnVal.length} 字</span>
        </span>
        <textarea class="ribbon-textarea ribbon-cn" data-r="cn" placeholder="可选：输入单行中文翻译">${escapeHtml(cnVal)}</textarea>
      </div>

      <div class="ribbon-tools">
        <div class="ribbon-tools-row ribbon-timing-row" title="${escapeHtml(timingHint)}（仅作用于左侧时长数值；说话人与中/日台词均为输入即实时生效）">
          <span class="ribbon-timing-tag">${escapeHtml(timingLabel)}</span>
          <div class="ribbon-timing-field">
            <input class="ribbon-ms-input" type="number" step="50" min="0" data-r="timing" value="${timingVal}" placeholder="默认">
            <span class="ribbon-timing-unit">ms</span>
            <button type="button" class="ribbon-apply-btn" data-r="apply-timing" disabled title="仅应用左侧时长数值（按 Enter 或切行/保存也会自动生效）">应用</button>
          </div>
        </div>
        <div class="ribbon-tools-row">
          ${voiceUrl ? `<button type="button" class="enza-btn compact" data-r="v-play">${audition.activeKey === `voice:${row.voice}` ? '■ 停' : `▶ ${voiceMeta?.durationMs ? formatMs(voiceMeta.durationMs) : '试听'}`}</button>` : ''}
          <button type="button" class="enza-btn compact" data-r="v-pick" title="上传或直接将音频拖放到任意分镜卡（自动转码）">${row.voice ? '换配音' : '🎙 配音'}</button>
          ${row.voice ? `<button type="button" class="enza-btn compact danger-ink" data-r="v-clear" title="移除本行已绑定的配音">×</button>` : ''}
          <input type="file" data-r="v-file" accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg" hidden>
          <button type="button" class="enza-btn-pink compact" data-r="insert-next" title="在当前行后快速新增下一句">＋ 下一句</button>
        </div>
      </div>
    `;

    const ctrlSel = ribbonEl.querySelector('[data-r="textCtrl"]');
    ctrlSel.value = row.textCtrl || '';

    const spkInp = ribbonEl.querySelector('[data-r="speaker"]');
    const jaInp = ribbonEl.querySelector('[data-r="ja"]');
    const cnInp = ribbonEl.querySelector('[data-r="cn"]');
    const timeInp = ribbonEl.querySelector('[data-r="timing"]');
    const applyTimingBtn = ribbonEl.querySelector('[data-r="apply-timing"]');
    const vFile = ribbonEl.querySelector('[data-r="v-file"]');
    let committedTimingText = String(timingVal ?? '');

    const syncTimingDirty = () => {
      if (!applyTimingBtn) return;
      const dirty = timeInp.value.trim() !== committedTimingText;
      applyTimingBtn.disabled = !dirty;
      if (dirty) applyTimingBtn.dataset.dirty = 'true';
      else delete applyTimingBtn.dataset.dirty;
    };

    const commitTiming = ({ notify = false } = {}) => {
      const raw = timeInp.value.trim();
      const num = raw === '' ? undefined : Math.max(0, Math.round(Number(raw)));
      if (raw !== '' && !Number.isFinite(num)) {
        ctx.toast('请输入有效的非负毫秒数', 'error');
        return;
      }
      if (raw === committedTimingText) {
        if (notify) ctx.toast(`${timingLabel}当前已是 ${num != null ? `${num} ms` : '默认'}`);
        return;
      }
      committedTimingText = num == null ? '' : String(num);
      timeInp.value = committedTimingText;
      syncTimingDirty();
      if (isSlot) {
        const studio = { ...(row._studio || {}) };
        if (num === undefined) delete studio.slotMs;
        else studio.slotMs = num;
        ctx.patchSelectedRow({
          _studio: Object.keys(studio).length ? studio : undefined,
          ...(num ? { autoWaitTime: Math.max(1, num - baseWait) } : {}),
        }, '调整槽位时长');
      } else if (isPauseRow) {
        ctx.patchSelectedRow(num ? { waitType: 'time', waitTime: num } : { waitType: undefined, waitTime: undefined }, '调整停顿时长');
      } else {
        ctx.patchSelectedRow({ autoWaitTime: num }, '调整 AUTO 等待');
      }
      if (notify) ctx.toast(`已生效：${timingLabel} ${num != null ? `${num} ms` : '默认'}`, 'ok');
    };
    activeCommitTiming = () => {
      if (timeInp.isConnected && timeInp.value.trim() !== committedTimingText) {
        commitTiming({ notify: false });
      }
    };

    const syncCardPreview = () => {
      const updated = ctx.getSelectedRow();
      if (!updated) return;
      const card = filmstripEl.querySelector(`.film-card[data-uid="${CSS.escape(updated.uid)}"]`);
      if (card) {
        const j = japanese(updated);
        const c = chinese(updated);
        const jaEl = card.querySelector('.film-ja');
        const cnEl = card.querySelector('.film-cn');
        const spkEl = card.querySelector('.film-speaker-badge');
        if (jaEl) jaEl.textContent = j || summarizeCue(updated, project);
        if (cnEl) cnEl.textContent = c || '';
        if (spkEl) spkEl.textContent = updated.speaker || (dialogue(updated) ? '旁白' : '演出');
      }
    };

    spkInp.addEventListener('input', () => {
      const val = spkInp.value;
      const nextMeta = resolveSpeakerMeta(val, project.cast || []);
      ribbonEl.style.setProperty('--idol-color', nextMeta.color);
      ctx.patchSelectedRow({ speaker: val || undefined }, '修改说话人', { keepDom: true, coalesceKey: `spk:${row.uid}` });
      syncCardPreview();
    });

    ctrlSel.addEventListener('change', () => {
      ctx.patchSelectedRow({ textCtrl: ctrlSel.value || undefined }, '修改翻页方式', { keepDom: true });
    });

    jaInp.addEventListener('input', () => {
      const val = jaInp.value;
      ribbonEl.querySelector('[data-cnt="ja"]').textContent = `${val.length} 字`;
      const patch = { text: val ? val.replace(/\n/g, '\r\n') : undefined, text_ja: undefined };
      if (val.trim() && row.waitType === 'time') {
        patch.waitType = undefined;
        patch.waitTime = undefined;
      }
      ctx.patchSelectedRow(patch, '编辑日文台词', { keepDom: true, coalesceKey: `ja:${row.uid}` });
      syncCardPreview();
    });

    cnInp.addEventListener('input', () => {
      const val = cnInp.value;
      ribbonEl.querySelector('[data-cnt="cn"]').textContent = `${val.length} 字`;
      const cleanBtn = ribbonEl.querySelector('[data-r="clean-cn-nl"]');
      if (cleanBtn) cleanBtn.hidden = !/[\r\n]/.test(val);
      const patch = { text_cn: val ? val.replace(/\r\n/g, '\n') : undefined };
      if (val.trim() && row.waitType === 'time') {
        patch.waitType = undefined;
        patch.waitTime = undefined;
      }
      ctx.patchSelectedRow(patch, '编辑中文翻译', { keepDom: true, coalesceKey: `cn:${row.uid}` });
      syncCardPreview();
    });

    timeInp.addEventListener('input', syncTimingDirty);
    timeInp.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        commitTiming({ notify: true });
      }
    });

    const uploadVoiceFile = async file => {
      if (!file) return;
      try {
        ctx.toast(`正在转码并导入配音 ${file.name}…`);
        const res = await api.uploadMedia(project.id, 'voice', file);
        ctx.registerProjectMedia('voice', res.id, { title: res.title, durationMs: res.durationMs });
        ctx.patchSelectedRow({ voice: res.id }, '绑定配音');
        ctx.toast(`配音已绑定 (${formatMs(res.durationMs)})`, 'ok');
      } catch (err) {
        ctx.toast(`配音导入失败：${err.message}`, 'error');
      }
    };
    vFile.addEventListener('change', () => uploadVoiceFile(vFile.files?.[0]));

    ribbonEl.onclick = ev => {
      const act = ev.target.closest('button[data-r]')?.dataset.r;
      if (act === 'apply-timing') commitTiming({ notify: true });
      else if (act === 'clean-cn-nl') {
        const cleaned = cnInp.value.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
        ctx.patchSelectedRow({ text_cn: cleaned || undefined }, '整理中文换行');
        ctx.toast('已将本行中文整理为单行', 'ok');
      }
      else if (act === 'v-play') audition.toggle(`voice:${row.voice}`, voiceUrl);
      else if (act === 'v-pick') vFile.click();
      else if (act === 'v-clear') {
        if (audition.activeKey === `voice:${row.voice}`) audition.stop();
        ctx.patchSelectedRow({ voice: undefined }, '移除本行配音');
        ctx.toast('已移除本行配音', 'ok');
      }
      else if (act === 'insert-next') {
        ctx.insertRowAfterSelected({ speaker: row.speaker || '', text: '' });
        requestAnimationFrame(() => ribbonEl.querySelector('[data-r="ja"]')?.focus());
      }
    };

    ribbonEl.ondragover = ev => { if (ev.dataTransfer?.types?.includes('Files')) ev.preventDefault(); };
    ribbonEl.ondrop = ev => {
      if (!ev.dataTransfer?.files?.length) return;
      ev.preventDefault();
      uploadVoiceFile(ev.dataTransfer.files[0]);
    };
  }

  // ── 2. Act Tabs & Horizontal enza Storyboard Filmstrip ──────
  function startActRename(actId) {
    editingActId = actId;
    renderActs();
  }

  function renderActs() {
    const project = ctx.getProject();
    if (!project) return;
    const activeActId = ctx.getActiveActId();
    const isRhythm = ctx.getDockMode?.() === 'rhythm';
    if (editingActId && !project.acts.some(a => a.id === editingActId)) {
      editingActId = null;
    }
    actTabsEl.innerHTML = '';

    for (const act of project.acts) {
      const isSelected = act.id === activeActId;
      const wrap = document.createElement('div');
      wrap.className = 'act-tab-wrap';

      if (act.id === editingActId) {
        const form = document.createElement('div');
        form.className = 'act-rename-form';
        form.innerHTML = `
          <input class="act-rename-input" type="text" maxlength="40" value="${escapeHtml(act.name)}" aria-label="输入分幕名称" placeholder="输入分幕名称">
          <button type="button" class="act-mini-btn act-rename-ok" title="保存分幕名称 (Enter)">✓</button>
          <button type="button" class="act-mini-btn act-rename-cancel" title="取消重命名 (Esc)">✕</button>
        `;
        const inp = form.querySelector('.act-rename-input');
        const okBtn = form.querySelector('.act-rename-ok');
        const cancelBtn = form.querySelector('.act-rename-cancel');
        let settled = false;
        const commit = () => {
          if (settled) return;
          settled = true;
          editingActId = null;
          const nextName = inp.value.trim();
          if (nextName && nextName !== act.name) {
            ctx.renameActById(act.id, nextName);
            ctx.toast(`分幕已重命名为「${nextName}」`, 'ok');
          } else {
            renderActs();
          }
        };
        const cancel = () => {
          if (settled) return;
          settled = true;
          editingActId = null;
          renderActs();
        };
        okBtn.addEventListener('mousedown', ev => ev.preventDefault());
        cancelBtn.addEventListener('mousedown', ev => ev.preventDefault());
        okBtn.addEventListener('click', ev => { ev.stopPropagation(); commit(); });
        cancelBtn.addEventListener('click', ev => { ev.stopPropagation(); cancel(); });
        inp.addEventListener('keydown', ev => {
          if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); commit(); }
          else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
        });
        inp.addEventListener('blur', commit);
        wrap.appendChild(form);
        actTabsEl.appendChild(wrap);
        requestAnimationFrame(() => {
          wrap.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          inp.focus();
          inp.select();
        });
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'act-tab';
      btn.role = 'tab';
      btn.setAttribute('aria-selected', String(isSelected));
      btn.title = isRhythm ? `点击定位到「${act.name}」在全剧总轨的起点（双击可改名）` : `点击切换到「${act.name}」（双击可改名）`;
      btn.innerHTML = `<span>${escapeHtml(act.name)}</span><span style="opacity:.7;font-size:10.5px">${act.rows.length}</span>`;
      btn.addEventListener('click', () => {
        ctx.selectAct(act.id);
        if (ctx.getDockMode?.() === 'rhythm') ctx.scrollRhythmToAct?.(act.id);
      });
      btn.addEventListener('dblclick', ev => {
        ev.stopPropagation();
        startActRename(act.id);
      });
      wrap.appendChild(btn);

      if (isSelected) {
        const ren = document.createElement('button');
        ren.type = 'button';
        ren.className = 'act-mini-btn';
        ren.textContent = '✎';
        ren.title = '原地重命名当前幕';
        ren.addEventListener('click', ev => {
          ev.stopPropagation();
          startActRename(act.id);
        });
        wrap.appendChild(ren);

        if (project.acts.length > 1) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'act-mini-btn danger-ink';
          del.textContent = '×';
          del.title = '删除当前幕';
          del.addEventListener('click', ev => {
            ev.stopPropagation();
            ctx.deleteActiveAct(act.id);
          });
          wrap.appendChild(del);
        }
      }
      actTabsEl.appendChild(wrap);
    }

    const multi = ctx.getMultiSelectedUids();
    const hasMulti = multi.size >= 1;
    batchBar.hidden = !hasMulti;
    if (dockRowOps) dockRowOps.hidden = hasMulti;
    if (hasMulti) {
      batchCountEl.textContent = `已选 ${multi.size} 行`;
      if (btnBatchMerge) {
        btnBatchMerge.disabled = multi.size < 2;
        btnBatchMerge.title = multi.size < 2 ? '再勾选至少 1 行即可合并' : '将勾选的多行台词合并为一行';
      }
    }
  }

  let lastFilmstripContext = null;

  function ensureFilmCardVisible(card, { smooth = true } = {}) {
    if (!card || !filmstripEl) return;
    const viewWidth = filmstripEl.clientWidth || 0;
    if (!viewWidth) return;
    const left = card.offsetLeft;
    const right = left + card.offsetWidth;
    const viewLeft = filmstripEl.scrollLeft;
    const viewRight = viewLeft + viewWidth;
    const pad = 20;
    if (left < viewLeft + pad || right > viewRight - pad) {
      const nextLeft = Math.max(0, left - Math.round((viewWidth - card.offsetWidth) / 3));
      if (smooth && typeof filmstripEl.scrollTo === 'function') {
        filmstripEl.scrollTo({ left: nextLeft, behavior: 'smooth' });
      } else {
        filmstripEl.scrollLeft = nextLeft;
      }
    }
  }

  function renderFilmstrip({ scrollToSelected = false, keepDom = false } = {}) {
    const project = ctx.getProject();
    if (!project) return;
    renderActs();

    const activeActId = ctx.getActiveActId();
    const flat = flattenRows(project).filter(e => e.actId === activeActId);
    const issueMap = buildIssueMap();
    const bgByUid = computeEffectiveBgByUid(project);
    const selectedUid = ctx.getSelectedUid();
    const selRowIdx = flat.findIndex(e => e.uid === selectedUid);
    if (btnRowPrevMove) btnRowPrevMove.disabled = selRowIdx <= 0;
    if (btnRowNextMove) btnRowNextMove.disabled = selRowIdx < 0 || selRowIdx >= flat.length - 1;
    const multi = ctx.getMultiSelectedUids();
    const playingFlat = ctx.getPlayingFlatIndex();
    const contextKey = `${project.id}:${activeActId}`;
    const sameContext = lastFilmstripContext === contextKey;

    // Fast in-place update during Auto playback or selection changes: never wipe innerHTML or reset scrollLeft
    if (keepDom && sameContext && flat.length > 0 && filmstripEl.children.length === flat.length) {
      let matchesDom = true;
      let selectedCard = null;
      for (let i = 0; i < flat.length; i += 1) {
        const card = filmstripEl.children[i];
        const entry = flat[i];
        if (!card || card.dataset.uid !== entry.uid) {
          matchesDom = false;
          break;
        }
        if (entry.uid === selectedUid) {
          card.dataset.selected = 'true';
          selectedCard = card;
        } else {
          delete card.dataset.selected;
        }
        if (playingFlat === entry.flatIndex) card.dataset.playing = 'true';
        else delete card.dataset.playing;
        const cb = card.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = multi.has(entry.uid);
      }
      if (matchesDom) {
        if (scrollToSelected && selectedCard) ensureFilmCardVisible(selectedCard, { smooth: true });
        return;
      }
    }

    const prevScrollLeft = sameContext ? filmstripEl.scrollLeft : 0;
    lastFilmstripContext = contextKey;

    filmstripEl.innerHTML = '';
    if (!flat.length) {
      filmstripEl.innerHTML = `<div class="empty-hint" style="margin:auto">当前幕暂无分镜，点击右上「＋插行」开始创作。</div>`;
      return;
    }

    let selectedCard = null;
    for (const entry of flat) {
      const row = entry.row;
      const meta = resolveSpeakerMeta(row.speaker, project.cast || []);
      const effBg = bgByUid.get(entry.uid);
      const issues = issueMap.get(entry.uid) || [];
      const ja = japanese(row);
      const cn = chinese(row);

      const card = document.createElement('article');
      card.className = 'film-card';
      card.role = 'listitem';
      card.dataset.uid = entry.uid;
      card.style.setProperty('--idol-color', meta.color);
      if (entry.uid === selectedUid) {
        card.dataset.selected = 'true';
        selectedCard = card;
      }
      if (playingFlat === entry.flatIndex) card.dataset.playing = 'true';

      const tags = [];
      if (row.bgm) tags.push(`<span class="cue-tag bgm">♫${row.bgmLoop === false ? '单次' : 'BGM'}</span>`);
      if (row.voice) {
        const dur = project.media?.voice?.[row.voice]?.durationMs;
        tags.push(`<span class="cue-tag voice">🎙${dur ? formatMs(dur) : ''}</span>`);
      }
      if (row._studio?.slotMs) tags.push(`<span class="cue-tag">${row._studio.slotMs}ms</span>`);
      else if (row.waitType === 'time' && row.waitTime) tags.push(`<span class="cue-tag">停${row.waitTime}ms</span>`);
      if (row.se) tags.push(`<span class="cue-tag">SE</span>`);
      if (issues.length) {
        const hasErr = issues.some(i => i.severity === 'error');
        tags.push(`<span class="cue-tag ${hasErr ? 'err' : 'warn'}">${hasErr ? '错' : '警'}${issues.length}</span>`);
      }

      card.innerHTML = `
        <div class="film-card-top">
          ${effBg ? `<img class="film-card-bg" src="${bgThumbUrl(effBg)}" alt="" loading="lazy">` : ''}
          <div class="film-card-overlay">
            <label class="film-idx-pill" title="勾选以多选批处理">
              <input type="checkbox" ${multi.has(entry.uid) ? 'checked' : ''} aria-label="多选第 ${entry.flatIndex + 1} 行">
              <span>${entry.flatIndex + 1}</span>
            </label>
            <span class="film-speaker-badge">${escapeHtml(row.speaker || (dialogue(row) ? '旁白' : '演出'))}</span>
          </div>
        </div>
        <div class="film-card-body">
          <div>
            <div class="film-ja">${escapeHtml(ja || summarizeCue(row, project))}</div>
            ${cn ? `<div class="film-cn">${escapeHtml(cn)}</div>` : ''}
          </div>
          ${tags.length ? `<div class="film-tags">${tags.join('')}</div>` : ''}
        </div>
      `;

      const cb = card.querySelector('input[type="checkbox"]');
      cb.addEventListener('click', ev => {
        ev.stopPropagation();
        ctx.toggleMultiSelect(entry.uid);
      });

      card.addEventListener('click', ev => {
        if (ev.ctrlKey || ev.metaKey) {
          ctx.toggleMultiSelect(entry.uid);
          return;
        }
        ctx.selectRowByUid(entry.uid);
      });

      // Drag-and-drop audio directly onto any filmstrip card
      card.addEventListener('dragover', ev => {
        if (ev.dataTransfer?.types?.includes('Files')) {
          ev.preventDefault();
          card.dataset.dropHover = 'true';
        }
      });
      card.addEventListener('dragleave', () => { delete card.dataset.dropHover; });
      card.addEventListener('drop', async ev => {
        if (!ev.dataTransfer?.files?.length) return;
        ev.preventDefault();
        delete card.dataset.dropHover;
        const file = ev.dataTransfer.files[0];
        ctx.selectRowByUid(entry.uid);
        try {
          ctx.toast(`正在导入配音 ${file.name}…`);
          const res = await api.uploadMedia(project.id, 'voice', file);
          ctx.registerProjectMedia('voice', res.id, { title: res.title, durationMs: res.durationMs });
          ctx.patchSelectedRow({ voice: res.id }, '拖入配音');
          ctx.toast(`已绑定配音 (${formatMs(res.durationMs)})`, 'ok');
        } catch (err) {
          ctx.toast(`导入失败：${err.message}`, 'error');
        }
      });

      filmstripEl.appendChild(card);
    }

    if (sameContext && prevScrollLeft > 0) {
      filmstripEl.scrollLeft = prevScrollLeft;
    }
    if (scrollToSelected && selectedCard) {
      ensureFilmCardVisible(selectedCard, { smooth: sameContext });
    }
  }

  // ── 3. Collapsible Right enza Side Dock (Tune OR Log) ──────
  function renderSideDock() {
    if (!sideMode) return;
    if (sideMode === 'tune') renderTunePanel();
    else renderLogPanel();
  }

  function renderTunePanel() {
    const project = ctx.getProject();
    const row = ctx.getSelectedRow();
    sideBody.innerHTML = '';
    if (!project || !row) {
      sideBody.innerHTML = `<div class="empty-hint">请先在底部胶片选择一行分镜。</div>`;
      return;
    }
    const flatIdx = ctx.getSelectedFlatIndex();
    const state = computeStageStateAt(project, flatIdx);
    const activeChar = row.charLabel
      ? (state.activeCharacters.find(c => c.charLabel === row.charLabel) || {
        charLabel: row.charLabel,
        charType: row.charType,
        charCategory: row.charCategory || 'stand',
        charId: row.charId,
      })
      : null;

    // Group 1: Character Spine & Positioning (100% per-row)
    const charGroup = document.createElement('section');
    charGroup.className = 'enza-group';
    charGroup.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">角色与立绘演出</span>
        <span class="enza-dotted-rule"></span>
      </div>
    `;

    // If user clicked a different on-stage character pill/box than current row's target, offer explicit switch/insert
    const focusHintLabel = ctx.getPendingCharFocusHint?.();
    if (focusHintLabel && row.charLabel && row.charLabel !== focusHintLabel) {
      const curDisp = resolveCastDisplayName(project, row.charLabel);
      const tgtDisp = resolveCastDisplayName(project, focusHintLabel);
      const tgtCast = (project.cast || []).find(c => c.charLabel === focusHintLabel);
      const banner = document.createElement('div');
      banner.className = 'side-hint-banner';
      banner.innerHTML = `
        <span>当前第 #${flatIdx + 1} 行正在控制「${escapeHtml(curDisp)}」（每行仅操控 1 名角色）。要调整「${escapeHtml(tgtDisp)}」吗？</span>
        <div class="combo-pills" style="margin-top:5px">
          <button type="button" class="enza-btn-pink compact" data-fh="insert">在后插入「${escapeHtml(tgtDisp)}」演出行</button>
          <button type="button" class="enza-btn compact" data-fh="switch">本行改控「${escapeHtml(tgtDisp)}」</button>
        </div>
      `;
      banner.querySelector('[data-fh="insert"]').addEventListener('click', () => {
        ctx.clearPendingCharFocusHint?.();
        ctx.insertRowAfterSelected({
          charLabel: focusHintLabel,
          textFrame: 'off',
          waitType: 'time',
          waitTime: 0,
        });
      });
      banner.querySelector('[data-fh="switch"]').addEventListener('click', () => {
        ctx.clearPendingCharFocusHint?.();
        const patch = { charLabel: focusHintLabel };
        if (row.charId && tgtCast) {
          patch.charType = tgtCast.charType;
          patch.charCategory = tgtCast.charCategory || 'stand';
          patch.charId = tgtCast.charId;
        }
        ctx.patchSelectedRow(patch, `切换本行操控角色为 ${tgtDisp}`);
      });
      charGroup.appendChild(banner);
    }

    const charRow = document.createElement('div');
    charRow.className = 'asset-row';
    const charDisplayName = resolveCastDisplayName(project, row.charLabel);
    const catNameMap = { stand: '常规立绘', stand_costume: '服装立绘', stand_jersey: '运动服立绘', stand_silhouette: '剪影立绘' };
    const spineSummary = row.charId
      ? `${charDisplayName || '角色'} · ${catNameMap[row.charCategory || 'stand'] || '立绘'} (${row.charId})`
      : (row.charLabel ? `操控场上角色：${charDisplayName}` : '本行未指定角色动作（沿用上行状态）');
    charRow.innerHTML = `
      <span class="asset-row-info">${escapeHtml(spineSummary)}</span>
      <div class="asset-row-actions">
        <button type="button" class="enza-btn compact" data-c="pick">选立绘</button>
        ${row.charLabel ? `<button type="button" class="enza-btn compact danger-ink" data-c="clear" title="撤回本行角色指令（不会让已上场角色退场）">沿用上行</button>` : ''}
      </div>
    `;
    charRow.addEventListener('click', ev => {
      const c = ev.target.closest('button[data-c]')?.dataset.c;
      if (c === 'pick') ctx.openPicker('spine');
      else if (c === 'clear') {
        ctx.patchSelectedRow({
          charLabel: undefined, charType: undefined, charCategory: undefined, charId: undefined,
          charPosition: undefined, charScale: undefined, charEffect: undefined,
          charAnim1: undefined, charAnim2: undefined, charAnim3: undefined,
          charAnim4: undefined, charAnim5: undefined, charLipAnim: undefined,
          charAnim3Loop: undefined,
        }, '撤回本行角色指令');
      }
    });
    charGroup.appendChild(charRow);

    if (project.cast?.length) {
      const castPills = document.createElement('div');
      castPills.className = 'combo-pills';
      for (const m of project.cast) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'combo-pill';
        if (row.charLabel === m.charLabel) b.dataset.active = 'true';
        b.textContent = m.speaker || m.charLabel;
        b.title = `绑定本行操控「${m.speaker || m.charLabel}」`;
        b.addEventListener('click', () => {
          const switchingChar = row.charLabel && row.charLabel !== m.charLabel;
          const alreadyOnStage = state.activeCharacters.some(c => c.charLabel === m.charLabel);
          const patch = { charLabel: m.charLabel };
          if (switchingChar || !alreadyOnStage || row.charId) {
            patch.charType = switchingChar ? m.charType : (row.charType || m.charType);
            patch.charCategory = switchingChar ? (m.charCategory || 'stand') : (row.charCategory || m.charCategory || 'stand');
            patch.charId = switchingChar ? m.charId : (row.charId || m.charId);
          }
          ctx.patchSelectedRow(patch, `绑定角色 ${m.speaker || m.charLabel}`);
        });
        castPills.appendChild(b);
      }
      charGroup.appendChild(castPills);
    }

    if (row.charLabel) {
      const inheritedPos = activeChar?.charPosition || { x: 568, y: 640, order: 0 };
      const pos = row.charPosition || {};
      const posGrid = document.createElement('div');
      posGrid.className = 'field-grid cols-3';
      posGrid.innerHTML = `
        <label class="field"><span class="field-label">舞台 X</span><input type="number" step="10" data-p="x" value="${pos.x ?? ''}" placeholder="继承 ${inheritedPos.x ?? 568}"></label>
        <label class="field"><span class="field-label">舞台 Y</span><input type="number" step="10" data-p="y" value="${pos.y ?? ''}" placeholder="继承 ${inheritedPos.y ?? 640}"></label>
        <label class="field"><span class="field-label">缩放</span><input type="number" step="0.05" min="0.2" max="2.5" data-p="scale" value="${row.charScale ?? ''}" placeholder="${activeChar?.charScale ?? '1.0'}"></label>
      `;
      posGrid.addEventListener('change', ev => {
        const k = ev.target.dataset.p;
        const v = ev.target.value === '' ? undefined : Number(ev.target.value);
        if (k === 'scale') ctx.patchSelectedRow({ charScale: v }, '调整缩放');
        else {
          const baseX = row.charPosition?.x ?? inheritedPos.x ?? 568;
          const baseY = row.charPosition?.y ?? inheritedPos.y ?? 640;
          const baseOrder = row.charPosition?.order ?? inheritedPos.order ?? 0;
          if (v === undefined && (k === 'x' ? row.charPosition?.y === undefined : row.charPosition?.x === undefined)) {
            ctx.patchSelectedRow({ charPosition: undefined }, '恢复继承坐标');
          } else {
            const nextPos = { x: baseX, y: baseY, order: baseOrder };
            if (v !== undefined) nextPos[k] = Math.round(v);
            ctx.patchSelectedRow({ charPosition: nextPos }, '调整立绘坐标');
          }
        }
      });
      charGroup.appendChild(posGrid);

      const quickPos = document.createElement('div');
      quickPos.className = 'combo-pills';
      for (const pr of [
        { label: '左(284)', patch: { charPosition: { x: 284, y: 640, order: 0 } } },
        { label: '双左(348)', patch: { charPosition: { x: 348, y: 640, order: 0 } } },
        { label: '中(568)', patch: { charPosition: { x: 568, y: 640, order: 0 } } },
        { label: '双右(788)', patch: { charPosition: { x: 788, y: 640, order: 0 } } },
        { label: '右(852)', patch: { charPosition: { x: 852, y: 640, order: 0 } } },
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'combo-pill';
        b.textContent = pr.label;
        b.addEventListener('click', () => ctx.patchSelectedRow(pr.patch, pr.label));
        quickPos.appendChild(b);
      }
      charGroup.appendChild(quickPos);

      const fxWrap = document.createElement('div');
      fxWrap.className = 'field';
      fxWrap.innerHTML = `<span class="field-label">进退场效果</span><div class="combo-pills"></div>`;
      const fxPills = fxWrap.querySelector('.combo-pills');
      for (const pr of [
        { label: '淡入上场', patch: { charEffect: { type: 'from', alpha: 0, time: 300 } } },
        { label: '让角色退场', danger: true, patch: { charEffect: { type: 'to', alpha: 0, time: 300 } } },
        ...(row.charEffect ? [{ label: '撤回淡入/退场', patch: { charEffect: undefined } }] : []),
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `combo-pill${pr.danger ? ' danger-ink' : ''}`;
        b.textContent = pr.label;
        b.addEventListener('click', () => ctx.patchSelectedRow(pr.patch, pr.label));
        fxPills.appendChild(b);
      }
      charGroup.appendChild(fxWrap);

      const animGrid = document.createElement('div');
      animGrid.className = 'field-grid';
      animGrid.style.marginTop = '6px';
      const animDefs = [
        { k: 'charAnim1', label: '待机姿势', list: 'body' },
        { k: 'charAnim2', label: '面部表情', list: 'face' },
        { k: 'charAnim3', label: '单次动作', list: 'all' },
        { k: 'charLipAnim', label: '口型动作', list: 'lip' },
      ];
      for (const af of animDefs) {
        const dlId = `dl-side-${af.k}-${row.uid}`;
        const f = document.createElement('label');
        f.className = 'field';
        f.innerHTML = `<span class="field-label">${af.label}</span><input type="text" list="${dlId}" value="${escapeHtml(row[af.k] || '')}" placeholder="点击选择或输入动作"><datalist id="${dlId}"></datalist>`;
        f.querySelector('input').addEventListener('change', ev => {
          const val = ev.target.value.trim() || undefined;
          const patch = { [af.k]: val };
          if (af.k === 'charAnim3' && val && row.charAnim3Loop === undefined) patch.charAnim3Loop = false;
          ctx.patchSelectedRow(patch, `设置 ${af.label}`);
        });
        animGrid.appendChild(f);
      }
      charGroup.appendChild(animGrid);

      const comboWrap = document.createElement('div');
      comboWrap.className = 'field';
      const spineRef = row.charType && row.charId
        ? { type: row.charType, category: row.charCategory || 'stand', id: row.charId }
        : (activeChar?.charType && activeChar?.charId
          ? { type: activeChar.charType, category: activeChar.charCategory || 'stand', id: activeChar.charId }
          : null);
      if (spineRef) {
        const key = `${spineRef.type}/${spineRef.category}/${spineRef.id}`;
        const applyAnims = data => {
          if (!data?.animations) return;
          for (const af of animDefs) {
            const dl = animGrid.querySelector(`#dl-side-${af.k}-${row.uid}`);
            if (!dl) continue;
            const opts = af.list === 'body' ? [...data.animations.body, ...data.animations.other]
              : (af.list === 'face' ? [...data.animations.face, ...data.animations.eye] : data.animations[af.list] || data.animations.all);
            dl.innerHTML = [...new Set(opts)].map(n => `<option value="${escapeHtml(n)}">${escapeHtml(describeAnimName(n))}</option>`).join('');
          }
          if (data.recommendedCombos?.length) {
            comboWrap.innerHTML = `<span class="field-label">常用姿势与表情组合</span><div class="combo-pills"></div>`;
            const pills = comboWrap.querySelector('.combo-pills');
            for (const c of data.recommendedCombos.slice(0, 8)) {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'combo-pill';
              b.textContent = describeCombo(c);
              b.title = `原版动画：${c.charAnim1 || ''}${c.charAnim2 ? ` + ${c.charAnim2}` : ''}`;
              b.addEventListener('click', () => {
                ctx.patchSelectedRow({
                  charLabel: row.charLabel || activeChar?.charLabel,
                  charAnim1: c.charAnim1 || undefined,
                  charAnim2: c.charAnim2 || undefined,
                }, '套用动作组合');
              });
              pills.appendChild(b);
            }
          }
        };
        if (spineAnimCache.has(key)) applyAnims(spineAnimCache.get(key));
        else {
          api.getSpineAnims(spineRef.type, spineRef.category, spineRef.id)
            .then(d => { spineAnimCache.set(key, d); if (sideBody.isConnected) applyAnims(d); })
            .catch(() => {});
        }
        charGroup.appendChild(comboWrap);
      }
    }
    sideBody.appendChild(charGroup);

    // Group 2: Scene, BGM, SE, Independent Foreground & Midground, Curtain
    const sceneGroup = document.createElement('section');
    sceneGroup.className = 'enza-group';
    sceneGroup.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">场景 · 音乐 · 叠加层</span>
        <span class="enza-dotted-rule"></span>
      </div>
    `;
    const bgRow = document.createElement('div');
    bgRow.className = 'asset-row';
    const effBg = state.bg;
    const bgTitle = row.bg === 'off'
      ? '切黑屏'
      : (row.bg ? (ctx.resolveAssetLabel?.('bg', row.bg) || row.bg)
        : (effBg ? `沿用：${ctx.resolveAssetLabel?.('bg', effBg) || effBg}` : '未设背景'));
    bgRow.innerHTML = `
      ${effBg && row.bg !== 'off' ? `<img class="evidence-thumb" src="${bgThumbUrl(effBg)}" alt="">` : ''}
      <span class="asset-row-info" title="${escapeHtml(bgTitle)}">背景：${escapeHtml(bgTitle)}</span>
      <div class="asset-row-actions">
        <button type="button" class="enza-btn compact" data-s="bg">选背景</button>
        <button type="button" class="enza-btn compact" data-s="bg-off" title="在本行主动切为黑屏">切黑屏</button>
        ${row.bg ? `<button type="button" class="enza-btn compact danger-ink" data-s="bg-clear" title="撤回本行切景，恢复沿用上一行背景">沿用上行</button>` : ''}
      </div>
    `;
    bgRow.addEventListener('click', ev => {
      const s = ev.target.closest('button[data-s]')?.dataset.s;
      if (s === 'bg') ctx.openPicker('bg');
      else if (s === 'bg-off') ctx.patchSelectedRow({ bg: 'off' }, '背景切黑屏');
      else if (s === 'bg-clear') ctx.patchSelectedRow({ bg: undefined }, '背景沿用上行');
    });
    sceneGroup.appendChild(bgRow);

    const bgmRow = document.createElement('div');
    bgmRow.className = 'asset-row';
    const hasActiveBgmOnRow = Boolean(row.bgm && !['off', 'fade_out', 'pause', 'resume'].includes(row.bgm));
    const bgmTitle = row.bgm === 'off' || row.bgm === 'fade_out'
      ? '停止 / 淡出'
      : (row.bgm ? (project.media?.bgm?.[row.bgm]?.title || ctx.resolveAssetLabel?.('bgm', row.bgm) || row.bgm)
        : (state.bgm ? `沿用：${project.media?.bgm?.[state.bgm]?.title || ctx.resolveAssetLabel?.('bgm', state.bgm) || state.bgm}` : '静音'));
    bgmRow.innerHTML = `
      <span class="asset-row-info" title="${escapeHtml(bgmTitle)}">配乐：${escapeHtml(bgmTitle)}</span>
      <div class="asset-row-actions">
        ${hasActiveBgmOnRow ? `<button type="button" class="enza-btn compact ${row.bgmLoop === false ? 'active' : ''}" data-s="bgm-once" title="关闭循环（整轨/单次广播必选）">单次</button>` : ''}
        <button type="button" class="enza-btn compact" data-s="bgm">选配乐</button>
        <button type="button" class="enza-btn compact" data-s="bgm-fade" title="在本行让当前配乐淡出停止">淡出停止</button>
        ${row.bgm ? `<button type="button" class="enza-btn compact danger-ink" data-s="bgm-clear" title="撤回本行配乐改动，恢复沿用上一行">沿用上行</button>` : ''}
      </div>
    `;
    bgmRow.addEventListener('click', ev => {
      const s = ev.target.closest('button[data-s]')?.dataset.s;
      if (s === 'bgm') ctx.openPicker('bgm');
      else if (s === 'bgm-once') ctx.patchSelectedRow({ bgmLoop: row.bgmLoop === false ? undefined : false }, '切换配乐单次');
      else if (s === 'bgm-fade') ctx.patchSelectedRow({ bgm: 'fade_out', bgmFadeTime: 800 }, '配乐淡出停止');
      else if (s === 'bgm-clear') ctx.patchSelectedRow({ bgm: undefined, bgmLoop: undefined, bgmFadeTime: undefined }, '配乐沿用上行');
    });
    sceneGroup.appendChild(bgmRow);

    const seRow = document.createElement('div');
    seRow.className = 'asset-row';
    const seUrl = mediaAudioUrl('se', row.se);
    const seDisp = row.se ? (project.media?.se?.[row.se]?.title || ctx.resolveAssetLabel?.('se', row.se) || row.se) : '无';
    seRow.innerHTML = `
      <span class="asset-row-info" title="${escapeHtml(seDisp)}">音效：${escapeHtml(seDisp)}</span>
      <div class="asset-row-actions">
        ${seUrl ? `<button type="button" class="enza-btn compact" data-s="se-play">试听</button>` : ''}
        <button type="button" class="enza-btn compact" data-s="se">选音效</button>
        ${row.se ? `<button type="button" class="enza-btn compact danger-ink" data-s="se-clear">移除</button>` : ''}
      </div>
    `;
    seRow.addEventListener('click', ev => {
      const s = ev.target.closest('button[data-s]')?.dataset.s;
      if (s === 'se') ctx.openPicker('se');
      else if (s === 'se-play') audition.toggle(`se:${row.se}`, seUrl);
      else if (s === 'se-clear') ctx.patchSelectedRow({ se: undefined }, '移除音效');
    });
    sceneGroup.appendChild(seRow);

    // Separate, crystal-clear Foreground (above characters) & Midground (behind characters) rows
    const fgRow = document.createElement('div');
    fgRow.className = 'asset-row';
    const fgDisp = row.fg === 'off'
      ? '本行关闭'
      : (row.fg ? (ctx.resolveAssetLabel?.('fg', row.fg) || row.fg)
        : (state.fg ? `沿用：${ctx.resolveAssetLabel?.('fg', state.fg) || state.fg}` : '无'));
    fgRow.innerHTML = `
      <span class="asset-row-info" title="盖住背景与人物（回忆暗角、摄像机取景框、雨雪等）">前景层：${escapeHtml(fgDisp)}</span>
      <div class="asset-row-actions">
        <button type="button" class="enza-btn compact" data-s="fg-pick">选前景</button>
        ${state.fg || row.fg ? `<button type="button" class="enza-btn compact" data-s="fg-off" title="在本行关闭前景层">关闭</button>` : ''}
        ${row.fg !== undefined ? `<button type="button" class="enza-btn compact danger-ink" data-s="fg-clear" title="撤回本行前景设置，恢复沿用上行">沿用上行</button>` : ''}
      </div>
    `;
    fgRow.addEventListener('click', ev => {
      const s = ev.target.closest('button[data-s]')?.dataset.s;
      if (s === 'fg-pick') ctx.openPicker('fg');
      else if (s === 'fg-off') ctx.patchSelectedRow({ fg: 'off', fgEffect: undefined, fgEffectTime: undefined }, '关闭前景层');
      else if (s === 'fg-clear') ctx.patchSelectedRow({ fg: undefined, fgEffect: undefined, fgEffectTime: undefined }, '前景层沿用上行');
    });
    sceneGroup.appendChild(fgRow);

    const midFgRow = document.createElement('div');
    midFgRow.className = 'asset-row';
    const midDisp = row.middleFg === 'off'
      ? '本行关闭'
      : (row.middleFg ? (ctx.resolveAssetLabel?.('fg', row.middleFg) || row.middleFg)
        : (state.middleFg ? `沿用：${ctx.resolveAssetLabel?.('fg', state.middleFg) || state.middleFg}` : '无'));
    midFgRow.innerHTML = `
      <span class="asset-row-info" title="夹在背景与人物之间，仅影响背景、人物不变色（与前景共用 102 张叠加层库）">中景层：${escapeHtml(midDisp)}</span>
      <div class="asset-row-actions">
        <button type="button" class="enza-btn compact" data-s="mid-pick">选中景</button>
        ${state.middleFg || row.middleFg ? `<button type="button" class="enza-btn compact" data-s="mid-off" title="在本行关闭中景层">关闭</button>` : ''}
        ${row.middleFg !== undefined ? `<button type="button" class="enza-btn compact danger-ink" data-s="mid-clear" title="撤回本行中景设置，恢复沿用上行">沿用上行</button>` : ''}
      </div>
    `;
    midFgRow.addEventListener('click', ev => {
      const s = ev.target.closest('button[data-s]')?.dataset.s;
      if (s === 'mid-pick') ctx.openPicker('middleFg');
      else if (s === 'mid-off') ctx.patchSelectedRow({ middleFg: 'off', middleFgEffect: undefined, middleFgEffectTime: undefined }, '关闭中景层');
      else if (s === 'mid-clear') ctx.patchSelectedRow({ middleFg: undefined, middleFgEffect: undefined, middleFgEffectTime: undefined }, '中景层沿用上行');
    });
    sceneGroup.appendChild(midFgRow);

    const curtainPills = document.createElement('div');
    curtainPills.className = 'combo-pills';
    for (const cp of [
      { label: '黑幕渐入', patch: { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '#000000', alpha: 0 }, effectValue: { type: 'to', alpha: 1, time: 500 } } },
      { label: '黑幕渐出', patch: { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '#000000', alpha: 1 }, effectValue: { type: 'to', alpha: 0, time: 500 } } },
      { label: '白闪转场', patch: { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '#ffffff', alpha: 0.9 }, effectValue: { type: 'to', alpha: 0, time: 450 } } },
      ...(row.effectTarget ? [{ label: '撤回本行幕布', patch: { effectLabel: undefined, effectTarget: undefined, effectValue: undefined } }] : []),
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'combo-pill';
      b.textContent = cp.label;
      b.addEventListener('click', () => ctx.patchSelectedRow(cp.patch, cp.label));
      curtainPills.appendChild(b);
    }
    sceneGroup.appendChild(curtainPills);
    sideBody.appendChild(sceneGroup);

    // Group 3: Session Frame (Effective Readout), Mode-Aware Timing & Branching
    const frameGroup = document.createElement('section');
    frameGroup.className = 'enza-group';
    frameGroup.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">会话框 · 计时 · 分支</span>
        <span class="enza-dotted-rule"></span>
      </div>
    `;
    const effFrame = state.textFrame || '001';
    const effFrameLabel = effFrame === 'off' ? '隐藏' : (ctx.resolveAssetLabel?.('textFrame', effFrame) || effFrame);
    const frameRow = document.createElement('div');
    frameRow.className = 'asset-row';
    frameRow.innerHTML = `
      ${effFrame !== 'off' ? `<img class="evidence-thumb frame-preview" src="${textFrameUrl(effFrame)}" alt="">` : ''}
      <span class="asset-row-info">会话框：${escapeHtml(row.textFrame ? effFrameLabel : `沿用：${effFrameLabel}`)}</span>
      <div class="asset-row-actions">
        <button type="button" class="enza-btn compact" data-f="pick">更换样式</button>
        ${row.textFrame !== undefined ? `<button type="button" class="enza-btn compact danger-ink" data-f="clear" title="撤回本行会话框设置，恢复沿用上行">沿用上行</button>` : ''}
      </div>
    `;
    frameRow.addEventListener('click', ev => {
      const f = ev.target.closest('button[data-f]')?.dataset.f;
      if (f === 'pick') ctx.openPicker('text_frame');
      else if (f === 'clear') ctx.patchSelectedRow({ textFrame: undefined }, '会话框沿用上行');
    });
    frameGroup.appendChild(frameRow);

    const baseWait = project.settings?.viewerAutoBaseWaitMs ?? 800;
    const projectUsesSlots = flattenRows(project).some(e => typeof e.row._studio?.slotMs === 'number');
    const timingGrid = document.createElement('div');
    timingGrid.className = projectUsesSlots ? 'field-grid cols-3' : 'field-grid';
    timingGrid.innerHTML = `
      ${projectUsesSlots ? `<label class="field" title="广播剧整轨节拍槽位总时长（含 ${baseWait}ms 基础等待）"><span class="field-label">节拍槽位 ms</span><input type="number" step="50" data-t="slotMs" value="${row._studio?.slotMs ?? ''}" placeholder="槽位"></label>` : ''}
      <label class="field" title="自动播放本句结束后额外等待翻页的毫秒数"><span class="field-label">自动等待 ms</span><input type="number" step="50" data-t="autoWaitTime" value="${row.autoWaitTime ?? ''}" placeholder="默认"></label>
      <label class="field" title="空镜/过场行停顿毫秒数（胶片显示「停 xxxx ms」）"><span class="field-label">空镜停顿 ms</span><input type="number" step="100" data-t="waitTime" value="${row.waitTime ?? ''}" placeholder="无停顿"></label>
    `;
    timingGrid.addEventListener('change', ev => {
      const k = ev.target.dataset.t;
      const num = ev.target.value === '' ? undefined : Math.max(0, Math.round(Number(ev.target.value)));
      if (k === 'slotMs') {
        const studio = { ...(row._studio || {}) };
        if (num === undefined) delete studio.slotMs;
        else studio.slotMs = num;
        ctx.patchSelectedRow({
          _studio: Object.keys(studio).length ? studio : undefined,
          ...(num ? { autoWaitTime: Math.max(1, num - baseWait) } : {}),
        }, '调整槽位时长');
      } else if (k === 'autoWaitTime') ctx.patchSelectedRow({ autoWaitTime: num }, '调整自动等待');
      else if (k === 'waitTime') ctx.patchSelectedRow(num ? { waitType: 'time', waitTime: num } : { waitType: undefined, waitTime: undefined }, '调整空镜停顿');
    });
    frameGroup.appendChild(timingGrid);

    const branchGrid = document.createElement('div');
    branchGrid.className = 'field-grid';
    branchGrid.innerHTML = `
      <label class="field"><span class="field-label">跳转标记</span><input type="text" data-ex="label" value="${escapeHtml(row.label || '')}" placeholder="供选项跳到此处"></label>
      <label class="field"><span class="field-label">跳转目标</span><input type="text" data-ex="nextLabel" value="${escapeHtml(row.nextLabel || '')}" placeholder="填写目标标记名"></label>
      <label class="field full"><span class="field-label">分支选项文字</span><input type="text" data-ex="select" value="${escapeHtml(row.select || '')}" placeholder="玩家可见的选项按钮文字"></label>
      <label class="field full"><span class="field-label">导演备注（不写入游戏）</span><input type="text" data-ex="note" value="${escapeHtml(row._studio?.note || '')}"></label>
    `;
    branchGrid.addEventListener('change', ev => {
      const k = ev.target.dataset.ex;
      const val = ev.target.value.trim();
      if (k === 'note') {
        const studio = { ...(row._studio || {}) };
        if (val) studio.note = val;
        else delete studio.note;
        ctx.patchSelectedRow({ _studio: Object.keys(studio).length ? studio : undefined }, '更新备注');
      } else if (k) {
        ctx.patchSelectedRow({ [k]: val || undefined }, `设置 ${k}`);
      }
    });
    frameGroup.appendChild(branchGrid);
    sideBody.appendChild(frameGroup);

    // Group 4: Raw JSON toggle
    const rawDetails = document.createElement('details');
    const { uid, ...editable } = row;
    rawDetails.innerHTML = `
      <summary class="enza-capsule-tag" style="cursor:pointer">原始事件行 JSON</summary>
      <div class="field" style="margin-top:8px">
        <textarea rows="6" style="font-family:Consolas,monospace;font-size:11.5px">${escapeHtml(JSON.stringify(editable, null, 2))}</textarea>
        <button type="button" class="enza-btn compact" style="align-self:flex-end;margin-top:4px">应用 JSON</button>
      </div>
    `;
    rawDetails.querySelector('button').addEventListener('click', () => {
      try {
        const parsed = JSON.parse(rawDetails.querySelector('textarea').value);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('必须是 JSON 对象');
        ctx.replaceSelectedRow(parsed);
        ctx.toast('已应用原始 JSON', 'ok');
      } catch (err) {
        ctx.toast(`JSON 语法错误：${err.message}`, 'error');
      }
    });
    sideBody.appendChild(rawDetails);
  }

  function renderLogPanel() {
    const project = ctx.getProject();
    sideBody.innerHTML = '';
    if (!project) return;
    const activeAct = project.acts.find(a => a.id === ctx.getActiveActId()) || project.acts[0];
    const totalRows = project.acts.reduce((sum, a) => sum + a.rows.length, 0);
    const issueMap = buildIssueMap();
    const selectedUid = ctx.getSelectedUid();
    const multi = ctx.getMultiSelectedUids();

    const logHead = document.createElement('div');
    logHead.className = 'enza-group';
    logHead.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">全剧台词总览</span>
        <span class="enza-dotted-rule"></span>
        <span style="font-size:11px;color:var(--enza-ink-muted)">${logScope === 'all' ? `全剧 ${totalRows} 行` : `本幕 ${activeAct.rows.length} 行`}</span>
      </div>
      <div class="log-tools">
        <input class="ribbon-input" type="search" data-log-search value="${escapeHtml(logFilterText)}" placeholder="${logScope === 'all' ? '跨全部幕搜索台词、说话人、备注…' : '仅搜索当前幕台词…'}">
        <button type="button" class="enza-btn compact ${logOnlyIssues ? 'active' : ''}" data-log-issues>仅问题</button>
      </div>
      <div class="log-tools" style="justify-content:space-between">
        <div class="picker-chips">
          <button type="button" class="picker-chip" data-scope="all" aria-pressed="${String(logScope === 'all')}">全部幕 (${project.acts.length})</button>
          <button type="button" class="picker-chip" data-scope="act" aria-pressed="${String(logScope === 'act')}">仅当前幕</button>
        </div>
        <button type="button" class="enza-btn compact" data-log-batch-voice title="按文件名批量匹配导入多条语音">🎙 批量配音</button>
      </div>
    `;
    const searchInp = logHead.querySelector('[data-log-search]');
    searchInp.addEventListener('input', () => {
      logFilterText = searchInp.value;
      renderLogEntries(listEl, project, activeAct.id, issueMap, selectedUid, multi);
    });
    logHead.querySelector('[data-log-issues]').addEventListener('click', () => {
      logOnlyIssues = !logOnlyIssues;
      renderLogPanel();
    });
    logHead.querySelectorAll('[data-scope]').forEach(b => {
      b.addEventListener('click', () => {
        logScope = b.dataset.scope;
        renderLogPanel();
      });
    });
    logHead.querySelector('[data-log-batch-voice]').addEventListener('click', () => ctx.openBatchVoice?.());
    sideBody.appendChild(logHead);

    const listEl = document.createElement('div');
    listEl.className = 'log-list';
    renderLogEntries(listEl, project, activeAct.id, issueMap, selectedUid, multi);
    sideBody.appendChild(listEl);
  }

  function renderLogEntries(listEl, project, activeActId, issueMap, selectedUid, multi) {
    const allFlat = flattenRows(project);
    const flat = logScope === 'all' ? allFlat : allFlat.filter(e => e.actId === activeActId);
    const needle = logFilterText.trim().toLowerCase();
    const visible = flat.filter(entry => {
      if (logOnlyIssues && !issueMap.has(entry.uid)) return false;
      if (!needle) return true;
      return [entry.row.speaker, japanese(entry.row), chinese(entry.row), entry.row._studio?.note, entry.actName]
        .filter(Boolean).join(' ').toLowerCase().includes(needle);
    });

    listEl.innerHTML = '';
    if (!visible.length) {
      listEl.innerHTML = `<div class="empty-hint">无匹配台词行。</div>`;
      return;
    }

    let lastActId = null;
    for (const entry of visible) {
      if (logScope === 'all' && entry.actId !== lastActId) {
        lastActId = entry.actId;
        const divider = document.createElement('div');
        divider.className = 'log-act-divider';
        divider.textContent = entry.actName || '分幕';
        listEl.appendChild(divider);
      }
      const row = entry.row;
      const meta = resolveSpeakerMeta(row.speaker, project.cast || []);
      const issues = issueMap.get(entry.uid) || [];
      const el = document.createElement('div');
      el.className = 'log-entry';
      el.style.setProperty('--idol-color', meta.color);
      if (entry.uid === selectedUid) el.dataset.selected = 'true';

      const avatarHtml = meta.iconUrl
        ? `<img class="log-avatar" src="${meta.iconUrl}" alt="" loading="lazy">`
        : `<span class="log-avatar-badge" style="border-color:${meta.color}">${escapeHtml(row.speaker ? row.speaker.slice(0, 1) : '演')}</span>`;

      el.innerHTML = `
        <input type="checkbox" ${multi.has(entry.uid) ? 'checked' : ''} style="margin-top:6px;accent-color:#eb3885" aria-label="多选第 ${entry.flatIndex + 1} 行">
        ${avatarHtml}
        <div class="log-body">
          <div class="log-speaker-row">
            <span style="color:var(--enza-ink-muted);font-variant-numeric:tabular-nums">#${entry.flatIndex + 1}</span>
            ${row.speaker ? `<span class="log-speaker">${escapeHtml(row.speaker)}</span>` : ''}
            ${issues.length ? `<span class="cue-tag ${issues.some(i => i.severity === 'error') ? 'err' : 'warn'}">${issues.length} 项</span>` : ''}
          </div>
          <div class="log-ja">${escapeHtml(japanese(row) || summarizeCue(row, project))}</div>
          ${chinese(row) ? `<div class="log-cn">${escapeHtml(chinese(row))}</div>` : ''}
        </div>
      `;
      el.querySelector('input').addEventListener('click', ev => {
        ev.stopPropagation();
        ctx.toggleMultiSelect(entry.uid);
      });
      el.addEventListener('click', () => ctx.selectRowByUid(entry.uid, { scroll: true }));
      listEl.appendChild(el);
    }
  }

  return {
    render: ({ scrollToSelected = false, keepDom = false, updateRibbon = false } = {}) => {
      renderDialogueRibbon({ force: !keepDom || updateRibbon });
      renderFilmstrip({ scrollToSelected, keepDom });
      if (!keepDom || (updateRibbon && !sideBody.contains(document.activeElement))) renderSideDock();
    },
    renderActs,
    flushPendingTiming: () => { if (activeCommitTiming) activeCommitTiming(); },
    openTune: () => setSideMode('tune'),
    openLog: () => setSideMode('log'),
    closeSide: () => setSideMode(null),
    isSideOpen: () => Boolean(sideMode),
  };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
