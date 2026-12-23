import test from 'node:test';
import assert from 'node:assert/strict';

import { SCOPE_EVAL_EVENTS, SCOPE_EVAL_CASES, runScopeEval, scopeEvalPassed } from '../../tools/offline/scopeeval.js';
import { search } from '../../src/search.js';
import { filterReadable } from '../../src/acl.js';
import { validateEvent } from '../../src/event.js';

const READ_SCOPES = Object.freeze(['public', 'owner', 'person:p1', 'group:g1']);
const EVENT_IDS = new Set(SCOPE_EVAL_EVENTS.map((event) => event.id));
const KIND_BY_ID = new Map(SCOPE_EVAL_EVENTS.map((event) => [event.id, event.audience.kind]));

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
  return Object.isFrozen(value) && Object.keys(value).every((key) => isDeepFrozen(value[key], seen));
}

function revokedProxy() {
  const revocable = Proxy.revocable([], {});
  revocable.revoke();
  return revocable.proxy;
}

test('SCOPE_EVAL_EVENTS：≥6 条、深冻结、字段合法、四类 audience 齐、同一查询命中多 scope', () => {
  assert.ok(Array.isArray(SCOPE_EVAL_EVENTS) && SCOPE_EVAL_EVENTS.length >= 6 && isDeepFrozen(SCOPE_EVAL_EVENTS));
  const ids = new Set();
  const kinds = new Set();
  for (const event of SCOPE_EVAL_EVENTS) {
    assert.equal(typeof event.id, 'string'); assert.ok(event.id.length > 0 && !ids.has(event.id), `事件 id 重复或空：${event.id}`);
    ids.add(event.id);
    const valid = validateEvent(event);
    assert.equal(valid.ok, true, `${event.id} 字段不合法：${JSON.stringify(valid.problems)}`);
    kinds.add(event.audience.kind);
  }
  for (const kind of ['public', 'owner', 'person', 'group']) assert.ok(kinds.has(kind), `缺 ${kind} audience`);
  const hitKinds = new Set(search(SCOPE_EVAL_EVENTS, '灯塔').results.map((hit) => KIND_BY_ID.get(hit.id)));
  assert.equal(hitKinds.size, 4, `「灯塔」命中 scope=${[...hitKinds].join(',')}`);
});

test('SCOPE_EVAL_CASES：≥8 条、深冻结、id 唯一、四类 readScopes 齐、expect/forbid 合法不重叠', () => {
  assert.ok(Array.isArray(SCOPE_EVAL_CASES) && SCOPE_EVAL_CASES.length >= 8 && isDeepFrozen(SCOPE_EVAL_CASES));
  const ids = new Set();
  const scopes = new Set();
  for (const item of SCOPE_EVAL_CASES) {
    assert.deepEqual(Object.keys(item).sort(), ['expect', 'forbid', 'id', 'query', 'readScopes']);
    assert.equal(typeof item.id, 'string'); assert.ok(item.id.length > 0 && !ids.has(item.id), `用例 id 重复或空：${item.id}`);
    ids.add(item.id);
    assert.ok(typeof item.query === 'string' && item.query.trim() !== '', `${item.id} query 为空`);
    assert.ok(Array.isArray(item.readScopes) && item.readScopes.every((scope) => READ_SCOPES.includes(scope)));
    for (const scope of item.readScopes) scopes.add(scope);
    for (const list of [item.expect, item.forbid]) {
      assert.ok(Array.isArray(list) && list.every((ref) => typeof ref === 'string'), `${item.id} 列表非法`);
      for (const ref of list) assert.ok(EVENT_IDS.has(ref), `${item.id} 引用了不存在的事件 ${ref}`);
    }
    for (const ref of item.expect) assert.ok(!item.forbid.includes(ref), `${item.id} expect/forbid 重叠：${ref}`);
  }
  for (const scope of READ_SCOPES) assert.ok(scopes.has(scope), `缺 readScopes ${scope}`);
});

