// 授权边界：默认 fail-closed —— scope 文件缺失、不可读或没有有效规则时，
// 一律拒绝请求，避免“scope 路径写错 = 全放行”；--no-scope 显式跳过。
import fs from 'node:fs';
import path from 'node:path';
import { hostOf } from './request.mjs';

const NL = String.fromCharCode(10);
export const DEFAULT_SCOPE_FILE = path.join('.open-cloudflare', 'scope.txt');

export function scopePath(opts) {
  return String((opts && opts.scope) || DEFAULT_SCOPE_FILE);
}

export function readScopeRules(opts) {
  try {
    const text = fs.readFileSync(scopePath(opts), 'utf8');
    const rules = text.split(NL).map((s) => s.trim()).filter((s) => s && s.charAt(0) !== '#');
    return { rules, error: null };
  } catch (e) {
    return { rules: null, error: (e && e.code) || 'read_error' };
  }
}

function ruleToHost(rule) {
  let r = String(rule).toLowerCase();
  if (r.indexOf('://') >= 0) {
    try { r = new URL(r).hostname; } catch (e) { return ''; }
  }
  return r.replace(/^\*\./, '').replace(/^\./, '').replace(/\/.*$/, '');
}

export function hostAllowed(host, rules) {
  const h = String(host || '').toLowerCase();
  for (const rule of rules || []) {
    const r = ruleToHost(rule);
    if (!r) continue;
    if (h === r || h.endsWith('.' + r)) return true;
  }
  return false;
}

// 返回 { enforced, allowed, file, rules, missing?, error? }。
// missing=true 表示 scope 文件缺失/为空/不可读，调用方应给出明确提示。
export function checkScope(url, opts) {
  if (opts && opts['no-scope']) return { enforced: false, allowed: true, file: null, rules: 0 };
  const file = scopePath(opts);
  const read = readScopeRules(opts);
  if (!read.rules || read.rules.length === 0) {
    return { enforced: true, allowed: false, file, rules: 0, missing: true, error: read.error || 'empty' };
  }
  const allowed = hostAllowed(hostOf(url), read.rules);
  return { enforced: true, allowed, file, rules: read.rules.length };
}

export function scopeUsageMessage(scope, targetUrl) {
  const host = hostOf(targetUrl);
  if (scope && scope.missing) {
    return 'scope 文件缺失或为空: ' + (scope.file || DEFAULT_SCOPE_FILE) +
      '（默认 fail-closed，拒绝访问 ' + host + '；请写入本次授权域名，或显式加 --no-scope）';
  }
  return '目标不在 scope 允许列表内: ' + host +
    '（scope 文件: ' + (scope && scope.file) + '；加 --no-scope 跳过）';
}
