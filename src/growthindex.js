/**
 * 第 2 层 · 成长三节（perch:growth / perch:growth-nudge / perch:growth-relevant）的共享增量派生索引（T-105 / spec-ledger-latency@1）。
 *
 * 设计（只读派生，不写账本、不写配置、不触模型、零新依赖）：
 * - 一个账本版本（按 visible 集合语义一致地）建立一份共享派生状态；三节与共用 helper 都消费它。
 * - 账本只追加：按账本尾（bytes + last self_hash + stat.mtimeMs）判鲜；追加时只读新增字节并增量吸收，不重读全本；
 *   失配/截短/替换/换文件/epoch reset → 整份重建（一次性成本）。
 * - 每轮热路径不随总事件数 N 或判断数 J 线性增长：
 *   · 现行判断 / 最新复审 / lastTouchedAt / 轨迹 / 未处理矛盾：建索引时一次算好，追加时增量更新（按 id 的局部）；
 *   · due：按 anchor 排序后二分取到期集合（不每轮重扫全部判断）；pending：按轨迹维护的待补集合；
 *   · faded：按 lastTouchedAt 的 O(1) 判定（不每轮全扫）；相关匹配：词面倒排表（仅取命中的候选）；
 *   · 教了没记：按时间边界分桶缓存（桶键 = 窗口在各时间排序数组里的上下界）；steady warm 命中缓存不重扫。
 * - 内存有界：账本状态 LRU（文件数）+ 每个账本视图 LRU；进程退出即失，可从账本重建，不是第二份真相。
 * - 结果等价：索引方法的返回与 growth.js / growthloop.js / growthreview.js / l2wirepresent.js 的原实现逐字/逐字段一致
 *   （见 test/rewrite/growthindex.test.mjs 与 tasks/T-105/evidence/golden-*）。
 *
 * 说明：原 helper 仍是数组路径的唯一实现（测试/设置页/管理路由继续用）。本模块只给每轮 dynamic context 提供索引路径；
 * 若输入含非普通对象 / 抛错 getter 等异常形状，自动退回原数组实现（degraded），保证坏输入语义不变。
 */
import { statSync, openSync, readSync, closeSync } from 'node:fs';
import { readEvents } from './snapshot.js';
import { currentEpochEvents } from './epochview.js';
import { openLedger } from './ledger.js';
import { scopeOf } from './acl.js';
import { effectiveScopes } from './authority.js';
import { filterVisible } from './visibility.js';
import { deletionClosure } from './affectpresent.js';
import { envelopeOf } from './envelope.js';
import { selfStatements, boundaries } from './selfpage.js';
import { impressions } from './impression.js';
import { openItems } from './relation.js';
import {
  effectiveJudgments as effectiveJudgmentsFull, effectiveJudgmentOf as effectiveJudgmentOfFull,
  latestReviewOf as latestReviewOfFull, lastTouchedAt as lastTouchedAtFull,
  inUnresolvedContradiction as inUnresolvedContradictionFull, trajectoryFor as trajectoryForFull,
  growthTrajectories as growthTrajectoriesFull, isFaded as isFadedFull, reviewSettingsOf, reviewSettingsOf as reviewSettingsOfOrig,
 REVIEW_DEFAULTS, effectiveBodyOf, hasEffectiveRefinedBody, revisionEvidenceOf,
  scopeOfJudgment,
} from './growth.js';
import {
  findContradictions as findContradictionsFull, findMissedTeachings as findMissedTeachingsFull,
  relevantGrowth as relevantGrowthFull, presentRelevantGrowth as presentRelevantGrowthFull, polarityTokens, memoryTokens, memoryQuestionOf, coreMemoriesOf, coreMemoryLines,
  coreMemoryRowOf, coreMemoryCorrectedUpdate, coreMemoriesFromRows,
  isToolFailureReceipt,
} from './growthloop.js';
import {
  reviewCandidates as reviewCandidatesFull, scheduleReview as scheduleReviewFull, offerHistoryOf as offerHistoryOfFull,
  presentGrowthReview as presentGrowthReviewFull, renderReviewCard, localDayOf, isOfferEvent, isIntegrationOffer,
  OFFER_TYPE, OFFER_TAG, OFFER_KEY_PREFIX, OFFER_CARD_PREFIX, outcomeReviewCandidateOf,
  interestReviewCandidatesOf, changeReviewCandidatesOf,
  createRepairReviewIndex, addRepairReviewEvent, repairReviewCandidatesOf,
  reviewLiveEvents,
} from './growthreview.js';
import {
  integrationSettingsOf, integrationCandidates, integrationGate, scheduleIntegration, relationshipClusters, unsettledExperiencesIndexed,
  createIntegrationState, integrationStateIngestRefs, integrationStateIngestEff, integrationStateThemes,
} from './integration.js';
import { presentGrowth as presentGrowthFull } from './l2wirepresent.js';
import { indexedEnvelopeText } from './visibleview.js';
import { STATUS_BY_TYPE as WILL_STATUS_BY_TYPE, isHerExpression, willState } from './will.js';
import { evidenceTextOf, materialTextOf } from './evidenceorigin.js';

export const GROWTH_INDEX_VERSION = 1;

const DAY_MS = 86400000;
const LINK_TYPES = new Set(['action-observed', 'outcome-observed', 'revision', 'judgment-revised', 'revise']);
const REVISION_TYPES = new Set(['revise', 'revision', 'judgment-revised']);
const REVISION_VERDICTS = new Set(['refuted', 'refined', 'confirmed']);
const STANCE_PREFIX = 'stance:';
const WITHDRAW_TAGS = ['stance:withdraw', 'stance:reject', 'stance:withdrawn', 'stance:rejected'];
const VERDICT_LABEL = Object.freeze({ confirmed: '确认', refined: '修正', refuted: '推翻' });

function isObj(v) { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } }
function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const str = (v) => (typeof v === 'string' ? v : '');
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const flat = (text) => str(text).replace(/\s+/g, ' ').trim();
const clip = (text, max) => { const f = flat(text); return f.length > max ? `${f.slice(0, max - 1)}…` : f; };
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const tagsOf = (e) => { try { return Array.isArray(e.tags) ? e.tags : []; } catch { return []; } };
const msOf = (e) => { const t = Date.parse(str(e && e.ts)); return Number.isFinite(t) ? t : NaN; };
const recordedMsOf = (e) => { const r = Date.parse(str(e && e.recorded_at)); return Number.isFinite(r) ? r : msOf(e); };
function sourceKindOf(e) { try { return isObj(e.source) ? e.source.kind : undefined; } catch { return undefined; } }
function isOfferLike(e) { try { return isObj(e) && e.type === OFFER_TYPE; } catch { return false; } }
function isOfferEventX(e) { try { return isObj(e) && e.type === OFFER_TYPE && sourceKindOf(e) === 'system'; } catch { return false; } }
function offerKeyOfX(e) {
  for (const t of tagsOf(e)) if (typeof t === 'string' && t.startsWith(OFFER_KEY_PREFIX)) return t.slice(OFFER_KEY_PREFIX.length);
  return null;
}
function verdictOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) if (typeof tag === 'string' && REVISION_VERDICTS.has(tag)) return tag;
  return null;
}
function stanceOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.startsWith(STANCE_PREFIX)) {
      const x = tag.slice(STANCE_PREFIX.length);
      if (x.trim() !== '') return x;
    }
  }
  return null;
}
/** 与 growth.js readRefs 同口径：undefined → []；非数组 / 非字符串项 → why（数组时保留前缀字符串）。 */
function readRefs(value) {
  if (value === undefined) return { refs: [], why: null };
  if (!Array.isArray(value)) return { refs: [], why: 'refs 必须是字符串数组' };
  const refs = [];
  for (const item of value) {
    if (typeof item !== 'string') return { refs, why: 'refs 必须是字符串数组' };
    refs.push(item);
  }
  return { refs, why: null };
}
function refsValidForLink(value) {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  for (const item of value) if (typeof item !== 'string') return false;
  return true;
}
function pushMapList(map, key, value) {
  let list = map.get(key);
  if (!list) { list = []; map.set(key, list); }
  list.push(value);
}
function bumpTouched(ix, id, t) {
  const cur = ix.touched.get(id);
  if (cur === undefined || t > cur) ix.touched.set(id, t);
}

// ---------------------------------------------------------------------------
// 索引核心：createGrowthIndex(events) → 共享派生状态（可增量 absorb）。
// ---------------------------------------------------------------------------

function makeEff(ix, target) {
  const id = target.id;
  const best = ix.bestRev.get(id);
  const originalScope = scopeOfJudgment(target);
  const bestScope = ix.bestScope.get(id);
  const base = {
    id,
    seq: Number.isInteger(target.seq) ? target.seq : null,
    ts: typeof target.ts === 'string' ? target.ts : null,
    stance: stanceOf(Array.isArray(target.tags) ? target.tags : []),
    refs: Array.isArray(target.refs) ? target.refs : [],
    evidence_refs: Array.isArray(target.evidence_refs) ? target.evidence_refs : [],
    counterevidence_refs: Array.isArray(target.counterevidence_refs) ? target.counterevidence_refs : [],
    event: target,
  };
  if (best === undefined) {
    return { ...base, effectiveScope: originalScope, effectiveScopeRevisionId: null, verdict: null, current: true, effectiveBody: target.body,
      revisionId: null, revision_evidence_refs: [], revision_counterevidence_refs: [] };
  }
  const verdict = best.verdict;
  const refined = ix.bestRefined.get(id);
  const rev = best.event;
  // revision_* 字段 = 最近有效 refined（bestRefined，决定现行正文）的新依据在前 + 最近规范 revise（bestRev，决定 verdict）的新依据在后，
  // 与 growth.js effectiveJudgmentOf 同口径；旧式修订不算规范修订。
  const revEvidence = refined === undefined
    ? { evidence_refs: [], counterevidence_refs: [] }
    : revisionEvidenceOf(refined === undefined ? null : refined.event, rev);
  return {
    ...base,
    effectiveScope: bestScope === undefined ? originalScope : bestScope.scope,
    effectiveScopeRevisionId: bestScope === undefined ? null : bestScope.id,
    verdict,
    current: verdict !== 'refuted',
    effectiveBody: effectiveBodyOf(target.body, refined === undefined ? null : refined.event),
    revisionId: rev !== null && typeof rev.id === 'string' && rev.id !== '' ? rev.id : null,
    revision_evidence_refs: revEvidence.evidence_refs,
    revision_counterevidence_refs: revEvidence.counterevidence_refs,
  };
}

function refreshEff(ix, id) {
  const target = ix.judgmentFirst.get(id);
  const cur = ix.effMap.get(id);
  if (!target || !cur) return;
  const next = makeEff(ix, target);
  let changed = false;
  for (const k of ['verdict', 'current', 'effectiveBody', 'effectiveScope', 'effectiveScopeRevisionId']) {
    if (cur[k] !== next[k]) { cur[k] = next[k]; changed = true; }
  }
  if (cur.revisionId !== next.revisionId) { cur.revisionId = next.revisionId; changed = true; }
  for (const k of ['revision_evidence_refs', 'revision_counterevidence_refs']) {
    if (cur[k] !== next[k]) { cur[k] = next[k]; changed = true; }
  }
  if (changed) {
    ix.relDirty = true;
  }
}

/**
 * 把一个事件吸收进索引（按事件顺序调用；创建时全量、追加时只喂新增事件）。
 * @param {object} ix 索引
 * @param {object} e 事件（必须已按 visible 过滤）
 * @param {number} index 事件在 visible 数组里的下标
 */
