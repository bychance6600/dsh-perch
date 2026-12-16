import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import { tmpdir } from 'node:os'; import { join, win32, resolve } from 'node:path';
import { resolveImageInput, resolveFfmpeg, extractFrameArgs, framesFor, speechAssets, describeSpeechAssets, hearVerdict } from '../../src/executor.js';
const mkdir = (t) => { const d = fs.mkdtempSync(join(tmpdir(), 'exec-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const rev = (o) => { const r = Proxy.revocable(o, {}); r.revoke(); return r.proxy; };
const MM = { multimodal: true }, RI = { readImage: true };
test('resolveImageInput：workspace/media/attachment 三源与 multimodal→read_image→no-image-channel', (t) => {
  const root = mkdir(t), other = mkdir(t), ws = join(root, 'workspace'); fs.mkdirSync(ws);
  const inside = join(ws, 'a.png'); fs.writeFileSync(inside, 'x');
  const src = { kind: 'workspace', path: inside }, host = { workspaceRoot: root };
  assert.deepEqual(resolveImageInput({ source: src, caps: MM, host }), { ok: true, via: 'multimodal', source: src });
  assert.deepEqual(resolveImageInput({ source: src, caps: RI, host }), { ok: true, via: 'read_image', source: src });
  assert.deepEqual(resolveImageInput({ source: src, caps: {}, host }), { ok: false, why: 'no-image-channel', message: '现在看不了这张图' });
  for (const bad of [join(ws, '..', 'escape.png'), join(root, 'ledger', 'events.jsonl'), other]) assert.equal(resolveImageInput({ source: { kind: 'workspace', path: bad }, caps: MM, host }).why, 'source-not-allowed');
  try { fs.symlinkSync(other, join(ws, 'out'), 'junction'); } catch { /* 平台不支持 junction 则只测 .. */ }
  if (fs.existsSync(join(ws, 'out'))) assert.equal(resolveImageInput({ source: { kind: 'workspace', path: join(ws, 'out', 'a.png') }, caps: MM, host }).why, 'source-not-allowed');
  assert.equal(resolveImageInput({ source: { kind: 'workspace', path: 'a.png' }, caps: MM, host }).ok, true);
  const mediaRoot = join(root, 'media'); fs.mkdirSync(mediaRoot);
  const mFile = join(mediaRoot, 'st.jpg'); fs.writeFileSync(mFile, 'x');
  const msrc = { kind: 'media', path: mFile }, h2 = { mediaRoot };
  assert.deepEqual(resolveImageInput({ source: msrc, caps: RI, host: h2 }), { ok: true, via: 'read_image', source: msrc });
  for (const bad of [join(mediaRoot, '..', 'workspace', 'a.png'), inside]) assert.equal(resolveImageInput({ source: { kind: 'media', path: bad }, caps: RI, host: h2 }).why, 'source-not-allowed');
  try { fs.symlinkSync(other, join(mediaRoot, 'out'), 'junction'); } catch { /* 同上 */ }
  if (fs.existsSync(join(mediaRoot, 'out'))) assert.equal(resolveImageInput({ source: { kind: 'media', path: join(mediaRoot, 'out', 'a.png') }, caps: RI, host: h2 }).why, 'source-not-allowed');
  assert.equal(resolveImageInput({ source: msrc, caps: MM, host: { paths: { media: mediaRoot } } }).ok, true);
  const at = { kind: 'attachment', id: 'att-1' };
  assert.equal(resolveImageInput({ source: at, caps: MM, host: {} }).why, 'source-not-allowed');
  assert.deepEqual(resolveImageInput({ source: at, caps: MM, host: { attachmentAllowed: (id) => id === 'att-1' } }), { ok: true, via: 'multimodal', source: at });
  assert.equal(resolveImageInput({ source: at, caps: RI, host: { attachments: { authorizedAttachmentIds: ['att-1'] } } }).via, 'read_image');
  assert.equal(resolveImageInput({ source: at, caps: RI, host: { authorizedAttachmentIds: ['att-1'] } }).via, 'read_image');
  assert.equal(resolveImageInput({ source: at, caps: MM, host: { attachmentAllowed: () => { throw new Error('x'); } } }).why, 'source-not-allowed');
  assert.equal(resolveImageInput({ source: { kind: 'url', path: inside }, caps: MM, host }).why, 'source-not-allowed');
  assert.equal(resolveImageInput({ source: src, caps: MM, host: { get workspaceRoot() { throw new Error('x'); } } }).why, 'source-not-allowed');
  for (const b of [null, undefined, {}, 7, rev({})]) assert.equal(resolveImageInput(b).why, 'source-not-allowed');
  assert.deepEqual(src, { kind: 'workspace', path: inside }); assert.deepEqual(host, { workspaceRoot: root });
  assert.equal(resolveImageInput({ source: { kind: 'workspace', path: join(ws, 'new', 'a.png') }, caps: MM, host }).ok, true);
});
test('resolveImageInput realPath：只对 ENOENT/ENOTDIR 回退；EACCES/ELOOP 等拒绝', (t) => {
  const root = mkdir(t), ws = join(root, 'workspace'); fs.mkdirSync(ws);
  const src = { kind: 'workspace', path: join(ws, 'out', 'image.png') }, caps = { multimodal: true };
  const err = (code) => ({ realpathSync() { const e = new Error(code); e.code = code; throw e; } });
  assert.deepEqual(resolveImageInput({ source: src, caps, host: { workspaceRoot: root, fsImpl: err('EACCES') } }), { ok: false, why: 'source-not-allowed' });
  assert.equal(resolveImageInput({ source: src, caps, host: { workspaceRoot: root, fsImpl: err('ELOOP') } }).why, 'source-not-allowed');
  assert.equal(resolveImageInput({ source: { kind: 'media', path: join(root, 'media', 'a.png') }, caps, host: { mediaRoot: join(root, 'media'), fsImpl: err('EACCES') } }).why, 'source-not-allowed');
  const enoent = { realpathSync(p) { if (p === resolve(root) || p === resolve(root, 'workspace')) return p; const e = new Error('missing'); e.code = 'ENOENT'; throw e; } };
  assert.equal(resolveImageInput({ source: src, caps, host: { workspaceRoot: root, fsImpl: enoent } }).ok, true);
  assert.equal(resolveImageInput({ source: { kind: 'workspace', path: join(root, 'other', 'x.png') }, caps, host: { workspaceRoot: root, fsImpl: enoent } }).why, 'source-not-allowed');
});
test('resolveFfmpeg：env 显式只认它不回落 → bundled → PATH（windows .exe/PATHEXT）→ 降级', () => {
  const existing = new Set(), fake = { existsSync: (p) => existing.has(p) };
  const envFf = { DSH_ROOST_FFMPEG: '/opt/ff/ffmpeg' };
  existing.add('/opt/ff/ffmpeg'); existing.add(win32.join('C:\\app', 'bin', 'win32-x64', 'ffmpeg.exe')); existing.add('/usr/local/bin/ffmpeg'); existing.add(win32.join('C:\\tools', 'ffmpeg.exe'));
  assert.deepEqual(resolveFfmpeg({ env: envFf, platform: 'linux', arch: 'x64', appDir: '/app', fsImpl: fake }), { ok: true, path: '/opt/ff/ffmpeg', source: 'env' });
  assert.deepEqual(resolveFfmpeg({ env: { DSH_ROOST_FFMPEG: '/nope/ffmpeg', PATH: '/usr/local/bin' }, platform: 'linux', arch: 'x64', appDir: '/app', fsImpl: fake }), { ok: false, why: 'no-ffmpeg', source: 'env', message: '看视频用不了' });
  const w = resolveFfmpeg({ env: {}, platform: 'win32', arch: 'x64', appDir: 'C:\\app', fsImpl: fake });
  assert.equal(w.ok, true); assert.equal(w.source, 'bundled'); assert.equal(w.path, win32.join('C:\\app', 'bin', 'win32-x64', 'ffmpeg.exe')); assert.ok(w.path.endsWith('ffmpeg.exe'));
  assert.deepEqual(resolveFfmpeg({ env: { DSH_ROOST_FFMPEG: '', PATH: '/a:/usr/local/bin' }, platform: 'linux', arch: 'x64', appDir: '/app', fsImpl: fake }), { ok: true, path: '/usr/local/bin/ffmpeg', source: 'path' });
  assert.deepEqual(resolveFfmpeg({ env: { PATH: 'C:\\tools', PATHEXT: '.EXE;.CMD' }, platform: 'win32', arch: 'x64', fsImpl: fake }), { ok: true, path: win32.join('C:\\tools', 'ffmpeg.exe'), source: 'path' });
  assert.deepEqual(resolveFfmpeg({ env: { PATH: '' }, platform: 'linux', arch: 'x64', appDir: '/nope', fsImpl: fake }), { ok: false, why: 'no-ffmpeg', message: '看视频用不了' });
  assert.equal(resolveFfmpeg({ env: { DSH_ROOST_FFMPEG: '/x' }, fsImpl: { existsSync() { throw new Error('x'); } } }).why, 'no-ffmpeg');
  assert.equal(resolveFfmpeg({ env: { get DSH_ROOST_FFMPEG() { throw new Error('x'); }, PATH: '' }, platform: 'linux', arch: 'x64' }).why, 'no-ffmpeg');
  for (const b of [null, undefined, 7, rev({ DSH_ROOST_FFMPEG: '/opt/ff/ffmpeg' })]) assert.equal(typeof resolveFfmpeg(b).ok, 'boolean');
});
test('extractFrameArgs / framesFor：正常与坏入参', () => {
  assert.deepEqual(extractFrameArgs({ input: 'in.mp4', output: 'out.jpg', atSec: 12.5 }), ['-ss', '12.5', '-i', 'in.mp4', '-frames:v', '1', '-y', 'out.jpg']);
  for (const b of [null, undefined, 7, {}, { input: 'a', output: 'b' }, { input: '', output: 'b', atSec: 1 }, { input: 'a', output: 'b', atSec: -1 }, { input: 'a', output: 'b', atSec: NaN }, { input: 'a', output: 'b', atSec: '5' }, rev({ input: 'a', output: 'b', atSec: 1 })]) assert.equal(extractFrameArgs(b), null);
  const f = framesFor({ durationSec: 60 });
  assert.ok(f.length <= 6 && f.length >= 1);
  for (const t of f) assert.ok(Number.isFinite(t) && t >= 0 && t < 60);
  for (let i = 1; i < f.length; i += 1) assert.ok(f[i] - f[i - 1] >= 5);
  assert.ok(framesFor({ durationSec: 600, maxFrames: 3 }).length <= 3);
  assert.ok(framesFor({ durationSec: 5, maxFrames: 6, minGapSec: 5 }).length >= 1);
  for (const b of [null, undefined, {}, { durationSec: 0 }, { durationSec: -3 }, { durationSec: NaN }, { durationSec: '60' }, { durationSec: 60, maxFrames: 0 }, { durationSec: 60, minGapSec: -1 }, rev({ durationSec: 60 })]) assert.deepEqual(framesFor(b), []);
});
test('speechAssets / describeSpeechAssets / hearVerdict：ASR 与声纹可选资产降级', () => {
  const no = speechAssets({ host: {} });
  assert.equal(no.asr.available, false); assert.ok(no.asr.effect.includes('听不了'));
  assert.equal(no.voiceprint.available, false); assert.ok(no.voiceprint.effect.includes('voiceprint_state 未知')); assert.ok(no.voiceprint.effect.includes('转写仍可用'));
  assert.deepEqual(speechAssets({ host: { speechToText: () => {}, voiceprint: () => {} } }), { asr: { available: true, effect: 'ok' }, voiceprint: { available: true, effect: 'ok' } });
  assert.equal(speechAssets({ host: { voiceprintAssets: true } }).voiceprint.available, true); assert.equal(speechAssets().asr.available, false);
  const lines = describeSpeechAssets().split('\n');
  assert.equal(lines.length, 2);
  for (const line of lines) { assert.ok(line.includes('可选')); assert.ok(line.includes('装')); assert.ok(line.includes('不装')); }
  assert.deepEqual(hearVerdict({ host: {}, hasAudio: false }), { ok: true, why: 'no-audio' });
  assert.deepEqual(hearVerdict({ host: {}, hasAudio: undefined }), { ok: true, why: 'no-audio' });
  assert.deepEqual(hearVerdict({ host: {}, hasAudio: true }), { ok: false, why: 'no-asr', message: '现在听不了语音' });
  assert.deepEqual(hearVerdict({ host: { speechToText: () => {} }, hasAudio: true }), { ok: true, voiceprint: 'unknown' });
  const vpH = { speechToText: () => {}, voiceprint: () => {} };
  assert.deepEqual(hearVerdict({ host: vpH, hasAudio: true }), { ok: true, voiceprint: 'uncertain' });
  assert.deepEqual(hearVerdict({ host: vpH, hasAudio: true, voiceprintState: 'uncertain' }), { ok: true, voiceprint: 'uncertain' });
  assert.deepEqual(hearVerdict({ host: vpH, hasAudio: true, voiceprintState: 'owner' }), { ok: true, voiceprint: 'owner' });
  assert.deepEqual(hearVerdict({ host: vpH, hasAudio: true, voiceprintState: 'other' }), { ok: true, voiceprint: 'other' });
  assert.deepEqual(hearVerdict({ host: { speechToText: () => {}, voiceprintAssets: true }, hasAudio: true, voiceprintState: 'weird' }), { ok: true, voiceprint: 'uncertain' });
  assert.deepEqual(hearVerdict({ host: { speechToText: () => {} }, hasAudio: true, voiceprintState: 'owner' }), { ok: true, voiceprint: 'unknown' });
  assert.equal(hearVerdict({ host: { get speechToText() { throw new Error('x'); } }, hasAudio: true }).why, 'no-asr');
  for (const b of [null, undefined, 7, rev({})]) { assert.equal(typeof hearVerdict(b).ok, 'boolean'); assert.equal(speechAssets(b).asr.available, false); }
});
test('静态：executor 只用 node: 内置、无写盘/spawn/联网/读文件内容调用', () => {
  const src = fs.readFileSync(new URL('../../src/executor.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^\s*import\s.*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.ok(imports.length > 0 && imports.every((i) => i.startsWith('node:')));
  assert.equal(/writeFile|appendFile|mkdir|unlink|rename|rmSync|spawn|execSync|execFile|child_process|readFile|fetch\(|https?:|createWriteStream/i.test(src), false);
});
