import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_WINDOW, MENTIONS_NEEDED, CONTRADICT_TAG, mentionCounts, graphStatus, statusSummary,
} from '../../src/graphstatus.js';

const TS = '2026-12-15T00:00:00+08:00';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', id: null };

function ev(seq, id, over = {}) {
  return {
    id, seq, type: 'utterance', ts: TS, body: `事件 ${id}`, source: HER, audience: OWNER, refs: [], tags: [], ...over,
  };
}
function contradict(seq, id, refs) {
  return { ...ev(seq, id, { refs }), tags: [CONTRADICT_TAG] };
}
function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}
function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}
function revokedProxy() { const { proxy, revoke } = Proxy.revocable([], {}); revoke(); return proxy; }
function collectKeys(value, out = []) {
  if (value === null || typeof value !== 'object') return out;
  for (const key of Object.keys(value)) { out.push(key); collectKeys(value[key], out); }
  return out;
}

test('常量：DEFAULT_WINDOW / MENTIONS_NEEDED / CONTRADICT_TAG 原样', () => {
  assert.equal(DEFAULT_WINDOW, 50);
  assert.equal(MENTIONS_NEEDED, 3);
  assert.equal(CONTRADICT_TAG, 'contradicts');
});

test('mentionCounts：只数 seq 严格更大的事件 refs 提及；同条只算 1 次；同 id 合并计', () => {
  // 更早事件指后面不算；同条 e3 refs 重复也只算 1 次
  const events = [ev(1, 'e1', { refs: ['e3'] }), ev(2, 'e2'), ev(3, 'e3', { refs: ['e2', 'e2'] })];
  assert.deepEqual(mentionCounts(events), { e1: 0, e2: 1, e3: 0 });
  // gpt r1 复跑：同 id 两条事件 + 后续 y refs ['x'] → 同一后续事件只算 1 次
  assert.deepEqual(mentionCounts([ev(1, 'x'), ev(2, 'x'), ev(3, 'y', { refs: ['x'] })]), { x: 1, y: 0 });
  // 两个不同后续事件各提 1 次 → 合并计 2
  assert.deepEqual(mentionCounts([ev(1, 'x'), ev(2, 'x'), ev(3, 'a', { refs: ['x'] }), ev(4, 'b', { refs: ['x'] })]), { x: 2, a: 0, b: 0 });
});

test('mentionCounts：非字符串数组 refs 不算、坏条目跳过、永不抛', () => {
  const messy = [null, 'x', { id: 'bad', seq: '2', refs: ['e1'] },
    ev(1, 'e1'), ev(2, 'e2', { refs: ['e1', 7] }), ev(3, 'e3', { refs: ['e1'] })];
  assert.deepEqual(mentionCounts(messy), { e1: 1, e2: 0, e3: 0 });
  assert.deepEqual(mentionCounts([ev(1, 'e1'), boom(ev(2, 'e2', { refs: ['e1'] }), 'refs')]), { e1: 0, e2: 0 });
  assert.deepEqual(mentionCounts(null), {});
  assert.deepEqual(mentionCounts(revokedProxy()), {});
});

test('冷：window=1 时 e1/e2 冷、e3 不冷；e3 refs e2 → e2 不冷只 e1', () => {
  const base = [ev(1, 'e1'), ev(2, 'e2'), ev(3, 'e3')];
  const out = graphStatus(base, { window: 1 });
  assert.deepEqual(out.cold, ['e1', 'e2']);
  assert.deepEqual(out.almostSolidified, []);
  assert.deepEqual(out.contradictions, []);
  assert.deepEqual(out.problems, []);
  const cited = graphStatus([ev(1, 'e1'), ev(2, 'e2'), ev(3, 'e3', { refs: ['e2'] })], { window: 1 });
  assert.deepEqual(cited.cold, ['e1']);
  // 默认 window=50，冷按 seq 升序
  const many = Array.from({ length: 52 }, (_, i) => ev(i + 1, `e${i + 1}`));
  assert.deepEqual(graphStatus(many).cold, ['e1', 'e2']);
  for (const bad of [NaN, Infinity, -Infinity, '10', null]) {
    assert.deepEqual(graphStatus(many, { window: bad }).cold, ['e1', 'e2']);
  }
});

test('冷：只有更早事件 refs 指（e1 refs e3）不算提起', () => {
  const events = [ev(1, 'e1', { refs: ['e3'] }), ev(2, 'e2'), ev(3, 'e3'), ev(4, 'e4')];
  assert.equal(mentionCounts(events).e3, 0);
  assert.ok(graphStatus(events, { window: 0 }).cold.includes('e3'));
  assert.deepEqual(graphStatus(events, { window: 1 }).cold, ['e1', 'e2', 'e3']);
});

