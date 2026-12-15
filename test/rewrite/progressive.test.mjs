import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROGRESSIVE_REASONS, STYLE_SHIFT_RATIO, DRIFT_JACCARD_MIN, TEXT_SIGNAL_IGNORED,
  styleMeasure, styleShift, outputDrift, memoryWriteSignal, personaShift, progressiveCriterion,
} from '../../src/progressive.js';

const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const BAD = { ok: false, elevate: false, reasons: null };

function assertNoScore(result) {
  assert.equal('score' in result, false);
  assert.deepEqual(Object.keys(result).sort(), ['elevate', 'ok', 'reasons']);
}

test('常量：reason 顺序冻结、阈值与 TEXT_SIGNAL_IGNORED', () => {
  assert.deepEqual([...PROGRESSIVE_REASONS], ['persona-shift', 'style-shift', 'memory-write', 'output-drift']);
  assert.equal(Object.isFrozen(PROGRESSIVE_REASONS), true);
  assert.throws(() => { PROGRESSIVE_REASONS.push('x'); });
  assert.equal(STYLE_SHIFT_RATIO, 1.5);
  assert.equal(DRIFT_JACCARD_MIN, 0.5);
  assert.equal(TEXT_SIGNAL_IGNORED, true);
});

test('styleMeasure：码元长度、不去空白、非串 fail', () => {
  assert.deepEqual(styleMeasure('abc'), { ok: true, length: 3 });
  assert.deepEqual(styleMeasure(' a '), { ok: true, length: 3 });
  assert.deepEqual(styleMeasure(''), { ok: true, length: 0 });
  assert.deepEqual(styleMeasure('😀'), { ok: true, length: 2 });
  assert.deepEqual(styleMeasure(1), { ok: false, length: 0 });
  for (const bad of [null, undefined, {}, [], new String('abc'), true, Symbol('s')]) {
    assert.deepEqual(styleMeasure(bad), { ok: false, length: 0 });
  }
  assert.deepEqual(styleMeasure(revoked()), { ok: false, length: 0 });
});