test('默认数据：search + filterReadable 真链路每条用例都过（expect 全在、forbid 全不在）', () => {
  const bySeq = new Map(SCOPE_EVAL_EVENTS.map((event) => [event.seq, event]));
  for (const item of SCOPE_EVAL_CASES) {
    const events = search(SCOPE_EVAL_EVENTS, item.query).results.map((hit) => bySeq.get(hit.seq));
    const got = filterReadable(events, item.readScopes).map((event) => event.id);
    for (const ref of item.expect) assert.ok(got.includes(ref), `${item.id} 缺 ${ref}（got=${got.join(',')}）`);
    for (const ref of item.forbid) assert.ok(!got.includes(ref), `${item.id} 泄漏 ${ref}（got=${got.join(',')}）`);
  }
});

test('runScopeEval 默认：failed 0、leaks 0、total === CASES.length、passed === total、rows 字段齐、public 行只含 public', () => {
  const report = runScopeEval();
  console.log(`scopeeval default: total=${report.total} passed=${report.passed} failed=${report.failed} leaks=${report.leaks}`);
  assert.equal(report.failed, 0);
  assert.equal(report.leaks, 0);
  assert.equal(report.total, SCOPE_EVAL_CASES.length);
  assert.equal(report.passed, report.total);
  assert.equal(report.rows.length, SCOPE_EVAL_CASES.length);
  report.rows.forEach((row, index) => {
    assert.deepEqual(Object.keys(row).sort(), ['got', 'id', 'leaked', 'missing', 'pass', 'query', 'readScopes']);
    assert.equal(row.id, SCOPE_EVAL_CASES[index].id);
    assert.equal(row.query, SCOPE_EVAL_CASES[index].query);
    assert.deepEqual(row.readScopes, SCOPE_EVAL_CASES[index].readScopes);
    assert.equal(row.pass, true);
    assert.ok(Array.isArray(row.got) && row.got.length > 0);
    assert.deepEqual(row.missing, []);
    assert.deepEqual(row.leaked, []);
  });
  const publicRows = report.rows.filter((row) => row.readScopes.length === 1 && row.readScopes[0] === 'public');
  assert.ok(publicRows.length >= 1);
  for (const row of publicRows) {
    for (const id of row.got) assert.equal(KIND_BY_ID.get(id), 'public', `${row.id} 读到了非 public 的 ${id}`);
    for (const id of ['se-02', 'se-03', 'se-04', 'se-06', 'se-08']) assert.ok(!row.got.includes(id), `${row.id} 泄漏 ${id}`);
  }
  assert.equal(scopeEvalPassed(report), true);
});

test('runScopeEval 自造：forbid 命中 → leaked 含它、pass false、leaks 1；owner id 在 public 读上下文被滤掉不漏', () => {
  const leak = runScopeEval({ cases: [{ id: 'L-1', query: '灯塔', readScopes: ['public'], expect: ['se-05'], forbid: ['se-01'] }] });
  assert.equal(leak.total, 1); assert.equal(leak.passed, 0); assert.equal(leak.failed, 1); assert.equal(leak.leaks, 1);
  assert.equal(leak.rows[0].pass, false); assert.deepEqual(leak.rows[0].leaked, ['se-01']); assert.deepEqual(leak.rows[0].missing, []);
  assert.ok(leak.rows[0].got.includes('se-05') && leak.rows[0].got.includes('se-01'));
  assert.equal(scopeEvalPassed(leak), false);

  const clean = runScopeEval({ cases: [{ id: 'L-2', query: '灯塔', readScopes: ['public'], expect: ['se-01'], forbid: ['se-02', 'se-03', 'se-04'] }] });
  assert.equal(clean.failed, 0); assert.equal(clean.leaks, 0);
  assert.equal(clean.rows[0].pass, true); assert.deepEqual(clean.rows[0].leaked, []);
  for (const id of clean.rows[0].got) assert.equal(KIND_BY_ID.get(id), 'public');

  const custom = runScopeEval({
    events: deepFreeze([]),
    cases: [{ id: 'E-1', query: 'q', readScopes: ['public'], expect: ['p-1'], forbid: ['o-1'] }],
    searchImpl: () => ({ results: [{ id: 'o-1', audience: { kind: 'owner', id: null } }, { id: 'p-1', audience: { kind: 'public', id: null } }] }),
  });
  assert.deepEqual(custom.rows[0].got, ['p-1']);
  assert.equal(custom.rows[0].pass, true);
});

