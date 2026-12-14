import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WILL_KINDS, STATUS_BY_TYPE, TERMINAL_STATUSES, willState, openWills, noContinuation,
} from '../../src/will.js';

const TS = '2026-12-14T00:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', id: null };
const ev = (seq, id, type, over = {}) => ({
  id, seq, ts: TS, type, body: `事件 ${id}`, source: HER, audience: OWNER, refs: [], tags: [], ...over,
});
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('常量：WILL_KINDS / STATUS_BY_TYPE（13 类型）/ TERMINAL_STATUSES 冻结且取值正确', () => {
  assert.deepEqual([...WILL_KINDS], ['intention', 'interest', 'plan']);
  assert.ok(Object.isFrozen(WILL_KINDS) && Object.isFrozen(STATUS_BY_TYPE) && Object.isFrozen(TERMINAL_STATUSES));
  assert.deepEqual({ ...STATUS_BY_TYPE }, {
    'intention-created': 'open', 'intention-updated': 'open', 'intention-suspended': 'suspended',
    'intention-resumed': 'open', 'intention-withdrawn': 'withdrawn', 'interest-noted': 'open',
    'interest-revisited': 'open', 'interest-paused': 'paused', 'interest-ended': 'ended',
    'plan-proposed': 'proposed', 'plan-step-observed': 'active', 'plan-revised': 'proposed', 'plan-abandoned': 'abandoned',
  });
  assert.deepEqual([...TERMINAL_STATUSES], ['withdrawn', 'ended', 'abandoned']);
});

test('intention-created → item open、refs 拷贝、review_after null', () => {
  const out = willState([ev(1, 'i1', 'intention-created')]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.items, [{ id: 'i1', kind: 'intention', status: 'open', seq: 1, refs: [], review_after: null }]);
});

test('intention：suspended → resumed → withdrawn；终止态后 updated 不复活', () => {
  const base = [
    ev(1, 'i1', 'intention-created'),
    ev(2, 's2', 'intention-suspended', { refs: ['i1'] }),
    ev(3, 's3', 'intention-resumed', { refs: ['i1'] }),
  ];
  assert.equal(willState(base.slice(0, 2)).items[0].status, 'suspended');
  assert.equal(willState(base).items[0].status, 'open');
  const closed = [...base, ev(4, 's4', 'intention-withdrawn', { refs: ['i1'] })];
  assert.equal(willState(closed).items[0].status, 'withdrawn');
  const after = willState([...closed, ev(5, 's5', 'intention-updated', { refs: ['i1'] })]);
  assert.equal(after.items[0].status, 'withdrawn');
  assert.deepEqual(after.problems, []);
});

test('interest：noted → paused → ended；ended 后 revisited 不复活', () => {
  const base = [ev(1, 'n1', 'interest-noted'), ev(2, 'n2', 'interest-paused', { refs: ['n1'] })];
  assert.deepEqual(willState(base).items[0], { id: 'n1', kind: 'interest', status: 'paused', seq: 1, refs: [], review_after: null });
  assert.equal(willState([...base, ev(3, 'n3', 'interest-revisited', { refs: ['n1'] })]).items[0].status, 'open');
  const ended = [...base, ev(3, 'n3', 'interest-ended', { refs: ['n1'] })];
  assert.equal(willState(ended).items[0].status, 'ended');
  assert.equal(willState([...ended, ev(4, 'n4', 'interest-revisited', { refs: ['n1'] })]).items[0].status, 'ended');
});

test('plan：proposed → step-observed(active) → abandoned；abandoned 后 step-observed 不复活', () => {
  const base = [ev(1, 'p1', 'plan-proposed'), ev(2, 'p2', 'plan-step-observed', { refs: ['p1'] })];
  const active = willState(base);
  assert.equal(active.items[0].kind, 'plan');
  assert.equal(active.items[0].status, 'active');
  assert.equal(willState([...base, ev(3, 'p3', 'plan-revised', { refs: ['p1'] })]).items[0].status, 'proposed');
  const abandoned = [...base, ev(3, 'p3', 'plan-abandoned', { refs: ['p1'] })];
  assert.equal(willState(abandoned).items[0].status, 'abandoned');
  assert.equal(willState([...abandoned, ev(4, 'p4', 'plan-step-observed', { refs: ['p1'] })]).items[0].status, 'abandoned');
});

