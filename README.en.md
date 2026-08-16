# dsh-browser-agent

Browser automation **+** vision for **text-only LLMs** (DeepSeek, etc.).

Drive a real browser (Edge / Chrome / Chromium) with [Playwright](https://playwright.dev/), and give a text-only model "eyes" by turning screenshots into text through a vision model (Zhipu **GLM-4V** by default, or any OpenAI-compatible / local model).

Three forms:

- a **standalone CLI** — `browser-agent`
- a **DeepSeek Harness Cordis plugin** — registers native `browser_*` tools
- a **browser sidebar** — a right-side panel inside DSH mirroring the controlled browser (`plugins/sidebar/`)

No Python. Node 18+ only.

> 中文文档见 [README.md](README.md)。

## Why this exists

Tools like [browser-use](https://github.com/browser-use/browser-use) need a **multimodal** LLM to be the brain. If your main model is text-only, it can't see screenshots, so it can't drive the browser loop on its own.

```
text-only LLM (DeepSeek)  ← the brain: reads text, decides
        ▲  JSON description
vision model (GLM-4V)     ← the eyes: screenshot → text
        ▲  screenshot
Playwright browser        ← the hands: open / click / type / scroll
```

## Features

- **Persistent browser bridge** — one long-lived browser over a local HTTP API (login state survives).
- **Text-first grounding** — `snapshot` returns an element map (`ref`, tag, type, id, placeholder, text).
- **Vision on demand** — `see` / `vision` turn a screenshot/image into a structured description.
- **Three vision providers** — `glm` (free GLM-4V), `custom` (any OpenAI-compatible), `local` (Ollama / LM Studio / llama.cpp).
- **Auto browser detection** — Edge / Chrome / Chromium on Windows, macOS, Linux.
- **Attach mode** — drive an already-running browser over CDP (`BA_CDP_URL`).
- **Tab follow** — auto-switch to the newest tab/popup after a click.
- **Sidebar preview** — right-side panel in DSH mirroring the controlled browser (screenshot mirror, click/scroll fed back).

## Quick start

```bash
npm install
node cli.mjs start            # run the bridge (background)
node cli.mjs open "https://example.com"
node cli.mjs snapshot
node cli.mjs see "Describe this page and list clickable elements"
```

Or `npm link` to expose `browser-agent`.

## Commands

Server: `start`, `stop`
Control: `ping`, `open <url>`, `url`, `title`, `snapshot`, `text`, `html`, `screenshot <path> [-full]`, `click <ref>`, `type <ref> <text>`, `press <key>`, `scroll <dir>`, `frame`, `viewsize`, `click-at <x> <y>`, `scroll-at <x> <y> <dy>`, `eval <js>`, `wait <ms>`, `back`, `forward`, `tabs`, `newtab`
Vision: `see <prompt...>`, `vision <image> <prompt...>` (both accept `--provider`, `--thinking`, `--model`, `--api-key`)

## Vision setup

```bash
export GLM_API_KEY="your-key"          # GLM (default, free)
# or
export VLM_PROVIDER=custom VLM_BASE_URL=... VLM_MODEL=... VLM_API_KEY=...
# or
export VLM_PROVIDER=local              # Ollama / LM Studio / llama.cpp
```

> If `GLM_API_KEY` only lives in the Windows user registry (e.g. the harness started before the key was set), you can instead write it to a `.glm-key` file in the project root — `vlm.mjs` reads it as a fallback (the file is gitignored).

## Environment variables

`BA_PORT` (9333), `BA_HEADLESS` (0), `BA_VIEWPORT` (1440x900), `BA_BROWSER` (auto), `BA_PROFILE`, `BA_CDP_URL`, `BA_BRIDGE_URL`,
`VLM_PROVIDER` (glm), `GLM_API_KEY`, `VLM_BASE_URL`, `VLM_MODEL`, `VLM_API_KEY`, `VLM_LOCAL_MODEL`.

## DeepSeek Harness

See [`SKILL.md`](SKILL.md) (Chinese) and [`plugins/cordis/README.md`](plugins/cordis/README.md) for the
Cordis plugin that registers `browser_*` tools, and [`plugins/sidebar/README.md`](plugins/sidebar/README.md)
for the right-side browser sidebar.

Two install paths:

- **Formal package + agent preset (persistent, recommended)** — copy `dsh-browser-agent-cordis` into `${DSH_HOME}/profiles/node_modules/`, then `agentPresets.copy('standard', 'browser-agent')` and add one row. Sessions on that preset get all 10 tools.
- **Dynamic plugin (single session)** — paste `plugins/cordis/host.js` into `cordis_define` and run it.

Two sandbox gotchas:

1. Launching a browser may hit `spawn EPERM` — use elevated access or attach mode (`BA_CDP_URL`).
2. PowerShell HTTPS may fail with `SEC_E_NO_CREDENTIALS` — vision uses Node's TLS stack.

## License

[MIT](LICENSE)
