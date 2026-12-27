/**
 * 第 2 层 · 成长闭环 B：有预算的证据化复审与淡出（只读派生，纯函数，永不抛、不写盘、不触模型、不读时钟）。
 * - effective currentness（B2）在 growth.js 的 effectiveJudgments / latestReviewOf；
 * - 本模块派生四类候选（B1）、跨轮 offer 状态与节奏（B3）、复盘卡呈现与预算（B4）、成本统计（B5）、淡出/排序/相关性（B6）。
 * - offer 事件（growth-review-offer，source=system）只由 review scheduler 写（经 capture.writeGrowthReviewOffer），
 *   本模块只派生「该写什么」，绝不把它当成她的话/判断/证据，也绝不读它当前行判断/自述/材料。
 * 纯函数：不改入参；坏输入一律空/空数组，永不抛。
 */

import { effectiveJudgmentOf, effectiveJudgments, latestReviewOf, trajectoryFor, lastTouchedAt, isFaded, reviewSettingsOf, REVIEW_DEFAULTS } from './growth.js';
export { reviewSettingsOf, REVIEW_DEFAULTS } from './growth.js';
import { findMissedTeachings, findContradictions } from './growthloop.js';
import { openItems } from './relation.js';
import { estimateTokens } from './injectbudget.js';
import { envelopeView } from './continuity.js';

export const OFFER_TYPE = 'growth-review-offer';
export const OFFER_TAG = 'growth-review-offer';
export const OFFER_KEY_PREFIX = 'growth-review-offer:';
export const OFFER_CARD_PREFIX = 'growth-review-card:';

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isArr = (v) => { try { return Array.isArray(v); } catch { return false; } };
const str = (v) => (typeof v === 'string' ? v : '');
const msOf = (e) => { const t = Date.parse(str(e && e.ts)); return Number.isFinite(t) ? t : NaN; };
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const tagsOf = (e) => { try { return isArr(e.tags) ? e.tags : []; } catch { return []; } };
const sourceKind = (e) => { try { return isObj(e.source) ? e.source.kind : undefined; } catch { return undefined; } };
const flat = (text) => str(text).replace(/\s+/g, ' ').trim();
const DAY_MS = 86400000;

/** 本地自然日 'YYYY-MM-DD'（Intl en-CA 直接给 YYYY-MM-DD；时区坏回落 UTC）。永不抛。 */
export function localDayOf(nowMs, timeZone) {
  try {
    const tz = typeof timeZone === 'string' && timeZone.trim() !== '' ? timeZone : 'UTC';
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs)); }
    catch { return new Date(nowMs).toISOString().slice(0, 10); }
  } catch { return new Date(nowMs).toISOString().slice(0, 10); }
}

/** 引用事件正文：her 自己的话原样（仅折行）；非 her 走注入信封（外部指令降级），拿不到信封/空正文 → null（fail-closed）。永不抛。 */
function quoteOf(events, event) {
  try {
    if (!isObj(event)) return null;
    if (sourceKind(event) === 'her') {
      const body = typeof event.body === 'string' ? flat(event.body) : '';
      return body === '' ? null : body;
    }
    const seq = event.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) return null;
    const view = envelopeView(events, { seq });
    if (!view || view.ok !== true || !isObj(view.envelope) || typeof view.envelope.text !== 'string' || view.envelope.text === '') return null;
    return flat(view.envelope.text);
  } catch { return null; }
}

/** 事件是否是 offer（只认系统 offer 事件）。永不抛。 */
export function isOfferEvent(e) {
  try { return isObj(e) && e.type === OFFER_TYPE && sourceKind(e) === 'system'; } catch { return false; }
}

/** C 阶段复用 offer 事件记「已展示」：key 以 `integration:` 开头（card 以 `integration-card:` 开头）。
 *  它们不算 B 的复盘卡：B 的卡数/冷却/turn 节奏/成本统计/轨迹让位口径都排除它们（B 语义不回退）。 */
