import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/deliveryflow.js';
import { CROSS_REFUSAL } from '../../src/crossaudience.js';

const { planDelivery, DELIVERY_CHANNELS, SUPPRESSED_OUTCOME, PLAN_DELIVERY_DOES_NOT_RECORD_EVENTS } = mod;

const G_OK = Object.freeze({ access: 'active', addressed: true, level: 'balanced', roll: 0.1, aiStreak: 0, sisters: false, humanAnchor: false });
const G_IGNORE = Object.freeze({ ...G_OK, access: 'ignore' });
const G_TARGET = Object.freeze({ scene: 'group', peerId: '100' });
const P_TARGET = Object.freeze({ scene: 'private', peerId: '1' });
const HER_OK = Object.freeze({
  whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10,
  groupSentToday: 4, hour: 10, sentThisRound: 0, mentionStrangers: false,
});
const REPORT_KEYS = ['outbound', 'suppressed', 'verdict'];
const WITH_REFS = { events: [{ id: 'e1' }], refs: ['e1'] };

const groupIn = (over = {}) => ({ channel: 'group', content: '你好', target: G_TARGET, group: G_OK, ...over });
const herIn = (over = {}) => ({ channel: 'her-say-group', content: '你好', target: G_TARGET, delivery: HER_OK, ...over });
const ownIn = (over = {}) => ({
  channel: 'own-turn', content: '在吗', target: P_TARGET,
  sentThisRound: 0, sinceLastOwnerMin: 16, hour: 10, ...over,
});
const textMsg = (t) => [{ type: 'text', data: { text: t } }];
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const boomProxy = () => new Proxy({}, {
  get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); },
  ownKeys() { throw new Error('boom'); }, has() { throw new Error('boom'); },
});
const withThrow = (baseObj, ...keys) => {
  const o = { ...baseObj };
  for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o !== null && typeof o === 'object') { for (const v of Object.values(o)) deepFreeze(v); Object.freeze(o); }
  return o;
};

test('常量与导出：冻结、值正确、无 score', () => {
  assert.equal(Object.isFrozen(DELIVERY_CHANNELS), true);
  assert.deepEqual([...DELIVERY_CHANNELS], ['group', 'her-say-group', 'own-turn']);
  assert.equal(SUPPRESSED_OUTCOME, 'deferred_by_policy');
  assert.equal(PLAN_DELIVERY_DOES_NOT_RECORD_EVENTS, true);
  assert.deepEqual(Object.keys(mod).sort(),
    ['DELIVERY_CHANNELS', 'PLAN_DELIVERY_DOES_NOT_RECORD_EVENTS', 'SUPPRESSED_OUTCOME', 'planDelivery'].sort());
  const src = readFileSync(new URL('../../src/deliveryflow.js', import.meta.url), 'utf8');
  assert.equal(/\bscore\b/i.test(src), false);
});

