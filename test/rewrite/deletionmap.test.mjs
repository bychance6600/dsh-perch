import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PATCH10_EVENT_TYPES as TYPES, RESET_EVENT_TYPES, DELETION_EVENT_TYPES, DATA_SCOPES,
  DELETION_COVERAGE_TABLE, DELETION_AUDIT_KEYS, DELETION_AUDIT_RESULT,
  makeLifecycleEvent, deletionVerdict, makeDeletionAudit, isMinimalAudit, crossEpochAccess,
} from '../../src/deletionmap.js';

const SCOPES = [...DATA_SCOPES];
const ZERO = Object.fromEntries(SCOPES.map((s) => [s, 0]));
const BASE = { type: 'reset-completed', operator: 'owner', ts: '2026-12-16T00:00:00Z', scopes: ['ledger', 'derived'], epoch: 2 };
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v !== null && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
const revoked = () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; };
const EV = (over = {}) => makeLifecycleEvent({ ...BASE, ...over });

test('deletionmap 常量冻结且值对', () => {
  assert.deepEqual([...TYPES], ['identity-configured', 'identity-corrected', 'reset-started', 'reset-completed', 'deletion-requested', 'deletion-completed']);
  assert.deepEqual([...RESET_EVENT_TYPES], ['reset-started', 'reset-completed']);
  assert.deepEqual([...DELETION_EVENT_TYPES], ['deletion-requested', 'deletion-completed']);
  assert.deepEqual(SCOPES, ['ledger', 'derived', 'media', 'workspace', 'logs', 'backups', 'keys', 'channel-residue']);
  assert.deepEqual(DELETION_COVERAGE_TABLE.map((r) => [r.scope, r.action]), [
    ['ledger', 'clear'], ['derived', 'clear'], ['media', 'clear'], ['workspace', 'clear'],
    ['logs', 'clear'], ['backups', 'expire'], ['keys', 'destroy'], ['channel-residue', 'request-removal'],
  ]);
  assert.deepEqual([...DELETION_AUDIT_KEYS], ['deletedAt', 'scopes', 'result']);
  assert.equal(DELETION_AUDIT_RESULT, 'no-recoverable-content');
  for (const arr of [TYPES, RESET_EVENT_TYPES, DELETION_EVENT_TYPES, DATA_SCOPES, DELETION_COVERAGE_TABLE, DELETION_AUDIT_KEYS]) assert.equal(Object.isFrozen(arr), true);
  for (const f of [() => TYPES.push('x'), () => DELETION_EVENT_TYPES.pop(), () => DATA_SCOPES.push('x'), () => DELETION_COVERAGE_TABLE.push({}), () => DELETION_AUDIT_KEYS.push('x')]) assert.throws(f, TypeError);
  for (const row of DELETION_COVERAGE_TABLE) {
    assert.equal(Object.isFrozen(row), true);
    assert.throws(() => { row.action = 'x'; }, TypeError);
  }
});

test('makeLifecycleEvent 合法事件与形状', () => {
  const r = makeLifecycleEvent(BASE);
  assert.deepEqual(r, { ok: true, reason: null, event: { kind: 'reset-completed', type: 'reset-completed', operator: 'owner', ts: '2026-12-16T00:00:00Z', scopes: ['ledger', 'derived'], epoch: 2, auditRefs: [] } });
  assert.deepEqual(Object.keys(r.event), ['kind', 'type', 'operator', 'ts', 'scopes', 'epoch', 'auditRefs']);
  for (const type of TYPES) {
    const x = makeLifecycleEvent({ ...BASE, type, ts: 1, epoch: 'e1', auditRefs: ['a', 'b'] });
    assert.equal(x.ok, true);
    assert.equal(x.reason, null);
    assert.deepEqual(x.event, { kind: type, type, operator: 'owner', ts: 1, scopes: ['ledger', 'derived'], epoch: 'e1', auditRefs: ['a', 'b'] });
  }
  const y = makeLifecycleEvent({ ...BASE, content: '秘密', kind: 'other' });
  assert.deepEqual(Object.keys(y.event), ['kind', 'type', 'operator', 'ts', 'scopes', 'epoch', 'auditRefs']);
  assert.equal('content' in y.event, false);
  assert.equal(EV({ ts: 0, epoch: 0 }).ok, true);
  assert.equal(EV({ scopes: SCOPES }).ok, true);
  assert.equal('score' in r, false);
});

