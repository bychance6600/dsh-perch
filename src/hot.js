/**
 * 第 2 层 · 翻旧事 · 热实体扫描（入站消息命中即被动召起，确定性）。
 * 实体只来自 events 的 entity:<name> 标签（l2.js 的 entityNames 口径）与别名表（alias / canonical）；
 * 命中 = message.includes(name)（大小写敏感、不归一化）；按 canonical 合并成组，
 * 相关事件 seq 降序 → id 升序，每实体取前 limitPerEntity 条；无分数、无随机、无 locale 排序；
 * 不读时钟、不碰 fs、不改入参；limitPerEntity 非法抛 E_BAD_ARGUMENT，其余永不抛。
 */
import { fail } from './errors.js';
import { entityNames } from './l2.js';

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

const isObjectLike = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

function reasonOf(cause) {
  try {
    const { message } = cause !== null && (typeof cause === 'object' || typeof cause === 'function') ? cause : {};
    if (typeof message === 'string' && message !== '') return message;
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 普通字符串升序比较（不用 localeCompare）。 */
function compareStrings(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}

/** 读 limitPerEntity：缺省 5；读不出来 / 不是 ≥1 的整数 → E_BAD_ARGUMENT。 */
function readLimit(options) {
  let raw;
  try {
    raw = isObjectLike(options) ? options.limitPerEntity : undefined;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `limitPerEntity 读取失败：${reasonOf(cause)}`);
  }
  const value = raw === undefined ? 5 : raw;
  if (!Number.isInteger(value) || value < 1) {
    fail('E_BAD_ARGUMENT', `limitPerEntity 必须是 ≥1 的整数，收到 ${describeValue(value)}`);
  }
  return value;
}

/** 读 aliases：任何读取异常都当作没有别名表。 */
function readAliases(options) {
  try {
    return isObjectLike(options) ? options.aliases : null;
  } catch {
    return null;
  }
}

/**
 * 把别名表收成 Map(alias → canonical)：只认普通对象；名与 canonical 都得是非空白字符串且不等；
 * 逐条读取抛错 / 值不合法 → 跳过该条。永不抛。
 */
function readAliasMap(aliases) {
  const aliasMap = new Map();
  if (!isPlainObject(aliases)) return aliasMap;
  let keys;
  try { keys = Object.keys(aliases); } catch { return aliasMap; }
  for (const alias of keys) {
    if (alias.trim() === '') continue;
    let canonical;
    try { canonical = aliases[alias]; } catch { continue; }
    if (typeof canonical !== 'string' || canonical.trim() === '') continue;
    if (alias === canonical) continue;
    aliasMap.set(alias, canonical);
  }
  return aliasMap;
}

/** 相关事件排序：seq 降序 → id 升序（非字符串 id 与原顺序保序）→ 原下标。 */
function compareEntries(p, q) {
  if (p.seq !== q.seq) return q.seq > p.seq ? 1 : -1;
  if (typeof p.id === 'string' && typeof q.id === 'string' && p.id !== q.id) {
    return p.id < q.id ? -1 : 1;
  }
  return p.index - q.index;
}

/**
 * 热实体扫描：`{ hits:[{ entity, names, events:[{ seq, id, ts }] }], scanned, problems:[{ seq, why }] }`。
 * limitPerEntity 非法抛 E_BAD_ARGUMENT（PerchError）；其余输入永不抛；不改入参。
 */
export function scanHotEntities(events, message, options = {}) {
  const limitPerEntity = readLimit(options);
  const aliasMap = readAliasMap(readAliases(options));
  const problems = [];
  const entries = [];
  const candidateNames = new Set();

  if (safeIsArray(events)) {
    let length = 0;
    try {
      length = events.length;
    } catch (cause) {
      problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    }
    for (let i = 0; i < length; i += 1) {
      let event;
      try {
        event = events[i];
      } catch (cause) {
        problems.push({ seq: undefined, why: `事件读取失败：${reasonOf(cause)}` });
        continue;
      }
      if (!isPlainObject(event)) {
        problems.push({ seq: undefined, why: '事件必须是普通对象' });
        continue;
      }
      let seq;
      try {
        seq = event.seq;
      } catch (cause) {
        problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      if (!Number.isInteger(seq)) {
        problems.push({ seq, why: 'seq 必须是整数' });
        continue;
      }
      let names;
      try {
        names = entityNames(event);
      } catch (cause) {
        problems.push({ seq, why: `事件实体读取失败：${reasonOf(cause)}` });
        continue;
      }
      let id;
      let ts;
      try {
        id = event.id;
        ts = event.ts;
      } catch (cause) {
        problems.push({ seq, why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      for (const name of names) candidateNames.add(name);
      entries.push({ seq, id, ts, names, index: i });
    }
  }

  for (const [alias, canonical] of aliasMap) {
    candidateNames.add(alias);
    candidateNames.add(canonical);
  }

  // 名字 → 实体组：别名一次映射到 canonical；其余名字自成组。
  const resolveName = (name) => (aliasMap.has(name) ? aliasMap.get(name) : name);
  const groups = new Map();
  for (const name of candidateNames) {
    const entity = resolveName(name);
    let members = groups.get(entity);
    if (members === undefined) {
      members = new Set();
      groups.set(entity, members);
    }
    members.add(name);
  }

  const scanned = [...candidateNames].sort(compareStrings);
  const hits = [];
  if (typeof message === 'string' && message.trim() !== '') {
    const entities = [...groups.keys()].sort(compareStrings);
    for (const entity of entities) {
      const members = groups.get(entity);
      const matched = [];
      for (const name of members) {
        if (message.includes(name)) matched.push(name);
      }
      if (matched.length === 0) continue;
      matched.sort(compareStrings);
      const related = [];
      for (const entry of entries) {
        if (entry.names.some((name) => members.has(name))) related.push(entry);
      }
      related.sort(compareEntries);
      hits.push({
        entity,
        names: matched,
        events: related.slice(0, limitPerEntity).map((e) => ({ seq: e.seq, id: e.id, ts: e.ts })),
      });
    }
  }

  return { hits, scanned, problems };
}
