import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPEECH_EVENT_TYPES, SPEECH_OUTCOMES, CONTACT_EVENT_TYPES,
  SPEECH_EVENTS_PRIVACY, POLICY_CHANGE_KIND,
  isSpeechOutcome, makeSpeechEvent, makeContactEvent, makePolicyChangeRecord,
} from '../../src/outcomeevents.js';

const SPEECH_TYPES = ['speech-intent', 'speech-suppressed', 'delivery-attempt', 'delivery-result'];
const OUTCOMES = ['chosen_silence', 'deferred_by_policy', 'blocked_by_platform', 'delivered', 'delivery_unknown'];
const CONTACT_TYPES = ['contact-consent', 'contact-stop-requested', 'contact-resumed', 'delivery-corrected', 'interaction-repair-proposed', 'interaction-repair-response'];
const SPEECH = { type: 'speech-suppressed', target: 'owner', channel: 'qq', rule: 'cooldown', policyVersion: 'v1', turn: 3, outcome: 'deferred_by_policy', receipt: { why: 'cooldown' } };
const CONTACT = { type: 'contact-stop-requested', actor: 'owner', ts: '2026-12-16T00:00:00Z', turn: 2, detail: { reason: 'rest' } };
const POLICY = { actor: 'owner', effectiveAt: '2026-12-16T00:00:00Z', param: 'groupCooldownMin', value: 20 };
const S = (over = {}) => makeSpeechEvent({ ...SPEECH, ...over });
const C = (over = {}) => makeContactEvent({ ...CONTACT, ...over });
const P = (over = {}) => makePolicyChangeRecord({ ...POLICY, ...over });
const deepFreeze = (o) => { for (const v of Object.values(o)) if (v !== null && typeof v === 'object') deepFreeze(v); return Object.freeze(o); };
const revoked = () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; };
const withGetter = (base, key, fn = () => { throw new Error('boom'); }) => {
  const o = { ...base };
  Object.defineProperty(o, key, { get: fn, enumerable: true, configurable: true });
  return o;
};

test('outcomeevents 常量冻结且值对', () => {
  assert.deepEqual([...SPEECH_EVENT_TYPES], SPEECH_TYPES);
  assert.deepEqual([...SPEECH_OUTCOMES], OUTCOMES);
  assert.deepEqual([...CONTACT_EVENT_TYPES], CONTACT_TYPES);
  assert.equal(SPEECH_EVENTS_PRIVACY, true);
  assert.equal(POLICY_CHANGE_KIND, 'speech-policy-change');
  for (const arr of [SPEECH_EVENT_TYPES, SPEECH_OUTCOMES, CONTACT_EVENT_TYPES]) {
    assert.equal(Object.isFrozen(arr), true);
    assert.throws(() => { arr.push('x'); }, TypeError);
  }
  assert.equal(typeof SPEECH_EVENTS_PRIVACY, 'boolean');
});

test('makeSpeechEvent 合法事件与形状', () => {
  const r = makeSpeechEvent(SPEECH);
  assert.deepEqual(r, {
    ok: true, reason: null,
    event: { kind: 'speech-suppressed', type: 'speech-suppressed', target: 'owner', channel: 'qq', rule: 'cooldown', policyVersion: 'v1', turn: 3, outcome: 'deferred_by_policy', receipt: { why: 'cooldown' }, privacy: true },
  });
  assert.deepEqual(Object.keys(r.event), ['kind', 'type', 'target', 'channel', 'rule', 'policyVersion', 'turn', 'outcome', 'receipt', 'privacy']);
  assert.equal('score' in r, false);
  assert.equal('score' in r.event, false);
  for (const type of SPEECH_TYPES) {
    const x = makeSpeechEvent({ ...SPEECH, type });
    assert.equal(x.ok, true);
    assert.equal(x.reason, null);
    assert.equal(x.event.kind, type);
    assert.equal(x.event.type, type);
    assert.equal(x.event.privacy, true);
  }
  for (const outcome of OUTCOMES) assert.equal(S({ outcome }).event.outcome, outcome);
  for (const policyVersion of ['v1', '123', 0, 1.5, 2]) assert.equal(S({ policyVersion }).ok, true, String(policyVersion));
  for (const turn of [0, 1, 99]) assert.equal(S({ turn }).ok, true);
  assert.equal(S({ outcome: undefined }).event.outcome, null);
  assert.equal(S({ receipt: undefined }).event.receipt, null);
  assert.equal(S({ receipt: null }).event.receipt, null);
  const y = makeSpeechEvent({ ...SPEECH, extra: 'x', text: '秘密' });
  assert.equal('extra' in y.event, false);
  assert.equal('text' in y.event, false);
  const t = makeSpeechEvent({ ...SPEECH, target: '群', receipt: { a: 1 } });
  assert.equal(t.ok, true);
  assert.deepEqual(t.event.receipt, { a: 1 });
});

