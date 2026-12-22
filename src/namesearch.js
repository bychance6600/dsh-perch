/**
 * 第 2 层 · 别人的话 · 名字搜索（多重性反证 + 意图槽）。
 * - 命中：普通对象且整数 seq 的事件，body 含 term（原文子串，大小写敏感）或 entityNames(event) 恰含 term；
 *   排序 seq 降序 → id 升序（普通字符串比较），hits 按 limit 截断，mentions 是截断前的命中条数。
 * - 多重性即反证：distinctEntities = 命中事件里出现过的其它实体名（entityNames 里除 term 外）去重，
 *   再加上 term 自己；没有其它实体时仍为 1（只有 term）。只摆数字，不输出任何告警/判断/分数。
 * - 意图槽：intent 非空字符串（trim 后）→ 保存 trim 后的值；否则 null。intentOf 只回 { term, intent }。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏条目进 problems，稀疏数组 / getter 抛错 / 撤销 Proxy 永不抛；
 *   只有 limit 非法（非 ≥0 整数）才抛 E_BAD_ARGUMENT。
 */
import { fail } from './errors.js';
import { entityNames } from './l2.js';

const LAYER = 'name';

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

const isObjectLike = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

function reasonOf(cause) {
  try {
    const { message } = cause !== null && (typeof cause === 'object' || typeof cause === 'function') ? cause : {};
    if (typeof message === 'string' && message !== '') return message;
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 普通字符串升序比较（不用 localeCompare）。 */
function compareStrings(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

/** 读 limit：缺省用 fallback；读不出来 / 不是整数 / <0 → E_BAD_ARGUMENT。 */
function readLimit(options) {
  let raw;
  try {
    raw = isObjectLike(options) ? options.limit : undefined;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `limit 读取失败：${reasonOf(cause)}`);
  }
  const value = raw === undefined ? 20 : raw;
  if (!Number.isInteger(value) || value < 0) {
    fail('E_BAD_ARGUMENT', `limit 必须是≥0 的整数，收到 ${describeValue(value)}`);
  }
  return value;
}

/** 读 intent：非空字符串（trim 后非空）→ trim 后的值；否则 null。读取抛错也兜成 null。永不抛。 */
function readIntent(options) {
  let intent;
  try {
    intent = isObjectLike(options) ? options.intent : null;
  } catch { return null; }
  if (typeof intent !== 'string') return null;
  const trimmed = intent.trim();
  return trimmed === '' ? null : trimmed;
}

function compareIds(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return 0;
  return compareStrings(a, b);
}

function compareHits(p, q) {
  if (p.seq !== q.seq) return q.seq > p.seq ? 1 : -1;
  const byId = compareIds(p.id, q.id);
  if (byId !== 0) return byId;
  return p.index - q.index;
}

const emptyForTerm = (problems = []) => ({
  term: '', hits: [], mentions: 0, distinctEntities: 0, intent: null, problems,
});

/**
 * 名字搜索：`{ term, hits:[{ seq, id, ts, layer:'name' }], mentions, distinctEntities, intent, problems }`。
 * limit 非法抛 E_BAD_ARGUMENT；其余不抛；不改入参；不读时钟、不碰 fs。
 */
export function nameSearch(events, term, options = {}) {
  const limit = readLimit(options);
  const intent = readIntent(options);
  if (typeof term !== 'string') return emptyForTerm();
  const searchTerm = term.trim();
  if (searchTerm === '') return emptyForTerm();

  const problems = [];
  const entitySet = new Set([searchTerm]);
  const matched = [];
  const finish = () => ({
    term: searchTerm,
    hits: matched
      .slice()
      .sort(compareHits)
      .slice(0, limit)
      .map((entry) => ({ seq: entry.seq, id: entry.id, ts: entry.ts, layer: LAYER })),
    mentions: matched.length,
    distinctEntities: entitySet.size,
    intent,
    problems,
  });

  if (!safeIsArray(events)) return finish();
  let length;
  try {
    length = events.length;
  } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    return finish();
  }
  for (let i = 0; i < length; i += 1) {
    let event;
    try {
      event = events[i];
    } catch (cause) {
      problems.push({ seq: undefined, why: `事件读取失败：${reasonOf(cause)}` });
      continue;
    }
    if (!isPlainObject(event)) {
      problems.push({ seq: undefined, why: '事件必须是普通对象' });
      continue;
    }
    let seq;
    try {
      seq = event.seq;
    } catch (cause) {
      problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    if (!Number.isInteger(seq)) {
      problems.push({ seq, why: 'seq 必须是整数' });
      continue;
    }
    let body;
    try {
      body = event.body;
    } catch (cause) {
      problems.push({ seq, why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    const names = entityNames(event);
    const bodyHit = typeof body === 'string' && body.includes(searchTerm);
    const entityHit = names.includes(searchTerm);
    if (!bodyHit && !entityHit) continue;
    let id;
    let ts;
    try {
      id = event.id;
      ts = event.ts;
    } catch (cause) {
      problems.push({ seq, why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    for (const name of names) if (name !== searchTerm) entitySet.add(name);
    matched.push({ seq, id, ts, index: i });
  }
  return finish();
}

/** 意图槽入口：等价于 `nameSearch(events, term, { ...options, intent })`。永不抛（limit 非法除外）。 */
export function nameSearchWithIntent(events, term, intent, options) {
  let merged;
  try {
    const base = isObjectLike(options) ? options : {};
    merged = { ...base, intent };
  } catch {
    merged = { intent };
  }
  return nameSearch(events, term, merged);
}

/** 意图槽回放：只回 `{ term, intent }`；非普通对象 / 读取抛错 → `{ term: null, intent: null }`。永不抛。 */
export function intentOf(result) {
  try {
    if (!isPlainObject(result)) return { term: null, intent: null };
    let term;
    let intent;
    try {
      term = result.term;
      intent = result.intent;
    } catch { return { term: null, intent: null }; }
    const outTerm = typeof term === 'string' ? term : null;
    let outIntent = null;
    if (typeof intent === 'string') {
      const trimmed = intent.trim();
      if (trimmed !== '') outIntent = trimmed;
    }
    return { term: outTerm, intent: outIntent };
  } catch { return { term: null, intent: null }; }
}
