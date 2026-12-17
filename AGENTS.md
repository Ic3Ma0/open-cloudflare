# open-cloudflare agent 使用约定

本文件是自动化 agent 的最短契约。仅可访问用户明确授权的目标。

> 完整使用说明：运行 `./bin/open-cloudflare --help`（或 `open-cloudflare --help`）读取 SKILL-GUIDE.md；入口 skill 在 `skills/open-cloudflare/SKILL.md`，安装到 agent 技能目录：`sh scripts/install-agent-skill.sh`；仓库 `CLAUDE.md` 指向同一契约。

0.15.0：在 0.14.0 命令面（`fetch` / `export` + `--version` / `--help` / `--check` / `--stop`）基础上继续精简：移除冗余选项 `--fresh`（先 `--stop`）、`--no-widget`（改用 `--widget off`）、`--json`（默认即 JSON），传入会报迁移提示。0.12.0 默认：页面级 `--page-tabs auto`、`--widget managed` 自动定位 Turnstile 控件（只聚焦不盲点）；`--disable-media` 可跳过图片/CSS/字体/音视频。

Linux 优先：`sudo apt-get install -y nodejs chromium-headless-shell`（实测 Kali arm64 + 156）；`--check` 的 `identity` 核对 UA/平台；Linux 无 keyring 自动 `--password-store=basic`；Linux 实测见 `LINUX-VM-BENCH.md`。

## 工具边界

- 版本：0.15.0
- 运行时：Node.js >= 22，零 npm 依赖；浏览器：chromium-headless-shell（唯一引擎）
- 唯一功能域：Cloudflare 浏览器挑战与浏览器内 HTTP 请求
- 不包含雷池、规则层 Payload、知识库、载荷变异或自动差分验证
- 命令入口：`./bin/open-cloudflare`
- **触发时机（按需）**：先用普通 HTTP/浏览器访问；只有**实际遇到 Cloudflare 挑战**（403 `cf-mitigated: challenge`、`Just a moment...`、`Verify you are human`、登录页 `.cf-turnstile`、需要 `cf_clearance`）才用本工具；普通网站/API/非 CF 403 不要调用，不要在任务开始时对所有 URL 预先调用。

## 最短闭环

```sh
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare --stop
```

环境不确定时先跑 `./bin/open-cloudflare --check`。

## 结果判断

| result | 退出码 | 含义 |
|---|---|---|
| `passed` | 0 | `fetch` 拿到业务响应 |
| `solved` | 0 | `fetch --solve-only` 挑战通过 |
| `exported` | 0 | `export` 成功导出凭据 |
| `challenged` | 1 | 挑战未完成，停止并记录 |
| `blocked` | 1 | 规则层拦截，不是挑战 |
| `throttled` | 1 | 触发限流，停止 |
| `auth_required` | 1 | 跳转到登录页 |
| `origin_error` | 1 | 挑战已通过，源站返回 5xx |
| `error` | 1 / 2 | 1=运行/环境/浏览器失败；2=用法错误（看 `error`） |

退出码契约：`passed` / `solved` / `exported` 返回 0；挑战/拦截/限流/源站错误返回 1；运行/环境/浏览器失败返回 1，用法错误返回 2。

## 硬规则

- 0.9.1 起不再内置 scope 白名单：目标授权由调用方自行确认，不要对未授权目标运行；旧参数 `--scope` / `--no-scope` 会被明确拒绝。
- 只支持 chromium-headless-shell：旧浏览器引擎选项已移除；二进制路径用 `--shell <path>` 或 `OCF_SHELL`。
- 旧子命令 `solve` / `doctor` / `stop` / `skill` / `version` 已移除，会返回迁移提示（分别改用 `fetch --solve-only` / `--check` / `--stop` / `--help` / `--version`）。
- 不打印、不提交 Cookie、`cf_clearance`、导出文件、profile、原始请求或响应正文。
- `--turnstile-out` 写出的 Turnstile token 等同凭据（0600）；不要打印、不要提交，默认 stdout/日志只输出 `token_len`。
- 同一目标最多记录两次挑战尝试，失败后停止。
- 遇到 `blocked` 或 `throttled` 不连续重放。
- 不尝试图像、短信或语音验证码。
- `--reset-profile` 会丢失登录态，未经用户明确要求不得使用；它只允许清理工具管理的 profile，自定义 `--profile` 需显式 `--force-reset`。
- 不把响应正文或 `--out` / `--jar` / `--turnstile-out` 文件随意外发；证据目录 0700、文件 0600，但正文未脱敏。
- 不要把这个仓库发布为公共 GitHub 仓库。

## 验证

```sh
npm test                 # 离线单测
npm run test:browser     # 浏览器端到端自测（本地靶场，chromium-headless-shell 无窗口）
./bin/open-cloudflare --version
./bin/open-cloudflare --help | tail -1
```

浏览器相关验证需要本机 chromium-headless-shell（Playwright 缓存里可自动发现），并应只指向授权的本地夹具。