test('非 her：intention-created 不创建；非 her 的 withdrawn 不改状态，也不进 problems', () => {
  const noSource = ev(2, 'o2', 'intention-created');
  delete noSource.source;
  const created = willState([
    ev(1, 'o1', 'intention-created', { source: { kind: 'owner', id: null } }),
    noSource,
    ev(3, 'o3', 'intention-created', { source: { kind: 'system', person_id: 'x' } }),
  ]);
  assert.deepEqual(created, { items: [], problems: [] });
  const mixed = willState([
    ev(1, 'i1', 'intention-created'),
    ev(2, 'x2', 'intention-withdrawn', { source: { kind: 'system', id: null }, refs: ['i1'] }),
  ]);
  assert.equal(mixed.items.length, 1);
  assert.equal(mixed.items[0].status, 'open');
  assert.deepEqual(mixed.problems, []);
});

test('plan 逾期：now 晚于 review_after → pending-reconfirm；早于/缺省/非法 → 不变；abandoned 不变', () => {
  const DUE = '2026-12-01T00:00:00.000Z';
  const NOW = '2026-12-14T00:00:00.000Z';
  const plan = () => ev(1, 'p1', 'plan-proposed', { review_after: DUE });
  const due = willState([plan()], { now: NOW });
  assert.equal(due.items[0].status, 'pending-reconfirm');
  assert.equal(due.items[0].review_after, DUE);
  assert.equal(willState([plan()], { now: '2026-11-01T00:00:00.000Z' }).items[0].status, 'proposed');
  assert.equal(willState([plan()]).items[0].status, 'proposed');
  assert.equal(willState([plan()], { now: null }).items[0].status, 'proposed');
  assert.equal(willState([plan()], { now: '不是时间' }).items[0].status, 'proposed');
  assert.equal(willState([plan()], { now: new Date(NOW) }).items[0].status, 'pending-reconfirm');
  assert.equal(willState([plan()], { now: Date.parse(NOW) }).items[0].status, 'pending-reconfirm');
  const badReview = willState([ev(1, 'p1', 'plan-proposed', { review_after: '不是时间' })], { now: NOW });
  assert.equal(badReview.items[0].review_after, null);
  assert.equal(badReview.items[0].status, 'proposed');
  const abandoned = willState([plan(), ev(2, 'p2', 'plan-abandoned', { refs: ['p1'] })], { now: NOW });
  assert.equal(abandoned.items[0].status, 'abandoned');
  const intentionDue = willState([ev(1, 'i1', 'intention-created', { review_after: DUE })], { now: NOW });
  assert.equal(intentionDue.items[0].status, 'open');
});

test('openWills 排掉 withdrawn/ended/abandoned，留 pending-reconfirm；noContinuation 判空', () => {
  const state = willState([
    ev(1, 'i1', 'intention-created'), ev(2, 'i2', 'intention-created'),
    ev(3, 'i3', 'intention-withdrawn', { refs: ['i2'] }), ev(4, 'n1', 'interest-noted'),
    ev(5, 'n2', 'interest-ended', { refs: ['n1'] }),
    ev(6, 'p1', 'plan-proposed', { review_after: '2026-12-01T00:00:00.000Z' }),
    ev(7, 'p2', 'plan-proposed'), ev(8, 'p3', 'plan-abandoned', { refs: ['p2'] }),
  ], { now: '2026-12-14T00:00:00.000Z' });
  const open = openWills(state);
  assert.deepEqual(open.map((it) => [it.id, it.status]), [['i1', 'open'], ['p1', 'pending-reconfirm']]);
  assert.notEqual(open, state.items);
  assert.equal(noContinuation(state), false);
  const empty = willState([]);
  assert.deepEqual(openWills(empty), []);
  assert.equal(noContinuation(empty), true);
  const closed = willState([ev(1, 'i1', 'intention-created'), ev(2, 'i2', 'intention-withdrawn', { refs: ['i1'] })]);
  assert.deepEqual(openWills(closed), []);
  assert.equal(noContinuation(closed), true);
  for (const bad of [null, undefined, {}, { items: 'x' }, { items: 7 }]) {
    assert.deepEqual(openWills(bad), []);
    assert.equal(noContinuation(bad), true);
  }
});

