# open-cloudflare 使用指南（项目说明书）

本文件是 `open-cloudflare` 的完整 CLI 使用说明书；agent 的入口 skill 只负责触发，随后运行 `open-cloudflare skill`（或仓库内 `./bin/open-cloudflare skill`）就会打印本指南。先读完再动手；只访问已获授权的目标。

## 0. 触发时机（先判断，再用——不要每个网站都触发）

**按需触发**：先用普通 HTTP 客户端（curl / fetch / 代码）或普通浏览器访问目标；只在**实际遇到 Cloudflare** 时才用本工具，不要在任务开始时对所有 URL 预先调用。

出现以下任一信号 → 才触发：

- HTTP 403 且响应头 `cf-mitigated: challenge`，或 `cf-ray` + 页面 `Just a moment...` / `Performing security verification`
- 页面出现 `Verify you are human` 或 `.cf-turnstile` 嵌入组件
- 之前的 `cf_clearance` 失效 / 又遇到 403 挑战
- 需要把 `cf_clearance` / Turnstile token 导出给后续请求

以下情况不要调用：

- 正常 200 页面/API、普通 4xx、非 CF 的 403（DataDome、CloudFront、雷池、自定义 WAF）——本工具不处理（会返回 `blocked`）
- 普通网页抓取、表单填写、登录态浏览 → 用 `ego-browser` 或普通 HTTP 客户端
- 没有被 CF 挡住的文件下载/接口调用

同一任务只对真正被 CF 挡住的目标使用；一次过盾后复用 profile/cookies 发后续请求，不要每个 URL 都起一次。

## 1. 适用 / 不适用

适用：目标站点有 Cloudflare 挑战，并需要在同一浏览器上下文里取回业务响应或导出浏览器凭证（`cf_clearance` + UA）。

- 非交互式 managed challenge（自动过）：`Just a moment...` / `Performing security verification`
- 交互式复选框：`Verify you are human`（页面级 Turnstile，可能需要点 1 次）
- 嵌入 Turnstile：登录页/表单里的 `.cf-turnstile` 小组件（要拿 `cf-turnstile-response` token）
- 需要真实 HTTP 语义：任意方法/头/体、真实状态码/响应头/正文、二进制响应

不适用：

- 雷池（SafeLine）、DDoS-Guard、DataDome、CloudFront/AWS WAF 等非 Cloudflare 防护
- WAF 规则层绕过、Payload 字典/变异/自动搜索
- 图像、短信、语音验证码
- 需要登录后才可访问的页面：工具不会替你输入账号密码（可复用已有 profile 登录态）

## 2. 安装与环境

- 运行时：Node.js >= 22，零 npm 依赖。
- 浏览器：只使用 `chromium-headless-shell`（无窗口、低内存），自动发现顺序：`--shell <path>` → `OCF_SHELL` → Playwright 缓存（如 `~/Library/Caches/ms-playwright/chromium_headless_shell-*`，含 `linux-arm64`）→ PATH。
- **Linux（Kali / Debian / Ubuntu，实测 Kali arm64）**：`sudo apt-get install -y nodejs chromium-headless-shell`（实测 Node v24.22.2 + `/usr/bin/chromium-headless-shell` 156.0.8078.129），`doctor` 自动发现。Linux 启动参数自动带 `--password-store=basic`（避免无 keyring 的 VM 导航卡在 D-Bus `org.freedesktop.secrets`）；root 自动加 `--no-sandbox`。
- 安装 CLI 与 agent skill（一次性，幂等）：

```sh
sh scripts/install-agent-skill.sh
# 创建 ~/.local/bin/open-cloudflare 软链，以及 ~/.agents/skills、~/.claude/skills、~/.codex/skills 下的 open-cloudflare skill 软链
```

之后可直接用 `open-cloudflare ...`；也可以在仓库里用 `./bin/open-cloudflare ...`。

- 自检：

```sh
open-cloudflare version
open-cloudflare doctor        # 看 shell、端口、profile、运行状态，以及 identity（UA/navigator.platform/platformVersion/arch）
open-cloudflare skill | tail -1   # 应输出 end of guide 标记
```

