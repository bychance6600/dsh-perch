/**
 * 第 8 层 · 记忆接续检索 + 注入信封 + 常驻层（纯函数；永不抛、不改入参、不读时钟）。
 * 检索顺序 exact→temporal→semantic→resident open-promise；语义命中须有原文并带免责；
 * 查不到降级到反问；索引只带机器标签，永不进事实来源；时间锚不进 prefix-constant。
 */
import { createHash } from 'node:crypto';
import { envelopeOf } from './envelope.js';

export const RETRIEVAL_ORIGINS = Object.freeze(['exact', 'temporal', 'semantic', 'open-promise']);
export const ASK_BACK_TEXT = '账本里没翻到，你给个关键词';
export const NO_SOURCE_ASK = true;
export const SEMANTIC_DISCLAIMER = '当时的讨论，非既成事实';
export const INDEX_LABEL = '机器标签，非事实';
export const INDEX_FIELDS = Object.freeze(['ts', 'turnRange', 'participants', 'entities', 'topics', 'openItems', 'offset']);
export const INDEX_IS_FACT_SOURCE = false;
export const KEEP_FOREVER = Object.freeze(['promise', 'agreement', 'self-setting-change', 'owner-taboo', 'owner-preference', 'important-date']);
export const PREFIX_CLASSES = Object.freeze({
  constant: Object.freeze(['persona', 'format', 'few-shot']),
  slow: Object.freeze(['relationship', 'promise', 'agreement', 'self-setting-change']),
  turn: Object.freeze(['time-anchor', 'retrieval', 'emotion-report']),
});
export const L0_FORBIDDEN_KINDS = Object.freeze(['time-anchor']);
export const STYLE_QUOTES_MIN = 3, STYLE_QUOTES_MAX = 5;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function get(object, key, fallback = undefined) {
  try { const value = object[key]; return value === undefined ? fallback : value; } catch { return fallback; }
}
function elements(array) {
  const out = [];
  try { const { length } = array; for (let i = 0; i < length; i += 1) { try { out.push(array[i]); } catch { /* 坏元素跳过 */ } } } catch { /* 坏 length 跳过 */ }
  return out;
}
function stringList(value) {
  if (!Array.isArray(value)) return null;
  let length; try { length = value.length; } catch { return null; }
  const out = [];
  for (let i = 0; i < length; i += 1) {
    let item; try { item = value[i]; } catch { return null; }
    if (typeof item !== 'string') return null;
    out.push(item);
  }
  return out;
}
function copyPlain(object) {
  try { const out = {}; for (const key of Object.keys(object)) out[key] = object[key]; return out; } catch { return null; }
}
function copyArray(array) {
  try { const { length } = array; const out = []; for (let i = 0; i < length; i += 1) out.push(array[i]); return out; } catch { return null; }
}
function pickHit(item, origin, disclaimer, resident) {
  if (!isPlainObject(item)) return null;
  const id = get(item, 'id', undefined), text = get(item, 'text', undefined);
  if (!nonEmptyString(id) || !nonEmptyString(text)) return null;
  return { id, text, origin, disclaimer, resident };
}
const safeHash = (list) => createHash('sha256').update(list.join('\n'), 'utf8').digest('hex').slice(0, 16);
function hashInput(value) {
  if (typeof value === 'string') return safeHash([value]);
  const list = stringList(value);
  return list === null ? null : safeHash(list);
}

export function rankRetrieval(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, hits: null, resident: null };
    const hits = [];
    for (const origin of ['exact', 'temporal', 'semantic']) {
      const raw = get(input, origin, []);
      const disclaimer = origin === 'semantic' ? SEMANTIC_DISCLAIMER : null;
      for (const item of Array.isArray(raw) ? elements(raw) : []) {
        const hit = pickHit(item, origin, disclaimer, false);
        if (hit !== null) hits.push(hit);
      }
    }
    const rawPromises = get(input, 'openPromises', []);
    const resident = Array.isArray(rawPromises)
      ? elements(rawPromises).map((item) => pickHit(item, 'open-promise', null, true)).filter((hit) => hit !== null) : [];
    return { ok: true, hits, resident };
  } catch { return { ok: false, hits: null, resident: null }; }
}

export function retrievalLadder(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, step: null, askBack: null };
    const count = (key) => { const value = get(input, key, 0); return Number.isInteger(value) && value >= 0 ? value : 0; };
    for (const step of ['exact', 'temporal', 'semantic']) if (count(`${step}Count`) > 0) return { ok: true, step, askBack: null };
    return { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT };
  } catch { return { ok: false, step: null, askBack: null }; }
}

