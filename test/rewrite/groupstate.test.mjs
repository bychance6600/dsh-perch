import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/groupstate.js';
import { aiChainAllowed } from '../../src/groupgate.js';
const { groupState, groupCards, mergeGroupCards } = mod;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); } });
const withThrow = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const G = { kind: 'group', id: '100' };
const ev = (id, ts, extra = {}) => ({ audience: { ...G }, id, ts, ...extra });
const guest = (id, ts, pid, extra = {}) => ev(id, ts, { source: { kind: 'guest', person_id: pid }, body: 'b', ...extra });
const her = (id, ts, extra = {}) => ev(id, ts, { source: { kind: 'her' }, body: 'h', ...extra });
const base = () => [
  ev('m1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A' }, body: '早' }),
  ev('m2', '2026-12-15T10:01:00Z', { source: { kind: 'her' }, body: '早呀' }),
  ev('m3', '2026-12-15T10:02:00Z', { source: { kind: 'guest', person_id: 'p2' }, body: '在吗', addressedTo: ['self'], replyIds: ['m2'] }),
  ev('m4', '2026-12-15T10:03:00Z', { source: { kind: 'her' }, body: '在' }),
  ev('x1', '2026-12-15T10:04:00Z', { audience: { kind: 'group', id: '200' }, source: { kind: 'guest', person_id: 'p3' }, body: '别群' }),
];
const ids = (r) => r.messages.map((m) => m.id);

