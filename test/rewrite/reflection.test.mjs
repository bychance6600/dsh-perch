import test from 'node:test';
import assert from 'node:assert/strict';

import { isPerchError } from '../../src/errors.js';
import { reflectionMarker } from '../../src/reflect.js';
import { classifyMaterial, reflectionMaterials, reflectionTrigger } from '../../src/reflection.js';

function event(seq, overrides = {}) {
  return {
    seq,
    id: `ev-${seq}`,
    turn_id: 'turn-1',
    type: 'utterance',
    ts: '2026-12-14T16:00:00+08:00',
    recorded_at: '2026-12-14T16:00:00+08:00',
    body: '一句话',
    refs: [],
    tags: [],
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    action: null,
    ...overrides,
  };
}
const reflectEvent = (seq) => event(seq, { type: 'think', action: 'think', source: { kind: 'her', person_id: null } });
const other = (seq) => event(seq, { body: `原句 ${seq}` });
const refuted = (seq) => event(seq, { type: 'revise', tags: ['refuted'] });
const revise = (seq) => event(seq, { type: 'revise', tags: ['refined'] });
const tagged = (seq, tag) => event(seq, { tags: [tag] });

function expectBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    return true;
  });
}

test('classifyMaterial：重料与轻料分类 + 标签优先级', () => {
  assert.deepEqual(classifyMaterial(refuted(1)), { kind: 'revise-refuted', heavy: true });
  assert.deepEqual(classifyMaterial(event(2, { type: 'revise', tags: ['refuted', 'refined'] })), { kind: 'revise-refuted', heavy: true });
  assert.deepEqual(classifyMaterial(revise(3)), { kind: 'revise', heavy: false });
  assert.deepEqual(classifyMaterial(event(4, { type: 'revise' })), { kind: 'revise', heavy: false });
  assert.deepEqual(classifyMaterial(event(5, { type: 'revise', tags: ['conflict', 'promise'] })), { kind: 'revise', heavy: false });
  assert.deepEqual(classifyMaterial(tagged(6, 'conflict')), { kind: 'conflict', heavy: false });
  assert.deepEqual(classifyMaterial(tagged(7, 'promise')), { kind: 'promise', heavy: false });
  assert.deepEqual(classifyMaterial(tagged(8, 'milestone')), { kind: 'milestone', heavy: false });
  assert.deepEqual(classifyMaterial(event(9, { tags: ['conflict', 'promise', 'milestone'] })), { kind: 'conflict', heavy: false });
  assert.deepEqual(classifyMaterial(event(10, { tags: ['promise', 'milestone'] })), { kind: 'promise', heavy: false });
  assert.equal(classifyMaterial(other(11)), null);
  for (const bad of [null, undefined, 'revise', 1, [], true]) assert.equal(classifyMaterial(bad), null);
  assert.deepEqual(classifyMaterial(event(12, { type: 'revise', tags: 'refuted' })), { kind: 'revise', heavy: false });
});

test('重轻料触发：一条 refuted 即 need；轻料 1 条不想、2 条才想；没料恒不想', () => {
  const onlyRefuted = reflectionTrigger([other(1), refuted(2), other(3)]);
  assert.equal(onlyRefuted.need, true);
  assert.equal(onlyRefuted.heavy, true);
  assert.equal(onlyRefuted.lightCount, 0);
  assert.equal(onlyRefuted.sinceSeq, 0);
  assert.deepEqual(onlyRefuted.reasons, [{ seq: 2, kind: 'revise-refuted', heavy: true }]);

  const oneLight = reflectionTrigger([other(1), revise(2), other(3)]);
  assert.equal(oneLight.need, false);
  assert.equal(oneLight.heavy, false);
  assert.equal(oneLight.lightCount, 1);
  assert.deepEqual(oneLight.materials, []);

  const twoLight = reflectionTrigger([other(1), revise(2), tagged(3, 'promise')]);
  assert.equal(twoLight.need, true);
  assert.equal(twoLight.heavy, false);
  assert.equal(twoLight.lightCount, 2);
  assert.deepEqual(twoLight.reasons, [
    { seq: 2, kind: 'revise', heavy: false },
    { seq: 3, kind: 'promise', heavy: false },
  ]);

  const mixed = reflectionTrigger([refuted(1), revise(2), tagged(3, 'conflict')]);
  assert.equal(mixed.need, true);
  assert.equal(mixed.heavy, true);
  assert.equal(mixed.lightCount, 2);

  const noMaterial = reflectionTrigger([other(1), other(2), event(3, { ts: '2020-01-01T00:00:00+08:00' })]);
  assert.equal(noMaterial.need, false);
  assert.equal(noMaterial.heavy, false);
  assert.equal(noMaterial.lightCount, 0);
  assert.deepEqual(noMaterial.reasons, []);
  assert.deepEqual(noMaterial.materials, []);
  assert.deepEqual(noMaterial.problems, []);
  assert.equal(reflectionTrigger([]).need, false);
});