export const INTEGRATION_OFFER_KEY_PREFIX = 'integration:';
export function isIntegrationOffer(e) {
  try {
    if (!isOfferEvent(e)) return false;
    const key = offerKeyOf(e);
    return typeof key === 'string' && key.startsWith(INTEGRATION_OFFER_KEY_PREFIX);
  } catch { return false; }
}

function byIdMap(events) {
  const m = new Map();
  try { for (const e of events) if (isObj(e) && typeof e.id === 'string' && e.id !== '' && !m.has(e.id)) m.set(e.id, e); } catch { /* ignore */ }
  return m;
}

/** offer 事件里的候选 key（tag growth-review-offer:<key>）；没有 → null。 */
function offerKeyOf(e) {
  for (const t of tagsOf(e)) if (typeof t === 'string' && t.startsWith(OFFER_KEY_PREFIX)) return t.slice(OFFER_KEY_PREFIX.length);
  return null;
}

/** 指向 judgmentId 的、晚于某时刻的新材料（refs/evidence_refs/counterevidence_refs 引用它的非 offer 事件），最多 max 条。永不抛。 */
function newMaterialOf(events, judgmentId, afterMs, max = 2) {
  const out = [];
  try {
    const byId = byIdMap(events);
    for (const e of events) {
      if (out.length >= max) break;
      if (!isObj(e) || isOfferEvent(e) || e.id === judgmentId) continue;
      const t = msOf(e);
      if (!Number.isFinite(t) || t <= afterMs) continue;
      const refs = isArr(e.refs) ? e.refs : [];
      const ev = isArr(e.evidence_refs) ? e.evidence_refs : [];
      const ce = isArr(e.counterevidence_refs) ? e.counterevidence_refs : [];
      if (!refs.includes(judgmentId) && !ev.includes(judgmentId) && !ce.includes(judgmentId)) continue;
      const text = quoteOf(events, e);
      if (text === null) continue;
      out.push({ id: e.id, text });
    }
  } catch { /* ignore */ }
  return out;
}

/** 判断的「最近复审时间」：latestReviewOf 的 ts；没有 → 判断自身 ts。永不抛。 */
function reviewAnchorMs(events, judgmentId, judgmentTs) {
  try {
    const r = latestReviewOf(events, judgmentId);
    if (r !== null) { const t = Date.parse(str(r.ts)); if (Number.isFinite(t)) return t; }
  } catch { /* ignore */ }
  const t = Date.parse(str(judgmentTs));
  return Number.isFinite(t) ? t : 0;
}

/** B1：四类候选（到期回看 / 待补后果 / 矛盾 / 教了没记），全部从账本只读派生，不造新判断。
 *  返回数组，每条 { key, kind, label, refs, block }；block 为完整展示文本（不截断），随账本变化。永不抛。 */
/** 单侧判断的材料上下文（原文由调用方取；这里给依据/反证/不确定），供矛盾双方与待补/到期复用。永不抛。 */
function sideOf(events, byId, judgmentEvent) {
  try {
    const evidence = (isArr(judgmentEvent && judgmentEvent.evidence_refs) ? judgmentEvent.evidence_refs : [])
      .map((id) => byId.get(id)).filter((e) => isObj(e) && !isOfferEvent(e)).map((e) => quoteOf(events, e)).filter((x) => x !== null);
    const counter = (isArr(judgmentEvent && judgmentEvent.counterevidence_refs) ? judgmentEvent.counterevidence_refs : [])
      .map((id) => byId.get(id)).filter((e) => isObj(e) && !isOfferEvent(e)).map((e) => quoteOf(events, e)).filter((x) => x !== null);
    const tags = tagsOf(judgmentEvent);
    const uncertainty = (tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length);
    return { evidence, counter, uncertainty };
  } catch { return { evidence: [], counter: [], uncertainty: '' }; }
}

