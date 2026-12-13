#!/usr/bin/env python3
"""
video_kit.py — Local Video Engineering, Visual QA & Premiere Pro CC 2018 Toolkit
Part of the `diffusion-video-maker` Antigravity skill.

Dependencies: Python 3.10+, Pillow (PIL), ffmpeg / ffprobe on PATH.
Subcommands:
  probe          Inspect video/audio specs (resolution, CFR/VFR, fps, audio dB)
  qa-strip       Generate darkroom QA filmstrips (landscape & portrait native)
  prep           Normalize media to PR CC 2018 CFR yuv420p + 48kHz WAV (+ optional 4K proxy)
  roughcut       Build watchable preview_roughcut.mp4 (V1 + V2 overlays + VO + ducked BGM)
  export-pr-xml  Generate PR CC 2018 stereo FCP7 <xmeml version="4"> + optional UTF-8 .srt
  validate       Hard QA gate for XML anti-offline paths, frames, CFR/48kHz, SRT & roughcut
"""

from __future__ import annotations

import argparse
import io
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any
from xml.dom import minidom

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    Image = None  # type: ignore
    ImageDraw = None  # type: ignore
    ImageFont = None  # type: ignore

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".ts", ".mts"}
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg"}

# Darkroom palette (no pure #000000 or #FFFFFF)
BG_CANVAS = (24, 27, 38)
BG_ROW = (33, 37, 52)
BG_FRAME = (18, 20, 29)
BORDER_SUBTLE = (54, 60, 82)
TEXT_PRIMARY = (228, 232, 244)
TEXT_MUTED = (154, 164, 192)
ACCENT_SOFT = (186, 156, 240)
WARN_AMBER = (232, 168, 85)
OK_SAGE = (138, 204, 152)

EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0001F1E6-\U0001F1FF"
    "\U0000FE0F"
    "]+",
    flags=re.UNICODE,
)


def run_cmd(
    cmd: list[str], capture_bytes: bool = False, timeout: int = 300
) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        text=not capture_bytes,
        encoding=None if capture_bytes else "utf-8",
        errors=None if capture_bytes else "replace",
        timeout=timeout,
    )


def parse_fraction(frac: str | None) -> float:
    if not frac or frac in ("0/0", "N/A"):
        return 0.0
    if "/" in frac:
        num, den = frac.split("/", 1)
        try:
            d = float(den)
            return float(num) / d if d != 0 else 0.0
        except ValueError:
            return 0.0
    try:
        return float(frac)
    except ValueError:
        return 0.0


def format_tc(sec: float) -> str:
    sec = max(0.0, sec)
    mins = int(sec // 60)
    rem = sec - mins * 60
    return f"{mins:02d}:{rem:04.1f}"


def format_srt_time(sec: float) -> str:
    ms_total = max(0, int(round(sec * 1000)))
    hours = ms_total // 3_600_000
    rem = ms_total % 3_600_000
    mins = rem // 60_000
    rem %= 60_000
    secs = rem // 1000
    ms = rem % 1000
    return f"{hours:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def parse_srt_time(tc: str) -> float:
    m = re.match(r"^(\d{2}):(\d{2}):(\d{2}),(\d{3})$", tc.strip())
    if not m:
        raise ValueError(f"Invalid SRT timecode: {tc}")
    h, mn, s, ms = map(int, m.groups())
    return h * 3600 + mn * 60 + s + ms / 1000.0


def cjk_equiv_len(text: str) -> float:
    total = 0.0
    for ch in text:
        if unicodedata.east_asian_width(ch) in ("W", "F"):
            total += 1.0
        else:
            total += 0.5
    return total


def strip_emojis(text: str) -> str:
    return EMOJI_RE.sub("", text)


def collect_media_files(targets: list[str], kinds: set[str]) -> list[Path]:
    files: list[Path] = []
    for t in targets:
        p = Path(t).resolve()
        if not p.exists():
            raise FileNotFoundError(f"Path not found: {p}")
        if p.is_file():
            if p.suffix.lower() in kinds:
                files.append(p)
        elif p.is_dir():
            for child in sorted(p.iterdir(), key=lambda x: x.name.lower()):
                if child.is_file() and child.suffix.lower() in kinds:
                    files.append(child)
    return files


def detect_audio_volume(path: Path) -> tuple[float | None, float | None]:
    res = run_cmd(
        [
            "ffmpeg",
            "-hide_banner",
            "-nostats",
            "-i",
            str(path),
            "-vn",
            "-af",
            "volumedetect",
            "-f",
            "null",
            "-",
        ]
    )
    stderr = res.stderr or ""
    mean_m = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", stderr)
    max_m = re.search(r"max_volume:\s*([-\d.]+)\s*dB", stderr)
    mean_db = float(mean_m.group(1)) if mean_m else None
    max_db = float(max_m.group(1)) if max_m else None
    return mean_db, max_db


def probe_file(path: Path, check_volume: bool = True) -> dict[str, Any]:
    path = path.resolve()
    res = run_cmd(
        [
            "ffprobe",
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(path),
        ]
    )
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed on {path}: {res.stderr.strip()}")
    data = json.loads(res.stdout or "{}")
    streams = data.get("streams", [])
    fmt = data.get("format", {})

    # Exclude embedded album cover art (disposition.attached_pic == 1) so MP3/M4A BGM isn't treated as video
    v_stream = next(
        (
            s
            for s in streams
            if s.get("codec_type") == "video" and not (s.get("disposition") or {}).get("attached_pic")
        ),
        None,
    )
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = 0.0
    for candidate in (
        fmt.get("duration"),
        v_stream.get("duration") if v_stream else None,
        a_stream.get("duration") if a_stream else None,
    ):
        if candidate is not None:
            try:
                duration = max(duration, float(candidate))
            except (TypeError, ValueError):
                pass

    info: dict[str, Any] = {
        "path": str(path),
        "name": path.name,
        "size_bytes": path.stat().st_size,
        "duration_sec": round(duration, 4),
        "has_video": v_stream is not None,
        "has_audio": a_stream is not None,
    }

    if v_stream:
        r_fps = parse_fraction(v_stream.get("r_frame_rate"))
        avg_fps = parse_fraction(v_stream.get("avg_frame_rate"))
        fps = avg_fps if avg_fps > 0 else r_fps
        nb_frames_raw = v_stream.get("nb_frames")
        nb_frames = int(nb_frames_raw) if nb_frames_raw and str(nb_frames_raw).isdigit() else int(round(duration * fps))
        is_vfr = False
        if r_fps > 0 and avg_fps > 0 and nb_frames > 3:
            diff_ratio = abs(r_fps - avg_fps) / max(r_fps, avg_fps)
            if diff_ratio > 0.015:
                is_vfr = True
        info.update(
            {
                "width": int(v_stream.get("width", 0)),
                "height": int(v_stream.get("height", 0)),
                "video_codec": v_stream.get("codec_name", ""),
                "pix_fmt": v_stream.get("pix_fmt", ""),
                "video_duration_sec": round(float(v_stream.get("duration") or duration), 4),
                "r_fps": round(r_fps, 4),
                "avg_fps": round(avg_fps, 4),
                "fps": round(fps, 4),
                "nb_frames": nb_frames,
                "is_vfr": is_vfr,
            }
        )

    if a_stream:
        sr = int(a_stream.get("sample_rate") or 0)
        ch = int(a_stream.get("channels") or 0)
        info.update(
            {
                "audio_codec": a_stream.get("codec_name", ""),
                "audio_duration_sec": round(float(a_stream.get("duration") or duration), 4),
                "sample_rate": sr,
                "channels": ch,
            }
        )
        if check_volume:
            mean_db, max_db = detect_audio_volume(path)
            info["mean_volume_db"] = mean_db
            info["max_volume_db"] = max_db
            info["is_silent"] = max_db is not None and max_db < -65.0
    else:
        info["is_silent"] = True

    return info


# ---------------------------------------------------------------------------
# Fonts & Visual QA Filmstrip
# ---------------------------------------------------------------------------

def load_font(size: int, bold: bool = False) -> Any:
    candidates = [
        # Windows
        r"C:\Windows\Fonts\msyhbd.ttc" if bold else r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\consola.ttf",
        # macOS
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc" if bold else "/System/Library/Fonts/STHeiti Light.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
        # Linux
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc" if bold else "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size=size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def auto_frames_for_clips(clips: list[dict[str, Any]], requested: int) -> int:
    if requested > 0:
        return max(2, min(16, requested))
    max_dur = max((float(c.get("duration_sec") or 0.0) for c in clips), default=5.0)
    if max_dur <= 6.5:
        return 5
    if max_dur <= 10.5:
        return 8
    return 10


def extract_frame_image(video_path: Path, timestamp: float) -> Any:
    for cmd in (
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            f"{timestamp:.3f}",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-",
        ],
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(video_path),
            "-ss",
            f"{timestamp:.3f}",
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-",
        ],
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-sseof",
            "-0.08",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-f",
            "image2pipe",
            "-vcodec",
            "png",
            "-",
        ],
    ):
        res = run_cmd(cmd, capture_bytes=True)
        if res.returncode == 0 and res.stdout:
            try:
                img = Image.open(io.BytesIO(res.stdout)).convert("RGB")
                return img
            except Exception:
                continue
    return None


def wrap_text(draw: Any, text: str, font: Any, max_width: int) -> list[str]:
    lines: list[str] = []
    cur = ""
    for ch in text:
        test = cur + ch
        bbox = draw.textbbox((0, 0), test, font=font)
        if bbox[2] - bbox[0] > max_width and cur:
            lines.append(cur)
            cur = ch
        else:
            cur = test
    if cur:
        lines.append(cur)
    return lines[:3]


