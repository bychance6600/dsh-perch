import test from 'node:test';
import assert from 'node:assert/strict';
import * as ig from '../../src/identitygate.js';
import {
  GENDER_VALUES, DELETION_SCOPES, validateInitialConfig, identityConflict, makeOwnerResponse,
  planReset, epochReadable, validateDeletion, deletionAudit, canRecoverAfterDeletion,
} from '../../src/identitygate.js';

const NOW = 1000;
const CONFIG = { name: '小X', gender: '男', operator: 'owner', at: NOW };
const RESET = { ownerVerified: true, newEpoch: 'e2', reason: '重置', operator: 'owner' };
const DEL = { ownerVerified: true, confirmed: true, trigger: 'owner-settings' };

function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function revokedProxy(t = {}) { const { proxy, revoke } = Proxy.revocable(t, {}); revoke(); return proxy; }
function boom(obj, keys) { for (const k of keys) Object.defineProperty(obj, k, { get: () => { throw new Error('boom'); }, configurable: true }); return obj; }

test('导出面与冻结常量：性别值、删除范围齐全且冻结', () => {
  assert.deepEqual(Object.keys(ig).sort(), [
    'DELETION_SCOPES', 'GENDER_VALUES', 'canRecoverAfterDeletion', 'deletionAudit', 'epochReadable',
    'identityConflict', 'makeOwnerResponse', 'planReset', 'validateDeletion', 'validateInitialConfig',
  ]);
  assert.deepEqual(GENDER_VALUES, ['男', '女']);
  assert.deepEqual(DELETION_SCOPES, ['ledger', 'derived', 'media', 'workspace', 'logs', 'backups', 'keys', 'channels']);
  assert.equal(Object.isFrozen(GENDER_VALUES) && Object.isFrozen(DELETION_SCOPES), true);
  assert.throws(() => { GENDER_VALUES.push('其他'); }, TypeError);
  assert.throws(() => { DELETION_SCOPES.pop(); }, TypeError);
});

test('validateInitialConfig：有效输入 → 新 config 快照（字段齐全、at 原样）', () => {
  const input = { ...CONFIG, extra: '不收' };
  const out = validateInitialConfig(input);
  assert.deepEqual(out, { ok: true, reason: null, config: CONFIG });
  assert.equal(out.ok, true);
  assert.notEqual(out.config, input);
  assert.deepEqual(Object.keys(out.config).sort(), ['at', 'gender', 'name', 'operator']);
  assert.equal('score' in out || 'score' in out.config, false);
  const iso = '2026-12-15T00:00:00.000Z';
  assert.equal(validateInitialConfig({ ...CONFIG, at: iso }).config.at, iso);
  const date = new Date(NOW);
  assert.equal(validateInitialConfig({ ...CONFIG, at: date }).config.at, date);
  assert.equal(validateInitialConfig({ ...CONFIG, name: '小Y', gender: '女' }).ok, true);
  assert.deepEqual(validateInitialConfig(input), validateInitialConfig(input));
});

test('validateInitialConfig：逐项坏输入原因', () => {
  const v = validateInitialConfig;
  for (const name of ['', '   ', 7, null, undefined, {}, []]) assert.deepEqual(v({ ...CONFIG, name }), { ok: false, reason: 'bad-name', config: null }, String(name));
  for (const gender of ['其他', '', ' 男', '男 ', 'M', 7, null, undefined, {}, ['男']]) assert.equal(v({ ...CONFIG, gender }).reason, 'bad-gender', String(gender));
  for (const operator of ['', '  ', 7, null, undefined]) assert.equal(v({ ...CONFIG, operator }).reason, 'bad-operator', String(operator));
  for (const at of ['xx', '', NaN, Infinity, -Infinity, null, undefined, {}, [], new Date(NaN), true]) assert.equal(v({ ...CONFIG, at }).reason, 'bad-at', String(at));
  for (const bad of [null, undefined, 'x', 7, [], true, new Date(), Object.create({ name: 'x' }), () => CONFIG]) assert.deepEqual(v(bad), { ok: false, reason: 'bad-input', config: null });
  const missing = { ...CONFIG }; delete missing.gender;
  assert.equal(v(missing).reason, 'bad-gender');
  const noName = { ...CONFIG }; delete noName.name;
  assert.equal(v(noName).reason, 'bad-name');
});

