import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPerchError } from '../../src/errors.js';
import { canonicalize } from '../../src/event.js';
import { openLedger } from '../../src/ledger.js';
import { DERIVE_VERSION, applyCorrections, derive, invalidateDerived, recordDerived } from '../../src/derive.js';

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const parsed = (file) => linesOf(file).map((line) => JSON.parse(line));
function env(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-derive-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}
let counter = 0;
const sample = (overrides = {}) => ({
  id: `ev-${(counter += 1)}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  body: '今天有一点累', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...overrides,
});
const fixed = () => new Date('2026-12-14T08:00:00.000Z');
const audience = { kind: 'owner', id: null };
const derivedBody = (payload, extra = {}) => JSON.stringify({ kind: 'belief', payload, extractor_version: DERIVE_VERSION, ...extra });
function expectCode(fn, code) {
  assert.throws(fn, (error) => { assert.ok(isPerchError(error)); assert.equal(error.code, code); return true; });
}
/** hand 造一条字段合法的完整事件（纯函数测试用；不写盘）。 */
const ev = (seq, overrides = {}) => ({
  seq, id: `ev-${seq}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  recorded_at: '2026-12-14T16:00:00+08:00', body: `第 ${seq} 条`, body_hash: 'sha256:kept', refs: [], tags: [],
  fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action: null, ...overrides,
});
const correctionOf = (seq, target, patch) => ev(seq, { type: 'correction', body: JSON.stringify({ seq: target, patch }) });

test('derive([])：空 live / stale / problems，版本 = 1', () => {
  assert.equal(DERIVE_VERSION, 1);
  assert.deepEqual(derive([]), { version: 1, live: [], stale: [], problems: [] });
});

test('applyCorrections：两条 correction 叠同一字段后者覆盖，原事件对象不被改', () => {
  const original = ev(1, { body: '原文', tags: [] });
  const input = [original, correctionOf(2, 1, { tags: ['一'], fidelity: 'summary' }), correctionOf(3, 1, { tags: ['二'] })];
  const before = JSON.stringify(input);
  const { events, problems } = applyCorrections(input);
  assert.equal(JSON.stringify(input), before, '入参一个字节都不改');
  assert.deepEqual(problems, []);
  assert.deepEqual([...events.keys()], [1], 'correction 不单独出现在结果里');
  const merged = events.get(1);
  assert.deepEqual(merged.tags, ['二'], '后写覆盖');
  assert.deepEqual([merged.fidelity, merged.body], ['summary', '原文']);
  assert.notEqual(merged, original);
  assert.notEqual(merged.tags, original.tags);
});

test('applyCorrections：墓碑保持 body===""、对它 correction 进 problems；坏 correction 也进 problems 不炸', () => {
  const tomb = ev(1, { body: '', body_hash: 'sha256:kept' });
  const plain = ev(10);
  const bads = [
    ev(2, { type: 'correction', body: '{不是 JSON' }), ev(3, { type: 'correction', body: JSON.stringify({ seq: 1 }) }),
    ev(4, { type: 'correction', body: JSON.stringify({ seq: 1, patch: [] }) }),
    ev(5, { type: 'correction', body: JSON.stringify({ seq: 99, patch: { tags: ['x'] } }) }), ev(6, { type: 'correction', body: 42 }),
  ];
  const { events, problems } = applyCorrections([tomb, ...bads, plain, correctionOf(11, 1, { body: '复活', tags: ['x'] }), correctionOf(12, 10, { tags: ['改'] })]);
  assert.equal(events.get(1).body, '');
  assert.deepEqual(events.get(1).tags, []);
  assert.deepEqual([...events.keys()], [1, 10], 'correction 不单独出现在结果里');
  assert.deepEqual(events.get(10).tags, ['改'], '正常 correction 仍然生效');
  assert.deepEqual(problems.map((p) => p.seq), [2, 3, 4, 5, 6, 11]);
  assert.ok(problems.every((p) => typeof p.why === 'string' && p.why !== ''));
  assert.match(problems.at(-1).why, /墓碑/);
});

