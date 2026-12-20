/**
 * 第 2 层 · 只读查询·第二批 B：实体目录（readCatalog / resolveCatalogRef）与星图时间切片（readGraphSlice）。
 * 先按可信 reader 过滤再派生；输出清理 seq / reason / problems / 未授权 refs；无分数键；纯函数、永不抛、只读、不改入参、不读时钟。
 */
import { filterVisible, sanitizeItem } from './visibility.js';
import { personIdsOf } from './impression.js';
import { graphView } from './graph.js';
import { graphStatus } from './graphstatus.js';
import { dayRange } from './dayread.js';
import { isDiary } from './capture.js';
import { milestoneKindNodes } from './milestonekind.js';
function isPlainObject(value) { if (value === null || typeof value !== 'object') return false; try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; } }
const isArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const readProp = (obj, key) => { try { return obj[key]; } catch { return undefined; } };
function readOption(options, key) { try { if (options !== null && typeof options === 'object') return options[key]; } catch { /* 坏 options 按缺省 */ } return undefined; }
/** reader 合法 = 普通对象 && viewer ∈ owner/guest && instanceId 非空白字符串。 */
function validReader(reader) {
  if (!isPlainObject(reader)) return false;
  try { const viewer = reader.viewer; const instanceId = reader.instanceId; return (viewer === 'owner' || viewer === 'guest') && nonEmptyString(instanceId); } catch { return false; }
}
/** 安全遍历：非数组 / length 读取抛错 → 不迭代；索引读取抛错 → 该位 undefined。 */
function forEachSafe(list, fn) {
  if (!isArray(list)) return;
  let length = 0; try { length = list.length; } catch { return; }
  for (let i = 0; i < length; i += 1) fn(readProp(list, i), i);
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
/** 先过滤：reader/events/filterVisible 任一失败 → ok:false；空数组是真实空态 → ok:true。 */
function filterResult(events, reader, options) {
  try {
    if (!validReader(reader) || !isArray(events)) return { ok: false, events: [] };
    const g = readOption(options, 'grants'); const n = readOption(options, 'now');
    let length = 0; try { length = events.length; } catch { return { ok: false, events: [] }; }
    for (let i = 0; i < length; i += 1) { try { events[i]; } catch { return { ok: false, events: [] }; } }
    const out = filterVisible(reader, events, { grants: g === undefined ? [] : g, now: n === undefined ? null : n });
    return isArray(out) ? { ok: true, events: out } : { ok: false, events: [] };
  } catch { return { ok: false, events: [] }; }
}
/**
 * 最近名字派生（core-233 B8）：{ ok, names }；names 是 personId → 显示名（无原型对象，只有取到名字的人才在）。
 * 扫全部事件（不限群、含私聊；只看 source：非 her、person_id 非空串）：nickname 取最后见到的非空 source.nickname，
 * card 取最后见到的非空 source.card，两者各自保留；显示名 = 最后非空 card 优先，否则最后非空 nickname。
 * 旧事件没这两个字段不产生名字；按事件流顺序取「最近一次见到」（不改入参、永不抛、不碰 fs、不读时钟）。
 */
export function personNames(events) {
  const fail = { ok: false, names: null };
  try {
    if (!Array.isArray(events)) return fail;
    const map = new Map();
    for (let i = 0; i < events.length; i += 1) {
      let ev; try { ev = events[i]; } catch { continue; }
      if (!isPlainObject(ev)) continue;
      const src = readProp(ev, 'source');
      if (!isPlainObject(src) || readProp(src, 'kind') === 'her') continue;
      const pid = readProp(src, 'person_id');
      if (!nonEmptyString(pid)) continue;
      const nickname = readProp(src, 'nickname'), card = readProp(src, 'card');
      const hasNick = nonEmptyString(nickname), hasCard = nonEmptyString(card);
      if (!hasNick && !hasCard) continue;
      const cur = map.get(pid) || { nickname: null, card: null };
      if (hasNick) cur.nickname = nickname;
      if (hasCard) cur.card = card;
      map.set(pid, cur);
    }
    const names = Object.create(null);
    for (const [pid, cur] of map) {
      const name = cur.card !== null ? cur.card : cur.nickname;
      if (nonEmptyString(name)) names[pid] = name;
    }
    return { ok: true, names };
  } catch { return fail; }
}
/** 非空字符串 id 列表（保序，排除 diary——core-199）——sanitizeItem 只认数组。 */
function idList(visible) {
  const out = [];
  forEachSafe(visible, (event) => {
    let diary = false; try { diary = isDiary(event); } catch { diary = false; }
    const id = readProp(event, 'id'); if (!diary && nonEmptyString(id)) out.push(id);
  });
  return out;
}
function sanitizeList(list, ids) {
  const out = [];
  forEachSafe(list, (item) => { const clean = sanitizeItem(item, ids); if (clean !== null) out.push(clean); });
  return out;
}
const failCatalog = () => ({ ok: false, people: null, aliases: null, impressions: null, self: null });
const failRef = () => ({ ok: false, kind: null, id: null, entry: null });
const failSlice = () => ({ ok: false, range: null, nodes: null, edges: null });

/** 实体目录 { ok, people, aliases, impressions, self }；失败全 null；过滤失败/坏 reader/坏 events → ok:false。 */
export function readCatalog(events, reader, options = {}) {
  try {
    const f = filterResult(events, reader, options); if (!f.ok) return failCatalog();
    const ids = idList(f.events);
    let view; try { view = graphView(f.events); } catch { return failCatalog(); }
    if (!isPlainObject(view)) return failCatalog();
    const rawPeople = readProp(view, 'people'); const rawImp = readProp(view, 'impressions');
    const rawAli = readProp(view, 'aliases'); const rawSelf = readProp(view, 'self');
    if (!isArray(rawPeople) || !isArray(rawImp) || !isPlainObject(rawAli) || !isPlainObject(rawSelf)) return failCatalog();
    const statements = readProp(rawSelf, 'statements'); const boundaries = readProp(rawSelf, 'boundaries'); const milestones = readProp(rawSelf, 'milestones');
    if (!isArray(statements) || !isArray(boundaries) || !isArray(milestones)) return failCatalog();
    // core-233（B8）：最近名字从「已过 ACL 的事件」派生（不在目录外另取名字）；旧事件没名字的人不带 name 字段。
    const recent = personNames(f.events);
    const recentNames = recent.ok ? recent.names : null;
    const people = [];
    forEachSafe(rawPeople, (p) => {
      if (!isPlainObject(p)) return;
      const personId = readProp(p, 'personId'); if (typeof personId !== 'string') return;
      const lastTs = readProp(p, 'lastTs');
      const entry = { personId, lastTs: lastTs === undefined ? null : lastTs };
      const name = recentNames === null ? undefined : recentNames[personId];
      if (typeof name === 'string' && name !== '') Object.defineProperty(entry, 'name', { value: name, enumerable: true, writable: true, configurable: true });
      people.push(entry);
    });
    const aliases = {};
    let keys = []; try { keys = Object.keys(rawAli); } catch { keys = []; }
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]; const value = readProp(rawAli, key);
      if (!nonEmptyString(key) || !nonEmptyString(value)) continue;
      Object.defineProperty(aliases, key, { value, enumerable: true, writable: true, configurable: true });
    }
    return { ok: true, people, aliases, impressions: sanitizeList(rawImp, ids), self: { statements: sanitizeList(statements, ids), boundaries: sanitizeList(boundaries, ids), milestones: sanitizeList(milestones, ids) } };
  } catch { return failCatalog(); }
}

