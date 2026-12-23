/** 第 1 层 · 账本追加器：一条事件 = 一行，一次 append + 单次 fsync。只追加（AGENTS §5）：不改写、不截断、不重排；
 * seq/prev_hash 只从文件末条现读，不另存游标。哈希只经 event.js 的 canonicalize：body_hash = sha256(body)，
 * self_hash = sha256(canonicalize({...除 body/self_hash 外的全部字段, body_hash}))，墓碑沿用调用方给的 body_hash；
 * 末行不完整拒写（E_LEDGER_PARSE），修账本归 059/060。锚点/截尾/删改不在本卡。
 * A6 跨进程锁：append 的「读末行 → 补 seq/prev_hash/两个哈希 → writeLine」整段在同步跨进程锁里（`${file}.lock`，
 * 与 storelock.withLedgerLock 同一把；见 ledgerlock.js），同进程持有可重入；拿不到锁 / 锁 IO 错 → E_LEDGER_APPEND（可重试），
 * 不新增错误码、不改事件格式与对外返回。 */
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, fsyncSync, openSync, readSync, writeSync } from 'node:fs';
import { canonicalize, makeEvent, validateEvent } from './event.js';
import { fail, isPerchError } from './errors.js';
import { withLedgerAppendLock } from './ledgerlock.js';
import { dirname, join, resolve } from 'node:path';
import { migrationWriteGate, bumpNewEventsCount, revertNewEventsCount, STATE_FILE } from './migrationstate.js';

// In-process lifecycle fence. Every openLedger instance for a fenced file observes it,
// including QQ inbound and tools holding their own ledger object.
const lifecycleFences = new Set();
const fenceKey = (file) => { try { return resolve(file); } catch { return file; } };
export function setLifecycleWriteFence(file, blocked) {
  try {
    if (typeof file !== 'string' || file === '') return false;
    const key = fenceKey(file);
    if (blocked === true) lifecycleFences.add(key); else lifecycleFences.delete(key);
    return true;
  } catch { return false; }
}
export function isLifecycleWriteFenced(file) {
  try { return typeof file === 'string' && file !== '' && lifecycleFences.has(fenceKey(file)); } catch { return false; }
}

const NL = 0x0a;
const TAIL_CHUNK = 8 * 1024; // tail 的读块：只从尾部往前扩，不读全量
const FILE_CHUNK = 64 * 1024; // verifyChain 的顺读块

// appendUnique 的按文件 id 缓存：只存已写入的事件 id 与已读到哪个字节，可按账本重放；不是第二份真相。
// 同进程多实例共享，锁内每次从上次字节处增量补读（别的进程写进来的也会被看进来）；文件被替换/变短则重建。
const ID_CACHE_MAX = 8;
const idCaches = new Map();
const idCacheKey = (file) => { try { return resolve(file); } catch { return file; } };
function cacheFor(file) {
  const key = idCacheKey(file);
  let c = idCaches.get(key);
  if (c === undefined) {
    c = { ids: new Set(), bytes: 0, ino: null };
    idCaches.set(key, c);
    if (idCaches.size > ID_CACHE_MAX) {
      const oldest = idCaches.keys().next().value;
      if (oldest !== key) idCaches.delete(oldest);
    }
  }
  return { key, c };
}
function refreshIdCache(c, file) {
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch (cause) {
    if (cause?.code === 'ENOENT') { c.ids = new Set(); c.bytes = 0; c.ino = null; return; }
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  try {
    const st = fstatSync(fd);
    const ino = typeof st.ino === 'number' && st.ino !== 0 ? st.ino : null;
    if (st.size < c.bytes || (c.ino !== null && ino !== null && c.ino !== ino)) {
      c.ids = new Set(); c.bytes = 0; c.ino = null;
    }
    if (ino !== null) c.ino = ino;
    const len = st.size - c.bytes;
    if (len <= 0) return;
    const buf = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const read = readSync(fd, buf, got, len - got, c.bytes + got);
      if (read === 0) break;
      got += read;
    }
    // 只吃以换行收尾的完整行；末尾半行留给 appendLocked 的 tail().partial 判断，缓存不越过它。
    let start = 0;
    let lastNl = -1;
    for (let i = 0; i < got; i += 1) {
      if (buf[i] !== NL) continue;
      let ev = null;
      try { ev = JSON.parse(buf.subarray(start, i).toString('utf8')); } catch { ev = null; }
      if (isPlainObject(ev) && typeof ev.id === 'string' && ev.id !== '') c.ids.add(ev.id);
      start = i + 1;
      lastNl = i;
    }
    if (lastNl >= 0) c.bytes += lastNl + 1;
  } finally {
    closeSync(fd);
  }
}

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** 自哈希：把 body_hash 并进同一份「除 body / self_hash 之外的全部字段」再 canonicalize 一次。 */
function selfHashOf(event, bodyHash) {
  const payload = { ...event, body_hash: bodyHash };
  delete payload.body;
  delete payload.self_hash;
  return sha256(canonicalize(payload));
}

