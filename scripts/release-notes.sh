#!/usr/bin/env bash
# Prints the part of CHANGELOG.md about one version. Fails if there is none.
set -euo pipefail
cd "$(dirname "$0")/.."
notes="$(awk -v version="$1" '/^## /{ wanted = ($2 == version); next } wanted' CHANGELOG.md)"
[[ -n "${notes//[[:space:]]/}" ]] || { echo "CHANGELOG.md says nothing about $1." >&2; exit 1; }
# On the page of a release, a link to a file needs its whole address.
printf '%s\n' "$notes" | sed "s#](docs/#](https://github.com/Mrutyunjaya98Gouda/CyberEye/blob/v$1/docs/#g"