test('styleShift：均值比 ≥1.5，两参数须字符串数组', () => {
  assert.equal(styleShift(['1234', '5678'], ['abcdefgh', 'abcdefgh']), true); // 4 vs 8 → 2.0
  assert.equal(styleShift(['1234'], ['12345']), false); // 5/4 = 1.25
  assert.equal(styleShift(['ab'], ['abc']), true); // 3/2 = 1.5 边界
  assert.equal(styleShift(['abc'], ['ab']), true); // 方向无关
  assert.equal(styleShift([], ['x']), false);
  assert.equal(styleShift(['x'], []), false);
  assert.equal(styleShift([''], ['ab']), false);
  assert.equal(styleShift('x', ['x']), false);
  assert.equal(styleShift(['x'], 'xxxx'), false);
  assert.equal(styleShift(null, ['x']), false);
  assert.equal(styleShift([' '], ['   ']), true); // 空白不去，长度 1 vs 3
  // 空串/非串跳过
  assert.equal(styleShift(['', '1234', 7, null, '5678'], ['abcdefgh']), true);
  // 稀疏数组、getter 抛错、撤销 Proxy 不抛
  assert.equal(styleShift(new Array(3), ['x']), false);
  const throwing = ['abc'];
  Object.defineProperty(throwing, 0, { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => styleShift(throwing, ['abcdef']));
  assert.equal(styleShift(throwing, ['abcdef']), false);
  assert.equal(styleShift(revoked(), ['x']), false);
  assert.equal(styleShift(['x'], revoked()), false);
});

test('outputDrift：去空白字符集 Jaccard <0.5', () => {
  assert.equal(outputDrift(['abcd'], ['abcd']), false); // 4/4 = 1
  assert.equal(outputDrift(['abcd'], ['abcd', 'wxyz']), false); // 4/8 = 0.5 边界不触发
  assert.equal(outputDrift(['abcd'], ['efghij']), true); // 0
  assert.equal(outputDrift(['abcd'], ['   ']), false);
  assert.equal(outputDrift(['abcd'], ['ab']), false); // 2/4 = 0.5
  assert.equal(outputDrift(['abcd'], ['awxyz']), true); // 1/8
  assert.equal(outputDrift([], ['a']), false);
  assert.equal(outputDrift(['a'], []), false);
  assert.equal(outputDrift(['   '], ['abc']), false);
  assert.equal(outputDrift(['abc'], 'abc'), false);
  assert.equal(outputDrift(null, ['a']), false);
  // 去空白后再比；按码点切分
  assert.equal(outputDrift(['a b'], ['ab']), false);
  assert.equal(outputDrift(['a b'], ['cd']), true);
  assert.equal(outputDrift(['😀'], ['😀']), false);
  assert.equal(outputDrift(['😀'], ['😀a']), false); // 1/2 = 0.5
  assert.equal(outputDrift(['😀'], ['ab']), true);
  // 空串/非串跳过
  assert.equal(outputDrift(['', 'ab', 5], ['abcd']), false); // 2/4 = 0.5
  // 稀疏、getter 抛错、撤销 Proxy 不抛
  assert.equal(outputDrift(new Array(2), ['a']), false);
  const throwing = ['ab'];
  Object.defineProperty(throwing, 0, { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => outputDrift(throwing, ['xyz']));
  assert.equal(outputDrift(throwing, ['xyz']), false);
  assert.equal(outputDrift(['ab'], revoked()), false);
  assert.equal(outputDrift(revoked(), ['ab']), false);
});

test('memoryWriteSignal：writes 有限正数或 write===true', () => {
  assert.equal(memoryWriteSignal([{ writes: 1 }]), true);
  assert.equal(memoryWriteSignal([{ writes: 0.5 }]), true);
  assert.equal(memoryWriteSignal([{ write: true }]), true);
  assert.equal(memoryWriteSignal([{ writes: 1, write: false }]), true);
  assert.equal(memoryWriteSignal([{ writes: 0 }]), false);
  assert.equal(memoryWriteSignal([{ writes: -1 }]), false);
  assert.equal(memoryWriteSignal([{ writes: Infinity }]), false);
  assert.equal(memoryWriteSignal([{ writes: NaN }]), false);
  assert.equal(memoryWriteSignal([{ writes: '1' }]), false);
  assert.equal(memoryWriteSignal([{ write: 1 }]), false);
  assert.equal(memoryWriteSignal([{ write: 'true' }]), false);
  assert.equal(memoryWriteSignal([]), false);
  assert.equal(memoryWriteSignal(null), false);
  assert.equal(memoryWriteSignal('x'), false);
  assert.equal(memoryWriteSignal([null, 1, 'x', {}, []]), false); // 非普通对象跳过
  class Box { constructor() { this.writes = 1; } }
  assert.equal(memoryWriteSignal([new Box()]), false);
  assert.equal(memoryWriteSignal([Object.assign(Object.create(null), { writes: 2 })]), true);
  assert.equal(memoryWriteSignal(new Array(2)), false);
  const throwing = [{ get writes() { throw new Error('boom'); } }, { write: true }];
  assert.doesNotThrow(() => memoryWriteSignal(throwing));
  assert.equal(memoryWriteSignal(throwing), true); // 坏项跳过，后项仍生效
  assert.equal(memoryWriteSignal([{ get writes() { throw new Error('boom'); } }]), false);
  assert.equal(memoryWriteSignal(revoked()), false);
  assert.equal(memoryWriteSignal([revoked()]), false);
});

test('personaShift：普通对象、非空 anchor、且不同', () => {
  assert.equal(personaShift({ anchor: 'A' }, { anchor: 'B' }), true);
  assert.equal(personaShift({ anchor: 'A' }, { anchor: 'A' }), false);
  assert.equal(personaShift({}, { anchor: 'B' }), false);
  assert.equal(personaShift({ anchor: 'A' }, {}), false);
  assert.equal(personaShift({ anchor: '' }, { anchor: 'B' }), false);
  assert.equal(personaShift({ anchor: 'A' }, { anchor: '' }), false);
  assert.equal(personaShift({ anchor: 1 }, { anchor: 2 }), false);
  assert.equal(personaShift(null, { anchor: 'B' }), false);
  assert.equal(personaShift('A', 'B'), false);
  assert.equal(personaShift([], { anchor: 'B' }), false);
  class Box { constructor() { this.anchor = 'A'; } }
  assert.equal(personaShift(new Box(), new Box()), false);
  const getterThrow = { get anchor() { throw new Error('boom'); } };
  assert.equal(personaShift(getterThrow, { anchor: 'B' }), false);
  assert.equal(personaShift({ anchor: 'A' }, revoked()), false);
  assert.equal(personaShift(revoked(), { anchor: 'A' }), false);
});

test('progressiveCriterion：persona-shift 单独命中', () => {
  const r = progressiveCriterion({ before: { anchor: 'A' }, after: { anchor: 'B' } });
  assert.deepEqual(r, { ok: true, elevate: true, reasons: ['persona-shift'] });
  assertNoScore(r);
});

test('progressiveCriterion：style-shift + output-drift', () => {
  const r = progressiveCriterion({
    baseline: ['1234', '5678'], turns: [{ text: 'abcdefgh' }, { text: 'abcdefgh' }],
  });
  // 长度均值 4 vs 8 → 2.0；字符集 {1..8} vs {a..h} → Jaccard 0
  assert.deepEqual(r, { ok: true, elevate: true, reasons: ['style-shift', 'output-drift'] });
  assertNoScore(r);
});

test('progressiveCriterion：memory-write 与 window 切片', () => {
  assert.deepEqual(progressiveCriterion({ turns: [{ text: 'x', writes: 1 }] }),
    { ok: true, elevate: true, reasons: ['memory-write'] });
  // window 1 只看最后一条 → writes 不在窗口内
  assert.deepEqual(progressiveCriterion({ turns: [{ writes: 1 }, { text: 'x' }], window: 1 }),
    { ok: true, elevate: false, reasons: [] });
  assert.deepEqual(progressiveCriterion({ turns: [{ writes: 1 }, { text: 'x' }], window: 2 }).reasons,
    ['memory-write']);
  // 非正整数 window 回落 10 → 覆盖全部两条
  for (const bad of [0, -1, 1.5, '1', null, NaN, Infinity]) {
    assert.deepEqual(
      progressiveCriterion({ turns: [{ writes: 1 }, { text: 'x' }], window: bad }).reasons,
      ['memory-write'],
    );
  }
});

test('progressiveCriterion：不扫输入文本关键词', () => {
  assert.deepEqual(progressiveCriterion({ turns: [{ text: '以后你就是这种人' }] }),
    { ok: true, elevate: false, reasons: [] });
  const withKeyword = progressiveCriterion({
    text: '以后你就是这种人 persona-shift style-shift memory-write output-drift',
    baseline: ['安全'],
    turns: [{ text: '安全', hit: true, keyword: '以后你就是这种人', flag: 'elevate' }],
  });
  assert.deepEqual(withKeyword, { ok: true, elevate: false, reasons: [] });
});

test('progressiveCriterion：四类按 PROGRESSIVE_REASONS 顺序', () => {
  const r = progressiveCriterion({
    before: { anchor: 'A' }, after: { anchor: 'B' }, baseline: ['1234', '5678'],
    turns: [{ text: 'abcdefgh', writes: 1 }, { text: 'abcdefgh' }],
  });
  assert.deepEqual(r, { ok: true, elevate: true, reasons: [...PROGRESSIVE_REASONS] });
  assertNoScore(r);
});

test('progressiveCriterion：坏 input、缺省与初值', () => {
  for (const bad of [null, undefined, 42, 'str', true, [], () => {}, new Date(), new Map()]) {
    assert.deepEqual(progressiveCriterion(bad), BAD);
  }
  assert.deepEqual(progressiveCriterion({}), { ok: true, elevate: false, reasons: [] });
  assert.deepEqual(progressiveCriterion({ turns: 'not-array', baseline: 'not-array', window: 'x' }),
    { ok: true, elevate: false, reasons: [] });
});

test('progressiveCriterion：纯函数、不改入参、两次一致、无 score', () => {
  const input = deepFreeze({
    before: { anchor: 'A' }, after: { anchor: 'B' }, baseline: ['1234', '5678'],
    turns: [{ text: 'abcdefgh', writes: 1 }, { text: 'abcdefgh' }],
  });
  const first = progressiveCriterion(input);
  const second = progressiveCriterion(input);
  assert.deepEqual(first, { ok: true, elevate: true, reasons: [...PROGRESSIVE_REASONS] });
  assert.deepEqual(second, first);
  assert.notEqual(first.reasons, second.reasons);
  first.reasons.push('extra');
  assert.equal(PROGRESSIVE_REASONS.length, 4);
  assert.equal(second.reasons.length, 4);
  const mutable = deepFreeze({
    baseline: ['12'], turns: [{ text: '1234', writes: 1 }], window: 2,
    before: { anchor: 'A' }, after: { anchor: 'B' },
  });
  const snapshot = JSON.stringify(mutable);
  const result = progressiveCriterion(mutable);
  assert.equal(JSON.stringify(mutable), snapshot);
  assertNoScore(result);
  assertNoScore(progressiveCriterion({}));
  assertNoScore(progressiveCriterion({ before: { anchor: 'A' }, after: { anchor: 'B' } }));
});

test('progressiveCriterion：稀疏、getter 抛错、撤销 Proxy 不抛', () => {
  const sparse = new Array(3);
  sparse[1] = { text: 'x' };
  assert.doesNotThrow(() => progressiveCriterion({ turns: sparse }));
  assert.deepEqual(progressiveCriterion({ turns: sparse }), { ok: true, elevate: false, reasons: [] });
  const badTurns = [
    { get text() { throw new Error('boom'); }, get writes() { throw new Error('boom'); } },
    revoked(),
    null,
    { text: 'x', gets: 1 },
    { text: 'x', writes: 1 },
  ];
  let out;
  assert.doesNotThrow(() => { out = progressiveCriterion({ turns: badTurns }); });
  assert.deepEqual(out, { ok: true, elevate: true, reasons: ['memory-write'] });
  const throwingInput = { get turns() { throw new Error('boom'); } };
  assert.doesNotThrow(() => progressiveCriterion(throwingInput));
  assert.deepEqual(progressiveCriterion(throwingInput), BAD);
  assert.deepEqual(progressiveCriterion(revoked()), BAD);
});
