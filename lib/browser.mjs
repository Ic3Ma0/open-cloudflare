// Chrome 生命周期 + 最小 CDP 客户端。零依赖，Node >= 22。
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildChromeIdentity, buildShellIdentity } from './stealth.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 默认放系统临时目录：agent 沙箱通常只允许写临时区和工作区，~/.cache 会写不进去。
// 需要长期复用时用 CFFETCH_HOME 指到可写位置。
export function stateHome() {
  return process.env.CFFETCH_HOME || path.join(os.tmpdir(), 'cffetch');
}

export function stateFile() {
  return path.join(stateHome(), 'chrome.json');
}

export function defaultProfile() {
  return path.join(stateHome(), 'profile');
}

function which(cmd) {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  for (const d of dirs) {
    if (!d) continue;
    const f = path.join(d, cmd);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch (e) {}
  }
  return null;
}

export function findChrome() {
  const cands = [];
  if (process.env.CFFETCH_CHROME) cands.push(process.env.CFFETCH_CHROME);
  if (process.platform === 'darwin') {
    cands.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    cands.push('/Applications/Chromium.app/Contents/MacOS/Chromium');
    cands.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  }
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    const f = which(name);
    if (f) cands.push(f);
  }
  for (const c of cands) {
    try { fs.accessSync(c, fs.constants.X_OK); return c; } catch (e) {}
  }
  return null;
}


function isExecutable(f) {
  try { fs.accessSync(f, fs.constants.X_OK); return true; } catch (e) { return false; }
}

// chromium-headless-shell 不在系统 Chrome 的路径里。查找顺序：
// CFFETCH_SHELL -> Playwright 缓存 -> PATH。缓存里可能有多个版本，取最新的。
export function findShell() {
  const cands = [];
  if (process.env.CFFETCH_SHELL) cands.push(process.env.CFFETCH_SHELL);
  const roots = [];
  const pw = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (pw && pw !== '0') roots.push(pw);
  if (process.platform === 'darwin') roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  roots.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  const names = [
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
    'chrome-headless-shell-linux64/chrome-headless-shell',
    'chrome-headless-shell-win64/chrome-headless-shell.exe',
  ];
  for (const root of roots) {
    let dirs = [];
    try { dirs = fs.readdirSync(root).filter((n) => n.startsWith('chromium_headless_shell-')); } catch (e) { continue; }
    dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of dirs) for (const n of names) cands.push(path.join(root, d, n));
  }
  for (const name of ['chrome-headless-shell', 'chromium-headless-shell', 'headless-shell']) {
    const f = which(name);
    if (f) cands.push(f);
  }
  for (const c of cands) if (isExecutable(c)) return c;
  return null;
}

// Chrome 二进制的 --version 输出很稳定（macOS/Linux/Windows 都可）：
// "Google Chrome 158.0.8127.108" / "Google Chrome for Testing 148.0.7778.96"。
// 必须在启动前拿到版本，才能把 --user-agent 放进启动参数。
function chromeProductVersion(chromePath) {
  try {
    const out = execFileSync(chromePath, ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const m = String(out || '').match(/(\d+\.\d+\.\d+\.\d+)/);
    return m ? m[1] : null;
  } catch (e) {
    return null;
  }
}

export function shellVersion(chromePath) {
  try {
    const out = execFileSync(chromePath, ['--version'], { encoding: 'utf8', timeout: 8000 });
    const m = String(out).match(/(\d+\.\d+\.\d+\.\d+)/);
    if (m) return m[1];
  } catch (e) {}
  return null;
}

export async function listPages(port) {
  const r = await cdpHttp(port, '/json/list', 'GET', 5000);
  return Array.isArray(r) ? r : [];
}

export async function cdpHttp(port, endpoint, method, timeoutMs) {
  const res = await fetch('http://127.0.0.1:' + port + endpoint, {
    method: method || 'GET',
    signal: AbortSignal.timeout(timeoutMs || 5000),
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch (e) { return { raw: text }; }
}

export async function pingChrome(port, timeoutMs) {
  try {
    const v = await cdpHttp(port, '/json/version', 'GET', timeoutMs || 1200);
    return v && v.Browser ? v : null;
  } catch (e) {
    return null;
  }
}

function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return null; }
}

function writeState(obj) {
  try {
    fs.mkdirSync(stateHome(), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(obj, null, 2));
  } catch (e) {}
}

function rmState() {
  try { fs.rmSync(stateFile(), { force: true }); } catch (e) {}
}

async function waitPort(port, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    await sleep(150);
    const v = await pingChrome(port, 600);
    if (v) return v;
  }
  return null;
}

function killQuiet(pid) {
  if (!pid) return;
  try { process.kill(pid, 'SIGKILL'); } catch (e) {}
}

