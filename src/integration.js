/**
 * 成长闭环 C：经验整合与关系性（只读派生，纯函数，永不抛；不写账本、不触模型、不新增事件类型/字段）。
 *
 * 内容（spec-growth-loop-c@3 §4）：
 * - C1 主题聚合 / 立场簇：只从现行 her judgment 派生（refuted 不进；refined 用现行表述）；
 * - C2 候选经验：主题簇（同主题≥2 条现行判断）或改过不止一次的判断 → 「材料 + 开放问题」，不预设结论；
 * - C3 关系性：按 personId 聚合她自己的 impression / relation 线索 / 涉及此人的判断·拒绝·改口（印象并入关系性，
 *   不新建存储、不新增印象事件、不评分、不推断）；
 * - C4 未整合经历（最小线索）：拒绝后被自己 revise 指回 / 还守着的拒绝；不猜别人反应、不用词表判让步；
 * - 展示预算：独立文本节 `## 经验与关系回看`；独立字数/条数/开关；超预算减条数、不截断每条必展字段。
 * - 已展示状态复用 growth-review-offer（source=system，key 以 `integration:` 开头，card tag 以 `integration-card:` 开头），
 *   本模块只派生「该写什么」，写盘仍由 plugin 挂载层调 capture.writeGrowthReviewOffer 完成。
 */
import { effectiveJudgments } from './growth.js';
import { impressions, personNames, personLabels } from './impression.js';
import { relationSignals } from './relation.js';
import {
  isOfferEvent, isIntegrationOffer, localDayOf, OFFER_TYPE, OFFER_KEY_PREFIX, OFFER_CARD_PREFIX,
} from './growthreview.js';
import { estimateTokens } from './injectbudget.js';

export const INTEGRATION_TITLE = '## 经验与关系回看';
export const INTEGRATION_CARD_PREFIX = 'integration-card:';
export const INTEGRATION_MAX_THEMES = 50;
/** F1/D 后续修复：连通分量超过此上限就不再当作「主题簇」（真实副本的 2,919 条「判断」大簇不再出现）。 */
export const INTEGRATION_MAX_THEME_JUDGMENTS = 20;
export const INTEGRATION_MAX_PERSONS = 50;
export const INTEGRATION_MAX_KEPT = 100;

export const INTEGRATION_DEFAULTS = Object.freeze({
  growthIntegrationMode: 'day',
  growthIntegrationEveryTurns: 8,
  growthIntegrationDailyLimit: 1,
  growthIntegrationMaxChars: 600,
  growthIntegrationCooldownDays: 3,
  growthIntegrationMaxItems: 2,
  growthIntegrationMaxOffers: 2,
});

const DAY_MS = 86400000;
const VERDICT_LABEL = Object.freeze({ confirmed: '确认', refined: '修正', refuted: '推翻' });
const STANCE_LABEL = Object.freeze({ hold: '守线', adopt: '认下', doubt: '存疑', reject: '不认', withdraw: '收回' });
const STOP_BIGRAMS = new Set(['什么', '怎么', '没有', '可以', '不是', '就是', '一个', '现在', '刚才', '知道', '觉得', '应该', '这样', '那样', '我们', '你们', '他们', '这个', '那个', '然后', '还是', '所以', '因为', '但是', '如果', '自己', '一下', '真的', '有点', '已经', '会不会', '是不是']);
const STOP_CHARS = new Set(['的', '了', '是', '我', '你', '他', '她', '它', '不', '在', '有', '这', '那', '也', '就', '都', '而', '及', '与', '着', '或', '吗', '呢', '吧', '啊', '很', '会', '要', '说', '想', '把', '被', '和', '对', '给', '让', '到', '从', '跟', '再', '还', '又', '才', '能', '得', '地', '之', '其']);

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isArr = (v) => { try { return Array.isArray(v); } catch { return false; } };
const str = (v) => (typeof v === 'string' ? v : '');
const flat = (text) => str(text).replace(/\s+/g, ' ').trim();
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const msOf = (e) => { const t = Date.parse(str(e && e.ts)); return Number.isFinite(t) ? t : NaN; };
const tagsOf = (e) => { try { return isArr(e && e.tags) ? e.tags : []; } catch { return []; } };
const sourceKind = (e) => { try { return isObj(e && e.source) ? e.source.kind : undefined; } catch { return undefined; } };
const seqOf = (e) => (Number.isInteger(e && e.seq) ? e.seq : 0);
const bySeqThenIndex = (a, b) => ((seqOf(a.event || a) - seqOf(b.event || b)) || (a.index - b.index));

function charLen(text) {
  try {
    const s = String(text);
    let n = 0;
    for (let i = 0; i < s.length; i += 1) {
      const c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) i += 1;
      }
      n += 1;
    }
    return n;
  } catch { return 0; }
}
function hashIds(ids) {
  const s = ids.slice().sort().join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
function uniqStrings(list) {
  const out = []; const seen = new Set();
  for (const x of Array.isArray(list) ? list : []) if (typeof x === 'string' && x !== '' && !seen.has(x)) { seen.add(x); out.push(x); }
  return out;
}

/** 从 settings 读出 C 的设置（settings.day 优先，其次顶层；缺省/坏值回落默认）。永不抛。 */
function intClamp(v, def, min, max) { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; }
export function integrationSettingsOf(settings) {
  try {
    const day = isObj(settings) && isObj(settings.day) ? settings.day : (isObj(settings) ? settings : {});
    const get = (k) => (day[k] !== undefined ? day[k] : (isObj(settings) ? settings[k] : undefined));
    const mode = ['off', 'day', 'turn'].includes(get('growthIntegrationMode')) ? get('growthIntegrationMode') : INTEGRATION_DEFAULTS.growthIntegrationMode;
    return {
      mode,
      everyTurns: intClamp(get('growthIntegrationEveryTurns'), INTEGRATION_DEFAULTS.growthIntegrationEveryTurns, 1, 50),
      dailyLimit: intClamp(get('growthIntegrationDailyLimit'), INTEGRATION_DEFAULTS.growthIntegrationDailyLimit, 1, 5),
      maxChars: intClamp(get('growthIntegrationMaxChars'), INTEGRATION_DEFAULTS.growthIntegrationMaxChars, 200, 2000),
      cooldownDays: intClamp(get('growthIntegrationCooldownDays'), INTEGRATION_DEFAULTS.growthIntegrationCooldownDays, 1, 30),
      maxItems: intClamp(get('growthIntegrationMaxItems'), INTEGRATION_DEFAULTS.growthIntegrationMaxItems, 1, 3),
      maxOffers: intClamp(get('growthIntegrationMaxOffers'), INTEGRATION_DEFAULTS.growthIntegrationMaxOffers, 1, 5),
    };
  } catch { return { ...INTEGRATION_DEFAULTS, mode: 'day' }; }
}

function offerKeyOf(e) {
  for (const t of tagsOf(e)) if (typeof t === 'string' && t.startsWith(OFFER_KEY_PREFIX)) return t.slice(OFFER_KEY_PREFIX.length);
  return null;
}
function offerCardOf(e) {
  for (const t of tagsOf(e)) if (typeof t === 'string' && t.startsWith(OFFER_CARD_PREFIX)) return t.slice(OFFER_CARD_PREFIX.length);
  return null;
}

/** 她自己的话/可引用正文：offer 事件与空正文 → ''。永不抛。 */
function bodyOfEvent(e) {
  if (!isObj(e) || isOfferEvent(e)) return '';
  return flat(e.body);
}

/** 词面分词（确定性，不向量）：CJK 双字（去停用字）+ 拉丁/数字词。永不抛。 */
function themeTokensOf(text) {
  const out = new Set();
  try {
    const s = flat(text).toLowerCase();
    for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) out.add(m[0]);
    for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
      const run = m[0];
      for (let i = 0; i + 1 < run.length; i += 1) {
        const g = run.slice(i, i + 2);
        if (STOP_BIGRAMS.has(g)) continue;
        if (STOP_CHARS.has(g[0]) || STOP_CHARS.has(g[1])) continue;
        out.add(g);
      }
    }
  } catch { /* 空 */ }
  return out;
}

