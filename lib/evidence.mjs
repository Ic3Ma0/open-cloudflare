// 证据落盘：每次请求一个 case 目录。
// 目录 0700、文件 0600（JSON / body / 截图），敏感运行数据默认私有。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

// 先写同目录临时文件再 link 到目标名：目标要么不存在，要么是完整内容。
// 不覆盖已有文件；新文件 0600。临时文件在失败时也会被清掉。
function privateCreate(file, data) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' +
    crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch (e) {}
    fs.linkSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) {}
  }
}

export function newCaseDir(root, key) {
  const now = new Date();
  const ts = String(now.getFullYear()) + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' +
    pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds());
  const hash = crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 8);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  // 已存在的证据根目录也尽量收紧（仅当当前用户是 owner，失败忽略）。
  try { fs.chmodSync(root, 0o700); } catch (e) {}
  for (let n = 0; n < 100; n++) {
    const dir = path.join(root, ts + '-' + hash + (n ? '-' + n : ''));
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      return dir;
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
    }
  }
  throw new Error('无法创建唯一证据目录: ' + path.join(root, ts + '-' + hash));
}

export function writeJson(file, obj) {
  privateCreate(file, JSON.stringify(obj, null, 2) + String.fromCharCode(10));
}

export function writeBodyFile(dir, body, isBase64) {
  const name = isBase64 ? 'body.bin' : 'body.txt';
  const target = path.join(dir, name);
  const data = isBase64 ? Buffer.from(body || '', 'base64') : Buffer.from(String(body || ''), 'utf8');
  privateCreate(target, data);
  return target;
}

// 用户显式 --out 的响应正文：允许覆盖（保持旧行为），但始终收紧为 0600。
export function writeFile0600(file, data) {
  fs.writeFileSync(file, data, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch (e) {}
}