test('冷：window=0 → 不含 maxSeq，有后续 refs 的排除', () => {
  // gemini r1 复跑：window=0 时 maxSeq（e3）不算冷
  assert.deepEqual(graphStatus([ev(1, 'e1'), ev(2, 'e2'), ev(3, 'e3')], { window: 0 }).cold, ['e1', 'e2']);
  const events = [ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] })];
  // maxSeq 3；e1 被后续提 2 次 → 不冷；e2 冷；e3 是 maxSeq 不冷
  const out = graphStatus(events, { window: 0 });
  assert.deepEqual(out.cold, ['e2']);
  assert.deepEqual(out.almostSolidified, ['e1']);
});

test('快固化：被后续提 2 次（默认 mentionsNeeded=3）→ 进清单；1 次 / 3 次不在', () => {
  const two = graphStatus([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] })]);
  assert.deepEqual(two.almostSolidified, ['e1']);
  const one = graphStatus([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] })]);
  assert.deepEqual(one.almostSolidified, []);
  const three = graphStatus([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] }), ev(4, 'e4', { refs: ['e1'] })]);
  assert.deepEqual(three.almostSolidified, []);
});

test('快固化：同 id 只一次、按 seq 升序；mentionsNeeded 可调、非法值回落 3', () => {
  // 两条同 id（seq 1、2）+ 两个不同后续事件各提 1 次 → 合并 2 次 → 只列一次
  const dup = graphStatus([ev(1, 'e1'), ev(2, 'e1'), ev(3, 'e3', { refs: ['e1'] }), ev(4, 'e4', { refs: ['e1'] })]);
  assert.deepEqual(dup.almostSolidified, ['e1']);
  const ordered = graphStatus([ev(2, 'second'), ev(1, 'first'), ev(3, 'b3', { refs: ['second', 'first'] }), ev(4, 'b4', { refs: ['second', 'first'] })]);
  assert.deepEqual(ordered.almostSolidified, ['first', 'second']);
  assert.deepEqual(graphStatus([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] })], { mentionsNeeded: 2 }).almostSolidified, ['e1']);
  const events = [ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] })];
  for (const bad of [0, -1, 2.5, '3', NaN, Infinity, null]) {
    assert.deepEqual(graphStatus(events, { mentionsNeeded: bad }).almostSolidified, ['e1']);
  }
});

test('矛盾：b.tags 含 contradicts 且 refs 指存在的有效事件 → {a, b}；不存在的不出；同对去重', () => {
  const events = [ev(1, 'e1'), ev(2, 'e2'), contradict(5, 'b1', ['e1', 'nope', 'e1'])];
  const out = graphStatus(events);
  assert.deepEqual(out.contradictions, [{ a: 'e1', b: 'b1' }]);
  assert.deepEqual(out.problems, []);
  // tags 不含 contradicts 不算
  assert.deepEqual(graphStatus([ev(1, 'e1'), ev(5, 'b1', { refs: ['e1'] })]).contradictions, []);
});

test('矛盾：按 b.seq 升序、同 b 按 refs 顺序；同对去重', () => {
  const events = [
    ev(1, 'e1'), ev(2, 'e2'),
    contradict(6, 'b2', ['e2', 'e1']),
    contradict(4, 'b1', ['e1']),
    contradict(7, 'b3', ['e1']),
  ];
  assert.deepEqual(graphStatus(events).contradictions, [
    { a: 'e1', b: 'b1' },
    { a: 'e2', b: 'b2' },
    { a: 'e1', b: 'b2' },
    { a: 'e1', b: 'b3' },
  ]);
  const dup = graphStatus([ev(1, 'e1'), contradict(2, 'b1', ['e1', 'e1']), contradict(3, 'b1', ['e1'])]);
  assert.deepEqual(dup.contradictions, [{ a: 'e1', b: 'b1' }]);
});

