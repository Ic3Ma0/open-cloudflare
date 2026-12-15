# CLAUDE.md

本仓库给自动化 agent 的规则以 [AGENTS.md](AGENTS.md) 为准；完整 CLI 使用说明运行 `./bin/open-cloudflare skill`（或 `open-cloudflare skill`）查看，也可以直接读 [SKILL-GUIDE.md](SKILL-GUIDE.md)。

- 入口 skill：[skills/open-cloudflare/SKILL.md](skills/open-cloudflare/SKILL.md)（安装到 agent 技能目录：`sh scripts/install-agent-skill.sh`）。
- 最短闭环：`./bin/open-cloudflare doctor` → `./bin/open-cloudflare fetch --url <url> --click --widget auto --pretty` → `./bin/open-cloudflare stop`。
- 安全：只访问授权目标；不打印/提交 cookie、`cf_clearance`、Turnstile token、profile、正文；证据 0600/0700；`--reset-profile` 需用户同意。
- 验证：`npm test`、`npm run test:browser`。
