# open-cloud-fire 快速开始

## 1. 创建授权范围

```sh
mkdir -p .open-cloud-fire
cp examples/scope.txt .open-cloud-fire/scope.txt
```

编辑 `.open-cloud-fire/scope.txt`，每行一个已获授权的域名。scope 文件缺失或为空时，工具默认拒绝网络请求。

## 2. 检查环境

```sh
./bin/open-cloud-fire doctor
./bin/open-cloud-fire doctor --browser shell
```

## 3. 获取页面

```sh
./bin/open-cloud-fire fetch --url https://target.example/ --pretty
```

无窗口运行：

```sh
./bin/open-cloud-fire fetch --headless --url https://target.example/ --click --pretty
./bin/open-cloud-fire fetch --browser shell --url https://target.example/ --click --pretty
```

## 4. 导出复用凭证

```sh
./bin/open-cloud-fire export --url https://target.example/ --out .open-cloud-fire/export.json
```

## 5. 结束

```sh
./bin/open-cloud-fire stop
```

`result=passed` 才表示拿到了业务响应。失败时先看 `error` 和 `next_steps`，不要连续重试。
