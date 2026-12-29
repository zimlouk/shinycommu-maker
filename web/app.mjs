import { createProject } from '/core/schema.mjs';
import {
  applyMutations,
  computeStageStateAt,
  findRowByUid,
  flattenRows,
  stripCnNewlines,
  stripTrailingPeriods,
  syncAutoWaitTimes,
} from '/core/scenario-model.mjs';
import { api, audition, setAvailableSpeakerIcons, subscribeEvents } from '/web/api.mjs';
import { createStagePane } from '/web/stage-pane.mjs';
import { createScriptPane } from '/web/script-pane.mjs';
import { createRhythmView } from '/web/rhythm-view.mjs';
import { createDrawers } from '/web/drawers.mjs';

const state = {
  projects: [],
  project: null,
  savedRevision: 0,
  savedFingerprint: '',
  dirty: false,
  saving: false,
  activeActId: null,
  selectedUid: null,
  multiSelectedUids: new Set(),
  playingFlatIndex: null,
  lintReport: { ok: true, errorCount: 0, warningCount: 0, issues: [] },
  dockMode: 'filmstrip', // 'filmstrip' | 'rhythm'
  assetDiagnostics: null,
  undoStack: [],
  redoStack: [],
};

// DOM references
const btnProjectMenu = document.getElementById('btn-project-menu');
const projectMenu = document.getElementById('project-menu');
const titleInput = document.getElementById('project-title');
const saveStateEl = document.getElementById('save-state');
const btnSave = document.getElementById('btn-save');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnPublish = document.getElementById('btn-publish');
const btnImport = document.getElementById('btn-import');
const btnProjectSettings = document.getElementById('btn-project-settings');
const btnLint = document.getElementById('btn-lint');
const lintBadge = document.getElementById('lint-badge');
const btnSnapshots = document.getElementById('btn-snapshots');
const btnExportMenu = document.getElementById('btn-export-menu');
const exportMenu = document.getElementById('export-menu');
const btnTheme = document.getElementById('btn-theme');
const dockFilmstripBtn = document.getElementById('dock-mode-filmstrip');
const dockRhythmBtn = document.getElementById('dock-mode-rhythm');
const filmstripViewEl = document.getElementById('filmstrip-view');
const rhythmPaneEl = document.getElementById('rhythm-pane');
const sseBanner = document.getElementById('sse-banner');
const sseBannerText = document.getElementById('sse-banner-text');
const conflictDialogEl = document.getElementById('conflict-dialog');
const conflictTagEl = document.getElementById('conflict-tag');
const conflictTitleEl = document.getElementById('conflict-title');
const conflictLeadEl = document.getElementById('conflict-lead');
const conflictLocalRevEl = document.getElementById('conflict-local-rev');
const conflictRemoteRevEl = document.getElementById('conflict-remote-rev');
const conflictRemoteSourceEl = document.getElementById('conflict-remote-source');
const conflictReasonEl = document.getElementById('conflict-reason');
const btnConflictReload = document.getElementById('btn-conflict-reload');
const btnConflictOverwrite = document.getElementById('btn-conflict-overwrite');
const btnConflictKeep = document.getElementById('btn-conflict-keep');
const btnConflictClose = document.getElementById('btn-conflict-close');
const toastRegion = document.getElementById('toast-region');

let lintTimer = null;
let lintReqSeq = 0;
let lastCoalesceKey = null;
let lastCoalesceAt = 0;
let pendingCharFocusHint = null;
let activeConflictInfo = null;

function clearConflictState() {
  activeConflictInfo = null;
  sseBanner.hidden = true;
  if (conflictDialogEl?.open) conflictDialogEl.close();
}

function showConflictPrompt({
  mode = 'sse',
  remoteRevision = null,
  source = '外部协作工具',
  reason = '',
  openModal = true,
} = {}) {
  const localRev = state.savedRevision || 1;
  const remoteLabel = remoteRevision ? `v${remoteRevision}` : '更新版本';
  const rawSource = String(source || '').trim();
  const sourceLabel = rawSource === 'mcp'
    ? '协作工具 (MCP)'
    : (rawSource === 'ui' ? '另一网页标签页' : (rawSource || '外部协作工具'));
  activeConflictInfo = { mode, remoteRevision, source: rawSource || sourceLabel, reason };

  if (mode === 'save409') {
    sseBannerText.textContent = `保存冲突：磁盘已是 ${remoteLabel}，而本地基于 v${localRev} 修改。`;
  } else {
    sseBannerText.textContent = `${sourceLabel} 已将本工程更新至 ${remoteLabel}，而当前网页有未保存修改（基于 v${localRev}）。`;
  }
  sseBanner.hidden = false;

  if (!conflictDialogEl) return;
  conflictTagEl.textContent = mode === 'save409' ? '⚠ 保存冲突' : '⚠ 外部更新提醒';
  conflictTitleEl.textContent = mode === 'save409'
    ? '保存被拦截：检测到更新的版本'
    : (rawSource === 'ui' ? '另一网页标签页已更新本工程' : '外部协作工具已更新本工程');
  conflictLeadEl.textContent = mode === 'save409'
    ? `磁盘上的工程已经更新到 ${remoteLabel}，直接保存会覆盖外部修改，请选择如何处理：`
    : `${sourceLabel} 刚刚将本工程更新到了 ${remoteLabel}，但你当前页面里还有未保存的修改。为避免丢失内容，请先选择如何处理：`;
  conflictLocalRevEl.textContent = `v${localRev} · 未保存`;
  conflictRemoteRevEl.textContent = remoteLabel;
  conflictRemoteSourceEl.textContent = mode === 'save409' ? '磁盘当前版本' : `来自 ${sourceLabel}`;
  if (reason && reason !== 'save' && reason !== 'mutate') {
    conflictReasonEl.textContent = `外部更新说明：${reason}`;
    conflictReasonEl.hidden = false;
  } else {
    conflictReasonEl.textContent = '';
    conflictReasonEl.hidden = true;
  }
  btnConflictReload.textContent = remoteRevision ? `载入最新版本 (${remoteLabel})` : '载入最新版本';

  if (openModal && !conflictDialogEl.open) {
    conflictDialogEl.showModal();
    btnConflictReload.focus();
  }
}

