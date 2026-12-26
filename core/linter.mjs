import {
  VIEWER_AUTO_BASE_WAIT_MS,
  chinese,
  dialogue,
  japanese,
  studioMediaPattern,
  validateProject,
} from './schema.mjs';
import { flattenRows } from './scenario-model.mjs';
import { resolveStudioBgPath } from './asset-catalog.mjs';

const PRESERVED_CMDS = new Set(['on', 'off', 'pause', 'resume', 'fade_out', 'rect', 'circle']);

function isAssetCommand(val) {
  return typeof val === 'string' && PRESERVED_CMDS.has(val);
}

export async function lintProject(project, { catalog = null, audioIngest = null, dataDir = null } = {}) {
  const valid = validateProject(project);
  const flat = flattenRows(valid);
  const issues = [];
  const push = (severity, code, entry, message, hint = '') => {
    issues.push({
      severity,
      code,
      uid: entry?.uid ?? null,
      flatIndex: entry?.flatIndex ?? null,
      actId: entry?.actId ?? null,
      rowIndex: entry?.rowIndex ?? null,
      message,
      hint,
    });
  };

  if (!flat.length || flat.every(e => Object.keys(e.row).every(k => k === 'uid' || k === '_studio'))) {
    push('error', 'EMPTY_PROJECT', flat[0], '工程尚无任何有效台词或演出行', '添加至少一行台词或演出');
  }

  // 1. Label & Select integrity
  const labels = new Map();
  for (const entry of flat) {
    const { row } = entry;
    if (row.label) {
      if (labels.has(row.label)) {
        push('error', 'DUPLICATE_LABEL', entry, `跳转标签重复：${row.label}`, '修改为唯一标签名');
      } else {
        labels.set(row.label, entry);
      }
    }
  }
  for (const entry of flat) {
    const { row } = entry;
    if (row.nextLabel && !labels.has(row.nextLabel)) {
      push('error', 'MISSING_NEXT_LABEL', entry, `找不到跳转目标：${row.nextLabel}`, '检查目标行是否设置了相同 label');
    }
    if (row.select && !row.nextLabel) {
      push('error', 'SELECT_WITHOUT_TARGET', entry, '选项尚未设置跳转目标 (nextLabel)', '在检查器里指定跳转行');
    }
  }

  // 2. Asset existence checks
  const checkAsset = async (entry, kind, value, fieldLabel) => {
    if (!value || typeof value !== 'string' || isAssetCommand(value)) return;
    if (studioMediaPattern.test(value)) {
      if (kind === 'bg') {
        const baseData = dataDir || audioIngest?.dataDir;
        if (baseData) {
          const resolved = await resolveStudioBgPath(baseData, value);
          if (!resolved) {
            push('error', 'MISSING_MEDIA', entry, `找不到自制${fieldLabel}图片：${value}`, '重新上传背景图或切换其他背景');
          }
        }
        return;
      }
      if (audioIngest) {
        const resolved = await audioIngest.resolveMediaPath(kind, value);
        if (!resolved) {
          push('error', 'MISSING_MEDIA', entry, `找不到自制${fieldLabel}文件：${value}`, '重新导入对应音频或清除字段');
        }
      }
      return;
    }
    if (catalog) {
      const ok = await catalog.hasAsset(kind, value);
      if (!ok) {
        push('error', 'MISSING_ASSET', entry, `找不到游戏${fieldLabel}资源：${value}`, '检查资源 ID 是否存在于已挂载目录');
      }
    }
  };

  // 3. Cumulative AUTO timing & staging heuristics
  const baseWait = valid.settings?.viewerAutoBaseWaitMs ?? VIEWER_AUTO_BASE_WAIT_MS;
  let activeBgm = null;
  let segTime = 0;
  let seenDialogueInSeg = false;
  const charHadSingleAnim = new Set();
  const charSpineRef = new Map();

  for (let i = 0; i < flat.length; i += 1) {
    const entry = flat[i];
    const { row } = entry;
    const studio = row._studio || {};

    await checkAsset(entry, 'bg', row.bg, '背景');
    await checkAsset(entry, 'fg', row.fg, '前景');
    await checkAsset(entry, 'middleFg', row.middleFg, '中景');
    await checkAsset(entry, 'still', row.still, '静态 CG');
    await checkAsset(entry, 'bgm', row.bgm, 'BGM');
    await checkAsset(entry, 'se', row.se, '音效');
    if (row.voice && !isAssetCommand(row.voice) && studioMediaPattern.test(row.voice)) {
      await checkAsset(entry, 'voice', row.voice, '配音');
    }
    if (row.charType && row.charId) {
      const ref = { type: row.charType, category: row.charCategory || 'stand', id: row.charId };
      if (row.charLabel) charSpineRef.set(row.charLabel, ref);
      if (catalog) {
        const spineKey = `${ref.type}/${ref.category}/${ref.id}`;
        const ok = await catalog.hasAsset('spine', spineKey);
        if (!ok) {
          push('error', 'MISSING_SPINE', entry, `找不到 Spine 立绘：${spineKey}`, '从已挂载 Spine 列表中重新选择');
        }
      }
    }

    // Track AUTO slot drift per BGM segment
    if (typeof row.bgm === 'string' && row.bgm && !isAssetCommand(row.bgm)) {
      activeBgm = row.bgm;
      segTime = 0;
      seenDialogueInSeg = false;
    } else if (row.bgm === 'off' || row.bgm === 'fade_out') {
      activeBgm = null;
      segTime = 0;
      seenDialogueInSeg = false;
    }

    if (dialogue(row)) {
      if (typeof studio.slotMs === 'number' && studio.slotMs > 0) {
        const expectedAuto = Math.max(1, Math.round(studio.slotMs) - baseWait);
        if (row.autoWaitTime !== expectedAuto) {
          push(
            'warning',
            'AUTO_WAIT_OUT_OF_SYNC',
            entry,
            `autoWaitTime (${row.autoWaitTime ?? '未设'}) 与 slotMs (${studio.slotMs}) 换算值 (${expectedAuto}) 不一致`,
            '执行「同步整轨计时」自动重算',
          );
        }
        const effectiveAuto = typeof row.autoWaitTime === 'number' ? row.autoWaitTime : expectedAuto;
        if (activeBgm && typeof studio.sourceStartMs === 'number') {
          const drift = segTime - Math.round(studio.sourceStartMs);
          if (Math.abs(drift) > 5) {
            push(
              'error',
              'SLOT_TIMING_DRIFT',
              entry,
              `整轨对齐偏移 ${drift > 0 ? '+' : ''}${drift} ms（累计 ${segTime} ms vs 原音 ${studio.sourceStartMs} ms）`,
              '检查前导空镜 waitTime 与前序句的 slotMs',
            );
          }
        }
        segTime += baseWait + effectiveAuto;
        seenDialogueInSeg = true;
      }

      const ja = japanese(row);
      const cn = chinese(row);
      if (ja && /。[」』）\)]*\s*$/u.test(ja)) {
        push('warning', 'TRAILING_PERIOD', entry, '日文句末包含句号「。」（原版 enza 习惯省略句尾句号）', '可执行一键去句末句号');
      }
      if (cn && /[\r\n]/.test(cn)) {
        push('warning', 'TEXT_CN_MULTILINE', entry, '中文台词含手动换行，TransCover 底栏建议保持单行', '导出时会自动合并为单行，也可手动清理');
      }
    } else if (row.waitType === 'time' && typeof row.waitTime === 'number' && activeBgm && !seenDialogueInSeg) {
      segTime += Math.round(row.waitTime);
    }

    // Residual frame heuristic: exit on row i, bg change on row i+1 with no dialogue/wait between
    const isExit = row.charEffect?.type === 'to' && row.charEffect.alpha === 0;
    if (isExit && !row.bg && !dialogue(row) && !row.waitType && i + 1 < flat.length) {
      const nextRow = flat[i + 1].row;
      if (nextRow.bg && !nextRow.charEffect) {
        push(
          'warning',
          'EXIT_BG_SPLIT_RESIDUAL',
          entry,
          '立绘退场与下一行切背景分在两行，可能在 Viewer 中产生 1 帧立绘残留',
          '建议将退场与切背景合并到同一行执行',
        );
      }
    }

    // Relay animation looping risk check (e.g. arm_up_R placed directly in charAnim1)
    if (row.charAnim1 && row.charAnim1Loop !== false) {
      let isRelay = false;
      const ref = row.charLabel ? charSpineRef.get(row.charLabel) : null;
      if (ref && catalog && typeof catalog.getSpineAnimations === 'function') {
        try {
          const animInfo = await catalog.getSpineAnimations(ref.type, ref.category, ref.id);
          if (animInfo?.relayAnims?.includes(row.charAnim1)) isRelay = true;
        } catch (_) {}
      } else if (/^arm_/i.test(row.charAnim1)) {
        isRelay = true;
      }
      if (isRelay) {
        push(
          'warning',
          'RELAY_ANIM_IN_ANIM1',
          entry,
          `主动作 charAnim1 (${row.charAnim1}) 是短过渡中继动画（无 loop_start），默认循环播放会导致立绘抽搐`,
          '建议改用目标待机动作（如 wait1，由前序动作自动触发一次中继过渡），或显式设 charAnim1Loop: false',
        );
      }
    }

    // Single animation lip/idle risk check
    if (row.charAnim3) {
      if (row.charAnim3Loop !== false) {
        push('warning', 'SINGLE_ANIM_LOOP_ON', entry, `单次动作 charAnim3 (${row.charAnim3}) 未设置 charAnim3Loop: false，可能循环重复`, '设为 charAnim3Loop: false');
      }
      if (row.charLabel) charHadSingleAnim.add(row.charLabel);
    }
    if (row.charLabel && charHadSingleAnim.has(row.charLabel)) {
      if (row.charAnim1 && /^wait/i.test(row.charAnim1)) {
        charHadSingleAnim.delete(row.charLabel);
      } else if (row.voice && !row.charLipAnim) {
        push(
          'warning',
          'POST_SINGLE_ANIM_LIP_RISK',
          entry,
          `角色 ${row.charLabel} 在单次动作后播放语音但未显式指定 charLipAnim`,
          '建议补回 charLipAnim（如 lip_normal）或待机动作避免僵口',
        );
      }
    }
  }

  const errorCount = issues.filter(i => i.severity === 'error').length;
  const warningCount = issues.filter(i => i.severity === 'warning').length;
  return { ok: errorCount === 0, errorCount, warningCount, issues };
}
