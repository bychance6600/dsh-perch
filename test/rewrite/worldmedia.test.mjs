// 「看世界·听/看」真运行时（wire/world-runtime·D）：worldmedia.js + plugin 接线。
// 覆盖：ffmpeg 解码 WAV（参数/规整/失败/超时清理）；宿主 speechToText 服务（resolve/transcribe/prepare）；hear path/url 成败；
// watch：B 站公开字幕轨 → 字幕文本；无字幕 → 公开音轨 ASR（仅当有 ffmpeg+ASR）；没有字幕/转写 → 明确失败不写 see；非 B 站 URL → 明确失败；不拿 HTML/简介冒充。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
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
  // 6) 非 B 站 URL / 坏响应 / HTTP 错 / 抛错 → 明确失败，永不抛
  r = await pull('https://example.com/video.mp4', { operation: 'video' });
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
  apply(mkCtx(reg, null), { settingsRoot: d, ledgerFile: file, capabilities: { web: true, files: true }, budgetOk: true, authorized: true, workspaceRoot: d, fetchImpl: net.fetchImpl });
  const watch = reg.find((x) => x.name === 'perch_watch');
  let r = await watch.execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 3, max_minutes: 1 }, { callId: 'wm-w1' });
  assert.equal(r.ok, true); assert.equal(r.partial, true); assert.ok(r.text.includes('第一句字幕'));
  let evs = readEvents(file); assert.equal(evs.length, 1);
  assert.deepEqual([evs[0].type, evs[0].action, evs[0].source, evs[0].taint], ['see', 'see', { kind: 'world', person_id: null }, 'untrusted']);
  assert.ok(evs[0].body.includes('第一句字幕') && Array.isArray(evs[0].tags), '看视频只写 see 观察（tags 为空数组），正文是真实字幕文本');
  // 失败（非 B 站 URL）：pull 返回 unsupported → pull-failed，不写 see；即便 URL 看起来像网页也不拿 HTML 冒充
  r = await watch.execute({ url: 'https://example.com/watch?v=1', frames: 3, max_minutes: 1 }, { callId: 'wm-w2' });
  assert.deepEqual([r.ok, r.why, readEvents(file).length], [false, 'pull-failed', 1]);
  // 无字幕 + 无 ASR（宿主没 speechToText，且没注入 transcribeImpl）：pull 返回 no-asr → 失败，不写 see
  const net2 = fakeWatchNet('nosub'); const reg2 = [];
  apply(mkCtx(reg2, null), { settingsRoot: d, ledgerFile: join(d, 'e2.jsonl'), capabilities: { web: true }, budgetOk: true, authorized: true, workspaceRoot: d, fetchImpl: net2.fetchImpl });
  r = await reg2.find((x) => x.name === 'perch_watch').execute({ url: `https://www.bilibili.com/video/${BV}`, frames: 3 }, { callId: 'wm-w3' });
  assert.deepEqual([r.ok, r.why, existsSync(join(d, 'e2.jsonl'))], [false, 'pull-failed', false]);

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
  // 解码失败 → pull-failed，不写 see
  const reg4 = [];
  apply(mkCtx(reg4, null), { settingsRoot: d, ledgerFile: join(d, 'e4.jsonl'), capabilities: { files: true }, workspaceRoot: d, env: { DSH_ROOST_FFMPEG: process.execPath }, decodeImpl: async () => ({ ok: false, why: 'decode-failed' }), transcribeImpl: async () => ({ ok: true, text: '不该到这一步' }) });
  r = await reg4.find((x) => x.name === 'perch_hear').execute({ path: 'workspace/x.wav' }, { callId: 'wm-h2' });
  assert.deepEqual([r.ok, r.why, existsSync(join(d, 'e4.jsonl'))], [false, 'pull-failed', false]);
});
