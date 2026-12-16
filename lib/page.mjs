// 标签页操作：导航、等解盾、页面内 fetch、Cookie、截图。
import fs from 'node:fs';
import { CDP, listPages } from './browser.mjs';
import { STEALTH_SOURCE, buildShellIdentity } from './stealth.mjs';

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

// Turnstile iframe 的 UA 覆盖参数。acceptLanguage 必须保持 'en-US'：
// 0.11.3 曾改成 'en-US,en'，导致真实 CF 挑战失败（bleepingcomputer 60s challenged，0.11.2 通过）。
export function iframeUaOverride(identity) {
  return {
    userAgent: identity.ua,
    acceptLanguage: 'en-US',
    platform: (identity && identity.navigatorPlatform) || 'MacIntel',
    userAgentMetadata: identity.iframeMeta,
  };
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
      await page.cdp.send('Emulation.setUserAgentOverride', iframeUaOverride(identity), 8000, sid);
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
    platform: identity.navigatorPlatform || 'MacIntel',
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

// 可选：过盾/抓取页面时不加载图片、CSS、字体、音视频（--disable-media）。
// 按资源类型用 Fetch 域拦截（不是按 URL 后缀），不会误伤业务 fetch/接口。
const MEDIA_RESOURCE_TYPES = ['Image', 'Stylesheet', 'Font', 'Media'];
export async function enableMediaBlocking(page) {
  page.mediaBlocked = true;
  page.cdp.on('Fetch.requestPaused', (p) => {
    if (!p || !p.requestId) return;
    page.cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, 5000).catch(() => {
      page.cdp.send('Fetch.continueRequest', { requestId: p.requestId }, 5000).catch(() => {});
    });
  });
  try {
    await page.cdp.send('Fetch.enable', {
      patterns: MEDIA_RESOURCE_TYPES.map((resourceType) => ({ resourceType, requestStage: 'Request' })),
    }, 8000);
  } catch (e) {
    page.mediaError = String((e && e.message) || e);
  }
}

