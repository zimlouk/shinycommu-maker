#!/usr/bin/env python3
"""Headless batch SE audio annotator via `agy` CLI (Neon native audio listening).

Modeled after the proven voice-caption-annotator CLI pipeline:
- Packs remaining event SE `.m4a` clips into balanced packets (<=max-items AND <=max-sec)
- Runs bounded parallel `agy` CLI workers (`--prompt-mode file`, `--dangerously-skip-permissions`)
- Each worker listens to all `.m4a` files in its packet in ONE parallel `read_file` turn,
  writes `result.json`, and verifies schema & ID completeness via `validate`
- Atomically merges each completed packet into `core/data/se_neon_labels.json` immediately
  for zero-loss resume and live Studio hot-reload.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

TOOLS_DIR = Path(__file__).resolve().parent
STUDIO_ROOT = TOOLS_DIR.parent.parent
REPO_ROOT = STUDIO_ROOT.parent.parent

DEFAULT_SE_DIR = REPO_ROOT / "tools" / "ShinyScenarioViewer-1.1" / "assets" / "sounds" / "se" / "event"
DEFAULT_SE_ZH_PATH = REPO_ROOT / "tools" / "ShinyScenarioViewer-1.1" / "assets" / "sounds" / "se" / "index.zh-CN.json"
DEFAULT_SEM_PATH = (
    REPO_ROOT / "tools" / "shinycolors-story-player-and-studio-main" / "studio" / "data" / "asset_semantics.json"
)
DEFAULT_OUT_PATH = STUDIO_ROOT / "core" / "data" / "se_neon_labels.json"
DEFAULT_WORK_DIR = STUDIO_ROOT / ".data" / "se_relabel_work"

MAX_WORKERS = 12

CATEGORIES = [
    "纸张与书写",
    "门窗与开关",
    "脚步与移动",
    "衣物与肢体",
    "物件与碰撞",
    "餐饮与倒水",
    "手机与通讯",
    "相机与设备",
    "提示与情绪音",
    "铃声与闹钟",
    "人群与掌声",
    "交通与车辆",
    "自然与天气",
    "界面与转场",
    "环境底噪",
    "其他音效",
]
CATEGORY_SET = set(CATEGORIES)
CONFIDENCE_SET = {"high", "medium", "low"}
CJK_RE = re.compile(r"[\u4e00-\u9fff]")

_print_lock = threading.Lock()
_merge_lock = threading.Lock()
_clean_lock = threading.Lock()


def clean_cli_conversations(resolved_cli: str, keep_recent: int = 0) -> None:
    if not resolved_cli:
        return
    with _clean_lock:
        try:
            cmd = [
                resolved_cli,
                "conversations",
                "clean",
                "--min-size",
                "1KB",
                "--keep-recent",
                str(max(0, int(keep_recent))),
                "--yes",
            ]
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                env=_utf8_env(),
                timeout=120,
            )
            summary = (res.stdout or res.stderr or "").strip().splitlines()
            tail = summary[-1] if summary else f"exit={res.returncode}"
            log(f"[CLEAN] agy conversations clean (keep_recent={keep_recent}) -> {tail}")
        except Exception as exc:
            log(f"[CLEAN-WARN] skipped cleanup: {exc}")


def log(msg: str) -> None:
    with _print_lock:
        ts = datetime.now().strftime("%H:%M:%S")
        print(f"[{ts}] {msg}", flush=True)


def _utf8_env() -> dict[str, str]:
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    return env


def _atomic_write_json(path: Path, data: Any, retries: int = 8) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    tmp.write_text(text, encoding="utf-8")
    for attempt in range(retries):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == retries - 1:
                try:
                    tmp.unlink(missing_ok=True)
                except Exception:
                    pass
                raise
            time.sleep(0.08 * (attempt + 1))


def resolve_cli(cli: str) -> str | None:
    found = shutil.which(cli)
    if found:
        return found
    p = Path(cli)
    if p.is_file():
        return str(p.resolve())
    if os.name == "nt" and cli.lower() in {"agy", "agy.exe"}:
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            cand = Path(local_app) / "agy" / "bin" / "agy.exe"
            if cand.is_file():
                return str(cand)
    return None


def load_master(out_path: Path) -> dict[str, Any]:
    if out_path.is_file():
        data = json.loads(out_path.read_text(encoding="utf-8-sig"))
        if isinstance(data, dict) and isinstance(data.get("items"), dict):
            return data
    return {
        "version": 1,
        "model": "neon-native-audio",
        "items": {},
        "updatedAt": None,
        "count": 0,
    }


def load_reference_maps(se_zh_path: Path, sem_path: Path) -> tuple[dict[str, dict[str, Any]], dict[str, dict[str, Any]]]:
    se_zh_map: dict[str, dict[str, Any]] = {}
    if se_zh_path.is_file():
        raw = json.loads(se_zh_path.read_text(encoding="utf-8-sig"))
        for x in raw.get("items", []):
            if x.get("scope") == "event" or x.get("id") not in se_zh_map:
                se_zh_map[str(x["id"])] = x

    sem_se: dict[str, dict[str, Any]] = {}
    if sem_path.is_file():
        raw = json.loads(sem_path.read_text(encoding="utf-8-sig"))
        sem_se = raw.get("se", {}) or {}
    return se_zh_map, sem_se


def parse_result_items(result_path: Path) -> dict[str, dict[str, Any]]:
    raw = json.loads(result_path.read_text(encoding="utf-8-sig"))
    if isinstance(raw, dict) and "items" in raw and isinstance(raw["items"], (dict, list)):
        payload = raw["items"]
    else:
        payload = raw

    out: dict[str, dict[str, Any]] = {}
    if isinstance(payload, list):
        for idx, entry in enumerate(payload):
            if not isinstance(entry, dict) or not entry.get("id"):
                raise ValueError(f"items[{idx}] must be an object with 'id'")
            sid = str(entry["id"]).strip()
            out[sid] = {k: v for k, v in entry.items() if k != "id"}
        return out

    if isinstance(payload, dict):
        for k, v in payload.items():
            if not isinstance(v, dict):
                raise ValueError(f"Entry for {k!r} must be a JSON object")
            out[str(k).strip()] = v
        return out

    raise ValueError("result.json must be {id: {...}} or {items: [...]}")


def validate_packet_result(pkt_dir: Path) -> tuple[list[str], dict[str, dict[str, Any]]]:
    manifest_path = pkt_dir / "manifest.json"
    result_path = pkt_dir / "result.json"
    errors: list[str] = []

    if not manifest_path.is_file():
        return [f"Missing manifest.json in {pkt_dir}"], {}
    if not result_path.is_file():
        return [f"Missing result.json in {pkt_dir}"], {}

    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    expected_ids = [str(it["id"]) for it in manifest.get("items", [])]
    expected_set = set(expected_ids)

    try:
        parsed = parse_result_items(result_path)
    except Exception as exc:
        return [f"Invalid JSON structure in {result_path}: {exc}"], {}

    missing = [sid for sid in expected_ids if sid not in parsed]
    extra = sorted(set(parsed.keys()) - expected_set)
    if missing:
        errors.append(f"Missing {len(missing)} ID(s): {missing[:10]}")
    if extra:
        errors.append(f"Unexpected {len(extra)} ID(s): {extra[:10]}")

    cleaned: dict[str, dict[str, Any]] = {}
    for sid in expected_ids:
        entry = parsed.get(sid)
        if not isinstance(entry, dict):
            continue
        label = str(entry.get("label") or "").strip()
        category = str(entry.get("category") or "").strip()
        confidence = str(entry.get("confidence") or "").strip().lower()
        tags_raw = entry.get("tags")

        if len(label) < 2 or len(label) > 28 or not CJK_RE.search(label):
            errors.append(f"{sid}: invalid label {label!r} (must be 2-28 chars with Chinese)")
        elif re.fullmatch(r"(音效|SE|未分类)\s*\d*", label, flags=re.IGNORECASE):
            errors.append(f"{sid}: placeholder label not allowed: {label!r}")

        if category not in CATEGORY_SET:
            errors.append(f"{sid}: invalid category {category!r} (must be one of {CATEGORIES})")

        if not isinstance(tags_raw, list) or not tags_raw:
            errors.append(f"{sid}: tags must be a non-empty list of 1-6 strings")
            tags: list[str] = []
        else:
            tags = [str(t).strip() for t in tags_raw if str(t).strip()]
            if not (1 <= len(tags) <= 8):
                errors.append(f"{sid}: tags count {len(tags)} out of range (1-8)")

        if confidence not in CONFIDENCE_SET:
            errors.append(f"{sid}: invalid confidence {confidence!r} (high|medium|low)")

        cleaned[sid] = {
            "label": label,
            "category": category,
            "tags": tags[:6],
            "confidence": confidence,
        }

    return errors, cleaned


def merge_into_master(out_path: Path, cleaned_items: dict[str, dict[str, Any]], model_name: str) -> int:
    with _merge_lock:
        master = load_master(out_path)
        now = datetime.now(timezone.utc).isoformat()
        items = master.setdefault("items", {})
        for sid, entry in cleaned_items.items():
            items[sid] = {
                "label": entry["label"],
                "category": entry["category"],
                "tags": entry["tags"],
                "confidence": entry["confidence"],
                "model": model_name,
                "labeledAt": now,
            }
        master["updatedAt"] = now
        master["count"] = len(items)
        _atomic_write_json(out_path, master)
        return len(items)


def build_packet_prompt(pkt_dir: Path, manifest: dict[str, Any]) -> str:
    py_exe = str(Path(sys.executable).resolve())
    script_path = str(Path(__file__).resolve())
    result_path = (pkt_dir / "result.json").resolve()
    items = manifest["items"]

    file_lines = []
    for idx, it in enumerate(items, start=1):
        sec_str = f"{it['seconds']:.2f}s" if it.get("seconds") is not None else "?s"
        file_lines.append(f"{idx:02d}. ID `{it['id']}` ({sec_str}): `{it['path']}`")
    file_block = "\n".join(file_lines)
    cats = "、".join(CATEGORIES)

    return f"""# 闪耀色彩剧情音效（SE）原生听音标注任务 — `{manifest['packet_id']}`

