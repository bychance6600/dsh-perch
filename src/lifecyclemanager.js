/** Card C · durable reset/delete coordinator. Route-facing results contain safe codes only. */
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { openLedger, setLifecycleWriteFence, isLifecycleWriteFenced } from './ledger.js';
import { withLedgerAppendLock } from './ledgerlock.js';
import { withLedgerLock } from './storelock.js';
import { readEvents } from './snapshot.js';
import {
  lifecycleEvent, resetEpoch, issueConfirmToken, consumeConfirmToken,
} from './lifecycleops.js';

const obj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v) => typeof v === 'string' && v.trim() !== '';
const safe = (why) => ({ ok: false, reason: why });
const activeRoots = new Map();

function atomicJson(file, value, fsImpl = fs) {
  let tmp = null;
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    fsImpl.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fsImpl.renameSync(tmp, file);
    return true;
  } catch {
    if (tmp) try { fsImpl.unlinkSync(tmp); } catch { /* best effort */ }
    return false;
  }
}
function readJson(file, fallback, fsImpl = fs) {
  try { const value = JSON.parse(fsImpl.readFileSync(file, 'utf8')); return obj(value) ? value : fallback; } catch { return fallback; }
}
function appendLine(file, record, fsImpl = fs) {
  try {
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    fsImpl.appendFileSync(file, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch { return false; }
}

/**
 * `stopForLifecycle`/`resumeAfterLifecycle` own the runtime pause and global append fence.
 * Callbacks are synchronous by design so the fence is installed before any await boundary.
 */
export function createLifecycleManager(options = {}) {
  const root = str(options.root) ? path.resolve(options.root) : '';
  const ledgerFile = str(options.ledgerFile) ? path.resolve(options.ledgerFile) : '';
  const ownerIdOf = typeof options.ownerId === 'function' ? options.ownerId : () => (str(options.ownerId) ? options.ownerId : '');
  const ownerIdNow = () => { try { const v = ownerIdOf(); return str(v) ? v : ''; } catch { return ''; } };
  const instanceId = str(options.instanceId) ? options.instanceId : '';
  const fsImpl = obj(options.fsImpl) ? options.fsImpl : fs;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const makeId = typeof options.id === 'function' ? options.id : randomUUID;
  const stopRuntime = typeof options.stopForLifecycle === 'function' ? options.stopForLifecycle : () => {};
  const resumeRuntime = typeof options.resumeAfterLifecycle === 'function' ? options.resumeAfterLifecycle : () => {};
  const clearDerived = typeof options.clearDerived === 'function' ? options.clearDerived : () => {};
  const stateFile = root ? path.join(root, 'lifecycle', 'operations.json') : '';
  const vaultFile = root ? path.join(root, 'lifecycle', 'confirm-vault.json') : '';
  const progressFile = root ? path.join(root, 'deletion-in-progress.json') : '';
  const deletionAuditFile = root ? path.join(root, 'deletion-audit.json') : '';
  let busy = false;
  const statusOverrides = new Map();

  const loadState = () => {
    const state = readJson(stateFile, { version: 1, operations: {}, tokens: {} }, fsImpl);
    const vault = readJson(vaultFile, { version: 1, tokens: {} }, fsImpl);
    state.tokens = obj(vault.tokens) ? vault.tokens : {};
    return state;
  };
  // The vault is authoritative for tokens. Persist it first so a crash can consume early,
  // while never allowing a persisted operation state to resurrect a consumed token.
  const persist = (state) => atomicJson(vaultFile, { version: 1, tokens: state.tokens }, fsImpl) && atomicJson(stateFile, { version: 1, operations: state.operations }, fsImpl);
  const validRoot = () => {
    if (root === '' || ledgerFile === '' || ownerIdNow() === '' || instanceId === '') return false;
    const rel = path.relative(root, ledgerFile);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
  const binding = (opId, action) => ({ opId, action, ownerId: ownerIdNow(), instanceId });
  const fence = (on) => { if (ledgerFile) setLifecycleWriteFence(ledgerFile, on); };
  const withStateLock = (fn) => {
    fsImpl.mkdirSync(path.dirname(vaultFile), { recursive: true });
    return withLedgerAppendLock(vaultFile, fn, { fsImpl });
  };
  const safeStop = () => {
    const wasFenced = ledgerFile !== '' && isLifecycleWriteFenced(ledgerFile);
    fence(true);
    try {
      if (stopRuntime() !== false) return true;
    } catch { /* stop failed */ }
    if (!wasFenced) fence(false);
    return false;
  };
  const safeResume = (epoch) => {
    let ok = true;
    try { clearDerived(epoch); } catch { ok = false; }
    try { if (typeof options.rebuildDerived === 'function') options.rebuildDerived(epoch); } catch { ok = false; }
    try { if (resumeRuntime(epoch) === false) ok = false; } catch { ok = false; }
    finally { if (ok) fence(false); }
    return ok;
  };

  function prepare(action, opIdInput) {
    try {
      if (!validRoot()) return safe('io-error');
      if (!['reset', 'delete'].includes(action)) return safe('bad-request');
      if (fsImpl.existsSync(deletionAuditFile)) return safe('already-deleted');
      if (fsImpl.existsSync(progressFile)) return safe('deletion-in-progress');
      return withStateLock(() => {
        const state = loadState();
        if (fsImpl.existsSync(deletionAuditFile)) return safe('already-deleted');
        if (fsImpl.existsSync(progressFile)) return safe('deletion-in-progress');
        if (busy || Object.values(state.operations || {}).some((item) => ['stopping', 'applying', 'restarting'].includes(item.status))) return safe('runtime-busy');
        const opId = str(opIdInput) ? opIdInput : makeId();
        if (!str(opId) || Object.hasOwn(state.operations || {}, opId)) return safe('bad-request');
        const issued = issueConfirmToken(binding(opId, action), { now, tokens: obj(state.tokens) ? state.tokens : {} });
        if (!issued.ok) return safe('io-error');
        state.tokens = issued.tokens;
        const epoch = resetEpoch(readEvents(ledgerFile));
        if (action === 'reset' && !epoch.ok) return safe('io-error');
        const preview = action === 'reset'
          ? { action: 'reset', fromEpoch: epoch.epoch, toEpoch: epoch.epoch + 1, reasonRequired: true, willClear: ['derived', 'context'], keeps: ['ledger', 'profile', 'conversation'], notifiesRelations: false }
          : { action: 'delete', irreversible: true, willDelete: ['<root>/**'], keeps: ['deletion-audit.json'], unverified: ['host-attachments', 'host-sessions', 'archives', 'external-channel-copy'] };
        state.operations = { ...(obj(state.operations) ? state.operations : {}), [opId]: { opId, action, status: 'pending', stage: 'confirmation-required', createdAt: now(), expiresAt: issued.expiresAt, epoch: null } };
        if (!persist(state)) return safe('io-error');
        return { ok: true, opId, confirmToken: issued.token, expiresAt: issued.expiresAt, preview };
      });
    } catch { return safe('io-error'); }
  }

  function eventFor(action, phase, opId, epoch, scopes, auditId, reason) {
    const ts = new Date(now()).toISOString();
    const out = lifecycleEvent({ action, phase, opId, ownerId: ownerIdNow(), instanceId, ts, epoch, scopes, ...(typeof reason === 'string' && reason.trim() !== '' ? { reason } : {}) }, { now: () => new Date(now()), id: makeId });
    if (!out.ok) return null;
    const event = { ...out.event, tags: [...out.event.tags, `lifecycle-audit:${auditId}`] };
    return { event, audit: { ...out.audit, auditId } };
  }
  function appendLifecycle(action, phase, opId, epoch, scopes, reason) {
    const auditId = makeId();
    const made = eventFor(action, phase, opId, epoch, scopes, auditId, reason);
    if (!made) return false;
    try {
      // Audit first so a committed ledger event never loses its auditId side record.
      if (!appendLine(path.join(root, 'audit', 'lifecycle.jsonl'), made.audit, fsImpl)) return false;
      openLedger({ file: ledgerFile, lifecyclePermit: true }).append(made.event);
      return true;
    } catch { return false; }
  }

  // Per-entry tolerant deletion: an unreadable directory or an item that cannot be removed
  // is recorded (internal paths stay internal; callers publish only safe scope names) and
  // remaining siblings are still attempted. Never throws for filesystem failures.
  function removeTreeContents(dir, keepRootNames, failures = []) {
    let entries;
    try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); }
    catch { failures.push({ kind: 'read', path: dir, scope: dir === root ? 'root' : 'remaining-data' }); return failures; }
    for (const entry of entries) {
      if (dir === root && keepRootNames.has(entry.name)) continue;
      const target = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) removeTreeContents(target, new Set(), failures);
      try { fsImpl.rmSync(target, { recursive: true, force: true }); }
      catch { failures.push({ kind: 'remove', path: target, scope: 'remaining-data' }); }
    }
    return failures;
  }
  const KEEP_ROOT_MARKERS = new Set(['deletion-audit.json', 'deletion-in-progress.json']);
  const deletionHardFailure = (failures, remaining) => failures.some((failure) => failure.kind === 'read') || (failures.length > 0 && remaining.length === 0);
  function remainingScopes() {
    try { return fsImpl.readdirSync(root).filter((name) => !['deletion-audit.json', 'deletion-in-progress.json'].includes(name)); }
    catch { return ['root']; }
  }

  function setOperation(op, status, stage, error = undefined, state = undefined) {
    op.status = status; op.stage = stage;
    if (error) op.error = { code: error };
    else delete op.error;
    try {
      return withStateLock(() => {
        const latest = loadState();
        const merged = { ...(latest.operations?.[op.opId] || {}), ...op };
        if (error) merged.error = { code: error };
        else delete merged.error;
        latest.operations = { ...(obj(latest.operations) ? latest.operations : {}), [op.opId]: merged };
        return persist(latest);
      });
    } catch { return false; }
  }

  function persistProgress(progress) {
    const ok = atomicJson(progressFile, progress, fsImpl);
    if (ok) statusOverrides.delete(progress.opId);
    else statusOverrides.set(progress.opId, {
      ...progress, status: 'failed', stage: progress.stage || 'failed', recovering: true, needsAttention: true,
      error: { code: 'io-error', message: '删除进度未能写入', retryable: true },
    });
    return ok;
  }

  async function runOperation(action, body, state, op) {
    const failOp = (code, stage = 'failed') => { setOperation(op, 'failed', stage, code, state); busy = false; };
    if (!safeStop()) { failOp('runtime-stop-failed'); return; }
    if (action === 'reset') {
      let events;
      try { events = readEvents(ledgerFile); } catch { events = null; }
      const epochResult = resetEpoch(events);
      if (!epochResult.ok) { failOp('io-error'); safeResume(null); return; }
      const epoch = epochResult.epoch; op.epoch = epoch; op.startedAt = now();
      if (!setOperation(op, 'applying', 'writing-reset-events', undefined, state)) { failOp('io-error'); safeResume(epoch); return; }
      const scopes = ['derived', 'context'];
      if (!appendLifecycle('reset', 'reset-started', body.opId, epoch, scopes, body.reason)) { failOp('ledger-write-failed'); safeResume(epoch); return; }
      try {
        clearDerived(epoch);
        if (typeof options.rebuildDerived === 'function') options.rebuildDerived(epoch);
      } catch { failOp('reset-apply-failed'); safeResume(epoch); return; }
      if (!appendLifecycle('reset', 'reset-completed', body.opId, epoch, scopes, body.reason)) { failOp('ledger-write-failed'); safeResume(epoch); return; }
      op.epochCommitted = true; op.epoch = epoch + 1;
      if (!setOperation(op, 'restarting', 'restoring-runtime', undefined, state)) { failOp('restart-failed', 'restarting'); return; }
      const resumed = safeResume(op.epoch);
      if (!resumed) { op.epochCommitted = true; failOp('restart-failed', 'restarting'); return; }
      op.completedAt = now();
      if (!setOperation(op, 'done', 'complete', undefined, state)) { failOp('restart-failed', 'restarting'); return; }
      busy = false;
      return;
    }

    let epoch = 1;
    try { const current = resetEpoch(readEvents(ledgerFile)); if (current.ok) epoch = current.epoch; }
    catch { failOp('io-error'); safeResume(op.epoch); return; }
    op.epoch = epoch;
    if (!setOperation(op, 'applying', 'deleting-root', undefined, state)) { failOp('io-error'); safeResume(epoch); return; }
    if (!appendLifecycle('delete', 'deletion-requested', body.opId, epoch, ['root'])) {
      setOperation(op, 'failed', 'deleting-root', 'ledger-write-failed', state);
      safeResume(epoch);
      busy = false; return;
    }
    const progress = { version: 1, opId: body.opId, action: 'delete', status: 'applying', stage: 'deleting-root', recovering: true, needsAttention: false, remainingScopes: [], startedAt: now() };
    if (!persistProgress(progress)) { failOp('io-error'); safeResume(epoch); return; }
    const failures = removeTreeContents(root, KEEP_ROOT_MARKERS);
    const remaining = remainingScopes();
    if (remaining.length || failures.length) {
      progress.recovering = true; progress.needsAttention = true;
      if (deletionHardFailure(failures, remaining)) {
        progress.status = 'failed'; progress.stage = 'deleting-root';
        progress.error = { code: 'io-error', message: '删除过程中发生错误', retryable: true };
        progress.remainingScopes = remaining.length ? remaining.map(() => 'remaining-data') : ['remaining-data'];
      } else {
        progress.status = 'recovering'; progress.stage = 'retry-delete';
        progress.error = { code: 'partial', message: '删除尚未完成', retryable: true };
        progress.remainingScopes = remaining.map(() => 'remaining-data');
      }
      persistProgress(progress); busy = false; return;
    }
    const audit = { deletedAt: now(), scopes: ['root'], result: 'no-recoverable-content' };
    if (!atomicJson(deletionAuditFile, audit, fsImpl)) {
      progress.status = 'failed'; progress.stage = 'write-deletion-audit'; progress.recovering = true; progress.needsAttention = true; progress.error = { code: 'io-error', message: '删除审计未能写入', retryable: true }; progress.remainingScopes = ['deletion-audit'];
      persistProgress(progress); busy = false; return;
    }
    progress.status = 'done'; progress.stage = 'complete'; progress.recovering = false; progress.needsAttention = false; progress.completedAt = now(); progress.remainingScopes = [];
    if (!persistProgress(progress)) {
      busy = false; return;
    }
    busy = false;
  }

  async function execute(action, body) {
    try {
      if (!validRoot() || !obj(body) || !str(body.opId)) return safe('bad-request');
      // Root-level deletion markers are authoritative: reject before taking any lock or touching disk,
      // so a deleted root never gets <root>/lifecycle/ recreated by an execute attempt.
      if (fsImpl.existsSync(deletionAuditFile)) return safe('already-deleted');
      if (fsImpl.existsSync(progressFile)) return safe('deletion-in-progress');
      if (action === 'reset' && !str(body.reason)) return safe('bad-request');
      if (!str(body.confirmToken)) return safe('confirm-invalid');
      const activeOpId = activeRoots.get(root);
      if (activeOpId && activeOpId !== body.opId) return safe('runtime-busy');
      const ownsReservation = !activeOpId;
      if (ownsReservation) activeRoots.set(root, body.opId);
      const locked = await withLedgerLock(`${vaultFile}.lock`, () => {
        if (fsImpl.existsSync(deletionAuditFile)) return { error: 'already-deleted' };
        if (fsImpl.existsSync(progressFile)) return { error: 'deletion-in-progress' };
        const state = loadState(), op = state.operations?.[body.opId];
        if (!op || op.action !== action) return { error: 'confirm-invalid' };
        if (op.confirmConsumed === true || op.status !== 'pending') return { error: 'confirm-consumed' };
        if (busy || Object.entries(state.operations || {}).some(([id, item]) => id !== body.opId && ['stopping', 'applying', 'restarting'].includes(item.status))) return { error: 'runtime-busy' };
        const consumed = consumeConfirmToken({ ...binding(body.opId, action), token: body.confirmToken }, { tokens: obj(state.tokens) ? state.tokens : {}, now });
        state.tokens = consumed.tokens;
        if (!consumed.ok) {
          if (consumed.why === 'token-expired') op.confirmConsumed = true;
          if (!persist(state)) return { error: 'io-error' };
          return { error: consumed.why === 'token-expired' ? 'confirm-expired' : 'confirm-invalid' };
        }
        op.confirmConsumed = true; op.status = 'stopping'; op.stage = 'stopping-runtime';
        if (action === 'reset') op.reason = body.reason.trim();
        if (!persist(state)) return { error: 'io-error' };
        return { state, op };
      });
      if (!locked || locked.ok !== true || !locked.value) { if (ownsReservation) activeRoots.delete(root); return safe('io-error'); }
      if (locked.value.error) { if (ownsReservation) activeRoots.delete(root); return safe(locked.value.error); }
      const { state, op } = locked.value;
      busy = true;
      const executeLater = () => { void runOperation(action, body, state, op).catch(() => {
        const progress = readJson(progressFile, null, fsImpl);
        if (progress?.opId === body.opId) {
          progress.status = 'failed'; progress.stage = 'failed'; progress.recovering = true; progress.needsAttention = true;
          progress.error = { code: 'io-error', message: '删除过程中发生错误', retryable: true };
          persistProgress(progress);
        } else if (action === 'reset' && op.epochCommitted === true) setOperation(op, 'failed', 'restarting', 'restart-failed', state);
        else setOperation(op, 'failed', 'failed', 'io-error', state);
        busy = false;
      }).finally(() => { if (activeRoots.get(root) === body.opId) activeRoots.delete(root); }); };
      setImmediate(executeLater);
      return { ok: true, opId: body.opId, status: 'stopping' };
    } catch {
      busy = false;
      if (activeRoots.get(root) === body.opId) activeRoots.delete(root);
      const progress = readJson(progressFile, null, fsImpl);
      if (progress) {
        progress.status = 'failed'; progress.stage = 'failed'; progress.recovering = true; progress.needsAttention = true;
        progress.remainingScopes = remainingScopes().length ? ['remaining-data'] : ['audit'];
        progress.error = { code: 'io-error', message: '删除过程中发生错误', retryable: true };
        persistProgress(progress);
      }
      return safe('io-error');
    }
  }

  function status(opId) {
    try {
      if (!str(opId)) return safe('bad-request');
      const override = statusOverrides.get(opId);
      if (override) return { ok: true, opId, action: 'delete', status: override.status, stage: override.stage || override.status, ...(override.error ? { error: override.error } : {}) };
      const progress = readJson(progressFile, null, fsImpl);
      if (progress && progress.opId === opId) return { ok: true, opId, action: 'delete', status: progress.status, stage: progress.stage || progress.status, ...(progress.error ? { error: progress.error } : {}) };
      if (fsImpl.existsSync(deletionAuditFile)) return safe('bad-request');
      const op = withStateLock(() => loadState().operations?.[opId]);
      if (!op) return safe('bad-request');
      return { ok: true, opId, action: op.action, status: op.status, stage: op.stage || op.status, ...(op.error ? { error: op.error } : {}) };
    } catch { return safe('io-error'); }
  }

  function recoverDelete() {
    try {
      const progress = readJson(progressFile, null, fsImpl);
      if (fsImpl.existsSync(deletionAuditFile)) {
        if (!safeStop()) return { ok: false, recovered: false, why: 'runtime-stop-failed' };
        if (progress && progress.status !== 'done') {
          progress.status = 'done'; progress.stage = 'complete'; progress.recovering = false; progress.needsAttention = false; progress.remainingScopes = []; progress.completedAt = now(); delete progress.error;
          if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
        }
        return { ok: true, recovered: false, terminal: true };
      }
      if (progress?.status === 'done') return { ok: false, recovered: true, why: 'io-error' };
      if (!progress) return { ok: true, recovered: false };
      const previous = progress.status;
      if (!safeStop()) {
        progress.status = 'recovering'; progress.stage = 'stopping-runtime'; progress.recovering = true; progress.needsAttention = true; progress.error = { code: 'runtime-stop-failed', message: '运行时未能停止', retryable: true };
        if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
        return { ok: false, recovered: true, why: 'runtime-stop-failed' };
      }
      progress.status = 'recovering'; progress.stage = 'retry-delete'; progress.error = undefined;
      if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
      const failures = removeTreeContents(root, KEEP_ROOT_MARKERS);
      const remaining = remainingScopes();
      if (remaining.length || failures.length) {
        if (deletionHardFailure(failures, remaining)) {
          progress.status = 'failed'; progress.stage = 'deleting-root'; progress.recovering = true; progress.needsAttention = true; progress.remainingScopes = remaining.length ? remaining.map(() => 'remaining-data') : ['remaining-data']; progress.error = { code: 'io-error', message: '删除恢复过程中发生错误', retryable: true };
          if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
          return { ok: false, recovered: true, why: 'io-error' };
        }
        progress.status = 'recovering'; progress.stage = 'retry-delete'; progress.recovering = true; progress.needsAttention = true; progress.remainingScopes = remaining.map(() => 'remaining-data'); progress.error = { code: 'partial', message: '删除尚未完成', retryable: true };
        if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
        return { ok: false, recovered: true, why: 'partial' };
      }
      if (!fsImpl.existsSync(deletionAuditFile) && !atomicJson(deletionAuditFile, { deletedAt: now(), scopes: ['root'], result: 'no-recoverable-content' }, fsImpl)) {
        progress.status = 'failed'; progress.stage = 'write-deletion-audit'; progress.recovering = true; progress.needsAttention = true; progress.remainingScopes = ['deletion-audit']; progress.error = { code: 'io-error', message: '删除审计未能写入', retryable: true };
        if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
        return { ok: false, recovered: true, why: 'io-error' };
      }
      progress.status = 'done'; progress.stage = 'complete'; progress.recovering = false; progress.needsAttention = false; progress.remainingScopes = []; progress.completedAt = now(); delete progress.error;
      if (!persistProgress(progress)) return { ok: false, recovered: true, why: 'io-error' };
      return { ok: true, recovered: true, previous };
    } catch {
      const progress = readJson(progressFile, null, fsImpl);
      if (progress) {
        progress.status = 'failed'; progress.stage = 'failed'; progress.recovering = true; progress.needsAttention = true;
        progress.error = { code: 'io-error', message: '删除恢复过程中发生错误', retryable: true };
        persistProgress(progress);
      }
      return { ok: false, recovered: true, why: 'io-error' };
    }
  }

  function recoverReset() {
    try {
      if (fsImpl.existsSync(deletionAuditFile) || fsImpl.existsSync(progressFile)) {
        // Deletion markers are terminal or in-progress authority. Keep the append fence
        // installed and never let historical reset recovery restart the runtime.
        fence(true);
        return { ok: true, recovered: false };
      }
      const op = withStateLock(() => Object.values(loadState().operations || {}).find((item) => item.action === 'reset'
        && (['stopping', 'applying', 'restarting'].includes(item.status) || (item.status === 'failed' && item.error?.code === 'restart-failed'))));
      if (!op) return { ok: true, recovered: false };
      let events = null;
      try { events = readEvents(ledgerFile); } catch { /* unresolved reset remains a safe failure */ }
      const completion = Array.isArray(events) ? events.find((event) => event?.type === 'reset-completed'
        && Array.isArray(event.tags) && event.tags.includes(`lifecycle-op:${op.opId}`)) : null;
      const completedEpochTag = completion?.tags?.find((tag) => /^lifecycle-epoch:\d+$/.test(tag));
      const committedEpoch = completedEpochTag ? Number(completedEpochTag.slice('lifecycle-epoch:'.length)) : null;
      if (completion && Number.isSafeInteger(committedEpoch)) {
        if (!safeStop()) {
          setOperation(op, 'failed', 'restarting', 'runtime-stop-failed');
          return { ok: false, recovered: true, why: 'runtime-stop-failed' };
        }
        const nextEpoch = committedEpoch + 1;
        if (!safeResume(nextEpoch)) {
          setOperation(op, 'failed', 'restarting', 'restart-failed');
          return { ok: false, recovered: true, why: 'restart-failed' };
        }
        op.epochCommitted = true; op.epoch = nextEpoch; op.status = 'done'; op.stage = 'complete'; op.completedAt = now(); delete op.error;
        return setOperation(op, 'done', 'complete') ? { ok: true, recovered: true } : { ok: false, recovered: true, why: 'io-error' };
      }
      const currentEpoch = resetEpoch(events);
      const epoch = Number.isSafeInteger(op.epoch) ? op.epoch : currentEpoch.ok ? currentEpoch.epoch : 1;
      if (!safeStop() || !safeResume(epoch)) {
        setOperation(op, 'failed', 'restarting', 'restart-failed');
        return { ok: false, recovered: true, why: 'restart-failed' };
      }
      setOperation(op, 'failed', 'failed', 'reset-apply-failed');
      return { ok: true, recovered: true };
    } catch { return { ok: false, recovered: true, why: 'io-error' }; }
  }

  return Object.freeze({ prepare, execute, status, recoverDelete, recoverReset, stopForLifecycle: safeStop, resumeAfterLifecycle: safeResume });
}
