import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { withLedgerAppendLock } from '../../src/ledgerlock.js';
import { isFileLockHeld, withLedgerLock } from '../../src/storelock.js';

/** A6 跨进程锁：只用合成事件 + 临时目录，不联网、不碰真实账本。 */

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-a6-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, file: join(dir, 'events.jsonl') };
}

let counter = 0;
function sample(overrides = {}) {
  counter += 1;
  return {
    id: `a6-p-${counter}`,
    turn_id: 'turn-a6',
    type: 'utterance',
    ts: '2026-12-14T16:00:00+08:00',
    body: '合成事件',
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    ...overrides,
  };
}

const linesOf = (file) => readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');

const LEDGER_MODULE_URL = new URL('../../src/ledger.js', import.meta.url).href;

/** 真子进程：import 现役 ledger.js → 打印 ready → 往同一账本 append count 条 → 退出。 */
function spawnAppend(t, file, worker, count) {
  const code = [
    `import { openLedger } from ${JSON.stringify(LEDGER_MODULE_URL)};`,
    'const ledger = openLedger({ file: process.env.A6_FILE });',
    'process.stdout.write("ready\\n");',
    'const worker = Number(process.env.A6_WORKER);',
    'const count = Number(process.env.A6_COUNT);',
    'for (let i = 0; i < count; i += 1) {',
    '  ledger.append({ id: "a6-w" + worker + "-" + i, turn_id: "turn-a6", type: "utterance", ts: "2026-12-14T16:00:00+08:00", body: "合成 " + worker + "-" + i, source: { kind: "her", person_id: null }, audience: { kind: "owner", id: null } });',
    '}',
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, A6_FILE: file, A6_WORKER: String(worker), A6_COUNT: String(count) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let out = '';
  let err = '';
  let markReady;
  const ready = new Promise((resolve) => { markReady = resolve; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { out += chunk; if (out.includes('ready')) markReady(); });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { err += chunk; });
  const done = new Promise((resolve) => child.on('close', (code2, signal) => resolve({ code: code2, signal, out, err })));
  t.after(() => { if (child.exitCode === null) { try { child.kill(); } catch { /* 已退出 */ } } });
  return { child, done, ready };
}

test('append 自带跨进程锁：正常写完后锁文件不残留，链自证', (t) => {
  const { file } = tempFile(t);
  const ledger = openLedger({ file });
  const first = ledger.append(sample());
  const second = ledger.append(sample());
  assert.deepEqual([first.seq, second.seq], [1, 2]);
  assert.equal(second.prev_hash, first.self_hash);
  assert.equal(existsSync(`${file}.lock`), false, 'append 结束必须放锁');
  assert.deepEqual(ledger.verifyChain(), { ok: true, entries: 2, problems: [] });
});

test('同进程重入：嵌套不死锁、抛错放锁、storelock 持同一把锁时 append 直接进临界区', async (t) => {
  const { file } = tempFile(t);
  const lockFile = `${file}.lock`;
  const order = [];
  const value = withLedgerAppendLock(file, () => {
    order.push('outer-in');
    assert.equal(existsSync(lockFile), true);
    const inner = withLedgerAppendLock(file, () => { order.push('inner'); return 'deep'; });
    order.push('outer-out');
    return inner;
  });
  assert.equal(value, 'deep');
  assert.deepEqual(order, ['outer-in', 'inner', 'outer-out']);
  assert.equal(existsSync(lockFile), false);

  assert.throws(() => withLedgerAppendLock(file, () => { assert.equal(existsSync(lockFile), true); throw new Error('boom'); }), /boom/);
  assert.equal(existsSync(lockFile), false, 'fn 抛错也要放锁');

  // withLedgerLock（storelock）正持有同一把 `${file}.lock`：进程内 append 必须重入，不能同步自旋等自己。
  const ledger = openLedger({ file, lockOptions: { timeoutMs: 60, pollMs: 5 } });
  const r = await withLedgerLock(lockFile, async () => {
    assert.equal(isFileLockHeld(lockFile), true);
    const written = ledger.append(sample());
    assert.equal(isFileLockHeld(lockFile), true, '内层 append 不得放掉外层的锁');
    return written;
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.value.seq, 1);
  assert.equal(lockFile.endsWith('.lock'), true);
  assert.equal(existsSync(lockFile), false, '外层 storelock 释放后锁文件不残留');
  assert.equal(isFileLockHeld(lockFile), false);
  assert.equal(ledger.append(sample()).seq, 2, '释放后普通 append 照常');
});

test('锁原语：wx 建锁 {pid,ts,token}；活锁忙不改它；坏锁/超时旧锁/死 pid 锁回收；只删自己的 token', (t) => {
  const { file } = tempFile(t);
  const lockFile = `${file}.lock`;

  let seen = null;
  assert.equal(withLedgerAppendLock(file, () => { seen = JSON.parse(readFileSync(lockFile, 'utf8')); return 'ok'; }), 'ok');
  assert.equal(seen.pid, process.pid);
  assert.equal(typeof seen.ts, 'number');
  assert.equal(typeof seen.token, 'string');
  assert.ok(seen.token.length > 0);
  assert.equal(existsSync(lockFile), false);

  const live = JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'other' });
  writeFileSync(lockFile, live, 'utf8');
  assert.throws(() => withLedgerAppendLock(file, () => 'never', { timeoutMs: 30, pollMs: 5 }), (error) => error.code === 'ELOCKTIMEOUT');
  assert.equal(readFileSync(lockFile, 'utf8'), live, '活锁等超时后原样留着，不能删别人的锁');
  rmSync(lockFile);

  for (const stale of [
    '{broken',
    JSON.stringify({ pid: process.pid, ts: Date.now() - 10 * 60 * 1000, token: 'old' }),
  ]) {
    writeFileSync(lockFile, stale, 'utf8');
    // 坏内容可能只是别的进程刚建锁、内容还没写完：只有文件本身够老才当陈旧锁回收
    const old = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(lockFile, old, old);
    assert.equal(withLedgerAppendLock(file, () => 'reclaimed'), 'reclaimed');
    assert.equal(existsSync(lockFile), false);
  }
  // 刚写下、内容还没写完的锁不能被当坏锁删掉（否则两个进程同时进临界区）
  writeFileSync(lockFile, '{broken', 'utf8');
  assert.throws(() => withLedgerAppendLock(file, () => 'never', { timeoutMs: 30, pollMs: 5 }), (error) => error.code === 'ELOCKTIMEOUT');
  assert.equal(readFileSync(lockFile, 'utf8'), '{broken');
  rmSync(lockFile);
  // 读锁持续非 ENOENT 失败（权限 / IO）：按忙等待到期，不空转
  let clock = 1000, sleeps = 0;
  const angryFs = {
    openSync() { const e = new Error('busy'); e.code = 'EEXIST'; throw e; },
    readFileSync() { const e = new Error('denied'); e.code = 'EACCES'; throw e; },
    unlinkSync() { throw new Error('must not unlink'); },
  };
  assert.throws(() => withLedgerAppendLock(file, () => 'never', { timeoutMs: 50, pollMs: 10, now: () => { clock += 10; return clock; }, sleep: () => { sleeps += 1; }, fsImpl: angryFs }), (error) => error.code === 'ELOCKTIMEOUT');
  assert.ok(sleeps > 0, '读失败走等待，不空转');
  // tryCreate 写/fsync 抛错：自己刚建的空锁要清掉，不留给下一个竞争者回收
  let unlinked = false, closed = false;
  const badWriteFs = {
    openSync() { return 7; },
    writeSync() { throw new Error('ENOSPC'); },
    fsyncSync() {},
    closeSync() { closed = true; },
    unlinkSync() { unlinked = true; },
  };
  assert.throws(() => withLedgerAppendLock(file, () => 'never', { timeoutMs: 50, pollMs: 10, fsImpl: badWriteFs }), /ENOSPC/);
  assert.equal(closed, true, '先关 fd');
  assert.equal(unlinked, true, '再删自己刚建的锁');

  writeFileSync(lockFile, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'dead' }), 'utf8');
  assert.equal(withLedgerAppendLock(file, () => 'dead-ok', { isPidAlive: () => false }), 'dead-ok');
  assert.equal(existsSync(lockFile), false);

  // 只删自己的 token：fn 内锁被换成别人的 → 释放时不删。
  withLedgerAppendLock(file, () => {
    writeFileSync(lockFile, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'hijack' }), 'utf8');
  });
  assert.match(readFileSync(lockFile, 'utf8'), /hijack/);
  rmSync(lockFile);

  assert.throws(() => withLedgerAppendLock('', () => 1), TypeError);
  assert.throws(() => withLedgerAppendLock(file, 'not-fn'), TypeError);
});

