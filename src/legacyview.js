/**
 * 第 9 层 · 旧版看法参考件：旧 0.6.x 的 snapshot / people / notes / 身份文档只做只读参考，
 * 不进新账，也不当成她现在的判断。每条尽量附旧原话与编号，标“旧版整理，可能不准”；只有主人能读。
 * 不写死任何样本名字做脏过滤；旧快照算出的名字不搬进来（snapshot.model.name 丢弃）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathsFor } from './home.js';

export const LEGACY_VIEW_VERSION = 'legacy-view:v1';
export const LEGACY_VIEW_WARNING = '这是旧版按旧算法整理的看法，可能不准；没有当成你现在的判断。你可以参考，想认下来要自己重新判断并引用原话。';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOf = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const arr = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => arr(v).filter((x) => typeof x === 'string' && x.trim() !== '');

/** 旧判断的原始时间键；缺失/非法时间排最后。 */
function sinceKey(v) {
  const s = textOf(v);
  if (s === null) return Infinity;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : Infinity;
}
/** 旧判断按原始 since 从早到晚排（同时间/无时间保持原相对顺序）。 */
function chronologicalJudgments(items) {
  return arr(items)
    .map((item, index) => ({ item, index, key: sinceKey(isObj(item) ? item.since : null) }))
    .sort((a, b) => (a.key === b.key ? a.index - b.index : a.key < b.key ? -1 : 1))
    .map((x) => x.item);
}

/** 旧判断条目的顺序与编号（与 legacyViewPage(category:'judgment') 的分页 offset 一致），
 *  供旧判断复核进度推导使用；只读、不写账。 */
export function legacyJudgmentEntries(view) {
  if (!isObj(view)) return [];
  const out = [];
  let index = 0;
  for (const it of chronologicalJudgments(view.judgments)) {
    if (!isObj(it) || textOf(it.text) === null) continue;
    const sourceId = textOf(it.sourceId);
    out.push({ index, entryId: `judgment:${sourceId || index + 1}`, sourceId });
    index += 1;
  }
  return out;
}

export function legacyViewFile(root) {
  try { return path.join(pathsFor(root).memory, 'legacy-view.json'); } catch { return ''; }
}

/** 旧世界书条目归一：只把启用（enabled !== false && disable !== true）且有正文的条目算进新账。 */
export function legacyWorldbookEntries(worldbook) {
  try {
    let list = [];
    if (Array.isArray(worldbook)) list = worldbook;
    else if (isObj(worldbook)) {
      const e = worldbook.entries ?? worldbook.Entries ?? worldbook.items;
      if (Array.isArray(e)) list = e;
      else if (isObj(e)) list = Object.values(e);
    }
    const out = [], disabled = [];
    for (const raw of list) {
      if (!isObj(raw)) continue;
      const text = textOf(raw.text ?? raw.content);
      if (text === null) continue;
      const enabled = !(raw.enabled === false || raw.disable === true);
      if (!enabled) { disabled.push(raw); continue; }
      const keys = Array.isArray(raw.keys) ? raw.keys : Array.isArray(raw.key) ? raw.key : typeof raw.keys === 'string' ? raw.keys.split(/[,，、]/) : [];
      out.push({ keys: strings(keys).map((k) => k.trim()).filter(Boolean), text, at: Number(raw.at) > 0 ? Number(raw.at) : null, id: textOf(raw.id) });
    }
    return { enabled: out, disabled };
  } catch { return { enabled: [], disabled: [] }; }
}

function eventIndex(oldEvents) {
  const map = new Map();
  for (const e of arr(oldEvents)) {
    if (!isObj(e) || typeof e.id !== 'string' || e.id === '') continue;
    if (!map.has(e.id)) map.set(e.id, { id: e.id, ts: typeof e.ts === 'string' ? e.ts : null, type: typeof e.type === 'string' ? e.type : null, text: typeof e.text === 'string' ? e.text : '' });
  }
  return map;
}
function quotesFor(ids, index) {
  const out = [];
  for (const id of ids) {
    const e = index.get(id);
    if (e) out.push({ id: e.id, ts: e.ts, type: e.type, text: e.text });
  }
  return out;
}

