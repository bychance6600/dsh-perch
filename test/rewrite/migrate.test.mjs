import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OLD_ACCOUNT_TAG,
  MIGRATION_RULES,
  PAPER_RULES,
  COVERAGE_ROWS,
  ACCEPTANCE_ITEMS,
  markLegacy,
  isLegacy,
} from '../../src/migrate.js';

test('OLD_ACCOUNT_TAG 是 old-account', () => {
  assert.equal(OLD_ACCOUNT_TAG, 'old-account');
});

test('MIGRATION_RULES：冻结 3 条，值与键对', () => {
  assert.equal(Array.isArray(MIGRATION_RULES), true);
  assert.equal(MIGRATION_RULES.length, 3);
  assert.equal(Object.isFrozen(MIGRATION_RULES), true);
  assert.deepEqual(MIGRATION_RULES, [
    { item: 'raw-events', action: 'move' },
    { item: 'old-derived', action: 'drop' },
    { item: 'legacy-tag', action: 'tag' },
  ]);
  assert.deepEqual(MIGRATION_RULES.map((r) => r.item).sort(), ['legacy-tag', 'old-derived', 'raw-events']);
  for (const rule of MIGRATION_RULES) {
    assert.deepEqual(Object.keys(rule).sort(), ['action', 'item']);
    assert.equal(Object.isFrozen(rule), true);
  }
  assert.throws(() => { MIGRATION_RULES[0].action = 'drop'; }, TypeError);
  assert.equal(MIGRATION_RULES[0].action, 'move');
});

test('PAPER_RULES：冻结 7 条，7 种纸的映射', () => {
  assert.equal(Array.isArray(PAPER_RULES), true);
  assert.equal(PAPER_RULES.length, 7);
  assert.equal(Object.isFrozen(PAPER_RULES), true);
  assert.deepEqual(PAPER_RULES, [
    { item: 'debts', action: 'move' },
    { item: 'worldbook', action: 'move' },
    { item: 'identity-doc', action: 'snapshot' },
    { item: 'seed', action: 'move' },
    { item: 'diary', action: 'move' },
    { item: 'old-prompt', action: 'drop' },
    { item: 'project-docs', action: 'drop' },
  ]);
  const byItem = Object.fromEntries(PAPER_RULES.map((r) => [r.item, r.action]));
  assert.deepEqual(byItem, {
    debts: 'move',
    worldbook: 'move',
    'identity-doc': 'snapshot',
    seed: 'move',
    diary: 'move',
    'old-prompt': 'drop',
    'project-docs': 'drop',
  });
  for (const rule of PAPER_RULES) {
    assert.deepEqual(Object.keys(rule).sort(), ['action', 'item']);
    assert.equal(Object.isFrozen(rule), true);
  }
  assert.throws(() => { PAPER_RULES[0].item = 'x'; }, TypeError);
});

test('COVERAGE_ROWS：冻结 4 行，旧四类逐类有对应物', () => {
  assert.equal(Array.isArray(COVERAGE_ROWS), true);
  assert.equal(COVERAGE_ROWS.length, 4);
  assert.equal(Object.isFrozen(COVERAGE_ROWS), true);
  assert.deepEqual(COVERAGE_ROWS, [
    { old: 'judgment', newPath: 'judgment 事件（补丁 1）+ 反思/她是谁' },
    { old: 'self-statement', newPath: 'selfpage.selfStatements' },
    { old: 'milestone', newPath: 'selfpage.milestones' },
    { old: 'relationship', newPath: 'relation.relationSignals' },
  ]);
  assert.deepEqual(COVERAGE_ROWS.map((r) => r.old).sort(), ['judgment', 'milestone', 'relationship', 'self-statement']);
  for (const row of COVERAGE_ROWS) {
    assert.deepEqual(Object.keys(row).sort(), ['newPath', 'old']);
    assert.ok(typeof row.newPath === 'string' && row.newPath.trim().length > 0);
    assert.equal(Object.isFrozen(row), true);
  }
  assert.throws(() => { COVERAGE_ROWS[0].newPath = '无'; }, TypeError);
});

test('ACCEPTANCE_ITEMS：冻结 8 个 id', () => {
  assert.equal(Array.isArray(ACCEPTANCE_ITEMS), true);
  assert.equal(ACCEPTANCE_ITEMS.length, 8);
  assert.equal(Object.isFrozen(ACCEPTANCE_ITEMS), true);
  assert.deepEqual(ACCEPTANCE_ITEMS, [
    'no-loss',
    'old-understanding-archived',
    'no-arbitration',
    'coverage-four-rows',
    'she-judges',
    'run-then-sign',
    'revision-has-seat',
    'debts-view',
  ]);
  assert.equal(new Set(ACCEPTANCE_ITEMS).size, 8);
  assert.throws(() => { ACCEPTANCE_ITEMS.push('x'); }, TypeError);
  assert.throws(() => { ACCEPTANCE_ITEMS[0] = 'x'; }, TypeError);
});

