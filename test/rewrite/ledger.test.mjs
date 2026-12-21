import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { canonicalize } from '../../src/event.js';
import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';

/** 测试自己的哈希实现：只借 canonicalize，不碰 src 里的私有函数。 */
const sha = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

function recompute(event) {
  const bodyHash = event.body === '' ? event.body_hash : sha(event.body);
  const { body, self_hash: selfHash, ...rest } = event;
  assert.equal(typeof body, 'string');
  assert.equal(typeof selfHash, 'string');
  return { bodyHash, selfHash: sha(canonicalize({ ...rest, body_hash: bodyHash })) };
}

function tempLedger(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { dir, file, ledger: openLedger({ file }) };
}

let counter = 0;
function sample(overrides = {}) {
  counter += 1;
  return {
    id: `ev-${counter}`,
    turn_id: 'turn-1',
    type: 'utterance',
    ts: '2026-12-14T16:00:00+08:00',
    body: '今天有一点累',
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    ...overrides,
  };
}

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');

test('空账本：tail 说没有、seq 0、self_hash null，且不建文件', (t) => {
  const { file, ledger } = tempLedger(t);
  assert.deepEqual(ledger.tail(), { exists: false, seq: 0, self_hash: null, bytes: 0, partial: false });
  assert.equal(existsSync(file), false);
  assert.throws(() => openLedger({}), (error) => error.code === 'E_BAD_ARGUMENT');
});

test('append 一条：文件恰好一行，两个哈希按公式独立重算对得上', (t) => {
  const { file, ledger } = tempLedger(t);
  const written = ledger.append(sample());
  const raw = readFileSync(file, 'utf8');
  assert.equal(raw.endsWith('\n'), true);
  assert.equal(linesOf(file).length, 1);
  const event = JSON.parse(linesOf(file)[0]);
  assert.equal(event.seq, 1);
  assert.equal(event.prev_hash, null);
  const { bodyHash, selfHash } = recompute(event);
  assert.equal(event.body_hash, bodyHash);
  assert.equal(event.self_hash, selfHash);
  // append 回的是「实际写进去的那条」：逐字段等于盘上那一行。
  assert.deepEqual(event, JSON.parse(canonicalize(written)));
  assert.deepEqual(ledger.tail(), { exists: true, seq: 1, self_hash: event.self_hash, bytes: statSync(file).size, partial: false });
});

test('再 append 一条：seq 2、prev_hash 指向上一条 self_hash', (t) => {
  const { file, ledger } = tempLedger(t);
  const first = ledger.append(sample());
  const second = ledger.append(sample());
  const [line1, line2] = linesOf(file).map((line) => JSON.parse(line));
  assert.equal(linesOf(file).length, 2);
  assert.equal(second.seq, 2);
  assert.equal(second.prev_hash, first.self_hash);
  assert.equal(line2.prev_hash, line1.self_hash);
  assert.equal(ledger.tail().self_hash, line2.self_hash);
});

test('非字符串 body（对象 / null / 数字）抛 E_BAD_ARGUMENT，不抛原生 TypeError', (t) => {
  const { file, ledger } = tempLedger(t);
  for (const body of [{}, null, 42]) {
    assert.throws(() => ledger.append(sample({ body })), (error) => {
      assert.ok(isPerchError(error), `body=${JSON.stringify(body)} 抛出来的不是 PerchError`);
      assert.equal(error.code, 'E_BAD_ARGUMENT');
      return true;
    });
  }
  assert.equal(existsSync(file), false);
});

test('不合法事件抛 E_BAD_ARGUMENT，一个字节都不写', (t) => {
  const { file, ledger } = tempLedger(t);
  assert.throws(() => ledger.append(sample({ type: 'nope' })), (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, 'E_BAD_ARGUMENT');
    return true;
  });
  assert.equal(existsSync(file), false, '不合法的第一条不该建文件');
  ledger.append(sample());
  const before = statSync(file).size;
  assert.throws(() => ledger.append(sample({ type: 'nope' })), (error) => error.code === 'E_BAD_ARGUMENT');
  assert.equal(statSync(file).size, before);
});

test('墓碑：body 为空时沿用调用方给的 body_hash，链照样能自证', (t) => {
  const { ledger } = tempLedger(t);
  const written = ledger.append(sample({ body: '', body_hash: 'sha256:abc' }));
  assert.equal(written.body_hash, 'sha256:abc');
  assert.equal(written.self_hash, recompute(written).selfHash);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 1, problems: [] });
  // 墓碑也必须给 body_hash（057 的校验在拒之前拦住），且没写进去。
  assert.throws(() => ledger.append(sample({ body: '' })), (error) => error.code === 'E_BAD_ARGUMENT');
  assert.equal(ledger.verifyChain().entries, 1);
});