function findById(list, ref, kind) {
  let hit = null;
  forEachSafe(list, (item) => {
    if (hit !== null || !isPlainObject(item) || readProp(item, 'id') !== ref) return;
    const entry = shallowCopyPlain(item);
    if (entry !== null) hit = { ok: true, kind, id: ref, entry };
  });
  return hit;
}

/** 按稳定引用解析 { ok, kind, id, entry }；顺序 people → aliases → impressions → statements → boundaries → milestones。永不抛。 */
export function resolveCatalogRef(catalog, ref) {
  try {
    if (!isPlainObject(catalog) || !nonEmptyString(ref)) return failRef();
    let hit = null;
    forEachSafe(readProp(catalog, 'people'), (p) => {
      if (hit !== null || !isPlainObject(p) || readProp(p, 'personId') !== ref) return;
      const entry = shallowCopyPlain(p);
      if (entry !== null) hit = { ok: true, kind: 'person', id: ref, entry };
    });
    if (hit !== null) return hit;
    const aliases = readProp(catalog, 'aliases');
    if (isPlainObject(aliases)) {
      let has = false; try { has = Object.prototype.hasOwnProperty.call(aliases, ref); } catch { has = false; }
      if (has) {
        const canonical = readProp(aliases, ref);
        if (nonEmptyString(canonical)) return { ok: true, kind: 'alias', id: canonical, entry: { alias: ref, canonical } };
      }
    }
    hit = findById(readProp(catalog, 'impressions'), ref, 'impression'); if (hit !== null) return hit;
    const self = readProp(catalog, 'self');
    if (isPlainObject(self)) {
      const groups = [['statements', 'statement'], ['boundaries', 'boundary'], ['milestones', 'milestone']];
      for (let g = 0; g < groups.length; g += 1) {
        hit = findById(readProp(self, groups[g][0]), ref, groups[g][1]);
        if (hit !== null) return hit;
      }
    }
    return failRef();
  } catch { return failRef(); }
}

/** slice 副本按原 seq 升序（同 seq 原数组序）重排 seq 为 1..N（同 readquery.normalizeSeq 口径；坏 seq 跳过）。 */
function normalizeSliceSeq(events) {
  const rows = [];
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]; if (!isPlainObject(event)) continue;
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

