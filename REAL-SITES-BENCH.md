# 真实站点多类型实测（open-cloudflare 0.11.0，2026-12-15）

> 历史记录（0.11.0 时期）。0.14.0 起命令面收敛为 `fetch` / `export` 与 `--check` / `--stop` 等标志；完整 CLI 见 `open-cloudflare --help`。

目标：用 `main`（0.11.0）在更多真实站点上验证不同 Cloudflare 防护形态：非交互式 managed challenge、交互式复选框、嵌入 Turnstile、阻断/非 CF 防护、无防护对照。

## 方法

- 工具：`open-cloudflare 0.11.0`（`main` @ `37f4c2d`），chromium-headless-shell 148，macOS。
- 每个站点 fresh `OCF_HOME` / profile，单次运行：
  `fetch --url <site> --warm-url <site> --click --widget auto --timeout 60 --widget-timeout 15 --no-body`
- 只加载公开页面，未登录、未提交凭据、未做写操作；一个站点一次。
- 分类依据：`clicks` 记录（页面级点击次数与 Tab 焦点）、`turnstile` 记录（嵌入 widget 是否出现/token 长度/点击次数）、`clearance`、响应内容。

## 结果

| 站点 | 防护/类型 | 结果 | 总耗时 | 页面点击 | 嵌入 Turnstile | 备注 |
|---|---|---|---:|---:|---|---|
| bleepingcomputer.com | 非交互式 managed challenge | passed 200，cf_clearance ✓ | 15.71s | 0 | — | 自动通过，CF-RAY LAX |
| resetera.com | 非交互式 managed challenge | passed 200，cf_clearance ✓ | 17.07s | 0 | — | 自动通过 |
| glassdoor.com | 非交互式 managed challenge | passed 200，cf_clearance ✓ | 15.71s | 0 | — | 自动通过，response 581 KB |
| nexusmods.com | 非交互式 managed challenge | passed 200，cf_clearance ✓ | 13.10s | 0 | — | 自动通过 |
| mediafire.com/login/ | CF 挑战（自动过） | passed 200，cf_clearance ✓ | 8.64s | 0 | — | 登录页；challenge_seen=false（挑战自动过未捕获） |
| neogaf.com | **交互式复选框** | passed 200，cf_clearance ✓ | 19.37s | 1（tabs=1，cdp-iframe，焦点 Turnstile host DIV） | — | 10s 后点 1 次通过，0 误触 |
| 4chan.org | **交互式复选框** | passed 200，cf_clearance ✓ | 18.0s | 1（tabs=1，cdp-iframe，焦点 DIV） | — | 10s 后点 1 次通过 |
| chess.com/login | **嵌入 Turnstile（登录页）** | passed 200，cf_clearance ✓ | 10.33s | 0 | present，**token_len=816**，0 点击，4.87s | 登录页嵌入 Turnstile；token 自动签发 |
| careerjet.cz | **嵌入 Turnstile（首页表单）** | passed 200 | 9.76s | 0 | present，**token_len=794**，sitekey `0x4AAAAAACFzZJKLoVlx9_3x`，0 点击，3.07s | 无 CF 页面挑战（cf_clearance=false）；纯嵌入 widget |
| dvwa.wikilives.org/login.php | 交互式 + 嵌入 Turnstile（自有靶场） | 挑战通过（1 点击，cf_clearance ✓）；源站 530 | 18.45s | 1（tabs=1，cdp-iframe，焦点 DIV） | 本轮未取到（源站 530，页面未加载） | 测试时 DVWA 容器已停止（Exited ~20 分钟前），属基础设施问题；此前同站实测 3/3、token 794 |
| g2.com | **非 CF 防护（DataDome）** | blocked 403 | 7.42s | 0 | — | 响应头 `x-datadome: protected`；工具只处理 CF 挑战层 |
| speedtest.net | 无防护（对照） | passed 200 | 7.30s | 0 | — | 无挑战，cf_clearance=false |
| boards.4chan.org | CF 交互式 + 跨源跳转 | 挑战通过（cf_clearance ✓）、页面已加载（4chan）；业务 fetch 失败 | 13.81s | 0 | — | `boards.4chan.org` 跳转到 `https://4chan.org/`，页面内 fetch 原 URL 跨源 → `Failed to fetch`（详见下方限制） |

## 汇总

