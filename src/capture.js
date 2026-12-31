/**
 * 第 2 层 · 写入端 API（图纸第 1 层第 2 条）：把「谁写的、写成什么动作」钉死成入口。
 * 她的话只能走 herSpeak（来源写死 her，不接受调用方传 source）；她的长期意愿 / 兴趣 / 计划走 writeWill（wire/7a，同样写死 her）；别人/世界/系统的话走 observe
 * （from.kind 只认 owner | other | world | system，her 必须拒）；日记是她的玩具，走 writeDiary
 * （think/think + tags:['diary'] + 来源 her + audience owner），不参与派生由消费方按 isDiary 排除。
 * 只追加：一律经 openLedger(file).append，不改旧事件；不合法在任何写盘之前就抛 E_BAD_ARGUMENT。
 */
import { randomUUID } from 'node:crypto';
import { fail, isPerchError } from './errors.js';
import { indexTagProblems } from './indexing.js';
import { openLedger } from './ledger.js';
import { readEvents } from './ledgerread.js';
import { currentEpochEvents } from './epochview.js';
import { computeWriteTaint, EPISODE_BOUNDARY_TYPE } from './taintwrite.js';
import { STATUS_BY_TYPE, makeIntentionEvent } from './will.js';
import { withLedgerAppendLock } from './ledgerlock.js';
import { REPAIR_RESTRICTED_KINDS, REPAIR_LINK_KINDS } from './repairnotes.js';

export const DIARY_TAG = 'diary';

const AUDIENCE_KINDS = ['owner', 'person', 'group', 'public'];
const OBSERVE_KINDS = ['owner', 'other', 'world', 'system'];
const FIDELITIES = ['original', 'transcript', 'summary'];
const CAPTURE_TURN = 'capture';
const NOTE_KINDS = ['judgment', 'self', 'revise', 'refusal', 'reunion', 'impression', 'promise', 'question', 'relation', 'milestone', 'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped', 'name-accept', 'name-reject', 'name-change', 'action-observed', 'outcome-observed', 'revision', 'judgment-revised', 'affect-report', 'affect-revisited', 'affect-revised', 'regulation-action', 'rupture-noted', 'repair-proposed', 'repair-followup', 'repair-stop'];
// P4-A：她的感受只来自她本人在自己会话里的主动提交；四种受限 kind 走 writeNote 的分支（写死来源/受众/时间）。
const AFFECT_WRITE_KINDS = ['affect-report', 'affect-revisited', 'affect-revised', 'regulation-action'];
const UTTERANCE_NOTE_KINDS = ['promise', 'question', 'relation', 'milestone', 'promise-fulfilled', 'promise-dropped', 'question-answered', 'question-dropped', 'name-accept', 'name-reject', 'name-change'];
// 印象和自述都是她心里的记录，不是她对谁说过的话：写 think/think，不写成 utterance/say。
const THINK_NOTE_KINDS = ['self', 'impression'];
const STANCES = ['hold', 'adopt', 'doubt', 'reject', 'withdraw'];
const VERDICTS = ['refuted', 'refined', 'confirmed'];
const HAPPENED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_BODY = 2000; const MAX_REFS = 20;
const NOTE_FIELDS = ['unsure', 'verdict', 'stance', 'scope', 'evidence_refs', 'counterevidence_refs', 'uncertainty', 'about', 'permit', 'survived', 'contradicts'];
const KIND_FIELDS = {
  judgment: ['stance', 'scope', 'evidence_refs', 'counterevidence_refs', 'uncertainty', 'contradicts'],
  self: ['unsure'], revise: ['verdict', 'evidence_refs', 'counterevidence_refs', 'scope'], refusal: [], reunion: [],
  impression: ['about'], promise: [], question: [], relation: ['about', 'scope', 'permit', 'survived'], milestone: [],
  'promise-fulfilled': [], 'promise-dropped': [], 'question-answered': [], 'question-dropped': [],
  'name-accept': [], 'name-reject': [], 'name-change': [],
  'action-observed': [], 'outcome-observed': [], revision: [], 'judgment-revised': [],
  'affect-report': [], 'affect-revisited': [], 'affect-revised': [], 'regulation-action': [],
  'rupture-noted': [], 'repair-proposed': [], 'repair-followup': [], 'repair-stop': [],
};
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStringArray = (value) => {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
  return true;
};
/** 入参读取失败（getter 抛等）统一收成 E_BAD_ARGUMENT；账本类 PerchError 原样透传。 */
function guarded(fn, run) {
  try { return run(); } catch (error) {
    if (isPerchError(error)) throw error;
    return fail('E_BAD_ARGUMENT', `${fn}：入参读取失败`, { cause: error });
  }
}
/** 事件 id：给了须非空字符串，否则 ev-uuid。 */
function checkId(fn, id) {
  if (id !== undefined && (typeof id !== 'string' || id.trim() === '')) fail('E_BAD_ARGUMENT', `${fn}：id 给了就必须是非空字符串`, { context: { field: 'id' } });
  return id === undefined ? `ev-${randomUUID()}` : id;
}
/** 多个字符串列表按出现顺序去重合并；不改入参。 */
function unionRefs(...lists) {
  const out = []; const seen = new Set();
  for (const list of lists) for (const item of list) if (!seen.has(item)) { seen.add(item); out.push(item); }
  return out;
}
function dedupeStrings(fn, field, value) {
  if (!isStringArray(value)) fail('E_BAD_ARGUMENT', `${fn}：${field} 必须是字符串数组`, { context: { field } });
  return unionRefs(value);
}
const snapArray = (value) => (Array.isArray(value) ? [...value] : value);
const snapAudience = (value) => (isPlainObject(value) ? { kind: value.kind, id: value.id } : value);