function ingest(ix, e, index) {
  if (!isPlainObject(e)) { ix.degraded = true; return; }
  try {
    const type = e.type;
    const tags = Array.isArray(e.tags) ? e.tags : [];
    const srcKind = isObj(e.source) ? e.source.kind : undefined;
    if (Number.isInteger(e.seq) && e.seq > ix.lastSeqSeen) ix.lastSeqSeen = e.seq;
    // T-134：growth-relevant 的增量派生（不再每次全量扫 events）：
    //  - 记忆提问只看最近 5 条主人发言（owner utterance/see）→ 维护 tail 5，查询时用 memoryQuestionOf(tail)；
    //  - 要紧旧话只需她的候选原话 + superseded/invalidated 更正表 → 只收候选，查询时按当前 nowMs 评分取前 4。
    if ((type === 'utterance' || type === 'see') && srcKind === 'owner') {
      ix.ownerTalkTail.push(e);
      if (ix.ownerTalkTail.length > 5) ix.ownerTalkTail.shift();
    }
    coreMemoryCorrectedUpdate(ix.coreCorrectedAt, e);
    const coreRow = coreMemoryRowOf(e);
    if (coreRow !== null) ix.coreRows.push(coreRow);
    // C（integration）增量失效标记：只有关系性材料 / 未整合经历材料变化时才重算对应派生，其余追加复用缓存。
    // 失效条件与 impression.js/relation.js/personNames 的接受口径对齐（含旧式 her utterance/say 印象、任意来源 revise）。
    try {
      if (srcKind === 'her') {
        // 未整合经历：her judgment 可能 refs 指回拒绝/边界（「后来这样想」），所以 her judgment 也要失效。
        // T-134：只有 refusal/boundary-set 或带字符串 refs 的改口/新判断才会改未整合经历列表；
        // 无 refs 的追加判断（最常见）不再让 unsettledExperiencesIndexed 重扫全部拒绝。
        const unsettledRefs = Array.isArray(e.refs) ? e.refs : [];
        const isRefusalShape = type === 'refusal' || type === 'boundary-set';
        const isReviserShape = type === 'judgment' || type === 'revise' || type === 'revision' || type === 'judgment-revised';
        if (isRefusalShape || (isReviserShape && unsettledRefs.some((r) => typeof r === 'string'))) ix.intUnsettledRev += 1;
        const isRelationTag = tags.includes('counts') && tags.some((t) => typeof t === 'string' && (t.startsWith('scope:') || t.startsWith('permit:') || t.startsWith('survived:')));
        const isImpressionShape = tags.includes('impression') && (type === 'think' || type === 'utterance' || e.action === 'say');
        const hasPerson = (isObj(e.source) && typeof e.source.person_id === 'string' && e.source.person_id !== '')
          || (isObj(e.audience) && e.audience.kind === 'person' && typeof e.audience.id === 'string' && e.audience.id !== '');
        // relationshipClusters 也按 refs（指回该人的印象/关系事件）与 about（前向兼容字段）归入该人。
        const hasRefsOrAbout = (Array.isArray(e.refs) && e.refs.length > 0) || (typeof e.about === 'string' && e.about.trim() !== '');
        if (isImpressionShape || isRelationTag
          || (type === 'revise' || type === 'revision' || type === 'judgment-revised')
          || ((hasPerson || hasRefsOrAbout) && (type === 'judgment' || type === 'refusal'))) ix.intPersonsRev += 1;
      } else {
        if (type === 'revise') ix.intPersonsRev += 1; // impressions() 认任意来源的 revise 改口
        else if (isObj(e.source) && typeof e.source.person_id === 'string' && e.source.person_id !== ''
          && (typeof e.source.nickname === 'string' || typeof e.source.card === 'string')) ix.intPersonsRev += 1;
      }
    } catch { /* 失效标记失败不影响索引 */ }
    // P5-D：关系修复回看的轻量增量索引（只收互动/修复/停止/新迹象相关事件，不扫全本）。
    try { addRepairReviewEvent(ix.repairIndex, e, index); } catch { ix.degraded = true; }
    // willState 只认「her 且 type 在 will 状态表内」的事件：单独成表，presentWill 在共享视图下只读这张小表（O(will) 非 O(N)）。
    if (srcKind === 'her' && typeof type === 'string' && Object.prototype.hasOwnProperty.call(WILL_STATUS_BY_TYPE, type)) { ix.willEvents.push(e); ix.willPos.set(e, index); }
    // P5-C：她的可见表达按 refs 建倒排，供时间顺序上的「后来明确反馈」增量查找（不整本扫描）。
    if (srcKind === 'her' && isHerExpression(e)) {
      const feedbackRefs = Array.isArray(e.refs) ? e.refs : null;
      if (feedbackRefs !== null) {
        for (const r of feedbackRefs) {
          if (typeof r !== 'string' || r === '') continue;
          let list = ix.herRefEvents.get(r);
          if (list === undefined) { list = []; ix.herRefEvents.set(r, list); }
          list.push({ event: e, index });
        }
      }
    }
    // 预解析时间（missed 等按时间窗过滤时不再逐条 Date.parse）；与 ix.events 同下标。
    ix.tsMs.push(msOf(e));
    ix.recMs.push(recordedMsOf(e));

    // 她的事件里与矛盾/相关候选有关的标记（任何 type 都先收下；下面按 type 的返回分支不能漏掉它们）。
    if (srcKind === 'her') {
      if (tags.includes('contradicts')) { ix.contradictEvents.push(e); ix.contradictionDirty = true; }
      if (type === 'judgment' && WITHDRAW_TAGS.some((t) => tags.includes(t))) {
        const refsRaw = Array.isArray(e.refs) ? e.refs : [];
        const seen = new Set();
        for (const r of refsRaw) if (typeof r === 'string' && !seen.has(r)) { seen.add(r); pushMapList(ix.withdrawResolve, r, e); }
        ix.contradictionDirty = true;
      }
      if (type === 'refusal') ix.special.push(e);
      else if (type === 'think' && tags.includes('impression')) ix.special.push(e);
    }

    // byId：第一个带非空字符串 id 的事件（growthreview byIdMap / findContradictions 口径）。
    if (typeof e.id === 'string' && e.id !== '' && !ix.byId.has(e.id)) ix.byId.set(e.id, e);
    // C 增量主题状态：refs 计数（改口/行动）按事件增量维护，不重扫全量事件。
    if (ix.intState) integrationStateIngestRefs(ix, e);

    // bySeq：envelopeOf 命中用（第一个该 seq 且 body 非空的事件）。
    if (Number.isInteger(e.seq) && typeof e.body === 'string' && e.body.trim() !== '' && !ix.bySeq.has(e.seq)) ix.bySeq.set(e.seq, e);

    // 更正标记（envelopeOf.isCorrected 所需）：后续 superseded/invalidated 事件。
    if (tags.includes('superseded') || tags.includes('invalidated')) {
      if (Array.isArray(e.refs)) {
        const seen = new Set();
        for (const r of e.refs) if (typeof r === 'string' && !seen.has(r)) { seen.add(r); pushMapList(ix.corrections, r, e); }
      }
    }

    // 最近发言（relevantGrowth 的话题来源）；order 即事件顺序。
    if (type === 'utterance' && isObj(e.source) && e.source.kind !== 'her') ix.talks.push(e);
    else if (type === 'see' && isObj(e.source) && (e.source.kind === 'owner' || e.source.kind === 'other')) ix.talks.push(e);

    // turn 模式计数（非 her 的 utterance / see 的时间）。
    if (!isOfferEventX(e) && (type === 'utterance' || type === 'see')) {
      if (srcKind !== 'her' && srcKind !== undefined) {
        const t = msOf(e);
        if (Number.isFinite(t)) {
          ix.nonHerTimes.push(t);
          if (ix.nonHerTimesSorted && !ix.nonHerTimesDirty) {
            const arr = ix.nonHerTimesSorted; let lo = 0; let hi = arr.length;
            while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= t) lo = mid + 1; else hi = mid; }
            arr.splice(lo, 0, t);
          } else ix.nonHerTimesDirty = true;
        }
      }
    }

    // offer 状态（B3）。
    if (isOfferEventX(e)) ix.offers.push(e);
    if (type === OFFER_TYPE && !isIntegrationOffer(e) && Array.isArray(e.refs)) {
      const seen = new Set();
      for (const r of e.refs) if (typeof r === 'string' && !seen.has(r)) { seen.add(r); ix.offerCountByRef.set(r, (ix.offerCountByRef.get(r) || 0) + 1); }
    }

    // lastTouchedAt：不含系统 offer（原文按 type 排除，不看 source）。
    if (type !== OFFER_TYPE) {
      const t = msOf(e);
      if (Number.isFinite(t)) {
        if (typeof e.id === 'string') bumpTouched(ix, e.id, t);
        for (const key of ['refs', 'evidence_refs', 'counterevidence_refs']) {
          const arr = e[key];
          if (Array.isArray(arr)) for (const r of arr) if (typeof r === 'string') bumpTouched(ix, r, t);
        }
      }
    }

    // latestReviewOf：任何事件 refs 含 jid + (revise 带 verdict | tags 含 legacy-review)；seq 必须整数；严格更大才替换。
    if (Number.isInteger(e.seq)) {
      const refsArr = Array.isArray(e.refs) ? e.refs : [];
      let isReview = false;
      let reviewVerdict = null;
      if (type === 'revise') { const v = verdictOf(e.tags); if (v !== null) { isReview = true; reviewVerdict = v; } }
      else if (tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'))) { isReview = true; }
      if (isReview) {
        const seen = new Set();
        for (const r of refsArr) {
          if (typeof r !== 'string' || seen.has(r)) continue;
          seen.add(r);
          const cur = ix.latestReview.get(r);
          if (cur === undefined || e.seq > cur.seq) {
            ix.latestReview.set(r, { id: e.id, seq: e.seq, ts: typeof e.ts === 'string' ? e.ts : null, verdict: reviewVerdict });
          }
        }
      }
    }

    // ---- 判断 ----
    if (type === 'judgment') {
      if (!Number.isInteger(e.seq) || !(typeof e.id === 'string' && e.id !== '')) ix.trajFallback = true;
      if (e.refs !== undefined && (!Array.isArray(e.refs) || e.refs.some((x) => typeof x !== 'string'))) ix.trajFallback = true;
      if (typeof e.id === 'string' && e.id !== '' && !ix.allJudgmentFirst.has(e.id)) ix.allJudgmentFirst.set(e.id, e);
      if (srcKind === 'her' && typeof e.id === 'string' && e.id !== '' && !ix.judgmentFirst.has(e.id)) {
        ix.judgmentFirst.set(e.id, e);
        const eff = makeEff(ix, e);
        ix.effMap.set(e.id, eff);
        ix.effOrd.set(e.id, ix.effOrd.size);
        const lastEff = ix.effList[ix.effList.length - 1];
        if (lastEff !== undefined && (eff.seq ?? 0) < (lastEff.seq ?? 0)) ix.effListDirty = true;
        ix.effList.push(eff);
        ix.trajDirty = true; ix.relDirty = true;
        integrationStateIngestEff(ix, e.id);
      } else {
        ix.trajDirty = true;
      }
      if (Number.isInteger(e.seq) && typeof e.id === 'string' && e.id !== '') {
        if (ix.trajJudgments.length > 0 && e.seq < ix.trajJudgments[ix.trajJudgments.length - 1].seq) ix.trajJudgmentsDirty = true;
        ix.trajJudgments.push({ id: e.id, seq: e.seq, index });
      }
      return;
    }

    // ---- 修订（revise / revision / judgment-revised）----
    if (REVISION_TYPES.has(type)) {
      let rec = null; // 规范 revise 的 verdict；旧式修订 verdict=null
      if (type === 'revise') { const v = verdictOf(e.tags); if (v !== null) rec = { verdict: v }; }
      else rec = { verdict: null };
      const refsRaw = Array.isArray(e.refs) ? e.refs : [];
      if (rec !== null) {
        // bestRev（effectiveJudgmentOf）：只认规范 revise（带 verdict）；seq 非整数按 -Infinity；严格更大才替换（同 seq 先到者胜）。
        // bestRefined：最近一条带有效正文的 refined revise，单独决定 effectiveBody（confirmed 不回退正文）。
        // 旧式 revision / judgment-revised 仍进 revResolve 与轨迹，但不改 bestRev / bestRefined。
        const seq = Number.isInteger(e.seq) ? e.seq : -Infinity;
        const normative = rec.verdict !== null;
        const usableRefined = normative && rec.verdict === 'refined' && hasEffectiveRefinedBody(e);
        // P5-B：最近规范修订中的非空 scope 覆盖；无 scope 修订不动 bestScope（继承）。
        const evScope = normative ? scopeOfJudgment(e) : '';
        const seen = new Set();
        for (const r of refsRaw) {
          if (typeof r !== 'string' || seen.has(r)) continue;
          seen.add(r);
          if (!normative) continue;
          let changed = false;
          const cur = ix.bestRev.get(r);
          if (cur === undefined || seq > cur.seq) {
            ix.bestRev.set(r, { event: e, verdict: rec.verdict, seq });
            changed = true;
          }
          if (usableRefined) {
            const curRefined = ix.bestRefined.get(r);
            if (curRefined === undefined || seq > curRefined.seq) {
              ix.bestRefined.set(r, { event: e, seq });
              changed = true;
            }
          }
          if (evScope !== '') {
            const curScope = ix.bestScope.get(r);
            if (curScope === undefined || seq > curScope.seq) {
              ix.bestScope.set(r, { scope: evScope, id: typeof e.id === 'string' && e.id !== '' ? e.id : null, seq });
              changed = true;
            }
          }
          if (changed) refreshEff(ix, r);
        }
        // resolved() / inUnresolvedContradiction 的修订解析器：只认她的事件（her.some），raw refs 含即算。
        if (srcKind === 'her') {
          const seenRes = new Set();
          for (const r of refsRaw) {
            if (typeof r !== 'string' || seenRes.has(r)) continue;
            seenRes.add(r);
            pushMapList(ix.revResolve, r, e);
          }
        }
        ix.contradictionDirty = true;
        ix.relDirty = true;
      }
      // 轨迹 revisions：要求 seq 整数、id 非空字符串、refs 可读（undefined 或全字符串）；否则该账本走全量回退。
      if (!(Number.isInteger(e.seq) && typeof e.id === 'string' && e.id !== '' && refsValidForLink(e.refs))) {
        ix.trajFallback = true;
      } else if (rec !== null) {
        const seenTraj = new Set();
        for (const r of refsRaw) {
          if (typeof r !== 'string' || seenTraj.has(r)) continue;
          seenTraj.add(r);
          pushMapList(ix.revisionsByTarget, r, { id: e.id, seq: e.seq, verdict: type === 'revise' ? rec.verdict : null, index });
        }
      }
      ix.trajDirty = true;
      {
        const seenRef = new Set();
        for (const r of refsRaw) if (typeof r === 'string' && !seenRef.has(r)) { seenRef.add(r); integrationStateIngestEff(ix, r); }
      }
      return;
    }

    // ---- 行动 / 后果 ----
    if (type === 'action-observed' || type === 'outcome-observed') {
      if (!(Number.isInteger(e.seq) && typeof e.id === 'string' && e.id !== '' && refsValidForLink(e.refs))) {
        ix.trajFallback = true;
        ix.trajDirty = true;
        return;
      }
      const refs = e.refs === undefined ? [] : e.refs;
      if (type === 'action-observed') {
        const entry = { id: e.id, seq: e.seq, index };
        for (const r of refs) pushMapList(ix.actionsByTarget, r, entry);
        let set = ix.actionTargets.get(e.id);
        if (!set) { set = new Set(); ix.actionTargets.set(e.id, set); }
        for (const r of refs) set.add(r);
        // 先到的后果（outcome 在 action 之前）补挂到该 action 指到的判断上。
        const outs = ix.outcomesByActionRef.get(e.id);
        if (outs) {
          for (const r of refs) for (const o of outs) pushMapList(ix.outcomesByTarget, r, o);
        }
      } else {
        const entry = { id: e.id, seq: e.seq, refs: refs.slice(), index };
        for (const r of refs) {
          pushMapList(ix.outcomesByTarget, r, entry); // 直连：refs 含 judgment id
          pushMapList(ix.outcomesByActionRef, r, entry); // 经行动：refs 含 action id（行动可能先到或后到）
          const targets = ix.actionTargets.get(r);
          if (targets) for (const jid of targets) pushMapList(ix.outcomesByTarget, jid, entry);
        }
      }
      ix.trajDirty = true;
      {
        const seenRef = new Set();
        for (const r of refs) if (typeof r === 'string' && !seenRef.has(r)) { seenRef.add(r); integrationStateIngestEff(ix, r); }
      }
      return;
    }
  } catch {
    ix.degraded = true;
  }
}

export function createGrowthIndex(events) {
  const ix = {
    version: GROWTH_INDEX_VERSION,
    events: [],
    rawEvents: [],
    deleted: new Set(),
    repairStoppedRuptures: new Set(),
    degraded: false,
    trajFallback: false,
    byId: new Map(),
    bySeq: new Map(),
    corrections: new Map(),
    talks: [],
    // T-134：growth-relevant 增量派生（owner 最近发言 tail 5 / 要紧旧话候选与更正表）。
    ownerTalkTail: [],
    coreRows: [],
    coreCorrectedAt: new Map(),
    nonHerTimes: [],
    nonHerTimesDirty: false,
    offers: [],
    offerCountByRef: new Map(),
    touched: new Map(),
    latestReview: new Map(),
    judgmentFirst: new Map(),
    allJudgmentFirst: new Map(),
    bestRev: new Map(),
    bestRefined: new Map(),
    bestScope: new Map(),
    effMap: new Map(),
    effList: [],
    effOrd: new Map(),
    effListDirty: false,
    revResolve: new Map(),
    withdrawResolve: new Map(),
    actionsByTarget: new Map(),
    outcomesByTarget: new Map(),
    outcomesByActionRef: new Map(),
    actionTargets: new Map(),
    revisionsByTarget: new Map(),
    trajJudgments: [],
    trajJudgmentsDirty: false,
    special: [],
    contradictEvents: [],
    lastSeqSeen: -Infinity,
    willEvents: [],
    willPos: new Map(),
    herRefEvents: new Map(),
    // P5-D：关系修复回看的轻量增量表（互动 9 类 / 她的 repair-proposed / 非 her 明确新迹象 / 停止信号）。
    repairIndex: createRepairReviewIndex(),
    tsMs: [],
    recMs: [],
    // 追加日志（供「只重算受影响节」的输出缓存判断；有界，最多保留最近 APPEND_LOG_MAX 条）。
    appendLog: [],
    appendBase: 0,
    version: 0,
    // 惰性派生
    trajectoryCache: new Map(),
    trajDirty: true,
    trajResult: null,
    linkedResult: null,
    linkedItems: null,
    linkedDirty: true,
    pendingDirty: true,
    pendingSet: null,
    anchorDirty: true,
    anchorList: null,
    contradictionDirty: true,
    contradictionResult: null,
    materialDirty: true,
    materialByTarget: null,
    relDirty: true,
    relPool: null,
    relCache: new Map(),
    touchedDirty: true,
    sortedTouched: null,
    touchedOldChangedVersion: 0,
    fadeRiskVersion: 0,
    timeIndexDirty: true,
    tsIndex: null,
    recIndex: null,
    missedCache: new Map(),
    missedLast: null,
    // C（integration）派生缓存：候选按版本缓存；关系性/未整合经历按各自的追加计数增量失效；词面 token 按判断 id 复用。
    intCache: null,
    intCandCache: null,
    intTokenCache: new Map(),
    intPersonsCache: null,
    intUnsettledCache: null,
    intPersonsRev: 0,
    intUnsettledRev: 0,
    intState: createIntegrationState(),
  };
  // 与数组回看/调度同口径：删除闭包内的依赖事件与 deleted 标记不进入派生（真实入口已先裁剪，这里保证直接重建也一致）。
  const raw = Array.isArray(events) ? events.slice() : [];
  const filtered = reviewLiveEvents(raw);
  ix.events = filtered.live;
  ix.rawEvents = raw;
  ix.deleted = filtered.deleted instanceof Set ? filtered.deleted : new Set();
  ix.repairStoppedRuptures = filtered.repairStopped instanceof Set ? filtered.repairStopped : new Set();
  if (!Array.isArray(events)) ix.degraded = true;
  ix.events.forEach((e, i) => ingest(ix, e, i));
  if (ix.effListDirty) {
    ix.effList.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
    ix.effListDirty = false;
  }
  return attachIndexMethods(ix);
}

/** 追加事件是否可能改变删除闭包：只看新增事件本身与其直接引用/类型，不扫全本。 */
function absorbChangesDeletion(ix, event) {
  try {
    if (!isPlainObject(event)) return true;
    if (event.type === 'deleted') return true;
    const gone = ix.deleted instanceof Set ? ix.deleted : null;
    if (gone === null || gone.size === 0) return false;
    const id = event.id;
    if (typeof id === 'string' && id !== '' && gone.has(id)) return true;
    for (const key of ['refs', 'evidence_refs', 'counterevidence_refs']) {
      const refs = event[key];
      if (!Array.isArray(refs)) continue;
      for (const r of refs) if (typeof r === 'string' && gone.has(r)) return true;
    }
    return false;
  } catch { return true; }
}

