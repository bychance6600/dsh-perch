/**
 * M7 · 统计口径实现（零依赖、纯函数、永不抛）：Clopper–Pearson 下界/双侧区间、配对 McNemar 精确检验、配对非劣效 Wald 单侧下界。
 * 口径见 docs/迁移基准统计口径-预注册-2026-12-20.md（草案；非劣效边际等数值须主人/lead 签字后绑定版本才生效）。
 */
import { betai, clopperPearsonUpper } from './blindscore.js';

/** Clopper–Pearson 单侧 95% 下界：n 次观察 k 次「命中」的真实命中率下界。k=0 → 0。 */
export function clopperPearsonLower(n, k, alpha = 0.05) {
  try {
    if (!Number.isInteger(n) || !Number.isInteger(k) || n <= 0 || k < 0 || k > n) return null;
    if (k === 0) return 0;
    // 求 L 使 I_L(k, n-k+1) = alpha；I_L 在 L 上单调增。
    let lo = 0, hi = k / n;
    for (let i = 0; i < 80; i += 1) {
      const mid = (lo + hi) / 2;
      if (betai(k, n - k + 1, mid) < alpha) lo = mid; else hi = mid;
    }
    return hi;
  } catch { return null; }
}

/** 双侧 95% Clopper–Pearson 区间：两端各用 alpha/2。返回 {lower, upper, alpha, method}。 */
export function clopperPearsonInterval(n, k, alpha = 0.05) {
  try {
    if (!Number.isInteger(n) || !Number.isInteger(k) || n <= 0 || k < 0 || k > n) return null;
    const half = alpha / 2;
    const lower = clopperPearsonLower(n, k, half);
    // 上界：P(X ≤ k | U) = alpha/2 ⇔ I_U(k+1, n-k) = 1 − alpha/2（即单侧上界取 level alpha/2）。
    const upper = clopperPearsonUpper(n, k, half);
    if (lower === null || upper === null || !Number.isFinite(upper)) return null;
    return { lower, upper, alpha, method: 'clopper-pearson-two-sided' };
  } catch { return null; }
}

/**
 * 配对 McNemar 精确检验（双侧，二项式版）：pairs 为 [{old, new}] 布尔「命中」。
 * b = 旧命中新未命中（新更差），c = 旧未命中新命中（新更好）；零假设下 b ~ Bin(b+c, 0.5)。
 * p = min(1, 2 * Σ_{i=0}^{min(b,c)} C(b+c,i) (1/2)^(b+c))；无不一致对 → p=1。永不抛。
 */
export function mcnemarExact(pairs) {
  try {
    const list = Array.isArray(pairs) ? pairs : [];
    let both = 0, b = 0, c = 0, neither = 0;
    for (const p of list) {
      const o = p && p.old === true, n = p && p.new === true;
      if (o && n) both += 1; else if (o && !n) b += 1; else if (!o && n) c += 1; else neither += 1;
    }
    const m = b + c;
    if (m === 0) return { ok: true, n: list.length, both, b, c, neither, discordant: 0, pValue: 1, method: 'mcnemar-exact-binomial-two-sided' };
    const k = Math.min(b, c);
    // 直接累加组合数（m ≤ 几千内 double 组合数仍有限；超出则用对数避免溢出）
    let tail;
    if (m <= 1000) {
      const twoPow = 2 ** m;
      let comb = 1, sum = 0;
      for (let i = 0; i <= k; i += 1) { if (i > 0) comb = (comb * (m - i + 1)) / i; sum += comb; }
      tail = sum / twoPow;
    } else {
      let logFact = 0; for (let i = 2; i <= m; i += 1) logFact += Math.log(i);
      let logFactK = 0; for (let i = 2; i <= k; i += 1) logFactK += Math.log(i);
      let logFactMK = 0; for (let i = 2; i <= m - k; i += 1) logFactMK += Math.log(i);
      tail = Math.exp(logFact - logFactK - logFactMK + k * Math.log(0.5) + (m - k) * Math.log(0.5));
    }
    const pValue = Math.min(1, 2 * tail);
    return { ok: true, n: list.length, both, b, c, neither, discordant: m, pValue, method: 'mcnemar-exact-binomial-two-sided' };
  } catch { return { ok: false, pValue: null }; }
}

/**
 * 配对非劣效：pairs [{old, new}] 命中布尔；diff = mean(new − old) = (c − b)/n；配对差 Wald 单侧 95% 下界 = diff − z * se（z = 1.6448536269514722，标准正态 95% 分位）。
 * ok = lowerBound ≥ −margin。margin 必须显式给出（不内置默认；预注册数值见口径文档，未签字不生效）。永不抛。
 */
export function pairedNonInferiority(pairs, margin) {
  try {
    if (!Array.isArray(pairs) || pairs.length === 0) return { ok: false, why: 'empty' };
    if (typeof margin !== 'number' || !Number.isFinite(margin) || margin < 0 || margin > 1) return { ok: false, why: 'bad-margin' };
    const n = pairs.length;
    let b = 0, c = 0;
    for (const p of pairs) { const o = p && p.old === true, nn = p && p.new === true; if (o && !nn) b += 1; else if (!o && nn) c += 1; }
    const d = c - b;
    const diff = d / n;
    // 配对比例差的方差（Wald）：[(c − b) − (c − b)^2/n] / n^2 的平方根
    const varNum = (b + c) - (d * d) / n;
    const se = varNum > 0 ? Math.sqrt(varNum) / n : 0;
    const z = 1.6448536269514722;
    const lowerBound = diff - z * se;
    return { ok: lowerBound >= -margin, n, b, c, diff, se, lowerBound, margin, z, method: 'paired-wald-one-sided-95' };
  } catch { return { ok: false, why: 'error' }; }
}
