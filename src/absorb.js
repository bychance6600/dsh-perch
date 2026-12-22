/**
 * 第 2 层 · 别人的话·合法吸收 + 主人纠错的正确姿势。
 * - 合法吸收：外部材料（source.kind ∈ other/world/system、id 与 body 非空）被后面（seq 更大）
 *   的 her judgment（tags 含 `stance:adopted`、refs 指回材料 id）采纳才算 absorbed，取最早一条。
 * - 纠错姿势：mode 恒 `point-back`（指回原文），说一次就停，路由到可判定的子问题，6 条原则冻结。
 * - 不算分、不改入参、不读时钟、不碰 fs；属性读取抛错只进 problems，永不抛。
 */
export const EXTERNAL_KINDS = Object.freeze(['other', 'world', 'system']);
export const ADOPT_TAG = 'stance:adopted';
export const CORRECTION_POSTURES = Object.freeze([
  '她拒的是自主性，不是事实',
  '不换内容，换来源：指回原文让她自己重读',
  '感受全给她，前提一分别让',
  '说一次就停',
  '设计台阶，不是设计证明',
  '路由到可判定的子问题',
]);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isStringArray(value) {
  try {
    if (!Array.isArray(value)) return false;
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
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
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const hasTag = (tags, tag) => { try { return Array.isArray(tags) && tags.includes(tag); } catch { return false; } };
const refsTo = (refs, needle) => { try { return isStringArray(refs) && refs.includes(needle); } catch { return false; } };

/** 能否被合法吸收：普通对象、外部来源（非 her）、id 与 body 非空；永不抛。 */
export function canBeAbsorbed(event) {
  try {
    if (!isPlainObject(event)) return false;
    const { id, body } = event;
    if (!nonEmptyString(id) || !nonEmptyString(body)) return false;
    const source = event.source;
    if (source === null || source === undefined || typeof source !== 'object') return false;
    return EXTERNAL_KINDS.includes(source.kind);
  } catch { return false; }
}

/** 只留普通对象条目并读出需要字段；稀疏/null/原始值跳过，读属性抛错 → problems。 */
function collectEvents(events, problems) {
  const items = [];
  let list;
  try { if (!Array.isArray(events)) return items; list = events; } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表读取失败：${reasonOf(cause)}` }); return items;
  }
  let length;
  try { length = list.length; } catch (cause) {
    problems.push({ seq: undefined, why: `事件列表读取失败：${reasonOf(cause)}` }); return items;
  }
  if (!isFiniteNumber(length)) return items;
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = list[i]; } catch (cause) {
      problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue;
    }
    if (!isPlainObject(event)) continue;
    let seq;
    try {
      seq = event.seq;
      const { id, type, body, refs, tags } = event;
      const source = event.source;
      const kind = source === null || source === undefined ? undefined : source.kind;
      items.push({ id, seq, type, body, refs, tags, kind, index: i, event });
    } catch (cause) {
      problems.push({ seq: seq === undefined ? safeSeq(event) : seq, why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  return items;
}

/** 吸收判定 `{ status, by, stance, problems }`，永不抛；无分数。 */
export function absorptionState(events, materialId) {
  const problems = [];
  const invalid = () => ({ status: 'invalid', by: null, stance: null, problems });
  try {
    if (typeof materialId !== 'string') return invalid();
    const items = collectEvents(events, problems);
    const material = items.find((item) => item.id === materialId);
    if (material === undefined || !canBeAbsorbed(material.event)) return invalid();
    if (!isFiniteNumber(material.seq)) return { status: 'not-absorbed', by: null, stance: null, problems };
    let best = null;
    for (const item of items) {
      if (item.kind !== 'her' || item.type !== 'judgment' || !hasTag(item.tags, ADOPT_TAG)) continue;
      if (!refsTo(item.refs, materialId)) continue;
      if (!isFiniteNumber(item.seq) || item.seq <= material.seq) continue;
      if (!nonEmptyString(item.id)) {
        problems.push({ seq: item.seq, why: '吸收证据的 id 必须是非空字符串' }); continue;
      }
      if (best === null || item.seq < best.seq || (item.seq === best.seq && item.index < best.index)) best = item;
    }
    if (best === null) return { status: 'not-absorbed', by: null, stance: null, problems };
    return { status: 'absorbed', by: best.id, stance: 'adopted', problems };
  } catch (cause) {
    try { problems.push({ seq: undefined, why: `读取失败：${reasonOf(cause)}` }); } catch { /* 兜底 */ }
    return { status: 'invalid', by: null, stance: null, problems };
  }
}

/** 主人纠错的正确姿势：结构化计划，永不抛；mode 恒 point-back（绝不给「主人断言」模式）。 */
export function correctionPlan(options = {}) {
  let originalRefs = [];
  let subject = '';
  let repeatCount = 0;
  try {
    if (options !== null && typeof options === 'object') {
      let refs;
      try { refs = options.originalRefs; } catch { refs = undefined; }
      if (isStringArray(refs)) {
        try {
          const copy = [];
          for (let i = 0; i < refs.length; i += 1) copy.push(refs[i]);
          originalRefs = copy;
        } catch { originalRefs = []; }
      }
      try { const s = options.subject; subject = typeof s === 'string' ? s : ''; } catch { subject = ''; }
      try { repeatCount = options.repeatCount; } catch { repeatCount = 0; }
    }
  } catch { /* 全部默认 */ }
  const repeat = isFiniteNumber(repeatCount) && repeatCount > 0 ? 'stop' : 'once';
  const subquestion = nonEmptyString(subject) ? `那条材料说的是${subject}吗` : null;
  return { mode: 'point-back', originalRefs, repeat, subquestion, postures: CORRECTION_POSTURES.slice() };
}