/** 现行表述（B2/B3）：refined → revise 的现行 body；否则沿用原判断原文（经 quoteOf）。永不抛。 */
function effectiveTextOf(events, event, id) {
  try {
    const eff = effectiveJudgmentOf(events, id);
    if (eff !== null && typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '') return flat(eff.effectiveBody);
  } catch { /* 回落原文 */ }
  return quoteOf(events, event);
}

export function reviewCandidates(events, opts = {}) {
  const out = [];
  try {
    if (!isArr(events)) return out;
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const afterDays = Number.isFinite(o.afterDays) && o.afterDays > 0 ? o.afterDays : REVIEW_DEFAULTS.growthReviewAfterDays;
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : REVIEW_DEFAULTS.growthReviewFadeDays;
    const byId = byIdMap(events);
    const effs = effectiveJudgments(events);
    const seen = new Set();
    const seg = (parts) => parts.filter((x) => x !== '').join('；');
    const push = (c) => { if (c && typeof c.key === 'string' && !seen.has(c.key)) { seen.add(c.key); out.push(c); } };

    // 全局优先级（B6）：矛盾 → 待补后果 → 到期回看 → 教了没记（missed 不属于 presentGrowth 的排序档，放最后）。
    // 同一 judgment 若已被矛盾块覆盖，不再在待补/到期里重复占位（B4「不重复」）。
    const conflictCovered = new Set();
    // 1) 矛盾（未处理的一对判断）：优先摆出来；双方各带现行原文、依据/反证/不确定、之后的新材料（有则显示，不截断）。
    for (const c of findContradictions(events)) {
      const a = byId.get(c.a); const b = byId.get(c.b);
      const aText = a ? effectiveTextOf(events, a, c.a) : null;
      const bText = b ? effectiveTextOf(events, b, c.b) : null;
      if (aText === null || bText === null) continue;
      const aSide = sideOf(events, byId, a);
      const bSide = sideOf(events, byId, b);
      // 每方「之后的新材料」：anchor=最近复审或判断 ts，最多 2 条；排除另一方（矛盾本体已摆）与该方已展示的依据/反证 id。
      const shownIdsOf = (jEvt) => new Set([
        ...(isArr(jEvt && jEvt.evidence_refs) ? jEvt.evidence_refs : []),
        ...(isArr(jEvt && jEvt.counterevidence_refs) ? jEvt.counterevidence_refs : []),
      ]);
      const aShown = shownIdsOf(a); const bShown = shownIdsOf(b);
      const aMaterials = newMaterialOf(events, c.a, reviewAnchorMs(events, c.a, a && a.ts), 2)
        .filter((m) => m.id !== c.b && !aShown.has(m.id));
      const bMaterials = newMaterialOf(events, c.b, reviewAnchorMs(events, c.b, b && b.ts), 2)
        .filter((m) => m.id !== c.a && !bShown.has(m.id));
      const sideText = (label, text, id, side, materials) => {
        const parts = [`${label}「${text}」（${id}）`];
        if (side.evidence.length > 0) parts.push(`依据：${side.evidence.map((x) => `「${x}」`).join('、')}`);
        if (side.counter.length > 0) parts.push(`反证：${side.counter.map((x) => `「${x}」`).join('、')}`);
        if (side.uncertainty !== '') parts.push(`不确定：${side.uncertainty}`);
        if (materials.length > 0) parts.push(`之后：「${materials.map((x) => x.text).join('」「')}」`);
        return parts.join('；');
      };
      const block = `矛盾：${sideText('旧', aText, c.a, aSide, aMaterials)} ↔ ${sideText('新', bText, c.b, bSide, bMaterials)}。现在哪边还算数？要记就用 perch_remember 重新表态或用 kind=revise（verdict）指回其中一条。`;
      push({ key: `conflict:${c.b}:${c.a}`, kind: 'conflict', label: '矛盾', refs: [c.a, c.b], block });
      conflictCovered.add(c.a); conflictCovered.add(c.b);
    }

    // 2/3) 待补后果 与 到期回看：分桶收集，保证全局先 pending 后 due（预算紧时不会先放 due 挤掉 pending）。
    //      只对现行判断（refuted 已被 effectiveJudgments 标 current=false 排除）。
    const pendingBucket = [];
    const dueBucket = [];
    for (const eff of effs) {
      if (eff.current !== true) continue;
      const jid = eff.id;
      if (conflictCovered.has(jid)) continue;
      if (isFaded(events, jid, { nowMs, fadeDays })) continue;
      const anchor = reviewAnchorMs(events, jid, eff.ts);
      const tr = trajectoryFor(events, jid);
      const hasPending = tr !== null && tr.pending === true && tr.actions.length > 0;
      const hasOutcomeOrRevision = tr !== null && (tr.outcomes.length + tr.revisions.length) > 0;
      const evidence = eff.evidence_refs.map((id) => byId.get(id)).filter((e) => isObj(e) && !isOfferEvent(e)).map((e) => quoteOf(events, e)).filter((x) => x !== null);
      const counter = eff.counterevidence_refs.map((id) => byId.get(id)).filter((e) => isObj(e) && !isOfferEvent(e)).map((e) => quoteOf(events, e)).filter((x) => x !== null);
      const tags = tagsOf(eff.event);
      const uncertainty = (tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length);
      // B2 现行性：refined 用 revise 的现行表述（eff.effectiveBody），不用修订前旧文。
      const body = (typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '' ? flat(eff.effectiveBody) : '') || (quoteOf(events, eff.event) ?? '');
      if (hasPending && !hasOutcomeOrRevision) {
        const acts = tr.actions.slice(-1).map((a) => byId.get(a.id)).filter(isObj).map((e) => quoteOf(events, e)).filter((x) => x !== null);
        const shownIds = new Set(tr.actions.map((a) => a.id));
        const materials = newMaterialOf(events, jid, anchor, 2).filter((m) => !shownIds.has(m.id));
        const parts = [`待补后果：判断「${body}」（${jid}）有行动还没后果`];
        if (evidence.length > 0) parts.push(`依据：${evidence.map((x) => `「${x}」`).join('、')}`);
        if (counter.length > 0) parts.push(`反证：${counter.map((x) => `「${x}」`).join('、')}`);
        if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
        if (acts.length > 0) parts.push(`做过：「${acts.join('」「')}」`);
        if (materials.length > 0) parts.push(`之后：「${materials.map((x) => x.text).join('」「')}」`);
        parts.push('后来怎么样还没记；现在怎么看？想起来了用 outcome-observed 补一笔。');
        pendingBucket.push({ key: `pending:${jid}`, kind: 'pending', label: '待补后果', refs: [jid], block: seg(parts) });
        continue;
      }
      // 到期回看：距最近复审超过 afterDays（或从未复审且判断已满 afterDays）。
      const daysSince = Math.floor((nowMs - anchor) / DAY_MS);
      const due = daysSince >= afterDays;
      if (due) {
        const why = Number.isFinite(anchor) && latestReviewOf(events, jid) !== null ? `距上次复审 ${daysSince} 天` : '还没回头复审过';
        const materials = newMaterialOf(events, jid, anchor, 2);
        const parts = [`到期回看：${why}。判断「${body}」（${jid}）`];
        if (evidence.length > 0) parts.push(`依据：${evidence.map((x) => `「${x}」`).join('、')}`);
        if (counter.length > 0) parts.push(`反证：${counter.map((x) => `「${x}」`).join('、')}`);
        if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
        if (materials.length > 0) parts.push(`之后：「${materials.map((x) => x.text).join('」「')}」`);
        parts.push('现在怎么看？要记就用 perch_remember 写 revise（verdict=confirmed/refined/refuted）指回这条判断。');
        dueBucket.push({ key: `due:${jid}`, kind: 'due', label: '到期回看', refs: [jid], block: seg(parts) });
      }
    }
    for (const c of pendingBucket) push(c);
    for (const c of dueBucket) push(c);

    // 4) 教了没记（最低优先级：不参与 presentGrowth 的 4 档排序；B1 列第四类）。
    for (const m of findMissedTeachings(events, { nowMs })) {
      const parts = [`教了没记：「${flat(m.ownerText)}」（${m.ownerId}），你当时回「${flat(m.replyText)}」`];
      parts.push('认不认、怎么认由你自己定；该记的现在用 perch_remember 补记（refs 填主人原话编号）。');
      push({ key: `missed:${m.ownerId}`, kind: 'missed', label: '教了没记', refs: [m.ownerId], block: seg(parts) });
    }
  } catch { /* 永不抛 */ }
  return out;
}

