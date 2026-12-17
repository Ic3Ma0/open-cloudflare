# Linux 虚拟机实测（Kali arm64 in VMware Fusion，2026-12-15）

> 历史记录（测量环境为 0.11.x–0.12.0）。0.14.0 起旧子命令已收敛：文中的 `doctor` 改为 `open-cloudflare --check`，`solve` 改为 `fetch --solve-only` 或 `export --jar <file>`，`--shot`/`--video` 已移除；完整 CLI 见 `open-cloudflare --help`。

目的：验证 open-cloudflare 在 Linux 环境下能否正常安装 chromium-headless-shell 并绕过 Cloudflare 站点。

## 环境

- VM：VMware Fusion / `Kali.vmwarevm`（`guestOS=arm-other6xlinux-64`，aarch64，4 vCPU，4 GB RAM，Kali GNU/Linux Rolling 2026.3）。
- 安装：

```bash
# Kali apt 提供现成的 headless shell 包
sudo apt-get install -y nodejs chromium-headless-shell
node --version                              # v24.22.2
which chromium-headless-shell               # /usr/bin/chromium-headless-shell
chromium-headless-shell --version           # Chromium 156.0.8078.129
```

- 代码：把仓库 `open-cloudflare`（0.11.2，不含 `.git`）拷到 `/home/user/open-cloudflare`。
- `./bin/open-cloudflare doctor`：`ok=true`、`platform=linux`、shell 自动发现 `/usr/bin/chromium-headless-shell`（156.0.8078.129）。
- 本地自测：`node selftest.mjs` → **28 项全过**（含键盘过盾、嵌入 widget 点击、turnstile-out 0600、managed 不盲点、stop 清理）。

## 真实 CF 站点（VM 出口 114.242.25.134，loc=CN，colo=LAX）

单次运行，fresh profile：`fetch --url <site> --warm-url <site> --click --widget auto --timeout 60 --widget-timeout 15 --no-body --evidence <dir> --port 9780`。

| 站点 | 类型 | 结果 | 耗时 | 点击 | 备注 |
|---|---|---|---:|---:|---|
| bleepingcomputer.com | 非交互/交互 | passed 200，cf_clearance ✓ | 22.45s | 1（tabs=1，DIV host） | Linux 下需要 1 次点击（Mac 0 次） |
| resetera.com | 交互 | passed 200，cf_clearance ✓ | 21.75s | 1（tabs=1，DIV host） | |
| neogaf.com | 交互复选框 | passed 200，cf_clearance ✓ | 20.40s | 1（tabs=1，DIV host） | 无 shell 残留；峰值 9 进程 / RSS 合计 ~912 MiB |
| 4chan.org | 交互复选框 | passed 200，cf_clearance ✓ | 20.12s | 1（tabs=1，DIV host） | |
| mediafire.com/login/ | CF 自动过 | passed 200，cf_clearance ✓ | 42.5s | 0 | 偏慢但仍通过 |
| glassdoor.com | 交互复选框（焦点顺序特殊） | 默认 `--page-tabs 1`：challenged（60s，8 次点击全落在 `a#challenge-link`）；`--page-tabs 2`：**passed 200，cf_clearance ✓** | 23.3s（tabs=2） | 1（tabs=2，DIV host） | 失败是焦点顺序问题，不是 Linux 不能用 |
| careerjet.cz | 嵌入 Turnstile | 页面 200；`--widget auto` token=0（15s 超时）；`--widget managed --widget-tabs 1`：**token_len=709**，passed | 13.1s（managed） | 2 次 widget 点击（均落 DIV host） | Linux 下 Turnstile 不自动出 token，需显式点击 |
| chess.com/login | 嵌入 Turnstile 登录页 | 页面 200；`--widget auto` token=0（15s 超时）；`--widget managed --widget-tabs 25`：**token_len=730**，passed | 27.0s（managed） | 3 次 widget 点击：第 1 次落 `login-button-apple` 链接（误触），后 2 次落 DIV host | 需先找到 Tab 序号 25；存在 1 次误触 |

## 结论

