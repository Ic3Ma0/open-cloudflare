# FlareSolverr vs open-cloudflare：能力对照、实测与差距（2026-12-16）

> 历史对比文档（基于 0.11.4 的实测数据）。0.12.0 已补自动 Tab 发现与 `--disable-media`；0.14.0 起命令面收敛为 `fetch` / `export` + `--version` / `--help` / `--check` / `--stop`，截图与录屏已移除。当前能力与用法以 `open-cloudflare --help` 为准。

目的：在同一台机器、同一出口 IP 下，对比 FlareSolverr 3.5.2 与 open-cloudflare 0.11.4 的实际表现，并列出 open-cloudflare 还差什么。

## 环境与方法

- 机器/出口：macOS（Apple Silicon），出口 `114.242.25.134`（Cloudflare `colo=LAX`，`loc=CN`）。已分别用宿主机与 FlareSolverr 容器内 `cdn-cgi/trace` 确认两者走同一出口。
- **FlareSolverr 3.5.2**：Docker 容器 `flaresolverr`（`ghcr.io/flaresolverr/flaresolverr:latest`，Chrome 152 Linux，内存上限 2 GiB，API `http://127.0.0.1:8191/v1`，已运行 12 天，空闲内存 196.7 MiB）。
- **open-cloudflare 0.11.4**：`main` @ 0.11.4，chromium-headless-shell 148（Playwright 缓存），Node 22，macOS 本机。
- 每个站点单次运行、fresh profile/session；只加载公开页面，不登录、不写数据。
- open-cloudflare：`fetch --url <site> --warm-url <site> --click --widget auto --timeout 60 --widget-timeout 20 --no-body`。
- FlareSolverr：单次 `request.get`（`maxTimeout=60000`）；嵌入 Turnstile 站点加 `tabs_till_verify=1`（FS 单次调用路径）。
- 版本说明：对比过程中发现并修复了 0.11.3 的回归（见文末），下表为修复后的 0.11.4。

## 一、真实站点并排实测（2026-12-16）

| 站点 | 类型 | open-cloudflare 0.11.4 | FlareSolverr 3.5.2 |
|---|---|---|---|
| bleepingcomputer.com | 自动过 | **passed 200，13.03s，0 点击**，cf_clearance ✓ | ok，19.30s，128,641 B HTML，6 cookies |
| resetera.com | 自动过 | **passed 200，10.87s，0 点击** | ok，15.45s，192,626 B HTML，6 cookies |
| glassdoor.com | 自动过 | **passed 200，13.67s，0 点击** | ok，14.54s，488,111 B HTML，20 cookies（最终 URL `/recruiter`） |
| neogaf.com | 交互式复选框 | passed 200，20.18s，1 点击（Turnstile host DIV），0 误触 | **ok，13.89s**，124,085 B HTML，4 cookies |
| 4chan.org | 交互式复选框 | **passed 200，11.88s，0 点击** | ok，14.13s，18,019 B HTML，4 cookies |
| chess.com/login | 嵌入 Turnstile | **passed 200，6.79s，token 816，0 点击** | ok，11.61s，**token 752**，14 cookies；message=“Challenge not detected!” |
| careerjet.cz | 嵌入 Turnstile | **passed 200，6.04s，token 794，0 点击** | ok，12.14s，**token 730**，4 cookies；message=“Challenge not detected!” |
| g2.com | 非 CF（DataDome） | **blocked 403，5.74s**（正确分类） | ok，3.17s，2,787 B 拦截页 HTML（**误报成功**，message=“Challenge not detected!”） |

汇总（8 站耗时求和）：open-cloudflare 88.0s，FlareSolverr 104.2s。open-cloudflare 在 6/8 站更快，FlareSolverr 在 neogaf 更快（13.89s vs 20.18s）；嵌入 Turnstile 两类工具都能拿到 token，OCF 单命令 6–7s、FS 11.6–12.1s。

> 注：CF 挑战难度强依赖出口 IP 与风控，单次结果仅供对比；token 长度不同（816/794 vs 752/730）不代表有效性差异，未做登录 POST 验证。FlareSolverr 的 `tabs_till_verify=1` 在 chess/careerjet 上拿到了 token（隐藏 input 在加载时已存在）；页面级 challenge + 嵌入 widget 的组合仍需两步会话（见 `WIDGET-LOGIN-BENCH.md`）。
>
> **Linux VM 同版本复测**（Kali arm64，headless-shell 156，同一出口，2026-12-16）：bleepingcomputer 16.55s/0 点击、neogaf 20.75s/1 点击、chess token 709（11.08s/0 点击）、careerjet token 709（7.96s/0 点击）、glassdoor（`--page-tabs 2`）16.22s/0 点击，**5/5 通过**；嵌入 Turnstile 在 Linux 上也能自动出 token。详见 `LINUX-VM-BENCH.md`。

