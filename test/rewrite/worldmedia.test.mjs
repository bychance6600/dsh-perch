// 「看世界·听/看」真运行时（wire/world-runtime·D）：worldmedia.js + plugin 接线。
// 覆盖：ffmpeg 解码 WAV（参数/规整/失败/超时清理）；宿主 speechToText 服务（resolve/transcribe/prepare）；hear path/url 成败；
// watch：B 站公开字幕轨 → 字幕文本；无字幕 → 公开音轨 ASR（仅当有 ffmpeg+ASR）；没有字幕/转写 → 明确失败不写 see；非 B 站 URL → 明确失败；不拿 HTML/简介冒充。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { ensureSecretKey, writeSecretField } from '../../src/secretstore.js';
import { canonicalWav, wavDurationSec, decodeToWav, createWorldHear, createWorldPull, createSpeechTranscriber, ensureSpeechReady, splitWavChunks } from '../../src/worldmedia.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { readEvents } from '../../src/snapshot.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-worldmedia-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const BV = 'BV1aa411c7mG';
/** 造一个 16k 单声道 PCM16 WAV（可选塞入 LIST 块测规整）。 */
function makeWav(seconds = 1, { extraChunk = false, sampleRate = 16000 } = {}) {
  const dataSize = Math.round(seconds * sampleRate) * 2;
  const data = Buffer.alloc(dataSize);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + dataSize + (extraChunk ? 32 : 0), 4); head.write('WAVE', 8, 'latin1');
  head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24); head.writeUInt32LE(sampleRate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  if (extraChunk) {
    const list = Buffer.alloc(24); list.write('LIST', 0, 'latin1'); list.writeUInt32LE(16, 4);
    head.write('data', 36, 'latin1'); head.writeUInt32LE(dataSize, 40);
    return Buffer.concat([head, list, data]);
  }
  head.write('data', 36, 'latin1'); head.writeUInt32LE(dataSize, 40);
  return Buffer.concat([head, data]);
}
const WAV1 = makeWav(1);
const J = (data) => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });

test('canonicalWav / wavDurationSec：去掉 LIST 等块、保留 fmt+data、时长换算；坏输入抛错/返回 null', () => {
  const raw = makeWav(2, { extraChunk: true });
  const c = canonicalWav(raw);
  assert.equal(c.length, 44 + 2 * 16000 * 2); assert.equal(c.subarray(0, 4).toString('latin1'), 'RIFF'); assert.equal(c.subarray(36, 40).toString('latin1'), 'data');
  assert.equal(wavDurationSec(c), 2); assert.equal(wavDurationSec(WAV1), 1); assert.equal(wavDurationSec(Buffer.from('x')), null); assert.equal(wavDurationSec(null), null);
  for (const bad of [Buffer.alloc(10), Buffer.from('RIFFxxxxWAVE'), Buffer.concat([Buffer.alloc(40), Buffer.from('LIST')])]) assert.throws(() => canonicalWav(bad));
});

test('decodeToWav：参数为 16k 单声道 PCM16 WAV、无元数据；支持 -t 限时与 input headers；成功规整、失败/超时清理临时文件', async (t) => {
  const d = TMP(t); let seenArgs = null; let outPath = null;
  const runImpl = async (_bin, args) => {
    seenArgs = args; outPath = args.at(-1);
    // 写出带 LIST 块的 WAV：decodeToWav 应规整掉
    const raw = makeWav(3, { extraChunk: true });
    const fs = await import('node:fs'); fs.writeFileSync(outPath, raw);
  };
  let r = await decodeToWav('C:/in.mp3', { ffmpegPath: 'ffmpeg-fake', tmpDir: d, maxSeconds: 120, inputHeaders: 'Referer: https://www.bilibili.com/\r\n', runImpl });
  assert.equal(r.ok, true); assert.equal(r.wav.length, 44 + 3 * 16000 * 2);
  for (const a of ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 'wav']) assert.ok(seenArgs.includes(a), a);
  assert.deepEqual(seenArgs.slice(seenArgs.indexOf('-t'), seenArgs.indexOf('-t') + 2), ['-t', '120']);
  assert.deepEqual(seenArgs.slice(seenArgs.indexOf('-headers'), seenArgs.indexOf('-headers') + 2), ['-headers', 'Referer: https://www.bilibili.com/\r\n']);
  assert.deepEqual(seenArgs.slice(seenArgs.indexOf('-i'), seenArgs.indexOf('-i') + 2), ['-i', 'C:/in.mp3']);
  assert.equal(seenArgs.filter((x) => x === '-ac').length, 1, 'ffmpeg 没有重复传参');
  assert.deepEqual(readdirSync(d), [], '临时 WAV 已删');
  // 失败：run reject → decode-failed，临时文件不存在
  r = await decodeToWav('C:/in.mp3', { ffmpegPath: 'ffmpeg-fake', tmpDir: d, runImpl: async (_b, args) => { throw new Error('ffmpeg 退出码 1'); } });
  assert.deepEqual([r.ok, r.why, readdirSync(d)], [false, 'decode-failed', []]);
  // 无 ffmpeg → no-ffmpeg（不 spawn）
  let called = false; r = await decodeToWav('C:/in.mp3', { tmpDir: d, runImpl: async () => { called = true; } });
  assert.deepEqual([r.ok, r.why, called], [false, 'no-ffmpeg', false]);
  // 输出不是 WAV → decode-failed 并清理
  r = await decodeToWav('C:/in.mp3', { ffmpegPath: 'ffmpeg-fake', tmpDir: d, runImpl: async (_b, args) => { const fs = await import('node:fs'); fs.writeFileSync(args.at(-1), 'not a wav'); } });
  assert.deepEqual([r.ok, r.why, readdirSync(d)], [false, 'decode-failed', []]);
});

