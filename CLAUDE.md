# CLAUDE.md

本仓库给自动化 agent 的规则以 [AGENTS.md](AGENTS.md) 为准；完整 CLI 使用说明运行 `./bin/open-cloudflare --help`（或 `open-cloudflare --help`）查看，也可以直接读 [SKILL-GUIDE.md](SKILL-GUIDE.md)。

- 命令面：只有 `fetch`（过盾发请求，`--solve-only` 只看挑战状态）和 `export`（导出凭据，`--jar` 写凭据文件）；元操作用标志 `--version` / `--help` / `--check` / `--stop`。旧子命令与截图/录屏能力已移除，传入会报迁移提示。
- 入口 skill：[skills/open-cloudflare/SKILL.md](skills/open-cloudflare/SKILL.md)（安装到 agent 技能目录：`sh scripts/install-agent-skill.sh`）。
- 最短闭环：`./bin/open-cloudflare --check` → `./bin/open-cloudflare fetch --url <url> --click --widget auto --pretty` → `./bin/open-cloudflare --stop`。
- **触发时机**：先用普通 HTTP/浏览器访问；**只有实际遇到 Cloudflare 挑战**（403 `cf-mitigated: challenge` / `Just a moment...` / `Verify you are human` / 登录页 `.cf-turnstile` / 需要 `cf_clearance`）才用 open-cloudflare。普通网站、普通 API、非 CF 403 不要调用，也不要在任务开始时对所有 URL 预先调用。
- 安全：只访问授权目标；不打印/提交 cookie、`cf_clearance`、Turnstile token、profile、正文；证据 0600/0700；`--reset-profile` 需用户同意。
- Linux（Kali/Debian）：`sudo apt-get install -y nodejs chromium-headless-shell`；`--check` 的 `identity` 可看 UA/平台；Linux VM 实测与调参见 `LINUX-VM-BENCH.md`。
- 验证：`npm test`、`npm run test:browser`。
