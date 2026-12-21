/**
 * Card B · reset/delete lifecycle contracts.
 * Pure planners and constructors only. This module never writes, deletes, or calls a host.
 */
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { makeEvent, validateEvent } from './event.js';

export const RESET_EVENT_TYPES = Object.freeze(['reset-started', 'reset-completed']);
export const DELETE_EVENT_TYPES = Object.freeze(['deletion-requested', 'deletion-completed']);
export const LIFECYCLE_ACTIONS = Object.freeze(['reset', 'delete']);
export const LIFECYCLE_STATES = Object.freeze(['confirming', 'running', 'completed', 'failed', 'cancelled', 'expired']);
export const LIFECYCLE_ERRORS = Object.freeze([
  'bad-input', 'bad-action', 'bad-state', 'bad-transition', 'binding-mismatch', 'token-unavailable', 'token-invalid',
  'token-expired', 'token-binding-mismatch', 'token-used', 'event-invalid',
]);
export const LIFECYCLE_AUDIT_RELATIVE_PATH = path.join('audit', 'lifecycle.jsonl');
export const DELETION_PRESERVED_FILES = Object.freeze(['deletion-audit.json', 'deletion-in-progress.json']);
export const CONFIRM_TOKEN_TTL_MS = 5 * 60 * 1000;

const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonempty = (v) => typeof v === 'string' && v.trim() !== '';
const isTime = (v) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const isEpoch = (v) => Number.isSafeInteger(v) && v >= 0;
const isScopes = (v) => Array.isArray(v) && v.length > 0 && v.every(nonempty);
const fail = (why) => ({ ok: false, why });

/** Epoch is one plus the committed reset-completed v1 event count. */
export function resetEpoch(events) {
  try {
    if (!Array.isArray(events)) return fail('bad-input');
    let count = 0;
    for (const event of events) {
      if (!validateEvent(event).ok) return fail('bad-input');
      if (event.type === 'reset-completed') count += 1;
    }
    return { ok: true, epoch: count + 1 };
  } catch { return fail('bad-input'); }
}

/**
 * Construct a ledger v1 event and a path-bound audit record. All machine metadata lives in tags.
 * The returned event is validated by the canonical v1 event constructor.
 */
export function lifecycleEvent(input, { now = () => new Date(), id = randomUUID } = {}) {
  try {
    if (!isRecord(input)) return { ok: false, event: null, audit: null, why: 'bad-input' };
    const { action, phase, opId, ownerId, instanceId, ts, epoch, scopes, refs, reason } = input;
    if (!LIFECYCLE_ACTIONS.includes(action)) return { ok: false, event: null, audit: null, why: 'bad-action' };
    const phases = action === 'reset' ? RESET_EVENT_TYPES : DELETE_EVENT_TYPES;
    if (!phases.includes(phase)) return { ok: false, event: null, audit: null, why: 'bad-state' };
    if (![opId, ownerId, instanceId].every(nonempty) || !isTime(ts) || !isEpoch(epoch) || !isScopes(scopes)) return { ok: false, event: null, audit: null, why: 'bad-input' };
    if (refs !== undefined && (!Array.isArray(refs) || !refs.every(nonempty))) return { ok: false, event: null, audit: null, why: 'bad-input' };
    const eventId = id();
    if (!nonempty(eventId)) return { ok: false, event: null, audit: null, why: 'event-invalid' };
    const tags = [
      'lifecycle:v1', `lifecycle-action:${action}`, `lifecycle-phase:${phase}`,
      `lifecycle-op:${opId}`, `lifecycle-owner:${ownerId}`, `lifecycle-instance:${instanceId}`,
      `lifecycle-epoch:${epoch}`, ...[...new Set(scopes)].map((scope) => `lifecycle-scope:${scope}`),
    ];
    let body = action === 'reset' ? `主人请求重置，范围：${[...new Set(scopes)].join('、')}` : `主人请求完全删除，范围：${[...new Set(scopes)].join('、')}`;
    if (action === 'reset' && typeof reason === 'string') {
      const clean = reason.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
      if (clean !== '') body += `；原因：${clean}`;
    }
    const event = makeEvent({
      id: eventId, turn_id: `lifecycle:${opId}`, type: phase, ts,
      body,
      refs: refs === undefined ? [] : [...refs], tags, fidelity: 'original', action: 'do',
      source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: ownerId },
    }, { now });
    const audit = {
      ts, action, phase, opId, ownerId, instanceId, epoch, scopes: [...new Set(scopes)],
      refs: refs === undefined ? [] : [...refs],
    };
    return { ok: true, event, audit, auditPath: LIFECYCLE_AUDIT_RELATIVE_PATH, why: null };
  } catch { return { ok: false, event: null, audit: null, why: 'event-invalid' }; }
}

