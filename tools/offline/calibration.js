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

const CAL_PLAN_RESERVED = Object.freeze(['kind', 'id', 'converterVersion', 'ledgers', 'criteria', 'iterationsUsed', 'createdAt', 'planHash', 'now']);
const LEDGER_RESERVED = Object.freeze(['name', 'role', 'eventsFile']);
const UNSAFE_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);
function cloneJson(v) {
  try { const s = JSON.stringify(v); return s === undefined ? undefined : JSON.parse(s); } catch { return undefined; }
}
function validCriteriaShape(c) {
  if (!isObj(c)) return null;
  if (typeof c.gatePass !== 'boolean' || typeof c.prefixMatch !== 'boolean') return null;
  if (typeof c.hashMatchRate !== 'number' || !Number.isFinite(c.hashMatchRate) || c.hashMatchRate < 0 || c.hashMatchRate > 1) return null;
  if (!Number.isInteger(c.allowedIterations) || c.allowedIterations < 0) return null;
  if (!Number.isInteger(c.maxPrefixMismatch) || c.maxPrefixMismatch < 0) return null;
  return c;
}
/**
 * 预注册校准计划：绑转换器版本 + 账本角色 + 判据 + 迭代上限；返回含计划哈希。永不抛。
 * 顶层未知字段按输入顺序保留（重放不改哈希）；`now` 只作 createdAt 的重放输入、保留在顶层但不参与哈希
 * （已落盘的 f465… 预注册 plan 按旧口径算出，不含 now 的哈希；排除 now 才能原样重放）。
 * ledger 可选 `waiveLines`（正整数行号数组）与 `evaluations`（retrieval/selfRelation/continuity，内联随 planHash 冻结）。
 */
export function makeCalibrationPlan(input) {
  try {
    if (!isObj(input) || !isNonEmpty(input.id) || !isNonEmpty(input.converterVersion)) return { ok: false, why: 'bad-args', plan: null };
    if (input.kind !== undefined && input.kind !== 'calibration-plan') return { ok: false, why: 'bad-args', plan: null };
    if (input.iterationsUsed !== undefined && (!Number.isInteger(input.iterationsUsed) || input.iterationsUsed < 0)) return { ok: false, why: 'bad-args', plan: null };
    const ledgers = [];
    for (const l of Array.isArray(input.ledgers) ? input.ledgers : []) {
      if (!isObj(l) || !isNonEmpty(l.name) || !CALIBRATION_ROLES.includes(l.role)) return { ok: false, why: 'bad-ledger', plan: null };
      const out = { name: l.name, role: l.role, eventsFile: isStr(l.eventsFile) ? l.eventsFile : null };
      if (Object.hasOwn(l, 'waiveLines')) {
        const w = l.waiveLines;
        if (!Array.isArray(w) || !w.every((n) => Number.isInteger(n) && n >= 1)) return { ok: false, why: 'bad-ledger', plan: null };
        out.waiveLines = [...w];
      }
      if (Object.hasOwn(l, 'evaluations')) {
        if (!isObj(l.evaluations)) return { ok: false, why: 'bad-ledger', plan: null };
        const ev = cloneJson(l.evaluations);
        if (!isObj(ev)) return { ok: false, why: 'bad-ledger', plan: null };
        out.evaluations = ev;
      }
      for (const k of Object.keys(l)) {
        if (LEDGER_RESERVED.includes(k) || UNSAFE_KEYS.includes(k)) continue;
        const v = cloneJson(l[k]);
        if (v !== undefined) out[k] = v;
      }
      ledgers.push(out);
    }
    const criteria = Object.freeze({ ...DEFAULT_CRITERIA, ...(isObj(input.criteria) ? input.criteria : {}) });
    if (validCriteriaShape(criteria) === null) return { ok: false, why: 'bad-criteria', plan: null };
    const plan = { kind: 'calibration-plan', id: input.id, converterVersion: input.converterVersion, ledgers, criteria,
      iterationsUsed: Number.isInteger(input.iterationsUsed) ? input.iterationsUsed : 0, createdAt: isStr(input.now) ? input.now : (isStr(input.createdAt) ? input.createdAt : new Date().toISOString()) };
    for (const k of Object.keys(input)) {
      if (CAL_PLAN_RESERVED.includes(k) || UNSAFE_KEYS.includes(k)) continue;
      const v = cloneJson(input[k]);
      if (v !== undefined) plan[k] = v;
    }
    if (isStr(input.now)) plan.now = input.now;
    // 哈希输入：plan 去掉 planHash 与 now，其余键序与 plan 一致（未知顶层字段参与绑定）。
    const hashed = {};
    for (const k of Object.keys(plan)) if (k !== 'planHash' && k !== 'now') hashed[k] = plan[k];
    plan.planHash = `sha256:${createHash('sha256').update(JSON.stringify(hashed), 'utf8').digest('hex')}`;
    return { ok: true, why: null, plan };
  } catch { return { ok: false, why: 'bad-args', plan: null }; }
}