test('makeSpeechEvent 坏值 reason 与优先级', () => {
  const bad = (over, reason) => assert.deepEqual(S(over), { ok: false, event: null, reason }, reason);
  bad({ type: 'weird' }, 'bad-type');
  for (const type of ['', 'speech', 1, null, undefined, {}, []]) bad({ type }, 'bad-type');
  for (const target of ['', 1, null, undefined, {}, []]) bad({ target }, 'bad-target');
  for (const channel of ['', 1, null, undefined, {}]) bad({ channel }, 'bad-channel');
  for (const rule of ['', 1, null, undefined, {}]) bad({ rule }, 'bad-rule');
  for (const policyVersion of ['', -1, -0.5, NaN, Infinity, -Infinity, null, undefined, true, {}, []]) bad({ policyVersion }, 'bad-policyVersion');
  for (const turn of [-1, 1.5, NaN, Infinity, -Infinity, '3', null, undefined, true, {}]) bad({ turn }, 'bad-turn');
  for (const outcome of ['weird', '', 1, null, true, {}]) bad({ outcome }, 'bad-outcome');
  for (const receipt of ['x', 1, true, [], () => {}, Symbol('s')]) bad({ receipt }, 'bad-receipt');
  assert.deepEqual(makeSpeechEvent({ ...SPEECH, type: 'weird', target: '' }), { ok: false, event: null, reason: 'bad-type' });
  assert.deepEqual(makeSpeechEvent({ ...SPEECH, target: '', channel: '' }), { ok: false, event: null, reason: 'bad-target' });
});

test('isSpeechOutcome 永不抛', () => {
  for (const o of OUTCOMES) assert.equal(isSpeechOutcome(o), true);
  for (const o of ['weird', '', 'Delivered', 5, true, null, undefined, {}, [], Symbol('delivered'), new String('delivered'), revoked()]) assert.equal(isSpeechOutcome(o), false);
  assert.equal(isSpeechOutcome(withGetter({}, 'x')), false);
});

test('makeContactEvent 合法事件与形状', () => {
  const r = makeContactEvent(CONTACT);
  assert.deepEqual(r, {
    ok: true, reason: null,
    event: { kind: 'contact-stop-requested', type: 'contact-stop-requested', actor: 'owner', ts: '2026-12-16T00:00:00Z', turn: 2, detail: { reason: 'rest' } },
  });
  assert.deepEqual(Object.keys(r.event), ['kind', 'type', 'actor', 'ts', 'turn', 'detail']);
  assert.equal('score' in r, false);
  assert.equal('score' in r.event, false);
  for (const type of CONTACT_TYPES) {
    const x = makeContactEvent({ ...CONTACT, type });
    assert.equal(x.ok, true);
    assert.equal(x.reason, null);
    assert.equal(x.event.kind, type);
    assert.equal(x.event.type, type);
  }
  for (const ts of [0, 1, 1.5, -5, '2026-12-16T00:00:00Z']) assert.equal(C({ ts }).ok, true, String(ts));
  for (const turn of [0, 1, 7]) assert.equal(C({ turn }).ok, true);
  const d = C({ turn: undefined, detail: undefined }).event;
  assert.equal(d.turn, null);
  assert.equal(d.detail, null);
  assert.equal(C({ detail: null }).event.detail, null);
  const y = makeContactEvent({ ...CONTACT, extra: 'x', text: '秘密' });
  assert.equal('extra' in y.event, false);
  assert.equal('text' in y.event, false);
});