test('createSpeechTranscriber：宿主服务 resolve/transcribe 真调用、文本规整；缺服务/空文本/异常/未就绪 prepare', async () => {
  let specSeen = null; let prepared = 0;
  const svc = {
    snapshot: () => ({ selection: { providerId: 'p1' }, providers: [{ id: 'p1', preparation: { phase: prepared ? 'ready' : 'unprepared' } }] }),
    prepare: (id) => { if (id === 'p1') prepared += 1; return Promise.resolve(); },
    resolve: (input) => { specSeen = input; return { kind: 'resolved', input }; },
    transcribe: async (spec, signal) => { assert.equal(spec.kind, 'resolved'); assert.ok(signal instanceof AbortSignal); return { text: '  你好\n 世界  ' }; },
  };
  const tr = createSpeechTranscriber(svc, { sleepImpl: async () => {} });
  let r = await tr(WAV1, { language: 'zh' });
  assert.deepEqual(r, { ok: true, text: '你好 世界' }); assert.equal(prepared, 1, 'unprepared → 调 prepare');
  assert.equal(specSeen.language, 'zh'); assert.equal(specSeen.audio, WAV1);
  assert.deepEqual(await tr(WAV1), { ok: true, text: '你好 世界' }); assert.equal(prepared, 1, 'ready 后不再 prepare');
  // 缺服务 → no-asr；空文本 → empty-text；异常 → transcribe-failed
  assert.deepEqual(await createSpeechTranscriber(null)(WAV1), { ok: false, why: 'no-asr' });
  assert.deepEqual(await createSpeechTranscriber({ resolve: () => ({}), transcribe: async () => ({ text: '   ' }) })(WAV1), { ok: false, why: 'empty-text' });
  assert.deepEqual(await createSpeechTranscriber({ resolve: () => ({}), transcribe: async () => { throw new Error('boom'); } })(WAV1), { ok: false, why: 'transcribe-failed' });
  assert.deepEqual(await createSpeechTranscriber({ resolve: () => ({}), transcribe: async () => ({ text: 'x' }) })(Buffer.alloc(0)), { ok: false, why: 'empty-audio' });
  // 长音频分块：宿主单次只收 <=4MB/<=120s；170s WAV 切成多块逐段转写再拼回
  const longWav = makeWav(170);
  const seenSizes = []; const seenDurs = [];
  const chunkSvc = {
    snapshot: () => ({ providers: [{ id: 'sensevoice-local', preparation: { phase: 'ready' } }] }),
    resolve: (input) => { seenSizes.push(input.audio.length); seenDurs.push(wavDurationSec(input.audio)); if (input.audio.length > 4 * 1024 * 1024 || wavDurationSec(input.audio) > 120) throw new Error('host limit'); return { audio: input.audio }; },
    transcribe: async (spec) => ({ text: '第' + (seenSizes.length) + '段' }),
  };
  const chunks = splitWavChunks(longWav);
  assert.ok(chunks.length >= 2 && chunks.every((c) => c.length <= 4 * 1024 * 1024 && wavDurationSec(c) <= 120), '每块都低于宿主上限');
  let lr = await createSpeechTranscriber(chunkSvc)(longWav, { language: 'zh' });
  assert.equal(lr.ok, true); assert.ok(lr.text.includes('第1段') && lr.text.includes('第' + seenSizes.length + '段')); assert.ok(seenSizes.length >= 2);
  // prepare 失败相 → prepare-failed
  const bad = { snapshot: () => ({ providers: [{ id: 'sensevoice-local', preparation: { phase: 'failed' } }] }), prepare: () => {} };
  assert.deepEqual(await ensureSpeechReady(bad, { sleepImpl: async () => {} }), { ok: false, why: 'prepare-failed' });
});

test('createWorldHear：path / url 真解码+转写；缺 ffmpeg / 缺 ASR / 解码败 / 转写败 / 下载败 → 明确失败；临时文件清理', async (t) => {
  const d = TMP(t); const calls = [];
  let transcribeResult = { ok: true, text: '听到了一句话' };
  const decodeImpl = async (input, opts) => { calls.push({ input, opts }); return { ok: true, wav: WAV1 }; };
  const transcribeImpl = async (wav, o) => { calls.push({ wav, o }); return transcribeResult; };
  const hear = createWorldHear({ decodeImpl, transcribeImpl, ffmpegPath: 'ffmpeg-fake', tmpDir: d, fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => WAV1.buffer.slice(WAV1.byteOffset, WAV1.byteOffset + WAV1.byteLength) }) });
  // path：直接用本地文件解码（readBytes 由 toolread 做，范围已在 toolread 检查）
  let r = await hear({ kind: 'path', path: 'C:/w/a.wav', maxMinutes: 3 });
  assert.deepEqual([r.ok, r.text, r.transcript, r.durationSec], [true, '听到了一句话', '听到了一句话', 1]);
  assert.deepEqual([calls[0].input, calls[0].opts.ffmpegPath, calls[0].opts.maxSeconds], ['C:/w/a.wav', 'ffmpeg-fake', 180]);
  // url：下载 → 临时文件 → 解码 → 转写 → 清理
  calls.length = 0;
  r = await hear({ kind: 'url', url: 'https://example.com/voice.mp3', maxMinutes: 1 });
  assert.deepEqual([r.ok, r.text, r.durationSec], [true, '听到了一句话', 1]);
  assert.ok(calls[0].input.endsWith('.mp3')); assert.equal(calls[0].opts.maxSeconds, 60);
  assert.equal(existsSync(calls[0].input), false, '下载的临时音频已删');
  assert.deepEqual(readdirSync(d), []);
  // 缺 ffmpeg → no-ffmpeg，不调 decode/transcribe
  calls.length = 0;
  r = await createWorldHear({ decodeImpl, transcribeImpl, getFfmpegPath: () => null, tmpDir: d })({ kind: 'path', path: 'a.wav' });
  assert.deepEqual([r.ok, r.why, calls.length], [false, 'no-ffmpeg', 0]);
  // 解码失败 → decode-failed；转写失败 → transcribe-failed；空文本 → transcribe-failed
  r = await createWorldHear({ decodeImpl: async () => ({ ok: false, why: 'decode-failed' }), transcribeImpl, ffmpegPath: 'f', tmpDir: d })({ kind: 'path', path: 'a.wav' });
  assert.deepEqual([r.ok, r.why], [false, 'decode-failed']);
  transcribeResult = { ok: false, why: 'empty-text' };
  r = await hear({ kind: 'path', path: 'C:/w/a.wav' }); assert.deepEqual([r.ok, r.why], [false, 'empty-text']);
  transcribeResult = { ok: true, text: '   ' };
  r = await hear({ kind: 'path', path: 'C:/w/a.wav' }); assert.deepEqual([r.ok, r.why], [false, 'transcribe-failed']);
  // 缺 ASR 服务（未注入 transcribeImpl、speech 为空）→ no-asr
  r = await createWorldHear({ decodeImpl, ffmpegPath: 'f', tmpDir: d })({ kind: 'path', path: 'a.wav' });
  assert.deepEqual([r.ok, r.why], [false, 'no-asr']);
  // URL 下载失败 / 太大 / 非 http
  r = await createWorldHear({ decodeImpl, transcribeImpl, ffmpegPath: 'f', tmpDir: d, fetchImpl: async () => ({ ok: false, status: 404 }) })({ kind: 'url', url: 'https://example.com/x.mp3' });
  assert.deepEqual([r.ok, r.why, readdirSync(d)], [false, 'download-failed', []]);
  r = await createWorldHear({ decodeImpl, transcribeImpl, ffmpegPath: 'f', tmpDir: d, fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => String(999 * 1024 * 1024) }, arrayBuffer: async () => WAV1.buffer }) })({ kind: 'url', url: 'https://example.com/x.mp3' });
  assert.deepEqual([r.ok, r.why], [false, 'too-large']);
  r = await createWorldHear({ decodeImpl, transcribeImpl, ffmpegPath: 'f', tmpDir: d })({ kind: 'url', url: 'file:///etc/passwd' });
  assert.deepEqual([r.ok, r.why], [false, 'download-failed']);
  assert.deepEqual([(await hear(null)).ok, (await hear({ kind: 'x' })).ok], [false, false]);
});

