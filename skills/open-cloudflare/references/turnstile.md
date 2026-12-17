# Turnstile 打法与实测

## 先判断类型

| 现象 | 做法 |
|---|---|
| 页面自己过（非交互式 managed） | `fetch --url <url> --pretty`；不要额外点 |
| `Verify you are human` 页面级复选框 | `fetch --url <url> --click`；10s 宽限后 Tab×N+Space，最多 12 次 |
| 登录页/表单里嵌 `.cf-turnstile` | `--warm-url <带 widget 的页面> --url <同一页> --widget auto`（默认） |
| 嵌入 widget 不自动出 token，且你知道 Tab 次序 | 加 `--widget managed --widget-tabs <N>`（3s 宽限后点击，最多 6 次） |
| 需要 token 给外部 curl/curl_cffi | 加 `--turnstile-out token.json`（0600）；配 cookies + UA 一起用 |

## 参数

- `--click`：页面级挑战键盘点击开关；先检测 Turnstile iframe（含 closed shadow root）/ `Verify you are human` 按钮，再聚焦顶部 → `Tab × --page-tabs`（默认 `auto`，聚焦到 Turnstile host 即停）→ `Space` → 尝试点按钮。
- `--page-tabs <n>`：页面级 Tab 次数（0–30，默认 `auto`）；页面在挑战控件前还有别的可聚焦元素时可用显式次数。
- `--widget auto`（默认）：只等 `cf-turnstile-response` token，不点击；`--widget off` / `--no-widget` 不等待。
- `--widget managed`：未指定 `--widget-tabs` 时按焦点矩形自动定位 Turnstile host（不盲点）；显式 `--widget-tabs <n>` 时按次数点击。
- `--widget-tabs <n>`：嵌入 widget 的 Tab 次数（0–30）；旧单一 tabs 参数已拆分为 `--page-tabs` / `--widget-tabs`，传旧参数会报错。
- `--warm-url <url>`：预热/过挑战页面；嵌入 widget 场景必须指向带 widget 的页面（默认是站点根路径）。
- `--turnstile-out <file>`：token 写 0600 JSON（url/token/sitekey/user_agent/captured_at）；stdout/日志仍只输出 `token_len`。

## 实测参考（2026-12-15，0.11.0）

- 非交互式（0 点击）：bleepingcomputer 15.7s、resetera 17.1s、glassdoor 15.7s、nexusmods 13.1s、mediafire 登录页 8.6s。
- 交互式复选框（各 1 点击，Tab 落 Turnstile host DIV）：neogaf 19.4s、4chan.org 18.0s、dvwa 登录页约 18.5s。
- 嵌入 Turnstile（0 点击自动 token）：chess.com/login 10.3s（token 816）、careerjet.cz 9.8s（token 794）、dvwa 登录页约 19s（token 794）。
- `--widget managed` 不填 `--widget-tabs` 时不再盲点；旧自动 1..8 曾在真实登录页点到 username 并输入空格。

## 已知限制

- 嵌入 widget 在真实登录页如果 Tab 顺序复杂，优先 `--widget auto`；需要显式点击时用 `--widget-tabs N`，并看 `turnstile.clicks[].focus` 是否落到 Turnstile host。
- 跨源跳转：`boards.4chan.org` 跳转到 `https://4chan.org/`，页面内 fetch 原 URL 被跨源策略拦（`Failed to fetch`）；改用最终 URL。
- 非 CF 防护（DataDome / CloudFront 等）不处理；g2.com 实测 `blocked`。
- 源站 5xx/隧道挂掉会返回 `origin_error`，挑战层其实已通过（看 `cf_clearance`）。
- 不导出 token 值（除 `--turnstile-out`）；需要外部 HTTP 客户端 POST 时用 `--turnstile-out` + `export` 的 cookies/UA，保证 UA/IP 一致。
