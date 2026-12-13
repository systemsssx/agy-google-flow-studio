# Changelog

All notable changes to **AGY Google Flow Studio** (`google-flow` plugin + `diffusion-video-maker` skill) are documented here.

## [2.0.0] - 2026-12-14

### Added
- **Borderless Atelier Studio UI (Greenfield Redesign)**: Rebuilt the MCP side-pane workbench from scratch around a calm borderless gallery canvas, floating glass-free bottom composer, real-time credit quote indicator, full-bleed lightbox dock, and synchronized Dark / Light themes.
- **Native 1080p & 4K Upscaling**: Full two-stage native upscaling support across both MCP (`flow_upscale` / `flow_generate`) and CLI (`gflow img --res 4k`, `gflow vid --res 1080p|4k`, `gflow upscale`). Video `1080p` upscale is 0 credits; `4K` upscale (+50 credits) is guarded by explicit opt-in and `--max-credits` ceilings.
- **Supercharged `gflow` Automation CLI**: Added `gflow doctor`, `gflow login`, `gflow status`, `gflow models`, `gflow projects`, `gflow img`, `gflow vid`, `gflow upscale`, `gflow sync`, `gflow batch`, `gflow sheet`, `gflow proxy`, and `gflow jobs` with structured `--json` output and deterministic exit codes (`0/2/10/11/12`).
- **Declarative Batch Pipelines with `specHash` Smart Resume**: `batch-runner.mjs` tracks parameter hashes and upstream `$id` dependencies so re-runs skip unchanged jobs, transitively invalidate downstream jobs when an upstream keyframe changes, and safely recover Stage-1 outputs if Stage-2 upscale fails.
- **MCP `flow_release_browser` Tool**: Safely closes the idle headless browser between MCP and CLI runs without killing active jobs.
- **Standalone `diffusion-video-maker` Skill & `video_kit.py`**: Complete end-to-end diffusion video workflow (strictly decoupled from 2D skeletal animation) with `probe`, duration/aspect-adaptive `qa-strip`, `prep`, `roughcut`, Premiere Pro CC 2018 stereo `<xmeml version="4">` + UTF-8 `.srt` export, and `validate` hard gates (including slow-mo `< 0.95x` and `24→30fps` naive duplication judder warnings).
- **One-Command Installers**: Added cross-platform `install.ps1` (Windows) and `install.sh` (macOS / Linux).

### Fixed
- **Start/End Keyframe Off-by-One Attachment Bug (`flow-driver.mjs`)**: Google Flow inserts newly uploaded assets at index 0 of the picker drawer *unselected* while keeping the previous upload selected in the preview pane. Fixed `uploadSingleFileViaTrigger` to wait for the pre-upload anchor to shift down, select the new index-0 item first, and only then click `Add to prompt`, plus added a pre-submit dual-frame order guard.
- **Async `Nano Banana 3` RPC Capture (`Z9cAtf`)**: Added `Z9cAtf` to image submit RPC tracking and filtered all pre-existing DOM + prompt-box + uploaded reference UUIDs so reference images are never mis-captured as generated outputs.
- **Omni 1.2 Flash 0-Indexed Duration Slider**: Calibrated duration slider (`min=0..max=12` mapping to `3..15s`) against the live `Length X Sec` label.
- **ProseMirror Prompt Insertion**: Placed caret strictly at the end of `.ProseMirror` after attaching inline reference chips and verified prompt substring presence before submission.
- **`video_kit.py` Edge Cases**: Fixed `-fps_mode cfr` compatibility on modern FFmpeg, 24.0fps `<ntsc>` classification, separated video/audio filter passes to eliminate FFmpeg deadlock, and clamped `qa-strip` tail timestamp to `video_duration_sec` to prevent EOF `FRAME ERR`.
