import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERACTION_TYPES, personOf, interactionTimeline, relationState, hasHerRepairExpression,
} from '../../src/interact.js';

const TS = '2026-12-15T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: 'owner' };
const P2 = { audience: { kind: 'person', id: 'p2' }, source: { kind: 'other', person_id: 'p2' } };
const ev = (seq, id, type, over = {}) => ({ id, seq, ts: TS, type, body: `${type} ${id}`, refs: [], tags: [], source: HER, audience: { kind: 'person', id: 'p1' }, ...over });
const her = (seq, id, type, refs = []) => ev(seq, id, type, { refs });
const other = (seq, id, type, refs = []) => ev(seq, id, type, { source: OWNER, refs });
const boom = (base, key, message = 'boom') => {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
};
const revoked = (value) => { const r = Proxy.revocable(value, {}); r.revoke(); return r.proxy; };
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function walkKeys(value, out = []) {
  if (value === null || typeof value !== 'object') return out;
  for (const key of Object.keys(value)) { out.push(key); walkKeys(value[key], out); }
  return out;
}
test('INTERACTION_TYPES：9 类互动事件，原样冻结', () => {
  assert.deepEqual([...INTERACTION_TYPES], ['interaction-observed', 'boundary-set', 'boundary-acknowledged', 'rupture-noted', 'repair-proposed', 'repair-accepted', 'repair-declined', 'contact-paused', 'contact-resumed']);
  assert.ok(Object.isFrozen(INTERACTION_TYPES));
});
test('personOf：audience person 优先，其次 source.person_id，否则 null；坏输入不抛', () => {
  assert.equal(personOf(ev(1, 'a', 'interaction-observed')), 'p1');
  assert.equal(personOf(ev(2, 'b', 'interaction-observed', { audience: { kind: 'person', id: '' }, source: { kind: 'owner', person_id: 'u1' } })), 'u1');
  assert.equal(personOf(ev(3, 'c', 'interaction-observed', { audience: { kind: 'owner', id: 'owner' }, source: { kind: 'owner', person_id: 'u1' } })), 'u1');
  assert.equal(personOf(ev(4, 'd', 'interaction-observed', { audience: { kind: 'person', id: '   ' }, source: { kind: 'her', person_id: '  ' } })), null);
  assert.equal(personOf(ev(5, 'e', 'interaction-observed', { audience: null, source: null })), null);
  assert.equal(personOf(null), null);
  assert.equal(personOf('x'), null);
  assert.equal(personOf(boom(ev(6, 'f', 'interaction-observed'), 'source')), null);
  assert.equal(personOf(revoked(ev(7, 'g', 'interaction-observed'))), null);
});
test('interactionTimeline：5 条按 seq 升序；speaker/personId/body/refs 正确；personId 过滤', () => {
  const events = [ev(5, 'e5', 'contact-resumed'), ev(3, 'e3', 'rupture-noted'), ev(1, 'e1', 'interaction-observed', { body: '一起吃了饭', refs: ['x'] }), ev(4, 'e4', 'repair-proposed', { source: OWNER }), ev(2, 'e2', 'boundary-set')];
  const out = interactionTimeline(events);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.items.map((i) => [i.id, i.seq, i.type]), [['e1', 1, 'interaction-observed'], ['e2', 2, 'boundary-set'], ['e3', 3, 'rupture-noted'], ['e4', 4, 'repair-proposed'], ['e5', 5, 'contact-resumed']]);
  assert.deepEqual(out.items.map((i) => i.personId), ['p1', 'p1', 'p1', 'p1', 'p1']);
  assert.equal(out.items[0].speaker, 'her');
  assert.equal(out.items[3].speaker, 'owner');
  assert.equal(out.items[0].body, '一起吃了饭');
  assert.deepEqual(out.items[0].refs, ['x']);
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['body', 'id', 'personId', 'refs', 'seq', 'speaker', 'type']);
  const all = [...events, ev(9, 'e-p2', 'rupture-noted', P2), ev(10, 'u', 'utterance')];
  assert.equal(interactionTimeline(all).items.length, 6, '非互动类型（utterance）不进');
  assert.deepEqual(interactionTimeline(all, { personId: 'p1' }).items.map((i) => i.id), ['e1', 'e2', 'e3', 'e4', 'e5']);
  assert.deepEqual(interactionTimeline(all, { personId: 'p2' }).items.map((i) => i.id), ['e-p2']);
  assert.equal(interactionTimeline(events, { personId: 123 }).items.length, 5, '非字符串且非 null → 不过滤');
  assert.equal(interactionTimeline(events, null).items.length, 5);
  const bySource = interactionTimeline([ev(1, 's1', 'interaction-observed', {
    audience: { kind: 'owner', id: 'owner' }, source: { kind: 'owner', person_id: 'p1' },
  })], { personId: 'p1' });
  assert.equal(bySource.items.length, 1, 'audience 非 person 时用 source.person_id 过滤');
});
function ruptured(extra) {
  return relationState([ev(1, 'r1', 'rupture-noted', { body: '吵了一架' }), ...extra]);
}
test('破裂：对方 repair-proposed → proposed-by-other，仍在 unresolved', () => {
  const st = ruptured([other(2, 'rp1', 'repair-proposed', ['r1'])]);
  assert.deepEqual(st.ruptures, [{ id: 'r1', seq: 1, repair: 'proposed-by-other' }]);
  assert.deepEqual(st.unresolved, ['r1']);
  assert.equal(st.paused, false);
  assert.deepEqual(Object.keys(st.ruptures[0]).sort(), ['id', 'repair', 'seq']);
});
test('破裂：她 repair-proposed + 对方 repair-accepted → repaired，不在 unresolved', () => {
  const events = [ev(1, 'r1', 'rupture-noted'), her(2, 'h1', 'repair-proposed', ['r1']), other(3, 'a1', 'repair-accepted', ['r1'])];
  const st = relationState(events);
  assert.equal(st.ruptures[0].repair, 'repaired');
  assert.deepEqual(st.unresolved, []);
  assert.equal(hasHerRepairExpression(events, 'r1'), true);
});
test('破裂：只有对方 proposed + 对方 accepted（无她表达）→ unilateral-accepted，仍 unresolved', () => {
  const st = ruptured([other(2, 'rp1', 'repair-proposed', ['r1']), other(3, 'ra1', 'repair-accepted', ['r1'])]);
  assert.equal(st.ruptures[0].repair, 'unilateral-accepted');
  assert.deepEqual(st.unresolved, ['r1']);
  const direct = ruptured([other(2, 'ra1', 'repair-accepted', ['r1'])]);
  assert.equal(direct.ruptures[0].repair, 'unilateral-accepted', '没有 proposed 的对方 accepted 仍是 unilateral');
});
test('破裂：declined 优先于 proposed；accepted 优先于 declined；她的 repair-accepted 算她的表达', () => {
  const declined = ruptured([her(2, 'h1', 'repair-proposed', ['r1']), other(3, 'd1', 'repair-declined', ['r1'])]);
  assert.equal(declined.ruptures[0].repair, 'declined');
  assert.deepEqual(declined.unresolved, ['r1']);
  const otherDeclined = ruptured([other(2, 'p1', 'repair-proposed', ['r1']), her(3, 'd1', 'repair-declined', ['r1'])]);
  assert.equal(otherDeclined.ruptures[0].repair, 'declined');
  const accepted = ruptured([her(2, 'h1', 'repair-proposed', ['r1']), other(3, 'a1', 'repair-accepted', ['r1']), other(4, 'd1', 'repair-declined', ['r1'])]);
  assert.equal(accepted.ruptures[0].repair, 'repaired', 'accepted 先于 declined');
  assert.equal(ruptured([her(2, 'a1', 'repair-accepted', ['r1'])]).ruptures[0].repair, 'repaired');
});
test('破裂：她的 proposed → proposed-by-her；无任何后续 → open；更早/同 seq 证据不算', () => {
  assert.equal(ruptured([her(2, 'h1', 'repair-proposed', ['r1'])]).ruptures[0].repair, 'proposed-by-her');
  const open = relationState([ev(1, 'r1', 'rupture-noted'), her(2, 'h1', 'repair-proposed', ['r2'])]);
  assert.equal(open.ruptures[0].repair, 'open');
  const earlier = relationState([her(0, 'h0', 'repair-proposed', ['r1']), other(0, 'a0', 'repair-accepted', ['r1']), ev(1, 'r1', 'rupture-noted'), her(1, 'h-same', 'repair-proposed', ['r1'])]);
  assert.equal(earlier.ruptures[0].repair, 'open', 'seq 不大于 rupt 的不算修复证据（同 seq 也不算）');
});
test('边界：后面 boundary-acknowledged refs 含 b1 → true；无 ack / 更早 ack → false', () => {
  const st = relationState([ev(3, 'b2', 'boundary-set'), ev(1, 'b1', 'boundary-set'), ev(2, 'ack-b2', 'boundary-acknowledged', { refs: ['b2'] }), ev(4, 'ack-b1', 'boundary-acknowledged', { refs: ['b1'] })]);
  assert.deepEqual(st.boundaries, [{ id: 'b1', seq: 1, acknowledged: true }, { id: 'b2', seq: 3, acknowledged: false }]);
  const none = relationState([ev(0, 'ack-early', 'boundary-acknowledged', { refs: ['b1'] }), ev(1, 'b1', 'boundary-set'), ev(2, 'ack-other', 'boundary-acknowledged', { refs: ['zzz'] })]);
  assert.deepEqual(none.boundaries, [{ id: 'b1', seq: 1, acknowledged: false }]);
  assert.deepEqual(st.problems, []);
});
test('paused：contact-paused 后无 resumed → true；有更晚 resumed → false；paused 时 ruptures 仍在', () => {
  const base = [ev(1, 'r1', 'rupture-noted'), ev(5, 'p', 'contact-paused')];
  const paused = relationState(base);
  assert.equal(paused.paused, true);
  assert.deepEqual(paused.ruptures, [{ id: 'r1', seq: 1, repair: 'open' }]);
  assert.deepEqual(paused.unresolved, ['r1']);
  const resumed = relationState([...base, ev(6, 'res', 'contact-resumed')]);
  assert.equal(resumed.paused, false);
  assert.deepEqual(resumed.ruptures, [{ id: 'r1', seq: 1, repair: 'open' }]);
  assert.equal(relationState([...base, ev(6, 'res', 'contact-resumed'), ev(7, 'p2', 'contact-paused')]).paused, true);
  assert.equal(relationState([ev(1, 'res', 'contact-resumed'), ev(2, 'p', 'contact-paused')]).paused, true);
  assert.equal(relationState([ev(5, 'p', 'contact-paused', P2)], { personId: 'p1' }).paused, false, '别人的暂停不算');
  assert.equal(relationState([ev(5, 'p', 'contact-paused', P2)]).paused, true);
});
test('unresolved 按 rupture 的 seq 升序（输入乱序也稳），结果无分数/权重键', () => {
  const events = [ev(9, 'r3', 'rupture-noted'), ev(2, 'r1', 'rupture-noted'), ev(5, 'r2', 'rupture-noted'), her(6, 'rp', 'repair-proposed', ['r2']), other(10, 'ra', 'repair-accepted', ['r1']), ev(1, 'b1', 'boundary-set'), ev(3, 'ack', 'boundary-acknowledged', { refs: ['b1'] })];
  const st = relationState(events);
  assert.deepEqual(st.ruptures.map((r) => [r.id, r.repair]), [['r1', 'unilateral-accepted'], ['r2', 'proposed-by-her'], ['r3', 'open']]);
  assert.deepEqual(st.unresolved, ['r1', 'r2', 'r3']);
  assert.equal(st.personId, null);
  assert.deepEqual(Object.keys(st).sort(), ['boundaries', 'paused', 'personId', 'problems', 'ruptures', 'unresolved']);
  const filtered = relationState(events, { personId: 'p1' });
  assert.equal(filtered.personId, 'p1');
  const forbidden = /score|weight|confidence|intimacy|count|total|rank/i;
  for (const out of [interactionTimeline(events, { personId: 'p1' }), st, filtered, relationState(events, { personId: 'p2' })]) {
    for (const key of walkKeys(out)) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
  }
  assert.equal(relationState(events, { personId: 'p2' }).unresolved.length, 0);
});
test('纯函数：深冻结入参不改、两次一致、返回的 refs 是拷贝', () => {
  const events = deepFreeze([ev(1, 'r1', 'rupture-noted'), ev(2, 'b1', 'boundary-set'), ev(3, 'ack', 'boundary-acknowledged', { refs: ['b1'] }), her(4, 'h1', 'repair-proposed', ['r1']), other(5, 'a1', 'repair-accepted', ['r1']), ev(6, 'obs', 'interaction-observed', { refs: ['ev-x', 'ev-y'] }), ev(7, 'p', 'contact-paused')]);
  const snapshot = JSON.stringify(events);
  assert.deepEqual(relationState(events), relationState(events));
  assert.deepEqual(interactionTimeline(events), interactionTimeline(events));
  assert.equal(JSON.stringify(events), snapshot);
  const item = interactionTimeline(events).items.find((i) => i.id === 'obs');
  assert.notEqual(item.refs, events[5].refs);
  item.refs.push('mutated');
  item.body = '改了';
  assert.equal(JSON.stringify(events), snapshot);
  assert.equal(relationState(events).ruptures[0].repair, 'repaired');
});
test('坏条目进 problems；稀疏/null/原始值/撤销 Proxy/非数组/索引 getter 抛错均不抛', () => {
  const badSeq = boom(ev(6, 'f', 'boundary-set'), 'seq', 'seq 炸了');
  const badBody = boom(ev(5, 'e', 'rupture-noted'), 'body', 'body 炸了');
  const emptyId = { ...ev(2, 'tmp', 'rupture-noted'), id: '   ' };
  const floatSeq = { ...ev(1, 'tmp2', 'rupture-noted'), seq: 1.5 };
  const idNumber = { ...ev(3, 'tmp3', 'rupture-noted'), id: 7 };
  const badRefs = { ...ev(4, 'tmp4', 'rupture-noted'), refs: ['ok', 2] };
  const sparse = [null, 'x', 42, revoked(ev(7, 'g', 'rupture-noted')), badSeq, emptyId, floatSeq, idNumber, badRefs, badBody];
  sparse[12] = ev(8, 'ok', 'rupture-noted');
  const st = relationState(sparse);
  assert.deepEqual(st.ruptures, [{ id: 'ok', seq: 8, repair: 'open' }]);
  assert.deepEqual(st.problems.map((p) => p.seq), [undefined, 2, 1.5, 3, 4, 5]);
  for (const p of st.problems) { assert.equal(typeof p.why, 'string'); assert.ok(p.why.length > 0); }
  assert.ok(st.problems[0].why.includes('seq 炸了'));
  assert.ok(st.problems[5].why.includes('body 炸了'));
  assert.ok(st.problems[4].why.includes('refs'));
  const tl = interactionTimeline(sparse);
  assert.deepEqual(tl.items.map((i) => i.id), ['ok']);
  assert.equal(tl.problems.length, 6);
  for (const fn of [interactionTimeline, relationState]) {
    for (const bad of [new Array(1), [null, 'x'], null, undefined, 'x', 7, {}, revoked([])]) {
      assert.ok(Array.isArray(fn(bad).problems));
    }
  }
  const events = [];
  Object.defineProperty(events, '0', { get() { throw new Error('entry 炸了'); } });
  assert.ok(interactionTimeline(events).problems[0].why.includes('entry 炸了'));
  assert.ok(relationState(events).problems[0].why.includes('entry 炸了'));
  const opts = {};
  Object.defineProperty(opts, 'personId', { get() { throw new Error('opts 炸了'); } });
  const okEvents = [ev(1, 'r1', 'rupture-noted')];
  assert.equal(interactionTimeline(okEvents, opts).items.length, 1);
  assert.equal(relationState(okEvents, opts).personId, null);
});
test('hasHerRepairExpression：her 的 proposed/accepted 且 refs 含 ruptId；其余一律 false', () => {
  assert.equal(hasHerRepairExpression([her(2, 'h1', 'repair-proposed', ['r1'])], 'r1'), true);
  assert.equal(hasHerRepairExpression([her(2, 'h1', 'repair-accepted', ['r1'])], 'r1'), true);
  assert.equal(hasHerRepairExpression([other(2, 'o1', 'repair-proposed', ['r1'])], 'r1'), false);
  assert.equal(hasHerRepairExpression([her(2, 'h1', 'repair-proposed', ['r2'])], 'r1'), false);
  assert.equal(hasHerRepairExpression([her(2, 'b1', 'boundary-set', ['r1'])], 'r1'), false);
  assert.equal(hasHerRepairExpression([her(2, 'h1', 'repair-proposed', ['r1'])], ''), false);
  assert.equal(hasHerRepairExpression([her(2, 'h1', 'repair-proposed', ['r1'])], 7), false);
  assert.equal(hasHerRepairExpression([boom(her(2, 'h1', 'repair-proposed', ['r1']), 'refs')], 'r1'), false);
  assert.equal(hasHerRepairExpression([revoked(her(2, 'h1', 'repair-proposed', ['r1']))], 'r1'), false);
  assert.equal(hasHerRepairExpression(null, 'r1'), false);
  assert.equal(hasHerRepairExpression([null, 'x', 3, {}, { type: 'repair-proposed', source: null, refs: ['r1'] }], 'r1'), false);
});
test('refs 二次读取抛错的 Proxy：只遍历一次，不抛', () => {
  let reads = 0;
  const refs = new Proxy(['r1'], { get(target, key) { if (key === '0') { reads += 1; if (reads > 1) throw new Error('refs 二次炸了'); } return target[key]; } });
  const out = interactionTimeline([ev(1, 'r1', 'rupture-noted', { refs })]);
  assert.deepEqual(out.items[0].refs, ['r1']);
  assert.equal(out.problems.length, 0);
  assert.equal(reads, 1);
  assert.doesNotThrow(() => relationState([ev(1, 'r1', 'rupture-noted', { refs })]));
});
