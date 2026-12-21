/**
 * 第 1 层 · 派生骨架：派生只做确定性计算——把事件流折叠成「现在有效的 derived 清单」。
 * 不读时间、不碰 fs、不调模型；derived 也是事件（body = JSON { kind, payload, extractor_version }），
 * 失效用 derived-invalidated 追加事件、投影时排除；算法版本一变，旧 derived 自动进 stale。
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { canonicalize } from './event.js';
import { fail } from './errors.js';
import { openLedger } from './ledger.js';

/** 派生算法版本：折叠算法一改必须升它（旧 derived 会自动算过期）。 */
export const DERIVE_VERSION = 1;
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFileArg = (value) => typeof value === 'string' && value !== '';
const isSeq = (value) => Number.isInteger(value) && value >= 1;
function nowIso(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'now() 没给出时间，账本时间补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'now() 给出的不是能用的时间');
  return time.toISOString();
}

/** 只收严格 JSON 值（对象/数组里的 undefined 也不许悄悄丢键）；回 why 或 null。 */
function jsonProblem(value, path, seen = new WeakSet()) {
  const type = typeof value;
  if (value === null || type === 'string' || type === 'boolean') return null;
  if (type === 'number') return Number.isFinite(value) ? null : `${path} 不是 JSON 值（NaN / Infinity）`;
  if (type !== 'object') return `${path} 不是 JSON 值（${type}）`;
  if (seen.has(value)) return `${path} 是循环引用`;
  seen.add(value);
  let why = null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && why === null; i += 1) why = jsonProblem(value[i], `${path}[${i}]`, seen);
  } else if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    why = `${path} 不是普通 JSON 对象`;
  } else {
    for (const key of Object.keys(value)) {
      why = jsonProblem(value[key], `${path}.${key}`, seen);
      if (why !== null) break;
    }
  }
  seen.delete(value);
  return why;
}
/** 逐行读账本事件（文件不存在 = 空）；坏行抛 E_LEDGER_PARSE。 */
function readEvents(file) {
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (cause) {
    if (cause?.code === 'ENOENT') return [];
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  if (raw === '') return [];
  if (!raw.endsWith('\n')) fail('E_LEDGER_PARSE', `账本读不出来（${file}）：末行没有以换行结尾（写到一半？）`, { context: { file } });
  return raw.slice(0, -1).split('\n').map((text) => {
    let event;
    try { event = JSON.parse(text); } catch (cause) { fail('E_LEDGER_PARSE', `账本读不出来（${file}）：JSON 解析失败：${cause.message}`, { context: { file } }); }
    if (!isPlainObject(event) || !isSeq(event.seq)) fail('E_LEDGER_PARSE', `账本读不出来（${file}）：有一行不是带 seq 的事件`, { context: { file } });
    return event;
  });
}
/**
 * 按 seq 顺序折叠 correction → { events: Map<seq, event>, problems: [{seq, why}] }。
 * 纯函数、深拷贝出新对象（不改入参）；correction 本身不进结果；后写覆盖；墓碑目标保持 body===''，
 * 对它的 correction 记 problem 跳过；坏 correction 记 problem 跳过，不炸。
 */
export function applyCorrections(events) {
  if (!Array.isArray(events)) fail('E_BAD_ARGUMENT', 'applyCorrections：events 必须是事件数组');
  const problems = [];
  const ordered = [];
  for (const event of events) {
    if (!isPlainObject(event) || !isSeq(event.seq)) {
      problems.push({ seq: Number.isInteger(event?.seq) ? event.seq : null, why: '不是带 seq 的事件，已跳过' });
      continue;
    }
    ordered.push(event);
  }
  ordered.sort((a, b) => a.seq - b.seq);
  const map = new Map();
  for (const event of ordered) {
    if (event.type !== 'correction' && !map.has(event.seq)) map.set(event.seq, structuredClone(event));
  }
  for (const event of ordered) {
    if (event.type !== 'correction') continue;
    const bad = (why) => problems.push({ seq: event.seq, why });
    let parsed;
    try {
      if (typeof event.body !== 'string') throw new Error('body 不是字符串');
      parsed = JSON.parse(event.body);
    } catch (cause) { bad(`correction 的 body 读不出 {seq, patch}：${cause.message}`); continue; }
    if (!isPlainObject(parsed) || !isSeq(parsed.seq) || !isPlainObject(parsed.patch)) {
      bad('correction 的 body 必须是 {seq, patch}'); continue;
    }
    const target = map.get(parsed.seq);
    if (!target) { bad(`correction 的目标 seq=${parsed.seq} 不存在（或它是 correction）`); continue; }
    if (target.body === '') { bad(`correction 的目标 seq=${parsed.seq} 已是墓碑，不能再更正`); continue; }
    map.set(parsed.seq, { ...target, ...parsed.patch });
  }
  return { events: map, problems };
}
/** 解析 derived 的 body（JSON {kind, payload, extractor_version}）；回 { value } 或 { why }。 */
function parseDerivedBody(body) {
  if (typeof body !== 'string') return { why: 'derived 的 body 不是字符串' };
  let parsed;
  try { parsed = JSON.parse(body); } catch (cause) { return { why: `derived 的 body 不是 JSON：${cause.message}` }; }
  if (!isPlainObject(parsed)) return { why: 'derived 的 body 必须是 JSON 对象 { kind, payload, extractor_version }' };
  if (typeof parsed.kind !== 'string' || parsed.kind.trim() === '') return { why: 'derived 的 kind 必须是非空字符串' };
  if (!Object.hasOwn(parsed, 'payload')) return { why: 'derived 缺少 payload' };
  if (!Number.isInteger(parsed.extractor_version)) return { why: 'derived 的 extractor_version 必须是整数' };
  return { value: { kind: parsed.kind, payload: parsed.payload, extractor_version: parsed.extractor_version } };
}
/**
 * 把事件流折叠成 { version, live, stale, problems }。只读、确定性：不读时间、不碰 fs、不调模型、不改入参。
 * 被 derived-invalidated 命中 → 排除；坏载荷 → problems；版本不等或引用墓碑事件（未失效）→ stale；否则 live；均按 seq 升序。
 */
export function derive(events) {
  const { events: map, problems } = applyCorrections(events);
  const sorted = [...map.values()].sort((a, b) => a.seq - b.seq);
  const invalidated = new Set();
  const byId = new Map();
  for (const event of sorted) {
    if (event.type === 'derived-invalidated' && Array.isArray(event.refs)) {
      for (const ref of event.refs) if (typeof ref === 'string') invalidated.add(ref);
    }
    if (typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
  }
  const live = [];
  const stale = [];
  for (const event of sorted) {
    if (event.type !== 'derived') continue;
    if (typeof event.id === 'string' && invalidated.has(event.id)) continue;
    const parsed = parseDerivedBody(event.body);
    if (parsed.why !== undefined) { problems.push({ seq: event.seq, why: parsed.why }); continue; }
    const { kind, payload, extractor_version: version } = parsed.value;
    const view = { id: event.id, seq: event.seq, kind, payload, extractor_version: version };
    if (version !== DERIVE_VERSION) {
      stale.push({ ...view, why: `extractor_version ${version} ≠ 当前派生算法版本 ${DERIVE_VERSION}` });
      continue;
    }
    const dead = (Array.isArray(event.refs) ? event.refs : []).map((ref) => byId.get(ref)).find((ref) => ref && ref.body === '');
    if (dead) { stale.push({ ...view, why: `引用的 seq=${dead.seq} 已是墓碑（body 为空）` }); continue; }
    live.push(view);
  }
  return { version: DERIVE_VERSION, live, stale, problems };
}
/** 追加一条 derived 事件（body = canonicalize({kind, payload, extractor_version})，source 固定 system）。返回追加后的事件。 */
export function recordDerived({ file, kind, payload, refs, audience, now = () => new Date() } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'recordDerived：file 必须是账本文件的路径');
  if (typeof kind !== 'string' || kind.trim() === '') fail('E_BAD_ARGUMENT', 'recordDerived：kind 必须是非空字符串', { context: { field: 'kind' } });
  const payloadWhy = jsonProblem(payload, 'payload');
  if (payloadWhy !== null) fail('E_BAD_ARGUMENT', `recordDerived：${payloadWhy}`, { context: { field: 'payload' } });
  if (!Array.isArray(refs) || !refs.every((item) => typeof item === 'string')) {
    fail('E_BAD_ARGUMENT', 'recordDerived：refs 必须是字符串数组', { context: { field: 'refs' } });
  }
  const time = nowIso(now);
  const body = canonicalize({ kind, payload, extractor_version: DERIVE_VERSION });
  const input = {
    id: `ev-${randomUUID()}`, turn_id: 'system', type: 'derived', ts: time, recorded_at: time, body, refs: [...refs],
    source: { kind: 'system', person_id: null }, audience,
  };
  return openLedger({ file }).append(input);
}
/** 失效一条 derived：追加 derived-invalidated（refs:[derived.id]、body:reason、audience 同该 derived）；已失效返回 null。 */
export function invalidateDerived({ file, derivedSeq, reason, now = () => new Date() } = {}) {
  if (!isFileArg(file)) fail('E_BAD_ARGUMENT', 'invalidateDerived：file 必须是账本文件的路径');
  if (!isSeq(derivedSeq)) fail('E_BAD_ARGUMENT', 'invalidateDerived：derivedSeq 必须是 ≥1 的整数');
  if (typeof reason !== 'string' || reason.trim() === '') fail('E_BAD_ARGUMENT', 'invalidateDerived：reason 必须是非空字符串', { context: { field: 'reason' } });
  const events = readEvents(file);
  const target = events.find((event) => event.seq === derivedSeq);
  if (!target || target.type !== 'derived') fail('E_BAD_ARGUMENT', `invalidateDerived：账本里 seq=${derivedSeq} 不是一条 derived 事件`);
  if (typeof target.id !== 'string') fail('E_LEDGER_PARSE', `账本事件 seq=${derivedSeq} 缺少 id`);
  const already = events.some((event) => event.type === 'derived-invalidated'
    && Array.isArray(event.refs) && event.refs.includes(target.id));
  if (already) return null;
  const time = nowIso(now);
  const input = {
    id: `ev-${randomUUID()}`, turn_id: target.turn_id, type: 'derived-invalidated', ts: time, recorded_at: time,
    body: reason, refs: [target.id], source: { kind: 'system', person_id: null }, audience: target.audience,
  };
  return openLedger({ file }).append(input);
}
// 纯函数（applyCorrections / derive）不碰 fs / Date / 模型；写盘只走 ledger.append（只追加）。
