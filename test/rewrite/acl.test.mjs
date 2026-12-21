import test from 'node:test';
import assert from 'node:assert/strict';

import {
  scopeOf, parseScope, canRead, filterReadable, partitionByAudience, deriveAudiences,
} from '../../src/acl.js';

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

test('scopeOf: owner/public/person/group 与坏 audience → null', () => {
  assert.equal(scopeOf({ kind: 'owner', id: null }), 'owner');
  assert.equal(scopeOf({ kind: 'public', id: null }), 'public');
  assert.equal(scopeOf({ kind: 'person', id: 'p1' }), 'person:p1');
  assert.equal(scopeOf({ kind: 'group', id: 'g1' }), 'group:g1');
  assert.equal(scopeOf({ kind: 'person' }), null);
  assert.equal(scopeOf({ kind: 'person', id: '' }), null);
  assert.equal(scopeOf({ kind: 'group', id: 7 }), null);
  assert.equal(scopeOf({ kind: 'unknown', id: 'x' }), null);
  assert.equal(scopeOf(null), null);
  assert.equal(scopeOf(undefined), null);
  assert.equal(scopeOf('owner'), null);
  assert.equal(scopeOf([]), null);
});

test('parseScope: 规范 scope 原样返回，坏文本 → null', () => {
  assert.equal(parseScope('owner'), 'owner');
  assert.equal(parseScope('public'), 'public');
  assert.equal(parseScope('person:p1'), 'person:p1');
  assert.equal(parseScope('group:g1'), 'group:g1');
  assert.equal(parseScope('person:'), null);
  assert.equal(parseScope('group:'), null);
  assert.equal(parseScope(''), null);
  assert.equal(parseScope('bogus'), null);
  assert.equal(parseScope(null), null);
  assert.equal(parseScope(42), null);
});

test('canRead: 每个读 scope 单独 ⊆ 数据 scope，public 顶元，空读/非数组/非法 → false', () => {
  assert.equal(canRead(['owner'], ['owner']), true);
  assert.equal(canRead(['owner'], ['public']), true);
  assert.equal(canRead(['public'], ['owner']), false);
  assert.equal(canRead(['person:p1'], ['group:g1']), false);
  assert.equal(canRead(['person:p1', 'group:g1'], ['person:p1']), false);
  assert.equal(canRead(['person:p1'], ['person:p1', 'group:g1']), true);
  assert.equal(canRead(['public'], ['public']), true);
  assert.equal(canRead(['owner'], ['person:p1', 'public']), true);
  assert.equal(canRead([], ['owner']), false);
  assert.equal(canRead(['owner'], []), false);
  assert.equal(canRead('owner', ['owner']), false);
  assert.equal(canRead(['owner'], 'owner'), false);
  assert.equal(canRead([], []), false);
  assert.equal(canRead(['bogus'], ['bogus']), false);
  assert.equal(canRead(['bogus'], ['public']), false);
  assert.equal(canRead(['owner', 1], ['owner']), false);
  assert.equal(canRead(['owner'], ['owner', null]), false);
});

test('filterReadable: 按 source_audiences 或 audience 过滤、坏项不返回、保序、不改入参', () => {
  const a = { id: 'a', source_audiences: ['owner'] };
  const b = { id: 'b', source_audiences: ['public'] };
  const c = { id: 'c', audience: { kind: 'owner', id: null } };
  const bad = { id: 'bad' };
  const items = deepFreeze([a, bad, b, c]);
  const readOwner = filterReadable(items, ['owner']);
  assert.deepEqual(readOwner.map((x) => x.id), ['a', 'b', 'c']);
  assert.equal(readOwner[0], a);
  assert.equal(readOwner[1], b);
  assert.equal(readOwner[2], c);
  const readPublic = filterReadable(items, ['public']);
  assert.deepEqual(readPublic.map((x) => x.id), ['b']);
  assert.equal(items.length, 4);
});

test('filterReadable: 多项 source_audiences 逐项 ⊆；坏字段/非对象不返回；空读不返回', () => {
  const mixed = { id: 'm', source_audiences: ['person:p1', 'group:g1'] };
  const single = { id: 's', source_audiences: ['person:p1'] };
  const items = [mixed, single, null, 'x', { id: 'bad', source_audiences: 'owner' },
    { id: 'bad2', source_audiences: ['bogus'] }, { id: 'bad3', audience: { kind: 'person' } }];
  assert.deepEqual(filterReadable(items, ['person:p1']).map((x) => x.id), ['m', 's']);
  assert.deepEqual(filterReadable(items, ['person:p1', 'group:g1']).map((x) => x.id), ['m']);
  assert.deepEqual(filterReadable(items, ['group:g1']).map((x) => x.id), ['m']);
  assert.deepEqual(filterReadable(items, []), []);
  assert.deepEqual(filterReadable(items, ['public']), []);
  assert.deepEqual(filterReadable('nope', ['owner']), []);
});

