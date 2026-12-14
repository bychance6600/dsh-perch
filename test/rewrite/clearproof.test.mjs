import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CLEARED_BY, CLEAR_REQUIRED_KEYS, clearProofProblems, clearEffect, isRejudgedClear, rejudgedTargets,
} from '../../src/clearproof.js';

const HER = { kind: 'her', person_id: null };
const BODY_WHY = 'taint-cleared 的 body 必须是 proof JSON';

function proofOf(over = {}) {
  return {
    target_refs: ['e1'], review_refs: ['r1'], stance: '有理由接受其中一部分', scope: '只关于这件事',
    cleared_by: 'her', evidence_refs: ['ev1'], ...over,
  };
}

function cleared(seq = 5, id = 'c1', proofOver = {}, extra = {}) {
  return {
    id, seq, type: 'taint-cleared', body: JSON.stringify(proofOf(proofOver)),
    source: HER, audience: { kind: 'owner', id: null }, refs: [], tags: [], ...extra,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key) {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error('boom'); }, enumerable: true });
  return event;
}

test('常量：CLEARED_BY / CLEAR_REQUIRED_KEYS 原样且冻结', () => {
  assert.deepEqual([...CLEARED_BY], ['her', 'owner', 'system']);
  assert.deepEqual([...CLEAR_REQUIRED_KEYS], ['target_refs', 'review_refs', 'stance', 'scope', 'cleared_by', 'evidence_refs']);
  assert.equal(Object.isFrozen(CLEARED_BY), true);
  assert.equal(Object.isFrozen(CLEAR_REQUIRED_KEYS), true);
});

test('合法 her proof → 无问题、rejudged、isRejudgedClear true', () => {
  const event = cleared();
  assert.deepEqual(clearProofProblems(event), []);
  assert.equal(clearEffect(event), 'rejudged');
  assert.equal(isRejudgedClear(event), true);
});

test('空 evidence_refs：no_counterevidence true 才过；缺 / 非布尔 → 报「缺 no_counterevidence 说明」', () => {
  const ok = cleared(5, 'c1', { evidence_refs: [], no_counterevidence: true });
  assert.deepEqual(clearProofProblems(ok), []);
  assert.equal(clearEffect(ok), 'rejudged');

  const missing = cleared(5, 'c1', { evidence_refs: [] });
  assert.deepEqual(clearProofProblems(missing), ['缺 no_counterevidence 说明']);
  assert.equal(clearEffect(missing), null);
  assert.equal(isRejudgedClear(missing), false);

  assert.deepEqual(clearProofProblems(cleared(5, 'c1', { evidence_refs: [], no_counterevidence: false })),
    ['缺 no_counterevidence 说明']);
  assert.deepEqual(clearProofProblems(cleared(5, 'c1', { evidence_refs: [], no_counterevidence: 'true' })),
    ['缺 no_counterevidence 说明']);

  // evidence_refs 非空时不要求 no_counterevidence（写 false 也不报）
  assert.deepEqual(clearProofProblems(cleared(5, 'c1', { no_counterevidence: false })), []);
});

test('缺必需项各自报；cleared_by 非法 / target_refs 元素为空 → 报', () => {
  for (const key of ['target_refs', 'review_refs', 'stance', 'scope', 'cleared_by']) {
    const problems = clearProofProblems(cleared(5, 'c1', { [key]: undefined }));
    assert.equal(problems.length, 1, key);
    assert.match(problems[0], new RegExp(key));
  }
  const problems = clearProofProblems(cleared(5, 'c1', { cleared_by: 'x' }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /cleared_by/);
  assert.equal(clearEffect(cleared(5, 'c1', { cleared_by: 'x' })), null);

  const emptyTarget = clearProofProblems(cleared(5, 'c1', { target_refs: [''] }));
  assert.equal(emptyTarget.length, 1);
  assert.match(emptyTarget[0], /target_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { target_refs: [] }))[0], /target_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { target_refs: 'e1' }))[0], /target_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { review_refs: [''] }))[0], /review_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { stance: '  ' }))[0], /stance/);
  assert.match(clearProofProblems(cleared(5, 'c1', { scope: '' }))[0], /scope/);
  assert.match(clearProofProblems(cleared(5, 'c1', { evidence_refs: 'ev1' }))[0], /evidence_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { evidence_refs: [1] }))[0], /evidence_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { evidence_refs: [''] }))[0], /evidence_refs/);
  assert.match(clearProofProblems(cleared(5, 'c1', { evidence_refs: undefined }))[0], /evidence_refs/);
});

test('body 不是 proof JSON → 报；非 taint-cleared / 非对象 → []', () => {
  const badJson = cleared(5, 'c1', {}, { body: 'not json' });
  assert.deepEqual(clearProofProblems(badJson), [BODY_WHY]);
  assert.equal(clearEffect(badJson), null);
  assert.equal(isRejudgedClear(badJson), false);

  assert.deepEqual(clearProofProblems(cleared(5, 'c1', {}, { body: '[1,2]' })), [BODY_WHY]);
  assert.deepEqual(clearProofProblems(cleared(5, 'c1', {}, { body: '"x"' })), [BODY_WHY]);
  assert.deepEqual(clearProofProblems(cleared(5, 'c1', {}, { body: null })), [BODY_WHY]);
  assert.deepEqual(clearProofProblems(cleared(5, 'c1', {}, { body: undefined })), [BODY_WHY]);

  const otherType = cleared(5, 'c1', {}, { type: 'utterance', body: 'not json' });
  assert.deepEqual(clearProofProblems(otherType), []);
  assert.equal(clearEffect(otherType), null);

  for (const value of [null, undefined, 42, 'taint-cleared', [], () => {}]) {
    assert.deepEqual(clearProofProblems(value), []);
    assert.equal(clearEffect(value), null);
    assert.equal(isRejudgedClear(value), false);
  }
});

