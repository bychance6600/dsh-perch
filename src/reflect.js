/**
 * 第 1 层 · 反思与重演（图纸第 14 条 / A4）：有料才想（改口 / 冲突 / 承诺 / 大事），反思是她自己的账本事件
 * （来源=她，动作=想，不重算）；重演只是她提到旧事时记一笔，不催；补记只靠 ts < recorded_at 区分，
 * 不另设字段 / 机制。纯函数不读时间、不碰 fs、不改入参；写盘只走 ledger.append（只追加）。
 */
import { randomUUID } from 'node:crypto';
import { fail, isPerchError } from './errors.js';
import { openLedger } from './ledger.js';
import { readEvents } from './ledgerread.js';
import { currentEpochEvents } from './epochview.js';
import { computeWriteTaint } from './taintwrite.js';
import { isDiary } from './capture.js';

const SIGNAL_TAGS = ['conflict', 'promise', 'milestone'];
const SIGNAL_NAMES = ['revise', 'conflict', 'promise', 'milestone'];
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFileArg = (value) => typeof value === 'string' && value !== '';
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
function checkId(fn, id) {
  if (id !== undefined && (typeof id !== 'string' || id.trim() === '')) fail('E_BAD_ARGUMENT', `${fn}：id 给了就必须是非空字符串`, { context: { field: 'id' } });
  return id === undefined ? `ev-${randomUUID()}` : id;
}
/** 入参读取失败（getter 抛等）统一收成 E_BAD_ARGUMENT；PerchError 原样透传。 */
export function guardedArg(fn, run) {
  try { return run(); } catch (error) { if (isPerchError(error)) throw error; return fail('E_BAD_ARGUMENT', `${fn}：入参读取失败`, { cause: error }); }
}
const hasTag = (event, tag) => Array.isArray(event.tags) && event.tags.includes(tag);

function nowIso(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'now() 没给出时间，账本时间补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'now() 给出的不是能用的时间');
  return time.toISOString();
}

/** 有料才想的四个信号（只算 seq > sinceSeq）；纯函数、确定性、不改入参、不读时间。 */
export function reflectSignals(events, { sinceSeq = 0 } = {}) {
  if (!Array.isArray(events)) fail('E_BAD_ARGUMENT', 'reflectSignals：events 必须是事件数组');
  const counts = { revise: 0, conflict: 0, promise: 0, milestone: 0, total: 0 };
  for (const event of events) {
    if (!isPlainObject(event) || !Number.isInteger(event.seq) || event.seq <= sinceSeq) continue;
    if (event.type === 'revise') counts.revise += 1;
    for (const tag of SIGNAL_TAGS) if (hasTag(event, tag)) counts[tag] += 1;
  }
  counts.total = counts.revise + counts.conflict + counts.promise + counts.milestone;
  return counts;
}

/** 四项信号任一 > 0 才想反思；全 0 不想（不硬凑、不带时钟）。 */
export function wantsReflection(signals) {
  if (!isPlainObject(signals)) fail('E_BAD_ARGUMENT', 'wantsReflection：signals 必须是 reflectSignals 返回的对象');
  return SIGNAL_NAMES.some((name) => Number.isFinite(signals[name]) && signals[name] > 0);
}

/** 账本里最后一条反思（think / think / 来源=她，且不含 'replay' 标签）的 seq，没有则 0；给调用方算 sinceSeq。 */
export function reflectionMarker(events) {
  if (!Array.isArray(events)) fail('E_BAD_ARGUMENT', 'reflectionMarker：events 必须是事件数组');
  let marker = 0;
  for (const event of events) {
    if (!isPlainObject(event)) continue;
    let diary = false; try { diary = isDiary(event); } catch { diary = false; }
    if (diary) continue; // 日记不是反思：不推高 sinceSeq
    if (event.type !== 'think' || event.action !== 'think' || event.source?.kind !== 'her') continue;
    if (Array.isArray(event.tags) && event.tags.includes('replay')) continue;
    if (Number.isInteger(event.seq) && event.seq > marker) marker = event.seq;
  }
  return marker;
}

