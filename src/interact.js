/**
 * 第 2 层 · 补丁 5（core-106）：关系双向变化与修复——某个人的互动时间线 + 关系状态投影。
 * 关系是互动事件的可追溯视图，不出分、不出边权；修复需有她自己的表达（her 的 repair-proposed/repair-accepted）；
 * 只有对方 repair-accepted 记 'unilateral-accepted'（不算和好）；paused 看过滤后 contact-paused/contact-resumed 先后。
 * 纯函数：不读时钟、不碰 fs、不改入参；属性读取抛错只进 problems，永不抛。
 */
export const INTERACTION_TYPES = Object.freeze([
  'interaction-observed', 'boundary-set', 'boundary-acknowledged', 'rupture-noted', 'repair-proposed',
  'repair-accepted', 'repair-declined', 'contact-paused', 'contact-resumed',
]);
const TYPE_SET = new Set(INTERACTION_TYPES);
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

/** 单次遍历校验 + 拷贝字符串数组；非数组 / 读不动 / 含非字符串 → null（永不抛）。 */
function copyStringArray(value) {
  if (!safeIsArray(value)) return null;
  try {
    const { length } = value;
    if (!Number.isInteger(length) || length < 0) return null;
    const out = [];
    for (let i = 0; i < length; i += 1) { const item = value[i]; if (typeof item !== 'string') return null; out.push(item); }
    return out;
  } catch { return null; }
}
function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
const whyOf = (cause) => `事件属性读取失败：${reasonOf(cause)}`;

/** audience.kind === 'person' 的非空 id 优先；否则 source.person_id 非空字符串；否则 null（可能抛，由调用方兜）。 */
function personFromParts(audience, source) {
  if (audience !== null && typeof audience === 'object') {
    if (audience.kind === 'person' && nonEmptyString(audience.id)) return audience.id;
  }
  if (source !== null && typeof source === 'object' && nonEmptyString(source.person_id)) return source.person_id;
  return null;
}

/** 事件属于谁：person 受众的 id，否则 source.person_id，否则 null；永不抛。 */
export function personOf(event) {
  try { return personFromParts(event.audience, event.source); } catch { return null; }
}

/** personId 选项：字符串照用；非字符串且非 null → 当 null（不过滤）；读取抛错也当 null。 */
function readPersonFilter(options) {
  try {
    if (options === null || typeof options !== 'object') return null;
    const { personId } = options;
    return typeof personId === 'string' ? personId : null;
  } catch { return null; }
}

/** 读一条互动事件：type 不是 9 类之一 → null（静默忽略）；坏条目记 problem 返回 null。 */
function readEntry(event, index, problems) {
  let type; let seq; let id; let body; let refs;
  let speaker = null;
  let personId = null;
  try { ({ type, seq, id, body, refs } = event); } catch (cause) { problems.push({ seq, why: whyOf(cause) }); return null; }
  if (typeof type !== 'string' || !TYPE_SET.has(type)) return null;
  if (!Number.isInteger(seq)) { problems.push({ seq, why: 'seq 必须是整数' }); return null; }
  if (!nonEmptyString(id)) { problems.push({ seq, why: 'id 必须是非空字符串' }); return null; }
  const copiedRefs = refs === undefined ? [] : copyStringArray(refs);
  if (copiedRefs === null) { problems.push({ seq, why: 'refs 必须是字符串数组' }); return null; }
  try {
    const { source, audience } = event;
    if (source !== null && typeof source === 'object' && typeof source.kind === 'string') speaker = source.kind;
    personId = personFromParts(audience, source);
  } catch (cause) { problems.push({ seq, why: whyOf(cause) }); return null; }
  return {
    id, seq, type, speaker, personId, body: typeof body === 'string' ? body : '',
    refs: copiedRefs, index,
  };
}

