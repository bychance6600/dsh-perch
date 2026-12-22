import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent, EVENT_FIELDS } from '../../src/event.js';
import {
  RESET_EVENT_TYPES, DELETE_EVENT_TYPES, LIFECYCLE_STATES, LIFECYCLE_ERRORS,
  LIFECYCLE_AUDIT_RELATIVE_PATH, DELETION_PRESERVED_FILES, CONFIRM_TOKEN_TTL_MS,
  resetEpoch, lifecycleEvent, deletionCoverage, issueConfirmToken, consumeConfirmToken, lifecycleTransition,
} from '../../src/lifecycleops.js';

const TS = '2026-12-21T10:00:00.000Z';
const BASE = { action: 'reset', phase: 'reset-started', opId: 'op-1', ownerId: 'owner-1', instanceId: 'instance-1', ts: TS, epoch: 1, scopes: ['ledger', 'derived'] };
const BIND = { opId: 'op-1', action: 'reset', ownerId: 'owner-1', instanceId: 'instance-1' };
const tokenHex = (n) => Buffer.alloc(n, 0xab);

test('constants expose the frozen v1 lifecycle, transition, and deletion contracts', () => {
  assert.deepEqual([...RESET_EVENT_TYPES], ['reset-started', 'reset-completed']);
  assert.deepEqual([...DELETE_EVENT_TYPES], ['deletion-requested', 'deletion-completed']);
  assert.deepEqual([...LIFECYCLE_STATES], ['confirming', 'running', 'completed', 'failed', 'cancelled', 'expired']);
  assert.ok(LIFECYCLE_ERRORS.includes('token-binding-mismatch'));
  assert.equal(LIFECYCLE_AUDIT_RELATIVE_PATH.replaceAll('\\', '/'), 'audit/lifecycle.jsonl');
  assert.deepEqual([...DELETION_PRESERVED_FILES], ['deletion-audit.json', 'deletion-in-progress.json']);
  assert.equal(CONFIRM_TOKEN_TTL_MS, 300000);
  for (const a of [RESET_EVENT_TYPES, DELETE_EVENT_TYPES, LIFECYCLE_STATES, LIFECYCLE_ERRORS, DELETION_PRESERVED_FILES]) assert.equal(Object.isFrozen(a), true);
});

test('resetEpoch is one plus the committed reset-completed v1 event count', () => {
  assert.deepEqual(resetEpoch([]), { ok: true, epoch: 1 });
  const valid = (id, type) => ({ seq: null, id, turn_id: 'lifecycle:test', type, ts: TS, recorded_at: TS, body: 'test', body_hash: null, refs: [], tags: [], fidelity: 'original', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action: 'do' });
  assert.deepEqual(resetEpoch([valid('e1', 'reset-started'), valid('e2', 'reset-completed'), valid('e3', 'deletion-completed'), valid('e4', 'reset-completed')]), { ok: true, epoch: 3 });
  assert.deepEqual(resetEpoch([{ type: 'reset-completed' }]), { ok: false, why: 'bad-input' });
  assert.deepEqual(resetEpoch([valid('e1', 'reset-completed'), { ...valid('e2', 'reset-completed'), type: 'unknown-type' }]), { ok: false, why: 'bad-input' });
  assert.deepEqual(resetEpoch(null), { ok: false, why: 'bad-input' });
  assert.deepEqual(resetEpoch([null]), { ok: false, why: 'bad-input' });
});

test('lifecycleEvent creates valid v1 events and moves machine metadata into tags', () => {
  for (const [action, phase] of [['reset', 'reset-started'], ['reset', 'reset-completed'], ['delete', 'deletion-requested'], ['delete', 'deletion-completed']]) {
    const result = lifecycleEvent({ ...BASE, action, phase }, { id: () => 'ev-lifecycle-1' });
    assert.equal(result.ok, true, `${action}/${phase}`);
    assert.deepEqual(validateEvent(result.event), { ok: true, problems: [] });
    assert.deepEqual(Object.keys(result.event).sort(), EVENT_FIELDS.map((f) => f.name).sort());
    assert.equal(result.event.id, 'ev-lifecycle-1');
    assert.equal(result.event.type, phase);
    assert.equal(result.event.source.kind, 'owner');
    assert.equal(result.event.audience.id, 'owner-1');
    for (const tag of [`lifecycle-action:${action}`, `lifecycle-phase:${phase}`, 'lifecycle-op:op-1', 'lifecycle-owner:owner-1', 'lifecycle-instance:instance-1', 'lifecycle-epoch:1', 'lifecycle-scope:ledger']) assert.ok(result.event.tags.includes(tag), tag);
    assert.equal('opId' in result.event, false);
    assert.equal('ownerId' in result.event, false);
    assert.equal(result.auditPath.replaceAll('\\', '/'), 'audit/lifecycle.jsonl');
    assert.deepEqual(result.audit.scopes, ['ledger', 'derived']);
  }
  const dup = lifecycleEvent({ ...BASE, scopes: ['ledger', 'ledger'] }, { id: () => 'ev-2' });
  assert.deepEqual(dup.event.tags.filter((tag) => tag === 'lifecycle-scope:ledger'), ['lifecycle-scope:ledger']);
});