async function reloadLatestProject() {
  if (!state.project) return;
  try {
    const fresh = await api.loadProject(state.project.id);
    clearConflictState();
    loadProjectObject(fresh, { resetHistory: true });
    toast(`已载入最新版本 v${fresh.revision}`, 'ok');
  } catch (err) {
    toast(`载入失败：${err.message}`, 'error');
  }
}

function computeProjectFingerprint(proj) {
  if (!proj) return '';
  try {
    return JSON.stringify({
      title: proj.title,
      settings: proj.settings,
      cast: proj.cast,
      media: proj.media,
      acts: proj.acts,
    });
  } catch (_) {
    return String(Date.now());
  }
}

function syncDirtyState() {
  if (!state.project) return;
  state.dirty = state.savedFingerprint !== '' && computeProjectFingerprint(state.project) !== state.savedFingerprint;
}

async function confirmDiscardUnsaved(actionText) {
  if (!state.dirty) return true;
  return drawers.openConfirmDialog({
    tag: '未保存提醒',
    title: '放弃未保存的修改？',
    message: `当前工程「${state.project?.title || ''}」还有未保存修改。`,
    detail: `继续${actionText}会丢弃当前草稿；如需保留，请先取消并按 Ctrl+S 保存。`,
    confirmText: '放弃并继续',
    cancelText: '先留在这里',
    danger: true,
  });
}

window.addEventListener('beforeunload', ev => {
  if (!state.dirty) return;
  ev.preventDefault();
  ev.returnValue = '';
});

