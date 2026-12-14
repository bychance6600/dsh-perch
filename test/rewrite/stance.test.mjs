import test from 'node:test';
import assert from 'node:assert/strict';
import { statementAges, ruleGates, revisionHistory } from '../../src/stance.js';
import { isPerchError } from '../../src/errors.js';
const TS = '2026-11-14T00:00:00.000Z';
const NOW = '2026-12-14T00:00:00.000Z';
const herSource = (personId = null) => ({ kind: 'her', person_id: personId });
const stmt = (seq, id, over = {}) => ({ // 自我陈述：her + self-statement + refs 非空 + id/seq/ts/body
  id, seq, type: 'utterance', action: 'say', ts: TS, body: `陈述 ${id}`,
  refs: ['ev-old'], tags: ['self-statement'], source: herSource(), ...over,
});
const revise = (seq, id, refs, over = {}) => ({
  id, seq, type: 'revise', ts: '2026-12-01T00:00:00.000Z', body: `改口 ${id}`,
  refs, tags: [], source: herSource(), ...over,
});
const refusal = (seq, id, over = {}) => ({
  id, seq, type: 'refusal', ts: TS, body: `不要 ${id}`,
  refs: ['ev-old'], tags: [], source: herSource(), ...over,
});
const boom = (base, key, message = 'boom') => {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
};
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function revokedArray() { const { proxy, revoke } = Proxy.revocable([], {}); revoke(); return proxy; }
const BAD_INPUTS = () => [new Array(1), [null, 'x', 7], null, undefined, 'x', 7, {}, revokedArray()];
function indexBoom() { const events = []; Object.defineProperty(events, '0', { get() { throw new Error('entry getter failed'); } }); return events; }
function assertNoScoreKeys(value) {
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return;
    for (const key of Object.keys(v)) {
      assert.ok(!/score|weight|confidence|threshold/i.test(key), `不允许的键：${key}`);
      walk(v[key]);
    }
  };
  walk(value);
}
// ---------- statementAges ----------
test('statementAges：说了 30 天 → ageDays 30；字段恰为 id/seq/ts/ageDays/status', () => {
  const out = statementAges([stmt(1, 's1')], NOW);
  assert.deepEqual(out, { statements: [{ id: 's1', seq: 1, ts: TS, ageDays: 30, status: 'stated' }], problems: [] });
  assert.deepEqual(Object.keys(out.statements[0]).sort(), ['ageDays', 'id', 'seq', 'status', 'ts']);
  assertNoScoreKeys(out);
});
test('statementAges：now 接受 ISO 字符串 / Date / 毫秒数，结果一致；早于或等于 ts → 0', () => {
  const events = [stmt(1, 's1')];
  const fromString = statementAges(events, NOW);
  assert.deepEqual(statementAges(events, new Date(NOW)), fromString);
  assert.deepEqual(statementAges(events, Date.parse(NOW)), fromString);
  assert.equal(statementAges(events, '2026-11-01T00:00:00.000Z').statements[0].ageDays, 0);
  const same = statementAges(events, TS).statements[0].ageDays;
  assert.ok(same === 0 && !Object.is(same, -0));
});
test('statementAges：ts 不能解析 → ageDays null；不改写 ts；不因此报 problem', () => {
  const out = statementAges([stmt(1, 'bad', { ts: '不是时间' }), stmt(2, 'empty', { ts: '' }), stmt(3, 'ok')], NOW);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.statements.map((s) => [s.id, s.ts, s.ageDays]), [
    ['bad', '不是时间', null], ['empty', '', null], ['ok', TS, 30],
  ]);
});
test('statementAges：now 非法（含 null / undefined / 坏 Date）→ PerchError(E_BAD_ARGUMENT)', () => {
  for (const now of ['x', '', null, undefined, NaN, Infinity, {}, true, new Date('bad')]) {
    assert.throws(() => statementAges([], now), (error) => {
      assert.ok(isPerchError(error));
      assert.equal(error.code, 'E_BAD_ARGUMENT');
      return true;
    });
  }
});
test('statementAges：复用 selfStatements（status 带 revised / unsure、problems 透传、无 revisedBy）', () => {
  const out = statementAges([
    stmt(1, 's1'), stmt(2, 's2', { tags: ['self-statement', 'unsure'] }),
    revise(5, 'r1', ['s1']), stmt(4, 'bad', { refs: [] }),
  ], NOW);
  assert.deepEqual(out.statements.map((s) => [s.id, s.status]), [['s1', 'revised'], ['s2', 'unsure']]);
  for (const item of out.statements) assert.ok(!('revisedBy' in item));
  assert.deepEqual(out.problems.map((p) => p.seq), [4]);
  assert.ok(out.problems[0].why.includes('refs'));
});
test('statementAges：稀疏数组 / getter 抛错 / 撤销 Proxy 不抛', () => {
  const events = [];
  events[3] = stmt(3, 's3');
  assert.deepEqual(statementAges(events, NOW).statements.map((s) => s.id), ['s3']);
  const got = statementAges([boom(stmt(1, 's1'), 'tags', 'tags 炸了'), boom(stmt(2, 's2'), 'source', 'source 炸了')], NOW);
  assert.deepEqual(got.statements, []);
  assert.equal(got.problems.length, 2);
  assert.ok(got.problems[0].why.includes('tags 炸了'));
  const idx = statementAges(indexBoom(), NOW);
  assert.equal(idx.problems.length, 1);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  for (const bad of BAD_INPUTS()) assert.doesNotThrow(() => statementAges(bad, NOW));
});
test('statementAges：纯函数（深冻结不抛、两次一致、不改入参）', () => {
  const events = deepFreeze([stmt(1, 's1'), revise(2, 'r1', ['s1']), stmt(3, 's2', { tags: ['self-statement', 'unsure'] })]);
  const snapshot = JSON.stringify(events);
  const a = statementAges(events, NOW);
  assert.deepEqual(statementAges(events, NOW), a);
  assert.equal(JSON.stringify(events), snapshot);
});
// ---------- ruleGates ----------
test('ruleGates：her refusal 无 revise → refusal-kept；personId 从 audience / source 取；按 seq 升序', () => {
  const out = ruleGates([
    refusal(9, 'b9'),
    refusal(5, 'b5', { audience: { kind: 'person', id: 'u1' } }),
    refusal(2, 'b2', { source: herSource('p9') }),
    refusal(3, 'b3', { source: herSource(7) }),
    refusal(4, 'b4', { audience: { kind: 'group', id: 'g1' }, source: herSource('p8') }),
    refusal(6, 'b6', { audience: { kind: 'person', id: 42 }, source: herSource('p9') }),
  ]);
  assert.deepEqual(out, {
    gates: [
      { rule: 'refusal-kept', seq: 2, id: 'b2', personId: 'p9' },
      { rule: 'refusal-kept', seq: 3, id: 'b3', personId: null },
      { rule: 'refusal-kept', seq: 4, id: 'b4', personId: 'p8' },
      { rule: 'refusal-kept', seq: 5, id: 'b5', personId: 'u1' },
      { rule: 'refusal-kept', seq: 6, id: 'b6', personId: null },
      { rule: 'refusal-kept', seq: 9, id: 'b9', personId: null },
    ],
    problems: [],
  });
  assert.deepEqual(Object.keys(out.gates[0]).sort(), ['id', 'personId', 'rule', 'seq']);
  assertNoScoreKeys(out);
});
test('ruleGates：后续 revise refs 指向它 → 不触发；更早 / 同 seq / 指向别的 id 不算撤回', () => {
  const out = ruleGates([
    refusal(2, 'b-withdrawn'), revise(5, 'r1', ['b-withdrawn']),
    refusal(3, 'b-early'), revise(2, 'r-early', ['b-early']),
    refusal(4, 'b-same'), revise(4, 'r-same', ['b-same']),
    refusal(6, 'b-other'), revise(9, 'r-other', ['somebody-else']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.gates.map((g) => g.id), ['b-early', 'b-same', 'b-other']);
});
test('ruleGates：非 her refusal / 非 refusal 不触发', () => {
  const out = ruleGates([
    refusal(1, 'owner', { source: { kind: 'owner', person_id: 'u1' } }),
    refusal(2, 'system', { source: { kind: 'system', person_id: null } }),
    refusal(3, 'nosrc', { source: null }),
    { id: 'u1', seq: 4, type: 'utterance', ts: TS, body: '不要', refs: [], tags: ['refusal'], source: herSource() },
  ]);
  assert.deepEqual(out, { gates: [], problems: [] });
});
test('ruleGates：坏 refusal / 坏 revise 进 problems 不抛、坏 revise 不算撤回', () => {
  const noId = refusal(1, 'x');
  delete noId.id;
  const out = ruleGates([
    noId, refusal(2, 'b2'), refusal(3, 'b3', { seq: 3.5 }),
    revise(5, 'r1', 'b2'), revise(6, 'r2', ['b2', 7]), revise(7, 'r3', ['b3']), revise(8, 'r4', ['b2']),
  ]);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 3.5, 5, 6]);
  for (const p of out.problems) assert.equal(typeof p.why, 'string');
  // b2 被合法的 r4 撤回；b3 的 seq 不是整数；r1/r2 是坏 revise，不算撤回
  assert.deepEqual(out.gates, []);
});
test('ruleGates：getter 抛错 / 稀疏数组 / 撤销 Proxy 不抛', () => {
  const got = ruleGates([
    boom(refusal(1, 'b1'), 'source', 'source 炸了'),
    boom(refusal(2, 'b2'), 'audience', 'audience 炸了'),
    boom(revise(9, 'r1', ['b1']), 'refs', 'refs 炸了'),
    refusal(3, 'b3'),
  ]);
  assert.deepEqual(got.gates, [{ rule: 'refusal-kept', seq: 3, id: 'b3', personId: null }]);
  assert.equal(got.problems.length, 3);
  for (const msg of ['source 炸了', 'audience 炸了', 'refs 炸了']) assert.ok(got.problems.some((p) => p.why.includes(msg)));
  const idx = ruleGates(indexBoom());
  assert.equal(idx.problems.length, 1);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  for (const bad of BAD_INPUTS()) assert.doesNotThrow(() => ruleGates(bad));
});
test('ruleGates：纯函数（深冻结不抛、两次一致、不改入参）无阈值', () => {
  const events = deepFreeze([refusal(2, 'b2', { audience: { kind: 'person', id: 'u1' } }), refusal(3, 'b3'), revise(5, 'r1', ['b3'])]);
  const snapshot = JSON.stringify(events);
  const a = ruleGates(events);
  assert.deepEqual(ruleGates(events), a);
  assert.equal(JSON.stringify(events), snapshot);
  assertNoScoreKeys(a);
});
// ---------- revisionHistory ----------
test('revisionHistory：revise refs 指旧陈述 → fromBody 旧 body、toBody revise body', () => {
  const out = revisionHistory([stmt(1, 's1'), revise(5, 'r1', ['s1'])]);
  assert.deepEqual(out, {
    entries: [{ fromId: 's1', fromBody: '陈述 s1', toId: 'r1', toBody: '改口 r1', seq: 5 }],
    problems: [],
  });
  assert.deepEqual(Object.keys(out.entries[0]).sort(), ['fromBody', 'fromId', 'seq', 'toBody', 'toId']);
  assertNoScoreKeys(out);
});
test('revisionHistory：找不到旧自我陈述（不存在 / 非自我陈述 / 已坏）→ fromBody null', () => {
  const out = revisionHistory([
    stmt(1, 'plain', { tags: [] }), stmt(2, 'broken', { refs: [] }), revise(6, 'r1', ['plain', 'broken', 'missing']),
  ]);
  assert.deepEqual(out.entries, [
    { fromId: 'plain', fromBody: null, toId: 'r1', toBody: '改口 r1', seq: 6 },
    { fromId: 'broken', fromBody: null, toId: 'r1', toBody: '改口 r1', seq: 6 },
    { fromId: 'missing', fromBody: null, toId: 'r1', toBody: '改口 r1', seq: 6 },
  ]);
});
test('revisionHistory：多条按 seq 升序；同 seq 按 refs 顺序', () => {
  const out = revisionHistory([
    revise(9, 'r9', ['s2', 's1']), stmt(1, 's1'), stmt(2, 's2'),
    revise(4, 'r4', ['s1']), revise(4, 'r4b', ['s2']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.entries.map((e) => [e.seq, e.toId, e.fromId, e.fromBody]), [
    [4, 'r4', 's1', '陈述 s1'], [4, 'r4b', 's2', '陈述 s2'],
    [9, 'r9', 's2', '陈述 s2'], [9, 'r9', 's1', '陈述 s1'],
  ]);
});
test('revisionHistory：坏条目进 problems 不抛、不进 entries', () => {
  const noId = revise(1, 'x', ['s1']);
  delete noId.id;
  const out = revisionHistory([
    stmt(1, 's1'), noId,
    revise(2, 'r2', ['s1'], { seq: 2.5 }), revise(3, 'r3', ['s1'], { body: '' }),
    revise(4, 'r4', ['s1'], { body: 7 }), revise(5, 'r5', 's1'),
    revise(6, 'r6', ['s1', 7]), revise(7, 'r-ok', ['s1']),
  ]);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2.5, 3, 4, 5, 6]);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.deepEqual(out.entries, [{ fromId: 's1', fromBody: '陈述 s1', toId: 'r-ok', toBody: '改口 r-ok', seq: 7 }]);
});
test('revisionHistory：getter 抛错 / 稀疏数组 / 撤销 Proxy 不抛', () => {
  const got = revisionHistory([
    stmt(1, 's1'), boom(revise(2, 'r2', ['s1']), 'body', 'body 炸了'),
    boom(revise(3, 'r3', ['s1']), 'refs', 'refs 炸了'), revise(4, 'r4', ['s1']),
  ]);
  assert.deepEqual(got.entries, [{ fromId: 's1', fromBody: '陈述 s1', toId: 'r4', toBody: '改口 r4', seq: 4 }]);
  assert.equal(got.problems.length, 2);
  assert.ok(got.problems.some((p) => p.why.includes('body 炸了')));
  assert.ok(got.problems.some((p) => p.why.includes('refs 炸了')));
  const sparse = [];
  sparse[3] = revise(3, 'r3', ['missing']);
  assert.deepEqual(revisionHistory(sparse).entries, [{ fromId: 'missing', fromBody: null, toId: 'r3', toBody: '改口 r3', seq: 3 }]);
  for (const bad of BAD_INPUTS()) assert.doesNotThrow(() => revisionHistory(bad));
});
test('revisionHistory：纯函数（深冻结不抛、两次一致、不改入参）', () => {
  const events = deepFreeze([stmt(1, 's1'), stmt(2, 's2'), revise(8, 'r1', ['s1', 's2'])]);
  const snapshot = JSON.stringify(events);
  const a = revisionHistory(events);
  assert.deepEqual(revisionHistory(events), a);
  assert.equal(JSON.stringify(events), snapshot);
  assert.equal(events[2].refs.length, 2);
});
