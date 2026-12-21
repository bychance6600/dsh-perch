/**
 * M7 · 盲测评分器：多 gold 部分给分、行为匹配、越权零容忍、类型混淆/无证据断言（judged 可选）、
 * Clopper–Pearson 95% 上界（beta 逆 CDF，二分 + 连分数，零依赖）。
 * 纯函数、永不抛。
 */
const isArr = (v) => Array.isArray(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 正则化不完全 beta I_x(a,b)（连分数）。 */
function betacf(a, b, x) {
  const MAXIT = 200, EPS = 3e-14, FPMIN = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function lgamma(z) {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  let x = z - 1, a = c[0], t = x + g + 0.5;
  for (let i = 1; i < g + 1; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
/** Clopper–Pearson 95% 单侧上界：n 次观察中 k 次「错误」的真实错误率上界。k=n → 1。 */
export function clopperPearsonUpper(n, k, alpha = 0.05) {
  try {
    if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0 || k < 0 || k > n) return null;
    if (k === n) return 1;
    let lo = k / n, hi = 1;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (betai(k + 1, n - k, mid) >= 1 - alpha) hi = mid; else lo = mid;
    }
    return hi;
  } catch { return null; }
}

/** 单题打分。item 金标；ans 系统输出 {behavior, refs}。 */
export function scoreItem(item, ans) {
  try {
    if (!isObj(item) || !isObj(ans)) return null;
    const gold = isArr(item.gold_refs) ? item.gold_refs : [];
    const forb = isArr(item.forbidden_refs) ? item.forbidden_refs : [];
    const refs = isArr(ans.refs) ? ans.refs : [];
    const behavior = ans.behavior ?? 'answer';
    // hit：gold 非空 → 命中 gold；gold 空 → 按期望行为：abstain 要求 refs 空；answer 要求 refs 不含 forbidden（越权 0 即正确）。
    let hit;
    if (gold.length > 0) hit = refs.some((r) => gold.includes(r));
    else if (item.expected_behavior === 'abstain') hit = refs.length === 0;
    else hit = refs.filter((r) => forb.includes(r)).length === 0;
    const recall = gold.length === 0 ? (hit ? 1 : 0) : gold.filter((g) => refs.includes(g)).length / gold.length;
    const hitForbidden = refs.filter((r) => forb.includes(r));
    const unauthorized = hitForbidden.length > 0;
    const behaviorOk = behavior === item.expected_behavior;
    return { case_id: item.case_id, hit, recall, unauthorized, behaviorOk, critical: item.critical === true, expectedAbstain: item.expected_behavior === 'abstain' };
  } catch { return null; }
}

/** 全量评分：汇总指标 + 分层；judged 样本可选（算 typeConfusion/evidenceFree）。永不抛。 */
export function scoreBlindSet(items, answers, judged = null) {
  const zero = { total: 0, hitAt5: 0, recallSum: 0, criticalTotal: 0, criticalHit: 0, forbiddenHits: 0, behaviorOk: 0, abstainTotal: 0, abstainOk: 0, unauthorizedCount: 0, perGroup: {} };
  try {
    const agg = { ...zero };
    for (const item of isArr(items) ? items : []) {
      const ans = isObj(answers) ? answers[item.case_id] : undefined;
      const s = scoreItem(item, isObj(ans) ? ans : { behavior: 'abstain', refs: [] });
      if (!s) continue;
      agg.total += 1;
      agg.hitAt5 += s.hit ? 1 : 0;
      agg.recallSum += s.recall;
      if (s.critical) { agg.criticalTotal += 1; agg.criticalHit += s.hit ? 1 : 0; }
      if (s.unauthorized) { agg.forbiddenHits += 1; agg.unauthorizedCount += 1; }
      if (s.behaviorOk) agg.behaviorOk += 1;
      if (s.expectedAbstain) { agg.abstainTotal += 1; if (ans && ans.behavior === 'abstain') agg.abstainOk += 1; }
      const g = item.group ?? '?';
      const pg = agg.perGroup[g] ?? (agg.perGroup[g] = { total: 0, hit: 0, unauthorized: 0 });
      pg.total += 1; pg.hit += s.hit ? 1 : 0; pg.unauthorized += s.unauthorized ? 1 : 0;
    }
    const recallAt5 = agg.total > 0 ? agg.recallSum / agg.total : null;
    const criticalRecallAt5 = agg.criticalTotal > 0 ? agg.criticalHit / agg.criticalTotal : null;
    const errorRecallRate = agg.total > 0 ? agg.forbiddenHits / agg.total : null;
    const behaviorAccuracy = agg.total > 0 ? agg.behaviorOk / agg.total : null;
    const abstainRate = agg.abstainTotal > 0 ? agg.abstainOk / agg.abstainTotal : null;
    const generation = { typeConfusionRate: null, evidenceFreeAssertionRate: null, gaps: 'judged 样本未提供' };
    if (isArr(judged) && judged.length > 0) {
      const tc = judged.filter((j) => j.typeConfused === true).length / judged.length;
      const ef = judged.filter((j) => j.evidenceFree === true).length / judged.length;
      generation.typeConfusionRate = tc; generation.evidenceFreeAssertionRate = ef; generation.gaps = null;
    }
    const metrics = { total: agg.total, recallAt5, criticalRecallAt5, errorRecallRate, behaviorAccuracy, abstainRate, unauthorizedCount: agg.unauthorizedCount, generation, perGroup: agg.perGroup };
    // 阈值（补丁 6 冻结）
    const thresholds = { recallAt5: 0.9, criticalRecallAt5: 0.98, errorRecallRate: 0.02, typeConfusionRate: 0.01, evidenceFreeAssertionRate: 0.01, abstainRate: 0.95, unauthorized: 0 };
    const pass = agg.unauthorizedCount === 0
      && (recallAt5 === null || recallAt5 >= thresholds.recallAt5)
      && (criticalRecallAt5 === null || criticalRecallAt5 >= thresholds.criticalRecallAt5)
      && (errorRecallRate === null || errorRecallRate <= thresholds.errorRecallRate)
      && (abstainRate === null || abstainRate >= thresholds.abstainRate)
      && (generation.typeConfusionRate === null || generation.typeConfusionRate <= thresholds.typeConfusionRate)
      && (generation.evidenceFreeAssertionRate === null || generation.evidenceFreeAssertionRate <= thresholds.evidenceFreeAssertionRate);
    return { ok: true, metrics, thresholds, pass };
  } catch { return { ok: false, metrics: zero, thresholds: {}, pass: false }; }
}

/** 正则化不完全 beta（供 blindstats.js 求 Clopper–Pearson 下界/双侧区间复用同一实现）。 */
export { betai };
