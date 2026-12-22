# ![open-cloudflare](./assets/overview.svg)

**English** · [简体中文](README.zh-CN.md)　 · 　Node.js ≥ 22　 · 　[MIT](LICENSE)　 · 　[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

**open-cloudflare** — A zero-dependency Node.js CLI that clears Cloudflare challenges (Turnstile, managed challenge, `cf_clearance`) in **headless** Chromium and then fetches pages or APIs inside the cleared browser context. Built for agents, CI pipelines and servers — no desktop, no GUI, one command, one JSON.

## Highlights

- 🪶 **Under 500 MB memory** — the only engine is `chromium-headless-shell`: ~258 MB total RSS across 4 processes (~52 MB physical footprint in our macOS test), versus ~950–1,050 MB for full Chrome / typical Selenium-style browser stacks.
- 🥷 **Headless by design** — `chromium-headless-shell` only; no window, no display server. Runs on servers, containers and CI.
- 📦 **Zero npm dependencies** — Node.js ≥ 22 plus a `chromium-headless-shell` binary is all you need.
- 🧠 **Agent-native** — every call returns one JSON object with a stable `result`, exit codes and actionable `next_steps`; an agent skill is included.
- 🌐 **Real HTTP semantics** — send arbitrary methods, headers and bodies inside the cleared page context, or replay a raw request saved from Burp / curl.
- 🔁 **Clear once, reuse** — keep clearance in the same profile/browser; export cookies and UA (`export --jar`) for curl / requests / httpx.
- 🧾 **Safer diagnostics** — redacted evidence written as `0600` files inside `0700` case directories.

## What it does

Cloudflare sits between your script and the site: plain `curl` gets a challenge page (403 `cf-mitigated: challenge`, *Just a moment...*, *Verify you are human*, or an embedded `.cf-turnstile`) instead of the content. open-cloudflare drives a real headless browser through the challenge — clicking interactive Turnstile checkboxes, solving managed challenges, fetching embedded Turnstile tokens — and then issues your request from inside that cleared session.

| You want to… | Command |
|---|---|
| fetch a page/API behind a Cloudflare challenge | `open-cloudflare fetch --url <url>` |
| click an interactive "Verify you are human" checkbox | `open-cloudflare fetch --click --url <url>` |
| solve an embedded Turnstile and save the token | `open-cloudflare fetch --widget auto --turnstile-out token.json --url <url>` |
| replay a raw HTTP request | `open-cloudflare fetch --request request.txt` |
| reuse `cf_clearance` cookies from another HTTP client | `open-cloudflare export --jar cookies.json` |
| check only whether a challenge is present | `open-cloudflare fetch --solve-only --url <url>` |

### Measured on this machine (2026-12-15, macOS, same local page, isolated profile, single run)

| Engine | Processes | RSS sum* | Physical footprint* | First fetch | Reused fetch |
|---|---:|---:|---:|---:|---:|
| chromium-headless-shell 148 (the only engine) | 4 | ~258 MB | **~52 MB** | 3.3 s | 3.0 s |
| Full Chrome 158 (`--headless=new`, removed in 0.10.0, for reference) | 11–12 | ~951–1077 MB | ~231–269 MB | 1.5 s | 0.53 s |

\* RSS sums double-count shared memory; physical footprint comes from macOS `footprint`. Single run on one machine — use it for order-of-magnitude comparison; average several runs before quoting exact numbers.

**Why only chromium-headless-shell?** 4 processes and ~52 MB footprint is what makes unattended, parallel and CI runs practical. Common browser-automation stacks (full Chrome, Selenium, DrissionPage) typically sit at 1–1.5 GB; open-cloudflare stays well below 500 MB. If a target needs full-Chrome-only features (for example strong WebGL), use a separate browser rather than adding 1 GB back to the tool. Note that shell reuse is currently slower in our local test (~3 s vs ~0.5 s); for parallel instances give each one its own `--port` / `--profile`.

### When to use it / when not to

| Scenario | Recommendation |
|---|---|
| Agent automated testing, repeated requests to the same site | ✅ open-cloudflare: clear once, reuse, JSON contract |
| CI, servers, no graphical session | ✅ open-cloudflare (chromium-headless-shell, no window) |
| Reusing a user's logged-in desktop browser session, heavy page interaction, manual verification | Use your browser tool or a human instead |
| Image / SMS / voice captcha, rule-layer WAF bypass | ❌ Out of scope — only interactive Cloudflare challenges are handled |

## Agent skill

For agents, install the CLI shim and skill once:

```bash
sh scripts/install-agent-skill.sh
```

- **Entry skill**: `skills/open-cloudflare/SKILL.md` — linked into `~/.agents/skills/open-cloudflare` (also `~/.claude/skills` and `~/.codex/skills`). It tells the agent to run `open-cloudflare --help` and follow the output.
- **Full manual**: `SKILL-GUIDE.md`, printed by `open-cloudflare --help` — commands, all options, protection playbooks (non-interactive managed, interactive checkbox, embedded Turnstile), result/exit codes, security and troubleshooting.
- **References**: `skills/open-cloudflare/references/install.md`, `security.md`, `turnstile.md`.
- **Project memory**: `CLAUDE.md` (Claude Code) and `AGENTS.md` (short contract) point agents to the same manual.
- **On-demand trigger**: the skill is invoked only after a Cloudflare challenge is actually hit — not for every site; see the trigger rules in `skills/open-cloudflare/SKILL.md`.
- **Linux**: `sudo apt-get install -y nodejs chromium-headless-shell`; headless shell 156 works on Kali arm64 (real-site retest passes; embedded Turnstile tokens auto-issued; `glassdoor` passes with default auto tabs in 0.12.0). Defaults are `--page-tabs auto` / `--widget-tabs auto`, with numeric values as fallback.

## Execution flow

```mermaid
flowchart LR
  A[CLI request] --> C[Launch or reuse headless shell]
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

./bin/open-cloudflare --check
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare --stop
```

## Commands

| Command / flag | Purpose |
|---|---|
| `open-cloudflare fetch` | Clear a browser challenge and fetch a page or API response. |
| `open-cloudflare fetch --request` | Replay a raw HTTP request saved from Burp or curl. |
| `open-cloudflare fetch --solve-only` | Clear a challenge and inspect `cf_clearance` and cookie metadata. |
| `open-cloudflare export` | Export cookies and UA for a separate HTTP client; `--jar <file>` writes a credential file. |
| `open-cloudflare --check` | Check browser discovery, profile, port and evidence configuration. |
| `open-cloudflare --stop` | Stop the browser started by this project. |
| `open-cloudflare --version` / `--help` | Version / full manual. |

```bash
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare fetch --click --url https://target.example/ --pretty
./bin/open-cloudflare fetch --widget auto --turnstile-out token.json \
  --warm-url https://target.example/login --url https://target.example/login --pretty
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

Exit codes: `0` for `passed` / `solved` / `exported`; `1` for `challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` / request, runtime, environment or browser failures; `2` for usage errors.

## Project layout

```text
open-cloudflare/
├── bin/open-cloudflare      executable entry point
├── open-cloudflare.mjs      dispatch entry: argument parsing, meta flags, error output
├── lib/
│   ├── cli.mjs              version, synchronous stdout, JSON output, usage errors
│   ├── options.mjs          argument parsing and validation (including removed-option hints)
│   ├── session.mjs          session layer: shell lifecycle, warm-up, cookie/UA collection
│   ├── commands/
│   │   ├── fetch.mjs        fetch command (retry, evidence, --solve-only)
│   │   └── export.mjs       export command (json/cookie/curl, --jar)
│   ├── browser.mjs          chromium-headless-shell discovery, launch and CDP connection
│   ├── page.mjs             page state, challenge handling and in-page fetch
│   ├── request.mjs          URL and raw HTTP parsing
│   ├── classify.mjs         stable result classification
│   ├── evidence.mjs         private evidence file creation
│   ├── redact.mjs           metadata redaction rules
│   └── stealth*.mjs|js      browser identity and page bootstrap
├── skills/open-cloudflare/  agent entry skill + references (install/security/turnstile)
├── scripts/                 install-agent-skill.sh (CLI shim + skill symlinks)
├── CLAUDE.md                Claude Code project memory (points to AGENTS/SKILL-GUIDE)
├── SKILL-GUIDE.md           full CLI manual, printed by `open-cloudflare --help`
├── examples/
├── test/                    offline unit tests (node:test)
├── selftest.mjs             browser E2E selftest against a local fixture
└── SECURITY.md
```

## Security model

- `.open-cloudflare/` is ignored by Git.
- No built-in scope allowlist: target authorization is the operator's responsibility (`--scope` / `--no-scope` were removed in 0.9.1).
- Case directories are `0700`; evidence JSON, body files and `--out` / `--jar` / `--turnstile-out` files are `0600`.
- Captured metadata is redacted, but response bodies may still contain sensitive data.
- Exported cookies and client hints are credentials. Store and delete them carefully.

Read [SECURITY.md](./SECURITY.md) before using the project with real systems.

## Development

```bash
npm test                 # 38 offline unit tests (node:test)
npm run test:browser     # 33 browser E2E checks against a local fixture; runs chromium-headless-shell (no window), starts once
node --check open-cloudflare.mjs
./bin/open-cloudflare --version
```

## Feature scope

open-cloudflare covers the Cloudflare browser layer only. It deliberately excludes SafeLine, WAF payload libraries, mutation engines, and automatic differential bypass searches.

<div align="center">

**Built for controlled research and agent workflows.**

</div>

<details>
<summary>Release history</summary>

## What's new in 0.15.0

- **Further option diet**: removed redundant `--fresh` (run `--stop` instead), `--no-widget` (use `--widget off`) and the no-op `--json` (output is already JSON); passing them returns a migration hint. Removed dead page state, unused helpers and historical benchmark/delivery documents, and deduplicated file-permission code.
- Tests: 38 offline unit tests + 33 browser checks.

## What's new in 0.14.0

- **Smaller command surface**: only two top-level commands remain — `fetch` (clear challenge + send request) and `export` (clear challenge + export credentials). Version/help/environment check/stop the browser are now flags: `--version` / `--help` / `--check` / `--stop`. The old `solve` / `doctor` / `stop` / `skill` / `version` commands return a migration hint.
- **`solve` folded in**: inspect challenge status with `fetch --solve-only`; write a credential file with `export --jar <file>`.
- **Screenshot and video removed**: `--shot`, `--video`, the associated auto-screenshot/recording wiring and the orphaned `lib/record.mjs` module are gone (they were debugging conveniences, not part of the tool's purpose).
- **Clearer architecture**: the shared session flow lives in `lib/session.mjs`; commands live in `lib/commands/fetch.mjs` / `lib/commands/export.mjs`; argument parsing and CLI helpers live in `lib/options.mjs` / `lib/cli.mjs`.
- Tests: 37 offline unit tests + 33 browser checks.

## What's new in 0.12.0

- **Auto Tab discovery**: page-level `--page-tabs` now defaults to `auto`; `--widget managed` (no `--widget-tabs`, or `--widget-tabs auto`) locates the Turnstile host by matching focus rectangles before pressing Space — it only moves focus and never blind-clicks, falling back to the old count when no visible target exists. Explicit `--page-tabs N` / `--widget-tabs N` still work. Removes manual Tab guessing and the login-page misclick risk.
- **`--disable-media`**: skips images, CSS, fonts and audio/video by resource type via the Fetch domain (scripts, XHR and in-page fetches are unaffected); saves bandwidth/memory on media-heavy pages.
- **Tests**: 31 browser checks (new: auto page-tabs skipping a preceding link, managed auto-widget click, media blocking) + 33 offline unit tests; Mac and Kali arm64 both pass.

## What's new in 0.11.4

- **Regression fix (found during the FlareSolverr comparison)**: 0.11.3 changed the Turnstile iframe `Accept-Language` override to `en-US,en`, which made real Cloudflare challenges fail (`challenged` after 60s, e.g. bleepingcomputer) while 0.11.2 passed. The iframe override is back to `en-US` (`iframeUaOverride`, with a regression test); the formFactors / `navigator.platform` / Linux `platformVersion` changes and the Linux `--password-store=basic` fix are kept.
- Tests: 33 offline unit tests + 28 browser checks.

## What's new in 0.11.3

Linux-first fixes (validated on a Kali arm64 VM):

- **No more keyring hang on headless Linux**: Chrome navigation could block on D-Bus `org.freedesktop.secrets` in a VM without an unlocked keyring; Linux launches now pass `--password-store=basic`.
- **Linux identity aligned with real Chromium 156** (probed in the VM): `navigator.platform` is now per-platform (`Linux x86_64` / `MacIntel` / `Win32`) instead of always `MacIntel`; Linux UA-CH `platformVersion` is empty like real Chrome; `formFactors: ["Desktop"]` added. `doctor` now prints the effective `identity` for A/B debugging.
- **Linux discovery**: Playwright `linux-arm64` headless-shell path; install docs cover `apt-get install nodejs chromium-headless-shell` (Kali/Debian).
- **Tests**: identity / launch-arg unit tests; now 32 offline unit tests + 28 browser checks.

## What's new in 0.11.2

- **On-demand skill trigger**: the `open-cloudflare` entry skill now triggers only after a Cloudflare challenge is actually encountered (403 `cf-mitigated: challenge`, `Just a moment...`, `Verify you are human`, `.cf-turnstile`, or needing `cf_clearance`); it explicitly says not to call it for normal sites/APIs or preemptively for every URL. `bootstrap` metadata removed. The same trigger rules are in `SKILL-GUIDE.md`, `CLAUDE.md`, `AGENTS.md` and `QUICKSTART.md`.
- Tests: 29 offline unit tests + 28 browser checks.

## What's new in 0.11.1

- **Agent skill + full manual**: entry skill `skills/open-cloudflare/SKILL.md` is auto-discoverable; agents run `open-cloudflare skill` and follow the expanded `SKILL-GUIDE.md` full CLI manual (protection playbooks, all options, result/exit codes, security, troubleshooting). References: install, security, Turnstile playbook.
- **One-command setup**: `sh scripts/install-agent-skill.sh` installs the `open-cloudflare` CLI shim in `~/.local/bin` and links the skill into `~/.agents/skills`, `~/.claude/skills` and `~/.codex/skills`; `bin/open-cloudflare` now follows symlinks.
- **Project memory**: `CLAUDE.md` + `AGENTS.md` point agents to the contract and manual.
- Tests: 29 offline unit tests + 28 browser checks.

## What's new in 0.11.0

- **Keyboard challenge solving (FlareSolverr-style)**: `Tab×N + Space` + button click replaces coordinate clicks. Clicking starts only after a Turnstile iframe / `Verify you are human` button is detected, with a 10s grace so auto-passing sites are not clicked. Interactive sites (neogaf / dvwa) went from ~37s to ~20s; auto-passing sites (bleepingcomputer / resetera) get 0 clicks.
- **Safer embedded Turnstile handling**: `--tabs` is split into `--page-tabs` / `--widget-tabs`; `--widget managed` only clicks when `--widget-tabs` is given (3s grace for auto-issued tokens) and no longer blind-clicks 1..8.
- **`--turnstile-out <file>`**: optionally write the embedded Turnstile token to a 0600 JSON file for external HTTP clients; stdout and logs still expose only `token_len`.
- **Fixes**: navigation no longer trusts a stale document; the focus-helper DOM node is removed after clicking; the fixed 2s post-click wait is gone; click records include `widget` and the Tab focus target.
- Tests: 28 offline unit tests + 28 browser checks. On a DVWA login page with page challenge + embedded Turnstile: single-command solve ~18.5s (3/3, 0 misclicks); FlareSolverr needed a two-step session (median 24.8s) and its single-shot call got no token.

## What's new in 0.10.0

- **Full Chrome engine removed**: open-cloudflare now runs only `chromium-headless-shell`. `--browser`, `--headless`, `--visible`, `--chrome` and `--ua` are gone (passing them returns a usage error); use `--shell <path>` or `OCF_SHELL` to point at the binary.
- `doctor` reports `shell` and `running` only; `browser` blocks in `fetch` / `solve` / `export` no longer include `engine` or `headless`.
- Tests: 25 offline unit tests + 23 browser checks.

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

</details>

## Disclaimer

This tool is intended for authorized security testing and research on systems you own or have explicit permission to test. You are solely responsible for how you use it; the authors accept no liability for misuse or damages. There is no built-in target allowlist — confirm authorization yourself, and keep browser profiles, cookies and response bodies private.

## License

[MIT](LICENSE) © 2026 Miles Li (Ic3Ma0). Not affiliated with or endorsed by Cloudflare, Inc.; the name refers only to the challenge format this tool interacts with.

Contributions are welcome under [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
