# LocalAI-VSCode

Use **air-gapped, self-hosted LLMs served through a [Bifrost](https://github.com/maximhq/bifrost) gateway** inside VS Code, or in **LocalAI Code**, a VS Code (Code - OSS) fork that ships with this integration built in.

```
┌───────────────────────── air-gapped network ─────────────────────────┐
│                                                                      │
│  LocalAI Code / VS Code                Bifrost gateway       Models  │
│  ┌──────────────────────┐   HTTP(S)   ┌──────────────┐   ┌─────────┐ │
│  │ LocalAI extension    │ ──────────▶ │ /v1/models   │──▶│ Ollama  │ │
│  │  • model picker      │  OpenAI-    │ /v1/chat/... │──▶│ vLLM    │ │
│  │  • chat view         │  compatible │ keys, routing│──▶│ TGI ... │ │
│  │  • code actions      │             └──────────────┘   └─────────┘ │
│  │  • inline completion │                                            │
│  └──────────────────────┘                                            │
└──────────────────────────────────────────────────────────────────────┘
```

| Path | What |
| --- | --- |
| [`extension/`](extension) | **LocalAI for Bifrost** VS Code extension (TypeScript, no runtime dependencies) |
| [`ide/`](ide) | Scripts to build the **LocalAI Code** IDE fork with the extension built in |
| [`release/`](release) | Prebuilt `localai-bifrost-0.1.0.vsix` + `SHA256SUMS.txt` |
| [`tools/mock-bifrost/`](tools/mock-bifrost) | Mock Bifrost gateway for offline development and demos |
| `.github/workflows/` | CI for the extension (test + VSIX) and a manual multi-platform IDE build |

## Quick start (extension in stock VS Code)

Prebuilt: `code --install-extension release/localai-bifrost-0.1.0.vsix` (or *Extensions → … → Install from VSIX…*). To build it yourself:

```bash
cd extension
npm install
npm test
npm run package                      # dist/localai-bifrost.vsix
code --install-extension dist/localai-bifrost.vsix
```

Then in VS Code: **LocalAI: Set Bifrost Endpoint URL** → **LocalAI: Select Chat Model** → open the LocalAI view (`Ctrl+Alt+L`).

No gateway handy? Run `node tools/mock-bifrost/server.mjs` and use `http://localhost:8080`.

## Quick start (IDE fork)

```bash
BIFROST_DEFAULT_URL=http://bifrost.internal:8080 ide/scripts/all.sh
```

See [`ide/README.md`](ide/README.md) for prerequisites, CI and air-gap deployment.

## How it talks to Bifrost

- `GET {baseUrl}/v1/models` fills the model picker. Models are grouped by Bifrost's `provider/model` IDs. If your gateway does not expose this endpoint, list models in `localai.bifrost.models`.
- `POST {baseUrl}/v1/chat/completions` handles chat (streamed over SSE) and inline completions (non-streamed).
- Auth is `Authorization: Bearer`, Bifrost virtual keys (`x-bf-vk`), `x-api-key`, or none. Keys live in the OS keychain or come from `BIFROST_API_KEY`.

## License

MIT
