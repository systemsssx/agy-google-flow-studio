# AGY Google Flow Studio

[Interactive Showcase & Budget Calculator](https://systemsssx.github.io/agy-google-flow-studio/) · [中文文档](./README.md) · [Releases](https://github.com/systemsssx/agy-google-flow-studio/releases/tag/v2.0.0) · [Discussions](https://github.com/systemsssx/agy-google-flow-studio/discussions)

A full local automation stack for Google Flow inside Antigravity: **Borderless Atelier MCP side-pane UI + supercharged `gflow` batch CLI + standalone `diffusion-video-maker` skill & `video_kit.py` QA/Premiere pipeline**.

![Borderless Atelier Dark Gallery](./docs/assets/studio-dark-gallery.png)

## What Changed in v2.0.0

| Area | Before | AGY Google Flow Studio v2.0.0 |
| :--- | :--- | :--- |
| **Workbench UI** | Form-heavy sidebar capped at 720p | Greenfield Borderless Atelier Dark/Light gallery with native **2K/4K images** and **0-credit 1080p / +50-credit 4K video upscaling** |
| **Batch & Resume** | Manual one-by-one clicks | `gflow batch` with `$id` keyframe chaining, `specHash` transitive invalidation, `--max-total-credits` hard caps, and `--resume` |
| **Reliability & QA** | Off-by-one Start/End swaps, blind delivery | Fixed Flow picker index-0 selection bug & `Z9cAtf` ref-capture bug; bundled `video_kit.py` filmstrip QA, slow-mo/judder guards, and Premiere CC 2018 stereo `<xmeml>` export |

## Release Bundle (`v2.0.0`)

- **Archive**: [`agy-google-flow-studio-v2.0.0.zip`](https://github.com/systemsssx/agy-google-flow-studio/releases/download/v2.0.0/agy-google-flow-studio-v2.0.0.zip) (`1.93 MB` · `2,024,501 bytes`)
- **SHA256**: `11E0668655ADB516813C36AA8FA76947CEEC24DA10A03E9D6CA1B02E8A93DCFC`

## Quick Install & Usage

**Prerequisites**: Node.js `20+` and Chrome/Edge. For `video_kit.py` visual QA and Premiere packaging, also install Python `3.10+`, `Pillow`, and `ffmpeg`/`ffprobe`.

```powershell
# Windows (PowerShell)
.\install.ps1

# macOS / Linux
chmod +x ./install.sh && ./install.sh
```

```bash
# 1. Verify Chrome/proxy/reCAPTCHA and sign in once locally
gflow doctor
gflow login

# 2. Generate a 0-credit 2K anchor frame and a native 1080p 1-shot dual-keyframe clip
gflow img "Sunlit timber workshop, 35mm film grain" --model nb3 --ratio 16:9 --res 2k --out first.jpg
gflow vid "Slow steady dolly-in, natural dust motes" --model omni --mode frames --start first.jpg --end end.jpg --dur 5 --res 1080p --max-credits 15 --out shot_01.mp4

# 3. Generate an adaptive QA contact sheet locally
python ~/.gemini/config/skills/diffusion-video-maker/scripts/video_kit.py qa-strip shot_01.mp4 --out qa_strip.png
```

## Layout

- `plugin/` — `google-flow` MCP server, Borderless Atelier React UI (prebuilt), and `gflow` CLI
- `skill/` — Self-contained `diffusion-video-maker` skill documentation and `scripts/video_kit.py`
- `docs/` — GitHub Pages darkroom showcase site and live UI captures
- `install.ps1` / `install.sh` — Cross-platform installer scripts

## Boundaries & Credits

- Authentication walls, 2FA, and anti-bot challenges always pause immediately for manual user verification; sessions stay strictly on disk locally and are never uploaded.
- Portions of `plugin/` build upon [LanceHE6/agy-google-flow](https://github.com/LanceHE6/agy-google-flow) under the MIT License.
