import { execFile, spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { atomicWrite } from './project-store.mjs';
import { projectIdPattern, slugifyId, studioMediaPattern } from './schema.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PYAV_SCRIPT = path.join(__dirname, 'pyav_transcode.py');

export const VALID_MEDIA_KINDS = new Set(['voice', 'bgm', 'se']);
export const ALLOWED_AUDIO_EXT = /^\.(?:m4a|wav|mp3|ogg|opus|flac|aac|webm|mp4)$/i;
export const MAX_AUDIO_BYTES = 80 * 1024 * 1024;

function isValidM4aHeader(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp';
}

async function detectPython(preferred) {
  const candidates = [
    preferred,
    process.env.STUDIO_PYTHON,
    'python',
    'python3',
    ...(process.platform === 'win32'
      ? ['C:\\Python314\\python.exe', 'C:\\Python313\\python.exe', 'C:\\Python312\\python.exe']
      : []),
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['-c', 'import av'], { windowsHide: true, timeout: 8000 });
      return bin;
    } catch {
      // try next candidate
    }
  }
  return null;
}

async function detectFfmpeg(preferred) {
  const bin = preferred || process.env.STUDIO_FFMPEG || 'ffmpeg';
  try {
    await execFileAsync(bin, ['-version'], { windowsHide: true, timeout: 5000 });
    return bin;
  } catch {
    return null;
  }
}

export class AudioIngest {
  constructor({ dataDir, ffmpegPath = null, pythonPath = null } = {}) {
    this.dataDir = path.resolve(dataDir);
    this.mediaDir = path.join(this.dataDir, 'media');
    this.legacyVoicesDir = path.join(this.dataDir, 'voices');
    this._preferredFfmpeg = ffmpegPath;
    this._preferredPython = pythonPath;
    this._backendPromise = null;
  }

  async _getBackends() {
    if (!this._backendPromise) {
      this._backendPromise = (async () => {
        const [ffmpeg, python] = await Promise.all([
          detectFfmpeg(this._preferredFfmpeg),
          detectPython(this._preferredPython),
        ]);
        return { ffmpeg, python };
      })();
    }
    return this._backendPromise;
  }