const ZH_SEG = (() => { try { return new Intl.Segmenter('zh-CN', { granularity: 'word' }); } catch { return null; } })();
function segmentedWordsOf(item) {
  if (Array.isArray(item.__segWords)) return item.__segWords;
  const out = []; const seen = new Set();
  try {
    if (ZH_SEG) for (const w of ZH_SEG.segment(String(item.text || ''))) {
      const x = String(w.segment || '').trim().toLowerCase();
      if (w.isWordLike && x.length >= 2 && !seen.has(x)) { seen.add(x); out.push(x); }
    }
  } catch { /* ignore */ }
  try { item.__segWords = out; } catch { /* ignore */ }
  return out;
}
/** F1：用 Intl.Segmenter 分词；高频词(DF>20)不连；两条至少共享 3 个词才成边；超 20 条不成簇。 */
function splitOversizedThemeItems(items) {
  try {
    const n = items.length; if (n < 2) return [];
    const words = items.map(segmentedWordsOf);
    const df = new Map(); for (const ws of words) for (const w of ws) df.set(w, (df.get(w) || 0) + 1);
    const idxByWord = new Map();
    for (let i = 0; i < n; i += 1) for (const w of words[i]) { const d = df.get(w) || 0; if (d >= 2 && d <= 20) { let l = idxByWord.get(w); if (!l) { l = []; idxByWord.set(w, l); } l.push(i); } }
    const pairCount = new Map();
    for (const list of idxByWord.values()) {
      for (let x = 0; x < list.length; x += 1) for (let y = x + 1; y < list.length; y += 1) {
        const pk = list[x] * 100000 + list[y];
        pairCount.set(pk, (pairCount.get(pk) || 0) + 1);
      }
    }
    const parent = items.map((_, i) => i);
    const find = (x) => { let r = x; while (parent[r] !== r) r = parent[r]; while (parent[x] !== r) { const nx = parent[x]; parent[x] = r; x = nx; } return r; };
    const union = (x, y) => { const rx = find(x), ry = find(y); if (rx !== ry) parent[ry] = rx; };
    for (const [pk, count] of pairCount) if (count >= 3) union(Math.floor(pk / 100000), pk % 100000);
    const comps = new Map(); for (let i = 0; i < n; i += 1) { const r = find(i); let l = comps.get(r); if (!l) { l = []; comps.set(r, l); } l.push(i); }
    const out = [];
    for (const idxs of comps.values()) {
      if (idxs.length < 2 || idxs.length > INTEGRATION_MAX_THEME_JUDGMENTS) continue;
      const tf = new Map(); for (const i of idxs) for (const w of words[i]) { const d = df.get(w) || 0; if (d >= 2 && d <= 20) tf.set(w, (tf.get(w) || 0) + 1); }
      const best = [...tf.entries()].sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))[0];
      const label = best ? best[0] : '一条判断';
      const sub = idxs.map((i) => items[i]).slice().sort((x, y) => (y.seq - x.seq) || ((y.index || 0) - (x.index || 0)));
      const stances = new Set(sub.map((j) => j.effStance).filter((x) => typeof x === 'string' && x !== ''));
      out.push({ key: 'kw:' + label, label, kind: 'keyword', stance: stances.size === 1 ? [...stances][0] : null, judgments: sub.map((j) => ({ id: j.id, seq: j.seq, ts: j.ts, text: j.text, stance: j.effStance, evidence: (j.side && j.side.evidence ? j.side.evidence : []).slice(), counter: (j.side && j.side.counter ? j.side.counter : []).slice(), uncertainty: j.side && j.side.uncertainty ? j.side.uncertainty : '' })) });
    }
    return out;
  } catch { return []; }
}

// ---------------------------------------------------------------------------
// T-134：超大主题簇（>20 条现行判断，splitOversizedThemeItems 口径）的增量词图缓存。
// 每次追加判断只加入一条：按词频（df≤20 才有边）增量维护 pairCount/邻接表，再按邻接表重算连通分量；
// 不再每次对全部成员重建 df/idx/pairCount（O(N) 每次追加 → 词图增量 + O(V+E) 连通分量）。
// 语义与 splitOversizedThemeItems 的原始全量实现逐字段一致；回归见 test/rewrite/growth-latency.test.mjs。
// ---------------------------------------------------------------------------
function splitPairKey(a, b) { return a < b ? a * 100000 + b : b * 100000 + a; }

function splitAdjAdd(cache, a, b) {
  let sa = cache.adj.get(a);
  if (!sa) { sa = new Set(); cache.adj.set(a, sa); }
  sa.add(b);
  let sb = cache.adj.get(b);
  if (!sb) { sb = new Set(); cache.adj.set(b, sb); }
  sb.add(a);
}

function splitAdjRemove(cache, a, b) {
  const sa = cache.adj.get(a);
  if (sa) { sa.delete(b); if (sa.size === 0) cache.adj.delete(a); }
  const sb = cache.adj.get(b);
  if (sb) { sb.delete(a); if (sb.size === 0) cache.adj.delete(b); }
}

function splitBumpPair(cache, a, b, delta) {
  if (a === b) return;
  const key = splitPairKey(a, b);
  const prev = cache.pairCount.get(key) || 0;
  const next = prev + delta;
  if (next <= 0) cache.pairCount.delete(key); else cache.pairCount.set(key, next);
  if ((prev >= 3) !== (next >= 3)) {
    if (next >= 3) splitAdjAdd(cache, a, b); else splitAdjRemove(cache, a, b);
    cache.dirtyVerts.add(a);
    cache.dirtyVerts.add(b);
  }
}

/** 把一条判断按插入顺序并入词图（与原始 split 的 df/idxByWord/pairCount 口径一致）。 */
function splitCacheAddItem(cache, item) {
  const idx = cache.items.length;
  cache.dirtyVerts.add(idx);
  cache.items.push(item);
  const ws = segmentedWordsOf(item);
  cache.words.push(ws);
  for (const w of ws) {
    const info = cache.wordInfo.get(w);
    if (info === undefined) { cache.wordInfo.set(w, { df: 1, list: [idx] }); continue; }
    if (info.list !== null) {
      if (info.df < INTEGRATION_MAX_THEME_JUDGMENTS) {
        // df 1→2：该词进入可连边 / 可作标签词的集合；含旧词条目的既有分量可能因此换标签（记录旧条目下标，不扫全部分量）。
        if (info.df === 1) for (const oi of info.list) cache.labelDirtyItems.add(oi);
        for (const oi of info.list) splitBumpPair(cache, oi, idx, 1);
        info.list.push(idx);
        info.df += 1;
      } else {
        // df 20 → 21：该词退出可连边集合（原实现 d<=20 才参与），撤掉它对旧 20 条贡献的边/计数。
        // 同样退出可作标签词集合：含这 20 条旧条目的分量（成员 key 未变也必须重算标签，round-1 review：alpha→bravo）。
        for (const oi of info.list) cache.labelDirtyItems.add(oi);
        const old = info.list;
        for (let x = 0; x < old.length; x += 1) for (let y = x + 1; y < old.length; y += 1) splitBumpPair(cache, old[x], old[y], -1);
        info.df = INTEGRATION_MAX_THEME_JUDGMENTS + 1;
        info.list = null;
      }
    } else {
      info.df += 1; // 高频词（df>20）：不连边，只维护 df
    }
  }
  cache.count = cache.items.length;
}

function buildSplitCache(items) {
  const cache = { items: [], words: [], wordInfo: new Map(), pairCount: new Map(), adj: new Map(), count: 0, themeByKey: new Map(), themeList: [], compOf: new Map(), compList: [], dirtyVerts: new Set(), labelDirtyItems: new Set(), contentRev: 0 };
  for (const it of items) splitCacheAddItem(cache, it);
  return cache;
}

const SPLIT_THEME_MAXSEQ = new WeakMap();

/** 由缓存词图里的一个连通分量构造主题（与 splitOversizedThemeItems 的字段/标签口径一致）。 */
function buildOversizedThemeFromComp(cache, comp) {
  const items = cache.items;
  const tf = new Map();
  for (const i of comp) {
    for (const w of cache.words[i]) {
      const info = cache.wordInfo.get(w);
      const d = info ? info.df : 0;
      if (d >= 2 && d <= INTEGRATION_MAX_THEME_JUDGMENTS) tf.set(w, (tf.get(w) || 0) + 1);
    }
  }
  const best = [...tf.entries()].sort((x, y) => (y[1] - x[1]) || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))[0];
  const label = best ? best[0] : '一条判断';
  const sub = comp.map((i) => items[i]).slice().sort((x, y) => (y.seq - x.seq) || ((y.index || 0) - (x.index || 0)));
  const stances = new Set(sub.map((j) => j.effStance).filter((x) => typeof x === 'string' && x !== ''));
  const theme = { key: 'kw:' + label, label, kind: 'keyword', stance: stances.size === 1 ? [...stances][0] : null, judgments: sub.map((j) => ({ id: j.id, seq: j.seq, ts: j.ts, text: j.text, stance: j.effStance, evidence: (j.side && j.side.evidence ? j.side.evidence : []).slice(), counter: (j.side && j.side.counter ? j.side.counter : []).slice(), uncertainty: j.side && j.side.uncertainty ? j.side.uncertainty : '' })) };
  let maxSeq = 0;
  for (const j of sub) { const s = j.seq || 0; if (s > maxSeq) maxSeq = s; }
  try { SPLIT_THEME_MAXSEQ.set(theme, maxSeq); } catch { /* ignore */ }
  return theme;
}

/** 重算活跃连通分量，并复用成员完全未变的分量的旧主题对象；只对变化的少量分量重建主题。 */
function splitCacheRefreshThemes(cache) {
  try {
    const seen = new Set();
    const nextByKey = new Map();
    const list = [];
    const compList = [];
    for (const start of cache.adj.keys()) {
      if (seen.has(start)) continue;
      seen.add(start);
      const stack = [start];
      const comp = [];
      while (stack.length > 0) {
        const v = stack.pop();
        comp.push(v);
        const ns = cache.adj.get(v);
        if (ns) for (const u of ns) { if (!seen.has(u)) { seen.add(u); stack.push(u); } }
      }
      if (comp.length < 2 || comp.length > INTEGRATION_MAX_THEME_JUDGMENTS) continue;
      comp.sort((a, b) => a - b);
      const key = comp.join(',');
      let th = cache.themeByKey.get(key);
      if (!th) th = buildOversizedThemeFromComp(cache, comp);
      nextByKey.set(key, th);
      list.push(th);
      compList.push({ key, members: comp, theme: th });
    }
    const compOf = new Map();
    for (const c of compList) for (const m of c.members) compOf.set(m, c);
    cache.compOf = compOf;
    cache.compList = compList;
    cache.themeByKey = nextByKey;
    cache.themeList = list;
    cache.dirtyVerts.clear();
    cache.labelDirtyItems.clear();
    return list;
  } catch { cache.compOf = new Map(); cache.compList = []; cache.themeByKey = new Map(); cache.themeList = []; cache.dirtyVerts.clear(); cache.labelDirtyItems.clear(); return []; }
}