function clearSingletonLocks(profile) {
  try {
    for (const n of fs.readdirSync(profile)) {
      if (n === 'SingletonLock' || n === 'SingletonSocket' || n === 'SingletonCookie') {
        try { fs.rmSync(path.join(profile, n), { force: true }); } catch (e) {}
      }
    }
  } catch (e) {}
}

// 端口起来不代表 Chrome 能用：沙箱里它会在几秒内 GPU/network 崩溃。
// 冒烟测试：开一个标签页导航到 data: 页面并读回 title。
async function smokeTest(port) {
  let target = null;
  let cdp = null;
  try {
    target = await newTarget(port);
    cdp = await CDP.connect(target.webSocketDebuggerUrl, 5000);
    await cdp.send('Page.navigate', { url: 'data:text/html,<title>cffetch-smoke</title><body>smoke</body>' }, 8000);
    await sleep(600);
    const r = await cdp.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, 5000);
    return !!(r && r.result && r.result.value === 'cffetch-smoke');
  } catch (e) {
    return false;
  } finally {
    if (cdp) cdp.close();
    if (target && target.id) await closeTarget(port, target.id);
  }
}


// shell 上 PUT /json/new 会永久挂住；冒烟测试必须复用启动时自带的那个 page。
// 也不能关 target（closeTarget 同样依赖 /json/close，会在 shell 上卡住）。
async function smokeTestShell(port) {
  let cdp = null;
  try {
    const pages = await listPages(port);
    const target = pages.find((p) => p.type === 'page');
    if (!target || !target.webSocketDebuggerUrl) return false;
    cdp = await CDP.connect(target.webSocketDebuggerUrl, 5000);
    await cdp.send('Page.enable', {}, 8000);
    // 不要先导航到 data: 页面再进目标：实测会让同 profile 的后续挑战卡住。
    // 复用初始 about:blank 只做一次 CDP 求值，既能确认壳可用，也不污染导航历史。
    const r = await cdp.send('Runtime.evaluate', { expression: '1 + 1', returnByValue: true }, 5000);
    return !!(r && r.result && r.result.value === 2);
  } catch (e) {
    return false;
  } finally {
    if (cdp) cdp.close();
  }
}

// 从 agent 沙箱里直接 spawn Chrome 时，外层 seatbelt 会把 Chrome 自己的沙箱搞崩
// （GPU / network service 初始化失败后整个浏览器退出）。所以先普通启动，
// 起不来再用 --no-sandbox 重试一次。
async function launchChrome(chromePath, flags, profile, port, engine) {
  // shell 在本机（seatbelt 沙箱内）只有 --no-sandbox 能稳定起来；直接用它启动，
  // 避免先起一个失败的 Chrome 再复用同一 profile，留下半初始化的状态。
  const attempts = engine === 'shell'
    ? [{ extra: ['--no-sandbox'], waitMs: 20000, label: 'no-sandbox' }]
    : [
      { extra: [], waitMs: 8000, label: 'sandboxed' },
      { extra: ['--no-sandbox'], waitMs: 20000, label: 'no-sandbox' },
    ];
  let lastError = null;
  for (const a of attempts) {
    if (a.extra.length) clearSingletonLocks(profile);
    const args = flags.concat(a.extra, ['about:blank']);
    let child;
    try {
      let stdio = 'ignore';
      if (process.env.CFFETCH_DEBUG_LOG) {
        try { stdio = ['ignore', fs.openSync(process.env.CFFETCH_DEBUG_LOG, 'a'), fs.openSync(process.env.CFFETCH_DEBUG_LOG, 'a')]; } catch (e) {}
      }
      child = spawn(chromePath, args, { detached: true, stdio });
    } catch (e) {
      lastError = e;
      continue;
    }
    child.on('error', (e) => { lastError = e; });
    child.unref();
    const v = await waitPort(port, a.waitMs);
    const smokeOk = v ? (engine === 'shell' ? await smokeTestShell(port) : await smokeTest(port)) : false;
    if (v && smokeOk) return { mode: a.label, pid: child.pid, version: v };
    try { process.kill(-child.pid, 'SIGKILL'); } catch (e) {}
    killQuiet(child.pid);
  }
  const reason = lastError ? '（' + lastError.message + '）' : '';
  const label = engine === 'shell' ? 'chromium-headless-shell' : 'Chrome';
  const tried = attempts.map((a) => a.label).join(' / ');
  throw new Error(label + ' 启动失败' + reason + '：' + tried + ' 都没等到 127.0.0.1:' + port + '。先跑 cffetch doctor，或换 --port / --profile。');
}

// 复用已启动的 Chrome；没有就拉一个（有头窗口，Cloudflare 会识别 headless）。