test('identityConflict：男/女冲突保持并列；相同/非法/坏输入不冲突；不改入参', () => {
  assert.deepEqual(identityConflict('男', '女'), { conflict: true, resolution: 'keep-both' });
  assert.deepEqual(identityConflict('女', '男'), { conflict: true, resolution: 'keep-both' });
  for (const [a, b] of [['男', '男'], ['女', '女'], ['男', '未知'], ['未知', '女'], ['男', ''], ['男', null], [null, null], ['男', undefined], ['其他', '男'], [7, 8], [{}, []]]) {
    assert.deepEqual(identityConflict(a, b), { conflict: false, resolution: 'keep-both' }, JSON.stringify([a, b]));
  }
  const out = identityConflict('男', '女');
  assert.deepEqual(Object.keys(out).sort(), ['conflict', 'resolution']);
  assert.equal('score' in out, false);
  assert.equal(identityConflict(revokedProxy(), '女').conflict, false);
  assert.equal(identityConflict(Symbol('男'), '女').conflict, false);
});

test('makeOwnerResponse：只追加带来源回应；空 text/坏 at 失败', () => {
  const out = makeOwnerResponse('你其实是女生', NOW);
  assert.deepEqual(out, { ok: true, response: { source: 'owner', kind: 'owner-response', text: '你其实是女生', at: NOW } });
  assert.deepEqual(Object.keys(out.response).sort(), ['at', 'kind', 'source', 'text']);
  assert.equal('score' in out || 'score' in out.response, false);
  assert.equal(makeOwnerResponse('x', '2026-12-15T00:00:00.000Z').ok, true);
  assert.equal(makeOwnerResponse('x', new Date(NOW)).response.at instanceof Date, true);
  for (const text of ['', '   ', 7, null, undefined, {}, []]) assert.deepEqual(makeOwnerResponse(text, NOW), { ok: false, response: null }, String(text));
  for (const at of ['xx', null, undefined, NaN, Infinity, {}, new Date(NaN)]) assert.deepEqual(makeOwnerResponse('x', at), { ok: false, response: null }, String(at));
  assert.deepEqual(makeOwnerResponse('x', NOW), makeOwnerResponse('x', NOW));
});

test('planReset：有效 → 新 epoch 计划（不删旧历史、at 为 now 原样）', () => {
  const out = planReset(RESET, { now: NOW });
  assert.deepEqual(out, { ok: true, reason: null, plan: { newEpoch: 'e2', reason: '重置', operator: 'owner', at: NOW } });
  assert.deepEqual(Object.keys(out.plan).sort(), ['at', 'newEpoch', 'operator', 'reason']);
  assert.equal('oldEpoch' in out.plan || 'delete' in out.plan || 'score' in out.plan, false);
  const iso = '2026-12-15T00:00:00.000Z';
  assert.equal(planReset(RESET, { now: iso }).plan.at, iso);
  const date = new Date(NOW);
  assert.equal(planReset(RESET, { now: date }).plan.at, date);
  assert.equal(planReset(RESET, { now: new Date(NOW) }).ok, true);
  assert.deepEqual(planReset(RESET, { now: NOW }), planReset(RESET, { now: NOW }));
});

