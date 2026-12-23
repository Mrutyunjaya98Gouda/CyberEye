#!/usr/bin/env bash
# Runs the block "Try it on your computer" of the README word for word, then checks
# that the website and the server functions answer. Used by CI.
set -euo pipefail
cd "$(dirname "$0")/.."
commands="$(sed -n '/^## Try it on your computer/,/^## /p' README.md | sed -n '/^```bash/,/^```/p' | sed '/^```/d')"
[[ "$commands" == *"npm run dev"* ]]
setsid bash -ec "$commands" &
trap 'kill -- -$! 2> /dev/null || true' EXIT
answers() { # address, text
  timeout 420 bash -c 'until curl -fsS "$0" 2> /dev/null | grep -q "$1"; do sleep 2; done' "$1" "$2"
}
answers http://localhost:8080/ "CyberEye"
answers http://127.0.0.1:54321/functions/v1/health '"status":"ok"'
echo "The quick start works."
