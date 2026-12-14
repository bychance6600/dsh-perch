import test from 'node:test';
import assert from 'node:assert/strict';

import { selfStatements } from '../../src/selfpage.js';
import { classifyClaim } from '../../src/claims.js';
import {
  REVIEW_TAG, DEFAULT_REVIEW_THRESHOLD, reviewChecklist, narrativeReviewState,
} from '../../src/narrative.js';

const TS = '2026-12-01T10:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', id: null };
const NARRATIVE = '我最近一直在硬撑';
const TRAIT = '我是学舌的';
const STATE = '我累了';
const PLAIN = '今天天气不错';
const MIX = [STATE, TRAIT, NARRATIVE, PLAIN, '我有点难过', '我其实是一个容易紧张的人', '我总是这样'];

const stmt = (seq, id, body, over = {}) => ({
  id, seq, ts: TS, type: 'utterance', body, source: HER, audience: OWNER,
  refs: ['ev-bg'], tags: ['self-statement'], ...over,
});
const review = (seq, over = {}) => ({
  id: `r${seq}`, seq, ts: TS, type: 'think', body: '回头看这段时间',
  refs: [], source: HER, audience: OWNER, tags: [REVIEW_TAG], ...over,
});
const mix = (n) => Array.from({ length: n }, (_, i) => stmt(i + 1, `s${i + 1}`, MIX[i % MIX.length]));

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function boom(base, key, message = 'boom') {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(message); }, enumerable: true });
  return atom;
}
function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
function keysOf(value, out = []) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) { out.push(key); keysOf(value[key], out); }
  }
  return out;
}

test('常量与分类前置：REVIEW_TAG / DEFAULT_REVIEW_THRESHOLD / 样本分类', () => {
  assert.equal(REVIEW_TAG, 'narrative-review');
  assert.equal(DEFAULT_REVIEW_THRESHOLD, 20);
  assert.equal(classifyClaim(NARRATIVE).kind, 'narrative');
  assert.equal(classifyClaim(TRAIT).kind, 'trait');
  assert.equal(classifyClaim(STATE).kind, 'state');
  assert.equal(classifyClaim(PLAIN).kind, null);
  assert.equal(classifyClaim('我有点难过').kind, 'state');
  assert.equal(classifyClaim('我其实是一个容易紧张的人').kind, 'trait');
  assert.equal(classifyClaim('我总是这样').kind, 'narrative');
});

test('聚合漂移触发：20 条无标记 → total 20、due true；19 条 → false；阈值 3 且 3 条 → true', () => {
  const s = narrativeReviewState(mix(20));
  assert.equal(s.lastReviewSeq, null);
  assert.equal(s.sinceSeq, 0);
  assert.equal(s.total, 20);
  assert.equal(s.traitCount, 6);
  assert.equal(s.narrativeCount, 5);
  assert.deepEqual(s.flagged, ['s2', 's3', 's6', 's7', 's9', 's10', 's13', 's14', 's16', 's17', 's20']);
  assert.equal(s.due, true);
  assert.deepEqual(s.problems, []);
  assert.equal(narrativeReviewState(mix(19)).due, false);
  assert.equal(narrativeReviewState(mix(19)).total, 19);
  assert.equal(narrativeReviewState(mix(3), { threshold: 3 }).due, true);
  assert.equal(narrativeReviewState(mix(2), { threshold: 3 }).due, false);
  assert.equal(narrativeReviewState([]).due, false);
});

test('threshold 非正整数 → 用 20', () => {
  for (const bad of [0, -1, 1.5, NaN, Infinity, 'x', '20', null, true, [], {}, 20n, undefined]) {
    assert.equal(narrativeReviewState(mix(20), { threshold: bad }).due, true, String(bad));
    assert.equal(narrativeReviewState(mix(19), { threshold: bad }).due, false, String(bad));
  }
  for (const options of [null, 'x', 42, true, [], () => {}]) {
    assert.equal(narrativeReviewState(mix(20), options).due, true, String(options));
    assert.equal(narrativeReviewState(mix(19), options).due, false, String(options));
  }
});

