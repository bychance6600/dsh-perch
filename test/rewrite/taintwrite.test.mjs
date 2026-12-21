import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWriteTaint, EPISODE_BOUNDARY_TYPE, UNTRUSTED } from '../../src/taintwrite.js';
const base = (seq, id, type, extra = {}) => ({ seq, id, type, ts: '2026-12-16T10:00:00Z', refs: [], tags: [], body: '',
  source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...extra });
const tainted = (seq, id, type = 'see') => base(seq, id, type, { taint: 'untrusted', taint_refs: ['x'] });
const see = (seq, id) => base(seq, id, 'see');
const split = (seq) => base(seq, `sp-${seq}`, 'episode-split');
const calc = (events, kind, refs, recallTaintRefs) => computeWriteTaint({ events, kind, refs, recallTaintRefs });
const eq = (events, kind, refs, recall, taint, taint_refs) => assert.deepEqual(calc(events, kind, refs, recall), { ok: true, taint, taint_refs });
test('常量 + 主场景：clear 过的 s2 不算，episode→recall→refs 顺序，不改入参', () => {
  assert.equal(EPISODE_BOUNDARY_TYPE, 'episode-split');
  assert.equal(UNTRUSTED, 'untrusted');
  const events = Object.freeze([tainted(1, 's1'), split(2), tainted(3, 's2'), see(4, 's3'), tainted(5, 't1', 'think'),
    base(6, 'clr', 'taint-cleared', { refs: ['s2'] })]);
  const before = structuredClone(events);
  eq(events, 'reflect', ['s1', 's3', 't1'], undefined, 'untrusted', ['s1', 't1']);
  eq(events, 'reflect', ['s1', 't1'], ['t1', 'nope'], 'untrusted', ['t1', 's1']);
  eq(events, 'reflect', ['s1'], ['t1'], 'untrusted', ['t1', 's1']);
  eq(events, 'reflect', ['s3'], ['bad'], null, []);
  assert.deepEqual(events, before, '不改入参');
});
test('未 clear 的当前 episode see 计入；无 split 全部 see；sparse/坏元素跳过', () => {
  const events = [tainted(1, 's1'), split(2), tainted(3, 's2'), see(4, 's3'), tainted(5, 's4')];
  eq(events, 'utterance', ['s3', 's2'], undefined, 'untrusted', ['s2', 's4']);
  eq([tainted(1, 'a'), null, 'x', { seq: 2, type: 'see' }], 'x', [1, null, 'a'], 'bad', 'untrusted', ['a']);
  const sparse = [tainted(1, 'a')]; sparse.length = 3;
  eq(sparse, 'x', undefined, undefined, 'untrusted', ['a']);
});
test('self：refs 段不继承 taint，episode see + recall 仍算', () => {
  eq([tainted(1, 's1'), tainted(2, 't1', 'think')], 'self', ['t1'], undefined, 'untrusted', ['s1']);
  const old = [tainted(1, 's1'), split(2)];
  eq(old, 'self', ['s1'], undefined, null, []);
  eq(old, 'self', ['s1'], ['s1'], 'untrusted', ['s1']);
});
test('events 非数组 → ok:false；refs/recall 非数组当空；冻结输入不改', () => {
  for (const events of [null, 'x', undefined]) assert.deepEqual(computeWriteTaint({ events, kind: 'x' }), { ok: false, taint: null, taint_refs: [] });
  assert.deepEqual(computeWriteTaint(), { ok: false, taint: null, taint_refs: [] });
  const events = Object.freeze([Object.freeze(tainted(1, 's1'))]);
  eq(events, 'reflect', Object.freeze(['s1']), Object.freeze(['s1']), 'untrusted', ['s1']);
  eq(events, 'reflect', 's1', 's1', 'untrusted', ['s1']);
  eq([], 'x', undefined, undefined, null, []);
});
test('getter 抛 / 撤销 Proxy 不逃逸', () => {
  const boom = { seq: 1, id: 's1', taint: 'untrusted', taint_refs: ['x'], get type() { throw new Error('boom'); } };
  assert.doesNotThrow(() => computeWriteTaint({ events: [tainted(1, 's1'), boom], kind: 'x' }));
  const { proxy, revoke } = Proxy.revocable([], {}); revoke();
  assert.doesNotThrow(() => computeWriteTaint({ events: proxy, kind: 'x' }));
  assert.equal(computeWriteTaint({ events: proxy, kind: 'x' }).ok, false);
  assert.deepEqual(computeWriteTaint({ get events() { throw new Error('boom'); } }), { ok: false, taint: null, taint_refs: [] });
});
