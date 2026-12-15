<div align="center">

<img src="./assets/banner.svg" width="100%" alt="open-cloudflare banner">

<h1>open-cloudflare</h1>

**Cloudflare fetching for the agent era.**

[English](README.md) · [简体中文](README.zh-CN.md)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Tests](https://img.shields.io/badge/tests-24%20unit%20%2B%2021%20browser-brightgreen)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)

</div>

> **Authorized targets only.** open-cloudflare has no built-in scope allowlist (removed in 0.9.1); you are responsible for ensuring every target is authorized. It is designed for controlled development, testing, and automation, not for an unauthenticated public service.

## Positioning: a low-memory Cloudflare channel for agents

open-cloudflare targets a concrete agent scenario: **automated testing or site access hits a Cloudflare challenge**. It clears the challenge with a real browser, then issues requests inside that cleared context — a drop-in replacement for `curl` / `fetch`.

It is not "an agent driving a desktop browser". The focus is four things:

- **Unattended** — one command, one JSON object (`result`, exit code, `next_steps`, evidence); no multi-turn screenshot → click → judge loop.
- **Low memory** — `--browser shell` (chromium-headless-shell) runs 4 processes; on a local single-page test it used **~52 MB** physical footprint vs **231–338 MB** (11–12 processes) for full Chrome — about 1/4–1/6.
- **Reusable** — clear once, then reuse clearance in the same profile/browser; request arbitrary methods, headers and bodies in the page context.
- **Embeddable** — Node 22 + zero npm dependencies; works in CI, servers and other headless sessions (`--headless` or `--browser shell`).

### Measured on this machine (2026-12-15, macOS, same local page, isolated profile, single run)

| Engine | Processes | RSS sum* | Physical footprint* | First fetch | Reused fetch |
|---|---:|---:|---:|---:|---:|
| `--browser shell` (chromium-headless-shell 148) | 4 | ~258 MB | **~52 MB** | 3.3 s | 3.0 s |
| `--headless` (Chrome 158, `--headless=new`) | 11–12 | ~951–1077 MB | **~231–269 MB** | 1.5 s | 0.53 s |
| Full Chrome (headed, offscreen window) | 11–12 | ~1046–1146 MB | **~303–338 MB** | 1.6 s | 0.54 s |

\* RSS sums double-count shared memory; physical footprint comes from macOS `footprint`. Single run on one machine — use it for order-of-magnitude comparison; average several runs before quoting exact numbers.

**Engine choice**: use `--browser shell` for low memory, batch/CI and no display; use `--headless` or full Chrome for faster reuse and better compatibility (strong WebGL, complex interactivity). Note that shell reuse is currently slower in our local test (~3 s vs ~0.5 s), so prefer `--headless` for high-frequency requests. For parallel instances, give each one its own `--port` / `--profile`.

An agent's own desktop browser tool can clear many challenges too, but it is usually interactive and desktop-bound; open-cloudflare turns that into a low-memory, unattended, reusable CLI contract.

### When to use it / when not to

| Scenario | Recommendation |
|---|---|
| Agent automated testing, repeated requests to the same site | ✅ open-cloudflare: clear once, reuse, JSON contract |
| CI, servers, no graphical session | ✅ `--headless` or `--browser shell` |
| Reusing a user's logged-in desktop browser session, heavy page interaction, manual verification | Use your browser tool or a human instead |
| Image / SMS / voice captcha, rule-layer WAF bypass | ❌ Out of scope — only interactive Cloudflare challenges are handled |

## What's new in 0.9.1

- **Scope allowlist removed**: `--scope`, `--no-scope` and `.open-cloudflare/scope.txt` are gone. Passing the old flags returns a clear usage error; request authorization is now the operator's responsibility.
- `scope` fields were removed from `fetch` / `solve` / `export` / `doctor` output.
- Tests updated: 24 offline unit tests + 21 browser checks.

## What's new in 0.9.0

- **Complete rename to open-cloudflare**: binary `open-cloudflare`, entry `open-cloudflare.mjs`, runtime directory `.open-cloudflare/` (breaking vs 0.8.0). Environment variables keep the `OCF_*` prefix.
- **Reliable stdout**: output is written synchronously, so JSON larger than 64 KiB is no longer truncated when piped to an agent (`execFile`/`spawn`).
- **Unified exit codes**: `0` only when `result=passed`; `blocked` / `throttled` / `auth_required` / `origin_error` return `1`; `2` means usage or environment error.
- **`--max-body` covers text responses**: large HTML/JSON is streamed and capped; `body_len` is always bytes.
- **Private evidence by default**: case directories are `0700`; JSON, body files, screenshots and `--out` files are `0600`.
- **Safer flags**: `--flag=false` is parsed correctly; `--reset-profile` only resets tool-managed profiles (`--force-reset` is required for a custom `--profile`).
- **More tests**: 30 offline unit tests and a 21-check browser selftest (`npm run test:browser`).

## Why open-cloudflare?

| | Capability | What it means |
|---|---|---|
| 🧠 | **Agent-native output** | Every operation returns one JSON object with stable result states and actionable `next_steps`. |
| 🪶 | **Zero npm dependencies** | Node.js 22 and a local Chrome or chromium-headless-shell are enough. |
| 🌐 | **Real HTTP semantics** | Fetch arbitrary methods, headers and bodies inside the challenge-cleared browser context, then read the actual status and response headers. |
| 🔁 | **Raw request replay** | Replay a raw HTTP request saved from Burp or curl, preserving method, headers and body. |
| 🧾 | **Safer diagnostics** | Request and response metadata are written as redacted v2 evidence with `0600` permissions. |
| 🧩 | **Two browser engines, one low-memory** | Full Chrome for speed and compatibility, or chromium-headless-shell for low-memory unattended runs (~52 MB footprint vs 231–338 MB in our local test). |

## Execution flow

```mermaid
flowchart LR
  A[CLI request] --> C[Launch or reuse Chrome]
  C --> D[Navigate and wait for Cloudflare]
  D --> E[Turnstile or trusted click]
  E --> F[Fetch inside the page context]
  F --> G[Classify response]
  G --> H[JSON + redacted evidence]
```

## Quick start

```bash
git clone https://github.com/Ic3Ma0/open-cloudflare.git
cd open-cloudflare

./bin/open-cloudflare doctor
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare stop
```

## Commands

| Command | Purpose |
|---|---|
| `open-cloudflare fetch` | Clear a browser challenge and fetch a page or API response. |
| `open-cloudflare fetch --request` | Replay a raw HTTP request saved from Burp or curl. |
| `open-cloudflare solve` | Clear a challenge and inspect `cf_clearance` and cookie metadata. |
| `open-cloudflare export` | Export cookies and UA for a separate HTTP client. |
| `open-cloudflare doctor` | Check browser discovery, profile, port and evidence configuration. |
| `open-cloudflare stop` | Stop the browser started by this project. |

```bash
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare fetch --headless --click --url https://target.example/ --pretty
./bin/open-cloudflare fetch --browser shell --widget managed --click \
  --url https://target.example/login --pretty
```

## Structured output

```json
{
  "tool": "open-cloudflare",
  "result": "passed",
  "ok": true,
  "status": 200,
  "final_url": "https://target.example/",
  "body_len": 12840,
  "clearance": {
    "challenge_seen": true,
    "solved": true
  }
}
```

A complete run also reports browser metadata, timing, turnstile state, redacted evidence paths and follow-up hints.

Exit codes: `0` only when `result` is `passed`; `1` for `challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` / request errors; `2` for usage or environment errors.

## Project layout

```text
open-cloudflare/
├── bin/open-cloudflare      executable entry point
├── open-cloudflare.mjs      CLI orchestration, argument parsing and output
├── lib/
│   ├── browser.mjs          browser discovery, launch and CDP connection
│   ├── page.mjs             page state, challenge handling and in-page fetch
│   ├── request.mjs          URL and raw HTTP parsing
│   ├── classify.mjs         stable result classification
│   ├── evidence.mjs         private evidence file creation
│   ├── redact.mjs           metadata redaction rules
│   └── stealth*.mjs|js      browser identity and page bootstrap
├── examples/
├── test/                    offline unit tests (node:test)
├── selftest.mjs             browser E2E selftest against a local fixture
└── SECURITY.md
```

## Security model

- `.open-cloudflare/` is ignored by Git.
- No built-in scope allowlist: target authorization is the operator's responsibility (`--scope` / `--no-scope` were removed in 0.9.1).
- Case directories are `0700`; evidence JSON, body files, screenshots and `--out` files are `0600`.
- Captured metadata is redacted, but response bodies and screenshots may still contain sensitive data.
- Exported cookies and client hints are credentials. Store and delete them carefully.

Read [SECURITY.md](./SECURITY.md) before using the project with real systems.

## Development

```bash
npm test                 # 24 offline unit tests (node:test)
npm run test:browser     # 21 browser E2E checks against a local fixture; runs headless Chrome (no window), starts once
node --check open-cloudflare.mjs
./bin/open-cloudflare version
```

## Feature scope

open-cloudflare covers the Cloudflare browser layer only. It deliberately excludes SafeLine, WAF payload libraries, mutation engines, and automatic differential bypass searches.

<div align="center">

**Built for controlled research and agent workflows.**

</div>
