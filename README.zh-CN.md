<div align="center">

<img src="./assets/banner.svg" width="100%" alt="open-cloudflare 项目横幅">

<h1>open-cloudflare</h1>

**面向 Agent 与自动化工作流的 Cloudflare 浏览器抓取 CLI。**

[English](README.md) · **简体中文**

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![依赖](https://img.shields.io/badge/dependencies-0-brightgreen)
![测试](https://img.shields.io/badge/tests-24%20unit%20%2B%2021%20browser-brightgreen)

</div>

> **只访问已授权目标。** open-cloudflare 不内置 scope 白名单（0.9.1 已移除）；目标授权由使用者自行确认。本项目面向受控开发、测试与自动化，不应作为无认证的公网服务部署。

## 0.9.1 更新

- **移除 scope 白名单**：`--scope`、`--no-scope` 与 `.open-cloudflare/scope.txt` 均已移除；传入旧参数会得到明确的用法错误。请求目标是否获授权改由调用方负责。
- `fetch` / `solve` / `export` / `doctor` 输出不再包含 `scope` 字段。
- 测试同步：24 个离线单测 + 21 项浏览器自测。

## 0.9.0 更新

- **完成 open-cloudflare 更名**：可执行入口 `open-cloudflare`、主文件 `open-cloudflare.mjs`、运行目录 `.open-cloudflare/`（相对 0.8.0 为破坏性变更）。环境变量保持 `OCF_*` 前缀。
- **stdout 可靠输出**：改为同步写入，经管道交给 agent 时超过 64 KiB 的 JSON 不再被截断。
- **退出码契约统一**：只有 `result=passed` 返回 `0`；`blocked` / `throttled` / `auth_required` / `origin_error` 返回 `1`；`2` 是用法或环境错误。
- **`--max-body` 对文本响应生效**：超大 HTML/JSON 流式读取并按上限截断；`body_len` 统一为字节。
- **证据默认私有**：case 目录 `0700`；JSON、正文、截图与 `--out` 文件 `0600`。
- **参数更安全**：`--flag=false` 正确解析；`--reset-profile` 只允许重置工具管理的 profile（自定义 `--profile` 需加 `--force-reset`）。
- **测试增强**：30 个离线单测 + 21 项浏览器端到端自测（`npm run test:browser`）。

## 为什么选择 open-cloudflare

| | 能力 | 说明 |
|---|---|---|
| 🧠 | **Agent 原生输出** | 所有操作输出单个 JSON，使用稳定结果状态，并提供可执行的 `next_steps`。 |
| 🪶 | **零 npm 依赖** | 只需 Node.js 22、Chrome 或 chromium-headless-shell。 |
| 🌐 | **真实 HTTP 语义** | 在挑战通过后的浏览器上下文中发送任意方法、Header 和 Body，获取实际状态码与响应头。 |
| 🔁 | **原始请求重放** | 重放 Burp 或 curl 保存的原始 HTTP 请求，保留方法、Header 与 Body。 |
| 🧾 | **更安全的诊断** | 请求与响应元数据以脱敏 v2 格式写入 `0600` 文件。 |
| 🧩 | **双浏览器引擎** | 支持完整 Chrome 的有头/无头模式，也支持更轻量的 chromium-headless-shell。 |

## 工作流程

```mermaid
flowchart LR
  A[命令请求] --> C[启动或复用 Chrome]
  C --> D[访问目标并等待挑战]
  D --> E[Turnstile 或可信点击]
  E --> F[页面上下文内发请求]
  F --> G[结果分类]
  G --> H[JSON + 脱敏证据]
```

## 快速开始

```bash
git clone https://github.com/Ic3Ma0/open-cloudflare.git
cd open-cloudflare

./bin/open-cloudflare doctor
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare stop
```

## 常用命令

| 命令 | 用途 |
|---|---|
| `open-cloudflare fetch` | 处理浏览器挑战并获取页面或 API 响应 |
| `open-cloudflare fetch --request` | 重放 Burp 或 curl 保存的原始 HTTP 请求 |
| `open-cloudflare solve` | 处理挑战并查看 `cf_clearance` 和 Cookie 元信息 |
| `open-cloudflare export` | 导出 Cookie 与 UA 给其他 HTTP 客户端 |
| `open-cloudflare doctor` | 检查浏览器、profile、端口和证据配置 |
| `open-cloudflare stop` | 关闭本工具启动的浏览器 |

```bash
./bin/open-cloudflare fetch --headless --click --url https://target.example/ --pretty
./bin/open-cloudflare fetch --browser shell --widget managed --click \
  --url https://target.example/login --pretty
```

## 结构化输出

```json
{
  "tool": "open-cloudflare",
  "result": "passed",
  "ok": true,
  "status": 200,
  "final_url": "https://target.example/",
  "body_len": 12840,
  "clearance": {
    "challenge_seen": true,
    "solved": true
  }
}
```

完整结果还包含浏览器信息、耗时、Turnstile 状态、脱敏证据路径和后续建议。

退出码：只有 `result=passed` 返回 `0`；`challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` / 请求失败返回 `1`；用法或环境错误返回 `2`。

## 项目结构

```text
open-cloudflare/
├── bin/open-cloudflare      可执行入口
├── open-cloudflare.mjs      CLI 编排、参数解析与输出
├── lib/
│   ├── browser.mjs          浏览器发现、启动和 CDP 连接
│   ├── page.mjs             页面状态、挑战处理与页面内请求
│   ├── request.mjs          URL 与原始 HTTP 请求解析
│   ├── classify.mjs         稳定结果分类
│   ├── evidence.mjs         私有证据文件创建
│   ├── redact.mjs           元数据脱敏规则
│   └── stealth*.mjs|js      浏览器身份与页面初始化补丁
├── examples/
├── test/                    离线单测（node:test）
├── selftest.mjs             本地靶场浏览器端到端自测
└── SECURITY.md
```

## 安全边界

- `.open-cloudflare/` 已被 Git 忽略。
- 不内置 scope 白名单：目标授权由调用方自行确认（`--scope` / `--no-scope` 已在 0.9.1 移除）。
- case 目录为 `0700`；证据 JSON、正文、截图与 `--out` 文件为 `0600`。
- 元数据会脱敏，但响应正文和截图仍可能包含敏感数据。
- 导出的 Cookie 和 Client Hints 属于凭据，应安全保存并及时删除。

真实目标使用前请先阅读 [SECURITY.md](./SECURITY.md)。

## 开发与验证

```bash
npm test                 # 24 个离线单测（node:test）
npm run test:browser     # 21 项浏览器端到端自测（本地靶场，默认无头不弹窗；加 --headed 可看窗口）
node --check open-cloudflare.mjs
./bin/open-cloudflare version
```

## 功能范围

open-cloudflare 只覆盖 Cloudflare 浏览器通道，不包含 SafeLine、WAF Payload 知识库、载荷变异器或自动差分绕过搜索。

<div align="center">

**为受控研究与 Agent 工作流而构建。**

</div>