test('planReset：逐项失败原因', () => {
  const p = (over = {}, opts = { now: NOW }) => planReset({ ...RESET, ...over }, opts);
  assert.deepEqual(p({ ownerVerified: false }), { ok: false, reason: 'not-owner', plan: null });
  assert.deepEqual(p({ ownerVerified: 'true' }), { ok: false, reason: 'not-owner', plan: null });
  for (const ownerVerified of [undefined, 1, 'yes', null]) assert.equal(p({ ownerVerified }).reason, 'not-owner');
  for (const newEpoch of ['', '   ', 7, null, undefined]) assert.equal(p({ newEpoch }).reason, 'bad-epoch', String(newEpoch));
  for (const reason of ['', '   ', 7, null, undefined]) assert.equal(p({ reason }).reason, 'bad-reason', String(reason));
  for (const operator of ['', '   ', 7, null, undefined]) assert.equal(p({ operator }).reason, 'bad-operator', String(operator));
  for (const opts of [{ now: null }, { now: NaN }, { now: Infinity }, { now: 'bad' }, { now: true }, { now: {} }, {}, null, 7]) {
    assert.deepEqual(planReset(RESET, opts), { ok: false, reason: 'bad-now', plan: null }, String(opts));
  }
  assert.equal(planReset(RESET).reason, 'bad-now');
  for (const bad of [null, undefined, 'x', 7, [], true, new Date()]) assert.equal(planReset(bad, { now: NOW }).reason, 'not-owner', String(bad));
  const noOwner = { ...RESET }; delete noOwner.ownerVerified;
  assert.equal(planReset(noOwner, { now: NOW }).reason, 'not-owner');
});

test('epochReadable：相等可读；跨 epoch 仅显式严格 true 可读；坏输入 false', () => {
  assert.equal(epochReadable('e1', 'e1'), true);
  assert.equal(epochReadable('e2', 'e1'), false);
  assert.equal(epochReadable('e2', 'e1', { explicit: true }), true);
  assert.equal(epochReadable('e1', 'e2', { explicit: true }), true);
  for (const explicit of ['yes', 'true', 1, {}, [], null, undefined]) assert.equal(epochReadable('e2', 'e1', { explicit }), false, String(explicit));
  for (const bad of [[null, 'e1'], ['e2', null], [undefined, undefined], ['', ''], ['  ', '  '], [7, 7], [{}, {}], [['e1'], ['e1']]]) {
    assert.equal(epochReadable(...bad), false);
    assert.equal(epochReadable(...bad, { explicit: true }), false);
  }
  for (const bad of [null, undefined, 7, 'x', true]) assert.equal(epochReadable('e2', 'e1', bad), false);
  assert.equal(epochReadable('e2', 'e1', { get explicit() { throw new Error('boom'); } }), false);
  assert.equal(epochReadable('e1', 'e1', null), true);
  assert.equal(epochReadable(revokedProxy(), 'e1'), false);
});

test('validateDeletion：仅主人 + 二次确认 + owner-settings + 全量 8 项 scope 才通过', () => {
  const v = validateDeletion;
  const ok = v(DEL);
  assert.deepEqual(ok, { ok: true, reason: null, scope: [...DELETION_SCOPES] });
  assert.notEqual(ok.scope, DELETION_SCOPES);
  assert.equal(Object.isFrozen(ok.scope), false);
  assert.equal('score' in ok, false);
  assert.deepEqual(v({ ...DEL, scopes: [...DELETION_SCOPES] }), ok);
  assert.deepEqual(v({ ...DEL, scopes: [...DELETION_SCOPES].reverse() }), ok);
  assert.deepEqual(v({ ...DEL, scopes: null }), ok);
  assert.deepEqual(v({ ...DEL, scopes: 'ledger' }), ok);
  assert.deepEqual(v({ ...DEL, scopes: undefined }), ok);
  ok.scope.push('x');
  assert.equal(DELETION_SCOPES.length, 8);
  assert.deepEqual(v(DEL).scope, [...DELETION_SCOPES]);
});

