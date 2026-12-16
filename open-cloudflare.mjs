#!/usr/bin/env node
// open-cloudflare — 给 agent 用的 Cloudflare 浏览器通道。
// 核心：用 chromium-headless-shell 解盾后，在页面上下文里发请求；
// 也可 export cf_clearance + UA 交给 curl / curl_cffi。
import fs from 'node:fs';
import path from 'node:path';
import {
  ensureBrowser, stopBrowser, findShell, shellVersion, stateHome, defaultProfile, pingBrowser,
} from './lib/browser.mjs';
import {
  openPage, closePage, navigate, waitForReady, getCookies, setCookies, screenshot, performFetch, evalJson,
} from './lib/page.mjs';
import {
  parseRawRequest, buildUrl, normalizeUrl, originOf, hostOf, parseHeaderLine,
  parseCookieHeader, isBinary, cookiePairsFromHeader,
} from './lib/request.mjs';
import { classify } from './lib/classify.mjs';
import { buildShellIdentity } from './lib/stealth.mjs';
import { startRecorder, stopRecorder } from './lib/record.mjs';
import { newCaseDir, writeJson, writeBodyFile, writeFile0600 } from './lib/evidence.mjs';
import { summarizeRequest, summarizeResponse, summarizeMeta } from './lib/redact.mjs';

const VERSION = '0.13.0';

function evidenceWarningCode(e) {
  try {
    if (e && typeof e.code === 'string' && /^[A-Za-z0-9_]+$/.test(e.code)) return e.code;
  } catch (x) {}
  return 'unknown';
}

function widgetModeOf(opts) {
  const v = opts && opts.widget;
  if (v === true) throw usageError('--widget 需要一个值：auto / managed / off');
  let mode = v === undefined ? 'auto' : String(v);
  if (mode !== 'auto' && mode !== 'managed' && mode !== 'off') {
    throw usageError('未知 --widget: ' + mode + '（可用: auto / managed / off）');
  }
  // 兼容旧参数：--no-widget 等价于 --widget off。
  if (opts && (opts['no-widget'] || opts.noWidget)) mode = 'off';
  return mode;
}

function validateWidgetOpts(opts) {
  widgetModeOf(opts);
  waitOpts(opts);
  return true;
}

function tabsOptOf(opts, name, dflt) {
  if (!opts || opts[name] === undefined) return dflt;
  const v = opts[name];
  if (v === 'auto') return 'auto';
  if (v === true) throw usageError('--' + name + ' 需要一个整数或 auto（Tab 次数）');
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 30) throw usageError('--' + name + ' 需要 0-30 的整数或 auto');
  return Math.round(n);
}

function waitOpts(opts) {
  const t = Number(opts && opts.widgetTimeout);
  const mode = widgetModeOf(opts);
  if (opts && opts.tabs !== undefined) throw usageError('--tabs 已拆分为 --page-tabs（页面级挑战）和 --widget-tabs（嵌入 widget），请分别指定');
  // 默认 auto：页面级 / 嵌入 widget 都自动定位 Turnstile 控件再按 Space（不再依赖手填 Tab 次数）；
  // 显式给数字时保持固定次数。
  const pageTabs = tabsOptOf(opts, 'page-tabs', 'auto');
  const widgetTabs = tabsOptOf(opts, 'widget-tabs', undefined);
  return {
    click: !!(opts && opts.click),
    widget: mode !== 'off',
    widgetMode: mode,
    widgetTimeoutMs: Number.isFinite(t) && t > 0 ? Math.round(t * 1000) : undefined,
    pageTabs,
    widgetTabs,
  };
}

function videoOutPath(opts) {
  if (!opts || opts.video === undefined) return null;
  if (opts.video === true || opts.video === '') throw usageError('--video 需要一个输出文件路径（如 out.mp4 / out.gif / out.webm）');
  return path.resolve(String(opts.video));
}

function turnstileOutPath(opts) {
  if (!opts || opts['turnstile-out'] === undefined) return null;
  if (opts['turnstile-out'] === true || opts['turnstile-out'] === '') throw usageError('--turnstile-out 需要一个文件路径');
  return path.resolve(String(opts['turnstile-out']));
}

// 只把 token 写到显式指定的 0600 文件；stdout/日志只保留 token_len。
function writeTurnstileFile(file, page, url, notes) {
  const token = page && page.turnstileToken;
  if (!token) {
    if (notes) notes.push('未拿到 Turnstile token，未写 --turnstile-out');
    return null;
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = {
      url: url || null,
      token,
      sitekey: (page && page.turnstileSitekey) || '',
      user_agent: (page && (page.turnstileUa || (page.identity && page.identity.ua))) || null,
      captured_at: new Date().toISOString(),
    };
    writeFile0600(file, JSON.stringify(payload, null, 2));
    if (notes) notes.push('Turnstile token 已写入 ' + file + '（0600；等同凭据，勿提交/打印）');
    return file;
  } catch (e) {
    if (notes) notes.push('写 --turnstile-out 失败: ' + String((e && e.message) || e));
    return null;
  }
}
const NL = String.fromCharCode(10);
const BOOL = new Set(['pretty', 'fresh', 'shot', 'no-body', 'verbose', 'help', 'version', 'json', 'reset-profile', 'force-reset', 'click', 'no-solve', 'no-widget', 'disable-media']);