// 只使用 chromium-headless-shell：复用启动时自带的 page（PUT /json/new 会挂住）。
export async function openPage(chromeOrPort, opts) {
  const o = opts || {};
  const chrome = (chromeOrPort && typeof chromeOrPort === 'object')
    ? chromeOrPort
    : { port: Number(chromeOrPort) };
  const pages = await listPages(chrome.port);
  const target = pages.find((p) => p.type === 'page') || pages[0];
  if (!target || !target.webSocketDebuggerUrl) {
    throw new Error('chromium-headless-shell 没有可用 page target（/json/list 为空）');
  }
  const cdp = await CDP.connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  // 不调用 Runtime.enable：它会触发对被检页的 console.debug 注入，是 Turnstile 识别 CDP 的经典信号。
  // Runtime.evaluate 不需要 enable 也能用。
  await cdp.send('Network.enable');
  const page = { port: chrome.port, targetId: target.id, cdp, lastDoc: null, docs: [], chrome };
  await setupShellPage(page, chrome);
  if (o.disableMedia) await enableMediaBlocking(page);
  else { try { await cdp.send('Fetch.disable', {}, 5000); } catch (e) {} }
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
  // page 会留给下一次复用；注入脚本必须移除，否则每次 fetch 都会再挂一份，
  // 多次复用后补丁函数层层包裹，既浪费又可能改变 toString 行为。
  if (page.scriptId) {
    try { await page.cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: page.scriptId }, 5000); } catch (e) {}
    page.scriptId = null;
  }
  if (page.mediaBlocked) {
    try { await page.cdp.send('Fetch.disable', {}, 5000); } catch (e) {}
    page.mediaBlocked = false;
  }
  try { page.cdp.close(); } catch (e) {}
  // 不关闭 target：shell 上关闭 page 会挂住；导航会重置文档。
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
  // 先记录旧文档 href：Page.navigate 返回后、新文档提交前，Runtime.evaluate 仍可能读到旧文档
  // （旧文档 readyState=complete），直接放行会把上一页当成新页面。
  let before = '';
  try { before = await evalJson(page, 'location.href', 5000); } catch (e) {}
  let want = url;
  try { want = new URL(url).href; } catch (e) {}
  const r = await page.cdp.send('Page.navigate', { url }, 30000);
  if (r.errorText) throw new Error('导航失败: ' + r.errorText + '（' + url + '）');
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 45000)) {
    await sleep(150);
    let st;
    try { st = await evalJson(page, 'JSON.stringify({ h: location.href, r: document.readyState })', 10000); } catch (e) { continue; }
    if (st && st.h && st.h !== 'about:blank' && st.r !== 'loading' && (st.h === want || st.h !== before)) {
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
  // FlareSolverr 风格键盘点击：不用坐标；先等 10s 让自动过站点自己完成，
  // 只有确认 Turnstile iframe / Verify 按钮真的出现后才开始点。
  const maxClicks = o.click ? Number(o.maxClicks || 12) : 0;
  const clickDelay = Number(o.clickDelayMs || 10000);
  const clickInterval = Number(o.clickIntervalMs || 6000);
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
    // 交互式挑战：停留超过 clickDelay 后，先确认 Turnstile 控件真的出现，再按键盘序列尝试
    // （Tab×N + Space + 按钮点击）；没出现就不点，让自动过站点自己完成。
    // 页面级 Tab 次数用 --page-tabs（默认 1），与嵌入 widget 的 --widget-tabs 分开。
    if (challengeSeen && maxClicks && clicks.length < maxClicks &&
        Date.now() - firstChallengeAt > clickDelay && Date.now() - lastClickAt > clickInterval) {
      const widget = await findTurnstileWidget(page);
      if (widget.present) {
        lastClickAt = Date.now();
        let c;
        try {
          c = o.pageTabs === 'auto'
            ? await clickChallenge(page, clickIdx++, 'auto', { fallbackTabs: 1 })
            : await clickChallenge(page, clickIdx++, o.pageTabs);
        } catch (e) { c = { ok: false, error: String((e && e.message) || e) }; }
        c.at = Date.now();
        c.widget = widget.via;
        if (o.onClick) { try { o.onClick(c); } catch (e) {} }
        clicks.push(c);
      }
    }
    // shell 上实测：Turnstile 已经种下 cf_clearance，但页面有时停在挑战页不跳转。
    // 这张票其实是有效的（curl h1.1/h2 都 200）；带票重载一次即可进业务页。
    if (challengeSeen && !reloaded && Date.now() - firstChallengeAt > 3000) {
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
// auto：只等待（默认）。
// managed：等待；只有显式给了 --widget-tabs 才在宽限后点击（避免自动递增在登录页乱点输入框）。
// off：不等待（--no-widget 的别名）。
// 注意：token 值只存到 page.turnstileToken 供 --turnstile-out 落盘，不进 stdout/日志。
const WIDGET_EXPR = "JSON.stringify((() => { const sel = '.cf-turnstile, [data-sitekey], input[name=\"cf-turnstile-response\"], iframe[src*=\"challenges.cloudflare.com\"]'; const el = document.querySelector(sel); const input = document.querySelector('input[name=\"cf-turnstile-response\"]'); return { present: !!el, token_len: input && input.value ? input.value.length : 0, token: input && input.value ? input.value : '', sitekey: el && el.getAttribute ? (el.getAttribute('data-sitekey') || '') : '' }; })())";

async function waitForEmbeddedWidget(page, timeoutMs, opts) {
  const o = opts || {};
  const mode = o.widgetMode || (o.widget === false ? 'off' : 'auto');
  if (mode === 'off') return null;
  const defaultBudget = mode === 'managed' ? 30000 : 15000;
  const budget = Math.max(0, Math.min(Number(o.widgetTimeoutMs || defaultBudget), Number(timeoutMs || defaultBudget)));
  const t0 = Date.now();
  let last = { present: false, token_len: 0, token: '', sitekey: '' };
  const clicks = [];
  let reloads = 0;
  let lastClickAt = 0;
  while (Date.now() - t0 < budget) {
    try {
      const st = await evalJson(page, WIDGET_EXPR, 5000);
      if (st && typeof st === 'object') last = st;
    } catch (e) {}
    if (last.token_len > 0) {
      // token 值仅留在 page 上供 --turnstile-out 写文件；返回体仍只给 token_len。
      page.turnstileToken = last.token || '';
      page.turnstileSitekey = last.sitekey || '';
      try { page.turnstileUa = await evalJson(page, 'navigator.userAgent', 5000); } catch (e) { page.turnstileUa = (page.identity && page.identity.ua) || null; }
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
      // 先留 3s 宽限等 token 自动出现（OOPIF 已补丁时通常 1–2s 自动签发）。
      // 之后：显式 --widget-tabs N → 固定 Tab 次数；--widget-tabs auto 或未填 → 自动找 Turnstile host
      //（只聚焦不盲点；找不到控件就不点，避免旧版自动递增点到用户名输入框）。
      const auto = o.widgetTabs === 'auto' || o.widgetTabs === undefined || o.widgetTabs === null;
      const fixed = Number(o.widgetTabs);
      const canClick = auto || (Number.isFinite(fixed) && fixed > 0);
      const readyAt = 3000;
      const maxWidgetClicks = Number(o.maxClicks || 6);
      if (canClick && last.present && elapsed > readyAt && clicks.length < maxWidgetClicks && Date.now() - lastClickAt > 2000) {
        lastClickAt = Date.now();
        let c;
        try {
          c = auto
            ? await clickChallenge(page, clicks.length, 'auto', {})
            : await clickChallenge(page, clicks.length, Math.round(fixed));
        } catch (e) {
          c = { ok: false, reason: String((e && e.message) || e) };
        }
        if (c && c.skipped) {
          // 找不到可聚焦的 Turnstile 控件：不做盲点，继续等 token / 下次再探测。
          await sleep(400);
          continue;
        }
        c.at = Date.now();
        clicks.push(c);
        await sleep(600);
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
// FlareSolverr 风格的“键盘过盾”：
// 聚焦到页面顶部 → Tab × tabs → Space；再尝试点击页面上的 "Verify you are human" 按钮。
// 不依赖 iframe 坐标，页面布局变化时比坐标点击更稳。
const RESET_FOCUS_EXPR = 'JSON.stringify((() => { try { let el = document.getElementById("__ocf_focus_helper"); if (el) el.remove(); el = document.createElement("button"); el.id = "__ocf_focus_helper"; el.type = "button"; el.setAttribute("aria-hidden", "true"); el.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;pointer-events:none;"; (document.body || document.documentElement).prepend(el); el.focus(); return { ok: document.activeElement === el }; } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } })())';
const FIND_VERIFY_BUTTON = 'JSON.stringify((() => { let el = null; for (const b of document.querySelectorAll("input[type=button], input[type=submit], button, a")) { const t = String(b.value || b.textContent || "").trim(); if (/^verify you are human$/i.test(t)) { el = b; break; } } if (!el) return null; const r = el.getBoundingClientRect(); if (!r || r.width < 2 || r.height < 2) return null; return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text: String(el.value || el.textContent || "").trim().slice(0, 60) }; })())';
const REMOVE_HELPER_EXPR = 'JSON.stringify((() => { const el = document.getElementById("__ocf_focus_helper"); if (el) el.remove(); return { ok: !el }; })())';
const FOCUS_EXPR = 'JSON.stringify((() => { const a = document.activeElement; if (!a) return null; const tag = String(a.tagName || "").toUpperCase(); const frame = tag === "IFRAME" || tag === "FRAME"; const r = a.getBoundingClientRect(); return { tag, id: a.id || "", cls: String(a.className || "").slice(0, 100), type: a.type || "", name: a.name || "", src: frame ? String(a.src || "").slice(0, 120) : "", text: String(a.value || a.textContent || "").trim().slice(0, 40), outer: String(a.outerHTML || "").slice(0, 220), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], inShadow: !!(a.getRootNode && a.getRootNode() !== document), scroll: Math.round(window.scrollY || 0), title: document.title, iframes: [...document.querySelectorAll("iframe")].map(x => String(x.src || "").slice(0, 100)) }; })())';

async function resetFocusTop(page) {
  try { return await evalJson(page, RESET_FOCUS_EXPR, 8000); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

async function findVerifyButton(page) {
  try { return await evalJson(page, FIND_VERIFY_BUTTON, 8000); } catch (e) { return null; }
}

async function focusedInfo(page) {
  try { return await evalJson(page, FOCUS_EXPR, 5000); } catch (e) { return null; }
}

// 点击前确认 Turnstile 控件真的出现了。
// CF 挑战页的 iframe 在 closed shadow root 里，页面 JS 看不到；所以 JS 检查 + CDP pierce 双路。
// 只认 iframe（含 /turnstile/）或 "Verify you are human" 按钮，不认普通 div，避免自动过站点被误点。
const TURNSTILE_SRC = /challenges\.cloudflare\.com|challenge-platform|turnstile/i;
const WIDGET_GATE_EXPR = 'JSON.stringify((() => { const frames = [...document.querySelectorAll("iframe")].filter(f => /challenges\.cloudflare\.com|challenge-platform|turnstile/i.test(String(f.src || ""))); let button = null; for (const b of document.querySelectorAll("input[type=button], input[type=submit], button, a")) { const t = String(b.value || b.textContent || "").trim(); if (/^verify you are human$/i.test(t)) { button = t; break; } } return { jsIframes: frames.length, button }; })())';

async function findTurnstileWidget(page) {
  try {
    const st = await evalJson(page, WIDGET_GATE_EXPR, 8000);
    if (st && st.jsIframes > 0) return { present: true, via: 'js-iframe' };
    if (st && st.button) return { present: true, via: 'verify-button' };
  } catch (e) {}
  try {
    const doc = await page.cdp.send('DOM.getDocument', { depth: -1, pierce: true }, 15000);
    const stack = [doc.root];
    while (stack.length) {
      const n = stack.pop();
      if (!n) continue;
      if (String(n.nodeName || '').toUpperCase() === 'IFRAME') {
        const attrs = {};
        for (let i = 0; i < (n.attributes || []).length; i += 2) attrs[n.attributes[i]] = n.attributes[i + 1];
        if (TURNSTILE_SRC.test(String(attrs.src || ''))) {
          let visible = false;
          try {
            const bm = await page.cdp.send('DOM.getBoxModel', { backendNodeId: n.backendNodeId }, 8000);
            const q = bm.model.content;
            visible = (q[2] - q[0]) > 2 && (q[5] - q[1]) > 2;
          } catch (e) { visible = false; }
          if (visible) return { present: true, via: 'cdp-iframe', src: String(attrs.src || '').slice(0, 120) };
        }
      }
      if (n.children) for (const c of n.children) stack.push(c);
      if (n.shadowRoots) for (const r of n.shadowRoots) stack.push(r);
      if (n.contentDocument) stack.push(n.contentDocument);
    }
  } catch (e) {}
  return { present: false };
}

// 自动找 Tab 顺序：先收集 Turnstile 控件（iframe / 可见 host / Verify 按钮）的屏幕矩形，
// 再在焦点扫描时判断当前焦点是否落在这个矩形上（只聚焦、不盲按 Space）。
const FOCUS_TARGETS_EXPR = 'JSON.stringify((() => { const out = []; const add = (el) => { const r = el.getBoundingClientRect(); if (r && r.width >= 4 && r.height >= 4) out.push([Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]); }; for (const f of document.querySelectorAll("iframe")) { if (/challenges\.cloudflare\.com|challenge-platform|turnstile/i.test(String(f.src || ""))) add(f); } for (const b of document.querySelectorAll("input[type=button], input[type=submit], button, a")) { const t = String(b.value || b.textContent || "").trim(); if (/^verify you are human$/i.test(t)) { add(b); break; } } return { rects: out }; })())';

async function findTurnstileTargets(page) {
  const rects = [];
  const add = (r) => { if (Array.isArray(r) && r.length === 4 && r[2] >= 4 && r[3] >= 4) rects.push(r); };
  try {
    const js = await evalJson(page, FOCUS_TARGETS_EXPR, 8000);
    if (js && Array.isArray(js.rects)) js.rects.forEach(add);
  } catch (e) {}
  try {
    const doc = await page.cdp.send('DOM.getDocument', { depth: -1, pierce: true }, 15000);
    const stack = [{ node: doc.root, host: null }];
    while (stack.length) {
      const { node: n, host } = stack.pop();
      if (!n) continue;
      const nextHost = (n.shadowRoots && n.shadowRoots.length) || n.contentDocument ? n : host;
      if (String(n.nodeName || '').toUpperCase() === 'IFRAME') {
        const attrs = {};
        for (let i = 0; i < (n.attributes || []).length; i += 2) attrs[n.attributes[i]] = n.attributes[i + 1];
        if (TURNSTILE_SRC.test(String(attrs.src || ''))) {
          for (const bn of [n.backendNodeId, nextHost && nextHost.backendNodeId]) {
            if (!bn) continue;
            try {
              const bm = await page.cdp.send('DOM.getBoxModel', { backendNodeId: bn }, 8000);
              const q = bm.model.content;
              add([Math.round(q[0]), Math.round(q[1]), Math.round(q[2] - q[0]), Math.round(q[5] - q[1])]);
            } catch (e) {}
          }
        }
      }
      if (n.children) for (const c of n.children) stack.push({ node: c, host: nextHost });
      if (n.shadowRoots) for (const r of n.shadowRoots) stack.push({ node: r, host: nextHost });
      if (n.contentDocument) stack.push({ node: n.contentDocument, host: nextHost });
    }
  } catch (e) {}
  const out = [];
  for (const r of rects) {
    if (!out.some((o) => Math.abs(o[0] - r[0]) < 4 && Math.abs(o[1] - r[1]) < 4 && Math.abs(o[2] - r[2]) < 6 && Math.abs(o[3] - r[3]) < 6)) out.push(r);
  }
  return { rects: out };
}

function focusMatchesTargets(fi, targetInfo) {
  if (!fi) return false;
  if (fi.tag === 'IFRAME' && TURNSTILE_SRC.test(String(fi.src || ''))) return true;
  const r = fi.rect;
  if (!Array.isArray(r) || r.length !== 4 || r[2] < 4 || r[3] < 4) return false;
  const ax = r[0], ay = r[1], aw = r[2], ah = r[3];
  for (const t of (targetInfo && targetInfo.rects) || []) {
    const ix = Math.max(0, Math.min(ax + aw, t[0] + t[2]) - Math.max(ax, t[0]));
    const iy = Math.max(0, Math.min(ay + ah, t[1] + t[3]) - Math.max(ay, t[1]));
    const inter = ix * iy;
    const minArea = Math.min(aw * ah, t[2] * t[3]) || 1;
    if (inter / minArea >= 0.5) return true;
    const cx = ax + aw / 2, cy = ay + ah / 2, tx = t[0] + t[2] / 2, ty = t[1] + t[3] / 2;
    if (Math.abs(cx - tx) <= 20 && Math.abs(cy - ty) <= 20) return true;
  }
  return false;
}

async function keyEvent(page, type, key, code, vk, text) {
  const p = { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  if (text !== undefined) p.text = text;
  await page.cdp.send('Input.dispatchKeyEvent', p, 5000);
}

async function pressTab(page) {
  await keyEvent(page, 'rawKeyDown', 'Tab', 'Tab', 9);
  await keyEvent(page, 'keyUp', 'Tab', 'Tab', 9);
}

async function pressSpace(page) {
  await keyEvent(page, 'keyDown', ' ', 'Space', 32, ' ');
  await keyEvent(page, 'keyUp', ' ', 'Space', 32);
}

async function mouse(page, type, x, y, extra) {
  await page.cdp.send('Input.dispatchMouseEvent', Object.assign({ type, x, y }, extra || {}), 8000);
}

async function clickPoint(page, cx, cy) {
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
}

// 一次 FlareSolverr 风格点击：顶部聚焦 → Tab×tabs → Space → 尝试点 verify 按钮。
// tabs 为数字：固定 Tab 次数；tabs === 'auto'：先找 Turnstile 控件矩形，只 Tab 聚焦，
//   焦点落到控件上再 Space；找不到时若给了 opts.fallbackTabs 则回退固定次数，否则 skipped（不盲点）。
export async function clickChallenge(page, attempt, tabs, opts) {
  const o = opts || {};
  const res = { mode: 'keyboard' };
  let n = 1;
  let focusLog = [];
  try {
    if (tabs === 'auto') {
      res.auto_tabs = true;
      const targetInfo = await findTurnstileTargets(page);
      if (targetInfo.rects.length) {
        const f0 = await resetFocusTop(page);
        res.focus_reset = !!(f0 && f0.ok);
        const maxAuto = Number(o.maxAutoTabs || 30);
        let scanned = 0;
        let matched = null;
        for (let i = 1; i <= maxAuto; i++) {
          await pressTab(page);
          await sleep(70 + Math.round(Math.random() * 60));
          const fi = await focusedInfo(page);
          scanned = i;
          if (fi && focusMatchesTargets(fi, targetInfo)) { matched = fi; break; }
        }
        res.scanned = scanned;
        res.target_count = targetInfo.rects.length;
        if (matched) {
          focusLog.push(matched);
          n = scanned;
        } else if (o.fallbackTabs !== undefined && o.fallbackTabs !== null) {
          res.auto_fallback = true;
          res.auto_reason = 'focus_target_not_reached';
          n = Number(o.fallbackTabs) > 0 ? Math.round(Number(o.fallbackTabs)) : 1;
        } else {
          res.ok = false;
          res.skipped = true;
          res.reason = 'focus_target_not_reached';
          res.attempt = Number(attempt || 0);
          return res;
        }
      } else if (o.fallbackTabs !== undefined && o.fallbackTabs !== null) {
        res.auto_fallback = true;
        res.auto_reason = 'no_focus_target';
        n = Number(o.fallbackTabs) > 0 ? Math.round(Number(o.fallbackTabs)) : 1;
      } else {
        res.ok = false;
        res.skipped = true;
        res.reason = 'no_focus_target';
        res.attempt = Number(attempt || 0);
        return res;
      }
    } else {
      n = Number(tabs) > 0 ? Math.round(Number(tabs)) : 1;
    }
    res.tabs = n;
    if (!focusLog.length) {
      const f = await resetFocusTop(page);
      res.focus_reset = !!(f && f.ok);
      for (let i = 0; i < n; i++) {
        await pressTab(page);
        await sleep(100 + Math.round(Math.random() * 80));
        const fi = await focusedInfo(page);
        if (fi) focusLog.push(fi);
      }
    }
    res.focus = focusLog;
    res.space_focus = focusLog.length ? focusLog[focusLog.length - 1] : null;
    await sleep(1000 + Math.round(Math.random() * 400));
    await pressSpace(page);
    res.space = true;
    await sleep(300);
    const btn = await findVerifyButton(page);
    if (btn) {
      const cx = btn.x + Math.min(5, Math.round(btn.w / 2));
      const cy = btn.y + Math.min(7, Math.round(btn.h / 2));
      await clickPoint(page, cx, cy);
      res.button = { clicked: true, x: cx, y: cy, label: btn.text };
    }
    // 点击后只留短暂 settle，尽快回到 waitForReady 轮询（不再固定等 2s）；
    // 同时把注入的 helper 从 DOM 移除，避免残留。
    await sleep(300);
    try { await evalJson(page, REMOVE_HELPER_EXPR, 5000); } catch (e) {}
    res.ok = true;
    res.attempt = Number(attempt || 0);
    return res;
  } catch (e) {
    try { await evalJson(page, REMOVE_HELPER_EXPR, 3000); } catch (x) {}
    res.ok = false;
    res.reason = String((e && e.message) || e);
    return res;
  }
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
