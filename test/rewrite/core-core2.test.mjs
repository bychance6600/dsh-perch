// core-wire-core2：最后一批不可达契约/宿主模块的收口钉住测试（只读核查，不改运行时、schema、路由、ACL）。
// 只钉「不改账本 v1 / 不改三模块口径就接不上」的硬冲突；其余缺真源/缺宿主入口的结论见
// docs/core-wire-core2-收口建议-2026-12-20.md。全部合成输入，不触网、不写盘、不读真实账本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent, EVENT_FIELDS, EVENT_TYPES } from '../../src/event.js';
import { SPEECH_OUTCOMES as POLICY_SPEECH_OUTCOMES } from '../../src/speechpolicy.js';
import {
  makeLifecycleEvent, makeDeletionAudit, DELETION_COVERAGE_TABLE, DATA_SCOPES,
} from '../../src/deletionmap.js';
import { DELETION_SCOPES, validateDeletion, deletionAudit } from '../../src/identitygate.js';

const AT = '2026-12-20T10:00:00.000Z';
const V1_KNOWN = new Set(EVENT_FIELDS.map((f) => f.name));
const problemFields = (verdict) => new Set(verdict.problems.map((p) => p.field));

// 按 v1 必填/可选补全一条「本来合法」的事件骨架，再把别家的产出 spread 进来，单独暴露「未知字段」问题。
const V1_SKELETON = Object.freeze({
  seq: null, id: 'ev-synthetic-1', turn_id: 'turn-1', type: 'utterance', ts: AT, recorded_at: AT, body: 'x',
  body_hash: null, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null },
  audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], prev_hash: null,
  self_hash: null, action: 'say',
});




test('deletionmap.makeLifecycleEvent 与账本 v1 不兼容：v1 没有 epoch/operator/scopes/auditRefs', () => {
  const made = makeLifecycleEvent({
    type: 'reset-started', operator: 'owner', ts: AT, scopes: [...DATA_SCOPES], epoch: 'e2', auditRefs: ['audit-1'],
  });
  assert.equal(made.ok, true);
  assert.equal(EVENT_TYPES.includes(made.event.type), true, 'reset-started 类型已登记');
  const v = validateEvent(made.event);
  assert.equal(v.ok, false);
  const fields = problemFields(v);
  for (const k of ['kind', 'operator', 'scopes', 'epoch', 'auditRefs']) assert.ok(fields.has(k), `未知字段 ${k}`);
  for (const k of ['id', 'turn_id', 'recorded_at', 'body', 'source', 'audience']) assert.ok(fields.has(k), `缺必填 ${k}`);
  // 产出里 v1 认识的字段只有 type / ts；其余全被拒（v1 无处存 epoch）。
  assert.deepEqual(Object.keys(made.event).filter((k) => V1_KNOWN.has(k)).sort(), ['ts', 'type']);
  for (const k of ['epoch', 'operator', 'scopes', 'auditRefs']) assert.equal(V1_KNOWN.has(k), false, `${k} 不在 v1 EVENT_FIELDS`);
  const padded = validateEvent({ ...V1_SKELETON, ...made.event });
  assert.equal(padded.ok, false);
  for (const k of ['kind', 'operator', 'scopes', 'epoch', 'auditRefs']) assert.ok(problemFields(padded).has(k), `补齐后仍拒 ${k}`);
});

