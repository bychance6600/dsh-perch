import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MATERIAL_STATUSES, STANCE_PREFIX, MODEL_TAG,
  judgmentProblems, materialStatus, judgmentHistory,
} from '../../src/material.js';

const TS = '2026-12-14T10:00:00+08:00';

function judgment(id, seq, over = {}) {
  return {
    id, seq, ts: TS, type: 'judgment', body: '他说得对',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
    refs: ['m1'], tags: ['stance:adopted'], taint: null, taint_refs: [], fidelity: 'original',
    ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

test('常量：MATERIAL_STATUSES 冻结五态；STANCE_PREFIX / MODEL_TAG 原样', () => {
  assert.deepEqual(MATERIAL_STATUSES, ['pending', 'adopted', 'held-with-doubt', 'rejected', 'withdrawn']);
  assert.ok(Object.isFrozen(MATERIAL_STATUSES));
  assert.equal(STANCE_PREFIX, 'stance:');
  assert.equal(MODEL_TAG, 'model-judgment');
});

test('合法 judgment：refs 非空 + 恰一个合法 stance → 无问题；materialStatus 读出 status', () => {
  for (const status of MATERIAL_STATUSES) {
    const event = judgment('j1', 1, { tags: [`stance:${status}`] });
    assert.deepEqual(judgmentProblems(event), []);
    assert.equal(materialStatus(event), status);
  }
  const withOtherTags = judgment('j2', 2, { tags: ['diary', 'stance:held-with-doubt', 'extra'] });
  assert.deepEqual(judgmentProblems(withOtherTags), []);
  assert.equal(materialStatus(withOtherTags), 'held-with-doubt');
});

test('refs：缺 / 空数组 / 非数组 / 含非字符串 → 报「judgment 缺输入 refs」', () => {
  const missing = judgment('j1', 1);
  delete missing.refs;
  for (const refs of [undefined, null, 'm1', 7, [], ['m1', 7], [null], 'nope']) {
    const event = judgment('jx', 1, { refs });
    assert.deepEqual(judgmentProblems(event), ['judgment 缺输入 refs'], `refs=${JSON.stringify(refs)}`);
  }
  assert.deepEqual(judgmentProblems(missing), ['judgment 缺输入 refs']);
  assert.deepEqual(judgmentProblems(judgment('j2', 2, { refs: ['m1', 'm2'] })), []);
});

test('stance：零个 / 多个 / 越界 / 非数组 / 非 stance 标签 → 报「judgment 缺或错 stance」', () => {
  const noTags = judgment('j0', 1);
  delete noTags.tags;
  const cases = [
    noTags, judgment('j1', 1, { tags: [] }), judgment('j2', 1, { tags: ['diary'] }),
    judgment('j3', 1, { tags: ['stance:nope'] }), judgment('j4', 1, { tags: ['stance:'] }),
    judgment('j5', 1, { tags: ['stance:adopted', 'stance:pending'] }),
    judgment('j6', 1, { tags: ['stance:adopted', 'stance:nope'] }),
    judgment('j7', 1, { tags: 'stance:adopted' }),
  ];
  for (const event of cases) {
    assert.deepEqual(judgmentProblems(event), ['judgment 缺或错 stance'], `id=${event.id}`);
  }
  // 坏 tags 条目：非字符串项跳过不抛；恰好一个合法 stance 仍算合规
  const junkTag = judgment('j8', 1, { tags: [7, 'stance:adopted', null] });
  assert.doesNotThrow(() => judgmentProblems(junkTag));
  assert.deepEqual(judgmentProblems(junkTag), []);
  assert.equal(materialStatus(junkTag), 'adopted');
  assert.deepEqual(judgmentProblems(judgment('j9', 1, { tags: [7, null] })), ['judgment 缺或错 stance']);
});

test('模型判断：model-judgment + model + model-version 齐 → []；缺/空各报一条', () => {
  const base = ['stance:adopted', 'model-judgment'];
  assert.deepEqual(judgmentProblems(judgment('j1', 1, { tags: [...base, 'model:gpt', 'model-version:v1'] })), []);
  assert.deepEqual(judgmentProblems(judgment('j2', 1, { tags: [...base, 'model-version:v1'] })), ['模型判断缺 model']);
  assert.deepEqual(judgmentProblems(judgment('j3', 1, { tags: [...base, 'model:gpt'] })), ['模型判断缺 model-version']);
  assert.deepEqual(judgmentProblems(judgment('j4', 1, { tags: base })), ['模型判断缺 model', '模型判断缺 model-version']);
  assert.deepEqual(judgmentProblems(judgment('j5', 1, { tags: [...base, 'model:', 'model-version:v1'] })), ['模型判断缺 model']);
  assert.deepEqual(judgmentProblems(judgment('j6', 1, { tags: [...base, 'model:   ', 'model-version:v1'] })), ['模型判断缺 model']);
  assert.deepEqual(judgmentProblems(judgment('j7', 1, { tags: [...base, 'model:gpt', 'model-version:'] })), ['模型判断缺 model-version']);
  assert.deepEqual(judgmentProblems(judgment('j8', 1, { tags: [...base, 'model:gpt', 'model-version:  '] })), ['模型判断缺 model-version']);
  // 非模型判断：model / model-version 标签无所谓
  assert.deepEqual(judgmentProblems(judgment('j9', 1, { tags: ['stance:adopted'] })), []);
  assert.deepEqual(judgmentProblems(judgment('j10', 1, { tags: ['stance:adopted', 'model:'] })), []);
});

test('非 judgment 事件 / 非对象 → judgmentProblems []；materialStatus 坏 → null', () => {
  for (const type of ['utterance', 'revise', 'reflection', 'judgment-revised', 'judgment-withdrawn', undefined]) {
    assert.deepEqual(judgmentProblems(judgment('jx', 1, { type })), []);
  }
  class Thing {}
  for (const bad of [null, undefined, 42, 'x', true, [], new Thing(), Object.assign(new Thing(), judgment('j', 1))]) {
    assert.deepEqual(judgmentProblems(bad), []);
  }
  assert.deepEqual(materialStatus(null), null);
  assert.deepEqual(materialStatus('x'), null);
  assert.deepEqual(materialStatus({}), null);
  assert.deepEqual(materialStatus({ tags: [] }), null);
  assert.deepEqual(materialStatus({ tags: ['stance:nope'] }), null);
  assert.deepEqual(materialStatus({ tags: 'stance:adopted' }), null);
  // 第一个合法 stance（前导越界 tag 跳过）
  assert.equal(materialStatus({ tags: ['stance:pending', 'stance:adopted'] }), 'pending');
  assert.equal(materialStatus({ tags: ['stance:nope', 'stance:adopted'] }), 'adopted');
});

test('judgmentHistory：refs 含 refId 的 judgment 按 seq 升序（同 seq 保持输入顺序）；条目字段齐', () => {
  const out = judgmentHistory([
    judgment('j3', 3, { refs: ['m2', 'm1'], tags: ['stance:rejected'] }),
    judgment('other', 2, { refs: ['m9'] }),
    judgment('j1', 1, { refs: ['m1'], tags: ['stance:adopted'] }),
    judgment('not-judgment', 0, { type: 'utterance', refs: ['m1'] }),
    judgment('bad-refs', 4, { refs: ['m1', 7] }),
    judgment('same-a', 3, { refs: ['m1'], tags: ['stance:pending'] }),
    judgment('same-b', 3, { refs: ['m1'], tags: ['stance:nope'] }),
  ], 'm1');
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.entries, [
    { id: 'j1', seq: 1, stance: 'adopted', problems: [] },
    { id: 'j3', seq: 3, stance: 'rejected', problems: [] },
    { id: 'same-a', seq: 3, stance: 'pending', problems: [] },
    { id: 'same-b', seq: 3, stance: null, problems: ['judgment 缺或错 stance'] },
  ]);
  for (const entry of out.entries) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'problems', 'seq', 'stance']);
  }
  assert.deepEqual(judgmentHistory([judgment('j1', 1)], 'nope'), { entries: [], problems: [] });
  for (const refId of [undefined, null, 7, ['m1'], {}]) {
    assert.deepEqual(judgmentHistory([judgment('j1', 1)], refId), { entries: [], problems: [] });
  }
  for (const events of [null, undefined, 'x', 7, {}]) {
    assert.deepEqual(judgmentHistory(events, 'm1'), { entries: [], problems: [] });
  }
});

