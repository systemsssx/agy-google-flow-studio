#!/usr/bin/env bash
set -euo pipefail

CONFIG_ROOT="${1:-$HOME/.gemini/config}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_SRC="$REPO_ROOT/plugin"
SKILL_SRC="$REPO_ROOT/skill"
PLUGIN_DST="$CONFIG_ROOT/plugins/google-flow"
SKILL_DST="$CONFIG_ROOT/skills/diffusion-video-maker"

echo "==> AGY Google Flow Studio v2.0.0 Installer (macOS / Linux)"
echo "    Target config root: $CONFIG_ROOT"

command -v node >/dev/null 2>&1 || { echo "[ERROR] node (20+) is required."; exit 1; }
command -v npm  >/dev/null 2>&1 || { echo "[ERROR] npm is required."; exit 1; }
echo "[OK] Node.js $(node -v)"

for opt in python3 ffmpeg ffprobe; do
  if command -v "$opt" >/dev/null 2>&1; then
    echo "[OK] $opt detected"
  else
    echo "[WARN] '$opt' not found on PATH (needed for video_kit.py QA/roughcut/XML)."
  fi
done

mkdir -p "$PLUGIN_DST" "$SKILL_DST"
cp -R "$PLUGIN_SRC"/. "$PLUGIN_DST"/
rm -rf "$PLUGIN_DST/node_modules" "$PLUGIN_DST/.git"
echo "[OK] Installed plugin -> $PLUGIN_DST"

cp -R "$SKILL_SRC"/. "$SKILL_DST"/
rm -rf "$SKILL_DST/scripts/__pycache__"
echo "[OK] Installed diffusion-video-maker skill -> $SKILL_DST"

(
  cd "$PLUGIN_DST"
  echo "==> Installing plugin Node.js dependencies..."
  npm install --omit=dev --no-audit --no-fund
  echo "==> Linking global 'gflow' CLI..."
  npm link || echo "[WARN] npm link failed (try sudo npm link or invoke node $PLUGIN_DST/cli/gflow.mjs)"
)

echo ""
echo "Installation complete!"
echo "Next steps:"
echo "  1. Run 'gflow doctor' to check Chrome, proxy, and reCAPTCHA reachability."
echo "  2. Run 'gflow login' once to sign in to Google Flow."
echo "  3. Restart Antigravity to load the updated google-flow_studio MCP server and skill."
echo "  4. For video_kit.py: ensure Python 3.10+, Pillow (pip install Pillow), and ffmpeg/ffprobe are on PATH."
