import test from 'node:test';
import assert from 'node:assert/strict';

import { search } from '../../src/search.js';
import { EXACT_BONUS } from '../../src/recall.js';
import { parseQuery } from '../../src/query.js';

const TS = '2026-12-14T10:00:00+08:00';

function ev(seq, body, over = {}) {
  return { seq, id: `e${seq}`, ts: TS, body, tags: [], ...over };
}

// 前提：拆否定后 positive 只剩 1 字（单字 bigram 与多字文档永不相交），这是回查分支的触发条件。
test('前提：身份否定句拆否定后 positive 只剩单字', () => {
  const parsed = parseQuery('你不是助手');
  assert.equal(parsed.positive, '你');
  assert.equal(parsed.negated, '助手');
});

test('否定句原文精确引用：positive 的 L0 误空时回查原始 query，原文事件命中且置顶', () => {
  const events = [
    ev(1, '你不是助手。你是会记住我的人。'),
    ev(2, '助手说今天下雨'),
    ev(3, '今天天气不错'),
    ev(4, '你今天去了哪里'),
  ];
  const out = search(events, '你不是助手');
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.guesses, []);
  assert.equal(out.results[0].id, 'e1');
  assert.equal(out.results[0].layer, 'L0');
  assert.ok(out.results[0].score >= EXACT_BONUS, '原文引用应带 EXACT_BONUS');
  // 命中原文的那条置顶且跳过否定过滤（否定词是原文的一部分，与 M10 同义）；
  // 其余只含「助手」的非精确文档即便留在尾部也只是普通低分命中，不得吃 EXACT_BONUS（见下条）。
  for (const hit of out.results.slice(1)) {
    assert.ok(hit.score < EXACT_BONUS, '非原文引用命中不得带 EXACT_BONUS');
  }
});

test('前提：句首否定标记整句成否定片段时，拆否定后 positive 为空', () => {
  const parsed = parseQuery('不是兔子啃骨头');
  assert.equal(parsed.positive, '');
  assert.equal(parsed.negated, '兔子啃骨头');
});

test('整句被否定挖空（positive 为空）的原文精确引用：回查原始 query，原文事件命中且置顶', () => {
  const events = [
    ev(1, '今天天气不错'),
    ev(2, '她说过：不是兔子啃骨头，是别的事。'),
    ev(3, '兔子啃骨头'),
  ];
  const out = search(events, '不是兔子啃骨头');
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.equal(out.results[0].id, 'e2');
  assert.equal(out.results[0].layer, 'L0');
  assert.ok(out.results[0].score >= EXACT_BONUS, '原文引用应带 EXACT_BONUS');
  // 原文引用时否定词是原文的一部分（与 M10 同义）：只有整段原文那条吃 EXACT_BONUS；
  // 只含否定段、不含整段原文的 e3 即便留在尾部也是低分，不吃 bonus。
  assert.equal(out.results.filter((hit) => hit.score >= EXACT_BONUS).length, 1);
  for (const hit of out.results.slice(1)) assert.ok(hit.score < EXACT_BONUS);
});

test('整句被否定挖空但无原文引用：部分 bigram 重叠不触发回查接管，照旧弃答', () => {
  const events = [ev(1, '兔子啃骨头'), ev(2, '今天天气不错')];
  const out = search(events, '不是兔子啃骨头');
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-match');
  assert.deepEqual(out.layersUsed, ['L0', 'L2']);
});

test('正部与否定片段都为空（只有否定标记本身）时不进 L0，层序照旧', () => {
  const events = [ev(1, '今天天气不错')];
  const out = search(events, '不是');
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-match');
  assert.deepEqual(out.layersUsed, ['L2']);
});

test('无原文引用时不误报：只含否定词/只与原始 query 部分 bigram 重叠的文档都不命中', () => {
  // 含否定段「助手」的文档，以前会被否定过滤剔除；回查后也不得借原文引用名义漏出。
  const near = [ev(1, '你是助手吗'), ev(2, '助手说今天下雨'), ev(3, '今天天气不错')];
  const outNear = search(near, '你不是助手');
  assert.deepEqual(outNear.results, []);
  assert.equal(outNear.abstained, true);
  assert.equal(outNear.reason, 'no-match');
  assert.deepEqual(outNear.layersUsed, ['L0', 'L2']);

  // 只与原始 query 有部分 bigram 重叠（「你不」）、既不含否定段也不含整段原文：不得因回查被当成命中。
  const partial = [ev(1, '你不说我也知道')];
  const outPartial = search(partial, '你不是助手');
  assert.deepEqual(outPartial.results, []);
  assert.equal(outPartial.abstained, true);
  assert.equal(outPartial.reason, 'no-match');
  assert.deepEqual(outPartial.layersUsed, ['L0', 'L2']);
});

test('既有否定过滤不变：positive 非空且命中的路径照旧剔除被否定段命中的文档', () => {
  const events = [ev(1, '兔子啃骨头'), ev(2, '兔子跳走了')];
  const out = search(events, '兔子不是骨头');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.results.map((r) => r.seq), [2]);
});

test('既有 L4 行为不变：「不是兔子」positive 为空，L0 不进入、照旧走 L4 换词', () => {
  const events = [ev(1, '今天不是晴天')];
  const seen = [];
  const out = search(events, '不是兔子', { expand: (q) => { seen.push(q); return ['晴天']; } });
  assert.deepEqual(seen, ['不是兔子']);
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.layersUsed, ['L4']);
  assert.deepEqual(out.results.map((r) => r.seq), [1]);
  assert.equal(out.results[0].layer, 'L4');
  assert.equal(out.results[0].viaTerm, '晴天');
  assert.deepEqual(out.guesses, []);
});

test('既有空结果路径不变：positive 命中全被否定过滤剔除时不拿原始 query 回补', () => {
  const events = [ev(1, '兔子啃骨头')];
  const out = search(events, '兔子不是骨头');
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-match');
  assert.deepEqual(out.layersUsed, ['L0', 'L2']);
});

test('回查只认整段原文：EXACT_BONUS 只属于原文事件，只含否定段的文档只是低分尾命中', () => {
  // e1 含整段原文；e2 只含否定词「助手」、不含整段原文；e3 与查询无关。
  // 走 M10 同义 exactTop：e1 置顶且是唯一 ≥ EXACT_BONUS 的命中；e2 若出现，分数远低于 e1 且不带 bonus。
  const events = [
    ev(1, '今天又想起：你不是助手。'),
    ev(2, '助手今天很忙'),
    ev(3, '今天天气不错'),
  ];
  const out = search(events, '你不是助手');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.equal(out.results[0].id, 'e1');
  assert.ok(out.results[0].score >= EXACT_BONUS);
  assert.equal(out.results.filter((hit) => hit.score >= EXACT_BONUS).length, 1, '只有整段原文吃 EXACT_BONUS');
  for (const hit of out.results.slice(1)) {
    assert.ok(hit.score < EXACT_BONUS);
  }
  assert.ok(!out.results.some((hit) => hit.id === 'e3'), '与查询无 bigram 重叠的文档不出现');
});
