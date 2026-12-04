#!/usr/bin/env bash
# Shared setup for the IDE build scripts. Source it; do not run it.
set -euo pipefail

IDE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "${IDE_DIR}/.." && pwd)"
EXT_DIR="${REPO_DIR}/extension"
BUILD_DIR="${BUILD_DIR:-${IDE_DIR}/build}"
VSCODE_DIR="${VSCODE_DIR:-${BUILD_DIR}/vscode}"

# shellcheck source=../branding.env
source "${IDE_DIR}/branding.env"
export VSCODE_TAG VSCODE_REPO APP_NAME APP_NAME_SHORT APP_ID APP_DATA_FOLDER APP_BUNDLE_ID APP_ORG \
  APP_VERSION_SUFFIX BIFROST_DEFAULT_URL BIFROST_DEFAULT_AUTH_HEADER BIFROST_DEFAULT_MODELS \
  BIFROST_DEFAULT_MODEL OPENVSX_URL IDE_HIDE_BUILTIN_CHAT

detect_platform() {
  case "$(uname -s)" in
    Linux*) OS_NAME=linux ;;
    Darwin*) OS_NAME=darwin ;;
    MINGW* | MSYS* | CYGWIN*) OS_NAME=win32 ;;
    *) echo "Unsupported OS: $(uname -s)" >&2; exit 1 ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) ARCH_NAME=x64 ;;
    arm64 | aarch64) ARCH_NAME=arm64 ;;
    armv7l) ARCH_NAME=armhf ;;
    *) echo "Unsupported arch: $(uname -m)" >&2; exit 1 ;;
  esac
  OS_NAME="${VSCODE_PLATFORM:-$OS_NAME}"
  ARCH_NAME="${VSCODE_ARCH:-$ARCH_NAME}"
  # gulp writes the build next to the vscode checkout, e.g. build/VSCode-linux-x64
  APP_OUT_DIR="$(dirname "${VSCODE_DIR}")/VSCode-${OS_NAME}-${ARCH_NAME}"
  export OS_NAME ARCH_NAME APP_OUT_DIR
}

app_resources_dir() {
  if [[ "${OS_NAME}" == darwin ]]; then
    echo "${APP_OUT_DIR}/${APP_NAME}.app/Contents/Resources/app"
  else
    echo "${APP_OUT_DIR}/resources/app"
  fi
}

log() { printf '\033[1;34m==> %s\033[0m\n' "$*"; }