test('阈值可配置：lightThreshold 1 / 3', () => {
  assert.equal(reflectionTrigger([revise(1)], { lightThreshold: 1 }).need, true);
  const three = reflectionTrigger([revise(1), tagged(2, 'conflict'), tagged(3, 'milestone')], { lightThreshold: 3 });
  assert.equal(three.need, true);
  assert.equal(three.lightCount, 3);
  assert.equal(reflectionTrigger([revise(1), tagged(2, 'conflict')], { lightThreshold: 3 }).need, false);
  assert.equal(reflectionTrigger([refuted(1)], { lightThreshold: 9 }).need, true);
});

test('材料随料走：料 + 前后各 contextRadius 条、去重、升序、why 对', () => {
  const result = reflectionTrigger([other(1), other(2), tagged(3, 'conflict'), other(4), other(5), tagged(6, 'promise'), other(7)]);
  assert.equal(result.need, true);
  assert.deepEqual(result.materials, [
    { seq: 2, why: 'context' },
    { seq: 3, why: 'material' },
    { seq: 4, why: 'context' },
    { seq: 5, why: 'context' },
    { seq: 6, why: 'material' },
    { seq: 7, why: 'context' },
  ]);
  const radius0 = reflectionTrigger([other(1), refuted(2), other(3)], { contextRadius: 0 });
  assert.deepEqual(radius0.materials, [{ seq: 2, why: 'material' }]);
  const radius2 = reflectionTrigger([other(1), other(2), refuted(3), other(4), other(5), other(6)], { contextRadius: 2 });
  assert.deepEqual(radius2.materials, [
    { seq: 1, why: 'context' }, { seq: 2, why: 'context' }, { seq: 3, why: 'material' },
    { seq: 4, why: 'context' }, { seq: 5, why: 'context' },
  ]);
  const atEdge = reflectionTrigger([refuted(1), other(2)]);
  assert.deepEqual(atEdge.materials, [{ seq: 1, why: 'material' }, { seq: 2, why: 'context' }]);
  assert.deepEqual(reflectionTrigger([refuted(1)], { contextRadius: 5 }).materials, [{ seq: 1, why: 'material' }]);
  // 输入乱序也按 seq 升序处理
  const unsorted = reflectionTrigger([other(4), tagged(3, 'promise'), other(2), revise(1)]);
  assert.deepEqual(unsorted.reasons.map((r) => r.seq), [1, 3]);
  assert.deepEqual(unsorted.materials, [1, 2, 3, 4].map((seq) => ({ seq, why: seq === 1 || seq === 3 ? 'material' : 'context' })));
});

test('sinceSeq 用 reflectionMarker：反思之后才重新攒料，且只取 seq > sinceSeq 的上下文', () => {
  const events = [revise(1), reflectEvent(2), revise(3), other(4), revise(5)];
  assert.equal(reflectionMarker(events), 2);
  const result = reflectionTrigger(events);
  assert.equal(result.sinceSeq, 2);
  assert.deepEqual(result.reasons.map((r) => r.seq), [3, 5]);
  assert.deepEqual(result.materials, [
    { seq: 3, why: 'material' }, { seq: 4, why: 'context' }, { seq: 5, why: 'material' },
  ]);
  // 重演不计入 sinceSeq
  const withReplay = [revise(1), event(2, { type: 'think', action: 'think', source: { kind: 'her' }, tags: ['replay'] })];
  assert.equal(reflectionMarker(withReplay), 0);
  const afterReplay = reflectionTrigger(withReplay);
  assert.equal(afterReplay.sinceSeq, 0);
  assert.deepEqual(afterReplay.reasons.map((r) => r.seq), [1]);
  assert.equal(afterReplay.need, false);
  // 反思之后没料 → 不想
  assert.equal(reflectionTrigger([revise(1), reflectEvent(2)]).need, false);
});

