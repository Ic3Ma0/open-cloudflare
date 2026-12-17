// 参数解析与选项校验。命令只有 fetch / export；元操作走标志：
// --help / --version / --check / --stop。
import path from 'node:path';
import { usageError } from './cli.mjs';

export const BOOL_FLAGS = new Set([
  'pretty', 'verbose', 'help', 'version', 'check', 'stop',
  'click', 'disable-media',
  'reset-profile', 'force-reset',
  'no-body', 'solve-only', 'no-solve',
]);

// 当前支持的值选项：缺值时直接报用法错误，避免 true 被当成 URL/路径/秒数。
export const VALUE_FLAGS = new Set([
  'url', 'request', 'scheme', 'method', 'header', 'cookie', 'body', 'body-file',
  'req-timeout', 'max-body', 'inline-max', 'out',
  'warm-url', 'timeout', 'port', 'profile', 'shell', 'evidence',
  'page-tabs', 'widget', 'widget-tabs', 'widget-timeout', 'turnstile-out',
  'format', 'jar',
]);

export function parseArgs(argv) {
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
        if (BOOL_FLAGS.has(key)) { opts[key] = true; continue; }
        const next = argv[i + 1];
        if (next === undefined || (next.charAt(0) === '-' && next.charAt(1) === '-' && next.length > 2)) {
          if (VALUE_FLAGS.has(key)) throw usageError('--' + key + ' 需要一个值');
          opts[key] = true;
          continue;
        }
        val = next;
        i++;
      }
      if (key === 'header') {
        if (!Array.isArray(opts[key])) opts[key] = [];
        opts[key].push(val);
      } else if (BOOL_FLAGS.has(key)) {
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

// 已移除的选项给出明确迁移提示，而不是静默忽略。
export function validateRemovedOptions(opts) {
  if (opts.scope !== undefined || opts['no-scope'] !== undefined) {
    throw usageError('scope 功能已在 0.9.1 移除：请直接使用 --url 指定目标，不再支持 --scope / --no-scope');
  }
  const engine = [];
  for (const k of ['browser', 'headless', 'visible', 'chrome', 'ua']) {
    if (opts[k] !== undefined) engine.push('--' + k);
  }
  if (engine.length) {
    throw usageError('已移除的选项: ' + engine.join(', ') + '。现在只支持 chromium-headless-shell（用 --shell <path> 指定二进制，UA 由浏览器自身决定）');
  }
  const media = [];
  if (opts.shot !== undefined) media.push('--shot');
  if (opts.video !== undefined) media.push('--video');
  if (media.length) {
    throw usageError('已移除的选项: ' + media.join(', ') + '。截图/录屏不属于工具功能（0.14.0 移除）；工具只负责过盾、发请求、导出凭据。');
  }
  if (opts.tabs !== undefined) {
    throw usageError('--tabs 已拆分为 --page-tabs（页面级挑战）和 --widget-tabs（嵌入 widget），请分别指定');
  }
  const legacy = [];
  if (opts.fresh !== undefined) legacy.push('--fresh（先执行 open-cloudflare --stop 再重跑）');
  if (opts['no-widget'] !== undefined || opts.noWidget) legacy.push('--no-widget（改用 --widget off）');
  if (opts.json !== undefined) legacy.push('--json（默认输出就是 JSON，直接去掉该选项）');
  if (legacy.length) {
    throw usageError('已移除的选项: ' + legacy.join(', '));
  }
}

export function widgetModeOf(opts) {
  const v = opts && opts.widget;
  if (v === true) throw usageError('--widget 需要一个值：auto / managed / off');
  let mode = v === undefined ? 'auto' : String(v);
  if (mode !== 'auto' && mode !== 'managed' && mode !== 'off') {
    throw usageError('未知 --widget: ' + mode + '（可用: auto / managed / off）');
  }
  return mode;
}

export function tabsOptOf(opts, name, dflt) {
  if (!opts || opts[name] === undefined) return dflt;
  const v = opts[name];
  if (v === 'auto') return 'auto';
  if (v === true || v === '') throw usageError('--' + name + ' 需要一个整数或 auto（Tab 次数）');
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 30) throw usageError('--' + name + ' 需要 0-30 的整数或 auto');
  return n;
}

export function waitOpts(opts) {
  const rawTimeout = opts ? (opts['widget-timeout'] !== undefined ? opts['widget-timeout'] : opts.widgetTimeout) : undefined;
  let widgetTimeoutMs;
  if (rawTimeout !== undefined) {
    if (rawTimeout === true || rawTimeout === '') throw usageError('--widget-timeout 需要一个正数（秒）');
    const t = Number(rawTimeout);
    if (!Number.isFinite(t) || t <= 0) throw usageError('--widget-timeout 需要一个正数（秒）');
    widgetTimeoutMs = Math.round(t * 1000);
  }
  const mode = widgetModeOf(opts);
  // 默认 auto：页面级 / 嵌入 widget 都自动定位 Turnstile 控件再按 Space（不再依赖手填 Tab 次数）；
  // 显式给数字时保持固定次数。
  const pageTabs = tabsOptOf(opts, 'page-tabs', 'auto');
  const widgetTabs = tabsOptOf(opts, 'widget-tabs', undefined);
  return {
    click: !!(opts && opts.click),
    widget: mode !== 'off',
    widgetMode: mode,
    widgetTimeoutMs,
    pageTabs,
    widgetTabs,
  };
}

export function validateChallengeOpts(opts) {
  widgetModeOf(opts);
  waitOpts(opts);
  return true;
}

function fileFlagPath(opts, name, example) {
  if (!opts || opts[name] === undefined) return null;
  if (opts[name] === true || opts[name] === '') {
    throw usageError('--' + name + ' 需要一个输出文件路径（如 ' + example + '）');
  }
  return path.resolve(String(opts[name]));
}

export function turnstileOutPath(opts) {
  return fileFlagPath(opts, 'turnstile-out', 'token.json');
}

export function jarOutPath(opts) {
  return fileFlagPath(opts, 'jar', 'cf.json');
}

export function outPath(opts) {
  return fileFlagPath(opts, 'out', 'out.bin');
}

export function evidenceRootPath(opts) {
  if (!opts || opts.evidence === undefined) return path.join('.open-cloudflare', 'cases');
  if (opts.evidence === true || opts.evidence === '') throw usageError('--evidence 需要一个目录路径');
  return String(opts.evidence);
}

export function portOf(opts) {
  if (!opts || opts.port === undefined) return 9333;
  const n = Number(opts.port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw usageError('--port 需要 1-65535 的整数');
  return n;
}