/** 从文件尾部按块读末条完整行（不做全量读取）。text 为 null = 连一条完整行都没有。 */
function readTailLine(fd, size) {
  let from = size;
  let buf = Buffer.alloc(0);
  for (;;) {
    const len = Math.min(TAIL_CHUNK, from);
    from -= len;
    const chunk = Buffer.allocUnsafe(len);
    let got = 0;
    while (got < len) {
      const read = readSync(fd, chunk, got, len - got, from + got);
      if (read === 0) break;
      got += read;
    }
    buf = Buffer.concat([chunk.subarray(0, got), buf]);
    const endsWithNewline = buf.length > 0 && buf[buf.length - 1] === NL;
    // 末条完整行到哪结束：以换行收尾就是最后一个字节，否则是最后一个换行之前。
    const lineEnd = endsWithNewline ? buf.length - 1 : buf.lastIndexOf(NL);
    if (lineEnd < 0) {
      if (from === 0) return { text: null, partial: true };
      continue; // 末尾那半行还没跨过去，往前扩
    }
    let start = -1;
    for (let i = lineEnd - 1; i >= 0; i -= 1) if (buf[i] === NL) { start = i; break; }
    if (start < 0 && from > 0) continue; // 行首还没读到，往前扩
    return { text: buf.subarray(start + 1, lineEnd).toString('utf8'), partial: !endsWithNewline };
  }
}

/** 顺读整个文件，逐行吐出（按字节切 `\n`，多字节字符不会被块边界切断）。 */
function* iterateLines(fd) {
  const chunk = Buffer.allocUnsafe(FILE_CHUNK);
  let rest = Buffer.alloc(0);
  for (;;) {
    const read = readSync(fd, chunk, 0, chunk.length, null);
    if (read === 0) break;
    rest = Buffer.concat([rest, chunk.subarray(0, read)]);
    let start = 0;
    for (let i = 0; i < rest.length; i += 1) {
      if (rest[i] !== NL) continue;
      yield { text: rest.subarray(start, i).toString('utf8'), complete: true };
      start = i + 1;
    }
    rest = rest.subarray(start);
  }
  if (rest.length > 0) yield { text: rest.toString('utf8'), complete: false };
}

/** 打开一个账本（同步 API，调用方自己保证 `file` 是绝对路径）。文件不存在就先当空账本。
 *  `lockOptions` 可选：只给 append 的跨进程锁调参 / 测试注入（timeoutMs / pollMs / staleMs / now / isPidAlive…），默认全走默认值。
 *  `migrationGuard` 可选（M3 写保护接线）：缺省 → 读 dirname(file)/migration-state.json，文件不存在则照旧可写；存在则只有 verified+selfCheckPassed===true 放行。
 *    传 false 关闭（迁移器自己的候选写入）；传函数则以其返回 {ok,why,phase} 为准（可注入）。读账本不受影响，只在 append 前拦。
 *  `migrationStateFs` 可选（仅测试注入）：verified 新账 append 时回写 newEventsCount 所用的 fs 实现；缺省用 migrationGuard 对象里的 fsImpl，再缺省用真实 fs。
 *  M3 运行时回写（newEventsCount）：写闸放行且 enforced===true、phase==='verified' 时，append 在持锁内、事件落盘【前】先原子 +1（write-ahead）：
 *    - state 文件不存在（未迁移）→ enforced===false，一个字节都不写 state（无状态文件路径零额外开销）；
 *    - 递增失败 → fail-closed：抛 E_LEDGER_APPEND（context.why='migration-count-sync-failed'），事件一字节不写；
 *    - 事件写入失败 → 回退刚加的计数（best-effort）；回退失败或进程在两步之间崩溃 → 计数只会偏高（保守：禁回滚只能前滚），绝不会偏低；
 *    - 事件账本本身不加任何字段；append 的返回/错误语义除上面新增的拒写原因外不变。 */
