/** 第 5 层 · 看画面通用执行内核（平台无关）：
 * 任意 ffmpeg 能读的视频流/本地文件 + 时长 → 均布选时间点 → 每格抽帧、缩放、烧格号+时间码 → tile 拼成一张故事板 JPG。
 * 不认识 B 站/抖音/任何平台；平台翻译器只负责把链接换成视频流、时长和输入头。
 * 复用既有纯规划：executor.framesFor/extractFrameArgs + videoperceive.storyboardPlan/formatTimecode。
 * 零依赖；失败统一 {ok:false, why, message}，永不抛；临时目录无论成败都清理。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { extractFrameArgs, framesFor } from './executor.js';
import { storyboardPlan, FRAME_BUDGET } from './videoperceive.js';

export const STORYBOARD_CELL_WIDTH = 320;
export const STORYBOARD_CELL_HEIGHT = 240;
export const STORYBOARD_MARGIN = 6;
export const STORYBOARD_PADDING = 6;
export const STORYBOARD_FONT_SIZE = 16;
export const STORYBOARD_FRAME_TIMEOUT_MS = 20000;
export const STORYBOARD_TILE_TIMEOUT_MS = 30000;
export const STORYBOARD_MAX_CELLS = FRAME_BUDGET.storyboardCells;
export const STORYBOARD_MIN_GAP_SEC = 5;
export const STORYBOARD_CONCURRENCY = 3;

/** 粗看默认格数：按时长分档，不再固定抽满 12 格（短视频 4 格，长视频最多 8 格；细看由她指定 from/to 再看）。 */
export function coarseFrameCount(durationSec) {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) return 1;
  if (durationSec <= 20) return 4;
  if (durationSec <= 90) return 5;
  if (durationSec <= 300) return 6;
  return 8;
}

const fail = (why, message) => ({ ok: false, why, message });

/** 格数 → 网格（行优先）：1→1x1，2→2x1，3–4→2x2，5–6→3x2，7–9→3x3，10–12→4x3。坏入参 null。永不抛。 */
export function gridForCells(count) {
  if (!Number.isInteger(count) || count < 1) return null;
  if (count === 1) return { cols: 1, rows: 1 };
  if (count === 2) return { cols: 2, rows: 1 };
  if (count <= 4) return { cols: 2, rows: 2 };
  if (count <= 6) return { cols: 3, rows: 2 };
  if (count <= 9) return { cols: 3, rows: 3 };
  return { cols: 4, rows: 3 };
}

/** 找系统里可用于 drawtext 的字体；找不到返回 null（仍可抽帧，只是不烧字）。永不抛。 */
export function findStoryboardFont(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const platform = typeof o.platform === 'string' ? o.platform : process.platform;
    const exists = typeof o.existsImpl === 'function' ? o.existsImpl : (p) => fs.existsSync(p);
    let candidates = [];
    if (platform === 'win32') {
      const win = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
      candidates = [path.win32.join(win, 'Fonts', 'arial.ttf'), path.win32.join(win, 'Fonts', 'segoeui.ttf'), 'C:\\Windows\\Fonts\\arial.ttf'];
    } else if (platform === 'darwin') {
      candidates = ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc', '/Library/Fonts/Arial.ttf'];
    } else {
      candidates = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', '/usr/share/fonts/truetype/freefont/FreeSans.ttf'];
    }
    for (const c of candidates) {
      try { if (exists(c)) return c; } catch { /* 尝试下一个 */ }
    }
    return null;
  } catch { return null; }
}

function escapeFontPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}
function escapeFilterText(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}
function cellFilter(cell, fontFile, placeholder = false) {
  const label = `${cell.cell} ${escapeFilterText(cell.timecode)}${placeholder ? ' 缺帧' : ''}`;
  const boxW = placeholder ? 176 : 120;
  const parts = [
    `scale=${STORYBOARD_CELL_WIDTH}:${STORYBOARD_CELL_HEIGHT}:force_original_aspect_ratio=decrease`,
    `pad=${STORYBOARD_CELL_WIDTH}:${STORYBOARD_CELL_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=black`,
    `drawbox=x=0:y=0:w=${boxW}:h=28:color=black@0.7:t=fill`,
  ];
  let dt = 'drawtext=';
  if (typeof fontFile === 'string' && fontFile !== '') dt += `fontfile='${escapeFontPath(fontFile)}':`;
  dt += `text='${label}':fontcolor=white:fontsize=${STORYBOARD_FONT_SIZE}:x=6:y=6`;
  parts.push(dt);
  return parts.join(',');
}