test('group 通道：群规则挡下记 speech-suppressed；放行过 prepareOutbound', () => {
  const blocked = planDelivery(groupIn({ group: G_IGNORE }));
  assert.equal(blocked.ok, true);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'group-not-allowed');
  assert.equal(blocked.adapter, null);
  assert.deepEqual(Object.keys(blocked.report).sort(), REPORT_KEYS);
  assert.deepEqual(blocked.report.verdict, { allowed: false, why: 'group-not-allowed' });
  assert.deepEqual(blocked.report.suppressed, {
    kind: 'speech-suppressed', reasonCode: 'group-not-allowed',
    outcome: 'deferred_by_policy', groupId: null, ts: null,
  });
  assert.equal(blocked.report.suppressed.outcome, SUPPRESSED_OUTCOME);
  assert.notEqual(blocked.report.suppressed.outcome, 'chosen_silence');
  assert.equal(blocked.report.outbound, null);

  const ok = planDelivery(groupIn(WITH_REFS));
  assert.equal(ok.ok, true);
  assert.equal(ok.allowed, true);
  assert.equal(ok.reason, null);
  assert.deepEqual(ok.adapter, {
    ok: true, action: 'send_group_msg', params: { group_id: '100', message: textMsg('你好') },
  });
  assert.deepEqual(ok.report.verdict, { allowed: true, why: 'addressed' });
  assert.equal(ok.report.suppressed, null);
  assert.ok(ok.report.outbound && typeof ok.report.outbound === 'object');
  assert.deepEqual(Object.keys(ok.report).sort(), REPORT_KEYS);

  const mo = planDelivery(groupIn({ group: { ...G_OK, access: 'mention-only', addressed: false } }));
  assert.equal(mo.allowed, false);
  assert.equal(mo.reason, 'mention-only');
  assert.equal(mo.adapter, null);
  assert.equal(mo.report.verdict.why, 'mention-only');
  assert.equal(mo.report.suppressed.reasonCode, 'mention-only');
  assert.equal(mo.report.suppressed.outcome, 'deferred_by_policy');

  const bad = planDelivery(groupIn({ group: { access: 'nope' } }));
  assert.equal(bad.ok, true);
  assert.equal(bad.allowed, false);
  assert.equal(bad.reason, 'bad-input');
  assert.equal(bad.report.verdict.why, 'bad-input');
  assert.equal(bad.report.suppressed.reasonCode, 'bad-input');

  assert.equal(planDelivery(groupIn({ group: G_IGNORE, groupId: 'g1' })).report.suppressed.groupId, 'g1');
  assert.equal(planDelivery(groupIn({ group: { ...G_OK, aiStreak: 3, humanAnchor: false, sisters: false } })).reason, 'ai-chain-limit');
  assert.equal(planDelivery(groupIn({ group: undefined })).reason, 'bad-input');
});

test('her-say-group 通道：七条全过放行；挡下记 deferred_by_policy，不记成她选沉默', () => {
  const ok = planDelivery(herIn(WITH_REFS));
  assert.equal(ok.ok, true);
  assert.equal(ok.allowed, true);
  assert.equal(ok.reason, null);
  assert.equal(ok.adapter.ok, true);
  assert.equal(ok.adapter.action, 'send_group_msg');
  assert.equal(ok.adapter.params.group_id, '100');
  assert.deepEqual(ok.report.verdict, { allowed: true, reason: null });
  assert.equal(ok.report.suppressed, null);
  assert.ok(ok.report.outbound && typeof ok.report.outbound === 'object');
  assert.deepEqual(Object.keys(ok.report).sort(), REPORT_KEYS);

  const no = planDelivery(herIn({ delivery: { ...HER_OK, whitelisted: false } }));
  assert.equal(no.ok, true);
  assert.equal(no.allowed, false);
  assert.equal(no.reason, 'not-whitelisted');
  assert.equal(no.adapter, null);
  assert.deepEqual(no.report.verdict, { allowed: false, reason: 'not-whitelisted' });
  assert.deepEqual(no.report.suppressed, {
    kind: 'speech-suppressed', reasonCode: 'not-whitelisted',
    outcome: 'deferred_by_policy', groupId: null, ts: null,
  });
  assert.notEqual(no.report.suppressed.outcome, 'chosen_silence');
  assert.equal(no.report.outbound, null);

  const quiet = planDelivery(herIn({ delivery: { ...HER_OK, participation: 'quiet' } }));
  assert.equal(quiet.allowed, false);
  assert.equal(quiet.reason, 'participation-quiet');
  assert.equal(quiet.report.suppressed.kind, 'speech-suppressed');

  const stranger = planDelivery(herIn({ delivery: { ...HER_OK, mentionStrangers: true } }));
  assert.equal(stranger.allowed, false);
  assert.equal(stranger.reason, 'mentions-stranger');
  assert.equal(stranger.report.suppressed.reasonCode, 'mentions-stranger');

  const cd = planDelivery(herIn({ delivery: { ...HER_OK, sinceLastGroupMin: 15 }, policy: { groupCooldownMin: 20 } }));
  assert.equal(cd.ok, true);
  assert.equal(cd.allowed, false);
  assert.equal(cd.reason, 'group-cooldown');
  assert.equal(cd.report.suppressed.reasonCode, 'group-cooldown');
  assert.equal(planDelivery(herIn({ sinceLastGroupMin: 15, policy: { groupCooldownMin: 20 } })).reason, 'group-cooldown');

  const badPolicy = planDelivery(herIn({ policy: 'x' }));
  assert.equal(badPolicy.ok, true);
  assert.equal(badPolicy.allowed, false);
  assert.equal(badPolicy.reason, 'bad-input');
  assert.equal(badPolicy.report.suppressed.reasonCode, 'bad-input');

  const noDelivery = planDelivery(herIn({ delivery: undefined }));
  assert.equal(noDelivery.allowed, false);
  assert.equal(noDelivery.reason, 'not-whitelisted');
});