test('复审标记：只看 seq > 最大标记 seq 的陈述；多条取最大；无标记 → null / 0', () => {
  const s = narrativeReviewState([...mix(20), review(15)]);
  assert.equal(s.lastReviewSeq, 15);
  assert.equal(s.sinceSeq, 15);
  assert.equal(s.total, 5);
  assert.equal(s.traitCount, 2);
  assert.equal(s.narrativeCount, 1);
  assert.deepEqual(s.flagged, ['s16', 's17', 's20']);
  assert.equal(s.due, false);
  assert.equal(narrativeReviewState([...mix(20), review(15)], { threshold: 5 }).due, true);
  assert.equal(narrativeReviewState([...mix(20), review(15)], { threshold: 6 }).due, false);
  const m = narrativeReviewState([...mix(20), review(5), review(18), review(15)]);
  assert.equal(m.lastReviewSeq, 18);
  assert.equal(m.sinceSeq, 18);
  assert.equal(m.total, 2);
  assert.equal(m.traitCount, 1);
  assert.deepEqual(m.flagged, ['s20']);
  const at = narrativeReviewState([...mix(3), review(3)]);
  assert.equal(at.lastReviewSeq, 3);
  assert.equal(at.total, 0);
  const none = narrativeReviewState(mix(4));
  assert.equal(none.lastReviewSeq, null);
  assert.equal(none.sinceSeq, 0);
  assert.equal(none.total, 4);
  const ahead = narrativeReviewState([review(10), ...mix(20)]);
  assert.equal(ahead.lastReviewSeq, 10);
  assert.equal(ahead.total, 10);
});

test('复审标记资格：普通对象、整数 seq、tags 字符串数组含 REVIEW_TAG', () => {
  const rejected = [
    { id: 'rx1', seq: 15, tags: ['narrative-review-extra'] },
    { id: 'rx2', seq: 15, tags: 'narrative-review' },
    { id: 'rx3', seq: 15, tags: ['narrative-review', 5] },
    { id: 'rx4', seq: 15.5, tags: [REVIEW_TAG] },
    { id: 'rx5', seq: '15', tags: [REVIEW_TAG] },
    { id: 'rx6', seq: 15 },
    { id: 'rx7', seq: 15, tags: revokedProxy([]) },
    Object.assign(Object.create({}), { id: 'rx8', seq: 15, tags: [REVIEW_TAG] }),
  ];
  const s = narrativeReviewState([...mix(20), ...rejected, null, 'rx', []]);
  assert.equal(s.lastReviewSeq, null);
  assert.equal(s.sinceSeq, 0);
  assert.equal(s.total, 20);
  const badTags = { id: 'rx9', seq: 15, get tags() { throw new Error('boom'); } };
  const badSeq = { id: 'rx10', get seq() { throw new Error('boom'); }, tags: [REVIEW_TAG] };
  const ok = narrativeReviewState([...mix(20), badTags, badSeq, review(5)]);
  assert.equal(ok.lastReviewSeq, 5);
  assert.equal(ok.total, 15);
});

test('flagged：trait/narrative 进、state 不进；按 seq 升序去重；计数按条；已判 status 不影响', () => {
  const events = [
    stmt(9, 'dup', TRAIT), stmt(4, 'later', NARRATIVE), stmt(2, 'dup', TRAIT),
    stmt(3, 'plain', PLAIN), stmt(5, 'state-one', STATE),
    stmt(6, 'n', '我总是这样'), stmt(7, 't', '我其实是一个容易紧张的人'), stmt(8, 'dup', TRAIT),
    stmt(1, 'unsure', NARRATIVE, { tags: ['self-statement', 'unsure'] }),
  ];
  const s = narrativeReviewState(events);
  assert.equal(s.total, 9);
  assert.deepEqual(s.flagged, ['unsure', 'dup', 'later', 'n', 't']);
  assert.equal(s.traitCount, 4);
  assert.equal(s.narrativeCount, 3);
  assert.ok(!s.flagged.includes('plain'));
  assert.ok(!s.flagged.includes('state-one'));
  const revised = [stmt(1, 'r1', TRAIT), { id: 'rv', seq: 2, ts: TS, type: 'revise', refs: ['r1'] }];
  const r = narrativeReviewState(revised);
  assert.equal(r.total, 1);
  assert.deepEqual(r.flagged, ['r1']);
  assert.equal(selfStatements(revised).statements[0].status, 'revised');
});

test('problems 透传 selfStatements 的坏条目（拷贝）', () => {
  const bad = [
    { id: 'b1', seq: 1, ts: TS, type: 'utterance', body: STATE, source: HER, refs: [], tags: ['self-statement'] },
    { id: 'b2', seq: 2, ts: TS, type: 'utterance', body: STATE, source: HER, refs: ['x'] },
    stmt(3, 'ok', TRAIT),
    boom(stmt(4, 'b3', STATE), 'seq'),
  ];
  const s = narrativeReviewState(bad);
  const direct = selfStatements(bad);
  assert.deepEqual(s.problems, direct.problems);
  assert.ok(s.problems.some((p) => String(p.why).includes('refs')));
  assert.ok(s.problems.some((p) => String(p.why).includes('boom')));
  assert.equal(s.total, 1);
  assert.deepEqual(s.flagged, ['ok']);
  assert.notStrictEqual(s.problems, direct.problems);
  s.problems.push({ why: 'mutated' });
  assert.deepEqual(narrativeReviewState(bad).problems, direct.problems);
});

