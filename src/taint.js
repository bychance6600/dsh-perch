/**
 * 第 2 层 · B2 taint 持久与显式消解（派生层，只有现状，不出分）。
 * - 带污染事件：普通对象、taint === 'untrusted'、整数 seq、非空字符串 id、taint_refs 字符串数组；
 *   持久：不依赖时钟 / 房间 / 会话，本函数不读这些，也不会自动消解。
 * - 显式消解：带污染事件后面（seq 更大）最早的一条有效消解事件 —— type 'taint-cleared'（refs 含其 id），
 *   或 type 'revise' 且 tags 含 refuted|refined（refs 含其 id）；其它 revise 不算消解。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / getter 抛错 / 撤销 Proxy 只进 problems，永不抛；无分数字段。
 */
export const TAINT_CLEARED_TYPE = 'taint-cleared';
const UNTRUSTED = 'untrusted';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

function copyStrings(value) {
  const out = [];
  for (let i = 0; i < value.length; i += 1) out.push(value[i]);
  return out;
}

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

function safeSeq(event) {
  try { return event.seq; } catch { return undefined; }
}

function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}

const hasClearTag = (tags) => Array.isArray(tags) && (tags.includes('refuted') || tags.includes('refined'));

/** 扫一遍事件：挑出带污染事件与有效消解候选；坏条目只进 problems，永不抛。 */
function scan(events) {
  const tainted = [];
  const clears = [];
  const problems = [];
  try {
    if (!Array.isArray(events)) return { tainted, clears, problems };
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) {
        problems.push({ seq: undefined, why: `条目读取失败：${reasonOf(cause)}` });
        continue;
      }
      if (!isPlainObject(event)) {
        problems.push({ seq: safeSeq(event), why: '条目不是普通对象' });
        continue;
      }
      try {
        const { taint, type, id, seq, refs, tags, body } = event;
        if (taint === UNTRUSTED) {
          const taint_refs = event.taint_refs;
          const why = !Number.isInteger(seq) ? '带污染事件的 seq 必须是整数'
            : !nonEmptyString(id) ? '带污染事件的 id 必须是非空字符串'
              : !isStringArray(taint_refs) ? '带污染事件的 taint_refs 必须是字符串数组' : null;
          if (why !== null) problems.push({ seq, why });
          else tainted.push({ id, seq, taint_refs: copyStrings(taint_refs), index: i });
        }
        if (type === TAINT_CLEARED_TYPE || type === 'revise') {
          const why = !Number.isInteger(seq) ? '消解事件的 seq 必须是整数'
            : !nonEmptyString(id) ? '消解事件的 id 必须是非空字符串'
              : !isStringArray(refs) ? '消解事件的 refs 必须是字符串数组' : null;
          if (why !== null) problems.push({ seq, why });
          else if (type === TAINT_CLEARED_TYPE || hasClearTag(tags)) {
            clears.push({ id, seq, refs: copyStrings(refs), body: typeof body === 'string' ? body : null, index: i });
          }
        }
      } catch (cause) {
        problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
      }
    }
  } catch { /* 读不动的账本视图当作空 */ }
  tainted.sort(bySeqThenIndex);
  clears.sort(bySeqThenIndex);
  return { tainted, clears, problems };
}

/** 是否带污染：普通对象且 taint === 'untrusted'；永不抛。 */
export function isTainted(event) {
  try { return isPlainObject(event) && event.taint === UNTRUSTED; } catch { return false; }
}

/** 带污染事件现状 `{ tainted, active, problems }`，永不抛；无时钟、无房间/会话参数、不自动消解。 */
export function taintState(events) {
  const { tainted: found, clears, problems } = scan(events);
  const tainted = found.map((item) => {
    let best = null;
    for (const cl of clears) {
      if (cl.seq <= item.seq || !cl.refs.includes(item.id)) continue;
      if (best === null || cl.seq < best.seq || (cl.seq === best.seq && cl.index < best.index)) best = cl;
    }
    return {
      id: item.id, seq: item.seq, taint_refs: item.taint_refs,
      clearedBy: best === null ? null : best.id,
      clearedSeq: best === null ? null : best.seq,
      reason: best === null ? null : best.body,
    };
  });
  const active = tainted.filter((item) => item.clearedBy === null).map((item) => item.id);
  return { tainted, active, problems };
}

/** 消解审计 `{ entries, problems }`，永不抛：所有有效消解事件逐条列出，按 seq 升序，target 为带污染 id。 */
export function clearedAudit(events) {
  const { tainted, clears, problems } = scan(events);
  const entries = [];
  for (const cl of clears) {
    const seen = new Set();
    for (const item of tainted) {
      if (cl.seq <= item.seq || !cl.refs.includes(item.id) || seen.has(item.id)) continue;
      seen.add(item.id);
      entries.push({ by: cl.id, seq: cl.seq, target: item.id, reason: cl.body });
    }
  }
  entries.sort((a, b) => (a.seq === b.seq ? 0 : a.seq < b.seq ? -1 : 1));
  return { entries, problems };
}
