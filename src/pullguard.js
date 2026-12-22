/**
 * 第 5 层 · 其他洞（core-150）：pull 前置守卫（SSRF 字面判定 / 重定向跳数 / 授权与费用）、
 * 并发闸、取消计划、缓存键、降级路径与留存范围。纯函数；永不抛；只读；不改入参；
 * 不读时钟；不联网；不做 DNS（解析后复检归集成层）；无分数。
 */

export const ALLOWED_SCHEMES = Object.freeze(['http', 'https']);
export const MAX_REDIRECTS = 3;
export const PULL_TIMEOUT_MS = 15000;
export const PULL_MAX_RETRIES = 2;
export const MAX_CONCURRENCY = 2;
export const CANCEL_REASONS = Object.freeze(['user-left', 'timeout', 'shutdown']);
export const CACHE_KINDS = Object.freeze(['storyboard', 'transcript']);
export const DEGRADE_MODES = Object.freeze(['normal', 'live-snapshot', 'no-audio', 'transcode-fallback', 'unavailable']);
export const RETENTION_SCOPES = Object.freeze(['audio', 'transcript', 'storyboard', 'face-crop']);

const OPERATIONS = Object.freeze(['text', 'image', 'video', 'audio']);
const EXPENSIVE_OPS = Object.freeze(['video', 'audio']);
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
function privateIPv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => n > 255)) return null;
  const [a, b] = nums;
  const priv = a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || a >= 224;
  return priv;
}
function parseIPv6(host) {
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const parse = (s) => {
    if (s === '') return [];
    const out = [];
    const parts = s.split(':');
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.includes('.')) {
        if (i !== parts.length - 1) return null;
        const oct = p.split('.');
        if (oct.length !== 4 || !oct.every((o) => /^\d{1,3}$/.test(o))) return null;
        const o = oct.map(Number);
        if (o.some((n) => n > 255)) return null;
        out.push((o[0] << 8) | o[1], (o[2] << 8) | o[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
        out.push(parseInt(p, 16));
      }
    }
    return out;
  };
  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...new Array(fill).fill(0), ...tail];
}
function privateIPv6(host) {
  const g = parseIPv6(host);
  if (!g) return true;
  if (g.every((x) => x === 0)) return true;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  if ((g[0] & 0xffc0) === 0xfe80) return true;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const v4 = `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
    return privateIPv4(v4) === true;
  }
  return false;
}

function isPrivateHost(host) {
  const h = host.endsWith('.') ? host.slice(0, -1) : host;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === 'metadata.google.internal' || h === 'metadata' || h === 'instance-data') return true;
  if (h.endsWith('.internal')) return true;
  if (h.includes(':')) return privateIPv6(h);
  const v4 = privateIPv4(h);
  return v4 === true;
}

/** 只 http/https，无 userinfo，host 非内网/元数据/字面私网 IP。永不抛。 */
export function checkPullUrl(url) {
  try {
    if (typeof url !== 'string' || url.length === 0) return { ok: false, reason: 'bad-url' };
    let parsed;
    try { parsed = new URL(url); } catch { return { ok: false, reason: 'bad-url' }; }
    const scheme = parsed.protocol.slice(0, -1).toLowerCase();
    if (!ALLOWED_SCHEMES.includes(scheme)) return { ok: false, reason: 'bad-scheme' };
    if (parsed.username !== '' || parsed.password !== '') return { ok: false, reason: 'bad-url' };
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (isPrivateHost(host)) return { ok: false, reason: 'private-host' };
    return { ok: true, reason: null };
  } catch { return { ok: false, reason: 'bad-url' }; }
}

/** 每跳都过 checkPullUrl；跳数 = len - 1 ≤ MAX_REDIRECTS。永不抛。 */
export function checkRedirectChain(urls) {
  try {
    if (!Array.isArray(urls) || urls.length === 0) return { ok: false, hops: null, reason: 'bad-input' };
    for (let i = 0; i < urls.length; i++) {
      const r = checkPullUrl(urls[i]);
      if (!r.ok) return { ok: false, hops: i, reason: r.reason };
    }
    const hops = urls.length - 1;
    if (hops > MAX_REDIRECTS) return { ok: false, hops, reason: 'too-many-redirects' };
    return { ok: true, hops, reason: null };
  } catch { return { ok: false, hops: null, reason: 'bad-input' }; }
}

/** pull 准入：url → redirects → operation → budget → authorized；过了给超时/重试配置。永不抛。 */
export function pullVerdict(input) {
  const bad = (reason) => ({ ok: false, reason, timeoutMs: null, maxRetries: null });
  try {
    if (!isPlainObject(input)) return bad('bad-input');
    const url = input.url;
    const urlVerdict = checkPullUrl(url);
    if (!urlVerdict.ok) return bad(urlVerdict.reason);
    const redirects = input.redirects === undefined ? [] : input.redirects;
    if (!Array.isArray(redirects)) return bad('bad-input');
    const chain = checkRedirectChain([url, ...redirects]);
    if (!chain.ok) return bad(chain.reason);
    const operation = input.operation;
    if (!OPERATIONS.includes(operation)) return bad('bad-input');
    if (EXPENSIVE_OPS.includes(operation) && input.budgetOk !== true) return bad('no-budget');
    if (input.authorized !== true) return bad('not-authorized');
    return { ok: true, reason: null, timeoutMs: PULL_TIMEOUT_MS, maxRetries: PULL_MAX_RETRIES };
  } catch { return bad('bad-input'); }
}

/** 并发闸：active 有限非负整数，max 有限正整数（坏 → 2），active < max。永不抛。 */
export function concurrencyGate(active, max = MAX_CONCURRENCY) {
  try {
    if (!Number.isInteger(active) || active < 0) return false;
    const limit = Number.isInteger(max) && max > 0 ? max : MAX_CONCURRENCY;
    return active < limit;
  } catch { return false; }
}

/** 取消计划：坏输入 fail-safe 取消；taskId 非空串、reason ∈ CANCEL_REASONS。永不抛。 */
export function cancelPlan(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, cancel: true, taskId: null, reason: 'bad-input' };
    const taskId = input.taskId;
    if (typeof taskId !== 'string' || taskId.length === 0) {
      return { ok: false, cancel: true, taskId: null, reason: 'bad-task' };
    }
    const reason = input.reason;
    if (typeof reason !== 'string' || !CANCEL_REASONS.includes(reason)) {
      return { ok: false, cancel: true, taskId, reason: 'bad-reason' };
    }
    return { ok: true, cancel: true, taskId, reason };
  } catch { return { ok: false, cancel: true, taskId: null, reason: 'bad-input' }; }
}

/** 缓存键：kind ∈ CACHE_KINDS 且 contentHash 非空串 → `${kind}:${contentHash}`，否则 null。永不抛。 */
export function cacheKey(input) {
  try {
    if (!isPlainObject(input)) return null;
    const kind = input.kind;
    const contentHash = input.contentHash;
    if (typeof kind !== 'string' || !CACHE_KINDS.includes(kind)) return null;
    if (typeof contentHash !== 'string' || contentHash.length === 0) return null;
    return `${kind}:${contentHash}`;
  } catch { return null; }
}

/** 降级：drm→live→noAudio→weirdCodec→normal；坏输入 unavailable/bad-input。永不抛。 */
export function degradeVerdict(input) {
  try {
    if (!isPlainObject(input)) return { mode: 'unavailable', reason: 'bad-input', ok: false };
    if (input.drm === true) return { mode: 'unavailable', reason: 'drm', ok: false };
    if (input.isLive === true) return { mode: 'live-snapshot', reason: 'live', ok: true };
    if (input.noAudio === true) return { mode: 'no-audio', reason: 'no-audio', ok: true };
    if (input.weirdCodec === true) return { mode: 'transcode-fallback', reason: 'weird-codec', ok: true };
    return { mode: 'normal', reason: null, ok: true };
  } catch { return { mode: 'unavailable', reason: 'bad-input', ok: false }; }
}
