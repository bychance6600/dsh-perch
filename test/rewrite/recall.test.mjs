import test from 'node:test';
import assert from 'node:assert/strict';

import { textBigrams, rankL0 } from '../../src/recall.js';
import { isPerchError } from '../../src/errors.js';

/** 手造一条形状合法的事件（字段齐、时间带时区；墓碑保留 body_hash）。 */
function make(over = {}) {
  return {
    seq: 1, id: 'e1', turn_id: 't1', type: 'utterance',
    ts: '2026-12-14T10:00:00.000Z', recorded_at: '2026-12-14T10:00:00.000Z',
    body: '正文', body_hash: 'h', refs: [], tags: [], fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
    inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action: 'say',
    ...over,
  };
}

const idf = (n, df) => Math.log(1 + (n - df + 0.5) / (df + 0.5));

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('textBigrams：中文按 Unicode 码点滑窗，1 字退化，空/非字符串 → []', () => {
  assert.deepEqual(textBigrams('今天天气'), ['今天', '天天', '天气']);
  assert.deepEqual(textBigrams('看𠀀𠀀'), ['看𠀀', '𠀀𠀀'], '代理对按 1 个码点');
  assert.deepEqual(textBigrams('甲'), ['甲']);
  assert.deepEqual(textBigrams('😀'), ['😀']);
  assert.deepEqual(textBigrams(''), []);
  assert.deepEqual(textBigrams(' \t\n '), []);
  assert.deepEqual(textBigrams(null), []);
  assert.deepEqual(textBigrams(undefined), []);
  assert.deepEqual(textBigrams(123), []);
  assert.deepEqual(textBigrams({}), []);
});

test('textBigrams：NFKC 全角→半角、转小写、空白折叠', () => {
  assert.deepEqual(
    textBigrams('Hello World'),
    ['he', 'el', 'll', 'lo', 'o ', ' w', 'wo', 'or', 'rl', 'ld'],
  );
  assert.deepEqual(textBigrams('ＡＢ　Ｃ'), ['ab', 'b ', ' c'], '全角字母与全角空格');
  assert.deepEqual(textBigrams('  甲\t\t乙\n丙  '), ['甲 ', ' 乙', '乙 ', ' 丙']);
});

test('rankL0：查一个词只命中含它的那条，score > 0', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '今天去公园散步' }),
    make({ seq: 2, id: 'e2', body: '晚上吃面条' }),
    make({ seq: 3, id: 'e3', body: '明天去公园骑车' }),
    make({ seq: 4, id: 'e4', body: '猫在窗台睡觉' }),
  ];
  const out = rankL0(events, '散步');
  assert.equal(out.layer, 'L0');
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.equal(out.results.length, 1);
  const [hit] = out.results;
  assert.equal(hit.id, 'e1');
  assert.equal(hit.seq, 1);
  assert.ok(hit.score > 0);
  assert.equal(hit.layer, 'L0');
  assert.equal(hit.ts, '2026-12-14T10:00:00.000Z');
});

test('rankL0：零重叠 → 空数组 + abstained + no-overlap，不补齐', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '今天去公园散步' }),
    make({ seq: 2, id: 'e2', body: '晚上吃面条' }),
    make({ seq: 3, id: 'e3', body: '明天去公园骑车' }),
    make({ seq: 4, id: 'e4', body: '猫在窗台睡觉' }),
  ];
  const out = rankL0(events, '量子力学');
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-overlap');
  assert.equal(rankL0(events, '量子力学', { limit: 4 }).results.length, 0, 'limit 再大也不补');
});

test('rankL0：空查询 / 只有空白 → empty-query；空查询优先于无候选', () => {
  const events = [make({ body: '今天去公园散步' })];
  for (const q of ['', '   ', '\t\n', null, undefined]) {
    const out = rankL0(events, q);
    assert.deepEqual(out.results, []);
    assert.equal(out.abstained, true);
    assert.equal(out.reason, 'empty-query', `query=${JSON.stringify(q)}`);
  }
  assert.equal(rankL0([], '').reason, 'empty-query');
});

