/**
 * 第 3 层 · 工具面读取（core-180）：perch_read / perch_watch / perch_hear：参数闸、能力闸（默认关）、
 * pullguard 前置、workspace 边界与 see 入账；拉取/解码/ASR/读盘走 deps 注入；永不抛，失败 { ok:false, why, message }。
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isPerchError } from './errors.js';
import { checkPullUrl, pullVerdict } from './pullguard.js';
import { textReading, TEXT_LIMIT_CHARS } from './textperceive.js';
import { isInsideWorkspace } from './home.js';
import { observe } from './capture.js';
import { VOICEPRINT_STATES } from './audioperceive.js';
import { FRAME_BUDGET } from './videoperceive.js';
const F = Object.freeze;
export const READ_TOOL_WHY = F(['bad-args', 'denied', 'capability-off', 'bad-url', 'pull-failed', 'unreadable', 'too-large', 'internal',
  'not-configured', 'no-ffmpeg', 'no-asr', 'no-image-channel', 'no-image-model', 'no-service', 'prepare-failed', 'empty-audio',
  'transcribe-failed', 'download-failed', 'hear-failed', 'decode-failed', 'save-failed', 'extract-failed', 'network', 'timeout',
  'http', 'bad-response', 'no-stream', 'unsupported', 'transcript-only', 'no-wbi', 'risk', 'api-error', 'no-duration', 'empty-text']);
export const READ_LIMIT_DEFAULT = 500;
export const READ_LIMIT_MAX = TEXT_LIMIT_CHARS;
export const WATCH_FRAMES_MAX = FRAME_BUDGET.storyboardCells;
export const WATCH_MINUTES_DEFAULT = 10;
export const WATCH_MINUTES_MAX = 30;
export const WATCH_ASR_CUT_MIN = 10;
export const WATCH_SEGMENT_FRAMES_DEFAULT = 8;
export const HEAR_MINUTES_MAX = 10;
export const HEAR_BYTES_MAX = 25 * 1024 * 1024;
export const HEAR_VOICEPRINT_STATES = VOICEPRINT_STATES;
const SOURCE_TYPES = ['url', 'path', 'text'];
const WORLD = F({ kind: 'world', person_id: null });
const OWNER = F({ kind: 'owner', person_id: null });
const OWNER_AUD = F({ kind: 'owner', id: null });
const DEP_KEYS = ['file', 'toolUseId', 'capabilities', 'workspaceRoot', 'authorized', 'budgetOk', 'redirects', 'pull', 'readFile', 'readBytes', 'hear', 'resolvePath', 'now', 'recallTaintRefs', 'worldEnabled', 'audience'];

const err = (why, message) => ({ ok: false, why, message });
const bad = (message = '参数不对，改对了再试') => err('bad-args', message);
const internal = () => err('internal', '刚才没处理好，等下再试');
const denied = (message = '现在不能这么做') => err('denied', message);
const capOff = () => err('capability-off', '这个能力现在关着');
const isStr = (v) => typeof v === 'string' && v !== '';
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
/** 时间参数：秒数（数字或数字字符串）或 mm:ss / hh:mm:ss；坏值 → null。 */
const timeSecOf = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s === '') return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) { const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : null; }
  const parts = s.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((x) => (/^\d+(?:\.\d+)?$/.test(x) ? Number(x) : NaN));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (nums.slice(1).some((n) => n >= 60)) return null;
  return parts.length === 2 ? nums[0] * 60 + nums[1] : nums[0] * 3600 + nums[1] * 60 + nums[2];
};
const errOf = (e) => { try { return isPerchError(e) && e.code === 'E_BAD_ARGUMENT' ? bad(e.message) : internal(); } catch { return internal(); } };
const cleanAudience = (a) => {
  try {
    if (!a || typeof a !== 'object') return null;
    if (a.kind === 'owner') return { kind: 'owner', id: null };
    if (a.kind === 'public') return { kind: 'public', id: null };
    if ((a.kind === 'group' || a.kind === 'person') && typeof a.id === 'string' && a.id.trim() !== '') return { kind: a.kind, id: a.id.trim() };
  } catch { /* 坏受众回落 owner */ }
  return null;
};
/** G16：把 pull/hear 的真实失败原因与消息透传给工具层（白名单内）；无法识别时用调用方 fallback。 */
function errFromResult(res, fallbackWhy, fallbackMessage) {
  try {
    const why = res && typeof res === 'object' && typeof res.why === 'string' && READ_TOOL_WHY.includes(res.why) ? res.why : fallbackWhy;
    const message = res && typeof res === 'object' && typeof res.message === 'string' && res.message.trim() !== '' ? res.message : fallbackMessage;
    return err(why, message);
  } catch { return err(fallbackWhy, fallbackMessage); }
}
const capOn = (d, name) => d.capabilities !== null && typeof d.capabilities === 'object' && d.capabilities[name] === true;
function readArgs(args, keys) {
  if (args === null || typeof args !== 'object') return null;
  try { const out = {}; for (const k of keys) out[k] = args[k]; return out; } catch { return null; }
}
function readDeps(deps) {
  if (deps === null || typeof deps !== 'object') return null;
  let d;
  try { d = {}; for (const k of DEP_KEYS) d[k] = deps[k]; } catch { return null; }
  return isStr(d.file) && isStr(d.toolUseId) ? d : null;
}
function absOf(d, p) { return typeof d.resolvePath === 'function' ? d.resolvePath(p) : path.resolve(d.workspaceRoot, p); }
function inferType(a, d) {
  if (isStr(a.url)) return 'url';
  if (isStr(a.path)) {
    let inside;
    try { inside = typeof d.workspaceRoot === 'string' && isInsideWorkspace(d.workspaceRoot, absOf(d, a.path)); } catch { return null; }
    if (inside) return 'path';
    if (isStr(a.text)) return null; // 越界又有 text：含糊不猜
    return 'path'; // 只有 path：按 path 走 → denied
  }
  if (typeof a.text === 'string' && a.text !== '') return 'text';
  return null;
}
/** textReading（截断 500）后按 limit 再切（UTF-16 length）；truncated = 原文比最终文本长或 textReading 已截。 */
const READING_SHELL = { source_trust: 'untrusted', visibility: 'public', perceivedAt: '1970-01-01T00:00:00Z', channel: 'tool' };
function cutText(raw, limit) {
  const r = textReading({ ...READING_SHELL, body: raw });
  if (!r.ok) return { err: err('unreadable', `这段文字读不出来（${r.reason}）`) };
  const text = r.text.length > limit ? r.text.slice(0, limit) : r.text;
  return { text, truncated: r.truncated === true || (typeof raw === 'string' && raw.length > text.length) };
}
function plainText(res) {
  const raw = res.text;
  if (typeof raw !== 'string' || raw.trim() === '') return { err: err('unreadable', '没拿到可用的文字') };
  return { text: raw, truncated: res.truncated === true };
}
/** 写 see：from/taint 由调用方定；observe 抛（含坏账本、now 非法）一律 internal。 */
function writeSee(d, body, from, tainted) {
  try {
    const ev = observe({
      file: d.file, from, body, refs: [], audience: cleanAudience(d.audience) || OWNER_AUD,
      taint: tainted ? 'untrusted' : null, taint_refs: tainted ? [`${d.toolUseId}:source`] : [],
      now: d.now === undefined ? () => new Date() : d.now, recallTaintRefs: d.recallTaintRefs ?? [],
    });
    return isStr(ev?.id) ? { id: ev.id } : { err: internal() };
  } catch { return { err: internal() }; }
}
/** perch_read：url / path / text 三选一（source_type 缺省按优先级推断），limit 1..500，写 see。 */
export async function perchRead(args, deps) {
  try {
    const a = readArgs(args, ['source_type', 'url', 'path', 'text', 'limit']);
    if (!a) return bad();
    const d = readDeps(deps);
    if (!d) return internal();
    const limit = a.limit === undefined ? READ_LIMIT_DEFAULT : a.limit;
    if (!intIn(limit, 1, READ_LIMIT_MAX)) return bad('limit 必须是 1–500 的整数');
    let type = a.source_type;
    if (type !== undefined) {
      if (!SOURCE_TYPES.includes(type)) return bad('source_type 只能是 url | path | text');
    } else {
      type = inferType(a, d);
      if (type === null) return bad('看不出要读什么：给 source_type 或 url / path / text');
    }
    let body;
    if (type === 'url') {
      if (!capOn(d, 'web')) return capOff();
      if (!isStr(a.url)) return bad('读网页要给 url');
      const v = pullVerdict({ url: a.url, redirects: d.redirects ?? [], operation: 'text', budgetOk: true, authorized: d.authorized !== false });
      if (!v.ok) return err('bad-url', '这个地址读不了');
      let res;
      try { res = await d.pull(a.url, { operation: 'text' }); } catch { return err('pull-failed', '没拉下来'); }
      if (!res || typeof res !== 'object') return err('pull-failed', '没拉下来');
      if (res.ok === false) return errFromResult(res, 'pull-failed', '没拉下来');
      body = res.text ?? res.body;
    } else if (type === 'path') {
      if (!capOn(d, 'files')) return capOff();
      if (!isStr(a.path)) return bad('读文件要给 path');
      const abs = absOf(d, a.path);
      if (typeof abs !== 'string' || !isInsideWorkspace(d.workspaceRoot, abs)) return denied('这个文件不在 workspace 里，读不了');
      try { body = await d.readFile(abs); } catch { return err('unreadable', '这个文件读不出来'); }
      if (body && typeof body === 'object' && body.ok === false) {
        const why = body.why === 'too-large' ? 'too-large' : (body.why === 'denied' || body.why === 'not-configured') ? body.why : 'unreadable';
        return err(why, typeof body.message === 'string' && body.message !== '' ? body.message : (why === 'too-large' ? '文件太大了，读不了' : '这个文件读不出来'));
      }
      if (typeof body !== 'string') return err('unreadable', '这个文件读不出来');
    } else {
      if (typeof a.text !== 'string' || a.text.trim() === '') return bad('text 必须是非空字符串');
      body = a.text;
    }
    const c = cutText(body, limit);
    if (c.err) return c.err;
    const w = writeSee(d, c.text, type === 'text' ? OWNER : WORLD, type === 'url');
    if (w.err) return w.err;
    return { ok: true, seenId: w.id, text: c.text, truncated: c.truncated, source_type: type };
  } catch (e) { return errOf(e); }
}

