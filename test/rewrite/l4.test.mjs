import test from 'node:test';
import assert from 'node:assert/strict';

import { runL4, L4_LAYER } from '../../src/l4.js';
import { rankL0, textBigrams } from '../../src/recall.js';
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

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

test('L4 基本：扩展词搜到且与原 query 有 bigram 重叠 → 进 results', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '昨天去兔子的窝' }),
    make({ seq: 2, id: 'e2', body: '今天吃了面' }),
  ];
  const out = runL4({ events, query: '兔子的窝', expand: () => ['兔子'] });
  assert.equal(L4_LAYER, 'L4');
  assert.equal(out.degraded, false);
  assert.equal(out.reason, null);
  assert.deepEqual(out.expandedTerms, ['兔子']);
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].id, 'e1');
  assert.deepEqual(out.guesses, []);
  assert.ok(textBigrams('昨天去兔子的窝').some((b) => textBigrams('兔子的窝').includes(b)));
});

test('L4 无重叠进 guesses 不进 results（单字扩展词在 bigram 检索下不命中，用「吃了面」）', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '昨天去兔子的窝' }),
    make({ seq: 2, id: 'e2', body: '今天吃了面' }),
  ];
  const out = runL4({ events, query: '兔子的窝', expand: () => ['吃了面'] });
  assert.deepEqual(out.results, []);
  assert.equal(out.guesses.length, 1);
  assert.equal(out.guesses[0].id, 'e2');
  assert.equal(out.guesses[0].viaTerm, '吃了面');
  assert.equal(out.guesses[0].layer, 'L4');
  const q = new Set(textBigrams('兔子的窝'));
  assert.ok(!textBigrams('今天吃了面').some((b) => q.has(b)));
});

test('L4 扩展词清洗：trim、去重、剔除同 query、丢非字符串、保持返回顺序', () => {
  const out = runL4({
    events: [],
    query: '那个窝',
    expand: () => [' 面 ', '面', '那个窝', 42, '', '  ', null, '吃了面', ' 吃了面 ', '面'],
  });
  assert.equal(out.degraded, false);
  assert.deepEqual(out.expandedTerms, ['面', '吃了面']);
});

test('L4 去重按 seq：两个扩展词命中同一条 → 只留 1 条，viaTerm 是第一个扩展词', () => {
  const events = [make({ seq: 1, id: 'e1', body: '昨天去兔子的窝' })];
  const out = runL4({ events, query: '兔子的窝', expand: () => [' 兔子 ', '的窝'] });
  assert.deepEqual(out.expandedTerms, ['兔子', '的窝']);
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].id, 'e1');
  assert.equal(out.results[0].viaTerm, '兔子');
  assert.deepEqual(out.guesses, []);
});

test('L4 limit：results/guesses 各自截断；limit 0 → 空；默认 10', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '苹果很甜' }),
    make({ seq: 2, id: 'e2', body: '苹果红了' }),
    make({ seq: 3, id: 'e3', body: '今天的苹果' }),
    make({ seq: 4, id: 'e4', body: '香蕉牛奶' }),
    make({ seq: 5, id: 'e5', body: '香蕉派' }),
  ];
  const expand = () => ['苹果红', '香蕉'];
  const full = runL4({ events, query: '苹果', expand });
  assert.equal(full.results.length, 3);
  assert.equal(full.guesses.length, 2);
  const one = runL4({ events, query: '苹果', expand, limit: 1 });
  assert.deepEqual(one.results, full.results.slice(0, 1));
  assert.deepEqual(one.guesses, full.guesses.slice(0, 1));
  const zero = runL4({ events, query: '苹果', expand, limit: 0 });
  assert.deepEqual(zero.results, []);
  assert.deepEqual(zero.guesses, []);
  assert.equal(zero.degraded, false);
  assert.deepEqual(zero.expandedTerms, ['苹果红', '香蕉']);

  const many = Array.from({ length: 12 }, (_, i) =>
    make({ seq: i + 1, id: `e${i}`, body: '苹果很甜' }));
  assert.equal(runL4({ events: many, query: '苹果', expand: () => ['苹果甜'] }).results.length, 10);
});

test('L4 limit 非法（负数/小数/NaN/非数字）→ 抛 E_BAD_ARGUMENT', () => {
  const events = [make({ body: '苹果很甜' })];
  const isBadArgument = (error) => {
    assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
    assert.equal(error.code, 'E_BAD_ARGUMENT');
    return true;
  };
  for (const limit of [-1, 1.5, Number.NaN, '3', null]) {
    assert.throws(
      () => runL4({ events, query: '苹果', expand: () => ['苹果红'], limit }),
      isBadArgument,
      `limit=${String(limit)}`,
    );
  }
  // limit 先于其它入参校验：即便 events/query/expand 都坏也抛 E_BAD_ARGUMENT
  assert.throws(
    () => runL4({ events: null, query: 123, expand: null, limit: -1 }),
    isBadArgument,
  );
});