/** B3：候选的 offer 历史（次数、最近一次 ts）。afterMs 之后（含）的 offer 才计入「本轮提醒次数」（她写 revise 后计数重置）。永不抛。 */
export function offerHistoryOf(events, key, afterMs = 0) {
  let count = 0; let lastTs = null; let lastMs = -Infinity;
  try {
    for (const e of events) {
      if (!isOfferEvent(e) || offerKeyOf(e) !== key) continue;
      const t = msOf(e);
      if (Number.isFinite(t) && t >= afterMs) count += 1;
      if (Number.isFinite(t) && t > lastMs) { lastMs = t; lastTs = e.ts; }
    }
  } catch { /* ignore */ }
  return { count, lastTs };
}

/** 候选的计数重置点（毫秒）：due/pending/conflict 用「最近触点」= 判断自身 / 指向它的 revise / 任何经 refs·evidence_refs·counterevidence_refs 引用它的事件（不含系统 offer）。
 *  新的证据/引用/修订会把触点推后，offer 计数从该点重算——达到 maxOffers 后出现新证据恢复提醒资格；missed 用 0。永不抛。 */
function candidateResetMs(events, candidate) {
  try {
    if (candidate.kind === 'missed') return 0;
    let maxMs = -Infinity;
    for (const jid of (isArr(candidate.refs) ? candidate.refs : [])) {
      const t = lastTouchedAt(events, jid);
      if (Number.isFinite(t) && t > maxMs) maxMs = t;
    }
    return Number.isFinite(maxMs) ? maxMs : 0;
  } catch { return 0; }
}

