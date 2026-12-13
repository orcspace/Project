#!/usr/bin/env bash
# Mini: set up and run from source on a Mac with Apple Silicon (M1–M4).
# Usage: bash scripts/setup-mac.sh          build and start the app
#        bash scripts/setup-mac.sh --dmg    also build Mini.dmg in app/release/
set -euo pipefail
cd "$(dirname "$0")/.."

[[ "$(uname -s)" == "Darwin" ]] || { echo "This script is for macOS."; exit 1; }
[[ "$(uname -m)" == "arm64" ]] || { echo "Mini needs a Mac with Apple Silicon (arm64). Found: $(uname -m)"; exit 1; }
major=$(sw_vers -productVersion | cut -d. -f1)
(( major >= 13 )) || { echo "Mini needs macOS 13 Ventura or newer. Found: $(sw_vers -productVersion)"; exit 1; }

if ! command -v node >/dev/null || (( $(node -p 'process.versions.node.split(".")[0]') < 20 )); then
  echo "Node.js 20 or newer is needed."
  if command -v brew >/dev/null; then echo "Install it with:  brew install node"; else echo "Get it from https://nodejs.org (LTS, macOS Installer)"; fi
  exit 1
fi

echo "▸ Installing packages"
npm install --no-audit --no-fund
echo "▸ Building protocol, CLI, MCP server and app"
npm run build

if [[ "${1:-}" == "--dmg" ]]; then
  echo "▸ Building Mini.dmg (arm64)"
  npm run dist:mac -w app
  echo "Done: $(ls app/release/*.dmg)"
  echo "Unsigned build: on first open, right-click Mini → Open."
  exit 0
fi

echo "▸ Starting Mini (uses the built-in mock engine until minid is installed)"
npm start -w app
