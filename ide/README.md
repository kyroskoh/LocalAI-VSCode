# LocalAI Code: the IDE fork

**LocalAI Code** is a branded build of [Code - OSS](https://github.com/microsoft/vscode), the MIT-licensed source of VS Code, with the [LocalAI for Bifrost](../extension) extension **built in**. It is made for air-gapped networks:

- No Microsoft Marketplace, no update checks, no telemetry endpoints. Optionally, an internal **Open VSX** gallery.
- Its own name, binary (`localai-code`), data folder (`~/.localai-code`) and installer IDs, so it installs side by side with VS Code.
- Your Bifrost URL, auth style and model list can be **baked in at build time**, so users only pick a model.

This follows the approach of projects like VSCodium: build upstream from source with a patched `product.json`, rather than maintaining a long-lived source fork. Rebasing onto a new VS Code release is a one-line change (`VSCODE_TAG`).

## Layout

```
ide/
├── branding.env               # names, IDs, VS Code tag, baked Bifrost defaults
├── product.overrides.json     # merged over upstream product.json ($remove deletes keys)
├── patches/*.patch            # optional source patches, applied with git apply --3way
├── resources/icons/           # optional icons (code.png / code.ico / code.icns)
└── scripts/
    ├── get-vscode.sh          # clone vscode @ VSCODE_TAG (or use a mirror via VSCODE_REPO)
    ├── prepare.sh             # brand product.json, version suffix, patches, icons
    ├── build.sh               # build extension + `npm run gulp vscode-<os>-<arch>-min`, embed extension
    ├── package.sh             # tar.gz / zip (+ optional .deb/.rpm), SHA256SUMS
    ├── all.sh                 # all of the above
    ├── merge-product.mjs
    └── stage-extension.mjs    # copies the extension into resources/app/extensions + bakes defaults
```

## Build

The build needs internet access for npm, Electron and upstream's built-in extensions. **Build on a connected CI machine, then carry the archives into the air-gapped network.** The resulting IDE needs no internet.

Prerequisites ([upstream guide](https://github.com/microsoft/vscode/wiki/How-to-Contribute#prerequisites)):
- the Node.js version in `ide/build/vscode/.nvmrc`, Python 3, git
- Linux: `build-essential g++ libx11-dev libxkbfile-dev libsecret-1-dev libkrb5-dev`
- Windows: Visual Studio Build Tools (C++ workload), Git Bash, 7-Zip
- macOS: Xcode command line tools
- ~16 GB RAM and ~20 GB disk

```bash
export BIFROST_DEFAULT_URL=http://bifrost.internal:8080   # optional
export BIFROST_DEFAULT_AUTH_HEADER=x-bf-vk                # optional
export BIFROST_DEFAULT_MODELS="ollama/qwen2.5-coder:14b,vllm/llama-3.3-70b"   # optional
export OPENVSX_URL=https://openvsx.internal               # optional, else no gallery

ide/scripts/all.sh
# -> ide/dist/localai-code-<version>-<os>-<arch>.tar.gz|zip, localai-bifrost.vsix, SHA256SUMS.txt
```

Cross-arch: `VSCODE_ARCH=arm64 ide/scripts/build.sh`. Linux installers: `LINUX_PACKAGES=1 ide/scripts/package.sh`.

CI: run the **IDE build** workflow (`.github/workflows/ide-build.yml`) manually. It builds Linux x64, Windows x64 and macOS arm64 and uploads the archives as artifacts.

## Deploying in the air gap

1. Copy the archive and `SHA256SUMS.txt` across, and verify them.
2. Unpack it (Linux/Windows) or move `LocalAI Code.app` to `/Applications` (macOS). The macOS build is unsigned: sign it with your org's certificate, or remove the quarantine attribute.
3. Point users at Bifrost by **one** of:
   - baking it in at build time (above),
   - environment variables pushed by your fleet tooling: `BIFROST_BASE_URL`, `BIFROST_API_KEY`, `BIFROST_CA_CERT`,
   - user settings (`localai.bifrost.*`).
4. For HTTPS with an internal CA, either install the CA in the OS trust store (VS Code reads system certificates) or set `localai.bifrost.caCertPath` / `BIFROST_CA_CERT`.

## Upgrading upstream

1. Bump `VSCODE_TAG` in `branding.env`.
2. Run `get-vscode.sh && prepare.sh`. If a patch in `patches/` no longer applies, refresh it against the new tag.
3. Build, smoke-test, release.

## Notes and limits

- **Built-in chat UI:** recent VS Code versions ship a Copilot-oriented chat UI. Set `IDE_HIDE_BUILTIN_CHAT=1` to default `chat.disableAIFeatures` on. Check on your target version that this does not also suppress the LocalAI inline completions. The LocalAI chat lives in its own activity-bar view either way.
- **Branding:** to finish the rebrand, add icons in `resources/icons/`. Some "Code - OSS" strings remain in upstream's Windows/Linux packaging templates. Add patches if you need them gone.
- **Trademarks:** don't use Microsoft's VS Code name or logo in the product name or icons.
