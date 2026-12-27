// D 后续修复 T-108（spec-growth-audit-fixes@1）：F1 主题簇规模上限 + F5 tooldefs refs 必填说明。
import test from 'node:test';
import assert from 'node:assert/strict';
import { integrationThemes, INTEGRATION_MAX_THEME_JUDGMENTS } from '../../src/integration.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { integrationStateThemes } from '../../src/integration.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';

let seq = 0;
const mk = (body) => ({ id: 'k' + (++seq), seq, ts: '2026-12-20T10:00:00Z', type: 'judgment', action: 'think', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, body, tags: ['stance:adopt'], refs: [] });
const group = (n) => { seq = 0; return Array.from({ length: n }, (_, i) => mk('咖啡心得第' + i + '条')); };

test('F1: 主题簇超过上限（>20）不再成簇；上限内（≤20）仍成簇；纯函数与增量同口径', () => {
  const over = group(INTEGRATION_MAX_THEME_JUDGMENTS + 1);
  assert.equal(integrationThemes(over).some((t) => t.judgments.length > INTEGRATION_MAX_THEME_JUDGMENTS), false, '21 条同主题不应成簇');
  const ixOver = createGrowthIndex(over);
  assert.deepEqual(integrationStateThemes(ixOver), integrationThemes(over, { effs: ixOver.effList }), '超上限：增量=纯函数');

  const at = group(INTEGRATION_MAX_THEME_JUDGMENTS);
  const themes = integrationThemes(at);
  assert.ok(themes.some((t) => t.judgments.length === INTEGRATION_MAX_THEME_JUDGMENTS), '20 条应成簇');
  const ixAt = createGrowthIndex(at);
  assert.deepEqual(integrationStateThemes(ixAt), integrationThemes(at, { effs: ixAt.effList }), '上限内：增量=纯函数');
});

test('F5: perch_remember 的说明写明 self / revise 必须带非空 refs', () => {
  const d = TOOL_DEFINITIONS.find((x) => x.name === 'perch_remember');
  assert.ok(d, 'perch_remember 工具定义存在');
  assert.match(d.description, /自述（必须带非空 refs）/);
  assert.match(d.description, /改口（必须带非空 refs）/);
});

test('F1b: Intl.Segmenter 分词 + 高频词上限20 + 共享≥3 词成簇', () => {
  const evs = ['咖啡 晚上 睡不着 早上 清醒', '咖啡 晚上 睡不着 下午 犯困', '咖啡 早上 清醒 下午 犯困'].map((b) => mk(b));
  const th = integrationThemes(evs);
  assert.ok(th.some((x) => x.judgments.length === 3), '共享 咖啡/晚上/睡不着 等 ≥3 词应成一簇');
  const ix = createGrowthIndex(evs);
  assert.deepEqual(integrationStateThemes(ix), th, '新算法增量=纯函数');
});

test('F1c: >20 的连通分量用 Segmenter 拆成 3 个 7 条小簇（共享≥3词才连）', () => {
  const mkMany = (n, words) => Array.from({length: n}, (_,i) => mk('共同 ' + words + ' 第' + i + '回'));
  const evs = [ ...mkMany(7,'咖啡 晚上 睡不着 清晨 清醒 早起'), ...mkMany(7,'茶水 下午 犯困 安静 放松 疲倦'), ...mkMany(7,'草莓 西瓜 葡萄 香甜 夏天 冰镇') ];
  const th = integrationThemes(evs);
  assert.equal(th.length, 3, '应拆成 3 个主题簇');
  assert.deepEqual(th.map(x => x.judgments.length).sort((a,b)=>a-b), [7,7,7]);
  const ix = createGrowthIndex(evs);
  assert.deepEqual(integrationStateThemes(ix), th, '拆分后增量=纯函数');
});
