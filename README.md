<div align="center">

<img src="./assets/banner.svg" width="100%" alt="open-cloudflare banner">

<h1>open-cloudflare</h1>

**Cloudflare fetching for the agent era.**

[English](README.md) · [简体中文](README.zh-CN.md)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Tests](https://img.shields.io/badge/tests-30%20unit%20%2B%2021%20browser-brightgreen)
![Scope](https://img.shields.io/badge/scope-fail--closed-blue)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)

</div>

> **Authorized targets only.** Create an explicit scope file before running the tool. open-cloudflare is designed for controlled development, testing, and automation, not for an unauthenticated public service.

## What's new in 0.9.0

- **Complete rename to open-cloudflare**: binary `open-cloudflare`, entry `open-cloudflare.mjs`, scope directory `.open-cloudflare/` (breaking vs 0.8.0). Environment variables keep the `OCF_*` prefix.
- **Fail-closed scope everywhere**: `fetch`, `solve`, `export` and `--warm-url` share one policy; a missing, unreadable or empty scope file refuses the request. `--no-scope=false` no longer disables the check.
- **Reliable stdout**: output is written synchronously, so JSON larger than 64 KiB is no longer truncated when piped to an agent (`execFile`/`spawn`).
- **Unified exit codes**: `0` only when `result=passed`; `blocked` / `throttled` / `auth_required` / `origin_error` return `1`; `2` means usage, environment or scope error.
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
| 🛡️ | **Fail-closed scope** | A missing or empty `.open-cloudflare/scope.txt` blocks network access by default. |
| 🧾 | **Safer diagnostics** | Request and response metadata are written as redacted v2 evidence with `0600` permissions. |
| 🧩 | **Two browser engines** | Use full Chrome in headed or headless mode, or the lighter chromium-headless-shell. |

## Execution flow

```mermaid
flowchart LR
  A[CLI request] --> B[Scope allowlist]
  B --> C[Launch or reuse Chrome]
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

mkdir -p .open-cloudflare
cp examples/scope.txt .open-cloudflare/scope.txt
# Add only the domains you are authorized to test.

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
| `open-cloudflare doctor` | Check scope, browser discovery, profile, port and evidence configuration. |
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
  },
  "scope": {
    "enforced": true,
    "allowed": true
  }
}
```

A complete run also reports browser metadata, timing, turnstile state, redacted evidence paths and follow-up hints.

Exit codes: `0` only when `result` is `passed`; `1` for `challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` / request errors; `2` for usage, environment or scope errors.

## Project layout

```text
open-cloudflare/
├── bin/open-cloudflare      executable entry point
├── open-cloudflare.mjs      CLI orchestration and scope policy
├── lib/
│   ├── browser.mjs          browser discovery, launch and CDP connection
│   ├── page.mjs             page state, challenge handling and in-page fetch
│   ├── request.mjs          URL and raw HTTP parsing
│   ├── classify.mjs         stable result classification
│   ├── scope.mjs            shared fail-closed scope policy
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
- Scope defaults to `.open-cloudflare/scope.txt`.
- Case directories are `0700`; evidence JSON, body files, screenshots and `--out` files are `0600`.
- Captured metadata is redacted, but response bodies and screenshots may still contain sensitive data.
- Exported cookies and client hints are credentials. Store and delete them carefully.
- `--no-scope` is reserved for isolated, explicitly authorized fixtures.

Read [SECURITY.md](./SECURITY.md) before using the project with real systems.

## Development

```bash
npm test                 # 30 offline unit tests (node:test)
npm run test:browser     # 21 browser E2E checks against a local fixture; starts Chrome once
node --check open-cloudflare.mjs
./bin/open-cloudflare version
```

## Scope

open-cloudflare covers the Cloudflare browser layer only. It deliberately excludes SafeLine, WAF payload libraries, mutation engines, and automatic differential bypass searches.

<div align="center">

**Built for controlled research and agent workflows.**

</div>
