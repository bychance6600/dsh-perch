import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as mod from '../../src/groupgate.js';
const { PARTICIPATION_LEVELS, PARTICIPATION_P, GROUP_ACCESS, AI_STREAK_LIMIT, GROUP_RULES, GROUP_WHY, addressedTo, isAddressedTo, groupMessage, aiChainAllowed, participationGate, evaluateGroup } = mod;
const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, has() { throw new Error('boom'); } });
const throwingProps = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const withThrow = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

test('常量：冻结且内容正确，导出固定，无 score', () => {
  for (const c of [PARTICIPATION_LEVELS, GROUP_ACCESS, GROUP_RULES, GROUP_WHY]) assert.equal(Object.isFrozen(c), true);
  assert.equal(Object.isFrozen(PARTICIPATION_P), true);
  assert.equal(Object.isFrozen(AI_STREAK_LIMIT), true);
  assert.deepEqual([...PARTICIPATION_LEVELS], ['quiet', 'balanced', 'lively']);
  assert.deepEqual({ ...PARTICIPATION_P }, { quiet: 0, balanced: 0.5, lively: 0.8 });
  assert.deepEqual([...GROUP_ACCESS], ['ignore', 'mention-only', 'active']);
  assert.deepEqual({ ...AI_STREAK_LIMIT }, { sisters: 10, others: 3 });
  assert.deepEqual([...GROUP_RULES], ['whitelist', 'ai-chain', 'addressed', 'participation']);
  assert.deepEqual([...GROUP_WHY], ['addressed', 'participation', 'mention-only', 'participation-declined', 'group-not-allowed', 'ai-chain-limit', 'bad-input']);
  assert.deepEqual(Object.keys(mod).sort(), ['AI_STREAK_LIMIT', 'GROUP_ACCESS', 'GROUP_RULES', 'GROUP_WHY', 'PARTICIPATION_LEVELS', 'PARTICIPATION_P', 'addressedTo', 'aiChainAllowed', 'evaluateGroup', 'groupMessage', 'isAddressedTo', 'participationGate'].sort());
  const src = readFileSync(new URL('../../src/groupgate.js', import.meta.url), 'utf8');
  assert.equal(/\bscore\b/i.test(src), false);
  for (const out of [aiChainAllowed({}), evaluateGroup({ access: 'ignore' }), groupMessage({ fromId: '1' })]) assert.equal(Object.keys(out).some((k) => /score/i.test(k)), false);
});

test('addressedTo：结构化点名保序去重，坏输入 → []，永不抛', () => {
  assert.deepEqual(addressedTo({ mentions: ['100', '200', '100'] }), ['100', '200']);
  assert.deepEqual(addressedTo({ addressedTo: ['999', '100', '999'] }), ['999', '100']);
  assert.deepEqual(addressedTo({ addressedTo: ['999'], mentions: ['100'] }), ['999']);
  assert.deepEqual(addressedTo({ addressedTo: [], mentions: ['100'] }), []);
  assert.deepEqual(addressedTo({ addressedTo: 'bad', mentions: ['100'] }), ['100']);
  assert.deepEqual(addressedTo({ mentions: ['100', 200, '', '  ', null, undefined, {}, ['100'], '200', '100'] }), ['100', '200']);
  assert.deepEqual(addressedTo(deepFreeze({ mentions: ['100', '200', '100'] })), ['100', '200']);
  const input = { mentions: ['100'] };
  const out = addressedTo(input);
  out.push('x');
  assert.deepEqual(input, { mentions: ['100'] });
  assert.notEqual(addressedTo(input), addressedTo(input));
  const sparse = []; sparse[1] = '100'; sparse[3] = '100'; sparse[5] = '200';
  assert.deepEqual(addressedTo({ mentions: sparse }), ['100', '200']);
  for (const bad of [null, undefined, 0, 1, 'x', [], () => {}, new Date(), revoked(), badProxy(), throwingProps('addressedTo', 'mentions')]) assert.deepEqual(addressedTo(bad), []);
  assert.deepEqual(addressedTo(withThrow({ mentions: ['100'] }, 'mentions')), []);
  const arrThrow = ['100'];
  Object.defineProperty(arrThrow, 0, { get() { throw new Error('boom'); } });
  assert.deepEqual(addressedTo({ mentions: arrThrow }), []);
});

