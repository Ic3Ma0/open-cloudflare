// 标签页操作：导航、等解盾、页面内 fetch、Cookie、截图。
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { CDP, newTarget, closeTarget, listPages } from './browser.mjs';
import { STEALTH_SOURCE, buildShellIdentity } from './stealth.mjs';

// 无头 Chrome 的 screen 固定 800x600、dpr 1，与真实显示器不符，是常见自动化信号。
// 优先用 OCF_SCREEN=宽x高[x缩放] 指定；否则 macOS 读主显示器，其他平台用 1920x1080。
let screenInfoCache = null;
function realScreenInfo() {
  if (screenInfoCache) return screenInfoCache;
  const env = String(process.env.OCF_SCREEN || '').match(/^(\d+)x(\d+)(?:x([\d.]+))?$/i);
  if (env) return (screenInfoCache = { width: Number(env[1]), height: Number(env[2]), dpr: env[3] ? Number(env[3]) : 1 });
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('system_profiler', ['SPDisplaysDataType', '-json'], { encoding: 'utf8', timeout: 5000 });
      const displays = (JSON.parse(out).SPDisplaysDataType || [])[0] || {};
      const list = displays.spdisplays_ndrvs || [];
      const main = list.find((d) => d.spdisplays_main === 'spdisplays_yes') || list[0];
      const res = String((main && (main._spdisplays_resolution || main.spdisplays_resolution)) || '').match(/(\d+)\s*x\s*(\d+)/);
      const px = String((main && main._spdisplays_pixels) || '').match(/(\d+)\s*x\s*(\d+)/);
      if (res) {
        const width = Number(res[1]);
        const height = Number(res[2]);
        const dpr = px ? Math.max(1, Math.round(Number(px[1]) / width)) : 1;
        return (screenInfoCache = { width, height, dpr });
      }
    } catch (e) {}
  }
  return (screenInfoCache = { width: 1920, height: 1080, dpr: 1 });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CHALLENGE_TITLE = /just a moment|verifying you are human|checking your browser|please wait|请稍候|安全验证|正在验证|人机验证/i;
const CHALLENGE_BODY = /just a moment|verify you are human|checking if the site connection is secure|enable javascript and cookies to continue|请验证|正在检查您的浏览器|人机验证/i;
const BLOCK_TITLE = /attention required|access denied|has been blocked|拒绝访问|已阻止/i;
const BLOCK_BODY = /sorry, you have been blocked|error code: 10[0-9][0-9]|you have been blocked/i;

const FORBIDDEN = new Set([
  'host', 'cookie', 'cookie2', 'content-length', 'connection', 'transfer-encoding',
  'keep-alive', 'te', 'trailer', 'upgrade', 'expect', 'proxy-connection',
  'proxy-authorization', 'accept-encoding', 'accept-charset', 'dnt', 'date', 'via',
  'set-cookie', 'access-control-request-headers', 'access-control-request-method',
]);

