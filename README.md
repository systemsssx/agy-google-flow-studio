# AGY Google Flow Studio

[在线发布页与预算试算台](https://systemsssx.github.io/agy-google-flow-studio/) · [English](./README_EN.md) · [Releases 下载](https://github.com/systemsssx/agy-google-flow-studio/releases/tag/v2.0.0) · [Discussions](https://github.com/systemsssx/agy-google-flow-studio/discussions)

**装上插件与配套技能，直接在 Antigravity 对话工作台里完成扩散视频全链路输出。** 在聊天栏说明画面想法后，Agent 会按 `diffusion-video-maker` 技能规程自动调起本地驱动锁静帧、批量生成并承接 1080p/4K 超分、抽帧看图验片，最终把成片、审片粗剪与 Premiere Pro CC 2018 立体声工程直接输出到工作台；全过程只在首次登录或偶遇风控校验时停下等你点一下授权。

![Antigravity 侧边栏暗色画廊实景](./docs/assets/studio-dark-gallery.png)

## 装齐插件与技能后能做什么

- **工作台内直接全自动出片**：`diffusion-video-maker` 技能将分镜大纲、0 积分静帧锁盘、纯正向首尾双帧一镜到底、原生 24fps 输出与 5/8/10 帧暗房抽帧复检编排为 Agent 可直接执行的作业规程，发现异变或换脸自动打回重拍。
- **后台声明式批产与断点续跑**：`gflow` 命令行承接 `$id` 首尾帧串联、`specHash` 改图只重跑受影响镜头、`--max-total-credits` 预算封顶、首尾帧顺序校验与防参考图误捕；遇到验证停表，授权后带 `--resume` 原地接着跑。
- **侧边栏实时看片与 4K 超分**：重绘后的 Borderless Atelier 暗/亮双主题画廊常驻 Antigravity 侧边栏（420px 窄栏自适应），支持 2K/4K 图片、0 额外积分 1080p 视频与 +50 积分 4K 精选超分。
- **桌面剪辑直接交接**：`video_kit.py` 自动输出带帧率、编码与响度参数的胶片条、审片粗剪 MP4、独立原片与防脱机 Premiere Pro CC 2018 立体声 `<xmeml>` 工程。

## 下载发行包 (`v2.0.0`)

- **完整安装包**：[`agy-google-flow-studio-v2.0.0.zip`](https://github.com/systemsssx/agy-google-flow-studio/releases/download/v2.0.0/agy-google-flow-studio-v2.0.0.zip)（`1.93 MB` · `2,024,501 bytes`）
- **SHA256**：`11E0668655ADB516813C36AA8FA76947CEEC24DA10A03E9D6CA1B02E8A93DCFC`

## 安装与上手

**前置依赖**：Node.js `20+`、本机 Chrome / Edge；本地抽帧质检与 Premiere 工程导出另需 Python `3.10+`、`Pillow` 与 `ffmpeg` / `ffprobe`。

```powershell
# 1. 解压发行包后安装插件、gflow 与扩散视频技能
.\install.ps1
# (macOS / Linux: chmod +x ./install.sh && ./install.sh)

# 2. 体检并在本机独立窗口登录一次 Google Flow（会话仅存本机）
gflow doctor
gflow login
```

完成登录并重启/刷新 Antigravity 后，**直接在对话栏里说“帮我做一个扩散视频……”**，Agent 就会自动拉起全流程并在工作台内输出成片与剪辑工程。如需手动单条调用命令行，也可直接运行：

```powershell
gflow img "Sunlit timber workshop, 35mm film grain" --model nb3 --ratio 16:9 --res 2k --out first.jpg
gflow vid "Slow steady dolly-in, natural dust motes" --model omni --mode frames --start first.jpg --end end.jpg --dur 5 --res 1080p --max-credits 15 --out shot_01.mp4
```

## 仓库结构

- `skill/` — 独立自包含的 `diffusion-video-maker` 技能规程与 `scripts/video_kit.py`
- `plugin/` — `google-flow` MCP 服务、Borderless Atelier UI 与 `gflow` CLI 源码
- `docs/` — GitHub Pages 发布页源码（含积分预算试算台）与实机截图
- `install.ps1` / `install.sh` — 跨平台安装脚本（更新记录见 [CHANGELOG.md](./CHANGELOG.md)）

## 边界与致谢

- 遇到登录墙、二次验证或风控校验时会立刻停下交由人工授权，绝不绕过任何校验；所有会话与 Cookie 仅保存在本机持久化目录。
- `plugin/` 底层协议衍生自 [LanceHE6/agy-google-flow](https://github.com/LanceHE6/agy-google-flow)，在此基础上完成双主题 UI 重绘、1080p/4K 原生超分、`gflow` 批产引擎与独立扩散视频技能套件，按 MIT 协议开源。
