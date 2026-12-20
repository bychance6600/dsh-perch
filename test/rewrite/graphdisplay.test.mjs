import test from 'node:test';
import assert from 'node:assert/strict';
import { stableHash, summarizeGraph, selectGraphNodes, selectGraphEdges, readGraphDisplay, GRAPH_NODE_LIMIT, GRAPH_EDGE_LIMIT, GRAPH_QUOTAS, DECORATION_NOT_NODE, GRAPH_LIST_PATH } from '../../src/graphdisplay.js';
const OWNER = { viewer: 'owner', instanceId: 'i1' }; const HER = { kind: 'her', person_id: null }; const PUB = { kind: 'public', id: null };
const ZERO = { totalNodes: 0, totalEdges: 0, byKind: { memory: 0, person: 0, entity: 0, milestone: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 0 } };
const FAIL_DISPLAY = { ok: false, range: null, stats: null, nodes: null, edges: null, truncated: false, limits: null, listPath: null, decorationNotNode: true };
function revokedProxy(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function ev(id, over = {}) { return { seq: 1, id, ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say', body: `b-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over }; }
const cmp = (a, b) => { const ha = stableHash(a), hb = stableHash(b); return ha < hb ? -1 : ha > hb ? 1 : a < b ? -1 : a > b ? 1 : 0; };
const sortIds = (ids) => ids.slice().sort(cmp);
const mk = (k, n) => Array.from({ length: n }, (_, i) => ({ id: k === 'memory' ? `m${i}` : k === 'person' ? `person:p${i}` : `entity:e${i}`, kind: k }));
const nodesOf = () => [...mk('memory', 260), ...mk('person', 50), ...mk('entity', 25)];
const opts = { date: '2026-12-15', timeZone: 'UTC' };
test('常量、stableHash、summarizeGraph', () => {
  assert.equal(GRAPH_NODE_LIMIT, 300); assert.equal(GRAPH_EDGE_LIMIT, 600); assert.equal(DECORATION_NOT_NODE, true); assert.equal(GRAPH_LIST_PATH, 'list');
  assert.deepEqual(GRAPH_QUOTAS, { memory: 240, person: 40, entity: 20, milestone: 6 }); assert.equal(Object.isFrozen(GRAPH_QUOTAS), true);
  const hx = stableHash('x');
  assert.match(hx, /^[0-9a-f]{64}$/); assert.equal(hx.length, 64); assert.equal(stableHash('x'), hx); assert.notEqual(hx, stableHash('y'));
  for (const bad of [undefined, null, 7, {}, revokedProxy(), Symbol('s')]) assert.doesNotThrow(() => stableHash(bad));
  function boomString() { return { toString() { throw new Error('boom'); } }; }
  assert.equal(stableHash(boomString()), ''); assert.equal(stableHash(revokedProxy()), ''); assert.match(stableHash(Symbol('s')), /^[0-9a-f]{64}$/);
  const nodes = [{ kind: 'memory' }, { kind: 'memory' }, { kind: 'memory' }, { kind: 'person' }, { kind: 'person' }, { kind: 'entity' }, { kind: 'milestone' }, { kind: 'milestone' }, { kind: 'stardust' }, null];
  const edges = [{ kind: 'revision' }, { kind: 'revision' }, { kind: 'contradiction' }, { kind: 'source' }, { kind: 'source' }, { kind: 'source' }, { kind: 'other' }];
  assert.deepEqual(summarizeGraph({ nodes, edges }), { totalNodes: 8, totalEdges: 6, byKind: { memory: 3, person: 2, entity: 1, milestone: 2 }, byEdgeKind: { revision: 2, contradiction: 1, source: 3 } });
  for (const bad of [null, undefined, 7, 'x', [], revokedProxy(), new Array(3), { get nodes() { throw new Error('x'); }, edges: 1 }, { nodes: revokedProxy(nodes), edges: revokedProxy(edges) }, { nodes: [revokedProxy({ kind: 'memory' })], edges: [] }, { nodes: [{ get kind() { throw new Error('x'); } }], edges: [] }]) assert.deepEqual(summarizeGraph(bad), ZERO);
});
test('selectGraphNodes：配额、余量给 memory、stableHash 升序、截断、坏输入', () => {
  const all = nodesOf(); const snap = JSON.stringify(all); const r = selectGraphNodes(all);
  assert.equal(r.ok, true); assert.equal(r.truncated, true); assert.equal(r.nodes.length, 300);
  const ids = r.nodes.map((n) => n.id); const hs = ids.map(stableHash);
  assert.deepEqual(hs, hs.slice().sort());
  const of = (k) => r.nodes.filter((n) => n.kind === k).map((n) => n.id);
  assert.deepEqual(of('person'), sortIds(mk('person', 50).map((n) => n.id)).slice(0, 40)); assert.equal(of('person').length, 40);
  assert.deepEqual(of('entity'), sortIds(mk('entity', 25).map((n) => n.id)).slice(0, 20)); assert.equal(of('entity').length, 20);
  assert.deepEqual(of('memory'), sortIds(mk('memory', 260).map((n) => n.id)).slice(0, 240)); assert.equal(of('memory').length, 240);
  const byId = new Map(all.map((n) => [n.id, n])); for (const n of r.nodes) assert.notEqual(n, byId.get(n.id));
  assert.equal(JSON.stringify(all), snap); assert.deepEqual(selectGraphNodes(all), r);
  const few = [...mk('memory', 300), ...mk('person', 10), ...mk('entity', 5)]; const r2 = selectGraphNodes(few);
  assert.equal(r2.nodes.length, 300); assert.equal(r2.truncated, true);
  assert.equal(r2.nodes.filter((n) => n.kind === 'memory').length, 285); assert.equal(r2.nodes.filter((n) => n.kind === 'person').length, 10); assert.equal(r2.nodes.filter((n) => n.kind === 'entity').length, 5);
  const r3 = selectGraphNodes([...few.slice(0, 50), ...few.slice(300)]);
  assert.equal(r3.nodes.length, 65); assert.equal(r3.truncated, false);
  const r4 = selectGraphNodes([{ id: 'a', kind: 'memory' }, { id: 'stardust', kind: 'decoration' }, null, { id: 'b', kind: 'entity' }, { kind: 'memory' }, { id: '', kind: 'memory' }, { id: 5, kind: 'memory' }, new Date()]);
  assert.deepEqual(r4.nodes, sortIds(['a', 'b']).map((id) => ({ id, kind: id === 'a' ? 'memory' : 'entity' }))); assert.equal(r4.truncated, false);
  const r5 = selectGraphNodes(all, { nodeLimit: 100 }); assert.equal(r5.nodes.length, 100); assert.equal(r5.nodes.filter((n) => n.kind === 'memory').length, 40);
  const r5b = selectGraphNodes([...mk('person', 50), ...mk('entity', 25)], { nodeLimit: 50 }); assert.equal(r5b.nodes.length, 50); assert.equal(r5b.nodes.filter((n) => n.kind === 'person').length, 40); assert.equal(r5b.nodes.filter((n) => n.kind === 'entity').length, 10); assert.equal(r5b.truncated, true);
  const r6 = selectGraphNodes(all, { quotas: { memory: 5, person: 2, entity: 1 } }); assert.equal(r6.nodes.filter((n) => n.kind === 'memory').length, 5);
  for (const bad of [null, undefined, 7, 'x', {}, revokedProxy(), { length: 1 }]) assert.deepEqual(selectGraphNodes(bad), { ok: false, nodes: null, truncated: false });
  assert.doesNotThrow(() => selectGraphNodes(all, revokedProxy())); assert.doesNotThrow(() => selectGraphNodes(all, { get quotas() { throw new Error('x'); }, get nodeLimit() { throw new Error('x'); } }));
  const sparse = new Array(2); sparse[1] = { id: 'm', kind: 'memory' }; assert.equal(selectGraphNodes(sparse).nodes.length, 1);
  assert.deepEqual(selectGraphNodes(deepFreeze(JSON.parse(JSON.stringify(all)))), r);
});
test('selectGraphEdges：两端都在选中集、hash 稳定排序、上限 600、坏输入', () => {
  const nodeIds = new Set(mk('memory', 40).map((n) => n.id)); const edges = [];
  for (let i = 0; i < 40; i += 1) for (let j = i + 1; j < 40 && edges.length < 650; j += 1) edges.push({ from: `m${i}`, to: `m${j}`, kind: 'source', extra: 'x' });
  edges.push({ from: 'm0', to: 'zz', kind: 'source' }); edges.push({ from: 'm0', to: 'm1', kind: 'source' });
  const snap = JSON.stringify(edges); const r = selectGraphEdges(edges, nodeIds);
  assert.equal(r.ok, true); assert.equal(r.edges.length, 600); assert.equal(r.truncated, true);
  const keys = r.edges.map((e) => stableHash(e.from + '|' + e.kind + '|' + e.to)); assert.deepEqual(keys, keys.slice().sort());
  assert.equal(r.edges.every((e) => nodeIds.has(e.from) && nodeIds.has(e.to)), true); assert.deepEqual(Object.keys(r.edges[0]), ['from', 'to', 'kind']);
  assert.equal(r.edges.every((e) => !('extra' in e)), true); assert.equal(JSON.stringify(edges), snap);
  const small = selectGraphEdges(edges.slice(0, 3), nodeIds); assert.equal(small.edges.length, 3); assert.equal(small.truncated, false); assert.equal(small.edges.every((e) => e !== edges[0]), true);
  assert.deepEqual(selectGraphEdges(edges.slice(0, 2), new Set()), { ok: true, edges: [], truncated: false });
  const fewOpt = selectGraphEdges(edges, nodeIds, { edgeLimit: 2 }); assert.equal(fewOpt.edges.length, 2); assert.equal(fewOpt.truncated, true);
  for (const bad of [null, undefined, 7, 'x', {}, revokedProxy(), { length: 1 }]) assert.deepEqual(selectGraphEdges(bad, nodeIds), { ok: false, edges: null, truncated: false });
  const sparse = new Array(2); sparse[1] = { from: 'm0', to: 'm1', kind: 'source' }; assert.equal(selectGraphEdges(sparse, nodeIds).edges.length, 1);
  assert.doesNotThrow(() => selectGraphEdges(edges, revokedProxy())); assert.doesNotThrow(() => selectGraphEdges(edges, nodeIds, revokedProxy()));
});
test('readGraphDisplay：完整授权统计、选中集内边、限制/列表/装饰、失败形状、不可变', () => {
  const events = [
    ev('e1', { ts: '2026-12-15T00:00:00.000Z', refs: ['e2'] }),
    ev('e2', { ts: '2026-12-15T01:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }),
    ev('im', { ts: '2026-12-15T02:00:00.000Z', tags: ['impression', 'impression:p1'], refs: ['e1'], body: 'imp' }),
    ev('r', { ts: '2026-12-15T03:00:00.000Z', type: 'revise', action: 'revise', refs: ['e1'], body: 'rev' }),
    ev('e3', { ts: '2026-12-15T04:00:00.000Z', tags: ['contradicts'], refs: ['e1'], body: 'contra' }),
    ev('t2', { ts: '2026-12-16T00:00:00.000Z', tags: ['contradicts'], refs: ['e1'] }),
    ev('hid', { ts: '2026-12-15T05:00:00.000Z', audience: { kind: 'person', id: 'p9' }, source: { kind: 'guest', person_id: 'p9' }, tags: ['contradicts'], refs: ['e1'] }),
  ];
  const before = JSON.stringify(events); const d = readGraphDisplay(events, OWNER, opts);
  assert.equal(d.ok, true); assert.equal(d.range.date, '2026-12-15'); assert.equal(d.range.timeZone, 'UTC');
  assert.deepEqual(d.stats, { totalNodes: 7, totalEdges: 6, byKind: { memory: 5, person: 1, entity: 1, milestone: 0 }, byEdgeKind: { revision: 1, contradiction: 1, source: 4 } });
  assert.equal(d.nodes.length, 7); assert.equal(d.truncated, false);
  const nodeSet = new Set(d.nodes.map((n) => n.id)); assert.equal(d.edges.every((e) => nodeSet.has(e.from) && nodeSet.has(e.to)), true);
  assert.deepEqual(d.limits, { nodes: 300, edges: 600, quotas: { memory: 240, person: 40, entity: 20, milestone: 6 } }); assert.notEqual(d.limits.quotas, GRAPH_QUOTAS);
  assert.equal(d.listPath, 'list'); assert.equal(d.decorationNotNode, true); assert.equal(JSON.stringify(events), before);
  assert.deepEqual(readGraphDisplay(events, OWNER, opts), d); assert.equal(/"(seq|score|weight|confidence|rank)"/.test(JSON.stringify(d)), false);
  for (const r of [null, {}, { viewer: 'owner' }, { viewer: 'owner', instanceId: ' ' }, { viewer: 'admin', instanceId: 'i1' }, revokedProxy(OWNER)]) assert.deepEqual(readGraphDisplay(events, r, opts), FAIL_DISPLAY);
  assert.deepEqual(readGraphDisplay(events, OWNER, { date: 'bad' }), FAIL_DISPLAY); assert.deepEqual(readGraphDisplay(events, OWNER, { date: '2026-02-30' }), FAIL_DISPLAY);
  assert.deepEqual(readGraphDisplay(events, OWNER, { date: '2026-12-15', timeZone: 'Mars/Olympus' }), FAIL_DISPLAY); assert.deepEqual(readGraphDisplay(events, OWNER, {}), FAIL_DISPLAY);
  assert.deepEqual(readGraphDisplay('x', OWNER, opts), FAIL_DISPLAY); assert.deepEqual(readGraphDisplay(revokedProxy(events), OWNER, opts), FAIL_DISPLAY);
  for (const bad of [null, 5, 'x', revokedProxy()]) assert.doesNotThrow(() => readGraphDisplay(events, OWNER, bad));
  assert.doesNotThrow(() => readGraphDisplay(events, OWNER, { get date() { throw new Error('x'); } }));
  const boomEv = { get audience() { throw new Error('x'); } }; assert.equal(readGraphDisplay([boomEv], OWNER, opts).ok, true);
  const frozen = deepFreeze(JSON.parse(before)); const frozenOpts = deepFreeze({ date: '2026-12-15', timeZone: 'UTC' });
  assert.deepEqual(readGraphDisplay(frozen, deepFreeze({ viewer: 'owner', instanceId: 'i1' }), frozenOpts), d); assert.equal(JSON.stringify(frozen), before);
});
test('readGraphDisplay：335 节点截断与完整 stats、600 边截断、时间轴不洗牌', () => {
  const many = []; for (let i = 0; i < 335; i += 1) many.push(ev(`e${i}`, { ts: '2026-12-15T01:00:00.000Z' }));
  const d = readGraphDisplay(many, OWNER, opts);
  assert.equal(d.ok, true); assert.equal(d.truncated, true); assert.deepEqual(d.stats.byKind, { memory: 335, person: 0, entity: 0, milestone: 0 }); assert.equal(d.stats.totalNodes, 335);
  assert.equal(d.nodes.length, 300); assert.equal(d.nodes.every((n) => n.kind === 'memory'), true);
  assert.deepEqual(d.nodes.map((n) => n.id), sortIds(many.map((e) => e.id)).slice(0, 300));
  const edgeEvents = []; for (let i = 0; i < 40; i += 1) { const refs = []; for (let j = 0; j < i; j += 1) refs.push(`k${j}`); edgeEvents.push(ev(`k${i}`, { ts: '2026-12-15T02:00:00.000Z', refs })); }
  const ed = readGraphDisplay(edgeEvents, OWNER, opts);
  assert.equal(ed.ok, true); assert.equal(ed.stats.totalEdges, 780); assert.equal(ed.stats.byEdgeKind.source, 780); assert.equal(ed.nodes.length, 40);
  assert.equal(ed.edges.length, 600); assert.equal(ed.truncated, true);
  const ekeys = ed.edges.map((e) => stableHash(e.from + '|' + e.kind + '|' + e.to)); assert.deepEqual(ekeys, ekeys.slice().sort());
  const idSet = new Set(ed.nodes.map((n) => n.id)); assert.equal(ed.edges.every((e) => idSet.has(e.from) && idSet.has(e.to)), true);
  const base = []; for (let i = 0; i < 5; i += 1) base.push(ev(`b${i}`, { ts: '2026-12-14T01:00:00.000Z' }));
  const added = [ev('a1', { ts: '2026-12-15T01:00:00.000Z' }), ev('a2', { ts: '2026-12-15T02:00:00.000Z' })];
  const d14 = readGraphDisplay(base, OWNER, { date: '2026-12-14', timeZone: 'UTC' }); const d15 = readGraphDisplay([...base, ...added], OWNER, opts);
  const i14 = d14.nodes.map((n) => n.id); const i15 = d15.nodes.map((n) => n.id);
  assert.deepEqual(i14, sortIds(['b0', 'b1', 'b2', 'b3', 'b4'])); assert.deepEqual(i15, sortIds(['b0', 'b1', 'b2', 'b3', 'b4', 'a1', 'a2']));
  assert.deepEqual(i15.filter((id) => id.startsWith('b')), i14); assert.equal(d14.truncated, false); assert.equal(d15.truncated, false);
});
test('milestone 桶：独立配额 6、不占 memory 余量、nodeLimit 限制、ring/milestoneKind 保留', () => {
  const ms = (n) => Array.from({ length: n }, (_, i) => ({ id: `milestone:k-${i}`, kind: 'milestone', ring: true, milestoneKind: 'first-memory' }));
  const all = [...mk('memory', 260), ...mk('person', 50), ...mk('entity', 25), ...ms(10)];
  const r = selectGraphNodes(all); const of = (x, k) => x.nodes.filter((n) => n.kind === k);
  assert.equal(r.ok, true); assert.equal(r.nodes.length, 300); assert.equal(r.truncated, true);
  assert.equal(of(r, 'person').length, 40); assert.equal(of(r, 'entity').length, 20); assert.equal(of(r, 'memory').length, 234);
  assert.deepEqual(of(r, 'milestone').map((n) => n.id), sortIds(ms(10).map((n) => n.id)).slice(0, 6));
  for (const n of of(r, 'milestone')) { assert.equal(n.ring, true); assert.equal(n.milestoneKind, 'first-memory'); }
  const lim = selectGraphNodes(all, { nodeLimit: 100 });
  assert.equal(lim.nodes.length, 100); assert.equal(of(lim, 'milestone').length, 6); assert.equal(of(lim, 'memory').length, 34);
  const tiny = selectGraphNodes([...ms(10), ...mk('memory', 10)], { nodeLimit: 5 });
  assert.equal(tiny.nodes.length, 5); assert.equal(of(tiny, 'milestone').length, 5);
  const ind = selectGraphNodes([...mk('memory', 260), ...ms(10)], { quotas: { milestone: 2 } });
  assert.equal(of(ind, 'milestone').length, 2); assert.equal(of(ind, 'memory').length, 260);
  const spare = selectGraphNodes([...mk('memory', 300), ...ms(10)]);
  assert.equal(of(spare, 'memory').length, 294); assert.equal(of(spare, 'milestone').length, 6); assert.equal(spare.truncated, true);
});
test('readGraphDisplay：milestone 节点与金环进入节点集、不新造边、统计含 milestone', () => {
  const events = [
    ev('j1', { ts: '2026-12-15T01:00:00.000Z', type: 'judgment', action: null, body: '第一条判断' }),
    ev('e2', { ts: '2026-12-15T02:00:00.000Z' }),
    ev('hid', { ts: '2026-12-15T00:30:00.000Z', type: 'judgment', audience: { kind: 'person', id: 'p9' }, source: { kind: 'guest', person_id: 'p9' }, body: '不可见判断' }),
  ];
  const d = readGraphDisplay(events, OWNER, opts);
  assert.equal(d.ok, true);
  const m = d.nodes.filter((n) => n.kind === 'milestone');
  assert.equal(m.length, 1);
  assert.equal(m[0].id, 'milestone:first-memory'); assert.equal(m[0].ring, true); assert.equal(m[0].milestoneKind, 'first-memory');
  assert.equal(m[0].quote, '第一条判断'); assert.deepEqual(m[0].refs, ['j1']);
  assert.deepEqual(d.stats.byKind, { memory: 2, person: 0, entity: 0, milestone: 1 });
  assert.equal(d.stats.totalNodes, 3); assert.equal(d.edges.length, 0);
});

test('悬停关联只取可见的已入选两端，不改变证据统计和上限', () => {
  const source = { kind: 'her', person_id: 'p1' };
  const events = deepFreeze([
    ev('m', { source }),
    ev('later', { source, ts: '2026-12-16T00:00:00Z' }),
    ev('hidden', { source: { kind: 'guest', person_id: 'p1' }, audience: { kind: 'person', id: 'p1' } }),
    ev('journal', { source, tags: ['diary'], audience: { kind: 'owner' } }),
  ]);
  const d = readGraphDisplay(events, OWNER, opts);
  assert.deepEqual(d.personLinks, [{ from: 'm', to: 'person:p1' }]);
  assert.equal(d.stats.totalEdges, 0); assert.deepEqual(d.edges, []);
  assert.ok(d.nodes.every((n) => !Object.hasOwn(n, 'people')));
  const many = Array.from({ length: 60 }, (_, i) => ev('m' + i, { source: { kind: 'her', person_id: 'p' + i } }));
  const sampled = readGraphDisplay(many, OWNER, opts);
  const ids = new Set(sampled.nodes.map((n) => n.id));
  assert.equal(sampled.personLinks.length, 40);
  assert.ok(sampled.personLinks.every((l) => ids.has(l.from) && ids.has(l.to)));
  const dense = Array.from({ length: 40 }, (_, i) => ev('k' + i, { source, refs: Array.from({ length: i }, (_, j) => 'k' + j) }));
  const full = readGraphDisplay(dense, OWNER, opts);
  assert.equal(full.edges.length, 600); assert.equal(full.personLinks, undefined);
  const partial = readGraphDisplay(dense.slice(0, 35), OWNER, opts);
  assert.equal(partial.edges.length, 595); assert.equal(partial.personLinks.length, 5);
});