function parseArgs(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { pos.push.apply(pos, argv.slice(i + 1)); break; }
    if (a === '-h') { opts.help = true; continue; }
    if (a.charAt(0) === '-' && a.charAt(1) === '-') {
      const body = a.slice(2);
      const eq = body.indexOf('=');
      let key;
      let val;
      if (eq > 0) {
        key = body.slice(0, eq);
        val = body.slice(eq + 1);
      } else {
        key = body;
        if (BOOL.has(key)) { opts[key] = true; continue; }
        const next = argv[i + 1];
        if (next === undefined || (next.charAt(0) === '-' && next.charAt(1) === '-' && next.length > 2)) {
          opts[key] = true;
          continue;
        }
        val = next;
        i++;
      }
      if (key === 'header') {
        if (!Array.isArray(opts[key])) opts[key] = [];
        opts[key].push(val);
      } else if (BOOL.has(key)) {
        // --flag=false 必须是 false，不能因为是非空字符串就被当成真。
        if (val === 'true') opts[key] = true;
        else if (val === 'false') opts[key] = false;
        else throw usageError('--' + key + ' 只接受 true/false，收到: ' + String(val));
      } else {
        opts[key] = val;
      }
      continue;
    }
    pos.push(a);
  }
  return { pos, opts };
}

function log(opts, msg) {
  if (opts && opts.verbose) process.stderr.write('[open-cloudflare] ' + msg + NL);
}

// 同步写 stdout：process.exit() 不会等待异步 stdout 排空，输出走管道（agent 的
// execFile/spawn 场景）且超过管道缓冲时会静默截断，JSON 契约就断了。
function writeAll(fd, text) {
  const buf = Buffer.from(String(text), 'utf8');
  let off = 0;
  while (off < buf.length) {
    let n;
    try {
      n = fs.writeSync(fd, buf, off, buf.length - off);
    } catch (e) {
      if (e && e.code === 'EAGAIN') continue;
      if (e && e.code === 'EPIPE') return;
      throw e;
    }
    if (!n) break;
    off += n;
  }
}

function emit(obj, opts) {
  const text = (opts && opts.pretty) ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
  writeAll(1, text + NL);
}

function usageError(msg) {
  const e = new Error(msg);
  e.exitCode = 2;
  return e;
}

function headerObject(headers) {
  const out = {};
  for (const h of headers || []) {
    const n = String(h.name || '').toLowerCase();
    if (!n) continue;
    if (out[n] !== undefined) out[n] = out[n] + ', ' + h.value;
    else out[n] = h.value;
  }
  return out;
}

function cookieMatchesHost(domain, hostname) {
  const d = String(domain || '').replace(/^\./, '').toLowerCase();
  const h = String(hostname || '').toLowerCase();
  if (!d) return false;
  return h === d || h.endsWith('.' + d);
}

// cf_clearance 是 CHIPS 分区 cookie：无关页面上下文里 Network.getCookies({urls})
// 取不到它。所以以 getAllCookies 按域匹配为准，再用 getCookies 的结果覆盖（后者
// 更贴近浏览器此刻的选择）。
async function collectCookies(page, url) {
  const host = hostOf(url);
  let pathname = '/';
  try { pathname = new URL(url).pathname || '/'; } catch (e) {}
  const map = new Map();
  const key = (c) => c.name + '|' + c.domain + '|' + c.path;
  try {
    const r = await page.cdp.send('Network.getAllCookies', {}, 15000);
    for (const c of (r && r.cookies) || []) {
      if (!cookieMatchesHost(c.domain, host)) continue;
      if (c.path && c.path !== '/' && !pathname.startsWith(c.path)) continue;
      map.set(key(c), c);
    }
  } catch (e) {}
  try {
    const r = await page.cdp.send('Network.getCookies', { urls: [url] }, 15000);
    for (const c of (r && r.cookies) || []) map.set(key(c), c);
  } catch (e) {}
  const now = Date.now() / 1000;
  const list = [...map.values()].filter((c) => !(c.expires > 0 && c.expires < now));
  list.sort((a, b) => (a.name === 'cf_clearance' ? -1 : b.name === 'cf_clearance' ? 1 : 0));
  return list;
}

function expiresIso(c) {
  if (!c || !c.expires || c.expires <= 0) return null;
  return new Date(c.expires * 1000).toISOString();
}

function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function classifyResponse(resp, req) {
  let bodyText = '';
  if (resp && !resp.error) {
    if (resp.b64) {
      bodyText = Buffer.from(resp.body || '', 'base64').subarray(0, 8192).toString('utf8');
    } else {
      bodyText = String(resp.body || '');
    }
  }
  return classify({
    status: resp ? resp.status : 0,
    headers: resp ? resp.headers : {},
    bodyText,
    error: resp ? resp.error : null,
    finalUrl: resp && resp.url ? resp.url : '',
    requestUrl: req ? req.url : '',
  });
}

// 重置 profile 前确认目标属于工具管理范围：--profile 指向用户真实浏览器 profile 时，
// 不允许一条 --reset-profile 就递归删除。
async function applyResetProfile(opts, notes) {
  if (!opts['reset-profile']) return;
  const profileDir = opts.profile ? String(opts.profile) : defaultProfile();
  const managedBase = path.resolve(stateHome()) + path.sep;
  const target = path.resolve(profileDir);
  if (target.indexOf(managedBase) !== 0 && !opts['force-reset']) {
    throw usageError('--reset-profile 只允许重置工具管理的 profile（' + stateHome() +
      '）；确需重置自定义 --profile 请显式加 --force-reset');
  }
  await stopBrowser({ quiet: true });
  try {
    fs.rmSync(profileDir, { recursive: true, force: true });
  } catch (e) {
    throw new Error('重置 profile 失败: ' + String((e && e.message) || e));
  }
  notes.push('已重置浏览器 profile: ' + profileDir);
}

