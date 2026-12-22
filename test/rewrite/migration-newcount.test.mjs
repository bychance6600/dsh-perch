// M3 · newEventsCount 运行时回写者：verified 新账每次 append 成功 → 同目录 migration-state.json 的 newEventsCount 原子 +1，
// 新增后 canRollback 拒（new-events-exist，只能前滚）；无状态文件不写 state；写 state 失败 fail-closed（拒写、账本零字节）；
// 事件写入失败回退计数（回退失败/崩溃 → 计数只高估 = 保守禁回滚）；跨进程并发 append 计数不丢。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { isPerchError } from '../../src/errors.js';
import { writePhase, readPhase, canRollback, STATE_FILE, bumpNewEventsCount, revertNewEventsCount } from '../../src/migrationstate.js';

const sample = (id, over = {}) => ({ id, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-21T10:00:00.000Z', body: `正文-${id}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...over });

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3count-'));
  t.after(() => { try { for (const n of fs.readdirSync(dir)) fs.chmodSync(path.join(dir, n), 0o644); } catch { /* 忽略 */ } fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

/** 走真实状态机到 verified（selfCheckPassed:true、newEventsCount:0）。 */
function reachVerified(dir) {
  const sf = path.join(dir, STATE_FILE);
  for (const phase of ['preparing', 'committing', 'committed']) {
    const w = writePhase(sf, fs, phase, { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0 });
    assert.equal(w.ok, true, JSON.stringify(w));
  }
  const w = writePhase(sf, fs, 'verified', { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0, selfCheckPassed: true });
  assert.equal(w.ok, true, JSON.stringify(w));
  return sf;
}
const tmpLeftovers = (dir) => fs.readdirSync(dir).filter((n) => /\.newcount-|\.tmp-migrate-|\.lock$|\.reap/i.test(n));

test('无 migration-state.json：append 照旧、不创建/不写状态文件、事件不带计数', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.append(sample('ev-1'));
  ledger.append(sample('ev-2'));
  assert.deepEqual(fs.readdirSync(dir), ['events.jsonl'], '无状态文件时不得冒出 migration-state.json 或临时文件');
  assert.equal(fs.existsSync(path.join(dir, STATE_FILE)), false);
  const events = readEvents(file);
  assert.equal(events.length, 2);
  for (const e of events) assert.equal(Object.hasOwn(e, 'newEventsCount'), false, '事件账本不加计数/不改格式');
  assert.equal(ledger.verifyChain().ok, true);
});

test('verified：每次 append 成功 newEventsCount +1；canRollback 拒 new-events-exist；账本原样续链', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = reachVerified(dir);
  const before = readPhase(sf, fs).raw;
  assert.equal(before.newEventsCount, 0);
  const ledger = openLedger({ file });
  const e1 = ledger.append(sample('ev-1'));
  assert.equal(e1.seq, 1);
  let st = readPhase(sf, fs).raw;
  assert.equal(st.newEventsCount, 1);
  assert.equal(st.phase, 'verified');
  assert.equal(st.selfCheckPassed, true);
  assert.equal(st.converterVersion, before.converterVersion);
  assert.equal(st.at, before.at, '回写只动 newEventsCount，其余字段原样');
  ledger.append(sample('ev-2'));
  ledger.append(sample('ev-3'));
  st = readPhase(sf, fs).raw;
  assert.equal(st.newEventsCount, 3);
  assert.deepEqual(canRollback(st), { ok: false, why: 'new-events-exist', count: 3 });
  // 重新打开账本（模拟重启后）计数仍在 state 里，不依赖调用方传参
  openLedger({ file }).append(sample('ev-4'));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 4);
  assert.equal(canRollback(readPhase(sf, fs).raw).why, 'new-events-exist');
  // 事件账本本身没有被加字段、链完好
  const events = readEvents(file);
  assert.deepEqual(events.map((e) => e.seq), [1, 2, 3, 4]);
  for (const e of events) assert.equal(Object.hasOwn(e, 'newEventsCount'), false);
  const chain = openLedger({ file }).verifyChain();
  assert.equal(chain.ok, true, JSON.stringify(chain.problems));
  assert.equal(chain.entries, 4);
  assert.deepEqual(tmpLeftovers(dir), [], '不得留下 newcount/lock 临时文件');
});

test('旧账权威相位（idle/failed/rollback-done）与注入放行函数：append 不回写计数；committed/缺自检标志拒写且状态原样', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = path.join(dir, STATE_FILE);
  for (const phase of ['idle', 'failed', 'rollback-done']) {
    const text = JSON.stringify({ phase, at: '2026-12-21T00:00:00.000Z', newEventsCount: 0 });
    fs.writeFileSync(sf, text, 'utf8');
    openLedger({ file }).append(sample(`ev-${phase}`));
    assert.equal(fs.readFileSync(sf, 'utf8'), text, `${phase}：旧账权威相位不回写计数`);
  }
  for (const phase of ['preparing', 'committing', 'committed']) {
    const text = JSON.stringify({ phase, newEventsCount: 0 });
    fs.writeFileSync(sf, text, 'utf8');
    const before = fs.readFileSync(file);
    let err = null;
    try { openLedger({ file }).append(sample(`ev-${phase}`)); } catch (e) { err = e; }
    assert.equal(err?.code, 'E_LEDGER_APPEND', phase);
    assert.equal(err.context.why, 'migration-write-protected', phase);
    assert.deepEqual(fs.readFileSync(file), before, phase);
    assert.equal(fs.readFileSync(sf, 'utf8'), text, `${phase}：拒绝时状态原样`);
  }
  // verified 缺自检标志：拒写
  const badFlag = JSON.stringify({ phase: 'verified', newEventsCount: 0, selfCheckPassed: false });
  fs.writeFileSync(sf, badFlag, 'utf8');
  assert.throws(() => openLedger({ file }).append(sample('ev-noself')), (e) => e.code === 'E_LEDGER_APPEND' && e.context.why === 'migration-write-protected');
  assert.equal(fs.readFileSync(sf, 'utf8'), badFlag);
  // 注入函数放行：gate.enforced 不为 true → 不回写状态文件
  const injected = JSON.stringify({ phase: 'verified', newEventsCount: 0, selfCheckPassed: true });
  fs.writeFileSync(sf, injected, 'utf8');
  const ev = openLedger({ file, migrationGuard: () => ({ ok: true }) }).append(sample('ev-injected'));
  assert.equal(ev.seq, 4);
  assert.equal(fs.readFileSync(sf, 'utf8'), injected);
});

