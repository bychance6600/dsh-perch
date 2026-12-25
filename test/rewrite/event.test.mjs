import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PerchError, isPerchError } from '../../src/errors.js';
import {
  ACTION_TYPES, EVENT_FIELDS, EVENT_TYPES, LEDGER_FORMAT_VERSION, SCHEMA_FINGERPRINT, TYPES_FINGERPRINT,
  canonicalize, checkFormatVersion, makeEvent, specFingerprint, typesFingerprint, validateEvent,
} from '../../src/event.js';
// 规格表的期望视图（硬编码一份，防止实现悄悄增删字段 / 改枚举）。
const NOW = new Date('2026-12-14T04:00:00.000Z');
// 77 个：原 14 个顺序不动在前，18 补丁新增 63 个按图纸分组顺序在后（硬编码，和实现各写一份）。
const EXPECTED_TYPES = [
  'utterance', 'judgment', 'revise', 'correction', 'refusal', 'reunion', 'see', 'do', 'think', 'taint-cleared', 'rotation', 'derived', 'derived-invalidated', 'deleted',
  'judgment-revised', 'judgment-withdrawn', 'action-observed', 'outcome-observed', 'revision',
  'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn',
  'interest-noted', 'interest-revisited', 'interest-paused', 'interest-ended',
  'plan-proposed', 'plan-step-observed', 'plan-revised', 'plan-abandoned',
  'affect-report', 'affect-revisited', 'regulation-action', 'affect-revised',
  'interaction-observed', 'boundary-set', 'boundary-acknowledged', 'rupture-noted', 'repair-proposed', 'repair-accepted', 'repair-declined', 'contact-paused', 'contact-resumed',
  'entity-alias-proposed', 'entity-alias-confirmed', 'entity-alias-rejected', 'episode-link', 'episode-split', 'index-correction',
  'identity-configured', 'identity-corrected', 'reset-started', 'reset-completed', 'deletion-requested', 'deletion-completed',
  'speech-intent', 'speech-suppressed', 'delivery-attempt', 'delivery-result',
  'contact-consent', 'contact-stop-requested', 'delivery-corrected', 'interaction-repair-proposed', 'interaction-repair-response',
  'perception-result', 'speaker-match',
  'wake-opportunity', 'wake-context-selected', 'wake-outcome',
  'rotation-proposed', 'rotation-started', 'rotation-completed', 'rotation-failed', 'continuity-issue',
  'growth-review-offer',
];
const EXPECTED_FIELDS = ['seq', 'id', 'turn_id', 'type', 'ts', 'recorded_at', 'body', 'body_hash', 'refs', 'tags', 'fidelity', 'source', 'audience', 'inferred', 'taint', 'taint_refs', 'evidence_refs', 'counterevidence_refs', 'prev_hash', 'self_hash', 'action'];
const REQUIRED_FIELDS = ['id', 'turn_id', 'type', 'ts', 'body', 'source', 'audience'];
// 每个格式版本必须登记自己那份指纹：改规格不改这里 = 红（字段变了没升版 = 红）。结构指纹不含 type 枚举值。
const EXPECTED_FINGERPRINTS = { 1: '918cd423add9f332b0018c34bceccc81514c68adb073e45ab959a8c7a75b20cd', 2: 'f7691004eff4b1b402204f1c625cf18893db7f7db22a63e4348da1f1857f77de' };
// 类型表指纹硬编码期望值：加/删类型的卡必须同步改它（开放动作表的守护；不升账本版本）。
const EXPECTED_TYPES_FINGERPRINT = 'adbe2faa35887df63fb89650118526c06a4cf42a1a38898b83fe7d8dd788d5d5';
/** 最小必填输入；其余默认值由 makeEvent 补。 */
const minimal = (over = {}) => ({
  id: 'ev_1', turn_id: 't_1', type: 'utterance', ts: '2026-12-14T13:00:00+08:00',
  source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, body: '嗯', ...over,
});
/** 一条完整合法事件（19 个字段都在场）。 */
const full = (over = {}) => ({ ...makeEvent(minimal(), { now: () => NOW }), ...over });
const without = (name) => { const event = full(); delete event[name]; return event; };
const fieldsOf = (result) => result.problems.map((problem) => problem.field);
const isBadArgument = (error) => {
  assert.ok(isPerchError(error), '必须抛 PerchError');
  assert.equal(error.code, 'E_BAD_ARGUMENT');
  return true;
};
test('格式版本常量是 2；checkFormatVersion(1 旧账) 与 checkFormatVersion(2) 通过；v3 与非法值一律 E_BAD_ARGUMENT', () => {
  assert.equal(LEDGER_FORMAT_VERSION, 2);
  assert.equal(checkFormatVersion(2), 2);
  assert.equal(checkFormatVersion(1), 1, '旧账 v1 不得因版本被拒');
  assert.throws(() => checkFormatVersion(3), (error) => {
    isBadArgument(error);
    assert.match(error.message, /新/);
    return true;
  });
  for (const bad of [0, '1', 1.5, null, undefined, -1, Number.NaN, Infinity, {}]) {
    assert.throws(() => checkFormatVersion(bad), isBadArgument, `版本 ${String(bad)} 应被拒`);
  }
});
test('类型/动作枚举：77 个 type 无重复、全小写连字符、顺序一致且逐个能 makeEvent，未知 type 报在 type 上；四值动作 + null 可用、feel 被报', () => {
  assert.deepEqual([...EVENT_TYPES], EXPECTED_TYPES);
  assert.equal(EVENT_TYPES.length, 77);
  assert.equal(EXPECTED_TYPES.length, 77, '期望清单自己也得是 77 个');
  assert.equal(new Set(EVENT_TYPES).size, 77);
  for (const type of EXPECTED_TYPES) assert.match(type, /^[a-z][a-z0-9-]*$/, `类型名不合规：${type}`);
  assert.equal(Object.isFrozen(EVENT_TYPES), true);
  assert.ok(!EVENT_TYPES.includes('step-observed') && !EVENT_TYPES.includes('continuity_issue'), '旧写法不许留在类型表里');
  assert.deepEqual([...ACTION_TYPES], ['say', 'do', 'see', 'think']);
  assert.equal(Object.isFrozen(ACTION_TYPES), true);
  for (const type of EXPECTED_TYPES) {
    const event = makeEvent(minimal({ type }), { now: () => NOW });
    assert.equal(event.type, type);
    assert.deepEqual(validateEvent(event), { ok: true, problems: [] });
  }
  for (const action of ['say', 'do', 'see', 'think', null]) {
    assert.equal(validateEvent(full({ action })).ok, true, `action=${String(action)} 应合法`);
  }
  assert.deepEqual(fieldsOf(validateEvent(full({ type: 'meta' }))), ['type']);
  assert.deepEqual(fieldsOf(validateEvent(full({ action: 'feel' }))), ['action']);
  assert.throws(() => makeEvent(minimal({ type: 'meta' }), { now: () => NOW }), isBadArgument);
});
test('EVENT_FIELDS 字段集合恰为 21 个、顺序与规格一致、逐条冻结、键形状合规、required 只标 7 个', () => {
  assert.deepEqual(EVENT_FIELDS.map((field) => field.name), EXPECTED_FIELDS);
  assert.equal(Object.isFrozen(EVENT_FIELDS), true);
  for (const field of EVENT_FIELDS) {
    assert.equal(Object.isFrozen(field), true, `${field.name} 没冻结`);
    const allowed = field.values === undefined ? ['kind', 'name', 'required'] : ['kind', 'name', 'required', 'values'];
    assert.deepEqual(Object.keys(field).sort(), allowed, `${field.name} 的键形状不对`);
    assert.equal(typeof field.required, 'boolean');
    assert.ok(['string', 'number', 'boolean', 'object', 'array', 'enum', 'nullable'].includes(field.kind));
    if (field.values !== undefined) assert.equal(Object.isFrozen(field.values), true);
  }
  assert.deepEqual(EVENT_FIELDS.filter((field) => field.required).map((field) => field.name), REQUIRED_FIELDS);
});
test('未知/派生字段不许进账本：score 被报在 score 上，makeEvent 直接拒', () => {
  const event = full();
  event.score = 1;
  const result = validateEvent(event);
  assert.equal(result.ok, false);
  assert.equal(result.problems[0].field, 'score');
  assert.throws(() => makeEvent(minimal({ score: 1 }), { now: () => NOW }), isBadArgument);
});
test('缺 ts 报在 ts 上；每个字段缺席都各报一条（可空字段也不能缺席）', () => {
  assert.deepEqual(fieldsOf(validateEvent(without('ts'))), ['ts']);
  assert.throws(() => makeEvent(minimal({ ts: undefined }), { now: () => NOW }), isBadArgument);
  for (const name of EXPECTED_FIELDS) {
    if (name === 'evidence_refs' || name === 'counterevidence_refs') continue; // 可缺席字段，见下
    const result = validateEvent(without(name));
    assert.equal(result.ok, false, `少了 ${name} 该被报`);
    assert.deepEqual(fieldsOf(result), [name], `少 ${name} 时应只报它`);
  }
  for (const name of ['evidence_refs', 'counterevidence_refs']) {
    assert.equal(validateEvent(without(name)).ok, true, `少了可缺席字段 ${name} 也应合法（缺省不写）`);
  }
});
const BAD_CASES = [
  ['source', { source: { kind: 'robot', person_id: null } }], ['source', { source: { kind: 'other', person_id: 7 } }],
  ['audience', { audience: { kind: 'crowd', id: null } }], ['audience', { audience: { kind: 'group', id: 3 } }],
  ['inferred', { inferred: 'true' }], ['fidelity', { fidelity: 'paraphrase' }],
  ['taint', { taint: 'x' }], ['seq', { seq: 0 }], ['seq', { seq: 1.5 }],
  ['refs', { refs: ['ok', 3] }], ['tags', { tags: 'promise' }],
  ['taint_refs', { taint_refs: [null] }], ['id', { id: 42 }],
  ['turn_id', { turn_id: 42 }], ['body', { body: 42 }],
];
const OK_CASES = [
  { refs: [] }, { refs: ['ev_2'] }, { tags: ['promise'] }, { taint_refs: ['ev_2'] },
  { seq: null }, { seq: 123456 }, { taint: 'untrusted' }, { fidelity: 'transcript' },
  { audience: { kind: 'person', id: 'p_1' } }, { audience: { kind: 'public', id: null } }, { audience: { kind: 'group', id: 'g_1' } },
];
test('类型/枚举越界各报一条且 field 对得上；边界上的合法值都过', () => {
  for (const [field, over] of BAD_CASES) {
    const result = validateEvent(full(over));
    assert.equal(result.ok, false, JSON.stringify(over));
    assert.deepEqual(fieldsOf(result), [field], `${JSON.stringify(over)} 应报在 ${field}`);
    assert.ok(result.problems[0].why.length > 0);
  }
  for (const over of OK_CASES) assert.equal(validateEvent(full(over)).ok, true, JSON.stringify(over));
});
test('validateEvent 永不抛：歪输入都回 { ok:false, problems } 而不是异常', () => {
  const garbage = [null, undefined, 42, 'ev', [], new Date(), {}, { source: null, audience: 7, ts: 5 }, { refs: null }, { seq: 'x' }];
  for (const bad of garbage) {
    let result;
    assert.doesNotThrow(() => { result = validateEvent(bad); }, `validateEvent(${String(bad)}) 不该抛`);
    assert.equal(result.ok, false);
    assert.ok(result.problems.every((p) => typeof p.field === 'string' && typeof p.why === 'string' && p.why.length > 0));
  }
});
test('ts 必须带时区：无时区/解析不了都被报，+08:00 与 Z 都过；recorded_at 同一套规矩', () => {
  assert.deepEqual(fieldsOf(validateEvent(full({ ts: '2026-12-14T12:00:00' }))), ['ts']);
  assert.deepEqual(fieldsOf(validateEvent(full({ ts: '2026-12-14T99:99:99+08:00' }))), ['ts']);
  assert.deepEqual(fieldsOf(validateEvent(full({ recorded_at: '2026-12-14T12:00:01' }))), ['recorded_at']);
  for (const ts of ['2026-12-14T12:00:00+08:00', '2026-12-14T04:00:00Z', '2026-12-14T04:00:00.000Z', '2026-12-14T04:00:00-05:00']) {
    assert.equal(validateEvent(full({ ts })).ok, true, ts);
  }
});
test('墓碑保留 body_hash：body 空串 + body_hash 通过；两个都空则报在 body_hash 上', () => {
  assert.deepEqual(validateEvent(full({ body: '', body_hash: 'sha256:abc' })), { ok: true, problems: [] });
  assert.deepEqual(fieldsOf(validateEvent(full({ body: '', body_hash: null }))), ['body_hash']);
  assert.deepEqual(fieldsOf(validateEvent(full({ body: '', body_hash: '' }))), ['body_hash']);
});
test('makeEvent 只给最小必填 → 补齐全部默认值（recorded_at 用固定的 now），且不覆盖调用方给的值', () => {
  const event = makeEvent(minimal(), { now: () => NOW });
  assert.equal(event.recorded_at, '2026-12-14T04:00:00.000Z');
  assert.deepEqual(Object.keys(event).sort(), [...EXPECTED_FIELDS].sort());
  const nullable = [['seq', null], ['body_hash', null], ['self_hash', null], ['prev_hash', null], ['taint', null], ['action', null]];
  for (const [name, value] of nullable) assert.equal(event[name], value, name);
  assert.equal(event.inferred, false);
  assert.equal(event.fidelity, 'original');
  for (const name of ['refs', 'tags', 'taint_refs', 'evidence_refs', 'counterevidence_refs']) assert.deepEqual(event[name], [], name);
  assert.deepEqual(validateEvent(event), { ok: true, problems: [] });
  const kept = makeEvent(minimal({ fidelity: 'summary', tags: ['promise'], action: 'say', seq: 5, inferred: true }), { now: () => NOW });
  assert.equal(kept.inferred, true);
  assert.equal(kept.fidelity, 'summary');
  assert.deepEqual(kept.tags, ['promise']);
  assert.equal(kept.action, 'say');
  assert.equal(kept.seq, 5);
});
test('makeEvent 遇到不合法输入抛 E_BAD_ARGUMENT，message 带第一条 problem 的 field + why', () => {
  assert.throws(() => makeEvent(minimal({ ts: '2026-12-14T12:00:00' }), { now: () => NOW }), (error) => {
    isBadArgument(error);
    assert.ok(error instanceof PerchError);
    assert.match(error.message, /ts/);
    assert.match(error.message, /时区/);
    assert.equal(error.context.field, 'ts');
    assert.ok(Array.isArray(error.context.problems));
    return true;
  });
  for (const bad of [{}, null, undefined, minimal({ source: { kind: 'robot', person_id: null } })]) {
    assert.throws(() => makeEvent(bad, { now: () => NOW }), isBadArgument);
  }
  assert.throws(() => makeEvent(minimal(), { now: () => new Date('nope') }), isBadArgument);
});
const fingerprintOf = (spec) => createHash('sha256').update(canonicalize(spec), 'utf8').digest('hex');
// 结构指纹的期望视图：type 项摘掉枚举值，固定成 { name:'type', required:true, kind:'enum' }（开放动作表）。
const structureFingerprintOf = (fields) => fingerprintOf(fields.map((field) => (
  field.name === 'type' ? { name: 'type', required: true, kind: 'enum' } : field
)));
test('canonicalize：键序不同结果相同（嵌套也排序）、数组保序、undefined 被丢、非对象走 JSON.stringify', () => {
  assert.equal(canonicalize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalize({ z: { y: 1, x: [{ q: 1, p: 2 }] }, a: null }), canonicalize({ a: null, z: { x: [{ p: 2, q: 1 }], y: 1 } }));
  assert.equal(canonicalize([3, 1, 2]), '[3,1,2]');
  assert.notEqual(canonicalize([1, 2]), canonicalize([2, 1]));
  assert.equal(canonicalize({ a: 1, b: undefined, c: 3 }), '{"a":1,"c":3}');
  assert.equal(canonicalize(5), '5');
  assert.equal(canonicalize(null), 'null');
});
test('canonicalize 只收 JSON 值：Date / undefined / 函数 / symbol / bigint / NaN / 非普通对象一律 E_BAD_ARGUMENT', () => {
  for (const bad of [new Date(), undefined, () => 1, Symbol('s'), 10n, NaN, Infinity, { a: () => 1 }, [1, () => 1], new Map()]) {
    assert.throws(() => canonicalize(bad), isBadArgument, `${String(bad)} 不该被序列化`);
  }
  assert.equal(canonicalize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(canonicalize([1, undefined, 2]), '[1,null,2]');
});
test('结构指纹防线：当前版本的指纹必须登记在案；字段规格变了却没升版，指纹必然对不上（红了 = 得升版并登记新指纹）；type 枚举值不参与', () => {
  assert.ok(EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], `升了 LEDGER_FORMAT_VERSION 就必须在 EXPECTED_FINGERPRINTS 里登记 v${LEDGER_FORMAT_VERSION} 的指纹`);
  assert.deepEqual(EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], SCHEMA_FINGERPRINT, '硬编码的登记值必须等于常量');
  assert.equal(specFingerprint(), SCHEMA_FINGERPRINT);
  assert.equal(structureFingerprintOf(EVENT_FIELDS), SCHEMA_FINGERPRINT, '常量必须是对去掉 type 枚举后的规格表算出来的那个值');
  // 改 EVENT_TYPES 不影响结构指纹：EVENT_FIELDS 里 type 的枚举值仍是完整类型表（只是不参与指纹），换成假类型列表指纹照样相等。
  const typeField = EVENT_FIELDS.find((field) => field.name === 'type');
  assert.deepEqual([...typeField.values], EXPECTED_TYPES, 'EVENT_FIELDS 里 type 的枚举值仍应是完整类型表');
  const fakeTypes = JSON.parse(JSON.stringify(EVENT_FIELDS));
  fakeTypes.find((item) => item.name === 'type').values = ['fake-type', 'another-fake'];
  assert.equal(structureFingerprintOf(fakeTypes), SCHEMA_FINGERPRINT, '改 EVENT_TYPES（type 枚举值）不该影响结构指纹');
  const copy = JSON.parse(JSON.stringify(EVENT_FIELDS));
  copy.find((item) => item.name === 'fidelity').values.push('paraphrase');
  assert.notEqual(structureFingerprintOf(copy), EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], '加了 fidelity 值却没升版/没登记新指纹（fidelity 不是 type，仍参与结构指纹）');
  assert.equal(specFingerprint(), SCHEMA_FINGERPRINT, '现算的规格表必须还是硬编码那份');
  const copy2 = JSON.parse(JSON.stringify(EVENT_FIELDS));
  copy2.find((item) => item.name === 'action').required = true;
  assert.notEqual(structureFingerprintOf(copy2), EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], '可空字段变必填也必须升版登记');
  const copy3 = JSON.parse(JSON.stringify(EVENT_FIELDS));
  copy3.find((item) => item.name === 'body').kind = 'number';
  assert.notEqual(structureFingerprintOf(copy3), EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], '字段 kind 变了也必须升版登记');
});
test('类型表指纹防线：typesFingerprint() === TYPES_FINGERPRINT === 硬编码期望值；加/删类型不更新它 = 红', () => {
  assert.match(TYPES_FINGERPRINT, /^[0-9a-f]{64}$/);
  assert.equal(typesFingerprint(), TYPES_FINGERPRINT, '现算的类型表指纹必须等于常量');
  assert.equal(TYPES_FINGERPRINT, EXPECTED_TYPES_FINGERPRINT, '类型表变了必须同步改 TYPES_FINGERPRINT 并在测试里登记新值');
  assert.equal(fingerprintOf(EVENT_TYPES), TYPES_FINGERPRINT, '常量必须是对 EVENT_TYPES 算出来的那个值');
  assert.equal(fingerprintOf(EXPECTED_TYPES), TYPES_FINGERPRINT, '测试硬编码的类型清单也必须对得上同一份指纹');
  assert.notEqual(fingerprintOf(EXPECTED_TYPES.slice(0, -1)), TYPES_FINGERPRINT, '删一个类型不更新 TYPES_FINGERPRINT 必须红');
  assert.notEqual(fingerprintOf([...EXPECTED_TYPES, 'fake-type']), TYPES_FINGERPRINT, '加一个类型不更新 TYPES_FINGERPRINT 必须红');
  assert.notEqual(TYPES_FINGERPRINT, SCHEMA_FINGERPRINT, '类型表指纹与结构指纹各守一边，不该是同一个值');
});
