#!/usr/bin/env node
/**
 * scripts/video-cert/clip-check.mjs — FREE, offline measurements for the GREEN-day video certification
 * (docs/release/VIDEO_CERTIFICATION_PLAN.md). It never calls the app, Vertex or the ledger: it reads clips you downloaded
 * from the Library and prints numbers that back up what your eyes and ears decide.
 *
 *   node scripts/video-cert/clip-check.mjs probe  <clip.mp4>                     length, frame size, fps, audio track
 *   node scripts/video-cert/clip-check.mjs first  <clip.mp4> <photo.jpg>         first-frame accuracy: SSIM(frame 0, photo)
 *   node scripts/video-cert/clip-check.mjs seam   <scene1.mp4> <scene2.mp4>      scene continuity at the cut:
 *                                                                               SSIM(last frame of 1, first frame of 2),
 *                                                                               brightness of both, PNG stills to compare
 *
 * Uses the repo's own ffmpeg (ffmpeg-static). If it is missing: `node node_modules/ffmpeg-static/install.js`.
 * Stills are written next to the second file as <name>.cert-*.png.
 *
 * Reading the numbers (thresholds are a guide, the eye decides):
 *   first: SSIM ≥ 0.90 → the photo IS the first frame (the 2026-10-25 Omni probe measured 0.956).
 *   seam:  SSIM ≥ 0.80 for a "Continue previous scene" cut (the new scene starts on the old scene's last frame);
 *          brightness (Y average, 0-255) within ±15 → the lighting did not jump. A "Fresh shot" cut is not expected to
 *          match the frame, only the faces, clothes and light — use the stills.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FIRST_FRAME_SSIM_MIN = 0.9;
export const SEAM_SSIM_MIN = 0.8;
export const SEAM_LUMA_MAX_DELTA = 15;

/** `Duration: 00:00:10.00` + the first video and audio stream lines of `ffmpeg -i` → what the clip is. */
export function parseProbe(stderr) {
  const text = String(stderr ?? '');
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const seconds = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null;
  const vLine = /Stream #\d+:\d+[^\n]*Video:[^\n]*/.exec(text)?.[0] ?? '';
  const v = /\b(\d{2,5})x(\d{2,5})\b/.exec(vLine);
  const fps = /(\d+(?:\.\d+)?) fps/.exec(vLine);
  const a = /Stream #\d+:\d+[^\n]*Audio:\s*([a-z0-9_]+)/i.exec(text);
  return {
    seconds,
    width: v ? Number(v[1]) : null,
    height: v ? Number(v[2]) : null,
    fps: fps ? Number(fps[1]) : null,
    audio: a ? a[1] : null,
  };
}

/** The `All:0.95` of ffmpeg's ssim filter, or null. */
export function parseSsim(stderr) {
  const m = /SSIM[^\n]*All:\s*([0-9.]+)/.exec(String(stderr ?? ''));
  return m ? Number(m[1]) : null;
}

/** The YAVG of ffmpeg's signalstats (metadata=print), or null. */
export function parseLuma(stderr) {
  const m = /lavfi\.signalstats\.YAVG=([0-9.]+)/.exec(String(stderr ?? ''));
  return m ? Number(m[1]) : null;
}

/** The verdict lines for a seam, from its measurements (pure). */
export function judgeSeam({ ssim, lumaA, lumaB }) {
  const out = [];
  if (ssim === null) out.push('SSIM: not measured');
  else out.push(`SSIM last→first: ${ssim.toFixed(3)} ${ssim >= SEAM_SSIM_MIN ? 'PASS (continuous cut)' : 'LOW (expected only for a "Fresh shot" cut)'}`);
  if (lumaA !== null && lumaB !== null) {
    const delta = Math.abs(lumaA - lumaB);
    out.push(`Brightness: ${lumaA.toFixed(1)} → ${lumaB.toFixed(1)} (Δ ${delta.toFixed(1)}) ${delta <= SEAM_LUMA_MAX_DELTA ? 'PASS' : 'CHECK (lighting jumped)'}`);
  }
  return out;
}

