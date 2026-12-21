/**
 * 进程生命周期：启动时写一个标记文件，干净退出时删掉它。
 *
 * 标记落在 `<root>/logs/running.json`（跟日志同一个目录，不建第二处）。
 * 「上次没好好结束」只看这个文件在不在——检测永远不抛、不删文件，
 * 因为读不了自己的标记不该拦住启动；删它的责任在 markRunning / markCleanExit。
 *
 * 实例身份（core-242 加固）：标记带 `instanceId`（默认随机 UUID）。同一进程同一毫秒里先后挂载的两个实例
 * pid 与 startedAt 可以完全相同，只有 instanceId 能区分它们。
 * 归属校验与删除原子化：markRunning 的替换写与 markCleanExit({ expect }) 的「读 → 比对 → 删」都在
 * 同一个跨进程互斥区间（`running.json.lock`，O_EXCL 建锁、陈旧锁可回收）里完成，旧实例不会删掉接管者的标记。
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { ERROR_CODES, fail } from './errors.js';
import { acquireGuard, releaseGuard, guardHeld } from './lockguard.js';

/** 临界区只有几次同步 fs 调用；锁文件超过这个时长没有更新，视为持锁进程已经死掉。 */
const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 10;

function markerFile(root) {
  return path.join(root, 'logs', 'running.json');
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 没有 Atomics 就不睡，退化成忙等 */ }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (cause) {
    return !!(cause && cause.code === 'EPERM');
  }
}

/** 陈旧锁回收：持锁 pid 不是活进程（且不是自己）或锁文件够老 → 删锁重试。 */
function lockIsStale(lockFile) {
  let st;
  try { st = fs.statSync(lockFile); } catch (cause) {
    // ENOENT = 刚被释放（不是陈旧）；其它错误也不该盲删锁
    return false;
  }
  if (Date.now() - st.mtimeMs > LOCK_STALE_MS) return true;
  try {
    const holder = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (holder && Number.isInteger(holder.pid) && holder.pid !== process.pid && !pidAlive(holder.pid)) return true;
  } catch { /* 锁内容读不懂：只靠 mtime 超时判陈旧 */ }
  return false;
}

/** 守卫（`${lockFile}.reap`）的取参：沿用 lifecycle 自己的一套时钟 / 等待 / 陈旧口径。 */
function guardOptions() {
  return { pid: process.pid, now: () => Date.now(), staleMs: LOCK_STALE_MS, pollMs: LOCK_RETRY_MS, sleep: sleepSync, isPidAlive: pidAlive };
}

function lockTimeout() {
  const err = new Error('运行标记的互斥锁等待超时');
  err.code = 'ELOCKTIMEOUT';
  return err;
}

/** 陈旧锁回收（TH-245-01 / TH-261-01）：必须在回收守卫里做——拿到守卫后重新判陈旧、fencing 复查、再删。
 *  拿到守卫返回 true；守卫拿不到（含期限已到 / 无法建守卫）返回 false，调用方直接按超时失败，不再回收或尝试获取。 */
function reclaimStale(lockFile, deadline) {
  const guard = acquireGuard(fs, lockFile, guardOptions(), deadline);
  if (guard === null) return false;
  try {
    // 守卫内只有本进程能删主锁：这里看到的若不是陈旧锁（已换主 / 被释放），就不删。
    if (lockIsStale(lockFile) && guardHeld(fs, lockFile, guard)) {
      try { fs.rmSync(lockFile, { force: true }); } catch { /* 删不动：按等待期限处理 */ }
    }
  } finally { releaseGuard(fs, lockFile, guard); }
  return true;
}

/** 跨进程互斥：`open(..., 'wx')` 建锁；同步等待（临界区是毫秒级同步 fs）。拿不到锁抛 ELOCKTIMEOUT。返回本次锁的 token。 */
function acquireLock(lockFile) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  const token = randomUUID();
  for (;;) {
    if (Date.now() >= deadline) throw lockTimeout(); // 入口与每轮重试先查期限
    try {
      const fd = fs.openSync(lockFile, 'wx');
      try { fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), token })); } catch { /* 锁内容只是线索，写不进不影响互斥 */ }
      try { fs.closeSync(fd); } catch { /* 忽略 */ }
      return token;
    } catch (cause) {
      // EEXIST：锁在别人手里。Windows 上锁文件刚被释放时 open 还可能瞬时 EPERM/EBUSY（删除挂起），同样按「再等一会儿」处理。
      const busy = cause && (cause.code === 'EPERM' || cause.code === 'EBUSY' || cause.code === 'EACCES');
      if (!cause || (cause.code !== 'EEXIST' && !busy)) throw cause;
      if (cause.code === 'EEXIST' && lockIsStale(lockFile) && !reclaimStale(lockFile, deadline)) throw lockTimeout();
      // 无论删没删成，都不得绕过等待期限（锁持续删不掉时以 ELOCKTIMEOUT 退出，不占死启动线程）
      if (Date.now() >= deadline) throw lockTimeout();
      sleepSync(LOCK_RETRY_MS);
    }
  }
}

