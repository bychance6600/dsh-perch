/**
 * M3 · 迁移状态机（方案 v4 §9）：终态、迁移锁（租约）、幂等相位、前滚/回滚资格。
 * 纯函数 + fsImpl 注入；永不抛；不改账本数据，只管迁移过程状态。
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

export const MIGRATION_PHASES = Object.freeze(['idle', 'preparing', 'committing', 'committed', 'verified', 'failed', 'rollback-done']);
/** 终态与可写性（方案 v4 §9：每态可写性与下次启动动作写死）。committed 只是「已切换、待启动自检」，自检通过进入 verified 才允许写入。 */
export const PHASE_RULES = Object.freeze({
  idle: { writable: false, next: 'preparing', desc: '未开始：旧账可用' },
  preparing: { writable: false, next: 'committing', desc: '候选新账生成中：旧账仍权威' },
  committing: { writable: false, next: 'committed', desc: '原子切换中：候选/正式/备份三态判定' },
  committed: { writable: false, next: 'verified', desc: '已切换：新账权威，启动自检通过前禁止写入（只读自检）' },
  verified: { writable: true, next: 'verified', desc: '自检通过：正式新账可写（有新增事件后禁回滚，只能前滚）' },
  failed: { writable: false, next: 'preparing', desc: '失败：保留旧账，可重试' },
  'rollback-done': { writable: false, next: 'preparing', desc: '已回滚：旧账权威' },
});

/** 是否允许写入新账：仅「已切换且启动自检通过」的 verified 相位（对象须带 selfCheckPassed===true）；其余一律拒写。永不抛。 */
export function isWritable(state) {
  try {
    if (!isObj(state) || state.phase !== 'verified' || state.selfCheckPassed !== true) return false;
    return PHASE_RULES[state.phase]?.writable === true;
  } catch { return false; }
}
/** 写保护闸（接线方在写入新账前调用）：非 verified 返回 {ok:false, why:'not-writable', phase}。永不抛。 */
export function assertWritable(state) {
  try {
    if (isWritable(state)) return { ok: true, why: null, phase: state.phase };
    return { ok: false, why: isObj(state) ? 'not-writable' : 'bad-state', phase: isObj(state) && isStr(state.phase) ? state.phase : null };
  } catch { return { ok: false, why: 'bad-state', phase: null }; }
}
/** 写入闸（兼容旧名）：同 assertWritable，失败 why 用 'write-protected'。永不抛。 */
export function guardWrite(state) {
  try {
    if (isWritable(state)) return { ok: true };
    const phase = isStr(state) ? state : isObj(state) && isStr(state.phase) ? state.phase : null;
    return { ok: false, why: 'write-protected', phase };
  } catch { return { ok: false, why: 'write-protected', phase: null }; }
}

/** 迁移状态文件默认名。 */
export const STATE_FILE = 'migration-state.json';

export function readPhase(stateFile, fsImpl) {
  try {
    if (!isNonEmpty(stateFile) || !fsImpl || typeof fsImpl.readFileSync !== 'function') return { ok: true, phase: 'idle', raw: null };
    if (!fsImpl.existsSync(stateFile)) return { ok: true, phase: 'idle', raw: null };
    const raw = fsImpl.readFileSync(stateFile, 'utf8');
    let o = null;
    try { o = JSON.parse(raw); } catch { return { ok: false, phase: 'failed', raw, why: 'state-corrupt' }; }
    if (!isObj(o) || !MIGRATION_PHASES.includes(o.phase)) return { ok: false, phase: 'failed', raw, why: 'state-bad-phase' };
    return { ok: true, phase: o.phase, raw: o };
  } catch { return { ok: false, phase: 'failed', raw: null, why: 'state-read-failed' }; }
}

/** 运行时写闸里的「旧账权威」相位（lead 2026-12-21 裁定）：这些相位旧账可用/重试/已回滚，写账本放行（不被自己的状态文件锁死）；新账写保护只针对切换中、已切换未自检。 */
export const OLD_AUTHORITATIVE_PHASES = Object.freeze(['idle', 'failed', 'rollback-done']);