test('写 state 失败 → fail-closed：E_LEDGER_APPEND（migration-count-sync-failed），账本零字节变化、状态原样、无临时残留', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = reachVerified(dir);
  openLedger({ file }).append(sample('ev-1')); // 计数 1
  const ledgerBefore = fs.readFileSync(file);
  const stateBefore = fs.readFileSync(sf, 'utf8');
  const failingFs = { ...fs, renameSync: () => { const e = new Error('injected-rename'); e.code = 'EIO'; throw e; } };
  let err = null;
  try { openLedger({ file, migrationStateFs: failingFs }).append(sample('ev-2')); } catch (e) { err = e; }
  assert.equal(isPerchError(err), true);
  assert.equal(err.code, 'E_LEDGER_APPEND');
  assert.equal(err.context.why, 'migration-count-sync-failed');
  assert.equal(err.context.guard, 'state-write-failed');
  assert.equal(err.context.phase, 'verified');
  assert.deepEqual(fs.readFileSync(file), ledgerBefore, '计数写不进去时事件一个字节都不写');
  assert.equal(fs.readFileSync(sf, 'utf8'), stateBefore, '状态文件保持原样（仍是 1）');
  assert.equal(readEvents(file).length, 1);
  assert.deepEqual(tmpLeftovers(dir), []);
  // 后续正常仍可写：计数从 1 → 2
  openLedger({ file }).append(sample('ev-3'));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 2);
  assert.equal(openLedger({ file }).verifyChain().ok, true);
});

test('事件写入失败 → 回退计数；回退也失败 → 计数偏高（保守禁回滚）且不掩盖原错误', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = reachVerified(dir);
  openLedger({ file }).append(sample('ev-1')); // 1 条、计数 1
  const good = fs.readFileSync(file);
  // 账本只读：openSync(file,'a') 失败（Windows EPERM）→ writeLine 抛 E_LEDGER_APPEND
  fs.chmodSync(file, 0o444);
  let err = null;
  try { openLedger({ file }).append(sample('ev-fail')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  assert.deepEqual(fs.readFileSync(file), good, '事件没写成');
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 1, '事件写入失败 → 刚加的计数回退到 1');
  assert.deepEqual(canRollback(readPhase(sf, fs).raw), { ok: false, why: 'new-events-exist', count: 1 });
  // 回退也失败：bump 的 rename 成功（第 1 次），revert 的 rename 抛错（第 2 次）→ 计数停在 2（高估）
  let renames = 0;
  const revertFailsFs = { ...fs, renameSync(a, b) { renames += 1; if (renames === 2) { const e = new Error('injected-revert'); e.code = 'EIO'; throw e; } return fs.renameSync(a, b); } };
  err = null;
  try { openLedger({ file, migrationStateFs: revertFailsFs }).append(sample('ev-fail2')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  assert.equal(err.context.why, undefined, '暴露的是原写入错误（不是计数错误）');
  assert.equal(renames, 2);
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 2, '回退失败：计数偏高（2 > 实际 1）');
  assert.deepEqual(canRollback(readPhase(sf, fs).raw), { ok: false, why: 'new-events-exist', count: 2 });
  assert.deepEqual(tmpLeftovers(dir), [], '回退失败的临时文件也要清理');
  // 恢复可写后计数继续从高值递增（只增不减），事件数仍可对上
  fs.chmodSync(file, 0o644);
  openLedger({ file }).append(sample('ev-2'));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 3);
  assert.equal(readEvents(file).length, 2);
  assert.equal(openLedger({ file }).verifyChain().ok, true);
});