## 二、HTTP 语义实测（本地 echo 服务，2026-12-16）

本地起 HTTP 服务：`/echo` 返回 **418** + `X-Echo: 1` + 回显 method/headers/body 的 JSON；`/404` 返回 **404**。

| 场景 | open-cloudflare | FlareSolverr |
|---|---|---|
| POST JSON + 自定义 Header | **passed，真实 status=418，`X-Echo: 1`，body 完整回显**（`X-Test: hello`、`Content-Type: application/json`、`{"a":1}`） | `request.post` 仅支持 `postData` 表单（`a=1&b=2`）；服务端收到 `application/x-www-form-urlencoded`，**无法发 JSON/自定义 Header**（`headers`/`userAgent` 参数 v2 起已移除） |
| GET 404 | **passed，真实 status=404** | `solution.status` 恒为 **200**，`solution.headers` 恒为 **{}**（源码 `# todo: fix`） |
| 响应体形态 | 真实响应体（文本/JSON/二进制 base64），`--no-body`/`--max-body`/`--out` 可控 | 固定返回 `solution.response` = 页面 HTML（`driver.page_source`），大页面/二进制不适用 |

## 三、能力对照

| 能力 | FlareSolverr 3.5.2 | open-cloudflare 0.11.4 |
|---|---|---|
| 形态 | 常驻 HTTP API 服务（Docker，Bottle+Waitress，多线程） | 单次 CLI（JSON stdout），无常驻进程 |
| 接口/命令 | `/v1`：`request.get`、`request.post`、`sessions.create/list/destroy`（另有 `/`、`/health`） | `skill`、`fetch`、`solve`、`export`、`doctor`、`stop`、`version` |
| HTTP 方法 | 仅 GET / POST（POST 通过本地 form 自动提交） | 任意方法（GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS）+ 原始请求重放 |
| 自定义 Header / Cookie | Header 参数已移除；只能传 `cookies` 列表 | `--header` 任意；`--cookie` 字符串 / 原始请求；profile 复用 |
| 请求体 | 仅 `postData` 表单（urlencoded） | `--body` / `--body-file`（文本/二进制/JSON），raw 文件 |
| 真实状态码/响应头 | ❌ `solution.status` 硬编码 200、`headers` 恒 `{}` | ✅ 真实 `status`/`status_text`/`headers`/`final_url`/`redirected` |
| 响应体 | 页面 HTML 字符串；`returnOnlyCookies` 可只回 Cookie | 真实 body（内联/文件/二进制 base64），`--max-body`/`--inline-max`/`--out` |
| 挑战类型 | Cloudflare + **DDoS-Guard** + 自定义 challenge selector；访问拒绝检测 | Cloudflare（managed / 交互式 / 嵌入 Turnstile）；DataDome/CloudFront/雷池归 `blocked` |
| 非 CF 拦截处理 | 返回 ok + 拦截页 HTML（g2 实测误报成功） | 返回 `blocked` + 403 + next_steps（g2 实测正确分类） |
| Turnstile token | 返回 `solution.turnstile_token` **值**；INFO 日志明文打印 | `--turnstile-out` 写 0600 文件；stdout/日志只给 `token_len`；支持 `--widget auto/managed/off` |
| 截图 | `returnScreenshot`（base64） | `--shot` + evidence `shot.png`（0600 目录） |
| Cookie / UA 导出 | `solution.cookies` + UA；`returnOnlyCookies` | `solve --jar`、`export --format json/cookie/curl`；`cf_clearance` 标志 |
| 会话/复用 | `sessions.create/list/destroy` + `session_ttl_minutes`；无会话时每次新起 driver | profile 复用（`OCF_HOME`/`--profile`）；`stop`/`--reset-profile`；无 TTL/列表/销毁 API |
| 代理 | ✅ 环境变量 `PROXY_URL/USERNAME/PASSWORD`；请求/会话级 `proxy:{url,username,password}` | ❌ 无代理参数/环境变量 |
| 并发 | Waitress 多线程；多 session 可并行；单次请求每次新 driver，内存开销大 | 手工多实例并行（不同 `--port`/`--profile`/`OCF_HOME`）；无调度/队列/池 |
| 超时/重试 | `maxTimeout`（默认 60s，硬超时）、`waitInSeconds`、`BROWSER_WAIT_TIMEOUT` | `--timeout`（90s）、`--req-timeout`（30s）、`--widget-timeout`；10s 宽限 + 6s 重试 + 最多 12 次；`next_steps` |
| 等待/媒体屏蔽 | `waitInSeconds`；`disableMedia`/`DISABLE_MEDIA` 屏蔽图片/CSS/字体 | 无 `--wait`；无媒体屏蔽 |
| 部署 | 现成 Docker 镜像（多架构）、2 GiB 上限、Chrome 152 + Xvfb | Node >= 22 + chromium-headless-shell；Linux apt（Kali/Debian 实测 arm64）、Playwright 缓存/`--shell`；无 Dockerfile |
| 内存（历史实测） | 空闲 196.7 MiB / 2 GiB；单次峰值 cgroup ~1.19–1.34 GiB，Chrome 12 进程/总 17 进程 | 空闲 0；页面挑战 footprint ~329–378 MiB，RSS 合计 ~1.2 GiB，6 进程（0.11.0/macOS）；Linux VM 9 进程/RSS 峰值 ~912 MiB（neogaf） |
| 安全/隐私 | 默认 HTTP 服务绑定 `0.0.0.0`、无鉴权；INFO 日志打印请求体（含 cookies/postData）与 Turnstile token 明文 | 本地 CLI；token 仅 0600 文件；日志只给 token_len；证据目录 0700/文件 0600；`SECURITY.md` |
| Agent/生态 | JSON HTTP API；Python/多语言客户端、Prowlarr 等生态；无 skill/项目说明 | 入口 skill + `open-cloudflare skill` 完整说明书 + `CLAUDE.md`/`AGENTS.md`；`next_steps`/退出码 agent 友好；无 HTTP API/SDK |
| 稳定性/成熟度 | 成熟项目、生态广；实测偶发 122s 超时、单次嵌入两步问题（见旧报告） | 0.11.x，单测 33 + 浏览器自测 28；真实站点受 IP 风控影响；较新 |