test('own-turn 通道：F5 复用 leaveVerdict；放行出 send_private_msg', () => {
  const ok = planDelivery(ownIn(WITH_REFS));
  assert.equal(ok.ok, true);
  assert.equal(ok.allowed, true);
  assert.equal(ok.reason, null);
  assert.deepEqual(ok.adapter, {
    ok: true, action: 'send_private_msg', params: { user_id: '1', message: textMsg('在吗') },
  });
  assert.equal(ok.adapter.params.message[0].data.text, '在吗');
  assert.deepEqual(ok.report.verdict, { ok: true, allowed: true, reason: null });
  assert.equal(ok.report.suppressed, null);
  assert.ok(ok.report.outbound && typeof ok.report.outbound === 'object');
  assert.deepEqual(Object.keys(ok.report).sort(), REPORT_KEYS);

  const cd = planDelivery(ownIn({ sinceLastOwnerMin: 5 }));
  assert.equal(cd.ok, true);
  assert.equal(cd.allowed, false);
  assert.equal(cd.reason, 'cooldown');
  assert.equal(cd.adapter, null);
  assert.deepEqual(cd.report.verdict, { ok: true, allowed: false, reason: 'cooldown' });
  assert.equal(cd.report.suppressed, null);
  assert.equal(cd.report.outbound, null);

  const pr = planDelivery(ownIn({ sentThisRound: 1 }));
  assert.equal(pr.ok, true);
  assert.equal(pr.allowed, false);
  assert.equal(pr.reason, 'per-round');
  assert.equal(pr.report.verdict.ok, true);
  assert.equal(pr.report.suppressed, null);

  const empty = planDelivery(ownIn({ content: '' }));
  assert.deepEqual(empty, { ok: false, allowed: false, reason: 'empty-content', adapter: null, report: null });

  const pol = planDelivery(ownIn({ sinceLastOwnerMin: 20, policy: { ownerCooldownMin: 30 } }));
  assert.equal(pol.allowed, false);
  assert.equal(pol.reason, 'cooldown');
  assert.equal(planDelivery(ownIn({ sinceLastOwnerMin: 30, policy: { ownerCooldownMin: 30 } })).allowed, true);

  const badPol = planDelivery(ownIn({ policy: 'x' }));
  assert.equal(badPol.ok, true);
  assert.equal(badPol.allowed, false);
  assert.equal(badPol.reason, 'bad-input');
});