- **Linux 虚拟机可正常使用**：Node 24 + `chromium-headless-shell` 156 安装即用，`doctor` 通过，28 项自测全过；真实 CF 页面 6/6 通过（glassdoor 调 `--page-tabs 2` 后）。
- **与 macOS 的差异**：
  1. 嵌入 Turnstile 在 Linux VM 上不自动签发 token（Mac 上 careerjet/chess 自动出 794/816）；需要 `--widget managed --widget-tabs N` 显式点击（careerjet N=1、chess N=25）。可能与 Linux/arm64 指纹或 CN 出口风险有关。
  2. 部分站点 Tab 顺序不同：glassdoor 需 `--page-tabs 2`；chess 需 `--widget-tabs 25`，且首次尝试曾点到 Apple 登录链接（建议看 `clicks[].focus` 确认落点）。
  3. 耗时略长：交互站点 20–23s（Mac 18–20s）；自动过站点 22–42s（Mac 9–17s）；仍在 60s 超时内。
  4. 内存（neogaf 单次）：Linux VM 9 个 shell 进程、RSS 合计峰值 ~912 MiB（VM 总内存 4 GB）；停浏览器后进程归零。
- **建议**：目标环境是 Linux VM 时，默认先跑 `--click --widget auto`；0.11.4 起嵌入 Turnstile 在 Linux 上也能自动出 token；若个别站点不自动，再用 `--widget managed --widget-tabs N`（按焦点探测确定 N）；遇到挑战页有前置可聚焦元素时调 `--page-tabs`（如 glassdoor 用 `--page-tabs 2`）。

## 第二轮：Linux 优化与复测（0.11.3 → 0.11.4）

### 发现并修复的问题

1. **无 keyring 的 Linux VM 导航卡死**：VM 重启后所有 `fetch` 报 `CDP 超时: Page.navigate`；`chromium-headless-shell --dump-dom` 直接访问外部站点正常，但 CDP 持久导航卡住。抓 Chrome 日志看到导航时停在 D-Bus `org.freedesktop.secrets`（Secret Service）。修复：Linux 启动参数加 `--password-store=basic`；修复后 `example.com` 正常 `passed`，`selftest` 28/28。
2. **Linux 身份与真实 Chromium 对齐**（在 VM 里直接探测 Chromium 156）：
   - 真实 UA：`Mozilla/5.0 (X11; Linux x86_64) ...`；`navigator.platform`：`Linux x86_64`（即使 arm64 也是这个值）；UA-CH：`platformVersion=""`、`architecture="arm"`、`bitness="64"`、`formFactors=["Desktop"]`。
   - 旧代码把 `navigator.platform` 固定为 `MacIntel`、把 Linux `platformVersion` 设成内核 `7.1.5+kali-arm64`，与真实 Chrome 不一致；已改为按平台生成/ Linux 留空，并补 `formFactors`。
   - `doctor` 新增 `identity` 字段（UA、navigator_platform、platform_version、architecture、bitness），方便与 Mac 对照。
3. **Linux 发现/安装**：`findShell` 增加 Playwright `linux-arm64` 路径；文档补 `sudo apt-get install -y nodejs chromium-headless-shell`（Kali/Debian 实测 Node v24.22.2 + 156.0.8078.129）。
4. **测试**：新增 `test/identity.test.mjs`（Linux arm64 身份、macOS/Windows 映射、Linux 启动参数 `--password-store=basic` / root `--no-sandbox`）；单测 33/33（0.11.4）；Mac 与 Kali VM 的 `selftest` 均 28/28。

### 回归与复测（0.11.3 → 0.11.4，2026-12-16）