test('isAddressedTo：QQ 号归属，字符串或数组任一命中', () => {
  assert.equal(isAddressedTo({ mentions: ['100', '999'] }, '999'), true);
  assert.equal(isAddressedTo({ mentions: ['100'] }, '999'), false);
  assert.equal(isAddressedTo({ addressedTo: ['100'] }, '100'), true);
  assert.equal(isAddressedTo({ mentions: ['100', '200'] }, ['999', '200']), true);
  assert.equal(isAddressedTo({ mentions: ['100'] }, ['999', '200']), false);
  assert.equal(isAddressedTo({ mentions: ['100'] }, []), false);
  assert.equal(isAddressedTo({ mentions: ['100'] }, ['', null, '100']), true);
  assert.equal(isAddressedTo({ mentions: ['100'] }, ''), false);
  assert.equal(isAddressedTo({ mentions: [100] }, '100'), false);
  assert.equal(isAddressedTo({ mentions: [100] }, 100), false);
  for (const ids of [null, undefined, 7, {}, true, [null, ''], revoked(), badProxy()]) assert.equal(isAddressedTo({ mentions: ['100'] }, ids), false);
  for (const msg of [null, undefined, 'x', [], revoked(), badProxy(), throwingProps('mentions'), withThrow({ mentions: ['100'] }, 'addressedTo')]) assert.equal(isAddressedTo(msg, '100'), false);
  const frozen = deepFreeze({ mentions: ['100'] });
  assert.equal(isAddressedTo(frozen, deepFreeze(['100'])), true);
});

test('groupMessage：归一消息模型，不改入参，缺 sender → null', () => {
  const input = { fromId: '100', mentions: ['100'], replyIds: ['m1'], text: 'hi', segments: [{ type: 'text', text: 'hi' }] };
  const out = groupMessage(input);
  assert.deepEqual(out, { sender: '100', addressedTo: ['100'], replyTo: 'm1', topic: null, segment: [{ type: 'text', text: 'hi' }] });
  assert.deepEqual(Object.keys(out), ['sender', 'addressedTo', 'replyTo', 'topic', 'segment']);
  assert.notEqual(out.segment, input.segments);
  out.segment.push('x');
  assert.equal(input.segments.length, 1);
  assert.deepEqual(groupMessage({ sender: '200', addressedTo: ['300', '300'], replyIds: ['', null, 'r2', 'r3'], replyTo: 'r9', topic: '吃什么', text: 'hi' }), { sender: '200', addressedTo: ['300'], replyTo: 'r2', topic: '吃什么', segment: 'hi' });
  assert.equal(groupMessage({ fromId: '100', sender: '200' }).sender, '100');
  assert.equal(groupMessage({ fromId: '', sender: '200', text: '' }).sender, '200');
  assert.equal(groupMessage({ fromId: '100', text: '' }).segment, '');
  assert.equal(groupMessage({ fromId: '100', replyIds: [], replyTo: 'r9' }).replyTo, 'r9');
  assert.equal(groupMessage({ fromId: '100', replyIds: 'nope', replyTo: 'r9' }).replyTo, 'r9');
  assert.equal(groupMessage({ fromId: '100', replyIds: ['', 5] }).replyTo, null);
  assert.equal(groupMessage({ fromId: '100', replyTo: '' }).replyTo, null);
  assert.equal(groupMessage({ fromId: '100', topic: '   ' }).topic, null);
  assert.equal(groupMessage({ fromId: '100', topic: 7 }).topic, null);
  assert.equal(groupMessage({ fromId: '100', segments: 'no', text: 'hi' }).segment, 'hi');
  assert.deepEqual(groupMessage({ fromId: '100', segments: [], text: 'hi' }).segment, []);
  assert.equal(groupMessage({ fromId: '100' }).segment, null);
  assert.deepEqual(groupMessage({ fromId: '100', segments: [{ type: 'text', text: 'hi' }] }).segment, [{ type: 'text', text: 'hi' }]);
  assert.deepEqual(groupMessage({ fromId: '100', segments: [1, true] }).segment, [1, true]);
  for (const bad of [null, undefined, 1, 'x', [], () => {}, new Date(), revoked(), badProxy(), {}, { sender: '' }, { sender: 100 }, { fromId: 5, sender: null }, throwingProps('fromId')]) assert.equal(groupMessage(bad), null);
  for (const key of ['fromId', 'sender', 'addressedTo', 'mentions', 'replyIds', 'replyTo', 'topic', 'segments', 'text']) assert.doesNotThrow(() => groupMessage(withThrow({ fromId: '100', text: 'x' }, key)));
  const frozen = deepFreeze({ fromId: '100', mentions: ['100'], segments: [{ type: 'text', text: 'hi' }], topic: 't' });
  const a = groupMessage(frozen), b = groupMessage(frozen);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.notEqual(a.segment, b.segment);
  assert.deepEqual(frozen, { fromId: '100', mentions: ['100'], segments: [{ type: 'text', text: 'hi' }], topic: 't' });
});

