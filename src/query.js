/**
 * 第 2 层 · 翻旧事 · 查询解析（否定过滤 + 封闭词表标签查 + 别名扩词）。
 * 纯函数，不读时钟、不碰 fs、不改入参、不猜情绪；否定只取最早标记后的片段，只用于排除。
 */
import { EMOTION_TAGS, SCENE_TAGS, expandAliases } from './indexing.js';

export const NEGATION_MARKERS = Object.freeze(['不是', '除了', '不算']);
export const EMOTION_WORDS = Object.freeze({ 平静: 'calm', 开心: 'happy', 难过: 'sad', 生气: 'angry',
  害怕: 'afraid', 累: 'tired', 放心: 'relieved', 困惑: 'confused' });
export const SCENE_WORDS = Object.freeze({ 聊天: 'talk', 工作: 'work', 休息: 'rest', 出门: 'out',
  吃饭: 'meal', 旅行: 'travel', 网上: 'online', 群里: 'group' });

const STOP_RE = /[，。！？,.!?]/u;
// 否定片段里的指代停断词：否定只作用于它之前（「不是兔子那次」→ negated 兔子 / positive 那次）。
const DEIXIS_BOUNDARIES = Object.freeze(['那次', '这次', '上次', '上回']);
const EMOTION_SET = new Set(EMOTION_TAGS);
const SCENE_SET = new Set(SCENE_TAGS);
const EXPLICIT_TAG_RE = /(?:^|[^A-Za-z0-9_:-])(emotion|scene):([A-Za-z0-9_-]+)(?![A-Za-z0-9_:-])/gu;

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
};
const compareStrings = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const collapse = (text) => text.trim().replace(/\s+/gu, ' ');

/** 安全拷贝数组（稀疏的按 undefined 占位，getter 抛错的位置也占位）。永不抛。 */
function copyArray(source) {
  const out = [];
  let length = 0;
  try { length = source.length; } catch { return out; }
  for (let i = 0; i < length; i += 1) {
    try { out.push(source[i]); } catch { out.push(undefined); }
  }
  return out;
}

function parseNegation(query) {
  let markerAt = -1;
  let marker = '';
  for (const candidate of NEGATION_MARKERS) {
    const at = query.indexOf(candidate);
    if (at >= 0 && (markerAt < 0 || at < markerAt)) { markerAt = at; marker = candidate; }
  }
  if (markerAt < 0) return { positive: collapse(query), negated: '' };

  const after = markerAt + marker.length;
  const rest = query.slice(after);
  const stop = rest.search(STOP_RE);
  const segmentEnd = stop < 0 ? query.length : after + stop;
  const segment = query.slice(after, segmentEnd);
  let boundary = -1;
  for (const word of DEIXIS_BOUNDARIES) {
    const at = segment.indexOf(word);
    if (at > 0 && (boundary < 0 || at < boundary)) boundary = at;
  }
  const negEnd = boundary >= 0 ? after + boundary : segmentEnd;
  const negated = query.slice(after, negEnd).trim();
  let removeEnd = negEnd;
  try {
    if (removeEnd < query.length && STOP_RE.test(query[removeEnd])) removeEnd += 1;
  } catch { /* 保持原样 */ }
  return { positive: collapse(query.slice(0, markerAt) + query.slice(removeEnd)), negated };
}

/** 原 query 扫标签：显式 emotion:/scene:（封闭词表内） + 中文词表命中；按声明顺序去重。 */
function collectLabels(query) {
  const emotion = new Set();
  const scene = new Set();
  const tags = new RegExp(EXPLICIT_TAG_RE.source, EXPLICIT_TAG_RE.flags);
  for (const match of query.matchAll(tags)) {
    const kind = match[1];
    const slug = match[2];
    if (kind === 'emotion' && EMOTION_SET.has(slug)) emotion.add(slug);
    else if (kind === 'scene' && SCENE_SET.has(slug)) scene.add(slug);
  }
  for (const [word, slug] of Object.entries(EMOTION_WORDS)) if (query.includes(word)) emotion.add(slug);
  for (const [word, slug] of Object.entries(SCENE_WORDS)) if (query.includes(word)) scene.add(slug);
  return { emotion: EMOTION_TAGS.filter((s) => emotion.has(s)), scene: SCENE_TAGS.filter((s) => scene.has(s)) };
}

const emptyParse = () => ({ positive: '', negated: '', labels: { emotion: [], scene: [] }, aliasTerms: [] });

/**
 * 查询解析：`{ positive, negated, labels:{emotion,scene}, aliasTerms }`，永不抛。
 * 非字符串 query → 全空；labels 扫原 query；aliasTerms 用 expandAliases(positive, aliases)。
 */
export function parseQuery(query, options = {}) {
  try {
    if (typeof query !== 'string') return emptyParse();
    const { positive, negated } = parseNegation(query);
    const labels = collectLabels(query);
    let aliases = null;
    try { aliases = options === null || options === undefined ? null : options.aliases; } catch { aliases = null; }
    let aliasTerms = [];
    if (isPlainObject(aliases)) {
      try { aliasTerms = expandAliases(positive, aliases); } catch { aliasTerms = []; }
    }
    return { positive, negated, labels, aliasTerms };
  } catch { return emptyParse(); }
}