test('坏输入：input/channel/target/content 校验失败形状', () => {
  const BAD = { ok: false, allowed: false, reason: 'bad-input', adapter: null, report: null };
  const BAD_T = { ok: false, allowed: false, reason: 'bad-target', adapter: null, report: null };
  const EMPTY = { ok: false, allowed: false, reason: 'empty-content', adapter: null, report: null };
  for (const x of [null, undefined, 0, 1, 'x', [], () => {}, new Date(), Symbol('s'), revoked(), boomProxy(), withThrow({ channel: 'group' }, 'channel')]) {
    assert.deepEqual(planDelivery(x), BAD);
  }
  for (const ch of ['x', '', 'GROUP', 'own turn', null, 1, true, {}]) assert.deepEqual(planDelivery(groupIn({ channel: ch })), BAD);
  for (const t of [null, undefined, 'x', 1, true, [], () => {}, new Date(), Object.create({ a: 1 }), revoked(), boomProxy()]) {
    assert.deepEqual(planDelivery(groupIn({ target: t })), BAD_T);
  }
  for (const c of [undefined, null, 1, true, {}, [], () => {}]) assert.deepEqual(planDelivery(groupIn({ content: c })), EMPTY);
  assert.deepEqual(planDelivery(groupIn({ content: '' })), EMPTY);
  assert.deepEqual(planDelivery(withThrow(groupIn(), 'target')), BAD_T);
  assert.deepEqual(planDelivery(withThrow(groupIn(), 'content')), EMPTY);
  assert.deepEqual(planDelivery(groupIn({ target: undefined, content: '' })), BAD_T);
  assert.equal(planDelivery(herIn({ target: [] })).reason, 'bad-target');
  assert.equal(planDelivery(ownIn({ content: 5 })).reason, 'empty-content');
});

test('纯函数：getter 抛错/稀疏/撤销 Proxy 不抛；深冻结不改入参、两次一致、新对象、无 score', () => {
  const sparseEvents = new Array(3); sparseEvents[1] = { id: 'e1' };
  const sparseRefs = new Array(3); sparseRefs[1] = 'e1';
  const weird = herIn({ events: sparseEvents, refs: 'not-array', audience: boomProxy(), pool: revoked() });
  let w;
  assert.doesNotThrow(() => { w = planDelivery(weird); });
  assert.equal(w.ok, true);
  assert.equal(w.allowed, true);
  assert.equal(w.report.outbound.outputCheck.uncertain, true);
  assert.deepEqual(planDelivery(herIn({ events: sparseEvents, refs: sparseRefs })).report.outbound.outputCheck.uncertain, false);
  assert.equal(planDelivery(groupIn({ events: boomProxy(), refs: revoked(), audience: revoked(), pool: boomProxy() })).ok, true);

  const keys = ['channel', 'target', 'content', 'events', 'refs', 'audience', 'pool', 'group', 'delivery',
    'policy', 'groupId', 'sentThisRound', 'sinceLastOwnerMin', 'hour'];
  for (const key of keys) {
    for (const make of [groupIn, herIn, ownIn]) assert.doesNotThrow(() => planDelivery(withThrow(make(), key)));
  }
  for (const make of [groupIn, herIn, ownIn]) assert.doesNotThrow(() => planDelivery(revoked()));
  const gThrow = planDelivery(withThrow(groupIn(), 'group'));
  assert.equal(gThrow.ok, true);
  assert.equal(gThrow.allowed, false);
  assert.equal(gThrow.reason, 'bad-input');
  assert.deepEqual(gThrow.report.suppressed, {
    kind: 'speech-suppressed', reasonCode: 'bad-input', outcome: 'deferred_by_policy', groupId: null, ts: null,
  });
  assert.equal(planDelivery(withThrow(herIn(), 'delivery')).reason, 'not-whitelisted');
  assert.equal(planDelivery(withThrow(ownIn(), 'sinceLastOwnerMin')).ok, true);

  const inputs = [
    { channel: 'group', content: '你好', target: G_TARGET, group: G_OK, events: [{ id: 'e1' }], refs: ['e1'] },
    { channel: 'her-say-group', content: '你好', target: G_TARGET, delivery: HER_OK, groupId: 'g1' },
    { channel: 'own-turn', content: '在吗', target: P_TARGET, sentThisRound: 0, sinceLastOwnerMin: 16, hour: 10 },
  ];
  for (const input of inputs) {
    const before = JSON.stringify(input);
    deepFreeze(input);
    const a = planDelivery(input), b = planDelivery(input);
    assert.deepEqual(a, b);
    assert.notEqual(a, b);
    assert.notEqual(a.report, b.report);
    assert.equal(JSON.stringify(input), before);
    assert.deepEqual(Object.keys(a.report).sort(), REPORT_KEYS);
    assert.equal(/score/i.test(JSON.stringify(a)), false);
    assert.equal(Object.keys(a).some((k) => /score/i.test(k)), false);
  }
});

