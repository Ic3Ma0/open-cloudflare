import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJson, writeBodyFile, writeFile0600, newCaseDir } from '../lib/evidence.mjs';

function tmpRoot(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'open-cloudflare-' + tag + '-'));
}

function dotFiles(dir) {
  return fs.readdirSync(dir).filter((n) => n.startsWith('.'));
}

test('writeJson: 新文件 0600、内容是 JSON、不留临时文件', () => {
  const dir = tmpRoot('json');
  try {
    const file = path.join(dir, 'request.json');
    writeJson(file, { a: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { a: 1 });
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
    assert.deepEqual(dotFiles(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('writeJson: 目标已存在时拒绝覆盖且不改原文件', () => {
  const dir = tmpRoot('json-exists');
  try {
    const file = path.join(dir, 'response.json');
    fs.writeFileSync(file, '{"old":true}', { mode: 0o644 });
    if (process.platform !== 'win32') fs.chmodSync(file, 0o644);
    assert.throws(() => writeJson(file, { a: 2 }), (e) => e && e.code === 'EEXIST');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { old: true });
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o644);
    }
    assert.deepEqual(dotFiles(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('newCaseDir: 同秒同 key 也返回不同目录', () => {
  const root = tmpRoot('case');
  try {
    const a = newCaseDir(root, 'same');
    const b = newCaseDir(root, 'same');
    assert.notEqual(a, b);
    assert.equal(fs.statSync(a).isDirectory(), true);
    assert.equal(fs.statSync(b).isDirectory(), true);
    assert.equal(path.dirname(a), root);
    assert.equal(fs.readdirSync(root).length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('newCaseDir: 目录权限 0700', () => {
  const root = tmpRoot('case-mode');
  try {
    const dir = newCaseDir(root, 'mode');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
      assert.equal(fs.statSync(root).mode & 0o777, 0o700);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('writeBodyFile: body 文件 0600、内容正确、不留临时文件', () => {
  const root = tmpRoot('body');
  try {
    const dir = newCaseDir(root, 'body');
    const txt = writeBodyFile(dir, 'hello body', false);
    assert.equal(fs.readFileSync(txt, 'utf8'), 'hello body');
    const bin = writeBodyFile(dir, Buffer.from([0x00, 0x01, 0x02]).toString('base64'), true);
    assert.deepEqual([...fs.readFileSync(bin)], [0, 1, 2]);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(txt).mode & 0o777, 0o600);
      assert.equal(fs.statSync(bin).mode & 0o777, 0o600);
    }
    assert.deepEqual(dotFiles(dir), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('writeFile0600: 覆盖已有 0644 文件后收紧为 0600', () => {
  const dir = tmpRoot('out');
  try {
    const file = path.join(dir, 'page.html');
    fs.writeFileSync(file, 'old', { mode: 0o644 });
    if (process.platform !== 'win32') fs.chmodSync(file, 0o644);
    writeFile0600(file, 'new');
    assert.equal(fs.readFileSync(file, 'utf8'), 'new');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
