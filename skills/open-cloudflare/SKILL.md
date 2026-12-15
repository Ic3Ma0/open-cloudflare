---
name: open-cloudflare
description: 当目标站点有 Cloudflare 挑战/验证（Just a moment / Perform security verification / Verify you are human / 嵌入 Turnstile / cf_clearance）并需要在浏览器上下文里取回页面或 API 响应时使用。open-cloudflare 是零依赖 Node CLI，只用 chromium-headless-shell 过盾并执行真实 HTTP 请求、导出 cookie+UA；适合 agent 自动测试、抓取和接口调用。不处理雷池/DataDome/CloudFront 等非 CF 防护、规则层 WAF 或图像/短信/语音验证码。
metadata:
  version: "0.11.1"
  date: "2026-12-15"
  bootstrap: "true"
---

# open-cloudflare

Before any Cloudflare challenge / Turnstile / cf_clearance task, run:

```bash
open-cloudflare skill
```

(or `./bin/open-cloudflare skill` inside the repo) and follow its output. It prints
the full CLI usage guide (`SKILL-GUIDE.md`) matching the installed version. Run it
again after updating open-cloudflare, or when any output says to.

The guide ends with a line starting `[open-cloudflare:skill] end of guide`. If that
line is missing, the output was truncated: save it to a file and read it in parts,
for example `open-cloudflare skill > "$TMPDIR/open-cloudflare-skill.md"`.

## Short version

- Authorized targets only. There is no built-in scope allowlist (removed in 0.9.1).
- Typical call: `open-cloudflare fetch --url <url> --click --widget auto --pretty`
  - auto-pass managed challenge: 0 clicks; interactive checkbox: 1 click after a
    10s grace; embedded Turnstile: `--widget auto` waits for the token (no click).
  - external HTTP client needs the Turnstile token: add `--turnstile-out token.json`
    (0600; stdout/logs only expose `token_len`).
- `--widget managed` only clicks when `--widget-tabs <N>` is given; `--page-tabs <N>`
  controls page-level Tab count. `--tabs` is removed (split).
- Never print or commit cookies, `cf_clearance`, Turnstile tokens, profile files,
  request/response bodies; stop on `blocked` / `throttled`; no image/SMS/voice
  captcha; no WAF rule-layer bypass; no `--reset-profile` without user consent.
- Finish with `open-cloudflare stop` when done.

## References

- [Install / command not found](references/install.md) — CLI shim, chromium-headless-shell
  discovery, `doctor`, tests.
- [Security and authorization](references/security.md) — credential/token handling,
  evidence permissions, retry/stop rules.
- [Turnstile playbook](references/turnstile.md) — non-interactive vs interactive vs
  embedded widget, `--page-tabs` / `--widget-tabs`, `--turnstile-out`, known limits.
- Project docs in the repo: `AGENTS.md` (short contract), `SKILL-GUIDE.md` (full
  manual), `README.md`, `SECURITY.md`.
