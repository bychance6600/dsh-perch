/**
 * 第 8 层 · 房间会话状态机 + scope→会话绑定（core-161）
 * 纯函数、零依赖、永不抛、不改入参、不读时钟。只向前迁移；绑定是 scope→会话；先建 → 再绑 → 最后归档。
 */
export const ROOM_STATES = Object.freeze(['provisioning', 'active', 'retiring', 'archived', 'purged']);
export const ROOM_ACTIONS = Object.freeze(['provision', 'activate', 'retire', 'archive', 'purge']);
export const TRANSITIONS = Object.freeze({
  'null->provisioning': 'provision',
  'provisioning->active': 'activate',
  'active->retiring': 'retire',
  'retiring->archived': 'archive',
  'archived->purged': 'purge',
});
export const ROOM_LATE_RULE = Object.freeze({
  active: 'accept',
  archived: 'accept-late',
  purged: 'reject',
  retiring: 'accept',
  provisioning: 'reject',
});
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
function isPlain(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
export function transitionRoom(state, action) {
  try {
    if (!(state === null || ROOM_STATES.includes(state)) || !ROOM_ACTIONS.includes(action)) {
      return { ok: false, next: null, reason: 'bad-input' };
    }
    if (state === 'provisioning' && action === 'provision') return { ok: true, next: 'provisioning', reason: null };
    const from = state === null ? 'null' : state;
    for (const key of Object.keys(TRANSITIONS)) {
      if (TRANSITIONS[key] !== action) continue;
      const [f, to] = key.split('->');
      if (f === from) return { ok: true, next: to, reason: null };
    }
    return { ok: false, next: state, reason: 'bad-transition' };
  } catch { return { ok: false, next: null, reason: 'bad-input' }; }
}
export function planRoomSwap(input) {
  try {
    if (!isPlain(input)) return { ok: false, steps: null, binding: null, reason: 'bad-input' };
    const scope = input.scope, newSessionId = input.newSessionId;
    const oldRaw = input.oldSessionId, reasonIn = input.reason;
    if (!isStr(scope)) return { ok: false, steps: null, binding: null, reason: 'bad-scope' };
    if (!isStr(newSessionId)) return { ok: false, steps: null, binding: null, reason: 'bad-session' };
    const oldSessionId = oldRaw === undefined ? null : oldRaw;
    if (!(oldSessionId === null || isStr(oldSessionId))) {
      return { ok: false, steps: null, binding: null, reason: 'bad-session' };
    }
    if (!(reasonIn === undefined || reasonIn === null || typeof reasonIn === 'string')) {
      return { ok: false, steps: null, binding: null, reason: 'bad-input' };
    }
    if (oldSessionId !== null && oldSessionId === newSessionId) {
      return { ok: false, steps: null, binding: null, reason: 'same-session' };
    }
    const steps = [
      { op: 'provision', sessionId: newSessionId, scope },
      { op: 'bind', scope, sessionId: newSessionId, cas: true },
    ];
    if (oldSessionId !== null) steps.push({ op: 'archive', sessionId: oldSessionId, afterBind: true });
    return { ok: true, steps, binding: { scope, sessionId: newSessionId }, reason: null };
  } catch { return { ok: false, steps: null, binding: null, reason: 'bad-input' }; }
}
export function roomTableCheck(rows) {
  try {
    if (!Array.isArray(rows)) return { ok: false, problems: null };
    const problems = [], activeByScope = new Set(), seenSessions = new Set();
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      if (!isPlain(row)) { problems.push({ index: i, why: 'bad-row' }); continue; }
      const state = row.state, scope = row.scope, sessionId = row.sessionId;
      if (!ROOM_STATES.includes(state)) { problems.push({ index: i, why: 'bad-state' }); continue; }
      if (!isStr(scope)) { problems.push({ index: i, why: 'bad-scope' }); continue; }
      if (!isStr(sessionId)) { problems.push({ index: i, why: 'bad-session' }); continue; }
      if (state === 'active') {
        if (activeByScope.has(scope)) problems.push({ index: i, why: 'second-active', scope });
        else activeByScope.add(scope);
      }
      if (seenSessions.has(sessionId)) problems.push({ index: i, why: 'duplicate-session' });
      else seenSessions.add(sessionId);
    }
    return { ok: problems.length === 0, problems };
  } catch { return { ok: false, problems: null }; }
}
const isEpoch = (v) => (typeof v === 'number' && Number.isFinite(v)) || isStr(v);
export function epochFence(input) {
  try {
    if (!isPlain(input)) return { ok: false, accept: false, reason: 'bad-input' };
    const cur = input.currentEpoch, req = input.requestEpoch, state = input.sessionState;
    if (!isEpoch(cur) || !isEpoch(req)) return { ok: false, accept: false, reason: 'bad-input' };
    if (!(state === 'active' || state === 'retiring')) return { ok: true, accept: false, reason: 'stale-session' };
    if (req !== cur) return { ok: true, accept: false, reason: 'epoch-mismatch' };
    return { ok: true, accept: true, reason: null };
  } catch { return { ok: false, accept: false, reason: 'bad-input' }; }
}
export function lateAppendVerdict(session) {
  try {
    if (!isPlain(session)) return { ok: false, allowed: false, late: false, reason: 'bad-input' };
    const state = session.state;
    if (state === 'active' || state === 'retiring') return { ok: true, allowed: true, late: false, reason: null };
    if (state === 'archived') return { ok: true, allowed: true, late: true, reason: null };
    if (state === 'purged') return { ok: true, allowed: false, late: false, reason: 'purged' };
    return { ok: true, allowed: false, late: false, reason: 'bad-state' };
  } catch { return { ok: false, allowed: false, late: false, reason: 'bad-input' }; }
}
export function scopeInboxKey(scope) { return isStr(scope) ? `inbox:${scope}` : null; }
export function buildRoomDebug(input) {
  try {
    if (!isPlain(input)) return { ok: false, record: null, reason: 'bad-input' };
    const rotationReason = input.rotationReason;
    if (!isStr(rotationReason)) return { ok: false, record: null, reason: 'bad-reason' };
    const raw = input.memoryBundle;
    if (!(raw === undefined || raw === null || Array.isArray(raw) || isPlain(raw) || typeof raw === 'string')) {
      return { ok: false, record: null, reason: 'bad-input' };
    }
    let memoryBundle = null;
    if (raw !== undefined && raw !== null) {
      try {
        const parsed = JSON.parse(JSON.stringify(raw));
        memoryBundle = parsed === undefined ? null : parsed;
      } catch { memoryBundle = null; }
    }
    const record = { rotationReason, memoryBundle, hasSnapshot: memoryBundle !== null };
    return { ok: true, record, reason: null };
  } catch { return { ok: false, record: null, reason: 'bad-input' }; }
}