/** 该状态是否「旧账权威」（运行时写闸放行写的相位）：idle/failed/rollback-done → true；其余（preparing/committing/committed/verified 等）→ false。永不抛。 */
export function isOldAuthoritativePhase(state) {
  try {
    const phase = isStr(state) ? state : isObj(state) && isStr(state.phase) ? state.phase : null;
    return OLD_AUTHORITATIVE_PHASES.includes(phase);
  } catch { return false; }
}
/**
 * M3 运行时写闸（账本 append 前调用）：这个目录若写了 migration-state.json——
 * - 旧账权威相位（idle / failed / rollback-done）→ 放行写 {ok:true, enforced:false, phase, why:'old-authoritative'}；
 * - 新账 verified 且 selfCheckPassed===true → 放行写 {ok:true, enforced:true, phase:'verified', why:null}；
 * - preparing / committing / committed（自检前）、verified 缺自检标志、坏文件、读失败 → 拒写（fail-closed）。
 * opts: { stateFile?, fsImpl?, enabled? }
 * - enabled===false / stateFile===null → {ok:true, enforced:false, phase:null, why:null}（显式关闭：迁移器自己的候选写入、测试）
 * - stateFile 缺省 = dirname(ledgerFile)/migration-state.json
 * - 状态文件不存在 → {ok:true, enforced:false, phase:null, why:null}：没在迁移，运行时写路径保持旧行为
 * 返回 { ok, enforced, phase, why }；永不抛。
 */
export function migrationWriteGate(ledgerFile, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    if (o.enabled === false || o.stateFile === null) return { ok: true, enforced: false, phase: null, why: null };
    const fsImpl = o.fsImpl && typeof o.fsImpl === 'object' ? o.fsImpl : fs;
    let stateFile = o.stateFile;
    if (stateFile === undefined) {
      if (!isNonEmpty(ledgerFile)) return { ok: true, enforced: false, phase: null, why: null };
      stateFile = join(dirname(ledgerFile), STATE_FILE);
    }
    if (!isNonEmpty(stateFile)) return { ok: false, enforced: true, phase: null, why: 'bad-state-file' };
    let exists = false;
    try { exists = typeof fsImpl.existsSync === 'function' && fsImpl.existsSync(stateFile) === true; }
    catch { return { ok: false, enforced: true, phase: null, why: 'state-unreadable' }; }
    if (!exists) return { ok: true, enforced: false, phase: null, why: null };
    const st = readPhase(stateFile, fsImpl);
    if (!st.ok) return { ok: false, enforced: true, phase: st.phase ?? null, why: st.why || 'state-unreadable' };
    // 旧账权威相位放行（lead 裁定 2026-12-21）：回滚后/失败重试/未开始写的是旧账，不能因同目录状态文件被锁死。
    if (OLD_AUTHORITATIVE_PHASES.includes(st.phase)) return { ok: true, enforced: false, phase: st.phase, why: 'old-authoritative' };
    if (st.phase !== 'verified') return { ok: false, enforced: true, phase: st.phase, why: 'write-protected' };
    const g = guardWrite(st.raw);
    if (g.ok !== true) return { ok: false, enforced: true, phase: g.phase ?? st.phase ?? null, why: g.why || 'write-protected' };
    return { ok: true, enforced: true, phase: st.phase, why: null };
  } catch { return { ok: false, enforced: true, phase: null, why: 'gate-failed' }; }
}

export function writePhase(stateFile, fsImpl, phase, info = {}) {
  try {
    if (!isNonEmpty(stateFile) || !fsImpl || typeof fsImpl.writeFileSync !== 'function') return { ok: false, why: 'bad-args' };
    if (!MIGRATION_PHASES.includes(phase)) return { ok: false, why: 'bad-phase' };
    const cur = readPhase(stateFile, fsImpl);
    if (!cur.ok) return { ok: false, why: 'bad-current-state' };
    const from = cur.phase;
    const ALLOWED = { idle: ['preparing', 'failed'], preparing: ['committing', 'committed', 'failed', 'rollback-done'], committing: ['committed', 'failed', 'rollback-done'], committed: ['verified', 'failed', 'rollback-done'], verified: ['verified', 'failed', 'rollback-done'], failed: ['preparing', 'failed'], 'rollback-done': ['preparing', 'rollback-done'] };
    if (phase !== from && !(ALLOWED[from] || []).includes(phase)) return { ok: false, why: 'illegal-transition', from, to: phase };
    if (phase === 'verified' && info.selfCheckPassed !== true) return { ok: false, why: 'self-check-required' };
    const at = typeof info.now === 'function' ? info.now() : info.now ?? new Date();
    const ts = at instanceof Date && !Number.isNaN(at.getTime()) ? at.toISOString() : new Date().toISOString();
    const o = { phase, at: ts, converterVersion: isStr(info.converterVersion) ? info.converterVersion : null, newEventsCount: Number.isInteger(info.newEventsCount) ? info.newEventsCount : 0, selfCheckPassed: phase === 'verified' && info.selfCheckPassed === true };
    fsImpl.writeFileSync(stateFile, JSON.stringify(o), 'utf8');
    return { ok: true, state: o };
  } catch { return { ok: false, why: 'state-write-failed' }; }
}