test('lifecycleEvent rejects invalid operation, phase, bindings, timestamps, epochs, and references', () => {
  assert.equal(lifecycleEvent(null).why, 'bad-input');
  assert.equal(lifecycleEvent({ ...BASE, action: 'other' }).why, 'bad-action');
  assert.equal(lifecycleEvent({ ...BASE, phase: 'deletion-completed' }).why, 'bad-state');
  assert.equal(lifecycleEvent({ ...BASE, opId: '' }).why, 'bad-input');
  assert.equal(lifecycleEvent({ ...BASE, ts: 'yesterday' }).why, 'bad-input');
  assert.equal(lifecycleEvent({ ...BASE, epoch: -1 }).why, 'bad-input');
  assert.equal(lifecycleEvent({ ...BASE, scopes: [] }).why, 'bad-input');
  assert.equal(lifecycleEvent({ ...BASE, refs: ['ok', 1] }).why, 'bad-input');
  assert.equal(lifecycleEvent(BASE, { id: () => '' }).why, 'event-invalid');
});

test('deletionCoverage plans recursive root removal while preserving exactly the two root audit files', () => {
  const plan = deletionCoverage('C:/state/house');
  assert.equal(plan.ok, true);
  assert.equal(plan.strategy, 'recursive-root-delete');
  assert.deepEqual(plan.preserve.map((p) => p.replaceAll('\\', '/').split('/').at(-1)), ['deletion-audit.json', 'deletion-in-progress.json']);
  assert.equal(Object.hasOwn(plan, 'auditPath'), false, '完全删除会移除 audit/ 整目录');
  assert.deepEqual(deletionCoverage(''), { ok: false, why: 'bad-input' });
});

test('confirm tokens use at least 128 CSPRNG bits, bind all four identities, expire at five minutes, and consume once', () => {
  let asks = 0;
  const issued = issueConfirmToken(BIND, { now: () => 1000, randomBytesImpl: (n) => { asks += 1; assert.ok(n * 8 >= 128); return tokenHex(n); } });
  assert.equal(asks, 1);
  assert.equal(issued.ok, true);
  assert.equal(issued.expiresAt, 1000 + CONFIRM_TOKEN_TTL_MS);
  assert.equal(issued.token.length * 4 >= 128, true);
  const input = { ...BIND, token: issued.token };
  const mismatch = consumeConfirmToken({ ...input, instanceId: 'other' }, { tokens: issued.tokens, now: () => 2000 });
  assert.deepEqual([mismatch.ok, mismatch.why, Object.keys(mismatch.tokens).length], [false, 'token-binding-mismatch', 1]);
  const consumed = consumeConfirmToken(input, { tokens: mismatch.tokens, now: () => 2000 });
  assert.deepEqual([consumed.ok, consumed.why, Object.keys(consumed.tokens).length], [true, null, 0]);
  assert.deepEqual(consumeConfirmToken(input, { tokens: consumed.tokens, now: () => 2001 }), { ok: false, why: 'token-used', tokens: {} });
  const expiredIssue = issueConfirmToken(BIND, { now: () => 0, randomBytesImpl: tokenHex });
  const expired = consumeConfirmToken({ ...BIND, token: expiredIssue.token }, { tokens: expiredIssue.tokens, now: () => expiredIssue.expiresAt });
  assert.deepEqual([expired.ok, expired.why, Object.keys(expired.tokens).length], [false, 'token-expired', 0]);
});

test('confirm token rejects weak entropy, invalid bindings, and malformed vaults', () => {
  assert.deepEqual(issueConfirmToken(BIND, { randomBytesImpl: () => Buffer.alloc(8) }), { ok: false, why: 'token-unavailable' });
  assert.deepEqual(issueConfirmToken({ ...BIND, action: 'x' }), { ok: false, why: 'bad-input' });
  const result = consumeConfirmToken({ ...BIND, token: 'x' }, { tokens: { x: { ...BIND, action: 'delete', createdAt: 0, expiresAt: 5 } }, now: () => 1 });
  assert.equal(result.why, 'token-binding-mismatch');
});

test('lifecycle state machine follows confirm → running → terminal and rejects replay or invalid transitions', () => {
  let state = { opId: 'op-1', action: 'reset', ownerId: 'owner-1', instanceId: 'instance-1', status: 'confirming' };
  for (const [event, confirmed, expected] of [['confirm', true, 'running'], ['complete', undefined, 'completed']]) {
    const result = lifecycleTransition(state, { ...BIND, event, confirmed });
    assert.equal(result.ok, true); state = result.state; assert.equal(state.status, expected);
  }
  assert.deepEqual(lifecycleTransition(state, { ...BIND, event: 'confirm', confirmed: true }), { ok: false, why: 'bad-transition' });
  assert.deepEqual(lifecycleTransition({ opId: 'op-1', action: 'delete', ownerId: 'owner-1', instanceId: 'instance-1', status: 'confirming' }, { ...BIND, event: 'confirm', confirmed: false }), { ok: false, why: 'binding-mismatch' });
  assert.deepEqual(lifecycleTransition({ opId: 'op-1', action: 'delete', ownerId: 'owner-1', instanceId: 'instance-1', status: 'confirming' }, { ...BIND, action: 'delete', event: 'confirm', confirmed: false }), { ok: false, why: 'token-invalid' });
  assert.deepEqual(lifecycleTransition({ opId: 'op-1', action: 'delete', status: 'confirming' }, { opId: 'wrong', event: 'cancel' }), { ok: false, why: 'bad-input' });
  assert.deepEqual(lifecycleTransition({ opId: 'op-1', action: 'delete', status: 'running' }, { opId: 'op-1', event: 'fail' }).state.status, 'failed');
});