test('aiChainAllowed：外人上限 3、姐妹上限 10、人类锚点重置、坏值按 0', () => {
  const ok = { allowed: true, why: null }, BAD = { allowed: false, why: 'bad-input' };
  assert.deepEqual(aiChainAllowed({ streak: 3, sisters: false }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 2, sisters: false }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 3 }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 5, sisters: true }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 9, sisters: true }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 10, sisters: true }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 99, humanAnchor: true }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 10, sisters: true, humanAnchor: true }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 10, sisters: 'true' }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 2, sisters: 1 }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 2, sisters: true }), ok);
  for (const streak of [NaN, Infinity, -Infinity, -1, -0.1, '5', null, undefined, {}, true]) assert.deepEqual(aiChainAllowed({ streak, sisters: false }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 2.9 }), ok);
  assert.deepEqual(aiChainAllowed({ streak: 3.1 }), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ streak: 3, humanAnchor: 1 }), { allowed: false, why: 'ai-chain-limit' });
  for (const bad of [null, undefined, 1, 'x', [], () => {}, new Date(), revoked(), badProxy(), throwingProps('streak'), throwingProps('sisters'), throwingProps('humanAnchor')]) assert.deepEqual(aiChainAllowed(bad), BAD);
  const frozen = deepFreeze({ streak: 3, sisters: false, humanAnchor: false });
  assert.deepEqual(aiChainAllowed(frozen), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(frozen, { streak: 3, sisters: false, humanAnchor: false });
  assert.notEqual(aiChainAllowed(frozen), aiChainAllowed(frozen));
  const nullProto = Object.assign(Object.create(null), { streak: 10, sisters: true });
  assert.deepEqual(aiChainAllowed(nullProto), { allowed: false, why: 'ai-chain-limit' });
  assert.deepEqual(aiChainAllowed({ get streak() { throw new Error('boom'); } }), BAD);
});

test('participationGate：quiet 恒 false、balanced 0.5、lively 0.8、点名直接 true', () => {
  assert.equal(participationGate({ level: 'quiet', addressed: false, roll: 0 }), false);
  for (const roll of [0, 0.1, 0.5, 0.99]) assert.equal(participationGate({ level: 'quiet', addressed: false, roll }), false);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0 }), true);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0.49 }), true);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0.5 }), false);
  assert.equal(participationGate({ level: 'balanced', addressed: false, roll: 0.99 }), false);
  assert.equal(participationGate({ level: 'lively', addressed: false, roll: 0 }), true);
  assert.equal(participationGate({ level: 'lively', addressed: false, roll: 0.79 }), true);
  assert.equal(participationGate({ level: 'lively', addressed: false, roll: 0.8 }), false);
  assert.equal(participationGate({ level: 'lively', addressed: false, roll: 0.99 }), false);
  for (const level of ['quiet', 'balanced', 'lively']) assert.equal(participationGate({ level, addressed: true, roll: 0 }), true);
  assert.equal(participationGate({ level: 'bogus', addressed: true, roll: NaN }), true);
  for (const level of ['BALANCED', 'loud', '', null, undefined, 1, true, {}]) assert.equal(participationGate({ level, addressed: false, roll: 0 }), false);
  for (const roll of [NaN, Infinity, -Infinity, -0.01, 1, 1.5, '0.2', null, undefined, true, {}]) assert.equal(participationGate({ level: 'lively', addressed: false, roll }), false);
  for (const bad of [null, undefined, 'x', 1, [], () => {}, new Date(), revoked(), badProxy(), throwingProps('level'), throwingProps('roll'), throwingProps('addressed')]) assert.equal(participationGate(bad), false);
  assert.equal(participationGate(withThrow({ level: 'balanced', roll: 0.1 }, 'addressed')), false);
  const frozen = deepFreeze({ level: 'balanced', addressed: false, roll: 0.3 });
  assert.equal(participationGate(frozen), true);
  assert.deepEqual(frozen, { level: 'balanced', addressed: false, roll: 0.3 });
  assert.equal(participationGate({ level: 'balanced', addressed: 'yes', roll: 0.1 }), true);
  assert.equal(participationGate({ level: 'quiet', addressed: 1, roll: 0.1 }), false);
});