test('groupState：筛选/映射/排序/speakers/topic/limit/坏输入，结果带 aiStreakKind/sisters', () => {
  const events = base();
  const s = groupState(events, '100');
  assert.equal(s.ok, true); assert.equal(s.groupId, '100');
  assert.deepEqual(ids(s), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(s.messages.map((m) => [m.id, m.sender, m.text, m.ts]), [
    ['m1', 'p1', '早', '2026-12-15T10:00:00Z'], ['m2', 'her', '早呀', '2026-12-15T10:01:00Z'],
    ['m3', 'p2', '在吗', '2026-12-15T10:02:00Z'], ['m4', 'her', '在', '2026-12-15T10:03:00Z'],
  ]);
  assert.deepEqual(s.messages[2].addressedTo, ['self']); assert.equal(s.messages[2].replyTo, 'm2');
  for (const m of s.messages) assert.deepEqual(Object.keys(m).sort(), ['addressedTo', 'id', 'replyTo', 'sender', 'text', 'ts']);
  assert.deepEqual(s.speakers, [{ personId: 'p2', lastTs: '2026-12-15T10:02:00Z' }, { personId: 'p1', lastTs: '2026-12-15T10:00:00Z' }]);
  assert.equal(s.lastSpokeAt, '2026-12-15T10:03:00Z'); assert.equal(s.aiStreak, 1);
  assert.equal(s.aiStreakKind, 'others'); assert.equal(s.sisters, false);
  assert.deepEqual(ids(groupState(events, '100', { limit: 2 })), ['m3', 'm4']);
  assert.deepEqual(ids(groupState([...events].reverse(), '100')), ['m1', 'm2', 'm3', 'm4']);
  assert.deepEqual(ids(groupState(events, '200')), ['x1']);
  const failKeys = ['ok', 'groupId', 'messages', 'topic', 'speakers', 'lastSpokeAt', 'aiStreak', 'aiStreakKind', 'sisters'];
  for (const bad of [null, undefined, 'x', {}, 0, revoked(), badProxy()]) {
    const r = groupState(bad, '100'); assert.deepEqual(Object.keys(r), failKeys); assert.equal(r.ok, false);
    for (const k of failKeys.slice(1)) assert.equal(r[k], null);
  }
  for (const gid of ['', '  ', null, undefined, 0, {}, [], revoked()]) assert.equal(groupState(events, gid).ok, false);
  assert.deepEqual(groupState([], '100'), { ok: true, groupId: '100', messages: [], topic: null, speakers: [], lastSpokeAt: null, aiStreak: 0, aiStreakKind: 'others', sisters: false });
});

test('groupState：topic/seq/点名回退/ts 原样与时间全序', () => {
  const top = [
    ev('t1', '2026-12-15T11:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, topic: '第一', body: 'a' }),
    ev('t2', '2026-12-15T11:01:00Z', { source: { kind: 'guest', person_id: 'p1' }, meta: { topic: '第二' }, body: 'b' }),
  ];
  assert.equal(groupState(top, '100').topic, '第二');
  const a1 = groupState([ev('a1', '2026-12-15T13:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, addressedTo: ['u1', 'u2', 'u1', '', 7], mentions: ['zzz'], replyIds: ['', 'm2'], body: 't' })], '100').messages[0];
  assert.deepEqual(a1.addressedTo, ['u1', 'u2']); assert.equal(a1.replyTo, 'm2');
  const seq = [[3, 'q3'], [1, 'q1'], [2, 'q2']].map(([n, id]) => ev(id, undefined, { seq: n, source: { kind: 'guest', person_id: 'p1' } }));
  assert.deepEqual(ids(groupState(seq, '100')), ['q1', 'q2', 'q3']);
  const n = groupState([ev('tsn', 1700000000000, { source: { kind: 'her' } })], '100');
  assert.equal(n.messages[0].ts, null);
});

test('aiStreak：opts.accountId+姐妹集识别 bot，只有人类重置，自己/回流计一次', () => {
  const opts = { accountId: 'self', sisterIds: ['sis1', 'sis2'] };
  const sisters = Array.from({ length: 10 }, (_, i) => guest('s' + i, `2026-12-15T10:0${i}:00Z`, i % 2 ? 'sis1' : 'sis2'));
  const st = groupState(sisters, '100', opts);
  assert.equal(st.aiStreak, 10); assert.equal(st.aiStreakKind, 'sisters'); assert.equal(st.sisters, true);
  assert.deepEqual(aiChainAllowed({ streak: 9, sisters: st.sisters }), { allowed: true, why: null });
  assert.deepEqual(aiChainAllowed({ streak: st.aiStreak, sisters: st.sisters }), { allowed: false, why: 'ai-chain-limit' });
  const nine = groupState(sisters.slice(1), '100', opts);
  assert.equal(nine.aiStreak, 9); assert.equal(nine.aiStreakKind, 'sisters');
  const own = Array.from({ length: 4 }, (_, i) => her('o' + i, `2026-12-15T10:0${i}:00Z`));
  const so = groupState(own, '100', opts);
  assert.equal(so.aiStreak, 4); assert.equal(so.aiStreakKind, 'others'); assert.equal(so.sisters, false);
  assert.deepEqual(aiChainAllowed({ streak: so.aiStreak, sisters: so.sisters }), { allowed: false, why: 'ai-chain-limit' });
  const reset = groupState([...own.slice(0, 3), guest('h1', '2026-12-15T10:05:00Z', 'human1')], '100', opts);
  assert.equal(reset.aiStreak, 0); assert.equal(reset.aiStreakKind, 'others');
  const afterHuman = groupState([...own.slice(0, 3), guest('h1', '2026-12-15T10:05:00Z', 'human1'), her('o9', '2026-12-15T10:06:00Z')], '100', opts);
  assert.equal(afterHuman.aiStreak, 1);
  const echo = ev('e1', '2026-12-15T10:00:00Z', { source: { kind: 'her', person_id: 'self' }, sender: { id: 'self' }, body: 'echo' });
  const echo2 = ev('e2', '2026-12-15T10:01:00Z', { source: { kind: 'guest', person_id: 'self' }, sender: { id: 'self' }, body: 'echo2' });
  const se = groupState([echo, echo2], '100', opts);
  assert.equal(se.aiStreak, 2); assert.equal(se.aiStreakKind, 'others');
  const mixed = groupState([echo, guest('s9', '2026-12-15T10:02:00Z', 'sis2')], '100', opts);
  assert.equal(mixed.aiStreak, 2); assert.equal(mixed.aiStreakKind, 'sisters');
  const senderObj = ev('x', '2026-12-15T10:00:00Z', { sender: { id: 'sis1' }, body: 'x' });
  assert.equal(groupState([senderObj], '100', opts).aiStreakKind, 'sisters');
  assert.equal(groupState([senderObj], '100', { sisterIds: new Set(['sis1']) }).aiStreakKind, 'sisters');
  const out = ev('out1', '2026-12-15T10:00:00Z', { messageId: 'mq1', source: { kind: 'her' }, sender: { id: 'self' }, body: 'out' });
  const echoSame = ev('echo1', '2026-12-15T10:01:00Z', { messageId: 'mq1', source: { kind: 'guest', person_id: 'self' }, sender: { id: 'self' }, body: 'echo' });
  assert.equal(groupState([out, echoSame], '100', opts).aiStreak, 1);
  const srcAcctHuman = ev('h2', '2026-12-15T10:02:00Z', { source: { kind: 'guest', person_id: 'p9', accountId: 'self' }, sender: { id: 'p9' }, body: 'human' });
  assert.equal(groupState([her('h0', '2026-12-15T10:00:00Z'), srcAcctHuman], '100', opts).aiStreak, 0);
  const noOpts = groupState([guest('g', '2026-12-15T10:00:00Z', 'sis1'), her('h', '2026-12-15T10:01:00Z')], '100');
  assert.equal(noOpts.aiStreak, 1); assert.equal(noOpts.aiStreakKind, 'others');
  assert.equal(groupState([her('h', '2026-12-15T10:01:00Z')], '100', badProxy()).aiStreak, 1);
  assert.equal(groupState([her('h', '2026-12-15T10:01:00Z')], '100', withThrow({}, 'accountId')).ok, true);
});

test('groupCards/mergeGroupCards：派生与并入 people 不变，纯函数不抛', () => {
  const events = [
    ev('c1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A', card: '组内名', role: 'admin' }, body: 'a' }),
    ev('c2', '2026-12-15T10:01:00Z', { source: { kind: 'guest', person_id: 'p1', nickname: '小A2' }, body: 'b' }),
    ev('c3', '2026-12-15T10:02:00Z', { audience: { kind: 'group', id: '200' }, source: { kind: 'guest', person_id: 'p1', nickname: '别群' }, body: 'c' }),
  ];
  const r = groupCards(events, '100');
  assert.equal(r.ok, true); assert.deepEqual(r.cards, [{ personId: 'p1', nickname: '小A2', card: '组内名', role: 'admin' }]);
  assert.deepEqual(groupCards([], '100'), { ok: true, cards: [] });
  for (const bad of [null, undefined, 'x', {}, 0, revoked(), badProxy()]) assert.deepEqual(groupCards(bad, '100'), { ok: false, cards: null });
  const people = [{ personId: 'p1', lastTs: 'x', groupCards: { '200': { nickname: '旧' }, keep: 1 } }, { personId: 'p9' }, null, 'x'];
  const snap = JSON.stringify(people);
  const merged = mergeGroupCards(people, '100', r.cards);
  assert.equal(merged.ok, true); assert.deepEqual(merged.people.map((p) => p.personId), ['p1', 'p9']);
  assert.deepEqual(merged.people[0].groupCards, { '200': { nickname: '旧' }, keep: 1, '100': { nickname: '小A2', card: '组内名', role: 'admin' } });
  assert.equal('groupCards' in merged.people[1], false);
  assert.equal(JSON.stringify(people), snap);
  for (const [pp, gg, cc] of [[null, '100', r.cards], [people, null, r.cards], [people, '100', null], [people, '', r.cards]]) assert.deepEqual(mergeGroupCards(pp, gg, cc), { ok: false, people: null });
});

test('纯函数：深冻结/getter 抛/稀疏/撤销 Proxy 不抛、不改入参、无 score', () => {
  const frozen = deepFreeze(base());
  const snap = JSON.stringify(frozen);
  const s1 = groupState(frozen, '100');
  assert.equal(s1.ok, true); assert.deepEqual(s1, groupState(frozen, '100')); assert.notEqual(s1, groupState(frozen, '100'));
  assert.equal(JSON.stringify(frozen), snap);
  assert.equal(Object.keys(mod).sort().join(','), 'groupCards,groupState,mergeGroupCards');
  assert.equal(/\bscore\b/i.test(readFileSync(new URL('../../src/groupstate.js', import.meta.url), 'utf8')), false);
  const throwSource = { audience: { kind: 'group', id: '100' }, source: withThrow({ kind: 'guest' }, 'person_id'), body: 'x', ts: '2026-12-15T10:00:00Z' };
  const sparse = []; sparse[2] = ev('m1', '2026-12-15T10:00:00Z', { source: { kind: 'guest', person_id: 'p1' }, body: '早' });
  for (const arr of [[revoked(), badProxy(), null, throwSource], sparse, []]) {
    assert.equal(groupState(arr, '100').ok, true); assert.equal(groupCards(arr, '100').ok, true); assert.equal(mergeGroupCards(arr, '100', []).ok, true);
    assert.equal(typeof groupState(arr, '100', badProxy()).ok, 'boolean');
  }
  const badArr = new Proxy([], { get() { throw new Error('boom'); } });
  assert.equal(groupState(badArr, '100').ok, false);
  assert.equal(groupCards(badArr, '100').ok, false);
});
