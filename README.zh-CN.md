<div align="center">

<img src="./assets/banner.svg" width="100%" alt="open-cloudflare 项目横幅">

<h1>open-cloudflare</h1>

**面向 Agent 与自动化工作流的 Cloudflare 浏览器抓取 CLI。**

[English](README.md) · **简体中文**

![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)
![依赖](https://img.shields.io/badge/dependencies-0-brightgreen)
![测试](https://img.shields.io/badge/tests-38%20unit%20%2B%2033%20browser-brightgreen)

</div>

> **只访问已授权目标。** open-cloudflare 不内置 scope 白名单（0.9.1 已移除）；目标授权由使用者自行确认。本项目面向受控开发、测试与自动化，不应作为无认证的公网服务部署。

## 定位：给 Agent 的低内存 Cloudflare 通道

open-cloudflare 对准一个具体场景：**agent 自动测试或访问站点时遇到 Cloudflare 挑战**。它用真实浏览器过掉挑战，然后在已过盾的上下文里发请求——相当于给 `curl` / `fetch` 加了一条浏览器通道。

它不是「让 agent 直接驱动一个桌面浏览器」，重点在四件事：

- **无人值守**：一条命令、一个 JSON（`result`、退出码、`next_steps`、证据），不需要多轮点击 → 等待 → 判断。
- **省内存**：唯一引擎是 `chromium-headless-shell`：4 个进程，本机单页实测物理内存约 **52 MB**。0.10.0 已移除完整 Chrome 引擎，工具里不再有 1 GB 级的浏览器路径。
- **可复用**：一次解盾，同一 profile / 浏览器复用 clearance；还能在页面上下文里发任意方法、Header 与 Body。
- **可嵌入**：Node 22 + 零 npm 依赖；不需要窗口和图形会话，CI、服务器都能跑。

### 本机资源实测（2026-12-15，macOS，同一本地单页，隔离 profile，单次采样）

| 引擎 | 进程数 | RSS 合计* | 物理 footprint* | 首次请求 | 复用请求 |
|---|---:|---:|---:|---:|---:|
| chromium-headless-shell 148（当前唯一引擎） | 4 | ~258 MB | **~52 MB** | 3.3 s | 3.0 s |
| 完整 Chrome 158（`--headless=new`，0.10.0 已移除，仅作对比） | 11–12 | ~951–1077 MB | ~231–269 MB | 1.5 s | 0.53 s |

\* RSS 合计会重复计算共享内存；物理 footprint 来自 macOS `footprint`。这是单机单次采样，只用于量级对比；正式引用建议多跑几轮取中位数。

**为什么只保留 chromium-headless-shell？** 4 个进程、约 52 MB 的 footprint（约完整 Chrome 的 1/4–1/6），才让无人值守、并行和 CI 场景跑得起。遇到必须用完整 Chrome 才能处理的目标（比如强 WebGL），请另用独立浏览器，而不是把 1 GB 内存再塞回工具。注意 shell 目前复用延迟偏高（本机测试约 3 s vs ~0.5 s）；多实例并行时请为每个实例指定不同的 `--port` / `--profile`。

agent 自带的桌面浏览器工具也能过不少挑战，但通常依赖桌面环境、需要多轮交互；open-cloudflare 把它做成低内存、无人值守、可复用的 CLI 契约。

### 什么时候用 / 什么时候不用

| 场景 | 建议 |
|---|---|
| agent 自动测试、反复访问同一站点 | ✅ open-cloudflare：一次解盾、多次复用、JSON 契约 |
| CI、服务器、无图形会话 | ✅ open-cloudflare（chromium-headless-shell，无窗口） |
| 复用用户已登录的桌面浏览器会话、复杂页面交互、人工验证 | 直接用浏览器工具或人工处理 |
| 图像 / 短信 / 语音验证码、规则层 WAF 绕过 | ❌ 不在范围：只处理可交互的 Cloudflare 挑战 |

## Agent skill

给 agent 用：一次性安装 CLI 软链与 skill：

```bash
sh scripts/install-agent-skill.sh
```

- **入口 skill**：`skills/open-cloudflare/SKILL.md`，软链到 `~/.agents/skills/open-cloudflare`（同时挂到 `~/.claude/skills`、`~/.codex/skills`）；它让 agent 先运行 `open-cloudflare --help` 并照输出执行。
- **完整说明书**：`SKILL-GUIDE.md`，由 `open-cloudflare --help` 打印——命令、全部选项、按防护类型打法（非交互式 managed / 交互式复选框 / 嵌入 Turnstile）、结果与退出码、安全与排查。
- **参考文档**：`skills/open-cloudflare/references/install.md`、`security.md`、`turnstile.md`。
- **项目记忆**：`CLAUDE.md`（Claude Code）与 `AGENTS.md`（最短契约）指向同一套说明。
- **按需触发**：只有访问中**实际遇到 Cloudflare 挑战**才调用，不会对每个网站都触发；触发条件见 `skills/open-cloudflare/SKILL.md`。
- **Linux**：`sudo apt-get install -y nodejs chromium-headless-shell` 即可；Kali arm64 + headless-shell 156 实测可用（0.12.0 默认 auto 下 glassdoor 也直接通过）；测量与 Linux 调参见 `LINUX-VM-BENCH.md`。
- **对比 FlareSolverr**：并排实测、能力矩阵与差距见 `FLARESOLVERR-VS-OPEN-CLOUDFLARE.md`（0.12.0 已补上自动 Tab 与媒体屏蔽两项）。

## 0.15.0 更新

- **继续精简选项**：移除冗余的 `--fresh`（改用 `--stop` 后重跑）、`--no-widget`（改用 `--widget off`）和无效的 `--json`（默认输出就是 JSON）；传入会返回迁移提示。同时清理无用的页面状态与重复的 0600 写文件代码。
- 测试：38 个离线单测 + 33 项浏览器自测。

## 0.14.0 更新

- **命令面收敛**：顶层只保留两个命令 `fetch`（过盾发请求）与 `export`（过盾导出凭据）；版本/帮助/环境检查/关闭浏览器改为标志 `--version` / `--help` / `--check` / `--stop`。旧命令 `solve` / `doctor` / `stop` / `skill` / `version` 会返回迁移提示。
- **`solve` 能力并入**：只看挑战状态用 `fetch --solve-only`；凭据文件用 `export --jar <file>`。
- **移除截图与录屏**：移除 `--shot`、`--video`、对应接线与自动截图/录屏逻辑，并删除已无引用的 `lib/record.mjs`（它们只是调试期用来看结果，不属于工具功能）。
- **架构收敛**：公共会话流程抽到 `lib/session.mjs`，命令拆到 `lib/commands/fetch.mjs` / `lib/commands/export.mjs`，参数与 CLI 基础拆到 `lib/options.mjs` / `lib/cli.mjs`。
- 测试：37 个离线单测 + 33 项浏览器自测。

## 0.12.0 更新

- **自动 Tab 发现**：页面级 `--page-tabs` 默认改为 `auto`；`--widget managed`（不填 `--widget-tabs` 或填 `auto`）会按焦点矩形匹配 Turnstile host 后再按 Space——只移动焦点、不盲点；找不到可见控件时回退到旧次数。显式 `--page-tabs N` / `--widget-tabs N` 仍可用。省掉手填 Tab 次数和登录页误触风险。
- **`--disable-media`**：按资源类型（Fetch 域）跳过图片、CSS、字体、音视频；不影响脚本/XHR/页面内 fetch；图片/CSS 重的页面更省流量与内存。
- **测试**：31 项浏览器自测（新增：auto 跳过前置链接聚焦 host、managed 自动定位 host 点击、媒体屏蔽）+ 33 个离线单测；Mac 与 Kali arm64 均通过；Linux 实测见 `LINUX-VM-BENCH.md`。

## 0.11.4 更新

- **回归修复（FlareSolverr 对比时发现）**：0.11.3 把 Turnstile iframe 的 `Accept-Language` 覆盖改成了 `en-US,en`，导致真实 CF 挑战失败（bleepingcomputer 60s challenged；0.11.2 通过）。iframe 覆盖已改回 `en-US`（`iframeUaOverride`，并加回归单测）；formFactors / `navigator.platform` / Linux `platformVersion` 改动与 Linux `--password-store=basic` 修复保留。
- **FlareSolverr 对比**：最新并排实测、能力矩阵与差距清单见 `FLARESOLVERR-VS-OPEN-CLOUDFLARE.md`。
- 测试：33 个离线单测 + 28 项浏览器自测。

## 0.11.3 更新

面向 Linux 的修复（在 Kali arm64 虚拟机上验证）：

- **修复 Linux 无 keyring 时导航卡死**：VM 未解锁 keyring 时 Chrome 会卡在 D-Bus `org.freedesktop.secrets`；Linux 启动参数新增 `--password-store=basic`。
- **Linux 身份与真实 Chromium 156 对齐**（VM 内实测）：`navigator.platform` 按平台生成（`Linux x86_64` / `MacIntel` / `Win32`，之前总是 `MacIntel`）；Linux 的 UA-CH `platformVersion` 为空（与真实 Chrome 一致）；补 `formFactors: ["Desktop"]`。`doctor` 新增 `identity` 字段便于对照。
- **Linux 发现/安装**：补 Playwright `linux-arm64` headless-shell 路径；文档补充 `apt-get install nodejs chromium-headless-shell`（Kali/Debian）。
- **测试**：新增身份/启动参数单测；32 个离线单测 + 28 项浏览器自测。

## 0.11.2 更新

- **按需触发**：入口 skill 明确为“访问中实际遇到 Cloudflare 才调用”（403 `cf-mitigated: challenge`、`Just a moment...`、`Verify you are human`、`.cf-turnstile`、需要 `cf_clearance`）；普通网站/API 不要调用，也不要在任务开始时对所有 URL 预先调用。已移除 `bootstrap` 元数据。触发规则同步写入 `SKILL-GUIDE.md`、`CLAUDE.md`、`AGENTS.md`、`QUICKSTART.md`。
- 测试：29 个离线单测 + 28 项浏览器自测。

## 0.11.1 更新

- **Agent skill + 完整说明书**：新增入口 skill `skills/open-cloudflare/SKILL.md`（可被自动发现）；agent 运行 `open-cloudflare skill` 读取扩展后的 `SKILL-GUIDE.md` 完整 CLI 说明书（防护打法、全部选项、结果/退出码、安全、排查）。附 install/security/turnstile 参考。
- **一键安装**：`sh scripts/install-agent-skill.sh` 安装 `~/.local/bin/open-cloudflare` 与 `~/.agents/skills`、`~/.claude/skills`、`~/.codex/skills` 下的 skill 软链；`bin/open-cloudflare` 支持软链调用。
- **项目记忆**：`CLAUDE.md` + `AGENTS.md` 指向契约与说明书。
- 测试：29 个离线单测 + 28 项浏览器自测。

## 0.11.0 更新

- **键盘过盾（FlareSolverr 风格）**：`Tab×N + Space` + 按钮点击替代坐标点击；确认 Turnstile iframe / `Verify you are human` 按钮出现后才点，并留 10s 宽限，自动过站点不再被白点。交互站点（neogaf / dvwa）从 ~37s 降到 ~20s；自动过站点（bleepingcomputer / resetera）0 点击。
- **嵌入 Turnstile 更稳**：`--tabs` 拆成 `--page-tabs` / `--widget-tabs`；`--widget managed` 只有显式 `--widget-tabs` 才在 3s 宽限后点击，不再自动 1..8 盲点。
- **新增 `--turnstile-out <file>`**：可选把嵌入 Turnstile token 写入 0600 JSON 给外部 HTTP 客户端；stdout 与日志仍只输出 `token_len`。
- **修复**：导航不再读到旧文档；点击后清理 helper DOM；去掉点击后固定 2s 等待；点击记录新增 `widget` 与 Tab 焦点目标。
- 测试：28 个离线单测 + 28 项浏览器自测。DVWA 登录页（页面 challenge + 嵌入 Turnstile）实测：单命令 ~18.5s、3/3、0 误触；FlareSolverr 需两步会话（中位 24.8s），单次调用拿不到 token。

## 0.10.0 更新

- **移除完整 Chrome 引擎**：open-cloudflare 现在只使用 `chromium-headless-shell`。`--browser`、`--headless`、`--visible`、`--chrome`、`--ua` 均已移除（传入会报用法错误）；用 `--shell <path>` 或 `OCF_SHELL` 指定二进制。
- `doctor` 只报告 `shell` 与 `running`；`fetch` / `solve` / `export` 的 `browser` 字段不再包含 `engine`、`headless`。
- 测试：25 个离线单测 + 23 项浏览器自测。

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
| 🪶 | **零 npm 依赖** | 只需 Node.js 22 和 chromium-headless-shell。 |
| 🌐 | **真实 HTTP 语义** | 在挑战通过后的浏览器上下文中发送任意方法、Header 和 Body，获取实际状态码与响应头。 |
| 🔁 | **原始请求重放** | 重放 Burp 或 curl 保存的原始 HTTP 请求，保留方法、Header 与 Body。 |
| 🧾 | **更安全的诊断** | 请求与响应元数据以脱敏 v2 格式写入 `0600` 文件。 |
| 🧩 | **单引擎、低内存** | 只保留 chromium-headless-shell：4 个进程，本机实测物理内存约 52 MB；无需图形会话。 |

## 工作流程

```mermaid
flowchart LR
  A[命令请求] --> C[启动或复用 headless shell]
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

./bin/open-cloudflare --check
./bin/open-cloudflare fetch --url https://target.example/ --pretty
./bin/open-cloudflare --stop
```

## 常用命令

| 命令 / 标志 | 用途 |
|---|---|
| `open-cloudflare fetch` | 处理浏览器挑战并获取页面或 API 响应 |
| `open-cloudflare fetch --request` | 重放 Burp 或 curl 保存的原始 HTTP 请求 |
| `open-cloudflare fetch --solve-only` | 只过挑战，查看 `cf_clearance` 状态与 Cookie 元信息 |
| `open-cloudflare export` | 导出 Cookie 与 UA 给其他 HTTP 客户端；`--jar <file>` 写出凭据文件 |
| `open-cloudflare --check` | 检查浏览器、profile、端口和证据配置 |
| `open-cloudflare --stop` | 关闭本工具启动的浏览器 |
| `open-cloudflare --version` / `--help` | 版本号 / 完整说明书 |

```bash
./bin/open-cloudflare fetch --click --url https://target.example/ --pretty
./bin/open-cloudflare fetch --widget auto --turnstile-out token.json \
  --warm-url https://target.example/login --url https://target.example/login --pretty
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

退出码：`passed` / `solved` / `exported` 返回 `0`；`challenged` / `blocked` / `throttled` / `auth_required` / `origin_error` 以及请求/运行/环境/浏览器失败返回 `1`；用法错误返回 `2`。

## 项目结构

```text
open-cloudflare/
├── bin/open-cloudflare      可执行入口
├── open-cloudflare.mjs      分发入口：参数解析、元标志、错误输出
├── lib/
│   ├── cli.mjs              版本号、同步 stdout、JSON 输出、用法错误
│   ├── options.mjs          参数解析与选项校验（含已移除选项提示）
│   ├── session.mjs          会话层：启动/复用 shell、预热过盾、Cookie/UA 采集
│   ├── commands/
│   │   ├── fetch.mjs        fetch 命令（请求重试、证据、--solve-only）
│   │   └── export.mjs       export 命令（json/cookie/curl、--jar）
│   ├── browser.mjs          chromium-headless-shell 发现、启动和 CDP 连接
│   ├── page.mjs             页面状态、挑战处理与页面内请求
│   ├── request.mjs          URL 与原始 HTTP 请求解析
│   ├── classify.mjs         稳定结果分类
│   ├── evidence.mjs         私有证据文件创建
│   ├── redact.mjs           元数据脱敏规则
│   └── stealth*.mjs|js      浏览器身份与页面初始化补丁
├── skills/open-cloudflare/  agent 入口 skill + references（install/security/turnstile）
├── scripts/                 install-agent-skill.sh（CLI 软链 + skill 软链）
├── CLAUDE.md                Claude Code 项目记忆（指向 AGENTS/SKILL-GUIDE）
├── SKILL-GUIDE.md           完整 CLI 说明书，`open-cloudflare --help` 打印
├── LINUX-VM-BENCH.md        Kali arm64 虚拟机安装与真实站点实测
├── FLARESOLVERR-VS-OPEN-CLOUDFLARE.md  FlareSolverr 对比、能力矩阵与差距
├── reports/2026-12-16-delivery/  0.12.0/0.13.0 历史交付报告
├── examples/
├── test/                    离线单测（node:test）
├── selftest.mjs             本地靶场浏览器端到端自测
└── SECURITY.md
```

## 安全边界

- `.open-cloudflare/` 已被 Git 忽略。
- 不内置 scope 白名单：目标授权由调用方自行确认（`--scope` / `--no-scope` 已在 0.9.1 移除）。
- case 目录为 `0700`；证据 JSON、正文与 `--out` / `--jar` / `--turnstile-out` 文件为 `0600`。
- 元数据会脱敏，但响应正文仍可能包含敏感数据。
- 导出的 Cookie 和 Client Hints 属于凭据，应安全保存并及时删除。

真实目标使用前请先阅读 [SECURITY.md](./SECURITY.md)。

## 开发与验证

```bash
npm test                 # 38 个离线单测（node:test）
npm run test:browser     # 33 项浏览器端到端自测（本地靶场，chromium-headless-shell 无窗口）
node --check open-cloudflare.mjs
./bin/open-cloudflare --version
```

## 功能范围

open-cloudflare 只覆盖 Cloudflare 浏览器通道，不包含 SafeLine、WAF Payload 知识库、载荷变异器或自动差分绕过搜索。

<div align="center">

**为受控研究与 Agent 工作流而构建。**

</div>
