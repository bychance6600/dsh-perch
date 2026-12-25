// 第 5 层·看画面通用内核：格数→网格、字体定位、均布抽帧+烧格号时间码+拼图（注入 ffmpeg）以及真实 ffmpeg 最小回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gridForCells, findStoryboardFont, buildStoryboard, probeVideoDuration, coarseFrameCount, STORYBOARD_CELL_WIDTH, STORYBOARD_CELL_HEIGHT } from '../../src/storyboard.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-storyboard-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

test('gridForCells / findStoryboardFont：≤12 格行优先网格与系统字体探测；坏入参不抛', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => { const g = gridForCells(n); return `${g.cols}x${g.rows}`; }),
    ['1x1', '2x1', '2x2', '2x2', '3x2', '3x2', '3x3', '3x3', '3x3', '4x3', '4x3', '4x3']);
  for (const bad of [0, -1, 1.5, '3', null, undefined, NaN]) assert.equal(gridForCells(bad), null);
  const wf = findStoryboardFont({ platform: 'win32', existsImpl: (p) => p.toLowerCase().endsWith('segoeui.ttf') });
  assert.ok(wf && wf.toLowerCase().endsWith('fonts\\segoeui.ttf'), String(wf));
  assert.equal(findStoryboardFont({ platform: 'linux', existsImpl: (p) => p === '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf' }), '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');
  assert.equal(findStoryboardFont({ platform: 'linux', existsImpl: () => false }), null);
  assert.equal(findStoryboardFont({ platform: 'win32', existsImpl: () => { throw new Error('fs'); } }), null);
});

test('buildStoryboard：均布 4 格、每格烧格号+时间码、头信息传入抽帧、tile 拼图、返回图片与清理临时目录', async (t) => {
  const d = TMP(t); const calls = [];
  const runImpl = async (bin, args) => { calls.push({ bin, args }); fs.writeFileSync(args.at(-1), JPEG); };
  const r = await buildStoryboard({
    input: 'https://upos.example/v.mp4', durationSec: 60, frames: 4, ffmpegPath: 'ffmpeg-x',
    inputHeaders: 'Referer: https://www.bilibili.com/\r\nUser-Agent: test\r\n', tmpDir: d,
    fontFile: 'C:/Windows/Fonts/arial.ttf', runImpl,
  });
  assert.equal(r.ok, true);
  assert.equal(r.image.mediaType, 'image/jpeg');
  assert.ok(Buffer.isBuffer(r.image.bytes) && r.image.bytes.equals(JPEG));
  assert.match(r.image.name, /^perch-storyboard-[0-9a-f]{8}\.jpg$/);
  assert.equal(r.image.width, 2 * STORYBOARD_CELL_WIDTH + 6 + 12);
  assert.equal(r.image.height, 2 * STORYBOARD_CELL_HEIGHT + 6 + 12);
  assert.deepEqual(r.grid, { cols: 2, rows: 2 });
  assert.deepEqual(r.cells, [
    { cell: 1, frameNo: 1, t: 7.5, timecode: '00:07' },
    { cell: 2, frameNo: 2, t: 22.5, timecode: '00:22' },
    { cell: 3, frameNo: 3, t: 37.5, timecode: '00:37' },
    { cell: 4, frameNo: 4, t: 52.5, timecode: '00:52' },
  ]);
  assert.deepEqual(r.missingCells, []);
  assert.equal(calls.length, 5, '4 次抽帧 + 1 次拼图');
  for (let i = 0; i < 4; i += 1) {
    const args = calls[i].args;
    assert.equal(calls[i].bin, 'ffmpeg-x');
    assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2), ['-ss', String([7.5, 22.5, 37.5, 52.5][i])]);
    assert.deepEqual(args.slice(args.indexOf('-headers'), args.indexOf('-headers') + 2), ['-headers', 'Referer: https://www.bilibili.com/\r\nUser-Agent: test\r\n']);
    const vf = args[args.indexOf('-vf') + 1];
    assert.ok(vf.includes('scale=320:240:force_original_aspect_ratio=decrease'));
    assert.ok(vf.includes(`drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf'`));
    assert.ok(vf.includes(`text='${i + 1} ${['00\\:07', '00\\:22', '00\\:37', '00\\:52'][i]}'`), '格号与时间码烧进图内');
  }
  const tile = calls[4].args;
  assert.ok(tile.includes('tile=2x2:padding=6:margin=6:color=black'));
  assert.ok(tile.some((x) => typeof x === 'string' && x.includes('cell-%02d.jpg')));
  assert.deepEqual(readdirSync(d), [], '临时抽帧目录已清理');
});