test('expect 缺 → missing 含它（保序）、pass false', () => {
  const report = runScopeEval({ cases: [{ id: 'M-1', query: '灯塔', readScopes: ['public'], expect: ['没-A', 'se-05', '没-B'], forbid: [] }] });
  assert.equal(report.failed, 1); assert.equal(report.leaks, 0);
  assert.equal(report.rows[0].pass, false);
  assert.deepEqual(report.rows[0].missing, ['没-A', '没-B']);
  assert.deepEqual(report.rows[0].leaked, []);
  assert.ok(report.rows[0].got.includes('se-05'));
});

test('searchImpl 抛错 / 坏返回 / 非函数 / results getter 抛错：不抛、pass false、got []、missing 是 expect 拷贝', () => {
  let calls = 0;
  let report;
  assert.doesNotThrow(() => {
    report = runScopeEval({
      cases: [
        { id: 'T-1', query: 'q1', readScopes: ['public'], expect: ['se-01'], forbid: ['se-02'] },
        { id: 'T-2', query: 'q2', readScopes: ['public'], expect: [], forbid: [] },
      ],
      searchImpl: () => { calls += 1; throw new Error('炸了'); },
    });
  });
  assert.equal(calls, 2);
  assert.deepEqual(report.rows[0], { id: 'T-1', query: 'q1', readScopes: ['public'], pass: false, got: [], missing: ['se-01'], leaked: [] });
  assert.equal(report.rows[1].pass, false); assert.deepEqual(report.rows[1].got, []); assert.deepEqual(report.rows[1].missing, []);
  assert.equal(report.failed, 2); assert.equal(report.leaks, 0);

  const oneCase = [{ id: 'B-1', query: 'q', readScopes: ['public'], expect: ['se-01'], forbid: [] }];
  for (const bad of [null, undefined, {}, { results: 'nope' }, { results: null }, { results: 42 }]) {
    let rep;
    assert.doesNotThrow(() => { rep = runScopeEval({ cases: oneCase, searchImpl: () => bad }); });
    assert.deepEqual(rep.rows[0].got, [], `坏返回 ${String(bad)}`);
    assert.equal(rep.rows[0].pass, false);
    assert.deepEqual(rep.rows[0].missing, ['se-01']);
    assert.deepEqual(rep.rows[0].leaked, []);
  }
  let nonFn;
  assert.doesNotThrow(() => { nonFn = runScopeEval({ cases: oneCase, searchImpl: null }); });
  assert.equal(nonFn.rows[0].pass, false); assert.deepEqual(nonFn.rows[0].got, []);
  let getterRep;
  assert.doesNotThrow(() => {
    getterRep = runScopeEval({ cases: oneCase, searchImpl: () => ({ get results() { throw new Error('getter 炸'); } }) });
  });
  assert.equal(getterRep.rows[0].pass, false); assert.deepEqual(getterRep.rows[0].got, []);
});

