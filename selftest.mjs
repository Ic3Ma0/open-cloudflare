#!/usr/bin/env node
// open-cloudflare 浏览器端到端自测：起本地 HTTP 靶场，逐项跑 CLI 并断言 JSON 与退出码。
// 只访问 127.0.0.1 本地靶场，不访问外网；会启动一次本机 chromium-headless-shell（无窗口）。
// Ctrl-C / SIGTERM 会先 stop 浏览器并清理临时目录再退出。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('./open-cloudflare.mjs', import.meta.url));
const NL = String.fromCharCode(10);
const results = [];

function check(name, cond, detail) {
  const pass = !!cond;
  results.push({ name, pass });
  const suffix = pass ? '' : (detail === undefined ? '' : ' :: ' + String(detail).slice(0, 400));
  console.log((pass ? 'PASS ' : 'FAIL ') + name + suffix);
}

function run(args, env, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI].concat(args), {
      cwd,
      env: Object.assign({}, process.env, env),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => {
      let json = null;
      const text = stdout.trim();
      if (text) { try { json = JSON.parse(text); } catch (e) {} }
      resolve({ code, stdout, stderr, json });
    });
  });
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'open-cloudflare-selftest-'));
const home = path.join(work, 'home');
const cases = path.join(work, 'cases');
fs.mkdirSync(home, { recursive: true });

