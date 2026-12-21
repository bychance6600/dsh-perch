import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SELF_TAG, UNSURE_TAG, selfStatements, boundaries, milestones, selfPage,
} from '../../src/selfpage.js';

const TS = '2026-12-14T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function stmt(seq, id, over = {}) {
  return {
    id, seq, type: 'utterance', ts: TS, body: `陈述 ${id}`, refs: ['ev-old'],
    tags: [SELF_TAG], source: HER, ...over,
  };
}

function revise(seq, id, refs) {
  return { id, seq, type: 'revise', ts: TS, body: '后来我改了', refs, tags: [], source: HER };
}

function refusal(seq, id, over = {}) {
  return { id, seq, type: 'refusal', ts: TS, body: `不要 ${id}`, refs: ['ev-old'], tags: [], source: HER, ...over };
}

function milestone(seq, id, over = {}) {
  return { id, seq, type: 'utterance', ts: TS, body: `里程碑 ${id}`, refs: ['ev-old'], tags: ['milestone'], source: HER, ...over };
}

function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

test('常量：SELF_TAG / UNSURE_TAG 原样', () => {
  assert.equal(SELF_TAG, 'self-statement');
  assert.equal(UNSURE_TAG, 'unsure');
});

test('自我陈述：her + self-statement + refs 非空 → 进清单 stated；带 unsure → unsure；按 seq 升序', () => {
  const out = selfStatements([
    stmt(3, 's3'),
    stmt(1, 's1', { tags: [SELF_TAG, UNSURE_TAG] }),
    stmt(2, 's2'),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.statements, [
    { id: 's1', seq: 1, ts: TS, body: '陈述 s1', refs: ['ev-old'], status: 'unsure' },
    { id: 's2', seq: 2, ts: TS, body: '陈述 s2', refs: ['ev-old'], status: 'stated' },
    { id: 's3', seq: 3, ts: TS, body: '陈述 s3', refs: ['ev-old'], status: 'stated' },
  ]);
  assert.deepEqual(Object.keys(out.statements[0]).sort(), ['body', 'id', 'refs', 'seq', 'status', 'ts']);
  assert.ok(!('revisedBy' in out.statements[0]));
});

test('自我陈述：没 refs（缺 / 空数组）/ refs 非字符串数组 → problems，不进清单', () => {
  const missing = stmt(1, 's1');
  delete missing.refs;
  const out = selfStatements([
    missing,
    stmt(2, 's2', { refs: [] }),
    stmt(3, 's3', { refs: ['ev-old', 7] }),
    stmt(4, 's4', { refs: 'ev-old' }),
  ]);
  assert.deepEqual(out.statements, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, 4]);
  for (const p of out.problems) {
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.length > 0);
    assert.ok(p.why.includes('refs'));
  }
});

test('自我陈述：非 her 来源 / 无标签 / 非普通对象 → 不进清单也不报 problem（不扫句式）', () => {
  const events = [
    stmt(1, 'owner', { source: { kind: 'owner', person_id: 'u1' } }),
    stmt(2, 'system', { source: { kind: 'system', person_id: null } }),
    stmt(3, 'other', { source: { kind: 'other', person_id: 'p' } }),
    stmt(4, 'world', { source: { kind: 'world', person_id: null } }),
    stmt(5, 'nosrc', { source: null }),
    stmt(6, 'notag', { tags: [] }),
    stmt(7, 'plain', { tags: ['diary'], body: '我是一个安静的人' }),
    Object.assign(new (class Thing {})(), stmt(8, 'classy')),
  ];
  assert.deepEqual(selfStatements(events), { statements: [], problems: [] });
});

test('revise：后面的标 revised + revisedBy，旧陈述仍在；早的 / 同 seq 不算；多条取 seq 最大', () => {
  const out = selfStatements([
    stmt(5, 's1'),
    stmt(6, 's2', { tags: [SELF_TAG, UNSURE_TAG] }),
    stmt(10, 's3'),
    revise(4, 'r-early', ['s1']),
    revise(7, 'r1', ['s1', 's2']),
    revise(9, 'r2', ['s1']),
    revise(10, 'r-same', ['s3']),
    revise(11, 'r-other', ['nope']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.statements.map((s) => [s.id, s.status, s.revisedBy]), [
    ['s1', 'revised', 'r2'],
    ['s2', 'revised', 'r1'],
    ['s3', 'stated', undefined],
  ]);
  assert.equal(out.statements.length, 3, '旧陈述不删');
  assert.equal(out.statements[1].body, '陈述 s2');
  assert.deepEqual(out.statements[1].refs, ['ev-old']);
});

test('边界：her 的 refusal 进，非 her / 非 refusal 不进；body 空 → problem；按 seq 升序', () => {
  const b4 = refusal(4, 'b4');
  delete b4.refs;
  delete b4.tags;
  const out = boundaries([
    b4,
    refusal(2, 'b2'),
    refusal(1, 'owner', { source: { kind: 'owner', person_id: 'u1' } }),
    { id: 'u1', seq: 3, type: 'utterance', ts: TS, body: '不要', refs: [], tags: ['refusal'], source: HER },
    refusal(5, 'b-empty', { body: '' }),
    refusal(6, 'b-blank', { body: '   ' }),
  ]);
  assert.deepEqual(out.problems.map((p) => p.seq), [5, 6]);
  assert.deepEqual(out.items, [
    { id: 'b2', seq: 2, ts: TS, body: '不要 b2', refs: ['ev-old'] },
    { id: 'b4', seq: 4, ts: TS, body: '不要 b4', refs: [] },
  ]);
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['body', 'id', 'refs', 'seq', 'ts']);
});

test('里程碑：her + milestone 进；无 milestone 标签 / 非 her 不进；body 空 → problem', () => {
  const m1 = milestone(1, 'm1');
  delete m1.refs;
  const out = milestones([
    milestone(3, 'm3', { tags: ['diary', 'milestone'] }),
    m1,
    milestone(2, 'notag', { tags: ['diary'] }),
    milestone(4, 'owner', { tags: ['milestone'], source: { kind: 'owner', person_id: 'u1' } }),
    milestone(5, 'm-empty', { body: '' }),
    refusal(6, 'r-not-milestone'),
  ]);
  assert.deepEqual(out.problems.map((p) => p.seq), [5]);
  assert.deepEqual(out.items, [
    { id: 'm1', seq: 1, ts: TS, body: '里程碑 m1', refs: [] },
    { id: 'm3', seq: 3, ts: TS, body: '里程碑 m3', refs: ['ev-old'] },
  ]);
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['body', 'id', 'refs', 'seq', 'ts']);
});

