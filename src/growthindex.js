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
import {
  effectiveJudgments as effectiveJudgmentsFull, effectiveJudgmentOf as effectiveJudgmentOfFull,
  latestReviewOf as latestReviewOfFull, lastTouchedAt as lastTouchedAtFull,
  inUnresolvedContradiction as inUnresolvedContradictionFull, trajectoryFor as trajectoryForFull,
  growthTrajectories as growthTrajectoriesFull, isFaded as isFadedFull, reviewSettingsOf,
  effectiveBodyOf, hasEffectiveRefinedBody, revisionEvidenceOf,
  scopeOfJudgment,
} from './growth.js';
import {
  findContradictions as findContradictionsFull, findMissedTeachings as findMissedTeachingsFull,
  relevantGrowth as relevantGrowthFull, presentRelevantGrowth as presentRelevantGrowthFull, polarityTokens, memoryQuestionOf, coreMemoriesOf, coreMemoryLines,
  coreMemoryRowOf, coreMemoryCorrectedUpdate, coreMemoriesFromRows,
} from './growthloop.js';
import {
  reviewCandidates as reviewCandidatesFull, scheduleReview as scheduleReviewFull, offerHistoryOf as offerHistoryOfFull,
  presentGrowthReview as presentGrowthReviewFull, localDayOf, isOfferEvent, isIntegrationOffer,
  OFFER_TYPE, OFFER_TAG,
  createRepairReviewIndex, addRepairReviewEvent,
  reviewLiveEvents,
} from './growthreview.js';
import {
  integrationSettingsOf, integrationCandidates, integrationGate, scheduleIntegration, relationshipClusters, unsettledExperiencesIndexed,
  createIntegrationState, integrationStateIngestRefs, integrationStateIngestEff, integrationStateThemes,
} from './integration.js';
import { presentGrowth as presentGrowthFull } from './l2wirepresent.js';
import { indexedEnvelopeText } from './visibleview.js';
import { STATUS_BY_TYPE as WILL_STATUS_BY_TYPE, isHerExpression } from './will.js';
import {
  DAY_MS, LINK_TYPES, REVISION_TYPES, VERDICT_LABEL, WITHDRAW_TAGS,
  isObj, isPlainObject, clip, dateOf, tagsOf, msOf, recordedMsOf,
  isOfferLike, isOfferEventX, offerKeyOfX, verdictOf, stanceOf, refsValidForLink,
  pushMapList, bumpTouched,
  computeTrajectory, ensureTrajectories, linkedTrajectories, affectedJudgmentIdsOnAbsorb,
  updateAnchorEntry, ensureContradictions, insertTimeIndexOnAbsorb, missedIndexed,
  updateRelevancePoolOnAbsorb, removeTouchedEntry, insertTouchedEntry, relevantIndexed,
  reviewCandidatesIndexed, nonHerCountAfter, scheduleReviewIndexed,
} from './growthindexstate.js';

export const GROWTH_INDEX_VERSION = 1;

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
function ingestOwnerTailAndCore(ix, e, type, srcKind) {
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
}

function markIntegrationInvalidations(ix, e, type, tags, srcKind) {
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
}

function ingestRepairEvent(ix, e, index) {
  // P5-D：关系修复回看的轻量增量索引（只收互动/修复/停止/新迹象相关事件，不扫全本）。
  try { addRepairReviewEvent(ix.repairIndex, e, index); } catch { ix.degraded = true; }
}

function ingestWillAndHerFeedback(ix, e, index, type, srcKind) {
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
}

function ingestTimestampsAndHerSignals(ix, e, type, tags, srcKind) {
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
}

function ingestCommonLookups(ix, e, tags) {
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
}

function ingestTalksAndTurnTimes(ix, e, type, srcKind) {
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
}

function ingestOffersAndTouched(ix, e, type) {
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
}

function ingestLatestReview(ix, e, type, tags) {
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
}

function ingestJudgment(ix, e, index, srcKind) {
  // ---- 判断 ----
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
}

function ingestRevision(ix, e, index, type, srcKind) {
  // ---- 修订（revise / revision / judgment-revised）----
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
}

function ingestObservation(ix, e, index, type) {
  // ---- 行动 / 后果 ----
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
}

function ingest(ix, e, index) {
  if (!isPlainObject(e)) { ix.degraded = true; return; }
  try {
    const type = e.type;
    const tags = Array.isArray(e.tags) ? e.tags : [];
    const srcKind = isObj(e.source) ? e.source.kind : undefined;
    if (Number.isInteger(e.seq) && e.seq > ix.lastSeqSeen) ix.lastSeqSeen = e.seq;
    ingestOwnerTailAndCore(ix, e, type, srcKind);
    markIntegrationInvalidations(ix, e, type, tags, srcKind);
    ingestRepairEvent(ix, e, index);
    ingestWillAndHerFeedback(ix, e, index, type, srcKind);
    ingestTimestampsAndHerSignals(ix, e, type, tags, srcKind);
    ingestCommonLookups(ix, e, tags);
    ingestTalksAndTurnTimes(ix, e, type, srcKind);
    ingestOffersAndTouched(ix, e, type);
    ingestLatestReview(ix, e, type, tags);
    if (type === 'judgment') { ingestJudgment(ix, e, index, srcKind); return; }
    if (REVISION_TYPES.has(type)) { ingestRevision(ix, e, index, type, srcKind); return; }
    if (type === 'action-observed' || type === 'outcome-observed') { ingestObservation(ix, e, index, type); return; }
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
