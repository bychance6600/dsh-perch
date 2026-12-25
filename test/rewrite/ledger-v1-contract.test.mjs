// harden-th 收口复核（core-250 / core-253）：清理旧构造器（outcomeevents / deletionmap）时，
// 跟随对照用例一起移出的账本 v1 现役契约断言在这里脱离旧模块独立保留。
// 不 import 任何已删模块；全部合成输入，不写盘、不触网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent, EVENT_FIELDS, EVENT_TYPES } from '../../src/event.js';

const AT = '2026-12-20T10:00:00.000Z';
const V1_KNOWN = new Set(EVENT_FIELDS.map((f) => f.name));
const problemFields = (verdict) => new Set(verdict.problems.map((p) => p.field));
// 旧构造器产出缺的那批 v1 字段（id/turn_id/body/source/audience 是必填，recorded_at 可空但也不能缺席）。
const OLD_OUTPUT_MISSING = ['id', 'turn_id', 'recorded_at', 'body', 'source', 'audience'];
// v1 规格里标 required 的 7 个字段。
const MISSING_REQUIRED = ['id', 'turn_id', 'type', 'ts', 'body', 'source', 'audience'];
// 可空字段（可写 null，但不能没有这个键）。
const NULLABLE_BUT_PRESENT = ['seq', 'recorded_at', 'body_hash', 'prev_hash', 'self_hash', 'action'];

// 按 v1 必填/可选补全一条「本来合法」的事件骨架，再把「别家旧构造器会产出的额外字段」spread 进来，单独暴露未知字段问题。
const V1_SKELETON = Object.freeze({
  seq: null, id: 'ev-synthetic-1', turn_id: 'turn-1', type: 'utterance', ts: AT, recorded_at: AT, body: 'x',
  body_hash: null, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null },
  audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [], prev_hash: null,
  self_hash: null, action: 'say',
});

// 旧 outcomeevents.makeSpeechEvent / makeContactEvent / makePolicyChangeRecord 会带出的非 v1 字段（形状钉在这里，不依赖旧模块）。
const SPEECH_EXTRA = ['kind', 'target', 'channel', 'rule', 'policyVersion', 'turn', 'outcome', 'receipt', 'privacy'];
const CONTACT_EXTRA = ['kind', 'actor', 'turn', 'detail'];
const POLICY_RECORD = { kind: 'speech-policy-change', actor: 'owner', effectiveAt: AT, param: 'groupCooldownMin', value: 20 };
// 旧 deletionmap.makeLifecycleEvent 会带出的非 v1 字段。
const LIFECYCLE_EXTRA = ['kind', 'operator', 'scopes', 'epoch', 'auditRefs'];

test('账本 v1 现役契约：合法骨架通过；旧构造器的额外字段逐项被拒，补齐 v1 必填后仍拒（不靠缺字段兜底）', () => {
  assert.equal(validateEvent({ ...V1_SKELETON }).ok, true, '骨架本身是合法 v1 事件（排除骨架写错）');

  for (const extra of SPEECH_EXTRA) {
    assert.equal(V1_KNOWN.has(extra), false, `${extra} 不是 v1 字段`);
    const v = validateEvent({ ...V1_SKELETON, [extra]: 'x' });
    assert.equal(v.ok, false, `${extra} 单独出现也必须被拒`);
    assert.deepEqual([...problemFields(v)], [extra], `问题只报在 ${extra} 上`);
  }
  for (const extra of [...CONTACT_EXTRA, ...LIFECYCLE_EXTRA]) {
    assert.equal(V1_KNOWN.has(extra), false, `${extra} 不是 v1 字段`);
    const v = validateEvent({ ...V1_SKELETON, [extra]: 'x' });
    assert.equal(v.ok, false, `${extra} 单独出现也必须被拒`);
    assert.deepEqual([...problemFields(v)], [extra], `问题只报在 ${extra} 上`);
  }
  assert.equal(V1_KNOWN.has('epoch'), false, 'v1 无处存 epoch');
  assert.equal(V1_KNOWN.has('operator'), false);
  assert.equal(V1_KNOWN.has('scopes'), false);
  assert.equal(V1_KNOWN.has('auditRefs'), false);

  // 旧构造器事件（未知字段 + 缺 v1 必填）一起喂：未知字段与缺必填各自被报。
  for (const extra of [SPEECH_EXTRA, CONTACT_EXTRA, LIFECYCLE_EXTRA]) {
    const old = Object.fromEntries(extra.map((k) => [k, k === 'turn' ? 3 : 'x']));
    const v = validateEvent({ ...V1_SKELETON, ...old });
    assert.equal(v.ok, false);
    const fields = problemFields(v);
    for (const k of extra) assert.ok(fields.has(k), `补齐必填后仍拒未知字段 ${k}`);
    for (const k of OLD_OUTPUT_MISSING) assert.equal(fields.has(k), false, `v1 字段 ${k} 已补齐，不应再报`);
    for (const k of MISSING_REQUIRED) assert.ok(V1_KNOWN.has(k), `${k} 在 v1 字段表里`);
  }

  // 政策变更记录整条形状同样不是合法事件。
  const pv = validateEvent({ ...V1_SKELETON, ...POLICY_RECORD });
  assert.equal(pv.ok, false);
  for (const k of Object.keys(POLICY_RECORD)) assert.ok(problemFields(pv).has(k), `policy record 字段 ${k} 被拒`);
});

