/**
 * 第 6 层 · 补丁 3 意愿 / 兴趣 / 计划记录（core-154）。
 * 纯函数：零依赖、不读时钟、不改入参、无分数、永不抛。
 * 每个条目必须由她显式提出或确认（by/source 为 'her'）；强度只收文字；
 * 状态由确定性 reducer 重建；计划逾期只转为 needs-reconfirm，不判违约；她可无责撤回。
 */

export const EVENT_TYPES = Object.freeze([
  'intention-created', 'intention-updated', 'intention-suspended', 'intention-resumed', 'intention-withdrawn',
  'interest-noted', 'interest-revisited', 'interest-paused', 'interest-ended',
  'plan-proposed', 'step-observed', 'plan-revised', 'plan-abandoned',
]);
export const KINDS = Object.freeze(['intention', 'interest', 'plan']);
export const STATUSES = Object.freeze(['open', 'suspended', 'paused', 'withdrawn', 'ended', 'abandoned', 'needs-reconfirm']);
export const TERMINAL_STATUSES = Object.freeze(['withdrawn', 'ended', 'abandoned']);
export const EMPTY_ROUND_MARK = '本轮无可继续事项';

const CREATION_TYPES = Object.freeze({
  'intention-created': 'intention', 'interest-noted': 'interest', 'plan-proposed': 'plan',
});
const PLAN_TYPES = Object.freeze(['plan-proposed', 'step-observed', 'plan-revised', 'plan-abandoned']);

