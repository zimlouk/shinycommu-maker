# ✦ シャニマスコミュ制作器（ShinyCommu Maker）

![シャニマスコミュ制作器 实机宣传海报](docs/images/hero-banner.png)

> **感谢《アイドルマスター シャイニーカラーズ》（シャニマス）**

一款**尽可能还原 enza 原版コミュ体验**、且**原生内置 `stdio` MCP（AI Agent 协同友好）**的零依赖本地剧情制作工作台，内置基于 [**AsaHikari/ShinyScenarioViewer**](https://github.com/AsaHikari/ShinyScenarioViewer)（`AGPL-3.0-only`）的实机 PIXI 渲染与播放内核，单仓开箱一体化。

> **免责与版权说明**：本仓库仅包含制作器与内置播放器代码及开源社区整理的中文检索索引（`core/data/{bgm_neon_labels,se_neon_labels,fg_labels,text_frame_labels}.json`），**不包含**任何《偶像大师 闪耀色彩》游戏版权素材（背景、立绘、字体、音频、Spine）；使用时请自行准备本地游戏素材目录并通过 `--assets` / `STUDIO_ASSETS` 挂载。

---

## 核心优势

### 1. 尽可能还原 enza 原版コミュ体验
- **内置真机 PIXI 舞台，所见即所得**：内置基于 [`AsaHikari/ShinyScenarioViewer`](https://github.com/AsaHikari/ShinyScenarioViewer) 的原生 PIXI + Spine 渲染与播放引擎（位于 `viewer/`），切帧 `<30ms` 实时响应，编辑所见即播放所得。
- **原版演出机制全覆盖**：
  - 舞台内 60fps 水平拖拽 Spine 立绘（默认贴合原作 `Y = 640` 站位线与经典站位磁吸，按住 `Alt` 支持安全范围内上下微调）；
  - **开场章节标题弹窗（Chapter Title Popup）**：1:1 原版左上角滑入扫光弹窗，支持无图紧凑模式、4 种原版分类图标（`idol` / `support` / `produce` / `after` True End）、检索官方 P/S 卡图或上传自定义方形小图，以及一键 **「✦ 弹出测试」**，导出与发布后原生自动弹出；
  - 原版多色及活动主题对话气泡框（`text_frame`，含 38 种中文可视化图库）、原作同款半透明前景/中景叠加层（`fg` / `middleFg`，102 张素材独立控制，含泛黄 Sepia 与冷灰回想预设）、原版黑幕渐入/渐出、白闪转场与切黑屏、5 种台词衔接方式（内置 `?` 实景演出示例向导）、`TransCover` 原版字号双语底栏、点击羽毛粒子特效、隐 UI 与绿幕抠像。

### 2. 原生 MCP · AI Agent 协同友好
- **Web 界面与 MCP 共用同一业务内核（`core/`）**：内建零依赖 `stdio` JSON-RPC 2.0 MCP 服务（`mcp.mjs`），提供 9 个面向剧情编排的结构化工具，让 AI Agent 能像人一样查素材、改台词、换背景、调动作、绑音轨、做体检并一键交付。
- **人机协同零冲突设计**：
  - 每条剧情行分配**稳定 `uid`**（增删行不会导致后续行号漂移）；
  - 全量写入强制 **`expectedRevision` 乐观锁**（冲突返回 `409` / `REVISION_CONFLICT`，不会覆盖你在网页刚手改的内容）；
  - 每次写入前**自动生成可回滚快照**，支持 `dryRun` 先预览再落盘；
  - Agent 通过 MCP 修改工程后，经 `/api/events` **SSE 实时推送**到你打开的工作台页面，瞬间在真机舞台看到修改结果。

### 3. 贴合实战的编排与音轨工具
- **分镜胶片 ↔ 3 轨毫秒节拍音轨**：日常编排用横向分镜胶片（实时场景与黑幕缩略图、方向键快切、双击分幕原地改名、拖放配音）；广播剧/整轨对齐一键切到 3 轨毫秒节拍轴，支持 `0.5x` / `1x` / `2x` 三档零重叠缩放、分幕即时定位、毫秒微调、单次 BGM（`bgmLoop: false`）与 `x-slotMs` ↔ `autoWaitTime` 的 `0 ms` 漂移同步。
- **直观中文素材检索与无限滚动**：Spine 立绘支持按 283 事务所 8 组合 + 偶像代表色筛选且服装分组计数动态联动；背景支持场景分类、白天/黄昏/夜晚筛选与变体悬停预览；配乐内置原生听音重标与 OST 官方曲名对齐词典，清晰区分「旋律配乐 / 环境循环 / 特殊空白」，支持按情绪、场景与起手方式（柔入 L-Cut / 直入 / 强起）筛选、时长展示与一键改名覆盖；音效内置原生听音重标的中文检索词典并支持单通道试听与一键改名覆盖；全抽屉无限滚动，不再受限于只展示前几十条。
- **自动转码入库、双人防误改与静态巡检**：拖入本地语音/BGM/SE 时 `.m4a` 直通、其余音频自动经 `ffmpeg` 或 Python `PyAV` 转 AAC `.m4a` 并测精确时长；双人同框拖拽或切角自动触发防误改保护（不串动作），选项分支提供锚点下拉与一键跳转定位；内置静态巡检自动检查缺资产、退场换景同帧残影、口型循环风险、句末 `。` 与整轨漂移，并兼容无损导入旧版 `.scpack` 工程。

<details>
<summary>展开查看：实机界面全图（昼光演出室 / 剧场夜幕与节拍音轨）</summary>

![昼光演出室实机全图](docs/images/shot-daylight.png)
![剧场夜幕与 3 轨节拍音轨实机全图](docs/images/shot-night-rhythm.png)

</details>

---

## 如何开始（新手 4 步上手）

### 前置准备
1. 安装 **[Node.js 22+](https://nodejs.org/)**（纯原生零依赖，无需 `npm install`）
2. 自备一份本地 enza 游戏素材目录（包含字体、UI 图集、背景、Spine、音频等，具体结构见下文「本地素材准备与目录兼容规则」）
3. *(可选)* 若需导入 `.wav` / `.mp3` / `.flac` 配音或 BGM 自动转 `.m4a`，本机安装 `ffmpeg` 或带 `PyAV` 的 Python 3 即可（直接传 `.m4a` 则无需转码工具）

### 第 1 步：获取制作器
- **普通用户（推荐，免 Git）**：前往本仓库右侧 **[Releases 页面](https://github.com/zimlouk/shinycommu-maker/releases)** 下载最新纯代码压缩包 `ShinyCommu-Maker-vX.Y.Z.zip`，解压到任意英文/中文目录（压缩包不含任何游戏版权素材，约 5~6 MB）。
- **开发者（Git 克隆）**：
  ```bash
  git clone https://github.com/zimlouk/shinycommu-maker.git
  cd shinycommu-maker
  ```

### 第 2 步：挂载素材并启动
- **Windows 一键启动（最简单）**：
  - 做法 1：把你的本地素材放进解压后的 `viewer/assets/`，然后**双击 `start-commu-maker.bat`**，会自动启动服务并打开浏览器 `http://127.0.0.1:18897/`；
  - 做法 2：不想复制素材？直接把你的 enza 素材文件夹**拖到 `start-commu-maker.bat` 图标上松手**，会自动以 `--assets` 挂载并打开浏览器！
- **命令行启动（Windows / macOS / Linux 通用）**：
  ```bash
  # 挂载单个素材目录（支持自动向下识别 assets/ 与 downloads/）
  node server.mjs --assets /path/to/your-enza-assets

  # 同时挂载多个分散素材目录
  node server.mjs \
    --port 18897 \
    --assets /path/to/base-assets \
    --assets /path/to/extra-assets
  ```

### 第 3 步：确认资源就绪并开始编排
1. 打开页面后，点顶栏 **「工程设置」**，拉到底部查看 **「本地资源与挂载诊断」**：显示 **「✓ 核心 UI 就绪」** 且背景/立绘计数正常即可开始创作；
2. 点顶栏 **「导入 / 新建」** 创建空白剧情（或导入官方剧情 JSON / 旧版 `.scpack`）；
3. 日常编排：
   - **底部横向胶片**：点选分镜卡、`＋插行` / `＋黑幕` / `＋停顿` / `拆行`、双击分幕名原地改名；
   - **舞台下快编带**：实时填写说话人、日文台词与中文双语翻译，选用 5 种台词衔接方式（点右侧 `?` 可直接看演出示例并点选）、按需应用停顿时长 / AUTO 等待，或拖放音频绑定配音；
   - **舞台底控制条**：一键选背景（支持上传自制背景图）、配乐、会话框、立绘（按 283 组合、联动角色与事务所快速筛纯剧情立绘，自动隐藏 Q 版小人）、独立前景/中景叠加层、音效；
   - **右侧「演出精调」**：调立绘站位（或直接在舞台上拖拽，加第二名角色自动错位摆放、双人同框防误改保护）、中文一键点选动作台（姿势 / 表情 / 动作·视线 / 口型 / 精选组合，点击即刻在舞台预览）、进退场、黑幕渐入/渐出与白闪/切黑屏、选项分支与跳转锚点；
   - **顶栏「工程设置」**：配置开场章节标题弹窗并点 **「✦ 弹出测试」** 实机看效果。

### 第 4 步：实机预览与分享打包
- 点右上角粉色 **「保存并预览 ↗」**：自动保存并在独立全屏 Viewer 中完整播放；
- 点 **「导出 ▾ → 打包独立 Viewer ZIP」**：自动把剧情 JSON 与你上传的所有自制背景、配音、配乐、音效、章节弹窗小图打成压缩包，发给同担即可直接播放。

### 环境变量

| 变量名 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `STUDIO_PORT` | HTTP 服务端口 / MCP SSE 通知端口 | `18897` |
| `STUDIO_ASSETS` | 本地游戏素材挂载目录（多路径用 `;` / `:` 分隔） | 空（同时自动扫描 `viewer/assets/` 与 `viewer/downloads/`） |
| `STUDIO_VIEWER` | 可选：覆写为外部 `ShinyScenarioViewer` 目录 | `./viewer`（内置） |
| `STUDIO_DATA` | 工程、快照与自制音频数据目录 | `./.data` |
| `STUDIO_FFMPEG` | 自定义 `ffmpeg` 可执行文件路径 | `ffmpeg` |
| `STUDIO_PYTHON` | 自定义含 PyAV 的 Python 可执行文件路径 | 自动探测 |

---

## 本地素材准备与目录兼容规则

制作器支持**多目录叠层挂载**与**宽松目录/后缀容错**，启动后可在页面右上角 **「工程设置 → 本地资源与挂载诊断」** 查看实际命中的目录、核心 UI 就绪状态与各类素材计数。

### 1. 多目录挂载与自动向下探测
- **挂载优先级**（同名资源先命中先生效）：
  1. 启动参数 `--assets <目录>`（可传多个）或环境变量 `STUDIO_ASSETS`
  2. 内置 `viewer/assets/` 与 `viewer/downloads/`
- **嵌套根目录自动识别**：不必精确指到最内层——即使你把 `--assets` 指向上层目录，只要其下包含 `assets/`、`downloads/`、`assets/downloads/`、`public/assets/` 或 `resources/`，程序都会**自动展开并一并挂载**。
- **分盘分目录拼装**：不同类别素材可分散在多个文件夹里（例如目录 A 放背景、目录 B 放 Spine、目录 C 放音乐），同时挂载后会自动合并去重；缺少某类可选素材（如圆头像、卡图、SE）不会报错，遇到 4KB 网页错误页伪装的坏图也会自动过滤。

### 2. 标准 enza 路径与宽松别名 / 多后缀兼容

| 素材类型 | 标准 enza / Viewer 相对路径（推荐） | 兼容的简写子目录别名 | 兼容的文件后缀 |
| :--- | :--- | :--- | :--- |
| **场景背景** | `images/event/bg/` | `event/bg/`、`bg/`、`backgrounds/` | `.jpg` / `.jpeg` / `.png` / `.webp` |
| **前景 / 中景叠加层** | `images/event/fg/` | `event/fg/`、`fg/`、`overlays/` | `.png` / `.webp` / `.jpg` / `.jpeg` |
| **会话框** | `images/event/text_frame/` | `event/text_frame/`、`text_frame/` | `.png` / `.webp` |
| **静帧 / CG** | `images/event/still/` | `event/still/`、`still/` | `.jpg` / `.jpeg` / `.png` / `.webp` |
| **配乐 BGM** | `sounds/bgm/` | `bgm/` | `.m4a` / `.mp3` / `.ogg` / `.wav` |
| **音效 SE** | `sounds/se/event/` | `se/event/`、`se/` | `.m4a` / `.mp3` / `.ogg` / `.wav` |
| **Spine 立绘** | `spine/{characters\|sub_characters\|idols\|support_idols}/{category}/{id}/data.json` | 省略 `spine/` 前缀直接放 `{characters\|...}/{category}/{id}/data.json` | 目录内含 `data.json` + `.atlas` + `.png` |
| **头像 / 卡图** | `images/content/{characters\|sub_characters}/icon_circle_l/`、`images/content/{idols\|support_idols}/{icon\|card}/` | — | `.png` / `.jpg` / `.jpeg` / `.webp` |

> **舞台渲染必需的基础 UI / 字体（建议保留标准路径）**：
> - `images/ui/produce_event/parts_event.json`（及同名 `.png`）
> - `images/ui/start_and_common/parts.json`、`images/ui/common/parts.json`（及同名 `.png`）
> - `particles/common/tap_effect/{images.json,particle.json,feather.json}`（及对应贴图）
> - `fonts/FOT-HummingPro-B.OTF`（日文字体）与 `fonts/FZFWQINGYINTIJWB.TTF`（中文字体，可选）
> - `sounds/se/{003,004,227}.m4a`（点击与选项基础音效）

### 3. 零目录门槛：网页端直接上传自制素材
以下自制素材**完全不需要手动按目录摆放**，直接在网页内上传或拖放即可自动托管进 `.data/media/`，并在「保存并预览」与「打包独立 Viewer ZIP」时自动打包带走：
- **自制场景背景**：在「选择场景背景」抽屉顶部上传本地 `JPG / PNG / WebP`；
- **自制配音 / BGM / SE**：拖放到分镜卡或通过音频抽屉上传 `WAV / FLAC / MP3 / OGG / M4A`（自动转码为 `.m4a`）；
- **自制开场章节弹窗小图**：在「工程设置 → 开场章节标题弹窗」上传任意方形 `PNG / JPG / WebP`。

---

## 接入原生 MCP（AI Agent 协同）

在工作区 `.agents/mcp_config.json`（或任意支持 `stdio` MCP 的客户端配置）中加入：

```json
{
  "mcpServers": {
    "shinycommu-maker": {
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
├── start-commu-maker.bat    # Windows 独立启动脚本
├── core/                    # Web 工作台与 MCP 共享业务内核
│   ├── schema.mjs           # 工程模型与兼容升级
│   ├── scenario-model.mjs   # 按 uid 原子批改、累积舞台状态、AUTO 计时同步
│   ├── project-store.mjs    # 原子落盘、revision 乐观锁、快照回滚
│   ├── asset-catalog.mjs    # 资产扫描、中文语义检索与热重载
│   ├── audio-ingest.mjs     # 音轨入库与 ffmpeg / PyAV 自动转码
│   ├── linter.mjs           # 剧情静态体检
│   ├── scpack-import.mjs    # 旧版 .scpack 无损导入
│   ├── delivery.mjs         # Viewer 发布与独立 ZIP 打包
│   └── data/                # 中文 SE / 叠加层 / 会话框检索词典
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
