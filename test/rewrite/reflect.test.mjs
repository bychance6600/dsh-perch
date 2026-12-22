import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import {
  isBackdated,
  recordReplay,
  recordReflection,
  reflectSignals,
  reflectionMarker,
  wantsReflection,
} from '../../src/reflect.js';

function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-reflect-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}

function event(seq, overrides = {}) {
  return {
    seq,
    id: `ev-${seq}`,
    turn_id: 'turn-1',
    type: 'utterance',
    ts: '2026-12-14T16:00:00+08:00',
    recorded_at: '2026-12-14T16:00:00+08:00',
    body: '一句话',
    body_hash: null,
    refs: [],
    tags: [],
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    action: null,
    ...overrides,
  };
}

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const eventsOf = (file) => linesOf(file).map((line) => JSON.parse(line));
function expectBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    return true;
  });
}

test('reflectSignals：空数组全 0；四类信号各 1 条；多标签按项分别计入 total', () => {
  assert.deepEqual(reflectSignals([]), { revise: 0, conflict: 0, promise: 0, milestone: 0, total: 0 });
  const each = [
    event(1, { type: 'revise' }),
    event(2, { tags: ['conflict'] }),
    event(3, { tags: ['promise'] }),
    event(4, { tags: ['milestone'] }),
  ];
  assert.deepEqual(reflectSignals(each), { revise: 1, conflict: 1, promise: 1, milestone: 1, total: 4 });
  const multi = [event(5, { tags: ['promise', 'milestone'] })];
  assert.deepEqual(reflectSignals(multi), { revise: 0, conflict: 0, promise: 1, milestone: 1, total: 2 });
});

test('reflectSignals：只算 seq > sinceSeq 的事件', () => {
  const events = [
    event(1, { type: 'revise' }),
    event(2, { tags: ['promise'] }),
    event(3, { tags: ['conflict'] }),
  ];
  assert.deepEqual(reflectSignals(events, { sinceSeq: 1 }), { revise: 0, conflict: 1, promise: 1, milestone: 0, total: 2 });
  assert.deepEqual(reflectSignals(events, { sinceSeq: 2 }), { revise: 0, conflict: 1, promise: 0, milestone: 0, total: 1 });
  assert.deepEqual(reflectSignals(events, { sinceSeq: 3 }), { revise: 0, conflict: 0, promise: 0, milestone: 0, total: 0 });
});

test('wantsReflection：全 0 不想；四项任一 > 0 才想', () => {
  const zero = { revise: 0, conflict: 0, promise: 0, milestone: 0, total: 0 };
  assert.equal(wantsReflection(zero), false);
  for (const key of ['revise', 'conflict', 'promise', 'milestone']) {
    assert.equal(wantsReflection({ ...zero, [key]: 1, total: 1 }), true, key);
  }
});

test('reflectionMarker：没有反思是 0；写两条 recordReflection 后取第二条 seq；非她 / 非反思不算', (t) => {
  const { file } = tempLedger(t);
  assert.equal(reflectionMarker([]), 0);
  const noise = [
    event(9, { type: 'think', action: 'say' }),
    event(10, { type: 'think', action: 'think', source: { kind: 'owner', person_id: null } }),
    event(11, { type: 'utterance' }),
  ];
  assert.equal(reflectionMarker(noise), 0);

  const first = recordReflection({ file, body: '我先想想', now: () => new Date('2026-12-14T10:00:00Z') });
  assert.equal(reflectionMarker(eventsOf(file)), first.seq);
  const second = recordReflection({ file, body: '再想想', now: () => new Date('2026-12-14T10:01:00Z') });
  assert.equal(second.seq, 2);
  assert.equal(reflectionMarker(eventsOf(file)), second.seq);
});

test('reflectionMarker：重演不算反思标记（反思之后再重演仍指向那条反思；只有重演是 0）', (t) => {
  const { file } = tempLedger(t);
  const reflection = recordReflection({ file, body: '我把这件事想明白了', now: () => new Date('2026-12-14T12:00:00Z') });
  const replay = recordReplay({
    file, body: '我提一句旧事', refs: [reflection.id], now: () => new Date('2026-12-14T12:01:00Z'),
  });
  assert.equal(replay.seq, 2);
  assert.deepEqual(replay.tags, ['replay']);
  assert.equal(reflectionMarker(eventsOf(file)), reflection.seq, '重演不该推进反思标记');

  const fresh = tempLedger(t);
  const old = fresh.ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
  recordReplay({ file: fresh.file, body: '只提旧事', refs: [old.id], now: () => new Date('2026-12-14T12:02:00Z') });
  assert.equal(reflectionMarker(eventsOf(fresh.file)), 0, '只有重演时 marker 为 0');
});

test('recordReflection：追加 think/think/来源=她；字段对、默认值对、旧行不改', (t) => {
  const { file, ledger } = tempLedger(t);
  const old = ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
  const oldLine = linesOf(file)[0];
  const fixed = new Date('2026-12-14T10:00:00Z');
  const written = recordReflection({
    file, body: '我把这件事想明白了', refs: [old.id], tags: ['insight'], audience: { kind: 'owner', id: null }, now: () => fixed,
  });
  assert.equal(written.type, 'think');
  assert.equal(written.action, 'think');
  assert.deepEqual(written.source, { kind: 'her', person_id: null });
  assert.equal(written.body, '我把这件事想明白了');
  assert.deepEqual(written.refs, [old.id]);
  assert.deepEqual(written.tags, ['insight']);
  assert.deepEqual(written.audience, { kind: 'owner', id: null });
  assert.equal(written.ts, fixed.toISOString());
  assert.equal(written.recorded_at, fixed.toISOString());
  assert.equal(written.seq, 2);
  assert.equal(linesOf(file)[0], oldLine, '旧行一个字节都不能改');
  assert.deepEqual(eventsOf(file)[1], written);

  const minimal = recordReflection({ file, body: '只想一句', now: () => new Date('2026-12-14T10:01:00Z') });
  assert.deepEqual(minimal.refs, []);
  assert.deepEqual(minimal.tags, []);
  assert.deepEqual(minimal.audience, { kind: 'owner', id: null });
  assert.equal(linesOf(file)[0], oldLine);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 3, problems: [] });
});