## 3. 最短闭环

```sh
open-cloudflare doctor
open-cloudflare fetch --url https://target.example/ --pretty
open-cloudflare stop
```

默认参数按“现代 Cloudflare 站点”配好：`--click` 处理交互式挑战，`--widget auto` 等待嵌入 Turnstile，不需要额外开关。

## 4. 防护类型打法（先判断类型，再选参数）

### 4.1 非交互式 managed challenge（自动过）

页面会自己验证并放行，不需要点击。直接：

```sh
open-cloudflare fetch --url https://target.example/ --pretty
```

实测（0.11.0）：bleepingcomputer / resetera / glassdoor / nexusmods / mediafire 登录页均 0 点击、8.6–17.1s 通过。加 `--click` 也不会乱点：首点要等到 10s 且必须检测到 Turnstile 控件，自动过站点在 10s 前已经完成。

### 4.2 交互式复选框（Verify you are human）

```sh
open-cloudflare fetch --url https://target.example/ --click --pretty
```

点击逻辑（FlareSolverr 风格）：确认页面存在 Turnstile iframe（含 closed shadow root 内）/ `Verify you are human` 按钮后，聚焦页面顶部 → `Tab × N` → `Space` → 尝试点 `Verify you are human`；10s 宽限、每 6s 重试、最多 12 次，每次点击后清理注入的 helper。

- **默认 `--page-tabs auto`（0.12.0+）**：先收集 Turnstile iframe / 可见 host / Verify 按钮的屏幕矩形，再逐个 Tab 聚焦（**不按 Space**），焦点矩形落到控件上才按 Space；最多扫 30 个焦点。找不到可见控件时回退到固定 `--page-tabs 1`（旧行为）。
- 也可以用 `--page-tabs <n>`（0-30）固定 Tab 次数（例如旧实测 glassdoor 在 Linux 需 2 次、neogaf 1 次）。
- 点击日志：`tabs`（实际/固定次数）、`auto_tabs`、`scanned`、`target_count`、`auto_fallback`、`focus[]`、`space_focus`。

实测（0.12.0）：neogaf 自动定位 Tab1 聚焦 host DIV、20s 左右通过；local selftest 验证 auto 会跳过前置链接（Tab1 链接 → Tab2 host）再按 Space；没有误触。

### 4.3 嵌入 Turnstile（登录页/表单）

默认 `--widget auto`：页面加载后等待 `cf-turnstile-response` token，不盲点。注意 `--warm-url` 要指向带 widget 的页面（默认是站点根路径）：

```sh
open-cloudflare fetch --warm-url https://target.example/login \
  --url https://target.example/login --click --widget auto --pretty
```

- 实测：chess.com/login（token 816）、careerjet.cz（token 794）、dvwa 登录页（token 794）都在 OOPIF 补丁后 **0 点击自动出 token**，9.8–10.3s。
- 若 token 不自动出现、且你知道 Tab 顺序：

```sh
open-cloudflare fetch --widget managed --widget-tabs 3 \
  --warm-url https://target.example/login --url https://target.example/login --pretty
```

  `--widget managed` 的行为：先留 3s 宽限等 token 自动出现；之后若显式给 `--widget-tabs N`，用固定次数点击；若**不填或填 `--widget-tabs auto`**，自动按焦点矩形定位 Turnstile host 再按 Space（只聚焦不盲点，找不到控件就不点，最多 6 次）。本地 selftest 验证：有可见 host 时能自动定位点击，没有控件时 0 点击。
- 需要把 token 交给外部 HTTP 客户端（curl/curl_cffi）：

```sh
open-cloudflare fetch --widget auto --turnstile-out token.json \
  --warm-url https://target.example/login --url https://target.example/login --pretty
```

  `token.json` 为 0600 JSON（url / token / sitekey / user_agent / captured_at）；stdout/日志仍只显示 `token_len`，不打印 token。

### 4.4 阻断 / 非 Cloudflare 防护

