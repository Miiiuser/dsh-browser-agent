#!/usr/bin/env bash
# start.sh - Idempotent bridge launcher (macOS / Linux).
# Usage: bash scripts/start.sh  (honors BA_PORT / BA_HEADLESS)
set -euo pipefail

PORT="${BA_PORT:-9333}"

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "bridge already running on http://127.0.0.1:$PORT - reuse it (no relaunch)."
  exec 3>&- 3<&-
  exit 0
fi

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export BA_PORT="$PORT"
echo "launching bridge on http://127.0.0.1:$PORT ..."
node "$DIR/cli.mjs" start
