/**
 * 第 9 层 · 连续性同题配对统计（wire/cont-oracle）：纯函数、零依赖、永不抛、无随机数、无时钟。
 * 口径见 docs/迁移基准统计口径-预注册-2026-12-20.md §4（草案）：
 *   - 配对单位：同一 qid 在旧侧（冻结 6.2 重放）与新侧（迁移后 rewrite）各判一次「top5 是否命中参考出处」（二元）。
 *   - hit：该侧返回的 refs 命中 gold 集合（qid 本身 + 同文别名；与 evaluateRetrieval 的 gold-id-or-same-body 同口径）。
 *   - b = 旧命中新未命中（新丢），c = 旧未命中新命中（新得）；n = 配对数。
 *   - 配对差 diff = newHitRate − oldHitRate = (c−b)/n；丢失率差 lossRateDiff = newLossRate − oldLossRate = (b−c)/n（正 = 新侧丢得多）。
 *   - 配对差 Wald 标准误 se = sqrt((b+c) − (b−c)²/n) / n；单侧 95% 下界 lowerBound = diff − z·se（z = 1.6448536269514722）。
 *     与 src/blindstats.js 的 pairedNonInferiority 同式；本模块不内置判据边际（−0.02 在 migrationgate 判）。
 *   - McNemar 精确双侧 pValue 复用 blindstats.mcnemarExact，只作描述性差异证据。
 *   - 分组：固定输出 category='all' 的总体，再按每题的 category（缺省 critical → 'critical' / 'non-critical'）分组；空组不输出。
 */
import { mcnemarExact } from './blindstats.js';

export const PAIREDCI_ALPHA = 0.05;
export const PAIREDCI_Z_ONE_SIDED_95 = 1.6448536269514722;
export const PAIREDCI_METHOD = 'paired-wald-one-sided-95';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';

/** refs 规范化：只留非空字符串，不改入参。 */
function normRefs(refs) {
  if (!Array.isArray(refs)) return [];
  const out = [];
  for (const r of refs) if (isStr(r) && r !== '') out.push(r);
  return out;
}

/** 结果数组/对象 → Map(qid → {refs})；重复 qid 取首个，坏项跳过。 */
function indexResults(results) {
  const map = new Map();
  const list = Array.isArray(results) ? results : isObj(results) ? Object.entries(results).map(([qid, r]) => ({ ...(isObj(r) ? r : {}), qid })) : [];
  for (const r of list) {
    if (!isObj(r) || !isStr(r.qid) || r.qid === '' || map.has(r.qid)) continue;
    map.set(r.qid, { refs: normRefs(r.refs) });
  }
  return map;
}

/** 某侧某题的 gold 集合：qid 本身 + 调用方给的别名（同文事件 id）；别名表可为普通对象或 Map。 */
function goldSet(qid, gold) {
  const set = new Set([qid]);
  let extra;
  if (gold instanceof Map) extra = gold.get(qid);
  else if (isObj(gold) && Object.hasOwn(gold, qid)) extra = gold[qid];
  if (Array.isArray(extra)) for (const id of extra) if (isStr(id) && id !== '') set.add(id);
  return set;
}

/**
 * 逐题配对：queries [{qid, critical?, category?}]、oldResults/newResults [{qid, found, refs}]、oldGold/newGold {qid: [同文 id]}。
 * 返回 {ok, pairs:[{qid, category, critical, oldHit, newHit}], skipped:[{index, qid?, why}]}。缺任一侧结果、重复 qid、坏题都跳过并记 skipped。
 */
export function pairHits(input) {
  const pairs = [], skipped = [];
  try {
    const { queries, oldResults, newResults, oldGold, newGold } = isObj(input) ? input : {};
    if (!Array.isArray(queries)) return { ok: false, why: 'bad-queries', pairs, skipped };
    const oldMap = indexResults(oldResults), newMap = indexResults(newResults);
    const seen = new Set();
    for (let i = 0; i < queries.length; i += 1) {
      const q = queries[i];
      if (!isObj(q) || !isStr(q.qid) || q.qid === '') { skipped.push({ index: i, why: 'bad-query' }); continue; }
      if (seen.has(q.qid)) { skipped.push({ index: i, qid: q.qid, why: 'duplicate-qid' }); continue; }
      seen.add(q.qid);
      const o = oldMap.get(q.qid), n = newMap.get(q.qid);
      if (o === undefined) { skipped.push({ index: i, qid: q.qid, why: 'old-missing' }); continue; }
      if (n === undefined) { skipped.push({ index: i, qid: q.qid, why: 'new-missing' }); continue; }
      const og = goldSet(q.qid, oldGold), ng = goldSet(q.qid, newGold);
      const category = isStr(q.category) && q.category.trim() !== '' ? q.category.trim() : q.critical === true ? 'critical' : 'non-critical';
      pairs.push({ qid: q.qid, category, critical: q.critical === true, oldHit: o.refs.some((id) => og.has(id)), newHit: n.refs.some((id) => ng.has(id)) });
    }
    return { ok: true, pairs, skipped };
  } catch { return { ok: false, why: 'pair-error', pairs, skipped }; }
}

