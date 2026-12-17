# 键盘过盾实验（experiment/keyboard-click）

> 历史记录（0.11.0 时期）。0.14.0 起 `--tabs` 已拆分为 `--page-tabs` / `--widget-tabs`，旧子命令改为标志与 `fetch --solve-only`；完整 CLI 见 `open-cloudflare --help`。

日期：2026-12-15（两轮站点实测）  
状态：实验分支已合并进 `main`（v0.11.0）  
目标：把 open-cloudflare 原来的「CDP 坐标点击」换成 FlareSolverr 的「键盘 Tab×N + Space + 按钮点击」方式，并在真实站点上对比效果与副作用。

## 后续修复（2026-12-15，基于 DVWA 登录页实测）

- **`--tabs` 拆分**：`--page-tabs <n>`（页面级，默认 1）与 `--widget-tabs <n>`（嵌入 widget）；旧 `--tabs` 会报错并提示拆分。之前 `--tabs 3` 会让页面级也按 3 次 Tab，导致过不了页面 challenge。
- **`--widget managed` 不再自动 1..8 盲点**：只有显式给了 `--widget-tabs` 才在 3s 宽限后点击；不给则只等 token。实测登录页 `managed` 自动递增 2/3 轮会点到 username 并输入空格；改后 0 误触。
- **新增 `--turnstile-out <file>`**：把 token 写入 0600 JSON（url/token/sitekey/user_agent/captured_at），stdout 与日志只保留 `token_len`，不出现 token 值。
- **点击后清理**：`#__ocf_focus_helper` 在 click 结束后移除；去掉点击后固定 2s 等待（改为 300ms settle + 尽快回到轮询）。
- **测试**：离线单测 26 → **28**，浏览器自测 26 → **28**；真实站点复测：`--widget auto`、`--widget managed`（不给 tabs）、`--page-tabs 1 --widget-tabs 3 --turnstile-out` 三种调用均 ~19s 通过、0 误触、token 794、token 文件 0600 且 stdout 不泄漏。

## 改了什么

- `lib/page.mjs`
  - 删除坐标点击实现：`domScan` / `findClickTargets` / `findWidgetTarget` / `clickTarget` / `clickEmbeddedWidget` / `DOM.getBoxModel` 坐标计算。
  - 新增键盘点击（`clickChallenge`）：先在页面顶部注入并聚焦一个隐形 helper button（对应 FlareSolverr 的 `__focus_helper`），再发 `Input.dispatchKeyEvent`：`Tab`×N（100ms 左右抖动）→ 停 1~1.4s → `Space`；随后扫描页面上的 `Verify you are human` 按钮（`input[type=button|submit]`、`button`、`a`）并用可信鼠标在元素 `+ (5,7)` 处点击；最后等 2s。
  - 页面级 `--click` 默认节奏：首点从 30s 提前到 **1.5s**，重试间隔 6s，最多 12 次（更接近 FlareSolverr 的「超时就点」）。
  - 嵌入 widget `--widget managed`：去掉原来的强制 reload；改为键盘循环（每次重新聚焦页面顶部 → Tab×N → Space），轮询 `input[name=cf-turnstile-response]` 的 token；`--tabs` 未指定时自动按 1..8 递增尝试，最多 8 次。
  - 保留：`waitForReady` 的「已有 cf_clearance 就带票 reload 一次」兜底。
- **点击前先确认 Turnstile 控件出现（修正盲点）**：
  - `waitForReady` 的 `--click` 首点宽限改为 10s；到点后先跑 `findTurnstileWidget`：JS 查 `iframe[src*=/turnstile|challenges.cloudflare.com/]` 与 `Verify you are human` 按钮，再用 CDP `DOM.getDocument({pierce:true})` 查 closed shadow root 里的可见 Turnstile iframe；都没有就不点。
  - 自动过站点（bleepingcomputer、resetera）在 10s 前已自己完成，不会再被白点；交互站点在 10s 后 turnstile iframe 仍在，才点一次。
  - 点击记录新增 `widget`（`js-iframe` / `cdp-iframe` / `verify-button`）和 `focus`（Tab 落点 tag/outer/rect/title）。
