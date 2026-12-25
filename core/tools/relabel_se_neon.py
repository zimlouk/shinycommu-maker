import json
import os
from datetime import datetime, timezone

ROOT = WORKSPACES[0]
SE_DIR = os.path.join(ROOT, "tools", "ShinyScenarioViewer-1.1", "assets", "sounds", "se", "event")
SE_ZH_PATH = os.path.join(ROOT, "tools", "ShinyScenarioViewer-1.1", "assets", "sounds", "se", "index.zh-CN.json")
SEM_PATH = os.path.join(ROOT, "tools", "shinycolors-story-player-and-studio-main", "studio", "data", "asset_semantics.json")
OUT_PATH = os.path.join(ROOT, "tools", "shinycolors-studio", "core", "data", "se_neon_labels.json")

LIMIT = int(args.get("limit", 60))
BATCH_SIZE = int(args.get("batch_size", 10))
WAVE_CONCURRENCY = int(args.get("wave_concurrency", 6))
PRIORITY_IDS = list(args.get("priority_ids", ["1806"]))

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

BATCH_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "label": {"type": "string"},
                    "category": {"type": "string", "enum": CATEGORIES},
                    "tags": {"type": "array", "items": {"type": "string"}},
                    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                },
                "required": ["id", "label", "category", "tags", "confidence"],
            },
        }
    },
    "required": ["items"],
}

phase("Select SE batch")

with open(SE_ZH_PATH, "r", encoding="utf-8") as f:
    se_zh_data = json.load(f)
with open(SEM_PATH, "r", encoding="utf-8") as f:
    sem_data = json.load(f)

existing = {"version": 1, "model": "neon-native-audio", "items": {}}
if os.path.exists(OUT_PATH):
    with open(OUT_PATH, "r", encoding="utf-8") as f:
        existing = json.load(f)
done_ids = set(existing.get("items", {}).keys())

se_zh_map = {x["id"]: x for x in se_zh_data.get("items", []) if x.get("scope") == "event"}
sem_se = sem_data.get("se", {})

on_disk = sorted(
    fn[:-4] for fn in os.listdir(SE_DIR)
    if fn.lower().endswith(".m4a")
)

def priority_key(se_id):
    if se_id in PRIORITY_IDS:
        return (0, PRIORITY_IDS.index(se_id))
    sem = sem_se.get(se_id, {})
    zh = se_zh_map.get(se_id, {})
    usage = int(sem.get("usageCount", 0) or 0)
    is_unclassified = 1 if zh.get("status") in (None, "unclassified") else 0
    is_suspected_cam = 1 if "相机" in str(sem.get("zhLabel", "")) and is_unclassified else 0
    # Prioritize suspected mislabeled + unclassified high-usage SEs first, then remaining by usage
    return (1, -(is_suspected_cam * 2000 + is_unclassified * 300 + usage), se_id)

pending = [sid for sid in on_disk if sid not in done_ids]
pending.sort(key=priority_key)
selected = pending[:LIMIT]

log(f"On disk: {len(on_disk)} | Already labeled: {len(done_ids)} | Running now: {len(selected)}")

if not selected:
    print(json.dumps({"labeledNow": 0, "totalLabeled": len(done_ids)}, ensure_ascii=False))
else:
    batches = [selected[i:i + BATCH_SIZE] for i in range(0, len(selected), BATCH_SIZE)]

    def make_worker(batch_idx, ids):
        lines = []
        for sid in ids:
            fpath = os.path.join(SE_DIR, f"{sid}.m4a")
            secs = se_zh_map.get(sid, {}).get("seconds")
            sec_str = f" ({secs}s)" if secs is not None else ""
            lines.append(f"- ID `{sid}`{sec_str}: `{fpath}`")
        file_list = "\n".join(lines)
        prompt = f"""你是一位经验丰富的视觉小说与游戏音效师。请**直接用 `read_file` 并行读取并亲耳试听**以下 {len(ids)} 条《闪耀色彩》剧情音效 `.m4a` 文件，完全依据你实际听到的声音（绝对不要猜、不要依赖旧的错误文本标签），为每一条给出准确、简明、好检索的中文音效标注：

{file_list}

要求：
1. 在第一轮就用并行 `read_file` 调用读取上面全部 {len(ids)} 个 `.m4a` 音频文件。
2. `label` 用 4~14 字简洁中文描述真实听感（例如「笔在纸上快速书写声」「木门推开吱呀声」「高跟鞋清脆脚步声」「微风树叶沙沙环境音」「手机消息短促震动声」「明亮叮咚灵感提示音」「单反相机快门咔嚓声」）。
3. `category` 必须从以下 16 类中选择最贴切的一项：{", ".join(CATEGORIES)}。
4. `tags` 提供 2~4 个便于中文检索的关键词（如 ["写字", "笔", "纸张", "沙沙"]）。
5. `confidence` 如实填写 `"high"` / `"medium"` / `"low"`。
6. 确保返回的 `items` 覆盖全部 {len(ids)} 个 ID，一个不漏，并调用 `finish` 提交结果。"""
        return agent(
            prompt=prompt,
            schema=BATCH_SCHEMA,
            role=f"Neon SE Listener #{batch_idx + 1} ({ids[0]}..{ids[-1]})",
            type_name="self",
            model="inherit",
        )

    phase("Listen & label with Neon native audio")
    newly_added = {}
    for w_start in range(0, len(batches), WAVE_CONCURRENCY):
        wave = batches[w_start:w_start + WAVE_CONCURRENCY]
        wave_results = await parallel(
            list(enumerate(wave, start=w_start)),
            lambda pair: make_worker(pair[0], pair[1]),
        )
        now_iso = datetime.now(timezone.utc).isoformat()
        for res in wave_results:
            for item in res.get("items", []):
                sid = str(item["id"]).strip()
                if sid:
                    existing["items"][sid] = {
                        "label": item["label"].strip(),
                        "category": item["category"].strip(),
                        "tags": item.get("tags", []),
                        "confidence": item.get("confidence", "medium"),
                        "labeledAt": now_iso,
                    }
                    newly_added[sid] = existing["items"][sid]
        existing["updatedAt"] = now_iso
        existing["count"] = len(existing["items"])
        os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
        with open(OUT_PATH, "w", encoding="utf-8") as f:
            json.dump(existing, f, ensure_ascii=False, indent=2)
        log(f"Saved wave checkpoint: +{len(newly_added)} total={len(existing['items'])}")

    samples = []
    for sid in selected[:15]:
        old_zh = se_zh_map.get(sid, {}).get("label") or sem_se.get(sid, {}).get("zhLabel") or "(无)"
        new_entry = newly_added.get(sid, {})
        samples.append({"id": sid, "old": old_zh, "new": new_entry.get("label"), "category": new_entry.get("category"), "confidence": new_entry.get("confidence")})
    print(json.dumps({
        "labeledNow": len(newly_added),
        "totalLabeled": len(existing["items"]),
        "samples": samples,
    }, ensure_ascii=False, indent=2))
