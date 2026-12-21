/**
 * 第 2 层 · 翻旧事 · L4 换词查（扩展词只检索 + 字面重叠硬约束 + 猜测隔离）。
 *
 * - 扩展器 expand(query) 由调用方注入；本模块不调模型、不碰网络/fs、不读时钟。
 * - 扩展词只用于检索：先用 rankL0(events, term) 找候选，候选按扩展词顺序 + 命中顺序合并，
 *   按 seq 去重（先到先得）。
 * - 硬约束：候选事件 body 与原 query 的 textBigrams 有交集 → results；
 *   没有交集 → guesses（只是猜测，不能进上下文）。
 * - 结果条目不携带 body/引文，扩展词只出现在 viaTerm 标记里，永不拼进陈述文本。
 * - 纯函数：不改入参；同输入同输出。
 */
import { textBigrams, rankL0 } from './recall.js';
import { fail } from './errors.js';

export const L4_LAYER = 'L4';

/** 空结果壳：降级与正常空结果都从这里派生，避免漏字段。 */
function emptyOutcome(over = {}) {
  return {
    results: [],
    guesses: [],
    expandedTerms: [],
    degraded: false,
    reason: null,
    ...over,
  };
}

/**
 * L4 换词查：
 * → { results, guesses, expandedTerms, degraded, reason }。
 * limit 非 ≥0 整数 → 抛 E_BAD_ARGUMENT；其余坏输入一律空结果 + degraded:true + reason，不抛。
 */
export function runL4(input = {}) {
  const { events, query, expand, limit = 10 } =
    input !== null && typeof input === 'object' ? input : {};
  if (!Number.isInteger(limit) || limit < 0) {
    fail('E_BAD_ARGUMENT', `runL4：limit 必须是 ≥0 的整数，收到 ${String(limit)}`);
  }
  if (!Array.isArray(events)) return emptyOutcome({ degraded: true, reason: 'events 不是数组' });
  if (typeof query !== 'string') return emptyOutcome({ degraded: true, reason: 'query 不是字符串' });

  // 原查询没有 bigram（空 / 纯空白）：直接空结果、不算降级，也不调用 expand。
  const queryBigrams = new Set(textBigrams(query));
  if (queryBigrams.size === 0) return emptyOutcome();

  if (typeof expand !== 'function') {
    return emptyOutcome({ degraded: true, reason: 'expand 不是函数' });
  }
  let rawTerms;
  try {
    rawTerms = expand(query);
  } catch {
    return emptyOutcome({ degraded: true, reason: 'expand 抛错' });
  }
  if (!Array.isArray(rawTerms)) {
    return emptyOutcome({ degraded: true, reason: 'expand 没有返回数组' });
  }

  // 扩展词清洗：非空字符串（trim 后）、按 trim 后的字面去重、剔除与 query 字面相同的词、保序。
  const queryTrimmed = query.trim();
  const expandedTerms = [];
  const seenTerms = new Set();
  for (const raw of rawTerms) {
    if (typeof raw !== 'string') continue;
    const term = raw.trim();
    if (term === '' || term === queryTrimmed || seenTerms.has(term)) continue;
    seenTerms.add(term);
    expandedTerms.push(term);
  }

  // seq → body：与 rankL0 的候选筛选一致（body 为非空字符串；同 seq 只认第一条）。
  const bodyBySeq = new Map();
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue;
    if (typeof event.body !== 'string' || event.body === '') continue;
    if (!bodyBySeq.has(event.seq)) bodyBySeq.set(event.seq, event.body);
  }

  const seenSeq = new Set();
  const results = [];
  const guesses = [];
  for (const term of expandedTerms) {
    // 上限取足够大（合法 ≥0 整数），不随 events 长度收紧；结果截断由本卡的 limit 做。
    const out = rankL0(events, term, { limit: Number.MAX_SAFE_INTEGER });
    for (const hit of out.results) {
      if (seenSeq.has(hit.seq)) continue; // 按 seq 去重，先到先得
      seenSeq.add(hit.seq);
      const body = bodyBySeq.get(hit.seq);
      const overlaps =
        typeof body === 'string' && textBigrams(body).some((bg) => queryBigrams.has(bg));
      const item = {
        seq: hit.seq,
        id: hit.id,
        score: hit.score,
        layer: L4_LAYER,
        ts: hit.ts,
        viaTerm: term,
      };
      if (overlaps) results.push(item);
      else guesses.push(item);
    }
  }

  return {
    results: results.slice(0, limit),
    guesses: guesses.slice(0, limit),
    expandedTerms,
    degraded: false,
    reason: null,
  };
}
