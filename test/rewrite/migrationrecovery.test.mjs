// M3 · 状态机接线与恢复测试：写保护（committed→verified）、fsync 文件/目录、CLI 状态目录 + 锁、自检失败恢复旧账。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PHASE_RULES, isWritable, guardWrite, canRollback, decideNext, readPhase, writePhase } from '../../src/migrationstate.js';
import { applyLegacyImport } from '../../src/ledgerimport.js';

const cli = fileURLToPath(new URL('../../tools/migrate-legacy.mjs', import.meta.url));
const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const ev = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: '原文', refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

test('写保护：committed 禁止写入，自检通过 verified 才可写；回滚资格与 decideNext', () => {
  assert.equal(PHASE_RULES.committed.writable, false);
  assert.equal(PHASE_RULES.committed.next, 'verified');
  assert.equal(isWritable('committed'), false);
  assert.equal(isWritable({ phase: 'preparing' }), false);
  assert.equal(isWritable('verified'), false);
  assert.equal(isWritable({ phase: 'verified' }), false);
  assert.equal(isWritable({ phase: 'verified', selfCheckPassed: true }), true);
  assert.deepEqual(guardWrite('committed'), { ok: false, why: 'write-protected', phase: 'committed' });
  assert.deepEqual(guardWrite({ phase: 'verified' }), { ok: false, why: 'write-protected', phase: 'verified' });
  assert.deepEqual(guardWrite({ phase: 'verified', selfCheckPassed: true }), { ok: true });
  assert.deepEqual(guardWrite(null).ok, false);
  assert.equal(canRollback({ phase: 'verified', newEventsCount: 0 }).ok, true);
  assert.equal(canRollback({ phase: 'verified', newEventsCount: 1 }).why, 'new-events-exist');
  assert.equal(canRollback({ phase: 'committed', newEventsCount: 0 }).ok, true);
  const files = new Map();
  const mem = { existsSync: (p) => files.has(p), readFileSync: (p) => files.get(p), writeFileSync: (p, c) => files.set(p, c) };
  assert.equal(writePhase('/s.json', mem, 'verified').ok, false);
  assert.equal(writePhase('/s.json', mem, 'preparing').ok, true);
  assert.equal(writePhase('/s.json', mem, 'committed').ok, true);
  assert.equal(writePhase('/s.json', mem, 'verified').ok, false);
  assert.equal(writePhase('/s.json', mem, 'verified', { selfCheckPassed: true }).ok, true);
  assert.equal(writePhase('/s.json', mem, 'preparing').ok, false);
  assert.equal(decideNext('/s.json', mem, false, true, true).action, 'ready');
  assert.equal(readPhase('/s.json', mem).phase, 'verified');
});

