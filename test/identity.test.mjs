import test from 'node:test';
import assert from 'node:assert/strict';
import { buildShellIdentity } from '../lib/stealth.mjs';
import { buildShellArgs } from '../lib/browser.mjs';
import { iframeUaOverride } from '../lib/page.mjs';

test('Linux arm64 identity matches real Chromium 156 probe (Kali VM)', () => {
  const id = buildShellIdentity('156.0.8078.129', { platform: 'linux', arch: 'arm64' });
  assert.equal(id.platform, 'Linux');
  // 真实 Chromium 156 在 Kali arm64 上：UA X11; Linux x86_64，navigator.platform Linux x86_64，UA-CH platformVersion 为空。
  assert.equal(id.navigatorPlatform, 'Linux x86_64');
  assert.equal(id.platformVersion, '');
  assert.equal(id.meta.platformVersion, '');
  assert.equal(id.architecture, 'arm');
  assert.equal(id.bitness, '64');
  assert.match(id.ua, /^Mozilla\/5\.0 \(X11; Linux x86_64\)/);
  assert.ok(id.meta.formFactors.includes('Desktop'));
  assert.equal(id.iframeMeta.platform, 'Linux');
});

test('macOS / Windows navigator.platform and platformVersion mapping', () => {
  const mac = buildShellIdentity('148.0.7778.96', { platform: 'darwin', arch: 'arm64' });
  assert.equal(mac.platform, 'macOS');
  assert.equal(mac.navigatorPlatform, 'MacIntel');
  assert.ok(mac.platformVersion.length > 0);
  assert.equal(mac.architecture, 'arm');
  const win = buildShellIdentity('148.0.7778.96', { platform: 'win32', arch: 'x64' });
  assert.equal(win.platform, 'Windows');
  assert.equal(win.navigatorPlatform, 'Win32');
  assert.equal(win.platformVersion, '10.0.0');
  assert.equal(win.architecture, 'x86');
});

test('Turnstile iframe UA override keeps acceptLanguage en-US (0.11.3 regression guard)', () => {
  const linux = buildShellIdentity('156.0.8078.129', { platform: 'linux', arch: 'arm64' });
  const ov = iframeUaOverride(linux);
  assert.equal(ov.acceptLanguage, 'en-US');
  assert.equal(ov.platform, 'Linux x86_64');
  assert.equal(ov.userAgent, linux.ua);
  assert.equal(ov.userAgentMetadata, linux.iframeMeta);
  const mac = buildShellIdentity('148.0.7778.96', { platform: 'darwin', arch: 'arm64' });
  assert.equal(iframeUaOverride(mac).platform, 'MacIntel');
});

test('Linux launch args use basic password store; --no-sandbox only as root', () => {
  const id = buildShellIdentity('156.0.8078.129', { platform: 'linux', arch: 'arm64' });
  const normal = buildShellArgs({ port: 9333, profile: '/tmp/p', identity: id, platform: 'linux', uid: 1000 });
  assert.ok(normal.includes('--password-store=basic'));
  assert.ok(!normal.includes('--no-sandbox'));
  const root = buildShellArgs({ port: 9333, profile: '/tmp/p', identity: id, platform: 'linux', uid: 0 });
  assert.equal(root[0], '--no-sandbox');
  const mac = buildShellArgs({ port: 9333, profile: '/tmp/p', identity: id, platform: 'darwin', uid: 0 });
  assert.ok(!mac.includes('--password-store=basic'));
  assert.ok(!mac.includes('--no-sandbox'));
});