async function runFetch(pos, opts) {
  const started = Date.now();
  const notes = [];
  validateWidgetOpts(opts);
  const turnstileTarget = turnstileOutPath(opts);
  const videoTarget = videoOutPath(opts);
  const port = Number(opts.port || 9333);
  const timeoutSec = Number(opts.timeout || 90);
  const timeoutMs = timeoutSec * 1000;
  const reqTimeoutMs = Number(opts['req-timeout'] || 30) * 1000;
  const maxBody = Number(opts['max-body'] || 2097152);
  const urlArg = opts.url || pos[0];

  let req;
  if (opts.request) {
    const rawText = fs.readFileSync(String(opts.request), 'utf8');
    const raw = parseRawRequest(rawText);
    req = {
      method: raw.method,
      url: buildUrl(raw.target, raw.host, opts.scheme ? String(opts.scheme) : null),
      headers: raw.headers,
      bodyText: raw.body === '' ? null : raw.body,
      bodyB64: null,
      source: 'raw:' + String(opts.request),
    };
  } else if (urlArg) {
    const url = normalizeUrl(urlArg, opts.scheme ? String(opts.scheme) : null);
    const headers = [];
    for (const h of (opts.header || [])) headers.push(parseHeaderLine(h));
    if (opts.cookie) {
      for (const c of parseCookieHeader(String(opts.cookie))) {
        headers.push({ name: 'Cookie', value: c.name + '=' + c.value });
      }
    }
    let bodyText = null;
    let bodyB64 = null;
    if (opts['body-file']) {
      const buf = fs.readFileSync(String(opts['body-file']));
      if (isBinary(buf)) bodyB64 = buf.toString('base64');
      else bodyText = buf.toString('utf8');
    } else if (opts.body !== undefined && opts.body !== true) {
      bodyText = String(opts.body);
    }
    req = {
      method: String(opts.method || 'GET').toUpperCase(),
      url,
      headers,
      bodyText,
      bodyB64,
      source: 'cli',
    };
  } else {
    throw usageError('缺少目标：用 --url <url>、位置参数 <url>，或 --request <raw 请求文件>');
  }

  if ((req.method === 'GET' || req.method === 'HEAD') && (req.bodyText || req.bodyB64)) {
    notes.push(req.method + ' 请求带 body 会被 fetch 拒绝，已忽略 body');
    req.bodyText = null;
    req.bodyB64 = null;
  }

  await applyResetProfile(opts, notes);

  const chrome = await ensureBrowser({
    port,
    profile: opts.profile ? String(opts.profile) : null,
    shell: opts.shell ? String(opts.shell) : null,
    fresh: !!opts.fresh,
  });
  log(opts, 'shell ' + chrome.version + ' port=' + chrome.port + (chrome.reused ? ' (reused)' : ' (started)'));

  let warmUrl = originOf(req.url) + '/';
  if (opts['warm-url']) {
    try { warmUrl = normalizeUrl(String(opts['warm-url']), opts.scheme ? String(opts.scheme) : null); } catch (e) {}
  }

  const evidenceRoot = String(opts.evidence || path.join('.open-cloudflare', 'cases'));
  const caseDir = newCaseDir(evidenceRoot, req.method + ' ' + req.url + ' ' + String(req.bodyText || req.bodyB64 || ''));

  let page = null;
  let recorder = null;
  let videoFile = null;
  let resp = null;
  let warm = { state: 'error', url: warmUrl, waited_ms: 0 };
  let cls = { result: 'error', ok: false, next_steps: [] };
  let requests = 0;
  let clearanceCookie = false;
  let shotFile = null;
  let turnstileFile = null;

  try {
    page = await openPage(chrome, { disableMedia: !!opts['disable-media'] });
    if (videoTarget) {
      recorder = await startRecorder(page);
      log(opts, 'recording ' + videoTarget);
    }
    log(opts, 'warm ' + warmUrl);
    await navigate(page, warmUrl, Math.min(45000, timeoutMs));
    requests++;
    warm = await waitForReady(page, timeoutMs, waitOpts(opts));
    warm.url = warmUrl;
    if (warm.lastDoc) warm.status = warm.lastDoc.status;
    log(opts, 'warm state=' + warm.state + ' waited=' + warm.waited_ms + 'ms');

    if (warm.state !== 'challenged') {
      const cookies = await getCookies(page);
      clearanceCookie = cookies.some((c) => c.name === 'cf_clearance' && cookieMatchesHost(c.domain, hostOf(req.url)));
      log(opts, 'cf_clearance=' + clearanceCookie + ' cookies=' + cookies.length);

      const headerCookies = cookiePairsFromHeader(req.headers);
      if (headerCookies.length) {
        const applied = await setCookies(page, headerCookies, originOf(req.url) + '/');
        notes.push('已把 ' + applied.set + ' 个请求 Cookie 写入浏览器：' + headerCookies.map((c) => c.name).join(','));
        if (applied.failed.length) notes.push('Cookie 写入失败: ' + applied.failed.join(','));
      }

      resp = await performFetch(page, {
        url: req.url,
        method: req.method,
        headers: req.headers,
        bodyText: req.bodyText,
        bodyB64: req.bodyB64,
        timeoutMs: reqTimeoutMs,
        maxBody,
      });
      requests++;
      if (resp.dropped && resp.dropped.length) {
        notes.push('以下请求头由浏览器控制、已丢弃: ' + resp.dropped.join(','));
      }
      if (resp.notes && resp.notes.length) notes.push.apply(notes, resp.notes);
      cls = classifyResponse(resp, req);
      log(opts, 'response status=' + resp.status + ' result=' + cls.result);

      if (cls.result === 'challenged' && req.method === 'GET') {
        notes.push('业务请求被挑战，已直接导航目标 URL 重试一次');
        try {
          await navigate(page, req.url, Math.min(45000, timeoutMs));
          requests++;
          const again = await waitForReady(page, timeoutMs, waitOpts(opts));
          log(opts, 'retry warm state=' + again.state + ' waited=' + again.waited_ms + 'ms');
          if (again.state === 'solved') {
            warm = again;
            warm.url = req.url;
            if (warm.lastDoc) warm.status = warm.lastDoc.status;
            const cookies2 = await getCookies(page);
            clearanceCookie = cookies2.some((c) => c.name === 'cf_clearance' && cookieMatchesHost(c.domain, hostOf(req.url)));
            resp = await performFetch(page, {
              url: req.url,
              method: req.method,
              headers: req.headers,
              bodyText: req.bodyText,
              bodyB64: req.bodyB64,
              timeoutMs: reqTimeoutMs,
              maxBody,
            });
            requests++;
            cls = classifyResponse(resp, req);
            log(opts, 'retry response status=' + resp.status + ' result=' + cls.result);
          }
        } catch (e) {
          notes.push('重试失败: ' + String((e && e.message) || e));
        }
      }
    } else {
      cls = {
        result: 'challenged',
        ok: false,
        next_steps: [
          'warm 页面没有通过 Cloudflare 挑战（等待 ' + (warm.waited_ms / 1000).toFixed(1) + 's）',
          '确认 chromium-headless-shell 能打开目标（可先跑 doctor）；可加 --reset-profile 清掉坏 profile 后重试',
          '换出口 IP；或把 --warm-url 指向同站一个能正常打开的页面',
        ],
      };
    }

    if (page && (opts.shot || cls.result === 'challenged' || cls.result === 'blocked')) {
      try {
        const p = path.join(caseDir, 'shot.png');
        const ok = await screenshot(page, p);
        if (ok) shotFile = p;
      } catch (e) {
        notes.push('截图失败: ' + String((e && e.message) || e));
      }
    }
  } finally {
    if (page && recorder) {
      try {
        const v = await stopRecorder(page, recorder, videoTarget);
        if (v && v.file) {
          videoFile = v.file;
          notes.push('录屏已写入 ' + v.file + '（' + v.frames + ' 帧 / ' + v.duration_s + 's；0600，可能含页面内容）');
        } else if (v && v.error) {
          notes.push('录屏失败: ' + v.error);
        }
      } catch (e) {
        notes.push('录屏失败: ' + String((e && e.message) || e));
      }
    }
    if (page) await closePage(page);
  }

  // --turnstile-out 只在显式指定时落盘；token 值不进入 stdout/日志。
  if (turnstileTarget) turnstileFile = writeTurnstileFile(turnstileTarget, page, req.url, notes);

  const respHeaders = resp && resp.headers ? resp.headers : {};
  const cfRay = respHeaders['cf-ray'] ||
    (warm.lastDoc && warm.lastDoc.headers ? warm.lastDoc.headers['cf-ray'] : null) || null;

  let bodyField;
  let bodyFile = null;
  let bodyLen = 0;
  if (resp && !resp.error) {
    bodyLen = typeof resp.byteSize === 'number' ? resp.byteSize
      : (typeof resp.size === 'number' ? resp.size : String(resp.body || '').length);
    bodyFile = writeBodyFile(caseDir, resp.b64 ? resp.body : resp.body, !!resp.b64);
    if (!opts['no-body']) {
      const inlineMax = Number(opts['inline-max'] || 65536);
      const rawLen = resp.b64
        ? Buffer.from(resp.body || '', 'base64').length
        : (typeof resp.byteSize === 'number' ? resp.byteSize : String(resp.body || '').length);
      if (rawLen <= inlineMax) bodyField = resp.body;
    }
    if (opts.out) {
      const outPath = String(opts.out);
      try {
        const dir = path.dirname(outPath);
        if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
        writeFile0600(outPath, resp.b64 ? Buffer.from(resp.body || '', 'base64') : (resp.body || ''));
        bodyFile = outPath;
      } catch (e) {
        notes.push('写 --out 失败: ' + String((e && e.message) || e));
      }
    }
  }

  const result = {
    tool: 'open-cloudflare',
    version: VERSION,
    result: cls.result,
    ok: cls.ok,
    status: resp && !resp.error ? resp.status : null,
    status_text: resp && !resp.error ? resp.statusText : null,
    final_url: resp && !resp.error ? resp.url : null,
    redirected: resp && !resp.error ? !!resp.redirected : null,
    content_type: respHeaders['content-type'] || null,
    headers: respHeaders,
    body: bodyField,
    body_file: bodyFile,
    body_len: bodyLen,
    body_b64: !!(resp && resp.b64),
    body_truncated: !!(resp && resp.truncated),
    request: {
      method: req.method,
      url: req.url,
      headers: headerObject(req.headers),
      body_len: req.bodyText ? Buffer.byteLength(req.bodyText) : (req.bodyB64 ? Buffer.from(req.bodyB64, 'base64').length : 0),
      source: req.source,
    },
    turnstile: warm.turnstile || null,
    clearance: {
      warm_state: warm.state,
      challenge_seen: !!warm.challenge_seen,
      solved: warm.state === 'solved',
      waited_ms: warm.waited_ms || 0,
      click_attempts: (warm.clicks || []).length,
      clicks: warm.clicks || [],
      cf_clearance: clearanceCookie,
      cf_ray: cfRay,
    },
    warm: { url: warm.url, state: warm.state, status: warm.status || null },
    browser: { port: chrome.port, reused: chrome.reused, version: chrome.version },
    shot_file: shotFile,
    video_file: videoFile,
    turnstile_file: turnstileFile,
    spent: { elapsed_ms: Date.now() - started, requests },
    evidence: caseDir,
    notes,
    next_steps: cls.next_steps || [],
  };

  let caseBodyName = null;
  if (resp && !resp.error) {
    const caseBody = resp.b64 ? 'body.bin' : 'body.txt';
    if (fs.existsSync(path.join(caseDir, caseBody))) caseBodyName = caseBody;
  }

  const evidenceFiles = {};
  try {
    writeJson(path.join(caseDir, 'request.json'), summarizeRequest({
      method: req.method, url: req.url, headers: req.headers,
      bodyText: req.bodyText, bodyB64: req.bodyB64,
    }));
    evidenceFiles.request = 'request.json';
  } catch (e) {
    notes.push('诊断写入失败: request.json (' + evidenceWarningCode(e) + ')');
  }
  if (resp) {
    try {
      writeJson(path.join(caseDir, 'response.json'), summarizeResponse({
        status: resp.error ? null : resp.status,
        url: resp.error ? null : resp.url,
        redirected: resp.error ? null : resp.redirected,
        headers: resp.error ? {} : resp.headers,
        bodyLen: resp.error ? null : (typeof resp.byteSize === 'number' ? resp.byteSize : (typeof resp.size === 'number' ? resp.size : null)),
        error: resp.error || null,
      }));
      evidenceFiles.response = 'response.json';
    } catch (e) {
      notes.push('诊断写入失败: response.json (' + evidenceWarningCode(e) + ')');
    }
  }
  if (caseBodyName) evidenceFiles.body = caseBodyName;
  try {
    writeJson(path.join(caseDir, 'meta.json'), summarizeMeta({
      tool: 'open-cloudflare',
      version: VERSION,
      result: cls.result,
      ok: !!cls.ok,
      status: resp && !resp.error ? resp.status : null,
      elapsed_ms: result.spent.elapsed_ms,
      files: evidenceFiles,
    }));
  } catch (e) {
    notes.push('诊断写入失败: meta.json (' + evidenceWarningCode(e) + ')');
  }

  emit(result, opts);
  return cls.ok ? 0 : 1;
}

