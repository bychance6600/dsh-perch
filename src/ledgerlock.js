/** 第 1 层 · 账本追加的同步跨进程互斥（A6）：与 storelock.withLedgerLock 同一种锁文件
 * （`${ledgerFile}.lock`，`openSync(..., 'wx')` 原子创建，内容 `{pid, ts, token}`），所以两边天然互斥。
 * 只罩 `fn` 这一小段同步临界区（ledger.append 的「读末行 → 补 seq/哈希 → writeLine」），不罩网络 / 模型。
 * 同进程重入：本模块正持有，或 storelock 的跨进程锁正由本进程持有（appendEventHardened 的外层锁）→ 直接进临界区、
 * 不重复建锁。JS 单线程下同步临界区本身不会被同进程的其它任务打断；重入只是避免自己等自己。
 * 拿不到锁抛普通 Error（超时 code=ELOCKTIMEOUT / 原生 IO 错），由调用方转成既有 E_LEDGER_APPEND（不新增错误码）。
 * 陈旧判定与 storelock 一致：坏内容 / ts 超过 staleMs / 持锁 pid 不存活 → 核对内容未变后清掉重试；只删自己的 token。
 * TH-261-01：陈旧回收与释放都要先拿守卫目录 `${lockFile}.reap`（见 lockguard.js），守卫内重读、fencing 复查后再 unlink，
 * 并发回收者之间不再互删新锁。 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isFileLockHeld } from './storelock.js';
import { acquireGuard, releaseGuard, guardHeld } from './lockguard.js';

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_POLL_MS = 10;
const DEFAULT_STALE_MS = 60000;

/** 本模块自己持有的同步锁：规范锁路径 → 重入深度。 */
const held = new Map();

const isStr = (v) => typeof v === 'string' && v.length > 0;

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 没有 Atomics 就退化成忙等 */ }
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (cause) { return !!(cause && cause.code === 'EPERM'); }
}

function readLock(fsi, lockFile) {
  let raw;
  try { raw = fsi.readFileSync(lockFile, 'utf8'); } catch (cause) {
    // 只有 ENOENT 才是「刚被释放」；其它读错误（权限 / IO）不可当作锁不在，交给循环按忙等待到期
    if (cause?.code === 'ENOENT') return { gone: true };
    return { raw: null, lock: null, unreadable: true };
  }
  try {
    const j = JSON.parse(raw);
    if (j !== null && typeof j === 'object' && !Array.isArray(j) && typeof j.pid === 'number' && Number.isFinite(j.ts) && isStr(j.token)) return { raw, lock: j };
  } catch { /* 坏内容 */ }
  return { raw, lock: null };
}

function tryCreate(fsi, lockFile, payload) {
  let fd;
  try { fd = fsi.openSync(lockFile, 'wx'); } catch (cause) {
    if (cause?.code === 'EEXIST') return 'exists';
    // Windows 上锁文件刚被释放时 open 还可能瞬时 EPERM/EBUSY/EACCES（删除挂起），按「再等一会儿」处理。
    if (cause && (cause.code === 'EPERM' || cause.code === 'EBUSY' || cause.code === 'EACCES')) return 'busy';
    throw cause;
  }
  try {
    fsi.writeSync(fd, JSON.stringify(payload));
    fsi.fsyncSync(fd);
  } catch (cause) {
    // 建了锁却写不进内容：关掉并删掉自己刚建的空/半截锁，不给下一个竞争者留一次无谓的陈旧回收
    try { fsi.closeSync(fd); } catch { /* 忽略 */ }
    fd = undefined;
    try { fsi.unlinkSync(lockFile); } catch { /* 忽略 */ }
    throw cause;
  } finally {
    if (fd !== undefined) try { fsi.closeSync(fd); } catch { /* 忽略 */ }
  }
  return 'ok';
}

