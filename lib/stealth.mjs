// Headless shell 身份与补丁桥。完整 Chrome 不需要这些。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const STEALTH_VERSION = 1;
export const STEALTH_SOURCE = fs.readFileSync(path.join(HERE, 'stealth-shell.js'), 'utf8');

function osProductVersion() {
  if (process.platform === 'darwin') {
    try {
      const plist = fs.readFileSync('/System/Library/CoreServices/SystemVersion.plist', 'utf8');
      const m = plist.match(/<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/);
      if (m) return m[1];
    } catch (e) {}
  }
  return process.platform === 'win32' ? '10.0.0' : String(os.release());
}

// /json/version 报 HeadlessChrome/<full>（shell）或 HeadlessChrome/<full>（完整 Chrome 无头）。
// UA 用 Chrome/<major>.0.0.0，UA-CH 用完整版本；两者必须来自同一个二进制，才能和 cf_clearance 的绑定对上。
export function buildChromeIdentity(browserVersion) {
  const raw = String(browserVersion || '');
  const full = (raw.match(/Chrome\/([\d.]+)/) || raw.match(/(\d+\.\d+\.\d+\.\d+)/) || [])[1] || '0.0.0.0';
  const major = full.split('.')[0] || '0';
  const platform = process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'Linux';
  const arch = process.arch === 'arm64' ? 'arm' : /^(x64|ia32)$/.test(process.arch) ? 'x86' : process.arch;
  const bitness = process.arch === 'ia32' ? '32' : '64';
  const uaPlatform = platform === 'macOS' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : platform === 'Windows' ? 'Windows NT 10.0; Win64; x64'
    : 'X11; Linux x86_64';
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
    // CFFETCH_SHELL_PLATFORM_VERSION 固定成已知可过的值，避免改代码。
    platformVersion: process.env.CFFETCH_PLATFORM_VERSION || process.env.CFFETCH_SHELL_PLATFORM_VERSION || osProductVersion(),
    architecture: arch,
    model: '',
    mobile: false,
    bitness,
    wow64: false,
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
  return { ua, meta, iframeMeta, fullVersion: full, major };
}

// 兼容旧名字：shell 与完整 Chrome 无头共用同一套身份构造。
export const buildShellIdentity = buildChromeIdentity;
