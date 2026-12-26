import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectStore } from './project-store.mjs';
import { AudioIngest } from './audio-ingest.mjs';
import { AssetCatalog, expandAssetMounts } from './asset-catalog.mjs';
import { lintProject } from './linter.mjs';
import { importScpack } from './scpack-import.mjs';
import { exportViewerZip, publishToViewer } from './delivery.mjs';
import {
  applyMutations,
  buildStartFromRowTracks,
  computeStageStateAt,
  stripTrailingPeriods,
  syncAutoWaitTimes,
} from './scenario-model.mjs';
import { createProject, importScenario } from './schema.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_ROOT = path.resolve(__dirname, '..');

export function createStudioRuntime({
  dataDir = path.join(STUDIO_ROOT, '.data'),
  viewerDir = path.join(STUDIO_ROOT, 'viewer'),
  legacyStudioDir = path.join(STUDIO_ROOT, '..', 'shinycolors-story-player-and-studio-main'),
  extraAssets = [],
  ffmpegPath = null,
  pythonPath = null,
  onChange = null,
} = {}) {
  const resolvedViewer = path.resolve(viewerDir);
  const viewerAssets = path.join(resolvedViewer, 'assets');
  const viewerDownloads = path.join(resolvedViewer, 'downloads');
  const legacyViewerAssets = path.resolve(STUDIO_ROOT, '..', 'ShinyScenarioViewer-1.1', 'assets');
  const editorAssets = path.resolve(STUDIO_ROOT, '../../assets/enza-editor-assets/assets');
  const mounts = expandAssetMounts([
    ...extraAssets,
    viewerAssets,
    viewerDownloads,
    legacyViewerAssets,
    editorAssets,
  ]);

  const store = new ProjectStore(dataDir);
  const audioIngest = new AudioIngest({ dataDir, ffmpegPath, pythonPath });
  const catalog = new AssetCatalog({
    mounts,
    viewerDir: resolvedViewer,
    legacyStudioDir,
    dataDir,
    studioRoot: STUDIO_ROOT,
  });

  const emitChange = async event => {
    if (typeof onChange === 'function') {
      try { await onChange(event); } catch { /* ignore notification errors */ }
    }
  };

  return {
    studioRoot: STUDIO_ROOT,
    dataDir: path.resolve(dataDir),
    viewerDir: resolvedViewer,
    mounts,
    store,
    audioIngest,
    catalog,

    async listProjects() {
      return store.listProjects();
    },

    async loadProject(id) {
      return store.loadProject(id);
    },

    async saveProject(project, opts = {}) {
      const res = await store.saveProject(project, opts);
      await emitChange({
        type: 'project-updated',
        projectId: res.project.id,
        revision: res.project.revision,
        author: opts.author || 'ui',
        reason: opts.snapshotReason || 'save',
      });
      return res;
    },

    async createAndSaveProject(input, { author = 'ui' } = {}) {
      const project = createProject(input);
      const res = await store.saveProject(project, { skipSnapshot: true, author });
      await emitChange({
        type: 'project-created',
        projectId: res.project.id,
        revision: res.project.revision,
        author,
      });
      return res.project;
    },

    async importJsonAndSave(array, { id, title, author = 'ui' } = {}) {
      const project = importScenario(array, { id, title });
      const res = await store.saveProject(project, { skipSnapshot: true, author });
      await emitChange({
        type: 'project-created',
        projectId: res.project.id,
        revision: res.project.revision,
        author,
      });
      return res.project;
    },

    async importScpackAndSave({ scpackDir, projectId = null, groupByBeat = true, author = 'ui' }) {
      const imported = await importScpack({ scpackDir, audioIngest, projectId, groupByBeat });
      const existing = await store.tryLoadProject(imported.project.id);
      const saved = await store.saveProject(imported.project, {
        snapshotReason: existing ? `before-scpack-import:${path.basename(scpackDir)}` : null,
        author,
      });
      await emitChange({
        type: 'project-updated',
        projectId: saved.project.id,
        revision: saved.project.revision,
        author,
        reason: 'scpack-import',
      });
      return {
        project: saved.project,
        snapshot: saved.snapshot,
        importedMedia: imported.importedMedia,
        timingReport: imported.timingReport,
      };
    },

    async mutateProject(id, { expectedRevision, operations, reason = 'mutate', author = 'mcp', dryRun = false }) {
      const current = await store.loadProject(id);
      if (expectedRevision !== undefined && expectedRevision !== null && Number(expectedRevision) !== current.revision) {
        // Let store enforce exact ConflictError semantics
        await store.saveProject(current, { expectedRevision, skipSnapshot: true });
      }
      const { project: mutated, summary } = applyMutations(current, operations);
      if (dryRun) {
        return { dryRun: true, project: mutated, summary, revision: current.revision };
      }
      const saved = await store.saveProject(mutated, {
        expectedRevision: expectedRevision ?? current.revision,
        snapshotReason: reason,
        author,
      });
      await emitChange({
        type: 'project-updated',
        projectId: saved.project.id,
        revision: saved.project.revision,
        author,
        reason,
        summary,
      });
      return {
        dryRun: false,
        project: saved.project,
        snapshot: saved.snapshot,
        summary,
        revision: saved.project.revision,
      };
    },

    async normalizeProject(id, {
      expectedRevision,
      stripPeriods = false,
      syncTiming = false,
      author = 'ui',
      dryRun = false,
    }) {
      const current = await store.loadProject(id);
      let next = current;
      const report = { strippedPeriods: 0, timingUpdated: 0, maxDriftMs: 0, drifts: [] };
      if (stripPeriods) {
        const res = stripTrailingPeriods(next);
        next = res.project;
        report.strippedPeriods = res.changedCount;
      }
      if (syncTiming) {
        const res = syncAutoWaitTimes(next);
        next = res.project;
        report.timingUpdated = res.updatedCount;
        report.maxDriftMs = res.maxDriftMs;
        report.drifts = res.drifts;
      }
      if (dryRun || (report.strippedPeriods === 0 && report.timingUpdated === 0)) {
        return { dryRun, project: next, report, changed: report.strippedPeriods > 0 || report.timingUpdated > 0 };
      }
      const saved = await store.saveProject(next, {
        expectedRevision: expectedRevision ?? current.revision,
        snapshotReason: 'normalize',
        author,
      });
      await emitChange({
        type: 'project-updated',
        projectId: saved.project.id,
        revision: saved.project.revision,
        author,
        reason: 'normalize',
      });
      return { dryRun: false, project: saved.project, snapshot: saved.snapshot, report, changed: true };
    },

    async lint(projectOrId) {
      const project = typeof projectOrId === 'string' ? await store.loadProject(projectOrId) : projectOrId;
      return lintProject(project, { catalog, audioIngest, dataDir: path.resolve(dataDir) });
    },

    stageStateAt(project, flatIndex) {
      return computeStageStateAt(project, flatIndex);
    },

    startFromRowTracks(project, flatIndex, opts) {
      return buildStartFromRowTracks(project, flatIndex, opts);
    },

    async listSnapshots(id) {
      return store.listSnapshots(id);
    },

    async restoreSnapshot(id, snapshotId, opts = {}) {
      const res = await store.restoreSnapshot(id, snapshotId, opts);
      await emitChange({
        type: 'project-updated',
        projectId: res.project.id,
        revision: res.project.revision,
        author: opts.author || 'ui',
        reason: `restore:${snapshotId}`,
      });
      return res;
    },

    async exportZip(project) {
      return exportViewerZip(project, { audioIngest, mounts, dataDir: path.resolve(dataDir) });
    },

    async publish(project, opts = {}) {
      return publishToViewer(project, { viewerDir: resolvedViewer, audioIngest, mounts, dataDir: path.resolve(dataDir), ...opts });
    },
  };
}