/** 同 id 重放的载荷比对：只看宿主写死的来源/受众/动作与正文、引用。 */
const sameRefs = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

/** P4-A：受限感受写入。整段校验、同 id 去重/异载荷冲突、写权限与污染检查都在账本锁内重验，再落账。
 *  recheck(events, nowMs) 由 toolnotes 注入：锁内重读后重验引用目标（更早 report / 可见经历）与 memoryZoneAllows。
 *  返回 { event, duplicate }。 */
function writeAffectEvent({ file, kind, body, refs, now, id, recallTaintRefs, recheck }) {
  const time = nowIso('writeNote', now);
  const timeMs = Date.parse(time);
  try {
    return withLedgerAppendLock(file, () => {
      const events = currentEpochEvents(readEvents(file));
      const existing = events.find((e) => isPlainObject(e) && e.id === id);
      if (existing !== undefined) {
        const same = existing.type === kind && existing.body === body && sameRefs(existing.refs, refs)
          && isPlainObject(existing.source) && existing.source.kind === 'her' && existing.source.person_id === null
          && isPlainObject(existing.audience) && existing.audience.kind === 'owner' && existing.audience.id === null
          && existing.action === 'think';
        if (!same) fail('E_BAD_ARGUMENT', 'writeNote：同一个操作 id 已用于不同内容，按冲突拒绝', { context: { field: 'id' } });
        return { event: existing, duplicate: true };
      }
      if (typeof recheck !== 'function') fail('E_BAD_ARGUMENT', 'writeNote：缺少锁内重验，不能写', { context: { field: 'refs' } });
      const verdict = recheck(events, timeMs);
      if (!verdict || verdict.ok !== true) {
        fail('E_BAD_ARGUMENT', (verdict && typeof verdict.message === 'string' && verdict.message) || '现在不能写', { context: { field: 'refs' } });
      }
      const computed = computeWriteTaint({ events, kind, refs, recallTaintRefs });
      if (computed.ok !== true) fail('E_BAD_ARGUMENT', 'writeNote：当前片段读不全，不能落成她的感受', { context: { field: 'refs' } });
      if (computed.taint !== null || computed.taint_refs.length > 0) {
        fail('E_BAD_ARGUMENT', 'writeNote：当前片段或引用带污染，不能落成她的感受', { context: { field: 'refs' } });
      }
      const event = openLedger({ file }).append({
        id, turn_id: CAPTURE_TURN, type: kind, action: 'think',
        ts: time, recorded_at: time, body, refs, tags: [], fidelity: 'original',
        source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
        taint: null, taint_refs: [],
      });
      return { event, duplicate: false };
    });
  } catch (cause) {
    if (isPerchError(cause)) throw cause;
    fail('E_LEDGER_APPEND', `writeNote：账本写不进去：${file}`, { cause, context: { file } });
  }
}

/** P5-E：关系修复的四种受限记录。整段校验、同 id 去重/异载荷冲突、写权限、引用与停止条件都在账本锁内重验，再落账。
 *  rupture-noted / repair-proposed 落同类型；repair-followup / repair-stop 落成 her 的 interaction-observed，
 *  tags 分别是 repair-followup / repair-stop（不新增事件类型，不改主人原话、不替对方签收）。
 *  返回 { event, duplicate }。 */
