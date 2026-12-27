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
import { STATUS_BY_TYPE, TERMINAL_STATUSES, kindOf as willKindOf } from './will.js';
import { HAZARDS } from './hazards.js';
import { envelopeView } from './continuity.js';
import { writeVerdict } from './writeguard.js';
import { renderSelfTestimony } from './render.js';
import { visibleStatements } from './fade.js';
import { ruleGates, revisionHistory } from './stance.js';
import { willState } from './will.js';
import { deriveNameState, nameEvidenceIds, NAME_RESPONSE_KINDS } from './names.js';
import { legacyViewPage, readLegacyViewFile, legacyJudgmentEntries, LEGACY_VIEW_CATEGORIES } from './legacyview.js';
import { LEGACY_REVIEW_SELF_TAG } from './legacyreview.js';
import { impressions, peopleKnown, personLabels, personNames, IMPRESSION_TAG } from './impression.js';
import { aliasTable } from './indexing.js';
import { integrationCandidates, renderIntegration, integrationSettingsOf } from './integration.js';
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
const NOTE_KINDS = ['judgment', 'self', 'revise', 'refusal', 'reunion', 'impression', 'promise', 'question', 'relation', 'milestone', 'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped', 'name-accept', 'name-reject', 'name-change', 'action-observed', 'outcome-observed', 'revision', 'judgment-revised'];
const GROWTH_KINDS = ['action-observed', 'outcome-observed', 'revision', 'judgment-revised'];
const STANCES = ['hold', 'adopt', 'doubt', 'reject', 'withdraw'];
const VERDICTS = ['refuted', 'refined', 'confirmed'];
const KIND_FIELDS = {
  judgment: ['stance', 'scope', 'evidence_refs', 'counterevidence_refs', 'uncertainty', 'contradicts'], self: ['unsure'], revise: ['verdict'], refusal: [], reunion: [],
  impression: ['about'], promise: [], question: [], relation: ['about', 'scope', 'permit', 'survived'], milestone: [],
  'promise-fulfilled': [], 'promise-dropped': [], 'question-answered': [], 'question-dropped': [],
  'name-accept': [], 'name-reject': [], 'name-change': [],
  'action-observed': [], 'outcome-observed': [], revision: [], 'judgment-revised': [],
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
      if (!isCreate && refs.length === 0) return bad();
      const ctx = contextOf(d);
      if (refs.length > 0 && !checkRefs(ctx, refs)) return fail('bad-refs', REF_MSG);
      if (!isCreate) {
        // will 更新只允许指向「恰好一条」同类、未到终态的 will 条目：refs 里若夹带跨类/已终止/多条 will 目标一律拒（S4 BLOCK 修复）。
        const willItems = willState(ctx.visible).items;
        const targeted = refs.map((id) => willItems.find((item) => item.id === id)).filter((x) => x !== undefined);
        if (targeted.length === 0) return fail('bad-refs', REF_MSG);
        if (targeted.length !== 1) return bad();
        const target = targeted[0];
        if (willKindOf(kind) !== target.kind || TERMINAL_STATUSES.includes(target.status)) return bad();
      }
      if (!memoryZoneAllows(d)) return memoryWriteDenied();
      if (alreadyWritten(d)) return { ok: true, written: true, eventId: d.id, duplicate: true };
      const event = writeWill({
        file: d.file, type: kind, body: a.text, refs, review_after: a.review_after,
        now: d.now, id: d.id, recallTaintRefs: d.recallTaintRefs,
      });
      return { ok: true, written: true, eventId: event.id };
    }
    if (a.review_after !== undefined) return bad();
    for (const f of NOTE_FIELDS) if (a[f] !== undefined && !KIND_FIELDS[kind].includes(f)) return bad();
    let evRefs; let ceRefs;
    const aboutOk = (v) => typeof v === 'string' && v.trim() !== '' && v.trim().length <= 120;
    if (kind === 'judgment') {
      if (a.stance !== undefined && !STANCES.includes(a.stance)) return bad();
      for (const v of [a.scope, a.uncertainty]) if (v !== undefined && (typeof v !== 'string' || v.trim() === '')) return bad();
      if (a.contradicts !== undefined && typeof a.contradicts !== 'boolean') return bad();
      if (a.contradicts === true && refs.length === 0) return bad();
      if (a.evidence_refs !== undefined && !isStrArr(a.evidence_refs)) return bad();
      if (a.counterevidence_refs !== undefined && !isStrArr(a.counterevidence_refs)) return bad();
      evRefs = uniq(a.evidence_refs ?? []); ceRefs = uniq(a.counterevidence_refs ?? []);
      if (evRefs.length > 20 || ceRefs.length > 20) return bad();
      if (evRefs.some((x) => ceRefs.includes(x))) return bad();
    } else if (kind === 'self') {
      if (a.unsure !== undefined && typeof a.unsure !== 'boolean') return bad();
      if (refs.length === 0) return bad();
    } else if (kind === 'revise') {
      if (!VERDICTS.includes(a.verdict) || refs.length === 0) return bad();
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

/** core-239：kind='refusal' 的召回按事件规则闸（stance.ruleGates）标注：她的拒绝后面没有被 revise 撤回 → 「还守着的拒绝」；
 *  被撤回的 → 注明撤回它的 revise id（stance.revisionHistory 的连线）。非 her / 坏条目 → 不进 Map（回落原文）。 */
function refusalTestimonyOf(visible) {
  try {
    const kept = new Set(ruleGates(visible).gates.map((g) => g.id));
    const withdrawnBy = new Map();
    for (const entry of revisionHistory(visible).entries) {
      if (typeof entry.fromId === 'string' && !withdrawnBy.has(entry.fromId)) withdrawnBy.set(entry.fromId, entry.toId);
    }
    const lines = new Map();
    for (const e of visible) {
      if (!isObj(e) || typeof e.id !== 'string' || e.type !== 'refusal') continue;
      const date = dateOfTs(e.ts);
      if (kept.has(e.id)) lines.set(e.id, `- 你说过不：「${e.body}」（${date}，${e.id}）（还守着的拒绝）`);
      else if (withdrawnBy.has(e.id)) lines.set(e.id, `- 你拒过：「${e.body}」（${date}，${e.id}）（后来撤回了：${withdrawnBy.get(e.id)}）`);
    }
    return lines;
  } catch { return null; }
}

/**
 * core-244 加固：自述管线（render / fade / visibleStatements）内部把异常收成 problems 里一条带结构化标识
 * `failed: true` 的记录（fade.js 的 catch 分支；stage 标出 fade / visibility）。只按这个字段判定，
 * 不再看 why 的中文文案——诊断措辞怎么改都不影响 fail-closed；普通问题（摘要句式拦截、单条坏事件）没有 failed，不算整路失败。
 */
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
    return { lines, withdrawn, hidden };
  } catch { return null; }
}

