import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/groupgate.js';
const { PARTICIPATION_LEVELS, PARTICIPATION_P, GROUP_ACCESS, AI_STREAK_LIMIT, GROUP_RULES, GROUP_WHY, addressedTo, isAddressedTo, mentionedSelfOf, groupMessage, aiChainAllowed, participationGate, evaluateGroup } = mod;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); } });
const withThrow = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

test('常量：冻结且内容正确，导出固定，无 score', () => {
  for (const c of [PARTICIPATION_LEVELS, GROUP_ACCESS, GROUP_RULES, GROUP_WHY]) assert.equal(Object.isFrozen(c), true);
  assert.deepEqual({ ...PARTICIPATION_P }, { quiet: 0, balanced: 0.5, lively: 0.8 });
  assert.deepEqual({ ...AI_STREAK_LIMIT }, { sisters: 10, others: 3 });
  assert.deepEqual([...GROUP_RULES], ['whitelist', 'ai-chain', 'addressed', 'participation']);
  assert.deepEqual([...GROUP_WHY], ['addressed', 'participation', 'mention-only', 'participation-declined', 'group-not-allowed', 'ai-chain-limit', 'bad-input']);
  assert.deepEqual(Object.keys(mod).sort(), ['AI_STREAK_LIMIT', 'GROUP_ACCESS', 'GROUP_RULES', 'GROUP_WHY', 'PARTICIPATION_LEVELS', 'PARTICIPATION_P', 'addressedTo', 'aiChainAllowed', 'evaluateGroup', 'groupMessage', 'isAddressedTo', 'mentionedSelfOf', 'participationGate'].sort());
  assert.equal(/\bscore\b/i.test(readFileSync(new URL('../../src/groupgate.js', import.meta.url), 'utf8')), false);
});

test('addressedTo：只认 addressedTo（删 mentions 回退），转字符串保序去重', () => {
  assert.deepEqual(addressedTo({ mentions: ['100', '200'] }), []);
  assert.deepEqual(addressedTo({ addressedTo: ['999', '100', '999'] }), ['999', '100']);
  assert.deepEqual(addressedTo({ addressedTo: ['999'], mentions: ['100'] }), ['999']);
  assert.deepEqual(addressedTo({ addressedTo: [], mentions: ['100'] }), []);
  assert.deepEqual(addressedTo({ addressedTo: 'bad', mentions: ['100'] }), []);
  assert.deepEqual(addressedTo({ addressedTo: [999, '100', 999, 100, '', '  ', null, undefined, {}, ['100'], '200', '100'] }), ['999', '100', '200']);
  assert.deepEqual(addressedTo(deepFreeze({ addressedTo: ['100', '200', '100'] })), ['100', '200']);
  const input = { addressedTo: ['100'] };
  const out = addressedTo(input); out.push('x');
  assert.deepEqual(input, { addressedTo: ['100'] });
  const sparse = []; sparse[1] = '100'; sparse[5] = '200';
  assert.deepEqual(addressedTo({ addressedTo: sparse }), ['100', '200']);
  for (const bad of [null, undefined, 0, 1, 'x', [], () => {}, revoked(), badProxy()]) assert.deepEqual(addressedTo(bad), []);
  assert.deepEqual(addressedTo(withThrow({ addressedTo: ['100'] }, 'addressedTo')), []);
});

test('isAddressedTo/mentionedSelfOf：QQ 号归属由 addressedTo + accountId 派生', () => {
  assert.equal(isAddressedTo({ addressedTo: ['100', '999'] }, '999'), true);
  assert.equal(isAddressedTo({ addressedTo: [999] }, '999'), true);
  assert.equal(isAddressedTo({ mentions: ['999'] }, '999'), false);
  assert.equal(isAddressedTo({ addressedTo: ['100', '200'] }, ['999', '200']), true);
  assert.equal(isAddressedTo({ addressedTo: ['100'] }, []), false);
  assert.equal(isAddressedTo({ addressedTo: ['100'] }, 100), false);
  for (const ids of [null, undefined, 7, {}, true, revoked()]) assert.equal(isAddressedTo({ addressedTo: ['100'] }, ids), false);
  assert.equal(mentionedSelfOf({ addressedTo: ['999'], accountId: '999' }), true);
  assert.equal(mentionedSelfOf({ addressedTo: [999] }, '999'), true);
  assert.equal(mentionedSelfOf({ addressedTo: ['100'] }, '999'), false);
  assert.equal(mentionedSelfOf({ addressedTo: ['999'] }), false);
  assert.equal(mentionedSelfOf({ mentions: ['999'] }, '999'), false);
  assert.equal(mentionedSelfOf(revoked(), '999'), false);
});

