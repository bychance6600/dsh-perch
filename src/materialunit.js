/**
 * 第 5 层 · 素材统一（唯一出口）：来源（source_trust × visibility 正交）、内容（fidelity）、
 * 两个时间、隐私（内容维；文本闸与图像闸分离）、去重（URL 规范化 + content hash）。
 * 出处长在素材里；换渠道不改结构。纯函数、不改入参、不读时钟、无分数；永不抛。
 */
import { createHash } from 'node:crypto';
import { parseScope } from './acl.js';
import { classifyIntake } from './intake.js';

export const SOURCE_TRUSTS = Object.freeze(['owner', 'self', 'trusted', 'untrusted']);
export const FIDELITIES = Object.freeze(['original', 'transcript', 'summary', 'inference']);
export const PERCEIVED_AS = Object.freeze(['direct', 'user_injected']);
export const MATERIAL_KINDS = Object.freeze(['text', 'image', 'video', 'audio', 'page']);
export const PRIVACY_ACTIONS = Object.freeze(['allow', 'redact', 'reject']);
export const PRIVACY_REJECT_KINDS = Object.freeze(['id-card', 'chat-shot']);
export const PRIVACY_REDACT_KINDS = Object.freeze(['face', 'plate', 'qr']);

const IMAGE_ALIASES = Object.freeze({ idCard: 'id-card', chatShot: 'chat-shot' });

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try { for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false; return true; } catch { return false; }
}

function inList(list, value) { return typeof value === 'string' && list.includes(value); }
function nonEmptyString(value) { return typeof value === 'string' && value.length > 0; }
function parseableTime(value) { return typeof value === 'string' && !Number.isNaN(Date.parse(value)); }
function strOrNull(value) { return nonEmptyString(value) ? value : null; }

/** http/https 绝对 URL 规范化：host 小写、默认端口去除、去 hash、去尾斜杠（根保留）、query 按 key 稳定排序并去 utm_ 前缀与 fbclid；失败 null。永不抛。 */
export function canonicalUrl(url) {
  try {
    if (typeof url !== 'string') return null;
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    const pairs = [...u.searchParams.entries()].filter(([k]) => !k.startsWith('utm_') && k !== 'fbclid');
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    u.search = '';
    for (const [k, v] of pairs) u.searchParams.append(k, v);
    return u.href;
  } catch { return null; }
}

/**
 * 素材短摘要：sha256 hex 前 16 位；字符串原样，非串基本类型 String，对象 JSON.stringify（失败/undefined → ''）；永不抛。
 * 只用于素材去重与短引用（material.contentHash 字段、dedupeKey 的 `h:` key、textperceive 的 drillRef 尾段）；
 * 不规范化、不抛错、无 `sha256:` 前缀、不是完整摘要。与 indexing.normalizedTextHash（NFKC+trim+折叠+小写后的
 * 完整 sha256，带 `sha256:` 前缀，非字符串抛 E_BAD_ARGUMENT，只供 episode 文本去重）同名旧称不同义，已分开命名。
 */
export function contentHash(value) {
  let s = '';
  try {
    if (typeof value === 'string') s = value;
    else if (value !== null && typeof value === 'object') {
      try { const j = JSON.stringify(value); s = typeof j === 'string' ? j : ''; } catch { s = ''; }
    } else s = String(value);
  } catch { s = ''; }
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}

/** contentHash 优先 → originUrl 规范化 → null。永不抛。 */
export function dedupeKey(material) {
  try {
    if (!isPlainObject(material)) return null;
    const h = material.contentHash;
    if (nonEmptyString(h)) return `h:${h}`;
    const u = canonicalUrl(material.originUrl);
    return u === null ? null : `u:${u}`;
  } catch { return null; }
}

/** 保序按 dedupeKey 去重；无 key 各自保留；坏 list → ok:false。永不抛。 */
export function dedupeMaterials(list) {
  try {
    if (!Array.isArray(list)) return { ok: false, kept: null, removed: null };
    const kept = [];
    const removed = [];
    const seen = new Set();
    for (let i = 0; i < list.length; i += 1) {
      let item;
      try { item = list[i]; } catch { item = undefined; }
      const key = dedupeKey(item);
      if (key === null) { kept.push(item); continue; }
      if (seen.has(key)) removed.push(item);
      else { seen.add(key); kept.push(item); }
    }
    return { ok: true, kept, removed };
  } catch { return { ok: false, kept: null, removed: null }; }
}