/** 翻旧事：先取足量 50 → 默认排除 diary / 感知事件（H08） / kind / 日期过滤 → 截 limit → 预算 4000 组装 items。 */
export function perchRecall(args, deps) {
  return wrap(args, ['query', 'limit', 'kind', 'since', 'until', 'offset', 'category'], deps, (a, d) => {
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
      const items = []; let budget = RECALL_MAX_CHARS;
      for (const it of filtered) {
        if (items.length >= limit || budget <= 0) break;
        const name = labelOf(it.subject);
        const status = it.status === 'revised' ? '，已改口' : '';
        const full = `对${name}的印象（${dateOfTs(it.ts)}${status}）：${it.body}`;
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
    const testimony = kind === 'self' ? selfTestimonyOf(visible, a.query, d.selfTestimonyImpl) : null;
    // fail-closed（core-239）：证词 / 撤回 / 淡出过滤任一环算不出来，kind='self' 整路不出；不回退原话，
    // 否则已撤回或已淡出的自述会借原文路径重新冒出来。
    if (kind === 'self' && testimony === null) return { ok: true, items: [] };
    const reviseLines = kind === 'revise' ? reviseTestimonyOf(visible) : null;
    const refusalLines = kind === 'refusal' ? refusalTestimonyOf(visible) : null;
    const items = [];
    let budget = RECALL_MAX_CHARS;
    for (const hit of hits) {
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
