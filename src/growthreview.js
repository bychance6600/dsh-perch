/**
 * 第 2 层 · 成长闭环 B：有预算的证据化复审与淡出（只读派生，纯函数，永不抛、不写盘、不触模型、不读时钟）。
 * - effective currentness（B2）在 growth.js 的 effectiveJudgments / latestReviewOf；
 * - 本模块派生四类候选（B1）、跨轮 offer 状态与节奏（B3）、复盘卡呈现与预算（B4）、成本统计（B5）、淡出/排序/相关性（B6）。
 * - offer 事件（growth-review-offer，source=system）只由 review scheduler 写（经 capture.writeGrowthReviewOffer），
 *   本模块只派生「该写什么」，绝不把它当成她的话/判断/证据，也绝不读它当前行判断/自述/材料。
 * 纯函数：不改入参；坏输入一律空/空数组，永不抛。
 */

import { effectiveJudgmentOf, effectiveJudgments, latestReviewOf, trajectoryFor, lastTouchedAt, isFaded, reviewSettingsOf, REVIEW_DEFAULTS, scopeOfJudgment } from './growth.js';
export { reviewSettingsOf, REVIEW_DEFAULTS } from './growth.js';
import { findMissedTeachings, findContradictions } from './growthloop.js';
import { openItems } from './relation.js';
import { estimateTokens } from './injectbudget.js';
import { envelopeView } from './continuity.js';
import { willState, isHerExpression } from './will.js';
import { relationState, INTERACTION_TYPES, personOf } from './interact.js';
import { HARD_STOPS } from './contactgate.js';
import { REPAIR_FOLLOWUP_TAG, REPAIR_STOP_TAG } from './repairnotes.js';
import { evidenceTextOf, materialTextOf } from './evidenceorigin.js';
import { deletionClosure } from './affectpresent.js';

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


/** P5-A：单条现行判断的「结果回看」候选（只读派生）。
 *  - 只用 trajectoryFor 已按顺序/引用规则连上的 outcome-observed；
 *  - 只认晚于最近规范修订/复审（latestReviewOf；无则判断自身）的 outcome；
 *  - 同一 outcome id 去重，只取最近一条独立结果；无可见原文 → null（fail-closed）；
 *  - 不写 verdict/不替她决定是否修订，开放问题+出处由 block 呈现。永不抛。 */
export function outcomeReviewCandidateOf(events, byId, eff, tr, body, opts = {}) {
  try {
    if (!isObj(eff) || typeof eff.id !== 'string' || eff.id === '' || !isObj(tr) || !isArr(tr.outcomes)) return null;
    const jid = eff.id;
    const bodyText = flat(body);
    if (bodyText === '') return null;
    const o = isObj(opts) ? opts : {};
    const review = typeof o.latestReview === 'function' ? o.latestReview(jid) : latestReviewOf(events, jid);
    // fail-closed：现行性已有规范修订（revisionId）但拿不到可用的最近复审锚点（如 revise 缺整数 seq/坏时间）时，
    // 不能把旧 outcome 接到新正文上，宁可不生成结果回看候选。
    if (review === null && eff.revisionId !== null && eff.revisionId !== undefined && eff.revisionId !== '') return null;
    const quote = typeof o.quote === 'function' ? o.quote : (e) => quoteOf(events, e);
    let anchorMs = msOf(eff.event);
    let reviewSeq = null;
    if (review !== null) {
      const rEv = byId.get(review.id);
      const rMs = rEv ? msOf(rEv) : Date.parse(str(review.ts));
      if (Number.isFinite(rMs)) anchorMs = rMs;
      if (Number.isInteger(review.seq)) reviewSeq = review.seq;
    }
    if (!Number.isFinite(anchorMs)) return null;
    // 同一 outcome event id 去重（保留最后出现的那条），再按 seq 取最近一条。
    const latestSeqById = new Map();
    for (const o of tr.outcomes) {
      if (!isObj(o) || typeof o.id !== 'string' || o.id === '' || !Number.isInteger(o.seq)) continue;
      const prev = latestSeqById.get(o.id);
      if (prev === undefined || o.seq > prev) latestSeqById.set(o.id, o.seq);
    }
    let chosen = null;
    for (const [oid, oseq] of latestSeqById) {
      const oEv = byId.get(oid);
      if (!isObj(oEv) || oEv.type !== 'outcome-observed' || isOfferEvent(oEv)) continue;
      if (reviewSeq !== null && !(oseq > reviewSeq)) continue;
      if (Number.isInteger(eff.seq) && !(oseq > eff.seq)) continue;
      const oMs = msOf(oEv);
      if (!Number.isFinite(oMs) || !(oMs > anchorMs)) continue;
      const oText = quote(oEv);
      if (oText === null) continue;
      if (chosen === null || oseq > chosen.seq) chosen = { id: oid, seq: oseq, event: oEv, ms: oMs, text: oText };
    }
    if (chosen === null) return null;
    // 做过什么：轨迹里在结果之前、可见且有原文的行动；结果直接引用的优先。
    const actions = [];
    const actSeen = new Set();
    for (const a of (isArr(tr.actions) ? tr.actions : [])) {
      if (!isObj(a) || typeof a.id !== 'string' || !Number.isInteger(a.seq)) continue;
      if (!(a.seq > eff.seq) || !(a.seq < chosen.seq)) continue;
      if (actSeen.has(a.id)) continue;
      const aEv = byId.get(a.id);
      if (!isObj(aEv) || aEv.type !== 'action-observed' || isOfferEvent(aEv)) continue;
      const aText = quote(aEv);
      if (aText === null) continue;
      actSeen.add(a.id);
      actions.push({ id: a.id, text: aText, date: dateOf(aEv.ts) });
    }
    const outRefs = isArr(chosen.event.refs) ? chosen.event.refs : [];
    const linkedActs = actions.filter((a) => outRefs.includes(a.id));
    const shownActs = linkedActs.length > 0 ? linkedActs : actions;
    // P5-B：用有效范围（最近规范修订的 scope，覆盖原判断；无 scope 修订继承），没有则明确未限定。
    const scope = typeof eff.effectiveScope === 'string' ? eff.effectiveScope : scopeOfJudgment(eff.event);
    const jDate = dateOf(eff.event && eff.event.ts);
    const oDate = dateOf(chosen.event.ts);
    const parts = [`结果回看：判断「${bodyText}」（${jid}，${jDate}）`];
    parts.push(`范围：${scope !== '' ? scope : '未限定，是否推广由她判断'}`);
    if (shownActs.length > 0) parts.push(`做过：${shownActs.map((a) => `「${a.text}」（${a.id}，${a.date}）`).join('、')}`);
    else parts.push('做过：未记具体行动');
    parts.push(`结果：「${chosen.text}」（${chosen.id}，${oDate}）`);
    const provenance = [`判断 ${jid}（${jDate}）`, ...shownActs.map((a) => `行动 ${a.id}（${a.date}）`), `结果 ${chosen.id}（${oDate}）`];
    parts.push(`出处：${provenance.join('、')}`);
    parts.push('现在怎么看？这次结果对这条判断意味着什么、要不要调整范围或保持原样，由你判断；想改就自己用 perch_remember 写 revise 指回这条判断，不改也可以。');
    return { key: `outcome:${jid}:${chosen.id}`, kind: 'outcome', label: '结果回看', refs: [jid, chosen.id], block: parts.filter((x) => x !== '').join('；') };
  } catch { return null; }
}