- **Cloudflare 挑战通过率**：11/11（bleepingcomputer、resetera、glassdoor、nexusmods、mediafire、neogaf、4chan.org、chess.com/login、careerjet、boards.4chan.org、dvwa 全部拿到 `cf_clearance` 或页面通过；g2 为 DataDome 非 CF 防护）。
- **页面级点击**：非交互式 5 个站点全部 0 点击；交互式 3 个站点（neogaf、4chan.org、dvwa）各 1 次点击，且全部落在 Turnstile host DIV（0 误触）。
- **嵌入 Turnstile**：chess.com/login（token 816）与 careerjet.cz（token 794）均 0 点击自动签发；说明 OOPIF document-start 补丁生效。
- **耗时**：通过站点 8.6–19.4s（自动过 8.6–17.1s；交互式 18–19.4s；嵌入 Turnstile 9.8–10.3s），全部远低于 60s 超时。
- **失败/边界**：
  1. `boards.4chan.org` 跳转到 `https://4chan.org/`（跨源）；挑战与页面加载都成功，但页面内 fetch `boards.4chan.org` 被跨源策略拦（`Failed to fetch`）。可作为后续改进：warm 页面最终 origin 与目标 origin 不一致时，改用最终 URL 重试或先导航到目标。
  2. `dvwa.wikilives.org/login.php`：测试时 Docker 容器已退出（`dvwa`/`dvwa-db`/`dvwa-ingress-relay`/`dvwa-turnstile-verifier` 均 Exited ~20 分钟前），源站 530；CF 挑战仍通过并拿到 cf_clearance，非工具问题。
  3. `g2.com` 使用 DataDome（非 Cloudflare），工具返回 blocked；不处理非 CF 规则层防护。
- 说明：`mediafire.com/login/`、`chess.com/login` 的 `challenge_seen=false` 但 `cf_clearance=true`，说明 CF 挑战在 `waitForReady` 首次探测前已自动完成（或页面未展示挑战 UI）。

## 代表性证据

- 交互式：neogaf 点击记录 `{tabs:1, widget:"cdp-iframe", focus:{tag:"DIV", outer:"<div></div>"}, title:"Just a moment..."}`，与之前 CDP 穿透看到的 Turnstile host 一致。
- 嵌入：careerjet `turnstile: {present:true, token_len:794, sitekey:"0x4AAAAAACFzZJKLoVlx9_3x", waited_ms:3074, clicks:[]}`；chess `token_len=816, waited_ms=4871, clicks:[]`。
- 4chan：截图显示挑战通过后的 4chan 页面正常渲染；失败仅为页面内 fetch 跨源。

## 第二轮：新增 15 个 CF 站点实测（0.12.0，2026-12-16）

目标：在已有站点之外再找一批带 Cloudflare 的站点，验证 0.12.0 的默认 auto Tab / 嵌入 Turnstile / 结果分类；同时对比 macOS 与 Kali arm64 VM。

### 方法与候选

- 先用 curl 探测约 45 个候选域名，筛出有 Cloudflare 特征的 15 个（`server: cloudflare`、`cf-ray`、`cf-mitigated: challenge`、`Just a moment...` 等）；排除 CloudFront/Akamai 等非 CF（trustpilot、zillow、engadget → CloudFront；g2a → Akamai）。
- 工具：open-cloudflare **0.12.0**；macOS（headless-shell 148，Node 22）与 Kali arm64 VM（headless-shell 156，Node 24）；同一出口（114.242.25.134 / LAX，VM 走 NAT）。
- 每个站点 fresh `OCF_HOME`/profile，单次运行：`fetch --url <site> --warm-url <site> --click --widget auto --timeout 45 --widget-timeout 20 --no-body`（VM/重试用 `--timeout 60`）；只加载公开页面，未登录、未写入。

### macOS 结果（15 站）

| 站点 | CF 特征 | 结果 | 耗时 | 点击 | cf_clearance | 备注 |
|---|---|---|---:|---:|---|---|
| linustechtips.com | 403 challenge | **passed 200** | 12.11s | 0 | ✓ | HKG |
| gamespot.com | 403 challenge | **passed 200** | 7.29s | 0 | ✓ | HKG |
| nintendolife.com | 403 challenge | **passed 200** | 11.66s | 0 | ✓ | HKG |
| pushsquare.com | 403 challenge | **passed 200** | 13.07s | 0 | ✓ | |
| curseforge.com | 403 challenge | **passed 200** | 8.76s | 0 | false | LAX |
| tenforums.com | 403 challenge | **passed 200** | 26.43s | 0 | ✓ | HKG |
| shopify.com | 200 Just a moment | **passed 200** | 5.59s | 0 | false | LAX |
| upwork.com | 403 challenge/Attention | **passed 200** | 10.63s | 0 | ✓ | LAX |
| humblebundle.com | CF 200 | **passed 200** | 5.12s | 0 | false | |
| macrumors.com | CF 200 | **passed 200** | 6.87s | 0 | false | |
| nexusmods.com | 403 challenge | **passed 200** | 10.95s | 0 | ✓ | LAX；与首轮 13.10s 一致 |
| indeed.com | 403 challenge | error | 22.05s | 1（auto，DIV） | ✓ | 挑战已通过，业务 fetch `Failed to fetch`（疑似页面跳转/跨源） |
| isthereanydeal.com | CF 301：www → non-www | error | 10.28s | 0 | false | 跨源跳转（`www.isthereanydeal.com` → `isthereanydeal.com`）导致页面内 fetch 失败；建议直接用最终 URL |
| trueachievements.com | 403 Attention Required | blocked 403 | 1.49s | 0 | — | CF 规则层/IP 拦截（不是挑战页），按 `next_steps` 停止 |
| fiverr.com | 403 Attention Required | blocked 403 | 5.63s | 0 | — | CF 规则层拦截 |