function fakeWatchNet(mode = 'subtitle') {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: { ...(init.headers || {}) } });
    const u = new URL(url); const p = u.pathname;
    if (p === '/x/web-interface/view') return J({ code: 0, data: { bvid: BV, aid: 123, title: '视频标题', desc: '简介不是字幕', duration: 300, owner: { name: '视频UP' }, pages: [{ cid: 5550001 }] } });
    if (p === '/x/web-interface/nav') return J({ code: -101, data: { wbi_img: { img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png' } } });
    if (p === '/x/player/wbi/v2') return J({ code: 0, data: { subtitle: { subtitles: mode === 'subtitle' ? [{ lan: 'zh-CN', lan_doc: '中文', subtitle_url: '//aisubtitle.hdslb.com/sub.json' }] : [] } } });
    if (u.hostname === 'aisubtitle.hdslb.com') return J({ body: [{ from: 0, content: '第一句字幕' }, { from: 1, content: '第二句字幕' }] });
    if (p === '/x/player/playurl') return mode === 'nostream' ? J({ code: -404, message: 'no stream' }) : J({ code: 0, data: { durl: [{ url: 'https://upos.example/v.mp4' }] } });
    return { ok: false, status: 404, text: async () => '' };
  };
  return { fetchImpl, calls };
}

test('createWorldPull（perch_watch 真运行时）：B 站字幕轨 → 字幕文本（标 partial、不是画面）；无字幕 + ASR → 音轨转写；都没有 → 明确失败不冒充', async () => {
  // 1) 有公开字幕轨：不触发 ffmpeg/ASR
  let net = fakeWatchNet('subtitle'); let decCalled = 0;
  let pull = createWorldPull({ fetchImpl: net.fetchImpl, decodeImpl: async () => { decCalled += 1; return { ok: true, wav: WAV1 }; }, transcribeImpl: async () => ({ ok: true, text: 'x' }), getFfmpegPath: () => null });
  let r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 6, maxMinutes: 1, transcriptOnly: false });
  assert.equal(r.ok, true); assert.equal(r.transcriptSource, 'subtitle'); assert.equal(r.partial, true);
  assert.ok(r.text.includes('视频标题') && r.text.includes('视频UP') && r.text.includes('第一句字幕') && r.text.includes('第二句字幕') && r.text.includes('不是画面'));
  assert.ok(!r.text.includes('简介不是字幕'), '不拿简介冒充字幕');
  assert.equal(decCalled, 0);
  assert.ok(net.calls.some((c) => c.url.includes('/x/player/wbi/v2?') && c.url.includes('w_rid=') && c.url.includes('cid=5550001')));
  assert.ok(net.calls.every((c) => !Object.keys(c.headers).some((k) => k.toLowerCase() === 'cookie')));
  // transcript_only:true → partial=false（只要字幕时是完整的）
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', transcriptOnly: true });
  assert.deepEqual([r.ok, r.partial, r.transcriptSource], [true, false, 'subtitle']);
  // 2) 无字幕：走公开 playurl + ffmpeg 音轨解码 + ASR 转写（仅听音轨，不声称看画面）
  net = fakeWatchNet('nosub'); let decArg = null;
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake',
    decodeImpl: async (input, o) => { decArg = { input, ...o }; return { ok: true, wav: WAV1 }; },
    transcribeImpl: async (wav, o) => ({ ok: true, text: '音轨里说的话' }) });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', maxMinutes: 2 });
  assert.equal(r.ok, true); assert.equal(r.transcriptSource, 'asr'); assert.equal(r.partial, true);
  assert.ok(r.text.includes('音轨里说的话') && r.text.includes('不是画面') && !r.text.includes('简介不是字幕'));
  assert.deepEqual([decArg.input, decArg.ffmpegPath, decArg.maxSeconds], ['https://upos.example/v.mp4', 'ffmpeg-fake', 120]);
  assert.ok(decArg.inputHeaders.includes('Referer: https://www.bilibili.com/') && decArg.inputHeaders.includes('User-Agent:'));
  assert.ok(net.calls.some((c) => c.url.includes('/x/player/playurl?') && c.url.includes('bvid=' + BV) && c.url.includes('cid=5550001')));
  // 3) 无字幕 + 无 ASR → no-asr（不拉音轨）
  net = fakeWatchNet('nosub');
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', decodeImpl: async () => { throw new Error('should not decode'); } });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'no-asr']);
  // 4) 无字幕 + 有 ASR 但缺 ffmpeg → no-ffmpeg
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => null, decodeImpl: async () => ({ ok: true, wav: WAV1 }), transcribeImpl: async () => ({ ok: true, text: 'x' }) });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'no-ffmpeg']);
  // 5) 无字幕 + playurl 无流 → no-transcript
  net = fakeWatchNet('nostream');
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', decodeImpl: async () => ({ ok: true, wav: WAV1 }), transcribeImpl: async () => ({ ok: true, text: 'x' }) });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'no-transcript']);
  // 6) 坏协议 / 坏响应 / HTTP 错 / 抛错 → 明确失败，永不抛
  r = await pull('ftp://example.com/video.mp4', { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'unsupported']);
  pull = createWorldPull({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>' }), getFfmpegPath: () => null });
  assert.equal((await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' })).ok, false);
  pull = createWorldPull({ fetchImpl: async () => { throw new Error('net'); }, getFfmpegPath: () => null });
  assert.equal((await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' })).ok, false);
  pull = createWorldPull({ fetchImpl: async () => ({ ok: false, status: 500 }), getFfmpegPath: () => null });
  assert.equal((await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video' })).ok, false);
});

function mkCtx(reg, speech) {
  return { webServer: { register: () => () => {} }, effect(fn) { return fn(); }, get(name) { return name === 'speechToText' ? (speech ?? undefined) : undefined; },
    tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } };
}

test('plugin 接线：perch_watch 默认 pull 走 B 站字幕真运行时并入账 see（untrusted）；失败不写 see；perch_hear path 走注入的解码+宿主转写并入账', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  const saved = writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00' } } });
  assert.equal(saved.ok, true);
  const net = fakeWatchNet('subtitle');
  const reg = [];
  apply(mkCtx(reg, null), { settingsRoot: d, ledgerFile: file, capabilities: { web: true, files: true }, budgetOk: true, authorized: true, workspaceRoot: d, env: { DSH_ROOST_FFMPEG: process.execPath }, fetchImpl: net.fetchImpl });
  const watch = reg.find((x) => x.name === 'perch_watch');
  let r = await watch.execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 3, max_minutes: 1 }, { callId: 'wm-w1' });
  assert.equal(r.ok, true); assert.equal(r.partial, true); assert.ok(r.text.includes('第一句字幕'));
  let evs = readEvents(file); assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].type, evs[0].action, evs[0].source, evs[0].taint], ['see', 'see', { kind: 'world', person_id: null }, 'untrusted']);
  assert.ok(evs[0].body.includes('第一句字幕') && Array.isArray(evs[0].tags), '看视频只写 see 观察（tags 为空数组），正文是真实字幕文本');
  // 失败（非 B 站 URL）：pull 返回真实原因 no-image-channel（G16 透传），不写 see；即便 URL 看起来像网页也不拿 HTML 冒充
  r = await watch.execute({ url: 'https://example.com/watch?v=1', frames: 3, max_minutes: 1 }, { callId: 'wm-w2' });
  assert.deepEqual([r.ok, r.why, readEvents(file).length], [false, 'no-image-channel', 1]);
  // 无字幕 + 无 ASR（宿主没 speechToText，且没注入 transcribeImpl）：pull 返回 no-asr → 透传失败原因，不写 see
  const net2 = fakeWatchNet('nosub'); const reg2 = [];
  apply(mkCtx(reg2, null), { settingsRoot: d, ledgerFile: join(d, 'e2.jsonl'), capabilities: { web: true }, budgetOk: true, authorized: true, workspaceRoot: d, env: { DSH_ROOST_FFMPEG: process.execPath }, fetchImpl: net2.fetchImpl });
  r = await reg2.find((x) => x.name === 'perch_watch').execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 3 }, { callId: 'wm-w3' });
  assert.deepEqual([r.ok, r.why, existsSync(join(d, 'e2.jsonl'))], [false, 'no-asr', false]);

  // perch_hear（本地 path 在 workspace 内）：解码+转写默认运行时经 config 注入的 decodeImpl/transcribeImpl 走真实 toolread → writeSee
  const fs = await import('node:fs'); fs.mkdirSync(join(d, 'workspace'), { recursive: true });
  const wavFile = join(d, 'workspace', 'x.wav'); fs.writeFileSync(wavFile, makeWav(0.5)); // workspaceRoot=d（数据根）→ 工作区在 d/workspace/
  const reg3 = []; const heard = [];
  apply(mkCtx(reg3, null), { settingsRoot: d, ledgerFile: join(d, 'e3.jsonl'), capabilities: { files: true }, workspaceRoot: d, budgetOk: true, authorized: true,
    env: { DSH_ROOST_FFMPEG: process.execPath }, // 只用来让 resolveFfmpeg 找到「存在的东西」；真正解码走注入的 decodeImpl
    decodeImpl: async (input, o) => { heard.push({ input, o }); return { ok: true, wav: WAV1 }; },
    transcribeImpl: async (wav, o) => { heard.push({ wav, o }); return { ok: true, text: '这是听到的一句话' }; } });
  const hear = reg3.find((x) => x.name === 'perch_hear');
  r = await hear.execute({ path: 'workspace/x.wav', max_minutes: 1 }, { callId: 'wm-h1' });
  assert.deepEqual([r.ok, r.text, r.truncated, r.partial], [true, '这是听到的一句话', false, false]);
  assert.deepEqual([r.voiceprint_state, r.voiceprint], [null, undefined], '没有声纹服务：voiceprint_state=null（未知），不冒充认出了谁');
  evs = readEvents(join(d, 'e3.jsonl')); assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].type, evs[0].source, evs[0].taint], ['see', { kind: 'world', person_id: null }, null]);
  assert.ok(evs[0].body.includes('这是听到的一句话'));
  // 解码失败 → 透传 decode-failed，不写 see
  const reg4 = [];
  apply(mkCtx(reg4, null), { settingsRoot: d, ledgerFile: join(d, 'e4.jsonl'), capabilities: { files: true }, workspaceRoot: d, env: { DSH_ROOST_FFMPEG: process.execPath }, decodeImpl: async () => ({ ok: false, why: 'decode-failed' }), transcribeImpl: async () => ({ ok: true, text: '不该到这一步' }) });
  r = await reg4.find((x) => x.name === 'perch_hear').execute({ path: 'workspace/x.wav' }, { callId: 'wm-h2' });
  assert.deepEqual([r.ok, r.why, existsSync(join(d, 'e4.jsonl'))], [false, 'decode-failed', false]);
});

