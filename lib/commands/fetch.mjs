// fetch：过盾并在页面上下文发真实 HTTP 请求；--solve-only 只过盾看状态。
import fs from 'node:fs';
import path from 'node:path';
import { emit, log, usageError, VERSION } from '../cli.mjs';
import { validateChallengeOpts, turnstileOutPath, outPath, evidenceRootPath } from '../options.mjs';
import {
  openSession, warmPage, resolveWarmUrl, collectCookies, cookieMatchesHost,
  readUserAgent, writeTurnstileFile,
} from '../session.mjs';
import { getCookies, setCookies, performFetch } from '../page.mjs';
import {
  parseRawRequest, buildUrl, normalizeUrl, originOf, hostOf, parseHeaderLine,
  parseCookieHeader, isBinary, cookiePairsFromHeader,
} from '../request.mjs';
import { classify } from '../classify.mjs';
import { newCaseDir, writeJson, writeBodyFile, writeFile0600 } from '../evidence.mjs';
import { summarizeRequest, summarizeResponse, summarizeMeta } from '../redact.mjs';

function evidenceWarningCode(e) {
  try {
    if (e && typeof e.code === 'string' && /^[A-Za-z0-9_]+$/.test(e.code)) return e.code;
  } catch (x) {}
  return 'unknown';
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

function buildRequest(pos, opts) {
  const urlArg = opts.url !== undefined ? opts.url : pos[0];
  if (opts.request) {
    try {
      const rawText = fs.readFileSync(String(opts.request), 'utf8');
      const raw = parseRawRequest(rawText);
      return {
        method: raw.method,
        url: buildUrl(raw.target, raw.host, opts.scheme ? String(opts.scheme) : null),
        headers: raw.headers,
        bodyText: raw.body === '' ? null : raw.body,
        bodyB64: null,
        source: 'raw:' + String(opts.request),
      };
    } catch (e) {
      if (e && e.exitCode) throw e;
      throw usageError('解析 --request 失败: ' + String((e && e.message) || e));
    }
  }
  if (urlArg === true || urlArg === '') throw usageError('--url 需要一个 URL');
  if (!urlArg) {
    throw usageError('缺少目标：用 --url <url>、位置参数 <url>，或 --request <raw 请求文件>');
  }
  let url;
  try {
    url = normalizeUrl(urlArg, opts.scheme ? String(opts.scheme) : null);
  } catch (e) {
    throw usageError('无效 URL: ' + String((e && e.message) || e));
  }
  const headers = [];
  try {
    for (const h of (opts.header || [])) headers.push(parseHeaderLine(h));
    if (opts.cookie) {
      for (const c of parseCookieHeader(String(opts.cookie))) {
        headers.push({ name: 'Cookie', value: c.name + '=' + c.value });
      }
    }
  } catch (e) {
    throw usageError('无效的 --header / --cookie: ' + String((e && e.message) || e));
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
  return {
    method: String(opts.method || 'GET').toUpperCase(),
    url,
    headers,
    bodyText,
    bodyB64,
    source: 'cli',
  };
}

function solveOnlyResult({ started, req, warm, cookies, ua, turnstileFile, notes, chrome }) {
  const cf = cookies.find((c) => c.name === 'cf_clearance');
  const solved = warm.state === 'solved';
  return {
    tool: 'open-cloudflare',
    version: VERSION,
    result: solved ? 'solved' : warm.state,
    ok: solved,
    url: req.url,
    final_url: warm.href || req.url,
    title: warm.title || '',
    waited_ms: warm.waited_ms || 0,
    turnstile: warm.turnstile || null,
    challenge_seen: !!warm.challenge_seen,
    click_attempts: (warm.clicks || []).length,
    clicks: warm.clicks || [],
    cf_clearance: !!cf,
    cf_clearance_domain: cf ? cf.domain : null,
    user_agent: ua,
    cookies: cookies.map((c) => ({
      name: c.name,
      domain: c.domain,
      path: c.path,
      expires: c.expires,
      httpOnly: !!c.httpOnly,
      secure: !!c.secure,
    })),
    turnstile_file: turnstileFile,
    browser: { port: chrome.port, reused: chrome.reused, version: chrome.version },
    spent: { elapsed_ms: Date.now() - started },
    notes,
    next_steps: solved ? [] : [
      '确认 chromium-headless-shell 能打开目标（可先跑 open-cloudflare --check）；可加 --reset-profile 清掉坏 profile 后重试',
      '换出口 IP；或把 --warm-url 指向同站一个能正常打开的页面',
    ],
  };
}

export async function runFetch(pos, opts) {
  const started = Date.now();
  const notes = [];
  validateChallengeOpts(opts);
  if (opts.jar !== undefined) {
    throw usageError('--jar 只用于 export：open-cloudflare export --url <url> --jar <file>');
  }
  const turnstileTarget = turnstileOutPath(opts);
  const outTarget = outPath(opts);
  const solveOnly = !!opts['solve-only'];
  const timeoutMs = Number(opts.timeout || 90) * 1000;
  const reqTimeoutMs = Number(opts['req-timeout'] || 30) * 1000;
  const maxBody = Number(opts['max-body'] || 2097152);

  const req = buildRequest(pos, opts);

  if (!solveOnly && (req.method === 'GET' || req.method === 'HEAD') && (req.bodyText || req.bodyB64)) {
    notes.push(req.method + ' 请求带 body 会被 fetch 拒绝，已忽略 body');
    req.bodyText = null;
    req.bodyB64 = null;
  }

  const warmUrl = resolveWarmUrl(req.url, opts, solveOnly ? req.url : originOf(req.url) + '/');
  const evidenceRoot = evidenceRootPath(opts);

  const session = await openSession(opts, notes);
  const { chrome, page } = session;
  log(opts, 'shell ' + chrome.version + ' port=' + chrome.port + (chrome.reused ? ' (reused)' : ' (started)'));

  let caseDir = null;
  let resp = null;
  let warm = { state: 'error', url: warmUrl, waited_ms: 0 };
  let cls = { result: 'error', ok: false, next_steps: [] };
  let requests = 0;
  let clearanceCookie = false;
  let turnstileFile = null;

  try {
    if (!solveOnly) {
      caseDir = newCaseDir(evidenceRoot, req.method + ' ' + req.url + ' ' + String(req.bodyText || req.bodyB64 || ''));
    }
    log(opts, 'warm ' + warmUrl);
    warm = await warmPage(page, warmUrl, opts, timeoutMs);
    requests++;
    log(opts, 'warm state=' + warm.state + ' waited=' + warm.waited_ms + 'ms');

    if (solveOnly) {
      const cookies = await collectCookies(page, req.url);
      const ua = await readUserAgent(page);
      if (turnstileTarget) turnstileFile = writeTurnstileFile(turnstileTarget, page, req.url, notes);
      notes.push('cf_clearance 绑定出口 IP 与 UA：换 UA 或出口 IP 会失效；交给 curl 用 open-cloudflare export');
      const out = solveOnlyResult({ started, req, warm, cookies, ua, turnstileFile, notes, chrome });
      emit(out, opts);
      return out.ok ? 0 : 1;
    }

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
          const again = await warmPage(page, req.url, opts, timeoutMs);
          requests++;
          log(opts, 'retry warm state=' + again.state + ' waited=' + again.waited_ms + 'ms');
          if (again.state === 'solved') {
            warm = again;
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
          '确认 chromium-headless-shell 能打开目标（可先跑 open-cloudflare --check）；可加 --reset-profile 清掉坏 profile 后重试',
          '换出口 IP；或把 --warm-url 指向同站一个能正常打开的页面',
        ],
      };
    }

    // --turnstile-out 只在显式指定时落盘；token 值不进入 stdout/日志。
    if (turnstileTarget) turnstileFile = writeTurnstileFile(turnstileTarget, page, req.url, notes);
  } finally {
    await session.close();
  }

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
    if (outTarget) {
      try {
        const dir = path.dirname(outTarget);
        if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
        writeFile0600(outTarget, resp.b64 ? Buffer.from(resp.body || '', 'base64') : (resp.body || ''));
        bodyFile = outTarget;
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
