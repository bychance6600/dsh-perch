/** 第 5 层 · 来源采集器策略（core-190）：纯函数、零依赖、永不抛、不改入参；配额合并；黑名单/时段只拦逛列表。 */
import { canonicalUrl } from './materialunit.js';
export const SOURCE_NAMES = Object.freeze(['bilibili', 'douyin']);
export const ROAM_ACTIONS = Object.freeze({ bilibili: Object.freeze(['home', 'rank', 'search', 'video', 'comments', 'hot']), douyin: Object.freeze(['home', 'search', 'video', 'comments', 'hot']) });
export const ROAM_LIST_WHATS = Object.freeze(['home', 'rank', 'search', 'hot']);
export const DAILY_ROAM_QUOTA_MAX = 6, ROAM_MAX_ITEMS = 10, SHORT_VIDEO_SECONDS = 60, DETAIL_MAX_DESC_CHARS = 200, RISK_COOLDOWN_MS = 30 * 60 * 1000;
const S = (v) => (typeof v === 'string' ? v : ''), N = (v, d = null) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const has = (arr, v) => typeof v === 'string' && arr.includes(v);
const firstStr = (...vals) => { for (const v of vals) if (typeof v === 'string' && v !== '') return v; return ''; };

const clampQuota = (q) => (Number.isInteger(q) && q >= 0 ? Math.min(q, DAILY_ROAM_QUOTA_MAX) : DAILY_ROAM_QUOTA_MAX);
/** 风控后减半试探额度：quota 先 clamp 0..6；0→0，其余 max(1, floor(q/2))；坏 quota 按 6 算。 */
export function floorQuotaAfterRisk(quota) { try { const cap = clampQuota(quota); return cap === 0 ? 0 : Math.max(1, Math.floor(cap / 2)); } catch { return 3; } } export const FLOOR_QUOTA_AFTER_RISK = floorQuotaAfterRisk;
/** 只有逛列表（home/rank/search/hot）才扣配额、受时段与黑名单；video/comments 不算。 */
export function isRoamList(what) { try { return typeof what === 'string' && ROAM_LIST_WHATS.includes(what); } catch { return false; } }
function strList(v) {
  const out = []; try { if (Array.isArray(v)) for (let i = 0; i < v.length; i += 1) { let x; try { x = v[i]; } catch { continue; } if (typeof x === 'string' && x !== '') out.push(x); } } catch { /* 空 */ } return out;
}
function readBlacklist(bl) {
  try { if (bl === null || typeof bl !== 'object') return { keywords: [], uploaders: [] }; return { keywords: strList(bl.keywords), uploaders: strList(bl.uploaders) }; } catch { return { keywords: [], uploaders: [] }; }
}
/** 只对逛列表生效：关键词（title/desc 原样子串）、UP 主（仅 B 站）、太短（<shortVideoSeconds，默认 60s）丢；坏条目跳过；上限 10。非逛→原样浅拷贝。 */
export function filterRoamItems(items, options) {
  try {
    if (!Array.isArray(items)) return { ok: false, why: 'bad-input' };
    const o = options !== null && typeof options === 'object' ? options : {};
    if (!isRoamList(o.what)) {
      const copy = []; for (let i = 0; i < items.length; i += 1) { try { copy.push(items[i]); } catch { /* skip */ } }
      return { ok: true, items: copy, filtered: 0 };
    }
    const bl = readBlacklist(o.blacklist), max = Number.isInteger(o.max) && o.max >= 0 ? o.max : ROAM_MAX_ITEMS;
    const shortSec = Number.isFinite(o.shortVideoSeconds) && o.shortVideoSeconds >= 0 ? o.shortVideoSeconds : SHORT_VIDEO_SECONDS;
    const kept = []; let filtered = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (kept.length >= max) break;
      let it; try { it = items[i]; } catch { filtered += 1; continue; }
      if (it === null || typeof it !== 'object' || Array.isArray(it)) { filtered += 1; continue; }
      let title, desc, author, uploader, dur;
      try { title = S(it.title); desc = S(it.desc); author = S(it.author); uploader = S(it.uploader); dur = N(it.durationSec); } catch { filtered += 1; continue; }
      const drop = bl.keywords.some((k) => title.includes(k) || desc.includes(k))
        || (o.source === 'bilibili' && ((author !== '' && bl.uploaders.includes(author)) || (uploader !== '' && bl.uploaders.includes(uploader))))
        || (dur !== null && dur < shortSec);
      if (drop) { filtered += 1; continue; }
      kept.push(it);
    }
    return { ok: true, items: kept, filtered };
  } catch { return { ok: false, why: 'bad-input' }; }
}
function toMs(v) { try { if (typeof v === 'number' && Number.isFinite(v)) return v; if (v instanceof Date) { const t = v.getTime(); return Number.isFinite(t) ? t : 0; } } catch { /* 0 */ } return 0; }
/** 归一 state {day, used, riskUntil, riskHalved}；换日重置 used/riskUntil/riskHalved。 */
export function normalizeState(state, day) {
  try {
    const st = state !== null && typeof state === 'object' ? state : {};
    let stDay = '', used = 0, riskUntil = 0, riskHalved = false;
    try { stDay = S(st.day); used = Number.isInteger(st.used) && st.used >= 0 ? st.used : 0; riskUntil = N(st.riskUntil, 0); riskHalved = st.riskHalved === true; }
    catch { stDay = ''; used = 0; riskUntil = 0; riskHalved = false; }
    const d = typeof day === 'string' ? day : stDay; return d !== stDay ? { day: d, used: 0, riskUntil: 0, riskHalved: false } : { day: stDay, used, riskUntil, riskHalved };
  } catch { return { day: '', used: 0, riskUntil: 0, riskHalved: false }; }
}
/** 唯一结算：非逛不扣不检；逛先查风控冷却，再查额度（ok!==true 失败不扣），ok===true 扣 1。 */
export function settleRoam(state, params) {
  try {
    const p = params !== null && typeof params === 'object' ? params : {};
    const cur = normalizeState(state, typeof p.day === 'string' ? p.day : undefined);
    if (!isRoamList(p.what)) return { state: cur, allowed: true };
    const quota = clampQuota(p.dailyQuota);
    if (toMs(p.now) < cur.riskUntil) return { state: cur, allowed: false, why: 'risk-cooldown' };
    if (p.ok !== true) return { state: cur, allowed: true };
    const limit = cur.riskHalved ? (quota === 0 ? 0 : Math.max(1, Math.floor(quota / 2))) : quota;
    if (cur.used >= limit) return { state: cur, allowed: false, why: 'quota' };
    return { state: { ...cur, used: cur.used + 1 }, allowed: true };
  } catch { return { state: { day: '', used: 0, riskUntil: 0, riskHalved: false }, allowed: false, why: 'bad-input' }; }
}
/** 被限 → 冷却 now+cooldownMs + 减半（riskHalved 到换日才清）。 */
export function markRisk(state, options) {
  try {
    const o = options !== null && typeof options === 'object' ? options : {};
    const cur = normalizeState(state, typeof o.day === 'string' ? o.day : undefined);
    const cd = typeof o.cooldownMs === 'number' && Number.isFinite(o.cooldownMs) && o.cooldownMs >= 0 ? o.cooldownMs : RISK_COOLDOWN_MS;
    return { ...cur, riskUntil: toMs(o.now) + cd, riskHalved: true };
  } catch { return { day: '', used: 0, riskUntil: RISK_COOLDOWN_MS, riskHalved: true }; }
}
/** 风控冷却中 → true。 */
export function riskVisible(state, now) { try { if (state === null || typeof state !== 'object') return false; return toMs(now) < N(state.riskUntil, 0); } catch { return false; } }
/** 上网时段：只拦逛；{start,end} 0–23 左闭右开、跨午夜、start===end 全天；缺省/坏 window→不拦；坏 hour→false。 */
export function windowAllowed(what, hour, window) {
  try {
    if (!isRoamList(what)) return true;
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return false;
    if (window === null || typeof window !== 'object') return true;
    const { start, end } = window;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > 23 || end < 0 || end > 23) return true;
    if (start === end) return true;
    return start < end ? (hour >= start && hour < end) : (hour >= start || hour < end);
  } catch { return true; }
}
/** 分钟精度的上网时段（世界设置的 hh:mm）：只拦逛；{startMin,endMin} 0–1439 左闭右开、跨午夜、start===end 全天；缺省/坏 window→不拦；坏 minute→false。 */
export function windowAllowsAt(what, minute, window) {
  try {
    if (!isRoamList(what)) return true;
    if (!Number.isInteger(minute) || minute < 0 || minute > 1439) return false;
    if (window === null || typeof window !== 'object') return true;
    const { startMin, endMin } = window;
    if (!Number.isInteger(startMin) || !Number.isInteger(endMin) || startMin < 0 || startMin > 1439 || endMin < 0 || endMin > 1439) return true;
    if (startMin === endMin) return true;
    return startMin < endMin ? (minute >= startMin && minute < endMin) : (minute >= startMin || minute < endMin);
  } catch { return true; }
}
function itemKey(item) {
  try {
    if (item === null || typeof item !== 'object') return null;
    const u = canonicalUrl(item.url); if (typeof u === 'string') return 'u:' + u;
    const r = item.id, id = typeof r === 'string' && r !== '' ? r : (typeof r === 'number' && Number.isFinite(r) ? String(r) : '');
    return id !== '' ? 'i:' + id : null;
  } catch { return null; }
}
function normSeenKey(entry) {
  try {
    if (typeof entry !== 'string' || entry === '') return null;
    if (entry.startsWith('u:') || entry.startsWith('i:')) return entry;
    const u = canonicalUrl(entry); return typeof u === 'string' ? 'u:' + u : entry;
  } catch { return null; }
}
/** 已看列表上限（look-state.json 持久化只留最近这么多条，防止无限膨胀）。 */
export const LOOK_SEEN_MAX = 500;
/** 按规范化 url 或 id 去重（见过/本批重复丢）；seenIds 数组/Set → 保序去重新数组（最多最近 LOOK_SEEN_MAX 条）。 */
export function dedupeSeen(items, seenIds) {
  try {
    if (!Array.isArray(items)) return { items: [], seenIds: [] };
    const keys = [], seen = new Set();
    const add = (k) => { if (k !== null && !seen.has(k)) { seen.add(k); keys.push(k); } };
    try { if (seenIds && typeof seenIds !== 'string' && typeof seenIds[Symbol.iterator] === 'function') for (const e of seenIds) add(normSeenKey(e)); } catch { /* 空 */ }
    const out = [];
    for (let i = 0; i < items.length; i += 1) {
      let it; try { it = items[i]; } catch { continue; }
      if (it === null || typeof it !== 'object') continue;
      const k = itemKey(it); if (k !== null) { if (seen.has(k)) continue; add(k); }
      out.push(it);
    }
    return { items: out, seenIds: keys.slice(-LOOK_SEEN_MAX) };
  } catch { return { items: [], seenIds: [] }; }
}
/** 素材归一：{id, source, url, title, author, durationSec, desc(截 200), cover, extra?}；坏条目 → null。 */
export function normalizeItem(raw, source) {
  try {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const src = has(SOURCE_NAMES, source) ? source : (has(SOURCE_NAMES, raw.source) ? raw.source : null);
    const rawUrl = typeof raw.url === 'string' && raw.url !== '' ? raw.url : null;
    const curl = canonicalUrl(rawUrl), rid = raw.id;
    const item = {
      id: typeof rid === 'string' && rid !== '' ? rid : (typeof rid === 'number' && Number.isFinite(rid) ? String(rid) : null),
      source: src, url: typeof curl === 'string' ? curl : rawUrl, title: firstStr(raw.title), author: firstStr(raw.author, raw.uploader),
      durationSec: typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? raw.durationSec : null,
      desc: firstStr(raw.desc, raw.description).slice(0, DETAIL_MAX_DESC_CHARS), cover: firstStr(raw.cover) || null,
    };
    try { if (raw.extra && typeof raw.extra === 'object' && !Array.isArray(raw.extra)) item.extra = { ...raw.extra }; } catch { /* omit */ }
    return item;
  } catch { return null; }
}
