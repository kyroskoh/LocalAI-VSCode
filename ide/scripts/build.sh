#!/usr/bin/env bash
# Build the branded IDE for the current platform (override with VSCODE_PLATFORM / VSCODE_ARCH)
# and embed the LocalAI Bifrost extension as a built-in extension.
#
# Needs network access to npm, GitHub (Electron and built-in extension downloads) at build time.
# Build on a connected CI machine, then move the packaged output into the air-gapped network.
source "$(dirname "$0")/common.sh"
detect_platform

want_node="$(cat "${VSCODE_DIR}/.nvmrc" 2>/dev/null || true)"
have_node="$(node -v | sed 's/^v//')"
if [[ -n "${want_node}" && "${have_node%%.*}" != "${want_node%%.*}" ]]; then
  echo "vscode ${VSCODE_TAG} wants Node ${want_node} (see .nvmrc) but found ${have_node}." >&2
  echo "Install it (e.g. 'nvm install ${want_node}') or set SKIP_NODE_CHECK=1." >&2
  [[ "${SKIP_NODE_CHECK:-0}" == 1 ]] || exit 1
fi

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
export VSCODE_QUALITY="${VSCODE_QUALITY:-stable}"
# Code - OSS reads its telemetry/crash-reporter config from product.json; nothing is configured, but be explicit.
export DISABLE_TELEMETRY=1

log "Building the LocalAI extension"
(cd "${EXT_DIR}" && npm ci --no-audit --no-fund && npm test && npm run package)

log "Installing vscode dependencies (this takes a while)"
(cd "${VSCODE_DIR}" && npm ci --no-audit --no-fund)

log "Compiling and packaging vscode-${OS_NAME}-${ARCH_NAME}"
(cd "${VSCODE_DIR}" && npm run gulp -- "vscode-${OS_NAME}-${ARCH_NAME}-min")

resources="$(app_resources_dir)"
[[ -d "${resources}" ]] || { echo "Build output not found at ${resources}" >&2; exit 1; }

log "Embedding LocalAI extension"
node "${IDE_DIR}/scripts/stage-extension.mjs" "${EXT_DIR}" "${resources}/extensions"

log "Built ${APP_NAME} at ${APP_OUT_DIR}"