test('createWorldPull：画面故事板经 saveImage 变成图片引用；字幕/ASR 与画面可组合、partial 如实；transcript_only 不抽帧；抽帧/保存失败不拖垮字幕', async () => {
  const seenImages = [];
  const saveImage = async (img) => { seenImages.push(img); return { attachmentId: 'att-sb-1', mediaType: img.mediaType, bytes: img.bytes.length, width: 658, height: 498 }; };
  const extractCalls = [];
  const extractStoryboardImpl = async (o) => {
    extractCalls.push(o);
    return {
      ok: true,
      image: { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'perch-storyboard-test.jpg' },
      cells: [{ cell: 1, frameNo: 1, t: 0, timecode: '00:00' }, { cell: 2, frameNo: 2, t: 15, timecode: '00:15' }],
      grid: { cols: 2, rows: 1 }, missingCells: [],
    };
  };
  // 字幕 + 画面 → 两路都有，partial=false
  let net = fakeWatchNet('subtitle');
  let pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl });
  let r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 2, maxMinutes: 1 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(r.partial, false); assert.equal(r.transcriptSource, 'subtitle');
  assert.equal(r.images.length, 1); assert.equal(r.images[0].attachmentId, 'att-sb-1');
  assert.equal(seenImages.length, 1); assert.equal(seenImages[0].mediaType, 'image/jpeg');
  assert.ok(seenImages[0].bytes.equals(Buffer.from([0xff, 0xd8, 0xff, 0xd9])));
  assert.equal(extractCalls.length, 1);
  assert.equal(extractCalls[0].input, 'https://upos.example/v.mp4');
  assert.equal(extractCalls[0].durationSec, 300);
  assert.equal(extractCalls[0].frames, 2);
  assert.equal(extractCalls[0].ffmpegPath, 'ffmpeg-fake');
  assert.ok(extractCalls[0].inputHeaders.includes('Referer: https://www.bilibili.com/'));
  assert.ok(r.text.includes('【画面故事板】2 格') && r.text.includes('1 00:00') && r.text.includes('第一句字幕'));
  assert.equal(r.text.includes('不是画面'), false);
  assert.equal(r.storyboard.cells.length, 2);
  // 没有字幕也没有 ASR：只要画面成功也算看到了，partial=true
  seenImages.length = 0; extractCalls.length = 0; net = fakeWatchNet('nosub');
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(r.transcriptSource, null); assert.equal(r.partial, true);
  assert.ok(r.text.includes('只看画面') && r.text.includes('【画面故事板】'));
  // 无字幕 + ASR + 画面 → partial=false
  let decArg = null;
  pull = createWorldPull({
    fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl,
    decodeImpl: async (input, o) => { decArg = { input, ...o }; return { ok: true, wav: WAV1 }; },
    transcribeImpl: async () => ({ ok: true, text: '音轨字' }),
  });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 2, maxMinutes: 1 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(r.transcriptSource, 'asr'); assert.equal(r.partial, false);
  assert.ok(r.text.includes('音轨字') && r.text.includes('只转写了音轨里的语音') && r.text.includes('【画面故事板】'));
  assert.equal(decArg.maxSeconds, 60);
  // transcript_only：不抽帧、不保存
  extractCalls.length = 0; seenImages.length = 0;
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', transcriptOnly: true, frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.partial, false); assert.equal(r.hasVisual, false);
  assert.deepEqual(r.images, []); assert.equal(extractCalls.length, 0); assert.equal(seenImages.length, 0);
  // 抽帧失败：字幕照常可用，partial=true
  net = fakeWatchNet('subtitle');
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl: async () => ({ ok: false, why: 'extract-failed' }) });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.partial, true); assert.deepEqual(r.images, []);
  assert.ok(r.text.includes('不是画面') && r.text.includes('第一句字幕'));
  // saveImage 失败：不返回图片引用，字幕仍在
  const saveCalls = [];
  pull = createWorldPull({ fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake', saveImage: async (img) => { saveCalls.push(img); return null; }, extractStoryboardImpl });
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.partial, true); assert.deepEqual(r.images, []); assert.equal(saveCalls.length, 1);
});