  mediaFilePath(projectId, kind, slug) {
    if (!projectIdPattern.test(projectId)) throw new Error(`无效工程 ID：${projectId}`);
    if (!VALID_MEDIA_KINDS.has(kind)) throw new Error(`不支持的音频类型：${kind}`);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(slug)) throw new Error(`无效音频标识：${slug}`);
    return path.join(this.mediaDir, projectId, kind, `${slug}.m4a`);
  }

  async resolveMediaPath(kind, mediaId) {
    if (!VALID_MEDIA_KINDS.has(kind)) return null;
    const match = studioMediaPattern.exec(String(mediaId || ''));
    if (!match) return null;
    const [, projectId, slug] = match;
    const primary = path.join(this.mediaDir, projectId, kind, `${slug}.m4a`);
    const st = await stat(primary).catch(() => null);
    if (st?.isFile()) return primary;
    if (kind === 'voice') {
      const legacy = path.join(this.legacyVoicesDir, 'studio', projectId, `${slug}.m4a`);
      const st2 = await stat(legacy).catch(() => null);
      if (st2?.isFile()) return legacy;
    }
    return null;
  }

  async probeFile(filePath) {
    const { python } = await this._getBackends();
    if (!python) return { durationMs: null };
    try {
      const { stdout } = await execFileAsync(python, [PYAV_SCRIPT, 'probe', filePath], {
        windowsHide: true,
        timeout: 30000,
      });
      return JSON.parse(stdout);
    } catch {
      return { durationMs: null };
    }
  }

  async runPyAvBatch(jobs) {
    if (!jobs.length) return [];
    const { python } = await this._getBackends();
    if (!python) throw new Error('本机未检测到可用的 FFmpeg 或 Python PyAV，无法转换非 M4A 音频');
    return new Promise((resolve, reject) => {
      const child = spawn(python, [PYAV_SCRIPT, 'batch'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const out = [];
      const err = [];
      child.stdout.on('data', chunk => out.push(chunk));
      child.stderr.on('data', chunk => err.push(chunk));
      child.on('error', reject);
      child.on('close', code => {
        if (code !== 0) {
          reject(new Error(`PyAV 批量处理失败: ${Buffer.concat(err).toString('utf8').trim() || code}`));
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(out).toString('utf8')));
        } catch (parseErr) {
          reject(parseErr);
        }
      });
      child.stdin.end(JSON.stringify(jobs));
    });
  }

  async _transcodeFile(srcPath, destPath) {
    const { ffmpeg, python } = await this._getBackends();
    await mkdir(path.dirname(destPath), { recursive: true });
    const tempOut = `${destPath}.${randomUUID().slice(0, 8)}.tmp.m4a`;
    try {
      if (ffmpeg) {
        await execFileAsync(
          ffmpeg,
          ['-nostdin', '-loglevel', 'error', '-y', '-i', srcPath, '-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tempOut],
          { windowsHide: true, timeout: 60000 },
        );
        await rename(tempOut, destPath);
        const probed = await this.probeFile(destPath);
        return { durationMs: probed.durationMs ?? null, transcoder: 'ffmpeg' };
      }
      if (python) {
        const { stdout } = await execFileAsync(
          python,
          [PYAV_SCRIPT, 'transcode', srcPath, tempOut],
          { windowsHide: true, timeout: 120000 },
        );
        const info = JSON.parse(stdout);
        await rename(tempOut, destPath);
        return { durationMs: info.durationMs ?? null, transcoder: 'pyav' };
      }
      throw new Error('请使用 M4A，或安装 FFmpeg / Python PyAV 以导入其他音频格式');
    } finally {
      await rm(tempOut, { force: true });
    }
  }

  async ingestBuffer({ projectId, kind = 'voice', buffer, filename = 'audio.m4a', slug = null, title = null }) {
    if (!VALID_MEDIA_KINDS.has(kind)) throw new Error(`不支持的音频类型：${kind}`);
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('音频文件为空');
    if (buffer.length > MAX_AUDIO_BYTES) throw new Error('音频文件超过 80MB 上限');
    const ext = path.extname(filename || '.m4a').toLowerCase();
    if (!ALLOWED_AUDIO_EXT.test(ext)) throw new Error(`音频格式不受支持：${ext}`);

    const finalSlug = slug ? slugifyId(slug, kind) : `${slugifyId(filename, kind)}_${randomUUID().slice(0, 6)}`;
    const dest = this.mediaFilePath(projectId, kind, finalSlug);
    const id = `studio/${projectId}/${finalSlug}`;

    let durationMs = null;
    if (ext === '.m4a') {
      if (!isValidM4aHeader(buffer)) throw new Error('无效的 M4A 文件（缺少 ftyp 头）');
      await atomicWrite(dest, buffer);
      const probed = await this.probeFile(dest);
      durationMs = probed.durationMs ?? null;
    } else {
      const tempIn = `${dest}.${randomUUID().slice(0, 8)}${ext}`;
      await mkdir(path.dirname(dest), { recursive: true });
      try {
        await writeFile(tempIn, buffer);
        const res = await this._transcodeFile(tempIn, dest);
        durationMs = res.durationMs;
      } finally {
        await rm(tempIn, { force: true });
      }
    }

    const st = await stat(dest);
    return {
      id,
      kind,
      slug: finalSlug,
      title: title || path.basename(filename, ext),
      durationMs,
      bytes: st.size,
      filePath: dest,
    };
  }

  async ingestLocalFile({ projectId, kind = 'voice', filePath, slug = null, title = null }) {
    const resolved = path.resolve(filePath);
    const ext = path.extname(resolved).toLowerCase();
    if (!ALLOWED_AUDIO_EXT.test(ext)) throw new Error(`音频格式不受支持：${ext}`);
    const st = await stat(resolved).catch(() => null);
    if (!st?.isFile()) throw new Error(`音频文件不存在：${resolved}`);
    if (st.size > MAX_AUDIO_BYTES) throw new Error('音频文件超过 80MB 上限');

    const finalSlug = slug ? slugifyId(slug, kind) : `${slugifyId(path.basename(resolved), kind)}_${randomUUID().slice(0, 6)}`;
    const dest = this.mediaFilePath(projectId, kind, finalSlug);
    const id = `studio/${projectId}/${finalSlug}`;

    let durationMs = null;
    if (ext === '.m4a') {
      const bytes = await readFile(resolved);
      if (!isValidM4aHeader(bytes)) throw new Error(`无效的 M4A 文件：${resolved}`);
      await atomicWrite(dest, bytes);
      const probed = await this.probeFile(dest);
      durationMs = probed.durationMs ?? null;
    } else {
      const res = await this._transcodeFile(resolved, dest);
      durationMs = res.durationMs;
    }

    const outStat = await stat(dest);
    return {
      id,
      kind,
      slug: finalSlug,
      title: title || path.basename(resolved, ext),
      durationMs,
      bytes: outStat.size,
      filePath: dest,
    };
  }

  /**
   * High-throughput batch local file ingest using single-process PyAV when transcoding many files.
   */
  async ingestLocalBatch({ projectId, items }) {
    const results = [];
    const pyavJobs = [];
    const jobMeta = new Map();

    for (const item of items) {
      const { kind = 'voice', filePath, slug, title, extra = {} } = item;
      const resolved = path.resolve(filePath);
      const ext = path.extname(resolved).toLowerCase();
      if (!ALLOWED_AUDIO_EXT.test(ext)) throw new Error(`音频格式不受支持：${ext}`);
      const finalSlug = slug ? slugifyId(slug, kind) : `${slugifyId(path.basename(resolved), kind)}_${randomUUID().slice(0, 6)}`;
      const dest = this.mediaFilePath(projectId, kind, finalSlug);
      const id = `studio/${projectId}/${finalSlug}`;
      await mkdir(path.dirname(dest), { recursive: true });

      if (ext === '.m4a') {
        const bytes = await readFile(resolved);
        if (!isValidM4aHeader(bytes)) throw new Error(`无效的 M4A 文件：${resolved}`);
        await atomicWrite(dest, bytes);
        pyavJobs.push({ id, op: 'probe', src: dest });
        jobMeta.set(id, { id, kind, slug: finalSlug, title: title || path.basename(resolved, ext), filePath: dest, extra });
      } else {
        pyavJobs.push({ id, op: 'transcode', src: resolved, dst: dest });
        jobMeta.set(id, { id, kind, slug: finalSlug, title: title || path.basename(resolved, ext), filePath: dest, extra });
      }
    }

    if (pyavJobs.length) {
      const { python } = await this._getBackends();
      if (python) {
        const batchOut = await this.runPyAvBatch(pyavJobs);
        for (const res of batchOut) {
          const meta = jobMeta.get(res.id);
          if (!res.ok) throw new Error(`音频处理失败 (${meta?.title || res.id}): ${res.error}`);
          const st = await stat(meta.filePath);
          results.push({ ...meta, durationMs: res.durationMs ?? null, bytes: st.size });
        }
      } else {
        // Fallback one-by-one (e.g. ffmpeg-only machine)
        for (const item of items) {
          const single = await this.ingestLocalFile({ projectId, ...item });
          results.push({ ...single, extra: item.extra || {} });
        }
      }
    }
    return results;
  }
}
