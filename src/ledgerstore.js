/** 集成层 · 账本/秘密/索引/备份/删除/修复（core-193，§7 + B08/H11-H13/B12）。零依赖；同步原语永不抛，
 * appendEventHardened 的 Promise 只 resolve `{ok,...}`。账本只追加；锁只罩读末行+append。 */
import fs from 'node:fs'; import path from 'node:path'; import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { openLedger } from './ledger.js'; import { validateEvent } from './event.js'; import { pathsFor } from './home.js'; import { withLedgerLock } from './storelock.js';
const isStr = (v) => typeof v === 'string' && v.length > 0; const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v); const fsOf = (f) => (f && typeof f === 'object' ? f : fs);
function isoOf(now) { const raw = typeof now === 'function' ? now() : now; const d = raw instanceof Date ? raw : new Date(raw === undefined ? Date.now() : raw); return d.toISOString(); }
const stampOf = (iso) => iso.replace(/[:.]/g, '-');
/** 锁内：读末行（半行/坏 JSON/坏链头拒写）→ validateEvent → openLedger.append（内含 fsync）。 */
export async function appendEventHardened(opts) {
  try {
    const { file, event, lockFile, timeoutMs, now, fsImpl } = isObj(opts) ? opts : {};
    if (!isStr(file)) return { ok: false, why: 'bad-args' };
    const fsi = fsOf(fsImpl);
    const r = await withLedgerLock(lockFile ?? `${file}.lock`, () => {
      let raw = null; try { raw = fsi.readFileSync(file, 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io', error: e }; }
      if (raw !== null && raw !== '') {
        if (!raw.endsWith('\n')) return { ok: false, why: 'ledger-corrupt' };
        let last = null; try { last = JSON.parse(raw.slice(0, -1).split('\n').pop()); } catch { /* 坏 JSON */ }
        if (!isObj(last) || !Number.isInteger(last.seq) || last.seq < 1 || !isStr(last.self_hash)) return { ok: false, why: 'ledger-corrupt' };
      }
      const v = validateEvent(event); if (!v.ok) return { ok: false, why: 'bad-args', problems: v.problems };
      try { return { ok: true, event: openLedger({ file }).append(event) }; } // ledger.js writeLine 已 write+fsync，无需再补
      catch (e) { return e?.code === 'E_LEDGER_PARSE' ? { ok: false, why: 'ledger-corrupt' } : e?.code === 'E_BAD_ARGUMENT' ? { ok: false, why: 'bad-args' } : { ok: false, why: 'io', error: e }; }
    }, { timeoutMs, now, fsImpl });
    if (!r.ok) return { ok: false, why: r.why === 'busy' || r.why === 'bad-args' ? r.why : 'io', ...(r.error ? { error: r.error } : {}) };
    return r.value;
  } catch (error) { return { ok: false, why: 'io', error }; }
}
const keyOf = (key) => (Buffer.isBuffer(key) && key.length === 32 ? key : typeof key === 'string' && /^[0-9a-fA-F]{64}$/.test(key) ? Buffer.from(key, 'hex') : null);
/** AES-256-GCM → `{v:1, iv, tag, data}`（全 base64）；key 无效/数据不可序列化 → null。 */
export function sealSecrets(a = {}) {
  try {
    const { data, key } = isObj(a) ? a : {}; const k = keyOf(key); if (!k) return null;
    const text = JSON.stringify(data); if (typeof text !== 'string') return null;
    const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', k, iv);
    const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]).toString('base64'); const tag = c.getAuthTag().toString('base64');
    return { v: 1, iv: iv.toString('base64'), tag, data: ct };
  } catch { return null; }
}
/** 解密对象；错 key/坏 blob → null（永不抛）。 */
export function openSecrets(a = {}) {
  try {
    const { blob, key } = isObj(a) ? a : {}; const k = keyOf(key); if (!k) return null;
    const b = typeof blob === 'string' ? JSON.parse(blob) : blob;
    if (!isObj(b) || b.v !== 1 || !isStr(b.iv) || !isStr(b.tag) || typeof b.data !== 'string') return null;
    const iv = Buffer.from(b.iv, 'base64'); const tag = Buffer.from(b.tag, 'base64');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const d = createDecipheriv('aes-256-gcm', k, iv); d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(Buffer.from(b.data, 'base64')), d.final()]).toString('utf8'));
  } catch { return null; }
}
/** 0600 原子写（tmp+rename）；key 缺 → no-key 且不落任何盘（不写明文）。 */
export function writeSecretsFile(a = {}) {
  const { file, data, key, fsImpl } = isObj(a) ? a : {}; const fsi = fsOf(fsImpl); let tmp = null;
  try {
    if (!isStr(file)) return { ok: false, why: 'bad-args' };
    if (key === undefined || key === null || key === '') return { ok: false, why: 'no-key' };
    const blob = sealSecrets({ data, key }); if (!blob) return { ok: false, why: 'bad-args' };
    fsi.mkdirSync(path.dirname(file), { recursive: true });
    tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    fsi.writeFileSync(tmp, JSON.stringify(blob), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try { fsi.chmodSync(tmp, 0o600); } catch { /* Windows 可忽略 */ }
    fsi.renameSync(tmp, file); tmp = null;
    return { ok: true, file };
  } catch (error) { if (tmp) { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } } return { ok: false, why: 'io', error }; }
}
/** 读回解密对象；不存在 → not-found，坏 blob/错 key → bad-secret；不建文件。 */
export function readSecretsFile(a = {}) {
  try {
    const { file, key, fsImpl } = isObj(a) ? a : {}; if (!isStr(file)) return { ok: false, why: 'bad-args' };
    let raw; try { raw = fsOf(fsImpl).readFileSync(file, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { ok: false, why: 'not-found' } : { ok: false, why: 'io', error: e }; }
    const data = openSecrets({ blob: raw, key });
    return data === null ? { ok: false, why: 'bad-secret' } : data;
  } catch (error) { return { ok: false, why: 'bad-secret', error }; }
}
export const secretsFile = (root) => path.join(String(root ?? ''), 'secrets.json');
const IDEM_SUFFIX = { 'speech-intent': 'intent', 'speech-suppressed': 'intent', 'delivery-attempt': 'attempt', 'delivery-result': 'result' };
/** 账本为真相重建幂等条目（fingerprint 未知 → null）。id 末个 `:` 后是 intent/attempt/result，前缀是 toolUseId（可含冒号）。 */
export function idemEntriesFromLedger(events) {
  const out = new Map(); if (!Array.isArray(events)) return [];
  for (const e of events) {
    if (!isObj(e) || !Object.prototype.hasOwnProperty.call(IDEM_SUFFIX, e.type) || !isStr(e.id)) continue;
    const i = e.id.lastIndexOf(':');
    if (i < 1 || e.id.slice(i + 1) !== IDEM_SUFFIX[e.type]) continue;
    const tu = e.id.slice(0, i); let ent = out.get(tu);
    if (!ent) { ent = { toolUseId: tu, fingerprint: null }; out.set(tu, ent); }
    if (e.type === 'speech-intent') { ent.state = 'processing'; ent.intentId = e.id; ent.eventId = e.id; }
    else if (e.type === 'speech-suppressed') { ent.state = 'done'; ent.eventId = e.id; ent.outcome = 'deferred_by_policy'; }
    else if (e.type === 'delivery-attempt') { ent.state = 'processing'; ent.eventId = e.id; delete ent.outcome; }
    else { ent.state = 'done'; ent.eventId = e.id; const b = typeof e.body === 'string' ? e.body : ''; ent.outcome = b.startsWith('outcome:') ? b.slice(8) : undefined; }
  }
  return [...out.values()];
}
/** 读账本（严格：半行/坏 JSON/坏对象 → ledger-corrupt）→ 账本条目为准 → 旧索引只补 fingerprint → 原子写回。
 * 写索引失败返回 `{ok:true, rebuilt:true, writeFailed:true}` 不拦；坏索引行丢弃。 */
export function rebuildIdemIndex(a = {}) {
  const { indexFile, ledgerFile, fsImpl } = isObj(a) ? a : {}; const fsi = fsOf(fsImpl);
  try {
    if (!isStr(indexFile) || !isStr(ledgerFile)) return { ok: false, why: 'bad-args' };
    const old = new Map();
    try {
      for (const line of fsi.readFileSync(indexFile, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { const e = JSON.parse(line); if (isObj(e) && isStr(e.toolUseId) && isStr(e.fingerprint)) old.set(e.toolUseId, e.fingerprint); } catch { /* 坏索引行丢弃 */ }
      }
    } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io', error: e }; }
    let raw = ''; try { raw = fsi.readFileSync(ledgerFile, 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io', error: e }; }
    const events = [];
    if (raw !== '') {
      if (!raw.endsWith('\n')) return { ok: false, why: 'ledger-corrupt' };
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        let ev = null; try { ev = JSON.parse(line); } catch { return { ok: false, why: 'ledger-corrupt' }; }
        if (!isObj(ev) || !Number.isInteger(ev.seq) || ev.seq < 1) return { ok: false, why: 'ledger-corrupt' };
        events.push(ev);
      }
    }
    const entries = idemEntriesFromLedger(events);
    for (const ent of entries) { const fp = old.get(ent.toolUseId); if (fp !== undefined) ent.fingerprint = fp; }
    const text = entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
    let tmp = null;
    try {
      fsi.mkdirSync(path.dirname(indexFile), { recursive: true });
      tmp = `${indexFile}.tmp-${process.pid}-${randomUUID()}`;
      fsi.writeFileSync(tmp, text, 'utf8'); fsi.renameSync(tmp, indexFile); tmp = null;
    } catch (error) {
      if (tmp) { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } }
      return { ok: true, rebuilt: true, writeFailed: true, count: entries.length, error };
    }
    return { ok: true, rebuilt: true, count: entries.length };
  } catch (error) { return { ok: false, why: 'io', error }; }
}
/** 账本复制到 `<backups>/<ts>/events.jsonl`，滚动保留最近 keep 份；绝不复制 secrets。 */
export function backupRoll(a = {}) {
  const { root, now, keep = 3, fsImpl, backupDir } = isObj(a) ? a : {}; const fsi = fsOf(fsImpl);
  try {
    if (!isStr(root) || !Number.isInteger(keep) || keep < 1) return { ok: false, why: 'bad-args' };
    const paths = pathsFor(root); const bRoot = isStr(backupDir) ? backupDir : paths.backups;
    const buf = fsi.readFileSync(paths.events); const base = stampOf(isoOf(now));
    fsi.mkdirSync(bRoot, { recursive: true });
    let max = -1; for (const d of fsi.readdirSync(bRoot, { withFileTypes: true })) { if (!d.isDirectory()) continue; const n = d.name === base ? 0 : d.name.startsWith(`${base}-`) ? Number(d.name.slice(base.length + 1)) : NaN; if (Number.isInteger(n) && n > max) max = n; }
    const name = max < 0 ? base : `${base}-${String(max + 1).padStart(6, '0')}`; // 同毫秒定宽递增（按现有最大序号续，而不是找第一个空位）
    const dir = path.join(bRoot, name); fsi.mkdirSync(dir); fsi.writeFileSync(path.join(dir, 'events.jsonl'), buf);
    const dirs = fsi.readdirSync(bRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
    const kept = dirs.slice(0, keep).map((d) => path.join(bRoot, d)); const pruned = dirs.slice(keep).map((d) => path.join(bRoot, d));
    for (const p of pruned) fsi.rmSync(p, { recursive: true, force: true });
    return { ok: true, backups: kept, pruned, backup: dir };
  } catch (error) { return { ok: false, why: 'io', error }; }
}
/** 完全删除（B12）：先停（stopped===true）才删；只删 root 内；宿主三项列 unverified 不承诺。 */
export function fullDelete(a = {}) {
  if (!isObj(a)) return { ok: false, why: 'bad-args' }; const { root, stopped, fsImpl } = a; const fsi = fsOf(fsImpl);
  if (stopped !== true) return { ok: false, why: 'not-stopped' };
  if (!isStr(root)) return { ok: false, why: 'bad-args' };
  const deleted = []; const unverified = ['host-attachments', 'host-sessions', 'archives'];
  try {
    const base = path.resolve(root); const paths = pathsFor(base);
    const targets = [paths.ledger, paths.derived, paths.media, paths.workspace, paths.logs, paths.backups,
      path.join(base, 'keys'), path.join(base, 'audit'), path.join(base, 'secrets.json')];
    let names = []; try { names = fsi.readdirSync(base); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
    for (const n of names) {
      if (/^(view-records|view-log|install-id|monthly-active|secrets\.json|events\.jsonl\.idem\.jsonl|idem)/.test(n) || /\.idem\.jsonl$/.test(n)) targets.push(path.join(base, n));
    }
    const seen = new Set();
    for (const t of targets) {
      const p = path.resolve(t); if (seen.has(p) || p === base) continue;
      const rel = path.relative(base, p);
      if (path.isAbsolute(rel) || rel === '..' || rel.startsWith(`..${path.sep}`)) continue; // 不删 root 外
      seen.add(p); let exists = true; try { fsi.lstatSync(p); } catch { exists = false; }
      if (!exists) continue;
      try { fsi.rmSync(p, { recursive: true, force: true }); deleted.push(p); }
      catch (error) { return { ok: false, why: 'io', partial: true, deleted, error }; }
    }
    return { ok: true, deleted, unverified };
  } catch (error) { return { ok: false, why: 'io', partial: true, deleted, error }; }
}
/** 物理损坏专用修复通道（H13）：只写新链段 repairs/repair-<ts>.jsonl（首行链头 links_to）+ 审计；旧账本一字节不动。 */
export function repairLedger(a = {}) {
  const { file, reason, now, fsImpl, repairDir } = isObj(a) ? a : {}; const fsi = fsOf(fsImpl);
  try {
    if (!isStr(file) || typeof reason !== 'string' || reason.trim() === '') return { ok: false, why: 'bad-args' };
    let raw = ''; try { raw = fsi.readFileSync(file, 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io', error: e }; }
    let oldHead = null;
    for (const line of raw.split('\n')) { // 坏行跳过，取最后一条完整链头
      if (!line.trim()) continue;
      try { const ev = JSON.parse(line); if (isObj(ev) && isStr(ev.self_hash)) oldHead = ev.self_hash; } catch { /* 坏行 */ }
    }
    const at = isoOf(now); const dir = isStr(repairDir) ? repairDir : path.join(path.dirname(file), 'repairs');
    fsi.mkdirSync(dir, { recursive: true });
    const base = `repair-${stampOf(at)}`; let suffix = '';
    for (let n = 0; fsi.existsSync(path.join(dir, `${base}${suffix}.jsonl`)) || fsi.existsSync(path.join(dir, `${base}${suffix}.audit.json`)); n += 1) suffix = `-${String(n + 1).padStart(6, '0')}`;
    const segmentPath = path.join(dir, `${base}${suffix}.jsonl`); const auditPath = path.join(dir, `${base}${suffix}.audit.json`);
    const header = { type: 'chain-repair', reason, links_to: oldHead, at, source_file: file };
    const audit = { reason, at, source_file: file, new_segment: segmentPath, old_head: oldHead, repaired_by: 'store' };
    fsi.writeFileSync(segmentPath, `${JSON.stringify(header)}\n`, { encoding: 'utf8', flag: 'wx' });
    try { fsi.writeFileSync(auditPath, JSON.stringify(audit), { encoding: 'utf8', flag: 'wx' }); }
    catch (error) { try { fsi.unlinkSync(segmentPath); } catch { /* 忽略 */ } throw error; }
    return { ok: true, segmentPath, auditPath, plan: { links_to: oldHead, at, reason, source_file: file, new_segment: segmentPath } };
  } catch (error) { return { ok: false, why: 'io', error }; }
}
