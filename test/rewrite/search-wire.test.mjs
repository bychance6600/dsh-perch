import test from 'node:test';
import assert from 'node:assert/strict';

import { search } from '../../src/search.js';
import { taintState } from '../../src/taint.js';
import { isPerchError } from '../../src/errors.js';

const TS = '2026-12-14T10:00:00+08:00';
const QUERY = '灯塔信号';

const ev = (seq, body, over = {}) => ({ seq, id: `e${seq}`, ts: TS, body, tags: [], source: { kind: 'her' }, ...over });

/** 四类 audience 各 1 条，body 各不相同且都含查询词「灯塔信号」。 */
function baseEvents() {
  return [
    ev(1, '今天看到灯塔信号亮了一下', { audience: { kind: 'public' } }),
    ev(2, '昨晚的灯塔信号照在窗边', { audience: { kind: 'owner' } }),
    ev(3, '路口的灯塔信号扫过水面', { audience: { kind: 'person', id: 'p1' } }),
    ev(4, '远处的灯塔信号落在山上', { audience: { kind: 'group', id: 'g1' } }),
  ];
}

function taintE2(events) {
  Object.assign(events.find((e) => e.id === 'e2'), { taint: 'untrusted', taint_refs: ['src'] });
  return events;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const ids = (out) => out.results.map((r) => r.id);
const isBadArg = (err) => isPerchError(err) && err.code === 'E_BAD_ARGUMENT';

test('ACL 生效：readScopes 给了就按读上下文过滤 results（四类 audience、保序）', () => {
  const events = baseEvents();
  assert.deepEqual(ids(search(events, QUERY, { readScopes: ['public'] })), ['e1']);
  assert.deepEqual(ids(search(events, QUERY, { readScopes: ['owner'] })), ['e1', 'e2']);
  assert.deepEqual(ids(search(events, QUERY, { readScopes: ['person:p1'] })), ['e1', 'e3']);
  assert.deepEqual(ids(search(events, QUERY, { readScopes: ['group:g1'] })), ['e1', 'e4']);
  const owner = search(events, QUERY, { readScopes: ['owner'] });
  assert.equal(owner.abstained, false);
  assert.equal(owner.reason, null);
  assert.deepEqual(owner.layersUsed, ['L0']);
});

test('不传 readScopes / withTaint：旧行为，含全部 4 条，输出恰 5 键且无 tainted', () => {
  const events = baseEvents();
  const out = search(events, QUERY);
  assert.deepEqual(ids(out), ['e1', 'e2', 'e3', 'e4']);
  assert.equal(out.abstained, false);
  assert.equal(out.reason, null);
  assert.deepEqual(Object.keys(out).sort(), ['abstained', 'guesses', 'layersUsed', 'reason', 'results']);
  assert.equal(Object.hasOwn(out, 'tainted'), false);
});

test('滤空 → acl-filtered：保留该分支原 layersUsed/guesses，不换层重查', () => {
  const events = [ev(2, '昨晚的灯塔信号照在窗边', { audience: { kind: 'owner' } })];
  const out = search(events, QUERY, { readScopes: ['public'] });
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'acl-filtered');
  assert.deepEqual(out.layersUsed, ['L0']);
  assert.deepEqual(out.guesses, []);
  assert.equal(Object.hasOwn(out, 'tainted'), false);
});

test('limit 先截断后过滤、不补：不可读命中占满 top 时直接 acl-filtered', () => {
  const events = [
    ev(1, '今天看到灯塔信号亮了一下', { audience: { kind: 'public' }, ts: '2026-12-14T10:00:00+08:00' }),
    ev(2, '昨晚的灯塔信号照在窗边', { audience: { kind: 'owner' }, ts: '2026-12-14T11:00:00+08:00' }),
  ];
  const limit1 = search(events, QUERY, { limit: 1, readScopes: ['public'] });
  assert.deepEqual(limit1.results, []);
  assert.equal(limit1.abstained, true);
  assert.equal(limit1.reason, 'acl-filtered');
  assert.deepEqual(limit1.layersUsed, ['L0']);
  const events3 = baseEvents();
  events3[1].ts = '2026-12-14T11:00:00+08:00';
  const limit2 = search(events3, QUERY, { limit: 2, readScopes: ['public'] });
  assert.deepEqual(ids(limit2), ['e1']);
  assert.equal(limit2.abstained, false);
  assert.equal(limit2.reason, null);
});