test('recordDerived：写进账本后 derive(读回来的事件) 里它在 live，kind / payload / extractor_version 对', (t) => {
  const { file, ledger } = env(t);
  const base = ledger.append(sample({ body: '主人说过的话' }));
  const payload = { belief: '今天很累', score: 2, nested: { b: 1, a: [true, null] } };
  const written = recordDerived({ file, kind: 'belief', payload, refs: [base.id], audience, now: fixed });
  assert.deepEqual([written.type, written.seq], ['derived', 2]);
  assert.deepEqual(written.refs, [base.id]);
  assert.deepEqual(written.source, { kind: 'system', person_id: null });
  assert.deepEqual(written.audience, audience);
  assert.equal(written.ts, '2026-12-14T08:00:00.000Z');
  assert.equal(written.recorded_at, written.ts);
  assert.equal(written.body, canonicalize({ kind: 'belief', payload, extractor_version: DERIVE_VERSION }));
  const events = parsed(file);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0], base);
  assert.deepEqual(events[1], JSON.parse(JSON.stringify(written)));
  const result = derive(events);
  assert.deepEqual([result.problems, result.stale], [[], []]);
  assert.deepEqual(result.live, [{ id: written.id, seq: 2, kind: 'belief', payload, extractor_version: 1 }]);
});

test('invalidateDerived：失效后该 derived 不在 live / stale；再调一次返回 null 且账本行数不变', (t) => {
  const { file, ledger } = env(t);
  const base = ledger.append(sample());
  const d = recordDerived({ file, kind: 'belief', payload: { x: 1 }, refs: [base.id], audience, now: fixed });
  const inv = invalidateDerived({ file, derivedSeq: d.seq, reason: '原文更正，重算', now: fixed });
  assert.equal(inv.type, 'derived-invalidated');
  assert.deepEqual(inv.refs, [d.id]);
  assert.deepEqual([inv.body, inv.source, inv.audience, inv.ts],
    ['原文更正，重算', { kind: 'system', person_id: null }, d.audience, '2026-12-14T08:00:00.000Z']);
  const events = parsed(file);
  assert.equal(events.length, 3);
  assert.deepEqual(events.slice(0, 2), [base, JSON.parse(JSON.stringify(d))], '旧行一个字节都不动');
  const result = derive(events);
  assert.deepEqual([result.live, result.stale, result.problems], [[], [], []]);
  const raw = readFileSync(file, 'utf8');
  assert.equal(invalidateDerived({ file, derivedSeq: d.seq, reason: '再来一次', now: fixed }), null);
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.equal(linesOf(file).length, 3);
});

test('derive：旧 extractor_version / 引用墓碑事件（未失效）→ 进 stale 不进 live', () => {
  const base = ev(1);
  const dead = ev(20, { body: '', body_hash: 'sha256:kept' });
  const old = ev(2, { type: 'derived', refs: [base.id], body: derivedBody({ x: 1 }, { extractor_version: 0 }) });
  const refDead = ev(21, { type: 'derived', refs: [dead.id], body: derivedBody({ x: 2 }) });
  const result = derive([base, old, dead, refDead]);
  assert.equal(result.live.length, 0);
  assert.deepEqual(result.stale.map((v) => v.seq), [2, 21]);
  assert.equal(result.stale[0].id, old.id);
  assert.equal(result.stale[0].payload.x, 1);
  assert.equal(result.stale[0].extractor_version, 0);
  assert.match(result.stale[0].why, /extractor_version/);
  assert.match(result.stale[1].why, /墓碑/);
  assert.deepEqual(result.problems, []);
});

test('derive：坏 body 的 derived 进 problems、不进 live（不炸）', () => {
  const base = ev(1);
  const bads = [
    ev(2, { type: 'derived', body: '{不是 JSON' }), ev(3, { type: 'derived', body: '[]' }),
    ev(4, { type: 'derived', body: JSON.stringify({ kind: 'belief', extractor_version: 1 }) }),
    ev(5, { type: 'derived', body: JSON.stringify({ kind: 'belief', payload: {}, extractor_version: '1' }) }),
    ev(6, { type: 'derived', body: JSON.stringify({ kind: '', payload: {}, extractor_version: 1 }) }),
    ev(7, { type: 'derived', body: 42 }),
  ];
  const result = derive([base, ...bads]);
  assert.equal(result.live.length, 0);
  assert.equal(result.stale.length, 0);
  assert.deepEqual(result.problems.map((p) => p.seq), [2, 3, 4, 5, 6, 7]);
  assert.ok(result.problems.every((p) => typeof p.why === 'string' && p.why !== ''));
});

