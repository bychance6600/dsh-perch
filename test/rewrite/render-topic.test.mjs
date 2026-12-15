import test from 'node:test';
import assert from 'node:assert/strict';

import { renderSelfStatements } from '../../src/render.js';

const TS = '2026-12-15T10:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: 'u1' };
const SELF_TAG = 'self-statement';
const COLD_PHRASE = '你还没说过多少关于自己的话';

function stmt(seq, id, body, over = {}) {
  return {
    id,
    seq,
    type: 'utterance',
    action: 'say',
    ts: TS,
    body,
    source: HER,
    audience: { kind: 'owner', id: null },
    refs: ['ev-old'],
    tags: [SELF_TAG],
    ...over,
  };
}

function marker(seq, id, tags, refs, source = HER) {
  return {
    id,
    seq,
    ts: TS,
    type: 'utterance',
    body: '我改口了',
    source,
    audience: { kind: 'owner', id: null },
    refs,
    tags,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key) {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error('boom'); }, enumerable: true });
  return event;
}

const LINE_S1 = `- 你说过：「我喜欢在江边画画」（2026-12-15，s1）`;
const LINE_S2 = `- 你说过：「我每天早起跑步」（2026-12-15，s2）`;

function withSupersede() {
  return [
    stmt(1, 's1', '我喜欢在江边画画'),
    stmt(2, 's2', '我每天早起跑步'),
    marker(3, 'e3', ['superseded'], ['s1']),
  ];
}

test('superseded 旧陈述默认不出：lines 只含 s2、不含「江边画画」、cold false', () => {
  const out = renderSelfStatements(withSupersede());
  assert.equal(out.cold, false);
  assert.deepEqual(out.lines, [LINE_S2]);
  assert.ok(!out.text.includes('江边画画'));
  assert.ok(!out.text.includes('s1'));
  assert.deepEqual(out.withdrawn, []);
  assert.deepEqual(out.problems, []);

  // superseded 不限来源：非 her 的标记同样让旧陈述默认隐藏
  const owner = [
    stmt(1, 's1', '我喜欢在江边画画'),
    stmt(2, 's2', '我每天早起跑步'),
    marker(3, 'e3', ['superseded'], ['s1'], OWNER),
  ];
  const outOwner = renderSelfStatements(owner);
  assert.deepEqual(outOwner.lines, [LINE_S2]);
  assert.equal(outOwner.cold, false);
});

test('topic 命中才放行旧陈述：命中时 lines 含 s1 与 s2（seq 升序）；无关 topic 只含 s2', () => {
  const hit = renderSelfStatements(withSupersede(), { topic: '江边下雨了' });
  assert.deepEqual(hit.lines, [LINE_S1, LINE_S2]);
  assert.equal(hit.cold, false);
  assert.equal(hit.text, `${LINE_S1}\n${LINE_S2}`);

  const miss = renderSelfStatements(withSupersede(), { topic: '完全无关xyz' });
  assert.deepEqual(miss.lines, [LINE_S2]);
  assert.equal(miss.cold, false);
  assert.ok(!miss.text.includes('江边画画'));

  // topic 命中但 relevance 排序注入仍生效（相干度降序）
  const scored = renderSelfStatements(withSupersede(), {
    topic: '江边下雨了',
    relevance: (st) => (st.id === 's2' ? 0.9 : 0.2),
  });
  assert.deepEqual(scored.lines, [LINE_S2, LINE_S1]);
});

test('withdraw 优先：即便 topic 命中也不渲染，withdrawn 含 s1；s2 照常', () => {
  const events = [
    stmt(1, 's1', '我喜欢在江边画画'),
    stmt(2, 's2', '我每天早起跑步'),
    marker(3, 'w3', ['withdraw'], ['s1']),
  ];
  const out = renderSelfStatements(events, { topic: '江边' });
  assert.deepEqual(out.withdrawn, ['s1']);
  assert.deepEqual(out.lines, [LINE_S2]);
  assert.equal(out.cold, false);
  assert.ok(!out.text.includes('江边画画'));

  // 同时被 withdraw 与 superseded：withdraw 赢，仍列 withdrawn
  const both = [
    stmt(1, 's1', '我喜欢在江边画画'),
    stmt(2, 's2', '我每天早起跑步'),
    marker(3, 'e3', ['superseded'], ['s1']),
    marker(4, 'w4', ['withdraw'], ['s1']),
  ];
  const outBoth = renderSelfStatements(both, { topic: '江边' });
  assert.deepEqual(outBoth.withdrawn, ['s1']);
  assert.deepEqual(outBoth.lines, [LINE_S2]);
});

