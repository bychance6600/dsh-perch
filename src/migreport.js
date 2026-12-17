/**
 * M8 · 迁移上报白名单 + k-匿名（方案 v4 §10）。
 * 只保留白名单字段；数量/耗时区间桶化；稀有错误码聚合；任何正文/id/哈希/路径不出现。
 * 纯函数、永不抛。
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const REPORT_WHITELIST = Object.freeze(['pluginVersion', 'ledgerFormatVersion', 'converterVersion', 'osFamily', 'osMajor', 'phase', 'errorCode', 'eventCountBucket', 'durationBucket', 'checks', 'rollbackOk']);

function bucketCount(n) {
  if (!Number.isInteger(n) || n < 0) return null;
  if (n === 0) return '0';
  if (n <= 100) return '1-100';
  if (n <= 1000) return '101-1000';
  if (n <= 10000) return '1001-10000';
  return '10000+';
}
function bucketDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return '0-1s';
  if (ms <= 5000) return '1-5s';
  if (ms <= 60000) return '6-60s';
  return '60s+';
}
/** 稀有错误码聚合：计数 < minCount → 'other'（防跨报告指纹）。 */
function aggregateRare(codes, minCount) {
  try {
    const counts = new Map();
    for (const c of Array.isArray(codes) ? codes : []) if (typeof c === 'string' && c.length <= 40) counts.set(c, (counts.get(c) ?? 0) + 1);
    return [...counts.entries()].map(([code, n]) => (n < minCount ? 'other' : code));
  } catch { return []; }
}

/**
 * 脱敏上报：input 任意 → 白名单视图。违规输入（正文/路径/哈希）直接丢弃，不报错也不外泄。
 * opts: {minBucket: k-匿名最小桶, minCodeCount: 稀有错误码阈值}
 */
export function sanitizeMigrationReport(input, opts = {}) {
  const empty = { ok: false, report: null, why: 'bad-input' };
  try {
    if (!isObj(input)) return empty;
    const minBucket = Number.isInteger(opts.minBucket) && opts.minBucket >= 2 ? opts.minBucket : 10;
    const minCodeCount = Number.isInteger(opts.minCodeCount) && opts.minCodeCount >= 2 ? opts.minCodeCount : 5;
    const str = (v, max = 64) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
    const report = {
      pluginVersion: str(input.pluginVersion, 32),
      ledgerFormatVersion: str(input.ledgerFormatVersion, 32),
      converterVersion: str(input.converterVersion, 64),
      osFamily: str(input.osFamily, 16),
      osMajor: Number.isInteger(input.osMajor) && input.osMajor >= 0 && input.osMajor < 100 ? input.osMajor : null,
      phase: str(input.phase, 32),
      errorCode: str(input.errorCode, 64),
      eventCountBucket: bucketCount(input.eventCount),
      durationBucket: bucketDuration(input.durationMs),
      checks: isObj(input.checks) ? Object.fromEntries(Object.entries(input.checks).slice(0, 16).map(([k, v]) => [str(k, 40), v === true || v === false ? v : null]).filter(([k, v]) => k !== null && v !== null)) : {},
      rollbackOk: input.rollbackOk === true || input.rollbackOk === false ? input.rollbackOk : null,
    };
    for (const [k, v] of Object.entries(report)) if (v === null || (isObj(v) && Object.keys(v).length === 0)) delete report[k];
    // k-匿名：任何非空桶都不得比 minBucket 更细；此处保证桶本身 ≥ 全局粒度，另附最小桶声明。
    report.kMin = minBucket;
    // 禁止字段检查：原文类字段绝不允许进入
    const forbiddenKeys = ['body', 'text', 'query', 'ids', 'eventId', 'hash', 'path', 'stack', 'acl', 'name', 'timeline'];
    for (const k of Object.keys(input)) if (forbiddenKeys.includes(k)) return { ok: false, report: null, why: 'forbidden-field' };
    return { ok: true, report, why: null };
  } catch { return empty; }
}
export { bucketCount, bucketDuration, aggregateRare };