async function runSolve(pos, opts) {
  const started = Date.now();
  validateWidgetOpts(opts);
  const turnstileTarget = turnstileOutPath(opts);
  const urlArg = opts.url || pos[0];
  if (!urlArg) throw usageError('缺少目标：solve --url <url>');
  const url = normalizeUrl(urlArg, opts.scheme ? String(opts.scheme) : null);
  const resetNotes = [];
  await applyResetProfile(opts, resetNotes);
  const timeoutMs = Number(opts.timeout || 90) * 1000;
  const chrome = await ensureBrowser({
    port: Number(opts.port || 9333),
    profile: opts.profile ? String(opts.profile) : null,
    shell: opts.shell ? String(opts.shell) : null,
    fresh: !!opts.fresh,
  });
  let page = null;
  let out;
  try {
    page = await openPage(chrome, { disableMedia: !!opts['disable-media'] });
    await navigate(page, url, Math.min(45000, timeoutMs));
    const warm = await waitForReady(page, timeoutMs, waitOpts(opts));
    const cookies = await getCookies(page);
    const host = hostOf(url);
    const relevant = cookies.filter((c) => cookieMatchesHost(c.domain, host));
    const cf = relevant.find((c) => c.name === 'cf_clearance');
    let ua = null;
    try { ua = await evalJson(page, 'navigator.userAgent', 10000); } catch (e) {}
    // --jar：把 cf_clearance 连同 UA 导出给指纹 curl 用。UA 必须逐字节一致，
    // 这是实测下来唯一被强校验的绑定项；值等同凭据，按 0600 落盘。
    let jarFile = null;
    let jarNote = null;
    let turnstileFile = null;
    if (opts.jar && warm.state !== 'solved') {
      jarNote = '解盾未成功（' + warm.state + '），没有导出 jar';
    }
    if (opts.jar && warm.state === 'solved') {
      const jarPath = path.resolve(String(opts.jar));
      const payload = {
        url,
        user_agent: ua,
        minted_at: new Date().toISOString(),
        expires_at: cf && cf.expires ? new Date(cf.expires * 1000).toISOString() : null,
        cookies: Object.fromEntries(relevant.map((c) => [c.name, c.value])),
        cookie_list: relevant.map((c) => ({
          name: c.name, value: c.value, domain: c.domain, path: c.path,
          expires: c.expires, httpOnly: !!c.httpOnly, secure: !!c.secure,
        })),
        usage: {
          user_agent_must_match: true,
          note: '请求头 User-Agent 必须与 user_agent 完全一致，否则 cf_clearance 失效',
        },
      };
      fs.mkdirSync(path.dirname(jarPath), { recursive: true });
      fs.writeFileSync(jarPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
      try { fs.chmodSync(jarPath, 0o600); } catch (e) {}
      jarFile = jarPath;
    }
    if (turnstileTarget) turnstileFile = writeTurnstileFile(turnstileTarget, page, url, resetNotes);
    out = {
      tool: 'open-cloudflare',
      version: VERSION,
      result: warm.state === 'solved' ? 'solved' : warm.state,
      ok: warm.state === 'solved',
      url,
      final_url: warm.href || url,
      title: warm.title || '',
      waited_ms: warm.waited_ms || 0,
      turnstile: warm.turnstile || null,
      challenge_seen: !!warm.challenge_seen,
      click_attempts: (warm.clicks || []).length,
      clicks: warm.clicks || [],
      cf_clearance: cf ? true : false,
      cf_clearance_domain: cf ? cf.domain : null,
      user_agent: ua,
      jar_file: jarFile,
      turnstile_file: turnstileFile,
      cookies: relevant.map((c) => ({
        name: c.name, domain: c.domain, path: c.path,
        expires: c.expires, httpOnly: !!c.httpOnly, secure: !!c.secure,
      })),
      browser: { port: chrome.port, reused: chrome.reused, version: chrome.version },
      spent: { elapsed_ms: Date.now() - started },
      notes: resetNotes.concat([
        'cf_clearance 绑定出口 IP 与 UA：UA 换一个字节就 403（靶场实测），同 UA 同 IP 的指纹 curl 可直接复用',
        '该靶场不校验 TLS/JA3（Safari、Firefox 指纹都能过）；生产站点可能校验，届时用 curl_cffi impersonate 对齐 Chrome',
      ]),
      next_steps: warm.state === 'solved' ? [] : ['确认浏览器能打开目标；换出口 IP；或加 --reset-profile 重试'],
    };
    if (jarNote) out.notes.unshift(jarNote);
  } finally {
    if (page) await closePage(page);
  }
  emit(out, opts);
  return out.ok ? 0 : 1;
}

// 解盾（或直接读当前状态），把 cookie + UA 导出成可直接喂给 curl / curl_cffi 的形式。
async function runExport(pos, opts) {
  const started = Date.now();
  validateWidgetOpts(opts);
  const turnstileTarget = turnstileOutPath(opts);
  const urlArg = opts.url || pos[0];
  if (!urlArg) throw usageError('缺少目标：export --url <url>');
  const url = normalizeUrl(urlArg, opts.scheme ? String(opts.scheme) : null);
  const fmt = String(opts.format || 'json');
  if (fmt !== 'json' && fmt !== 'cookie' && fmt !== 'curl') {
    throw usageError('未知 --format: ' + fmt + '（可用: json / cookie / curl）');
  }
  const timeoutMs = Number(opts.timeout || 90) * 1000;
  const doSolve = !opts['no-solve'];
  const preNotes = [];
  await applyResetProfile(opts, preNotes);
  const chrome = await ensureBrowser({
    port: Number(opts.port || 9333),
    profile: opts.profile ? String(opts.profile) : null,
    shell: opts.shell ? String(opts.shell) : null,
    fresh: !!opts.fresh,
  });
  let page = null;
  let warm = { state: 'skipped', waited_ms: 0, clicks: [], href: url, title: '' };
  let cookies = [];
  let ua = null;
  try {
    page = await openPage(chrome, { disableMedia: !!opts['disable-media'] });
    if (doSolve) {
      const warmUrl = opts['warm-url']
        ? normalizeUrl(String(opts['warm-url']), opts.scheme ? String(opts.scheme) : null)
        : originOf(url) + '/';
      await navigate(page, warmUrl, Math.min(45000, timeoutMs));
      warm = await waitForReady(page, timeoutMs, waitOpts(opts));
    }
    cookies = await collectCookies(page, url);
    try { ua = await evalJson(page, 'navigator.userAgent', 10000); } catch (e) {}
  } finally {
    if (page) await closePage(page);
  }
  const cf = cookies.find((c) => c.name === 'cf_clearance');
  const cookieHeader = cookies.map((c) => c.name + '=' + c.value).join('; ');
  const uaOut = ua;
  const curl = 'curl -sS -A ' + shellQuote(uaOut || '') +
    ' -H ' + shellQuote('Cookie: ' + cookieHeader) + ' ' + shellQuote(url);
  const ok = doSolve ? warm.state === 'solved' : true;
  const notes = [...preNotes];
  const turnstileFile = turnstileTarget ? writeTurnstileFile(turnstileTarget, page, url, notes) : null;
  if (!cf) notes.push('没有取到 cf_clearance：目标可能没有挑战，或解盾没完成（看 result / warm.state）');
  notes.push('输出含 cf_clearance 与会话 cookie，等同凭据；--out 落盘为 0600，别写进日志或仓库');
  notes.push('UA 必须与 user_agent 逐字节一致；换出口 IP 或改 UA 会立即 403');
  if (cf && cf.partitionKey) notes.push('cf_clearance 是分区 cookie（CHIPS），curl 不用管分区，直接放进 Cookie 头即可');
  const out = {
    tool: 'open-cloudflare',
    version: VERSION,
    result: doSolve ? (warm.state === 'solved' ? 'exported' : warm.state) : 'exported',
    ok,
    url,
    host: hostOf(url),
    user_agent: uaOut,
    user_agent_source: 'browser',
    cf_clearance: cf ? {
      present: true,
      domain: cf.domain,
      path: cf.path,
      expires: cf.expires > 0 ? cf.expires : -1,
      expires_iso: expiresIso(cf),
      partitioned: !!cf.partitionKey,
      same_site: cf.sameSite || null,
    } : { present: false },
    cookie_header: cookieHeader,
    cookies: cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      expires: c.expires > 0 ? c.expires : -1,
      expires_iso: expiresIso(c),
      http_only: !!c.httpOnly,
      secure: !!c.secure,
      same_site: c.sameSite || null,
      partitioned: !!c.partitionKey,
    })),
    curl,
    turnstile: warm.turnstile || null,
    turnstile_file: turnstileFile,
    warm: {
      url: warm.href || null,
      state: warm.state,
      waited_ms: warm.waited_ms || 0,
      click_attempts: (warm.clicks || []).length,
    },
    browser: { port: chrome.port, reused: chrome.reused, version: chrome.version },
    spent: { elapsed_ms: Date.now() - started },
    notes,
    next_steps: ok ? [] : ['加 --click 处理交互式挑战；确认 chromium-headless-shell 能打开目标；或换出口 IP 重试'],
  };
  if (opts.out) {
    const file = path.resolve(String(opts.out));
    out.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out, null, 2), { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch (e) {}
  }
  if (fmt === 'cookie') writeAll(1, cookieHeader + NL);
  else if (fmt === 'curl') writeAll(1, curl + NL);
  else emit(out, opts);
  return ok ? 0 : 1;
}