/** 校验公共入参并追加一条她自己的 think 事件；不合法在任何写盘之前就抛 E_BAD_ARGUMENT。 */
function appendThink({ fn, file, body, refs, tags, audience, now, id, recallTaintRefs = [] }) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', `${fn}：file 必须是账本文件的路径`, { context: { field: 'file' } });
  if (typeof body !== 'string' || body.trim() === '') fail('E_BAD_ARGUMENT', `${fn}：body 必须是非空字符串`, { context: { field: 'body' } });
  if (!isStringArray(refs)) fail('E_BAD_ARGUMENT', `${fn}：refs 必须是字符串数组`, { context: { field: 'refs' } });
  if (!isStringArray(tags)) fail('E_BAD_ARGUMENT', `${fn}：tags 必须是字符串数组`, { context: { field: 'tags' } });
  const finalId = checkId(fn, id);
  const time = nowIso(now);
  const computed = computeWriteTaint({ events: currentEpochEvents(readEvents(file)), kind: fn, refs: [...refs], recallTaintRefs });
  return openLedger({ file }).append({
    id: finalId, turn_id: 'reflection', type: 'think', action: 'think',
    ts: time, recorded_at: time, body, refs: [...refs], tags: [...tags],
    source: { kind: 'her', person_id: null }, audience, taint: computed.taint, taint_refs: computed.taint_refs,
  });
}

/** 追加一条反思事件（type/action 都是 think，来源=她）；tags 默认空；返回追加后的完整事件。 */
export function recordReflection(args = {}) {
  return guardedArg('recordReflection', () => {
  const { file, body, refs = [], tags = [], audience = { kind: 'owner', id: null }, now = () => new Date(), id, recallTaintRefs = [] } = args ?? {};
  return appendThink({ fn: 'recordReflection', file, body, refs, tags, audience, now, id, recallTaintRefs });
  });
}

/** 重演：她提到旧事时记一笔（同反思形状，tags 强制含 'replay'，refs 必须非空字符串数组）。 */
export function recordReplay(args = {}) {
  return guardedArg('recordReplay', () => {
  const { file, body, refs, tags = [], audience = { kind: 'owner', id: null }, now = () => new Date(), id, recallTaintRefs = [] } = args ?? {};
  if (!isStringArray(refs) || refs.length === 0) {
    fail('E_BAD_ARGUMENT', 'recordReplay：refs 必须是非空字符串数组（指向旧事）', { context: { field: 'refs' } });
  }
  if (!isStringArray(tags)) fail('E_BAD_ARGUMENT', 'recordReplay：tags 必须是字符串数组', { context: { field: 'tags' } });
  const signal = SIGNAL_TAGS.find((tag) => tags.includes(tag));
  if (signal !== undefined) {
    fail('E_BAD_ARGUMENT', `recordReplay：tags 不能含 '${signal}'（重演不是有料信号）`, { context: { field: 'tags', tag: signal } });
  }
  const replayTags = tags.includes('replay') ? [...tags] : [...tags, 'replay'];
  return appendThink({ fn: 'recordReplay', file, body, refs, tags: replayTags, audience, now, id, recallTaintRefs });
  });
}

/** 补记的唯一判据：ts 早于 recorded_at；相等 / 晚于 / 坏时间（或字段缺失）都 false，不抛。 */
export function isBackdated(event) {
  if (!isPlainObject(event) || typeof event.ts !== 'string' || typeof event.recorded_at !== 'string') return false;
  const ts = Date.parse(event.ts);
  const recordedAt = Date.parse(event.recorded_at);
  if (Number.isNaN(ts) || Number.isNaN(recordedAt)) return false;
  return ts < recordedAt;
}
