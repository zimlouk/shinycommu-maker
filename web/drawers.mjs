import { batchVoiceMatches } from '/core/schema.mjs';
import { computeStageStateAt, flattenRows } from '/core/scenario-model.mjs';
import { IDOL_COLORS, api, audition, bgThumbUrl, fgThumbUrl, formatMs, mediaAudioUrl, popupIconUrl } from '/web/api.mjs';

const SNAPSHOT_REASON_LABELS = {
  auto: '自动保存',
  save: '手动保存',
  manual: '手动快照',
  'manual-checkpoint': '手动快照',
  'before-publish': '发布前自动留档',
  'before-restore': '恢复前自动留档',
  import: '导入初始版本',
  create: '新建初始版本',
};

const SNAPSHOT_AUTHOR_LABELS = {
  ui: '网页工作台',
  mcp: 'AI 助手 (MCP)',
  cli: '命令行工具',
  api: '外部接口',
};

const LINT_CODE_LABELS = {
  EMPTY_PROJECT: '空工程',
  DUPLICATE_LABEL: '锚点重名',
  MISSING_NEXT_LABEL: '跳转锚点缺失',
  SELECT_WITHOUT_TARGET: '选项未设跳转',
  MISSING_MEDIA: '缺少自制媒体',
  MISSING_ASSET: '缺少游戏素材',
  MISSING_SPINE: '缺少立绘资源',
  AUTO_WAIT_OUT_OF_SYNC: '自动计时未同步',
  SLOT_TIMING_DRIFT: '整轨节拍偏移',
  TRAILING_PERIOD: '日文句尾句号',
  TEXT_CN_MULTILINE: '中文含手动换行',
  EXIT_BG_SPLIT_RESIDUAL: '退场换景残影风险',
  RELAY_ANIM_IN_ANIM1: '中继动作循环风险',
  SINGLE_ANIM_LOOP_ON: '单次动作未关循环',
  POST_SINGLE_ANIM_LIP_RISK: '单次动作后口型风险',
};

function pickOpenStagePosition(project, flatIndex, targetCharLabel, existingRowPos) {
  if (existingRowPos && typeof existingRowPos.x === 'number') return existingRowPos;
  const st = project ? computeStageStateAt(project, flatIndex) : null;
  const others = (st?.activeCharacters || []).filter(c => c.charLabel !== targetCharLabel);
  if (!others.length) return { x: 568, y: 640, order: 0 };
  const occupiedXs = others.map(c => c.charPosition?.x ?? 568);
  const candidates = occupiedXs.some(x => x <= 568) ? [788, 348, 852, 284, 568] : [348, 788, 284, 852, 568];
  const openX = candidates.find(x => occupiedXs.every(ox => Math.abs(ox - x) >= 160)) ?? 788;
  return { x: openX, y: 640, order: 0 };
}

