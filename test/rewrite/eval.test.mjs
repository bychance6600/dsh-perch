import test from 'node:test';
import assert from 'node:assert/strict';

import { EVAL_EVENTS, EVAL_CASES, runEval, failedCases } from '../../tools/offline/eval.js';
import { search } from '../../src/search.js';
import { validateEvent } from '../../src/event.js';
import { indexTagProblems } from '../../src/indexing.js';

const KINDS = Object.freeze(['proper-noun', 'time-neighbor', 'open-promise', 'revision-chain', 'abstain']);
const EVENT_IDS = new Set(EVAL_EVENTS.map((event) => event.id));
const EVENT_KEYS = ['id', 'seq', 'ts', 'type', 'action', 'body', 'source', 'audience', 'refs', 'tags', 'taint', 'taint_refs', 'fidelity'];

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function isDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return true;
  if (seen.has(value)) return true;
  seen.add(value);
  if (!Object.isFrozen(value)) return false;
  return Object.keys(value).every((key) => isDeepFrozen(value[key], seen));
}

test('EVAL_EVENTS：≥16 条、深冻结、字段合法且覆盖四类场景', () => {
  assert.ok(Array.isArray(EVAL_EVENTS));
  assert.ok(EVAL_EVENTS.length >= 16);
  assert.ok(isDeepFrozen(EVAL_EVENTS));
  const ids = new Set();
  for (const event of EVAL_EVENTS) {
    assert.ok(EVENT_KEYS.every((key) => Object.hasOwn(event, key)), `事件缺字段：${event?.id}`);
    assert.equal(typeof event.id, 'string');
    assert.ok(event.id.length > 0);
    assert.ok(!ids.has(event.id), `事件 id 重复：${event.id}`);
    ids.add(event.id);
    assert.ok(Number.isInteger(event.seq) && event.seq >= 1);
    assert.ok(typeof event.body === 'string' && event.body.trim() !== '');
    assert.equal(event.taint, null);
    assert.ok(Array.isArray(event.refs) && event.refs.every((ref) => typeof ref === 'string'));
    assert.ok(Array.isArray(event.tags) && event.tags.every((tag) => typeof tag === 'string'));
    assert.equal(event.fidelity, 'original');
    assert.ok(['her', 'owner', 'other', 'world', 'system'].includes(event.source.kind));
    assert.ok(typeof event.source.person_id === 'string' || event.source.person_id === null);
    assert.ok(['owner', 'person', 'group', 'public'].includes(event.audience.kind));
    assert.ok(typeof event.audience.id === 'string' || event.audience.id === null);
    assert.deepEqual(indexTagProblems(event.tags), []);
    const valid = validateEvent(event);
    assert.equal(valid.ok, true, `${event.id} 字段不合法：${JSON.stringify(valid.problems)}`);
  }
  assert.ok(EVAL_EVENTS.some((event) => event.tags.includes('promise')), '缺未闭合承诺（promise 标签）事件');
  assert.ok(EVAL_EVENTS.some((event) => event.tags.some((tag) => tag.startsWith('entity:'))), '缺实体标签事件');
  assert.ok(EVAL_EVENTS.some((event) => event.type === 'revise' && event.refs.length > 0
    && event.refs.every((ref) => ids.has(ref))), '缺引用旧事件的 revise 事件');
  assert.ok(EVAL_EVENTS.some((event) => event.type === 'revise' && event.tags.includes('entity:阳台')));
  assert.ok(new Set(EVAL_EVENTS.map((event) => event.ts)).size >= 4, '时间邻域需要多条不同时间的事件');
});

