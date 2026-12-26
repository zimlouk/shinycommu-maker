import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, jsonBytes } from './project-store.mjs';
import { resolveMountedAssetFile, resolveStudioBgPath } from './asset-catalog.mjs';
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

export async function packViewerEntries(project, { audioIngest, mounts = [], dataDir = null }) {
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

  // Include Studio-uploaded custom background images (`studio/<projectId>/<slug>`)
  const customBgIds = new Set(
    rows
      .map(row => row.bg)
      .filter(v => typeof v === 'string' && studioMediaPattern.test(v)),
  );
  for (const bgId of customBgIds) {
    const targetName = `assets/images/event/bg/${bgId}.jpg`;
    if (seenFiles.has(targetName)) continue;
    const baseData = dataDir || audioIngest?.dataDir;
    const resolved = await resolveStudioBgPath(baseData, bgId);
    if (!resolved) throw new Error(`找不到工程自制背景图：${bgId}`);
    seenFiles.add(targetName);
    files.push({ name: targetName, data: await readFile(resolved) });
  }

  // Include non-vanilla textFrame PNGs from extra asset mounts so standalone Viewer renders all 38 colors
  const extraFrameIds = new Set(
    rows
      .map(row => row.textFrame)
      .filter(v => typeof v === 'string' && v && !['on', 'off', '001', '002', '003'].includes(v)),
  );
  for (const frameId of extraFrameIds) {
    const targetName = `assets/images/event/text_frame/${frameId}.png`;
    if (seenFiles.has(targetName)) continue;
    const hit = await resolveMountedAssetFile(mounts, `images/event/text_frame/${frameId}.png`);
    if (hit) {
      seenFiles.add(targetName);
      files.push({ name: targetName, data: await readFile(hit) });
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
    const hit = await resolveMountedAssetFile(mounts, `images/event/fg/${fgId}.png`);
    if (hit) {
      seenFiles.add(targetName);
      files.push({ name: targetName, data: await readFile(hit) });
    }
  }

  // Include Chapter Title Popup icon (custom uploaded or mounted card art/icon)
  const popupMeta = rows[0]?.chapterPopup;
  if (popupMeta) {
    const relIcon = popupMeta.iconAsset
      ? String(popupMeta.iconAsset).replace(/^\/+/, '').replace(/^assets\//i, '')
      : (popupMeta.cardId
        ? `images/content/${String(popupMeta.cardId).startsWith('2') ? 'support_idols' : 'idols'}/icon/${popupMeta.cardId}.png`
        : '');
    if (relIcon) {
      const targetName = `assets/${relIcon}`;
      if (!seenFiles.has(targetName)) {
        let iconBytes = null;
        const customMatch = /^images\/studio-popup\/([a-zA-Z0-9][a-zA-Z0-9_-]{1,63})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,95})$/.exec(relIcon);
        if (customMatch && (dataDir || audioIngest?.dataDir)) {
          const baseData = dataDir || audioIngest.dataDir;
          try {
            iconBytes = await readFile(path.join(baseData, 'media', 'popup', customMatch[1], customMatch[2]));
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        if (!iconBytes) {
          for (const mount of mounts) {
            try {
              iconBytes = await readFile(path.join(mount, relIcon));
              break;
            } catch (error) {
              if (error.code !== 'ENOENT') throw error;
            }
          }
        }
        if (iconBytes) {
          seenFiles.add(targetName);
          files.push({ name: targetName, data: iconBytes });
        }
      }
    }
  }

  return { rows, files };
}

export async function exportViewerZip(project, { audioIngest, mounts = [], dataDir = null }) {
  const { files } = await packViewerEntries(project, { audioIngest, mounts, dataDir });
  return {
    zip: createZip(files),
    entryNames: files.map(f => f.name),
  };
}

export async function publishToViewer(project, { viewerDir, audioIngest, mounts = [], dataDir = null, previewMode = null }) {
  const { rows, files } = await packViewerEntries(project, { audioIngest, mounts, dataDir });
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
