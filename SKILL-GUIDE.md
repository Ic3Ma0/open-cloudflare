# open-cloudflare 使用指南（项目说明书）

本文件是 `open-cloudflare` 的完整 CLI 说明书；运行 `open-cloudflare --help`（或仓库内 `./bin/open-cloudflare --help`）会打印本文件。先读完再动手；只访问已获授权的目标。

## 0. 触发时机（先判断，再用——不要每个网站都触发）

**按需触发**：先用普通 HTTP 客户端（curl / fetch / 代码）或普通浏览器访问目标；只在**实际遇到 Cloudflare** 时才用本工具，不要在任务开始时对所有 URL 预先调用。

出现以下任一信号 → 才触发：

- HTTP 403 且响应头 `cf-mitigated: challenge`，或 `cf-ray` + 页面 `Just a moment...` / `Performing security verification`
- 页面出现 `Verify you are human` 或 `.cf-turnstile` 嵌入组件
- 之前的 `cf_clearance` 失效 / 又遇到 403 挑战
- 需要把 `cf_clearance` / Turnstile token 导出给后续请求

以下情况不要调用：

- 正常 200 页面/API、普通 4xx、非 CF 的 403（DataDome、CloudFront、雷池、自定义规则层拦截）——本工具不处理（会返回 `blocked`）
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

- 雷池、DDoS-Guard、DataDome、CloudFront 等非 Cloudflare 防护
- 规则层拦截绕过、Payload 字典/变异/自动搜索
- 图像、短信、语音验证码
- 需要登录后才可访问的页面：工具不会替你输入账号密码（可复用已有 profile 登录态）

## 2. 安装与环境

- 运行时：Node.js >= 22，零 npm 依赖。
- 浏览器：只使用 `chromium-headless-shell`（无窗口、低内存），自动发现顺序：`--shell <path>` → `OCF_SHELL` → Playwright 缓存（如 `~/Library/Caches/ms-playwright/chromium_headless_shell-*`，含 `linux-arm64`）→ PATH。
- **Linux（Kali / Debian / Ubuntu，实测 Kali arm64）**：`sudo apt-get install -y nodejs chromium-headless-shell`（实测 Node v24.22.2 + `/usr/bin/chromium-headless-shell` 156.0.8078.129），`--check` 会自动发现。Linux 启动参数自动带 `--password-store=basic`（避免无 keyring 的 VM 导航卡在 D-Bus `org.freedesktop.secrets`）；root 自动加 `--no-sandbox`。
- 安装 CLI 与 agent skill（一次性，幂等）：

```sh
sh scripts/install-agent-skill.sh
# 创建 ~/.local/bin/open-cloudflare 软链，以及 ~/.agents/skills、~/.claude/skills、~/.codex/skills 下的 open-cloudflare skill 软链
```

之后可直接用 `open-cloudflare ...`；也可以在仓库里用 `./bin/open-cloudflare ...`。

- 自检：

```sh
open-cloudflare --version
open-cloudflare --check        # 看 shell、端口、profile、运行状态，以及 identity（UA/navigator.platform/platformVersion/arch）
open-cloudflare --help | tail -1   # 应输出 end of guide 标记
```

## 3. 最短闭环

```sh
open-cloudflare fetch --url https://target.example/ --pretty
open-cloudflare --stop
```

环境不确定时先跑 `open-cloudflare --check`。默认参数：`--widget auto`（等待嵌入 Turnstile，managed 模式下自动定位控件、只聚焦不盲点）、页面级 `--page-tabs auto`；页面级交互式挑战需显式加 `--click`（默认不点击）。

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
- 无 keyring 的 Linux VM/容器可能卡导航（旧版）；0.11.3+ 自动加 `--password-store=basic`，并可看 `--check` 的 `identity` 核对身份。
- 挑战难度强依赖出口 IP/风控：同一台机器出口变化时可能从 passed 变成 challenged（0 点击/多次点击都可能失败），先确认是否 IP/风控变化，再调参数。

### 4.6 已知边界

- 跨源跳转：`boards.4chan.org` 挑战通过后跳到 `https://4chan.org/`，在页面内 fetch 原 URL 会被跨源策略拦（`Failed to fetch`）；用最终 URL 请求可过。
- 真实登录页嵌入 Turnstile 若 Tab 顺序未知：优先 `--widget auto`；不行再显式 `--widget-tabs N` 并观察 clicks 里的 `focus`。

## 5. 命令与示例

顶层只有两个命令：`fetch`、`export`；版本/帮助/检查/关闭浏览器是标志：`--version`、`--help`、`--check`、`--stop`。

### 5.1 fetch（主命令：过盾 + 发请求）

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

# 只过挑战、不发业务请求：看 cf_clearance 状态与 Cookie 元信息
open-cloudflare fetch --url https://target.example/ --solve-only --pretty