test('buildStoryboard：补空格子、个别帧失败时保留其余并标缺帧，仍拼出完整网格', async (t) => {
  const d = TMP(t); const calls = [];
  const runImpl = async (_bin, args) => {
    calls.push(args);
    const out = args.at(-1);
    if (args.includes('tile=3x2:padding=6:margin=6:color=black')) { fs.writeFileSync(out, JPEG); return; }
    if (args.includes('lavfi')) { fs.writeFileSync(out, JPEG); return; }
    if (String(out).includes('cell-02.jpg')) return; // 第 2 格两次都抽失败 → 走缺帧占位
    fs.writeFileSync(out, JPEG);
  };
  const r = await buildStoryboard({ input: 'in.mp4', durationSec: 50, frames: 5, ffmpegPath: 'ffmpeg-x', tmpDir: d, fontFile: 'C:/a.ttf', runImpl });
  assert.equal(r.ok, true);
  assert.deepEqual(r.grid, { cols: 3, rows: 2 });
  assert.equal(r.cells.length, 5);
  assert.deepEqual(r.cells.map((c) => c.cell), [1, 2, 3, 4, 5]);
  assert.equal(r.cells[1].missing, true);
  assert.deepEqual(r.missingCells, [2]);
  assert.equal(calls.filter((a) => a.includes('tile=3x2:padding=6:margin=6:color=black')).length, 1);
  assert.equal(calls.filter((a) => a.includes('lavfi') && a.some((x) => String(x).includes('s=320x240'))).length >= 2, true, '缺帧占位 + 第 6 格补黑');
  assert.ok(calls.some((a) => a.some((x) => typeof x === 'string' && x.includes('缺帧'))), '缺帧格在图上标出来');
  assert.deepEqual(readdirSync(d), []);
});

test('buildStoryboard：坏参数/缺 ffmpeg/坏时长/抽帧全败/拼图败 → 明确失败；临时目录清理', async (t) => {
  const d = TMP(t);
  assert.deepEqual([(await buildStoryboard({})).why], ['bad-args']);
  assert.deepEqual([(await buildStoryboard({ input: 'x', durationSec: 10 })).why], ['no-ffmpeg']);
  assert.deepEqual([(await buildStoryboard({ input: 'x', durationSec: 0, ffmpegPath: 'f' })).why], ['no-frames']);
  assert.deepEqual([(await buildStoryboard({ input: 'x', durationSec: NaN, ffmpegPath: 'f' })).why], ['no-frames']);
  let r = await buildStoryboard({ input: 'x', durationSec: 10, frames: 2, ffmpegPath: 'f', tmpDir: d, fontFile: 'f', runImpl: async () => { throw new Error('boom'); } });
  assert.equal(r.ok, false); assert.equal(r.why, 'extract-failed');
  assert.deepEqual(readdirSync(d), []);
  let count = 0;
  r = await buildStoryboard({ input: 'x', durationSec: 10, frames: 2, ffmpegPath: 'f', tmpDir: d, fontFile: 'f', runImpl: async (_b, args) => {
    count += 1;
    if (args.includes('tile=2x1:padding=6:margin=6:color=black')) throw new Error('tile boom');
    fs.writeFileSync(args.at(-1), JPEG);
  } });
  assert.deepEqual([r.ok, r.why], [false, 'tile-failed']);
  assert.ok(count >= 3);
  assert.deepEqual(readdirSync(d), []);
});

test('buildStoryboard 真 ffmpeg：本地小视频 → 真 JPEG 故事板（缺二进制则跳过）', async (t) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const ff = path.resolve(here, '..', '..', 'bin', 'win32-x64', 'ffmpeg.exe');
  if (!fs.existsSync(ff)) { t.skip('当前平台没有随包 ffmpeg'); return; }
  const font = findStoryboardFont();
  if (!font) { t.skip('系统无可用抽帧字体'); return; }
  const d = TMP(t);
  const video = path.join(d, 'tiny.mp4');
  const gen = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=2:duration=6', '-c:v', 'mpeg4', '-q:v', '5', video], { encoding: 'utf8', timeout: 20000 });
  assert.equal(gen.status, 0, gen.stderr);
  const r = await buildStoryboard({ input: video, durationSec: 6, frames: 4, minGapSec: 0, ffmpegPath: ff, tmpDir: d, fontFile: font });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.cells.length, 4);
  assert.equal(r.cells[0].timecode, '00:00');
  assert.equal(r.cells[3].timecode, '00:05');
  assert.deepEqual(r.grid, { cols: 2, rows: 2 });
  assert.equal(r.image.bytes.subarray(0, 2).toString('hex'), 'ffd8');
  assert.ok(r.image.bytes.length > 1000);
  assert.deepEqual(readdirSync(d).filter((x) => x.startsWith('dsh-perch-sb-')), []);
});

