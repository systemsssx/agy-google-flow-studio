# AGY Google Flow Studio

[专题展示站与预算试算台](https://systemsssx.github.io/agy-google-flow-studio/) · [English](./README_EN.md) · [Releases 下载](https://github.com/systemsssx/agy-google-flow-studio/releases/tag/v2.0.0) · [Discussions](https://github.com/systemsssx/agy-google-flow-studio/discussions)

面向 Antigravity 的 **Google Flow 桌面插件 + `gflow` 命令行批产引擎 + `diffusion-video-maker` 扩散视频技能包**。把浏览器里逐条点选的生图/生视频操作，收束成「侧边栏看片 + 终端声明式批产 + 本地抽帧质检与 Premiere Pro 多轨交接」的完整流水线。

![Borderless Atelier 暗色画廊实景](./docs/assets/studio-dark-gallery.png)

## 改了什么（旧做法 vs v2.0.0）

| 环节 | 旧做法 | AGY Google Flow Studio v2.0.0 |
| :--- | :--- | :--- |
| **侧边栏界面** | 表单堆叠、上限锁死 720p | 绿地重绘 Borderless Atelier 暗/亮双肤画廊，原生支持 **2K/4K 图片** 与 **1080p（0 积分）/ 4K 视频超分** |
| **批量与断点** | 逐条手点、改首帧后整批重来 | `gflow batch` 支持 `$id` 首尾帧串联、`specHash` 变更级联重跑、`--max-total-credits` 预算封顶与断点续跑 |
| **首尾双帧与质检** | 上传易串槽错绑旧图、交付靠盲猜 | 修复 Flow 弹窗未选第 0 行导致的 N-1 串槽与 `Z9cAtf` 误捕；配套 `video_kit.py` 抽帧胶片条、防慢放抽帧告警与 PR CC 2018 立体声 XML |

## 下载发行包 (`v2.0.0`)

- **完整安装包**：[`agy-google-flow-studio-v2.0.0.zip`](https://github.com/systemsssx/agy-google-flow-studio/releases/download/v2.0.0/agy-google-flow-studio-v2.0.0.zip)（`1.93 MB` · `2,024,501 bytes`）
- **SHA256**：`11E0668655ADB516813C36AA8FA76947CEEC24DA10A03E9D6CA1B02E8A93DCFC`

## 安装与上手

**前置依赖**：Node.js `20+`、本机 Chrome / Edge；如需本地抽帧质检与 Premiere 封装，另需 Python `3.10+`、`Pillow` 与 `ffmpeg` / `ffprobe`。

```powershell
# Windows (PowerShell) — 解压发行包或克隆仓库后在根目录运行
.\install.ps1

# macOS / Linux
chmod +x ./install.sh && ./install.sh
```

```powershell
# 1. 体检并登录一次 Google Flow（会话仅保存在本机持久化浏览器目录）
gflow doctor
gflow login

# 2. 单条 0 积分 2K 定妆图 + 1080p 一镜到底双帧视频
gflow img "Sunlit timber workshop, 35mm film grain" --model nb3 --ratio 16:9 --res 2k --out first.jpg
gflow vid "Slow steady dolly-in, natural dust motes" --model omni --mode frames --start first.jpg --end end.jpg --dur 5 --res 1080p --max-credits 15 --out shot_01.mp4

# 3. 本地生成自适应抽帧质检胶片条
python ~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py qa-strip shot_01.mp4 --out qa_strip.png
```

## 仓库结构

- `plugin/` — `google-flow` MCP 服务、Borderless Atelier UI 与 `gflow` CLI 源码
- `skill/` — 独立自包含的 `diffusion-video-maker` 技能文档与 `scripts/video_kit.py`
- `docs/` — 专题展示站源码（含积分预算试算台）与实机截图
- `install.ps1` / `install.sh` — 跨平台一键安装脚本

## 边界与致谢

- 遇到登录墙、二次验证或风控验证时会立刻停下交由用户手动授权，不尝试绕过任何校验；所有会话与 Cookie 仅存本机。
- `plugin/` 部分协议基础衍生自 [LanceHE6/agy-google-flow](https://github.com/LanceHE6/agy-google-flow)，在此基础上完成 UI 重绘、1080p/4K 超分、`gflow` CLI 与底层稳定化重构，遵循 MIT 协议开源。
