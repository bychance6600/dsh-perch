import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PerchError, isPerchError } from '../../src/errors.js';
import {
  ACTION_TYPES, EVENT_FIELDS, EVENT_TYPES, LEDGER_FORMAT_VERSION, SCHEMA_FINGERPRINT,
  canonicalize, checkFormatVersion, makeEvent, specFingerprint, validateEvent,
} from '../../src/event.js';
// 规格表的期望视图（硬编码一份，防止实现悄悄增删字段 / 改枚举）。
const NOW = new Date('2026-12-14T04:00:00.000Z');
const EXPECTED_TYPES = ['utterance', 'judgment', 'revise', 'correction', 'refusal', 'reunion', 'see', 'do', 'think', 'taint-cleared', 'rotation', 'derived', 'derived-invalidated', 'deleted'];
const EXPECTED_FIELDS = ['seq', 'id', 'turn_id', 'type', 'ts', 'recorded_at', 'body', 'body_hash', 'refs', 'tags', 'fidelity', 'source', 'audience', 'inferred', 'taint', 'taint_refs', 'prev_hash', 'self_hash', 'action'];
const REQUIRED_FIELDS = ['id', 'turn_id', 'type', 'ts', 'body', 'source', 'audience'];
// 每个格式版本必须登记自己那份指纹：改规格不改这里 = 红（字段变了没升版 = 红）。
const EXPECTED_FINGERPRINTS = { 1: '56a497c8a12ab1a758e98739a6349226b05c9b6df40a0c80b14e36776a0b33c1' };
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
test('格式版本常量是 1；checkFormatVersion(1) 通过；v2 与非法值一律 E_BAD_ARGUMENT', () => {
  assert.equal(LEDGER_FORMAT_VERSION, 1);
  assert.equal(checkFormatVersion(1), 1);
  assert.throws(() => checkFormatVersion(2), (error) => {
    isBadArgument(error);
    assert.match(error.message, /新/);
    return true;
  });
  for (const bad of [0, '1', 1.5, null, undefined, -1, Number.NaN, Infinity, {}]) {
    assert.throws(() => checkFormatVersion(bad), isBadArgument, `版本 ${String(bad)} 应被拒`);
  }
});
test('类型/动作枚举：14 个 type 且逐个能 makeEvent，未知 type 报在 type 上；四值动作 + null 可用、feel 被报', () => {
  assert.deepEqual([...EVENT_TYPES], EXPECTED_TYPES);
  assert.equal(new Set(EVENT_TYPES).size, 14);
  assert.equal(Object.isFrozen(EVENT_TYPES), true);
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
test('EVENT_FIELDS 字段集合恰为 19 个、顺序与规格一致、逐条冻结、键形状合规、required 只标 7 个', () => {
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
    const result = validateEvent(without(name));
    assert.equal(result.ok, false, `少了 ${name} 该被报`);
    assert.deepEqual(fieldsOf(result), [name], `少 ${name} 时应只报它`);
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
  for (const name of ['refs', 'tags', 'taint_refs']) assert.deepEqual(event[name], [], name);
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
test('结构指纹防线：当前版本的指纹必须登记在案；字段规格变了却没升版，指纹必然对不上（红了 = 得升版并登记新指纹）', () => {
  assert.ok(EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], `升了 LEDGER_FORMAT_VERSION 就必须在 EXPECTED_FINGERPRINTS 里登记 v${LEDGER_FORMAT_VERSION} 的指纹`);
  assert.deepEqual(EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], SCHEMA_FINGERPRINT, '硬编码的登记值必须等于常量');
  assert.equal(specFingerprint(), SCHEMA_FINGERPRINT);
  assert.equal(fingerprintOf(EVENT_FIELDS), SCHEMA_FINGERPRINT, '常量必须是对规格表算出来的那个值');
  const copy = JSON.parse(JSON.stringify(EVENT_FIELDS));
  copy.find((item) => item.name === 'fidelity').values.push('paraphrase');
  assert.notEqual(fingerprintOf(copy), EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], '加了 fidelity 值却没升版/没登记新指纹');
  assert.equal(specFingerprint(), SCHEMA_FINGERPRINT, '现算的规格表必须还是硬编码那份');
  const copy2 = JSON.parse(JSON.stringify(EVENT_FIELDS));
  copy2.find((item) => item.name === 'action').required = true;
  assert.notEqual(fingerprintOf(copy2), EXPECTED_FINGERPRINTS[LEDGER_FORMAT_VERSION], '可空字段变必填也必须升版登记');
});