/**
 * 否定过滤：hits 新数组（保序）；negated 非空时去掉对应事件 body includes(negated) 的 hit，
 * 找不到事件 / body 非字符串保留，negated 空原样拷贝；永不抛、不改入参。
 * 对应事件：按 hit.seq 找（同 seq 取第一条），找不到且有字符串 hit.id 时按 id 找。
 */
export function filterNegated(events, hits, negated) {
  try {
    if (!safeIsArray(hits)) return [];
    if (typeof negated !== 'string' || negated === '') return copyArray(hits);
    const bySeq = new Map();
    const byId = new Map();
    if (safeIsArray(events)) {
      let length = 0;
      try { length = events.length; } catch { length = 0; }
      for (let i = 0; i < length; i += 1) {
        try {
          const event = events[i];
          if (event === null || typeof event !== 'object') continue;
          const { seq, id, body } = event;
          if (seq !== undefined && !bySeq.has(seq)) bySeq.set(seq, body);
          if (typeof id === 'string' && !byId.has(id)) byId.set(id, body);
        } catch { /* 坏条目跳过 */ }
      }
    }
    const out = [];
    let hitLength = 0;
    try { hitLength = hits.length; } catch { return []; }
    for (let i = 0; i < hitLength; i += 1) {
      let hit;
      try { hit = hits[i]; } catch { continue; }
      let drop = false;
      try {
        let found = false;
        let body;
        if (hit !== null && hit !== undefined) {
          const { seq, id } = hit;
          if (seq !== undefined && seq !== null && bySeq.has(seq)) { body = bySeq.get(seq); found = true; }
          else if (typeof id === 'string' && byId.has(id)) { body = byId.get(id); found = true; }
        }
        if (found && typeof body === 'string' && body.includes(negated)) drop = true;
      } catch { drop = false; }
      if (!drop) out.push(hit);
    }
    return out;
  } catch { return []; }
}

/** 读 labels 里某类 slug 数组，收封闭词表内的 → `prefix:slug`。永不抛。 */
function addRequested(requested, list, prefix, allowed) {
  if (!safeIsArray(list)) return;
  let length = 0;
  try { length = list.length; } catch { return; }
  for (let i = 0; i < length; i += 1) {
    try {
      const slug = list[i];
      if (typeof slug === 'string' && allowed.has(slug)) requested.add(`${prefix}:${slug}`);
    } catch { /* 跳过坏位置 */ }
  }
}

function requestedTags(labels) {
  const requested = new Set();
  let emotion;
  let scene;
  try {
    if (labels !== null && typeof labels === 'object') { emotion = labels.emotion; scene = labels.scene; }
  } catch { return requested; }
  addRequested(requested, emotion, 'emotion', EMOTION_SET);
  addRequested(requested, scene, 'scene', SCENE_SET);
  return requested;
}

function compareLabelHits(a, b) {
  const an = isFiniteNumber(a.seq), bn = isFiniteNumber(b.seq);
  if (an !== bn) return an ? -1 : 1;
  if (an && a.seq !== b.seq) return a.seq > b.seq ? -1 : 1;
  const as = typeof a.id === 'string', bs = typeof b.id === 'string';
  if (as !== bs) return as ? -1 : 1;
  const byId = as ? compareStrings(a.id, b.id) : 0;
  return byId !== 0 ? byId : a._index - b._index;
}

/**
 * 按封闭词表标签查事件：`{ results:[{ seq, id, ts, layer:'label', matchedTags }], count }`，永不抛。
 * 请求标签只收词表内；事件 tags 命中 ≥1 个即进结果；matchedTags 普通字符串升序；
 * 排序：有限 seq 降序在前、非有限 seq 在后；同 seq 字符串 id 升序在前、非字符串在后；同类按输入序。
 */
export function labelMatches(events, labels) {
  const results = [];
  try {
    const requested = requestedTags(labels);
    if (requested.size === 0 || !safeIsArray(events)) return { results, count: 0 };
    let length = 0;
    try { length = events.length; } catch { return { results, count: 0 }; }
    for (let i = 0; i < length; i += 1) {
      try {
        const event = events[i];
        if (!isPlainObject(event)) continue;
        const tags = event.tags;
        if (!safeIsArray(tags)) continue;
        let tagLength = 0;
        try { tagLength = tags.length; } catch { continue; }
        const matched = new Set();
        for (let j = 0; j < tagLength; j += 1) {
          let tag;
          try { tag = tags[j]; } catch { continue; }
          if (typeof tag === 'string' && requested.has(tag)) matched.add(tag);
        }
        if (matched.size === 0) continue;
        results.push({
          seq: event.seq, id: event.id, ts: event.ts, layer: 'label',
          matchedTags: [...matched].sort(compareStrings), _index: i,
        });
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 兜底不抛 */ }
  results.sort(compareLabelHits);
  const out = results.map(({ seq, id, ts, matchedTags }) => ({ seq, id, ts, layer: 'label', matchedTags }));
  return { results: out, count: out.length };
}