test('evaluateGroup：有序规则表 whitelist → ai-chain → addressed → participation', () => {
  const ok = (why) => ({ allowed: true, why }), no = (why) => ({ allowed: false, why }), BAD = no('bad-input');
  assert.deepEqual(evaluateGroup({ access: 'ignore', addressed: true, aiStreak: 0, level: 'lively', roll: 0 }), no('group-not-allowed'));
  assert.deepEqual(evaluateGroup({ access: 'ignore', aiStreak: 99, sisters: false, humanAnchor: false }), no('group-not-allowed'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: true, aiStreak: 3, sisters: false }), no('ai-chain-limit'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: true, aiStreak: 3 }), no('ai-chain-limit'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: true, aiStreak: 0 }), ok('addressed'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: true, aiStreak: 99, humanAnchor: true }), ok('addressed'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only', addressed: false, aiStreak: 0, level: 'lively', roll: 0 }), no('mention-only'));
  assert.deepEqual(evaluateGroup({ access: 'mention-only' }), no('mention-only'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'balanced', roll: 0.3 }), ok('participation'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'balanced', roll: 0.6 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'quiet', roll: 0 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'lively', roll: 0.79 }), ok('participation'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'lively', roll: 0.8 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'nope', roll: 0 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, level: 'balanced', roll: 2 }), no('participation-declined'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, aiStreak: 5, sisters: true, level: 'balanced', roll: 0.1 }), ok('participation'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, aiStreak: 10, sisters: true, level: 'balanced', roll: 0.1 }), no('ai-chain-limit'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false, aiStreak: 3 }), no('ai-chain-limit'));
  assert.deepEqual(evaluateGroup({ access: 'active', addressed: false }), no('participation-declined'));
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked(), badProxy(), throwingProps('access'), {}]) assert.deepEqual(evaluateGroup(bad), BAD);
  for (const access of ['IGNORE', 'ACTIVE', '', 'mentiononly', null, 1, true, {}]) assert.deepEqual(evaluateGroup({ access }), BAD);
  assert.deepEqual(evaluateGroup({ get access() { throw new Error('boom'); } }), BAD);
  for (const key of ['aiStreak', 'sisters', 'humanAnchor', 'addressed']) assert.deepEqual(evaluateGroup(withThrow({ access: 'active', addressed: true, aiStreak: 0 }, key)), BAD);
  for (const key of ['level', 'roll']) assert.deepEqual(evaluateGroup(withThrow({ access: 'active', addressed: false, aiStreak: 0, level: 'balanced', roll: 0.1 }, key)), BAD);
  // 数据驱动：执行顺序与 GROUP_RULES 逐项一致，命中即返回
  assert.deepEqual([...GROUP_RULES], ['whitelist', 'ai-chain', 'addressed', 'participation']);
  for (const [input, why] of [
    [{ access: 'ignore', addressed: true, aiStreak: 3 }, 'group-not-allowed'],
    [{ access: 'active', addressed: true, aiStreak: 3 }, 'ai-chain-limit'],
    [{ access: 'active', addressed: true, aiStreak: 0 }, 'addressed'],
    [{ access: 'mention-only', addressed: false, aiStreak: 0, level: 'lively', roll: 0 }, 'mention-only'],
    [{ access: 'active', addressed: false, aiStreak: 0, level: 'balanced', roll: 0 }, 'participation'],
  ]) assert.equal(evaluateGroup(input).why, why);
});

test('纯函数：不改入参、深冻结不抛、两次一致、结果每次新对象、why 均在 GROUP_WHY', () => {
  const msg = deepFreeze({ fromId: '100', addressedTo: ['999'], mentions: ['100'], replyIds: ['m1', ''], replyTo: 'm2', topic: '话题', segments: ['a', 'b'], text: 't' });
  const snap = JSON.stringify(msg);
  const m1 = groupMessage(msg), m2 = groupMessage(msg);
  assert.deepEqual(m1, m2);
  assert.notEqual(m1, m2);
  assert.notEqual(m1.addressedTo, m2.addressedTo);
  assert.notEqual(m1.segment, m2.segment);
  assert.deepEqual(m1, { sender: '100', addressedTo: ['999'], replyTo: 'm1', topic: '话题', segment: ['a', 'b'] });
  assert.equal(JSON.stringify(msg), snap);
  const cases = [
    {}, { access: 'bad' }, { access: 'ignore' },
    { access: 'active', addressed: false, level: 'balanced', roll: 0.1 },
    { access: 'active', addressed: true }, { access: 'mention-only' },
    { access: 'active', addressed: false, level: 'quiet', roll: 0 },
    { access: 'active', addressed: false, aiStreak: 3 },
  ];
  const seen = new Set();
  for (const input of cases) {
    deepFreeze(input);
    const a = evaluateGroup(input), b = evaluateGroup(input);
    assert.deepEqual(a, b);
    assert.notEqual(a, b);
    assert.deepEqual(Object.keys(a), ['allowed', 'why']);
    assert.equal(typeof a.allowed, 'boolean');
    assert.equal(a.why === null || GROUP_WHY.includes(a.why), true);
    assert.equal(/score/i.test(JSON.stringify(a)), false);
    seen.add(a.why);
  }
  assert.deepEqual([...seen].sort(), [...GROUP_WHY].sort());
  for (const c of [() => addressedTo(revoked()), () => isAddressedTo(revoked(), revoked()), () => groupMessage(revoked()), () => aiChainAllowed(revoked()), () => participationGate(revoked()), () => evaluateGroup(revoked())]) assert.doesNotThrow(c);
});
