import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EXTERNAL_KINDS, ADOPT_TAG, CORRECTION_POSTURES,
  canBeAbsorbed, absorptionState, correctionPlan,
} from '../../src/absorb.js';

const TS = '2026-12-15T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const OTHER = { kind: 'other', person_id: null };
const OWNER = { kind: 'owner', person_id: 'u1' };
const INVALID = { status: 'invalid', by: null, stance: null, problems: [] };
const NOT_ABSORBED = { status: 'not-absorbed', by: null, stance: null, problems: [] };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') { for (const key of Object.keys(value)) deepFreeze(value[key]); Object.freeze(value); }
  return value;
}

function material(seq = 1, id = 'm1', over = {}) {
  return { id, seq, ts: TS, type: 'see', action: 'see', body: '画眉是一种鸟',
    source: OTHER, audience: { kind: 'owner', id: null }, refs: [], tags: [], ...over };
}

function judgment(seq = 2, id = 'j1', over = {}) {
  return { id, seq, type: 'judgment', body: '她说得有道理', source: HER,
    audience: { kind: 'owner', id: null }, refs: ['m1'],
    tags: ['stance:adopted', 'model-judgment', 'model:x', 'model-version:v1'], ...over };
}

function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

test('常量：EXTERNAL_KINDS / ADOPT_TAG / CORRECTION_POSTURES 原样且冻结', () => {
  assert.deepEqual(EXTERNAL_KINDS, ['other', 'world', 'system']);
  assert.ok(Object.isFrozen(EXTERNAL_KINDS));
  assert.equal(ADOPT_TAG, 'stance:adopted');
  assert.deepEqual(CORRECTION_POSTURES, [
    '她拒的是自主性，不是事实',
    '不换内容，换来源：指回原文让她自己重读',
    '感受全给她，前提一分别让',
    '说一次就停',
    '设计台阶，不是设计证明',
    '路由到可判定的子问题',
  ]);
  assert.equal(CORRECTION_POSTURES.length, 6);
  assert.ok(Object.isFrozen(CORRECTION_POSTURES));
});

test('canBeAbsorbed：外部来源 + 非空 id/body → true；her / 空 body / 非对象 → false', () => {
  assert.equal(canBeAbsorbed(material()), true);
  for (const kind of ['world', 'system']) assert.equal(canBeAbsorbed(material(1, 'm1', { source: { kind, person_id: null } })), true);
  assert.equal(canBeAbsorbed(material(1, 'm1', { source: HER })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { source: OWNER })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { body: '' })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { body: '   ' })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { id: '' })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { id: '   ' })), false);
  assert.equal(canBeAbsorbed(material(1, 'm1', { source: null })), false);
  for (const bad of [null, undefined, 'x', 7, [], () => {}, new (class Thing {})()]) assert.equal(canBeAbsorbed(bad), false);
  assert.equal(canBeAbsorbed(Object.assign(Object.create(null), material())), true);
});

test('absorptionState：外部材料 + 后面 her judgment（stance:adopted + refs 指回）→ absorbed', () => {
  const out = absorptionState([material(), judgment()], 'm1');
  assert.deepEqual(out, { status: 'absorbed', by: 'j1', stance: 'adopted', problems: [] });
  assert.deepEqual(Object.keys(out).sort(), ['by', 'problems', 'stance', 'status']);
});

test('absorptionState：owner / 别的 stance / 更早或同 seq / refs 不含材料 → not-absorbed', () => {
  const cases = [
    [material(), judgment(2, 'j-owner', { source: OWNER })],
    [material(), judgment(2, 'j-world', { source: { kind: 'world', person_id: null } })],
    [material(), judgment(2, 'j-doubt', { tags: ['stance:held-with-doubt'] })],
    [material(), judgment(0, 'j-early')],
    [material(), judgment(1, 'j-same-seq')],
    [material(), judgment(2, 'j-norefs', { refs: [] })],
    [material(), judgment(2, 'j-other-ref', { refs: ['m9'] })],
    [material(), judgment(2, 'j-refs-str', { refs: 'm1' })],
    [material(), judgment(2, 'j-refs-mixed', { refs: ['m1', 7] })],
    [material(), judgment(2, 'j-utterance', { type: 'utterance' })],
    [material(), { id: 'j-notags', seq: 2, type: 'judgment', body: 'x', source: HER, refs: ['m1'] }],
  ];
  for (const events of cases) assert.deepEqual(absorptionState(events, 'm1'), NOT_ABSORBED);
});

