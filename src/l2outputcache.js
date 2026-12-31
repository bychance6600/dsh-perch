/**
 * T-105 返工：每轮 L2 其余 9 个「与时间/settings 无关」节的输出缓存 + 追加事件依赖判定。
 *
 * 背景：perch:knowledge / claims / absorb / narrative / relation / hazards / hot / impressions / self 的呈现只依赖
 * visible 事件集合（不读 now/settings/timeZone；material 与 will 仍每次现算）。它们各自 O(N) 扫描，50k 账本下
 * 会让 14 节全 pass 随 N 线性增长。这里按「共享账本视图（growthindex 的 index 对象）」缓存其输出：
 * - warm（账本未变）直接命中；
 * - 追加后只对「可能受新增事件影响」的节重算，其余复用（并推进版本）；
 * - 只要依赖判定说可能影响就重算（保守），不会复用过期结果；索引重建/重置 → 新 index 对象 → 缓存自然失效；
 * - 输出仍由原 present 函数生成（语义逐字不变），本模块只做缓存与失效判定。
 *
 * 依赖判定依据各 present 函数实际读取的字段/标签（见各分支注释）；任何非普通对象/异常形状一律按「可能影响」重算。
 */
import { classifyClaim } from './claims.js';
import { hazardsOf } from './hazards.js';
import { APPEND_LOG_MAX } from './growthindex.js';

export const CACHED_SECTIONS = Object.freeze(['knowledge', 'claims', 'absorb', 'narrative', 'relation', 'hazards', 'hot', 'impressions', 'self']);
const CACHED = new Set(CACHED_SECTIONS);

const caches = new WeakMap(); // index -> { ctx, sections: Map(sectionId -> {version, output}) }
const stats = { hits: 0, misses: 0, reusedAfterAppend: 0, affectedRecomputes: 0 };

function isObj(v) { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } }
const tagsOf = (e) => { try { return Array.isArray(e.tags) ? e.tags : []; } catch { return []; } };
function sourceOf(e) { try { return isObj(e.source) ? e.source : null; } catch { return null; } }
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isPerception = (tags) => tags.some((t) => t === 'host-see' || t === 'look' || t === 'notice' || (typeof t === 'string' && t.startsWith('notice:')));
const setHas = (arr, v) => Array.isArray(arr) && arr.includes(v);

/** 追加事件对缓存上下文的影响（absorb 的 adoptedRefs / knowledge 的 hasTaggedKnowledge 是全局标记，需增量维护）。永不抛。 */
function noteContext(ctx, e) {
  try {
    if (!isObj(e)) return;
    const tags = tagsOf(e);
    const src = sourceOf(e);
    const kind = src ? src.kind : undefined;
    if (kind === 'her' && e.type === 'judgment' && (tags.includes('stance:adopt') || tags.includes('stance:adopted')) && Array.isArray(e.refs)) {
      for (const r of e.refs) if (typeof r === 'string' && r !== '') ctx.adoptedRefs.add(r);
    }
    if (!isPerception(tags) && tags.includes('knowledge')) ctx.hasTaggedKnowledge = true;
  } catch { /* ignore */ }
}

function buildContext(ix) {
  const ctx = { adoptedRefs: new Set(), hasTaggedKnowledge: false, version: ix.version, appendBase: ix.appendBase };
  for (const e of ix.events) noteContext(ctx, e);
  return ctx;
}

function ensureContext(ix, holder) {
  if (!holder.ctx) { holder.ctx = buildContext(ix); return; }
  const ctx = holder.ctx;
  if (ctx.version === ix.version && ctx.appendBase === ix.appendBase) return;
  if (ctx.version < ix.appendBase || ctx.appendBase !== ix.appendBase) {
    // 追加日志已被裁剪（或代际变化）→ 全量重建上下文（O(N)，只在长时间不取缓存且大量追加后发生）。
    holder.ctx = buildContext(ix);
    return;
  }
  const from = ctx.version - ix.appendBase;
  for (let i = Math.max(0, from); i < ix.appendLog.length; i += 1) noteContext(ctx, ix.appendLog[i]);
  ctx.version = ix.version;
}