/** 纯函数：从旧账文件对象构造旧版参考件。永不抛。 */
export function buildLegacyView({ snapshot, people, notes, oldEvents, identityDocs, legacyNames, now } = {}) {
  const view = {
    version: LEGACY_VIEW_VERSION,
    source: 'legacy-6.2-derived',
    generatedAt: now instanceof Date && !Number.isNaN(now.getTime()) ? now.toISOString() : (typeof now === 'string' ? now : null),
    ownerOnly: true,
    warning: LEGACY_VIEW_WARNING,
    judgments: [], impressions: [], notes: [], boundaries: [], selfStatements: [], initialSettings: [],
    legacyNames: [], identityDocs: [], counts: {}, excluded: { snapshotNameIgnored: true, worldbookMovedToKnowledge: true },
  };
  try {
    const index = eventIndex(oldEvents);
    const model = isObj(snapshot) && isObj(snapshot.model) ? snapshot.model : (isObj(snapshot) && !isObj(snapshot.model) ? snapshot : null);
    const beliefs = model ? (Array.isArray(model.beliefs) ? model.beliefs : Array.isArray(model.ranked) ? model.ranked : []) : [];
    for (const b of beliefs) {
      if (!isObj(b)) continue;
      const text = textOf(b.text);
      if (text === null) continue;
      const refs = strings(b.refs ?? b.sourceIds ?? b.evidence);
      const item = { text, warning: LEGACY_VIEW_WARNING };
      if (textOf(b.id)) item.sourceId = b.id;
      if (refs.length > 0) item.refs = refs;
      const quotes = quotesFor([...(textOf(b.id) ? [b.id] : []), ...refs], index);
      if (quotes.length > 0) item.quotes = quotes;
      for (const k of ['status', 'verdict', 'mentions', 'confidence', 'since', 'pinned', 'faded']) if (b[k] !== undefined) item[k] = b[k];
      const supersedes = strings(b.supersedes);
      if (supersedes.length > 0) {
        item.supersedes = supersedes;
        const supQuotes = quotesFor(supersedes, index);
        if (supQuotes.length > 0) item.supersedesQuotes = supQuotes;
      }
      view.judgments.push(item);
    }
    view.judgments = chronologicalJudgments(view.judgments);
    if (model) {
      for (const key of ['refusals', '边界']) {
        for (const r of arr(model[key])) {
          if (!isObj(r)) continue;
          const text = textOf(r.what ?? r.text);
          if (text === null) continue;
          const item = { text, warning: LEGACY_VIEW_WARNING };
          if (textOf(r.quote)) item.quote = r.quote;
          if (textOf(r.id)) item.sourceId = r.id;
          view.boundaries.push(item);
        }
      }
      for (const key of ['她对自己的说法', 'selfStatements']) {
        for (const s of arr(model[key])) {
          if (!isObj(s)) continue;
          const text = textOf(s.text ?? s.body);
          if (text !== null) view.selfStatements.push({ text, warning: LEGACY_VIEW_WARNING, ...(textOf(s.id) ? { sourceId: s.id } : {}) });
        }
      }
      for (const [label, val] of [['seed', model.seed], ['narrative', isObj(model.narrative) ? model.narrative.text : model.narrative], ['persona', typeof model.persona === 'string' ? model.persona : (isObj(model.persona) ? model.persona.text : null)]]) {
        const text = textOf(val);
        if (text !== null) view.initialSettings.push({ label, text, warning: LEGACY_VIEW_WARNING });
      }
    }
    const peopleList = isObj(people) && isObj(people.people) ? Object.values(people.people) : Array.isArray(people) ? people : [];
    for (const p of peopleList) {
      if (!isObj(p)) continue;
      const person = textOf(p.name) || textOf(p.id) || null;
      const impression = textOf(p.impression);
      const history = arr(p.impressionHistory).filter((h) => isObj(h) && textOf(h.text)).map((h) => ({ text: textOf(h.text), at: h.at ?? null }));
      if (impression !== null) {
        const item = { person, text: impression, warning: LEGACY_VIEW_WARNING };
        if (person !== null) item.personId = textOf(p.id) || null;
        if (Number.isFinite(p.impressionCount)) item.count = p.impressionCount;
        if (history.length > 0) item.history = history;
        view.impressions.push(item);
      } else if (history.length > 0) {
        for (const h of history) view.impressions.push({ person, text: h.text, at: h.at, warning: LEGACY_VIEW_WARNING });
      }
    }
    const noteList = isObj(notes) && Array.isArray(notes.notes) ? notes.notes : Array.isArray(notes) ? notes : [];
    for (const n of noteList) {
      const text = isObj(n) ? textOf(n.text) : typeof n === 'string' ? textOf(n) : null;
      if (text === null) continue;
      const item = { text, warning: LEGACY_VIEW_WARNING };
      if (isObj(n) && n.at !== undefined && n.at !== null) item.at = n.at;
      if (isObj(n) && textOf(n.id)) item.sourceId = n.id;
      view.notes.push(item);
    }
    for (const x of arr(identityDocs)) {
      if (!isObj(x) || textOf(x.text) === null) continue;
      view.identityDocs.push({ name: textOf(x.name) || '身份文档', text: x.text, warning: LEGACY_VIEW_WARNING });
    }
    for (const x of arr(legacyNames)) {
      if (!isObj(x) || textOf(x.name) === null) continue;
      view.legacyNames.push({ name: textOf(x.name), source: x.source ?? null, via: x.via ?? '', fromId: x.fromId ?? null, legacy: true, warning: LEGACY_VIEW_WARNING });
    }
  } catch { /* 永不抛 */ }
  view.counts = {
    judgments: view.judgments.length, impressions: view.impressions.length, notes: view.notes.length,
    boundaries: view.boundaries.length, selfStatements: view.selfStatements.length,
    initialSettings: view.initialSettings.length, identityDocs: view.identityDocs.length, legacyNames: view.legacyNames.length,
  };
  return view;
}