test('markLegacy：加 old-account 一次、顺序追加、新拷贝、不改入参', () => {
  const event = { id: 'e1', type: 'utterance', tags: ['migrated', 'seed'] };
  const out = markLegacy(event);
  assert.notEqual(out, event);
  assert.notEqual(out.tags, event.tags);
  assert.deepEqual(out.tags, ['migrated', 'seed', OLD_ACCOUNT_TAG]);
  assert.deepEqual(event.tags, ['migrated', 'seed']);
  assert.equal(event.tags.includes(OLD_ACCOUNT_TAG), false);
  assert.equal(out.id, 'e1');
  assert.equal(out.type, 'utterance');

  const again = markLegacy(out);
  assert.deepEqual(again.tags, ['migrated', 'seed', OLD_ACCOUNT_TAG]);
  assert.equal(again.tags.filter((t) => t === OLD_ACCOUNT_TAG).length, 1);
  assert.notEqual(again.tags, out.tags);
});

test('markLegacy：深冻结事件不抛也不改原对象', () => {
  const tags = Object.freeze(['a']);
  const event = Object.freeze({ id: 'e2', tags });
  const out = markLegacy(event);
  assert.deepEqual(out.tags, ['a', OLD_ACCOUNT_TAG]);
  assert.deepEqual(event.tags, ['a']);
  assert.notEqual(out.tags, tags);
  assert.equal(Object.isFrozen(out.tags), false);
});

test('markLegacy：坏 event → null', () => {
  assert.equal(markLegacy(null), null);
  assert.equal(markLegacy(undefined), null);
  assert.equal(markLegacy('x'), null);
  assert.equal(markLegacy(42), null);
  assert.equal(markLegacy([]), null);
  assert.equal(markLegacy({}), null);
  assert.equal(markLegacy({ tags: 'x' }), null);
  assert.equal(markLegacy({ tags: null }), null);
  assert.equal(markLegacy({ tags: [1] }), null);
  assert.equal(markLegacy(new Date()), null);
});

test('markLegacy：稀疏数组 / getter 抛错 / 撤销 Proxy 不抛', () => {
  const sparse = [];
  sparse[2] = 'a';
  sparse.length = 3;
  assert.doesNotThrow(() => markLegacy({ tags: sparse }));
  assert.equal(markLegacy({ tags: sparse }), null);

  const getterThrows = {};
  Object.defineProperty(getterThrows, 'tags', {
    get() { throw new Error('boom'); },
  });
  assert.equal(markLegacy(getterThrows), null);

  const propThrows = { tags: ['a'] };
  Object.defineProperty(propThrows, 'id', {
    enumerable: true,
    get() { throw new Error('boom'); },
  });
  assert.equal(markLegacy(propThrows), null);

  const { proxy, revoke } = Proxy.revocable({ tags: [] }, {});
  revoke();
  assert.equal(markLegacy(proxy), null);

  const arrGetter = ['ok'];
  Object.defineProperty(arrGetter, 0, {
    get() { throw new Error('boom'); },
  });
  assert.equal(markLegacy({ tags: arrGetter }), null);
});

test('isLegacy：含标签 true；无标签 / 坏值 / null false；永不抛', () => {
  assert.equal(isLegacy({ tags: ['old-account'] }), true);
  assert.equal(isLegacy({ tags: ['x', 'old-account', 'y'] }), true);
  assert.equal(isLegacy({ tags: [] }), false);
  assert.equal(isLegacy({ tags: ['x'] }), false);
  assert.equal(isLegacy({}), false);
  assert.equal(isLegacy(null), false);
  assert.equal(isLegacy(undefined), false);
  assert.equal(isLegacy('old-account'), false);
  assert.equal(isLegacy([]), false);
  assert.equal(isLegacy({ tags: 'old-account' }), false);

  const getterThrows = {};
  Object.defineProperty(getterThrows, 'tags', {
    get() { throw new Error('boom'); },
  });
  assert.equal(isLegacy(getterThrows), false);

  const sparse = [];
  sparse[1] = 'old-account';
  sparse.length = 2;
  assert.equal(isLegacy({ tags: sparse }), true);

  const { proxy, revoke } = Proxy.revocable({ tags: ['old-account'] }, {});
  revoke();
  assert.equal(isLegacy(proxy), false);
});

test('纯函数：两次一致、标记结果可被 isLegacy 认出、无 score 键', () => {
  const event = { id: 'e3', type: 'diary', tags: [] };
  const a = markLegacy(event);
  const b = markLegacy(event);
  assert.deepEqual(a, b);
  assert.equal(isLegacy(a), true);
  assert.equal(isLegacy(event), false);
  assert.equal('score' in a, false);
  assert.equal(Object.keys(a).some((k) => /score/i.test(k)), false);
  assert.equal('score' in markLegacy({ tags: ['x'] }), false);
});
