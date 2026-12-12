// 诊断摘要脱敏：只从允许字段重建对象。
// 纯函数：不读写文件系统、不修改输入。
// 规范见 research/cloudflare/HTTP-诊断日志脱敏方案-v2.md（schema_version: 2）。
export const SCHEMA_VERSION = 2;
export const REDACTED = '[REDACTED]';

const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MEDIA_RE = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)\/([!#$%&'*+\-.^_`|~0-9A-Za-z]+)$/;
const METHOD_RE = /^[A-Za-z]+$/;
const TOOL_RE = /^[A-Za-z0-9._-]{1,32}$/;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

const RESULTS = new Set([
  'passed', 'challenged', 'blocked', 'throttled',
  'origin_error', 'auth_required', 'error',
]);

const ENCODINGS = new Set(['gzip', 'deflate', 'br', 'zstd', 'compress', 'identity']);

const CACHE_DIRECTIVES = new Set([
  'no-cache', 'no-store', 'max-age', 's-maxage', 'must-revalidate', 'proxy-revalidate',
  'public', 'private', 'immutable', 'no-transform', 'stale-while-revalidate',
  'stale-if-error', 'only-if-cached', 'max-stale', 'min-fresh', 'must-understand',
]);

const ERROR_CODES = Object.freeze({
  ETIMEDOUT: 'timeout',
  ECONNABORTED: 'timeout',
  ESOCKETTIMEDOUT: 'timeout',
  UND_ERR_CONNECT_TIMEOUT: 'timeout',
  UND_ERR_HEADERS_TIMEOUT: 'timeout',
  UND_ERR_BODY_TIMEOUT: 'timeout',
  ECONNRESET: 'network',
  ECONNREFUSED: 'network',
  EHOSTUNREACH: 'network',
  ENETUNREACH: 'network',
  ENETDOWN: 'network',
  EPIPE: 'network',
  UND_ERR_SOCKET: 'network',
  UND_ERR_CLOSED: 'network',
  ENOTFOUND: 'dns',
  EAI_AGAIN: 'dns',
  EAI_FAIL: 'dns',
  CERT_HAS_EXPIRED: 'tls',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'tls',
  SELF_SIGNED_CERT_IN_CHAIN: 'tls',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls',
  ERR_SSL_WRONG_VERSION_NUMBER: 'tls',
  ERR_TLS_HANDSHAKE_TIMEOUT: 'tls',
});

function read(input, key) {
  if (input === null || input === undefined) return undefined;
  try { return input[key]; } catch (e) { return undefined; }
}

function asText(value) {
  return typeof value === 'string' ? value : null;
}

function validStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

function validLength(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

// 按逗号切分，保留引号内的逗号；不做解码。
function splitList(value) {
  const out = [];
  let cur = '';
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (escaped) { cur += ch; escaped = false; continue; }
    if (quoted && ch === '\\') { cur += ch; escaped = true; continue; }
    if (ch === '"') { quoted = !quoted; cur += ch; continue; }
    if (ch === ',' && !quoted) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function headerEntries(input) {
  const entries = [];
  if (input === null || input === undefined) return entries;
  if (Array.isArray(input)) {
    for (const item of input) {
      if (item === null || typeof item !== 'object') continue;
      let name;
      let value;
      try { name = item.name; value = item.value; } catch (e) { continue; }
      if (typeof name !== 'string') continue;
      if (Array.isArray(value)) {
        for (const v of value) entries.push([name, v]);
      } else {
        entries.push([name, value]);
      }
    }
    return entries;
  }
  if (typeof input === 'object') {
    for (const name of Object.keys(input)) {
      let value;
      try { value = input[name]; } catch (e) { continue; }
      if (Array.isArray(value)) {
        for (const v of value) entries.push([name, v]);
      } else {
        entries.push([name, value]);
      }
    }
  }
  return entries;
}

function joinHeaderValues(values) {
  let out = '';
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v === 'string') {
      out += (i ? ', ' : '') + v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      out += (i ? ', ' : '') + String(v);
    } else {
      return null;
    }
  }
  return out;
}

function normalizeContentType(value) {
  if (value === null || value === '') return REDACTED;
  const head = value.split(';')[0].trim();
  const m = MEDIA_RE.exec(head);
  if (!m || m[1] === '*') return REDACTED;
  return (m[1] + '/' + m[2]).toLowerCase();
}

function normalizeContentLength(value) {
  if (value === null) return REDACTED;
  const v = value.trim();
  if (!/^[0-9]+$/.test(v)) return REDACTED;
  return v;
}

function normalizeContentEncoding(value) {
  if (value === null) return REDACTED;
  const items = splitList(value).map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!items.length) return REDACTED;
  for (const item of items) {
    if (!ENCODINGS.has(item)) return REDACTED;
  }
  return Array.from(new Set(items)).join(', ');
}

function normalizeAccept(value) {
  if (value === null) return REDACTED;
  const out = [];
  for (const item of splitList(value)) {
    const raw = item.split(';')[0].trim();
    if (!raw) continue;
    const m = MEDIA_RE.exec(raw);
    if (!m) return REDACTED;
    if (m[1] === '*' && m[2] !== '*') return REDACTED;
    const v = (m[1] + '/' + m[2]).toLowerCase();
    if (!out.includes(v)) out.push(v);
  }
  if (!out.length) return REDACTED;
  return out.join(', ');
}

function normalizeCacheControl(value) {
  if (value === null) return REDACTED;
  const out = [];
  for (const item of splitList(value)) {
    const raw = item.trim();
    if (!raw) continue;
    const m = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)/.exec(raw);
    if (!m) continue;
    const name = m[1].toLowerCase();
    if (CACHE_DIRECTIVES.has(name) && !out.includes(name)) out.push(name);
  }
  if (!out.length) return REDACTED;
  return out.join(', ');
}

