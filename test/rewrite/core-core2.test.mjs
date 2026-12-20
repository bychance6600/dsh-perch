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
import { deletionAuditCall, resetPrecheck } from '../../src/authorityops.js';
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

test('删除面词表错位：identitygate 的 channels 与 deletionmap 的 channel-residue 不能互认，authorityops 却并集放行', () => {
  // ① 两套 8 项 scope 仅第 8 项不同。
  assert.ok(DELETION_SCOPES.includes('channels'));
  assert.equal(DELETION_SCOPES.includes('channel-residue'), false);
  assert.ok(DATA_SCOPES.includes('channel-residue'));
  assert.equal(DATA_SCOPES.includes('channels'), false);
  assert.deepEqual(DELETION_SCOPES.slice(0, 7), DATA_SCOPES.slice(0, 7));

  // ② authorityops.deletionAuditCall 接受 identitygate 词表的 'channels' 并回 ok（走 fallback 构造，不经 deletionmap 校验）。
  const host = { authenticated: true, viewer: 'owner', instanceId: 'inst-1' };
  const called = deletionAuditCall({ host, at: AT, scopes: ['channels'], result: 'no-recoverable-content' });
  assert.equal(called.ok, true);
  assert.deepEqual(called.audit.scopes, ['channels']);
  // 但 deletionmap 自己的审计构造拒同一组 scopes。
  assert.deepEqual(makeDeletionAudit({ deletedAt: AT, scopes: ['channels'] }), { ok: false, audit: null, reason: 'bad-scopes' });
  assert.equal(makeDeletionAudit({ deletedAt: AT, scopes: ['channel-residue'] }).ok, true);

  // ③ resetPrecheck 同样并集放行 'channels'；其自报 impact 却只列 DATA_SCOPES。
  const pre = resetPrecheck({ host, confirm: true, now: Date.parse(AT), scope: 'channels' });
  assert.equal(pre.ok, true);
  assert.deepEqual(pre.scope, ['channels']);
  assert.equal(pre.impact.includes('channels'), false);
  assert.ok(pre.impact.includes('channel-residue'));

  // ④ 完全删除校验只认 identitygate 的 8 项：喂 deletionmap 的 DATA_SCOPES 会 scope-incomplete。
  assert.equal(validateDeletion({ ownerVerified: true, confirmed: true, trigger: 'owner-settings', scopes: [...DELETION_SCOPES] }).ok, true);
  assert.deepEqual(
    validateDeletion({ ownerVerified: true, confirmed: true, trigger: 'owner-settings', scopes: [...DATA_SCOPES] }),
    { ok: false, reason: 'scope-incomplete', scope: null },
  );

  // ⑤ 两套最小审计形状/结果词也不同：{at,scope,result:'irrecoverable'} vs {deletedAt,scopes,result:'no-recoverable-content'}。
  const a1 = deletionAudit([...DELETION_SCOPES], AT);
  const a2 = makeDeletionAudit({ deletedAt: AT, scopes: [...DATA_SCOPES] }).audit;
  assert.deepEqual(Object.keys(a1), ['at', 'scope', 'result']);
  assert.deepEqual(Object.keys(a2), ['deletedAt', 'scopes', 'result']);
  assert.notEqual(a1.result, a2.result);

  // ⑥ 覆盖表按 deletionmap 词表描述动作：第 8 项是 channel-residue/request-removal，没有 channels 行。
  assert.deepEqual(DELETION_COVERAGE_TABLE.find((x) => x.scope === 'channel-residue'), { scope: 'channel-residue', action: 'request-removal' });
  assert.equal(DELETION_COVERAGE_TABLE.find((x) => x.scope === 'channels'), undefined);
  assert.equal(DELETION_COVERAGE_TABLE.find((x) => x.scope === 'ledger').action, 'clear');
});