/** 探测视频时长（秒）：跑 ffmpeg -i 读 stderr 的 Duration 行（不加输出文件，非 0 退出正常）。永不抛。 */
export async function probeVideoDuration(input, opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const ffmpegPath = typeof o.ffmpegPath === 'string' ? o.ffmpegPath : '';
    if (ffmpegPath === '') return fail('no-ffmpeg', '缺 ffmpeg，看不了视频');
    if (typeof input !== 'string' || input.trim() === '') return fail('bad-args', '缺视频输入');
    const headers = typeof o.inputHeaders === 'string' && o.inputHeaders !== '' ? o.inputHeaders : '';
    const args = ['-hide_banner', '-nostdin'];
    if (headers !== '') args.push('-headers', headers);
    args.push('-i', input);
    const timeoutMs = typeof o.timeoutMs === 'number' && Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 15000;
    let stderr = '';
    try {
      if (typeof o.runImpl === 'function') {
        const r = await o.runImpl(ffmpegPath, args, timeoutMs);
        stderr = typeof r === 'string' ? r : (typeof r?.stderr === 'string' ? r.stderr : '');
      } else {
        stderr = await new Promise((resolve) => {
          let out = ''; let done = false; let timer = null; let child = null;
          const finish = (v) => { if (done) return; done = true; if (timer !== null) clearTimeout(timer); resolve(v); };
          try { child = spawn(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); }
          catch { finish(''); return; }
          timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } finish(out); }, timeoutMs);
          timer?.unref?.();
          child.stderr?.on('data', (chunk) => { if (out.length < 12000) out += String(chunk); });
          child.on('error', () => finish(out));
          child.on('close', () => finish(out));
        });
      }
    } catch { return fail('probe-failed', '读不到视频信息'); }
    const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(String(stderr || ''));
    if (!m) return fail('no-duration', '读不到视频时长');
    const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (!Number.isFinite(sec) || sec <= 0) return fail('no-duration', '读不到视频时长');
    return { ok: true, durationSec: sec };
  } catch { return fail('probe-failed', '读不到视频信息'); }
}

function spawnRun(bin, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    let stderr = ''; let settled = false; let timer = null; let child = null;
    const finish = (fn, value) => { if (settled) return false; settled = true; if (timer !== null) clearTimeout(timer); fn(value); return true; };
    try { child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); }
    catch (error) { reject(new Error(`启动 ffmpeg 失败：${error?.message ?? error}`)); return; }
    timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } finish(reject, new Error(`ffmpeg 超时（${timeoutMs}ms）`)); }, timeoutMs);
    timer?.unref?.();
    child.stderr?.on('data', (chunk) => { if (stderr.length < 4000) stderr += String(chunk); });
    child.on('error', (error) => finish(reject, new Error(`ffmpeg 起不来：${error?.message ?? error}`)));
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code === 0) { finish(resolve); return; }
      finish(reject, new Error(`ffmpeg 退出码 ${code ?? signal ?? '?'}：${stderr.trim().slice(-300) || '没有输出'}`));
    });
  });
}
function fileOk(p) {
  try { const s = fs.statSync(p); return s.isFile() && s.size > 0; } catch { return false; }
}
function removeDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 清理失败不抛 */ } }

/**
 * 通用「看画面」：视频输入 → 故事板 JPG（每格烧格号+时间码）。
 * opts: {input, durationSec, frames?, minGapSec?, ffmpegPath, inputHeaders?, tmpDir?, fontFile?, runImpl?, perFrameTimeoutMs?, startSec?, endSec?}
 * 可选 startSec/endSec（秒）：只抽这一段（细看回看用），时间码仍标整条视频里的真实时间；帧数缺省按粗看分档。
 * 返回 {ok:true, image:{bytes,mediaType:'image/jpeg',width,height,name}, cells:[{cell,frameNo,t,timecode,missing?}], grid:{cols,rows}, durationSec, missingCells}
 * 或 {ok:false, why:'bad-args'|'no-ffmpeg'|'no-frames'|'extract-failed'|'tile-failed', message}。永不抛。
 */
