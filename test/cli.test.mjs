import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, 'open-cloudflare.mjs');

async function run(args, cwd) {
  try {
    const r = await exec(process.execPath, [cli, ...args], { cwd, maxBuffer: 4 * 1024 * 1024 });
    return { code: 0, ...r };
  } catch (e) {
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

test('version command emits a single JSON object', async () => {
  const r = await run(['version'], root);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).version, '0.10.0');
});

test('help does not expose removed channels, payload tools or engine flags', async () => {
  const r = await run(['help'], root);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout, /safeline|SafeLine|\bkb\b|mutate|\bwaf\b/i);
  assert.doesNotMatch(r.stdout, /--browser|--headless|--visible|--chrome\b|--ua\b/);
  assert.match(r.stdout, /--shell/);
  assert.match(r.stdout, /--tabs/);
});

test('removed scope flags are rejected with a clear error', async () => {
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--scope', 'x.txt'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--no-scope'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /scope/);
    assert.match(out.error, /移除/);
  }
});

test('removed Chrome engine flags are rejected with a clear error', async () => {
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--browser', 'chrome'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--headless'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--visible'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--chrome', '/tmp/x'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--ua', 'X'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /已移除的选项/);
    assert.match(out.error, /chromium-headless-shell/);
  }
});

test('invalid --tabs is rejected as usage error before launching a browser', async () => {
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--tabs', 'abc'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--tabs'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--tabs', '99'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /--tabs/);
  }
});

test('--pretty=false produces compact output', async () => {
  const r = await run(['doctor', '--pretty=false'], root);
  assert.equal(r.code, 0);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.equal(out.tool, 'open-cloudflare');
  assert.ok(out.shell);
  assert.equal(out.chrome, undefined);
  assert.equal(out.browser, undefined);
});

test('invalid boolean value is rejected as usage error', async () => {
  const r = await run(['doctor', '--pretty=maybe'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /true\/false/);
});