test('还原不到原事件 → 不可读：hit 的 seq/id 在出口与 events 对不上就滤空', () => {
  let swapped = false;
  const event = {
    ts: TS, tags: [], body: '今晚的灯塔信号照在窗边', audience: { kind: 'public' },
    get seq() { return swapped ? 99 : 1; }, get id() { return swapped ? 'ghost' : 'e1'; },
  };
  // embed 在 L0 聚合之后、出口过滤之前被调用：换掉事件的 seq/id，hit 固化的 seq=1/id=e1 就还原不到原事件。
  const out = search([event], QUERY, { readScopes: ['public'], embed: () => { swapped = true; return [1, 0]; } });
  assert.deepEqual(out.results, []);
  assert.equal(out.abstained, true);
  assert.equal(out.reason, 'acl-filtered');
  assert.ok(out.layersUsed.includes('L0'));
});

test('withTaint:true → tainted 只含 results 里仍 active 受污染的 id（仅 e2）；非 true 不加字段', () => {
  const events = taintE2(baseEvents());
  const out = search(events, QUERY, { withTaint: true });
  assert.deepEqual(ids(out), ['e1', 'e2', 'e3', 'e4']); // 只标不删
  assert.deepEqual(out.tainted, ['e2']);
  for (const options of [{ withTaint: false }, {}, undefined]) {
    assert.equal(Object.hasOwn(options === undefined ? search(events, QUERY) : search(events, QUERY, options), 'tainted'), false);
  }
});

test('tainted 保序去重：results 里重复的 id 只出一次，顺序按 results', () => {
  const events = [
    ev(1, '灯塔信号甲', { id: 'dup', ts: '2026-12-14T10:00:03+08:00', taint: 'untrusted', taint_refs: ['s'], audience: { kind: 'public' } }),
    ev(2, '灯塔信号乙', { id: 'e2', ts: '2026-12-14T10:00:02+08:00', taint: 'untrusted', taint_refs: ['s'], audience: { kind: 'public' } }),
    ev(3, '灯塔信号丙', { id: 'dup', ts: '2026-12-14T10:00:01+08:00', taint: 'untrusted', taint_refs: ['s'], audience: { kind: 'public' } }),
  ];
  const out = search(events, QUERY, { withTaint: true });
  assert.deepEqual(ids(out), ['dup', 'e2', 'dup']);
  assert.deepEqual(out.tainted, ['dup', 'e2']);
});

test('消解后不算：taint-cleared 之后 taintState.active 不含 e2，tainted 不含 e2 且 e2 仍在 results', () => {
  const events = taintE2(baseEvents());
  events.push({
    seq: 9, id: 'c1', ts: '2026-12-14T11:00:00+08:00', type: 'taint-cleared', refs: ['e2'], tags: [], source: { kind: 'her' },
    body: JSON.stringify({ target_refs: ['e2'], review_refs: ['r1'], stance: 's', scope: 's', cleared_by: 'her', evidence_refs: ['x'] }),
  });
  assert.ok(!taintState(events).active.includes('e2'));
  const out = search(events, QUERY, { withTaint: true });
  assert.deepEqual(out.tainted, []);
  assert.ok(ids(out).includes('e2'));
});