- `open-cloudflare.mjs`
  - 新增 `--tabs <n>`（对应 FlareSolverr `tabs_till_verify`，0-30，浏览器启动前校验）；help 更新 `--click` / `--tabs` / `--widget` 描述。
- `navigate` 修复
  - 测试中发现：`Page.navigate` 返回后、新文档提交前，`Runtime.evaluate` 可能还读到旧文档（readyState=complete），会把上一页当新页。现先记录旧 href，等待 href 变为目标或离开旧文档后再返回。
- 测试
  - `selftest.mjs` 新增本地靶场：`/kb-challenge`（页面级复选框 + 本地 Turnstile iframe 标记，Tab+Space 触发通过并写 cookie）、`/kb-widget`（嵌入 widget，Tab+Space 写入 token）、`/kb-nowidget`（无 Turnstile 控件的挑战页，断言 0 次点击）；浏览器自测 23 → **26 项**。
  - `test/cli.test.mjs` 新增 `--tabs` 非法值校验；离线单测 25 → **26 项**。
  - 本地结果：`npm test` 26/26，`npm run test:browser` 25/25。

## 用法

```sh
# 页面级挑战（Just a moment / Verify you are human）
./bin/open-cloudflare fetch --url https://target.example/ --click --pretty

# 嵌入 Turnstile widget 的页面：warm 页要用带 widget 的页面
./bin/open-cloudflare fetch --widget managed --warm-url https://target.example/login \
  --url https://target.example/login --pretty

# 指定页面级 / widget 的 Tab 次数（FlareSolverr tabs_till_verify 等价物）
./bin/open-cloudflare fetch --page-tabs 1 --widget-tabs 2 --widget managed \
  --warm-url https://target.example/login --url https://target.example/login --pretty

# 把 widget token 导出给外部 HTTP 客户端（0600，不在 stdout/日志打印）
./bin/open-cloudflare fetch --widget auto --turnstile-out token.json \
  --warm-url https://target.example/login --url https://target.example/login --pretty
```

## 真实站点对比（2026-12-15，同一台机器 / 同一出口 IP，两轮单次运行）

命令：`fetch --url <site> --click --timeout 90 --no-body --evidence <dir> --verbose`  
新方法 = 本分支键盘方式；旧方法 = `main`（e8da729）坐标点击。每个版本每轮各自使用全新的 OCF_HOME/profile，避免复用 cf_clearance。

| 站点 | 键盘方式（分支） | 坐标点击（main） | 结论 |
|---|---|---|---|
| bleepingcomputer.com | 两轮均 passed 200；2/2 次键盘点击；warm 15.7/15.7s；总 19.5/18.0s；cf_clearance ✓ | 两轮均 passed 200；0/0 次点击（自动过）；warm 13.2/11.4s；总 16.2/13.5s；cf_clearance ✓ | 都过；旧方法稳定快 ~3–4s |
| neogaf.com | 两轮均 passed 200；3/3 次键盘点击；warm 21.0/20.7s；总 23.0/23.4s；cf_clearance ✓ | 两轮均 passed 200；1/1 次坐标点击（30s 后首点）；warm 36.1/35.5s；总 37.9/37.3s；cf_clearance ✓ | 都过；键盘稳定快 ~14s |
| resetera.com | 两轮均 passed 200；1/2 次键盘点击；warm 10.7/16.9s；总 12.9/19.0s；cf_clearance ✓ | 两轮均 passed 200；0/0 次点击（自动过）；warm 14.6/16.0s；总 16.5/19.9s；cf_clearance ✓ | 都过；键盘平均略快（~2s），轮间波动大 |
| dvwa.wikilives.org/login.php | 1 轮：挑战通过（cf_clearance ✓，3 次键盘点击，warm 20.8s，总 22.1s）；源站 530（隧道 1033，与过盾无关） | 1 轮：挑战通过（cf_clearance ✓，1 次坐标点击，warm 35.1s，总 36.5s）；源站 530 | 挑战层都过；键盘快 ~14s |

