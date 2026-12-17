import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseArgs, waitOpts, outPath, evidenceRootPath, portOf } from '../lib/options.mjs';

const exec = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cli = path.join(root, 'open-cloudflare.mjs');
const VERSION = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const VERSION_RE = VERSION.replace(/\./g, '\\.');

async function run(args, cwd) {
  try {
    const r = await exec(process.execPath, [cli, ...args], { cwd, maxBuffer: 4 * 1024 * 1024 });
    return { code: 0, ...r };
  } catch (e) {
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

test('--version emits a single JSON object', async () => {
  const r = await run(['--version'], root);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).version, VERSION);
});

test('--help prints the full guide with end marker and no removed features', async () => {
  const r = await run(['--help'], root);
  assert.equal(r.code, 0);
  assert.match(r.stdout, new RegExp('\\[open-cloudflare:help\\] 中文使用指南 v' + VERSION_RE));
  assert.match(r.stdout, new RegExp('\\[open-cloudflare:help\\] end of guide v' + VERSION_RE));
  assert.doesNotMatch(r.stdout, /safeline|SafeLine|\bkb\b|mutate|\bwaf\b/i);
  assert.doesNotMatch(r.stdout, /--browser|--headless|--visible|--chrome\b|--ua\b|--shot\b|--video\b/);
  for (const needle of ['--page-tabs', '--widget-tabs', '--disable-media', '--turnstile-out', '--solve-only', '--jar', '--check', '--stop', '--version', 'result=passed']) {
    assert.ok(r.stdout.includes(needle), needle);
  }
  assert.doesNotMatch(r.stdout, /--tabs\b/);
});

test('removed top-level commands fail with a migration hint', async () => {
  const cases = [
    [['solve', '--url', 'http://127.0.0.1:9/'], /--solve-only/],
    [['doctor'], /--check/],
    [['stop'], /--stop/],
    [['version'], /--version/],
    [['skill'], /--help/],
    [['solve', '--help'], /--solve-only/],
    [['doctor', '--check'], /--check/],
    [['stop', '--version'], /--stop/],
    [['version', '--stop'], /--version/],
  ];
  for (const [args, hint] of cases) {
    const r = await run(args, root);
    assert.equal(r.code, 2, args.join(' '));
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /已移除/);
    assert.match(out.error, hint);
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

test('removed screenshot/video flags are rejected with a clear error', async () => {
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--shot'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--video', 'out.mp4'],
    ['export', '--url', 'http://127.0.0.1:9/', '--shot'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /已移除的选项/);
    assert.match(out.error, /截图|录屏/);
  }
});

test('removed redundant flags are rejected with a migration hint', async () => {
  const cases = [
    [['fetch', '--url', 'http://127.0.0.1:9/', '--fresh'], /--stop/],
    [['fetch', '--url', 'http://127.0.0.1:9/', '--no-widget'], /--widget off/],
    [['fetch', '--url', 'http://127.0.0.1:9/', '--json'], /JSON/],
    [['--check', '--json'], /JSON/],
  ];
  for (const [args, hint] of cases) {
    const r = await run(args, root);
    assert.equal(r.code, 2, args.join(' '));
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /已移除的选项/);
    assert.match(out.error, hint);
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
  for (const args of [
    ['fetch', '--url', 'http://127.0.0.1:9/', '--tabs', '3'],
    ['--check', '--tabs', '3'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.match(out.error, /--page-tabs/);
    assert.match(out.error, /--widget-tabs/);
  }
});

test('--turnstile-out / --jar without a path are rejected', async () => {
  let r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--turnstile-out'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /--turnstile-out/);
  r = await run(['export', '--url', 'http://127.0.0.1:9/', '--jar'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /--jar/);
  r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--solve-only', '--jar', 'cf.json'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /--jar.*export/);
});

test('missing option values and invalid timeout/port are usage errors', async () => {
  for (const args of [
    ['fetch', '--url'],
    ['fetch', '--url', '--pretty'],
    ['fetch', '--url=', 'http://127.0.0.1:9/'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--out'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--header'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--timeout', '--pretty'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--widget-timeout', 'abc'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--widget-timeout', '0'],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--page-tabs='],
    ['fetch', '--url', 'http://127.0.0.1:9/', '--page-tabs', '2.7'],
    ['--check', '--port', 'abc'],
    ['--check', '--evidence'],
  ]) {
    const r = await run(args, root);
    assert.equal(r.code, 2, args.join(' '));
    assert.equal(JSON.parse(r.stdout).result, 'error');
  }
});

test('option parser helpers: bool flags, --widget-timeout, path guards', () => {
  const p = parseArgs(['fetch', '--click', '--pretty=false', '--url', 'http://127.0.0.1:9/']);
  assert.equal(p.pos[0], 'fetch');
  assert.equal(p.opts.click, true);
  assert.equal(p.opts.pretty, false);
  assert.equal(p.opts.url, 'http://127.0.0.1:9/');
  assert.equal(waitOpts({ 'widget-timeout': '4' }).widgetTimeoutMs, 4000);
  assert.equal(waitOpts({ widgetTimeout: '15' }).widgetTimeoutMs, 15000);
  assert.equal(waitOpts({}).widgetTimeoutMs, undefined);
  assert.throws(() => waitOpts({ 'widget-timeout': 'abc' }), /--widget-timeout/);
  assert.throws(() => outPath({ out: true }), /--out/);
  assert.throws(() => outPath({ out: '' }), /--out/);
  assert.throws(() => evidenceRootPath({ evidence: '' }), /--evidence/);
  assert.equal(evidenceRootPath({}), path.join('.open-cloudflare', 'cases'));
  assert.throws(() => portOf({ port: '99999' }), /--port/);
  assert.equal(portOf({}), 9333);
});

test('--check reports an unusable shell as not ok', async () => {
  const r = await run(['--check', '--shell', '/nonexistent/chromium-headless-shell'], root);
  assert.equal(r.code, 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.shell.found, false);
  assert.equal(out.shell.version, null);
});

test('--pretty=false produces compact output', async () => {
  const r = await run(['--version', '--pretty=false'], root);
  assert.equal(r.code, 0);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  const out = JSON.parse(lines[0]);
  assert.equal(out.tool, 'open-cloudflare');
  assert.equal(out.version, VERSION);
});

test('invalid boolean value is rejected as usage error', async () => {
  const r = await run(['--check', '--pretty=maybe'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /true\/false/);
});