const isStr = (v) => typeof v === 'string';
const nonEmpty = (v) => typeof v === 'string' && v.length > 0;
const parseable = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function isPlainObject(v) {
  try {
    if (v === null || typeof v !== 'object') return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
}

/** 事件类型 → kind；未知返回 null。永不抛。 */
export function kindOf(type) {
  try {
    if (!isStr(type)) return null;
    if (type.startsWith('intention-')) return 'intention';
    if (type.startsWith('interest-')) return 'interest';
    if (PLAN_TYPES.includes(type)) return 'plan';
    return null;
  } catch { return null; }
}

const badEvent = (reason) => ({ ok: false, event: null, reason });
// 字符串数组；allowEmpty 时 undefined/null → []，否则 undefined/null → 不合法
function strArray(v, allowEmpty) {
  if (v === undefined || v === null) return allowEmpty ? { ok: true, value: [] } : { ok: false };
  if (!Array.isArray(v)) return { ok: false };
  const out = [];
  for (const x of v) {
    if (!isStr(x)) return { ok: false };
    out.push(x);
  }
  return { ok: true, value: out };
}

/** 校验并收拢一条意愿/兴趣/计划事件；返回新对象，不含额外字段。永不抛。 */
export function makeIntentionEvent(input) {
  try {
    if (!isPlainObject(input)) return badEvent('bad-input');
    const type = input.type;
    if (!isStr(type) || !EVENT_TYPES.includes(type)) return badEvent('bad-type');
    if (input.by !== 'her') return badEvent('not-her');
    if (input.source !== undefined && input.source !== 'her') return badEvent('not-her');
    const id = input.id;
    if (!nonEmpty(id)) return badEvent('bad-id');
    const text = input.text;
    if (!nonEmpty(text)) return badEvent('bad-text');
    const rawStrength = input.strength;
    let strength = null;
    if (rawStrength !== undefined && rawStrength !== null) {
      if (!nonEmpty(rawStrength)) return badEvent('bad-strength');
      strength = rawStrength;
    }
    const refs = strArray(input.refs, false);
    if (!refs.ok) return badEvent('bad-refs');
    const rawScope = input.scope;
    if (rawScope !== undefined && rawScope !== null && !isStr(rawScope)) return badEvent('bad-scope');
    const scope = rawScope === undefined || rawScope === null ? null : rawScope;
    const createdAt = input.createdAt;
    if (!parseable(createdAt)) return badEvent('bad-createdAt');
    const rawReview = input.reviewAfter;
    let reviewAfter = null;
    if (rawReview !== undefined && rawReview !== null) {
      if (!parseable(rawReview)) return badEvent('bad-reviewAfter');
      reviewAfter = rawReview;
    }
    const rawPred = input.predecessor;
    if (rawPred !== undefined && rawPred !== null && !isStr(rawPred)) return badEvent('bad-predecessor');
    const predecessor = rawPred === undefined || rawPred === null ? null : rawPred;
    const conditions = strArray(input.conditions, true);
    if (!conditions.ok) return badEvent('bad-plan-fields');
    const dependencies = strArray(input.dependencies, true);
    if (!dependencies.ok) return badEvent('bad-plan-fields');
    return {
      ok: true,
      reason: null,
      event: {
        type, id, by: 'her', text, strength, refs: refs.value, scope, createdAt,
        reviewAfter, predecessor, conditions: conditions.value, dependencies: dependencies.value,
      },
    };
  } catch { return badEvent('bad-input'); }
}

function nextStatus(status, type) {
  switch (type) {
    case 'intention-updated': return status;
    case 'intention-suspended': return (status === 'open' || status === 'suspended') ? 'suspended' : null;
    case 'intention-resumed': return (status === 'open' || status === 'suspended') ? 'open' : null;
    case 'intention-withdrawn': return 'withdrawn';
    case 'interest-revisited': return (status === 'open' || status === 'paused') ? 'open' : null;
    case 'interest-paused': return (status === 'open' || status === 'paused') ? 'paused' : null;
    case 'interest-ended': return 'ended';
    case 'step-observed': return status === 'open' ? 'open' : null;
    case 'plan-revised': return status === 'open' ? 'open' : null;
    case 'plan-abandoned': return 'abandoned';
    default: return null;
  }
}

const badReduce = () => ({ ok: false, items: null, problems: null });
/** 确定性重建条目：按首次创建顺序；坏事件/坏迁移进 problems 跳过。永不抛、不改入参。 */
export function reduceIntentions(events) {
  try {
    if (!Array.isArray(events)) return badReduce();
    const map = new Map();
    const problems = [];
    for (let index = 0; index < events.length; index++) {
      let raw;
      try { raw = events[index]; } catch { return badReduce(); }
      const made = makeIntentionEvent(raw);
      if (!made.ok) { problems.push({ index, why: made.reason }); continue; }
      const ev = made.event;
      const kind = kindOf(ev.type);
      const existing = map.get(ev.id);
      if (CREATION_TYPES[ev.type]) {
        if (existing) {
          problems.push({ index, why: existing.kind !== kind ? 'kind-mismatch' : 'duplicate-create' });
          continue;
        }
        map.set(ev.id, {
          id: ev.id, kind, status: 'open', text: ev.text, strength: ev.strength,
          refs: [...ev.refs], scope: ev.scope, createdAt: ev.createdAt, reviewAfter: ev.reviewAfter,
          predecessor: ev.predecessor, conditions: [...ev.conditions], dependencies: [...ev.dependencies],
        });
        continue;
      }
      if (!existing) { problems.push({ index, why: 'unknown-id' }); continue; }
      if (existing.kind !== kind) { problems.push({ index, why: 'kind-mismatch' }); continue; }
      if (TERMINAL_STATUSES.includes(existing.status)) { problems.push({ index, why: 'terminal' }); continue; }
      const next = nextStatus(existing.status, ev.type);
      if (next === null) { problems.push({ index, why: 'bad-transition' }); continue; }
      map.set(ev.id, {
        id: existing.id, kind: existing.kind, status: next, text: ev.text, strength: ev.strength,
        refs: [...ev.refs], scope: ev.scope, createdAt: existing.createdAt, reviewAfter: ev.reviewAfter,
        predecessor: ev.predecessor, conditions: [...ev.conditions], dependencies: [...ev.dependencies],
      });
    }
    return { ok: true, items: [...map.values()], problems };
  } catch { return badReduce(); }
}

/** 计划 open 且 reviewAfter 早于 now → needs-reconfirm（不判违约）；其余返回合法 status 或 null。永不抛。 */
export function effectivePlanStatus(item, now) {
  try {
    if (!isPlainObject(item)) return null;
    const status = item.status;
    if (!isStr(status) || !STATUSES.includes(status)) return null;
    if (item.kind === 'plan' && status === 'open' && parseable(item.reviewAfter) && parseable(now)
      && Date.parse(item.reviewAfter) < Date.parse(now)) return 'needs-reconfirm';
    return status;
  } catch { return null; }
}

const badActive = () => ({ ok: false, active: null, mark: null });
/** 未结束条目视图（保留 suspended/paused/needs-reconfirm，过滤终态）；空则给标记。永不抛。 */
export function activeIntentions(items, now) {
  try {
    if (!Array.isArray(items)) return badActive();
    const active = [];
    for (let i = 0; i < items.length; i++) {
      let item;
      try { item = items[i]; } catch { return badActive(); }
      try {
        if (!isPlainObject(item)) return badActive();
        const id = item.id;
        if (!nonEmpty(id)) return badActive();
        const kind = item.kind;
        if (!KINDS.includes(kind)) return badActive();
        const text = item.text;
        if (!isStr(text)) return badActive();
        const status = effectivePlanStatus(item, now);
        if (status === null) return badActive();
        const rawRefs = item.refs;
        if (!Array.isArray(rawRefs) || rawRefs.some((r) => !isStr(r))) return badActive();
        if (TERMINAL_STATUSES.includes(status)) continue;
        active.push({ id, kind, status, refs: [...rawRefs], text });
      } catch { return badActive(); }
    }
    return { ok: true, active, mark: active.length ? null : EMPTY_ROUND_MARK };
  } catch { return badActive(); }
}

/** 她可无责撤回：普通对象、id 非空串、未终态。永不抛。 */
export function canWithdraw(item) {
  try {
    if (!isPlainObject(item)) return false;
    if (!nonEmpty(item.id)) return false;
    return !TERMINAL_STATUSES.includes(item.status);
  } catch { return false; }
}