/** Exact deletion plan: recursively remove root contents, preserving only the two root audit markers. */
export function deletionCoverage(root) {
  if (!nonempty(root)) return fail('bad-input');
  const normalizedRoot = path.resolve(root);
  return {
    ok: true,
    root: normalizedRoot,
    strategy: 'recursive-root-delete',
    preserve: DELETION_PRESERVED_FILES.map((name) => path.join(normalizedRoot, name)),
  };
}

function bindingOf(input) {
  if (!isRecord(input) || !nonempty(input.opId) || !LIFECYCLE_ACTIONS.includes(input.action)
    || !nonempty(input.ownerId) || !nonempty(input.instanceId)) return null;
  return { opId: input.opId, action: input.action, ownerId: input.ownerId, instanceId: input.instanceId };
}
function sameBinding(a, b) {
  return a.opId === b.opId && a.action === b.action && a.ownerId === b.ownerId && a.instanceId === b.instanceId;
}
function validTokenMap(tokens) {
  return isRecord(tokens) && Object.values(tokens).every((record) => isRecord(record)
    && nonempty(record.opId) && LIFECYCLE_ACTIONS.includes(record.action)
    && nonempty(record.ownerId) && nonempty(record.instanceId)
    && Number.isFinite(record.expiresAt) && Number.isFinite(record.createdAt));
}

/** Issue a CSPRNG token of at least 128 bits and return an immutable replacement vault. */
export function issueConfirmToken(input, { tokens = {}, now = Date.now, randomBytesImpl = randomBytes } = {}) {
  try {
    const binding = bindingOf(input);
    if (!binding || !validTokenMap(tokens) || typeof now !== 'function' || typeof randomBytesImpl !== 'function') return fail('bad-input');
    const bytes = randomBytesImpl(32);
    if (!Buffer.isBuffer(bytes) || bytes.length < 16) return fail('token-unavailable');
    const token = bytes.toString('hex');
    if (Object.hasOwn(tokens, token)) return fail('token-unavailable');
    const createdAt = now();
    if (!Number.isFinite(createdAt)) return fail('bad-input');
    const next = { ...tokens, [token]: { ...binding, createdAt, expiresAt: createdAt + CONFIRM_TOKEN_TTL_MS } };
    return { ok: true, token, createdAt, expiresAt: createdAt + CONFIRM_TOKEN_TTL_MS, tokens: next };
  } catch { return fail('token-unavailable'); }
}

/** Consume a matching token once. Expired entries are removed; a mismatched binding cannot consume it. */
export function consumeConfirmToken(input, { tokens = {}, now = Date.now } = {}) {
  try {
    const binding = bindingOf(input), token = input && input.token;
    if (!binding || !validTokenMap(tokens) || typeof now !== 'function' || !nonempty(token)) return { ...fail('bad-input'), tokens };
    const record = tokens[token];
    if (!record) return { ...fail('token-used'), tokens };
    const at = now();
    if (!Number.isFinite(at)) return { ...fail('bad-input'), tokens };
    if (at >= record.expiresAt) {
      const next = { ...tokens }; delete next[token];
      return { ...fail('token-expired'), tokens: next };
    }
    if (!sameBinding(record, binding)) return { ...fail('token-binding-mismatch'), tokens };
    const next = { ...tokens }; delete next[token];
    return { ok: true, why: null, tokens: next, binding: { ...binding } };
  } catch { return { ...fail('bad-input'), tokens: {} }; }
}

const NEXT = Object.freeze({
  confirming: Object.freeze({ confirm: 'running', cancel: 'cancelled', expire: 'expired' }),
  running: Object.freeze({ complete: 'completed', fail: 'failed' }),
  completed: Object.freeze({}), failed: Object.freeze({}), cancelled: Object.freeze({}), expired: Object.freeze({}),
});
/** Pure lifecycle state transition for one operation id. */
export function lifecycleTransition(state, input) {
  try {
    if (!isRecord(state) || !isRecord(input) || !nonempty(state.opId) || !LIFECYCLE_ACTIONS.includes(state.action)
      || !LIFECYCLE_STATES.includes(state.status) || !nonempty(input.opId) || !nonempty(input.event)) return fail('bad-input');
    if (input.opId !== state.opId) return fail('bad-input');
    for (const key of ['action', 'ownerId', 'instanceId']) if (input[key] !== undefined && input[key] !== state[key]) return fail('binding-mismatch');
    const next = NEXT[state.status][input.event];
    if (!next) return fail('bad-transition');
    if (input.event === 'confirm' && input.confirmed !== true) return fail('token-invalid');
    return { ok: true, state: { ...state, status: next }, why: null };
  } catch { return fail('bad-input'); }
}
