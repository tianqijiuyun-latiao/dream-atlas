<div align="center">

# 🌙 Dream Atlas · 梦境档案库

**面向高拟真、多感官、清醒梦与高频连续做梦人群的 Local-First 梦境档案库、星云知识图谱与星梦 Agent 栖息地**

让转瞬即逝的梦境碎片，沉淀为私密、可检索、可推演、可生长的个人潜意识宇宙。

[![CI](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/ci.yml)
[![Dev Build](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/dev-build.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/dev-build.yml)
[![Release](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/release.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/release.yml)
[![Stable Release](https://img.shields.io/github/v/release/tianqijiuyun-latiao/dream-atlas?label=Stable&color=2dd4bf)](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/latest)
[![Dev Rolling](https://img.shields.io/badge/Channel-Dev%20Rolling-6366f1)](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/tag/dev-latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569)](#download-and-updater)
[![Built With](https://img.shields.io/badge/Tauri%202%20%2B%20Rust%20%2B%20React%2018-SQLite%20WAL-0f172a)](#tech-stack)

[核心亮点](#why-dream-atlas) · [界面预览](#ui-showcase) · [功能全景](#features-overview) · [星梦 Agent 与技能工坊](#dream-agent-skills) · [隐私架构](#privacy-architecture) · [下载与原地更新](#download-and-updater) · [开发与发布流](#dev-and-release-flow)

</div>

---

<a id="why-dream-atlas"></a>
## ✨ 为什么选择 Dream Atlas？

普通的笔记软件或日记工具，往往把梦境当成“一段普通纯文本”，却很难承接真实做梦者的核心诉求：

- **刚醒来 60 秒记忆飞速消散**：需要暗光护眼界面、全局一键唤醒与语音速记，而不是打开厚重的编辑器先起标题。
- **梦境往往是多感官与跨时间线的**：既有精确日期，也有记不清年份的“童年/高三/模糊年代”；既有文字剧情，也有失重、疼痛、气味、声响与清醒度波动。
- **频繁做“连续剧式”旧梦**：同一座不存在的城市、同一班海底列车、同一位神秘人物会在几个月甚至几年里反复出现，普通文件夹无法呈现它们之间的网状关联。
- **极度私密的数据敏感性**：梦境涉及真实姓名、现实心结与睡眠状态，绝不应该在用户无感知的情况下上传到第三方云端服务器。

**Dream Atlas** 将 **本地极速存储引擎（Rust + SQLite WAL/FTS5/向量）** 与 **沉浸式人文创作桌面体验（Tauri 2 + React 18 + TipTap）** 深度融合，为你打造一套真正属于自己的梦境观测站。

---

<a id="ui-showcase"></a>
## 🖼️ 界面预览

| 🌌 梦境天文台 · 极光卡片与草稿分流 | ✍️ 三栏创作工作台 · 感官雷达与离线氛围音 |
| :---: | :---: |
| ![梦境天文台与画廊卡片](./assets/screenshots/01-observatory.png) | ![三栏创作工作台与写梦氛围音](./assets/screenshots/02-workbench.png) |
| **🕸️ 跨梦境星云知识图谱 · 时间演化回放** | **✨ 星梦 Agent 助手 · 多技能工坊** |
| ![星云知识图谱 Atlas](./assets/screenshots/03-atlas.png) | ![星梦 Agent 与技能工坊](./assets/screenshots/04-agent-skills.png) |

---

<a id="features-overview"></a>
## 🎯 核心功能全景

### 1. 极速捕梦与多源无感录入
- **晨间 60s 暗光速记（支持自定义全局热键，默认 `Alt + Shift + D`）**：在刚醒来眼睛还无法适应强光时一键呼出全屏暗光悬浮层，支持键盘盲打、感官快速打标，以及本地录音直转文字。
- **📱 局域网「扫码晨间速记」桥（零服务器、免装 App）**：内置轻量局域网接收端与 6 位配对 PIN 码（带防爆破限流）；支持**多网卡 IP 自动优选与手动切换**（自动识别真实局域网地址、过滤代理 TUN 网卡并兼容中英文系统），手机扫码即可直接在移动端暗黑网页输入梦境或录制晨间原声，一键直传电脑 SQLite 梦库并自动 SHA256 去重。
- **本地 Whisper 语音转写 & 波形交互回放**：工作台内置 WAV 波形播放器（支持拖拽定位与 `0.75x~1.5x` 变速回放）及可管理 Whisper 语音转写运行时。
- **批量智能拆梦 & 本地收件箱自动监听**：粘贴大段备忘录自动拆梦，或绑定任意同步目录由 Rust `notify` 监听并幂等入库。

### 2. 梦境天文台与三栏创作工作台
- **多维观测视图**：
  - **情绪极光画廊** & **星轨时间轴**：根据梦境类型（普通梦 / 高拟真 / 清醒梦 / 噩梦 / 连续剧梦）与情绪生成专属视觉极光，支持模糊年代排序；画廊卡片搭载**顶部毛玻璃防误删确认浮层**（不挤压徽章排版、支持 `Esc` 快捷取消）。
  - **农历黄历日历热力图（路由级懒加载） & 连续观测星环**：按需加载日历组件以优化首屏启动速度，自动结合传统农历与每日“现实睡眠观测打卡”（睡眠质量评分、高压/熬夜等标签），点亮连续观测徽章。
  - **全库极速检索（`Ctrl + K`）**：底层基于 SQLite `FTS5` + `jieba-rs` 中文分词 + 单字兜底匹配，结合 `sqlite-vec` 语义向量召回，毫秒级定位碎片记忆。
- **三栏创作工作台、全局收折与桌面沉浸**：
  - **双侧边栏一键隐藏 / 回显**：支持独立收起或展开全局主导航栏与星梦 Agent 历史会话栏（自动记忆偏好），专注写作或宽屏阅读零干扰。
  - **分幕结构化写作 & 离线写梦氛围音**：内置 TipTap 富文本编辑器支持按过渡类型分幕写作；顶栏内嵌纯 Web Audio 合成的 **4 种离线白噪音场景**（细雨窗棂 / 深海暗涌 / 星夜微鸣 / 壁炉轻语）。
  - **🎨 梦境视觉生图 & 漫画分镜画板**：复用活跃 OpenAI 兼容 / SiliconFlow / Gemini 供应商一键生成梦境封面图（自动融入导出氛围海报）及多格漫画分镜插画。
  - **6 维感官雷达与原生桌面体验**：独立记录**触觉、味觉、嗅觉、听觉、失重、痛觉**（1~5 级强度）与清醒度评分（1~5 星），支持**深邃星夜 / 梦核幻彩 / 晨雾浅色**三套主题、**开机自启绿色版目录迁移自愈**、**Windows 原生 Toast 通知**与**关闭窗口最小化到托盘**。

### 3. 跨梦境知识图谱、连续梦圣经与清醒梦训练
- **🕸️ `[[双向实体链接]]` 与实体归并**：支持人物/地点/意象三类实体抽取、合并与星云节点坐标永久固定。
- **📖 连续梦「设定圣经（Story Bible）」与插画电子书导出**：为同一连续梦系列集中沉淀时间轴、人物地点志、世界法则与未解/已回收伏笔，支持一键导出自动内嵌梦境视觉插画的标准 **EPUB 3 电子书（`.epub`）** 与 **打印级 HTML 合集**。
- **🌀 清醒梦训练中心 & Dream Signs 梦兆雷达**：按时间窗识别高频重复梦兆、生成个性化现实检验建议，支持钉选「现实检验锚点」并按清醒时段温和提醒。
- **单遍防级联脱敏与多格式导出**：内置可自定义“真实人物 → 代号”脱敏词典，一键导出咨询师简报、Markdown、带封面的 PNG 氛围海报或匿名发布灵境广场。

---

<a id="dream-agent-skills"></a>
## 🤖 星梦 Agent 与开放「技能工坊」

Dream Atlas 的 **星梦 Agent** 并非普通套壳聊天框，而是一位**严格绑定本地梦库检索轨迹、尊重事实边界、支持多梦境对比推演**的潜意识协作者：

### 内置 6 大专业分析技能

| 技能 | 定位与适用场景 | 核心能力 |
|---|---|---|
| 🔍 **跨梦侦探** | 串联历史梦库、重复地标与连续剧集线索 | 自动对比多场梦中反复出现的场所、人物映射、情绪转折与跨梦呼应 |
| 🏮 **周公解梦** | 传统东方民俗意象与日常心境拆解 | 用通俗自然的语言解析核心物象征兆与“逢凶化吉”的情绪反差 |
| 🧠 **荣格心理** | 阴影、人格面具、原型与补偿机制探索 | 借用分析心理学视角理解无意识对现实状态的平衡，温暖共情、不做病理标签 |
| 🌱 **温和追问** | 刚醒来只有模糊碎片时的细节回忆引导 | 先接住情绪余韵，再给出 2~3 个轻声开放式小问题帮助还原画面 |
| 🎬 **世界观编剧** | 潜意识地理法则、Story Bible 与剧情推演 | 提炼梦境城市地图与世界观法则，推演「如果当时没醒来」的后续分支 |
| 🗂️ **档案整理官** | 结构梳理、双链实体归并与睡眠节律复盘 | 提炼凝练标题与起承转合分幕，结合近 7 天睡眠体感提供实体整理建议 |

### 开放可扩展与沉浸对话体验
- **一体融合式沉浸对话区**：取消底部独立圆角套框，与消息画布自然融合；顶部渐隐微光分隔线支持**上下拖拽自由调高（双击恢复自动高度）**，并可一键收起左侧历史会话栏获得完整宽屏视野。
- **可视化「技能工坊」& 标准 `SKILL.md` 生态**：
  - 点击即可查看或定制任意技能的系统提示词、预设开场白、以及精细化权限开关（是否读取连续剧集、近 7 天睡眠节律、历史实体库或输出一键整理动作卡片）。
  - 全面兼容 **agentskills.io / GitHub 社区标准 `SKILL.md` 格式**，支持本地导入导出、内置 **5 套精选梦境流派模板库**，以及**直接粘贴 GitHub 链接一键拉取导入**。
- **精准多梦聚焦 & 可见检索轨迹**：支持在对话中下拉**多选聚焦多场特定梦境**做横向对比，或开启全库按需检索；每次回答均公开展示「本地档案检索轨迹」与实际引用梦境芯片，拒绝胡编乱造。
- **11 类主流模型预设 + 一键离线模式**：
  - 原生支持 **DeepSeek、OpenAI、Anthropic Claude、Google Gemini、通义千问、月之暗面 Kimi、智谱 GLM、硅基流动 SiliconFlow、OpenRouter、本地 Ollama** 以及任意 **OpenAI 兼容中转站**。
  - 支持多供应商独立切换、模型自动探测与 **100% 本地离线纯检索模式**（`offline` 模式在后端硬性阻断一切外部网络请求）。

---

<a id="privacy-architecture"></a>
## 🔒 100% Local-First 隐私安全架构

```mermaid
flowchart LR
    UI["桌面界面层<br/>React 18 · TypeScript · Zustand · TipTap"] <-->|"Tauri 2 IPC Envelope"| Core["Rust 本地引擎层"]
    Core --> DB["SQLite WAL 本地主库<br/>FTS5 + jieba-rs 分词 + sqlite-vec"]
    Core --> Sec["系统安全与密钥链<br/>OS Native Keyring + Argon2id PIN 锁"]
    Core --> Sync["轮转快照与 WebDAV 同步<br/>Argon2id + AES-256-GCM 端到端加密"]
    Core --> Watch["本地自动化管线<br/>Inbox Watcher + LAN 扫码桥 + Whisper"]
    Core --> Upd["独立原地更新器<br/>current_exe() + SHA256 + 回滚"]
    Core -.->|"可选 · 离线模式硬阻断"| AI["云端 API / 本地 Ollama"]
```

- **数据主权完全归你**：所有梦境正文、人物关系、实体图谱、视觉插画与会话历史 100% 存储在本地 SQLite 与本地文件目录中，无云端账号强制登录，无遥测上报。
- **系统级凭证加密存储**：所有 AI 模型 API Key、WebDAV 账号密码与端到端加密口令均通过 `keyring` 写入操作系统原生凭证库，绝不以明文落盘。
- **轮转灾备与 WebDAV `DAENC02` 端到端加密同步**：桌面端每日自动生成轮转 WAL 备份（保留近 7 天）与手动快照，支持完整性校验后一键恢复；跨设备同步时可在本地以 **Argon2id + AES-256-GCM（`DAENC02`）** 对梦库与图片/音频媒体包端到端加密后上传个人 WebDAV（坚果云 / Nextcloud / NAS），支持 `ETag` 跨设备冲突检测、云端恢复自动保留本机私有设置、自适应大文件传输超时与 200MB 大包安全上限。

---

<a id="download-and-updater"></a>
## 📦 下载安装包与双通道原地自更新

### 🆕 v1.1.0 更新亮点
- **Agent 对话与桌面交互升级**：采用无边界融合式输入区，顶部微光分隔线支持**上下拖拽调高（双击重置）**；主导航栏与 Agent 历史会话栏均支持一键隐藏/回显；画廊卡片新增零重排毛玻璃删除确认条。
- **局域网速记与 WebDAV 加固**：支持中英文 `ipconfig` 解析与多网卡优先级排序（过滤 TUN 虚拟网卡）、PIN 码连续错误退避限流、WebDAV 拉取恢复保留本机私有设置及 200MB 媒体大包校验。
- **桌面体验与架构模块化**：绿色版迁移自动修复开机自启路径、HTML/EPUB 导出内嵌梦境插图、Windows 原生 Toast 通知升级，并完成日历懒加载与前后端模块全面拆解。

Dream Atlas 采用 **Dev 测试通道（默认）** 与 **Stable 稳定通道** 双线并行发布策略，兼顾快速迭代尝鲜与长期稳定体验：

| 发布通道 | 版本规则 | 更新策略 | 下载入口 |
|---|---|---|---|
| **🧪 Dev 测试版（默认）** | `X.Y.Z-dev.YYYYMMDD.<sha>` | `dev` 分支每次代码合入自动编译全平台产物并滚动更新，适合第一时间体验新功能 | [📦 dev-latest 预发布页](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/tag/dev-latest) |
| **🛡️ Stable 稳定版** | `v1.0.0` 起步（SemVer） | `dev` 经多轮验证后合入 `release` 自动构建正式发行包并同步镜像至 `main` | [🛡️ Latest 正式发布页](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/latest) |

### 各平台推荐安装包
- **Windows (x64)**：
  - `Dream-Atlas_<version>_windows-x64-portable.zip`（**绿色便携版，强烈推荐**：解压到任意磁盘目录即可运行，支持应用内原地热更新）
  - `Dream-Atlas_<version>_windows-x64-setup.exe` / `.msi`（标准安装向导）
- **macOS (Apple Silicon M 系列 / Intel)**：`Dream-Atlas_<version>_macos-arm64.dmg`、`macos-x64.dmg` 及 `.app.tar.gz`
- **Linux (x64)**：`Dream-Atlas_<version>_linux-x64.AppImage` 与 `.deb`

> 💡 **应用内当前目录原地自更新（Windows）**
> 1. 在 **设置 → 软件更新与发布通道** 中可随时在 **`🧪 Dev 测试版`** 与 **`🛡️ Stable 稳定版`** 之间一键切换，并开启/关闭启动静默检测。
> 2. 检测到新版本并下载完成 `SHA256` 校验后，软件会**先自动保存当前编辑中的梦境并执行 SQLite WAL checkpoint**，弹窗确认关闭当前进程后，在**当前 `.exe` 所在目录直接原地替换（不写死 `C:\` 等路径，异常自动 `.old` 回滚）并自动重新打开新版**。

---

<a id="tech-stack"></a>
## 🛠️ 技术栈与工程结构

| 层次 | 关键技术 |
|---|---|
| **桌面容器** | Tauri 2（全局快捷键、系统托盘、自定义无边框窗口、本地文件系统能力） |
| **前端框架** | React 18 · TypeScript · Zustand · Vite 5 · TipTap · `lunar-typescript` |
| **后端与引擎** | Rust · `rusqlite` (SQLite WAL) · `jieba-rs` (FTS5 中文分词) · `sqlite-vec` · `reqwest` (`rustls-tls`) |
| **安全与监听** | `keyring` (OS Keychain) · `argon2` · `sha2` · `notify` |
| **自动化发布** | GitHub Actions（全平台矩阵编译 + `SHA256SUMS.txt` + `latest-dev.json` / `latest.json`） |

```text
dream-atlas/
├── .github/workflows/           # CI、Dev 滚动预发布、Stable 正式版发布、PR 自动合并与 main 镜像工作流
├── db/                          # SQLite Schema 定义
├── scripts/                     # 静态更新清单生成器 (latest.json / latest-dev.json) 与发布脚本
├── src/                         # React 18 前端应用、Zustand 状态库、核心领域算法与 Vitest 测试
│   ├── components/              # 主舞台视图与按功能拆分的子模块
│   │   ├── modals/              # 速记、导出、海报、发布、锁屏、检索弹窗
│   │   ├── settings/            # 外观、WebDAV 同步、桌面与清醒梦、更新通道设置页
│   │   ├── timeline/            # 懒加载农历黄历日历看板
│   │   └── workbench/           # 实体管理、AI 伴写、生图与分镜画板
│   ├── core/                    # 极光、双链、脱敏、农历、清醒梦分析、氛围音、二维码与 SKILL.md 解析
│   ├── services/bridge/         # 模块化 Tauri IPC / 浏览器降级桥接层
│   └── store/slices/            # Zustand 分片状态管理与持久化同步
└── src-tauri/                   # Rust 后端核心服务与 Tauri 2 命令层
    └── src/
        ├── commands/            # 按领域拆分的 Tauri Commands (vault / ai / agent / desktop / media)
        ├── core/                # 图谱布局、单遍脱敏、ZIP 工具、分词与检索核心
        ├── db/                  # SQLite 迁移、种子初始化与 WAL 备份
        └── services/            # 模块化核心服务
            ├── agent_service/   # 星梦 Agent 对话、检索轨迹与技能工坊
            ├── ai_adapter/      # 11 类多供应商适配、生图与向量召回
            ├── vault_service/   # 梦境、实体、导入导出与灵境广场服务
            └── ...              # 密钥链、WebDAV DAENC02 同步、EPUB 3、LAN 扫码桥与原地更新器
```

---

<a id="dev-and-release-flow"></a>
## 🚀 本地开发与双通道发布流

### 环境要求
- **Node.js** >= 20
- **Rust** stable 工具链（`rustc` / `cargo`）
- Tauri 2 对应系统构建依赖（Windows 需 WebView2 & MSVC Build Tools；Linux 需 `libwebkit2gtk-4.1-dev` 等）

### 常用开发命令

```bash
# 1. 安装前端依赖
npm install

# 2. 启动前端热更新预览 (http://localhost:5173)
npm run dev

# 3. 启动完整 Tauri 2 桌面端开发调试
npm run desktop:dev

# 4. 严格类型检查与前后端全套单元测试
npx tsc -b
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# 5. 构建 Windows 本地 Release 可执行文件 / 完整安装包
npm run desktop:exe
npm run desktop:build
```

### 分支协作与 CI/CD 规范
1. **`_xxxx` 功能分支**：日常所有特性开发与修复均从 `dev` 切出（如 `_voice_fix`、`_graph_filter`）。
2. **PR 自动审核与合并**：本人发往 `dev` / `release` 的 PR 由 [auto-merge-owner-pr.yml](./.github/workflows/auto-merge-owner-pr.yml) 自动校验隔离红线、版本号一致性与 `CI` 全绿后合并并触发下游构建。
3. **`dev` 滚动测试通道**：合入 `dev` 并推送后，[dev-build.yml](./.github/workflows/dev-build.yml) 自动忽略纯文档修改（`README.md` / `**/*.md`），在源码变更时自动运行测试矩阵、编译全平台安装包并更新 `dev-latest` 与 `latest-dev.json`。
4. **`release` 稳定正式通道 & `main` 镜像**：多轮测试稳定并递增版本号后合入 `release`，[release.yml](./.github/workflows/release.yml) 自动创建不可变 `vX.Y.Z` 标签、发布正式版 Release、生成 `latest.json` 与 `SHA256SUMS.txt`，并自动将 `release` 镜像推送同步至 `main`。亦可使用 [scripts/release.ps1](./scripts/release.ps1) 本地辅助发布。

---

## 🤝 参与贡献

欢迎以任何形式共建 **Dream Atlas**：
- 💡 提交新想法、UI 交互优化或 Bug 反馈：[GitHub Issues](https://github.com/tianqijiuyun-latiao/dream-atlas/issues)
- 🧩 分享你调教好的解梦 / 梦境小说创作 `SKILL.md` 技能模板
- 🔧 Fork 仓库后基于 `dev` 切出 `_xxxx` 分支提交 Pull Request

如果 **Dream Atlas** 帮你留住了那些清晨即将消散的珍贵梦境，欢迎点击右上角 **⭐ Star** 支持本项目的持续进化！
