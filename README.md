# Dream Atlas（梦境档案库）

[![CI](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/ci.yml)
[![Dev Build](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/dev-build.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/dev-build.yml)
[![Release](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/release.yml/badge.svg)](https://github.com/tianqijiuyun-latiao/dream-atlas/actions/workflows/release.yml)
[![Latest Release](https://img.shields.io/github/v/release/tianqijiuyun-latiao/dream-atlas?label=Stable)](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/latest)

面向高拟真、多感官、清醒梦及高频连续做梦人群的 **Local-First（本地优先）梦境档案库、跨梦境知识图谱与星梦 Agent 栖息地**。

## ✨ 核心特性

- **100% 本地优先与隐私安全**：本地 SQLite WAL + FTS5（`jieba-rs` 中文分词）+ `sqlite-vec` 向量检索，API Key 存入操作系统原生密钥链（Windows Credential Manager / macOS Keychain / Linux Secret Service），支持严格离线断网模式。
- **梦境天文台与三栏创作工作台**：画廊情绪极光墙、星轨时间轴、农历黄历日历热力图、连续观测星环打卡，以及面向长篇连梦写作优化的富文本编辑器。
- **星梦 Agent 与「技能工坊」**：
  - 内置 **跨梦侦探 / 🏮 周公解梦 / 🧠 荣格心理 / 温和追问 / 世界观编剧 / 档案整理官** 6 大视角；
  - 支持精确多选聚焦多场梦境对比，或全库智能语义检索；
  - 支持可视化查看与修改技能提示词、上下文权限开关，以及 **兼容导入/导出标准 GitHub `SKILL.md`**。
- **双通道应用内原地自动更新**：
  - **设置 → 软件更新与发布通道** 可自由切换 **`🧪 Dev 测试通道（默认）`** 与 **`🛡️ Stable 稳定通道`**；
  - 无论将便携版 `.exe` 放置在任意目录，均支持校验 SHA256 后**关闭当前窗口 → 当前目录原子原地替换 → 自动重启新版**。

## 📦 下载安装包

| 通道 | 说明 | 入口 |
|---|---|---|
| **🧪 Dev 测试版（滚动更新）** | 每次代码合入 `dev` 分支自动打包，抢先体验最新功能 | [dev-latest 预发布页](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/tag/dev-latest) |
| **🛡️ Stable 稳定版（1.0.0 起）** | 经 `dev` 充分测试后合并入 `release` 分支自动发布 | [GitHub Releases Latest](https://github.com/tianqijiuyun-latiao/dream-atlas/releases/latest) |

- **Windows (x64)**：`Dream-Atlas_<ver>_windows-x64-portable.zip`（推荐：解压到任意目录即用，支持原地热更新）、`-setup.exe`、`.msi`
- **macOS (Apple Silicon / Intel)**：`.dmg` 与 `.app.tar.gz`
- **Linux (x64)**：`.AppImage` 与 `.deb`

## 🛠 本地开发与构建

```bash
npm install
npm run dev           # 启动前端预览 (http://localhost:5173)
npm run desktop:dev   # 启动 Tauri 2 桌面开发模式
npm test              # 运行 Vitest 前端单元测试
npx tsc -b            # TypeScript 严格类型检查
cargo test --manifest-path src-tauri/Cargo.toml  # 运行 Rust 后端测试
npm run desktop:build # 构建完整安装包
```

## 🚀 双通道分支与自动发布流（参考 GoNavi）

1. **功能开发分支 `_xxxx`**（如 `_skill-studio`）：日常功能开发与自测。
2. **合入 `dev` 分支**：[dev-build.yml](./.github/workflows/dev-build.yml) 自动忽略纯文档修改（`*.md` / `docs/**`），在源码变动时自动跑全套测试、打包全平台构建产物、生成 `latest-dev.json` 并滚动更新 `dev-latest` 预发布页。
3. **合入 `release` 分支（并自动镜像同步 `main`）**：当版本号提升（从 `1.0.0` 起）并合入 `release` 分支后，[release.yml](./.github/workflows/release.yml) 自动创建不可变版本标签 `vX.Y.Z`、构建全平台包、生成 `SHA256SUMS.txt` 与 `latest.json` 发布稳定版，同时自动将 `release` 镜像推送至 `main` 分支（亦可在本地一键运行 `.\scripts\release.ps1 1.0.1`）。
