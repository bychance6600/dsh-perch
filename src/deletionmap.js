/**
 * core-173 第 3 层 #14 补丁 10 事件类型与数据目录删除覆盖表：
 * 纯函数；零依赖；永不抛；不改入参；不读时钟；无 score。
 * 只定事件形状、删除覆盖表、可恢复残余判定、最小审计与跨 epoch 默认隔离；
 * 真实重置/删除执行、备份过期、密钥销毁、渠道残留清理归集成层/真机。
 */
const F = Object.freeze;
export const PATCH10_EVENT_TYPES = F(['identity-configured', 'identity-corrected', 'reset-started', 'reset-completed', 'deletion-requested', 'deletion-completed']);
export const RESET_EVENT_TYPES = F(['reset-started', 'reset-completed']);
export const DELETION_EVENT_TYPES = F(['deletion-requested', 'deletion-completed']);
export const DATA_SCOPES = F(['ledger', 'derived', 'media', 'workspace', 'logs', 'backups', 'keys', 'channel-residue']);
export const DELETION_COVERAGE_TABLE = F([
  ['ledger', 'clear'], ['derived', 'clear'], ['media', 'clear'], ['workspace', 'clear'],
  ['logs', 'clear'], ['backups', 'expire'], ['keys', 'destroy'], ['channel-residue', 'request-removal'],
].map(([scope, action]) => F({ scope, action })));
export const DELETION_AUDIT_KEYS = F(['deletedAt', 'scopes', 'result']);
export const DELETION_AUDIT_RESULT = 'no-recoverable-content';

const isObj = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try {
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
};
const read = (o, k) => { try { return o[k]; } catch { return undefined; } };
const isStr = (v) => typeof v === 'string';
const isStrArr = (v) => {
  try {
    if (!Array.isArray(v)) return false;
    for (let i = 0; i < v.length; i++) if (!isStr(v[i])) return false;
    return true;
  } catch { return false; }
};
const isEpoch = (v) => (typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= 0)
  || (isStr(v) && v.length > 0);
const isTime = (v) => (isStr(v) && v.length > 0) || (typeof v === 'number' && Number.isFinite(v));
/** scopes：DATA_SCOPES 的非空子集数组；单次读取并拷贝，坏则 null。 */
const readScopes = (v) => {
  try {
    if (!Array.isArray(v) || v.length === 0) return null;
    const out = [];
    for (let i = 0; i < v.length; i++) {
      const item = v[i];
      if (!isStr(item) || !DATA_SCOPES.includes(item)) return null;
      out.push(item);
    }
    return out;
  } catch { return null; }
};

export function makeLifecycleEvent(input) {
  const bad = (reason) => ({ ok: false, event: null, reason });
  try {
    if (!isObj(input)) return bad('bad-input');
    const type = read(input, 'type');
    if (!isStr(type) || !PATCH10_EVENT_TYPES.includes(type)) return bad('bad-type');
    const operator = read(input, 'operator');
    if (!isStr(operator) || operator.length === 0) return bad('bad-operator');
    const ts = read(input, 'ts');
    if (!isTime(ts)) return bad('bad-ts');
    const scopes = readScopes(read(input, 'scopes'));
    if (scopes === null) return bad('bad-scopes');
    const epoch = read(input, 'epoch');
    if (!isEpoch(epoch)) return bad('bad-epoch');
    const rawRefs = read(input, 'auditRefs');
    let auditRefs = [];
    if (rawRefs !== undefined) {
      if (!Array.isArray(rawRefs)) return bad('bad-auditRefs');
      auditRefs = [];
      try {
        for (let i = 0; i < rawRefs.length; i++) {
          const ref = rawRefs[i];
          if (!isStr(ref)) return bad('bad-auditRefs');
          auditRefs.push(ref);
        }
      } catch { return bad('bad-auditRefs'); }
    }
    return { ok: true, event: { kind: type, type, operator, ts, scopes, epoch, auditRefs }, reason: null };
  } catch { return bad('bad-input'); }
}

export function deletionVerdict(input) {
  const bad = { ok: false, pass: false, failedScopes: null, reason: 'bad-input' };
  try {
    if (!isObj(input)) return { ...bad };
    const residuals = read(input, 'residuals');
    if (!isObj(residuals)) return { ...bad };
    const failedScopes = [];
    for (const scope of DATA_SCOPES) {
      if (!Object.prototype.hasOwnProperty.call(residuals, scope)) { failedScopes.push(scope); continue; }
      const n = read(residuals, scope);
      if (!(typeof n === 'number' && Number.isFinite(n) && Number.isInteger(n) && n >= 0)) return { ...bad };
      if (n !== 0) failedScopes.push(scope);
    }
    const pass = failedScopes.length === 0;
    return { ok: true, pass, failedScopes, reason: pass ? null : 'residuals-nonzero' };
  } catch { return { ...bad }; }
}

export function makeDeletionAudit(input) {
  const bad = (reason) => ({ ok: false, audit: null, reason });
  try {
    if (!isObj(input)) return bad('bad-input');
    const deletedAt = read(input, 'deletedAt');
    if (!isTime(deletedAt)) return bad('bad-deletedAt');
    const scopes = readScopes(read(input, 'scopes'));
    if (scopes === null) return bad('bad-scopes');
    return { ok: true, audit: { deletedAt, scopes, result: DELETION_AUDIT_RESULT }, reason: null };
  } catch { return bad('bad-input'); }
}

export function isMinimalAudit(audit) {
  try {
    if (!isObj(audit)) return false;
    const keys = Reflect.ownKeys(audit);
    for (let i = 0; i < keys.length; i++) {
      if (!isStr(keys[i]) || !DELETION_AUDIT_KEYS.includes(keys[i])) return false;
    }
    if (read(audit, 'result') !== DELETION_AUDIT_RESULT) return false;
    const deletedAt = read(audit, 'deletedAt');
    if (!isStr(deletedAt) && !(typeof deletedAt === 'number' && Number.isFinite(deletedAt))) return false;
    const scopes = read(audit, 'scopes');
    if (!isStrArr(scopes)) return false;
    return true;
  } catch { return false; }
}

export function crossEpochAccess(input) {
  const bad = { ok: false, allowed: false, reason: 'bad-input' };
  try {
    if (!isObj(input)) return { ...bad };
    const currentEpoch = read(input, 'currentEpoch');
    const eventEpoch = read(input, 'eventEpoch');
    if (!isEpoch(currentEpoch) || !isEpoch(eventEpoch)) return { ...bad };
    if (currentEpoch === eventEpoch) return { ok: true, allowed: true, reason: null };
    if (read(input, 'explicit') === true) return { ok: true, allowed: true, reason: null };
    return { ok: true, allowed: false, reason: 'cross-epoch-requires-explicit' };
  } catch { return { ...bad }; }
}
