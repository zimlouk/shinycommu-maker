# ShinyColors Studio v2（283 コミュ演出室）

以 **`ShinyScenarioViewer-1.1`** 为唯一渲染与播放真值的零依赖可视化剧情制作工作台 + 本地 `stdio` **MCP** 人机协作底座。

> **免责与版权说明**：本仓库**不包含**任何《偶像大师 闪耀色彩》（THE iDOLM@STER SHINY COLORS）游戏版权素材（背景、立绘、字体、音频、Spine）或 `ShinyScenarioViewer` 本体；运行前请自行准备本地 `ShinyScenarioViewer-1.1` 与游戏素材目录。随仓附带的 [`core/data/se_neon_labels.json`](core/data/se_neon_labels.json) 仅为开源社区整理的中文字段语义检索索引（不含任何音频文件）。

---

## 核心特性

### 1. enza 风格实机剧场工作台（零 npm 依赖，原生 ESM）
- **零侵入真机舞台**：通过本地代理在 `/viewer/index.html?studioPreview=1` 动态注入舞台桥（`web/studio-stage-bridge.js`），不修改 `ShinyScenarioViewer-1.1` 核心文件；支持 `<30ms` 定点切帧预览、60fps 直接拖拽 Spine 立绘定位、`TransCover` 双语底栏、隐 UI、绿幕抠像与「昼光 / 剧场夜幕」双主题。
- **单行舞台操控条 + 常驻快编带 + 可折右侧磨砂坞**：舞台下方直达播放/Auto/双语/绿幕及当前帧 BG、BGM、38 款气泡框、立绘、回忆滤镜与 SE；宽屏默认展开右侧 `演出精调`（Spine `Anim1..5` 与实测组合、转场、分支、原始 JSON）与 `剧本ログ`。
- **分镜胶片 ↔ 节拍音轨双视图**：底部支持横向分镜胶片（实时缩略图、方向键快切、拖放配音）与 3 轨毫秒节拍时间轴（支持整轨广播剧 `x-slotMs` ↔ Viewer 原生 `autoWaitTime` 的 `0 ms` 漂移校准）。

### 2. 全量素材语义检索与无限滚动
- **3,414 条剧情 SE 原生听音中文标注库**（`core/data/se_neon_labels.json`）：采用「人工修正 > 听音标注 > 声学模型 > 剧情猜词」四级优先级，抽屉内置单通道试听与一键 `改名` 持久化覆写，并支持 `mtimeMs` 热重载。
- **38 款原版对话气泡框（`text_frame`）**：纯色常规框、NPC/制作人剪影框、活动主题装饰框完整分组可视化点选，导出 ZIP / 发布时自动收集打包。
- **102 张原版回忆 / 氛围叠加层（`fg` / `middleFg`）**：还原原作半透明全屏 PNG 叠加机理（内置 `001921` 暖棕泛黄 Sepia、`001923` 冷灰回想、`001922` 暖棕薄雾、`004731` 复古扫描线预设），画廊叠底实时预览并自动打包交付。
- **BG / BGM / Spine**：18 类中文场景分类 + 时段筛选（白天 / 黄昏 / 夜晚）、BGM 情绪筛选 + 自定义单次配乐（`bgmLoop: false`），五大素材抽屉全量接入 `IntersectionObserver` 无限滚动。

### 3. 工程安全与本地 MCP 人机协作
- **共享业务内核（`core/`）**：Web UI 与 MCP 共用同一内核，每行拥有稳定 `uid`、`expectedRevision` 乐观锁（冲突 `409`）、写入前自动留可回滚快照、静态体检（缺资产 / 退场换景残影 / 口型循环风险 / `0 ms` 漂移 / 句末句号）。
- **音轨自动入库**：支持 `voice` / `bgm` / `se` 三类自制音频，`.m4a` 直通，其他格式（`.wav/.mp3/.flac/.ogg/.opus/.aac/.webm/.mp4`）优先调用 `ffmpeg`，无 `ffmpeg` 时自动回退到 Python + `PyAV` 转 AAC `.m4a` 并探测精确时长。
- **本地 `stdio` MCP（`mcp.mjs`）**：暴露 9 个工具，支持 AI Agent 语义选素材、按 `uid` 原子批改、批量转码绑定音轨、巡检、快照回滚与交付；写入后通过 `/api/events` SSE 实时通知打开的工作台页面刷新。

---

## 快速开始

### 环境要求
- **Node.js ≥ 22**（零外部 npm 依赖）
- 自备本地 `ShinyScenarioViewer-1.1` 目录（及游戏素材）
- 可选：`ffmpeg` 或安装了 `av`（PyAV）的 Python 3，用于将非 `.m4a` 音频自动转码为 AAC `.m4a`

### 启动工作台

