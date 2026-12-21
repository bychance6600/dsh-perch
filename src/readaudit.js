/**
 * 第 7 层后批 · 主动查阅私聊隔离审计（core-203）：独立文件 <root>/view-records.jsonl，不写账本、不进模型上下文；
 * record 仅 {at, filters{from,to,person,keyword}, resultCount}，绝不记正文/摘要/refs/原始事件 ID；保留 90 天；
 * 可查看、按 index 或全部删除；原子 tmp+rename 重写 0600、目录 0700；注入 fsImpl/now；永不抛。
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { filtersForAudit } from './ownerdm.js';
export const AUDIT_RETENTION_DAYS = 90;
export const AUDIT_FIELDS = Object.freeze(['at', 'filters', 'resultCount']);
const RETENTION_MS = AUDIT_RETENTION_DAYS * 86400000;
const isPlain = (v) => { try { if (v === null || typeof v !== 'object') return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const isFile = (v) => typeof v === 'string' && v !== '';
const fsFor = (f) => (f && typeof f === 'object' ? f : fs);
function msOf(v) {
  try {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const m = v instanceof Date ? v.getTime() : typeof v === 'string' && v.trim() !== '' ? Date.parse(v) : NaN;
    return Number.isFinite(m) ? m : null;
  } catch { return null; }
}
const nowMs = (now) => { try { const raw = typeof now === 'function' ? now() : now; const m = msOf(raw); if (m !== null) return m; } catch { /* 落默认 */ } return Date.now(); };
const linesOf = (raw) => { const ls = String(raw).split('\n'); if (ls[ls.length - 1] === '') ls.pop(); return ls; };
function writeAtomic(fsi, file, text) {
  let tmp = null;
  try {
    fsi.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    fsi.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try { if (typeof fsi.chmodSync === 'function') fsi.chmodSync(tmp, 0o600); } catch { /* Windows 可忽略 */ }
    fsi.renameSync(tmp, file); return true;
  } catch { if (tmp) { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } } return false; }
}
function parseRecord(line) {
  try {
    const v = JSON.parse(line);
    if (!isPlain(v) || Object.keys(v).length !== AUDIT_FIELDS.length || !AUDIT_FIELDS.every((k) => Object.prototype.hasOwnProperty.call(v, k))) return null;
    const ms = msOf(v.at);
    if (ms === null || !Number.isInteger(v.resultCount) || v.resultCount < 0 || !isPlain(v.filters)) return null;
    return { at: new Date(ms).toISOString(), filters: filtersForAudit(v.filters), resultCount: v.resultCount, ms };
  } catch { return null; }
}
/** 审计文件路径：`<root>/view-records.jsonl`。永不抛。 */
export function viewRecordsFile(root) {
  try { return join(String(root ?? ''), 'view-records.jsonl'); } catch { return ''; }
}
/** 追加一条审计：record 严格三键；at 归一 ISO；resultCount 非负整数；额外字段丢弃；失败 io。不抛。 */
export function appendOwnerReadAudit(args = {}) {
  try {
    if (!isPlain(args)) return { ok: false, why: 'bad-args' };
    const { file, at, filters, resultCount } = args;
    const ms = msOf(at);
    if (!isFile(file) || ms === null || !Number.isInteger(resultCount) || resultCount < 0) return { ok: false, why: 'bad-args' };
    const record = { at: new Date(ms).toISOString(), filters: filtersForAudit(filters), resultCount };
    const fsi = fsFor(args.fsImpl);
    try {
      fsi.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      fsi.appendFileSync(file, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
      try { if (typeof fsi.chmodSync === 'function') fsi.chmodSync(file, 0o600); } catch { /* Windows 可忽略 */ }
    } catch { return { ok: false, why: 'io' }; }
    return { ok: true, record };
  } catch { return { ok: false, why: 'bad-args' }; }
}

/** 读审计（只读不改文件）：坏行跳过；只回 90 天内；index 为原文件行索引；records {index, at, filters, resultCount}+total。 */
export function readOwnerReadAudit(args = {}) {
  try {
    if (!isPlain(args)) return { ok: false, why: 'bad-args' };
    const { file, fsImpl, now } = args;
    if (!isFile(file)) return { ok: false, why: 'bad-args' };
    const fsi = fsFor(fsImpl); const cutoff = nowMs(now) - RETENTION_MS; let raw;
    try { raw = fsi.readFileSync(file, 'utf8'); }
    catch (e) { return e && e.code === 'ENOENT' ? { ok: true, records: [], total: 0 } : { ok: false, why: 'io' }; }
    const lines = String(raw).split('\n'); const records = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() === '') continue;
      const r = parseRecord(lines[i]);
      if (r === null || r.ms < cutoff) continue;
      records.push({ index: i, at: r.at, filters: r.filters, resultCount: r.resultCount });
    }
    return { ok: true, records, total: records.length };
  } catch { return { ok: false, why: 'io' }; }
}

