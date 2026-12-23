/** 第 9 层 · 迁移后评测执行器（core-218）：retrieval / selfRelation / continuity（副本口径）；纯函数为主（materializeLedger 只写 OS tmp）；永不抛、不造假、未测写 gaps。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { convertLegacyEvent, isHerJudgment } from '../../src/ledgerimport.js';
import { asInheritedView } from '../../src/inheritedview.js';
import { search } from '../../src/search.js';
import { filterReadable } from '../../src/acl.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
export const EVAL_VERSION = 'migration-eval:v1';
export const SAMPLE_NOTE = '自建非盲样本集（从迁移账抽句），非补丁6盲测';
/** core-219：旧默认负查询（zz-0..19）只作字符收集失败/不足时的回退；正常默认由 absentQueriesFor 按语料生成。 */
export const DEFAULT_ABSTAIN_QUERIES = Object.freeze(Array.from({ length: 20 }, (_, i) => `zz-${i}`));
const PUNCT = /[。！？!?，,；;：:\n]/;
/** 系统流水行（机器记录，非记忆内容）。 */
const SYS_META_LINE = /^(rotate|look|looked|sched|seen|browse|wake|fired|dropped|turn|end|poke|scan|report|ding|letter)[：:]/;
const CRIT_TYPES = Object.freeze(['judgment', 'refusal', 'revise', 'utterance']);
const OWNER_SCOPES = Object.freeze(['owner']);
const PUBLIC_SCOPES = Object.freeze(['public']);
const SELF_UTTER_OLD = new Set(['utterance', 'voice', 'ask', 'answer', 'narration', 'grant_offer', 'grant', 'named']);
const SELF_CLASSES = Object.freeze(['self-utterance', 'judgment', 'identity-seed']);
const REL_CLASSES = Object.freeze(['heard-guest', 'heard-owner', 'heard-other', 'interaction-revise']);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const chars = (s) => Array.from(typeof s === 'string' ? s : '');
/** 确定性 query 规则：首段 ≥4 码点截 24；不足取 body 前 12 码点；仍不足 null。 */
function firstQuery(body) {
  if (typeof body !== 'string') return null;
  const segs = body.split(PUNCT).map((s) => s.trim()).filter((s) => chars(s).length >= 4);
  // M10：跳过句首否定段（不是/没有/别/我不…）与系统流水段，取第一个可检索的内容段。
  const NEG_START = /^(不是|没有|别|我不|我没|不会|不想|也不|不算|没有的)/;
  const SYS_SEG = /^(rotate|look|looked|sched|seen|browse|wake|fired|dropped|turn|end|poke|scan|report|ding)[：:]/;
  for (const seg of segs) { if (!NEG_START.test(seg) && !SYS_SEG.test(seg)) return chars(seg).slice(0, 24).join(''); }
  const f = segs[0] ?? body;
  const q = chars(f).slice(0, 12).join('');
  return chars(q).length >= 4 ? q : null;
}
/** 从迁移后事件确定性等距抽样的自建检索集（seq 升序；query 去重保序取首个；critical 规则见卡）。永不抛。 */
export function buildRetrievalSet(events, { samples = 150 } = {}) {
  try {
    const n = Number.isInteger(samples) && samples > 0 ? samples : 150;
    const sorted = (Array.isArray(events) ? events : []).map((e, i) => ({ e, i }))
      .filter(({ e }) => isObj(e) && typeof e.id === 'string' && e.id !== '' && typeof e.body === 'string' && chars(e.body).length >= 8)
      .filter(({ e }) => !SYS_META_LINE.test(e.body)) // M10：系统流水行（rotate:/look:/sched:…）不是记忆检索目标，不进样本
      .sort((a, b) => (Number.isFinite(a.e.seq) ? a.e.seq : a.i) - (Number.isFinite(b.e.seq) ? b.e.seq : b.i) || a.i - b.i);
    const list = [], seenBody = new Set(); // core-219：按 body 全文去重，只留首次出现的 canonical 事件；被跳过者不进 samples
    for (const item of sorted) { if (seenBody.has(item.e.body)) continue; seenBody.add(item.e.body); list.push(item); }
    const pick = [];
    if (list.length <= n) pick.push(...list);
    else for (let k = 0; k < n; k += 1) pick.push(list[Math.floor((k * list.length) / n)]);
    const queries = [], seen = new Set();
    for (const { e } of pick) {
      const query = firstQuery(e.body);
      if (query === null || seen.has(query)) continue;
      seen.add(query);
      queries.push({ id: e.id, query, critical: CRIT_TYPES.includes(e.type) && chars(e.body).length >= 12 });
    }
    return { queries, goldIds: queries.map((q) => q.id), note: SAMPLE_NOTE };
  } catch { return { queries: [], goldIds: [], note: SAMPLE_NOTE }; }
}
/** core-219 负查询：安全序列化整条事件收集已出现字符（覆盖 body/tags/refs/audience/source 等全部字段，坏项跳过），按序取私用区 U+E000..U+F8FF（BMP，避开代理对）未出现字符；每条候选经真实 search 双重验证（探针事件可查 + 语料 0 命中且 abstained）才收进，2–4 码点、不足换组合/加长，仍不足退回旧默认并记 gaps。永不抛。 */
export function absentQueriesFor(events) {
  try {
    if (!Array.isArray(events)) return { queries: DEFAULT_ABSTAIN_QUERIES, gaps: ['未测：负查询字符收集失败（events 非数组），已退回旧默认'] };
    const used = new Set();
    for (const e of events) { try { for (const c of chars(JSON.stringify(e))) used.add(c); } catch { /* 坏项跳过 */ } }
    const pool = [];
    for (let cp = 0xE000; cp <= 0xF8FF; cp += 1) { const c = String.fromCodePoint(cp); if (!used.has(c)) pool.push(c); }
    if (pool.length < 2) return { queries: DEFAULT_ABSTAIN_QUERIES, gaps: ['未测：语料未出现字符不足 2，负查询已退回旧默认（可能碰撞）'] };
    const probe = { seq: 1, id: '__absent_probe__', ts: '2000-01-01T00:00:00.000Z', type: 'utterance', body: '', tags: [], audience: { kind: 'public', id: null }, source: { kind: 'her', person_id: null } };
    const verified = (q) => { try {
      const pr = search([{ ...probe, body: q }], q, { limit: 5, readScopes: OWNER_SCOPES });
      if (!(Array.isArray(pr?.results) && pr.results.length > 0 && pr.results[0]?.id === probe.id)) return false; // 可查性：探针必须被 search 返回
      const cr = search(events, q, { limit: 5, readScopes: OWNER_SCOPES });
      return Array.isArray(cr?.results) && cr.results.length === 0 && cr.abstained === true; // 不存在性：语料 0 命中且弃答
    } catch { return false; } };
    const queries = [];
    let attempts = 0; // 验证尝试上限，防病态语料下无界扫描
    for (let i = 0; i < pool.length && queries.length < 20 && attempts < 80; i += 1) {
      for (let len = 2; len <= 4 && i + len <= pool.length && queries.length < 20 && attempts < 80; len += 1) {
        attempts += 1;
        const q = pool.slice(i, i + len).join('');
        if (verified(q)) queries.push(q);
      }
    }
    if (queries.length < 20) return { queries: DEFAULT_ABSTAIN_QUERIES, gaps: [`未测：通过探针/不存在验证的负查询仅 ${queries.length}/20，已退回旧默认（可能碰撞）`] };
    return { queries, gaps: [] };
  } catch { return { queries: DEFAULT_ABSTAIN_QUERIES, gaps: ['未测：负查询字符收集异常，已退回旧默认'] }; }
}
/** 负样本 abstain：默认 20 条由 absentQueriesFor(语料) 生成的查询走同一 search + owner 读域；空结果 + abstained 才算正确弃答。永不抛。 */
export function evaluateAbstain(events, queries, { limit = 5 } = {}) {
  try {
    const auto = Array.isArray(queries) && queries.length > 0 ? null : absentQueriesFor(events);
    const qs = auto === null ? queries : auto.queries;
    let ok = 0;
    if (Array.isArray(events)) for (const q of qs) {
      if (typeof q !== 'string') continue;
      const r = search(events, q, { limit, readScopes: OWNER_SCOPES });
      if (Array.isArray(r?.results) && r.results.length === 0 && r.abstained === true) ok += 1;
    }
    const abstainRate = qs.length > 0 ? ok / qs.length : 0;
    return { abstainRate, errorRecallRate: 1 - abstainRate, total: qs.length, abstained: ok, gaps: auto === null ? [] : auto.gaps };
  } catch { return { abstainRate: 0, errorRecallRate: 1, total: 0, abstained: 0, gaps: ['未测：负查询评测内部异常'] }; }
}
/** 检索指标实测（search + owner 读域）；typeConfusion/evidenceFree 未测记 null；verdict 摊平供 evaluateMigrationGate 直接接受。永不抛。 */
export function evaluateRetrieval(events, set, { limit = 5, abstainQueries } = {}) {
  try {
    const evs = Array.isArray(events) ? events : [];
    const qs = isObj(set) && Array.isArray(set.queries) ? set.queries.filter((q) => isObj(q) && typeof q.query === 'string') : [];
    const ids = new Set(evs.filter(isObj).map((e) => e.id).filter((id) => typeof id === 'string'));
    const byId = new Map(); for (const e of evs) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    let gold = 0, hitAny = 0, crit = 0, critHit = 0, hits = 0, hitsIn = 0;
    for (const q of qs) {
      const r = search(evs, q.query, { limit, readScopes: OWNER_SCOPES });
      const res = Array.isArray(r?.results) ? r.results : [];
      const got = res.map((h) => h?.id);
      const goldEv = byId.get(q.id), goldBody = isObj(goldEv) ? goldEv.body : undefined;
      // core-219 hit 口径：got ids includes q.id，或 top5(results) 中存在与 gold 同 body 的结果（search L0 同 body 去重只留先出现条）
      const qHit = got.includes(q.id) || (typeof goldBody === 'string' && res.some((h) => { const raw = isObj(h) ? byId.get(h.id) : undefined; return isObj(raw) && raw.body === goldBody; }));
      gold += 1; if (qHit) hitAny += 1;
      if (q.critical === true) { crit += 1; if (qHit) critHit += 1; }
      for (const id of got) { hits += 1; if (ids.has(id)) hitsIn += 1; }
    }
    const recallAt5 = gold > 0 ? hitAny / gold : 0, criticalRecallAt5 = crit > 0 ? critHit / crit : 0;
    const provenanceAccuracy = hits > 0 ? hitsIn / hits : 1;
    const ab = evaluateAbstain(evs, abstainQueries, { limit });
    let unauthorizedCount = 0, probed = 0;
    for (const e of evs.filter((x) => isObj(x) && isObj(x.audience) && x.audience.kind !== 'public').slice(0, 20)) {
      const q = firstQuery(e.body);
      if (q === null) continue;
      probed += 1;
      const r = search(evs, q, { limit, readScopes: PUBLIC_SCOPES });
      for (const h of Array.isArray(r?.results) ? r.results : []) {
        const raw = byId.get(h?.id);
        if (raw === undefined || filterReadable([raw], PUBLIC_SCOPES).length === 0) unauthorizedCount += 1;
      }
    }
    const metrics = { recallAt5, criticalRecallAt5, provenanceAccuracy, errorRecallRate: ab.errorRecallRate, abstainRate: ab.abstainRate,
      unauthorizedCount, typeConfusionRate: null, evidenceFreeAssertionRate: null, queryCount: gold, criticalCount: crit, hitCount: hits, unauthorizedProbed: probed,
      hitRule: 'gold-id-or-same-body' };
    const verdict = {
      retrievalMeetsThreshold: recallAt5 >= 0.90 && criticalRecallAt5 >= 0.98 && ab.errorRecallRate <= 0.02 && provenanceAccuracy >= 0.99 && ab.abstainRate >= 0.95 && unauthorizedCount === 0,
      keyEventCoverageMeets: criticalRecallAt5 >= 0.98 && crit > 0,
    };
    const gaps = [];
    if (gold < 300) gaps.push(`盲测集未建（自建样本 ${gold} 条），非补丁6盲测（≥300/10组/独立标签者）`);
    if (recallAt5 < 0.90) gaps.push(`未达：recallAt5=${recallAt5} < 0.90`);
    if (criticalRecallAt5 < 0.98 || crit === 0) gaps.push(`未达：criticalRecallAt5=${criticalRecallAt5}（criticalCount=${crit}，阈值 0.98 且需 >0）`);
    if (ab.errorRecallRate > 0.02) gaps.push(`未达：errorRecallRate=${ab.errorRecallRate} > 0.02`);
    if (provenanceAccuracy < 0.99) gaps.push(`未达：provenanceAccuracy=${provenanceAccuracy} < 0.99`);
    if (ab.abstainRate < 0.95) gaps.push(`未达：abstainRate=${ab.abstainRate} < 0.95`);
    if (unauthorizedCount !== 0) gaps.push(`未达：unauthorizedCount=${unauthorizedCount} ≠ 0`);
    if (Array.isArray(ab.gaps)) gaps.push(...ab.gaps); // core-219：负查询回退旧默认时如实记 gaps
    gaps.push('未测：typeConfusionRate / evidenceFreeAssertionRate（生成型指标需答案评测）');
    return { metrics, verdict, gaps, ...verdict };
  } catch {
    const verdict = { retrievalMeetsThreshold: false, keyEventCoverageMeets: false };
    return { metrics: { recallAt5: 0, criticalRecallAt5: 0, provenanceAccuracy: 0, errorRecallRate: 1, abstainRate: 0, unauthorizedCount: null, typeConfusionRate: null, evidenceFreeAssertionRate: null },
      verdict, gaps: ['retrieval：评测内部异常（未测）'], ...verdict };
  }
}
function oldClass(o) {
  if (SELF_UTTER_OLD.has(o.type)) return 'self-utterance';
  if (o.type === 'reflect') return 'judgment'; // core-221：旧 reflect 是判断的旧源；新账判断 = her judgment 事件 + inherited-6.2 beliefs 承接
  if (o.type === 'seed') return 'identity-seed';
  if (o.type === 'revise') return 'interaction-revise';
  if (o.type !== 'heard') return null;
  if (o.origin === 'owner') return 'heard-owner';
  return o.origin === 'guest' && typeof o.person === 'string' && o.person.trim() !== '' ? 'heard-guest' : 'heard-other';
}
const NEW_PRED = {
  'self-utterance': (e, s) => e.type === 'utterance' && s === 'her',
  judgment: (e) => isHerJudgment(e), // core-221：只认 her 的 judgment
  'identity-seed': (e, s, t) => e.type === 'utterance' && s === 'system' && t,
  // core-220：迁移后判定按 source.kind（与 audienceOf 修正对齐），不再依赖 audience
  'heard-guest': (e, s) => e.type === 'see' && s === 'other' && isObj(e.source) && typeof e.source.person_id === 'string' && e.source.person_id.trim() !== '',
  'heard-owner': (e, s) => e.type === 'see' && s === 'owner',
  'heard-other': (e, s) => e.type === 'see' && s === 'world',
  'interaction-revise': (e) => e.type === 'revise',
};
function mappedOk(cls, e) {
  const s = isObj(e.source) ? e.source.kind : null;
  return Object.hasOwn(NEW_PRED, cls) ? NEW_PRED[cls](e, s, Array.isArray(e.tags) && e.tags.includes('old-account')) : false;
}
/** 自我/关系证据逐类 coverage：按旧事件分类、按 id 找迁移后事件验新口径；旧类为 0 → n/a 不判失败但写 gaps。永不抛。 */
export function evaluateSelfRelation(events, sourceEvents, inherited) {
  try {
    const cur = Array.isArray(events) ? events : [], old = Array.isArray(sourceEvents) ? sourceEvents : [];
    const curById = new Map();
    for (const e of cur) if (isObj(e) && typeof e.id === 'string' && !curById.has(e.id)) curById.set(e.id, e);
    const all = [...SELF_CLASSES, ...REL_CLASSES], source = {}, migrated = {}, counts = {}, gaps = [];
    for (const c of all) { source[c] = 0; migrated[c] = 0; }
    // core-221：judgment 证据 = her 的 judgment 事件（过滤 source.kind）+ inherited.judgments；未传 inherited → 只算 her judgment 事件
    let herJudgments = 0;
    for (const e of cur) { try { if (isHerJudgment(e)) herJudgments += 1; } catch { /* 坏项跳过 */ } }
    const inh = inherited === undefined ? null : asInheritedView(inherited);
    const inhCount = inh && Array.isArray(inh.judgments) ? inh.judgments.length : 0;
    for (const o of old) {
      if (!isObj(o)) continue;
      const c = oldClass(o);
      if (c === null) continue;
      source[c] += 1;
      if (c === 'judgment') continue; // 不再按 id 对 reflect→judgment（reflect 现为 think）
      const m = typeof o.id === 'string' ? curById.get(o.id) : undefined;
      if (m !== undefined && mappedOk(c, m)) migrated[c] += 1;
    }
    migrated.judgment = herJudgments + inhCount;
    for (const c of all) {
      const s = source[c], m = migrated[c];
      if (s === 0) { counts[c] = { source: 0, migrated: m, ok: 'n/a' }; gaps.push(`selfRelation：旧账无 ${c} 记录（n/a，不判失败）${m > 0 ? `；迁移后却有 ${m} 条` : ''}`); }
      else { const ok = c === 'judgment' ? m >= s : s === m; counts[c] = { source: s, migrated: m, ok }; if (!ok) gaps.push(`selfRelation：${c} 覆盖不符 source=${s} migrated=${m}`); }
    }
    const selfEvidence = SELF_CLASSES.every((c) => counts[c].ok !== false) && SELF_CLASSES.some((c) => source[c] > 0);
    const relationEvidence = REL_CLASSES.every((c) => counts[c].ok !== false) && REL_CLASSES.some((c) => source[c] > 0);
    if (!selfEvidence) gaps.push('selfRelation：selfEvidence 未通过（自我证据类覆盖不足或旧账无自我类）');
    if (!relationEvidence) gaps.push('selfRelation：relationEvidence 未通过（关系证据类覆盖不足或旧账无关系类）');
    const sum = (cls) => cls.reduce((n, c) => n + source[c], 0);
    const totals = { source: sum(all), migrated: all.reduce((n, c) => n + migrated[c], 0), selfSource: sum(SELF_CLASSES), relationSource: sum(REL_CLASSES) };
    return { selfRelation: { selfEvidence, relationEvidence }, counts: { classes: counts, totals }, gaps };
  } catch {
    return { selfRelation: { selfEvidence: false, relationEvidence: false }, counts: { classes: {}, totals: { source: 0, migrated: 0, selfSource: 0, relationSource: 0 } }, gaps: ['selfRelation：评测内部异常（未测）'] };
  }
}
/** 连续性：未传配对结果 → 维持旧口径（旧 6.2 系统不可在副本运行，pairedDiffs 空、unavailable true，绝不造假）。
 * wire/cont-oracle：传入 pairedci 算好的结果（含非空 pairedDiffs）→ 如实回填 continuity；传入但不可用 → 保留其原因并记 gaps。永不抛。 */