test('账本 v1 现役契约：缺任一条必填都在该字段上报「缺少必填字段」；可空字段缺席也报缺字段', () => {
  for (const k of MISSING_REQUIRED) {
    const { [k]: _omitted, ...rest } = V1_SKELETON;
    const v = validateEvent(rest);
    assert.equal(v.ok, false, `缺 ${k} 必须被拒`);
    const hit = v.problems.find((p) => p.field === k);
    assert.ok(hit, `问题报在 ${k} 上`);
    assert.match(hit.why, /缺少必填字段/);
    assert.equal(v.problems.length, 1, `只报缺 ${k} 这一条（其余字段合法）`);
  }
  // 可空字段也不能缺席（可写 null，但不能没有这个键），报的是「缺少字段」而非「缺少必填字段」。
  for (const k of NULLABLE_BUT_PRESENT) {
    const { [k]: _omitted, ...rest } = V1_SKELETON;
    const v = validateEvent(rest);
    assert.equal(v.ok, false, `缺可空字段 ${k} 也必须被拒`);
    const hit = v.problems.find((p) => p.field === k);
    assert.ok(hit, `问题报在 ${k} 上`);
    assert.match(hit.why, /缺少字段/);
    assert.equal(v.problems.length, 1, `只报缺 ${k} 这一条`);
  }
});

test('账本 v1 现役契约：六种 contact 类型与 reset-started 已登记；speech-policy-change 未登记，也不能当事件 type', () => {
  const CONTACT_EVENT_TYPES = [
    'contact-consent', 'contact-stop-requested', 'contact-resumed',
    'delivery-corrected', 'interaction-repair-proposed', 'interaction-repair-response',
  ];
  for (const t of CONTACT_EVENT_TYPES) {
    assert.ok(EVENT_TYPES.includes(t), `${t} 已登记在 EVENT_TYPES`);
    assert.equal(validateEvent({ ...V1_SKELETON, type: t }).ok, true, `${t} 作为 v1 骨架的 type 合法`);
  }
  assert.ok(EVENT_TYPES.includes('reset-started'), 'reset-started 类型已登记');
  assert.ok(EVENT_TYPES.includes('deletion-requested') && EVENT_TYPES.includes('deletion-completed'));

  // 旧 policy record 的 kind 不是账本事件类型；就算塞进合法骨架的 type 也被拒在 type 上。
  assert.equal(EVENT_TYPES.includes('speech-policy-change'), false, 'speech-policy-change 不是账本 v1 的事件类型');
  const v = validateEvent({ ...V1_SKELETON, type: 'speech-policy-change' });
  assert.equal(v.ok, false);
  assert.deepEqual([...problemFields(v)], ['type']);
});