test('makeLifecycleEvent 字段白名单与坏值 reason', () => {
  const bad = (over, reason) => assert.deepEqual(EV(over), { ok: false, event: null, reason }, reason);
  for (const type of ['weird', 'reset', '', 1, null, undefined]) bad({ type }, 'bad-type');
  for (const operator of ['', 1, null, undefined]) bad({ operator }, 'bad-operator');
  for (const ts of [null, '', NaN, Infinity, -Infinity, true, {}]) bad({ ts }, 'bad-ts');
  for (const scopes of [[], ['weird'], ['ledger', 'weird'], ['ledger', 1], 'ledger', null, undefined]) bad({ scopes }, 'bad-scopes');
  for (const epoch of [-1, 1.5, NaN, Infinity, '', null, {}, [], true]) bad({ epoch }, 'bad-epoch');
  for (const auditRefs of ['a', {}, null, 1, ['a', 1], ['a', undefined]]) bad({ auditRefs }, 'bad-auditRefs');
  assert.equal(EV({ epoch: 'e1' }).ok, true);
  assert.equal(EV({ auditRefs: [] }).ok, true);
});

test('makeLifecycleEvent 坏 input/稀疏/getter 抛错/撤销 Proxy/深冻结不改入参', () => {
  const BAD = { ok: false, event: null, reason: 'bad-input' };
  for (const v of [undefined, null, [], ['x'], 'x', 1, true, () => {}, new Date(), new Map(), Symbol('s'), 1n, revoked()]) assert.deepEqual(makeLifecycleEvent(v), BAD);
  const sparse = { ...BASE };
  delete sparse.operator;
  assert.equal(makeLifecycleEvent(sparse).reason, 'bad-operator');
  assert.equal(makeLifecycleEvent({ ...BASE, scopes: new Array(2) }).reason, 'bad-scopes');
  assert.equal(makeLifecycleEvent({ ...BASE, auditRefs: new Array(2) }).reason, 'bad-auditRefs');
  for (const [k, reason] of [['type', 'bad-type'], ['operator', 'bad-operator'], ['ts', 'bad-ts'], ['scopes', 'bad-scopes'], ['epoch', 'bad-epoch']]) {
    assert.equal(makeLifecycleEvent(Object.freeze({ ...BASE, get [k]() { throw new Error('boom'); } })).reason, reason, k);
  }
  assert.deepEqual(makeLifecycleEvent(Object.freeze({ ...BASE, get auditRefs() { throw new Error('boom'); } })), makeLifecycleEvent(BASE));
  const arrGetter = ['ledger'];
  Object.defineProperty(arrGetter, 1, { get() { throw new Error('boom'); }, enumerable: true });
  arrGetter.length = 2;
  assert.equal(makeLifecycleEvent({ ...BASE, scopes: arrGetter }).reason, 'bad-scopes');
  const input = deepFreeze({ ...BASE, scopes: ['ledger', 'media'], auditRefs: ['r1'] });
  const snap = JSON.stringify(input);
  const a = makeLifecycleEvent(input);
  const b = makeLifecycleEvent(input);
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(input), snap);
  assert.notEqual(a.event, b.event);
  assert.notEqual(a.event.scopes, input.scopes);
  assert.notEqual(a.event.auditRefs, input.auditRefs);
  a.event.scopes.push('keys');
  a.event.auditRefs.push('x');
  assert.equal(b.event.scopes.length, 2);
  assert.equal(b.event.auditRefs.length, 1);
  assert.deepEqual(input.scopes, ['ledger', 'media']);
});