/** 清理超过 90 天与坏行：原子重写保留项，坏行计入 removed；文件不存在 kept 0 removed 0；写失败 io。不抛。 */
export function pruneOwnerReadAudit(args = {}) {
  try {
    if (!isPlain(args)) return { ok: false, why: 'bad-args' };
    const { file, now, fsImpl } = args;
    if (!isFile(file)) return { ok: false, why: 'bad-args' };
    const fsi = fsFor(fsImpl); const cutoff = nowMs(now) - RETENTION_MS; let raw;
    try { raw = fsi.readFileSync(file, 'utf8'); }
    catch (e) { return e && e.code === 'ENOENT' ? { ok: true, kept: 0, removed: 0 } : { ok: false, why: 'io' }; }
    const out = []; let removed = 0;
    for (const line of linesOf(raw)) {
      if (line.trim() === '') continue;
      const r = parseRecord(line);
      if (r === null || r.ms < cutoff) { removed += 1; continue; }
      out.push({ at: r.at, filters: r.filters, resultCount: r.resultCount });
    }
    const text = out.map((r) => JSON.stringify(r)).join('\n') + (out.length ? '\n' : '');
    if (!writeAtomic(fsi, file, text)) return { ok: false, why: 'io' };
    return { ok: true, kept: out.length, removed };
  } catch { return { ok: false, why: 'io' }; }
}

/** 删审计：all===true 清空（写空文件原子重写）；否则 indexes 非空整数数组按行 index 删、其余保序保留；越界忽略；不存在安全。不抛。 */
export function deleteOwnerReadAudit(args = {}) {
  try {
    if (!isPlain(args)) return { ok: false, why: 'bad-args' };
    const { file, indexes, all, fsImpl } = args;
    if (!isFile(file)) return { ok: false, why: 'bad-args' };
    let pick = null;
    if (all !== true) {
      if (!Array.isArray(indexes) || indexes.length === 0) return { ok: false, why: 'bad-args' };
      pick = new Set();
      for (const idx of indexes) { if (!Number.isInteger(idx)) return { ok: false, why: 'bad-args' }; pick.add(idx); }
    }
    const fsi = fsFor(fsImpl); let raw;
    try { raw = fsi.readFileSync(file, 'utf8'); }
    catch (e) { return e && e.code === 'ENOENT' ? { ok: true, removed: 0, kept: 0 } : { ok: false, why: 'io' }; }
    const lines = linesOf(raw); const keptLines = []; let removed = 0;
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() === '') continue;
      if (all === true || pick.has(i)) { removed += 1; continue; }
      keptLines.push(lines[i]);
    }
    const text = keptLines.map((l) => `${l}\n`).join('');
    if (!writeAtomic(fsi, file, text)) return { ok: false, why: 'io' };
    return { ok: true, removed, kept: keptLines.length };
  } catch { return { ok: false, why: 'io' }; }
}