## 四、open-cloudflare 已领先的地方

- **真实 HTTP 语义**：真实状态码/响应头/正文/二进制、任意方法、自定义 Header、原始请求重放——FlareSolverr 明确缺失（status 200 / headers {} / GET+form POST）。
- **单命令过盾+嵌入 token**：`--click --widget auto` 在页面级 challenge + 嵌入 widget 场景下单命令完成；FS 在该组合需两步会话（旧 DVWA 实测）且单次曾 0/2。
- **Token 与证据安全**：token 默认不进日志/stdout（只 `token_len`），`--turnstile-out` 0600；FS 明文打印 token 与请求体。
- **低内存/轻量**：无常驻进程、只跑 chromium-headless-shell；FS 常驻 ~197 MiB + 峰值 ~1.2–1.3 GiB。
- **错误分类**：`blocked` / `throttled` / `origin_error` / `auth_required` 等明确结果 + 退出码 + `next_steps`；FS 对非 CF 拦截（g2）返回 “Challenge not detected”/ok，易误判成功。
- **Agent 原生**：入口 skill、完整 CLI 说明书、项目 `CLAUDE.md`/`AGENTS.md`、一键安装；FS 只有 HTTP API。
- **Linux 适配**：Kali arm64 + headless-shell 156 实测；`--password-store=basic` 修复无 keyring 卡死；身份与真实 Chromium 对齐。

## 五、还差哪了（差距与优先级）

> 结论：**过盾与 HTTP 语义本身已不落后；差距主要在“工程化/集成形态”**——代理、常驻 API + sessions、Docker 部署，以及少量体验/性能选项。

### P0（Linux 生产/多客户端前最该补）

1. **代理/出口控制**（最痛）：FS 有 `PROXY_URL` + 请求/会话级 `proxy`（含账密）；OCF 完全没有。CF 通过率强依赖出口 IP（实测同一代码同一站，IP 变化可从 passed 变 challenged；当前出口变化曾让 Mac/VM 同时失败）。建议 `--proxy <url>` / `OCF_PROXY` + 认证（`--proxy-user/--proxy-pass` 或 URL 凭据），支持 per-invocation，后续可 per-session。
2. **常驻 HTTP API + sessions**：FS 的核心集成优势；OCF 目前只有 CLI。建议 `open-cloudflare serve`（监听 127.0.0.1，带 token 鉴权）或 FlareSolverr-compatible `/v1` 适配层；提供 `sessions.create/list/destroy`（映射到 profile 目录）、TTL、`health`、并发队列；明确返回真实 HTTP 语义与 `blocked` 分类（不照抄 FS 的假 200）。
3. **Docker 镜像/一键部署**：Linux 为主时提供 `Dockerfile`（Node 22/24 + chromium-headless-shell，支持 amd64/arm64）+ `doctor` 健康检查 + compose 示例；FS 现成镜像开箱即用，OCF 目前要手动 apt。

