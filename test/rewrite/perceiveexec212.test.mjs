import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ocrAltText, hardSubtitlePriority, keyframePlan, thumbnailPlan, timecodeOf, collagePlan, gifHint,
  transcribeCacheKey, createTranscribeCache, voiceprintState, assetManifest, assetCompatible,
  assetNeedsUpdate, assetVerdict, FFMPEG_LICENSE_NOTE, describeFfmpegAsset,
} from '../../src/perceiveexec.js';
import { framesFor } from '../../src/executor.js';
const rev = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const BAD = { ok: false, why: 'bad-args' };
const THROWING = new Proxy({}, { get() { throw new Error('boom'); } });
const SHA = 'A'.repeat(64);
test('域1 ocrAltText：join、空行/坏项跳过、码点截断不切代理对、坏 maxChars 回 500、不改入参', () => {
  assert.deepEqual(ocrAltText({ lines: ['第一行', '', '   ', 7, null, '第二行'] }), { ok: true, text: '第一行\n第二行', truncated: false });
  assert.deepEqual(ocrAltText({ lines: [] }), { ok: true, text: '', truncated: false });
  assert.deepEqual(ocrAltText({ lines: ['', 3] }), { ok: true, text: '', truncated: false });
  const emoji = 'a'.repeat(118) + '😀';
  const exact = ocrAltText({ lines: [emoji], maxChars: 119 });
  assert.deepEqual(exact, { ok: true, text: emoji, truncated: false });
  assert.equal(Array.from(exact.text).length, 119); assert.ok(exact.text.endsWith('😀'));
  const cut = ocrAltText({ lines: [emoji], maxChars: 118 });
  assert.deepEqual(cut, { ok: true, text: 'a'.repeat(118), truncated: true });
  const odd = ocrAltText({ lines: ['😀😀'], maxChars: 1 });
  assert.deepEqual(odd, { ok: true, text: '😀', truncated: true });
  assert.equal(ocrAltText({ lines: ['a'.repeat(600)], maxChars: 0 }).text.length, 500);
  const over = ocrAltText({ lines: ['a'.repeat(600)], maxChars: -3 });
  assert.equal(over.text.length, 500); assert.equal(over.truncated, true);
  assert.equal(ocrAltText({ lines: ['a'.repeat(600)], maxChars: 'x' }).truncated, true);
  assert.equal(ocrAltText({ lines: ['a'.repeat(600)], maxChars: 1.5 }).text.length, 500);
  assert.equal(ocrAltText({ lines: ['a'.repeat(600)], maxChars: NaN }).text.length, 500);
  for (const b of [null, undefined, 7, 'x', {}, { lines: 'abc' }, { lines: null }, rev(), { lines: THROWING }]) assert.deepEqual(ocrAltText(b), BAD);
  const inp = { lines: ['x', '', 'y'], maxChars: 10 }; const snap = structuredClone(inp);
  ocrAltText(inp); assert.deepEqual(inp, snap);
  assert.deepEqual(ocrAltText(Object.freeze({ lines: Object.freeze(['a', 'b']) })), { ok: true, text: 'a\nb', truncated: false });
});
test('域1 hardSubtitlePriority：ASR 缺 → 先硬字幕 OCR；坏输入按 false', () => {
  assert.deepEqual(hardSubtitlePriority({ asrAvailable: true, hasHardSubtitles: true }), { ok: true, mode: 'asr', reason: 'asr' });
  assert.deepEqual(hardSubtitlePriority({ asrAvailable: true, hasHardSubtitles: false }), { ok: true, mode: 'asr', reason: 'asr' });
  assert.deepEqual(hardSubtitlePriority({ asrAvailable: false, hasHardSubtitles: true }), { ok: true, mode: 'hard-subtitle-ocr', reason: 'no-asr' });
  assert.deepEqual(hardSubtitlePriority({ asrAvailable: false, hasHardSubtitles: false }), { ok: true, mode: 'none', reason: 'no-asr-no-subtitle' });
  assert.deepEqual(hardSubtitlePriority({ hasHardSubtitles: true }), { ok: true, mode: 'hard-subtitle-ocr', reason: 'no-asr' });
  for (const b of [{}, { asrAvailable: 'true', hasHardSubtitles: 1 }, { hasHardSubtitles: 'yes' }, null, 7, rev(), THROWING]) assert.deepEqual(hardSubtitlePriority(b), { ok: true, mode: 'none', reason: 'no-asr-no-subtitle' });
});
test('域1 keyframePlan：复用 framesFor；坏 → 空计划', () => {
  const p = keyframePlan({ durationSec: 60 });
  assert.deepEqual(p, { ok: true, frames: framesFor({ durationSec: 60, maxFrames: 6, minGapSec: 5 }) });
  assert.equal(p.frames.length, 6);
  assert.deepEqual(keyframePlan({ durationSec: 12, maxFrames: 3, minGapSec: 5 }).frames, framesFor({ durationSec: 12, maxFrames: 3, minGapSec: 5 }));
  for (const b of [{ durationSec: 'x' }, { durationSec: -1 }, {}, null, 7, rev(), THROWING]) assert.deepEqual(keyframePlan(b), { ok: true, frames: [] });
  const inp = { durationSec: 60 }; keyframePlan(inp); assert.deepEqual(inp, { durationSec: 60 });
});
test('域1 thumbnailPlan：args 含 -ss/-i/-frames:v 1/-vf scale=W:-2/-y；坏 width/input/output/atSec → bad-args', () => {
  assert.deepEqual(thumbnailPlan({ input: 'in.mp4', output: 'o.png' }), { ok: true, args: ['-ss', '0', '-i', 'in.mp4', '-frames:v', '1', '-vf', 'scale=320:-2', '-y', 'o.png'] });
  assert.deepEqual(thumbnailPlan({ input: 'in.mp4', output: 'o.png', atSec: 3.5, width: 640 }).args, ['-ss', '3.5', '-i', 'in.mp4', '-frames:v', '1', '-vf', 'scale=640:-2', '-y', 'o.png']);
  assert.equal(thumbnailPlan({ input: 'in.mp4', output: 'o.png', width: 1 }).args[7], 'scale=1:-2');
  assert.equal(thumbnailPlan({ input: 'in.mp4', output: 'o.png', width: 4096 }).args[7], 'scale=4096:-2');
  for (const w of [0, -1, 4097, 1.5, '320', NaN, Infinity]) assert.deepEqual(thumbnailPlan({ input: 'i', output: 'o', width: w }), BAD);
  for (const [i, o] of [['', 'o'], ['  ', 'o'], [3, 'o'], ['i', ''], ['i', null], [undefined, 'o'], ['i', 7]]) assert.deepEqual(thumbnailPlan({ input: i, output: o }), BAD);
  for (const at of [-1, NaN, Infinity, '0', null]) assert.deepEqual(thumbnailPlan({ input: 'i', output: 'o', atSec: at }), BAD);
  for (const b of [null, 7, rev(), THROWING]) assert.deepEqual(thumbnailPlan(b), BAD);
  const inp = Object.freeze({ input: 'i', output: 'o', atSec: 2, width: 100 }); thumbnailPlan(inp); assert.deepEqual(inp, { input: 'i', output: 'o', atSec: 2, width: 100 });
});
test('域1 timecodeOf：0/65/3661/3599/3600、小数取整、坏 → null', () => {
  assert.equal(timecodeOf(0), '00:00'); assert.equal(timecodeOf(65), '01:05'); assert.equal(timecodeOf(3661), '1:01:01');
  assert.equal(timecodeOf(3599), '59:59'); assert.equal(timecodeOf(3600), '1:00:00'); assert.equal(timecodeOf(65.9), '01:05');
  for (const b of [-1, NaN, Infinity, '65', null, undefined, {}, rev()]) assert.equal(timecodeOf(b), null);
});
test('域1 collagePlan：网格行优先/timecode/截断 truncated/坏 cols·rows → bad-args', () => {
  const r = collagePlan({ frames: [0, 5, 10, 15, 20], cols: 2, rows: 2 });
  assert.deepEqual(r, {
    ok: true, grid: { cols: 2, rows: 2 }, truncated: true,
    cells: [
      { index: 0, t: 0, row: 0, col: 0, timecode: '00:00' },
      { index: 1, t: 5, row: 0, col: 1, timecode: '00:05' },
      { index: 2, t: 10, row: 1, col: 0, timecode: '00:10' },
      { index: 3, t: 15, row: 1, col: 1, timecode: '00:15' },
    ],
  });
  const r2 = collagePlan({ frames: [0, 65, 3661], cols: 3, rows: 1 });
  assert.equal(r2.truncated, false); assert.deepEqual(r2.cells.map((c) => c.timecode), ['00:00', '01:05', '1:01:01']); assert.deepEqual(r2.cells.map((c) => c.col), [0, 1, 2]);
  const r3 = collagePlan({ frames: ['x', 5, NaN, -1, 10], cols: 1, rows: 3 });
  assert.deepEqual(r3.cells.map((c) => [c.index, c.t, c.row, c.col]), [[0, 5, 0, 0], [1, 10, 1, 0]]); assert.equal(r3.truncated, false);
  assert.deepEqual(collagePlan({ frames: [], cols: 1, rows: 1 }), { ok: true, grid: { cols: 1, rows: 1 }, cells: [], truncated: false });
  for (const [c, ro] of [[0, 1], [1, 0], [-1, 1], [1, -1], [1.5, 1], ['2', 2], [2, '2'], [NaN, 1], [undefined, 1]]) assert.deepEqual(collagePlan({ frames: [1], cols: c, rows: ro }), BAD);
  for (const f of ['abc', null, undefined, {}]) assert.deepEqual(collagePlan({ frames: f, cols: 1, rows: 1 }), BAD);
  for (const b of [null, 7, rev(), THROWING]) assert.deepEqual(collagePlan(b), BAD);
  const inp = Object.freeze({ frames: Object.freeze([1, 2]), cols: 2, rows: 1 }); collagePlan(inp); assert.deepEqual(inp.frames, [1, 2]);
});
test('域1 gifHint：isGif true/false；不读文件、不改入参', () => {
  assert.deepEqual(gifHint({ isGif: true, file: 'nope.gif' }), { ok: true, gif: true, hint: 'GIF 只取第一帧' }); assert.deepEqual(gifHint({ isGif: false, file: 'nope.gif' }), { ok: true, gif: false, hint: '' });
  for (const b of [{}, { isGif: 1 }, { isGif: 'true' }, null, 7, rev(), THROWING]) assert.deepEqual(gifHint(b), { ok: true, gif: false, hint: '' });
  const inp = Object.freeze({ isGif: true, file: '/no/such/file.gif' }); gifHint(inp); assert.equal(inp.isGif, true);
});
test('域2 转写缓存 key：sha256 hex 只含 mediaId/model/version/lang；缺字段 null；不含原文/路径', () => {
  const base = { mediaId: 'media/secret-clip.mp4', model: 'whisper-x', version: '2', lang: 'zh' };
  const k = transcribeCacheKey(base); assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(k, transcribeCacheKey({ ...base })); assert.equal(k, createTranscribeCache().key(base));
  assert.notEqual(k, transcribeCacheKey({ ...base, version: '3' })); assert.notEqual(k, transcribeCacheKey({ ...base, model: 'whisper-y' }));
  assert.notEqual(k, transcribeCacheKey({ ...base, lang: 'en' })); assert.notEqual(k, transcribeCacheKey({ ...base, mediaId: 'media/other.mp4' }));
  assert.notEqual(k, transcribeCacheKey({ mediaId: 'a', model: 'm', version: '1' }));
  assert.ok(!k.includes('secret')); assert.ok(!k.includes('media/')); assert.ok(!k.includes('whisper')); assert.ok(!k.includes('zh'));
  assert.equal(transcribeCacheKey({ mediaId: 'a', model: 'm', version: '1', lang: 5 }), transcribeCacheKey({ mediaId: 'a', model: 'm', version: '1' }));
  for (const b of [{}, { mediaId: 'a' }, { mediaId: 'a', model: 'm' }, { mediaId: 'a', model: 'm', version: '' }, { mediaId: ' ', model: 'm', version: '1' }, { mediaId: 1, model: 'm', version: '1' }, null, 7, rev(), THROWING]) assert.equal(transcribeCacheKey(b), null);
});
test('域2 createTranscribeCache：set/get/命中提升 LRU/超上限淘汰最久/更新/clear/坏参不抛', () => {
  const c = createTranscribeCache({ maxEntries: 2 });
  assert.equal(c.set('a', 1), true); assert.equal(c.set('b', 2), true);
  assert.equal(c.get('a'), 1); assert.equal(c.set('c', 3), true); assert.equal(c.get('b'), undefined); // a 提升为最近，b 被淘汰
  assert.equal(c.get('a'), 1); assert.equal(c.get('c'), 3);
  c.set('a', 9); assert.equal(c.get('a'), 9); assert.equal(c.get('c'), 3);
  assert.equal(c.set('c', 4), true); assert.equal(c.get('a'), 9); assert.equal(c.get('c'), 4);
  assert.equal(c.set('', 1), false); assert.equal(c.set('x', undefined), false); assert.equal(c.set(null, 1), false);
  assert.equal(c.get(null), undefined); assert.equal(c.get(''), undefined); assert.equal(c.get('zzz'), undefined);
  c.clear(); assert.equal(c.get('a'), undefined); assert.equal(c.get('c'), undefined);
  const d = createTranscribeCache();       // 默认 200
  for (let i = 0; i < 200; i += 1) assert.equal(d.set(`k${i}`, i), true);
  assert.equal(d.get('k0'), 0); assert.equal(d.set('k200', 200), true); // k0 提升，淘汰最久的 k1
  assert.equal(d.get('k1'), undefined); assert.equal(d.get('k0'), 0); assert.equal(d.get('k200'), 200);
  for (const o of [null, 7, 'x', rev(), THROWING, { maxEntries: 0 }, { maxEntries: -1 }, { maxEntries: 1.5 }, { maxEntries: 'x' }]) {
    const z = createTranscribeCache(o); assert.equal(z.set('a', 1), true); assert.equal(z.get('a'), 1);
  }
  const c1 = createTranscribeCache({ maxEntries: 1 }); c1.set('a', 1); c1.set('b', 2); assert.equal(c1.get('a'), undefined); assert.equal(c1.get('b'), 2);
});
test('域2 voiceprintState：unknown/uncertain/matched；阈值与 speaker；坏参 uncertain', () => {
  assert.deepEqual(voiceprintState({ available: false, matched: true, score: 0.99, speaker: 'her' }), { state: 'unknown', speaker: null });
  assert.deepEqual(voiceprintState({}), { state: 'unknown', speaker: null });
  assert.deepEqual(voiceprintState(null), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: false, score: 0.99, speaker: 'her' }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.69, speaker: 'her' }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.7, speaker: 'her' }), { state: 'matched', speaker: 'her' }); assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.9, speaker: 'other' }), { state: 'matched', speaker: 'other' });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.9 }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.9, speaker: 'owner' }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: NaN, speaker: 'her' }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: '0.9', speaker: 'her' }), { state: 'uncertain', speaker: null });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.6, threshold: 0.5, speaker: 'her' }), { state: 'matched', speaker: 'her' });
  assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.9, threshold: 'x', speaker: 'her' }), { state: 'uncertain', speaker: null }); assert.deepEqual(voiceprintState({ available: true, matched: true, score: 0.9, threshold: NaN, speaker: 'her' }), { state: 'uncertain', speaker: null });
  for (const b of [7, 'x', rev(), THROWING]) assert.deepEqual(voiceprintState(b), { state: 'uncertain', speaker: null });
  const inp = Object.freeze({ available: true, matched: true, score: 0.9, speaker: 'her' }); voiceprintState(inp); assert.equal(inp.speaker, 'her');
});
const GOOD = Object.freeze({ name: 'ffmpeg', version: '1.2.10', platform: 'win32', arch: 'x64', sha256: SHA, sizeBytes: 123 });
test('域2 assetManifest：字段校验、sha256 64hex 小写化、未知字段丢弃、sizeBytes 非负整数、坏 → bad-args', () => {
  assert.deepEqual(assetManifest({ ...GOOD, extra: 'drop-me' }), { ok: true, manifest: { name: 'ffmpeg', version: '1.2.10', platform: 'win32', arch: 'x64', sha256: SHA.toLowerCase(), sizeBytes: 123 } });
  assert.equal(Object.keys(assetManifest({ ...GOOD, extra: 1 }).manifest).length, 6);
  assert.equal(assetManifest({ ...GOOD, sizeBytes: 0 }).ok, true);
  assert.equal(assetManifest({ ...GOOD, name: 'n'.repeat(64) }).ok, true);
  assert.equal(assetManifest({ ...GOOD, sha256: 'a'.repeat(64) }).ok, true);
  const bads = [
    { ...GOOD, name: '' }, { ...GOOD, name: ' ' }, { ...GOOD, name: 'n'.repeat(65) }, { ...GOOD, name: 1 },
    { ...GOOD, version: '' }, { ...GOOD, version: 'v'.repeat(65) }, { ...GOOD, platform: '' }, { ...GOOD, arch: 'a'.repeat(65) }, { ...GOOD, arch: null },
    { ...GOOD, sha256: 'a'.repeat(63) }, { ...GOOD, sha256: 'g'.repeat(64) }, { ...GOOD, sha256: 'a'.repeat(65) }, { ...GOOD, sha256: null },
    { ...GOOD, sizeBytes: -1 }, { ...GOOD, sizeBytes: 1.5 }, { ...GOOD, sizeBytes: '10' }, { ...GOOD, sizeBytes: NaN }, { ...GOOD, sizeBytes: Infinity },
  ];
  for (const b of bads) assert.deepEqual(assetManifest(b), BAD);
  for (const b of [null, 7, {}, rev(), THROWING]) assert.deepEqual(assetManifest(b), BAD);
  const inp = { ...GOOD, extra: 1 }; const snap = structuredClone(inp); assetManifest(inp); assert.deepEqual(inp, snap);
});
test('域2 assetCompatible：platform/arch 精确匹配；assetNeedsUpdate：数值段比较；assetVerdict 组合', () => {
  const m = { name: 'ffmpeg', version: '1.2.10', platform: 'win32', arch: 'x64', sha256: SHA.toLowerCase(), sizeBytes: 1 };
  assert.equal(assetCompatible(m, { platform: 'win32', arch: 'x64' }), true); assert.equal(assetCompatible(m, { platform: 'linux', arch: 'x64' }), false);
  assert.equal(assetCompatible(m, { platform: 'win32', arch: 'arm64' }), false); assert.equal(assetCompatible(m, { platform: 'Win32', arch: 'x64' }), false); assert.equal(assetCompatible(m, {}), false);
  for (const [a, b] of [[null, {}], [m, null], [7, {}], [m, rev()], [rev(), m]]) assert.equal(assetCompatible(a, b), false);
  assert.equal(assetNeedsUpdate('1.2.9', '1.2.10'), true); assert.equal(assetNeedsUpdate('1.9.9', '2.0.0'), true);
  assert.equal(assetNeedsUpdate('1.10', '1.9'), false); assert.equal(assetNeedsUpdate('2.0.0', '1.9.9'), false);
  assert.equal(assetNeedsUpdate('1.2.9', '1.2.9'), false); assert.equal(assetNeedsUpdate('1.2', '1.2.0'), false);
  assert.equal(assetNeedsUpdate('abc', 'abd'), true); assert.equal(assetNeedsUpdate('v1', 'v1'), false); assert.equal(assetNeedsUpdate('v1', '1'), true);
  for (const [a, b] of [['', '1'], ['1', ''], [null, '1'], ['1', undefined], [NaN, '1'], [7, '1'], [rev(), '1'], ['1', rev()]]) assert.equal(assetNeedsUpdate(a, b), true);
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'win32', arch: 'x64' } }), { ok: true, compatible: true, needsUpdate: false, installable: true });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'win32', arch: 'x64' }, current: '1.2.9' }), { ok: true, compatible: true, needsUpdate: true, installable: true });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'win32', arch: 'x64' }, current: '1.2.10' }), { ok: true, compatible: true, needsUpdate: false, installable: false });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'win32', arch: 'x64' }, current: '2.0.0' }), { ok: true, compatible: true, needsUpdate: false, installable: false });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'linux', arch: 'x64' }, current: '1.0.0' }), { ok: true, compatible: false, needsUpdate: true, installable: false });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'linux', arch: 'x64' } }), { ok: true, compatible: false, needsUpdate: false, installable: false });
  assert.deepEqual(assetVerdict({ manifest: m, host: { platform: 'win32', arch: 'x64' }, current: 'abc' }), { ok: true, compatible: true, needsUpdate: true, installable: true });
  for (const b of [null, rev(), { manifest: m, host: THROWING }, { manifest: null, host: { platform: 'win32', arch: 'x64' } }]) assert.deepEqual(assetVerdict(b), { ok: true, compatible: false, needsUpdate: false, installable: false });
});
test('域2 FFMPEG_LICENSE_NOTE / describeFfmpegAsset：静态文本、来源名、无绝对路径、缺 → 看视频用不了', () => {
  assert.equal(typeof FFMPEG_LICENSE_NOTE, 'string'); assert.ok(Object.isFrozen(FFMPEG_LICENSE_NOTE));
  for (const part of ['ffmpeg', 'LGPL/GPL', '随包', '运行时资产']) assert.ok(FFMPEG_LICENSE_NOTE.includes(part));
  const env = describeFfmpegAsset({ resolved: { ok: true, path: '/abs/secret/bin/ffmpeg', source: 'env' } }), bundled = describeFfmpegAsset({ resolved: { ok: true, path: 'C:\\abs\\secret\\ffmpeg.exe', source: 'bundled' } }), fromPath = describeFfmpegAsset({ resolved: { ok: true, path: '/usr/local/bin/ffmpeg', source: 'path' } });
  assert.ok(env.includes('env')); assert.ok(bundled.includes('bundled')); assert.ok(fromPath.includes('path'));
  for (const t of [env, bundled, fromPath]) { assert.ok(!t.includes('/abs')); assert.ok(!t.includes('secret')); assert.ok(!t.includes('C:\\')); assert.ok(!t.includes('/usr/local')); assert.ok(t.includes('ffmpeg')); }
  const missing = describeFfmpegAsset({ resolved: { ok: false, why: 'no-ffmpeg', source: 'env', message: '看视频用不了' } });
  assert.ok(missing.includes('看视频用不了')); assert.ok(!missing.includes('/abs'));
  for (const b of [{ resolved: null }, {}, { resolved: { ok: true, path: '/abs/x', source: 'evil' } }, { resolved: { ok: true, source: 'path' } }, { resolved: { ok: false, source: 'env' } }, null, 7, rev(), THROWING]) assert.ok(describeFfmpegAsset(b).includes('看视频用不了'));
});
test('域3 静态/隔离：仅 node:crypto + ./executor.js；无 fs/网络/子进程/写盘调用；全坏参不抛', () => {
  const src = readFileSync(new URL('../../src/perceiveexec.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import\s.+from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['./executor.js', 'node:crypto']);
  for (const pat of [/node:fs/, /node:child_process/, /child_process/, /node:net/, /node:http/, /node:https/, /node:dns/, /require\(/, /createRequire/, /\b(import|fetch)\s*\(/, /\b(spawn|spawnSync|exec|execSync|execFile|fork|writeFile|writeFileSync|readFileSync|appendFileSync|mkdirSync)\s*\(/]) {
    assert.equal(pat.test(src), false, `源码命中违禁模式：${pat}`);
  }
  assert.ok(src.includes('framesFor(')); assert.ok(src.includes('createHash('));
  const calls = [
    (x) => ocrAltText(x), (x) => hardSubtitlePriority(x), (x) => keyframePlan(x), (x) => thumbnailPlan(x),
    (x) => timecodeOf(x), (x) => collagePlan(x), (x) => gifHint(x), (x) => transcribeCacheKey(x),
    (x) => voiceprintState(x), (x) => assetManifest(x), (x) => assetCompatible(x, x), (x) => assetNeedsUpdate(x, x),
    (x) => assetVerdict(x), (x) => describeFfmpegAsset(x),
  ];
  for (const bad of [null, undefined, 7, 'x', rev(), THROWING]) for (const fn of calls) assert.doesNotThrow(() => fn(bad));
  const c = createTranscribeCache(rev());
  assert.doesNotThrow(() => { c.set('a', 1); c.get('a'); c.clear(); c.key(null); });
});
