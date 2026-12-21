import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { maybeWriteReflection, writeReflection, writeReplay } from '../../src/reflect-entry.js';

function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-reflect-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}

const FIXED = new Date('2026-12-14T10:00:00Z');
const at = () => () => new Date(FIXED);
const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const eventsOf = (file) => linesOf(file).map((line) => JSON.parse(line));

function event(seq, overrides = {}) {
  return {
    seq,
    id: `ev-${seq}`,
    turn_id: 'turn-1',
    type: 'utterance',
    ts: '2026-12-14T16:00:00+08:00',
    recorded_at: '2026-12-14T16:00:00+08:00',
    body: '一句话',
    refs: [],
    tags: [],
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    action: null,
    ...overrides,
  };
}

function expectBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    return true;
  });
}

test('writeReflection：unsure:false 带 refs 写出 think/think/来源=她，refs 原样，tags 不含 unsure', (t) => {
  const { file, ledger } = tempLedger(t);
  const written = writeReflection({ file, body: '我想明白了', refs: ['ev-1'], now: at() });
  assert.equal(written.type, 'think');
  assert.equal(written.action, 'think');
  assert.equal(written.source.kind, 'her');
  assert.deepEqual(written.source, { kind: 'her', person_id: null });
  assert.deepEqual(written.refs, ['ev-1']);
  assert.deepEqual(written.tags, []);
  assert.equal(written.tags.includes('unsure'), false);
  assert.equal(written.seq, 1);
  assert.equal(linesOf(file).length, 1, '账本应有一行');
  assert.deepEqual(eventsOf(file), [written], '写进账本的就是返回的那条事件');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });

  const withTags = writeReflection({
    file, body: '带标签', refs: ['ev-1', 'ev-2'], tags: ['insight'], now: at(),
  });
  assert.deepEqual(withTags.refs, ['ev-1', 'ev-2'], 'refs 原样');
  assert.deepEqual(withTags.tags, ['insight'], 'unsure:false 不追加 unsure');
  assert.equal(withTags.seq, 2);
});

test('writeReflection：unsure:false 空 / 空白 / 非字符串数组 refs 抛 E_BAD_ARGUMENT 且不写盘', (t) => {
  for (const refs of [[], ['', 'x'], ['  '], ['x', '   '], 'ev-1', [1]]) {
    const { file } = tempLedger(t);
    expectBadArgument(
      () => writeReflection({ file, body: '没指回具体事', refs, now: at() }),
      `refs=${JSON.stringify(refs)}`,
    );
    assert.equal(existsSync(file), false, `refs=${JSON.stringify(refs)} 不该建账本文件`);
  }

  const { file } = tempLedger(t);
  writeReflection({ file, body: '先写一条', refs: ['ev-1'], now: at() });
  const before = statSync(file).size;
  const firstLine = linesOf(file)[0];
  expectBadArgument(() => writeReflection({ file, body: '空 refs', refs: [], now: at() }), '已有账本 refs=[]');
  expectBadArgument(() => writeReflection({ file, body: '空白 refs', refs: ['  '], now: at() }), '已有账本 refs=["  "]');
  assert.equal(statSync(file).size, before, '已有账本字节数不变');
  assert.equal(linesOf(file)[0], firstLine, '旧行不变');
});

test('writeReflection：unsure:true 是合法出口，空 refs 也能写，tags 追加 unsure 且不重复', (t) => {
  const { file, ledger } = tempLedger(t);

  const blank = writeReflection({ file, body: '我还没想清楚', unsure: true, now: at() });
  assert.equal(blank.type, 'think');
  assert.equal(blank.action, 'think');
  assert.equal(blank.source.kind, 'her');
  assert.deepEqual(blank.refs, []);
  assert.deepEqual(blank.tags, ['unsure']);
  assert.equal(linesOf(file).length, 1);

  const withRefs = writeReflection({
    file, body: '没想清楚但记得是哪件事', refs: ['ev-1'], unsure: true, tags: ['raw'], now: at(),
  });
  assert.deepEqual(withRefs.refs, ['ev-1']);
  assert.deepEqual(withRefs.tags, ['raw', 'unsure'], '有 refs 也带 unsure');

  const already = writeReflection({
    file, body: '已经带着 unsure', refs: ['ev-2'], unsure: true, tags: ['unsure'], now: at(),
  });
  assert.deepEqual(already.tags, ['unsure'], '已有 unsure 不重复追加');

  const before = statSync(file).size;
  expectBadArgument(
    () => writeReflection({ file, body: '坏 unsure', refs: ['ev-1'], unsure: 'yes', now: at() }),
    "unsure='yes'",
  );
  expectBadArgument(
    () => writeReflection({ file, body: '坏 unsure', refs: [], unsure: 1, now: at() }),
    'unsure=1',
  );
  expectBadArgument(
    () => writeReflection({ file, body: '坏 tags', refs: ['ev-1'], tags: 'unsure', now: at() }),
    'tags 非数组',
  );
  expectBadArgument(
    () => writeReflection({ file, body: '坏 tags 元素', refs: ['ev-1'], tags: [1], now: at() }),
    'tags 非字符串数组',
  );
  assert.equal(statSync(file).size, before, '不合法入参不写盘');
  assert.equal(eventsOf(file).length, 3);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 3, problems: [] });
});