async function runDoctor(opts) {
  const port = Number(opts.port || 9333);
  const shellBinary = findShell();
  const selected = opts.shell ? String(opts.shell) : shellBinary;
  const selectedVersion = selected ? shellVersion(selected) : null;
  let identity = null;
  try { identity = selectedVersion ? buildShellIdentity(selectedVersion) : null; } catch (e) {}
  const running = await pingBrowser(port);
  const out = {
    tool: 'open-cloudflare',
    version: VERSION,
    ok: !!selected,
    node: process.version,
    platform: process.platform,
    shell: {
      path: selected || null,
      found: !!selected,
      version: selectedVersion,
    },
    identity: identity ? {
      ua: identity.ua,
      platform: identity.platform,
      navigator_platform: identity.navigatorPlatform,
      platform_version: identity.platformVersion,
      architecture: identity.architecture,
      bitness: identity.bitness,
    } : null,
    running: !!running,
    browser_version: running ? running.Browser : null,
    port,
    state_home: stateHome(),
    profile: opts.profile ? String(opts.profile) : defaultProfile(),
    evidence_root: String(opts.evidence || path.join('.open-cloudflare', 'cases')),
    notes: [],
  };
  if (!selected) {
    out.notes.push('找不到 chromium-headless-shell：用 --shell <路径> 或设置 OCF_SHELL（Playwright 缓存里的 chromium_headless_shell-* 会自动查找）');
  } else if (!out.shell.version) {
    out.notes.push('无法读取 shell 版本：二进制可能不可执行');
  }
  emit(out, opts);
  return out.ok ? 0 : 1;
}