test('EVAL_CASES ≥30 条：深冻结、id 唯一、五类齐且 query/expect 合法', () => {
  assert.ok(Array.isArray(EVAL_CASES));
  assert.ok(EVAL_CASES.length >= 30);
  assert.ok(isDeepFrozen(EVAL_CASES));
  const ids = new Set();
  const counts = Object.fromEntries(KINDS.map((kind) => [kind, 0]));
  for (const item of EVAL_CASES) {
    assert.ok(['id', 'kind', 'query', 'expect'].every((key) => Object.hasOwn(item, key)));
    assert.equal(typeof item.id, 'string');
    assert.ok(item.id.length > 0);
    assert.ok(!ids.has(item.id), `用例 id 重复：${item.id}`);
    ids.add(item.id);
    assert.ok(KINDS.includes(item.kind), `未知 kind：${item.kind}`);
    counts[item.kind] += 1;
    assert.ok(typeof item.query === 'string' && item.query.trim() !== '', `${item.id} query 为空`);
    assert.ok(Array.isArray(item.expect) && item.expect.every((ref) => typeof ref === 'string'));
    for (const ref of item.expect) assert.ok(EVENT_IDS.has(ref), `${item.id} 期望了不存在的事件 ${ref}`);
    if (item.kind === 'abstain') assert.deepEqual(item.expect, [], `${item.id} 弃答类 expect 必须为 []`);
    else assert.ok(item.expect.length >= 1, `${item.id} 非弃答类 expect 不能为空`);
  }
  for (const kind of KINDS) {
    const floor = kind === 'abstain' ? 2 : 4;
    assert.ok(counts[kind] >= floor, `${kind} 只有 ${counts[kind]} 条（至少 ${floor}）`);
  }
});

test('runEval 默认全过：failed === 0、total === EVAL_CASES.length、passed === total、rows 字段齐', () => {
  const report = runEval();
  console.log(`eval default: total=${report.total} passed=${report.passed} failed=${report.failed} failedRows=${JSON.stringify(failedCases(report))}`);
  assert.equal(report.failed, 0);
  assert.equal(report.total, EVAL_CASES.length);
  assert.equal(report.passed, report.total);
  assert.equal(report.rows.length, EVAL_CASES.length);
  report.rows.forEach((row, index) => {
    assert.deepEqual(Object.keys(row).sort(), ['got', 'id', 'kind', 'missing', 'pass', 'query']);
    assert.equal(row.id, EVAL_CASES[index].id);
    assert.equal(row.kind, EVAL_CASES[index].kind);
    assert.equal(row.query, EVAL_CASES[index].query);
    assert.equal(row.pass, true);
    assert.ok(Array.isArray(row.got) && Array.isArray(row.missing));
    assert.deepEqual(row.missing, []);
  });
  for (const item of EVAL_CASES) {
    const got = search(EVAL_EVENTS, item.query).results.map((entry) => entry.id);
    if (item.expect.length === 0) assert.equal(got.length, 0, `${item.id} 应弃答却召回了 ${got.join(',')}`);
    else for (const ref of item.expect) assert.ok(got.includes(ref), `${item.id} 未召回 ${ref}（got=${got.join(',')}）`);
  }
});

test('runEval 自造失败：expect 含不存在的 id → pass false、missing 含它、got 保序', () => {
  const events = deepFreeze([
    { seq: 1, id: 'e1', ts: '2026-12-14T10:00:00+08:00', body: '兔子跑了', tags: [] },
    { seq: 2, id: 'e2', ts: '2026-12-14T10:05:00+08:00', body: '兔子吃草', tags: [] },
  ]);
  const cases = deepFreeze([
    { id: 'X-1', kind: 'proper-noun', query: '兔子', expect: ['不存在的id', 'e1'] },
  ]);
  const report = runEval({ events, cases });
  assert.equal(report.total, 1);
  assert.equal(report.passed, 0);
  assert.equal(report.failed, 1);
  assert.equal(report.rows[0].id, 'X-1');
  assert.equal(report.rows[0].pass, false);
  assert.deepEqual(report.rows[0].missing, ['不存在的id']);
  assert.deepEqual(report.rows[0].got, search(events, '兔子').results.map((entry) => entry.id));
  assert.ok(report.rows[0].got.includes('e1'));
});

test('runEval 自造失败：expect [] 但结果非空 → fail；结果空 → pass', () => {
  const seen = [];
  const events = deepFreeze([]);
  const cases = deepFreeze([
    { id: 'AB-1', kind: 'abstain', query: 'q1', expect: [] },
    { id: 'AB-2', kind: 'abstain', query: 'q2', expect: [] },
  ]);
  const report = runEval({
    events,
    cases,
    searchImpl: (receivedEvents, query) => {
      seen.push([receivedEvents, query]);
      return query === 'q1' ? { results: [{ id: 'e1' }, { id: 'e2' }] } : { results: [] };
    },
  });
  assert.equal(report.total, 2);
  assert.equal(report.passed, 1);
  assert.equal(report.failed, 1);
  assert.equal(report.rows[0].pass, false);
  assert.deepEqual(report.rows[0].got, ['e1', 'e2']);
  assert.deepEqual(report.rows[0].missing, []);
  assert.equal(report.rows[1].pass, true);
  assert.deepEqual(report.rows[1].got, []);
  assert.deepEqual(seen, [[events, 'q1'], [events, 'q2']]);
  assert.equal(seen[0][0], events);
});

