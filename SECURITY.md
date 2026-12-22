# 安全边界

本工具仅用于用户拥有或已获得明确授权的目标。

- 本工具不内置 scope 白名单（0.9.1 起移除 `--scope` / `--no-scope`）；使用前请自行确认目标已获授权，仅访问你拥有或已获明确授权的目标。
- 不要提交 `.open-cloudflare/`、Cookie、`cf_clearance`、浏览器 profile、原始请求或响应正文。
- 证据 case 目录为 `0700`，JSON / 正文 / `--out` / `--jar` / `--turnstile-out` 文件为 `0600`；元数据已脱敏，正文不脱敏。
- 只有在确认要清理工具管理的 profile 时才使用 `--reset-profile`；自定义 `--profile` 需显式 `--force-reset`。
- 发现凭证泄露时应立即轮换并删除历史记录。
- 仓库不包含任何运行状态、凭证或浏览器 profile；使用前请确认目标获得授权。

## 报告漏洞

请勿在公开 issue 中披露漏洞。请通过本仓库 GitHub 页面的 **Security → Report a vulnerability** 私下向维护者报告，并尽量附上复现步骤、影响范围和受影响的版本。

- 支持版本：当前发布版本（见 `package.json` 的 `version` 字段）；更早版本仅在可能时一并修复。
- 响应时限：维护者尽力在 7 天内确认收到，并在 30 天内给出初步评估。这是个人项目，响应时间为尽力而为。
