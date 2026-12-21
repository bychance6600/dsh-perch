/**
 * 第 2 层 · 只读查询·第一批：总览 / 记忆状态 / 改口与出处（最短查阅路径）。
 * 先按可信 reader 过滤（visibility.filterVisible + authority 生效范围）再派生；身份不明或过滤失败停止读取。
 * 不输出 seq / problems / reason / why；未授权与不存在不可区分（missing 合流）；无分数键。纯函数、永不抛、不改入参。
 */
import { filterVisible } from './visibility.js';
import { graphView } from './graph.js';
import { graphStatus } from './graphstatus.js';
import { isDiary } from './capture.js';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const isArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const readProp = (obj, key) => { try { return obj[key]; } catch { return undefined; } };

/** reader 合法 = 普通对象 && viewer ∈ owner/guest && instanceId 非空白字符串。 */
function validReader(reader) {
  if (!isPlainObject(reader)) return false;
  try { const viewer = reader.viewer; const instanceId = reader.instanceId; return (viewer === 'owner' || viewer === 'guest') && nonEmptyString(instanceId); } catch { return false; }
}
function readOption(options, key) {
  try { if (options !== null && typeof options === 'object') return options[key]; } catch { /* 坏 options 按缺省 */ }
  return undefined;
}
function grantOptions(options) {
  const grants = readOption(options, 'grants'); const now = readOption(options, 'now');
  return { grants: grants === undefined ? [] : grants, now: now === undefined ? null : now };
}
/** 浅拷贝普通对象自身可枚举字符串键；非普通对象 / 读取抛错 → null。 */
function shallowCopyPlain(item) {
  try {
    if (!isPlainObject(item)) return null;
    const copy = {}; const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) Object.defineProperty(copy, keys[i], { value: item[keys[i]], enumerable: true, writable: true, configurable: true });
    return copy;
  } catch { return null; }
}
/** refs 只留「字符串且在 visibleIds 里」的项，保序；非数组/坏项跳过。 */
function refsVisible(value, visibleIds) {
  const out = [];
  if (!isArray(value)) return out;
  let length = 0;
  try { length = value.length; } catch { return out; }
  for (let i = 0; i < length; i += 1) {
    const ref = readProp(value, i);
    if (typeof ref === 'string' && visibleIds.has(ref)) out.push(ref);
  }
  return out;
}
function visibleIdSet(visible) {
  const set = new Set();
  for (let i = 0; i < visible.length; i += 1) {
    const event = visible[i]; if (!isPlainObject(event)) continue;
    const id = readProp(event, 'id'); if (nonEmptyString(id)) set.add(id);
  }
  return set;
}
/** 可见事件按原 seq 升序（同 seq 按原数组序）重排 seq 为 1..N 的浅拷贝；只改 seq，其余字段原样引用；坏项跳过。 */
function normalizeSeq(visible) {
  const rows = [];
  for (let i = 0; i < visible.length; i += 1) {
    const event = visible[i]; if (!isPlainObject(event)) continue;
    const seq = readProp(event, 'seq'); if (!Number.isInteger(seq)) continue;
    rows.push({ event, seq, index: i });
  }
  rows.sort((a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index));
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const copy = shallowCopyPlain(rows[i].event); if (copy === null) continue;
    Object.defineProperty(copy, 'seq', { value: out.length + 1, enumerable: true, writable: true, configurable: true });
    out.push(copy);
  }
  return out;
}

/**
 * 过滤结果 `{ ok, events }`：reader 非法 / events 非数组 / 数组属性访问抛错 / filterVisible 异常 → ok:false；
 * 正常 → ok:true（events 可以是空数组，那是真实空态）。用于区分「过滤失败」与「确实无可见事件」。
 */
function filterResult(events, reader, options) {
  try {
    if (!validReader(reader) || !isArray(events)) return { ok: false, events: [] };
    const { grants, now } = grantOptions(options);
    let length = 0;
    try { length = events.length; } catch { return { ok: false, events: [] }; }
    for (let i = 0; i < length; i += 1) { try { events[i]; } catch { return { ok: false, events: [] }; } }
    const out = filterVisible(reader, events, { grants, now });
    return isArray(out) ? { ok: true, events: out } : { ok: false, events: [] };
  } catch { return { ok: false, events: [] }; }
}

/** 可见事件（filterVisible 结果）；过滤失败 / 坏 reader → []。 */
export function visibleEvents(events, reader, options = {}) {
  return filterResult(events, reader, options).events;
}