// 强杀 Chrome 会把 profile 标记成“异常退出”（Default/Preferences 的 profile.exit_type），
// 下次启动就会弹 “Something went wrong when opening your profile”。启动前先把这个标记洗掉。
function clearCrashMarkers(profile) {
  const p = path.join(profile, 'Default', 'Preferences');
  let raw;
  try { raw = fs.readFileSync(p, 'utf8'); } catch (e) { return false; }
  let j;
  try { j = JSON.parse(raw); } catch (e) { return false; }
  const prof = j.profile || (j.profile = {});
  if (prof.exit_type === 'Normal' && prof.exited_cleanly === true) return false;
  prof.exit_type = 'Normal';
  prof.exited_cleanly = true;
  const tmp = p + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
    fs.renameSync(tmp, p);
    return true;
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (e2) {}
    return false;
  }
}

export async function ensureChrome(opts) {
  const o = opts || {};
  const port = Number(o.port || 9333);
  const profile = o.profile || defaultProfile();
  const engine = o.engine ? String(o.engine) : 'chrome';
  if (engine !== 'chrome' && engine !== 'shell') {
    throw new Error('未知浏览器引擎: ' + engine + '（可用: chrome / shell）');
  }
  // shell 没有窗口，但语义上就是无头；对外统一报 headless=true。
  const headless = engine === 'chrome' ? !!o.headless : true;
  const chromePath = o.chrome || (engine === 'shell' ? findShell() : findChrome());
  if (!chromePath) {
    throw new Error(engine === 'shell'
      ? '找不到 chromium-headless-shell。用 --chrome 指定路径，或设置 CFFETCH_SHELL（Playwright 缓存里的 chromium_headless_shell-* 会自动查找）。'
      : '找不到 Chrome。用 --chrome 指定路径，或设置环境变量 CFFETCH_CHROME。');
  }
  let identity = null;
  if (engine === 'shell') {
    const ver = shellVersion(chromePath);
    if (!ver) throw new Error('无法读取 chromium-headless-shell 版本: ' + chromePath + '。二进制可能不可执行。');
    identity = buildShellIdentity(ver);
  } else if (headless) {
    // 完整 Chrome 无头也必须从启动参数就带 Chrome UA：Turnstile 的跨域 iframe
    // 不继承 page 级 Emulation 覆盖，只在 CDP 里改顶层会留下 HeadlessChrome。
    const ver = chromeProductVersion(chromePath);
    if (ver) identity = buildChromeIdentity(ver);
  }
  if (o.fresh) await stopChrome({ quiet: true });

  const st = readState();
  if (!o.fresh && st && Number(st.port) === port) {
    const v = await pingChrome(port);
    if (v) {
      // profile / engine / headless 都不能热切换：不一致就重启（profile 目录保留，cookie 不丢）。
      const sameProfile = !st.profile || path.resolve(String(st.profile)) === path.resolve(profile);
      const sameEngine = (st.engine || 'chrome') === engine;
      const sameMode = engine === 'shell' ? true : (typeof st.headless !== 'boolean' || st.headless === headless);
      const sameChrome = !st.chrome || path.resolve(String(st.chrome)) === path.resolve(chromePath);
      if (!sameProfile || !sameEngine || !sameMode || !sameChrome) {
        await stopChrome({ quiet: true });
      } else {
        const needIdentity = engine === 'shell' || headless;
        const reusedIdentity = needIdentity ? (identity || buildChromeIdentity(v.Browser || '0.0.0.0')) : null;
        return {
          port, pid: st.pid, profile: st.profile, chrome: st.chrome, version: v.Browser,
          mode: st.mode, headless: engine === 'shell' ? true : !!st.headless,
          engine, identity: reusedIdentity, ua: reusedIdentity ? reusedIdentity.ua : null, reused: true,
        };
      }
    } else {
      rmState();
    }
  }

  const busy = await pingChrome(port);
  if (busy) {
    throw new Error('调试端口 ' + port + ' 已被其他 Chrome 占用（不是本工具启动的）。换 --port 或关掉那个 Chrome。');
  }

  fs.mkdirSync(profile, { recursive: true });
  if (clearCrashMarkers(profile)) process.stderr.write('[cffetch] 已清洗 Chrome profile 的异常退出标记\n');
  const args = [
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profile,
    '--no-first-run',
    '--disable-session-crashed-bubble',
    '--no-default-browser-check',
    '--remote-allow-origins=*',
    '--use-mock-keychain',
    '--disable-sync',
    '--disable-features=Translate,MediaRouter',
    '--window-size=1280,900',
  ];
  if (engine === 'shell') {
    // shell 没有窗口；关 GPU 省内存（实测过挑战不需要 GPU）。UA 必须从启动参数就正确，
    // 因为 Turnstile 的跨域 iframe 不继承 page 级 Emulation 覆盖。
    args.push('--disable-gpu', '--disable-dev-shm-usage', '--noerrdialogs',
      '--disable-crash-reporter', '--disable-blink-features=AutomationControlled',
      '--user-agent=' + identity.ua);
  } else {
    args.push('--disable-gpu');
    if (headless) {
      // 完整 Chrome 无头：UA 必须从启动参数就正确，Turnstile 的跨域 iframe
      // 不继承 page 级 Emulation 覆盖。page 级 UA-CH/screen 仍由 setupChromePage 补。
      args.push('--headless=new');
      if (identity) args.push('--user-agent=' + identity.ua);
    } else {
      args.push('--window-position=' + (o.visible ? '120,120' : '-2000,-2000'));
    }
  }
  if (process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() === 0) {
    args.unshift('--no-sandbox');
  }

  const launched = await launchChrome(chromePath, args, profile, port, engine);
  writeState({
    port,
    pid: launched.pid || null,
    profile,
    chrome: chromePath,
    mode: launched.mode,
    engine,
    headless,
    startedAt: Date.now(),
    version: launched.version.Browser,
  });
  return {
    port,
    pid: launched.pid || null,
    profile,
    chrome: chromePath,
    mode: launched.mode,
    version: launched.version.Browser,
    engine,
    identity,
    ua: identity ? identity.ua : null,
    headless,
    reused: false,
  };
}

