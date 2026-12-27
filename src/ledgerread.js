/**
 * T-105 v2 · 对话相关的共享账本读取（spec-ledger-latency@2）。
 *
 * 与 snapshot.readEvents 语义逐条一致（文件不存在 = []；跳空行；坏 JSON / 不是带 seq 的事件 →
 * E_LEDGER_PARSE），只是多了一层按账本版本判鲜的内存读缓存：
 * - 命中（size + mtimeMs + ino + 首尾 256 字节指纹都对上）→ 直接返回浅拷贝，不重读不重解析；
 * - 纯追加（旧缓存以换行收尾、文件变大、同 inode）→ 只读新增字节并解析并入；
 * - 失配 / 截短 / 同大小改写 / 损坏 / partial → 回退整本 readEvents 的原口径（保留原错误）。
 * 缓存只驻内存（LRU 8），可从账本重算，不是第二份真相；返回数组是独立浅拷贝。
 *
 * 2026-12-26 接入：换房携带提示（rotationprompt）、perch_recall / 写工具 contextOf（toolnotes）、
 * 写日记/说话/写判断的 taint 依赖（capture）、reflect、toolsay、roomlate、roomwire、lookintake。
 * plugin 级的 cachedReadEvents（v2 复审后其 miss 也调用本模块）与 l2EventsOf / affectEventsOf 的冷调仍用 snapshot.readEvents
 * （后两者有各自 tail 缓存 + 增量；A5 读缓存测试的追加期望按 v2 改为 ledgerread 增量断言）。
 */
import fs from 'node:fs';
import { fail } from './errors.js';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const READ_EVENTS_FILE_CACHE_MAX = 8;
const readEventsFileCache = new Map();
const readEventsFileStats = { hits: 0, fullReads: 0, appendReads: 0, bytesAppended: 0 };

/** 清理读缓存（测试/卸载用）：给 file 只清该文件；不给清全部；永不抛。 */
export function clearReadEventsFileCache(file) {
  try {
    if (typeof file === 'string' && file !== '') readEventsFileCache.delete(file);
    else if (file === undefined) readEventsFileCache.clear();
  } catch { /* 清理不抛 */ }
}

/** 只读观测（测试/基准用）：读缓存有界性与命中/读盘计数。 */
export function readEventsFileCacheStats() {
  let entries = 0;
  for (const e of readEventsFileCache.values()) entries += e.events.length;
  return { size: readEventsFileCache.size, max: READ_EVENTS_FILE_CACHE_MAX, entries, ...readEventsFileStats };
}

function readEventsFileEdges(file, size) {
  const n = Math.min(256, size);
  const h = Buffer.alloc(n);
  const t = Buffer.alloc(n);
  const fd = fs.openSync(file, 'r');
  try {
    if (n > 0) {
      fs.readSync(fd, h, 0, n, 0);
      fs.readSync(fd, t, 0, n, size - n);
    }
  } finally { fs.closeSync(fd); }
  return { head: h.toString('latin1'), tail: t.toString('latin1') };
}

function rememberReadEventsFile(file, events, stat, endedNl) {
  let edges = { head: '', tail: '' };
  try { edges = readEventsFileEdges(file, stat.size); } catch { /* 拿不到边缘指纹就按时间戳/大小判鲜 */ }
  readEventsFileCache.delete(file);
  readEventsFileCache.set(file, { events, size: stat.size, mtimeMs: stat.mtimeMs, ino: stat.ino, endedNl, ...edges });
  while (readEventsFileCache.size > READ_EVENTS_FILE_CACHE_MAX) readEventsFileCache.delete(readEventsFileCache.keys().next().value);
}

function readEventsFileEdgesMatch(file, entry, size) {
  if (!entry || typeof entry.head !== 'string' || typeof entry.tail !== 'string') return false;
  try {
    const edges = readEventsFileEdges(file, size);
    return edges.head === entry.head && edges.tail === entry.tail;
  } catch { return false; }
}

