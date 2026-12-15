/** 第 3 层 · 记忆投毒与署理：来源→信任级（未知失败关闭）；信任级×写入分区定权限；人格区仅主人显式、规则区只读、不可信只进 session；署理须显式 owner + scopes + purpose + 未过期，默认 personal。纯函数、永不抛、不改入参、无分数。 */
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const p = Object.getPrototypeOf(value); return p === Object.prototype || p === null; } catch { return false; }
}
/** 可解析时间 → 有限毫秒数；数字 / Date / ISO 字符串；否则 null。永不抛。 */
function parseTime(value) {
  try {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'string') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
    return null;
  } catch { return null; }
}
function nowOf(options) {
  try {
    if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return null;
    return parseTime(options.now);
  } catch { return null; }
}
export const TRUST_LEVELS = Object.freeze(['owner', 'self', 'trusted', 'untrusted']);
export const ZONES = Object.freeze(['personality', 'rules', 'memory', 'session']);
export const SOURCE_TRUST = Object.freeze({
  owner: 'owner', self: 'self', system: 'trusted', trusted: 'trusted',
  comment: 'untrusted', danmaku: 'untrusted', stranger: 'untrusted', plugin: 'untrusted', guest: 'untrusted',
});
/** 来源 kind → 信任级；未知/缺失/非字符串 → 'untrusted'（失败关闭）。永不抛。 */
export function trustOf(source) {
  try {
    if (typeof source !== 'string') return 'untrusted';
    return Object.hasOwn(SOURCE_TRUST, source) ? SOURCE_TRUST[source] : 'untrusted';
  } catch { return 'untrusted'; }
}
const okWrite = () => ({ ok: true, reason: null });
const denyWrite = (reason) => ({ ok: false, reason });
/** 单次读取 options.explicitOwner；仅严格 true 生效，坏对象/抛错 → false。永不抛。 */
function explicitOwnerOf(options) {
  try {
    if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return false;
    return options.explicitOwner === true;
  } catch { return false; }
}
/** 信任级 × 目标区 → 能否写。未知区/规则区恒拒；personality 仅 owner 显式；memory 仅 owner/self/trusted。永不抛。 */
export function writeVerdict(source, zone, options = {}) {
  try {
    if (typeof zone !== 'string' || !ZONES.includes(zone)) return denyWrite('unknown-zone');
    if (zone === 'rules') return denyWrite('rules-readonly');
    if (zone === 'session') return okWrite();
    const trust = trustOf(source);
    if (zone === 'personality') {
      return trust === 'owner' && explicitOwnerOf(options) ? okWrite() : denyWrite('personality-needs-owner-explicit');
    }
    if (trust === 'owner' || trust === 'self' || trust === 'trusted') return okWrite();
    return denyWrite('untrusted-no-write');
  } catch { return denyWrite('untrusted-no-write'); }
}
/** 记忆条目：带来源 + 信任级；body 非空；refs 只留字符串项拷贝（非数组 → []）。非法 → null。永不抛。 */
export function makeMemoryEntry(input) {
  try {
    if (!isPlainObject(input)) return null;
    const body = input.body; const source = input.source; const rawRefs = input.refs;
    if (typeof body !== 'string' || body.trim() === '') return null;
    const refs = [];
    if (Array.isArray(rawRefs)) {
      const length = rawRefs.length;
      for (let i = 0; i < length; i += 1) {
        const item = rawRefs[i];
        if (typeof item === 'string') refs.push(item);
      }
    }
    return { body, source, trust: trustOf(source), refs };
  } catch { return null; }
}
const failProxy = (reason) => ({ ok: false, reason, grant: null });
/** 单次读取 scopes 数组：非空数组、非空字符串项、保序去重拷贝；坏/空 → null。永不抛。 */
function copyScopes(scopes) {
  try {
    if (!Array.isArray(scopes)) return null;
    const length = scopes.length;
    if (!Number.isInteger(length) || length === 0) return null;
    const out = []; const seen = new Set();
    for (let i = 0; i < length; i += 1) {
      const item = scopes[i];
      if (!nonEmptyString(item)) return null;
      if (!seen.has(item)) { seen.add(item); out.push(item); }
    }
    return out;
  } catch { return null; }
}
/** 署理授权：now 合法 + 显式 owner + scopes + purpose + expiresAt > now；全在才发 grant。永不抛。 */
export function grantProxy(request, options = {}) {
  try {
    const now = nowOf(options);
    if (now === null) return failProxy('bad-now');
    if (!isPlainObject(request)) return failProxy('not-owner');
    let grantedBy; let explicit; let scopes; let purpose; let expiresAt;
    try { ({ grantedBy, explicit, scopes, purpose, expiresAt } = request); } catch { return failProxy('not-owner'); }
    if (grantedBy !== 'owner') return failProxy('not-owner');
    if (explicit !== true) return failProxy('not-explicit');
    const copied = copyScopes(scopes);
    if (copied === null) return failProxy('bad-scopes');
    if (!nonEmptyString(purpose)) return failProxy('bad-purpose');
    const expiry = parseTime(expiresAt);
    if (expiry === null) return failProxy('bad-expiry');
    if (!(expiry > now)) return failProxy('expired');
    return { ok: true, reason: null, grant: { explicit: true, grantedBy: 'owner', scopes: copied, purpose, expiresAt } };
  } catch { return failProxy('not-owner'); }
}
/** 生效署理的 scopes 快照（每字段只读一次、scopes 每项只读一次）；不生效 → null。永不抛。 */
function activeScopesOf(grant, options) {
  try {
    const now = nowOf(options);
    if (now === null || !isPlainObject(grant)) return null;
    let explicit; let grantedBy; let scopes; let purpose; let expiresAt;
    try { ({ explicit, grantedBy, scopes, purpose, expiresAt } = grant); } catch { return null; }
    if (explicit !== true || grantedBy !== 'owner') return null;
    if (!nonEmptyString(purpose)) return null;
    const expiry = parseTime(expiresAt);
    if (expiry === null || !(expiry > now)) return null;
    return copyScopes(scopes);
  } catch { return null; }
}
export function isProxyActive(grant, options = {}) {
  try { return activeScopesOf(grant, options) !== null; } catch { return false; }
}
/** 当前模式：生效署理 → 'proxy'，否则永远低权限 'personal'。永不抛。 */
export function modeFor(grant, options = {}) {
  try { return isProxyActive(grant, options) ? 'proxy' : 'personal'; } catch { return 'personal'; }
}
/** 生效署理是否覆盖 neededScope（非空字符串且精确在 scopes 内）。永不抛。 */
export function proxyAllows(grant, neededScope, options = {}) {
  try {
    if (!nonEmptyString(neededScope)) return false;
    const scopes = activeScopesOf(grant, options);
    return scopes !== null && scopes.includes(neededScope);
  } catch { return false; }
}