说明：
- 成功与否：两轮 3 个站点 + dvwa 1 轮，两种方法全部拿到 cf_clearance；没有观察到键盘方式导致失败。
- 速度：neogaf / dvwa 稳定快约 14s；resetera 平均略快但两轮有波动；bleepingcomputer 稳定慢约 3–4s（旧方法 0 点击自动过，新方法点了 2 次）。
- 主要变量是「首点 30s → 1.5s」的节奏变化，不是键盘输入本身；每次键盘点击序列本身还要约 3.5–4s。
- 单出口、单/两轮采样，受站点挑战模式与时间影响，只能看方向。
- 真实「登录页嵌入 Turnstile widget」尚未找到合适站点实测；目前只有本地 `/kb-widget` 靶场验证。

### 修正后（widget gate + 10s 宽限，2026-12-15 复测）

fresh profile，`fetch --url <site> --click --timeout 90 --no-body`：

| 站点 | 结果 | 点击 | 总耗时 | warm |
|---|---|---:|---:|---:|
| bleepingcomputer.com | passed 200，cf_clearance ✓ | **0 次**（自动过，门禁拦住） | 13.96s | 11.25s |
| resetera.com | passed 200，cf_clearance ✓ | **0 次**（自动过，门禁拦住） | 13.00s | 10.99s |
| neogaf.com | passed 200，cf_clearance ✓ | **1 次**（widget=cdp-iframe，Tab 落点 Turnstile host DIV，Space 通过） | 20.45s | 17.11s |
| dvwa.wikilives.org/login.php | 挑战通过，cf_clearance ✓；源站 530 | **1 次**（widget=cdp-iframe，Tab 落点 Turnstile host DIV） | 21.41s | 17.04s |

对比：修正前 bleepingcomputer 2 次点击/18.0–19.5s、resetera 1–2 次/12.9–19.0s、neogaf 2–3 次/23.0–23.4s、dvwa 3 次/22.1s；旧 main 坐标方式 neogaf 37.6s、dvwa 36.5s。修正后自动过站点 0 点击且恢复速度，交互站点只点 1 次且比旧 main 快约 15–16s。

## FlareSolverr 是怎么做的

- 普通挑战循环（`_evil_logic` → `click_verify`）：**也不检查复选框/iframe**。`click_verify` 的日志写着“Try to find the Cloudflare verify checkbox...”，实际只是 ActionChains 等 5s → Tab×N → Space，再尝试找 XPath `//input[@type='button' and @value='Verify you are human']` 点击；没有控件出现检测，超时就按。
- 专门的 Turnstile 路径（`tabs_till_verify` → `_resolve_turnstile_captcha`）：会先查 `input[name='cf-turnstile-response']` 是否存在，存在才循环 `click_verify` 读 token。
- 所以我们这个“if iframe/按钮出现才点 + 10s 宽限”比它的普通循环更严格；它的 Turnstile 路径只查隐藏 token input，不查 iframe/host。

## 副作用与风险

