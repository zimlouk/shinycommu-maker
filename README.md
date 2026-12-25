# ✦ シャニマスコミュ制作器（ShinyCommu Maker）

![シャニマスコミュ制作器 实机宣传海报](docs/images/hero-banner.png)

> **感谢《アイドルマスター シャイニーカラーズ》（シャニマス）**

一款**尽可能还原 enza 原版コミュ体验**、且**原生内置 `stdio` MCP（AI Agent 协同友好）**的零依赖本地剧情制作工作台，内置基于 [**AsaHikari/ShinyScenarioViewer**](https://github.com/AsaHikari/ShinyScenarioViewer)（`AGPL-3.0-only`）的实机 PIXI 渲染与播放内核，单仓开箱一体化。

> **免责与版权说明**：本仓库仅包含制作器与内置播放器代码及开源社区整理的中文音效检索索引（`core/data/se_neon_labels.json`），**不包含**任何《偶像大师 闪耀色彩》游戏版权素材（背景、立绘、字体、音频、Spine）；使用时请自行准备本地游戏素材目录并通过 `--assets` / `STUDIO_ASSETS` 挂载。

---

## 核心优势

### 1. 尽可能还原 enza 原版コミュ体验
- **内置真机 PIXI 舞台，所见即所得**：内置基于 [`AsaHikari/ShinyScenarioViewer`](https://github.com/AsaHikari/ShinyScenarioViewer) 的原生 PIXI + Spine 渲染与播放引擎（位于 `viewer/`），切帧 `<30ms` 实时响应，编辑所见即播放所得。
- **原版演出机制全覆盖**：
  - 舞台内 60fps 水平拖拽 Spine 立绘（默认贴合原作 `Y = 640` 站位线与经典站位磁吸，按住 `Alt` 支持安全范围内上下微调）；
  - **开场章节标题弹窗（Chapter Title Popup）**：1:1 原版左上角滑入扫光弹窗，支持 4 种原版分类图标（`idol` / `support` / `produce` / `after` True End）、检索官方 P/S 卡图或上传自定义方形小图、舞台一键试看，且导出与发布后原生自动弹出；
  - 原版多色及活动主题对话气泡框（`text_frame`）、原作同款半透明回忆/氛围叠加层（`fg` / `middleFg`，含泛黄 Sepia 与冷灰回想预设）、`TransCover` 原版字号双语底栏、点击羽毛粒子特效、隐 UI 与绿幕抠像。
- **贴合 enza 切图美学的导演台**：遵循原版珠光细线与斜切光泽按钮语言，采用「无遮挡实机舞台 + 舞台底单行操控条 + 常驻快编带 + 可折叠右侧精调坞」布局，并提供「昼光演出室 / 剧场夜幕」双皮肤切换。

### 2. 原生 MCP · AI Agent 协同友好
- **Web 界面与 MCP 共用同一业务内核（`core/`）**：内建零依赖 `stdio` JSON-RPC 2.0 MCP 服务（`mcp.mjs`），提供 9 个面向剧情编排的结构化工具，让 AI Agent 能像人一样查素材、改台词、换背景、调动作、绑音轨、做体检并一键交付。
- **人机协同零冲突设计**：
  - 每条剧情行分配**稳定 `uid`**（增删行不会导致后续行号漂移）；
  - 全量写入强制 **`expectedRevision` 乐观锁**（冲突返回 `409` / `REVISION_CONFLICT`，不会覆盖你在网页刚手改的内容）；
  - 每次写入前**自动生成可回滚快照**，支持 `dryRun` 先预览再落盘；
  - Agent 通过 MCP 修改工程后，经 `/api/events` **SSE 实时推送**到你打开的工作台页面，瞬间在真机舞台看到修改结果。

### 3. 贴合实战的编排与音轨工具
- **分镜胶片 ↔ 3 轨毫秒节拍音轨**：日常编排用横向分镜胶片（实时场景缩略图、方向键快切、拖放配音）；广播剧/整轨对齐一键切到 3 轨毫秒节拍轴，支持单次 BGM（`bgmLoop: false`）与 `x-slotMs` ↔ `autoWaitTime` 的 `0 ms` 漂移同步。
- **直观中文素材检索与无限滚动**：背景支持场景分类与白天/黄昏/夜晚筛选，配乐支持情绪筛选与自定义单次配乐，音效内置原生听音重标的中文检索词典并支持单通道试听与一键改名覆盖；全抽屉无限滚动，不再受限于只展示前几十条。
- **自动转码入库与静态巡检**：拖入本地语音/BGM/SE 时 `.m4a` 直通、其余音频自动经 `ffmpeg` 或 Python `PyAV` 转 AAC `.m4a` 并测精确时长；内置静态巡检自动检查缺资产、退场换景同帧残影、口型循环风险、句末 `。` 与整轨漂移，并兼容无损导入旧版 `.scpack` 工程。

<details>
<summary>展开查看：实机界面全图（昼光演出室 / 剧场夜幕与节拍音轨）</summary>

![昼光演出室实机全图](docs/images/shot-daylight.png)
![剧场夜幕与 3 轨节拍音轨实机全图](docs/images/shot-night-rhythm.png)

</details>

---

## 快速开始

### 环境要求
- **Node.js ≥ 22**（零外部 npm 依赖，无需 `npm install`）
- 自备本地游戏素材目录（包含字体、UI 图集、背景、Spine、音频等，放入 `viewer/assets/` 或通过 `--assets` / `STUDIO_ASSETS` 挂载）
- 可选：`ffmpeg` 或安装了 `av`（PyAV）的 Python 3（仅用于非 `.m4a` 音频自动转码）

### 启动工作台

```bash
# 挂载本地游戏素材目录直接启动（已内置播放器引擎，默认端口 18897）
node server.mjs --assets /path/to/your-enza-assets

# 也可同时挂载多个素材目录，或继续指定外部 ShinyScenarioViewer 目录
node server.mjs \
  --port 18897 \
  --assets /path/to/base-assets \
  --assets /path/to/extra-assets
```

Windows 用户也可直接双击 `start-studio.bat` 启动，随后访问 `http://127.0.0.1:18897/`。

### 环境变量

| 变量名 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `STUDIO_PORT` | HTTP 服务端口 / MCP SSE 通知端口 | `18897` |
| `STUDIO_ASSETS` | 本地游戏素材挂载目录（多路径用 `;` / `:` 分隔） | 空（同时自动扫描 `viewer/assets/`） |
| `STUDIO_VIEWER` | 可选：覆写为外部 `ShinyScenarioViewer` 目录 | `./viewer`（内置） |
| `STUDIO_DATA` | 工程、快照与自制音频数据目录 | `./.data` |
| `STUDIO_FFMPEG` | 自定义 `ffmpeg` 可执行文件路径 | `ffmpeg` |
| `STUDIO_PYTHON` | 自定义含 PyAV 的 Python 可执行文件路径 | 自动探测 |

---

## 接入原生 MCP（AI Agent 协同）

在工作区 `.agents/mcp_config.json`（或任意支持 `stdio` MCP 的客户端配置）中加入：

```json
{
  "mcpServers": {
    "shinycolors-studio": {
      "command": "node",
      "args": [
        "/path/to/shinycommu-maker/mcp.mjs"
      ],
      "env": {
        "STUDIO_ASSETS": "/path/to/your-enza-assets",
        "STUDIO_PORT": "18897"
      }
    }
  }
}
```

### 暴露的 9 个 MCP 工具
1. `studio_list_projects`：列出已保存工程与分幕统计
2. `studio_get_project`：按幕或分页读取工程元信息、媒体清单与带稳定 `uid` 的事件行
3. `studio_search_assets`：检索 `bg` / `bgm` / `se` / `fg` / `text_frame` / `card_icon` / `spine` / `spine_anims` / `anim_combos` / `still`
4. `studio_create_or_import`：新建工程，或无损导入官方 JSON / 旧版 `.scpack`
5. `studio_mutate_rows`：按稳定 `uid` 原子批改（强制 `expectedRevision`、自动快照、支持 `dryRun`）
6. `studio_attach_media`：本地单条/批量导入 `voice` / `bgm` / `se` 并绑定到目标 `uid`
7. `studio_normalize_and_lint`：静态巡检、一键去句末 `。`、同步整轨 `autoWaitTime`
8. `studio_snapshots`：列出、创建或一键回滚至任意历史快照
9. `studio_deliver`：发布到 Viewer（返回双语预览链接）或导出干净 Viewer JSON / ZIP

---

## 目录结构

```text
shinycommu-maker/
├── server.mjs               # HTTP API、SSE 广播、/viewer/ 零侵入代理
├── mcp.mjs                  # 原生 stdio JSON-RPC 2.0 MCP 服务
├── start-studio.bat         # Windows 独立启动脚本
├── core/                    # Web 工作台与 MCP 共享业务内核
│   ├── schema.mjs           # 工程模型与兼容升级
│   ├── scenario-model.mjs   # 按 uid 原子批改、累积舞台状态、AUTO 计时同步
│   ├── project-store.mjs    # 原子落盘、revision 乐观锁、快照回滚
│   ├── asset-catalog.mjs    # 资产扫描、中文语义检索与热重载
│   ├── audio-ingest.mjs     # 音轨入库与 ffmpeg / PyAV 自动转码
│   ├── linter.mjs           # 剧情静态体检
│   ├── scpack-import.mjs    # 旧版 .scpack 无损导入
│   ├── delivery.mjs         # Viewer 发布与独立 ZIP 打包
│   └── data/                # 中文 SE 听音检索词典
├── web/                     # 零构建原生前端界面
├── viewer/                  # 内置 ShinyScenarioViewer 播放引擎（AGPL-3.0-only，不含游戏素材，详见 viewer/NOTICE.md）
├── docs/images/             # 实机宣传海报与界面截图
└── test/                    # 核心、HTTP API 与 MCP 端到端测试
```

## 运行测试

```bash
npm test
# 或
node --test test/core.test.mjs test/api.test.mjs test/mcp.test.mjs
```

> 即使在不含本地 `ShinyScenarioViewer` 资产的独立克隆环境下，测试套件也会自动启用轻量 mock，完成全部核心、代理注入与 MCP 全生命周期校验。

---

## 致谢与特别感谢

- **特别感谢《アイドルマスター シャイニーカラーズ》（シャニマス）**：本工具出于对原作独特的空气感和演出的喜爱而制作。
- **[AsaHikari/ShinyScenarioViewer](https://github.com/AsaHikari/ShinyScenarioViewer)**：感谢作者打造了高还原度的 enza 剧情播放引擎；本仓库在 `viewer/` 中内置并适配了其 `AGPL-3.0-only` 播放内核（改动清单见 [`viewer/NOTICE.md`](viewer/NOTICE.md)）。
- **[youjiwu123/shinycolors-story-player-and-studio](https://github.com/youjiwu123/shinycolors-story-player-and-studio)**：感谢原版老项目在本地剧情播放、资源语义整理与 `.scpack` 制作工作流上的先行探索与启发。
- **[ShinyColorsDB/ShinyColorsDB-EventViewer](https://github.com/ShinyColorsDB/ShinyColorsDB-EventViewer)** & **[biuuu/ShinyColors](https://github.com/biuuu/ShinyColors)**：感谢社区先驱在剧情解析与双语显示方案上的开源贡献。

## License

本项目因内置并适配了 `AsaHikari/ShinyScenarioViewer`（`AGPL-3.0-only`），整体采用 [**GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**](LICENSE) 开源（上游版权与修改说明详见 [`viewer/NOTICE.md`](viewer/NOTICE.md)）。游戏原始素材不属于本许可证授权范围，亦不包含在本仓库中。
