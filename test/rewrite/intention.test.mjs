import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_TYPES, KINDS, STATUSES, TERMINAL_STATUSES, EMPTY_ROUND_MARK, kindOf, makeIntentionEvent, reduceIntentions, effectivePlanStatus, activeIntentions, canWithdraw } from '../../src/intention.js';
const T0 = '2026-12-15T10:00:00Z', T1 = '2026-12-16T00:00:00Z', T2 = '2026-12-17T00:00:00Z';
const ev = (o = {}) => ({ type: 'intention-created', id: 'i1', by: 'her', text: '想学画画', refs: [], scope: null, createdAt: T0, ...o });
const mk = (o) => makeIntentionEvent(ev(o));
const rv = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) deepFreeze(o[k]); } return o; };
test('constants and kindOf', () => {
  assert.equal(EVENT_TYPES.length, 13);
  for (const c of [EVENT_TYPES, KINDS, STATUSES, TERMINAL_STATUSES]) assert.ok(Object.isFrozen(c));
  assert.deepEqual(KINDS, ['intention', 'interest', 'plan']);
  assert.deepEqual(STATUSES, ['open', 'suspended', 'paused', 'withdrawn', 'ended', 'abandoned', 'needs-reconfirm']);
  assert.deepEqual(TERMINAL_STATUSES, ['withdrawn', 'ended', 'abandoned']); assert.equal(EMPTY_ROUND_MARK, '本轮无可继续事项');
  for (const t of EVENT_TYPES) assert.equal(kindOf(t), t.startsWith('intention-') ? 'intention' : t.startsWith('interest-') ? 'interest' : 'plan');
  for (const x of ['other', null, 3]) assert.equal(kindOf(x), null);
});
test('makeIntentionEvent valid shape', () => {
  const valid = makeIntentionEvent({ type: 'intention-created', id: 'i1', by: 'her', text: '想学画画', strength: '中等', refs: ['exp:1'], scope: 'hobby', createdAt: T0 });
  assert.equal(valid.ok, true); assert.equal(valid.reason, null);
  assert.deepEqual(valid.event, { type: 'intention-created', id: 'i1', by: 'her', text: '想学画画', strength: '中等', refs: ['exp:1'], scope: 'hobby', createdAt: T0, reviewAfter: null, predecessor: null, conditions: [], dependencies: [] });
  assert.deepEqual(Object.keys(valid.event), ['type', 'id', 'by', 'text', 'strength', 'refs', 'scope', 'createdAt', 'reviewAfter', 'predecessor', 'conditions', 'dependencies']);
  assert.equal(mk({ source: 'her', strength: undefined, reviewAfter: undefined, conditions: undefined, dependencies: undefined, predecessor: undefined, scope: undefined }).ok, true);
  const extra = mk({ sensitivity: 'x', score: 9 }).event;
  assert.equal(extra.sensitivity, undefined); assert.equal(extra.score, undefined); assert.equal(mk({}).event.strength, null);
  const refsIn = ['exp:1'], copied = makeIntentionEvent(ev({ refs: refsIn, conditions: ['c'], dependencies: ['d'] }));
  refsIn.push('x'); assert.deepEqual(copied.event.refs, ['exp:1']); assert.notEqual(copied.event.refs, refsIn);
  assert.equal(makeIntentionEvent(deepFreeze(ev({ strength: '中等' }))).ok, true);
});
test('makeIntentionEvent rejections', () => {
  const bad = [
    [ev({ by: 'system' }), 'not-her'], [ev({ by: undefined }), 'not-her'], [ev({ source: 'system' }), 'not-her'],
    [ev({ source: 'auto' }), 'not-her'], [ev({ source: 'model' }), 'not-her'], [ev({ source: null }), 'not-her'],
    [ev({ strength: 5 }), 'bad-strength'], [ev({ strength: '' }), 'bad-strength'], [ev({ strength: {} }), 'bad-strength'],
    [ev({ id: '' }), 'bad-id'], [ev({ id: 3 }), 'bad-id'], [ev({ id: undefined }), 'bad-id'],
    [ev({ text: '' }), 'bad-text'], [ev({ text: null }), 'bad-text'], [ev({ text: undefined }), 'bad-text'],
    [ev({ refs: ['a', 1] }), 'bad-refs'], [ev({ refs: 'a' }), 'bad-refs'], [ev({ refs: undefined }), 'bad-refs'],
    [ev({ scope: 123 }), 'bad-scope'], [ev({ createdAt: 'x' }), 'bad-createdAt'], [ev({ createdAt: 3 }), 'bad-createdAt'],
    [ev({ createdAt: undefined }), 'bad-createdAt'], [ev({ reviewAfter: 'x' }), 'bad-reviewAfter'],
    [ev({ predecessor: 123 }), 'bad-predecessor'], [ev({ conditions: 123 }), 'bad-plan-fields'], [ev({ dependencies: [1] }), 'bad-plan-fields'],
    [ev({ type: 'other' }), 'bad-type'], [ev({ type: 'intention-nope' }), 'bad-type'], [ev({ type: 3 }), 'bad-type'],
  ];
  for (const [input, why] of bad) assert.deepEqual(makeIntentionEvent(input), { ok: false, event: null, reason: why }, why);
});
test('makeIntentionEvent never throws on bad inputs', () => {
  for (const x of [null, undefined, 'x', 3, [], () => {}]) assert.deepEqual(makeIntentionEvent(x), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent({ get type() { throw new Error('boom'); } }), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent(rv()), { ok: false, event: null, reason: 'bad-input' });
  assert.deepEqual(makeIntentionEvent(ev({ refs: [new Proxy({}, { get() { throw new Error('boom'); } })] })), { ok: false, event: null, reason: 'bad-refs' });
  assert.deepEqual(makeIntentionEvent({ ...ev(), get text() { throw new Error('boom'); } }), { ok: false, event: null, reason: 'bad-input' });
});
test('reduceIntentions intention lifecycle', () => {
  const seq = [
    ev(), ev({ type: 'intention-updated', text: 'text2', reviewAfter: T1, scope: 'hobby', strength: '中等' }),
    ev({ type: 'intention-suspended', text: 'text2' }), ev({ type: 'intention-resumed', text: 'text2' }),
    ev({ type: 'intention-withdrawn', text: 'text2' }), ev({ type: 'intention-updated', text: 'after' }),
  ];
  for (let n = 0; n < 5; n++) assert.equal(reduceIntentions(seq.slice(0, n + 1)).items[0].status, ['open', 'open', 'suspended', 'open', 'withdrawn'][n]);
  assert.equal(reduceIntentions(seq.slice(0, 2)).items[0].reviewAfter, T1);
  const r = reduceIntentions(seq);
  assert.equal(r.ok, true); assert.deepEqual(r.problems, [{ index: 5, why: 'terminal' }]);
  assert.deepEqual(r.items, [{ id: 'i1', kind: 'intention', status: 'withdrawn', text: 'text2', strength: null, refs: [], scope: null, createdAt: T0, reviewAfter: null, predecessor: null, conditions: [], dependencies: [] }]);
  const hold = reduceIntentions([ev(), ev({ type: 'intention-suspended', text: 'a' }), ev({ type: 'intention-suspended', text: 'a' }), ev({ type: 'intention-resumed', text: 'a' }), ev({ type: 'intention-resumed', text: 'a' })]);
  assert.deepEqual(hold.problems, []); assert.equal(hold.items[0].status, 'open');
});
test('reduceIntentions interest and plan lifecycles', () => {
  const ir = reduceIntentions([
    ev({ type: 'interest-noted', id: 'in1', text: '画画' }), ev({ type: 'interest-paused', id: 'in1', text: '画画' }),
    ev({ type: 'interest-paused', id: 'in1', text: '画画' }), ev({ type: 'interest-revisited', id: 'in1', text: '画画' }),
    ev({ type: 'interest-revisited', id: 'in1', text: '画画' }), ev({ type: 'interest-ended', id: 'in1', text: '画画' }),
    ev({ type: 'interest-revisited', id: 'in1', text: '画画' }),
  ]);
  assert.deepEqual(ir.problems, [{ index: 6, why: 'terminal' }]);
  assert.equal(ir.items[0].status, 'ended'); assert.equal(ir.items[0].kind, 'interest'); assert.equal(ir.items[0].text, '画画');
  const pr = reduceIntentions([
    ev({ type: 'plan-proposed', id: 'p1', text: 'p0', conditions: ['c1'], dependencies: ['d1'], reviewAfter: T1 }),
    ev({ type: 'step-observed', id: 'p1', text: 'p1' }), ev({ type: 'plan-revised', id: 'p1', text: 'p2', strength: '偏强' }),
    ev({ type: 'plan-abandoned', id: 'p1', text: 'p2', strength: '偏强' }), ev({ type: 'plan-revised', id: 'p1', text: 'p3' }),
  ]);
  assert.deepEqual(pr.problems, [{ index: 4, why: 'terminal' }]);
  assert.equal(pr.items[0].status, 'abandoned'); assert.equal(pr.items[0].kind, 'plan'); assert.equal(pr.items[0].text, 'p2'); assert.equal(pr.items[0].strength, '偏强'); assert.equal(pr.items[0].createdAt, T0);
  const mid = reduceIntentions([ev({ type: 'plan-proposed', id: 'p1', conditions: ['c1'], dependencies: ['d1'] }), ev({ type: 'step-observed', id: 'p1', text: 'p1' })]).items[0];
  assert.deepEqual(mid.conditions, []); assert.deepEqual(mid.dependencies, []);
});
test('reduceIntentions problems', () => {
  const r = reduceIntentions([
    ev(), ev({ type: 'interest-noted', id: 'i1' }), ev({ id: 'i1' }), ev({ type: 'interest-paused', id: 'i1', text: 't' }),
    ev({ type: 'intention-updated', id: 'nope', text: 't' }), ev({ strength: 5 }), ev({ type: 'intention-withdrawn', text: 't' }), ev({ id: 'i1' }),
  ]);
  assert.deepEqual(r.problems, [
    { index: 1, why: 'kind-mismatch' }, { index: 2, why: 'duplicate-create' }, { index: 3, why: 'kind-mismatch' },
    { index: 4, why: 'unknown-id' }, { index: 5, why: 'bad-strength' }, { index: 7, why: 'duplicate-create' },
  ]);
  assert.equal(r.items.length, 1); assert.equal(r.items[0].status, 'withdrawn');
});
test('reduceIntentions overwrite semantics', () => {
  const item = reduceIntentions([
    ev({ scope: 'hobby', strength: '中等', refs: ['a'], predecessor: 'e0', conditions: ['c'], dependencies: ['d'] }),
    ev({ type: 'intention-updated', text: '新', refs: ['b'], scope: 'work', strength: '强', predecessor: 'e1', conditions: ['c2'], dependencies: ['d2'] }),
    ev({ type: 'intention-updated', text: '清空' }),
  ]).items[0];
  assert.deepEqual(item, { id: 'i1', kind: 'intention', status: 'open', text: '清空', strength: null, refs: [], scope: null, createdAt: T0, reviewAfter: null, predecessor: null, conditions: [], dependencies: [] });
});
test('reduceIntentions bad inputs, immutability, determinism', () => {
  for (const x of [null, undefined, {}, 'x', 1]) assert.deepEqual(reduceIntentions(x), { ok: false, items: null, problems: null });
  assert.deepEqual(reduceIntentions(rv()), { ok: false, items: null, problems: null });
  const throwingArr = [ev()]; Object.defineProperty(throwingArr, 0, { get() { throw new Error('boom'); } });
  assert.deepEqual(reduceIntentions(throwingArr), { ok: false, items: null, problems: null });
  const sparseEv = []; sparseEv[1] = ev();
  const sp = reduceIntentions(sparseEv);
  assert.deepEqual(sp.problems, [{ index: 0, why: 'bad-input' }]); assert.equal(sp.items.length, 1);
  const raw = deepFreeze([
    ev({ scope: 'hobby', refs: ['exp:1'], conditions: ['c'], dependencies: ['d'] }),
    ev({ type: 'intention-updated', text: 't2', reviewAfter: T1, refs: ['exp:2'], strength: '中等', scope: 'hobby' }),
    ev({ type: 'interest-noted', id: 'in1', text: '主题', refs: ['exp:3'] }), ev({ type: 'plan-proposed', id: 'p1', text: '计划', reviewAfter: T1 }),
  ]);
  const snap = JSON.stringify(raw), a = reduceIntentions(raw), b = reduceIntentions(raw);
  assert.deepEqual(a, b); assert.equal(JSON.stringify(raw), snap); assert.deepEqual(a.problems, []); assert.deepEqual(a.items.map((x) => x.id), ['i1', 'in1', 'p1']);
});
test('effectivePlanStatus', () => {
  const p1 = { id: 'p1', kind: 'plan', status: 'open', reviewAfter: T1, refs: [], text: '计划' };
  assert.equal(effectivePlanStatus(p1, T2), 'needs-reconfirm'); assert.equal(effectivePlanStatus(p1, T1), 'open'); assert.equal(effectivePlanStatus(p1, T0), 'open');
  assert.equal(effectivePlanStatus({ ...p1, reviewAfter: null }, T2), 'open'); assert.equal(effectivePlanStatus({ ...p1, kind: 'intention' }, T2), 'open');
  assert.equal(effectivePlanStatus({ ...p1, status: 'suspended' }, T2), 'suspended'); assert.equal(effectivePlanStatus({ ...p1, status: 'weird' }, T2), null);
  assert.equal(effectivePlanStatus(p1, 'nope'), 'open'); assert.equal(effectivePlanStatus(p1, undefined), 'open');
  for (const x of [null, undefined, 'x', [], rv()]) assert.equal(effectivePlanStatus(x, T2), null);
  assert.equal(effectivePlanStatus({ get status() { throw new Error('boom'); } }, T2), null);
  assert.equal(effectivePlanStatus(deepFreeze(structuredClone(p1)), T2), 'needs-reconfirm');
});
test('activeIntentions', () => {
  const r = reduceIntentions([
    ev({ id: 'i1' }), ev({ type: 'intention-withdrawn', id: 'i1', text: 'x' }),
    ev({ id: 'i2', text: '想散步', refs: ['exp:2'], scope: 'daily' }), ev({ type: 'plan-proposed', id: 'p1', text: '写计划', reviewAfter: T1 }),
  ]);
  const now = T2, a = activeIntentions(r.items, now);
  assert.deepEqual(a, { ok: true, mark: null, active: [{ id: 'i2', kind: 'intention', status: 'open', refs: ['exp:2'], text: '想散步' }, { id: 'p1', kind: 'plan', status: 'needs-reconfirm', refs: [], text: '写计划' }] });
  assert.notEqual(a.active[0], r.items[1]); assert.notEqual(a.active[0].refs, r.items[1].refs);
  assert.deepEqual(activeIntentions([], now), { ok: true, active: [], mark: EMPTY_ROUND_MARK });
  assert.deepEqual(activeIntentions([{ id: 'i1', kind: 'intention', status: 'withdrawn', refs: [], text: 't' }], now), { ok: true, active: [], mark: EMPTY_ROUND_MARK });
  const kept = activeIntentions([{ id: 'i1', kind: 'intention', status: 'suspended', refs: [], text: '搁置' }, { id: 'in1', kind: 'interest', status: 'paused', refs: [], text: '兴趣' }, { id: 'i2', kind: 'intention', status: 'needs-reconfirm', refs: [], text: '待确认' }], now);
  assert.deepEqual(kept.active.map((x) => x.status), ['suspended', 'paused', 'needs-reconfirm']);
  const okItem = { id: 'ok', kind: 'interest', status: 'open', text: '留', refs: ['r'] };
  const sparseRefs = []; sparseRefs[1] = 'a';
  for (const bad of [[null], [{}], [{ id: '', kind: 'intention', status: 'open', text: 't', refs: [] }], [{ id: 'x', kind: 'intention', status: 'bogus', text: 't', refs: [] }], [{ get id() { throw new Error('boom'); } }], [{ id: 'x', kind: 'intention', status: 'open', text: 't', refs: 'r' }], [{ id: 'x', kind: 'intention', status: 'open', text: 't', refs: [1] }], [{ id: 'x', kind: 'intention', status: 'open', text: 't', refs: sparseRefs }], [{ ...okItem, text: 3 }], [{ ...okItem, kind: 'other' }], [okItem, null]]) assert.deepEqual(activeIntentions(bad, now), { ok: false, active: null, mark: null });
  assert.deepEqual(activeIntentions([okItem], now), { ok: true, active: [{ id: 'ok', kind: 'interest', status: 'open', refs: ['r'], text: '留' }], mark: null });
  for (const x of [null, {}, 'x', 3, rv()]) assert.deepEqual(activeIntentions(x, now), { ok: false, active: null, mark: null });
  const arrThrow = []; Object.defineProperty(arrThrow, 0, { get() { throw new Error('boom'); } }); arrThrow.length = 1;
  assert.deepEqual(activeIntentions(arrThrow, now), { ok: false, active: null, mark: null });
  const fz = deepFreeze(structuredClone(r.items));
  assert.equal(effectivePlanStatus(fz[2], now), 'needs-reconfirm'); assert.equal(activeIntentions(fz, now).active.length, 2); assert.equal(canWithdraw(fz[1]), true);
});
test('canWithdraw', () => {
  for (const s of ['open', 'suspended', 'paused', 'needs-reconfirm']) assert.equal(canWithdraw({ id: 'i1', status: s }), true);
  for (const s of TERMINAL_STATUSES) assert.equal(canWithdraw({ id: 'i1', status: s }), false);
  assert.equal(canWithdraw({ id: 'i1' }), true);
  for (const x of [null, undefined, 'x', [], {}, { id: '' }, { id: 3 }, rv(), { get id() { throw new Error('boom'); } }]) assert.equal(canWithdraw(x), false);
  assert.equal(canWithdraw(deepFreeze({ id: 'i1', status: 'open' })), true);
});
test('no score field anywhere', () => {
  const item = reduceIntentions([ev({ type: 'plan-proposed', id: 'p1' })]).items[0];
  assert.ok(!Object.keys(item).includes('score'));
  const act = activeIntentions([item], T0);
  assert.deepEqual(Object.keys(act.active[0]), ['id', 'kind', 'status', 'refs', 'text']);
  assert.equal(JSON.stringify([item, act]).includes('score'), false);
});