function writeRepairEvent({ file, kind, body, refs, now, id, recallTaintRefs, recheck }) {
  const time = nowIso('writeNote', now);
  const timeMs = Date.parse(time);
  const isLink = REPAIR_LINK_KINDS.includes(kind);
  const eventType = isLink ? 'interaction-observed' : kind;
  const eventTags = isLink ? [kind] : [];
  const sameTags = (tags) => Array.isArray(tags) && tags.length === eventTags.length && tags.every((t, i) => t === eventTags[i]);
  try {
    return withLedgerAppendLock(file, () => {
      const events = currentEpochEvents(readEvents(file));
      const existing = events.find((e) => isPlainObject(e) && e.id === id);
      if (existing !== undefined) {
        const same = existing.type === eventType && existing.body === body && sameRefs(existing.refs, refs)
          && isPlainObject(existing.source) && existing.source.kind === 'her' && existing.source.person_id === null
          && isPlainObject(existing.audience) && existing.audience.kind === 'owner' && existing.audience.id === null
          && existing.action === 'think' && sameTags(existing.tags);
        if (!same) fail('E_BAD_ARGUMENT', 'writeNote：同一个操作 id 已用于不同内容，按冲突拒绝', { context: { field: 'id' } });
        return { event: existing, duplicate: true };
      }
      if (typeof recheck !== 'function') fail('E_BAD_ARGUMENT', 'writeNote：缺少锁内重验，不能写', { context: { field: 'refs' } });
      const verdict = recheck(events, timeMs);
      if (!verdict || verdict.ok !== true) {
        fail('E_BAD_ARGUMENT', (verdict && typeof verdict.message === 'string' && verdict.message) || '现在不能写', { context: { field: 'refs' } });
      }
      const computed = computeWriteTaint({ events, kind, refs, recallTaintRefs });
      if (computed.ok !== true) fail('E_BAD_ARGUMENT', 'writeNote：当前片段读不全，不能落成关系修复记录', { context: { field: 'refs' } });
      if (computed.taint !== null || computed.taint_refs.length > 0) {
        fail('E_BAD_ARGUMENT', 'writeNote：当前片段或引用带污染，不能落成关系修复记录', { context: { field: 'refs' } });
      }
      const event = openLedger({ file }).append({
        id, turn_id: CAPTURE_TURN, type: eventType, action: 'think',
        ts: time, recorded_at: time, body, refs, tags: eventTags, fidelity: 'original',
        source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
        taint: null, taint_refs: [],
      });
      return { event, duplicate: false };
    });
  } catch (cause) {
    if (isPerchError(cause)) throw cause;
    fail('E_LEDGER_APPEND', `writeNote：账本写不进去：${file}`, { cause, context: { file } });
  }
}

function nowIso(fn, now) {
  let raw;
  try { raw = now(); } catch (cause) { fail('E_BAD_ARGUMENT', `${fn}：now() 没给出时间，账本时间补不出来`, { cause }); }
  const time = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(time.getTime())) fail('E_BAD_ARGUMENT', `${fn}：now() 给出的不是能用的时间，账本时间补不出来`);
  return time.toISOString();
}

/** 公共入参校验（file / body / 数组 / taint / fidelity / audience），全在写盘之前。 */
function checkCommon(fn, { file, body, refs, tags, audience, taint, taint_refs, fidelity }) {
  if (typeof file !== 'string' || file === '') {
    fail('E_BAD_ARGUMENT', `${fn}：file 必须是账本文件的路径`, { context: { field: 'file' } });
  }
  if (typeof body !== 'string' || body.trim() === '') {
    fail('E_BAD_ARGUMENT', `${fn}：body 必须是非空字符串`, { context: { field: 'body' } });
  }
  for (const [field, value] of [['refs', refs], ['tags', tags], ['taint_refs', taint_refs]]) {
    if (!isStringArray(value)) {
      fail('E_BAD_ARGUMENT', `${fn}：${field} 必须是字符串数组`, { context: { field } });
    }
  }
  if (taint !== null && taint !== 'untrusted') {
    fail('E_BAD_ARGUMENT', `${fn}：taint 只能是 null 或 'untrusted'`, { context: { field: 'taint' } });
  }
  if (taint !== null && taint_refs.length === 0) {
    fail('E_BAD_ARGUMENT', `${fn}：taint 非空时 taint_refs 必须非空`, { context: { field: 'taint_refs' } });
  }
  if (taint === null && taint_refs.length > 0) {
    fail('E_BAD_ARGUMENT', `${fn}：taint 为 null 时 taint_refs 必须为空`, { context: { field: 'taint_refs' } });
  }
  if (!FIDELITIES.includes(fidelity)) {
    fail('E_BAD_ARGUMENT', `${fn}：fidelity 必须是 original | transcript | summary 之一`, { context: { field: 'fidelity' } });
  }
  if (!isPlainObject(audience) || !AUDIENCE_KINDS.includes(audience.kind)) {
    fail('E_BAD_ARGUMENT', `${fn}：audience.kind 必须是 owner | person | group | public 之一`, { context: { field: 'audience' } });
  }
  if (!(typeof audience.id === 'string' || audience.id === null)) {
    fail('E_BAD_ARGUMENT', `${fn}：audience.id 只能是字符串或 null`, { context: { field: 'audience' } });
  }
}

function rejectSource(fn, extra) {
  if (extra.source !== undefined) {
    fail('E_BAD_ARGUMENT', `${fn}：不接受调用方传 source（来源由入口写死）`, { context: { field: 'source' } });
  }
}

/** 实体名数组 → 去重后的 `entity:<trimmed>` 标签（按出现顺序）；undefined 不加，非数组 / 空元素拒。不改入参。 */
function entityTags(fn, entities) {
  if (entities === undefined) return [];
  if (!Array.isArray(entities)) {
    fail('E_BAD_ARGUMENT', `${fn}：entities 必须是字符串数组`, { context: { field: 'entities' } });
  }
  const out = [];
  const seen = new Set();
  for (const item of entities) {
    if (typeof item !== 'string' || item.trim() === '') {
      fail('E_BAD_ARGUMENT', `${fn}：entities 的每一项必须是非空字符串`, { context: { field: 'entities' } });
    }
    const name = item.trim();
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(`entity:${name}`);
  }
  return out;
}

