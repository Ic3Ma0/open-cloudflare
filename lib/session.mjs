// 会话层：浏览器启动/复用、profile 重置、预热过盾、Cookie/UA 采集与 Turnstile token 落盘。
// fetch 与 export 共用这一份流程；命令模块只保留各自业务逻辑与输出。
import fs from 'node:fs';
import path from 'node:path';
import {
  ensureBrowser, stopBrowser, stateHome, defaultProfile,
} from './browser.mjs';
import {
  openPage, closePage, navigate, waitForReady, evalJson,
} from './page.mjs';
import { normalizeUrl, hostOf } from './request.mjs';
import { waitOpts, portOf } from './options.mjs';
import { usageError } from './cli.mjs';
import { writeFile0600 } from './evidence.mjs';

export function shellQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

export function expiresIso(c) {
  if (!c || !c.expires || c.expires <= 0) return null;
  return new Date(c.expires * 1000).toISOString();
}

export function cookieMatchesHost(domain, hostname) {
  const d = String(domain || '').replace(/^\./, '').toLowerCase();
  const h = String(hostname || '').toLowerCase();
  if (!d) return false;
  return h === d || h.endsWith('.' + d);
}

// cf_clearance 是 CHIPS 分区 cookie：无关页面上下文里 Network.getCookies({urls})
// 取不到它。所以以 getAllCookies 按域匹配为准，再用 getCookies 的结果覆盖（后者
// 更贴近浏览器此刻的选择）。
export async function collectCookies(page, url) {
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

// 打开一次会话：按需重置 profile → 启动/复用 shell → 打开 page。
// 返回的 close() 幂等，命令在 finally 里调用即可。
export async function openSession(opts, notes = []) {
  const port = portOf(opts);
  await applyResetProfile(opts, notes);
  const chrome = await ensureBrowser({
    port,
    profile: opts.profile ? String(opts.profile) : null,
    shell: opts.shell ? String(opts.shell) : null,
    fresh: !!opts.fresh,
  });
  const page = await openPage(chrome, { disableMedia: !!opts['disable-media'] });
  let closed = false;
  return {
    chrome,
    page,
    close: async () => {
      if (closed) return;
      closed = true;
      await closePage(page);
    },
  };
}

// 预热/过盾：导航到 warmUrl 并等待挑战结束。warm.url / warm.status 一并补上。
export async function warmPage(page, warmUrl, opts, timeoutMs) {
  await navigate(page, warmUrl, Math.min(45000, timeoutMs));
  const warm = await waitForReady(page, timeoutMs, waitOpts(opts));
  warm.url = warmUrl;
  if (warm.lastDoc) warm.status = warm.lastDoc.status;
  return warm;
}

// 默认预热目标：--warm-url 优先，否则用调用方给的默认值（通常是站点根路径）。
export function resolveWarmUrl(url, opts, defaultWarmUrl) {
  if (opts && opts['warm-url'] !== undefined) {
    if (opts['warm-url'] === true || opts['warm-url'] === '') throw usageError('--warm-url 需要一个 URL');
    try {
      return normalizeUrl(String(opts['warm-url']), opts.scheme ? String(opts.scheme) : null);
    } catch (e) {
      throw usageError('--warm-url 无效: ' + String((e && e.message) || e));
    }
  }
  return defaultWarmUrl;
}

export async function readUserAgent(page) {
  try { return await evalJson(page, 'navigator.userAgent', 10000); } catch (e) { return null; }
}

// 只把 token 写到显式指定的 0600 文件；stdout/日志只保留 token_len。
export function writeTurnstileFile(file, page, url, notes) {
  const token = page && page.turnstileToken;
  if (!token) {
    if (notes) notes.push('未拿到 Turnstile token，未写 --turnstile-out');
    return null;
  }
  try {
    const payload = {
      url: url || null,
      token,
      sitekey: (page && page.turnstileSitekey) || '',
      user_agent: (page && (page.turnstileUa || (page.identity && page.identity.ua))) || null,
      captured_at: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFile0600(file, JSON.stringify(payload, null, 2));
    if (notes) notes.push('Turnstile token 已写入 ' + file + '（0600；等同凭据，勿提交/打印）');
    return file;
  } catch (e) {
    if (notes) notes.push('写 --turnstile-out 失败: ' + String((e && e.message) || e));
    return null;
  }
}
