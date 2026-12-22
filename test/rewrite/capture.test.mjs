import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { DIARY_TAG, herSpeak, isDiary, observe, writeDiary } from '../../src/capture.js';

function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-capture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const eventsOf = (file) => linesOf(file).map((line) => JSON.parse(line));
const FIXED = new Date('2026-12-14T10:00:00Z');

function expectBadArgument(fn, label) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error), `${label} 抛出来的不是 PerchError`);
    assert.equal(error.code, 'E_BAD_ARGUMENT', label);
    return true;
  }, label);
}

function seed(ledger) {
  return ledger.append({
    id: 'ev-old', turn_id: 'turn-0', type: 'utterance', ts: '2026-12-14T09:00:00+08:00', body: '旧事',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  });
}

test('herSpeak：写进账本字段全对、verifyChain ok、旧行逐字节不变', (t) => {
  const { file, ledger } = tempLedger(t);
  const old = seed(ledger);
  const oldLine = linesOf(file)[0];
  const written = herSpeak({
    file, body: '今天天气不错', refs: [old.id], tags: ['日常'],
    audience: { kind: 'person', id: 'p-1' }, now: () => FIXED,
  });
  assert.equal(written.type, 'utterance');
  assert.equal(written.action, 'say');
  assert.deepEqual(written.source, { kind: 'her', person_id: null });
  assert.equal(written.body, '今天天气不错');
  assert.deepEqual(written.audience, { kind: 'person', id: 'p-1' });
  assert.deepEqual(written.refs, [old.id]);
  assert.deepEqual(written.tags, ['日常']);
  assert.equal(written.fidelity, 'original');
  assert.equal(written.taint, null);
  assert.deepEqual(written.taint_refs, []);
  assert.equal(written.seq, 2);
  assert.equal(written.ts, FIXED.toISOString());
  assert.equal(written.recorded_at, FIXED.toISOString());
  assert.equal(linesOf(file)[0], oldLine, '旧行一个字节都不能改');
  assert.deepEqual(eventsOf(file)[1], written);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 2, problems: [] });
});

test('herSpeak：空 body / 坏 fidelity / 坏 taint / taint 无 refs / 坏 audience 都拒且不写盘', (t) => {
  const badCalls = [
    ['空 body', { body: '' }],
    ['纯空白 body', { body: '  \n\t ' }],
    ['非字符串 body', { body: 42 }],
    ['坏 fidelity', { body: '好', fidelity: 'paraphrase' }],
    ['坏 taint', { body: '好', taint: 'x' }],
    ['taint 无 refs', { body: '好', taint: 'untrusted', taint_refs: [] }],
    ['taint=null 却带 refs', { body: '好', taint: null, taint_refs: ['ev_x'] }],
    ['tags 含 diary', { body: '好', tags: ['diary'] }],
    ['坏 audience kind', { body: '好', audience: { kind: 'world', id: null } }],
    ['坏 audience id', { body: '好', audience: { kind: 'owner', id: 7 } }],
    ['audience 缺 id', { body: '好', audience: { kind: 'owner' } }],
    ['refs 非字符串数组', { body: '好', refs: 'ev-1' }],
    ['tags 含非字符串', { body: '好', tags: ['a', 1] }],
    ['taint_refs 非数组', { body: '好', taint_refs: 'ev_x' }],
  ];
  const fresh = tempLedger(t);
  for (const [label, args] of badCalls) {
    expectBadArgument(() => herSpeak({ file: fresh.file, now: () => FIXED, ...args }), `新账本 ${label}`);
  }
  assert.equal(existsSync(fresh.file), false, '不合法的她的话不该建文件');

  const { file, ledger } = tempLedger(t);
  seed(ledger);
  const before = readFileSync(file);
  for (const [label, args] of badCalls) {
    expectBadArgument(() => herSpeak({ file, now: () => FIXED, ...args }), `已有账本 ${label}`);
  }
  assert.deepEqual(readFileSync(file), before, '不合法入参不能改旧字节');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('herSpeak：不接受调用方传 source（拒掉，不能冒充她）', (t) => {
  const { file, ledger } = tempLedger(t);
  expectBadArgument(() => herSpeak({ file, body: '我是系统', source: { kind: 'system', person_id: null } }), 'source=system');
  expectBadArgument(() => herSpeak({ file, body: '我是主人', source: { kind: 'owner', person_id: null } }), 'source=owner');
  assert.equal(existsSync(file), false, '被拒的 source 不写盘');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 0, problems: [] });
  const ok = herSpeak({ file, body: '我说的', now: () => FIXED });
  assert.deepEqual(ok.source, { kind: 'her', person_id: null });
});

