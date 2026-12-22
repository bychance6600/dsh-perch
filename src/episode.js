/**
 * 第 2 层 · 翻旧事 · episode 边界 + 内容去重 + 按 episode 聚合排序。
 * episodeMap：split 开新 episode，link 显式覆盖（两遍，前向 link 不被覆盖），坏 body 进 problems，永不抛。
 * dedupeHits：按 body 的 normalizedTextHash（规范化正文的完整 sha256）去重，同哈希只留第一条；找不到事件 / 空 body 原样保留，永不抛。
 * aggregateByEpisode：按 bySeq 聚组（孤立 hit 自成 `#seq:<seq>` 组），组排序 = 最高分↓ → ts↓（坏时间最后）→ id↑；纯函数，不改入参。
 */
import { fail } from './errors.js';
import { normalizedTextHash } from './indexing.js';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 解析 episode-link 的 body：JSON `{ eventSeq 整数, episode 非空字符串（取 trim） }`。 */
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
  return { ok: true, value: { eventSeq: parsed.eventSeq, episode: parsed.episode.trim() } };
}

/** 从事件算 episode 边界表 `{ bySeq, problems }`，永不抛：只收普通对象且 seq 是整数，按 seq 升序扫。 */
export function episodeMap(events) {
  const bySeq = {};
  const problems = [];
  if (!Array.isArray(events)) return { bySeq, problems };
  const list = [];
  for (let i = 0; i < events.length; i += 1) {
    try {
      const event = events[i];
      if (!isPlainObject(event)) continue;
      const seq = event.seq;
      if (!Number.isInteger(seq)) continue;
      list.push({ event, seq, index: i });
    } catch {
      // 属性读取抛错：跳过该条，永不外抛
    }
  }
  list.sort((a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index));
  let current = null;
  const links = [];
  for (const { event, seq } of list) {
    try {
      const { type } = event;
      if (type === 'episode-split') {
        const body = event.body;
        if (typeof body !== 'string' || body.trim() === '') problems.push({ seq, why: 'episode-split 的 body 必须是非空字符串' });
        else current = body.trim();
      } else if (type === 'episode-link') {
        const parsed = parseLinkBody(event.body);
        if (!parsed.ok) problems.push({ seq, why: parsed.why });
        else links.push(parsed.value);
      }
      if (current !== null) bySeq[seq] = current;
    } catch (cause) {
      problems.push({ seq, why: `事件属性读取失败：${String(cause?.message ?? cause)}` });
    }
  }
  for (const link of links) bySeq[link.eventSeq] = link.episode;
  return { bySeq, problems };
}

/** 内容去重：新数组保持原顺序，同 normalizedTextHash 只留第一条；找不到事件 / 空 body 原样保留；永不抛。 */
export function dedupeHits(events, hits) {
  if (!Array.isArray(hits)) return [];
  const eventBySeq = new Map();
  if (Array.isArray(events)) {
    for (const event of events) {
      try {
        if (!isPlainObject(event)) continue;
        const seq = event.seq;
        if (Number.isInteger(seq) && !eventBySeq.has(seq)) eventBySeq.set(seq, event);
      } catch {
        // 跳过读不出来的事件
      }
    }
  }
  const seen = new Set();
  const out = [];
  for (const hit of hits) {
    try {
      const seq = isPlainObject(hit) ? hit.seq : undefined;
      const event = Number.isInteger(seq) ? eventBySeq.get(seq) : undefined;
      const body = event === undefined ? undefined : event.body;
      if (typeof body !== 'string' || body.trim() === '') {
        out.push(hit);
        continue;
      }
      const hash = normalizedTextHash(body);
      if (seen.has(hash)) continue;
      seen.add(hash);
      out.push(hit);
    } catch {
      out.push(hit);
    }
  }
  return out;
}

/** ts 的数值视图：非字符串 / 读不出来的时间是 NaN（排序时排最后）。 */
function parseTs(ts) {
  return typeof ts === 'string' ? Date.parse(ts) : Number.NaN;
}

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

/** 按 episode 聚合后排序：组按 最高分↓ → ts↓ → id↑，展平后按 limit 截断；不改入参。 */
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
      const episode = Object.hasOwn(map, key) && typeof map[key] === 'string' && map[key] !== '' ? map[key] : null;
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
  for (const group of ordered) for (const hit of group.hits) flat.push({ ...hit, episode: group.episode });
  return { results: flat.slice(0, limit), episodes: ordered.length };
}
