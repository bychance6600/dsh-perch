import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/contactgate.js';
const { STOP_REASONS, HARD_STOPS, REPAIR_STATUSES, CONTACT_MODES, contactStatus, canContact, deliveryIssue, blockCategory, repairState } = mod;
const A = 'person:A';
const B = 'person:B';
const mk = (kind, extra = {}) => ({ kind, audience: A, ts: 1, ...extra });
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const revokedArray = () => { const p = Proxy.revocable([], {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, {
  get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); },
  ownKeys() { throw new Error('boom'); }, has() { throw new Error('boom'); },
});
const throwingProps = (...keys) => {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const withThrow = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const BAD = { stopped: true, reason: 'bad-input' };
test('常量：四组枚举冻结且内容正确，导出固定，无 score', () => {
  for (const a of [STOP_REASONS, HARD_STOPS, REPAIR_STATUSES, CONTACT_MODES]) assert.equal(Object.isFrozen(a), true);
  assert.deepEqual([...STOP_REASONS], ['stop-request', 'block', 'group-leave', 'muted', 'kicked']);
  assert.deepEqual([...HARD_STOPS], ['block', 'kicked']);
  assert.deepEqual([...REPAIR_STATUSES], ['proposed', 'accepted', 'declined', 'unanswered']);
  assert.deepEqual([...CONTACT_MODES], ['passive', 'proactive', 'scheduled']);
  assert.deepEqual(Object.keys(mod).sort(), ['CONTACT_MODES', 'HARD_STOPS', 'REPAIR_STATUSES', 'STOP_REASONS', 'blockCategory', 'canContact', 'contactRecordsOf', 'contactStatus', 'deliveryIssue', 'noticeContactRecord', 'repairState'].sort());
  const src = readFileSync(new URL('../../src/contactgate.js', import.meta.url), 'utf8');
  assert.equal(/\bscore\b/i.test(src), false);
  for (const out of [contactStatus([], A), deliveryIssue({ kind: 'duplicate' }), { r: repairState({}, undefined) }]) assert.equal(Object.keys(out).some((k) => /score/i.test(k)), false);
});
test('停止状态机：stop 优先于参与度和调度，被动回应仍可', () => {
  const stopped = [mk('stop', { reason: 'stop-request' })];
  assert.deepEqual(contactStatus(stopped, A), { stopped: true, reason: 'stop-request' });
  assert.equal(canContact(stopped, A, { mode: 'passive' }), true);
  assert.equal(canContact(stopped, A, { mode: 'proactive' }), false);
  assert.equal(canContact(stopped, A, { mode: 'scheduled' }), false);
  assert.equal(canContact(stopped, A), true);
  assert.equal(canContact(stopped, A, {}), true);
  assert.equal(canContact(stopped, A, { mode: undefined }), true);
  assert.equal(canContact([], A, { mode: 'proactive' }), true);
  assert.equal(canContact([], A, { mode: 'scheduled' }), true);
  for (const reason of ['stop-request', 'group-leave', 'muted']) assert.deepEqual(contactStatus([mk('stop', { reason })], A), { stopped: true, reason });
  for (const reason of ['block', 'kicked']) {
    assert.deepEqual(contactStatus([mk('stop', { reason })], A), { stopped: true, reason });
    assert.equal(canContact([mk('stop', { reason })], A, { mode: 'proactive' }), false);
  }
  // 不同 audience 不串；无记录未停
  assert.deepEqual(contactStatus([mk('stop', { reason: 'block' })], B), { stopped: false, reason: null });
  assert.deepEqual(contactStatus([mk('stop', { audience: B, reason: 'block' })], A), { stopped: false, reason: null });
  assert.deepEqual(contactStatus([], A), { stopped: false, reason: null });
  // 返回新对象
  assert.notEqual(contactStatus([], A), contactStatus([], A));
});
test('resume：仅 byOther===true 且非硬停可解，硬停解不开', () => {
  for (const reason of ['stop-request', 'group-leave', 'muted']) {
    const recs = [mk('stop', { ts: 2, reason }), mk('resume', { ts: 3, byOther: true })];
    assert.deepEqual(contactStatus(recs, A), { stopped: false, reason: null });
    assert.equal(canContact(recs, A, { mode: 'proactive' }), true);
  }
  for (const reason of ['block', 'kicked']) {
    const recs = [mk('stop', { ts: 2, reason }), mk('resume', { ts: 3, byOther: true })];
    assert.deepEqual(contactStatus(recs, A), { stopped: true, reason });
    assert.equal(canContact(recs, A, { mode: 'proactive' }), false);
    assert.equal(canContact(recs, A, { mode: 'scheduled' }), false);
    assert.equal(canContact(recs, A, { mode: 'passive' }), true);
  }
  // 硬停不被后到的软 stop 覆盖 reason；软 stop 之间后续 stop 仍可更新 reason
  const hardThenSoft = [mk('stop', { ts: 1, reason: 'block' }), mk('stop', { ts: 2, reason: 'stop-request' }), mk('resume', { ts: 3, byOther: true })];
  assert.deepEqual(contactStatus(hardThenSoft, A), { stopped: true, reason: 'block' });
  assert.equal(canContact(hardThenSoft, A, { mode: 'proactive' }), false);
  assert.deepEqual(contactStatus([mk('stop', { ts: 1, reason: 'muted' }), mk('stop', { ts: 2, reason: 'group-leave' })], A), { stopped: true, reason: 'group-leave' });
  for (const extra of [{}, { byOther: false }, { byOther: 1 }, { byOther: 'true' }, { byOther: null }]) {
    const recs = [mk('stop', { reason: 'muted' }), mk('resume', { ts: 2, ...extra })];
    assert.deepEqual(contactStatus(recs, A), { stopped: true, reason: 'muted' });
  }
  // 按 ts 升序，不按数组序
  assert.deepEqual(contactStatus([mk('resume', { ts: 5, byOther: true }), mk('stop', { ts: 3, reason: 'muted' })], A), { stopped: false, reason: null });
  assert.deepEqual(contactStatus([mk('resume', { ts: 2, byOther: true }), mk('stop', { ts: 5, reason: 'muted' })], A), { stopped: true, reason: 'muted' });
  // 同 ts 保原数组序
  assert.deepEqual(contactStatus([mk('stop', { ts: 5, reason: 'muted' }), mk('resume', { ts: 5, byOther: true })], A), { stopped: false, reason: null });
  assert.deepEqual(contactStatus([mk('resume', { ts: 5, byOther: true }), mk('stop', { ts: 5, reason: 'muted' })], A), { stopped: true, reason: 'muted' });
  // 没有 stop 的 resume 不改未停状态
  assert.deepEqual(contactStatus([mk('resume', { byOther: true, reason: 'block' })], A), { stopped: false, reason: null });
  // 可解析的字符串 / Date 时间
  assert.deepEqual(contactStatus([mk('stop', { ts: '2026-01-01T00:00:02Z', reason: 'muted' }), mk('resume', { ts: new Date('2026-01-01T00:00:03Z'), byOther: true })], A), { stopped: false, reason: null });
});
test('坏项跳过：未知 kind / 坏 ts / 非对象 / 稀疏 / 未知 reason 归一', () => {
  const junk = [null, undefined, 7, 'x', [], { kind: 'cancel', audience: A, ts: 1, reason: 'block' },
    { kind: 'stop', audience: A, ts: 'not-a-date', reason: 'block' }, { kind: 'stop', audience: A, ts: NaN, reason: 'block' },
    { kind: 'stop', audience: A, ts: Infinity, reason: 'block' }, { kind: 'stop', audience: A, ts: {}, reason: 'block' },
    { kind: 'stop', audience: A, reason: 'block' }, { kind: 'stop', audience: A, ts: true, reason: 'block' }];
  assert.deepEqual(contactStatus(junk, A), { stopped: false, reason: null });
  // 稀疏数组
  const sparse = [];
  sparse[1] = mk('stop', { reason: 'muted' });
  sparse.length = 3;
  assert.deepEqual(contactStatus(sparse, A), { stopped: true, reason: 'muted' });
  // 未知/缺失 reason → stop-request
  for (const reason of [undefined, null, '', 'nope', 42, ['block']]) {
    assert.deepEqual(contactStatus([mk('stop', { reason })], A), { stopped: true, reason: 'stop-request' });
  }
  // 坏 ts 的 stop 不生效，前面有效 stop 仍是结果
  assert.deepEqual(contactStatus([mk('stop', { reason: 'muted' }), mk('stop', { ts: 'nope', reason: 'block' })], A), { stopped: true, reason: 'muted' });
});
test('contactStatus 坏输入 / 读抛错 → 失败关闭 bad-input，不抛', () => {
  const good = [mk('stop', { reason: 'block' })];
  for (const [r, a] of [[null, A], [undefined, A], ['x', A], [{}, A], [good, ''], [good, '   '], [good, null], [good, 7], [good, {}], [revoked(), A], [badProxy(), A]]) {
    assert.deepEqual(contactStatus(r, a), BAD);
  }
  assert.deepEqual(contactStatus(revokedArray(), A), BAD);
  const lenThrow = new Proxy([], { get(t, k) { if (k === 'length') throw new Error('boom'); return t[k]; } });
  assert.deepEqual(contactStatus(lenThrow, A), BAD);
  assert.deepEqual(contactStatus([throwingProps('kind')], A), BAD);
  assert.deepEqual(contactStatus([withThrow(mk('stop'), 'audience')], A), BAD);
  assert.deepEqual(contactStatus([withThrow(mk('stop'), 'ts')], A), BAD);
  assert.deepEqual(contactStatus([{ kind: 'stop', audience: A, ts: 1, get reason() { throw new Error('boom'); } }], A), BAD);
  assert.deepEqual(contactStatus([{ kind: 'resume', audience: A, ts: 1, get byOther() { throw new Error('boom'); } }], A), BAD);
  assert.deepEqual(contactStatus([revoked()], A), BAD);
  // 深冻结入参不抛、不改
  const frozen = deepFreeze([{ kind: 'stop', audience: A, ts: 1, reason: 'block' }]);
  assert.deepEqual(contactStatus(frozen, A), { stopped: true, reason: 'block' });
  assert.deepEqual(frozen, [{ kind: 'stop', audience: A, ts: 1, reason: 'block' }]);
});
test('canContact：坏 mode / 坏 options / 坏 records 一律稳妥返回', () => {
  const stopped = [mk('stop', { reason: 'muted' })];
  for (const m of ['auto', '', 'PASSIVE', null, 1, true, {}]) assert.equal(canContact(stopped, A, { mode: m }), false);
  assert.equal(canContact([], A, { mode: 'proactive' }), true);
  assert.equal(canContact([], A, { mode: 'scheduled' }), true);
  for (const recs of [null, undefined, 'x', {}, revoked(), badProxy(), [revoked()]]) {
    assert.equal(canContact(recs, A, { mode: 'passive' }), true);
    assert.equal(canContact(recs, A, { mode: 'proactive' }), false);
    assert.equal(canContact(recs, A, { mode: 'scheduled' }), false);
  }
  for (const opt of [null, 1, 'passive', true, [], revoked(), badProxy(), throwingProps('mode')]) {
    assert.equal(canContact([], A, opt), false);
  }
  assert.equal(canContact([], '', { mode: 'proactive' }), false);
  assert.equal(canContact(stopped, A, deepFreeze({ mode: 'proactive' })), false);
  assert.equal(canContact([], A, Object.assign(Object.create(null), { mode: 'scheduled' })), true);
  // 非法 audience + 脏 records：proactive/scheduled 必须不可联系
  assert.equal(canContact(badProxy(), '', { mode: 'proactive' }), false);
  assert.equal(canContact(null, 42, { mode: 'scheduled' }), false);
});
test('deliveryIssue：合法记录新对象、action 缺省 null、坏输入失败不抛', () => {
  const input = { kind: 'misdelivery', channel: 'qq', audience: 'person:B', action: 'apologize', ts: 100 };
  assert.deepEqual(deliveryIssue(input), { ok: true, record: { kind: 'misdelivery', channel: 'qq', audience: 'person:B', action: 'apologize', ts: 100 } });
  assert.notEqual(deliveryIssue(input).record, input);
  assert.deepEqual(input, { kind: 'misdelivery', channel: 'qq', audience: 'person:B', action: 'apologize', ts: 100 });
  for (const kind of ['misdelivery', 'duplicate', 'wrong-mention', 'disturbance']) {
    for (const action of ['correct', 'apologize', 'stop']) {
      const r = deliveryIssue({ kind, channel: 'qq', audience: B, action, ts: 7 });
      assert.equal(r.ok, true);
      assert.deepEqual(r.record, { kind, channel: 'qq', audience: B, action, ts: 7 });
    }
  }
  for (const extra of [{}, { action: undefined }]) {
    const r = deliveryIssue({ kind: 'duplicate', channel: 'qq', audience: B, ts: 100, ...extra });
    assert.equal(r.ok, true);
    assert.deepEqual(r.record, { kind: 'duplicate', channel: 'qq', audience: B, action: null, ts: 100 });
  }
  // channel/audience 缺省 → null；ts 原样
  const tsObj = { n: 1 };
  assert.deepEqual(deliveryIssue({ kind: 'disturbance', ts: tsObj }), { ok: true, record: { kind: 'disturbance', channel: null, audience: null, action: null, ts: tsObj } });
  assert.equal(deliveryIssue({ kind: 'disturbance' }).record.ts, undefined);
  assert.equal(deliveryIssue({ kind: 'disturbance', ts: tsObj }).record.ts, tsObj);
  // 失败输入
  const fail = { ok: false, record: null };
  const valid = { kind: 'misdelivery', channel: 'qq', audience: B, action: 'correct', ts: 1 };
  for (const bad of [null, undefined, 'x', 1, [], () => {}, new Date(), revoked(), badProxy(),
    { ...valid, kind: 'other' }, { ...valid, kind: undefined }, { ...valid, action: 'forgive' }, { ...valid, action: true }, { ...valid, action: null },
    { ...valid, channel: '' }, { ...valid, channel: '  ' }, { ...valid, channel: 1 }, { ...valid, channel: null }, { ...valid, audience: null }, { ...valid, audience: '' }, { ...valid, audience: 7 }]) {
    assert.deepEqual(deliveryIssue(bad), fail);
  }
  for (const key of ['kind', 'action', 'channel', 'audience', 'ts']) {
    assert.deepEqual(deliveryIssue(throwingProps(key)), fail);
  }
  const frozen = deepFreeze({ kind: 'wrong-mention', channel: 'qq', audience: B, action: 'stop', ts: 5 });
  assert.deepEqual(deliveryIssue(frozen), { ok: true, record: { kind: 'wrong-mention', channel: 'qq', audience: B, action: 'stop', ts: 5 } });
  const r = deliveryIssue(frozen);
  assert.equal(r.record.ts, 5);
  assert.equal(r.record.channel, 'qq');
  assert.deepEqual(frozen, { kind: 'wrong-mention', channel: 'qq', audience: B, action: 'stop', ts: 5 });
});
test('blockCategory：四类分开记，不合并成冷却', () => {
  const map = {
    quota: 'platform-quota', 'rate-limit': 'platform-quota', platform: 'platform-quota',
    refused: 'other-refused', 'other-declined': 'other-refused', rejected: 'other-refused',
    'she-unwilling': 'she-declined', 'her-declined': 'she-declined', 'she-declined': 'she-declined',
    cooldown: 'cooldown',
  };
  for (const [reason, cat] of Object.entries(map)) {
    assert.equal(blockCategory(reason), cat);
    assert.equal(blockCategory({ reason }), cat);
    assert.equal(blockCategory(deepFreeze({ reason })), cat);
  }
  for (const reason of ['whatever', '', 'QUOTA', ' quota', 'platform-quota', 'SHE-DECLINED', 'cooldown ', 1, null, undefined]) {
    assert.equal(blockCategory(reason), null);
    assert.equal(blockCategory({ reason }), null);
  }
  for (const bad of [null, undefined, 1, true, [], () => {}, new Date(), revoked(), badProxy(), {}, { reason: 7 }, { reason: {} }]) {
    assert.equal(blockCategory(bad), null);
  }
  assert.equal(blockCategory(throwingProps('reason')), null);
});
test('repairState：proposal/response/两态判定，永不输出 repaired/reconciled', () => {
  assert.equal(repairState({ by: 'her', ts: 1 }, undefined), 'proposed');
  assert.equal(repairState({ by: 'her', ts: 1 }, null), 'proposed');
  assert.equal(repairState({}, undefined), 'proposed');
  assert.equal(repairState({ by: 'her', ts: 1 }, { byOther: true, accepted: true }), 'accepted');
  assert.equal(repairState({ by: 'her', ts: 1 }, { byOther: true, accepted: false }), 'declined');
  for (const resp of [{}, { byOther: false, accepted: true }, { byOther: false, accepted: false }, { byOther: true },
    { byOther: true, accepted: undefined }, { byOther: true, accepted: null }, { byOther: true, accepted: 'yes' },
    { byOther: 1, accepted: true }, { byOther: 'true', accepted: true }, { accepted: true },
    'accepted', 1, true, [], () => {}, new Date(), revoked(), badProxy()]) {
    assert.equal(repairState({ by: 'her', ts: 1 }, resp), 'unanswered');
  }
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked(), badProxy()]) {
    assert.equal(repairState(bad, undefined), null);
    assert.equal(repairState(bad, { byOther: true, accepted: true }), null);
  }
  assert.equal(repairState(throwingProps('by'), undefined), null);
  assert.equal(repairState({ by: 'her', ts: 1 }, throwingProps('byOther')), 'unanswered');
  assert.equal(repairState({ by: 'her', ts: 1 }, throwingProps('accepted')), 'unanswered');
  const proposal = deepFreeze({ by: 'her', refs: ['event:1'], ts: 1 });
  const response = deepFreeze({ byOther: true, accepted: true, refs: ['event:2'] });
  assert.equal(repairState(proposal, response), 'accepted');
  assert.equal(repairState(proposal, response), 'accepted');
  assert.deepEqual(proposal, { by: 'her', refs: ['event:1'], ts: 1 });
  assert.deepEqual(response, { byOther: true, accepted: true, refs: ['event:2'] });
  // 输出永远只在 REPAIR_STATUSES 内
  for (const p of [{}, { by: 'her' }, proposal]) {
    for (const r of [undefined, null, {}, { byOther: true, accepted: true }, { byOther: true, accepted: false }, { byOther: true, accepted: 'ok' }, { byOther: true, accepted: 'repaired' }, revoked(), badProxy()]) {
      const out = repairState(p, r);
      assert.equal(REPAIR_STATUSES.includes(out), true);
      assert.notEqual(out, 'repaired');
      assert.notEqual(out, 'reconciled');
      assert.equal(repairState(p, r), out);
    }
  }
});
test('纯函数：输入不被改、深冻结不抛、两次调用一致、结果每次新对象', () => {
  const recs = [{ kind: 'stop', audience: A, ts: 1, reason: 'muted' }, { kind: 'resume', audience: A, ts: 2, byOther: true }];
  deepFreeze(recs);
  const before = JSON.stringify(recs);
  assert.deepEqual(contactStatus(recs, A), contactStatus(recs, A));
  assert.deepEqual(canContact(recs, A, deepFreeze({ mode: 'proactive' })), canContact(recs, A, deepFreeze({ mode: 'proactive' })));
  assert.deepEqual(contactStatus(recs, A), { stopped: false, reason: null });
  assert.equal(JSON.stringify(recs), before);
  assert.notEqual(contactStatus(recs, A), contactStatus(recs, A));
  const issueInput = deepFreeze({ kind: 'duplicate', channel: 'qq', audience: B, action: 'correct', ts: 1 });
  assert.deepEqual(deliveryIssue(issueInput), deliveryIssue(issueInput));
  assert.notEqual(deliveryIssue(issueInput), deliveryIssue(issueInput));
  assert.notEqual(deliveryIssue(issueInput).record, deliveryIssue(issueInput).record);
  assert.deepEqual(issueInput, { kind: 'duplicate', channel: 'qq', audience: B, action: 'correct', ts: 1 });
});
