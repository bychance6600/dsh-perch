import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/groupstate.js';
const { groupState, groupCards, mergeGroupCards } = mod;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); } });
const throwingProps = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const G = { kind: 'group', id: '100' };
const ev = (id, ts, extra = {}) => ({ audience: { ...G }, id, ts, ...extra });
const base = () => [
  ev('m1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A' }, body: '早' }),
  ev('m2', '2026-12-15T10:01:00Z', { source: { kind: 'her' }, body: '早呀' }),
  ev('m3', '2026-12-15T10:02:00Z', { source: { kind: 'guest', person_id: 'p2' }, body: '在吗', addressedTo: ['self'], replyIds: ['m2'] }),
  ev('m4', '2026-12-15T10:03:00Z', { source: { kind: 'her' }, body: '在' }),
  ev('x1', '2026-12-15T10:04:00Z', { audience: { kind: 'group', id: '200' }, source: { kind: 'guest', person_id: 'p3' }, body: '别群' }),
];
const ids = (r) => r.messages.map((m) => m.id);

test('groupState：群筛选/消息映射/时间排序/speakers/topic/aiStreak/limit/坏输入', () => {
  const events = base();
  const s = groupState(events, '100');
  assert.equal(s.ok, true); assert.equal(s.groupId, '100');
  assert.deepEqual(ids(s), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(s.messages.map((m) => m.sender), ['p1', 'her', 'p2', 'her']);
  assert.deepEqual(s.messages.map((m) => m.text), ['早', '早呀', '在吗', '在']);
  assert.deepEqual(s.messages.map((m) => m.ts), events.slice(0, 4).map((e) => e.ts));
  assert.deepEqual(s.messages[2].addressedTo, ['self']);
  assert.equal(s.messages[2].replyTo, 'm2'); assert.equal(s.messages[0].replyTo, null);
  assert.deepEqual(s.messages[0].addressedTo, []);
  for (const m of s.messages) assert.deepEqual(Object.keys(m).sort(), ['addressedTo', 'id', 'replyTo', 'sender', 'text', 'ts']);
  assert.equal(s.topic, null);
  assert.deepEqual(s.speakers, [{ personId: 'p2', lastTs: '2026-12-15T10:02:00Z' }, { personId: 'p1', lastTs: '2026-12-15T10:00:00Z' }]);
  assert.equal(s.lastSpokeAt, '2026-12-15T10:03:00Z'); assert.equal(s.aiStreak, 1);
  assert.deepEqual(ids(groupState(events, '100', { limit: 2 })), ['m3', 'm4']);
  assert.deepEqual(ids(groupState(events, '100', { limit: 1 })), ['m4']);
  for (const lim of [0, -1, 1.5, '2', null, NaN, Infinity]) assert.deepEqual(ids(groupState(events, '100', { limit: lim })), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(ids(groupState([...events].reverse(), '100')), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(ids(groupState(events, '200')), ['x1']);
  assert.equal(groupState(events, '200').messages[0].sender, 'p3');
  const num = ev('n1', '2026-12-15T10:00:00Z', { audience: { kind: 'group', id: 100 }, source: { kind: 'guest', person_id: 'p1' } });
  assert.equal(groupState([num], '100').ok, true);
  const failKeys = ['ok', 'groupId', 'messages', 'topic', 'speakers', 'lastSpokeAt', 'aiStreak'];
  for (const bad of [null, undefined, 'x', {}, 0, revoked(), badProxy()]) {
    const r = groupState(bad, '100');
    assert.deepEqual(Object.keys(r), failKeys);
    assert.equal(r.ok, false);
    for (const k of failKeys.slice(1)) assert.equal(r[k], null);
  }
  for (const gid of ['', '  ', null, undefined, 0, {}, [], revoked()]) {
    const r = groupState(events, gid);
    assert.equal(r.ok, false); assert.equal(r.messages, null); assert.equal(r.speakers, null); assert.equal(r.groupId, null);
  }
  assert.deepEqual(groupState([], '100'), { ok: true, groupId: '100', messages: [], topic: null, speakers: [], lastSpokeAt: null, aiStreak: 0 });
});
test('groupState：topic 只取结构化 / 发送者回退 / 点名回复回退 / seq 排序 / aiStreak 重置', () => {
  const top = [
    ev('t1', '2026-12-15T11:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, topic: '第一', body: 'a' }),
    ev('t2', '2026-12-15T11:01:00Z', { source: { kind: 'guest', person_id: 'p1' }, meta: { topic: '第二' }, body: 'b' }),
    ev('t3', '2026-12-15T11:02:00Z', { source: { kind: 'guest', person_id: 'p1' }, topic: '   ', meta: { topic: '第三' }, body: 'c' }),
  ];
  assert.equal(groupState(top, '100').topic, '第三');
  assert.equal(groupState([ev('t4', '2026-12-15T11:03:00Z', { source: { kind: 'guest', person_id: 'p1' }, body: '话题：正文猜的' })], '100').topic, null);

  const se = [
    ev('s1', '2026-12-15T12:00:00Z', { source: { kind: 'guest' }, body: 'hi' }),
    ev('s2', '2026-12-15T12:01:00Z', { source: { kind: 'her' }, body: 'x' }),
    ev('s3', '2026-12-15T12:02:00Z', { source: {}, body: 'y' }),
  ];
  const sr = groupState(se, '100');
  assert.deepEqual(sr.messages.map((m) => m.sender), ['guest', 'her', null]);
  assert.deepEqual(sr.speakers, [{ personId: 'guest', lastTs: '2026-12-15T12:00:00Z' }]);
  assert.equal(sr.aiStreak, 0);

  const a1 = groupState([ev('a1', '2026-12-15T13:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, addressedTo: ['u1', 'u2', 'u1', '', 7], mentions: ['zzz'], replyIds: ['', 'm2', 'm9'], body: 't' })], '100').messages[0];
  assert.deepEqual(a1.addressedTo, ['u1', 'u2']); assert.equal(a1.replyTo, 'm2');
  const a2 = groupState([ev('a2', '2026-12-15T13:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, mentions: ['x', 'x', 'y'], replyTo: 'r0' })], '100').messages[0];
  assert.deepEqual(a2.addressedTo, ['x', 'y']); assert.equal(a2.replyTo, 'r0');

  const seq = [[3, 'q3'], [1, 'q1'], [2, 'q2']].map(([n, id]) => ev(id, undefined, { seq: n, source: { kind: 'guest', person_id: 'p1' } }));
  assert.deepEqual(ids(groupState(seq, '100')), ['q1', 'q2', 'q3']);
  const orig = ['o1', 'o2', 'o3'].map((id) => ev(id, undefined, { source: { kind: 'guest', person_id: 'p1' } }));
  assert.deepEqual(ids(groupState(orig, '100')), ['o1', 'o2', 'o3']);
  const her = (n) => ev(`h${n}`, `2026-12-15T13:0${n}:00Z`, { source: { kind: 'her' } });
  const guest = ev('g1', '2026-12-15T13:03:00Z', { source: { kind: 'guest', person_id: 'p1' } });
  const st = groupState([her(0), her(1), guest, her(4), her(5)], '100');
  assert.equal(st.aiStreak, 2); assert.equal(st.lastSpokeAt, '2026-12-15T13:05:00Z');
  assert.equal(groupState([ev('g2', '2026-12-15T13:00:00Z', { source: { kind: 'guest', person_id: 'p1' } })], '100').lastSpokeAt, null);
});

test('groupCards：非她归并、最后非空、排序、坏输入', () => {
  const events = [
    ev('c1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A', card: '组内名', role: 'admin' }, body: 'a' }),
    ev('c2', '2026-12-15T10:01:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A2' }, body: 'b' }),
    ev('c3', '2026-12-15T10:02:00Z', { source: { kind: 'guest', person_id: 'p2', nickname: '小B' }, body: 'c' }),
    ev('c4', '2026-12-15T10:03:00Z', { source: { kind: 'her', person_id: 'p1', nickname: '不应入' }, body: 'd' }),
    ev('c5', '2026-12-15T10:04:00Z', { audience: { kind: 'group', id: '200' }, source: { kind: 'guest', person_id: 'p1', nickname: '别群' }, body: 'e' }),
    ev('c6', '2026-12-15T10:05:00Z', { source: { kind: 'guest', nickname: '无号' }, body: 'f' }),
    ev('c7', '2026-12-15T10:06:00Z', { source: { kind: 'guest', person_id: 'p3' }, nickname: '顶层B', role: 'member', body: 'g' }),
  ];
  const r = groupCards(events, '100');
  assert.equal(r.ok, true);
  assert.deepEqual(r.cards, [
    { personId: 'p1', nickname: '小A2', card: '组内名', role: 'admin' },
    { personId: 'p2', nickname: '小B', card: null, role: null },
    { personId: 'p3', nickname: '顶层B', card: null, role: 'member' },
  ]);
  for (const c of r.cards) assert.deepEqual(Object.keys(c).sort(), ['card', 'nickname', 'personId', 'role']);
  assert.deepEqual(groupCards([], '100'), { ok: true, cards: [] });
  for (const bad of [null, undefined, 'x', {}, 0, revoked(), badProxy()]) assert.deepEqual(groupCards(bad, '100'), { ok: false, cards: null });
  for (const gid of ['', '  ', null, 0, [], {}]) assert.deepEqual(groupCards(events, gid), { ok: false, cards: null });
  const snap = JSON.stringify(events); groupCards(events, '100'); assert.equal(JSON.stringify(events), snap);
});

test('mergeGroupCards：命中写 groupCards[groupId]、未命中浅拷贝、旧群保留、不改入参、坏项跳过', () => {
  const cards = [
    { personId: 'p1', nickname: '小A2', card: '组内名', role: 'admin' },
    { personId: 'p2', nickname: '小B', card: null, role: null },
    { bad: 1 }, null, { personId: '' },
  ];
  const people = [
    { personId: 'p1', lastTs: 'x', groupCards: { '200': { nickname: '旧' }, keep: 1 } },
    { personId: 'p9' }, { personId: 'p2' }, { personId: '' }, null, 'x',
  ];
  const snap = JSON.stringify(people);
  const r = mergeGroupCards(people, '100', cards);
  assert.equal(r.ok, true);
  assert.deepEqual(r.people.map((p) => p.personId), ['p1', 'p9', 'p2']);
  assert.deepEqual(r.people[0].groupCards['100'], { nickname: '小A2', card: '组内名', role: 'admin' });
  assert.deepEqual(r.people[0].groupCards['200'], { nickname: '旧' });
  assert.equal(r.people[0].groupCards.keep, 1); assert.equal(r.people[0].lastTs, 'x');
  assert.equal('groupCards' in r.people[1], false); assert.deepEqual(r.people[1], { personId: 'p9' });
  assert.deepEqual(r.people[2].groupCards, { '100': { nickname: '小B', card: null, role: null } });
  assert.notEqual(r.people[0], people[0]); assert.notEqual(r.people[0].groupCards, people[0].groupCards);
  assert.equal(JSON.stringify(people), snap);
  const r2 = mergeGroupCards([{ personId: 'p1' }], 'g', [{ personId: 'p1', nickname: 'a' }, { personId: 'p1', nickname: 'b', card: 'c', role: 'r' }]);
  assert.deepEqual(r2.people[0].groupCards, { g: { nickname: 'b', card: 'c', role: 'r' } });
  for (const [pp, gg, cc] of [[null, '100', cards], [people, null, cards], [people, '100', null], [people, '', cards], [people, '  ', cards], [revoked(), '100', cards]]) {
    assert.deepEqual(mergeGroupCards(pp, gg, cc), { ok: false, people: null });
  }
  const r3 = mergeGroupCards([{ personId: 'p1' }], '100', []);
  assert.equal(r3.ok, true); assert.equal('groupCards' in r3.people[0], false);
});

test('纯函数：深冻结不抛、getter 抛错/稀疏/撤销 Proxy 不抛、不改入参、两次一致、无 score', () => {
  const frozen = deepFreeze(base());
  const snap = JSON.stringify(frozen);
  const s1 = groupState(frozen, '100');
  assert.equal(s1.ok, true);
  assert.deepEqual(s1, groupState(frozen, '100')); assert.notEqual(s1, groupState(frozen, '100'));
  assert.deepEqual(ids(groupState(frozen, '100', deepFreeze({ limit: 2 }))), ['m3', 'm4']);
  assert.deepEqual(ids(s1), ['m1', 'm2', 'm3', 'm4']);
  const cards = groupCards(frozen, '100'); assert.equal(cards.ok, true);
  const ppl = deepFreeze([{ personId: 'p1', lastTs: 'x' }]);
  const merged = mergeGroupCards(ppl, '100', deepFreeze(cards.cards));
  assert.equal(merged.ok, true);
  assert.equal(merged.people[0].groupCards['100'].nickname, '小A');
  assert.equal(JSON.stringify(frozen), snap);
  assert.equal(JSON.stringify(ppl), '[{"personId":"p1","lastTs":"x"}]');

  const badEv = throwingProps('audience', 'source', 'body', 'ts', 'topic', 'id');
  const throwSource = { audience: { kind: 'group', id: '100' }, source: throwingProps('kind', 'person_id'), body: 'x', ts: '2026-12-15T10:00:00Z' };
  const sparse = []; sparse[2] = ev('m1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, body: '早' });
  for (const arr of [[revoked(), badProxy(), null, badEv, throwSource], sparse, [], [revoked(), undefined, 1, 'x']]) {
    assert.equal(groupState(arr, '100').ok, true);
    assert.equal(groupCards(arr, '100').ok, true);
    assert.equal(mergeGroupCards(arr, '100', arr).ok, true);
    assert.equal(typeof groupState(arr, '100', badProxy()).ok, 'boolean');
  }
  assert.deepEqual(ids(groupState(sparse, '100')), ['m1']);
  const badArr = new Proxy([], { get() { throw new Error('boom'); } });
  assert.equal(groupState(badArr, '100').ok, false);
  assert.equal(groupCards(badArr, '100').ok, false);
  assert.equal(mergeGroupCards(badArr, '100', []).ok, false);
  const arrGetterThrow = [ev('g1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, body: 'a' })];
  Object.defineProperty(arrGetterThrow, 0, { get() { throw new Error('boom'); }, enumerable: true });
  assert.equal(groupState(arrGetterThrow, '100').ok, true);
  assert.equal(ids(groupState(arrGetterThrow, '100')).length, 0);

  const src = readFileSync(new URL('../../src/groupstate.js', import.meta.url), 'utf8');
  assert.equal(/\bscore\b/i.test(src), false);
  for (const out of [s1, cards, merged, groupState([], '100')]) for (const k of Object.keys(out)) assert.equal(/score/i.test(k), false);
  assert.deepEqual(Object.keys(mod).sort(), ['groupCards', 'groupState', 'mergeGroupCards']);
});
test('r1：ts 输出不转串 / 混合排序全序 / merge 读抛 fail-closed', () => {
  const n = groupState([{ audience: { kind: 'group', id: '100' }, source: { kind: 'her' }, ts: 1700000000000 }], '100');
  assert.equal(n.ok, true); assert.equal(n.messages[0].ts, null); assert.equal(n.lastSpokeAt, null);
  const ge = (pid, ts) => ({ audience: { kind: 'group', id: '100' }, source: { kind: 'guest', person_id: pid }, ts });
  const sp = groupState([ge('p1', 1700000000000), ge('p2', 1700000000001)], '100');
  assert.deepEqual(sp.messages.map((m) => m.sender), ['p1', 'p2']); assert.deepEqual(sp.speakers, [{ personId: 'p1', lastTs: null }, { personId: 'p2', lastTs: null }]);
  const mixed = [ev('late', '2026-12-15T14:02:00Z', { source: { kind: 'guest', person_id: 'p1' } }), ev('none', 'not-a-time', { source: { kind: 'guest', person_id: 'p1' } }), ev('early', '2026-12-15T14:00:00Z', { source: { kind: 'guest', person_id: 'p1' } })];
  assert.deepEqual(ids(groupState(mixed, '100')), ['early', 'late', 'none']);
  const p = { personId: 'p1' }; Object.defineProperty(p, 'name', { enumerable: true, get() { throw new Error('boom'); } });
  assert.deepEqual(mergeGroupCards([p], '100', []), { ok: false, people: null });
  const p2 = { personId: 'p1' }; Object.defineProperty(p2, 'groupCards', { get() { throw new Error('boom'); } });
  assert.deepEqual(mergeGroupCards([p2], '100', [{ personId: 'p1', nickname: 'a' }]), { ok: false, people: null });
  const p3 = { personId: 'p1', groupCards: { get x() { throw new Error('boom'); } } };
  assert.deepEqual(mergeGroupCards([p3], '100', [{ personId: 'p1', nickname: 'a' }]), { ok: false, people: null });
});
