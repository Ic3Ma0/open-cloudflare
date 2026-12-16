# 安装 / 命令不可用

`open-cloudflare` 是仓库里的 Node CLI（零 npm 依赖），skill 本身只做入口；不需要下载额外运行时，但需要 Node.js >= 22 和一个 `chromium-headless-shell`。

## 安装 CLI 与 skill（幂等）

在仓库根目录执行：

```sh
sh scripts/install-agent-skill.sh
```

它会：

- 把 `bin/open-cloudflare` 软链到 `~/.local/bin/open-cloudflare`（该目录已在 PATH 中）；
- 把 `skills/open-cloudflare` 软链到 `~/.agents/skills/open-cloudflare`、`~/.claude/skills/open-cloudflare`、`~/.codex/skills/open-cloudflare`。

之后新开终端即可用 `open-cloudflare`；无需安装也可以直接 `./bin/open-cloudflare ...`。

## 确认

```sh
open-cloudflare version
open-cloudflare doctor
open-cloudflare skill | tail -1
```

`doctor` 应显示 `shell.found=true` 与版本；`skill` 末行应是 `[open-cloudflare:skill] end of guide v0.13.0`。

## Linux（Kali / Debian / Ubuntu，实测 Kali arm64）

```sh
sudo apt-get update
sudo apt-get install -y nodejs chromium-headless-shell
node --version                         # 实测 v24.22.2
chromium-headless-shell --version      # 实测 Chromium 156.0.8078.129
```

- Kali/Debian 的 `chromium-headless-shell` 包直接提供 `/usr/bin/chromium-headless-shell`，`doctor` 会自动发现，不需要 Playwright 缓存。
- Linux 启动参数自动带 `--password-store=basic`（避免无桌面/未解锁 keyring 的 VM 卡在 D-Bus `org.freedesktop.secrets`）；root 运行自动加 `--no-sandbox`。
- `doctor.identity` 显示当前 UA / `navigator.platform` / UA-CH `platformVersion` / architecture（真实 Chromium 156 在 Kali arm64 上：`Linux x86_64`、platformVersion 为空、arch `arm`）。
- 录屏功能 `--video <file>` 需要本机 `ffmpeg`（可选）：macOS `brew install ffmpeg`；Kali/Debian `sudo apt-get install -y ffmpeg`；未安装时 fetch 仍正常，只是 notes 提示录屏失败。
- 实测与 Linux 调参见仓库 `LINUX-VM-BENCH.md`。

## 找不到 chromium-headless-shell

发现顺序：`--shell <path>` → `OCF_SHELL` → Playwright 缓存（`chromium_headless_shell-*`）→ PATH。

- Playwright 缓存里已有就直接可用（macOS `~/Library/Caches/ms-playwright/`；Linux arm64 也已支持 `chrome-headless-shell-linux-arm64/chrome-headless-shell`）。
- 否则安装 Playwright 的 chromium-headless-shell，或手动下载后 `--shell` / `OCF_SHELL` 指向可执行文件。
- 不需要完整 Chrome、不需要 Xvfb、不需要 Docker。

## 验证与开发

```sh
npm test                 # 离线单测（32 个）
npm run test:browser     # 浏览器端到端自测（本地靶场，无窗口）
node --check open-cloudflare.mjs
```

最小化 Linux 安装（只有 `nodejs`、没有 `npm`）时可直接：`node --test test/*.test.mjs`（实测 Kali Node 24 通过）。

## 其它

- 状态/`profile` 默认在系统临时目录的 `open-cloudflare` 下；用 `OCF_HOME=<dir>` 可隔离多实例。
- `stop` 读当前 `OCF_HOME` 的状态文件关闭本工具启动的浏览器；自定义 `OCF_HOME` 时停进程也要带同一个值。