test('失败路径：锁忙抛 E_LEDGER_APPEND（可重试、别人的锁原样、账本字节不变）；非法事件/半行不残留锁', (t) => {
  const { file } = tempFile(t);
  const lockFile = `${file}.lock`;
  const ledger = openLedger({ file, lockOptions: { timeoutMs: 40, pollMs: 5 } });
  ledger.append(sample());
  const before = readFileSync(file);

  const live = JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'other-holder' });
  writeFileSync(lockFile, live, 'utf8');
  assert.throws(() => ledger.append(sample()), (error) => {
    assert.ok(isPerchError(error));
    assert.equal(error.code, 'E_LEDGER_APPEND');
    assert.equal(error.retryable, true);
    return true;
  });
  assert.equal(readFileSync(lockFile, 'utf8'), live, '不能删 / 改别人的活锁');
  assert.deepEqual(readFileSync(file), before, '锁忙时账本一个字节都不动');
  rmSync(lockFile);

  assert.equal(ledger.append(sample()).seq, 2, '别人的锁清掉后能续写');
  assert.throws(() => ledger.append(sample({ type: 'nope' })), (error) => isPerchError(error) && error.code === 'E_BAD_ARGUMENT');
  assert.equal(existsSync(lockFile), false, '非法事件后锁不残留');

  appendFileSync(file, '{"seq":3');
  const torn = readFileSync(file);
  assert.throws(() => ledger.append(sample()), (error) => isPerchError(error) && error.code === 'E_LEDGER_PARSE');
  assert.deepEqual(readFileSync(file), torn);
  assert.equal(existsSync(lockFile), false, '半行拒写后锁不残留');
});