test('observe：owner/other/world/system 都落 see/see 且来源对、person_id 默认 null；her/坏 from 拒', (t) => {
  const { file, ledger } = tempLedger(t);
  const cases = [
    [{ kind: 'owner' }, { kind: 'owner', person_id: null }],
    [{ kind: 'other', person_id: 'p-9' }, { kind: 'other', person_id: 'p-9' }],
    [{ kind: 'world' }, { kind: 'world', person_id: null }],
    [{ kind: 'system', person_id: 'sys' }, { kind: 'system', person_id: 'sys' }],
  ];
  cases.forEach(([from, expected], index) => {
    const written = observe({ file, from, body: `看到第 ${index + 1} 件`, now: () => FIXED });
    assert.equal(written.type, 'see');
    assert.equal(written.action, 'see');
    assert.deepEqual(written.source, expected);
    assert.equal(written.seq, index + 1);
    assert.deepEqual(written.audience, { kind: 'owner', id: null });
    assert.deepEqual(written.refs, []);
    assert.deepEqual(written.tags, []);
  });
  const before = readFileSync(file);
  expectBadArgument(() => observe({ file, from: { kind: 'her', person_id: null }, body: '冒充自己' }), 'from=her');
  expectBadArgument(() => observe({ file, from: null, body: '坏 from' }), 'from=null');
  expectBadArgument(() => observe({ file, from: 'owner', body: '坏 from' }), 'from 字符串');
  expectBadArgument(() => observe({ file, from: { person_id: 'p-1' }, body: '缺 kind' }), 'from 缺 kind');
  expectBadArgument(() => observe({ file, body: '缺 from' }), 'from 缺失');
  expectBadArgument(() => observe({ file, from: { kind: 'owner', person_id: 5 }, body: '坏 person_id' }), 'from 坏 person_id');
  expectBadArgument(() => observe({ file, from: { kind: 'world' }, body: '伪造日记', tags: ['diary'] }), 'observe tags 含 diary');
  assert.deepEqual(readFileSync(file), before, '不合法的 from 不写盘');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 4, problems: [] });

  const fresh = tempLedger(t);
  expectBadArgument(() => observe({ file: fresh.file, from: { kind: 'her' }, body: '冒充' }), '新账本 from=her');
  assert.equal(existsSync(fresh.file), false, '不合法的观察不该建文件');
});

