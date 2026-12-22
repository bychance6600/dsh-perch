import test from 'node:test';
import assert from 'node:assert/strict';

import { TAINT_CLEARED_TYPE, isTainted, taintState, clearedAudit } from '../../src/taint.js';

const TS = '2026-12-14T10:00:00+08:00';
const HER = { kind: 'her', person_id: null };

function ev(seq, id, over = {}) {
  return { id, seq, type: 'utterance', ts: TS, body: `内容 ${id}`, refs: [], tags: [], source: HER, ...over };
}
function taintedEv(seq, id, over = {}) {
  return ev(seq, id, { taint: 'untrusted', taint_refs: ['x'], ...over });
}
function clearedEv(seq, id, refs, over = {}) {
  return ev(seq, id, { type: 'taint-cleared', refs, body: '主人确认不是外面带的', ...over });
}
function reviseEv(seq, id, refs, tags, over = {}) {
  return ev(seq, id, { type: 'revise', refs, tags, body: '我改口了', ...over });
}
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function hasScoreKey(value, seen = new Set()) {
  if (value === null || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (/score/i.test(key)) return true;
    if (hasScoreKey(value[key], seen)) return true;
  }
  return false;
}
const boom = (base, key) => {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(`boom ${key}`); }, enumerable: true });
  return event;
};

test('常量：TAINT_CLEARED_TYPE = taint-cleared', () => {
  assert.equal(TAINT_CLEARED_TYPE, 'taint-cleared');
});

test('isTainted：taint untrusted → true；null / 非对象 / 其它值 → false；永不抛', () => {
  assert.equal(isTainted(taintedEv(1, 'e1')), true);
  assert.equal(isTainted(Object.assign(Object.create(null), { taint: 'untrusted' })), true);
  assert.equal(isTainted(ev(1, 'e1', { taint: null })), false);
  assert.equal(isTainted(ev(1, 'e1', { taint: 'trusted' })), false);
  assert.equal(isTainted(ev(1, 'e1')), false);
  assert.equal(isTainted(null), false);
  assert.equal(isTainted(undefined), false);
  assert.equal(isTainted('untrusted'), false);
  assert.equal(isTainted(['untrusted']), false);
  assert.equal(isTainted(boom(taintedEv(1, 'e1'), 'taint')), false);
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  assert.equal(isTainted(proxy), false);
});