test('validateDeletion：逐项失败原因（not-owner/needs-confirm/not-allowed-trigger/scope-incomplete）', () => {
  const v = validateDeletion;
  assert.deepEqual(v({ ...DEL, ownerVerified: false }), { ok: false, reason: 'not-owner', scope: null });
  assert.deepEqual(v({ ...DEL, ownerVerified: 'true' }), { ok: false, reason: 'not-owner', scope: null });
  assert.deepEqual(v({ ...DEL, confirmed: false }), { ok: false, reason: 'needs-confirm', scope: null });
  assert.deepEqual(v({ ...DEL, confirmed: 'true' }), { ok: false, reason: 'needs-confirm', scope: null });
  const noConfirm = { ...DEL }; delete noConfirm.confirmed;
  assert.equal(v(noConfirm).reason, 'needs-confirm');
  for (const trigger of ['conversation-tool', '', 'owner-settings ', 'owner', null, undefined, ['owner-settings']]) {
    assert.deepEqual(v({ ...DEL, trigger }), { ok: false, reason: 'not-allowed-trigger', scope: null }, String(trigger));
  }
  assert.deepEqual(v({ ...DEL, scopes: DELETION_SCOPES.filter((s) => s !== 'keys') }), { ok: false, reason: 'scope-incomplete', scope: null });
  assert.deepEqual(v({ ...DEL, scopes: ['ledger'] }), { ok: false, reason: 'scope-incomplete', scope: null });
  assert.equal(v({ ...DEL, scopes: [] }).reason, 'scope-incomplete');
  assert.equal(v({ ...DEL, scopes: [...DELETION_SCOPES, 7] }).reason, 'scope-incomplete');
  assert.equal(v({ ...DEL, scopes: [...DELETION_SCOPES.slice(0, 7), undefined] }).reason, 'scope-incomplete');
  assert.equal(v({ ...DEL, scopes: [, ...DELETION_SCOPES] }).reason, 'scope-incomplete');
  assert.equal(v({ ...DEL, scopes: revokedProxy([...DELETION_SCOPES]) }).reason, 'not-owner');
  // 优先级：owner → confirm → trigger → scope
  assert.equal(v({ ownerVerified: false, confirmed: false, trigger: 'conversation-tool', scopes: [] }).reason, 'not-owner');
  assert.equal(v({ ...DEL, confirmed: false, trigger: 'conversation-tool', scopes: [] }).reason, 'needs-confirm');
  assert.equal(v({ ...DEL, trigger: 'conversation-tool', scopes: [] }).reason, 'not-allowed-trigger');
  for (const bad of [null, undefined, 'x', 7, [], true, new Date()]) assert.equal(v(bad).reason, 'not-owner', String(bad));
});

test('deletionAudit：最小审计只留 at/字符串 scope 拷贝/irrecoverable，不含正文', () => {
  const scope = ['ledger', 'keys'];
  const out = deletionAudit(scope, NOW);
  assert.deepEqual(out, { at: NOW, scope: ['ledger', 'keys'], result: 'irrecoverable' });
  assert.deepEqual(Object.keys(out).sort(), ['at', 'result', 'scope']);
  assert.equal('score' in out || 'body' in out || 'text' in out, false);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { at: NOW, scope: ['ledger', 'keys'], result: 'irrecoverable' });
  out.scope.push('x');
  assert.deepEqual(scope, ['ledger', 'keys']);
  assert.deepEqual(deletionAudit(['ledger', 7, null, '', { body: '秘密' }, 'keys'], NOW).scope, ['ledger', '', 'keys']);
  assert.deepEqual(deletionAudit([, 'keys'], NOW).scope, ['keys']);
  assert.deepEqual(deletionAudit('ledger', NOW), { at: NOW, scope: [], result: 'irrecoverable' });
  assert.deepEqual(deletionAudit(null, NOW), { at: NOW, scope: [], result: 'irrecoverable' });
  assert.deepEqual(deletionAudit(['ledger'], 'bad-at'), { at: 'bad-at', scope: ['ledger'], result: 'irrecoverable' });
  assert.equal(deletionAudit(['ledger'], undefined).at, undefined);
  const arrThrow = new Proxy(['ledger'], { get(t, p, r) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p, r); } });
  assert.deepEqual(deletionAudit(arrThrow, NOW), { at: NOW, scope: [], result: 'irrecoverable' });
  assert.deepEqual(deletionAudit(revokedProxy(['ledger']), NOW), { at: NOW, scope: [], result: 'irrecoverable' });
  assert.equal(canRecoverAfterDeletion(), false);
  assert.equal(canRecoverAfterDeletion(), canRecoverAfterDeletion());
});

