// M3 · 迁移状态机测试：终态、锁租约、幂等相位、回滚资格。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATION_PHASES, PHASE_RULES, readPhase, writePhase, lockInfo, acquireMigrationLock, releaseMigrationLock, canRollback, decideNext, isWritable, assertWritable } from '../../src/migrationstate.js';

function memFs(seed = {}) {
  const files = new Map(Object.entries(seed));
  return {
    files,
    existsSync: (p) => files.has(p),
    readFileSync: (p) => { if (!files.has(p)) throw new Error('ENOENT'); return files.get(p); },
    writeFileSync: (p, c, opts) => { if (opts && opts.flag === 'wx' && files.has(p)) throw new Error('EEXIST'); files.set(p, c); },
    unlinkSync: (p) => { files.delete(p); },
    mkdirSync: () => {},
  };
}

test('相位枚举与终态可写性冻结：committed 自检前不可写，verified 自检通过才可写', () => {
  assert.equal(MIGRATION_PHASES.includes('committed'), true);
  assert.equal(MIGRATION_PHASES.includes('verified'), true);
  assert.equal(PHASE_RULES.idle.writable, false);
  assert.equal(PHASE_RULES.committed.writable, false);
  assert.equal(PHASE_RULES.committed.next, 'verified');
  assert.match(PHASE_RULES.committed.desc, /自检通过前禁止写入/);
  assert.equal(PHASE_RULES.verified.writable, true);
  assert.equal(PHASE_RULES.failed.writable, false);
  assert.equal(PHASE_RULES['rollback-done'].writable, false);
  // 写保护闸：committed 即使带了 selfCheckPassed 标志也不可写；verified 无自检标志不可写
  for (const phase of ['idle', 'preparing', 'committing', 'committed', 'failed', 'rollback-done']) {
    assert.equal(isWritable({ phase }), false, phase);
    assert.equal(assertWritable({ phase }).ok, false, phase);
    assert.equal(isWritable({ phase, selfCheckPassed: true }), false, phase);
  }
  assert.equal(isWritable({ phase: 'verified' }), false);
  assert.equal(isWritable({ phase: 'verified', selfCheckPassed: false }), false);
  assert.equal(isWritable({ phase: 'verified', selfCheckPassed: true }), true);
  assert.deepEqual(assertWritable({ phase: 'verified', selfCheckPassed: true }), { ok: true, why: null, phase: 'verified' });
  assert.deepEqual(assertWritable({ phase: 'committed' }), { ok: false, why: 'not-writable', phase: 'committed' });
  assert.equal(assertWritable(null).ok, false);
});

test('writePhase：verified 必须带 selfCheckPassed:true；committed 永不记成可写', () => {
  const fs = memFs();
  assert.equal(writePhase('/root/s.json', fs, 'verified', { converterVersion: 'v1' }).why, 'illegal-transition');
  assert.equal(fs.files.has('/root/s.json'), false);
  assert.equal(writePhase('/root/s.json', fs, 'preparing', { converterVersion: 'v1' }).ok, true);
  assert.equal(writePhase('/root/s.json', fs, 'committing', { converterVersion: 'v1' }).ok, true);
  assert.equal(writePhase('/root/s.json', fs, 'committed', { converterVersion: 'v1' }).ok, true);
  const c = writePhase('/root/s.json', fs, 'committed', { selfCheckPassed: true, converterVersion: 'v1' });
  assert.equal(c.ok, true); assert.equal(c.state.selfCheckPassed, false);
  const bad = writePhase('/root/s.json', fs, 'verified', { converterVersion: 'v1' });
  assert.equal(bad.ok, false); assert.equal(bad.why, 'self-check-required');
  assert.equal(assertWritable(readPhase('/root/s.json', fs).raw).ok, false);
  const v = writePhase('/root/s.json', fs, 'verified', { selfCheckPassed: true, converterVersion: 'v1' });
  assert.equal(v.ok, true); assert.equal(v.state.selfCheckPassed, true);
  assert.equal(assertWritable(readPhase('/root/s.json', fs).raw).ok, true);
  // 手改 state 文件把 verified 的 selfCheckPassed 抹掉 → 仍拒写
  fs.files.set('/root/s.json', JSON.stringify({ phase: 'verified', selfCheckPassed: false }));
  assert.equal(assertWritable(readPhase('/root/s.json', fs).raw).ok, false);
  assert.equal(decideNext('/root/s.json', fs, false, true, true).action, 'human-repair');
});