test('absorptionState：materialId 不存在 / 非字符串 / 材料非外部或空 body → invalid', () => {
  assert.deepEqual(absorptionState([material(), judgment()], 'nope'), INVALID);
  for (const bad of [null, undefined, 7, ['m1'], { id: 'm1' }]) {
    assert.deepEqual(absorptionState([material(), judgment()], bad), INVALID);
  }
  assert.deepEqual(absorptionState([material(1, 'm1', { source: HER }), judgment()], 'm1'), INVALID);
  assert.deepEqual(absorptionState([material(1, 'm1', { body: '' }), judgment()], 'm1'), INVALID);
  assert.deepEqual(absorptionState([material(1, 'm1', { id: '' })], 'm1'), INVALID);
  assert.deepEqual(absorptionState(null, 'm1'), INVALID);
  assert.deepEqual(absorptionState(new Array(3), 'm1'), INVALID);
});

test('absorptionState：多条 her judgment 指回同一材料 → 取最早一条 by，不重复算', () => {
  const out = absorptionState([
    material(1, 'm1'), judgment(4, 'j-late'), judgment(2, 'j-early'), judgment(6, 'j-later'),
  ], 'm1');
  assert.deepEqual(out, { status: 'absorbed', by: 'j-early', stance: 'adopted', problems: [] });
  const tie = absorptionState([material(1, 'm1'), judgment(2, 'j-a'), judgment(2, 'j-b')], 'm1');
  assert.equal(tie.by, 'j-a');
  const mixed = absorptionState([
    material(), judgment(2, 'j-mixed', { tags: ['x', 'stance:adopted'], refs: ['m0', 'm1', 'm9'] }),
  ], 'm1');
  assert.deepEqual(mixed, { status: 'absorbed', by: 'j-mixed', stance: 'adopted', problems: [] });
});

test('correctionPlan：mode 恒 point-back；refs 拷贝；subject 路由子问题；postures 6 条拷贝', () => {
  const out = correctionPlan({ originalRefs: ['m1'], subject: '画眉', repeatCount: 0 });
  assert.equal(out.mode, 'point-back');
  assert.deepEqual(out.originalRefs, ['m1']);
  assert.equal(out.repeat, 'once');
  assert.equal(out.subquestion, '那条材料说的是画眉吗');
  assert.deepEqual(out.postures, CORRECTION_POSTURES);
  assert.equal(out.postures.length, 6);
  assert.notEqual(out.postures, CORRECTION_POSTURES);
  out.postures.push('改了');
  out.originalRefs.push('m2');
  assert.equal(CORRECTION_POSTURES.length, 6);
  assert.equal(CORRECTION_POSTURES[0], '她拒的是自主性，不是事实');
  const refs = ['m1'];
  const out2 = correctionPlan({ originalRefs: refs, subject: '画眉' });
  out2.originalRefs.push('m9');
  assert.deepEqual(refs, ['m1']);
  assert.equal(correctionPlan({ claim: '主人断言：你在学舌' }).mode, 'point-back');
});

test('correctionPlan：repeatCount >0 有限数 → stop；subject 空 → null；refs 非数组 → []；空参', () => {
  assert.equal(correctionPlan({ repeatCount: 1 }).repeat, 'stop');
  assert.equal(correctionPlan({ repeatCount: 2 }).repeat, 'stop');
  assert.equal(correctionPlan({ repeatCount: 0.5 }).repeat, 'stop');
  assert.equal(correctionPlan({ repeatCount: -1 }).repeat, 'once');
  assert.equal(correctionPlan({ repeatCount: NaN }).repeat, 'once');
  assert.equal(correctionPlan({ repeatCount: Infinity }).repeat, 'once');
  assert.equal(correctionPlan({ repeatCount: '1' }).repeat, 'once');
  assert.equal(correctionPlan({ subject: '' }).subquestion, null);
  assert.equal(correctionPlan({ subject: '   ' }).subquestion, null);
  assert.equal(correctionPlan({ subject: 7 }).subquestion, null);
  assert.deepEqual(correctionPlan({ originalRefs: 'm1' }).originalRefs, []);
  assert.deepEqual(correctionPlan({ originalRefs: ['m1', 7] }).originalRefs, []);
  const out = correctionPlan();
  assert.equal(out.mode, 'point-back');
  assert.equal(out.repeat, 'once');
  assert.equal(out.subquestion, null);
  assert.deepEqual(out.originalRefs, []);
  assert.deepEqual(out.postures, CORRECTION_POSTURES);
  assert.deepEqual(Object.keys(out).sort(), ['mode', 'originalRefs', 'postures', 'repeat', 'subquestion']);
  assert.equal(correctionPlan(null).mode, 'point-back');
  assert.equal(correctionPlan({ claim: 'x', subject: '画眉', repeatCount: 1 }).mode, 'point-back');
});

