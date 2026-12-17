// 共享 CLI 基础：版本号、日志、同步 stdout、JSON 输出与用法错误。
import fs from 'node:fs';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const VERSION = pkg.version;
export const NL = String.fromCharCode(10);

export function log(opts, msg) {
  if (opts && opts.verbose) process.stderr.write('[open-cloudflare] ' + msg + NL);
}

// 同步写 stdout：process.exit() 不会等待异步 stdout 排空，输出走管道（agent 的
// execFile/spawn 场景）且超过管道缓冲时会静默截断，JSON 契约就断了。
export function writeAll(fd, text) {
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

export function emit(obj, opts) {
  const text = (opts && opts.pretty) ? JSON.stringify(obj, null, 2) : JSON.stringify(obj);
  writeAll(1, text + NL);
}

export function usageError(msg) {
  const e = new Error(msg);
  e.exitCode = 2;
  return e;
}
