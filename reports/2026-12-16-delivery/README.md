# open-cloudflare 效果交付报告

**版本**：open-cloudflare 0.13.0（演示数据 0.12.0 + 0.13.0 `--video` 录屏） · **日期**：2026-12-16 · **环境**：macOS arm64（headless-shell 148 / Node 22）与 Kali arm64 VM（headless-shell 156 / Node 24） · **出口**：`114.242.25.134`（LAX）

> 只访问公开页面，未登录、未提交凭据、未做写操作；本报告不包含 cookie / token 值。截图来自公开页面（含 DataDome 拦截页与无样式页面，均为预期现象）。

## 一句话结论

**常见 Cloudflare 挑战可以正常通过，交互式复选框与嵌入 Turnstile 都验证了真实点击/取 token 路径；新一批 15 个 CF 站点 macOS 通过 11 个（全部 0 点击），Kali arm64 子集 7/9 通过。** 规则层拦截与跨源限制会被正确区分，不会误报成功。

## 本次交付演示（真实运行）

### macOS（open-cloudflare 0.12.0）

| 场景 | 站点 / 命令（均带 `--click`） | 结果 | 耗时 | 交互 / token | 截图 |
|---|---|---|---:|---|---|
| 交互式复选框 | neogaf.com `--widget auto` | ✅ passed 200，cf_clearance ✓ | 19.80s | **页面级 1 点击**：auto 定位 Tab1 → host DIV（rect 192,304,896,68） | [图](assets/mac-neogaf.png) |
| 嵌入 Turnstile | chess.com/login `--widget managed` | ✅ passed 200，cf_clearance ✓ | 8.63s | **token 816**，0 点击（3s 宽限内自动到） | [图](assets/mac-chess.png) |
| 新站自动过 | linustechtips.com `--widget auto` | ✅ passed 200，cf_clearance ✓ | 12.55s | 0 点击（invisible managed challenge） | [图](assets/mac-linustechtips.png) |
| 自动过 + 媒体屏蔽 | bleepingcomputer.com `--widget auto --disable-media` | ✅ passed 200，cf_clearance ✓ | 25.31s | 1 点击（auto Tab1）；图片/CSS/字体未加载 | [图](assets/mac-bleeping-disable-media.png) |
| 非 CF 阻断（对照） | g2.com `--widget auto` | ⛔ **blocked 403**（DataDome） | 5.47s | 0 点击；返回 `next_steps`，不误报成功 | [图](assets/mac-g2-blocked.png) |

> 说明：chess `--widget managed` 本次 token 在 3s 宽限内自动到达（0 点击，token 816）；同一命令在稍早一轮曾自动定位 Tab8 并点击，token 837（见 `REAL-SITES-BENCH.md` 补充）。交互式点击由 neogaf（1 点击）与 Linux VM 的 nexusmods（1 点击）等验证。

### Kali arm64 VM（同一工具 0.12.0）

| 场景 | 站点 | 结果 | 耗时 | 交互 / token | 截图 |
|---|---|---|---:|---|---|
| 交互式复选框 | neogaf.com | ✅ passed 200，cf_clearance ✓ | 20.94s | **1 点击**（auto Tab1，DIV） | [图](assets/vm-neogaf.png) |
| 新站自动过 | linustechtips.com | ✅ passed 200，cf_clearance ✓ | 9.62s | 0 点击 | [图](assets/vm-linustechtips.png) |
| 嵌入 Turnstile | chess.com/login | ✅ passed 200，cf_clearance ✓ | 14.80s | **token 709**，0 点击 | [图](assets/vm-chess.png) |

## 录屏：从访问 → 复选框 → 自动点击 → 成功页面

> 由 `open-cloudflare 0.13.0` 新增的 `--video` 直接录制（CDP screencast + 本机 ffmpeg 编码，按真实时间轴 19.67s，不慢放）。

