/**
 * 第 2 层 · 翻旧事 · L2 图多跳（实体共现图，确定性）。
 * 实体只来自 tags 的 entity:<name>（与 L3 同口径）；无分数、无随机、普通字符串排序，不读时钟不碰 fs。
 * entityNames 保序去重；cooccurrence 节点按事件条数、同事件实体对 a<b 连边 count/lastSeq=max、坏条目进 problems；
 * resolveL2 子串锚 + ≥2 实体候选，seq 降序 → id 升序，空结果弃答（no-entity / no-hops），limit 非法抛 E_BAD_ARGUMENT。
 */
import { fail } from './errors.js';

const ENTITY_PREFIX = 'entity:';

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

/** 读一个整数参数：缺省用 fallback；读不出来 / 不是整数 / 不满足 ok → E_BAD_ARGUMENT。 */
function readIntOption(options, name, fallback, ok, desc) {
  let raw;
  try {
    raw = isObjectLike(options) ? options[name] : undefined;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `${name} 读取失败：${reasonOf(cause)}`);
  }
  const value = raw === undefined ? fallback : raw;
  if (!Number.isInteger(value) || !ok(value)) {
    fail('E_BAD_ARGUMENT', `${name} 必须是${desc}，收到 ${describeValue(value)}`);
  }
  return value;
}

/** 取一条事件的实体名：tags 里 entity:<name>（trim 后非空），保序去重。永不抛。 */
export function entityNames(event) {
  try {
    if (!isPlainObject(event)) return [];
    const tags = event.tags;
    if (!safeIsArray(tags)) return [];
    const { length } = tags;
    const seen = new Set();
    const names = [];
    for (let i = 0; i < length; i += 1) {
      let tag;
      try { tag = tags[i]; } catch { continue; }
      if (typeof tag !== 'string' || !tag.startsWith(ENTITY_PREFIX)) continue;
      const name = tag.slice(ENTITY_PREFIX.length);
      if (name.trim() === '') continue;
      if (seen.has(name)) continue;
      seen.add(name);
      names.push(name);
    }
    return names;
  } catch { return []; }
}

/**
 * 共现图：`{ nodes:[{ name, count }], edges:[{ a, b, count, lastSeq }], problems:[{ seq, why }] }`。
 * 永不抛；不改入参；不读时钟、不碰 fs。
 */
export function cooccurrence(events) {
  const nodes = new Map();
  const edgeMap = new Map();
  const problems = [];
  if (!safeIsArray(events)) return { nodes: [], edges: [], problems };
  let length;
  try {
    length = events.length;
  } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    return { nodes: [], edges: [], problems };
  }
  for (let i = 0; i < length; i += 1) {
    let event;
    let seq;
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
    let names;
    try {
      names = entityNames(event);
    } catch (cause) {
      problems.push({ seq, why: `事件实体读取失败：${reasonOf(cause)}` });
      continue;
    }
    for (const name of names) nodes.set(name, (nodes.get(name) ?? 0) + 1);
    for (let x = 0; x < names.length; x += 1) {
      for (let y = x + 1; y < names.length; y += 1) {
        const left = names[x];
        const right = names[y];
        if (left === right) continue;
        const a = left < right ? left : right;
        const b = left < right ? right : left;
        let inner = edgeMap.get(a);
        if (inner === undefined) { inner = new Map(); edgeMap.set(a, inner); }
        const edge = inner.get(b);
        if (edge === undefined) inner.set(b, { a, b, count: 1, lastSeq: seq });
        else {
          edge.count += 1;
          if (seq > edge.lastSeq) edge.lastSeq = seq;
        }
      }
    }
  }
  const sortedNodes = [...nodes.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((p, q) => compareStrings(p.name, q.name));
  const sortedEdges = [];
  for (const inner of edgeMap.values()) for (const edge of inner.values()) sortedEdges.push(edge);
  sortedEdges.sort((p, q) => compareStrings(p.a, q.a) || compareStrings(p.b, q.b));
  return { nodes: sortedNodes, edges: sortedEdges, problems };
}

/** 收集合格事件（普通对象、整数 seq），附实体名（升序去重），读取抛错的跳过。 */
function collectEntries(events) {
  const entries = [];
  if (!safeIsArray(events)) return entries;
  let length;
  try {
    length = events.length;
  } catch { return entries; }
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = events[i]; } catch { continue; }
    if (!isPlainObject(event)) continue;
    let seq;
    try { seq = event.seq; } catch { continue; }
    if (!Number.isInteger(seq)) continue;
    const names = entityNames(event);
    if (names.length === 0) continue;
    const entities = [...names].sort(compareStrings);
    let id;
    let ts;
    try { id = event.id; ts = event.ts; } catch { continue; }
    entries.push({ seq, id, ts, entities, index: i });
  }
  return entries;
}

function compareIds(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return 0;
  return compareStrings(a, b);
}

function compareCandidates(p, q) {
  if (p.seq !== q.seq) return q.seq > p.seq ? 1 : -1;
  const byId = compareIds(p.id, q.id);
  if (byId !== 0) return byId;
  return p.index - q.index;
}

/**
 * L2 解析：`{ layer:'L2', results:[{ seq, id, ts, layer:'L2', entities }], abstained, reason, anchorEntities }`。
 * limit 非法抛 E_BAD_ARGUMENT；其余不抛。
 */
export function resolveL2(options) {
  const limit = readIntOption(options, 'limit', 10, (v) => v >= 0, '≥0 的整数');
  const empty = (reason, anchorEntities = []) => ({
    layer: 'L2', results: [], abstained: true, reason, anchorEntities,
  });
  let events;
  let query;
  try {
    if (isObjectLike(options)) {
      events = options.events;
      query = options.query;
    }
  } catch {
    return empty('no-entity');
  }
  if (!safeIsArray(events) || typeof query !== 'string') return empty('no-entity');
  const graph = cooccurrence(events);
  const nodeNames = graph.nodes.map((node) => node.name).sort(compareStrings);
  const anchorEntities = nodeNames.filter((name) => {
    try { return query.includes(name); } catch { return false; }
  });
  if (anchorEntities.length === 0) return empty('no-entity');
  const anchorSet = new Set(anchorEntities);
  const candidates = [];
  for (const entry of collectEntries(events)) {
    if (entry.entities.length < 2) continue;
    if (!entry.entities.some((name) => anchorSet.has(name))) continue;
    candidates.push(entry);
  }
  candidates.sort(compareCandidates);
  const results = candidates.slice(0, limit).map((entry) => ({
    seq: entry.seq, id: entry.id, ts: entry.ts, layer: 'L2', entities: entry.entities,
  }));
  return {
    layer: 'L2',
    results,
    abstained: results.length === 0,
    reason: results.length === 0 ? 'no-hops' : null,
    anchorEntities,
  };
}
