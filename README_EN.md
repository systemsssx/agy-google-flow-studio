# AGY Google Flow Studio

[Release Showcase & Budget Calculator](https://systemsssx.github.io/agy-google-flow-studio/) · [中文文档](./README.md) · [Releases](https://github.com/systemsssx/agy-google-flow-studio/releases/tag/v2.0.0) · [Discussions](https://github.com/systemsssx/agy-google-flow-studio/discussions)

**Install the plugin together with the bundled skill to produce diffusion videos end-to-end directly inside Antigravity.** Describe your shot in chat and the Agent follows the `diffusion-video-maker` skill to lock 0-credit keyframes, batch-render with 1080p/4K native upscaling, inspect multi-frame QA strips, and deliver finished clips plus a Premiere Pro CC 2018 stereo project straight to your workbench—pausing only when login or anti-bot verification requires manual confirmation.

![Borderless Atelier Dark Gallery](./docs/assets/studio-dark-gallery.png)

## What You Get With Plugin + Skill Installed

- **End-to-End Workbench Autopilot**: `diffusion-video-maker` encodes storyboarding, 0-credit static keyframe locking, pure forward 1-shot dual-keyframe motion, native 24fps delivery, and 5/8/10-frame darkroom contact-sheet QA so the Agent catches anomalies and re-renders automatically before handover.
- **Declarative Batch Execution (`gflow` CLI)**: Handles `$id` keyframe chaining, `specHash` selective re-runs when an anchor frame changes, `--max-total-credits` hard caps, Start/End order validation, reference-asset isolation, and `--resume` after verification pauses.
- **Side-Pane Gallery & Native 4K (`Borderless Atelier`)**: Dark/Light gallery built for Antigravity (adaptive down to 420px side-pane width) with 2K/4K images, 0-extra-credit 1080p video, and opt-in +50-credit 4K upscaling.
- **NLE-Ready Handover (`video_kit.py`)**: Exports annotated contact strips (FPS, codec, loudness), rough-cut review MP4s, raw clips, and Windows relink-safe Premiere Pro CC 2018 stereo `<xmeml>` projects.

## Release Bundle (`v2.0.0`)

- **Archive**: [`agy-google-flow-studio-v2.0.0.zip`](https://github.com/systemsssx/agy-google-flow-studio/releases/download/v2.0.0/agy-google-flow-studio-v2.0.0.zip) (`1.93 MB` · `2,024,501 bytes`)
- **SHA256**: `11E0668655ADB516813C36AA8FA76947CEEC24DA10A03E9D6CA1B02E8A93DCFC`

## Quick Install & Start

**Prerequisites**: Node.js `20+` and Chrome/Edge. Local contact-sheet QA and Premiere XML export also require Python `3.10+`, `Pillow`, and `ffmpeg`/`ffprobe`.

```powershell
# 1. Install the plugin, gflow CLI, and diffusion-video-maker skill together
.\install.ps1
# (macOS / Linux: chmod +x ./install.sh && ./install.sh)

# 2. Verify environment and sign in once locally (session stays on disk)
gflow doctor
gflow login
```

After signing in and reloading Antigravity, **simply ask in chat to create a diffusion video**—the skill activates automatically and delivers outputs directly in your workbench. You can also invoke `gflow` manually anytime:

```bash
gflow img "Sunlit timber workshop, 35mm film grain" --model nb3 --ratio 16:9 --res 2k --out first.jpg
gflow vid "Slow steady dolly-in, natural dust motes" --model omni --mode frames --start first.jpg --end end.jpg --dur 5 --res 1080p --max-credits 15 --out shot_01.mp4
```

## Layout

- `skill/` — Self-contained `diffusion-video-maker` skill rules and `scripts/video_kit.py`
- `plugin/` — `google-flow` MCP server, prebuilt Borderless Atelier UI, and `gflow` CLI
- `docs/` — GitHub Pages showcase site (with interactive budget calculator) and live captures
- `install.ps1` / `install.sh` — Cross-platform installer scripts (see [CHANGELOG.md](./CHANGELOG.md) for fix history)

## Boundaries & Credits

- Login walls, 2FA, and anti-bot challenges always pause immediately for manual user verification; sessions stay strictly local and are never uploaded.
- Portions of `plugin/` build upon [LanceHE6/agy-google-flow](https://github.com/LanceHE6/agy-google-flow) under the MIT License.