/** perch_watch：url 或 path 给一个（本地视频/本机文件 file:// 也认）；frames 1..12（故事板最多格数）、max_minutes 1..30；ASR 字幕截 10 分钟；透传图片附件引用；写 see（url untrusted / path 干净）。 */
export async function perchWatch(args, deps) {
  try {
    const a = readArgs(args, ['url', 'path', 'from', 'to', 'frames', 'max_minutes', 'transcript_only']);
    if (!a) return bad();
    const d = readDeps(deps);
    if (!d) return internal();
    const hasUrl = a.url !== undefined && a.url !== null;
    const hasPath = a.path !== undefined && a.path !== null;
    if (hasUrl === hasPath) return bad('watch 要给 url 或 path（二选一）');
    let localPath = null;
    let urlToPull = null;
    if (hasUrl) {
      if (!isStr(a.url)) return bad('url 必须是非空字符串');
      // file:// 地址按本地视频处理（她试过 file:// 被当坏 URL 拒掉）。
      let fileUrlPath = null;
      if (/^file:\/\//i.test(a.url)) { try { fileUrlPath = fileURLToPath(a.url); } catch { return err('bad-url', '这个地址看不了'); } }
      if (fileUrlPath !== null) localPath = fileUrlPath;
      else if (/^[a-zA-Z]:[\\/]/.test(a.url) || /^\\\\/.test(a.url) || /^\/(?!\/)/.test(a.url)) localPath = a.url; // 直接把本机绝对路径塞进 url 也认（Windows 盘符/UNC、POSIX /...）
      else urlToPull = a.url;
    } else {
      if (!isStr(a.path)) return bad('path 必须是非空字符串');
      localPath = absOf(d, a.path);
    }
    const hasFrom = a.from !== undefined && a.from !== null;
    const hasTo = a.to !== undefined && a.to !== null;
    if (hasFrom !== hasTo) return bad('from 和 to 要一起给');
    let range = null;
    if (hasFrom) {
      const fromSec = timeSecOf(a.from), toSec = timeSecOf(a.to);
      if (fromSec === null || toSec === null) return bad('from / to 要填秒数或 mm:ss');
      if (!(toSec > fromSec)) return bad('to 要晚于 from');
      range = { fromSec, toSec };
    }
    let frames;
    if (a.frames !== undefined) {
      if (!intIn(a.frames, 1, WATCH_FRAMES_MAX)) return bad('frames 必须是 1–12 的整数');
      frames = a.frames;
    } else if (range !== null) {
      frames = WATCH_SEGMENT_FRAMES_DEFAULT;
    }
    const minutes = a.max_minutes === undefined ? WATCH_MINUTES_DEFAULT : a.max_minutes;
    if (!intIn(minutes, 1, WATCH_MINUTES_MAX)) return bad('max_minutes 必须是 1–30 的整数');
    const transcriptOnly = a.transcript_only === undefined ? false : a.transcript_only;
    if (typeof transcriptOnly !== 'boolean') return bad('transcript_only 必须是布尔值');
    if (transcriptOnly && range !== null) return bad('transcript_only 不能和 from / to 一起用');
    let target;
    if (localPath !== null) {
      // 本地视频不算联网：受 files 能力管，不看“上网”总闸；桌面等绝对路径也允许读（和宿主 read_image/glob 同口径）。
      if (!capOn(d, 'files')) return capOff();
      if (!isStr(localPath)) return bad('path 必须是非空字符串');
      let st;
      try { st = fs.statSync(localPath); } catch { return err('unreadable', '这个视频文件读不出来'); }
      if (!st || typeof st.isFile !== 'function' || !st.isFile()) return err('unreadable', '这个视频文件读不出来');
      target = localPath;
    } else {
      // 世界总闸关闭（world settings）：看网上视频一律拒绝，不拉流、不抽帧、不写 see。
      if (d.worldEnabled === false) return denied('现在不上网');
      if (!capOn(d, 'web')) return capOff();
      if (!checkPullUrl(urlToPull).ok) return err('bad-url', '这个地址看不了');
      const v = pullVerdict({ url: urlToPull, redirects: d.redirects ?? [], operation: 'video', budgetOk: d.budgetOk === true, authorized: d.authorized !== false });
      if (!v.ok) return v.reason === 'not-authorized' || v.reason === 'no-budget' ? denied('现在不能看这个视频') : err('bad-url', '这个地址看不了');
      target = urlToPull;
    }
    let res;
    const pullOpts = { operation: 'video', maxMinutes: Math.min(minutes, WATCH_ASR_CUT_MIN), transcriptOnly };
    if (frames !== undefined) pullOpts.frames = frames;
    if (range !== null) { pullOpts.fromSec = range.fromSec; pullOpts.toSec = range.toSec; }
    try { res = await d.pull(target, pullOpts); } catch { return err('pull-failed', '没拉到'); }
    if (!res || typeof res !== 'object') return err('pull-failed', '没拉到');
    if (res.ok === false) return errFromResult(res, 'pull-failed', '没拉到');
    const c = plainText(res);
    if (c.err) return c.err;
    const w = writeSee(d, c.text, WORLD, localPath === null);
    if (w.err) return w.err;
    const images = Array.isArray(res.images) ? res.images.filter((x) => x && typeof x === 'object') : [];
    const out = { ok: true, seenId: w.id, text: c.text, truncated: c.truncated, partial: res.partial === true };
    if (images.length > 0) out.images = images;
    if (res.hasVisual === true) out.hasVisual = true;
    if (typeof res.transcriptSource === 'string' && res.transcriptSource !== '') out.transcriptSource = res.transcriptSource;
    if (res.storyboard && typeof res.storyboard === 'object') out.storyboard = res.storyboard;
    if (res.coverage && typeof res.coverage === 'object') out.coverage = res.coverage;
    return out;
  } catch (e) { return errOf(e); }
}

/** perch_hear：path 与 url 恰好一个；max_minutes 1..10；path ≤25MB 且限 workspace；写 see（url untrusted / path 干净）。 */
export async function perchHear(args, deps) {
  try {
    const a = readArgs(args, ['path', 'url', 'max_minutes']);
    if (!a) return bad();
    const d = readDeps(deps);
    if (!d) return internal();
    const hasUrl = a.url !== undefined && a.url !== null;
    const hasPath = a.path !== undefined && a.path !== null;
    if (hasUrl === hasPath) return bad('path 和 url 必须恰好给一个');
    // 世界总闸关闭（world settings）：只拦联网拉取（url）；本地 workspace 文件不受「上网」总闸影响。
    if (hasUrl && d.worldEnabled === false) return denied('现在不上网');
    const minutes = a.max_minutes === undefined ? HEAR_MINUTES_MAX : a.max_minutes;
    if (!intIn(minutes, 1, HEAR_MINUTES_MAX)) return bad('max_minutes 必须是 1–10 的整数');
    const capMinutes = Math.min(minutes, HEAR_MINUTES_MAX);
    let input;
    if (hasUrl) {
      if (!isStr(a.url)) return bad('url 必须是非空字符串');
      if (!capOn(d, 'web')) return capOff();
      if (!checkPullUrl(a.url).ok) return err('bad-url', '这个地址听不了');
      const v = pullVerdict({ url: a.url, redirects: d.redirects ?? [], operation: 'audio', budgetOk: d.budgetOk === true, authorized: d.authorized !== false });
      if (!v.ok) return v.reason === 'not-authorized' || v.reason === 'no-budget' ? denied('现在不能听这个声音') : err('bad-url', '这个地址听不了');
      input = { kind: 'url', url: a.url, maxMinutes: capMinutes };
    } else {
      if (!isStr(a.path)) return bad('path 必须是非空字符串');
      if (!capOn(d, 'files')) return capOff();
      const abs = absOf(d, a.path);
      if (typeof abs !== 'string' || !isInsideWorkspace(d.workspaceRoot, abs)) return denied('这个文件不在 workspace 里，听不了');
      let bytes;
      try { bytes = await d.readBytes(abs); } catch { return err('unreadable', '这个文件读不出来'); }
      if (bytes && typeof bytes === 'object' && !(bytes instanceof Uint8Array) && bytes.ok === false) {
        const why = bytes.why === 'too-large' ? 'too-large' : (bytes.why === 'denied' || bytes.why === 'not-configured') ? bytes.why : 'unreadable';
        return err(why, typeof bytes.message === 'string' && bytes.message !== '' ? bytes.message : (why === 'too-large' ? '文件太大了，听不了' : '这个文件读不出来'));
      }
      const n = bytes === null || bytes === undefined ? undefined : (typeof bytes.byteLength === 'number' ? bytes.byteLength : bytes.length);
      if (typeof n !== 'number' || !Number.isFinite(n)) return err('unreadable', '这个文件读不出来');
      if (n > HEAR_BYTES_MAX) return err('too-large', '文件太大了，听不了');
      input = { kind: 'path', path: abs, maxMinutes: capMinutes };
    }
    let res;
    try { res = await d.hear(input); } catch { return err('pull-failed', '没听成'); }
    if (!res || typeof res !== 'object') return err('pull-failed', '没听成');
    if (res.ok === false) return errFromResult(res, 'pull-failed', '没听成');
    if (typeof res.sizeBytes === 'number' && res.sizeBytes > HEAR_BYTES_MAX) return err('too-large', '文件太大了，听不了');
    if (typeof res.durationSec === 'number' && res.durationSec > minutes * 60) return err('too-large', '太长了，听不了');
    const vp = res.voiceprint_state ?? null;
    if (vp !== null && !HEAR_VOICEPRINT_STATES.includes(vp)) return internal();
    const c = plainText(res);
    if (c.err) return c.err;
    const w = writeSee(d, c.text, WORLD, hasUrl);
    if (w.err) return w.err;
    return { ok: true, seenId: w.id, text: c.text, truncated: c.truncated, voiceprint_state: vp, partial: res.partial === true };
  } catch (e) { return errOf(e); }
}
