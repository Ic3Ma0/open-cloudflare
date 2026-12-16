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
  assert.equal(JSON.parse(r.stdout).version, '0.13.0');
});

test('help does not expose removed channels, payload tools or engine flags', async () => {
  const r = await run(['help'], root);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout, /safeline|SafeLine|\bkb\b|mutate|\bwaf\b/i);
  assert.doesNotMatch(r.stdout, /--browser|--headless|--visible|--chrome\b|--ua\b/);
  assert.match(r.stdout, /--shell/);
  assert.match(r.stdout, /--page-tabs/);
  assert.match(r.stdout, /--widget-tabs/);
  assert.match(r.stdout, /--disable-media/);
  assert.match(r.stdout, /--video/);
  assert.match(r.stdout, /--turnstile-out/);
  assert.doesNotMatch(r.stdout, /--tabs\b/);
});

test('skill command prints the full usage guide with end marker', async () => {
  const r = await run(['skill'], root);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /\[open-cloudflare:skill\] 中文使用指南 v0\.13\.0/);
  assert.match(r.stdout, /\[open-cloudflare:skill\] end of guide v0\.13\.0/);
  for (const needle of ['--page-tabs', '--widget-tabs', '--turnstile-out', '--disable-media', '--video', 'result=passed', 'open-cloudflare doctor']) {
    assert.ok(r.stdout.includes(needle), needle);
  }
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

test('invalid --page-tabs / --widget-tabs are rejected before launching a browser', async () => {
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--page-tabs', 'abc'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--page-tabs'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--page-tabs', '99'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--widget-tabs', 'abc'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--widget-tabs'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--widget-tabs', '99'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /--(page|widget)-tabs/);
  }
});

test('old --tabs flag is rejected with split guidance', async () => {
  const r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--tabs', '3'], root);
  assert.equal(r.code, 2);
  const out = JSON.parse(r.stdout);
  assert.match(out.error, /--page-tabs/);
  assert.match(out.error, /--widget-tabs/);
});

test('--turnstile-out without a path is rejected', async () => {
  const r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--turnstile-out'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /--turnstile-out/);
});

test('--video without a path is rejected', async () => {
  const r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--video'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /--video/);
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
