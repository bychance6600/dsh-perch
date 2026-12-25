/** 集成层 · 「看世界·听/看」真运行时（wire/world-runtime·D）：
 *  - perch_hear：本地 path 或 http(s) 音频 URL → ffmpeg 解码 16kHz 单声道 PCM16 WAV（canonicalWav）→ 宿主 speechToText（resolve/transcribe）→ {ok:true,text}。
 *  - perch_watch：真实 B 站视频——画面走平台无关的故事板内核（均布抽帧、烧格号/时间码、拼图 JPG → 宿主附件图片）；
 *    声音走字幕轨，没有字幕就用 playurl 音轨经 ffmpeg 解 WAV + 宿主 ASR（长音频自动分块）；已登录时请求附带 B 站 cookie。
 *    只看画面或只听音轨都可以；两者都拿不到才 {ok:false}（不写 see，不拿网页 HTML 或简介冒充看过视频）。
 *  - ffmpeg 查找 走 executor.resolveFfmpeg（DSH_ROOST_FFMPEG → 自带 bin → PATH），缺了就明确失败。
 * 零依赖：node:child_process / node:fs / node:os / node:crypto / node:path；全部失败 resolve 成 {ok:false, why}，永不抛。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';
import { mixinKey, signQuery, BILI_API, BILI_UA, cookieHeaderValue } from './worldlook.js';
import { buildStoryboard, probeVideoDuration, coarseFrameCount } from './storyboard.js';

export const HEAR_MAX_BYTES = 25 * 1024 * 1024;
export const HEAR_DOWNLOAD_TIMEOUT_MS = 20000;
export const DECODE_TIMEOUT_MS = 60000;
export const TRANSCRIBE_TIMEOUT_MS = 60000;
export const HEAR_MINUTES_DEFAULT = 10;
/** 细看时间段：仅认 fromSec/toSec 合法有限数（0 ≤ from < to）；否则 null。 */
function readRange(pullOpts) {
  try {
    const s = pullOpts && typeof pullOpts === 'object' ? pullOpts.fromSec : undefined;
    const e = pullOpts && typeof pullOpts === 'object' ? pullOpts.toSec : undefined;
    if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return null;
    if (typeof e !== 'number' || !Number.isFinite(e) || e <= s) return null;
    return { fromSec: s, toSec: e };
  } catch { return null; }
}
function rangeLabel(r) {
  const t = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}`;
  return `${t(r.fromSec)}–${t(r.toSec)}`;
}

/** 把 WAV 规整成「44 字节头 + fmt + data」最简形态（宿主转写只认最朴素 WAV；去掉 LIST 等块）。 */
export function canonicalWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) throw new Error('WAV 太短');
  if (buf.subarray(0, 4).toString('latin1') !== 'RIFF' || buf.subarray(8, 12).toString('latin1') !== 'WAVE') throw new Error('不是 RIFF/WAVE');
  let off = 12; let fmt = null; let data = null;
  while (off + 8 <= buf.length) {
    const id = buf.subarray(off, off + 4).toString('latin1');
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (body + size > buf.length) break;
    if (id === 'fmt ' && fmt === null) fmt = buf.subarray(body, body + size);
    else if (id === 'data' && data === null) data = buf.subarray(body, body + size);
    if (fmt !== null && data !== null) break;
    off = body + size + (size % 2);
  }
  if (fmt === null || data === null) throw new Error('WAV 里没有 fmt/data 块');
  if (fmt.length < 16) throw new Error('fmt 块不完整');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1');
  head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16);
  fmt.copy(head, 20, 0, Math.min(16, fmt.length));
  head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}
/** 规整后 WAV 的时长（秒）：data 字节数 / byteRate；坏入参 → null。 */
export function wavDurationSec(wav) {
  try {
    if (!Buffer.isBuffer(wav) || wav.length < 44) return null;
    const byteRate = wav.readUInt32LE(28), dataSize = wav.readUInt32LE(40);
    if (!(byteRate > 0) || dataSize < 0) return null;
    return Math.round((dataSize / byteRate) * 1000) / 1000;
  } catch { return null; }
}
/** 跑一次 ffmpeg（只收 stderr 末段用于报错）；成功 resolve，失败 reject(Error)。 */
export function runFfmpeg(bin, args, timeoutMs = DECODE_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let stderr = ''; let settled = false; let timer = null; let child = null;
    const finish = (fn, value) => { if (settled) return false; settled = true; if (timer !== null) clearTimeout(timer); fn(value); return true; };
    try { child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); }
    catch (error) { reject(new Error(`启动 ffmpeg 失败：${error?.message ?? error}`)); return; }
    timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } finish(reject, new Error(`ffmpeg 超时（${timeoutMs}ms）`)); }, timeoutMs);
    timer?.unref?.();
    child.stderr?.on('data', (chunk) => { if (stderr.length < 4000) stderr += String(chunk); });
    child.on('error', (error) => finish(reject, new Error(`ffmpeg 起不来：${error?.message ?? error}`)));
    child.on('close', (code, signal) => { if (settled) return; if (code === 0) { finish(resolve); return; } finish(reject, new Error(`ffmpeg 退出码 ${code ?? signal ?? '?'}：${stderr.trim().slice(-300) || '没有输出'}`)); });
  });
}
/** 任意常见音频/视频文件（或带 headers 的 http(s) 流）→ 16kHz 单声道 PCM16 WAV（规整 canon）。失败 → {ok:false, why:'no-ffmpeg'|'decode-failed'}。永不抛。 */
export async function decodeToWav(inputPath, opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const ffmpegPath = typeof o.ffmpegPath === 'string' ? o.ffmpegPath : '';
  if (ffmpegPath === '') return { ok: false, why: 'no-ffmpeg' };
  if (typeof inputPath !== 'string' || inputPath === '') return { ok: false, why: 'decode-failed' };
  const out = path.join(typeof o.tmpDir === 'string' && o.tmpDir !== '' ? o.tmpDir : os.tmpdir(), `dsh-perch-wav-${randomUUID()}.wav`);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
  if (typeof o.inputHeaders === 'string' && o.inputHeaders !== '') args.push('-headers', o.inputHeaders);
  args.push('-i', inputPath);
  if (Number.isFinite(o.maxSeconds) && o.maxSeconds > 0) args.push('-t', String(Math.floor(o.maxSeconds)));
  // 宿主的 speechToText 只吃 16k 单声道 PCM16 WAV；不带元数据（ffmpeg 会写 LIST 块，宿主只认最朴素 WAV）。
  args.push('-vn', '-map_metadata', '-1', '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', '-f', 'wav', out);
  const run = typeof o.runImpl === 'function' ? o.runImpl : runFfmpeg;
  let buf;
  try {
    try { await run(ffmpegPath, args, Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : DECODE_TIMEOUT_MS); }
    catch { return { ok: false, why: 'decode-failed' }; }
    try { buf = fs.readFileSync(out); } catch { return { ok: false, why: 'decode-failed' }; }
  } catch { return { ok: false, why: 'decode-failed' }; }
  finally { try { fs.unlinkSync(out); } catch { /* 已不存在 */ } }
  try {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, why: 'decode-failed' };
    return { ok: true, wav: canonicalWav(buf) };
  } catch { return { ok: false, why: 'decode-failed' }; }
}

/** 等宿主本地转写服务就绪（未准备时请宿主 prepare 并轮询；算法移植自旧版 senses.ensureReady）。 */
function providerIdOf(svc) { try { const id = svc?.snapshot?.()?.selection?.providerId; if (typeof id === 'string' && id !== '') return id; } catch { /* default */ } return 'sensevoice-local'; }
function preparationOf(svc, id) { try { const list = svc?.snapshot?.()?.providers; if (!Array.isArray(list)) return null; const hit = list.find((p) => p && p.id === id); return hit?.preparation ?? null; } catch { return null; } }
export async function ensureSpeechReady(svc, { waitMs = 15 * 60 * 1000, sleepImpl = null, now = () => Date.now() } = {}) {
  if (!svc || typeof svc !== 'object') return { ok: false, why: 'no-service' };
  if (typeof svc.snapshot !== 'function' || typeof svc.prepare !== 'function') return { ok: true };
  const id = providerIdOf(svc);
  let prep = preparationOf(svc, id);
  const phase0 = String(prep?.phase ?? 'ready');
  if (phase0 === 'ready' || phase0 === 'standby') return { ok: true };
  if (phase0 === 'failed') return { ok: false, why: 'prepare-failed' };
  const requestPrepare = () => { try { const r = svc.prepare(id); if (r && typeof r.catch === 'function') r.catch(() => {}); return null; } catch (e) { return String(e?.message ?? e); } };
  if (phase0 !== 'checking') { const err = requestPrepare(); if (err !== null) return { ok: false, why: 'prepare-failed' }; }
  const started = now();
  const sleeper = typeof sleepImpl === 'function' ? sleepImpl : (ms) => new Promise((r) => setTimeout(r, ms));
  while (now() - started < waitMs) {
    await sleeper(500);
    prep = preparationOf(svc, id);
    const phase = String(prep?.phase ?? 'ready');
    if (phase === 'ready' || phase === 'standby') return { ok: true };
    if (phase === 'failed') return { ok: false, why: 'prepare-failed' };
    if (phase === 'unprepared' || phase === 'cancelled') { const err = requestPrepare(); if (err !== null) return { ok: false, why: 'prepare-failed' }; }
  }
  return { ok: false, why: 'prepare-failed' };
}
/** 宿主 speechToText 单次录音上限保守值：默认 4MB / 120s；按 90s 切块（约 2.88MB）稳过。 */
export const SPEECH_CHUNK_SECONDS = 90;
export const SPEECH_CHUNK_MAX_BYTES = 3 * 1024 * 1024;
/** canonical WAV → 多个不超过上限的 WAV 分块（16k 单声道 PCM16）；短音频原样一块；坏头/短音原样返回。 */
export function splitWavChunks(wav, opts = {}) {
  try {
    if (!Buffer.isBuffer(wav) || wav.length <= 44) return Buffer.isBuffer(wav) && wav.length > 0 ? [wav] : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const byteRate = wav.readUInt32LE(28), blockAlign = wav.readUInt16LE(32), dataSize = wav.readUInt32LE(40);
    if (!(byteRate > 0) || !(blockAlign > 0) || dataSize <= 0) return [wav];
    const dataLen = Math.min(dataSize, wav.length - 44);
    const maxSec = Number.isFinite(o.maxSeconds) && o.maxSeconds > 0 ? o.maxSeconds : SPEECH_CHUNK_SECONDS;
    const maxBytes = Number.isFinite(o.maxBytes) && o.maxBytes > 0 ? o.maxBytes : SPEECH_CHUNK_MAX_BYTES;
    const perSecBytes = Math.min(byteRate, maxBytes / maxSec);
    let chunkBytes = Math.floor(maxSec * perSecBytes / blockAlign) * blockAlign;
    if (!(chunkBytes > 0)) return [wav];
    if (dataLen <= chunkBytes) return [wav];
    const chunks = [];
    for (let off = 0; off < dataLen; off += chunkBytes) {
      const len = Math.min(chunkBytes, dataLen - off);
      const head = Buffer.from(wav.subarray(0, 44));
      head.writeUInt32LE(36 + len, 4); head.writeUInt32LE(len, 40);
      chunks.push(Buffer.concat([head, wav.subarray(44 + off, 44 + off + len)]));
    }
    return chunks;
  } catch { return Buffer.isBuffer(wav) && wav.length > 0 ? [wav] : []; }
}
/** 把宿主 speechToText 服务包成 transcriber(wav, {language, timeoutMs}) → {ok:true,text}|{ok:false,why}。
 * 超过宿主单次限制的长录音自动切块逐段转写，再按顺序拼回。 */
export function createSpeechTranscriber(service, opts = {}) {
  return async function transcribe(wav, o = {}) {
    try {
      const svc = service && typeof service === 'object' ? service : null;
      if (!svc || typeof svc.resolve !== 'function' || typeof svc.transcribe !== 'function') return { ok: false, why: 'no-asr' };
      if (!wav || !wav.length) return { ok: false, why: 'empty-audio' };
      const ready = await ensureSpeechReady(svc, opts);
      if (!ready.ok) return { ok: false, why: ready.why };
      const chunks = splitWavChunks(wav, opts);
      if (chunks.length === 0) return { ok: false, why: 'empty-audio' };
      const perTimeout = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : TRANSCRIBE_TIMEOUT_MS;
      const ac = new AbortController();
      const timer = setTimeout(() => { try { ac.abort(new Error('转写超时')); } catch { /* ignore */ } }, perTimeout * chunks.length); timer?.unref?.();
      const language = typeof o.language === 'string' && o.language !== '' ? o.language : (opts.language ?? 'zh');
      const parts = []; let failed = '';
      try {
        for (const chunk of chunks) {
          try {
            const spec = svc.resolve({ audio: chunk, language });
            const res = await svc.transcribe(spec, ac.signal);
            const text = typeof res?.text === 'string' ? res.text.replace(/\s+/g, ' ').trim() : '';
            if (text !== '') parts.push(text);
          } catch { failed = 'transcribe-failed'; }
        }
      } finally { clearTimeout(timer); }
      if (parts.length > 0) return { ok: true, text: parts.join(' ') };
      return { ok: false, why: failed || 'empty-text' };
    } catch { return { ok: false, why: 'transcribe-failed' }; }
  };
}

/** 边下边量下载到临时文件（大小上限 + 超时）；失败 → {ok:false, why:'too-large'|'download-failed'}。 */
async function downloadToTemp(url, { fetchImpl, maxBytes, tmpDir, timeoutMs }) {
  if (typeof fetchImpl !== 'function') return { ok: false, why: 'download-failed' };
  try {
    const u = new URL(String(url));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, why: 'download-failed' };
  } catch { return { ok: false, why: 'download-failed' }; }
  const ctrl = new AbortController();
  const timer = setTimeout(() => { try { ctrl.abort(); } catch { /* ignore */ } }, timeoutMs); timer?.unref?.();
  try {
    let res;
    try { res = await fetchImpl(String(url), { method: 'GET', signal: ctrl.signal, headers: { 'user-agent': BILI_UA } }); } catch { return { ok: false, why: 'download-failed' }; }
    if (!res || typeof res !== 'object' || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return { ok: false, why: 'download-failed' };
    try {
      const declared = Number(res.headers?.get?.('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, why: 'too-large' };
    } catch { /* 没长度头 */ }
    let buf;
    try {
      if (res.body && typeof res.body[Symbol.asyncIterator] === 'function') {
        const chunks = []; let total = 0;
        for await (const chunk of res.body) { const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); total += b.length; if (total > maxBytes) return { ok: false, why: 'too-large' }; chunks.push(b); }
        buf = Buffer.concat(chunks);
      } else if (typeof res.arrayBuffer === 'function') { buf = Buffer.from(await res.arrayBuffer()); }
      else if (typeof res.text === 'function') { buf = Buffer.from(await res.text(), 'utf8'); }
      else return { ok: false, why: 'download-failed' };
    } catch { return { ok: false, why: 'download-failed' }; }
    if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, why: 'download-failed' };
    if (buf.length > maxBytes) return { ok: false, why: 'too-large' };
    const ext = (() => { try { const p = new URL(String(url)).pathname; const m = /\.([a-z0-9]{2,5})$/i.exec(p); return m ? m[1].toLowerCase() : 'audio'; } catch { return 'audio'; } })();
    const file = path.join(tmpDir || os.tmpdir(), `dsh-perch-audio-${randomUUID()}.${ext}`);
    try { fs.writeFileSync(file, buf, { mode: 0o600 }); } catch { return { ok: false, why: 'download-failed' }; }
    return { ok: true, path: file, bytes: buf.length };
  } finally { clearTimeout(timer); }
}

/** 造 perch_hear 的 deps.hear(ref)：ref {kind:'path',path,maxMinutes}|{kind:'url',url,maxMinutes}。
 * opts {fetchImpl, getFfmpegPath(), speech（宿主 speechToText 服务）, decodeImpl?, transcribeImpl?, tmpDir?}。返回 async → {ok:true,text,transcript,durationSec}|{ok:false,why,message}。 */
export function createWorldHear(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : globalThis.fetch;
  const tmpDir = typeof o.tmpDir === 'string' && o.tmpDir !== '' ? o.tmpDir : os.tmpdir();
  const transcribe = typeof o.transcribeImpl === 'function' ? o.transcribeImpl : createSpeechTranscriber(o.speech, { language: o.language });
  const decode = typeof o.decodeImpl === 'function' ? o.decodeImpl : decodeToWav;
  return async function hear(ref) {
    let temp = null;
    try {
      const kind = ref && typeof ref === 'object' ? ref.kind : '';
      const maxMinutes = Number.isInteger(ref?.maxMinutes) && ref.maxMinutes > 0 ? Math.min(ref.maxMinutes, 10) : HEAR_MINUTES_DEFAULT;
      let input;
      if (kind === 'path') {
        if (typeof ref.path !== 'string' || ref.path === '') return { ok: false, why: 'bad-args', message: '没听成' };
        input = ref.path;
      } else if (kind === 'url') {
        const dl = await downloadToTemp(ref.url, { fetchImpl, maxBytes: HEAR_MAX_BYTES, tmpDir, timeoutMs: HEAR_DOWNLOAD_TIMEOUT_MS });
        if (!dl.ok) return { ok: false, why: dl.why, message: '没听成' };
        input = dl.path; temp = dl.path;
      } else return { ok: false, why: 'bad-args', message: '没听成' };
      const ffmpegPath = (() => { try { return typeof o.getFfmpegPath === 'function' ? o.getFfmpegPath() : o.ffmpegPath; } catch { return null; } })();
      if (typeof ffmpegPath !== 'string' || ffmpegPath === '') return { ok: false, why: 'no-ffmpeg', message: '现在听不了（缺 ffmpeg）' };
      const dec = await decode(input, { ffmpegPath, maxSeconds: maxMinutes * 60, timeoutMs: DECODE_TIMEOUT_MS, tmpDir });
      if (!dec || dec.ok !== true || !dec.wav) return { ok: false, why: (dec && dec.why) || 'decode-failed', message: '没听成' };
      const tr = await transcribe(dec.wav, { language: o.language ?? 'zh', timeoutMs: TRANSCRIBE_TIMEOUT_MS });
      if (!tr || tr.ok !== true || typeof tr.text !== 'string' || tr.text.trim() === '') return { ok: false, why: (tr && tr.why) || 'transcribe-failed', message: '没听成' };
      const text = tr.text.trim();
      return { ok: true, text, transcript: text, durationSec: wavDurationSec(dec.wav) };
    } catch { return { ok: false, why: 'hear-failed', message: '没听成' }; }
    finally { if (temp !== null) { try { fs.unlinkSync(temp); } catch { /* 已删 */ } } }
  };
}

/** 可注入 fetch 的 JSON 请求（B 站看视频用）：同 worldlook 口径，HTTP 错/超时/坏 JSON → {ok:false, why}。 */
async function fetchJson(url, { fetchImpl, headers, timeoutMs }) {
  if (typeof fetchImpl !== 'function') return { ok: false, why: 'network' };
  let ctrl = null; try { if (typeof AbortController === 'function') ctrl = new AbortController(); } catch { ctrl = null; }
  let timer = null;
  const timeoutP = new Promise((resolve) => { timer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch { /* ignore */ } resolve({ ok: false, why: 'timeout' }); }, timeoutMs); try { timer.unref?.(); } catch { /* ignore */ } });
  const run = (async () => {
    try {
      const res = await fetchImpl(url, { method: 'GET', headers, signal: ctrl ? ctrl.signal : undefined });
      if (!res || typeof res !== 'object' || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return { ok: false, why: 'http' };
      let json;
      if (typeof res.text === 'function') { const text = await res.text(); if (typeof text !== 'string') return { ok: false, why: 'bad-response' }; try { json = JSON.parse(text); } catch { return { ok: false, why: 'bad-response' }; } }
      else if (typeof res.json === 'function') { try { json = await res.json(); } catch { return { ok: false, why: 'bad-response' }; } }
      else return { ok: false, why: 'bad-response' };
      if (json === null || typeof json !== 'object') return { ok: false, why: 'bad-response' };
      return { ok: true, json };
    } catch { return { ok: false, why: 'network' }; }
  })();
  try { return await Promise.race([run, timeoutP]); } finally { if (timer) clearTimeout(timer); }
}
function bvOfUrl(raw) {
  const m = /BV[0-9A-Za-z]{10}/.exec(String(raw ?? ''));
  if (m) return m[0];
  try { const u = new URL(String(raw)); const b = u.searchParams.get('bvid'); if (typeof b === 'string' && /^BV[0-9A-Za-z]{10}$/.test(b)) return b; } catch { /* not url */ }
  return null;
}
const stripSubText = (s) => String(s ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();

/** 造 perch_watch 的 deps.pull(url, {operation:'video', frames, maxMinutes, transcriptOnly}) 的真运行时。
 * 平台翻译器只把链接换成「视频流 + 时长 + 请求头」：B 站视频链（公开字幕/公开低清流）、可注入的渠道 translator（如抖音详情页接口）、公网视频直链；
 * 画面走平台无关的 storyboard.buildStoryboard（均布抽帧/烧格号时间码/拼图）→ saveImage 落成宿主附件引用；
 * 声音：B 站公开字幕轨优先，没有字幕才取音轨做 ASR；直链直接解码音轨做 ASR（长音频自动分块）。
 * opts {fetchImpl, getFfmpegPath(), speech, saveImage?(image), imageChannel?(exec), resolveVideo?(url), extractStoryboardImpl?, probeImpl?, runFfmpegImpl?, probeRunImpl?, fontFile?, decodeImpl?, transcribeImpl?, timeoutMs?, wbiCache?, cookie|getCookie}。
 * 返回 {ok:true, text, partial, transcriptSource, hasVisual, images, storyboard?, durationSec} 或 {ok:false, why, message}；永不抛，不写账本。 */
export function createWorldPull(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : globalThis.fetch;
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 8000;
  const wbiCache = o.wbiCache && typeof o.wbiCache === 'object' ? o.wbiCache : { mk: '', at: 0 };
  const decode = typeof o.decodeImpl === 'function' ? o.decodeImpl : decodeToWav;
  const transcribe = typeof o.transcribeImpl === 'function' ? o.transcribeImpl : createSpeechTranscriber(o.speech, { language: 'zh' });
  const saveImage = typeof o.saveImage === 'function' ? o.saveImage : null;
  const extractStoryboard = typeof o.extractStoryboardImpl === 'function' ? o.extractStoryboardImpl : buildStoryboard;
  const probeDuration = typeof o.probeImpl === 'function' ? o.probeImpl : probeVideoDuration;
  /** 平台视频翻译器（如抖音）：链接 → {ok:true, streamUrl, durationSec, inputHeaders, label, title, author, id}；非本平台 → {ok:false,why:'unsupported'}。 */
  const resolveVideo = typeof o.resolveVideo === 'function' ? o.resolveVideo : null;
  const headers = { 'user-agent': BILI_UA, referer: 'https://www.bilibili.com/', accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9' };
  const readCookie = () => {
    try { return cookieHeaderValue(typeof o.getCookie === 'function' ? o.getCookie() : o.cookie); } catch { return ''; }
  };
  const cookieTag = (ck) => (ck === '' ? '' : createHash('sha256').update(ck).digest('hex').slice(0, 12));
  const headersForUrl = (url) => {
    const ck = readCookie();
    if (ck === '') return headers;
    try { if (new URL(String(url)).hostname === 'api.bilibili.com') return { ...headers, cookie: ck }; } catch { /* 非法 URL 不带 */ }
    return headers;
  };
  const getJson = (url) => fetchJson(url, { fetchImpl, headers: headersForUrl(url), timeoutMs });
  async function api(pathName, params, signed = false) {
    let query;
    if (signed) {
      const tag = cookieTag(readCookie());
      let mk = '';
      if (typeof wbiCache.mk === 'string' && wbiCache.mk.length === 32 && (typeof wbiCache.ckTag === 'string' ? wbiCache.ckTag : '') === tag) mk = wbiCache.mk;
      else {
        const nav = await getJson(`${BILI_API}/x/web-interface/nav`);
        if (!nav.ok) return nav;
        const w = nav.json?.data?.wbi_img || {};
        const base = (u) => String(u ?? '').split('?')[0].split('/').pop().split('.')[0];
        mk = mixinKey(base(w.img_url), base(w.sub_url));
        if (mk.length !== 32) return { ok: false, why: 'no-wbi' };
        wbiCache.mk = mk; wbiCache.at = Date.now(); wbiCache.ckTag = tag;
      }
      query = signQuery(params, mk, Math.floor(Date.now() / 1000));
    } else {
      query = Object.keys(params || {}).filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '').map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`).join('&');
    }
    const r = await getJson(`${BILI_API}${pathName}${query ? `?${query}` : ''}`);
    if (!r.ok) return r;
    if (r.json.code !== 0) return { ok: false, why: r.json.code === -412 || r.json.code === -352 || r.json.code === -509 ? 'risk' : 'api-error' };
    return { ok: true, data: r.json.data };
  }
  const failMessage = (why) => (why === 'no-transcript' ? '这条没拿到字幕或音轨'
    : why === 'no-ffmpeg' ? '这条没有字幕，也没法解码音轨'
      : why === 'no-asr' ? '这条没有字幕，也听不了音轨'
        : why === 'no-image-model' ? '当前模型看不了图片'
          : why === 'no-image-channel' ? '现在没有图片通道'
            : why === 'transcribe-failed' ? '没拉到音轨转写' : '没拉到');
  const visualFailText = (why) => (why === 'no-image-model' ? '当前模型看不了图片'
    : why === 'no-image-channel' ? '现在没有图片通道'
      : why === 'no-ffmpeg' ? '缺 ffmpeg'
        : why === 'no-stream' ? '没拿到视频流'
          : why === 'save-failed' ? '图片存不进来'
            : why === 'no-duration' || why === 'no-frames' ? '读不到视频时长'
              : '抽帧失败');
  const getFfmpegPath = () => { try { return typeof o.getFfmpegPath === 'function' ? o.getFfmpegPath() : o.ffmpegPath; } catch { return null; } };
  const hasAsr = () => !!(o.speech && typeof o.speech === 'object') || typeof o.transcribeImpl === 'function';
  const buildVisionLine = (visual) => {
    const gridTxt = visual.grid ? `${visual.grid.cols}x${visual.grid.rows}，` : '';
    const cellTxt = visual.cells.map((c) => `${c.cell} ${c.timecode}${c.missing ? '(缺帧)' : ''}`).join(' · ');
    return `【画面故事板】${visual.cells.length} 格（${gridTxt}每格左上角有格号和时间码）：${cellTxt}`;
  };
  async function imageChannelStatus(exec) {
    if (saveImage === null) return { ok: false, why: 'no-image-channel' };
    if (typeof o.imageChannel !== 'function') return { ok: true };
    try {
      const r = await o.imageChannel(exec);
      return r && r.ok === true ? { ok: true } : { ok: false, why: (r && r.why) || 'no-image-channel' };
    } catch { return { ok: false, why: 'no-image-channel' }; }
  }
  async function runVision({ input, durationSec, inputHeaders, maxFrames, ffmpegPath, startSec, endSec }) {
    try {
      const sb = await extractStoryboard({
        input, durationSec, frames: maxFrames, ffmpegPath: typeof ffmpegPath === 'string' ? ffmpegPath : '',
        inputHeaders, fontFile: o.fontFile, runImpl: typeof o.runFfmpegImpl === 'function' ? o.runFfmpegImpl : undefined,
        ...(Number.isFinite(startSec) && Number.isFinite(endSec) ? { startSec, endSec } : {}),
      });
      if (!(sb && sb.ok === true && sb.image && Buffer.isBuffer(sb.image.bytes))) return { ok: false, why: (sb && sb.why) || 'extract-failed' };
      let saved = null;
      try { saved = await saveImage({ bytes: sb.image.bytes, mediaType: sb.image.mediaType, name: sb.image.name }); } catch { saved = null; }
      const ref = saved && saved.ok === true && saved.attachment && typeof saved.attachment === 'object' ? saved.attachment : saved;
      if (!(ref && typeof ref === 'object' && ref.ok !== false && typeof ref.attachmentId === 'string' && ref.attachmentId !== '')) return { ok: false, why: 'save-failed' };
      return {
        ok: true, ref,
        cells: Array.isArray(sb.cells) ? sb.cells : [],
        grid: sb.grid && typeof sb.grid === 'object' ? sb.grid : null,
        width: typeof sb.image.width === 'number' ? sb.image.width : null,
        height: typeof sb.image.height === 'number' ? sb.image.height : null,
        missingCells: Array.isArray(sb.missingCells) ? sb.missingCells : [],
      };
    } catch { return { ok: false, why: 'extract-failed' }; }
  }
  async function pullBilibili(url, pullOpts) {
    const bvid = bvOfUrl(url);
    const range = readRange(pullOpts);
    const maxMinutes = Number.isInteger(pullOpts?.maxMinutes) && pullOpts.maxMinutes > 0 ? Math.min(pullOpts.maxMinutes, 10) : 10;
    const transcriptOnly = pullOpts?.transcriptOnly === true && range === null;
    const maxFrames = Number.isInteger(pullOpts?.frames) && pullOpts.frames >= 1 ? Math.min(pullOpts.frames, 12)
      : (range !== null ? 8 : null);
    const view = await api('/x/web-interface/view', { bvid });
    if (!view.ok) return { ok: false, why: view.why, message: '没拉到' };
    const d = view.data && typeof view.data === 'object' ? view.data : null;
    const cid = d?.pages?.[0]?.cid ?? d?.cid;
    if (!d || typeof cid !== 'number' || !(cid > 0)) return { ok: false, why: 'bad-response', message: '没拉到' };
    const durationSec = typeof d.duration === 'number' && Number.isFinite(d.duration) && d.duration > 0 ? d.duration : null;
    const title = String(d.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const up = String(d.owner?.name ?? d.author ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const head = `【B站视频】${title}${up ? ` — ${up}` : ''}（${bvid}）`;
    // 1) 公开字幕轨（多数情况需登录；拿不到不报错，继续试音轨转写/画面）；细看某段时不重复拉整条字幕。
    let subtitleText = '';
    try {
      if (range !== null) throw new Error('range-mode');
      const pl = await api('/x/player/wbi/v2', { bvid, cid }, true);
      const subs = Array.isArray(pl?.data?.subtitle?.subtitles) ? pl.data.subtitle.subtitles : [];
      const pick = subs.find((s) => s && typeof s.subtitle_url === 'string' && /zh|中文|AI/i.test(String(s.lan ?? '') + String(s.lan_doc ?? ''))) || subs.find((s) => s && typeof s.subtitle_url === 'string');
      if (pick) {
        const subUrl = pick.subtitle_url.startsWith('//') ? `https:${pick.subtitle_url}` : pick.subtitle_url;
        if (/^https?:\/\//.test(subUrl)) {
          const sr = await getJson(subUrl);
          const body = sr.ok && Array.isArray(sr.json?.body) ? sr.json.body : [];
          const lines = body.map((x) => String(x?.content ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
          if (lines.length > 0) subtitleText = stripSubText(lines.join('\n'));
        }
      }
    } catch { subtitleText = ''; }
    const ffmpegPath = getFfmpegPath();
    const inputHeaders = `Referer: https://www.bilibili.com/\r\nUser-Agent: ${BILI_UA}\r\n`;
    const imageCheck = transcriptOnly ? { ok: false, why: 'transcript-only' } : await imageChannelStatus(pullOpts?.exec);
    // 有字幕且不需要/没法抽画面：不拉 playurl（省一次请求）
    if (subtitleText !== '' && (transcriptOnly || imageCheck.ok !== true)) {
      const imgNote = !transcriptOnly && imageCheck.ok !== true ? `（画面没抽到：${visualFailText(imageCheck.why)}）` : '';
      const text = `${head}\n（视频字幕轨，不是画面）\n${subtitleText}${imgNote ? `\n${imgNote}` : ''}`;
      return { ok: true, text, partial: transcriptOnly ? false : true, transcriptSource: 'subtitle', hasVisual: false, images: [], durationSec, coverage: { minutes: maxMinutes, cells: 0 } };
    }
    // 2) 公开 playurl：抽画面和转写音轨共用同一条低清流
    const play = await api('/x/player/playurl', { bvid, cid, qn: 16, fnval: 1, fourk: 0 });
    const streamUrl = play.ok && typeof play.data?.durl?.[0]?.url === 'string' ? play.data.durl[0].url : '';
    // 2a) 画面故事板
    let visual = null;
    let visualError = null;
    const framesWanted = maxFrames !== null ? maxFrames : coarseFrameCount(durationSec > 0 ? durationSec : 300);
    const canVisual = !transcriptOnly && imageCheck.ok === true && saveImage !== null && (typeof o.extractStoryboardImpl === 'function' || (typeof ffmpegPath === 'string' && ffmpegPath !== ''));
    if (canVisual) {
      if (streamUrl === '') visualError = 'no-stream';
      else if (!(durationSec > 0)) visualError = 'no-frames';
      else {
        const vr = await runVision({ input: streamUrl, durationSec, inputHeaders, maxFrames: framesWanted, ffmpegPath, startSec: range?.fromSec, endSec: range?.toSec });
        if (vr.ok) visual = vr; else visualError = vr.why;
      }
    }
    // 2b) 字幕优先；没有字幕才走 ASR；细看某段只看这段画面，不重复转写整条声音
    let transcriptText = subtitleText;
    let transcriptSource = subtitleText !== '' ? 'subtitle' : null;
    let transcriptFailure = null;
    if (range !== null) transcriptText = '';
    if (transcriptText === '' && range === null) {
      if (streamUrl === '') transcriptFailure = 'no-transcript';
      else if (typeof ffmpegPath !== 'string' || ffmpegPath === '') transcriptFailure = 'no-ffmpeg';
      else if (!hasAsr()) transcriptFailure = 'no-asr';
      else {
        const dec = await decode(streamUrl, { ffmpegPath, inputHeaders, maxSeconds: maxMinutes * 60, timeoutMs: DECODE_TIMEOUT_MS });
        if (!dec || dec.ok !== true || !dec.wav) transcriptFailure = (dec && dec.why) || 'decode-failed';
        else {
          const tr = await transcribe(dec.wav, { language: 'zh', timeoutMs: TRANSCRIBE_TIMEOUT_MS });
          if (!tr || tr.ok !== true || typeof tr.text !== 'string' || tr.text.trim() === '') transcriptFailure = (tr && tr.why) || 'transcribe-failed';
          else { transcriptText = tr.text.trim(); transcriptSource = 'asr'; }
        }
      }
    }
    const hasVisual = visual !== null;
    const hasTranscript = transcriptText !== '';
    if (!hasTranscript && !hasVisual) {
      const why = transcriptFailure || visualError || (imageCheck.ok !== true ? imageCheck.why : null) || 'no-transcript';
      return { ok: false, why, message: failMessage(why) };
    }
    const parts = [head];
    if (range !== null) parts.push(`（这次只细看 ${rangeLabel(range)} 这一段，不重复转写声音；时间码是整条视频里的时间）`);
    if (hasVisual) parts.push(buildVisionLine(visual));
    else if (!transcriptOnly && (visualError || imageCheck.ok !== true)) parts.push(`（画面没抽到：${visualFailText(visualError || imageCheck.why)}）`);
    if (hasTranscript) {
      const note = transcriptSource === 'subtitle' ? `（视频字幕轨${hasVisual ? '' : '，不是画面'}）` : `（只转写了音轨里的语音${hasVisual ? '' : '，不是画面'}）`;
      parts.push(note, transcriptText);
    } else if (range === null) parts.push('（音轨这次没转写出来，只看画面）');
    const partial = range !== null ? !hasVisual : (transcriptOnly ? false : !(hasTranscript && hasVisual));
    const out = {
      ok: true, text: parts.join('\n'), partial, transcriptSource, hasVisual,
      images: hasVisual ? [visual.ref] : [], durationSec,
      coverage: { minutes: maxMinutes, cells: hasVisual ? visual.cells.length : 0, ...(range !== null ? { fromSec: range.fromSec, toSec: range.toSec } : {}) },
    };
    if (hasVisual) out.storyboard = { cells: visual.cells, grid: visual.grid, width: visual.width, height: visual.height, missingCells: visual.missingCells };
    return out;
  }
  async function pullStream({ streamUrl, inputHeaders, durationSec, head, pullOpts }) {
    const range = readRange(pullOpts);
    const maxMinutes = Number.isInteger(pullOpts?.maxMinutes) && pullOpts.maxMinutes > 0 ? Math.min(pullOpts.maxMinutes, 10) : 10;
    const transcriptOnly = pullOpts?.transcriptOnly === true && range === null;
    if (pullOpts?.transcriptOnly === true && range !== null) return { ok: false, why: 'bad-args', message: '只转写不能指定时间段' };
    const framesOpt = Number.isInteger(pullOpts?.frames) && pullOpts.frames >= 1 ? Math.min(pullOpts.frames, 12) : null;
    const ffmpegPath = getFfmpegPath();
    if (typeof ffmpegPath !== 'string' || ffmpegPath === '') return { ok: false, why: 'no-ffmpeg', message: '看视频用不了（缺 ffmpeg）' };
    const asrReady = hasAsr();
    if (transcriptOnly && !asrReady) return { ok: false, why: 'no-asr', message: '这条听不了音轨' };
    const imageCheck = transcriptOnly ? { ok: false, why: 'transcript-only' } : await imageChannelStatus(pullOpts?.exec);
    if (!transcriptOnly && !asrReady && imageCheck.ok !== true) return { ok: false, why: imageCheck.why || 'no-image-channel', message: failMessage(imageCheck.why) };
    let durSec = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null;
    const visionP = (async () => {
      if (transcriptOnly || imageCheck.ok !== true) return { ok: false, why: transcriptOnly ? 'transcript-only' : imageCheck.why };
      if (durSec === null) {
        const pr = await probeDuration(streamUrl, { ffmpegPath, inputHeaders });
        if (!pr || pr.ok !== true) return { ok: false, why: (pr && pr.why) || 'no-duration' };
        durSec = pr.durationSec;
      }
      const framesWanted = framesOpt !== null ? framesOpt : (range !== null ? 8 : coarseFrameCount(durSec));
      const vr = await runVision({ input: streamUrl, durationSec: durSec, inputHeaders, maxFrames: framesWanted, ffmpegPath, startSec: range?.fromSec, endSec: range?.toSec });
      if (vr.ok) vr.durationSec = durSec;
      return vr;
    })();
    const audioP = (async () => {
      if (range !== null) return { ok: false, why: 'range-visual-only' };
      if (!asrReady) return { ok: false, why: 'no-asr' };
      const dec = await decode(streamUrl, { ffmpegPath, inputHeaders, maxSeconds: maxMinutes * 60, timeoutMs: DECODE_TIMEOUT_MS });
      if (!dec || dec.ok !== true || !dec.wav) return { ok: false, why: (dec && dec.why) || 'decode-failed' };
      const tr = await transcribe(dec.wav, { language: 'zh', timeoutMs: TRANSCRIBE_TIMEOUT_MS });
      if (!tr || tr.ok !== true || typeof tr.text !== 'string' || tr.text.trim() === '') return { ok: false, why: (tr && tr.why) || 'transcribe-failed' };
      return { ok: true, text: tr.text.trim() };
    })();
    const [vr, ar] = await Promise.all([visionP, audioP]);
    const hasVisual = !!(vr && vr.ok === true);
    const hasTranscript = !!(ar && ar.ok === true);
    if (!hasVisual && !hasTranscript) {
      const why = transcriptOnly ? ((ar && ar.why) || 'no-transcript')
        : ((imageCheck.ok !== true && imageCheck.why) || (vr && vr.why) || (ar && ar.why) || 'no-transcript');
      return { ok: false, why, message: failMessage(why) };
    }
    const parts = [head];
    if (range !== null) parts.push(`（这次只细看 ${rangeLabel(range)} 这一段，不重复转写声音；时间码是整条视频里的时间）`);
    if (hasVisual) parts.push(buildVisionLine(vr));
    else if (!transcriptOnly) parts.push(`（画面没抽到：${visualFailText((imageCheck.ok !== true && imageCheck.why) || (vr && vr.why) || 'extract-failed')}）`);
    if (hasTranscript) parts.push(`（只转写了音轨里的语音${hasVisual ? '' : '，不是画面'}）`, ar.text);
    else if (hasVisual && range === null) parts.push('（音轨这次没转写出来，只看画面）');
    const partial = range !== null ? !hasVisual : (transcriptOnly ? false : !(hasVisual && hasTranscript));
    const out = {
      ok: true, text: parts.join('\n'), partial, transcriptSource: hasTranscript ? 'asr' : null, hasVisual,
      images: hasVisual ? [vr.ref] : [], durationSec: durSec,
      coverage: { minutes: maxMinutes, cells: hasVisual ? vr.cells.length : 0, ...(range !== null ? { fromSec: range.fromSec, toSec: range.toSec } : {}) },
    };
    if (hasVisual) out.storyboard = { cells: vr.cells, grid: vr.grid, width: vr.width, height: vr.height, missingCells: vr.missingCells };
    return out;
  }
  async function pullDirect(url, pullOpts) {
    let u;
    try { u = new URL(String(url)); } catch { return { ok: false, why: 'unsupported', message: '这个地址还看不了' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, why: 'unsupported', message: '这个地址还看不了' };
    const head = `【视频】${u.hostname}${u.pathname}`.slice(0, 180);
    return await pullStream({ streamUrl: String(url), inputHeaders: `User-Agent: ${BILI_UA}\r\n`, durationSec: null, head, pullOpts });
  }
  async function pullTranslated(url, pullOpts, tr) {
    const streamUrl = typeof tr.streamUrl === 'string' ? tr.streamUrl.trim() : '';
    if (!/^https?:\/\//i.test(streamUrl)) return { ok: false, why: 'no-stream', message: '没拿到视频流' };
    const label = typeof tr.label === 'string' && tr.label.trim() !== '' ? tr.label.trim().slice(0, 20) : '视频';
    const title = String(tr.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const author = String(tr.author ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const id = String(tr.id ?? '').replace(/\s+/g, '').slice(0, 40);
    let head = `【${label}】${title || author || '（没有标题）'}`;
    if (title !== '' && author !== '') head += ` — ${author}`;
    if (id !== '') head += `（${id}）`;
    head = head.slice(0, 180);
    const inputHeaders = typeof tr.inputHeaders === 'string' && tr.inputHeaders !== '' ? tr.inputHeaders : `User-Agent: ${BILI_UA}\r\n`;
    return await pullStream({ streamUrl, inputHeaders, durationSec: tr.durationSec, head, pullOpts });
  }
  return async function pull(url, pullOpts = {}) {
    try {
      // 本地视频文件（绝对路径 / file:// 已由工具层转成路径）：直接交给 ffmpeg 抽帧与解码，不走联网拉流。
      if (typeof url === 'string' && url !== '' && !/^https?:\/\//i.test(url)) {
        let p = url;
        if (/^file:\/\//i.test(p)) { try { p = fileURLToPath(p); } catch { p = null; } }
        if (typeof p === 'string' && p !== '') {
          let isFile = false;
          try { isFile = fs.statSync(p).isFile(); } catch { isFile = false; }
          if (isFile) {
            const head = `【本地视频】${path.basename(p)}`.slice(0, 180);
            return await pullStream({ streamUrl: p, inputHeaders: '', durationSec: null, head, pullOpts });
          }
        }
      }
      if (bvOfUrl(url) !== null) return await pullBilibili(url, pullOpts);
      let u = null; try { u = new URL(String(url)); } catch { u = null; }
      if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return { ok: false, why: 'unsupported', message: '这个地址还看不了' };
      const ff = getFfmpegPath();
      if (typeof ff !== 'string' || ff === '') return { ok: false, why: 'no-ffmpeg', message: '看视频用不了（缺 ffmpeg）' };
      if (resolveVideo !== null) {
        let tr = null; try { tr = await resolveVideo(url); } catch { tr = null; }
        if (tr && tr.ok === true) return await pullTranslated(url, pullOpts, tr);
        if (tr && tr.ok !== true && typeof tr.why === 'string' && tr.why !== '' && tr.why !== 'unsupported') {
          return { ok: false, why: tr.why, message: typeof tr.message === 'string' && tr.message !== '' ? tr.message : '没拉到' };
        }
      }
      return await pullDirect(url, pullOpts);
    } catch { return { ok: false, why: 'bad-response', message: '没拉到' }; }
  };
}