test('taintState：后来的 taint-cleared（refs 指回）→ clearedBy / clearedSeq / reason，active 不含它', () => {
  const out = taintState([
    taintedEv(1, 'e1'),
    clearedEv(3, 'e3', ['e1'], { body: '主人确认不是外面带的' }),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.tainted, [{
    id: 'e1', seq: 1, taint_refs: ['x'], clearedBy: 'e3', clearedSeq: 3, reason: '主人确认不是外面带的',
  }]);
  assert.deepEqual(out.active, []);
  assert.deepEqual(Object.keys(out.tainted[0]).sort(),
    ['clearedBy', 'clearedSeq', 'id', 'reason', 'seq', 'taint_refs']);
});

test('taintState：没有消解事件 → 三个字段 null，active 含全部，旧事件照留', () => {
  const events = [taintedEv(2, 'e2'), taintedEv(1, 'e1'), ev(3, 'e3')];
  const out = taintState(events);
  assert.deepEqual(out.tainted.map((t) => t.id), ['e1', 'e2']);
  assert.deepEqual(out.active, ['e1', 'e2']);
  for (const t of out.tainted) {
    assert.deepEqual([t.clearedBy, t.clearedSeq, t.reason], [null, null, null]);
  }
  assert.equal(events.length, 3);
});

test('taintState：更早的清除（seq 不大于带污染事件）不算', () => {
  const out = taintState([
    clearedEv(1, 'c1', ['e1']),
    clearedEv(2, 'c2', ['e1']),
    taintedEv(2, 'e1'),
  ]);
  assert.equal(out.tainted[0].clearedBy, null);
  assert.deepEqual(out.active, ['e1']);
});

test('revise 口径：后面的 revise tags 含 refuted / refined 算消解；无这两个标签不算', () => {
  const refuted = taintState([taintedEv(1, 'e1'), reviseEv(4, 'r4', ['e1'], ['refuted'])]);
  assert.equal(refuted.tainted[0].clearedBy, 'r4');
  assert.equal(refuted.tainted[0].clearedSeq, 4);
  assert.equal(refuted.tainted[0].reason, '我改口了');
  assert.deepEqual(refuted.active, []);

  const refined = taintState([taintedEv(1, 'e1'), reviseEv(4, 'r4', ['e1'], ['refined'])]);
  assert.equal(refined.tainted[0].clearedBy, 'r4');

  const plain = taintState([taintedEv(1, 'e1'), reviseEv(4, 'r4', ['e1'], [])]);
  assert.equal(plain.tainted[0].clearedBy, null);
  assert.deepEqual(plain.active, ['e1']);

  const otherTag = taintState([taintedEv(1, 'e1'), reviseEv(4, 'r4', ['e1'], ['unsure'])]);
  assert.equal(otherTag.tainted[0].clearedBy, null);

  const earlyRevise = taintState([reviseEv(1, 'r1', ['e2'], ['refuted']), taintedEv(2, 'e2')]);
  assert.equal(earlyRevise.tainted[0].clearedBy, null);
});

test('多个消解事件取最早（seq 最小）；同 seq 取数组靠前的', () => {
  const out = taintState([
    taintedEv(1, 'e1'),
    clearedEv(6, 'c6', ['e1'], { body: '后' }),
    clearedEv(5, 'c5', ['e1'], { body: '先' }),
    reviseEv(5, 'r5', ['e1'], ['refuted'], { body: '同 seq 靠后' }),
  ]);
  assert.equal(out.tainted[0].clearedBy, 'c5');
  assert.equal(out.tainted[0].clearedSeq, 5);
  assert.equal(out.tainted[0].reason, '先');
  assert.deepEqual(out.active, []);
});

test('坏条目：非对象 / taint_refs 非数组 / 缺 seq 或 id 进 problems；良好条目照常', () => {
  const out = taintState([
    null, 'oops', 7,
    taintedEv(2, 'e2', { taint_refs: 'x' }),
    taintedEv(3, 'e3', { taint_refs: ['ok', 5] }),
    taintedEv(4, 'e4', { seq: 4.5 }),
    taintedEv(5, ''),
    taintedEv(6, 'e6'),
  ]);
  assert.deepEqual(out.tainted.map((t) => t.id), ['e6']);
  assert.deepEqual(out.active, ['e6']);
  assert.equal(out.problems.length, 7);
  for (const p of out.problems) {
    assert.equal(typeof p.why, 'string');
    assert.ok(p.why.length > 0);
  }
  assert.ok(out.problems.some((p) => p.seq === 2 && p.why.includes('taint_refs')));
  assert.ok(out.problems.some((p) => p.seq === 3 && p.why.includes('taint_refs')));
});

test('稀疏 / getter 抛错 / 撤销 Proxy 不抛', () => {
  const sparse = [taintedEv(1, 'e1')];
  sparse.length = 3;
  const sparseOut = taintState(sparse);
  assert.deepEqual(sparseOut.tainted.map((t) => t.id), ['e1']);

  const badSeq = boom(taintedEv(2, 'e2'), 'seq');
  const badTaint = boom(taintedEv(3, 'e3'), 'taint');
  const badRefs = boom(taintedEv(4, 'e4'), 'taint_refs');
  const badBody = boom(clearedEv(5, 'c5', ['e1']), 'body');
  const { proxy, revoke } = Proxy.revocable(taintedEv(6, 'e6'), {});
  revoke();
  assert.doesNotThrow(() => taintState([badSeq, badTaint, badRefs, badBody]));
  assert.doesNotThrow(() => taintState([proxy]));
  assert.doesNotThrow(() => taintState(proxy));
  const mixed = taintState([taintedEv(1, 'e1'), badSeq, badTaint, badRefs, proxy, badBody]);
  assert.deepEqual(mixed.active, ['e1']);
  assert.ok(mixed.problems.length >= 5);
  assert.deepEqual(taintState(null), { tainted: [], active: [], problems: [] });
  assert.deepEqual(taintState('not-array'), { tainted: [], active: [], problems: [] });
});

test('taintState：problems 与 tainted / active 形状，事件按 seq 升序', () => {
  const out = taintState([taintedEv(9, 'e9'), taintedEv(2, 'e2'), clearedEv(1, 'c1', ['e9'])]);
  assert.deepEqual(out.tainted.map((t) => [t.id, t.seq]), [['e2', 2], ['e9', 9]]);
  assert.deepEqual(out.active, ['e2', 'e9']);
  assert.deepEqual(Object.keys(out).sort(), ['active', 'problems', 'tainted']);
});

test('clearedAudit：按 seq 升序，by / seq / target / reason 对；无标签 revise 不出现', () => {
  const out = clearedAudit([
    taintedEv(1, 'e1'),
    taintedEv(2, 'e2'),
    reviseEv(4, 'r4', ['e2'], ['refined'], { body: '我改了' }),
    clearedEv(5, 'c5', ['e1'], { body: '主人确认' }),
    reviseEv(6, 'r6', ['e1'], [], { body: '没标签' }),
    clearedEv(7, 'c7', ['e2'], { body: 42 }),
    clearedEv(8, 'c8', ['无关']),
    clearedEv(0, 'c0', ['e1']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.entries, [
    { by: 'r4', seq: 4, target: 'e2', reason: '我改了' },
    { by: 'c5', seq: 5, target: 'e1', reason: '主人确认' },
    { by: 'c7', seq: 7, target: 'e2', reason: null },
  ]);
  assert.ok(!out.entries.some((e) => e.by === 'r6'));
  assert.ok(out.entries.every((e, i, all) => i === 0 || all[i - 1].seq <= e.seq));
});

test('clearedAudit：一个消解事件指多个带污染 id → 每个 target 一条；坏条目进 problems 且不抛', () => {
  const out = clearedAudit([
    taintedEv(1, 'e1'),
    taintedEv(2, 'e2'),
    clearedEv(5, 'c5', ['e2', 'e1']),
    null,
    taintedEv(7, 'e7', { taint_refs: 'bad' }),
  ]);
  assert.deepEqual(out.entries.map((e) => [e.by, e.target]), [['c5', 'e1'], ['c5', 'e2']]);
  assert.equal(out.problems.length, 2);
  assert.doesNotThrow(() => clearedAudit(null));
});

test('纯函数：深冻结入参不抛、两次一致、不改入参、不带 score 键', () => {
  const events = deepFreeze([
    taintedEv(1, 'e1'),
    reviseEv(4, 'r4', ['e1'], ['refuted']),
    clearedEv(6, 'c6', ['e1']),
  ]);
  const snapshot = structuredClone(events);
  const a = taintState(events);
  const b = taintState(events);
  assert.deepEqual(a, b);
  assert.doesNotThrow(() => clearedAudit(events));
  assert.deepEqual(clearedAudit(events), clearedAudit(events));
  assert.deepEqual(events, snapshot);
  assert.equal(hasScoreKey(a), false);
  assert.equal(hasScoreKey(clearedAudit(events)), false);
  assert.equal(taintState.length, 1);
  assert.equal(clearedAudit.length, 1);
});
