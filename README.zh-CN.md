<div align="center">

<img src="./assets/banner.svg" width="100%" alt="Open Cloud Fire 项目横幅">

<h1>Open Cloud Fire</h1>

**面向 Agent 与自动化工作流的 Cloudflare 浏览器抓取 CLI。**

[English](README.md) · **简体中文**

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![依赖](https://img.shields.io/badge/dependencies-0-brightgreen)
![测试](https://img.shields.io/badge/tests-18%20passing-brightgreen)
![范围](https://img.shields.io/badge/scope-fail--closed-blue)

</div>

> **只访问已授权目标。** 使用前必须在 scope 文件中明确授权域名。本项目面向受控开发、测试与自动化，不应作为无认证的公网服务部署。

## 为什么选择 Open Cloud Fire

| | 能力 | 说明 |
|---|---|---|
| 🧠 | **Agent 原生输出** | 所有操作输出单个 JSON，使用稳定结果状态，并提供可执行的 `next_steps`。 |
| 🪶 | **零 npm 依赖** | 只需 Node.js 22、Chrome 或 chromium-headless-shell。 |
| 🌐 | **真实 HTTP 语义** | 在挑战通过后的浏览器上下文中发送任意方法、Header 和 Body，获取实际状态码与响应头。 |
| 🛡️ | **默认拒绝的 Scope** | `.open-cloud-fire/scope.txt` 缺失或为空时，默认阻止网络请求。 |
| 🧾 | **更安全的诊断** | 请求与响应元数据以脱敏 v2 格式写入 `0600` 文件。 |
| 🧩 | **双浏览器引擎** | 支持完整 Chrome 的有头/无头模式，也支持更轻量的 chromium-headless-shell。 |

## 工作流程

```mermaid
flowchart LR
  A[命令请求] --> B[Scope 授权检查]
  B --> C[启动或复用 Chrome]
  C --> D[访问目标并等待挑战]
  D --> E[Turnstile 或可信点击]
  E --> F[页面上下文内发请求]
  F --> G[结果分类]
  G --> H[JSON + 脱敏证据]
```

## 快速开始

```bash
git clone https://github.com/Ic3Ma0/open-cloud-fire.git
cd open-cloud-fire

mkdir -p .open-cloud-fire
cp examples/scope.txt .open-cloud-fire/scope.txt
# 只填写已获授权的域名

./bin/open-cloud-fire doctor
./bin/open-cloud-fire fetch --url https://target.example/ --pretty
./bin/open-cloud-fire stop
```

## 常用命令

| 命令 | 用途 |
|---|---|
| `open-cloud-fire fetch` | 处理浏览器挑战并获取页面或 API 响应 |
| `open-cloud-fire fetch --request` | 重放 Burp 或 curl 保存的原始 HTTP 请求 |
| `open-cloud-fire solve` | 处理挑战并查看 `cf_clearance` 和 Cookie 元信息 |
| `open-cloud-fire export` | 导出 Cookie 与 UA 给其他 HTTP 客户端 |
| `open-cloud-fire doctor` | 检查 scope、浏览器、profile、端口和证据配置 |
| `open-cloud-fire stop` | 关闭本工具启动的浏览器 |

```bash
./bin/open-cloud-fire fetch --headless --click --url https://target.example/ --pretty
./bin/open-cloud-fire fetch --browser shell --widget managed --click \
  --url https://target.example/login --pretty
```

## 结构化输出

```json
{
  "tool": "open-cloud-fire",
  "result": "passed",
  "ok": true,
  "status": 200,
  "final_url": "https://target.example/",
  "body_len": 12840,
  "clearance": {
    "challenge_seen": true,
    "solved": true
  },
  "scope": {
    "enforced": true,
    "allowed": true
  }
}
```

完整结果还包含浏览器信息、耗时、Turnstile 状态、脱敏证据路径和后续建议。

## 项目结构

```text
open-cloud-fire/
├── bin/open-cloud-fire      可执行入口
├── open-cloud-fire.mjs      CLI 编排与 scope 策略
├── lib/
│   ├── browser.mjs          浏览器发现、启动和 CDP 连接
│   ├── page.mjs             页面状态、挑战处理与页面内请求
│   ├── request.mjs          URL 与原始 HTTP 请求解析
│   ├── classify.mjs         稳定结果分类
│   ├── evidence.mjs         证据文件创建
│   ├── redact.mjs           元数据脱敏规则
│   └── stealth*.mjs|js      浏览器身份与页面初始化补丁
├── examples/
├── test/
└── SECURITY.md
```

## 安全边界

- `.open-cloud-fire/` 已被 Git 忽略。
- 默认 scope 文件为 `.open-cloud-fire/scope.txt`。
- 元数据会脱敏，但响应正文和截图仍可能包含敏感数据。
- 导出的 Cookie 和 Client Hints 属于凭据，应安全保存并及时删除。
- `--no-scope` 只适用于隔离且明确授权的本地夹具。

真实目标使用前请先阅读 [SECURITY.md](./SECURITY.md)。

## 开发与验证

```bash
npm test
node --check open-cloud-fire.mjs
./bin/open-cloud-fire version
```

## 功能范围

Open Cloud Fire 只覆盖 Cloudflare 浏览器通道，不包含 SafeLine、WAF Payload 知识库、载荷变异器或自动差分绕过搜索。

<div align="center">

**为受控研究与 Agent 工作流而构建。**

</div>
