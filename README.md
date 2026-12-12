# cloudflare-fetch

`cloudflare-fetch` 是从 `cffetch 0.6.1` 拆出的 Cloudflare 专用通道。它使用真实 Chrome 或 `chromium-headless-shell` 在已授权目标上处理挑战，再在浏览器页面上下文中发出 HTTP 请求并输出单个 JSON。

这个仓库只处理 Cloudflare 挑战层，不包含雷池（SafeLine）、WAF Payload 知识库、载荷变异或自动差分验证。

## 当前命令

```text
cloudflare-fetch fetch --url <url> [选项]
cloudflare-fetch fetch --request <raw文件> [选项]
cloudflare-fetch solve --url <url>
cloudflare-fetch export --url <url> [--format json|cookie|curl]
cloudflare-fetch doctor
cloudflare-fetch stop
cloudflare-fetch version
```

## 环境

- Node.js >= 22
- 完整 Chrome / Chromium / Edge，或 chromium-headless-shell

项目使用 Node.js 内置能力，不需要 `npm install`。完成认证配置后，`npm publish` 也已禁用（`private: true`）。

## 快速开始

```sh
mkdir -p .cffetch
cp examples/scope.txt .cffetch/scope.txt
# 编辑 .cffetch/scope.txt，每行只写一个已授权域名

./bin/cffetch doctor
./bin/cffetch fetch --url https://target.example/ --pretty
./bin/cffetch stop
```

scope 文件缺失或为空时，`fetch`、`solve`、`export` 默认拒绝请求。`--no-scope` 只用于明确隔离且已获授权的本地实验。

## 运行方式

### 浏览器内请求

`fetch` 在同一个浏览器上下文里发出业务请求，使 Cookie、UA、Client Hints 与挑战通过时的浏览器状态保持一致。

```sh
./bin/cffetch fetch --url https://target.example/ --pretty
./bin/cffetch fetch --headless --url https://target.example/ --click --pretty
./bin/cffetch fetch --browser shell --url https://target.example/ --click --pretty
```

### 原始请求重放

```sh
./bin/cffetch fetch --request request.txt --scheme https --pretty
```

原始请求需要包含请求行和 `Host` 头。请求文件可能含凭据，不能提交到仓库。

### 导出

```sh
./bin/cffetch export --url https://target.example/ --out .cffetch/export.json
./bin/cffetch export --url https://target.example/ --format curl
```

导出文件包含真实 Cookie 和 UA，权限为 `0600`。仓库已经忽略 `.cffetch/`。

## 关键选项

| 选项 | 作用 |
|---|---|
| `--url <url>` | 目标 URL |
| `--request <file>` | 重放原始 HTTP 请求 |
| `--method` / `--header` / `--body` / `--body-file` | 构造最终请求 |
| `--warm-url <url>` | 指定用于挑战的预热页面 |
| `--timeout <秒>` / `--req-timeout <秒>` | 挑战等待 / 单次请求超时 |
| `--max-body` / `--inline-max` / `--no-body` / `--out` | 控制响应体 |
| `--browser chrome\|shell` | 选择浏览器引擎 |
| `--headless` / `--visible` | 无窗口运行 / 显示浏览器窗口 |
| `--click` | 交互式挑战出现时尝试可信点击 |
| `--widget <auto\|managed\|off>` | 嵌入型 Turnstile 模式 |
| `--scope <file>` | scope 允许列表 |
| `--evidence <dir>` | 证据目录 |

完整参数运行 `./bin/cffetch help`。

## 输出

stdout 输出单个 JSON，主要字段包括：

- `result`: `passed` / `challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` / `error`
- `status`、`headers`、`body`、`final_url`、`redirected`
- `clearance`、`turnstile`、`browser`、`scope`、`spent`
- `notes`、`next_steps`
- `evidence`

退出码：`0` 表示拿到了目标响应，`1` 表示挑战或网络流程未完成，`2` 表示用法、环境或 scope 错误。

## 证据与隐私

每个请求会在 `.cffetch/cases/` 下创建证据目录。`request.json`、`response.json`、`meta.json` 是脱敏摘要，新增文件权限为 `0600`。`body.txt`、`body.bin` 和截图仍可能包含敏感内容，外发前必须单独检查。

不要把以下内容提交到 GitHub：

- `.cffetch/`
- Cookie 或 `cf_clearance`
- 导出的 UA + Cookie 文件
- 原始请求、响应正文和截图
- 浏览器 profile

## 范围与限制

- 只访问已经获得授权的目标。
- 默认 scope 文件缺失时失败关闭。
- 本项目不处理雷池、WAF 规则层绕过、Payload 变异或自动绕过搜索。
- 不处理图像、短信或语音验证码。

## 目录

```text
bin/cffetch              命令入口
cffetch.mjs              CLI、scope、输出与主要流程
lib/browser.mjs          浏览器发现、启动与 CDP 连接
lib/page.mjs             页面交互、挑战检测、请求与截图
lib/request.mjs          URL 和原始 HTTP 请求解析
lib/classify.mjs         响应结果分类
lib/evidence.mjs         证据目录与文件写入
lib/redact.mjs           v2 脱敏规则
lib/stealth.mjs          浏览器身份构造
lib/stealth-shell.js     shell 文档初始化补丁
test/                    Node.js 内置测试
examples/                最小示例
```