test('全被取代且 topic 空/不匹配 → cold true、lines []、冷启动句、键仍恰 5 个', () => {
  const events = [
    stmt(1, 's1', '我喜欢在江边画画'),
    marker(2, 'e2', ['superseded'], ['s1']),
  ];
  for (const options of [undefined, {}, { topic: '完全无关xyz' }, { topic: '   ' }, { topic: null }]) {
    const out = options === undefined ? renderSelfStatements(events) : renderSelfStatements(events, options);
    assert.equal(out.cold, true);
    assert.deepEqual(out.lines, []);
    assert.ok(out.text.includes(COLD_PHRASE));
    assert.equal(out.text, '你还没说过多少关于自己的话。');
    assert.deepEqual(out.withdrawn, []);
    assert.deepEqual(out.problems, []);
    assert.deepEqual(Object.keys(out).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
  }
  // topic 命中时恢复渲染，不再冷启动
  const hit = renderSelfStatements(events, { topic: '江边' });
  assert.equal(hit.cold, false);
  assert.equal(hit.lines.length, 1);
  assert.ok(hit.lines[0].includes('，s1）'));
});

test('输出键恰为 5 个；budgetChars 封顶仍生效', () => {
  const events = withSupersede();
  const out = renderSelfStatements(events, { topic: '江边下雨了' });
  assert.deepEqual(Object.keys(out).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
  for (const forbidden of ['score', 'scores', 'count', 'counts']) assert.ok(!(forbidden in out));

  const two = renderSelfStatements(events, { topic: '江边下雨了', budgetChars: 1000 });
  assert.deepEqual(two.lines, [LINE_S1, LINE_S2]);
  const firstOnly = renderSelfStatements(events, { topic: '江边下雨了', budgetChars: two.lines[0].length });
  assert.deepEqual(firstOnly.lines, [two.lines[0]]);
  assert.equal(firstOnly.text, two.lines[0]);
  assert.equal(firstOnly.cold, false);

  // 封顶到一行都放不下：text ''、lines []、cold 仍 false
  const none = renderSelfStatements(events, { topic: '江边下雨了', budgetChars: two.lines[0].length - 1 });
  assert.deepEqual(none.lines, []);
  assert.equal(none.text, '');
  assert.equal(none.cold, false);
  assert.deepEqual(Object.keys(none).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
});

test('纯函数：深冻结入参不抛、两次一致、不读时钟；topic null/非字符串/options 缺省不抛', () => {
  const events = deepFreeze(withSupersede());
  const options = deepFreeze({
    topic: '江边下雨了',
    budgetChars: 500,
    relevance: (st) => (st.id === 's2' ? 0.9 : 0.2),
  });
  const first = renderSelfStatements(events, options);
  assert.deepEqual(first, renderSelfStatements(events, options));
  assert.deepEqual(first.lines, [LINE_S2, LINE_S1]);

  const snapshot = JSON.stringify(events);
  const defaultOut = renderSelfStatements(events);
  assert.deepEqual(defaultOut.lines, [LINE_S2]);
  assert.equal(JSON.stringify(events), snapshot);

  for (const bad of [null, undefined, 42, {}, ['江边'], true, () => '江边']) {
    const out = renderSelfStatements(events, { topic: bad });
    assert.equal(out.cold, false);
    assert.deepEqual(out.lines, [LINE_S2]);
  }
  for (const opts of [null, undefined, 'x', 7, []]) {
    const out = renderSelfStatements(events, opts);
    assert.deepEqual(out.lines, [LINE_S2]);
  }

  // options.topic getter 抛错 → 当无 topic，不抛
  const throwTopic = {};
  Object.defineProperty(throwTopic, 'topic', { get() { throw new Error('boom'); }, enumerable: true });
  const outThrow = renderSelfStatements(events, throwTopic);
  assert.deepEqual(outThrow.lines, [LINE_S2]);

  // 不读时钟
  const realNow = Date.now;
  Date.now = () => { throw new Error('不该读时钟'); };
  try {
    const a = renderSelfStatements(events, { topic: '江边下雨了' });
    const b = renderSelfStatements(events, { topic: '江边下雨了' });
    assert.deepEqual(a, b);
  } finally { Date.now = realNow; }
});

test('坏输入不抛：events 非数组 / 稀疏 / getter 抛错 / 撤销 Proxy', () => {
  const { proxy: revoked, revoke } = Proxy.revocable([], {});
  revoke();
  const sparse = [];
  sparse[0] = stmt(1, 's1', '我喜欢在江边画画');
  sparse[3] = stmt(2, 's2', '我每天早起跑步');
  sparse[5] = marker(3, 'e3', ['superseded'], ['s1']);
  sparse.length = 8;
  const withGetters = [
    stmt(1, 's1', '我喜欢在江边画画'),
    boom(stmt(2, 's2', '我每天早起跑步'), 'body'),
    boom(marker(3, 'e3', ['superseded'], ['s1']), 'tags'),
    boom(marker(4, 'e4', ['superseded'], ['s1']), 'refs'),
  ];
  const arrIndexThrow = [stmt(1, 's1', '我喜欢在江边画画')];
  Object.defineProperty(arrIndexThrow, 1, { get() { throw new Error('boom'); }, enumerable: true });
  arrIndexThrow.length = 2;

  for (const events of [null, undefined, 'nope', 7, {}, revoked, sparse, withGetters, arrIndexThrow]) {
    for (const options of [undefined, {}, { topic: '江边' }, { topic: 42 }]) {
      assert.doesNotThrow(() => renderSelfStatements(events, options));
      const out = renderSelfStatements(events, options);
      assert.deepEqual(Object.keys(out).sort(), ['cold', 'lines', 'problems', 'text', 'withdrawn']);
      assert.equal(typeof out.cold, 'boolean');
      assert.ok(Array.isArray(out.lines));
      assert.ok(Array.isArray(out.withdrawn));
      assert.ok(Array.isArray(out.problems));
      assert.equal(typeof out.text, 'string');
    }
  }

  // 稀疏数组里的正常条照常：topic 命中 → s1、s2 都出（seq 升序）；无 topic → 只出 s2
  const hit = renderSelfStatements(sparse, { topic: '江边' });
  assert.deepEqual(hit.lines, [LINE_S1, LINE_S2]);
  const def = renderSelfStatements(sparse);
  assert.deepEqual(def.lines, [LINE_S2]);
  assert.equal(def.cold, false);
});
