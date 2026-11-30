/** @jest-environment node */
/**
 * scripts/video-cert/clip-check.mjs (Phase 8.28): the free offline measurements behind the GREEN-day video checks.
 * The parsers are pure; the end-to-end run makes two tiny clips with the repo's ffmpeg and is skipped when the binary is
 * not installed (`node node_modules/ffmpeg-static/install.js`).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(__dirname, 'clip-check.mjs');
// eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-require-imports
const FFMPEG: string | null = (() => { try { return require('ffmpeg-static') as string; } catch { return null; } })();
const HAVE_FFMPEG = !!FFMPEG && existsSync(FFMPEG);

const STDERR = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'scene.mp4':
  Duration: 00:00:10.00, start: 0.000000, bitrate: 3361 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 720x1280 [SAR 1:1 DAR 9:16], 3227 kb/s, 24 fps, 24 tbr, 12288 tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)`;

it('reads length, frame size, fps and the audio track; SSIM and brightness lines', async () => {
  const m = await import('./clip-check.mjs');
  expect(m.parseProbe(STDERR)).toEqual({ seconds: 10, width: 720, height: 1280, fps: 24, audio: 'aac' });
  expect(m.parseProbe('Duration: 00:00:04.04\n  Stream #0:0: Video: h264, yuv420p, 1080x1920, 30 fps').audio).toBeNull();
  expect(m.parseSsim('[Parsed_ssim_4 @ 0x1] SSIM Y:0.95 U:0.97 V:0.98 All:0.956123 (13.5)')).toBeCloseTo(0.956, 3);
  expect(m.parseSsim('nothing')).toBeNull();
  expect(m.parseLuma('frame:0\nlavfi.signalstats.YAVG=125.83\n')).toBeCloseTo(125.83);
  expect(m.judgeSeam({ ssim: 0.91, lumaA: 120, lumaB: 130 })).toEqual([expect.stringMatching(/PASS/), expect.stringMatching(/Δ 10\.0\) PASS/)]);
  expect(m.judgeSeam({ ssim: 0.5, lumaA: 120, lumaB: 40 })).toEqual([expect.stringMatching(/LOW/), expect.stringMatching(/CHECK/)]);
});

(HAVE_FFMPEG ? it : it.skip)('end to end: a continuous cut passes, a cut to a dark shot is flagged', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clipcheck-'));
  const ff = (args: string[]) => spawnSync(FFMPEG!, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  ff(['-f', 'lavfi', '-i', 'testsrc=size=320x568:rate=24:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'a.mp4')]);
  ff(['-ss', '1.95', '-i', join(dir, 'a.mp4'), '-frames:v', '1', join(dir, 'last.png')]);
  ff(['-loop', '1', '-t', '2', '-i', join(dir, 'last.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'b.mp4')]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x101010:size=320x568:rate=24:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'dark.mp4')]);
  const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const good = run('seam', join(dir, 'a.mp4'), join(dir, 'b.mp4'));
  expect(good.stdout).toMatch(/SSIM last→first: 0\.9\d+ PASS/);
  const bad = run('seam', join(dir, 'a.mp4'), join(dir, 'dark.mp4'));
  expect(bad.stdout).toMatch(/LOW/);
  expect(bad.stdout).toMatch(/CHECK \(lighting jumped\)/);
  expect(run('probe', join(dir, 'a.mp4')).stdout).toMatch(/2\.00 s · 320×568 · 24 fps · audio NONE/);
}, 60_000);
