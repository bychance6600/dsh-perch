import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withLedgerLock } from '../../src/storelock.js';

/** core-278 补审：storelock 的回收/等待路径必须按 deadline 返回 {ok:false,why:'busy'}，不能同步死循环。 */

function tempLock(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-storelock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, lockFile: join(dir, 'events.jsonl.lock') };
}

test('storelock 超时：活守卫被占 → 期限内返回 busy，不删旧锁、不执行 fn、不卡死', async (t) => {
  const { lockFile } = tempLock(t);
  const reapDir = `${lockFile}.reap`;
  const ownerOf = join(reapDir, 'owner');
  const staleRaw = JSON.stringify({ pid: 999999, ts: Date.now() - 10 * 60 * 1000, token: 'stale-old' });
  writeFileSync(lockFile, staleRaw, 'utf8');
  mkdirSync(reapDir);
  const liveOwnerRaw = JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'live-guard' });
  writeFileSync(ownerOf, liveOwnerRaw, 'utf8');
  let ran = 0;
  const t0 = Date.now();
  const result = await withLedgerLock(lockFile, () => { ran += 1; return 'never'; }, {
    timeoutMs: 80, pollMs: 5, isPidAlive: () => true,
  });
  const elapsed = Date.now() - t0;
  assert.deepEqual(result, { ok: false, why: 'busy' }, '拿不到活守卫占着的回收权，必须按期限返回 busy');
  assert.equal(ran, 0, '不得进入临界区');
  assert.ok(elapsed >= 40 && elapsed < 2000, `应在期限附近返回而非卡死，实际 ${elapsed}ms`);
  assert.equal(readFileSync(lockFile, 'utf8'), staleRaw, '旧主锁在守卫外不得删除');
  assert.equal(readFileSync(ownerOf, 'utf8'), liveOwnerRaw, '活守卫原样留着，不得误删/接管新守卫');
});

test('storelock 回归：陈旧锁 unlink 持续 EPERM → 期限内返回 busy，不忙等卡死、旧锁原样、守卫不残留', async (t) => {
  const { lockFile } = tempLock(t);
  const reapDir = `${lockFile}.reap`;
  const staleRaw = JSON.stringify({ pid: 999999, ts: Date.now() - 10 * 60 * 1000, token: 'stale-undeletable' });
  writeFileSync(lockFile, staleRaw, 'utf8');
  let unlinkAttempts = 0;
  const stuckFs = {
    ...fs,
    unlinkSync(p, ...rest) {
      if (String(p) === lockFile) {
        unlinkAttempts += 1;
        const e = new Error('EPERM: 合成锁文件删不掉'); e.code = 'EPERM'; throw e;
      }
      return fs.unlinkSync(p, ...rest);
    },
  };
  let ran = 0;
  const t0 = Date.now();
  const result = await withLedgerLock(lockFile, () => { ran += 1; return 'never'; }, {
    fsImpl: stuckFs, isPidAlive: () => false, timeoutMs: 80, pollMs: 5,
  });
  const elapsed = Date.now() - t0;
  assert.deepEqual(result, { ok: false, why: 'busy' }, '删除一直失败也必须到期返回 busy');
  assert.equal(ran, 0, '不得进入临界区');
  assert.ok(elapsed >= 50 && elapsed < 2000, `应在期限附近退出（旧缺陷：回收分支 continue 绕过 deadline），实际 ${elapsed}ms`);
  assert.ok(unlinkAttempts >= 1, '确实尝试过在守卫内回收陈旧锁');
  assert.equal(readFileSync(lockFile, 'utf8'), staleRaw, '删不掉的旧锁原样留着');
  assert.equal(existsSync(reapDir), false, '回收守卫用完即释放，不因持续删锁失败而残留');
});

test('storelock 入口检查 deadline：timeoutMs=0 且旧锁陈旧、.reap 不存在 → 直接 busy，不建守卫、不回收旧锁、不持锁', async (t) => {
  const { lockFile } = tempLock(t);
  const reapDir = `${lockFile}.reap`;
  const staleRaw = JSON.stringify({ pid: 999999, ts: Date.now() - 10 * 60 * 1000, token: 'stale-expired' });
  writeFileSync(lockFile, staleRaw, 'utf8');
  let unlinkCalls = 0;
  let ran = 0;
  const spyFs = {
    ...fs,
    unlinkSync(p, ...rest) {
      if (String(p) === lockFile) unlinkCalls += 1;
      return fs.unlinkSync(p, ...rest);
    },
  };
  const result = await withLedgerLock(lockFile, () => { ran += 1; return 'never'; }, {
    timeoutMs: 0, pollMs: 5, isPidAlive: () => false, fsImpl: spyFs,
  });
  assert.deepEqual(result, { ok: false, why: 'busy' });
  assert.equal(ran, 0);
  assert.equal(unlinkCalls, 0, '已到期不得回收旧锁');
  assert.equal(readFileSync(lockFile, 'utf8'), staleRaw, '旧锁原样留着');
  assert.equal(existsSync(reapDir), false, '已到期不得创建回收守卫');
});
