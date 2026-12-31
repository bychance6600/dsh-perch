import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WILL_KINDS, STATUS_BY_TYPE, TERMINAL_STATUSES, willState, openWills, noContinuation,
  EMPTY_ROUND_MARK, kindOf, makeIntentionEvent, effectivePlanStatus, activeIntentions, canWithdraw,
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

test('P1 计划：到期后的明确修订不再被旧 review_after 压回，最新目标与进度分别保留', () => {
  const DUE = '2026-12-01T00:00:00.000Z';
  const NOW = '2026-12-14T00:00:00.000Z';
  const events = [
    ev(1, 'p1', 'plan-proposed', { body: '打算读一本书', review_after: DUE, ts: '2026-11-01T00:00:00.000Z' }),
    ev(2, 'p2', 'plan-step-observed', { body: '读完了第一章', refs: ['p1'], ts: '2026-11-02T00:00:00.000Z' }),
    ev(3, 'p3', 'plan-revised', { body: '改成先读短篇', refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' }),
    ev(4, 'p4', 'plan-step-observed', { body: '读完了短篇第一章', refs: ['p1'], ts: '2026-12-03T00:00:00.000Z' }),
  ];
  const state = willState(events, { now: NOW });
  assert.equal(state.items[0].status, 'active');
  assert.equal(state.detailsById.get('p1').revision.id, 'p3');
  assert.equal(state.detailsById.get('p1').progress.id, 'p4');
  assert.equal(state.detailsById.get('p1').latest.id, 'p4');
  assert.deepEqual(Object.keys(state).sort(), ['items', 'problems']);
  assert.equal(JSON.stringify(state).includes('detailsById'), false);
  const beforeDue = [...events.slice(0, 2)];
  assert.equal(willState(beforeDue, { now: NOW }).items[0].status, 'pending-reconfirm', '进度早于原截止日仍需复审');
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

// ── core-156：读层迁入 will.js（will 形状事件 / plan-step-observed / pending-reconfirm） ──
const T0 = '2026-12-15T10:00:00Z', T1 = '2026-12-16T00:00:00Z', T2 = '2026-12-17T00:00:00Z';
const rv = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const input = (o = {}) => ({
  type: 'intention-created', id: 'i1', source: { kind: 'her' }, seq: 1, refs: [], review_after: null, text: '想学画画', ...o,
});
const mk = (o) => makeIntentionEvent(input(o));

test('读层常量与 kindOf 精准映射：只认 STATUS_BY_TYPE 白名单', () => {
  assert.equal(EMPTY_ROUND_MARK, '本轮无可继续事项');
  assert.equal(kindOf('intention-created'), 'intention');
  assert.equal(kindOf('interest-noted'), 'interest');
  assert.equal(kindOf('plan-step-observed'), 'plan');
  assert.equal(kindOf('step-observed'), null);
  assert.equal(kindOf('intention-nope'), null);
  for (const x of [null, undefined, 3, {}, 'other', rv()]) assert.equal(kindOf(x), null);
  for (const t of Object.keys(STATUS_BY_TYPE)) assert.equal(kindOf(t), t.split('-')[0]);
});

test('makeIntentionEvent：产出 will 形状事件，可直接喂 willState', () => {
  const made = makeIntentionEvent({
    type: 'plan-step-observed', id: 'p1', by: 'her', source: { kind: 'her' }, seq: 2, refs: ['plan-1'],
    reviewAfter: T1, text: '做完第一步', strength: '中等', scope: 'work', predecessor: 'p0',
    conditions: ['c1'], dependencies: ['d1'], score: 9, sensitivity: 'x', createdAt: T0,
  });
  assert.deepEqual(made, { ok: true, reason: null, event: {
    type: 'plan-step-observed', id: 'p1', source: { kind: 'her' }, seq: 2, refs: ['plan-1'],
    review_after: T1, text: '做完第一步', strength: '中等', scope: 'work', predecessor: 'p0',
    conditions: ['c1'], dependencies: ['d1'],
  } });
  assert.deepEqual(Object.keys(made.event), ['type', 'id', 'source', 'seq', 'refs', 'review_after', 'text', 'strength', 'scope', 'predecessor', 'conditions', 'dependencies']);
  assert.equal(made.event.score, undefined); assert.equal(made.event.by, undefined); assert.equal(made.event.createdAt, undefined);
  const refsIn = ['exp:1']; const condIn = ['c'];
  const copied = makeIntentionEvent(input({ refs: refsIn, conditions: condIn, dependencies: ['d'] }));
  refsIn.push('x'); condIn.push('y');
  assert.deepEqual(copied.event.refs, ['exp:1']); assert.deepEqual(copied.event.conditions, ['c']); assert.deepEqual(copied.event.dependencies, ['d']);
  assert.notEqual(copied.event.refs, refsIn);
  const defaults = mk({ refs: [], conditions: undefined, dependencies: undefined, strength: undefined, scope: undefined, predecessor: undefined });
  assert.deepEqual([defaults.event.strength, defaults.event.scope, defaults.event.predecessor, defaults.event.review_after, defaults.event.conditions, defaults.event.dependencies], [null, null, null, null, [], []]);
  assert.equal(makeIntentionEvent(input({ source: undefined, by: 'her' })).ok, true);
  assert.equal(mk({ review_after: T1 }).ok, true);
  assert.equal(makeIntentionEvent(deepFreeze(input({ strength: '中等', reviewAfter: T1 }))).ok, true);
  assert.deepEqual(mk().event.source, { kind: 'her' });
  const it = willState([copied.event], { now: T2 });
  assert.deepEqual(it.problems, []);
  assert.equal(it.items[0].id, 'i1'); assert.equal(it.items[0].kind, 'intention'); assert.equal(it.items[0].status, 'open');
  const planEv = mk({ type: 'plan-proposed', id: 'p1', seq: 2, reviewAfter: '2026-12-01T00:00:00Z' }).event;
  assert.equal(willState([planEv], { now: T0 }).items[0].status, 'pending-reconfirm');
});

test('makeIntentionEvent：坏输入逐项拒绝，永不抛', () => {
  const sparseRefs = []; sparseRefs[1] = 'a';
  const protoRefs = new Array(1); const proto = Object.create(Array.prototype);
  proto[0] = 'inherited'; Object.setPrototypeOf(protoRefs, proto);
  const sparseCond = []; sparseCond[1] = 'c';
  const bad = [
    [input({ type: 'step-observed' }), 'bad-type'], [input({ type: 'intention-nope' }), 'bad-type'],
    [input({ type: 3 }), 'bad-type'], [input({ type: undefined }), 'bad-type'],
    [input({ by: 'system' }), 'not-her'], [input({ by: 'her', source: { kind: 'system' } }), 'not-her'],
    [input({ source: { kind: 'owner' } }), 'not-her'], [input({ source: undefined }), 'not-her'],
    [input({ source: 'system' }), 'not-her'], [input({ source: null }), 'not-her'],
    [input({ id: '' }), 'bad-id'], [input({ id: 3 }), 'bad-id'], [input({ id: undefined }), 'bad-id'],
    [input({ seq: 1.5 }), 'bad-seq'], [input({ seq: '1' }), 'bad-seq'], [input({ seq: undefined }), 'bad-seq'],
    [input({ refs: ['a', 1] }), 'bad-refs'], [input({ refs: 'a' }), 'bad-refs'], [input({ refs: undefined }), 'bad-refs'],
    [input({ refs: sparseRefs }), 'bad-refs'], [input({ refs: protoRefs }), 'bad-refs'],
    [input({ reviewAfter: 'x' }), 'bad-reviewAfter'], [input({ review_after: 3 }), 'bad-reviewAfter'],
    [input({ text: '' }), 'bad-text'], [input({ text: null }), 'bad-text'], [input({ text: undefined }), 'bad-text'],
    [input({ strength: 5 }), 'bad-strength'], [input({ strength: '' }), 'bad-strength'], [input({ strength: {} }), 'bad-strength'],
    [input({ scope: 123 }), 'bad-scope'], [input({ predecessor: 123 }), 'bad-predecessor'],
    [input({ conditions: 123 }), 'bad-plan-fields'], [input({ dependencies: [1] }), 'bad-plan-fields'],
    [input({ conditions: sparseCond }), 'bad-plan-fields'],
  ];
  for (const [x, why] of bad) assert.deepEqual(makeIntentionEvent(x), { ok: false, event: null, reason: why }, String(why));
  for (const x of [null, undefined, 'x', 3, [], () => {}, rv()]) assert.deepEqual(makeIntentionEvent(x), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent({ get type() { throw new Error('boom'); } }), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent({ ...input(), get text() { throw new Error('boom'); } }), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent(input({ refs: [new Proxy({}, { get() { throw new Error('boom'); } })] })), { ok: false, event: null, reason: 'bad-refs' });
});

test('willState 迁移：intention / interest / plan 全链路，终止态不复活', () => {
  const e = (seq, id, type, over = {}) => makeIntentionEvent(input({ seq, id, type, refs: [id], ...over })).event;
  const i = [e(1, 'i1', 'intention-created'), e(2, 'i1', 'intention-updated'), e(3, 'i1', 'intention-suspended'),
    e(4, 'i1', 'intention-resumed'), e(5, 'i1', 'intention-withdrawn'), e(6, 'i1', 'intention-updated')];
  assert.equal(willState(i.slice(0, 1)).items[0].status, 'open');
  assert.equal(willState(i.slice(0, 2)).items[0].status, 'open');
  assert.equal(willState(i.slice(0, 3)).items[0].status, 'suspended');
  assert.equal(willState(i.slice(0, 4)).items[0].status, 'open');
  assert.equal(willState(i).items[0].status, 'withdrawn');
  const n = [e(1, 'n1', 'interest-noted'), e(2, 'n1', 'interest-paused'), e(3, 'n1', 'interest-revisited'),
    e(4, 'n1', 'interest-ended'), e(5, 'n1', 'interest-revisited')];
  assert.equal(willState(n.slice(0, 2)).items[0].status, 'paused');
  assert.equal(willState(n.slice(0, 3)).items[0].status, 'open');
  assert.equal(willState(n).items[0].status, 'ended');
  const p = [e(1, 'p1', 'plan-proposed'), e(2, 'p1', 'plan-step-observed'), e(3, 'p1', 'plan-revised'),
    e(4, 'p1', 'plan-abandoned'), e(5, 'p1', 'plan-step-observed')];
  assert.equal(willState(p.slice(0, 2)).items[0].status, 'active');
  assert.equal(willState(p.slice(0, 3)).items[0].status, 'proposed');
  assert.equal(willState(p).items[0].status, 'abandoned');
  assert.equal(willState(p.slice(0, 2)).items[0].kind, 'plan');
});

test('effectivePlanStatus：plan 逾期 → pending-reconfirm；其余原样；坏 → null', () => {
  const p1 = { id: 'p1', kind: 'plan', status: 'active', review_after: T1, refs: [] };
  assert.equal(effectivePlanStatus(p1, T2), 'pending-reconfirm');
  assert.equal(effectivePlanStatus(p1, T1), 'active');
  assert.equal(effectivePlanStatus(p1, T0), 'active');
  assert.equal(effectivePlanStatus({ ...p1, reviewAfter: T1, review_after: undefined }, T2), 'pending-reconfirm');
  assert.equal(effectivePlanStatus({ ...p1, review_after: null }, T2), 'active');
  assert.equal(effectivePlanStatus({ ...p1, review_after: 'x' }, T2), 'active');
  assert.equal(effectivePlanStatus({ ...p1, kind: 'intention' }, T2), 'active');
  assert.equal(effectivePlanStatus({ ...p1, status: 'abandoned' }, T2), 'abandoned');
  assert.equal(effectivePlanStatus({ ...p1, status: 'pending-reconfirm' }, T2), 'pending-reconfirm');
  assert.equal(effectivePlanStatus({ ...p1, status: 'weird' }, T0), 'weird');
  assert.equal(effectivePlanStatus({ ...p1, status: 'weird' }, T2), 'pending-reconfirm');
  assert.equal(effectivePlanStatus(p1, 'nope'), 'active');
  assert.equal(effectivePlanStatus(p1, undefined), 'active');
  assert.equal(effectivePlanStatus(p1, new Date(T2)), 'pending-reconfirm');
  for (const x of [null, undefined, 'x', [], {}, { status: 3 }, rv()]) assert.equal(effectivePlanStatus(x, T2), null);
  assert.equal(effectivePlanStatus({ get status() { throw new Error('boom'); } }, T2), null);
  assert.equal(effectivePlanStatus({ ...p1, get review_after() { throw new Error('boom'); } }, T2), null);
  assert.equal(effectivePlanStatus(deepFreeze({ ...p1 }), T2), 'pending-reconfirm');
});

test('activeIntentions：终态过滤 / pending-reconfirm 保留 / 空标 / 坏条目 fail-closed', () => {
  const items = [
    { id: 'i1', kind: 'intention', status: 'open', refs: ['e1'], text: 't' },
    { id: 'i2', kind: 'intention', status: 'withdrawn', refs: [] },
    { id: 'n1', kind: 'interest', status: 'ended', refs: [] },
    { id: 'p1', kind: 'plan', status: 'active', review_after: T1, refs: ['e2'] },
  ];
  const frozen = deepFreeze(structuredClone(items));
  const a = activeIntentions(frozen, T2);
  assert.deepEqual(a, { ok: true, active: [
    { id: 'i1', kind: 'intention', status: 'open', refs: ['e1'] },
    { id: 'p1', kind: 'plan', status: 'pending-reconfirm', refs: ['e2'] },
  ], mark: null });
  assert.notEqual(a.active[0], frozen[0]); assert.notEqual(a.active[0].refs, frozen[0].refs);
  assert.deepEqual(activeIntentions([], T2), { ok: true, active: [], mark: EMPTY_ROUND_MARK });
  assert.deepEqual(activeIntentions([{ id: 'i1', kind: 'intention', status: 'withdrawn', refs: [] }], T2), { ok: true, active: [], mark: EMPTY_ROUND_MARK });
  const kept = activeIntentions([
    { id: 'i1', kind: 'intention', status: 'suspended', refs: [] },
    { id: 'in1', kind: 'interest', status: 'paused', refs: [] },
    { id: 'i2', kind: 'intention', status: 'pending-reconfirm', refs: [] },
  ], T2);
  assert.deepEqual(kept.active.map((x) => x.status), ['suspended', 'paused', 'pending-reconfirm']);
  const okItem = { id: 'ok', kind: 'interest', status: 'open', refs: ['r'] };
  const sparseRefs = []; sparseRefs[1] = 'a';
  const protoRefs = new Array(1); const proto = Object.create(Array.prototype);
  proto[0] = 'inherited'; Object.setPrototypeOf(protoRefs, proto);
  const sparseItems = []; sparseItems[1] = okItem;
  const bads = [null, {}, 'x', 3, rv(),
    [null], [{}], [{ id: '', kind: 'intention', status: 'open', refs: [] }],
    [{ id: 'x', kind: 'other', status: 'open', refs: [] }],
    [{ id: 'x', kind: 'intention', status: '', refs: [] }],
    [{ id: 'x', kind: 'intention', status: 3, refs: [] }],
    [{ get id() { throw new Error('boom'); } }],
    [{ id: 'x', kind: 'intention', status: 'open', refs: 'r' }],
    [{ id: 'x', kind: 'intention', status: 'open', refs: [1] }],
    [{ id: 'x', kind: 'intention', status: 'open', refs: sparseRefs }],
    [{ id: 'x', kind: 'intention', status: 'open', refs: protoRefs }],
    [{ id: 'x', kind: 'intention', status: 'open' }],
    sparseItems, [okItem, null], [{ ...okItem, get refs() { throw new Error('boom'); } }]];
  for (const x of bads) assert.deepEqual(activeIntentions(x, T2), { ok: false, active: null, mark: null });
  assert.deepEqual(activeIntentions([okItem], T2), { ok: true, active: [{ id: 'ok', kind: 'interest', status: 'open', refs: ['r'] }], mark: null });
  const arrThrow = []; Object.defineProperty(arrThrow, 0, { get() { throw new Error('boom'); } }); arrThrow.length = 1;
  assert.deepEqual(activeIntentions(arrThrow, T2), { ok: false, active: null, mark: null });
});

test('canWithdraw：未终态 true、终态 false、坏 false', () => {
  for (const s of ['open', 'suspended', 'paused', 'pending-reconfirm', 'proposed', 'active']) assert.equal(canWithdraw({ id: 'i1', status: s }), true);
  for (const s of TERMINAL_STATUSES) assert.equal(canWithdraw({ id: 'i1', status: s }), false);
  for (const x of [null, undefined, 'x', [], {}, { id: 'i1' }, { id: '', status: 'open' }, { id: 3, status: 'open' },
    { id: 'i1', status: 3 }, rv(), { get id() { throw new Error('boom'); } },
    deepFreeze({ id: 'i1', status: 'withdrawn' })]) assert.equal(canWithdraw(x), false);
  assert.equal(canWithdraw(deepFreeze({ id: 'i1', status: 'open' })), true);
});

test('core-175：willState refs 稀疏洞 / 原型继承值 → 非自身字符串数组，进 problems 且不生效', () => {
  const holeOut = willState([ev(1, 'h1', 'intention-created', { refs: ['a', , 'b'] })]);
  assert.deepEqual(holeOut.items, []);
  assert.deepEqual(holeOut.problems, [{ seq: 1, why: 'refs 必须是字符串数组' }]);
  const proto = Object.create(Array.prototype);
  proto[1] = 'inherited';
  const inheritedRefs = ['a'];
  inheritedRefs.length = 2;
  Object.setPrototypeOf(inheritedRefs, proto);
  assert.equal(inheritedRefs[1], 'inherited');
  const inhOut = willState([ev(2, 'h2', 'intention-created', { refs: inheritedRefs })]);
  assert.deepEqual(inhOut.items, []);
  assert.deepEqual(inhOut.problems, [{ seq: 2, why: 'refs 必须是字符串数组' }]);
  const ok = willState([
    ev(3, 'h3', 'intention-created', { refs: ['a', 'b'] }),
    ev(4, 'h4', 'intention-created', { refs: [] }),
  ]);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.items.map((it) => it.id), ['h3', 'h4']);
});

test('读层纯函数：深冻结不抛、两次一致、不改入参、无 score', () => {
  const raw = deepFreeze([{ id: 'i1', kind: 'intention', status: 'open', refs: ['r'] }]);
  const snap = JSON.stringify(raw);
  const first = activeIntentions(raw, T2);
  assert.deepEqual(activeIntentions(raw, T2), first);
  assert.equal(JSON.stringify(raw), snap);
  assert.equal(JSON.stringify(first).includes('score'), false);
  assert.deepEqual(Object.keys(first.active[0]), ['id', 'kind', 'status', 'refs']);
  const inp = deepFreeze(input({ refs: ['a'], conditions: ['c'], dependencies: ['d'] }));
  const inSnap = JSON.stringify(inp);
  const made = makeIntentionEvent(inp);
  assert.deepEqual(makeIntentionEvent(inp), made);
  assert.equal(JSON.stringify(inp), inSnap);
  assert.equal(JSON.stringify(made).includes('score'), false);
  assert.equal(canWithdraw(deepFreeze({ id: 'i1', status: 'open' })), true);
});