test('verifyChain：正常 3 条 ok，改掉第 2 行正文就红', (t) => {
  const { file, ledger } = tempLedger(t);
  for (let i = 0; i < 3; i += 1) ledger.append(sample());
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 3, problems: [] });

  const lines = linesOf(file);
  const second = JSON.parse(lines[1]);
  second.body = '被改过的正文';
  lines[1] = JSON.stringify(second);
  writeFileSync(file, `${lines.join('\n')}\n`);
  const report = ledger.verifyChain();
  assert.equal(report.ok, false);
  assert.equal(report.entries, 3);
  assert.ok(report.problems.some((problem) => problem.seq === 2), JSON.stringify(report.problems));
});

test('末行写了一半：tail 报 partial、不改文件、append 拒写', (t) => {
  const { file, ledger } = tempLedger(t);
  const first = ledger.append(sample());
  appendFileSync(file, '{"seq":2');
  const raw = readFileSync(file, 'utf8');
  const bytes = statSync(file).size;
  const tail = ledger.tail();
  assert.equal(tail.partial, true);
  assert.equal(tail.seq, 1);
  assert.equal(tail.self_hash, first.self_hash);
  assert.equal(statSync(file).size, bytes, 'tail 不该改文件');
  assert.throws(() => ledger.append(sample()), (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, 'E_LEDGER_PARSE');
    assert.equal(error.retryable, false);
    return true;
  });
  assert.equal(readFileSync(file, 'utf8'), raw);
  // 链校验不抛，把半行记成一条 problem。
  const report = ledger.verifyChain();
  assert.equal(report.ok, false);
  assert.equal(report.entries, 1);
});

test('坏 JSON 行：verifyChain 不抛，problem 指到那条', (t) => {
  const { file, ledger } = tempLedger(t);
  for (let i = 0; i < 3; i += 1) ledger.append(sample());
  const lines = linesOf(file);
  lines[1] = '{oops';
  writeFileSync(file, `${lines.join('\n')}\n`);
  const report = ledger.verifyChain();
  assert.equal(report.ok, false);
  assert.ok(report.problems.some((problem) => problem.seq === 2), JSON.stringify(report.problems));
});

test('50KB 以上的账本 tail 也只看尾部', (t) => {
  const { file, ledger } = tempLedger(t);
  const big = '她记得那天风很大。'.repeat(80);
  let last = null;
  for (let i = 0; i < 40; i += 1) last = ledger.append(sample({ body: `${big}${i}` }));
  const size = statSync(file).size;
  assert.ok(size > 50 * 1024, `账本只有 ${size} 字节`);
  const tail = ledger.tail();
  assert.equal(tail.seq, 40);
  assert.equal(tail.self_hash, last.self_hash);
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 40, problems: [] });
});

test('末条 self_hash 不是字符串：tail 报 partial，append 不再接着写（不断链）', (t) => {
  const { file, ledger } = tempLedger(t);
  ledger.append(sample());
  ledger.append(sample());
  const lines = linesOf(file);
  const last = JSON.parse(lines[1]);
  last.self_hash = 123;
  lines[1] = JSON.stringify(last);
  writeFileSync(file, `${lines.join('\n')}\n`);
  const tail = ledger.tail();
  assert.equal(tail.partial, true);
  assert.equal(tail.seq, 2);
  assert.equal(tail.self_hash, null);
  assert.throws(() => ledger.append(sample()), (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, 'E_LEDGER_PARSE');
    return true;
  });
  assert.equal(linesOf(file).length, 2, '拒写不该往账本里留东西');
});

test('写不进去抛 E_LEDGER_APPEND，不建半行', (t) => {
  // 短写（writeSync 返回字节数不足）由 E_LEDGER_APPEND 兜住；真短写造不出来，只能测打不开的路径。
  const dir = mkdtempSync(join(tmpdir(), 'perch-ledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const missing = join(dir, 'no-such-dir', 'events.jsonl');
  const ledger = openLedger({ file: missing });
  assert.throws(() => ledger.append(sample()), (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, 'E_LEDGER_APPEND');
    assert.equal(error.retryable, true);
    return true;
  });
  assert.equal(existsSync(join(dir, 'no-such-dir')), false);
});
