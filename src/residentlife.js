/** 第 8 层 · H7 常驻层生命周期 + L2 占位（纯函数：永不抛、只读、不改入参、不读时钟；无 score）。 */

export const L0_INNER_LAYERS = Object.freeze(['anchor', 'relationship', 'promise', 'time-anchor', 'style']);
export const RESIDENT_CLOSE_REASONS = Object.freeze(['resolved', 'superseded', 'expired', 'revoked']);
export const SILENT_DROP = false;
export const EVICTED_DEGRADED_TO = 'pointer';
export const L2_PLACEHOLDER_TEMPLATE = '有 {n} 条更早的内容';

const isPlain = (v) => {
  try {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
};
const isNum = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const badClose = () => ({ ok: false, closed: false, reason: 'bad-input' });
const badEvict = () => ({ ok: false, kept: null, evicted: null, silentDrop: false, anchorsOverLimit: false, reason: 'bad-input' });
const badL2 = () => ({ ok: false, text: null, count: null });

export function closeVerdict(item) {
  try {
    if (!isPlain(item)) return badClose();
    if (item.resolved === true) return { ok: true, closed: true, reason: 'resolved' };
    const status = item.status;
    if (status === undefined || status === 'active') return { ok: true, closed: false, reason: null };
    if (typeof status === 'string' && RESIDENT_CLOSE_REASONS.includes(status)) return { ok: true, closed: true, reason: status };
    return { ok: false, closed: false, reason: 'bad-status' };
  } catch { return badClose(); }
}

export function evictResident(items, limit) {
  try {
    if (!Array.isArray(items) || !isNum(limit)) return badEvict();
    const byLayer = new Map(L0_INNER_LAYERS.map((l) => [l, []]));
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!isPlain(it)) continue;
      const id = it.id, layer = it.layer, tokens = it.tokens;
      if (typeof id !== 'string' || id.length === 0) continue;
      if (!L0_INNER_LAYERS.includes(layer)) continue;
      if (!isNum(tokens)) continue;
      byLayer.get(layer).push({ id, layer, tokens });
    }
    const kept = [], evicted = [];
    let anchorTokens = 0;
    for (const it of byLayer.get('anchor')) {
      anchorTokens += it.tokens;
      kept.push({ id: it.id, layer: it.layer, tokens: it.tokens });
    }
    const anchorsOverLimit = anchorTokens > limit;
    let remaining = Math.max(0, limit - anchorTokens);
    let stopped = false;
    for (const layer of L0_INNER_LAYERS) {
      if (layer === 'anchor') continue;
      for (const it of byLayer.get(layer)) {
        if (!stopped && it.tokens <= remaining) {
          remaining -= it.tokens;
          kept.push({ id: it.id, layer: it.layer, tokens: it.tokens });
        } else {
          stopped = true;
          evicted.push({ id: it.id, layer: it.layer, tokens: it.tokens, reason: 'budget', degradedTo: EVICTED_DEGRADED_TO });
        }
      }
    }
    return { ok: true, kept, evicted, silentDrop: SILENT_DROP, anchorsOverLimit, reason: null };
  } catch { return badEvict(); }
}

export function l2Placeholder(input) {
  try {
    if (!isPlain(input)) return badL2();
    const count = input.earlierCount;
    if (typeof count !== 'number' || !Number.isFinite(count) || !Number.isInteger(count) || count < 0) return badL2();
    if (count === 0) return { ok: true, text: null, count: 0 };
    return { ok: true, text: L2_PLACEHOLDER_TEMPLATE.replace('{n}', String(count)), count };
  } catch { return badL2(); }
}