/** 给索引对象挂方法（分开写便于阅读）。 */
function attachIndexMethods(ix) {
  ix.absorb = (event) => {
    // 原始事件另存一份（含已删标记），删除闭包变化时按原始集合重建可见派生；正常追加仍走原有增量路径。
    let rawEvents = ix.rawEvents;
    if (!Array.isArray(rawEvents)) { rawEvents = Array.isArray(ix.events) ? ix.events.slice() : []; ix.rawEvents = rawEvents; }
    if (!(ix.deleted instanceof Set)) ix.deleted = new Set();
    rawEvents.push(event);
    if (absorbChangesDeletion(ix, event)) {
      const prevVersion = Number.isFinite(ix.version) ? ix.version : 0;
      const filtered = reviewLiveEvents(rawEvents);
      const next = createGrowthIndex(filtered.live);
      for (const k of Object.keys(next)) {
        if (typeof next[k] === 'function') continue;
        try { ix[k] = next[k]; } catch { /* ignore */ }
      }
      ix.rawEvents = rawEvents;
      ix.deleted = filtered.deleted instanceof Set ? filtered.deleted : new Set();
      ix.repairStoppedRuptures = filtered.repairStopped instanceof Set ? filtered.repairStopped : new Set();
      // 保持缓存失效语义：版本只增不减，appendLog 放入本次触发事件（deleted 等会让缓存重算）。
      ix.appendBase = prevVersion;
      ix.appendLog = [event];
      ix.version = prevVersion + 1;
      return ix;
    }
    const index = ix.events.length;
    const hadEff = typeof (event && event.id) === 'string' && ix.judgmentFirst.has(event.id);
    const hadPool = ix.relPool !== null && ix.relDirty === false;
    const hadPending = ix.pendingSet !== null && ix.pendingDirty === false;
    const hadAnchors = ix.anchorList !== null && ix.anchorDirty === false;
    const hadLinked = ix.linkedItems !== null && ix.linkedDirty === false;
    // 追加前记下受影响 touched id 的旧值，供 sortedTouched（fade 缓存键）增量更新用。
    let touchedAffected = null;
    if (ix.sortedTouched !== null && ix.touchedDirty === false && isPlainObject(event) && event.type !== OFFER_TYPE) {
      const t = msOf(event);
      if (Number.isFinite(t)) {
        const ids = new Set();
        if (typeof event.id === 'string') ids.add(event.id);
        for (const key of ['refs', 'evidence_refs', 'counterevidence_refs']) {
          const arr = event[key];
          if (Array.isArray(arr)) for (const r of arr) if (typeof r === 'string') ids.add(r);
        }
        touchedAffected = [];
        for (const id of ids) touchedAffected.push({ id, old: ix.touched.get(id) });
      }
    }
    // 相关候选池的插入序按事件顺序（序=追加时 seq 单调增才与 effs 顺序一致）；乱序追加则整池重建。
    const monotonicSeq = Number.isInteger(event && event.seq) && event.seq > ix.lastSeqSeen;
    ix.appendLog.push(event);
    if (ix.appendLog.length > APPEND_LOG_MAX) {
      ix.appendLog.shift();
      ix.appendBase += 1;
    }
    ix.version = ix.appendBase + ix.appendLog.length;
    ix.events.push(event);
    ingest(ix, event, index);
    if (ix.effListDirty) {
      ix.effList.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
      ix.effListDirty = false;
    }
    insertTimeIndexOnAbsorb(ix, event, index);
    // ---- 增量维护：只动「本次事件可能改到」的判断 id 的轨迹 / 待补集合 / anchor / 已连线列表 ----
    const aff = affectedJudgmentIdsOnAbsorb(ix, event);
    for (const id of aff.traj) ix.trajectoryCache.delete(id);
    if (ix.trajDirty) ix.trajResult = null;
    // 已连线轨迹（presentGrowth 用）：新判断且 seq 单调（追加到末尾）→ 只算这一条；其余连线事件 → 标脏按需重建。
    if (hadLinked) {
      const isJudgment = isPlainObject(event) && event.type === 'judgment' && typeof event.id === 'string' && event.id !== '';
      if (isJudgment && monotonicSeq && !ix.trajFallback && !ix.degraded && !ix.linkedDirty) {
        const tr = ix.trajectoryFor(event.id);
        if (tr !== null && (tr.actions.length + tr.outcomes.length + tr.revisions.length) > 0) ix.linkedItems.push(tr);
      } else if (aff.traj.size > 0) {
        ix.linkedDirty = true; ix.linkedItems = null;
      }
    }
    // pending 集合（只含 effList 里的 her judgment id）
    if (hadPending) {
      for (const id of aff.traj) {
        const eff = ix.effMap.get(id);
        if (!eff) { ix.pendingSet.delete(id); continue; }
        const tr = ix.trajectoryFor(id);
        if (tr !== null && tr.pending === true && tr.actions.length > 0) ix.pendingSet.add(id); else ix.pendingSet.delete(id);
      }
      ix.pendingDirty = false;
    } else {
      ix.pendingDirty = true;
    }
    // anchor 有序表（仅现行判断；按 anchor 升序）
    if (hadAnchors) {
      for (const id of aff.anchor) updateAnchorEntry(ix, id);
      ix.anchorDirty = false;
    } else {
      ix.anchorDirty = true;
    }
    ix.contradictionDirty = ix.contradictEvents.length > 0 || ix.contradictionDirty;
    ix.materialDirty = true;
    // 相关候选池：常见追加（新判断 / 发言 / 行动 / 后果等）增量维护，不整池重建；改动现行表述或
    // 自述/未了事标签等复杂情况才标脏重建（追加后首次求值一次）。
    if (hadPool && monotonicSeq) {
      ix.relDirty = false;
      updateRelevancePoolOnAbsorb(ix, event, hadEff);
      if (ix.relDirty) ix.relCache.clear(); // 池要重建才清缓存；增量入池时保留旧结果，下一次查询按新增 occurrence 判定能否复用
    } else {
      ix.relDirty = true;
      ix.relCache.clear();
    }
    if (!isPlainObject(event)) {
      ix.touchedDirty = true; ix.sortedTouched = null;
      ix.touchedOldChangedVersion = ix.version;
      ix.fadeRiskVersion = ix.version;
    } else if (touchedAffected !== null) {
      for (const { id, old } of touchedAffected) {
        const cur = ix.touched.get(id);
        if (cur === old) continue;
        if (old !== undefined) ix.touchedOldChangedVersion = ix.version;
        if (old !== undefined) removeTouchedEntry(ix.sortedTouched, old, id);
        if (cur !== undefined) insertTouchedEntry(ix.sortedTouched, cur, id);
      }
      ix.touchedDirty = false;
    }
    // 淡出集合（isFaded：触点 + pending + 未处理矛盾）可能因追加而变的「风险版本」：
    // 连线事件（行动/后果/修订）、矛盾/撤回类事件、或存在 contradictions 时任何可能让 byId 补齐。
    if (isPlainObject(event)) {
      const evTags = Array.isArray(event.tags) ? event.tags : [];
      const evKind = isObj(event.source) ? event.source.kind : undefined;
      const withdrawJudgment = evKind === 'her' && event.type === 'judgment'
        && ['stance:withdraw', 'stance:reject', 'stance:withdrawn', 'stance:rejected'].some((t) => evTags.includes(t));
      if (LINK_TYPES.has(event.type) || evTags.includes('contradicts') || withdrawJudgment || ix.contradictEvents.length > 0) {
        ix.fadeRiskVersion = ix.version;
      }
    }
    ix.missedCache.clear();
    return ix;
  };

  // ---------- 基础 helper 的索引版本 ----------
  ix.effectiveJudgments = () => {
    if (ix.degraded) return effectiveJudgmentsFull(ix.events);
    if (ix.effListDirty) {
      ix.effList.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
      ix.effListDirty = false;
    }
    return ix.effList.map((e) => ({ ...e }));
  };
  ix.effectiveJudgmentOf = (id) => {
    if (ix.degraded) return effectiveJudgmentOfFull(ix.events, id);
    if (typeof id !== 'string') return null;
    const eff = ix.effMap.get(id);
    return eff ? { ...eff } : null;
  };
  ix.latestReviewOf = (id) => {
    if (ix.degraded) return latestReviewOfFull(ix.events, id);
    if (typeof id !== 'string') return null;
    const r = ix.latestReview.get(id);
    return r ? { ...r } : null;
  };
  ix.lastTouchedAt = (id) => {
    if (ix.degraded) return lastTouchedAtFull(ix.events, id);
    if (typeof id !== 'string') return NaN;
    const t = ix.touched.get(id);
    return t === undefined ? NaN : t;
  };
  ix.inUnresolvedContradiction = (id) => {
    if (ix.degraded) return inUnresolvedContradictionFull(ix.events, id);
    if (typeof id !== 'string') return false;
    return ensureContradictions(ix).unresolved.has(id);
  };
  ix.trajectoryFor = (id) => {
    if (ix.degraded || ix.trajFallback) return trajectoryForFull(ix.events, id);
    if (typeof id !== 'string') return null;
    if (ix.trajectoryCache.has(id)) return ix.trajectoryCache.get(id);
    const tr = computeTrajectory(ix, id);
    ix.trajectoryCache.set(id, tr);
    return tr;
  };
  ix.growthTrajectories = () => {
    if (ix.degraded || ix.trajFallback) return growthTrajectoriesFull(ix.events);
    ensureTrajectories(ix);
    return { items: ix.trajResult.items.slice(), problems: ix.trajResult.problems.slice() };
  };
  ix.isFaded = (id, opts = {}) => {
    if (ix.degraded) return isFadedFull(ix.events, id, opts);
    try {
      const o = isObj(opts) ? opts : {};
      const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
      const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : 90;
      const touched = ix.lastTouchedAt(id);
      if (!Number.isFinite(touched)) return false;
      if (nowMs - touched < fadeDays * DAY_MS) return false;
      const tr = ix.trajectoryFor(id);
      if (tr !== null && tr.pending === true && tr.actions.length > 0) return false;
      if (ix.inUnresolvedContradiction(id)) return false;
      return true;
    } catch { return false; }
  };
  ix.findContradictions = (opts = {}) => {
    if (ix.degraded) return findContradictionsFull(ix.events, opts);
    const o = isObj(opts) ? opts : {};
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 3;
    const res = ensureContradictions(ix).listFull;
    return res.slice(0, maxItems).map((c) => ({ ...c }));
  };
  ix.offerHistoryOf = (key, afterMs = 0) => {
    if (ix.degraded) return offerHistoryOfFull(ix.events, key, afterMs);
    let count = 0; let lastTs = null; let lastMs = -Infinity;
    for (const e of ix.offers) {
      if (offerKeyOfX(e) !== key) continue;
      const t = msOf(e);
      if (Number.isFinite(t) && t >= afterMs) count += 1;
      if (Number.isFinite(t) && t > lastMs) { lastMs = t; lastTs = e.ts; }
    }
    return { count, lastTs };
  };
  ix.findMissedTeachings = (opts = {}) => {
    if (ix.degraded) return findMissedTeachingsFull(ix.events, opts);
    return missedIndexed(ix, opts);
  };
  ix.relevantGrowth = (opts = {}) => {
    if (ix.degraded) return relevantGrowthFull(ix.events, opts);
    return relevantIndexed(ix, opts);
  };
  ix.reviewCandidates = (opts = {}) => {
    if (ix.degraded) return reviewCandidatesFull(ix.events, opts);
    return reviewCandidatesIndexed(ix, opts);
  };
  ix.scheduleReview = (settings, opts = {}) => {
    if (ix.degraded) return scheduleReviewFull(ix.events, settings, opts);
    return scheduleReviewIndexed(ix, settings, opts);
  };
  ix.effectiveJudgmentsFull = () => effectiveJudgmentsFull(ix.events);
  return ix;
}

/** 追加日志保留上限：超过后更旧的缓存条目按「不确定」处理（重算），不会读到被裁掉的增量。 */
export const APPEND_LOG_MAX = 1024;

// ---------------------------------------------------------------------------
// 轨迹（只在 trajFallback=false 的干净账本上走：所有 judgment seq 整数、id 非空、link refs 合法）
// ---------------------------------------------------------------------------
function computeTrajectory(ix, id) {
  const targetEvent = ix.allJudgmentFirst.get(id);
  if (targetEvent === undefined) return null;
  const targetSeq = targetEvent.seq;
  const orderOk = Number.isInteger(targetSeq);
  const tagsVal = Array.isArray(targetEvent.tags) ? targetEvent.tags : [];
  const refsRead = readRefs(targetEvent.refs);
  const target = { id, seq: targetSeq, stance: stanceOf(tagsVal), refs: refsRead.refs };
  const bySeqThenIndex = (a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index);
  if (!orderOk) {
    return { judgment: target, actions: [], outcomes: [], revisions: [], pending: true, problems: [] };
  }
  const rawActions = ix.actionsByTarget.get(id) || [];
  // 原实现：actionIds/actionSeq 用「过滤后、未排序（事件顺序）」的 actions 建 Map（同 id 后到者覆盖），之后再排序输出。
  const filteredActions = rawActions.filter((a) => targetSeq < a.seq);
  const actionIds = new Set(filteredActions.map((a) => a.id));
  const actionSeq = new Map(filteredActions.map((a) => [a.id, a.seq]));
  const actions = filteredActions.slice().sort(bySeqThenIndex);
  const rawOutcomes = ix.outcomesByTarget.get(id) || [];
  const seenOut = new Set();
  const linked = [];
  for (const o of rawOutcomes) {
    if (seenOut.has(o)) continue;
    seenOut.add(o);
    const direct = o.refs.includes(id) && targetSeq < o.seq;
    const viaAction = o.refs.some((r) => actionIds.has(r) && actionSeq.get(r) < o.seq);
    if (direct || viaAction) linked.push(o);
  }
  linked.sort(bySeqThenIndex);
  const rawRevisions = ix.revisionsByTarget.get(id) || [];
  const revisions = rawRevisions.filter((r) => targetSeq < r.seq).sort(bySeqThenIndex);
  return {
    judgment: target,
    actions: actions.map(({ id: aid, seq }) => ({ id: aid, seq })),
    outcomes: linked.map(({ id: oid, seq }) => ({ id: oid, seq })),
    revisions: revisions.map(({ id: rid, seq, verdict }) => ({ id: rid, seq, verdict })),
    pending: revisions.length === 0 && linked.length === 0,
    problems: [],
  };
}

/** 按 (seq, index) 排好序的 judgment 事件表（追加为单调 seq 时保持有序，不重排）。 */
function sortedTrajJudgments(ix) {
  if (ix.trajJudgmentsDirty) {
    ix.trajJudgments.sort((a, b) => (a.seq !== b.seq ? a.seq - b.seq : a.index - b.index));
    ix.trajJudgmentsDirty = false;
  }
  return ix.trajJudgments;
}

function ensureTrajectories(ix) {
  if (ix.trajResult !== null && !ix.trajDirty) return ix.trajResult;
  const judgments = sortedTrajJudgments(ix);
  const items = [];
  const problems = [];
  for (const { id } of judgments) {
    const t = ix.trajectoryFor(id);
    if (t === null) continue;
    if (t.problems.length > 0) {
      for (const p of t.problems) {
        if (!problems.some((q) => q.seq === p.seq && q.why === p.why)) problems.push(p);
      }
    }
    items.push(t);
  }
  ix.trajResult = { items, problems };
  ix.trajDirty = false;
  return ix.trajResult;
}

/** presentGrowth 用的已连线轨迹（按 judgment 事件顺序；追加新判断时增量 push，其余连线事件按需重建）。 */
function ensureLinkedItems(ix) {
  if (ix.linkedItems !== null && !ix.linkedDirty) return ix.linkedItems;
  const judgments = sortedTrajJudgments(ix);
  const items = [];
  for (const { id } of judgments) {
    const t = ix.trajectoryFor(id);
    if (t !== null && (t.actions.length + t.outcomes.length + t.revisions.length) > 0) items.push(t);
  }
  ix.linkedItems = items;
  ix.linkedDirty = false;
  return items;
}

/** presentGrowth 用：只取已连上行动/后果/修订的轨迹（linked = actions+outcomes+revisions > 0），保持原顺序。 */
function linkedTrajectories(ix) {
  if (ix.degraded || ix.trajFallback) {
    const all = growthTrajectoriesFull(ix.events);
    return (all.items || []).filter((t) => t.actions.length + t.outcomes.length + t.revisions.length > 0);
  }
  return ensureLinkedItems(ix);
}