function helpCore() {
  return [
    'open-cloudflare ' + VERSION + ' — Cloudflare 浏览器通道',
    '',
    '用法:',
    '  open-cloudflare skill                               打印中文使用指南',
    '  open-cloudflare fetch --url <url> [选项]            用真实浏览器过挑战并发 HTTP 请求，输出 JSON',
    '  open-cloudflare fetch --request <raw 文件> [选项]   重放原始 HTTP 请求',
    '  open-cloudflare solve --url <url>                   只过挑战，输出 cf_clearance 状态与 Cookie 元信息',
    '  open-cloudflare export --url <url>                  导出 Cookie + UA，供 curl / curl_cffi 复用',
    '    --format json|cookie|curl                 输出格式（默认 json）',
    '    --no-solve                                不解挑战，只读当前浏览器凭证',
    '    --warm-url <url>                          指定预热页面，默认目标站点根路径',
    '    --out <file>                              另存 JSON（0600）',
    '  open-cloudflare doctor                              检查 chromium-headless-shell / 端口 / profile',
    '  open-cloudflare stop                                关闭本工具启动的浏览器',
    '  open-cloudflare version                             版本号',
    '',
    'fetch 选项:',
    '  --url <url>            目标 URL（也支持位置参数）',
    '  --request <file>       原始 HTTP 请求文件（含请求行与 Host 头）',
    '  --method <m>           HTTP 方法，默认 GET',
    '  --header "K: V"        追加请求头，可重复',
    '  --cookie "a=b; c=d"    写入浏览器 Cookie 后发请求',
    '  --body <text>          请求体（文本）',
    '  --body-file <file>     请求体（文件，二进制自动 base64）',
    '  --warm-url <url>       用哪个页面过挑战，默认目标站点根路径',
    '  --timeout <秒>         挑战等待上限，默认 90',
    '  --req-timeout <秒>     单次请求超时，默认 30',
    '  --max-body <字节>      响应体读取上限（文本/二进制都生效），默认 2097152',
    '  --inline-max <字节>    JSON 内联 body 上限，默认 65536',
    '  --no-body              不内联 body（仍写证据文件）',
    '  --out <file>           body 另存到指定文件（0600）',
    '  --shot                 额外截图',
    '  --video <file>         录制整个过程（.mp4/.gif/.webm；需本机 ffmpeg；0600 含页面内容）',
    '  --disable-media        不加载图片/CSS/字体/音视频（更快更省流量；不影响脚本/接口）',
    '  --click                交互式挑战：键盘 Tab/Space + 按钮点击（FlareSolverr 风格；自动定位 Turnstile 控件）',
    '  --page-tabs <n|auto>   页面级挑战的 Tab 次数（默认 auto：自动定位控件；也可 0-30）',
    '  --widget-tabs <n|auto> 嵌入 widget 的 Tab 次数；managed 下不填或 auto 自动定位控件（找不到不盲点），也可 0-30',
    '  --widget <mode>        嵌入 Turnstile：auto / managed（自动定位控件点击；显式 --widget-tabs N 用固定次数）/ off',
    '  --turnstile-out <file> 把嵌入 Turnstile token 写入 JSON（0600；不打印 token）',
    '  --no-widget            --widget off 的别名',
    '  --widget-timeout <s>   等待嵌入 Turnstile token 的秒数',
    '  --jar <file>           solve 导出 cf_clearance + UA（0600）',
    '  --port <n>             调试端口，默认 9333',
    '  --profile <dir>        profile 目录',
    '  --shell <path>         chromium-headless-shell 可执行文件（默认自动发现；也可用 OCF_SHELL）',
    '  --fresh                重启 chromium-headless-shell（保留 profile）',
    '  --reset-profile        清空工具管理的 profile 后重启（会丢登录态）',
    '  --force-reset          允许 --reset-profile 重置自定义 --profile（危险）',
    '  --evidence <dir>       证据根目录，默认 .open-cloudflare/cases',
    '  --pretty               JSON 缩进输出',
    '  --verbose              在 stderr 打过程日志',
    '',
    '退出码: 0=result passed（拿到业务响应）  1=挑战/拦截/限流/源站错误  2=用法/环境错误',
    '首次使用或交给 agent：先看 AGENTS.md 和 QUICKSTART.md。',
  ];
}

