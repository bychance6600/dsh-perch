import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { canonicalize } from '../../src/event.js';
import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { checkAnchor, readAnchor, verifyLedger, writeAnchor } from '../../src/anchor.js';

/** 测试自己的哈希实现：只借 canonicalize，不碰 src 里的私有函数。 */
const sha = (text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
const codesOf = (report) => report.problems.map((problem) => problem.code);

function env(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-anchor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'events.jsonl');
  const anchorFile = join(dir, 'anchor.json');
  return { dir, ledgerFile, anchorFile, ledger: openLedger({ file: ledgerFile }) };
}

let counter = 0;
const sample = () => ({
  id: `ev-${(counter += 1)}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  body: '今天有一点累', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
});

/** 断言抛 PerchError 且码对得上（给 retryable 就顺带查它）。 */
function expectCode(fn, code, retryable) {
  assert.throws(fn, (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, code);
    if (retryable !== undefined) assert.equal(error.retryable, retryable);
    return true;
  });
}

/** 追加 count 条，回末条（锚点要比对的 self_hash 来源）。 */
function fill(ledger, count) {
  let last = null;
  for (let i = 0; i < count; i += 1) last = ledger.append(sample());
  return last;
}

/** 把账本第 index 行（0 起）整行换掉；用来造「同长换内容」。 */
function rewriteLine(file, index, change) {
  const lines = linesOf(file);
  const event = JSON.parse(lines[index]);
  change(event);
  lines[index] = JSON.stringify(event);
  writeFileSync(file, `${lines.join('\n')}\n`);
}

test('空账本没有可锚的东西；写进去的锚点字段齐全，readAnchor 逐字段读回', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  expectCode(() => writeAnchor({ file: anchorFile, ledgerFile }), 'E_BAD_ARGUMENT');
  assert.equal(existsSync(anchorFile), false, '空账本不该留下锚点文件');

  const last = fill(ledger, 2);
  const fixed = new Date('2026-12-14T08:00:00.000Z');
  const written = writeAnchor({ file: anchorFile, ledgerFile, now: () => fixed });
  assert.deepEqual(written, { format: 1, seq: 2, root_hash: last.self_hash, created_at: '2026-12-14T08:00:00.000Z' });
  assert.deepEqual(readAnchor({ file: anchorFile }), { exists: true, ...written });
  assert.equal(JSON.parse(readFileSync(anchorFile, 'utf8')).root_hash, ledger.tail().self_hash);
});

test('锚点之后又追加一条：正常增长，不误报', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 2);
  writeAnchor({ file: anchorFile, ledgerFile });
  fill(ledger, 1);
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.deepEqual(report.problems, []);
  assert.equal(report.ok, true);
  assert.equal(report.tail.seq, 3);
  assert.equal(report.anchor.seq, 2);
  assert.equal(verifyLedger({ ledgerFile, anchorFile }).ok, true);
});

test('截尾：账本被截成前 2 行，checkAnchor 报 truncated', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 3);
  writeAnchor({ file: anchorFile, ledgerFile });
  const lines = linesOf(ledgerFile);
  writeFileSync(ledgerFile, `${lines.slice(0, 2).join('\n')}\n`);
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.equal(report.ok, false);
  assert.deepEqual(codesOf(report), ['truncated']);
  assert.equal(report.tail.seq, 2);
  assert.equal(verifyLedger({ ledgerFile, anchorFile }).ok, false);
});

test('回滚：整个账本文件被删掉，checkAnchor 报 rollback', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 2);
  writeAnchor({ file: anchorFile, ledgerFile });
  rmSync(ledgerFile);
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.equal(report.ok, false);
  assert.deepEqual(codesOf(report), ['rollback']);
  assert.equal(report.tail.exists, false);
  assert.equal(verifyLedger({ ledgerFile, anchorFile }).ok, false);
});

test('同长换内容：末条正文改一个字并重算两个哈希，链自己看着都对，锚点报 replaced', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 3);
  writeAnchor({ file: anchorFile, ledgerFile });
  rewriteLine(ledgerFile, 2, (event) => {
    event.body = '今天有一点困'; // 与「今天有一点累」同字节长
    event.body_hash = sha(event.body);
    const { body, self_hash: ignored, ...rest } = event;
    assert.equal(typeof body, 'string');
    event.self_hash = sha(canonicalize({ ...rest, body_hash: event.body_hash }));
  });
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.equal(report.ok, false);
  assert.deepEqual(codesOf(report), ['replaced']);
  assert.equal(report.tail.seq, 3);
  const merged = verifyLedger({ ledgerFile, anchorFile });
  assert.equal(merged.ok, false);
  assert.equal(merged.chain.ok, true, '重算过哈希的链自己不该红——这正是锚点存在的理由');
  assert.equal(merged.entries, 3);
  assert.ok(merged.problems.some((problem) => problem.code === 'replaced'), JSON.stringify(merged.problems));
});

test('没有锚点：ok 但 anchor.exists=false，不假装验过', (t) => {
  const { dir, ledgerFile, ledger } = env(t);
  fill(ledger, 2);
  const report = checkAnchor({ anchorFile: join(dir, 'no-such-anchor.json'), ledgerFile });
  assert.equal(report.ok, true);
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.anchor, { exists: false });
  assert.equal(report.tail.seq, 2);
  assert.equal(verifyLedger({ ledgerFile, anchorFile: join(dir, 'no-such-anchor.json') }).anchor.exists, false);
});

test('坏锚点：readAnchor 抛 E_LEDGER_PARSE，checkAnchor 不抛、记成问题', (t) => {
  const { anchorFile, ledgerFile, ledger } = env(t);
  fill(ledger, 2);
  writeFileSync(anchorFile, '{oops');
  expectCode(() => readAnchor({ file: anchorFile }), 'E_LEDGER_PARSE');
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.equal(report.ok, false);
  assert.ok(codesOf(report).includes('anchor-unreadable'), JSON.stringify(report.problems));
  assert.equal(verifyLedger({ ledgerFile, anchorFile }).ok, false);
});

test('原子写：不留 .tmp 残件；再写一次整份替换（旧 seq 被新 seq 覆盖）', (t) => {
  const { dir, anchorFile, ledgerFile, ledger } = env(t);
  fill(ledger, 2);
  writeAnchor({ file: anchorFile, ledgerFile });
  const leftovers = () => readdirSync(dir).filter((name) => name.includes('.tmp-'));
  assert.deepEqual(leftovers(), []);

  fill(ledger, 1);
  writeAnchor({ file: anchorFile, ledgerFile });
  assert.deepEqual(leftovers(), []);
  assert.equal(linesOf(anchorFile).length, 1, '锚点文件应该只有一份，不是叠着写');
  const anchor = readAnchor({ file: anchorFile });
  assert.equal(anchor.seq, 3);
  assert.equal(anchor.root_hash, ledger.tail().self_hash);
});

test('末行半截：checkAnchor 报 partial', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 3);
  writeAnchor({ file: anchorFile, ledgerFile });
  appendFileSync(ledgerFile, '{"seq":4');
  const report = checkAnchor({ anchorFile, ledgerFile });
  assert.equal(report.ok, false);
  assert.deepEqual(codesOf(report), ['partial']);
  assert.equal(report.tail.partial, true);
  assert.equal(report.tail.seq, 3);
});

test('锚点目录不存在：writeAnchor 抛 E_LEDGER_APPEND，不建目录', (t) => {
  const { dir, anchorFile, ledgerFile, ledger } = env(t);
  fill(ledger, 1);
  const missingDir = join(dir, 'no-such-dir', 'anchor.json');
  expectCode(() => writeAnchor({ file: missingDir, ledgerFile }), 'E_LEDGER_APPEND', true);
  assert.equal(existsSync(join(dir, 'no-such-dir')), false);
  assert.equal(existsSync(anchorFile), false);
});

test('改名这一步失败：抛 E_LEDGER_APPEND、临时文件清掉、目标原样不动', (t) => {
  const { dir, ledgerFile, ledger } = env(t);
  fill(ledger, 1);
  const occupied = join(dir, 'occupied'); // 目录占着锚点该在的位置：rename 换不过去
  mkdirSync(occupied);
  expectCode(() => writeAnchor({ file: occupied, ledgerFile }), 'E_LEDGER_APPEND');
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes('.tmp-')), []);
  assert.equal(statSync(occupied).isDirectory(), true, '失败不该动目标');
});

test('末行半截：writeAnchor 拒锚（E_LEDGER_PARSE），旧锚点不动、也不落新锚点', (t) => {
  const { dir, ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 2);
  writeAnchor({ file: anchorFile, ledgerFile });
  const before = readFileSync(anchorFile, 'utf8');
  const fresh = join(dir, 'fresh-anchor.json');
  appendFileSync(ledgerFile, '{"seq":3');
  expectCode(() => writeAnchor({ file: anchorFile, ledgerFile }), 'E_LEDGER_PARSE');
  expectCode(() => writeAnchor({ file: fresh, ledgerFile }), 'E_LEDGER_PARSE');
  assert.equal(readFileSync(anchorFile, 'utf8'), before, '失败的 writeAnchor 不该动旧锚点');
  assert.equal(existsSync(fresh), false, '失败的 writeAnchor 不该留下新锚点');
});

test('末条 self_hash 非字符串：writeAnchor 拒锚（E_LEDGER_PARSE），旧锚点不动', (t) => {
  const { ledgerFile, anchorFile, ledger } = env(t);
  fill(ledger, 2);
  writeAnchor({ file: anchorFile, ledgerFile });
  const before = readFileSync(anchorFile, 'utf8');
  rewriteLine(ledgerFile, 1, (event) => { event.self_hash = 123; });
  expectCode(() => writeAnchor({ file: anchorFile, ledgerFile }), 'E_LEDGER_PARSE');
  assert.equal(readFileSync(anchorFile, 'utf8'), before);
});

test('坏锚点的 created_at 不是合法时间：readAnchor 抛 E_LEDGER_PARSE', (t) => {
  const { anchorFile } = env(t);
  writeFileSync(anchorFile, JSON.stringify({ format: 1, seq: 1, root_hash: 'sha256:x', created_at: 'not-a-date' }));
  expectCode(() => readAnchor({ file: anchorFile }), 'E_LEDGER_PARSE');
});