def build_qa_sheet(
    clips: list[dict[str, Any]],
    out_path: Path,
    num_frames: int = 5,
    thumb_w: int = 320,
    sheet_label: str = "",
) -> Path:
    if Image is None:
        raise RuntimeError("Pillow (PIL) is required for qa-strip.")

    pad = 20
    header_h = 54
    info_w = 260
    frame_gap = 10
    row_gap = 14

    # Portrait-native & landscape-native slot sizing (avoids pillarbox squashing on 9:16 shorts)
    ratios = []
    for c in clips:
        w, h = c.get("width", 16), c.get("height", 9)
        if w > 0 and h > 0:
            ratios.append(h / w)
    avg_hw = sum(ratios) / len(ratios) if ratios else (9 / 16)
    if avg_hw > 1.05:
        thumb_h = max(360, min(460, int(round(thumb_w * avg_hw))))
        slot_w = max(180, min(320, int(round(thumb_h / avg_hw))))
    else:
        slot_w = thumb_w
        thumb_h = max(160, min(320, int(round(slot_w * avg_hw))))
    row_h = max(thumb_h + 24, 196)

    canvas_w = pad * 2 + info_w + 16 + num_frames * slot_w + (num_frames - 1) * frame_gap
    canvas_h = pad + header_h + len(clips) * row_h + max(0, len(clips) - 1) * row_gap + pad

    canvas = Image.new("RGB", (canvas_w, canvas_h), BG_CANVAS)
    draw = ImageDraw.Draw(canvas)

    font_title = load_font(20, bold=True)
    font_sub = load_font(13, bold=False)
    font_name = load_font(15, bold=True)
    font_meta = load_font(12, bold=False)
    font_pill = load_font(11, bold=True)

    pcts = [0.0, 0.25, 0.50, 0.75, 0.99] if num_frames == 5 else [
        (i / max(1, num_frames - 1)) * 0.99 for i in range(num_frames)
    ]
    pct_summary = " / ".join(f"{int(round(p * 100))}%" for p in pcts)

    clip_word = "CLIP" if len(clips) == 1 else "CLIPS"
    title_txt = f"DIFFUSION VIDEO QA FILMSTRIP  ·  {len(clips)} {clip_word}"
    if sheet_label:
        title_txt += f"  ({sheet_label})"
    draw.text((pad, pad + 4), title_txt, fill=TEXT_PRIMARY, font=font_title)
    ts_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    draw.text(
        (pad, pad + 31),
        f"{num_frames}-Keyframes Audit ({pct_summary})   ·   Generated {ts_str}",
        fill=TEXT_MUTED,
        font=font_sub,
    )
    draw.line([(pad, pad + header_h - 4), (canvas_w - pad, pad + header_h - 4)], fill=BORDER_SUBTLE, width=1)

    for idx, clip in enumerate(clips):
        row_y = pad + header_h + idx * (row_h + row_gap)
        draw.rounded_rectangle(
            [pad, row_y, canvas_w - pad, row_y + row_h],
            radius=8,
            fill=BG_ROW,
            outline=BORDER_SUBTLE,
            width=1,
        )

        ix = pad + 14
        iy = row_y + 12
        badge_txt = f"#{idx + 1:02d}"
        draw.rounded_rectangle([ix, iy, ix + 40, iy + 22], radius=4, fill=ACCENT_SOFT)
        draw.text((ix + 7, iy + 3), badge_txt, fill=BG_CANVAS, font=font_pill)

        name_lines = wrap_text(draw, clip["name"], font_name, info_w - 28)
        ny = iy + 28
        for ln in name_lines:
            draw.text((ix, ny), ln, fill=TEXT_PRIMARY, font=font_name)
            ny += 20

        dur = clip.get("duration_sec", 0.0)
        res_txt = f"{clip.get('width', 0)}x{clip.get('height', 0)}  ·  {clip.get('fps', 0):.2f} fps"
        draw.text((ix, ny + 4), res_txt, fill=TEXT_MUTED, font=font_meta)
        draw.text(
            (ix, ny + 22),
            f"Dur: {dur:.2f}s  ·  {clip.get('video_codec', '')}/{clip.get('pix_fmt', '')}",
            fill=TEXT_MUTED,
            font=font_meta,
        )

        if clip.get("has_audio"):
            mdb = clip.get("mean_volume_db")
            sr = clip.get("sample_rate", 0)
            if clip.get("is_silent"):
                a_txt = f"AUDIO SILENT ({sr}Hz)"
                a_col = WARN_AMBER
            else:
                db_s = f"{mdb:.1f}dB" if mdb is not None else "OK"
                a_txt = f"AUDIO {db_s} · {sr}Hz"
                a_col = OK_SAGE if sr == 48000 else WARN_AMBER
        else:
            a_txt = "NO AUDIO TRACK"
            a_col = WARN_AMBER
        draw.text((ix, ny + 40), a_txt, fill=a_col, font=font_meta)

        flags: list[str] = []
        if clip.get("is_vfr"):
            flags.append("VFR")
        if clip.get("pix_fmt") and clip.get("pix_fmt") != "yuv420p":
            flags.append(clip["pix_fmt"])
        if flags:
            draw.text((ix, ny + 58), "WARN: " + ", ".join(flags), fill=WARN_AMBER, font=font_pill)

        fx_start = pad + info_w + 16
        fy = row_y + (row_h - thumb_h) // 2
        video_path = Path(clip["path"])

        v_dur = float(clip.get("video_duration_sec") or dur or 0.0)
        safe_tail = max(0.08, 1.5 / max(1.0, float(clip.get("fps") or 24.0)))
        for f_idx, pct in enumerate(pcts):
            fx = fx_start + f_idx * (slot_w + frame_gap)
            t_sec = min(max(0.0, v_dur * pct), max(0.0, v_dur - safe_tail))
            draw.rectangle([fx, fy, fx + slot_w, fy + thumb_h], fill=BG_FRAME, outline=BORDER_SUBTLE, width=1)

            frame_img = extract_frame_image(video_path, t_sec)
            if frame_img is not None:
                fw, fh = frame_img.size
                scale = min((slot_w - 2) / max(1, fw), (thumb_h - 2) / max(1, fh))
                nw = max(1, int(round(fw * scale)))
                nh = max(1, int(round(fh * scale)))
                resized = frame_img.resize((nw, nh), Image.Resampling.LANCZOS)
                ox = fx + (slot_w - nw) // 2
                oy = fy + (thumb_h - nh) // 2
                canvas.paste(resized, (ox, oy))
            else:
                draw.text((fx + 12, fy + thumb_h // 2 - 8), "FRAME ERR", fill=WARN_AMBER, font=font_pill)

            pill_txt = f"{int(round(pct * 100))}%  {format_tc(t_sec)}"
            pb = draw.textbbox((0, 0), pill_txt, font=font_pill)
            pw = pb[2] - pb[0] + 10
            ph = pb[3] - pb[1] + 6
            px = fx + 6
            py = fy + thumb_h - ph - 6
            draw.rounded_rectangle([px, py, px + pw, py + ph], radius=4, fill=(22, 25, 36))
            draw.text((px + 5, py + 2), pill_txt, fill=TEXT_PRIMARY, font=font_pill)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="PNG", optimize=True)
    return out_path


# ---------------------------------------------------------------------------
# Subcommand: probe
# ---------------------------------------------------------------------------

def cmd_probe(args: argparse.Namespace) -> int:
    files = collect_media_files(args.inputs, VIDEO_EXTS | AUDIO_EXTS)
    results = [probe_file(f, check_volume=not args.no_volume) for f in files]
    payload = {"ok": True, "count": len(results), "files": results}
    if args.out:
        out_p = Path(args.out).resolve()
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------------------
# Subcommand: qa-strip
# ---------------------------------------------------------------------------

def cmd_qa_strip(args: argparse.Namespace) -> int:
    files = collect_media_files(args.inputs, VIDEO_EXTS)
    if not files:
        print(json.dumps({"ok": False, "error": "No video files found."}, ensure_ascii=False))
        return 1
    clips = [probe_file(f, check_volume=True) for f in files]
    out_base = Path(args.out).resolve()
    max_per = max(1, args.max_per_sheet)

    sheets: list[str] = []
    resolved_frames: list[int] = []
    if len(clips) <= max_per:
        nf = auto_frames_for_clips(clips, args.frames)
        tw = args.thumb_width if args.thumb_width > 0 else (220 if nf >= 10 else (260 if nf >= 8 else 320))
        p = build_qa_sheet(clips, out_base, num_frames=nf, thumb_w=tw)
        sheets.append(str(p))
        resolved_frames.append(nf)
    else:
        total_pages = math.ceil(len(clips) / max_per)
        for page in range(total_pages):
            chunk = clips[page * max_per : (page + 1) * max_per]
            nf = auto_frames_for_clips(chunk, args.frames)
            tw = args.thumb_width if args.thumb_width > 0 else (220 if nf >= 10 else (260 if nf >= 8 else 320))
            page_path = out_base.with_name(f"{out_base.stem}_p{page + 1:02d}{out_base.suffix}")
            p = build_qa_sheet(
                chunk,
                page_path,
                num_frames=nf,
                thumb_w=tw,
                sheet_label=f"Page {page + 1}/{total_pages}",
            )
            sheets.append(str(p))
            resolved_frames.append(nf)

    print(
        json.dumps(
            {
                "ok": True,
                "clip_count": len(clips),
                "frames_per_clip": resolved_frames[0] if len(set(resolved_frames)) == 1 else resolved_frames,
                "sheets": sheets,
                "clips": [
                    {
                        "name": c["name"],
                        "res": f"{c.get('width', 0)}x{c.get('height', 0)}",
                        "fps": c.get("fps", 0),
                        "duration_sec": c["duration_sec"],
                        "is_vfr": c.get("is_vfr", False),
                        "has_audio": c["has_audio"],
                        "is_silent": c.get("is_silent", True),
                    }
                    for c in clips
                ],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


# ---------------------------------------------------------------------------
# Subcommand: prep
# ---------------------------------------------------------------------------

def unique_dest(out_dir: Path, base_stem: str, suffix: str, used: set[str]) -> Path:
    candidate = f"{base_stem}{suffix}"
    n = 2
    while candidate.lower() in used:
        candidate = f"{base_stem}_{n}{suffix}"
        n += 1
    used.add(candidate.lower())
    return out_dir / candidate


def cmd_prep(args: argparse.Namespace) -> int:
    files = collect_media_files(args.inputs, VIDEO_EXTS | AUDIO_EXTS)
    if not files:
        print(json.dumps({"ok": False, "error": "No media files found."}, ensure_ascii=False))
        return 1

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    target_fps = float(args.fps)
    target_sr = int(args.audio_rate)
    gop = max(12, int(round(target_fps)))

    used_names: set[str] = set()
    outputs: list[dict[str, Any]] = []
    for f in files:
        info = probe_file(f, check_volume=False)
        if info["has_video"]:
            dst = unique_dest(out_dir, f"{f.stem}_cfr", ".mp4", used_names)
            cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(f),
                "-map",
                "0:v:0",
            ]
            already_target_cfr = (
                not info.get("is_vfr")
                and abs(float(info.get("fps") or 0.0) - target_fps) < 0.05
            )
            if getattr(args, "smooth_fps", False) and not already_target_cfr:
                cmd += ["-vf", f"minterpolate=fps={target_fps:g}:mi_mode=blend"]
            cmd += [
                "-fps_mode",
                "cfr",
                "-r",
                f"{target_fps:g}",
                "-c:v",
                "libx264",
                "-profile:v",
                "high",
                "-pix_fmt",
                "yuv420p",
                "-g",
                str(gop),
                "-crf",
                "17",
                "-preset",
                "medium",
                "-movflags",
                "+faststart",
            ]
            if info["has_audio"]:
                cmd += ["-map", "0:a:0", "-c:a", "aac", "-ar", str(target_sr), "-ac", "2", "-b:a", "320k"]
            else:
                cmd += ["-an"]
            cmd.append(str(dst))
            res = run_cmd(cmd)
            if res.returncode != 0:
                raise RuntimeError(f"prep failed for {f}: {res.stderr.strip()}")

            entry: dict[str, Any] = {"source": str(f), "prepared": str(dst), "kind": "video"}
            src_fps = float(info.get("fps") or 0.0)
            if src_fps > 0 and target_fps > src_fps + 0.5:
                entry["warning"] = (
                    f"Upsampling {src_fps:.2f}fps -> {target_fps:g}fps without optical-flow interpolation "
                    f"causes frame-duplication judder (or ghosting with --smooth-fps); prefer native {src_fps:.2f}fps."
                )

            if args.proxy_4k and max(info.get("width", 0), info.get("height", 0)) >= 3000:
                proxy_dir = out_dir / "proxies"
                proxy_dir.mkdir(parents=True, exist_ok=True)
                proxy_dst = proxy_dir / f"{dst.stem}_proxy720p.mp4"
                is_portrait = info.get("height", 0) > info.get("width", 0)
                scale_expr = "720:-2" if is_portrait else "1280:-2"
                pcmd = [
                    "ffmpeg",
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-i",
                    str(dst),
                    "-vf",
                    f"scale={scale_expr}",
                    "-c:v",
                    "libx264",
                    "-pix_fmt",
                    "yuv420p",
                    "-crf",
                    "21",
                    "-preset",
                    "fast",
                    "-c:a",
                    "copy",
                    "-movflags",
                    "+faststart",
                    str(proxy_dst),
                ]
                pres = run_cmd(pcmd)
                if pres.returncode == 0:
                    entry["proxy"] = str(proxy_dst)
            outputs.append(entry)
        else:
            dst = unique_dest(out_dir, f"{f.stem}_48k", ".wav", used_names)
            cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(f),
                "-vn",
            ]
            if args.loudnorm:
                cmd += ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11"]
            cmd += ["-ar", str(target_sr), "-ac", "2", "-c:a", "pcm_s16le", str(dst)]
            res = run_cmd(cmd)
            if res.returncode != 0:
                raise RuntimeError(f"audio prep failed for {f}: {res.stderr.strip()}")
            outputs.append({"source": str(f), "prepared": str(dst), "kind": "audio"})

    print(json.dumps({"ok": True, "out_dir": str(out_dir), "items": outputs}, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------------------
# Edit Plan Resolution (Shared by roughcut & export-pr-xml)
# ---------------------------------------------------------------------------

def resolve_plan_path(raw: str, base_dir: Path) -> Path:
    p = Path(raw)
    if p.is_absolute():
        return p.resolve()
    return (base_dir / p).resolve()


def load_edit_plan(plan_path: Path) -> tuple[dict[str, Any], Path]:
    plan_path = plan_path.resolve()
    data = json.loads(plan_path.read_text(encoding="utf-8-sig"))
    base_dir = plan_path.parent

    clips = data.get("clips") or []
    if not clips:
        raise ValueError("edit_plan.json must contain a non-empty 'clips' array.")

    first_probe = probe_file(resolve_plan_path(clips[0]["path"], base_dir), check_volume=False)
    data.setdefault("name", plan_path.stem)
    data.setdefault("width", first_probe.get("width") or 1920)
    data.setdefault("height", first_probe.get("height") or 1080)
    data.setdefault("fps", round(first_probe.get("fps") or 24.0, 3))
    data.setdefault("sample_rate", 48000)
    return data, base_dir


# ---------------------------------------------------------------------------
# Subcommand: roughcut
# ---------------------------------------------------------------------------

def build_atempo_chain(speed: float) -> str:
    """Build chained ffmpeg atempo filter(s) supporting 0.25x..4.0x smoothly."""
    s = max(0.25, min(4.0, float(speed)))
    factors: list[float] = []
    while s > 2.0:
        factors.append(2.0)
        s /= 2.0
    while s < 0.5:
        factors.append(0.5)
        s /= 0.5
    factors.append(s)
    return ",".join(f"atempo={f:.5f}" for f in factors)


def cmd_roughcut(args: argparse.Namespace) -> int:
    plan, base_dir = load_edit_plan(Path(args.plan))
    width = int(plan["width"])
    height = int(plan["height"])
    fps = float(plan["fps"])
    sr = int(plan["sample_rate"])
    out_path = Path(args.out).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="videokit_rc_") as tmp_s:
        tmp_dir = Path(tmp_s)
        seg_paths: list[Path] = []
        total_dur = 0.0

        vf_norm = (
            f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=#111318,"
            f"fps={fps:g},format=yuv420p"
        )

        seg_durs: list[float] = []
        # Build drift-free temp segments (.mov with H.264 + uncompressed PCM stereo audio)
        for idx, clip in enumerate(plan["clips"]):
            src = resolve_plan_path(clip["path"], base_dir)
            if not src.exists():
                raise FileNotFoundError(f"Clip not found: {src}")
            info = probe_file(src, check_volume=False)
            trim_in = max(0.0, float(clip.get("trim_in", 0.0)))
            trim_out = float(clip.get("trim_out", info["duration_sec"]))
            trim_out = min(trim_out, info["duration_sec"])
            raw_seg_dur = max(0.04, trim_out - trim_in)
            speed = max(0.25, min(4.0, float(clip.get("speed", 1.0))))
            seg_dur_out = max(0.04, raw_seg_dur / speed)
            seg_durs.append(seg_dur_out)
            total_dur += seg_dur_out

            vf_seg = vf_norm
            if abs(speed - 1.0) > 0.005:
                vf_seg = (
                    f"setpts=(PTS-STARTPTS)/{speed:.5f},"
                    f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
                    f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=#111318,"
                    f"fps={fps:g},format=yuv420p"
                )

            seg_file = tmp_dir / f"seg_{idx:03d}.mov"
            use_orig_audio = info["has_audio"] and not bool(clip.get("mute_original_audio", False))
            gain_db = float(clip.get("audio_gain_db", 0.0))

            if use_orig_audio:
                tempo_part = f",{build_atempo_chain(speed)}" if abs(speed - 1.0) > 0.005 else ""
                af = f"volume={gain_db:g}dB{tempo_part},aformat=sample_rates={sr}:channel_layouts=stereo,apad"
                cmd = [
                    "ffmpeg",
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    f"{trim_in:.4f}",
                    "-t",
                    f"{raw_seg_dur:.4f}",
                    "-i",
                    str(src),
                    "-t",
                    f"{seg_dur_out:.4f}",
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0",
                    "-vf",
                    vf_seg,
                    "-af",
                    af,
                    "-fps_mode",
                    "cfr",
                    "-c:v",
                    "libx264",
                    "-bf",
                    "0",
                    "-pix_fmt",
                    "yuv420p",
                    "-crf",
                    "16",
                    "-preset",
                    "fast",
                    "-c:a",
                    "pcm_s16le",
                    "-ar",
                    str(sr),
                    "-ac",
                    "2",
                    str(seg_file),
                ]
            else:
                cmd = [
                    "ffmpeg",
                    "-y",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-ss",
                    f"{trim_in:.4f}",
                    "-t",
                    f"{raw_seg_dur:.4f}",
                    "-i",
                    str(src),
                    "-f",
                    "lavfi",
                    "-i",
                    f"anullsrc=r={sr}:cl=stereo",
                    "-t",
                    f"{seg_dur_out:.4f}",
                    "-map",
                    "0:v:0",
                    "-map",
                    "1:a:0",
                    "-vf",
                    vf_seg,
                    "-fps_mode",
                    "cfr",
                    "-c:v",
                    "libx264",
                    "-bf",
                    "0",
                    "-pix_fmt",
                    "yuv420p",
                    "-crf",
                    "16",
                    "-preset",
                    "fast",
                    "-c:a",
                    "pcm_s16le",
                    "-ar",
                    str(sr),
                    "-ac",
                    "2",
                    str(seg_file),
                ]
            res = run_cmd(cmd)
            if res.returncode != 0:
                raise RuntimeError(f"roughcut segment {idx} failed: {res.stderr.strip()}")
            seg_paths.append(seg_file)

        # Frame- & sample-accurate concat (or smooth xfade/acrossfade when crossfade_sec > 0)
        base_concat = tmp_dir / "base_concat.mov"
        xfade_sec = max(0.0, min(1.0, float(plan.get("crossfade_sec", 0.0))))
        if len(seg_paths) == 1:
            base_concat = seg_paths[0]
        else:
            c_inputs: list[str] = []
            for sp in seg_paths:
                c_inputs += ["-i", str(sp)]
            min_seg = min(seg_durs)
            eff_xfade = min(xfade_sec, max(0.0, min_seg * 0.4))
            if eff_xfade >= 0.04:
                xf_parts: list[str] = []
                # Normalize PTS and timebase for xfade reliability
                for s_idx in range(len(seg_paths)):
                    xf_parts.append(f"[{s_idx}:v:0]settb=AVTB,fps={fps:g},format=yuv420p[xv{s_idx}]")
                    xf_parts.append(f"[{s_idx}:a:0]aformat=sample_rates={sr}:channel_layouts=stereo[xa{s_idx}]")
                v_prev = "[xv0]"
                a_prev = "[xa0]"
                cum_dur = seg_durs[0]
                for s_idx in range(1, len(seg_paths)):
                    offset = max(0.0, cum_dur - eff_xfade)
                    v_next = "[cv]" if s_idx == len(seg_paths) - 1 else f"[xvm{s_idx}]"
                    a_next = "[ca]" if s_idx == len(seg_paths) - 1 else f"[xam{s_idx}]"
                    xf_parts.append(
                        f"{v_prev}[xv{s_idx}]xfade=transition=fade:duration={eff_xfade:.4f}:offset={offset:.4f}{v_next}"
                    )
                    xf_parts.append(
                        f"{a_prev}[xa{s_idx}]acrossfade=d={eff_xfade:.4f}:c1=tri:c2=tri{a_next}"
                    )
                    v_prev = v_next
                    a_prev = a_next
                    cum_dur = offset + seg_durs[s_idx]
                total_dur = cum_dur
                c_fc = ";".join(xf_parts)
            else:
                c_streams = [f"[{s_idx}:v:0][{s_idx}:a:0]" for s_idx in range(len(seg_paths))]
                c_fc = f"{''.join(c_streams)}concat=n={len(seg_paths)}:v=1:a=1[cv][ca]"
            cres = run_cmd(
                ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
                + c_inputs
                + [
                    "-filter_complex",
                    c_fc,
                    "-map",
                    "[cv]",
                    "-map",
                    "[ca]",
                    "-fps_mode",
                    "cfr",
                    "-r",
                    f"{fps:g}",
                    "-c:v",
                    "libx264",
                    "-bf",
                    "0",
                    "-pix_fmt",
                    "yuv420p",
                    "-crf",
                    "16",
                    "-preset",
                    "fast",
                    "-c:a",
                    "pcm_s16le",
                    "-ar",
                    str(sr),
                    "-ac",
                    "2",
                    str(base_concat),
                ]
            )
            if cres.returncode != 0:
                raise RuntimeError(f"roughcut concat failed: {cres.stderr.strip()}")

        overlays = plan.get("overlay_clips") or []
        voiceovers = plan.get("voiceover") or []
        bgm = plan.get("bgm")

        # Separate video compositing and audio mixing to avoid FFmpeg dual-stream filtergraph deadlocks
        video_src = base_concat
        if overlays:
            ov_inputs = ["-i", str(base_concat)]
            ov_fc: list[str] = ["[0:v]setpts=PTS-STARTPTS[v0]"]
            v_cur = "[v0]"
            ov_in_idx = 1

            for ov_idx, ov in enumerate(overlays):
                ov_path = resolve_plan_path(ov["path"], base_dir)
                if not ov_path.exists():
                    raise FileNotFoundError(f"Overlay clip not found: {ov_path}")
                ov_info = probe_file(ov_path, check_volume=False)
                ov_in = max(0.0, float(ov.get("trim_in", 0.0)))
                ov_out = min(float(ov.get("trim_out", ov_info["duration_sec"])), ov_info["duration_sec"])
                ov_dur = ov_out - ov_in
                if ov_dur <= 0.04:
                    continue
                ov_start = max(0.0, float(ov.get("start_at", 0.0)))
                ov_end = ov_start + ov_dur

                ov_seg = tmp_dir / f"ov_{ov_idx:03d}.mov"
                ores = run_cmd(
                    [
                        "ffmpeg",
                        "-y",
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-ss",
                        f"{ov_in:.4f}",
                        "-i",
                        str(ov_path),
                        "-t",
                        f"{ov_dur:.4f}",
                        "-map",
                        "0:v:0",
                        "-an",
                        "-vf",
                        vf_norm,
                        "-fps_mode",
                        "cfr",
                        "-c:v",
                        "libx264",
                        "-bf",
                        "0",
                        "-pix_fmt",
                        "yuv420p",
                        "-crf",
                        "16",
                        "-preset",
                        "fast",
                        str(ov_seg),
                    ]
                )
                if ores.returncode != 0:
                    raise RuntimeError(f"roughcut overlay {ov_idx} failed: {ores.stderr.strip()}")

                ov_inputs += ["-i", str(ov_seg)]
                ov_lbl = f"[ov{ov_in_idx}]"
                next_v = f"[v{ov_in_idx}]"
                ov_fc.append(f"[{ov_in_idx}:v]setpts=PTS-STARTPTS+{ov_start:.4f}/TB{ov_lbl}")
                ov_fc.append(
                    f"{v_cur}{ov_lbl}overlay=eof_action=pass:shortest=0:enable='between(t,{ov_start:.4f},{ov_end:.4f})'{next_v}"
                )
                v_cur = next_v
                ov_in_idx += 1

            if ov_in_idx > 1:
                video_comp = tmp_dir / "video_comp.mov"
                vres = run_cmd(
                    ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
                    + ov_inputs
                    + [
                        "-filter_complex",
                        ";".join(ov_fc),
                        "-map",
                        v_cur,
                        "-an",
                        "-t",
                        f"{total_dur:.4f}",
                        "-fps_mode",
                        "cfr",
                        "-r",
                        f"{fps:g}",
                        "-c:v",
                        "libx264",
                        "-pix_fmt",
                        "yuv420p",
                        "-crf",
                        "18",
                        "-preset",
                        "fast",
                        str(video_comp),
                    ]
                )
                if vres.returncode != 0:
                    raise RuntimeError(f"roughcut video overlay failed: {vres.stderr.strip()}")
                video_src = video_comp

        # Audio-only mix pass (base clip audio + optional VO + optional ducked BGM)
        audio_src = base_concat
        if voiceovers or (bgm and bgm.get("path")):
            a_inputs = ["-i", str(base_concat)]
            a_fc: list[str] = [f"[0:a]aformat=sample_rates={sr}:channel_layouts=stereo[a0]"]
            mix_labels = ["[a0]"]
            a_idx = 1

            for vo in voiceovers:
                vo_path = resolve_plan_path(vo["path"], base_dir)
                if not vo_path.exists():
                    raise FileNotFoundError(f"Voiceover not found: {vo_path}")
                a_inputs += ["-i", str(vo_path)]
                v_in = max(0.0, float(vo.get("trim_in", 0.0)))
                v_out = vo.get("trim_out")
                start_ms = max(0, int(round(float(vo.get("start_at", 0.0)) * 1000)))
                gdb = float(vo.get("gain_db", 0.0))
                trim_f = f"atrim=start={v_in:.4f}" + (f":end={float(v_out):.4f}" if v_out is not None else "")
                lbl = f"[vo{a_idx}]"
                a_fc.append(
                    f"[{a_idx}:a]{trim_f},asetpts=PTS-STARTPTS,volume={gdb:g}dB,"
                    f"aformat=sample_rates={sr}:channel_layouts=stereo,"
                    f"adelay={start_ms}|{start_ms}{lbl}"
                )
                mix_labels.append(lbl)
                a_idx += 1

            if bgm and bgm.get("path"):
                bgm_path = resolve_plan_path(bgm["path"], base_dir)
                if not bgm_path.exists():
                    raise FileNotFoundError(f"BGM not found: {bgm_path}")
                bgm_info = probe_file(bgm_path, check_volume=False)
                bgm_effective_dur = min(total_dur, max(0.1, bgm_info["duration_sec"]))
                a_inputs += ["-i", str(bgm_path)]
                base_db = float(bgm.get("gain_db", -14.0))
                duck_db = float(bgm.get("duck_db", -22.0))
                duck_ranges = bgm.get("duck_ranges") or []
                vol_expr = f"{10 ** (base_db / 20.0):.5f}"
                duck_lin = f"{10 ** (duck_db / 20.0):.5f}"
                if duck_ranges:
                    conds = "+".join(
                        f"between(t,{float(r['start']):.3f},{float(r['end']):.3f})"
                        for r in duck_ranges
                    )
                    vol_filter = f"volume='if(gt({conds},0),{duck_lin},{vol_expr})':eval=frame"
                else:
                    vol_filter = f"volume={base_db:g}dB"
                fade_d = min(1.2, bgm_effective_dur * 0.5)
                fade_start = max(0.0, bgm_effective_dur - fade_d)
                a_fc.append(
                    f"[{a_idx}:a]atrim=start=0:end={bgm_effective_dur:.4f},asetpts=PTS-STARTPTS,"
                    f"aformat=sample_rates={sr}:channel_layouts=stereo,"
                    f"{vol_filter},afade=t=out:st={fade_start:.3f}:d={fade_d:.3f}[bgm]"
                )
                mix_labels.append("[bgm]")

            a_fc.append(
                f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:dropout_transition=2:normalize=0[aout]"
            )
            audio_mix = tmp_dir / "audio_mix.wav"
            ares = run_cmd(
                ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
                + a_inputs
                + [
                    "-filter_complex",
                    ";".join(a_fc),
                    "-map",
                    "[aout]",
                    "-vn",
                    "-t",
                    f"{total_dur:.4f}",
                    "-c:a",
                    "pcm_s16le",
                    "-ar",
                    str(sr),
                    "-ac",
                    "2",
                    str(audio_mix),
                ]
            )
            if ares.returncode != 0:
                raise RuntimeError(f"roughcut audio mix failed: {ares.stderr.strip()}")
            audio_src = audio_mix

        # Final clean mux into faststart MP4
        if video_src == audio_src:
            mux_cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(video_src),
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-ar",
                str(sr),
                "-ac",
                "2",
                "-b:a",
                "256k",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
        else:
            mux_cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                str(video_src),
                "-i",
                str(audio_src),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "copy",
                "-c:a",
                "aac",
                "-ar",
                str(sr),
                "-ac",
                "2",
                "-b:a",
                "256k",
                "-movflags",
                "+faststart",
                str(out_path),
            ]
        fres = run_cmd(mux_cmd)
        if fres.returncode != 0:
            raise RuntimeError(f"roughcut finalize failed: {fres.stderr.strip()}")

    final_info = probe_file(out_path, check_volume=True)
    print(json.dumps({"ok": True, "roughcut": str(out_path), "probe": final_info}, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------------------
# Subcommand: export-pr-xml (+ .srt)
# ---------------------------------------------------------------------------

def windows_to_pr_pathurl(path: Path) -> str:
    """Encode local Windows path to Premiere Pro CC 2018 anti-offline FCP7 pathurl."""
    abs_p = str(path.resolve())
    m = re.match(r"^([A-Za-z]):[\\/](.*)$", abs_p)
    if m:
        drive = m.group(1)
        rest = m.group(2).replace("\\", "/")
        encoded_parts = [urllib.parse.quote(part, safe="-._~") for part in rest.split("/") if part]
        return f"file://localhost/{drive}%3a/" + "/".join(encoded_parts)
    posix = abs_p.replace("\\", "/")
    encoded = "/".join(urllib.parse.quote(p, safe="-._~") for p in posix.split("/"))
    return f"file://localhost{encoded}"


def pr_pathurl_to_local(pathurl: str) -> Path:
    prefix = "file://localhost/"
    if not pathurl.startswith(prefix):
        raise ValueError(f"Unsupported pathurl prefix: {pathurl}")
    body = pathurl[len(prefix) :]
    decoded = urllib.parse.unquote(body)
    if re.match(r"^[A-Za-z]:/", decoded):
        return Path(decoded)
    return Path("/" + decoded)


def rate_params(fps: float) -> tuple[int, str]:
    """Only flag NTSC for true fractional rates (23.976 / 29.97 / 59.94), never integer 24/30/60."""
    if abs(fps - (24000 / 1001)) < 0.008:
        return 24, "TRUE"
    if abs(fps - (30000 / 1001)) < 0.008:
        return 30, "TRUE"
    if abs(fps - (60000 / 1001)) < 0.015:
        return 60, "TRUE"
    return max(1, int(round(fps))), "FALSE"


def rate_el_to_fps(rate_el: ET.Element | None, default_fps: float = 24.0) -> float:
    if rate_el is None:
        return default_fps
    try:
        tb = float(rate_el.findtext("timebase") or default_fps)
    except ValueError:
        return default_fps
    ntsc = (rate_el.findtext("ntsc") or "FALSE").strip().upper() == "TRUE"
    return tb * 1000.0 / 1001.0 if ntsc else tb


def sec_to_frames(sec: float, fps: float) -> int:
    return max(0, int(round(sec * fps)))


def add_rate_el(parent: ET.Element, timebase: int, ntsc: str) -> None:
    rate = ET.SubElement(parent, "rate")
    ET.SubElement(rate, "timebase").text = str(timebase)
    ET.SubElement(rate, "ntsc").text = ntsc


def merge_duck_ranges(
    ranges: list[tuple[int, int]],
    clip_start: int,
    clip_end: int,
    ramp: int,
) -> list[tuple[int, int]]:
    clamped: list[tuple[int, int]] = []
    for ds, de in ranges:
        ds_c = max(clip_start, min(clip_end, ds))
        de_c = max(clip_start, min(clip_end, de))
        if de_c > ds_c:
            clamped.append((ds_c, de_c))
    if not clamped:
        return []
    clamped.sort(key=lambda x: x[0])
    merged: list[tuple[int, int]] = [clamped[0]]
    for ds, de in clamped[1:]:
        prev_s, prev_e = merged[-1]
        # Merge adjacent/overlapping ranges closer than 2*ramp so BGM never spikes mid-dialogue
        if ds - prev_e <= 2 * ramp:
            merged[-1] = (prev_s, max(prev_e, de))
        else:
            merged.append((ds, de))
    return merged


def add_audio_levels_filter(
    clipitem: ET.Element,
    base_db: float,
    duck_db: float | None = None,
    duck_ranges_frames: list[tuple[int, int]] | None = None,
    clip_start: int = 0,
    clip_end: int = 0,
) -> None:
    flt = ET.SubElement(clipitem, "filter")
    eff = ET.SubElement(flt, "effect")
    ET.SubElement(eff, "name").text = "Audio Levels"
    ET.SubElement(eff, "effectid").text = "audiolevels"
    ET.SubElement(eff, "effectcategory").text = "audiolevels"
    ET.SubElement(eff, "effecttype").text = "audiolevels"
    ET.SubElement(eff, "mediatype").text = "audio"

    param = ET.SubElement(eff, "parameter", authoringApp="PremierePro")
    ET.SubElement(param, "parameterid").text = "level"
    ET.SubElement(param, "name").text = "Level"
    ET.SubElement(param, "valuemin").text = "0"
    ET.SubElement(param, "valuemax").text = "3.98109"
    base_lin = round(10 ** (base_db / 20.0), 5)
    ET.SubElement(param, "value").text = f"{base_lin:.5f}"

    if duck_db is not None and duck_ranges_frames:
        duck_lin = round(10 ** (duck_db / 20.0), 5)
        ramp = 8
        merged = merge_duck_ranges(duck_ranges_frames, clip_start, clip_end, ramp)
        kfs: list[tuple[int, float]] = [(clip_start, base_lin)]
        for ds_c, de_c in merged:
            pre = max(clip_start, ds_c - ramp)
            post = min(clip_end, de_c + ramp)
            if pre < ds_c:
                kfs.append((pre, base_lin))
            kfs.append((ds_c, duck_lin))
            kfs.append((de_c, duck_lin))
            if post > de_c:
                kfs.append((post, base_lin))
        # Deduplicate monotonic keyframe times while preserving ducked level when colliding at boundary
        seen: dict[int, float] = {}
        for t_f, val in kfs:
            if t_f in seen:
                seen[t_f] = min(seen[t_f], val)
            else:
                seen[t_f] = val
        for t_f in sorted(seen.keys()):
            kf = ET.SubElement(param, "keyframe")
            ET.SubElement(kf, "when").text = str(t_f)
            ET.SubElement(kf, "value").text = f"{seen[t_f]:.5f}"


def write_srt(subtitles: list[dict[str, Any]], srt_out: Path) -> Path:
    srt_out.parent.mkdir(parents=True, exist_ok=True)
    blocks: list[str] = []
    for idx, sub in enumerate(subtitles, start=1):
        start_s = float(sub["start"])
        end_s = float(sub["end"])
        raw_txt = strip_emojis(str(sub.get("text", ""))).strip()
        clean_lines = [re.sub(r"[。，、；,.]+$", "", ln.strip()) for ln in raw_txt.splitlines() if ln.strip()]
        text = "\n".join(clean_lines)
        blocks.append(f"{idx}\n{format_srt_time(start_s)} --> {format_srt_time(end_s)}\n{text}")
    srt_out.write_text("\n\n".join(blocks) + ("\n" if blocks else ""), encoding="utf-8")
    return srt_out


def create_stereo_audio_track(audio_el: ET.Element) -> ET.Element:
    trk = ET.SubElement(
        audio_el,
        "track",
        {
            "TL.SQTrackAudioKeyframeStyle": "0",
            "premiereTrackType": "Stereo",
        },
    )
    ET.SubElement(trk, "enabled").text = "TRUE"
    ET.SubElement(trk, "locked").text = "FALSE"
    ET.SubElement(trk, "outputchannelindex").text = "1"
    return trk


def cmd_export_pr_xml(args: argparse.Namespace) -> int:
    plan, base_dir = load_edit_plan(Path(args.plan))
    width = int(plan["width"])
    height = int(plan["height"])
    fps = float(plan["fps"])
    sr = int(plan["sample_rate"])
    timebase, ntsc = rate_params(fps)

    xmeml = ET.Element("xmeml", version="4")
    seq = ET.SubElement(xmeml, "sequence", id="sequence-1")
    ET.SubElement(seq, "name").text = str(plan["name"])
    seq_dur_el = ET.SubElement(seq, "duration")
    add_rate_el(seq, timebase, ntsc)

    tc = ET.SubElement(seq, "timecode")
    add_rate_el(tc, timebase, ntsc)
    ET.SubElement(tc, "string").text = "00:00:00:00"
    ET.SubElement(tc, "frame").text = "0"
    ET.SubElement(tc, "displayformat").text = "NDF"

    media_el = ET.SubElement(seq, "media")
    video_el = ET.SubElement(media_el, "video")
    v_fmt = ET.SubElement(video_el, "format")
    v_sc = ET.SubElement(v_fmt, "samplecharacteristics")
    add_rate_el(v_sc, timebase, ntsc)
    ET.SubElement(v_sc, "width").text = str(width)
    ET.SubElement(v_sc, "height").text = str(height)
    ET.SubElement(v_sc, "anamorphic").text = "FALSE"
    ET.SubElement(v_sc, "pixelaspectratio").text = "square"
    ET.SubElement(v_sc, "fielddominance").text = "none"

    v1_track = ET.SubElement(video_el, "track")
    v2_track = ET.SubElement(video_el, "track")
    ET.SubElement(video_el, "track")  # V3 reserved for PR native titles/graphics

    audio_el = ET.SubElement(media_el, "audio")
    ET.SubElement(audio_el, "numOutputChannels").text = "2"
    a_fmt = ET.SubElement(audio_el, "format")
    a_sc = ET.SubElement(a_fmt, "samplecharacteristics")
    ET.SubElement(a_sc, "depth").text = "16"
    ET.SubElement(a_sc, "samplerate").text = str(sr)

    # Premiere Pro CC 2018 stereo master output channel group
    outputs_el = ET.SubElement(audio_el, "outputs")
    grp_el = ET.SubElement(outputs_el, "group")
    ET.SubElement(grp_el, "index").text = "1"
    ET.SubElement(grp_el, "numchannels").text = "2"
    ET.SubElement(grp_el, "downmix").text = "0"
    for ch_idx in ("1", "2"):
        ch_el = ET.SubElement(grp_el, "channel")
        ET.SubElement(ch_el, "index").text = ch_idx

    a1_track = create_stereo_audio_track(audio_el)  # Original clip audio (Stereo)
    a2_track = create_stereo_audio_track(audio_el)  # Voiceover / Foley (Stereo)
    a3_track = create_stereo_audio_track(audio_el)  # BGM with ducking keyframes (Stereo)

    defined_files: dict[str, str] = {}
    file_counter = 0
    clipitem_counter = 0

    def attach_file_ref(clipitem: ET.Element, fpath: Path, info: dict[str, Any]) -> None:
        nonlocal file_counter
        key = str(fpath.resolve())
        if key in defined_files:
            ET.SubElement(clipitem, "file", id=defined_files[key])
            return
        file_counter += 1
        fid = f"file-{file_counter}"
        defined_files[key] = fid

        f_el = ET.SubElement(clipitem, "file", id=fid)
        ET.SubElement(f_el, "name").text = fpath.name
        ET.SubElement(f_el, "pathurl").text = windows_to_pr_pathurl(fpath)
        f_fps = float(info.get("fps") or fps)
        f_tb, f_ntsc = rate_params(f_fps)
        add_rate_el(f_el, f_tb, f_ntsc)
        ET.SubElement(f_el, "duration").text = str(max(1, sec_to_frames(info["duration_sec"], f_fps)))

        f_media = ET.SubElement(f_el, "media")
        if info["has_video"]:
            fv = ET.SubElement(f_media, "video")
            fv_sc = ET.SubElement(fv, "samplecharacteristics")
            add_rate_el(fv_sc, f_tb, f_ntsc)
            ET.SubElement(fv_sc, "width").text = str(info.get("width", width))
            ET.SubElement(fv_sc, "height").text = str(info.get("height", height))
        if info["has_audio"]:
            fa = ET.SubElement(f_media, "audio")
            ET.SubElement(fa, "channelcount").text = str(info.get("channels") or 2)
            fa_sc = ET.SubElement(fa, "samplecharacteristics")
            ET.SubElement(fa_sc, "depth").text = "16"
            ET.SubElement(fa_sc, "samplerate").text = str(info.get("sample_rate") or sr)

    cursor_f = 0
    max_timeline_f = 0
    auto_speed_markers: list[dict[str, Any]] = []

    for clip in plan["clips"]:
        src = resolve_plan_path(clip["path"], base_dir)
        info = probe_file(src, check_volume=False)
        file_dur_f = max(1, sec_to_frames(info["duration_sec"], fps))
        in_f = min(file_dur_f - 1, sec_to_frames(float(clip.get("trim_in", 0.0)), fps))
        out_f = min(file_dur_f, sec_to_frames(float(clip.get("trim_out", info["duration_sec"])), fps))
        if out_f <= in_f:
            out_f = min(file_dur_f, in_f + 1)
        span_f = out_f - in_f
        start_f = cursor_f
        end_f = cursor_f + span_f
        cursor_f = end_f
        max_timeline_f = max(max_timeline_f, end_f)

        clip_speed = max(0.25, min(4.0, float(clip.get("speed", 1.0))))
        if abs(clip_speed - 1.0) > 0.005:
            auto_speed_markers.append(
                {
                    "time": round(start_f / fps, 3),
                    "name": f"Speed {clip_speed * 100:.0f}%",
                    "comment": f"{clip.get('label') or src.name}: 在 PR 中右键 Speed/Duration 设为 {clip_speed * 100:.0f}%（启用 Ripple Edit 后同步对齐后续 V2/A2/A3/字幕）",
                }
            )

        clipitem_counter += 1
        v_cid = f"clipitem-{clipitem_counter}"
        v_ci = ET.SubElement(v1_track, "clipitem", id=v_cid)
        ET.SubElement(v_ci, "name").text = clip.get("label") or src.name
        ET.SubElement(v_ci, "enabled").text = "TRUE"
        ET.SubElement(v_ci, "duration").text = str(file_dur_f)
        add_rate_el(v_ci, timebase, ntsc)
        ET.SubElement(v_ci, "start").text = str(start_f)
        ET.SubElement(v_ci, "end").text = str(end_f)
        ET.SubElement(v_ci, "in").text = str(in_f)
        ET.SubElement(v_ci, "out").text = str(out_f)
        attach_file_ref(v_ci, src, info)

        use_orig_audio = info["has_audio"] and not bool(clip.get("mute_original_audio", False))
        if use_orig_audio:
            clipitem_counter += 1
            a_cid = f"clipitem-{clipitem_counter}"
            a_attrs = {"id": a_cid}
            if (info.get("channels") or 2) >= 2:
                a_attrs["premiereChannelType"] = "stereo"
            a_ci = ET.SubElement(a1_track, "clipitem", a_attrs)
            ET.SubElement(a_ci, "name").text = clip.get("label") or src.name
            ET.SubElement(a_ci, "enabled").text = "TRUE"
            ET.SubElement(a_ci, "duration").text = str(file_dur_f)
            add_rate_el(a_ci, timebase, ntsc)
            ET.SubElement(a_ci, "start").text = str(start_f)
            ET.SubElement(a_ci, "end").text = str(end_f)
            ET.SubElement(a_ci, "in").text = str(in_f)
            ET.SubElement(a_ci, "out").text = str(out_f)
            attach_file_ref(a_ci, src, info)
            st = ET.SubElement(a_ci, "sourcetrack")
            ET.SubElement(st, "mediatype").text = "audio"
            ET.SubElement(st, "trackindex").text = "1"
            gain_db = float(clip.get("audio_gain_db", 0.0))
            if abs(gain_db) > 0.01:
                add_audio_levels_filter(a_ci, gain_db)

            for owner in (v_ci, a_ci):
                lv = ET.SubElement(owner, "link")
                ET.SubElement(lv, "linkclipref").text = v_cid
                ET.SubElement(lv, "mediatype").text = "video"
                ET.SubElement(lv, "trackindex").text = "1"
                la = ET.SubElement(owner, "link")
                ET.SubElement(la, "linkclipref").text = a_cid
                ET.SubElement(la, "mediatype").text = "audio"
                ET.SubElement(la, "trackindex").text = "1"

    # V2 overlays (B-roll)
    for ov in plan.get("overlay_clips") or []:
        src = resolve_plan_path(ov["path"], base_dir)
        info = probe_file(src, check_volume=False)
        file_dur_f = max(1, sec_to_frames(info["duration_sec"], fps))
        in_f = min(file_dur_f - 1, sec_to_frames(float(ov.get("trim_in", 0.0)), fps))
        out_f = min(file_dur_f, sec_to_frames(float(ov.get("trim_out", info["duration_sec"])), fps))
        if out_f <= in_f:
            continue
        start_f = sec_to_frames(float(ov.get("start_at", 0.0)), fps)
        end_f = start_f + (out_f - in_f)
        max_timeline_f = max(max_timeline_f, end_f)
        clipitem_counter += 1
        ci = ET.SubElement(v2_track, "clipitem", id=f"clipitem-{clipitem_counter}")
        ET.SubElement(ci, "name").text = ov.get("label") or src.name
        ET.SubElement(ci, "enabled").text = "TRUE"
        ET.SubElement(ci, "duration").text = str(file_dur_f)
        add_rate_el(ci, timebase, ntsc)
        ET.SubElement(ci, "start").text = str(start_f)
        ET.SubElement(ci, "end").text = str(end_f)
        ET.SubElement(ci, "in").text = str(in_f)
        ET.SubElement(ci, "out").text = str(out_f)
        attach_file_ref(ci, src, info)

    # A2 voiceover
    for vo in plan.get("voiceover") or []:
        src = resolve_plan_path(vo["path"], base_dir)
        info = probe_file(src, check_volume=False)
        file_dur_f = max(1, sec_to_frames(info["duration_sec"], fps))
        in_f = min(file_dur_f - 1, sec_to_frames(float(vo.get("trim_in", 0.0)), fps))
        out_f = min(file_dur_f, sec_to_frames(float(vo.get("trim_out", info["duration_sec"])), fps))
        if out_f <= in_f:
            continue
        start_f = sec_to_frames(float(vo.get("start_at", 0.0)), fps)
        end_f = start_f + (out_f - in_f)
        max_timeline_f = max(max_timeline_f, end_f)
        clipitem_counter += 1
        vo_attrs = {"id": f"clipitem-{clipitem_counter}"}
        if (info.get("channels") or 2) >= 2:
            vo_attrs["premiereChannelType"] = "stereo"
        ci = ET.SubElement(a2_track, "clipitem", vo_attrs)
        ET.SubElement(ci, "name").text = src.name
        ET.SubElement(ci, "enabled").text = "TRUE"
        ET.SubElement(ci, "duration").text = str(file_dur_f)
        add_rate_el(ci, timebase, ntsc)
        ET.SubElement(ci, "start").text = str(start_f)
        ET.SubElement(ci, "end").text = str(end_f)
        ET.SubElement(ci, "in").text = str(in_f)
        ET.SubElement(ci, "out").text = str(out_f)
        attach_file_ref(ci, src, info)
        st = ET.SubElement(ci, "sourcetrack")
        ET.SubElement(st, "mediatype").text = "audio"
        ET.SubElement(st, "trackindex").text = "1"
        gdb = float(vo.get("gain_db", 0.0))
        if abs(gdb) > 0.01:
            add_audio_levels_filter(ci, gdb)

    total_frames = max(1, max_timeline_f)

    # A3 BGM with merged ducking keyframes
    bgm = plan.get("bgm")
    if bgm and bgm.get("path"):
        src = resolve_plan_path(bgm["path"], base_dir)
        info = probe_file(src, check_volume=False)
        file_dur_f = max(1, sec_to_frames(info["duration_sec"], fps))
        span_f = min(file_dur_f, total_frames)
        clipitem_counter += 1
        bgm_attrs = {"id": f"clipitem-{clipitem_counter}"}
        if (info.get("channels") or 2) >= 2:
            bgm_attrs["premiereChannelType"] = "stereo"
        ci = ET.SubElement(a3_track, "clipitem", bgm_attrs)
        ET.SubElement(ci, "name").text = src.name
        ET.SubElement(ci, "enabled").text = "TRUE"
        ET.SubElement(ci, "duration").text = str(file_dur_f)
        add_rate_el(ci, timebase, ntsc)
        ET.SubElement(ci, "start").text = "0"
        ET.SubElement(ci, "end").text = str(span_f)
        ET.SubElement(ci, "in").text = "0"
        ET.SubElement(ci, "out").text = str(span_f)
        attach_file_ref(ci, src, info)
        st = ET.SubElement(ci, "sourcetrack")
        ET.SubElement(st, "mediatype").text = "audio"
        ET.SubElement(st, "trackindex").text = "1"
        duck_ranges = [
            (sec_to_frames(float(r["start"]), fps), sec_to_frames(float(r["end"]), fps))
            for r in (bgm.get("duck_ranges") or [])
        ]
        add_audio_levels_filter(
            ci,
            base_db=float(bgm.get("gain_db", -14.0)),
            duck_db=float(bgm.get("duck_db", -22.0)) if duck_ranges else None,
            duck_ranges_frames=duck_ranges,
            clip_start=0,
            clip_end=span_f,
        )

    seq_dur_el.text = str(total_frames)

    # Sequence Markers (user markers + auto PR speed notes)
    for mk in list(plan.get("markers") or []) + auto_speed_markers:
        m_el = ET.SubElement(seq, "marker")
        ET.SubElement(m_el, "name").text = strip_emojis(str(mk.get("name", "Beat")))
        ET.SubElement(m_el, "comment").text = strip_emojis(str(mk.get("comment", "")))
        f_pos = sec_to_frames(float(mk.get("time", 0.0)), fps)
        ET.SubElement(m_el, "in").text = str(f_pos)
        ET.SubElement(m_el, "out").text = "-1"

    xml_out = Path(args.xml_out).resolve()
    xml_out.parent.mkdir(parents=True, exist_ok=True)
    raw_bytes = ET.tostring(xmeml, encoding="utf-8")
    pretty = minidom.parseString(raw_bytes).toprettyxml(indent="  ", encoding="utf-8").decode("utf-8")
    pretty = pretty.replace(
        '<?xml version="1.0" encoding="utf-8"?>\n',
        '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n',
        1,
    )
    xml_out.write_text(pretty, encoding="utf-8")

    result: dict[str, Any] = {
        "ok": True,
        "xml": str(xml_out),
        "sequence_frames": total_frames,
        "sequence_duration_sec": round(total_frames / fps, 3),
        "files_referenced": len(defined_files),
    }
    if auto_speed_markers:
        result["warnings"] = [
            f"{len(auto_speed_markers)} clip(s) use speed != 1.0: preview_roughcut is physically retimed while PR XML preserves native 1.0x span + Speed markers; apply Ripple Speed/Duration in PR before syncing V2/A2/A3/SRT."
        ]

    if args.srt_out:
        subs = plan.get("subtitles")
        if subs is not None and len(subs) > 0:
            srt_p = write_srt(subs, Path(args.srt_out).resolve())
            result["srt"] = str(srt_p)
            result["subtitle_count"] = len(subs)
        else:
            result["srt"] = None
            result["subtitle_count"] = 0
            result["note"] = "No subtitles in edit_plan.json; skipped writing empty .srt file."

    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


# ---------------------------------------------------------------------------
# Subcommand: validate (Hard QA Gate)
# ---------------------------------------------------------------------------

def cmd_validate(args: argparse.Namespace) -> int:
    errors: list[str] = []
    warnings: list[str] = []
    summary: dict[str, Any] = {}

    if not args.xml and not args.srt and not args.roughcut and not getattr(args, "plan", None):
        errors.append("At least one target (--xml, --srt, --roughcut, or --plan) must be specified.")
        print(json.dumps({"ok": False, "errors": errors, "warnings": warnings, "summary": summary}, ensure_ascii=False, indent=2))
        return 1

    if getattr(args, "plan", None):
        plan_p = Path(args.plan).resolve()
        if not plan_p.exists():
            errors.append(f"Edit plan not found: {plan_p}")
        else:
            try:
                plan, base_dir = load_edit_plan(plan_p)
                plan_fps = float(plan.get("fps") or 24.0)
                checked_clips = 0
                for c_idx, clip in enumerate(plan.get("clips") or [], start=1):
                    checked_clips += 1
                    c_path = resolve_plan_path(clip["path"], base_dir)
                    c_name = c_path.name
                    c_speed = float(clip.get("speed", 1.0))
                    if c_speed < 0.95:
                        warnings.append(
                            f"Slow-mo judder risk on clip #{c_idx} ({c_name}): speed={c_speed:g} (< 0.95) drops effective frame rate below native cadence and causes visible stutter."
                        )
                    if c_path.exists():
                        c_info = probe_file(c_path, check_volume=False)
                        c_fps = float(c_info.get("fps") or 0.0)
                        if c_fps > 0 and plan_fps > c_fps + 0.5:
                            warnings.append(
                                f"FPS upsample judder risk on clip #{c_idx} ({c_name}): source is {c_fps:.2f}fps but plan targets {plan_fps:g}fps (frame duplication causes 3:2 stutter; keep native {c_fps:.2f}fps or use optical-flow RIFE)."
                            )
                    else:
                        errors.append(f"Plan clip #{c_idx} missing on disk: {c_path}")
                summary["plan"] = {
                    "path": str(plan_p),
                    "fps": plan_fps,
                    "clips_checked": checked_clips,
                }
            except Exception as exc:
                errors.append(f"Invalid edit plan ({plan_p}): {exc}")

    if args.xml:
        xml_p = Path(args.xml).resolve()
        if not xml_p.exists():
            errors.append(f"XML file not found: {xml_p}")
        else:
            try:
                tree = ET.parse(xml_p)
                root = tree.getroot()
                if root.tag != "xmeml" or root.attrib.get("version") != "4":
                    errors.append(f"XML root must be <xmeml version='4'>, got <{root.tag} {root.attrib}>")
                seq = root.find("sequence")
                if seq is None:
                    errors.append("XML missing <sequence> element.")
                else:
                    seq_fps = rate_el_to_fps(seq.find("rate"), 24.0)
                    file_meta: dict[str, dict[str, Any]] = {}
                    for f_el in root.findall(".//file"):
                        fid = f_el.attrib.get("id", "")
                        pu = f_el.findtext("pathurl")
                        if pu is not None:
                            is_win_drive_url = bool(re.match(r"^file://localhost/[A-Za-z](?:%3[aA]|:)/", pu))
                            if is_win_drive_url and not re.match(r"^file://localhost/[A-Za-z]%3[aA]/", pu):
                                errors.append(f"Non-PR-CC2018 Windows pathurl encoding ({fid}, colon must be %3a): {pu}")
                            elif not pu.startswith("file://localhost/"):
                                errors.append(f"Invalid FCP7 pathurl prefix ({fid}): {pu}")
                            try:
                                local_p = pr_pathurl_to_local(pu)
                                if not local_p.exists():
                                    errors.append(f"MEDIA OFFLINE ({fid}): {local_p} does not exist on disk")
                                else:
                                    pinfo = probe_file(local_p, check_volume=False)
                                    if pinfo["has_video"]:
                                        if pinfo.get("is_vfr"):
                                            errors.append(f"VFR clip in XML ({fid}): {local_p.name} (run video_kit.py prep first)")
                                        if pinfo.get("pix_fmt") != "yuv420p":
                                            errors.append(f"Non-yuv420p clip ({fid}): {local_p.name} ({pinfo.get('pix_fmt')})")
                                        if pinfo.get("fps") and abs(pinfo["fps"] - seq_fps) > 0.15:
                                            warnings.append(
                                                f"FPS mismatch ({fid}): {local_p.name} is {pinfo['fps']}fps in a {seq_fps:.3f}fps sequence"
                                            )
                                    if pinfo["has_audio"] and pinfo.get("sample_rate") != 48000:
                                        errors.append(f"Non-48kHz audio ({fid}): {local_p.name} ({pinfo.get('sample_rate')}Hz)")
                                    file_meta[fid] = {
                                        "path": str(local_p),
                                        "xml_dur": int(f_el.findtext("duration") or 0),
                                        "fps": rate_el_to_fps(f_el.find("rate"), seq_fps),
                                    }
                            except Exception as exc:
                                errors.append(f"Failed to resolve pathurl ({fid}): {exc}")

                    track_count = 0
                    clip_count = 0
                    for media_kind in ("video", "audio"):
                        for t_idx, trk in enumerate(seq.findall(f"./media/{media_kind}/track"), start=1):
                            track_count += 1
                            intervals: list[tuple[int, int, str]] = []
                            for ci in trk.findall("clipitem"):
                                clip_count += 1
                                cid = ci.attrib.get("id", "unknown")
                                ci_fps = rate_el_to_fps(ci.find("rate"), seq_fps)
                                try:
                                    s_f = int(ci.findtext("start") or -1)
                                    e_f = int(ci.findtext("end") or -1)
                                    i_f = int(ci.findtext("in") or -1)
                                    o_f = int(ci.findtext("out") or -1)
                                except ValueError:
                                    errors.append(f"Non-integer frame bounds on {cid}")
                                    continue
                                if s_f < 0 or i_f < 0 or e_f <= s_f or o_f <= i_f:
                                    errors.append(f"Invalid frame bounds on {cid}: start={s_f}, end={e_f}, in={i_f}, out={o_f}")
                                if abs((e_f - s_f) - (o_f - i_f)) > 1:
                                    errors.append(f"Span mismatch on {cid}: timeline={e_f - s_f} vs source={o_f - i_f}")
                                fref = ci.find("file")
                                if fref is not None:
                                    fid = fref.attrib.get("id", "")
                                    if fid not in file_meta:
                                        errors.append(f"Orphan/undefined <file id='{fid}'> referenced by {cid}")
                                    elif file_meta[fid]["xml_dur"] > 0:
                                        f_fps = max(0.001, file_meta[fid]["fps"])
                                        scaled_dur = int(math.ceil(file_meta[fid]["xml_dur"] * (ci_fps / f_fps))) + 1
                                        if o_f > scaled_dur:
                                            errors.append(
                                                f"Clip {cid} out={o_f} exceeds file duration {scaled_dur} (scaled from {file_meta[fid]['xml_dur']}@{f_fps:.2f}fps)"
                                            )
                                intervals.append((s_f, e_f, cid))
                            intervals.sort(key=lambda x: x[0])
                            for a, b in zip(intervals, intervals[1:]):
                                if a[1] > b[0]:
                                    errors.append(
                                        f"Overlap on {media_kind} track {t_idx}: {a[2]} [{a[0]},{a[1]}] overlaps {b[2]} [{b[0]},{b[1]}]"
                                    )
                            # Warn about zero trim handles on multi-clip V1 cuts (blocks PR cross-dissolve / J-L cuts)
                            if media_kind == "video" and t_idx == 1 and len(intervals) >= 2:
                                parsed_v1: list[tuple[int, str, int, int, str, float]] = []
                                for ci in trk.findall("clipitem"):
                                    cid = ci.attrib.get("id", "unknown")
                                    ci_fps = rate_el_to_fps(ci.find("rate"), seq_fps)
                                    try:
                                        s_f = int(ci.findtext("start") or 0)
                                        i_f = int(ci.findtext("in") or 0)
                                        o_f = int(ci.findtext("out") or 0)
                                    except ValueError:
                                        continue
                                    fref = ci.find("file")
                                    fid = fref.attrib.get("id", "") if fref is not None else ""
                                    parsed_v1.append((s_f, cid, i_f, o_f, fid, ci_fps))
                                parsed_v1.sort(key=lambda x: x[0])
                                for v_idx, (_sf, cid, i_f, o_f, fid, ci_fps) in enumerate(parsed_v1):
                                    fmeta = file_meta.get(fid)
                                    scaled_f_dur = 0
                                    if fmeta and fmeta["xml_dur"] > 0:
                                        f_fps = max(0.001, fmeta["fps"])
                                        scaled_f_dur = int(round(fmeta["xml_dur"] * (ci_fps / f_fps)))
                                    if v_idx > 0 and i_f == 0:
                                        warnings.append(
                                            f"Zero head handle on V1 {cid} (in=0): PR cross-dissolve/J-cut at this cut may warn 'Insufficient media'"
                                        )
                                    if v_idx < len(parsed_v1) - 1 and scaled_f_dur > 0 and o_f >= scaled_f_dur:
                                        warnings.append(
                                            f"Zero tail handle on V1 {cid} (out={o_f}>={scaled_f_dur}): PR cross-dissolve/L-cut at this cut may warn 'Insufficient media'"
                                        )
                    summary["xml"] = {
                        "path": str(xml_p),
                        "files_checked": len(file_meta),
                        "tracks_checked": track_count,
                        "clipitems_checked": clip_count,
                    }
            except ET.ParseError as exc:
                errors.append(f"Malformed XML: {exc}")

    if args.srt:
        srt_p = Path(args.srt).resolve()
        if not srt_p.exists():
            errors.append(f"SRT file not found: {srt_p}")
        else:
            try:
                raw = srt_p.read_text(encoding="utf-8-sig")
                if EMOJI_RE.search(raw):
                    errors.append("SRT contains forbidden Emoji characters.")
                blocks = [b.strip() for b in re.split(r"\r?\n\r?\n+", raw.strip()) if b.strip()]
                prev_end = 0.0
                for b_idx, blk in enumerate(blocks, start=1):
                    lines = blk.splitlines()
                    if len(lines) < 3:
                        errors.append(f"SRT block {b_idx} has fewer than 3 lines.")
                        continue
                    if lines[0].strip() != str(b_idx):
                        errors.append(f"SRT block {b_idx} index mismatch: got '{lines[0].strip()}'")
                    if "-->" not in lines[1]:
                        errors.append(f"SRT block {b_idx} invalid timecode line: {lines[1]}")
                        continue
                    t1_s, t2_s = [x.strip() for x in lines[1].split("-->", 1)]
                    try:
                        t1, t2 = parse_srt_time(t1_s), parse_srt_time(t2_s)
                    except ValueError as exc:
                        errors.append(f"SRT block {b_idx} malformed timecode: {exc}")
                        continue
                    if t2 <= t1:
                        errors.append(f"SRT block {b_idx} end <= start ({t1_s} --> {t2_s})")
                    if t1 < prev_end - 0.001:
                        warnings.append(f"SRT block {b_idx} overlaps previous subtitle end ({t1_s})")
                    prev_end = t2
                    for txt_ln in lines[2:]:
                        eq = cjk_equiv_len(txt_ln)
                        if eq > 18.0:
                            errors.append(f"SRT block {b_idx} line exceeds 18 CJK chars ({eq:.1f}): '{txt_ln}'")
                summary["srt"] = {"path": str(srt_p), "blocks_checked": len(blocks)}
            except UnicodeDecodeError:
                errors.append(f"SRT is not valid UTF-8: {srt_p}")

    if args.roughcut:
        rc_p = Path(args.roughcut).resolve()
        if not rc_p.exists():
            errors.append(f"Roughcut MP4 not found: {rc_p}")
        else:
            info = probe_file(rc_p, check_volume=False)
            if not info["has_video"] or info["duration_sec"] <= 0:
                errors.append(f"Roughcut MP4 has invalid video stream or 0 duration: {rc_p}")
            if info.get("pix_fmt") != "yuv420p":
                errors.append(f"Roughcut MP4 pix_fmt is not yuv420p: {info.get('pix_fmt')}")
            if info.get("is_vfr"):
                errors.append(f"Roughcut MP4 is VFR instead of CFR: {rc_p}")
            if not info.get("has_audio"):
                errors.append(f"Roughcut MP4 missing stereo audio stream: {rc_p}")
            elif info.get("sample_rate") != 48000:
                errors.append(f"Roughcut MP4 audio sample rate is not 48000Hz: {info.get('sample_rate')}Hz")
            v_dur = float(info.get("video_duration_sec") or 0.0)
            a_dur = float(info.get("audio_duration_sec") or 0.0)
            if v_dur > 0 and a_dur > 0 and abs(v_dur - a_dur) > 0.35:
                errors.append(f"Roughcut MP4 A/V duration mismatch: video={v_dur:.2f}s vs audio={a_dur:.2f}s")
            summary["roughcut"] = {
                "path": str(rc_p),
                "res": f"{info.get('width', 0)}x{info.get('height', 0)}",
                "fps": info.get("fps", 0),
                "nb_frames": info.get("nb_frames", 0),
                "duration_sec": info["duration_sec"],
                "video_duration_sec": v_dur,
                "audio_duration_sec": a_dur,
                "has_audio": info["has_audio"],
                "sample_rate": info.get("sample_rate", 0),
            }

    ok = len(errors) == 0
    print(
        json.dumps(
            {"ok": ok, "errors": errors, "warnings": warnings, "summary": summary},
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0 if ok else 1


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="video_kit.py — Diffusion Video QA & PR CC 2018 Toolkit")
    sub = parser.add_subparsers(dest="command", required=True)

    p_probe = sub.add_parser("probe", help="Inspect video/audio specs")
    p_probe.add_argument("inputs", nargs="+", help="Media files or directories")
    p_probe.add_argument("--out", help="Optional JSON output path")
    p_probe.add_argument("--no-volume", action="store_true", help="Skip volumedetect audio scan")
    p_probe.set_defaults(func=cmd_probe)

    p_qa = sub.add_parser("qa-strip", help="Generate QA filmstrip PNGs (duration & aspect adaptive)")
    p_qa.add_argument("inputs", nargs="+", help="Video files or directories")
    p_qa.add_argument("--out", required=True, help="Output PNG path")
    p_qa.add_argument("--frames", type=int, default=0, help="Frames per clip (0 = auto: 5 for <=6.5s, 8 for <=10.5s, 10 for >10.5s)")
    p_qa.add_argument("--thumb-width", type=int, default=0, help="Frame slot base width px (0 = auto: 320/260/220 by frame count)")
    p_qa.add_argument("--max-per-sheet", type=int, default=6, help="Max clips per PNG page (default: 6)")
    p_qa.set_defaults(func=cmd_qa_strip)

    p_prep = sub.add_parser("prep", help="Normalize media to PR CC 2018 CFR yuv420p + 48kHz")
    p_prep.add_argument("inputs", nargs="+", help="Media files or directories")
    p_prep.add_argument("--out-dir", required=True, help="Output directory")
    p_prep.add_argument("--fps", type=float, default=24.0, help="Target constant frame rate (default: 24)")
    p_prep.add_argument("--audio-rate", type=int, default=48000, help="Target audio sample rate (default: 48000)")
    p_prep.add_argument("--proxy-4k", action="store_true", help="Also generate 720p proxies for 4K clips")
    p_prep.add_argument("--loudnorm", action="store_true", help="Apply -16 LUFS loudnorm to standalone audio")
    p_prep.add_argument("--smooth-fps", action="store_true", help="Use gentle frame blending when converting 24fps to 30/60fps panning shots")
    p_prep.set_defaults(func=cmd_prep)

    p_rc = sub.add_parser("roughcut", help="Render watchable preview_roughcut.mp4 from edit_plan.json")
    p_rc.add_argument("plan", help="Path to edit_plan.json")
    p_rc.add_argument("--out", required=True, help="Output preview MP4 path")
    p_rc.set_defaults(func=cmd_roughcut)

    p_xml = sub.add_parser("export-pr-xml", help="Export PR CC 2018 stereo FCP7 XML + optional UTF-8 SRT")
    p_xml.add_argument("plan", help="Path to edit_plan.json")
    p_xml.add_argument("--xml-out", required=True, help="Output .xml path")
    p_xml.add_argument("--srt-out", help="Optional output .srt path")
    p_xml.set_defaults(func=cmd_export_pr_xml)

    p_val = sub.add_parser("validate", help="Run hard QA validation on XML, SRT, roughcut MP4, and edit_plan.json")
    p_val.add_argument("--xml", help="FCP7 XML path")
    p_val.add_argument("--srt", help="SRT subtitle path")
    p_val.add_argument("--roughcut", help="Preview roughcut MP4 path")
    p_val.add_argument("--plan", help="Optional edit_plan.json path to check slow-mo / FPS-upsample judder risks")
    p_val.set_defaults(func=cmd_validate)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return args.func(args)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