/**
 * 按预注册 plan.criteria 判校准结果（纯函数、永不抛）。
 * runs: [{ledger, role, loaded, status, gate, reconcile, converterVersion, hashMatches, sourceEvents, ...}]
 * prefixPairs: [{pair, skipped?, commonCount?, mismatches:[...]}]；仅由成功读入的账本组成。
 * 判定：loaded 且 semantics.ok；criteria.gatePass=true → 每本 gate.pass===true；hashMatchRate 按 ΣhashMatches/ΣsourceEvents（空账本 1）≥ 阈值；
 * prefixMatch=true → 每对不 skipped 且 mismatches 总数 ≤ maxPrefixMismatch；iterationsUsed ≤ allowedIterations；converterVersion/ruleBinding 一致。
 */
export function judgeCalibration({ plan, runs, prefixPairs, supplemental = null } = {}) {
  try {
    if (!isObj(plan) || !isObj(plan.criteria)) return { ok: false, why: 'bad-plan', criteriaMet: false, pass: false, verdict: 'bad-plan' };
    const criteria = plan.criteria;
    const rs = Array.isArray(runs) ? runs : [];
    const pairs = Array.isArray(prefixPairs) ? prefixPairs : [];
    const loaded = rs.length > 0 && rs.every((r) => isObj(r) && r.loaded === true);
    const versionOk = loaded && rs.every((r) => r.converterVersion === plan.converterVersion);
    const binding = criteria.ruleBinding;
    const bindingVersion = isObj(binding) && isStr(binding.converterVersion) ? binding.converterVersion : null;
    const ruleBindingOk = bindingVersion === null || bindingVersion === plan.converterVersion;
    const gateReq = criteria.gatePass === true;
    const gateOk = loaded && (!gateReq || rs.every((r) => isObj(r.gate) && r.gate.pass === true));
    const semanticsOk = loaded && rs.every((r) => isObj(r.reconcile) && r.reconcile.ok === true);
    let sourceEvents = 0, hashMatches = 0, numOk = true;
    for (const r of rs) {
      if (!isObj(r) || !Number.isInteger(r.sourceEvents) || r.sourceEvents < 0 || !Number.isInteger(r.hashMatches) || r.hashMatches < 0) { numOk = false; break; }
      sourceEvents += r.sourceEvents; hashMatches += r.hashMatches;
    }
    const hashMatchRate = !loaded || !numOk ? 0 : sourceEvents === 0 ? 1 : hashMatches / sourceEvents;
    const hashOk = loaded && numOk && hashMatchRate >= criteria.hashMatchRate;
    const prefixReq = criteria.prefixMatch === true;
    let mismatchCount = 0, prefixShapeOk = true;
    for (const p of pairs) {
      if (!isObj(p) || p.skipped === true || !Array.isArray(p.mismatches)) { prefixShapeOk = false; continue; }
      mismatchCount += p.mismatches.length;
    }
    // 多个账本时配对必须齐全：应有 n*(n-1)/2 对（单账本 0 对，消融/轮换的补充跑成立）。
    const expectedPairs = (rs.length * (rs.length - 1)) / 2;
    if (pairs.length !== expectedPairs) prefixShapeOk = false;
    const prefixOk = loaded && (!prefixReq || (prefixShapeOk && mismatchCount <= criteria.maxPrefixMismatch));
    const allowed = criteria.allowedIterations;
    const used = Number.isInteger(plan.iterationsUsed) && plan.iterationsUsed >= 0 ? plan.iterationsUsed : 0;
    const iterationsOk = used <= allowed;
    const rulesOk = versionOk && ruleBindingOk;
    const criteriaMet = loaded && gateOk && semanticsOk && hashOk && prefixOk && iterationsOk && rulesOk;

    const ledgerFailed = (r) => !isObj(r) || r.loaded !== true || (gateReq && !(isObj(r.gate) && r.gate.pass === true)) || !(isObj(r.reconcile) && r.reconcile.ok === true);
    const failedRuns = rs.filter(ledgerFailed);
    const roleOf = (name) => { const r = rs.find((x) => x && x.ledger === name); return r ? r.role : null; };
    const validateFailedLedgers = failedRuns.filter((r) => r && r.role === 'validate').map((r) => r.ledger);
    const calibrateFailedLedgers = failedRuns.filter((r) => r && r.role === 'calibrate').map((r) => r.ledger);
    // 前缀不一致对里若有 validate 角色 → 归验证失败（同一本/同一对不得重跑当通过）。
    if (!prefixOk) {
      for (const p of pairs) {
        if (!isObj(p) || p.skipped === true || !Array.isArray(p.mismatches) || p.mismatches.length === 0) continue;
        const names = isStr(p.pair) ? p.pair.split('/') : [];
        if (names.some((n) => roleOf(n) === 'validate')) {
          for (const n of names) if (roleOf(n) === 'validate' && !validateFailedLedgers.includes(n)) validateFailedLedgers.push(n);
        } else {
          for (const n of names) if (roleOf(n) === 'calibrate' && !calibrateFailedLedgers.includes(n)) calibrateFailedLedgers.push(n);
        }
      }
    }
    if (!hashOk && numOk) {
      let hashAttributed = false;
      for (const r of rs) {
        const rate = r && r.sourceEvents === 0 ? 1 : (r && r.sourceEvents > 0 ? r.hashMatches / r.sourceEvents : 0);
        if (rate < criteria.hashMatchRate) {
          hashAttributed = true;
          if (r.role === 'validate' && !validateFailedLedgers.includes(r.ledger)) validateFailedLedgers.push(r.ledger);
          if (r.role === 'calibrate' && !calibrateFailedLedgers.includes(r.ledger)) calibrateFailedLedgers.push(r.ledger);
        }
      }
      // S4 BLOCK 修复：hash 按账本总和判定，若聚合未达阈值但没有任何单本被归因（例：边界/权重情形），
      // 不能落到无归属的 criteria-failed——按角色把相关账本归到失败列表，保证迭代/停止动作正确。
      if (!hashAttributed) {
        for (const r of rs) {
          if (!r || !isStr(r.ledger)) continue;
          r.role === 'validate' && !validateFailedLedgers.includes(r.ledger) && validateFailedLedgers.push(r.ledger);
          r.role === 'calibrate' && !calibrateFailedLedgers.includes(r.ledger) && calibrateFailedLedgers.push(r.ledger);
        }
      }
    }
    const reasons = [];
    if (!loaded) reasons.push('ledger-not-loaded');
    if (!semanticsOk) reasons.push('semantics');
    if (!gateOk) reasons.push('gate');
    if (!hashOk) reasons.push('hashMatchRate');
    if (!prefixOk) reasons.push('prefixMatch');
    if (!versionOk) reasons.push('converter-version-mismatch');
    if (!ruleBindingOk) reasons.push('rule-binding-mismatch');
    if (!iterationsOk) reasons.push('iteration-cap-exceeded');
    const supp = isObj(supplemental);
    let verdict, action;
    if (!iterationsOk) { verdict = 'iteration-cap-exceeded'; action = 'stop-arbitration-owner'; }
    else if (criteriaMet) { verdict = supp ? 'supplemental-pass' : 'pass'; action = supp ? 'supplemental-only' : 'accept'; }
    else if (!rulesOk || !loaded) { verdict = supp ? 'supplemental-fail' : 'plan-invalid'; action = 'stop-fix-plan-or-inputs'; }
    else if (validateFailedLedgers.length > 0) { verdict = supp ? 'supplemental-fail' : 'validation-failed'; action = 'validation-failed-no-same-ledger-rerun'; }
    else if (calibrateFailedLedgers.length > 0) {
      const mayIterate = used < allowed;
      verdict = supp ? 'supplemental-fail' : 'calibration-failed';
      action = mayIterate ? 'iterate-calibrate-within-budget' : 'stop-arbitration-owner';
    } else { verdict = supp ? 'supplemental-fail' : 'criteria-failed'; action = 'fail'; }
    return {
      ok: true, criteriaMet, pass: criteriaMet, verdict, action, reasons,
      checks: {
        gatePass: { required: gateReq, expected: criteria.gatePass, ok: gateOk },
        semantics: { ok: semanticsOk },
        hashMatchRate: { required: true, expected: criteria.hashMatchRate, actual: hashMatchRate, hashMatches, sourceEvents, ok: hashOk },
        prefixMatch: { required: prefixReq, expected: criteria.prefixMatch, maxPrefixMismatch: criteria.maxPrefixMismatch, mismatchCount, pairs: pairs.length, expectedPairs, ok: prefixOk },
        allowedIterations: { allowed, used, remaining: Math.max(0, allowed - used), ok: iterationsOk },
        ruleBinding: { ok: rulesOk, converterVersionOk: versionOk, expectedConverterVersion: plan.converterVersion, bindingConverterVersion: bindingVersion },
      },
      retry: { validateFailedLedgers, calibrateFailedLedgers, mayRerunSameValidateLedgerAsPass: false, mayIterateCalibrate: calibrateFailedLedgers.length > 0 && used < allowed && validateFailedLedgers.length === 0 },
      failureHandling: criteria.failureHandling ?? null,
    };
  } catch { return { ok: false, why: 'judge-failed', criteriaMet: false, pass: false, verdict: 'judge-failed', reasons: ['judge-failed'] }; }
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
