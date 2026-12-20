/** 第 2 层只读查询补卡：星图大数据量显示策略（完整授权统计 stats + 配额/稳定哈希选集 + 边选集）。纯函数、只读、永不抛、不改入参、不读时钟、无分数键；装饰星尘不计入真实节点。 */
import { createHash } from 'node:crypto';
import { readGraphSlice } from './catalogmap.js';
export const GRAPH_NODE_LIMIT = 300;
export const GRAPH_EDGE_LIMIT = 600;
export const GRAPH_QUOTAS = Object.freeze({ memory: 240, person: 40, entity: 20, milestone: 6 });
export const DECORATION_NOT_NODE = true;
export const GRAPH_LIST_PATH = 'list';
const NODE_KINDS = ['memory', 'person', 'entity', 'milestone']; const EDGE_KINDS = ['revision', 'contradiction', 'source'];
const isArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const readProp = (o, k) => { try { return o[k]; } catch { return undefined; } };
const isPlainObject = (v) => { if (v === null || typeof v !== 'object') return false; try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const nonNegInt = (v, f) => (Number.isInteger(v) && v >= 0 ? v : f);
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const optionOf = (o, k) => { try { if (o !== null && typeof o === 'object') return o[k]; } catch { return undefined; } return undefined; };
const safeString = (v) => { try { return String(v); } catch { return ''; } };
/** sha256(String(id)) 完整 64 位 hex；不可读（String 抛错）→ ''；永不抛。 */
export function stableHash(id) {
  try { return createHash('sha256').update(String(id)).digest('hex'); } catch { return ''; }
}
function shallowCopy(item) {
  try {
    if (!isPlainObject(item)) return null;
    const copy = {}; const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) Object.defineProperty(copy, keys[i], { value: item[keys[i]], enumerable: true, writable: true, configurable: true });
    return copy;
  } catch { return null; }
}
const compareHash = (a, b) => (a.hash !== b.hash ? (a.hash < b.hash ? -1 : 1) : a.sid !== b.sid ? (a.sid < b.sid ? -1 : 1) : a.index - b.index);
const zeroStats = () => ({ totalNodes: 0, totalEdges: 0, byKind: { memory: 0, person: 0, entity: 0, milestone: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 0 } });
/** 对完整授权切片 nodes/edges 计数（不是选集；未知 kind 不进；零值键也在）；坏输入/元素读抛 → 全零计数（fail-closed）；永不抛。 */
export function summarizeGraph(slice) {
  const byKind = { memory: 0, person: 0, entity: 0, milestone: 0 }; const byEdgeKind = { revision: 0, contradiction: 0, source: 0 };
  try {
    const nodes = slice === null || slice === undefined ? undefined : slice.nodes; const edges = slice === null || slice === undefined ? undefined : slice.edges;
    if (!isArray(nodes) || !isArray(edges)) return zeroStats();
    for (let i = 0; i < nodes.length; i += 1) { const kind = nodes[i] === null || nodes[i] === undefined ? undefined : nodes[i].kind; if (NODE_KINDS.includes(kind)) byKind[kind] += 1; }
    for (let i = 0; i < edges.length; i += 1) { const kind = edges[i] === null || edges[i] === undefined ? undefined : edges[i].kind; if (EDGE_KINDS.includes(kind)) byEdgeKind[kind] += 1; }
  } catch { return zeroStats(); }
  return { totalNodes: byKind.memory + byKind.person + byKind.entity + byKind.milestone, totalEdges: byEdgeKind.revision + byEdgeKind.contradiction + byEdgeKind.source, byKind, byEdgeKind };
}
function quotasOf(options) {
  const q = { memory: GRAPH_QUOTAS.memory, person: GRAPH_QUOTAS.person, entity: GRAPH_QUOTAS.entity, milestone: GRAPH_QUOTAS.milestone };
  const raw = optionOf(options, 'quotas');
  if (raw !== null && typeof raw === 'object') {
    q.memory = nonNegInt(readProp(raw, 'memory'), q.memory); q.person = nonNegInt(readProp(raw, 'person'), q.person); q.entity = nonNegInt(readProp(raw, 'entity'), q.entity); q.milestone = nonNegInt(readProp(raw, 'milestone'), q.milestone);
  }
  return q;
}
/** 配额 + stableHash(id) 升序选集：person/entity/milestone/memory 均受 nodeLimit 约束；memory 吃 person/entity 余量；milestone 独立配额（不吃余量）；缺 id/空白 id/非普通对象跳过；未知 kind 忽略；truncated = 有效候选数 > 输出数。 */
export function selectGraphNodes(nodes, options = {}) {
  try {
    if (!isArray(nodes)) return { ok: false, nodes: null, truncated: false };
    const q = quotasOf(options); const nodeLimit = nonNegInt(optionOf(options, 'nodeLimit'), GRAPH_NODE_LIMIT);
    const buckets = { memory: [], person: [], entity: [], milestone: [] }; let candidates = 0;
    let length = 0; try { length = nodes.length; } catch { return { ok: false, nodes: null, truncated: false }; }
    for (let i = 0; i < length; i += 1) {
      const node = readProp(nodes, i); if (!isPlainObject(node)) continue;
      const kind = readProp(node, 'kind'); if (!NODE_KINDS.includes(kind)) continue;
      const id = readProp(node, 'id'); if (!nonEmptyString(id)) continue;
      buckets[kind].push({ node, hash: stableHash(id), sid: safeString(id), index: i }); candidates += 1;
    }
    for (const kind of NODE_KINDS) buckets[kind].sort(compareHash);
    const person = buckets.person.slice(0, Math.min(q.person, nodeLimit));
    const entity = buckets.entity.slice(0, Math.min(q.entity, nodeLimit - person.length));
    const milestone = buckets.milestone.slice(0, Math.max(0, Math.min(q.milestone, nodeLimit - person.length - entity.length)));
    const unused = Math.max(0, q.person - person.length) + Math.max(0, q.entity - entity.length);
    const memCap = Math.max(0, Math.min(q.memory + unused, nodeLimit - person.length - entity.length - milestone.length));
    const selected = [...person, ...entity, ...milestone, ...buckets.memory.slice(0, memCap)].sort(compareHash);
    const out = [];
    for (let i = 0; i < selected.length; i += 1) { const copy = shallowCopy(selected[i].node); if (copy !== null) out.push(copy); }
    return { ok: true, nodes: out, truncated: candidates > out.length };
  } catch { return { ok: false, nodes: null, truncated: false }; }
}
/** 边选集：两端 from/to 都在 nodeIds（Set）里；按 stableHash(from+'|'+kind+'|'+to) 升序（同 hash 原序）；取前 edgeLimit 条（≤600）；新对象 {from,to,kind}；truncated = kept > edgeLimit。 */
export function selectGraphEdges(edges, nodeIds, options = {}) {
  try {
    if (!isArray(edges)) return { ok: false, edges: null, truncated: false };
    const edgeLimit = nonNegInt(optionOf(options, 'edgeLimit'), GRAPH_EDGE_LIMIT);
    let has;
    try {
      if (nodeIds instanceof Set) has = (v) => nodeIds.has(v);
      else if (isArray(nodeIds)) { const s = new Set(); const n = nodeIds.length; for (let i = 0; i < n; i += 1) s.add(readProp(nodeIds, i)); has = (v) => s.has(v); }
      else has = () => false;
    } catch { return { ok: false, edges: null, truncated: false }; }
    const rows = [];
    let length = 0; try { length = edges.length; } catch { return { ok: false, edges: null, truncated: false }; }
    for (let i = 0; i < length; i += 1) {
      const edge = readProp(edges, i); if (edge === null || typeof edge !== 'object') continue;
      const from = readProp(edge, 'from'); const to = readProp(edge, 'to'); const kind = readProp(edge, 'kind');
      let keep = false; try { keep = has(from) && has(to); } catch { keep = false; }
      if (!keep) continue;
      let key = ''; try { key = from + '|' + kind + '|' + to; } catch { key = ''; }
      rows.push({ edge: { from, to, kind }, hash: stableHash(key), index: i });
    }
    rows.sort((a, b) => (a.hash !== b.hash ? (a.hash < b.hash ? -1 : 1) : a.index - b.index));
    return { ok: true, edges: rows.slice(0, edgeLimit).map((r) => ({ from: r.edge.from, to: r.edge.to, kind: r.edge.kind })), truncated: rows.length > edgeLimit };
  } catch { return { ok: false, edges: null, truncated: false }; }
}
const failDisplay = () => ({ ok: false, range: null, stats: null, nodes: null, edges: null, truncated: false, limits: null, listPath: null, decorationNotNode: true });
/** 星图显示策略：完整授权切片 → stats 完整统计 → 配额/哈希选集 ≤300 节点 → 选中集内边 ≤600。永不抛。 */
export function readGraphDisplay(events, reader, options = {}) {
  try {
    const slice = readGraphSlice(events, reader, options, true);
    if (!slice || slice.ok !== true) return failDisplay();
    const stats = summarizeGraph(slice);
    const nodeSel = selectGraphNodes(slice.nodes); if (!nodeSel.ok) return failDisplay();
    const nodeSet = new Set(); for (let i = 0; i < nodeSel.nodes.length; i += 1) nodeSet.add(nodeSel.nodes[i].id);
    const edgeSel = selectGraphEdges(slice.edges, nodeSet); if (!edgeSel.ok) return failDisplay();
    // Hover links are not evidence edges. Do not expose unselected people or change source statistics.
    const selectedPeople = new Set(nodeSel.nodes.filter((n) => n.kind === 'person').map((n) => n.id));
    const personLinks = [];
    for (const n of nodeSel.nodes) {
      if (n.kind !== 'memory' || !Object.hasOwn(n, 'people')) continue;
      for (const to of n.people) {
        if (personLinks.length + edgeSel.edges.length >= GRAPH_EDGE_LIMIT) break;
        if (selectedPeople.has(to)) personLinks.push({ from: n.id, to });
      }
      delete n.people;
    }
    return { ok: true, range: slice.range, stats, nodes: nodeSel.nodes, edges: edgeSel.edges,
      ...(personLinks.length ? { personLinks } : {}),
      truncated: nodeSel.truncated || edgeSel.truncated,
      limits: { nodes: GRAPH_NODE_LIMIT, edges: GRAPH_EDGE_LIMIT, quotas: { memory: GRAPH_QUOTAS.memory, person: GRAPH_QUOTAS.person, entity: GRAPH_QUOTAS.entity, milestone: GRAPH_QUOTAS.milestone } },
      listPath: GRAPH_LIST_PATH, decorationNotNode: DECORATION_NOT_NODE };
  } catch { return failDisplay(); }
}
