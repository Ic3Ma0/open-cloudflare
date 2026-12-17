# open-cloudflare 快速开始

> 只对已获授权的目标使用。0.9.1 起工具不再内置 scope 白名单，目标授权由调用方自行确认。
>
> 交给 agent：先运行 `open-cloudflare --help` 读完整说明书；入口 skill 在 `skills/open-cloudflare/SKILL.md`，安装：`sh scripts/install-agent-skill.sh`。
>
> 触发时机：先用普通 HTTP/浏览器访问，**只有实际遇到 Cloudflare 挑战**（403 `cf-mitigated: challenge`、`Just a moment...`、`Verify you are human`、`.cf-turnstile`）才用本工具；不要对每个网站都调用。

## 1. 检查环境

```sh
./bin/open-cloudflare --check
```

## 2. 获取页面

```sh
./bin/open-cloudflare fetch --url https://target.example/ --pretty
```

唯一引擎是 `chromium-headless-shell`，不需要窗口或图形会话；交互式挑战加 `--click`；登录页嵌入 Turnstile 用 `--widget auto`（等 token，不盲点），确需显式点击时加 `--widget managed --widget-tabs <N>`（N=从页面顶部 Tab 到复选框的次数）：

```sh
./bin/open-cloudflare fetch --click --url https://target.example/ --pretty
./bin/open-cloudflare fetch --widget auto --warm-url https://target.example/login \
  --url https://target.example/login --pretty
```

只想看挑战是否通过、不取业务响应：加 `--solve-only`。

## 3. 导出复用凭证

```sh
./bin/open-cloudflare export --url https://target.example/ --out .open-cloudflare/export.json
./bin/open-cloudflare export --url https://target.example/ --jar .open-cloudflare/cf.json
```

## 4. 结束

```sh
./bin/open-cloudflare --stop
```

`result=passed` 才表示拿到了业务响应。失败时先看 `error` 和 `next_steps`，不要连续重试。

退出码：`0` 为 `passed` / `solved` / `exported`；`1` 为挑战/拦截/限流/源站错误以及运行/环境/浏览器失败；`2` 为用法错误。