test('makeContactEvent 坏值 reason', () => {
  const bad = (over, reason) => assert.deepEqual(C(over), { ok: false, event: null, reason }, reason);
  for (const type of ['weird', '', 1, null, undefined, {}, []]) bad({ type }, 'bad-type');
  for (const actor of ['', 1, null, undefined, {}, []]) bad({ actor }, 'bad-actor');
  for (const ts of ['', NaN, Infinity, -Infinity, null, undefined, true, {}, []]) bad({ ts }, 'bad-ts');
  for (const turn of [-1, 1.5, NaN, Infinity, '2', null, true, {}]) bad({ turn }, 'bad-turn');
  for (const detail of ['x', 1, true, [], () => {}, Symbol('s')]) bad({ detail }, 'bad-detail');
});

test('makePolicyChangeRecord 合法与坏值', () => {
  const r = makePolicyChangeRecord(POLICY);
  assert.deepEqual(r, {
    ok: true, reason: null,
    record: { kind: 'speech-policy-change', actor: 'owner', effectiveAt: '2026-12-16T00:00:00Z', param: 'groupCooldownMin', value: 20 },
  });
  assert.deepEqual(Object.keys(r.record), ['kind', 'actor', 'effectiveAt', 'param', 'value']);
  assert.equal('score' in r, false);
  assert.equal('score' in r.record, false);
  for (const value of ['x', '', 0, 20, 1.5, true, false, null]) assert.deepEqual(P({ value }).record.value, value);
  for (const effectiveAt of ['2026-12-16T00:00:00Z', 0, 123.45, -1]) assert.equal(P({ effectiveAt }).ok, true, String(effectiveAt));
  const bad = (over, reason) => assert.deepEqual(P(over), { ok: false, record: null, reason }, reason);
  for (const actor of ['', 1, null, undefined, {}, []]) bad({ actor }, 'bad-actor');
  for (const effectiveAt of ['', NaN, Infinity, -Infinity, null, undefined, true, {}, []]) bad({ effectiveAt }, 'bad-effectiveAt');
  for (const param of ['', 1, null, undefined, {}, []]) bad({ param }, 'bad-param');
  for (const value of [undefined, NaN, Infinity, -Infinity, {}, [], () => {}, Symbol('v'), 10n]) bad({ value }, 'bad-value');
});