- Cloudflare 规则层拦截（403、非挑战页）返回 `result=blocked`，按 `next_steps` 处理，不要连续重放。
- 非 CF（DataDome、CloudFront 等）工具不处理：实测 g2.com（DataDome）返回 `blocked`。
- `origin_error`：挑战已通过但源站 5xx（如源站/隧道挂了）；看 `cf_clearance=true` 与 `status`/`next_steps`，不是过盾失败。

### 4.5 Linux 环境差异（实测 Kali arm64 + headless-shell 156）

- 普通 CF 挑战可通过：bleepingcomputer 22.5s、resetera 21.8s、neogaf 20.4s、4chan 20.1s、mediafire 登录页 42.5s（各 1 次或 0 次点击；新身份下需重新实测）。
- **焦点顺序/交互可能不同**：0.12.0 起默认 `--page-tabs auto`，glassdoor 在 Linux VM 默认即可通过（不再必须 `--page-tabs 2`）；0.11.4 起嵌入 Turnstile 在 Linux 上也能自动出 token（chess token 709、careerjet token 709/688，0 点击）；个别站点若不自动，再用 `--widget managed`（自动定位）或 `--widget-tabs N` 固定次数回退。
- 媒体多（图片/CSS/字体）的页面可加 `--disable-media` 减少加载（不影响脚本/接口）。
- 需要把整个过程（挑战 → 复选框 → 自动点击 → 成功页）录下来：加 `--video run.mp4`（也支持 `.gif`/`.webm`；需本机 `ffmpeg`；0600 文件，可能含页面内容；JSON 里 `video_file` 给出路径）。
- 无 keyring 的 Linux VM/容器可能卡导航（旧版）；0.11.3+ 自动加 `--password-store=basic`，并可看 `doctor.identity` 核对身份。
- 挑战难度强依赖出口 IP/风控：同一台机器出口变化时可能从 passed 变成 challenged（0 点击/多次点击都可能失败），先确认是否 IP/风控变化，再调参数。

### 4.6 已知边界

- 跨源跳转：`boards.4chan.org` 挑战通过后跳到 `https://4chan.org/`，在页面内 fetch 原 URL 会被跨源策略拦（`Failed to fetch`）；用最终 URL 请求可过。
- 真实登录页嵌入 Turnstile 若 Tab 顺序未知：优先 `--widget auto`；不行再显式 `--widget-tabs N` 并观察 clicks 里的 `focus`。

## 5. 命令与示例

### 5.1 fetch（主命令）

```sh
# GET / 任意方法
open-cloudflare fetch --url https://target.example/api/items --pretty
open-cloudflare fetch --url https://target.example/api --method POST \
  --header 'Content-Type: application/json' --body '{"a":1}' --pretty

# 重放原始 HTTP 请求（Burp / curl -v 保存）
open-cloudflare fetch --request req.txt --scheme https --pretty

# 二进制/大响应：不内联 body，另存文件（0600）
open-cloudflare fetch --url https://target.example/file.bin --no-body --out out.bin --pretty
open-cloudflare fetch --url https://target.example/big --max-body 4096 --no-body --pretty

# 需要在解盾时截图、或看过程日志
open-cloudflare fetch --click --shot --verbose --url https://target.example/ --pretty

# 录屏：访问 → 复选框 → 自动点击 → 成功页（需本机 ffmpeg）
open-cloudflare fetch --click --widget auto --video run.mp4 --url https://target.example/ --pretty
```

### 5.2 solve（只过挑战）

```sh
open-cloudflare solve --url https://target.example/ --pretty
open-cloudflare solve --url https://target.example/ --jar cf.json          # 0600：cookie + UA
```

### 5.3 export（给 curl / curl_cffi）

```sh
open-cloudflare export --url https://target.example/ --pretty
open-cloudflare export --url https://target.example/ --format curl
open-cloudflare export --url https://target.example/ --out export.json    # 0600
open-cloudflare export --url https://target.example/ --no-solve            # 只读当前 profile 凭证
```