test('owner / system 合规 proof → review-only，不算判断层消解', () => {
  for (const who of ['owner', 'system']) {
    const event = cleared(5, 'c1', { cleared_by: who });
    assert.deepEqual(clearProofProblems(event), []);
    assert.equal(clearEffect(event), 'review-only');
    assert.equal(isRejudgedClear(event), false);
  }
  // owner 缺项 → null（不能当已消解）
  const broken = cleared(5, 'c1', { cleared_by: 'owner', stance: undefined });
  assert.equal(clearEffect(broken), null);
  assert.equal(isRejudgedClear(broken), false);
  // taint-cleared 但 body 缺项 → null
  const incomplete = cleared(5, 'c1', { stance: undefined });
  assert.equal(clearEffect(incomplete), null);
  assert.equal(isRejudgedClear(incomplete), false);
});

test('r1 BLOCK 复跑：clearEffect 只认 type === taint-cleared（非 taint-cleared / type 抛错 → null）', () => {
  const utterance = {
    seq: 1, type: 'utterance', body: JSON.stringify({ cleared_by: 'her', target_refs: ['e1'] }),
  };
  assert.deepEqual(clearProofProblems(utterance), []);
  assert.equal(clearEffect(utterance), null);
  assert.equal(isRejudgedClear(utterance), false);
  assert.deepEqual(rejudgedTargets([utterance]), []);

  const typeBoom = boom(cleared(), 'type');
  assert.equal(clearEffect(typeBoom), null);
  assert.equal(isRejudgedClear(typeBoom), false);
  assert.deepEqual(rejudgedTargets([typeBoom]), []);
});

test('rejudgedTargets：只收 her 合规事件的 target_refs，按 seq 升序保序去重；坏条目不抛', () => {
  const events = [
    cleared(7, 'c2', { target_refs: ['e1', 'e3'] }),
    cleared(5, 'c1', { target_refs: ['e2', 'e1'] }),
    cleared(3, 'c3', { cleared_by: 'owner', target_refs: ['e-owner'] }),
    cleared(2, 'c4', { cleared_by: 'system', target_refs: ['e-system'] }),
    cleared(1, 'c5', { evidence_refs: [] }), // 缺 no_counterevidence → 不算
    cleared(4, 'c6', {}, { body: 'not json' }),
    null,
    undefined,
    42,
    'x',
    [],
  ];
  assert.deepEqual(rejudgedTargets(events), ['e2', 'e1', 'e3']);
  assert.deepEqual(rejudgedTargets([]), []);
  assert.deepEqual(rejudgedTargets(null), []);
  assert.deepEqual(rejudgedTargets('x'), []);
});

test('rejudgedTargets：同 seq 按输入顺序；混合坏条目（稀疏 / getter 抛错 / 撤销 Proxy）不抛', () => {
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  const sparse = [];
  sparse[0] = cleared(5, 'c1', { target_refs: ['a'] });
  sparse[3] = cleared(5, 'c2', { target_refs: ['b'] });
  sparse[4] = cleared(1, 'c3', { target_refs: ['c'] });
  const getterBoom = boom(cleared(0, 'c4', { target_refs: ['z'] }), 'body');
  sparse[5] = getterBoom;
  sparse[6] = revoked;
  assert.deepEqual(rejudgedTargets(sparse), ['c', 'a', 'b']);
  assert.deepEqual(rejudgedTargets([revoked]), []);
});

test('坏条目 / getter 抛错 / 撤销 Proxy / 深冻结：永不抛、两次一致', () => {
  const { proxy: revoked, revoke } = Proxy.revocable({}, {});
  revoke();
  const events = [
    null, undefined, 1, 'x', [],
    boom(cleared(), 'type'),
    boom(cleared(), 'body'),
    boom(cleared(), 'seq'),
    revoked,
  ];
  for (const event of events) {
    assert.doesNotThrow(() => clearProofProblems(event));
    assert.doesNotThrow(() => clearEffect(event));
    assert.doesNotThrow(() => isRejudgedClear(event));
  }
  assert.deepEqual(clearProofProblems(revoked), []);
  assert.equal(clearEffect(revoked), null);
  assert.equal(isRejudgedClear(revoked), false);
  // type 读不出 → []，不归本条管
  assert.deepEqual(clearProofProblems(events[5]), []);
  // body 读不出 → body JSON 问题
  assert.deepEqual(clearProofProblems(events[6]), [BODY_WHY]);

  const frozen = deepFreeze([cleared(5, 'c1'), cleared(7, 'c2', { target_refs: ['e2'] })]);
  const frozenEvent = deepFreeze(cleared());
  assert.deepEqual(clearProofProblems(frozenEvent), []);
  assert.equal(clearEffect(frozenEvent), 'rejudged');
  assert.deepEqual(rejudgedTargets(frozen), ['e1', 'e2']);
  assert.deepEqual(rejudgedTargets(frozen), ['e1', 'e2']);
  assert.deepEqual(clearProofProblems(frozenEvent), []);
});

test('稀疏 events 数组（含空洞）不抛', () => {
  const arr = new Array(4);
  arr[1] = cleared(5, 'c1', { target_refs: ['e1'] });
  arr[3] = cleared(6, 'c2', { target_refs: ['e2'] });
  assert.deepEqual(rejudgedTargets(arr), ['e1', 'e2']);
});
