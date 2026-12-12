# open-cloud-fire agent 使用约定

本文件是自动化 agent 的最短契约。仅可访问用户明确授权的目标。

## 工具边界

- 版本：0.8.0
- 运行时：Node.js >= 22，零 npm 依赖
- 唯一功能域：Cloudflare 浏览器挑战与浏览器内 HTTP 请求
- 不包含雷池、WAF Payload、知识库、载荷变异或自动差分验证
- 命令入口：`./bin/open-cloud-fire`

## 最短闭环

```sh
mkdir -p .open-cloud-fire
cp examples/scope.txt .open-cloud-fire/scope.txt
# 只写已授权域名

./bin/open-cloud-fire doctor
./bin/open-cloud-fire fetch --url https://target.example/ --pretty
./bin/open-cloud-fire stop
```

## 结果判断

| result | 含义 |
|---|---|
| `passed` | 拿到业务响应 |
| `challenged` | 挑战未完成，停止并记录 |
| `blocked` | 规则层拦截，不是挑战 |
| `throttled` | 触发限流，停止 |
| `auth_required` | 跳转到登录页 |
| `origin_error` | 挑战已通过，源站返回 5xx |
| `error` | 环境、网络或用法错误 |

## 硬规则

- scope 文件缺失或为空时不得使用 `--no-scope` 绕过。
- 不打印、不提交 Cookie、`cf_clearance`、导出文件、profile、原始请求或响应正文。
- 同一目标最多记录两次挑战尝试，失败后停止。
- 遇到 `blocked` 或 `throttled` 不连续重放。
- 不尝试图像、短信或语音验证码。
- `--reset-profile` 会丢失登录态，未经用户明确要求不得使用。
- 不要把这个仓库发布为公共 GitHub 仓库。

## 验证

```sh
npm test
./bin/open-cloud-fire version
./bin/open-cloud-fire help
```

浏览器相关验证需要本机 Chrome，并应只指向授权的本地夹具。