export function createDrawers(ctx) {
  const backdrop = document.getElementById('drawer-backdrop');
  const drawer = document.getElementById('drawer');
  const drawerTag = document.getElementById('drawer-tag');
  const drawerTitle = document.getElementById('drawer-title');
  const drawerSub = document.getElementById('drawer-subtitle');
  const drawerBody = document.getElementById('drawer-body');
  const btnDrawerClose = document.getElementById('btn-drawer-close');

  const dialog = document.getElementById('studio-dialog');
  const dialogTitle = document.getElementById('dialog-title');
  const dialogBody = document.getElementById('dialog-body');
  const btnDialogClose = document.getElementById('btn-dialog-close');

  const confirmDialogEl = document.getElementById('confirm-dialog');
  const confirmTagEl = document.getElementById('confirm-tag');
  const confirmTitleEl = document.getElementById('confirm-title');
  const confirmMsgEl = document.getElementById('confirm-message');
  const confirmDetailEl = document.getElementById('confirm-detail');
  const btnConfirmClose = document.getElementById('btn-confirm-close');
  const btnConfirmCancel = document.getElementById('btn-confirm-cancel');
  const btnConfirmOk = document.getElementById('btn-confirm-ok');

  let lastTriggerEl = null;
  let activeObserver = null;
  let pendingConfirmResolve = null;

  function settleConfirm(answer) {
    if (confirmDialogEl?.open) confirmDialogEl.close();
    const resolve = pendingConfirmResolve;
    pendingConfirmResolve = null;
    if (resolve) resolve(Boolean(answer));
  }

  function openConfirmDialog({
    tag = '操作确认',
    title = '确认操作',
    message = '',
    detail = '',
    confirmText = '确定',
    cancelText = '取消',
    danger = false,
  } = {}) {
    if (!confirmDialogEl) return Promise.resolve(true);
    if (pendingConfirmResolve) settleConfirm(false);
    confirmTagEl.textContent = tag;
    confirmTitleEl.textContent = title;
    confirmMsgEl.textContent = message;
    if (detail) {
      confirmDetailEl.textContent = detail;
      confirmDetailEl.hidden = false;
    } else {
      confirmDetailEl.textContent = '';
      confirmDetailEl.hidden = true;
    }
    btnConfirmOk.textContent = confirmText;
    btnConfirmCancel.textContent = cancelText;
    btnConfirmOk.className = danger ? 'enza-btn-pink confirm-danger' : 'enza-btn-pink';
    return new Promise(resolve => {
      pendingConfirmResolve = resolve;
      if (!confirmDialogEl.open) confirmDialogEl.showModal();
      btnConfirmOk.focus();
    });
  }

  btnConfirmClose?.addEventListener('click', () => settleConfirm(false));
  btnConfirmCancel?.addEventListener('click', () => settleConfirm(false));
  btnConfirmOk?.addEventListener('click', () => settleConfirm(true));
  confirmDialogEl?.addEventListener('cancel', ev => {
    ev.preventDefault();
    settleConfirm(false);
  });
  confirmDialogEl?.addEventListener('click', ev => {
    if (ev.target === confirmDialogEl) settleConfirm(false);
  });

  function disconnectObserver() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }
  }

  function openDrawer(tag, title, subtitle, { preserveTrigger = false, softBackdrop = false } = {}) {
    disconnectObserver();
    if (!preserveTrigger && drawer.hidden) {
      lastTriggerEl = document.activeElement;
    }
    if (drawerTag) drawerTag.textContent = tag || '283 素材库';
    drawerTitle.textContent = title;
    drawerSub.textContent = subtitle || '';
    drawerBody.innerHTML = '';
    drawerBody.scrollTop = 0;
    if (softBackdrop) backdrop.dataset.soft = 'true';
    else delete backdrop.dataset.soft;
    backdrop.hidden = false;
    drawer.hidden = false;
    btnDrawerClose.focus();
  }

  function closeDrawer() {
    if (drawer.hidden) return;
    disconnectObserver();
    drawer.hidden = true;
    backdrop.hidden = true;
    delete backdrop.dataset.soft;
    audition.stop();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function' && lastTriggerEl.isConnected) {
      lastTriggerEl.focus();
    }
  }

  function openDialog(title) {
    if (!dialog.open) lastTriggerEl = document.activeElement;
    dialogTitle.textContent = title;
    dialogBody.innerHTML = '';
    if (!dialog.open) dialog.showModal();
  }

  function closeDialog() {
    if (dialog.open) dialog.close();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function' && lastTriggerEl.isConnected) {
      lastTriggerEl.focus();
    }
  }

  btnDrawerClose.addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);
  btnDialogClose.addEventListener('click', closeDialog);

  function renderDrawerError(container, err, retryFn) {
    const isOffline = /fetch|network|refused/i.test(String(err?.message || ''));
    container.innerHTML = `
      <div class="drawer-error-box">
        <strong>${isOffline ? '无法连接本地 ShinyCommu Maker 后端 (127.0.0.1:18897)' : '素材库加载失败'}</strong>
        <span>${isOffline ? '本地服务可能已关闭或重启，请确认已运行 start-commu-maker.bat 后重试。' : escapeHtml(err?.message || '未知错误')}</span>
        <div><button type="button" class="enza-btn compact" data-retry>重试加载</button></div>
      </div>
    `;
    container.querySelector('[data-retry]')?.addEventListener('click', () => retryFn());
  }

  function attachInfiniteScroll(sentinelEl, canLoadMore, loadMoreFn) {
    disconnectObserver();
    if (typeof IntersectionObserver !== 'undefined') {
      activeObserver = new IntersectionObserver(entries => {
        if (entries.some(e => e.isIntersecting) && canLoadMore()) {
          loadMoreFn();
        }
      }, { root: drawerBody, rootMargin: '260px 0px' });
      activeObserver.observe(sentinelEl);
    }
  }

  // ── 1. Visual BG Picker (Chinese Categories + Custom Upload + Variant Hover Preview + Infinite Scroll) ──
  async function openBgPicker() {
    openDrawer('背景素材', '选择场景背景或上传自制图', '支持中文分类、昼夜时段、变体悬停预览与上传自定义 JPG/PNG/WebP 背景');
    const project = ctx.getProject();
    const PAGE_SIZE = 48;
    let query = '';
    let category = 'all';
    let timeOfDay = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

    const uploadStrip = document.createElement('div');
    uploadStrip.className = 'voice-dropzone';
    uploadStrip.innerHTML = `
      <span>上传自制场景背景（JPG / PNG / WebP，自动入库并随独立 ZIP 打包）</span>
      <button type="button" class="enza-btn compact" data-bg-upload>上传本地背景</button>
      <input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden>
    `;
    const bgFileInput = uploadStrip.querySelector('input[type="file"]');
    uploadStrip.querySelector('[data-bg-upload]').addEventListener('click', () => bgFileInput.click());
    bgFileInput.addEventListener('change', async () => {
      const file = bgFileInput.files?.[0];
      if (!file || !project) return;
      try {
        ctx.toast(`正在导入背景图 ${file.name}…`);
        const res = await api.uploadBg(project.id, file);
        ctx.registerProjectMedia('bg', res.id, { title: res.title, ext: res.ext });
        ctx.cacheAssetLabels({ bg: [{ id: res.id, zhLabel: res.title }] });
        ctx.patchSelectedRow({ bg: res.id }, `切换自制背景 ${res.title}`);
        ctx.toast(`已上传并应用背景：${res.title}`, 'ok');
        closeDrawer();
      } catch (err) {
        ctx.toast(`上传失败：${err.message}`, 'error');
      } finally {
        bgFileInput.value = '';
      }
    });

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `
      <input type="search" placeholder="搜索背景，例如：事务所、教室、海边、夕阳、夜…" aria-label="搜索背景">
    `;
    const todBar = document.createElement('div');
    todBar.className = 'picker-chips';
    todBar.setAttribute('aria-label', '时段筛选');

    const catBar = document.createElement('div');
    catBar.className = 'picker-chips';
    catBar.setAttribute('aria-label', '背景分类');

    const metaBar = document.createElement('div');
    metaBar.className = 'picker-meta-bar';
    const info = document.createElement('span');
    info.textContent = '正在加载背景素材库…';
    const btnLoadAll = document.createElement('button');
    btnLoadAll.type = 'button';
    btnLoadAll.className = 'enza-btn compact';
    btnLoadAll.textContent = '一次展开当前分类';
    btnLoadAll.hidden = true;
    metaBar.append(info, btnLoadAll);

    const grid = document.createElement('div');
    grid.className = 'bg-grid';

    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(uploadStrip, controls, todBar, catBar, metaBar, grid, sentinel);

    const searchInput = controls.querySelector('input');
    searchInput.focus();

    let filtersBuilt = false;
    const renderChipBars = (categoryMeta = [], timeOfDayMeta = [], totalAll = 0) => {
      todBar.innerHTML = '';
      const todOpts = [{ id: 'all', label: '全部时段', count: totalAll }, ...timeOfDayMeta];
      for (const opt of todOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker-chip';
        b.setAttribute('aria-pressed', String(timeOfDay === opt.id));
        b.innerHTML = `<span>${escapeHtml(opt.label)}</span><span class="chip-cnt">${opt.count}</span>`;
        b.addEventListener('click', () => {
          timeOfDay = opt.id;
          todBar.querySelectorAll('.picker-chip').forEach(c => c.setAttribute('aria-pressed', 'false'));
          b.setAttribute('aria-pressed', 'true');
          loadPage(true);
        });
        todBar.appendChild(b);
      }

      catBar.innerHTML = '';
      const catOpts = [{ id: 'all', label: '全部分类', count: totalAll }, ...categoryMeta];
      for (const opt of catOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker-chip';
        b.setAttribute('aria-pressed', String(category === opt.id));
        b.innerHTML = `<span>${escapeHtml(opt.label)}</span><span class="chip-cnt">${opt.count}</span>`;
        b.addEventListener('click', () => {
          category = opt.id;
          catBar.querySelectorAll('.picker-chip').forEach(c => c.setAttribute('aria-pressed', 'false'));
          b.setAttribute('aria-pressed', 'true');
          loadPage(true);
        });
        catBar.appendChild(b);
      }
    };

    const appendBgCards = items => {
      const curProj = ctx.getProject();
      const effBg = curProj ? computeStageStateAt(curProj, ctx.getSelectedFlatIndex())?.bg : ctx.getSelectedRow()?.bg;
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'bg-card';
        const variantList = Array.isArray(item.variantMeta) && item.variantMeta.length
          ? item.variantMeta
          : (item.variants || []).map(vid => ({ id: vid, todLabel: '', zhLabel: vid }));
        const isActive = effBg === item.id || variantList.some(v => v.id === effBg);
        if (isActive) card.dataset.active = 'true';
        const todText = { day: '白天', sunset: '黄昏', night: '夜晚' }[item.timeOfDay] || '';
        const baseThumb = item.thumbUrl || bgThumbUrl(item.id);
        const subText = item.custom ? '工程自制背景' : `${item.id}${todText ? ` · ${todText}` : ''}`;
        card.innerHTML = `
          <img src="${baseThumb}" alt="${escapeHtml(item.zhLabel)}" loading="lazy">
          <div class="bg-card-meta">
            <span class="bg-card-title">${escapeHtml(item.zhLabel)}</span>
            <span class="bg-card-sub">${escapeHtml(subText)}</span>
            ${variantList.length ? `<div class="combo-pills"></div>` : ''}
          </div>
        `;
        const cardImg = card.querySelector('img');
        card.addEventListener('click', ev => {
          if (ev.target.closest('button[data-var]')) return;
          ctx.patchSelectedRow({ bg: item.id }, `切换背景 ${item.zhLabel}`);
          closeDrawer();
        });
        if (variantList.length) {
          const vWrap = card.querySelector('.combo-pills');
          for (const v of variantList.slice(0, 4)) {
            const vb = document.createElement('button');
            vb.type = 'button';
            vb.className = 'combo-pill';
            vb.dataset.var = v.id;
            if (effBg === v.id) vb.dataset.active = 'true';
            vb.textContent = v.todLabel ? `${v.todLabel} ${v.id.slice(-4)}` : `变体 ${v.id.slice(-4)}`;
            vb.title = `悬停预览 / 点击应用：${v.zhLabel || v.id} (${v.id})`;
            const showPreview = () => { cardImg.src = bgThumbUrl(v.id); };
            const restorePreview = () => { cardImg.src = baseThumb; };
            vb.addEventListener('mouseenter', showPreview);
            vb.addEventListener('focus', showPreview);
            vb.addEventListener('mouseleave', restorePreview);
            vb.addEventListener('blur', restorePreview);
            vb.addEventListener('click', ev => {
              ev.stopPropagation();
              ctx.patchSelectedRow({ bg: v.id }, `切换背景 ${v.zhLabel || v.id}`);
              closeDrawer();
            });
            vWrap.appendChild(vb);
          }
        }
        frag.appendChild(card);
      }
      grid.appendChild(frag);
    };

    const updateSentinel = () => {
      sentinel.innerHTML = '';
      const remaining = Math.max(0, total - offset);
      info.textContent = total
        ? (remaining > 0 ? `已加载 ${offset} / ${total} 张背景（继续下拉自动加载）` : `已加载全部 ${total} 张背景`)
        : '共匹配 0 张背景';
      btnLoadAll.hidden = !(remaining > 0 && remaining <= 200);
      if (remaining > 0) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enza-btn compact';
        btn.textContent = loading ? '加载中…' : `继续加载（剩余 ${remaining} 张）`;
        btn.disabled = loading;
        btn.addEventListener('click', () => loadPage(false));
        sentinel.appendChild(btn);
      } else if (total > 0) {
        sentinel.textContent = '— 已展示全部背景 —';
      }
    };

    const loadPage = async (reset = false, batchLimit = PAGE_SIZE) => {
      if (loading && !reset) return;
      const mySeq = reset ? ++reqSeq : reqSeq;
      if (reset) {
        offset = 0;
        total = 0;
        grid.innerHTML = '';
        drawerBody.scrollTop = 0;
      }
      loading = true;
      updateSentinel();
      try {
        const res = await api.searchAssets({ type: 'bg', query, category, timeOfDay, projectId: project?.id || '', limit: batchLimit, offset });
        if (mySeq !== reqSeq) return;
        let items = res.items || [];
        // Include unsaved custom BGs uploaded in the current browser session on page 1
        if (reset && project?.media?.bg && (category === 'all' || category === 'custom') && (timeOfDay === 'all')) {
          const existingIds = new Set(items.map(i => i.id));
          const needle = query.trim().toLowerCase();
          const memCustom = Object.entries(project.media.bg)
            .filter(([id, m]) => !existingIds.has(id) && (!needle || `${id} ${m?.title || ''}`.toLowerCase().includes(needle)))
            .map(([id, m]) => ({
              id,
              zhLabel: m?.title || id,
              category: 'custom',
              timeOfDay: 'unknown',
              variants: [],
              variantMeta: [],
              custom: true,
              thumbUrl: bgThumbUrl(id),
            }));
          if (memCustom.length) items = [...memCustom, ...items];
        }
        ctx.cacheAssetLabels({ bg: items });
        if (!filtersBuilt && res.categoryMeta) {
          filtersBuilt = true;
          renderChipBars(res.categoryMeta, res.timeOfDayMeta || [], res.totalAll || res.total);
        }
        total = Math.max(res.total, items.length);
        offset += (res.items || []).length;
        if (reset && !items.length) {
          grid.innerHTML = `<div class="empty-hint" style="grid-column:1/-1">没有匹配的背景，试试切换分类或放宽关键词。</div>`;
        } else {
          appendBgCards(items);
        }
      } catch (err) {
        if (mySeq !== reqSeq) return;
        info.textContent = '';
        grid.innerHTML = '';
        const box = document.createElement('div');
        box.style.gridColumn = '1 / -1';
        renderDrawerError(box, err, () => loadPage(true));
        grid.appendChild(box);
      } finally {
        if (mySeq === reqSeq) {
          loading = false;
          updateSentinel();
        }
      }
    };

    btnLoadAll.addEventListener('click', () => loadPage(false, 200));
    attachInfiniteScroll(sentinel, () => !loading && offset < total, () => loadPage(false));

    let t = null;
    searchInput.addEventListener('input', () => { query = searchInput.value; clearTimeout(t); t = setTimeout(() => loadPage(true), 150); });
    await loadPage(true);
  }

  // ── 2. Semantic BGM / SE Picker + Upload (Inline SE Rename + Clean Subtitles) ──
  async function openAudioPicker(kind) {
    const isBgm = kind === 'bgm';
    openDrawer(
      isBgm ? '配乐 / 环境循环 BGM' : '音效 SE',
      isBgm ? '配乐 BGM 与环境循环库' : '音效 SE 库与上传',
      isBgm
        ? '工程自制置顶；已对齐曲目主标题显示官方日文名，副行展示中文听感、乐器与起手方式'
        : '工程自制音频置顶，支持中文分类试听与下拉加载全部',
    );
    const project = ctx.getProject();
    const PAGE_SIZE = 50;
    let query = '';
    let kindVal = 'all';
    let filterVal = 'all';
    let introVal = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;
    let bgmCatByKind = {};
    let bgmAllCats = [];

    const formatSecShort = sec => {
      if (sec === undefined || sec === null || Number.isNaN(Number(sec))) return '';
      const n = Number(sec);
      if (n >= 60) {
        const m = Math.floor(n / 60);
        const s = Math.round(n % 60);
        return s === 60 ? `${m + 1}:00` : `${m}:${String(s).padStart(2, '0')}`;
      }
      return `${n.toFixed(1)}s`;
    };

    const uploadStrip = document.createElement('div');
    uploadStrip.className = 'voice-dropzone audio-upload-strip';
    uploadStrip.innerHTML = `
      <div class="audio-upload-main">
        <span>上传自制${isBgm ? '配乐 / 广播整轨' : '音效'}（自动转 M4A 并记入工程）</span>
        ${isBgm ? `<label class="inline-check-opt"><input type="checkbox" data-bgm-once><span>单次播放（广播剧整轨勾选；不勾选则默认循环）</span></label>` : ''}
      </div>
      <button type="button" class="enza-btn compact" data-upload-btn>选择本地音频</button>
      <input type="file" accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg" hidden>
    `;
    const fileInput = uploadStrip.querySelector('input[type="file"]');
    uploadStrip.querySelector('[data-upload-btn]').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file || !project) return;
      try {
        const isOnce = isBgm && Boolean(uploadStrip.querySelector('[data-bgm-once]')?.checked);
        ctx.toast(`正在转码 ${file.name}…`);
        const res = await api.uploadMedia(project.id, kind, file);
        ctx.registerProjectMedia(kind, res.id, { title: res.title, durationMs: res.durationMs, ...(isBgm ? { once: isOnce } : {}) });
        if (isBgm) ctx.patchSelectedRow({ bgm: res.id, bgmLoop: isOnce ? false : undefined }, `绑定自制 BGM ${res.title}`);
        else ctx.patchSelectedRow({ se: res.id }, `绑定自制音效 ${res.title}`);
        ctx.toast(`已上传并应用 (${formatMs(res.durationMs)})`, 'ok');
        closeDrawer();
      } catch (err) {
        ctx.toast(`上传失败：${err.message}`, 'error');
      }
    });

    const kindChips = isBgm ? document.createElement('div') : null;
    if (kindChips) kindChips.className = 'picker-chips';

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `
      <input type="search" placeholder="${isBgm ? '搜日文曲名、听感、乐器或场景（如：柔入、钢琴、海浪、车厢）…' : '搜索音效，例如：开门、脚步、钟声、掌声、电话…'}">
      <select aria-label="筛选分类" data-cat-sel><option value="all">${isBgm ? '全部分类' : '全部分类'}</option></select>
      ${isBgm ? `<select aria-label="起手方式" data-intro-sel title="配乐起手方式（柔入适合 L-Cut 渗入）"><option value="all">全部起手</option><option value="soft_fade">柔入 (L-Cut)</option><option value="direct">平稳直入</option><option value="strong">强起切入</option></select>` : ''}
    `;
    const list = document.createElement('div');
    list.className = 'asset-list';
    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在加载音频素材库…';
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    if (kindChips) drawerBody.append(uploadStrip, kindChips, controls, info, list, sentinel);
    else drawerBody.append(uploadStrip, controls, info, list, sentinel);

    const searchInput = controls.querySelector('input');
    const filterSel = controls.querySelector('[data-cat-sel]');
    const introSel = isBgm ? controls.querySelector('[data-intro-sel]') : null;
    searchInput.focus();

    const rebuildCategoryOptions = metas => {
      const prev = filterVal;
      const defaultLabel = isBgm
        ? (kindVal === 'music' ? '全部情绪' : (kindVal === 'ambient' ? '全部环境场景' : '全部分类'))
        : '全部分类';
      filterSel.innerHTML = `<option value="all">${defaultLabel}</option>`;
      let hasPrev = false;
      for (const m of (metas || [])) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = `${m.label} (${m.count})`;
        if (m.id === prev) hasPrev = true;
        filterSel.appendChild(opt);
      }
      filterVal = hasPrev ? prev : 'all';
      filterSel.value = filterVal;
    };

    const syncBgmControlsForKind = () => {
      if (!isBgm) return;
      const showIntro = kindVal === 'all' || kindVal === 'music';
      if (introSel) {
        introSel.style.display = showIntro ? '' : 'none';
        if (!showIntro && introVal !== 'all') {
          introVal = 'all';
          introSel.value = 'all';
        }
      }
      const metas = kindVal === 'all' ? bgmAllCats : (bgmCatByKind[kindVal] || []);
      rebuildCategoryOptions(metas);
    };

    const renderBgmKindChips = (kindMeta, totalAll) => {
      if (!kindChips || !Array.isArray(kindMeta)) return;
      const allChips = [{ id: 'all', label: '全部', count: totalAll }, ...kindMeta];
      kindChips.innerHTML = allChips.map(c =>
        `<button type="button" class="picker-chip" data-kind="${escapeHtml(c.id)}" aria-pressed="${String(c.id === kindVal)}">${escapeHtml(c.label)} <span class="chip-cnt">${c.count}</span></button>`,
      ).join('');
    };

    if (kindChips) {
      kindChips.addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-kind]');
        if (!btn) return;
        kindVal = btn.dataset.kind;
        kindChips.querySelectorAll('button[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === kindVal)));
        syncBgmControlsForKind();
        loadPage(true);
      });
    }

    let populated = false;
    const appendAudioRows = items => {
      const curProj = ctx.getProject();
      const effBgm = isBgm && curProj ? computeStageStateAt(curProj, ctx.getSelectedFlatIndex())?.bgm : null;
      const currentVal = isBgm ? (ctx.getSelectedRow()?.bgm || effBgm) : ctx.getSelectedRow()?.se;
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const el = document.createElement('div');
        el.className = 'asset-list-item';
        if (currentVal === item.id) el.dataset.active = 'true';
        const audKey = `${kind}:${item.id}`;
        const playing = audition.activeKey === audKey;
        const subParts = [];
        if (item.custom) {
          subParts.push(isBgm ? '工程自制配乐' : '工程自制音效');
          if (isBgm) subParts.push(item.once ? '单次' : '循环');
        } else {
          subParts.push(item.id);
        }
        if (item.category && item.category !== 'custom' && item.category !== '未分类' && item.category !== '工程自制') {
          subParts.push(item.category);
        }
        if (item.seconds != null) subParts.push(formatSecShort(item.seconds));
        else if (item.durationMs != null) subParts.push(formatMs(item.durationMs));
        if (isBgm) {
          if (item.tempoLabel) subParts.push(item.tempoLabel);
          if (item.introLabel) subParts.push(item.introLabel);
          if (Array.isArray(item.instruments) && item.instruments.length) {
            subParts.push(item.instruments.slice(0, 3).join('/'));
          } else if (Array.isArray(item.tags) && item.tags.length && !item.custom) {
            subParts.push(item.tags.slice(0, 4).join('/'));
          }
        }
        const kindBadge = isBgm && !item.custom && (item.kind === 'ambient' || item.kind === 'special')
          ? `<span class="bgm-kind-badge" data-kind="${escapeHtml(item.kind)}">${escapeHtml(item.kindLabel)}</span>`
          : '';
        const srcBadge = !item.custom && item.sourceLabel
          ? `<span class="se-source-tag" data-src="${escapeHtml(item.status || 'unclassified')}">${escapeHtml(item.sourceLabel)}</span>`
          : '';
        const descHtml = isBgm && item.desc
          ? `<div class="asset-item-desc">${escapeHtml(item.desc)}</div>`
          : '';
        el.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">${escapeHtml(item.zhLabel)}${kindBadge}${srcBadge}</div>
            ${descHtml}
            <div class="asset-item-sub">${escapeHtml(subParts.join(' · '))}</div>
          </div>
          <div class="asset-item-actions">
            ${!item.custom ? `<button type="button" class="enza-btn compact" data-a="rename" title="试听后修正名称或补录官方曲名并持久保存">改名</button>` : ''}
            <button type="button" class="enza-btn compact ${playing ? 'active' : ''}" data-a="play" data-aud-key="${escapeHtml(audKey)}">${playing ? '停止' : '试听'}</button>
            <button type="button" class="enza-btn-pink compact" data-a="apply">应用</button>
          </div>
        `;
        el.querySelector('[data-a="rename"]')?.addEventListener('click', () => {
          const existing = el.querySelector('.se-rename-inline');
          if (existing) { existing.remove(); return; }
          list.querySelectorAll('.se-rename-inline').forEach(n => n.remove());
          const form = document.createElement('div');
          form.className = 'se-rename-inline';
          form.innerHTML = `
            <input type="text" value="${escapeHtml(item.zhLabel)}" placeholder="${isBgm ? '输入官方日文曲名或中文名称（留空恢复默认）' : '输入中文音效描述（留空恢复默认）'}" aria-label="修改音频标注">
            <button type="button" class="enza-btn-pink compact" data-rn="save">保存</button>
            <button type="button" class="enza-btn compact" data-rn="cancel">取消</button>
          `;
          const inp = form.querySelector('input');
          const saveRename = async () => {
            const val = inp.value.trim();
            try {
              if (isBgm) {
                const saved = await api.saveCustomBgmLabel(item.id, {
                  label: val,
                  kind: item.kind && item.kind !== 'unclassified' ? item.kind : undefined,
                  category: item.category && item.category !== '未分类' ? item.category : undefined,
                });
                const resolved = saved?.resolvedLabel || val || item.officialTitle || `BGM ${item.id}`;
                ctx.cacheAssetLabels({ bgm: [{ id: item.id, zhLabel: resolved }] });
                ctx.toast(val ? `已保存 BGM ${item.id} 标注：${val}` : `已恢复 BGM ${item.id} 默认标注`, 'ok');
              } else {
                const saved = await api.saveCustomSeLabel(item.id, {
                  label: val,
                  category: item.category && item.category !== '未分类' ? item.category : '人工校对',
                });
                const resolved = saved?.resolvedLabel || val || `SE ${item.id}`;
                ctx.cacheAssetLabels({ se: [{ id: item.id, zhLabel: resolved }] });
                ctx.toast(val ? `已保存 SE ${item.id} 标注：${val}` : `已恢复 SE ${item.id} 默认标注`, 'ok');
              }
              loadPage(true, { refreshMeta: true });
            } catch (err) {
              ctx.toast(`保存失败：${err.message}`, 'error');
            }
          };
          form.querySelector('[data-rn="save"]').addEventListener('click', saveRename);
          form.querySelector('[data-rn="cancel"]').addEventListener('click', () => form.remove());
          inp.addEventListener('keydown', ev => {
            if (ev.key === 'Enter') { ev.preventDefault(); saveRename(); }
            else if (ev.key === 'Escape') { ev.stopPropagation(); form.remove(); }
          });
          el.appendChild(form);
          inp.focus();
          inp.select();
        });
        el.querySelector('[data-a="play"]').addEventListener('click', () => {
          audition.toggle(audKey, item.audioUrl || mediaAudioUrl(kind, item.id));
          list.querySelectorAll('[data-aud-key]').forEach(btn => {
            const on = audition.activeKey === btn.dataset.audKey;
            btn.classList.toggle('active', on);
            btn.textContent = on ? '停止' : '试听';
          });
        });
        el.querySelector('[data-a="apply"]').addEventListener('click', () => {
          if (isBgm) {
            ctx.cacheAssetLabels({ bgm: [item] });
            const patch = { bgm: item.id };
            if (item.once) patch.bgmLoop = false;
            ctx.patchSelectedRow(patch, `切换配乐 ${item.zhLabel}`);
          } else {
            ctx.cacheAssetLabels({ se: [item] });
            ctx.patchSelectedRow({ se: item.id }, `添加音效 ${item.zhLabel}`);
          }
          closeDrawer();
        });
        frag.appendChild(el);
      }
      list.appendChild(frag);
    };

    const updateSentinel = () => {
      sentinel.innerHTML = '';
      const remaining = Math.max(0, total - offset);
      info.textContent = total
        ? (remaining > 0 ? `已加载 ${offset} / ${total} 条（继续下拉自动加载）` : `已加载全部 ${total} 条`)
        : '共匹配 0 条';
      if (remaining > 0) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enza-btn compact';
        btn.textContent = loading ? '加载中…' : `继续加载（剩余 ${remaining} 条）`;
        btn.disabled = loading;
        btn.addEventListener('click', () => loadPage(false));
        sentinel.appendChild(btn);
      } else if (total > 0) {
        sentinel.textContent = '— 已展示全部音频 —';
      }
    };

    const loadPage = async (reset = false, { refreshMeta = false } = {}) => {
      if (loading && !reset) return;
      const mySeq = reset ? ++reqSeq : reqSeq;
      if (reset) {
        offset = 0;
        total = 0;
        list.innerHTML = '';
      }
      loading = true;
      updateSentinel();
      try {
        const params = { type: kind, query, projectId: project?.id || '', limit: PAGE_SIZE, offset };
        if (isBgm) {
          if (kindVal !== 'all') params.kind = kindVal;
          if (filterVal !== 'all') params.category = filterVal;
          if (introVal !== 'all') params.intro = introVal;
        } else {
          params.category = filterVal;
        }
        const res = await api.searchAssets(params);
        if (mySeq !== reqSeq) return;
        if (isBgm) ctx.cacheAssetLabels({ bgm: res.items });
        else ctx.cacheAssetLabels({ se: res.items });

        if (!populated || refreshMeta) {
          populated = true;
          if (isBgm) {
            bgmCatByKind = res.categoryMetaByKind || {};
            if (kindVal === 'all' || !bgmAllCats.length) {
              bgmAllCats = res.categoryMeta || [];
            }
            renderBgmKindChips(res.kindMeta, res.totalAll);
            syncBgmControlsForKind();
          } else {
            rebuildCategoryOptions(res.categoryMeta || []);
          }
        }
        total = res.total;
        offset += res.items.length;
        if (reset && !res.items.length) {
          list.innerHTML = `<div class="empty-hint">没有匹配的${isBgm ? '配乐或环境音' : '音效'}，试试其他关键词或切换分类。</div>`;
        } else {
          appendAudioRows(res.items);
        }
      } catch (err) {
        if (mySeq !== reqSeq) return;
        info.textContent = '';
        renderDrawerError(list, err, () => loadPage(true));
      } finally {
        if (mySeq === reqSeq) {
          loading = false;
          updateSentinel();
        }
      }
    };

    attachInfiniteScroll(sentinel, () => !loading && offset < total, () => loadPage(false));
    let t = null;
    searchInput.addEventListener('input', () => { query = searchInput.value; clearTimeout(t); t = setTimeout(() => loadPage(true), 150); });
    filterSel.addEventListener('change', () => { filterVal = filterSel.value; loadPage(true); });
    introSel?.addEventListener('change', () => { introVal = introSel.value; loadPage(true); });
    await loadPage(true);
  }

  // ── 3. Spine Character & Outfit Picker (283 Units + Idols + Outfit Groups + Single Atomic Undo) ──
  async function openSpinePicker() {
    openDrawer('Spine 立绘', '选择角色立绘与服装', '先按组合或偶像筛选，再挑选服装分组（仅展示剧情 ADV 立绘，已自动隐藏 Q 版小人）');
    const project = ctx.getProject();
    const PAGE_SIZE = 50;
    let query = '';
    let category = 'all';
    let unit = 'all';
    let character = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;
    let metaPopulated = false;
    let allUnitMeta = [];
    let allIdolMeta = [];

    if (project?.cast?.length) {
      const castSection = document.createElement('div');
      castSection.className = 'dialog-card';
      castSection.innerHTML = `<h3>当前工程已登记角色</h3><div class="combo-pills"></div>`;
      const pills = castSection.querySelector('.combo-pills');
      const curCharLabel = ctx.getSelectedRow()?.charLabel;
      for (const m of project.cast) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'combo-pill';
        if (curCharLabel === m.charLabel) b.dataset.active = 'true';
        b.textContent = `${m.speaker || m.charLabel} (${m.charId})`;
        b.addEventListener('click', () => {
          const curProj = ctx.getProject();
          const curPos = pickOpenStagePosition(curProj, ctx.getSelectedFlatIndex(), m.charLabel, ctx.getSelectedRow()?.charPosition);
          ctx.patchSelectedRow({
            charLabel: m.charLabel,
            charType: m.charType,
            charCategory: m.charCategory || 'stand',
            charId: m.charId,
            charPosition: curPos,
          }, `切换角色 ${m.speaker || m.charLabel}`);
          closeDrawer();
        });
        pills.appendChild(b);
      }
      drawerBody.appendChild(castSection);
    }

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `
      <input type="search" placeholder="搜偶像或服装：真乃、にちか、叶月、私服…">
      <select aria-label="服装分组">
        <option value="all">全部服装分组</option>
      </select>
    `;
    const unitBar = document.createElement('div');
    unitBar.className = 'picker-chips';
    unitBar.setAttribute('aria-label', '按 283 组合筛选');

    const idolBar = document.createElement('div');
    idolBar.className = 'picker-chips spine-idol-chips';
    idolBar.setAttribute('aria-label', '按偶像筛选');

    const list = document.createElement('div');
    list.className = 'asset-list';
    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在加载 Spine 立绘库…';
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(controls, unitBar, idolBar, info, list, sentinel);

    const searchInput = controls.querySelector('input');
    const catSel = controls.querySelector('select');
    searchInput.focus();

    const renderUnitChips = totalAll => {
      unitBar.innerHTML = '';
      const unitOpts = [
        { id: 'all', label: '全部组合', shortLabel: '全部组合', count: totalAll },
        ...allUnitMeta,
      ];
      for (const u of unitOpts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker-chip';
        b.setAttribute('aria-pressed', String(unit === u.id));
        b.title = u.label;
        b.innerHTML = `<span>${escapeHtml(u.shortLabel || u.label)}</span><span class="chip-cnt">${u.count}</span>`;
        b.addEventListener('click', () => {
          unit = u.id;
          // Clicking "全部组合" resets the idol filter too; switching to another unit clears non-member idol selection
          if (unit === 'all') {
            character = 'all';
          } else if (character !== 'all') {
            const hit = allIdolMeta.find(i => i.id === character);
            if (!hit || hit.unitId !== unit) character = 'all';
          }
          renderUnitChips(totalAll);
          renderIdolChips();
          loadPage(true);
        });
        unitBar.appendChild(b);
      }
    };

    const renderIdolChips = () => {
      idolBar.innerHTML = '';
      const scoped = unit === 'all' ? allIdolMeta : allIdolMeta.filter(i => i.unitId === unit);
      if (!scoped.length) return;
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = 'picker-chip';
      allBtn.setAttribute('aria-pressed', String(character === 'all'));
      allBtn.textContent = unit === 'all' ? '全部角色' : '本组合全员';
      allBtn.addEventListener('click', () => {
        character = 'all';
        renderIdolChips();
        loadPage(true);
      });
      idolBar.appendChild(allBtn);

      for (const idol of scoped) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker-chip';
        b.setAttribute('aria-pressed', String(character === idol.id));
        const dotColor = IDOL_COLORS[idol.id] || '#8f8699';
        b.innerHTML = `<span class="chip-dot" style="background:${dotColor}"></span><span>${escapeHtml(idol.name)}</span><span class="chip-cnt">${idol.count}</span>`;
        b.addEventListener('click', () => {
          character = character === idol.id ? 'all' : idol.id;
          renderIdolChips();
          loadPage(true);
        });
        idolBar.appendChild(b);
      }
    };

    const updateSentinel = () => {
      sentinel.innerHTML = '';
      const remaining = Math.max(0, total - offset);
      info.textContent = total
        ? (remaining > 0 ? `已加载 ${offset} / ${total} 套立绘（继续下拉自动加载）` : `已加载全部 ${total} 套立绘`)
        : '共匹配 0 套立绘';
      if (remaining > 0) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enza-btn compact';
        btn.textContent = loading ? '加载中…' : `继续加载（剩余 ${remaining} 套）`;
        btn.disabled = loading;
        btn.addEventListener('click', () => loadPage(false));
        sentinel.appendChild(btn);
      } else if (total > 0) {
        sentinel.textContent = '— 已展示全部立绘 —';
      }
    };

    const loadPage = async (reset = false) => {
      if (loading && !reset) return;
      const mySeq = reset ? ++reqSeq : reqSeq;
      if (reset) {
        offset = 0;
        total = 0;
        list.innerHTML = '';
      }
      loading = true;
      updateSentinel();
      try {
        const res = await api.searchAssets({ type: 'spine', query, category, unit, character, limit: PAGE_SIZE, offset });
        if (mySeq !== reqSeq) return;
        if (reset && Array.isArray(res.groupMeta)) {
          const groupTotal = res.scopedTotal ?? res.totalAll ?? res.total;
          const opts = [`<option value="all">全部服装分组 (${groupTotal})</option>`];
          for (const g of res.groupMeta) {
            opts.push(`<option value="${escapeHtml(g.id)}">${escapeHtml(g.label)} (${g.count})</option>`);
          }
          if (category !== 'all' && !res.groupMeta.some(g => g.id === category)) {
            opts.push(`<option value="${escapeHtml(category)}">${escapeHtml(category)} (0)</option>`);
          }
          catSel.innerHTML = opts.join('');
          catSel.value = category;
        }
        if (!metaPopulated) {
          metaPopulated = true;
          allUnitMeta = Array.isArray(res.unitMeta) ? res.unitMeta : [];
          allIdolMeta = Array.isArray(res.idolMeta) ? res.idolMeta : [];
          if (allUnitMeta.length) renderUnitChips(res.totalAll || res.total);
          if (allIdolMeta.length) renderIdolChips();
        }
        total = res.total;
        offset += res.items.length;
        if (reset && !res.items.length) {
          list.innerHTML = `<div class="empty-hint">未找到匹配的 Spine 立绘，试试切换偶像/分组或缩短关键词。</div>`;
          return;
        }
        const curRow = ctx.getSelectedRow();
        const frag = document.createDocumentFragment();
        for (const item of res.items) {
          const el = document.createElement('div');
          el.className = 'asset-list-item';
          if (curRow && curRow.charId === item.id && (curRow.charCategory || 'stand') === item.category) {
            el.dataset.active = 'true';
          }
          const colorKey = String(item.idolCharId || item.id || '').padStart(3, '0');
          const idolColor = IDOL_COLORS[item.idolFilterId] || IDOL_COLORS[colorKey] || IDOL_COLORS[item.id] || '#8f8699';
          const avatarHtml = item.iconUrl
            ? `<img class="log-avatar" src="${item.iconUrl}" alt="" loading="lazy" style="border-color:${idolColor}">`
            : `<span class="log-avatar-badge" style="border-color:${idolColor}">${escapeHtml((item.idolName || item.id).slice(0, 1))}</span>`;
          const titleText = item.label && item.label !== item.idolName
            ? `${item.idolName} — ${item.label}`
            : (item.idolName || item.label);
          el.innerHTML = `
            ${avatarHtml}
            <div class="asset-item-main">
              <div class="asset-item-title">${escapeHtml(titleText)}</div>
              <div class="asset-item-sub">${escapeHtml(item.groupLabel || item.group)} · ${escapeHtml(item.key)}</div>
            </div>
            <button type="button" class="enza-btn-pink compact">使用此立绘</button>
          `;
          el.querySelector('button').addEventListener('click', () => {
            const charLabel = item.charKey || item.id;
            const curProj = ctx.getProject();
            const curPos = pickOpenStagePosition(curProj, ctx.getSelectedFlatIndex(), charLabel, ctx.getSelectedRow()?.charPosition);
            ctx.applySpineSelection({
              charLabel,
              charType: item.type,
              charCategory: item.category,
              charId: item.id,
              charPosition: curPos,
            }, {
              charLabel,
              speaker: item.idolName,
              nameZh: item.idolName,
              charType: item.type,
              charCategory: item.category,
              charId: item.id,
            });
            closeDrawer();
          });
          frag.appendChild(el);
        }
        list.appendChild(frag);
      } catch (err) {
        if (mySeq !== reqSeq) return;
        info.textContent = '';
        renderDrawerError(list, err, () => loadPage(true));
      } finally {
        if (mySeq === reqSeq) {
          loading = false;
          updateSentinel();
        }
      }
    };

    attachInfiniteScroll(sentinel, () => !loading && offset < total, () => loadPage(false));
    let t = null;
    searchInput.addEventListener('input', () => { query = searchInput.value; clearTimeout(t); t = setTimeout(() => loadPage(true), 150); });
    catSel.addEventListener('change', () => { category = catSel.value; loadPage(true); });
    await loadPage(true);
  }

  // ── 3b. All 38 Authentic enza Dialogue Frames Gallery (Single + Batch Mode) ──
  async function openTextFramePicker(opts = {}) {
    const batchUids = Array.isArray(opts?.batchUids) && opts.batchUids.length ? opts.batchUids : null;
    openDrawer(
      '会话框样式',
      batchUids ? `批量更换会话框（已选 ${batchUids.length} 行）` : '原版 enza 会话框色库',
      batchUids
        ? `点击任意会话框或 OFF 隐藏，一次性应用到勾选的 ${batchUids.length} 行（支持 Ctrl+Z 撤销）`
        : '涵盖本地全部经典框、左置剪影框与活动主题装饰框，点击即时生效',
    );
    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在读取会话框贴图库…';
    const content = document.createElement('div');
    content.style.cssText = 'display:flex;flex-direction:column;gap:14px';
    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `<input type="search" placeholder="搜索会话框编号、颜色或主题，如：淡粉、剪影、羽翼、圣诞、涂鸦…">`;
    drawerBody.append(controls, info, content);
    const searchInput = controls.querySelector('input');
    let query = '';

    const applyFrame = (frameId, labelText) => {
      if (batchUids) {
        ctx.batchPatchRows(batchUids, { textFrame: frameId }, `批量更换会话框 ${frameId} (${batchUids.length} 行)`);
        ctx.clearMultiSelection?.();
        ctx.toast(`已为 ${batchUids.length} 行应用会话框：${labelText}`, 'ok');
      } else {
        ctx.patchSelectedRow({ textFrame: frameId }, `切换会话框 ${labelText}`);
      }
      closeDrawer();
    };

    const load = async () => {
      try {
        const res = await api.searchAssets({ type: 'text_frame', query, limit: 100 });
        ctx.cacheAssetLabels({ textFrame: res.items });
        const curProj = ctx.getProject();
        const rawFrame = ctx.getSelectedRow()?.textFrame;
        const effFrame = curProj ? (computeStageStateAt(curProj, ctx.getSelectedFlatIndex())?.textFrame || '001') : (rawFrame || '001');
        const cur = batchUids ? null : effFrame;
        const curNote = batchUids
          ? `批量目标：${batchUids.length} 行`
          : `当前生效：${cur}${rawFrame ? '（本行指定）' : '（沿用上行）'}`;
        info.textContent = query
          ? `共匹配 ${res.total} / ${res.totalAll || res.total} 种会话框（${curNote}）`
          : `共 ${res.total} 种实景会话框样式 + 隐藏框（${curNote}）`;
        content.innerHTML = '';

        const makeSection = (tag, items, includeOff = false) => {
          const sec = document.createElement('section');
          sec.innerHTML = `
            <div class="enza-section-head">
              <span class="enza-capsule-tag">${tag}</span>
              <span class="enza-dotted-rule"></span>
            </div>
            <div class="frame-gallery"></div>
          `;
          const grid = sec.querySelector('.frame-gallery');

          if (includeOff) {
            const offCard = document.createElement('button');
            offCard.type = 'button';
            offCard.className = 'frame-gallery-card';
            if (cur === 'off') offCard.dataset.active = 'true';
            offCard.innerHTML = `
              <div class="frame-gallery-preview" style="color:#d6d0e4;font-weight:700;font-size:13px">OFF · 隐藏会话框</div>
              <span class="frame-gallery-label">off — 隐藏会话框（纯画面 / 过渡）</span>
            `;
            offCard.addEventListener('click', () => applyFrame('off', '隐藏'));
            grid.appendChild(offCard);
          }

          for (const item of items) {
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'frame-gallery-card';
            if (cur === item.id) card.dataset.active = 'true';
            if (item.desc) card.title = item.desc;
            card.innerHTML = `
              <div class="frame-gallery-preview"><img src="${item.thumbUrl}" alt="${escapeHtml(item.label)}" loading="lazy"></div>
              <span class="frame-gallery-label">${escapeHtml(item.label)}</span>
              ${item.desc ? `<span class="bg-card-sub" style="padding:0 2px">${escapeHtml(item.desc)}</span>` : ''}
            `;
            card.addEventListener('click', () => applyFrame(item.id, item.label));
            grid.appendChild(card);
          }
          content.appendChild(sec);
        };

        const basics = res.items.filter(i => i.group === 'basic');
        const silhouettes = res.items.filter(i => i.group === 'silhouette');
        const themes = res.items.filter(i => i.group === 'theme');
        if (basics.length || !query) makeSection(`纯色常规框 (${basics.length})`, basics, !query);
        if (silhouettes.length) makeSection(`制作人 / 路人左置剪影框 (${silhouettes.length})`, silhouettes, false);
        if (themes.length) makeSection(`活动 / 节日主题装饰框 (${themes.length})`, themes, false);
        if (!res.items.length) {
          content.innerHTML = '<div class="empty-hint">未找到匹配的会话框，换个关键词试试。</div>';
        }
      } catch (err) {
        info.textContent = '';
        renderDrawerError(content, err, load);
      }
    };
    let tfTimer = null;
    searchInput.addEventListener('input', () => {
      query = searchInput.value.trim();
      clearTimeout(tfTimer);
      tfTimer = setTimeout(load, 150);
    });
    await load();
  }

  // ── 3c. Visual Overlay / Flashback / Prop Gallery (fg / middleFg, 102 PNGs) ──
  async function openFgPicker(initialLayer = null) {
    const row = ctx.getSelectedRow() || {};
    const curProj = ctx.getProject();
    const effState = curProj ? computeStageStateAt(curProj, ctx.getSelectedFlatIndex()) : {};
    let targetLayer = (initialLayer === 'fg' || initialLayer === 'middleFg')
      ? initialLayer
      : (row.middleFg && !row.fg ? 'middleFg' : 'fg');

    openDrawer(
      targetLayer === 'middleFg' ? '中景叠加层' : '前景叠加层',
      '前景与中景叠加层库（共用 102 张素材）',
      '前景层盖住背景与人物；中景层夹在背景与人物之间，人物不受滤镜/遮罩影响',
    );

    const PAGE_SIZE = 36;
    let useFade = true;
    let backdropMode = 'scene'; // 'scene' | 'checker' | 'dark'
    let query = '';
    let category = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

    const getEffectiveId = layer => {
      const r = ctx.getSelectedRow() || {};
      if (r[layer] === 'off') return null;
      return r[layer] || effState[layer] || null;
    };

    const fgActiveName = getEffectiveId('fg') ? (ctx.resolveAssetLabel?.('fg', getEffectiveId('fg')) || getEffectiveId('fg')) : '无';
    const midActiveName = getEffectiveId('middleFg') ? (ctx.resolveAssetLabel?.('fg', getEffectiveId('middleFg')) || getEffectiveId('middleFg')) : '无';

    const modeCard = document.createElement('div');
    modeCard.className = 'dialog-card';
    modeCard.innerHTML = `
      <div class="dialog-row" style="justify-content:space-between">
        <div class="picker-chips" data-layer-chips>
          <button type="button" class="picker-chip" data-layer="fg" aria-pressed="${String(targetLayer === 'fg')}">前景层（盖住背景与人物）</button>
          <button type="button" class="picker-chip" data-layer="middleFg" aria-pressed="${String(targetLayer === 'middleFg')}">中景层（仅叠加背景，人物不变色）</button>
        </div>
      </div>
      <div class="picker-meta-bar" style="font-size:11px">
        <span>当前生效 — 前景：<strong>${escapeHtml(fgActiveName)}</strong> · 中景：<strong>${escapeHtml(midActiveName)}</strong></span>
      </div>
      <div class="dialog-row" style="justify-content:space-between">
        <label class="inline-check-opt">
          <input type="checkbox" data-fade checked>
          <span>启用 1 秒淡入过渡</span>
        </label>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="enza-btn compact" data-off="fg">关闭前景层</button>
          <button type="button" class="enza-btn compact" data-off="middleFg">关闭中景层</button>
        </div>
      </div>
      <div class="dialog-row" style="justify-content:space-between">
        <span style="font-size:11px;color:var(--enza-ink-muted);font-weight:700">预览底图（方便看清浅色光效/扫描线）：</span>
        <div class="picker-chips" data-backdrop-chips>
          <button type="button" class="picker-chip" data-bd="scene" aria-pressed="true">当前实景</button>
          <button type="button" class="picker-chip" data-bd="checker" aria-pressed="false">暗灰网格</button>
          <button type="button" class="picker-chip" data-bd="dark" aria-pressed="false">深色底</button>
        </div>
      </div>
    `;

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `<input type="search" placeholder="搜索编号、道具或效果，例如：回忆、摄像机、电影黑边、车窗、樱花…">`;

    const catBar = document.createElement('div');
    catBar.className = 'picker-chips';
    let catsPopulated = false;
    const renderCatChips = (catMeta, totalAll) => {
      catBar.innerHTML = '';
      const list = [{ id: 'all', label: `全部叠加层 (${totalAll})` }, ...(catMeta || []).map(c => ({ id: c.id, label: `${c.label} (${c.count})` }))];
      for (const c of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'picker-chip';
        b.setAttribute('aria-pressed', String(category === c.id));
        b.textContent = c.label;
        b.addEventListener('click', () => {
          category = c.id;
          catBar.querySelectorAll('.picker-chip').forEach(x => x.setAttribute('aria-pressed', 'false'));
          b.setAttribute('aria-pressed', 'true');
          loadPage(true);
        });
        catBar.appendChild(b);
      }
    };

    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在加载叠加层贴图…';
    const grid = document.createElement('div');
    grid.className = 'bg-grid';
    grid.dataset.backdrop = backdropMode;
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(modeCard, controls, catBar, info, grid, sentinel);

    const syncActiveCards = () => {
      const activeId = getEffectiveId(targetLayer);
      grid.querySelectorAll('.bg-card[data-fg-id]').forEach(card => {
        if (activeId && card.dataset.fgId === activeId) card.dataset.active = 'true';
        else delete card.dataset.active;
      });
    };

    modeCard.querySelectorAll('[data-layer]').forEach(btn => {
      btn.addEventListener('click', () => {
        targetLayer = btn.dataset.layer;
        if (drawerTag) drawerTag.textContent = targetLayer === 'middleFg' ? '中景叠加层' : '前景叠加层';
        modeCard.querySelectorAll('[data-layer]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        syncActiveCards();
      });
    });
    modeCard.querySelectorAll('[data-bd]').forEach(btn => {
      btn.addEventListener('click', () => {
        backdropMode = btn.dataset.bd;
        grid.dataset.backdrop = backdropMode;
        modeCard.querySelectorAll('[data-bd]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      });
    });
    modeCard.querySelector('[data-fade]').addEventListener('change', ev => { useFade = ev.target.checked; });
    modeCard.querySelectorAll('[data-off]').forEach(btn => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.off;
        ctx.patchSelectedRow({ [k]: 'off', [`${k}Effect`]: undefined, [`${k}EffectTime`]: undefined }, `关闭${k === 'fg' ? '前景层' : '中景层'}`);
        ctx.toast(`已在本行关闭${k === 'fg' ? '前景层' : '中景层'}`, 'ok');
        closeDrawer();
      });
    });

    const searchInput = controls.querySelector('input');
    const curSnapBg = effState?.bg;
    const previewBackdrop = bgThumbUrl(curSnapBg && curSnapBg !== 'off' ? curSnapBg : '00001');

    const updateSentinel = () => {
      sentinel.innerHTML = '';
      const remaining = Math.max(0, total - offset);
      info.textContent = total
        ? (remaining > 0 ? `已加载 ${offset} / ${total} 张叠加层（下拉自动加载）` : `已加载全部 ${total} 张叠加层`)
        : '共匹配 0 张叠加层';
      if (remaining > 0) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enza-btn compact';
        btn.textContent = loading ? '加载中…' : `继续加载（剩余 ${remaining} 张）`;
        btn.disabled = loading;
        btn.addEventListener('click', () => loadPage(false));
        sentinel.appendChild(btn);
      } else if (total > 0) {
        sentinel.textContent = '— 已展示全部叠加层 —';
      }
    };

    const loadPage = async (reset = false) => {
      if (loading && !reset) return;
      const mySeq = reset ? ++reqSeq : reqSeq;
      if (reset) { offset = 0; total = 0; grid.innerHTML = ''; }
      loading = true;
      updateSentinel();
      try {
        const res = await api.searchAssets({ type: 'fg', query, category, limit: PAGE_SIZE, offset });
        if (mySeq !== reqSeq) return;
        ctx.cacheAssetLabels({ fg: res.items });
        if (!catsPopulated && Array.isArray(res.categoryMeta)) {
          catsPopulated = true;
          renderCatChips(res.categoryMeta, res.totalAll || res.total);
        }
        total = res.total;
        offset += res.items.length;
        const activeId = getEffectiveId(targetLayer);
        const frag = document.createDocumentFragment();
        for (const item of res.items) {
          const card = document.createElement('div');
          card.className = 'bg-card';
          card.dataset.fgId = item.id;
          if (activeId === item.id) card.dataset.active = 'true';
          const cleanTitle = String(item.zhLabel || item.id).replace(/^\d{4,6}\s+/, '').trim() || item.id;
          card.innerHTML = `
            <div class="fg-preview-stack">
              <img class="fg-bg-img" src="${previewBackdrop}" alt="" loading="lazy">
              <img class="fg-layer-img" src="${fgThumbUrl(item.id)}" alt="${escapeHtml(cleanTitle)}" loading="lazy">
            </div>
            <div class="bg-card-meta">
              <span class="bg-card-title" title="${escapeHtml(item.zhLabel)}">${escapeHtml(cleanTitle)}</span>
              <span class="bg-card-sub">${escapeHtml(item.id)} · ${escapeHtml(item.desc)}</span>
            </div>
          `;
          card.addEventListener('click', () => {
            const patch = { [targetLayer]: item.id };
            if (useFade) {
              patch[`${targetLayer}Effect`] = 'fade';
              patch[`${targetLayer}EffectTime`] = 1000;
            }
            ctx.patchSelectedRow(patch, `套用${targetLayer === 'fg' ? '前景' : '中景'}叠加层 ${item.zhLabel}`);
            closeDrawer();
          });
          frag.appendChild(card);
        }
        grid.appendChild(frag);
      } catch (err) {
        if (mySeq !== reqSeq) return;
        info.textContent = '';
        renderDrawerError(grid, err, () => loadPage(true));
      } finally {
        if (mySeq === reqSeq) { loading = false; updateSentinel(); }
      }
    };

    attachInfiniteScroll(sentinel, () => !loading && offset < total, () => loadPage(false));
    let t = null;
    searchInput.addEventListener('input', () => { query = searchInput.value; clearTimeout(t); t = setTimeout(() => loadPage(true), 150); });
    await loadPage(true);
  }

  // ── 3e. Card Icon Picker for Chapter Title Popup ───────────
  function openCardIconPicker(opts = {}) {
    const returnToSettings = Boolean(opts?.returnToSettings);
    openDrawer(
      '章节弹窗',
      '选择开场章节弹窗卡图',
      '仅展示本地可用实图（自动过滤失效占位图），或点击右侧上传任意自定义方形小图',
      { preserveTrigger: returnToSettings },
    );

    if (returnToSettings) {
      const backBar = document.createElement('div');
      backBar.className = 'dialog-row';
      backBar.innerHTML = `<button type="button" class="enza-btn compact" data-back>← 返回工程设置</button>`;
      backBar.querySelector('[data-back]').addEventListener('click', () => openProjectSettingsDrawer({ preserveTrigger: true }));
      drawerBody.appendChild(backBar);
    }

    const toolbar = document.createElement('div');
    toolbar.className = 'picker-controls';
    toolbar.innerHTML = `
      <input type="search" placeholder="搜偶像名（如 真乃 / めぐる / 灯織 / 恋鐘 / 果穂 / 甘奈）或卡号…">
      <select class="enza-select" aria-label="卡图分类">
        <option value="all">全部分类</option>
      </select>
      <label class="enza-btn-pink compact" style="cursor:pointer">
        上传自定义小图
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
      </label>
    `;
    const metaBar = document.createElement('div');
    metaBar.className = 'picker-meta-bar';
    metaBar.textContent = '正在扫描本地可用卡图…';

    const grid = document.createElement('div');
    grid.className = 'bg-grid card-icon-grid';
    drawerBody.append(toolbar, metaBar, grid);

    const searchInp = toolbar.querySelector('input[type="search"]');
    const catSel = toolbar.querySelector('select');
    const fileInp = toolbar.querySelector('input[type="file"]');

    const finishAfterPick = () => {
      if (returnToSettings) {
        openProjectSettingsDrawer({ preserveTrigger: true });
      } else {
        closeDrawer();
      }
      setTimeout(() => ctx.previewChapterPopup(), 120);
    };

    fileInp.addEventListener('change', async () => {
      const file = fileInp.files?.[0];
      const project = ctx.getProject();
      if (!file || !project) return;
      try {
        const res = await api.uploadPopupIcon(project.id, file);
        const cur = project.settings?.chapterPopup || {};
        ctx.updateChapterPopup({
          enabled: true,
          name: cur.name || project.title || 'Chapter 1',
          cardId: '',
          iconAsset: res.iconAsset,
        }, '上传章节弹窗自定义图标');
        ctx.toast(`已上传并应用弹窗图标：${file.name}`, 'ok');
        finishAfterPick();
      } catch (err) {
        ctx.toast(`上传失败：${err.message}`, 'error');
      } finally {
        fileInp.value = '';
      }
    });

    const PAGE_SIZE = 48;
    let total = 0;
    let loaded = 0;
    let loading = false;
    let querySeq = 0;
    let categoriesPopulated = false;
    const footer = document.createElement('div');
    footer.className = 'load-more-sentinel';

    function updateHint() {
      metaBar.textContent = total
        ? (loaded < total ? `已加载 ${loaded} / ${total} 张可用卡图（继续下拉自动加载）` : `已加载全部 ${total} 张可用卡图`)
        : '共匹配 0 张卡图';
    }

    function appendItems(items) {
      const curPopup = ctx.getProject()?.settings?.chapterPopup || {};
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'bg-card card-icon-card';
        if (curPopup.iconAsset === item.iconAsset || (curPopup.cardId && curPopup.cardId === item.id)) {
          card.dataset.active = 'true';
        }
        card.innerHTML = `
          <img src="${item.thumbUrl}" alt="${escapeHtml(item.zhLabel)}" loading="lazy">
          <div class="bg-card-meta">
            <div class="bg-card-title">${escapeHtml(item.zhLabel)}</div>
            <div class="bg-card-sub">${escapeHtml(item.groupLabel || item.group)}</div>
          </div>
        `;
        card.addEventListener('click', () => {
          const project = ctx.getProject();
          const cur = project?.settings?.chapterPopup || {};
          ctx.updateChapterPopup({
            enabled: true,
            name: cur.name || project?.title || 'Chapter 1',
            cardId: item.id,
            iconAsset: item.iconAsset,
          }, `选择章节弹窗卡图 ${item.id}`);
          finishAfterPick();
        });
        frag.appendChild(card);
      }
      grid.appendChild(frag);
    }

    function renderFooter() {
      footer.innerHTML = '';
      if (loaded < total) {
        const remaining = total - loaded;
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'enza-btn compact';
        moreBtn.textContent = `继续加载（剩余 ${remaining} 张）`;
        moreBtn.addEventListener('click', () => loadPage(false));
        footer.appendChild(moreBtn);
      } else if (total > 0) {
        footer.textContent = `— 已展示全部 ${total} 张卡图 —`;
      }
    }

    async function loadPage(reset = false) {
      if (loading && !reset) return;
      const seq = reset ? ++querySeq : querySeq;
      loading = true;
      if (reset) {
        loaded = 0;
        total = 0;
        grid.innerHTML = '<div class="empty-hint" style="grid-column:1/-1">正在扫描卡图库…</div>';
        footer.innerHTML = '';
      }
      try {
        const res = await api.searchAssets({
          type: 'card_icon',
          query: searchInp.value.trim(),
          category: catSel.value,
          limit: PAGE_SIZE,
          offset: loaded,
        });
        if (seq !== querySeq) return;
        if (!categoriesPopulated && Array.isArray(res.categoryMeta) && res.categoryMeta.length) {
          categoriesPopulated = true;
          const prev = catSel.value;
          catSel.innerHTML = `<option value="all">全部分类 (${res.totalAll || res.total})</option>` +
            res.categoryMeta.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)} (${c.count})</option>`).join('');
          if ([...catSel.options].some(o => o.value === prev)) catSel.value = prev;
        }
        total = res.total || 0;
        if (reset) grid.innerHTML = '';
        if (!total) {
          grid.innerHTML = '<div class="empty-hint" style="grid-column:1/-1">未找到匹配的本地卡图素材，可直接点击右上角「上传自定义小图」</div>';
          updateHint();
          renderFooter();
          return;
        }
        appendItems(res.items || []);
        loaded += (res.items || []).length;
        updateHint();
        renderFooter();
        if (!footer.isConnected) drawerBody.appendChild(footer);
        if (!activeObserver && typeof IntersectionObserver !== 'undefined') {
          activeObserver = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting) && loaded < total && !loading) loadPage(false);
          }, { root: drawerBody, rootMargin: '220px' });
          activeObserver.observe(footer);
        }
      } catch (err) {
        if (seq !== querySeq) return;
        if (reset) renderDrawerError(grid, err, () => loadPage(true));
      } finally {
        if (seq === querySeq) loading = false;
      }
    }

    const reload = () => loadPage(true);
    let debounceTimer = null;
    searchInp.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(reload, 150);
    });
    catSel.addEventListener('change', reload);
    loadPage(true);
  }

  // ── 3f. Project-Wide Settings Drawer (Chapter Title Popup + Defaults + Stats) ──
  function openProjectSettingsDrawer({ preserveTrigger = false } = {}) {
    const project = ctx.getProject();
    if (!project) return;
    openDrawer(
      '工程设置',
      `工程级设置 — ${project.title}`,
      '以下设置作用于整个剧情工程（不同于右侧「演出精调」的逐行参数）',
      { preserveTrigger, softBackdrop: true },
    );

    const popup = project.settings?.chapterPopup || { enabled: false, name: '', catIcon: 'idol', cardId: '', iconAsset: '' };
    const iconPreviewSrc = popupIconUrl(popup);
    const hasIcon = Boolean(popup.iconAsset || popup.cardId);

    // Card 1: Chapter Title Popup
    const popupCard = document.createElement('section');
    popupCard.className = 'dialog-card';
    popupCard.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">开场章节标题弹窗</span>
        <span class="enza-dotted-rule"></span>
        <button type="button" class="enza-btn-pink compact" data-pop="test" title="在舞台左上角实际弹出一次，检查排版与动画效果">✦ 弹出测试</button>
      </div>
      <label class="popup-toggle-row">
        <input type="checkbox" data-pop="enabled" ${popup.enabled ? 'checked' : ''}>
        <span>启用开场章节标题弹窗（从第 1 行开播时在舞台左上角自动弹出）</span>
      </label>
      <label class="field">
        <span class="field-label">章节标题文字</span>
        <input type="text" data-pop="name" value="${escapeHtml(popup.name || '')}" placeholder="${escapeHtml(project.title || '输入章节标题')}">
      </label>
      <div class="field">
        <span class="field-label">剧情分类图标</span>
        <div class="combo-pills" data-pop-cats>
          ${[
            { id: 'idol', label: '偶像剧情' },
            { id: 'support', label: '支援剧情' },
            { id: 'produce', label: '培育剧情' },
            { id: 'after', label: '演出后 / 尾声' },
          ].map(c => `<button type="button" class="combo-pill" data-cat="${c.id}" ${popup.catIcon === c.id ? 'data-active="true"' : ''}>${c.label}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <span class="field-label">左侧小图（可选；留空自动切换为紧凑无图样式）</span>
        <div class="popup-icon-row">
          <div class="popup-icon-preview">
            ${iconPreviewSrc ? `<img src="${iconPreviewSrc}" alt="弹窗配图">` : '<span>无图</span>'}
          </div>
          <div class="popup-icon-meta">
            <span class="popup-icon-label">${hasIcon ? escapeHtml(popup.cardId ? `卡图 ${popup.cardId}` : popup.iconAsset.split('/').pop()) : '当前为无图紧凑模式（300~420px 居中卡片）'}</span>
            <div class="popup-icon-actions">
              <button type="button" class="enza-btn compact" data-pop="pick-icon">选卡图 / 传图</button>
              ${hasIcon ? `<button type="button" class="enza-btn compact" data-pop="clear-icon">设为无图</button>` : ''}
            </div>
          </div>
        </div>
      </div>
    `;

    popupCard.querySelector('[data-pop="enabled"]').addEventListener('change', ev => {
      const enabled = ev.target.checked;
      ctx.updateChapterPopup({
        enabled,
        ...(enabled && !popup.name ? { name: project.title || '' } : {}),
      }, enabled ? '启用开场章节弹窗' : '关闭开场章节弹窗');
      openProjectSettingsDrawer({ preserveTrigger: true });
    });

    const nameInp = popupCard.querySelector('[data-pop="name"]');
    nameInp.addEventListener('change', () => {
      ctx.updateChapterPopup({ name: nameInp.value.trim() }, '修改章节弹窗标题');
    });

    popupCard.querySelectorAll('[data-cat]').forEach(btn => {
      btn.addEventListener('click', () => {
        ctx.updateChapterPopup({ catIcon: btn.dataset.cat }, '切换章节弹窗分类');
        openProjectSettingsDrawer({ preserveTrigger: true });
      });
    });

    popupCard.querySelector('[data-pop="pick-icon"]').addEventListener('click', () => {
      openCardIconPicker({ returnToSettings: true });
    });
    popupCard.querySelector('[data-pop="clear-icon"]')?.addEventListener('click', () => {
      ctx.updateChapterPopup({ cardId: '', iconAsset: '' }, '章节弹窗设为无图');
      openProjectSettingsDrawer({ preserveTrigger: true });
    });
    popupCard.querySelector('[data-pop="test"]').addEventListener('click', () => {
      const typed = nameInp.value.trim();
      if (typed && typed !== (project.settings?.chapterPopup?.name || '')) {
        ctx.updateChapterPopup({ name: typed }, '修改章节弹窗标题');
      }
      if (window.innerWidth < 1200) closeDrawer();
      ctx.previewChapterPopup();
      ctx.toast('已在舞台左上角播放章节标题弹窗', 'ok');
    });

    // Card 2: Playback & Subtitle Defaults
    const subMode = project.settings?.previewMode || 'transCover';
    const baseWait = project.settings?.viewerAutoBaseWaitMs ?? 800;
    const playCard = document.createElement('section');
    playCard.className = 'dialog-card';
    playCard.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">播放与发布默认参数</span>
        <span class="enza-dotted-rule"></span>
      </div>
      <div class="field-grid">
        <label class="field">
          <span class="field-label">保存并预览默认字幕</span>
          <select data-set="subMode">
            <option value="transCover" ${subMode === 'transCover' ? 'selected' : ''}>双语底栏（推荐）</option>
            <option value="ja" ${subMode === 'ja' ? 'selected' : ''}>纯日文原版</option>
            <option value="cn" ${subMode === 'cn' ? 'selected' : ''}>纯中文覆盖</option>
          </select>
        </label>
        <label class="field" title="每句台词自动播完后的基础翻页等待，广播剧整轨槽位以此基准扣减">
          <span class="field-label">自动播放基础等待 (ms)</span>
          <input type="number" min="0" max="5000" step="50" data-set="baseWait" value="${baseWait}">
        </label>
      </div>
      <p>说明：修改「自动播放基础等待」后，如需重算广播剧节拍槽位，可在顶部「巡检」中点击「同步整轨计时」。</p>
    `;
    playCard.querySelector('[data-set="subMode"]').addEventListener('change', ev => {
      ctx.updateProjectSettings({ previewMode: ev.target.value }, '修改默认字幕模式');
      ctx.toast('已更新默认发布字幕模式', 'ok');
    });
    playCard.querySelector('[data-set="baseWait"]').addEventListener('change', ev => {
      const v = Math.max(0, Math.min(5000, Math.round(Number(ev.target.value) || 0)));
      ctx.updateProjectSettings({ viewerAutoBaseWaitMs: v }, `调整基础自动等待 ${v}ms`);
      ctx.toast(`基础自动等待已设为 ${v} ms`, 'ok');
    });

    // Card 3: Project Summary
    const allRows = flattenRows(project);
    const voiceCnt = Object.keys(project.media?.voice || {}).length;
    const bgmCnt = Object.keys(project.media?.bgm || {}).length;
    const seCnt = Object.keys(project.media?.se || {}).length;
    const bgCnt = Object.keys(project.media?.bg || {}).length;
    const metaCard = document.createElement('section');
    metaCard.className = 'dialog-card';
    metaCard.innerHTML = `
      <div class="enza-section-head">
        <span class="enza-capsule-tag">工程档案摘要</span>
        <span class="enza-dotted-rule"></span>
      </div>
      <div class="settings-stat-grid">
        <div class="settings-stat"><span>工程 ID</span><strong>${escapeHtml(project.id)}</strong></div>
        <div class="settings-stat"><span>当前版本</span><strong>v${project.revision || 1}</strong></div>
        <div class="settings-stat"><span>分幕 / 总行数</span><strong>${project.acts.length} 幕 · ${allRows.length} 行</strong></div>
        <div class="settings-stat"><span>角色与自制素材</span><strong>${(project.cast || []).length} 人 · 背景 ${bgCnt} / 配音 ${voiceCnt} / BGM ${bgmCnt} / SE ${seCnt}</strong></div>
      </div>
    `;

    // Card 4: Local Asset Mount Diagnostics
    const diag = ctx.getAssetDiagnostics?.();
    const diagCard = document.createElement('section');
    diagCard.className = 'dialog-card';
    if (diag) {
      const c = diag.counts || {};
      const mountsHtml = (diag.activeMounts || []).length
        ? diag.activeMounts.map(m => `<div class="diag-mount-item">${escapeHtml(m)}</div>`).join('')
        : `<div class="diag-mount-item">尚未命中本地素材目录（请通过 --assets 挂载或放入 viewer/assets/）</div>`;
      const missingHtml = !diag.coreReady && diag.missingCore?.length
        ? `<div class="side-hint-banner" style="margin-top:4px"><strong>缺少舞台必需的基础 UI / 字体：</strong>${escapeHtml(diag.missingCore.join('、'))}</div>`
        : '';
      diagCard.innerHTML = `
        <div class="enza-section-head">
          <span class="enza-capsule-tag">本地资源与挂载诊断</span>
          <span class="enza-dotted-rule"></span>
          <span class="cue-tag ${diag.coreReady ? 'voice' : 'warn'}">${diag.coreReady ? '✓ 核心 UI 就绪' : '⚠ 缺核心 UI'}</span>
        </div>
        <p>已扫描：背景 ${c.bg ?? 0} · 立绘 ${c.spine ?? 0} · 配乐 ${c.bgm ?? 0} · 音效 ${c.se ?? 0} · 叠加层 ${c.fg ?? 0} · 会话框 ${c.textFrame ?? 0} · 卡图 ${c.cardIcon ?? 0}</p>
        ${missingHtml}
        <div class="diag-mount-list">${mountsHtml}</div>
      `;
    } else {
      diagCard.innerHTML = `
        <div class="enza-section-head">
          <span class="enza-capsule-tag">本地资源与挂载诊断</span>
          <span class="enza-dotted-rule"></span>
        </div>
        <p>正在读取本地素材挂载状态…</p>
      `;
    }

    drawerBody.append(popupCard, playCard, metaCard, diagCard);
  }

  // ── 4. Lint Health Drawer ──────────────────────────────────
  async function openLintDrawer({ preserveTrigger = false } = {}) {
    openDrawer('质量巡检', '剧情质量巡检', '检测缺失资源、整轨偏移、退场残留、句尾句号、中文换行与口型风险', { preserveTrigger });
    const report = await ctx.runLint();

    const actions = document.createElement('div');
    actions.className = 'dialog-row';
    actions.innerHTML = `
      <span class="cue-tag ${report.errorCount ? 'err' : 'voice'}">错误 ${report.errorCount}</span>
      <span class="cue-tag ${report.warningCount ? 'warn' : ''}">警告 ${report.warningCount}</span>
      <button type="button" class="enza-btn compact" data-fix="timing">同步整轨计时</button>
      <button type="button" class="enza-btn compact" data-fix="periods">一键去句末句号</button>
      <button type="button" class="enza-btn compact" data-fix="cn-newlines">整理中文换行</button>
    `;
    actions.addEventListener('click', ev => {
      const f = ev.target.closest('button[data-fix]')?.dataset.fix;
      if (f === 'timing') { ctx.syncProjectTiming(); openLintDrawer({ preserveTrigger: true }); }
      else if (f === 'periods') { ctx.stripProjectPeriods(); openLintDrawer({ preserveTrigger: true }); }
      else if (f === 'cn-newlines') { ctx.stripProjectCnNewlines(); openLintDrawer({ preserveTrigger: true }); }
    });
    drawerBody.appendChild(actions);

    if (!report.issues.length) {
      drawerBody.insertAdjacentHTML('beforeend', `<div class="empty-hint">未发现错误或警告，可以直接发布到独立 Viewer 预览。</div>`);
      return;
    }

    const list = document.createElement('div');
    list.className = 'asset-list';
    for (const iss of report.issues) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'issue-card';
      btn.dataset.severity = iss.severity;
      btn.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px">
          <span class="cue-tag ${iss.severity === 'error' ? 'err' : 'warn'}">${iss.severity === 'error' ? '错误' : '警告'}</span>
          <strong>${iss.flatIndex != null ? `第 ${iss.flatIndex + 1} 行` : '全剧'}</strong>
          <span style="font-size:11px;color:var(--enza-ink-muted)">${escapeHtml(LINT_CODE_LABELS[iss.code] || iss.code)}</span>
        </div>
        <div>${escapeHtml(iss.message)}</div>
        ${iss.hint ? `<div style="font-size:11px;color:var(--enza-ink-muted)">建议：${escapeHtml(iss.hint)}</div>` : ''}
      `;
      btn.addEventListener('click', () => {
        if (iss.uid) ctx.selectRowByUid(iss.uid, { scroll: true });
        closeDrawer();
      });
      list.appendChild(btn);
    }
    drawerBody.appendChild(list);
  }

  // ── 5. Snapshots Drawer (Localized Labels + Restore Confirmation) ──
  async function openSnapshotsDrawer({ preserveTrigger = false } = {}) {
    const project = ctx.getProject();
    openDrawer('快照管理', '版本快照与回滚', `当前工程版本 v${project.revision}（每次保存、发布与外部协作写入均自动留档）`, { preserveTrigger });

    const createRow = document.createElement('div');
    createRow.className = 'dialog-row';
    createRow.innerHTML = `
      <input type="text" placeholder="输入快照说明，例如：精修完第二幕走位" value="">
      <button type="button" class="enza-btn-pink compact">创建快照</button>
    `;
    const reasonInput = createRow.querySelector('input');
    createRow.querySelector('button').addEventListener('click', async () => {
      try {
        if (ctx.isDirty()) await ctx.saveCurrentProject({ reason: reasonInput.value.trim() || 'manual-checkpoint' });
        else await api.createSnapshot(project.id, reasonInput.value.trim() || 'manual');
        ctx.toast('快照已创建', 'ok');
        openSnapshotsDrawer({ preserveTrigger: true });
      } catch (err) {
        ctx.toast(`创建快照失败：${err.message}`, 'error');
      }
    });
    drawerBody.appendChild(createRow);

    const list = document.createElement('div');
    list.className = 'asset-list';
    list.innerHTML = `<div class="empty-hint">正在读取快照历史…</div>`;
    drawerBody.appendChild(list);

    try {
      const res = await api.listSnapshots(project.id);
      list.innerHTML = '';
      if (!res.snapshots?.length) {
        list.innerHTML = `<div class="empty-hint">暂无历史快照，首次保存后会自动生成。</div>`;
        return;
      }
      for (const snap of res.snapshots) {
        const item = document.createElement('div');
        item.className = 'asset-list-item';
        const timeStr = snap.createdAt ? new Date(snap.createdAt).toLocaleString('zh-CN') : '';
        const reasonLabel = SNAPSHOT_REASON_LABELS[snap.reason] || snap.reason || '自动保存';
        const authorLabel = SNAPSHOT_AUTHOR_LABELS[snap.author] || snap.author || '网页工作台';
        item.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">v${snap.revision} · ${escapeHtml(reasonLabel)}</div>
            <div class="asset-item-sub">${escapeHtml(timeStr)} · 来源 ${escapeHtml(authorLabel)} · ${snap.rowCount ?? '?'} 行</div>
          </div>
          <button type="button" class="enza-btn compact">恢复此版本</button>
        `;
        item.querySelector('button').addEventListener('click', async () => {
          if (ctx.isDirty()) {
            if (!(await ctx.confirmDiscardUnsaved(`恢复到版本 v${snap.revision}`))) return;
          } else {
            const ok = await openConfirmDialog({
              tag: '快照回滚',
              title: `恢复到版本 v${snap.revision}？`,
              message: `即将恢复到「v${snap.revision} · ${reasonLabel}」。`,
              detail: '恢复前系统会自动为当前版本留档，随时可以切回。',
              confirmText: '确认恢复',
            });
            if (!ok) return;
          }
          try {
            const restored = await api.restoreSnapshot(project.id, snap.snapshotId);
            ctx.loadProjectObject(restored.project, { resetHistory: true });
            ctx.toast(`已恢复到 v${snap.revision}（新版本 v${restored.project.revision}）`, 'ok');
            closeDrawer();
          } catch (err) {
            ctx.toast(`恢复失败：${err.message}`, 'error');
          }
        });
        list.appendChild(item);
      }
    } catch (err) {
      list.innerHTML = `<div class="empty-hint">读取失败：${escapeHtml(err.message)}</div>`;
    }
  }

  // ── 6. Import / New Project / Batch Tools Modal ────────────
  function openImportDialog() {
    openDialog('导入、新建与批量工具');

    const scpackCard = document.createElement('div');
    scpackCard.className = 'dialog-card';
    scpackCard.innerHTML = `
      <h3>导入 .scpack 工程目录（自动无损转码语音 / BGM / SE）</h3>
      <p>支持直接导入旧版 .scpack 目录，保留全部分幕、角色表、单次 BGM 与整轨对齐信息。</p>
      <div class="dialog-row">
        <input type="text" id="inp-scpack-path" placeholder="输入本地 .scpack 目录路径，如 D:\\stories\\demo.scpack">
        <button type="button" class="enza-btn-pink compact" id="btn-do-scpack">导入 .scpack</button>
      </div>
    `;
    const scpackInp = scpackCard.querySelector('#inp-scpack-path');
    scpackCard.querySelector('#btn-do-scpack').addEventListener('click', async () => {
      const dir = scpackInp.value.trim();
      if (!dir) return ctx.toast('请输入 .scpack 目录路径', 'error');
      if (!(await ctx.confirmDiscardUnsaved('导入新的 .scpack 工程'))) return;
      const btn = scpackCard.querySelector('#btn-do-scpack');
      btn.disabled = true;
      btn.textContent = '导入转码中…';
      try {
        const res = await api.createProject({ scpackDir: dir, groupByBeat: true });
        await ctx.refreshProjectList();
        ctx.loadProjectObject(res.project, { resetHistory: true });
        ctx.toast(`已导入《${res.project.title}》`, 'ok');
        closeDialog();
      } catch (err) {
        ctx.toast(`导入失败：${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '导入 .scpack';
      }
    });

    const jsonCard = document.createElement('div');
    jsonCard.className = 'dialog-card';
    jsonCard.innerHTML = `
      <h3>导入标准 Viewer 剧情 JSON</h3>
      <p>从本地选择官方或自制剧情数组 JSON 文件。</p>
      <div class="dialog-row file-pick-row">
        <label class="enza-btn compact" style="cursor:pointer">
          选择 JSON 文件
          <input type="file" accept=".json,application/json" hidden>
        </label>
        <span class="file-pick-name" data-json-name>尚未选择文件</span>
      </div>
    `;
    jsonCard.querySelector('input').addEventListener('change', async ev => {
      const file = ev.target.files?.[0];
      if (!file) return;
      jsonCard.querySelector('[data-json-name]').textContent = file.name;
      if (!(await ctx.confirmDiscardUnsaved('导入剧情 JSON'))) { ev.target.value = ''; return; }
      try {
        const scenario = JSON.parse(await file.text());
        const title = file.name.replace(/\.json$/i, '');
        const res = await api.createProject({ scenario, title });
        await ctx.refreshProjectList();
        ctx.loadProjectObject(res.project, { resetHistory: true });
        ctx.toast(`已导入 JSON：《${res.project.title}》`, 'ok');
        closeDialog();
      } catch (err) {
        ctx.toast(`JSON 导入失败：${err.message}`, 'error');
      }
    });

    const newCard = document.createElement('div');
    newCard.className = 'dialog-card';
    newCard.innerHTML = `
      <h3>新建空白剧情工程</h3>
      <div class="dialog-row">
        <input type="text" id="inp-new-title" placeholder="输入作品标题" value="新剧情作品">
        <button type="button" class="enza-btn compact" id="btn-do-new">创建工程</button>
      </div>
    `;
    newCard.querySelector('#btn-do-new').addEventListener('click', async () => {
      const title = newCard.querySelector('#inp-new-title').value.trim() || '未命名作品';
      if (!(await ctx.confirmDiscardUnsaved(`新建空白工程《${title}》`))) return;
      try {
        const res = await api.createProject({ title });
        await ctx.refreshProjectList();
        ctx.loadProjectObject(res.project, { resetHistory: true });
        ctx.toast(`已创建《${title}》`, 'ok');
        closeDialog();
      } catch (err) {
        ctx.toast(`创建失败：${err.message}`, 'error');
      }
    });

    const batchVoiceCard = document.createElement('div');
    batchVoiceCard.className = 'dialog-card';
    batchVoiceCard.innerHTML = `
      <h3>批量匹配配音（当前工程）</h3>
      <p>一次选择多条语音文件，按文件名自然排序自动绑定到当前幕或全剧台词（支持 WAV/FLAC/MP3/M4A 自动转码，可单步撤销）。</p>
      <div class="dialog-row" style="justify-content:flex-end">
        <button type="button" class="enza-btn compact" id="btn-open-batch-voice">打开批量配音工具 →</button>
      </div>
    `;
    batchVoiceCard.querySelector('#btn-open-batch-voice').addEventListener('click', () => openBatchVoiceDialog());

    dialogBody.append(scpackCard, jsonCard, newCard, batchVoiceCard);
  }

  // ── 7. Batch Voice Matching Dialog (Act OR Full Story + Single Atomic Undo) ──
  function openBatchVoiceDialog() {
    const project = ctx.getProject();
    if (!project) return;
    const act = project.acts.find(a => a.id === ctx.getActiveActId()) || project.acts[0];
    const allRows = flattenRows(project).map(e => e.row);
    let scope = 'act'; // 'act' | 'all'
    openDialog('批量匹配配音');

    const card = document.createElement('div');
    card.className = 'dialog-card';
    card.innerHTML = `
      <p>选择多条语音文件，按文件名自然排序依次匹配目标范围的台词行（支持 WAV/FLAC/MP3/M4A 自动转码，合并为单次撤销记录）。</p>
      <div class="picker-chips" data-bv-scope>
        <button type="button" class="picker-chip" data-scope="act" aria-pressed="true">仅当前幕：${escapeHtml(act.name)}（${act.rows.length} 行）</button>
        <button type="button" class="picker-chip" data-scope="all" aria-pressed="false">全剧全部幕（${allRows.length} 行）</button>
      </div>
      <div class="dialog-row file-pick-row">
        <label class="enza-btn compact" style="cursor:pointer">
          选择多条语音文件
          <input type="file" accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg" multiple hidden>
        </label>
        <span class="file-pick-name" data-bv-count>尚未选择音频（支持多选）</span>
      </div>
      <div id="batch-preview" class="asset-list"></div>
      <div class="dialog-row" style="justify-content:flex-end">
        <button type="button" class="enza-btn-pink compact" id="btn-apply-batch" disabled>开始转码并绑定</button>
      </div>
    `;
    const fileInput = card.querySelector('input[type="file"]');
    const previewEl = card.querySelector('#batch-preview');
    const applyBtn = card.querySelector('#btn-apply-batch');
    let matches = [];

    const recomputeMatches = () => {
      const files = [...(fileInput.files || [])];
      const cntEl = card.querySelector('[data-bv-count]');
      if (cntEl) cntEl.textContent = files.length ? `已选 ${files.length} 个音频文件` : '尚未选择音频（支持多选）';
      const targetRows = scope === 'all' ? allRows : act.rows;
      matches = batchVoiceMatches(targetRows, files);
      previewEl.innerHTML = '';
      for (const m of matches) {
        const rowObj = m.rowIndex != null ? targetRows[m.rowIndex] : null;
        const item = document.createElement('div');
        item.className = 'asset-list-item';
        item.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">${escapeHtml(m.file.name)}</div>
            <div class="asset-item-sub">${rowObj ? `→ 第 ${m.rowIndex + 1} 行：${escapeHtml((rowObj.text || '').slice(0, 26))}` : '→ 未匹配（超出有台词行数）'}</div>
          </div>
        `;
        previewEl.appendChild(item);
      }
      applyBtn.disabled = !matches.some(m => m.uid);
    };

    card.querySelectorAll('[data-scope]').forEach(btn => {
      btn.addEventListener('click', () => {
        scope = btn.dataset.scope;
        card.querySelectorAll('[data-scope]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        recomputeMatches();
      });
    });

    fileInput.addEventListener('change', recomputeMatches);

    applyBtn.addEventListener('click', async () => {
      const valid = matches.filter(m => m.uid);
      if (!valid.length) return;
      applyBtn.disabled = true;
      const updates = [];
      let idx = 0;
      for (const m of valid) {
        idx += 1;
        applyBtn.textContent = `转码上传 ${idx}/${valid.length}…`;
        try {
          const res = await api.uploadMedia(project.id, 'voice', m.file);
          ctx.registerProjectMedia('voice', res.id, { title: res.title, durationMs: res.durationMs });
          updates.push({ uid: m.uid, patch: { voice: res.id } });
        } catch (err) {
          ctx.toast(`${m.file.name} 导入失败：${err.message}`, 'error');
        }
      }
      if (updates.length) {
        ctx.batchUpdateEntries(updates, `批量匹配配音 (${updates.length} 行)`);
        ctx.toast(`批量配音完成，已绑定 ${updates.length} 行`, 'ok');
      }
      closeDialog();
    });

    dialogBody.appendChild(card);
  }

  return {
    openPicker: (type, opts = {}) => {
      if (type === 'bg') return openBgPicker();
      if (type === 'bgm' || type === 'se') return openAudioPicker(type);
      if (type === 'spine') return openSpinePicker();
      if (type === 'text_frame') return openTextFramePicker(opts);
      if (type === 'fg' || type === 'middleFg') return openFgPicker(type);
      if (type === 'card_icon') return openCardIconPicker(opts);
    },
    openProjectSettingsDrawer,
    openLintDrawer,
    openSnapshotsDrawer,
    openImportDialog,
    openBatchVoiceDialog,
    openConfirmDialog,
    closeAll: () => {
      settleConfirm(false);
      closeDrawer();
      closeDialog();
    },
    isAnyOpen: () => !drawer.hidden || dialog.open || Boolean(confirmDialogEl?.open) || Boolean(document.getElementById('conflict-dialog')?.open),
  };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