/** 校验并产出标准素材（新对象，未知字段丢弃）；失败只给 reason。永不抛。 */
export function makeMaterial(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, reason: 'bad-input' };
    const kind = input.kind;
    if (!inList(MATERIAL_KINDS, kind)) return { ok: false, reason: 'bad-kind' };
    const sourceTrust = input.source_trust;
    if (!inList(SOURCE_TRUSTS, sourceTrust)) return { ok: false, reason: 'bad-trust' };
    const visibility = input.visibility;
    if (parseScope(visibility) === null) return { ok: false, reason: 'bad-visibility' };
    const fidelity = input.fidelity;
    if (!inList(FIDELITIES, fidelity)) return { ok: false, reason: 'bad-fidelity' };
    const perceivedAt = input.perceivedAt;
    if (!parseableTime(perceivedAt)) return { ok: false, reason: 'bad-perceivedAt' };
    const channel = input.channel;
    if (!nonEmptyString(channel)) return { ok: false, reason: 'bad-channel' };
    const rawPerceivedAs = input.perceivedAs;
    const perceivedAs = rawPerceivedAs === undefined ? 'direct' : rawPerceivedAs;
    if (!inList(PERCEIVED_AS, perceivedAs)) return { ok: false, reason: 'bad-perceivedAs' };
    const rawPublishedAt = input.publishedAt;
    const hasPublished = rawPublishedAt !== undefined && rawPublishedAt !== null;
    if (hasPublished && !parseableTime(rawPublishedAt)) return { ok: false, reason: 'bad-publishedAt' };
    const publishedAt = hasPublished ? rawPublishedAt : null;
    const rawOriginUrl = input.originUrl;
    const hasOrigin = rawOriginUrl !== undefined && rawOriginUrl !== null && rawOriginUrl !== '';
    const originUrl = hasOrigin ? canonicalUrl(rawOriginUrl) : null;
    if (hasOrigin && originUrl === null) return { ok: false, reason: 'bad-url' };
    const body = strOrNull(input.body);
    const text = strOrNull(input.text);
    const mediaRef = strOrNull(input.mediaRef);
    if (body === null && text === null && mediaRef === null) return { ok: false, reason: 'no-content' };
    const id = input.id;
    const looked = input.looked;
    return {
      ok: true,
      material: {
        id: typeof id === 'string' ? id : null,
        kind, source_trust: sourceTrust, visibility, fidelity, perceivedAs, channel,
        perceivedAt, publishedAt, originUrl, body, text, mediaRef,
        looked: typeof looked === 'boolean' ? looked : null,
        contentHash: contentHash(body || text || mediaRef),
      },
    };
  } catch { return { ok: false, reason: 'bad-input' }; }
}

/** 检测结果 → 图像内容维处置：reject 类优先，其次 redact，否则 allow；坏输入 fail-closed → reject。永不抛。 */
export function privacyImageVerdict(findings) {
  try {
    if (!isPlainObject(findings)) return { action: 'reject', kinds: [] };
    const counts = Object.create(null);
    const keys = [...PRIVACY_REJECT_KINDS, ...PRIVACY_REDACT_KINDS, ...Object.keys(IMAGE_ALIASES)];
    for (const key of keys) {
      const n = findings[key];
      if (typeof n === 'number' && n > 0) {
        const k = IMAGE_ALIASES[key] || key;
        counts[k] = (counts[k] || 0) + n;
      }
    }
    const rejects = PRIVACY_REJECT_KINDS.filter((k) => counts[k] > 0);
    const redacts = PRIVACY_REDACT_KINDS.filter((k) => counts[k] > 0);
    const kinds = [...rejects, ...redacts];
    if (rejects.length > 0) return { action: 'reject', kinds };
    if (redacts.length > 0) return { action: 'redact', kinds };
    return { action: 'allow', kinds: [] };
  } catch { return { action: 'reject', kinds: [] }; }
}

/** 文本闸：走 classifyIntake；drop 时不外泄原文，intake 只留 decision/reason。永不抛。 */
export function gateMaterial(material) {
  try {
    if (!isPlainObject(material)) return { ok: false, reason: 'bad-input', intake: null };
    const text = material.text ?? material.body ?? '';
    const result = classifyIntake(text);
    if (result.decision === 'drop') {
      return { ok: false, reason: 'intake-drop', intake: { decision: 'drop', reason: result.reason } };
    }
    return { ok: true, reason: null, intake: { decision: 'pass', reason: null } };
  } catch { return { ok: false, reason: 'bad-input', intake: null }; }
}

/** 可见性：material 普通对象 + visibility 合法 scope + readScopes 字符串数组 → readScopes.includes(visibility)；坏 → false。永不抛。 */
export function materialVisible(material, readScopes) {
  try {
    if (!isPlainObject(material)) return false;
    const visibility = material.visibility;
    if (typeof visibility !== 'string' || parseScope(visibility) === null) return false;
    if (!isStringArray(readScopes)) return false;
    return readScopes.includes(visibility);
  } catch { return false; }
}
