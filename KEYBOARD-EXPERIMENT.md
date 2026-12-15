# 键盘过盾实验（experiment/keyboard-click）

日期：2026-12-15  
分支：`experiment/keyboard-click`（基于 `main` / e8da729，未合并）  
目标：把 open-cloudflare 原来的「CDP 坐标点击」换成 FlareSolverr 的「键盘 Tab×N + Space + 按钮点击」方式，并在真实站点上对比效果。

## 改了什么

- `lib/page.mjs`
  - 删除坐标点击实现：`domScan` / `findClickTargets` / `findWidgetTarget` / `clickTarget` / `clickEmbeddedWidget` / `DOM.getBoxModel` 坐标计算。
  - 新增键盘点击（`clickChallenge`）：先在页面顶部注入并聚焦一个隐形 helper button（对应 FlareSolverr 的 `__focus_helper`），再发 `Input.dispatchKeyEvent`：`Tab`×N（100ms 左右抖动）→ 停 1~1.4s → `Space`；随后扫描页面上的 `Verify you are human` 按钮（`input[type=button|submit]`、`button`、`a`）并用可信鼠标在元素 `+ (5,7)` 处点击；最后等 2s。
  - 页面级 `--click` 默认节奏：首点从 30s 提前到 **1.5s**，重试间隔 6s，最多 12 次（更接近 FlareSolverr 的「超时就点」）。
  - 嵌入 widget `--widget managed`：去掉原来的强制 reload；改为键盘循环（每次重新聚焦页面顶部 → Tab×N → Space），轮询 `input[name=cf-turnstile-response]` 的 token；`--tabs` 未指定时自动按 1..8 递增尝试，最多 8 次。
  - 保留：`waitForReady` 的「已有 cf_clearance 就带票 reload 一次」兜底。
- `open-cloudflare.mjs`
  - 新增 `--tabs <n>`（对应 FlareSolverr `tabs_till_verify`，0-30，浏览器启动前校验）；help 更新 `--click` / `--tabs` / `--widget` 描述。
- `navigate` 修复
  - 测试中发现：`Page.navigate` 返回后、新文档提交前，`Runtime.evaluate` 可能还读到旧文档（readyState=complete），会把上一页当新页。现先记录旧 href，等待 href 变为目标或离开旧文档后再返回。
- 测试
  - `selftest.mjs` 新增本地靶场：`/kb-challenge`（页面级复选框，Tab+Space 触发通过并写 cookie）、`/kb-widget`（嵌入 widget，Tab+Space 写入 token）；浏览器自测 23 → **25 项**。
  - `test/cli.test.mjs` 新增 `--tabs` 非法值校验；离线单测 25 → **26 项**。
  - 本地结果：`npm test` 26/26，`npm run test:browser` 25/25。

## 用法

```sh
# 页面级挑战（Just a moment / Verify you are human）
./bin/open-cloudflare fetch --url https://target.example/ --click --pretty

# 嵌入 Turnstile widget 的页面：warm 页要用带 widget 的页面
./bin/open-cloudflare fetch --widget managed --warm-url https://target.example/login \
  --url https://target.example/login --pretty

# 指定 Tab 次数（FlareSolverr tabs_till_verify 等价物）
./bin/open-cloudflare fetch --widget managed --tabs 2 --warm-url https://target.example/login \
  --url https://target.example/login --pretty
```

## 真实站点对比（2026-12-15，同一台机器 / 同一出口 IP，单次运行）

命令：`fetch --url <site> --click --timeout 90 --no-body --evidence <dir> --verbose`  
新方法 = 本分支键盘方式；旧方法 = `main`（e8da729）坐标点击。两个版本各自使用全新的 OCF_HOME/profile。

| 站点 | 键盘方式（分支） | 坐标点击（main） | 结论 |
|---|---|---|---|
| bleepingcomputer.com | passed 200；2 次键盘点击；warm 15.7s；总 19.5s；cf_clearance ✓ | passed 200；0 次点击（自动过）；warm 13.2s；总 16.2s；cf_clearance ✓ | 都过；旧方法略快（无需点击） |
| neogaf.com | passed 200；3 次键盘点击；warm 21.0s；总 23.0s；cf_clearance ✓ | passed 200；1 次坐标点击（30s 后首点）；warm 36.1s；总 37.9s；cf_clearance ✓ | 都过；键盘方式快 ~15s |
| resetera.com | passed 200；1 次键盘点击；warm 10.7s；总 12.9s；cf_clearance ✓ | passed 200；0 次点击（自动过）；warm 14.6s；总 16.5s；cf_clearance ✓ | 都过；键盘方式快 ~3.6s |
| dvwa.wikilives.org/login.php | 挑战通过（cf_clearance ✓，3 次键盘点击，warm 20.8s）；源站 530（隧道 1033，与过盾无关） | 挑战通过（cf_clearance ✓，1 次坐标点击，warm 35.1s）；源站 530 | 挑战层都过；键盘方式快 ~14s |

说明：
- 挑战点击均成功（每站 cf_clearance 都拿到）；键盘方式没有出现点空/点不动。
- 速度差里混入了「首点 30s → 1.5s」的节奏变化，不能全部归因于键盘 vs 坐标；但 neogaf / resetera / dvwa 的改善主要来自更早开始尝试。
- bleepingcomputer 说明自动过盾页并不需要点：旧方法 0 点击也过了；键盘方式点了 2 次、反而慢 3s。后续可考虑「先等自动过，超过 N 秒再开始点」或同时保留两种策略。
- 单次采样，受出口 IP、站点挑战模式、时间影响，只能看方向，不能当通过率统计。
- 真实「登录页嵌入 Turnstile widget」尚未找到合适站点实测；目前只有本地 `/kb-widget` 靶场（token_len=13）验证了键盘流程。

## 结论

- FlareSolverr 的键盘方式在 4 个 Cloudflare 挑战站点上全部通过，和坐标点击持平；在需要交互的站点上因为更快开始重试而更快。
- 坐标点击的硬编码偏移 (30,32) 在本次站点上也没出问题；键盘方式的最大优势是**不依赖 iframe 布局**，且实现更简单。
- 该分支保持实验状态，未合并；`main` 仍是 0.10.0 坐标点击。
