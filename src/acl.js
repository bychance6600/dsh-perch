/**
 * 第 2 层 · B2·audience 格 ACL：读 ⊆ 数据（每个读 scope 单独被数据某个 scope 覆盖），
 * 派生记录按 source_audiences 再过滤，聚合前按 audience 分区（不生成混合派生）。
 * - public 是顶元：数据 public 盖所有读 scope；读 public 只被数据 public 覆盖。
 * - 空读上下文 → 不可读（false）。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏输入 / 稀疏数组 / getter 抛错 / 撤销 Proxy 永不抛。
 */

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

function compareScopes(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** 事件 audience → scope 字符串；owner→'owner'；public→'public'；person/group 且 id 非空字符串→'person:<id>'/'group:<id>'；坏→null。永不抛。 */
export function scopeOf(audience) {
  try {
    if (!isPlainObject(audience)) return null;
    const kind = audience.kind;
    if (kind === 'owner') return 'owner';
    if (kind === 'public') return 'public';
    if (kind === 'person' || kind === 'group') {
      const id = audience.id;
      if (typeof id === 'string' && id.length > 0) return `${kind}:${id}`;
    }
    return null;
  } catch { return null; }
}

/** scope 文本 → 规范 scope 字符串（'owner'/'public'/'person:<id>'/'group:<id>'，id 非空）；否则 null。永不抛。 */
export function parseScope(text) {
  try {
    if (typeof text !== 'string') return null;
    if (text === 'owner' || text === 'public') return text;
    if (text.length > 'person:'.length && text.startsWith('person:')) return text;
    if (text.length > 'group:'.length && text.startsWith('group:')) return text;
    return null;
  } catch { return null; }
}

/**
 * 读上下文能否读数据：两个参数都须是字符串数组；空读 → false；
 * 每个读 scope 都须被数据里某个 scope 覆盖（s === r 或 s === 'public'）；非法读 scope → false。
 * 永不抛。
 */
export function canRead(readScopes, sourceScopes) {
  try {
    if (!isStringArray(readScopes) || !isStringArray(sourceScopes)) return false;
    if (readScopes.length === 0) return false;
    for (let i = 0; i < readScopes.length; i += 1) {
      const r = readScopes[i];
      if (parseScope(r) === null) return false;
      let covered = false;
      for (let j = 0; j < sourceScopes.length; j += 1) {
        const s = sourceScopes[j];
        if (s === r || s === 'public') { covered = true; break; }
      }
      if (!covered) return false;
    }
    return true;
  } catch { return false; }
}

/** 一项数据（派生记录或事件）能解析出的 scope 集合；坏/缺字段 → null。 */
function scopesOfItem(item) {
  const derived = item.source_audiences;
  if (derived !== undefined && derived !== null) {
    if (!Array.isArray(derived)) return null;
    const scopes = [];
    for (let i = 0; i < derived.length; i += 1) {
      const s = parseScope(derived[i]);
      if (s === null) return null;
      scopes.push(s);
    }
    return scopes;
  }
  const audience = item.audience;
  if (!isPlainObject(audience)) return null;
  const s = scopeOf(audience);
  return s === null ? null : [s];
}

/**
 * 按读上下文过滤：按原顺序返回 item 中「source_audiences 数组」或「item.audience 对象」
 * 解析出的 scope 集合可被 readScopes 读的项；字段缺失/坏 → 不返回；不改入参。永不抛。
 */
export function filterReadable(items, readScopes) {
  try {
    if (!Array.isArray(items)) return [];
    const out = [];
    for (let i = 0; i < items.length; i += 1) {
      try {
        const item = items[i];
        if (!isPlainObject(item)) continue;
        const scopes = scopesOfItem(item);
        if (scopes === null) continue;
        if (canRead(readScopes, scopes)) out.push(item);
      } catch { /* 坏项跳过 */ }
    }
    return out;
  } catch { return []; }
}

/**
 * 按 audience scope 分区：每条普通对象事件取 scopeOf(event.audience)；null → 进 problems 跳过；
 * 按 scope 字符串升序分组，组内保持原顺序（events 是原事件引用）；坏事件进 problems `{seq, why}`。
 * 永不抛。
 */
export function partitionByAudience(events) {
  try {
    if (!Array.isArray(events)) return { partitions: [], problems: [] };
    const groups = new Map();
    const problems = [];
    for (let i = 0; i < events.length; i += 1) {
      let seq = i;
      try {
        const event = events[i];
        if (isPlainObject(event)) {
          const ownSeq = event.seq;
          if (typeof ownSeq === 'number' || typeof ownSeq === 'string') seq = ownSeq;
          const scope = scopeOf(event.audience);
          if (scope !== null) {
            if (!groups.has(scope)) groups.set(scope, []);
            groups.get(scope).push(event);
            continue;
          }
          problems.push({ seq, why: 'audience 解析不出 scope' });
        } else {
          problems.push({ seq, why: '事件不是普通对象' });
        }
      } catch {
        problems.push({ seq: i, why: '事件读取失败' });
      }
    }
    const partitions = [...groups.keys()].sort(compareScopes)
      .map((scope) => ({ scope, events: groups.get(scope) }));
    return { partitions, problems };
  } catch { return { partitions: [], problems: [] }; }
}

/**
 * 这些事件涉及哪些 audience scope：去重、字符串升序；mixed = 多于一个 scope
 * （多 audience 聚合 → 调用方应分区、不生成混合派生）。永不抛。
 */
export function deriveAudiences(events) {
  try {
    if (!Array.isArray(events)) return { scopes: [], mixed: false };
    const seen = new Set();
    for (let i = 0; i < events.length; i += 1) {
      try {
        const event = events[i];
        if (!isPlainObject(event)) continue;
        const scope = scopeOf(event.audience);
        if (scope !== null) seen.add(scope);
      } catch { /* 坏项跳过 */ }
    }
    const scopes = [...seen].sort(compareScopes);
    return { scopes, mixed: scopes.length > 1 };
  } catch { return { scopes: [], mixed: false }; }
}