test('plugin 接线：perch_watch 故事板经宿主 attachments.saveImage 成图片引用，output.render 追加 image block，账本正文含格号时间码', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  const saved = writeSettingsStore({ root: d, patch: { world: { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00' } } });
  assert.equal(saved.ok, true);
  const net = fakeWatchNet('subtitle');
  const ref = { attachmentId: 'att-sb-9', mediaType: 'image/jpeg', bytes: 4, width: 658, height: 498 };
  const savedImgs = [];
  const reg = [];
  const ctx = {
    webServer: { register: () => () => {} },
    effect(fn) { return fn(); },
    get(name) { return name === 'attachments' ? { saveImage: async (img) => { savedImgs.push(img); return ref; } } : undefined; },
    tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} },
  };
  apply(ctx, {
    settingsRoot: d, ledgerFile: file, capabilities: { web: true, files: true }, budgetOk: true, authorized: true, workspaceRoot: d,
    fetchImpl: net.fetchImpl,
    extractStoryboardImpl: async () => ({
      ok: true, image: { bytes: Buffer.from([1, 2, 3, 4]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'sb.jpg' },
      cells: [{ cell: 1, frameNo: 1, t: 0, timecode: '00:00' }, { cell: 2, frameNo: 2, t: 15, timecode: '00:15' }],
      grid: { cols: 2, rows: 1 }, missingCells: [],
    }),
  });
  const watch = reg.find((x) => x.name === 'perch_watch');
  const args = { url: `https://www.bilibili.com/video/${BV}`, frames: 2, max_minutes: 1 };
  const r = await watch.execute(args, { callId: 'wm-img-1' });
  assert.equal(r.ok, true); assert.equal(r.partial, false); assert.deepEqual(r.images, [ref]);
  assert.equal(savedImgs.length, 1);
  assert.ok(savedImgs[0].data.equals(Buffer.from([1, 2, 3, 4])));
  assert.equal(savedImgs[0].mediaType, 'image/jpeg');
  assert.equal(savedImgs[0].name, 'sb.jpg');
  assert.ok(r.text.includes('【画面故事板】2 格') && r.text.includes('第一句字幕'));
  const blocks = watch.output.render(args, r);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { type: 'text', text: JSON.stringify(r) });
  assert.deepEqual(blocks[1], { type: 'image', attachment: ref });
  const evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.ok(evs[0].body.includes('画面故事板') && evs[0].body.includes('1 00:00'));
});

test('createWorldPull：公网视频直链走通用看画面（探测时长+故事板）；只听不抽帧；ASR/画面可组合；无图片通道/模型看不了图不白抽', async () => {
  const URLD = 'https://cdn.example/clip.mp4';
  const ref = { attachmentId: 'att-direct', mediaType: 'image/jpeg', bytes: 4, width: 658, height: 498 };
  const saved = []; const extractCalls = []; const probeCalls = [];
  const saveImage = async (img) => { saved.push(img); return ref; };
  const extractStoryboardImpl = async (o) => {
    extractCalls.push(o);
    return { ok: true, image: { bytes: Buffer.from([1, 2, 3, 4]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'sb.jpg' },
      cells: [{ cell: 1, frameNo: 1, t: 5, timecode: '00:05' }, { cell: 2, frameNo: 2, t: 15, timecode: '00:15' }],
      grid: { cols: 2, rows: 1 }, missingCells: [] };
  };
  const probeImpl = async (url, o) => { probeCalls.push({ url, ...o }); return { ok: true, durationSec: 20 }; };
  // 只有画面（没注入 ASR）：partial=true，文本说明只看画面
  let pull = createWorldPull({ getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl, probeImpl });
  let r = await pull(URLD, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(r.partial, true); assert.deepEqual(r.images, [ref]);
  assert.equal(saved.length, 1); assert.ok(saved[0].bytes.equals(Buffer.from([1, 2, 3, 4])));
  assert.match(r.text, /【视频】cdn\.example\/clip\.mp4/);
  assert.ok(r.text.includes('【画面故事板】2 格') && r.text.includes('1 00:05') && r.text.includes('只看画面'));
  assert.equal(probeCalls[0].url, URLD); assert.ok(probeCalls[0].inputHeaders.includes('User-Agent:'));
  assert.equal(extractCalls[0].input, URLD); assert.equal(extractCalls[0].durationSec, 20); assert.equal(extractCalls[0].frames, 2);
  // transcript_only：不抽帧、不保存，只听音轨
  const decCalls = []; const seenImages = []; const extractBefore = extractCalls.length;
  pull = createWorldPull({
    getFfmpegPath: () => 'ffmpeg-fake', saveImage: async (img) => { seenImages.push(img); return ref; },
    extractStoryboardImpl, probeImpl,
    decodeImpl: async (input, o) => { decCalls.push({ input, ...o }); return { ok: true, wav: WAV1 }; },
    transcribeImpl: async () => ({ ok: true, text: '直链音轨字' }),
  });
  r = await pull(URLD, { operation: 'video', transcriptOnly: true, maxMinutes: 1 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.transcriptSource, 'asr'); assert.equal(r.partial, false);
  assert.deepEqual(r.images, []); assert.equal(seenImages.length, 0); assert.equal(extractCalls.length, extractBefore);
  assert.ok(r.text.includes('直链音轨字') && r.text.includes('不是画面'));
  assert.equal(decCalls[0].input, URLD); assert.equal(decCalls[0].maxSeconds, 60);
  // 画面 + ASR 都有 → partial=false
  pull = createWorldPull({
    getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl, probeImpl,
    decodeImpl: async () => ({ ok: true, wav: WAV1 }), transcribeImpl: async () => ({ ok: true, text: '直链字' }),
  });
  r = await pull(URLD, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.partial, false); assert.equal(r.transcriptSource, 'asr');
  assert.ok(r.text.includes('直链字') && r.text.includes('【画面故事板】'));
  // 缺 ffmpeg → no-ffmpeg；坏协议 → unsupported；无图片通道且无 ASR → 明确失败
  r = await createWorldPull({})(URLD, { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'no-ffmpeg']);
  r = await pull('ftp://cdn.example/clip.mp4', { operation: 'video' });
  assert.deepEqual([r.ok, r.why], [false, 'unsupported']);
  r = await createWorldPull({ getFfmpegPath: () => 'ffmpeg-fake' })(URLD, { operation: 'video', frames: 2 });
  assert.deepEqual([r.ok, r.why], [false, 'no-image-channel']);
  // 模型看不了图片：不抽帧/不保存，但 ASR 照常出文字并如实说明
  let extractN = 0;
  pull = createWorldPull({
    getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl: async (o) => { extractN += 1; return extractStoryboardImpl(o); },
    probeImpl, imageChannel: async () => ({ ok: false, why: 'no-image-model' }),
    decodeImpl: async () => ({ ok: true, wav: WAV1 }), transcribeImpl: async () => ({ ok: true, text: '只有声音' }),
  });
  r = await pull(URLD, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.partial, true); assert.equal(extractN, 0);
  assert.ok(r.text.includes('只有声音') && r.text.includes('当前模型看不了图片'));
});

test('createWorldPull：模型看不了图片时 B 站有字幕也不白拉 playurl、不抽帧，如实注明画面没抽到', async () => {
  const net = fakeWatchNet('subtitle');
  let extractN = 0;
  const pull = createWorldPull({
    fetchImpl: net.fetchImpl, getFfmpegPath: () => 'ffmpeg-fake',
    saveImage: async () => ({ attachmentId: 'x' }),
    imageChannel: async () => ({ ok: false, why: 'no-image-model' }),
    extractStoryboardImpl: async () => { extractN += 1; return { ok: false, why: 'should-not-run' }; },
  });
  const r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 4 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.partial, true); assert.equal(extractN, 0);
  assert.ok(r.text.includes('第一句字幕') && r.text.includes('画面没抽到：当前模型看不了图片') && r.text.includes('不是画面'));
  assert.equal(net.calls.some((c) => c.url.includes('/x/player/playurl')), false, '没图片通道时不拉 playurl');
});

test('plugin 接线：附件服务 apply 后才就绪也能懒取；模型不支持图片时不抽帧不保存，字幕照常并如实说明', async (t) => {
  const d = TMP(t);
  const ref = { attachmentId: 'att-lazy', mediaType: 'image/jpeg', bytes: 4, width: 658, height: 498 };
  const savedImgs = []; const extractCalls = [];
  let attReady = false; let modelTextOnly = false;
  const net = fakeWatchNet('subtitle');
  const reg = [];
  const ctx = {
    webServer: { register: () => () => {} }, effect(fn) { return fn(); },
    get(name) {
      if (name === 'speechToText') return undefined;
      if (name === 'attachments') return attReady ? { saveImage: async (img) => { savedImgs.push(img); return ref; } } : undefined;
      if (name === 'llm') return { resolveModelInfo: async () => ({ inputModalities: modelTextOnly ? ['text'] : ['image', 'text'] }) };
      return undefined;
    },
    tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} },
  };
  apply(ctx, {
    settingsRoot: d, ledgerFile: join(d, 'events.jsonl'), capabilities: { web: true }, budgetOk: true, authorized: true, workspaceRoot: d,
    fetchImpl: net.fetchImpl,
    extractStoryboardImpl: async (o) => {
      extractCalls.push(o);
      return { ok: true, image: { bytes: Buffer.from([9, 8, 7, 6]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'sb.jpg' },
        cells: [{ cell: 1, frameNo: 1, t: 5, timecode: '00:05' }], grid: { cols: 1, rows: 1 }, missingCells: [] };
    },
  });
  attReady = true; // apply 时还没有 attachments，执行工具时才有
  const watch = reg.find((x) => x.name === 'perch_watch');
  const exec = (id) => ({ callId: id, agent: { options: { provider: 'p', model: 'm' } } });
  let r = await watch.execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 1 }, exec('lazy-1'));
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(savedImgs.length, 1); assert.equal(extractCalls.length, 1);
  assert.deepEqual(r.images, [ref]);
  // 模型只收文字：不抽帧、不保存，字幕照常
  modelTextOnly = true; savedImgs.length = 0; extractCalls.length = 0;
  r = await watch.execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 1 }, exec('lazy-2'));
  assert.equal(r.ok, true); assert.equal(r.hasVisual, undefined); assert.equal('images' in r, false);
  assert.equal(savedImgs.length, 0); assert.equal(extractCalls.length, 0);
  assert.ok(r.text.includes('第一句字幕') && r.text.includes('画面没抽到：当前模型看不了图片'));
});