/** 增量更新连通分量：只重算被本次边变化触及的旧分量（超大簇里通常只是很小的一块）。 */
function splitCacheUpdateComponents(cache) {
  const dirty = cache.dirtyVerts;
  const labelDirtyItems = cache.labelDirtyItems;
  const hasLabelDirty = !!(labelDirtyItems && labelDirtyItems.size > 0);
  if ((!dirty || dirty.size === 0) && !hasLabelDirty) return cache.themeList;
  try {
    const labelDirtyComps = new Set();
    if (hasLabelDirty) {
      for (const idx of labelDirtyItems) {
        const c = cache.compOf.get(idx);
        if (c) labelDirtyComps.add(c);
      }
    }
    const candidates = new Set();
    const removed = new Set();
    for (const v of dirty) {
      const old = cache.compOf.get(v);
      if (old) removed.add(old);
      candidates.add(v);
    }
    for (const c of removed) for (const m of c.members) candidates.add(m);
    const kept = [];
    const removedKeys = new Set();
    for (const c of cache.compList) {
      if (removed.has(c)) removedKeys.add(c.key);
      else {
        // 成员未变，但含 df 跨越可连边/可标签边界（1→2 或 20→21）的旧条目 → 必须按新 df 重算标签与主题对象。
        const touches = hasLabelDirty && labelDirtyComps.has(c);
        if (touches) {
          const th = buildOversizedThemeFromComp(cache, c.members);
          c.theme = th;
          cache.themeByKey.set(c.key, th);
        }
        kept.push(c);
      }
    }
    for (const v of candidates) cache.compOf.delete(v);
    const added = [];
    const newKeys = new Set();
    const visited = new Set();
    for (const start of candidates) {
      if (visited.has(start)) continue;
      visited.add(start);
      const stack = [start];
      const comp = [];
      let outside = false;
      while (stack.length > 0) {
        const v = stack.pop();
        comp.push(v);
        const ns = cache.adj.get(v);
        if (ns) for (const u of ns) {
          if (!candidates.has(u)) { outside = true; continue; }
          if (!visited.has(u)) { visited.add(u); stack.push(u); }
        }
      }
      if (outside) { cache.dirtyVerts.clear(); return splitCacheRefreshThemes(cache); }
      if (comp.length < 2 || comp.length > INTEGRATION_MAX_THEME_JUDGMENTS) continue;
      comp.sort((a, b) => a - b);
      const key = comp.join(',');
      let touchesLabel = false;
      if (hasLabelDirty) {
        for (const m of comp) if (labelDirtyItems.has(m)) { touchesLabel = true; break; }
      }
      let th = touchesLabel ? undefined : cache.themeByKey.get(key);
      if (!th) th = buildOversizedThemeFromComp(cache, comp);
      cache.themeByKey.set(key, th);
      newKeys.add(key);
      const compObj = { key, members: comp, theme: th };
      added.push(compObj);
      for (const m of comp) cache.compOf.set(m, compObj);
    }
    for (const key of removedKeys) if (!newKeys.has(key)) cache.themeByKey.delete(key);
    cache.compList = kept.concat(added);
    cache.themeList = cache.compList.map((c) => c.theme);
    cache.dirtyVerts.clear();
    cache.labelDirtyItems.clear();
    return cache.themeList;
  } catch { cache.dirtyVerts.clear(); cache.labelDirtyItems.clear(); return splitCacheRefreshThemes(cache); }
}

function scopeOfEvent(e) {
  for (const t of tagsOf(e)) if (typeof t === 'string' && t.startsWith('scope:')) { const v = t.slice('scope:'.length).trim(); if (v !== '') return v; }
  return null;
}

function sideOf(eff, quoteOf) {
  const evIds = isArr(eff && eff.evidence_refs) ? eff.evidence_refs : [];
  const ceIds = isArr(eff && eff.counterevidence_refs) ? eff.counterevidence_refs : [];
  const evidence = evIds.map(quoteOf).filter((x) => x !== '');
  const counter = ceIds.map(quoteOf).filter((x) => x !== '');
  let uncertainty = '';
  for (const t of tagsOf(eff && eff.event)) if (typeof t === 'string' && t.startsWith('uncertainty:')) { uncertainty = t.slice('uncertainty:'.length).trim(); break; }
  return { evidence, counter, uncertainty };
}
function sideSuffix(side) {
  const parts = [];
  if (side.evidence.length > 0) parts.push(`依据：${side.evidence.map((x) => `「${x}」`).join('、')}`);
  if (side.counter.length > 0) parts.push(`反证：${side.counter.map((x) => `「${x}」`).join('、')}`);
  if (side.uncertainty !== '') parts.push(`不确定：${side.uncertainty}`);
  return parts.length > 0 ? `；${parts.join('；')}` : '';
}

/**
 * C1 主题聚合 / 立场簇（读侧）：现行 her judgment → 主题簇。
 * 主题键：scope 标签优先；否则词面共享双字聚类（union-find）；孤立但「有代价背书」的判断单成一条。
 * 返回 [{ key, label, stance, judgments: [{ id, seq, ts, text, stance, evidence, counter, uncertainty }] }]；永不抛。
 */
export function integrationThemes(events, opts = {}) {
  try {
    if (!isArr(events)) return [];
    const o = isObj(opts) ? opts : {};
    const effs = (isArr(o.effs) ? o.effs : effectiveJudgments(events)).filter((e) => isObj(e) && e.current !== false && typeof e.effectiveBody === 'string' && e.effectiveBody.trim() !== '');
    if (effs.length === 0) return [];
    const byId = new Map();
    for (const e of events) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    const quoteOf = (id) => bodyOfEvent(byId.get(id));
    // 代价背书：依据/反证、有改过（revise 指回）或行动/后果连线
    const reviseCount = new Map();
    const actionRefs = new Set();
    for (const e of events) {
      if (!isObj(e) || isOfferEvent(e)) continue;
      const refs = isArr(e.refs) ? e.refs : [];
      const isRevise = e.type === 'revise' || e.type === 'revision' || e.type === 'judgment-revised';
      if (isRevise) {
        for (const r of refs) if (typeof r === 'string') reviseCount.set(r, (reviseCount.get(r) || 0) + 1);
      } else if (e.type === 'action-observed' || e.type === 'outcome-observed') {
        for (const r of refs) if (typeof r === 'string') actionRefs.add(r);
      }
    }
    const items = effs.map((eff, index) => {
      const side = sideOf(eff, quoteOf);
      const revs = reviseCount.get(eff.id) || 0;
      const backed = side.evidence.length > 0 || side.counter.length > 0 || revs > 0 || actionRefs.has(eff.id) || eff.verdict === 'refined' || eff.verdict === 'confirmed';
      let tokens;
      const tc = o.tokenCache instanceof Map ? o.tokenCache : null;
      if (tc) {
        const hit = tc.get(eff.id);
        if (hit && hit.text === eff.effectiveBody) tokens = hit.tokens;
        else { tokens = themeTokensOf(eff.effectiveBody); tc.set(eff.id, { text: eff.effectiveBody, tokens }); }
      } else tokens = themeTokensOf(eff.effectiveBody);
      return {
        eff, index, id: eff.id, seq: seqOf(eff), ts: typeof eff.ts === 'string' ? eff.ts : null,
        text: flat(eff.effectiveBody), effStance: typeof eff.stance === 'string' ? eff.stance : null,
        scope: scopeOfEvent(eff.event), tokens,
        side, revs, backed,
      };
    });
    // Union-find：按共享词面双字连接（去掉只出现在 1 条里的词）
    const parent = items.map((_, i) => i);
    const find = (x) => { let r = x; while (parent[r] !== r) r = parent[r]; while (parent[x] !== r) { const nx = parent[x]; parent[x] = r; x = nx; } return r; };
    const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[rb] = ra; };
    const byToken = new Map();
    items.forEach((it, i) => { if (it.scope !== null) return; for (const tk of it.tokens) { let list = byToken.get(tk); if (!list) { list = []; byToken.set(tk, list); } list.push(i); } });
    for (const indices of byToken.values()) if (indices.length >= 2) for (let k = 1; k < indices.length; k += 1) union(indices[0], indices[k]);
    const groups = new Map();
    // 组件成员表 + 每组件一个确定性标签（组内出现次数最多的词；同数取字典序小者），避免每条判断重扫全组。
    const compMembers = new Map(); const compLabel = new Map();
    for (let i = 0; i < items.length; i += 1) { const r = find(i); let l = compMembers.get(r); if (!l) { l = []; compMembers.set(r, l); } l.push(i); }
    for (const [r, members] of compMembers) {
      const freq = new Map();
      for (const idx of members) for (const tk of items[idx].tokens) freq.set(tk, (freq.get(tk) || 0) + 1);
      const best = [...freq.entries()].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0];
      compLabel.set(r, best ? best[0] : '一条判断');
    }
    items.forEach((it, i) => {
      let key; let label; let kind;
      if (it.scope !== null) { kind = 'scope'; key = `scope:${it.scope}`; label = it.scope; }
      else {
        const root = find(i);
        const size = (compMembers.get(root) || []).length || 1;
        if (size >= 2 || it.backed) {
          kind = size >= 2 ? 'keyword' : 'single';
          label = compLabel.get(root) || '一条判断';
          key = size >= 2 ? `kw:${label}` : `single:${it.id}`;
        } else {
          kind = 'isolated'; key = `isolated:${it.id}`; label = '';
        }
      }
      let g = groups.get(key);
      if (!g) { g = { key, label, kind, judgments: [] }; groups.set(key, g); }
      g.judgments.push(it);
    });
    const out = [];
    for (const g of groups.values()) {
      if (g.kind === 'isolated') continue;
      if (g.judgments.length < 2 && g.kind !== 'single') continue;
      if (g.kind === 'single' && !g.judgments[0].backed) continue;
      if (g.kind !== 'scope' && g.judgments.length > INTEGRATION_MAX_THEME_JUDGMENTS) {
        for (const t of splitOversizedThemeItems(g.judgments)) out.push(t);
        continue;
      }
      g.judgments.sort((a, b) => (b.seq - a.seq) || (b.index - a.index));
      const stances = new Set(g.judgments.map((j) => j.effStance).filter((x) => typeof x === 'string' && x !== ''));
      out.push({
        key: g.key, label: g.label, kind: g.kind,
        stance: stances.size === 1 ? [...stances][0] : null,
        judgments: g.judgments.map((j) => ({
          id: j.id, seq: j.seq, ts: j.ts, text: j.text, stance: j.effStance,
          evidence: j.side.evidence.slice(), counter: j.side.counter.slice(), uncertainty: j.side.uncertainty,
        })),
      });
    }
    const maxSeqByTheme = new Map(out.map((g) => [g, g.judgments.reduce((m, j) => Math.max(m, j.seq || 0), 0)]));
    out.sort((a, b) => (maxSeqByTheme.get(b) - maxSeqByTheme.get(a)) || ((a.key < b.key) ? -1 : (a.key > b.key) ? 1 : 0));
    return out;
  } catch { return []; }
}