- **视频（主交付）**：[neogaf-auto-click.mp4](assets/neogaf-auto-click.mp4)（221 KB，H.264 1280×800，19.67s）
- **GIF 预览**：[neogaf-auto-click.gif](assets/neogaf-auto-click.gif)（199 KB，720px/6fps）
- **分镜图**：[neogaf-video-storyboard.jpg](assets/neogaf-video-storyboard.jpg)

![录屏分镜](assets/neogaf-video-storyboard.jpg)

| 时间 | 画面 / 事件 |
|---|---|
| 0s | 访问 `https://www.neogaf.com/` |
| ≈3s | Cloudflare 安全验证页（Performing security verification） |
| ≈6s | Turnstile 复选框出现（Verify you are human，未勾选） |
| ≈12s | **自动定位 Tab1 → 聚焦 host DIV → Space**；复选框已勾选 |
| ≈13s | Verifying you are human...（加载中） |
| ≈14s | Verification successful. Waiting for www.neogaf.com to respond. |
| ≈15–19s | **成功进入 NeoGAF 页面**（passed 200、cf_clearance ✓、1 次点击、0 误触） |

关键帧：[① 验证页](assets/neogaf-video-step1.jpg) · [② 复选框](assets/neogaf-video-step2.jpg) · [③ 已点击](assets/neogaf-video-step3.jpg) · [④ successful](assets/neogaf-video-step4.jpg) · [⑤ 成功页面](assets/neogaf-video-step5.jpg)

**复现录屏命令**：

```sh
open-cloudflare fetch --url https://www.neogaf.com/ --warm-url https://www.neogaf.com/ \
  --click --widget auto --shot --no-body --video neogaf-auto-click.mp4 --pretty
```

- `--video <file>`：支持 `.mp4` / `.gif` / `.webm`；结束后用本机 `ffmpeg` 编码，JSON 里 `video_file` 给出路径；文件 0600、可能含页面内容；ffmpeg 是可选外部依赖（缺失时只提示录屏失败，不影响 fetch）。

## 截图证据

### 1. neogaf.com（macOS）：交互式复选框，1 次点击后通过

![macOS neogaf solved](assets/mac-neogaf.png)

`clearance.clicks[0]`：`tabs=1, auto_tabs=true, scanned=1, focus.tag=DIV, focus.rect=[192,304,896,68]`。

### 2. chess.com/login（macOS）：嵌入 Turnstile，token 816

![macOS chess login](assets/mac-chess.png)

`turnstile: {present:true, token_len:816, timed_out:false, clicks:[]}`；token 值不在 stdout/日志，需要时用 `--turnstile-out <0600 文件>`。

### 3. linustechtips.com（macOS）：新站自动过，0 点击

![macOS linustechtips](assets/mac-linustechtips.png)

### 4. bleepingcomputer.com + `--disable-media`：图片/CSS/字体被跳过（页面无样式）

![macOS bleeping disable-media](assets/mac-bleeping-disable-media.png)

本轮同时触发 1 次交互点击（auto Tab1）；`--disable-media` 按资源类型拦截图片/CSS/字体/音视频，不影响脚本与页面内 fetch，所以业务 HTML 正常拿到、页面无样式。

### 5. g2.com：非 CF（DataDome）→ blocked 403，截图显示限制页

![macOS g2 blocked](assets/mac-g2-blocked.png)

### 6. Kali arm64 VM：neogaf 1 点击通过、linustechtips 自动过、chess token 709

![VM neogaf](assets/vm-neogaf.png)

![VM linustechtips](assets/vm-linustechtips.png)

![VM chess](assets/vm-chess.png)

## 新一批 15 个 CF 站点实测汇总