function toast(message, tone = 'info') {
  while (toastRegion.children.length >= 2) {
    toastRegion.firstElementChild.remove();
  }
  const el = document.createElement('div');
  el.className = 'toast';
  if (tone !== 'info') el.dataset.tone = tone;
  el.textContent = message;
  toastRegion.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function updateTopbarState() {
  if (!state.project) return;
  if (document.activeElement !== titleInput) titleInput.value = state.project.title;
  btnUndo.disabled = !state.undoStack.length;
  btnRedo.disabled = !state.redoStack.length;
  btnSave.classList.toggle('active', state.dirty);

  if (state.saving) {
    saveStateEl.dataset.state = 'saving';
    saveStateEl.textContent = '保存中…';
  } else if (state.dirty) {
    saveStateEl.dataset.state = 'dirty';
    saveStateEl.textContent = `v${state.project.revision} · 未保存`;
  } else {
    delete saveStateEl.dataset.state;
    saveStateEl.textContent = `v${state.project.revision} · 已保存`;
  }

  const totalIssues = state.lintReport.errorCount + state.lintReport.warningCount;
  if (totalIssues > 0) {
    lintBadge.hidden = false;
    lintBadge.textContent = String(totalIssues);
    lintBadge.dataset.severity = state.lintReport.errorCount > 0 ? 'error' : 'warn';
  } else {
    lintBadge.hidden = true;
  }
}

function renderProjectSelect() {
  projectMenu.innerHTML = '';
  const list = [...state.projects];
  if (state.project && !list.some(p => p.id === state.project.id)) {
    list.unshift({ id: state.project.id, title: state.project.title, rowCount: flattenRows(state.project).length, unsaved: true });
  }
  for (const p of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'menuitem';
    const isCur = state.project && p.id === state.project.id;
    if (isCur) btn.dataset.active = 'true';
    btn.innerHTML = `
      <span>${isCur ? '✓ ' : ''}${escapeHtml(p.title)}</span>
      <small class="menu-item-hint">${p.unsaved ? '新建未保存' : `${p.rowCount} 行`}</small>
    `;
    btn.addEventListener('click', async () => {
      projectMenu.hidden = true;
      btnProjectMenu.setAttribute('aria-expanded', 'false');
      if (isCur) return;
      if (!(await confirmDiscardUnsaved(`切换到《${p.title}》`))) return;
      try {
        const proj = await api.loadProject(p.id);
        loadProjectObject(proj, { resetHistory: true });
      } catch (err) {
        toast(`打开工程失败：${err.message}`, 'error');
      }
    });
    projectMenu.appendChild(btn);
  }
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function ensureValidSelection() {
  if (!state.project) return;
  const flat = flattenRows(state.project);
  if (!flat.length) {
    state.selectedUid = null;
    const activeExists = state.project.acts.some(a => a.id === state.activeActId);
    if (!activeExists) state.activeActId = state.project.acts[0]?.id || null;
    return;
  }
  const loc = state.selectedUid ? findRowByUid(state.project, state.selectedUid) : null;
  if (loc) {
    state.activeActId = loc.act.id;
    return;
  }
  const activeAct = state.project.acts.find(a => a.id === state.activeActId);
  if (activeAct) {
    state.selectedUid = activeAct.rows[0]?.uid || null;
    return;
  }
  const firstAct = state.project.acts[0];
  state.activeActId = firstAct?.id || null;
  state.selectedUid = firstAct?.rows[0]?.uid || flat[0].uid;
}

function getSelectedFlatIndex() {
  if (!state.project || !state.selectedUid) return 0;
  return findRowByUid(state.project, state.selectedUid)?.flatIndex ?? 0;
}

function getSelectedRow() {
  if (!state.project || !state.selectedUid) return null;
  return findRowByUid(state.project, state.selectedUid)?.row ?? null;
}

function pushUndoSnapshot() {
  if (!state.project) return;
  state.undoStack.push({
    project: structuredClone(state.project),
    selectedUid: state.selectedUid,
    activeActId: state.activeActId,
  });
  if (state.undoStack.length > 60) state.undoStack.shift();
  state.redoStack = [];
}

function scheduleLint() {
  clearTimeout(lintTimer);
  lintTimer = setTimeout(() => { runLint().catch(() => {}); }, 450);
}

async function runLint() {
  if (!state.project) return state.lintReport;
  const seq = ++lintReqSeq;
  try {
    const report = await api.lintProject(state.project.id, state.project);
    if (seq !== lintReqSeq) return state.lintReport;
    state.lintReport = report;
    updateTopbarState();
    scriptPane.render({ keepDom: true });
  } catch (_) {}
  return state.lintReport;
}

function renderAll({ scrubImmediate = false, scrollToSelected = false, keepDom = false, smoothScroll = true } = {}) {
  ensureValidSelection();
  updateTopbarState();
  scriptPane.render({ scrollToSelected, keepDom });
  rhythmView.render({ scrollToSelected, keepDom, smoothScroll });
  stagePane.scheduleScrub({ immediate: scrubImmediate });
}

function commitMutation(operations, label = '编辑', { keepDom = false, scrubImmediate = false, coalesceKey = null, skipRender = false } = {}) {
  if (!state.project) return null;
  const now = Date.now();
  const shouldCoalesce = Boolean(coalesceKey && coalesceKey === lastCoalesceKey && (now - lastCoalesceAt) < 650);
  if (!shouldCoalesce) {
    pushUndoSnapshot();
  }
  lastCoalesceKey = coalesceKey || null;
  lastCoalesceAt = now;
  const { project: next, summary } = applyMutations(state.project, operations);
  state.project = next;
  syncDirtyState();
  if (summary.createdUids?.length === 1 && operations.some(o => o.op === 'insert' || o.op === 'add_act')) {
    state.selectedUid = summary.createdUids[0];
  }
  if (!skipRender) {
    renderAll({ scrubImmediate, keepDom, scrollToSelected: !keepDom });
  }
  scheduleLint();
  return summary;
}

function loadProjectObject(projectObj, { resetHistory = false } = {}) {
  stagePane.stopIfPlaying();
  audition.stop();
  state.project = structuredClone(projectObj);
  state.savedRevision = projectObj.revision || 1;
  state.savedFingerprint = computeProjectFingerprint(state.project);
  state.dirty = false;
  state.multiSelectedUids.clear();
  state.playingFlatIndex = null;
  clearConflictState();
  if (resetHistory) {
    state.undoStack = [];
    state.redoStack = [];
  }
  const firstAct = state.project.acts[0];
  state.activeActId = firstAct?.id || null;
  state.selectedUid = firstAct?.rows[0]?.uid || null;
  if (state.project.media?.bg) {
    const bgMap = Object.fromEntries(Object.entries(state.project.media.bg).map(([id, m]) => [id, m?.title || id]));
    stagePane.cacheLabels({ bgMap });
  }
  renderProjectSelect();
  renderAll({ scrubImmediate: true, scrollToSelected: true });
  runLint();
}

async function refreshProjectList() {
  const res = await api.listProjects();
  state.projects = res.projects || [];
  renderProjectSelect();
}

async function saveCurrentProject({ reason = null, force = false } = {}) {
  if (!state.project || state.saving) return false;
  scriptPane.flushPendingTiming();
  state.saving = true;
  updateTopbarState();
  try {
    const res = await api.saveProject(state.project, {
      expectedRevision: force ? undefined : state.savedRevision,
      snapshotReason: reason,
    });
    state.project = res.project;
    state.savedRevision = res.revision;
    state.savedFingerprint = computeProjectFingerprint(state.project);
    state.dirty = false;
    clearConflictState();
    await refreshProjectList();
    toast(`已保存（v${res.revision}）`, 'ok');
    return true;
  } catch (err) {
    if (err.status === 409) {
      showConflictPrompt({
        mode: 'save409',
        remoteRevision: err.payload?.currentRevision,
        source: '外部修改',
        openModal: true,
      });
    } else {
      toast(`保存失败：${err.message}`, 'error');
    }
    return false;
  } finally {
    state.saving = false;
    updateTopbarState();
  }
}

const ctx = {
  getProject: () => state.project,
  isDirty: () => state.dirty,
  getActiveActId: () => state.activeActId,
  getSelectedUid: () => state.selectedUid,
  getSelectedFlatIndex,
  getSelectedRow,
  getMultiSelectedUids: () => state.multiSelectedUids,
  getPlayingFlatIndex: () => state.playingFlatIndex,
  getLintIssues: () => state.lintReport.issues || [],
  getAssetDiagnostics: () => state.assetDiagnostics,
  toast,
  refreshProjectList,
  loadProjectObject,
  runLint,
  saveCurrentProject,

  selectAct: actId => {
    scriptPane.flushPendingTiming();
    const act = state.project?.acts.find(a => a.id === actId);
    if (!act) return;
    if (stagePane.isPlaying()) {
      stagePane.stopIfPlaying({ silent: true });
      state.playingFlatIndex = null;
    }
    pendingCharFocusHint = null;
    state.activeActId = act.id;
    state.selectedUid = act.rows[0]?.uid || null;
    state.multiSelectedUids.clear();
    renderAll({ scrubImmediate: true, scrollToSelected: true, smoothScroll: false });
  },

  selectRowByUid: (uid, { scroll = false } = {}) => {
    scriptPane.flushPendingTiming();
    const loc = state.project ? findRowByUid(state.project, uid) : null;
    if (!loc) return;
    if (stagePane.isPlaying()) {
      stagePane.stopIfPlaying({ silent: true });
      state.playingFlatIndex = null;
    }
    pendingCharFocusHint = null;
    const sameAct = loc.act.id === state.activeActId;
    state.activeActId = loc.act.id;
    state.selectedUid = uid;
    ensureValidSelection();
    updateTopbarState();
    scriptPane.render({ scrollToSelected: scroll, keepDom: sameAct, updateRibbon: true });
    rhythmView.render({ scrollToSelected: scroll, keepDom: true });
    stagePane.scheduleScrub({ immediate: true });
  },

  toggleMultiSelect: uid => {
    if (state.multiSelectedUids.has(uid)) state.multiSelectedUids.delete(uid);
    else state.multiSelectedUids.add(uid);
    scriptPane.render({ keepDom: true });
  },

  clearMultiSelection: () => {
    state.multiSelectedUids.clear();
    scriptPane.render({ keepDom: true });
  },

  setPlayingFlatIndex: flatIndex => {
    state.playingFlatIndex = flatIndex;
    if (flatIndex != null && state.project) {
      const flat = flattenRows(state.project);
      const target = flat[flatIndex];
      if (target) {
        const sameAct = target.actId === state.activeActId;
        state.activeActId = target.actId;
        state.selectedUid = target.uid;
        scriptPane.render({ scrollToSelected: true, keepDom: sameAct, updateRibbon: true });
        rhythmView.render({ keepDom: true, scrollToSelected: true });
      }
    } else {
      scriptPane.render({ keepDom: true });
      rhythmView.render({ keepDom: true });
    }
  },

  patchSelectedRow: (patch, label = '更新行', opts = {}) => {
    if (!state.selectedUid) {
      toast('当前幕暂无分镜，请先点击「＋插行」添加一行', 'info');
      return;
    }
    const realPatch = {};
    const unset = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) unset.push(k);
      else realPatch[k] = v;
    }
    const op = { op: 'update', uid: state.selectedUid, patch: realPatch };
    if (unset.length) op.unset = unset;
    commitMutation([op], label, opts);
  },

  patchRowByUid: (uid, patch) => {
    const realPatch = {};
    const unset = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) unset.push(k);
      else realPatch[k] = v;
    }
    commitMutation([{ op: 'update', uid, patch: realPatch, ...(unset.length ? { unset } : {}) }], '批量更新');
  },

  replaceSelectedRow: rawObj => {
    if (!state.selectedUid || !state.project) return;
    pushUndoSnapshot();
    const loc = findRowByUid(state.project, state.selectedUid);
    if (!loc) return;
    loc.act.rows[loc.rowIndex] = { ...structuredClone(rawObj), uid: state.selectedUid };
    state.dirty = true;
    renderAll({ scrubImmediate: true });
    scheduleLint();
  },

  insertRowAfterSelected: (rowObj = {}) => {
    if (!state.project) return;
    const selLoc = state.selectedUid ? findRowByUid(state.project, state.selectedUid) : null;
    if (selLoc && selLoc.act.id === state.activeActId) {
      commitMutation([{ op: 'insert', afterUid: state.selectedUid, row: rowObj }], '插入事件行', { scrubImmediate: true });
    } else {
      commitMutation([{ op: 'insert', actId: state.activeActId, row: rowObj }], '插入事件行', { scrubImmediate: true });
    }
  },

  moveSelectedRow: delta => {
    if (!state.project || !state.selectedUid) return;
    const loc = findRowByUid(state.project, state.selectedUid);
    if (!loc) return;
    const targetIdx = loc.rowIndex + delta;
    if (targetIdx < 0 || targetIdx >= loc.act.rows.length) return;
    commitMutation([{ op: 'move', uid: state.selectedUid, targetActId: loc.act.id, toIndex: targetIdx }], '移动行', { scrubImmediate: true });
  },

  moveRowTo: (uid, targetActId = null, toIndex = null) => {
    if (!state.project || !uid) return false;
    scriptPane.flushPendingTiming();
    const loc = findRowByUid(state.project, uid);
    if (!loc) return false;
    const destActId = targetActId || loc.act.id;
    const destAct = state.project.acts.find(a => a.id === destActId);
    if (!destAct) return false;
    const crossAct = destActId !== loc.act.id;
    const finalIndex = Number.isInteger(toIndex)
      ? Math.max(0, Math.min(crossAct ? destAct.rows.length : Math.max(0, destAct.rows.length - 1), toIndex))
      : destAct.rows.length;
    if (!crossAct && finalIndex === loc.rowIndex) return false;
    if (crossAct) state.multiSelectedUids.clear();
    commitMutation([{ op: 'move', uid, targetActId: destActId, toIndex: finalIndex }], crossAct ? '跨幕移动行' : '拖拽调整行顺序', { scrubImmediate: true, skipRender: true });
    state.activeActId = destActId;
    state.selectedUid = uid;
    renderAll({ scrubImmediate: true, scrollToSelected: true });
    if (crossAct) {
      toast(`已移入「${destAct.name}」（可用 Ctrl+Z 撤销）`, 'ok');
    } else {
      toast(`已移至本幕第 ${finalIndex + 1} 镜`, 'ok');
    }
    return true;
  },

  batchPatchRows: (uids, patch, label = '批量更新') => {
    if (!uids?.length) return;
    commitMutation([{ op: 'batch_update', uids, patch }], label, { scrubImmediate: true });
  },

  batchUpdateEntries: (updates, label = '批量更新') => {
    if (!updates?.length) return;
    const ops = updates.map(({ uid, patch }) => ({ op: 'update', uid, patch }));
    commitMutation(ops, label, { scrubImmediate: true });
  },

  applySpineSelection: (rowPatch, member) => {
    if (!state.project || !state.selectedUid) return;
    const ops = [];
    if (member) {
      const existing = (state.project.cast || []).find(c => c.charLabel === member.charLabel);
      const mergedMember = existing
        ? { ...existing, ...member, speaker: existing.speaker || member.speaker }
        : member;
      ops.push({ op: 'upsert_cast', member: mergedMember });
    }
    ops.push({ op: 'update', uid: state.selectedUid, patch: rowPatch });
    commitMutation(ops, `选择立绘 ${member?.speaker || rowPatch.charId || ''}`, { scrubImmediate: true });
  },

  splitSelectedRow: () => {
    if (!state.selectedUid) return;
    try {
      commitMutation([{ op: 'split', uid: state.selectedUid }], '拆分台词', { scrubImmediate: true });
      toast('已按句读智能拆分为两行', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  },

  deleteSelectedRow: () => {
    if (!state.project || !state.selectedUid) return;
    const loc = findRowByUid(state.project, state.selectedUid);
    if (!loc) return;
    if (loc.act.rows.length <= 1 && state.project.acts.length <= 1) {
      toast('工程至少保留一行事件', 'error');
      return;
    }
    const nextRow = loc.act.rows[loc.rowIndex + 1] || loc.act.rows[loc.rowIndex - 1];
    const uidToDelete = state.selectedUid;
    state.selectedUid = nextRow?.uid || null;
    commitMutation([{ op: 'delete', uid: uidToDelete }], '删除行', { scrubImmediate: true });
  },

  renameActById: (actId, name) => {
    if (!actId || !name) return;
    commitMutation([{ op: 'rename_act', actId, name }], '重命名幕');
  },

  renameActiveAct: name => {
    if (!state.activeActId) return;
    commitMutation([{ op: 'rename_act', actId: state.activeActId, name }], '重命名幕');
  },

  reorderAct: (actId, toIndex) => {
    if (!state.project || !actId) return false;
    scriptPane.flushPendingTiming();
    const fromIndex = state.project.acts.findIndex(a => a.id === actId);
    if (fromIndex < 0) return false;
    const clamped = Math.max(0, Math.min(state.project.acts.length - 1, Number(toIndex)));
    if (clamped === fromIndex) return false;
    const actName = state.project.acts[fromIndex].name;
    commitMutation([{ op: 'reorder_act', actId, toIndex: clamped }], '调整分幕顺序', { scrubImmediate: true, skipRender: true });
    state.activeActId = actId;
    const movedAct = state.project.acts.find(a => a.id === actId);
    if (movedAct && !movedAct.rows.some(r => r.uid === state.selectedUid)) {
      state.selectedUid = movedAct.rows[0]?.uid || null;
    }
    renderAll({ scrubImmediate: true, scrollToSelected: false });
    toast(`已将「${actName}」移至第 ${clamped + 1} 位`, 'ok');
    return true;
  },

  addAct: () => {
    if (!state.project) return;
    const name = `第 ${state.project.acts.length + 1} 幕`;
    commitMutation([{ op: 'add_act', name, rows: [{}] }], '新增幕', { scrubImmediate: true });
    const added = state.project.acts[state.project.acts.length - 1];
    state.activeActId = added.id;
    state.selectedUid = added.rows[0]?.uid || null;
    renderAll({ scrubImmediate: true, scrollToSelected: true });
  },

  deleteActiveAct: async (targetActId = null) => {
    if (!state.project || state.project.acts.length <= 1) return;
    const curId = targetActId || state.activeActId;
    const act = state.project.acts.find(a => a.id === curId);
    if (!act) return;
    const ok = await drawers.openConfirmDialog({
      tag: '分幕管理',
      title: '确认删除分幕',
      message: `确定要删除分幕「${act.name}」（共 ${act.rows.length} 行）吗？`,
      detail: '删除后仍可通过顶栏「撤销」(Ctrl+Z) 一键恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    commitMutation([{ op: 'delete_act', actId: curId }], '删除幕', { scrubImmediate: true });
    const first = state.project.acts[0];
    state.activeActId = first.id;
    state.selectedUid = first.rows[0]?.uid || null;
    renderAll({ scrubImmediate: true });
  },

  getPendingCharFocusHint: () => pendingCharFocusHint,
  clearPendingCharFocusHint: () => { pendingCharFocusHint = null; },

  commitCharacterTransform: (charLabel, { x, y }) => {
    const row = getSelectedRow();
    if (!row) return;
    // Protect rows already controlling a different actor: insert a clean positioning row instead of hijacking & leaking animations!
    if (row.charLabel && row.charLabel !== charLabel) {
      const curDisp = (state.project?.cast || []).find(c => c.charLabel === row.charLabel)?.speaker || row.charLabel;
      const tgtDisp = (state.project?.cast || []).find(c => c.charLabel === charLabel)?.speaker || charLabel;
      pendingCharFocusHint = null;
      ctx.insertRowAfterSelected({
        charLabel,
        charPosition: { x, y, order: 0 },
        textFrame: 'off',
        waitType: 'time',
        waitTime: 0,
      });
      toast(`原行正在演出「${curDisp}」，已自动在后插入「${tgtDisp}」走位行 (${x}, ${y})（Ctrl+Z 可撤销）`, 'ok');
      return;
    }
    const nextPos = { x, y, order: row.charPosition?.order ?? 0 };
    ctx.patchSelectedRow({ charLabel, charPosition: nextPos }, `拖动 ${charLabel} 至 (${x}, ${y})`, { scrubImmediate: true });
  },

  focusCharacterEditor: charLabel => {
    const row = getSelectedRow();
    if (row && !row.charLabel && charLabel) {
      pendingCharFocusHint = null;
      const stageState = state.project ? computeStageStateAt(state.project, getSelectedFlatIndex()) : null;
      const alreadyOnStage = Boolean(stageState?.activeCharacters?.some(c => c.charLabel === charLabel));
      const castMember = (state.project?.cast || []).find(c => c.charLabel === charLabel);
      const patch = { charLabel };
      if (!alreadyOnStage && castMember) {
        patch.charType = castMember.charType;
        patch.charCategory = castMember.charCategory || 'stand';
        patch.charId = castMember.charId;
      }
      ctx.patchSelectedRow(patch, `选中角色 ${castMember?.speaker || charLabel}`);
    } else if (row && charLabel && row.charLabel !== charLabel) {
      pendingCharFocusHint = charLabel;
    } else {
      pendingCharFocusHint = null;
    }
    scriptPane.openTune();
  },

  upsertCastMember: member => {
    const existing = (state.project?.cast || []).find(c => c.charLabel === member.charLabel);
    const merged = existing
      ? { ...existing, ...member, speaker: existing.speaker || member.speaker }
      : member;
    commitMutation([{ op: 'upsert_cast', member: merged }], `登记角色 ${merged.speaker || merged.charLabel}`);
  },

  registerProjectMedia: (kind, id, meta) => {
    if (!state.project) return;
    if (!state.project.media) state.project.media = { voice: {}, bgm: {}, se: {}, bg: {} };
    if (!state.project.media[kind]) state.project.media[kind] = {};
    state.project.media[kind][id] = meta;
    state.dirty = true;
    updateTopbarState();
  },

  stripProjectPeriods: () => {
    if (!state.project) return;
    pushUndoSnapshot();
    const res = stripTrailingPeriods(state.project);
    state.project = res.project;
    if (res.changedCount > 0) state.dirty = true;
    renderAll({ scrubImmediate: true });
    scheduleLint();
    toast(res.changedCount > 0 ? `已移除 ${res.changedCount} 行日文句末句号` : '全剧已无日文句末句号', 'ok');
  },

  stripProjectCnNewlines: () => {
    if (!state.project) return;
    pushUndoSnapshot();
    const res = stripCnNewlines(state.project);
    state.project = res.project;
    if (res.changedCount > 0) state.dirty = true;
    renderAll({ scrubImmediate: true });
    scheduleLint();
    toast(res.changedCount > 0 ? `已将 ${res.changedCount} 行中文台词整理为单行` : '全剧中文台词已无手动换行', 'ok');
  },

  syncProjectTiming: () => {
    if (!state.project) return;
    const res = syncAutoWaitTimes(state.project);
    if (!res.slotRowCount) {
      toast('当前工程未启用节拍槽位（广播剧整轨对齐模式），无需同步');
      return;
    }
    pushUndoSnapshot();
    state.project = res.project;
    if (res.updatedCount > 0) state.dirty = true;
    renderAll({ scrubImmediate: true });
    scheduleLint();
    toast(
      res.maxDriftMs === 0
        ? `整轨计时已对齐（更新 ${res.updatedCount} 行，偏移 0 ms）`
        : `已更新 ${res.updatedCount} 行，仍存在最大 ${res.maxDriftMs} ms 偏移，请在节拍音轨排查`,
      res.maxDriftMs === 0 ? 'ok' : 'error',
    );
  },

  updateProjectSettings: (patch, label = '更新工程设置') => {
    if (!state.project) return;
    commitMutation([{ op: 'update_settings', patch }], label);
  },

  updateChapterPopup: (patch, label = '更新章节弹窗') => {
    if (!state.project) return;
    const current = state.project.settings?.chapterPopup || { enabled: false, name: '', catIcon: 'idol', cardId: '', iconAsset: '' };
    const nextPopup = { ...current, ...patch };
    commitMutation([{ op: 'update_settings', patch: { chapterPopup: nextPopup } }], label);
  },

  previewChapterPopup: () => {
    if (!state.project) return;
    const cur = state.project.settings?.chapterPopup || {};
    const name = String(cur.name || state.project.title || '').trim();
    if (!name) {
      toast('请先填写章节标题再测试弹窗', 'error');
      return;
    }
    stagePane.previewChapterPopup({ ...cur, enabled: true, name });
  },

  confirmDiscardUnsaved,
  confirmDialog: opts => drawers.openConfirmDialog(opts),
  openPicker: (type, opts) => drawers.openPicker(type, opts),
  openBatchVoice: () => drawers.openBatchVoiceDialog(),
  openProjectSettings: () => drawers.openProjectSettingsDrawer(),
  cacheAssetLabels: labels => {
    stagePane.cacheLabels(labels);
    if (state.project) scriptPane.render({ keepDom: true, updateRibbon: false });
  },
  resolveAssetLabel: (kind, id) => stagePane.getLabel(kind, id),
  flushPendingTiming: () => scriptPane.flushPendingTiming(),
  getDockMode: () => state.dockMode,
  scrollRhythmToAct: actId => rhythmView.scrollToAct?.(actId),
};

const stagePane = createStagePane(ctx);
const scriptPane = createScriptPane(ctx);
const rhythmView = createRhythmView(ctx);
const drawers = createDrawers(ctx);

// ── Wiring: Header, HUD Material Buttons, Bottom Dock ───────
btnProjectMenu.addEventListener('click', () => {
  const open = !projectMenu.hidden;
  projectMenu.hidden = open;
  btnProjectMenu.setAttribute('aria-expanded', String(!open));
  if (!open) {
    exportMenu.hidden = true;
    btnExportMenu.setAttribute('aria-expanded', 'false');
  }
});

titleInput.addEventListener('change', () => {
  const val = titleInput.value.trim();
  if (val && state.project && val !== state.project.title) {
    commitMutation([{ op: 'update_title', title: val }], '修改标题');
    renderProjectSelect();
  }
});

function setDockMode(mode) {
  state.dockMode = mode;
  document.getElementById('workspace').dataset.dock = mode;
  dockFilmstripBtn.setAttribute('aria-selected', String(mode === 'filmstrip'));
  dockRhythmBtn.setAttribute('aria-selected', String(mode === 'rhythm'));
  filmstripViewEl.hidden = mode !== 'filmstrip';
  rhythmPaneEl.hidden = mode !== 'rhythm';
  if (mode === 'rhythm') rhythmView.render({ scrollToSelected: true });
  else scriptPane.render({ scrollToSelected: true, keepDom: true });
}

dockFilmstripBtn.addEventListener('click', () => setDockMode('filmstrip'));
dockRhythmBtn.addEventListener('click', () => setDockMode('rhythm'));

// Quick curtain & wait actions in bottom dock
document.getElementById('btn-hud-wait')?.addEventListener('click', () => {
  ctx.insertRowAfterSelected({ waitType: 'time', waitTime: 1000 });
  toast('已插入 1000ms 空镜停顿', 'ok');
});
document.getElementById('btn-hud-curtain')?.addEventListener('click', () => {
  ctx.insertRowAfterSelected({
    effectLabel: 'curtain',
    effectTarget: { type: 'rect', color: '000000', alpha: 0 },
    effectValue: { type: 'to', alpha: 1, time: 500 },
  });
  toast('已插入黑幕渐入转场', 'ok');
});

// Dock row operations
document.getElementById('btn-add-act').addEventListener('click', () => ctx.addAct());
document.getElementById('btn-row-prev-move').addEventListener('click', () => ctx.moveSelectedRow(-1));
document.getElementById('btn-row-next-move').addEventListener('click', () => ctx.moveSelectedRow(1));
document.getElementById('btn-row-split').addEventListener('click', () => ctx.splitSelectedRow());
document.getElementById('btn-row-insert').addEventListener('click', () => {
  const cur = getSelectedRow();
  ctx.insertRowAfterSelected({ speaker: cur?.speaker || '', text: '' });
});
document.getElementById('btn-row-delete').addEventListener('click', () => ctx.deleteSelectedRow());

// Batch actions
document.getElementById('btn-batch-merge').addEventListener('click', async () => {
  const uids = [...state.multiSelectedUids];
  if (uids.length < 2) {
    toast('至少勾选 2 行台词才可合并', 'info');
    return;
  }
  const locs = uids.map(u => findRowByUid(state.project, u)).filter(Boolean).sort((a, b) => a.flatIndex - b.flatIndex);
  const dropped = [];
  for (const l of locs.slice(1)) {
    const r = l.row;
    if (r.voice) dropped.push('配音');
    if (r.bg) dropped.push('背景切换');
    if (r.bgm) dropped.push('配乐切换');
    if (r.se) dropped.push('音效');
    if (r.charLabel) dropped.push('角色指令');
    if (r.fg || r.middleFg) dropped.push('叠加层');
    if (r.effectTarget) dropped.push('幕布转场');
  }
  if (dropped.length) {
    const uniq = [...new Set(dropped)].join('、');
    const ok = await drawers.openConfirmDialog({
      tag: '批量操作',
      title: `确认合并选中的 ${uids.length} 行？`,
      message: `合并将保留第 1 行的演出，后续行的「${uniq}」会被丢弃。`,
      detail: '合并后仍可通过「撤销」(Ctrl+Z) 恢复原状。',
      confirmText: '确认合并',
      danger: true,
    });
    if (!ok) return;
  }
  commitMutation([{ op: 'merge', uids }], '合并台词', { scrubImmediate: true });
  state.multiSelectedUids.clear();
  toast(`已合并 ${uids.length} 行台词`, 'ok');
});
document.getElementById('btn-batch-frame').addEventListener('click', () => {
  const uids = [...state.multiSelectedUids];
  if (!uids.length) return;
  drawers.openPicker('text_frame', { batchUids: uids });
});
document.getElementById('btn-batch-delete').addEventListener('click', async () => {
  const uids = [...state.multiSelectedUids];
  if (!uids.length) return;
  if (uids.length >= 2) {
    const actCounts = new Map();
    for (const uid of uids) {
      const loc = findRowByUid(state.project, uid);
      if (loc) actCounts.set(loc.act.name, (actCounts.get(loc.act.name) || 0) + 1);
    }
    const actSummary = [...actCounts.entries()].map(([name, cnt]) => `「${name}」${cnt} 行`).join('、');
    const ok = await drawers.openConfirmDialog({
      tag: '批量删除',
      title: `确认删除勾选的 ${uids.length} 行？`,
      message: actSummary ? `即将删除：${actSummary}（共 ${uids.length} 行）。` : `即将移除已勾选的 ${uids.length} 行台词或演出。`,
      detail: '删除后可通过「撤销」(Ctrl+Z) 一键恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
  }
  commitMutation([{ op: 'delete', uids }], '批量删除', { scrubImmediate: true });
  state.multiSelectedUids.clear();
  toast(`已删除 ${uids.length} 行`, 'ok');
});
document.getElementById('btn-batch-clear').addEventListener('click', () => {
  state.multiSelectedUids.clear();
  scriptPane.render({ keepDom: true });
});

btnSave.addEventListener('click', () => saveCurrentProject());
btnImport.addEventListener('click', () => drawers.openImportDialog());
btnProjectSettings.addEventListener('click', () => drawers.openProjectSettingsDrawer());
btnLint.addEventListener('click', () => drawers.openLintDrawer());
btnSnapshots.addEventListener('click', () => drawers.openSnapshotsDrawer());

btnUndo.addEventListener('click', () => {
  const prev = state.undoStack.pop();
  if (!prev) return;
  state.redoStack.push({ project: structuredClone(state.project), selectedUid: state.selectedUid, activeActId: state.activeActId });
  state.project = prev.project;
  state.selectedUid = prev.selectedUid;
  state.activeActId = prev.activeActId;
  syncDirtyState();
  renderAll({ scrubImmediate: true, scrollToSelected: true, smoothScroll: false });
  scheduleLint();
});

btnRedo.addEventListener('click', () => {
  const next = state.redoStack.pop();
  if (!next) return;
  state.undoStack.push({ project: structuredClone(state.project), selectedUid: state.selectedUid, activeActId: state.activeActId });
  state.project = next.project;
  state.selectedUid = next.selectedUid;
  state.activeActId = next.activeActId;
  syncDirtyState();
  renderAll({ scrubImmediate: true, scrollToSelected: true, smoothScroll: false });
  scheduleLint();
});

btnExportMenu.addEventListener('click', () => {
  const open = !exportMenu.hidden;
  exportMenu.hidden = open;
  btnExportMenu.setAttribute('aria-expanded', String(!open));
  if (!open) {
    projectMenu.hidden = true;
    btnProjectMenu.setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('click', ev => {
  if (!ev.target.closest('.dropdown')) {
    if (!exportMenu.hidden) {
      exportMenu.hidden = true;
      btnExportMenu.setAttribute('aria-expanded', 'false');
    }
    if (!projectMenu.hidden) {
      projectMenu.hidden = true;
      btnProjectMenu.setAttribute('aria-expanded', 'false');
    }
  }
});
document.getElementById('btn-export-json').addEventListener('click', async () => {
  exportMenu.hidden = true;
  scriptPane.flushPendingTiming();
  try { await api.downloadBlob(state.project, 'json'); toast('纯剧情 JSON 已开始下载', 'ok'); }
  catch (err) { toast(`导出失败：${err.message}`, 'error'); }
});
document.getElementById('btn-export-zip').addEventListener('click', async () => {
  exportMenu.hidden = true;
  scriptPane.flushPendingTiming();
  try { await api.downloadBlob(state.project, 'zip'); toast('独立 Viewer ZIP 已打包下载', 'ok'); }
  catch (err) { toast(`打包失败：${err.message}`, 'error'); }
});

btnPublish.addEventListener('click', async () => {
  if (!state.project) return;
  scriptPane.flushPendingTiming();
  btnPublish.disabled = true;
  try {
    if (state.dirty) {
      const savedOk = await saveCurrentProject({ reason: 'before-publish' });
      if (!savedOk) return;
    }
    const mode = state.project.settings?.previewMode || 'transCover';
    const res = await api.publish(state.project, mode);
    toast('已保存并发布到独立 Viewer，正在打开…', 'ok');
    window.open(res.url, '_blank', 'noopener');
  } catch (err) {
    toast(`发布失败：${err.message}`, 'error');
  } finally {
    btnPublish.disabled = false;
  }
});

// Theme toggle (283 Daylight default vs Theater Night)
const savedTheme = localStorage.getItem('studio-theme') === 'night' ? 'night' : 'day';
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  btnTheme.textContent = theme === 'day' ? '☀ 昼光' : '🌙 夜幕';
  localStorage.setItem('studio-theme', theme);
}
applyTheme(savedTheme);
btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'day' ? 'night' : 'day');
});

document.getElementById('btn-sse-reload').addEventListener('click', reloadLatestProject);
document.getElementById('btn-sse-review')?.addEventListener('click', () => {
  showConflictPrompt({ ...(activeConflictInfo || { mode: 'sse' }), openModal: true });
});
document.getElementById('btn-sse-dismiss').addEventListener('click', () => { sseBanner.hidden = true; });

btnConflictReload?.addEventListener('click', reloadLatestProject);
btnConflictOverwrite?.addEventListener('click', async () => {
  if (conflictDialogEl?.open) conflictDialogEl.close();
  await saveCurrentProject({
    force: true,
    reason: `网页覆盖外部更新(${activeConflictInfo?.remoteRevision ? `原v${activeConflictInfo.remoteRevision}` : '冲突'})`,
  });
});
const closeConflictKeepDraft = () => {
  if (conflictDialogEl?.open) conflictDialogEl.close();
  if (activeConflictInfo) sseBanner.hidden = false;
};
btnConflictKeep?.addEventListener('click', closeConflictKeepDraft);
btnConflictClose?.addEventListener('click', closeConflictKeepDraft);
conflictDialogEl?.addEventListener('cancel', ev => {
  ev.preventDefault();
  closeConflictKeepDraft();
});
conflictDialogEl?.addEventListener('click', ev => {
  if (ev.target === conflictDialogEl) closeConflictKeepDraft();
});

// Keyboard shortcuts
document.addEventListener('keydown', ev => {
  const inInput = ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName);

  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    saveCurrentProject();
    return;
  }
  if (ev.key === 'Escape') {
    if (conflictDialogEl?.open) { ev.preventDefault(); closeConflictKeepDraft(); return; }
    if (!exportMenu.hidden) { exportMenu.hidden = true; btnExportMenu.setAttribute('aria-expanded', 'false'); return; }
    if (!projectMenu.hidden) { projectMenu.hidden = true; btnProjectMenu.setAttribute('aria-expanded', 'false'); return; }
    if (drawers.isAnyOpen()) { drawers.closeAll(); return; }
    if (stagePane.isPlaying()) { stagePane.stopIfPlaying(); return; }
    if (inInput && typeof ev.target.blur === 'function') { ev.target.blur(); return; }
  }
  if (inInput) return;

  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
    ev.preventDefault();
    btnUndo.click();
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))) {
    ev.preventDefault();
    btnRedo.click();
    return;
  }
  if (ev.key === ' ' && !drawers.isAnyOpen()) {
    ev.preventDefault();
    stagePane.togglePlay();
    return;
  }
  if (ev.key.toLowerCase() === 't' && !drawers.isAnyOpen()) {
    ev.preventDefault();
    if (scriptPane.isSideOpen()) scriptPane.closeSide();
    else scriptPane.openTune();
    return;
  }
  if (ev.key.toLowerCase() === 'l' && !drawers.isAnyOpen()) {
    ev.preventDefault();
    scriptPane.openLog();
    return;
  }
  if (ev.altKey && (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' || ev.key === 'ArrowRight' || ev.key === 'ArrowDown')) {
    ev.preventDefault();
    ctx.moveSelectedRow(ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1);
    return;
  }
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key) && !drawers.isAnyOpen() && state.project) {
    ev.preventDefault();
    const flat = flattenRows(state.project);
    const idx = getSelectedFlatIndex();
    const delta = (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') ? -1 : 1;
    const next = flat[idx + delta];
    if (next) ctx.selectRowByUid(next.uid, { scroll: true });
  }
});

