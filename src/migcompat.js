/**
 * M8 · 兼容矩阵 + 灰度熔断（方案 v4 §9）。
 * 纯函数、永不抛。保守缺省：未知 → 阻断（needs-review / open）。
 */

/** 旧账本版本变体（6.2 已知次版本）→ 迁移支持度。 */
export function legacyVariantSupport(legacyVersion) {
  try {
    if (typeof legacyVersion !== 'string' || legacyVersion.trim() === '') return { ok: false, why: 'unknown-version' };
    if (/^6\.2(\.\d+)?/.test(legacyVersion)) return { ok: true, support: 'supported' };
    if (/^6\.[01](\.|$)/.test(legacyVersion)) return { ok: false, why: 'too-old' };
    if (/^0\.[0-8]\./.test(legacyVersion)) return { ok: false, why: 'pre-6.2' };
    return { ok: false, why: 'unknown-version' };
  } catch { return { ok: false, why: 'unknown-version' }; }
}

/** 兼容判定：旧版本 × 新版本 × OS。返回 {ok, action}；action ∈ migrate|block|needs-review。 */
export function compatibilityCheck({ legacyVersion, newVersion, osFamily, osMajor } = {}) {
  try {
    const lv = legacyVariantSupport(legacyVersion);
    if (!lv.ok) return { ok: false, action: 'block', why: lv.why };
    if (typeof newVersion !== 'string' || newVersion.length === 0 || newVersion.length > 32) return { ok: false, action: 'block', why: 'bad-new-version' };
    const os = typeof osFamily === 'string' ? osFamily.toLowerCase() : '';
    if (!['win32', 'linux', 'darwin'].includes(os)) return { ok: false, action: 'needs-review', why: 'unknown-os' };
    if (!Number.isInteger(osMajor) || osMajor < 0 || osMajor >= 100) return { ok: false, action: 'needs-review', why: 'unknown-os-major' };
    return { ok: true, action: 'migrate', why: null, matrix: { legacyVersion, newVersion, osFamily: os, osMajor } };
  } catch { return { ok: false, action: 'block', why: 'check-failed' }; }
}

/** 灰度熔断：错误预算电路。 */
export function makeRollout(opts = {}) {
  const thresholds = Object.freeze({
    windowSize: Number.isInteger(opts.windowSize) && opts.windowSize > 0 ? opts.windowSize : 100,
    errorRate: typeof opts.errorRate === 'number' && opts.errorRate >= 0 && opts.errorRate <= 1 ? opts.errorRate : 0.05,
    consecutiveFails: Number.isInteger(opts.consecutiveFails) && opts.consecutiveFails > 0 ? opts.consecutiveFails : 5,
  });
  let outcomes = []; let consecutive = 0; let openedAt = null;
  const clock = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const nowMs = () => { try { const t = Number(clock()); return Number.isFinite(t) ? t : Date.now(); } catch { return Date.now(); } };
  const state = () => {
    const total = outcomes.length;
    const failures = outcomes.filter((o) => o === 'fail').length;
    const rate = total > 0 ? failures / total : 0;
    const open = openedAt !== null;
    return { open, total, failures, errorRate: rate, consecutive, thresholds };
  };
  const record = (outcome) => {
    if (openedAt !== null) return state();
    if (outcome === 'fail') { consecutive += 1; if (consecutive >= thresholds.consecutiveFails) openedAt = nowMs(); }
    else consecutive = 0;
    outcomes.push(outcome === 'fail' ? 'fail' : 'ok');
    if (outcomes.length > thresholds.windowSize) outcomes.shift();
    if (openedAt === null && outcomes.length >= thresholds.windowSize) {
      const s = state();
      if (s.errorRate > thresholds.errorRate) openedAt = nowMs();
    }
    return state();
  };
  const tryClose = (now = nowMs(), cooldownMs = 3600000) => {
    if (openedAt === null) return state();
    if (now - openedAt >= cooldownMs) { openedAt = null; outcomes = []; consecutive = 0; }
    return state();
  };
  return { record, state, tryClose, thresholds };
}