/** 追加事件 e 是否可能改变某节输出（保守：返回 true 则重算）。 */
export function mayAffectSection(sectionId, e, ctx) {
  try {
    if (!isObj(e)) return true;
    const tags = tagsOf(e);
    // T-119 G0：删除/派生失效/重置可能让任何节的引用材料消失，缓存必须重算（保守）。
    if (e.type === 'deleted' || e.type === 'derived-invalidated' || e.type === 'reset-completed') return true;
    if (tags.some((t) => t === 'deleted' || t === 'tombstone' || t === 'derived-invalidated')) return true;
    const src = sourceOf(e);
    const kind = src ? src.kind : undefined;
    const per = isPerception(tags);
    const sup = tags.includes('superseded') || tags.includes('invalidated');
    switch (sectionId) {
      case 'knowledge': {
        // presentKnowledge：see 事实（非 her 来源）+ superseders（任何来源）+ 更正标记 + hasTaggedKnowledge 池切换。
        if (sup) return true;
        if (tags.includes('knowledge') && !per) return true;
        if (e.action === 'see' && ['owner', 'other', 'world', 'system'].includes(kind) && typeof e.body === 'string' && e.body.trim() !== '' && !per) {
          if (!ctx.hasTaggedKnowledge) return true; // pool=clean：新 see 事实会进候选
          return false; // hasTaggedKnowledge 时 pool 只含 knowledge/superseded 标签（已在上面的分支处理）
        }
        return false;
      }
      case 'claims': {
        // presentClaims：非 her 来源、非感知、body 非空的 claim 分类事件；quote 受更正标记影响。
        if (sup) return true;
        if (!(src !== null && ['owner', 'other', 'world', 'system'].includes(kind))) return false;
        if (per) return false;
        if (typeof e.body !== 'string' || e.body.trim() === '') return false;
        return classifyClaim(e.body).kind !== null;
      }
      case 'absorb': {
        // presentAbsorbed：她的 stance:adopt(ed) judgment 的 refs 决定 adoptedRefs / 吸收状态；候选本身是 adoptedRefs 里的事件；
        // quote 受更正标记影响。
        if (sup) return true;
        if (kind === 'her' && e.type === 'judgment' && (tags.includes('stance:adopt') || tags.includes('stance:adopted'))
          && Array.isArray(e.refs) && e.refs.some((r) => typeof r === 'string' && r !== '')) return true;
        if (typeof e.id === 'string' && ctx.adoptedRefs.has(e.id)) return true;
        return false;
      }
      case 'narrative': {
        // P3 现行性：规范 revise 会改 self-statement 的现行正文/状态，narrative 计数与分类要跟着重算。
        if (e.type === 'revise') return true;
        // narrativeReviewState / narrativeDiversity：narrative-review 标记、她的 self-statement、她的 withdraw 撤回。
        if (tags.includes('narrative-review')) return true;
        if (kind === 'her' && (tags.includes('self-statement') || tags.includes('withdraw'))) return true;
        return false;
      }
      case 'relation': {
        // relationSignals（her + counts + scope:/permit:/survived:）、openItems（her promise/question、关闭标签）。
        const REL_TAGS = ['counts', 'promise', 'question', 'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped'];
        return REL_TAGS.some((t) => tags.includes(t));
      }
      case 'hazards':
        return hazardsOf(e).length > 0;
      case 'hot': {
        // presentHot：think/think、system、hot-entity 且 hot-entity:<非空实体>。
        if (e.type !== 'think' || e.action !== 'think' || kind !== 'system' || !tags.includes('hot-entity')) return false;
        return tags.some((t) => typeof t === 'string' && t.startsWith('hot-entity:') && t.slice('hot-entity:'.length).trim() !== '');
      }
      case 'impressions': {
        // impressions：她的 impression 事件（think/utterance/say）+ revise 改口；personNames 非 her 的 person_id+nickname/card；
        // aliasTable 的 entity-alias-confirmed / entity-alias-rejected。
        if (e.type === 'revise') return true;
        if (e.type === 'entity-alias-confirmed' || e.type === 'entity-alias-rejected') return true;
        if (kind === 'her' && tags.includes('impression')) return true;
        if (src !== null && src.kind !== 'her' && nonEmptyString(src.person_id) && (nonEmptyString(src.nickname) || nonEmptyString(src.card))) return true;
        return false;
      }
      case 'self': {
        // selfStatements：她的 self-statement（revise 改状态）；boundaries：她的 refusal。任何 revise 都可能改状态（保守）。
        if (e.type === 'revise') return true;
        if (kind === 'her' && (tags.includes('self-statement') || e.type === 'refusal')) return true;
        return false;
      }
      default:
        return true;
    }
  } catch { return true; }
}

/**
 * 取某节输出：warm 命中缓存；追加后只重算受影响节。compute 必须与旧路径逐字一致（调用方传原 present 函数）。
 * 非缓存节（material / will / growth 三节）直接 compute。永不抛（compute 失败向上抛由调用方处理）。
 */
export function cachedSectionOutput(ix, sectionId, compute) {
  if (!CACHED.has(sectionId) || !ix || !Array.isArray(ix.events) || !Array.isArray(ix.appendLog)) return compute();
  let holder = caches.get(ix);
  if (!holder) { holder = { ctx: null, sections: new Map() }; caches.set(ix, holder); }
  ensureContext(ix, holder);
  const entry = holder.sections.get(sectionId);
  const version = ix.version;
  if (entry && entry.version === version) { stats.hits += 1; return entry.output; }
  if (entry) {
    if (entry.version >= ix.appendBase) {
      const from = entry.version - ix.appendBase;
      const appended = ix.appendLog.slice(from, from + APPEND_LOG_MAX);
      let affected = false;
      for (const e of appended) { if (mayAffectSection(sectionId, e, holder.ctx)) { affected = true; break; } }
      if (!affected) {
        entry.version = version;
        stats.reusedAfterAppend += 1;
        return entry.output;
      }
    }
    stats.affectedRecomputes += 1;
  } else {
    stats.misses += 1;
  }
  const output = compute();
  holder.sections.set(sectionId, { version, output });
  return output;
}

/** 只读观测（测试/基准用）。 */
export function l2OutputCacheStats() {
  return { ...stats, cachedSections: CACHED_SECTIONS.slice() };
}
export function resetL2OutputCacheStats() {
  stats.hits = 0; stats.misses = 0; stats.reusedAfterAppend = 0; stats.affectedRecomputes = 0;
}
