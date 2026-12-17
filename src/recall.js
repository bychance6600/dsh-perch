/**
 * 第 2 层 · 翻旧事 · 词面主干 L0（字 bigram + IDF）。
 *
 * - 零资产、零分词器：NFKC → 小写 → 空白折叠为单空格 → trim，再按 Unicode 码点切相邻 2 字滑窗。
 * - 天然零分：零重叠就是零分，零分不进 results；没命中就回空数组 + abstained + reason，绝不补足 k 条。
 * - 纯函数：不读时钟、不碰 fs、不调模型、不改入参；同样输入两次结果逐字节一致。
 * - 每个结果带来源层 layer:'L0' 与原始分 score（不归一化），ts 原样带上。
 * - 排序：score 降序 → ts 降序（Date.parse，坏时间排最后）→ id 升序（普通 < / > 比较，不用 localeCompare）。
 */
import { fail } from './errors.js';

/** 规范化文本：NFKC → 小写 → 空白折叠为单空格 → trim。非字符串按空串处理。 */
function normalizeText(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/**
 * 字 bigram：按 Unicode 码点（不是 UTF-16 码元）取相邻 2 字滑窗。
 * 1 字文本退化为该单字；空 / 只有空白 / 非字符串 → []。
 */
export function textBigrams(text) {
  if (typeof text !== 'string') return [];
  const chars = Array.from(normalizeText(text));
  if (chars.length === 0) return [];
  if (chars.length === 1) return [chars[0]];
  const out = [];
  for (let i = 0; i + 1 < chars.length; i += 1) out.push(chars[i] + chars[i + 1]);
  return out;
}

/** ts 的数值视图：非字符串 / 读不出来的时间是 NaN（排序时排最后）。 */
function parseTs(ts) {
  return typeof ts === 'string' ? Date.parse(ts) : Number.NaN;
}

/** score 降序 → ts 降序（坏时间最后）→ id 升序（普通字符串比较）。 */
function compareMatches(a, b) {
  if (a.score !== b.score) return b.score - a.score;
  const aBad = Number.isNaN(a.tsValue);
  const bBad = Number.isNaN(b.tsValue);
  if (aBad !== bBad) return aBad ? 1 : -1;
  if (!aBad && a.tsValue !== b.tsValue) return b.tsValue - a.tsValue;
  if (a.event.id < b.event.id) return -1;
  if (a.event.id > b.event.id) return 1;
  return 0;
}

/**
 * L0 主排序器：events 里 body 是非空字符串的事件为候选；查询 bigram 去重后逐个匹配，
 * score = Σ idf(t)，idf(t) = ln(1 + (N - df(t) + 0.5) / (df(t) + 0.5))。
 * → { layer:'L0', abstained, reason, results:[{ seq, id, score, layer:'L0', ts }] }。
 */
/** M10：整段 query 精确命中的加分；search 用它判断「精确命中时跳过否定过滤」（原文引用时否定词是原文一部分）。 */
export const EXACT_BONUS = 1000;
export function rankL0(events, query, { limit = 10, exactQuery } = {}) {
  // limit 必须是 ≥0 的整数；负数 / 小数 / NaN / 非数字一律拒。limit === 0 合法：
  // 结果截光也算弃答（results 空 ⇔ abstained:true 恒成立，reason 为 'limit-zero'）。
  if (!Number.isInteger(limit) || limit < 0) {
    fail('E_BAD_ARGUMENT', `rankL0：limit 必须是 ≥0 的整数，收到 ${String(limit)}`);
  }
  const all = Array.isArray(events) ? events : [];
  const candidates = [];
  for (const event of all) {
    if (event === null || typeof event !== 'object') continue;
    if (typeof event.body !== 'string' || event.body === '') continue;
    candidates.push({ event, bigrams: new Set(textBigrams(event.body)) });
  }
  const n = candidates.length;
  const queryBigrams = [...new Set(textBigrams(query))];

  const matched = [];
  if (queryBigrams.length > 0 && n > 0) {
    const docFreq = new Map();
    for (const { bigrams } of candidates) {
      for (const t of bigrams) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
    }
    const idf = new Map();
    for (const t of queryBigrams) {
      const df = docFreq.get(t) ?? 0;
      idf.set(t, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
    }
    // M10：整段 query 出现在正文里的事件（精确匹配直觉）加权置顶——中文连续片段在高频前缀事件里被挤出 top5 的修复。
    // exactQuery = 原始 query（未过 parseQuery 的否定挖词），避免「不是助手」被拆坏。
    const rawQuery = typeof exactQuery === 'string' && exactQuery !== '' ? exactQuery : query;
    const qNorm = typeof rawQuery === 'string' ? normalizeText(rawQuery) : '';
    const exactBonus = qNorm.length >= 4 ? EXACT_BONUS : 0;
    for (const { event, bigrams } of candidates) {
      let score = 0;
      for (const t of queryBigrams) if (bigrams.has(t)) score += idf.get(t);
      if (score > 0) {
        const full = exactBonus > 0 && normalizeText(event.body).includes(qNorm) ? exactBonus : 0;
        matched.push({ event, score: score + full, tsValue: parseTs(event.ts) });
      }
    }
    matched.sort(compareMatches);
  }

  let reason = null;
  if (queryBigrams.length === 0) reason = 'empty-query';
  else if (n === 0) reason = 'no-events';
  else if (matched.length === 0) reason = 'no-overlap';
  else if (limit === 0) reason = 'limit-zero'; // 有命中但 limit 截光：仍是弃答，不冒充“有结果”

  const results = matched.slice(0, limit).map(({ event, score }) => ({
    seq: event.seq,
    id: event.id,
    score,
    layer: 'L0',
    ts: event.ts,
  }));
  return { layer: 'L0', abstained: reason !== null, reason, results };
}