test('deletionVerdict 八项全 0 才通过，缺项 fail-closed、非法残余值整次 bad-input', () => {
  const pass = { ok: true, pass: true, failedScopes: [], reason: null };
  const badOut = { ok: false, pass: false, failedScopes: null, reason: 'bad-input' };
  assert.deepEqual(deletionVerdict({ residuals: ZERO }), pass);
  assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, media: -0 } }), pass);
  assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, extra: 5, content: 'x' } }), pass);
  for (const scope of SCOPES) assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, [scope]: 1 } }), { ok: true, pass: false, failedScopes: [scope], reason: 'residuals-nonzero' }, scope);
  const miss = { ...ZERO };
  delete miss.logs;
  assert.deepEqual(deletionVerdict({ residuals: miss }), { ok: true, pass: false, failedScopes: ['logs'], reason: 'residuals-nonzero' });
  const multi = { ...ZERO, 'channel-residue': 2, logs: 3 };
  delete multi.media;
  delete multi.keys;
  assert.deepEqual(deletionVerdict({ residuals: multi }), { ok: true, pass: false, failedScopes: ['media', 'logs', 'keys', 'channel-residue'], reason: 'residuals-nonzero' });
  for (const badVal of [-1, 0.5, 1.5, NaN, Infinity, -Infinity, '0', null, undefined, true, {}, []]) {
    assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, media: badVal } }), badOut);
  }
  // 合法 >0 与非法值混在一起：整次 bad-input，不返回部分 failedScopes
  assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, media: 5, keys: -1, logs: NaN } }), badOut);
  const noProto = Object.assign(Object.create(null), ZERO);
  assert.deepEqual(deletionVerdict({ residuals: noProto }), pass);
  assert.deepEqual(deletionVerdict({ residuals: { ...ZERO, get keys() { throw new Error('boom'); } } }), badOut);
  for (const v of [undefined, null, [], 'x', 1, true, () => {}, {}, { residuals: null }, { residuals: [] }, { residuals: 'x' }, { residuals: new Map() }, revoked()]) assert.deepEqual(deletionVerdict(v), badOut);
  assert.deepEqual(deletionVerdict(Object.freeze({ get residuals() { throw new Error('boom'); } })), badOut);
  const frozen = deepFreeze({ residuals: { ...ZERO } });
  const snap = JSON.stringify(frozen);
  assert.deepEqual(deletionVerdict(frozen), pass);
  assert.deepEqual(deletionVerdict(frozen), deletionVerdict(frozen));
  assert.equal(JSON.stringify(frozen), snap);
  assert.equal('score' in deletionVerdict(frozen), false);
});

