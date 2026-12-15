import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkScope, hostAllowed, readScopeRules } from '../lib/scope.mjs';

function tmpDir(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'open-cloudflare-scope-' + tag + '-'));
}

test('checkScope: scope 文件缺失时 fail-closed', () => {
  const dir = tmpDir('missing');
  try {
    const r = checkScope('https://example.com/', { scope: path.join(dir, 'nope.txt') });
    assert.equal(r.enforced, true);
    assert.equal(r.allowed, false);
    assert.equal(r.missing, true);
    assert.equal(r.error, 'ENOENT');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkScope: scope 文件为空时 fail-closed', () => {
  const dir = tmpDir('empty');
  try {
    const file = path.join(dir, 'scope.txt');
    fs.writeFileSync(file, '# only comments\n\n');
    const r = checkScope('https://example.com/', { scope: file });
    assert.equal(r.allowed, false);
    assert.equal(r.missing, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkScope: 精确域名与子域放行，其他域名拒绝', () => {
  const dir = tmpDir('rules');
  try {
    const file = path.join(dir, 'scope.txt');
    fs.writeFileSync(file, 'example.com\n*.corp.example.org\n');
    assert.equal(checkScope('https://example.com/', { scope: file }).allowed, true);
    assert.equal(checkScope('https://api.example.com/', { scope: file }).allowed, true);
    assert.equal(checkScope('https://a.corp.example.org/', { scope: file }).allowed, true);
    assert.equal(checkScope('https://evil.com/', { scope: file }).allowed, false);
    assert.equal(checkScope('https://example.com.evil.com/', { scope: file }).allowed, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkScope: --no-scope 显式跳过；readScopeRules 返回错误码', () => {
  const dir = tmpDir('nosco');
  try {
    const missing = path.join(dir, 'nope.txt');
    const r = checkScope('https://example.com/', { scope: missing, 'no-scope': true });
    assert.equal(r.enforced, false);
    assert.equal(r.allowed, true);
    const read = readScopeRules({ scope: missing });
    assert.equal(read.rules, null);
    assert.equal(read.error, 'ENOENT');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hostAllowed: 支持 URL 形式规则与大小写', () => {
  assert.equal(hostAllowed('API.Example.com', ['https://example.com/path']), true);
  assert.equal(hostAllowed('example.com', ['.example.com']), true);
  assert.equal(hostAllowed('notexample.com', ['example.com']), false);
});
