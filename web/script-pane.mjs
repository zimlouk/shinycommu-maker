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
  wait: '平静', wait1: '待机1', wait2: '待机2', wait3: '待机3', wait4: '待机4',
  wait5: '待机5', wait6: '抬手待机', wait7: '抬手待机2',
  smile: '微笑', smile1: '微笑1', smile2: '微笑2', smile3: '微笑3', smile4: '微笑4',
  surp: '惊讶', surp1: '惊讶1', surp2: '惊讶2', surp3: '惊讶3', surp4: '惊讶4', surprise: '惊讶',
  sad: '失落', sad1: '失落1', sad2: '失落2', sad3: '失落3', sad4: '失落4',
  cry: '哭泣',
  anger: '生气', anger1: '生气1', anger2: '生气2', anger3: '生气3', angry: '生气',
  shy: '害羞', shy1: '害羞1', shy2: '害羞2', shy3: '害羞3',
  think: '思考', think1: '思考1', think2: '思考2',
  sleep: '犯困', sleep1: '犯困1', sleep2: '犯困2', sleep3: '犯困3',
  serious: '严肃', cheer: '欢呼', sigh: '叹气',
  nod: '点头', yes: '点头', yes2: '点头2', no: '摇头', no2: '摇头2',
  hello: '打招呼', touch: '互动反应', touch2: '互动反应2',
  skill1: '招牌动作', skill2: '招牌动作2', skill3: '招牌动作3', idol: '偶像手势',
  cheek_red: '脸红特效', decide: '下定决心', hero: '英雄架势', hero2: '英雄架势2',
  mask_off: '摘下口罩', mask_on: '戴上口罩', mask_take: '取口罩', off: '关闭特效',
  pain: '吃痛', play: '玩耍', shrug: '耸肩', shrug2: '耸肩2', why: '摊手疑惑', wink: '眨眼',
  blank: '随姿势默认',
  face_wait: '平静脸', face_wait2: '平静脸2', face_wait3: '平静脸3', face_normal: '平静脸',
  face_nothing: '无表情',
  face_smile: '微笑脸', face_smile1: '微笑1', face_smile2: '微笑2', face_smile3: '微笑3',
  face_joy: '喜悦', face_excite: '兴奋', face_doya: '得意', face_cheat: '恶作剧',
  face_shy: '害羞', face_shy1: '害羞1', face_shy2: '害羞2', face_shy_surp: '害羞惊讶',
  face_surp: '惊讶', face_surp2: '惊讶2', face_surprise: '惊讶', face_panic: '慌张',
  face_serious: '严肃', face_think: '思索', face_trouble: '困扰', face_awkward: '尴尬',
  face_bitter_smile: '苦笑', face_bitter_smile2: '苦笑2',
  face_jito: '半月眼', face_jito2: '半月眼2', face_bad: '坏笑',
  face_down: '低头', face_left: '看左脸', face_right: '看右脸',
  face_fear: '害怕', face_fear2: '害怕2',
  face_sad: '失落', face_sad1: '失落1', face_sad2: '失落2', face_sad3: '失落3', face_sad4: '失落4',
  face_tear: '含泪', face_tear1: '含泪1', face_tear2: '含泪2', face_cry: '哭泣', face_cry2: '哭泣2',
  face_anger: '生气', face_anger1: '生气1', face_anger2: '生气2', face_anger3: '生气3', face_anger4: '生气4',
  face_anger_strong: '大怒', face_angry: '生气',
  face_rebellion1: '倔强1', face_rebellion2: '倔强2',
  face_close: '闭眼', face_close2: '闭眼2', face_close3: '闭眼3', face_close4: '闭眼4',
  face_close5: '闭眼5', face_close6: '闭眼6', face_close7: '闭眼7', face_close8: '闭眼8',
  face_wink: '眨眼',
  eye_front: '视线正中', eye_left: '看向左侧', eye_right: '看向右侧', eye_off: '眼神失焦', eye_on: '眼神恢复',
  lip_wait: '平静', lip_wait_s: '轻声', lip_nothing: '闭口',
  lip_a: '开口', lip_a2: '大开口', lip_a_shy_surp: '害羞惊呼', lip_fa: '轻呼', lip_ha: '哈气', lip_i: '咬字',
  lip_smile: '微笑', lip_smile1: '微笑1', lip_smile1_s: '浅笑1', lip_smile2: '微笑2', lip_smile2_s: '浅笑2',
  lip_smile_s: '浅笑', lip_smile_s2: '浅笑2', lip_smile_s3: '浅笑3',
  lip_joy: '喜悦', lip_cheat: '得意', lip_bitter_smile: '苦笑', lip_bitter_smile_s: '轻苦笑',
  lip_shy: '害羞', lip_shy_s: '轻害羞', lip_shy2: '害羞2', lip_shy2_s: '轻害羞2', lip_shy_surp: '害羞惊呼',
  lip_surp: '惊讶', lip_surp_s: '轻惊讶', lip_surp2: '惊讶2', lip_surp2_s: '轻惊讶2', lip_panic: '慌张',
  lip_serious: '严肃', lip_serious_s: '轻严肃', lip_awkward: '尴尬', lip_awkward_s: '轻尴尬',
  lip_jito: '半月眼', lip_jito_s: '轻半月眼', lip_bad: '坏笑', lip_bad_s: '轻坏笑',
  lip_fear: '害怕', lip_trouble: '困扰', lip_trouble_s: '轻困扰', lip_sleep_s: '困倦',
  lip_sad: '失落', lip_sad2: '失落2', lip_sad2_s: '轻失落2', lip_sad_s: '轻失落', lip_sad_s2: '轻失落2',
  lip_tear: '含泪', lip_tear_s: '轻含泪', lip_cry: '哭泣',
  lip_anger: '生气', lip_anger1: '生气1', lip_anger1_s: '轻生气1', lip_anger2: '生气2', lip_anger2_s: '轻生气2',
  lip_anger_s: '轻生气', lip_anger_s2: '轻生气2', lip_anger_strong: '大怒', lip_anger_strong_s: '轻大怒',
  lip_anger_wide: '怒吼', lip_angry: '生气', lip_angry_s: '轻生气', lip_rebellion: '倔强',
};

const ANIM_EMOTION_ORDER = [
  'wait', 'idle', 'normal', 'smile', 'excite', 'cheer', 'shy', 'surp', 'surprise',
  'think', 'serious', 'trouble', 'sad', 'tear', 'cry', 'anger', 'angry', 'rebellion',
  'close', 'wink', 'sleep', 'sigh',
];

function animSortRank(name) {
  const clean = String(name || '').toLowerCase().replace(/^(?:face|lip|eye)_/, '');
  for (let i = 0; i < ANIM_EMOTION_ORDER.length; i += 1) {
    if (clean.startsWith(ANIM_EMOTION_ORDER[i])) return i;
  }
  return 99;
}

function sortAnimsByEmotion(list) {
  return [...new Set(list || [])].sort((a, b) =>
    animSortRank(a) - animSortRank(b) || a.localeCompare(b, 'en', { numeric: true }),
  );
}

function describeAnimName(name, opts = null) {
  if (!name) return '';
  if (name === 'face_close' && opts?.hasMultipleClose) return '闭眼1';
  if (ANIM_ZH_MAP[name]) return ANIM_ZH_MAP[name];
  const m = /^(.+?)(\d+)$/.exec(String(name));
  if (m && ANIM_ZH_MAP[m[1]]) return `${ANIM_ZH_MAP[m[1]]}${m[2]}`;
  return name;
}

function describeCombo(c) {
  if (c.displayLabel) return c.displayLabel;
  const a1 = describeAnimName(c.charAnim1);
  const a2 = c.charAnim2 && c.charAnim2 !== 'blank' ? describeAnimName(c.charAnim2) : '';
  if (a1 && a2) return `${a1} · ${a2}`;
  return a1 || a2 || `${c.charAnim1 || ''}`;
}