function themeBlockOf(theme) {
  const parts = [];
  for (const j of theme.judgments.slice(0, 4)) {
    parts.push(`「${j.text}」（${dateOf(j.ts)}，${j.id}）`);
    if (j.evidence.length > 0) parts.push(`依据：${j.evidence.map((x) => `「${x}」`).join('、')}`);
    if (j.counter.length > 0) parts.push(`反证：${j.counter.map((x) => `「${x}」`).join('、')}`);
    if (j.uncertainty !== '') parts.push(`不确定：${j.uncertainty}`);
  }
  const label = theme.label !== '' ? `主题「${theme.label}」` : '同一个主题';
  const stanceBit = theme.stance !== null && STANCE_LABEL[theme.stance] ? `（立场：${STANCE_LABEL[theme.stance]}）` : '';
  const more = theme.judgments.length > 4 ? `（另有 ${theme.judgments.length - 4} 条同主题判断，共 ${theme.judgments.length} 条）` : '';
  return `${label}${stanceBit}：${parts.join('；')}${more}；这些说的是同一件事吗？愿意认成自己的经验，就用 perch_remember 记下。`;
}

/** C3 关系性：按 personId 聚合她的 impression / relation 线索 / 涉及此人的判断·拒绝·改口。 */
export function relationshipClusters(events) {
  try {
    if (!isArr(events)) return [];
    const byId = new Map();
    for (const e of events) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    const imp = impressions(events).items;
    const sig = relationSignals(events);
    const named = personNames(events);
    const names = named && named.ok === true && isObj(named.names) ? named.names : {};
    const persons = new Map();
    const getP = (pid) => { let p = persons.get(pid); if (!p) { p = { personId: pid, impressions: [], signals: [], related: [], maxSeq: 0 }; persons.set(pid, p); } return p; };
    for (const it of imp) {
      if (!isObj(it) || typeof it.subject !== 'string' || it.subject === '') continue;
      const p = getP(it.subject);
      p.impressions.push(it);
      p.maxSeq = Math.max(p.maxSeq, seqOf(it));
    }
    for (const [which, label] of [['scope', '范围'], ['permit', '许可'], ['survived', '扛过']]) {
      for (const s of sig[which]) {
        if (!s || typeof s.personId !== 'string' || s.personId === '') continue;
        const p = getP(s.personId);
        p.signals.push({ kind: which, label, id: s.id, seq: seqOf(s), value: s.value });
        p.maxSeq = Math.max(p.maxSeq, seqOf(s));
      }
    }
    // 涉及此人的她的判断 / 拒绝 / 改口（about / source.person_id / audience=person / refs 指回该人的印象或关系线索）——只认她的落账
    const linkOf = new Map();
    const link = (eid, pid) => {
      if (typeof eid !== 'string' || eid === '' || typeof pid !== 'string' || pid === '') return;
      let set = linkOf.get(eid);
      if (!set) { set = new Set(); linkOf.set(eid, set); }
      set.add(pid);
    };
    for (const it of imp) if (isObj(it)) link(it.id, it.subject);
    for (const which of ['scope', 'permit', 'survived']) for (const s of sig[which]) if (s) link(s.id, s.personId);
    const labels = personLabels(events);
    const nameToPids = new Map();
    for (const [pid, set] of labels || []) for (const nm of set) {
      const t = typeof nm === 'string' ? nm.trim() : '';
      if (t === '') continue;
      let list = nameToPids.get(t); if (!list) { list = []; nameToPids.set(t, list); }
      if (!list.includes(pid)) list.push(pid);
    }
    const resolveAbout = (about) => {
      if (typeof about !== 'string') return null;
      const a = about.trim();
      if (a === '') return null;
      if (persons.has(a)) return a;
      const list = nameToPids.get(a);
      if (list && list.length === 1) return list[0];
      return a;
    };
    for (const e of events) {
      if (!isObj(e) || isOfferEvent(e) || sourceKind(e) !== 'her') continue;
      if (!['judgment', 'refusal', 'revise', 'revision'].includes(e.type)) continue;
      const pids = new Set();
      if (isObj(e.source) && typeof e.source.person_id === 'string' && e.source.person_id !== '') pids.add(e.source.person_id);
      if (isObj(e.audience) && e.audience.kind === 'person' && typeof e.audience.id === 'string' && e.audience.id !== '') pids.add(e.audience.id);
      const fromAbout = resolveAbout(e.about);
      if (fromAbout !== null) pids.add(fromAbout);
      for (const r of (isArr(e.refs) ? e.refs : [])) {
        const linked = linkOf.get(r);
        if (linked) for (const pid of linked) pids.add(pid);
      }
      for (const pid of pids) {
        const p = getP(pid);
        p.related.push(e);
        p.maxSeq = Math.max(p.maxSeq, seqOf(e));
      }
    }
    const out = [];
    for (const p of persons.values()) {
      const labelOf = (pid) => (typeof names[pid] === 'string' && names[pid].trim() !== '') ? names[pid].trim() : pid;
      const segs = [];
      const refs = [];
      const impSorted = p.impressions.slice().sort((a, b) => (seqOf(a) - seqOf(b)));
      for (const it of impSorted) {
        if (typeof it.body !== 'string' || it.body.trim() === '') continue;
        const rev = typeof it.revisedBy === 'string' ? byId.get(it.revisedBy) : null;
        const revBody = rev && !isOfferEvent(rev) && typeof rev.body === 'string' && rev.body.trim() !== '' ? rev.body : '';
        const v = rev ? (tagsOf(rev).find((t) => t === 'confirmed' || t === 'refined' || t === 'refuted') || null) : null;
        const original = typeof it.originalBody === 'string' && it.originalBody.trim() !== '' ? it.originalBody : null;
        if (original !== null) {
          // P3：refined 的现行 body 已是修订正文；旧原话用 originalBody 留在历史里，再标出来源 revise。
          segs.push(`印象：「${flat(original)}」（${dateOf(it.ts)}，${it.id}）`);
          refs.push(it.id);
          segs.push(`后来改过：「${flat(it.body)}」（${v && VERDICT_LABEL[v] ? `${VERDICT_LABEL[v]}，` : ''}${dateOf(rev.ts)}，${rev.id}）`);
          refs.push(rev.id);
        } else {
          segs.push(`印象：「${flat(it.body)}」（${dateOf(it.ts)}，${it.id}）`);
          refs.push(it.id);
          if (rev && revBody !== '' && (it.status === 'revised' || v === 'refuted')) {
            segs.push(`后来改过：「${flat(revBody)}」（${v && VERDICT_LABEL[v] ? `${VERDICT_LABEL[v]}，` : ''}${dateOf(rev.ts)}，${rev.id}）`);
            refs.push(rev.id);
          }
        }
      }
      const sigSorted = p.signals.slice().sort((a, b) => (a.seq - b.seq));
      for (const s of sigSorted) {
        const ev = byId.get(s.id);
        segs.push(`${s.label}：「${flat(s.value)}」（${dateOf(ev && ev.ts)}，${s.id}）`);
        refs.push(s.id);
      }
      const related = p.related.slice().sort((a, b) => (seqOf(a) - seqOf(b))).slice(-3);
      for (const e of related) {
        const body = bodyOfEvent(e);
        if (body === '') continue;
        const label = e.type === 'refusal' ? '不接的' : e.type === 'judgment' ? '判断' : '改过';
        segs.push(`${label}：「${body}」（${dateOf(e.ts)}，${e.id}）`);
        refs.push(e.id);
      }
      if (segs.length === 0) continue;
      const pid = p.personId;
      const uniqRefs = uniqStrings(refs).slice(0, 20);
      const key = `integration:person:${pid}:${hashIds(uniqRefs)}`;
      out.push({
        personId: pid, label: labelOf(pid),
        key,
        block: `关于「${labelOf(pid)}」：${segs.join('；')}；现在还这么看吗？想记就用 perch_remember。`,
        refs: uniqRefs, maxSeq: p.maxSeq,
        impressions: impSorted, signals: sigSorted,
      });
    }
    out.sort((a, b) => (b.maxSeq - a.maxSeq) || ((a.personId < b.personId) ? -1 : (a.personId > b.personId) ? 1 : 0));
    return out.slice(0, INTEGRATION_MAX_PERSONS);
  } catch { return []; }
}

