import test from 'node:test';
import assert from 'node:assert/strict';
import { relationSignals, openItems, relationAudit } from '../../src/relation.js';

const TS = '2026-11-14T00:00:00.000Z';
const herSource = (personId = null) => ({ kind: 'her', person_id: personId });
const systemSource = () => ({ kind: 'system', person_id: null });
const sig = (seq, id, tags, over = {}) => ({ id, seq, type: 'utterance', ts: TS, body: `信号 ${id}`, refs: [], tags, source: herSource(), ...over });
const promise = (seq, id, over = {}) => ({ id, seq, type: 'utterance', ts: TS, body: `承诺 ${id}`, refs: ['ev-old'], tags: ['promise'], source: herSource(), ...over });
const question = (seq, id, over = {}) => ({ id, seq, type: 'utterance', ts: TS, body: `问题 ${id}`, refs: [], tags: ['question'], source: herSource(), ...over });
const close = (seq, refs, tags, over = {}) => ({ id: `close-${seq}`, seq, type: 'meta', ts: TS, body: '', refs, tags, source: systemSource(), ...over });
const boom = (base, key, message = 'boom') => { const event = { ...base }; Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true }); return event; };
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') { for (const key of Object.keys(value)) deepFreeze(value[key]); Object.freeze(value); }
  return value;
}
function revoked(target) { const { proxy, revoke: undo } = Proxy.revocable(target, {}); undo(); return proxy; }
const BAD_INPUTS = () => [new Array(1), [null, 'x', 7], null, undefined, 'x', 7, {}, revoked([])];
function indexBoom() { const events = []; Object.defineProperty(events, '0', { get() { throw new Error('entry getter failed'); } }); return events; }
function assertNoScoreKeys(value) {
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return;
    for (const key of Object.keys(v)) { assert.ok(!/score|weight|confidence|threshold/i.test(key), `不允许的键：${key}`); walk(v[key]); }
  };
  walk(value);
}
// ---------- relationSignals ----------
test('relationSignals：her + counts + scope:玩笑 → scope 一条，value 去空白；同类同名多条', () => {
  const out = relationSignals([sig(3, 'e3', ['counts', 'scope:玩笑']), sig(1, 'e1', ['counts', 'scope:  玩笑  '])]);
  assert.deepEqual(out, {
    scope: [{ id: 'e1', seq: 1, personId: null, value: '玩笑' }, { id: 'e3', seq: 3, personId: null, value: '玩笑' }],
    permit: [], survived: [], problems: [],
  });
  assert.deepEqual(Object.keys(out.scope[0]).sort(), ['id', 'personId', 'seq', 'value']);
  assertNoScoreKeys(out);
});
test('relationSignals：缺 counts / 非 her / 只有文本不算；permit / survived 归类；多标签按标签顺序；seq 升序', () => {
  const gated = relationSignals([
    sig(1, 'nocounts', ['scope:玩笑']), sig(2, 'countsOnly', ['counts']),
    sig(3, 'owner', ['counts', 'scope:玩笑'], { source: { kind: 'owner', person_id: 'u1' } }),
    sig(4, 'system', ['counts', 'permit:能说重话'], { source: systemSource() }),
    sig(5, 'nosrc', ['counts', 'survived:那次吵架'], { source: null }),
    { id: 'text-only', seq: 6, ts: TS, body: '她说了 scope:玩笑', refs: [], tags: ['counts'], source: herSource() },
    sig(7, 'ok', ['counts', 'scope:玩笑']),
  ]);
  assert.deepEqual(gated.scope.map((s) => s.id), ['ok']);
  assert.deepEqual([gated.permit, gated.survived, gated.problems], [[], [], []]);
  const out = relationSignals([
    sig(2, 'both', ['counts', 'scope:玩笑', 'permit:主动找她', 'survived:冷战后']),
    sig(2, 'second', ['counts', 'scope:深聊']),
    sig(1, 'multi', ['counts', 'scope:a', 'scope:b', 'permit:c']),
  ]);
  assert.deepEqual(out.scope.map((s) => [s.seq, s.id, s.value]), [[1, 'multi', 'a'], [1, 'multi', 'b'], [2, 'both', '玩笑'], [2, 'second', '深聊']]);
  assert.deepEqual(out.permit.map((s) => [s.seq, s.id, s.value]), [[1, 'multi', 'c'], [2, 'both', '主动找她']]);
  assert.deepEqual(out.survived.map((s) => [s.seq, s.id, s.value]), [[2, 'both', '冷战后']]);
  assert.deepEqual(out.problems, []);
});
test('relationSignals：personId 取 audience person 或 source.person_id；非字符串 → null', () => {
  const out = relationSignals([
    sig(1, 'a', ['counts', 'scope:x'], { audience: { kind: 'person', id: 'u1' }, source: herSource('p9') }),
    sig(2, 'b', ['counts', 'scope:x'], { audience: { kind: 'group', id: 'g1' }, source: herSource('p8') }),
    sig(3, 'c', ['counts', 'scope:x'], { source: herSource('p7') }),
    sig(4, 'd', ['counts', 'scope:x'], { audience: { kind: 'person', id: 42 }, source: herSource('p6') }),
    sig(5, 'e', ['counts', 'scope:x'], { source: herSource(7) }),
    sig(6, 'f', ['counts', 'scope:x']),
    sig(7, 'g', ['counts', 'scope:x'], { audience: null, source: herSource('p5') }),
  ]);
  assert.deepEqual(out.scope.map((s) => [s.id, s.personId]), [['a', 'u1'], ['b', 'p8'], ['c', 'p7'], ['d', null], ['e', null], ['f', null], ['g', 'p5']]);
  assert.deepEqual(out.problems, []);
});
test('relationSignals：坏条目进 problems；getter 抛错 / 稀疏 / 撤销 Proxy / 非数组不抛；纯函数无分', () => {
  const noId = sig(2, 'x', ['counts', 'scope:玩笑']);
  delete noId.id;
  const out = relationSignals([
    noId, sig(3, 'badseq', ['counts', 'scope:x'], { seq: 3.5 }), sig(4, '', ['counts', 'scope:x']),
    sig(5, 'emptyval', ['counts', 'scope:   ']), sig(6, 'ok', ['counts', 'scope:玩笑']),
    sig(7, 'mixed', ['counts', 'scope:好的', 'permit: ']),
  ]);
  assert.deepEqual(out.scope.map((s) => s.id), ['ok', 'mixed']);
  assert.deepEqual(out.problems.map((p) => p.seq), [2, 3.5, 4, 5, 7]);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.deepEqual(out.permit, []);
  const sparse = [];
  sparse[2] = sig(2, 's2', ['counts', 'scope:x']);
  assert.deepEqual(relationSignals(sparse).scope.map((s) => s.id), ['s2']);
  const got = relationSignals([
    boom(sig(1, 't', ['counts', 'scope:x']), 'tags', 'tags 炸了'),
    boom(sig(2, 's', ['counts', 'scope:x']), 'source', 'source 炸了'),
    boom(sig(3, 'a', ['counts', 'scope:x']), 'audience', 'audience 炸了'),
    sig(4, 'ok', ['counts', 'scope:x']),
  ]);
  assert.deepEqual(got.scope.map((s) => s.id), ['ok']);
  assert.equal(got.problems.length, 3);
  for (const msg of ['tags 炸了', 'source 炸了', 'audience 炸了']) assert.ok(got.problems.some((p) => p.why.includes(msg)));
  const idx = relationSignals(indexBoom());
  assert.equal(idx.problems.length, 1);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  assert.deepEqual(relationSignals([sig(1, 'ok', ['counts', 'scope:x']), revoked({})]).scope.map((s) => s.id), ['ok']);
  for (const bad of BAD_INPUTS()) assert.doesNotThrow(() => relationSignals(bad));
  const frozen = deepFreeze([sig(2, 'e2', ['counts', 'scope:玩笑'], { audience: { kind: 'person', id: 'u1' } }), sig(1, 'e1', ['counts', 'scope:玩笑', 'permit:能开玩笑'])]);
  const snapshot = JSON.stringify(frozen);
  const a = relationSignals(frozen);
  assert.deepEqual(relationSignals(frozen), a);
  assert.equal(JSON.stringify(frozen), snapshot);
  assertNoScoreKeys(a);
});
// ---------- openItems ----------
test('openItems：her 的 promise / question 未关 → 进清单；字段恰为 id/seq/ts/body/refs', () => {
  const out = openItems([
    promise(2, 'p2'), question(1, 'q1', { refs: undefined }),
    promise(3, 'p3', { body: '说好的事', refs: ['a', 'b'] }),
  ]);
  assert.deepEqual(out, {
    promises: [
      { id: 'p2', seq: 2, ts: TS, body: '承诺 p2', refs: ['ev-old'] },
      { id: 'p3', seq: 3, ts: TS, body: '说好的事', refs: ['a', 'b'] },
    ],
    questions: [{ id: 'q1', seq: 1, ts: TS, body: '问题 q1', refs: [] }],
    problems: [],
  });
  for (const item of [...out.promises, ...out.questions]) assert.deepEqual(Object.keys(item).sort(), ['body', 'id', 'refs', 'seq', 'ts']);
  assertNoScoreKeys(out);
});
test('openItems：后面的任意来源事件 refs 指回 + 关闭标签 → 清掉；更早 / 同 seq / 别的 id 不算', () => {
  const out = openItems([
    promise(1, 'fulfilled'), close(5, ['fulfilled'], ['promise-fulfilled'], { source: systemSource() }),
    promise(2, 'dropped'), close(6, ['x', 'dropped'], ['promise-dropped'], { source: { kind: 'owner', person_id: 'u1' } }),
    promise(3, 'still-open'), close(7, ['nobody'], ['promise-fulfilled']),
    promise(4, 'question-close-does-not-count'),
    close(8, ['question-close-does-not-count'], ['question-answered'], { source: herSource() }),
    close(10, ['early'], ['promise-fulfilled']), promise(11, 'early'),
    close(12, ['same'], ['promise-dropped']), promise(12, 'same'),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.promises.map((p) => p.id), ['still-open', 'question-close-does-not-count', 'early', 'same']);
});
test('openItems：question 未关 → questions；question-answered / question-dropped 关掉；交叉标签不算', () => {
  const out = openItems([
    question(1, 'answered'), close(4, ['answered'], ['question-answered']),
    question(2, 'dropped'), close(5, ['dropped'], ['question-dropped']),
    question(3, 'open', { source: herSource('p1') }),
    question(4, 'promise-close-does-not-count'), close(6, ['promise-close-does-not-count'], ['promise-fulfilled']),
    promise(7, 'question-close-does-not-count'), close(8, ['question-close-does-not-count'], ['question-answered']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.questions.map((q) => q.id), ['open', 'promise-close-does-not-count']);
  assert.deepEqual(out.promises.map((p) => p.id), ['question-close-does-not-count']);
});
test('openItems：非 her 的 promise / question 不进；没有对应标签的不进', () => {
  const out = openItems([
    promise(1, 'owner-promise', { source: { kind: 'owner', person_id: 'u1' } }),
    question(2, 'system-question', { source: systemSource() }),
    promise(3, 'no-source', { source: null }),
    { id: 'plain', seq: 4, type: 'utterance', ts: TS, body: '普通', refs: [], tags: [], source: herSource() },
    promise(5, 'her-promise'),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.promises.map((p) => p.id), ['her-promise']);
  assert.deepEqual(out.questions, []);
});
test('openItems：坏条目进 problems；坏关闭标记不算关闭；getter 抛错 / 稀疏 / 撤销 Proxy / 非数组不抛；纯函数', () => {
  const noId = promise(1, 'x');
  delete noId.id;
  const out = openItems([
    noId, promise(2, 'badseq', { seq: 2.5 }), promise(3, 'badbody', { body: '' }),
    promise(4, 'badts', { ts: 7 }), promise(5, 'badrefs', { refs: ['ok', 7] }),
    promise(6, 'kept'), close(7, 'kept', ['promise-fulfilled']),
    close(8, ['kept'], ['promise-fulfilled'], { seq: 8.5 }),
    question(9, 'q-badbody', { body: '   ' }), question(10, 'q-kept'),
  ]);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2.5, 3, 4, 5, 7, 8.5, 9]);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.deepEqual(out.promises.map((p) => p.id), ['kept']);
  assert.deepEqual(out.questions.map((q) => q.id), ['q-kept']);
  const sparse = [];
  sparse[3] = promise(3, 'sparse');
  assert.deepEqual(openItems(sparse).promises.map((p) => p.id), ['sparse']);
  const got = openItems([
    boom(promise(1, 't'), 'tags', 'tags 炸了'), boom(promise(2, 'b'), 'body', 'body 炸了'),
    boom(promise(3, 'r'), 'refs', 'refs 炸了'),
    boom(close(9, ['ok'], ['promise-fulfilled']), 'refs', 'closer refs 炸了'),
    promise(4, 'ok'),
  ]);
  assert.deepEqual(got.promises.map((p) => p.id), ['ok']);
  assert.equal(got.problems.length, 4);
  for (const msg of ['tags 炸了', 'body 炸了', 'refs 炸了', 'closer refs 炸了']) assert.ok(got.problems.some((p) => p.why.includes(msg)));
  const idx = openItems(indexBoom());
  assert.equal(idx.problems.length, 1);
  assert.ok(idx.problems[0].why.includes('entry getter failed'));
  assert.deepEqual(openItems([promise(1, 'ok'), revoked({})]).promises.map((p) => p.id), ['ok']);
  for (const bad of BAD_INPUTS()) assert.doesNotThrow(() => openItems(bad));
  const frozen = deepFreeze([
    promise(2, 'p2'), question(1, 'q1'), close(5, ['p2'], ['promise-fulfilled']),
    promise(3, 'p3', { refs: ['r1'] }),
  ]);
  const snapshot = JSON.stringify(frozen);
  const a = openItems(frozen);
  assert.deepEqual(openItems(frozen), a);
  assert.equal(JSON.stringify(frozen), snapshot);
  assert.equal(frozen[3].refs.length, 1);
  assertNoScoreKeys(a);
});
// ---------- relationAudit ----------
test('relationAudit：键恰为 5 个数组、无计数与分数字段、内容合并两函数；坏输入不抛、深冻结两次一致', () => {
  const out = relationAudit([
    sig(1, 's1', ['counts', 'scope:玩笑']),
    sig(2, 's2', ['counts', 'permit:主动']),
    sig(3, 's3', ['counts', 'survived:那次']),
    promise(4, 'p4'), question(5, 'q5'),
    close(6, ['p4'], ['promise-fulfilled']),
    promise(7, 'p7'),
  ]);
  assert.deepEqual(Object.keys(out).sort(), ['permit', 'promises', 'questions', 'scope', 'survived']);
  for (const key of Object.keys(out)) assert.ok(Array.isArray(out[key]));
  assert.deepEqual(out, {
    scope: [{ id: 's1', seq: 1, personId: null, value: '玩笑' }],
    permit: [{ id: 's2', seq: 2, personId: null, value: '主动' }],
    survived: [{ id: 's3', seq: 3, personId: null, value: '那次' }],
    promises: [{ id: 'p7', seq: 7, ts: TS, body: '承诺 p7', refs: ['ev-old'] }],
    questions: [{ id: 'q5', seq: 5, ts: TS, body: '问题 q5', refs: [] }],
  });
  assertNoScoreKeys(out);
  assert.ok(!('problems' in out));
  assert.deepEqual(relationAudit(null), { scope: [], permit: [], survived: [], promises: [], questions: [] });
  const got = relationAudit([sig(1, 's1', ['counts', 'scope:x']), boom(sig(3, 'bad', ['counts', 'scope:y']), 'tags', '炸'), promise(2, 'p2')]);
  assert.deepEqual(got.scope.map((s) => s.id), ['s1']);
  assert.deepEqual(got.promises.map((p) => p.id), ['p2']);
  const clean = deepFreeze([sig(1, 's1', ['counts', 'scope:x']), promise(2, 'p2')]);
  const a = relationAudit(clean);
  assert.deepEqual(relationAudit(clean), a);
});