test('writeReplay：refs 非空经 recordReplay 写入，tags 含 replay；空 refs 抛 E_BAD_ARGUMENT 不建文件', (t) => {
  const { file, ledger } = tempLedger(t);
  const written = writeReplay({ file, body: '我想起旧事', refs: ['ev-1'], now: at() });
  assert.equal(written.type, 'think');
  assert.equal(written.action, 'think');
  assert.equal(written.source.kind, 'her');
  assert.deepEqual(written.refs, ['ev-1']);
  assert.deepEqual(written.tags, ['replay']);
  assert.equal(linesOf(file).length, 1);
  assert.deepEqual(eventsOf(file), [written]);

  const withTags = writeReplay({ file, body: '又想起来', refs: ['ev-2'], tags: ['旧事'], now: at() });
  assert.deepEqual(withTags.tags, ['旧事', 'replay']);
  assert.equal(withTags.seq, 2);

  const before = statSync(file).size;
  expectBadArgument(() => writeReplay({ file, body: '空 refs', refs: [], now: at() }), '已有账本 refs=[]');
  expectBadArgument(() => writeReplay({ file, body: '缺 refs', now: at() }), '缺 refs');
  expectBadArgument(() => writeReplay({ file, body: '坏 refs', refs: 'ev-1', now: at() }), 'refs 非数组');
  assert.equal(statSync(file).size, before, '不合法的重演不写盘');

  const fresh = tempLedger(t);
  expectBadArgument(() => writeReplay({ file: fresh.file, body: '空 refs', refs: [], now: at() }), '新账本 refs=[]');
  assert.equal(existsSync(fresh.file), false, '空 refs 的重演不该建文件');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 2, problems: [] });
});

test('writeReflection 与 writeReplay 交错写入：seq 递增、各自 tags 互不干扰', (t) => {
  const { file, ledger } = tempLedger(t);
  const first = writeReflection({ file, body: '反思一条', refs: ['ev-1'], now: at() });
  const replay = writeReplay({ file, body: '重演一条', refs: ['ev-1'], now: at() });
  const second = writeReflection({ file, body: '再来一条', refs: ['ev-2'], now: at() });
  assert.deepEqual([first.seq, replay.seq, second.seq], [1, 2, 3]);
  assert.deepEqual(first.tags, []);
  assert.deepEqual(replay.tags, ['replay']);
  assert.deepEqual(second.tags, []);
  assert.equal(linesOf(file).length, 3);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 3, problems: [] });
});

test('maybeWriteReflection：空 events / 没料不写、不算失败、不建账本文件', (t) => {
  const { file } = tempLedger(t);
  const empty = maybeWriteReflection({ events: [], file, body: '没料', refs: ['ev-1'], now: at() });
  assert.deepEqual(empty, { attempted: false, wrote: false, need: false });
  assert.equal(existsSync(file), false, '没料不建账本文件');

  const plain = maybeWriteReflection({ events: [event(1), event(2)], file, body: '只是说了一句', now: at() });
  assert.deepEqual(plain, { attempted: false, wrote: false, need: false });
  assert.equal(existsSync(file), false, '没料不建账本文件');

  const light = maybeWriteReflection({
    events: [event(1, { type: 'revise', tags: ['refined'] })], file, body: '一条轻料不够', now: at(),
  });
  assert.deepEqual(light, { attempted: false, wrote: false, need: false });
  assert.equal(existsSync(file), false, '轻料没攒够不写');

  const ragged = maybeWriteReflection({
    events: [null, '坏条目', { seq: '坏' }, event(1)], file, body: '坏条目不抛', now: at(),
  });
  assert.deepEqual(ragged, { attempted: false, wrote: false, need: false });
  assert.equal(existsSync(file), false, '坏条目不抛、没料仍不写');
});

