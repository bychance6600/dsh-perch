import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acquireGuard, guardDirOf } from '../../src/lockguard.js';

/** 补审 core-278：守卫入口与重试路径守 deadline，到期返回 null 且不创建守卫。 */

function tempLock(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, lockFile: join(dir, 'events.jsonl.lock') };
}

test('acquireGuard 入口检查 deadline：now 已 >= deadline 且 .reap 不存在 → 直接 null，不 mkdir、不睡眠', (t) => {
  const { dir, lockFile } = tempLock(t);
  for (const offset of [0, 1]) {
    const lf = join(dir, `case-${offset}.lock`);
    const guardDir = guardDirOf(lf);
    let mkdirCalls = 0;
    let sleeps = 0;
    const spyFs = {
      ...fs,
      mkdirSync(p, ...rest) {
        if (String(p) === guardDir) mkdirCalls += 1;
        return fs.mkdirSync(p, ...rest);
      },
    };
    const deadline = 1000;
    const token = acquireGuard(spyFs, lf, {
      pid: process.pid,
      now: () => deadline + offset,
      staleMs: 60000,
      pollMs: 10,
      sleep: () => { sleeps += 1; },
      isPidAlive: () => true,
    }, deadline);
    assert.equal(token, null, `offset=${offset}：已到期必须失败`);
    assert.equal(mkdirCalls, 0, `offset=${offset}：到期后不得尝试创建守卫`);
    assert.equal(sleeps, 0, `offset=${offset}：到期直接返回，不等待`);
    assert.equal(existsSync(guardDir), false, `offset=${offset}：.reap 不得被创建`);
  }
  assert.equal(lockFile.startsWith(dir), true);
});

test('acquireGuard 重试路径不绕 deadline：守卫目录刚消失（owner/stat ENOENT）→ 每轮等待，到期返回 null、不空转', (t) => {
  const { lockFile } = tempLock(t);
  const guardDir = guardDirOf(lockFile);
  mkdirSync(guardDir); // 让 mkdir 进入 EEXIST 分支，再模拟「owner 不在 + stat 报 guard 刚被释放」
  const ownerPath = join(guardDir, 'owner');
  let clock = 0;
  let sleeps = 0;
  let statProbes = 0;
  const racingFs = {
    ...fs,
    readFileSync(p, ...rest) {
      if (String(p) === ownerPath) {
        const e = new Error('ENOENT: 合成 owner 刚被删'); e.code = 'ENOENT'; throw e;
      }
      return fs.readFileSync(p, ...rest);
    },
    statSync(p, ...rest) {
      if (String(p) === guardDir) {
        statProbes += 1;
        const e = new Error('ENOENT: 合成守卫刚被释放'); e.code = 'ENOENT'; throw e;
      }
      return fs.statSync(p, ...rest);
    },
  };
  const token = acquireGuard(racingFs, lockFile, {
    pid: process.pid,
    now: () => clock,
    staleMs: 60000,
    pollMs: 10,
    sleep: (ms) => { sleeps += 1; clock += ms; },
    isPidAlive: () => true,
  }, 50);
  assert.equal(token, null, '到期限必须放弃守卫');
  assert.ok(clock >= 50, `模拟时钟应走到期限，实际 ${clock}`);
  assert.ok(statProbes >= 1 && statProbes <= 6, `每轮只探测一次，不得忙等空转（探测 ${statProbes} 次）`);
  assert.ok(sleeps >= 1 && sleeps <= 6, `每次重试前都要等待（sleep ${sleeps} 次）`);
  assert.equal(statSync(guardDir).isDirectory(), true, '只是模拟释放，原目录仍在（留给 t.after 清理）');
});