export const LEGACY_VIEW_CATEGORIES = Object.freeze(['judgment', 'impression', 'note', 'boundary', 'self', 'initial', 'identity', 'name']);
const LEGACY_SECTIONS = Object.freeze([
  ['judgment', 'judgments'], ['impression', 'impressions'], ['note', 'notes'], ['boundary', 'boundaries'],
  ['self', 'selfStatements'], ['initial', 'initialSettings'], ['identity', 'identityDocs'], ['name', 'legacyNames'],
]);

/** 把旧版参考件逐类展开为稳定的只读条目；id 在分页之间保持一致。 */
function legacyViewEntries(view, category) {
  const out = [];
  if (!isObj(view)) return out;
  let index = 0;
  for (const [kind, key] of LEGACY_SECTIONS) {
    if (category !== undefined && category !== null && category !== kind) continue;
    const list = key === 'judgments' ? chronologicalJudgments(view[key]) : arr(view[key]);
    for (const it of list) {
      if (!isObj(it) || textOf(it.text) === null) continue;
      index += 1;
      const lines = [`【旧版整理，可能不准】${it.text}`];
      if (key === 'judgments' && textOf(it.since)) lines.push(`旧版判断时间：${textOf(it.since)}`);
      if (textOf(it.person)) lines.push(`（关于 ${it.person}）`);
      if (textOf(it.sourceId)) lines.push(`出处编号：${it.sourceId}`);
      if (key === 'judgments' && strings(it.supersedes).length > 0) {
        const supQuotes = arr(it.supersedesQuotes).filter((q) => isObj(q) && textOf(q.id) && textOf(q.text));
        for (const q of supQuotes) lines.push(`旧版曾取代的原话（${textOf(q.id)}）：${textOf(q.text)}`);
        const listed = new Set(supQuotes.map((q) => textOf(q.id)));
        const rest = strings(it.supersedes).filter((id) => !listed.has(id));
        if (rest.length > 0) lines.push(`旧版曾取代的原话编号：${rest.join('、')}`);
      }
      for (const q of arr(it.quotes)) if (isObj(q) && textOf(q.text)) lines.push(`原话（${q.id}）：${q.text}`);
      if (textOf(it.via)) lines.push(`原话：${it.via}`);
      out.push({ id: `${kind}:${textOf(it.sourceId) || textOf(it.fromId) || index}`, text: lines.join('\n') });
    }
  }
  return out;
}

