# open-cloudflare agent 使用约定

本文件是自动化 agent 的最短契约。仅可访问用户明确授权的目标。

## 工具边界

- 版本：0.9.0
- 运行时：Node.js >= 22，零 npm 依赖
- 唯一功能域：Cloudflare 浏览器挑战与浏览器内 HTTP 请求
- 不包含雷池、WAF Payload、知识库、载荷变异或自动差分验证
- 命令入口：`./bin/open-cloudflare`

## 最短闭环

```sh
mkdir -p .open-cloudflare
cp examples/scope.txt .open-cloudflare/scope.txt
# 只写已授权域名

./bin/open-cloudflare doctor
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare stop
```

## 结果判断

| result | 退出码 | 含义 |
|---|---|---|
| `passed` | 0 | 拿到业务响应 |
| `challenged` | 1 | 挑战未完成，停止并记录 |
| `blocked` | 1 | 规则层拦截，不是挑战 |
| `throttled` | 1 | 触发限流，停止 |
| `auth_required` | 1 | 跳转到登录页 |
| `origin_error` | 1 | 挑战已通过，源站返回 5xx |
| `error` | 1 / 2 | 1=请求未完成；2=用法、环境或 scope 错误（看 `error`） |

退出码契约：只有 `result=passed` 才返回 0；只有用法/环境/scope 错误返回 2。

## 硬规则

- scope 文件缺失或为空时不得使用 `--no-scope` 绕过。
- 不打印、不提交 Cookie、`cf_clearance`、导出文件、profile、原始请求或响应正文。
- 同一目标最多记录两次挑战尝试，失败后停止。
- 遇到 `blocked` 或 `throttled` 不连续重放。
- 不尝试图像、短信或语音验证码。
- `--reset-profile` 会丢失登录态，未经用户明确要求不得使用；它只允许清理工具管理的 profile，自定义 `--profile` 需显式 `--force-reset`。
- 不把响应正文、截图或 `--out` 文件随意外发；证据目录 0700、文件 0600，但正文未脱敏。
- 不要把这个仓库发布为公共 GitHub 仓库。

## 验证

```sh
npm test                 # 离线单测
npm run test:browser     # 浏览器端到端自测（本地靶场，会启动一次 Chrome）
./bin/open-cloudflare version
./bin/open-cloudflare help
```

浏览器相关验证需要本机 Chrome，并应只指向授权的本地夹具。
