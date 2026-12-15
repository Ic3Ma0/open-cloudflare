# open-cloudflare 快速开始

## 1. 创建授权范围

```sh
mkdir -p .open-cloudflare
cp examples/scope.txt .open-cloudflare/scope.txt
```

编辑 `.open-cloudflare/scope.txt`，每行一个已获授权的域名。scope 文件缺失或为空时，工具默认拒绝网络请求。

## 2. 检查环境

```sh
./bin/open-cloudflare doctor
./bin/open-cloudflare doctor --browser shell
```

## 3. 获取页面

```sh
./bin/open-cloudflare fetch --url https://target.example/ --pretty
```

无窗口运行：

```sh
./bin/open-cloudflare fetch --headless --url https://target.example/ --click --pretty
./bin/open-cloudflare fetch --browser shell --url https://target.example/ --click --pretty
```

## 4. 导出复用凭证

```sh
./bin/open-cloudflare export --url https://target.example/ --out .open-cloudflare/export.json
```

## 5. 结束

```sh
./bin/open-cloudflare stop
```

`result=passed` 才表示拿到了业务响应。失败时先看 `error` 和 `next_steps`，不要连续重试。

退出码：`0` 仅 `result=passed`；`1` 为挑战/拦截/限流/源站错误；`2` 为用法、环境或 scope 错误。
