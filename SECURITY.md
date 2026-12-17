# 安全边界

本工具仅用于用户拥有或已获得明确授权的目标。

- 本工具不内置 scope 白名单（0.9.1 起移除 `--scope` / `--no-scope`）；使用前请自行确认目标已获授权，仅访问你拥有或已获明确授权的目标。
- 不要提交 `.open-cloudflare/`、Cookie、`cf_clearance`、浏览器 profile、原始请求或响应正文。
- 证据 case 目录为 `0700`，JSON / 正文 / `--out` / `--jar` / `--turnstile-out` 文件为 `0600`；元数据已脱敏，正文不脱敏。
- 只有在确认要清理工具管理的 profile 时才使用 `--reset-profile`；自定义 `--profile` 需显式 `--force-reset`。
- 发现凭证泄露时应立即轮换并删除历史记录。
- 仓库若要发布到 GitHub，应先确认是否应保持私有以及访问名单。
