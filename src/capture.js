/**
 * 第 2 层 · 写入端 API（图纸第 1 层第 2 条）：把「谁写的、写成什么动作」钉死成入口。
 * 她的话只能走 herSpeak（来源写死 her，不接受调用方传 source）；别人/世界/系统的话走 observe
 * （from.kind 只认 owner | other | world | system，her 必须拒）；日记是她的玩具，走 writeDiary
 * （think/think + tags:['diary'] + 来源 her + audience owner），不参与派生由消费方按 isDiary 排除。
 * 只追加：一律经 openLedger(file).append，不改旧事件；不合法在任何写盘之前就抛 E_BAD_ARGUMENT。
 */
import { randomUUID } from 'node:crypto';
import { fail } from './errors.js';
import { openLedger } from './ledger.js';

export const DIARY_TAG = 'diary';

const AUDIENCE_KINDS = ['owner', 'person', 'group', 'public'];
const OBSERVE_KINDS = ['owner', 'other', 'world', 'system'];
const FIDELITIES = ['original', 'transcript', 'summary'];
const CAPTURE_TURN = 'capture';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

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

/** 事件标签里有没有 diary（非对象 / tags 非数组一律 false，不抛）。 */
export function isDiary(event) {
  return isPlainObject(event) && Array.isArray(event.tags) && event.tags.includes(DIARY_TAG);
}

/** 追加一条她自己的话：utterance / say / 来源 her；不接受调用方传 source。 */
export function herSpeak({
  file, body, refs = [], tags = [], audience = { kind: 'owner', id: null },
  taint = null, taint_refs = [], fidelity = 'original', now = () => new Date(), ...extra
} = {}) {
  rejectSource('herSpeak', extra);
  checkCommon('herSpeak', { file, body, refs, tags, audience, taint, taint_refs, fidelity });
  const time = nowIso('herSpeak', now);
  return openLedger({ file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'utterance', action: 'say',
    ts: time, recorded_at: time, body, refs: [...refs], tags: [...tags], fidelity,
    source: { kind: 'her', person_id: null }, audience: { kind: audience.kind, id: audience.id },
    taint, taint_refs: [...taint_refs],
  });
}

/** 追加一条她看到/听到的内容：see / see / 来源按 from 落；from.kind 为 her 必须拒。 */
export function observe({
  file, from, body, refs = [], tags = [], audience = { kind: 'owner', id: null },
  taint = null, taint_refs = [], fidelity = 'original', now = () => new Date(), ...extra
} = {}) {
  rejectSource('observe', extra);
  checkCommon('observe', { file, body, refs, tags, audience, taint, taint_refs, fidelity });
  if (!isPlainObject(from)) {
    fail('E_BAD_ARGUMENT', 'observe：from 必须是对象 { kind, person_id }', { context: { field: 'from' } });
  }
  if (from.kind === 'her') {
    fail('E_BAD_ARGUMENT', 'observe：from.kind 不能是 her（她的话不能走观察入口）', { context: { field: 'from' } });
  }
  if (!OBSERVE_KINDS.includes(from.kind)) {
    fail('E_BAD_ARGUMENT', 'observe：from.kind 必须是 owner | other | world | system 之一', { context: { field: 'from' } });
  }
  const personId = from.person_id ?? null;
  if (!(typeof personId === 'string' || personId === null)) {
    fail('E_BAD_ARGUMENT', 'observe：from.person_id 只能是字符串或 null', { context: { field: 'from' } });
  }
  const time = nowIso('observe', now);
  return openLedger({ file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'see', action: 'see',
    ts: time, recorded_at: time, body, refs: [...refs], tags: [...tags], fidelity,
    source: { kind: from.kind, person_id: personId },
    audience: { kind: audience.kind, id: audience.id },
    taint, taint_refs: [...taint_refs],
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
  const time = nowIso('writeDiary', now);
  return openLedger({ file }).append({
    id: `ev-${randomUUID()}`, turn_id: CAPTURE_TURN, type: 'think', action: 'think',
    ts: time, recorded_at: time, body, refs: [], tags: [DIARY_TAG], fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
    taint: null, taint_refs: [],
  });
}