function ffmpegPath() {
  try {
    const p = createRequire(import.meta.url)('ffmpeg-static');
    if (p) return p;
  } catch {
    // fall through to the PATH
  }
  return 'ffmpeg';
}

function ff(args) {
  const r = spawnSync(ffmpegPath(), ['-hide_banner', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`ffmpeg could not run (${r.error.message}). Try: node node_modules/ffmpeg-static/install.js`);
  return r.stderr ?? '';
}

const probe = (file) => parseProbe(ff(['-i', file]));

function lastFrameTime(file) {
  const p = probe(file);
  return p.seconds ? Math.max(0, p.seconds - 0.08) : 0;
}

function main(argv) {
  const [cmd, a, b] = argv;
  if (cmd === 'probe' && a) {
    const p = probe(a);
    console.log(`${basename(a)}: ${p.seconds?.toFixed(2) ?? '?'} s · ${p.width ?? '?'}×${p.height ?? '?'} · ${p.fps ?? '?'} fps · audio ${p.audio ?? 'NONE'}`);
    return 0;
  }
  if (cmd === 'first' && a && b) {
    const p = probe(a);
    if (!p.width || !p.height) { console.error('Could not read the clip.'); return 1; }
    const err = ff(['-i', a, '-i', b, '-filter_complex',
      `[0:v]select=eq(n\\,0),scale=${p.width}:${p.height},format=yuv420p[x];[1:v]scale=${p.width}:${p.height}:force_original_aspect_ratio=increase,crop=${p.width}:${p.height},format=yuv420p[y];[x][y]ssim`,
      '-frames:v', '1', '-f', 'null', '-']);
    const s = parseSsim(err);
    console.log(`First frame vs photo: SSIM ${s === null ? '?' : s.toFixed(3)} ${s !== null && s >= FIRST_FRAME_SSIM_MIN ? 'PASS' : 'CHECK BY EYE'}`);
    return s !== null && s >= FIRST_FRAME_SSIM_MIN ? 0 : 2;
  }
  if (cmd === 'seam' && a && b) {
    const p = probe(b);
    if (!p.width || !p.height) { console.error('Could not read scene 2.'); return 1; }
    const tA = lastFrameTime(a);
    const ssim = parseSsim(ff(['-ss', String(tA), '-i', a, '-i', b, '-filter_complex',
      `[0:v]scale=${p.width}:${p.height},format=yuv420p,trim=end_frame=1[x];[1:v]select=eq(n\\,0),format=yuv420p[y];[x][y]ssim`,
      '-frames:v', '1', '-f', 'null', '-']));
    const luma = (file, at) => parseLuma(ff([...(at ? ['-ss', String(at)] : []), '-i', file, '-vf', 'signalstats,metadata=print', '-frames:v', '1', '-f', 'null', '-']));
    const lumaA = luma(a, tA);
    const lumaB = luma(b, 0);
    const stem = join(dirname(b), basename(b).replace(/\.[^.]+$/, ''));
    ff(['-y', '-ss', String(tA), '-i', a, '-frames:v', '1', `${stem}.cert-seam-A-last.png`]);
    ff(['-y', '-i', b, '-frames:v', '1', `${stem}.cert-seam-B-first.png`]);
    ff(['-y', '-ss', '2', '-i', a, '-frames:v', '1', `${stem}.cert-face-A.png`]);
    ff(['-y', '-ss', '2', '-i', b, '-frames:v', '1', `${stem}.cert-face-B.png`]);
    for (const line of judgeSeam({ ssim, lumaA, lumaB })) console.log(line);
    console.log(`Stills: ${stem}.cert-*.png (open side by side: face, hair, clothes, light direction)`);
    return 0;
  }
  console.error('Usage: clip-check.mjs probe <clip> | first <clip> <photo> | seam <scene1> <scene2>');
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)));