### 5.4 doctor / stop / skill / version

`doctor` 检查 shell、端口、profile 并输出 `identity`（UA、`navigator_platform`、`platform_version`、architecture、bitness，Linux/Mac A/B 对照用）；`stop` 关闭本工具启动的浏览器（读当前 `OCF_HOME` 的状态文件；自定义 `OCF_HOME` 时停进程也用同一个值）。

## 6. 结果与退出码

| result | 退出码 | 含义 |
|---|---|---|
| `passed` | 0 | 拿到业务响应（GET/POST 等业务请求完成，含 4xx/5xx 业务响应） |
| `challenged` | 1 | 挑战未完成，停止并记录 |
| `blocked` | 1 | 规则层拦截/非 CF 防护，不是挑战 |
| `throttled` | 1 | 触发限流，按 `Retry-After` 退避 |
| `auth_required` | 1 | 跳转到登录页 |
| `origin_error` | 1 | 挑战已通过，源站返回 5xx |
| `error` | 1 / 2 | 1=请求未完成；2=用法/环境错误（看 `error`） |

`solve` / `export` 成功时退出码 0（`solved` / `exported`）。只有 `result=passed`（或 solve/export 成功）才为 0；用法/环境错误为 2。

`fetch` 关键 JSON 字段：

- `result` / `ok` / `status` / `status_text` / `final_url` / `redirected` / `content_type` / `headers`
- `body`（内联时）/ `body_file` / `body_len`（字节）/ `body_b64` / `body_truncated`
- `clearance`: `warm_state`、`challenge_seen`、`solved`、`waited_ms`、`click_attempts`、`clicks[]`、`cf_clearance`、`cf_ray`
- `turnstile`: `mode`、`present`、`token_len`、`sitekey`、`waited_ms`、`timed_out`、`clicks[]`（token 值不在这里）
- `turnstile_file`: `--turnstile-out` 写出的路径或 null；`shot_file`；`video_file`（`--video` 输出路径或 null）；`evidence`（case 目录）；`browser`；`spent`；`notes`；`next_steps`
- `clicks[]` 每项：`tabs`、`widget`（js-iframe / cdp-iframe / verify-button）、`auto_tabs` / `scanned` / `target_count`（auto 定位时）、`auto_fallback` / `auto_reason`（回退/跳过时）、`focus[]`（Tab 落点 tag/outer/rect/title）、`space_focus`、`button`；`skipped=true` 表示 auto 未找到控件、未点击

## 7. 选项速查

通用（fetch/solve/export）：`--url`、`--warm-url`、`--timeout`（秒，默认 90）、`--port`（默认 9333）、`--profile`、`--shell`、`--fresh`、`--reset-profile`、`--force-reset`、`--evidence`、`--pretty`、`--verbose`、`--click`、`--page-tabs <n|auto>`（默认 auto）、`--widget auto|managed|off`、`--widget-tabs <n|auto>`（managed 默认 auto）、`--widget-timeout`、`--no-widget`、`--turnstile-out`、`--scheme`（raw/无 scheme URL 时指定 http/https）、`--disable-media`（不加载图片/CSS/字体/音视频）。

fetch 独有：`--request`、`--method`、`--header`、`--cookie`、`--body`、`--body-file`、`--req-timeout`（默认 30）、`--max-body`（默认 2097152）、`--inline-max`（默认 65536）、`--no-body`、`--out`、`--shot`、`--video <file>`（录屏 `.mp4`/`.gif`/`.webm`；需本机 ffmpeg；0600，可能含页面内容）。
solve：`--jar`。export：`--format json|cookie|curl`、`--no-solve`、`--out`。

已移除/不要使用：`--browser`、`--headless`、`--visible`、`--chrome`、`--ua`、`--scope`、`--no-scope`；`--tabs` 已拆分为 `--page-tabs` / `--widget-tabs`（旧参数会明确报错）。