test('recordReplay：强制带 replay 标签、refs 必填非空、追加事件形状对', (t) => {
  const { file, ledger } = tempLedger(t);
  const old = ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
  const written = recordReplay({ file, body: '那天我又想起那件事', refs: [old.id], now: () => new Date('2026-12-14T11:00:00Z') });
  assert.equal(written.type, 'think');
  assert.equal(written.action, 'think');
  assert.deepEqual(written.source, { kind: 'her', person_id: null });
  assert.deepEqual(written.tags, ['replay']);
  assert.deepEqual(written.refs, [old.id]);
  const withTags = recordReplay({ file, body: '又想起', refs: [old.id], tags: ['旧事'], now: () => new Date('2026-12-14T11:01:00Z') });
  assert.deepEqual(withTags.tags, ['旧事', 'replay']);
  const again = recordReplay({ file, body: '再提', refs: [old.id], tags: ['replay'], now: () => new Date('2026-12-14T11:02:00Z') });
  assert.deepEqual(again.tags, ['replay']);

  const before = statSync(file).size;
  expectBadArgument(() => recordReplay({ file, body: '空 refs', refs: [] }), 'refs=[]');
  expectBadArgument(() => recordReplay({ file, body: '缺 refs' }), 'refs 缺失');
  expectBadArgument(() => recordReplay({ file, body: '坏 refs', refs: [1] }), 'refs 非字符串');
  for (const tag of ['conflict', 'promise', 'milestone']) {
    expectBadArgument(() => recordReplay({ file, body: '不收有料标签', refs: [old.id], tags: [tag] }), `tags 含 ${tag}`);
  }
  assert.equal(statSync(file).size, before, '不合法入参不写盘');
  const fresh = tempLedger(t);
  expectBadArgument(() => recordReplay({ file: fresh.file, body: '空 refs', refs: [] }), '新账本 refs=[]');
  expectBadArgument(() => recordReplay({ file: fresh.file, body: '不收有料标签', refs: [old.id], tags: ['conflict'] }), '新账本有料标签');
  assert.equal(existsSync(fresh.file), false, '不合法的重演不该建文件');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 4, problems: [] });
});

test('recordReflection：空 body、非数组 refs/tags 抛 E_BAD_ARGUMENT，不写盘', (t) => {
  const { file, ledger } = tempLedger(t);
  ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
  const before = statSync(file).size;
  expectBadArgument(() => recordReflection({ file, body: '' }), '空 body');
  expectBadArgument(() => recordReflection({ file, body: '   ' }), '空白 body');
  expectBadArgument(() => recordReflection({ file, body: 42 }), '非字符串 body');
  expectBadArgument(() => recordReflection({ file, body: '好', refs: 'ev-1' }), 'refs 非数组');
  expectBadArgument(() => recordReflection({ file, body: '好', tags: 'x' }), 'tags 非数组');
  assert.equal(statSync(file).size, before, '不合法入参不写盘');
  const fresh = tempLedger(t);
  expectBadArgument(() => recordReflection({ file: fresh.file, body: '', refs: [] }), '新账本空 body');
  assert.equal(existsSync(fresh.file), false, '不合法的反思不该建文件');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('isBackdated：ts 早于 recorded_at 才算补记；相等 / 晚于 / 坏时间都 false 且不抛', () => {
  assert.equal(isBackdated({ ts: '2026-12-10T00:00:00Z', recorded_at: '2026-12-14T00:00:00Z' }), true);
  assert.equal(isBackdated({ ts: '2026-12-14T00:00:00+08:00', recorded_at: '2026-12-14T00:00:00+08:00' }), false);
  assert.equal(isBackdated({ ts: '2026-12-14T08:00:00+08:00', recorded_at: '2026-12-14T00:00:00Z' }), false);
  assert.equal(isBackdated({ ts: '2026-12-15T00:00:00Z', recorded_at: '2026-12-14T00:00:00Z' }), false);
  assert.equal(isBackdated({ ts: '不是时间', recorded_at: '2026-12-14T00:00:00Z' }), false);
  assert.equal(isBackdated({ ts: '2026-12-10T00:00:00Z', recorded_at: '坏' }), false);
  assert.equal(isBackdated({ ts: '2026-12-10T00:00:00Z' }), false);
  assert.equal(isBackdated({ ts: 123, recorded_at: '2026-12-14T00:00:00Z' }), false);
  assert.equal(isBackdated(null), false);
});

test('确定性：同输入连调两次结果相同、入参不被改、冻结入参也能算', () => {
  const events = Object.freeze([
    Object.freeze(event(1, { type: 'revise' })),
    Object.freeze(event(2, { tags: Object.freeze(['promise', 'milestone']) })),
  ]);
  const snapshot = structuredClone(events);
  const first = reflectSignals(events);
  const second = reflectSignals(events);
  assert.deepEqual(first, second);
  assert.deepEqual(first, { revise: 1, conflict: 0, promise: 1, milestone: 1, total: 3 });
  assert.deepEqual(events, snapshot);
  assert.equal(wantsReflection(first), true);
  assert.equal(wantsReflection({ revise: 0, conflict: 0, promise: 0, milestone: 0, total: 0 }), false);
  assert.equal(reflectionMarker(events), 0);
  assert.equal(isBackdated(event(1)), false);
});