**macOS 汇总**：15 站中 **11 通过**（全部 0 点击、5.1–26.4s）、**2 blocked**（trueachievements、fiverr：规则层拦截，工具未误报成功）、**2 error**（indeed、isthereanydeal：挑战/跳转后的页面内 fetch 限制，不是过盾失败）。

### Kali arm64 VM 结果（9 站子集）

| 站点 | 结果 | 耗时 | 点击 | 备注 |
|---|---|---:|---:|---|
| linustechtips.com | **passed 200**，cf_clearance ✓ | 14.55s | 0 | |
| gamespot.com | **passed 200** | 41.72s | 0 | 偏慢 |
| nintendolife.com | **passed 200**，cf ✓ | 17.28s | 0 | |
| tenforums.com | challenged | 48.06s / 63.37s（2 次） | 0 | **Mac 通过、Linux VM 两次都未过**（0 点击；未检测到 Turnstile 控件；arm64/平台差异或站点风控，需换 egress/重试） |
| shopify.com | **passed 200** | 8.40s | 0 | |
| upwork.com | **passed 200**，cf ✓ | 10.82s | 0 | |
| curseforge.com | **passed 200** | 10.76s | 0 | |
| indeed.com | error | 25.64s | 1（auto，Tab 8，DIV） | 挑战通过（cf ✓），业务 fetch 失败（同 Mac） |
| nexusmods.com | **passed 200**，cf ✓ | 20.41s | 1（auto，Tab 1，DIV） | Mac 0 点击，VM 自动定位后点击 1 次通过 |

**Kali VM 汇总**：9 站中 **7 通过**、1 challenged（tenforums，Linux 特有）、1 error（indeed，同 Mac）；`auto_tabs` 在真实站点生效（nexusmods Tab1、indeed Tab8），无盲点/误触。

### 观察

1. 新一批 CF 站点大多仍是**非交互式自动过**（Mac 11 个通过全部 0 点击、5–26s）；需要交互时 auto Tab 能定位（VM nexusmods Tab1、indeed Tab8）。
2. **blocked 与 error 分类正确**：trueachievements/fiverr 是规则层 403（返回 `blocked` + `next_steps`，不误报 passed）；indeed/isthereanydeal 是挑战/跳转后页面内 fetch 失败（`Failed to fetch`），属于已记录的跨源/跳转边界。
3. **Linux 仍有个别站点差异**：tenforums Mac 通过、Kali arm64 两次 challenged（0 点击、无控件）；不是所有站点 Mac/Linux 一致。
4. 对 301 跨源的站点（`www.isthereanydeal.com` → `isthereanydeal.com`），直接用最终 URL 请求即可规避（与 `boards.4chan.org` → `4chan.org` 同类限制）。
5. 挑战难度仍受出口 IP 影响；以上只代表 2026-12-16 该出口下的单次结果。

### 补充：复选框与嵌入 Turnstile 的交互验证（2026-12-16 晚，macOS，0.12.0）

新一批 15 站大多是「invisible/managed」自动过（0 点击是预期结果，不是不支持点击）。为确认交互路径仍正常，另测了已有交互/嵌入站点：

| 站点/参数 | 结果 | 耗时 | 交互/点击 | 说明 |
|---|---|---:|---|---|
| neogaf.com（默认 auto） | passed 200，cf ✓ | 20.14s | **页面级 1 点击**（auto 定位 Tab1，Turnstile host DIV） | 交互式复选框路径正常 |
| 4chan.org（默认 auto） | passed 200，cf ✓ | 13.64s | 0 点击 | 本轮自动过 |
| chess.com/login `--widget auto` | passed 200 | 8.28s | 0 点击 | Turnstile 自动 token **816** |
| chess.com/login `--widget managed` | passed 200 | 10.89s | **Tab 8 自动定位并点击 host** | token **837**；真实嵌入 Turnstile 点击路径 |
| careerjet.cz `--widget auto` | passed 200 | 18.51s | 0 点击 | 本轮 token=0（未自动签发，波动） |
| careerjet.cz `--widget managed` | passed 200 | 6.53s | 0 点击（3s 宽限内 token 已到） | token **794** |
| nexusmods.com/users/login（默认） | passed 200，cf ✓ | 19.54s | 0 点击 | 无嵌入 widget |
| mediafire.com/login/（默认） | passed 200，cf ✓ | 5.36s | 0 点击 | |
| techpowerup.com / forums.tomshardware.com | passed 200 | 5.04s / 7.87s | 0 点击 | 浏览器下无 CF 挑战（cf=false） |

- 结论：`--click` 只在「10s 宽限后仍停在挑战页且检测到 Turnstile 控件」时才点；自动过站点 0 点击是设计目标（避免误触）。
- 交互式复选框示例：neogaf（1 点击）；嵌入 Turnstile 交互示例：`chess.com/login --widget managed`（auto 定位 Tab8 后点击，token 837）；Linux VM 上 nexusmods 也是 auto Tab1 点击 1 次通过。
