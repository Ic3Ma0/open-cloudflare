---
name: open-cloudflare
description: "仅当访问目标时已经遇到 Cloudflare 挑战才使用：HTTP 403 且带 cf-mitigated: challenge / 页面 Just a moment... / Perform security verification / Verify you are human / 登录页嵌入 .cf-turnstile，或需要 cf_clearance 才能继续时。先正常用 curl/fetch/浏览器访问，普通网页、普通 API、已正常返回的站点不要调用本 skill（也不要在任务开始时对所有 URL 预先调用）。不处理 DataDome/CloudFront/雷池等非 CF 防护、规则层 WAF、图像/短信/语音验证码。open-cloudflare 是零依赖 Node CLI，只用 chromium-headless-shell 过盾并在浏览器上下文发真实 HTTP 请求、导出 cookie+UA。"
metadata:
  version: "0.14.0"
  date: "2026-12-17"
---

# open-cloudflare

Before any Cloudflare challenge / Turnstile / cf_clearance task, run:

```bash
open-cloudflare --help
```

(or `./bin/open-cloudflare --help` inside the repo) and follow its output. It prints
the full CLI usage guide (`SKILL-GUIDE.md`) matching the installed version. Run it
again after updating open-cloudflare, or when any output says to.

The guide ends with a line starting `[open-cloudflare:help] end of guide`. If that
line is missing, the output was truncated: save it to a file and read it in parts,
for example `open-cloudflare --help > "$TMPDIR/open-cloudflare-guide.md"`.

## 触发条件（先判断，再调用——不要对每个网站都触发）

本 skill 是**按需触发**：只有当访问过程中**实际遇到 Cloudflare** 时才调用，不要在任务开始时对所有目标预先调用，也不要因为它存在就拿它替代普通浏览器/HTTP 工具。

1. 先用普通 HTTP 客户端（curl / fetch / 代码）或普通浏览器访问目标。
2. 只有出现以下任一信号才触发本 skill：
   - HTTP 403 且带 `cf-mitigated: challenge`（或 `cf-ray` + 页面 `Just a moment...` / `Performing security verification`）
   - 页面出现 `Verify you are human` 或 `.cf-turnstile` 嵌入组件
   - 之前的 `cf_clearance` 失效 / 再次 403 挑战
   - 需要把 `cf_clearance` 或 Turnstile token 交给后续请求
3. 以下情况**不要调用**：
   - 正常 200 页面/API、普通 4xx、非 CF 的 403（DataDome、CloudFront、雷池、自定义规则层拦截）——本工具不处理，会返回 `blocked`
   - 普通网页抓取、表单填写、登录态浏览 → 用 `ego-browser` 或普通 HTTP 客户端
   - 没有被 CF 挡住的文件下载/接口调用
4. 同一任务里只对**真正被 CF 挡住**的目标使用；一次过盾后复用同一 profile/cookies 继续发请求，不要每个 URL 都起一次。
5. 如果你已经通过 `open-cloudflare fetch/export` 访问（例如上一步已经过盾），直接按本说明继续，不需要再次“触发 skill”。

## Short version

- Authorized targets only. There is no built-in scope allowlist (removed in 0.9.1).
- Two commands only: `fetch` (clear challenge + send request; `--solve-only` to inspect challenge status without a business request) and `export` (cookies + UA as json / cookie / curl; `--jar <file>` for a 0600 credential file). Meta flags: `--version`, `--help`, `--check`, `--stop`.
- 先确认真的遇到了 CF 挑战（见上），再用：`open-cloudflare fetch --url <url> --click --widget auto --pretty`
  - auto-pass managed challenge: 0 clicks; interactive checkbox: 1 click after a
    10s grace; embedded Turnstile: `--widget auto` waits for the token (no click).
  - external HTTP client needs the Turnstile token: add `--turnstile-out token.json`
    (0600; stdout/logs only expose `token_len`).
- Auto Tab discovery: `--page-tabs` defaults to `auto` and `--widget managed`
  locates the Turnstile host by focus rectangle (no blind clicks); explicit
  `--page-tabs <N>` / `--widget-tabs <N>` still work. `--disable-media` skips
  images/CSS/fonts/media.
- Never print or commit cookies, `cf_clearance`, Turnstile tokens, profile files,
  request/response bodies; stop on `blocked` / `throttled`; no image/SMS/voice
  captcha; no rule-layer bypass; no `--reset-profile` without user consent.
- Finish with `open-cloudflare --stop` when done.

## References

- [Install / command not found](references/install.md) — CLI shim, chromium-headless-shell
  discovery, `--check`, tests.
- [Security and authorization](references/security.md) — credential/token handling,
  evidence permissions, retry/stop rules.
- [Turnstile playbook](references/turnstile.md) — non-interactive vs interactive vs
  embedded widget, `--page-tabs` / `--widget-tabs`, `--turnstile-out`, known limits.
- Project docs in the repo: `AGENTS.md` (short contract), `SKILL-GUIDE.md` (full
  manual), `README.md`, `SECURITY.md`.