/** 复盘卡整卡文本的唯一拼装口径（含标题 / 「- 」前缀 / 换行）：renderReviewCard 与 growthReviewStats 共用，保证成本与渲染同源。永不抛。 */
export function reviewCardTextOf(blocks) {
  try {
    if (!isArr(blocks) || blocks.length === 0) return '';
    const lines = [];
    for (const b of blocks) if (typeof b === 'string') lines.push(`- ${b}`);
    if (lines.length === 0) return '';
    return '## 成长回看\n' + lines.join('\n');
  } catch { return ''; }
}

function charLen(text) { try { return Array.from(String(text)).length; } catch { return 0; } }

/** B4：按优先级整块加入候选，加到超 maxChars 就整条丢掉、试下一条；单条自身超预算不展示；一条放不下返回空。
 *  返回 { text, accepted }（accepted 为被选中候选数组）。永不抛。 */
export function renderReviewCard(candidates, settings, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const s = reviewSettingsOf(settings);
    const maxChars = Number.isFinite(o.maxChars) && o.maxChars > 0 ? o.maxChars : s.maxChars;
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : s.maxItems;
    if (!isArr(candidates) || candidates.length === 0) return { text: '', accepted: [] };
    const accepted = [];
    const blocks = [];
    for (const c of candidates) {
      if (accepted.length >= maxItems) break;
      if (!isObj(c) || typeof c.block !== 'string') continue;
      // 用同一拼装口径算「加入这一条后的整卡长度」；整条放不下就丢这一条、再试下一条（不截断）。
      const nextText = reviewCardTextOf([...blocks, c.block]);
      if (charLen(nextText) > maxChars) continue;
      blocks.push(c.block);
      accepted.push(c);
    }
    if (accepted.length === 0) return { text: '', accepted: [] };
    return { text: reviewCardTextOf(blocks), accepted };
  } catch { return { text: '', accepted: [] }; }
}

