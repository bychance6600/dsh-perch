/**
 * 文件锁的「回收 / 释放」守卫（harden-th，TH-261-01 / TH-245-01）。
 *
 * 背景：`${lockFile}` 用 `open(..., 'wx')` 原子创建，但陈旧锁回收与释放都是「读内容 → 比对 → unlink」两步；
 * 两个进程可以都读到同一把旧锁、都比对通过，然后一个先删旧建新，另一个随后把「刚建的新锁」删掉 → 同时进临界区。
 * 纯用户态没有条件删除（unlink-if-same-inode），所以这里给「谁会 unlink 这把锁」另外加一把互斥：
 * 守卫目录 `${lockFile}.reap`（`mkdir` 原子创建，天然不带 O_EXCL 的 open 计数），里面 `owner` 文件记 `{pid, ts, token}`。
 *
 * 协议：
 *  - 只有持有守卫的进程才允许 unlink `${lockFile}`（回收陈旧锁、释放自己的锁都要先拿守卫）。
 *  - 拿守卫后**重新读**主锁 / 重新做归属比对，并在 unlink 前做 fencing 复查（守卫 token 仍是自己的）→ 再删。
 *  - 守卫持有期只有几次同步 fs 调用（微秒级），释放即删；异常残留的守卫（pid 已死 / 超过 staleMs）由下一个来者
 *    用 `rename` 原子接管到私有名、核对移走的正是判定为陈旧的那份内容后才删；若误移了别人刚换上的新守卫则放回。
 *  - 主锁文件的路径、创建方式、内容字段（{pid, ts|at, token}）一律不变；守卫只是同目录下的临时目录，正常不残留。
 *
 * 所有函数只用注入的 fsi（默认真实 fs）；永不抛，拿不到守卫返回 null 由调用方按等待期限处理。
 */

import { randomUUID } from 'node:crypto';

const BUSY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** 守卫目录路径：与主锁同目录、同名加 `.reap` 后缀。 */
export function guardDirOf(lockFile) {
  return `${lockFile}.reap`;
}

function ownerPathOf(lockFile) {
  return `${guardDirOf(lockFile)}/owner`;
}

function readOwner(fsi, lockFile) {
  let raw;
  try { raw = fsi.readFileSync(ownerPathOf(lockFile), 'utf8'); } catch (cause) {
    if (cause && cause.code === 'ENOENT') return { raw: null, owner: null };
    return { raw: null, owner: null, unreadable: true };
  }
  try {
    const j = JSON.parse(raw);
    if (j !== null && typeof j === 'object' && !Array.isArray(j) && typeof j.token === 'string'
      && typeof j.pid === 'number' && Number.isFinite(j.ts)) return { raw, owner: j };
  } catch { /* 坏内容 */ }
  return { raw, owner: null };
}

/** 守卫 token 是否仍归调用方（fencing 复查）：owner 文件可读、可解析、token 相等。 */
export function guardHeld(fsi, lockFile, token) {
  if (typeof token !== 'string' || token === '') return false;
  const got = readOwner(fsi, lockFile);
  return !!(got.owner && got.owner.token === token);
}

/**
 * 尝试在 deadline 前拿到守卫。o：{ pid, now, staleMs, pollMs, sleep, isPidAlive }。
 * 成功返回本次守卫 token；拿不到（被活守卫占着 / 到期 / IO 错）返回 null。
 */
