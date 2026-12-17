/**
 * M6 · 预注册校准链（方案 v4 §7）：云雀→云湄→鱼欣、共同前缀规范化对照、消融。
 * 纯函数：计划注册（版本哈希绑定）、共同事件发现（源 ID+正文哈希）、同键事件迁移输出对照（忽略迁移元数据的语义投影比较）。
 * 永不抛。
 */
import { createHash } from 'node:crypto';
import { semanticProjection } from './normative.js';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

export const CALIBRATION_ROLES = Object.freeze(['calibrate', 'validate']);
export const DEFAULT_CRITERIA = Object.freeze({ gatePass: true, prefixMatch: true, hashMatchRate: 1, allowedIterations: 3, maxPrefixMismatch: 0 });

/** 匹配键 = 源事件 ID + 正文字节哈希（不依赖迁移生成的任何元数据）。 */
export function bodyKeyOf(e) {
  try {
    const text = isStr(e.text) ? e.text : isStr(e.body) ? e.body : '';
    const h = createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
    return `${isStr(e.id) ? e.id : ''}:${h}`;
  } catch { return null; }
}

/** 预注册校准计划：绑转换器版本 + 账本角色 + 判据 + 迭代上限；返回含计划哈希。永不抛。 */
export function makeCalibrationPlan(input) {
  try {
    if (!isObj(input) || !isNonEmpty(input.id) || !isNonEmpty(input.converterVersion)) return { ok: false, why: 'bad-args', plan: null };
    const ledgers = [];
    for (const l of Array.isArray(input.ledgers) ? input.ledgers : []) {
      if (!isObj(l) || !isNonEmpty(l.name) || !CALIBRATION_ROLES.includes(l.role)) return { ok: false, why: 'bad-ledger', plan: null };
      ledgers.push({ name: l.name, role: l.role, eventsFile: isStr(l.eventsFile) ? l.eventsFile : null });
    }
    const criteria = Object.freeze({ ...DEFAULT_CRITERIA, ...(isObj(input.criteria) ? input.criteria : {}) });
    const plan = { kind: 'calibration-plan', id: input.id, converterVersion: input.converterVersion, ledgers, criteria,
      iterationsUsed: Number.isInteger(input.iterationsUsed) ? input.iterationsUsed : 0, createdAt: isStr(input.now) ? input.now : new Date().toISOString() };
    plan.planHash = `sha256:${createHash('sha256').update(JSON.stringify({ ...plan, planHash: undefined }), 'utf8').digest('hex')}`;
    return { ok: true, why: null, plan };
  } catch { return { ok: false, why: 'bad-args', plan: null }; }
}

/** 共同事件：按匹配键取交集。返回 {common:[{key,a,b}], aOnly:[key], bOnly:[key]}。 */
export function commonEvents(aEvents, bEvents) {
  try {
    const a = Array.isArray(aEvents) ? aEvents : [], b = Array.isArray(bEvents) ? bEvents : [];
    const byKey = new Map();
    for (const e of a) { const k = bodyKeyOf(e); if (k !== null && !byKey.has(k)) byKey.set(k, e); }
    const common = [], bOnly = [];
    for (const e of b) {
      const k = bodyKeyOf(e);
      if (k === null) continue;
      if (byKey.has(k)) common.push({ key: k, a: byKey.get(k), b: e });
      else bOnly.push(k);
    }
    const seen = new Set(common.map((c) => c.key));
    const aOnly = a.filter((e) => !seen.has(bodyKeyOf(e))).map((e) => bodyKeyOf(e));
    return { common, aOnly, bOnly };
  } catch { return { common: [], aOnly: [], bOnly: [] }; }
}

function diffFields(a, b) {
  try {
    const ks = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
    return [...ks].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  } catch { return ['?']; }
}
/** 同键事件的两份迁移输出对照：比较语义投影（忽略 seq/内务哈希等迁移元数据）。 */
export function comparePrefixOutputs(aMigrated, bMigrated) {
  try {
    const byKey = new Map();
    for (const e of Array.isArray(aMigrated) ? aMigrated : []) { const k = bodyKeyOf(e); if (k !== null) byKey.set(k, e); }
    const mismatches = [];
    for (const e of Array.isArray(bMigrated) ? bMigrated : []) {
      const k = bodyKeyOf(e);
      if (k === null) continue;
      const x = byKey.get(k);
      if (!x) continue;
      const pa = semanticProjection(x), pb = semanticProjection(e);
      if (pa === null || pb === null || JSON.stringify(pa) !== JSON.stringify(pb)) mismatches.push({ key: k, fields: diffFields(pa, pb) });
    }
    return mismatches;
  } catch { return []; }
}

/** 消融：报告两本账本对结果集的差异面（aOnly/bOnly/共同 mismatches），供「删一本重跑」判断规则是否依赖特定账本。 */
export function ablationReport(aMigrated, bMigrated) {
  try {
    const c = commonEvents(aMigrated, bMigrated);
    return { commonCount: c.common.length, aOnlyCount: c.aOnly.length, bOnlyCount: c.bOnly.length, prefixMismatches: comparePrefixOutputs(aMigrated, bMigrated) };
  } catch { return { commonCount: 0, aOnlyCount: 0, bOnlyCount: 0, prefixMismatches: [] }; }
}
