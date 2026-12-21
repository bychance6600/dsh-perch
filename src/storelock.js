/** 集成层 · 账本/索引写锁（core-193，H12）：同进程队列 + AsyncLocalStorage 重入计数；跨进程锁文件 wx 原子创建 {pid,ts,token}；
 * 锁只罩 fn 区间（调用方只在读末行 + append 里用，不罩网络/模型）。Promise 只 resolve，永不 reject。 */
import fs from 'node:fs'; import path from 'node:path'; import { AsyncLocalStorage } from 'node:async_hooks'; import { randomUUID } from 'node:crypto';
import { acquireGuard, releaseGuard, guardHeld } from './lockguard.js';
const als = new AsyncLocalStorage(); const reg = new Map(); const owned = new Map(); const isStr = (v) => typeof v === 'string' && v.length > 0; // reg: key -> {busy,waiters} | owned: token -> {lockFile,fsi}
function defaultAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } }
function syncSleep(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 忽略 */ } }
/** 守卫取参（harden-th）：与 ledgerlock/lifecycle 共用 lockguard；回收与释放都只在守卫内 unlink 主锁。 */
function guardOpts(o) { return { pid: o.pid, now: o.now, staleMs: o.staleMs, pollMs: Math.min(o.pollMs, 10), sleep: syncSleep, isPidAlive: o.isPidAlive }; }
async function waitLocal(key, deadline, o) {
  let s = reg.get(key); if (!s) { s = { busy: false, waiters: [] }; reg.set(key, s); }
  if (!s.busy) { s.busy = true; return true; }
  const w = { granted: false, aborted: false }; s.waiters.push(w);
  for (;;) {
    if (w.granted) return true; if (w.aborted) return false;
    if (o.now() >= deadline) { const i = s.waiters.indexOf(w); if (i < 0) return true; s.waiters.splice(i, 1); return false; } // i<0：刚被让渡
    await o.sleep(o.pollMs);
  }
}
function releaseLocal(key) { const s = reg.get(key); if (!s) return; const w = s.waiters.shift(); if (w) w.granted = true; else { s.busy = false; reg.delete(key); } }
function readLock(fsi, lockFile) {
  let raw; try { raw = fsi.readFileSync(lockFile, 'utf8'); } catch { return { gone: true }; }
  try { const j = JSON.parse(raw); if (j !== null && typeof j === 'object' && !Array.isArray(j) && typeof j.pid === 'number' && Number.isFinite(j.ts) && isStr(j.token)) return { raw, lock: j }; } catch { /* 坏内容 */ }
  return { raw, lock: null };
}
function tryCreate(fsi, lockFile, payload) {
  let fd; try { fd = fsi.openSync(lockFile, 'wx'); } catch (e) { if (e?.code === 'EEXIST') return 'exists'; throw e; }
  try { fsi.writeSync(fd, JSON.stringify(payload)); fsi.fsyncSync(fd); } finally { try { fsi.closeSync(fd); } catch { /* 忽略 */ } }
  return 'ok';
}
async function acquireFile(lockFile, token, deadline, o) {
  for (;;) {
    if (o.now() >= deadline) return { ok: false, why: 'busy' }; // 到期（含 timeoutMs=0）不建锁、不回收
    if (tryCreate(o.fsi, lockFile, { pid: o.pid, ts: o.now(), token }) === 'ok') { owned.set(token, { lockFile, fsi: o.fsi }); return { ok: true }; }
    const got = readLock(o.fsi, lockFile);
    if (!got.gone && (!got.lock || o.now() - got.lock.ts > o.staleMs || o.isPidAlive(got.lock.pid) === false)) { // 只清与刚读到内容一致的旧锁（且在回收守卫内）
      const guard = acquireGuard(o.fsi, lockFile, guardOpts(o), Math.min(deadline, o.now() + o.timeoutMs));
      if (guard === null) return { ok: false, why: 'busy' }; // 拿不到守卫（含已到期）：不再回收/重试，统一按期限失败
      try {
        const again = readLock(o.fsi, lockFile); // 守卫内重读：仍是最初读到的那份旧锁、仍判陈旧、守卫仍归自己才删
        const stillStale = again.lock ? (o.now() - again.lock.ts > o.staleMs || o.isPidAlive(again.lock.pid) === false) : true;
        if (again.raw !== undefined && again.raw === got.raw && stillStale && guardHeld(o.fsi, lockFile, guard)) {
          try { o.fsi.unlinkSync(lockFile); } catch { /* 忽略 */ }
        }
      } finally { releaseGuard(o.fsi, lockFile, guard); }
    }
    // 活锁 / 刚消失（含读错误）/ 已尝试回收都走同一出口：期限检查 + 等一轮，continue 不再绕过 deadline 或同步空转。
    if (o.now() >= deadline) return { ok: false, why: 'busy' };
    await o.sleep(o.pollMs);
  }
}
function releaseFile(token, o) {
  const ent = owned.get(token); owned.delete(token); if (!ent) return;
  // 释放也走守卫：读到 token 匹配之后、unlink 之前，并发回收者不能把旧锁换成新锁。
  const g = o ?? { pid: process.pid, now: () => Date.now(), staleMs: 60000, pollMs: 5, isPidAlive: defaultAlive };
  const guard = acquireGuard(ent.fsi, ent.lockFile, guardOpts(g), g.now() + 1000);
  if (guard === null) return; // 拿不到守卫就不删；残留锁按陈旧口径回收
  try {
    const got = readLock(ent.fsi, ent.lockFile);
    if (got.lock && got.lock.token === token && guardHeld(ent.fsi, ent.lockFile, guard)) { try { ent.fsi.unlinkSync(ent.lockFile); } catch { /* 忽略 */ } }
  } finally { releaseGuard(ent.fsi, ent.lockFile, guard); }
}
export function releaseAllLocks() { // 卸载释放：删自己持有的锁文件、放掉等待者并清注册表
  for (const [token] of [...owned]) releaseFile(token);
  for (const s of reg.values()) { for (const w of s.waiters) w.aborted = true; s.waiters.length = 0; }
  reg.clear(); return true;
}
/** 这把锁文件当前是否正由本进程的 withLedgerLock 持有（供同步的 ledger.append 重入判定用；不参与排队、不改状态）。 */
export function isFileLockHeld(lockFile) {
  if (!isStr(lockFile)) return false;
  const key = path.resolve(lockFile);
  for (const ent of owned.values()) if (ent.lockFile === key) return true;
  return false;
}
export async function withLedgerLock(lockFile, fn, options = {}) {
  let local = false; let got = null; let token = null; let key = null; let relOpts = null;
  try {
    if (!isStr(lockFile) || typeof fn !== 'function') return { ok: false, why: 'bad-args' };
    const src = options && typeof options === 'object' ? options : {}; key = path.resolve(lockFile);
    const rawNow = typeof src.now === 'function' ? src.now : Date.now;
    const o = { now: () => Number(rawNow()), pid: src.pid ?? process.pid, staleMs: src.staleMs ?? 60000, timeoutMs: src.timeoutMs ?? 5000, pollMs: src.pollMs ?? 25,
      sleep: typeof src.sleep === 'function' ? src.sleep : (ms) => new Promise((r) => setTimeout(r, ms)), fsi: src.fsImpl ?? fs, isPidAlive: typeof src.isPidAlive === 'function' ? src.isPidAlive : defaultAlive };
    if (![o.timeoutMs, o.staleMs, o.pollMs].every(Number.isFinite) || typeof o.pid !== 'number') return { ok: false, why: 'bad-args' };
    const held = als.getStore();
    if (held instanceof Map && (held.get(key) ?? 0) > 0) { // 同 async 上下文重入：计数 +1，不再拿文件锁
      held.set(key, held.get(key) + 1);
      try { return { ok: true, value: await fn() }; } catch (error) { return { ok: false, why: 'io', error }; } finally { held.set(key, held.get(key) - 1); }
    }
    const deadline = o.now() + o.timeoutMs;
    local = await waitLocal(key, deadline, o); if (!local) return { ok: false, why: 'busy' };
    token = randomUUID(); got = await acquireFile(key, token, deadline, o); if (!got.ok) return got; relOpts = o;
    const cur = als.getStore(); const ctx = new Map(cur instanceof Map ? cur : []); ctx.set(key, (ctx.get(key) || 0) + 1); // 拷贝外层已持锁集合（A→B→A 保留 A）
    const drop = () => { const n = (ctx.get(key) || 0) - 1; if (n > 0) ctx.set(key, n); else ctx.delete(key); }; // 释放后迟到 promise 不再命中重入
    try { return { ok: true, value: await als.run(ctx, async () => { try { return await fn(); } finally { drop(); } }) }; } catch (error) { return { ok: false, why: 'io', error }; }
  } catch (error) { return { ok: false, why: 'io', error }; }
  finally { if (got?.ok) releaseFile(token, relOpts ?? undefined); if (local) releaseLocal(key); }
}