你是一位经验丰富的视觉小说与游戏音效师。请**亲耳试听**本包全部 **{len(items)} 条**《偶像大师 闪耀色彩》剧情音效 `.m4a` 文件，完全依据你实际听到的声音特征，输出准确、简明、便于中文检索的音效标注。

## 音频清单（共 {len(items)} 条）
{file_block}

## 严格执行步骤（控制在 2–3 个回合内完成）
1. **第一轮一次性并行听完全部音频**：请立刻在第一个回合中，**并行调用 {len(items)} 次 `read_file`** 一次性读取上方全部 `.m4a` 文件（绝对禁止逐条串行读取！）。
2. **第二轮用 `write_file` 写出结果 JSON**：将标注结果以 UTF-8 JSON 写入 `{result_path}`（设置 `Overwrite: true`；严禁使用 bash heredoc `<<'EOF'`）。
   JSON 顶层直接采用 `{{ "<id>": {{ "label", "category", "tags", "confidence" }}, ... }}` 映射，覆盖本包全部 {len(items)} 个 ID，一个不漏。示例：
   ```json
   {{
     "0549": {{
       "label": "干脆机械开关咔哒声",
       "category": "门窗与开关",
       "tags": ["开关", "咔哒", "按键", "清脆"],
       "confidence": "high"
     }},
     "2238": {{
       "label": "笔在纸上快速书写声",
       "category": "纸张与书写",
       "tags": ["写字", "笔", "纸张", "沙沙"],
       "confidence": "high"
     }}
   }}
   ```