function acquire(fsi, lockFile, o, deadline, token) {
  for (;;) {
    const made = tryCreate(fsi, lockFile, { pid: o.pid, ts: o.now(), token });
    if (made === 'ok') return true;
    let retryNow = false;
    if (made === 'exists') {
      const got = readLock(fsi, lockFile);
      if (got.gone) retryNow = true;
      else if (!got.unreadable) {
        let stale = false;
        if (!got.lock) {
          // 坏内容：可能是别人刚建锁、内容还没写完。只有文件本身够老才回收（见下方 core-261 加固）
          try { const st = fsi.statSync(lockFile); stale = o.now() - st.mtimeMs > o.staleMs; } catch (cause) { if (cause?.code === 'ENOENT') retryNow = true; }
        } else {
          stale = o.now() - got.lock.ts > o.staleMs || o.isPidAlive(got.lock.pid) === false;
        }
        if (stale) {
          // 只在拿到回收守卫后才删：守卫内重读，仍是同一份陈旧内容且守卫仍归自己（fencing）才 unlink。
          const guard = acquireGuard(fsi, lockFile, o, deadline);
          if (guard !== null) {
            try {
              const again = readLock(fsi, lockFile);
              if (again.gone) retryNow = true;
              else if (!again.unreadable && again.raw === got.raw && guardHeld(fsi, lockFile, guard)) {
                // 守卫内只有本进程能 unlink 主锁 → 刚才读到的旧锁仍是路径上那一把，删的不会是新锁。
                try { fsi.unlinkSync(lockFile); } catch { /* 删不动：按等待期限处理 */ }
                retryNow = true;
              } else if (!again.unreadable && again.raw !== got.raw) retryNow = true; // 内容换了：重新读，不删
            } finally { releaseGuard(fsi, lockFile, guard); }
          }
        }
      }
    }
    // 任何分支（含陈旧回收 / gone / 读失败）都不得绕过等待期限
    if (o.now() >= deadline) {
      const err = new Error('账本追加等待文件锁超时');
      err.code = 'ELOCKTIMEOUT';
      throw err;
    }
    if (!retryNow) o.sleep(o.pollMs);
  }
}

function release(fsi, lockFile, token, o) {
  // 释放也要在守卫内做：读到 token 匹配之后、unlink 之前，回收者不能把旧锁换成新锁。
  // 拿不到守卫（极端繁忙 / 异常）就不删：锁会按陈旧口径被下一个来者回收，绝不冒险误删换主的新锁。
  const guard = acquireGuard(fsi, lockFile, o, o.now() + o.timeoutMs);
  if (guard === null) return;
  try {
    const got = readLock(fsi, lockFile);
    if (got.lock && got.lock.token === token && guardHeld(fsi, lockFile, guard)) {
      try { fsi.unlinkSync(lockFile); } catch { /* 忽略 */ }
    }
  } finally { releaseGuard(fsi, lockFile, guard); }
}

/**
 * 在账本追加的跨进程锁里同步执行 fn。`ledgerFile` 是账本路径（锁文件 = `${ledgerFile}.lock`，与 storelock 默认一致）。
 * `options` 只用于调参/测试注入：timeoutMs / pollMs / staleMs / now / pid / sleep / isPidAlive / fsImpl。
 * 返回 fn 的返回值；拿不到锁或锁 IO 错抛普通 Error；fn 自己抛的原样往外抛（finally 一定放锁）。
 */
export function withLedgerAppendLock(ledgerFile, fn, options = {}) {
  if (!isStr(ledgerFile) || typeof fn !== 'function') throw new TypeError('withLedgerAppendLock：ledgerFile / fn 不合法');
  const lockFile = `${ledgerFile}.lock`;
  const key = path.resolve(lockFile);
  const depth = held.get(key) ?? 0;
  if (depth > 0 || isFileLockHeld(lockFile)) {
    held.set(key, depth + 1);
    try { return fn(); } finally { if (depth === 0) held.delete(key); else held.set(key, depth); }
  }
  const opt = options !== null && typeof options === 'object' ? options : {};
  const rawNow = typeof opt.now === 'function' ? opt.now : Date.now;
  const o = {
    now: () => Number(rawNow()),
    pid: opt.pid ?? process.pid,
    timeoutMs: opt.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    pollMs: opt.pollMs ?? DEFAULT_POLL_MS,
    staleMs: opt.staleMs ?? DEFAULT_STALE_MS,
    sleep: typeof opt.sleep === 'function' ? opt.sleep : sleepSync,
    isPidAlive: typeof opt.isPidAlive === 'function' ? opt.isPidAlive : pidAlive,
    fsi: opt.fsImpl ?? fs,
  };
  if (![o.timeoutMs, o.staleMs, o.pollMs].every(Number.isFinite) || typeof o.pid !== 'number') throw new TypeError('withLedgerAppendLock：锁参数不合法');
  const deadline = o.now() + o.timeoutMs;
  const token = randomUUID();
  acquire(o.fsi, lockFile, o, deadline, token);
  held.set(key, 1);
  try { return fn(); } finally { held.delete(key); release(o.fsi, lockFile, token, o); }
}
