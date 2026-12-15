/** 第 2 层只读查询补卡：星图大数据量显示策略（完整授权统计 stats + 配额/稳定哈希选集 + 边选集）。纯函数、只读、永不抛、不改入参、不读时钟、无分数键；装饰星尘不计入真实节点。 */
import { createHash } from 'node:crypto';
import { readGraphSlice } from './catalogmap.js';
export const GRAPH_NODE_LIMIT = 300;
export const GRAPH_EDGE_LIMIT = 600;
export const GRAPH_QUOTAS = Object.freeze({ memory: 240, person: 40, entity: 20 });
export const DECORATION_NOT_NODE = true;
export const GRAPH_LIST_PATH = 'list';
const NODE_KINDS = ['memory', 'person', 'entity'];
const EDGE_KINDS = ['revision', 'contradiction', 'source'];
const isArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const readProp = (o, k) => { try { return o[k]; } catch { return undefined; } };
const isPlainObject = (v) => { if (v === null || typeof v !== 'object') return false; try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const nonNegInt = (v, f) => (Number.isInteger(v) && v >= 0 ? v : f);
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
/** 对完整授权切片 nodes/edges 计数（不是选集；未知 kind 不进；零值键也在）；坏输入 → 零值计数；永不抛。 */
export function summarizeGraph(slice) {
  const byKind = { memory: 0, person: 0, entity: 0 };
  const byEdgeKind = { revision: 0, contradiction: 0, source: 0 };
  try {
    const nodes = readProp(slice, 'nodes');
    if (isArray(nodes)) { const n = nodes.length; for (let i = 0; i < n; i += 1) { const kind = readProp(readProp(nodes, i), 'kind'); if (NODE_KINDS.includes(kind)) byKind[kind] += 1; } }
    const edges = readProp(slice, 'edges');
    if (isArray(edges)) { const n = edges.length; for (let i = 0; i < n; i += 1) { const kind = readProp(readProp(edges, i), 'kind'); if (EDGE_KINDS.includes(kind)) byEdgeKind[kind] += 1; } }
  } catch { /* 坏输入按已计部分 */ }
  return { totalNodes: byKind.memory + byKind.person + byKind.entity, totalEdges: byEdgeKind.revision + byEdgeKind.contradiction + byEdgeKind.source, byKind, byEdgeKind };
}
function quotasOf(options) {
  const q = { memory: GRAPH_QUOTAS.memory, person: GRAPH_QUOTAS.person, entity: GRAPH_QUOTAS.entity };
  const raw = optionOf(options, 'quotas');
  if (raw !== null && typeof raw === 'object') {
    q.memory = nonNegInt(readProp(raw, 'memory'), q.memory); q.person = nonNegInt(readProp(raw, 'person'), q.person); q.entity = nonNegInt(readProp(raw, 'entity'), q.entity);
  }
  return q;
}
/** 配额 + stableHash(id) 升序选集：person ≤40、entity ≤20、memory 基准 ≤240 并吃余量，总 ≤ nodeLimit；三类合并后统一按 hash(id) 升序（同 hash 以 id 升序）；未知 kind 忽略；truncated = nodes.length > 选中数。 */
export function selectGraphNodes(nodes, options = {}) {
  try {
    if (!isArray(nodes)) return { ok: false, nodes: null, truncated: false };
    const q = quotasOf(options); const nodeLimit = nonNegInt(optionOf(options, 'nodeLimit'), GRAPH_NODE_LIMIT);
    const buckets = { memory: [], person: [], entity: [] };
    let length = 0; try { length = nodes.length; } catch { return { ok: false, nodes: null, truncated: false }; }
    for (let i = 0; i < length; i += 1) {
      const node = readProp(nodes, i); const kind = readProp(node, 'kind');
      if (!NODE_KINDS.includes(kind)) continue;
      const id = readProp(node, 'id');
      buckets[kind].push({ node, hash: stableHash(id), sid: safeString(id), index: i });
    }
    for (const kind of NODE_KINDS) buckets[kind].sort(compareHash);
    const person = buckets.person.slice(0, q.person); const entity = buckets.entity.slice(0, q.entity);
    const unused = Math.max(0, q.person - person.length) + Math.max(0, q.entity - entity.length);
    const memCap = Math.max(0, Math.min(q.memory + unused, nodeLimit - person.length - entity.length));
    const selected = [...person, ...entity, ...buckets.memory.slice(0, memCap)].sort(compareHash);
    const out = [];
    for (let i = 0; i < selected.length; i += 1) { const copy = shallowCopy(selected[i].node); if (copy !== null) out.push(copy); }
    return { ok: true, nodes: out, truncated: length > out.length };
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
    const slice = readGraphSlice(events, reader, options);
    if (!slice || slice.ok !== true) return failDisplay();
    const stats = summarizeGraph(slice);
    const nodeSel = selectGraphNodes(slice.nodes); if (!nodeSel.ok) return failDisplay();
    const nodeSet = new Set(); for (let i = 0; i < nodeSel.nodes.length; i += 1) nodeSet.add(nodeSel.nodes[i].id);
    const edgeSel = selectGraphEdges(slice.edges, nodeSet); if (!edgeSel.ok) return failDisplay();
    return { ok: true, range: slice.range, stats, nodes: nodeSel.nodes, edges: edgeSel.edges,
      truncated: nodeSel.truncated || edgeSel.truncated,
      limits: { nodes: GRAPH_NODE_LIMIT, edges: GRAPH_EDGE_LIMIT, quotas: { memory: GRAPH_QUOTAS.memory, person: GRAPH_QUOTAS.person, entity: GRAPH_QUOTAS.entity } },
      listPath: GRAPH_LIST_PATH, decorationNotNode: DECORATION_NOT_NODE };
  } catch { return failDisplay(); }
}
