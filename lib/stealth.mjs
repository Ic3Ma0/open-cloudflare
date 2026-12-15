// chromium-headless-shell 身份与补丁桥。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STEALTH_VERSION = 1;
export const STEALTH_SOURCE = fs.readFileSync(path.join(HERE, 'stealth-shell.js'), 'utf8');

function osProductVersion(platform) {
  if (platform === 'macOS') {
    try {
      const plist = fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8');
      const m = plist.match(/<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/);
      if (m) return m[1];
    } catch (e) {}
    return String(os.release());
  }
  if (platform === 'Windows') return '10.0.0';
  // Linux：真实 Chromium 的 UA-CH platformVersion 为空（在 Kali arm64 + Chromium 156 上实测）。
  return '';
}

// /json/version 报 HeadlessChrome/<full>（shell）。
// UA 用 Chrome/<major>.0.0.0，UA-CH 用完整版本；两者必须来自同一个二进制，才能和 cf_clearance 的绑定对上。
export function buildShellIdentity(browserVersion, options = {}) {
  const hostPlatform = options.platform || process.platform;
  const hostArch = options.arch || process.arch;
  const raw = String(browserVersion || '');
  const full = (raw.match(/Chrome\/([\d.]+)/) || raw.match(/(\d+\.\d+\.\d+\.\d+)/) || [])[1] || '0.0.0.0';
  const major = full.split('.')[0] || '0';
  const platform = hostPlatform === 'darwin' ? 'macOS' : hostPlatform === 'win32' ? 'Windows' : 'Linux';
  const arch = hostArch === 'arm64' ? 'arm' : /^(x64|ia32)$/.test(hostArch) ? 'x86' : hostArch;
  const bitness = hostArch === 'ia32' ? '32' : '64';
  const uaPlatform = platform === 'macOS' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : platform === 'Windows' ? 'Windows NT 10.0; Win64; x64'
    : 'X11; Linux x86_64';
  // Emulation.setUserAgentOverride 的 platform（即 navigator.platform）：
  // Linux 上即使是 arm64，真实 Chromium 也报 "Linux x86_64"（Kali arm64 + Chromium 156 实测）。
  const navigatorPlatform = platform === 'macOS' ? 'MacIntel' : platform === 'Windows' ? 'Win32' : 'Linux x86_64';
  const ua = 'Mozilla/5.0 (' + uaPlatform + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + major + '.0.0.0 Safari/537.36';
  const meta = {
    brands: [
      { brand: 'Not)A;Brand', version: '99' },
      { brand: 'Google Chrome', version: major },
      { brand: 'Chromium', version: major },
    ],
    fullVersionList: [
      { brand: 'Not)A;Brand', version: '99.0.0.0' },
      { brand: 'Google Chrome', version: full },
      { brand: 'Chromium', version: full },
    ],
    fullVersion: full,
    platform,
    // 允许覆盖：某些站点的风控对“过新的 macOS 版本”更敏感；A/B 时用
    // OCF_PLATFORM_VERSION / OCF_SHELL_PLATFORM_VERSION 固定成已知可过的值，避免改代码。
    platformVersion: process.env.OCF_PLATFORM_VERSION || process.env.OCF_SHELL_PLATFORM_VERSION || osProductVersion(platform),
    architecture: arch,
    model: '',
    mobile: false,
    bitness,
    wow64: false,
    formFactors: ['Desktop'],
  };
  // Turnstile 的跨域 iframe 用启动参数里的 UA；UA-CH 由 OOPIF session 单独覆盖。
  // 这组值和实测通过的 headless-shell-cf7-nogpu.mjs 保持一致。
  const iframeMeta = {
    brands: [{ brand: 'Not/A)Brand', version: '99' }, { brand: 'Chromium', version: major }],
    fullVersionList: [],
    fullVersion: full,
    platform,
    platformVersion: '',
    architecture: '',
    model: '',
    mobile: false,
    bitness: '',
    wow64: false,
  };
  return { ua, meta, iframeMeta, fullVersion: full, major, platform, navigatorPlatform, platformVersion: meta.platformVersion, architecture: arch, bitness };
}