test('createWorldPull：平台 translator 钩子（抖音）→ 通用故事板/ASR；流地址/Cookie 不对外；失败与直链回落明确', async () => {
  const DY = 'https://www.douyin.com/video/7300000000000000001';
  const STREAM = 'https://v11-weba.douyinvod.com/secret/clip?k=1';
  const ref = { attachmentId: 'att-dy2', mediaType: 'image/jpeg', bytes: 4, width: 658, height: 498 };
  const extractCalls = []; const decCalls = []; const probeCalls = [];
  let trMode = 'ok';
  const resolveVideo = async (url) => {
    if (!String(url).includes('douyin.com')) return { ok: false, why: 'unsupported' };
    if (trMode === 'fail') return { ok: false, why: 'empty', message: '抖音这条没打开（没拿到视频流）' };
    return {
      ok: true, label: '抖音视频', id: '7300000000000000001', streamUrl: STREAM,
      durationSec: trMode === 'nodur' ? null : 40, title: '解读标题', author: '解读作者',
      inputHeaders: 'Referer: https://www.douyin.com/\r\nCookie: sessionid=fake-dy-secret\r\n',
    };
  };
  const saveImage = async () => ref;
  const extractStoryboardImpl = async (o) => {
    extractCalls.push(o);
    return { ok: true, image: { bytes: Buffer.from([1, 2, 3, 4]), mediaType: 'image/jpeg', width: 658, height: 498, name: 'sb.jpg' },
      cells: [{ cell: 1, frameNo: 1, t: 10, timecode: '00:10' }], grid: { cols: 1, rows: 1 }, missingCells: [] };
  };
  const probeImpl = async (url, o) => { probeCalls.push({ url, ...o }); return { ok: true, durationSec: 40 }; };
  let pull = createWorldPull({
    resolveVideo, getFfmpegPath: () => 'ffmpeg-fake', saveImage, extractStoryboardImpl, probeImpl,
    decodeImpl: async (input, o) => { decCalls.push({ input, ...o }); return { ok: true, wav: WAV1 }; },
    transcribeImpl: async () => ({ ok: true, text: '抖音音轨字' }),
  });
  // 画面 + ASR 同一条翻译后的流；时长来自翻译器，不再探；请求头带到抽帧和解码
  let r = await pull(DY, { operation: 'video', frames: 2 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, true); assert.equal(r.partial, false); assert.equal(r.transcriptSource, 'asr');
  assert.deepEqual(r.images, [ref]);
  assert.ok(r.text.includes('【抖音视频】解读标题 — 解读作者（7300000000000000001）') && r.text.includes('【画面故事板】1 格') && r.text.includes('抖音音轨字'));
  assert.ok(!JSON.stringify(r).includes(STREAM) && !JSON.stringify(r).includes('fake-dy-secret'), '输出不含流地址和 cookie');
  assert.equal(extractCalls[0].input, STREAM); assert.equal(extractCalls[0].durationSec, 40); assert.equal(probeCalls.length, 0);
  assert.equal(decCalls[0].input, STREAM); assert.ok(extractCalls[0].inputHeaders.includes('Cookie: sessionid=fake-dy-secret'));
  assert.ok(decCalls[0].inputHeaders.includes('Referer: https://www.douyin.com/'));
  // transcript_only：只解翻译后的流，不抽帧不探测
  const extractBefore = extractCalls.length;
  r = await pull(DY, { operation: 'video', transcriptOnly: true, maxMinutes: 1 });
  assert.equal(r.ok, true); assert.equal(r.hasVisual, false); assert.equal(r.transcriptSource, 'asr'); assert.equal(extractCalls.length, extractBefore);
  assert.equal(decCalls.at(-1).input, STREAM); assert.equal(decCalls.at(-1).maxSeconds, 60);
  // 翻译器没给时长 → 对翻译后的流探测时长再抽帧
  trMode = 'nodur';
  r = await pull(DY, { operation: 'video', frames: 1 });
  assert.equal(r.ok, true); assert.equal(probeCalls.length, 1); assert.equal(probeCalls[0].url, STREAM); assert.equal(probeCalls[0].inputHeaders, extractCalls.at(-1).inputHeaders);
  // 翻译器失败 → 原样失败、不回落直链（不拿网页地址喂 ffmpeg）
  trMode = 'fail';
  const extractN = extractCalls.length;
  r = await pull(DY, { operation: 'video', frames: 1 });
  assert.deepEqual([r.ok, r.why, r.message], [false, 'empty', '抖音这条没打开（没拿到视频流）']);
  assert.equal(extractCalls.length, extractN);
  // 翻译器不认（unsupported）→ 回落公网直链
  r = await pull('https://cdn.example/clip.mp4', { operation: 'video', frames: 1 });
  assert.equal(r.ok, true); assert.equal(probeCalls.at(-1).url, 'https://cdn.example/clip.mp4');
  assert.equal(extractCalls.at(-1).input, 'https://cdn.example/clip.mp4');
});


test('G08：B 站视频 API 请求带登录 cookie，字幕 CDN 不透传；ffmpeg 参数与账本不含 cookie', async (t) => {
  const cookie = 'SESSDATA=WATCH_SECRET; bili_jct=JCT';
  const net = fakeWatchNet('subtitle');
  let current = cookie;
  const pull = createWorldPull({ fetchImpl: net.fetchImpl, getCookie: () => current, getFfmpegPath: () => null, decodeImpl: async () => ({ ok: true, wav: WAV1 }), transcribeImpl: async () => ({ ok: true, text: 'x' }) });
  let r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', frames: 6, maxMinutes: 1 });
  assert.equal(r.ok, true);
  const apiCalls = net.calls.filter((c) => new URL(c.url).hostname === 'api.bilibili.com');
  assert.ok(apiCalls.length >= 3);
  assert.ok(apiCalls.every((c) => c.headers.cookie === cookie), 'api.bilibili.com 全部带 cookie');
  const cdnCalls = net.calls.filter((c) => new URL(c.url).hostname === 'aisubtitle.hdslb.com');
  assert.ok(cdnCalls.length >= 1);
  assert.ok(cdnCalls.every((c) => !('cookie' in c.headers)), '字幕 CDN 不拿 cookie');
  assert.ok(!JSON.stringify(r).includes('WATCH_SECRET'));
  // 换 cookie 后 WBI 缓存刷新，新请求用新 cookie
  current = 'SESSDATA=WATCH_NEW; bili_jct=JCT2';
  const before = net.calls.length;
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', transcriptOnly: true });
  assert.equal(r.ok, true);
  assert.ok(net.calls.slice(before).some((c) => c.url.includes('/x/web-interface/nav') && c.headers.cookie === current));
  // 缺/坏 cookie 按未登录请求
  current = 'SESSDATA=x\r\nX-Evil: 1';
  const before2 = net.calls.length;
  r = await pull(`https://www.bilibili.com/video/${BV}`, { operation: 'video', transcriptOnly: true });
  assert.equal(r.ok, true);
  assert.ok(net.calls.slice(before2).every((c) => !('cookie' in c.headers)));
});

test('G08：plugin 默认 perch_watch 使用加密保存的 B 站 cookie，账本不含 cookie', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  const key = ensureSecretKey({ root: d });
  const cookie = 'SESSDATA=PLUGIN_WATCH_SECRET; bili_jct=JCT';
  assert.equal(writeSecretField({ root: d, key, field: 'bilibiliCookie', value: cookie }).ok, true);
  const net = fakeWatchNet('subtitle'); const reg = [];
  apply(mkCtx(reg, null), { settingsRoot: d, ledgerFile: file, capabilities: { web: true, files: true }, budgetOk: true, authorized: true, workspaceRoot: d, fetchImpl: net.fetchImpl });
  const r = await reg.find((x) => x.name === 'perch_watch').execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 3, max_minutes: 1 }, { callId: 'g08-w1' });
  assert.equal(r.ok, true);
  const apiCalls = net.calls.filter((c) => new URL(c.url).hostname === 'api.bilibili.com');
  assert.ok(apiCalls.length >= 2 && apiCalls.every((c) => c.headers.cookie === cookie));
  const evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.ok(!JSON.stringify(evs).includes('PLUGIN_WATCH_SECRET'));
});

