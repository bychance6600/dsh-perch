import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSelfStatements, WITHDRAW_TAG } from '../../src/render.js';

const TS = '2026-11-03T00:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const SELF_TAG = 'self-statement';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function stmt(seq, id, over = {}) {
  return {
    id, seq, type: 'utterance', action: 'say', ts: TS, body: `陈述 ${id}`,
    refs: ['ev-old'], tags: [SELF_TAG], source: HER, ...over,
  };
}
function withdraw(seq, id, refs, source = HER, tags = [WITHDRAW_TAG]) {
  return { id, seq, type: 'utterance', action: 'say', ts: TS, body: '撤回', refs, tags, source };
}
function boom(base, key) {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error('boom'); }, enumerable: true });
  return event;
}

test('WITHDRAW_TAG 原样', () => assert.equal(WITHDRAW_TAG, 'withdraw'));

test('默认渲染：证词式带日期带 id，按 seq 升序（不最新优先）', () => {
  const out = renderSelfStatements([
    stmt(2, 's2', { ts: '2026-11-04T00:00:00.000Z', body: '我其实很怕黑' }),
    stmt(1, 's1', { body: '我喜欢安静' }),
  ]);
  assert.deepEqual(out.lines, [
    '- 你说过：「我喜欢安静」（2026-11-03，s1）',
    '- 你说过：「我其实很怕黑」（2026-11-04，s2）',
  ]);
  assert.equal(out.text, out.lines.join('\n'));
  assert.equal(out.cold, false);
  assert.deepEqual(out.withdrawn, []);
  assert.deepEqual(out.problems, []);
});

test('相干度注入：relevance 降序；并列 ts 降序 → id 升序；非函数回落 seq 升序', () => {
  const a = stmt(1, 's1', { body: '我喜欢安静' });
  const b = stmt(2, 's2', { ts: '2026-11-04T00:00:00.000Z', body: '我其实很怕黑' });
  const scores = new Map([['s1', 0.2], ['s2', 0.9]]);
  const out = renderSelfStatements([a, b], { relevance: (st) => scores.get(st.id) });
  assert.deepEqual(out.lines, [
    '- 你说过：「我其实很怕黑」（2026-11-04，s2）',
    '- 你说过：「我喜欢安静」（2026-11-03，s1）',
  ]);
  assert.equal(out.lines.length, 2); // 低分也留着，不按相干度过滤

  const same = () => 0.5;
  const outTie = renderSelfStatements(
    [stmt(3, 'sx', { ts: '2026-11-05T00:00:00.000Z' }), stmt(1, 'sy', { ts: '2026-11-06T00:00:00.000Z' })],
    { relevance: same },
  );
  assert.ok(outTie.lines[0].includes('（2026-11-06，sy）'));
  assert.ok(outTie.lines[1].includes('（2026-11-05，sx）'));

  const outId = renderSelfStatements([stmt(2, 'q'), stmt(1, 'p')], { relevance: same });
  assert.ok(outId.lines[0].includes('，p）'));
  assert.ok(outId.lines[1].includes('，q）'));

  // 非有限数 / 调用抛错按 0（并列 → ts 降序）
  const outNaN = renderSelfStatements([a, b], { relevance: (st) => (st.id === 's1' ? NaN : Infinity) });
  assert.ok(outNaN.lines[0].includes('，s2）'));
  const outThrow = renderSelfStatements([a, b], { relevance: () => { throw new Error('boom'); } });
  assert.ok(outThrow.lines[0].includes('，s2）'));

  const outSeq = renderSelfStatements([b, a], { relevance: 'not-a-function' });
  assert.ok(outSeq.lines[0].includes('，s1）'));
  assert.ok(outSeq.lines[1].includes('，s2）'));
});

