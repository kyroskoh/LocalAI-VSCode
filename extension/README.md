# LocalAI for Bifrost

Use the **air-gapped LLMs your team serves through a [Bifrost](https://github.com/maximhq/bifrost) gateway** from VS Code, or from the LocalAI Code IDE fork, which ships this extension built in.

Nothing is sent to the public internet: the extension only talks to the Bifrost URL you configure.

## Features

- **Model picker:** lists models live from Bifrost's `GET /v1/models`, grouped by provider (`ollama/…`, `vllm/…`, …). You can also add models with `localai.bifrost.models` or type an ID by hand. Click the status bar item or press `Ctrl+Alt+M` / `Cmd+Alt+M`.
- **Chat view** (LocalAI icon in the activity bar, `Ctrl+Alt+L` / `Cmd+Alt+L`): streaming answers, a Stop button, and the selection or current file attached as context. Code blocks have **Copy**, **Insert** and **New file** buttons.
- **Code actions** (editor right-click → LocalAI): Explain, Fix / Improve, Document, Generate Tests.
- **Inline completions** (opt-in): ghost-text completions from a separate, faster model if you want one.
- **Enterprise / air-gap friendly:** the key lives in the OS keychain, with `x-bf-vk` virtual keys supported. You can use a private CA bundle and extra headers, and set defaults from environment variables for fleet roll-out.

## Quick start

1. **LocalAI: Set Bifrost Endpoint URL** → e.g. `http://bifrost.internal:8080`. `/v1` is added for you.
2. If your gateway needs auth, run **LocalAI: Set Bifrost API Key / Virtual Key**. For Bifrost virtual keys, set `localai.bifrost.authHeader` to `x-bf-vk`.
3. **LocalAI: Select Chat Model**, then start chatting.

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `localai.bifrost.baseUrl` | `""` → `$BIFROST_BASE_URL` → `http://localhost:8080` | Gateway URL |
| `localai.bifrost.authHeader` | `authorization` | `authorization` (Bearer), `x-bf-vk`, `x-api-key` or `none` |
| `localai.bifrost.extraHeaders` | `{}` | Extra headers on every request |
| `localai.bifrost.caCertPath` | `""` → `$BIFROST_CA_CERT` | PEM file for an internal CA |
| `localai.bifrost.rejectUnauthorized` | `true` | TLS verification |
| `localai.bifrost.models` | `[]` | Extra or fallback model IDs |
| `localai.bifrost.modelFilter` | `""` | Regex to limit the picker |
| `localai.model` | `""` | Chat model |
| `localai.inlineCompletions.enabled` | `false` | Ghost-text completions |
| `localai.inlineCompletions.model` | `""` (chat model) | Completion model |

The API key is read from VS Code SecretStorage first, then from `$BIFROST_API_KEY`.

> **Proxies:** VS Code applies its `http.proxy` settings to extensions. If an internal Bifrost host is reached through a corporate proxy by mistake, add the host to `http.noProxy`.

## Develop

```bash
npm install
npm test          # unit tests + client tests against tools/mock-bifrost
npm run package   # -> dist/localai-bifrost.vsix
```

Press `F5` in VS Code (with the repo opened) to launch an Extension Development Host. For a gateway-free demo, run `node ../tools/mock-bifrost/server.mjs` and point the extension at `http://localhost:8080`.
