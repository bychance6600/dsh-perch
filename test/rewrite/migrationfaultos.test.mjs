// M5 · OS 级故障注入套件（合成副本）：断电（提交前进程死亡）、fsync 失败、OOM、校验器崩溃、锁失效（活锁/过期租约/损坏锁）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { applyLegacyImport } from '../../src/ledgerimport.js';
import { acquireMigrationLock, releaseMigrationLock, lockInfo } from '../../src/migrationstate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const child = fileURLToPath(new URL('../../tools/fixtures/migrationfault-child.mjs', import.meta.url));
const verifier = fileURLToPath(new URL('../../tools/fixtures/migrationfault-verifier.mjs', import.meta.url));
const legacyCli = fileURLToPath(new URL('../../tools/migrate-legacy.mjs', import.meta.url));
const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const ev = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: '原文', refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m5-'));
  const root = path.join(base, 'copy'); fs.mkdirSync(root);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([ev({ id: 'a', text: '一' }), ev({ id: 'b', text: '二' })]));
  const target = path.join(root, 'events.jsonl'); const oldBytes = rawOf([ev({ id: 'old', text: '旧账' })]); fs.writeFileSync(target, oldBytes);
  const evalFile = path.join(root, 'eval.json'); fs.writeFileSync(evalFile, JSON.stringify(EVAL));
  const runChild = (scenario, extraNode = []) => spawnSync(process.execPath, [...extraNode, child, scenario, src, target, root, evalFile], { encoding: 'utf8' });
  const rerunOk = () => applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL });
  return { base, root, src, target, oldBytes, evalFile, runChild, rerunOk };
}

test('fsync 失败（子进程注入 EIO）：返回 io-error，目标旧内容不动，无 manifest/临时残留', () => {
  const s = setup();
  try {
    const r = s.runChild('fsync-fail');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, why: 'io-error' });
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(fs.existsSync(`${s.target}.migration.json`), false);
    assert.deepEqual(fs.readdirSync(s.root).filter((n) => n.includes('.tmp-migrate-')), []);
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});

test('断电（rename 提交前进程死亡）：目标旧内容/无 manifest；重跑 apply 成功前滚', () => {
  const s = setup();
  try {
    const r = s.runChild('power-loss');
    assert.equal(r.status, 137, r.stderr);
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(fs.existsSync(`${s.target}.migration.json`), false);
    // 断电留下的临时候选账不是正式账（半完成候选）
    assert.equal(fs.readdirSync(s.root).some((n) => n.startsWith('events.jsonl.tmp-migrate-')), true);
    const ok = s.rerunOk();
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.notEqual(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(fs.existsSync(`${s.target}.migration.json`), true);
    assert.equal(fs.readFileSync(ok.backup, 'utf8'), s.oldBytes);
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});

test('OOM（--max-old-space-size=32，堆耗尽时进程异常终止）：目标旧内容/无 manifest；重跑 apply 成功', () => {
  const s = setup();
  try {
    const r = s.runChild('oom', ['--max-old-space-size=32']);
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr), /heap out of memory|Allocation failed|Reached heap limit/i);
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(fs.existsSync(`${s.target}.migration.json`), false);
    const ok = s.rerunOk();
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.notEqual(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});

test('校验器崩溃：独立校验进程正常时 ok；模拟崩溃非 0 退出 → 状态机仍 committed 不误判 verified；随后真自检通过', () => {
  const s = setup();
  try {
    const stateDir = path.join(s.root, 'state');
    const run = (mode) => spawnSync(process.execPath, [legacyCli, '--mode', mode, '--source', s.src, '--target', s.target, '--copy-root', s.root, '--evaluations', s.evalFile, '--state-dir', stateDir], { encoding: 'utf8' });
    assert.equal(run('apply').status, 0);
    // 正常独立校验器
    const good = spawnSync(process.execPath, [verifier, s.target], { encoding: 'utf8' });
    assert.equal(good.status, 0, good.stderr);
    assert.deepEqual(JSON.parse(good.stdout), { ok: true });
    // 校验器崩溃（在给出结论前退出）
    const crash = spawnSync(process.execPath, [verifier, s.target, 'crash'], { encoding: 'utf8' });
    assert.equal(crash.status, 139);
    assert.equal(crash.stdout, '');
    const st = JSON.parse(fs.readFileSync(path.join(stateDir, 'migration-state.json'), 'utf8'));
    assert.equal(st.phase, 'committed'); // 崩溃没有产生「通过」结论，也不得推进到 verified
    // 之后运行真实自检仍可通过
    const sc = run('selfcheck');
    assert.equal(sc.status, 0, sc.stdout + sc.stderr);
    const st2 = JSON.parse(fs.readFileSync(path.join(stateDir, 'migration-state.json'), 'utf8'));
    assert.equal(st2.phase, 'verified');
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});

test('锁失效：活锁在租约内挡住并发 CLI；过期租约被接管；损坏锁被当失效清理；非持有者不能释放', () => {
  const s = setup();
  try {
    const stateDir = path.join(s.root, 'state'); fs.mkdirSync(stateDir, { recursive: true });
    const lockFile = path.join(stateDir, 'migration.lock');
    const cli = () => spawnSync(process.execPath, [legacyCli, '--mode', 'apply', '--source', s.src, '--target', s.target, '--copy-root', s.root, '--evaluations', s.evalFile, '--state-dir', stateDir], { encoding: 'utf8' });
    // 活锁（别的 pid、刚取的租约）→ lock-held
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 424242, token: 'other-live', at: new Date().toISOString() }));
    const blocked = cli();
    assert.equal(blocked.status, 1);
    assert.equal(JSON.parse(blocked.stdout).why, 'lock-held');
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(fs.existsSync(lockFile), true);
    // 过期租约 → 被接管，apply 成功且释放锁
    fs.writeFileSync(lockFile, JSON.stringify({ pid: 424242, token: 'dead', at: new Date(Date.now() - 3600000).toISOString() }));
    const taken = cli();
    assert.equal(taken.status, 0, taken.stdout + taken.stderr);
    assert.equal(JSON.parse(taken.stdout).ok, true);
    assert.equal(fs.existsSync(lockFile), false);
    // 损坏锁文件 → lockInfo 报 lock-corrupt，但取锁把它当失效清理后可拿到
    fs.writeFileSync(lockFile, '{bad lock');
    assert.equal(lockInfo(stateDir, fs).why, 'lock-corrupt');
    const got = acquireMigrationLock(stateDir, fs, { pid: 7, token: 't7', now: () => new Date(Date.now() + 10) });
    assert.equal(got.ok, true);
    assert.equal(releaseMigrationLock(stateDir, fs, 'wrong-token').why, 'not-owner');
    assert.equal(releaseMigrationLock(stateDir, fs, 't7').ok, true);
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});
