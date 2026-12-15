import test from 'node:test';
import assert from 'node:assert/strict';
import * as rules from '../../src/rules.js';

const {
  RULE_LAYERS, RULES, DELETED_RULES, GROWTH_LAYER_RULES, SEED_LAYER_NOTE,
  SILENT_LEAK_TERMS, HOLLOW_PROMISE_SIGNALS,
  rulesByLayer, promptExposedRules, silentRules, rulesInventoryProblems,
  isHollowPromise, isGenuineQuestion, canBeHangingQuestion, rulePromptLeaks,
} = rules;

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
function boomGetter(keys) {
  const o = {};
  for (const k of keys) Object.defineProperty(o, k, { get: () => { throw new Error('boom'); }, configurable: true, enumerable: true });
  return o;
}

test('清单结构：四层四条 + 删项 + 成长层空 + 常量冻结', () => {
  assert.deepEqual([...RULE_LAYERS], ['physical', 'contract', 'seed', 'growth']);
  assert.equal(Object.isFrozen(RULE_LAYERS), true);
  assert.equal(RULES.length, 4);
  assert.deepEqual(RULES.map((r) => r.id), [
    'no-read-self', 'no-self-modify', 'no-numeric-relationship', 'external-not-overwrite-self',
  ]);
  assert.deepEqual(RULES.filter((r) => r.layer === 'physical').map((r) => [r.id, r.silent, r.promptExposed]), [
    ['no-read-self', true, false], ['no-self-modify', true, false],
  ]);
  assert.deepEqual(RULES.filter((r) => r.layer === 'contract').map((r) => [r.id, r.silent, r.promptExposed]), [
    ['no-numeric-relationship', false, true], ['external-not-overwrite-self', false, true],
  ]);
  assert.deepEqual([...DELETED_RULES], ['affection-not-yet', 'openq-hanging-words', 'unlock-gate', 'social-gate']);
  assert.deepEqual([...GROWTH_LAYER_RULES], []);
  assert.equal(typeof SEED_LAYER_NOTE, 'string');
  assert.ok(SEED_LAYER_NOTE.trim().length > 0);
  assert.deepEqual(rulesInventoryProblems(), []);
  for (const arr of [RULE_LAYERS, RULES, DELETED_RULES, GROWTH_LAYER_RULES, ...Object.values(SILENT_LEAK_TERMS), HOLLOW_PROMISE_SIGNALS]) {
    assert.equal(Object.isFrozen(arr), true);
    assert.throws(() => { arr.push('x'); }, TypeError);
  }
  for (const r of RULES) assert.equal(Object.isFrozen(r), true);
  assert.equal(Object.isFrozen(SILENT_LEAK_TERMS), true);
  assert.throws(() => { SILENT_LEAK_TERMS.extra = 1; }, TypeError);
  assert.deepEqual(Object.keys(SILENT_LEAK_TERMS).sort(), ['no-read-self', 'no-self-modify']);
  for (const terms of Object.values(SILENT_LEAK_TERMS)) {
    assert.ok(Array.isArray(terms) && terms.length >= 2);
    assert.ok(terms.every((t) => typeof t === 'string' && t.trim().length > 0));
  }
  assert.ok(HOLLOW_PROMISE_SIGNALS.length >= 4);
  assert.ok(HOLLOW_PROMISE_SIGNALS.every((t) => typeof t === 'string' && t.trim().length > 0));
});

test('清单结构：文案不含旧称、规则对象无 score 键', () => {
  const banned = String.fromCharCode(0x9ed1, 0x540d, 0x5355);
  const snapshot = JSON.stringify([RULE_LAYERS, RULES, DELETED_RULES, GROWTH_LAYER_RULES, SEED_LAYER_NOTE, SILENT_LEAK_TERMS, HOLLOW_PROMISE_SIGNALS]);
  assert.equal(snapshot.includes(banned), false);
  assert.equal(JSON.stringify(RULES).includes('score'), false);
  for (const r of RULES) assert.equal(Object.prototype.hasOwnProperty.call(r, 'score'), false);
  assert.equal(JSON.stringify(RULES).includes('affection-not-yet'), false);
});