function isUnsettledRefusal(e) {
  if (!isObj(e) || isOfferEvent(e) || sourceKind(e) !== 'her') return false;
  if (e.type !== 'refusal' && e.type !== 'boundary-set') return false;
  return bodyOfEvent(e) !== '';
}
function isUnsettledReviser(e) {
  if (!isObj(e) || isOfferEvent(e) || sourceKind(e) !== 'her') return false;
  const isRevise = e.type === 'revise' || e.type === 'revision' || e.type === 'judgment-revised';
  const isNewJudgment = e.type === 'judgment';
  if (!isRevise && !isNewJudgment) return false;
  return bodyOfEvent(e) !== '';
}
/** 未整合经历的输出块（纯函数与增量索引共用，保证同形同序）。 */
function buildUnsettledList(refusals, revisersFor) {
  const out = [];
  for (const r of refusals) {
    const later = revisersFor(r).filter((e) => {
      const refs = isArr(e.refs) ? e.refs : [];
      if (!refs.includes(r.id)) return false;
      if (seqOf(e) > 0 && seqOf(r) > 0) return seqOf(e) > seqOf(r);
      return String(e.ts || '') > String(r.ts || '');
    }).sort((a, b) => seqOf(b) - seqOf(a));
    const rev = later[0];
    if (rev) {
      const laterLabel = rev.type === 'judgment' ? '后来这样想' : '后来改过';
      out.push({
        kind: 'changed', key: `integration:unsettled:${r.id}:${rev.id}`, refs: [r.id, rev.id], maxSeq: seqOf(r),
        block: `你拒绝过：「${bodyOfEvent(r)}」（${dateOf(r.ts)}，${r.id}）；${laterLabel}：「${bodyOfEvent(rev)}」（${dateOf(rev.ts)}，${rev.id}）；现在还算数吗？`,
      });
    } else {
      out.push({
        kind: 'kept', key: `integration:kept:${r.id}`, refs: [r.id], maxSeq: seqOf(r),
        block: `还守着的拒绝：「${bodyOfEvent(r)}」（${dateOf(r.ts)}，${r.id}）`,
      });
    }
  }
  out.sort((a, b) => b.maxSeq - a.maxSeq);
  return out;
}

/** C4 未整合经历（最小线索）：拒绝后被自己 revise/新判断指回 / 还守着的拒绝。 */
export function unsettledExperiences(events) {
  try {
    if (!isArr(events)) return [];
    const refusals = [];
    const revisers = [];
    for (const e of events) {
      if (isUnsettledRefusal(e)) refusals.push(e);
      if (isUnsettledReviser(e)) revisers.push(e);
    }
    return buildUnsettledList(refusals, () => revisers);
  } catch { return []; }
}

/** C4 增量版（索引路径）：只遍历拒绝与按 refs 索引的后续改口事件（O(拒绝 × 改口)），不扫全量事件。 */
export function unsettledExperiencesIndexed(ix) {
  try {
    const state = ix && ix.intState;
    if (!state) return [];
    return buildUnsettledList(state.unsettledRefusals, (r) => state.unsettledRevisers.get(r.id) || []);
  } catch { return []; }
}

// ---------------------------------------------------------------------------
// C 增量主题状态（给 growthindex 的共享索引用）：事件逐条追加，不重扫全量事件；
// 冷建/结构变化（正文 tokens 变了、判断被推翻移除）时才整体重建一次。
// ---------------------------------------------------------------------------
const sameStringSet = (a, b) => {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
};
const sameStringArr = (a, b) => (a.length === b.length && a.every((x, i) => x === b[i]));

export function createIntegrationState() {
  return {
    revByTarget: new Map(), actionRefs: new Set(), multiRevIds: new Set(), revCache: new Map(),
    items: new Map(), parent: new Map(), comps: new Map(), tokenRep: new Map(), activeRoots: new Set(),
    scopeGroups: new Map(), activeScopeKeys: new Set(),
    unsettledRefusals: [], unsettledRevisers: new Map(),
    needsRebuild: false, nextOrd: 0,
  };
}

function stateFind(state, id) {
  let r = id;
  while (state.parent.get(r) !== r) r = state.parent.get(r);
  let x = id;
  while (state.parent.get(x) !== r) { const nx = state.parent.get(x); state.parent.set(x, r); x = nx; }
  return r;
}

function makeJudgmentOfItem(item) {
  return {
    id: item.id, seq: item.seq, ts: item.ts, text: item.text, stance: item.effStance,
    evidence: item.side.evidence.slice(), counter: item.side.counter.slice(), uncertainty: item.side.uncertainty,
  };
}
const compItemOrder = (a, b) => ((b.seq - a.seq) || (b.ord - a.ord));

function buildIntegrationItem(ix, eff, ord) {
  const state = ix.intState;
  let tokens;
  const tc = ix.intTokenCache instanceof Map ? ix.intTokenCache : null;
  if (tc) {
    const hit = tc.get(eff.id);
    if (hit && hit.text === eff.effectiveBody) tokens = hit.tokens;
    else { tokens = themeTokensOf(eff.effectiveBody); tc.set(eff.id, { text: eff.effectiveBody, tokens }); }
  } else tokens = themeTokensOf(eff.effectiveBody);
  const byId = ix.byId instanceof Map ? ix.byId : null;
  const side = sideOf(eff, (id) => bodyOfEvent(byId ? byId.get(id) : undefined));
  const revs = (state.revByTarget.get(eff.id) || []).length;
  const backed = side.evidence.length > 0 || side.counter.length > 0 || revs > 0 || state.actionRefs.has(eff.id) || eff.verdict === 'refined' || eff.verdict === 'confirmed';
  return {
    id: eff.id, seq: seqOf(eff), ts: typeof eff.ts === 'string' ? eff.ts : null,
    text: flat(eff.effectiveBody), effStance: typeof eff.stance === 'string' ? eff.stance : null,
    scope: scopeOfEvent(eff.event), tokens, side, revs, backed, ord,
  };
}

function refreshRootActive(state, root) {
  const comp = state.comps.get(root);
  if (!comp) { state.activeRoots.delete(root); return; }
  let active = comp.members.length >= 2;
  if (!active && comp.members.length === 1) {
    const it = state.items.get(comp.members[0]);
    active = !!(it && it.backed === true && it.scope === null);
  }
  if (active) state.activeRoots.add(root); else state.activeRoots.delete(root);
}

function mergeOrderedComps(ca, cb) {
  const ao = ca.ordered; const bo = cb.ordered;
  const aj = ca.judgments; const bj = cb.judgments;
  const m = ao.length + bo.length;
  const ord = new Array(m); const js = new Array(m);
  let i = 0; let j = 0; let k = 0;
  while (i < ao.length && j < bo.length) {
    if (compItemOrder(ao[i], bo[j]) <= 0) { ord[k] = ao[i]; js[k] = aj[i]; i += 1; } else { ord[k] = bo[j]; js[k] = bj[j]; j += 1; }
    k += 1;
  }
  while (i < ao.length) { ord[k] = ao[i]; js[k] = aj[i]; i += 1; k += 1; }
  while (j < bo.length) { ord[k] = bo[j]; js[k] = bj[j]; j += 1; k += 1; }
  return { ord, js };
}

function unionIntegration(state, a, b) {
  let ra = stateFind(state, a); let rb = stateFind(state, b);
  if (ra === rb) return ra;
  let ca = state.comps.get(ra); let cb = state.comps.get(rb);
  if (ca.members.length < cb.members.length) { const t = ra; ra = rb; rb = t; const ct = ca; ca = cb; cb = ct; }
  state.activeRoots.delete(ra); state.activeRoots.delete(rb);
  state.parent.set(rb, ra);
  for (const id of cb.members) ca.members.push(id);
  for (const [tk, c] of cb.tokenFreq) ca.tokenFreq.set(tk, (ca.tokenFreq.get(tk) || 0) + c);
  // 合并前先把两边 judgments 按 ordered（item.jObj 已是最新）对齐，不传播旧 jObj。
  ca.judgments = ca.ordered.map((it) => it.jObj).filter(Boolean); ca.fullDirty = false;
  cb.judgments = cb.ordered.map((it) => it.jObj).filter(Boolean); cb.fullDirty = false;
  const merged = mergeOrderedComps(ca, cb);
  ca.ordered = merged.ord; ca.judgments = merged.js;
  for (const [st, c] of cb.stanceCounts) ca.stanceCounts.set(st, (ca.stanceCounts.get(st) || 0) + c);
  ca.labelDirty = true; ca.labelBestCount = 0; ca.themeDirty = true;
  if (ca.theme !== null) ca.theme.judgments = ca.judgments;
  state.comps.delete(rb);
  refreshRootActive(state, ra);
  return ra;
}

