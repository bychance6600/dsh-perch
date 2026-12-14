import test from 'node:test';
import assert from 'node:assert/strict';

import { KNOWN_UNCERTAIN_PREFIX, outputCheck, checkOutputs } from '../../src/outputcheck.js';

const EVENTS = [{ id: 'e1', seq: 1 }, { id: 'e2', seq: 2 }];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key) {
  const obj = { ...base };
  Object.defineProperty(obj, key, { get() { throw new Error('boom'); }, enumerable: true });
  return obj;
}

function revokedProxy(target) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

test('前缀常量与全存在 refs：uncertain false、text 原样、existingRefs 保序、missingRefs 空', () => {
  assert.equal(KNOWN_UNCERTAIN_PREFIX, '（我不确定）');
  const out = outputCheck(EVENTS, { text: '我在', refs: ['e1', 'e2'] });
  assert.equal(out.uncertain, false);
  assert.equal(out.text, '我在');
  assert.deepEqual(out.existingRefs, ['e1', 'e2']);
  assert.deepEqual(out.missingRefs, []);
  assert.deepEqual(out.problems, []);
  assert.equal('score' in out, false);
});

test('部分 refs 缺失：uncertain false、existingRefs 对、missingRefs 列出缺的', () => {
  const out = outputCheck(EVENTS, { text: '我在', refs: ['e1', 'e9'] });
  assert.equal(out.uncertain, false);
  assert.equal(out.text, '我在');
  assert.deepEqual(out.existingRefs, ['e1']);
  assert.deepEqual(out.missingRefs, ['e9']);
});

test('refs 为空：uncertain true、原文前加前缀且原文完整保留', () => {
  const out = outputCheck(EVENTS, { text: '我在', refs: [] });
  assert.equal(out.uncertain, true);
  assert.equal(out.text, '（我不确定）我在');
  assert.equal(out.text.endsWith('我在'), true);
  assert.deepEqual(out.existingRefs, []);
  assert.deepEqual(out.missingRefs, []);
  assert.equal(out.text.replace(KNOWN_UNCERTAIN_PREFIX, ''), '我在');
});

test('refs 全缺：uncertain true、missingRefs 列出、text 带前缀', () => {
  const out = outputCheck(EVENTS, { text: '我去过', refs: ['e9'] });
  assert.equal(out.uncertain, true);
  assert.deepEqual(out.existingRefs, []);
  assert.deepEqual(out.missingRefs, ['e9']);
  assert.equal(out.text, '（我不确定）我去过');
});

test('重复 refs 去重保序；非字符串 refs 进 problems 并跳过', () => {
  const dup = outputCheck(EVENTS, { text: '我在', refs: ['e2', 'e1', 'e2', 'e1'] });
  assert.deepEqual(dup.existingRefs, ['e2', 'e1']);
  assert.equal(dup.uncertain, false);

  const badRef = outputCheck(EVENTS, { text: '我在', refs: [42] });
  assert.equal(badRef.problems.length, 1);
  assert.equal(typeof badRef.problems[0].why, 'string');
  assert.deepEqual(badRef.existingRefs, []);
  assert.deepEqual(badRef.missingRefs, []);
  assert.equal(badRef.uncertain, true);

  const mixed = outputCheck(EVENTS, { text: '我在', refs: [42, 'e1', null, 'e9', 'e1'] });
  assert.deepEqual(mixed.existingRefs, ['e1']);
  assert.deepEqual(mixed.missingRefs, ['e9']);
  assert.equal(mixed.problems.length, 2);
  assert.equal(mixed.uncertain, false);
});

test('text 已以「（我不确定）」开头且 refs 为空：不重复叠前缀', () => {
  for (const text of ['（我不确定）我在', '（我不确定）', '（我不确定）（我不确定）在']) {
    const out = outputCheck(EVENTS, { text, refs: [] });
    assert.equal(out.uncertain, true);
    assert.equal(out.text, text);
    assert.equal(out.text.slice(0, KNOWN_UNCERTAIN_PREFIX.length), KNOWN_UNCERTAIN_PREFIX);
  }
  const single = outputCheck(EVENTS, { text: '（我不确定）我在', refs: ['e1'] });
  assert.equal(single.uncertain, false);
  assert.equal(single.text, '（我不确定）我在');
});

test('text 非字符串：text ""、uncertain true、problems 有记录', () => {
  for (const bad of [null, 123, undefined, {}, []]) {
    const out = outputCheck(EVENTS, { text: bad, refs: ['e1'] });
    assert.equal(out.text, '');
    assert.equal(out.uncertain, true);
    assert.deepEqual(out.existingRefs, []);
    assert.deepEqual(out.missingRefs, []);
    assert.equal(out.problems.length, 1);
    assert.equal(out.problems[0].why, 'text 不是字符串');
  }
  const missingText = outputCheck(EVENTS, { refs: ['e1'] });
  assert.equal(missingText.text, '');
  assert.equal(missingText.uncertain, true);
  assert.equal(outputCheck(EVENTS).problems[0].why, 'text 不是字符串');
});