test('selfPage：keys 恰为三个数组，无任何汇总分数/计数键', () => {
  const events = [stmt(1, 's1'), revise(2, 'r1', ['s1']), refusal(3, 'b1'), milestone(4, 'm1')];
  const page = selfPage(events);
  assert.deepEqual(Object.keys(page).sort(), ['boundaries', 'milestones', 'statements']);
  assert.ok(Array.isArray(page.statements) && Array.isArray(page.boundaries) && Array.isArray(page.milestones));
  assert.deepEqual(page.statements, selfStatements(events).statements);
  assert.deepEqual(page.boundaries, boundaries(events).items);
  assert.deepEqual(page.milestones, milestones(events).items);
  const forbidden = /score|weight|confidence|count|total|sum|rank/i;
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) {
      seen.push(key);
      walk(value[key]);
    }
  };
  walk(page);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
});

test('稀疏数组 / null / 原始值 / 非数组输入 → 不抛，跳过；null 原型普通对象照常认', () => {
  const nullProto = Object.assign(Object.create(null), stmt(3, 's3'));
  const mixed = [null, 'x', 42, [], undefined, nullProto];
  mixed[9] = stmt(9, 's9');
  const out = selfStatements(mixed);
  assert.deepEqual(out.statements.map((s) => s.id), ['s3', 's9']);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(selfStatements(new Array(1)), { statements: [], problems: [] });
  assert.deepEqual(boundaries(null), { items: [], problems: [] });
  assert.deepEqual(milestones('x'), { items: [], problems: [] });
  for (const fn of [selfStatements, boundaries, milestones]) {
    for (const bad of [new Array(1), [null, 'x'], null, undefined, 'x', 7, {}]) {
      assert.doesNotThrow(() => fn(bad));
    }
  }
});

test('getter 抛错 → 进 problems 不抛', () => {
  const out = selfStatements([
    boom(stmt(1, 's1'), 'tags', 'tags 炸了'),
    boom(stmt(2, 's2'), 'source', 'source 炸了'),
    boom(stmt(3, 's3'), 'body', 'body 炸了'),
    boom(stmt(4, 's4'), 'seq', 'seq 炸了'),
  ]);
  assert.deepEqual(out.statements, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, undefined]);
  assert.ok(out.problems[0].why.includes('tags 炸了'));
  assert.ok(out.problems[1].why.includes('source 炸了'));
  assert.ok(out.problems[2].why.includes('body 炸了'));
  assert.ok(out.problems[3].why.includes('seq 炸了'));
  const bOut = boundaries([boom(refusal(7, 'b7'), 'body', '拒绝炸了')]);
  assert.deepEqual(bOut.items, []);
  assert.deepEqual(bOut.problems.map((p) => p.seq), [7]);
  assert.ok(bOut.problems[0].why.includes('拒绝炸了'));
  const mOut = milestones([boom(milestone(8, 'm8'), 'tags', '标签炸了')]);
  assert.deepEqual(mOut.items, []);
  assert.deepEqual(mOut.problems.map((p) => p.seq), [8]);
  assert.ok(mOut.problems[0].why.includes('标签炸了'));
});

test('数组索引 getter 抛错 → 三个清单都记 problems，不抛', () => {
  const events = [];
  Object.defineProperty(events, '0', { get() { throw new Error('entry getter failed'); } });
  for (const fn of [selfStatements, boundaries, milestones]) {
    const out = fn(events);
    assert.equal(out.problems.length, 1, `${fn.name}: 索引 getter 失败必须进 problems`);
    assert.equal(out.problems[0].seq, undefined);
    assert.ok(out.problems[0].why.includes('entry getter failed'));
  }
});

test('纯函数：深冻结入参不被改；连调两次结果相同；返回的 refs 是拷贝', () => {
  const events = deepFreeze([
    stmt(5, 's5'),
    stmt(1, 's1', { tags: [SELF_TAG, UNSURE_TAG] }),
    revise(9, 'r9', ['s5']),
    refusal(2, 'b2'),
    milestone(3, 'm3'),
  ]);
  const snapshot = JSON.stringify(events);
  assert.deepEqual(selfPage(events), selfPage(events));
  const direct1 = selfStatements(events);
  const direct2 = selfStatements(events);
  assert.deepEqual(direct1, direct2);
  assert.equal(JSON.stringify(events), snapshot);
  assert.notEqual(direct1.statements[0].refs, events[1].refs);
  direct1.statements[0].refs.push('mutated');
  direct1.statements[0].body = '改了';
  assert.deepEqual(events[1].refs, ['ev-old']);
  assert.equal(events[1].body, '陈述 s1');
});
