import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { herSpeak, observe, startEpisode, writeDiary, writeNote } from '../../src/capture.js';
import { recordReplay, recordReflection } from '../../src/reflect.js';
import { maybeWriteReflection, writeReflection, writeReplay } from '../../src/reflect-entry.js';
const FIXED = new Date('2026-12-16T12:00:00Z');
const NOW = () => FIXED;
function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-writenote-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { file, ledger: openLedger({ file }) };
}
const observeTainted = (file) => observe({ file, from: { kind: 'other', person_id: null }, body: '外来的话', taint: 'untrusted', taint_refs: ['src'], now: NOW });
const bad = (fn, label) => assert.throws(fn, (error) => isPerchError(error) && error.code === 'E_BAD_ARGUMENT', label);
test('writeNote：五种 kind 映射到事件形状与 tags', (t) => {
  const { file, ledger } = tempLedger(t);
  const j = writeNote({ file, kind: 'judgment', body: '我觉得……', refs: ['e1', 'e1'], tags: ['日常'], entities: ['小A'],
    stance: 'hold', scope: '关系', uncertainty: '有点犹疑', evidence_refs: ['ev-a'], counterevidence_refs: ['ev-b'], now: NOW });
  assert.deepEqual({ type: j.type, action: j.action, source: j.source, fidelity: j.fidelity, taint: j.taint, taint_refs: j.taint_refs },
    { type: 'judgment', action: 'think', source: { kind: 'her', person_id: null }, fidelity: 'original', taint: null, taint_refs: [] });
  assert.deepEqual(j.refs, ['e1']); assert.deepEqual(j.tags, ['日常', 'stance:hold', 'scope:关系', 'uncertainty:有点犹疑', 'entity:小A']);
  assert.equal(j.ts, FIXED.toISOString()); assert.equal(j.recorded_at, FIXED.toISOString());
  const self = writeNote({ file, kind: 'self', body: '我会这样', refs: ['e1'], unsure: true, now: NOW });
  assert.equal(self.type, 'think'); assert.equal(self.action, 'think'); assert.deepEqual(self.tags, ['self-statement', 'unsure']);
  assert.deepEqual(writeNote({ file, kind: 'self', body: '我确定', refs: ['e1'], now: NOW }).tags, ['self-statement']);
  const rev = writeNote({ file, kind: 'revise', body: '我改口', refs: ['e1'], verdict: 'confirmed', now: NOW });
  assert.equal(rev.type, 'revise'); assert.deepEqual(rev.tags, ['confirmed']);
  assert.equal(writeNote({ file, kind: 'refusal', body: '不', now: NOW }).type, 'refusal');
  assert.equal(writeNote({ file, kind: 'reunion', body: '又见', refs: ['e2'], now: NOW }).type, 'reunion');
  const imp = writeNote({ file, kind: 'impression', body: '印象', about: 'p1', refs: ['e1'], now: NOW });
  assert.equal(imp.type, 'think'); assert.equal(imp.action, 'think');
  assert.deepEqual(imp.source, { kind: 'her', person_id: 'p1' });
  assert.deepEqual(imp.tags, ['impression', 'impression:p1']);
  assert.equal(ledger.verifyChain().ok, true);
});
test('writeNote：非该 kind 字段、缺必填、非法值、上限、diary、id 全拒且不写盘', (t) => {
  const { file } = tempLedger(t);
  const bads = [
    { kind: 'x', body: 'b' }, { kind: 'judgment', body: 'b', unsure: false }, { kind: 'judgment', body: 'b', verdict: 'confirmed' },
    { kind: 'self', body: 'b' }, { kind: 'self', body: 'b', refs: ['e1'], stance: 'hold' }, { kind: 'self', body: 'b', refs: ['e1'], verdict: 'confirmed' },
    { kind: 'self', body: 'b', refs: ['e1'], unsure: 'yes' }, { kind: 'revise', body: 'b', verdict: 'confirmed' }, { kind: 'revise', body: 'b', refs: ['e1'] },
    { kind: 'revise', body: 'b', refs: ['e1'], verdict: 'x' }, { kind: 'revise', body: 'b', refs: ['e1'], verdict: 'refuted', stance: 'hold' },
    { kind: 'refusal', body: 'b', unsure: true }, { kind: 'reunion', body: 'b', verdict: 'refuted' }, { kind: 'refusal', body: 'b', scope: 'x' },
    { kind: 'judgment', body: 'b', stance: 'x' }, { kind: 'judgment', body: 'b', scope: '' }, { kind: 'judgment', body: 'b', uncertainty: '  ' },
    { kind: 'judgment', body: 'b', evidence_refs: 'e1' }, { kind: 'judgment', body: 'b', evidence_refs: ['e1'], counterevidence_refs: ['e1'] },
    { kind: 'refusal', body: 'b', refs: Array.from({ length: 21 }, (_, i) => `e${i}`) }, { kind: 'refusal', body: 'a'.repeat(2001) },
    { kind: 'refusal', body: '' }, { kind: 'refusal', body: 'b', tags: ['diary'] }, { kind: 'refusal', body: 'b', tags: 'x' },
    { kind: 'refusal', body: 'b', refs: 'e1' }, { kind: 'refusal', body: 'b', refs: [1] },
    { kind: 'refusal', body: 'b', id: '' }, { kind: 'refusal', body: 'b', id: null }, { kind: 'refusal', body: 'b', id: 5 },
  ];
  bads.forEach((args, i) => bad(() => writeNote({ file, now: NOW, ...args }), `坏入参 #${i}`));
  assert.equal(existsSync(file), false, '不合法入参不建账本');
  const refs20 = Array.from({ length: 20 }, (_, i) => `e${i}`);
  assert.deepEqual(writeNote({ file, kind: 'refusal', body: 'a'.repeat(2000), refs: [...refs20, 'e0'], now: NOW }).refs, refs20);
  assert.equal(existsSync(file), true);
});
test('writeNote：happened_at 带时区 ISO、不晚于 now、不早于最近 episode-split', (t) => {
  const { file } = tempLedger(t);
  const ok = writeNote({ file, kind: 'judgment', body: '补记', happened_at: '2026-12-16T19:00:00+08:00', now: NOW });
  assert.equal(ok.ts, '2026-12-16T19:00:00+08:00');
  assert.equal(ok.recorded_at, FIXED.toISOString());
  for (const value of ['2026-12-16T10:00:00', '2026-12-16T12:00:01Z', '2026-13-40T10:00:00Z', 123]) {
    bad(() => writeNote({ file, kind: 'refusal', body: 'b', happened_at: value, now: NOW }), `坏 happened_at ${value}`);
  }
  const split = startEpisode({ file, name: '第二幕', now: () => new Date('2026-12-16T12:00:00Z') });
  bad(() => writeNote({ file, kind: 'refusal', body: 'b', happened_at: '2026-12-16T11:59:59Z', now: () => new Date('2026-12-16T13:00:00Z') }), '早于 split');
  const after = writeNote({ file, kind: 'refusal', body: 'b', happened_at: '2026-12-16T12:30:00Z', now: () => new Date('2026-12-16T13:00:00Z') });
  assert.equal(after.ts, '2026-12-16T12:30:00Z');
  assert.ok(split.seq < after.seq);
});
test('writeNote：taint 来自当前 episode see / recall / 引用源；self 的 refs 不继承', (t) => {
  const { file } = tempLedger(t);
  const oldSee = observeTainted(file);
  const j = writeNote({ file, kind: 'judgment', body: '无引用也继承', now: NOW });
  assert.equal(j.taint, 'untrusted');
  assert.deepEqual(j.taint_refs, [oldSee.id]);
  assert.deepEqual(writeNote({ file, kind: 'refusal', body: 'recall', recallTaintRefs: [oldSee.id, 'nope'], now: NOW }).taint_refs, [oldSee.id]);
  const { file: f2 } = tempLedger(t);
  const old2 = observeTainted(f2);
  startEpisode({ file: f2, name: '第二幕', now: NOW });
  const revise = writeNote({ file: f2, kind: 'revise', body: '旧引用', refs: [old2.id], verdict: 'confirmed', now: NOW });
  assert.equal(revise.taint, 'untrusted');
  assert.deepEqual(revise.taint_refs, [old2.id]);
  const selfOld = writeNote({ file: f2, kind: 'self', body: '旧引用不继承', refs: [old2.id], now: NOW });
  assert.equal(selfOld.taint, null); assert.deepEqual(selfOld.taint_refs, []);
  const selfRecall = writeNote({ file: f2, kind: 'self', body: '但 recall 算', refs: [old2.id], recallTaintRefs: [old2.id], now: NOW });
  assert.deepEqual(selfRecall.taint_refs, [old2.id]);
  const newSee = observeTainted(f2);
  assert.deepEqual(writeNote({ file: f2, kind: 'self', body: '当前 see 算', refs: [old2.id], now: NOW }).taint_refs, [newSee.id]);
  const mixed = writeNote({ file: f2, kind: 'judgment', body: '三段顺序', refs: [old2.id], recallTaintRefs: [old2.id], now: NOW });
  assert.deepEqual(mixed.taint_refs, [newSee.id, old2.id]);
});
test('herSpeak/writeDiary：确定性 id、自动 taint、显式 taint 合并', (t) => {
  const { file } = tempLedger(t);
  const diary0 = writeDiary({ file, body: '日记', id: 't2', now: NOW });
  assert.equal(diary0.id, 't2'); assert.equal(diary0.taint, null);
  const see = observeTainted(file);
  const said = herSpeak({ file, body: '自动继承', id: 't1', now: NOW });
  assert.equal(said.id, 't1'); assert.equal(said.taint, 'untrusted'); assert.deepEqual(said.taint_refs, [see.id]);
  assert.deepEqual(herSpeak({ file, body: '显式合并', taint: 'untrusted', taint_refs: ['caller', see.id], now: NOW }).taint_refs, ['caller', see.id]);
  assert.match(writeDiary({ file, body: '日记无 id', now: NOW }).id, /^ev-/);
  bad(() => herSpeak({ file, body: 'x', id: '', now: NOW }), 'herSpeak id 空');
  bad(() => writeDiary({ file, body: 'x', id: '  ', now: NOW }), 'writeDiary id 空白');
  const diaryTaint = writeDiary({ file, body: '日记也继承', now: NOW });
  assert.equal(diaryTaint.taint, 'untrusted'); assert.deepEqual(diaryTaint.taint_refs, [see.id]);
});
test('reflect / reflect-entry：id 与 recallTaintRefs 透传，appendThink 自动 taint / id 校验', (t) => {
  const { file } = tempLedger(t);
  assert.equal(writeReflection({ file, body: '反思', refs: ['e1'], id: 't3', now: NOW }).id, 't3');
  assert.equal(writeReplay({ file, body: '重演', refs: ['e1'], id: 't4', now: NOW }).id, 't4');
  assert.equal(recordReflection({ file, body: '直接', id: 't5', now: NOW }).id, 't5');
  bad(() => recordReflection({ file, body: 'bad id', id: '', now: NOW }), 'recordReflection id 空');
  const { file: f2 } = tempLedger(t);
  const see = observeTainted(f2);
  startEpisode({ file: f2, name: '第二幕', now: NOW });
  const withRecall = writeReflection({ file: f2, body: 'recall', refs: ['e1'], recallTaintRefs: [see.id], id: 't6', now: NOW });
  assert.equal(withRecall.id, 't6'); assert.equal(withRecall.taint, 'untrusted'); assert.deepEqual(withRecall.taint_refs, [see.id]);
  assert.deepEqual(writeReplay({ file: f2, body: 'recall', refs: ['e1'], recallTaintRefs: [see.id], now: NOW }).taint_refs, [see.id]);
  assert.deepEqual(recordReflection({ file: f2, body: '引用源', refs: [see.id], now: NOW }).taint_refs, [see.id]);
  const heavy = [{ seq: 1, id: 'ev-1', turn_id: 'turn-1', type: 'revise', ts: '2026-12-16T10:00:00Z', recorded_at: '2026-12-16T10:00:00Z',
    body: '改口', refs: [], tags: ['refuted'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, action: null }];
  const viaMaybe = maybeWriteReflection({ events: heavy, file: f2, body: '有料', refs: ['e1'], id: 't7', recallTaintRefs: [see.id], now: NOW });
  assert.equal(viaMaybe.wrote, true); assert.equal(viaMaybe.event.id, 't7'); assert.deepEqual(viaMaybe.event.taint_refs, [see.id]);
});
test('writeNote：坏账本透传 E_LEDGER_PARSE；getter 抛收成 E_BAD_ARGUMENT', (t) => {
  const { file } = tempLedger(t);
  writeFileSync(file, '{"seq":1,"broken"\n', 'utf8');
  const before = readFileSync(file);
  assert.throws(() => writeNote({ file, kind: 'refusal', body: 'b', now: NOW }), (error) => isPerchError(error) && error.code === 'E_LEDGER_PARSE');
  assert.deepEqual(readFileSync(file), before);
  const { file: f2 } = tempLedger(t);
  const weird = { file: f2, kind: 'refusal', body: 'b', now: NOW };
  Object.defineProperty(weird, 'refs', { get() { throw new Error('boom'); } });
  bad(() => writeNote(weird), 'getter 抛');
  assert.equal(existsSync(f2), false);
  for (const fn of [writeReplay, writeReflection, maybeWriteReflection, recordReflection, recordReplay]) {
    const o = {}; Object.defineProperty(o, 'id', { get() { throw new Error('boom'); } });
    bad(() => fn(o), `${fn.name} id getter 抛`);
  }
});
