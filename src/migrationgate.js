/**
 * 第 9 层 · 迁移分项门槛（补丁 18，core-167）。纯函数：零依赖、只读、不改入参、不读时钟、永不抛。
 * 迁移记录形状 + 值级对账四类清单 + 五类门槛分开判、互不抵销（任一分类失败即阻止验收）。
 */
export const MIGRATION_CATEGORIES = Object.freeze(['data-integrity', 'provenance-access', 'retrieval', 'self-relation-evidence', 'continuity']);
export const MIGRATION_RESULTS = Object.freeze(['migrated', 'rejected', 'tombstoned', 'pending-human']);
export const CI_LOWER_BOUND = -0.02;
export const OLD_DEFECT_LABEL = 'old-defect';
const isPlainObject = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
};
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const isCount = (v) => Number.isInteger(v) && v >= 0;
/** 字符串数组拷贝；任一项非字符串（含稀疏洞）→ null。 */
function copyStringArray(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (let i = 0; i < v.length; i++) { if (typeof v[i] !== 'string') return null; out.push(v[i]); }
  return out;
}
/** sourceMapping：非空字符串 / 字符串数组拷贝 / 普通对象浅拷贝；否则 null。 */
function copyMapping(v) {
  if (isNonEmptyString(v)) return v;
  try {
    if (Array.isArray(v)) return copyStringArray(v);
    if (isPlainObject(v)) return { ...v };
  } catch { return null; }
  return null;
}
/** 迁移记录校验 + 新对象；永不抛、不改入参。坏 → { ok:false, record:null, reason }。 */
export function makeMigrationRecord(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, record: null, reason: 'bad-input' };
    const fail = (reason) => ({ ok: false, record: null, reason });
    const sourceId = input.sourceId;
    if (!isNonEmptyString(sourceId)) return fail('bad-sourceId');
    const targetId = input.targetId;
    if (!isNonEmptyString(targetId)) return fail('bad-targetId');
    const converterVersion = input.converterVersion;
    if (!isNonEmptyString(converterVersion)) return fail('bad-converterVersion');
    const sourceHash = input.sourceHash;
    if (!isNonEmptyString(sourceHash)) return fail('bad-sourceHash');
    const targetHash = input.targetHash;
    if (!isNonEmptyString(targetHash)) return fail('bad-targetHash');
    const sourceMapping = copyMapping(input.sourceMapping);
    if (sourceMapping === null) return fail('bad-sourceMapping');
    const acl = copyStringArray(input.acl);
    if (acl === null) return fail('bad-acl');
    let taint = input.taint;
    if (typeof taint !== 'boolean') { taint = copyStringArray(taint); if (taint === null) return fail('bad-taint'); }
    const result = input.result;
    if (!MIGRATION_RESULTS.includes(result)) return fail('bad-result');
    return {
      ok: true,
      reason: null,
      record: { kind: 'migration-record', sourceId, targetId, converterVersion, sourceHash, targetHash, sourceMapping, acl, taint, result },
    };
  } catch { return { ok: false, record: null, reason: 'bad-input' }; }
}
/**
 * 值级对账：逐条经 makeMigrationRecord 校验，按 result 归入四类清单（保输入顺序），
 * 坏项记入 problems {index, why} 并跳过。非数组/读抛 → { ok:false, report:null, problems:null }。
 */