test('真实跨进程并发：4 个子进程各 20 条同写一个账本，seq 连续、链自证、锁不残留', async (t) => {
  const { file } = tempFile(t);
  const workers = 4;
  const each = 20;
  const jobs = Array.from({ length: workers }, (_, i) => spawnAppend(t, file, i, each));
  const results = await Promise.all(jobs.map((job) => job.done));
  for (let i = 0; i < results.length; i += 1) assert.equal(results[i].code, 0, `子进程 ${i} 失败：${results[i].err}`);

  const lines = linesOf(file);
  assert.equal(lines.length, workers * each);
  const events = lines.map((line) => JSON.parse(line));
  assert.deepEqual(events.map((e) => e.seq), Array.from({ length: workers * each }, (_, i) => i + 1));
  assert.equal(new Set(events.map((e) => e.id)).size, workers * each);
  assert.deepEqual(openLedger({ file }).verifyChain(), { ok: true, entries: workers * each, problems: [] });
  assert.equal(existsSync(`${file}.lock`), false);
});

test('与 storelock.withLedgerLock 共用 `${file}.lock`：持锁期间子进程 append 等待，同进程重入可写，释放后子进程补上', async (t) => {
  const { file } = tempFile(t);
  const lockFile = `${file}.lock`;
  let openGate;
  const gate = new Promise((resolve) => { openGate = resolve; });
  let markHeld;
  const entered = new Promise((resolve) => { markHeld = resolve; });
  const holder = withLedgerLock(lockFile, async () => { markHeld(); await gate; return 'released'; });
  await entered;
  assert.equal(existsSync(lockFile), true);
  assert.equal(isFileLockHeld(lockFile), true);

  const child = spawnAppend(t, file, 7, 1);
  await Promise.race([child.ready, child.done.then(() => {})]);
  await wait(200);
  assert.equal(existsSync(file), false, '另一进程持有锁时子进程 append 必须等待，不得写入');

  // 持锁进程内重入：不能自己等自己（若走文件锁会同步自旋到超时，这条会红）。
  const ledger = openLedger({ file, lockOptions: { timeoutMs: 60, pollMs: 5 } });
  assert.equal(ledger.append(sample()).seq, 1);
  await wait(120);
  assert.equal(linesOf(file).length, 1, '同进程重入写入后，子进程仍被外层锁挡着');

  openGate();
  const held = await holder;
  assert.equal(held.ok, true);
  const result = await child.done;
  assert.equal(result.code, 0, result.err);
  const lines = linesOf(file);
  assert.deepEqual(lines.map((line) => JSON.parse(line).seq), [1, 2]);
  assert.deepEqual(openLedger({ file }).verifyChain(), { ok: true, entries: 2, problems: [] });
  assert.equal(existsSync(lockFile), false);
});