/** 追加事件可能改到的判断 id：轨迹相关（判断自身/行动/后果/修订）与 anchor 相关（含 latestReview 变化的 refs）。 */
function affectedJudgmentIdsOnAbsorb(ix, event) {
  const traj = new Set();
  const anchor = new Set();
  try {
    if (!isPlainObject(event)) return { traj, anchor };
    const type = event.type;
    const tags = Array.isArray(event.tags) ? event.tags : [];
    const refs = Array.isArray(event.refs) ? event.refs.filter((r) => typeof r === 'string') : [];
    if (type === 'judgment') {
      if (typeof event.id === 'string' && event.id !== '') traj.add(event.id);
    } else if (type === 'action-observed') {
      for (const r of refs) traj.add(r);
    } else if (type === 'outcome-observed') {
      for (const r of refs) {
        traj.add(r);
        const targets = ix.actionTargets.get(r);
        if (targets) for (const jid of targets) traj.add(jid);
      }
    } else if (REVISION_TYPES.has(type)) {
      for (const r of refs) traj.add(r);
    }
    for (const id of traj) anchor.add(id);
    if (type === 'judgment' && isObj(event.source) && event.source.kind === 'her' && typeof event.id === 'string' && event.id !== '') anchor.add(event.id);
    // latestReviewOf 可能变化的 refs（revise 带 verdict 的已在 traj；legacy-review 任何事件）。
    if (Number.isInteger(event.seq) && (type === 'revise' ? verdictOf(event.tags) !== null : tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review')))) {
      for (const r of refs) anchor.add(r);
    }
  } catch { /* ignore */ }
  return { traj, anchor };
}

/** 在 anchor 有序表里就地更新一个判断（追加事件影响到的 id；O(log J + 局部搬家)）。 */
function updateAnchorEntry(ix, id) {
  if (typeof id !== 'string' || ix.anchorList === null) return;
  const list = ix.anchorList;
  const idx = list.findIndex((x) => x.eff.id === id);
  if (idx >= 0) list.splice(idx, 1);
  const eff = ix.effMap.get(id);
  if (!eff || eff.current !== true) return;
  const anchor = reviewAnchorMsIx(ix, id, eff.ts);
  let lo = 0; let hi = list.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].anchor <= anchor) lo = mid + 1; else hi = mid; }
  list.splice(lo, 0, { anchor, eff });
}

function ensurePending(ix) {
  if (ix.pendingSet !== null && !ix.pendingDirty) return ix.pendingSet;
  const set = new Set();
  for (let i = 0; i < ix.effList.length; i += 1) {
    const eff = ix.effList[i];
    const tr = ix.trajectoryFor(eff.id);
    if (tr !== null && tr.pending === true && tr.actions.length > 0) set.add(eff.id);
  }
  ix.pendingSet = set;
  ix.pendingDirty = false;
  return set;
}

// ---------------------------------------------------------------------------
// 矛盾（未处理 / 已处理）
// ---------------------------------------------------------------------------
function ensureContradictions(ix) {
  if (ix.contradictionResult !== null && !ix.contradictionDirty) return ix.contradictionResult;
  const listFull = [];
  const unresolved = new Set();
  const bList = ix.contradictEvents;
  if (bList.length === 0) {
    ix.contradictionResult = { listFull, unresolved };
    ix.contradictionDirty = false;
    return ix.contradictionResult;
  }
  const revsOf = (bId) => ix.revResolve.get(bId) || [];
  const withOf = (bId) => ix.withdrawResolve.get(bId) || [];
  // inUnresolvedContradiction 口径：resolver seq 必须是整数。
  const resolvedStrict = (bId, bSeq) => {
    for (const e of revsOf(bId)) { if (Number.isInteger(e.seq) && e.seq > bSeq) return true; }
    for (const e of withOf(bId)) { if (Number.isInteger(e.seq) && e.seq > bSeq) return true; }
    return false;
  };
  // findContradictions 口径：seq 是 number 且更大即可。
  const resolvedLoose = (bId, bSeq) => {
    for (const e of revsOf(bId)) { if (typeof e.seq === 'number' && e.seq > bSeq) return true; }
    for (const e of withOf(bId)) { if (typeof e.seq === 'number' && e.seq > bSeq) return true; }
    return false;
  };
  for (const b of bList) {
    const tags = Array.isArray(b.tags) ? b.tags : [];
    const refs = Array.isArray(b.refs) ? b.refs : [];
    // --- findContradictions（loose）---
    const bSeqLoose = typeof b.seq === 'number' ? b.seq : 0;
    for (const aid of refs) {
      const a = ix.byId.get(aid);
      if (a === undefined) continue;
      if (resolvedLoose(b.id, bSeqLoose)) break;
      listFull.push({ a: aid, b: b.id, aText: clip(a.body, 90), bText: clip(b.body, 90), aTs: a.ts, bTs: b.ts });
      break;
    }
    // --- inUnresolvedContradiction（strict）---
    const bSeqStrict = Number.isInteger(b.seq) ? b.seq : 0;
    if (resolvedStrict(b.id, bSeqStrict)) continue;
    let anyExisting = false;
    for (const aid of refs) if (ix.byId.has(aid)) { anyExisting = true; break; }
    if (anyExisting && typeof b.id === 'string') unresolved.add(b.id);
    for (const r of refs) if (typeof r === 'string' && r !== b.id) unresolved.add(r);
  }
  ix.contradictionResult = { listFull, unresolved };
  ix.contradictionDirty = false;
  return ix.contradictionResult;
}

// ---------------------------------------------------------------------------
// envelope 引用（reviewCandidates 的 quoteOf / sideOf / newMaterialOf）
// ---------------------------------------------------------------------------
function quoteOfIx(ix, event) {
  try {
    if (!isObj(event)) return null;
    if (sourceKindOf(event) === 'her') {
      const body = typeof event.body === 'string' ? flat(event.body) : '';
      return body === '' ? null : body;
    }
    const seq = event.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) return null;
    if (!Number.isInteger(seq)) return null; // envelopeOf 的 readHitSeq 要求整数
    const ev = ix.bySeq.get(seq);
    if (ev === undefined) return null;
    const corrections = ix.corrections.get(ev.id) || [];
    const env = envelopeOf([ev, ...corrections], { seq });
    if (env === null || !isObj(env) || typeof env.text !== 'string' || env.text === '') return null;
    return flat(env.text);
  } catch { return null; }
}
function effectiveTextOfIx(ix, event, id) {
  try {
    const eff = ix.effectiveJudgmentOf(id);
    if (eff !== null && typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '') return flat(eff.effectiveBody);
  } catch { /* 回落原文 */ }
  return quoteOfIx(ix, event);
}
function sideOfIx(ix, judgmentEvent) {
  try {
    const quote = (e) => quoteOfIx(ix, e);
    const evidenceText = evidenceTextOf(ix.byId, judgmentEvent && judgmentEvent.evidence_refs, quote);
    const counterText = evidenceTextOf(ix.byId, judgmentEvent && judgmentEvent.counterevidence_refs, quote);
    const eff = isObj(judgmentEvent) ? ix.effectiveJudgmentOf(judgmentEvent.id) : null;
    const revEvidenceText = evidenceTextOf(ix.byId, eff && eff.revision_evidence_refs, quote);
    const revCounterText = evidenceTextOf(ix.byId, eff && eff.revision_counterevidence_refs, quote);
    const tags = tagsOf(judgmentEvent);
    const uncertainty = (tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length);
    const revIds = [...(Array.isArray(eff && eff.revision_evidence_refs) ? eff.revision_evidence_refs : []),
      ...(Array.isArray(eff && eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : [])];
    return { evidenceText, counterText, uncertainty, revEvidenceText, revCounterText, revIds };
  } catch { return { evidenceText: '', counterText: '', uncertainty: '', revEvidenceText: '', revCounterText: '', revIds: [] }; }
}
function ensureMaterial(ix) {
  if (!ix.materialDirty && ix.materialByTarget !== null) return ix.materialByTarget;
  const map = new Map();
  for (let i = 0; i < ix.events.length; i += 1) {
    const e = ix.events[i];
    if (!isObj(e) || isOfferEventX(e)) continue;
    const t = msOf(e);
    if (!Number.isFinite(t)) continue;
    const ids = new Set();
    for (const key of ['refs', 'evidence_refs', 'counterevidence_refs']) {
      const arr = e[key];
      if (Array.isArray(arr)) for (const r of arr) if (typeof r === 'string' && r !== e.id) ids.add(r);
    }
    for (const id of ids) pushMapList(map, id, e);
  }
  ix.materialByTarget = map;
  ix.materialDirty = false;
  return map;
}
function newMaterialOfIx(ix, jid, afterMs, max = 2) {
  const out = [];
  try {
    const map = ensureMaterial(ix);
    const list = map.get(jid) || [];
    for (const e of list) {
      if (out.length >= max) break;
      const t = msOf(e);
      if (!Number.isFinite(t) || t <= afterMs) continue;
      const text = quoteOfIx(ix, e);
      if (text === null) continue;
      out.push({ id: e.id, text });
    }
  } catch { /* ignore */ }
  return out;
}
function reviewAnchorMsIx(ix, judgmentId, judgmentTs) {
  try {
    const r = ix.latestReviewOf(judgmentId);
    if (r !== null) { const t = Date.parse(str(r.ts)); if (Number.isFinite(t)) return t; }
  } catch { /* ignore */ }
  const t = Date.parse(str(judgmentTs));
  return Number.isFinite(t) ? t : 0;
}

// ---------------------------------------------------------------------------
// 教了没记：按时间窗口分桶缓存。
// ---------------------------------------------------------------------------
function ensureTimeIndex(ix) {
  if (!ix.timeIndexDirty && ix.tsIndex !== null && ix.recIndex !== null) return;
  const tsArr = [];
  const recArr = [];
  for (let i = 0; i < ix.events.length; i += 1) {
    const e = ix.events[i];
    if (!isObj(e)) continue;
    const tags = tagsOf(e);
    if (tags.includes('old-account')) continue;
    const t = msOf(e);
    const r = recordedMsOf(e);
    if (Number.isFinite(t)) tsArr.push({ t, i });
    if (Number.isFinite(r)) recArr.push({ t: r, i });
  }
  tsArr.sort((a, b) => (a.t - b.t) || (a.i - b.i));
  recArr.sort((a, b) => (a.t - b.t) || (a.i - b.i));
  ix.tsIndex = tsArr;
  ix.recIndex = recArr;
  ix.timeIndexDirty = false;
}

/** 追加时把新事件按 (t, index) 插入已建好的时间排序数组（missed 的窗口边界键仍有效；不重建 O(N)）。 */
function insertTimeIndexOnAbsorb(ix, event, index) {
  if (ix.timeIndexDirty || ix.tsIndex === null || ix.recIndex === null) { ix.timeIndexDirty = true; ix.tsIndex = null; ix.recIndex = null; return; }
  if (!isObj(event)) { ix.timeIndexDirty = true; ix.tsIndex = null; ix.recIndex = null; return; }
  try {
    if (tagsOf(event).includes('old-account')) return;
    const t = ix.tsMs[index]; const r = ix.recMs[index];
    const ins = (arr, val) => {
      let lo = 0; let hi = arr.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= val) lo = mid + 1; else hi = mid; }
      arr.splice(lo, 0, { t: val, i: index });
    };
    if (Number.isFinite(t)) ins(ix.tsIndex, t);
    if (Number.isFinite(r)) ins(ix.recIndex, r);
  } catch { ix.timeIndexDirty = true; ix.tsIndex = null; ix.recIndex = null; }
}
function lowerBoundT(arr, v) { let lo = 0; let hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].t < v) lo = mid + 1; else hi = mid; } return lo; }
function upperBoundT(arr, v) { let lo = 0; let hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= v) lo = mid + 1; else hi = mid; } return lo; }
const MISSED_ACK_RE = /(记住了|记着|记了|记下|明白了|懂了|知道了|答应了|我答应|我会记住|落账|写进账|记到账|刻在账|往后我.{0,12}记|以后我.{0,12}记|认这句|我认这句|认真学就是|我会拒绝)/;
const MISSED_TEACH_RE = /(记住|记着|别忘了|答应我|约定|以后(?:要|别|不|都|就)|下次(?:要|别|不)|不许|不可以|不要一味|要有|得先|也要学会|给我好好记住|要有礼貌|认真学)/;
const MISSED_GROWTH_TYPES = new Set(['judgment', 'revise', 'refusal', 'promise', 'question', 'relation', 'milestone', 'impression', 'action-observed', 'outcome-observed', 'revision', 'judgment-revised']);
const MISSED_GROWTH_TAGS = new Set(['self-statement', 'impression', 'promise', 'question', 'relation', 'milestone', 'reflect']);
const missedIsOwner = (e) => isObj(e) && (e.type === 'utterance' || e.type === 'see') && isObj(e.source) && e.source.kind === 'owner';
const missedIsHerTalk = (e) => isObj(e) && e.type === 'utterance' && isObj(e.source) && e.source.kind === 'her';
const missedIsGrowthRecord = (e) => {
  if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') return false;
  const tags = tagsOf(e);
  if (tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'))) return false;
  if (MISSED_GROWTH_TYPES.has(e.type)) return true;
  return tags.some((t) => MISSED_GROWTH_TAGS.has(t));
};
const missedClip = (text, max) => { const f = str(text).replace(/\s+/g, ' ').trim(); return f.length > max ? `${f.slice(0, max - 1)}…` : f; };

function missedIndexed(ix, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const lookbackDays = Number.isFinite(o.lookbackDays) && o.lookbackDays > 0 ? o.lookbackDays : 14;
    const ackWindowMin = Number.isFinite(o.ackWindowMin) && o.ackWindowMin > 0 ? o.ackWindowMin : 30;
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 5;
    const sinceMs = nowMs - lookbackDays * DAY_MS;
    ensureTimeIndex(ix);
    const loTs = lowerBoundT(ix.tsIndex, sinceMs);
    const hiTs = upperBoundT(ix.tsIndex, nowMs);
    const loRec = lowerBoundT(ix.recIndex, sinceMs);
    const hiRec = upperBoundT(ix.recIndex, nowMs);
    const key = `${loTs},${hiTs},${loRec},${hiRec},${ackWindowMin},${maxItems}`;
    const hit = ix.missedCache.get(key);
    if (hit !== undefined) return hit.map((x) => ({ ...x }));
    // 追加增量复用：同 now/since/ackWindow/maxItems 下，若新增事件不改变「候选/回复/已补记」判定，直接复用上次结果
    // （新判断补记只在其 recordedAt 晚于某候选 owner 且落在 30 分钟窗口或 refs 指回 owner 时才可能改结果）。
    const last = ix.missedLast;
    if (last && last.sinceMs === sinceMs && last.nowMs === nowMs && last.ackWindowMin === ackWindowMin && last.maxItems === maxItems
      && last.version <= ix.version && last.version >= ix.appendBase) {
      let affected = false;
      for (let ai = last.version - ix.appendBase; ai < ix.appendLog.length; ai += 1) {
        const e = ix.appendLog[ai];
        if (!isObj(e)) { affected = true; break; }
        const etags = tagsOf(e);
        if (etags.includes('old-account')) continue;
        const et = msOf(e); const er = recordedMsOf(e);
        const inWin = (Number.isFinite(et) && et >= sinceMs && et <= nowMs) || (Number.isFinite(er) && er >= sinceMs && er <= nowMs);
        if (!inWin) continue;
        if (missedIsOwner(e) || missedIsHerTalk(e)) { affected = true; break; }
        if (missedIsGrowthRecord(e)) {
          const t = er;
          let touches = false;
          for (const c of last.candidates) {
            if (t > c.ownerMs && (t <= c.windowEnd || (c.ownerId !== null && Array.isArray(e.refs) && e.refs.includes(c.ownerId)))) { touches = true; break; }
          }
          if (touches) { affected = true; break; }
          continue;
        }
        // 其它事件不参与「下一条主人消息 / 她的话 / 成长记录」扫描，窗口集合变化不影响结果。
      }
      if (!affected) {
        ix.missedCache.set(key, last.result);
        if (ix.missedCache.size > 16) ix.missedCache.delete(ix.missedCache.keys().next().value);
        ix.missedLast = { ...last, version: ix.version };
        return last.result.map((x) => ({ ...x }));
      }
    }
    // 用预解析时间数组按窗口过滤（纯数值、保持原数组顺序；无 Date.parse / Set / sort）。
    const evs = ix.events; const tsMs = ix.tsMs; const recMs = ix.recMs;
    const list = [];
    for (let i = 0; i < evs.length; i += 1) {
      const e = evs[i];
      if (!isObj(e)) continue;
      if (tagsOf(e).includes('old-account')) continue;
      const t = tsMs[i]; const r = recMs[i];
      if ((Number.isFinite(t) && t >= sinceMs && t <= nowMs) || (Number.isFinite(r) && r >= sinceMs && r <= nowMs)) list.push(e);
    }
    // 以下与原 findMissedTeachings 同逻辑（list 已按原数组顺序、不含 old-account / 窗口外）。
    const found = [];
    const candidates = [];
    for (let i = 0; i < list.length && found.length < maxItems; i += 1) {
      const owner = list[i];
      if (!missedIsOwner(owner)) continue;
      const ownerText = missedClip(owner.body, 500);
      if (ownerText.length < 4 || !MISSED_TEACH_RE.test(ownerText)) continue;
      if (/[？?]\s*$/.test(ownerText) && !ownerText.includes('记住')) continue;
      let reply = null;
      let herSeen = 0;
      for (let j = i + 1; j < list.length; j += 1) {
        const x = list[j];
        if (missedIsOwner(x)) break;
        if (!missedIsHerTalk(x)) continue;
        if (isToolFailureReceipt(x)) continue; // G3：工具失败回执不是她口头应下
        herSeen += 1;
        if (MISSED_ACK_RE.test(str(x.body))) { reply = x; break; }
        if (herSeen >= 3) break;
      }
      if (reply === null) continue;
      const ownerMs = msOf(owner);
      const windowEnd = ownerMs + ackWindowMin * 60000;
      const ownerId = typeof owner.id === 'string' && owner.id !== '' ? owner.id : null;
      candidates.push({ ownerId, ownerMs, windowEnd });
      let wrote = false;
      for (const x of list) {
        if (!missedIsGrowthRecord(x)) continue;
        const t = recordedMsOf(x);
        if (t <= ownerMs) continue;
        const inWindow = t <= windowEnd;
        const refsBack = ownerId !== null && Array.isArray(x.refs) && x.refs.includes(ownerId);
        if (inWindow || refsBack) { wrote = true; break; }
      }
      if (wrote) continue;
      if (typeof owner.id !== 'string' || owner.id === '') continue;
      found.push({
        ownerId: owner.id,
        ownerSeq: Number.isInteger(owner.seq) ? owner.seq : null,
        ownerTs: owner.ts,
        ownerText: missedClip(owner.body, 120),
        replyId: typeof reply.id === 'string' ? reply.id : null,
        replyText: missedClip(reply.body, 80),
      });
    }
    ix.missedCache.set(key, found);
    if (ix.missedCache.size > 16) ix.missedCache.delete(ix.missedCache.keys().next().value);
    ix.missedLast = { result: found.slice(0), candidates, nowMs, sinceMs, ackWindowMin, maxItems, version: ix.version };
    return found.map((x) => ({ ...x }));
  } catch { return []; }
}