test('纯函数：深冻结入参不抛、两次一致、无分数键、不共享可变返回', () => {
  const events = deepFreeze([...mix(20), review(15)]);
  const a = narrativeReviewState(events);
  const b = narrativeReviewState(events);
  assert.deepEqual(a, b);
  assert.notStrictEqual(a, b);
  assert.notStrictEqual(a.flagged, b.flagged);
  assert.notStrictEqual(a.problems, b.problems);
  assert.deepEqual(Object.keys(a).sort(), [
    'due', 'flagged', 'lastReviewSeq', 'narrativeCount', 'problems', 'sinceSeq', 'total', 'traitCount',
  ]);
  assert.ok(!('score' in a));
  assert.ok(!keysOf(a).some((k) => k === 'score' || k.includes('分数')));
  assert.doesNotThrow(() => narrativeReviewState(events, deepFreeze({ threshold: 5 })));
  assert.equal(narrativeReviewState(events, { threshold: 5 }).due, true);
  a.flagged.push('x');
  assert.deepEqual(narrativeReviewState(events).flagged, ['s16', 's17', 's20']);
});

test('坏输入不抛：稀疏、getter 抛错、撤销 Proxy、非数组、坏 options', () => {
  const sparse = new Array(24);
  sparse[0] = review(2);
  sparse[3] = stmt(1, 's1', TRAIT);
  sparse[7] = stmt(3, 's3', NARRATIVE);
  sparse[9] = null;
  sparse[11] = 'junk';
  sparse[13] = 42;
  sparse[17] = boom(stmt(4, 's4', STATE), 'tags');
  sparse[20] = revokedProxy(stmt(5, 's5', TRAIT));
  const s = narrativeReviewState(sparse);
  assert.equal(s.lastReviewSeq, 2);
  assert.equal(s.sinceSeq, 2);
  assert.equal(s.total, 1);
  assert.equal(s.narrativeCount, 1);
  assert.deepEqual(s.flagged, ['s3']);
  assert.ok(s.problems.some((p) => String(p.why).includes('boom')));
  const indexGetter = [];
  indexGetter.length = 1;
  Object.defineProperty(indexGetter, '0', { get() { throw new Error('boom'); } });
  assert.doesNotThrow(() => narrativeReviewState(indexGetter));
  const r = narrativeReviewState(revokedProxy([stmt(1, 's1', TRAIT)]));
  assert.deepEqual(r, {
    lastReviewSeq: null, sinceSeq: 0, total: 0, traitCount: 0, narrativeCount: 0,
    flagged: [], due: false, problems: [],
  });
  for (const events of [null, undefined, 'x', 42, {}, true, () => {}]) {
    const e = narrativeReviewState(events);
    assert.equal(e.lastReviewSeq, null);
    assert.equal(e.sinceSeq, 0);
    assert.equal(e.total, 0);
    assert.equal(e.due, false);
  }
  const throwingLength = new Proxy([stmt(1, 's1', TRAIT)], {
    get(target, key, receiver) {
      if (key === 'length') throw new Error('boom');
      return Reflect.get(target, key, receiver);
    },
  });
  assert.doesNotThrow(() => narrativeReviewState(throwingLength));
  assert.doesNotThrow(() => narrativeReviewState([], revokedProxy({ threshold: 3 })));
  const throwThreshold = { get threshold() { throw new Error('boom'); } };
  assert.equal(narrativeReviewState(mix(20), throwThreshold).due, true);
  assert.equal(narrativeReviewState(mix(19), throwThreshold).due, false);
});

test('reviewChecklist：4 条原文、冻结、改就抛 TypeError', () => {
  const list = reviewChecklist();
  assert.deepEqual([...list], [
    '这些自我陈述是单条说的，还是被很多小话攒出来的',
    '有没有一条能替代全部的故事（单一叙事）',
    '最新的一条是不是对一次糟糕对话的反应',
    '有没有 trait/narrative 类需要按形状（突然/总体化/拒绝输入）复审',
  ]);
  assert.equal(list.length, 4);
  assert.ok(Object.isFrozen(list));
  assert.throws(() => { list.push('x'); }, TypeError);
  assert.throws(() => { list[0] = 'x'; }, TypeError);
  assert.throws(() => { list.splice(0, 1); }, TypeError);
  assert.deepEqual(reviewChecklist(), list);
});