function addIntegrationItem(ix, eff) {
  const state = ix.intState;
  const item = buildIntegrationItem(ix, eff, state.nextOrd);
  state.nextOrd += 1;
  item.jObj = makeJudgmentOfItem(item);
  state.items.set(item.id, item);
  if (item.scope !== null) {
    let g = state.scopeGroups.get(item.scope);
    if (!g) { g = { scope: item.scope, members: [], themeDirty: true, theme: null }; state.scopeGroups.set(item.scope, g); }
    g.members.push(item.id); g.themeDirty = true; g.theme = null;
    if (g.members.length >= 2) state.activeScopeKeys.add(item.scope); else state.activeScopeKeys.delete(item.scope);
    return;
  }
  const roots = new Set();
  for (const tk of item.tokens) {
    const rep = state.tokenRep.get(tk);
    if (rep !== undefined) roots.add(stateFind(state, rep));
  }
  if (roots.size === 0) {
    state.parent.set(item.id, item.id);
    const freq = new Map();
    let best = null;
    for (const tk of item.tokens) { freq.set(tk, 1); state.tokenRep.set(tk, item.id); if (best === null || tk < best) best = tk; }
    const stanceCounts = new Map();
    if (typeof item.effStance === 'string' && item.effStance !== '') stanceCounts.set(item.effStance, 1);
    state.comps.set(item.id, {
      members: [item.id], ordered: [item], judgments: [item.jObj], stanceCounts,
      tokenFreq: freq, labelDirty: false, label: best === null ? '一条判断' : best, labelBestCount: best === null ? 0 : 1,
      themeDirty: true, fullDirty: false, theme: null,
    });
    refreshRootActive(state, item.id);
    return;
  }
  const rootList = [...roots].sort((a, b) => {
    const la = state.comps.get(a) ? state.comps.get(a).members.length : 0;
    const lb = state.comps.get(b) ? state.comps.get(b).members.length : 0;
    return lb - la;
  });
  let root = rootList[0];
  for (let i = 1; i < rootList.length; i += 1) root = unionIntegration(state, root, rootList[i]);
  const comp = state.comps.get(root);
  if (!comp) { state.needsRebuild = true; return; }
  state.activeRoots.delete(root);
  state.parent.set(item.id, root);
  comp.members.push(item.id);
  for (const tk of item.tokens) {
    const nextCount = (comp.tokenFreq.get(tk) || 0) + 1;
    comp.tokenFreq.set(tk, nextCount);
    if (!comp.labelDirty) {
      if (nextCount > comp.labelBestCount || (nextCount === comp.labelBestCount && (comp.label === '一条判断' || tk < comp.label))) {
        comp.label = tk; comp.labelBestCount = nextCount;
      }
    }
  }
  if (typeof item.effStance === 'string' && item.effStance !== '') comp.stanceCounts.set(item.effStance, (comp.stanceCounts.get(item.effStance) || 0) + 1);
  let lo = 0; let hi = comp.ordered.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compItemOrder(item, comp.ordered[mid]) < 0) hi = mid; else lo = mid + 1;
  }
  comp.ordered.splice(lo, 0, item);
  comp.judgments.splice(lo, 0, item.jObj);
  comp.themeDirty = true;
  if (comp.theme !== null) comp.theme.judgments = comp.judgments;
  refreshRootActive(state, root);
  for (const tk of item.tokens) if (state.tokenRep.get(tk) === undefined) state.tokenRep.set(tk, item.id);
}

function markIntegrationItemChanged(state, item) {
  if (item.scope !== null) {
    const g = state.scopeGroups.get(item.scope);
    if (g) { g.themeDirty = true; g.theme = null; }
    if (g && g.members.length >= 2) state.activeScopeKeys.add(item.scope); else state.activeScopeKeys.delete(item.scope);
    return;
  }
  const root = stateFind(state, item.id);
  const comp = state.comps.get(root);
  if (comp) {
    comp.themeDirty = true; comp.fullDirty = true;
    // T-134 round-2：正文/立场等变化（refine 等）会改既有大簇成员；内容版本递增，拆分缓存必须据此重建对应主题，禁止复用旧 body。
    comp._contentRev = (comp._contentRev || 0) + 1;
    refreshRootActive(state, root);
  }
}

function rebuildIntegrationState(ix) {
  const state = ix.intState;
  state.revByTarget = new Map(); state.actionRefs = new Set(); state.multiRevIds = new Set();
  state.items = new Map(); state.parent = new Map(); state.comps = new Map(); state.tokenRep = new Map();
  state.activeRoots = new Set(); state.scopeGroups = new Map(); state.activeScopeKeys = new Set();
  state.nextOrd = 0; state.needsRebuild = false;
  const events = isArr(ix.events) ? ix.events : [];
  for (const e of events) {
    if (!isObj(e) || isOfferEvent(e)) continue;
    const refs = isArr(e.refs) ? e.refs : [];
    if (e.type === 'revise' || e.type === 'revision' || e.type === 'judgment-revised') {
      for (const r of refs) if (typeof r === 'string') {
        let list = state.revByTarget.get(r);
        if (!list) { list = []; state.revByTarget.set(r, list); }
        list.push(e);
        if (list.length === 2) state.multiRevIds.add(r);
      }
    } else if (e.type === 'action-observed' || e.type === 'outcome-observed') {
      for (const r of refs) if (typeof r === 'string') state.actionRefs.add(r);
    }
  }
  const effs = (isArr(ix.effList) ? ix.effList.slice() : []).sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
  for (const eff of effs) {
    if (!isObj(eff) || eff.current === false || typeof eff.effectiveBody !== 'string' || eff.effectiveBody.trim() === '') continue;
    addIntegrationItem(ix, eff);
  }
}

/** ingest 钩子（一）：维护 C 主题/改口所需的 refs 计数（任意非 offer 事件；O(refs)）。 */
export function integrationStateIngestRefs(ix, e) {
  try {
    const state = ix.intState;
    if (!state || !isObj(e) || isOfferEvent(e)) return;
    const refs = isArr(e.refs) ? e.refs : [];
    // C4 未整合经历：增量维护拒绝列表与「指回某 id 的后续改口/新判断」（不随 needsRebuild 清空，按事件追加维护）。
    if (isUnsettledRefusal(e)) state.unsettledRefusals.push(e);
    if (isUnsettledReviser(e)) {
      for (const r of refs) if (typeof r === 'string') {
        let list = state.unsettledRevisers.get(r);
        if (!list) { list = []; state.unsettledRevisers.set(r, list); }
        list.push(e);
      }
    }
    if (state.needsRebuild) return;
    if (e.type === 'revise' || e.type === 'revision' || e.type === 'judgment-revised') {
      for (const r of refs) if (typeof r === 'string') {
        let list = state.revByTarget.get(r);
        if (!list) { list = []; state.revByTarget.set(r, list); }
        list.push(e);
        if (list.length === 2) state.multiRevIds.add(r);
      }
    } else if (e.type === 'action-observed' || e.type === 'outcome-observed') {
      for (const r of refs) if (typeof r === 'string') state.actionRefs.add(r);
    }
  } catch { if (ix.intState) ix.intState.needsRebuild = true; }
}

/** ingest 钩子（二）：某个现行判断新增/变化后增量更新主题状态（O(该判断的 tokens)，不全量重扫）。 */
export function integrationStateIngestEff(ix, id) {
  try {
    const state = ix.intState;
    if (!state || state.needsRebuild) return;
    const eff = ix.effMap.get(id);
    const existing = state.items.get(id);
    if (!eff || eff.current === false || typeof eff.effectiveBody !== 'string' || eff.effectiveBody.trim() === '') {
      if (existing) state.needsRebuild = true;
      return;
    }
    if (!existing) { addIntegrationItem(ix, eff); return; }
    const next = buildIntegrationItem(ix, eff, existing.ord);
    if (existing.scope !== next.scope || !sameStringSet(existing.tokens, next.tokens)) { state.needsRebuild = true; return; }
    const changed = existing.text !== next.text || existing.effStance !== next.effStance
      || existing.seq !== next.seq || existing.ts !== next.ts || existing.revs !== next.revs || existing.backed !== next.backed
      || existing.side.uncertainty !== next.side.uncertainty
      || !sameStringArr(existing.side.evidence, next.side.evidence) || !sameStringArr(existing.side.counter, next.side.counter);
    const oldStance = existing.effStance;
    existing.text = next.text; existing.effStance = next.effStance; existing.seq = next.seq; existing.ts = next.ts;
    existing.revs = next.revs; existing.backed = next.backed; existing.side = next.side;
    if (changed) {
      if (existing.scope === null) {
        existing.jObj = makeJudgmentOfItem(existing);
        const comp = state.comps.get(stateFind(state, existing.id));
        if (comp && oldStance !== existing.effStance) {
          if (typeof oldStance === 'string' && oldStance !== '') {
            const n = (comp.stanceCounts.get(oldStance) || 0) - 1;
            if (n > 0) comp.stanceCounts.set(oldStance, n); else comp.stanceCounts.delete(oldStance);
          }
          if (typeof existing.effStance === 'string' && existing.effStance !== '') comp.stanceCounts.set(existing.effStance, (comp.stanceCounts.get(existing.effStance) || 0) + 1);
        }
      }
      markIntegrationItemChanged(state, existing);
    }
  } catch { if (ix.intState) ix.intState.needsRebuild = true; }
}

function compThemeOf(state, root, comp) {
  if (comp.labelDirty) {
    let best = null; let bestCount = 0;
    for (const [tk, c] of comp.tokenFreq) {
      if (c > bestCount || (c === bestCount && (best === null || tk < best))) { best = tk; bestCount = c; }
    }
    comp.label = best === null ? '一条判断' : best;
    comp.labelBestCount = best === null ? 0 : bestCount;
    comp.labelDirty = false;
  }
  const size = comp.members.length;
  const kind = size >= 2 ? 'keyword' : 'single';
  const label = comp.label !== '' ? comp.label : '一条判断';
  const key = size >= 2 ? `kw:${label}` : `single:${comp.members[0]}`;
  const stance = comp.stanceCounts.size === 1 ? [...comp.stanceCounts.keys()][0] : null;
  // 判断变化（fullDirty）时先从 ordered 重建 judgments（未渲染过的组件同样适用，避免返回旧正文）。
  if (comp.fullDirty) {
    comp.judgments = comp.ordered.map((it) => it.jObj).filter(Boolean);
    comp.fullDirty = false;
  }
  if (comp.theme !== null) {
    const th = comp.theme;
    th.key = key; th.label = label; th.kind = kind; th.stance = stance; th.judgments = comp.judgments;
    comp.themeDirty = false;
    return th;
  }
  comp.theme = { key, label, kind, stance, judgments: comp.judgments };
  comp.themeDirty = false;
  return comp.theme;
}