/** 扫事件数组：只收普通对象；稀疏 / 原始值 / 撤销 Proxy 跳过；索引读取抛错进 problems。 */
function readEvents(events, problems) {
  const list = [];
  if (!safeIsArray(events)) return list;
  let length;
  try { length = events.length; } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表长度读取失败：${reasonOf(cause)}` });
    return list;
  }
  if (!Number.isInteger(length) || length < 0) return list;
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: whyOf(cause) }); continue; }
    if (!isPlainObject(event)) continue;
    const entry = readEntry(event, i, problems);
    if (entry !== null) list.push(entry);
  }
  return list;
}

function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}

/** 人员过滤 + 按 seq 升序（同 seq 按输入顺序）。 */
function select(events, options, problems) {
  const filter = readPersonFilter(options);
  const list = readEvents(events, problems)
    .filter((entry) => filter === null || entry.personId === filter)
    .sort(bySeqThenIndex);
  return { filter, list };
}

/** 互动时间线：只留 9 类互动事件，按 seq 升序；items 不带任何分数字段。永不抛。 */
export function interactionTimeline(events, options) {
  const problems = [];
  const { list } = select(events, options, problems);
  const items = list.map(({ id, seq, type, speaker, personId, body, refs }) => ({
    id, seq, type, speaker, personId, body, refs,
  }));
  return { items, problems };
}

/** 关系状态投影：边界 / 破裂与修复 / 是否暂停 / 未解决；无分数、无 edge weight、无亲密度。永不抛。 */
export function relationState(events, options) {
  const problems = [];
  const { filter, list } = select(events, options, problems);
  /** 是否存在某类**更晚**（seq 严格更大）且 refs 含 base.id 的事件；needHer 时只认 source.kind === 'her'。 */
  const later = (type, base, needHer = false) => list.some((e) => e.type === type
    && e.seq > base.seq && e.refs.includes(base.id) && (!needHer || e.speaker === 'her'));
  const boundaries = [];
  const ruptures = [];
  const unresolved = [];
  for (const e of list) {
    if (e.type === 'boundary-set') {
      boundaries.push({ id: e.id, seq: e.seq, acknowledged: later('boundary-acknowledged', e) });
    } else if (e.type === 'rupture-noted') {
      const accepted = later('repair-accepted', e);
      const herProposed = later('repair-proposed', e, true);
      const her = herProposed || later('repair-accepted', e, true);
      const proposed = later('repair-proposed', e);
      const declined = later('repair-declined', e);
      const repair = accepted && her ? 'repaired'
        : accepted ? 'unilateral-accepted'
          : declined ? 'declined'
            : proposed ? (herProposed ? 'proposed-by-her' : 'proposed-by-other')
              : 'open';
      ruptures.push({ id: e.id, seq: e.seq, repair });
      if (repair !== 'repaired') unresolved.push(e.id);
    }
  }
  let paused = false;
  for (const e of list) {
    if (e.type !== 'contact-paused') continue;
    if (!list.some((r) => r.type === 'contact-resumed' && r.seq > e.seq)) { paused = true; break; }
  }
  return { personId: filter, boundaries, ruptures, paused, unresolved, problems };
}

/** 她是否对 ruptureId 表达过修复意愿：her 的 repair-proposed/repair-accepted 且 refs 含 ruptureId。永不抛。 */
export function hasHerRepairExpression(events, ruptureId) {
  if (typeof ruptureId !== 'string' || ruptureId === '') return false;
  if (!safeIsArray(events)) return false;
  let length;
  try { length = events.length; } catch { return false; }
  if (!Number.isInteger(length) || length < 0) return false;
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = events[i]; } catch { continue; }
    if (!isPlainObject(event)) continue;
    try {
      const { type, refs, source } = event;
      if (type !== 'repair-proposed' && type !== 'repair-accepted') continue;
      if (source === null || typeof source !== 'object' || source.kind !== 'her') continue;
      if (copyStringArray(refs)?.includes(ruptureId) === true) return true;
    } catch { /* 条目不完整 → 跳过 */ }
  }
  return false;
}