const LOCK_FILE = 'migration.lock';
/** 锁内容：{pid, token, at}；租约过期可被接管。 */
export function lockInfo(lockDir, fsImpl) {
  try {
    const f = join(lockDir, LOCK_FILE);
    if (!fsImpl.existsSync(f)) return { ok: true, held: false };
    const raw = fsImpl.readFileSync(f, 'utf8');
    let o;
    try { o = JSON.parse(raw); } catch { return { ok: false, held: true, why: 'lock-corrupt' }; }
    if (!isObj(o) || !Number.isInteger(o.pid) || !isNonEmpty(o.token)) return { ok: false, held: true, why: 'lock-bad' };
    return { ok: true, held: true, pid: o.pid, token: o.token, at: isStr(o.at) ? o.at : null };
  } catch { return { ok: false, held: true, why: 'lock-read-failed' }; }
}
/** 尝试取迁移锁。opts: {pid, token, leaseMs, now, fsImpl}。返回 {ok, why, token}。 */
export function acquireMigrationLock(lockDir, fsImpl, opts = {}) {
  try {
    const { pid = process.pid, token = `mig-${process.pid}-${Date.now()}`, leaseMs = 120000, now = () => new Date() } = opts;
    const f = join(lockDir, LOCK_FILE);
    const cur = lockInfo(lockDir, fsImpl);
    if (cur.held) {
      const age = cur.at && Number.isFinite(Date.parse(cur.at)) ? (new Date(now()).getTime() - Date.parse(cur.at)) : Infinity;
      if (cur.pid === pid) return { ok: true, token: cur.token, reentrant: true };
      if (age <= leaseMs) return { ok: false, why: 'lock-held', holder: cur.pid, age };
      try { fsImpl.unlinkSync(f); } catch { /* 忽略，下面写失败会报 */ }
    }
    const o = { pid, token, at: new Date(now()).toISOString() };
    try { fsImpl.writeFileSync(f, JSON.stringify(o), { flag: 'wx' }); } catch { return { ok: false, why: 'lock-race' }; }
    return { ok: true, token };
  } catch { return { ok: false, why: 'lock-failed' }; }
}
export function releaseMigrationLock(lockDir, fsImpl, token) {
  try {
    const cur = lockInfo(lockDir, fsImpl);
    if (!cur.held) return { ok: true };
    if (isNonEmpty(token) && cur.token !== token) return { ok: false, why: 'not-owner' };
    fsImpl.unlinkSync(join(lockDir, LOCK_FILE));
    return { ok: true };
  } catch { return { ok: false, why: 'unlock-failed' }; }
}

/** 回滚资格（方案 v4 §3）：committed 且无新增事件 → 可回滚；否则禁止回滚、只能前滚。 */
export function canRollback(state) {
  try {
    const s = isObj(state) ? state : {};
    if (s.phase !== 'committed' && s.phase !== 'verified') return { ok: false, why: 'not-committed' };
    if (!Number.isInteger(s.newEventsCount) || s.newEventsCount > 0) return { ok: false, why: 'new-events-exist', count: s.newEventsCount ?? null };
    return { ok: true };
  } catch { return { ok: false, why: 'bad-state' }; }
}

/** 幂等启动判定：半完成候选账/已迁移/回滚完成 各给可执行下一步。 */
export function decideNext(stateFile, fsImpl, candidateExists, targetExists, oldExists) {
  try {
    const st = readPhase(stateFile, fsImpl);
    if (!st.ok) return { action: 'human-repair', why: st.why };
    const { phase } = st;
    if (phase === 'idle') {
      if (targetExists && oldExists) return { action: 'already-migrated' };
      if (!targetExists && oldExists) return { action: 'start' };
      if (!targetExists && !oldExists) return { action: 'human-repair', why: 'no-ledger' };
      return { action: 'human-repair', why: 'old-missing' };
    }
    if (phase === 'preparing') {
      if (candidateExists && !targetExists && oldExists) return { action: 'resume-verify' };
      return { action: 'resume-prepare', why: 'candidate-missing' };
    }
    if (phase === 'committing') {
      if (targetExists && oldExists) return { action: 'resume-verify' };
      return { action: 'human-repair', why: 'committing-ambiguous' };
    }
    if (phase === 'committed') return { action: 'resume-verify' };
    if (phase === 'verified') return isWritable(st.raw) ? { action: 'ready' } : { action: 'human-repair', why: 'self-check-flag-mismatch' };
    if (phase === 'failed') return { action: 'retry', why: 'failed' };
    if (phase === 'rollback-done') return { action: 'start' };
    return { action: 'human-repair', why: 'unknown-phase' };
  } catch { return { action: 'human-repair', why: 'decide-failed' }; }
}
