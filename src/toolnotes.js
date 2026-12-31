/**
 * 第 2 层 · 工具面执行器（core-178）：remember / reflect / replay / recall / diary。
 * 只做参数校验、引用校验（存在、可见、未删、非派生、非日记）与委派已有写入/检索函数；
 * 不注册工具、不写幂等索引、不外发。所有函数永不抛：失败 {ok:false, why, message}。
 */
import { isPerchError } from './errors.js'; import { readEvents } from './ledgerread.js';
import { currentEpochEvents } from './epochview.js'; import { filterVisible } from './visibility.js';
import { filterAccessible } from './hostaccess.js';
import { search, isPerceptionEvent } from './search.js';
import { isDiary, writeDiary, writeNote, writeWill } from './capture.js'; import { maybeWriteReflection, writeReplay } from './reflect-entry.js';
import { STATUS_BY_TYPE, TERMINAL_STATUSES, kindOf as willKindOf, isHerExpression } from './will.js';
import { HAZARDS } from './hazards.js';
import { envelopeView } from './continuity.js';
import { writeVerdict } from './writeguard.js';
import { renderSelfTestimony } from './render.js';
import { visibleStatements } from './fade.js';
import { ruleGates, revisionHistory } from './stance.js';
import { selfStatements, boundaries } from './selfpage.js';
import { willState } from './will.js';
import { deriveNameState, nameEvidenceIds, NAME_RESPONSE_KINDS } from './names.js';
import { legacyViewPage, readLegacyViewFile, legacyJudgmentEntries, LEGACY_VIEW_CATEGORIES } from './legacyview.js';
import { LEGACY_REVIEW_SELF_TAG } from './legacyreview.js';
import { impressions, peopleKnown, personLabels, personNames, IMPRESSION_TAG } from './impression.js';
import { aliasTable } from './indexing.js';
import { integrationCandidates, renderIntegration, integrationSettingsOf } from './integration.js';
import { associateMatterEvents, isOwnerUtterance } from './matterlink.js';
import { effectiveJudgmentOf } from './growth.js';
import { isToolFailureReceipt } from './growthloop.js';
import { deletionClosure } from './affectpresent.js';
import { REPAIR_RESTRICTED_KINDS, REPAIR_LINK_KINDS, repairNoteRule, repairLinkRule } from './repairnotes.js';
export const TOOL_WHY = Object.freeze(['bad-args', 'bad-refs', 'denied', 'internal']);
export const RECALL_KINDS = Object.freeze(['judgment', 'revise', 'refusal', 'reunion', 'see', 'self', 'diary', 'reflect', 'replay', 'names', 'legacy', 'impression', 'review']);
export const RECALL_KIND_MAP = Object.freeze({
  judgment: 'type:judgment', revise: 'type:revise', refusal: 'type:refusal', reunion: 'type:reunion', see: 'type:see',
  self: 'tag:self-statement', diary: 'tag:diary', reflect: 'tag:reflect', replay: 'tag:replay', names: 'tag:names', legacy: 'tag:legacy', impression: 'tag:impression',
});
export const RECALL_LIMIT_DEFAULT = 10;
export const RECALL_LIMIT_MAX = 50;
export const RECALL_MAX_CHARS = 4000;
export const TEXT_MAX = 2000;
const NOTE_KINDS = ['judgment', 'self', 'revise', 'refusal', 'reunion', 'impression', 'promise', 'question', 'relation', 'milestone', 'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped', 'name-accept', 'name-reject', 'name-change', 'action-observed', 'outcome-observed', 'revision', 'judgment-revised', 'affect-report', 'affect-revisited', 'affect-revised', 'regulation-action', 'rupture-noted', 'repair-proposed', 'repair-followup', 'repair-stop'];
// P4-A：她的感受只来自可信她本人会话主动提交的原句与引用；四种受限 kind 不走通用事件入口。
const AFFECT_KINDS = ['affect-report', 'affect-revisited', 'affect-revised', 'regulation-action'];
const GROWTH_KINDS = ['action-observed', 'outcome-observed', 'revision', 'judgment-revised'];
const STANCES = ['hold', 'adopt', 'doubt', 'reject', 'withdraw'];
const VERDICTS = ['refuted', 'refined', 'confirmed'];
const KIND_FIELDS = {
  judgment: ['stance', 'scope', 'evidence_refs', 'counterevidence_refs', 'uncertainty', 'contradicts'], self: ['unsure'], revise: ['verdict', 'evidence_refs', 'counterevidence_refs', 'scope'], refusal: [], reunion: [],
  impression: ['about'], promise: [], question: [], relation: ['about', 'scope', 'permit', 'survived'], milestone: [],
  'promise-fulfilled': [], 'promise-dropped': [], 'question-answered': [], 'question-dropped': [],
  'name-accept': [], 'name-reject': [], 'name-change': [],
  'action-observed': [], 'outcome-observed': [], revision: [], 'judgment-revised': [],
  'affect-report': [], 'affect-revisited': [], 'affect-revised': [], 'regulation-action': [],
  'rupture-noted': [], 'repair-proposed': [], 'repair-followup': [], 'repair-stop': [],
};
const NOTE_FIELDS = ['unsure', 'verdict', 'stance', 'scope', 'evidence_refs', 'counterevidence_refs', 'uncertainty', 'about', 'permit', 'survived', 'contradicts'];
const CLOSE_KINDS = ['promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped'];
// wire/7a：perch_remember 也承载她的长期意愿 / 兴趣 / 计划——kind 直接取 will.STATUS_BY_TYPE 的 13 个事件类型（与账本 type 一一对应）。
const WILL_TYPES = Object.keys(STATUS_BY_TYPE);
const WILL_CREATE_TYPES = ['intention-created', 'interest-noted', 'plan-proposed'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const REF_MSG = '指回去的那件事找不到或者不能引用';
const INTERNAL_MSG = '内部出了岔子，等一下再试';
const bad = (message = '传进来的东西不对，改对了再试') => ({ ok: false, why: 'bad-args', message });
const fail = (why, message) => ({ ok: false, why, message });
const isObj = (v) => { try { if (v === null || typeof v !== 'object' || Array.isArray(v)) return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const isStrArr = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const uniq = (list) => [...new Set(list)];
const textOk = (text) => typeof text === 'string' && text.trim() !== '' && text.length <= TEXT_MAX;
const dayOk = (s) => { if (typeof s !== 'string' || !DAY.test(s)) return false; const ms = Date.parse(`${s}T00:00:00Z`); return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s; };
const readArgs = (args, keys) => { if (!isObj(args)) return null; const out = {}; try { for (const k of keys) out[k] = args[k]; } catch { return null; } return out; };
const readerOk = (r) => { try { return isObj(r) && (r.viewer === 'owner' || r.viewer === 'guest') && typeof r.instanceId === 'string' && r.instanceId.trim() !== ''; } catch { return false; } };
/** deps 快照与校验：file 非空串（否则 internal）；reader 非法 denied；now 缺省时钟；toolUseId → <id>:result。 */
function depsOf(deps) {
  if (!isObj(deps)) return { err: fail('denied', '现在不能写') };
  let raw;
  // selfTestimonyImpl 仅供测试注入 render/visible 实现，用来证明证词管线的 fail-closed（生产调用不传）。
  try { raw = { settings: deps.settings, file: deps.file, reader: deps.reader, now: deps.now, toolUseId: deps.toolUseId, recallTaintRefs: deps.recallTaintRefs, grants: deps.grants, allowedScopes: deps.allowedScopes, selfTestimonyImpl: deps.selfTestimonyImpl, legacyViewFile: deps.legacyViewFile, herSelf: deps.herSelf === true }; }
  catch { return { err: fail('internal', INTERNAL_MSG) }; }
  if (typeof raw.file !== 'string' || raw.file === '') return { err: fail('internal', INTERNAL_MSG) };
  if (!readerOk(raw.reader)) return { err: fail('denied', '现在不能写') };
  const now = raw.now === undefined ? () => new Date() : raw.now;
  if (typeof now !== 'function') return { err: fail('internal', INTERNAL_MSG) };
  const tu = raw.toolUseId;
  return {
    file: raw.file, reader: raw.reader, now, grants: raw.grants ?? [], allowedScopes: raw.allowedScopes, recallTaintRefs: raw.recallTaintRefs, selfTestimonyImpl: raw.selfTestimonyImpl, legacyViewFile: raw.legacyViewFile, herSelf: raw.herSelf === true, settings: raw.settings,
    id: typeof tu === 'string' && tu.trim() !== '' ? `${tu}:result` : undefined,
  };
}

/** A13：记忆区写入的信任闸（writeguard.writeVerdict）。已认证调用者的 reader.viewer（'owner' | 'guest'）在 SOURCE_TRUST 词表内：
 *  owner 可写 memory 区；guest（untrusted）不得把内容写进她的记忆。事件落账的 source 仍由 capture/reflect 写死 her，不改账本字段。 */
function memoryZoneAllows(d) {
  try { return writeVerdict(d.reader.viewer, 'memory').ok === true; } catch { return false; }
}
const memoryWriteDenied = () => fail('denied', '现在不能写');
/** 旧判断参考件里的 judgment 出处编号集合（读不到返回空集合，不挡其它写入）。只用来识别「针对旧判断的重判」。 */
function legacyJudgmentIdsOf(d) {
  const out = new Set();
  try {
    if (typeof d.legacyViewFile !== 'string' || d.legacyViewFile === '') return out;
    const view = readLegacyViewFile(d.legacyViewFile);
    if (!view) return out;
    for (const item of legacyJudgmentEntries(view)) if (typeof item.sourceId === 'string' && item.sourceId !== '') out.add(item.sourceId);
  } catch { /* 参考件读不出来时按没有旧判断处理 */ }
  return out;
}
/** 同一 toolUseId 重放：事件 id（<toolUseId>:result）已在账本 → 不重复写，按原成功返回。 */
function alreadyWritten(d) {
  if (typeof d.id !== 'string' || d.id === '') return false;
  const evs = currentEpochEvents(readEvents(d.file));
  return evs.some((e) => e && typeof e === 'object' && e.id === d.id);
}

/** 统一外壳：args 快照（getter 抛 → bad-args）；外层捕获 PerchError，永不抛。 */
function wrap(args, keys, deps, body) {
  const a = readArgs(args, keys);
  if (a === null) return bad();
  try {
    const d = depsOf(deps);
    if (d.err) return d.err;
    return body(a, d);
  } catch (error) {
    if (isPerchError(error) && error.code === 'E_BAD_ARGUMENT') return bad(error.message);
    return fail('internal', INTERNAL_MSG);
  }
}

/** B3：growth-review-offer 只是系统提醒状态，不得进入她的召回/引用/记忆面（含 allowedScopes 分支）。 */
function withoutOfferEvents(events) {
  try {
    if (!Array.isArray(events)) return [];
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const e = events[i];
      if (e !== null && typeof e === 'object' && e.type === 'growth-review-offer') continue;
      out.push(e);
    }
    return out;
  } catch { return []; }
}
/** 可见事件：deps.allowedScopes 是数组 → 按对话受众 scope 白名单（core-194），并叠加 reader 身份：
 * 'owner' scope 只属于 owner reader（authority.defaultScopesFor：guest 默认只见 public），非 owner 一律剔掉 owner scope；
 * 否则旧 reader+grants 规则（now 传 null，与 visibility 口径一致）。 */
function visibleEventsFor(d, events) {
  // B3：growth-review-offer 只是系统提醒状态，不得进入她的召回/引用/记忆面（含 allowedScopes 分支）。
  if (!Array.isArray(d.allowedScopes)) return withoutOfferEvents(filterVisible(d.reader, events, { grants: d.grants, now: null }));
  const scopes = d.reader.viewer === 'owner' ? d.allowedScopes : d.allowedScopes.filter((s) => s !== 'owner');
  return withoutOfferEvents(filterAccessible(events, scopes));
}
/** 读账本并计算可见事件。 */
function contextOf(d) {
  const events = currentEpochEvents(readEvents(d.file));
  return { events, visible: visibleEventsFor(d, events) };
}
/** 把 about（名字或人物 id）解析回账本里认得的人物 id：先认现成 id，再认别名表，最后按出现过的昵称/群名片唯一匹配。 */
function resolveAboutPerson(visible, raw) {
  const about = typeof raw === 'string' ? raw.trim() : '';
  if (about === '') return { ok: false, why: 'empty' };
  const known = new Set();
  try { for (const p of peopleKnown(visible).people) known.add(p.personId); } catch { return { ok: false, why: 'unknown' }; }
  if (known.has(about)) return { ok: true, personId: about };
  try {
    const aliases = aliasTable(visible).aliases;
    if (Object.prototype.hasOwnProperty.call(aliases, about)) {
      const canonical = aliases[about];
      if (typeof canonical === 'string' && canonical.trim() !== '') return { ok: true, personId: canonical };
    }
  } catch { /* 别名表读不动就继续按称呼找 */ }
  const hits = [];
  try {
    for (const [pid, set] of personLabels(visible)) if (set.has(about)) hits.push(pid);
  } catch { /* 称呼扫描失败当找不到 */ }
  if (hits.length === 1) return { ok: true, personId: hits[0] };
  if (hits.length > 1) return { ok: false, why: 'ambiguous' };
  return { ok: false, why: 'unknown' };
}

/** 公共引用校验：每个 id 须在可见事件里，非墓碑/被删/derived/derived-invalidated/diary；revise 与 replay 追加限制。 */
function checkRefs(ctx, ids, revise = false, replay = false) {
  const byId = new Map();
  for (const e of ctx.visible) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
  const gone = new Set();
  for (const e of ctx.events) {
    if (isObj(e) && e.type === 'deleted' && Array.isArray(e.refs)) for (const r of e.refs) if (typeof r === 'string') gone.add(r);
  }
  for (const id of ids) {
    const e = byId.get(id);
    if (e === undefined || gone.has(id) || e.type === 'deleted' || e.type === 'derived'
      || e.type === 'derived-invalidated' || e.type === 'growth-review-offer' || isDiary(e)) return false;
    const tags = Array.isArray(e.tags) ? e.tags : [];
    if (revise) {
      const self = e.type === 'think' && tags.includes('self-statement');
      const impression = tags.includes(IMPRESSION_TAG) && (e.type === 'think' || e.type === 'utterance');
      if (!(e.type === 'judgment' || e.type === 'refusal' || self || impression)) return false;
      if (!(isObj(e.source) && e.source.kind === 'her')) return false;
    }
    if (replay && tags.includes('replay')) return false;
  }
  return true;
}

/** P4-A 四种受限感受 kind 的引用规则（纯检查，不改入参）：
 *  - affect-report：refs 至少一条指到当前可见经历（see）或她自己的表达（her 的 utterance/think）；
 *  - affect-revisited / affect-revised：恰好一条更早同主体有效 affect-report，其余引用只能是可见经历；
 *  - regulation-action：至少关联一条更早有效 affect-report，其余可附可见经历/她的表达。
 *  多根、未来、错类、不可见（已在 checkRefs 过滤）均拒。 */
function affectRule(kind, refs, ctx, nowMs) {
  const byId = new Map();
  for (const e of ctx.visible) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
  const isHerSource = (e) => isObj(e.source) && e.source.kind === 'her';
  const isExperience = (e) => isObj(e) && e.type === 'see';
  const isHerExpression = (e) => isObj(e) && isHerSource(e) && (e.type === 'utterance' || e.type === 'think');
  const validReport = (e) => isObj(e) && e.type === 'affect-report' && isHerSource(e)
    && Number.isInteger(e.seq) && typeof e.id === 'string' && e.id.trim() !== ''
    && typeof e.body === 'string' && isStrArr(e.refs);
  const earlier = (e) => {
    if (nowMs === undefined) return true;
    const t = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
    return !Number.isNaN(t) && t <= nowMs;
  };
  if (kind === 'affect-report') {
    if (refs.length === 0) return bad('写 affect-report 需要 refs 指到当轮可见经历或你自己的表达');
    const anchored = refs.some((id) => {
      const e = byId.get(id);
      return e !== undefined && (isExperience(e) || isHerExpression(e));
    });
    if (!anchored) return fail('bad-refs', 'affect-report 的 refs 要指到当轮可见经历或你自己的表达');
    return { ok: true };
  }
  if (kind === 'affect-revisited' || kind === 'affect-revised') {
    const reportIds = refs.filter((id) => { const e = byId.get(id); return validReport(e); });
    if (reportIds.length === 0) return fail('bad-refs', REF_MSG);
    if (reportIds.length !== 1) return fail('bad-refs', '回看/重新理解只能恰好指向一个更早的 affect-report');
    const targetId = reportIds[0];
    if (!earlier(byId.get(targetId))) return fail('bad-refs', '只能指向更早的 affect-report');
    for (const id of refs) {
      if (id === targetId) continue;
      const e = byId.get(id);
      if (!isObj(e) || e.type !== 'see') return fail('bad-refs', '回看/重新理解另附的引用只能是可见经历');
    }
    return { ok: true };
  }
  // regulation-action：只记她自述已经做的调节，关联相关报告。
  const reportIds = refs.filter((id) => { const e = byId.get(id); return validReport(e); });
  if (reportIds.length === 0) return fail('bad-refs', 'regulation-action 需要 refs 关联相关 affect-report');
  for (const id of reportIds) if (!earlier(byId.get(id))) return fail('bad-refs', '只能关联更早的 affect-report');
  for (const id of refs) {
    const e = byId.get(id);
    if (!isObj(e)) return fail('bad-refs', REF_MSG);
    if (validReport(e) || isExperience(e) || isHerExpression(e)) continue;
    return fail('bad-refs', 'regulation-action 只能关联报告、可见经历或你自己的表达');
  }
  return { ok: true };
}

/** P4-A：写前与锁内都复用读侧同一删除闭包（deletionClosure，含 refs/evidence_refs/counterevidence_refs
 *  与隐藏修订传播），先剔除当前 epoch 中已删/失效事件，再按可见集校验引用与目标；
 *  与 affectPresentation / plugin 的 deletionClosure(current, null) 同口径。 */
function affectEffectiveContext(visibleEvents, events) {
  const closure = deletionClosure(events, null);
  const visible = [];
  for (const e of visibleEvents) {
    if (isObj(e) && (e.type === 'deleted' || (typeof e.id === 'string' && closure.has(e.id)))) continue;
    visible.push(e);
  }
  return { events, visible };
}

/** judgment / revise 共用：可选 evidence_refs / counterevidence_refs 必须是字符串数组，各自去重后 ≤20 条，且同一 id 不能两边都放。
 *  非法返回 null（调用方按 bad-args 拒）；字段缺省按空数组（兼容旧写入）。 */
function readEvidenceRefs(a) {
  if (a.evidence_refs !== undefined && !isStrArr(a.evidence_refs)) return null;
  if (a.counterevidence_refs !== undefined && !isStrArr(a.counterevidence_refs)) return null;
  const evRefs = uniq(a.evidence_refs ?? []); const ceRefs = uniq(a.counterevidence_refs ?? []);
  if (evRefs.length > 20 || ceRefs.length > 20) return null;
  if (evRefs.some((x) => ceRefs.includes(x))) return null;
  return { evRefs, ceRefs };
}

/** 记一条判断/自述/改口/拒绝/重聚（writeNote），或一条她的意愿 / 兴趣 / 计划（13 个 will 类型，writeWill）。
 *  will 类型：只用 text/kind/refs/review_after（review_after 仅 plan-proposed）；更新类 refs 必填且须指到一条可见、同类、未结束的条目。
 *  可选 hazards（wire/7a）：只对 writeNote 的 kind 生效，封闭 8 类 id → `hazard:<id>` 标签（写在新事件自己身上，不改旧事件）。 */
export function perchRemember(args, deps) {
  const keys = ['text', 'kind', 'refs', 'unsure', 'verdict', 'stance', 'scope', 'about', 'permit', 'survived', 'contradicts',
    'evidence_refs', 'counterevidence_refs', 'uncertainty', 'happened_at', 'review_after', 'hazards'];
  return wrap(args, keys, deps, (a, d) => {
    const kind = a.kind;
    const isWill = typeof kind === 'string' && WILL_TYPES.includes(kind);
    if (!textOk(a.text) || (!NOTE_KINDS.includes(kind) && !isWill)) return bad();
    if (a.refs !== undefined && !isStrArr(a.refs)) return bad();
    // P5-E：她的显式关联必须是严格三元组 [破裂, 修复提案, 主人原话]，不能靠去重把多余/重复项吞掉。
    if (REPAIR_LINK_KINDS.includes(kind) && (!Array.isArray(a.refs) || a.refs.length !== 3 || new Set(a.refs).size !== 3)) {
      return bad('refs 必须严格是 [破裂, 修复提案, 主人原话] 三条');
    }
    const refs = uniq(a.refs ?? []);
    if (refs.length > 20) return bad();
    // wire/7a：可选 hazards —— 只收封闭 8 类 id（hazards.HAZARDS），去重保序后写成 `hazard:<id>` 标签，只落在本次新写的事件上。
    let hazardTags = [];
    if (a.hazards !== undefined) {
      if (!isStrArr(a.hazards) || a.hazards.length > HAZARDS.length) return bad();
      const ids = uniq(a.hazards);
      if (ids.some((id) => !HAZARDS.includes(id))) return bad();
      hazardTags = ids.map((id) => `hazard:${id}`);
    }
    if (isWill) {
      if (a.hazards !== undefined) return bad(); // hazards 只配 writeNote 的 kind（意愿/兴趣/计划不是别人的话）
      for (const f of NOTE_FIELDS) if (a[f] !== undefined) return bad();
      if (a.happened_at !== undefined) return bad();
      if (a.review_after !== undefined) {
        if (kind !== 'plan-proposed' || typeof a.review_after !== 'string' || Number.isNaN(Date.parse(a.review_after))) return bad();
      }
      const isCreate = WILL_CREATE_TYPES.includes(kind);
      const isClaim = kind === 'intention-created' || kind === 'plan-proposed';
      // P5-E：兴趣的首次记录、回访、暂停、结束都只能由她本人在自己的绑定会话里写；保留 herSelf 时兴趣无 refs 初建。
      const isInterest = kind === 'interest-noted' || kind === 'interest-revisited' || kind === 'interest-paused' || kind === 'interest-ended';
      if (isInterest && !d.herSelf) return fail('denied', '只有她本人在自己的会话里才能记下自己的兴趣');
      if (!memoryZoneAllows(d)) return memoryWriteDenied();
      // D-2026-12-31-003：intention-created / plan-proposed 是她的新认领，必须由她本人写下，
      // 且必须有她本人可见来源或明确指向她本人的表达；无 refs、主人话语、世界见闻、模型无来源自述都不算。
      if (isClaim) {
        if (!d.herSelf) return fail('denied', '只有她本人在自己的会话里才能认领自己的意愿或计划');
        if (refs.length === 0) return fail('bad-args', '认领要指回她本人当时的可见来源或原话，不能空着来源');
      } else if (!isCreate && refs.length === 0) return bad();
      const ctx = contextOf(d);
      if (refs.length > 0 && !checkRefs(ctx, refs)) return fail('bad-refs', REF_MSG);
      const byId = new Map();
      for (const ev of ctx.visible) if (isObj(ev) && typeof ev.id === 'string' && !byId.has(ev.id)) byId.set(ev.id, ev);
      const refEvents = refs.map((rid) => byId.get(rid)).filter((x) => x !== undefined);
      if (isClaim) {
        if (!refEvents.some((ev) => isHerExpression(ev))) return fail('bad-refs', '认领只能指回她本人的可见来源或原话，不能拿主人的话或无关事件当来源');
      } else if (!isCreate) {
        // will 更新只允许指向「恰好一条」同类、未到终态的 will 条目：refs 里若夹带跨类/已终止/多条 will 目标一律拒（S4 BLOCK 修复）。
        const willItems = willState(ctx.visible).items;
        const targeted = refs.map((id) => willItems.find((item) => item.id === id)).filter((x) => x !== undefined);
        if (targeted.length === 0) return fail('bad-refs', REF_MSG);
        if (targeted.length !== 1) return bad();
        const target = targeted[0];
        if (willKindOf(kind) !== target.kind || TERMINAL_STATUSES.includes(target.status)) return bad();
        // P4-D：一次尝试（intention-updated / plan-step-observed）指回目标以外，若带来源，至少要有一条她当时可见的表现
        // （她自己的原话/记事），且只能由她本人写；没有可见来源的旧式更新保持原契约，读侧不把它当一次尝试。
        if (kind === 'intention-updated' || kind === 'plan-step-observed') {
          const extraEvents = refEvents.filter((ev) => !willItems.some((it) => it.id === ev.id));
          if (extraEvents.length > 0) {
            if (!extraEvents.some((ev) => isHerExpression(ev))) return fail('bad-refs', '一次尝试要指回她当时可见的表现（她自己的原话或记事）');
            if (!d.herSelf) return fail('denied', '一次尝试只能由她本人指回目标与当时可见的表达');
          }
        }
      }
      if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
      const event = writeWill({
        file: d.file, type: kind, body: a.text, refs, review_after: a.review_after,
        now: d.now, id: d.id, recallTaintRefs: d.recallTaintRefs,
      });
      return { ok: true, written: true, eventId: event.id };
    }
    if (a.review_after !== undefined) return bad();
    for (const f of NOTE_FIELDS) if (a[f] !== undefined && !KIND_FIELDS[kind].includes(f)) return bad();
    // P5-E：revise 带 scope 是她在改自己判断的适用范围；只有她本人在自己的会话里能改（缺/false 均拒且不落账）。
    if (kind === 'revise' && a.scope !== undefined && d.herSelf !== true) {
      return fail('denied', '只有她本人在自己的会话里才能修订判断的适用范围');
    }
    if (REPAIR_RESTRICTED_KINDS.includes(kind)) {
      if (a.hazards !== undefined || a.happened_at !== undefined) return bad();
      // 只绑定她本人会话 + owner 私域：guest/主人会话/别的会话不能替她写，也不能当别人的话写。
      if (!d.herSelf) return fail('denied', '只有她本人在自己的会话里才能记下关系修复');
      if (!memoryZoneAllows(d)) return memoryWriteDenied();
      if (refs.length === 0) return bad('记下这件事要引用已经发生的可见记录');
      const ctx = contextOf(d);
      if (!checkRefs(ctx, refs)) return fail('bad-refs', REF_MSG);
      const isLink = REPAIR_LINK_KINDS.includes(kind);
      const check = isLink ? repairLinkRule(kind, refs, ctx.visible, undefined) : repairNoteRule(kind, refs, ctx.visible, undefined);
      if (check.ok !== true) return fail(isLink ? 'bad-refs' : 'bad-refs', check.message);
      // 锁内重验：重读账本后重新核对引用、顺序、停止与写权限；时间取落账宿主的 now。
      const recheck = (events, nowMs) => {
        if (!d.herSelf) return { ok: false, message: '只有她本人在自己的会话里才能记下关系修复' };
        if (!memoryZoneAllows(d)) return { ok: false, message: '现在不能写' };
        const fresh = visibleEventsFor(d, events);
        if (!checkRefs({ visible: fresh, events }, refs)) return { ok: false, message: REF_MSG };
        const verdict = isLink ? repairLinkRule(kind, refs, fresh, nowMs) : repairNoteRule(kind, refs, fresh, nowMs);
        return verdict.ok === true ? { ok: true } : { ok: false, message: verdict.message };
      };
      const result = writeNote({
        file: d.file, kind, body: a.text, refs, now: d.now, id: d.id,
        recallTaintRefs: d.recallTaintRefs, recheck,
      });
      const event = result.event;
      return result.duplicate === true
        ? { ok: true, written: true, eventId: event.id, duplicate: true }
        : { ok: true, written: true, eventId: event.id };
    }
    if (AFFECT_KINDS.includes(kind)) {
      if (a.hazards !== undefined || a.happened_at !== undefined) return bad();
      // 只有她本人在绑定会话里调她自己的工具才算本人；guest/主人会话不能替她写感受。
      if (!d.herSelf) return fail('denied', '只有她本人在自己的会话里才能记下自己的感受');
      if (!memoryZoneAllows(d)) return memoryWriteDenied();
      const ctx = contextOf(d);
      const effective = affectEffectiveContext(ctx.visible, ctx.events);
      if (!checkRefs(effective, refs)) return fail('bad-refs', REF_MSG);
      const check = affectRule(kind, refs, effective, undefined);
      if (check.ok !== true) return check;
      // 锁内重验：重读账本后重新核对目标、来源与写权限；时间取落账宿主的 now。
      const recheck = (events, nowMs) => {
        if (!d.herSelf) return { ok: false, message: '只有她本人在自己的会话里才能记下自己的感受' };
        if (!memoryZoneAllows(d)) return { ok: false, message: '现在不能写' };
        const fresh = affectEffectiveContext(visibleEventsFor(d, events), events);
        if (!checkRefs(fresh, refs)) return { ok: false, message: REF_MSG };
        const verdict = affectRule(kind, refs, fresh, nowMs);
        return verdict.ok === true ? { ok: true } : { ok: false, message: verdict.message };
      };
      const result = writeNote({
        file: d.file, kind, body: a.text, refs, now: d.now, id: d.id,
        recallTaintRefs: d.recallTaintRefs, recheck,
      });
      const event = result.event;
      return result.duplicate === true
        ? { ok: true, written: true, eventId: event.id, duplicate: true }
        : { ok: true, written: true, eventId: event.id };
    }
    let evRefs; let ceRefs;
    const aboutOk = (v) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= 120;
    if (kind === 'judgment') {
      if (a.stance !== undefined && !STANCES.includes(a.stance)) return bad();
      for (const v of [a.scope, a.uncertainty]) if (v !== undefined && (typeof v !== 'string' || v.trim() === '')) return bad();
      if (a.contradicts !== undefined && typeof a.contradicts !== 'boolean') return bad();
      if (a.contradicts === true && refs.length === 0) return bad();
      const parsed = readEvidenceRefs(a);
      if (parsed === null) return bad();
      evRefs = parsed.evRefs; ceRefs = parsed.ceRefs;
    } else if (kind === 'self') {
      if (a.unsure !== undefined && typeof a.unsure !== 'boolean') return bad();
      if (refs.length === 0) return bad();
    } else if (kind === 'revise') {
      if (!VERDICTS.includes(a.verdict) || refs.length === 0) return bad();
      // P5-B：revise 可带新的适用范围；只在指回 judgment 时被接受（见下方目标类型校验）。
      if (a.scope !== undefined && (typeof a.scope !== 'string' || a.scope.trim() === '')) return bad();
      // P3：修订可带这次修订的新依据/新反证；校验、去重、上限与 judgment 共用同一口径。
      const parsed = readEvidenceRefs(a);
      if (parsed === null) return bad();
      evRefs = parsed.evRefs; ceRefs = parsed.ceRefs;
    } else if (kind === 'impression') {
      if (!aboutOk(a.about) || refs.length === 0) return bad();
    } else if (kind === 'relation') {
      if (!aboutOk(a.about)) return bad();
      for (const v of [a.scope, a.permit, a.survived]) if (v !== undefined && (typeof v !== 'string' || v.trim() === '')) return bad();
      if (a.scope === undefined && a.permit === undefined && a.survived === undefined) return bad();
    } else if (CLOSE_KINDS.includes(kind) || NAME_RESPONSE_KINDS.includes(kind) || GROWTH_KINDS.includes(kind)) {
      if (refs.length === 0) return bad();
    }
    let selfReviewTags = [];
    if (kind === 'judgment' && refs.length > 0) {
      const legacyIds = legacyJudgmentIdsOf(d);
      if (refs.some((id) => legacyIds.has(id))) {
        if (!d.herSelf) return fail('denied', '旧判断复核只能由她本人在跟她说话的会话里写');
        selfReviewTags = [LEGACY_REVIEW_SELF_TAG];
      }
    }
    const ctx = contextOf(d);
    let aboutValue = a.about;
    if (kind === 'impression' || kind === 'relation') {
      const target = resolveAboutPerson(ctx.visible, a.about);
      if (!target.ok) {
        return bad(target.why === 'ambiguous'
          ? 'about 对上了不止一个人，请填人物 id 或用更明确的称呼'
          : 'about 没对上账本里认得的人，请填你看到的名字或人物 id');
      }
      aboutValue = target.personId;
    }
    if (!checkRefs(ctx, refs, kind === 'revise') || !checkRefs(ctx, [...(evRefs ?? []), ...(ceRefs ?? [])])) {
      return fail('bad-refs', REF_MSG);
    }
    // P5-B：scope 只能修订 judgment 的适用范围；目标含印象/自述/拒绝等非 judgment 一律拒绝且不落账。
    if (kind === 'revise' && a.scope !== undefined) {
      const typeById = new Map();
      for (const e of ctx.visible) if (isObj(e) && typeof e.id === 'string' && !typeById.has(e.id)) typeById.set(e.id, e.type);
      if (!refs.every((id) => typeById.get(id) === 'judgment')) return fail('bad-refs', 'scope 只能写在指回判断（judgment）的 revise 上');
    }
    // A4：成长 kind 的 refs 目标类型校验；contradicts=true 至少一条指向 judgment。其它合法 refs 仍可作上下文，不参与轨迹连线。
    if (GROWTH_KINDS.includes(kind) || (kind === 'judgment' && a.contradicts === true)) {
      const typeById = new Map();
      for (const e of ctx.visible) if (isObj(e) && typeof e.id === 'string' && !typeById.has(e.id)) typeById.set(e.id, e.type);
      const typeOf = (id) => typeById.get(id) ?? null;
      const hasJudgment = refs.some((id) => typeOf(id) === 'judgment');
      const okType = kind === 'outcome-observed'
        ? (hasJudgment || refs.some((id) => typeOf(id) === 'action-observed'))
        : hasJudgment;
      if (!okType) return fail('bad-refs', REF_MSG);
    }
    if (NAME_RESPONSE_KINDS.includes(kind)) {
      const evidence = nameEvidenceIds(ctx.visible);
      if (!refs.some((id) => evidence.has(id))) return fail('bad-refs', REF_MSG);
    }
    if (!memoryZoneAllows(d)) return memoryWriteDenied(); // A13：传入校验之后、落账之前过 writeguard 记忆区闸
    if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
    const event = writeNote({
      file: d.file, kind, body: a.text, refs, unsure: a.unsure, verdict: a.verdict, stance: a.stance,
      scope: a.scope, about: aboutValue, permit: a.permit, survived: a.survived, contradicts: a.contradicts,
      evidence_refs: evRefs, counterevidence_refs: ceRefs, uncertainty: a.uncertainty,
      happened_at: a.happened_at, tags: [...hazardTags, ...selfReviewTags], now: d.now, id: d.id, recallTaintRefs: d.recallTaintRefs,
    });
    return { ok: true, written: true, eventId: event.id };
  });
}

/** 反思：refs 可选（给则校验）；maybeWriteReflection 有料才写，没料 {ok:true, written:false}。 */
export function perchReflect(args, deps) {
  return wrap(args, ['text', 'refs'], deps, (a, d) => {
    if (!textOk(a.text)) return bad();
    if (a.refs !== undefined && !isStrArr(a.refs)) return bad();
    const refs = uniq(a.refs ?? []);
    if (refs.length > 20) return bad();
    const ctx = contextOf(d);
    if (refs.length > 0 && !checkRefs(ctx, refs)) return fail('bad-refs', REF_MSG);
    if (!memoryZoneAllows(d)) return memoryWriteDenied(); // A13：writeguard 记忆区闸（guest 不可写）
    if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
    const res = maybeWriteReflection({
      events: ctx.events, file: d.file, body: a.text, refs, unsure: refs.length === 0, tags: ['reflect'],
      now: d.now, id: d.id, recallTaintRefs: d.recallTaintRefs,
    });
    if (res.wrote === true) return { ok: true, written: true, eventId: res.event?.id ?? null };
    return { ok: true, written: false };
  });
}

/** 重演：refs 必填非空；公共引用校验之外不得指向 replay 事件；调 writeReplay。 */
export function perchReplay(args, deps) {
  return wrap(args, ['text', 'refs'], deps, (a, d) => {
    if (!textOk(a.text) || !isStrArr(a.refs)) return bad();
    const refs = uniq(a.refs);
    if (refs.length === 0) return bad();
    const ctx = contextOf(d);
    if (!checkRefs(ctx, refs, false, true)) return fail('bad-refs', REF_MSG);
    if (!memoryZoneAllows(d)) return memoryWriteDenied(); // A13：writeguard 记忆区闸（guest 不可写）
    if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
    const event = writeReplay({ file: d.file, body: a.text, refs, tags: ['replay'], now: d.now, id: d.id, recallTaintRefs: d.recallTaintRefs });
    return { ok: true, written: true, eventId: event.id };
  });
}

const itemKind = (e, kind) => {
  const [form, val] = RECALL_KIND_MAP[kind].split(':');
  return form === 'type' ? e.type === val : Array.isArray(e.tags) && e.tags.includes(val);
};

const dateOfTs = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');

/** core-239：kind='revise' 的召回把改口记录渲染成「旧说法 → 新说法」（stance.revisionHistory）：
 *  旧说法按 revise.refs 指回的自述原文取证，找不到原文如实写「旧说法找不到原文」；一次改口指多条旧说法 → 多行。
 *  返回 Map(reviseId → 证词文本)；无记录/失败 → null（调用方回落原文）。 */
function reviseTestimonyOf(visible) {
  try {
    const byId = new Map();
    for (const e of visible) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    const { entries } = revisionHistory(visible);
    const rows = new Map();
    for (const entry of entries) {
      if (typeof entry.toId !== 'string' || typeof entry.toBody !== 'string') continue;
      const from = typeof entry.fromBody === 'string' ? `「${entry.fromBody}」` : '旧说法找不到原文';
      const ts = byId.get(entry.toId)?.ts;
      const row = `- 你改过口：${from} → 「${entry.toBody}」（${dateOfTs(ts)}，${entry.toId}）`;
      if (!rows.has(entry.toId)) rows.set(entry.toId, []);
      rows.get(entry.toId).push(row);
    }
    const lines = new Map();
    for (const [toId, list] of rows) lines.set(toId, list.join('\n'));
    return lines;
  } catch { return null; }
}

/** core-239 / P3：kind='refusal' 的召回按事件规则闸（stance.ruleGates）与 verdict 标注现行性：
 *  规范 revise（带 verdict）优先：confirmed/refined 仍现行（refined 用最新修订正文，旧拒绝原文保留）；
 *  refuted → 「已推翻」并给修订 id/说明；没有规范修订时旧式无 verdict 的 revise 仍按 stance 兼容语义标撤回；
 *  revision / judgment-revised 只进历史轨迹，不改现行。非 her / 坏条目 → 不进 Map（回落原文）。 */
function refusalTestimonyOf(visible) {
  try {
    const kept = new Set(ruleGates(visible).gates.map((g) => g.id));
    const revises = [];
    for (let index = 0; index < visible.length; index += 1) {
      const r = visible[index];
      if (!isObj(r) || r.type !== 'revise') continue;
      const { id, seq, refs, tags, body } = r;
      if (!Number.isInteger(seq) || typeof id !== 'string' || id === '' || !isStrArr(refs)) continue;
      const revKind = isObj(r.source) && typeof r.source.kind === 'string' ? r.source.kind : 'her';
      const revPerson = isObj(r.source) && typeof r.source.person_id === 'string' ? r.source.person_id : null;
      const verdict = verdictTagOf(tags);
      revises.push({
        id, seq, index, refs, verdict, body: typeof body === 'string' ? body : '',
        speakerKind: revKind,
        speakerPerson: revPerson,
        evidence_refs: Array.isArray(r.evidence_refs) ? r.evidence_refs.filter((x) => typeof x === 'string') : [],
        counterevidence_refs: Array.isArray(r.counterevidence_refs) ? r.counterevidence_refs.filter((x) => typeof x === 'string') : [],
      });
    }
    // G3：改口只对同一说话人自己的拒绝生效；主人（或别的来源）的 revise 不能解除她的拒绝，她的改口也不能解除主人的限制。
    const revisionsFor = (target, speakerKind, speakerPerson) => {
      let normBest = null; let normRefined = null; let legacyBest = null;
      for (const rev of revises) {
        if (rev.speakerKind !== speakerKind) continue;
        if (speakerKind !== 'her' && rev.speakerPerson !== speakerPerson) continue;
        if (rev.seq <= target.seq || !rev.refs.includes(target.id)) continue;
        if (rev.verdict !== null) {
          if (normBest === null || rev.seq > normBest.seq || (rev.seq === normBest.seq && rev.index > normBest.index)) normBest = rev;
          if (rev.verdict === 'refined' && rev.body.trim() !== ''
            && (normRefined === null || rev.seq > normRefined.seq || (rev.seq === normRefined.seq && rev.index > normRefined.index))) normRefined = rev;
        } else if (legacyBest === null || rev.seq > legacyBest.seq || (rev.seq === legacyBest.seq && rev.index > legacyBest.index)) {
          legacyBest = rev;
        }
      }
      return { normBest, normRefined, legacyBest };
    };
    const basisOf = (rev) => {
      const parts = [];
      if (rev === null) return '';
      if (rev.evidence_refs.length > 0) parts.push(`修订依据：${rev.evidence_refs.join('、')}`);
      if (rev.counterevidence_refs.length > 0) parts.push(`修订反证：${rev.counterevidence_refs.join('、')}`);
      return parts.length > 0 ? `；${parts.join('；')}` : '';
    };
    const lines = new Map();
    for (const e of visible) {
      if (!isObj(e) || typeof e.id !== 'string' || e.type !== 'refusal') continue;
      if (!isObj(e.source) || typeof e.source.kind !== 'string') continue;
      if (!Number.isInteger(e.seq)) continue;
      const speakerKind = e.source.kind;
      const speakerPerson = typeof e.source.person_id === 'string' ? e.source.person_id : null;
      const isHer = speakerKind === 'her';
      const who = isHer ? '你' : (speakerKind === 'owner' ? '主人' : (speakerKind === 'system' ? '系统' : '对方'));
      const speakerNote = isHer ? '' : `；这是${who}说的限制，不是她本人的拒绝`;
      const date = dateOfTs(e.ts);
      const original = typeof e.body === 'string' ? e.body : '';
      const { normBest, normRefined, legacyBest } = revisionsFor(e, speakerKind, speakerPerson);
      if (normBest !== null) {
        const effective = normRefined !== null && normRefined.body !== original ? normRefined.body : original;
        if (normBest.verdict === 'refuted') {
          const explain = normBest.body.trim() !== '' ? `；改口说明：「${normBest.body}」` : '';
          lines.set(e.id, `- ${who}说过不：「${original}」（${date}，${e.id}）（已推翻：refuted，修订 ${normBest.id}${explain}${basisOf(normBest)}${speakerNote}）`);
        } else if (normBest.verdict === 'refined') {
          const current = effective !== original ? `；现行：「${effective}」` : '';
          lines.set(e.id, `- ${who}说过不：「${original}」（${date}，${e.id}）（已修订：refined，修订 ${normBest.id}${current}${basisOf(normBest)}${speakerNote}）`);
        } else {
          const current = effective !== original ? `；现行：「${effective}」` : '';
          lines.set(e.id, `- ${who}说过不：「${original}」（${date}，${e.id}）（仍现行：confirmed，修订 ${normBest.id}${current}${basisOf(normBest)}${speakerNote}）`);
        }
        continue;
      }
      if (legacyBest !== null) {
        lines.set(e.id, `- ${isHer ? '你拒过' : `${who}拒过`}：「${original}」（${date}，${e.id}）（后来撤回了：${legacyBest.id}${basisOf(legacyBest)}${speakerNote}）`);
        continue;
      }
      if (isHer && kept.has(e.id)) lines.set(e.id, `- 你说过不：「${original}」（${date}，${e.id}）（还守着的拒绝）`);
      else if (!isHer) lines.set(e.id, `- ${who}说过不：「${original}」（${date}，${e.id}）（仍有效：${who}说的限制，不是她本人的拒绝）`);
    }
    return lines;
  } catch { return null; }
}

/**
 * core-244 加固：自述管线（render / fade / visibleStatements）内部把异常收成 problems 里一条带结构化标识
 * `failed: true` 的记录（fade.js 的 catch 分支；stage 标出 fade / visibility）。只按这个字段判定，
 * 不再看 why 的中文文案——诊断措辞怎么改都不影响 fail-closed；普通问题（摘要句式拦截、单条坏事件）没有 failed，不算整路失败。
 */
/** P3：读 revise 的 verdict 标签（confirmed / refined / refuted）；没有 → null。 */
function verdictTagOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) if (tag === 'confirmed' || tag === 'refined' || tag === 'refuted') return tag;
  return null;
}