/** 最终 tags：调用方 tags 之后追加实体标签，同名已有不重复；不改入参。 */
function withEntityTags(tags, entityTagList) {
  const merged = [...tags];
  for (const tag of entityTagList) if (!merged.includes(tag)) merged.push(tag);
  return merged;
}

/** 封闭词表闸：最终 tags 过 indexTagProblems，有问题就在写盘前拒（context 带 problems）。 */
function checkTagVocab(fn, tags) {
  const problems = indexTagProblems(tags);
  if (problems.length > 0) {
    fail('E_BAD_ARGUMENT', `${fn}：标签过不了封闭词表校验`, { context: { field: 'tags', problems } });
  }
}

/** 是不是日记：tags 含 diary，且来源是她、audience 是主人（非对象 / 缺字段一律 false，不抛）。 */
export function isDiary(event) {
  return isPlainObject(event)
    && Array.isArray(event.tags) && event.tags.includes(DIARY_TAG)
    && isPlainObject(event.source) && event.source.kind === 'her'
    && isPlainObject(event.audience) && event.audience.kind === 'owner';
}

/** 追加一条她自己的话：utterance / say / 来源 her；不接受调用方传 source。 */
export function herSpeak(args = {}) {
  return guarded('herSpeak', () => {
  const { file, body, refs = [], tags = [], entities, audience = { kind: 'owner', id: null }, taint = null,
    taint_refs = [], fidelity = 'original', now = () => new Date(), id, recallTaintRefs = [], dedupe = false, ...extra } = args ?? {};
  rejectSource('herSpeak', extra);
  const snap = {
    file, body, refs: snapArray(refs), tags: snapArray(tags), audience: snapAudience(audience),
    taint, taint_refs: snapArray(taint_refs), fidelity,
  };
  checkCommon('herSpeak', snap);
  const finalId = checkId('herSpeak', id);
  const finalTags = withEntityTags(snap.tags, entityTags('herSpeak', entities));
  if (finalTags.includes(DIARY_TAG)) {
    fail('E_BAD_ARGUMENT', 'herSpeak：tags 不能含 diary（日记只能走 writeDiary）', { context: { field: 'tags' } });
  }
  checkTagVocab('herSpeak', finalTags);
  const time = nowIso('herSpeak', now);
  const computed = computeWriteTaint({ events: currentEpochEvents(readEvents(snap.file)), kind: 'herSpeak', refs: snap.refs, recallTaintRefs });
  const merged = unionRefs(snap.taint_refs, computed.taint_refs);
  const event = {
    id: finalId, turn_id: CAPTURE_TURN, type: 'utterance', action: 'say',
    ts: time, recorded_at: time, body: snap.body, refs: snap.refs, tags: finalTags, fidelity: snap.fidelity,
    source: { kind: 'her', person_id: null }, audience: snap.audience,
    taint: merged.length > 0 ? 'untrusted' : null, taint_refs: merged,
  };
  // dedupe（DSH 自动捕获用）：按事件 id 只写一次，已存在返回 null。
  const ledger = openLedger({ file: snap.file });
  return dedupe === true ? ledger.appendUnique(event) : ledger.append(event);
  });
}

/** 追加一条她看到/听到的内容：see / see / 来源按 from 落；from.kind 为 her 必须拒。 */
export function observe({
  file, from, body, refs = [], tags = [], entities, audience = { kind: 'owner', id: null },
  taint = null, taint_refs = [], fidelity = 'original', now = () => new Date(), ...extra
} = {}) {
  rejectSource('observe', extra);
  // 来源快照：校验与落盘只用局部值，now() 之后再不改读调用方对象。
  const fromSnap = isPlainObject(from) ? { kind: from.kind, person_id: from.person_id ?? null } : from;
  const snap = {
    file, body, refs: snapArray(refs), tags: snapArray(tags), audience: snapAudience(audience),
    taint, taint_refs: snapArray(taint_refs), fidelity,
  };
  checkCommon('observe', snap);
  const finalTags = withEntityTags(snap.tags, entityTags('observe', entities));
  if (finalTags.includes(DIARY_TAG)) {
    fail('E_BAD_ARGUMENT', 'observe：tags 不能含 diary（日记只能走 writeDiary）', { context: { field: 'tags' } });
  }
  checkTagVocab('observe', finalTags);
  if (!isPlainObject(fromSnap)) {
    fail('E_BAD_ARGUMENT', 'observe：from 必须是对象 { kind, person_id }', { context: { field: 'from' } });
  }
  if (fromSnap.kind === 'her') {
    fail('E_BAD_ARGUMENT', 'observe：from.kind 不能是 her（她的话不能走观察入口）', { context: { field: 'from' } });
  }
  if (!OBSERVE_KINDS.includes(fromSnap.kind)) {
    fail('E_BAD_ARGUMENT', 'observe：from.kind 必须是 owner | other | world | system 之一', { context: { field: 'from' } });
  }
  if (!(typeof fromSnap.person_id === 'string' || fromSnap.person_id === null)) {
    fail('E_BAD_ARGUMENT', 'observe：from.person_id 只能是字符串或 null', { context: { field: 'from' } });
  }
  const time = nowIso('observe', now);
  return openLedger({ file: snap.file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'see', action: 'see',
    ts: time, recorded_at: time, body: snap.body, refs: snap.refs, tags: finalTags, fidelity: snap.fidelity,
    source: { kind: fromSnap.kind, person_id: fromSnap.person_id },
    audience: snap.audience,
    taint: snap.taint, taint_refs: snap.taint_refs,
  });
}

