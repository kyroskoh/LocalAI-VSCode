#!/usr/bin/env bash
# Brand the vscode checkout: product.json, patches, icons.
source "$(dirname "$0")/common.sh"

[[ -f "${VSCODE_DIR}/product.json" ]] || { echo "No vscode checkout at ${VSCODE_DIR}; run get-vscode.sh first" >&2; exit 1; }

log "Branding product.json"
node "${IDE_DIR}/scripts/merge-product.mjs" "${VSCODE_DIR}/product.json" "${IDE_DIR}/product.overrides.json"

if [[ -n "${APP_VERSION_SUFFIX}" ]]; then
  log "Setting version suffix ${APP_VERSION_SUFFIX}"
  node -e '
    const fs = require("fs"); const f = process.argv[1];
    const p = JSON.parse(fs.readFileSync(f, "utf8"));
    if (!p.version.endsWith(process.argv[2])) p.version += process.argv[2];
    fs.writeFileSync(f, JSON.stringify(p, null, 2) + "\n");
  ' "${VSCODE_DIR}/package.json" "${APP_VERSION_SUFFIX}"
fi

shopt -s nullglob
patches=("${IDE_DIR}"/patches/*.patch)
for patch in "${patches[@]}"; do
  log "Applying $(basename "${patch}")"
  git -C "${VSCODE_DIR}" apply --3way --whitespace=nowarn "${patch}"
done

# Optional custom icons: drop files into ide/resources/icons/ using upstream names.
icons="${IDE_DIR}/resources/icons"
copy_icon() { [[ -f "${icons}/$1" ]] && { log "Icon $1 -> $2"; cp "${icons}/$1" "${VSCODE_DIR}/$2"; } || true; }
copy_icon code.png resources/linux/code.png
copy_icon code.ico resources/win32/code.ico
copy_icon code.icns resources/darwin/code.icns
copy_icon code_150x150.png resources/win32/code_150x150.png
copy_icon code_70x70.png resources/win32/code_70x70.png

log "Prepared $(node -p "require('${VSCODE_DIR}/product.json').nameLong") from vscode ${VSCODE_TAG}"
