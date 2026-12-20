/**
 * 第 3 层 · 记忆投毒与写闸：来源→信任级（未知失败关闭）；信任级×写入分区定权限；
 * 人格区仅主人显式、规则区只读、不可信只进 session。纯函数、永不抛、不改入参、无分数。
 * 写闸只认 writeVerdict（toolnotes 的记忆区写入用）；旧署理段（grantProxy/isProxyActive/modeFor/proxyAllows，
 * 原供 authorityops.switchMode）随 authorityops 退役一并删除，见 docs/不可达模块清理与补缺审计-2026-12-20.md。
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const p = Object.getPrototypeOf(value); return p === Object.prototype || p === null; } catch { return false; }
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