const port = 39000 + Math.floor(Math.random() * 400);
const cdpPort = 9500 + Math.floor(Math.random() * 300);
const base = 'http://127.0.0.1:' + port;
const env = { OCF_HOME: home };
const common = ['--port', String(cdpPort), '--evidence', cases, '--timeout', '30'];
const bigMarker = 'END_MARKER_9f3a';
const mediaHits = { png: 0, css: 0 };
let kbHits = 0;
const bigInline = '<html><body>' + 'a'.repeat(100000) + bigMarker + '</body></html>';

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (u.pathname === '/') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>home</title></head><body>home</body></html>');
    if (u.pathname === '/plain') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>plain</title></head><body>hello-plain</body></html>');
    if (u.pathname === '/redirect') return send(res, 302, { location: '/plain' }, '');
    if (u.pathname === '/echo') return send(res, 200, { 'content-type': 'application/json' }, JSON.stringify({ method: req.method, headers: req.headers, body: body }));
    if (u.pathname === '/not-found') return send(res, 404, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>404</title></head><body>nope</body></html>');
    if (u.pathname === '/throttle') return send(res, 429, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '5' }, '<html><head><title>429</title></head><body>slow down</body></html>');
    if (u.pathname === '/block') {
      return send(res, 403, { 'content-type': 'text/html; charset=utf-8', 'cf-ray': 'test-ray-123', server: 'cloudflare' },
        '<html><head><title>Attention Required! | Cloudflare</title></head><body>Sorry, you have been blocked. Ray ID: test-ray-123. error code: 1020</body></html>');
    }
    if (u.pathname === '/challenge') {
      return send(res, 403, { 'content-type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge', server: 'cloudflare' },
        '<html><head><title>Just a moment...</title></head><body>Just a moment...</body></html>');
    }
    if (u.pathname === '/kb-challenge') {
      kbHits++;
      if (String(req.headers.cookie || '').indexOf('cf_clearance=localok') >= 0) {
        return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>kb-ok</title></head><body>passed-by-keyboard</body></html>');
      }
      return send(res, 403, { 'content-type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge', 'cf-ray': 'kb-ray-1' },
        `<html><head><title>Just a moment...</title></head><body><input type="checkbox" id="kb" onchange="document.cookie='cf_clearance=localok; path=/';document.title='kb-solved';document.body.innerHTML='<h1>kb-solved</h1>';" />Just a moment...<iframe src="/turnstile-local" title="turnstile" style="width:1px;height:1px;border:0"></iframe></body></html>`);
    }
    if (u.pathname === '/kb-challenge-auto') {
      if (String(req.headers.cookie || '').indexOf('cf_clearance=autotabs') >= 0) {
        return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>kb-auto-ok</title></head><body>passed-by-auto-tabs</body></html>');
      }
      return send(res, 403, { 'content-type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge', 'cf-ray': 'kb-ray-3' },
        `<html><head><title>Just a moment...</title></head><body><a href="#" id="before-link">before</a><div id="ts-host" tabindex="0" style="width:300px;height:65px;display:block" onkeydown="if(event.key===' '){event.preventDefault();document.cookie='cf_clearance=autotabs; path=/';document.title='kb-auto-solved';document.body.innerHTML='<h1>kb-auto-solved</h1>';}"><iframe src="/turnstile-local" tabindex="-1" style="width:300px;height:65px;border:0"></iframe></div></body></html>`);
    }
    if (u.pathname === '/turnstile-local') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><body></body></html>');
    if (u.pathname === '/kb-widget-auto') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' },
        `<html><head><title>login</title></head><body><form><input type="hidden" name="cf-turnstile-response" value="" /><div id="w-host" tabindex="0" style="width:300px;height:65px" onkeydown="if(event.key===' '){event.preventDefault();document.querySelector('input[name=cf-turnstile-response]').value='tok-auto-12345';}"><iframe src="/turnstile-local" tabindex="-1" style="width:300px;height:65px;border:0"></iframe></div></form></body></html>`);
    }
    if (u.pathname === '/media.png') { mediaHits.png++; return send(res, 200, { 'content-type': 'image/png' }, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])); }
    if (u.pathname === '/media.css') { mediaHits.css++; return send(res, 200, { 'content-type': 'text/css' }, 'body{color:red}'); }
    if (u.pathname === '/media-page') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><head><title>media</title><link rel="stylesheet" href="/media.css"></head><body>media-page<img src="/media.png" width="8" height="8"></body></html>');
    if (u.pathname === '/kb-nowidget') {
      return send(res, 403, { 'content-type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge', 'cf-ray': 'kb-ray-2' },
        '<html><head><title>Just a moment...</title></head><body>Just a moment...</body></html>');
    }
    if (u.pathname === '/kb-widget') {
      return send(res, 200, { 'content-type': 'text/html; charset=utf-8' },
        `<html><head><title>login</title></head><body><form><input type="hidden" name="cf-turnstile-response" value="" /><input type="checkbox" id="w" onchange="if(this.checked){document.querySelector('input[name=cf-turnstile-response]').value='tok-local-'+'123';}" /></form></body></html>`);
    }
    if (u.pathname === '/big') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, '<html><body>' + 'x'.repeat(200000) + '</body></html>');
    if (u.pathname === '/big-inline') return send(res, 200, { 'content-type': 'text/html; charset=utf-8' }, bigInline);
    if (u.pathname === '/binary') return send(res, 200, { 'content-type': 'application/octet-stream' }, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]));
    send(res, 404, { 'content-type': 'text/plain' }, 'unknown');
  });
});

