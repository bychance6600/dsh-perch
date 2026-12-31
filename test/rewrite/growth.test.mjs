import test from 'node:test';
import assert from 'node:assert/strict';

import { trajectoryFor, growthTrajectories, effectiveJudgmentOf } from '../../src/growth.js';

const TS = '2026-12-14T10:00:00+08:00';
function ev(seq, id, type, over = {}) {
  return { id, seq, ts: TS, type, body: `${type} ${id}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, refs: [], tags: [], ...over };
}
const judgment = (seq, id, over = {}) => ev(seq, id, 'judgment', { refs: ['m1'], tags: ['stance:adopted'], ...over });
const action = (seq, id, refs) => ev(seq, id, 'action-observed', { refs });
const outcome = (seq, id, refs) => ev(seq, id, 'outcome-observed', { refs });
const revision = (seq, id, refs, type = 'revision') => ev(seq, id, type, { refs });
function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('判断 → 行动 → 后果 → 修订：形状恰好，pending false，stance 取 stance:<x>', () => {
  const events = [judgment(1, 'j1'), action(2, 'a1', ['j1']), outcome(3, 'o1', ['j1']), revision(4, 'r1', ['j1'])];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual(t, {
    judgment: { id: 'j1', seq: 1, stance: 'adopted', refs: ['m1'] },
    actions: [{ id: 'a1', seq: 2 }], outcomes: [{ id: 'o1', seq: 3 }],
    revisions: [{ id: 'r1', seq: 4, verdict: null }], pending: false, problems: [],
  });
  assert.deepEqual(Object.keys(t).sort(), ['actions', 'judgment', 'outcomes', 'pending', 'problems', 'revisions']);
  assert.deepEqual(Object.keys(t.judgment).sort(), ['id', 'refs', 'seq', 'stance']);
  assert.deepEqual(Object.keys(t.actions[0]).sort(), ['id', 'seq']);
  assert.deepEqual(Object.keys(t.revisions[0]).sort(), ['id', 'seq', 'verdict']);
  assert.equal(trajectoryFor([judgment(1, 'j1', { tags: ['diary', 'stance:unsure', 'stance:adopted'] })], 'j1').judgment.stance, 'unsure');
  assert.equal(trajectoryFor([judgment(1, 'j1', { tags: ['stance:', 'stance:kept'] })], 'j1').judgment.stance, 'kept');
  assert.equal(trajectoryFor([judgment(1, 'j1', { tags: ['diary'] })], 'j1').judgment.stance, null);
  assert.equal(trajectoryFor([judgment(1, 'j1', { tags: 'stance:adopted' })], 'j1').judgment.stance, null);
  assert.deepEqual(trajectoryFor([judgment(1, 'j1', { refs: 'm1' })], 'j1').judgment.refs, []);
  const missing = judgment(1, 'j1');
  delete missing.refs;
  assert.deepEqual(trajectoryFor([missing], 'j1').judgment.refs, []);
});

test('后果必须由 refs 连到判断或它的行动；没连上的不算成长证据', () => {
  const events = [judgment(1, 'j1'), action(2, 'a1', ['j1']), outcome(3, 'o1', ['j1']), outcome(4, 'o2', ['a1']),
    outcome(5, 'o3', []), outcome(6, 'o4', ['x99']), outcome(7, 'o5', ['j2']), action(8, 'a2', ['j2'])];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual(t.outcomes, [{ id: 'o1', seq: 3 }, { id: 'o2', seq: 4 }]);
  assert.deepEqual(t.actions, [{ id: 'a1', seq: 2 }]);
  assert.deepEqual(t.problems, []);
  assert.equal(t.pending, false);
});

test('只有判断（或判断+行动）没有后果与修订 → pending true；有修订即 false', () => {
  const alone = trajectoryFor([judgment(1, 'j1')], 'j1');
  assert.equal(alone.pending, true);
  for (const k of ['actions', 'outcomes', 'revisions']) assert.deepEqual(alone[k], []);
  assert.equal(trajectoryFor([judgment(1, 'j1'), action(2, 'a1', ['j1'])], 'j1').pending, true);
  assert.equal(trajectoryFor([judgment(1, 'j1'), revision(2, 'r1', ['j1'])], 'j1').pending, false);
});

test('乱序输入按 seq 升序（同 seq 保持输入顺序）；judgment-revised 也算 revisions', () => {
  const events = [revision(9, 'r9', ['j1']), outcome(7, 'o7', ['a2']), action(6, 'a6', ['j1']),
    outcome(3, 'o3', ['j1']), judgment(1, 'j1'), action(2, 'a2', ['j1']), action(5, 'a5', ['j1']),
    outcome(4, 'o4', ['j1']), revision(8, 'r8', ['j1']), action(5, 'a5b', ['j1']),
    revision(2, 'r-rev', ['j1'], 'judgment-revised'), revision(10, 'r-other', ['j2'], 'judgment-revised'),
    ev(11, 'revise-not', 'revise', { refs: ['j1'] })];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual(t.actions, [{ id: 'a2', seq: 2 }, { id: 'a5', seq: 5 }, { id: 'a5b', seq: 5 }, { id: 'a6', seq: 6 }]);
  assert.deepEqual(t.outcomes, [{ id: 'o3', seq: 3 }, { id: 'o4', seq: 4 }, { id: 'o7', seq: 7 }]);
  assert.deepEqual(t.revisions, [{ id: 'r-rev', seq: 2, verdict: null }, { id: 'r8', seq: 8, verdict: null }, { id: 'r9', seq: 9, verdict: null }]);
  assert.equal(t.pending, false);
  assert.deepEqual(t.problems, []);
});

test('judgmentId 不存在/非字符串 → null；growthTrajectories 按 seq 升序、同 seq 输入顺序', () => {
  const events = [judgment(3, 'j3'), judgment(1, 'j1'), judgment(2, 'j2'), action(4, 'a1', ['j1'])];
  for (const bad of ['nope', '', 123, null, undefined, {}, []]) assert.equal(trajectoryFor(events, bad), null);
  const all = growthTrajectories(events);
  assert.deepEqual(all.items.map((t) => t.judgment.id), ['j1', 'j2', 'j3']);
  assert.deepEqual(all.items[0].actions, [{ id: 'a1', seq: 4 }]);
  assert.deepEqual(all.problems, []);
  const same = growthTrajectories([judgment(2, 'jb'), judgment(2, 'ja'), judgment(1, 'jz')]);
  assert.deepEqual(same.items.map((t) => t.judgment.id), ['jz', 'jb', 'ja']);
});

test('无分数/成长分键（递归扫）；深冻结入参不抛、两次一致、refs 是拷贝', () => {
  const events = deepFreeze([judgment(1, 'j1', { refs: ['m1', 'm2'] }), action(2, 'a1', ['j1']),
    outcome(3, 'o1', ['a1']), revision(4, 'r1', ['j1']), revision(5, 'r2', ['j1'], 'judgment-revised')]);
  const snapshot = JSON.stringify(events);
  const t1 = trajectoryFor(events, 'j1');
  assert.deepEqual(t1, trajectoryFor(events, 'j1'));
  const g1 = growthTrajectories(events);
  assert.deepEqual(g1, growthTrajectories(events));
  assert.equal(JSON.stringify(events), snapshot);
  const forbidden = /score|weight|confidence|count|total|sum|rank/i;
  const keys = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) { keys.push(key); walk(value[key]); }
  };
  walk(t1); walk(g1);
  assert.ok(keys.length > 0);
  for (const key of keys) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
  assert.notEqual(t1.judgment.refs, events[0].refs);
  t1.judgment.refs.push('mutated');
  assert.deepEqual(events[0].refs, ['m1', 'm2']);
});

test('稀疏 / 非数组 / 非普通对象 / 撤销 Proxy → 不抛、跳过；null 原型照常认', () => {
  const nullProto = Object.assign(Object.create(null), judgment(3, 'j3'));
  const sparse = new Array(7);
  sparse[1] = judgment(5, 'j5'); sparse[4] = null; sparse[5] = 'x'; sparse[6] = nullProto;
  assert.equal(trajectoryFor(sparse, 'j3').judgment.seq, 3);
  assert.equal(trajectoryFor(sparse, 'j5').judgment.seq, 5);
  assert.deepEqual(growthTrajectories(sparse).items.map((t) => t.judgment.id).sort(), ['j3', 'j5']);
  class Thing {}
  const classy = Object.assign(new Thing(), judgment(1, 'jc'));
  const dead = Proxy.revocable([], {}); dead.revoke();
  const inner = Proxy.revocable({}, {}); inner.revoke();
  assert.equal(trajectoryFor(dead.proxy, 'j1'), null);
  assert.deepEqual(growthTrajectories(dead.proxy), { items: [], problems: [] });
  assert.equal(trajectoryFor([inner.proxy], 'j1'), null);
  assert.deepEqual(growthTrajectories([inner.proxy]), { items: [], problems: [] });
  for (const bad of [null, undefined, 'x', 7, {}, [null, 'x'], [classy]]) {
    assert.deepEqual(growthTrajectories(bad).items, []);
    assert.equal(trajectoryFor(bad, 'j1'), null);
  }
});

test('getter 抛错 → 进 problems 不抛', () => {
  const t = trajectoryFor([boom(judgment(1, 'j1'), 'tags', 'tags 炸了'), boom(action(2, 'a1', ['j1']), 'refs', 'refs 炸了'),
    boom(outcome(3, 'o1', ['j1']), 'seq', 'seq 炸了'), boom(revision(4, 'r1', ['j1']), 'id', 'id 炸了')], 'j1');
  assert.deepEqual([t.actions, t.outcomes, t.revisions], [[], [], []]);
  assert.equal(t.judgment.stance, null);
  assert.equal(t.pending, true);
  assert.deepEqual(t.problems.map((p) => p.seq), [1, 2, undefined, 4]);
  for (const p of t.problems) { assert.deepEqual(Object.keys(p).sort(), ['seq', 'why']); assert.equal(typeof p.why, 'string'); }
  const whys = t.problems.map((p) => p.why).join(' | ');
  for (const msg of ['tags 炸了', 'refs 炸了', 'seq 炸了', 'id 炸了']) assert.ok(whys.includes(msg), msg);
  assert.equal(trajectoryFor([boom(judgment(6, 'j6'), 'type', 'type 炸了')], 'j6'), null);
});

test('坏条目 / 数组索引 getter 抛错 → 进 problems 不抛', () => {
  const events = [judgment(1, 'j1'), action(2, 'a-bad-refs', 'j1'), action(3, 'a-mixed', ['j1', 7]),
    action(4, '', ['j1']), outcome('x', 'o-bad-seq', ['j1']), { ...outcome(5, 'o-bad-id', ['j1']), id: null },
    revision(6, 'r-bad-refs', ['j1', null], 'judgment-revised'), 'raw', null];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual([t.actions, t.outcomes, t.revisions], [[], [], []]);
  assert.equal(t.pending, true);
  assert.equal(t.problems.length, 6);
  for (const p of t.problems) { assert.deepEqual(Object.keys(p).sort(), ['seq', 'why']); assert.ok(p.why.length > 0); }
  const g = growthTrajectories([{ ...judgment(1, 'j1'), id: 9 }, { ...judgment(2, 'j2'), seq: 'two' }, judgment(3, 'j3')]);
  assert.deepEqual(g.items.map((x) => x.judgment.id), ['j3']);
  assert.equal(g.problems.length, 2);
  const indexed = [judgment(1, 'j1')];
  Object.defineProperty(indexed, '1', { get() { throw new Error('entry getter failed'); } });
  const ti = trajectoryFor(indexed, 'j1');
  assert.equal(ti.problems.length, 1);
  assert.equal(ti.problems[0].seq, undefined);
  assert.ok(ti.problems[0].why.includes('entry getter failed'));
  const gi = growthTrajectories(indexed);
  assert.equal(gi.items.length, 1);
  assert.equal(gi.problems.length, 1);
  assert.ok(gi.problems[0].why.includes('entry getter failed'));
});

test('规范 revise（带 verdict）进入 revisions 并带 verdict；无 verdict 的 revise 不算修订', () => {
  const events = [judgment(1, 'j1'), ev(2, 'r-confirm', 'revise', { refs: ['j1'], tags: ['confirmed'] }),
    ev(3, 'r-refine', 'revise', { refs: ['j1'], tags: ['refined'] }), ev(4, 'r-refute', 'revise', { refs: ['j1'], tags: ['refuted'] }),
    ev(5, 'r-no-verdict', 'revise', { refs: ['j1'], tags: [] }), ev(6, 'r-other', 'revise', { refs: ['j2'], tags: ['refuted'] })];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual(t.revisions, [
    { id: 'r-confirm', seq: 2, verdict: 'confirmed' },
    { id: 'r-refine', seq: 3, verdict: 'refined' },
    { id: 'r-refute', seq: 4, verdict: 'refuted' },
  ]);
  assert.equal(t.pending, false);
  assert.deepEqual(t.problems, []);
});


test('未来/循环引用（目标 seq 不小于连线事件）不计入成长证据', () => {
  const events = [action(2, 'a-future', ['j1']), judgment(3, 'j1'), outcome(4, 'o-ok', ['j1']), action(5, 'a-late', ['j1']), outcome(2, 'o-future', ['a-late'])];
  const t = trajectoryFor(events, 'j1');
  assert.deepEqual(t.actions, [{ id: 'a-late', seq: 5 }]);
  assert.deepEqual(t.outcomes, [{ id: 'o-ok', seq: 4 }]);
  assert.deepEqual(t.revisions, []);
  assert.equal(t.pending, false);
});

test('P3 现行性：A→refined B→confirmed 保留 B；旧式修订只进轨迹；refuted 不可用', () => {
  const A = '原文 A：我喜欢咖啡';
  const B = '修订 B：我更喜欢茶';
  const base = [judgment(1, 'j1', { body: A })];
  const refined = ev(2, 'r-refine', 'revise', { body: B, tags: ['refined'], refs: ['j1'] });
  const confirmed = ev(3, 'r-confirm', 'revise', { body: '回头看仍成立', tags: ['confirmed'], refs: ['j1'] });
  const legacy = ev(4, 'r-legacy', 'revision', { body: '旧式修订', refs: ['j1'] });
  const legacyJr = ev(5, 'r-legacy-jr', 'judgment-revised', { body: '旧式复核', refs: ['j1'] });

  const effConfirmed = effectiveJudgmentOf([...base, refined, confirmed], 'j1');
  assert.equal(effConfirmed.verdict, 'confirmed');
  assert.equal(effConfirmed.current, true);
  assert.equal(effConfirmed.effectiveBody, B, 'confirmed 后现行正文仍是最近有效 refined 正文 B');
  assert.equal(effConfirmed.event.body, A, '原判断正文保留可查');

  const effLegacy = effectiveJudgmentOf([...base, refined, legacy, legacyJr], 'j1');
  assert.equal(effLegacy.verdict, 'refined');
  assert.equal(effLegacy.current, true);
  assert.equal(effLegacy.effectiveBody, B, '旧式修订不拉回原文 A');

  const tr = trajectoryFor([...base, refined, confirmed, legacy, legacyJr], 'j1');
  assert.deepEqual(tr.revisions.map((r) => [r.id, r.verdict]), [
    ['r-refine', 'refined'], ['r-confirm', 'confirmed'], ['r-legacy', null], ['r-legacy-jr', null],
  ], '所有修订（含旧式）仍在轨迹里可查');

  const onlyLegacy = effectiveJudgmentOf([...base, legacy], 'j1');
  assert.equal(onlyLegacy.verdict, null);
  assert.equal(onlyLegacy.current, true);
  assert.equal(onlyLegacy.effectiveBody, A, '只有旧式修订时沿用原文 A');

  const confirmedOnly = effectiveJudgmentOf([...base, confirmed], 'j1');
  assert.equal(confirmedOnly.verdict, 'confirmed');
  assert.equal(confirmedOnly.effectiveBody, A, '无 refined 时 confirmed 用原文 A');

  const refuted = effectiveJudgmentOf([...base, ev(2, 'r-refute', 'revise', { body: '作废', tags: ['refuted'], refs: ['j1'] })], 'j1');
  assert.equal(refuted.verdict, 'refuted');
  assert.equal(refuted.current, false, 'refuted 当前不可用');
});
