/**
 * 第 2 层 · 成长三节共享增量派生索引的内部状态与派生 helper（T-105 / spec-ledger-latency@1）。
 *
 * 从 growthindex.js 拆出的内部状态/派生 helper 块：顶部共享常量与小 helper，以及「轨迹」起的
 * 索引状态/派生 helper（computeTrajectory … scheduleReviewIndexed），定义保持原样。
 * createGrowthIndex / absorb / ingest / attachIndexMethods / present / 文件缓存仍在 growthindex.js；
 * 本模块不得反向 import growthindex.js（避免循环依赖）。
 */
import {
  REVIEW_DEFAULTS, reviewSettingsOf, reviewSettingsOf as reviewSettingsOfOrig,
  growthTrajectories as growthTrajectoriesFull,
} from './growth.js';
import { memoryTokens, isToolFailureReceipt } from './growthloop.js';
import {
  renderReviewCard, localDayOf, isIntegrationOffer, OFFER_TYPE, OFFER_KEY_PREFIX, OFFER_CARD_PREFIX,
  outcomeReviewCandidateOf, interestReviewCandidatesOf, changeReviewCandidatesOf, repairReviewCandidatesOf,
} from './growthreview.js';
import { selfStatements, boundaries } from './selfpage.js';
import { impressions } from './impression.js';
import { openItems } from './relation.js';
import { envelopeOf } from './envelope.js';
import { willState } from './will.js';
import { evidenceTextOf, materialTextOf } from './evidenceorigin.js';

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

export {
  DAY_MS,
  LINK_TYPES,
  REVISION_TYPES,
  VERDICT_LABEL,
  WITHDRAW_TAGS,
  isObj,
  isPlainObject,
  clip,
  dateOf,
  tagsOf,
  msOf,
  recordedMsOf,
  isOfferLike,
  isOfferEventX,
  offerKeyOfX,
  verdictOf,
  stanceOf,
  refsValidForLink,
  pushMapList,
  bumpTouched,
  computeTrajectory,
  ensureTrajectories,
  linkedTrajectories,
  affectedJudgmentIdsOnAbsorb,
  updateAnchorEntry,
  ensureContradictions,
  insertTimeIndexOnAbsorb,
  missedIndexed,
  updateRelevancePoolOnAbsorb,
  removeTouchedEntry,
  insertTouchedEntry,
  relevantIndexed,
  reviewCandidatesIndexed,
  nonHerCountAfter,
  scheduleReviewIndexed,
};
