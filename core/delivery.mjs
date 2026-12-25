import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, jsonBytes } from './project-store.mjs';
import { studioMediaPattern, validateViewerRows, viewerRows } from './schema.mjs';
import { createZip } from './zip.mjs';

const MEDIA_VIEWER_PREFIX = {
  voice: 'assets/sounds/voice/events',
  bgm: 'assets/sounds/bgm',
  se: 'assets/sounds/se/event',
};

export function viewerLink(eventType, id, { previewMode = 'transCover' } = {}) {
  const base = `/viewer/?eventType=${encodeURIComponent(eventType)}&eventId=${encodeURIComponent(id)}`;
  if (previewMode === 'cn') return `${base}&language=cn`;
  if (previewMode === 'ja') return base;
  return `${base}&transCover=on`;
}

export async function packViewerEntries(project, { audioIngest, mounts = [] }) {
  const rows = validateViewerRows(viewerRows(project));
  const files = [{ name: `assets/json/studio/${project.id}.json`, data: jsonBytes(rows) }];
  const seenFiles = new Set([files[0].name]);

  const collectKind = async (kind, fieldName) => {
    const ids = new Set(
      rows
        .map(row => row[fieldName])
        .filter(v => typeof v === 'string' && studioMediaPattern.test(v)),
    );
    for (const mediaId of ids) {
      const targetName = `${MEDIA_VIEWER_PREFIX[kind]}/${mediaId}.m4a`;
      if (seenFiles.has(targetName)) continue;
      let bytes = null;
      const local = await audioIngest.resolveMediaPath(kind, mediaId);
      if (local) {
        bytes = await readFile(local);
      } else {
        for (const mount of mounts) {
          const relSub = MEDIA_VIEWER_PREFIX[kind].replace(/^assets\//, '');
          try {
            bytes = await readFile(path.join(mount, relSub, `${mediaId}.m4a`));
            break;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
      }
      if (!bytes) throw new Error(`找不到工程自制音频 (${kind})：${mediaId}`);
      seenFiles.add(targetName);
      files.push({ name: targetName, data: bytes });
    }
  };

  await collectKind('voice', 'voice');
  await collectKind('bgm', 'bgm');
  await collectKind('se', 'se');

  // Include non-vanilla textFrame PNGs from extra asset mounts so standalone Viewer renders all 38 colors
  const extraFrameIds = new Set(
    rows
      .map(row => row.textFrame)
      .filter(v => typeof v === 'string' && v && !['on', 'off', '001', '002', '003'].includes(v)),
  );
  for (const frameId of extraFrameIds) {
    const targetName = `assets/images/event/text_frame/${frameId}.png`;
    if (seenFiles.has(targetName)) continue;
    for (const mount of mounts) {
      try {
        const bytes = await readFile(path.join(mount, 'images/event/text_frame', `${frameId}.png`));
        seenFiles.add(targetName);
        files.push({ name: targetName, data: bytes });
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  // Include fg / middleFg overlay PNGs from extra asset mounts so standalone Viewer renders flashback/atmosphere overlays
  const fgIds = new Set(
    rows
      .flatMap(row => [row.fg, row.middleFg])
      .filter(v => typeof v === 'string' && v && !['on', 'off', 'fade_out'].includes(v)),
  );
  for (const fgId of fgIds) {
    const targetName = `assets/images/event/fg/${fgId}.png`;
    if (seenFiles.has(targetName)) continue;
    for (const mount of mounts) {
      try {
        const bytes = await readFile(path.join(mount, 'images/event/fg', `${fgId}.png`));
        seenFiles.add(targetName);
        files.push({ name: targetName, data: bytes });
        break;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  return { rows, files };
}

export async function exportViewerZip(project, { audioIngest, mounts = [] }) {
  const { files } = await packViewerEntries(project, { audioIngest, mounts });
  return {
    zip: createZip(files),
    entryNames: files.map(f => f.name),
  };
}

export async function publishToViewer(project, { viewerDir, audioIngest, mounts = [], previewMode = null }) {
  const { rows, files } = await packViewerEntries(project, { audioIngest, mounts });
  // Write audio assets before scenario JSON so Viewer never observes half-written state
  const ordered = [...files.slice(1), files[0]];
  for (const file of ordered) {
    await atomicWrite(path.join(viewerDir, file.name), file.data);
  }
  const mode = previewMode || project.settings?.previewMode || 'transCover';
  const url = viewerLink('studio', project.id, { previewMode: mode });
  return {
    url,
    standaloneUrl: `http://127.0.0.1:8000/${url.replace(/^\/viewer\//, '')}`,
    trackCount: rows.length,
    filesWritten: ordered.map(f => f.name),
  };
}