test('撤回：seq 更大的 her withdraw 且 refs 指 id → 不进 lines、列进 withdrawn（seq 升序）', () => {
  const out = renderSelfStatements([
    stmt(1, 's1', { body: '我喜欢安静' }),
    stmt(2, 's2', { body: '我其实很怕黑' }),
    withdraw(3, 'w2', ['s2']),
    withdraw(4, 'w1', ['s1']),
  ]);
  assert.deepEqual(out.lines, []);
  assert.deepEqual(out.withdrawn, ['s1', 's2']);
  assert.equal(out.cold, true);
  assert.equal(out.text, '你还没说过多少关于自己的话。');

  // 只撤一条，另一条照常渲染
  const out2 = renderSelfStatements([
    stmt(1, 'k1', { body: '我喜欢安静' }),
    stmt(2, 's2', { ts: '2026-11-04T00:00:00.000Z', body: '我其实很怕黑' }),
    withdraw(3, 'w', ['s2']),
  ]);
  assert.equal(out2.lines.length, 1);
  assert.ok(out2.lines[0].includes('k1'));
  assert.deepEqual(out2.withdrawn, ['s2']);
  assert.equal(out2.cold, false);

  // 非 her / 没 withdraw 标签 / seq 不更大 / source 没有 → 都不算撤回
  const out3 = renderSelfStatements([
    stmt(1, 'k1', { body: '我喜欢安静' }),
    withdraw(2, 'w-owner', ['k1'], { kind: 'owner', person_id: 'p' }),
    withdraw(3, 'w-notag', ['k1'], HER, ['other']),
    withdraw(0, 'w-early', ['k1']),
    withdraw(1, 'w-same', ['k1']),
    withdraw(4, 'w-blank', ['k1'], null),
  ]);
  assert.equal(out3.lines.length, 1);
  assert.ok(out3.lines[0].includes('k1'));
  assert.deepEqual(out3.withdrawn, []);
});

test('行尾：unsure → 当时说没想清楚；revised → 后来我改了：<revisedBy>', () => {
  const out = renderSelfStatements([
    stmt(1, 's1', { tags: [SELF_TAG, 'unsure'] }),
    stmt(2, 's2', { body: '我其实很怕黑' }),
    { id: 'r1', seq: 3, type: 'revise', ts: TS, body: '后来我改了', refs: ['s2'], tags: [], source: HER },
  ]);
  assert.equal(out.lines[0], '- 你说过：「陈述 s1」（2026-11-03，s1）（当时说没想清楚）');
  assert.equal(out.lines[1], '- 你说过：「我其实很怕黑」（2026-11-03，s2）（后来我改了：r1）');
});

test('不渲染摘要：body 命中 /你是…的人/ → 不进 lines、记 problems，其他照常', () => {
  const out = renderSelfStatements([
    stmt(1, 's1', { body: '你是一个温柔的人' }),
    stmt(2, 's2', { body: '我喜欢安静' }),
  ]);
  assert.equal(out.lines.length, 1);
  assert.equal(out.lines[0], '- 你说过：「我喜欢安静」（2026-11-03，s2）');
  assert.ok(!out.text.includes('温柔'));
  assert.equal(out.problems.length, 1);
  assert.equal(out.problems[0].seq, 1);
  assert.equal(typeof out.problems[0].why, 'string');
  assert.ok(out.problems[0].why.length > 0);
});

test('日期：ts 前 10 字符；太短 → 日期不详', () => {
  const out = renderSelfStatements([stmt(1, 's1', { ts: '2026' })]);
  assert.equal(out.lines[0], '- 你说过：「陈述 s1」（日期不详，s1）');
});

test('封顶：按字符逐行累加（含换行），不切半行', () => {
  const events = [
    stmt(1, 's1', { body: '我喜欢安静' }),
    stmt(2, 's2', { body: '我其实很怕黑' }),
  ];
  const full = renderSelfStatements(events, { budgetChars: 1000 });
  assert.equal(full.lines.length, 2);
  const [first, second] = full.lines;
  const exact = first.length + 1 + second.length;

  const both = renderSelfStatements(events, { budgetChars: exact });
  assert.deepEqual(both.lines, [first, second]);
  assert.equal(both.text, `${first}\n${second}`);
  assert.equal(both.cold, false);

  const justFirst = renderSelfStatements(events, { budgetChars: first.length });
  assert.deepEqual(justFirst.lines, [first]);
  assert.equal(justFirst.text, first);

  const one = renderSelfStatements(events, { budgetChars: exact - 1 });
  assert.deepEqual(one.lines, [first]);
  assert.equal(one.text, first);
  assert.equal(one.cold, false);

  // 第一行就超 → 空 text、lines []、cold false
  const none = renderSelfStatements(events, { budgetChars: first.length - 1 });
  assert.deepEqual(none.lines, []);
  assert.equal(none.text, '');
  assert.equal(none.cold, false);
});