/** 旧版参考分页：只读；budget 只算本页文本。普通条目尽量整条给，装不下就留到下一页。 */
export function legacyViewPage(view, { limit = 20, maxChars = 4000, offset = 0, category } = {}) {
  const entries = legacyViewEntries(view, category);
  const total = entries.length;
  const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const cap = Number.isInteger(limit) && limit > 0 ? limit : 20;
  let budget = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : 4000;
  const items = [];
  for (let i = start; i < entries.length && items.length < cap && budget > 0; i += 1) {
    const text = entries[i].text;
    if (text.length <= budget) {
      items.push({ id: entries[i].id, text, citable: false });
      budget -= text.length;
    } else {
      if (items.length > 0) break; // 这一条装不下就留到下一页，不把条目切两半
      const take = text.slice(0, budget);
      if (take.length > 0) items.push({ id: entries[i].id, text: take, citable: false });
      budget -= take.length;
    }
  }
  const nextOffset = start + items.length < total ? start + items.length : null;
  return { items, total, offset: start, nextOffset };
}

/** 把旧版参考件翻成她能读的只读条目（warning 写在每条前面，附原话/编号）；owner-only 由调用方保证。 */
export function legacyViewItems(view, { limit = 20, maxChars = 4000, offset = 0, category } = {}) {
  return legacyViewPage(view, { limit, maxChars, offset, category }).items;
}

export function writeLegacyView({ root, view, fsImpl = fs, now = new Date() } = {}) {
  let tmp = null;
  try {
    const file = legacyViewFile(root);
    if (!file) return { ok: false, why: 'bad-root' };
    const data = { ...view, generatedAt: view && typeof view.generatedAt === 'string' ? view.generatedAt : (now instanceof Date ? now.toISOString() : new Date().toISOString()) };
    tmp = `${file}.tmp-${process.pid}`;
    fsImpl.mkdirSync(path.dirname(file), { recursive: true });
    fsImpl.writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fsImpl.renameSync(tmp, file);
    return { ok: true, file };
  } catch {
    try { if (tmp !== null) fsImpl.unlinkSync(tmp); } catch { /* 临时文件尚未生成 */ }
    return { ok: false, why: 'io' };
  }
}

export function readLegacyViewFile(file, fsImpl = fs) {
  try {
    if (typeof file !== 'string' || file === '' || !fsImpl.existsSync(file)) return null;
    const o = JSON.parse(fsImpl.readFileSync(file, 'utf8'));
    return isObj(o) ? o : null;
  } catch { return null; }
}

/** 读取旧根身份文档（home/*.md|txt）与旧快照/people/notes 等，供迁移预览与写入参考件。 */
export function readLegacyReferenceInputs({ oldRoot, oldEvents, fsImpl = fs } = {}) {
  const out = { snapshot: null, people: null, notes: null, worldbook: null, identityDocs: [], errors: [] };
  const readJson = (name) => {
    try {
      const p = path.join(oldRoot, name);
      if (!fsImpl.existsSync(p)) return null;
      return JSON.parse(fsImpl.readFileSync(p, 'utf8'));
    } catch { out.errors.push(name); return null; }
  };
  out.snapshot = readJson('snapshot.json');
  out.people = readJson('people.json');
  out.notes = readJson('notes.json');
  out.worldbook = readJson('worldbook.json');
  try {
    const home = path.join(oldRoot, 'home');
    if (fsImpl.existsSync(home) && typeof fsImpl.readdirSync === 'function') {
      for (const name of fsImpl.readdirSync(home)) {
        if (!/\.(?:md|txt)$/i.test(String(name))) continue;
        try {
          const text = fsImpl.readFileSync(path.join(home, name), 'utf8');
          if (typeof text === 'string' && text.trim() !== '') out.identityDocs.push({ name, text });
        } catch { out.errors.push(`home/${name}`); }
      }
    }
  } catch { out.errors.push('home'); }
  return out;
}
