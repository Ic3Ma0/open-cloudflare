# 嵌入 Turnstile 登录页实测：FlareSolverr vs open-cloudflare（2026-12-15）

> 历史记录（0.11.0 时期）。0.14.0 起命令面收敛为 `fetch` / `export` 与 `--check` / `--stop` 等标志；完整 CLI 见 `open-cloudflare --help`。

> 状态：本文是实验分支 `experiment/keyboard-click` 的实测记录；相关修复已合并进 `main`（v0.11.0）。

## 测试站点

`https://dvwa.wikilives.org/login.php`（用户自有 DVWA 靶场）：页面级 Cloudflare challenge + 登录表单内嵌 Turnstile（sitekey `0x4AAAAAAGd7ZV9gXFBGFpey`，登录页有 username / password / Turnstile / Login）。

- 测试时专用 cloudflared 进程已退出（公网 403 → 源站 530）。`manage.py start` 因隔离审计仍按 3 个容器校验（现有 `dvwa-turnstile-verifier` 第 4 个）而失败；按 README 中同一条 cloudflared 命令手动拉起（`--protocol http2 --edge 198.41.192.57:7844 --token-file ...`），Tunnel 恢复，公网回到 CF challenge。
- 测试只加载登录页、读取 Turnstile token；未提交账号密码、未改 WAF/隔离配置。
- 所有测试均用 fresh 状态：FlareSolverr 每轮用新会话（session 流程为同一会话两步）；open-cloudflare 每轮新 OCF_HOME/profile（两步流程为同一 profile 复用）。

## 工具与版本

- **FlareSolverr 3.5.2**：Docker 容器 `flaresolverr`（`ghcr.io/flaresolverr/flaresolverr:latest`，Chrome 152 Linux，2 GiB 内存上限，已运行 12 天）；API `http://127.0.0.1:8191/v1`。
- **open-cloudflare**：分支 `experiment/keyboard-click` @ `03c0ab5`，chromium-headless-shell 148，Node 22，macOS 本机。

## 指标口径

- **成功**：登录页 200 且拿到 Turnstile token（FS：`solution.turnstile_token` 非空；OCF：`turnstile.token_len > 0`）。未做登录 POST 验证 token 是否被站点接受。
- **误触**：在 open-cloudflare 里按 click 日志的 `space_focus` 判定——Tab/Space 落到 `INPUT`/`BUTTON`/`A` 等非 Turnstile host 元素即算 1 次误触。FlareSolverr 的 Selenium ActionChains 不记录焦点目标，**误触不可观测**。
- **内存**：OCF 为 macOS 进程树 RSS 求和（会重复计共享内存）+ `footprint` 物理 footprint 采样；FS 为容器 cgroup 内存峰值 + 容器内 `ps` RSS 求和（同样重复计共享）。两者 OS/统计方式不同，只能看量级。

## 结果总览

| 流程 | 成功（token） | 耗时 | 备注 |
|---|---|---|---|
| FlareSolverr 单次 `request.get` + `tabs_till_verify=3` | **0/2**（另有探索性 1 次也 0/3） | 24.3s（页面过、token 0）；122.2s（超时失败）；探索 80.9s（页面过、token 0） | 页面级 challenge + 内嵌 widget 时，单次调用拿不到 token |
| FlareSolverr 会话两步（create → GET → GET+`tabs_till_verify=3` → destroy） | **3/3** | 23.7 / 36.9 / 24.8s（合计，含 create/destroy；中位 24.8s）；step1 14.0–25.8s，step2 9.5–10.9s | 必须两步；step2 日志显示检测到 `cf-turnstile-response` 并点击后拿到 token 752 |
| open-cloudflare 单命令 `--click --widget auto` | **3/3** | 18.4 / 19.1 / 18.4s（中位 18.5s） | 页面 challenge 1 次点击（落 Turnstile host DIV）；widget **0 次点击**，token 自动出现（794） |
| open-cloudflare 两步 `--widget off` → `--widget managed --tabs 3` | **3/3** | 合计 21.2 / 21.6 / 20.9s（中位 21.2s）；step1 17.3–17.7s，step2 3.3–3.9s | step2 token 自动出现，0 次点击、0 误触 |
| open-cloudflare 单命令 `--widget managed`（不填 `--tabs`，自动 1..8） | **3/3** | 31.4 / 23.5 / 18.5s | **2/3 轮发生 1 次误触**：Tab 落到 username 输入框，Space 输入了一个空格；token 最终仍自动出现 |