/** B3：本轮是否该出新卡 + 该给哪些候选（节奏、冷却、maxOffers、去重、日上限、turn 门槛）。
 *  返回 { text, offers }；offers 为要落盘的 offer 描述（key/refs/body/cardId）。永不抛。 */
export function scheduleReview(events, settings, opts = {}) {
  try {
    if (!isArr(events)) return { text: '', offers: [] };
    const o = isObj(opts) ? opts : {};
    const s = reviewSettingsOf(settings);
    if (s.mode === 'off') return { text: '', offers: [] };
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    const byId = byIdMap(events);
    // 已有 offer（系统提醒状态）；排除 C 的整合回看 offer，避免占 B 的日上限/节奏。
    const offerEvents = events.filter((e) => isOfferEvent(e) && !isIntegrationOffer(e));
    const offersToday = offerEvents.filter((e) => localDayOf(msOf(e), timeZone) === today);
    const cardsToday = new Set(offersToday.map((e) => { const t = tagsOf(e).find((x) => typeof x === 'string' && x.startsWith(OFFER_CARD_PREFIX)); return t || e.id; })).size;
    if (cardsToday >= s.dailyLimit) return { text: '', offers: [] };
    // turn 模式：距上次 offer 之后要有 everyTurns 条新的非她 utterance。
    if (s.mode === 'turn') {
      let lastOfferMs = -Infinity;
      for (const e of offerEvents) { const t = msOf(e); if (Number.isFinite(t) && t > lastOfferMs) lastOfferMs = t; }
      if (Number.isFinite(lastOfferMs)) {
        let nonHer = 0;
        for (const e of events) {
          if (!isObj(e) || isOfferEvent(e)) continue;
          const t = msOf(e);
          if (!Number.isFinite(t) || t <= lastOfferMs) continue;
          const kind = sourceKind(e);
          if ((e.type === 'utterance' || e.type === 'see') && kind !== 'her' && kind !== undefined) nonHer += 1;
        }
        if (nonHer < s.everyTurns) return { text: '', offers: [] };
      }
    }
    // 候选池 + 冷却 / 次数 / 去重过滤。
    const candidates = reviewCandidates(events, { nowMs, afterDays: s.afterDays, fadeDays: s.fadeDays });
    const eligible = [];
    for (const c of candidates) {
      if (c.kind === 'conflict' && (isFaded(events, c.refs[0], { nowMs, fadeDays: s.fadeDays }) || isFaded(events, c.refs[1], { nowMs, fadeDays: s.fadeDays }))) continue;
      const resetMs = candidateResetMs(events, c);
      const hist = offerHistoryOf(events, c.key, resetMs);
      if (hist.count >= s.maxOffers) continue;
      if (hist.lastTs !== null) {
        const lastMs = Date.parse(str(hist.lastTs));
        if (Number.isFinite(lastMs) && nowMs - lastMs < s.cooldownDays * DAY_MS) continue;
      }
      if (offersToday.some((e) => offerKeyOf(e) === c.key)) continue;
      eligible.push(c);
    }
    const { text, accepted } = renderReviewCard(eligible, settings, { maxChars: s.maxChars, maxItems: s.maxItems });
    if (text === '' || accepted.length === 0) return { text: '', offers: [] };
    const cardId = `review-card:${today}:${cardsToday}`;
    const offers = accepted.map((c) => ({ key: c.key, refs: c.refs, body: c.block, cardId, day: today }));
    return { text, offers };
  } catch { return { text: '', offers: [] }; }
}