1. **焦点顺序依赖（最大风险）**：页面级 `--click` 默认只按 1 次 Tab；若挑战 iframe 前有可聚焦元素（导航链接、搜索框、表单控件），Tab 会落到别处，Space 可能滚动页面、输入空格或触发按钮；需要手动 `--tabs N`（或自动递增，目前只在 widget managed）。坐标方式不受焦点顺序影响。
2. **Space 误触发**：内嵌 widget 自动 1..8 递增时，Tab×N 可能经过并激活其他按钮/复选框/输入框（例如误提交表单）；已知页面应显式 `--tabs`。
3. **helper DOM 残留**：每次点击都会在 body 顶部插入 `#__ocf_focus_helper` 隐形按钮（下一次点击前移除旧的），坐标方式不改 DOM；可能被页面脚本看到，也可能轻微影响焦点顺序；后续可在点击后清理。
4. **不再完全“无坐标”**：verify 按钮兜底仍是元素 rect + (5,7) 的可信鼠标点击；只是不再依赖 iframe 布局。
5. **嵌入 widget 路径弱化**：为对齐 FlareSolverr，去掉了 main 的强制 reload 和 `/turnstile/` iframe 定向点击；只验证了本地靶场，真实登录页 Turnstile 未测；如果键盘到不了 widget，成功率可能低于 main。
6. **更早/更频繁点击**：短 `--timeout`（如 20–30s）下，旧方式可能 0–1 次点击，新方式会点 4 次以上；仍受 12 次上限约束，但在意风控/Space 误触的场景要留意。
7. **延迟检测**：`clickChallenge` 内部有约 3.5–4s 的固定等待（Tab 抖动、Space 后 300ms、按钮点击后 2s），期间 `waitForReady` 不轮询；页面若在序列中已通过，检测会被推迟（可能是 bleepingcomputer 变慢的一部分原因）。
8. **附带改动**：`navigate` 旧文档竞态修复（正向）；`--tabs` 校验（正向）；clickDelay/interval 变化与 widget reload 移除属于行为变化，评估速度时需与键盘输入本身区分。

## 焦点顺序/误触：实测记录（本地构造页面，2026-12-15）

真实站点两轮 7 次键盘解盾：**未出现**误点、焦点错位、意外跳转或失败——每次点击记录均为 `mode=keyboard, tabs=1, focus_reset=true, space=true, ok=true`，没有触发 verify 按钮兜底，全部拿到 cf_clearance。

为验证“焦点顺序”是否真的会发生，另做了 4 个本地构造页面实测（服务端记录页面实际收到的 keydown/input/click 事件）：

| 场景 | 构造 | 参数 | 实际结果 |
|---|---|---|---|
| A | 链接 `<a id=lnk>` 在复选框前 | `--click`（默认 tabs=1） | **失败**：3 次尝试 Tab 都落在 `lnk`，Space 也打在链接上（日志 target=lnk）；未滚动（scroll=0）、未跳转；结果 `challenged`、exit 1 |
| B | 同 A | `--click --tabs 2` | **通过**：Tab×2 落到 `cb`，Space 勾选，1 次尝试 solved |
| C | 用户名/密码输入框在 widget 复选框前 | `--widget managed` 自动 1..8，`--timeout 14` | 1..3 次尝试依次：Tab→`u` + Space（用户名被输入一个空格）、Tab→`p` + Space（密码被输入一个空格）、Tab→`w` + Space（勾选，token 已写入）；但 14s 预算在点击序列中耗尽，返回 `token_len=0`（实际页面里 token 已设置）→ **真实发生了误输入** |
| D | 用户名/密码/`Continue` 按钮在 widget 复选框前 | `--widget managed` 自动 1..8，`--timeout 30` | 第 3 次 Tab×3 落到 `btn`，Space **实际触发了按钮 click**（服务端收到 btn_click）；第 4 次 Tab×4 才到复选框并勾选；最终 token_len=13、passed（20.6s）→ **真实发生了误点按钮** |

结论：真实站点测试中未出现；但“焦点顺序/误触”不是纯预测——在本地构造页面里已实际复现（失败、误输入空格、误点按钮）。只要页面在挑战控件前有可聚焦元素就可能发生；`--tabs N` 可避免（B 验证），自动递增 1..8 在登录页这类多控件场景有误触风险。

## 真实 CF 页面上的焦点落点（neogaf，fresh profile，2026-12-15）

