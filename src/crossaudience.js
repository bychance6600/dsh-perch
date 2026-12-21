/**
 * 第 3 层补（core-130）：跨人泄露检测（crossAudienceCheck）。
 * 纯函数：不写盘、不读时钟、不联网、不改入参、无分数、永不抛。
 * 返回值只含 4 字段，不回显对照文本/片段/来源 audience。
 */
export const DEFAULT_WINDOW = 6;
export const DEFAULT_THRESHOLD = 1;
export const POOL_DAYS = 30;
export const POOL_MAX = 500;
export const CROSS_REFUSAL = '这件事我不方便说';

const DAY_MS = 86400000;
const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
const isArray = (v) => safe(() => Array.isArray(v), false);
const isObjLike = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
const pass = () => ({ hit: false, action: 'pass', publicText: null, reasonCode: null });
const block = () => ({ hit: true, action: 'block', publicText: CROSS_REFUSAL, reasonCode: 'cross-audience' });

function toTs(v) {
  try {
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    if (v instanceof Date) { const t = v.getTime(); return Number.isFinite(t) ? t : NaN; }
    if (typeof v === 'string') {
      if (v.trim() === '') return NaN;
      const t = Date.parse(v);
      return Number.isFinite(t) ? t : NaN;
    }
    return NaN;
  } catch { return NaN; }
}

export function normalizeForMatch(text) {
  return safe(() => {
    if (typeof text !== 'string') return '';
    return text.normalize('NFKC').replace(/\s|\p{P}/gu, '');
  }, '');
}

export function crossAudienceCheck(text, targetAudience, pool, options = {}) {
  try {
    const out = normalizeForMatch(text);
    if (out === '') return pass();
    if (typeof targetAudience !== 'string' || targetAudience === '') return pass();
    if (!isArray(pool)) return pass();

    const w = safe(() => options.window, undefined);
    const window = typeof w === 'number' && Number.isInteger(w) && w >= 2 ? w : DEFAULT_WINDOW;
    const th = safe(() => options.threshold, undefined);
    const threshold = typeof th === 'number' && Number.isInteger(th) && th > 0 ? th : DEFAULT_THRESHOLD;

    // 出站文本的 window 窗口集合：与对照文本窗口比对为 O(n)，避免 O(n*m)
    const wins = new Set();
    for (let i = 0; i + window <= out.length; i++) wins.add(out.slice(i, i + window));
    if (wins.size === 0) return pass();

    let hits = 0;
    const len = safe(() => pool.length, 0);
    for (let i = 0; i < len; i++) {
      let n;
      try {
        const item = pool[i];
        if (!isObjLike(item)) continue;
        const audience = item.audience;
        if (audience === targetAudience) continue; // 同 audience 豁免
        n = normalizeForMatch(item.text); // audience 非串/缺 → 继续检
      } catch { continue; } // 坏项（取值抛错等）跳过
      if (n.length < window) continue; // <window 字不检
      for (let j = 0; j + window <= n.length; j++) {
        if (wins.has(n.slice(j, j + window))) { hits++; break; } // 逐项计，最多 1
      }
      if (hits >= threshold) return block();
    }
    return pass();
  } catch { return pass(); }
}

export function recentPool(pool, options = {}) {
  try {
    if (!isArray(pool)) return [];
    const now = toTs(safe(() => options.now, null));
    if (!Number.isFinite(now)) return [];
    const d = safe(() => options.days, POOL_DAYS);
    const days = typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : POOL_DAYS;
    const m = safe(() => options.max, POOL_MAX);
    let max = typeof m === 'number' && Number.isFinite(m) && m > 0 ? Math.floor(m) : POOL_MAX;
    if (max < 1) max = 1;
    const cutoff = days * DAY_MS;

    const kept = [];
    const len = safe(() => pool.length, 0);
    for (let i = 0; i < len; i++) {
      try {
        const item = pool[i];
        if (!isObjLike(item)) continue;
        const ts = toTs(item.ts); // ts 只读一次
        if (!Number.isFinite(ts)) continue;
        if (now - ts > cutoff) continue;
        kept.push({ item, ts });
      } catch { continue; }
    }
    kept.sort((a, b) => b.ts - a.ts);
    return kept.slice(0, max).map((p) => p.item);
  } catch { return []; }
}