3. **第三轮运行校验命令**：执行下方校验命令；若报错则按报错修正 `{result_path}` 并重新校验，直到输出 `OK` 后用一句话汇报完成即可结束：
   `"{py_exe}" "{script_path}" validate "{pkt_dir.resolve()}"`

## 听音与标注口径
- **严禁脑补或猜词**：完全以真实听感为准。特别注意仔细区分「纸张翻页 / 笔在纸上书写」「衣物布料摩擦」「相机快门」「脚步声」「开关按键」「拍手 / 鼓掌」「水声 / 倒水」「金属敲击 / 铃铛」「电子提示音 / 情绪打击音」「风声 / 雨声 / 虫鸣 / 人群环境底噪」。
- **`label`（4–16 字简洁中文）**：描写具体声源 + 听感质感/节奏（例如「木门推开吱呀声」「高跟鞋清脆脚步声」「室内硬地急促小跑声」「手机消息短促震动声」「清脆单音叮铃提示音」「海浪拍岸持续环境音」「微弱几乎无声空白底噪」）。
- **`category`（16 选 1，必须严格逐字匹配）**：{cats}。
- **`tags`（2–5 个短中文检索词）**：覆盖声源、动作、材质或常见同义搜词（如 `["翻页", "纸张", "翻书", "沙沙"]`）。
- **`confidence`**：`"high"`（声源非常明确）、`"medium"`（能辨别质感但声源有多种可能）、`"low"`（极短/极轻/高度抽象难以唯一判定）。
"""


def prepare_packets(
    se_dir: Path,
    se_zh_path: Path,
    sem_path: Path,
    out_path: Path,
    work_dir: Path,
    max_items: int,
    max_sec: float,
    limit: int,
    rebuild: bool,
    include_done: bool,
) -> list[Path]:
    packets_root = work_dir / "packets"
    if rebuild and packets_root.exists():
        shutil.rmtree(packets_root)
    packets_root.mkdir(parents=True, exist_ok=True)

    master = load_master(out_path)
    done_ids = set(master.get("items", {}).keys())

    # If packets already exist and not rebuilding, reuse existing packet layout
    existing_pkts = sorted(p for p in packets_root.iterdir() if p.is_dir() and (p / "manifest.json").is_file())
    if existing_pkts and not rebuild:
        log(f"Reusing {len(existing_pkts)} existing packet(s) in {packets_root} (master done={len(done_ids)})")
        return existing_pkts

    se_zh_map, sem_se = load_reference_maps(se_zh_path, sem_path)
    on_disk = sorted(fn.stem for fn in se_dir.iterdir() if fn.is_file() and fn.suffix.lower() == ".m4a")

    pending = [sid for sid in on_disk if include_done or sid not in done_ids]

    def priority_key(se_id: str) -> tuple[int, str]:
        sem = sem_se.get(se_id, {})
        zh = se_zh_map.get(se_id, {})
        usage = int(sem.get("usageCount", 0) or 0)
        is_unclassified = 1 if zh.get("status") in (None, "unclassified") else 0
        is_suspected_cam = 1 if "相机" in str(sem.get("zhLabel", "")) and is_unclassified else 0
        return (-(is_suspected_cam * 2000 + is_unclassified * 300 + usage), se_id)

    pending.sort(key=priority_key)
    if limit > 0:
        pending = pending[:limit]

    batches: list[list[dict[str, Any]]] = []
    cur_batch: list[dict[str, Any]] = []
    cur_sec = 0.0

    for sid in pending:
        zh = se_zh_map.get(sid, {})
        sem = sem_se.get(sid, {})
        sec_val = zh.get("seconds")
        est_sec = float(sec_val) if sec_val is not None else 3.5
        if cur_batch and (len(cur_batch) >= max_items or cur_sec + est_sec > max_sec):
            batches.append(cur_batch)
            cur_batch = []
            cur_sec = 0.0
        cur_batch.append(
            {
                "id": sid,
                "path": str((se_dir / f"{sid}.m4a").resolve()),
                "seconds": round(float(sec_val), 3) if sec_val is not None else None,
                "usageCount": int(sem.get("usageCount", 0) or 0),
            }
        )
        cur_sec += est_sec
    if cur_batch:
        batches.append(cur_batch)

    pkt_dirs: list[Path] = []
    for idx, items in enumerate(batches, start=1):
        pkt_id = f"pkt_{idx:03d}"
        pkt_dir = packets_root / pkt_id
        pkt_dir.mkdir(parents=True, exist_ok=True)
        total_sec = round(sum(float(x["seconds"] or 3.5) for x in items), 2)
        manifest = {
            "packet_id": pkt_id,
            "count": len(items),
            "estimated_seconds": total_sec,
            "items": items,
        }
        _atomic_write_json(pkt_dir / "manifest.json", manifest)
        (pkt_dir / "_prompt.md").write_text(build_packet_prompt(pkt_dir, manifest), encoding="utf-8")
        pkt_dirs.append(pkt_dir)

    log(
        f"Prepared {len(pkt_dirs)} packet(s) for {len(pending)} pending SE(s) "
        f"(on_disk={len(on_disk)}, already_done={len(done_ids)}, max_items={max_items}, max_sec={max_sec}s)"
    )
    return pkt_dirs


def packet_already_merged(pkt_dir: Path, done_ids: set[str]) -> bool:
    manifest = json.loads((pkt_dir / "manifest.json").read_text(encoding="utf-8-sig"))
    ids = [str(it["id"]) for it in manifest.get("items", [])]
    return bool(ids) and all(sid in done_ids for sid in ids)


def run_single_packet(
    pkt_dir: Path,
    resolved_cli: str,
    se_dir: Path,
    out_path: Path,
    model: str,
    effort: str,
    timeout_sec: int,
    skip_permissions: bool,
    force: bool,
    dry_run: bool,
    stats: dict[str, Any],
) -> tuple[str, bool]:
    pkt_id = pkt_dir.name
    manifest = json.loads((pkt_dir / "manifest.json").read_text(encoding="utf-8-sig"))
    n_clips = len(manifest.get("items", []))

    # Fast check: already in master JSON
    if not force:
        with _merge_lock:
            done_ids = set(load_master(out_path).get("items", {}).keys())
        if packet_already_merged(pkt_dir, done_ids):
            return pkt_id, True
        # Or already validated locally on disk -> merge immediately
        if (pkt_dir / "result.json").is_file():
            errs, cleaned = validate_packet_result(pkt_dir)
            if not errs:
                total_master = merge_into_master(out_path, cleaned, model)
                log(f"[MERGED-EXISTING] {pkt_id} ({n_clips} clips) | master={total_master}")
                return pkt_id, True

    prompt_file = (pkt_dir / "_prompt.md").resolve()
    prompt_file.write_text(build_packet_prompt(pkt_dir, manifest), encoding="utf-8")

    cli_prompt = (
        f'Read "{prompt_file}" with read_file and execute all instructions strictly '
        f'for packet directory "{pkt_dir.resolve()}".'
    )
    cmd = [
        resolved_cli,
        "-p",
        cli_prompt,
        "--disable-slash-commands",
    ]
    if skip_permissions:
        cmd.append("--dangerously-skip-permissions")
    if model:
        cmd += ["--model", model]
    if effort:
        cmd += ["--effort", effort]
    if timeout_sec > 0:
        cmd += ["--print-timeout", f"{timeout_sec}s"]
    cmd += [
        "--add-dir",
        str(se_dir.resolve()),
        "--add-dir",
        str(TOOLS_DIR.resolve()),
        "--add-dir",
        str(pkt_dir.resolve()),
    ]

    if dry_run:
        log(f"[DRY-RUN] {pkt_id} ({n_clips} clips, ~{manifest.get('estimated_seconds')}s) model={model} effort={effort}")
        return pkt_id, True

    log_file = pkt_dir / "run.log"
    t0 = time.monotonic()
    log(f"[START] {pkt_id} ({n_clips} clips, ~{manifest.get('estimated_seconds')}s) model={model} effort={effort}")

    env = _utf8_env()
    try:
        with log_file.open("w", encoding="utf-8") as lf:
            res = subprocess.run(
                cmd,
                cwd=str(pkt_dir.resolve()),
                stdout=lf,
                stderr=subprocess.STDOUT,
                env=env,
                timeout=(timeout_sec + 60) if timeout_sec > 0 else None,
            )
        rc = res.returncode
    except subprocess.TimeoutExpired:
        rc = -9

    elapsed = time.monotonic() - t0
    errs, cleaned = validate_packet_result(pkt_dir)

    if errs:
        log(f"[FAIL] {pkt_id} exit={rc} elapsed={elapsed:.1f}s | {errs[0]} (log: {log_file})")
        return pkt_id, False

    total_master = merge_into_master(out_path, cleaned, model)
    should_clean = False
    with _print_lock:
        stats["done_now"] += 1
        done_now = stats["done_now"]
        target_now = stats["target_now"]
        wall = time.monotonic() - stats["t_start"]
        avg_per_pkt = wall / max(1, done_now)
        eta_min = (avg_per_pkt * max(0, target_now - done_now)) / 60.0
        clean_every = int(stats.get("clean_every") or 0)
        if clean_every > 0 and done_now % clean_every == 0:
            should_clean = True
    tag = "RECOVERED" if rc != 0 else "DONE"
    log(
        f"[{tag}] {pkt_id} ({n_clips} clips) elapsed={elapsed:.1f}s | "
        f"run={done_now}/{target_now} | master={total_master}/{stats['total_on_disk']} | eta={eta_min:.1f}m"
    )
    if should_clean:
        clean_cli_conversations(resolved_cli, keep_recent=int(stats.get("keep_recent", 10)))
    return pkt_id, True


def cmd_validate(args: argparse.Namespace) -> int:
    pkt_dir = Path(args.packet_dir)
    errs, cleaned = validate_packet_result(pkt_dir)
    if errs:
        for e in errs:
            print(f"[ERROR] {e}")
        print(f"FAILED: {len(errs)} error(s) in {pkt_dir / 'result.json'}")
        return 1
    print(f"OK: {pkt_dir.name}/result.json passed validation ({len(cleaned)} items).")
    return 0


def cmd_merge(args: argparse.Namespace) -> int:
    packets_root = Path(args.work_dir) / "packets"
    if not packets_root.is_dir():
        print(f"No packets directory found at {packets_root}", file=sys.stderr)
        return 1
    merged_pkts = 0
    total_master = load_master(Path(args.out)).get("count", 0)
    for pkt_dir in sorted(p for p in packets_root.iterdir() if p.is_dir()):
        if not (pkt_dir / "result.json").is_file():
            continue
        errs, cleaned = validate_packet_result(pkt_dir)
        if not errs:
            total_master = merge_into_master(Path(args.out), cleaned, args.model)
            merged_pkts += 1
    print(f"Merged {merged_pkts} valid packet(s); master total = {total_master}")
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    se_dir = Path(args.se_dir)
    out_path = Path(args.out)
    work_dir = Path(args.work_dir)
    on_disk = sum(1 for fn in se_dir.iterdir() if fn.is_file() and fn.suffix.lower() == ".m4a")
    master = load_master(out_path)
    items = master.get("items", {})
    done_ids = set(items.keys())

    packets_root = work_dir / "packets"
    pkt_total = pkt_done = pkt_pending = 0
    if packets_root.is_dir():
        for p in sorted(packets_root.iterdir()):
            if not (p.is_dir() and (p / "manifest.json").is_file()):
                continue
            pkt_total += 1
            if packet_already_merged(p, done_ids):
                pkt_done += 1
            else:
                pkt_pending += 1

    cat_counts: dict[str, int] = {}
    for v in items.values():
        c = v.get("category", "?")
        cat_counts[c] = cat_counts.get(c, 0) + 1
    top_cats = sorted(cat_counts.items(), key=lambda kv: -kv[1])[:8]

    print(
        f"SE Master: {len(done_ids)}/{on_disk} ({100.0 * len(done_ids) / max(1, on_disk):.1f}%) | "
        f"Packets: done={pkt_done}, pending={pkt_pending}, total={pkt_total}"
    )
    print("Top categories:", ", ".join(f"{k}={v}" for k, v in top_cats))
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    se_dir = Path(args.se_dir)
    out_path = Path(args.out)
    work_dir = Path(args.work_dir)

    resolved_cli = resolve_cli(args.cli)
    if not args.dry_run and not resolved_cli:
        print(f"[ERROR] CLI executable {args.cli!r} not found.", file=sys.stderr)
        return 1

    pkt_dirs = prepare_packets(
        se_dir=se_dir,
        se_zh_path=Path(args.se_zh),
        sem_path=Path(args.sem),
        out_path=out_path,
        work_dir=work_dir,
        max_items=args.max_items,
        max_sec=args.max_sec,
        limit=args.limit,
        rebuild=args.rebuild,
        include_done=args.force,
    )

    if args.packet:
        wanted = set(args.packet)
        pkt_dirs = [p for p in pkt_dirs if p.name in wanted]
        if not pkt_dirs:
            print(f"[ERROR] Requested packet(s) not found: {sorted(wanted)}", file=sys.stderr)
            return 1
    elif args.max_packets > 0:
        pkt_dirs = pkt_dirs[: args.max_packets]

    done_ids = set(load_master(out_path).get("items", {}).keys())
    pending_pkts = pkt_dirs if args.force else [p for p in pkt_dirs if not packet_already_merged(p, done_ids)]
    skipped = len(pkt_dirs) - len(pending_pkts)

    total_on_disk = sum(1 for fn in se_dir.iterdir() if fn.is_file() and fn.suffix.lower() == ".m4a")
    log(
        f"Starting CLI SE relabel | model={args.model} effort={args.effort} workers={args.workers} | "
        f"pending_pkts={len(pending_pkts)} skipped={skipped} | master={len(done_ids)}/{total_on_disk}"
    )

    if not pending_pkts:
        log("Nothing pending — all selected packets are already merged into master.")
        return 0

    stats = {
        "done_now": 0,
        "target_now": len(pending_pkts),
        "total_on_disk": total_on_disk,
        "t_start": time.monotonic(),
        "clean_every": 0 if args.no_clean else args.clean_every,
        "keep_recent": max(6, args.workers + 5),
    }

    to_run = list(pending_pkts)
    failed: list[Path] = []
    for attempt in range(args.retries + 1):
        if attempt > 0:
            log(f"[RETRY {attempt}/{args.retries}] Sleeping 15s before retrying {len(to_run)} failed packet(s)...")
            time.sleep(15)
        failed = []
        if args.workers == 1:
            for p in to_run:
                _, ok = run_single_packet(
                    p,
                    resolved_cli or args.cli,
                    se_dir,
                    out_path,
                    args.model,
                    args.effort,
                    args.timeout,
                    args.skip_permissions,
                    args.force,
                    args.dry_run,
                    stats,
                )
                if not ok:
                    failed.append(p)
        else:
            with ThreadPoolExecutor(max_workers=args.workers) as pool:
                fut_map = {
                    pool.submit(
                        run_single_packet,
                        p,
                        resolved_cli or args.cli,
                        se_dir,
                        out_path,
                        args.model,
                        args.effort,
                        args.timeout,
                        args.skip_permissions,
                        args.force,
                        args.dry_run,
                        stats,
                    ): p
                    for p in to_run
                }
                for fut in as_completed(fut_map):
                    pkt = fut_map[fut]
                    try:
                        _, ok = fut.result()
                    except Exception as exc:
                        log(f"[ERROR] {pkt.name} crashed: {exc}")
                        ok = False
                    if not ok:
                        failed.append(pkt)
        if not failed:
            break
        to_run = sorted(failed, key=lambda p: p.name)

    if not args.dry_run and not args.no_clean:
        clean_cli_conversations(resolved_cli or args.cli, keep_recent=0)

    elapsed_min = (time.monotonic() - stats["t_start"]) / 60.0
    final_count = len(load_master(out_path).get("items", {}))
    log(
        f"Finished run in {elapsed_min:.1f}m | succeeded={len(pending_pkts) - len(failed)}/{len(pending_pkts)} | "
        f"failed={len(failed)} | master={final_count}/{total_on_disk}"
    )
    if failed:
        log("Failed packets: " + ", ".join(p.name for p in failed))
        return 1
    return 0


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Headless agy CLI SE batch audio annotator.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Validate a single packet's result.json against manifest.json")
    p_val.add_argument("packet_dir", type=Path)
    p_val.set_defaults(func=cmd_validate)

    p_merge = sub.add_parser("merge", help="Merge all valid packet results into master se_neon_labels.json")
    p_merge.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    p_merge.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    p_merge.add_argument("--model", default="gemini-4-neon-medium")
    p_merge.set_defaults(func=cmd_merge)

    p_stat = sub.add_parser("status", help="Show current master & packet progress")
    p_stat.add_argument("--se-dir", type=Path, default=DEFAULT_SE_DIR)
    p_stat.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    p_stat.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    p_stat.set_defaults(func=cmd_status)

    p_run = sub.add_parser("run", help="Prepare (if needed) and run agy CLI workers across SE packets")
    p_run.add_argument("--se-dir", type=Path, default=DEFAULT_SE_DIR)
    p_run.add_argument("--se-zh", type=Path, default=DEFAULT_SE_ZH_PATH)
    p_run.add_argument("--sem", type=Path, default=DEFAULT_SEM_PATH)
    p_run.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    p_run.add_argument("--work-dir", type=Path, default=DEFAULT_WORK_DIR)
    p_run.add_argument("--cli", default="agy")
    p_run.add_argument("--model", default="gemini-4-neon-medium")
    p_run.add_argument("--effort", default="medium")
    p_run.add_argument("--workers", type=int, default=5)
    p_run.add_argument("--max-items", type=int, default=20)
    p_run.add_argument("--max-sec", type=float, default=90.0)
    p_run.add_argument("--limit", type=int, default=0, help="Limit number of pending SEs when preparing (0 = all)")
    p_run.add_argument("--max-packets", type=int, default=0, help="Run only first N packets (0 = all)")
    p_run.add_argument("--packet", action="append", default=[], help="Specific packet ID(s) to run, e.g. pkt_001")
    p_run.add_argument("--timeout", type=int, default=600, help="Per-packet agy timeout in seconds")
    p_run.add_argument("--retries", type=int, default=2, help="Auto-retry passes for failed packets")
    p_run.add_argument("--clean-every", type=int, default=10, help="Run `agy conversations clean` every N completed packets")
    p_run.add_argument("--no-clean", action="store_true", help="Disable periodic/final agy CLI conversation cleanup")
    p_run.add_argument("--skip-permissions", action="store_true", default=True)
    p_run.add_argument("--rebuild", action="store_true", help="Rebuild all packets from scratch")
    p_run.add_argument("--force", action="store_true", help="Re-run even if already merged")
    p_run.add_argument("--dry-run", action="store_true")
    p_run.set_defaults(func=cmd_run)

    args = parser.parse_args()
    if args.command == "run" and not (1 <= args.workers <= MAX_WORKERS):
        parser.error(f"--workers must be between 1 and {MAX_WORKERS}")
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