环境变量：`OCF_HOME`（状态/profile 根，默认系统临时目录下 `open-cloudflare`；多实例/隔离测试时设不同值）、`OCF_SHELL`（shell 路径）、`OCF_PLATFORM_VERSION` / `OCF_SHELL_PLATFORM_VERSION`（覆盖 UA-CH platformVersion，A/B 用）。

## 8. 安全与证据

- 只访问已授权目标；0.9.1 起无内置 scope 白名单，授权由调用方确认。
- Cookie、`cf_clearance`、UA、`--jar`/`--out`/`--turnstile-out` 文件、profile、请求/响应正文都等同凭据或敏感数据：不要打印、不要提交、不要外发。
- 证据目录 0700、文件 0600；元数据脱敏，正文/截图/录屏未脱敏（`--video` 文件 0600，可能含页面内容，勿随意外发）。
- `--reset-profile` 会丢登录态；只允许重置工具管理的 profile，自定义 `--profile` 需显式 `--force-reset`。
- 遇到 `blocked` / `throttled` 停止，不连续重放；同一目标最多两次挑战尝试；不尝试图像/短信/语音验证码；不做规则层 WAF 绕过。
- 不要把本仓库发布为公共 GitHub 仓库；详细安全模型看 `SECURITY.md`。

## 9. 排查

| 现象 | 处理 |
|---|---|
| `open-cloudflare: command not found` | 跑 `sh scripts/install-agent-skill.sh`；或用仓库内 `./bin/open-cloudflare` |
| `doctor` 报找不到 shell | 安装 chromium-headless-shell；或 `--shell <path>` / 设置 `OCF_SHELL` |
| 一直 `challenged` | 看 `clearance.clicks[].focus`：auto 是否落到了 Turnstile host（`auto_tabs`/`scanned`/`auto_fallback`）；没落到就显式 `--page-tabs <n>`；确认 `--click`；换出口 IP（IP/风控变化很常见）；确认版本 ≥0.11.4（0.11.3 有 iframe Accept-Language 回归）；试 `--reset-profile`（会丢登录态） |
| Linux VM 导航超时（`CDP 超时: Page.navigate`） | 0.11.3+ 已自动 `--password-store=basic`（避开 keyring/Secret Service）；确认版本；仍超时看 `doctor.identity`/`OCF_DEBUG_LOG` |
| 嵌入 Turnstile 没 token | `--warm-url` 指向带 widget 的页面；`--widget auto`；确需点击用 `--widget managed`（auto 定位控件）或 `--widget managed --widget-tabs N`；看 `turnstile.clicks[]` 的 `auto_tabs`/`skipped`/`focus` |
| 页面图片/CSS 太多拖慢 | 加 `--disable-media`（不加载图片/CSS/字体/音视频；不影响脚本/接口）；需要图片内容时不要加 |
| `--video` 报 ffmpeg 失败/不可用 | 安装 ffmpeg（macOS `brew install ffmpeg`；Kali/Debian `sudo apt-get install -y ffmpeg`）；录屏是可选功能，fetch 主流程不受影响（notes 会给出原因） |
| `blocked` | 规则层/非 CF 防护（DataDome 等）；不要重放 |
| `origin_error` 530/5xx | 挑战已过，源站/隧道问题，查目标本身 |
| `Failed to fetch` | 目标发生跨源跳转（如 boards.4chan.org→4chan.org）或页面内网络失败；改用最终 URL |
| 旧参数报错 | `--browser/--headless/--visible/--chrome/--ua/--scope/--tabs` 已移除或拆分，按提示改 |

## 10. 验证与开发

```sh
npm test                 # 离线单测（34 个）
npm run test:browser     # 浏览器端到端自测（31 项；本地靶场，无窗口）
node --test test/*.test.mjs   # 没有 npm 的最小 Linux 安装可用
node --check open-cloudflare.mjs
```

参考：`README.md`、`README.zh-CN.md`、`AGENTS.md`、`SECURITY.md`、`QUICKSTART.md`、`KEYBOARD-EXPERIMENT.md`、`WIDGET-LOGIN-BENCH.md`、`REAL-SITES-BENCH.md`、`LINUX-VM-BENCH.md`。
