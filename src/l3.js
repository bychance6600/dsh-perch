/**
 * 第 2 层 · 翻旧事 · L3 状态层（指代/时序：时间窗 + 单槽实体，零内容词才走）。
 * isDeixisOnly：剥掉指代词、询问尾巴、空白与常见标点后为空且命中过 DEIXIS_WORDS 才是纯指代。
 * l3State：seq > sinceSeq 的普通对象事件按 seq 升序（同 seq 按输入序）；lastEntity 取最后一个实体
 *   （tags 的 entity:<name> → source.person_id → audience person）；recentSeqs 含重复；坏事件进 problems。
 * resolveL3：纯指代才走；取最后 window 条，与 lastEntity 同名实体锚定在前（'entity'），其余 'recent'；
 *   组内 seq 降序、同 seq id 升序；limit 截断；空结果弃答（no-history）；纯函数，除参数非法（E_BAD_ARGUMENT）外永不抛。
 */
import { fail } from './errors.js';

export const DEIXIS_WORDS = Object.freeze(['那次', '上次', '上回', '那个事', '那件事', '那个', '当时', '之前']);
const ASK_TAILS = Object.freeze(['你还记得', '我们聊过', '吗', '的']);
const PUNCT_RE = /[\s，。！？、,.!?]/gu;
const ENTITY_PREFIX = 'entity:';

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const isObjectLike = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

function reasonOf(cause) {
  try {
    const { message } = cause !== null && (typeof cause === 'object' || typeof cause === 'function') ? cause : {};
    if (typeof message === 'string' && message !== '') return message;
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };
const badArg = (name, desc, value) => fail('E_BAD_ARGUMENT', `${name} 必须是${desc}，收到 ${describeValue(value)}`);

/** 读一个整数参数：缺省用 fallback；读不出来 / 不是整数 / 不满足 ok → E_BAD_ARGUMENT。 */
function readIntOption(options, name, fallback, ok, desc) {
  let raw;
  try {
    raw = isObjectLike(options) ? options[name] : undefined;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `${name} 读取失败：${reasonOf(cause)}`);
  }
  const value = raw === undefined ? fallback : raw;
  if (!Number.isInteger(value) || !ok(value)) badArg(name, desc, value);
  return value;
}

/** 剥掉所有指代词、询问尾巴、空白与常见标点后为空，且至少命中一个 DEIXIS_WORDS。永不抛。 */
export function isDeixisOnly(query) {
  try {
    if (typeof query !== 'string') return false;
    let rest = query.replace(PUNCT_RE, '');
    let hit = false;
    let changed = true;
    while (changed) {
      changed = false;
      for (const word of DEIXIS_WORDS) {
        if (rest.includes(word)) { hit = true; rest = rest.split(word).join(''); changed = true; }
      }
      for (const word of ASK_TAILS) if (rest.includes(word)) { rest = rest.split(word).join(''); changed = true; }
    }
    return hit && rest === '';
  } catch { return false; }
}

/** 从一条事件里取实体：tags 的 entity:<name>（第一个非空）→ source.person_id → audience person。 */
function entityOf(event) {
  const tags = event.tags;
  if (safeIsArray(tags)) {
    const { length } = tags;
    for (let i = 0; i < length; i += 1) {
      const tag = tags[i];
      if (typeof tag !== 'string' || !tag.startsWith(ENTITY_PREFIX)) continue;
      const name = tag.slice(ENTITY_PREFIX.length);
      if (name.trim() !== '') return { name, kind: 'tag' };
    }
  }
  const source = event.source;
  if (isObjectLike(source) && nonEmptyString(source.person_id)) return { name: source.person_id, kind: 'person' };
  const audience = event.audience;
  if (isObjectLike(audience) && audience.kind === 'person' && nonEmptyString(audience.id)) return { name: audience.id, kind: 'person' };
  return null;
}

/**
 * 收事件：普通对象、整数 seq > sinceSeq；按 seq 升序（同 seq 按输入序）。
 * 条目索引/属性读取抛错或 seq 非整数 → problems 并跳过，永不外抛。
 */
function collectEvents(events, sinceSeq) {
  const entries = [];
  const problems = [];
  if (!safeIsArray(events)) return { entries, problems };
  let length;
  try {
    length = events.length;
  } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    return { entries, problems };
  }
  for (let i = 0; i < length; i += 1) {
    let event;
    let seq;
    try {
      event = events[i];
      if (!isPlainObject(event)) continue;
      seq = event.seq;
    } catch (cause) {
      problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    if (!Number.isInteger(seq)) { problems.push({ seq, why: 'seq 必须是整数' }); continue; }
    if (seq <= sinceSeq) continue;
    try {
      const entity = entityOf(event);
      entries.push({ seq, index: i, id: event.id, ts: event.ts, entity });
    } catch (cause) {
      problems.push({ seq, why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  entries.sort((a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index));
  return { entries, problems };
}

function lastEntityOf(entries) {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const { entity, seq } = entries[i];
    if (entity !== null) return { name: entity.name, seq, kind: entity.kind };
  }
  return null;
}

/** L3 状态：`{ lastEntity, recentSeqs, problems }`；sinceSeq 非法抛 E_BAD_ARGUMENT，其余永不抛。 */
export function l3State(events, options = {}) {
  const sinceSeq = readIntOption(options, 'sinceSeq', 0, (v) => v >= 0, '≥0 的整数');
  const { entries, problems } = collectEvents(events, sinceSeq);
  return { lastEntity: lastEntityOf(entries), recentSeqs: entries.map((entry) => entry.seq), problems };
}

/** 同 seq 按 id 普通字符串升序（不用 localeCompare；非字符串 id 视为相等，保持原序）。 */
function compareIds(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return 0;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareCandidates(a, b) {
  if (a.anchor !== b.anchor) return a.anchor === 'entity' ? -1 : 1;
  if (a.seq !== b.seq) return b.seq - a.seq;
  return compareIds(a.id, b.id);
}

/**
 * L3 解析：纯指代查询才走；否则空 + not-deictic。
 * → `{ layer:'L3', results:[{ seq, id, ts, layer:'L3', anchor }], abstained, reason, lastEntity }`。
 */
export function resolveL3(events, query, options = {}) {
  const sinceSeq = readIntOption(options, 'sinceSeq', 0, (v) => v >= 0, '≥0 的整数');
  const window = readIntOption(options, 'window', 12, (v) => v >= 1, '≥1 的整数');
  const limit = readIntOption(options, 'limit', 5, (v) => v >= 0, '≥0 的整数');
  if (!isDeixisOnly(query)) {
    return { layer: 'L3', results: [], abstained: true, reason: 'not-deictic', lastEntity: null };
  }
  const { entries } = collectEvents(events, sinceSeq);
  const lastEntity = lastEntityOf(entries);
  const candidates = entries.slice(-window).map((entry) => {
    const anchored = lastEntity !== null && entry.entity !== null && entry.entity.name === lastEntity.name;
    return { seq: entry.seq, id: entry.id, ts: entry.ts, layer: 'L3', anchor: anchored ? 'entity' : 'recent' };
  });
  candidates.sort(compareCandidates);
  const results = candidates.slice(0, limit);
  return {
    layer: 'L3', results, abstained: results.length === 0,
    reason: results.length === 0 ? 'no-history' : null, lastEntity,
  };
}
