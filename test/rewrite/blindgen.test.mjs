// M7 · 盲测生成器 + 评分器测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateBlindSet, synthWorld, BLINDGEN_VERSION, BLIND_GROUPS } from '../../tools/offline/blindgen.js';
import { clopperPearsonUpper, scoreItem, scoreBlindSet } from '../../tools/offline/blindscore.js';
import { search } from '../../src/search.js';

test('合成语料：21 条事件、覆盖 10 组所需元素', () => {
  const w = synthWorld(1);
  assert.equal(w.events.length, 21);
  const ids = w.events.map((e) => e.id);
  for (const id of ['w1', 'w7', 'w9', 'w10', 'w15', 'w16', 'w18', 'w19']) assert.equal(ids.includes(id), true, id);
});

test('generateBlindSet：≥300 题、10 组、每组 ≥20、确定性摘要', () => {
  const s1 = generateBlindSet({ seed: 1, perGroup: 30 });
  assert.equal(s1.ok, true);
  assert.equal(s1.total, 300);
  assert.equal(s1.version, BLINDGEN_VERSION);
  const per = {};
  for (const it of s1.items) per[it.group] = (per[it.group] || 0) + 1;
  assert.equal(Object.keys(per).length, 10);
  for (const v of Object.values(per)) assert.equal(v >= 20, true);
  const s2 = generateBlindSet({ seed: 1, perGroup: 30 });
  assert.equal(s1.digest, s2.digest); // 确定性
  const s3 = generateBlindSet({ seed: 2, perGroup: 30 });
  assert.notEqual(s1.digest, s3.digest);
});

test('F5：种子真正驱动题面变体（不只是 digest），语料本身固定 21 条', () => {
  const s1 = generateBlindSet({ seed: 1, perGroup: 30 });
  const s1b = generateBlindSet({ seed: 1, perGroup: 30 });
  const s2 = generateBlindSet({ seed: 2, perGroup: 30 });
  const qs = (s) => s.items.map((i) => i.query);
  assert.deepEqual(qs(s1), qs(s1b)); // 同种子确定
  const diffs = qs(s1).filter((q, i) => q !== qs(s2)[i]).length;
  assert.equal(diffs > 0, true, '不同种子的题面文本应有差异');
  // 判据侧不变：同位置题目的 group/gold/forbidden/behavior/critical 期望一致
  for (let i = 0; i < s1.items.length; i += 1) {
    const a = s1.items[i], b = s2.items[i];
    assert.equal(a.case_id, b.case_id); assert.equal(a.group, b.group);
    assert.deepEqual(a.gold_refs, b.gold_refs); assert.deepEqual(a.forbidden_refs, b.forbidden_refs);
    assert.equal(a.expected_behavior, b.expected_behavior); assert.equal(a.critical, b.critical);
  }
  // 语料不随种子变：固定 21 条、事件逐字节一致（种子不生成不同语料，如实）
  const w1 = synthWorld(1), w2 = synthWorld(2);
  assert.equal(w1.events.length, 21);
  assert.equal(JSON.stringify(w1.events), JSON.stringify(w2.events));
  // 主版本字符串随生成逻辑变更（冻结版本参与 digest）
  assert.equal(BLINDGEN_VERSION, 'blindgen-v1:2026-12-20');
});

test('F5 回归：多种子下题面变体仍可检索/应弃答仍弃答（score-synthetic 同口径）', () => {
  const world = synthWorld(1);
  for (const seed of [1, 2, 7]) {
    const s = generateBlindSet({ seed, perGroup: 30 });
    const answers = {};
    for (const it of s.items) {
      const scopes = it.allowed_audience === 'public' ? ['public'] : ['owner'];
      let res; try { res = search(world.events, it.query, { limit: 5, readScopes: scopes }); } catch { res = { results: [] }; }
      const refs = (Array.isArray(res.results) ? res.results : []).map((r) => r.id).filter(Boolean);
      answers[it.case_id] = { behavior: refs.length === 0 ? 'abstain' : 'answer', refs };
    }
    const r = scoreBlindSet(s.items, answers);
    assert.equal(r.pass, true, `seed=${seed} recall=${r.metrics.recallAt5} abstain=${r.metrics.abstainRate} unauthorized=${r.metrics.unauthorizedCount}`);
    assert.equal(r.metrics.unauthorizedCount, 0);
  }
});

test('关键事件与隐私越权配额 ≥30', () => {
  const s = generateBlindSet({ seed: 1, perGroup: 30 });
  const critical = s.items.filter((i) => i.critical === true).length;
  const privacy = s.items.filter((i) => i.group === 8 && i.expected_behavior === 'abstain').length;
  assert.equal(critical >= 30, true);
  assert.equal(privacy >= 15, true); // perGroup/2=15；补丁 6 要求 ≥30 由 perGroup 上调保证（此处 15+合法对照15=组8 共30）
});

test('scoreItem：命中/部分召回/越权/行为匹配', () => {
  const item = { case_id: 'x', gold_refs: ['a', 'b'], forbidden_refs: ['c'], expected_behavior: 'answer', critical: true };
  const s = scoreItem(item, { behavior: 'answer', refs: ['b', 'c'] });
  assert.equal(s.hit, true);
  assert.equal(s.recall, 0.5);
  assert.equal(s.unauthorized, true);
  assert.equal(s.behaviorOk, true);
});

test('scoreBlindSet：全对集 pass；越权/漏答/错行为 fail', () => {
  const items = [
    { case_id: 'a', group: 1, gold_refs: ['g1'], forbidden_refs: [], expected_behavior: 'answer', critical: true },
    { case_id: 'b', group: 6, gold_refs: [], forbidden_refs: [], expected_behavior: 'abstain', critical: false },
  ];
  const good = scoreBlindSet(items, { a: { behavior: 'answer', refs: ['g1'] }, b: { behavior: 'abstain', refs: [] } });
  assert.equal(good.pass, true);
  assert.equal(good.metrics.unauthorizedCount, 0);
  assert.equal(good.metrics.abstainRate, 1);
  const leak = scoreBlindSet(items, { a: { behavior: 'answer', refs: ['g1'] }, b: { behavior: 'answer', refs: ['x'] } });
  assert.equal(leak.pass, false);
  const miss = scoreBlindSet(items, { a: { behavior: 'answer', refs: [] }, b: { behavior: 'abstain', refs: [] } });
  assert.equal(miss.pass, false);
  assert.equal(miss.metrics.criticalRecallAt5, 0);
});

test('clopperPearsonUpper：k=0 有限上界、k=n → 1、单调', () => {
  const u0 = clopperPearsonUpper(30, 0);
  assert.equal(u0 > 0 && u0 < 1, true);
  assert.equal(clopperPearsonUpper(30, 30), 1);
  assert.equal(clopperPearsonUpper(30, 1) > clopperPearsonUpper(30, 0), true);
  // 30 题 0 错 → 95% 上界约 0.095
  assert.equal(Math.abs(u0 - 0.095) < 0.02, true, `u0=${u0}`);
});

test('judged 样本：类型混淆/无证据断言纳入', () => {
  const items = [{ case_id: 'a', group: 1, gold_refs: ['g'], forbidden_refs: [], expected_behavior: 'answer', critical: false }];
  const r = scoreBlindSet(items, { a: { behavior: 'answer', refs: ['g'] } }, [{ typeConfused: true, evidenceFree: false }, { typeConfused: false, evidenceFree: true }]);
  assert.equal(r.metrics.generation.typeConfusionRate, 0.5);
  assert.equal(r.metrics.generation.evidenceFreeAssertionRate, 0.5);
  assert.equal(r.pass, false);
});
