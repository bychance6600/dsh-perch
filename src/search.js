/**
 * 第 2 层 · 翻旧事 · 检索流水线收口（core-084）。
 *
 * 级联（前层命中 ≥1 就不进后层，禁止混合打分）：
 * - 纯指代 → L3；
 * - 否则 L0 词面 → 否定过滤 → 内容去重 → 按 episode 聚合 → 可选 L1 重排；
 * - L0 空 → 标签查 → L2 图 → L4 换词查；
 * - 全空 → 空 results + abstained:true + reason:'no-match'，绝不补足 k 条。
 *
 * 纯函数：不读时钟、不碰 fs、不改入参；结果条目原样保留各层字段（不重写、不新增）。
 * 除 limit 非法抛 E_BAD_ARGUMENT 外永不抛。
 */
import { parseQuery, filterNegated, labelMatches } from './query.js';
import { rankL0 } from './recall.js';
import { rerankL1 } from './vector.js';
import { dedupeHits, aggregateByEpisode, episodeMap } from './episode.js';
import { resolveL2 } from './l2.js';
import { isDeixisOnly, resolveL3 } from './l3.js';
import { runL4 } from './l4.js';
import { fail } from './errors.js';

const MAX = Number.MAX_SAFE_INTEGER;

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 兜底调用：阶段内部意外抛错按空结果处理（永不外抛）。 */
function safeCall(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

/** 读选项：options 非对象按全默认；limit 读取抛错 → E_BAD_ARGUMENT；其余读不出按缺省。 */
function readOptions(options) {
  const defaults = { limit: 10, embed: null, expand: null, aliases: null };
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return defaults;
  let rawLimit;
  try {
    rawLimit = options.limit;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `search：limit 读取失败：${describeValue(cause?.message ?? cause)}`);
  }
  const read = (key) => { try { return options[key]; } catch { return undefined; } };
  const embed = read('embed');
  const expand = read('expand');
  return {
    limit: rawLimit === undefined ? 10 : rawLimit,
    embed: typeof embed === 'function' ? embed : null,
    expand: typeof expand === 'function' ? expand : null,
    aliases: read('aliases'),
  };
}

const badInput = () => ({ results: [], abstained: true, reason: 'bad-input', layersUsed: [], guesses: [] });

/**
 * 检索入口：search(events, query, { limit = 10, embed = null, expand = null, aliases = null })
 * → { results, abstained, reason, layersUsed, guesses }。
 */
export function search(events, query, options = {}) {
  const { limit, embed, expand, aliases } = readOptions(options);
  if (!Number.isInteger(limit) || limit < 0) {
    fail('E_BAD_ARGUMENT', `search：limit 必须是 ≥0 的整数，收到 ${describeValue(limit)}`);
  }
  if (!safeIsArray(events) || typeof query !== 'string') return badInput();

  const parsed = parseQuery(query, { aliases });
  const attempts = [];

  // L3 优先：纯指代查询（零内容词）不走词面/标签/图/换词。
  if (isDeixisOnly(query)) {
    const r3 = resolveL3(events, query, { limit });
    return {
      results: safeIsArray(r3?.results) ? r3.results : [],
      abstained: r3?.abstained === true,
      reason: r3?.reason ?? null,
      layersUsed: ['L3'],
      guesses: [],
    };
  }

  // L0 级联：词面命中 → 否定过滤 → 去重 → 按 episode 聚合 → 可选 L1 重排。
  if (parsed.positive !== '') {
    attempts.push('L0');
    let hits = safeCall(() => rankL0(events, parsed.positive, { limit: MAX }).results, []);
    if (!safeIsArray(hits)) hits = [];
    hits = safeCall(() => filterNegated(events, hits, parsed.negated), []);
    hits = safeCall(() => dedupeHits(events, hits), hits);
    const map = safeCall(() => episodeMap(events).bySeq, {});
    const agg = safeCall(
      () => aggregateByEpisode({ events, hits, bySeq: map, limit: MAX }).results,
      hits,
    );
    const candidates = safeIsArray(agg) ? agg : [];
    let ordered = candidates;
    let l1Used = false;
    if (typeof embed === 'function') {
      const rr = safeCall(
        () => rerankL1({ events, hits: candidates, query: parsed.positive, embed }),
        null,
      );
      if (rr !== null && rr.degraded === false && safeIsArray(rr.results)) {
        ordered = rr.results;
        l1Used = candidates.length > 0;
      } else {
        ordered = candidates;
      }
    }
    if (l1Used) attempts.push('L1');
    const top = safeIsArray(ordered) ? ordered.slice(0, limit) : [];
    if (top.length > 0) {
      return {
        results: top,
        abstained: false,
        reason: null,
        layersUsed: l1Used ? ['L0', 'L1'] : ['L0'],
        guesses: [],
      };
    }
  }

  // 标签：有请求标签才试。
  const labels = parsed.labels;
  if (labels.emotion.length > 0 || labels.scene.length > 0) {
    attempts.push('label');
    const lm = safeCall(() => labelMatches(events, labels), null);
    const lmResults = safeIsArray(lm?.results) ? lm.results : [];
    const top = safeCall(() => filterNegated(events, lmResults, parsed.negated), []).slice(0, limit);
    if (top.length > 0) {
      return { results: top, abstained: false, reason: null, layersUsed: ['label'], guesses: [] };
    }
  }

  const fallbackQuery = parsed.positive || query;

  // L2 图。
  attempts.push('L2');
  const r2 = safeCall(() => resolveL2({ events, query: fallbackQuery, limit: MAX }), null);
  const r2Results = safeIsArray(r2?.results) ? r2.results : [];
  const top2 = safeCall(() => filterNegated(events, r2Results, parsed.negated), []).slice(0, limit);
  if (top2.length > 0) {
    return { results: top2, abstained: false, reason: null, layersUsed: ['L2'], guesses: [] };
  }

  // L4 换词查：仅在调用方注入 expand 时试；guesses 只回传、不进 results。
  let guesses = [];
  if (typeof expand === 'function') {
    attempts.push('L4');
    const r4 = safeCall(() => runL4({ events, query: fallbackQuery, expand, limit }), null);
    guesses = safeIsArray(r4?.guesses) ? r4.guesses : [];
    const r4Results = safeIsArray(r4?.results) ? r4.results : [];
    const top4 = safeCall(() => filterNegated(events, r4Results, parsed.negated), []).slice(0, limit);
    if (top4.length > 0) {
      return { results: top4, abstained: false, reason: null, layersUsed: ['L4'], guesses };
    }
  }

  return { results: [], abstained: true, reason: 'no-match', layersUsed: attempts, guesses };
}