export function buildResident(input) {
  const bad = (reason) => ({ ok: false, resident: null, reason });
  try {
    if (!isPlainObject(input)) return bad('bad-input');
    let identityAnchor = get(input, 'identityAnchor', null);
    if (identityAnchor !== null) {
      if (isPlainObject(identityAnchor)) identityAnchor = copyPlain(identityAnchor);
      else if (typeof identityAnchor !== 'string') return bad('bad-input');
      if (identityAnchor === null) return bad('bad-input');
    }
    const rawQuotes = get(input, 'styleQuotes', undefined);
    if (!Array.isArray(rawQuotes)) return bad('bad-input');
    const styleQuotes = elements(rawQuotes).filter(nonEmptyString).slice(0, STYLE_QUOTES_MAX);
    if (styleQuotes.length < STYLE_QUOTES_MIN) return bad('insufficient-style-quotes');
    let relationship = get(input, 'relationship', null);
    if (relationship !== null && typeof relationship !== 'string') {
      relationship = isPlainObject(relationship) ? copyPlain(relationship) : Array.isArray(relationship) ? copyArray(relationship) : null;
      if (relationship === null) return bad('bad-input');
    }
    let selfVersionChain = get(input, 'selfVersionChain', null);
    if (selfVersionChain !== null) {
      if (!isPlainObject(selfVersionChain)) return bad('bad-input');
      selfVersionChain = copyPlain(selfVersionChain);
      if (selfVersionChain === null) return bad('bad-input');
    }
    const keepForever = [];
    const rawKeep = get(input, 'keepForever', undefined);
    if (rawKeep !== undefined) {
      if (!Array.isArray(rawKeep)) return bad('bad-input');
      for (const item of elements(rawKeep)) if (typeof item === 'string' && KEEP_FOREVER.includes(item) && !keepForever.includes(item)) keepForever.push(item);
    }
    const timeAnchor = get(input, 'timeAnchor', null);
    if (timeAnchor !== null && typeof timeAnchor !== 'string') return bad('bad-input');
    return { ok: true, resident: { identityAnchor, styleQuotes, relationship, selfVersionChain, keepForever, timeAnchor }, reason: null };
  } catch { return bad('bad-input'); }
}

export function envelopeView(events, hit) {
  try {
    const env = envelopeOf(events, hit);
    if (env === null) return { ok: false, envelope: null };
    const hitSeq = get(hit, 'seq', undefined);
    let ts = null;
    try {
      const { length } = events;
      for (let i = 0; i < length; i += 1) {
        let item; try { item = events[i]; } catch { continue; }
        if (!isPlainObject(item) || get(item, 'seq', undefined) !== hitSeq || !nonEmptyString(get(item, 'body', undefined))) continue;
        const raw = get(item, 'ts', null);
        ts = typeof raw === 'string' ? raw : null;
        break;
      }
    } catch { ts = null; }
    return { ok: true, envelope: { ...env, ts } };
  } catch { return { ok: false, envelope: null }; }
}

export function prefixClass(kind) {
  try {
    if (typeof kind !== 'string') return null;
    for (const layer of ['constant', 'slow', 'turn']) if (PREFIX_CLASSES[layer].includes(kind)) return `prefix-${layer}`;
    return null;
  } catch { return null; }
}

export function prefixStabilityCheck(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, prevHash: null, nextHash: null, stable: false };
    const prevHash = hashInput(get(input, 'prev', undefined));
    const nextHash = hashInput(get(input, 'next', undefined));
    if (prevHash === null || nextHash === null) return { ok: false, prevHash: null, nextHash: null, stable: false };
    return { ok: true, prevHash, nextHash, stable: prevHash === nextHash };
  } catch { return { ok: false, prevHash: null, nextHash: null, stable: false }; }
}

export function makeIndexRecord(input) {
  const bad = (reason) => ({ ok: false, record: null, reason });
  try {
    if (!isPlainObject(input)) return bad('bad-input');
    const ts = get(input, 'ts', undefined);
    if (!nonEmptyString(ts)) return bad('bad-ts');
    const range = get(input, 'turnRange', undefined);
    if (!isPlainObject(range)) return bad('bad-range');
    const from = get(range, 'from', undefined), to = get(range, 'to', undefined);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) return bad('bad-range');
    const lists = {};
    for (const key of ['participants', 'entities', 'topics', 'openItems']) {
      const list = stringList(get(input, key, undefined));
      if (list === null) return bad('bad-list');
      lists[key] = list;
    }
    const offset = get(input, 'offset', undefined);
    if (!Number.isInteger(offset) || offset < 0) return bad('bad-offset');
    const record = { ts, turnRange: { from, to }, participants: lists.participants, entities: lists.entities, topics: lists.topics, openItems: lists.openItems, offset, label: INDEX_LABEL, isFactSource: INDEX_IS_FACT_SOURCE };
    return { ok: true, record, reason: null };
  } catch { return bad('bad-input'); }
}