test('budgetChars 非法 → E_BAD_ARGUMENT；合法默认值不抛', () => {
  for (const bad of [0, -1, 1.5, 'x', null, NaN, Infinity]) {
    assert.throws(
      () => renderSelfStatements([], { budgetChars: bad }),
      (err) => err.name === 'PerchError' && err.code === 'E_BAD_ARGUMENT',
    );
  }
  assert.doesNotThrow(() => renderSelfStatements([], { budgetChars: 1 }));
  assert.doesNotThrow(() => renderSelfStatements([], { budgetChars: undefined }));
  assert.doesNotThrow(() => renderSelfStatements([]));
});

test('冷启动：无陈述 → 那句话 + cold true；非数组 / 坏条目也算空', () => {
  for (const events of [[], null, undefined, 'nope', [null, 7, 'x', { foo: 1 }]]) {
    const out = renderSelfStatements(events);
    assert.equal(out.cold, true);
    assert.equal(out.text, '你还没说过多少关于自己的话。');
    assert.deepEqual(out.lines, []);
    assert.deepEqual(out.withdrawn, []);
  }
});

test('矛盾陈述都留着（不裁决、不去重）；结果无分数无计数键', () => {
  const out = renderSelfStatements([
    stmt(1, 's1', { body: '我喜欢安静' }),
    stmt(2, 's2', { body: '我不喜欢安静' }),
  ]);
  assert.equal(out.lines.length, 2);
  assert.ok(out.text.includes('我喜欢安静'));
  assert.ok(out.text.includes('我不喜欢安静'));
  assert.deepEqual(Object.keys(out).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
  for (const forbidden of ['score', 'scores', 'count', 'counts']) assert.ok(!(forbidden in out));
});

test('纯函数：深冻结入参不抛、两次一致；稀疏数组 / getter 抛错不抛', () => {
  const events = deepFreeze([
    stmt(1, 's1', { body: '我喜欢安静' }),
    stmt(2, 's2', { body: '我其实很怕黑' }),
  ]);
  const options = deepFreeze({ budgetChars: 500, relevance: (st) => (st.id === 's2' ? 0.9 : 0.2) });
  const first = renderSelfStatements(events, options);
  assert.deepEqual(first, renderSelfStatements(events, options));
  assert.equal(first.lines.length, 2);
  assert.ok(first.lines[0].includes('，s2）'));

  const sparse = [];
  sparse[1] = stmt(2, 's2', { body: '我其实很怕黑' });
  sparse.length = 4;
  const outSparse = renderSelfStatements(sparse);
  assert.equal(outSparse.lines.length, 1);
  assert.ok(outSparse.lines[0].includes('s2'));

  // 事件属性 getter 抛错：跳过该条、记 problems，不抛
  const outBad = renderSelfStatements([
    stmt(1, 's1', { body: '我喜欢安静' }),
    boom(stmt(2, 's2'), 'body'),
    boom(stmt(3, 's3'), 'source'),
  ]);
  assert.equal(outBad.lines.length, 1);
  assert.ok(outBad.lines[0].includes('s1'));
  assert.ok(outBad.problems.length >= 2);

  // 事件数组索引 getter 抛错：不抛
  const arr = [stmt(1, 's1', { body: '我喜欢安静' })];
  Object.defineProperty(arr, 1, { get() { throw new Error('boom'); }, enumerable: true });
  arr.length = 2;
  const outArr = renderSelfStatements(arr);
  assert.equal(outArr.lines.length, 1);
  assert.ok(outArr.problems.length >= 1);

  // options 的 relevance getter 抛错：回落 null，不抛
  const badOpts = {};
  Object.defineProperty(badOpts, 'relevance', { get() { throw new Error('boom'); }, enumerable: true });
  assert.equal(renderSelfStatements([stmt(1, 's1', { body: '我喜欢安静' })], badOpts).lines.length, 1);
});