test('statusSummary：三张清单的长度；坏输入 → 0/0/0，永不抛', () => {
  const status = graphStatus([ev(1, 'e1'), ev(2, 'e2'), ev(3, 'e3', { refs: ['e1'] }), contradict(4, 'b1', ['e1'])], { window: 1 });
  assert.deepEqual(statusSummary(status), { cold: 2, almostSolidified: 1, contradictions: 1 });
  const other = graphStatus([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] })], { window: 1 });
  assert.deepEqual(statusSummary(other), { cold: 1, almostSolidified: 1, contradictions: 0 });
  for (const bad of [null, undefined, 1, 'x', {}, { cold: 'abc', almostSolidified: null, contradictions: {} }, revokedProxy()]) {
    assert.deepEqual(statusSummary(bad), { cold: 0, almostSolidified: 0, contradictions: 0 });
  }
  const getterBoom = { get cold() { throw new Error('boom'); }, almostSolidified: [1], contradictions: [] };
  assert.deepEqual(statusSummary(getterBoom), { cold: 0, almostSolidified: 1, contradictions: 0 });
});

test('无分：结果递归不含 score / weight / health 键；顶层只有四个键', () => {
  const out = graphStatus([ev(1, 'e1'), ev(2, 'e2'), ev(3, 'e3', { refs: ['e2'] }), contradict(4, 'b1', ['e2'])], { window: 1 });
  assert.deepEqual(out.cold, ['e1', 'e3']);
  assert.deepEqual(out.almostSolidified, ['e2']);
  assert.deepEqual(out.contradictions, [{ a: 'e2', b: 'b1' }]);
  assert.deepEqual(Object.keys(out).sort(), ['almostSolidified', 'cold', 'contradictions', 'problems']);
  const keys = collectKeys(out);
  for (const forbidden of ['score', 'weight', 'health']) assert.ok(!keys.includes(forbidden));
  for (const item of [...out.cold, ...out.almostSolidified]) assert.equal(typeof item, 'string');
  for (const pair of out.contradictions) assert.deepEqual(Object.keys(pair).sort(), ['a', 'b']);
});

test('纯函数：深冻结入参不抛、两次一致、不改入参、不读时钟', () => {
  const events = deepFreeze([ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] }), contradict(4, 'b1', ['e1'])]);
  const snapshot = JSON.stringify(events);
  const realNow = Date.now;
  let clockReads = 0;
  Date.now = () => { clockReads += 1; return realNow(); };
  let first; let second; let counts;
  try {
    first = graphStatus(events, { window: 1 });
    second = graphStatus(events, { window: 1 });
    counts = mentionCounts(events);
  } finally { Date.now = realNow; }
  assert.equal(clockReads, 0);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(events), snapshot);
  assert.deepEqual(mentionCounts(events), counts);
  assert.deepEqual(counts, { e1: 3, e2: 0, e3: 0, b1: 0 });
});

test('坏输入：稀疏 / getter 抛错 / 撤销 Proxy / 非数组不抛；坏条目进 problems', () => {
  const sparse = [ev(1, 'e1'), , ev(3, 'e3')];
  let out = graphStatus(sparse, { window: 0 });
  assert.deepEqual(out.cold, ['e1']);
  assert.equal(out.problems.length, 1);
  assert.equal(typeof out.problems[0].why, 'string');

  out = graphStatus(revokedProxy());
  assert.deepEqual([out.cold, out.almostSolidified, out.contradictions], [[], [], []]);
  assert.equal(out.problems.length, 1);
  assert.deepEqual(graphStatus(null).cold, []);

  const bad = boom(ev(2, 'e2'), 'seq');
  out = graphStatus([ev(1, 'e1'), bad, null, 'x', { id: 'no-seq' }, { seq: 3 }, { seq: 4, id: '' }]);
  assert.deepEqual(out.cold, []);
  assert.equal(out.problems.length, 6);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0 && 'seq' in p);

  const refsBoom = boom(ev(2, 'e2', { refs: ['e1'] }), 'refs');
  const tagsBoom = boom(ev(3, 'e3'), 'tags');
  out = graphStatus([ev(1, 'e1'), refsBoom, tagsBoom], { window: 0 });
  assert.equal(out.problems.length, 2);
  // refs 读不到按空处理 → e1 不被提起，仍冷；e2、e3 有效（e3 是 maxSeq 不进 cold）
  assert.deepEqual(out.cold, ['e1', 'e2']);

  const optBoom = { get window() { throw new Error('w'); }, get mentionsNeeded() { throw new Error('m'); } };
  const events = [ev(1, 'e1'), ev(2, 'e2', { refs: ['e1'] }), ev(3, 'e3', { refs: ['e1'] })];
  assert.deepEqual(graphStatus(events, optBoom).almostSolidified, ['e1']);
  assert.deepEqual(graphStatus(events, revokedProxy()).almostSolidified, ['e1']);
  assert.deepEqual(graphStatus(events, null).almostSolidified, ['e1']);
});