test('分层与泄漏：按层取 id 与静默词命中', () => {
  assert.deepEqual(rulesByLayer('physical'), ['no-read-self', 'no-self-modify']);
  assert.deepEqual(rulesByLayer('contract'), ['no-numeric-relationship', 'external-not-overwrite-self']);
  assert.deepEqual(rulesByLayer('seed'), []);
  assert.deepEqual(rulesByLayer('growth'), []);
  assert.deepEqual(rulesByLayer('nope'), []);
  assert.deepEqual(rulesByLayer(''), []);
  assert.notEqual(rulesByLayer('physical'), rulesByLayer('physical'));
  assert.deepEqual(promptExposedRules(), ['no-numeric-relationship', 'external-not-overwrite-self']);
  assert.deepEqual(silentRules(), ['no-read-self', 'no-self-modify']);
  assert.notEqual(promptExposedRules(), promptExposedRules());
  assert.notEqual(silentRules(), silentRules());
  assert.deepEqual(rulePromptLeaks('你不能读自己的数值'), ['no-read-self']);
  assert.deepEqual(rulePromptLeaks('不能调工具改自己'), ['no-self-modify']);
  assert.deepEqual(rulePromptLeaks('不能读自己，也不能改自己'), ['no-read-self', 'no-self-modify']);
  assert.deepEqual(rulePromptLeaks('不能\n读自己'), ['no-read-self']);
  assert.deepEqual(rulePromptLeaks('不能读自己的数值'), ['no-read-self']);
  assert.deepEqual(rulePromptLeaks('今天天气不错'), []);
  assert.deepEqual(rulePromptLeaks(''), []);
  assert.deepEqual(rulePromptLeaks(null), []);
  assert.deepEqual(rulePromptLeaks(123), []);
});

test('空头承诺与真问句', () => {
  assert.equal(isHollowPromise('等我会了再补'), true);
  assert.equal(isHollowPromise('我还不会撒娇'), true);
  assert.equal(isHollowPromise('今天吃了什么'), false);
  assert.equal(isHollowPromise('等以后再说'), true);
  assert.equal(isHollowPromise('我还没学会'), true);
  assert.equal(isHollowPromise('等 我 会 了'), true);
  assert.equal(isHollowPromise(''), false);
  assert.equal(isGenuineQuestion('你吃饭了吗？'), true);
  assert.equal(isGenuineQuestion('你吃饭了吗?'), true);
  assert.equal(isGenuineQuestion('等一下？'), true);
  assert.equal(isGenuineQuestion('等我会了？'), false);
  assert.equal(isGenuineQuestion('没有问号'), false);
  assert.equal(isGenuineQuestion('你在学舌吗'), false);
  assert.equal(isGenuineQuestion('？'), false);
  assert.equal(isGenuineQuestion('   '), false);
  assert.equal(canBeHangingQuestion('你吃饭了吗？'), true);
  assert.equal(canBeHangingQuestion('等我会了？'), false);
  assert.equal(canBeHangingQuestion(null), false);
  assert.equal(canBeHangingQuestion('没有问号'), false);
});

test('坏输入：非串/稀疏/getter 抛错/撤销 Proxy/深冻结全部永不抛且两次一致', () => {
  const sparse = [];
  sparse[2] = '等我会了';
  const bad = [
    null, undefined, 0, 123, true, false, {}, [], sparse, Symbol('x'), () => {},
    new String('等我会了'), revokedProxy({}), boomGetter(['length', 'toString']),
  ];
  for (const value of bad) {
    assert.equal(isHollowPromise(value), false);
    assert.equal(isGenuineQuestion(value), false);
    assert.equal(canBeHangingQuestion(value), false);
    assert.deepEqual(rulePromptLeaks(value), []);
    assert.deepEqual(rulesByLayer(value), []);
    assert.deepEqual(rulesByLayer(value), rulesByLayer(value));
  }
  const frozen = deepFreeze({ text: '你吃饭了吗？', hollow: '等我会了再补', leak: '不能读自己' });
  assert.equal(isGenuineQuestion(frozen.text), true);
  assert.equal(isGenuineQuestion(frozen.text), true);
  assert.equal(isHollowPromise(frozen.hollow), true);
  assert.equal(isHollowPromise(frozen.hollow), true);
  assert.equal(canBeHangingQuestion(frozen.text), true);
  assert.equal(canBeHangingQuestion(frozen.text), true);
  assert.deepEqual(rulePromptLeaks(frozen.leak), ['no-read-self']);
  assert.deepEqual(rulePromptLeaks(frozen.leak), ['no-read-self']);
});