async function init() {
  stagePane.boot();
  if (window.innerWidth >= 1360) {
    scriptPane.openTune();
  }

  api.getBasicAssets().then(r => {
    if (r?.speakerIcons) {
      setAvailableSpeakerIcons(r.speakerIcons);
    }
    if (r?.diagnostics) {
      state.assetDiagnostics = r.diagnostics;
    }
    if (r?.labels) {
      stagePane.cacheLabels({
        bgMap: r.labels.bg,
        bgmMap: r.labels.bgm,
        seMap: r.labels.se,
        fgMap: r.labels.fg,
        textFrameMap: r.labels.textFrame,
      });
    }
    if (state.project) renderAll({ keepDom: false });
  }).catch(() => {});

  subscribeEvents(async ev => {
    if (!ev || !ev.projectId) return;
    await refreshProjectList().catch(() => {});
    if (!state.project || ev.projectId !== state.project.id) return;
    if (state.saving) return;
    if (ev.revision && ev.revision <= state.savedRevision) return;
    if (!state.dirty) {
      const fresh = await api.loadProject(state.project.id).catch(() => null);
      if (fresh) {
        loadProjectObject(fresh, { resetHistory: false });
        toast(`已同步外部更新（v${fresh.revision}）`);
      }
    } else {
      showConflictPrompt({
        mode: 'sse',
        remoteRevision: ev.revision,
        source: ev.source || ev.author || '外部',
        reason: ev.reason || '',
        openModal: true,
      });
    }
  });

  try {
    await refreshProjectList();
    if (state.projects.length > 0) {
      const latest = await api.loadProject(state.projects[0].id);
      loadProjectObject(latest, { resetHistory: true });
    } else {
      const starter = createProject({
        title: '283 试排剧本',
        rows: [
          {
            bg: '00001',
            speaker: '真乃',
            text: 'プロデューサーさん、おはようございます！',
            text_cn: '制作人先生，早上好！',
            textFrame: '001',
          },
        ],
      });
      loadProjectObject(starter, { resetHistory: true });
      state.savedFingerprint = '';
      state.dirty = true;
      updateTopbarState();
    }
  } catch (err) {
    toast(`初始化失败：${err.message}`, 'error');
  }
}

init();
