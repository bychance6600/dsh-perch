import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { canonicalize } from '../../src/event.js';
import { openLedger } from '../../src/ledger.js';
import { checkAnchor, verifyLedger, writeAnchor } from '../../src/anchor.js';
import { correctEvent, tombstoneEvent } from '../../tools/offline/amend.js';

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const parsed = (file) => linesOf(file).map((line) => JSON.parse(line));

function env(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-amend-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const anchorFile = join(dir, 'anchor.json');
  return { dir, file, anchorFile, ledger: openLedger({ file }) };
}

let counter = 0;
const sample = (overrides = {}) => ({
  id: `ev-${(counter += 1)}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  body: '今天有一点累', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  ...overrides,
});

function expectCode(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, code);
    return true;
  });
}

/** 3 条正常事件：第 1 条是 source.kind:'her' 的 utterance，第 2 条 owner，第 3 条 her。 */
function fixture(t) {
  const e = env(t);
  const first = e.ledger.append(sample({ body: '她说的原话一' }));
  const second = e.ledger.append(sample({ body: '主人说的原话二', source: { kind: 'owner', person_id: null } }));
  const third = e.ledger.append(sample({ body: '她说的原话三' }));
  return { ...e, events: [first, second, third] };
}

const fixed = () => new Date('2026-12-14T08:00:00.000Z');
const owner = { by: 'owner', confirm: true, reason: '主人要求删掉' };
test('correctEvent：追加 correction（refs 指目标），原 3 条逐字节不变', (t) => {
  const { file, anchorFile, events } = fixture(t);
  const before = linesOf(file);
  const patch = { tags: ['更正'], fidelity: 'summary' };
  const correction = correctEvent({ file, targetSeq: 1, patch, reason: '标签补录', now: fixed });
  const lines = linesOf(file);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.slice(0, 3), before, '原事件一个字节都不许动');
  assert.equal(correction.type, 'correction');
  assert.deepEqual(correction.refs, [events[0].id]);
  assert.deepEqual(JSON.parse(correction.body), { seq: 1, patch });
  assert.deepEqual(correction.source, { kind: 'system', person_id: null });
  assert.deepEqual(correction.audience, events[0].audience);
  assert.equal(correction.seq, 4);
  assert.equal(correction.prev_hash, events[2].self_hash);
  assert.equal(correction.recorded_at, '2026-12-14T08:00:00.000Z');
  assert.deepEqual(JSON.parse(lines[3]), JSON.parse(JSON.stringify(correction)));
  assert.equal(verifyLedger({ ledgerFile: file, anchorFile }).ok, true);
});
test('correctEvent：patch 含 source / audience / 其他不可更正字段 → E_BAD_ARGUMENT，账本不变', (t) => {
  const { file, events } = fixture(t);
  const raw = readFileSync(file, 'utf8');
  const patches = [
    { source: { kind: 'owner', person_id: null } },
    { tags: ['x'], audience: { kind: 'public', id: null } },
    { seq: 9 }, { id: 'x' }, { type: 'utterance' }, { ts: '2026-12-14T00:00:00Z' },
    { recorded_at: '2026-12-14T00:00:00Z' }, { self_hash: 'x' }, { prev_hash: 'x' }, { body_hash: 'x' },
    { nope: 1 }, {}, null,
  ];
  for (const patch of patches) {
    expectCode(() => correctEvent({ file, targetSeq: 1, patch, reason: '试' }), 'E_BAD_ARGUMENT');
  }
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.equal(parsed(file).length, 3);
  assert.equal(events.length, 3);
});
test('correctEvent：by 只收 system | owner，reason 必须非空', (t) => {
  const { file, events } = fixture(t);
  const raw = readFileSync(file, 'utf8');
  for (const by of ['her', 'world', 'other', null]) {
    expectCode(() => correctEvent({ file, targetSeq: 1, patch: { tags: [] }, reason: '试', by }), 'E_BAD_ARGUMENT');
  }
  for (const reason of ['', '   ', null, 42]) {
    expectCode(() => correctEvent({ file, targetSeq: 1, patch: { tags: [] }, reason }), 'E_BAD_ARGUMENT');
  }
  assert.equal(readFileSync(file, 'utf8'), raw);
  const ok = correctEvent({ file, targetSeq: 1, patch: { tags: [] }, reason: '主人更正', by: 'owner', now: fixed });
  assert.deepEqual(ok.source, { kind: 'owner', person_id: null });
  assert.equal(parsed(file).length, 4);
  assert.deepEqual(events[0].refs, []);
});
test('correctEvent：目标不存在 / 目标已墓碑 → E_BAD_ARGUMENT', (t) => {
  const { file } = fixture(t);
  expectCode(() => correctEvent({ file, targetSeq: 99, patch: { tags: [] }, reason: '试' }), 'E_BAD_ARGUMENT');
  const absent = openLedger({ file: join(dirname(file), 'none.jsonl') });
  expectCode(() => correctEvent({ file: absent.file, targetSeq: 1, patch: { tags: [] }, reason: '试' }), 'E_BAD_ARGUMENT');
  tombstoneEvent({ file, targetSeq: 2, now: fixed, ...owner });
  const lines = linesOf(file).length;
  expectCode(() => correctEvent({ file, targetSeq: 2, patch: { body: '复活' }, reason: '试' }), 'E_BAD_ARGUMENT');
  assert.equal(linesOf(file).length, lines);
});
test('tombstoneEvent：非主人 / confirm 不为 true / reason 空 → E_BAD_ARGUMENT，账本不变', (t) => {
  const { file } = fixture(t);
  const raw = readFileSync(file, 'utf8');
  const bads = [
    { by: 'system', confirm: true, reason: 'x' },
    { by: 'her', confirm: true, reason: 'x' },
    { by: 'owner', confirm: false, reason: 'x' },
    { by: 'owner', confirm: 'true', reason: 'x' },
    { by: 'owner', reason: 'x' },
    { by: 'owner', confirm: true, reason: '' },
    { by: 'owner', confirm: true, reason: '  ' },
    { by: 'owner', confirm: true, reason: null },
    { by: 'owner', confirm: true, reason: 'x', targetSeq: 99 },
  ];
  for (const bad of bads) expectCode(() => tombstoneEvent({ file, targetSeq: 1, ...bad }), 'E_BAD_ARGUMENT');
  assert.equal(readFileSync(file, 'utf8'), raw);
});
test('tombstoneEvent：目标行只清 body、哈希留着，其它行逐字节不变，审计不含原正文', (t) => {
  const { file, anchorFile, events } = fixture(t);
  const beforeLines = linesOf(file);
  const beforeEvents = parsed(file);
  const original = beforeEvents.find((e) => e.seq === 2);
  const result = tombstoneEvent({ file, targetSeq: 2, now: fixed, ...owner });
  const afterLines = linesOf(file);
  const afterEvents = parsed(file);
  assert.equal(afterLines.length, 4, '3 条原事件（目标行原地改墓碑）+ deleted 审计');
  assert.equal(afterLines[0], beforeLines[0]);
  assert.equal(afterLines[2], beforeLines[2]);
  const tomb = afterEvents.find((e) => e.seq === 2);
  assert.equal(tomb.body, '');
  assert.equal(tomb.body_hash, original.body_hash);
  assert.equal(tomb.self_hash, original.self_hash);
  const { body: _o, ...restOriginal } = original;
  const { body: _t, ...restTomb } = tomb;
  assert.deepEqual(restTomb, restOriginal);
  assert.equal(result.targetSeq, 2);
  assert.equal(result.invalidated.length, 0);
  const audit = afterEvents.find((e) => e.type === 'deleted');
  assert.ok(audit, '应有 deleted 审计事件');
  assert.deepEqual(result.audit, audit);
  assert.deepEqual(audit.refs, [original.id]);
  assert.deepEqual(audit.source, { kind: 'system', person_id: null });
  assert.deepEqual(audit.audience, original.audience);
  assert.equal(audit.body, owner.reason);
  assert.equal(audit.body.includes('主人说的原话二'), false, '审计绝不能含原正文');
  assert.equal(readFileSync(file, 'utf8').includes('原话二'), false, '磁盘上不应再有原正文');
  assert.equal(verifyLedger({ ledgerFile: file, anchorFile }).ok, true);
  assert.equal(events.length, 3);
});
test('tombstoneEvent：已有 anchor，墓碑后 checkAnchor / verifyLedger 仍 ok', (t) => {
  const { file, anchorFile } = fixture(t);
  const written = writeAnchor({ file: anchorFile, ledgerFile: file, now: fixed });
  assert.equal(checkAnchor({ anchorFile, ledgerFile: file }).ok, true);
  tombstoneEvent({ file, targetSeq: 3, now: fixed, ...owner });
  const checked = checkAnchor({ anchorFile, ledgerFile: file });
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
  assert.deepEqual(checked.problems, []);
  assert.equal(checked.anchor.root_hash, written.root_hash);
  const tomb = parsed(file).find((e) => e.seq === 3);
  assert.equal(tomb.self_hash, written.root_hash, '墓碑不改 self_hash，锚点仍对得上');
  assert.equal(tomb.body, '');
  const report = verifyLedger({ ledgerFile: file, anchorFile });
  assert.equal(report.ok, true, JSON.stringify(report.problems));
});
test('tombstoneEvent：只失效 refs 含目标的 derived，逐条追加 derived-invalidated', (t) => {
  const { file, anchorFile, events } = fixture(t);
  const target = events[0];
  const ledger = openLedger({ file });
  const d1 = ledger.append(sample({ type: 'derived', refs: [target.id], body: '派生一' }));
  const d2 = ledger.append(sample({ type: 'derived', refs: ['ev-别的', target.id], body: '派生二' }));
  const d3 = ledger.append(sample({ type: 'derived', refs: ['ev-别的'], body: '派生三' }));
  const result = tombstoneEvent({ file, targetSeq: 1, now: fixed, ...owner });
  assert.equal(result.invalidated.length, 2);
  assert.deepEqual(result.invalidated.map((e) => e.refs), [[d1.id], [d2.id]]);
  for (const event of result.invalidated) {
    assert.equal(event.type, 'derived-invalidated');
    assert.equal(event.body, `deleted:${target.id}`);
    assert.deepEqual(event.source, { kind: 'system', person_id: null });
  }
  const all = parsed(file);
  const invalidated = all.filter((e) => e.type === 'derived-invalidated');
  assert.equal(invalidated.length, 2);
  assert.equal(invalidated.some((e) => e.refs.includes(d3.id)), false, '不引用目标的 derived 不被失效');
  assert.equal(all.filter((e) => e.type === 'deleted').length, 1);
  // 追加顺序：先 deleted 审计，再 derived-invalidated。
  assert.equal(all.at(-3).type, 'deleted');
  assert.equal(verifyLedger({ ledgerFile: file, anchorFile }).ok, true);
});
test('tombstoneEvent：重复墓碑同一目标幂等，不再写 deleted 审计', (t) => {
  const { file, events } = fixture(t);
  const target = events[0];
  openLedger({ file }).append(sample({ type: 'derived', refs: [target.id], body: '派生' }));
  const first = tombstoneEvent({ file, targetSeq: 1, now: fixed, ...owner });
  assert.notEqual(first.audit, null);
  assert.equal(first.invalidated.length, 1);
  const raw = readFileSync(file, 'utf8');
  const again = tombstoneEvent({ file, targetSeq: 1, now: fixed, ...owner });
  assert.deepEqual(again, { targetSeq: 1, audit: null, invalidated: [] });
  assert.equal(readFileSync(file, 'utf8'), raw);
  assert.equal(parsed(file).filter((e) => e.type === 'deleted').length, 1);
  assert.equal(parsed(file).filter((e) => e.type === 'derived-invalidated').length, 1);
});
test('tombstoneEvent：目标行非规范（行首多空格）→ 墓碑成功，除 body 外逐字节不变', (t) => {
  const { file } = fixture(t);
  const lines = linesOf(file);
  lines[1] = ` ${lines[1]}`;
  writeFileSync(file, `${lines.join('\n')}\n`);
  const before = linesOf(file)[1];
  tombstoneEvent({ file, targetSeq: 2, now: fixed, ...owner });
  const after = linesOf(file)[1];
  assert.equal(after[0], ' ', '行首空格还在');
  assert.equal(after, before.replace('"body":"主人说的原话二"', '"body":""'));
  assert.equal(JSON.parse(after).body, '');
  assert.equal(JSON.parse(after).body_hash, JSON.parse(before).body_hash);
  assert.equal(linesOf(file).length, 4);
});
test('tombstoneEvent：正文 / 嵌套对象里有 "body": 字样，只替换顶层 body 值', (t) => {
  const { file } = env(t);
  const weird = '她说 "body":"不是键" 还有 {"body":"嵌的"}';
  const written = openLedger({ file }).append(sample({ body: weird, source: { kind: 'her', person_id: null, body: '源里的' } }));
  const lines = linesOf(file);
  lines[0] = `  ${lines[0]}`;
  writeFileSync(file, `${lines.join('\n')}\n`);
  tombstoneEvent({ file, targetSeq: 1, now: fixed, ...owner });
  const after = linesOf(file)[0];
  assert.equal(after, `  ${canonicalize({ ...written, body: '' })}`);
  assert.equal(JSON.parse(after).body, '');
  assert.equal(JSON.parse(after).source.body, '源里的');
});
test('坏账本：correctEvent / tombstoneEvent 都抛 E_LEDGER_PARSE，文件不变', (t) => {
  const { file } = fixture(t);
  writeFileSync(file, `${linesOf(file)[0]}\n{oops\n`);
  const raw = readFileSync(file, 'utf8');
  expectCode(() => correctEvent({ file, targetSeq: 1, patch: { tags: [] }, reason: '试' }), 'E_LEDGER_PARSE');
  expectCode(() => tombstoneEvent({ file, targetSeq: 1, ...owner }), 'E_LEDGER_PARSE');
  assert.equal(readFileSync(file, 'utf8'), raw);
  expectCode(() => tombstoneEvent({ file: '', targetSeq: 1, ...owner }), 'E_BAD_ARGUMENT');
});
