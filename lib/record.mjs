// 录屏：CDP Page.startScreencast 抓帧，结束后用本机 ffmpeg 编码为 mp4 / gif / webm。
// 零 npm 依赖；ffmpeg 是可选外部工具（没有 ffmpeg 时返回错误，不拖垮主流程）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startRecorder(page, opts) {
  const o = opts || {};
  const rec = { frames: [], startedAt: Date.now(), active: true, errors: [], maxFrames: Number(o.maxFrames || 6000) };
  const quality = Math.max(30, Math.min(95, Number(o.quality || 80)));
  rec.onFrame = (p) => {
    if (!rec.active || !p || !p.data) return;
    try {
      if (rec.frames.length < rec.maxFrames) rec.frames.push({ data: p.data, ts: Date.now() });
      else if (rec.frames.length === rec.maxFrames) rec.errors.push('达到帧上限，后续帧已丢弃');
    } catch (e) {}
    try { page.cdp.send('Page.screencastFrameAck', { sessionId: p.sessionId }, 3000).catch(() => {}); } catch (e) {}
  };
  rec.off = page.cdp.on('Page.screencastFrame', rec.onFrame);
  await page.cdp.send('Page.startScreencast', {
    format: 'jpeg', quality, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1,
  }, 8000);
  return rec;
}

function pickEncoder(outFile, pattern, fps) {
  const ext = path.extname(outFile).toLowerCase() || '.mp4';
  const base = ['-y', '-hide_banner', '-loglevel', 'error', '-framerate', String(fps), '-start_number', '0', '-i', pattern];
  if (ext === '.gif') {
    return base.concat(['-vf', 'scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=160[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4', '-loop', '0', outFile]);
  }
  if (ext === '.webm') {
    return base.concat(['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '32', '-pix_fmt', 'yuv420p', outFile]);
  }
  return base.concat(['-c:v', 'libx264', '-preset', 'fast', '-crf', '24', '-movflags', '+faststart', outFile]);
}

export async function stopRecorder(page, rec, outFile) {
  if (!rec) return { file: null, frames: 0, error: 'recorder 未启动' };
  rec.active = false;
  await sleep(350);
  try { await page.cdp.send('Page.stopScreencast', {}, 5000); } catch (e) {}
  try { rec.off && rec.off(); } catch (e) {}
  const frames = rec.frames;
  const ext = path.extname(outFile).toLowerCase() || '.mp4';
  const fps = ext === '.gif' ? 8 : 15;
  const spanMs = Math.max(300, (frames.length ? frames[frames.length - 1].ts - frames[0].ts : 0) + 350);
  const duration_s = +(spanMs / 1000).toFixed(2);
  if (!frames.length) return { file: null, frames: 0, duration_s, error: '没有录到任何帧' };
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocf-video-'));
    // 按真实时间轴采样到固定 fps：screencast 帧率不稳定（可能 30fps+），按时间戳取每个 tick 的最近帧，
    // 而不是每帧都占一个 tick（否则视频会被拉长成慢动作）。
    const seqDir = path.join(tmp, 'seq');
    fs.mkdirSync(seqDir, { recursive: true });
    const srcPaths = [];
    for (let i = 0; i < frames.length; i++) {
      const src = path.join(tmp, 'f' + String(i).padStart(5, '0') + '.jpg');
      fs.writeFileSync(src, Buffer.from(frames[i].data, 'base64'));
      srcPaths.push(src);
    }
    const firstTs = frames[0].ts;
    const spanWithHold = Math.max(300, frames[frames.length - 1].ts - firstTs + 400);
    const totalFrames = Math.max(1, Math.ceil((spanWithHold / 1000) * fps));
    let fi = 0;
    for (let t = 0; t < totalFrames; t++) {
      const targetTs = firstTs + (t * 1000) / fps;
      while (fi + 1 < frames.length && frames[fi + 1].ts <= targetTs) fi++;
      fs.linkSync(srcPaths[fi], path.join(seqDir, 't' + String(t).padStart(5, '0') + '.jpg'));
    }
    const pattern = path.join(seqDir, 't%05d.jpg');
    const dir = path.dirname(outFile);
    if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
    const args = pickEncoder(outFile, pattern, fps);
    const r = spawnSync('ffmpeg', args, { encoding: 'utf8', timeout: 180000 });
    if (r.error) return { file: null, frames: frames.length, duration_s, error: 'ffmpeg 不可用: ' + String(r.error.message || r.error) };
    if (r.status !== 0) return { file: null, frames: frames.length, duration_s, error: 'ffmpeg 失败: ' + String((r.stderr || '').trim().slice(0, 300)) };
    try { fs.chmodSync(outFile, 0o600); } catch (e) {}
    return { file: outFile, frames: frames.length, duration_s: +(totalFrames / fps).toFixed(2) };
  } catch (e) {
    return { file: null, frames: frames.length, duration_s, error: String((e && e.message) || e).slice(0, 300) };
  } finally {
    try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  }
}