test('judgmentHistory：坏条目不抛（稀疏 / 非对象 / getter 抛错）', () => {
  const events = [null, 'x', 42, undefined];
  events[8] = judgment('j8', 8);
  const out = judgmentHistory(events, 'm1');
  assert.deepEqual(out.entries.map((e) => e.id), ['j8']);
  assert.deepEqual(out.problems, []);

  const refsBoom = boom(judgment('j-refs', 2), 'refs', 'refs 炸了');
  const typeBoom = boom(judgment('j-type', 3), 'type', 'type 炸了');
  const idBoom = boom(judgment('j-id', 4), 'id', 'id 炸了');
  const bad = judgmentHistory([judgment('j-ok', 1), refsBoom, typeBoom, idBoom], 'm1');
  assert.deepEqual(bad.entries.map((e) => e.id), ['j-ok']);
  assert.equal(bad.problems.length, 3);
  for (const p of bad.problems) {
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.includes('读取失败'));
  }
  assert.ok(bad.problems[0].why.includes('refs 炸了'));
  assert.ok(bad.problems[1].why.includes('type 炸了'));
  assert.ok(bad.problems[2].why.includes('id 炸了'));

  const indexBoom = [];
  indexBoom[0] = judgment('j0', 0);
  Object.defineProperty(indexBoom, '1', { get() { throw new Error('entry 炸了'); } });
  const out2 = judgmentHistory(indexBoom, 'm1');
  assert.deepEqual(out2.entries.map((e) => e.id), ['j0']);
  assert.equal(out2.problems.length, 1);
  assert.ok(out2.problems[0].why.includes('entry 炸了'));
  assert.deepEqual(judgmentHistory(new Array(3), 'm1'), { entries: [], problems: [] });
});