export function acquireGuard(fsi, lockFile, o, deadline) {
  const guard = guardDirOf(lockFile);
  const token = randomUUID();
  const pollMs = Number.isFinite(o.pollMs) && o.pollMs > 0 ? o.pollMs : 10;
  const wait = () => { if (o.now() >= deadline) return false; o.sleep(pollMs); return true; };
  for (;;) {
    // 入口与每次重试都先查期限：已到期（含 timeoutMs=0）绝不创建守卫，也不能靠 continue 绕过 deadline。
    if (o.now() >= deadline) return null;
    let made = true;
    try { fsi.mkdirSync(guard); } catch (cause) {
      made = false;
      const code = cause && cause.code;
      if (code === 'EEXIST') { /* 有人持有或残留：走下方检查 */ } else if (BUSY_CODES.has(code)) {
        if (!wait()) return null; // Windows 删除挂起等：按繁忙等待
        continue;
      } else if (code === 'ENOENT') {
        return null; // 父目录不在：无处放守卫，调用方不删锁
      } else {
        return null;
      }
    }
    if (made) {
      try {
        fsi.writeFileSync(ownerPathOf(lockFile), JSON.stringify({ pid: o.pid, ts: o.now(), token }));
      } catch {
        // owner 写不进（例如 ENOSPC）：守卫目录没有归属，交给超龄自愈；本次放弃守卫更安全。
        try { fsi.rmdirSync(guard); } catch { /* 忽略 */ }
        return null;
      }
      return token;
    }

    // 守卫已存在：读归属，判活/陈旧。
    let raw = null;
    try { raw = fsi.readFileSync(ownerPathOf(lockFile), 'utf8'); } catch (cause) {
      const code = cause && cause.code;
      if (code !== 'ENOENT' && !BUSY_CODES.has(code)) {
        // 读不了（权限 / IO）：不能判陈旧，按忙等待到期
        if (!wait()) return null;
        continue;
      }
      // ENOENT：可能是刚被释放（目录还在但 owner 已删）或别人刚 mkdir 还没写完 owner。
      raw = null;
    }
    let holder = null;
    if (raw !== null) {
      try {
        const j = JSON.parse(raw);
        if (j !== null && typeof j === 'object' && !Array.isArray(j) && typeof j.token === 'string'
          && typeof j.pid === 'number' && Number.isFinite(j.ts)) holder = j;
      } catch { /* 刚建还没写完 / 坏内容：只能靠目录 mtime 判 */ }
    }
    let dirMtime = null;
    try { dirMtime = fsi.statSync(guard).mtimeMs; } catch (cause) {
      if (cause && cause.code === 'ENOENT') { if (!wait()) return null; continue; } // 守卫刚被释放：等一轮再争抢，不靠空转等期限
      if (!wait()) return null;
      continue;
    }
    const stale = holder
      ? (o.now() - holder.ts > o.staleMs || o.isPidAlive(holder.pid) === false)
      : (dirMtime !== null && o.now() - dirMtime > o.staleMs);
    if (!stale) { if (!wait()) return null; continue; }

    // 陈旧守卫：原子接管到私有名（rename 目录），核对移走的正是判定为陈旧的那份内容才删；误移新守卫则放回。
    const grave = `${guard}.stale-${randomUUID()}`;
    try { fsi.renameSync(guard, grave); } catch (cause) {
      if (cause && cause.code === 'ENOENT') { if (!wait()) return null; continue; } // 别人已接管/已释放：等一轮再看
      if (!wait()) return null;
      continue;
    }
    let movedRaw = null;
    try { movedRaw = fsi.readFileSync(`${grave}/owner`, 'utf8'); } catch { movedRaw = null; }
    if (movedRaw === raw) {
      // 移走的正是我们判定为陈旧的那份（raw 为 null 时 = 超龄空守卫）。
      try { fsi.rmSync(grave, { recursive: true, force: true }); } catch { /* 忽略 */ }
      if (!wait()) return null;
      continue; // 已清除：等一轮再重新争抢 wx/mkdir
    }
    // 误移了别人刚换上的新守卫（极窄窗口）：原地空着才原样放回（不覆盖别人新建的守卫）；
    // 原地已被占就留着 grave 不删——被误移者的 fencing 复查会发现守卫已不在自己名下，不会执行危险 unlink。
    let spotFree = false;
    try { fsi.statSync(guard); } catch (cause) { spotFree = !!(cause && cause.code === 'ENOENT'); }
    if (spotFree) { try { fsi.renameSync(grave, guard); } catch { /* 忽略 */ } }
    if (!wait()) return null;
  }
}

/** 释放自己持有的守卫：只删 token 匹配的那一份（先删 owner，再删空目录）。 */
export function releaseGuard(fsi, lockFile, token) {
  if (!guardHeld(fsi, lockFile, token)) return;
  try { fsi.unlinkSync(ownerPathOf(lockFile)); } catch { /* 忽略 */ }
  try { fsi.rmdirSync(guardDirOf(lockFile)); } catch { /* 空目录删不掉（被换主等）：不递归强删，留给超龄自愈 */ }
}