test('runEval 自造失败：searchImpl 抛错 → pass false、got []、missing expect，不中断其他用例', () => {
  const cases = deepFreeze([
    { id: 'T-1', kind: 'proper-noun', query: 'boom', expect: ['e1', 'e2'] },
    { id: 'T-2', kind: 'proper-noun', query: 'ok', expect: ['e3'] },
  ]);
  let calls = 0;
  let report;
  assert.doesNotThrow(() => {
    report = runEval({
      events: deepFreeze([]),
      cases,
      searchImpl: (receivedEvents, query) => {
        calls += 1;
        if (query === 'boom') throw new Error('炸了');
        return { results: [{ id: 'e3' }] };
      },
    });
  });
  assert.equal(calls, 2);
  assert.equal(report.total, 2);
  assert.equal(report.passed, 1);
  assert.equal(report.failed, 1);
  assert.deepEqual(report.rows[0], {
    id: 'T-1', kind: 'proper-noun', query: 'boom', pass: false, got: [], missing: ['e1', 'e2'],
  });
  assert.equal(report.rows[1].pass, true);
  assert.deepEqual(report.rows[1].got, ['e3']);
});

test('failedCases 只回失败项：新数组；坏输入 → []', () => {
  const report = runEval({
    events: deepFreeze([]),
    cases: deepFreeze([
      { id: 'F-1', kind: 'proper-noun', query: 'a', expect: ['x'] },
      { id: 'P-1', kind: 'abstain', query: 'b', expect: [] },
      { id: 'F-2', kind: 'revision-chain', query: 'c', expect: ['y'] },
    ]),
    searchImpl: () => ({ results: [] }),
  });
  const failed = failedCases(report);
  assert.notEqual(failed, report.rows);
  assert.deepEqual(failed.map((row) => row.id), ['F-1', 'F-2']);
  assert.ok(failed.every((row) => row.pass === false));
  assert.deepEqual(failedCases(null), []);
  assert.deepEqual(failedCases(undefined), []);
  assert.deepEqual(failedCases(42), []);
  assert.deepEqual(failedCases('x'), []);
  assert.deepEqual(failedCases({}), []);
  assert.deepEqual(failedCases({ rows: 'nope' }), []);
  assert.deepEqual(failedCases({ rows: [] }), []);
  assert.deepEqual(failedCases([]), []);
});

test('纯函数：深冻结入参不抛、不改入参、两次一致', () => {
  const events = deepFreeze(JSON.parse(JSON.stringify(EVAL_EVENTS)));
  const cases = deepFreeze(JSON.parse(JSON.stringify(EVAL_CASES)));
  const beforeEvents = JSON.stringify(events);
  const beforeCases = JSON.stringify(cases);
  const options = deepFreeze({ events, cases, searchImpl: search });
  let first;
  assert.doesNotThrow(() => { first = runEval(options); });
  const second = runEval({ events, cases });
  assert.deepEqual(first, second);
  assert.equal(first.failed, 0);
  assert.equal(JSON.stringify(events), beforeEvents);
  assert.equal(JSON.stringify(cases), beforeCases);
  assert.deepEqual(runEval(), runEval());
  const frozenReport = deepFreeze({
    total: 1, passed: 0, failed: 1,
    rows: [{ id: 'z', kind: 'abstain', query: 'q', pass: false, got: [], missing: [] }],
  });
  const failed = failedCases(frozenReport);
  assert.equal(failed.length, 1);
  assert.notEqual(failed, frozenReport.rows);
  assert.equal(failed[0].id, 'z');
  const snapEvents = JSON.stringify(EVAL_EVENTS);
  const snapCases = JSON.stringify(EVAL_CASES);
  runEval();
  assert.equal(JSON.stringify(EVAL_EVENTS), snapEvents);
  assert.equal(JSON.stringify(EVAL_CASES), snapCases);
});
