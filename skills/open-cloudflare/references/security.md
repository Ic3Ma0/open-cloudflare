# 安全与授权边界

## 授权

- 只访问用户明确授权的目标。工具从 0.9.1 起不内置 scope 白名单（`--scope` / `--no-scope` 会报错）；授权由调用方确认。
- 这是受控测试/自动化工具，不是公共代理服务：不要对未授权站点运行，不要把 CLI/浏览器暴露给外部。

## 凭据与敏感数据

- Cookie（含 `cf_clearance`）、UA 与 Turnstile token 都等同凭据，需要与出口 IP 匹配复用。
- 不要打印、提交或外发：Cookie、`cf_clearance`、`--jar` / `--out` / `--turnstile-out` 文件、profile、原始请求/响应正文。
- `--turnstile-out <file>` 写 0600 JSON；stdout/日志只给 `token_len`。`export --jar`、`export --out`、`fetch --out` 都是 0600。
- 证据目录 0700、文件 0600；元数据脱敏，但响应正文未脱敏，别随意外发。
- 不要把本仓库发布为公共 GitHub 仓库。

## 行为规则

- 遇到 `blocked` / `throttled` 不连续重放；`throttled` 按 `Retry-After` 退避。
- 同一目标最多记录两次挑战尝试，失败后停止。
- 不尝试图像、短信或语音验证码；不处理雷池/DataDome/CloudFront 等非 CF 防护；不做 WAF 规则层绕过/载荷变异。
- `--reset-profile` 会丢登录态，未经用户明确要求不得使用；它只允许清理工具管理的 profile，自定义 `--profile` 需显式 `--force-reset`。
- 不要用工具绕过目标站点的访问控制或做未授权写入；只做已授权的测试。

## 日志

- `--verbose` 只在 stderr 输出阶段信息（shell 版本/端口、warm 状态、cookie 数量、响应结果）。
- 不要把含凭据的输出粘进 issue、聊天或仓库。默认 stdout/日志不打印 Turnstile token 值（只给 `token_len`），但 `fetch` 的 `request.headers` 会回显调用方传入的 Cookie/Authorization，`export`（json/cookie 格式及 `cookie_header`、`cookies[].value`）按设计输出凭据本身；这些输出和 `--jar` 文件同样不要整段转发或粘贴。
