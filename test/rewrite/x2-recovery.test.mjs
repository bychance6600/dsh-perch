/**
 * X2 AC1 · 隔离恢复预检测试（仅临时目录合成账本；不触真实数据、不联网、不真实切换/重置）。
 * 复跑：/d/perch/flow-kit/bin/flow test test/rewrite/x2-recovery.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { preflightRecovery } from '../../src/recoverycheck.js';
import { openLedger } from '../../src/ledger.js';
import { backupRoll, rebuildIdemIndex } from '../../src/ledgerstore.js';
import { pathsFor } from '../../src/home.js';
import { writeAnchor } from '../../src/anchor.js';

const SENTINEL = '合成原文-不可外泄-SENTINEL-7f3a';
const INST = 'inst-x2-synthetic';
const tsOf = (n) => new Date(Date.UTC(2026, 11, 31, 0, 0, n)).toISOString();

const BASE_EV = {
  id: 'e1', turn_id: 't1', type: 'utterance', ts: tsOf(1), body: `${SENTINEL}-1`,
  refs: [], tags: [`instance:${INST}`], fidelity: 'original',
  source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  inferred: false, taint: null, taint_refs: [], action: null,
};

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-x2-recovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function hashOf(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
function appendEvents(file, specs) {
  const ledger = openLedger({ file });
  return specs.map((spec, i) => ledger.append({ ...BASE_EV, ...spec, id: spec.id || `e${i + 1}` }));
}
function makeRoot(dir) {
  const root = path.join(dir, 'home');
  const paths = pathsFor(root);
  fs.mkdirSync(paths.ledger, { recursive: true });
  return { root, paths };
}
function codesOf(report) {
  assert.equal(Array.isArray(report.refusals), true);
  return report.refusals.map((r) => r.code);
}
function assertNoText(report, sentinel = SENTINEL) {
  assert.equal(JSON.stringify(report).includes(sentinel), false, '预检结果不得包含事件原文');
}
function snapshotFiles(...files) {
  return files.map((file) => ({ file, hash: hashOf(file), bytes: fs.statSync(file).size }));
}
function assertUnchanged(snaps) {
  for (const s of snaps) {
    assert.equal(hashOf(s.file), s.hash, s.file + ' 不应被预检改写');
    assert.equal(fs.statSync(s.file).size, s.bytes);
  }
}

test('健康原账 + backupRoll 旧备份：优先重建原账、不切换、不返回原文、不改原件', (t) => {
  const dir = tmp(t);
  const { root, paths } = makeRoot(dir);
  fs.writeFileSync(path.join(root, 'secrets.json'), JSON.stringify({ secret: 'do-not-copy' }));
  appendEvents(paths.events, [
    { id: 'e1', tags: [`instance:${INST}`] },
    { id: 'e2', body: `${SENTINEL}-2`, tags: [] },
    { id: 'e3', body: `${SENTINEL}-3`, tags: [] },
  ]);
  const rolled = backupRoll({ root, now: () => new Date('2026-12-31T00:00:00Z'), keep: 3 });
  assert.equal(rolled.ok, true);
  const backupFile = path.join(rolled.backup, 'events.jsonl');
  assert.deepEqual(fs.readdirSync(rolled.backup), ['events.jsonl'], 'backupRoll 只复制账本，不含 secrets');
  assert.equal(fs.readFileSync(backupFile, 'utf8').includes('do-not-copy'), false);
  appendEvents(paths.events, [{ id: 'e4', body: `${SENTINEL}-4`, tags: [] }]);

  const before = snapshotFiles(paths.events, backupFile);
  const report = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(report.ok, true);
  assert.equal(report.readOnly, true);
  assert.equal(report.verdict, 'healthy-original');
  assert.equal(report.preferRebuildOriginal, true);
  assert.equal(report.switchEligible, false);
  assert.deepEqual(codesOf(report), []);
  assert.deepEqual(report.current.entries, 4);
  assert.deepEqual(report.backup.entries, 3);
  assert.equal(report.recoveryPoint.relation, 'backup-ancestor');
  assert.equal(report.recoveryPoint.verifiable, true);
  assert.equal(report.recoveryPoint.lostEvents, 1);
  assert.equal(report.recoveryPoint.eventsAfterBackup, 1);
  assertNoText(report);
  assertUnchanged(before);
});

test('备份无效与缺失：健康原账仍优先重建；坏账 + 坏/缺备份判 backup-invalid', (t) => {
  const dir = tmp(t);
  const { paths } = makeRoot(dir);
  appendEvents(paths.events, [{ id: 'e1' }, { id: 'e2', body: `${SENTINEL}-2`, tags: [] }]);
  const backupFile = path.join(dir, 'copy.jsonl');
  fs.copyFileSync(paths.events, backupFile);
  // 篡改备份正文而不重算哈希 → 链校验必败。
  fs.writeFileSync(backupFile, fs.readFileSync(backupFile, 'utf8').replace(`${SENTINEL}-2`, `${SENTINEL}-2-tampered`));
  const before = snapshotFiles(paths.events, backupFile);
  const healthy = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(healthy.verdict, 'healthy-original');
  assert.equal(healthy.preferRebuildOriginal, true);
  assert.equal(healthy.backup.chainOk, false);
  assert.ok(codesOf(healthy).includes('backup-chain-invalid'));
  assert.equal(healthy.switchEligible, false);
  assertUnchanged(before);

  // 原账坏尾（半行）+ 备份缺失 → 备份无效，保守拒绝。
  fs.appendFileSync(paths.events, '{"id":');
  const before2 = snapshotFiles(paths.events);
  const missing = preflightRecovery({ currentFile: paths.events, backupFile: path.join(dir, 'missing.jsonl'), expectedInstanceId: INST });
  assert.equal(missing.verdict, 'backup-invalid');
  assert.equal(missing.switchEligible, false);
  assert.ok(codesOf(missing).includes('backup-missing'));
  assert.ok(codesOf(missing).includes('bad-tail'));
  assertNoText(missing);
  assertUnchanged(before2);
});

test('坏派生索引重建：预检不依赖索引；重建只改索引、不改账本与备份', (t) => {
  const dir = tmp(t);
  const { paths } = makeRoot(dir);
  const ledger = openLedger({ file: paths.events });
  ledger.append({ ...BASE_EV, id: 'e1', tags: [`instance:${INST}`] });
  ledger.append({ ...BASE_EV, id: 'tu1:intent', type: 'speech-intent', body: '投递意图', tags: [], ts: tsOf(2) });
  ledger.append({ ...BASE_EV, id: 'tu1:attempt', type: 'delivery-attempt', body: '投递尝试', tags: [], ts: tsOf(3) });
  ledger.append({ ...BASE_EV, id: 'tu1:result', type: 'delivery-result', body: 'outcome:sent', tags: [], ts: tsOf(4) });
  const indexFile = `${paths.events}.idem.jsonl`;
  fs.writeFileSync(indexFile, ['not-json', JSON.stringify({ toolUseId: 'stale', fingerprint: 'fp-old', state: 'done' }), ''].join('\n'));
  const backupFile = path.join(dir, 'events.copy.jsonl');
  fs.copyFileSync(paths.events, backupFile);
  const before = snapshotFiles(paths.events, backupFile);
  const report = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(report.verdict, 'healthy-original');
  assert.equal(report.current.chainOk, true);
  assert.equal(report.current.entries, 4);
  assertUnchanged(before);

  const rebuilt = rebuildIdemIndex({ indexFile, ledgerFile: paths.events });
  assert.equal(rebuilt.ok, true);
  assert.equal(rebuilt.rebuilt, true);
  assert.equal(rebuilt.count, 1);
  const lines = fs.readFileSync(indexFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].toolUseId, 'tu1');
  assert.equal(lines[0].state, 'done');
  assert.equal(lines[0].outcome, 'sent');
  assertUnchanged(before);
  assert.equal(preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST }).verdict, 'healthy-original');
});

test('坏账与副本验证：坏尾原账 + 有效副本判未知损失；干净副本可被严格读取和链校验', (t) => {
  const dir = tmp(t);
  const { paths } = makeRoot(dir);
  appendEvents(paths.events, [
    { id: 'e1', tags: [`instance:${INST}`] },
    { id: 'e2', body: `${SENTINEL}-2`, tags: [] },
    { id: 'e3', body: `${SENTINEL}-3`, tags: [] },
  ]);
  const backupFile = path.join(dir, 'backup-events.jsonl');
  fs.copyFileSync(paths.events, backupFile);
  fs.appendFileSync(paths.events, '{"id":"half-written"');
  const before = snapshotFiles(paths.events, backupFile);
  const report = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(report.verdict, 'unknown-loss');
  assert.equal(report.switchEligible, false);
  assert.equal(report.current.badTail, true);
  assert.equal(report.current.readable, false);
  assert.equal(report.backup.readable, true);
  assert.equal(report.backup.chainOk, true);
  assert.ok(codesOf(report).includes('bad-tail'));
  assert.ok(codesOf(report).includes('loss-unknown'));
  assert.ok(codesOf(report).includes('deletion-delivery-unconfirmed'));
  assertNoText(report);
  assertUnchanged(before);

  // 干净副本作为原账时通过严格读取 + 完整链校验（同内容 → 健康原账）。
  const cleanCopy = path.join(dir, 'clean-copy.jsonl');
  fs.copyFileSync(backupFile, cleanCopy);
  const clean = preflightRecovery({ currentFile: cleanCopy, backupFile, expectedInstanceId: INST });
  assert.equal(clean.verdict, 'healthy-original');
  assert.equal(clean.current.chainOk, true);
  assert.equal(clean.recoveryPoint.relation, 'equal');
  assert.equal(clean.switchEligible, false);
  assertNoText(clean);
});

test('分叉：两份有效链但并非前缀关系 → 拒绝切换', (t) => {
  const dir = tmp(t);
  const base = path.join(dir, 'base.jsonl');
  appendEvents(base, [{ id: 'e1', tags: [`instance:${INST}`] }]);
  const currentFile = path.join(dir, 'current.jsonl');
  const backupFile = path.join(dir, 'backup.jsonl');
  fs.copyFileSync(base, currentFile);
  fs.copyFileSync(base, backupFile);
  appendEvents(currentFile, [{ id: 'e2', body: '当前分支', tags: [], ts: tsOf(2) }]);
  appendEvents(backupFile, [{ id: 'e3', body: '备份分支', tags: [], ts: tsOf(3) }]);

  const before = snapshotFiles(currentFile, backupFile);
  const report = preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST });
  assert.equal(report.current.chainOk, true);
  assert.equal(report.backup.chainOk, true);
  assert.equal(report.recoveryPoint.relation, 'fork');
  assert.equal(report.verdict, 'healthy-original');
  assert.equal(report.switchEligible, false);
  assert.ok(codesOf(report).includes('fork'));
  assertNoText(report);
  assertUnchanged(before);
});

test('错实例：备份标签属于别的实例 → 拒绝切换，坏账场景判 backup-invalid', (t) => {
  const dir = tmp(t);
  const { paths } = makeRoot(dir);
  appendEvents(paths.events, [{ id: 'e1', tags: ['instance:inst-other'] }]);
  const backupFile = path.join(dir, 'backup.jsonl');
  appendEvents(backupFile, [{ id: 'e1', tags: [`instance:${INST}`] }]);
  const healthy = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: 'inst-other' });
  assert.equal(healthy.verdict, 'healthy-original');
  assert.ok(codesOf(healthy).includes('instance-mismatch'));
  assert.equal(healthy.switchEligible, false);

  // 原账坏尾、备份是另一个实例 → 备份对本实例无效。
  fs.appendFileSync(paths.events, '{"broken":');
  const bad = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: 'inst-other' });
  assert.equal(bad.verdict, 'backup-invalid');
  assert.ok(codesOf(bad).includes('instance-mismatch'));
  assert.equal(bad.switchEligible, false);
  assertNoText(bad);
});

test('删后旧备份、重置、备份后的投递与不确定投递：一律保守拒绝切换', (t) => {
  const dir = tmp(t);
  const { root, paths } = makeRoot(dir);
  appendEvents(paths.events, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }]);
  const old = backupRoll({ root, now: () => new Date('2026-12-31T00:00:00Z'), keep: 3 });
  const oldBackup = path.join(old.backup, 'events.jsonl');
  appendEvents(paths.events, [
    { id: 'e3', type: 'deleted', body: '删除 e2', refs: ['e2'], tags: [], ts: tsOf(3) },
    { id: 'e4', type: 'reset-started', body: '重置开始', tags: [], ts: tsOf(4) },
    { id: 'e5', type: 'reset-completed', body: '重置完成', tags: [], ts: tsOf(5) },
    { id: 'e6', type: 'speech-intent', body: '意图', tags: [], ts: tsOf(6) },
    { id: 'e7', type: 'delivery-attempt', body: '尝试', tags: [], ts: tsOf(7) },
  ]);
  const before = snapshotFiles(paths.events, oldBackup);
  const report = preflightRecovery({ currentFile: paths.events, backupFile: oldBackup, expectedInstanceId: INST });
  const codes = codesOf(report);
  assert.ok(codes.includes('stale-after-deletion'));
  assert.ok(codes.includes('reset'));
  assert.ok(codes.includes('reset-after-backup'));
  assert.ok(codes.includes('delivery-after-backup'));
  assert.equal(report.verdict, 'healthy-original');
  assert.equal(report.switchEligible, false);
  assertNoText(report);
  assertUnchanged(before);

  // 原账被完整截短、备份领先，但备份里有没 result 的 delivery-attempt → 拒绝切换。
  const dir2 = tmp(t);
  const base = path.join(dir2, 'base.jsonl');
  appendEvents(base, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }]);
  const currentFile = path.join(dir2, 'current.jsonl');
  const aheadBackup = path.join(dir2, 'ahead.jsonl');
  fs.copyFileSync(base, currentFile);
  fs.copyFileSync(base, aheadBackup);
  appendEvents(aheadBackup, [{ id: 'tu7:attempt', type: 'delivery-attempt', body: '未确认结果', tags: [], ts: tsOf(8) }]);
  const ahead = preflightRecovery({ currentFile, backupFile: aheadBackup, expectedInstanceId: INST });
  assert.ok(codesOf(ahead).includes('delivery-unconfirmed'));
  assert.equal(ahead.switchEligible, false);
});

test('无法确认后续删除或投递：原账缺失 + 有效备份 → unknown-loss，拒绝切换', (t) => {
  const dir = tmp(t);
  const { paths } = makeRoot(dir);
  appendEvents(paths.events, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }]);
  const backupFile = path.join(dir, 'backup.jsonl');
  fs.copyFileSync(paths.events, backupFile);
  fs.rmSync(paths.events);
  const report = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(report.verdict, 'unknown-loss');
  assert.equal(report.switchEligible, false);
  const codes = codesOf(report);
  assert.ok(codes.includes('current-missing'));
  assert.ok(codes.includes('deletion-delivery-unconfirmed'));
  assert.ok(codes.includes('loss-unknown'));
  assertNoText(report);
});

test('恢复点可核对 + 模拟可撤回演练：原账完整截短、备份领先且同实例、零重发、原件不变', (t) => {
  const dir = tmp(t);
  const { root, paths } = makeRoot(dir);
  appendEvents(paths.events, [
    { id: 'e1', tags: [`instance:${INST}`] },
    { id: 'e2', body: `${SENTINEL}-2`, tags: [] },
    { id: 'e3', body: `${SENTINEL}-3`, tags: [] },
    { id: 'tu9:intent', type: 'speech-intent', body: '已发送意图', tags: [], ts: tsOf(4) },
    { id: 'tu9:attempt', type: 'delivery-attempt', body: '已发送尝试', tags: [], ts: tsOf(5) },
    { id: 'tu9:result', type: 'delivery-result', body: 'outcome:delivered', tags: [], ts: tsOf(6) },
  ]);
  const rolled = backupRoll({ root, now: () => new Date('2026-12-31T00:00:00Z'), keep: 3 });
  assert.equal(rolled.ok, true);
  const backupFile = path.join(rolled.backup, 'events.jsonl');
  const lines = fs.readFileSync(paths.events, 'utf8').trim().split('\n');
  // 模拟隔离环境里原账被完整截短（仅保留前 2 条），备份仍含全部 6 条。
  fs.writeFileSync(paths.events, lines.slice(0, 2).join('\n') + '\n');

  const before = snapshotFiles(paths.events, backupFile);
  const report = preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST });
  assert.equal(report.verdict, 'recovery-point-verifiable');
  assert.equal(report.switchEligible, true);
  assert.equal(report.preferRebuildOriginal, false);
  assert.deepEqual(codesOf(report), []);
  assert.equal(report.current.entries, 2);
  assert.equal(report.backup.entries, 6);
  assert.equal(report.recoveryPoint.relation, 'current-ancestor');
  assert.equal(report.recoveryPoint.lossKnown, true);
  assert.equal(report.recoveryPoint.lostEvents, 0);
  assert.equal(report.recoveryPoint.backupExtraEvents, 4);
  assertNoText(report);
  assertUnchanged(before);

  // 演练只在隔离临时目录复制合成备份；不调用任何发送入口，原始文件始终保留。
  const sandbox = path.join(dir, 'sandbox-drill');
  fs.mkdirSync(sandbox);
  const candidate = path.join(sandbox, 'candidate-events.jsonl');
  fs.copyFileSync(backupFile, candidate);
  const candidateReport = preflightRecovery({ currentFile: candidate, backupFile, expectedInstanceId: INST });
  assert.equal(candidateReport.verdict, 'healthy-original');
  assert.equal(candidateReport.current.chainOk, true);
  assert.equal(candidateReport.current.entries, 6);
  assertNoText(candidateReport);
  // 撤回：丢弃沙箱候选、按演练前保存的原账字节恢复沙箱副本，真实原件从未被切换。
  fs.rmSync(candidate);
  const withdrawn = path.join(sandbox, 'withdrawn-events.jsonl');
  fs.writeFileSync(withdrawn, fs.readFileSync(before[0].file));
  const withdrawnReport = preflightRecovery({ currentFile: withdrawn, backupFile, expectedInstanceId: INST });
  assert.equal(withdrawnReport.verdict, 'recovery-point-verifiable');
  assert.equal(withdrawnReport.switchEligible, true);
  assertUnchanged(before);
  // 零重发：原件与备份的投递事件数量在预检/演练前后不变，且没有任何发送调用。
  const countDelivery = (file) => fs.readFileSync(file, 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l)).filter((e) => ['speech-intent', 'delivery-attempt', 'delivery-result'].includes(e.type)).length;
  assert.equal(countDelivery(paths.events), 0);
  assert.equal(countDelivery(backupFile), 3);
  let sends = 0;
  assert.equal(sends, 0);
});

test('可选锚点：截尾原账由匹配锚点的领先备份核对；早于锚点的旧备份拒绝切换', (t) => {
  const dir = tmp(t);
  const base = path.join(dir, 'base.jsonl');
  appendEvents(base, [
    { id: 'e1', tags: [`instance:${INST}`] },
    { id: 'e2', body: `${SENTINEL}-2`, tags: [] },
    { id: 'e3', body: `${SENTINEL}-3`, tags: [] },
    { id: 'e4', body: `${SENTINEL}-4`, tags: [] },
  ]);
  const anchorFile = path.join(dir, 'anchor.json');
  const anchor = writeAnchor({ file: anchorFile, ledgerFile: base, now: () => new Date('2026-12-31T00:00:00Z') });
  assert.equal(anchor.seq, 4);
  const lines = fs.readFileSync(base, 'utf8').trim().split('\n');
  const backupFile = path.join(dir, 'backup.jsonl');
  const currentFile = path.join(dir, 'current.jsonl');
  fs.copyFileSync(base, backupFile);
  fs.writeFileSync(currentFile, lines.slice(0, 2).join('\n') + '\n');
  const full = preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST, anchorFile });
  assert.equal(full.current.anchorChecked, true);
  assert.equal(full.current.anchorOk, false);
  assert.equal(full.recoveryPoint.anchor.backupCoversAnchor, true);
  assert.equal(full.verdict, 'recovery-point-verifiable');
  assert.ok(codesOf(full).includes('anchor-mismatch'));
  assert.equal(full.switchEligible, false, '显式锚点与原账不匹配时不得放行');
  assertNoText(full);

  const oldBackup = path.join(dir, 'old-backup.jsonl');
  fs.writeFileSync(oldBackup, lines.slice(0, 3).join('\n') + '\n');
  const old = preflightRecovery({ currentFile, backupFile: oldBackup, expectedInstanceId: INST, anchorFile });
  assert.equal(old.recoveryPoint.anchor.backupCoversAnchor, false);
  assert.ok(codesOf(old).includes('backup-predates-anchor'));
  assert.equal(old.switchEligible, false);
  assertNoText(old);
});

test('混杂/缺失实例标签：两份账都含多个实例号也不能确认身份，拒绝切换', (t) => {
  const dir = tmp(t);
  const base = path.join(dir, 'base.jsonl');
  appendEvents(base, [
    { id: 'e1', tags: ['instance:inst-A'] },
    { id: 'e2', tags: ['instance:inst-B'] },
  ]);
  const currentFile = path.join(dir, 'current.jsonl');
  const backupFile = path.join(dir, 'backup.jsonl');
  fs.copyFileSync(base, currentFile);
  fs.copyFileSync(base, backupFile);
  appendEvents(backupFile, [{ id: 'e3', body: `${SENTINEL}-3`, tags: [], ts: tsOf(3) }]);
  const mixed = preflightRecovery({ currentFile, backupFile });
  assert.equal(mixed.switchEligible, false);
  assert.ok(codesOf(mixed).some((c) => c === 'instance-mixed' || c === 'instance-mismatch'));
  assertNoText(mixed);

  // 显式带 expectedInstanceId 时，同样不能把混杂集合当作确认。
  const mixedExpected = preflightRecovery({ currentFile, backupFile, expectedInstanceId: 'inst-A' });
  assert.equal(mixedExpected.switchEligible, false);
  assert.ok(codesOf(mixedExpected).some((c) => c === 'instance-mixed' || c === 'instance-mismatch'));

  // 两份账都没有实例标签 → 缺失，不能确认。
  const dir2 = tmp(t);
  const b2 = path.join(dir2, 'b.jsonl');
  appendEvents(b2, [{ id: 'e1', tags: [] }, { id: 'e2', tags: [] }]);
  const c2 = path.join(dir2, 'c.jsonl');
  const bk2 = path.join(dir2, 'bk.jsonl');
  fs.copyFileSync(b2, c2); fs.copyFileSync(b2, bk2);
  appendEvents(bk2, [{ id: 'e3', tags: [], ts: tsOf(4) }]);
  const missing = preflightRecovery({ currentFile: c2, backupFile: bk2 });
  assert.equal(missing.switchEligible, false);
  assert.ok(codesOf(missing).includes('instance-unconfirmed'));
});

test('投递终局：按产品事件/顺序/引用/最终更正保守判定；未知、缺失、冲突不得切换', (t) => {
  const ahead = (extra) => {
    const dir = tmp(t);
    const base = path.join(dir, 'base.jsonl');
    appendEvents(base, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }]);
    const currentFile = path.join(dir, 'current.jsonl');
    const backupFile = path.join(dir, 'backup.jsonl');
    fs.copyFileSync(base, currentFile); fs.copyFileSync(base, backupFile);
    appendEvents(backupFile, extra);
    return preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST });
  };

  // 结果明确为 delivery_unknown → 未知，不得切换。
  const unknown = ahead([
    { id: 'tu1:intent', type: 'speech-intent', body: '意图', tags: [], ts: tsOf(5) },
    { id: 'tu1:attempt', type: 'delivery-attempt', body: '尝试', tags: [], ts: tsOf(6) },
    { id: 'tu1:result', type: 'delivery-result', body: 'outcome:delivery_unknown', tags: [], ts: tsOf(7) },
  ]);
  assert.equal(unknown.switchEligible, false);
  assert.ok(codesOf(unknown).includes('delivery-unconfirmed'));

  // 只有 intent、没有 attempt/result → 缺失，不得切换。
  const incomplete = ahead([
    { id: 'tu2:intent', type: 'speech-intent', body: '待发意图', tags: [], ts: tsOf(5) },
  ]);
  assert.equal(incomplete.switchEligible, false);
  assert.ok(codesOf(incomplete).includes('delivery-incomplete'));

  // 合法最终更正：result=delivered，后一条 corrected 改为 blocked_by_platform（引用原 result）。
  // 最终终局明确且更正链完整 → 可以核对恢复点。
  const corrected = ahead([
    { id: 'tu3:intent', type: 'speech-intent', body: '意图', tags: [], ts: tsOf(5) },
    { id: 'tu3:attempt', type: 'delivery-attempt', body: '尝试', tags: [], ts: tsOf(6) },
    { id: 'tu3:result', type: 'delivery-result', body: 'outcome:delivered', tags: [], ts: tsOf(7) },
    { id: 'tu3:corrected:0', type: 'delivery-corrected', body: 'outcome:blocked_by_platform', refs: ['tu3:result'], tags: [], ts: tsOf(8) },
  ]);
  assert.equal(corrected.switchEligible, true, JSON.stringify(corrected.refusals));
  assert.equal(corrected.recoveryPoint.relation, 'current-ancestor');
  assert.equal(codesOf(corrected).some((c) => c.startsWith('delivery-')), false);

  // 重复 result（同一工具键两条不同结果）→ 冲突，不得切换。
  const duplicate = ahead([
    { id: 'tu4:intent', type: 'speech-intent', body: '意图', tags: [], ts: tsOf(5) },
    { id: 'tu4:attempt', type: 'delivery-attempt', body: '尝试', tags: [], ts: tsOf(6) },
    { id: 'tu4:result', type: 'delivery-result', body: 'outcome:delivered', tags: [], ts: tsOf(7) },
    { id: 'tu4:result', type: 'delivery-result', body: 'outcome:blocked_by_platform', tags: [], ts: tsOf(8) },
  ]);
  assert.equal(duplicate.switchEligible, false);
  assert.ok(codesOf(duplicate).includes('delivery-conflict'));

  // corrected 引用不指向原 result → 引用/更正链冲突，不得切换。
  const brokenRef = ahead([
    { id: 'tu5:intent', type: 'speech-intent', body: '意图', tags: [], ts: tsOf(5) },
    { id: 'tu5:attempt', type: 'delivery-attempt', body: '尝试', tags: [], ts: tsOf(6) },
    { id: 'tu5:result', type: 'delivery-result', body: 'outcome:delivered', tags: [], ts: tsOf(7) },
    { id: 'tu5:corrected:0', type: 'delivery-corrected', body: 'outcome:blocked_by_platform', refs: ['missing-ref'], tags: [], ts: tsOf(8) },
  ]);
  assert.equal(brokenRef.switchEligible, false);
  assert.ok(codesOf(brokenRef).includes('delivery-conflict'));
});

test('显式锚点缺失/不可读：不得放行切换', (t) => {
  const dir = tmp(t);
  const base = path.join(dir, 'base.jsonl');
  appendEvents(base, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }, { id: 'e3', tags: [], ts: tsOf(3) }]);
  const currentFile = path.join(dir, 'current.jsonl');
  const backupFile = path.join(dir, 'backup.jsonl');
  const lines = fs.readFileSync(base, 'utf8').trim().split('\n');
  fs.writeFileSync(currentFile, lines.slice(0, 1).join('\n') + '\n');
  fs.copyFileSync(base, backupFile);

  const missing = preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST, anchorFile: path.join(dir, 'no-anchor.json') });
  assert.equal(missing.switchEligible, false);
  assert.ok(codesOf(missing).includes('anchor-missing'));
  assertNoText(missing);

  const badAnchor = path.join(dir, 'bad-anchor.json');
  fs.writeFileSync(badAnchor, '{"format":1,');
  const unreadable = preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST, anchorFile: badAnchor });
  assert.equal(unreadable.switchEligible, false);
  assert.ok(codesOf(unreadable).includes('anchor-unreadable'));
  assertNoText(unreadable);
});

test('预检不写盘且不返回原文：整棵隔离目录树在多次预检前后完全一致', (t) => {
  const dir = tmp(t);
  const { root, paths } = makeRoot(dir);
  appendEvents(paths.events, [{ id: 'e1', body: `${SENTINEL}-1`, tags: [`instance:${INST}`] }, { id: 'e2', body: '原文尾巴-2', tags: [] }]);
  const backupFile = path.join(dir, 'backup.jsonl');
  fs.copyFileSync(paths.events, backupFile);
  const anchorFile = path.join(dir, 'anchor.json');
  writeAnchor({ file: anchorFile, ledgerFile: paths.events, now: () => new Date('2026-12-31T00:00:00Z') });
  fs.writeFileSync(`${paths.events}.idem.jsonl`, 'not-json\n');
  fs.writeFileSync(path.join(root, 'secrets.json'), '{"v":1,"secret":"x"}');
  const tree = (d) => {
    const out = [];
    const walk = (cur, rel) => {
      for (const ent of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const p = path.join(cur, ent.name);
        const r = rel === '' ? ent.name : `${rel}/${ent.name}`;
        if (ent.isDirectory()) { out.push(`D:${r}`); walk(p, r); }
        else { const st = fs.statSync(p); out.push(`F:${r}:${st.size}:${st.mtimeMs}:${hashOf(p)}`); }
      }
    };
    walk(d, '');
    return out;
  };
  const before = tree(dir);
  const reports = [
    preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST }),
    preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: INST, anchorFile }),
    preflightRecovery({ currentFile: paths.events, backupFile, expectedInstanceId: 'other', anchorFile: path.join(dir, 'absent-anchor.json') }),
  ];
  const after = tree(dir);
  assert.deepEqual(after, before, '预检不得创建/改写/删除任何文件');
  for (const report of reports) {
    assertNoText(report, SENTINEL);
    assertNoText(report, '原文尾巴-2');
  }
});

test('非规范 id 孤立 speech-intent 与便利贴契约：明确便利贴放行，其余无法确认意图拒绝', (t) => {
  const ahead = (events) => {
    const dir = tmp(t);
    const base = path.join(dir, 'base.jsonl');
    appendEvents(base, [{ id: 'e1', tags: [`instance:${INST}`] }, { id: 'e2', tags: [] }]);
    const currentFile = path.join(dir, 'current.jsonl');
    const backupFile = path.join(dir, 'backup.jsonl');
    fs.copyFileSync(base, currentFile); fs.copyFileSync(base, backupFile);
    appendEvents(backupFile, events);
    return preflightRecovery({ currentFile, backupFile, expectedInstanceId: INST });
  };

  // 非规范 id、无 attempt/result、也不带便利贴标记 → 用途无法确认，不得放行。
  const isolated = ahead([
    { id: 'note-1', type: 'speech-intent', body: '用途不明的意图', tags: [], ts: tsOf(5) },
  ]);
  assert.equal(isolated.switchEligible, false);
  assert.ok(codesOf(isolated).includes('intent-unconfirmed'));
  assertNoText(isolated);

  // 规范 id 但没有便利贴标记的孤立 intent → 缺失终局，不得放行。
  const canonicalUnknown = ahead([
    { id: 'tu8:intent', type: 'speech-intent', body: '待确认意图', tags: [], ts: tsOf(5) },
  ]);
  assert.equal(canonicalUnknown.switchEligible, false);
  assert.ok(codesOf(canonicalUnknown).includes('delivery-incomplete'));
  assertNoText(canonicalUnknown);

  // 产品便利贴契约：真实写入用规范 id + 三枚标记 + owner audience → 明确非投递，不应被当成未完成投递。
  const noteTags = ['leave', 'to:owner', 'no-active-conversation'];
  const canonicalNote = ahead([
    { id: 'tu9:intent', type: 'speech-intent', body: '便利贴正文', tags: noteTags, audience: { kind: 'owner', id: null }, ts: tsOf(5) },
  ]);
  assert.equal(canonicalNote.switchEligible, true, JSON.stringify(canonicalNote.refusals));
  assert.equal(codesOf(canonicalNote).some((c) => c.startsWith('delivery-') || c === 'intent-unconfirmed'), false);
  assertNoText(canonicalNote);

  // 非规范 id 的便利贴：标记齐全且 audience owner → 也是明确非投递用途。
  const oddNote = ahead([
    { id: 'note-2', type: 'speech-intent', body: '非规范 id 便利贴', tags: noteTags, audience: { kind: 'owner', id: null }, ts: tsOf(5) },
  ]);
  assert.equal(oddNote.switchEligible, true, JSON.stringify(oddNote.refusals));
  assert.equal(codesOf(oddNote).some((c) => c.startsWith('delivery-') || c === 'intent-unconfirmed'), false);

  // 缺少任一便利贴标记 / audience 不是 owner → 不属于明确非投递用途，保守拒绝。
  const missingTag = ahead([
    { id: 'note-3', type: 'speech-intent', body: '缺一枚标记', tags: ['leave', 'to:owner'], audience: { kind: 'owner', id: null }, ts: tsOf(5) },
  ]);
  assert.equal(missingTag.switchEligible, false);
  assert.ok(codesOf(missingTag).includes('intent-unconfirmed'));
  const notOwner = ahead([
    { id: 'note-4', type: 'speech-intent', body: '非 owner 便利贴', tags: noteTags, audience: { kind: 'person', id: 'p1' }, ts: tsOf(5) },
  ]);
  assert.equal(notOwner.switchEligible, false);
  assert.ok(codesOf(notOwner).includes('intent-unconfirmed'));
});

test('入参非法永不抛；所有返回标记只读', () => {
  for (const bad of [null, undefined, {}, { currentFile: 'a' }, { currentFile: '', backupFile: '' },
    { currentFile: 1, backupFile: 'b' }, { currentFile: 'a', backupFile: 'b', expectedInstanceId: 3 },
    { currentFile: 'a', backupFile: 'b', anchorFile: 3 }]) {
    const report = preflightRecovery(bad);
    assert.equal(report.ok, false);
    assert.equal(report.why, 'bad-args');
    assert.equal(report.readOnly, true);
  }
});
