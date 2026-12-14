import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SUPERSEDE_TAG, statementFade, visibleStatements, fadeSummary,
} from '../../src/fade.js';
import { selfStatements } from '../../src/selfpage.js';

const TS = '2026-12-01T10:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: 'u1' };

function stmt(seq, id, body, over = {}) {
  return {
    id, seq, ts: TS, type: 'utterance', body, source: HER,
    audience: { kind: 'owner', id: null }, refs: ['ev-bg'], tags: ['self-statement'], ...over,
  };
}

function evt(seq, id, tags, refs, over = {}) {
  return { id, seq, ts: TS, type: 'meta', body: '标记', source: HER, refs, tags, ...over };
}

function base() {
  return [
    stmt(1, 's1', '我喜欢在江边画画'),
    stmt(2, 's2', '我不太敢拒绝别人'),
    stmt(3, 's3', '我在学做饭'),
    evt(4, 'e4', ['withdraw'], ['s1']),
    evt(5, 'e5', ['superseded'], ['s2']),
  ];
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(object, key, message = 'boom') {
  const copy = { ...object };
  Object.defineProperty(copy, key, { get() { throw new Error(message); }, enumerable: true });
  return copy;
}

test('常量与淡出判定：withdraw → withdrawn；superseded → superseded；其余 active', () => {
  assert.equal(SUPERSEDE_TAG, 'superseded');
  const out = statementFade(base());
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.active, ['s3']);
  assert.deepEqual(out.faded, [
    { id: 's1', reason: 'withdrawn', by: 'e4' },
    { id: 's2', reason: 'superseded', by: 'e5' },
  ]);
});

test('非 her 的 withdraw 不算；superseded 任意来源；多条取最早；缺 id 的标记不算', () => {
  const events = [
    stmt(1, 's1', '陈述一'),
    stmt(2, 's2', '陈述二'),
    evt(4, 'w-owner', ['withdraw'], ['s1'], { source: OWNER }),
    evt(5, 'w1', ['withdraw'], ['s1']),
    evt(7, 'w2', ['withdraw'], ['s1']),
    evt(6, 'sp-owner', ['superseded'], ['s2'], { source: OWNER }),
    evt(8, 'sp-later', ['superseded'], ['s2']),
  ];
  const out = statementFade(events);
  assert.deepEqual(out.faded, [
    { id: 's1', reason: 'withdrawn', by: 'w1' },
    { id: 's2', reason: 'superseded', by: 'sp-owner' },
  ]);
  assert.deepEqual(out.active, []);
  const onlyOwner = statementFade([stmt(1, 's1', '陈述一'), evt(4, 'w-owner', ['withdraw'], ['s1'], { source: OWNER })]);
  assert.deepEqual(onlyOwner.active, ['s1']);
  assert.deepEqual(onlyOwner.faded, []);
  const noId = statementFade([stmt(1, 's1', '陈述一'), evt(4, '', ['withdraw'], ['s1'])]);
  assert.deepEqual(noId.active, ['s1']);
  assert.deepEqual(noId.faded, []);
});

test('更早或同 seq 的标记不算', () => {
  const events = [
    evt(0, 'early-w', ['withdraw'], ['s1']),
    stmt(1, 's1', '陈述一'),
    evt(1, 'same-sp', ['superseded'], ['s1']),
    evt(2, 'early-sp', ['superseded'], ['s2']),
    stmt(3, 's2', '陈述二'),
  ];
  const out = statementFade(events);
  assert.deepEqual(out.active, ['s1', 's2']);
  assert.deepEqual(out.faded, []);
});

test('withdrawn 优先于 superseded；同 seq 多条 withdraw 取输入靠前；非 her 的复合标签走 superseded', () => {
  const events = [
    stmt(1, 's1', '陈述一'),
    evt(3, 'sp', ['superseded'], ['s1']),
    evt(4, 'w-a', ['withdraw'], ['s1']),
    evt(4, 'w-b', ['withdraw'], ['s1']),
    evt(4, 'both', ['withdraw', 'superseded'], ['s1']),
  ];
  assert.deepEqual(statementFade(events).faded, [{ id: 's1', reason: 'withdrawn', by: 'w-a' }]);
  const owner = statementFade([
    stmt(1, 's1', '陈述一'),
    evt(4, 'ow', ['withdraw', 'superseded'], ['s1'], { source: OWNER }),
  ]);
  assert.deepEqual(owner.faded, [{ id: 's1', reason: 'superseded', by: 'ow' }]);
});

test('visibleStatements 无 topic：只有 active 可见，faded 进 hidden（seq 升序）；topic 空/非字符串同样', () => {
  const out = visibleStatements(base());
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.visible.map((s) => s.id), ['s3']);
  assert.deepEqual(out.hidden, ['s1', 's2']);
  assert.deepEqual(out.visible, selfStatements(base()).statements.filter((s) => s.id === 's3'));
  for (const bad of [null, undefined, '江边', 7, [], { topic: null }, { topic: 42 }, { topic: '   ' }]) {
    const r = visibleStatements(base(), bad);
    assert.deepEqual(r.visible.map((s) => s.id), ['s3']);
    assert.deepEqual(r.hidden, ['s1', 's2']);
  }
});