export function openLedger({ file, lockOptions, migrationGuard, migrationStateFs, lifecyclePermit = false } = {}) {
  if (typeof file !== 'string' || file === '') fail('E_BAD_ARGUMENT', 'openLedger：file 必须是账本文件的路径');
  const lockOpts = lockOptions !== null && typeof lockOptions === 'object' ? lockOptions : {};
  /** 写闸结果；永不抛（异常 → 拒写）。 */
  function guardResult() {
    try {
      if (migrationGuard === false) return { ok: true, enforced: false, phase: null, why: null };
      if (typeof migrationGuard === 'function') {
        const r = migrationGuard(file);
        if (r !== null && typeof r === 'object' && r.ok === true) return r;
        return { ok: false, why: r && typeof r.why === 'string' ? r.why : 'write-protected', phase: r && r.phase !== undefined ? r.phase : null };
      }
      const opts = migrationGuard === undefined || migrationGuard === null || migrationGuard === true ? {} : migrationGuard;
      const r = migrationWriteGate(file, opts);
      return r && typeof r === 'object' ? r : { ok: false, why: 'gate-failed', phase: null };
    } catch { return { ok: false, why: 'gate-failed', phase: null }; }
  }

  /** verified 新账要回写的状态文件路径：显式 {stateFile} 优先，否则同目录约定；注入函数/false 时不回写。 */
  function counterStateFile() {
    if (migrationGuard === false || typeof migrationGuard === 'function') return null;
    if (migrationGuard !== null && typeof migrationGuard === 'object' && typeof migrationGuard.stateFile === 'string') return migrationGuard.stateFile;
    return join(dirname(file), STATE_FILE);
  }

  /** 计数回写用 fs：测试注入 > 写闸 opts.fsImpl > undefined（bump 内部用真实 fs）。 */
  function counterFs() {
    if (migrationStateFs && typeof migrationStateFs === 'object') return migrationStateFs;
    if (migrationGuard !== null && typeof migrationGuard === 'object' && migrationGuard.fsImpl && typeof migrationGuard.fsImpl === 'object') return migrationGuard.fsImpl;
    return undefined;
  }

  /** 末条：文件不存在 / 正常 / 末行不完整（partial，绝不改文件）。 */
  function tail() {
    let fd;
    try {
      fd = openSync(file, 'r');
    } catch (cause) {
      if (cause?.code === 'ENOENT') return { exists: false, seq: 0, self_hash: null, bytes: 0, partial: false };
      fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
    }
    try {
      const { size } = fstatSync(fd);
      if (size === 0) return { exists: true, seq: 0, self_hash: null, bytes: 0, partial: false };
      const { text, partial } = readTailLine(fd, size);
      let last = null;
      try { last = text === null ? null : JSON.parse(text); } catch { last = null; }
      // 末行不是一条带 seq 的事件，跟写坏一样算不完整：append 必须拒写。
      if (!isPlainObject(last) || !Number.isInteger(last.seq) || last.seq < 1) {
        return { exists: true, seq: 0, self_hash: null, bytes: size, partial: true };
      }
      // 末条 self_hash 不是非空字符串 = 链头坏了：跟末行半截一样算不完整，append 必须拒写（否则下一条 prev_hash 会续出断点）。
      const selfHash = typeof last.self_hash === 'string' && last.self_hash !== '' ? last.self_hash : null;
      return { exists: true, seq: last.seq, self_hash: selfHash, bytes: size, partial: partial || selfHash === null };
    } finally {
      closeSync(fd);
    }
  }

  /** 一条事件 = 一次 open/write/fsync/close。写不进去只报错，不写半行、不重试第二条。 */
  function writeLine(line) {
    let fd;
    try {
      fd = openSync(file, 'a');
      if (writeSync(fd, line) !== Buffer.byteLength(line)) fail('E_LEDGER_APPEND', '写入字节数对不上（短写），账本可能留了半行');
      fsyncSync(fd);
    } catch (cause) {
      fail('E_LEDGER_APPEND', `账本写不进去：${file}`, { cause, context: { file } });
    } finally {
      // 已经 fsync 落盘，close 失败不算这条没写进去（否则调用方重试会写出第二条）。
      if (fd !== undefined) try { closeSync(fd); } catch { /* 忽略 */ }
    }
  }

  /** 追加一条：先拿跨进程锁（同进程持有可重入）→ appendLocked → 放锁。锁超时 / 锁 IO 错 → E_LEDGER_APPEND（可重试）；
   *  fn 里已有的 PerchError（E_BAD_ARGUMENT / E_LEDGER_PARSE / E_LEDGER_APPEND）原样往外抛。 */
  function append(input) {
    try {
      if (lifecyclePermit !== true && lifecycleFences.has(fenceKey(file))) {
        fail('E_LEDGER_APPEND', '账本当前暂停写入（lifecycle-busy）', { context: { why: 'lifecycle-busy' } });
      }
      return withLedgerAppendLock(file, () => appendLocked(input), lockOpts);
    } catch (cause) {
      if (isPerchError(cause)) throw cause;
      fail('E_LEDGER_APPEND', `账本写不进去：${file}`, { cause, context: { file } });
    }
  }

  /** 按事件 id 只写一次：与 append 同一把跨进程锁；锁内增量核对已有 id，已存在直接返回 null（不写盘、不消耗 seq、不动迁移计数）。
   *  给可能重复投递的入站路径（QQ 入站、DSH 会话捕获）用；id 必须是非空字符串。其它追加仍走 append。 */
  function appendUnique(input) {
    try {
      if (lifecyclePermit !== true && lifecycleFences.has(fenceKey(file))) {
        fail('E_LEDGER_APPEND', '账本当前暂停写入（lifecycle-busy）', { context: { why: 'lifecycle-busy' } });
      }
      if (!isPlainObject(input) || typeof input.id !== 'string' || input.id === '') {
        fail('E_BAD_ARGUMENT', 'appendUnique：事件 id 必须是非空字符串', { context: { field: 'id' } });
      }
      return withLedgerAppendLock(file, () => {
        const { key, c } = cacheFor(file);
        refreshIdCache(c, file);
        if (c.ids.has(input.id)) return null;
        const event = appendLocked(input);
        try {
          refreshIdCache(c, file);
          c.ids.add(event.id);
        } catch {
          idCaches.delete(key); // 缓存没跟上：下次重读，不影响已落盘的这条
        }
        return event;
      }, lockOpts);
    } catch (cause) {
      if (isPerchError(cause)) throw cause;
      fail('E_LEDGER_APPEND', `账本写不进去：${file}`, { cause, context: { file } });
    }
  }

  /** 锁内：makeEvent 补默认值并校验（body 非字符串在算哈希前就拒）→ 读末行补 seq/prev_hash/两个哈希 → 再校验 → 落盘。 */
  function appendLocked(input) {
    // M3：持锁后、读末行/写盘前过写闸；未通过一个字节都不写（不建文件、不消耗 seq）。
    const gate = guardResult();
    if (gate.ok !== true) {
      fail('E_LEDGER_APPEND', `迁移状态未通过自检（未 verified），新账暂不可写：${file}`, { context: { file, why: 'migration-write-protected', guard: gate.why ?? 'write-protected', phase: gate.phase ?? null } });
    }
    const last = tail();
    if (last.partial) fail('E_LEDGER_PARSE', `账本末行不完整，先修账本再写：${file}`, { context: { file } });
    const draft = makeEvent(input);
    const bodyHash = draft.body === '' ? draft.body_hash : sha256(draft.body); // 墓碑沿用调用方给的
    const event = { ...draft, seq: last.seq + 1, prev_hash: last.self_hash, body_hash: bodyHash };
    event.self_hash = selfHashOf(event, bodyHash);
    const { ok, problems } = validateEvent(event);
    if (!ok) {
      const { field, why } = problems[0];
      fail('E_BAD_ARGUMENT', `事件不合法（补哈希后）：${field} — ${why}`, { context: { field, why, problems } });
    }
    // M3 运行时回写：verified 新账在事件落盘前先把 newEventsCount 原子 +1（write-ahead；持账本追加锁内，同账本多进程串行）。
    let bump = null;
    if (gate.enforced === true && gate.phase === 'verified') {
      const stateFile = counterStateFile();
      bump = stateFile === null ? { ok: false, why: 'no-state-file' } : bumpNewEventsCount(stateFile, counterFs());
      if (bump.ok !== true) {
        fail('E_LEDGER_APPEND', `迁移状态 newEventsCount 回写失败，新账暂不可写：${file}`, { context: { file, why: 'migration-count-sync-failed', guard: bump.why ?? 'count-write-failed', phase: gate.phase } });
      }
    }
    try {
      writeLine(`${canonicalize(event)}\n`);
    } catch (cause) {
      // 账本没写成：回退刚加的计数（失败只让计数偏高 = 更保守，不掩盖原始错误）。
      if (bump !== null && bump.ok === true) revertNewEventsCount(counterStateFile(), bump, counterFs());
      throw cause;
    }
    return event;
  }

  /** 从头逐行重算 body_hash / self_hash / prev_hash 链接。末行不完整记一条 problem，不抛。 */
  function verifyChain() {
    let fd;
    try {
      fd = openSync(file, 'r');
    } catch (cause) {
      if (cause?.code === 'ENOENT') return { ok: true, entries: 0, problems: [] };
      fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
    }
    const problems = [];
    let entries = 0;
    let prevSeq = 0;
    let prevSelf = null;
    try {
      for (const line of iterateLines(fd)) {
        if (!line.complete) {
          problems.push({ seq: prevSeq + 1, why: '末行没有以换行结尾（写到一半？）' });
          break;
        }
        let event = null;
        try { event = JSON.parse(line.text); } catch (cause) {
          problems.push({ seq: prevSeq + 1, why: `JSON 解析失败：${cause.message}` });
        }
        const whole = isPlainObject(event) && Number.isInteger(event.seq) && event.seq >= 1;
        const seq = whole ? event.seq : prevSeq + 1;
        if (!whole) {
          problems.push({ seq, why: '不是一条带 seq 的事件（空行 / 坏对象 / 坏 JSON）' });
          continue;
        }
        entries += 1;
        if (event.seq !== prevSeq + 1) problems.push({ seq, why: `seq 不连续（上一条是 ${prevSeq}）` });
        if (event.body === '') {
          if (typeof event.body_hash !== 'string' || event.body_hash === '') problems.push({ seq, why: '正文为空却丢了 body_hash' });
        } else if (typeof event.body !== 'string') problems.push({ seq, why: 'body 不是字符串' });
        else if (event.body_hash !== sha256(event.body)) problems.push({ seq, why: 'body_hash 与正文对不上' });
        if (event.self_hash !== selfHashOf(event, event.body_hash)) problems.push({ seq, why: 'self_hash 与重算结果对不上' });
        if (event.prev_hash !== prevSelf) problems.push({ seq, why: 'prev_hash 与上一条 self_hash 对不上' });
        prevSeq = event.seq;
        prevSelf = typeof event.self_hash === 'string' ? event.self_hash : null;
      }
    } finally {
      closeSync(fd);
    }
    const report = { ok: problems.length === 0, entries, problems };
    // 不可枚举：不改 verifyChain 的对外返回形状（既有 deepEqual 断言），只供 anchor.verifyLedger 绑定「本次校验过的末条哈希」
    Object.defineProperty(report, 'verifiedTail', { value: entries > 0 && prevSelf !== null ? { seq: prevSeq, root_hash: prevSelf } : null, enumerable: false });
    return report;
  }

  return Object.freeze({ file, append, appendUnique, tail, verifyChain });
}
