/**
 * 第 2 层 · 记忆图谱·状态类口径（冷 / 快固化 / 矛盾）——只有标签清单，不出分。
 * 冷：seq <= maxSeq - window 且 seq < maxSeq，且没有被任何 seq 严格更大的事件在 refs 里提起（更早事件的 refs 不算）；
 * 快固化：被后续事件提到 mentionsNeeded - 1 次；矛盾：b.tags 含 `contradicts` 且 refs 指回存在的有效事件 a → { a, b: b.id }。
 * 只读、无分、纯函数：不写盘、不读时钟、不改入参；坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 只进 problems，永不抛。
 */
export const DEFAULT_WINDOW = 50;
export const MENTIONS_NEEDED = 3;
export const CONTRADICT_TAG = 'contradicts';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

/** 字符串数组 → 拷贝；不是字符串数组 / 读取抛错 → null。 */
function stringArrayOf(value) {
  try {
    if (!Array.isArray(value)) return null;
    const out = [];
    for (let i = 0; i < value.length; i += 1) { if (typeof value[i] !== 'string') return null; out.push(value[i]); }
    return out;
  } catch { return null; }
}

/** 只留有效事件（普通对象、整数 seq、非空字符串 id）；其余记进 problems；refs/tags 非字符串数组按空处理，读取抛错另记一条。 */
function readEvents(events, problems) {
  const list = [];
  const record = (entry) => { if (problems) problems.push(entry); };
  try {
    if (!Array.isArray(events)) { record({ seq: undefined, why: 'events 必须是数组' }); return list; }
  } catch (cause) { record({ seq: undefined, why: `events 读取失败：${reasonOf(cause)}` }); return list; }
  let length;
  try { length = events.length; } catch (cause) { record({ seq: undefined, why: `events 读取失败：${reasonOf(cause)}` }); return list; }
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = events[i]; } catch (cause) { record({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
    if (!isPlainObject(event)) { record({ seq: undefined, why: '事件条目不是普通对象' }); continue; }
    let seq; let id; let readCause = null;
    try { seq = event.seq; } catch (cause) { readCause = cause; }
    try { id = event.id; } catch (cause) { if (readCause === null) readCause = cause; }
    if (readCause !== null) { record({ seq: Number.isInteger(seq) ? seq : undefined, why: `事件属性读取失败：${reasonOf(readCause)}` }); continue; }
    const why = !Number.isInteger(seq) ? 'seq 必须是整数'
      : !nonEmptyString(id) ? 'id 必须是非空字符串' : null;
    if (why !== null) { record({ seq, why }); continue; }
    let refs = [];
    try { refs = stringArrayOf(event.refs) ?? []; } catch (cause) { record({ seq, why: `事件属性读取失败：${reasonOf(cause)}` }); }
    let tags = [];
    try { tags = stringArrayOf(event.tags) ?? []; } catch (cause) { record({ seq, why: `事件属性读取失败：${reasonOf(cause)}` }); }
    list.push({ id, seq, refs, tags, index: i });
  }
  return list;
}

function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}

/** 每个有效 id 被多少个 seq 严格更大的有效事件在 refs 里提到（同一事件 refs 去重；同 id 多事件合并后同一后续事件只算 1 次）。 */
function countMentions(list) {
  const minSeq = new Map();
  const counts = new Map();
  for (const event of list) {
    if (!minSeq.has(event.id) || event.seq < minSeq.get(event.id)) minSeq.set(event.id, event.seq);
    counts.set(event.id, 0);
  }
  for (const later of list) {
    for (const id of new Set(later.refs)) {
      const oldest = minSeq.get(id);
      if (oldest !== undefined && later.seq > oldest) counts.set(id, counts.get(id) + 1);
    }
  }
  return counts;
}

function toPlainCounts(counts) {
  const out = {};
  for (const [id, count] of counts) {
    Object.defineProperty(out, id, { value: count, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

function optionNumber(options, key, fallback, accept) {
  let value;
  try { value = options === null || options === undefined ? undefined : options[key]; } catch { return fallback; }
  if (value === undefined) return fallback;
  return accept(value) ? value : fallback;
}
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;

/** 每个有效 id 被后续事件提起的条数 `{ [id]: count }`，永不抛；每个有效 id 都有一项（没人提 → 0）。 */
export function mentionCounts(events) {
  try {
    return toPlainCounts(countMentions(readEvents(events, null)));
  } catch { return {}; }
}

/**
 * 状态清单 `{ cold, almostSolidified, contradictions, problems }`，永不抛、无分；window 非有限数 → 50，mentionsNeeded 非正整数 → 3。
 * cold：seq <= maxSeq - window 且 mentionCount(id) === 0，按 seq 升序（同 id 只一次）；
 * almostSolidified：mentionCount(id) === mentionsNeeded - 1，按 seq 升序（同 id 只一次）；
 * contradictions：b.tags 含 `contradicts` 且 b.refs 含有效 id a → { a, b: b.id }，按 b.seq 升序、同 b 按 refs 顺序、同对去重。
 */
export function graphStatus(events, options = {}) {
  const problems = [];
  try {
    const list = readEvents(events, problems);
    const window = optionNumber(options, 'window', DEFAULT_WINDOW, isFiniteNumber);
    const mentionsNeeded = optionNumber(options, 'mentionsNeeded', MENTIONS_NEEDED, isPositiveInteger);
    const counts = countMentions(list);
    const countOf = (id) => counts.get(id) ?? 0;
    const sorted = [...list].sort(bySeqThenIndex);
    const knownIds = new Set(list.map((event) => event.id));
    let maxSeq = null;
    for (const event of list) if (maxSeq === null || event.seq > maxSeq) maxSeq = event.seq;

    const cold = [];
    const almostSolidified = [];
    if (maxSeq !== null) {
      const coldSeen = new Set();
      const almostSeen = new Set();
      const target = mentionsNeeded - 1;
      for (const event of sorted) {
        const count = countOf(event.id);
        if (event.seq <= maxSeq - window && event.seq < maxSeq && count === 0 && !coldSeen.has(event.id)) { coldSeen.add(event.id); cold.push(event.id); }
        if (count === target && !almostSeen.has(event.id)) { almostSeen.add(event.id); almostSolidified.push(event.id); }
      }
    }

    const contradictions = [];
    const seenPairs = new Set();
    for (const b of sorted) {
      if (!b.tags.includes(CONTRADICT_TAG)) continue;
      for (const a of b.refs) {
        if (!knownIds.has(a)) continue;
        const key = JSON.stringify([a, b.id]);
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        contradictions.push({ a, b: b.id });
      }
    }
    return { cold, almostSolidified, contradictions, problems };
  } catch (cause) {
    return {
      cold: [], almostSolidified: [], contradictions: [],
      problems: [...problems, { seq: undefined, why: `状态派生失败：${reasonOf(cause)}` }],
    };
  }
}

/** 三张清单的条数 `{ cold, almostSolidified, contradictions }`；坏输入 → 0/0/0，永不抛。 */
export function statusSummary(status) {
  const lengthOf = (key) => {
    try {
      const value = status[key];
      if (!Array.isArray(value)) return 0;
      return value.length;
    } catch { return 0; }
  };
  return {
    cold: lengthOf('cold'),
    almostSolidified: lengthOf('almostSolidified'),
    contradictions: lengthOf('contradictions'),
  };
}