function buildDiverseCombos(data) {
  const anims = data?.animations || {};
  const bodyList = sortAnimsByEmotion(anims.body || []);
  const faceList = sortAnimsByEmotion(anims.face || []);
  const out = [];
  const seen = new Set();
  const push = c => {
    if (!c?.charAnim1) return;
    const normFace = (!c.charAnim2 || c.charAnim2 === 'blank' || (c.charAnim1 === 'wait' && c.charAnim2 === 'face_wait')) ? 'blank' : c.charAnim2;
    const key = `${c.charAnim1}|${normFace}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      charAnim1: c.charAnim1,
      charAnim2: c.charAnim2 || 'blank',
      displayLabel: c.displayLabel || '',
    });
  };
  const findBody = re => bodyList.find(n => re.test(n));
  const findFace = re => faceList.find(n => re.test(n));
  const waitBody = findBody(/^wait$/i) || findBody(/^wait\d*$/i) || bodyList[0];

  // Curated emotionally coherent palette verified against this Spine's real animations
  const presets = [
    { label: '自然平静', b: waitBody, f: findFace(/^face_wait$/i) || 'blank' },
    { label: '温柔微笑', b: findBody(/^smile1$/i) || findBody(/^smile\d*$/i) || waitBody, f: findFace(/^face_smile1?$/i) || 'blank', needMatch: true },
    { label: '开心大笑', b: findBody(/^smile[23]$/i) || findBody(/^smile\d*$/i), f: findFace(/^face_(?:smile[23]|joy|excite)$/i) || 'blank', needBody: true },
    { label: '脸红害羞', b: findBody(/^shy1?$/i) || waitBody, f: findFace(/^face_shy/i) || 'blank', needMatch: true },
    { label: '吃惊惊讶', b: findBody(/^surp1?$/i) || waitBody, f: findFace(/^face_surp/i) || 'blank', needMatch: true },
    { label: '认真思考', b: findBody(/^think1?$/i) || waitBody, f: findFace(/^face_(?:serious|think)$/i) || 'blank', needMatch: true },
    { label: '失落难过', b: findBody(/^sad1?$/i) || waitBody, f: findFace(/^face_sad/i) || 'blank', needMatch: true },
    { label: '含泪哭泣', b: findBody(/^(?:cry|sad2|sad1)$/i) || waitBody, f: findFace(/^face_(?:tear|cry)/i), needFace: true },
    { label: '生气恼火', b: findBody(/^anger1?$/i) || waitBody, f: findFace(/^face_anger1?$/i) || 'blank', needMatch: true },
    { label: '闭眼沉思', b: waitBody, f: findFace(/^face_close$/i), needFace: true },
  ];

  for (const p of presets) {
    if (!p.b) continue;
    if (p.needBody && !p.b) continue;
    if (p.needFace && !p.f) continue;
    if (p.needMatch && p.b === waitBody && (!p.f || p.f === 'blank')) continue;
    push({ charAnim1: p.b, charAnim2: p.f || 'blank', displayLabel: p.label });
  }
  return out;
}

const TEXT_CTRL_MODES = [
  {
    value: '',
    short: '常规 · 等点换页',
    title: '常规换页（默认 · 99% 对话）',
    tags: ['等点击', '下句清屏'],
    example: '普通日常台词：说完停下等玩家点屏幕，下一句清空重新写。',
  },
  {
    value: 'l',
    short: '同框换行 · 等点击',
    title: '同框分两段（点一下出下段）',
    tags: ['等点击', '保留并换行'],
    example: '例：先出「那个……」（停下等点击），玩家点一下后在下面换行接着出「其实我一直想说！」',
  },
  {
    value: 'r',
    short: '同框连播 · 自动换行',
    title: '同框自动换行插演出',
    tags: ['不等点击', '保留并换行'],
    example: '例：上半句说完顺手切表情/响音效，不用玩家点，自动在下一行接着写下半句。',
  },
  {
    value: 'n',
    short: '同行连播 · 不等点击',
    title: '同一行中途插演出',
    tags: ['不等点击', '紧接同一行'],
    example: '例：「制作人——」（立刻切惊讶立绘+响音效）紧接同一行后面打出「快看！」',
  },
  {
    value: 'cm',
    short: '自动过场 · 不等换页',
    title: '说完直接过场 / 弹选项',
    tags: ['不等点击', '下句清屏'],
    example: '例：台词说完不等玩家点，立刻弹出选项按钮或切入黑幕/转场。',
  },
];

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
  const btnRowSplit = document.getElementById('btn-row-split');
  const btnRowDelete = document.getElementById('btn-row-delete');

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
  let activeAnimTab = 'body'; // 'body' | 'face' | 'action' | 'lip' | 'combo'
  let lastTuneUid = null;
  let logFilterText = '';
  let logOnlyIssues = false;
  let logScope = 'all'; // 'all' | 'act'
  let lastRibbonUid = null;
  let editingActId = null;
  let ctrlGuideEl = null;
  const spineAnimCache = new Map();

  function closeCtrlGuide() {
    if (ctrlGuideEl) {
      ctrlGuideEl.remove();
      ctrlGuideEl = null;
    }
  }

  document.addEventListener('pointerdown', ev => {
    if (!ctrlGuideEl) return;
    if (ctrlGuideEl.contains(ev.target) || ev.target.closest?.('[data-r="ctrl-help"]')) return;
    closeCtrlGuide();
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && ctrlGuideEl) {
      ev.stopPropagation();
      closeCtrlGuide();
    }
  }, true);

  function toggleCtrlGuide(anchorBtn, curVal, onPick) {
    if (ctrlGuideEl) {
      closeCtrlGuide();
      return;
    }
    const pop = document.createElement('div');
    pop.className = 'ctrl-guide-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '台词衔接方式说明与示例');
    pop.innerHTML = `
      <div class="ctrl-guide-head">
        <div>
          <span class="enza-capsule-tag">台词衔接方式</span>
          <span class="ctrl-guide-sub">决定「说完等不等点击」与「下句是否保留本句」，点击可直接选用</span>
        </div>
        <button type="button" class="act-mini-btn" data-cg-close title="关闭说明">✕</button>
      </div>
      <div class="ctrl-guide-list">
        ${TEXT_CTRL_MODES.map(m => `
          <button type="button" class="ctrl-guide-item" data-cg-val="${escapeHtml(m.value)}" ${curVal === m.value ? 'data-active="true"' : ''}>
            <div class="ctrl-guide-item-top">
              <strong>${escapeHtml(m.title)}</strong>
              <span class="ctrl-guide-tags">
                ${m.tags.map(t => `<span class="cue-tag ${t === '不等点击' ? 'warn' : (t.includes('保留') || t.includes('紧接') ? 'bgm' : '')}">${escapeHtml(t)}</span>`).join('')}
              </span>
            </div>
            <div class="ctrl-guide-example">${escapeHtml(m.example)}</div>
          </button>
        `).join('')}
      </div>
    `;
    pop.querySelector('[data-cg-close]')?.addEventListener('click', closeCtrlGuide);
    pop.querySelectorAll('[data-cg-val]').forEach(btn => {
      btn.addEventListener('click', () => {
        const next = btn.dataset.cgVal;
        closeCtrlGuide();
        onPick(next);
      });
    });
    document.body.appendChild(pop);
    ctrlGuideEl = pop;

    const rect = anchorBtn.getBoundingClientRect();
    const popW = Math.min(420, window.innerWidth - 24);
    pop.style.width = `${popW}px`;
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left - 110));
    const bottom = Math.max(12, window.innerHeight - rect.top + 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.bottom = `${Math.round(bottom)}px`;
  }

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

  function computeEffectiveVisualByUid(project) {
    const map = new Map();
    let curBg = null;
    const curtains = {};
    for (const entry of flattenRows(project)) {
      const row = entry.row;
      if (row.bg !== undefined) {
        curBg = row.bg === 'off' ? null : row.bg;
      }
      if (row.effectLabel && row.effectTarget?.type === 'rect') {
        const alpha = row.effectValue?.alpha ?? row.effectTarget.alpha ?? 1;
        if (alpha <= 0) delete curtains[row.effectLabel];
        else {
          const hex = String(row.effectTarget.color || '000000').trim().replace(/^#/, '').replace(/^0x/i, '');
          curtains[row.effectLabel] = { color: `#${hex || '000000'}`, alpha };
        }
      } else if (row.effectLabel && curtains[row.effectLabel] && typeof row.effectValue?.alpha === 'number') {
        if (row.effectValue.alpha <= 0) delete curtains[row.effectLabel];
        else curtains[row.effectLabel] = { ...curtains[row.effectLabel], alpha: row.effectValue.alpha };
      }
      const activeCurtains = Object.values(curtains);
      const topCurtain = activeCurtains.length ? activeCurtains[activeCurtains.length - 1] : null;
      map.set(entry.uid, { bg: curBg, curtain: topCurtain });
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
    if (row.effectTarget?.type === 'rect') {
      const hex = String(row.effectTarget.color || '000000').replace(/^#/, '').toLowerCase();
      const isWhite = hex === 'ffffff';
      const targetAlpha = row.effectValue?.alpha ?? row.effectTarget.alpha ?? 1;
      if (isWhite) parts.push(targetAlpha <= 0 ? '白闪转场' : '白幕');
      else parts.push(targetAlpha <= 0 ? '黑幕渐出' : '黑幕渐入');
    }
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
    if (lastRibbonUid !== row.uid) closeCtrlGuide();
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
    const isPauseRow = !isSlot && (!dialogue(row) || row.waitType === 'time');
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
        <div class="ribbon-ctrl-row">
          <select class="ribbon-select" data-r="textCtrl" aria-label="本句说完后如何衔接到下一行" title="决定本句说完后是否等点击以及下一句是否清空当前文字；点右侧「?」看演出示例" style="height:24px;padding:0 5px;font-size:11.5px">
            ${TEXT_CTRL_MODES.map(m => `<option value="${escapeHtml(m.value)}">${escapeHtml(m.short)}</option>`).join('')}
          </select>
          <button type="button" class="ribbon-help-btn" data-r="ctrl-help" title="查看 5 种台词衔接方式的实际演出示例（点击即可选用）" aria-label="查看台词衔接方式说明">?</button>
        </div>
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
    ctrlSel.value = row.textCtrl === 'p' ? '' : (row.textCtrl || '');

    const spkInp = ribbonEl.querySelector('[data-r="speaker"]');
    const jaInp = ribbonEl.querySelector('[data-r="ja"]');
    const cnInp = ribbonEl.querySelector('[data-r="cn"]');
    const timeInp = ribbonEl.querySelector('[data-r="timing"]');
    const applyTimingBtn = ribbonEl.querySelector('[data-r="apply-timing"]');
    const timingRowEl = ribbonEl.querySelector('.ribbon-timing-row');
    const timingTagEl = ribbonEl.querySelector('.ribbon-timing-tag');
    const vFile = ribbonEl.querySelector('[data-r="v-file"]');
    let committedTimingText = String(timingVal ?? '');

    const getLiveTimingMeta = () => {
      const sel = ctx.getSelectedRow();
      const curRow = (sel && sel.uid === row.uid) ? sel : row;
      const liveHasText = Boolean(
        (jaInp?.value || '').trim()
        || (cnInp?.value || '').trim()
        || dialogue(curRow),
      );
      const liveIsSlot = typeof curRow._studio?.slotMs === 'number';
      const liveIsPause = !liveIsSlot && (!liveHasText || curRow.waitType === 'time');
      const label = liveIsSlot ? '槽位时长' : (liveIsPause ? '停顿时长' : 'AUTO 等待');
      const hint = liveIsSlot
        ? `整句对齐总时长（含 ${baseWait}ms 基础等待，换算为自动等待时间）`
        : (liveIsPause
          ? '空镜 / 过场停顿等待时间（对应胶片上的「停 xxxx ms」）'
          : '自动播放模式下本句播完后额外等待翻页的时间');
      const val = liveIsSlot ? curRow._studio.slotMs : (liveIsPause ? (curRow.waitTime ?? '') : (curRow.autoWaitTime ?? ''));
      return { curRow, isSlot: liveIsSlot, isPause: liveIsPause, label, hint, val };
    };

    const syncTimingDirty = () => {
      if (!applyTimingBtn) return;
      const dirty = timeInp.value.trim() !== committedTimingText;
      applyTimingBtn.disabled = !dirty;
      if (dirty) applyTimingBtn.dataset.dirty = 'true';
      else delete applyTimingBtn.dataset.dirty;
    };

    const syncTimingModeUi = () => {
      const meta = getLiveTimingMeta();
      if (timingTagEl) timingTagEl.textContent = meta.label;
      if (timingRowEl) timingRowEl.title = `${meta.hint}（仅作用于左侧时长数值；说话人与中/日台词均为输入即实时生效）`;
      if (timeInp.value.trim() === committedTimingText) {
        committedTimingText = String(meta.val ?? '');
        timeInp.value = committedTimingText;
        syncTimingDirty();
      }
    };

    const commitTiming = ({ notify = false } = {}) => {
      const meta = getLiveTimingMeta();
      const raw = timeInp.value.trim();
      const num = raw === '' ? undefined : Math.max(0, Math.round(Number(raw)));
      if (raw !== '' && !Number.isFinite(num)) {
        ctx.toast('请输入有效的非负毫秒数', 'error');
        return;
      }
      if (raw === committedTimingText) {
        if (notify) ctx.toast(`${meta.label}当前已是 ${num != null ? `${num} ms` : '默认'}`);
        return;
      }
      committedTimingText = num == null ? '' : String(num);
      timeInp.value = committedTimingText;
      syncTimingDirty();
      if (meta.isSlot) {
        const studio = { ...(meta.curRow._studio || {}) };
        if (num === undefined) delete studio.slotMs;
        else studio.slotMs = num;
        ctx.patchSelectedRow({
          _studio: Object.keys(studio).length ? studio : undefined,
          ...(num ? { autoWaitTime: Math.max(1, num - baseWait) } : {}),
        }, '调整槽位时长');
      } else if (meta.isPause) {
        ctx.patchSelectedRow(
          num != null
            ? { waitType: 'time', waitTime: num, ...(meta.curRow.autoWaitTime !== undefined ? { autoWaitTime: undefined } : {}) }
            : { waitType: undefined, waitTime: undefined },
          '调整停顿时长',
        );
      } else {
        ctx.patchSelectedRow({
          autoWaitTime: num,
          ...(meta.curRow.waitType === 'time' ? { waitType: undefined, waitTime: undefined } : {}),
        }, '调整 AUTO 等待');
      }
      if (notify) ctx.toast(`已生效：${meta.label} ${num != null ? `${num} ms` : '默认'}`, 'ok');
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
      ctx.patchSelectedRow({ textCtrl: ctrlSel.value || undefined }, '修改翻页方式');
    });

    jaInp.addEventListener('input', () => {
      const val = jaInp.value;
      ribbonEl.querySelector('[data-cnt="ja"]').textContent = `${val.length} 字`;
      const curRow = ctx.getSelectedRow() || row;
      const patch = { text: val ? val.replace(/\n/g, '\r\n') : undefined, text_ja: undefined };
      if (val.trim() && curRow.waitType === 'time') {
        patch.waitType = undefined;
        patch.waitTime = undefined;
      }
      ctx.patchSelectedRow(patch, '编辑日文台词', { keepDom: true, coalesceKey: `ja:${row.uid}` });
      syncTimingModeUi();
      syncCardPreview();
    });

    cnInp.addEventListener('input', () => {
      const val = cnInp.value;
      ribbonEl.querySelector('[data-cnt="cn"]').textContent = `${val.length} 字`;
      const cleanBtn = ribbonEl.querySelector('[data-r="clean-cn-nl"]');
      if (cleanBtn) cleanBtn.hidden = !/[\r\n]/.test(val);
      const curRow = ctx.getSelectedRow() || row;
      const patch = { text_cn: val ? val.replace(/\r\n/g, '\n') : undefined };
      if (val.trim() && curRow.waitType === 'time') {
        patch.waitType = undefined;
        patch.waitTime = undefined;
      }
      ctx.patchSelectedRow(patch, '编辑中文翻译', { keepDom: true, coalesceKey: `cn:${row.uid}` });
      syncTimingModeUi();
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
      const btn = ev.target.closest('button[data-r]');
      const act = btn?.dataset.r;
      if (act === 'apply-timing') commitTiming({ notify: true });
      else if (act === 'ctrl-help') {
        toggleCtrlGuide(btn, ctrlSel.value, nextVal => {
          ctrlSel.value = nextVal;
          ctx.patchSelectedRow({ textCtrl: nextVal || undefined }, '修改台词衔接方式');
          const picked = TEXT_CTRL_MODES.find(m => m.value === nextVal);
          if (picked) ctx.toast(`已切换：${picked.title}`, 'ok');
        });
      }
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
  let activeActDrag = null;
  let suppressActClickUntil = 0;
  let activeCardDrag = null;
  let suppressCardClickUntil = 0;
  let pendingRenderAfterDrag = false;

  function flushPendingRenderAfterDrag() {
    if (!pendingRenderAfterDrag || activeCardDrag || activeActDrag) return;
    pendingRenderAfterDrag = false;
    renderFilmstrip({ scrollToSelected: false, keepDom: true });
  }

  function cleanupCardDrag() {
    if (!activeCardDrag) return;
    const drag = activeCardDrag;
    activeCardDrag = null;
    if (drag.holdTimer) clearTimeout(drag.holdTimer);
    if (drag.autoScrollRaf) cancelAnimationFrame(drag.autoScrollRaf);
    window.removeEventListener('pointermove', drag.onMove, true);
    window.removeEventListener('pointerup', drag.onUp, true);
    window.removeEventListener('pointercancel', drag.onCancel, true);
    window.removeEventListener('keydown', drag.onKeyDown, true);
    window.removeEventListener('blur', drag.onCancel);
    drag.ghost?.remove();
    document.body.classList.remove('is-dragging-card');
    filmstripEl.classList.remove('is-reordering');
    for (const el of filmstripEl.querySelectorAll('.film-card')) {
      el.classList.remove('is-drag-source', 'is-drop-before', 'is-drop-after', 'is-hold-arming');
    }
    for (const el of actTabsEl.querySelectorAll('.act-tab-wrap')) {
      el.classList.remove('is-row-drop-target');
    }
  }

  function beginCardLongPress(ev, entry, card, summaryTitle, speakerLabel) {
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (ev.target?.closest?.('.film-idx-pill, input, button')) return;
    const project = ctx.getProject();
    if (!project) return;
    const act = project.acts.find(a => a.id === entry.actId);
    if (!act) return;
    const canMove = act.rows.length > 1 || project.acts.length > 1;
    cleanupCardDrag();

    const startX = ev.clientX;
    const startY = ev.clientY;
    const pointerType = ev.pointerType || 'mouse';
    let lastClientX = startX;
    let lastClientY = startY;
    let active = false;
    let targetRowIndex = entry.rowIndex;
    let hoverCrossActId = null;

    const drag = {
      holdTimer: null,
      autoScrollRaf: 0,
      ghost: null,
      offsetX: 0,
      offsetY: 0,
      onMove: null,
      onUp: null,
      onCancel: null,
      onKeyDown: null,
    };

    const clearIndicators = () => {
      for (const el of filmstripEl.querySelectorAll('.film-card')) {
        el.classList.remove('is-drop-before', 'is-drop-after');
      }
      for (const el of actTabsEl.querySelectorAll('.act-tab-wrap')) {
        el.classList.remove('is-row-drop-target');
      }
    };

    const computeDropTarget = (clientX, clientY) => {
      clearIndicators();
      hoverCrossActId = null;

      // Allow dropping a card directly onto another act tab to move it across acts
      for (const wrapEl of actTabsEl.querySelectorAll('.act-tab-wrap[data-act-id]')) {
        const aid = wrapEl.dataset.actId;
        if (!aid || aid === entry.actId) continue;
        const r = wrapEl.getBoundingClientRect();
        if (clientX >= r.left - 4 && clientX <= r.right + 4 && clientY >= r.top - 8 && clientY <= r.bottom + 8) {
          hoverCrossActId = aid;
          wrapEl.classList.add('is-row-drop-target');
          return entry.rowIndex;
        }
      }

      // If pointer is dragged far above the act tabs / dock (e.g. over the stage), cancel drop cleanly
      const tabsRect = actTabsEl.getBoundingClientRect();
      if (tabsRect.height > 0 && clientY < tabsRect.top - 24) {
        return entry.rowIndex;
      }

      const cards = [...filmstripEl.querySelectorAll('.film-card[data-uid]')];
      if (!cards.length) return entry.rowIndex;

      let rawSlot = cards.length;
      for (let i = 0; i < cards.length; i += 1) {
        const r = cards[i].getBoundingClientRect();
        const mid = r.left + r.width / 2;
        if (clientX < mid) {
          rawSlot = i;
          break;
        }
      }

      if (rawSlot < cards.length) {
        if (rawSlot !== entry.rowIndex && rawSlot !== entry.rowIndex + 1) {
          cards[rawSlot].classList.add('is-drop-before');
        }
      } else if (cards.length > 0 && entry.rowIndex !== cards.length - 1) {
        cards[cards.length - 1].classList.add('is-drop-after');
      }

      return rawSlot > entry.rowIndex ? rawSlot - 1 : rawSlot;
    };

    const stepAutoScroll = () => {
      if (!active || !activeCardDrag) return;
      if (!hoverCrossActId) {
        const box = filmstripEl.getBoundingClientRect();
        const edge = 68;
        if (lastClientX < box.left + edge) {
          const speed = Math.max(6, Math.round(((box.left + edge - lastClientX) / edge) * 18));
          filmstripEl.scrollLeft -= speed;
          targetRowIndex = computeDropTarget(lastClientX, lastClientY);
        } else if (lastClientX > box.right - edge) {
          const speed = Math.max(6, Math.round(((lastClientX - (box.right - edge)) / edge) * 18));
          filmstripEl.scrollLeft += speed;
          targetRowIndex = computeDropTarget(lastClientX, lastClientY);
        }
      }
      drag.autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    };

    const activateDrag = () => {
      if (active) return;
      active = true;
      if (drag.holdTimer) {
        clearTimeout(drag.holdTimer);
        drag.holdTimer = null;
      }
      card.classList.remove('is-hold-arming');
      suppressCardClickUntil = Date.now() + 450;

      // Visually highlight as selected immediately on long-press
      for (const el of filmstripEl.querySelectorAll('.film-card[data-selected="true"]')) {
        if (el !== card) delete el.dataset.selected;
      }
      card.dataset.selected = 'true';

      if (!canMove) return;

      const rect = card.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'film-card-drag-ghost';
      ghost.innerHTML = `
        <div class="film-ghost-head">
          <span class="film-ghost-idx">#${entry.flatIndex + 1}</span>
          <span class="film-ghost-speaker">${escapeHtml(speakerLabel)}</span>
        </div>
        <div class="film-ghost-text">${escapeHtml(summaryTitle)}</div>
      `;
      drag.offsetX = Math.min(Math.max(lastClientX - rect.left, 28), Math.max(28, rect.width - 28));
      drag.offsetY = Math.min(Math.max(lastClientY - rect.top, 20), Math.max(20, rect.height - 20));
      ghost.style.width = `${Math.round(rect.width)}px`;
      ghost.style.left = `${Math.round(lastClientX - drag.offsetX)}px`;
      ghost.style.top = `${Math.round(lastClientY - drag.offsetY)}px`;
      document.body.appendChild(ghost);
      drag.ghost = ghost;

      card.classList.add('is-drag-source');
      filmstripEl.classList.add('is-reordering');
      document.body.classList.add('is-dragging-card');
      targetRowIndex = computeDropTarget(lastClientX, lastClientY);
      drag.autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    };

    drag.onMove = moveEv => {
      lastClientX = moveEv.clientX;
      lastClientY = moveEv.clientY;
      if (!active) {
        const dx = moveEv.clientX - startX;
        const dy = moveEv.clientY - startY;
        const dist = Math.hypot(dx, dy);
        const horizActivate = Math.abs(dx) >= 10 && Math.abs(dx) > Math.abs(dy) * 1.25;
        const upCrossActActivate = project.acts.length > 1 && dy <= -10 && Math.abs(dy) >= Math.abs(dx) * 0.6;
        if (canMove && pointerType === 'mouse' && (horizActivate || upCrossActActivate)) {
          moveEv.preventDefault();
          activateDrag();
        } else if (dist > 10) {
          cleanupCardDrag();
          flushPendingRenderAfterDrag();
        }
        return;
      }
      moveEv.preventDefault();
      if (drag.ghost) {
        drag.ghost.style.left = `${Math.round(moveEv.clientX - drag.offsetX)}px`;
        drag.ghost.style.top = `${Math.round(moveEv.clientY - drag.offsetY)}px`;
      }
      if (canMove) {
        targetRowIndex = computeDropTarget(moveEv.clientX, moveEv.clientY);
      }
    };

    drag.onUp = () => {
      const wasActive = active;
      const finalTargetIdx = targetRowIndex;
      const crossAct = hoverCrossActId;
      cleanupCardDrag();
      if (!wasActive) {
        flushPendingRenderAfterDrag();
        return;
      }
      suppressCardClickUntil = Date.now() + 350;
      if (crossAct) {
        pendingRenderAfterDrag = false;
        ctx.moveRowTo?.(entry.uid, crossAct, null);
      } else if (canMove && finalTargetIdx !== entry.rowIndex) {
        pendingRenderAfterDrag = false;
        ctx.moveRowTo?.(entry.uid, entry.actId, finalTargetIdx);
      } else {
        pendingRenderAfterDrag = false;
        ctx.selectRowByUid(entry.uid);
      }
    };

    drag.onCancel = () => {
      const wasActive = active;
      cleanupCardDrag();
      if (wasActive) {
        pendingRenderAfterDrag = false;
        suppressCardClickUntil = Date.now() + 300;
        renderFilmstrip({ scrollToSelected: false });
      } else {
        flushPendingRenderAfterDrag();
      }
    };

    drag.onKeyDown = keyEv => {
      if (keyEv.key === 'Escape' && active) {
        keyEv.preventDefault();
        keyEv.stopPropagation();
        drag.onCancel();
      }
    };

    activeCardDrag = drag;
    if (canMove) card.classList.add('is-hold-arming');
    drag.holdTimer = setTimeout(activateDrag, 220);
    window.addEventListener('pointermove', drag.onMove, true);
    window.addEventListener('pointerup', drag.onUp, true);
    window.addEventListener('pointercancel', drag.onCancel, true);
    window.addEventListener('keydown', drag.onKeyDown, true);
    window.addEventListener('blur', drag.onCancel);
  }

  function cleanupActDrag() {
    if (!activeActDrag) return;
    const drag = activeActDrag;
    activeActDrag = null;
    if (drag.holdTimer) clearTimeout(drag.holdTimer);
    if (drag.autoScrollRaf) cancelAnimationFrame(drag.autoScrollRaf);
    window.removeEventListener('pointermove', drag.onMove, true);
    window.removeEventListener('pointerup', drag.onUp, true);
    window.removeEventListener('pointercancel', drag.onCancel, true);
    window.removeEventListener('keydown', drag.onKeyDown, true);
    window.removeEventListener('blur', drag.onCancel);
    drag.ghost?.remove();
    document.body.classList.remove('is-dragging-act');
    actTabsEl.classList.remove('is-reordering');
    for (const el of actTabsEl.querySelectorAll('.act-tab-wrap')) {
      el.classList.remove('is-drag-source', 'is-drop-before', 'is-drop-after');
    }
    drag.btnEl?.classList.remove('is-hold-arming');
  }

  function beginActLongPress(ev, act, actIndex, wrap, btn) {
    if (ev.button !== 0 || editingActId) return;
    const project = ctx.getProject();
    if (!project || project.acts.length < 1) return;
    cleanupActDrag();

    const canReorder = project.acts.length > 1;
    const startX = ev.clientX;
    const startY = ev.clientY;
    const pointerType = ev.pointerType || 'mouse';
    let lastClientX = startX;
    let active = false;
    let targetIndex = actIndex;

    const drag = {
      holdTimer: null,
      autoScrollRaf: 0,
      ghost: null,
      btnEl: btn,
      offsetX: 0,
      ghostTop: 0,
      onMove: null,
      onUp: null,
      onCancel: null,
      onKeyDown: null,
    };

    const clearDropIndicators = () => {
      for (const el of actTabsEl.querySelectorAll('.act-tab-wrap')) {
        el.classList.remove('is-drop-before', 'is-drop-after');
      }
    };

    const computeDropTarget = clientX => {
      const wraps = [...actTabsEl.querySelectorAll('.act-tab-wrap[data-act-id]')];
      clearDropIndicators();
      if (!wraps.length) return actIndex;

      let rawSlot = wraps.length;
      for (let i = 0; i < wraps.length; i += 1) {
        const r = wraps[i].getBoundingClientRect();
        const mid = r.left + r.width / 2;
        if (clientX < mid) {
          rawSlot = i;
          break;
        }
      }

      if (rawSlot < wraps.length) {
        if (rawSlot !== actIndex && rawSlot !== actIndex + 1) {
          wraps[rawSlot].classList.add('is-drop-before');
        }
      } else if (wraps.length > 0 && actIndex !== wraps.length - 1) {
        wraps[wraps.length - 1].classList.add('is-drop-after');
      }

      return rawSlot > actIndex ? rawSlot - 1 : rawSlot;
    };

    const stepAutoScroll = () => {
      if (!active || !activeActDrag) return;
      const box = actTabsEl.getBoundingClientRect();
      const edge = 36;
      if (lastClientX < box.left + edge) {
        actTabsEl.scrollLeft -= 8;
        targetIndex = computeDropTarget(lastClientX);
      } else if (lastClientX > box.right - edge) {
        actTabsEl.scrollLeft += 8;
        targetIndex = computeDropTarget(lastClientX);
      }
      drag.autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    };

    const activateDrag = () => {
      if (active) return;
      active = true;
      if (drag.holdTimer) {
        clearTimeout(drag.holdTimer);
        drag.holdTimer = null;
      }
      btn.classList.remove('is-hold-arming');
      suppressActClickUntil = Date.now() + 450;

      if (!canReorder) return;

      const btnRect = btn.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'act-tab-drag-ghost';
      ghost.innerHTML = `<span class="act-drag-grip" aria-hidden="true">⋮⋮</span><span>${escapeHtml(act.name)}</span><span class="act-drag-count">${act.rows.length}</span>`;
      drag.offsetX = Math.min(Math.max(lastClientX - btnRect.left, 18), Math.max(18, btnRect.width - 18));
      drag.ghostTop = Math.round(btnRect.top - 4);
      ghost.style.left = `${Math.round(lastClientX - drag.offsetX)}px`;
      ghost.style.top = `${drag.ghostTop}px`;
      document.body.appendChild(ghost);
      drag.ghost = ghost;

      wrap.classList.add('is-drag-source');
      actTabsEl.classList.add('is-reordering');
      document.body.classList.add('is-dragging-act');
      targetIndex = computeDropTarget(lastClientX);
      drag.autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    };

    drag.onMove = moveEv => {
      lastClientX = moveEv.clientX;
      if (!active) {
        const dx = moveEv.clientX - startX;
        const dy = moveEv.clientY - startY;
        const dist = Math.hypot(dx, dy);
        if (canReorder && pointerType === 'mouse' && Math.abs(dx) >= 8 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          moveEv.preventDefault();
          activateDrag();
        } else if (dist > 8) {
          cleanupActDrag();
          flushPendingRenderAfterDrag();
        }
        return;
      }
      moveEv.preventDefault();
      if (drag.ghost) {
        drag.ghost.style.left = `${Math.round(moveEv.clientX - drag.offsetX)}px`;
        drag.ghost.style.top = `${drag.ghostTop}px`;
      }
      if (canReorder) {
        targetIndex = computeDropTarget(moveEv.clientX);
      }
    };

    drag.onUp = () => {
      const wasActive = active;
      const finalTarget = targetIndex;
      cleanupActDrag();
      if (!wasActive) {
        flushPendingRenderAfterDrag();
        return;
      }
      suppressActClickUntil = Date.now() + 350;
      if (canReorder && finalTarget !== actIndex) {
        pendingRenderAfterDrag = false;
        ctx.reorderAct?.(act.id, finalTarget);
      } else if (act.id !== ctx.getActiveActId()) {
        pendingRenderAfterDrag = false;
        ctx.selectAct(act.id);
      } else {
        renderActs();
        flushPendingRenderAfterDrag();
      }
    };

    drag.onCancel = () => {
      const wasActive = active;
      cleanupActDrag();
      if (wasActive) {
        suppressActClickUntil = Date.now() + 300;
        renderActs();
        flushPendingRenderAfterDrag();
      } else {
        flushPendingRenderAfterDrag();
      }
    };

    drag.onKeyDown = keyEv => {
      if (keyEv.key === 'Escape' && active) {
        keyEv.preventDefault();
        keyEv.stopPropagation();
        drag.onCancel();
      }
    };

    activeActDrag = drag;
    if (canReorder) btn.classList.add('is-hold-arming');
    drag.holdTimer = setTimeout(activateDrag, 220);
    window.addEventListener('pointermove', drag.onMove, true);
    window.addEventListener('pointerup', drag.onUp, true);
    window.addEventListener('pointercancel', drag.onCancel, true);
    window.addEventListener('keydown', drag.onKeyDown, true);
    window.addEventListener('blur', drag.onCancel);
  }

  function startActRename(actId) {
    cleanupActDrag();
    editingActId = actId;
    renderActs();
  }

  function renderActs() {
    cleanupActDrag();
    const project = ctx.getProject();
    if (!project) return;
    const activeActId = ctx.getActiveActId();
    const isRhythm = ctx.getDockMode?.() === 'rhythm';
    if (editingActId && !project.acts.some(a => a.id === editingActId)) {
      editingActId = null;
    }
    actTabsEl.innerHTML = '';

    for (let actIdx = 0; actIdx < project.acts.length; actIdx += 1) {
      const act = project.acts[actIdx];
      const isSelected = act.id === activeActId;
      const wrap = document.createElement('div');
      wrap.className = 'act-tab-wrap';
      wrap.dataset.actId = act.id;
      wrap.dataset.actIndex = String(actIdx);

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
      const dragHint = project.acts.length > 1 ? ' · 长按或拖动可调整顺序' : '';
      btn.title = isRhythm
        ? `点击定位到「${act.name}」在全剧总轨的起点（双击改名${dragHint}）`
        : `点击切换到「${act.name}」（双击改名${dragHint}）`;
      btn.innerHTML = `<span>${escapeHtml(act.name)}</span><span style="opacity:.7;font-size:10.5px">${act.rows.length}</span>`;
      btn.addEventListener('pointerdown', ev => beginActLongPress(ev, act, actIdx, wrap, btn));
      btn.addEventListener('click', ev => {
        if (Date.now() < suppressActClickUntil) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        if (act.id === ctx.getActiveActId()) {
          if (ctx.getDockMode?.() === 'rhythm') ctx.scrollRhythmToAct?.(act.id);
          return;
        }
        ctx.selectAct(act.id);
      });
      btn.addEventListener('dblclick', ev => {
        if (Date.now() < suppressActClickUntil) return;
        ev.stopPropagation();
        cleanupActDrag();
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
    if (keepDom && (activeCardDrag || activeActDrag)) {
      pendingRenderAfterDrag = true;
      return;
    }
    cleanupCardDrag();
    const project = ctx.getProject();
    if (!project) return;
    renderActs();

    const activeActId = ctx.getActiveActId();
    const flat = flattenRows(project).filter(e => e.actId === activeActId);
    const issueMap = buildIssueMap();
    const visualByUid = computeEffectiveVisualByUid(project);
    const selectedUid = ctx.getSelectedUid();
    const selRowIdx = flat.findIndex(e => e.uid === selectedUid);
    if (btnRowPrevMove) btnRowPrevMove.disabled = selRowIdx <= 0;
    if (btnRowNextMove) btnRowNextMove.disabled = selRowIdx < 0 || selRowIdx >= flat.length - 1;
    if (btnRowSplit) btnRowSplit.disabled = !selectedUid;
    if (btnRowDelete) btnRowDelete.disabled = !selectedUid;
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
      const effVisual = visualByUid.get(entry.uid) || { bg: null, curtain: null };
      const effBg = effVisual.bg;
      const effCurtain = effVisual.curtain;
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

      const speakerLabel = row.speaker || (dialogue(row) ? '旁白' : '演出');
      const summaryTitle = ja || summarizeCue(row, project);

      card.innerHTML = `
        <div class="film-card-top">
          ${effBg ? `<img class="film-card-bg" src="${bgThumbUrl(effBg)}" alt="" loading="lazy" draggable="false">` : ''}
          ${effCurtain ? `<div class="film-card-curtain" style="background:${escapeHtml(effCurtain.color)};opacity:${effCurtain.alpha}"></div>` : ''}
          <div class="film-card-overlay">
            <label class="film-idx-pill" title="勾选以多选批处理">
              <input type="checkbox" ${multi.has(entry.uid) ? 'checked' : ''} aria-label="多选第 ${entry.flatIndex + 1} 行">
              <span>${entry.flatIndex + 1}</span>
            </label>
            <span class="film-speaker-badge">${escapeHtml(speakerLabel)}</span>
          </div>
        </div>
        <div class="film-card-body">
          <div>
            <div class="film-ja">${escapeHtml(summaryTitle)}</div>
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

      card.addEventListener('pointerdown', ev => beginCardLongPress(ev, entry, card, summaryTitle, speakerLabel));
      card.addEventListener('dragstart', ev => {
        if (!ev.dataTransfer?.types?.includes('Files')) ev.preventDefault();
      });

      card.addEventListener('click', ev => {
        if (Date.now() < suppressCardClickUntil) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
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
    const preserveScroll = Boolean(row && lastTuneUid === row.uid && sideMode === 'tune');
    const savedScrollTop = preserveScroll ? sideBody.scrollTop : 0;
    lastTuneUid = row?.uid || null;
    sideBody.innerHTML = '';
    if (!project || !row) {
      sideBody.innerHTML = `<div class="empty-hint">请先在底部胶片选择一行分镜。</div>`;
      return;
    }
    const flatIdx = ctx.getSelectedFlatIndex();
    const state = computeStageStateAt(project, flatIdx);
    const prevState = flatIdx > 0 ? computeStageStateAt(project, flatIdx - 1) : null;
    const inheritedChar = row.charLabel
      ? (prevState?.activeCharacters?.find(c => c.charLabel === row.charLabel) || null)
      : null;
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
      const tgtOnStage = state.activeCharacters.some(c => c.charLabel === focusHintLabel);
      banner.querySelector('[data-fh="insert"]').addEventListener('click', () => {
        ctx.clearPendingCharFocusHint?.();
        const newRow = {
          charLabel: focusHintLabel,
          textFrame: 'off',
          waitType: 'time',
          waitTime: 0,
        };
        if (!tgtOnStage && tgtCast) {
          const occupiedXs = state.activeCharacters.map(c => c.charPosition?.x ?? 568);
          const slots = occupiedXs.some(x => x <= 568) ? [788, 348, 852, 284, 568] : [348, 788, 284, 852, 568];
          const openX = occupiedXs.length
            ? (slots.find(x => occupiedXs.every(ox => Math.abs(ox - x) >= 160)) ?? 788)
            : 568;
          newRow.charType = tgtCast.charType;
          newRow.charCategory = tgtCast.charCategory || 'stand';
          newRow.charId = tgtCast.charId;
          newRow.charPosition = { x: openX, y: 640, order: 0 };
        }
        ctx.insertRowAfterSelected(newRow);
      });
      banner.querySelector('[data-fh="switch"]').addEventListener('click', () => {
        ctx.clearPendingCharFocusHint?.();
        const patch = {
          charLabel: focusHintLabel,
          charAnim1: undefined, charAnim2: undefined, charAnim3: undefined,
          charAnim4: undefined, charAnim5: undefined, charLipAnim: undefined,
          charAnim3Loop: undefined,
        };
        if (tgtOnStage) {
          if (row.charId) {
            patch.charType = undefined;
            patch.charCategory = undefined;
            patch.charId = undefined;
          }
        } else if (tgtCast) {
          patch.charType = tgtCast.charType;
          patch.charCategory = tgtCast.charCategory || 'stand';
          patch.charId = tgtCast.charId;
        } else if (row.charId) {
          patch.charType = undefined;
          patch.charCategory = undefined;
          patch.charId = undefined;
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
          if (row.charLabel === m.charLabel) {
            ctx.clearPendingCharFocusHint?.();
            return;
          }
          if (row.charLabel && row.charLabel !== m.charLabel) {
            ctx.focusCharacterEditor(m.charLabel);
            return;
          }
          const alreadyOnStage = state.activeCharacters.some(c => c.charLabel === m.charLabel);
          const patch = { charLabel: m.charLabel };
          if (!alreadyOnStage) {
            patch.charType = m.charType;
            patch.charCategory = m.charCategory || 'stand';
            patch.charId = m.charId;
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
        if (row.charPosition?.x === pr.patch.charPosition.x) b.dataset.active = 'true';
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
        { kind: 'in', label: '淡入上场', patch: { charEffect: { type: 'from', alpha: 0, time: 300 } } },
        { kind: 'out', label: '让角色退场', danger: true, patch: { charEffect: { type: 'to', alpha: 0, time: 300 } } },
        ...(row.charEffect ? [{ kind: 'clear', label: '撤回淡入/退场', patch: { charEffect: undefined } }] : []),
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `combo-pill${pr.danger ? ' danger-ink' : ''}`;
        const isOn = (pr.kind === 'in' && row.charEffect?.type === 'from' && row.charEffect?.alpha === 0)
          || (pr.kind === 'out' && row.charEffect?.type === 'to' && row.charEffect?.alpha === 0);
        if (isOn) b.dataset.active = 'true';
        b.textContent = pr.label;
        b.addEventListener('click', () => ctx.patchSelectedRow(pr.patch, pr.label));
        fxPills.appendChild(b);
      }
      charGroup.appendChild(fxWrap);

      // Creator-friendly Visual Chinese Pose & Expression Studio
      const animStudio = document.createElement('div');
      animStudio.className = 'anim-studio';
      const spineRef = row.charType && row.charId
        ? { type: row.charType, category: row.charCategory || 'stand', id: row.charId }
        : (activeChar?.charType && activeChar?.charId
          ? { type: activeChar.charType, category: activeChar.charCategory || 'stand', id: activeChar.charId }
          : null);

      const hasAnyAnimOnRow = Boolean(
        row.charAnim1 || row.charAnim2 || row.charAnim3 || row.charAnim4 || row.charAnim5 || row.charLipAnim,
      );

      const renderAnimStudioBody = data => {
        const anims = data?.animations || {};
        const bodyOpts = sortAnimsByEmotion(anims.body || []);
        const faceOpts = [
          ...(anims.all?.includes('blank') ? ['blank'] : []),
          ...sortAnimsByEmotion(anims.face || []),
        ];
        const labelOpts = { hasMultipleClose: faceOpts.includes('face_close2') };
        const eyeOpts = [...new Set(anims.eye || [])];
        const singleOpts = [...new Set([...(anims.single || []), ...(anims.other || [])])];
        const lipOpts = sortAnimsByEmotion(anims.lip || []);
        const comboOpts = buildDiverseCombos(data);
        const isStaticModel = !bodyOpts.length && !faceOpts.length && !lipOpts.length && !eyeOpts.length;

        if (isStaticModel) {
          animStudio.innerHTML = `<div class="anim-static-note">该立绘为静态 / 剪影模型，无独立姿势与表情动作。</div>`;
          return;
        }

        // Status chips: at-a-glance summary of row-set vs inherited pose/face/eye/action/lip
        const statusItems = [
          { k: 'charAnim1', short: '姿势', val: row.charAnim1, inh: inheritedChar?.charAnim1, fallback: '默认' },
          { k: 'charAnim2', short: '表情', val: row.charAnim2, inh: inheritedChar?.charAnim2, fallback: '随姿势' },
          ...(row.charAnim3 ? [{ k: 'charAnim3', short: '动作', val: row.charAnim3, inh: null }] : []),
          ...(row.charAnim4 || inheritedChar?.charAnim4 ? [{ k: 'charAnim4', short: '视线', val: row.charAnim4, inh: inheritedChar?.charAnim4 }] : []),
          ...(row.charLipAnim ? [{ k: 'charLipAnim', short: '口型', val: row.charLipAnim, inh: null }] : []),
        ];

        const tabDefs = [
          { id: 'body', label: '姿势', count: bodyOpts.length, hasVal: Boolean(row.charAnim1) },
          { id: 'face', label: '表情', count: faceOpts.length, hasVal: Boolean(row.charAnim2) },
          { id: 'action', label: '动作·视线', count: singleOpts.length + eyeOpts.length, hasVal: Boolean(row.charAnim3 || row.charAnim4) },
          { id: 'lip', label: '口型', count: lipOpts.length, hasVal: Boolean(row.charLipAnim) },
          { id: 'combo', label: '精选组合', count: comboOpts.length, hasVal: false },
        ].filter(t => t.count > 0 || t.hasVal);

        if (!tabDefs.some(t => t.id === activeAnimTab)) {
          activeAnimTab = tabDefs[0]?.id || 'body';
        }

        animStudio.innerHTML = `
          <div class="anim-studio-head">
            <span class="field-label">姿势与表情（点击即刻在舞台预览）</span>
            ${hasAnyAnimOnRow ? `<button type="button" class="anim-reset-btn" data-anim-reset title="清空本行所有动作设置，恢复沿用前文">清空动作</button>` : ''}
          </div>
          <div class="anim-status-strip">
            ${statusItems.map(st => {
              if (st.val) {
                return `<button type="button" class="anim-status-chip" data-unset-anim="${st.k}" title="本行已指定：${escapeHtml(st.val)}（点击撤回）"><span>${st.short}：${escapeHtml(describeAnimName(st.val))}</span><span class="anim-chip-x">×</span></button>`;
              }
              if (st.inh) {
                return `<span class="anim-status-chip inherited" title="沿用前文动作：${escapeHtml(st.inh)}">${st.short}：沿用·${escapeHtml(describeAnimName(st.inh))}</span>`;
              }
              return `<span class="anim-status-chip muted">${st.short}：${st.fallback || '无'}</span>`;
            }).join('')}
          </div>
          <div class="anim-tabs" role="tablist" aria-label="动作维度切换">
            ${tabDefs.map(t => `
              <button type="button" class="anim-tab" role="tab" data-anim-tab="${t.id}" aria-selected="${String(activeAnimTab === t.id)}">
                <span>${t.label}</span>${t.hasVal ? '<span class="anim-tab-dot"></span>' : ''}
              </button>
            `).join('')}
          </div>
          <div class="anim-tab-panel" data-anim-panel></div>
          <details class="anim-advanced">
            <summary>高级：手动输入原始动作名</summary>
            <div class="field-grid" style="margin-top:6px">
              <label class="field"><span class="field-label">姿势 (charAnim1)</span><input type="text" data-raw-anim="charAnim1" value="${escapeHtml(row.charAnim1 || '')}" placeholder="如 smile2"></label>
              <label class="field"><span class="field-label">表情 (charAnim2)</span><input type="text" data-raw-anim="charAnim2" value="${escapeHtml(row.charAnim2 || '')}" placeholder="如 face_smile1"></label>
              <label class="field"><span class="field-label">单次 (charAnim3)</span><input type="text" data-raw-anim="charAnim3" value="${escapeHtml(row.charAnim3 || '')}" placeholder="如 yes"></label>
              <label class="field"><span class="field-label">视线 (charAnim4)</span><input type="text" data-raw-anim="charAnim4" value="${escapeHtml(row.charAnim4 || '')}" placeholder="如 eye_left"></label>
              <label class="field full"><span class="field-label">口型 (charLipAnim)</span><input type="text" data-raw-anim="charLipAnim" value="${escapeHtml(row.charLipAnim || '')}" placeholder="如 lip_smile"></label>
            </div>
          </details>
        `;

        animStudio.querySelector('[data-anim-reset]')?.addEventListener('click', () => {
          ctx.patchSelectedRow({
            charAnim1: undefined, charAnim2: undefined, charAnim3: undefined,
            charAnim4: undefined, charAnim5: undefined, charLipAnim: undefined,
            charAnim3Loop: undefined,
          }, '清空本行角色动作');
        });

        animStudio.querySelectorAll('[data-unset-anim]').forEach(btn => {
          btn.addEventListener('click', () => {
            const k = btn.dataset.unsetAnim;
            const patch = { [k]: undefined };
            if (k === 'charAnim3') patch.charAnim3Loop = undefined;
            ctx.patchSelectedRow(patch, `撤回本行 ${k}`);
          });
        });

        animStudio.querySelectorAll('[data-raw-anim]').forEach(inp => {
          inp.addEventListener('change', () => {
            const k = inp.dataset.rawAnim;
            const val = inp.value.trim() || undefined;
            const patch = { [k]: val };
            if (k === 'charAnim3' && val && row.charAnim3Loop === undefined) patch.charAnim3Loop = false;
            ctx.patchSelectedRow(patch, `手动设置 ${k}`);
          });
        });

        const panelEl = animStudio.querySelector('[data-anim-panel]');
        const makePill = (animName, fieldKey, { isOneShot = false } = {}) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'combo-pill anim-pill';
          const isCurrent = row[fieldKey] === animName;
          const isInherited = !row[fieldKey] && inheritedChar?.[fieldKey] === animName;
          if (isCurrent) b.dataset.active = 'true';
          else if (isInherited) b.dataset.inherited = 'true';
          b.setAttribute('aria-pressed', String(isCurrent));
          b.textContent = describeAnimName(animName, labelOpts);
          b.title = `原名：${animName}${isCurrent ? '（当前已选，再点取消）' : (isInherited ? '（当前沿用前文，点击在本行固定）' : '（点击立即在舞台预览）')}`;
          b.addEventListener('click', () => {
            const nextVal = isCurrent ? undefined : animName;
            const patch = { [fieldKey]: nextVal };
            if (isOneShot) patch.charAnim3Loop = nextVal ? false : undefined;
            ctx.patchSelectedRow(patch, nextVal ? `设置 ${describeAnimName(nextVal)}` : `取消 ${describeAnimName(animName)}`);
          });
          return b;
        };

        const renderActiveTab = () => {
          panelEl.innerHTML = '';
          if (activeAnimTab === 'body') {
            const wrap = document.createElement('div');
            wrap.className = 'combo-pills';
            for (const n of bodyOpts) wrap.appendChild(makePill(n, 'charAnim1'));
            panelEl.appendChild(wrap);
          } else if (activeAnimTab === 'face') {
            const wrap = document.createElement('div');
            wrap.className = 'combo-pills';
            for (const n of faceOpts) wrap.appendChild(makePill(n, 'charAnim2'));
            panelEl.appendChild(wrap);
          } else if (activeAnimTab === 'action') {
            if (eyeOpts.length) {
              const eyeSub = document.createElement('div');
              eyeSub.className = 'anim-subblock';
              eyeSub.innerHTML = `<span class="anim-sub-label">视线方向（不覆盖面部表情）</span><div class="combo-pills"></div>`;
              const pills = eyeSub.querySelector('.combo-pills');
              for (const n of eyeOpts) pills.appendChild(makePill(n, 'charAnim4'));
              panelEl.appendChild(eyeSub);
            }
            if (singleOpts.length) {
              const sSub = document.createElement('div');
              sSub.className = 'anim-subblock';
              sSub.innerHTML = `<span class="anim-sub-label">单次肢体动作（播完自动停止）</span><div class="combo-pills"></div>`;
              const pills = sSub.querySelector('.combo-pills');
              for (const n of singleOpts) pills.appendChild(makePill(n, 'charAnim3', { isOneShot: true }));
              panelEl.appendChild(sSub);
            }
          } else if (activeAnimTab === 'lip') {
            const tip = document.createElement('div');
            tip.className = 'anim-sub-label';
            tip.textContent = '仅播配音 / 对白时驱动嘴型（静默行可留空）';
            const wrap = document.createElement('div');
            wrap.className = 'combo-pills';
            for (const n of lipOpts) wrap.appendChild(makePill(n, 'charLipAnim'));
            panelEl.append(tip, wrap);
          } else if (activeAnimTab === 'combo') {
            const wrap = document.createElement('div');
            wrap.className = 'combo-pills';
            for (const c of comboOpts) {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'combo-pill anim-pill';
              const isMatch = row.charAnim1 === c.charAnim1 && (row.charAnim2 || 'blank') === (c.charAnim2 || 'blank');
              if (isMatch) b.dataset.active = 'true';
              b.textContent = describeCombo(c);
              b.title = `原名：${c.charAnim1}${c.charAnim2 && c.charAnim2 !== 'blank' ? ` + ${c.charAnim2}` : ''}`;
              b.addEventListener('click', () => {
                ctx.patchSelectedRow({
                  charLabel: row.charLabel || activeChar?.charLabel,
                  charAnim1: c.charAnim1,
                  charAnim2: c.charAnim2 === 'blank' ? 'blank' : (c.charAnim2 || undefined),
                }, `套用组合 ${describeCombo(c)}`);
              });
              wrap.appendChild(b);
            }
            panelEl.appendChild(wrap);
          }
        };

        animStudio.querySelectorAll('[data-anim-tab]').forEach(tabBtn => {
          tabBtn.addEventListener('click', () => {
            activeAnimTab = tabBtn.dataset.animTab;
            animStudio.querySelectorAll('[data-anim-tab]').forEach(t => t.setAttribute('aria-selected', String(t === tabBtn)));
            renderActiveTab();
          });
        });

        renderActiveTab();
      };

      if (spineRef) {
        charGroup.appendChild(animStudio);
        const key = `${spineRef.type}/${spineRef.category}/${spineRef.id}`;
        if (spineAnimCache.has(key)) {
          renderAnimStudioBody(spineAnimCache.get(key));
        } else {
          animStudio.innerHTML = `<div class="anim-static-note">正在读取角色动作清单…</div>`;
          api.getSpineAnims(spineRef.type, spineRef.category, spineRef.id)
            .then(d => {
              spineAnimCache.set(key, d);
              if (animStudio.isConnected) renderAnimStudioBody(d);
            })
            .catch(() => {
              if (animStudio.isConnected) {
                animStudio.innerHTML = `<div class="anim-static-note">未能读取此立绘动作表。</div>`;
              }
            });
        }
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
        <button type="button" class="enza-btn compact ${row.bg === 'off' ? 'active' : ''}" data-s="bg-off" aria-pressed="${String(row.bg === 'off')}" title="在本行主动切为黑屏">切黑屏</button>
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

    const curRectHex = row.effectTarget?.type === 'rect'
      ? String(row.effectTarget.color || '000000').replace(/^#/, '').toLowerCase()
      : '';
    const curRectEndAlpha = row.effectTarget?.type === 'rect' ? (row.effectValue?.alpha ?? row.effectTarget.alpha ?? 1) : null;
    const activeCurtainKind = row.effectTarget?.type === 'rect'
      ? (curRectHex === 'ffffff' ? 'white-flash' : (curRectEndAlpha <= 0 ? 'black-out' : 'black-in'))
      : '';

    const curtainPills = document.createElement('div');
    curtainPills.className = 'combo-pills';
    for (const cp of [
      { kind: 'black-in', label: '黑幕渐入', patch: { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '000000', alpha: 0 }, effectValue: { type: 'to', alpha: 1, time: 500 }, waitType: 'effect' } },
      { kind: 'black-out', label: '黑幕渐出', patch: { effectLabel: 'curtain', effectTarget: { type: 'rect', color: '000000', alpha: 1 }, effectValue: { type: 'to', alpha: 0, time: 500 }, waitType: 'effect' } },
      { kind: 'white-flash', label: '白闪转场', patch: { effectLabel: 'flash', effectTarget: { type: 'rect', color: 'ffffff', alpha: 0.95 }, effectValue: { type: 'to', alpha: 0, time: 450 }, waitType: 'effect' } },
      ...(row.effectTarget ? [{ kind: 'clear', label: '撤回本行幕布', patch: { effectLabel: undefined, effectTarget: undefined, effectValue: undefined, ...(row.waitType === 'effect' ? { waitType: undefined } : {}) } }] : []),
    ]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'combo-pill';
      const isActiveCurtain = Boolean(cp.kind && cp.kind === activeCurtainKind);
      if (isActiveCurtain) b.dataset.active = 'true';
      if (cp.kind !== 'clear') b.setAttribute('aria-pressed', String(isActiveCurtain));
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

    const noteField = document.createElement('label');
    noteField.className = 'field';
    noteField.innerHTML = `<span class="field-label">导演备注（仅自己看，不写入游戏）</span><textarea rows="2" data-ex="note" placeholder="记录演出想法、待办或修改说明" style="resize:vertical;min-height:46px;line-height:1.38">${escapeHtml(row._studio?.note || '')}</textarea>`;
    noteField.querySelector('textarea').addEventListener('input', ev => {
      const val = ev.target.value.trim();
      const curRow = ctx.getSelectedRow() || row;
      const studio = { ...(curRow._studio || {}) };
      if (val) studio.note = val;
      else delete studio.note;
      ctx.patchSelectedRow({ _studio: Object.keys(studio).length ? studio : undefined }, '更新备注', { keepDom: true, coalesceKey: `note:${row.uid}` });
    });
    frameGroup.appendChild(noteField);

    // Collapsible Branching & Jump Helper (auto-expanded when row uses select/label/nextLabel)
    const allFlatForLabels = flattenRows(project);
    const labelTargets = allFlatForLabels.filter(e => e.row.label);
    const hasBranchData = Boolean(row.select || row.label || row.nextLabel);
    const nextDlId = `dl-next-label-${row.uid}`;

    const branchDetails = document.createElement('details');
    branchDetails.className = 'enza-branch-details';
    if (hasBranchData) branchDetails.open = true;
    branchDetails.innerHTML = `
      <summary class="branch-summary">
        <span>选项分支与剧情跳转（可选）</span>
        <span data-branch-status>${hasBranchData ? `<span class="cue-tag bgm">已配置</span>` : `<span style="font-size:10.5px;color:var(--enza-ink-muted)">线性剧情无需填写</span>`}</span>
      </summary>
      <div class="branch-body">
        <div class="branch-help-note">
          用法：① 给跳转目的地的行起一个「锚点名」（如 <code>route_a</code>）；② 在选项行填「选项按钮文字」并把「完成后跳到」选为 <code>route_a</code>。普通顺序剧情全部留空即可。
        </div>
        <div class="field-grid">
          <label class="field full">
            <span class="field-label">选项按钮文字（留空 = 普通行）</span>
            <input type="text" data-ex="select" value="${escapeHtml(row.select || '')}" placeholder="例如：去天台看看（留空为普通行）">
          </label>
          <label class="field full">
            <span class="field-label">
              <span>本行完成后跳到（留空 = 播下一行）</span>
              <span data-next-status></span>
            </span>
            <input type="text" list="${nextDlId}" data-ex="nextLabel" value="${escapeHtml(row.nextLabel || '')}" placeholder="${labelTargets.length ? '下拉选已有锚点，或输目标锚点名' : '填写目标锚点名（如 route_a）'}">
            <datalist id="${nextDlId}">
              ${labelTargets.map(t => `<option value="${escapeHtml(t.row.label)}">第 ${t.flatIndex + 1} 行 · ${escapeHtml((t.row.speaker || '') + ' ' + japanese(t.row).slice(0, 16))}</option>`).join('')}
            </datalist>
          </label>
          <label class="field full">
            <span class="field-label">给本行设锚点名（供别处跳过来）</span>
            <input type="text" data-ex="label" value="${escapeHtml(row.label || '')}" placeholder="例如：route_a（无需跳转则留空）">
          </label>
        </div>
      </div>
    `;
    const nextStatusEl = branchDetails.querySelector('[data-next-status]');
    const branchStatusEl = branchDetails.querySelector('[data-branch-status]');
    const syncBranchIndicators = () => {
      const curProj = ctx.getProject();
      const curRow = ctx.getSelectedRow() || row;
      const allTargets = curProj ? flattenRows(curProj).filter(e => e.row.label) : labelTargets;
      const nlVal = (branchDetails.querySelector('[data-ex="nextLabel"]')?.value || '').trim();
      const hit = nlVal ? allTargets.find(e => e.row.label === nlVal) : null;
      if (hit) {
        nextStatusEl.innerHTML = `<button type="button" class="inline-fix-pill branch-jump-pill" data-jump-uid="${escapeHtml(hit.uid)}" title="跳转到目标行 #${hit.flatIndex + 1}">↗ 定位 #${hit.flatIndex + 1}</button>`;
        nextStatusEl.querySelector('[data-jump-uid]')?.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          ctx.selectRowByUid(hit.uid, { scroll: true });
        });
      } else if (nlVal) {
        nextStatusEl.innerHTML = `<span class="cue-tag warn" title="全剧暂无同名锚点，请给目标行填写「给本行设锚点名」">⚠ 未找到锚点</span>`;
      } else {
        nextStatusEl.innerHTML = '';
      }
      const anySet = Boolean(
        (branchDetails.querySelector('[data-ex="select"]')?.value || '').trim()
        || nlVal
        || (branchDetails.querySelector('[data-ex="label"]')?.value || '').trim()
        || curRow.select || curRow.nextLabel || curRow.label,
      );
      branchStatusEl.innerHTML = anySet
        ? `<span class="cue-tag bgm">已配置</span>`
        : `<span style="font-size:10.5px;color:var(--enza-ink-muted)">线性剧情无需填写</span>`;
    };
    syncBranchIndicators();

    // Commit live on input with keepDom: true so moving directly from select -> nextLabel NEVER destroys DOM or drops focus/text!
    branchDetails.addEventListener('input', ev => {
      const k = ev.target.dataset.ex;
      if (!k) return;
      const val = ev.target.value.trim();
      const labelMap = { select: '选项按钮文字', nextLabel: '跳转目标', label: '本行锚点名' };
      ctx.patchSelectedRow({ [k]: val || undefined }, `设置${labelMap[k] || k}`, { keepDom: true, coalesceKey: `branch:${k}:${row.uid}` });
      syncBranchIndicators();
    });
    frameGroup.appendChild(branchDetails);
    sideBody.appendChild(frameGroup);

    // Group 4: Raw JSON toggle
    const rawDetails = document.createElement('details');
    const { uid, ...editable } = row;
    rawDetails.innerHTML = `
      <summary class="enza-capsule-tag" style="cursor:pointer">原始事件行 JSON</summary>
      <div class="field" style="margin-top:8px">
        <textarea data-raw-json="true" rows="6" style="font-family:Consolas,monospace;font-size:11.5px">${escapeHtml(JSON.stringify(editable, null, 2))}</textarea>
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
    if (preserveScroll && savedScrollTop > 0) {
      sideBody.scrollTop = savedScrollTop;
    }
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

  function syncRawJsonPreview() {
    const rawTa = sideBody.querySelector('textarea[data-raw-json="true"]');
    if (!rawTa || document.activeElement === rawTa) return;
    const row = ctx.getSelectedRow();
    if (!row) return;
    const { uid, ...editable } = row;
    rawTa.value = JSON.stringify(editable, null, 2);
  }

  return {
    render: ({ scrollToSelected = false, keepDom = false, updateRibbon = false } = {}) => {
      renderDialogueRibbon({ force: !keepDom || updateRibbon });
      renderFilmstrip({ scrollToSelected, keepDom });
      const rowChanged = lastTuneUid !== ctx.getSelectedUid();
      if (!keepDom || rowChanged || (updateRibbon && !sideBody.contains(document.activeElement))) renderSideDock();
      else syncRawJsonPreview();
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
