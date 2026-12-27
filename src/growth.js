/**
 * 第 2 层 · 补丁 2：成长闭环只读轨迹（判断 → 行动 → 后果 → 修订），不出任何成长分。
 * refs 是唯一连线：action/outcome/revision 没连上判断（或它的行动）就不进轨迹；
 * 规范修订（kind=revise 带 verdict 指回判断）与旧式修订（revision / judgment-revised，无 verdict）都进轨迹。
 * 纯函数：不改入参、不读时钟、不碰 fs；坏条目进 problems，永不抛。
 */

const LINK_TYPES = new Set(['action-observed', 'outcome-observed', 'revision', 'judgment-revised', 'revise']);
const REVISION_TYPES = new Set(['revise', 'revision', 'judgment-revised']);
const VERDICT_VALUES = new Set(['refuted', 'refined', 'confirmed']);
const STANCE_PREFIX = 'stance:';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
function safeSeq(event) { try { return event.seq; } catch { return undefined; } }
function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}
function plainEntries(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (isPlainObject(event)) list.push({ event, index: i });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}
function readField(object, key) {
  try { return { ok: true, value: object[key] }; } catch (cause) { return { ok: false, why: `事件属性读取失败：${reasonOf(cause)}` }; }
}
/** 读 refs：undefined 当作没连线；非字符串数组 / 读取失败给 why；字符串数组给拷贝。 */
function readRefs(value) {
  if (value === undefined) return { refs: [], why: null };
  let isArray;
  try { isArray = Array.isArray(value); } catch (cause) { return { refs: [], why: `事件属性读取失败：${reasonOf(cause)}` }; }
  if (!isArray) return { refs: [], why: 'refs 必须是字符串数组' };
  const refs = [];
  try {
    const { length } = value;
    for (let i = 0; i < length; i += 1) {
      const item = value[i];
      if (typeof item !== 'string') return { refs, why: 'refs 必须是字符串数组' };
      refs.push(item);
    }
  } catch (cause) { return { refs, why: `事件属性读取失败：${reasonOf(cause)}` }; }
  return { refs, why: null };
}
function stanceOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (typeof tag === 'string' && tag.startsWith(STANCE_PREFIX)) {
      const x = tag.slice(STANCE_PREFIX.length);
      if (x.trim() !== '') return x;
    }
  }
  return null;
}
/** 读 revise 的 verdict 标签：refuted / refined / confirmed；没有 → null。 */
function verdictOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) if (typeof tag === 'string' && VERDICT_VALUES.has(tag)) return tag;
  return null;
}
/**
 * 判断某条事件是不是「指向 judgmentId 的修订」——findContradictions 与 growthTrajectories 共用的同一判定：
 * - kind=revise 且带合法 verdict 且 refs 含 judgmentId → 规范修订，返回 { verdict }；
 * - kind=revision / judgment-revised 且 refs 含 judgmentId → 旧式修订，返回 { verdict: null }（不伪造 verdict）；
 * - 其余（含无 verdict 的 revise）→ null。永不抛。
 */
export function revisionRecordOf(event, judgmentId) {
  try {
    if (!isPlainObject(event) || typeof judgmentId !== 'string') return null;
    const type = event.type;
    if (!REVISION_TYPES.has(type)) return null;
    const refs = Array.isArray(event.refs) ? event.refs : [];
    if (!refs.includes(judgmentId)) return null;
    if (type === 'revise') {
      const verdict = verdictOf(event.tags);
      if (verdict === null) return null;
      return { verdict };
    }
    return { verdict: null };
  } catch { return null; }
}
/** 某条事件是不是带合法 verdict 的 revise（复审记录候选）：是 → verdict 字符串，否 → null。永不抛。 */
export function revisionVerdictOf(event) {
  try {
    if (!isPlainObject(event) || event.type !== 'revise') return null;
    return verdictOf(event.tags);
  } catch { return null; }
}

/** 指向 judgmentId 的规范复审记录（revise 带 verdict）与兼容旧复核（legacy-review）里最新的一条。
 *  复审记录 = 指向判断的带 verdict revise（A3）+ 兼容保留的 legacy-review；不把旧式 revision/judgment-revised 当复审。
 *  返回 { id, seq, ts, verdict }（legacy-review 的 verdict 为 null）；没有 → null。永不抛。 */
