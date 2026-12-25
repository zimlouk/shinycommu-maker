import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { projectIdPattern, upgradeProject, validateProject } from './schema.mjs';

const MAX_SNAPSHOTS = 50;

export class ConflictError extends Error {
  constructor(message, { currentRevision, expectedRevision }) {
    super(message);
    this.name = 'ConflictError';
    this.statusCode = 409;
    this.currentRevision = currentRevision;
    this.expectedRevision = expectedRevision;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.statusCode = 404;
  }
}

export async function atomicWrite(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, bytes);
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export function jsonBytes(value) {
  return Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
}

async function safeReaddir(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export class ProjectStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.projectsDir = path.join(this.dataDir, 'projects');
    this.snapshotsDir = path.join(this.dataDir, 'snapshots');
    this.mediaDir = path.join(this.dataDir, 'media');
    this.legacyVoicesDir = path.join(this.dataDir, 'voices');
  }

  projectPath(id) {
    if (!projectIdPattern.test(id)) throw new Error(`无效的工程 ID：${id}`);
    return path.join(this.projectsDir, `${id}.json`);
  }

  snapshotDirFor(id) {
    if (!projectIdPattern.test(id)) throw new Error(`无效的工程 ID：${id}`);
    return path.join(this.snapshotsDir, id);
  }

  async listProjects() {
    const items = [];
    for (const entry of await safeReaddir(this.projectsDir)) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = path.basename(entry.name, '.json');
      if (!projectIdPattern.test(id)) continue;
      try {
        const raw = JSON.parse(await readFile(path.join(this.projectsDir, entry.name), 'utf8'));
        const project = upgradeProject(raw, id);
        const rowCount = project.acts.reduce((sum, act) => sum + act.rows.length, 0);
        items.push({
          id: project.id,
          title: project.title,
          revision: project.revision,
          actCount: project.acts.length,
          rowCount,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        });
      } catch {
        // Ignore corrupted stray files during listing
      }
    }
    return items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  async loadProject(id) {
    const file = this.projectPath(id);
    let raw;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new NotFoundError(`工程不存在：${id}`);
      throw error;
    }
    return upgradeProject(raw, id);
  }

  async tryLoadProject(id) {
    try {
      return await this.loadProject(id);
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }

  async createSnapshot(project, { reason = 'auto', author = 'system' } = {}) {
    const valid = validateProject(project);
    const dir = this.snapshotDirFor(valid.id);
    const revStr = String(valid.revision).padStart(5, '0');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const snapshotId = `rev-${revStr}-${stamp}-${randomUUID().slice(0, 6)}`;
    const record = {
      snapshotId,
      projectId: valid.id,
      revision: valid.revision,
      title: valid.title,
      reason,
      author,
      createdAt: new Date().toISOString(),
      rowCount: valid.acts.reduce((sum, a) => sum + a.rows.length, 0),
      project: valid,
    };
    await atomicWrite(path.join(dir, `${snapshotId}.json`), jsonBytes(record));
    await this._pruneSnapshots(dir);
    return {
      snapshotId: record.snapshotId,
      revision: record.revision,
      title: record.title,
      reason: record.reason,
      author: record.author,
      createdAt: record.createdAt,
      rowCount: record.rowCount,
    };
  }

  async _pruneSnapshots(dir) {
    const entries = (await safeReaddir(dir))
      .filter(e => e.isFile() && e.name.endsWith('.json'))
      .map(e => e.name)
      .sort();
    if (entries.length <= MAX_SNAPSHOTS) return;
    const toRemove = entries.slice(0, entries.length - MAX_SNAPSHOTS);
    await Promise.all(toRemove.map(name => rm(path.join(dir, name), { force: true })));
  }

  async saveProject(project, {
    expectedRevision = undefined,
    snapshotReason = null,
    author = 'ui',
    skipSnapshot = false,
  } = {}) {
    const incoming = upgradeProject(project, project?.id);
    const existing = await this.tryLoadProject(incoming.id);

    if (existing && expectedRevision !== undefined && expectedRevision !== null) {
      if (Number(expectedRevision) !== existing.revision) {
        throw new ConflictError(
          `工程版本冲突：期望 rev ${expectedRevision}，当前最新为 rev ${existing.revision}，请先刷新再提交`,
          { currentRevision: existing.revision, expectedRevision: Number(expectedRevision) },
        );
      }
    }

    let snapshot = null;
    if (existing && !skipSnapshot && snapshotReason) {
      snapshot = await this.createSnapshot(existing, { reason: snapshotReason, author });
    }

    const next = structuredClone(incoming);
    next.revision = existing ? existing.revision + 1 : Math.max(1, incoming.revision || 1);
    next.createdAt = existing?.createdAt || incoming.createdAt || new Date().toISOString();
    next.updatedAt = new Date().toISOString();

    const valid = validateProject(next, incoming.id);
    await atomicWrite(this.projectPath(valid.id), jsonBytes(valid));
    return { project: valid, snapshot };
  }

  async listSnapshots(id) {
    const dir = this.snapshotDirFor(id);
    const list = [];
    for (const entry of await safeReaddir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const record = JSON.parse(await readFile(path.join(dir, entry.name), 'utf8'));
        list.push({
          snapshotId: record.snapshotId,
          revision: record.revision,
          title: record.title,
          reason: record.reason,
          author: record.author,
          createdAt: record.createdAt,
          rowCount: record.rowCount,
        });
      } catch {
        // Ignore broken snapshot files
      }
    }
    return list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  async restoreSnapshot(id, snapshotId, { expectedRevision = undefined, author = 'ui' } = {}) {
    if (!/^[a-zA-Z0-9._-]+$/.test(String(snapshotId || ''))) {
      throw new Error('快照 ID 格式无效');
    }
    const file = path.join(this.snapshotDirFor(id), `${snapshotId}.json`);
    let record;
    try {
      record = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new NotFoundError(`快照不存在：${snapshotId}`);
      throw error;
    }
    const restored = upgradeProject(record.project, id);
    const { project, snapshot: safetySnapshot } = await this.saveProject(restored, {
      expectedRevision,
      snapshotReason: `before-restore:${snapshotId}`,
      author,
    });
    return {
      project,
      restoredFrom: { snapshotId: record.snapshotId, revision: record.revision, reason: record.reason },
      safetySnapshot,
    };
  }
}