## 内存实测

| 指标 | FlareSolverr 3.5.2 | open-cloudflare（分支） |
|---|---|---|
| 空闲 | 容器 docker stats 195.5 MiB；cgroup 497 MiB（含 cache）；5 进程（python/Xvfb 等） | 无常驻进程（用完即停）；本次运行前 0 个 shell 进程 |
| 成功流程峰值 | cgroup **1187–1344 MiB**（中位 1215）；容器内 17 进程，其中 Chrome **12** 进程；Chrome RSS 合计 1674–1835 MiB | shell **6** 进程；shell RSS 合计 **1126–1240 MiB** + Node CLI 79 MiB；页面 challenge 阶段 `footprint` 采样 **329 → 378 MiB**（5→6 进程，9s/15s） |
| 单次失败轮（FS） | cgroup 1538 MiB；Chrome RSS 2022 MiB | — |

说明：OCF 的 RSS 合计（~1.2 GiB）与 FS 的 Chrome RSS 合计（~1.7–1.8 GiB）同口径（都会重复计共享内存）；OCF 的物理 footprint 采样（~0.33–0.38 GiB）与 FS 的 cgroup 峰值（~1.2–1.34 GiB）都更接近真实占用，OCF 约为 FS 的 1/3。

## 关键观察

1. **单次调用 vs 两步**：FlareSolverr 的 `tabs_till_verify` 在 `driver.get` 后立刻检查隐藏 input；此时页面还在 CF challenge，隐藏 input 不存在，Turnstile 被跳过；等页面级 challenge 解开后不会再重试 widget。因此这个站点必须用会话两步。open-cloudflare 在 `waitForReady` 解盾后继续等 widget，单命令即可完成。
2. **是否需要点复选框**：这个站点在页面级 challenge 通过后，内嵌 widget 的 iframe 已在 document-start 被补丁（autoAttach），token 自动签发（OCF 794、FS 752）；OCF 的 `--widget auto` 不用点、`--widget managed --tabs 3` 也无点击（token 先到）。FS 的 `tabs_till_verify=3` 仍走 Tab×3+Space 点击后拿到 token。
3. **误触**：真实登录页上，OCF 的 managed 自动递增（1..8）会先把焦点落到 username（且 Space 会输入空格）——2/3 轮各 1 次；显式 `--tabs 3` 或 `--widget auto` 则 0 误触。规范用法：知道 Tab 顺序就用 `--tabs`，或直接 `--widget auto` 等 token。
4. **稳定性**：FS 单次页面级 challenge 3 次里 1 次 120s 超时；会话两步 3/3 成功。OCF 6 次运行（单命令 3 + 两步 3）全部 3/3 成功，页面级 challenge 每次 1 次点击（落 Turnstile host DIV）。
5. **隐私/输出**：FlareSolverr 在 INFO 日志明文打印 `Turnstile token: ...`（docker logs 可见）；open-cloudflare 只输出 `token_len`。FS 返回 `turnstile_token` 值供外部 POST；OCF 不导出 token，但可在过盾后的同一页面上下文直接发 POST/任意请求（本次未做登录 POST）。
6. **请求语义**：FS `solution.status` 恒为 200、`solution.headers` 恒为 `{}`，`response` 是 page_source；OCF `status/headers/body` 为真实 HTTP 语义。
7. **附带问题**：`--tabs` 目前同时作用于页面级 challenge 和嵌入 widget；在“页面级 challenge + 嵌入 widget”页面，若想给 widget 指定 `--tabs 3`，页面级也会用 3 次 Tab 导致过不了页面 challenge（实测 12 次点击后 challenged）。需要两步流程或拆分成两个 tabs 参数。