test('writePhase/readPhase：往返一致；坏文件 → failed', () => {
  const fs = memFs();
  const w = writePhase('/root/migration-state.json', fs, 'preparing', { converterVersion: 'v1', now: new Date('2026-12-17T10:00:00Z') });
  assert.equal(w.ok, true);
  const r = readPhase('/root/migration-state.json', fs);
  assert.equal(r.ok, true);
  assert.equal(r.phase, 'preparing');
  fs.files.set('/root/migration-state.json', '{bad json');
  assert.equal(readPhase('/root/migration-state.json', fs).phase, 'failed');
});

test('迁移锁：取锁、重入、租约过期接管、非持有者不能释放', () => {
  const fs = memFs();
  const t0 = new Date('2026-12-17T10:00:00Z').getTime();
  const a = acquireMigrationLock('/root', fs, { pid: 1, token: 't1', now: () => new Date(t0) });
  assert.equal(a.ok, true);
  assert.equal(lockInfo('/root', fs).held, true);
  const re = acquireMigrationLock('/root', fs, { pid: 1, token: 'tX', now: () => new Date(t0) });
  assert.equal(re.ok, true);
  assert.equal(re.reentrant, true);
  // 租约内别 pid 拿不到
  const b = acquireMigrationLock('/root', fs, { pid: 2, token: 't2', now: () => new Date(t0 + 1000) });
  assert.equal(b.ok, false);
  assert.equal(b.why, 'lock-held');
  // 过期后接管
  const c = acquireMigrationLock('/root', fs, { pid: 2, token: 't2', now: () => new Date(t0 + 200000) });
  assert.equal(c.ok, true);
  // 非持有者释放被拒
  assert.equal(releaseMigrationLock('/root', fs, 't1').ok, false);
  assert.equal(releaseMigrationLock('/root', fs, 't2').ok, true);
});

test('回滚资格：committed 且 0 新增可回滚；有新事件 → 前滚（禁回滚）', () => {
  assert.equal(canRollback({ phase: 'committed', newEventsCount: 0 }).ok, true);
  assert.equal(canRollback({ phase: 'committed', newEventsCount: 3 }).why, 'new-events-exist');
  assert.equal(canRollback({ phase: 'preparing' }).why, 'not-committed');
});

test('decideNext：各相位可执行下一步；半完成候选账可恢复', () => {
  const fs = memFs();
  assert.deepEqual(decideNext('/root/s.json', fs, false, false, true).action, 'start');
  assert.deepEqual(decideNext('/root/s.json', fs, false, true, true).action, 'already-migrated');
  assert.deepEqual(decideNext('/root/s.json', fs, false, false, false).action, 'human-repair');
  writePhase('/root/s.json', fs, 'preparing');
  assert.deepEqual(decideNext('/root/s.json', fs, true, false, true).action, 'resume-verify');
  assert.deepEqual(decideNext('/root/s.json', fs, false, false, true).action, 'resume-prepare');
  writePhase('/root/s.json', fs, 'committing');
  assert.deepEqual(decideNext('/root/s.json', fs, false, true, true).action, 'resume-verify');
  writePhase('/root/s.json', fs, 'committed');
  assert.deepEqual(decideNext('/root/s.json', fs, false, true, true).action, 'resume-verify');
  writePhase('/root/s.json', fs, 'verified', { selfCheckPassed: true });
  assert.deepEqual(decideNext('/root/s.json', fs, false, true, true).action, 'ready');
  writePhase('/root/s.json', fs, 'failed');
  assert.deepEqual(decideNext('/root/s.json', fs, false, false, true).action, 'retry');
});