test('rankL0：空 events / 全墓碑 / body 非字符串 → no-events', () => {
  const q = '散步';
  const empty = rankL0([], q);
  assert.deepEqual(empty.results, []);
  assert.equal(empty.abstained, true);
  assert.equal(empty.reason, 'no-events');
  const dead = [
    make({ id: 'd1', body: '', body_hash: 'h1' }),
    make({ id: 'd2', body: null }),
    make({ id: 'd3', body: 42 }),
  ];
  const out = rankL0(dead, q);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'no-events');
  assert.deepEqual(out.results, []);
});

test('rankL0：IDF —— 稀有 bigram 权重高于常见 bigram；查询 bigram 去重', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '苹果甜' }),
    make({ seq: 2, id: 'e2', body: '今天晴' }),
    make({ seq: 3, id: 'e3', body: '今天雨' }),
    make({ seq: 4, id: 'e4', body: '今天风' }),
    make({ seq: 5, id: 'e5', body: '今天雪' }),
  ];
  const rare = rankL0(events, '苹果');
  const common = rankL0(events, '今天');
  assert.equal(rare.results.length, 1);
  assert.equal(common.results.length, 4);
  assert.ok(rare.results[0].score > common.results[0].score);
  assert.ok(Math.abs(rare.results[0].score - idf(5, 1)) < 1e-12);
  assert.equal(common.results[0].score, idf(5, 4));
  assert.equal(rankL0(events, '苹果苹果').results[0].score, rare.results[0].score, '查询 bigram 去重');
});

test('rankL0：同分按 ts 降序（新的在前），ts 相同时 id 升序（普通比较）', () => {
  const sameBodyA = make({ id: 'a', body: '苹果', ts: '2026-12-14T10:00:00.000Z' });
  const sameBodyB = make({ id: 'b', body: '苹果', ts: '2026-12-15T10:00:00.000Z' });
  assert.deepEqual(
    rankL0([sameBodyA, sameBodyB], '苹果').results.map((r) => r.id),
    ['b', 'a'],
  );
  const ts = '2026-12-14T10:00:00.000Z';
  const out = rankL0([
    make({ id: 'a', body: '苹果', ts }),
    make({ id: 'A', body: '苹果', ts }),
  ], '苹果');
  assert.deepEqual(out.results.map((r) => r.id), ['A', 'a'], 'A < a 按码元，不是 localeCompare');
});

test('rankL0：坏时间排最后，ts 原样带上；坏时间同分仍按 id 升序', () => {
  const events = [
    make({ id: 'a', body: '苹果', ts: '不是时间' }),
    make({ id: 'z', body: '苹果', ts: '2020-01-01T00:00:00.000Z' }),
    make({ id: 'm', body: '苹果', ts: '2021-01-01T00:00:00.000Z' }),
    make({ id: '0', body: '苹果', ts: '2026-99-99' }),
  ];
  const out = rankL0(events, '苹果');
  assert.deepEqual(out.results.map((r) => r.id), ['m', 'z', '0', 'a']);
  assert.equal(out.results[2].ts, '2026-99-99');
  assert.equal(out.results[3].ts, '不是时间');
});

test('rankL0：同输入两次逐字节一致，入参不被改', () => {
  const events = deepFreeze([
    make({ seq: 1, id: 'e1', body: '今天去公园散步' }),
    make({ seq: 2, id: 'e2', body: '晚上吃面条' }),
    make({ seq: 3, id: 'e3', body: '明天去公园骑车' }),
  ]);
  const before = JSON.stringify(events);
  const a = rankL0(events, '今天');
  const b = rankL0(events, '今天');
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify(events), before);
});