test('更新事件指不到条目 → problems；坏条目进 problems；乱序按 seq 排、同 seq 保输入顺序', () => {
  const missing = willState([ev(5, 'u5', 'intention-updated', { refs: ['nope'] })]);
  assert.deepEqual(missing.items, []);
  assert.equal(missing.problems.length, 1);
  assert.equal(missing.problems[0].seq, 5);
  assert.equal(typeof missing.problems[0].why, 'string');
  const bad = willState([
    null, undefined, 'x', ev(1.5, 'b1', 'intention-created'),
    ev(2, 'b2', 'intention-created', { refs: 'i1' }), ev(3, '', 'intention-created'),
    ev(4, 'b4', 'intention-created', { refs: ['ok', 7] }),
  ]);
  assert.deepEqual(bad.items, []);
  assert.equal(bad.problems.length, 7);
  for (const p of bad.problems) assert.equal(typeof p.why, 'string');
  const sorted = willState([
    ev(3, 's3', 'intention-suspended', { refs: ['i1'] }),
    ev(2, 'i1', 'intention-created'), ev(1, 'i0', 'intention-created'),
  ]);
  assert.deepEqual(sorted.items.map((it) => [it.id, it.status]), [['i0', 'open'], ['i1', 'suspended']]);
  const sameSeq = willState([ev(1, 'a', 'intention-created'), ev(1, 'b', 'intention-created')]);
  assert.deepEqual(sameSeq.items.map((it) => it.id), ['a', 'b']);
});

test('永不抛：稀疏数组 / getter 抛错 / 撤销 Proxy / 坏 options / 调度事件不进 items', () => {
  const sparse = [];
  sparse[2] = ev(1, 'i1', 'intention-created');
  assert.doesNotThrow(() => willState(sparse));
  assert.deepEqual(willState(sparse).items.map((it) => it.id), ['i1']);
  const boom = (key) => {
    const event = ev(1, 'i1', 'intention-created');
    Object.defineProperty(event, key, { get() { throw new Error(`${key} boom`); }, enumerable: true });
    return event;
  };
  for (const key of ['refs', 'seq', 'type', 'source', 'id']) {
    let out;
    assert.doesNotThrow(() => { out = willState([boom(key)]); });
    assert.deepEqual(out.items, []);
  }
  const out = willState([boom('refs')]);
  assert.equal(out.problems.length, 1);
  assert.ok(out.problems[0].why.includes('boom'));
  assert.equal(willState([boom('seq')]).problems.length, 1);
  const revoked = Proxy.revocable([], {});
  revoked.revoke();
  assert.doesNotThrow(() => willState(revoked.proxy));
  assert.deepEqual(willState(revoked.proxy), { items: [], problems: [] });
  assert.deepEqual(willState('x'), { items: [], problems: [] });
  assert.deepEqual(willState(null), { items: [], problems: [] });
  assert.doesNotThrow(() => willState([], null));
  const nowBoom = { get now() { throw new Error('now boom'); } };
  assert.doesNotThrow(() => willState([ev(1, 'p1', 'plan-proposed', { review_after: '2026-12-01T00:00:00.000Z' })], nowBoom));
  assert.doesNotThrow(() => openWills(revoked.proxy));
  assert.doesNotThrow(() => noContinuation(revoked.proxy));
  const badState = { get items() { throw new Error('items boom'); } };
  assert.deepEqual(openWills(badState), []);
  assert.equal(noContinuation(badState), true);
  const scheduler = willState([ev(1, 'sch1', 'turn-start'), ev(2, 'sch2', 'wake'), ev(3, 'i1', 'intention-created')]);
  assert.deepEqual(scheduler.items.map((it) => it.id), ['i1']);
  assert.deepEqual(scheduler.problems, []);
});

test('纯函数：深冻结入参不抛、两次一致、不改入参、无 score 键', () => {
  const events = deepFreeze([
    ev(1, 'i1', 'intention-created', { refs: ['ev-a'] }),
    ev(2, 'i2', 'intention-suspended', { refs: ['i1'] }),
    ev(3, 'p1', 'plan-proposed', { review_after: '2026-12-01T00:00:00.000Z' }),
  ]);
  const options = deepFreeze({ now: '2026-12-14T00:00:00.000Z' });
  let first;
  assert.doesNotThrow(() => { first = willState(events, options); });
  assert.deepEqual(willState(events, options), first);
  assert.deepEqual(first.items[0].refs, ['ev-a']);
  assert.equal(first.items[0].refs !== events[0].refs, true);
  assert.ok(!JSON.stringify(first).includes('score'));
  assert.deepEqual(Object.keys(first).sort(), ['items', 'problems']);
  for (const item of first.items) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'kind', 'refs', 'review_after', 'seq', 'status']);
  }
  const original = [ev(2, 'i2', 'intention-suspended', { refs: ['i1'] }), ev(1, 'i1', 'intention-created')];
  const snapshot = JSON.stringify(original);
  willState(original, { now: '2026-12-14T00:00:00.000Z' });
  assert.equal(JSON.stringify(original), snapshot);
});