test('probeVideoDuration：解析 ffmpeg stderr 的 Duration；缺参数/坏输出/异常 → 明确失败', async () => {
  const argsSeen = [];
  const runImpl = async (bin, args) => { argsSeen.push({ bin, args }); return { code: 1, stderr: '  Duration: 00:02:47.25, start: 0.000000, bitrate: 1000 kb/s\n' }; };
  let r = await probeVideoDuration('https://cdn.example/v.mp4', { ffmpegPath: 'ffmpeg-x', inputHeaders: 'User-Agent: t\r\n', runImpl });
  assert.equal(r.ok, true); assert.equal(r.durationSec, 167.25);
  assert.equal(argsSeen[0].bin, 'ffmpeg-x');
  assert.deepEqual(argsSeen[0].args.slice(argsSeen[0].args.indexOf('-headers'), argsSeen[0].args.indexOf('-headers') + 2), ['-headers', 'User-Agent: t\r\n']);
  assert.deepEqual(argsSeen[0].args.slice(-2), ['-i', 'https://cdn.example/v.mp4']);
  assert.deepEqual([(await probeVideoDuration('x', { runImpl })).why], ['no-ffmpeg']);
  assert.deepEqual([(await probeVideoDuration('', { ffmpegPath: 'f', runImpl })).why], ['bad-args']);
  r = await probeVideoDuration('x', { ffmpegPath: 'f', runImpl: async () => ({ code: 1, stderr: 'no duration here' }) });
  assert.deepEqual([r.ok, r.why], [false, 'no-duration']);
  r = await probeVideoDuration('x', { ffmpegPath: 'f', runImpl: async () => ({ code: 1, stderr: 'Duration: 00:00:00.00,' }) });
  assert.deepEqual([r.ok, r.why], [false, 'no-duration']);
  r = await probeVideoDuration('x', { ffmpegPath: 'f', runImpl: async () => { throw new Error('boom'); } });
  assert.deepEqual([r.ok, r.why], [false, 'probe-failed']);
});
test('buildStoryboard：短频自适应格数（默认间隔不会把 6 秒视频压成 1 格）', async (t) => {
  const d = TMP(t);
  const calls = [];
  const runImpl = async (_bin, args) => { calls.push(args); fs.writeFileSync(args.at(-1), JPEG); };
  const r = await buildStoryboard({ input: 'in.mp4', durationSec: 6, frames: 4, ffmpegPath: 'f', tmpDir: d, fontFile: 'f', runImpl });
  assert.equal(r.ok, true);
  assert.equal(r.cells.length, 4);
  assert.ok(r.cells.every((c) => c.t > 0 && c.t < 6));
});

test('粗看按时长分档；细看 startSec/endSec 只抽那一段，时间码仍标整条视频的时间', async (t) => {
  assert.deepEqual([5, 20, 21, 90, 91, 300, 301, 3600].map(coarseFrameCount), [4, 4, 5, 5, 6, 6, 8, 8]);
  const d = TMP(t);
  const runImpl = async (_bin, args) => { fs.writeFileSync(args.at(-1), JPEG); };
  // 默认不传 frames：10 秒视频自动 4 格
  let r = await buildStoryboard({ input: 'in.mp4', durationSec: 10, ffmpegPath: 'ffmpeg-x', tmpDir: d, fontFile: 'f', runImpl });
  assert.equal(r.ok, true);
  assert.equal(r.cells.length, 4);
  // 只看 20–40 秒，时间码仍是整条视频里的 00:22 / 00:27 / 00:32 / 00:37
  r = await buildStoryboard({ input: 'in.mp4', durationSec: 60, frames: 4, startSec: 20, endSec: 40, ffmpegPath: 'ffmpeg-x', tmpDir: d, fontFile: 'f', runImpl });
  assert.equal(r.ok, true);
  assert.deepEqual(r.cells.map((c) => c.t), [22.5, 27.5, 32.5, 37.5]);
  assert.deepEqual(r.cells.map((c) => c.timecode), ['00:22', '00:27', '00:32', '00:37']);
  // 范围越过片尾会被夹到时长内；非法范围退回整条
  r = await buildStoryboard({ input: 'in.mp4', durationSec: 30, frames: 2, startSec: 25, endSec: 999, ffmpegPath: 'ffmpeg-x', tmpDir: d, fontFile: 'f', runImpl });
  assert.equal(r.ok, true);
  assert.ok(r.cells.every((c) => c.t >= 25 && c.t < 30));
});