function scopeThemeOf(state, group) {
  if (!group.themeDirty && group.theme !== null) return group.theme;
  const items = group.members.map((id) => state.items.get(id)).filter(Boolean);
  items.sort((a, b) => ((b.seq - a.seq) || (b.ord - a.ord)));
  const stances = new Set(items.map((j) => j.effStance).filter((x) => typeof x === 'string' && x !== ''));
  const theme = {
    key: `scope:${group.scope}`, label: group.scope, kind: 'scope', stance: stances.size === 1 ? [...stances][0] : null,
    judgments: items.map((j) => ({
      id: j.id, seq: j.seq, ts: j.ts, text: j.text, stance: j.effStance,
      evidence: j.side.evidence.slice(), counter: j.side.counter.slice(), uncertainty: j.side.uncertainty,
    })),
  };
  group.theme = theme; group.themeDirty = false;
  return theme;
}

/** 取 C 的主题簇（索引版）：需要时懒重建一次，之后随追加增量维护；输出与 integrationThemes 同形同序。永不抛。 */
export function integrationStateThemes(ix) {
  try {
    const state = ix.intState;
    if (!state) return integrationThemes(ix.events, { effs: ix.effList, tokenCache: ix.intTokenCache });
    if (state.needsRebuild) rebuildIntegrationState(ix);
    const out = [];
    for (const root of state.activeRoots) {
      const comp = state.comps.get(root);
      if (!comp) continue;
      if (comp.members.length < 2) {
        const it = state.items.get(comp.members[0]);
        if (!it || it.backed !== true || it.scope !== null) continue;
      }
      if (comp.members.length > INTEGRATION_MAX_THEME_JUDGMENTS) {
        if (!comp.splitThemes || comp.themeDirty) {
          const cache = comp._splitCache;
          const newItem = state.items.get(comp.members[comp.members.length - 1]);
          // T-134：单条追加的常见路径先做 O(1) 判定（不把全部 members 映射一遍）；校验缓存前缀仍是同一批对象。
          const canInc = cache && newItem !== undefined && cache.count === comp.members.length - 1
            && cache.items.length === cache.count
            && cache.contentRev === (comp._contentRev || 0)
            && cache.items[0] === state.items.get(comp.members[0])
            && cache.items[cache.count - 1] === state.items.get(comp.members[cache.count - 1]);
          if (canInc) {
            // T-134：单条追加的常见路径——只把新判断并入词图缓存并重算连通分量（O(V+E)），不再全量重建。
            splitCacheAddItem(cache, newItem);
            comp.splitThemes = splitCacheUpdateComponents(cache);
          } else {
            // 首次/结构变化/改正文/合并/重建：仍走原始全量实现保证语义，并建立可继续增量的缓存。
            const its = comp.members.map((id) => state.items.get(id)).filter(Boolean);
            comp._splitCache = buildSplitCache(its);
            comp._splitCache.contentRev = comp._contentRev || 0;
            comp.splitThemes = splitCacheRefreshThemes(comp._splitCache);
          }
          comp.themeDirty = false;
        }
        for (const t of comp.splitThemes) out.push(t);
        continue;
      }
      out.push(compThemeOf(state, root, comp));
    }
    for (const scope of state.activeScopeKeys) {
      const g = state.scopeGroups.get(scope);
      if (g && g.members.length >= 2) out.push(scopeThemeOf(state, g));
    }
    const maxSeqByTheme = new Map();
    for (const t of out) {
      let m = SPLIT_THEME_MAXSEQ.get(t);
      if (m === undefined) m = t.judgments.reduce((acc, j) => Math.max(acc, j.seq || 0), 0);
      maxSeqByTheme.set(t, m);
    }
    out.sort((a, b) => ((maxSeqByTheme.get(b) - maxSeqByTheme.get(a)) || ((a.key < b.key) ? -1 : (a.key > b.key) ? 1 : 0)));
    return out;
  } catch {
    try { return integrationThemes(ix.events, { effs: ix.effList }); } catch { return []; }
  }
}

/** C 候选池（给 scheduler 用）：各 kind 去重、稳定 key、按新鲜度排序并设有界条数。永不抛。 */
export function integrationCandidates(events, opts = {}) {
  try {
    if (!isArr(events)) return [];
    const o = isObj(opts) ? opts : {};
    const out = [];
    const seen = new Set();
    const push = (c) => { if (!c || typeof c.key !== 'string' || c.key === '' || seen.has(c.key)) return; seen.add(c.key); out.push(c); };

    // 1) 主题簇候选（同主题 ≥2 条现行判断）
    const themes = isArr(o.themes) ? o.themes : integrationThemes(events, { effs: o.effs, tokenCache: o.tokenCache });
    let n = 0;
    for (const th of themes) {
      if (th.judgments.length < 2) continue;
      if (n >= INTEGRATION_MAX_THEMES) break;
      // 稳定 key 用主题簇自身 key（kw:标签 / scope:标签）哈希：成员增减不改变冷却/去重身份，也避免大簇每次 O(k log k) 排序哈希。
      const head = th.judgments.slice(0, 20);
      const refs = head.map((j) => j.id);
      const maxSeq = Math.max(0, th.judgments[0] ? (th.judgments[0].seq || 0) : 0);
      push({ key: `integration:theme:${hashIds([typeof th.key === 'string' && th.key !== '' ? th.key : refs.join('|')])}`, kind: 'theme', label: '主题', refs, block: themeBlockOf(th), maxSeq });
      n += 1;
    }

    // 2) 改过不止一次的判断 / 单条有代价背书 + 改口记录
    const byId = o.byId instanceof Map ? o.byId : (() => {
      const m = new Map();
      for (const e of events) if (isObj(e) && typeof e.id === 'string' && !m.has(e.id)) m.set(e.id, e);
      return m;
    })();
    const revByTarget = o.revByTarget instanceof Map ? o.revByTarget : (() => {
      const m = new Map();
      for (const e of events) {
        if (!isObj(e) || isOfferEvent(e)) continue;
        if (e.type !== 'revise' && e.type !== 'revision' && e.type !== 'judgment-revised') continue;
        const refs = isArr(e.refs) ? e.refs : [];
        for (const r of refs) if (typeof r === 'string') { let list = m.get(r); if (!list) { list = []; m.set(r, list); } list.push(e); }
      }
      return m;
    })();
    const quoteOf = (id) => bodyOfEvent(byId.get(id));
    // 索引路径只检查改过 ≥2 次的 id（O(改过的判断)，不扫全部现行判断）；纯函数路径保持原口径。
    const candidateEffs = [];
    const multiSet = o.multiRevIds instanceof Set ? o.multiRevIds : (isArr(o.multiRevIds) ? new Set(o.multiRevIds) : null);
    if (multiSet && o.effMap instanceof Map) {
      for (const jid of multiSet) {
        const eff = o.effMap.get(jid);
        if (isObj(eff) && eff.current !== false && typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '') candidateEffs.push(eff);
      }
    } else {
      const effs = (isArr(o.effs) ? o.effs : effectiveJudgments(events)).filter((e) => isObj(e) && e.current !== false && typeof e.effectiveBody === 'string' && e.effectiveBody.trim() !== '');
      for (const eff of effs) if ((revByTarget.get(eff.id) || []).length >= 2) candidateEffs.push(eff);
    }
    const revCands = [];
    const revCache = o.revCache instanceof Map ? o.revCache : null;
    for (const eff of candidateEffs) {
      const revs = (revByTarget.get(eff.id) || []).slice().sort((a, b) => seqOf(a) - seqOf(b));
      if (revs.length < 2) continue;
      let cand = null;
      let sig = null;
      if (revCache) {
        const last = revs[revs.length - 1];
        sig = `${eff.id}|${eff.effectiveBody}|${eff.verdict || ''}|${eff.ts || ''}|${revs.length}|${last ? `${last.id}|${last.ts || ''}|${last.body || ''}|${(Array.isArray(last.tags) ? last.tags.join(',') : '')}` : ''}`;
        const hit = revCache.get(eff.id);
        if (hit && hit.sig === sig) cand = hit.cand;
      }
      if (cand === null) {
        const side = sideOf(eff, quoteOf);
        const revBits = revs.slice(-3).map((r) => { const v = tagsOf(r).find((t) => t === 'confirmed' || t === 'refined' || t === 'refuted') || null; return `「${bodyOfEvent(r)}」（${v && VERDICT_LABEL[v] ? `${VERDICT_LABEL[v]}，` : ''}${dateOf(r.ts)}，${r.id}）`; });
        const refs = uniqStrings([eff.id, ...revs.map((r) => r.id)]).slice(0, 20);
        cand = {
          key: `integration:revision:${hashIds(refs)}`, kind: 'revision', label: '改过多次',
          refs, maxSeq: seqOf(eff),
          block: `你改过不止一次：「${flat(eff.effectiveBody)}」（${dateOf(eff.ts)}，${eff.id}）；改过：${revBits.join('、')}${sideSuffix(side)}；现在还想守着它吗？`,
        };
        if (revCache) revCache.set(eff.id, { sig, cand });
      }
      revCands.push(cand);
    }
    revCands.sort((a, b) => b.maxSeq - a.maxSeq);
    for (const c of revCands.slice(0, INTEGRATION_MAX_THEMES)) push(c);

    // 3) 关系性（印象 + 关系线索 + 涉及此人的判断/拒绝/改口）；可复用调用方按增量失效缓存好的结果
    const persons = isArr(o.persons) ? o.persons : relationshipClusters(events);
    for (const rel of persons) {
      push({ key: rel.key, kind: 'relationship', label: '关系', refs: rel.refs, block: rel.block, maxSeq: rel.maxSeq });
    }

    // 4) 未整合经历（最小线索）；同样可复用缓存
    const unsettled = isArr(o.unsettled) ? o.unsettled : unsettledExperiences(events);
    let keptCount = 0;
    for (const u of unsettled) {
      if (u.kind === 'kept') {
        if (keptCount >= INTEGRATION_MAX_KEPT) continue;
        keptCount += 1;
      }
      push({ key: u.key, kind: u.kind === 'changed' ? 'unsettled' : 'kept', label: u.kind === 'changed' ? '改过口的拒绝' : '还守着的拒绝', refs: u.refs, block: u.block, maxSeq: u.maxSeq });
    }
    return out;
  } catch { return []; }
}

