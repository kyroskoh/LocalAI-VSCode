#!/usr/bin/env bash
# Package the built IDE into an archive (and, on Linux, optionally .deb/.rpm) under ide/dist/.
source "$(dirname "$0")/common.sh"
detect_platform

[[ -d "${APP_OUT_DIR}" ]] || { echo "Nothing to package at ${APP_OUT_DIR}; run build.sh first" >&2; exit 1; }
version="$(node -p "require('${VSCODE_DIR}/package.json').version")"
dist="${IDE_DIR}/dist"
mkdir -p "${dist}"
base="${APP_ID}-${version}-${OS_NAME}-${ARCH_NAME}"

case "${OS_NAME}" in
  linux)
    log "Creating ${base}.tar.gz"
    tar -C "$(dirname "${APP_OUT_DIR}")" -czf "${dist}/${base}.tar.gz" "$(basename "${APP_OUT_DIR}")"
    if [[ "${LINUX_PACKAGES:-0}" == 1 ]]; then
      deb_arch="${ARCH_NAME/x64/amd64}"
      rpm_arch="${ARCH_NAME/x64/x86_64}"
      log "Building .deb and .rpm"
      (cd "${VSCODE_DIR}" && npm run gulp -- "vscode-linux-${ARCH_NAME}-prepare-deb" "vscode-linux-${ARCH_NAME}-build-deb")
      (cd "${VSCODE_DIR}" && npm run gulp -- "vscode-linux-${ARCH_NAME}-prepare-rpm" "vscode-linux-${ARCH_NAME}-build-rpm")
      find "${VSCODE_DIR}/.build/linux/deb/${deb_arch}" -name '*.deb' -exec cp {} "${dist}/" \; 2>/dev/null || true
      find "${VSCODE_DIR}/.build/linux/rpm/${rpm_arch}" -name '*.rpm' -exec cp {} "${dist}/" \; 2>/dev/null || true
    fi
    ;;
  darwin)
    log "Creating ${base}.zip"
    (cd "${APP_OUT_DIR}" && ditto -c -k --sequesterRsrc --keepParent "${APP_NAME}.app" "${dist}/${base}.zip")
    ;;
  win32)
    log "Creating ${base}.zip"
    (cd "$(dirname "${APP_OUT_DIR}")" && 7z a -tzip "${dist}/${base}.zip" "$(basename "${APP_OUT_DIR}")" >/dev/null)
    ;;
esac

cp "${EXT_DIR}/dist/localai-bifrost.vsix" "${dist}/" 2>/dev/null || true
(cd "${dist}" && { command -v sha256sum >/dev/null && sha256sum ./* || shasum -a 256 ./*; } > SHA256SUMS.txt)
log "Artifacts in ${dist}:"
ls -lh "${dist}"
