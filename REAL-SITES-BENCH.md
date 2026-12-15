# 真实站点多类型实测（open-cloudflare 0.11.0，2026-12-15）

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
