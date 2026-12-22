import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { episodeMap } from '../../src/episode.js';
import { herSpeak, observe, writeDiary, startEpisode } from '../../src/capture.js';

const FIXED = new Date('2026-12-14T10:00:00Z');

function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-capture-index-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const eventsOf = (file) => linesOf(file).map((line) => JSON.parse(line));

function expectBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    return true;
  }, label);
}

function expectTagProblems(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    assert.ok(Array.isArray(error.context.problems) && error.context.problems.length > 0, `${label} context 要带非空 problems`);
    return true;
  }, label);
}

function seed(ledger) {
  return ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
}

test('封闭词表闸：越界 emotion/scene 标签在写盘前拒（herSpeak / observe），合法标签通过', (t) => {
  const fresh = tempLedger(t);
  expectTagProblems(() => herSpeak({ file: fresh.file, body: '好', tags: ['emotion:bored'], now: () => FIXED }), 'herSpeak 越界 emotion');
  expectTagProblems(() => herSpeak({ file: fresh.file, body: '好', tags: ['emotion:'], now: () => FIXED }), 'herSpeak 空 emotion 值');
  expectTagProblems(() => observe({ file: fresh.file, from: { kind: 'world' }, body: '好', tags: ['scene:office'], now: () => FIXED }), 'observe 越界 scene');
  assert.equal(existsSync(fresh.file), false, '越界标签不能建账本文件');

  const { file, ledger } = tempLedger(t);
  seed(ledger);
  const before = readFileSync(file);
  expectTagProblems(() => herSpeak({ file, body: '好', tags: ['emotion:nope'], now: () => FIXED }), '旧账本 herSpeak 越界');
  expectTagProblems(() => observe({ file, from: { kind: 'world' }, body: '好', tags: ['scene:nope'], now: () => FIXED }), '旧账本 observe 越界');
  assert.deepEqual(readFileSync(file), before, '越界标签不能改旧字节');

  const said = herSpeak({ file, body: '有点累', tags: ['emotion:tired', 'scene:meal'], now: () => FIXED });
  assert.deepEqual(said.tags, ['emotion:tired', 'scene:meal']);
  const seen = observe({ file, from: { kind: 'owner' }, body: '吃饭', tags: ['emotion:happy', '日常'], now: () => FIXED });
  assert.deepEqual(seen.tags, ['emotion:happy', '日常'], '无前缀标签不受影响');
  const diary = writeDiary({ file, body: '日记', now: () => FIXED });
  assert.deepEqual(diary.tags, ['diary']);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 4, problems: [] });
});

test('实体标签：entities 追加 entity:<name>、去重、trim、不改入参；已有同名不重复', (t) => {
  const { file, ledger } = tempLedger(t);
  const names = ['兔子', '骨头', '兔子'];
  const written = herSpeak({ file, body: '看见兔子啃骨头', tags: ['日常'], entities: names, now: () => FIXED });
  assert.deepEqual(written.tags, ['日常', 'entity:兔子', 'entity:骨头']);
  assert.deepEqual(names, ['兔子', '骨头', '兔子'], '入参数组不被修改');

  const seen = observe({ file, from: { kind: 'world' }, body: '一只兔子', entities: [' 兔子 '], now: () => FIXED });
  assert.deepEqual(seen.tags, ['entity:兔子']);

  const again = herSpeak({ file, body: '又一只兔子', tags: ['entity:兔子'], entities: ['兔子'], now: () => FIXED });
  assert.deepEqual(again.tags, ['entity:兔子'], '已存在的同名标签不重复加');

  const plain = herSpeak({ file, body: '没有实体', tags: ['日常'], now: () => FIXED });
  assert.deepEqual(plain.tags, ['日常']);
  const explicitUndefined = observe({ file, from: { kind: 'world' }, body: '明确 undefined', entities: undefined, now: () => FIXED });
  assert.deepEqual(explicitUndefined.tags, []);
  assert.deepEqual(eventsOf(file).map((event) => event.seq), [1, 2, 3, 4, 5]);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 5, problems: [] });
});

