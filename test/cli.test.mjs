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
  assert.equal(JSON.parse(r.stdout).version, '0.9.0');
});

test('help does not expose removed channels or payload tools', async () => {
  const r = await run(['help'], root);
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.stdout, /safeline|SafeLine|\bkb\b|mutate|\bwaf\b/i);
});

test('missing scope fails closed before browser startup', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'open-cloudflare-scope-'));
  try {
    const r = await run(['fetch', '--url', 'http://127.0.0.1:9/'], work);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.equal(out.result, 'error');
    assert.match(out.error, /scope/i);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('--no-scope=false does not disable the fail-closed scope check', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'open-cloudflare-scope-false-'));
  try {
    const r = await run(['fetch', '--url', 'http://127.0.0.1:9/', '--no-scope=false'], work);
    assert.equal(r.code, 2);
    assert.match(JSON.parse(r.stdout).error, /scope/i);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('--pretty=false produces compact output', async () => {
  const r = await run(['doctor', '--pretty=false'], root);
  assert.equal(r.code, 0);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).tool, 'open-cloudflare');
});

test('invalid boolean value is rejected as usage error', async () => {
  const r = await run(['doctor', '--pretty=maybe'], root);
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.stdout).error, /true\/false/);
});
