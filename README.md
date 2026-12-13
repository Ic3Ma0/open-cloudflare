<div align="center">

<img src="./assets/banner.svg" width="100%" alt="open-cloudflare banner">

<h1>open-cloudflare</h1>

**Cloudflare fetching for the agent era.**

[English](README.md) · [简体中文](README.zh-CN.md)

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![Tests](https://img.shields.io/badge/tests-18%20passing-brightgreen)
![Scope](https://img.shields.io/badge/scope-fail--closed-blue)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux-lightgrey)

</div>

> **Authorized targets only.** Create an explicit scope file before running the tool. open-cloudflare is designed for controlled development, testing, and automation, not for an unauthenticated public service.

## Why open-cloudflare?

| | Capability | What it means |
|---|---|---|
| 🧠 | **Agent-native output** | Every operation returns one JSON object with stable result states and actionable `next_steps`. |
| 🪶 | **Zero npm dependencies** | Node.js 22 and a local Chrome or chromium-headless-shell are enough. |
| 🌐 | **Real HTTP semantics** | Fetch arbitrary methods, headers and bodies inside the challenge-cleared browser context, then read the actual status and response headers. |
| 🛡️ | **Fail-closed scope** | A missing or empty `.open-cloud-fire/scope.txt` blocks network access by default. |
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

mkdir -p .open-cloud-fire
cp examples/scope.txt .open-cloud-fire/scope.txt
# Add only the domains you are authorized to test.

./bin/open-cloud-fire doctor
./bin/open-cloud-fire fetch --url https://target.example/ --pretty
./bin/open-cloud-fire stop
```

## Commands

| Command | Purpose |
|---|---|
| `open-cloud-fire fetch` | Clear a browser challenge and fetch a page or API response. |
| `open-cloud-fire fetch --request` | Replay a raw HTTP request saved from Burp or curl. |
| `open-cloud-fire solve` | Clear a challenge and inspect `cf_clearance` and cookie metadata. |
| `open-cloud-fire export` | Export cookies and UA for a separate HTTP client. |
| `open-cloud-fire doctor` | Check scope, browser discovery, profile, port and evidence configuration. |
| `open-cloud-fire stop` | Stop the browser started by this project. |

```bash
./bin/open-cloud-fire fetch --url https://target.example/ --pretty
./bin/open-cloud-fire fetch --headless --click --url https://target.example/ --pretty
./bin/open-cloud-fire fetch --browser shell --widget managed --click \
  --url https://target.example/login --pretty
```

## Structured output

```json
{
  "tool": "open-cloud-fire",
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

## Project layout

```text
open-cloudflare/
├── bin/open-cloud-fire      executable entry point
├── open-cloud-fire.mjs      CLI orchestration and scope policy
├── lib/
│   ├── browser.mjs          browser discovery, launch and CDP connection
│   ├── page.mjs             page state, challenge handling and in-page fetch
│   ├── request.mjs          URL and raw HTTP parsing
│   ├── classify.mjs         stable result classification
│   ├── evidence.mjs         evidence file creation
│   ├── redact.mjs           metadata redaction rules
│   └── stealth*.mjs|js      browser identity and page bootstrap
├── examples/
├── test/
└── SECURITY.md
```

## Security model

- `.open-cloud-fire/` is ignored by Git.
- Scope defaults to `.open-cloud-fire/scope.txt`.
- Captured metadata is redacted, but response bodies and screenshots may still contain sensitive data.
- Exported cookies and client hints are credentials. Store and delete them carefully.
- `--no-scope` is reserved for isolated, explicitly authorized fixtures.

Read [SECURITY.md](./SECURITY.md) before using the project with real systems.

## Development

```bash
npm test
node --check open-cloud-fire.mjs
./bin/open-cloud-fire version
```

## Scope

open-cloudflare covers the Cloudflare browser layer only. It deliberately excludes SafeLine, WAF payload libraries, mutation engines, and automatic differential bypass searches.

<div align="center">

**Built for controlled research and agent workflows.**

</div>
