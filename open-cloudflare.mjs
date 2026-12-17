#!/usr/bin/env node
// open-cloudflare — 给 agent 用的 Cloudflare 浏览器通道。
// 两个命令：fetch（过盾并发请求，--solve-only 只过盾看状态）、export（过盾并导出凭据）。
// 元操作是标志：--version / --help / --check / --stop。
import fs from 'node:fs';
import {
  findShell, shellVersion, stopBrowser, pingBrowser, stateHome, defaultProfile,
} from './lib/browser.mjs';
import { buildShellIdentity } from './lib/stealth.mjs';
import { emit, writeAll, usageError, VERSION, NL } from './lib/cli.mjs';
import { parseArgs, validateRemovedOptions, evidenceRootPath, portOf } from './lib/options.mjs';
import { runFetch } from './lib/commands/fetch.mjs';
import { runExport } from './lib/commands/export.mjs';

const REMOVED_COMMANDS = new Map([
  ['solve', 'solve 命令已移除：只看挑战状态用 open-cloudflare fetch --url <url> --solve-only；导出凭据用 open-cloudflare export --url <url> --jar <file>'],
  ['doctor', 'doctor 命令已移除：用 open-cloudflare --check'],
  ['stop', 'stop 命令已移除：用 open-cloudflare --stop'],
  ['version', 'version 命令已移除：用 open-cloudflare --version'],
  ['skill', 'skill 命令已移除：用 open-cloudflare --help'],
]);

let activeOpts = {};

function printGuide() {
  const guide = fs.readFileSync(new URL('./SKILL-GUIDE.md', import.meta.url), 'utf8');
  writeAll(1, `[open-cloudflare:help] 中文使用指南 v${VERSION}${NL}${NL}${guide.trimEnd()}${NL}${NL}[open-cloudflare:help] end of guide v${VERSION}${NL}`);
}

// --check：检查 chromium-headless-shell / 端口 / profile / 运行状态 / 身份。
async function runCheck(opts) {
  const port = portOf(opts);
  const shellBinary = findShell();
  const selected = opts.shell ? String(opts.shell) : shellBinary;
  const selectedVersion = selected ? shellVersion(selected) : null;
  const shellOk = !!selected && !!selectedVersion;
  let identity = null;
  try { identity = selectedVersion ? buildShellIdentity(selectedVersion) : null; } catch (e) {}
  const running = await pingBrowser(port);
  const out = {
    tool: 'open-cloudflare',
    version: VERSION,
    ok: shellOk,
    node: process.version,
    platform: process.platform,
    shell: {
      path: selected || null,
      found: shellOk,
      version: selectedVersion,
    },
    identity: identity ? {
      ua: identity.ua,
      platform: identity.platform,
      navigator_platform: identity.navigatorPlatform,
      platform_version: identity.platformVersion,
      architecture: identity.architecture,
      bitness: identity.bitness,
    } : null,
    running: !!running,
    browser_version: running ? running.Browser : null,
    port,
    state_home: stateHome(),
    profile: opts.profile ? String(opts.profile) : defaultProfile(),
    evidence_root: evidenceRootPath(opts),
    notes: [],
  };
  if (!selected) {
    out.notes.push('找不到 chromium-headless-shell：用 --shell <路径> 或设置 OCF_SHELL（Playwright 缓存里的 chromium_headless_shell-* 会自动查找）');
  } else if (!out.shell.version) {
    out.notes.push('无法读取 shell 版本：二进制不存在或不可执行');
  }
  emit(out, opts);
  return out.ok ? 0 : 1;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const opts = parsed.opts;
  activeOpts = opts;
  const pos = parsed.pos;
  validateRemovedOptions(opts);
  const cmd = pos[0];
  if (cmd && REMOVED_COMMANDS.has(cmd)) throw usageError(REMOVED_COMMANDS.get(cmd));
  if (opts.version) {
    emit({ tool: 'open-cloudflare', version: VERSION }, opts);
    return 0;
  }
  if (opts.help || cmd === 'help') {
    printGuide();
    return 0;
  }
  if (opts.check) return await runCheck(opts);
  if (opts.stop) {
    const r = await stopBrowser({});
    emit({
      tool: 'open-cloudflare', version: VERSION, result: r.stopped ? 'stopped' : 'idle', stopped: !!r.stopped,
      port: r.port || null, pid: r.pid || null, mode: r.mode || null, reason: r.reason || null,
    }, opts);
    return 0;
  }
  if (!cmd) {
    printGuide();
    return 0;
  }
  if (cmd === 'fetch') return await runFetch(pos.slice(1), opts);
  if (cmd === 'export') return await runExport(pos.slice(1), opts);
  throw usageError('未知命令: ' + cmd + '（可用: fetch / export；完整用法见 open-cloudflare --help）');
}

main().then((code) => {
  process.exit(code);
}).catch((e) => {
  const exitCode = e && e.exitCode ? e.exitCode : 1;
  emit({
    tool: 'open-cloudflare',
    version: VERSION,
    result: 'error',
    ok: false,
    error: String((e && e.message) || e),
    next_steps: exitCode === 2
      ? ['检查命令参数；完整用法见 open-cloudflare --help']
      : ['运行 open-cloudflare --check 确认 chromium-headless-shell 可用', '加 --verbose 看过程日志'],
  }, { pretty: !!activeOpts.pretty });
  process.exit(exitCode);
});
