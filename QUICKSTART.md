# cloudflare-fetch 快速开始

## 1. 创建授权范围

```sh
mkdir -p .cffetch
cp examples/scope.txt .cffetch/scope.txt
```

编辑 `.cffetch/scope.txt`，每行一个已获授权的域名。scope 文件缺失或为空时，工具默认拒绝网络请求。

## 2. 检查环境

```sh
./bin/cffetch doctor
./bin/cffetch doctor --browser shell
```

## 3. 获取页面

```sh
./bin/cffetch fetch --url https://target.example/ --pretty
```

无窗口运行：

```sh
./bin/cffetch fetch --headless --url https://target.example/ --click --pretty
./bin/cffetch fetch --browser shell --url https://target.example/ --click --pretty
```

## 4. 导出复用凭证

```sh
./bin/cffetch export --url https://target.example/ --out .cffetch/export.json
```

## 5. 结束

```sh
./bin/cffetch stop
```

`result=passed` 才表示拿到了业务响应。失败时先看 `error` 和 `next_steps`，不要连续重试。