test('坏输入、稀疏、getter 抛错、撤销 Proxy 都不抛', () => {
  for (const fn of [makeSpeechEvent, makeContactEvent, makePolicyChangeRecord]) {
    for (const input of [null, undefined, 1, 'x', true, Symbol('s'), [], () => {}, new Date(), new Map(), revoked()]) {
      const r = fn(input);
      assert.equal(r.ok, false);
      assert.equal(r.reason, 'bad-input');
      assert.equal(r.event === undefined ? r.record : r.event, null);
    }
    assert.equal(fn(new Array(3)).reason, 'bad-input');
    assert.equal(fn(Object.create({ type: 'speech-intent' })).reason, 'bad-input');
  }
  const sparse = { ...SPEECH }; delete sparse.type;
  assert.equal(makeSpeechEvent(sparse).reason, 'bad-type');
  assert.deepEqual(makeSpeechEvent({ ...SPEECH, receipt: new Array(3) }), { ok: false, event: null, reason: 'bad-receipt' });
  assert.deepEqual(makeContactEvent({ ...CONTACT, detail: new Array(3) }), { ok: false, event: null, reason: 'bad-detail' });
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'type')).reason, 'bad-type');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'target')).reason, 'bad-target');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'channel')).reason, 'bad-channel');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'rule')).reason, 'bad-rule');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'policyVersion')).reason, 'bad-policyVersion');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'turn')).reason, 'bad-turn');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'outcome')).reason, 'bad-outcome');
  assert.equal(makeSpeechEvent(withGetter(SPEECH, 'receipt')).reason, 'bad-receipt');
  assert.equal(makeSpeechEvent({ ...SPEECH, receipt: withGetter({}, 'why') }).reason, 'bad-receipt');
  assert.equal(makeSpeechEvent({ ...SPEECH, receipt: revoked() }).reason, 'bad-receipt');
  assert.equal(makeContactEvent(withGetter(CONTACT, 'type')).reason, 'bad-type');
  assert.equal(makeContactEvent(withGetter(CONTACT, 'actor')).reason, 'bad-actor');
  assert.equal(makeContactEvent(withGetter(CONTACT, 'ts')).reason, 'bad-ts');
  assert.equal(makeContactEvent(withGetter(CONTACT, 'turn')).reason, 'bad-turn');
  assert.equal(makeContactEvent(withGetter(CONTACT, 'detail')).reason, 'bad-detail');
  assert.equal(makeContactEvent({ ...CONTACT, detail: withGetter({}, 'reason') }).reason, 'bad-detail');
  assert.equal(makeContactEvent({ ...CONTACT, detail: revoked() }).reason, 'bad-detail');
  assert.equal(makePolicyChangeRecord(withGetter(POLICY, 'actor')).reason, 'bad-actor');
  assert.equal(makePolicyChangeRecord(withGetter(POLICY, 'effectiveAt')).reason, 'bad-effectiveAt');
  assert.equal(makePolicyChangeRecord(withGetter(POLICY, 'param')).reason, 'bad-param');
  assert.equal(makePolicyChangeRecord(withGetter(POLICY, 'value')).reason, 'bad-value');
});

test('深冻结不抛、不改入参、两次一致、浅拷贝隔离', () => {
  const speechIn = deepFreeze({ ...SPEECH, receipt: { why: 'cooldown', nested: { a: 1 } } });
  const snap = JSON.stringify(speechIn);
  const s1 = makeSpeechEvent(speechIn);
  const s2 = makeSpeechEvent(speechIn);
  assert.equal(s1.ok, true);
  assert.deepEqual(s1, s2);
  assert.notEqual(s1.event, s2.event);
  assert.notEqual(s1.event.receipt, speechIn.receipt);
  assert.notEqual(s1.event.receipt, s2.event.receipt);
  assert.equal(JSON.stringify(speechIn), snap);
  assert.equal(speechIn.receipt.why, 'cooldown');
  assert.equal(Object.isFrozen(speechIn.receipt.nested), true);
  assert.equal(Object.isFrozen(s1.event), false);
  s1.event.receipt.why = 'changed';
  assert.equal(speechIn.receipt.why, 'cooldown');
  assert.equal(s2.event.receipt.why, 'cooldown');

  const contactIn = deepFreeze({ ...CONTACT, detail: { reason: 'rest' } });
  const csnap = JSON.stringify(contactIn);
  const c1 = makeContactEvent(contactIn);
  const c2 = makeContactEvent(contactIn);
  assert.equal(c1.ok, true);
  assert.deepEqual(c1, c2);
  assert.notEqual(c1.event, c2.event);
  assert.notEqual(c1.event.detail, contactIn.detail);
  assert.notEqual(c1.event.detail, c2.event.detail);
  assert.equal(JSON.stringify(contactIn), csnap);
  c1.event.detail.reason = 'changed';
  assert.equal(contactIn.detail.reason, 'rest');
  assert.equal(c2.event.detail.reason, 'rest');

  const policyIn = deepFreeze({ ...POLICY });
  const psnap = JSON.stringify(policyIn);
  const p1 = makePolicyChangeRecord(policyIn);
  const p2 = makePolicyChangeRecord(policyIn);
  assert.equal(p1.ok, true);
  assert.deepEqual(p1, p2);
  assert.notEqual(p1.record, p2.record);
  assert.equal(JSON.stringify(policyIn), psnap);
});