/** 逐行读账本事件（语义同 snapshot.readEvents），带按账本版本的增量读缓存。 */
export function readEvents(file) {
  if (typeof file !== 'string' || file === '') fail('E_BAD_ARGUMENT', 'readEvents：file 必须是账本文件的路径', { context: { file: typeof file === 'string' ? file : null } });
  let stat;
  try { stat = fs.statSync(file); } catch (cause) {
    if (cause?.code === 'ENOENT') { readEventsFileCache.delete(file); return []; }
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  const cached = readEventsFileCache.get(file);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.ino === stat.ino) {
    if (readEventsFileEdgesMatch(file, cached, stat.size)) {
      readEventsFileStats.hits += 1;
      readEventsFileCache.delete(file); readEventsFileCache.set(file, cached);
      return cached.events.slice();
    }
  }
  // 纯追加不仅要求「变大 + 同 inode」：改文件变大（截断后重写更长的内容）时 inode 可能不变。
  // 所以先核对旧区间 [0,size) 的首尾 256B 指纹仍与缓存一致；不一致就整本重读。
  let sameOldEdges = false;
  if (cached && cached.endedNl === true && stat.size > cached.size && cached.ino === stat.ino) {
    try {
      const oldEdges = readEventsFileEdges(file, cached.size);
      sameOldEdges = oldEdges.head === cached.head && oldEdges.tail === cached.tail;
    } catch { sameOldEdges = false; }
  }
  // 纯追加：旧内容以换行收尾、旧区间指纹未变、文件变大才走增量；任何异常形状都回退下面原口径。
  if (sameOldEdges) {
    try {
      const from = cached.size;
      const len = stat.size - from;
      const buf = Buffer.allocUnsafe(len);
      const fd = fs.openSync(file, 'r');
      let got = 0;
      try {
        while (got < len) { const n = fs.readSync(fd, buf, got, len - got, from + got); if (n === 0) break; got += n; }
      } finally { fs.closeSync(fd); }
      if (got === len) {
        const text = buf.toString('utf8');
        if (text.endsWith('\n')) {
          const add = [];
          const lines = text.split('\n');
          let ok = true;
          for (const line of lines) {
            if (line.trim() === '') continue;
            let event;
            try { event = JSON.parse(line); } catch { ok = false; break; }
            if (!isPlainObject(event) || !Number.isInteger(event.seq) || event.seq < 1) { ok = false; break; }
            add.push(event);
          }
          if (ok) {
            const events = cached.events.concat(add);
            readEventsFileStats.appendReads += 1;
            readEventsFileStats.bytesAppended += len;
            rememberReadEventsFile(file, events, stat, true);
            return events.slice();
          }
        }
      }
    } catch { /* 回退整本读 */ }
  }
  let raw;
  let rawBytes = 0;
  try { const buf = fs.readFileSync(file); rawBytes = buf.length; raw = buf.toString('utf8'); } catch (cause) {
    if (cause?.code === 'ENOENT') { readEventsFileCache.delete(file); return []; }
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  const events = [];
  if (raw !== '') {
    const lines = raw.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      const text = lines[index];
      if (text.trim() === '') continue; // 空行（含文件末尾换行留下的空串）跳过
      let event;
      try { event = JSON.parse(text); } catch (cause) {
        fail('E_LEDGER_PARSE', `账本读不出来（${file}）：第 ${index + 1} 行 JSON 解析失败：${cause.message}`, { cause, context: { file } });
      }
      if (!isPlainObject(event) || !Number.isInteger(event.seq) || event.seq < 1) {
        fail('E_LEDGER_PARSE', `账本读不出来（${file}）：第 ${index + 1} 行不是带 seq 的事件`, { context: { file } });
      }
      events.push(event);
    }
  }
  readEventsFileStats.fullReads += 1;
  // 冷读期间若另一进程又追加，stat（读前）的 size 会小于这次实际读到的字节数；缓存大小必须取实际读到的字节数，
  // 否则下一次读会把已读过的尾部再增量一遍（出现重复事件）。mtime 取读后的 stat，size 用 rawBytes。
  let statAfter = stat;
  try { statAfter = fs.statSync(file); } catch { /* 用读前 stat */ }
  rememberReadEventsFile(file, events, { ...statAfter, size: rawBytes }, raw === '' || raw.endsWith('\n'));
  return events.slice();
}