test('bumpNewEventsCount / revertNewEventsCount 单元：仅 verified+自检通过才动；坏文件/坏参数不抛', (t) => {
  const dir = tmp(t);
  const sf = path.join(dir, STATE_FILE);
  assert.equal(bumpNewEventsCount(sf).ok, false);
  fs.writeFileSync(sf, '{bad', 'utf8');
  assert.deepEqual(bumpNewEventsCount(sf), { ok: false, why: 'state-corrupt' });
  for (const state of [{ phase: 'committed', newEventsCount: 0 }, { phase: 'verified', newEventsCount: 0 }, { phase: 'verified', selfCheckPassed: false, newEventsCount: 2 }, { phase: 'rollback-done', newEventsCount: 0 }]) {
    fs.writeFileSync(sf, JSON.stringify(state), 'utf8');
    assert.equal(bumpNewEventsCount(sf).ok, false, JSON.stringify(state));
    assert.deepEqual(JSON.parse(fs.readFileSync(sf, 'utf8')), state);
  }
  // 缺 newEventsCount / 坏值：从 0 起算 +1
  fs.writeFileSync(sf, JSON.stringify({ phase: 'verified', selfCheckPassed: true }), 'utf8');
  assert.deepEqual(bumpNewEventsCount(sf), { ok: true, prev: 0, count: 1 });
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).newEventsCount, 1);
  // revert：仅当计数仍是本次写入值才回退
  assert.deepEqual(revertNewEventsCount(sf, { prev: 0, count: 2 }), { ok: false, why: 'state-changed' });
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).newEventsCount, 1);
  assert.deepEqual(revertNewEventsCount(sf, { prev: 0, count: 1 }), { ok: true, count: 0 });
  assert.equal(JSON.parse(fs.readFileSync(sf, 'utf8')).newEventsCount, 0);
  // 坏参数永不抛
  assert.equal(bumpNewEventsCount(null).ok, false);
  assert.equal(bumpNewEventsCount(sf, {}).ok, false);
  assert.equal(revertNewEventsCount(sf, null).ok, false);
  assert.deepEqual(tmpLeftovers(dir), []);
});

test('跨进程并发 append：4 进程 × 5 条 → newEventsCount = 20、seq 连续、链完好（无丢计数）', { timeout: 90000 }, async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = reachVerified(dir);
  const ledgerUrl = pathToFileURL(path.resolve('src/ledger.js')).href;
  const script = [
    `import { openLedger } from ${JSON.stringify(ledgerUrl)};`,
    'const [file, worker, n] = process.argv.slice(1);',
    'const l = openLedger({ file, lockOptions: { timeoutMs: 30000, pollMs: 5 } });',
    'for (let i = 0; i < Number(n); i += 1) {',
    "  l.append({ id: 'ev-w' + worker + '-' + i, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-21T10:00:00.000Z', body: '并发-' + worker + '-' + i, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });",
    '}',
  ].join('\n');
  const runWorker = (worker) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, file, String(worker), '5'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = '';
    child.stderr.on('data', (d) => { errText += d; });
    child.on('error', reject);
    child.on('exit', (code) => { if (code === 0) resolve(); else reject(new Error(`worker ${worker} exit ${code}: ${errText}`)); });
  });
  await Promise.all([0, 1, 2, 3].map(runWorker));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 20, '每个成功 append 都计到数，跨进程不丢');
  const chain = openLedger({ file }).verifyChain();
  assert.equal(chain.ok, true, JSON.stringify(chain.problems));
  assert.equal(chain.entries, 20);
  const events = readEvents(file);
  assert.deepEqual(events.map((e) => e.seq), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(new Set(events.map((e) => e.id)).size, 20);
  assert.deepEqual(canRollback(readPhase(sf, fs).raw), { ok: false, why: 'new-events-exist', count: 20 });
});
