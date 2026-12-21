import test from 'node:test';
import assert from 'node:assert/strict';
import { readBodies, READ_BODIES_MAX_IDS, READ_BODIES_DEFAULT_MAXLEN, EPISTEMIC_KINDS } from '../../src/readbodies.js';

const OWNER = { viewer: 'owner', instanceId: 'i1' };
const GUEST = { viewer: 'guest', instanceId: 'i1' };
const PUB = { kind: 'public', id: null }; const OWN = { kind: 'owner', id: null }; const P1 = { kind: 'person', id: 'p1' };
const TS = '2026-12-15T00:00:00+08:00'; const HER = { kind: 'her', person_id: null };
const grant = (over = {}) => ({ viewer: 'owner', instanceId: 'i1', scopes: ['person:p1'], purpose: '看', expiresAt: 2000, ...over });
const OPT = { grants: [grant()], now: 1000 };
const ev = (id, over = {}) => ({ seq: 1, id, ts: TS, type: 'utterance', action: 'say', body: `b-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over });
const per = (id, over = {}) => ev(id, { audience: P1, source: { kind: 'person', person_id: 'p1' }, ...over });
const FAIL = { ok: false, items: null, missing: [] };
function revokedProxy(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function boom(keys) { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true, configurable: true }); return o; }
function makeEvents() {
  return [
    ev('e1', { refs: ['e2', 'e3', 'e4', 'e9', 'x', 5], inferred: true }),
    ev('e2', { audience: OWN, body: 'y'.repeat(2500), source: { kind: 'other', person_id: 'p9' } }),
    per('e3'),
    ev('e4', { type: 'heard', source: { kind: 'guest' } }),
    ev('e5', { body: 123, source: 'notobj', inferred: 'yes' }),
    ev('e6', { audience: OWN }),
  ];
}

test('readBodies：可见性、去重保序、missing 合流、字段白名单、epistemic', () => {
  const events = makeEvents();
  const r = readBodies(events, ['e1', 'e2', 'e3', 'e4', 'e1', 'e9', 5, '  '], OWNER);
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((i) => i.id), ['e1', 'e2', 'e4']); assert.deepEqual(r.missing, ['e3', 'e9']);
  const [e1, e2, e4] = r.items;
  assert.deepEqual(e1, { id: 'e1', body: 'b-e1', truncated: false, ts: TS, type: 'utterance', action: 'say', source: { kind: 'her', person_id: null }, refs: ['e2', 'e4'], epistemic: 'inference', diary: false });
  assert.notEqual(e1.source, events[0].source);
  assert.equal(e2.truncated, true); assert.equal(e2.body.length, 2000); assert.equal(e2.body, 'y'.repeat(2000)); assert.equal(e2.epistemic, 'relay');
  assert.equal(e4.epistemic, 'relay'); assert.equal(e4.body, 'b-e4');
  assert.deepEqual(Object.keys(e1), ['id', 'body', 'truncated', 'ts', 'type', 'action', 'source', 'refs', 'epistemic', 'diary']);
  assert.equal(/"(score|seq|problems)"/.test(JSON.stringify(r)), false);
  const g = readBodies(events, ['e1', 'e2', 'e3'], GUEST);
  assert.deepEqual(g.items.map((i) => i.id), ['e1']); assert.deepEqual(g.missing, ['e2', 'e3']);
  const gr = readBodies(events, ['e3'], OWNER, OPT);
  assert.equal(gr.items[0].epistemic, 'fact'); assert.equal(gr.items[0].source.kind, 'person');
  assert.deepEqual(readBodies(events, ['e3'], OWNER, { grants: [grant({ expiresAt: 1000 })], now: 1000 }), { ok: true, items: [], missing: ['e3'] });
  const e5 = readBodies(events, ['e5'], OWNER).items[0];
  assert.equal(e5.body, ''); assert.equal(e5.source, null); assert.equal(e5.epistemic, 'fact'); assert.equal(e5.id, 'e5');
  assert.equal(readBodies(events, ['e6'], OWNER).items[0].epistemic, 'fact');
  assert.equal(readBodies([events[3], ev('e4', { body: 'second' })], ['e4'], OWNER).items[0].body, 'b-e4');
  assert.deepEqual(readBodies(events, [' e1 ', '', 'e1'], OWNER).missing, [' e1 ']);
});

test('readBodies：截断与 maxLen、批量上限、坏输入、不可变性', () => {
  const a = readBodies([ev('long', { body: 'z'.repeat(100) })], ['long'], OWNER, { maxLen: 50 });
  assert.equal(a.items[0].truncated, true); assert.equal(a.items[0].body, 'z'.repeat(50));
  const b = readBodies([ev('b', { body: 'q'.repeat(2000) })], ['b'], OWNER);
  assert.equal(b.items[0].truncated, false); assert.equal(b.items[0].body.length, 2000);
  for (const bad of [0, -1, 1.5, '50', NaN, Infinity, null]) { const c = readBodies([ev('c', { body: 'q'.repeat(2001) })], ['c'], OWNER, { maxLen: bad }); assert.equal(c.items[0].truncated, true, String(bad)); assert.equal(c.items[0].body.length, 2000); }
  assert.deepEqual(readBodies(makeEvents(), Array.from({ length: 51 }, (_, i) => `x${i}`), OWNER), FAIL);
  const fifty = readBodies(makeEvents(), Array.from({ length: 50 }, (_, i) => `n${i}`), OWNER);
  assert.equal(fifty.ok, true); assert.equal(fifty.missing.length, 50); assert.deepEqual(fifty.items, []);
  assert.equal(readBodies(makeEvents(), [...Array.from({ length: 50 }, (_, i) => `n${i}`), 'n0'], OWNER).ok, true);
  for (const ids of [null, undefined, 'e1', 5, {}, revokedProxy()]) assert.deepEqual(readBodies(makeEvents(), ids, OWNER), FAIL);
  for (const bad of [null, {}, { viewer: 'owner' }, { viewer: 'owner', instanceId: '   ' }, { viewer: 'admin', instanceId: 'i1' }, 'owner', revokedProxy(OWNER), boom(['viewer'])]) {
    assert.deepEqual(readBodies(makeEvents(), ['e1'], bad), FAIL);
  }
  for (const bad of [null, 'x', 5, {}, revokedProxy()]) assert.deepEqual(readBodies(bad, ['e1'], OWNER), FAIL);
  assert.deepEqual(readBodies(new Array(2), ['e1'], OWNER), { ok: true, items: [], missing: ['e1'] });
  const boomArr = [ev('e1')]; Object.defineProperty(boomArr, 0, { get() { throw new Error('x'); }, enumerable: true });
  assert.deepEqual(readBodies(boomArr, ['e1'], OWNER), FAIL);
  const boomIds = ['e1']; Object.defineProperty(boomIds, 0, { get() { throw new Error('x'); }, enumerable: true });
  assert.deepEqual(readBodies(makeEvents(), boomIds, OWNER), FAIL);
  const be = { id: 'be', audience: PUB };
  for (const k of ['body', 'refs', 'source', 'inferred', 'ts', 'type', 'action']) Object.defineProperty(be, k, { get() { throw new Error('x'); }, enumerable: true });
  assert.deepEqual(readBodies([be], ['be'], OWNER).items[0], { id: 'be', body: '', truncated: false, ts: null, type: null, action: null, source: null, refs: [], epistemic: 'fact', diary: false });
  for (const o of [revokedProxy(), boom(['maxLen', 'grants', 'now']), 5, null]) assert.doesNotThrow(() => readBodies(makeEvents(), ['e1'], OWNER, o));
  assert.equal(readBodies(makeEvents(), ['e2'], OWNER, boom(['maxLen', 'grants', 'now'])).items[0].truncated, true);
  const events = deepFreeze(JSON.parse(JSON.stringify(makeEvents()))); const snap = JSON.stringify(events);
  const reader = deepFreeze({ viewer: 'owner', instanceId: 'i1' }); const frozenOpt = deepFreeze({ grants: [], now: 1, maxLen: 2000 });
  assert.doesNotThrow(() => readBodies(events, ['e1', 'e2'], reader, frozenOpt));
  assert.equal(JSON.stringify(events), snap);
  assert.deepEqual(readBodies(events, ['e1', 'e2'], reader, frozenOpt), readBodies(events, ['e1', 'e2'], reader, frozenOpt));
  assert.equal(READ_BODIES_MAX_IDS, 50); assert.equal(READ_BODIES_DEFAULT_MAXLEN, 2000);
  assert.deepEqual(EPISTEMIC_KINDS, ['fact', 'relay', 'inference']); assert.equal(Object.isFrozen(EPISTEMIC_KINDS), true);
});

test('R1 readBodies：diary 只读布尔按 isDiary（tags diary + 来源 her + audience owner）；tags 不泄、坏 getter 按 false', () => {
  const d = (id, over = {}) => ev(id, { type: 'think', action: 'think', source: HER, audience: OWN, tags: ['diary'], ...over });
  const events = [
    d('d1'), // 真日记
    d('d2', { tags: [] }), // 普通 think/她
    d('d3', { source: { kind: 'owner', person_id: null } }), // 来源不是她
    d('d4', { source: { kind: 'system', channel: 'sched' } }),
    d('d5', { audience: PUB }), // 公开不是 owner
    d('d6', { audience: P1 }),
    d('d7', { tags: ['diary', 'secret:top'] }), // 其他 tag 不外泄
    ev('d8', { type: 'think', action: 'think', source: HER, audience: OWN, tags: [] }),
  ];
  const r = readBodies(events, ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'], OWNER);
  assert.equal(r.ok, true);
  // d5 是 public audience（owner 可见但 isDiary=false → diary:false）；d6 是 person 私聊，对 owner 不可见 → missing。
  assert.deepEqual(r.items.map((x) => [x.id, x.diary]), [['d1', true], ['d2', false], ['d3', false], ['d4', false], ['d5', false], ['d7', true], ['d8', false]]);
  assert.deepEqual(r.missing, ['d6']);
  for (const x of r.items) { assert.equal(typeof x.diary, 'boolean'); assert.deepEqual(Object.keys(x), ['id', 'body', 'truncated', 'ts', 'type', 'action', 'source', 'refs', 'epistemic', 'diary']); }
  assert.ok(!JSON.stringify(r).includes('secret:top'));
  assert.ok(!JSON.stringify(r).includes('"tags"'));
  // 坏 tags getter：按 false，不拖垮整批。
  const bad = d('bad'); Object.defineProperty(bad, 'tags', { get() { throw new Error('boom'); }, enumerable: true });
  const rb = readBodies([bad, d('ok')], ['bad', 'ok'], OWNER);
  assert.equal(rb.ok, true);
  assert.deepEqual(rb.items.map((x) => [x.id, x.diary]), [['bad', false], ['ok', true]]);
  // 入参不被改。
  assert.deepEqual(events[0].tags, ['diary']);
});