// ---------------------------------------------------------------------------
// relevantGrowth：词面倒排索引 + 候选池（按索引版本缓存；warm 不重扫）。
// ---------------------------------------------------------------------------
/** 往相关候选池追加一个候选（建池与增量吸收共用）；无效 id/正文按原 add 的早退口径跳过。 */
function poolPush(ix, kind, label, id, body, ts, seq) {
  const pool = ix.relPool;
  if (!pool) return;
  if (typeof id !== 'string' || id === '' || typeof body !== 'string' || body.trim() === '') return;
  const tokens = memoryTokens(body);
  const idx = pool.occs.length;
  pool.occs.push({ kind, label, id, key: `${kind}:${id}`, text: clip(body, 100), ts, seq: Number.isFinite(seq) ? seq : 0, ord: idx, tokens });
  for (const tok of tokens.pos) pushMapList(pool.posPost, tok, idx);
  for (const tok of tokens.neg) pushMapList(pool.negPost, tok, idx);
  pushMapList(pool.byIdPost, id, idx);
}

function ensureRelevancePool(ix) {
  if (!ix.relDirty && ix.relPool !== null) return ix.relPool;
  ix.relCache.clear();
  ix.relPool = { occs: [], posPost: new Map(), negPost: new Map(), byIdPost: new Map() };
  const effs = ix.effectiveJudgments();
  for (const eff of effs) {
    if (eff.current !== true) continue;
    const j = ix.byId.get(eff.id);
    if (!j) continue;
    poolPush(ix, 'judgment', '判断', eff.id, eff.effectiveBody, j.ts, j.seq);
  }
  // 现行性（P3）：与 presentImpressions / presentSelf 同口径——refuted / 已改口 / 撤回的不入池，refined 用修订正文。
  for (const b of boundaries(ix.events).items) {
    if (b.status === 'revised' || b.status === 'refuted') continue;
    poolPush(ix, 'refusal', '不接的', b.id, b.body, b.ts, b.seq);
  }
  for (const it of impressions(ix.events).items) {
    if (it.status !== 'stated') continue;
    poolPush(ix, 'impression', '印象', it.id, it.body, it.ts, it.seq);
  }
  for (const st of selfStatements(ix.events).statements) {
    if (st.status === 'revised' || st.status === 'refuted') continue;
    poolPush(ix, 'self', '说过', st.id, st.body, st.ts, st.seq);
  }
  let latestTs = 0;
  for (const e of ix.events) { if (e && typeof e.ts === 'string') { const t = Date.parse(e.ts); if (Number.isFinite(t) && t > latestTs) latestTs = t; } }
  const selfCut = latestTs - 7 * 86400000;
  for (const e of ix.events) {
    if (!(e && e.type === 'utterance' && e.source && e.source.kind === 'her' && typeof e.body === 'string' && e.body.trim() !== '')) continue;
    if (isToolFailureReceipt(e)) continue; // G3：工具失败回执不当她的旧话/承诺
    const t = Date.parse(e.ts);
    if (!Number.isFinite(t) || t < selfCut) continue;
    poolPush(ix, 'utterance', '自己说过', e.id, e.body, e.ts, e.seq);
  }
  try {
    const oi = openItems(ix.events);
    for (const p of Array.isArray(oi.promises) ? oi.promises : []) poolPush(ix, 'promise', '答应过的', p.id, p.body, p.ts, p.seq);
    for (const q of Array.isArray(oi.questions) ? oi.questions : []) poolPush(ix, 'question', '没回音的', q.id, q.body, q.ts, q.seq);
  } catch { /* 未了事读不到就只挑别的 */ }
  ix.relDirty = false;
  return ix.relPool;
}

/** 追加后尝试增量维护相关候选池；改到现行表述（revise）或自述/未了事（self-statement、promise-*、question-* 标签）等
 *  会改变既有候选集合/正文的情况标脏，下一次求值整池重建（一次性）。 */
function updateRelevancePoolOnAbsorb(ix, event, hadEff) {
  try {
    if (!isPlainObject(event)) { ix.relDirty = true; return; }
    const srcKind = isObj(event.source) ? event.source.kind : undefined;
    const tags = Array.isArray(event.tags) ? event.tags : [];
    const type = event.type;
    if (type === 'revise' || type === 'revision' || type === 'judgment-revised') { ix.relDirty = true; return; }
    // 自述/印象/未了事：改到现行集合（含无 verdict 的旧式 revise 兼容）→ 标脏整池重建，避免旧条被增量误收。
    const touchesSelfOrOpen = srcKind === 'her' && tags.some((t) => typeof t === 'string' && (t === 'self-statement' || t === 'impression' || t === 'promise' || t === 'question' || t.startsWith('promise-') || t.startsWith('question-')));
    if (touchesSelfOrOpen) { ix.relDirty = true; return; }
    if (type === 'utterance' && srcKind === 'her' && typeof event.body === 'string' && event.body.trim() !== '') {
      if (!isToolFailureReceipt(event)) poolPush(ix, 'utterance', '自己说过', event.id, event.body, event.ts, event.seq);
      return;
    }
    if (type === 'judgment') {
      if (srcKind === 'her' && !hadEff) {
        const eff = ix.effMap.get(event.id);
        const j = ix.byId.get(event.id);
        if (eff && eff.current === true && j) poolPush(ix, 'judgment', '判断', eff.id, eff.effectiveBody, j.ts, j.seq);
      }
      return;
    }
    if (type === 'refusal' && srcKind === 'her') { poolPush(ix, 'refusal', '不接的', event.id, event.body, event.ts, event.seq); return; }
    // 其它（utterance/see 话题、行动、后果、offer 等）不改变候选集合/正文。
  } catch { ix.relDirty = true; }
}

/** 按 lastTouchedAt 升序的 (t, id) 表：用于把 now/fadeDays 归约成「淡出集合大小 k」做缓存键。 */
function removeTouchedEntry(arr, t, id) {
  let lo = 0; let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t < t || (arr[mid].t === t && arr[mid].id < id)) lo = mid + 1; else hi = mid;
  }
  while (lo < arr.length && arr[lo].t === t) {
    if (arr[lo].id === id) { arr.splice(lo, 1); return; }
    lo += 1;
  }
}
function insertTouchedEntry(arr, t, id) {
  let lo = 0; let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].t < t || (arr[mid].t === t && arr[mid].id < id)) lo = mid + 1; else hi = mid;
  }
  arr.splice(lo, 0, { t, id });
}

function ensureSortedTouched(ix) {
  if (!ix.touchedDirty && ix.sortedTouched !== null) return ix.sortedTouched;
  const arr = [];
  for (const [id, t] of ix.touched) arr.push({ t, id });
  arr.sort((a, b) => (a.t - b.t) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  ix.sortedTouched = arr;
  ix.touchedDirty = false;
  return arr;
}
function fadedCountAt(ix, threshold) {
  const arr = ensureSortedTouched(ix);
  let lo = 0; let hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= threshold) lo = mid + 1; else hi = mid; }
  return lo;
}

function relevantIndexed(ix, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 4;
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : reviewSettingsOfOrig(o.settings).fadeDays;
    const talks = ix.talks;
    const recent = talks.slice(-5);
    const recentTalk = recent.map((e) => str(e.body)).join(' ');
    const explicitRefs = new Set();
    for (const e of recent) {
      const refs = [...(Array.isArray(e.refs) ? e.refs : []), ...(Array.isArray(e.evidence_refs) ? e.evidence_refs : [])];
      for (const r of refs) if (typeof r === 'string' && r !== '') explicitRefs.add(r);
    }
    // 输出只依赖：最近 5 条发言（文本+显式引用）、maxItems、fadeDays、以及「淡出集合大小 k」。
    // 同一 step 的 assemble→refresh / 账本未变时直接复用；追加后若新 occurrence 都不进候选且淡出/待补/矛盾风险未变，
    // 也可沿用旧结果（只推进版本）；否则落到下面整次重算。
    const query = memoryTokens(recentTalk);
    const k = fadedCountAt(ix, nowMs - fadeDays * DAY_MS);
    const expKey = [...explicitRefs].sort().join('\u0001');
    const cacheKey = `${recentTalk}\u0000${expKey}\u0000${maxItems}\u0000${fadeDays}\u0000${k}\u0000${Math.floor(nowMs / 3600000)}`;
    const relHit = ix.relCache.get(cacheKey);
    if (relHit !== undefined) {
      if (relHit.version === ix.version) {
        ix.relCache.delete(cacheKey); ix.relCache.set(cacheKey, relHit);
        return relHit.out.map((c) => ({ ...c }));
      }
      if (relHit.alwaysEmpty) {
        relHit.version = ix.version;
        ix.relCache.delete(cacheKey); ix.relCache.set(cacheKey, relHit);
        return [];
      }
      const poolNow = ix.relPool;
      if (relHit.version >= ix.touchedOldChangedVersion && relHit.version >= ix.fadeRiskVersion
        && poolNow !== null && relHit.pool === poolNow && poolNow.occs.length >= relHit.occsLen) {
        let mayAffect = false;
        const totalHit = relHit.total;
        for (let oi = relHit.occsLen; oi < poolNow.occs.length; oi += 1) {
          const occ = poolNow.occs[oi];
          let hit = 0;
          for (const t of relHit.posTokens) if (occ.tokens.pos.has(t)) hit += 1;
          for (const t of relHit.negTokens) if (occ.tokens.neg.has(t)) hit += 1;
          let score = totalHit > 0 ? hit / totalHit : 0;
          if (relHit.expSet.has(occ.id)) score += 2;
          if (!(score > 0)) continue;
          if (occ.kind === 'utterance') { mayAffect = true; break; }
          if (occ.kind === 'judgment') {
            const tv = ix.touched.get(occ.id);
            if (tv === undefined || nowMs - tv >= fadeDays * DAY_MS) { if (ix.isFaded(occ.id, { nowMs, fadeDays })) continue; }
          }
          mayAffect = true; break;
        }
        if (!mayAffect) {
          relHit.version = ix.version;
          relHit.occsLen = poolNow.occs.length;
          ix.relCache.delete(cacheKey); ix.relCache.set(cacheKey, relHit);
          return relHit.out.map((c) => ({ ...c }));
        }
      }
    }
    if (query.pos.size === 0 && query.neg.size === 0 && explicitRefs.size === 0) {
      ix.relCache.set(cacheKey, { out: [], version: ix.version, alwaysEmpty: true, pool: null, occsLen: 0, posTokens: [], negTokens: [], expSet: new Set(), total: 0 });
      if (ix.relCache.size > 16) ix.relCache.delete(ix.relCache.keys().next().value);
      return [];
    }
    const pool = ensureRelevancePool(ix);
    const total = query.pos.size + query.neg.size;
    const occs = pool.occs;
    const n = occs.length;
    let hitsBuf = ix._relHits;
    if (!hitsBuf || hitsBuf.length < n) {
      hitsBuf = ix._relHits = new Int32Array(Math.max(n, 16));
      ix._relExp = new Int32Array(Math.max(n, 16));
      ix._relGen = 0;
    }
    const expBuf = ix._relExp;
    let gen = (ix._relGen = (ix._relGen || 0) + 1);
    if (gen >= 0x7ffffffe) { expBuf.fill(0); gen = ix._relGen = 1; }
    const touched = [];
    for (const q of query.pos) {
      const list = pool.posPost.get(q);
      if (list) for (let k = 0; k < list.length; k += 1) { const idx = list[k]; if (hitsBuf[idx] === 0) touched.push(idx); hitsBuf[idx] += 1; }
    }
    for (const q of query.neg) {
      const list = pool.negPost.get(q);
      if (list) for (let k = 0; k < list.length; k += 1) { const idx = list[k]; if (hitsBuf[idx] === 0) touched.push(idx); hitsBuf[idx] += 1; }
    }
    const touchedExp = [];
    for (const id of explicitRefs) {
      const list = pool.byIdPost.get(id);
      if (list) for (let k = 0; k < list.length; k += 1) { const idx = list[k]; if (expBuf[idx] !== gen) { expBuf[idx] = gen; touchedExp.push(idx); } }
    }
    // 排序口径：(score 降序, seq 降序, 原插入序 ord 升序)；同一 kind:id 取排序后最先出现者（即该 key 的最佳出现）。
    // 等价做法：只维护一个最多 maxItems 条的最佳候选小表（不建大数组、不整表排序）；命中上万条时只要 O(命中数 × maxItems)。
    const cmp = (a, b) => (b.score - a.score) || (b.seq - a.seq) || (a.ord - b.ord);
    const top = [];
    const consider = (idx) => {
      const occ = occs[idx];
      let score = total > 0 ? hitsBuf[idx] / total : 0;
      if (expBuf[idx] === gen) score += 2;
      if (score > 0 && occ.kind === 'utterance') {
        const tms = Date.parse(str(occ.ts)); const ageH = Number.isFinite(tms) ? (nowMs - tms) / 3600000 : NaN;
        if (!(ageH >= 2 && ageH <= 168)) return;
        score += 0.3 * Math.exp(-ageH / 24);
      }
      if (!(score > 0)) return;
      const key = occ.key; const seq = occ.seq; const ord = occ.ord;
      // 先做纯数值比较：进不了当前 top 的候选直接跳过（不建对象、不查 faded）。
      let pos = -1;
      for (let k = 0; k < top.length; k += 1) if (top[k].key === key) { pos = k; break; }
      if (pos >= 0) {
        const cur = top[pos];
        if (!(score > cur.score || (score === cur.score && (seq > cur.seq || (seq === cur.seq && ord < cur.ord))))) return;
      } else if (top.length >= maxItems) {
        const worst = top[top.length - 1];
        if (!(score > worst.score || (score === worst.score && (seq > worst.seq || (seq === worst.seq && ord < worst.ord))))) return;
      }
      // 可能进 top 才做 faded 判定：最近有触点（now - touched < fadeDays 天）一定未淡出，省一次方法调用。
      if (occ.kind === 'judgment') {
        const tv = ix.touched.get(occ.id);
        if (tv === undefined || nowMs - tv >= fadeDays * DAY_MS) {
          if (ix.isFaded(occ.id, { nowMs, fadeDays })) return;
        }
      }
      const entry = { score, seq, ord, idx, key };
      if (pos >= 0) { top[pos] = entry; top.sort(cmp); return; }
      if (top.length < maxItems) { top.push(entry); top.sort(cmp); return; }
      top[top.length - 1] = entry; top.sort(cmp);
    };
    for (let k = 0; k < touched.length; k += 1) consider(touched[k]);
    for (let k = 0; k < touchedExp.length; k += 1) { const idx = touchedExp[k]; if (hitsBuf[idx] === 0) consider(idx); }
    for (let k = 0; k < touched.length; k += 1) hitsBuf[touched[k]] = 0;
    const out = top.map((e) => { const occ = occs[e.idx]; return { label: occ.label, id: occ.id, text: occ.text, ts: occ.ts, score: e.score, seq: occ.seq, kind: occ.kind }; });
    ix.relCache.set(cacheKey, {
      out: out.map((c) => ({ ...c })),
      version: ix.version,
      alwaysEmpty: false,
      pool,
      occsLen: pool.occs.length,
      posTokens: [...query.pos],
      negTokens: [...query.neg],
      expSet: explicitRefs,
      total,
    });
    if (ix.relCache.size > 16) ix.relCache.delete(ix.relCache.keys().next().value);
    return out;
  } catch { return []; }
}

