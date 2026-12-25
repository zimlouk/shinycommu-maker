import { createProject } from '/core/schema.mjs';
import {
  applyMutations,
  findRowByUid,
  flattenRows,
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
  dirty: false,
  saving: false,
  activeActId: null,
  selectedUid: null,
  multiSelectedUids: new Set(),
  playingFlatIndex: null,
  lintReport: { ok: true, errorCount: 0, warningCount: 0, issues: [] },
  dockMode: 'filmstrip', // 'filmstrip' | 'rhythm'
  undoStack: [],
  redoStack: [],
};

// DOM references
const projectSelect = document.getElementById('project-select');
const titleInput = document.getElementById('project-title');
const saveStateEl = document.getElementById('save-state');
const btnSave = document.getElementById('btn-save');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnPublish = document.getElementById('btn-publish');
const btnImport = document.getElementById('btn-import');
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
const toastRegion = document.getElementById('toast-region');

let lintTimer = null;

function toast(message, tone = 'info') {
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
  projectSelect.innerHTML = '';
  for (const p of state.projects) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.title} (${p.rowCount}行)`;
    if (state.project && p.id === state.project.id) opt.selected = true;
    projectSelect.appendChild(opt);
  }
  if (state.project && !state.projects.some(p => p.id === state.project.id)) {
    const opt = document.createElement('option');
    opt.value = state.project.id;
    opt.textContent = `${state.project.title} (未保存)`;
    opt.selected = true;
    projectSelect.prepend(opt);
  }
}

function ensureValidSelection() {
  if (!state.project) return;
  const flat = flattenRows(state.project);
  if (!flat.length) {
    state.selectedUid = null;
    state.activeActId = state.project.acts[0]?.id || null;
    return;
  }
  const loc = state.selectedUid ? findRowByUid(state.project, state.selectedUid) : null;
  if (loc) {
    state.activeActId = loc.act.id;
    return;
  }
  const act = state.project.acts.find(a => a.id === state.activeActId) || state.project.acts[0];
  state.activeActId = act.id;
  state.selectedUid = act.rows[0]?.uid || flat[0].uid;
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
  try {
    state.lintReport = await api.lintProject(state.project.id, state.project);
    updateTopbarState();
    scriptPane.render({ keepDom: true });
  } catch (_) {}
  return state.lintReport;
}

function renderAll({ scrubImmediate = false, scrollToSelected = false, keepDom = false } = {}) {
  ensureValidSelection();
  updateTopbarState();
  scriptPane.render({ scrollToSelected, keepDom });
  rhythmView.render({ scrollToSelected, keepDom });
  stagePane.scheduleScrub({ immediate: scrubImmediate });
}

function commitMutation(operations, label = '编辑', { keepDom = false, scrubImmediate = false } = {}) {
  if (!state.project) return null;
  pushUndoSnapshot();
  const { project: next, summary } = applyMutations(state.project, operations);
  state.project = next;
  state.dirty = true;
  if (summary.createdUids?.length === 1 && operations.some(o => o.op === 'insert' || o.op === 'add_act')) {
    state.selectedUid = summary.createdUids[0];
  }
  renderAll({ scrubImmediate, keepDom, scrollToSelected: !keepDom });
  scheduleLint();
  return summary;
}

function loadProjectObject(projectObj, { resetHistory = false } = {}) {
  stagePane.stopIfPlaying();
  audition.stop();
  state.project = structuredClone(projectObj);
  state.savedRevision = projectObj.revision || 1;
  state.dirty = false;
  state.multiSelectedUids.clear();
  state.playingFlatIndex = null;
  sseBanner.hidden = true;
  if (resetHistory) {
    state.undoStack = [];
    state.redoStack = [];
  }
  const firstAct = state.project.acts[0];
  state.activeActId = firstAct?.id || null;
  state.selectedUid = firstAct?.rows[0]?.uid || null;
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
  if (!state.project || state.saving) return;
  state.saving = true;
  updateTopbarState();
  try {
    const res = await api.saveProject(state.project, {
      expectedRevision: force ? undefined : state.savedRevision,
      snapshotReason: reason,
    });
    state.project = res.project;
    state.savedRevision = res.revision;
    state.dirty = false;
    sseBanner.hidden = true;
    await refreshProjectList();
    toast(`已保存（v${res.revision}）`, 'ok');
  } catch (err) {
    if (err.status === 409) {
      sseBannerText.textContent = `保存冲突：磁盘已是 v${err.payload?.currentRevision}，本地基于 v${state.savedRevision} 修改。`;
      sseBanner.hidden = false;
      toast('检测到版本冲突，请从顶部横幅选择载入最新或保留本地后重试', 'error');
    } else {
      toast(`保存失败：${err.message}`, 'error');
    }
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
  toast,
  refreshProjectList,
  loadProjectObject,
  runLint,
  saveCurrentProject,

  selectAct: actId => {
    scriptPane.flushPendingTiming();
    const act = state.project?.acts.find(a => a.id === actId);
    if (!act) return;
    state.activeActId = act.id;
    state.selectedUid = act.rows[0]?.uid || null;
    state.multiSelectedUids.clear();
    renderAll({ scrubImmediate: true, scrollToSelected: true });
  },

  selectRowByUid: (uid, { scroll = false } = {}) => {
    scriptPane.flushPendingTiming();
    const loc = state.project ? findRowByUid(state.project, uid) : null;
    if (!loc) return;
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
    if (!state.selectedUid) return;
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
    if (state.selectedUid) commitMutation([{ op: 'insert', afterUid: state.selectedUid, row: rowObj }], '插入事件行', { scrubImmediate: true });
    else commitMutation([{ op: 'insert', actId: state.activeActId, row: rowObj }], '插入事件行', { scrubImmediate: true });
  },

  moveSelectedRow: delta => {
    if (!state.project || !state.selectedUid) return;
    const loc = findRowByUid(state.project, state.selectedUid);
    if (!loc) return;
    const targetIdx = loc.rowIndex + delta;
    if (targetIdx < 0 || targetIdx >= loc.act.rows.length) return;
    commitMutation([{ op: 'move', uid: state.selectedUid, targetActId: loc.act.id, toIndex: targetIdx }], '移动行', { scrubImmediate: true });
  },

  splitSelectedRow: () => {
    if (!state.selectedUid) return;
    commitMutation([{ op: 'split', uid: state.selectedUid }], '拆分台词', { scrubImmediate: true });
    toast('已拆分为两行', 'ok');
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

  renameActiveAct: name => {
    if (!state.activeActId) return;
    commitMutation([{ op: 'rename_act', actId: state.activeActId, name }], '重命名幕');
  },

  addAct: () => {
    if (!state.project) return;
    const name = `第 ${state.project.acts.length + 1} 幕`;
    commitMutation([{ op: 'add_act', name, rows: [{}] }], '新增幕', { scrubImmediate: true });
    const added = state.project.acts[state.project.acts.length - 1];
    state.activeActId = added.id;
    state.selectedUid = added.rows[0]?.uid || null;
    renderAll({ scrubImmediate: true });
  },

  deleteActiveAct: () => {
    if (!state.project || state.project.acts.length <= 1) return;
    const curId = state.activeActId;
    commitMutation([{ op: 'delete_act', actId: curId }], '删除幕', { scrubImmediate: true });
    const first = state.project.acts[0];
    state.activeActId = first.id;
    state.selectedUid = first.rows[0]?.uid || null;
    renderAll({ scrubImmediate: true });
  },

  commitCharacterTransform: (charLabel, { x, y }) => {
    const row = getSelectedRow();
    if (!row) return;
    const nextPos = { x, y, order: row.charPosition?.order ?? 0 };
    ctx.patchSelectedRow({ charLabel, charPosition: nextPos }, `拖动 ${charLabel} 至 (${x}, ${y})`, { scrubImmediate: true });
  },

  focusCharacterEditor: charLabel => {
    const row = getSelectedRow();
    if (row && !row.charLabel && charLabel) {
      ctx.patchSelectedRow({ charLabel }, `选中角色 ${charLabel}`);
    }
    scriptPane.openTune();
  },

  upsertCastMember: member => {
    commitMutation([{ op: 'upsert_cast', member }], `登记角色 ${member.speaker || member.charLabel}`);
  },

  registerProjectMedia: (kind, id, meta) => {
    if (!state.project) return;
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

  syncProjectTiming: () => {
    if (!state.project) return;
    pushUndoSnapshot();
    const res = syncAutoWaitTimes(state.project);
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
      toast('请先填写章节标题再试看弹窗', 'error');
      return;
    }
    stagePane.previewChapterPopup({ ...cur, enabled: true, name });
  },

  openPicker: type => drawers.openPicker(type),
  cacheAssetLabels: labels => stagePane.cacheLabels(labels),
  resolveAssetLabel: (kind, id) => stagePane.getLabel(kind, id),
  flushPendingTiming: () => scriptPane.flushPendingTiming(),
};

const stagePane = createStagePane(ctx);
const scriptPane = createScriptPane(ctx);
const rhythmView = createRhythmView(ctx);
const drawers = createDrawers(ctx);

// ── Wiring: Header, HUD Material Buttons, Bottom Dock ───────
projectSelect.addEventListener('change', async () => {
  const id = projectSelect.value;
  if (!id || (state.project && id === state.project.id)) return;
  try {
    const proj = await api.loadProject(id);
    loadProjectObject(proj, { resetHistory: true });
  } catch (err) {
    toast(`打开工程失败：${err.message}`, 'error');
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
    effectTarget: { type: 'rect', color: '#000000', alpha: 0 },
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
document.getElementById('btn-normalize-periods').addEventListener('click', () => ctx.stripProjectPeriods());
document.getElementById('btn-sync-timing').addEventListener('click', () => ctx.syncProjectTiming());

// Batch actions
document.getElementById('btn-batch-merge').addEventListener('click', () => {
  const uids = [...state.multiSelectedUids];
  if (uids.length < 2) return;
  commitMutation([{ op: 'merge', uids }], '合并台词', { scrubImmediate: true });
  state.multiSelectedUids.clear();
  toast(`已合并 ${uids.length} 行台词`, 'ok');
});
document.getElementById('btn-batch-frame').addEventListener('click', () => {
  const uids = [...state.multiSelectedUids];
  if (!uids.length) return;
  const cur = getSelectedRow()?.textFrame || '001';
  const next = { '001': '002', '002': '003', '003': 'off', off: '001' }[cur] || '001';
  commitMutation([{ op: 'batch_update', uids, patch: { textFrame: next } }], `批量台词框 ${next}`, { scrubImmediate: true });
  toast(`已将 ${uids.length} 行台词框设为 ${next}`, 'ok');
});
document.getElementById('btn-batch-delete').addEventListener('click', () => {
  const uids = [...state.multiSelectedUids];
  if (!uids.length) return;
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
btnLint.addEventListener('click', () => drawers.openLintDrawer());
btnSnapshots.addEventListener('click', () => drawers.openSnapshotsDrawer());

btnUndo.addEventListener('click', () => {
  const prev = state.undoStack.pop();
  if (!prev) return;
  state.redoStack.push({ project: structuredClone(state.project), selectedUid: state.selectedUid, activeActId: state.activeActId });
  state.project = prev.project;
  state.selectedUid = prev.selectedUid;
  state.activeActId = prev.activeActId;
  state.dirty = true;
  renderAll({ scrubImmediate: true });
  scheduleLint();
});

btnRedo.addEventListener('click', () => {
  const next = state.redoStack.pop();
  if (!next) return;
  state.undoStack.push({ project: structuredClone(state.project), selectedUid: state.selectedUid, activeActId: state.activeActId });
  state.project = next.project;
  state.selectedUid = next.selectedUid;
  state.activeActId = next.activeActId;
  state.dirty = true;
  renderAll({ scrubImmediate: true });
  scheduleLint();
});

btnExportMenu.addEventListener('click', () => {
  const open = !exportMenu.hidden;
  exportMenu.hidden = open;
  btnExportMenu.setAttribute('aria-expanded', String(!open));
});
document.addEventListener('click', ev => {
  if (!exportMenu.hidden && !ev.target.closest('.dropdown')) {
    exportMenu.hidden = true;
    btnExportMenu.setAttribute('aria-expanded', 'false');
  }
});
document.getElementById('btn-export-json').addEventListener('click', async () => {
  exportMenu.hidden = true;
  try { await api.downloadBlob(state.project, 'json'); toast('剧情 JSON 已开始下载', 'ok'); }
  catch (err) { toast(`导出失败：${err.message}`, 'error'); }
});
document.getElementById('btn-export-zip').addEventListener('click', async () => {
  exportMenu.hidden = true;
  try { await api.downloadBlob(state.project, 'zip'); toast('Viewer ZIP 已打包下载', 'ok'); }
  catch (err) { toast(`打包失败：${err.message}`, 'error'); }
});
document.getElementById('btn-batch-voice').addEventListener('click', () => {
  exportMenu.hidden = true;
  drawers.openBatchVoiceDialog();
});

btnPublish.addEventListener('click', async () => {
  if (!state.project) return;
  btnPublish.disabled = true;
  try {
    if (state.dirty) await saveCurrentProject({ reason: 'before-publish' });
    const res = await api.publish(state.project, 'transCover');
    toast('已发布到 Viewer，正在打开…', 'ok');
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
  btnTheme.textContent = theme === 'day' ? '昼光' : '夜幕';
  localStorage.setItem('studio-theme', theme);
}
applyTheme(savedTheme);
btnTheme.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'day' ? 'night' : 'day');
});

document.getElementById('btn-sse-reload').addEventListener('click', async () => {
  if (!state.project) return;
  try {
    const fresh = await api.loadProject(state.project.id);
    loadProjectObject(fresh, { resetHistory: true });
    toast(`已载入最新版本 v${fresh.revision}`, 'ok');
  } catch (err) {
    toast(`载入失败：${err.message}`, 'error');
  }
});
document.getElementById('btn-sse-dismiss').addEventListener('click', () => { sseBanner.hidden = true; });

// Keyboard shortcuts
document.addEventListener('keydown', ev => {
  const inInput = ev.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName);

  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
    ev.preventDefault();
    saveCurrentProject();
    return;
  }
  if (ev.key === 'Escape') {
    if (!exportMenu.hidden) { exportMenu.hidden = true; return; }
    if (drawers.isAnyOpen()) { drawers.closeAll(); return; }
    if (scriptPane.isSideOpen()) { scriptPane.closeSide(); return; }
    if (stagePane.isPlaying()) { stagePane.stopIfPlaying(); return; }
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
    if (r?.labels) {
      stagePane.cacheLabels({
        bgMap: r.labels.bg,
        bgmMap: r.labels.bgm,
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
    if (ev.revision && ev.revision === state.savedRevision) return;
    if (!state.dirty) {
      const fresh = await api.loadProject(state.project.id).catch(() => null);
      if (fresh) {
        loadProjectObject(fresh, { resetHistory: false });
        toast(`已同步外部更新（v${fresh.revision}）`);
      }
    } else {
      sseBannerText.textContent = `协作工具（${ev.source || '外部'}）更新了本工程至 v${ev.revision || '?'}，而当前有未保存修改。`;
      sseBanner.hidden = false;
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
      state.dirty = true;
      updateTopbarState();
    }
  } catch (err) {
    toast(`初始化失败：${err.message}`, 'error');
  }
}

init();