test('fsync：apply 对临时账本与临时 manifest 各 fsync 一次后 rename', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3-fsync-'));
  try {
    const root = path.join(base, 'copy'); fs.mkdirSync(root);
    const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([ev({ id: 'a' }), ev({ id: 'b' })]));
    const target = path.join(root, 'events.jsonl'); fs.writeFileSync(target, rawOf([ev({ id: 'old' })]));
    const calls = [];
    const spy = { ...fs, openSync: (p, f) => { calls.push(`open:${path.basename(p)}`); return fs.openSync(p, f); }, fsyncSync: (fd) => { calls.push('fsync'); return fs.fsyncSync(fd); }, closeSync: (fd) => fs.closeSync(fd) };
    const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL, fsImpl: spy });
    assert.equal(res.ok, true, JSON.stringify(res));
    const fsyncCount = calls.filter((c) => c === 'fsync').length;
    assert.equal(fsyncCount >= 2, true, JSON.stringify(calls));
    assert.equal(calls.filter((c) => c.startsWith('open:events.jsonl.tmp-migrate-') || c.startsWith('open:events.jsonl.migration.json.tmp-migrate-')).length, 2);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('fsync 失败注入：提交前阻断，目标保持旧内容，无 manifest/临时残留', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3-fsfail-'));
  try {
    const root = path.join(base, 'copy'); fs.mkdirSync(root);
    const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([ev({ id: 'a' }), ev({ id: 'b' })]));
    const target = path.join(root, 'events.jsonl'); const oldBytes = rawOf([ev({ id: 'old' })]); fs.writeFileSync(target, oldBytes);
    const bad = { ...fs, fsyncSync: () => { const e = new Error('EIO'); e.code = 'EIO'; throw e; } };
    const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL, fsImpl: bad });
    assert.deepEqual(res, { ok: false, why: 'io-error' });
    assert.equal(fs.readFileSync(target, 'utf8'), oldBytes);
    assert.equal(fs.existsSync(`${target}.migration.json`), false);
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.includes('.tmp-migrate-')), []);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3-cli-'));
  const root = path.join(base, 'copy'); fs.mkdirSync(root);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([ev({ id: 'a', text: '一' }), ev({ id: 'b', text: '二' })]));
  const target = path.join(root, 'events.jsonl'); const oldBytes = rawOf([ev({ id: 'old', text: '旧账' })]); fs.writeFileSync(target, oldBytes);
  const evalFile = path.join(root, 'eval.json'); fs.writeFileSync(evalFile, JSON.stringify(EVAL));
  const stateDir = path.join(root, 'state');
  const run = (mode, extra = []) => spawnSync(process.execPath, [cli, '--mode', mode, '--source', src, '--target', target, '--copy-root', root, '--evaluations', evalFile, '--state-dir', stateDir, ...extra], { encoding: 'utf8' });
  return { base, root, src, target, oldBytes, stateDir, run };
}
const stateOf = (s) => JSON.parse(fs.readFileSync(path.join(s.stateDir, 'migration-state.json'), 'utf8'));

test('CLI 状态机：apply→committed（锁已释放）→selfcheck→verified→重复 apply 被拒且不破坏；rollback→rollback-done', () => {
  const s = setup();
  try {
    const a = s.run('apply');
    assert.equal(a.status, 0, a.stdout + a.stderr);
    assert.equal(JSON.parse(a.stdout).ok, true);
    assert.equal(stateOf(s).phase, 'committed');
    assert.equal(fs.existsSync(path.join(s.stateDir, 'migration.lock')), false);
    const v = s.run('selfcheck');
    assert.equal(v.status, 0, v.stdout + v.stderr);
    assert.equal(JSON.parse(v.stdout).phase, 'verified');
    assert.equal(stateOf(s).phase, 'verified');
    const migratedBytes = fs.readFileSync(s.target, 'utf8');
    const again = s.run('apply');
    assert.equal(again.status, 1);
    assert.equal(JSON.parse(again.stdout).why, 'bad-phase');
    assert.equal(fs.readFileSync(s.target, 'utf8'), migratedBytes);
    assert.equal(stateOf(s).phase, 'verified');
    const rb = s.run('rollback');
    assert.equal(rb.status, 0, rb.stdout + rb.stderr);
    assert.equal(JSON.parse(rb.stdout).ok, true);
    assert.equal(stateOf(s).phase, 'rollback-done');
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});

test('CLI 自检失败：恢复旧账并进 rollback-done；未切换状态回滚被状态机拒绝', () => {
  const s = setup();
  try {
    // idle 状态回滚 → 拒绝
    const early = s.run('rollback');
    assert.equal(early.status, 1);
    assert.equal(JSON.parse(early.stdout).why, 'rollback-forbidden');
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    assert.equal(s.run('apply').status, 0);
    // 篡改已切换的新账（改正文 → 链校验失败）
    const cur = fs.readFileSync(s.target, 'utf8');
    fs.writeFileSync(s.target, cur.replace('一', '改'));
    const v = s.run('selfcheck');
    assert.equal(v.status, 1);
    const out = JSON.parse(v.stdout);
    assert.equal(out.ok, false);
    assert.equal(out.recovered, true);
    assert.equal(out.phase, 'rollback-done');
    assert.equal(stateOf(s).phase, 'rollback-done');
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
    // 自检阶段不合法（rollback-done 不是 committed）→ 拒绝
    const v2 = s.run('selfcheck');
    assert.equal(v2.status, 1);
    assert.equal(JSON.parse(v2.stdout).why, 'not-committed-phase');
  } finally { fs.rmSync(s.base, { recursive: true, force: true }); }
});