async function setupChromePage(page, chrome) {
  const cdp = page.cdp;
  const identity = chrome && chrome.identity;
  // 完整 Chrome 无头：启动参数已经带了 Chrome UA（覆盖所有 target，包括 Turnstile
  // 的跨域 iframe）；这里再把 page 级 UA-CH 和 screen 对齐，避免只有 UA 字符串是
  // Chrome、Client Hints 还残留 HeadlessChrome。
  if (identity) {
    try {
      await cdp.send('Emulation.setUserAgentOverride', {
        userAgent: identity.ua,
        acceptLanguage: 'en-US,en',
        platform: identity.meta.platform === 'Windows' ? 'Win32' : identity.meta.platform === 'Linux' ? 'Linux x86_64' : 'MacIntel',
        userAgentMetadata: identity.meta,
      }, 8000);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
        screenWidth: 1920, screenHeight: 1080,
        screenOrientation: { type: 'landscapePrimary', angle: 90 },
      }, 8000);
    } catch (e) {}
    return;
  }
  // 无头 Chrome 的 UA 带 HeadlessChrome 标记，UA-CH 的品牌列表里也是。
  // cf_clearance 按 UA 绑定，必须两者一起改干净：只替换 UA 字符串、不带
  // userAgentMetadata，会让 navigator.userAgentData.brands 变成空数组，
  // 「UA 说是 Chrome、Client Hints 说没有品牌」是最典型的自动化信号。
  try {
    const probe = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const d = navigator.userAgentData;
        let he = {};
        if (d && d.getHighEntropyValues) {
          try { he = await d.getHighEntropyValues(['fullVersionList','fullVersion','platformVersion','architecture','bitness','model','wow64']); } catch (e) {}
        }
        return { ua: navigator.userAgent, uaData: d ? Object.assign({}, d.toJSON(), he) : null, iw: innerWidth, ih: innerHeight };
      })()`,
    }, 8000);
    const val = probe && probe.result && probe.result.value;
    const ua = val && val.ua;
    if (ua && /HeadlessChrome/i.test(ua)) {
      const d = (val && val.uaData) || {};
      const fixBrands = (list) => (Array.isArray(list) ? list : []).map((b) => ({
        brand: /HeadlessChrome/i.test(String(b.brand)) ? 'Google Chrome' : String(b.brand),
        version: String(b.version),
      }));
      const major = (ua.match(/Chrome\/(\d+)/) || [])[1] || '';
      const brands = fixBrands(d.brands);
      const fullVersionList = fixBrands(d.fullVersionList);
      // about:blank 不是安全上下文，navigator.userAgentData 取不到高熵字段，
      // 版本和平台信息从浏览器进程与操作系统补齐。
      let fullVersion = String(d.fullVersion || '');
      if (!fullVersion) {
        try {
          const gv = await cdp.send('Browser.getVersion', {}, 8000);
          const m = String((gv && gv.product) || '').match(/Chrome\/([\d.]+)/);
          if (m) fullVersion = m[1];
        } catch (e) {}
      }
      const fv = fullVersion || (major ? major + '.0.0.0' : '0.0.0.0');
      const stdBrands = [
        { brand: 'Chromium', version: major || fv.split('.')[0] },
        { brand: 'Not.A/Brand', version: '24' },
        { brand: 'Google Chrome', version: major || fv.split('.')[0] },
      ];
      const stdFullVersionList = [
        { brand: 'Chromium', version: fv },
        { brand: 'Not.A/Brand', version: '24.0.0.0' },
        { brand: 'Google Chrome', version: fv },
      ];
      const platform = String(d.platform || (/Macintosh/i.test(ua) ? 'macOS' : /Windows/i.test(ua) ? 'Windows' : 'Linux'));
      let platformVersion = String(d.platformVersion || '');
      if (!platformVersion && platform === 'macOS') {
        try {
          const plist = fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8');
          const m = plist.match(/<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/);
          if (m) platformVersion = m[1];
        } catch (e) {}
      }
      if (!platformVersion && platform !== 'macOS') platformVersion = String(os.release());
      const arch = String(d.architecture || (process.arch === 'arm64' ? 'arm' : /^(x64|ia32)$/.test(process.arch) ? 'x86' : process.arch));
      const bitness = String(d.bitness || (process.arch === 'ia32' ? '32' : '64'));
      const meta = {
        brands: brands.length ? brands : stdBrands,
        fullVersionList: fullVersionList.length ? fullVersionList : stdFullVersionList,
        fullVersion: fullVersion || fv,
        platform,
        platformVersion,
        architecture: arch,
        model: String(d.model || ''),
        mobile: typeof d.mobile === 'boolean' ? d.mobile : false,
        bitness,
        wow64: !!d.wow64,
      };
      await cdp.send('Emulation.setUserAgentOverride', {
        userAgent: ua.replace(/HeadlessChrome/g, 'Chrome'),
        userAgentMetadata: meta,
      }, 8000);
      // screen 与 dpr 也模拟成真实显示器（viewport 尺寸保持不变）。
      const scr = realScreenInfo();
      try {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: Number(val && val.iw) || 1280,
          height: Number(val && val.ih) || 800,
          deviceScaleFactor: scr.dpr,
          mobile: false,
          screenWidth: scr.width,
          screenHeight: scr.height,
          screenOrientation: { type: 'landscapePrimary', angle: 90 },
        }, 8000);
      } catch (e) {}
    }
  } catch (e) {}
}

// shell 的 Turnstile iframe 是跨域 OOPIF，需要逐个 session 打补丁；否则 iframe 里
// 仍是 HeadlessChrome 品牌、webdriver=true、plugins=0。
async function handleAttachedTarget(page, p, identity) {
  const sid = p && p.sessionId;
  if (!sid) return;
  const info = p.targetInfo || {};
  page.attachSessions.push({ type: info.type || '', url: info.url || '', sessionId: sid });
  try {
    if (info.type === 'iframe') {
      await page.cdp.send('Page.enable', {}, 8000, sid);
      await page.cdp.send('Emulation.setUserAgentOverride', {
        userAgent: identity.ua,
        acceptLanguage: 'en-US',
        platform: 'MacIntel',
        userAgentMetadata: identity.iframeMeta,
      }, 8000, sid);
      await page.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STEALTH_SOURCE }, 8000, sid);
    }
  } catch (e) {
    page.attachErrors.push(String((e && e.message) || e).slice(0, 300));
  } finally {
    // waitForDebuggerOnStart 会把 target 暂停；任何类型都必须放行，否则页面会一直卡住。
    if (p.waitingForDebugger) {
      try { await page.cdp.send('Runtime.runIfWaitingForDebugger', {}, 8000, sid); } catch (e) {
        page.attachErrors.push('resume: ' + String((e && e.message) || e).slice(0, 200));
      }
    }
  }
}

// shell 的身份在启动参数里已经带好 UA，但页面级 UA-CH / screen / 补丁仍要覆盖。
// 顺序固定：Page.enable -> addScript -> UA -> metrics -> autoAttach -> 导航。
async function setupShellPage(page, chrome) {
  const cdp = page.cdp;
  const identity = chrome.identity || buildShellIdentity(chrome.version);
  page.identity = identity;
  page.attachSessions = [];
  page.attachErrors = [];
  const script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STEALTH_SOURCE }, 8000);
  page.scriptId = script && script.identifier;
  await cdp.send('Emulation.setUserAgentOverride', {
    userAgent: identity.ua,
    acceptLanguage: 'en-US,en',
    platform: 'MacIntel',
    userAgentMetadata: identity.meta,
  }, 8000);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 1920,
    screenHeight: 1080,
    screenOrientation: { type: 'landscapePrimary', angle: 90 },
  }, 8000);
  cdp.on('Target.attachedToTarget', (p) => {
    handleAttachedTarget(page, p, identity);
  });
  // 必须在导航之前打开 autoAttach，Turnstile 的 iframe 才会在脚本执行前被暂停并打补丁。
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, 8000);
}

// 兼容两种调用：openPage(port)（完整 Chrome）与 openPage(chrome)（带 engine 描述）。
export async function openPage(chromeOrPort) {
  const chrome = (chromeOrPort && typeof chromeOrPort === 'object')
    ? chromeOrPort
    : { port: Number(chromeOrPort), engine: 'chrome' };
  const engine = chrome.engine === 'shell' ? 'shell' : 'chrome';
  let target;
  if (engine === 'shell') {
    // shell 上 PUT /json/new 会挂住；复用启动时自带的 page。
    const pages = await listPages(chrome.port);
    target = pages.find((p) => p.type === 'page') || pages[0];
    if (!target || !target.webSocketDebuggerUrl) {
      throw new Error('chromium-headless-shell 没有可用 page target（/json/list 为空）');
    }
  } else {
    target = await newTarget(chrome.port);
  }
  const cdp = await CDP.connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  // 不调用 Runtime.enable（完整 Chrome 和 shell 都一样）：它会触发对被检页的
  // console.debug 注入，是 Turnstile 识别 CDP 的经典信号（patchright 修的就是这条）。
  // Runtime.evaluate 不需要 enable 也能用。
  await cdp.send('Network.enable');
  const page = { port: chrome.port, targetId: target.id, cdp, lastDoc: null, docs: [], engine, chrome };
  page.attachSessions = [];
  page.attachErrors = [];
  if (engine === 'shell') await setupShellPage(page, chrome);
  else await setupChromePage(page, chrome);
  cdp.on('Network.responseReceived', (p) => {
    if (p.type === 'Document') {
      const doc = {
        status: p.response.status,
        url: p.response.url,
        headers: p.response.headers || {},
        mimeType: p.response.mimeType,
        at: Date.now(),
      };
      page.lastDoc = doc;
      page.docs.push(doc);
    }
  });
  return page;
}

export async function closePage(page) {
  // shell 的 page 会留给下一次复用；注入脚本必须移除，否则每次 fetch 都会再挂一份，
  // 多次复用后补丁函数层层包裹，既浪费又可能改变 toString 行为。
  if (page.engine === 'shell' && page.scriptId) {
    try { await page.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: page.scriptId }, 5000); } catch (e) {}
    page.scriptId = null;
  }
  try { page.cdp.close(); } catch (e) {}
  // shell 上关闭 target 会挂住；页面留着给下一次复用（导航会重置文档）。
  if (page.engine !== 'shell') {
    try { await closeTarget(page.port, page.targetId); } catch (e) {}
  }
}

export async function evalJson(page, expression, timeoutMs) {
  const r = await page.cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, timeoutMs || 30000);
  if (r.exceptionDetails) {
    throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  }
  const v = r.result ? r.result.value : undefined;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch (e) { return v; }
}

export async function navigate(page, url, timeoutMs) {
  const r = await page.cdp.send('Page.navigate', { url }, 30000);
  if (r.errorText) throw new Error('导航失败: ' + r.errorText + '（' + url + '）');
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 45000)) {
    await sleep(150);
    let st;
    try { st = await evalJson(page, 'JSON.stringify({ h: location.href, r: document.readyState })', 10000); } catch (e) { continue; }
    if (st && st.h && st.h !== 'about:blank' && st.r !== 'loading') {
      return { href: st.h, ms: Date.now() - t0 };
    }
  }
  throw new Error('导航超时: ' + url);
}

// 判断当前页面是 已放行 / 挑战中 / 被拦截。
// opts.click = true 时，对交互式挑战尝试自动点击（CDP 注入可信鼠标事件）。
export async function waitForReady(page, timeoutMs, opts) {
  const o = opts || {};
  const t0 = Date.now();
  let challengeSeen = false;
  let last = null;
  let firstChallengeAt = 0;
  let lastClickAt = 0;
  let clickIdx = 0;
  // shell 的 Turnstile 初始化比完整 Chrome 慢，实测约 30s 才出现可点的复选框；
  // 完整 Chrome 仍是 1.2s 首点、2.2s 间隔。都可用参数覆盖，便于 A/B。
  const isShell = page.engine === 'shell';
  const maxClicks = o.click ? Number(o.maxClicks || (isShell ? 12 : 6)) : 0;
  const clickDelay = Number(o.clickDelayMs || (isShell ? 30000 : 1200));
  const clickInterval = Number(o.clickIntervalMs || (isShell ? 4000 : 2200));
  const clicks = [];
  let reloaded = false;
  const expr = 'JSON.stringify({ t: document.title || "", h: location.href || "", r: document.readyState || "", b: document.body ? document.body.innerText.slice(0, 400) : "" })';
  while (Date.now() - t0 < (timeoutMs || 90000)) {
    let st = null;
    try { st = await evalJson(page, expr, 15000); } catch (e) { st = null; }
    if (st && typeof st === 'object') {
      last = st;
      const title = st.t || '';
      const body = st.b || '';
      if (CHALLENGE_TITLE.test(title) || CHALLENGE_BODY.test(body)) {
        challengeSeen = true;
        if (!firstChallengeAt) firstChallengeAt = Date.now();
      } else if (BLOCK_TITLE.test(title) || BLOCK_BODY.test(body)) {
        return { state: 'blocked', title, href: st.h, waited_ms: Date.now() - t0, challenge_seen: challengeSeen, clicks, lastDoc: page.lastDoc };
      } else if (st.h && st.h !== 'about:blank' && (st.r === 'complete' || (st.r === 'interactive' && Date.now() - t0 > 3000))) {
        await sleep(250);
        const turnstile = await waitForEmbeddedWidget(page, Math.max(1000, (timeoutMs || 90000) - (Date.now() - t0)), o);
        return { state: 'solved', title, href: st.h, waited_ms: Date.now() - t0, challenge_seen: challengeSeen, clicks, lastDoc: page.lastDoc, turnstile };
      }
    }
    // 交互式挑战：停留超过 clickDelay 就点一次，策略轮换，间隔 clickInterval。
    // 不要用页面文案判断“可点”：Turnstile 在 iframe 内渲染复选框时，顶层正文仍可能是
    // "Verifying you are human"，按文案拦住会导致一次都不点。是否点空由坐标兜底。
    if (challengeSeen && maxClicks && clicks.length < maxClicks &&
        Date.now() - firstChallengeAt > clickDelay && Date.now() - lastClickAt > clickInterval) {
      lastClickAt = Date.now();
      let c;
      try { c = await clickChallenge(page, clickIdx++); } catch (e) { c = { ok: false, error: String((e && e.message) || e) }; }
      c.at = Date.now();
      if (o.onClick) { try { o.onClick(c); } catch (e) {} }
      clicks.push(c);
    }
    // shell 上实测：Turnstile 已经种下 cf_clearance，但页面有时停在挑战页不跳转。
    // 这张票其实是有效的（curl h1.1/h2 都 200）；带票重载一次即可进业务页。
    if (isShell && challengeSeen && !reloaded && Date.now() - firstChallengeAt > 3000) {
      let hasClearance = false;
      try {
        const cs = await getCookies(page);
        hasClearance = cs.some((c) => c.name === 'cf_clearance');
      } catch (e) {}
      if (hasClearance) {
        reloaded = true;
        try { await page.cdp.send('Page.reload', {}, 15000); } catch (e) {}
        await sleep(1000);
      }
    }
    await sleep(500);
  }
  return {
    state: 'challenged',
    title: last ? last.t : '',
    href: last ? last.h : '',
    waited_ms: Date.now() - t0,
    challenge_seen: challengeSeen,
    clicks,
    lastDoc: page.lastDoc,
  };
}

// 嵌入型 Turnstile：页面加载后 widget 才创建 iframe 的场景。autoAttach 在导航前就打开，
// 只要页面还活着，iframe 会在文档起点被补丁；这里负责等 token。
// auto：只等待（保持旧行为，默认仅 shell）。
// managed：等待 + 定向点击 widget + shell 上补一次 reload（对应手动验证过的方案）。
// off：不等待（--no-widget 的别名）。
const WIDGET_EXPR = "JSON.stringify((() => { const sel = '.cf-turnstile, [data-sitekey], input[name=\"cf-turnstile-response\"], iframe[src*=\"challenges.cloudflare.com\"]'; const el = document.querySelector(sel); const input = document.querySelector('input[name=\"cf-turnstile-response\"]'); return { present: !!el, token_len: input && input.value ? input.value.length : 0, sitekey: el && el.getAttribute ? (el.getAttribute('data-sitekey') || '') : '' }; })())";

async function waitForEmbeddedWidget(page, timeoutMs, opts) {
  const o = opts || {};
  const mode = o.widgetMode || (o.widget === false ? 'off' : 'auto');
  if (mode === 'off') return null;
  // 完整 Chrome 默认不自动延长等待；显式 --widget managed 时才介入。
  if (mode === 'auto' && page.engine !== 'shell') return null;
  const defaultBudget = mode === 'managed' ? 30000 : 15000;
  const budget = Math.max(0, Math.min(Number(o.widgetTimeoutMs || defaultBudget), Number(timeoutMs || defaultBudget)));
  const t0 = Date.now();
  let last = { present: false, token_len: 0, sitekey: '' };
  const clicks = [];
  let reloads = 0;
  let reloadTried = false;
  let lastClickAt = 0;
  while (Date.now() - t0 < budget) {
    try {
      const st = await evalJson(page, WIDGET_EXPR, 5000);
      if (st && typeof st === 'object') last = st;
    } catch (e) {}
    if (last.token_len > 0) {
      return {
        mode, present: true, token_len: last.token_len, sitekey: last.sitekey || '',
        waited_ms: Date.now() - t0, timed_out: false, clicks, reloads,
      };
    }
    // 页面上根本没有 Turnstile 标记时不要无谓拖慢；给异步注入留 2.5s 窗口。
    if (!last.present && Date.now() - t0 > 2500) {
      return {
        mode, present: false, token_len: 0, sitekey: '', waited_ms: Date.now() - t0,
        timed_out: false, clicks, reloads, reason: 'widget_not_found',
      };
    }
    const elapsed = Date.now() - t0;
    if (mode === 'managed') {
      // shell 上补一次 reload：让 Turnstile iframe 在补丁已生效的文档里重新初始化。
      // 这正是手动验证里“直接点击 Verification failed，补丁 + reload 后 Success”的收尾。
      if (page.engine === 'shell' && !reloadTried && last.present && elapsed > 2000) {
        reloadTried = true;
        reloads++;
        try { await page.cdp.send('Page.reload', {}, 15000); } catch (e) {}
        await sleep(1500);
        continue;
      }
      // reload 后再等一小段时间；仍无 token 才点 widget，最多 2 次。
      const readyAt = page.engine === 'shell' ? 4500 : 3000;
      if (last.present && elapsed > readyAt && clicks.length < 2 && Date.now() - lastClickAt > 2500) {
        lastClickAt = Date.now();
        let c;
        try { c = await clickEmbeddedWidget(page, clicks.length); } catch (e) {
          c = { ok: false, reason: String((e && e.message) || e) };
        }
        c.at = Date.now();
        clicks.push(c);
        await sleep(1200);
        continue;
      }
    }
    await sleep(500);
  }
  return {
    mode, present: !!last.present, token_len: last.token_len || 0, sitekey: last.sitekey || '',
    waited_ms: Date.now() - t0, timed_out: !!(last.present && !last.token_len), clicks, reloads,
    reason: last.present ? 'token_not_issued' : 'widget_not_found',
  };
}
// 把 Chrome 窗口挪到屏幕上或屏幕外（对复用中的 Chrome 同样生效）。
export async function setWindowVisible(page, visible) {
  try {
    const w = await page.cdp.send('Browser.getWindowForTarget', { targetId: page.targetId }, 8000);
    const windowId = w && w.windowId;
    if (!windowId) return { ok: false, reason: '拿不到 windowId' };
    await page.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }, 8000);
    const bounds = visible
      ? { left: 120, top: 120, width: 1280, height: 900 }
      : { left: -2000, top: -2000 };
    await page.cdp.send('Browser.setWindowBounds', { windowId, bounds }, 8000);
    return { ok: true, windowId, visible: !!visible };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

// 找 Cloudflare / Turnstile 的交互控件，算一个可点的坐标。
// 新版挑战页把 iframe 放在 closed shadow root 里，普通 querySelectorAll 看不见，
// 所以主路径用 CDP 的 DOM.getDocument({pierce:true}) 穿透阴影树。
const TURNSTILE_SRC = /challenges\.cloudflare\.com|challenge-platform|turnstile/i;

async function domScan(page) {
  const found = [];
  let doc;
  try {
    doc = await page.cdp.send('DOM.getDocument', { depth: -1, pierce: true }, 20000);
  } catch (e) {
    return found;
  }
  const stack = [doc.root];
  while (stack.length) {
    const n = stack.pop();
    if (!n) continue;
    const name = String(n.nodeName || '').toUpperCase();
    const attrs = n.attributes || [];
    const attrStr = attrs.join(' ');
    let src = '';
    for (let i = 0; i + 1 < attrs.length; i += 2) {
      if (String(attrs[i]).toLowerCase() === 'src') { src = String(attrs[i + 1] || ''); break; }
    }
    if (name === 'IFRAME' && TURNSTILE_SRC.test(attrStr)) {
      found.push({ backendNodeId: n.backendNodeId, label: 'iframe:turnstile', src });
    }
    const kids = n.children || [];
    for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
    const shadows = n.shadowRoots || [];
    for (let i = 0; i < shadows.length; i++) stack.push(shadows[i]);
  }
  return found;
}

const FIND_CLICK_TARGET = 'JSON.stringify((() => {' +
  'const out = []; const seen = new Set();' +
  'const rectOf = (el, label) => {' +
  '  if (!el || seen.has(el)) return; seen.add(el);' +
  '  const r = el.getBoundingClientRect();' +
  '  if (!r || r.width < 5 || r.height < 5) return;' +
  '  if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return;' +
  '  out.push({ label, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });' +
  '};' +
  'for (const f of document.querySelectorAll("iframe")) {' +
  '  const src = String(f.src || "") + " " + String(f.getAttribute("src") || "");' +
  '  if (/challenges\\.cloudflare\\.com|challenge-platform|turnstile/i.test(src)) rectOf(f, "iframe:turnstile");' +
  '}' +
  'for (const e of document.querySelectorAll("[class*=turnstile],[id*=turnstile],.cf-turnstile,[class*=cb-lb],[id*=challenge-stage],[class*=challenge-stage]")) {' +
  '  rectOf(e, "el:" + String(e.id || e.className || e.tagName).slice(0, 40));' +
  '}' +
  'return out.slice(0, 8);' +
  '})())';

export async function findClickTargets(page) {
  const rects = [];
  const nodes = await domScan(page);
  for (let i = 0; i < nodes.length && i < 4; i++) {
    try {
      const bm = await page.cdp.send('DOM.getBoxModel', { backendNodeId: nodes[i].backendNodeId }, 8000);
      const q = bm && bm.model && bm.model.content;
      if (!q || q.length < 8) continue;
      const x = Math.round(q[0]);
      const y = Math.round(q[1]);
      const w = Math.round(q[2] - q[0]);
      const h = Math.round(q[5] - q[1]);
      if (w >= 5 && h >= 5) rects.push({ label: nodes[i].label, x, y, w, h });
    } catch (e) { /* 忽略单个节点的取模失败 */ }
  }
  if (rects.length) return rects;
  try {
    const v = await evalJson(page, FIND_CLICK_TARGET, 8000);
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}

// 只找嵌入式 Turnstile 的 iframe，不碰页面级 challenge。
// 页面级 challenge 的 URL 通常是 .../challenge-platform/h/b/orchestrate/...；
// 嵌入式 widget 的 URL 里带 /turnstile/。两者都来自 challenges.cloudflare.com。
const FIND_WIDGET_TARGET = 'JSON.stringify((() => {' +
  'const out = [];' +
  'for (const f of document.querySelectorAll("iframe")) {' +
  '  const src = String(f.src || "") + " " + String(f.getAttribute("src") || "");' +
  '  if (!/challenges\.cloudflare\.com/i.test(src) || !/\/turnstile\//i.test(src)) continue;' +
  '  const r = f.getBoundingClientRect();' +
  '  if (!r || r.width < 5 || r.height < 5) continue;' +
  '  if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;' +
  '  out.push({ label: "iframe:turnstile", x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), src });' +
  '}' +
  'return out.slice(0, 4);' +
  '})())';

async function findWidgetTarget(page) {
  const nodes = await domScan(page);
  for (const n of nodes) {
    if (!/challenges\.cloudflare\.com/i.test(n.src || '') || !/\/turnstile\//i.test(n.src || '')) continue;
    try {
      const bm = await page.cdp.send('DOM.getBoxModel', { backendNodeId: n.backendNodeId }, 8000);
      const q = bm && bm.model && bm.model.content;
      if (!q || q.length < 8) continue;
      const x = Math.round(q[0]);
      const y = Math.round(q[1]);
      const w = Math.round(q[2] - q[0]);
      const h = Math.round(q[5] - q[1]);
      if (w >= 5 && h >= 5) return { label: 'iframe:turnstile', x, y, w, h, src: n.src };
    } catch (e) { /* 继续找下一个 iframe */ }
  }
  try {
    const v = await evalJson(page, FIND_WIDGET_TARGET, 8000);
    return Array.isArray(v) && v.length ? v[0] : null;
  } catch (e) {
    return null;
  }
}

async function mouse(page, type, x, y, extra) {
  await page.cdp.send('Input.dispatchMouseEvent', Object.assign({ type, x, y }, extra || {}), 8000);
}

// 一次带轨迹的点击。strategy 轮换：复选框位置 → 控件中心。
async function clickTarget(page, pick, attempt) {
  const idx = Number(attempt || 0);
  const strategies = ['checkbox', 'center', 'center'];
  const strategy = strategies[idx % strategies.length];
  let cx;
  let cy;
  if (strategy === 'checkbox' && pick.w >= 180) {
    // Turnstile 的复选框在 iframe 左上角约 (30, 32)，不是垂直居中；iframe 较高时
    // 点 h/2 会落到空白区。这里与已实测通过的实验驱动保持一致。
    cx = pick.x + Math.min(30, Math.round(pick.w / 2));
    cy = pick.y + Math.min(32, Math.round(pick.h / 2));
  } else {
    cx = pick.x + Math.round(pick.w / 2);
    cy = pick.y + Math.round(pick.h / 2);
  }
  try {
    await mouse(page, 'mouseMoved', cx - 42, cy - 26, { button: 'none', buttons: 0 });
    await sleep(70);
    await mouse(page, 'mouseMoved', cx - 19, cy - 11, { button: 'none', buttons: 0 });
    await sleep(80);
    await mouse(page, 'mouseMoved', cx - 6, cy - 3, { button: 'none', buttons: 0 });
    await sleep(90);
    await mouse(page, 'mouseMoved', cx, cy, { button: 'none', buttons: 0 });
    await sleep(120);
    await mouse(page, 'mousePressed', cx, cy, { button: 'left', buttons: 1, clickCount: 1 });
    await sleep(70 + Math.round(Math.random() * 60));
    await mouse(page, 'mouseReleased', cx, cy, { button: 'left', buttons: 0, clickCount: 1 });
    return { ok: true, strategy, x: cx, y: cy, target: pick.label, rect: { x: pick.x, y: pick.y, w: pick.w, h: pick.h } };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e), strategy, x: cx, y: cy };
  }
}

// 页面级挑战：保持原有行为，目标由 findClickTargets 选。
export async function clickChallenge(page, attempt) {
  const targets = await findClickTargets(page);
  if (!targets.length) return { ok: false, reason: '没找到挑战控件', targets: 0 };
  const r = await clickTarget(page, targets[0], attempt);
  r.targets = targets.length;
  return r;
}

// 嵌入式 Turnstile：只点 /turnstile/ 的 iframe，避免误点页面级 challenge。
async function clickEmbeddedWidget(page, attempt) {
  const pick = await findWidgetTarget(page);
  if (!pick) return { ok: false, reason: '没找到嵌入式 Turnstile iframe', targets: 0 };
  return clickTarget(page, pick, attempt);
}

export async function getCookies(page) {
  const r = await page.cdp.send('Network.getAllCookies', {}, 15000);
  return (r && r.cookies) || [];
}

export async function setCookies(page, pairs, url) {
  const out = { set: 0, failed: [] };
  for (const c of pairs) {
    try {
      const r = await page.cdp.send('Network.setCookie', { name: c.name, value: c.value, url, path: '/' }, 8000);
      if (r && r.success) out.set++;
      else out.failed.push(c.name);
    } catch (e) {
      out.failed.push(c.name);
    }
  }
  return out;
}

export async function screenshot(page, filePath) {
  const r = await page.cdp.send('Page.captureScreenshot', { format: 'png' }, 15000);
  if (!r || !r.data) return false;
  fs.writeFileSync(filePath, Buffer.from(r.data, 'base64'), { mode: 0o600 });
  try { fs.chmodSync(filePath, 0o600); } catch (e) {}
  return true;
}

// 在页面上下文里发真实请求：TLS/HTTP2/Client Hints 都由 Chrome 自己带。
export async function performFetch(page, spec) {
  const extraHeaders = {};
  const fetchHeaders = {};
  const dropped = [];
  const notes = [];
  for (const h of spec.headers || []) {
    const n = String(h.name || '').toLowerCase();
    if (!n) continue;
    if (n === 'referer' || n === 'origin' || n === 'user-agent') {
      extraHeaders[h.name] = h.value;
      continue;
    }
    if (FORBIDDEN.has(n)) {
      dropped.push(n);
      continue;
    }
    if (fetchHeaders[n] !== undefined) {
      notes.push('请求头 ' + n + ' 重复，fetch 只保留最后一个值');
    }
    fetchHeaders[n] = h.value;
  }

  const hasExtra = Object.keys(extraHeaders).length > 0;
  if (hasExtra) {
    await page.cdp.send('Network.setExtraHTTPHeaders', { headers: extraHeaders }, 10000);
  }

  let bodyExpr = '';
  if (spec.bodyB64) {
    bodyExpr = 'opts.body = Uint8Array.from(atob(' + JSON.stringify(spec.bodyB64) + '), (c) => c.charCodeAt(0));';
  } else if (spec.bodyText !== null && spec.bodyText !== undefined) {
    bodyExpr = 'opts.body = ' + JSON.stringify(spec.bodyText) + ';';
  }

  const maxBody = Number(spec.maxBody || 2097152);
  const expr = '(async () => {' +
    'const opts = { method: ' + JSON.stringify(spec.method) +
    ', headers: ' + JSON.stringify(fetchHeaders) +
    ', credentials: "include", redirect: "follow", cache: "no-store" };' +
    bodyExpr +
    'const ctrl = new AbortController();' +
    'const timer = setTimeout(() => ctrl.abort(), ' + Number(spec.timeoutMs || 30000) + ');' +
    'opts.signal = ctrl.signal;' +
    'let resp;' +
    'try { resp = await fetch(' + JSON.stringify(spec.url) + ', opts); } catch (e) { clearTimeout(timer); return JSON.stringify({ error: "fetch 失败: " + String((e && e.message) || e) }); }' +
    'clearTimeout(timer);' +
    'try {' +
    '  const headers = {};' +
    '  resp.headers.forEach((v, k) => { headers[k] = v; });' +
    '  const ct = headers["content-type"] || "";' +
    '  const textual = !ct || /text|json|xml|javascript|html|css|csv|urlencoded|graphql/.test(ct);' +
    '  let body = "", b64 = false, truncated = false, size = 0, byteSize = 0;' +
    '  const cap = ' + maxBody + ';' +
    '  if (textual) {' +
    '    const chunks = []; let total = 0; let over = false;' +
    '    const reader = resp.body && typeof resp.body.getReader === "function" ? resp.body.getReader() : null;' +
    '    if (reader) {' +
    '      while (true) {' +
    '        const rr = await reader.read();' +
    '        if (rr.done) break;' +
    '        const v = rr.value;' +
    '        const remain = cap - total;' +
    '        if (remain <= 0) { over = true; break; }' +
    '        if (v.length > remain) { chunks.push(v.subarray(0, remain)); total += remain; over = true; break; }' +
    '        chunks.push(v); total += v.length;' +
    '      }' +
    '      if (over) { try { await reader.cancel(); } catch (e) {} }' +
    '    } else {' +
    '      const full = new Uint8Array(await resp.arrayBuffer());' +
    '      total = Math.min(full.length, cap);' +
    '      over = full.length > cap;' +
    '      chunks.push(full.subarray(0, total));' +
    '    }' +
    '    const bodyBuf = new Uint8Array(total); let off = 0;' +
    '    for (const c of chunks) { bodyBuf.set(c, off); off += c.length; }' +
    '    byteSize = total; truncated = over; size = total;' +
    '    let charset = "utf-8";' +
    '    const ci = ct.toLowerCase().indexOf("charset=");' +
    '    if (ci >= 0) charset = ct.slice(ci + 8).split(";")[0].trim().replace(/"/g, "");' +
    '    try { body = new TextDecoder(charset).decode(bodyBuf); } catch (e) { body = new TextDecoder("utf-8").decode(bodyBuf); }' +
    '  }' +
    '  else {' +
    '    const buf = new Uint8Array(await resp.arrayBuffer()); size = buf.length; byteSize = buf.length;' +
    '    const use = buf.length > cap ? buf.subarray(0, cap) : buf;' +
    '    truncated = buf.length > cap;' +
    '    let s = "";' +
    '    for (let i = 0; i < use.length; i += 8192) { s += String.fromCharCode.apply(null, Array.from(use.subarray(i, i + 8192))); }' +
    '    body = btoa(s); b64 = true;' +
    '  }' +
    '  return JSON.stringify({ status: resp.status, statusText: resp.statusText, url: resp.url, redirected: resp.redirected, headers, body, b64, truncated, size, byteSize });' +
    '} catch (e) { return JSON.stringify({ error: "读取响应体失败: " + String((e && e.message) || e) }); }' +
    '})()';

  let data;
  try {
    data = await evalJson(page, expr, Number(spec.timeoutMs || 30000) + 10000);
  } finally {
    if (hasExtra) {
      try { await page.cdp.send('Network.setExtraHTTPHeaders', { headers: {} }, 10000); } catch (e) {}
    }
  }
  if (!data || typeof data !== 'object') {
    return { error: '页面返回异常: ' + String(data).slice(0, 200), dropped, notes };
  }
  data.dropped = dropped;
  data.notes = notes;
  return data;
}