export async function buildStoryboard(opts = {}) {
  let dir = null;
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const input = typeof o.input === 'string' && o.input.trim() !== '' ? o.input : '';
    if (input === '') return fail('bad-args', '缺视频输入');
    const ffmpegPath = typeof o.ffmpegPath === 'string' ? o.ffmpegPath : '';
    if (ffmpegPath === '') return fail('no-ffmpeg', '缺 ffmpeg，抽不了画面');
    const durationSec = typeof o.durationSec === 'number' && Number.isFinite(o.durationSec) && o.durationSec > 0 ? o.durationSec : 0;
    if (!(durationSec > 0)) return fail('no-frames', '不知道视频时长，抽不了画面');
    const rawFrames = Number.isInteger(o.frames) && o.frames >= 1 ? Math.min(o.frames, STORYBOARD_MAX_CELLS) : coarseFrameCount(durationSec);
    // 可选时间段 [startSec, endSec]：只抽这段，时间点仍按整条视频算，方便她拿时间码再回看。
    let startSec = 0;
    let endSec = durationSec;
    if (typeof o.startSec === 'number' && Number.isFinite(o.startSec) && typeof o.endSec === 'number' && Number.isFinite(o.endSec)) {
      const s0 = Math.max(0, Math.min(durationSec, o.startSec));
      const e0 = Math.max(0, Math.min(durationSec, o.endSec));
      if (e0 > s0) { startSec = s0; endSec = e0; }
    }
    const spanSec = endSec - startSec;
    const gapSec = typeof o.minGapSec === 'number' && Number.isFinite(o.minGapSec) && o.minGapSec >= 0
      ? o.minGapSec
      : Math.min(STORYBOARD_MIN_GAP_SEC, Math.max(1, spanSec / rawFrames));
    const slots = framesFor({ durationSec: spanSec, maxFrames: rawFrames, minGapSec: gapSec });
    if (!slots.length) return fail('no-frames', '时长太短，抽不了画面');
    // 每段取中点：短片也不会正好落在 0 秒黑场或片尾；时间码按实际采样秒向下取整。
    const n = slots.length;
    const times = Array.from({ length: n }, (_, i) => Math.round(Math.min(endSec - 0.01, startSec + ((i + 0.5) * spanSec) / n) * 1000) / 1000);
    const sb = storyboardPlan(times.map((t, i) => ({ frameNo: i + 1, t })), { cellsMax: rawFrames });
    if (!sb || sb.ok !== true || !Array.isArray(sb.cells) || sb.cells.length === 0) return fail('no-frames', '抽帧计划是空的');
    const planned = sb.cells;

    const tmpRoot = typeof o.tmpDir === 'string' && o.tmpDir !== '' ? o.tmpDir : os.tmpdir();
    dir = fs.mkdtempSync(path.join(tmpRoot, 'dsh-perch-sb-'));
    const headers = typeof o.inputHeaders === 'string' && o.inputHeaders !== '' ? o.inputHeaders : '';
    const fontFile = o.fontFile === undefined ? findStoryboardFont() : (typeof o.fontFile === 'string' && o.fontFile !== '' ? o.fontFile : null);
    const run = typeof o.runImpl === 'function' ? o.runImpl : spawnRun;
    const frameTimeout = typeof o.perFrameTimeoutMs === 'number' && Number.isFinite(o.perFrameTimeoutMs) && o.perFrameTimeoutMs > 0 ? o.perFrameTimeoutMs : STORYBOARD_FRAME_TIMEOUT_MS;
    const tileTimeout = typeof o.tileTimeoutMs === 'number' && Number.isFinite(o.tileTimeoutMs) && o.tileTimeoutMs > 0 ? o.tileTimeoutMs : STORYBOARD_TILE_TIMEOUT_MS;
    const pad2 = (n) => String(n).padStart(2, '0');

    async function extractFrame(cell, index) {
      const output = path.join(dir, `cell-${pad2(index + 1)}.jpg`);
      const base = extractFrameArgs({ input, output, atSec: cell.t });
      if (!base) return false;
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', ...base.slice(0, 2)];
      if (headers !== '') args.push('-headers', headers);
      args.push(...base.slice(2, 6), '-vf', cellFilter(cell, fontFile, false), '-q:v', '2', ...base.slice(6));
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try { await run(ffmpegPath, args, frameTimeout); } catch { /* 重试一次 */ }
        if (fileOk(output)) return true;
      }
      return false;
    }
    async function makeMissingCell(cell, index) {
      const output = path.join(dir, `cell-${pad2(index + 1)}.jpg`);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=0x202020:s=${STORYBOARD_CELL_WIDTH}x${STORYBOARD_CELL_HEIGHT}:d=1`, '-frames:v', '1', '-vf', cellFilter(cell, fontFile, true), '-q:v', '2', output];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try { await run(ffmpegPath, args, frameTimeout); } catch { /* 重试一次 */ }
        if (fileOk(output)) return true;
      }
      return false;
    }
    async function makeBlankCell(index) {
      const output = path.join(dir, `cell-${pad2(index + 1)}.jpg`);
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=black:s=${STORYBOARD_CELL_WIDTH}x${STORYBOARD_CELL_HEIGHT}:d=1`, '-frames:v', '1', '-q:v', '2', output];
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try { await run(ffmpegPath, args, frameTimeout); } catch { /* 重试一次 */ }
        if (fileOk(output)) return true;
      }
      return false;
    }

    const got = new Array(planned.length).fill(false);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next; next += 1;
        if (i >= planned.length) return;
        got[i] = await extractFrame(planned[i], i);
      }
    };
    const workers = Math.max(1, Math.min(STORYBOARD_CONCURRENCY, planned.length));
    await Promise.all(Array.from({ length: workers }, () => worker()));

    const missing = [];
    for (let i = 0; i < planned.length; i += 1) {
      if (got[i]) continue;
      missing.push(planned[i].cell);
      const made = await makeMissingCell(planned[i], i);
      if (!made) return fail('extract-failed', '抽帧失败');
    }

    const grid = gridForCells(planned.length);
    const totalCells = grid.cols * grid.rows;
    for (let k = planned.length; k < totalCells; k += 1) {
      const made = await makeBlankCell(k);
      if (!made) return fail('extract-failed', '抽帧失败');
    }

    const outPath = path.join(dir, 'storyboard.jpg');
    const tileArgs = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-framerate', '1', '-i', path.join(dir, 'cell-%02d.jpg'), '-vf', `tile=${grid.cols}x${grid.rows}:padding=${STORYBOARD_PADDING}:margin=${STORYBOARD_MARGIN}:color=black`, '-frames:v', '1', '-q:v', '2', outPath];
    try { await run(ffmpegPath, tileArgs, tileTimeout); } catch { return fail('tile-failed', '拼故事板失败'); }
    if (!fileOk(outPath)) return fail('tile-failed', '拼故事板失败');
    let bytes;
    try { bytes = fs.readFileSync(outPath); } catch { return fail('tile-failed', '拼故事板失败'); }
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) return fail('tile-failed', '拼故事板失败');
    const width = grid.cols * STORYBOARD_CELL_WIDTH + (grid.cols - 1) * STORYBOARD_PADDING + STORYBOARD_MARGIN * 2;
    const height = grid.rows * STORYBOARD_CELL_HEIGHT + (grid.rows - 1) * STORYBOARD_PADDING + STORYBOARD_MARGIN * 2;
    const missingSet = new Set(missing);
    const cells = planned.map((c) => (missingSet.has(c.cell) ? { ...c, missing: true } : { ...c }));
    return {
      ok: true,
      image: { bytes, mediaType: 'image/jpeg', width, height, name: `perch-storyboard-${randomUUID().slice(0, 8)}.jpg` },
      cells,
      grid,
      durationSec,
      missingCells: missing,
    };
  } catch {
    return fail('extract-failed', '抽帧失败');
  } finally {
    if (dir !== null) removeDir(dir);
  }
}