// ---------------------------------------------------------------------------
// reviewCandidates / scheduleReview（索引版）
// ---------------------------------------------------------------------------
function reviewCandidatesIndexed(ix, opts = {}) {
  const out = [];
  try {
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const afterDays = Number.isFinite(o.afterDays) && o.afterDays > 0 ? o.afterDays : REVIEW_DEFAULTS.growthReviewAfterDays;
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : REVIEW_DEFAULTS.growthReviewFadeDays;
    const byId = ix.byId;
    const seen = new Set();
    const seg = (parts) => parts.filter((x) => x !== '').join('；');
    const push = (c) => { if (c && typeof c.key === 'string' && !seen.has(c.key)) { seen.add(c.key); out.push(c); } };

    const conflictCovered = new Set();
    for (const c of ix.findContradictions()) {
      const a = byId.get(c.a); const b = byId.get(c.b);
      const aText = a ? effectiveTextOfIx(ix, a, c.a) : null;
      const bText = b ? effectiveTextOfIx(ix, b, c.b) : null;
      if (aText === null || bText === null) continue;
      const aSide = sideOfIx(ix, a);
      const bSide = sideOfIx(ix, b);
      const shownIdsOf = (jEvt, side) => new Set([
        ...(Array.isArray(jEvt && jEvt.evidence_refs) ? jEvt.evidence_refs : []),
        ...(Array.isArray(jEvt && jEvt.counterevidence_refs) ? jEvt.counterevidence_refs : []),
        ...(Array.isArray(side && side.revIds) ? side.revIds : []),
      ]);
      const aShown = shownIdsOf(a, aSide); const bShown = shownIdsOf(b, bSide);
      const aMaterials = newMaterialOfIx(ix, c.a, reviewAnchorMsIx(ix, c.a, a && a.ts), 2).filter((m) => m.id !== c.b && !aShown.has(m.id));
      const bMaterials = newMaterialOfIx(ix, c.b, reviewAnchorMsIx(ix, c.b, b && b.ts), 2).filter((m) => m.id !== c.a && !bShown.has(m.id));
      const sideText = (label, text, id, side, materials) => {
        const parts = [`${label}「${text}」（${id}）`];
        const hasRev = side.revEvidenceText !== '' || side.revCounterText !== '';
        if (side.evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${side.evidenceText}`);
        if (side.counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${side.counterText}`);
        if (side.revEvidenceText !== '') parts.push(`新依据：${side.revEvidenceText}`);
        if (side.revCounterText !== '') parts.push(`新反证：${side.revCounterText}`);
        if (side.uncertainty !== '') parts.push(`不确定：${side.uncertainty}`);
        const materialsText = materialTextOf(byId, materials, (e) => quoteOfIx(ix, e));
        if (materialsText !== '') parts.push(`之后：${materialsText}`);
        return parts.join('；');
      };
      const block = `矛盾：${sideText('旧', aText, c.a, aSide, aMaterials)} ↔ ${sideText('新', bText, c.b, bSide, bMaterials)}。现在哪边还算数？要记就用 perch_remember 重新表态或用 kind=revise（verdict）指回其中一条。`;
      push({ key: `conflict:${c.b}:${c.a}`, kind: 'conflict', label: '矛盾', refs: [c.a, c.b], block });
      conflictCovered.add(c.a); conflictCovered.add(c.b);
    }

    const quoteEvIx = (e) => quoteOfIx(ix, e);
    const makeMaterialParts = (eff) => ({
      evidenceText: evidenceTextOf(byId, eff.evidence_refs, quoteEvIx),
      counterText: evidenceTextOf(byId, eff.counterevidence_refs, quoteEvIx),
      revEvidenceText: evidenceTextOf(byId, eff.revision_evidence_refs, quoteEvIx),
      revCounterText: evidenceTextOf(byId, eff.revision_counterevidence_refs, quoteEvIx),
      uncertainty: (tagsOf(eff.event).find((t) => typeof t === 'string' && t.startsWith('uncertainty:')) || '').slice('uncertainty:'.length),
    });
    const bodyOfEff = (eff) => (typeof eff.effectiveBody === 'string' && eff.effectiveBody.trim() !== '' ? flat(eff.effectiveBody) : '') || (quoteOfIx(ix, eff.event) ?? '');

    // 2) pending（按 eff 顺序；只取轨迹 pending 且 actions>0 的现行、未淡出、未被矛盾覆盖的判断）
    const pendingSet = ensurePending(ix);
    const pendingIds = [];
    for (const id of pendingSet) {
      const eff = ix.effMap.get(id);
      if (!eff || eff.current !== true) continue;
      if (conflictCovered.has(id)) continue;
      if (ix.isFaded(id, { nowMs, fadeDays })) continue;
      pendingIds.push(eff);
    }
    pendingIds.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)) || ((ix.effOrd.get(a.id) || 0) - (ix.effOrd.get(b.id) || 0)));
    for (const eff of pendingIds) {
      const jid = eff.id;
      const anchor = reviewAnchorMsIx(ix, jid, eff.ts);
      const tr = ix.trajectoryFor(jid);
      if (!(tr !== null && tr.pending === true && tr.actions.length > 0)) continue;
      const { evidenceText, counterText, revEvidenceText, revCounterText, uncertainty } = makeMaterialParts(eff);
      const hasRev = revEvidenceText !== '' || revCounterText !== '';
      const body = bodyOfEff(eff);
      const acts = tr.actions.slice(-1).map((a) => byId.get(a.id)).filter(isObj).map((e) => quoteOfIx(ix, e)).filter((x) => x !== null);
      const shownIds = new Set(tr.actions.map((a) => a.id));
      const materials = newMaterialOfIx(ix, jid, anchor, 2).filter((m) => !shownIds.has(m.id));
      const parts = [`待补后果：判断「${body}」（${jid}）有行动还没后果`];
      if (evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${evidenceText}`);
      if (counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${counterText}`);
      if (revEvidenceText !== '') parts.push(`新依据：${revEvidenceText}`);
      if (revCounterText !== '') parts.push(`新反证：${revCounterText}`);
      if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
      if (acts.length > 0) parts.push(`做过：「${acts.join('」「')}」`);
      const materialsText = materialTextOf(byId, materials, quoteEvIx);
      if (materialsText !== '') parts.push(`之后：${materialsText}`);
      parts.push('后来怎么样还没记；现在怎么看？想起来了用 outcome-observed 补一笔。');
      push({ key: `pending:${jid}`, kind: 'pending', label: '待补后果', refs: [jid], block: seg(parts) });
    }

    // P5-A 结果回看：与 growthreview.reviewCandidates 同口径（共享 outcomeReviewCandidateOf），优先于 due、同判断不重复占位。
    const outcomeCovered = new Set();
    const outcomeEffs = [];
    for (const [jid, list] of ix.outcomesByTarget) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const eff = ix.effMap.get(jid);
      if (!eff || eff.current !== true) continue;
      if (conflictCovered.has(jid) || pendingSet.has(jid)) continue;
      if (ix.isFaded(jid, { nowMs, fadeDays })) continue;
      outcomeEffs.push(eff);
    }
    outcomeEffs.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)) || ((ix.effOrd.get(a.id) || 0) - (ix.effOrd.get(b.id) || 0)));
    for (const eff of outcomeEffs) {
      const tr = ix.trajectoryFor(eff.id);
      const c = outcomeReviewCandidateOf(ix.events, byId, eff, tr, bodyOfEff(eff), {
        latestReview: (id) => ix.latestReviewOf(id),
        quote: (e) => quoteOfIx(ix, e),
      });
      if (c !== null) { outcomeCovered.add(eff.id); push(c); }
    }

    // P5-C 兴趣回看 / 改变回看：与数组版共用候选派生；状态只由 ix.willEvents 归约，反馈按 herRefEvents 增量查（不扫全部事件）。
    const selfState = willState(ix.willEvents, { byId });
    const selfFaded = (id) => ix.isFaded(id, { nowMs, fadeDays });
    for (const c of interestReviewCandidatesOf(byId, selfState.items, ix.willEvents, { isFaded: selfFaded })) push(c);
    const feedbackOfIndexed = (a) => {
      const ev = a && a.event;
      if (!isObj(ev) || typeof ev.id !== 'string') return [];
      const list = ix.herRefEvents.get(ev.id);
      const apos = ix.willPos.get(ev);
      if (!Array.isArray(list) || !Number.isInteger(apos)) return [];
      const out = [];
      for (const en of list) if (en && en.index > apos) out.push(en);
      return out;
    };
    for (const c of changeReviewCandidatesOf(byId, selfState.items, selfState.detailsById, feedbackOfIndexed, { isFaded: selfFaded, nowMs, fadeDays })) push(c);
    // P5-D 关系修复回看：与数组版共用候选派生，只读 ix.repairIndex 的轻量增量表，不扫全部事件。
    for (const c of repairReviewCandidatesOf(ix.repairIndex, byId, { quote: (e) => quoteOfIx(ix, e), isFaded: selfFaded, stoppedRuptures: ix.repairStoppedRuptures })) push(c);

    // 3) due：按 anchor 排序后二分取「anchor <= now - afterDays*DAY」；不重扫全部判断。
    const anchors = ensureAnchors(ix);
    const threshold = nowMs - afterDays * DAY_MS;
    let lo = 0; let hi = anchors.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (anchors[mid].anchor <= threshold) lo = mid + 1; else hi = mid; }
    const dueEffs = [];
    for (let i = 0; i < lo; i += 1) {
      const eff = anchors[i].eff;
      const jid = eff.id;
      if (pendingSet.has(jid)) continue;
      if (conflictCovered.has(jid)) continue;
      if (outcomeCovered.has(jid)) continue;
      if (ix.isFaded(jid, { nowMs, fadeDays })) continue;
      dueEffs.push(eff);
    }
    dueEffs.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)) || ((ix.effOrd.get(a.id) || 0) - (ix.effOrd.get(b.id) || 0)));
    for (const eff of dueEffs) {
      const jid = eff.id;
      const anchor = reviewAnchorMsIx(ix, jid, eff.ts);
      const daysSince = Math.floor((nowMs - anchor) / DAY_MS);
      if (!(daysSince >= afterDays)) continue;
      const { evidenceText, counterText, revEvidenceText, revCounterText, uncertainty } = makeMaterialParts(eff);
      const hasRev = revEvidenceText !== '' || revCounterText !== '';
      const body = bodyOfEff(eff);
      const why = Number.isFinite(anchor) && ix.latestReviewOf(jid) !== null ? `距上次复审 ${daysSince} 天` : '还没回头复审过';
      const materials = newMaterialOfIx(ix, jid, anchor, 2);
      const parts = [`到期回看：${why}。判断「${body}」（${jid}）`];
      if (evidenceText !== '') parts.push(`${hasRev ? '原依据' : '依据'}：${evidenceText}`);
      if (counterText !== '') parts.push(`${hasRev ? '原反证' : '反证'}：${counterText}`);
      if (revEvidenceText !== '') parts.push(`新依据：${revEvidenceText}`);
      if (revCounterText !== '') parts.push(`新反证：${revCounterText}`);
      if (uncertainty !== '') parts.push(`不确定：${uncertainty}`);
      const materialsText = materialTextOf(byId, materials, quoteEvIx);
      if (materialsText !== '') parts.push(`之后：${materialsText}`);
      parts.push('现在怎么看？要记就用 perch_remember 写 revise（verdict=confirmed/refined/refuted）指回这条判断。');
      push({ key: `due:${jid}`, kind: 'due', label: '到期回看', refs: [jid], block: seg(parts) });
    }

    // 4) 教了没记
    for (const m of ix.findMissedTeachings({ nowMs })) {
      const parts = [`教了没记：「${flat(m.ownerText)}」（${m.ownerId}），你当时回「${flat(m.replyText)}」`];
      parts.push('认不认、怎么认由你自己定；该记的现在用 perch_remember 补记（refs 填主人原话编号）。');
      push({ key: `missed:${m.ownerId}`, kind: 'missed', label: '教了没记', refs: [m.ownerId], block: seg(parts) });
    }
  } catch { /* 永不抛 */ }
  return out;
}

/** anchor 排序表（仅现行判断；按 anchor 升序）。惰性重建；warm 命中。 */
function ensureAnchors(ix) {
  if (ix.anchorList !== null && !ix.anchorDirty) return ix.anchorList;
  const list = [];
  for (const eff of ix.effList) {
    if (eff.current !== true) continue;
    list.push({ anchor: reviewAnchorMsIx(ix, eff.id, eff.ts), eff });
  }
  list.sort((a, b) => a.anchor - b.anchor);
  ix.anchorList = list;
  ix.anchorDirty = false;
  return list;
}

/** 非 her 的 utterance/see 时间（turn 模式计数）：排序后二分。 */
function nonHerCountAfter(ix, lastOfferMs) {
  if (ix.nonHerTimesDirty || !ix.nonHerTimesSorted) {
    ix.nonHerTimesSorted = ix.nonHerTimes.slice().sort((a, b) => a - b);
    ix.nonHerTimesDirty = false;
  }
  const arr = ix.nonHerTimesSorted;
  let lo = 0; let hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= lastOfferMs) lo = mid + 1; else hi = mid; }
  return arr.length - lo;
}

