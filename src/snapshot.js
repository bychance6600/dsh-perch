/**
 * 第 1 层 · 快照：加速层的缓存（图纸第 1 / 13 / 15 条）：从账本事件流算出来、写在 <root>/derived/snapshots/snapshot.json；
 * 不是真相、可重建，缺了 / 坏了 / 版本不对 / 过期都当没有——任何读路径都回到 JSONL 重算。
 * 快照标清它对应账本的哪一版（lastSeq + lastSelfHash），和账本末条对不上就是过期。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DERIVE_VERSION, derive } from './derive.js';
import { fail } from './errors.js';
import { pathsFor } from './home.js';
import { openLedger } from './ledger.js';

/** 快照格式版本：形状一改就升它（旧快照读不了就当没有，从账本重算）。 */
export const SNAPSHOT_VERSION = 1;
const SNAPSHOT_FILE_NAME = 'snapshot.json';
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** now() 给出的时间转成 ISO 串；给不出合法时间就拒（和 anchor / derive 同一口径）。 */
function nowIso(now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', 'buildSnapshot：now() 没给出时间，快照的 createdAt 补不出来', { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', 'buildSnapshot：now() 给出的不是能用的时间');
  return time.toISOString();
}

/** 快照文件路径：<root>/derived/snapshots/snapshot.json。 */
export function snapshotFile(root) {
  return path.join(pathsFor(root).snapshots, SNAPSHOT_FILE_NAME);
}

/** 逐行读账本事件（文件不存在 = 空数组；跳空行；坏 JSON / 不是带 seq 的事件 → E_LEDGER_PARSE）。 */
export function readEvents(file) {
  if (typeof file !== 'string' || file === '') fail('E_BAD_ARGUMENT', 'readEvents：file 必须是账本文件的路径', { context: { file: typeof file === 'string' ? file : null } });
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (cause) {
    if (cause?.code === 'ENOENT') return [];
    fail('E_LEDGER_PARSE', `账本打不开：${file}`, { cause, context: { file } });
  }
  if (raw === '') return [];
  const events = [];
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
  return events;
}

/**
 * 从事件数组算一份快照（纯函数、确定性，除 createdAt 来自 now()）：不改入参。
 * lastSeq / lastSelfHash 取数组最后一条的 seq / self_hash（空数组 → null）；projection = derive(events)。
 */
export function buildSnapshot(events, { now = () => new Date() } = {}) {
  if (!Array.isArray(events)) fail('E_BAD_ARGUMENT', 'buildSnapshot：events 必须是事件数组');
  const last = events.length === 0 ? null : events[events.length - 1];
  return {
    snapshotVersion: SNAPSHOT_VERSION, createdAt: nowIso(now), entries: events.length,
    lastSeq: last?.seq ?? null, lastSelfHash: last?.self_hash ?? null, projection: derive(events),
  };
}

/** 原子写快照文件：同目录 <file>.tmp-<pid> → fsync → rename；写不进抛 E_LEDGER_APPEND。 */
function persistSnapshot(dest, snapshot) {
  const tmp = `${dest}.tmp-${process.pid}`;
  const line = `${JSON.stringify(snapshot)}\n`;
  let fd;
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fd = fs.openSync(tmp, 'w');
    if (fs.writeSync(fd, line) !== Buffer.byteLength(line)) throw new Error('快照写入字节数对不上（短写）');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, dest);
  } catch (cause) {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* 忽略 */ }
    try { fs.unlinkSync(tmp); } catch { /* 清不掉也不盖住原始错误 */ }
    fail('E_LEDGER_APPEND', `快照写不进去：${dest}`, { cause, context: { file: dest } });
  }
}

/** 原子写快照：同目录 <file>.tmp-<pid> → fsync → rename；写不进抛 E_LEDGER_APPEND，返回快照对象。 */
export function writeSnapshot({ root, events, now = () => new Date() } = {}) {
  const snapshot = buildSnapshot(events, { now });
  persistSnapshot(snapshotFile(root), snapshot);
  return snapshot;
}