test('话题门控：topic 与 faded 的 body 有相同 bigram 才可见；无重叠只 active；visible 保 seq 升序', () => {
  const hit = visibleStatements(base(), { topic: '江边下雨了' });
  assert.deepEqual(hit.problems, []);
  assert.deepEqual(hit.visible.map((s) => s.id), ['s1', 's3']);
  assert.deepEqual(hit.hidden, ['s2']);
  const miss = visibleStatements(base(), { topic: '完全无关xyz' });
  assert.deepEqual(miss.visible.map((s) => s.id), ['s3']);
  assert.deepEqual(miss.hidden, ['s1', 's2']);
  const activeOnly = visibleStatements(base(), { topic: '学做饭' });
  assert.deepEqual(activeOnly.visible.map((s) => s.id), ['s3']);
  assert.deepEqual(activeOnly.hidden, ['s1', 's2']);
  const partial = visibleStatements(base(), { topic: '在江边' });
  assert.deepEqual(partial.visible.map((s) => s.id), ['s1', 's3']);
  assert.deepEqual(partial.hidden, ['s2']);
});

test('fadeSummary：两类条数，键恰两个，无分', () => {
  const out = fadeSummary(base());
  assert.deepEqual(out, { activeCount: 1, fadedCount: 2 });
  assert.deepEqual(Object.keys(out).sort(), ['activeCount', 'fadedCount']);
  assert.deepEqual(fadeSummary([null, 'x', new Array(2)]), { activeCount: 0, fadedCount: 0 });
});

test('无分无时钟：结果不出现 score/decay/rank/weight 键；不读 Date；签名无时间参数', () => {
  const events = base();
  const outputs = [
    statementFade(events),
    visibleStatements(events),
    visibleStatements(events, { topic: '江边下雨了' }),
    fadeSummary(events),
  ];
  const forbidden = /score|decay|rank|weight|confidence/i;
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) { seen.push(key); walk(value[key]); }
  };
  outputs.forEach(walk);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
  assert.equal(statementFade.length, 1);
  assert.equal(visibleStatements.length, 1);
  assert.equal(fadeSummary.length, 1);
  const realNow = Date.now;
  Date.now = () => { throw new Error('不该读时钟'); };
  try {
    assert.deepEqual(statementFade(events), statementFade(events));
    assert.deepEqual(visibleStatements(events, { topic: '江边下雨了' }), visibleStatements(events, { topic: '江边下雨了' }));
  } finally { Date.now = realNow; }
});

test('problems 并入 selfStatements 的 problems（坏陈述不进两堆）', () => {
  const events = [stmt(1, 's1', '陈述一'), stmt(2, 'bad', '没 refs', { refs: [] }), evt(3, 'w', ['withdraw'], ['s1'])];
  const out = statementFade(events);
  assert.deepEqual(out.problems.map((p) => p.seq), [2]);
  assert.deepEqual(out.active, []);
  assert.deepEqual(out.faded, [{ id: 's1', reason: 'withdrawn', by: 'w' }]);
  const vis = visibleStatements(events);
  assert.deepEqual(vis.problems.map((p) => p.seq), [2]);
  assert.deepEqual(vis.visible, []);
  assert.deepEqual(vis.hidden, ['s1']);
});

test('坏输入不抛：稀疏 / 非普通对象 / getter 抛错 / 撤销 Proxy / 非数组', () => {
  const { proxy: revoked, revoke } = Proxy.revocable([], {});
  revoke();
  const sparse = [];
  sparse[0] = stmt(2, 's2', '陈述二');
  sparse[3] = evt(4, 'w', ['withdraw'], ['s2']);
  sparse[7] = null;
  const mixed = sparse.concat([
    'x', 7, null, [stmt(9, 's9', '不是普通对象')], new (class X {})(),
    boom(evt(5, 'bad-tags', ['withdraw'], ['s1']), 'tags'),
    boom(stmt(6, 's6', '陈述六'), 'body'),
    boom(stmt(7, 's7', '陈述七'), 'seq'),
    boom(stmt(8, 's8', '陈述八'), 'source'),
    revoked,
  ]);
  for (const fn of [statementFade, visibleStatements, fadeSummary]) {
    assert.doesNotThrow(() => fn(mixed));
    assert.doesNotThrow(() => fn(mixed, { topic: '陈述' }));
    assert.doesNotThrow(() => fn(mixed, revoked));
    for (const bad of [revoked, null, undefined, 'x', 7, {}, new Array(3), sparse]) assert.doesNotThrow(() => fn(bad));
  }
  const out = statementFade(sparse);
  assert.deepEqual(out.active, []);
  assert.deepEqual(out.faded, [{ id: 's2', reason: 'withdrawn', by: 'w' }]);
  assert.deepEqual(out.problems, []);
  const mixedOut = statementFade(mixed);
  assert.deepEqual(mixedOut.faded, [{ id: 's2', reason: 'withdrawn', by: 'w' }]);
  assert.deepEqual(mixedOut.active, []);
  assert.equal(mixedOut.problems.length, 4);
  for (const p of mixedOut.problems) assert.equal(typeof p.why, 'string');
});

test('纯函数：深冻结入参不抛、两次一致、不改入参；visible 是陈述对象', () => {
  const events = deepFreeze(base());
  const snapshot = JSON.stringify(events);
  assert.deepEqual(statementFade(events), statementFade(events));
  assert.deepEqual(visibleStatements(events, { topic: '江边下雨了' }), visibleStatements(events, { topic: '江边下雨了' }));
  assert.deepEqual(fadeSummary(events), fadeSummary(events));
  assert.equal(JSON.stringify(events), snapshot);
  const visible = visibleStatements(events, { topic: '江边下雨了' }).visible;
  assert.ok(visible.every((s) => typeof s === 'object' && typeof s.body === 'string'));
});