function scheduleReviewIndexed(ix, settings, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const s = reviewSettingsOf(settings);
    if (s.mode === 'off') return { text: '', offers: [] };
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    const today = localDayOf(nowMs, timeZone);
    const offerEvents = ix.offers.filter((e) => !isIntegrationOffer(e));
    const offersToday = offerEvents.filter((e) => localDayOf(msOf(e), timeZone) === today);
    const cardsToday = new Set(offersToday.map((e) => { const t = tagsOf(e).find((x) => typeof x === 'string' && x.startsWith(OFFER_CARD_PREFIX)); return t || e.id; })).size;
    if (cardsToday >= s.dailyLimit) return { text: '', offers: [] };
    if (s.mode === 'turn') {
      let lastOfferMs = -Infinity;
      for (const e of offerEvents) { const t = msOf(e); if (Number.isFinite(t) && t > lastOfferMs) lastOfferMs = t; }
      if (Number.isFinite(lastOfferMs)) {
        if (nonHerCountAfter(ix, lastOfferMs) < s.everyTurns) return { text: '', offers: [] };
      }
    }
    const candidates = reviewCandidatesIndexed(ix, { nowMs, afterDays: s.afterDays, fadeDays: s.fadeDays });
    const todayKeys = new Set(offersToday.map((e) => offerKeyOfX(e)));
    const eligible = [];
    for (const c of candidates) {
      if (c.kind === 'conflict' && (ix.isFaded(c.refs[0], { nowMs, fadeDays: s.fadeDays }) || ix.isFaded(c.refs[1], { nowMs, fadeDays: s.fadeDays }))) continue;
      let resetMs = 0;
      if (c.kind !== 'missed') {
        let maxMs = -Infinity;
        for (const jid of (Array.isArray(c.refs) ? c.refs : [])) {
          const t = ix.lastTouchedAt(jid);
          if (Number.isFinite(t) && t > maxMs) maxMs = t;
        }
        resetMs = Number.isFinite(maxMs) ? maxMs : 0;
      }
      // 与数组版一致：结果回看同一 (judgmentId, 最新 outcome id) 一次正常回看后不再上卡；关系修复回看同一 rupture 只一次。
      const onceOnly = c.kind === 'outcome' || c.kind === 'interest' || c.kind === 'change' || c.kind === 'repair';
      const hist = ix.offerHistoryOf(c.key, onceOnly ? 0 : resetMs);
      if (onceOnly && hist.count >= 1) continue;
      if (hist.count >= s.maxOffers) continue;
      if (hist.lastTs !== null) {
        const lastMs = Date.parse(str(hist.lastTs));
        if (Number.isFinite(lastMs) && nowMs - lastMs < s.cooldownDays * DAY_MS) continue;
      }
      if (todayKeys.has(c.key)) continue;
      eligible.push(c);
    }
    const { text, accepted } = renderReviewCard(eligible, settings, { maxChars: s.maxChars, maxItems: s.maxItems });
    if (text === '' || accepted.length === 0) return { text: '', offers: [] };
    const cardId = `review-card:${today}:${cardsToday}`;
    const offers = accepted.map((c) => ({ key: c.key, refs: c.refs, body: c.block, cardId, day: today }));
    return { text, offers };
  } catch { return { text: '', offers: [] }; }
}

// ---------------------------------------------------------------------------
// 三节的索引版呈现（与 l2wirepresent.presentGrowth / growthreview.presentGrowthReview /
// growthloop.presentRelevantGrowth 同口径，只是消费共享索引）。
// ---------------------------------------------------------------------------
export function presentGrowthIndexed(ix, opts = {}) {
  try {
    if (ix.degraded || ix.trajFallback) return presentGrowthFull(ix.events, opts);
    const linked = linkedTrajectories(ix);
    if (!Array.isArray(linked) || linked.length === 0) return '';
    const byId = ix.byId;
    const bodyOf = (id) => {
      const e = byId.get(id);
      if (e && isOfferEvent(e)) return '';
      return e && typeof e.body === 'string' && e.body.trim() !== '' ? clip(e.body, 100) : '';
    };
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : Date.now();
    const rs = reviewSettingsOf(o.settings);
    const offerCountOf = (judgmentId) => ix.offerCountByRef.get(judgmentId) || 0;
    const onReviewCard = new Set();
    try {
      const card = ix.scheduleReview(o.settings, { nowMs, timeZone: o.timeZone });
      for (const offer of Array.isArray(card.offers) ? card.offers : []) {
        for (const ref of Array.isArray(offer.refs) ? offer.refs : []) if (typeof ref === 'string') onReviewCard.add(ref);
      }
      const tz = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
      const today = localDayOf(nowMs, tz);
      for (const e of ix.offers) {
        if (!isOfferEvent(e) || isIntegrationOffer(e)) continue;
        const t = Date.parse(typeof e.ts === 'string' ? e.ts : '');
        if (!Number.isFinite(t) || localDayOf(t, tz) !== today) continue;
        for (const ref of Array.isArray(e.refs) ? e.refs : []) if (typeof ref === 'string') onReviewCard.add(ref);
      }
    } catch { /* 协调失败不阻断成长轨迹 */ }
    const lines = [];
    const ordered = [];
    for (const t of linked) {
      const linkedCount = t.actions.length + t.outcomes.length + t.revisions.length;
      if (linkedCount === 0) continue;
      if (onReviewCard.has(t.judgment.id)) continue;
      const j = byId.get(t.judgment.id);
      const jBody = bodyOf(t.judgment.id);
      if (jBody === '') continue;
      if (ix.isFaded(t.judgment.id, { nowMs, fadeDays: rs.fadeDays })) continue;
      let priority = 3;
      if (ix.inUnresolvedContradiction(t.judgment.id)) priority = 0;
      else if (t.pending === true && t.actions.length > 0) priority = 1;
      else {
        const review = ix.latestReviewOf(t.judgment.id);
        const jTs = j && typeof j.ts === 'string' ? Date.parse(j.ts) : NaN;
        const anchor = review !== null && typeof review.ts === 'string' ? Date.parse(review.ts) : jTs;
        if (Number.isFinite(anchor) && nowMs - anchor >= rs.afterDays * DAY_MS) priority = 2;
      }
      ordered.push({ t, j, jBody, priority, offers: offerCountOf(t.judgment.id), seq: Number.isFinite(t.judgment.seq) ? t.judgment.seq : 0 });
    }
    ordered.sort((a, b) => (a.priority - b.priority) || (a.offers - b.offers) || (b.seq - a.seq));
    for (const entry of ordered) {
      if (lines.length >= 4) break;
      const t = entry.t;
      const j = entry.j;
      const jBody = entry.jBody;
      const parts = [`判断：「${jBody}」（${dateOf(j && j.ts)}，${clip(t.judgment.id, 48)}）`];
      const eff = ix.effectiveJudgmentOf(t.judgment.id);
      // P5-B：与 l2wirepresent.presentGrowth 同口径显示有效范围；无 scope 时不加字段。
      if (eff && typeof eff.effectiveScope === 'string' && eff.effectiveScope !== '') parts.push(`范围：${clip(eff.effectiveScope)}`);
      const revEvidence = (Array.isArray(eff && eff.revision_evidence_refs) ? eff.revision_evidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const revCounter = (Array.isArray(eff && eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const hasRev = revEvidence.length > 0 || revCounter.length > 0;
      const evidence = (Array.isArray(j && j.evidence_refs) ? j.evidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const counter = (Array.isArray(j && j.counterevidence_refs) ? j.counterevidence_refs : []).map(bodyOf).filter((x) => x !== '');
      if (evidence.length > 0) parts.push(`${hasRev ? '原依据' : '依据'}：${evidence.map((x) => `「${x}」`).join('、')}`);
      if (counter.length > 0) parts.push(`${hasRev ? '原反证' : '反证'}：${counter.map((x) => `「${x}」`).join('、')}`);
      if (revEvidence.length > 0) parts.push(`新依据：${revEvidence.map((x) => `「${x}」`).join('、')}`);
      if (revCounter.length > 0) parts.push(`新反证：${revCounter.map((x) => `「${x}」`).join('、')}`);
      const tags = Array.isArray(j && j.tags) ? j.tags : [];
      const uncertaintyTag = tags.find((x) => typeof x === 'string' && x.startsWith('uncertainty:'));
      if (uncertaintyTag) { const u = uncertaintyTag.slice('uncertainty:'.length); if (u.trim() !== '') parts.push(`不确定：${u}`); }
      const label = (list, name) => {
        const texts = list.map((x) => bodyOf(x.id)).filter((x) => x !== '');
        if (texts.length > 0) parts.push(`${name}：${texts.map((x) => `「${x}」`).join('；')}`);
      };
      label(t.actions, '做过');
      label(t.outcomes, '后来');
      const revTexts = t.revisions.map((r) => {
        const b = bodyOf(r.id);
        if (b === '') return null;
        return typeof r.verdict === 'string' && VERDICT_LABEL[r.verdict] ? `「${b}」（${VERDICT_LABEL[r.verdict]}）` : `「${b}」（旧式修订）`;
      }).filter((x) => x !== null);
      if (revTexts.length > 0) parts.push(`改过：${revTexts.join('；')}`);
      if (parts.length === 1) continue;
      lines.push(`- ${parts.join('；')}`);
    }
    if (lines.length === 0) return '';
    return ['## 我的成长轨迹', ...lines].join('\n');
  } catch { return ''; }
}

export function presentGrowthReviewIndexed(ix, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const settings = o.settings;
    const timeZone = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : undefined;
    const now = Number.isFinite(o.now) ? o.now : Date.now();
    if (ix.degraded) return presentGrowthReviewFull(ix.events, opts);
    return ix.scheduleReview(settings, { nowMs: now, timeZone });
  } catch { return { text: '', offers: [] }; }
}

export function presentRelevantGrowthIndexed(ix, opts = {}) {
  try {
    if (ix.degraded) return presentRelevantGrowthFull(ix.events, opts);
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const items = ix.relevantGrowth(opts);
    // T-134：memoryQuestion 只看最近 5 条主人发言（ownerTalkTail），core 只对有候选/更正的事件增量维护；
    // 追加（ix.version 变化）或跨小时后重算，但重算成本只与候选数相关，不再全量扫 N。
    const memoryQ = memoryQuestionOf(ix.ownerTalkTail);
    const coreKey = `${ix.version}:${Math.floor(nowMs / 3600000)}`;
    let core;
    if (ix._coreCache && ix._coreCache.key === coreKey) core = ix._coreCache.items;
    else { core = coreMemoriesFromRows(ix.coreRows, ix.coreCorrectedAt, nowMs); ix._coreCache = { key: coreKey, items: core }; }
    const CUE = '（主人在问从前的事：先用 perch_recall 翻一翻再答，别把眼前没看到说成忘了或没发生；可以按人名、事、日子查；想大范围回看用 perch_recall kind=review。）';
    const out = [];
    out.push(...coreMemoryLines(core));
    if (items.length > 0) {
      const lines = items.map((it) => `- ${it.label}：「${it.text}」（${dateOf(it.ts)}，${it.id}）`);
      out.push('## 眼下用得上的（自己认下的话）', ...lines, '（如果上面某条正是你此刻判断的依据或反证，写 judgment 时把它的编号填进 evidence_refs / counterevidence_refs；回头确认或改口用 kind=revise + verdict，这次的新依据/新反证也可填进 revise 的 evidence_refs / counterevidence_refs。）');
    }
    if (memoryQ) {
      if (out.length === 0) out.push('## 从前的事');
      out.push(CUE);
    }
    return out.join('\n');
  } catch { return ''; }
}

/** 给 plugin 的一站式入口：按 sectionId 调对应索引版呈现。 */
export function presentIndexedGrowthSection(sectionId, ix, opts = {}) {
  if (sectionId === 'growth') return presentGrowthIndexed(ix, opts);
  if (sectionId === 'growth-nudge') return presentGrowthReviewIndexed(ix, opts);
  if (sectionId === 'growth-relevant') return presentRelevantGrowthIndexed(ix, opts);
  if (sectionId === 'integration') return presentIntegrationIndexed(ix, opts);
  return '';
}

/** C：经验与关系回看（perch:integration，order 134）。走共享索引 + 按版本/设置/本地日缓存；
 *  候选派生只在账本版本变化时重算，warm 轮直接复用结果（O(1)）。返回 { text, offers }。永不抛。 */
export function presentIntegrationIndexed(ix, opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : (Number.isFinite(o.nowMs) ? o.nowMs : Date.now());
    const tz = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
    if (ix.degraded) return scheduleIntegration(ix.events, o.settings, { nowMs, timeZone: tz });
    const settings = o.settings;
    const sig = `${JSON.stringify(integrationSettingsOf(settings))}|${localDayOf(nowMs, tz)}|${tz}`;
    if (ix.intCache && ix.intCache.version === ix.version && ix.intCache.sig === sig) {
      return { text: ix.intCache.result.text, offers: ix.intCache.result.offers.map((x) => ({ ...x, refs: Array.isArray(x.refs) ? x.refs.slice() : [] })) };
    }
    // 全局门先判：当日卡数已满 / off / turn 未到 时不重算候选派生（追加路径 O(offers) 短路）。
    const nonHerAfter = (ms) => nonHerCountAfter(ix, ms);
    if (!integrationGate(ix.events, settings, { nowMs, timeZone: tz, offerEvents: ix.offers, nonHerAfter })) {
      const empty = { text: '', offers: [] };
      ix.intCache = { version: ix.version, sig, result: empty };
      return { text: '', offers: [] };
    }
    if (!ix.intCandCache || ix.intCandCache.version !== ix.version) {
      let persons;
      if (ix.intPersonsCache && ix.intPersonsCache.rev === ix.intPersonsRev) persons = ix.intPersonsCache.list;
      else { persons = relationshipClusters(ix.events); ix.intPersonsCache = { rev: ix.intPersonsRev, list: persons }; }
      let unsettled;
      if (ix.intUnsettledCache && ix.intUnsettledCache.rev === ix.intUnsettledRev) unsettled = ix.intUnsettledCache.list;
      else { unsettled = unsettledExperiencesIndexed(ix); ix.intUnsettledCache = { rev: ix.intUnsettledRev, list: unsettled }; }
      if (ix.intTokenCache.size > 50000) ix.intTokenCache.clear();
      const themes = integrationStateThemes(ix);
      const st = ix.intState;
      ix.intCandCache = {
        version: ix.version,
        list: integrationCandidates(ix.events, {
          effs: ix.effList, themes, byId: ix.byId, revByTarget: st.revByTarget, multiRevIds: st.multiRevIds, effMap: ix.effMap,
          revCache: st.revCache, tokenCache: ix.intTokenCache, persons, unsettled,
        }),
      };
    }
    const result = scheduleIntegration(ix.events, settings, { nowMs, timeZone: tz, candidates: ix.intCandCache.list, offerEvents: ix.offers, nonHerAfter });
    ix.intCache = { version: ix.version, sig, result };
    return { text: result.text, offers: result.offers.map((x) => ({ ...x, refs: Array.isArray(x.refs) ? x.refs.slice() : [] })) };
  } catch { return { text: '', offers: [] }; }
}

// ---------------------------------------------------------------------------
// 账本级缓存：按文件 + viewKey 共享索引；tail 判鲜 + 只读新增字节；LRU 有界。
// ---------------------------------------------------------------------------
const GROWTH_FILE_CACHE_MAX = 4;
const GROWTH_VIEW_CACHE_MAX = 4;
const states = new Map();
const stats = { tailChecks: 0, fullReads: 0, appendReads: 0, bytesAppended: 0, builds: 0, viewBuilds: 0 };
let stateGeneration = 0;

function touchState(file, state) {
  states.delete(file);
  states.set(file, state);
}
function evictStates() {
  while (states.size > GROWTH_FILE_CACHE_MAX) states.delete(states.keys().next().value);
}
function buildState(file, tail, stat) {
  let events;
  try { events = currentEpochEvents(readEvents(file)); } catch { states.delete(file); return null; }
  if (!Array.isArray(events)) events = [];
  stats.fullReads += 1;
  stats.builds += 1;
  stateGeneration += 1;
  // T-132：记录当前 epoch 全部修订类事件指向的目标 id，供迟到目标追加时及时丢弃视图。
  const revisionTargets = new Set();
  try {
    for (const event of events) {
      if (!isObj(event) || !REVISION_TYPES.has(event.type)) continue;
      const refs = Array.isArray(event.refs) ? event.refs : [];
      for (const r of refs) if (typeof r === 'string' && r !== '') revisionTargets.add(r);
    }
  } catch { /* 坏条目跳过；视图重建仍会按可见集计算 */ }
  const state = {
    file, gen: stateGeneration,
    bytes: tail.bytes, hash: tail.self_hash, lastSeq: tail.seq,
    mtimeMs: stat ? stat.mtimeMs : null,
    events: events.slice(),
    // T-121：删除闭包面向当前 epoch 的全部事件（不受 reader/view 可见范围限制），再用于各视图的可见集裁剪。
    deleted: deletionClosure(events, null),
    revisionTargets,
    views: new Map(),
  };
  // 多视图同步由 absorbRaw 负责；全量重建后 views 为空（首次按需构建）。
  states.delete(file);
  states.set(file, state);
  evictStates();
  return state;
}
function rebuildState(file, tail, stat) { states.delete(file); return buildState(file, tail, stat); }

function qualifiesForView(event, scopes, includeOffers) {
  try {
    if (!includeOffers && isOfferLike(event)) return false;
    if (!isObj(event)) return false; // filterVisible 对非对象 eventVisible→false
    const scope = scopeOf(event.audience);
    if (scope === null) return false;
    if (scopes.includes(scope)) return true;
    // D-2026-12-26-026：owner 视图也应吸收 owner 自己的原话（warm 增量与 filterVisible 对齐）。
    if (scopes.includes('owner') && isObj(event.source) && event.source.kind === 'owner') return true;
    return false;
  } catch { return false; }
}

/** T-132：按当前 reader 可见集判断修订是否可见。不可见修订类事件令其被修订目标在本视图失效（不提示修订存在）；
 *  可见且未被隐藏的规范修订（revise + verdict）已接管的目标保留，保证可见修订链不变。返回需从本视图剔除的 id 集合；永不抛。 */
function invisibleRevisionShield(events, visibleEvents) {
  const visible = new Set(Array.isArray(visibleEvents) ? visibleEvents : []);
  const hidden = new Set();
  const revById = new Map();
  for (const event of events) {
    if (!isObj(event) || !REVISION_TYPES.has(event.type)) continue;
    const refs = Array.isArray(event.refs) ? event.refs : [];
    if (typeof event.id === 'string' && event.id !== '') {
      let list = revById.get(event.id);
      if (!list) { list = []; revById.set(event.id, list); }
      list.push(event);
    }
    if (visible.has(event)) continue;
    for (const r of refs) if (typeof r === 'string' && r !== '') hidden.add(r);
  }
  // 隐藏修订若指向另一条修订，沿链把它指向的目标也纳入屏蔽（避免旧版经中间修订复活）。
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of Array.from(hidden)) {
      const list = revById.get(id);
      if (!list) continue;
      for (const rev of list) {
        const refs = Array.isArray(rev.refs) ? rev.refs : [];
        for (const r of refs) {
          if (typeof r === 'string' && r !== '' && !hidden.has(r)) { hidden.add(r); changed = true; }
        }
      }
    }
  }
  // 可见且未被隐藏的规范修订已接管的目标 → 保留（可见修订链不变）。
  const covered = new Set();
  for (const event of events) {
    if (!isObj(event) || !REVISION_TYPES.has(event.type) || !visible.has(event)) continue;
    if (typeof event.id === 'string' && event.id !== '' && hidden.has(event.id)) continue;
    if (event.type !== 'revise' || verdictOf(event.tags) === null) continue;
    const refs = Array.isArray(event.refs) ? event.refs : [];
    for (const r of refs) if (typeof r === 'string' && r !== '') covered.add(r);
  }
  const shield = new Set();
  for (const id of hidden) {
    if (revById.has(id)) { shield.add(id); continue; } // 作为修订目标的事件本身也失效
    if (!covered.has(id)) shield.add(id);
  }
  return shield;
}

