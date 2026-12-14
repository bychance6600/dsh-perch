/**
 * 第 2 层 · 翻旧事 · episode 边界 + 内容去重 + 按 episode 聚合排序。
 *
 * - episodeMap：从账本事件确定性算 bySeq；episode-split 开新 episode，episode-link 显式覆盖，坏 body 进 problems，永不抛。
 * - dedupeHits：按事件 body 的 contentHash 去重，同哈希只留第一条；找不到事件 / 空 body 原样保留。
 * - aggregateByEpisode：hit 按 bySeq 归组（孤立 hit 自成 `#seq:<seq>` 组），组排序 = 最高分↓ → ts↓（坏时间最后）→ id↑。
 * - 纯函数：不读时钟、不碰 fs、不调模型、不改入参；同输入同输出。
 */
import { fail } from './errors.js';
import { contentHash } from './indexing.js';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 解析 episode-link 的 body：JSON `{ eventSeq 整数, episode 非空字符串 }`。 */
function parseLinkBody(body) {
  if (typeof body !== 'string') return { ok: false, why: 'episode-link 的 body 必须是 JSON 字符串' };
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, why: 'episode-link 的 body 不是合法 JSON' };
  }
  if (!isPlainObject(parsed)) return { ok: false, why: 'episode-link 的 body 必须是 JSON 对象' };
  if (!Number.isInteger(parsed.eventSeq)) return { ok: false, why: 'episode-link 需要整数的 eventSeq' };
  if (typeof parsed.episode !== 'string' || parsed.episode.trim() === '') return { ok: false, why: 'episode-link 需要非空的 episode 字符串' };
  return { ok: true, value: { eventSeq: parsed.eventSeq, episode: parsed.episode } };
}

/**
 * 从事件算 episode 边界表：`{ bySeq: { '<seq>': '<episode>' }, problems: [{ seq, why }] }`，永不抛。
 * 只收普通对象且 seq 是整数的条目，按 seq 升序扫（同 seq 保持原顺序）；
 * 没有 split 之前不写 bySeq；link 覆盖按 seq 顺序后写覆盖先写。
 */
export function episodeMap(events) {
  const bySeq = {};
  const problems = [];
  if (!Array.isArray(events)) return { bySeq, problems };

  const list = [];
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    if (!isPlainObject(event) || !Number.isInteger(event.seq)) continue;
    list.push({ event, index: i });
  }
  list.sort((a, b) => {
    if (a.event.seq !== b.event.seq) return a.event.seq < b.event.seq ? -1 : 1;
    return a.index - b.index;
  });

  let current = null;
  for (const { event } of list) {
    const { seq, type } = event;
    let link = null;
    if (type === 'episode-split') {
      const body = event.body;
      if (typeof body !== 'string' || body.trim() === '') {
        problems.push({ seq, why: 'episode-split 的 body 必须是非空字符串' });
      } else {
        current = body.trim();
      }
    } else if (type === 'episode-link') {
      const parsed = parseLinkBody(event.body);
      if (!parsed.ok) problems.push({ seq, why: parsed.why });
      else link = parsed.value;
    }
    if (current !== null) bySeq[seq] = current;
    if (link !== null) bySeq[link.eventSeq] = link.episode;
  }
  return { bySeq, problems };
}

/**
 * 内容去重：返回新数组保持原顺序，按 seq 对应事件 body 的 contentHash 同哈希只留第一条；
 * seq 找不到事件 / body 非字符串或空（trim 后为空）的 hit 原样保留；不抛。
 */
export function dedupeHits(events, hits) {
  if (!Array.isArray(hits)) return [];
  const eventBySeq = new Map();
  if (Array.isArray(events)) {
    for (const event of events) {
      if (!isPlainObject(event) || !Number.isInteger(event.seq)) continue;
      if (!eventBySeq.has(event.seq)) eventBySeq.set(event.seq, event);
    }
  }
  const seen = new Set();
  const out = [];
  for (const hit of hits) {
    const seq = isPlainObject(hit) ? hit.seq : undefined;
    const event = Number.isInteger(seq) ? eventBySeq.get(seq) : undefined;
    const body = event === undefined ? undefined : event.body;
    if (typeof body !== 'string' || body.trim() === '') {
      out.push(hit);
      continue;
    }
    const hash = contentHash(body);
    if (seen.has(hash)) continue;
    seen.add(hash);
    out.push(hit);
  }
  return out;
}

/** ts 的数值视图：非字符串 / 读不出来的时间是 NaN（排序时排最后）。 */
function parseTs(ts) {
  return typeof ts === 'string' ? Date.parse(ts) : Number.NaN;
}

/** 组排序：最高分降序 → 该最高分 hit 的 ts 降序（坏时间最后）→ id 升序（普通比较）。 */
function compareGroups(a, b) {
  if (a.top.score !== b.top.score) return b.top.score - a.top.score;
  const aBad = Number.isNaN(a.tsValue);
  const bBad = Number.isNaN(b.tsValue);
  if (aBad !== bBad) return aBad ? 1 : -1;
  if (!aBad && a.tsValue !== b.tsValue) return b.tsValue - a.tsValue;
  if (a.top.id < b.top.id) return -1;
  if (a.top.id > b.top.id) return 1;
  return 0;
}

/**
 * 按 episode 聚合后排序：`{ results: [...hit, ...], episodes: <组数> }`；hit 归属 bySeq[seq]（没有则孤立组 `#seq:<seq>`，episode:null），
 * 组内保持 hits 原顺序；展平后按 limit 截断（limit 必须是 ≥0 整数，否则 E_BAD_ARGUMENT；0 → 空数组）；不改入参。
 */
export function aggregateByEpisode({ events, hits, bySeq, limit = 10 } = {}) {
  if (!Number.isInteger(limit) || limit < 0) {
    fail('E_BAD_ARGUMENT', `aggregateByEpisode：limit 必须是 ≥0 的整数，收到 ${String(limit)}`);
  }
  const map = isPlainObject(bySeq) ? bySeq : episodeMap(events).bySeq;
  const groups = new Map();
  if (Array.isArray(hits)) {
    for (const hit of hits) {
      if (!isPlainObject(hit)) continue;
      const key = String(hit.seq);
      const episode = Object.hasOwn(map, key) && typeof map[key] === 'string' && map[key] !== ''
        ? map[key]
        : null;
      const groupKey = episode !== null ? `episode\u0000${episode}` : `seq\u0000${key}`;
      let group = groups.get(groupKey);
      if (group === undefined) {
        group = { episode, hits: [], top: hit, tsValue: parseTs(hit.ts) };
        groups.set(groupKey, group);
      }
      group.hits.push(hit);
      if (hit.score > group.top.score) {
        group.top = hit;
        group.tsValue = parseTs(hit.ts);
      }
    }
  }
  const ordered = [...groups.values()].sort(compareGroups);
  const flat = [];
  for (const group of ordered) {
    for (const hit of group.hits) flat.push({ ...hit, episode: group.episode });
  }
  return { results: flat.slice(0, limit), episodes: ordered.length };
}