- 第二轮复测时真实 CF 站点全部 `challenged`；当时出口也从 `114.242.25.134` 变为 `183.241.215.22`，一度归因于 IP/风控。
- 2026-12-16 出口回到 `114.242.25.134`（LAX）后再测：open-cloudflare 0.11.3 仍失败（bleepingcomputer 61.8s challenged），而 **0.11.2 通过（12.9s，0 点击）**、同一出口的 FlareSolverr 也通过；二分定位到 0.11.3 把 Turnstile iframe 的 `Accept-Language` 覆盖改成了 `en-US,en`（旧值 `en-US`）。
- **修复（0.11.4）**：iframe 覆盖改回 `en-US`（抽成 `iframeUaOverride` 并加回归单测）；其余身份改动与 Linux `--password-store=basic` 保留。单测 33/33。
- **0.11.4 Linux VM 复测**（同一出口 114.242.25.134，fresh profile）：

| 站点 | 结果 | 耗时 | 点击 | 备注 |
|---|---|---:|---:|---|
| bleepingcomputer.com | passed 200，cf_clearance ✓ | 16.55s | 0 | |
| neogaf.com | passed 200，cf_clearance ✓ | 20.75s | 1（Turnstile host DIV） | |
| chess.com/login | passed 200，token 709 | 11.08s | 0 | 嵌入 Turnstile **自动出 token** |
| careerjet.cz | passed 200，token 709 | 7.96s | 0 | 嵌入 Turnstile **自动出 token** |
| glassdoor.com（`--page-tabs 2`） | passed 200，cf_clearance ✓ | 16.22s | 0 | 默认 Tab 顺序仍需 2 |

- 对比同刻 Mac（0.11.4）：bleepingcomputer 13.03s/0 点击、neogaf 20.18s/1 点击、chess 6.79s/token 816、careerjet 6.04s/token 794、glassdoor 13.67s/0 点击。Linux VM 慢约 2–5s，token 长度不同（709 vs 816/794，未做登录 POST 验证）。
- **结论**：0.11.4 在 Linux VM 上 **5/5 通过**；嵌入 Turnstile 不再需要 `--widget managed` 手填 Tab（身份对齐后自动出 token），`managed --widget-tabs N` 保留为个别站点的回退手段。

## 第三轮：体验/性能优化（0.12.0，2026-12-16）

- 新增：`--page-tabs` 默认 `auto`（页面级自动定位 Turnstile host，只聚焦不盲点）；`--widget managed` 默认自动定位 host；`--disable-media`（按资源类型跳过图片/CSS/字体/音视频）。
- 测试：Kali VM `node --test` 33/33、`selftest` 31/31；Mac 同。
- Kali VM 0.12.0 真实站点（同一出口 114.242.25.134 / LAX）：

| 站点/参数 | 结果 | 耗时 | 点击/备注 |
|---|---|---:|---|
| glassdoor.com（默认 auto，不再传 `--page-tabs 2`） | passed 200，cf_clearance ✓ | 16.33s | 0 点击（自动过） |
| neogaf.com（默认 auto） | passed 200，cf_clearance ✓ | 21.26s | 1 点击（auto 定位 Tab1，落 host DIV） |
| bleepingcomputer.com `--disable-media` | passed 200，cf_clearance ✓ | 16.60s | 0 点击 |
| chess.com/login（默认） | passed 200，token 709 | 10.68s | 0 点击，自动出 token |
| careerjet.cz `--disable-media` | passed 200，token 688 | 10.16s | 0 点击，自动出 token |

- Mac 0.12.0 对照：neogaf auto tabs=1 19.82s；glassdoor 默认 12.17s/0 点击；bleepingcomputer 13.97→12.76s（`--disable-media`）；chess 7.18→6.51s；careerjet 5.26→5.08s。
- 说明：`--disable-media` 在这些 CF 挑战页上的加速有限（主要耗时是等挑战）；主要收益是少发图片/CSS/字体/媒体请求、省带宽与内存；selftest 的 `/media-page` 已验证带 flag 时图片/CSS 命中数为 0、默认时 >0。
- 自动 Tab 的本地 selftest 验证：`/kb-challenge-auto` 前置一个链接 + 可聚焦 Turnstile host，auto 在 Tab2 聚焦 host 后按 Space 通过（`auto_tabs=true`）；`/kb-widget-auto` 验证 managed 自动定位 host 点击拿 token；`/kb-widget` 无控件时仍 0 点击不盲点。