/**
 * 单组配对统计：pairs [{oldHit, newHit}]（亦接受 {old, new}）。
 * 返回数字/布尔/方法名，不含 qid/正文。n=0 时比率为 null（不冒充 0），lowerBound=null。永不抛。
 */
export function pairedStats(list) {
  const arr = Array.isArray(list) ? list.filter(isObj) : [];
  const n = arr.length;
  let both = 0, b = 0, c = 0, neither = 0;
  for (const p of arr) {
    const o = (p.oldHit ?? p.old) === true, nn = (p.newHit ?? p.new) === true;
    if (o && nn) both += 1; else if (o && !nn) b += 1; else if (!o && nn) c += 1; else neither += 1;
  }
  if (n === 0) return { n: 0, oldHits: 0, newHits: 0, oldHitRate: null, newHitRate: null, oldLossRate: null, newLossRate: null, lossRateDiff: null, both: 0, b: 0, c: 0, neither: 0, discordant: 0, diff: null, se: null, z: PAIREDCI_Z_ONE_SIDED_95, lowerBound: null, mcnemarPValue: null, method: PAIREDCI_METHOD, mcnemarMethod: 'mcnemar-exact-binomial-two-sided' };
  const oldHits = both + b, newHits = both + c;
  const d = c - b;
  const diff = d / n;
  const varNum = (b + c) - (d * d) / n;
  const se = varNum > 0 ? Math.sqrt(varNum) / n : 0;
  const lowerBound = diff - PAIREDCI_Z_ONE_SIDED_95 * se;
  const m = mcnemarExact(arr.map((p) => ({ old: (p.oldHit ?? p.old) === true, new: (p.newHit ?? p.new) === true })));
  return {
    n, oldHits, newHits,
    oldHitRate: oldHits / n, newHitRate: newHits / n,
    oldLossRate: (n - oldHits) / n, newLossRate: (n - newHits) / n,
    lossRateDiff: (b - c) / n, // 正 = 新侧丢失率更高（新变差）
    both, b, c, neither, discordant: b + c,
    diff, // = newHitRate − oldHitRate = −lossRateDiff
    se, z: PAIREDCI_Z_ONE_SIDED_95, lowerBound,
    mcnemarPValue: m?.pValue ?? null, mcnemarMethod: m?.method ?? null,
    method: PAIREDCI_METHOD,
  };
}

/**
 * 连续性配对结果（migrationgate.continuity 可消费）：输出 {pairedDiffs:[{category, lowerBound, ...}], unavailable, ...}。
 * 无任何可配对题 → pairedDiffs []、unavailable true（fail-closed，不造假）。永不抛、不改入参。
 */
export function pairedContinuity(input = {}) {
  try {
    const ph = pairHits(input);
    const skippedByReason = {};
    for (const s of ph.skipped) { const k = isStr(s?.why) && s.why !== '' ? s.why : 'unknown'; skippedByReason[k] = (skippedByReason[k] ?? 0) + 1; }
    const pairs = ph.pairs;
    if (pairs.length === 0) {
      return { pairedDiffs: [], unavailable: true, reason: ph.ok === false && ph.why ? ph.why : 'no-paired-results', n: 0, skippedCount: ph.skipped.length, skippedByReason, method: PAIREDCI_METHOD };
    }
    const groups = [['all', pairs]];
    const seen = new Set(['all']);
    for (const p of pairs) { if (seen.has(p.category)) continue; seen.add(p.category); groups.push([p.category, pairs.filter((x) => x.category === p.category)]); }
    const pairedDiffs = groups.map(([category, list]) => ({ category, ...pairedStats(list) }));
    return { pairedDiffs, unavailable: false, n: pairs.length, skippedCount: ph.skipped.length, skippedByReason, method: PAIREDCI_METHOD };
  } catch {
    return { pairedDiffs: [], unavailable: true, reason: 'pairedci-error', n: 0, skippedCount: 0, skippedByReason: {}, method: PAIREDCI_METHOD };
  }
}