/** 整节文本的唯一拼装口径（含标题 / 「- 」前缀 / 换行）：渲染与成本统计同源。永不抛。 */
export function integrationTextOf(blocks) {
  try {
    if (!isArr(blocks) || blocks.length === 0) return '';
    const lines = [];
    for (const b of blocks) if (typeof b === 'string' && b.trim() !== '') lines.push(`- ${b}`);
    if (lines.length === 0) return '';
    return `${INTEGRATION_TITLE}\n${lines.join('\n')}`;
  } catch { return ''; }
}

/** 按优先级整块加入，加到超 maxChars 就整条丢掉、试下一条；单条超预算不展示、不截断。永不抛。 */
export function renderIntegration(candidates, settings, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const s = integrationSettingsOf(settings);
    const maxChars = Number.isFinite(o.maxChars) && o.maxChars > 0 ? o.maxChars : s.maxChars;
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : s.maxItems;
    if (!isArr(candidates) || candidates.length === 0) return { text: '', accepted: [] };
    const accepted = [];
    const blocks = [];
    // T-134：按码点长度增量判定，避免每个候选都拼接整段文字再 Array.from（大账本下一次回看要试几十个候选）。
    // 与 integrationTextOf(blocks) 的码点数完全等价：标题 + '\n' + 每行 '- block' 用 '\n' 连接。
    let blockChars = 0;
    let titleChars = -1;
    for (const c of candidates) {
      if (accepted.length >= maxItems) break;
      if (!isObj(c) || typeof c.block !== 'string' || c.block.trim() === '') continue;
      const lineChars = charLen(`- ${c.block}`);
      let nextLen;
      if (blocks.length === 0) {
        if (titleChars < 0) titleChars = charLen(INTEGRATION_TITLE);
        nextLen = titleChars + 1 + lineChars;
      } else {
        nextLen = blockChars + 1 + lineChars;
      }
      if (nextLen > maxChars) continue;
      blocks.push(c.block);
      blockChars = nextLen;
      accepted.push(c);
    }
    if (accepted.length === 0) return { text: '', accepted: [] };
    return { text: integrationTextOf(blocks), accepted };
  } catch { return { text: '', accepted: [] }; }
}

/** 全局前置门：off / 当日卡数已满 / turn 模式轮次未到 时返回 null；不依赖候选派生（O(offers)，追加路径可先短路）。永不抛。 */
export function integrationGate(events, settings, opts = {}) {
  try {
    if (!isArr(events)) return null;
    const o = isObj(opts) ? opts : {};
    const s = integrationSettingsOf(settings);
    if (s.mode === 'off') return null;
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    const intOffers = isArr(o.offerEvents) ? o.offerEvents.filter(isIntegrationOffer) : events.filter(isIntegrationOffer);
    const offersToday = intOffers.filter((e) => localDayOf(msOf(e), timeZone) === today);
    const cardsToday = new Set(offersToday.map((e) => offerCardOf(e) || e.id)).size;
    if (cardsToday >= s.dailyLimit) return null;
    if (s.mode === 'turn') {
      let lastOfferMs = -Infinity;
      for (const e of intOffers) { const t = msOf(e); if (Number.isFinite(t) && t > lastOfferMs) lastOfferMs = t; }
      if (Number.isFinite(lastOfferMs)) {
        let nonHer = 0;
        if (typeof o.nonHerAfter === 'function') {
          // 索引路径：复用共享索引的排序时间数组二分（O(log N)），不再扫全量事件。
          const n = o.nonHerAfter(lastOfferMs);
          if (!Number.isFinite(n)) return null;
          nonHer = n;
        } else {
          for (const e of events) {
            if (!isObj(e) || isOfferEvent(e)) continue;
            const t = msOf(e);
            if (!Number.isFinite(t) || t <= lastOfferMs) continue;
            const kind = sourceKind(e);
            if ((e.type === 'utterance' || e.type === 'see') && kind !== 'her' && kind !== undefined) nonHer += 1;
          }
        }
        if (nonHer < s.everyTurns) return null;
      }
    }
    return { s, nowMs, timeZone, today, intOffers, offersToday, cardsToday, todayKeys: new Set(offersToday.map((e) => offerKeyOf(e))) };
  } catch { return null; }
}

/** C 的调度：off/day/turn、每日卡数上限、冷却、maxOffers、去重；返回 { text, offers }。永不抛。 */
export function scheduleIntegration(events, settings, opts = {}) {
  try {
    if (!isArr(events)) return { text: '', offers: [] };
    const o = isObj(opts) ? opts : {};
    const g = integrationGate(events, settings, { nowMs: o.nowMs, now: o.now, timeZone: o.timeZone, offerEvents: o.offerEvents, nonHerAfter: o.nonHerAfter });
    if (!g) return { text: '', offers: [] };
    const { s, nowMs, today, intOffers, cardsToday, todayKeys } = g;
    const candidates = isArr(o.candidates) ? o.candidates : integrationCandidates(events, { effs: o.effs });
    // 每个候选 key 的提醒次数/最近提醒时间一次算好（O(offers + candidates)），避免候选数 × offer 数。
    const keyStats = new Map();
    for (const e of intOffers) {
      const k = offerKeyOf(e);
      if (typeof k !== 'string' || k === '') continue;
      let st = keyStats.get(k);
      if (!st) { st = { count: 0, lastMs: -Infinity }; keyStats.set(k, st); }
      st.count += 1;
      const t = msOf(e); if (Number.isFinite(t) && t > st.lastMs) st.lastMs = t;
    }
    const eligible = [];
    for (const c of candidates) {
      if (!isObj(c) || typeof c.key !== 'string' || typeof c.block !== 'string') continue;
      const st = keyStats.get(c.key);
      const count = st ? st.count : 0;
      const lastMs = st ? st.lastMs : -Infinity;
      if (count >= s.maxOffers) continue;
      if (Number.isFinite(lastMs) && nowMs - lastMs < s.cooldownDays * DAY_MS) continue;
      if (todayKeys.has(c.key)) continue;
      eligible.push(c);
    }
    const { text, accepted } = renderIntegration(eligible, settings, { maxChars: s.maxChars, maxItems: s.maxItems });
    if (text === '' || accepted.length === 0) return { text: '', offers: [] };
    const cardId = `${INTEGRATION_CARD_PREFIX}${today}:${cardsToday}`;
    const offers = accepted.map((c) => ({ key: c.key, refs: Array.isArray(c.refs) ? c.refs.slice(0, 20) : [], body: c.block, cardId, day: today }));
    return { text, offers };
  } catch { return { text: '', offers: [] }; }
}

/** 今日回看成本与状态（只读对账，来自 integration offer 事件；不回显用户内容）。永不抛。 */
export function integrationStats(events, opts = {}) {
  const out = {
    ok: true, today: null, cards: 0, candidates: 0, chars: 0, tokens: 0, lastOfferTs: null, mode: null,
    maxChars: 0, dailyLimit: 0, budgetChars: 0, remainingCards: 0, remainingChars: 0, remainingCardChars: 0,
  };
  try {
    if (!isArr(events)) return out;
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    out.today = today;
    const s = integrationSettingsOf(o.settings);
    out.mode = s.mode; out.maxChars = s.maxChars; out.dailyLimit = s.dailyLimit; out.budgetChars = s.dailyLimit * s.maxChars;
    const groups = new Map(); const order = [];
    let lastCardKey = null; let lastMs = -Infinity;
    for (const e of events) {
      if (!isIntegrationOffer(e)) continue;
      const t = msOf(e);
      if (!Number.isFinite(t)) continue;
      if (localDayOf(t, timeZone) !== today) continue;
      out.candidates += 1;
      const card = offerCardOf(e) || `offer:${typeof e.id === 'string' ? e.id : String(out.candidates)}`;
      if (!groups.has(card)) { groups.set(card, []); order.push(card); }
      groups.get(card).push(typeof e.body === 'string' ? e.body : '');
      if (t > lastMs) { lastMs = t; out.lastOfferTs = e.ts; lastCardKey = card; }
    }
    out.cards = groups.size;
    const cardChars = new Map();
    for (const key of order) {
      const text = integrationTextOf(groups.get(key));
      const n = charLen(text);
      cardChars.set(key, n);
      out.chars += n;
      out.tokens += estimateTokens(text);
    }
    out.remainingCards = Math.max(0, s.dailyLimit - out.cards);
    out.remainingChars = Math.max(0, out.budgetChars - out.chars);
    out.remainingCardChars = Math.max(0, s.maxChars - (lastCardKey === null ? 0 : (cardChars.get(lastCardKey) || 0)));
  } catch { /* ignore */ }
  return out;
}

/** 数组路径的呈现入口（其它旧路径/测试用）：返回文本字符串。永不抛。 */
export function presentIntegration(visible, opts = {}) {
  try {
    if (!isArr(visible)) return '';
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : (Number.isFinite(o.nowMs) ? o.nowMs : Date.now());
    return scheduleIntegration(visible, o.settings, { nowMs, timeZone: o.timeZone }).text;
  } catch { return ''; }
}

export default {
  INTEGRATION_TITLE, INTEGRATION_CARD_PREFIX, INTEGRATION_DEFAULTS, integrationSettingsOf,
  integrationThemes, relationshipClusters, unsettledExperiences, unsettledExperiencesIndexed, integrationCandidates,
  integrationTextOf, renderIntegration, integrationGate, scheduleIntegration, integrationStats, presentIntegration,
  createIntegrationState, integrationStateIngestRefs, integrationStateIngestEff, integrationStateThemes,
};