test('createWorldPull：本地视频文件直接交给 ffmpeg 抽帧/转写，不走联网拉取', async (t) => {
  const dir = TMP(t);
  const vid = join(dir, '演示.mp4');
  writeFileSync(vid, 'fake-mp4');
  let inputSeen = null;
  let netCalled = 0;
  const pull = createWorldPull({
    fetchImpl: async () => { netCalled += 1; return { ok: false, status: 500, text: async () => '' }; },
    getFfmpegPath: () => 'ffmpeg-fake',
    probeImpl: async (input, opts) => { inputSeen = { input, headers: opts && opts.inputHeaders }; return { ok: true, durationSec: 5 }; },
    extractStoryboardImpl: async (o) => ({ ok: true, image: { bytes: Buffer.from([1, 2]), mediaType: 'image/jpeg', name: 'sb.jpg' }, cells: [{ cell: 1, timecode: '00:00' }], grid: { cols: 1, rows: 1 } }),
    saveImage: async () => ({ ok: true, attachment: { attachmentId: 'att-local', mediaType: 'image/jpeg' } }),
    decodeImpl: async () => ({ ok: true, wav: WAV1 }),
    transcribeImpl: async () => ({ ok: true, text: '本地语音转写' }),
  });
  const r = await pull(vid, { operation: 'video', frames: 1, maxMinutes: 1 });
  assert.equal(r.ok, true);
  assert.ok(r.text.includes('【本地视频】演示.mp4'));
  assert.ok(r.text.includes('本地语音转写'));
  assert.equal(r.hasVisual, true);
  assert.equal(inputSeen.input, vid);
  assert.equal(netCalled, 0, '本地视频不联网');
  // 细看某段：只抽这一段画面，不重复转写声音
  let rangeSeen = null;
  let decCalled = 0;
  const pull2 = createWorldPull({
    getFfmpegPath: () => 'ffmpeg-fake',
    probeImpl: async () => ({ ok: true, durationSec: 60 }),
    extractStoryboardImpl: async (o) => { rangeSeen = o; return { ok: true, image: { bytes: Buffer.from([1]), mediaType: 'image/jpeg', name: 'sb.jpg' }, cells: [{ cell: 1, timecode: '00:25' }, { cell: 2, timecode: '00:35' }], grid: { cols: 2, rows: 1 } }; },
    saveImage: async () => ({ ok: true, attachment: { attachmentId: 'att-range', mediaType: 'image/jpeg' } }),
    decodeImpl: async () => { decCalled += 1; return { ok: true, wav: WAV1 }; },
    transcribeImpl: async () => ({ ok: true, text: '不应该再转写' }),
  });
  const rr = await pull2(vid, { operation: 'video', fromSec: 20, toSec: 40 });
  assert.equal(rr.ok, true);
  assert.equal(rangeSeen.startSec, 20);
  assert.equal(rangeSeen.endSec, 40);
  assert.equal(rangeSeen.frames, 8, '细看默认 8 格');
  assert.equal(decCalled, 0, '细看不重复转写声音');
  assert.ok(rr.text.includes('细看 00:20–00:40'));
  assert.equal(rr.transcriptSource, null);
  assert.deepEqual([rr.coverage.fromSec, rr.coverage.toSec], [20, 40]);
  // 粗看没传 frames：按时长自动挑（60 秒 → 5 格）
  let coarseFrames = null;
  const pull3 = createWorldPull({
    getFfmpegPath: () => 'ffmpeg-fake',
    probeImpl: async () => ({ ok: true, durationSec: 60 }),
    extractStoryboardImpl: async (o) => { coarseFrames = o.frames; return { ok: true, image: { bytes: Buffer.from([1]), mediaType: 'image/jpeg', name: 'sb.jpg' }, cells: [{ cell: 1, timecode: '00:06' }], grid: { cols: 1, rows: 1 } }; },
    saveImage: async () => ({ ok: true, attachment: { attachmentId: 'att-coarse', mediaType: 'image/jpeg' } }),
    decodeImpl: async () => ({ ok: true, wav: WAV1 }),
    transcribeImpl: async () => ({ ok: true, text: '转写' }),
  });
  const rc = await pull3(vid, { operation: 'video' });
  assert.equal(rc.ok, true);
  assert.equal(coarseFrames, 5);
});
