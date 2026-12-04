#!/usr/bin/env bash
# Fetch Code - OSS at the pinned tag into ide/build/vscode.
# Air-gapped build hosts: set VSCODE_REPO to an internal mirror, or pre-populate VSCODE_DIR.
source "$(dirname "$0")/common.sh"

if [[ -d "${VSCODE_DIR}/.git" ]]; then
  current="$(git -C "${VSCODE_DIR}" describe --tags --exact-match 2>/dev/null || true)"
  if [[ "${current}" == "${VSCODE_TAG}" ]]; then
    log "vscode ${VSCODE_TAG} already present; resetting to a clean tree"
    git -C "${VSCODE_DIR}" reset --hard -q
    git -C "${VSCODE_DIR}" clean -fdq -e node_modules
    exit 0
  fi
  log "vscode checkout is at '${current:-unknown}', want ${VSCODE_TAG}: re-cloning"
  rm -rf "${VSCODE_DIR}"
fi

mkdir -p "$(dirname "${VSCODE_DIR}")"
log "Cloning ${VSCODE_REPO} @ ${VSCODE_TAG}"
git clone --depth 1 --branch "${VSCODE_TAG}" "${VSCODE_REPO}" "${VSCODE_DIR}"
