import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INDEX_FIELDS, SOURCE_TYPES, INDEX_STATUSES,
  indexProposalProblems, proposalUsage, indexCorrections, aliasProposalEvents,
} from '../../tools/offline/indexowner.js';

const TS = '2026-12-14T10:00:00+08:00';
const base = (over = {}) => ({
  field: 'alias', source: 'explicit', status: 'confirmed', input_refs: ['ev-1'], version: 'v1', ...over,
});
const corr = (seq, id, over = {}) => ({ seq, id, type: 'index-correction', ts: TS, body: '纠正', refs: ['ev-raw'], ...over });
const aliasEv = (seq, id, type, over = {}) => ({ seq, id, type, ts: TS, body: '别名', refs: ['ev-a'], ...over });

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function withGetter(value, key) {
  const copy = { ...value };
  Object.defineProperty(copy, key, { get() { throw new Error('boom'); }, enumerable: true });
  return copy;
}

function revoked(value) {
  const { proxy, revoke } = Proxy.revocable(value, {});
  revoke();
  return proxy;
}

test('常量：三张表冻结且与契约一致', () => {
  assert.deepEqual([...INDEX_FIELDS], ['raw', 'alias', 'label', 'episode']);
  assert.deepEqual([...SOURCE_TYPES], ['explicit', 'rule', 'model_judgment']);
  assert.deepEqual([...INDEX_STATUSES], ['candidate', 'confirmed', 'rejected']);
  for (const list of [INDEX_FIELDS, SOURCE_TYPES, INDEX_STATUSES]) assert.equal(Object.isFrozen(list), true);
});

test('indexProposalProblems：explicit+confirmed 合法 → []；proposalUsage → deterministic', () => {
  const proposal = base();
  assert.deepEqual(indexProposalProblems(proposal), []);
  assert.equal(proposalUsage(proposal), 'deterministic');
  const nullProto = Object.assign(Object.create(null), proposal);
  assert.deepEqual(indexProposalProblems(nullProto), []);
  assert.equal(proposalUsage(nullProto), 'deterministic');
});

test('proposalUsage：候选 / 有 problems / rejected 的判定', () => {
  assert.equal(proposalUsage(base({ status: 'candidate' })), 'candidate-only');
  assert.equal(proposalUsage(base({ source: 'rule' })), 'candidate-only');
  const judged = base({ source: 'model_judgment', model: 'm1', modelVersion: 'v2', confidence: 0.8 });
  assert.deepEqual(indexProposalProblems(judged), []);
  assert.equal(proposalUsage(judged), 'candidate-only');
  assert.equal(proposalUsage(base({ status: 'rejected' })), 'unusable');
  const noRefs = base({ input_refs: [] });
  assert.ok(indexProposalProblems(noRefs).includes('缺 input_refs'));
  assert.equal(proposalUsage(noRefs), 'unusable');
  assert.deepEqual(indexProposalProblems(base({ input_refs: ['ev-1', ''] })), ['缺 input_refs']);
  assert.deepEqual(indexProposalProblems(base({ input_refs: 'ev-1' })), ['缺 input_refs']);
  assert.deepEqual(indexProposalProblems(base({ input_refs: [1] })), ['缺 input_refs']);
  assert.deepEqual(indexProposalProblems(base({ input_refs: undefined })), ['缺 input_refs']);
  assert.deepEqual(indexProposalProblems(base({ version: '' })), ['缺 version']);
  assert.deepEqual(indexProposalProblems(base({ version: 3 })), ['缺 version']);
});

test('model_judgment：缺 model / modelVersion / confidence 坏值各报一条', () => {
  const good = base({ source: 'model_judgment', model: 'm1', modelVersion: 'v2', confidence: 0.8 });
  assert.deepEqual(indexProposalProblems(good), []);
  assert.equal(proposalUsage(good), 'candidate-only');
  const noModel = { ...good };
  delete noModel.model;
  assert.deepEqual(indexProposalProblems(noModel), ['缺 model']);
  assert.equal(proposalUsage(noModel), 'unusable');
  const noVer = { ...good };
  delete noVer.modelVersion;
  assert.deepEqual(indexProposalProblems(noVer), ['缺 modelVersion']);
  assert.deepEqual(indexProposalProblems({ ...good, model: '  ' }), ['缺 model']);
  for (const confidence of [1.5, -0.1, NaN, Infinity, '0.8', undefined]) {
    const problems = indexProposalProblems({ ...good, confidence });
    assert.equal(problems.length, 1, String(confidence));
    assert.match(problems[0], /confidence/);
  }
  for (const confidence of [0, 1, 0.5]) assert.deepEqual(indexProposalProblems({ ...good, confidence }), []);
});

test('field / source / status 不合法各报一条；缺 input_refs 与 version 一起报', () => {
  for (const [key, word] of [['field', /field/], ['source', /source/], ['status', /status/]]) {
    const problems = indexProposalProblems(base({ [key]: 'nope' }));
    assert.equal(problems.length, 1, key);
    assert.match(problems[0], word);
  }
  assert.equal(indexProposalProblems(base({ field: 'nope', source: 'nope', status: 'nope' })).length, 3);
  assert.deepEqual(indexProposalProblems(base({ input_refs: [], version: '' })), ['缺 input_refs', '缺 version']);
});