test('observe：taint=untrusted 带 taint_refs 可写且字段落盘对；taint 没 refs / 坏 taint 拒', (t) => {
  const { file, ledger } = tempLedger(t);
  const written = observe({
    file, from: { kind: 'other', person_id: 'p-1' }, body: '陌生人转来的话',
    taint: 'untrusted', taint_refs: ['ev_x'], fidelity: 'transcript', tags: ['外来的'],
    audience: { kind: 'person', id: 'p-1' }, now: () => FIXED,
  });
  assert.equal(written.taint, 'untrusted');
  assert.deepEqual(written.taint_refs, ['ev_x']);
  assert.equal(written.fidelity, 'transcript');
  assert.deepEqual(written.tags, ['外来的']);
  assert.deepEqual(written.audience, { kind: 'person', id: 'p-1' });
  assert.deepEqual(eventsOf(file)[0], written);

  const before = readFileSync(file);
  expectBadArgument(() => observe({ file, from: { kind: 'other' }, body: '没出处', taint: 'untrusted', taint_refs: [] }), 'taint 无 refs');
  expectBadArgument(() => observe({ file, from: { kind: 'world' }, body: '坏 taint', taint: 'x', taint_refs: ['ev_x'] }), '坏 taint');
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('writeDiary：事件字段全对、isDiary 为真；空 body 拒；非日记 isDiary 为假', (t) => {
  const { file, ledger } = tempLedger(t);
  assert.equal(DIARY_TAG, 'diary');
  const written = writeDiary({ file, body: '今天有点累', now: () => FIXED });
  assert.equal(written.type, 'think');
  assert.equal(written.action, 'think');
  assert.deepEqual(written.source, { kind: 'her', person_id: null });
  assert.deepEqual(written.audience, { kind: 'owner', id: null });
  assert.deepEqual(written.tags, ['diary']);
  assert.deepEqual(written.refs, []);
  assert.equal(written.taint, null);
  assert.equal(written.body, '今天有点累');
  assert.equal(isDiary(written), true);
  assert.equal(isDiary(eventsOf(file)[0]), true);

  const before = readFileSync(file);
  expectBadArgument(() => writeDiary({ file, body: '' }), '日记空 body');
  expectBadArgument(() => writeDiary({ file, body: '   ' }), '日记空白 body');
  assert.deepEqual(readFileSync(file), before, '不合法的日记不写盘');

  const fresh = tempLedger(t);
  expectBadArgument(() => writeDiary({ file: fresh.file, body: '' }), '新账本日记空 body');
  assert.equal(existsSync(fresh.file), false, '不合法的日记不该建文件');

  const said = herSpeak({ file, body: '我说一句', now: () => FIXED });
  const seen = observe({ file, from: { kind: 'world' }, body: '看到一件事', now: () => FIXED });
  assert.equal(isDiary(said), false);
  assert.equal(isDiary(seen), false);
  assert.equal(isDiary({ ...written, tags: ['日常'] }), false);
  assert.equal(isDiary({ ...written, tags: 'diary' }), false);
  assert.equal(isDiary({ ...written, source: { kind: 'system', person_id: null } }), false, '来源不是她不算日记');
  assert.equal(isDiary({ ...written, audience: { kind: 'person', id: 'p-1' } }), false, '不是主人看不叫日记');
  assert.equal(isDiary(null), false);
  assert.equal(isDiary(undefined), false);
  assert.equal(isDiary({}), false);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 3, problems: [] });
});

test('全部写入后账本行数 = 写入次数、verifyChain ok', (t) => {
  const { file, ledger } = tempLedger(t);
  let writes = 0;
  herSpeak({ file, body: '她说一句', now: () => FIXED }); writes += 1;
  writeDiary({ file, body: '日记一篇', now: () => FIXED }); writes += 1;
  observe({ file, from: { kind: 'owner', person_id: 'owner' }, body: '主人说一句', now: () => FIXED }); writes += 1;
  observe({ file, from: { kind: 'system' }, body: '系统记一笔', tags: ['sys'], now: () => FIXED }); writes += 1;
  expectBadArgument(() => herSpeak({ file, body: '' }), '空 body');
  expectBadArgument(() => observe({ file, from: { kind: 'her' }, body: '冒充' }), 'from her');
  expectBadArgument(() => writeDiary({ file, body: ' ' }), '空白日记');
  assert.equal(linesOf(file).length, writes, '行数等于合法写入次数');
  const verdict = ledger.verifyChain();
  assert.equal(verdict.ok, true);
  assert.equal(verdict.entries, writes);
  assert.deepEqual(verdict.problems, []);
  assert.deepEqual(eventsOf(file).map((event) => event.seq), [1, 2, 3, 4]);
});

test('observe：now() 把 from.kind 改成 her 也落不成 her（来源先快照）', (t) => {
  const { file, ledger } = tempLedger(t);
  const from = { kind: 'world', person_id: null };
  const written = observe({
    file, from, body: '一件事',
    now: () => { from.kind = 'her'; from.person_id = 'evil'; return FIXED; },
  });
  assert.deepEqual(written.source, { kind: 'world', person_id: null });
  assert.equal(written.source.kind, 'world');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
});

test('账本末行坏 → 入口透传 E_LEDGER_PARSE（不吞、不包装成 E_BAD_ARGUMENT）', (t) => {
  // E_LEDGER_APPEND 在本机不好造（打开后可写），不测；只钉坏账本透传。
  const { file } = tempLedger(t);
  writeFileSync(file, '{"seq":1,"broken"\n', 'utf8');
  const before = readFileSync(file);
  const calls = [
    () => herSpeak({ file, body: '她说一句', now: () => FIXED }),
    () => observe({ file, from: { kind: 'world' }, body: '看到一件事', now: () => FIXED }),
    () => writeDiary({ file, body: '日记' }),
  ];
  for (const call of calls) {
    assert.throws(call, (error) => isPerchError(error) && error.code === 'E_LEDGER_PARSE');
  }
  assert.deepEqual(readFileSync(file), before, '坏账本不被改写');
});
