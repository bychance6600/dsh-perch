/**
 * 第 3 层 · 权限定权：可信宿主上下文定阅读者与默认读取范围；主动查阅私聊需显式授权（仅 person:*、
 * 非空 purpose、有期限的 expiresAt），过期或换实例即失效。
 * - readerFromHost 只认 hostContext 的 authenticated / viewer / instanceId，不读页面自报字段；
 *   身份或绑定不明 → null（调用方停止读取）；默认 owner=['public','owner']、guest=['public']。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏输入 / 稀疏数组 / getter 抛错 / 撤销 Proxy 永不抛；无分数键。
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const PRIVATE_SCOPE = /^person:.+$/;
const fail = (reason) => ({ ok: false, reason, grant: null });

function copyStrings(value) {
  return Array.from(value);
}

function validPrivateScopes(scopes) {
  try {
    if (!Array.isArray(scopes) || scopes.length === 0) return false;
    for (let i = 0; i < scopes.length; i += 1) {
      if (typeof scopes[i] !== 'string' || !PRIVATE_SCOPE.test(scopes[i])) return false;
    }
    return true;
  } catch { return false; }
}

/** 可解析时间 → 有限毫秒数；否则 null。接受有限数字 / Date / 可解析字符串。永不抛。 */
function parseTime(value) {
  try {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'string') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
    return null;
  } catch { return null; }
}

/** 从 options 的 now 取有限毫秒数；缺/错/getter 抛错 → null。永不抛。 */
function nowOf(options) {
  try {
    if (options === null || options === undefined) return null;
    if (typeof options !== 'object' && typeof options !== 'function') return null;
    return parseTime(options.now);
  } catch { return null; }
}

function readReaderCore(reader) {
  if (!isPlainObject(reader)) return null;
  const viewer = reader.viewer;
  const instanceId = reader.instanceId;
  if (viewer !== 'owner' && viewer !== 'guest') return null;
  if (!nonEmptyString(instanceId)) return null;
  return { viewer, instanceId };
}

function ownerReader(reader) {
  try {
    const core = readReaderCore(reader);
    return core !== null && core.viewer === 'owner' ? core : null;
  } catch { return null; }
}

/** 可信宿主上下文 → 阅读者；缺认证 / viewer 非法 / instanceId 非非空字符串 → null。永不抛。 */
export function readerFromHost(hostContext) {
  try {
    const core = readReaderCore(hostContext);
    if (core === null) return null;
    if (hostContext.authenticated !== true) return null;
    return { viewer: core.viewer, instanceId: core.instanceId, defaultScopes: defaultScopesFor(core.viewer) };
  } catch { return null; }
}

/** 默认读取范围（新数组）：owner → ['public','owner']；guest → ['public']；其它 → []。永不抛。 */
export function defaultScopesFor(viewer) {
  if (viewer === 'owner') return ['public', 'owner'];
  if (viewer === 'guest') return ['public'];
  return [];
}

/** 默认范围能不能读这个 scope（person:* / group:* 恒 false）。永不抛。 */
export function isDefaultReadable(reader, scope) {
  try {
    if (!isPlainObject(reader)) return false;
    const viewer = reader.viewer;
    if (viewer !== 'owner' && viewer !== 'guest') return false;
    if (typeof scope !== 'string') return false;
    return defaultScopesFor(viewer).includes(scope);
  } catch { return false; }
}

/**
 * 主人主动查阅私聊的授权：仅 owner、仅 person:*、非空 purpose、expiresAt 严格 > now。
 * 通过 → { ok:true, reason:null, grant }；否则 { ok:false, reason, grant:null }。永不抛。
 */
export function grantReview(reader, request, options = {}) {
  try {
    if (!isPlainObject(reader)) return fail('bad-reader');
    let viewer; let instanceId;
    try { viewer = reader.viewer; instanceId = reader.instanceId; } catch { return fail('bad-reader'); }
    if (viewer !== 'owner' && viewer !== 'guest') return fail('bad-reader');
    if (viewer !== 'owner') return fail('not-owner');
    if (!nonEmptyString(instanceId)) return fail('bad-reader');
    const now = nowOf(options);
    if (now === null) return fail('bad-now');
    if (!isPlainObject(request)) return fail('bad-request');
    const { scopes, purpose, expiresAt } = request;
    if (!validPrivateScopes(scopes)) return fail('scope-not-private');
    if (!nonEmptyString(purpose)) return fail('bad-purpose');
    const expiry = parseTime(expiresAt);
    if (expiry === null) return fail('bad-expiry');
    if (!(expiry > now)) return fail('expired');
    const grant = { viewer: 'owner', instanceId, scopes: copyStrings(scopes), purpose, expiresAt };
    return { ok: true, reason: null, grant };
  } catch { return fail('bad-request'); }
}

/**
 * 当前生效的主动查阅 scope：只收同实例、owner、未过期（expiresAt > now）、scopes 全为合法 person:*
 * 的 grant；保序去重；坏项跳过。grants 非数组 / now 非法 / reader 非 owner → []。永不抛。
 */
export function activeReviewScopes(reader, grants, options = {}) {
  try {
    const core = ownerReader(reader);
    if (core === null) return [];
    const now = nowOf(options);
    if (now === null) return [];
    if (!Array.isArray(grants)) return [];
    const out = [];
    const seen = new Set();
    const length = grants.length;
    for (let i = 0; i < length; i += 1) {
      try {
        const grant = grants[i];
        if (!isPlainObject(grant) || grant.viewer !== 'owner' || grant.instanceId !== core.instanceId) continue;
        const expiry = parseTime(grant.expiresAt);
        if (expiry === null || !(expiry > now)) continue;
        const scopes = grant.scopes;
        if (!validPrivateScopes(scopes)) continue;
        for (let j = 0; j < scopes.length; j += 1) {
          if (!seen.has(scopes[j])) { seen.add(scopes[j]); out.push(scopes[j]); }
        }
      } catch { /* 坏项跳过 */ }
    }
    return out;
  } catch { return []; }
}

/** 生效读取范围：默认 ∪ 当前生效的主动查阅授权（保序去重，default 在前）；坏 reader → []。永不抛。 */
export function effectiveScopes(reader, grants, options = {}) {
  try {
    const core = readReaderCore(reader);
    if (core === null) return [];
    const out = [];
    const seen = new Set();
    for (const scope of defaultScopesFor(core.viewer)) { seen.add(scope); out.push(scope); }
    for (const scope of activeReviewScopes(reader, grants, options)) {
      if (!seen.has(scope)) { seen.add(scope); out.push(scope); }
    }
    return out;
  } catch { return []; }
}