test('makeDeletionAudit 只留三字段并丢弃其它键', () => {
  const r = makeDeletionAudit({ deletedAt: '2026-12-16T00:00:00Z', scopes: ['ledger', 'media'], content: '秘密正文', result: 'x', extra: { a: 1 } });
  assert.deepEqual(r, { ok: true, audit: { deletedAt: '2026-12-16T00:00:00Z', scopes: ['ledger', 'media'], result: DELETION_AUDIT_RESULT }, reason: null });
  assert.deepEqual(Object.keys(r.audit), ['deletedAt', 'scopes', 'result']);
  assert.equal('content' in r.audit, false);
  assert.equal('extra' in r.audit, false);
  assert.equal(isMinimalAudit(r.audit), true);
  assert.equal(makeDeletionAudit({ deletedAt: 0, scopes: SCOPES }).ok, true);
  assert.equal(makeDeletionAudit({ deletedAt: 1.5, scopes: ['ledger'] }).ok, true);
  for (const deletedAt of ['', undefined, null, NaN, Infinity, -Infinity, true, {}]) {
    assert.deepEqual(makeDeletionAudit({ deletedAt, scopes: ['ledger'] }), { ok: false, audit: null, reason: 'bad-deletedAt' });
  }
  for (const scopes of [[], ['weird'], ['ledger', 'weird'], ['ledger', 1], 'ledger', null, undefined, new Array(2)]) {
    assert.deepEqual(makeDeletionAudit({ deletedAt: 't', scopes }), { ok: false, audit: null, reason: 'bad-scopes' });
  }
  for (const v of [undefined, null, [], ['x'], 'x', 1, true, () => {}, revoked()]) assert.deepEqual(makeDeletionAudit(v), { ok: false, audit: null, reason: 'bad-input' });
  assert.equal(makeDeletionAudit(Object.freeze({ get deletedAt() { throw new Error('boom'); }, get scopes() { throw new Error('boom'); } })).reason, 'bad-deletedAt');
  assert.equal(makeDeletionAudit({ deletedAt: 't', get scopes() { throw new Error('boom'); } }).reason, 'bad-scopes');
  const input = deepFreeze({ deletedAt: 5, scopes: ['keys'] });
  const a1 = makeDeletionAudit(input);
  const a2 = makeDeletionAudit(input);
  assert.deepEqual(a1, a2);
  assert.deepEqual(input, { deletedAt: 5, scopes: ['keys'] });
  assert.notEqual(a1.audit, a2.audit);
  assert.notEqual(a1.audit.scopes, input.scopes);
  a1.audit.scopes.push('ledger');
  assert.equal(a2.audit.scopes.length, 1);
});