/** B1：四类候选（到期回看 / 待补后果 / 矛盾 / 教了没记），全部从账本只读派生，不造新判断。
/** P5-C：她本人写下的 will 形状事件（her、type、整数 seq、非空 id、字符串 refs）才用于回看派生。永不抛。 */
function validHerWillEventForReview(e) {
  try {
    if (!isObj(e) || sourceKind(e) !== 'her') return false;
    if (typeof e.type !== 'string' || typeof e.id !== 'string' || e.id === '') return false;
    if (!Number.isInteger(e.seq) || !isArr(e.refs)) return false;
    for (let i = 0; i < e.refs.length; i += 1) if (typeof e.refs[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

const SELF_LOCKED_STATUSES = new Set(['withdrawn', 'ended', 'abandoned', 'suspended', 'paused']);

/** P5-C 兴趣回看候选（数组版与索引版共用）：开放兴趣 + 之后她本人明确指回该兴趣的 interest-revisited。
 *  key=interest-review:<interestId>，同一兴趣只一条；缺原文/坏时间/暂停/结束/非 her 一律省略。永不抛。 */
export function interestReviewCandidatesOf(byId, items, willEvents, opts = {}) {
  const out = [];
  try {
    const o = isObj(opts) ? opts : {};
    const faded = typeof o.isFaded === 'function' ? o.isFaded : () => false;
    if (!isArr(items) || !isArr(willEvents) || !(byId instanceof Map)) return out;
    const revsByItem = new Map();
    const posByEvent = new Map();
    for (let i = 0; i < willEvents.length; i += 1) {
      let e;
      try { e = willEvents[i]; } catch { continue; }
      if (!validHerWillEventForReview(e)) continue;
      if (!posByEvent.has(e)) posByEvent.set(e, i);
      if (e.type !== 'interest-revisited') continue;
      for (const ref of e.refs) {
        if (typeof ref !== 'string' || ref === '') continue;
        let list = revsByItem.get(ref);
        if (list === undefined) { list = []; revsByItem.set(ref, list); }
        list.push({ event: e, seq: e.seq, pos: i });
      }
    }
    for (const item of items) {
      try {
        if (!isObj(item) || item.kind !== 'interest' || item.status !== 'open') continue;
        if (typeof item.id !== 'string' || item.id === '' || !Number.isInteger(item.seq)) continue;
        if (faded(item.id)) continue;
        const creation = byId.get(item.id);
        if (!isObj(creation) || sourceKind(creation) !== 'her' || creation.type !== 'interest-noted') continue;
        const cText = flat(creation.body);
        if (cText === '' || !Number.isFinite(msOf(creation))) continue;
        const creationPos = posByEvent.has(creation) ? posByEvent.get(creation) : -1;
        let latest = null;
        for (const r of (revsByItem.get(item.id) || [])) {
          if (r.seq < item.seq) continue;
          if (r.seq === item.seq && !(creationPos >= 0 && r.pos > creationPos)) continue;
          if (!Number.isFinite(msOf(r.event)) || flat(r.event.body) === '') continue;
          if (latest === null || r.seq > latest.seq || (r.seq === latest.seq && r.pos > latest.pos)) latest = r;
        }
        if (latest === null) continue;
        const rev = latest.event;
        const revText = flat(rev.body);
        const cDate = dateOf(creation.ts);
        const rDate = dateOf(rev.ts);
        const parts = [`兴趣回看：兴趣「${cText}」（${item.id}，${cDate}）`];
        parts.push(`最近主动回访：「${revText}」（${rev.id}，${rDate}）`);
        parts.push(`出处：兴趣 ${item.id}（${cDate}）、回访 ${rev.id}（${rDate}）`);
        parts.push('现在还要不要继续这份兴趣、先暂停，或只是一时好奇，由你自己判断；想记就自己用 perch_remember 指回它，不改也可以。');
        out.push({ key: `interest-review:${item.id}`, kind: 'interest', label: '兴趣回看', refs: [item.id, rev.id], block: parts.join('；') });
      } catch { /* 单条坏事件只省略该候选 */ }
    }
  } catch { /* ignore */ }
  return out;
}

/** P5-C 改变回看候选（数组版与索引版共用）：现行非终态/非暂停的 intention/plan + 至少一次有可见表达的尝试 +
 *  她本人后来的明确反馈（指回尝试）。key=change-review:<itemId>:<latestFeedbackId>，同一最新反馈只一条。永不抛。 */
export function changeReviewCandidatesOf(byId, items, detailsById, feedbackOf, opts = {}) {
  const out = [];
  try {
    const o = isObj(opts) ? opts : {};
    const faded = typeof o.isFaded === 'function' ? o.isFaded : () => false;
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : null;
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : null;
    if (!isArr(items) || !(detailsById instanceof Map)) return out;
    const fbOf = typeof feedbackOf === 'function' ? feedbackOf : () => [];
    for (const item of items) {
      try {
        if (!isObj(item) || (item.kind !== 'intention' && item.kind !== 'plan')) continue;
        if (typeof item.status !== 'string' || SELF_LOCKED_STATUSES.has(item.status)) continue;
        if (typeof item.id !== 'string' || item.id === '') continue;
        const creation = byId.get(item.id);
        if (!isObj(creation) || sourceKind(creation) !== 'her') continue;
        const goalText = flat(creation.body);
        if (goalText === '' || !Number.isFinite(msOf(creation))) continue;
        const detail = detailsById.get(item.id);
        const rawAttempts = isObj(detail) && isArr(detail.attempts) ? detail.attempts : [];
        const firstById = new Map();
        const realAttempts = [];
        for (const a of rawAttempts) {
          try {
            if (!isObj(a) || !isObj(a.event)) continue;
            const ev = a.event;
            if (!validHerWillEventForReview(ev)) continue;
            if (!isArr(a.expressions) || a.expressions.length === 0) continue;
            const aText = flat(ev.body);
            if (aText === '' || !Number.isFinite(msOf(ev))) continue;
            if (!firstById.has(ev.id)) firstById.set(ev.id, a);
            realAttempts.push({ attempt: a, event: ev, text: aText, id: ev.id });
          } catch { /* 坏尝试只忽略 */ }
        }
        if (realAttempts.length === 0) continue;
        let bestFb = null;
        const seen = new Set();
        for (const ra of realAttempts) {
          if (firstById.get(ra.id) !== ra.attempt) continue;
          let entries;
          try { entries = fbOf(ra.attempt); } catch { entries = []; }
          if (!isArr(entries)) continue;
          for (const entry of entries) {
            try {
              if (!isObj(entry) || !isObj(entry.event)) continue;
              const fe = entry.event;
              if (seen.has(fe)) continue;
              seen.add(fe);
              if (isOfferEvent(fe) || !isHerExpression(fe)) continue;
              const fText = flat(fe.body);
              if (fText === '' || !Number.isFinite(msOf(fe))) continue;
              if (typeof fe.id !== 'string' || fe.id === '') continue;
              const idx = Number.isFinite(entry.index) ? entry.index : -1;
              if (bestFb === null || idx > bestFb.index) bestFb = { event: fe, index: idx, text: fText, attempt: ra };
            } catch { /* 坏反馈只忽略 */ }
          }
        }
        if (bestFb === null) continue;
        const fb = bestFb.event;
        // 淡出看最新反馈：迟到反馈指回尝试（不直接引用目标，lastTouchedAt 看不到它），不能因此把候选吞掉。
        let itemFaded = false;
        try { itemFaded = faded(item.id) === true; } catch { itemFaded = true; }
        if (itemFaded) {
          let fbFaded = true;
          try {
            const fbMs = msOf(fb);
            if (nowMs !== null && fadeDays !== null && Number.isFinite(fbMs) && nowMs - fbMs < fadeDays * DAY_MS) fbFaded = false;
          } catch { fbFaded = true; }
          if (fbFaded) continue;
        }
        const goalDate = dateOf(creation.ts);
        const fbDate = dateOf(fb.ts);
        const tail = realAttempts.slice(-3);
        const shown = realAttempts.filter((x) => tail.includes(x) || x.attempt === bestFb.attempt);
        const omitted = realAttempts.length - shown.length;
        const parts = [`改变回看：原目标「${goalText}」（${item.id}，${goalDate}）`];
        let attemptLine = `尝试：${shown.map((x) => `「${x.text}」（${x.id}，${dateOf(x.event.ts)}）`).join('、')}`;
        if (omitted > 0) attemptLine += `；另有 ${omitted} 次更早的尝试，原文留在账本`;
        parts.push(attemptLine);
        parts.push(`最新反馈：「${bestFb.text}」（${fb.id}，${fbDate}，指回尝试 ${bestFb.attempt.id}）`);
        const provenance = [`目标 ${item.id}（${goalDate}）`, ...shown.map((x) => `尝试 ${x.id}（${dateOf(x.event.ts)}）`), `反馈 ${fb.id}（${fbDate}）`];
        parts.push(`出处：${provenance.join('、')}`);
        parts.push('现在怎么看？要继续、调整，还是先放下，由你自己判断；想改就自己用 perch_remember 写 revise 或 withdraw 指回这条目标，不改也可以。');
        out.push({ key: `change-review:${item.id}:${fb.id}`, kind: 'change', label: '改变回看', refs: [item.id, bestFb.attempt.id, fb.id], block: parts.join('；') });
      } catch { /* 单条坏条目只省略该候选 */ }
    }
  } catch { /* ignore */ }
  return out;
}

const REPAIR_SIGN_TYPES = new Set(['rupture-noted', 'interaction-observed', 'repair-proposed', 'utterance', 'see']);
const INTERACTION_TYPE_SET = new Set(INTERACTION_TYPES);
const REPAIR_STOP_TYPES = new Set(['contact-paused', 'contact-stop-requested']);
const REPAIR_HARD_STOPS = new Set(HARD_STOPS);

function isPlainEvent(value) {
  try {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

/** 读一条互动/修复事件的公共形状；与 interact.readEntry 同口径（type/seq/id/refs/source），坏条目 → null。永不抛。 */
function relationBaseOf(event) {
  try {
    if (!isPlainEvent(event)) return null;
    const { type, seq, id, refs, body, ts } = event;
    if (typeof type !== 'string') return null;
    if (!Number.isInteger(seq)) return null;
    if (typeof id !== 'string' || id.trim() === '') return null;
    let copied;
    if (refs === undefined) copied = [];
    else {
      if (!Array.isArray(refs)) return null;
      copied = [];
      for (let i = 0; i < refs.length; i += 1) { const r = refs[i]; if (typeof r !== 'string') return null; copied.push(r); }
    }
    let srcKind;
    try {
      const source = event.source;
      void event.audience;
      srcKind = source !== null && typeof source === 'object' && typeof source.kind === 'string' ? source.kind : undefined;
    } catch { return null; }
    return { type, seq, id, refs: copied, srcKind, body: typeof body === 'string' ? body : '', ts };
  } catch { return null; }
}

/** 事件所属联系人的受众标识（audience 优先，缺省回落 source.person_id）。永不抛。 */
function contactKeyOf(event) {
  try {
    if (!isObj(event)) return null;
    const aud = event.audience;
    if (isObj(aud)) {
      if (aud.kind === 'owner') return 'owner';
      if (aud.kind === 'public') return 'public';
      if ((aud.kind === 'person' || aud.kind === 'group') && typeof aud.id === 'string' && aud.id.trim() !== '') return aud.kind + ':' + aud.id;
    }
    const src = event.source;
    if (isObj(src) && typeof src.person_id === 'string' && src.person_id.trim() !== '') return 'person:' + src.person_id;
  } catch { /* ignore */ }
  return null;
}

/** 两条事件是否属于同一联系人：双方都有人员身份时必须一致；否则按受众标识比较（缺身份 fail-closed）。永不抛。 */
function sameContact(a, b) {
  try {
    const pa = personOf(a);
    const pb = personOf(b);
    if (pa !== null && pb !== null) return pa === pb;
    const ka = contactKeyOf(a);
    const kb = contactKeyOf(b);
    if (ka === null || kb === null) return ka === kb;
    return ka === kb;
  } catch { return false; }
}

/** 停止事件是否属于 contactgate 的硬停（block/kicked，不可被 resume 解除）。永不抛。 */
function isHardStopEvent(event) {
  try {
    if (!isObj(event)) return false;
    const tags = event.tags;
    if (!isArr(tags)) return false;
    for (const t of tags) {
      if (typeof t === 'string' && t.startsWith('reason:') && REPAIR_HARD_STOPS.has(t.slice('reason:'.length))) return true;
    }
  } catch { /* ignore */ }
  return false;
}

/** owner 私域受众（audience {kind:'owner',id:null}）。永不抛。 */
function isOwnerPrivateAudience(event) {
  try {
    if (!isObj(event) || !isObj(event.audience)) return false;
    return event.audience.kind === 'owner' && event.audience.id === null;
  } catch { return false; }
}

/** P5-E：她显式关联的 repair-followup / repair-stop 三元组校验（与 repairnotes 同口径，只读、不信任关联正文）。
 *  event 必须是 her 的 interaction-observed、owner 私域、带对应标签、refs 严格 [破裂, 提案, 主人原话]；
 *  提案需指回破裂；主人原话必须是 owner 的 utterance/see、owner 私域、正文非空且顺序在提案之后。
 *  stop 允许主人原话已被删除仍保持永久停止；followup 必须能找到可见原话。永不抛。 */
function validRepairLinkOf(event, tag, ruptureId, byId, allowMissingOwner = false) {
  try {
    if (!isObj(event) || event.type !== 'interaction-observed' || sourceKind(event) !== 'her') return null;
    if (!isOwnerPrivateAudience(event)) return null;
    if (typeof event.id !== 'string' || event.id === '' || !Number.isInteger(event.seq)) return null;
    if (flat(event.body) === '') return null;
    const tags = tagsOf(event);
    if (!tags.includes(tag)) return null;
    const refs = event.refs;
    if (!isArr(refs) || refs.length !== 3) return null;
    const rid = refs[0]; const pid = refs[1]; const oid = refs[2];
    if (typeof rid !== 'string' || typeof pid !== 'string' || typeof oid !== 'string') return null;
    if (rid === '' || pid === '' || oid === '' || rid === pid || rid === oid || pid === oid) return null;
    if (rid !== ruptureId) return null;
    const r = byId.get(rid); const p = byId.get(pid);
    if (!isObj(r) || !isObj(p)) return null;
    if (!isOwnerPrivateAudience(r) || !isOwnerPrivateAudience(p)) return null;
    if (r.type !== 'rupture-noted' || sourceKind(r) !== 'her' || flat(r.body) === '' || !Number.isInteger(r.seq)) return null;
    if (p.type !== 'repair-proposed' || sourceKind(p) !== 'her' || flat(p.body) === '' || !Number.isInteger(p.seq)) return null;
    if (!isArr(p.refs) || !p.refs.includes(r.id)) return null;
    if (!(r.seq < p.seq && p.seq < event.seq)) return null;
    const o = byId.get(oid);
    if (o === undefined) {
      if (!allowMissingOwner) return null;
      return { r, p, o: null };
    }
    if (!isObj(o) || !isOwnerPrivateAudience(o)) return null;
    if (o.type !== 'utterance' && o.type !== 'see') return null;
    if (o.action !== 'say' && o.action !== 'see') return null;
    if (sourceKind(o) !== 'owner' || !Number.isInteger(o.seq)) return null;
    if (!(p.seq < o.seq && o.seq < event.seq)) return null;
    // 真实 tombstone 只把原话 body 置空并保留事件；停止的永久性不依赖被删第三元的可见正文。
    if (flat(o.body) === '') {
      if (!allowMissingOwner) return null;
      return { r, p, o: null };
    }
    return { r, p, o };
  } catch { return null; }
}

/** P5-D 关系修复回看索引（数组版现场构建；索引版在 ingest 增量维护）：只收互动/修复/停止与新迹象相关事件，不是整本账本。永不抛。 */
export function createRepairReviewIndex() {
  return { relationEvents: [], proposalsByRef: new Map(), signRefs: new Map(), stops: [] };
}

function pushIndexEntry(map, key, entry) {
  if (typeof key !== 'string' || key === '') return;
  let list = map.get(key);
  if (list === undefined) { list = []; map.set(key, list); }
  list.push(entry);
}

/** 增量收一条事件：互动 9 类进 relationEvents（供 relationState 复用）；她的 repair-proposed 按 refs 建提案表；
 *  非 her 明确新记录按 refs 建新迹象表；contact-paused/contact-stop-requested/contact-resumed 建停止信号表。永不抛。 */
export function addRepairReviewEvent(index, event, pos = 0) {
  try {
    if (!isObj(index) || !isArr(index.relationEvents) || !(index.proposalsByRef instanceof Map) || !(index.signRefs instanceof Map) || !isArr(index.stops)) return;
    if (!isPlainEvent(event)) return;
    const i = Number.isInteger(pos) ? pos : 0;
    let type; let seq;
    try { type = event.type; seq = event.seq; } catch { return; }
    if (typeof type !== 'string' || !Number.isInteger(seq)) return;
    // 停止信号：暂停/停止请求按 fail-closed 只要能读 type+seq 就记录；恢复必须有合法公共形状才算恢复。
    if (REPAIR_STOP_TYPES.has(type)) index.stops.push({ event, seq, index: i });
    const base = relationBaseOf(event);
    if (base === null) return;
    if (base.type === 'contact-resumed') index.stops.push({ event, seq: base.seq, index: i });
    if (!INTERACTION_TYPE_SET.has(base.type)) {
      if (REPAIR_SIGN_TYPES.has(base.type)
        && (base.srcKind === 'owner' || base.srcKind === 'other')
        && flat(base.body) !== '') {
        for (const r of base.refs) pushIndexEntry(index.signRefs, r, { event, seq: base.seq, index: i });
      }
      return;
    }
    index.relationEvents.push(event);
    if (base.type === 'repair-proposed' && base.srcKind === 'her') {
      for (const r of base.refs) pushIndexEntry(index.proposalsByRef, r, { event, seq: base.seq, index: i });
    }
    if (REPAIR_SIGN_TYPES.has(base.type)
      && (base.srcKind === 'owner' || base.srcKind === 'other')
      && flat(base.body) !== '') {
      for (const r of base.refs) pushIndexEntry(index.signRefs, r, { event, seq: base.seq, index: i });
    }
  } catch { /* 单条坏事件忽略 */ }
}

/** P5-D 关系修复回看候选（数组版与索引版共用）：
 *  仅 relationState 判为 proposed-by-her 的破裂；她本人 repair-proposed 之后、非 her（owner/other）可见非 offer 的明确新记录
 *  （refs 指回破裂或提案、类型在 REPAIR_SIGN_TYPES、正文可见）；普通无引用聊天/沉默/慢回/时间/offer 不算。
 *  已 accepted/declined/repaired 或存在未恢复的 contact-paused/contact-stop-requested 一律不出。
 *  key=repair-review:<ruptureId>；只读，不写任何事件。永不抛。 */
export function repairReviewCandidatesOf(index, byId, opts = {}) {
  const out = [];
  try {
    if (!isObj(index) || !isArr(index.relationEvents) || !(index.proposalsByRef instanceof Map) || !(index.signRefs instanceof Map) || !isArr(index.stops)) return out;
    if (!(byId instanceof Map)) return out;
    const o = isObj(opts) ? opts : {};
    const quote = typeof o.quote === 'function' ? o.quote : () => null;
    const faded = typeof o.isFaded === 'function' ? o.isFaded : () => false;
    // P5-E 删除投影：生产视图只传「已可见破裂 id」的隐藏停止抑制集；读侧仅用于禁止该破裂候选，不携带任何原文/stop id。
    const stoppedRuptures = o.stoppedRuptures instanceof Set ? o.stoppedRuptures : null;
    // 停止：任一暂停/停止请求之后没有被匹配联系人的恢复解除（硬停不可解除）→ 不再提。
    let stopActive = false;
    for (const s of index.stops) {
      try {
        const se = s && s.event;
        if (!isObj(se) || !REPAIR_STOP_TYPES.has(se.type) || !Number.isInteger(s.seq)) continue;
        if (isHardStopEvent(se)) { stopActive = true; break; }
        let resumed = false;
        for (const r of index.stops) {
          const re = r && r.event;
          if (isObj(re) && re.type === 'contact-resumed' && Number.isInteger(r.seq) && r.seq > s.seq && sameContact(se, re)) { resumed = true; break; }
        }
        if (!resumed) { stopActive = true; break; }
      } catch { stopActive = true; break; }
    }
    if (stopActive) return out;
    const state = relationState(index.relationEvents);
    for (const ru of (isArr(state.ruptures) ? state.ruptures : [])) {
      try {
        if (!isObj(ru) || ru.repair !== 'proposed-by-her' || typeof ru.id !== 'string' || ru.id === '') continue;
        if (stoppedRuptures !== null && stoppedRuptures.has(ru.id)) continue;
        const rEv = byId.get(ru.id);
        if (!isObj(rEv) || rEv.type !== 'rupture-noted') continue;
        const rText = quote(rEv);
        if (rText === null || rText === '') continue;
        if (!Number.isFinite(msOf(rEv))) continue;
        const rSeq = rEv.seq;
        if (!Number.isInteger(rSeq)) continue;
        // 她显式记下的 repair-stop：停优先且永久，该破裂此后不再提醒（即使之后有新提案或新直接引用）。
        let stoppedByHer = false;
        for (const re of index.relationEvents) {
          try {
            if (!isObj(re) || re.type !== 'interaction-observed' || sourceKind(re) !== 'her') continue;
            if (!isArr(re.tags) || !re.tags.includes(REPAIR_STOP_TAG)) continue;
            if (validRepairLinkOf(re, REPAIR_STOP_TAG, ru.id, byId, true) !== null) { stoppedByHer = true; break; }
          } catch { /* 坏停止事件省略 */ }
        }
        if (stoppedByHer) continue;
        // 以最新一条本人修复提案为界：更早提案之后的旧迹象不能再接到新提案上。
        const proposals = index.proposalsByRef.get(ru.id) || [];
        let latestP = null;
        for (const p of proposals) {
          try {
            const pe = p && p.event;
            if (!isObj(pe) || pe.type !== 'repair-proposed' || sourceKind(pe) !== 'her') continue;
            if (!isArr(pe.refs) || !pe.refs.includes(ru.id)) continue;
            if (!Number.isInteger(pe.seq) || !(pe.seq > rSeq)) continue;
            const pIndex = Number.isInteger(p.index) ? p.index : -1;
            if (latestP === null || pe.seq > latestP.seq || (pe.seq === latestP.seq && pIndex > latestP.index)) {
              latestP = { event: pe, seq: pe.seq, index: pIndex };
            }
          } catch { /* 单条提案省略 */ }
        }
        if (latestP === null) continue;
        const pEv = latestP.event;
        const pText = quote(pEv);
        if (pText === null || pText === '') continue;
        if (!Number.isFinite(msOf(pEv))) continue;
        // 直接指回最新提案（或破裂）的接受/拒绝也停止；不同联系人的回应不误接。
        let responded = false;
        for (const re of index.relationEvents) {
          try {
            if (!isObj(re) || (re.type !== 'repair-accepted' && re.type !== 'repair-declined')) continue;
            if (!Number.isInteger(re.seq) || !(re.seq > pEv.seq)) continue;
            if (!isArr(re.refs) || !(re.refs.includes(pEv.id) || re.refs.includes(ru.id))) continue;
            if (!sameContact(re, rEv)) continue;
            responded = true; break;
          } catch { /* 坏回应省略 */ }
        }
        if (responded) continue;
        const signList = [
          ...(index.signRefs.get(ru.id) || []),
          ...(index.signRefs.get(pEv.id) || []),
        ];
        let bestSign = null;
        const seen = new Set();
        for (const sg of signList) {
          try {
            const se = sg && sg.event;
            if (!isObj(se) || seen.has(se)) continue;
            seen.add(se);
            if (se.id === pEv.id || se.id === rEv.id) continue;
            if (!Number.isInteger(se.seq) || !(se.seq > pEv.seq)) continue;
            if (!REPAIR_SIGN_TYPES.has(se.type) || isOfferEvent(se)) continue;
            const sk = sourceKind(se);
            if (sk !== 'owner' && sk !== 'other') continue;
            if (!sameContact(se, rEv)) continue;
            if (flat(se.body) === '') continue;
            const sText = quote(se);
            if (sText === null || sText === '') continue;
            if (!Number.isFinite(msOf(se))) continue;
            const sgIndex = Number.isInteger(sg.index) ? sg.index : -1;
            if (bestSign === null || se.seq > bestSign.seq || (se.seq === bestSign.seq && sgIndex > bestSign.index)) {
              bestSign = { event: se, text: sText, seq: se.seq, index: sgIndex };
            }
          } catch { /* 坏迹象只省略 */ }
        }
        // P5-E：她显式关联的 repair-followup 三元组。迹象只取第三条真正的主人原话（不展示/不相信她的关联正文）；
        // 必须指向最新提案，主人原话可见且同属 owner 私域，跨域/冒名/断链/旧提案一律不接。
        for (const re of index.relationEvents) {
          try {
            if (!isObj(re) || re.type !== 'interaction-observed' || sourceKind(re) !== 'her') continue;
            if (!isArr(re.tags) || !re.tags.includes(REPAIR_FOLLOWUP_TAG)) continue;
            const link = validRepairLinkOf(re, REPAIR_FOLLOWUP_TAG, ru.id, byId, false);
            if (link === null || link.o === null || link.p.id !== pEv.id) continue;
            const se = link.o;
            const sText = quote(se);
            if (sText === null || sText === '') continue;
            if (!Number.isFinite(msOf(se))) continue;
            if (bestSign === null || se.seq > bestSign.seq) {
              bestSign = { event: se, text: sText, seq: se.seq, index: -1 };
            }
          } catch { /* 坏关联只省略 */ }
        }
        if (bestSign === null) continue;
        const sEv = bestSign.event;
        let rFaded = true; let pFaded = true;
        try { rFaded = faded(ru.id) === true; } catch { rFaded = true; }
        try { pFaded = faded(pEv.id) === true; } catch { pFaded = true; }
        if (rFaded && pFaded) continue;
        const rDate = dateOf(rEv.ts);
        const pDate = dateOf(pEv.ts);
        const sDate = dateOf(sEv.ts);
        const parts = [`关系修复回看：原破裂「${rText}」（${ru.id}，${rDate}）`];
        parts.push(`你的修复提案「${pText}」（${pEv.id}，${pDate}）`);
        parts.push(`之后的新迹象「${bestSign.text}」（${sEv.id}，${sDate}）`);
        parts.push(`出处：破裂 ${ru.id}（${rDate}）、提案 ${pEv.id}（${pDate}）、新迹象 ${sEv.id}（${sDate}）`);
        parts.push('现在想不想在合适的时候再关心对方一次，由你自己判断；不要求对方回应或原谅，对方不想聊就停。');
        out.push({ key: `repair-review:${ru.id}`, kind: 'repair', label: '关系修复回看', refs: [ru.id, pEv.id, sEv.id], block: parts.join('；') });
      } catch { /* 单条破裂省略 */ }
    }
  } catch { /* ignore */ }
  return out;
}

/** 数组版 P5-D 桶：现场构建轻量关系索引再交给共享派生。永不抛。 */
function repairReviewCandidatesArray(events, byId, nowMs, fadeDays, stoppedRuptures) {
  try {
    const index = createRepairReviewIndex();
    for (let i = 0; i < events.length; i += 1) {
      let e; try { e = events[i]; } catch { continue; }
      addRepairReviewEvent(index, e, i);
    }
    return repairReviewCandidatesOf(index, byId, {
      quote: (e) => quoteOf(events, e),
      isFaded: (id) => isFaded(events, id, { nowMs, fadeDays }),
      stoppedRuptures,
    });
  } catch { return []; }
}

/** 数组版 P5-C 候选桶：复用 willState(events,{allEvents:events}) 的 attempts/feedback，再交给共享派生。永不抛。 */
function selfReviewBucketsArray(events, byId, nowMs, fadeDays) {
  const empty = { interest: [], change: [] };
  try {
    const state = willState(events, { allEvents: events, byId });
    const pos = new Map();
    for (let i = 0; i < events.length; i += 1) { try { const e = events[i]; if (isObj(e) && !pos.has(e)) pos.set(e, i); } catch { /* ignore */ } }
    const feedbackOf = (a) => (isArr(a && a.feedback) ? a.feedback : []).map((ev) => ({ event: ev, index: pos.has(ev) ? pos.get(ev) : -1 }));
    const isFadedFn = (id) => isFaded(events, id, { nowMs, fadeDays });
    return {
      interest: interestReviewCandidatesOf(byId, state.items, events, { isFaded: isFadedFn }),
      change: changeReviewCandidatesOf(byId, state.items, state.detailsById, feedbackOf, { isFaded: isFadedFn, nowMs, fadeDays }),
    };
  } catch { return empty; }
}

/** B1：四类候选（到期回看 / 待补后果 / 矛盾 / 教了没记），全部从账本只读派生，不造新判断。
 *  返回数组，每条 { key, kind, label, refs, block }；block 为完整展示文本（不截断），随账本变化。永不抛。 */
/** 单侧判断的材料上下文（原文由调用方取；这里给原判断的依据/反证/不确定，以及最近规范修订的新依据/新反证），供矛盾双方与待补/到期复用。永不抛。 */
function sideOf(events, byId, judgmentEvent, originOpts) {
  try {
    const quote = (e) => quoteOf(events, e);
    const evidenceText = evidenceTextOf(byId, judgmentEvent && judgmentEvent.evidence_refs, quote, originOpts);
    const counterText = evidenceTextOf(byId, judgmentEvent && judgmentEvent.counterevidence_refs, quote, originOpts);
    const eff = isObj(judgmentEvent) ? effectiveJudgmentOf(events, judgmentEvent.id) : null;
    const revEvidenceText = evidenceTextOf(byId, eff && eff.revision_evidence_refs, quote, originOpts);
    const revCounterText = evidenceTextOf(byId, eff && eff.revision_counterevidence_refs, quote, originOpts);
    const tags = tagsOf(judgmentEvent);
    const uncertainty = (tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length);
    const revIds = [...(isArr(eff && eff.revision_evidence_refs) ? eff.revision_evidence_refs : []),
      ...(isArr(eff && eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : [])];
    return { evidenceText, counterText, uncertainty, revEvidenceText, revCounterText, revIds };
  } catch { return { evidenceText: '', counterText: '', uncertainty: '', revEvidenceText: '', revCounterText: '', revIds: [] }; }
}

/** 现行表述（B2/B3）：refined → revise 的现行 body；否则沿用原判断原文（经 quoteOf）。永不抛。 */
function effectiveTextOf(events, event, id) {
  try {
    const eff = effectiveJudgmentOf(events, id);
    if (eff !== null && typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '') return flat(eff.effectiveBody);
  } catch { /* 回落原文 */ }
  return quoteOf(events, event);
}

/** 回看/调度入口的删除口径：删除闭包内的依赖事件与 deleted 标记本身一律不进入派生。
 *  与真实入口 growthViewOf/buildView 的删除裁剪一致，数组与索引共用。永不抛。
 *  返回 { live, deleted }；坏条目/非对象原样保留，交给下游按原 fail-closed 语义处理。 */
export function reviewLiveEvents(events) {
  const deleted = new Set();
  const live = [];
  let repairStopped = new Set();
  try {
    if (!Array.isArray(events)) return { live, deleted, repairStopped };
    let gone = null;
    try { gone = deletionClosure(events, null); } catch { gone = null; }
    if (gone instanceof Set) for (const id of gone) deleted.add(id);
    for (let i = 0; i < events.length; i += 1) {
      let ev = null;
      try { ev = events[i]; } catch { live.push(ev); continue; }
      if (!isObj(ev)) { live.push(ev); continue; }
      let drop = false;
      try {
        if (ev.type === 'deleted') drop = true;
        else { const id = ev.id; if (typeof id === 'string' && id !== '' && deleted.has(id)) drop = true; }
      } catch { /* 坏 getter 保留，交给下游标 degraded */ }
      if (!drop) live.push(ev);
    }
    // P5-E：闭包里的 repair-stop 不进 live（不展示正文/不进 byId），只保留“已可见破裂被停止”的抑制标志。
    if (deleted.size > 0) {
      try { repairStopped = repairStoppedRupturesOf(events, live); } catch { repairStopped = new Set(); }
    }
  } catch { /* 返回已有 */ }
  return { live, deleted, repairStopped };
}

/** P5-E 删除投影（与 growthindex.buildView 同口径的数组版）：校验 owner 私域 her 的 repair-stop 三元组，
 *  只为当前可见破裂返回抑制 id 集；不返回正文、原话或 stop id。永不抛。 */
export function repairStoppedRupturesOf(stateEvents, visible) {
  const out = new Set();
  try {
    if (!Array.isArray(stateEvents) || !Array.isArray(visible)) return out;
    const visibleIds = new Set();
    for (const e of visible) { try { if (isObj(e) && typeof e.id === 'string' && e.id !== '') visibleIds.add(e.id); } catch { /* ignore */ } }
    if (visibleIds.size === 0) return out;
    const byId = new Map();
    for (const e of stateEvents) {
      try { if (isObj(e) && typeof e.id === 'string' && e.id !== '' && !byId.has(e.id)) byId.set(e.id, e); } catch { /* ignore */ }
    }
    for (const e of stateEvents) {
      try {
        if (!isObj(e) || e.type !== 'interaction-observed' || sourceKind(e) !== 'her') continue;
        if (!isOwnerPrivateAudience(e) || !tagsOf(e).includes(REPAIR_STOP_TAG)) continue;
        if (typeof e.id !== 'string' || e.id === '' || !Number.isInteger(e.seq)) continue;
        if (flat(e.body) === '') continue;
        const refs = e.refs;
        if (!Array.isArray(refs) || refs.length !== 3) continue;
        const rid = refs[0]; const pid = refs[1]; const oid = refs[2];
        if (typeof rid !== 'string' || typeof pid !== 'string' || typeof oid !== 'string') continue;
        if (rid === '' || pid === '' || oid === '' || rid === pid || rid === oid || pid === oid) continue;
        if (!visibleIds.has(rid)) continue; // 仅已可见的破裂 id
        if (validRepairLinkOf(e, REPAIR_STOP_TAG, rid, byId, true) !== null) out.add(rid);
      } catch { /* 单条坏事件跳过 */ }
    }
  } catch { /* 失败关闭为空 */ }
  return out;
}

export function reviewCandidates(events, opts = {}) {
  const out = [];
  try {
    if (!isArr(events)) return out;
    const { live: evs, deleted: deletedSet, repairStopped } = reviewLiveEvents(events);
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const afterDays = Number.isFinite(o.afterDays) && o.afterDays > 0 ? o.afterDays : REVIEW_DEFAULTS.growthReviewAfterDays;
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : REVIEW_DEFAULTS.growthReviewFadeDays;
    const byId = byIdMap(evs);
    const originOpts = deletedSet instanceof Set && deletedSet.size > 0 ? { deleted: deletedSet } : undefined;
    const effs = effectiveJudgments(evs);
    const seen = new Set();
    const seg = (parts) => parts.filter((x) => x !== '').join('；');
    const push = (c) => { if (c && typeof c.key === 'string' && !seen.has(c.key)) { seen.add(c.key); out.push(c); } };

    // 全局优先级（B6）：矛盾 → 待补后果 → 到期回看 → 教了没记（missed 不属于 presentGrowth 的排序档，放最后）。
    // 同一 judgment 若已被矛盾块覆盖，不再在待补/到期里重复占位（B4「不重复」）。
    const conflictCovered = new Set();
    // 1) 矛盾（未处理的一对判断）：优先摆出来；双方各带现行原文、依据/反证/不确定、之后的新材料（有则显示，不截断）。
    for (const c of findContradictions(evs)) {
      const a = byId.get(c.a); const b = byId.get(c.b);
      const aText = a ? effectiveTextOf(evs, a, c.a) : null;
      const bText = b ? effectiveTextOf(evs, b, c.b) : null;
      if (aText === null || bText === null) continue;
      const aSide = sideOf(evs, byId, a, originOpts);
      const bSide = sideOf(evs, byId, b, originOpts);
      // 每方「之后的新材料」：anchor=最近复审或判断 ts，最多 2 条；排除另一方（矛盾本体已摆）与该方已展示的依据/反证 id。
      const shownIdsOf = (jEvt, side) => new Set([
        ...(isArr(jEvt && jEvt.evidence_refs) ? jEvt.evidence_refs : []),
        ...(isArr(jEvt && jEvt.counterevidence_refs) ? jEvt.counterevidence_refs : []),
        ...(isArr(side && side.revIds) ? side.revIds : []),
      ]);
      const aShown = shownIdsOf(a, aSide); const bShown = shownIdsOf(b, bSide);
      const aMaterials = newMaterialOf(evs, c.a, reviewAnchorMs(evs, c.a, a && a.ts), 2)
        .filter((m) => m.id !== c.b && !aShown.has(m.id));
      const bMaterials = newMaterialOf(evs, c.b, reviewAnchorMs(evs, c.b, b && b.ts), 2)
        .filter((m) => m.id !== c.a && !bShown.has(m.id));
      const sideText = (label, text, id, side, materials) => {
        const parts = [`${label}「${text}」（${id}）`];
        const hasRev = side.revEvidenceText !== '' || side.revCounterText !== '';
        if (side.evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${side.evidenceText}`);
        if (side.counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${side.counterText}`);
        if (side.revEvidenceText !== '') parts.push(`新依据：${side.revEvidenceText}`);
        if (side.revCounterText !== '') parts.push(`新反证：${side.revCounterText}`);
        if (side.uncertainty !== '') parts.push(`不确定：${side.uncertainty}`);
        const materialsText = materialTextOf(byId, materials, (e) => quoteOf(evs, e), originOpts);
        if (materialsText !== '') parts.push(`之后：${materialsText}`);
        return parts.join('；');
      };
      const block = `矛盾：${sideText('旧', aText, c.a, aSide, aMaterials)} ↔ ${sideText('新', bText, c.b, bSide, bMaterials)}。现在哪边还算数？要记就用 perch_remember 重新表态或用 kind=revise（verdict）指回其中一条。`;
      push({ key: `conflict:${c.b}:${c.a}`, kind: 'conflict', label: '矛盾', refs: [c.a, c.b], block });
      conflictCovered.add(c.a); conflictCovered.add(c.b);
    }

    // 2/3/3.5) 待补后果 / 结果回看 / 到期回看：分桶收集，保证全局先 pending → outcome → due（预算紧时不会先放 due 挤掉 pending/outcome）。
    //      只对现行判断（refuted 已被 effectiveJudgments 标 current=false 排除）。
    const pendingBucket = [];
    const outcomeBucket = [];
    const dueBucket = [];
    for (const eff of effs) {
      if (eff.current !== true) continue;
      const jid = eff.id;
      if (conflictCovered.has(jid)) continue;
      if (isFaded(evs, jid, { nowMs, fadeDays })) continue;
      const anchor = reviewAnchorMs(evs, jid, eff.ts);
      const tr = trajectoryFor(evs, jid);
      const hasPending = tr !== null && tr.pending === true && tr.actions.length > 0;
      const hasOutcomeOrRevision = tr !== null && (tr.outcomes.length + tr.revisions.length) > 0;
      const quoteEv = (e) => quoteOf(evs, e);
      const evidenceText = evidenceTextOf(byId, eff.evidence_refs, quoteEv, originOpts);
      const counterText = evidenceTextOf(byId, eff.counterevidence_refs, quoteEv, originOpts);
      const revEvidenceText = evidenceTextOf(byId, eff.revision_evidence_refs, quoteEv, originOpts);
      const revCounterText = evidenceTextOf(byId, eff.revision_counterevidence_refs, quoteEv, originOpts);
      const hasRev = revEvidenceText !== '' || revCounterText !== '';
      const tags = tagsOf(eff.event);
      const uncertainty = (tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length);
      // B2 现行性：refined 用 revise 的现行表述（eff.effectiveBody），不用修订前旧文。
      const body = (typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '' ? flat(eff.effectiveBody) : '') || (quoteOf(evs, eff.event) ?? '');
      if (hasPending && !hasOutcomeOrRevision) {
        const acts = tr.actions.slice(-1).map((a) => byId.get(a.id)).filter(isObj).map((e) => quoteOf(evs, e)).filter((x) => x !== null);
        const shownIds = new Set(tr.actions.map((a) => a.id));
        const materials = newMaterialOf(evs, jid, anchor, 2).filter((m) => !shownIds.has(m.id));
        const parts = [`待补后果：判断「${body}」（${jid}）有行动还没后果`];
        if (evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${evidenceText}`);
        if (counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${counterText}`);
        if (revEvidenceText !== '') parts.push(`新依据：${revEvidenceText}`);
        if (revCounterText !== '') parts.push(`新反证：${revCounterText}`);
        if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
        if (acts.length > 0) parts.push(`做过：「${acts.join('」「')}」`);
        const materialsText = materialTextOf(byId, materials, quoteEv, originOpts);
        if (materialsText !== '') parts.push(`之后：${materialsText}`);
        parts.push('后来怎么样还没记；现在怎么看？想起来了用 outcome-observed 补一笔。');
        pendingBucket.push({ key: `pending:${jid}`, kind: 'pending', label: '待补后果', refs: [jid], block: seg(parts) });
        continue;
      }
      // P5-A 结果回看：当前判断之后、晚于最近规范修订/复审的新 outcome 才生成；每判断最多一条。
      // 同一判断已出结果回看时，不再进到期回看占位（冲突/待补已在前面的分支排除）。
      const outcomeCand = outcomeReviewCandidateOf(evs, byId, eff, tr, body);
      if (outcomeCand !== null) {
        outcomeBucket.push(outcomeCand);
        continue;
      }
      // 到期回看：距最近复审超过 afterDays（或从未复审且判断已满 afterDays）。
      const daysSince = Math.floor((nowMs - anchor) / DAY_MS);
      const due = daysSince >= afterDays;
      if (due) {
        const why = Number.isFinite(anchor) && latestReviewOf(evs, jid) !== null ? `距上次复审 ${daysSince} 天` : '还没回头复审过';
        const materials = newMaterialOf(evs, jid, anchor, 2);
        const parts = [`到期回看：${why}。判断「${body}」（${jid}）`];
        if (evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${evidenceText}`);
        if (counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${counterText}`);
        if (revEvidenceText !== '') parts.push(`新依据：${revEvidenceText}`);
        if (revCounterText !== '') parts.push(`新反证：${revCounterText}`);
        if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
        const materialsText = materialTextOf(byId, materials, quoteEv, originOpts);
        if (materialsText !== '') parts.push(`之后：${materialsText}`);
        parts.push('现在怎么看？要记就用 perch_remember 写 revise（verdict=confirmed/refined/refuted）指回这条判断。');
        dueBucket.push({ key: `due:${jid}`, kind: 'due', label: '到期回看', refs: [jid], block: seg(parts) });
      }
    }
    for (const c of pendingBucket) push(c);
    for (const c of outcomeBucket) push(c);
    // P5-C：兴趣回看 → 改变回看，位于 P5-A 结果回看之后、到期回看之前。
    const selfBuckets = selfReviewBucketsArray(evs, byId, nowMs, fadeDays);
    for (const c of selfBuckets.interest) push(c);
    for (const c of selfBuckets.change) push(c);
    // P5-D：关系修复回看，位于改变回看之后、到期回看之前；只读派生，同一 rupture 只上卡一次。
    for (const c of repairReviewCandidatesArray(evs, byId, nowMs, fadeDays, repairStopped)) push(c);
    for (const c of dueBucket) push(c);

    // 4) 教了没记（最低优先级：不参与 presentGrowth 的 4 档排序；B1 列第四类）。
    for (const m of findMissedTeachings(evs, { nowMs })) {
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
    const { live: evs } = reviewLiveEvents(events);
    const o = isObj(opts) ? opts : {};
    const s = reviewSettingsOf(settings);
    if (s.mode === 'off') return { text: '', offers: [] };
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    const byId = byIdMap(evs);
    // 已有 offer（系统提醒状态）；排除 C 的整合回看 offer，避免占 B 的日上限/节奏。
    const offerEvents = evs.filter((e) => isOfferEvent(e) && !isIntegrationOffer(e));
    const offersToday = offerEvents.filter((e) => localDayOf(msOf(e), timeZone) === today);
    const cardsToday = new Set(offersToday.map((e) => { const t = tagsOf(e).find((x) => typeof x === 'string' && x.startsWith(OFFER_CARD_PREFIX)); return t || e.id; })).size;
    if (cardsToday >= s.dailyLimit) return { text: '', offers: [] };
    // turn 模式：距上次 offer 之后要有 everyTurns 条新的非她 utterance。
    if (s.mode === 'turn') {
      let lastOfferMs = -Infinity;
      for (const e of offerEvents) { const t = msOf(e); if (Number.isFinite(t) && t > lastOfferMs) lastOfferMs = t; }
      if (Number.isFinite(lastOfferMs)) {
        let nonHer = 0;
        for (const e of evs) {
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
      if (c.kind === 'conflict' && (isFaded(evs, c.refs[0], { nowMs, fadeDays: s.fadeDays }) || isFaded(evs, c.refs[1], { nowMs, fadeDays: s.fadeDays }))) continue;
      const resetMs = candidateResetMs(evs, c);
      // 结果回看/兴趣回看/改变回看/关系修复回看：同一 key 在一次正常回看后不再上卡；新独立 outcome/最新反馈才有新 key。
      // 关系修复回看 key 固定为 repair-review:<ruptureId>，一次后新迹象也不能绕过该上限。
      const onceOnly = c.kind === 'outcome' || c.kind === 'interest' || c.kind === 'change' || c.kind === 'repair';
      const hist = offerHistoryOf(evs, c.key, onceOnly ? 0 : resetMs);
      if (onceOnly && hist.count >= 1) continue;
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