/** B5：今日复盘成本与最近提醒，只从 offer 事件对账（不读用户内容回显）。
 *  chars / tokens 按整卡文本（标题 + 「- 」+ 换行），用 reviewCardTextOf 与 renderReviewCard 同源；
 *  同一 cardId 的 offer 合并成一张卡再计，不按条重复累加。
 *  返回 { ok, today, cards, candidates, chars, tokens, lastOfferTs, mode, maxChars, dailyLimit, budgetChars, remainingCards, remainingChars, remainingCardChars }。永不抛。 */
export function growthReviewStats(events, opts = {}) {
  const out = {
    ok: true, today: null, cards: 0, candidates: 0, chars: 0, tokens: 0, lastOfferTs: null, mode: null,
    maxChars: 0, dailyLimit: 0, budgetChars: 0, remainingCards: 0, remainingChars: 0, remainingCardChars: 0,
  };
  try {
    if (!isArr(events)) return out;
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    out.today = today;
    const s = reviewSettingsOf(o.settings);
    out.mode = s.mode;
    out.maxChars = s.maxChars;
    out.dailyLimit = s.dailyLimit;
    out.budgetChars = s.dailyLimit * s.maxChars;
    // 按 cardId（tag growth-review-card:<id>）把同卡候选聚成整卡文本，再按整卡计 chars / tokens。
    const groups = new Map();
    const order = [];
    let lastCardKey = null;
    let lastMs = -Infinity;
    for (const e of events) {
      if (!isOfferEvent(e) || isIntegrationOffer(e)) continue;
      const t = msOf(e);
      if (!Number.isFinite(t)) continue;
      if (localDayOf(t, timeZone) !== today) continue;
      out.candidates += 1;
      const cardTag = tagsOf(e).find((x) => typeof x === 'string' && x.startsWith(OFFER_CARD_PREFIX));
      const key = cardTag || `offer:${typeof e.id === 'string' ? e.id : String(out.candidates)}`;
      if (!groups.has(key)) { groups.set(key, []); order.push(key); }
      groups.get(key).push(typeof e.body === 'string' ? e.body : '');
      if (t > lastMs) { lastMs = t; out.lastOfferTs = e.ts; lastCardKey = key; }
    }
    out.cards = groups.size;
    const cardChars = new Map();
    for (const key of order) {
      const text = reviewCardTextOf(groups.get(key));
      const n = charLen(text);
      cardChars.set(key, n);
      out.chars += n;
      out.tokens += estimateTokens(text);
    }
    out.remainingCards = Math.max(0, s.dailyLimit - out.cards);
    out.remainingChars = Math.max(0, out.budgetChars - out.chars);
    out.remainingCardChars = Math.max(0, s.maxChars - (lastCardKey === null ? 0 : (cardChars.get(lastCardKey) || 0)));
  } catch { /* ignore */ }
  return out;
}

/** 第 2 层动态上下文入口（order 132 perch:growth-nudge 复用）：返回 { text, offers }，由挂载层写 offer。
 *  参数：visible（可信 reader 过滤后事件）、opts { now, settings, timeZone }。永不抛。 */
export function presentGrowthReview(visible, opts = {}) {
  try {
    if (!isArr(visible)) return { text: '', offers: [] };
    const o = isObj(opts) ? opts : {};
    const settings = o.settings;
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : undefined;
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    return scheduleReview(visible, settings, { nowMs: now, timeZone });
  } catch { return { text: '', offers: [] }; }
}

export default { OFFER_TYPE, OFFER_TAG, REVIEW_DEFAULTS, reviewSettingsOf, localDayOf, isOfferEvent, isIntegrationOffer, lastTouchedAt, isFaded, reviewCandidates, offerHistoryOf, reviewCardTextOf, renderReviewCard, scheduleReview, growthReviewStats, presentGrowthReview };