### P1（体验/性能）

4. **会话/Profile 生命周期与并发**：TTL、列表/清理旧 profile、僵尸浏览器回收；多实例调度/并发池（现在靠手工 `--port`/`--profile`/`OCF_HOME`）。
5. **自动 Tab 发现（免手填 N）**：`--page-tabs` / `--widget-tabs` 在 Linux 实测需要按站点填（glassdoor=2、careerjet=1、chess=25，chess 首次还点到 Apple 链接）。可加 `--page-tabs auto` / `--widget-tabs auto`：只 Tab 聚焦（不按 Space），焦点矩形匹配 Turnstile host/iframe 后再 Space；失败则回退当前默认。
6. **媒体屏蔽**：类似 FS `disableMedia` 的 `--disable-media`（屏蔽图片/CSS/字体），降低流量、内存与耗时。
7. **等待/交互选项**：`waitInSeconds` 等价物（固定等待/等待某 selector）；按需支持 DDoS-Guard（FS 支持；OCF 定位 CF-only，可后置）。
8. **macOS shell 版本对齐**：Mac 仍用 headless-shell 148，Linux 已是 156、FS 是 Chrome 152；升级 Mac 的 Playwright 缓存可减少“版本差异”变量。

### P2（生态/兼容）

9. **FlareSolverr 兼容层 / 客户端 SDK**：若目标是用 Prowlarr/Sonarr 等现成生态，可做 `/v1` shim（request.get/post、sessions）或 Python/Node SDK；注意语义映射（POST 表单、解决方案 HTML、token 导出、真实状态码）。
10. **可观测性/批量工具**：Prometheus/日志/历史、批量对比脚本（本报告脚本可沉淀到 `bench/`）。

### 0.12.0 进度（按“只做体验/性能、不做服务化”的定位）

- ✅ **P1-5 自动 Tab 发现**：`--page-tabs` 默认 `auto`；`--widget managed` 自动定位 host（焦点矩形匹配，只聚焦不盲点；显式 N 保留）。Linux VM 上 glassdoor 默认通过、neogaf auto 定位 Tab1；本地 selftest 覆盖“跳过前置链接”和“managed 自动定位 host”。
- ✅ **P1-6 媒体屏蔽**：`--disable-media`（Fetch 按资源类型拦截图片/CSS/字体/音视频；不影响脚本与页面内 fetch）。实测这些 CF 挑战页耗时主要花在等挑战，加速有限（Mac bleepingcomputer 13.97→12.76s、chess 7.18→6.51s）；对图片/CSS 重的页面省流量/内存更明显。
- ⏸️ **按定位暂不做**：P0 代理 / HTTP API+sessions / Docker；P1-4 会话生命周期与并发、P1-7 wait/DDoS-Guard、P2 兼容层/SDK。

### 不打算照抄的（FS 的坑）

- 明文打印 Turnstile token / 请求体、无鉴权暴露 `0.0.0.0`。
- status 恒 200、headers 恒 `{}`、非 CF 拦截误报成功。
- 仅 GET/form POST、无自定义 Header、无二进制。
- 完整 Chrome/Xvfb/常驻高内存（除非需要完整 Chrome 特性）。

## 附：本次对比顺手修复的回归

- 0.11.3 把 Turnstile iframe 的 `Accept-Language` 覆盖从 `en-US` 改成 `en-US,en`，导致真实 CF 挑战失败（bleepingcomputer 60s challenged；0.11.2 通过）。
- 0.11.4 已改回 `en-US`（抽成 `iframeUaOverride` 并加回归单测）；`formFactors`、按平台 `navigator.platform`、Linux `platformVersion=''` 与 Linux `--password-store=basic` 保留。单测 33/33。
- 该回归也解释了 2026-12-15 晚 Linux VM 第二轮复测的全面 `challenged`（当时同时叠加了出口 IP 变化）；0.11.4 在 Linux VM 复测 5/5 通过，嵌入 Turnstile 恢复自动出 token。

## 相关文档

- `WIDGET-LOGIN-BENCH.md`：DVWA 登录页（页面级 challenge + 嵌入 Turnstile）FlareSolverr vs open-cloudflare 细测。
- `REAL-SITES-BENCH.md`：open-cloudflare 多类型真实站点实测。
- `LINUX-VM-BENCH.md`：Kali arm64 虚拟机安装、实测与 Linux 优化。
