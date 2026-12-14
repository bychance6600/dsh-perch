/**
 * 第 2 层 · 写入端 API（图纸第 1 层第 2 条）：把「谁写的、写成什么动作」钉死成入口。
 * 她的话只能走 herSpeak（来源写死 her，不接受调用方传 source）；别人/世界/系统的话走 observe
 * （from.kind 只认 owner | other | world | system，her 必须拒）；日记是她的玩具，走 writeDiary
 * （think/think + tags:['diary'] + 来源 her + audience owner），不参与派生由消费方按 isDiary 排除。
 * 只追加：一律经 openLedger(file).append，不改旧事件；不合法在任何写盘之前就抛 E_BAD_ARGUMENT。
 */
import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';
import { indexTagProblems } from './indexing.js';
import { openLedger } from './ledger.js';

export const DIARY_TAG = 'diary';

const AUDIENCE_KINDS = ['owner', 'person', 'group', 'public'];
const OBSERVE_KINDS = ['owner', 'other', 'world', 'system'];
const FIDELITIES = ['original', 'transcript', 'summary'];
const CAPTURE_TURN = 'capture';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');
const snapArray = (value) => (Array.isArray(value) ? [...value] : value);
const snapAudience = (value) => (isPlainObject(value) ? { kind: value.kind, id: value.id } : value);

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
export function herSpeak({
  file, body, refs = [], tags = [], entities, audience = { kind: 'owner', id: null },
  taint = null, taint_refs = [], fidelity = 'original', now = () => new Date(), ...extra
} = {}) {
  rejectSource('herSpeak', extra);
  const snap = {
    file, body, refs: snapArray(refs), tags: snapArray(tags), audience: snapAudience(audience),
    taint, taint_refs: snapArray(taint_refs), fidelity,
  };
  checkCommon('herSpeak', snap);
  const finalTags = withEntityTags(snap.tags, entityTags('herSpeak', entities));
  if (finalTags.includes(DIARY_TAG)) {
    fail('E_BAD_ARGUMENT', 'herSpeak：tags 不能含 diary（日记只能走 writeDiary）', { context: { field: 'tags' } });
  }
  checkTagVocab('herSpeak', finalTags);
  const time = nowIso('herSpeak', now);
  return openLedger({ file: snap.file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'utterance', action: 'say',
    ts: time, recorded_at: time, body: snap.body, refs: snap.refs, tags: finalTags, fidelity: snap.fidelity,
    source: { kind: 'her', person_id: null }, audience: snap.audience,
    taint: snap.taint, taint_refs: snap.taint_refs,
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

/** 追加一条日记：think / think / 来源 her / audience owner / tags:['diary'] / refs:[] / taint:null。 */
export function writeDiary({ file, body, now = () => new Date(), ...extra } = {}) {
  rejectSource('writeDiary', extra);
  if (typeof file !== 'string' || file === '') {
    fail('E_BAD_ARGUMENT', 'writeDiary：file 必须是账本文件的路径', { context: { field: 'file' } });
  }
  if (typeof body !== 'string' || body.trim() === '') {
    fail('E_BAD_ARGUMENT', 'writeDiary：body 必须是非空字符串', { context: { field: 'body' } });
  }
  const tags = [DIARY_TAG];
  checkTagVocab('writeDiary', tags);
  const time = nowIso('writeDiary', now);
  return openLedger({ file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'think', action: 'think',
    ts: time, recorded_at: time, body, refs: [], tags, fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
    taint: null, taint_refs: [],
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