test('groupMessage：归一消息模型带 mentionedSelf 派生，不改入参，缺 sender → null', () => {
  const input = { fromId: '100', addressedTo: ['100'], mentions: ['200'], replyIds: ['m1'], text: 'hi', segments: [{ type: 'text', text: 'hi' }] };
  const out = groupMessage(input);
  assert.deepEqual(out, { sender: '100', addressedTo: ['100'], mentionedSelf: false, replyTo: 'm1', topic: null, segment: [{ type: 'text', text: 'hi' }] });
  assert.deepEqual(Object.keys(out), ['sender', 'addressedTo', 'mentionedSelf', 'replyTo', 'topic', 'segment']);
  assert.equal(groupMessage({ ...input, accountId: '100' }).mentionedSelf, true);
  assert.deepEqual(groupMessage({ sender: '200', addressedTo: ['300', '300'], replyIds: ['', null, 'r2', 'r3'], replyTo: 'r9', topic: '吃什么', text: 'hi' }),
    { sender: '200', addressedTo: ['300'], mentionedSelf: false, replyTo: 'r2', topic: '吃什么', segment: 'hi' });
  assert.equal(groupMessage({ fromId: '100', mentions: ['100'] }).addressedTo.length, 0);
  assert.equal(groupMessage({ fromId: '100', text: '' }).segment, '');
  assert.equal(groupMessage({ fromId: '100', segments: 'no', text: 'hi' }).segment, 'hi');
  for (const bad of [null, undefined, 1, 'x', [], revoked(), badProxy(), {}, { sender: '' }, { fromId: 5, sender: null }]) assert.equal(groupMessage(bad), null);
  for (const key of ['fromId', 'sender', 'addressedTo', 'mentions', 'accountId', 'replyIds', 'replyTo', 'topic', 'segments', 'text']) assert.doesNotThrow(() => groupMessage(withThrow({ fromId: '100', text: 'x' }, key)));
  const frozen = deepFreeze({ fromId: '100', accountId: '100', addressedTo: ['100'], segments: [{ type: 'text', text: 'hi' }], topic: 't' });
  const a = groupMessage(frozen), b = groupMessage(frozen);
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.segment, b.segment);
  assert.equal(a.mentionedSelf, true);
});

test('aiChainAllowed：外人 3、姐妹 10、人类锚点重置；participationGate/evaluateGroup 规则顺序不变', () => {
  const ok = { allowed: true, why: null }, BAD = { allowed: false, why: 'bad-input' };
  assert.deepEqual(aiChainAllowed({ streak: 3, sisters: false }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 2, sisters: false }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 7, sisters: true }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 10, sisters: true }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 99, humanAnchor: true }), ok);
  for (const bad of [null, undefined, 1, 'x', [], revoked(), badProxy()]) assert.deepEqual(aiChainAllowed(bad), BAD);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0.49 }), true);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0.5 }), false);
  assert.equal(participationGate({ level: 'quiet', addressed: true, roll: 0 }), true);
  assert.equal(participationGate({ level: 'bogus', addressed: false, roll: 0 }), false);
  const no = (why) => ({ allowed: false, why });
  assert.deepEqual(evaluateGroup({ access: 'ignore', addressed: true, aiStreak: 0 }), no('group-not-allowed'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: true, aiStreak: 3 }), no('ai-chain-limit'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: true, aiStreak: 0 }), { allowed: true, why: 'addressed' });
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: true, aiStreak: 99, humanAnchor: true }), { allowed: true, why: 'addressed' });
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: false, aiStreak: 0 }), no('mention-only'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'balanced', roll: 0.3 }), { allowed: true, why: 'participation' });
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'balanced', roll: 0.6 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, aiStreak: 10, sisters: true, level: 'balanced', roll: 0.1 }), no('ai-chain-limit'));
  for (const bad of [null, undefined, 'x', 1, [], revoked(), badProxy(), {}]) assert.deepEqual(evaluateGroup(bad), BAD);
  const cases = [{ access: 'active', addressed: true, aiStreak: 0 }, { access: 'active', addressed: false, level: 'balanced', roll: 0.1 }, { access: 'ignore' }];
  for (const inp of cases) { deepFreeze(inp); const r = evaluateGroup(inp); assert.equal(Object.keys(r).length, 2); assert.equal(GROUP_WHY.includes(r.why) || r.why === null, true); }
});
