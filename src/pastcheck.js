/**
 * 第 2 层 · 过去断言校验（core-094）：检索痕迹可见 + 冲突摆事实 + 弱结论口径。
 * 不拦截、不改写她的话：只把这一轮检索（含空结果）冻结记下来；把账本里对得上的事实原样摆出来；
 * 只在词面层面标「绝无此事」与「记不清」的强弱，不判真伪。
 * 纯函数：不读时钟、不碰 fs、无分数、无随机、不改入参；除 limit 非法抛 E_BAD_ARGUMENT 外永不抛。
 */
import { fail } from './errors.js';
import { entityNames } from './l2.js';

const ABSOLUTE_WORDS = ['绝无此事', '从来没有', '根本没有', '绝对没有', '从没'];
const VAGUE_WORDS = ['记不清', '不记得', '想不起来', '好像没有', '也许没有'];

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

function reasonOf(cause) {
  try {
    const { message } = cause !== null && (typeof cause === 'object' || typeof cause === 'function') ? cause : {};
    if (typeof message === 'string' && message !== '') return message;
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 普通字符串升序比较（不用 localeCompare）。 */
function compareStrings(a, b) { return a < b ? -1 : (a > b ? 1 : 0); }

function compareIds(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return 0;
  return compareStrings(a, b);
}

const readField = (obj, key) => { try { return obj[key]; } catch { return undefined; } };

/** 数组浅拷贝并冻结；非数组 → 冻结空数组；元素读取抛错按 undefined 占位。 */
function copyFrozenArray(value) {
  if (!safeIsArray(value)) return Object.freeze([]);
  let length;
  try { length = value.length; } catch { return Object.freeze([]); }
  if (!Number.isInteger(length) || length < 0) return Object.freeze([]);
  const copy = [];
  for (let i = 0; i < length; i += 1) {
    try { copy.push(value[i]); } catch { copy.push(undefined); }
  }
  return Object.freeze(copy);
}

/** 冻结的检索痕迹；query 非字符串按 ''，reason 非字符串按 null。 */
function makeTrace(query, results, abstained, reason, layersUsed, guesses) {
  return Object.freeze({
    query: typeof query === 'string' ? query : '',
    results,
    abstained,
    reason: typeof reason === 'string' ? reason : null,
    layersUsed,
    guesses,
    empty: results.length === 0,
  });
}

/** 检索痕迹：把这一轮检索（含空结果）冻结记下来。永不抛、不改入参、无分数。 */
export function retrievalTrace(query, result) {
  if (!isPlainObject(result)) {
    return makeTrace(query, copyFrozenArray(null), true, null, copyFrozenArray(null), copyFrozenArray(null));
  }
  let abstained = true;
  try { abstained = Boolean(result.abstained); } catch { abstained = true; }
  const results = copyFrozenArray(readField(result, 'results'));
  const layersUsed = copyFrozenArray(readField(result, 'layersUsed'));
  const guesses = copyFrozenArray(readField(result, 'guesses'));
  const reason = readField(result, 'reason');
  return makeTrace(query, results, abstained, reason, layersUsed, guesses);
}

/** 读 limit：缺省 10；读取抛错 / 不是 ≥0 整数 → E_BAD_ARGUMENT。 */
function readLimit(options) {
  let raw;
  if (options !== null && options !== undefined && (typeof options === 'object' || typeof options === 'function')) {
    try {
      raw = options.limit;
    } catch (cause) {
      fail('E_BAD_ARGUMENT', `conflictFacts：limit 读取失败：${reasonOf(cause)}`);
    }
  }
  const value = raw === undefined ? 10 : raw;
  if (!Number.isInteger(value) || value < 0) {
    fail('E_BAD_ARGUMENT', `conflictFacts：limit 必须是 ≥0 的整数，收到 ${describeValue(value)}`);
  }
  return value;
}

/** 读一条事件：普通对象、整数 seq、body/id/ts 读得出来。不抛，坏的就给 why。 */
function readEvent(event) {
  if (!isPlainObject(event)) return { ok: false, seq: undefined, why: '事件必须是普通对象' };
  let seq;
  try { seq = event.seq; } catch (cause) { return { ok: false, seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }; }
  if (!Number.isInteger(seq)) return { ok: false, seq, why: 'seq 必须是整数' };
  let body;
  let id;
  let ts;
  try {
    body = event.body;
    id = event.id;
    ts = event.ts;
  } catch (cause) {
    return { ok: false, seq, why: `事件属性读取失败：${reasonOf(cause)}` };
  }
  return { ok: true, seq, id, ts, body };
}

/**
 * 冲突事实：普通对象且整数 seq 的事件，body 含 term（includes，大小写敏感）或 entityNames 含 term。
 * → { matches: [{ seq, id, ts, body }], problems: [{ seq, why }] }，按 seq 降序 → id 升序，limit 截断。
 * term 非字符串 / trim 后空 → matches: []。永不抛；limit 非法抛 E_BAD_ARGUMENT。不改事件、不改文本。
 */
export function conflictFacts(events, term, options = {}) {
  const limit = readLimit(options);
  const matches = [];
  const problems = [];
  if (typeof term !== 'string' || term.trim() === '') return { matches, problems };
  if (!safeIsArray(events)) return { matches, problems };
  let length;
  try {
    length = events.length;
  } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    return { matches, problems };
  }
  for (let i = 0; i < length; i += 1) {
    let event;
    try {
      event = events[i];
    } catch (cause) {
      problems.push({ seq: undefined, why: `事件读取失败：${reasonOf(cause)}` });
      continue;
    }
    const read = readEvent(event);
    if (!read.ok) {
      problems.push({ seq: read.seq, why: read.why });
      continue;
    }
    const hit = (typeof read.body === 'string' && read.body.includes(term))
      || entityNames(event).includes(term);
    if (hit) matches.push({ seq: read.seq, id: read.id, ts: read.ts, body: read.body });
  }
  matches.sort((p, q) => {
    if (p.seq !== q.seq) return q.seq > p.seq ? 1 : -1;
    return compareIds(p.id, q.id);
  });
  return { matches: matches.slice(0, limit), problems };
}

/** 词面强弱：absolute（绝对式否认）/ vague（模糊口径）。只标词面，不判真伪、不改文本。永不抛。 */
export function claimStance(text) {
  if (typeof text !== 'string') return { absolute: false, vague: false };
  return {
    absolute: ABSOLUTE_WORDS.some((word) => text.includes(word)),
    vague: VAGUE_WORDS.some((word) => text.includes(word)),
  };
}