| 站点 | CF 形态 | macOS | 耗时 | 点击 | Kali VM | 备注 |
|---|---|---|---:|---:|---|---|
| linustechtips.com | CF challenge | ✅ passed | 12.11s | 0 | ✅ passed 14.55s | |
| gamespot.com | CF challenge | ✅ passed | 7.29s | 0 | ✅ passed 41.72s | VM 偏慢 |
| nintendolife.com | CF challenge | ✅ passed | 11.66s | 0 | ✅ passed 17.28s | |
| pushsquare.com | CF challenge | ✅ passed | 13.07s | 0 | — | |
| curseforge.com | CF challenge | ✅ passed | 8.76s | 0 | ✅ passed 10.76s | |
| tenforums.com | CF challenge | ✅ passed | 26.43s | 0 | ❌ challenged 48/63s（2 次） | Mac/Linux 差异 |
| shopify.com | CF challenge | ✅ passed | 5.59s | 0 | ✅ passed 8.40s | |
| upwork.com | CF challenge | ✅ passed | 10.63s | 0 | ✅ passed 10.82s | |
| humblebundle.com | CF 200 | ✅ passed | 5.12s | 0 | — | |
| macrumors.com | CF 200 | ✅ passed | 6.87s | 0 | — | |
| nexusmods.com | CF challenge | ✅ passed | 10.95s | 0 | ✅ passed 20.41s（1 auto click） | |
| indeed.com | CF challenge | ⚠️ error | 22.05s | 1 | ⚠️ error 25.64s（auto Tab8） | 挑战通过，业务 fetch 失败 |
| isthereanydeal.com | CF 301（www→non-www） | ⚠️ error | 10.28s | 0 | — | 跨源；直接用最终 URL |
| trueachievements.com | CF Attention Required | ⛔ blocked 403 | 1.49s | 0 | — | 规则层拦截 |
| fiverr.com | CF Attention Required | ⛔ blocked 403 | 5.63s | 0 | — | 规则层拦截 |

- **macOS**：15 站中 **11 passed / 2 blocked / 2 error**；通过的 11 站全部 0 点击、5–26s。
- **Kali VM**：9 站子集 **7 passed / 1 challenged / 1 error**；auto Tab 在真实站点生效（nexusmods Tab1、indeed Tab8）。
- 明细与观察见 [REAL-SITES-BENCH.md](../../REAL-SITES-BENCH.md) 第二轮。

## 关键 JSON（脱敏节选）

**neogaf（交互式 1 点击）**：

```json
{
  "tool": "open-cloudflare", "version": "0.12.0",
  "result": "passed", "status": 200,
  "clearance": {
    "warm_state": "solved", "challenge_seen": true, "click_attempts": 1,
    "clicks": [{ "tabs": 1, "auto_tabs": true, "scanned": 1, "focus": [{"tag": "DIV", "rect": [192, 304, 896, 68]}], "space_focus": {"tag": "DIV"} }],
    "cf_clearance": true, "cf_ray": "a6aba63dbb90b45b-HKG"
  },
  "spent": { "elapsed_ms": 19771 }
}
```

**chess.com/login（嵌入 Turnstile token 816）**：

```json
{
  "result": "passed", "status": 200,
  "turnstile": { "present": true, "token_len": 816, "timed_out": false, "clicks": [] },
  "clearance": { "cf_clearance": true, "cf_ray": "a6aba6769c54fa47-LAX" },
  "spent": { "elapsed_ms": 8599 }
}
```

**linustechtips.com（新站 0 点击自动过）**：

```json
{
  "result": "passed", "status": 200,
  "clearance": { "challenge_seen": true, "click_attempts": 0, "cf_clearance": true, "cf_ray": "a6aba6c69ef3cd2f-HKG" },
  "spent": { "elapsed_ms": 12520 }
}
```

**g2.com（非 CF 正确分类）**：

```json
{ "result": "blocked", "status": 403, "next_steps": ["收到 403（不是挑战页）：可能是应用层拒绝或 WAF 拦截", "结合响应体判断；该工具只处理挑战层，不处理规则层绕过"] }
```

## 能力与边界

**能稳定做到**