# 需要看过程日志
open-cloudflare fetch --click --verbose --url https://target.example/ --pretty
```

`--solve-only` 默认直接预热 `--url` 指向的地址（可用 `--warm-url` 覆盖）；输出 `result=solved`（退出码 0）或 `challenged`/`blocked` 等（退出码 1），不创建证据目录。

### 5.2 export（导出凭据给 curl / curl_cffi）

```sh
open-cloudflare export --url https://target.example/ --pretty
open-cloudflare export --url https://target.example/ --format cookie
open-cloudflare export --url https://target.example/ --format curl
open-cloudflare export --url https://target.example/ --out export.json    # 0600
open-cloudflare export --url https://target.example/ --no-solve            # 只读当前 profile 凭证
open-cloudflare export --url https://target.example/ --jar cf.json         # 0600：cf_clearance + UA + cookies
```

`--jar` 写出的 0600 JSON 含 `url` / `user_agent` / `minted_at` / `expires_at` / `cookies` / `cookie_list` / `usage`，可直接给指纹 curl 用；`User-Agent` 必须与 `user_agent` 逐字节一致。

### 5.3 元操作（标志）

- `open-cloudflare --version`：版本号（JSON）。
- `open-cloudflare --help`（或 `-h`，或位置参数 `help`，或不带任何参数）：打印本说明书，末尾有 `[open-cloudflare:help] end of guide` 标记。
- `open-cloudflare --check`：检查 shell、端口、profile、运行状态，并输出 `identity`（UA、`navigator_platform`、`platform_version`、architecture、bitness，Linux/Mac A/B 对照用）。
- `open-cloudflare --stop`：关闭本工具启动的浏览器（读当前 `OCF_HOME` 的状态文件；自定义 `OCF_HOME` 时停进程也用同一个值）。

## 6. 结果与退出码

| result | 退出码 | 含义 |
|---|---|---|
| `passed` | 0 | `fetch` 拿到业务响应（GET/POST 等业务请求完成，含 4xx/5xx 业务响应） |
| `solved` | 0 | `fetch --solve-only` 挑战通过 |
| `exported` | 0 | `export` 成功导出凭据 |
| `challenged` | 1 | 挑战未完成，停止并记录 |
| `blocked` | 1 | 规则层拦截/非 CF 防护，不是挑战 |
| `throttled` | 1 | 触发限流，按 `Retry-After` 退避 |
| `auth_required` | 1 | 跳转到登录页 |
| `origin_error` | 1 | 挑战已通过，源站返回 5xx |
| `error` | 1 / 2 | 1=运行/环境/浏览器失败（shell 缺失、导航超时、写文件失败等）；2=用法错误（看 `error`） |

只有 `result=passed`（或 solve-only 的 `solved` / export 的 `exported`）才为 0；运行/环境/浏览器失败为 1，用法错误为 2（看 `error`）。

`fetch` 关键 JSON 字段：

- `result` / `ok` / `status` / `status_text` / `final_url` / `redirected` / `content_type` / `headers`
- `body`（内联时）/ `body_file` / `body_len`（字节）/ `body_b64` / `body_truncated`
- `clearance`: `warm_state`、`challenge_seen`、`solved`、`waited_ms`、`click_attempts`、`clicks[]`、`cf_clearance`、`cf_ray`
- `turnstile`: `mode`、`present`、`token_len`、`sitekey`、`waited_ms`、`timed_out`、`clicks[]`（token 值不在这里）
- `turnstile_file`、`evidence`（case 目录）、`browser`、`spent`、`notes`、`next_steps`

`fetch --solve-only` 主要字段：`result` / `ok` / `url` / `final_url` / `waited_ms` / `challenge_seen` / `click_attempts` / `clicks[]` / `cf_clearance`（布尔）/ `cf_clearance_domain` / `user_agent` / `cookies`（仅元信息）/ `turnstile` / `turnstile_file` / `browser` / `spent` / `notes` / `next_steps`。

`export` 主要字段：`result` / `ok` / `url` / `host` / `user_agent` / `cf_clearance{present,...}` / `cookie_header` / `cookies` / `curl` / `turnstile` / `turnstile_file` / `jar_file` / `warm{url,state,waited_ms,click_attempts}` / `browser` / `spent` / `notes` / `next_steps`。

`clicks[]` 每项：`tabs`、`widget`（js-iframe / cdp-iframe / verify-button）、`auto_tabs` / `scanned` / `target_count`（auto 定位时）、`auto_fallback` / `auto_reason`（page 级 auto 未命中时回退固定次数）、`focus[]`（Tab 落点 tag/outer/rect/title）、`space_focus`、`button`。注意：managed 自动定位控件未找到时不点击，该次跳过不写入 `turnstile.clicks[]`（因此可能为空），也不会盲点；可结合 `turnstile.present` / `token_len` / `timed_out` 判断。

## 7. 选项速查

通用（fetch/export）：`--url`、`--warm-url`、`--scheme`（raw/无 scheme URL 时指定 http/https）、`--timeout`（秒，默认 90）、`--port`（默认 9333）、`--profile`、`--shell`、`--fresh`、`--reset-profile`、`--force-reset`、`--pretty`、`--click`、`--page-tabs <n|auto>`（默认 auto）、`--widget auto|managed|off`（默认 auto）、`--widget-tabs <n|auto>`、`--widget-timeout <秒>`（正数）、`--no-widget`、`--turnstile-out`、`--disable-media`（不加载图片/CSS/字体/音视频）。

fetch 独有：`--request`、`--method`、`--header`、`--cookie`、`--body`、`--body-file`、`--req-timeout`（默认 30）、`--max-body`（默认 2097152）、`--inline-max`（默认 65536）、`--no-body`、`--out`、`--solve-only`、`--evidence`（证据目录根，默认 `.open-cloudflare/cases`；也用于 `--check` 输出 `evidence_root`）、`--verbose`（stderr 阶段日志；export 不产生 verbose 日志，也不读取 `--evidence`）。

export 独有：`--format json|cookie|curl`、`--no-solve`、`--out`、`--jar <file>`。

元操作：`--check`、`--stop`、`--version`、`--help`（`-h`）。

已移除的旧命令/旧选项传入时会返回明确的迁移提示（不再静默忽略），不在本表列出。

环境变量：`OCF_HOME`（状态/profile 根，默认系统临时目录下 `open-cloudflare`；多实例/隔离测试时设不同值）、`OCF_SHELL`（shell 路径）、`OCF_PLATFORM_VERSION` / `OCF_SHELL_PLATFORM_VERSION`（覆盖 UA-CH platformVersion，A/B 用）。

## 8. 安全与证据

- 只访问已授权目标；0.9.1 起无内置 scope 白名单，授权由调用方确认。
- Cookie、`cf_clearance`、UA、`--jar`/`--out`/`--turnstile-out` 文件、profile、请求/响应正文都等同凭据或敏感数据：不要打印、不要提交、不要外发。
- 证据目录 0700、文件 0600；元数据脱敏，正文未脱敏。
- `--reset-profile` 会丢登录态；只允许重置工具管理的 profile，自定义 `--profile` 需显式 `--force-reset`。
- 遇到 `blocked` / `throttled` 停止，不连续重放；同一目标最多两次挑战尝试；不尝试图像/短信/语音验证码；不做规则层拦截绕过。
- 不要把本仓库发布为公共 GitHub 仓库；详细安全模型看 `SECURITY.md`。

## 9. 排查

| 现象 | 处理 |
|---|---|
| `open-cloudflare: command not found` | 跑 `sh scripts/install-agent-skill.sh`；或用仓库内 `./bin/open-cloudflare` |
| `--check` 报找不到 shell | 安装 chromium-headless-shell；或 `--shell <path>` / 设置 `OCF_SHELL` |
| 一直 `challenged` | 看 `clearance.clicks[].focus`：auto 是否落到了 Turnstile host（`auto_tabs`/`scanned`/`auto_fallback`）；没落到就显式 `--page-tabs <n>`；确认 `--click`；换出口 IP（IP/风控变化很常见）；确认版本 ≥0.11.4（0.11.3 有 iframe Accept-Language 回归）；试 `--reset-profile`（会丢登录态） |
| Linux VM 导航超时（`CDP 超时: Page.navigate`） | 0.11.3+ 已自动 `--password-store=basic`（避开 keyring/Secret Service）；确认版本；仍超时看 `--check` 的 `identity` / `OCF_DEBUG_LOG` |
| 嵌入 Turnstile 没 token | `--warm-url` 指向带 widget 的页面；`--widget auto` 等待自动签发；确需点击用 `--widget managed`（默认自动定位控件，未找到时不点击）或 `--widget managed --widget-tabs N`；看 `turnstile.present` / `token_len` / `timed_out` 及 `turnstile.clicks[]` 的 `auto_tabs` / `focus`（自动定位未命中时 clicks 为空） |
| 页面图片/CSS 太多拖慢 | 加 `--disable-media`（不加载图片/CSS/字体/音视频；不影响脚本/接口）；需要图片内容时不要加 |
| `blocked` | 规则层/非 CF 防护（DataDome 等）；不要重放 |
| `origin_error` 530/5xx | 挑战已过，源站/隧道问题，查目标本身 |
| `Failed to fetch` | 目标发生跨源跳转（如 boards.4chan.org→4chan.org）或页面内网络失败；改用最终 URL |
| 旧命令/旧参数报错 | 错误信息里有迁移提示；命令收敛为 `fetch` / `export`，元操作用 `--version` / `--help` / `--check` / `--stop` |

## 10. 验证与开发

```sh
npm test                 # 离线单测
npm run test:browser     # 浏览器端到端自测（本地靶场，无窗口）
node --test test/*.test.mjs   # 没有 npm 的最小 Linux 安装可用
node --check open-cloudflare.mjs
```

参考：`README.md`、`README.zh-CN.md`、`AGENTS.md`、`SECURITY.md`、`QUICKSTART.md`、`KEYBOARD-EXPERIMENT.md`、`WIDGET-LOGIN-BENCH.md`、`REAL-SITES-BENCH.md`、`LINUX-VM-BENCH.md`。
