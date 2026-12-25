import { batchVoiceMatches } from '/core/schema.mjs';
import { computeStageStateAt } from '/core/scenario-model.mjs';
import { api, audition, bgThumbUrl, fgThumbUrl, formatMs, mediaAudioUrl } from '/web/api.mjs';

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

  let lastTriggerEl = null;
  let activeObserver = null;

  function disconnectObserver() {
    if (activeObserver) {
      activeObserver.disconnect();
      activeObserver = null;
    }
  }

  function openDrawer(tag, title, subtitle) {
    disconnectObserver();
    lastTriggerEl = document.activeElement;
    if (drawerTag) drawerTag.textContent = tag || '283 素材库';
    drawerTitle.textContent = title;
    drawerSub.textContent = subtitle || '';
    drawerBody.innerHTML = '';
    drawerBody.scrollTop = 0;
    backdrop.hidden = false;
    drawer.hidden = false;
    btnDrawerClose.focus();
  }

  function closeDrawer() {
    if (drawer.hidden) return;
    disconnectObserver();
    drawer.hidden = true;
    backdrop.hidden = true;
    audition.stop();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') lastTriggerEl.focus();
  }

  function openDialog(title) {
    lastTriggerEl = document.activeElement;
    dialogTitle.textContent = title;
    dialogBody.innerHTML = '';
    if (!dialog.open) dialog.showModal();
  }

  function closeDialog() {
    if (dialog.open) dialog.close();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') lastTriggerEl.focus();
  }

  btnDrawerClose.addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);
  btnDialogClose.addEventListener('click', closeDialog);

  function renderDrawerError(container, err, retryFn) {
    const isOffline = /fetch|network|refused/i.test(String(err?.message || ''));
    container.innerHTML = `
      <div class="drawer-error-box">
        <strong>${isOffline ? '无法连接本地 Studio 后端 (127.0.0.1:18897)' : '素材库加载失败'}</strong>
        <span>${isOffline ? '本地服务可能已关闭或重启，请确认已运行 start-studio.bat 后重试。' : escapeHtml(err?.message || '未知错误')}</span>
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

  // ── 1. Visual BG Picker (Chinese Categories + Infinite Scroll All 1,119) ──
  async function openBgPicker() {
    openDrawer('背景素材', '选择场景背景', '支持中文分类、昼夜时段与语义检索，向下滚动自动加载全部');
    const PAGE_SIZE = 48;
    let query = '';
    let category = 'all';
    let timeOfDay = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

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
    drawerBody.append(controls, todBar, catBar, metaBar, grid, sentinel);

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
      const currentBg = ctx.getSelectedRow()?.bg;
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const card = document.createElement('div');
        card.className = 'bg-card';
        if (currentBg === item.id) card.dataset.active = 'true';
        const todText = { day: '白天', sunset: '黄昏', night: '夜晚' }[item.timeOfDay] || '';
        card.innerHTML = `
          <img src="${bgThumbUrl(item.id)}" alt="${escapeHtml(item.zhLabel)}" loading="lazy">
          <div class="bg-card-meta">
            <span class="bg-card-title">${escapeHtml(item.zhLabel)}</span>
            <span class="bg-card-sub">${escapeHtml(item.id)}${todText ? ` · ${todText}` : ''}</span>
            ${item.variants?.length ? `<div class="combo-pills"></div>` : ''}
          </div>
        `;
        card.addEventListener('click', ev => {
          if (ev.target.closest('button[data-var]')) return;
          ctx.patchSelectedRow({ bg: item.id }, `切换背景 ${item.zhLabel}`);
          closeDrawer();
        });
        if (item.variants?.length) {
          const vWrap = card.querySelector('.combo-pills');
          for (const vid of item.variants.slice(0, 4)) {
            const vb = document.createElement('button');
            vb.type = 'button';
            vb.className = 'combo-pill';
            vb.dataset.var = vid;
            vb.textContent = `变体 ${vid.slice(-4)}`;
            vb.addEventListener('click', ev => {
              ev.stopPropagation();
              ctx.patchSelectedRow({ bg: vid }, `切换背景变体 ${vid}`);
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
        const res = await api.searchAssets({ type: 'bg', query, category, timeOfDay, limit: batchLimit, offset });
        if (mySeq !== reqSeq) return;
        ctx.cacheAssetLabels({ bg: res.items });
        if (!filtersBuilt && res.categoryMeta) {
          filtersBuilt = true;
          renderChipBars(res.categoryMeta, res.timeOfDayMeta || [], res.totalAll || res.total);
        }
        total = res.total;
        offset += res.items.length;
        if (reset && !res.items.length) {
          grid.innerHTML = `<div class="empty-hint" style="grid-column:1/-1">没有匹配的背景，试试切换分类或放宽关键词。</div>`;
        } else {
          appendBgCards(res.items);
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

  // ── 2. Semantic BGM / SE Picker + Upload (Infinite Scroll All) ──
  async function openAudioPicker(kind) {
    const isBgm = kind === 'bgm';
    openDrawer(isBgm ? '配乐 BGM' : '音效 SE', isBgm ? '配乐 BGM 库与上传' : '音效 SE 库与上传', '工程自制音频置顶，支持中文分类与下拉加载全部');
    const project = ctx.getProject();
    const PAGE_SIZE = 50;
    let query = '';
    let filterVal = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

    const uploadStrip = document.createElement('div');
    uploadStrip.className = 'voice-dropzone';
    uploadStrip.innerHTML = `
      <span>上传自制${isBgm ? '配乐 / 广播整轨' : '音效'}（自动转 M4A 并记入工程）</span>
      <button type="button" class="enza-btn compact">选择本地音频</button>
      <input type="file" accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg" hidden>
    `;
    const fileInput = uploadStrip.querySelector('input');
    uploadStrip.querySelector('button').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file || !project) return;
      try {
        ctx.toast(`正在转码 ${file.name}…`);
        const res = await api.uploadMedia(project.id, kind, file);
        ctx.registerProjectMedia(kind, res.id, { title: res.title, durationMs: res.durationMs, ...(isBgm ? { once: true } : {}) });
        if (isBgm) ctx.patchSelectedRow({ bgm: res.id, bgmLoop: false }, `绑定自制 BGM ${res.title}`);
        else ctx.patchSelectedRow({ se: res.id }, `绑定自制音效 ${res.title}`);
        ctx.toast(`已上传并应用 (${formatMs(res.durationMs)})`, 'ok');
        closeDrawer();
      } catch (err) {
        ctx.toast(`上传失败：${err.message}`, 'error');
      }
    });

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `
      <input type="search" placeholder="${isBgm ? '搜索情绪或曲目，例如：日常、温馨、紧张、广播…' : '搜索音效，例如：开门、脚步、钟声、掌声、电话…'}">
      <select aria-label="筛选分类"><option value="all">${isBgm ? '全部情绪' : '全部分类'}</option></select>
    `;
    const list = document.createElement('div');
    list.className = 'asset-list';
    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在加载音频素材库…';
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(uploadStrip, controls, info, list, sentinel);

    const searchInput = controls.querySelector('input');
    const filterSel = controls.querySelector('select');
    searchInput.focus();

    let populated = false;
    const appendAudioRows = items => {
      const currentVal = ctx.getSelectedRow()?.[kind];
      const frag = document.createDocumentFragment();
      for (const item of items) {
        const el = document.createElement('div');
        el.className = 'asset-list-item';
        if (currentVal === item.id) el.dataset.active = 'true';
        const audKey = `${kind}:${item.id}`;
        const playing = audition.activeKey === audKey;
        const subParts = [item.id];
        if (item.custom) subParts.push('工程自制');
        if (item.emotion && item.emotion !== 'unknown') subParts.push(item.emotion);
        if (item.category) subParts.push(item.category);
        if (item.seconds != null) subParts.push(`${item.seconds}s`);
        if (item.durationMs != null) subParts.push(formatMs(item.durationMs));
        const srcBadge = !isBgm && !item.custom && item.sourceLabel
          ? `<span class="se-source-tag" data-src="${escapeHtml(item.status || 'unclassified')}">${escapeHtml(item.sourceLabel)}</span>`
          : '';
        el.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">${escapeHtml(item.zhLabel)}${srcBadge}</div>
            <div class="asset-item-sub">${escapeHtml(subParts.join(' · '))}</div>
          </div>
          <div class="asset-item-actions">
            ${!isBgm && !item.custom ? `<button type="button" class="enza-btn compact" data-a="rename" title="试听后手动修正中文标注并持久保存">改名</button>` : ''}
            <button type="button" class="enza-btn compact ${playing ? 'active' : ''}" data-a="play" data-aud-key="${escapeHtml(audKey)}">${playing ? '停止' : '试听'}</button>
            <button type="button" class="enza-btn-pink compact" data-a="apply">应用</button>
          </div>
        `;
        el.querySelector('[data-a="rename"]')?.addEventListener('click', async () => {
          const next = window.prompt(`修正音效 ${item.id} 的中文标注（留空可恢复默认）：`, item.zhLabel);
          if (next === null) return;
          try {
            await api.saveCustomSeLabel(item.id, { label: next.trim(), category: item.category !== '未分类' ? item.category : '人工修正' });
            ctx.toast(next.trim() ? `已保存 SE ${item.id} 标注：${next.trim()}` : `已重置 SE ${item.id} 自定义标注`, 'ok');
            loadPage(true);
          } catch (err) {
            ctx.toast(`保存失败：${err.message}`, 'error');
          }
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
            const patch = { bgm: item.id };
            if (item.once) patch.bgmLoop = false;
            ctx.patchSelectedRow(patch, `切换配乐 ${item.zhLabel}`);
          } else {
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
        const params = { type: kind, query, projectId: project?.id || '', limit: PAGE_SIZE, offset };
        if (isBgm) params.emotion = filterVal;
        else params.category = filterVal;
        const res = await api.searchAssets(params);
        if (mySeq !== reqSeq) return;
        if (isBgm) ctx.cacheAssetLabels({ bgm: res.items });

        if (!populated) {
          populated = true;
          const metas = isBgm ? (res.emotionMeta || []) : (res.categoryMeta || []);
          for (const m of metas) {
            const el = document.createElement('option');
            el.value = m.id;
            el.textContent = `${m.label} (${m.count})`;
            filterSel.appendChild(el);
          }
        }
        total = res.total;
        offset += res.items.length;
        if (reset && !res.items.length) {
          list.innerHTML = `<div class="empty-hint">没有匹配的${isBgm ? '配乐' : '音效'}，试试其他关键词。</div>`;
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
    await loadPage(true);
  }

  // ── 3. Spine Character & Outfit Picker (Infinite Scroll All) ──
  async function openSpinePicker() {
    openDrawer('Spine 立绘', '选择角色立绘与服装', '选择后将自动写入本行并登记到工程角色表，下拉加载全部');
    const project = ctx.getProject();
    const PAGE_SIZE = 50;
    let query = '';
    let category = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

    if (project?.cast?.length) {
      const castSection = document.createElement('div');
      castSection.className = 'dialog-card';
      castSection.innerHTML = `<h3>当前工程已登记角色</h3><div class="combo-pills"></div>`;
      const pills = castSection.querySelector('.combo-pills');
      for (const m of project.cast) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'combo-pill';
        b.textContent = `${m.speaker} (${m.charId})`;
        b.addEventListener('click', () => {
          ctx.patchSelectedRow({
            charLabel: m.charLabel,
            charType: m.charType,
            charCategory: m.charCategory || 'stand',
            charId: m.charId,
            charPosition: ctx.getSelectedRow()?.charPosition || { x: 568, y: 640, order: 0 },
          }, `切换角色 ${m.speaker}`);
          closeDrawer();
        });
        pills.appendChild(b);
      }
      drawerBody.appendChild(castSection);
    }

    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `
      <input type="search" placeholder="搜索偶像或服装，例如：真乃、にちか、叶月、社长、私服…">
      <select aria-label="服装分组">
        <option value="all">全部立绘</option>
        <option value="casual">私服</option>
        <option value="uniform">制服</option>
        <option value="stage">演出服</option>
        <option value="sub">事务所配角</option>
      </select>
    `;
    const list = document.createElement('div');
    list.className = 'asset-list';
    const info = document.createElement('div');
    info.className = 'picker-meta-bar';
    info.textContent = '正在加载 Spine 立绘库…';
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(controls, info, list, sentinel);

    const searchInput = controls.querySelector('input');
    const catSel = controls.querySelector('select');
    searchInput.focus();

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
        const res = await api.searchAssets({ type: 'spine', query, category, limit: PAGE_SIZE, offset });
        if (mySeq !== reqSeq) return;
        total = res.total;
        offset += res.items.length;
        const frag = document.createDocumentFragment();
        for (const item of res.items) {
          const el = document.createElement('div');
          el.className = 'asset-list-item';
          el.innerHTML = `
            <div class="asset-item-main">
              <div class="asset-item-title">${escapeHtml(item.idolName)} — ${escapeHtml(item.label)}</div>
              <div class="asset-item-sub">${escapeHtml(item.key)}</div>
            </div>
            <button type="button" class="enza-btn-pink compact">使用此立绘</button>
          `;
          el.querySelector('button').addEventListener('click', () => {
            const charLabel = item.charKey || item.id;
            ctx.upsertCastMember({
              charLabel,
              speaker: item.idolName,
              nameZh: item.idolName,
              charType: item.type,
              charCategory: item.category,
              charId: item.id,
            });
            ctx.patchSelectedRow({
              charLabel,
              charType: item.type,
              charCategory: item.category,
              charId: item.id,
              charPosition: ctx.getSelectedRow()?.charPosition || { x: 568, y: 640, order: 0 },
            }, `选择立绘 ${item.idolName}`);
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

  // ── 3b. All 38 Authentic enza Dialogue Frames Gallery ──────
  async function openTextFramePicker() {
    openDrawer('会话框样式', '原版 enza 会话框色库', '涵盖本地全部经典框、左置剪影框与活动主题装饰框，点击即时生效并自动打包发布');
    const info = document.createElement('div');
    info.style.cssText = 'font-size:11.5px;color:var(--enza-ink-muted);font-weight:700';
    info.textContent = '正在读取会话框贴图库…';
    const content = document.createElement('div');
    content.style.cssText = 'display:flex;flex-direction:column;gap:14px';
    const controls = document.createElement('div');
    controls.className = 'picker-controls';
    controls.innerHTML = `<input type="search" placeholder="搜索会话框编号、颜色或主题，如：淡粉、剪影、羽翼、圣诞、涂鸦…">`;
    drawerBody.append(controls, info, content);
    const searchInput = controls.querySelector('input');
    let query = '';

    const load = async () => {
      try {
        const res = await api.searchAssets({ type: 'text_frame', query, limit: 100 });
        ctx.cacheAssetLabels({ textFrame: res.items });
        const cur = ctx.getSelectedRow()?.textFrame || '001';
        info.textContent = query
          ? `共匹配 ${res.total} / ${res.totalAll || res.total} 种会话框（当前：${cur}）`
          : `共 ${res.total} 种实景会话框样式 + 隐藏框（当前：${cur}）`;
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
            offCard.addEventListener('click', () => {
              ctx.patchSelectedRow({ textFrame: 'off' }, '隐藏会话框');
              closeDrawer();
            });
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
            card.addEventListener('click', () => {
              ctx.patchSelectedRow({ textFrame: item.id }, `切换会话框 ${item.id}`);
              closeDrawer();
            });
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
  async function openFgPicker() {
    openDrawer('前景 / 叠加层', '前景、滤镜与取景框叠加层', '支持回忆滤镜、摄像机取景框、电影黑边、车窗/桌面物件与光效粒子，预览自动叠在当前实景上');
    const PAGE_SIZE = 36;
    const row = ctx.getSelectedRow() || {};
    let targetLayer = row.middleFg && !row.fg ? 'middleFg' : 'fg';
    let useFade = true;
    let query = '';
    let category = 'all';
    let offset = 0;
    let total = 0;
    let loading = false;
    let reqSeq = 0;

    // Layer target & fade controls
    const modeCard = document.createElement('div');
    modeCard.className = 'dialog-card';
    modeCard.innerHTML = `
      <div class="dialog-row" style="justify-content:space-between">
        <div class="picker-chips" data-layer-chips>
          <button type="button" class="picker-chip" data-layer="fg" aria-pressed="${String(targetLayer === 'fg')}">前景层（盖住背景与人物）</button>
          <button type="button" class="picker-chip" data-layer="middleFg" aria-pressed="${String(targetLayer === 'middleFg')}">中景层（仅叠加背景，人物不变色）</button>
        </div>
      </div>
      <div class="dialog-row" style="justify-content:space-between">
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer">
          <input type="checkbox" data-fade checked style="accent-color:#eb3885">
          <span>启用 1 秒淡入过渡</span>
        </label>
        <div style="display:flex;gap:5px">
          <button type="button" class="enza-btn compact" data-off="fg">关闭前景层</button>
          <button type="button" class="enza-btn compact" data-off="middleFg">关闭中景层</button>
        </div>
      </div>
    `;
    modeCard.querySelectorAll('[data-layer]').forEach(btn => {
      btn.addEventListener('click', () => {
        targetLayer = btn.dataset.layer;
        modeCard.querySelectorAll('[data-layer]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      });
    });
    modeCard.querySelector('[data-fade]').addEventListener('change', ev => { useFade = ev.target.checked; });
    modeCard.querySelectorAll('[data-off]').forEach(btn => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.off;
        ctx.patchSelectedRow({ [k]: 'off', [`${k}Effect`]: undefined, [`${k}EffectTime`]: undefined }, `关闭 ${k}`);
        closeDrawer();
      });
    });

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
    const sentinel = document.createElement('div');
    sentinel.className = 'load-more-sentinel';
    drawerBody.append(modeCard, controls, catBar, info, grid, sentinel);

    const searchInput = controls.querySelector('input');
    const curProj = ctx.getProject();
    const curSnapBg = curProj ? computeStageStateAt(curProj, ctx.getSelectedFlatIndex())?.bg : null;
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
        const activeId = ctx.getSelectedRow()?.[targetLayer];
        const frag = document.createDocumentFragment();
        for (const item of res.items) {
          const card = document.createElement('div');
          card.className = 'bg-card';
          if (activeId === item.id) card.dataset.active = 'true';
          card.innerHTML = `
            <div class="fg-preview-stack">
              <img src="${previewBackdrop}" alt="" loading="lazy">
              <img class="fg-layer-img" src="${fgThumbUrl(item.id)}" alt="${escapeHtml(item.zhLabel)}" loading="lazy">
            </div>
            <div class="bg-card-meta">
              <span class="bg-card-title">${escapeHtml(item.zhLabel)}</span>
              <span class="bg-card-sub">${escapeHtml(item.desc)}</span>
            </div>
          `;
          card.addEventListener('click', () => {
            const patch = { [targetLayer]: item.id };
            if (useFade) {
              patch[`${targetLayer}Effect`] = 'fade';
              patch[`${targetLayer}EffectTime`] = 1000;
            }
            ctx.patchSelectedRow(patch, `套用${targetLayer === 'fg' ? '前景' : '中景'}叠加层 ${item.id}`);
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
  function openCardIconPicker() {
    openDrawer('章节弹窗', '选择开场章节弹窗卡图', '支持按偶像名/卡号检索、无限滚动浏览，或直接上传自定义方形小图');
    const toolbar = document.createElement('div');
    toolbar.className = 'drawer-toolbar';
    toolbar.innerHTML = `
      <input type="search" placeholder="搜偶像名（如 真乃 / にちか / めぐる / 円香）或卡号…">
      <select class="enza-select">
        <option value="all">全部分类</option>
      </select>
      <label class="enza-btn-pink compact" style="cursor:pointer">
        上传自定义小图
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden>
      </label>
      <span class="drawer-count-hint" style="font-size:11px;color:var(--enza-ink-muted)"></span>
    `;
    const grid = document.createElement('div');
    grid.className = 'bg-grid card-icon-grid';
    drawerBody.append(toolbar, grid);

    const searchInp = toolbar.querySelector('input[type="search"]');
    const catSel = toolbar.querySelector('select');
    const fileInp = toolbar.querySelector('input[type="file"]');
    const countHint = toolbar.querySelector('.drawer-count-hint');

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
        closeDrawer();
        setTimeout(() => ctx.previewChapterPopup(), 120);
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
    footer.className = 'drawer-load-more';

    function updateHint() {
      countHint.textContent = total ? `已加载 ${loaded} / ${total} 张（继续下拉自动加载）` : '';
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
          closeDrawer();
          setTimeout(() => ctx.previewChapterPopup(), 120);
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
        footer.innerHTML = `<span class="drawer-end-hint">已展示全部 ${total} 张卡图</span>`;
      }
    }

    async function loadPage(reset = false) {
      if (loading && !reset) return;
      const seq = reset ? ++querySeq : querySeq;
      loading = true;
      if (reset) {
        loaded = 0;
        total = 0;
        grid.innerHTML = '<div class="empty-hint">正在扫描卡图库…</div>';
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
          grid.innerHTML = '<div class="empty-hint">未找到本地卡图素材，可直接点击右上角「上传自定义小图」</div>';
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

  // ── 4. Lint Health Drawer ──────────────────────────────────
  async function openLintDrawer() {
    openDrawer('质量巡检', '剧情质量巡检', '检测缺失资源、整轨偏移、退场残留、句尾句号与口型风险');
    const report = await ctx.runLint();

    const actions = document.createElement('div');
    actions.className = 'dialog-row';
    actions.innerHTML = `
      <span class="cue-tag ${report.errorCount ? 'err' : 'voice'}">错误 ${report.errorCount}</span>
      <span class="cue-tag ${report.warningCount ? 'warn' : ''}">警告 ${report.warningCount}</span>
      <button type="button" class="enza-btn compact" data-fix="timing">同步整轨计时</button>
      <button type="button" class="enza-btn compact" data-fix="periods">一键去句末句号</button>
    `;
    actions.addEventListener('click', ev => {
      const f = ev.target.closest('button[data-fix]')?.dataset.fix;
      if (f === 'timing') { ctx.syncProjectTiming(); openLintDrawer(); }
      else if (f === 'periods') { ctx.stripProjectPeriods(); openLintDrawer(); }
    });
    drawerBody.appendChild(actions);

    if (!report.issues.length) {
      drawerBody.insertAdjacentHTML('beforeend', `<div class="empty-hint">未发现错误或警告，可以直接交付到 Viewer。</div>`);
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
          <span style="font-size:11px;color:var(--enza-ink-muted)">${escapeHtml(iss.code)}</span>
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

  // ── 5. Snapshots Drawer ────────────────────────────────────
  async function openSnapshotsDrawer() {
    const project = ctx.getProject();
    openDrawer('快照管理', '版本快照与回滚', `当前工程版本 v${project.revision}（每次保存与外部协作写入均自动留档）`);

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
        openSnapshotsDrawer();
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
        item.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">v${snap.revision} · ${escapeHtml(snap.reason || 'auto')}</div>
            <div class="asset-item-sub">${escapeHtml(timeStr)} · 来源 ${escapeHtml(snap.author || 'ui')} · ${snap.rowCount ?? '?'} 行</div>
          </div>
          <button type="button" class="enza-btn compact">恢复此版本</button>
        `;
        item.querySelector('button').addEventListener('click', async () => {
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

  // ── 6. Import / New Project Modal ──────────────────────────
  function openImportDialog() {
    openDialog('导入或新建工程');

    const scpackCard = document.createElement('div');
    scpackCard.className = 'dialog-card';
    scpackCard.innerHTML = `
      <h3>导入 .scpack 工程目录（自动无损转码语音 / BGM / SE）</h3>
      <p>支持直接导入旧版 .scpack 目录，保留全部分幕、角色表、单次 BGM 与整轨对齐信息。</p>
      <div class="dialog-row">
        <input type="text" id="inp-scpack-path" placeholder="输入本地 .scpack 目录绝对路径，例如：/path/to/my_story.scpack">
        <button type="button" class="enza-btn-pink compact" id="btn-do-scpack">导入 .scpack</button>
      </div>
    `;
    const scpackInp = scpackCard.querySelector('#inp-scpack-path');
    scpackCard.querySelector('#btn-do-scpack').addEventListener('click', async () => {
      const dir = scpackInp.value.trim();
      if (!dir) return ctx.toast('请输入 .scpack 目录路径', 'error');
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
      <div class="dialog-row"><input type="file" accept=".json,application/json"></div>
    `;
    jsonCard.querySelector('input').addEventListener('change', async ev => {
      const file = ev.target.files?.[0];
      if (!file) return;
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

    dialogBody.append(scpackCard, jsonCard, newCard);
  }

  // ── 7. Batch Voice Matching Dialog ─────────────────────────
  function openBatchVoiceDialog() {
    const project = ctx.getProject();
    const act = project.acts.find(a => a.id === ctx.getActiveActId()) || project.acts[0];
    openDialog(`批量匹配配音 — ${act.name}`);

    const card = document.createElement('div');
    card.className = 'dialog-card';
    card.innerHTML = `
      <p>选择多条语音文件，按文件名自然排序依次匹配当前幕的台词行（支持 WAV/FLAC/MP3/M4A 自动转码）。</p>
      <input type="file" accept="audio/*,.wav,.m4a,.mp3,.flac,.ogg" multiple>
      <div id="batch-preview" class="asset-list"></div>
      <div class="dialog-row" style="justify-content:flex-end">
        <button type="button" class="enza-btn-pink compact" id="btn-apply-batch" disabled>开始转码并绑定</button>
      </div>
    `;
    const fileInput = card.querySelector('input');
    const previewEl = card.querySelector('#batch-preview');
    const applyBtn = card.querySelector('#btn-apply-batch');
    let matches = [];

    fileInput.addEventListener('change', () => {
      const files = [...(fileInput.files || [])];
      matches = batchVoiceMatches(act.rows, files);
      previewEl.innerHTML = '';
      for (const m of matches) {
        const rowObj = m.rowIndex != null ? act.rows[m.rowIndex] : null;
        const item = document.createElement('div');
        item.className = 'asset-list-item';
        item.innerHTML = `
          <div class="asset-item-main">
            <div class="asset-item-title">${escapeHtml(m.file.name)}</div>
            <div class="asset-item-sub">${rowObj ? `→ 第 ${m.rowIndex + 1} 行：${escapeHtml((rowObj.text || '').slice(0, 26))}` : '→ 未匹配'}</div>
          </div>
        `;
        previewEl.appendChild(item);
      }
      applyBtn.disabled = !matches.some(m => m.uid);
    });

    applyBtn.addEventListener('click', async () => {
      const valid = matches.filter(m => m.uid);
      applyBtn.disabled = true;
      let done = 0;
      for (const m of valid) {
        applyBtn.textContent = `导入中 ${done + 1}/${valid.length}…`;
        try {
          const res = await api.uploadMedia(project.id, 'voice', m.file);
          ctx.registerProjectMedia('voice', res.id, { title: res.title, durationMs: res.durationMs });
          ctx.patchRowByUid(m.uid, { voice: res.id });
          done += 1;
        } catch (err) {
          ctx.toast(`${m.file.name} 导入失败：${err.message}`, 'error');
        }
      }
      ctx.toast(`批量配音完成，已绑定 ${done} 行`, 'ok');
      closeDialog();
    });

    dialogBody.appendChild(card);
  }

  return {
    openPicker: type => {
      if (type === 'bg') return openBgPicker();
      if (type === 'bgm' || type === 'se') return openAudioPicker(type);
      if (type === 'spine') return openSpinePicker();
      if (type === 'text_frame') return openTextFramePicker();
      if (type === 'fg' || type === 'middleFg') return openFgPicker();
      if (type === 'card_icon') return openCardIconPicker();
    },
    openLintDrawer,
    openSnapshotsDrawer,
    openImportDialog,
    openBatchVoiceDialog,
    closeAll: () => { closeDrawer(); closeDialog(); },
    isAnyOpen: () => !drawer.hidden || dialog.open,
  };
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