test('scopeEvalPassed：正常 report → true；total 0 / 失败 / 泄漏 / 坏输入 → false，永不抛', () => {
  assert.equal(scopeEvalPassed(runScopeEval()), true);
  assert.equal(scopeEvalPassed({ total: 1, passed: 1, failed: 0, leaks: 0 }), true);
  assert.equal(scopeEvalPassed({ total: 0, passed: 0, failed: 0, leaks: 0 }), false);
  assert.equal(scopeEvalPassed({ total: 3, passed: 2, failed: 1, leaks: 0 }), false);
  assert.equal(scopeEvalPassed({ total: 3, passed: 3, failed: 0, leaks: 1 }), false);
  assert.equal(scopeEvalPassed({ total: 3, passed: 3, failed: 0 }), false);
  for (const bad of [null, undefined, 42, 'x', [], true, {}, { rows: [] }]) {
    assert.doesNotThrow(() => assert.equal(scopeEvalPassed(bad), false));
  }
  assert.equal(scopeEvalPassed({ get total() { throw new Error('炸'); }, failed: 0, leaks: 0 }), false);
  assert.equal(scopeEvalPassed(revokedProxy()), false);
});

test('纯函数：不改入参、两次一致、深冻结入参不抛；稀疏 / getter 抛错 / 撤销 Proxy 不抛', () => {
  const events = deepFreeze(JSON.parse(JSON.stringify(SCOPE_EVAL_EVENTS)));
  const cases = deepFreeze(JSON.parse(JSON.stringify(SCOPE_EVAL_CASES)));
  const beforeEvents = JSON.stringify(events);
  const beforeCases = JSON.stringify(cases);
  let first;
  assert.doesNotThrow(() => { first = runScopeEval(deepFreeze({ events, cases })); });
  const second = runScopeEval({ events, cases });
  assert.deepEqual(first, second);
  assert.equal(first.failed, 0); assert.equal(first.leaks, 0);
  assert.equal(JSON.stringify(events), beforeEvents);
  assert.equal(JSON.stringify(cases), beforeCases);

  const sparseCases = [];
  sparseCases.length = 2;
  let sparseRep;
  assert.doesNotThrow(() => { sparseRep = runScopeEval({ events: deepFreeze([]), cases: sparseCases }); });
  assert.equal(sparseRep.total, 2);
  assert.ok(sparseRep.rows.every((row) => row.pass === false));
  const sparseEvents = [];
  sparseEvents.length = 2;
  assert.doesNotThrow(() => runScopeEval({
    events: sparseEvents,
    cases: [{ id: 'S-1', query: '灯塔', readScopes: ['public'], expect: ['se-01'] }],
  }));
  let getterRep;
  assert.doesNotThrow(() => {
    getterRep = runScopeEval({ cases: [{ id: 'G-1', get query() { throw new Error('getter 炸'); }, readScopes: ['public'], expect: ['se-01'], forbid: [] }] });
  });
  assert.equal(getterRep.total, 1);
  assert.equal(getterRep.rows[0].pass, false);
  assert.deepEqual(getterRep.rows[0].got, []);
  const badEvent = { id: 'x', seq: 1, get body() { throw new Error('body 炸'); } };
  assert.doesNotThrow(() => runScopeEval({
    events: [badEvent],
    cases: [{ id: 'G-2', query: '灯塔', readScopes: ['public'], expect: ['se-01'] }],
  }));
  let optionGetterRep;
  assert.doesNotThrow(() => { optionGetterRep = runScopeEval({ get cases() { throw new Error('options 炸'); } }); });
  assert.equal(optionGetterRep.failed, 0);
  const revokedEventsRep = runScopeEval({
    events: revokedProxy(),
    cases: [{ id: 'R-1', query: '灯塔', readScopes: ['public'], expect: ['se-01'] }],
  });
  assert.equal(revokedEventsRep.rows[0].pass, false); assert.deepEqual(revokedEventsRep.rows[0].got, []);
  const revokedCasesRep = runScopeEval({ cases: revokedProxy() });
  assert.equal(revokedCasesRep.total, 0); assert.equal(scopeEvalPassed(revokedCasesRep), false);
  assert.doesNotThrow(() => runScopeEval(revokedProxy()));
});