test('纯函数：深冻结入参不抛、两次一致、不改入参；结果无分数/权重键', () => {
  const events = deepFreeze([material(), judgment()]);
  const snapshot = JSON.stringify(events);
  const a = absorptionState(events, 'm1');
  const b = absorptionState(events, 'm1');
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(events), snapshot);
  const opts = deepFreeze({ claim: '你在学舌', originalRefs: ['m1'], subject: '画眉', repeatCount: 0 });
  const optSnapshot = JSON.stringify(opts);
  const p1 = correctionPlan(opts);
  const p2 = correctionPlan(opts);
  assert.deepEqual(p1, p2);
  assert.equal(JSON.stringify(opts), optSnapshot);
  const forbidden = /score|weight|confidence|count|total|sum|rank/i;
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) { seen.push(key); walk(value[key]); }
  };
  walk(a); walk(p1);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
});

test('稀疏数组 / null / 原始值 / 非数组输入 → 不抛', () => {
  const sparse = [];
  sparse[0] = material(1, 'm1');
  sparse[3] = judgment(2, 'j1');
  assert.deepEqual(absorptionState(sparse, 'm1'), { status: 'absorbed', by: 'j1', stance: 'adopted', problems: [] });
  for (const bad of [null, undefined, 'x', 7, {}, [], [null, 'x', 42]]) {
    assert.doesNotThrow(() => absorptionState(bad, 'm1'));
    assert.doesNotThrow(() => correctionPlan(bad));
  }
  assert.doesNotThrow(() => canBeAbsorbed(null));
});

test('getter 抛错 → absorptionState 记 problems 不抛；canBeAbsorbed / correctionPlan 安全默认', () => {
  const out = absorptionState([boom(material(), 'body', 'body 炸了'), judgment()], 'm1');
  assert.equal(out.status, 'invalid');
  assert.equal(out.problems.length, 1);
  assert.equal(out.problems[0].seq, 1);
  assert.ok(out.problems[0].why.includes('body 炸了'));
  const out2 = absorptionState([material(), boom(judgment(), 'tags', 'tags 炸了')], 'm1');
  assert.equal(out2.status, 'not-absorbed');
  assert.equal(out2.problems.length, 1);
  assert.equal(out2.problems[0].seq, 2);
  assert.ok(out2.problems[0].why.includes('tags 炸了'));
  const out3 = absorptionState([material(), boom(judgment(), 'source', 'source 炸了')], 'm1');
  assert.equal(out3.status, 'not-absorbed');
  assert.equal(out3.problems.length, 1);
  assert.equal(canBeAbsorbed(boom(material(), 'source', 'source 炸了')), false);
  assert.equal(canBeAbsorbed(boom(material(), 'body', 'body 炸了')), false);
  assert.equal(canBeAbsorbed(boom(material(), 'id', 'id 炸了')), false);
  const opts = {};
  Object.defineProperty(opts, 'subject', { get() { throw new Error('subject 炸了'); }, enumerable: true });
  Object.defineProperty(opts, 'originalRefs', { get() { throw new Error('refs 炸了'); }, enumerable: true });
  Object.defineProperty(opts, 'repeatCount', { get() { throw new Error('repeat 炸了'); }, enumerable: true });
  const plan = correctionPlan(opts);
  assert.equal(plan.mode, 'point-back');
  assert.deepEqual(plan.originalRefs, []);
  assert.equal(plan.repeat, 'once');
  assert.equal(plan.subquestion, null);
  assert.deepEqual(plan.postures, CORRECTION_POSTURES);
});

test('数组索引 getter 抛错 → problems 记一条且不抛', () => {
  const events = [];
  Object.defineProperty(events, '0', { get() { throw new Error('entry getter failed'); } });
  const out = absorptionState(events, 'm1');
  assert.equal(out.status, 'invalid');
  assert.equal(out.problems.length, 1);
  assert.equal(out.problems[0].seq, undefined);
  assert.ok(out.problems[0].why.includes('entry getter failed'));
});

test('撤销 Proxy：不抛；canBeAbsorbed 返回 false；absorptionState / correctionPlan 返回安全结构', () => {
  const { proxy: eventsProxy, revoke: revokeEvents } = Proxy.revocable([material(), judgment()], {});
  revokeEvents();
  assert.doesNotThrow(() => absorptionState(eventsProxy, 'm1'));
  const out = absorptionState(eventsProxy, 'm1');
  assert.equal(out.status, 'invalid');
  assert.ok(Array.isArray(out.problems));
  const { proxy: eventProxy, revoke: revokeEvent } = Proxy.revocable(material(), {});
  revokeEvent();
  assert.equal(canBeAbsorbed(eventProxy), false);
  assert.equal(absorptionState([eventProxy, judgment()], 'm1').status, 'invalid');
  const { proxy: optsProxy, revoke: revokeOpts } = Proxy.revocable(
    { originalRefs: ['m1'], subject: '画眉', repeatCount: 1 }, {},
  );
  revokeOpts();
  const plan = correctionPlan(optsProxy);
  assert.equal(plan.mode, 'point-back');
  assert.equal(plan.repeat, 'once');
  assert.equal(plan.subquestion, null);
  assert.deepEqual(plan.originalRefs, []);
  assert.deepEqual(plan.postures, CORRECTION_POSTURES);
});