test('core-175：group 放行时有效 audience/pool 透传，跨受众命中改变出站结果', () => {
  const POOL = [{ text: '明天下午三点，在咖啡店见面', audience: 'person:A' }];
  const CONTENT = '提醒：明天下午三点在咖啡店见面';
  const leaked = planDelivery(groupIn({ ...WITH_REFS, content: CONTENT, audience: 'owner', pool: POOL }));
  assert.equal(leaked.ok, true);
  assert.equal(leaked.allowed, true);
  assert.equal(leaked.report.suppressed, null);
  assert.equal(leaked.report.outbound.outgate.action, 'pass');
  assert.deepEqual(leaked.report.outbound.crossAudience, { hit: true, action: 'block', reasonCode: 'cross-audience' });
  assert.equal(leaked.report.outbound.blockedBy, 'cross-audience');
  assert.equal(leaked.report.outbound.outputCheck, null);
  assert.equal(leaked.adapter.params.message[0].data.text, CROSS_REFUSAL);

  const control = planDelivery(groupIn({ ...WITH_REFS, content: CONTENT }));
  assert.equal(control.ok, true);
  assert.equal(control.allowed, true);
  assert.deepEqual(control.report.outbound.crossAudience, { hit: false, action: 'skipped', reasonCode: null });
  assert.equal(control.report.outbound.blockedBy, null);
  assert.equal(control.adapter.params.message[0].data.text, CONTENT);
  assert.notEqual(leaked.adapter.params.message[0].data.text, control.adapter.params.message[0].data.text);
  assert.notEqual(leaked.report.outbound.blockedBy, control.report.outbound.blockedBy);
});

test('outbound-failed：放行后 adapter 失败 → ok false、adapter null、保留 verdict 与 outbound 报告', () => {
  const r = planDelivery(groupIn({ target: { scene: 'other', peerId: '1' } }));
  assert.equal(r.ok, false);
  assert.equal(r.allowed, false);
  assert.equal(r.reason, 'outbound-failed');
  assert.equal(r.adapter, null);
  assert.deepEqual(Object.keys(r.report).sort(), REPORT_KEYS);
  assert.deepEqual(r.report.verdict, { allowed: true, why: 'addressed' });
  assert.equal(r.report.suppressed, null);
  assert.ok(r.report.outbound && typeof r.report.outbound === 'object');
  assert.equal(r.report.outbound.blockedBy, null);

  const t = planDelivery(ownIn({ target: withThrow({ scene: 'private', peerId: '1' }, 'scene') }));
  assert.equal(t.ok, false);
  assert.equal(t.reason, 'outbound-failed');
  assert.equal(t.adapter, null);

  const h = planDelivery(herIn({ target: { scene: 'other', peerId: '1' } }));
  assert.equal(h.reason, 'outbound-failed');
  assert.deepEqual(h.report.verdict, { allowed: true, reason: null });

  const soft = planDelivery(groupIn({ content: '电话 13800138000' }));
  assert.equal(soft.ok, true);
  assert.equal(soft.allowed, true);
  assert.equal(soft.report.outbound.blockedBy, 'outgate');
  assert.equal(JSON.stringify(soft).includes('13800138000'), false);

  const oc = planDelivery(groupIn({ events: [{ id: 'e1' }], refs: ['e1', 'e9'] }));
  assert.deepEqual(oc.report.outbound.outputCheck, { uncertain: false, missingRefs: ['e9'] });
  const noRefs = planDelivery(groupIn());
  assert.equal(noRefs.ok, true);
  assert.equal(noRefs.report.outbound.outputCheck.uncertain, true);
  assert.equal(noRefs.adapter.params.message[0].data.text, '（我不确定）你好');
});