function printHelp() {
  writeAll(1, helpCore().join(NL) + NL);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const opts = parsed.opts;
  const pos = parsed.pos;
  const cmd = pos[0] || 'help';
  if (opts.scope !== undefined || opts['no-scope'] !== undefined) {
    throw usageError('scope 功能已在 0.9.1 移除：请直接使用 --url 指定目标，不再支持 --scope / --no-scope');
  }
  const removed = [];
  if (opts.browser !== undefined) removed.push('--browser');
  if (opts.headless !== undefined) removed.push('--headless');
  if (opts.visible !== undefined) removed.push('--visible');
  if (opts.chrome !== undefined) removed.push('--chrome');
  if (opts.ua !== undefined) removed.push('--ua');
  if (removed.length) {
    throw usageError('已移除的选项: ' + removed.join(', ') + '。现在只支持 chromium-headless-shell（用 --shell <path> 指定二进制，UA 由浏览器自身决定）');
  }
  if (opts.version || cmd === 'version') {
    emit({ tool: 'open-cloudflare', version: VERSION }, opts);
    return 0;
  }
  if (cmd === 'help' || opts.help) {
    printHelp();
    return 0;
  }
  if (cmd === 'skill') {
    const guide = fs.readFileSync(new URL('./SKILL-GUIDE.md', import.meta.url), 'utf8');
    fs.writeSync(1, `[open-cloudflare:skill] 中文使用指南 v${VERSION}\n\n${guide.trimEnd()}\n\n[open-cloudflare:skill] end of guide v${VERSION}\n`);
    return 0;
  }
  if (cmd === 'fetch') return await runFetch(pos.slice(1), opts);
  if (cmd === 'solve') return await runSolve(pos.slice(1), opts);
  if (cmd === 'export') return await runExport(pos.slice(1), opts);
  if (cmd === 'doctor') return await runDoctor(opts);
  if (cmd === 'stop') {
    const r = await stopBrowser({});
    emit({
      tool: 'open-cloudflare', version: VERSION, result: r.stopped ? 'stopped' : 'idle', stopped: !!r.stopped,
      port: r.port || null, pid: r.pid || null, mode: r.mode || null, reason: r.reason || null,
    }, opts);
    return 0;
  }
  throw usageError('未知命令: ' + cmd + '（可用: skill / fetch / solve / export / doctor / stop / version）');
}

main().then((code) => {
  process.exit(code);
}).catch((e) => {
  const exitCode = e && e.exitCode ? e.exitCode : 1;
  emit({
    tool: 'open-cloudflare',
    version: VERSION,
    result: 'error',
    ok: false,
    error: String((e && e.message) || e),
    next_steps: exitCode === 2
      ? ['检查命令参数，或先跑 open-cloudflare doctor 确认环境']
      : ['先跑 open-cloudflare doctor 确认 chromium-headless-shell 可用', '加 --verbose 看过程日志'],
  }, { pretty: process.argv.indexOf('--pretty') >= 0 });
  process.exit(exitCode);
});
