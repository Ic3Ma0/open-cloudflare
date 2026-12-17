// export：过盾（或读当前 profile）并把 Cookie + UA 导出成 json / cookie / curl，
// 也可用 --jar 写出凭据文件（原 solve --jar 的归处）。
import fs from 'node:fs';
import path from 'node:path';
import { emit, writeAll, usageError, VERSION, NL } from '../cli.mjs';
import { validateChallengeOpts, turnstileOutPath, jarOutPath, outPath } from '../options.mjs';
import {
  openSession, warmPage, resolveWarmUrl, collectCookies, readUserAgent,
  writeTurnstileFile, expiresIso, shellQuote,
} from '../session.mjs';
import { normalizeUrl, hostOf, originOf } from '../request.mjs';

function writeJarFile(file, { url, ua, cookies }) {
  const cf = cookies.find((c) => c.name === 'cf_clearance');
  const payload = {
    url,
    user_agent: ua,
    minted_at: new Date().toISOString(),
    expires_at: cf && cf.expires > 0 ? new Date(cf.expires * 1000).toISOString() : null,
    cookies: Object.fromEntries(cookies.map((c) => [c.name, c.value])),
    cookie_list: cookies.map((c) => ({
      name: c.name, value: c.value, domain: c.domain, path: c.path,
      expires: c.expires, httpOnly: !!c.httpOnly, secure: !!c.secure,
    })),
    usage: {
      user_agent_must_match: true,
      note: '请求头 User-Agent 必须与 user_agent 完全一致，否则 cf_clearance 失效',
    },
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (e) {}
  return file;
}

export async function runExport(pos, opts) {
  const started = Date.now();
  validateChallengeOpts(opts);
  const turnstileTarget = turnstileOutPath(opts);
  const jarTarget = jarOutPath(opts);
  const outTarget = outPath(opts);
  const urlArg = opts.url !== undefined ? opts.url : pos[0];
  if (urlArg === true || urlArg === '') throw usageError('--url 需要一个 URL');
  if (!urlArg) throw usageError('缺少目标：export --url <url>');
  let url;
  try {
    url = normalizeUrl(urlArg, opts.scheme ? String(opts.scheme) : null);
  } catch (e) {
    throw usageError('无效 URL: ' + String((e && e.message) || e));
  }
  const fmt = String(opts.format || 'json');
  if (fmt !== 'json' && fmt !== 'cookie' && fmt !== 'curl') {
    throw usageError('未知 --format: ' + fmt + '（可用: json / cookie / curl）');
  }
  const timeoutMs = Number(opts.timeout || 90) * 1000;
  const doSolve = !opts['no-solve'];
  const notes = [];
  const warmUrl = doSolve ? resolveWarmUrl(url, opts, originOf(url) + '/') : null;

  const session = await openSession(opts, notes);
  const { chrome, page } = session;
  let warm = { state: 'skipped', waited_ms: 0, clicks: [], href: url, title: '' };
  let cookies = [];
  let ua = null;
  let turnstileFile = null;
  try {
    if (doSolve) warm = await warmPage(page, warmUrl, opts, timeoutMs);
    cookies = await collectCookies(page, url);
    ua = await readUserAgent(page);
    if (turnstileTarget) turnstileFile = writeTurnstileFile(turnstileTarget, page, url, notes);
  } finally {
    await session.close();
  }

  const cf = cookies.find((c) => c.name === 'cf_clearance');
  const cookieHeader = cookies.map((c) => c.name + '=' + c.value).join('; ');
  const curl = 'curl -sS -A ' + shellQuote(ua || '') +
    ' -H ' + shellQuote('Cookie: ' + cookieHeader) + ' ' + shellQuote(url);
  const ok = doSolve ? warm.state === 'solved' : true;

  let jarFile = null;
  if (jarTarget) {
    if (doSolve && warm.state !== 'solved') {
      notes.push('解盾未成功（' + warm.state + '），没有导出 jar');
    } else {
      jarFile = writeJarFile(jarTarget, { url, ua: ua || null, cookies });
      notes.push('凭据已写入 ' + jarFile + '（0600；等同凭据，勿提交/打印）');
    }
  }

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
    user_agent: ua,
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
    jar_file: jarFile,
    warm: {
      url: warm.href || null,
      state: warm.state,
      waited_ms: warm.waited_ms || 0,
      click_attempts: (warm.clicks || []).length,
    },
    browser: { port: chrome.port, reused: chrome.reused, version: chrome.version },
    spent: { elapsed_ms: Date.now() - started },
    notes,
    next_steps: ok ? [] : ['加 --click 处理交互式挑战；确认 chromium-headless-shell 能打开目标（可先跑 open-cloudflare --check）；或换出口 IP 重试'],
  };
  if (outTarget) {
    out.file = outTarget;
    fs.mkdirSync(path.dirname(outTarget), { recursive: true });
    fs.writeFileSync(outTarget, JSON.stringify(out, null, 2), { mode: 0o600 });
    try { fs.chmodSync(outTarget, 0o600); } catch (e) {}
  }
  if (fmt === 'cookie') writeAll(1, cookieHeader + NL);
  else if (fmt === 'curl') writeAll(1, curl + NL);
  else emit(out, opts);
  return ok ? 0 : 1;
}
