#!/usr/bin/env node
// 演示 agent 怎么调 open-cloudflare：只取 JSON stdout，用退出码判成败。
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const CLI = fileURLToPath(new URL('../bin/open-cloudflare', import.meta.url));

async function openCloudFire(args) {
  try {
    const { stdout } = await run(CLI, args, { maxBuffer: 16 * 1024 * 1024 });
    return JSON.parse(stdout.trim());
  } catch (e) {
    // 退出码 1/2 时 stdout 里仍然是 JSON，只是没拿到目标响应
    if (e.stdout) return JSON.parse(e.stdout.trim());
    throw e;
  }
}

const target = process.argv[2] || 'https://example.com/';
const res = await openCloudFire(['fetch', '--url', target, '--timeout', '90']);

console.log('result      =', res.result);
console.log('status      =', res.status);
console.log('solved      =', res.clearance && res.clearance.solved);
console.log('waited_ms   =', res.clearance && res.clearance.waited_ms);
console.log('evidence    =', res.evidence);
if (res.result !== 'passed') {
  console.log('next_steps  =', res.next_steps);
  process.exit(1);
}