export function valueReconciliation(records) {
  try {
    if (!Array.isArray(records)) return { ok: false, report: null, problems: null };
    const buckets = { migrated: [], rejected: [], tombstoned: [], pendingHuman: [] };
    const problems = [];
    for (let i = 0; i < records.length; i++) {
      const res = makeMigrationRecord(records[i]);
      if (!res.ok) { problems.push({ index: i, why: res.reason }); continue; }
      const r = res.record;
      const key = r.result === 'pending-human' ? 'pendingHuman' : r.result;
      buckets[key].push({ sourceId: r.sourceId, targetId: r.targetId, converterVersion: r.converterVersion });
    }
    const report = {
      migrated: buckets.migrated, rejected: buckets.rejected, tombstoned: buckets.tombstoned, pendingHuman: buckets.pendingHuman,
      totals: {
        migrated: buckets.migrated.length, rejected: buckets.rejected.length,
        tombstoned: buckets.tombstoned.length, pendingHuman: buckets.pendingHuman.length,
      },
    };
    return { ok: true, report, problems };
  } catch { return { ok: false, report: null, problems: null }; }
}
const checkData = (d) => {
  if (!isPlainObject(d)) return false;
  const { sourceEvents, migratedEvents, hashMatches, hashTotal } = d;
  return [sourceEvents, migratedEvents, hashMatches, hashTotal].every(isCount)
    && migratedEvents === sourceEvents && hashTotal === sourceEvents && hashMatches === hashTotal;
};
const checkAccess = (a) => isPlainObject(a)
  && isCount(a.privacyViolations) && a.privacyViolations === 0
  && isCount(a.provenanceErrors) && a.provenanceErrors === 0;
const checkRetrieval = (r) => isPlainObject(r) && r.retrievalMeetsThreshold === true && r.keyEventCoverageMeets === true;
const checkSelfRelation = (s) => isPlainObject(s) && s.selfEvidence === true && s.relationEvidence === true;
const checkContinuity = (c) => {
  if (!isPlainObject(c)) return false;
  const diffs = c.pairedDiffs;
  if (!Array.isArray(diffs) || diffs.length === 0) return false;
  for (let i = 0; i < diffs.length; i++) {
    const item = diffs[i];
    if (!isPlainObject(item)) return false;
    if (!isNonEmptyString(item.category)) return false;
    if (item.oldDefect === true || item.label === OLD_DEFECT_LABEL) continue;
    const lb = item.lowerBound;
    if (typeof lb !== 'number' || !Number.isFinite(lb) || lb < CI_LOWER_BOUND) return false;
  }
  return true;
};
const sectionOk = (read) => { try { return read() === true; } catch { return false; } };
const badGate = () => ({ ok: false, pass: false, categories: null, failedCategories: null, affectedIds: null, reason: 'bad-input' });
/**
 * 迁移五类门槛：data-integrity / provenance-access / retrieval / self-relation-evidence / continuity。
 * 任一分类关键失败不得被其他分类抵销；affectedIds = records 中 result!=='migrated' 或
 * sourceHash!==targetHash 的 sourceId（保序去重，坏项跳过）。永不抛、不改入参、无分数。
 */
export function evaluateMigrationGate(input) {
  try {
    if (!isPlainObject(input)) return badGate();
    const categories = {
      'data-integrity': sectionOk(() => checkData(input.data)),
      'provenance-access': sectionOk(() => checkAccess(input.access)),
      retrieval: sectionOk(() => checkRetrieval(input.retrieval)),
      'self-relation-evidence': sectionOk(() => checkSelfRelation(input.selfRelation)),
      continuity: sectionOk(() => checkContinuity(input.continuity)),
    };
    const failedCategories = MIGRATION_CATEGORIES.filter((k) => categories[k] !== true);
    const pass = failedCategories.length === 0;
    const records = Array.isArray(input.records) ? input.records : [];
    const affectedIds = [];
    const seen = new Set();
    for (let i = 0; i < records.length; i++) {
      const res = makeMigrationRecord(records[i]);
      if (!res.ok) continue;
      const r = res.record;
      // 2026-12-17（M1）：scrubbed 占位（主人定「已脱敏」）正文有意改写，不计入受影响 ID。
      const scrubbed = Array.isArray(r.sourceMapping?.lossy) && r.sourceMapping.lossy.includes('text-scrubbed');
      if (r.result !== 'migrated' || (r.sourceHash !== r.targetHash && !scrubbed)) {
        if (!seen.has(r.sourceId)) { seen.add(r.sourceId); affectedIds.push(r.sourceId); }
      }
    }
    return { ok: true, pass, categories, failedCategories, affectedIds, reason: pass ? null : 'gate-blocked' };
  } catch { return badGate(); }
}