## 优缺点评估（基于本次站点实测）

### FlareSolverr

优点：
- 成熟稳定，HTTP API 多语言可调；会话机制让“页面级 challenge + 内嵌 widget”可以分两步完成（3/3）。
- 返回 token 值 + cookies + UA，外部 HTTP 客户端（curl/curl_cffi）可直接复用；支持代理、会话 TTL、Docker 多架构。
- 能明确指定 `tabs_till_verify=3`，不需要猜 Tab 次序。

缺点：
- 单次请求在本站点拿不到 token（0/2），必须两步会话；页面级 challenge 耗时波动大（14–26s，单次失败 122s）。
- 总耗时较长：两步中位 24.8s（本次 OCF 单命令 18.5s、两步 21.2s）。
- 内存高：容器 cgroup 峰值 ~1.2–1.34 GiB，Chrome 12 进程 / 总 17 进程；RSS 合计 1.7–1.8 GiB。
- 明文日志打印 Turnstile token；`status/headers` 恒为 200/{}；点击是盲按（不检查控件/焦点，误触不可观测）；只 GET。

### open-cloudflare（experiment/keyboard-click）

优点：
- 单命令完成页面 challenge + 内嵌 widget 等待：中位 18.5s、3/3 成功，最快；两步也只要 21.2s。
- 内存更低：6 个 shell 进程，页面 challenge 阶段 footprint 采样 329–378 MiB（约 FS cgroup 峰值的 1/3）；RSS 合计 ~1.2 GiB + Node 79 MiB。
- 页面级点击有门禁且落到 Turnstile host DIV（0 误触）；widget 已能自动出 token，`--widget auto` 零点击；只输出 token_len，不泄漏 token 值；走页面内 fetch，真实 status/headers/body。

缺点：
- managed 自动递增（不填 `--tabs`）在真实登录页会点到 username 并输入空格（2/3 轮 1 次误触）；应优先 `--widget auto` 或显式 `--tabs`（但 `--tabs` 目前与页面级共用，需两步）。
- 不导出 token 值：如果最终需要给 curl/cffi 等外部客户端 POST，不如 FS 直接；只能在页面内发请求。
- 没有会话/HTTP API/代理等；单机 CLI。

## 选型建议

- 需要把 token 交给外部 HTTP 客户端、已有 FlareSolverr/Prowlarr 生态、需要代理/会话管理：FlareSolverr（但要接受两步、较慢和较高内存）。
- agent 自动测试/单命令快速拿页面与 token、低内存、不想 token 进日志：open-cloudflare（`--widget auto` 或 `--tabs` 两步；避免 managed 自动递增乱点）。

## 后续修复（同日，基于本报告）

- `--tabs` 拆为 `--page-tabs`（页面级，默认 1）与 `--widget-tabs`（嵌入 widget）；旧 `--tabs` 报错提示。
- `--widget managed` 只有显式 `--widget-tabs` 才在 3s 宽限后点击；不填则只等 token（本报告 2/3 轮的 username 误触已消除，复测 managed 无 tabs → 0 次 widget 点击，token 794）。
- 新增 `--turnstile-out <file>`：token 写 0600 JSON（含 url/sitekey/user_agent/captured_at），stdout/日志只给 `token_len`；复测 stdout 不泄漏 token。
- helper DOM 点击后移除；去掉点击后固定 2s 等待；单测 28/28、浏览器自测 28/28。
- 复测（2026-12-15 晚）：`--widget auto`、`--widget managed`（无 tabs）、`--page-tabs 1 --widget-tabs 3 --turnstile-out` 单命令均 ~19s 通过、页面级 1 次点击落 Turnstile host DIV、0 误触、token 794。