test('坏输入/稀疏/getter 抛错/撤销 Proxy 不抛；深冻结入参不抛；不改入参；两次一致', () => {
  for (const k of ['name', 'gender', 'operator', 'at']) assert.equal(validateInitialConfig(boom({ ...CONFIG }, [k])).ok, false, k);
  assert.equal(validateInitialConfig(boom({ name: 'x', gender: '男', operator: 'owner', at: NOW }, ['name'])).reason, 'bad-input');
  assert.equal(validateInitialConfig(revokedProxy(CONFIG)).reason, 'bad-input');

  for (const k of ['ownerVerified', 'newEpoch', 'reason', 'operator']) assert.equal(planReset(boom({ ...RESET }, [k]), { now: NOW }).ok, false, k);
  assert.equal(planReset(revokedProxy(RESET), { now: NOW }).ok, false);
  assert.equal(planReset(RESET, revokedProxy({ now: NOW })).reason, 'bad-now');
  assert.equal(planReset(RESET, boom({ now: NOW }, ['now'])).reason, 'bad-now');
  assert.equal(planReset(boom({ ...RESET }, ['ownerVerified']), revokedProxy({ now: NOW })).reason, 'bad-now');

  for (const k of ['ownerVerified', 'confirmed', 'trigger', 'scopes']) assert.equal(validateDeletion(boom({ ...DEL }, [k])).ok, false, k);
  assert.equal(validateDeletion(revokedProxy(DEL)).ok, false);
  const arrThrow = new Proxy([...DELETION_SCOPES], { get(t, p, r) { if (p === '0') throw new Error('boom'); return Reflect.get(t, p, r); } });
  assert.equal(validateDeletion({ ...DEL, scopes: arrThrow }).reason, 'scope-incomplete');

  // 单次读取快照：getter 只读一次且只认第一值
  let reads = 0;
  const flip = { ownerVerified: true, confirmed: true, trigger: 'owner-settings' };
  Object.defineProperty(flip, 'ownerVerified', { get() { reads += 1; return reads === 1 ? true : false; }, enumerable: true });
  assert.equal(validateDeletion(flip).ok, true);
  assert.equal(reads, 1);

  // 深冻结入参不抛、不改、结果一致
  const frozenConfig = deepFreeze({ ...CONFIG });
  const frozenReset = deepFreeze({ ...RESET });
  const frozenDel = deepFreeze({ ...DEL, scopes: [...DELETION_SCOPES] });
  const frozenOpts = deepFreeze({ now: NOW });
  assert.equal(validateInitialConfig(frozenConfig).ok, true);
  assert.deepEqual(frozenConfig, { ...CONFIG });
  assert.equal(planReset(frozenReset, frozenOpts).ok, true);
  assert.equal(planReset(frozenReset, deepFreeze({ now: 'bad' })).ok, false);
  assert.equal(validateDeletion(frozenDel).ok, true);
  assert.deepEqual(frozenDel.scopes, [...DELETION_SCOPES]);
  assert.deepEqual(frozenOpts, { now: NOW });
  assert.equal(epochReadable('e2', 'e1', deepFreeze({ explicit: true })), true);
  assert.equal(epochReadable('e2', 'e1', deepFreeze({ explicit: 'yes' })), false);

  // 两次一致
  assert.deepEqual(validateInitialConfig(CONFIG), validateInitialConfig(CONFIG));
  assert.deepEqual(identityConflict('男', '女'), identityConflict('男', '女'));
  assert.deepEqual(makeOwnerResponse('话', NOW), makeOwnerResponse('话', NOW));
  assert.deepEqual(planReset(RESET, { now: NOW }), planReset(RESET, { now: NOW }));
  assert.deepEqual(validateDeletion(DEL), validateDeletion(DEL));
  assert.deepEqual(deletionAudit(['ledger'], NOW), deletionAudit(['ledger'], NOW));
});