test('partitionByAudience: 按 scope 升序分组、坏 audience 进 problems、组内保序、空数组', () => {
  const e1 = { seq: 1, audience: { kind: 'owner', id: null } };
  const e2 = { seq: 2, audience: { kind: 'public', id: null } };
  const e3 = { seq: 3, audience: { kind: 'person', id: 'p1' } };
  const e4 = { seq: 4, audience: { kind: 'person' } };
  const e5 = { seq: 5, audience: { kind: 'owner', id: null } };
  const out = partitionByAudience(deepFreeze([e1, e4, e2, e3, e5]));
  assert.deepEqual(out.partitions.map((p) => p.scope), ['owner', 'person:p1', 'public']);
  assert.deepEqual(out.partitions[0].events.map((e) => e.seq), [1, 5]);
  assert.deepEqual(out.partitions[1].events.map((e) => e.seq), [3]);
  assert.deepEqual(out.partitions[2].events.map((e) => e.seq), [2]);
  assert.equal(out.partitions[0].events[0], e1);
  assert.equal(out.problems.length, 1);
  assert.equal(out.problems[0].seq, 4);
  assert.equal(typeof out.problems[0].why, 'string');
  assert.deepEqual(partitionByAudience([]), { partitions: [], problems: [] });
  assert.deepEqual(partitionByAudience(null), { partitions: [], problems: [] });
});

test('deriveAudiences: 去重升序、mixed 只在多 scope 时为 true、坏 → empty', () => {
  const owner = { audience: { kind: 'owner', id: null } };
  const person = { audience: { kind: 'person', id: 'p1' } };
  const pub = { audience: { kind: 'public', id: null } };
  assert.deepEqual(deriveAudiences([owner, owner]), { scopes: ['owner'], mixed: false });
  assert.deepEqual(deriveAudiences([pub, owner, person, owner]),
    { scopes: ['owner', 'person:p1', 'public'], mixed: true });
  assert.deepEqual(deriveAudiences([]), { scopes: [], mixed: false });
  assert.deepEqual(deriveAudiences([{ audience: { kind: 'bogus' } }, null, 'x']), { scopes: [], mixed: false });
  assert.deepEqual(deriveAudiences('nope'), { scopes: [], mixed: false });
});

test('纯函数：深冻结入参不抛、两次一致；稀疏数组/getter 抛错/撤销 Proxy 不抛', () => {
  const frozenAudience = deepFreeze({ kind: 'group', id: 'g1' });
  assert.equal(scopeOf(frozenAudience), 'group:g1');
  assert.equal(scopeOf(frozenAudience), scopeOf(frozenAudience));

  const frozenEvents = deepFreeze([
    { seq: 1, audience: { kind: 'owner', id: null } },
    { seq: 2, audience: { kind: 'public', id: null } },
  ]);
  assert.deepEqual(partitionByAudience(frozenEvents), partitionByAudience(frozenEvents));
  assert.deepEqual(deriveAudiences(frozenEvents), deriveAudiences(frozenEvents));

  const throwingKind = { get kind() { throw new Error('boom'); }, id: 'p1' };
  assert.equal(scopeOf(throwingKind), null);
  const throwingItem = { get source_audiences() { throw new Error('boom'); } };
  const items = [throwingItem, { id: 'ok', source_audiences: ['owner'] }];
  assert.deepEqual(filterReadable(items, ['owner']).map((x) => x.id), ['ok']);
  const throwingEvents = [throwingItem, { seq: 9, audience: { kind: 'owner', id: null } }];
  assert.equal(partitionByAudience(throwingEvents).problems.length, 1);
  assert.deepEqual(partitionByAudience(throwingEvents).partitions.map((p) => p.scope), ['owner']);
  assert.deepEqual(deriveAudiences(throwingEvents), { scopes: ['owner'], mixed: false });

  const sparseItems = [1, , 3];
  assert.deepEqual(filterReadable(sparseItems, ['owner']), []);
  const sparseScope = [1, , 3];
  assert.equal(canRead(sparseScope, ['owner']), false);
  assert.equal(canRead(['owner'], sparseScope), false);

  assert.equal(scopeOf(revokedProxy()), null);
  assert.equal(parseScope(revokedProxy()), null);
  assert.equal(canRead(revokedProxy([]), ['owner']), false);
  assert.equal(canRead(['owner'], revokedProxy(['public'])), false);
  assert.deepEqual(filterReadable(revokedProxy([]), ['owner']), []);
  assert.deepEqual(partitionByAudience(revokedProxy([{ seq: 1 }])), { partitions: [], problems: [] });
  assert.deepEqual(deriveAudiences(revokedProxy([{ audience: { kind: 'owner' } }])), { scopes: [], mixed: false });

  // 撤销 Proxy 作为数组元素：不抛，进 problems/跳过
  const proxyItem = revokedProxy({ kind: 'owner', id: null });
  assert.deepEqual(filterReadable([proxyItem], ['owner']), []);
  const badEvent = partitionByAudience([proxyItem, { seq: 2, audience: { kind: 'owner', id: null } }]);
  assert.equal(badEvent.problems.length, 1);
  assert.deepEqual(badEvent.partitions.map((p) => p.scope), ['owner']);
});