/** 快照字段校验：回 why 或 null（永不抛）。 */
function snapshotProblem(snapshot) {
  if (!isPlainObject(snapshot)) return '快照不是对象';
  if (snapshot.snapshotVersion !== SNAPSHOT_VERSION) return `快照版本不对：${String(snapshot.snapshotVersion)} ≠ 当前 ${SNAPSHOT_VERSION}`;
  if (typeof snapshot.createdAt !== 'string' || Number.isNaN(Date.parse(snapshot.createdAt))) return '快照的 createdAt 不是合法时间';
  if (!Number.isInteger(snapshot.entries) || snapshot.entries < 0) return '快照的 entries 必须是非负整数';
  if (!(snapshot.lastSeq === null || (Number.isInteger(snapshot.lastSeq) && snapshot.lastSeq >= 1))) return '快照的 lastSeq 必须是 null 或 ≥1 的整数';
  if (!(snapshot.lastSelfHash === null || (typeof snapshot.lastSelfHash === 'string' && snapshot.lastSelfHash !== ''))) return '快照的 lastSelfHash 必须是 null 或非空字符串';
  if (snapshot.entries === 0 && (snapshot.lastSeq !== null || snapshot.lastSelfHash !== null)) return '空快照的 lastSeq / lastSelfHash 必须都是 null';
  if (snapshot.entries > 0 && (snapshot.lastSeq === null || snapshot.lastSelfHash === null)) return '非空快照缺少 lastSeq / lastSelfHash';
  const projection = snapshot.projection;
  if (!isPlainObject(projection)) return '快照的 projection 不是对象';
  if (projection.version !== DERIVE_VERSION) return `快照的投影版本不对：${String(projection.version)} ≠ 当前 ${DERIVE_VERSION}`;
  for (const key of ['live', 'stale', 'problems']) if (!Array.isArray(projection[key])) return `快照的 projection.${key} 不是数组`;
  return null;
}

/**
 * 读快照：{ ok:true, snapshot } 或 { ok:false, reason }，永不抛。
 * 文件不存在 / 读不出来 / 坏 JSON / 字段不合法 / 版本不对 → ok:false。
 */
export function readSnapshot({ root } = {}) {
  let file;
  try { file = snapshotFile(root); } catch (cause) { return { ok: false, reason: `快照路径算不出来：${cause?.message ?? String(cause)}` }; }
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (cause) {
    if (cause?.code === 'ENOENT') return { ok: false, reason: `快照不存在：${file}` };
    return { ok: false, reason: `快照读不出来：${file}（${cause?.code ?? '未知错误'}）` };
  }
  let snapshot;
  try { snapshot = JSON.parse(raw); } catch (cause) { return { ok: false, reason: `快照不是合法 JSON：${file}（${cause?.message ?? String(cause)}）` }; }
  const why = snapshotProblem(snapshot);
  return why !== null ? { ok: false, reason: why } : { ok: true, snapshot };
}

/** 快照是否还对得上账本末条：lastSeq / lastSelfHash 与 tail.seq / tail.self_hash 严格相等；无效快照 false。 */
export function isSnapshotFresh(snapshot, tail) {
  if (!isPlainObject(snapshot) || snapshot.snapshotVersion !== SNAPSHOT_VERSION) return false;
  if (!isPlainObject(tail)) return false;
  if (!(snapshot.lastSeq === null || (Number.isInteger(snapshot.lastSeq) && snapshot.lastSeq >= 1))) return false;
  if (!(snapshot.lastSelfHash === null || (typeof snapshot.lastSelfHash === 'string' && snapshot.lastSelfHash !== ''))) return false;
  return snapshot.lastSeq === tail.seq && snapshot.lastSelfHash === tail.self_hash;
}

/**
 * 取可用快照：读快照 + 读账本末条；快照缺 / 坏 / 过期 → 从 readEvents(ledgerFile) 重算并写回（rebuilt:true）。
 * 账本读不出来 → 抛 E_LEDGER_PARSE（绝不拿坏账本重算、绝不写快照）。
 */
export function loadSnapshot({ root, ledgerFile, now = () => new Date() } = {}) {
  const paths = pathsFor(root);
  const file = ledgerFile === undefined ? paths.events : ledgerFile;
  if (typeof file !== 'string' || file === '') fail('E_BAD_ARGUMENT', 'loadSnapshot：ledgerFile 必须是账本文件的路径', { context: { file: typeof file === 'string' ? file : null } });
  const tail = openLedger({ file }).tail();
  if (tail.partial) fail('E_LEDGER_PARSE', `账本读不出来（${file}）：末行不完整`, { context: { file } });
  const loaded = readSnapshot({ root });
  if (loaded.ok && isSnapshotFresh(loaded.snapshot, tail)) return { fresh: true, snapshot: loaded.snapshot, rebuilt: false };
  const events = readEvents(file); // 坏行在这里抛 E_LEDGER_PARSE，之后才写快照
  const snapshot = buildSnapshot(events, { now });
  try { persistSnapshot(snapshotFile(root), snapshot); } catch { return { fresh: true, snapshot, rebuilt: true, writeFailed: true }; } // 缓存写不进去不拖垮账本
  return { fresh: true, snapshot, rebuilt: true };
}