test('组合：ACL 过滤后 tainted 只按最终 results 算；被滤掉的污染条目不出现在 tainted', () => {
  const events = taintE2(baseEvents());
  const out = search(events, QUERY, { readScopes: ['public'], withTaint: true });
  assert.deepEqual(ids(out), ['e1']);
  assert.deepEqual(out.tainted, []);

  const events2 = taintE2(baseEvents());
  Object.assign(events2.find((e) => e.id === 'e1'), { taint: 'untrusted', taint_refs: ['src'] });
  const out2 = search(events2, QUERY, { readScopes: ['public'], withTaint: true });
  assert.deepEqual(ids(out2), ['e1']);
  assert.deepEqual(out2.tainted, ['e1']);

  const onlyE2 = taintE2([ev(2, '昨晚的灯塔信号照在窗边', { audience: { kind: 'owner' } })]);
  const empty = search(onlyE2, QUERY, { readScopes: ['public'], withTaint: true });
  assert.deepEqual(empty.results, []);
  assert.equal(empty.abstained, true);
  assert.equal(empty.reason, 'acl-filtered');
  assert.deepEqual(empty.guesses, []);
  assert.deepEqual(empty.tainted, []);
});

test('L3 分支也走出口过滤：纯指代查询的 results 按 audience 过滤 / 滤空', () => {
  const events = [
    ev(1, '第一次说灯塔信号', { audience: { kind: 'public' } }),
    ev(2, '第二次说灯塔信号', { audience: { kind: 'owner' } }),
  ];
  const kept = search(events, '那次', { readScopes: ['public'] });
  assert.deepEqual(ids(kept), ['e1']);
  assert.equal(kept.abstained, false);
  assert.equal(kept.reason, null);
  assert.deepEqual(kept.layersUsed, ['L3']);
  const ownerOnly = [ev(2, '第二次说灯塔信号', { audience: { kind: 'owner' } })];
  const gone = search(ownerOnly, '那次', { readScopes: ['public'] });
  assert.deepEqual(gone.results, []);
  assert.equal(gone.abstained, true);
  assert.equal(gone.reason, 'acl-filtered');
  assert.deepEqual(gone.layersUsed, ['L3']);
});

test('坏选项：坏 readScopes 不过滤；非 true withTaint 不加字段；getter 抛错不抛', () => {
  const events = baseEvents();
  for (const bad of [[], 'public', null, undefined, ['public', 1], ['public', null], 42, { 0: 'public', length: 1 }]) {
    const out = search(events, QUERY, { readScopes: bad });
    assert.deepEqual(ids(out), ['e1', 'e2', 'e3', 'e4']);
    assert.equal(Object.hasOwn(out, 'tainted'), false);
  }
  for (const bad of ['yes', 1, 0, null, undefined, {}, []]) {
    const out = search(events, QUERY, { withTaint: bad });
    assert.equal(Object.hasOwn(out, 'tainted'), false);
  }
  const throwingReadScopes = new Proxy(['public'], {
    get(target, key) { if (key === '0') throw new Error('readScopes boom'); return target[key]; },
  });
  const proxied = search(events, QUERY, { readScopes: throwingReadScopes });
  assert.deepEqual(ids(proxied), ['e1', 'e2', 'e3', 'e4']);

  const throwingOptions = {
    limit: 10, get readScopes() { throw new Error('readScopes getter boom'); }, get topic() { throw new Error('topic getter boom'); },
    get withTaint() { throw new Error('withTaint getter boom'); },
  };
  const out = search(events, QUERY, throwingOptions);
  assert.deepEqual(ids(out), ['e1', 'e2', 'e3', 'e4']);
  assert.equal(Object.hasOwn(out, 'tainted'), false);

  assert.throws(() => search(events, QUERY, { get limit() { throw new Error('bad limit'); } }), isBadArg);
  assert.throws(() => search(events, QUERY, { limit: -1, readScopes: ['public'] }), isBadArg);
  assert.throws(() => search(null, QUERY, { limit: -1, withTaint: true }), isBadArg);
});

test('纯函数：深冻结入参不改、两次一致（ACL 生效 + withTaint:true）', () => {
  const events = deepFreeze(taintE2(baseEvents()));
  const options = deepFreeze({ limit: 10, readScopes: ['owner'], withTaint: true, aliases: { 灯: '灯塔信号' } });
  const snapshot = JSON.stringify(events);
  const first = search(events, QUERY, options);
  const second = search(events, QUERY, options);
  assert.deepEqual(first, second);
  assert.deepEqual(ids(first), ['e1', 'e2']);
  assert.deepEqual(first.tainted, ['e2']);
  assert.equal(JSON.stringify(events), snapshot);
});