```bash
# 指定本地 ShinyScenarioViewer 路径启动（默认端口 18897）
node server.mjs --viewer /path/to/ShinyScenarioViewer-1.1

# 也可叠加额外资产目录（如 enza-editor-assets），或通过环境变量配置
node server.mjs \
  --port 18897 \
  --viewer /path/to/ShinyScenarioViewer-1.1 \
  --assets /path/to/extra-assets
```

Windows 用户也可以直接双击 `start-studio.bat` 启动（默认自动探测同级目录 `../ShinyScenarioViewer-1.1`）。启动后访问 `http://127.0.0.1:18897/`。

### 环境变量

| 变量名 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `STUDIO_PORT` | HTTP 服务端口 / MCP SSE 通知端口 | `18897` |
| `STUDIO_VIEWER` | `ShinyScenarioViewer-1.1` 目录路径 | `../ShinyScenarioViewer-1.1` |
| `STUDIO_ASSETS` | 额外素材挂载目录（多路径用系统分隔符 `;` / `:` 分隔） | 空 |
| `STUDIO_DATA` | 工程、快照与自制音频数据目录 | `./.data` |
| `STUDIO_FFMPEG` | 自定义 `ffmpeg` 可执行文件路径 | `ffmpeg` |
| `STUDIO_PYTHON` | 自定义含 PyAV 的 Python 可执行文件路径 | 自动探测 |

---

## 接入本地 MCP（Antigravity / 支持 stdio MCP 的客户端）

在项目工作区 `.agents/mcp_config.json`（或全局 `~/.gemini/config/mcp_config.json`）中添加：

```json
{
  "mcpServers": {
    "shinycolors-studio": {
      "command": "node",
      "args": [
        "/path/to/shinycolors-studio/mcp.mjs"
      ],
      "env": {
        "STUDIO_VIEWER": "/path/to/ShinyScenarioViewer-1.1",
        "STUDIO_PORT": "18897"
      }
    }
  }
}
```

### 暴露的 9 个 MCP 工具
1. `studio_list_projects`：列出已保存工程与大纲统计
2. `studio_get_project`：按幕或分页读取工程元信息、媒体清单与带稳定 `uid` 的事件行
3. `studio_search_assets`：检索 `bg` / `bgm` / `se` / `fg` / `text_frame` / `spine` / `spine_anims` / `anim_combos` / `still`
4. `studio_create_or_import`：新建工程，或导入官方 JSON / 旧版 `.scpack`
5. `studio_mutate_rows`：按 `uid` 原子批改（含 `expectedRevision`、自动快照、`dryRun`）
6. `studio_attach_media`：本地单条/批量导入 `voice` / `bgm` / `se` 并绑定到目标 `uid`
7. `studio_normalize_and_lint`：静态体检、一键去句末 `。`、同步 `autoWaitTime`
8. `studio_snapshots`：列出、手动创建或一键恢复历史快照
9. `studio_deliver`：一键发布到 Viewer（含双语 URL）或导出干净 Viewer JSON / ZIP

---

## 目录结构

```text
shinycolors-studio/
├── server.mjs               # HTTP API、SSE 广播、/viewer/ 零侵入代理
├── mcp.mjs                  # stdio JSON-RPC 2.0 MCP 服务
├── start-studio.bat         # Windows 独立启动脚本
├── core/                    # Web 与 MCP 共享内核
│   ├── schema.mjs           # v2 工程 schema 与兼容升级
│   ├── scenario-model.mjs   # 原子批改、累积舞台状态、AUTO 计时同步
│   ├── project-store.mjs    # 原子落盘、revision 乐观锁、快照回滚
│   ├── asset-catalog.mjs    # 资产扫描、语义检索、四级 SE 标注与热重载
│   ├── audio-ingest.mjs     # 音频入库与 ffmpeg / PyAV 转码调度
│   ├── pyav_transcode.py    # PyAV 转码与精确时长探测脚本
│   ├── linter.mjs           # 剧情静态体检
│   ├── scpack-import.mjs    # 旧版 .scpack 无损导入
│   ├── delivery.mjs         # Viewer 发布与 ZIP 打包
│   ├── zip.mjs              # 零依赖 ZIP 打包器
│   ├── runtime.mjs          # 运行时装配层
│   ├── data/
│   │   └── se_neon_labels.json  # 3,414 条剧情 SE 中文听音检索词典
│   └── tools/
│       └── se_cli_annotator.py  # 可断点续跑的 CLI 批量 SE 音频标注器
├── web/                     # 零构建原生前端（283 コミュ演出室）
└── test/                    # 核心、HTTP API 与 MCP 端到端测试
```

## 运行测试

```bash
npm test
# 或
node --test test/core.test.mjs test/api.test.mjs test/mcp.test.mjs
```

> 即使在没有本地 `ShinyScenarioViewer-1.1` 资产的独立克隆环境中，测试套件也会自动构建轻量临时 mock 完成全部核心、HTTP 代理注入、SE 词典检索与 MCP 全生命周期校验。

## License

[MIT](LICENSE)