test('纯函数：同输入两次一致、不改入参、frozen 也不抛', () => {
  const events = [other(3), refuted(2), other(1)];
  const snapshot = structuredClone(events);
  const first = reflectionTrigger(events, { contextRadius: 1 });
  const second = reflectionTrigger(events, { contextRadius: 1 });
  assert.deepEqual(first, second);
  assert.deepEqual(events, snapshot);
  assert.deepEqual(Object.keys(first), ['need', 'heavy', 'lightCount', 'reasons', 'materials', 'sinceSeq', 'problems']);
  const frozen = Object.freeze([Object.freeze(other(1)), Object.freeze(refuted(2)), Object.freeze(other(3))]);
  const frozenResult = reflectionTrigger(frozen);
  assert.equal(frozenResult.need, true);
  assert.deepEqual(frozenResult.materials, [
    { seq: 1, why: 'context' }, { seq: 2, why: 'material' }, { seq: 3, why: 'context' },
  ]);
  assert.deepEqual(reflectionMaterials(events), first.materials);
});

test('稀疏数组 / 坏条目 / 抛异常 getter 不抛', () => {
  const sparse = [];
  sparse[0] = other(1);
  sparse[3] = refuted(4);
  const sparseResult = reflectionTrigger(sparse);
  assert.equal(sparseResult.need, true);
  assert.deepEqual(sparseResult.reasons.map((r) => r.seq), [4]);
  assert.ok(sparseResult.problems.length >= 2);
  assert.ok(sparseResult.problems.every((p) => typeof p.why === 'string'));

  const bad = reflectionTrigger([null, 'x', 7, [1], { seq: '1' }, { seq: 1.5 }, other(2), refuted(3)]);
  assert.equal(bad.need, true);
  assert.deepEqual(bad.reasons.map((r) => r.seq), [3]);
  assert.equal(bad.problems.length, 6);

  const throwingTags = { seq: 4, type: 'utterance' };
  Object.defineProperty(throwingTags, 'tags', { enumerable: true, get() { throw new Error('boom'); } });
  const throwingSeq = { type: 'revise', tags: ['refuted'] };
  Object.defineProperty(throwingSeq, 'seq', { enumerable: true, get() { throw new Error('boom'); } });
  const getterResult = reflectionTrigger([other(1), refuted(2), throwingTags, other(5), throwingSeq]);
  assert.equal(getterResult.need, true);
  assert.deepEqual(getterResult.reasons.map((r) => r.seq), [2]);
  assert.ok(getterResult.problems.some((p) => p.seq === 4 && p.why === 'bad-event'));
  assert.ok(getterResult.problems.some((p) => p.seq === null && p.why === 'bad-seq'));
  assert.deepEqual(classifyMaterial(throwingTags), null);
  const trickyTags = []; Object.defineProperty(trickyTags, 'includes', { value: () => { throw new Error('boom'); } });
  assert.equal(reflectionTrigger([event(1, { type: 'revise', tags: trickyTags })]).problems.length, 0);
});

test('撤销 Proxy 的 tags / events 不抛（r1 BLOCK）', () => {
  const p = Proxy.revocable([], {});
  p.revoke();
  assert.doesNotThrow(() => reflectionTrigger([{ seq: 1, type: 'revise', tags: p.proxy }]));
  assert.equal(reflectionTrigger([{ seq: 1, type: 'revise', tags: p.proxy }]).need, false);
  assert.doesNotThrow(() => classifyMaterial({ seq: 1, type: 'revise', tags: p.proxy }));
  assert.deepEqual(classifyMaterial({ seq: 1, type: 'revise', tags: p.proxy }), { kind: 'revise', heavy: false });
  assert.doesNotThrow(() => reflectionTrigger([{ seq: 2, tags: p.proxy }]));
  const q = Proxy.revocable([], {});
  q.revoke();
  assert.doesNotThrow(() => reflectionTrigger([event(1, { type: 'revise', tags: ['refined'] }), event(2, { type: 'think', action: 'think', source: { kind: 'her' }, tags: q.proxy })]));
});

test('参数非法抛 E_BAD_ARGUMENT', () => {
  expectBadArgument(() => reflectionTrigger('nope'), 'events 非数组');
  expectBadArgument(() => reflectionTrigger(null), 'events null');
  expectBadArgument(() => reflectionMaterials({}), 'events 对象');
  expectBadArgument(() => reflectionTrigger([], null), 'options null');
  expectBadArgument(() => reflectionTrigger([], 2), 'options 数字');
  expectBadArgument(() => reflectionTrigger([], []), 'options 数组');
  for (const bad of [0, -1, 1.5, '2', NaN, Infinity]) {
    expectBadArgument(() => reflectionTrigger([], { lightThreshold: bad }), `lightThreshold=${String(bad)}`);
  }
  for (const bad of [-1, 1.5, '1', NaN, Infinity]) {
    expectBadArgument(() => reflectionTrigger([], { contextRadius: bad }), `contextRadius=${String(bad)}`);
  }
  expectBadArgument(() => reflectionMaterials([], { lightThreshold: 0 }), 'reflectionMaterials 也要校验');
});
