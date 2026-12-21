import test from 'node:test';
import assert from 'node:assert/strict';
import { MILESTONE_KINDS, MILESTONE_KIND_LABELS, deriveMilestoneKinds, milestoneKindNodes } from '../../src/milestonekind.js';

const HER = { kind: 'her', person_id: null };
const PUB = { kind: 'public', id: null };
const OWN = { kind: 'owner', id: null };
const P1 = { kind: 'person', id: 'p1' };
function revokedProxy(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function ev(id, over = {}) {
  return { seq: 1, id, ts: '2026-12-10T00:00:00.000Z', type: 'utterance', action: 'say', body: `体-${id}`, source: HER, audience: PUB, refs: [], tags: [], ...over };
}
function delivery(tu, outcome, ts, over = {}) {
  return [
    ev(`${tu}:intent`, { type: 'speech-intent', ts, body: `说-${tu}`, turn_id: over.turn_id ?? 't1', tags: over.tags ?? [] }),
    ev(`${tu}:attempt`, { type: 'delivery-attempt', ts, body: over.attemptBody ?? `说-${tu}` }),
    ev(`${tu}:result`, { type: 'delivery-result', ts, body: `outcome:${outcome}` }),
  ];
}

test('常量、空/坏账本', () => {
  assert.deepEqual([...MILESTONE_KINDS], ['first-memory', 'first-reflection', 'first-promise', 'first-repair', 'first-proactive', 'first-person']);
  assert.equal(Object.isFrozen(MILESTONE_KINDS), true); assert.equal(Object.isFrozen(MILESTONE_KIND_LABELS), true);
  assert.deepEqual(MILESTONE_KINDS.map((k) => MILESTONE_KIND_LABELS[k]), ['第一条记忆', '第一次反思', '第一次承诺', '第一次和好', '第一次主动开口', '认识第一个人']);
  assert.deepEqual(deriveMilestoneKinds([]), { ok: true, items: [] });
  assert.deepEqual(milestoneKindNodes([]), []);
  for (const bad of [null, undefined, 7, 'x', {}, { length: 1 }, revokedProxy()]) {
    assert.deepEqual(deriveMilestoneKinds(bad), { ok: false, items: [] });
    assert.deepEqual(milestoneKindNodes(bad), []);
  }
});

test('六类各取一条：at/quote/refs/形状/中文 label；缺类不出现', () => {
  const events = [
    ...delivery('tu1', 'delivered', '2026-12-10T05:00:00.000Z'),
    ev('j1', { type: 'judgment', ts: '2026-12-10T01:00:00.000Z', body: '我记得湖' }),
    ev('r1', { tags: ['reflect'], ts: '2026-12-10T02:00:00.000Z', body: '我想了想' }),
    ev('p1', { tags: ['promise'], ts: '2026-12-10T03:00:00.000Z', body: '明天还来' }),
    ev('rp1', { type: 'repair-accepted', ts: '2026-12-10T04:00:00.000Z', body: '和好了' }),
    ev('pp1', { audience: P1, ts: '2026-12-10T06:00:00.000Z', body: '你好' }),
  ];
  const r = deriveMilestoneKinds(events);
  assert.equal(r.ok, true);
  assert.deepEqual(r.items, [
    { id: 'mk:first-memory', kind: 'first-memory', label: '第一条记忆', at: '2026-12-10T01:00:00.000Z', quote: '我记得湖', refs: ['j1'] },
    { id: 'mk:first-reflection', kind: 'first-reflection', label: '第一次反思', at: '2026-12-10T02:00:00.000Z', quote: '我想了想', refs: ['r1'] },
    { id: 'mk:first-promise', kind: 'first-promise', label: '第一次承诺', at: '2026-12-10T03:00:00.000Z', quote: '明天还来', refs: ['p1'] },
    { id: 'mk:first-repair', kind: 'first-repair', label: '第一次和好', at: '2026-12-10T04:00:00.000Z', quote: '和好了', refs: ['rp1'] },
    { id: 'mk:first-proactive', kind: 'first-proactive', label: '第一次主动开口', at: '2026-12-10T05:00:00.000Z', quote: '说-tu1', refs: ['tu1:intent', 'tu1:attempt', 'tu1:result'] },
    { id: 'mk:first-person', kind: 'first-person', label: '认识第一个人', at: '2026-12-10T06:00:00.000Z', quote: 'p1', refs: ['pp1'] },
  ]);
  for (const it of r.items) assert.deepEqual(Object.keys(it), ['id', 'kind', 'label', 'at', 'quote', 'refs']);
  assert.deepEqual(deriveMilestoneKinds([ev('x', { type: 'utterance', body: '普通的一句话' })]).items, []);
  assert.deepEqual(deriveMilestoneKinds([ev('x', { type: 'judgment-revised' })]).items, []);
});

test('同类多条取最早（ts 升序、同 ts 账本序）、quote 截 200、promise===true', () => {
  const long = '长'.repeat(250);
  const events = [
    ev('late', { type: 'judgment', ts: '2026-12-11T00:00:00.000Z', body: '晚' }),
    ev('tie1', { type: 'judgment', ts: '2026-12-10T00:00:00.000Z', body: long }),
    ev('tie2', { type: 'judgment', ts: '2026-12-10T00:00:00.000Z', body: '后' }),
    ev('earlier', { type: 'judgment', ts: '2026-12-09T00:00:00.000Z', body: '早' }),
    ev('pm', { promise: true, ts: '2026-12-10T00:00:00.000Z', body: '算数' }),
  ];
  const r = deriveMilestoneKinds(events);
  assert.equal(r.items.find((i) => i.kind === 'first-memory').refs[0], 'earlier');
  assert.equal(r.items.find((i) => i.kind === 'first-promise').refs[0], 'pm');
  const tie = deriveMilestoneKinds(events.filter((e) => e.id === 'tie1' || e.id === 'tie2')).items;
  assert.equal(tie.length, 1); assert.deepEqual(tie[0].refs, ['tie1']);
  assert.equal(tie[0].quote.length, 200); assert.equal(tie[0].quote, long.slice(0, 200));
});

test('diary 排除、坏事件跳过、allowedScopes/filter 过滤', () => {
  const diaryEv = ev('d1', { type: 'judgment', tags: ['diary'], audience: OWN, body: '日记里的判断' });
  assert.deepEqual(deriveMilestoneKinds([diaryEv]).items, []);
  const boom = { get ts() { throw new Error('x'); } };
  const bad = [null, 'x', 7, { id: 'badts', ts: 'nope', type: 'judgment' }, boom, ev('ok', { type: 'repair-accepted', body: '好' })];
  assert.deepEqual(deriveMilestoneKinds(bad).items.map((i) => i.kind), ['first-repair']);
  const hidden = ev('hj', { type: 'judgment', audience: P1, ts: '2026-12-09T00:00:00.000Z', body: '私聊里的判断' });
  const pubJ = ev('pj', { type: 'judgment', audience: PUB, ts: '2026-12-10T00:00:00.000Z', body: '公开' });
  const ownJ = ev('oj', { type: 'judgment', audience: OWN, ts: '2026-12-11T00:00:00.000Z', body: '给主人' });
  assert.deepEqual(deriveMilestoneKinds([hidden, pubJ, ownJ], { allowedScopes: ['owner'] }).items.map((i) => i.refs[0]), ['oj']);
  assert.deepEqual(deriveMilestoneKinds([hidden, pubJ, ownJ], { allowedScopes: ['owner', 'public'] }).items.map((i) => i.refs[0]), ['pj']);
  assert.deepEqual(deriveMilestoneKinds([hidden], { allowedScopes: ['owner'] }).items, []);
  assert.deepEqual(deriveMilestoneKinds([pubJ, ownJ], { filter: (e) => e.id !== 'pj' }).items.map((i) => i.refs[0]), ['oj']);
  assert.deepEqual(deriveMilestoneKinds([pubJ], { filter: () => { throw new Error('x'); } }).items, []);
  assert.doesNotThrow(() => deriveMilestoneKinds([pubJ], revokedProxy()));
  assert.doesNotThrow(() => deriveMilestoneKinds([pubJ], { get allowedScopes() { throw new Error('x'); } }));
});

test('first-proactive：只认 delivered 的主动投递（intent 不含 reply、turn_id≠tools）', () => {
  const noPro = [
    ...delivery('reply1', 'delivered', '2026-12-09T00:00:00.000Z', { tags: ['reply'] }),
    ...delivery('tool1', 'delivered', '2026-12-09T01:00:00.000Z', { turn_id: 'tools' }),
    ...delivery('unk1', 'delivery_unknown', '2026-12-09T02:00:00.000Z'),
    ...delivery('fail1', 'blocked_by_platform', '2026-12-09T03:00:00.000Z'),
    ev('missing:attempt', { type: 'delivery-attempt', ts: '2026-12-09T04:00:00.000Z' }),
  ];
  assert.equal(deriveMilestoneKinds(noPro).items.some((i) => i.kind === 'first-proactive'), false);
  const events = [
    ...noPro,
    ...delivery('late1', 'delivered', '2026-12-10T04:00:00.000Z', { attemptBody: '后说' }),
    ...delivery('first1', 'delivered', '2026-12-10T03:00:00.000Z', { attemptBody: '先说的' }),
  ];
  const got = deriveMilestoneKinds(events).items.filter((i) => i.kind === 'first-proactive');
  assert.equal(got.length, 1);
  assert.deepEqual(got[0], { id: 'mk:first-proactive', kind: 'first-proactive', label: '第一次主动开口', at: '2026-12-10T03:00:00.000Z', quote: '先说的', refs: ['first1:intent', 'first1:attempt', 'first1:result'] });
});

test('first-person：最早 person 事件、三种来源、opts.names', () => {
  const events = [
    ev('a1', { ts: '2026-12-10T02:00:00.000Z', audience: { kind: 'person', id: 'p2' } }),
    ev('s1', { ts: '2026-12-10T01:00:00.000Z', source: { kind: 'other', person_id: 'p1' } }),
    ev('sd1', { ts: '2026-12-09T00:00:00.000Z', sender: { id: 'p3' } }),
    ev('her1', { ts: '2026-12-08T00:00:00.000Z', source: { kind: 'her', person_id: 'p9' } }),
  ];
  const r = deriveMilestoneKinds(events);
  assert.deepEqual(r.items, [{ id: 'mk:first-person', kind: 'first-person', label: '认识第一个人', at: '2026-12-09T00:00:00.000Z', quote: 'p3', refs: ['sd1'] }]);
  assert.equal(deriveMilestoneKinds(events, { names: { p3: '阿三' } }).items[0].quote, '阿三');
  assert.equal(deriveMilestoneKinds(events.slice(0, 2)).items[0].quote, 'p1');
  assert.equal(deriveMilestoneKinds(events.slice(0, 1)).items[0].quote, 'p2');
  assert.deepEqual(deriveMilestoneKinds([events[3]]).items, []);
});

test('排序、milestoneKindNodes 金环节点、不改入参/冻结', () => {
  const events = [
    ev('p1', { audience: P1, ts: '2026-12-10T00:00:00.000Z' }),
    ev('j1', { type: 'judgment', ts: '2026-12-10T00:00:00.000Z' }),
    ev('r1', { tags: ['reflect'], ts: '2026-12-09T00:00:00.000Z' }),
  ];
  const snap = JSON.stringify(events); const frozen = deepFreeze(JSON.parse(snap));
  const r = deriveMilestoneKinds(frozen);
  assert.deepEqual(r.items.map((i) => i.kind), ['first-reflection', 'first-memory', 'first-person']);
  assert.equal(JSON.stringify(events), snap);
  const nodes = milestoneKindNodes(frozen);
  assert.deepEqual(nodes.map((n) => n.id), ['milestone:first-reflection', 'milestone:first-memory', 'milestone:first-person']);
  for (const n of nodes) {
    assert.equal(n.kind, 'milestone'); assert.equal(n.ring, true);
    assert.equal(n.milestoneKind, n.id.slice('milestone:'.length));
    assert.equal(typeof n.at, 'string'); assert.equal(Array.isArray(n.refs), true);
    assert.equal(n.quote, n.body); assert.equal(typeof n.label, 'string');
  }
  assert.notEqual(nodes[0].refs, r.items[0].refs);
});