test('L4 降级：expand 抛错/非数组/非函数、events 非数组、query 非字符串 → 空 + degraded:true', () => {
  const events = [make({ body: '苹果很甜' })];
  const cases = [
    ['expand 抛错', { events, query: '苹果', expand: () => { throw new Error('boom'); } }],
    ['expand 返回字符串', { events, query: '苹果', expand: () => '苹果红' }],
    ['expand 返回对象', { events, query: '苹果', expand: () => ({ 0: '苹果红' }) }],
    ['expand 非函数', { events, query: '苹果', expand: null }],
    ['events null', { events: null, query: '苹果', expand: () => ['苹果红'] }],
    ['events 非数组', { events: 'x', query: '苹果', expand: () => ['苹果红'] }],
    ['query 非字符串', { events, query: 123, expand: () => ['苹果红'] }],
    ['query null', { events, query: null, expand: () => ['苹果红'] }],
  ];
  for (const [name, input] of cases) {
    const out = runL4(input);
    assert.deepEqual(out.results, [], name);
    assert.deepEqual(out.guesses, [], name);
    assert.deepEqual(out.expandedTerms, [], name);
    assert.equal(out.degraded, true, name);
    assert.equal(typeof out.reason, 'string', name);
    assert.ok(out.reason.length > 0, name);
  }
});

test('L4 query 空/纯空白 → 两个空数组 + degraded:false，且不调用 expand', () => {
  const events = [make({ body: '苹果很甜' })];
  for (const query of ['', '   ', '\t\n']) {
    let called = false;
    const out = runL4({ events, query, expand: () => { called = true; return ['苹果红']; } });
    assert.deepEqual(out.results, []);
    assert.deepEqual(out.guesses, []);
    assert.deepEqual(out.expandedTerms, []);
    assert.equal(out.degraded, false);
    assert.equal(out.reason, null);
    assert.equal(called, false);
  }
  const out = runL4({ events, query: '  ', expand: () => { throw new Error('boom'); } });
  assert.equal(out.degraded, false);
  assert.deepEqual(out.results, []);
});

test('L4 纯函数：深冻结入参不抛、两次一致、不改入参；扩展词不拼进结果文本', () => {
  const events = deepFreeze([
    make({ seq: 1, id: 'e1', body: '昨天去兔子的窝' }),
    make({ seq: 2, id: 'e2', body: '今天吃了面' }),
  ]);
  const calls = [];
  const expand = (q) => { calls.push(q); return deepFreeze(['兔子', '吃了面']); };
  const before = JSON.stringify(events);
  const a = runL4({ events, query: '兔子的窝', expand });
  const b = runL4({ events, query: '兔子的窝', expand });
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(JSON.stringify(events), before);
  assert.deepEqual(calls, ['兔子的窝', '兔子的窝'], 'expand 只收到原 query');
  assert.equal(a.results.length, 1);
  assert.equal(a.guesses.length, 1);
  for (const item of [...a.results, ...a.guesses]) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'layer', 'score', 'seq', 'ts', 'viaTerm']);
  }
  const { viaTerm, ...rest } = a.results[0];
  assert.equal(viaTerm, '兔子');
  assert.ok(!JSON.stringify(rest).includes('兔子'), '除 viaTerm 外任何字段都不含扩展词');
  assert.equal('body' in a.results[0], false);
});

test('L4 每条结果/猜测带 layer/viaTerm/score/seq/id/ts，score 为 rankL0 原始分', () => {
  const events = [
    make({ seq: 1, id: 'e1', body: '昨天去兔子的窝', ts: '2026-12-14T10:00:00.000Z' }),
    make({ seq: 2, id: 'e2', body: '今天吃了面', ts: '2026-12-15T10:00:00.000Z' }),
  ];
  const out = runL4({ events, query: '兔子的窝', expand: () => ['兔子', '吃了面'] });
  const s1 = rankL0(events, '兔子', { limit: 2 }).results[0].score;
  const s2 = rankL0(events, '吃了面', { limit: 2 }).results[0].score;
  assert.deepEqual(out.results, [{
    seq: 1, id: 'e1', score: s1, layer: 'L4', ts: '2026-12-14T10:00:00.000Z', viaTerm: '兔子',
  }]);
  assert.deepEqual(out.guesses, [{
    seq: 2, id: 'e2', score: s2, layer: 'L4', ts: '2026-12-15T10:00:00.000Z', viaTerm: '吃了面',
  }]);
});

test('L4 候选上限足够大：混入无效条目与重复 seq 也不漏候选', () => {
  const events = [
    null,
    'not-an-event',
    make({ seq: 1, id: 'e1', body: null }),
    make({ seq: 1, id: 'e1b', body: 42 }),
    make({ seq: 2, id: 'e2', body: '昨天去兔子的窝' }),
    make({ seq: 2, id: 'e2b', body: '昨天去兔子的窝' }),
    make({ seq: 3, id: 'e3', body: '' }),
  ];
  const out = runL4({ events, query: '兔子的窝', expand: () => ['兔子'] });
  assert.equal(out.results.length, 1, '候选没被上限漏掉，且重复 seq 去重后只留一条');
  assert.equal(out.results[0].seq, 2);
  assert.equal(out.results[0].id, 'e2');
  assert.deepEqual(out.guesses, []);
});

test('L4 没有候选 → 两个空数组、degraded:false，expandedTerms 保留实际用过的词', () => {
  for (const events of [[make({ seq: 2, id: 'e2', body: '今天吃了面' })], []]) {
    const out = runL4({ events, query: '兔子的窝', expand: () => ['兔子'] });
    assert.deepEqual(out.results, []);
    assert.deepEqual(out.guesses, []);
    assert.deepEqual(out.expandedTerms, ['兔子']);
    assert.equal(out.degraded, false);
    assert.equal(out.reason, null);
  }
});