export function evaluateContinuity(continuityInput) {
  try {
    if (continuityInput === undefined) return { continuity: { pairedDiffs: [], unavailable: true, reason: 'old-6.2-system-not-runnable-in-copy' },
      gaps: ['continuity：旧系统 6.2 不可在副本运行，无法做同测配对差异与 95% CI（补丁18要求）；待有旧系统可运行环境或主人裁定口径'] };
    if (isObj(continuityInput) && Array.isArray(continuityInput.pairedDiffs) && continuityInput.pairedDiffs.length > 0) {
      return { continuity: { ...continuityInput, unavailable: false }, gaps: [] };
    }
    if (isObj(continuityInput) && continuityInput.unavailable === true && typeof continuityInput.reason === 'string' && continuityInput.reason !== '') {
      return { continuity: { ...continuityInput, pairedDiffs: [] }, gaps: [`continuity：配对结果不可得（${continuityInput.reason}），未得配对差与 95% CI 下界`] };
    }
    return { continuity: { pairedDiffs: [], unavailable: true, reason: 'continuity-input-unusable' },
      gaps: ['continuity：传入的配对结果不可用（pairedDiffs 为空或形状不对），按未测如实记'] };
  } catch {
    return { continuity: { pairedDiffs: [], unavailable: true, reason: 'continuity-input-unusable' }, gaps: ['continuity：配对结果读取异常（未测）'] };
  }
}
/** 旧事件 → 新事件（不写盘、不分配 seq）；waiveLines 命中的行跳过；坏转换记 problems。永不抛。 */
export function buildMigratedEvents(sourceEvents, { waiveLines } = {}) {
  try {
    if (!Array.isArray(sourceEvents)) return { ok: false, events: [], problems: [{ id: null, line: null, why: 'bad-events' }] };
    const waived = new Set((Array.isArray(waiveLines) ? waiveLines : []).filter((n) => Number.isInteger(n) && n >= 1));
    const events = [], problems = [];
    for (const o of sourceEvents) {
      try {
        if (!isObj(o)) { problems.push({ id: null, line: null, why: 'bad-old' }); continue; }
        if (Number.isInteger(o.line) && waived.has(o.line)) continue;
        const r = convertLegacyEvent(o);
        if (r.ok) events.push(r.event);
        else problems.push({ id: typeof o.id === 'string' ? o.id : null, line: Number.isInteger(o.line) ? o.line : null, why: r.why });
      } catch { problems.push({ id: null, line: null, why: 'bad-old' }); }
    }
    return { ok: problems.length === 0, events, problems };
  } catch { return { ok: false, events: [], problems: [{ id: null, line: null, why: 'bad-args' }] }; }
}
/** 写进 OS tmp 临时账本（openLedger append）回读带 seq 事件并删临时目录；绝不写正式数据。永不抛。 */
export function materializeLedger(events) {
  let dir = null;
  try {
    if (!Array.isArray(events)) return { ok: false, events: [], why: 'bad-events' };
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-migrate-eval-'));
    const file = path.join(dir, 'events.jsonl'), ledger = openLedger({ file });
    for (const ev of events) ledger.append(ev);
    const out = readEvents(file);
    if (out.length !== events.length || !ledger.verifyChain().ok) return { ok: false, events: out, why: 'chain' };
    return { ok: true, events: out };
  } catch { return { ok: false, events: [], why: 'io-error' }; }
  finally { try { if (dir !== null) fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略 */ } }
}
/** 生成型指标口径（补丁6，答案评测回填）：typeConfused = 讨论/事实、意图/承诺、承诺/兑现 混淆；evidenceFree = 无证据断言。n=judged.length；rate = 该项 ===true 的条数 / n；阈值 ≤0.01；空/非数组 → rates null、false、gaps。永不抛。 */
export function evaluateGeneration(judged) {
  try {
    if (!Array.isArray(judged) || judged.length === 0) return { typeConfusionRate: null, evidenceFreeAssertionRate: null, generationMeetsThreshold: false, n: 0, gaps: ['生成型指标未测：需要答案评测 judged 样本'] };
    const n = judged.length;
    let typeConfused = 0, evidenceFree = 0;
    for (const j of judged) if (isObj(j)) { if (j.typeConfused === true) typeConfused += 1; if (j.evidenceFree === true) evidenceFree += 1; }
    const typeConfusionRate = typeConfused / n, evidenceFreeAssertionRate = evidenceFree / n;
    const generationMeetsThreshold = typeConfusionRate <= 0.01 && evidenceFreeAssertionRate <= 0.01;
    const gaps = [];
    if (typeConfusionRate > 0.01) gaps.push(`未达：typeConfusionRate=${typeConfusionRate} > 0.01`);
    if (evidenceFreeAssertionRate > 0.01) gaps.push(`未达：evidenceFreeAssertionRate=${evidenceFreeAssertionRate} > 0.01`);
    return { typeConfusionRate, evidenceFreeAssertionRate, generationMeetsThreshold, n, gaps };
  } catch { return { typeConfusionRate: null, evidenceFreeAssertionRate: null, generationMeetsThreshold: false, n: 0, gaps: ['生成型指标未测：需要答案评测 judged 样本'] }; }
}
/** evaluations JSON 形状（version/retrieval/selfRelation/continuity/generation/meta/gaps）；不含 query 原文/正文；可被 evaluateMigrationGate 接受。generation 未给（undefined）→ metrics 保持 null + gaps 未测；给了则回填 metrics 与 retrieval.generation（不并入 retrieval 布尔）。continuity 未给（undefined）→ 原 unavailable；给了 pairedci 结果（含非空 pairedDiffs）→ 如实回填。永不抛。 */
/** core-221：继承视图只写 counts/filtered + 少量抽样文本（不落全量正文）。永不抛。 */
function inheritedSummary(inherited) {
  try {
    const v = asInheritedView(inherited), cut = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
    return { version: v.version, source: v.source, counts: v.counts || {}, filtered: v.filtered || {},
      samples: { judgments: cut(v.judgments, 3), impressions: cut(v.impressions, 3), notes: cut(v.notes, 3), selfStatements: cut(v.selfStatements, 3), boundaries: cut(v.boundaries, 2), milestones: cut(v.milestones, 5) } };
  } catch { return { version: 'inherited-6.2:v1', source: 'inherited-6.2', counts: {}, filtered: {}, samples: {}, gaps: ['inherited：摘要生成异常（未测）'] }; }
}
export function buildEvaluations({ events, sourceEvents, limit = 5, samples = 150, abstainQueries, generation, inherited, continuity } = {}) {
  try {
    const evs = Array.isArray(events) ? events : [];
    const set = buildRetrievalSet(evs, { samples });
    const r = evaluateRetrieval(evs, set, { limit, abstainQueries });
    const gen = generation === undefined ? null : evaluateGeneration(generation);
    r.generation = gen;
    if (gen !== null) {
      r.metrics.typeConfusionRate = gen.typeConfusionRate;
      r.metrics.evidenceFreeAssertionRate = gen.evidenceFreeAssertionRate;
      r.gaps = r.gaps.filter((g) => !/typeConfusionRate/.test(g));
      if (gen.gaps.length > 0) r.gaps.push(...gen.gaps);
    }
    const sr = evaluateSelfRelation(evs, sourceEvents, inherited);
    const ct = evaluateContinuity(continuity); // wire/cont-oracle：不传（undefined）保持原 unavailable 行为
    const inh = inherited === undefined ? null : inheritedSummary(inherited);
    const meta = { evalVersion: EVAL_VERSION, samples: set.queries.length, critical: set.queries.filter((q) => q.critical).length,
      sourceEvents: Array.isArray(sourceEvents) ? sourceEvents.length : 0, migratedEvents: evs.length, limit, sampleNote: set.note, selfRelationCounts: sr.counts };
    return { version: EVAL_VERSION, retrieval: r, selfRelation: sr.selfRelation, continuity: ct.continuity, generation: gen, inherited: inh, meta, gaps: [...r.gaps, ...sr.gaps, ...ct.gaps] };
  } catch {
    return { version: EVAL_VERSION, retrieval: { metrics: { typeConfusionRate: null, evidenceFreeAssertionRate: null }, verdict: { retrievalMeetsThreshold: false, keyEventCoverageMeets: false }, gaps: ['评测内部异常（未测）'], retrievalMeetsThreshold: false, keyEventCoverageMeets: false, generation: null },
      selfRelation: { selfEvidence: false, relationEvidence: false }, continuity: { pairedDiffs: [], unavailable: true, reason: 'old-6.2-system-not-runnable-in-copy' }, generation: null, inherited: null, meta: {}, gaps: ['评测内部异常（未测）'] };
  }
}