/** P3：一条旧判断的现行性标注（kind=judgment 与通用 query 命中旧判断时共用）。
 *  只认规范 revise（带 verdict 且 refs 指回该判断），与 growth.effectiveJudgmentOf 同口径：
 *  confirmed/refined 仍现行（refined 及 confirmed 后保留最近有效 refined 正文），refuted 已推翻；
 *  修订 id 取最新规范 revise。旧正文不删除，只在条目里明确标成「旧判断原文」；无规范修订 → null（照旧返回原文）。 */
function judgmentCurrentnessOf(visible, id) {
  try {
    let target = null;
    for (const e of visible) if (isObj(e) && e.type === 'judgment' && e.id === id) { target = e; break; }
    if (target === null) return null;
    const eff = effectiveJudgmentOf(visible, id);
    if (eff === null || eff.verdict === null) return null;
    let best = null;
    for (const r of visible) {
      if (!isObj(r) || r.type !== 'revise') continue;
      const verdict = verdictTagOf(r.tags);
      if (verdict === null || !Array.isArray(r.refs) || !r.refs.includes(id)) continue;
      const seq = Number.isInteger(r.seq) ? r.seq : -Infinity;
      if (best === null || seq > best.seq) {
        best = { seq, id: typeof r.id === 'string' ? r.id : '', body: typeof r.body === 'string' ? r.body : '' };
      }
    }
    if (best === null) return null;
    return {
      verdict: eff.verdict, current: eff.current, reviseId: best.id, reviseBody: best.body,
      originalBody: typeof target.body === 'string' ? target.body : '',
      effectiveBody: typeof eff.effectiveBody === 'string' ? eff.effectiveBody : '',
      evidence_refs: Array.isArray(eff.evidence_refs) ? eff.evidence_refs : [],
      counterevidence_refs: Array.isArray(eff.counterevidence_refs) ? eff.counterevidence_refs : [],
      revision_evidence_refs: Array.isArray(eff.revision_evidence_refs) ? eff.revision_evidence_refs : [],
      revision_counterevidence_refs: Array.isArray(eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : [],
    };
  } catch { return null; }
}

/** P3：把现行性标注成一句明确的证词（verdict + 修订 id 都落在正文里；旧判断原文保留但标明不再当作现行）。 */
function judgmentCurrentnessLine(cur, shown) {
  const mark = `（${cur.current ? (cur.verdict === 'refined' ? '已修订' : '仍现行') : '已推翻'}：${cur.verdict}，修订 ${cur.reviseId}）`;
  const oldBody = cur.originalBody;
  let out;
  if (cur.verdict === 'refuted') {
    out = `${mark}旧判断不再现行：「${oldBody}」${cur.reviseBody ? `；改口说明：「${cur.reviseBody}」` : ''}`;
  } else if (cur.effectiveBody !== '' && cur.effectiveBody !== oldBody) {
    out = `${mark}现行：「${cur.effectiveBody}」；旧判断原文：「${oldBody}」`;
  } else {
    out = `${mark}${shown}`;
  }
  // G3：原判断依据与最新修订依据分列，id 可点回；没有依据时不编造。
  const basis = [];
  const addRefs = (label, list) => { if (Array.isArray(list) && list.length > 0) basis.push(`${label}：${list.join('、')}`); };
  addRefs('原依据', cur.evidence_refs);
  addRefs('原反证', cur.counterevidence_refs);
  addRefs('新依据', cur.revision_evidence_refs);
  addRefs('新反证', cur.revision_counterevidence_refs);
  return basis.length > 0 ? `${out}；${basis.join('；')}` : out;
}

function selfStatementComputationFailed(problems) {
  return Array.isArray(problems) && problems.some((p) => isObj(p) && p.failed === true);
}

/** core-239：`perch_recall` 的 kind='self' 走自我陈述渲染契约（render.renderSelfTestimony → fade.visibleStatements）：
 *  命中的自述以带日期的证词行回注（含「当时说没想清楚」/「后来我改了」）；已撤回的不再作为自述证词返回；
 *  被显式取代的旧陈述只在 query（topic）与正文有共同 bigram 时出。
 *  id↔证词对应直接取 render 的结构化 entries（不从展示文案反解析，标点/id 里有括号逗号也不受影响）。
 *  任一环异常或 fade 自报计算失败 → null；调用方对 kind='self' 必须整路不出（fail-closed），绝不回退原话。
 *  impl 仅供测试注入 render / visible 实现；生产走默认的 renderSelfTestimony / visibleStatements。 */
export function selfTestimonyOf(visible, query, impl = null) {
  try {
    const render = impl && typeof impl.render === 'function' ? impl.render : renderSelfTestimony;
    const visibility = impl && typeof impl.visible === 'function' ? impl.visible : visibleStatements;
    // 行级不封顶：证词先全量渲染，最终回注长度仍由 recall 自己的 4000 字预算裁剪（预算只有一处，不双重截断）。
    const rendered = render(visible, { budgetChars: Number.MAX_SAFE_INTEGER, topic: query });
    if (rendered === null || typeof rendered !== 'object') return null;
    // 渲染侧自报计算失败（problems 里带 failed:true）：整路 fail-closed，不能把半截渲染结果当证词。
    if (selfStatementComputationFailed(rendered.problems)) return null;
    if (!Array.isArray(rendered.entries) || !Array.isArray(rendered.withdrawn)) return null;
    const lines = new Map();
    for (const entry of rendered.entries) {
      if (entry === null || typeof entry !== 'object') continue;
      const { id, line } = entry;
      if (typeof id !== 'string' || id === '' || typeof line !== 'string') continue;
      if (!lines.has(id)) lines.set(id, line);
    }
    const withdrawn = new Set(rendered.withdrawn.filter((id) => typeof id === 'string'));
    const vis = visibility(visible, { topic: query });
    if (vis === null || typeof vis !== 'object' || !Array.isArray(vis.hidden) || !Array.isArray(vis.visible)) return null;
    if (selfStatementComputationFailed(vis.problems)) return null;
    const hidden = new Set(vis.hidden.filter((id) => typeof id === 'string'));
    // G3：被规范 refuted 的自述不再当现行证词（与 selfpage/presentSelf 同口径）；原文仍可经普通召回翻到。
    try {
      for (const st of selfStatements(visible).statements) if (st.status === 'refuted') withdrawn.add(st.id);
    } catch { /* 标不出来就沿用 render 的 withdrawn */ }
    return { lines, withdrawn, hidden };
  } catch { return null; }
}

/** G3：人物显示名函数（与 kind=impression 同一口径：有名字用名字，否则用人物 id）。 */
function personLabelFn(visible) {
  const names = personNames(visible);
  return (id) => {
    try {
      if (names.ok && names.names && typeof names.names[id] === 'string' && names.names[id].trim() !== '') return names.names[id];
    } catch { /* 用 id 兜底 */ }
    return id;
  };
}

/** G3：印象的现行性标注行（kind=impression 与通用查询共用；同名不合并，输出主体 id 以便核对是谁）。 */
function impressionLineOf(it, revById, labelOf) {
  const name = labelOf(it.subject);
  const subjectText = name;
  const rev = typeof it.revisedBy === 'string' ? revById.get(it.revisedBy) ?? null : null;
  const verdict = rev === null ? null : rev.verdict;
  const revisedBy = typeof it.revisedBy === 'string' ? it.revisedBy : '';
  const original = typeof it.originalBody === 'string' && it.originalBody !== '' ? it.originalBody : null;
  let status = '';
  let bodyLine = it.body;
  if (it.status === 'refuted' || verdict === 'refuted') {
    status = `，已推翻：refuted，修订 ${revisedBy}`;
    bodyLine = `旧印象不再现行：「${it.body}」${rev !== null && rev.body !== '' ? `；改口说明：「${rev.body}」` : ''}`;
  } else if (verdict === 'confirmed') {
    status = `，仍现行：confirmed，修订 ${revisedBy}`;
    if (original !== null) bodyLine = `现行：「${it.body}」；旧印象原文：「${original}」`;
  } else if (verdict === 'refined') {
    status = `，已修订：refined，修订 ${revisedBy}`;
    bodyLine = original !== null ? `现行：「${it.body}」；旧印象原文：「${original}」` : `现行：「${it.body}」`;
  } else if (it.status === 'revised') {
    status = `，旧式改口：${revisedBy}`;
  }
  const basis = [];
  if (rev !== null) {
    if (Array.isArray(rev.evidence_refs) && rev.evidence_refs.length > 0) basis.push(`修订依据：${rev.evidence_refs.join('、')}`);
    if (Array.isArray(rev.counterevidence_refs) && rev.counterevidence_refs.length > 0) basis.push(`修订反证：${rev.counterevidence_refs.join('、')}`);
  }
  return `对${subjectText}的印象（${dateOfTs(it.ts)}${status}）：${bodyLine}${basis.length > 0 ? `；${basis.join('；')}` : ''}`;
}

/** G3：自述的现行性标注（通用查询用；与 selfpage.selfStatements 同口径，不共用拒绝/判断裁决器）。 */
function selfCurrentnessOf(visible, revById) {
  const lines = new Map();
  try {
    for (const st of selfStatements(visible).statements) {
      const rev = typeof st.revisedBy === 'string' ? revById.get(st.revisedBy) ?? null : null;
      const verdict = rev === null ? null : rev.verdict;
      // G3/D-044：refined（含 refined 后 confirmed）自述在通用查询也必须标现行/修订并给现行正文；未改口的普通自述仍回原文。
      if (st.revisedBy === undefined && st.status !== 'refuted' && st.status !== 'revised') continue;
      const revisedBy = typeof st.revisedBy === 'string' ? st.revisedBy : '';
      const basis = [];
      if (rev !== null) {
        if (Array.isArray(rev.evidence_refs) && rev.evidence_refs.length > 0) basis.push(`修订依据：${rev.evidence_refs.join('、')}`);
        if (Array.isArray(rev.counterevidence_refs) && rev.counterevidence_refs.length > 0) basis.push(`修订反证：${rev.counterevidence_refs.join('、')}`);
      }
      const basisText = basis.length > 0 ? `；${basis.join('；')}` : '';
      const original = typeof st.originalBody === 'string' && st.originalBody !== '' ? st.originalBody : null;
      let line;
      if (st.status === 'refuted' || verdict === 'refuted') {
        line = `（她的自述；已推翻：refuted，修订 ${revisedBy}）旧自述不再现行：「${st.body}」${rev !== null && rev.body !== '' ? `；改口说明：「${rev.body}」` : ''}${basisText}`;
      } else if (st.status === 'revised') {
        line = `（她的自述；旧式改口：${revisedBy}；旧原文不再冒充现行）「${st.body}」${basisText}`;
      } else if (verdict === 'refined' || original !== null && verdict !== 'confirmed') {
        line = `（她的自述；已修订：refined，修订 ${revisedBy}）现行：「${st.body}」${original !== null ? `；旧自述原文：「${original}」` : ''}${basisText}`;
      } else {
        line = `（她的自述；仍现行：confirmed，修订 ${revisedBy}）现行：「${st.body}」${original !== null ? `；旧自述原文：「${original}」` : ''}${basisText}`;
      }
      if (!lines.has(st.id)) lines.set(st.id, line);
    }
  } catch { /* 标注失败保持原文 */ }
  return lines;
}

/** 翻旧事：先取足量 50 → 默认排除 diary / 感知事件（H08） / kind / 日期过滤 → 截 limit → 预算 4000 组装 items。 */
export function perchRecall(args, deps) {
  return wrap(args, ['query', 'limit', 'kind', 'since', 'until', 'offset', 'category', 'matterInfer'], deps, (a, d) => {
    const kind = a.kind;
    if (kind !== undefined && !RECALL_KINDS.includes(kind)) return bad();
    const queryFree = kind === 'names' || kind === 'legacy' || kind === 'impression' || kind === 'review';
    if (queryFree) { if (a.query !== undefined && typeof a.query !== 'string') return bad(); }
    else if (typeof a.query !== 'string' || a.query.trim() === '') return bad();
    const limit = a.limit === undefined ? RECALL_LIMIT_DEFAULT : a.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > RECALL_LIMIT_MAX) return bad();
    if (a.since !== undefined && !dayOk(a.since)) return bad();
    if (a.until !== undefined && !dayOk(a.until)) return bad();
    if (a.since !== undefined && a.until !== undefined && a.since > a.until) return bad();
    if (a.offset !== undefined || a.category !== undefined) {
      if (kind !== 'legacy') return bad();
      if (a.offset !== undefined && (!Number.isInteger(a.offset) || a.offset < 0)) return bad();
      if (a.category !== undefined && !LEGACY_VIEW_CATEGORIES.includes(a.category)) return bad();
    }
    const events = currentEpochEvents(readEvents(d.file));
    // 名字：原生名字机制状态（主人给的命名/爱称、她的回应）；旧账 named 标 legacy。只读、不写账。
    if (kind === 'names') {
      const visibleAll = visibleEventsFor(d, events);
      const st = deriveNameState(visibleAll);
      const lines = [];
      const add = (text) => { if (typeof text === 'string' && text.trim() !== '') lines.push(text); };
      if (st.currentName !== null) add(`你现在的名字是「${st.currentName}」。`);
      else add('现在还没有主人给的名字。');
      for (const n of st.names) {
        const ev = n.evidence.map((x) => x.via || x.text).filter((x) => typeof x === 'string' && x.trim() !== '').slice(0, 2).join(' / ');
        add(`${n.kind === 'name' ? '名字' : '爱称'}「${n.name}」（${n.givenBy === 'legacy' ? '旧账记录' : '主人给的'}；${n.status}）${ev ? '：' + ev : ''}`);
      }
      if (st.currentAliases.length > 0) add(`主人现在叫你的爱称：${st.currentAliases.join('、')}。`);
      const items = []; let budget = RECALL_MAX_CHARS;
      for (let i = 0; i < lines.length && items.length < limit; i += 1) {
        const text = lines[i].slice(0, budget); if (text.length === 0) break; budget -= text.length;
        items.push({ id: `name:${i + 1}`, text, truncated: text.length < lines[i].length, citable: false });
      }
      return { ok: true, items };
    }
    // 印象：按她自己的话列出对某人的印象（最新在前）；query 可选，匹配称呼、人物 id 或正文。
    if (kind === 'impression') {
      const visible = visibleEventsFor(d, events).filter((e) => !isPerceptionEvent(e) && !isDiary(e));
      const all = impressions(visible).items.slice().reverse();
      const names = personNames(visible);
      const labelOf = (id) => {
        try {
          if (names.ok && names.names && typeof names.names[id] === 'string' && names.names[id].trim() !== '') return names.names[id];
        } catch { /* 用 id 兜底 */ }
        return id;
      };
      const q = typeof a.query === 'string' && a.query.trim() !== '' ? a.query.trim().toLowerCase() : '';
      const filtered = all.filter((it) => {
        if (a.since !== undefined || a.until !== undefined) {
          const day = typeof it.ts === 'string' ? it.ts.slice(0, 10) : '';
          if (a.since !== undefined && day < a.since) return false;
          if (a.until !== undefined && day > a.until) return false;
        }
        if (q === '') return true;
        return `${labelOf(it.subject)}\n${it.subject}\n${it.body}`.toLowerCase().includes(q);
      });
      // P3：印象的现行性标注——规范 revise+verdict：confirmed 仍现行（不是已改口）、refined 用现行修订正文并标修订 id、
      // refuted 明确已推翻；旧印象原文只在历史标注里保留。旧式无 verdict 的 revise 仍按旧式改口标出。
      const revById = new Map();
      for (const e of visible) {
        if (!isObj(e) || e.type !== 'revise' || typeof e.id !== 'string') continue;
        const verdict = verdictTagOf(e.tags);
        if (verdict === null) continue;
        revById.set(e.id, {
          verdict, body: typeof e.body === 'string' ? e.body : '',
          evidence_refs: Array.isArray(e.evidence_refs) ? e.evidence_refs.filter((x) => typeof x === 'string') : [],
          counterevidence_refs: Array.isArray(e.counterevidence_refs) ? e.counterevidence_refs.filter((x) => typeof x === 'string') : [],
        });
      }
      const items = []; let budget = RECALL_MAX_CHARS;
      for (const it of filtered) {
        if (items.length >= limit || budget <= 0) break;
        const full = impressionLineOf(it, revById, labelOf);
        const text = full.slice(0, budget);
        if (text.length === 0) break;
        budget -= text.length;
        items.push({ id: it.id, text, truncated: text.length < full.length, citable: true });
      }
      return { ok: true, items };
    }
    // F4/S-1：她主动回看——只读、同源 integrationCandidates；不写 offer、不占定时预算。
    if (kind === 'review') {
      const rs = integrationSettingsOf(d.settings);
      if (rs.mode === 'off') return { ok: true, items: [] };
      const visible = visibleEventsFor(d, events).filter((e) => !isPerceptionEvent(e));
      let cands = [];
      try { cands = integrationCandidates(visible, { nowMs: Date.now() }); } catch { cands = []; }
      let text = '';
      try { text = (renderIntegration(cands, d.settings, {}) || {}).text || ''; } catch { text = ''; }
      if (!text) return { ok: true, items: [] };
      return { ok: true, items: [{ id: 'review:1', text, citable: false }] };
    }
    // 旧版看法参考件：owner-only；每条标明旧版整理可能不准，能追原话的附原话和编号；分页只读，不替她认。
    if (kind === 'legacy') {
      if (!d.reader || d.reader.viewer !== 'owner') return { ok: true, items: [] };
      const view = readLegacyViewFile(d.legacyViewFile);
      if (!view) return { ok: true, items: [] };
      const page = legacyViewPage(view, { limit, maxChars: RECALL_MAX_CHARS, offset: a.offset ?? 0, category: a.category });
      return { ok: true, items: page.items, total: page.total, offset: page.offset, nextOffset: page.nextOffset };
    }
    // core-199：感知事件（host-see/look/notice*）不入普通检索，不参与计数与预算。
    const visible = visibleEventsFor(d, events).filter((e) => !isPerceptionEvent(e));
    // core-183：search 默认排除日记，只有 kind==='diary' 显式放进检索；其后过滤 / citable:false 不变。
    const res = search(visible, a.query, { limit: RECALL_LIMIT_MAX, readScopes: null, withTaint: true, includeDiary: kind === 'diary' });
    const hits = Array.isArray(res.results) ? res.results : [];
    const byId = new Map();
    for (const e of visible) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    // P2：默认只补明确引用/同片段连到的后话；弱线索推断需 matterInfer:true 显式开启，
    // ambiguous/unresolved 永不进入 items（只保留在纯函数诊断里）。只读派生。
    let orderedHits = hits;
    try {
      const anchorIds = [];
      for (const hit of hits) if (hit && typeof hit.id === 'string' && hit.id !== '') anchorIds.push(hit.id);
      if ((kind === undefined || kind === 'see') && anchorIds.length > 0) {
        // 工具路径（宿主 callId 在 depsOf 里生成 d.id）不接受 matterInfer：多余字段剥离，弱推断保持关闭；
        // 仅无 toolUseId 的直接内部调用保留 opt-in（旧测试兼容）；associateMatterEvents 的 infer 能力不变。
        const toolPath = (typeof d.id === 'string' && d.id !== '') || Array.isArray(d.allowedScopes);
        const matterInfer = !toolPath && a.matterInfer === true;
        const related = associateMatterEvents(visible, { anchorIds, infer: matterInfer });
        const seen = new Set(anchorIds);
        const extras = [];
        for (const link of related.links) {
          if (link === null || typeof link !== 'object') continue;
          if (seen.has(link.eventId) || !byId.has(link.eventId)) continue;
          if (link.strength === 'inferred' && !matterInfer) continue;
          const linked = byId.get(link.eventId);
          if (!isOwnerUtterance(linked)) continue;
          if (kind !== undefined && kind !== 'diary' && !itemKind(linked, kind)) continue;
          seen.add(link.eventId);
          extras.push({ id: link.eventId, __matter: { anchorId: link.anchorId, strength: link.strength } });
        }
        if (extras.length > 0) orderedHits = [...hits, ...extras];
      }
    } catch { orderedHits = hits; }
    const testimony = kind === 'self' ? selfTestimonyOf(visible, a.query, d.selfTestimonyImpl) : null;
    // fail-closed（core-239）：证词 / 撤回 / 淡出过滤任一环算不出来，kind='self' 整路不出；不回退原话，
    // 否则已撤回或已淡出的自述会借原文路径重新冒出来。
    if (kind === 'self' && testimony === null) return { ok: true, items: [] };
    const reviseLines = kind === 'revise' ? reviseTestimonyOf(visible) : null;
    const refusalLines = kind === 'refusal' ? refusalTestimonyOf(visible) : null;
    // G3：通用查询（无 kind）也按各域自己的裁决器标出原文/现行性/依据；不共用一个裁决器。
    const isGeneric = kind === undefined;
    let genericRefusalLines = null;
    let genericImpressionLines = null;
    let genericSelfLines = null;
    let genericRevById = null;
    const genericRevMap = () => {
      if (genericRevById !== null) return genericRevById;
      genericRevById = new Map();
      for (const rv of visible) {
        if (!isObj(rv) || rv.type !== 'revise' || typeof rv.id !== 'string') continue;
        const v = verdictTagOf(rv.tags);
        if (v === null) continue;
        genericRevById.set(rv.id, {
          verdict: v, body: typeof rv.body === 'string' ? rv.body : '',
          evidence_refs: Array.isArray(rv.evidence_refs) ? rv.evidence_refs.filter((x) => typeof x === 'string') : [],
          counterevidence_refs: Array.isArray(rv.counterevidence_refs) ? rv.counterevidence_refs.filter((x) => typeof x === 'string') : [],
        });
      }
      return genericRevById;
    };
    const items = [];
    let budget = RECALL_MAX_CHARS;
    for (const hit of orderedHits) {
      if (items.length >= limit) break;
      const id = hit?.id;
      if (typeof id !== 'string') continue;
      const e = byId.get(id);
      if (e === undefined) continue;
      if (kind !== 'diary' && isDiary(e)) continue;
      if (kind !== undefined && !itemKind(e, kind)) continue;
      if (a.since !== undefined || a.until !== undefined) {
        const day = String(e.happened_at ?? e.ts).slice(0, 10);
        if (a.since !== undefined && day < a.since) continue;
        if (a.until !== undefined && day > a.until) continue;
      }
      const item = { id, truncated: false, citable: !isDiary(e) };
      // core-235 G3（B2 注入信封）：perch_recall 的结果是这条检索回注给她的真实通道。只对已授权可见的 visible 集合取信封
      // （continuity.envelopeView → envelope.envelopeOf）：他人/世界/系统的历史指令降级为「历史摘录」，可见的后续更正打「已更正」；
      // 她自己的指令/承诺不降级；坏或缺出处的旧条目回退原文。信封文本替代原文进入同一条目，预算/截断/条目形状不变、不新增字段。
      const view = envelopeView(visible, { seq: e.seq });
      let shown = view.ok === true && view.envelope !== null && typeof view.envelope.text === 'string' ? view.envelope.text : e.body;
      if (testimony !== null) {
        if (testimony.withdrawn.has(id)) continue; // 她已撤回的自述：不算现在的证词（原话仍可经普通 recall 翻到）
        if (testimony.hidden.has(id)) continue; // 被显式取代的旧陈述：本轮话题（query）没谈到它，按淡出门控不出
        const line = testimony.lines.get(id);
        if (line !== undefined) shown = line; // 她自己的证词行：带日期 + 状态注记；预算/截断/条目形状不变
      }
      if (reviseLines !== null) {
        const line = reviseLines.get(id);
        if (line !== undefined) shown = line; // 改口记录：旧说法 → 新说法（指回原文）
      }
      if (refusalLines !== null) {
        const line = refusalLines.get(id);
        if (line !== undefined) shown = line; // 拒绝：还守着 / 被哪次改口撤回
      }
      if (isGeneric) {
        try {
          if (e.type === 'refusal') {
            if (genericRefusalLines === null) genericRefusalLines = refusalTestimonyOf(visible);
            const line = genericRefusalLines !== null && typeof genericRefusalLines.get === 'function' ? genericRefusalLines.get(id) : undefined;
            // 无任何改口/撤回的、她本人的普通拒绝保持原话（既有普通召回行为）；有修订/撤回或说话人不是她时必须标注。
            const hasAnyRevision = visible.some((rv) => isObj(rv) && rv.type === 'revise' && Array.isArray(rv.refs) && rv.refs.includes(id));
            const plainHerKept = isObj(e.source) && e.source.kind === 'her' && !hasAnyRevision && typeof line === 'string' && line.endsWith('（还守着的拒绝）');
            if (typeof line === 'string' && !plainHerKept) shown = line;
          } else if (Array.isArray(e.tags) && e.tags.includes(IMPRESSION_TAG)) {
            // 印象：与 kind=impression 同口径；只在有现行性变化时替换为标注行（普通未改口印象保持原文）。
            if (genericImpressionLines === null) {
              genericImpressionLines = new Map();
              const labelOf = personLabelFn(visible);
              const revMap = genericRevMap();
              for (const it of impressions(visible).items) {
                if (it.revisedBy !== undefined || it.status !== 'stated' || it.originalBody !== undefined) {
                  if (!genericImpressionLines.has(it.id)) genericImpressionLines.set(it.id, impressionLineOf(it, revMap, labelOf));
                }
              }
            }
            const line = genericImpressionLines.get(id);
            if (line !== undefined) shown = line;
          } else if (Array.isArray(e.tags) && e.tags.includes('self-statement')) {
            if (genericSelfLines === null) genericSelfLines = selfCurrentnessOf(visible, genericRevMap());
            const line = genericSelfLines.get(id);
            if (line !== undefined) shown = line;
          }
          if (isToolFailureReceipt(e)) shown = `（工具失败回执，不是她本人旧话；原文：）${shown}`;
        } catch { /* 通用查询标注失败时保持原文，不挡召回 */ }
      }
      const matter = hit !== null && typeof hit === 'object' ? hit.__matter : undefined;
      // P3：kind=judgment 或通用 query 命中改过口的旧判断：标出现行性、verdict 与修订 id，旧正文不冒充现行。
      try {
        const cur = e.type === 'judgment' ? judgmentCurrentnessOf(visible, id) : null;
        if (cur !== null && typeof shown === 'string') shown = judgmentCurrentnessLine(cur, shown);
      } catch { /* 标注失败时保持原文，不挡召回 */ }
      if (matter && typeof matter.anchorId === 'string' && typeof shown === 'string') {
        if (matter.strength === 'inferred') shown = `（可能接着 ${matter.anchorId} 说的，尚未确认）${shown}`;
        else if (matter.strength === 'episode') shown = `（与 ${matter.anchorId} 同片段，只是邻近背景，尚未确认是同一件事）${shown}`;
        else shown = `（与 ${matter.anchorId} 有明确关联）${shown}`;
      }
      if (typeof shown === 'string' && shown.length > 0) {
        const textBody = shown.slice(0, budget);
        if (textBody.length > 0) item.text = textBody;
        budget -= textBody.length;
        item.truncated = textBody.length < shown.length;
      }
      items.push(item);
    }
    return { ok: true, items };
  });
}

/** 写日记：date 可选 YYYY-MM-DD 且不晚于 UTC 今天；日期进事件时间（该日 12:00Z）。 */
export function perchDiary(args, deps) {
  return wrap(args, ['text', 'date'], deps, (a, d) => {
    if (!textOk(a.text)) return bad();
    if (a.date !== undefined) {
      if (!dayOk(a.date)) return bad();
      const rawDate = d.now();
      const nowDate = rawDate instanceof Date ? rawDate : new Date(rawDate);
      if (Number.isNaN(nowDate.getTime())) return fail('internal', INTERNAL_MSG);
      if (a.date > nowDate.toISOString().slice(0, 10)) return bad();
    }
    if (!memoryZoneAllows(d)) return memoryWriteDenied(); // A13：writeguard 记忆区闸（guest 不可写）
    if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
    const now = a.date === undefined ? d.now : () => new Date(`${a.date}T12:00:00.000Z`);
    const event = writeDiary({ file: d.file, body: a.text, now, id: d.id, recallTaintRefs: d.recallTaintRefs });
    return { ok: true, written: true, eventId: event.id };
  });
}