test('非普通对象 → 提案不是普通对象，不抛；撤销 Proxy 同判', () => {
  for (const bad of [null, undefined, 'x', 42, [], new Date(), () => {}]) {
    assert.deepEqual(indexProposalProblems(bad), ['提案不是普通对象']);
    assert.equal(proposalUsage(bad), 'unusable');
  }
  const rp = revoked(base());
  assert.deepEqual(indexProposalProblems(rp), ['提案不是普通对象']);
  assert.equal(proposalUsage(rp), 'unusable');
});

test('indexCorrections：只取 index-correction，按 seq 升序，不改入参，item 为 id/seq/refs/body', () => {
  const events = deepFreeze([
    { seq: 1, id: 'u1', type: 'utterance', ts: TS, body: 'x', refs: [] },
    corr(5, 'c5'),
    corr(2, 'c2'),
  ]);
  const before = JSON.stringify(events);
  const out = indexCorrections(events);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.items, [
    { id: 'c2', seq: 2, refs: ['ev-raw'], body: '纠正' },
    { id: 'c5', seq: 5, refs: ['ev-raw'], body: '纠正' },
  ]);
  assert.notEqual(out.items[0].refs, events[2].refs);
  assert.equal('type' in out.items[0], false);
  assert.equal('score' in out.items[0], false);
  assert.equal(JSON.stringify(events), before);
  assert.deepEqual(indexCorrections(events), out);
});

test('indexCorrections：坏条目进 problems，不抛；非普通对象跳过', () => {
  const events = [
    corr(1.5, 'bad-seq'),
    corr(3, ''),
    corr(4, 'bad-refs', { refs: 'ev-raw' }),
    withGetter(corr(6, 'g'), 'body'),
    withGetter(corr(8, 'g2'), 'seq'),
    revoked(corr(9, 'rv')),
    null, 'x', [1], 42,
    corr(7, 'ok'),
    corr(10, 'ok2', { refs: [] }),
  ];
  const out = indexCorrections(events);
  assert.deepEqual(out.items.map((i) => i.id), ['ok', 'ok2']);
  assert.equal(out.problems.length, 5);
  for (const p of out.problems) assert.equal(typeof p.why, 'string');
  assert.equal(out.problems.some((p) => p.seq === 6), true);
});

test('aliasProposalEvents：三类各一条 + utterance 一条 → 3 条按 seq 升序，带 type', () => {
  const events = [
    aliasEv(4, 'p4', 'entity-alias-proposed'),
    aliasEv(1, 'u1', 'utterance', { refs: [] }),
    aliasEv(9, 'r9', 'entity-alias-rejected'),
    aliasEv(6, 'c6', 'entity-alias-confirmed'),
  ];
  const before = JSON.stringify(events);
  const out = aliasProposalEvents(events);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.items.map((i) => [i.seq, i.id, i.type]), [
    [4, 'p4', 'entity-alias-proposed'],
    [6, 'c6', 'entity-alias-confirmed'],
    [9, 'r9', 'entity-alias-rejected'],
  ]);
  assert.deepEqual(Object.keys(out.items[0]), ['id', 'seq', 'type', 'refs', 'body']);
  assert.equal('score' in out.items[0], false);
  assert.equal(JSON.stringify(events), before);
});

test('aliasProposalEvents：坏条目进 problems，不抛', () => {
  const out = aliasProposalEvents([
    aliasEv(3, 'bad-seq', 'entity-alias-proposed', { seq: '3' }),
    aliasEv(4, 'bad-refs', 'entity-alias-confirmed', { refs: [1] }),
    aliasEv(5, '', 'entity-alias-rejected'),
    withGetter(aliasEv(6, 'g', 'entity-alias-proposed'), 'type'),
    null, 'x',
    aliasEv(2, 'ok', 'entity-alias-rejected'),
  ]);
  assert.deepEqual(out.items.map((i) => i.id), ['ok']);
  assert.equal(out.problems.length, 4);
});

test('纯函数：getter 抛错 / 撤销 Proxy 不抛；深冻结入参两次一致、无 score 键', () => {
  const prop = deepFreeze(base({ source: 'model_judgment', model: 'm', modelVersion: 'v', confidence: 0.8 }));
  assert.deepEqual(indexProposalProblems(prop), indexProposalProblems(prop));
  assert.equal(proposalUsage(prop), proposalUsage(prop));
  const boomed = withGetter(base(), 'source');
  assert.deepEqual(indexProposalProblems(boomed), ['source 不合法']);
  assert.equal(proposalUsage(boomed), 'unusable');

  const events = deepFreeze([corr(2, 'c2'), aliasEv(1, 'p1', 'entity-alias-proposed')]);
  const a = indexCorrections(events);
  assert.deepEqual(a, indexCorrections(events));
  assert.equal('score' in a, false);
  const badView = revoked(events);
  assert.deepEqual(indexCorrections(badView), { items: [], problems: [] });
  assert.deepEqual(aliasProposalEvents(badView), { items: [], problems: [] });
  assert.deepEqual(indexCorrections(null), { items: [], problems: [] });
  assert.deepEqual(aliasProposalEvents('x'), { items: [], problems: [] });
});