test('纯函数：深冻结入参不改、两次一致、返回不共享引用；getter 抛错 / 撤销 Proxy 不抛', () => {
  const events = deepFreeze([
    judgment('j2', 2, { refs: ['m1', 'm0'], tags: ['stance:adopted'] }),
    judgment('j1', 1, { tags: ['stance:adopted', 'model-judgment', 'model:gpt', 'model-version:v1'] }),
  ]);
  const snapshot = JSON.stringify(events);
  const h1 = judgmentHistory(events, 'm1');
  const h2 = judgmentHistory(events, 'm1');
  assert.deepEqual(h1, h2);
  assert.deepEqual(h1.entries.map((e) => e.id), ['j1', 'j2']);
  assert.equal(JSON.stringify(events), snapshot);
  assert.deepEqual(judgmentProblems(events[0]), []);
  assert.deepEqual(judgmentProblems(events[0]), []);
  assert.equal(materialStatus(events[0]), 'adopted');

  // getter 抛错
  assert.deepEqual(judgmentProblems(boom(judgment('g1', 1), 'refs', 'refs 炸了')), ['judgment 缺输入 refs']);
  assert.deepEqual(judgmentProblems(boom(judgment('g2', 1), 'tags', 'tags 炸了')), ['judgment 缺或错 stance']);
  assert.equal(materialStatus(boom(judgment('g3', 1), 'tags', 'tags 炸了')), null);
  assert.deepEqual(judgmentProblems(boom(judgment('g4', 1), 'type', 'type 炸了')), []);
  const tagsBoom = judgment('g5', 1);
  tagsBoom.tags = [];
  Object.defineProperty(tagsBoom.tags, '0', { get() { throw new Error('tag 炸了'); }, enumerable: true });
  tagsBoom.tags.length = 1;
  assert.doesNotThrow(() => judgmentProblems(tagsBoom));
  assert.deepEqual(judgmentProblems(tagsBoom), ['judgment 缺或错 stance']);
  assert.equal(materialStatus(tagsBoom), null);

  // 撤销的 Proxy：事件、events 数组、tags
  const revoked = Proxy.revocable(judgment('p1', 1), {});
  revoked.revoke();
  assert.deepEqual(judgmentProblems(revoked.proxy), []);
  assert.equal(materialStatus(revoked.proxy), null);
  assert.doesNotThrow(() => judgmentHistory([revoked.proxy], 'm1'));
  const revokedArr = Proxy.revocable([judgment('p2', 1)], {});
  revokedArr.revoke();
  assert.deepEqual(judgmentHistory(revokedArr.proxy, 'm1'), { entries: [], problems: [] });
  const tagsProxy = Proxy.revocable(['stance:adopted'], {});
  const withBadTags = judgment('p3', 1, { tags: tagsProxy.proxy });
  tagsProxy.revoke();
  assert.deepEqual(judgmentProblems(withBadTags), ['judgment 缺或错 stance']);
  assert.equal(materialStatus(withBadTags), null);

  // null 原型普通对象照常认
  const nullProto = Object.assign(Object.create(null), judgment('np', 1));
  assert.deepEqual(judgmentProblems(nullProto), []);
  assert.equal(materialStatus(nullProto), 'adopted');
});

test('无 score 键：返回结构与问题项不含打分/计数类键', () => {
  const history = judgmentHistory([judgment('j1', 1, { tags: ['stance:adopted', 'model-judgment'] })], 'm1');
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) { seen.push(key); walk(value[key]); }
  };
  walk(history);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!/score|weight|confidence|count|total|sum|rank/i.test(key), `出现禁用键：${key}`);
  for (const item of judgmentProblems(judgment('j2', 2))) assert.equal(typeof item, 'string');
});
