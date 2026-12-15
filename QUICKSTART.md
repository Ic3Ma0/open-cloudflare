# open-cloudflare 快速开始

> 只对已获授权的目标使用。0.9.1 起工具不再内置 scope 白名单，目标授权由调用方自行确认。

## 1. 检查环境

```sh
./bin/open-cloudflare doctor
./bin/open-cloudflare doctor --browser shell
```

## 2. 获取页面

```sh
./bin/open-cloudflare fetch --url https://target.example/ --pretty
```

无窗口运行：

```sh
./bin/open-cloudflare fetch --headless --url https://target.example/ --click --pretty
./bin/open-cloudflare fetch --browser shell --url https://target.example/ --click --pretty
```

## 3. 导出复用凭证

```sh
./bin/open-cloudflare export --url https://target.example/ --out .open-cloudflare/export.json
```

## 4. 结束

```sh
./bin/open-cloudflare stop
```

`result=passed` 才表示拿到了业务响应。失败时先看 `error` 和 `next_steps`，不要连续重试。

退出码：`0` 仅 `result=passed`；`1` 为挑战/拦截/限流/源站错误；`2` 为用法或环境错误。