/** 只读总览 `{ ok, overview }`：overview = graphView(visible).overview；过滤失败/异常 → ok:false, overview:null。 */
export function readOverview(events, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok) return { ok: false, overview: null };
    const overview = graphView(f.events).overview;
    return isPlainObject(overview) ? { ok: true, overview } : { ok: false, overview: null };
  } catch { return { ok: false, overview: null }; }
}

export const OVERVIEW_SEARCH_MAX_QUERY = 60;
export const OVERVIEW_SEARCH_MAX_RESULTS = 20;
const OVERVIEW_SEARCH_SNIPPET = 280;
/** 总览只读检索：先按当前 reader/授权范围过滤，再搜非日记正文。只返回去标识的短摘录，最新记录优先。 */
export function readOverviewSearch(events, query, reader, options = {}) {
  const failSearch = () => ({ ok: false, items: null, truncated: false });
  try {
    if (!validReader(reader) || !isArray(events) || typeof query !== 'string') return failSearch();
    const raw = query.trim();
    if (raw === '' || raw.length > OVERVIEW_SEARCH_MAX_QUERY) return failSearch();
    const needle = raw.normalize('NFKC').toLocaleLowerCase();
    const f = filterResult(events, reader, options); if (!f.ok) return failSearch();
    const hits = []; const seen = new Set();
    for (let i = 0; i < f.events.length; i += 1) {
      const event = f.events[i];
      let diary = false; try { diary = isDiary(event); } catch { diary = false; }
      if (diary || !isPlainObject(event)) continue;
      const id = readProp(event, 'id'); const body = readProp(event, 'body');
      if (typeof id !== 'string' || id.trim() === '' || seen.has(id) || typeof body !== 'string') continue;
      const normalized = body.normalize('NFKC');
      if (!normalized.toLocaleLowerCase().includes(needle)) continue;
      seen.add(id);
      const idx = normalized.toLocaleLowerCase().indexOf(needle);
      const from = Math.max(0, idx - 90); const to = Math.min(normalized.length, from + OVERVIEW_SEARCH_SNIPPET);
      hits.push({ ts: readProp(event, 'ts') ?? null, type: readProp(event, 'type') ?? null,
        action: readProp(event, 'action') ?? null, excerpt: (from > 0 ? '…' : '') + normalized.slice(from, to) + (to < normalized.length ? '…' : ''),
        time: (() => { const ts = readProp(event, 'ts'); const n = typeof ts === 'string' ? Date.parse(ts) : NaN; return Number.isFinite(n) ? n : -Infinity; })() });
    }
    hits.sort((a, b) => b.time - a.time);
    return { ok: true, items: hits.slice(0, OVERVIEW_SEARCH_MAX_RESULTS).map(({ time, ...item }) => item), truncated: hits.length > OVERVIEW_SEARCH_MAX_RESULTS };
  } catch { return failSearch(); }
}

const failStatus = () => ({ ok: false, status: null, summary: null, overview: null });

/** 排除日记（状态三清单不参与派生）：保序、不改入参、不抛；坏条目照旧交给下游。 */
function withoutDiary(events) {
  try {
    if (!isArray(events)) return events;
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const event = readProp(events, i);
      let diary = false;
      try { diary = isDiary(event); } catch { diary = false; }
      if (!diary) out.push(event);
    }
    return out;
  } catch { return events; }
}

/** 记忆状态 + 总览统一组装：status = graphStatus(visibleNormalized 去日记, {window, mentionsNeeded}) 三清单（不输出 problems）；summary = 三清单长度；overview = graphView(visible).overview；过滤失败/异常 → ok:false 三 null。 */
export function readMemoryStatus(events, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok) return failStatus();
    const overview = graphView(f.events).overview; if (!isPlainObject(overview)) return failStatus();
    const raw = graphStatus(normalizeSeq(withoutDiary(f.events)), { window: readOption(options, 'window'), mentionsNeeded: readOption(options, 'mentionsNeeded') });
    if (!isArray(raw.cold) || !isArray(raw.almostSolidified) || !isArray(raw.contradictions)) return failStatus();
    const status = { cold: raw.cold.slice(), almostSolidified: raw.almostSolidified.slice(), contradictions: raw.contradictions.map((pair) => ({ a: pair.a, b: pair.b })) };
    const summary = { cold: status.cold.length, almostSolidified: status.almostSolidified.length, contradictions: status.contradictions.length };
    return { ok: true, status, summary, overview };
  } catch { return failStatus(); }
}