export async function stopChrome(opts) {
  const o = opts || {};
  const st = readState();
  if (!st) return { stopped: false, reason: '没有本工具启动的 Chrome 记录' };
  const engine = st.engine || 'chrome';
  let closed = false;
  // shell 上 Browser.close 会挂住；直接对进程组发信号。
  if (engine !== 'shell') {
    try {
      const v = await cdpHttp(st.port, '/json/version', 'GET', 1500);
      if (v && v.webSocketDebuggerUrl) {
        const cdp = await CDP.connect(v.webSocketDebuggerUrl, 4000);
        try { await cdp.send('Browser.close', {}, 4000); } catch (e) {}
        cdp.close();
      }
    } catch (e) {}
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      const p = await pingChrome(st.port, 400);
      if (!p) { closed = true; break; }
    }
  }
  if (!closed && st.pid) {
    const send = (sig) => {
      try { process.kill(-st.pid, sig); } catch (e) {}
      try { process.kill(st.pid, sig); } catch (e) {}
    };
    send('SIGTERM');
    for (let i = 0; i < 20; i++) {
      await sleep(100);
      const p = await pingChrome(st.port, 400);
      if (!p) { closed = true; break; }
    }
    if (!closed) {
      send('SIGKILL');
      for (let i = 0; i < 20; i++) {
        await sleep(100);
        const p = await pingChrome(st.port, 400);
        if (!p) { closed = true; break; }
      }
    }
  }
  rmState();
  if (!o.quiet) return { stopped: true, port: st.port, pid: st.pid || null, engine, mode: closed ? (engine === 'shell' ? 'signal' : 'cdp') : 'unconfirmed' };
  return { stopped: true };
}

export async function newTarget(port) {
  const r = await cdpHttp(port, '/json/new?about:blank', 'PUT', 10000);
  if (!r || !r.webSocketDebuggerUrl) {
    throw new Error('新建标签页失败: ' + JSON.stringify(r).slice(0, 200));
  }
  return r;
}

export async function closeTarget(port, targetId) {
  try { await cdpHttp(port, '/json/close/' + targetId, 'GET', 5000); } catch (e) {}
}

// 最小 CDP 客户端：JSON-RPC over WebSocket。
export class CDP {
  static async connect(wsUrl, timeoutMs) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { ws.close(); } catch (e) {}
        reject(new Error('CDP WebSocket 连接超时'));
      }, timeoutMs || 10000);
      ws.onopen = () => { clearTimeout(timer); resolve(); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error('CDP WebSocket 连接失败（Chrome 可能拒绝 remote-allow-origins）')); };
    });
    return new CDP(ws);
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error('CDP 错误: ' + (msg.error.message || JSON.stringify(msg.error))));
        else p.resolve(msg.result || {});
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const cb of this.listeners.get(msg.method)) {
          try { cb(msg.params || {}, msg.sessionId || null); } catch (e) {}
        }
      }
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) p.reject(new Error('CDP 连接已关闭'));
      this.pending.clear();
    };
  }

  send(method, params, timeoutMs, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP 超时: ' + method));
      }, timeoutMs || 30000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try {
        const msg = { id, method, params: params || {} };
        if (sessionId) msg.sessionId = sessionId;
        this.ws.send(JSON.stringify(msg));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    });
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(cb);
    return () => { const s = this.listeners.get(method); if (s) s.delete(cb); };
  }

  close() {
    try { this.ws.close(); } catch (e) {}
  }
}