# open-cloudflare 使用指南

## 适用场景

目标页面出现 Cloudflare 挑战，并需要在同一浏览器上下文里取回业务响应。

## 不适用场景

- 雷池（SafeLine）468 挑战
- WAF 规则层绕过
- Payload 字典、变异或自动搜索
- 图像、短信或语音验证码

## 调用

```sh
mkdir -p .open-cloudflare
cp examples/scope.txt .open-cloudflare/scope.txt
./bin/open-cloudflare fetch --url https://target.example/ --pretty
```

无图形会话时优先尝试完整 Chrome 的 `--headless`，或 `--browser shell`。

## 读取结果

- `result=passed`: 已完成，读取 `status`、`final_url`、`body_len`。
- `result=challenged`: 挑战未完成，记录并停止。
- `result=blocked`: 规则层拦截，不再重放。
- `result=throttled`: 限流，按 `Retry-After` 退避。
- `result=error`: 检查 `error` 和 `next_steps`。

退出码：`0` 仅表示 `result=passed`；其余结果通常为 `1`；用法、scope 或环境错误为 `2`。

## 安全

只在已授权目标上使用。`.open-cloudflare/` 下可能有真实凭证和正文，不得提交或外发。