/** 追加一条日记：think / think / 来源 her / audience owner / tags:['diary'] / refs:[]；taint 走公共 helper。 */
export function writeDiary(args = {}) {
  return guarded('writeDiary', () => {
  const { file, body, now = () => new Date(), id, recallTaintRefs = [], ...extra } = args ?? {};
  rejectSource('writeDiary', extra);
  if (typeof file !== 'string' || file === '') {
    fail('E_BAD_ARGUMENT', 'writeDiary：file 必须是账本文件的路径', { context: { field: 'file' } });
  }
  if (typeof body !== 'string' || body.trim() === '') {
    fail('E_BAD_ARGUMENT', 'writeDiary：body 必须是非空字符串', { context: { field: 'body' } });
  }
  const finalId = checkId('writeDiary', id);
  const tags = [DIARY_TAG];
  checkTagVocab('writeDiary', tags);
  const time = nowIso('writeDiary', now);
  const computed = computeWriteTaint({ events: currentEpochEvents(readEvents(file)), kind: 'writeDiary', refs: [], recallTaintRefs });
  return openLedger({ file }).append({
    id: finalId, turn_id: CAPTURE_TURN, type: 'think', action: 'think',
    ts: time, recorded_at: time, body, refs: [], tags, fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
    taint: computed.taint, taint_refs: computed.taint_refs,
  });
  });
}