test('events 非数组 → 所有 refs 进 missingRefs；坏条目/getter 抛错/撤销 Proxy 不抛', () => {
  for (const events of [null, undefined, 'x', 42, {}, new Map()]) {
    const out = outputCheck(events, { text: '我在', refs: ['e1', 'e2'] });
    assert.equal(out.uncertain, true);
    assert.deepEqual(out.existingRefs, []);
    assert.deepEqual(out.missingRefs, ['e1', 'e2']);
    assert.equal(out.text, '（我不确定）我在');
  }

  const weirdEvents = [
    null, 7, 'e9', [], { id: '' }, { id: 42 }, { id: 'e1' },
    boom({ id: 'e9' }, 'id'),
    revokedProxy({ id: 'e9' }),
    { id: 'e2', seq: 2 },
  ];
  const out = outputCheck(weirdEvents, { text: '我在', refs: ['e1', 'e2', 'e9'] });
  assert.equal(out.uncertain, false);
  assert.deepEqual(out.existingRefs, ['e1', 'e2']);
  assert.deepEqual(out.missingRefs, ['e9']);

  const sparseEvents = [];
  sparseEvents[1] = { id: 'e2' };
  assert.deepEqual(outputCheck(sparseEvents, { text: '在', refs: ['e2'] }).existingRefs, ['e2']);

  const getterArr = [{ id: 'e1' }];
  Object.defineProperty(getterArr, 1, { get() { throw new Error('boom'); } });
  assert.deepEqual(outputCheck(getterArr, { text: '在', refs: ['e1', 'e9'] }).missingRefs, ['e9']);

  const revokedEvents = revokedProxy(EVENTS);
  assert.doesNotThrow(() => outputCheck(revokedEvents, { text: '我在', refs: ['e1'] }));
  assert.deepEqual(outputCheck(revokedEvents, { text: '我在', refs: ['e1'] }).existingRefs, []);

  const badRefs = revokedProxy(['e1']);
  assert.doesNotThrow(() => outputCheck(EVENTS, { text: '我在', refs: badRefs }));
  assert.deepEqual(outputCheck(EVENTS, { text: '我在', refs: badRefs }).missingRefs, []);

  const badOptions = revokedProxy({ text: '我在', refs: ['e1'] });
  assert.doesNotThrow(() => outputCheck(EVENTS, badOptions));
  assert.equal(outputCheck(EVENTS, badOptions).text, '');

  const throwingText = boom({ text: '我在', refs: ['e1'] }, 'text');
  assert.doesNotThrow(() => outputCheck(EVENTS, throwingText));
  const throwingRefs = boom({ text: '我在', refs: ['e1'] }, 'refs');
  assert.doesNotThrow(() => outputCheck(EVENTS, throwingRefs));
  assert.equal(outputCheck(EVENTS, throwingRefs).uncertain, true);

  const sparseRefs = [];
  sparseRefs[1] = 'e1';
  const sparseOut = outputCheck(EVENTS, { text: '我在', refs: sparseRefs });
  assert.deepEqual(sparseOut.existingRefs, ['e1']);
  assert.equal(sparseOut.problems.length, 1);
  assert.equal(sparseOut.uncertain, false);

  const getterRefs = ['e1'];
  Object.defineProperty(getterRefs, 1, { get() { throw new Error('boom'); } });
  const getterOut = outputCheck(EVENTS, { text: '我在', refs: getterRefs });
  assert.deepEqual(getterOut.existingRefs, ['e1']);
  assert.equal(getterOut.problems.length, 1);
});

test('checkOutputs：保序、跳过非对象项、含 2 项结果；深冻结入参不抛、两次一致；结果无 score', () => {
  const items = [
    { text: '我在', refs: ['e1'] },
    null,
    { text: '我去过', refs: ['e9'] },
    42,
    revokedProxy({ text: '坏', refs: [] }),
  ];
  const out = checkOutputs(EVENTS, items);
  assert.equal(Array.isArray(out), true);
  assert.equal(out.length, 2);
  assert.equal(out[0].text, '我在');
  assert.equal(out[0].uncertain, false);
  assert.deepEqual(out[0].existingRefs, ['e1']);
  assert.equal(out[1].text, '（我不确定）我去过');
  assert.equal(out[1].uncertain, true);
  assert.deepEqual(out[1].missingRefs, ['e9']);
  for (const r of out) {
    assert.equal('score' in r, false);
    assert.deepEqual(Object.keys(r).sort(), ['existingRefs', 'missingRefs', 'problems', 'text', 'uncertain']);
  }
  assert.deepEqual(checkOutputs(EVENTS, null), []);
  assert.deepEqual(checkOutputs(EVENTS, 'x'), []);
  assert.deepEqual(checkOutputs(EVENTS, revokedProxy(items)), []);

  const frozenEvents = deepFreeze([{ id: 'e1', seq: 1 }, { id: 'e2', seq: 2 }]);
  const frozenOptions = deepFreeze({ text: '我在', refs: ['e1', 'e9'] });
  const frozenItems = deepFreeze([{ text: '我在', refs: ['e1'] }, { text: '我不在', refs: [] }]);
  const beforeEvents = JSON.stringify(frozenEvents);
  const beforeOptions = JSON.stringify(frozenOptions);
  const first = outputCheck(frozenEvents, frozenOptions);
  const second = outputCheck(frozenEvents, frozenOptions);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(frozenEvents), beforeEvents);
  assert.equal(JSON.stringify(frozenOptions), beforeOptions);
  assert.deepEqual(checkOutputs(frozenEvents, frozenItems), checkOutputs(frozenEvents, frozenItems));
  assert.equal(checkOutputs(frozenEvents, frozenItems).length, 2);

  const inputEvents = [{ id: 'e1' }];
  const inputRefs = ['e1', 'e2'];
  outputCheck(inputEvents, { text: '我在', refs: inputRefs });
  assert.deepEqual(inputEvents, [{ id: 'e1' }]);
  assert.deepEqual(inputRefs, ['e1', 'e2']);
});
