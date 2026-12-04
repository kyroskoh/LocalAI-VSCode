#!/usr/bin/env bash
# One-shot: fetch, brand, build and package LocalAI Code for this platform.
set -euo pipefail
here="$(dirname "$0")"
"${here}/get-vscode.sh"
"${here}/prepare.sh"
"${here}/build.sh"
"${here}/package.sh"