test('isMinimalAudit 只认三字段且无额外键', () => {
  const good = { deletedAt: '2026-12-16T00:00:00Z', scopes: ['ledger', 'media'], result: DELETION_AUDIT_RESULT };
  assert.equal(isMinimalAudit(good), true);
  assert.equal(isMinimalAudit(makeDeletionAudit({ deletedAt: 0, scopes: ['ledger'] }).audit), true);
  assert.equal(isMinimalAudit({ ...good, content: '秘密' }), false);
  assert.equal(isMinimalAudit({ ...good, extra: undefined }), false);
  assert.equal(isMinimalAudit({ ...good, [Symbol('hidden')]: 'x' }), false);
  assert.equal(isMinimalAudit(Object.defineProperty({ ...good }, 'hidden', { value: 'x', enumerable: false })), false);
  assert.equal(isMinimalAudit({ ...good, result: 'partial' }), false);
  assert.equal(isMinimalAudit({ deletedAt: good.deletedAt, result: good.result }), false);
  assert.equal(isMinimalAudit({ scopes: good.scopes, result: good.result }), false);
  assert.equal(isMinimalAudit({ deletedAt: NaN, scopes: [], result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit({ deletedAt: Infinity, scopes: [], result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit({ deletedAt: 't', scopes: 'ledger', result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit({ deletedAt: 't', scopes: ['ledger', 1], result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit({ deletedAt: 't', scopes: new Array(1), result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit({ deletedAt: 't', scopes: ['whatever'], result: DELETION_AUDIT_RESULT }), true);
  assert.equal(isMinimalAudit({ deletedAt: 't', scopes: [], result: DELETION_AUDIT_RESULT }), true);
  for (const v of [undefined, null, [], 'x', 1, true, () => {}, new Date(), new Map(), revoked()]) assert.equal(isMinimalAudit(v), false);
  assert.equal(isMinimalAudit({ get deletedAt() { throw new Error('boom'); }, scopes: [], result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit(Object.freeze({ deletedAt: 't', get result() { throw new Error('boom'); }, scopes: [] })), false);
  assert.equal(isMinimalAudit({ deletedAt: 't', get scopes() { throw new Error('boom'); }, result: DELETION_AUDIT_RESULT }), false);
  assert.equal(isMinimalAudit(new Proxy({}, { ownKeys() { throw new Error('boom'); } })), false);
  assert.equal(isMinimalAudit(Object.assign(Object.create(null), good)), true);
});

test('crossEpochAccess 同 epoch 可读，跨 epoch 仅 explicit===true 允许', () => {
  assert.deepEqual(crossEpochAccess({ currentEpoch: 2, eventEpoch: 2 }), { ok: true, allowed: true, reason: null });
  assert.deepEqual(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1 }), { ok: true, allowed: false, reason: 'cross-epoch-requires-explicit' });
  assert.deepEqual(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1, explicit: true }), { ok: true, allowed: true, reason: null });
  assert.deepEqual(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1, explicit: false }), { ok: true, allowed: false, reason: 'cross-epoch-requires-explicit' });
  assert.equal(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1, explicit: 1 }).allowed, false);
  assert.equal(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1, explicit: 'true' }).allowed, false);
  assert.deepEqual(crossEpochAccess({ currentEpoch: 'e1', eventEpoch: 'e1' }), { ok: true, allowed: true, reason: null });
  assert.equal(crossEpochAccess({ currentEpoch: 'e1', eventEpoch: 'e2' }).allowed, false);
  assert.equal(crossEpochAccess({ currentEpoch: 'e1', eventEpoch: 'e2', explicit: true }).allowed, true);
  assert.equal(crossEpochAccess({ currentEpoch: 0, eventEpoch: -0 }).allowed, true);
  assert.equal(crossEpochAccess({ currentEpoch: 2, eventEpoch: '2' }).allowed, false);
  const BAD = { ok: false, allowed: false, reason: 'bad-input' };
  for (const v of [undefined, null, [], 'x', 1, true, () => {}, {}, { currentEpoch: 1 }, { eventEpoch: 1 }, { currentEpoch: -1, eventEpoch: 1 }, { currentEpoch: 1.5, eventEpoch: 1 }, { currentEpoch: NaN, eventEpoch: 1 }, { currentEpoch: Infinity, eventEpoch: 1 }, { currentEpoch: '', eventEpoch: 1 }, { currentEpoch: 1, eventEpoch: null }, { currentEpoch: {}, eventEpoch: 1 }, revoked()]) assert.deepEqual(crossEpochAccess(v), BAD);
  assert.deepEqual(crossEpochAccess(Object.freeze({ get currentEpoch() { throw new Error('boom'); }, eventEpoch: 1 })), BAD);
  assert.deepEqual(crossEpochAccess(Object.freeze({ currentEpoch: 2, get eventEpoch() { throw new Error('boom'); } })), BAD);
  assert.deepEqual(crossEpochAccess({ currentEpoch: 2, eventEpoch: 1, get explicit() { throw new Error('boom'); } }), { ok: true, allowed: false, reason: 'cross-epoch-requires-explicit' });
  const input = deepFreeze({ currentEpoch: 3, eventEpoch: 2, explicit: true });
  const snap = JSON.stringify(input);
  assert.deepEqual(crossEpochAccess(input), crossEpochAccess(input));
  assert.deepEqual(input, { currentEpoch: 3, eventEpoch: 2, explicit: true });
  assert.equal(JSON.stringify(input), snap);
  assert.equal('score' in crossEpochAccess(input), false);
});

test('deletionmap 输出形状固定无 score', () => {
  assert.deepEqual(Object.keys(makeLifecycleEvent(BASE)), ['ok', 'event', 'reason']);
  assert.deepEqual(Object.keys(deletionVerdict({ residuals: ZERO })), ['ok', 'pass', 'failedScopes', 'reason']);
  assert.deepEqual(Object.keys(makeDeletionAudit({ deletedAt: 't', scopes: ['ledger'] })), ['ok', 'audit', 'reason']);
  assert.deepEqual(Object.keys(crossEpochAccess({ currentEpoch: 1, eventEpoch: 1 })), ['ok', 'allowed', 'reason']);
  assert.equal(typeof isMinimalAudit(null), 'boolean');
});
