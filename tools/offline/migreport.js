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

/** 值级白名单：错误码只允许短标识符（不含路径分隔符/空格/冒号之外的自由文本）；不合规 → null（丢弃，不回显原文）。 */
const CODE_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;
const PHASES = Object.freeze(['idle', 'preparing', 'committing', 'committed', 'verified', 'failed', 'rollback-done', 'rollback', 'calibrating']);
const FORBIDDEN_KEYS = Object.freeze(['body', 'text', 'query', 'ids', 'eventId', 'hash', 'path', 'stack', 'acl', 'name', 'timeline', 'summary', 'refs', 'source', 'events', 'records']);

/**
 * 脱敏上报：input 任意 → 白名单视图。违规输入（正文/路径/哈希）直接丢弃，不报错也不外泄。
 * opts: {minBucket: k-匿名最小桶（声明值）, minCodeCount: 稀有错误码阈值}
 */
export function sanitizeMigrationReport(input, opts = {}) {
  const empty = { ok: false, report: null, why: 'bad-input' };
  try {
    if (!isObj(input)) return empty;
    const minBucket = Number.isInteger(opts.minBucket) && opts.minBucket >= 2 ? opts.minBucket : 10;
    const str = (v, max = 64) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
    const code = (v) => (typeof v === 'string' && CODE_RE.test(v) ? v : null);
    const phase = typeof input.phase === 'string' && PHASES.includes(input.phase) ? input.phase : null;
    const report = {
      pluginVersion: str(input.pluginVersion, 32),
      ledgerFormatVersion: str(input.ledgerFormatVersion, 32),
      converterVersion: str(input.converterVersion, 64),
      osFamily: str(input.osFamily, 16),
      osMajor: Number.isInteger(input.osMajor) && input.osMajor >= 0 && input.osMajor < 100 ? input.osMajor : null,
      phase,
      errorCode: code(input.errorCode),
      eventCountBucket: bucketCount(input.eventCount),
      durationBucket: bucketDuration(input.durationMs),
      checks: isObj(input.checks) ? Object.fromEntries(Object.entries(input.checks).slice(0, 16).map(([k, v]) => [code(k), v === true || v === false ? v : null]).filter(([k, v]) => k !== null && v !== null)) : {},
      rollbackOk: input.rollbackOk === true || input.rollbackOk === false ? input.rollbackOk : null,
    };
    for (const [k, v] of Object.entries(report)) if (v === null || (isObj(v) && Object.keys(v).length === 0)) delete report[k];
    report.kMin = minBucket;
    // 禁止字段检查：原文类字段绝不允许进入
    for (const k of Object.keys(input)) if (FORBIDDEN_KEYS.includes(k)) return { ok: false, report: null, why: 'forbidden-field' };
    return { ok: true, report, why: null };
  } catch { return empty; }
}

/**
 * 聚合上报（真正的 k-匿名层）：把一批脱敏后的报告按字段值计数；任何分组计数 < minBucket 的并入 'other'，
 * 若 'other' 自身仍 < minBucket 则整组抑制（不进上报，计入 suppressed）。稀有错误码先经 aggregateRare 聚合。
 * inputs：sanitize 之前的本地上报对象数组（每个逐条过 sanitizeMigrationReport；含禁字段者整条跳过并计 skipped）。
 * opts: {minBucket=10, minCodeCount=5}。返回 {ok,total,reported,skipped,minBucket,fields,errorCodes,checks,suppressed}。永不抛。
 */
export function aggregateMigrationReports(inputs, opts = {}) {
  try {
    const list = Array.isArray(inputs) ? inputs : [];
    const minBucket = Number.isInteger(opts.minBucket) && opts.minBucket >= 2 ? opts.minBucket : 10;
    const minCodeCount = Number.isInteger(opts.minCodeCount) && opts.minCodeCount >= 2 ? opts.minCodeCount : 5;
    const effCodeMin = Math.max(minCodeCount, minBucket);
    const fields = {};
    const FIELD_KEYS = ['pluginVersion', 'ledgerFormatVersion', 'converterVersion', 'osFamily', 'osMajor', 'phase', 'eventCountBucket', 'durationBucket', 'rollbackOk'];
    for (const k of FIELD_KEYS) fields[k] = new Map();
    const errorCodes = [];
    const checkCounts = new Map();
    let total = 0, reported = 0, skipped = 0;
    for (const raw of list) {
      total += 1;
      const s = sanitizeMigrationReport(raw, { minBucket, minCodeCount });
      if (!s.ok || !s.report) { skipped += 1; continue; }
      reported += 1;
      const r = s.report;
      for (const k of FIELD_KEYS) { if (r[k] === undefined) continue; const key = `${typeof r[k]}:${String(r[k])}`; const slot = fields[k]; const cur = slot.get(key) ?? { value: r[k], count: 0 }; cur.count += 1; slot.set(key, cur); }
      errorCodes.push(typeof r.errorCode === 'string' ? r.errorCode : 'none');
      if (isObj(r.checks)) for (const [k, v] of Object.entries(r.checks)) { const key = `${k}:${v}`; checkCounts.set(key, (checkCounts.get(key) ?? 0) + 1); }
    }
    let suppressed = 0;
    const finish = (slot) => {
      const kept = [], other = [];
      for (const { value, count } of slot.values()) { if (count >= minBucket) kept.push({ value, count }); else other.push({ value, count }); }
      let otherCount = 0; for (const o of other) otherCount += o.count;
      if (otherCount >= minBucket) kept.push({ value: 'other', count: otherCount }); else suppressed += otherCount;
      kept.sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
      return kept;
    };
    const outFields = {};
    for (const k of FIELD_KEYS) outFields[k] = finish(fields[k]);
    // 错误码：逐条计数；稀有码（计数 < max(minCodeCount, minBucket)）的**条数**并入 other，再按 k-匿名分组
    const rawCodes = new Map();
    for (const c of errorCodes) rawCodes.set(c, (rawCodes.get(c) ?? 0) + 1);
    const codeSlot = new Map();
    for (const [c, n] of rawCodes) {
      const target = n < effCodeMin ? 'other' : c;
      const cur = codeSlot.get(target) ?? { value: target, count: 0 };
      cur.count += n; codeSlot.set(target, cur);
    }
    const outCodes = finish(codeSlot);
    // checks：每个 (key:bool) 频次 < minBucket 的整项抑制（键名和值都不上报）
    const outChecks = {};
    for (const [key, count] of checkCounts) {
      if (count < minBucket) { suppressed += count; continue; }
      const i = key.lastIndexOf(':'); const k = key.slice(0, i), v = key.slice(i + 1);
      (outChecks[k] ?? (outChecks[k] = { true: 0, false: 0 }))[v] += count;
    }
    return { ok: true, total, reported, skipped, minBucket, fields: outFields, errorCodes: outCodes, checks: outChecks, suppressed };
  } catch { return { ok: false, total: 0, reported: 0, skipped: 0, minBucket: 10, fields: {}, errorCodes: [], checks: {}, suppressed: 0 }; }
}
export { bucketCount, bucketDuration, aggregateRare };
