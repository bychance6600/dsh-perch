import test from 'node:test';
import assert from 'node:assert/strict';
import { readCatalog, resolveCatalogRef, readGraphSlice } from '../../src/catalogmap.js';

const OWNER = { viewer: 'owner', instanceId: 'i1' };
const PUB = { kind: 'public', id: null }; const OWN = { kind: 'owner', id: null };
const P1 = { kind: 'person', id: 'p1' }; const HER = { kind: 'her', person_id: null };
const FAIL_CATALOG = { ok: false, people: null, aliases: null, impressions: null, self: null };
const FAIL_REF = { ok: false, kind: null, id: null, entry: null };
const FAIL_SLICE = { ok: false, range: null, nodes: null, edges: null };
const GRANT_NOW = 1000;
function ev(id, seq, over = {}) {
  return { seq, id, ts: '2026-12-14T00:00:00.000Z', type: 'utterance', action: 'say', body: `b-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over };
}
function revokedProxy(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function catalogEvents() {
  return [
    ev('e1', 1, { ts: '2026-12-13T00:00:00.000Z' }),
    ev('p1a', 2, { ts: '2026-12-14T01:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }),
    ev('h1', 3, { ts: '2026-12-14T02:00:00.000Z', audience: P1, source: { kind: 'person', person_id: 'p1' } }),
    ev('im1', 4, { ts: '2026-12-14T03:00:00.000Z', tags: ['impression', 'impression:p1'], refs: ['e1', 'h1'], body: 'imp' }),
    ev('st1', 5, { ts: '2026-12-14T04:00:00.000Z', tags: ['self-statement'], refs: ['e1'], body: 'stmt' }),
    ev('b1', 6, { ts: '2026-12-14T05:00:00.000Z', type: 'refusal', body: 'no' }),
    ev('m1', 7, { ts: '2026-12-14T06:00:00.000Z', tags: ['milestone'], body: 'grow' }),
    ev('al1', 8, { ts: '2026-12-14T07:00:00.000Z', type: 'entity-alias-confirmed', body: JSON.stringify({ alias: 'p1别名', canonical: 'p1' }) }),
    ev('p1b', 9, { ts: '2026-12-14T08:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }),
  ];
}
function sliceEvents() {
  return [
    ev('e1', 1, { ts: '2026-12-14T00:00:00.000Z' }),
    ev('r1', 2, { ts: '2026-12-15T00:00:00.000Z', type: 'revise', action: 'revise', audience: OWN, refs: ['e1'], body: 'rev' }),
    ev('e3', 3, { ts: '2026-12-15T01:00:00.000Z', tags: ['contradicts'], refs: ['e1'], body: 'contra' }),
    ev('e4', 4, { ts: '2026-12-16T00:00:00.000Z' }),
    ev('h1', 5, { ts: '2026-12-15T02:00:00.000Z', audience: P1, source: { kind: 'guest', person_id: 'p1' } }),
  ];
}

test('readCatalog + resolveCatalogRef：目录字段裁剪、可见 refs 过滤、六类引用解析', () => {
  const events = catalogEvents();
  const cat = readCatalog(events, OWNER);
  assert.equal(cat.ok, true);
  assert.deepEqual(cat.people, [{ personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' }]);
  assert.equal('lastSeq' in cat.people[0], false);
  assert.deepEqual(cat.aliases, { 'p1别名': 'p1' });
  assert.equal(cat.impressions.length, 1);
  const imp = cat.impressions[0];
  assert.deepEqual(imp, { id: 'im1', ts: '2026-12-14T03:00:00.000Z', subject: 'p1', body: 'imp', refs: ['e1'], status: 'stated' });
  assert.equal('seq' in imp, false);
  assert.deepEqual(cat.self.statements, [{ id: 'st1', ts: '2026-12-14T04:00:00.000Z', body: 'stmt', refs: ['e1'], status: 'stated' }]);
  assert.deepEqual(cat.self.boundaries, [{ id: 'b1', ts: '2026-12-14T05:00:00.000Z', body: 'no', refs: [] }]);
  assert.deepEqual(cat.self.milestones, [{ id: 'm1', ts: '2026-12-14T06:00:00.000Z', body: 'grow', refs: [] }]);
  for (const it of [...cat.impressions, ...cat.self.statements, ...cat.self.boundaries, ...cat.self.milestones]) {
    assert.equal(/"(seq|reason|why|problems|aliases|alias|score)"/.test(JSON.stringify(it)), false);
    assert.equal(Object.keys(it).includes('seq'), false);
  }
  assert.deepEqual(resolveCatalogRef(cat, 'p1'), { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' } });
  assert.deepEqual(resolveCatalogRef(cat, 'p1别名'), { ok: true, kind: 'alias', id: 'p1', entry: { alias: 'p1别名', canonical: 'p1' } });
  assert.deepEqual(resolveCatalogRef(cat, 'im1'), { ok: true, kind: 'impression', id: 'im1', entry: imp });
  assert.deepEqual(resolveCatalogRef(cat, 'st1'), { ok: true, kind: 'statement', id: 'st1', entry: cat.self.statements[0] });
  assert.deepEqual(resolveCatalogRef(cat, 'b1'), { ok: true, kind: 'boundary', id: 'b1', entry: cat.self.boundaries[0] });
  assert.deepEqual(resolveCatalogRef(cat, 'm1'), { ok: true, kind: 'milestone', id: 'm1', entry: cat.self.milestones[0] });
  assert.notEqual(resolveCatalogRef(cat, 'st1').entry, cat.self.statements[0]); // 新对象
  assert.deepEqual(resolveCatalogRef(cat, 'nope'), FAIL_REF);
  assert.deepEqual(readCatalog(events, null), FAIL_CATALOG);
  assert.deepEqual(readCatalog(events, { viewer: 'owner', instanceId: '   ' }), FAIL_CATALOG);
  assert.deepEqual(readCatalog(events, { viewer: 'admin', instanceId: 'i1' }), FAIL_CATALOG);
  assert.deepEqual(readCatalog('x', OWNER), FAIL_CATALOG);
  assert.deepEqual(readCatalog({ length: 1 }, OWNER), FAIL_CATALOG);
  const boom = [ev('x', 1)];
  Object.defineProperty(boom, 0, { get() { throw new Error('boom'); }, enumerable: true, configurable: true });
  assert.deepEqual(readCatalog(boom, OWNER), FAIL_CATALOG);
  const guest = readCatalog(events, { viewer: 'guest', instanceId: 'i2' });
  assert.equal(guest.ok, true); assert.deepEqual(guest.impressions[0].refs, ['e1']);
  for (const c of [null, 7, 'x', [], revokedProxy(), { people: [{ get personId() { throw new Error('x'); } }], aliases: null, impressions: 'x', self: 5 }]) assert.deepEqual(resolveCatalogRef(c, 'p1'), FAIL_REF);
  for (const r of [null, 7, '', '  ', {}, revokedProxy()]) assert.deepEqual(resolveCatalogRef(cat, r), FAIL_REF);
  assert.doesNotThrow(() => resolveCatalogRef(undefined, undefined));
});

test('核心199：readCatalog 的 idList 不含 diary id，引用日记的 refs 被剔除、正常 ref 保留', () => {
  const events = [
    ev('e1', 1),
    ev('d1', 2, { type: 'think', action: 'think', tags: ['diary'], audience: OWN }),
    ev('im1', 3, { tags: ['impression', 'impression:p1'], refs: ['e1', 'd1'], body: 'imp' }),
    ev('st1', 4, { tags: ['self-statement'], refs: ['e1', 'd1'], body: 'stmt' }),
  ];
  const cat = readCatalog(events, OWNER);
  assert.equal(cat.ok, true);
  assert.deepEqual(cat.impressions.map((i) => [i.id, i.refs]), [['im1', ['e1']]]);
  assert.deepEqual(cat.self.statements.map((i) => [i.id, i.refs]), [['st1', ['e1']]]);
});

test('readGraphSlice：可见事件截至日切片、memory 节点、改口/矛盾/出处边', () => {
  const events = sliceEvents();
  const r = readGraphSlice(events, OWNER, { date: '2026-12-15', timeZone: 'UTC' });
  assert.deepEqual(r, {
    ok: true,
    range: { date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' },
    nodes: [
      { id: 'e1', kind: 'memory', ts: '2026-12-14T00:00:00.000Z', type: 'utterance', action: 'say' },
      { id: 'r1', kind: 'memory', ts: '2026-12-15T00:00:00.000Z', type: 'revise', action: 'revise' },
      { id: 'e3', kind: 'memory', ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say' },
    ],
    edges: [
      { from: 'e1', to: 'r1', kind: 'revision' },
      { from: 'e1', to: 'e3', kind: 'contradiction' },
      { from: 'e1', to: 'r1', kind: 'source' },
      { from: 'e1', to: 'e3', kind: 'source' },
    ],
  });
  assert.equal(/"(seq|reason|problems|aliases|alias|score)"/.test(JSON.stringify(r)), false);
  const granted = readGraphSlice(events, OWNER, {
    date: '2026-12-15', timeZone: 'UTC', now: GRANT_NOW,
    grants: [{ viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: 'x', expiresAt: GRANT_NOW + 1000 }],
  });
  assert.equal(granted.ok, true);
  assert.deepEqual(granted.nodes.map((n) => n.id), ['e1', 'r1', 'e3', 'h1', 'person:p1', 'milestone:first-person']);
  assert.deepEqual(granted.nodes[4], { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: '2026-12-15T02:00:00.000Z' });
  assert.deepEqual(granted.nodes[5], { id: 'milestone:first-person', kind: 'milestone', label: '认识第一个人', quote: 'p1', body: 'p1', at: '2026-12-15T02:00:00.000Z', refs: ['h1'], milestoneKind: 'first-person', ring: true });
  assert.deepEqual(granted.edges, r.edges);
  const expired = readGraphSlice(events, OWNER, { date: '2026-12-15', now: GRANT_NOW, grants: [{ viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: 'x', expiresAt: GRANT_NOW }] });
  assert.deepEqual(expired.nodes.map((n) => n.id), ['e1', 'r1', 'e3']);
  const hiddenExtra = [
    ev('hx1', 6, { ts: '2026-12-15T03:00:00.000Z', audience: P1, source: { kind: 'guest', person_id: 'p9' }, tags: ['contradicts'], refs: ['e1'], body: 'x' }),
    ev('hx2', 7, { ts: '2026-12-15T04:00:00.000Z', audience: { kind: 'group', id: 'g1' }, refs: ['e3'] }),
  ];
  assert.deepEqual(readGraphSlice([...events, ...hiddenExtra], OWNER, { date: '2026-12-15', timeZone: 'UTC' }), r);
  assert.deepEqual(readGraphSlice([events[0], events[1], events[2], events[3]], OWNER, { date: '2026-12-15', timeZone: 'UTC' }), r);
  assert.deepEqual(readGraphSlice(events, null, { date: '2026-12-15' }), FAIL_SLICE);
  assert.deepEqual(readGraphSlice(events, OWNER, { date: '2026-02-30' }), FAIL_SLICE);
  assert.deepEqual(readGraphSlice(events, OWNER, {}), FAIL_SLICE);
  assert.deepEqual(readGraphSlice(events, OWNER, { date: '2026-12-15', timeZone: 'Mars/Olympus' }), FAIL_SLICE);
  assert.deepEqual(readGraphSlice({ length: 2 }, OWNER, { date: '2026-12-15' }), FAIL_SLICE);
});

test('readGraphSlice：person 节点、同 id 去重、边端点必须在节点集合、边去重', () => {
  const pEv = ev('pe', 1, { ts: '2026-12-15T01:00:00.000Z', source: { kind: 'her', person_id: 'p2' } });
  const imEv = ev('im2', 2, { ts: '2026-12-15T02:00:00.000Z', tags: ['impression', 'impression:p2'], refs: ['pe', 'pe'], body: 'imp' });
  const dup = ev('e1', 3, { ts: '2026-12-15T03:00:00.000Z', refs: ['pe'] });
  const dup2 = ev('e1', 4, { ts: '2026-12-15T04:00:00.000Z', refs: ['pe'] });
  const vr = ev('vr', 5, { ts: '2026-12-15T05:00:00.000Z', refs: ['hx'] });
  const r2 = ev('r2', 6, { ts: '2026-12-15T06:00:00.000Z', type: 'revise', refs: ['e4'], body: 'rev' });
  const hx = ev('hx', 7, { ts: '2026-12-15T01:30:00.000Z', audience: P1, source: { kind: 'guest', person_id: 'p9' } });
  const e4 = ev('e4', 8, { ts: '2026-12-16T00:00:00.000Z' });
  const r = readGraphSlice([pEv, imEv, dup, dup2, vr, r2, hx, e4], OWNER, { date: '2026-12-15' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.nodes.map((n) => n.id), ['pe', 'im2', 'e1', 'vr', 'r2', 'person:p2', 'entity:im2']);
  assert.deepEqual(r.nodes[5], { id: 'person:p2', personId: 'p2', kind: 'person', lastTs: '2026-12-15T01:00:00.000Z' });
  assert.deepEqual(r.nodes[6], { id: 'entity:im2', ref: 'im2', ts: '2026-12-15T02:00:00.000Z', subject: 'p2', body: 'imp', refs: ['pe', 'pe'], status: 'stated', kind: 'entity' });
  assert.equal('seq' in r.nodes[6], false);
  assert.deepEqual(r.edges, [{ from: 'pe', to: 'im2', kind: 'source' }, { from: 'pe', to: 'e1', kind: 'source' }]);
  assert.equal(r.edges.some((e) => e.from === 'hx' || e.to === 'hx' || e.from === 'e4' || e.to === 'e4'), false);
  assert.equal('lastSeq' in r.nodes[5], false);
});

test('catalogmap：深冻结 / 坏输入 / 不抛 / 不改入参 / 两次一致 / 无分数键', () => {
  const events = catalogEvents();
  const frozen = deepFreeze(JSON.parse(JSON.stringify(events)));
  const snapshot = JSON.parse(JSON.stringify(frozen));
  const frozenSlice = deepFreeze(JSON.parse(JSON.stringify(sliceEvents())));
  const frozenReader = Object.freeze({ viewer: 'owner', instanceId: 'i1' });
  assert.doesNotThrow(() => readCatalog(frozen, frozenReader));
  assert.doesNotThrow(() => readGraphSlice(frozenSlice, frozenReader, Object.freeze({ date: '2026-12-15', timeZone: 'UTC' })));
  assert.deepEqual(frozen, snapshot);
  assert.deepEqual(frozenSlice, sliceEvents());
  const before = JSON.stringify(events);
  const a = readCatalog(events, OWNER); const b = readCatalog(events, OWNER);
  assert.deepEqual(a, b);
  assert.deepEqual(readGraphSlice(sliceEvents(), OWNER, { date: '2026-12-15' }), readGraphSlice(sliceEvents(), OWNER, { date: '2026-12-15' }));
  assert.equal(JSON.stringify(events), before);
  assert.equal(/"(score|weight|confidence|rank)"/.test(JSON.stringify(a) + JSON.stringify(readGraphSlice(sliceEvents(), OWNER, { date: '2026-12-15' }))), false);
  const bad = [null, undefined, 0, 1, 'x', true, [], [null], new Array(3), revokedProxy()];
  for (const x of bad) {
    assert.doesNotThrow(() => readCatalog(x, OWNER));
    assert.doesNotThrow(() => readCatalog(events, x));
    assert.doesNotThrow(() => readGraphSlice(x, OWNER, { date: '2026-12-15' }));
    assert.doesNotThrow(() => readGraphSlice(events, x, { date: '2026-12-15' }));
    assert.doesNotThrow(() => resolveCatalogRef(x, 'p1'));
    if (x !== null && typeof x === 'object') assert.doesNotThrow(() => readCatalog(events, OWNER, x));
  }
  const boomEv = { get audience() { throw new Error('boom'); }, get ts() { throw new Error('boom'); } };
  assert.doesNotThrow(() => readCatalog([boomEv], OWNER));
  assert.doesNotThrow(() => readGraphSlice([boomEv], OWNER, { date: '2026-12-15' }));
  const boomOpts = { get grants() { throw new Error('x'); }, get date() { throw new Error('x'); }, get timeZone() { throw new Error('x'); } };
  assert.doesNotThrow(() => readCatalog(events, OWNER, boomOpts));
  assert.doesNotThrow(() => readGraphSlice(events, OWNER, boomOpts));
  const revoked = revokedProxy();
  assert.doesNotThrow(() => readGraphSlice(events, OWNER, revoked));
  assert.deepEqual(readGraphSlice([revoked], OWNER, { date: '2026-12-15' }).ok, true);
});
test('readGraphSlice：milestone 节点只从同一可见切片派生（≤6、ring:true、不连边）', () => {
  const events = [
    ev('j1', 1, { ts: '2026-12-15T01:00:00.000Z', type: 'judgment', action: null, body: '第一条判断' }),
    ev('rp', 2, { ts: '2026-12-15T02:00:00.000Z', type: 'repair-accepted', action: null, body: '和好' }),
    ev('hid', 3, { ts: '2026-12-15T00:30:00.000Z', type: 'judgment', audience: P1, source: { kind: 'guest', person_id: 'p1' }, body: '看不见的判断' }),
    ev('d1', 4, { ts: '2026-12-15T00:10:00.000Z', type: 'judgment', tags: ['diary'], audience: OWN, body: '日记判断' }),
  ];
  const r = readGraphSlice(events, OWNER, { date: '2026-12-15', timeZone: 'UTC' });
  assert.equal(r.ok, true);
  const ms = r.nodes.filter((n) => n.kind === 'milestone');
  assert.deepEqual(ms.map((n) => n.id), ['milestone:first-memory', 'milestone:first-repair']);
  assert.deepEqual(ms[0].refs, ['j1']); assert.equal(ms[0].quote, '第一条判断'); assert.equal(ms[0].ring, true); assert.equal(ms[0].milestoneKind, 'first-memory');
  assert.equal(r.edges.some((e) => String(e.from).startsWith('milestone:') || String(e.to).startsWith('milestone:')), false);
  assert.equal(readGraphSlice([], OWNER, { date: '2026-12-15', timeZone: 'UTC' }).nodes.length, 0);
});
