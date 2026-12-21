// M3 · 运行时写闸接线：migration-state.json 存在时未 verified(+selfCheckPassed) 拒写；verified 放行；无状态文件旧行为不变。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { isPerchError } from '../../src/errors.js';
import { readEvents } from '../../src/snapshot.js';
import { herSpeak } from '../../src/capture.js';
import { writePhase, readPhase, migrationWriteGate, STATE_FILE } from '../../src/migrationstate.js';

const cli = fileURLToPath(new URL('../../tools/migrate-legacy.mjs', import.meta.url));
const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const sample = (id, over = {}) => ({ id, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-21T10:00:00.000Z', body: `正文-${id}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...over });
const legacyEvent = (id, over = {}) => ({ id, v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: `旧正文-${id}`, refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 把状态文件写到指定相位（走真实状态机，保证 file 形状与 writePhase 输出一致）。 */
function reach(dir, target) {
  const p = path.join(dir, STATE_FILE);
  for (const phase of ['preparing', 'committing', 'committed']) {
    const w = writePhase(p, fs, phase, { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0 });
    assert.equal(w.ok, true, JSON.stringify(w));
    if (phase === target) return p;
  }
  if (target === 'verified') {
    const w = writePhase(p, fs, 'verified', { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0, selfCheckPassed: true });
    assert.equal(w.ok, true, JSON.stringify(w));
  }
  return p;
}

test('migrationWriteGate：无状态文件 → 未启用（旧行为）；其余相位/坏文件 → 拒写；verified+自检通过 → 放行', (t) => {
  const dir = tmp(t);
  const ledger = path.join(dir, 'events.jsonl');
  const none = migrationWriteGate(ledger);
  assert.deepEqual(none, { ok: true, enforced: false, phase: null, why: null });
  assert.deepEqual(migrationWriteGate(ledger, { enabled: false }), { ok: true, enforced: false, phase: null, why: null });
  assert.deepEqual(migrationWriteGate(ledger, { stateFile: null }), { ok: true, enforced: false, phase: null, why: null });
  const stateFile = path.join(dir, STATE_FILE);
  for (const phase of ['preparing', 'committing', 'committed']) {
    writePhase(stateFile, fs, phase, { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0 });
    const g = migrationWriteGate(ledger);
    assert.equal(g.ok, false, phase);
    assert.equal(g.enforced, true, phase);
    assert.equal(g.phase, phase, phase);
    assert.equal(g.why, 'write-protected', phase);
  }
  // verified 但自检标志不是 true（手改/旧文件缺字段）→ 拒写
  fs.writeFileSync(stateFile, JSON.stringify({ phase: 'verified', selfCheckPassed: false }), 'utf8');
  assert.equal(migrationWriteGate(ledger).ok, false);
  fs.writeFileSync(stateFile, JSON.stringify({ phase: 'verified' }), 'utf8');
  assert.equal(migrationWriteGate(ledger).ok, false);
  // 正常走到 verified：writePhase 强制带 selfCheckPassed:true
  writePhase(stateFile, fs, 'committed', { converterVersion: 'v1', newEventsCount: 0 });
  assert.equal(writePhase(stateFile, fs, 'verified', { converterVersion: 'v1', newEventsCount: 0 }).ok, false);
  assert.equal(writePhase(stateFile, fs, 'verified', { converterVersion: 'v1', newEventsCount: 0, selfCheckPassed: true }).ok, true);
  const ok = migrationWriteGate(ledger);
  assert.equal(ok.ok, true); assert.equal(ok.enforced, true); assert.equal(ok.phase, 'verified');
  // 坏 JSON → fail-closed
  fs.writeFileSync(stateFile, '{bad json', 'utf8');
  const bad = migrationWriteGate(ledger);
  assert.equal(bad.ok, false); assert.equal(bad.enforced, true); assert.equal(bad.why, 'state-corrupt');
  // 显式指到别的 state 文件（不依赖同目录约定）
  const other = path.join(dir, 'other-state.json');
  fs.writeFileSync(other, JSON.stringify({ phase: 'committed' }), 'utf8');
  fs.unlinkSync(stateFile);
  assert.equal(migrationWriteGate(ledger).ok, true);
  assert.equal(migrationWriteGate(ledger, { stateFile: other }).ok, false);
});

test('openLedger.append：无状态文件照旧可写；未 verified 拒写且一个字节不落；verified+自检通过放行并续链', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  // 1) 无 migration-state.json：旧行为，首次 append 直接可用
  const e1 = openLedger({ file }).append(sample('ev-1'));
  assert.equal(e1.seq, 1);
  const afterFirst = fs.readFileSync(file);
  // 2) committed：拒写（不抛原始错误码丢失：E_LEDGER_APPEND + context 标明写保护）
  reach(dir, 'committed');
  let err = null;
  try { openLedger({ file }).append(sample('ev-2')); } catch (e) { err = e; }
  assert.equal(isPerchError(err), true);
  assert.equal(err.code, 'E_LEDGER_APPEND');
  assert.equal(err.context.why, 'migration-write-protected');
  assert.equal(err.context.guard, 'write-protected');
  assert.equal(err.context.phase, 'committed');
  assert.deepEqual(fs.readFileSync(file), afterFirst, '拒写时账本不得有任何字节变化');
  // 2b) 现役工具写入口（capture.herSpeak → openLedger.append）同样被闸拦下，零字节变化
  let toolErr = null;
  try { herSpeak({ file, body: '她要说的一句话' }); } catch (e) { toolErr = e; }
  assert.equal(toolErr?.code, 'E_LEDGER_APPEND');
  assert.equal(toolErr?.context?.why, 'migration-write-protected');
  assert.equal(toolErr?.context?.phase, 'committed');
  assert.deepEqual(fs.readFileSync(file), afterFirst, '工具写入口拒写时也不得改账本');
  // 3) verified 但 selfCheckPassed 缺失：仍拒写
  const sf = path.join(dir, STATE_FILE);
  fs.writeFileSync(sf, JSON.stringify({ phase: 'verified' }), 'utf8');
  err = null;
  try { openLedger({ file }).append(sample('ev-2')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  assert.equal(err.context.phase, 'verified');
  assert.deepEqual(fs.readFileSync(file), afterFirst);
  // 4) verified + selfCheckPassed:true：放行并正常续 seq/哈希链
  fs.writeFileSync(sf, JSON.stringify({ phase: 'verified', selfCheckPassed: true, newEventsCount: 0 }), 'utf8');
  const e2 = openLedger({ file }).append(sample('ev-2'));
  assert.equal(e2.seq, 2);
  const afterSecond = fs.readFileSync(file);
  assert.notDeepEqual(afterSecond, afterFirst);
  const chain = openLedger({ file }).verifyChain();
  assert.equal(chain.ok, true, JSON.stringify(chain.problems));
  assert.equal(readEvents(file).length, 2);
  // 5) 再退回 committed（如人工改回）→ 又拒写
  fs.writeFileSync(sf, JSON.stringify({ phase: 'committed' }), 'utf8');
  err = null;
  try { openLedger({ file }).append(sample('ev-3')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  assert.deepEqual(fs.readFileSync(file), afterSecond);
});

test('openLedger：migrationGuard 可注入（函数 / {stateFile} / false 关闭）', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  // 注入函数拒写 → 不写
  let seenFile = null;
  let err = null;
  try { openLedger({ file, migrationGuard: (f) => { seenFile = f; return { ok: false, why: 'injected-deny', phase: 'x' }; } }).append(sample('ev-1')); } catch (e) { err = e; }
  assert.equal(seenFile, file);
  assert.equal(err?.code, 'E_LEDGER_APPEND'); assert.equal(err.context.guard, 'injected-deny'); assert.equal(err.context.phase, 'x');
  assert.equal(fs.existsSync(file), false);
  // 注入函数抛错 → fail-closed
  err = null;
  try { openLedger({ file, migrationGuard: () => { throw new Error('boom'); } }).append(sample('ev-1')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND'); assert.equal(err.context.guard, 'gate-failed');
  assert.equal(fs.existsSync(file), false);
  // 显式 {stateFile} 指到别处的 committed 状态 → 拒写
  const other = path.join(dir, 'elsewhere-state.json');
  fs.writeFileSync(other, JSON.stringify({ phase: 'committed' }), 'utf8');
  err = null;
  try { openLedger({ file, migrationGuard: { stateFile: other } }).append(sample('ev-1')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  // migrationGuard:false（迁移器自己的候选写入）→ 无视同目录状态
  reach(dir, 'committed');
  const forced = openLedger({ file: path.join(dir, 'candidate.tmp-migrate-1'), migrationGuard: false }).append(sample('ev-1'));
  assert.equal(forced.seq, 1);
  // 注入函数放行 → 写入
  const okEv = openLedger({ file, migrationGuard: () => ({ ok: true }) }).append(sample('ev-1'));
  assert.equal(okEv.seq, 1);
});

test('CLI 整链（state-dir 与账本同目录）：apply 候选写入不受阻 → committed 拒写 → selfcheck→verified → 放行 → verifyChain 通过', (t) => {
  const dir = tmp(t);
  const root = path.join(dir, 'copy'); fs.mkdirSync(root);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([legacyEvent('ev_a', { text: '一' }), legacyEvent('ev_b', { text: '二' })]), 'utf8');
  const target = path.join(root, 'events.jsonl');
  const evalFile = path.join(root, 'eval.json'); fs.writeFileSync(evalFile, JSON.stringify(EVAL), 'utf8');
  // 注意：--state-dir 就是 root（和 target 同目录），状态文件就在账本旁边
  const run = (mode) => spawnSync(process.execPath, [cli, '--mode', mode, '--source', src, '--target', target, '--copy-root', root, '--evaluations', evalFile, '--state-dir', root], { encoding: 'utf8' });
  const applied = run('apply');
  assert.equal(applied.status, 0, applied.stdout + applied.stderr);
  assert.equal(JSON.parse(applied.stdout).ok, true);
  assert.equal(readPhase(path.join(root, STATE_FILE), fs).phase, 'committed');
  assert.equal(readEvents(target).length, 2);
  const before = fs.readFileSync(target);
  // committed：运行时写被拒（即使 state 与 target 同目录、迁移器自己的 apply 刚刚成功写入了候选）
  let err = null;
  try { openLedger({ file: target }).append(sample('ev_runtime_1')); } catch (e) { err = e; }
  assert.equal(err?.code, 'E_LEDGER_APPEND');
  assert.equal(err.context.guard, 'write-protected');
  assert.equal(err.context.phase, 'committed');
  assert.deepEqual(fs.readFileSync(target), before);
  // 自检 → verified → 放行
  const checked = run('selfcheck');
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.equal(JSON.parse(checked.stdout).phase, 'verified');
  const written = openLedger({ file: target }).append(sample('ev_runtime_1'));
  assert.equal(written.seq, 3);
  const chain = openLedger({ file: target }).verifyChain();
  assert.equal(chain.ok, true, JSON.stringify(chain.problems));
  assert.equal(chain.entries, 3);
  assert.equal(readEvents(target).at(-1).body, '正文-ev_runtime_1');
});
