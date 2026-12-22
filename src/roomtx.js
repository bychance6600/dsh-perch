/** 集成层 · 房间事务（core-198，B09）：纯计划 + createRoomStore（<root>/rooms/rooms.json 原子写 + withLedgerLock + roomTableCheck）。永不抛、不改入参、Promise resolve。 */
import fs from 'node:fs'; import path from 'node:path';
import { roomTableCheck, transitionRoom, planRoomSwap, epochFence, lateAppendVerdict, scopeInboxKey } from './roomstate.js';
import { withLedgerLock } from './storelock.js';
export const ROOM_RECOVER_TIMEOUT_MS = 300000;
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } }; const str = (v) => typeof v === 'string' && v.trim() !== '';
const isEpoch = (v) => (typeof v === 'number' && Number.isFinite(v)) || str(v); const bad = (why = 'bad-args') => ({ ok: false, why });
const isoOf = (v) => { try { if (typeof v === 'function') v = v(); if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString(); if (typeof v === 'number' && Number.isFinite(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); } if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Date.parse(v))) return new Date(Date.parse(v)).toISOString(); } catch { /* 坏时间 */ } return null; };
const msOf = (v) => { const s = isoOf(v); return s === null ? NaN : Date.parse(s); };
const copyRows = (rows) => rows.map((r) => (isObj(r) ? { ...r } : r));
const sameEpoch = (a, b) => a === b || String(a) === String(b);
/** audience → 'group:<id>' | 'private:<id>' | null。 */
export function scopeOfAudience(a) { try { if (!isObj(a) || !str(a.id)) return null; return a.kind === 'group' ? `group:${a.id}` : a.kind === 'person' || a.kind === 'private' ? `private:${a.id}` : null; } catch { return null; } }
/** scope 无 active → bind；已有不同 active → occupied；同 sessionId → noop。 */
export function planBind(input) {
  try {
    const { rows, scope, sessionId, epoch } = input;
    if (!Array.isArray(rows) || !str(scope) || !str(sessionId) || !isEpoch(epoch)) return bad();
    if (!roomTableCheck(rows).ok) return bad('invariant');
    const active = rows.find((r) => isObj(r) && r.scope === scope && r.state === 'active');
    if (active) return active.sessionId === sessionId ? { ok: true, action: 'noop', row: { ...active } } : { ok: false, why: 'occupied', active: active.sessionId };
    const row = { scope, sessionId, state: 'active', epoch, updatedAt: isoOf(input.now) }, next = [...copyRows(rows), row];
    return roomTableCheck(next).ok ? { ok: true, action: 'bind', row, rows: next } : bad('invariant');
  } catch { return bad(); }
}
/** CAS 换房：active 必须 === fromSessionId；epoch 递增；from→retiring，to 经 provisioning→active。 */
export function planSwap(input) {
  try {
    const { rows, scope, fromSessionId, toSessionId, epoch } = input;
    if (!Array.isArray(rows) || !str(scope) || !str(fromSessionId) || !str(toSessionId) || !isEpoch(epoch) || fromSessionId === toSessionId) return bad();
    if (!roomTableCheck(rows).ok) return bad('invariant');
    const active = rows.find((r) => isObj(r) && r.scope === scope && r.state === 'active');
    if (!active || active.sessionId !== fromSessionId) return { ok: false, why: 'cas-conflict', active: active ? active.sessionId : null };
    const cur = active.epoch, newer = typeof cur === 'number' && typeof epoch === 'number' ? epoch > cur : cur === undefined || cur === null ? true : !sameEpoch(epoch, cur) && String(epoch) > String(cur);
    if (!newer || epochFence({ currentEpoch: epoch, requestEpoch: epoch, sessionState: active.state }).accept !== true) return { ok: false, why: 'stale-epoch', active: active.sessionId };
    const rs = planRoomSwap({ scope, oldSessionId: fromSessionId, newSessionId: toSessionId }); if (!rs.ok) return bad();
    const nowIso = isoOf(input.now), next = copyRows(rows), from = next.find((r) => r.sessionId === fromSessionId), retire = transitionRoom(from.state, 'retire');
    if (!retire.ok) return bad('invariant');
    from.state = retire.next; from.updatedAt = nowIso;
    let to = next.find((r) => r.sessionId === toSessionId);
    if (to) Object.assign(to, { scope, state: 'active', epoch, updatedAt: nowIso }); else { to = { scope, sessionId: toSessionId, state: 'active', epoch, updatedAt: nowIso }; next.push(to); }
    if (!roomTableCheck(next).ok) return bad('invariant');
    const steps = [
      { op: 'retire', scope, sessionId: fromSessionId, state: retire.next },
      { op: 'provision', scope, sessionId: toSessionId, state: transitionRoom(null, 'provision').next },
      { op: 'activate', scope, sessionId: toSessionId, state: transitionRoom('provisioning', 'activate').next },
    ];
    return { ok: true, steps, rows: next, binding: rs.binding };
  } catch { return bad(); }
}
/** 收件箱 `inbox:<scope>` 存数组，限长丢最旧。 */
export function planInboxAppend(input) {
  try {
    const inbox = input.inbox ?? {}, max = input.max === undefined ? 100 : input.max;
    if (!str(input.scope) || input.entry === undefined || !isObj(inbox) || !Number.isInteger(max) || max < 1) return bad();
    const key = scopeInboxKey(input.scope), old = Array.isArray(inbox[key]) ? inbox[key] : [];
    return { ok: true, inbox: { ...inbox, [key]: [...old, input.entry].slice(-max) }, appended: true };
  } catch { return bad(); }
}
/** 取出并清掉该 scope 的收件箱。 */
export function planInboxDrain(input) {
  try {
    const inbox = input.inbox ?? {};
    if (!str(input.scope) || !isObj(inbox)) return bad();
    const key = scopeInboxKey(input.scope), next = { ...inbox }, entries = Array.isArray(inbox[key]) ? inbox[key].slice() : [];
    delete next[key]; return { ok: true, entries, inbox: next };
  } catch { return bad(); }
}
/** 晚到追加：lateAppendVerdict 判状态、epochFence 判 epoch；允许 → append+mirror；过期 → stale-epoch；purged → 拒。 */
export function planLateAppend(input) {
  try {
    const { rows, scope, sessionId, epoch, message } = input;
    if (!Array.isArray(rows) || !str(scope) || !str(sessionId) || !isEpoch(epoch) || message === undefined) return bad();
    const row = rows.find((r) => isObj(r) && r.sessionId === sessionId && r.scope === scope); if (!row) return bad('no-session');
    const v = lateAppendVerdict(row); if (!v.ok) return bad();
    if (!v.allowed) return { ok: false, why: v.reason || 'rejected' };
    if (row.state === 'archived') { if (!sameEpoch(epoch, row.epoch)) return { ok: false, why: 'stale-epoch' }; }
    else { const f = epochFence({ currentEpoch: row.epoch, requestEpoch: epoch, sessionState: row.state }); if (f.accept !== true) return { ok: false, why: f.reason === 'stale-session' ? 'stale-session' : 'stale-epoch' }; }
    return { ok: true, append: true, mirror: { scope, sessionId, message, epoch: row.epoch, late: v.late === true } };
  } catch { return bad(); }
}
/** 超时未完成的 provisioning/retiring：无 active 的 provisioning → resume 成 active，其余归档；恢复后每 scope ≤1 active。 */
export function planRecover(input) {
  try {
    const { rows } = input, nowMs = msOf(input.now), timeoutMs = input.timeoutMs === undefined ? ROOM_RECOVER_TIMEOUT_MS : input.timeoutMs;
    if (!Array.isArray(rows) || !Number.isFinite(nowMs) || typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0 || !roomTableCheck(rows).ok) return bad();
    const next = copyRows(rows), recover = [], nowIso = isoOf(nowMs), expired = (r) => { const t = msOf(r.updatedAt); return !Number.isFinite(t) || nowMs - t > timeoutMs; };
    const active = new Set(next.filter((r) => r.state === 'active').map((r) => r.scope));
    for (const r of next) if (r.state === 'provisioning' && expired(r)) {
      if (!active.has(r.scope)) { r.state = 'active'; active.add(r.scope); recover.push({ scope: r.scope, sessionId: r.sessionId, action: 'resume' }); }
      else { r.state = 'retiring'; recover.push({ scope: r.scope, sessionId: r.sessionId, action: 'retire' }); }
      r.updatedAt = nowIso;
    }
    for (const r of next) if (r.state === 'retiring' && expired(r)) { r.state = 'archived'; recover.push({ scope: r.scope, sessionId: r.sessionId, action: 'retire' }); r.updatedAt = nowIso; }
    return roomTableCheck(next).ok ? { ok: true, recover, rows: next } : bad('invariant');
  } catch { return bad(); }
}
/** 写时索引：{[scope]: activeSessionId}。 */
export function indexRows(rows) { try { const idx = {}; if (Array.isArray(rows)) for (const r of rows) if (isObj(r) && r.state === 'active' && str(r.scope) && str(r.sessionId) && !(r.scope in idx)) idx[r.scope] = r.sessionId; return idx; } catch { return {}; } }
/** 房间存储：<root>/rooms/rooms.json（tmp+rename）+ withLedgerLock；坏文件/坏表 → io；违反唯一 active → invariant；返回 Promise resolve。 */
export function createRoomStore(options = {}) {
  const o = isObj(options) ? options : {}, fsi = o.fsImpl ?? fs, root = str(o.root) ? o.root : null;
  const dir = root ? path.join(root, 'rooms') : null, file = dir ? path.join(dir, 'rooms.json') : null;
  const lock = dir ? (str(o.lockFile) ? o.lockFile : path.join(dir, '.lock')) : null, timeoutMs = typeof o.timeoutMs === 'number' && Number.isFinite(o.timeoutMs) ? o.timeoutMs : 5000;
  let n = 0;
  const clock = () => { try { return isoOf(typeof o.now === 'function' ? o.now() : o.now ?? Date.now); } catch { return null; } };
  const load = () => {
    let raw; try { raw = fsi.readFileSync(file, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { ok: true, state: { rows: [], inbox: {} } } : { ok: false, why: 'io' }; }
    try { const j = JSON.parse(raw); return isObj(j) && Array.isArray(j.rows) && roomTableCheck(j.rows).ok ? { ok: true, state: { rows: j.rows, inbox: isObj(j.inbox) ? j.inbox : {} } } : { ok: false, why: 'io' }; } catch { return { ok: false, why: 'io' }; }
  };
  const mkdir = () => { try { if (!fsi.existsSync(dir)) fsi.mkdirSync(dir, { recursive: true }); return true; } catch { return false; } };
  const save = (state) => {
    if (!roomTableCheck(state.rows).ok) return { ok: false, why: 'invariant' };
    let tmp = null;
    try { if (!mkdir()) return { ok: false, why: 'io' }; tmp = `${file}.tmp-${process.pid}-${++n}`; fsi.writeFileSync(tmp, JSON.stringify({ version: 1, rows: state.rows, inbox: state.inbox }), 'utf8'); fsi.renameSync(tmp, file); return { ok: true }; }
    catch { try { if (tmp) fsi.unlinkSync(tmp); } catch { /* 忽略 */ } return { ok: false, why: 'io' }; }
  };
  const write = async (fn) => { if (root === null) return bad(); try { if (!mkdir()) return { ok: false, why: 'io' }; const r = await withLedgerLock(lock, fn, { timeoutMs }); return r.ok ? r.value : { ok: false, why: r.why ?? 'io' }; } catch { return { ok: false, why: 'io' }; } };
  const commit = (plan) => write(() => {
    const l = load(); if (!l.ok) return l;
    const p = plan(l.state); if (!p.ok) return p;
    if (p.rows !== undefined || p.inbox !== undefined) { const s = save({ rows: p.rows ?? l.state.rows, inbox: p.inbox ?? l.state.inbox }); if (!s.ok) return s; }
    const { rows, inbox, ...rest } = p; return rest;
  });
  const table = () => { if (root === null) return []; try { const l = load(); return l.ok ? copyRows(l.state.rows) : []; } catch { return []; } };
  return {
    table, index() { return indexRows(table()); },
    bind(scope, sessionId, epoch) { return commit((st) => planBind({ rows: st.rows, scope, sessionId, epoch, now: clock() })); },
    swap(scope, fromSessionId, toSessionId, epoch) { return commit((st) => planSwap({ rows: st.rows, scope, fromSessionId, toSessionId, epoch, now: clock() })); },
    appendInbox(scope, entry) { return commit((st) => planInboxAppend({ inbox: st.inbox, scope, entry })); },
    peekInbox(scope, sessionId) {
      const l = load();
      if (!l.ok || indexRows(l.state.rows)[scope] !== sessionId) return [];
      const rows = l.state.inbox[scopeInboxKey(scope)];
      return Array.isArray(rows) ? rows : [];
    },
    acknowledgeInbox(scope, sessionId, ids) { return commit((st) => {
      if (indexRows(st.rows)[scope] !== sessionId || !Array.isArray(ids)) return bad('stale-session');
      const key = scopeInboxKey(scope), rows = st.inbox[key];
      if (!Array.isArray(rows)) return { ok: true };
      const seen = new Set(ids), left = rows.filter((r) => !seen.has(r?.message?.id));
      if (left.length === rows.length) return { ok: true };
      const inbox = { ...st.inbox };
      if (left.length) inbox[key] = left; else delete inbox[key];
      return { ok: true, inbox };
    }); },
    drainInbox(scope) { return commit((st) => planInboxDrain({ inbox: st.inbox, scope })); },
    lateAppend(a, b, c, d) { const inp = isObj(a) ? a : { scope: a, sessionId: b, epoch: c, message: d }; return commit((st) => { const p = planLateAppend({ rows: st.rows, scope: inp.scope, sessionId: inp.sessionId, epoch: inp.epoch, message: inp.message }); if (!p.ok) return p; const key = scopeInboxKey(p.mirror.scope); if (str(inp.message?.id) && st.inbox[key]?.some?.((entry) => entry?.message?.id === inp.message.id)) return { ...p, append: false }; const mi = planInboxAppend({ inbox: st.inbox, scope: p.mirror.scope, entry: p.mirror }); return mi.ok ? { ...p, inbox: mi.inbox } : mi; }); },
    recover() { return commit((st) => planRecover({ rows: st.rows, now: clock() })); },
  };
}