/** 星图时间切片 { ok, range, nodes, edges }；失败全 null；先过滤再按 ts < 次日 0 点切片；边两端节点都在切片才出。永不抛。 */
export function readGraphSlice(events, reader, options = {}, includePeople = false) {
  try {
    if (!validReader(reader)) return failSlice();
    const date = readOption(options, 'date'); const tzRaw = readOption(options, 'timeZone');
    const range = dayRange(date, tzRaw === undefined ? 'UTC' : tzRaw);
    if (!isPlainObject(range) || range.ok !== true) return failSlice();
    const endMs = Date.parse(range.end);
    if (Number.isNaN(endMs)) return failSlice();
    const f = filterResult(events, reader, options); if (!f.ok) return failSlice();
    const slice = []; const msList = [];
    forEachSafe(f.events, (ev) => {
      let diary = false; try { diary = isDiary(ev); } catch { diary = false; }
      if (diary) return;
      const ts = readProp(ev, 'ts'); if (typeof ts !== 'string') return;
      const ms = Date.parse(ts);
      if (Number.isNaN(ms) || !(ms < endMs)) return;
      slice.push(ev); msList.push(ms);
    });
    const sliceIds = idList(slice);
    // core-233（B8）：人物最近名字从整份可见账本取（不随所选日期变）；仍只在已经过滤 + 切片的 slice 上出人物节点。
    const recent = personNames(f.events);
    const recentNames = recent.ok ? recent.names : null;
    let view; try { view = graphView(slice); } catch { return failSlice(); }
    if (!isPlainObject(view)) return failSlice();
    const nodes = []; const nodeIds = new Set();
    const addNode = (id, node) => {
      if (!nonEmptyString(id) || nodeIds.has(id)) return;
      nodeIds.add(id); nodes.push(node);
    };
    const order = [];
    for (let i = 0; i < slice.length; i += 1) order.push({ i, ms: msList[i] });
    order.sort((a, b) => (a.ms !== b.ms ? (a.ms < b.ms ? -1 : 1) : a.i - b.i));
    for (let k = 0; k < order.length; k += 1) {
      const ev = slice[order[k].i];
      const id = readProp(ev, 'id'); if (!nonEmptyString(id)) continue;
      const ts = readProp(ev, 'ts'); const type = readProp(ev, 'type'); const action = readProp(ev, 'action');
      if (nodeIds.has(id)) continue;
      // Only the display selector requests associations. Resolve inside the ACL/date/diary slice.
      let people = [];
      if (includePeople === true) {
        try { people = [...new Set(personIdsOf(ev))].map((pid) => 'person:' + pid); } catch { /* unreadable association */ }
      }
      addNode(id, {
        ...(people.length ? { people } : {}),
        id, kind: 'memory', ts: typeof ts === 'string' ? ts : null,
        type: typeof type === 'string' ? type : null, action: typeof action === 'string' ? action : null,
      });
    }
    forEachSafe(readProp(view, 'people'), (p) => {
      if (!isPlainObject(p)) return;
      const pid = readProp(p, 'personId'); if (!nonEmptyString(pid)) return;
      const lastTs = readProp(p, 'lastTs');
      const node = { id: 'person:' + pid, personId: pid, kind: 'person', lastTs: lastTs === undefined ? null : lastTs };
      const name = recentNames === null ? undefined : recentNames[pid];
      if (typeof name === 'string' && name !== '') node.name = name;
      addNode('person:' + pid, node);
    });
    forEachSafe(readProp(view, 'impressions'), (item) => {
      const clean = sanitizeItem(item, sliceIds); if (clean === null) return;
      const id = readProp(clean, 'id'); if (!nonEmptyString(id)) return;
      addNode('entity:' + id, { ...clean, id: 'entity:' + id, ref: id, kind: 'entity' });
    });
    forEachSafe(milestoneKindNodes(slice), (node) => {
      if (!isPlainObject(node)) return;
      addNode(readProp(node, 'id'), node);
    });
    const edges = []; const edgeSeen = new Set();
    const addEdge = (from, to, kind) => {
      if (typeof from !== 'string' || typeof to !== 'string') return;
      if (!nodeIds.has(from) || !nodeIds.has(to)) return;
      const key = `${kind}\u0000${from}\u0000${to}`;
      if (edgeSeen.has(key)) return;
      edgeSeen.add(key); edges.push({ from, to, kind });
    };
    forEachSafe(readProp(view, 'revisionLinks'), (link) => {
      if (!isPlainObject(link)) return;
      addEdge(readProp(link, 'from'), readProp(link, 'to'), 'revision');
    });
    const status = graphStatus(normalizeSliceSeq(slice));
    forEachSafe(isPlainObject(status) ? readProp(status, 'contradictions') : null, (pair) => {
      if (!isPlainObject(pair)) return;
      addEdge(readProp(pair, 'a'), readProp(pair, 'b'), 'contradiction');
    });
    for (let i = 0; i < slice.length; i += 1) {
      const ev = slice[i]; const id = readProp(ev, 'id'); if (!nonEmptyString(id)) continue;
      forEachSafe(readProp(ev, 'refs'), (ref) => { if (typeof ref === 'string') addEdge(ref, id, 'source'); });
    }
    return { ok: true, range: { date: range.date, timeZone: range.timeZone, start: range.start, end: range.end }, nodes, edges };
  } catch { return failSlice(); }
}