/** 只删自己 token 的锁：绝不按路径无条件删（防删除已经换主的新锁）。释放同样在守卫里做（读→比对→删 不被并发回收打断）。 */
function releaseLock(lockFile, token) {
  const guard = acquireGuard(fs, lockFile, guardOptions(), Date.now() + LOCK_WAIT_MS);
  if (guard === null) return; // 拿不到守卫就不删：残留锁按陈旧口径回收，绝不冒险误删换主的新锁
  try {
    const holder = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    if (holder && holder.token === token && guardHeld(fs, lockFile, guard)) fs.rmSync(lockFile, { force: true });
  } catch { /* 锁已不在 / 读不懂：不删 */ } finally { releaseGuard(fs, lockFile, guard); }
}

function withMarkerLock(file, fn) {
  const lockFile = `${file}.lock`;
  const token = acquireLock(lockFile);
  try { return fn(); } finally { releaseLock(lockFile, token); }
}

/** 当前标记是不是 expect 那一次启动写下的：三项（instanceId / pid / startedAt）全等才算。 */
function sameInstance(current, expect) {
  if (current === null || typeof current !== 'object' || Array.isArray(current)) return false;
  if (expect === null || typeof expect !== 'object') return false;
  if (typeof expect.instanceId !== 'string' || expect.instanceId === '') return false;
  return current.instanceId === expect.instanceId && current.pid === expect.pid && current.startedAt === expect.startedAt;
}

/** 启动：写下 `{ pid, startedAt, instanceId }`。写失败抛 E_IO（调用方可决定要不要因此不启动）。
 *  instanceId 默认随机 UUID；给了就必须是非空字符串（测试可注入固定值构造同毫秒碰撞）。 */
export function markRunning({ root, now = () => new Date(), pid = process.pid, instanceId = randomUUID() } = {}) {
  const file = markerFile(root);
  const startedAt = now().toISOString();
  if (typeof instanceId !== 'string' || instanceId === '') fail('E_BAD_ARGUMENT', 'markRunning：instanceId 必须是非空字符串');
  const marker = { pid, startedAt, instanceId };
  const temp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    withMarkerLock(file, () => {
      try {
        fs.writeFileSync(temp, `${JSON.stringify(marker)}\n`, 'utf8');
        fs.renameSync(temp, file); // 同目录原子替换：读方永远看不到半截标记
      } catch (cause) {
        try { fs.rmSync(temp, { force: true }); } catch { /* 临时文件没建 / 已改名 */ }
        throw cause;
      }
    });
  } catch (cause) {
    fail('E_IO', `写不了进程标记：${file}`, { cause, context: { file } });
  }
  return marker;
}

/**
 * 干净退出：本实例的标记删掉。
 * - 不给 `expect`：旧口径，直接 force 删除；删失败（含同名目录占位）抛 E_IO。
 * - 给了 `expect`（本实例 markRunning 的返回值）：在同一把跨进程锁里重新读标记、核对 instanceId+pid+startedAt，
 *   归属对得上才删。返回 true = 已删或本来就不存在（都算干净）；false = 标记存在但不属于本实例或读不懂（不删）。
 *   锁/删失败抛 E_IO。
 */
export function markCleanExit({ root, expect } = {}) {
  const file = markerFile(root);
  if (expect === undefined || expect === null) {
    try {
      fs.rmSync(file, { force: true });
    } catch (cause) {
      fail('E_IO', `删不掉进程标记：${file}`, { cause, context: { file } });
    }
    return true;
  }
  try {
    return withMarkerLock(file, () => {
      let text;
      try {
        text = fs.readFileSync(file, 'utf8');
      } catch (cause) {
        if (cause && cause.code === 'ENOENT') return true; // 本来就不存在算成功
        throw cause;
      }
      let current;
      try { current = JSON.parse(text); } catch { return false; } // 读不懂归属，不删
      if (!sameInstance(current, expect)) return false;
      try { fs.rmSync(file, { force: true }); } catch (cause) { throw cause; }
      return true;
    });
  } catch (cause) {
    fail('E_IO', `删不掉进程标记：${file}`, { cause, context: { file } });
  }
}

/**
 * 看一眼上次是不是没好好结束。**永不抛**、**不删文件**：
 * - 没有标记 → 干净（`{ unclean: false }`）
 * - 标记能解析成对象 → `{ unclean: true, pid, startedAt }`
 * - 坏内容 / 读不出 → `{ unclean: true, reason: 'unreadable' }`
 */
export function detectPreviousRun({ root } = {}) {
  const file = markerFile(root);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (cause) {
    const missing = cause !== null && typeof cause === 'object' && (cause.code === 'ENOENT' || cause.code === 'ENOTDIR');
    return missing ? { unclean: false } : { unclean: true, reason: 'unreadable' };
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return { unclean: true, reason: 'unreadable' };
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    return { unclean: true, reason: 'unreadable' };
  }
  return { unclean: true, pid: record.pid, startedAt: record.startedAt };
}

/**
 * 检测一遍，只在「上次没好好结束」时用 055 的 logger 写一行 warn，然后回检测结果。
 * `now` 只跟调用方对称：日志的 ts 由 logger 自己的 now 决定。
 */
export function reportUnclean({ root, logger, now } = {}) {
  const result = detectPreviousRun({ root });
  if (!result.unclean) return result;
  const ctx = result.reason === 'unreadable'
    ? { reason: 'unreadable' }
    : { previousPid: result.pid, startedAt: result.startedAt };
  logger.warn('start.unclean', { msg: ERROR_CODES.E_CRASH.zh, code: 'E_CRASH', ctx });
  return result;
}