function absorbRaw(state, ev) {
  if (isPlainObject(ev) && ev.type === 'reset-completed') {
    // 新 epoch：当前可见视图从该 reset-completed 起；旧 epoch 的派生态整份丢弃（视图下次按需重建）。
    state.events = [];
    state.views.clear();
    state.deleted = new Set();
    state.revisionTargets = new Set();
  }
  state.events.push(ev);
  // T-121：任一追加事件带来删除、或自身/引用/依据落入删除闭包（不论受众、类型、来源，视图收不到该事件也一样）时，
  // 删除闭包可能变化并影响已吸收的派生材料 → 丢弃所有视图，下次按当前全量事件重建（热读=冷读）。
  let deletionChanged = false;
  let revisionChanged = false;
  try {
    if (isPlainObject(ev)) {
      // T-132：追加修订可能改变任一视图的现行性（即使该修订对某 reader 不可见）→ 丢弃视图按当前可见集重建。
      if (REVISION_TYPES.has(ev.type)) {
        revisionChanged = true;
        if (Array.isArray(ev.refs)) for (const r of ev.refs) if (typeof r === 'string' && r !== '') state.revisionTargets.add(r);
      } else if (typeof ev.id === 'string' && ev.id !== '' && state.revisionTargets instanceof Set && state.revisionTargets.has(ev.id)) {
        revisionChanged = true; // 迟到的被修订目标：之前已建视图不能把旧版当现行
      }
      if (ev.type === 'deleted') deletionChanged = true;
      else {
        const deleted = state.deleted instanceof Set ? state.deleted : new Set();
        if (typeof ev.id === 'string' && ev.id !== '' && deleted.has(ev.id)) deletionChanged = true;
        else if (['refs', 'evidence_refs', 'counterevidence_refs'].some((field) => Array.isArray(ev[field]) && ev[field].some((r) => deleted.has(r)))) deletionChanged = true;
      }
    }
    if (deletionChanged) state.deleted = deletionClosure(currentEpochEvents(state.events), null);
  } catch {
    deletionChanged = true;
    try { state.deleted = deletionClosure(currentEpochEvents(state.events), null); } catch { state.deleted = new Set(); }
  }
  if (deletionChanged || revisionChanged) { state.views.clear(); return; }
  for (const view of state.views.values()) {
    if (qualifiesForView(ev, view.scopes, view.includeOffers)) view.index.absorb(ev);
  }
}

function tryIncremental(state, file, tail, stat) {
  try {
    if (!tail.exists || !(tail.bytes > state.bytes)) return false;
    const len = tail.bytes - state.bytes;
    if (len <= 0 || len > 256 * 1024 * 1024) return false;
    const buf = Buffer.allocUnsafe(len);
    const fd = openSync(file, 'r');
    let got = 0;
    try {
      while (got < len) {
        const n = readSync(fd, buf, got, len - got, state.bytes + got);
        if (n === 0) break;
        got += n;
      }
    } finally { try { closeSync(fd); } catch { /* ignore */ } }
    if (got !== len) return false;
    const text = buf.toString('utf8');
    const lines = text.split('\n');
    const parsed = [];
    for (const line of lines) {
      if (line.trim() === '') continue;
      let ev;
      try { ev = JSON.parse(line); } catch { return false; }
      if (!isPlainObject(ev) || !Number.isInteger(ev.seq) || ev.seq < 1) return false;
      parsed.push(ev);
    }
    if (parsed.length === 0) {
      // 只追加了空行：尾必须仍是同一末条，否则重建。
      if (tail.seq === state.lastSeq && tail.self_hash === state.hash) return true;
      return false;
    }
    const first = parsed[0];
    if (first.seq !== state.lastSeq + 1) return false;
    if (first.prev_hash !== undefined && first.prev_hash !== state.hash) return false;
    // 连续性通过 → 只吸收新增事件（reset-completed 会清空视图并开新 epoch）。
    for (const ev of parsed) absorbRaw(state, ev);
    stats.appendReads += 1;
    stats.bytesAppended += len;
    return true;
  } catch { return false; }
}

/**
 * 只读账本 [from, to) 字节并逐行解析（供 affect 等既有读缓存做追加增量；不整本读）。
 * 口径同 readEvents：空行跳过；坏 JSON / 非普通对象 / 非整数 seq（<1）→ null（调用方回退整本重读）。
 * 文件读不动 → null。永不抛。
 */
export function readLedgerJsonlRange(file, from, to) {
  try {
    if (typeof file !== 'string' || file === '') return null;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) return null;
    const len = to - from;
    if (len === 0) return [];
    if (len > 256 * 1024 * 1024) return null;
    const buf = Buffer.allocUnsafe(len);
    const fd = openSync(file, 'r');
    let got = 0;
    try {
      while (got < len) {
        const n = readSync(fd, buf, got, len - got, from + got);
        if (n === 0) break;
        got += n;
      }
    } finally { try { closeSync(fd); } catch { /* ignore */ } }
    if (got !== len) return null;
    const lines = buf.toString('utf8').split('\n');
    const out = [];
    for (const line of lines) {
      if (line.trim() === '') continue;
      let ev;
      try { ev = JSON.parse(line); } catch { return null; }
      if (!isPlainObject(ev) || !Number.isInteger(ev.seq) || ev.seq < 1) return null;
      out.push(ev);
    }
    return out;
  } catch { return null; }
}

function repairOwnerPrivateOf(e) {
  try {
    return isPlainObject(e) && isPlainObject(e.audience) && e.audience.kind === 'owner' && e.audience.id === null;
  } catch { return false; }
}

/** P5-E 删除投影：从当前 epoch 全量事件里校验 owner 私域 her 的 repair-stop 三元组，
 *  但只为「当前视图已可见的破裂」返回抑制用 id 集；不返回正文、原话或 stop id，不改变可见集。永不抛。 */
function repairStoppedRupturesOf(stateEvents, visible) {
  const out = new Set();
  try {
    if (!Array.isArray(stateEvents) || !Array.isArray(visible)) return out;
    const visibleIds = new Set();
    for (const e of visible) { try { if (isObj(e) && typeof e.id === 'string' && e.id !== '') visibleIds.add(e.id); } catch { /* ignore */ } }
    if (visibleIds.size === 0) return out;
    const byId = new Map();
    for (const e of stateEvents) {
      try { if (isPlainObject(e) && typeof e.id === 'string' && e.id !== '' && !byId.has(e.id)) byId.set(e.id, e); } catch { /* ignore */ }
    }
    for (const e of stateEvents) {
      try {
        if (!isPlainObject(e) || e.type !== 'interaction-observed') continue;
        if (!isPlainObject(e.source) || e.source.kind !== 'her') continue;
        if (!repairOwnerPrivateOf(e)) continue;
        if (!tagsOf(e).includes('repair-stop')) continue;
        if (typeof e.id !== 'string' || e.id === '' || !Number.isInteger(e.seq)) continue;
        if (typeof e.body !== 'string' || e.body.trim() === '') continue;
        const refs = e.refs;
        if (!Array.isArray(refs) || refs.length !== 3) continue;
        const rid = refs[0]; const pid = refs[1]; const oid = refs[2];
        if (typeof rid !== 'string' || typeof pid !== 'string' || typeof oid !== 'string') continue;
        if (rid === '' || pid === '' || oid === '' || rid === pid || rid === oid || pid === oid) continue;
        if (!visibleIds.has(rid)) continue; // 仅已可见的破裂 id
        const r = byId.get(rid); const p = byId.get(pid); const o = byId.get(oid);
        if (!isPlainObject(r) || !isPlainObject(p) || !isPlainObject(o)) continue;
        if (!repairOwnerPrivateOf(r) || !repairOwnerPrivateOf(p) || !repairOwnerPrivateOf(o)) continue;
        if (r.type !== 'rupture-noted' || !isPlainObject(r.source) || r.source.kind !== 'her' || typeof r.body !== 'string' || r.body.trim() === '' || !Number.isInteger(r.seq)) continue;
        if (p.type !== 'repair-proposed' || !isPlainObject(p.source) || p.source.kind !== 'her' || typeof p.body !== 'string' || p.body.trim() === '' || !Number.isInteger(p.seq)) continue;
        if (!Array.isArray(p.refs) || !p.refs.includes(rid)) continue;
        if (!((o.type === 'utterance' || o.type === 'see') && (o.action === 'say' || o.action === 'see'))) continue;
        if (!isPlainObject(o.source) || o.source.kind !== 'owner' || !Number.isInteger(o.seq)) continue;
        if (!(r.seq < p.seq && p.seq < o.seq && o.seq < e.seq)) continue;
        out.add(rid);
      } catch { /* 单条坏事件跳过 */ }
    }
  } catch { /* 失败关闭为空 */ }
  return out;
}

function buildView(state, reader, grants, includeOffers, now, scopes, viewKey) {
  // T-121：先按当前 epoch 的删除闭包剔除 deleted 事件与被删/依赖被删的材料（先于类型裁剪与授权过滤），再走可见性。
  const deleted = state.deleted instanceof Set ? state.deleted : new Set();
  const kept = [];
  for (let i = 0; i < state.events.length; i += 1) {
    const event = state.events[i];
    try {
      if (isPlainObject(event)) {
        if (event.type === 'deleted') continue;
        if (typeof event.id === 'string' && event.id !== '' && deleted.has(event.id)) continue;
      }
    } catch { /* 读不动的坏条目交给 filterVisible 按不可见处理 */ }
    kept.push(event);
  }
  const visibleRaw = filterVisible(reader, kept, { grants, now, includeOffers });
  let visible = Array.isArray(visibleRaw) ? visibleRaw : [];
  // T-132：按当前 reader 可见集，不可见修订类事件令其被修订目标在本视图不得现行/进入行动候选（per-view 屏蔽，不提示修订存在）。
  let shield;
  try { shield = invisibleRevisionShield(state.events, visible); } catch { shield = null; }
  if (shield === null) visible = [];
  else if (shield.size > 0) {
    visible = visible.filter((event) => !(isPlainObject(event) && typeof event.id === 'string' && shield.has(event.id)));
  }
  // P5-E：删除闭包会把「引用了被删 owner 原话」的 her repair-stop 关联自身也判为依赖失效并滤出可见集。
  // 停止是她的明确表态，不能因原话被删而回流；这里只在当前视图/授权范围内校验 owner 私域 her stop 三元组，
  // 仅保留「已可见破裂 id」的抑制标志（不含 stop 事件、stop id、正文或原话，也不放回 kept/visible/byId）。
  const hiddenRepairStops = repairStoppedRupturesOf(state.events, visible);
  const index = createGrowthIndex(visible);
  index.repairStoppedRuptures = hiddenRepairStops;
  stats.viewBuilds += 1;
  return { key: viewKey, includeOffers, scopes: Array.isArray(scopes) ? scopes.slice() : [], index };
}

/**
 * 取某账本在某（reader/grants/includeOffers）视图下的共享生长索引；不存在/读不了/末行半截 → null
 * （presentL2RestPrompt 据此返回 ''，与 l2EventsOf 的既有口径一致）。
 * 注意：now 只用于 grants 的到期判定（effectiveScopes）；输出对 now/settings 的依赖在各 present* 调用里现算，不缓存在索引里。
 */
export function growthViewOf(file, reader, grants = [], includeOffers = false, now = Date.now()) {
  try {
    if (typeof file !== 'string' || file === '') return null;
    stats.tailChecks += 1;
    const tail = openLedger({ file }).tail();
    if (tail.partial) return null;
    let stat = null;
    try { stat = statSync(file); } catch { stat = null; }
    let state = states.get(file);
    if (state) {
      if (tail.bytes === state.bytes && tail.self_hash === state.hash) {
        const mtimeSame = !(stat && state.mtimeMs !== null && stat.mtimeMs !== state.mtimeMs);
        if (!mtimeSame) state = rebuildState(file, tail, stat);
      } else if (tail.bytes > state.bytes) {
        if (!tryIncremental(state, file, tail, stat)) state = rebuildState(file, tail, stat);
      } else {
        state = rebuildState(file, tail, stat);
      }
    } else {
      state = buildState(file, tail, stat);
    }
    if (state === null) return null;
    state.bytes = tail.bytes;
    state.hash = tail.self_hash;
    state.lastSeq = tail.seq;
    state.mtimeMs = stat ? stat.mtimeMs : null;
    touchState(file, state);
    evictStates();

    let scopes;
    try { scopes = effectiveScopes(reader, grants, { now }); } catch { scopes = []; }
    if (!Array.isArray(scopes)) scopes = [];
    const viewKey = `${includeOffers ? 1 : 0}|${scopes.join('|')}`;
    let view = state.views.get(viewKey);
    if (view) {
      state.views.delete(viewKey); state.views.set(viewKey, view);
    } else {
      view = buildView(state, reader, grants, includeOffers, now, scopes, viewKey);
      state.views.set(viewKey, view);
      while (state.views.size > GROWTH_VIEW_CACHE_MAX) state.views.delete(state.views.keys().next().value);
    }
    return view.index;
  } catch { return null; }
}

/** 清理缓存：给 file → 只清该账本；不给 → 全清（测试/卸载用）。 */
export function clearGrowthIndexCache(file) {
  try {
    if (typeof file === 'string' && file !== '') states.delete(file);
    else if (file === undefined) states.clear();
  } catch { /* 清理不抛 */ }
}

/** 只读观测（测试/基准用）：缓存条数、有界上限与读账本计数。 */
export function growthIndexCacheStats() {
  let views = 0;
  for (const s of states.values()) views += s.views.size;
  return {
    version: GROWTH_INDEX_VERSION,
    files: states.size, maxFiles: GROWTH_FILE_CACHE_MAX,
    views, maxViewsPerFile: GROWTH_VIEW_CACHE_MAX,
    tailChecks: stats.tailChecks, fullReads: stats.fullReads, appendReads: stats.appendReads,
    bytesAppended: stats.bytesAppended, builds: stats.builds, viewBuilds: stats.viewBuilds,
  };
}

export default {
  GROWTH_INDEX_VERSION, createGrowthIndex, growthViewOf, presentIndexedGrowthSection,
  presentGrowthIndexed, presentGrowthReviewIndexed, presentRelevantGrowthIndexed, presentIntegrationIndexed,
  clearGrowthIndexCache, growthIndexCacheStats,
};
