/**
 * 第 2 层 · 补丁 3：她显式提出的长期意愿 / 兴趣 / 计划（确定性状态 reducer）。
 * 只认 source.kind === 'her' 且 type 在 STATUS_BY_TYPE 内的事件；非 her 静默忽略。
 * 创建事件建条目；更新类事件靠 refs 含条目 id 指回改状态；终止态不复活。
 * 计划过了 review_after 且传入 now 合法且更晚 → 'pending-reconfirm'（不判违约）；
 * 不读时钟、不碰 fs、不改入参、永不抛、无分数。
 */
export const WILL_KINDS = Object.freeze(['intention', 'interest', 'plan']);
export const STATUS_BY_TYPE = Object.freeze({
  'intention-created': 'open',
  'intention-updated': 'open',
  'intention-suspended': 'suspended',
  'intention-resumed': 'open',
  'intention-withdrawn': 'withdrawn',
  'interest-noted': 'open',
  'interest-revisited': 'open',
  'interest-paused': 'paused',
  'interest-ended': 'ended',
  'plan-proposed': 'proposed',
  'plan-step-observed': 'active',
  'plan-revised': 'proposed',
  'plan-abandoned': 'abandoned',
});
export const TERMINAL_STATUSES = Object.freeze(['withdrawn', 'ended', 'abandoned']);

const KIND_BY_CREATE_TYPE = Object.freeze({
  'intention-created': 'intention', 'interest-noted': 'interest', 'plan-proposed': 'plan',
});
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}
const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };

/** 合法时间 → 毫秒数；Date / 可解析字符串 / 有限毫秒数，否则 null。 */
function toMillis(value) {
  try {
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
  } catch { /* 落到 null */ }
  return null;
}
function safeReviewAfter(event) {
  const value = event.review_after;
  return typeof value === 'string' && toMillis(value) !== null ? value : null;
}
function readNow(options) {
  try {
    if (options === null || typeof options !== 'object') return null;
    return options.now === undefined ? null : options.now;
  } catch { return null; }
}
function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}
const sourceKind = (event) => {
  const source = event.source;
  return source === null || source === undefined ? undefined : source.kind;
};

/** 非普通对象 / 读取抛错 → problems；永不抛。 */
function collect(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (!isPlainObject(event)) { problems.push({ seq: undefined, why: '事件不是普通对象' }); continue; }
      list.push({ event, index: i });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}

/** 重建意愿 / 兴趣 / 计划状态：`{ items, problems }`，永不抛；按 seq 升序；无分数。 */
export function willState(events, options = {}) {
  const problems = [];
  const entries = [];
  for (const { event, index } of collect(events, problems)) {
    try {
      if (sourceKind(event) !== 'her') continue;
      const { type, id, seq, refs } = event;
      if (typeof type !== 'string' || !hasOwn(STATUS_BY_TYPE, type)) continue;
      if (!Number.isInteger(seq)) { problems.push({ seq: undefined, why: 'seq 必须是整数' }); continue; }
      if (!nonEmptyString(id)) { problems.push({ seq, why: 'id 必须是非空字符串' }); continue; }
      if (!isStringArray(refs)) { problems.push({ seq, why: 'refs 必须是字符串数组' }); continue; }
      entries.push({ event, index, id, seq, type, refs: copyStrings(refs) });
    } catch (cause) {
      problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  entries.sort(bySeqThenIndex);

  const items = [];
  for (const { event, type, id, seq, refs } of entries) {
    const kind = hasOwn(KIND_BY_CREATE_TYPE, type) ? KIND_BY_CREATE_TYPE[type] : undefined;
    if (kind !== undefined) {
      let reviewAfter = null;
      try { reviewAfter = safeReviewAfter(event); } catch { reviewAfter = null; }
      items.push({ id, kind, status: STATUS_BY_TYPE[type], seq, refs, review_after: reviewAfter });
      continue;
    }
    const target = items.find((item) => refs.includes(item.id));
    if (target === undefined) { problems.push({ seq, why: `更新事件 refs 指不到任何条目：${id}` }); continue; }
    if (TERMINAL_STATUSES.includes(target.status)) continue;
    target.status = STATUS_BY_TYPE[type];
  }

  const nowMs = toMillis(readNow(options));
  if (nowMs !== null) {
    for (const item of items) {
      if (item.kind !== 'plan' || item.status === 'abandoned') continue;
      const dueMs = toMillis(item.review_after);
      if (dueMs !== null && nowMs > dueMs) item.status = 'pending-reconfirm';
    }
  }
  return { items, problems };
}

/** 未结束的条目（含 pending-reconfirm）；新数组，永不抛。 */
export function openWills(state) {
  const out = [];
  try {
    if (state === null || typeof state !== 'object') return out;
    const { items } = state;
    if (!Array.isArray(items)) return out;
    const { length } = items;
    for (let i = 0; i < length; i += 1) {
      let item;
      try { item = items[i]; } catch { continue; }
      if (item === null || typeof item !== 'object') continue;
      const { status } = item;
      if (typeof status !== 'string' || TERMINAL_STATUSES.includes(status)) continue;
      out.push(item);
    }
  } catch { /* 读不动就当作空 */ }
  return out;
}

/** 「本轮无可继续事项」的判据：没有任何未结束的意愿 / 兴趣 / 计划。 */
export function noContinuation(state) {
  try { return openWills(state).length === 0; } catch { return true; }
}