const KNOWN_HEADERS = new Set(['content-type', 'content-length', 'content-encoding', 'accept', 'cache-control']);

export function redactHeaders(input) {
  const groups = new Map();
  for (const [name, value] of headerEntries(input)) {
    const lower = name.toLowerCase();
    if (!TOKEN_RE.test(lower)) continue;
    if (!groups.has(lower)) groups.set(lower, []);
    groups.get(lower).push(value);
  }
  const out = [];
  for (const [name, values] of groups) {
    let v;
    if (!KNOWN_HEADERS.has(name)) {
      v = REDACTED;
    } else {
      const joined = joinHeaderValues(values);
      if (name === 'content-type') v = normalizeContentType(joined);
      else if (name === 'content-length') v = normalizeContentLength(joined);
      else if (name === 'content-encoding') v = normalizeContentEncoding(joined);
      else if (name === 'accept') v = normalizeAccept(joined);
      else v = normalizeCacheControl(joined);
    }
    out.push([name, v]);
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return Object.fromEntries(out);
}

export function redactUrl(input) {
  if (typeof input !== 'string' || !input) return REDACTED;
  let u;
  try { u = new URL(input); } catch (e) { return REDACTED; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return REDACTED;
  let query;
  try {
    query = Array.from(u.searchParams, ([name]) => encodeURIComponent(name) + '=' + REDACTED);
  } catch (e) {
    return REDACTED;
  }
  let out = u.protocol + '//' + u.host + u.pathname;
  if (query.length) out += '?' + query.join('&');
  return out;
}

function normalizeMethod(value) {
  return typeof value === 'string' && METHOD_RE.test(value) ? value.toUpperCase() : REDACTED;
}

export function summarizeRequest(input) {
  const bodyText = read(input, 'bodyText');
  const bodyB64 = read(input, 'bodyB64');
  const hasText = typeof bodyText === 'string';
  const hasB64 = typeof bodyB64 === 'string' && bodyB64.length > 0;
  let bodyLen = null;
  if (hasB64) {
    bodyLen = B64_RE.test(bodyB64) ? Buffer.from(bodyB64, 'base64').length : null;
  } else if (hasText) {
    bodyLen = Buffer.byteLength(bodyText, 'utf8');
  }
  return {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    method: normalizeMethod(read(input, 'method')),
    url: redactUrl(read(input, 'url')),
    headers: redactHeaders(read(input, 'headers')),
    body_present: hasText || hasB64,
    body_len: hasText || hasB64 ? bodyLen : null,
    body_type: hasB64 ? 'binary' : hasText ? 'text' : null,
  };
}

export function summarizeResponse(input) {
  const redirected = read(input, 'redirected');
  return {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    status: validStatus(read(input, 'status')),
    final_url: redactUrl(read(input, 'url')),
    redirected: typeof redirected === 'boolean' ? redirected : null,
    headers: redactHeaders(read(input, 'headers')),
    body_len: validLength(read(input, 'bodyLen')),
    error: classifyError(read(input, 'error')),
  };
}

export function summarizeMeta(input) {
  const filesInput = read(input, 'files');
  const files = {};
  const request = asText(read(filesInput, 'request'));
  const response = asText(read(filesInput, 'response'));
  const body = asText(read(filesInput, 'body'));
  if (request === 'request.json') files.request = request;
  if (response === 'response.json') files.response = response;
  if (body === 'body.txt' || body === 'body.bin') files.body = body;
  const tool = asText(read(input, 'tool'));
  const version = asText(read(input, 'version'));
  const result = read(input, 'result');
  return {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    tool: tool !== null && TOOL_RE.test(tool) ? tool : REDACTED,
    version: version !== null && VERSION_RE.test(version) ? version : null,
    result: RESULTS.has(result) ? result : 'error',
    ok: read(input, 'ok') === true,
    status: validStatus(read(input, 'status')),
    elapsed_ms: validLength(read(input, 'elapsed_ms')),
    files,
  };
}

function classifyText(value) {
  const s = String(value || '');
  if (!s) return { category: 'unknown' };
  if (/abort|timed?\s*out|timeout|deadline/i.test(s)) return { category: 'timeout' };
  if (/cert|tls|ssl|handshake|self-signed/i.test(s)) return { category: 'tls' };
  if (/enotfound|eai_again|getaddrinfo|name resolution|\bdns\b/i.test(s)) return { category: 'dns' };
  if (/读取响应体|read(?:ing)?\s+(?:the\s+)?body|body read/i.test(s)) return { category: 'body' };
  if (/页面返回异常|protocol/i.test(s)) return { category: 'protocol' };
  if (/fetch 失败|failed to fetch|net::err|network|connection|socket|econn|ehost|enet|epipe/i.test(s)) {
    return { category: 'network' };
  }
  return { category: 'unknown' };
}

export function classifyError(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'string') return input ? classifyText(input) : null;
  if (typeof input === 'object') {
    let code = null;
    try {
      const c = input.code;
      if (typeof c === 'string' && Object.prototype.hasOwnProperty.call(ERROR_CODES, c)) code = c;
    } catch (e) { /* ignore */ }
    if (code !== null) return { category: ERROR_CODES[code], code };
    let name = '';
    let message = '';
    try { name = typeof input.name === 'string' ? input.name : ''; } catch (e) { /* ignore */ }
    try { message = typeof input.message === 'string' ? input.message : ''; } catch (e) { /* ignore */ }
    return classifyText(name + ' ' + message);
  }
  return { category: 'unknown' };
}