test('实体标签：坏 entities（空串 / 非字符串元素 / 非数组）拒且不写盘', (t) => {
  const bad = [['非数组字符串', '兔子'], ['null', null], ['含数字元素', [42]], ['空白元素', ['  ']], ['含 null 元素', ['兔子', null]]];
  const fresh = tempLedger(t);
  for (const [label, entities] of bad) {
    expectBadArgument(() => herSpeak({ file: fresh.file, body: '好', entities, now: () => FIXED }), `herSpeak ${label}`);
    expectBadArgument(() => observe({ file: fresh.file, from: { kind: 'world' }, body: '好', entities, now: () => FIXED }), `observe ${label}`);
  }
  assert.equal(existsSync(fresh.file), false, '坏 entities 不能建账本文件');

  const { file, ledger } = tempLedger(t);
  seed(ledger);
  const before = readFileSync(file);
  expectBadArgument(() => herSpeak({ file, body: '好', entities: [42], now: () => FIXED }), '旧账本 herSpeak 坏实体');
  expectBadArgument(() => observe({ file, from: { kind: 'world' }, body: '好', entities: { 0: '兔子' }, now: () => FIXED }), '旧账本 observe 非数组');
  assert.deepEqual(readFileSync(file), before, '坏 entities 不能改旧字节');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('startEpisode：写出 episode-split 事件字段全对、episodeMap 认得、verifyChain ok', (t) => {
  const { file, ledger } = tempLedger(t);
  const event = startEpisode({ file, name: ' 晚餐 ', now: () => FIXED });
  assert.equal(event.type, 'episode-split');
  assert.equal(event.action, 'do');
  assert.equal(event.body, '晚餐');
  assert.deepEqual(event.source, { kind: 'system', person_id: null });
  assert.deepEqual(event.audience, { kind: 'owner', id: null });
  assert.deepEqual(event.tags, []);
  assert.deepEqual(event.refs, []);
  assert.equal(event.taint, null);
  assert.deepEqual(event.taint_refs, []);
  assert.equal(event.fidelity, 'original');
  assert.equal(event.turn_id, 'capture');
  assert.match(event.id, /^ev-.+/);
  assert.equal(event.ts, FIXED.toISOString());
  assert.equal(event.recorded_at, FIXED.toISOString());
  assert.equal(event.seq, 1);
  assert.deepEqual(eventsOf(file)[0], event);

  herSpeak({ file, body: '开吃', now: () => FIXED });
  const { bySeq, problems } = episodeMap(eventsOf(file));
  assert.deepEqual(problems, []);
  assert.equal(bySeq[event.seq], '晚餐');
  assert.equal(bySeq[2], '晚餐', 'split 之后的事件也归这个 episode');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 2, problems: [] });
});

test('startEpisode：坏 name / 坏 file 拒且不写盘', (t) => {
  const fresh = tempLedger(t);
  const badNames = ['', '   ', 42, null, undefined];
  for (const name of badNames) {
    expectBadArgument(() => startEpisode({ file: fresh.file, name, now: () => FIXED }), `name=${String(name)}`);
  }
  expectBadArgument(() => startEpisode({ file: fresh.file, now: () => FIXED }), '缺 name');
  expectBadArgument(() => startEpisode({ file: '', name: '晚餐', now: () => FIXED }), 'file 空');
  expectBadArgument(() => startEpisode({ file: 42, name: '晚餐', now: () => FIXED }), 'file 非字符串');
  expectBadArgument(() => startEpisode({ name: '晚餐', now: () => FIXED }), '缺 file');
  assert.equal(existsSync(fresh.file), false, '坏参数不能建账本文件');

  const { file, ledger } = tempLedger(t);
  seed(ledger);
  const before = readFileSync(file);
  expectBadArgument(() => startEpisode({ file, name: '', now: () => FIXED }), '旧账本空 name');
  expectBadArgument(() => startEpisode({ file, name: 7, now: () => FIXED }), '旧账本非字符串 name');
  assert.deepEqual(readFileSync(file), before, '坏参数不能改旧字节');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('旧行为回归：herSpeak 传 source 仍拒、observe 传 from her 仍拒', (t) => {
  const { file } = tempLedger(t);
  expectBadArgument(() => herSpeak({ file, body: '冒充', source: { kind: 'system', person_id: null } }), 'herSpeak source');
  expectBadArgument(() => observe({ file, from: { kind: 'her', person_id: null }, body: '冒充' }), 'observe from her');
  assert.equal(existsSync(file), false, '被拒调用不写盘');
  const said = herSpeak({ file, body: '我说的', now: () => FIXED });
  assert.deepEqual(said.source, { kind: 'her', person_id: null });
  assert.equal(said.type, 'utterance');
});