test('derive：live / stale 都按 seq 升序（入参乱序也一样），同输入两次结果逐字节一致', () => {
  const base = ev(1);
  const oldBody = derivedBody({}, { extractor_version: 0 });
  const d3 = ev(3, { type: 'derived', refs: [base.id], body: derivedBody({ n: 3 }) });
  const d5 = ev(5, { type: 'derived', refs: [base.id], body: derivedBody({ n: 5 }) });
  const events = [ev(7, { type: 'derived', refs: [base.id], body: oldBody }), d5, base, d3, ev(2, { type: 'derived', refs: [base.id], body: oldBody })];
  const before = JSON.stringify(events);
  const first = JSON.stringify(derive(events));
  assert.equal(first, JSON.stringify(derive(events)));
  assert.equal(JSON.stringify(events), before);
  const result = derive(events);
  assert.deepEqual(result.live.map((v) => v.seq), [3, 5]);
  assert.deepEqual(result.stale.map((v) => v.seq), [2, 7]);
});

test('确定性：derive / applyCorrections 源码不碰 fs / Date；失效与 correction 叠加也稳定', () => {
  const events = [
    ev(1), ev(2, { type: 'derived', refs: ['ev-1'], body: derivedBody({ a: 1 }) }),
    ev(3, { type: 'correction', body: JSON.stringify({ seq: 1, patch: { tags: ['x'] } }) }),
    ev(4, { type: 'derived', refs: ['ev-1'], body: derivedBody({ b: 2 }) }),
    ev(5, { type: 'derived-invalidated', refs: ['ev-2'], body: '失效' }), ev(6, { type: 'derived', body: '坏' }),
  ];
  const first = JSON.stringify(derive(events));
  assert.equal(first, JSON.stringify(derive(events)));
  const result = derive(events);
  assert.deepEqual(result.live.map((v) => v.seq), [4]);
  assert.deepEqual(result.stale, []);
  assert.deepEqual(result.problems.map((p) => p.seq), [6]);
  for (const fn of [applyCorrections, derive]) {
    assert.equal(/Date|readFile|writeFile|openSync|fs\./.test(fn.toString()), false, `${fn.name} 必须是纯函数`);
  }
});

test('recordDerived：不合法入参 → E_BAD_ARGUMENT 且不写盘', (t) => {
  const { file, ledger } = env(t);
  ledger.append(sample());
  const raw = readFileSync(file, 'utf8');
  const bads = [
    { kind: '', payload: { x: 1 }, refs: [] }, { kind: '   ', payload: { x: 1 }, refs: [] }, { kind: 42, payload: { x: 1 }, refs: [] },
    { kind: 'k', payload: undefined, refs: [] }, { kind: 'k', payload: { x: undefined }, refs: [] },
    { kind: 'k', payload: [1, undefined], refs: [] }, { kind: 'k', payload: { x: Number.NaN }, refs: [] },
    { kind: 'k', payload: { x: 1 }, refs: 'ev-1' }, { kind: 'k', payload: { x: 1 }, refs: ['ok', 2] }, { kind: 'k', payload: { x: 1 }, refs: null },
  ];
  for (const bad of bads) expectCode(() => recordDerived({ file, audience, now: fixed, ...bad }), 'E_BAD_ARGUMENT');
  expectCode(() => recordDerived({ file: '', kind: 'k', payload: {}, refs: [], audience }), 'E_BAD_ARGUMENT');
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.equal(linesOf(file).length, 1);
});

test('invalidateDerived：找不到 / 不是 derived / 参数不合法 → E_BAD_ARGUMENT，不写盘', (t) => {
  const { dir, file, ledger } = env(t);
  const base = ledger.append(sample());
  const raw = readFileSync(file, 'utf8');
  expectCode(() => invalidateDerived({ file, derivedSeq: 99, reason: '试' }), 'E_BAD_ARGUMENT');
  expectCode(() => invalidateDerived({ file, derivedSeq: base.seq, reason: '试' }), 'E_BAD_ARGUMENT');
  expectCode(() => invalidateDerived({ file: join(dir, 'none.jsonl'), derivedSeq: 1, reason: '试' }), 'E_BAD_ARGUMENT');
  for (const args of [{ derivedSeq: 1, reason: '' }, { derivedSeq: 1, reason: '  ' }, { derivedSeq: 0, reason: '试' }, { derivedSeq: 1.5, reason: '试' }, { derivedSeq: 1, reason: 42 }]) {
    expectCode(() => invalidateDerived({ file, ...args }), 'E_BAD_ARGUMENT');
  }
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.equal(linesOf(file).length, 1);
});