背景：只看页面 JS 的 `document.querySelectorAll('iframe')` 会得到空数组，因为 Turnstile 在 **closed shadow root** 里；用 CDP `DOM.getDocument({depth:-1,pierce:true})` 才能看到。

- t≈1.8s：CDP 看到 1 个 closed shadow root，内含 Turnstile iframe：`challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/...`，rect `[192,304,300,65]`。
- 注入 helper → Tab 后，`document.activeElement` 是空 `<div></div>`，rect `[192,304,896,68]` —— 与 Turnstile iframe 同一原点（x=192,y=304），即 **Turnstile widget 的容器/host**（closed shadow host），不是随机元素。
- 第 1 次 Space：仍未通过（title 仍 Just a moment...，无 cf_clearance）；第 2 次 Tab 仍落在该 DIV，Space 后 title 清空、`cf_clearance=true` → 通过。
- 早先（widget 还没加载完）点击时，Tab 可能落在页脚 `<a>Cloudflare</a>`（Space 无效果、不滚动不跳转），所以需要 2–3 次重试才落到 Turnstile host；这与之前各站 click 记录（A → DIV）一致。

对照（同一时段、fresh profile）：

| 站点 | 不加 `--click` | 加 `--click`（键盘） |
|---|---|---|
| bleepingcomputer | 自动过（12.8s，0 点击） | 过（2–3 次点击） |
| resetera | 自动过（14.8s，0 点击） | 过 |
| neogaf | 60s 仍未过（challenged） | 过（2 次点击，Tab→Turnstile host DIV + Space） |
| dvwa/login.php | 60s 仍未过（challenged） | 挑战过（3 次点击，Tab→DIV），源站 530 |

修正说明：
- 在真实 CF 挑战页上，键盘方式的 Tab 确实会落到 Turnstile host（closed shadow 容器），Space 能让它通过；不是“点空”。早 1–2 次可能落到页脚 Cloudflare 链接（无害）。
- 本地构造页的“Tab 到链接/输入框/按钮”只在“挑战控件前存在其它可聚焦元素”时发生；真实 CF 挑战页未观察到（Turnstile host 加载后即为 Tab 落点）。真实 login 页嵌入 Turnstile 的场景仍待实测。

## 结论

- 键盘方式在测试站点上**通过率与坐标方式相同**（全部拿到 cf_clearance），没有出现点空/点不动。
- **不是所有站点都更快**：需要交互的 neogaf / dvwa 稳定快约 14s；自动过的 bleepingcomputer 反而慢 3–4s（因为更早点、多点了两次）；resetera 略快但波动。
- 最大收益其实来自「更早开始重试」；键盘输入本身的主要优势是不依赖 iframe 坐标、实现更简单。
- 真实站点未出现副作用；构造页面复现了焦点顺序相关的失败/误输入/误点按钮（条件触发，见上节）。
- 真实 CF 页面（neogaf）验证：Turnstile 在 closed shadow root 内；Tab 落到 Turnstile host DIV（rect 与 iframe 同原点 [192,304]），Space 后通过；构造页的误输入/误点只在其它可聚焦元素排在 widget 前面时出现，CF 挑战页未触发。
- 修正后：自动过站点 0 点击、交互站点 1 次点击（10s 后），neogaf/dvwa 总耗时 20.4s/21.4s，比旧 main 的 37.6s/36.5s 快约 15–16s；bleepingcomputer/resetera 13–14s。
- 若要合并，保留 widget 门禁 + 宽限；widget 路径仍建议保留 reload/iframe 定向或要求 `--tabs`；真实登录页嵌入 Turnstile 仍需实测；点击后清理 helper DOM、点击序列中继续轮询状态。
- 已合并进 `main` 并发布 v0.11.0（`--tabs` 拆分、managed 不盲点、`--turnstile-out` 等后续修复见上）。