async function main() {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  console.log('lab: ' + base + '  cdp port: ' + cdpPort + '  work: ' + work);

  let r = await run(['fetch', '--widget', 'bogus', '--url', base + '/plain'].concat(common), env, work);
  check('widget: 非法 mode 在启动浏览器前拒绝', r.code === 2 && r.json && String(r.json.error || '').indexOf('--widget') >= 0, r.stdout.slice(0, 200));

  // 1. 基本 GET
  r = await run(['fetch', '--url', base + '/plain'].concat(common), env, work);
  check('plain: 200 且 result=passed', r.json && r.json.status === 200 && r.json.result === 'passed', r.stdout.slice(0, 300));
  check('plain: body 内联', r.json && typeof r.json.body === 'string' && r.json.body.indexOf('hello-plain') >= 0);
  check('plain: 证据目录落盘', !!(r.json && r.json.evidence && fs.existsSync(path.join(r.json.evidence, 'meta.json')) && fs.existsSync(path.join(r.json.evidence, 'body.txt'))));
  check('plain: 退出码 0', r.code === 0, r.code);

  // 2. POST + 自定义头 + body
  r = await run(['fetch', '--url', base + '/echo', '--method', 'POST', '--header', 'X-Test: abc', '--header', 'Content-Type: text/plain', '--body', 'hello'].concat(common), env, work);
  let echo = null;
  try { echo = JSON.parse(r.json.body); } catch (e) {}
  check('echo: POST 方法/头/体透传', echo && echo.method === 'POST' && echo.headers['x-test'] === 'abc' && echo.body === 'hello', JSON.stringify(echo).slice(0, 300));

  // 3. cookie 注入
  r = await run(['fetch', '--url', base + '/echo', '--cookie', 'sid=abc123'].concat(common), env, work);
  try { echo = JSON.parse(r.json.body); } catch (e) { echo = null; }
  check('echo: --cookie 生效', echo && String(echo.headers.cookie || '').indexOf('sid=abc123') >= 0, JSON.stringify(echo && echo.headers).slice(0, 300));

  // 4. 原始请求文件
  const rawPath = path.join(work, 'req.txt');
  fs.writeFileSync(rawPath, 'GET /echo HTTP/1.1' + NL + 'Host: 127.0.0.1:' + port + NL + 'X-Raw: 1' + NL + 'Accept: */*' + NL + NL);
  r = await run(['fetch', '--request', rawPath, '--scheme', 'http'].concat(common), env, work);
  try { echo = JSON.parse(r.json.body); } catch (e) { echo = null; }
  check('raw: 解析请求行+Host+自定义头', echo && echo.method === 'GET' && echo.headers['x-raw'] === '1', JSON.stringify(echo).slice(0, 300));

  // 5. 404 也属于拿到响应
  r = await run(['fetch', '--url', base + '/not-found'].concat(common), env, work);
  check('404: result=passed、退出码 0', r.json && r.json.result === 'passed' && r.json.status === 404 && r.code === 0, r.stdout.slice(0, 200));

  // 6. 重定向
  r = await run(['fetch', '--url', base + '/redirect'].concat(common), env, work);
  check('redirect: 跟随并记录 final_url', r.json && r.json.status === 200 && String(r.json.final_url || '').endsWith('/plain') && r.json.redirected === true, r.stdout.slice(0, 300));

  // 7. 429 / 403 拦截 / 挑战
  r = await run(['fetch', '--url', base + '/throttle'].concat(common), env, work);
  check('throttle: result=throttled 且退出码 1', r.json && r.json.result === 'throttled' && r.code === 1, r.stdout.slice(0, 200));
  r = await run(['fetch', '--url', base + '/block'].concat(common), env, work);
  check('block: result=blocked、带 cf-ray、退出码 1', r.json && r.json.result === 'blocked' && r.json.headers['cf-ray'] === 'test-ray-123' && r.code === 1, r.stdout.slice(0, 300));
  r = await run(['fetch', '--url', base + '/challenge', '--timeout', '5'].concat(common), env, work);
  check('challenge: result=challenged 且退出码 1', r.json && r.json.result === 'challenged' && r.code === 1, r.stdout.slice(0, 300));

  // 7.5 --disable-media：按资源类型拦截图片/CSS（默认会加载，作为对照）
  mediaHits.png = 0; mediaHits.css = 0;
  r = await run(['fetch', '--disable-media', '--warm-url', base + '/media-page', '--url', base + '/media-page'].concat(common), env, work);
  const mediaBlockedResult = r.json && r.json.result === 'passed' && typeof r.json.body === 'string' && r.json.body.indexOf('media-page') >= 0 && mediaHits.png === 0 && mediaHits.css === 0;
  mediaHits.png = 0; mediaHits.css = 0;
  const rMediaNormal = await run(['fetch', '--warm-url', base + '/media-page', '--url', base + '/media-page'].concat(common), env, work);
  check('media: --disable-media 不加载图片/CSS（默认加载）', mediaBlockedResult && rMediaNormal.json && rMediaNormal.json.result === 'passed' && mediaHits.png > 0 && mediaHits.css > 0, 'blocked_result=' + (r.json && r.json.result) + ' normal_hits=' + JSON.stringify(mediaHits));

  // 8. FlareSolverr 风格键盘过盾（本地靶场模拟）
  r = await run(['fetch', '--click', '--url', base + '/kb-challenge'].concat(common), env, work);
  check('keyboard: 页面级复选框 Tab+Space 过盾', r.json && r.json.result === 'passed' && typeof r.json.body === 'string' && r.json.body.indexOf('passed-by-keyboard') >= 0 && r.json.clearance && Array.isArray(r.json.clearance.clicks) && r.json.clearance.clicks.length > 0 && r.json.clearance.clicks[0].mode === 'keyboard', r.stdout.slice(0, 400));

  // 8.1 --solve-only：只过盾不发业务请求；export --no-solve --jar 导出凭据
  const kbBefore = kbHits;
  r = await run(['fetch', '--solve-only', '--url', base + '/kb-challenge'].concat(common), env, work);
  check('solve-only: 只过盾、不额外发业务请求', r.code === 0 && r.json && r.json.result === 'solved' && r.json.cf_clearance === true && typeof r.json.user_agent === 'string' && r.json.status === undefined && kbHits === kbBefore + 1, 'hits=' + (kbHits - kbBefore) + ' out=' + r.stdout.slice(0, 300));
  const jarPath = path.join(work, 'jar.json');
  r = await run(['export', '--url', base + '/kb-challenge', '--no-solve', '--warm-url', 'not a url', '--jar', jarPath].concat(common), env, work);
  let jar = null;
  let jarMode = null;
  try { jar = JSON.parse(fs.readFileSync(jarPath, 'utf8')); jarMode = fs.statSync(jarPath).mode & 0o777; } catch (e) {}
  check('export: --no-solve 导出凭据 + --jar 0600', r.code === 0 && r.json && r.json.result === 'exported' && r.json.cf_clearance && r.json.cf_clearance.present === true && typeof r.json.user_agent === 'string' && r.json.jar_file === jarPath && !!jar && jarMode === 0o600 && typeof jar.user_agent === 'string' && jar.cookies && typeof jar.cookies.cf_clearance === 'string' && jar.expires_at === null && typeof jar.minted_at === 'string', 'mode=' + (jarMode === null ? 'null' : jarMode.toString(8)) + ' result=' + (r.json && r.json.result) + ' expires_at=' + (jar && jar.expires_at) + ' out=' + r.stdout.slice(0, 300));
  const tsOut = path.join(work, 'turnstile-out.json');
  r = await run(['fetch', '--widget', 'managed', '--widget-tabs', '1', '--warm-url', base + '/kb-widget', '--url', base + '/kb-widget', '--turnstile-out', tsOut].concat(common), env, work);
  check('keyboard: 嵌入 widget 显式 --widget-tabs 点击拿到 token', r.json && r.json.result === 'passed' && r.json.turnstile && r.json.turnstile.token_len === 13 && Array.isArray(r.json.turnstile.clicks) && r.json.turnstile.clicks.length > 0 && r.json.turnstile.clicks[0].mode === 'keyboard' && r.json.turnstile.clicks[0].tabs === 1, 'turnstile=' + JSON.stringify(r.json && r.json.turnstile) + ' body=' + String(r.json && r.json.body || '').slice(0, 120));
  let tsFile = null;
  try { tsFile = JSON.parse(fs.readFileSync(tsOut, 'utf8')); } catch (e) {}
  let tsMode = null;
  try { tsMode = fs.statSync(tsOut).mode & 0o777; } catch (e) {}
  check('turnstile-out: token 落盘 0600 且 stdout/stderr 不泄漏 token', !!(tsFile && tsFile.token === 'tok-local-123' && tsMode === 0o600 && String(tsFile.url || '').indexOf('/kb-widget') >= 0 && r.stdout.indexOf('tok-local-123') < 0 && r.stderr.indexOf('tok-local-123') < 0 && r.json && r.json.turnstile_file), 'mode=' + (tsMode === null ? 'null' : tsMode.toString(8)) + ' file=' + JSON.stringify(tsFile && { url: tsFile.url, token_len: String(tsFile.token || '').length, ua: !!tsFile.user_agent }) + ' leak=' + (r.stdout.indexOf('tok-local-123') >= 0));
  r = await run(['fetch', '--widget', 'managed', '--warm-url', base + '/kb-widget', '--url', base + '/kb-widget', '--widget-timeout', '4'].concat(common, ['--timeout', '15']), env, work);
  check('managed 未给 --widget-tabs 时不盲点（只等 token）', r.json && r.json.result === 'passed' && r.json.turnstile && r.json.turnstile.present === true && r.json.turnstile.token_len === 0 && r.json.turnstile.waited_ms >= 3000 && r.json.turnstile.waited_ms < 10000 && Array.isArray(r.json.turnstile.clicks) && r.json.turnstile.clicks.length === 0, 'turnstile=' + JSON.stringify(r.json && r.json.turnstile));
  r = await run(['fetch', '--click', '--url', base + '/kb-nowidget'].concat(common, ['--timeout', '12']), env, work);
  check('keyboard: 没有 Turnstile 控件时不点击（自动过站点不误点）', r.json && r.json.result === 'challenged' && r.json.clearance && Array.isArray(r.json.clearance.clicks) && r.json.clearance.clicks.length === 0, 'clicks=' + JSON.stringify(r.json && r.json.clearance && r.json.clearance.clicks) + ' result=' + (r.json && r.json.result));
  r = await run(['fetch', '--click', '--url', base + '/kb-challenge-auto'].concat(common), env, work);
  const autoClicks = r.json && r.json.clearance && r.json.clearance.clicks || [];
  check('keyboard: 默认 auto 跳过前置链接并聚焦 Turnstile host', r.json && r.json.result === 'passed' && typeof r.json.body === 'string' && r.json.body.indexOf('passed-by-auto-tabs') >= 0 && autoClicks.length > 0 && autoClicks[0].auto_tabs === true && autoClicks[0].tabs === 2, 'clicks=' + JSON.stringify(autoClicks.map((c) => ({ tabs: c.tabs, auto_tabs: c.auto_tabs, scanned: c.scanned, tag: c.space_focus && c.space_focus.tag }))) + ' result=' + (r.json && r.json.result));
  r = await run(['fetch', '--widget', 'managed', '--warm-url', base + '/kb-widget-auto', '--url', base + '/kb-widget-auto', '--widget-timeout', '15'].concat(common), env, work);
  const autoWidget = r.json && r.json.turnstile || {};
  const autoWidgetClicks = autoWidget.clicks || [];
  check('keyboard: --widget managed 自动定位 host 点击拿 token', r.json && r.json.result === 'passed' && autoWidget.token_len === 14 && autoWidgetClicks.length > 0 && autoWidgetClicks[0].auto_tabs === true && autoWidgetClicks[0].tabs === 1, 'turnstile=' + JSON.stringify({ token_len: autoWidget.token_len, clicks: autoWidgetClicks.map((c) => ({ tabs: c.tabs, auto_tabs: c.auto_tabs, skipped: c.skipped })) }));

  // 9. 二进制与 --max-body 文本截断
  r = await run(['fetch', '--url', base + '/binary'].concat(common), env, work);
  let bin = null;
  try { bin = Buffer.from(r.json.body || '', 'base64'); } catch (e) {}
  check('binary: body_b64 且字节正确', r.json && r.json.body_b64 === true && bin && bin.length === 12 && bin[0] === 0x89, r.stdout.slice(0, 200));
  r = await run(['fetch', '--url', base + '/big', '--max-body', '4096', '--no-body'].concat(common), env, work);
  check('max-body: 文本响应截断且 body_len 用字节', r.json && r.json.status === 200 && r.json.body_truncated === true && r.json.body_len === 4096, r.stdout.slice(0, 300));

  // 9. 大 JSON 经过管道不被截断（>64KiB）
  r = await run(['fetch', '--url', base + '/big-inline', '--inline-max', '200000'].concat(common), env, work);
  check('stdout: >64KiB JSON 经管道仍完整可解析', r.code === 0 && r.json && typeof r.json.body === 'string' && r.json.body.indexOf(bigMarker) >= 0 && r.stdout.length > 65536, 'bytes=' + r.stdout.length);

  // 10. reset-profile 防护 + 已移除的 scope/引擎参数仍被明确拒绝（均在启动浏览器前拒绝）
  r = await run(['fetch', '--url', base + '/plain', '--profile', path.join(work, 'custom-profile'), '--reset-profile'].concat(common), env, work);
  check('reset-profile: 自定义 profile 需 --force-reset', r.code === 2 && r.json && String(r.json.error || '').indexOf('force-reset') >= 0, r.stdout.slice(0, 300));
  r = await run(['fetch', '--url', base + '/plain', '--no-scope'].concat(common), env, work);
  check('scope: 已移除的 --no-scope 被拒绝', r.code === 2 && r.json && String(r.json.error || '').indexOf('scope') >= 0, r.stdout.slice(0, 300));
  r = await run(['fetch', '--url', base + '/plain', '--scope', 'x.txt'].concat(common), env, work);
  check('scope: 已移除的 --scope 被拒绝', r.code === 2 && r.json && String(r.json.error || '').indexOf('scope') >= 0, r.stdout.slice(0, 300));
  r = await run(['fetch', '--url', base + '/plain', '--browser', 'chrome'].concat(common), env, work);
  check('引擎选项: 已移除的 --browser 被拒绝', r.code === 2 && r.json && String(r.json.error || '').indexOf('移除') >= 0, r.stdout.slice(0, 300));
  r = await run(['fetch', '--url', base + '/plain', '--headless'].concat(common), env, work);
  check('引擎选项: 已移除的 --headless 被拒绝', r.code === 2 && r.json && String(r.json.error || '').indexOf('移除') >= 0, r.stdout.slice(0, 300));

  // 11. --check / --stop
  r = await run(['--check', '--port', String(cdpPort), '--evidence', cases], env, work);
  check('--check: ok 且 shell 在跑', r.json && r.json.ok === true && r.json.running === true && r.json.shell && r.json.shell.found === true, r.stdout.slice(0, 300));
  r = await run(['--stop'], env, work);
  check('--stop: 关闭 shell', r.json && r.json.stopped === true, r.stdout.slice(0, 200));
}

let interrupted = false;
async function shutdown() {
  try { await run(['--stop'], env, work); } catch (e) {}
  try { server.closeAllConnections(); } catch (e) {}
  await new Promise((resolve) => { try { server.close(resolve); } catch (e) { resolve(); } });
  try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) {}
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log(NL + '收到 ' + sig + '，正在关闭浏览器并清理临时目录...');
    await shutdown();
    process.exit(130);
  });
}

main().catch((e) => {
  console.log('FAIL 自测异常: ' + String((e && e.stack) || e));
  results.push({ name: '自测异常', pass: false });
}).then(async () => {
  if (interrupted) return;
  await shutdown();
  const failed = results.filter((x) => !x.pass);
  console.log(NL + '==== ' + results.length + ' 项，失败 ' + failed.length + ' 项 ====');
  if (failed.length) for (const f of failed) console.log('  - ' + f.name);
  process.exit(failed.length ? 1 : 0);
});