/** 追加一条判断/自述/改口/拒绝/重聚：写账本走公共校验 + 公共 taint；非该 kind 字段传了直接拒。 */
export function writeNote(args = {}) {
  return guarded('writeNote', () => {
    const { file, kind, body, refs = [], unsure, verdict, stance, scope, evidence_refs, counterevidence_refs,
      uncertainty, happened_at, tags = [], entities, audience = { kind: 'owner', id: null }, about, permit, survived, contradicts,
      now = () => new Date(), id, recallTaintRefs = [], recheck, ...extra } = args ?? {};
    rejectSource('writeNote', extra);
    const snap = { file, body, refs: snapArray(refs), tags: snapArray(tags), audience: snapAudience(audience),
      taint: null, taint_refs: [], fidelity: 'original' };
    checkCommon('writeNote', snap);
    if (snap.body.length > MAX_BODY) fail('E_BAD_ARGUMENT', `writeNote：body 不能超过 ${MAX_BODY} 字`, { context: { field: 'body' } });
    if (!NOTE_KINDS.includes(kind)) fail('E_BAD_ARGUMENT', 'writeNote：kind 不对', { context: { field: 'kind' } });
    const finalId = checkId('writeNote', id);
    const finalRefs = dedupeStrings('writeNote', 'refs', snap.refs);
    if (finalRefs.length > MAX_REFS) fail('E_BAD_ARGUMENT', `writeNote：refs 去重后不能超过 ${MAX_REFS} 个`, { context: { field: 'refs' } });
    const given = { unsure, verdict, stance, scope, evidence_refs, counterevidence_refs, uncertainty, about, permit, survived, contradicts };
    const badField = NOTE_FIELDS.find((name) => given[name] !== undefined && !KIND_FIELDS[kind].includes(name));
    if (badField !== undefined) fail('E_BAD_ARGUMENT', `writeNote：${kind} 不接受 ${badField}`, { context: { field: badField } });
    if (AFFECT_WRITE_KINDS.includes(kind)) {
      if (happened_at !== undefined) fail('E_BAD_ARGUMENT', `writeNote：${kind} 不接受 happened_at（时间由宿主记录）`, { context: { field: 'happened_at' } });
      if (tags.length > 0 || entities !== undefined) fail('E_BAD_ARGUMENT', `writeNote：${kind} 不接受调用方指定标签或实体`, { context: { field: 'tags' } });
      if (!isPlainObject(audience) || audience.kind !== 'owner' || audience.id !== null) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的受众由宿主固定`, { context: { field: 'audience' } });
      return writeAffectEvent({ file: snap.file, kind, body: snap.body, refs: finalRefs, now, id: finalId, recallTaintRefs, recheck });
    }
    if (REPAIR_RESTRICTED_KINDS.includes(kind)) {
      if (happened_at !== undefined) fail('E_BAD_ARGUMENT', `writeNote：${kind} 不接受 happened_at（时间由宿主记录）`, { context: { field: 'happened_at' } });
      if (tags.length > 0 || entities !== undefined) fail('E_BAD_ARGUMENT', `writeNote：${kind} 不接受调用方指定标签或实体`, { context: { field: 'tags' } });
      if (!isPlainObject(audience) || audience.kind !== 'owner' || audience.id !== null) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的受众由宿主固定`, { context: { field: 'audience' } });
      return writeRepairEvent({ file: snap.file, kind, body: snap.body, refs: finalRefs, now, id: finalId, recallTaintRefs, recheck });
    }
    const kindTags = []; let evRefs = []; let ceRefs = []; let sourcePersonId = null;
    // judgment / revise 共用：可选的新依据/新反证去重、上限与互斥校验；字段缺省按空数组（兼容旧写入）。
    const parseEvidenceRefs = () => {
      if (evidence_refs !== undefined) {
        evRefs = dedupeStrings('writeNote', 'evidence_refs', evidence_refs);
        if (evRefs.length > MAX_REFS) fail('E_BAD_ARGUMENT', `writeNote：evidence_refs 去重后不能超过 ${MAX_REFS} 个`, { context: { field: 'evidence_refs' } });
      }
      if (counterevidence_refs !== undefined) {
        ceRefs = dedupeStrings('writeNote', 'counterevidence_refs', counterevidence_refs);
        if (ceRefs.length > MAX_REFS) fail('E_BAD_ARGUMENT', `writeNote：counterevidence_refs 去重后不能超过 ${MAX_REFS} 个`, { context: { field: 'counterevidence_refs' } });
      }
      if (evRefs.some((item) => ceRefs.includes(item))) fail('E_BAD_ARGUMENT', 'writeNote：同一个 id 不能同时放进 evidence_refs 和 counterevidence_refs', { context: { field: 'evidence_refs' } });
    };
    const needAbout = () => {
      if (typeof about !== 'string' || about.trim() === '' || about.trim().length > 120) fail('E_BAD_ARGUMENT', `writeNote：${kind} 需要非空 about（人名/人物 id）`, { context: { field: 'about' } }); // 工具入口会先把名字解析成 person_id
      return about.trim();
    };
    if (kind === 'judgment') {
      if (stance !== undefined && !STANCES.includes(stance)) fail('E_BAD_ARGUMENT', 'writeNote：stance 值不合法', { context: { field: 'stance' } });
      if (stance !== undefined) kindTags.push(`stance:${stance}`);
      for (const [field, value] of [['scope', scope], ['uncertainty', uncertainty]]) {
        if (value === undefined) continue;
        if (typeof value !== 'string' || value.trim() === '') fail('E_BAD_ARGUMENT', `writeNote：${field} 必须是非空字符串`, { context: { field } });
        kindTags.push(`${field}:${value}`);
      }
      if (contradicts !== undefined) {
        if (typeof contradicts !== 'boolean') fail('E_BAD_ARGUMENT', 'writeNote：contradicts 必须是 boolean', { context: { field: 'contradicts' } });
        if (contradicts === true) {
          if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', 'writeNote：contradicts 需要 refs 指回被矛盾的旧事件', { context: { field: 'refs' } });
          kindTags.push('contradicts');
        }
      }
      parseEvidenceRefs();
    } else if (kind === 'self' || kind === 'revise') {
      if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的 refs 必填非空`, { context: { field: 'refs' } });
      if (kind === 'self') {
        if (unsure !== undefined && typeof unsure !== 'boolean') fail('E_BAD_ARGUMENT', 'writeNote：unsure 必须是 boolean', { context: { field: 'unsure' } });
        kindTags.push('self-statement'); if (unsure === true) kindTags.push('unsure');
      } else {
        if (!VERDICTS.includes(verdict)) fail('E_BAD_ARGUMENT', 'writeNote：revise 的 verdict 必须是 refuted | refined | confirmed 之一', { context: { field: 'verdict' } });
        kindTags.push(verdict);
        // P5-B：revise 可带新的适用范围，复用 judgment 的校验/落盘方式（非空字符串 → scope:<文本> tag）。
        if (scope !== undefined) {
          if (typeof scope !== 'string' || scope.trim() === '') fail('E_BAD_ARGUMENT', 'writeNote：scope 必须是非空字符串', { context: { field: 'scope' } });
          kindTags.push(`scope:${scope}`);
        }
        // P3：修订的新依据/新反证与 judgment 同口径校验，落盘在 revise 事件自己的 evidence_refs / counterevidence_refs 上。
        parseEvidenceRefs();
      }
    } else if (kind === 'impression') {
      const who = needAbout();
      if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', 'writeNote：impression 的 refs 必填非空', { context: { field: 'refs' } });
      kindTags.push('impression', `impression:${who}`); sourcePersonId = who;
    } else if (kind === 'relation') {
      const who = needAbout();
      let any = false;
      for (const [field, value] of [['scope', scope], ['permit', permit], ['survived', survived]]) {
        if (value === undefined) continue;
        if (typeof value !== 'string' || value.trim() === '') fail('E_BAD_ARGUMENT', `writeNote：relation 的 ${field} 必须是非空字符串`, { context: { field } });
        kindTags.push(`${field}:${value.trim()}`); any = true;
      }
      if (!any) fail('E_BAD_ARGUMENT', 'writeNote：relation 至少需要 scope / permit / survived 之一', { context: { field: 'scope' } });
      kindTags.unshift('counts'); sourcePersonId = who;
    } else if (kind === 'milestone') {
      kindTags.push('milestone');
    } else if (kind === 'promise' || kind === 'question') {
      kindTags.push(kind);
    } else if (kind === 'promise-fulfilled' || kind === 'promise-dropped' || kind === 'question-answered' || kind === 'question-dropped') {
      if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的 refs 必填非空`, { context: { field: 'refs' } });
      kindTags.push(kind);
    } else if (kind === 'name-accept' || kind === 'name-reject' || kind === 'name-change') {
      if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的 refs 必填非空（指回主人的命名/叫法）`, { context: { field: 'refs' } });
      kindTags.push(kind);
    } else if (kind === 'action-observed' || kind === 'outcome-observed' || kind === 'revision' || kind === 'judgment-revised') {
      if (finalRefs.length === 0) fail('E_BAD_ARGUMENT', `writeNote：${kind} 的 refs 必填非空（指回判断或它的行动）`, { context: { field: 'refs' } });
    }
    const orderedTags = unionRefs(snap.tags, kindTags);
    if (orderedTags.includes(DIARY_TAG)) fail('E_BAD_ARGUMENT', 'writeNote：tags 不能含 diary（日记只能走 writeDiary）', { context: { field: 'tags' } });
    const finalTags = withEntityTags(orderedTags, entityTags('writeNote', entities));
    checkTagVocab('writeNote', finalTags);
    const recorded = nowIso('writeNote', now); let ts = recorded;
    if (happened_at !== undefined) {
      if (typeof happened_at !== 'string' || !HAPPENED_AT.test(happened_at) || Number.isNaN(Date.parse(happened_at))) fail('E_BAD_ARGUMENT', 'writeNote：happened_at 必须是带时区的 ISO 8601 时间', { context: { field: 'happened_at' } });
      if (Date.parse(happened_at) > Date.parse(recorded)) fail('E_BAD_ARGUMENT', 'writeNote：happened_at 不能晚于现在', { context: { field: 'happened_at' } });
    }
    const events = currentEpochEvents(readEvents(snap.file));
    if (happened_at !== undefined) {
      const split = events.findLast((event) => isPlainObject(event) && event.type === EPISODE_BOUNDARY_TYPE);
      const splitTs = split === undefined ? NaN : Date.parse(split.ts);
      if (!Number.isNaN(splitTs) && Date.parse(happened_at) < splitTs) fail('E_BAD_ARGUMENT', 'writeNote：happened_at 不能早于最近一次 episode-split（不能写进已封 episode）', { context: { field: 'happened_at' } });
      ts = happened_at;
    }
    const refsForTaint = kind === 'self' ? [] : unionRefs(finalRefs, evRefs, ceRefs);
    const computed = computeWriteTaint({ events, kind, refs: refsForTaint, recallTaintRefs });
    const asUtterance = UTTERANCE_NOTE_KINDS.includes(kind);
    return openLedger({ file: snap.file }).append({
      id: finalId, turn_id: CAPTURE_TURN, type: asUtterance ? 'utterance' : (THINK_NOTE_KINDS.includes(kind) ? 'think' : kind), action: asUtterance ? 'say' : 'think',
      ts, recorded_at: recorded, body: snap.body, refs: finalRefs, tags: finalTags, fidelity: 'original',
      source: { kind: 'her', person_id: sourcePersonId }, audience: snap.audience, taint: computed.taint,
      taint_refs: unionRefs(computed.taint_refs),
      evidence_refs: evRefs, counterevidence_refs: ceRefs,
    });
  });
}

/**
 * 追加一条她的长期意愿 / 兴趣 / 计划事件（wire/7a）：type 只认 will.STATUS_BY_TYPE 的 13 个类型；
 * 来源写死 her、audience owner（与 writeNote 同口径，她的话不能由调用方冒充）；形状先过 will.makeIntentionEvent。
 * 账本 v1 没有 review_after 字段（不改 schema）：可选的复审时间编成 `review_after:<ISO>` 标签，willState 读侧认它。
 * 只追加；语义（更新指不指得到条目、终态不复活）由工具入口校验。
 */
export function writeWill(args = {}) {
  return guarded('writeWill', () => {
    const { file, type, body, refs = [], review_after, now = () => new Date(), id, recallTaintRefs = [], ...extra } = args ?? {};
    rejectSource('writeWill', extra);
    const snap = {
      file, body, refs: snapArray(refs), tags: [], audience: { kind: 'owner', id: null },
      taint: null, taint_refs: [], fidelity: 'original',
    };
    checkCommon('writeWill', snap);
    if (snap.body.length > MAX_BODY) fail('E_BAD_ARGUMENT', `writeWill：body 不能超过 ${MAX_BODY} 字`, { context: { field: 'body' } });
    if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(STATUS_BY_TYPE, type)) {
      fail('E_BAD_ARGUMENT', 'writeWill：type 不是合法的意愿/兴趣/计划事件类型', { context: { field: 'type' } });
    }
    const finalId = checkId('writeWill', id);
    const finalRefs = dedupeStrings('writeWill', 'refs', snap.refs);
    if (finalRefs.length > MAX_REFS) fail('E_BAD_ARGUMENT', `writeWill：refs 去重后不能超过 ${MAX_REFS} 个`, { context: { field: 'refs' } });
    // seq 只是形状校验的占位；真实 seq 由账本追加器分配。
    const made = makeIntentionEvent({ type, id: finalId, source: { kind: 'her' }, seq: 1, refs: finalRefs, text: body, reviewAfter: review_after });
    if (!made.ok) fail('E_BAD_ARGUMENT', `writeWill：${made.reason}`, { context: { field: made.reason === 'bad-reviewAfter' ? 'review_after' : 'type' } });
    const tags = [];
    if (made.event.review_after !== null) tags.push(`review_after:${made.event.review_after}`);
    checkTagVocab('writeWill', tags);
    const time = nowIso('writeWill', now);
    const computed = computeWriteTaint({ events: currentEpochEvents(readEvents(snap.file)), kind: type, refs: finalRefs, recallTaintRefs });
    return openLedger({ file: snap.file }).append({
      id: finalId, turn_id: CAPTURE_TURN, type, action: 'think',
      ts: time, recorded_at: time, body: made.event.text, refs: finalRefs, tags, fidelity: 'original',
      source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
      taint: computed.taint, taint_refs: computed.taint_refs,
    });
  });
}

/** 追加一条成长复盘提醒状态（B3）：growth-review-offer / think / 来源 system / audience owner。
 *  只由 review scheduler 写，不是她的话、不是判断、不是证据；body 记渲染文本，refs 记候选目标。
 *  id 确定性 `offer:<key>:<day>`（同一候选同一天只写一条，appendUnique 幂等）。 */
export function writeGrowthReviewOffer(args = {}) {
  return guarded('writeGrowthReviewOffer', () => {
    const { file, key, refs = [], body, cardId, day, now = () => new Date(), ...extra } = args ?? {};
    if (extra.source !== undefined) {
      fail('E_BAD_ARGUMENT', 'writeGrowthReviewOffer：不接受调用方传 source（来源写死 system）', { context: { field: 'source' } });
    }
    if (typeof file !== 'string' || file === '') fail('E_BAD_ARGUMENT', 'writeGrowthReviewOffer：file 必须是账本文件的路径', { context: { field: 'file' } });
    if (typeof key !== 'string' || key.trim() === '') fail('E_BAD_ARGUMENT', 'writeGrowthReviewOffer：key 必须是非空字符串', { context: { field: 'key' } });
    if (typeof body !== 'string' || body.trim() === '') fail('E_BAD_ARGUMENT', 'writeGrowthReviewOffer：body 必须是非空字符串', { context: { field: 'body' } });
    if (!isStringArray(refs)) fail('E_BAD_ARGUMENT', 'writeGrowthReviewOffer：refs 必须是字符串数组', { context: { field: 'refs' } });
    const finalRefs = dedupeStrings('writeGrowthReviewOffer', 'refs', refs);
    if (finalRefs.length > MAX_REFS) fail('E_BAD_ARGUMENT', `writeGrowthReviewOffer：refs 去重后不能超过 ${MAX_REFS} 个`, { context: { field: 'refs' } });
    const time = nowIso('writeGrowthReviewOffer', now);
    const dayStr = typeof day === 'string' && day.trim() !== '' ? day.trim() : time.slice(0, 10);
    const tags = ['growth-review-offer', `growth-review-offer:${key.trim()}`];
    if (typeof cardId === 'string' && cardId.trim() !== '') tags.push(`growth-review-card:${cardId.trim()}`);
    checkTagVocab('writeGrowthReviewOffer', tags);
    return openLedger({ file }).appendUnique({
      id: `offer:${key.trim()}:${dayStr}`, turn_id: 'growth-review', type: 'growth-review-offer', action: 'think',
      ts: time, recorded_at: time, body, refs: finalRefs, tags, fidelity: 'original',
      source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
    });
  });
}

/** 追加一条 episode 边界：episode-split / do / 来源 system / audience owner / body = trim 后的 name。 */
export function startEpisode({ file, name, now = () => new Date() } = {}) {
  if (typeof file !== 'string' || file === '') {
    fail('E_BAD_ARGUMENT', 'startEpisode：file 必须是账本文件的路径', { context: { field: 'file' } });
  }
  if (typeof name !== 'string' || name.trim() === '') {
    fail('E_BAD_ARGUMENT', 'startEpisode：name 必须是非空字符串', { context: { field: 'name' } });
  }
  const time = nowIso('startEpisode', now);
  return openLedger({ file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'episode-split', action: 'do',
    ts: time, recorded_at: time, body: name.trim(), refs: [], tags: [], fidelity: 'original',
    source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
    taint: null, taint_refs: [],
  });
}