/** 可见 revise 行：rank = 有限 seq 或 null，index = 可见数组序；按 rank 升序、null 排后，同 rank 按 index；永不抛。 */
function revisionRows(visible) {
  const visibleIds = visibleIdSet(visible);
  const rows = [];
  for (let i = 0; i < visible.length; i += 1) {
    const event = visible[i]; if (!isPlainObject(event) || readProp(event, 'type') !== 'revise') continue;
    const id = readProp(event, 'id'); if (!nonEmptyString(id)) continue;
    const seq = readProp(event, 'seq'); const ts = readProp(event, 'ts');
    rows.push({ rank: Number.isFinite(seq) ? seq : null, index: i, item: { id, ts: ts === undefined ? null : ts, refs: refsVisible(readProp(event, 'refs'), visibleIds) } });
  }
  rows.sort((a, b) => (a.rank !== b.rank ? (a.rank === null ? 1 : b.rank === null ? -1 : a.rank < b.rank ? -1 : 1) : a.index - b.index));
  return rows;
}
/** 可见修订 `{ ok, revisions }`：type==='revise' 且 id 非空串；refs 只留可见 id；按原 seq 升序（同 seq 原数组序）；无 seq/problems。 */
export function readRevisions(events, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok) return { ok: false, revisions: null };
    return { ok: true, revisions: revisionRows(f.events).map((row) => row.item) };
  } catch { return { ok: false, revisions: null }; }
}

/** 按 id 取可见出处 `{ ok, items, missing }`：id 去重保序（非字符串忽略）；item 仅 {id, ts, type, action, source(浅拷贝), refs(只留可见 id)}；找不到/未授权合并进 missing。 */
export function readSources(events, ids, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok || !isArray(ids)) return { ok: false, items: null, missing: [] };
    const visible = f.events; const visibleIds = visibleIdSet(visible); const byId = new Map();
    for (let i = 0; i < visible.length; i += 1) {
      const event = visible[i]; if (!isPlainObject(event)) continue;
      const id = readProp(event, 'id'); if (nonEmptyString(id) && !byId.has(id)) byId.set(id, event);
    }
    const wanted = []; const seen = new Set(); let length = 0;
    try { length = ids.length; } catch { length = 0; }
    for (let i = 0; i < length; i += 1) {
      const id = readProp(ids, i); if (typeof id !== 'string' || seen.has(id)) continue;
      seen.add(id); wanted.push(id);
    }
    const items = []; const missing = [];
    for (let i = 0; i < wanted.length; i += 1) {
      const id = wanted[i]; const event = byId.get(id);
      if (event === undefined) { missing.push(id); continue; }
      const ts = readProp(event, 'ts'); const type = readProp(event, 'type'); const action = readProp(event, 'action');
      const sourceRaw = readProp(event, 'source');
      items.push({
        id, ts: ts === undefined ? null : ts, type: type === undefined ? null : type, action: action === undefined ? null : action,
        source: isPlainObject(sourceRaw) ? shallowCopyPlain(sourceRaw) : null,
        refs: refsVisible(readProp(event, 'refs'), visibleIds),
      });
    }
    return { ok: true, items, missing };
  } catch { return { ok: false, items: null, missing: [] }; }
}

/** 改口最短查阅路径：reviseId 为空/非字符串 → 可见 revise 中有有效 seq 的 seq 最大者（无 → revision:null sources:null missing:[]）；给定但不是可见 revise → ok:true revision:null sources:null missing:[reviseId]；重复 id 取首次出现的可见事件（与 readSources 一致）；命中 → revision + readSources(events, [revision.id, ...revision.refs], reader, options)。 */
export function readAmendmentPath(events, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok) return { ok: false, revision: null, sources: null, missing: [] };
    const rows = revisionRows(f.events); const reviseId = readOption(options, 'reviseId');
    let pick = null;
    if (nonEmptyString(reviseId)) {
      for (let i = 0; i < rows.length; i += 1) if (rows[i].item.id === reviseId && (pick === null || rows[i].index < pick.index)) pick = rows[i];
      if (pick === null) return { ok: true, revision: null, sources: null, missing: [reviseId] };
    } else {
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]; if (row.rank === null) continue;
        if (pick === null || row.rank > pick.rank || (row.rank === pick.rank && row.index > pick.index)) pick = row;
      }
      if (pick === null) return { ok: true, revision: null, sources: null, missing: [] };
    }
    const revision = pick.item;
    const src = readSources(events, [revision.id, ...revision.refs], reader, options); if (!src.ok) return { ok: false, revision: null, sources: null, missing: [] };
    return { ok: true, revision, sources: src.items, missing: src.missing };
  } catch { return { ok: false, revision: null, sources: null, missing: [] }; }
}