test('rankL0：limit 截断取排序前 k 条且不改排序；默认 10 条', () => {
  const events = [
    make({ id: 'e3', body: '苹果', ts: '2026-12-16T00:00:00.000Z' }),
    make({ id: 'e1', body: '苹果', ts: '2026-12-14T00:00:00.000Z' }),
    make({ id: 'e2', body: '苹果', ts: '2026-12-15T00:00:00.000Z' }),
    make({ id: 'e4', body: '香蕉', ts: '2026-12-16T00:00:00.000Z' }),
  ];
  const all = rankL0(events, '苹果');
  assert.deepEqual(all.results.map((r) => r.id), ['e3', 'e2', 'e1']);
  const two = rankL0(events, '苹果', { limit: 2 });
  assert.equal(two.results.length, 2);
  assert.deepEqual(two.results, all.results.slice(0, 2));
  assert.equal(two.abstained, false);
  assert.equal(two.reason, null);
  const many = Array.from({ length: 12 }, (_, i) => make({ id: `e${String(i).padStart(2, '0')}`, body: '苹果' }));
  assert.equal(rankL0(many, '苹果').results.length, 10, '默认 limit = 10');
});

test('rankL0：limit 非法（负数 / 小数 / NaN / 非数字）→ 抛 E_BAD_ARGUMENT', () => {
  const events = [make({ body: '苹果' })];
  const isBadArgument = (error) => {
    assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
    assert.equal(error.code, 'E_BAD_ARGUMENT');
    return true;
  };
  for (const limit of [-1, 1.5, Number.NaN, '5', null]) {
    assert.throws(() => rankL0(events, '苹果', { limit }), isBadArgument, `limit=${String(limit)}`);
  }
  assert.doesNotThrow(() => rankL0(events, '苹果', { limit: 1 }), 'limit=1 合法');
  assert.doesNotThrow(() => rankL0(events, '苹果', { limit: 2 }), 'limit=2 合法');
});

test('rankL0：limit:0 合法 —— 有命中也回空 results + abstained:true + limit-zero', () => {
  const events = [make({ seq: 1, id: 'e1', body: '苹果', ts: '2026-12-14T10:00:00.000Z' })];
  const out = rankL0(events, '苹果', { limit: 0 });
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'limit-zero');
  // 本来就没命中时，reason 仍用原来的那个（limit-zero 排在后）
  assert.equal(rankL0(events, '香蕉', { limit: 0 }).reason, 'no-overlap');
  assert.equal(rankL0(events, '', { limit: 0 }).reason, 'empty-query');
  assert.equal(rankL0([], '苹果', { limit: 0 }).reason, 'no-events');
});

test('rankL0：每个结果带 layer/原始 score/ts/seq/id，字段不多不少', () => {
  const events = [make({ seq: 7, id: 'e7', body: '今天去公园散步', ts: '2026-12-14T10:00:00.000Z' })];
  const out = rankL0(events, '散步');
  assert.deepEqual(out.results, [{
    seq: 7,
    id: 'e7',
    score: idf(1, 1),
    layer: 'L0',
    ts: '2026-12-14T10:00:00.000Z',
  }]);
  assert.deepEqual(Object.keys(out.results[0]).sort(), ['id', 'layer', 'score', 'seq', 'ts']);
});

test('rankL0：墓碑与非字符串 body 不进候选（不参与 N 与 df）', () => {
  const events = [
    make({ id: 'e1', body: '苹果甜' }),
    make({ id: 'dead', body: '', body_hash: 'keep' }),
    make({ id: 'nullbody', body: null }),
    make({ id: 'numbody', body: 42 }),
    make({ id: 'arrbody', body: ['苹果'] }),
    make({ id: 'nobody', body: undefined }),
    null,
  ];
  const out = rankL0(events, '苹果');
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].id, 'e1');
  assert.equal(out.results[0].score, idf(1, 1), 'N = 1，只算一个候选');
});