export function latestReviewOf(events, judgmentId) {
  try {
    if (!Array.isArray(events) || typeof judgmentId !== 'string') return null;
    let best = null;
    for (const event of events) {
      if (!isPlainObject(event)) continue;
      const seq = event.seq;
      if (!Number.isInteger(seq)) continue;
      const refs = Array.isArray(event.refs) ? event.refs : [];
      if (!refs.includes(judgmentId)) continue;
      let verdict = null;
      if (event.type === 'revise') {
        verdict = verdictOf(event.tags);
        if (verdict === null) continue;
      } else {
        const tags = Array.isArray(event.tags) ? event.tags : [];
        if (!tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'))) continue;
      }
      if (best === null || seq > best.seq) best = { id: event.id, seq, ts: typeof event.ts === 'string' ? event.ts : null, verdict };
    }
    return best;
  } catch { return null; }
}

/** 单条判断的现行性（B2 共用 helper）：取最新一条指向它的规范 revise（verdict）决定现行表述与是否现行。
 *  - 无 revise → verdict null、current true、effectiveBody 用原判断正文（沿用 A 语义）；
 *  - confirmed → current true、effectiveBody 用原判断正文；
 *  - refined → current true、effectiveBody 用这条 revise 的 body（证据/refs 继续来自原判断）；
 *  - refuted → current false，不再作为现行判断进默认提示与候选（旧事件保留，成长轨迹/perch_recall 仍可见）。
 *  返回 { id, seq, ts, verdict, current, effectiveBody, event, stance, refs, evidence_refs, counterevidence_refs }；
 *  不是 her judgment / 找不到 → null。永不抛。 */
export function effectiveJudgmentOf(events, judgmentId) {
  try {
    if (!Array.isArray(events) || typeof judgmentId !== 'string') return null;
    let target = null;
    for (const event of events) {
      if (!isPlainObject(event) || event.type !== 'judgment' || event.id !== judgmentId) continue;
      if (!(isPlainObject(event.source) && event.source.kind === 'her')) continue;
      target = event;
      break;
    }
    if (target === null) return null;
    let best = null;
    for (const event of events) {
      const rec = revisionRecordOf(event, judgmentId);
      if (rec === null) continue;
      const seq = Number.isInteger(event.seq) ? event.seq : -Infinity;
      if (best === null || seq > best.seq) best = { event, verdict: rec.verdict, seq };
    }
    const stance = stanceOf(Array.isArray(target.tags) ? target.tags : []);
    const base = {
      id: target.id,
      seq: Number.isInteger(target.seq) ? target.seq : null,
      ts: typeof target.ts === 'string' ? target.ts : null,
      stance,
      refs: Array.isArray(target.refs) ? target.refs : [],
      evidence_refs: Array.isArray(target.evidence_refs) ? target.evidence_refs : [],
      counterevidence_refs: Array.isArray(target.counterevidence_refs) ? target.counterevidence_refs : [],
      event: target,
    };
    if (best === null) return { ...base, verdict: null, current: true, effectiveBody: target.body };
    const verdict = best.verdict;
    const current = verdict !== 'refuted';
    const effectiveBody = verdict === 'refined' ? (typeof best.event.body === 'string' ? best.event.body : target.body) : target.body;
    return { ...base, verdict, current, effectiveBody };
  } catch { return null; }
}

/** 全部现行判断（B2 共用 helper）：逐条 effectiveJudgmentOf；返回按 seq 升序的数组（含 refuted，current=false）。永不抛。 */
export function effectiveJudgments(events) {
  const out = [];
  try {
    if (!Array.isArray(events)) return out;
    const seen = new Set();
    for (const event of events) {
      if (!isPlainObject(event) || event.type !== 'judgment') continue;
      if (!(isPlainObject(event.source) && event.source.kind === 'her')) continue;
      if (typeof event.id !== 'string' || event.id === '' || seen.has(event.id)) continue;
      seen.add(event.id);
      const eff = effectiveJudgmentOf(events, event.id);
      if (eff !== null) out.push(eff);
    }
    out.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
  } catch { /* 永不抛 */ }
  return out;
}

/** 判断是否处于未处理矛盾（B6 用；与 findContradictions 的「已处理」判定共用 revisionRecordOf / withdraw/reject 语义）。永不抛。 */
export function inUnresolvedContradiction(events, judgmentId) {
  try {
    if (!Array.isArray(events) || typeof judgmentId !== 'string') return false;
    const byId = new Map();
    for (const e of events) if (isPlainObject(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    const her = events.filter((e) => isPlainObject(e) && isPlainObject(e.source) && e.source.kind === 'her');
    const resolved = (bId, bSeq) => her.some((e) => {
      const seq = Number.isInteger(e.seq) ? e.seq : -Infinity;
      if (!(seq > bSeq)) return false;
      if (revisionRecordOf(e, bId) !== null) return true;
      const refs = Array.isArray(e.refs) ? e.refs : [];
      if (!refs.includes(bId)) return false;
      const tags = Array.isArray(e.tags) ? e.tags : [];
      return e.type === 'judgment' && (tags.includes('stance:withdraw') || tags.includes('stance:reject') || tags.includes('stance:withdrawn') || tags.includes('stance:rejected'));
    });
    for (const b of her) {
      const tags = Array.isArray(b.tags) ? b.tags : [];
      if (!tags.includes('contradicts')) continue;
      const refs = Array.isArray(b.refs) ? b.refs : [];
      const seqB = Number.isInteger(b.seq) ? b.seq : 0;
      if (b.id === judgmentId) {
        for (const aid of refs) if (byId.has(aid) && !resolved(b.id, seqB)) return true;
      } else if (refs.includes(judgmentId)) {
        if (!resolved(b.id, seqB)) return true;
      }
    }
    return false;
  } catch { return false; }
}

/** B6：lastTouchedAt = max(判断自身 ts、指向它的 revise/legacy-review ts、之后任何事件经 refs/evidence_refs/counterevidence_refs 引用它的 ts；不含系统 offer)。
 *  返回毫秒数（判断不存在 → NaN）。永不抛。 */
export function lastTouchedAt(events, judgmentId) {
  try {
    if (!Array.isArray(events) || typeof judgmentId !== 'string') return NaN;
    let maxMs = NaN;
    const msOf = (e) => { const t = Date.parse(typeof e.ts === 'string' ? e.ts : ''); return Number.isFinite(t) ? t : NaN; };
    for (const e of events) {
      if (!isPlainObject(e)) continue;
      if (e.type === 'growth-review-offer') continue; // 系统 offer 不计入触点
      const refs = Array.isArray(e.refs) ? e.refs : [];
      const ev = Array.isArray(e.evidence_refs) ? e.evidence_refs : [];
      const ce = Array.isArray(e.counterevidence_refs) ? e.counterevidence_refs : [];
      if (e.id === judgmentId || refs.includes(judgmentId) || ev.includes(judgmentId) || ce.includes(judgmentId)) {
        const t = msOf(e);
        if (Number.isFinite(t) && (Number.isNaN(maxMs) || t > maxMs)) maxMs = t;
      }
    }
    return maxMs;
  } catch { return NaN; }
}

/** B6：判断是否淡出（now - lastTouchedAt >= fadeDays 且没有未处理 pending/矛盾）。永不抛。 */
export function isFaded(events, judgmentId, opts = {}) {
  try {
    const o = isPlainObject(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : 90;
    const touched = lastTouchedAt(events, judgmentId);
    if (!Number.isFinite(touched)) return false;
    if (nowMs - touched < fadeDays * 86400000) return false;
    const tr = trajectoryFor(events, judgmentId);
    if (tr !== null && tr.pending === true && tr.actions.length > 0) return false;
    if (inUnresolvedContradiction(events, judgmentId)) return false;
    return true;
  } catch { return false; }
}

export function trajectoryFor(events, judgmentId) {
  if (typeof judgmentId !== 'string') return null;
  const problems = [];
  let target = null;
  const rawActions = [];
  const rawOutcomes = [];
  const rawRevisions = [];
  for (const { event, index } of plainEntries(events, problems)) {
    const typeField = readField(event, 'type');
    if (!typeField.ok) { problems.push({ seq: safeSeq(event), why: typeField.why }); continue; }
    const type = typeField.value;
    if (type === 'judgment') {
      const idField = readField(event, 'id');
      if (!idField.ok) { problems.push({ seq: safeSeq(event), why: idField.why }); continue; }
      if (target !== null || idField.value !== judgmentId) continue;
      const seqField = readField(event, 'seq');
      const pseq = seqField.ok ? seqField.value : safeSeq(event);
      if (!seqField.ok) problems.push({ seq: pseq, why: seqField.why });
      else if (!Number.isInteger(pseq)) problems.push({ seq: pseq, why: 'judgment 的 seq 必须是整数' });
      let stance = null;
      const tagsField = readField(event, 'tags');
      if (!tagsField.ok) problems.push({ seq: pseq, why: tagsField.why });
      else { try { stance = stanceOf(tagsField.value); } catch (cause) { problems.push({ seq: pseq, why: `事件属性读取失败：${reasonOf(cause)}` }); } }
      let refs = [];
      const refsField = readField(event, 'refs');
      if (!refsField.ok) problems.push({ seq: pseq, why: refsField.why });
      else { const read = readRefs(refsField.value); refs = read.refs; if (read.why !== null) problems.push({ seq: pseq, why: read.why }); }
      target = { id: judgmentId, seq: pseq, stance, refs };
      continue;
    }
    if (!LINK_TYPES.has(type)) continue;
    const seqField = readField(event, 'seq');
    if (!seqField.ok) { problems.push({ seq: safeSeq(event), why: seqField.why }); continue; }
    const seq = seqField.value;
    if (!Number.isInteger(seq)) { problems.push({ seq, why: `${type} 的 seq 必须是整数` }); continue; }
    const idField = readField(event, 'id');
    if (!idField.ok) { problems.push({ seq, why: idField.why }); continue; }
    if (!nonEmptyString(idField.value)) { problems.push({ seq, why: `${type} 的 id 必须是非空字符串` }); continue; }
    const refsField = readField(event, 'refs');
    if (!refsField.ok) { problems.push({ seq, why: refsField.why }); continue; }
    const read = readRefs(refsField.value);
    if (read.why !== null) { problems.push({ seq, why: read.why }); continue; }
    if (type === 'action-observed') {
      if (read.refs.includes(judgmentId)) rawActions.push({ id: idField.value, seq, refs: read.refs, index });
    } else if (type === 'outcome-observed') {
      rawOutcomes.push({ id: idField.value, seq, refs: read.refs, index });
    } else {
      const rec = revisionRecordOf(event, judgmentId);
      if (rec !== null) rawRevisions.push({ id: idField.value, seq, verdict: rec.verdict, index });
    }
  }
  if (target === null) return null;
  // A4.3：只有指向正确目标类型、且目标 seq 小于连线事件的引用才计入成长证据；坏的/未来/循环引用跳过，不抛。
  const targetSeq = target.seq;
  const orderOk = Number.isInteger(targetSeq);
  const actions = orderOk ? rawActions.filter((a) => targetSeq < a.seq) : [];
  const actionIds = new Set(actions.map((a) => a.id));
  const actionSeq = new Map(actions.map((a) => [a.id, a.seq]));
  const linked = orderOk ? rawOutcomes.filter((o) => (o.refs.includes(judgmentId) && targetSeq < o.seq)
    || o.refs.some((r) => actionIds.has(r) && actionSeq.get(r) < o.seq)) : [];
  const revisions = orderOk ? rawRevisions.filter((r) => targetSeq < r.seq) : [];
  actions.sort(bySeqThenIndex);
  linked.sort(bySeqThenIndex);
  revisions.sort(bySeqThenIndex);
  const pair = ({ id, seq }) => ({ id, seq });
  const revPair = ({ id, seq, verdict }) => ({ id, seq, verdict });
  return {
    judgment: target,
    actions: actions.map(pair),
    outcomes: linked.map(pair),
    revisions: revisions.map(revPair),
    pending: revisions.length === 0 && linked.length === 0,
    problems,
  };
}

export function growthTrajectories(events) {
  const problems = [];
  const judgments = [];
  for (const { event, index } of plainEntries(events, problems)) {
    const typeField = readField(event, 'type');
    if (!typeField.ok) { problems.push({ seq: safeSeq(event), why: typeField.why }); continue; }
    if (typeField.value !== 'judgment') continue;
    const seqField = readField(event, 'seq');
    if (!seqField.ok) { problems.push({ seq: safeSeq(event), why: seqField.why }); continue; }
    const seq = seqField.value;
    if (!Number.isInteger(seq)) { problems.push({ seq, why: 'judgment 的 seq 必须是整数' }); continue; }
    const idField = readField(event, 'id');
    if (!idField.ok) { problems.push({ seq, why: idField.why }); continue; }
    if (!nonEmptyString(idField.value)) { problems.push({ seq, why: 'judgment 的 id 必须是非空字符串' }); continue; }
    judgments.push({ id: idField.value, seq, index });
  }
  judgments.sort(bySeqThenIndex);
  const items = [];
  const keyOf = (p) => `${String(p.seq)}\u0000${String(p.why)}`;
  const seen = new Set(problems.map(keyOf));
  for (const { id } of judgments) {
    const trajectory = trajectoryFor(events, id);
    if (trajectory === null) continue;
    for (const p of trajectory.problems) {
      const key = keyOf(p);
      if (seen.has(key)) continue;
      seen.add(key);
      problems.push(p);
    }
    items.push(trajectory);
  }
  return { items, problems };
}

/** 复盘相关设置默认值（spec-growth-loop-b §4/§7；与 settingsschema day 组一致）。 */
export const REVIEW_DEFAULTS = Object.freeze({
  growthReviewMode: 'day', growthReviewEveryTurns: 8, growthReviewDailyLimit: 1, growthReviewMaxChars: 600,
  growthReviewAfterDays: 7, growthReviewFadeDays: 90, growthReviewCooldownDays: 3, growthReviewMaxItems: 2, growthReviewMaxOffers: 2,
});

function reviewIntClamp(v, def, min, max) { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; }
function reviewEnumClamp(v, def, values) { return values.includes(v) ? v : def; }

/** 从 settings 读出复盘字段（settings.day 优先，其次顶层；缺省/坏值回落默认）。三处呈现共用同一口径。永不抛。 */
export function reviewSettingsOf(settings) {
  try {
    const day = isPlainObject(settings) && isPlainObject(settings.day) ? settings.day : (isPlainObject(settings) ? settings : {});
    const get = (k) => (day[k] !== undefined ? day[k] : (isPlainObject(settings) ? settings[k] : undefined));
    return {
      mode: reviewEnumClamp(get('growthReviewMode'), REVIEW_DEFAULTS.growthReviewMode, ['off', 'day', 'turn']),
      everyTurns: reviewIntClamp(get('growthReviewEveryTurns'), REVIEW_DEFAULTS.growthReviewEveryTurns, 1, 50),
      dailyLimit: reviewIntClamp(get('growthReviewDailyLimit'), REVIEW_DEFAULTS.growthReviewDailyLimit, 1, 5),
      maxChars: reviewIntClamp(get('growthReviewMaxChars'), REVIEW_DEFAULTS.growthReviewMaxChars, 200, 2000),
      afterDays: reviewIntClamp(get('growthReviewAfterDays'), REVIEW_DEFAULTS.growthReviewAfterDays, 3, 30),
      fadeDays: reviewIntClamp(get('growthReviewFadeDays'), REVIEW_DEFAULTS.growthReviewFadeDays, 30, 365),
      cooldownDays: reviewIntClamp(get('growthReviewCooldownDays'), REVIEW_DEFAULTS.growthReviewCooldownDays, 1, 30),
      maxItems: reviewIntClamp(get('growthReviewMaxItems'), REVIEW_DEFAULTS.growthReviewMaxItems, 1, 3),
      maxOffers: reviewIntClamp(get('growthReviewMaxOffers'), REVIEW_DEFAULTS.growthReviewMaxOffers, 1, 5),
    };
  } catch { return { ...REVIEW_DEFAULTS, mode: 'day' }; }
}