test('maybeWriteReflection：有重料（her revise + refuted）就想 → wrote:true 并返回事件（账本 1 行）', (t) => {
  const { file, ledger } = tempLedger(t);
  const events = [
    event(1, { body: '我先前的说法' }),
    event(2, { type: 'revise', tags: ['refuted'], source: { kind: 'her', person_id: null } }),
  ];
  const result = maybeWriteReflection({
    events, file, body: '我把这件事想清楚了', refs: ['ev-1', 'ev-2'], tags: ['insight'], now: at(),
  });
  assert.equal(result.attempted, true);
  assert.equal(result.wrote, true);
  assert.equal(result.need, true);
  assert.equal(result.event.type, 'think');
  assert.equal(result.event.action, 'think');
  assert.equal(result.event.source.kind, 'her');
  assert.deepEqual(result.event.refs, ['ev-1', 'ev-2']);
  assert.deepEqual(result.event.tags, ['insight']);
  assert.equal(result.event.seq, 1);
  assert.equal(linesOf(file).length, 1, '账本有 1 行');
  assert.deepEqual(eventsOf(file), [result.event]);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('maybeWriteReflection：有料时 unsure:true 走没想清楚出口；triggerOptions 透传', (t) => {
  const { file } = tempLedger(t);
  const result = maybeWriteReflection({
    events: [event(1, { type: 'revise', tags: ['refuted'] })],
    file, body: '我还没想清楚', refs: [], unsure: true, now: at(),
  });
  assert.equal(result.attempted, true);
  assert.equal(result.wrote, true);
  assert.equal(result.need, true);
  assert.deepEqual(result.event.tags, ['unsure']);
  assert.deepEqual(result.event.refs, []);

  const fresh = tempLedger(t);
  const light = maybeWriteReflection({
    events: [event(1, { type: 'revise', tags: ['refined'] })],
    file: fresh.file, body: '轻料也想', refs: ['ev-1'], now: at(), triggerOptions: { lightThreshold: 1 },
  });
  assert.equal(light.need, true);
  assert.equal(light.wrote, true);
  assert.equal(eventsOf(fresh.file).length, 1);
});

test('maybeWriteReflection：参数非法抛 E_BAD_ARGUMENT；有料但 refs 违反硬规矩照常抛且不写盘', (t) => {
  const { file } = tempLedger(t);
  expectBadArgument(
    () => maybeWriteReflection({ events: 'x', file, body: '好', refs: ['ev-1'] }), 'events 非数组',
  );
  expectBadArgument(
    () => maybeWriteReflection({ events: [], file, body: '好', refs: ['ev-1'], unsure: 'yes' }), 'unsure 非 boolean',
  );
  expectBadArgument(
    () => maybeWriteReflection({ events: [], file, body: '好', refs: 'ev-1' }), 'refs 非字符串数组',
  );
  expectBadArgument(
    () => maybeWriteReflection({ events: [], file, body: '好', refs: [1] }), 'refs 元素非字符串',
  );
  expectBadArgument(
    () => maybeWriteReflection({ events: [], file, body: '好', refs: ['ev-1'], tags: 'x' }), 'tags 非字符串数组',
  );
  assert.equal(existsSync(file), false, '参数非法不建文件');

  const heavy = [event(1, { type: 'revise', tags: ['refuted'] })];
  expectBadArgument(
    () => maybeWriteReflection({ events: heavy, file, body: '有料但没指回具体事', refs: [], now: at() }),
    '有料 + unsure:false + 空 refs',
  );
  expectBadArgument(
    () => maybeWriteReflection({ events: heavy, file, body: '有料但 refs 空白', refs: ['  '], now: at() }),
    '有料 + unsure:false + 空白 refs',
  );
  assert.equal(existsSync(file), false, 'refs 违反硬规矩不写盘');
});

test('纯函数：refs / tags / events / triggerOptions 深冻结不抛、入参不被改', (t) => {
  const { file, ledger } = tempLedger(t);
  const refs = Object.freeze(['ev-1']);
  const tags = Object.freeze(['insight']);
  const snapshot = structuredClone({ refs, tags });

  const normal = writeReflection({ file, body: '指回具体事', refs, tags, now: at() });
  assert.deepEqual(normal.refs, ['ev-1']);
  assert.deepEqual(normal.tags, ['insight']);
  assert.deepEqual({ refs, tags }, snapshot);
  assert.deepEqual(tags, ['insight'], '原 tags 不该被塞进 unsure');

  const unsure = writeReflection({
    file, body: '没想清楚', refs: Object.freeze([]), unsure: true, tags, now: at(),
  });
  assert.deepEqual(unsure.tags, ['insight', 'unsure']);
  assert.deepEqual(tags, ['insight'], '原 tags 仍是原样');

  const replayTags = Object.freeze(['旧事']);
  const replay = writeReplay({
    file, body: '想起旧事', refs: Object.freeze(['ev-1']), tags: replayTags, now: at(),
  });
  assert.deepEqual(replay.tags, ['旧事', 'replay']);
  assert.deepEqual(replayTags, ['旧事'], '原 tags 不该被塞进 replay');

  const events = Object.freeze([
    Object.freeze(event(1, { type: 'revise', tags: Object.freeze(['refuted']) })),
  ]);
  const eventsSnapshot = structuredClone(events);
  const result = maybeWriteReflection({
    events, file, body: '有料就想', refs: Object.freeze(['ev-1']), tags: Object.freeze(['insight']),
    now: at(), triggerOptions: Object.freeze({ lightThreshold: 2 }),
  });
  assert.equal(result.wrote, true);
  assert.deepEqual(result.event.tags, ['insight']);
  assert.deepEqual(events, eventsSnapshot, 'events 不该被改');
  assert.equal(events.length, 1);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 4, problems: [] });
});