- 常见 CF 挑战：非交互式 managed（invisible 自动过）、交互式复选框（10s 宽限后 auto Tab 定位 + Space，1 点击）、嵌入 Turnstile（token 自动或 managed 自动定位点击）。
- 0 点击不是功能缺失：自动过站点（invisible managed）本就不需要点；只有 10s 后仍在挑战页且检测到 Turnstile 控件才点，避免误触。
- 真实 HTTP 语义：任意方法/Header/Body、原始请求重放、真实状态码/头/正文；`--disable-media` 省媒体加载；`--video` 可录全过程（mp4/gif/webm，需 ffmpeg）。
- 结果分类：passed / challenged / blocked / throttled / auth_required / origin_error / error + 退出码 + next_steps；规则层 403 返回 blocked，不误报。
- 凭证安全：token 默认只显示 `token_len`，`--turnstile-out`/`--jar`/`--out` 0600；证据目录 0700/文件 0600。

**已知边界**

- 非 CF 防护（DataDome / CloudFront / DDoS-Guard / 雷池）不处理 → `blocked`；WAF 规则层拦截不绕过（trueachievements、fiverr、g2）。
- 跨源跳转/页面内 fetch 限制：indeed（挑战通过后 fetch 失败）、isthereanydeal（www→non-www 301；用最终 URL 规避）、boards.4chan.org→4chan.org。
- Linux 与 macOS 非 100% 一致：tenforums Mac 通过、Kali arm64 两次 challenged（0 点击、无控件）。
- 挑战难度受出口 IP/风控影响；本报告只代表 2026-12-16 该出口下的单次演示结果。
- 未做（按定位暂缓）：代理、常驻 HTTP API/sessions、Docker、会话 TTL/并发池、FlareSolverr 兼容层/SDK。

## 复现命令

```sh
# 环境（0.12.0）
open-cloudflare version   # {"version":"0.12.0"}
open-cloudflare doctor

# 交互式复选框（应看到 clicks auto_tabs / 1 点击）
open-cloudflare fetch --url https://www.neogaf.com/ --click --widget auto --shot --pretty

# 嵌入 Turnstile（token 自动或 auto 定位点击）
open-cloudflare fetch --url https://www.chess.com/login --warm-url https://www.chess.com/login \
  --click --widget managed --shot --pretty

# 新站自动过 + 媒体屏蔽
open-cloudflare fetch --url https://linustechtips.com/ --click --widget auto --pretty
open-cloudflare fetch --url https://www.bleepingcomputer.com/ --click --widget auto --disable-media --shot --pretty

# 非 CF 对照
open-cloudflare fetch --url https://www.g2.com/ --click --widget auto --pretty

# 本地测试（33 单测 + 31 浏览器自测）
npm test && npm run test:browser
```

## 文件与相关文档

- `summary.json`：本次演示的结构化结果（macOS 5 项 + VM 3 项 + 15 新站汇总 + 录屏时间轴 + 结论）。
- `assets/`：8 张真实运行截图（Mac 5 + Kali VM 3）+ 录屏 MP4/GIF/分镜图/5 张关键帧。
- [REAL-SITES-BENCH.md](../../REAL-SITES-BENCH.md)：15 个新站两轮实测与交互/Turnstile 补充验证。
- [LINUX-VM-BENCH.md](../../LINUX-VM-BENCH.md)：Kali arm64 安装、身份对齐、keyring 修复、0.12.0 复测。
- [FLARESOLVERR-VS-OPEN-CLOUDFLARE.md](../../FLARESOLVERR-VS-OPEN-CLOUDFLARE.md)：与 FlareSolverr 的并排对比与差距。
- [SKILL-GUIDE.md](../../SKILL-GUIDE.md)：完整 CLI 说明书（`open-cloudflare skill` 打印）。

---

*交付时间：2026-12-16 · 工具版本：open-cloudflare 0.13.0（演示数据 0.12.0 + `--video` 录屏）· 测试：34 离线单测 + 31 浏览器自测（macOS 与 Kali arm64 VM 均通过）*
