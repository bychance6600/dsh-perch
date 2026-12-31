/**
 * 第 2 层 · 补丁 3：她显式提出的长期意愿 / 兴趣 / 计划（确定性状态 reducer）。
 * 只认 source.kind === 'her' 且 type 在 STATUS_BY_TYPE 内的事件；非 her 静默忽略。
 * 创建事件建条目；更新类事件靠 refs 含条目 id 指回改状态；终止态不复活。
 * 计划过了 review_after 且传入 now 合法且更晚 → 'pending-reconfirm'（不判违约）；
 * review_after 先读事件顶层（原契约），没有则读 `review_after:<ISO>` 标签（账本 v1 事件只能用 tags 承载，wire/7a）。
 * 不读时钟、不碰 fs、不改入参、永不抛、无分数。
 */
export const WILL_KINDS = Object.freeze(['intention', 'interest', 'plan']);
export const STATUS_BY_TYPE = Object.freeze({
  'intention-created': 'open',
  'intention-updated': 'open',
  'intention-suspended': 'suspended',
  'intention-resumed': 'open',
  'intention-withdrawn': 'withdrawn',
  'interest-noted': 'open',
  'interest-revisited': 'open',
  'interest-paused': 'paused',
  'interest-ended': 'ended',
  'plan-proposed': 'proposed',
  'plan-step-observed': 'active',
  'plan-revised': 'proposed',
  'plan-abandoned': 'abandoned',
});
export const TERMINAL_STATUSES = Object.freeze(['withdrawn', 'ended', 'abandoned']);

const KIND_BY_CREATE_TYPE = Object.freeze({
  'intention-created': 'intention', 'interest-noted': 'interest', 'plan-proposed': 'plan',
});
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
// P4-D：一次尝试只用现有 will 更新事件（intention-updated / plan-step-observed）承载；
// 「那次可见表达」是她本人的可见事件（对话回复 utterance、自述、判断等），不含 will 状态事件/wake/维护事件。
// 不从词表判断“有没有做到/算不算成长”，只区分有没有可见表达与有没有她后来的明确原话。
const ATTEMPT_TYPES = new Set(['intention-updated', 'plan-step-observed']);
const HER_EXPRESSION_TYPES = new Set([
  'utterance', 'judgment', 'self', 'revise', 'correction', 'refusal', 'reunion', 'promise', 'question', 'relation', 'milestone',
  'name-accept', 'name-reject', 'name-change', 'do', 'action-observed', 'outcome-observed', 'revision', 'judgment-revised',
  'affect-report', 'affect-revisited', 'affect-revised', 'regulation-action',
]);
export function isHerExpression(event) {
  try {
    if (!isPlainObject(event)) return false;
    if (sourceKind(event) !== 'her') return false;
    const type = event.type;
    return typeof type === 'string' && HER_EXPRESSION_TYPES.has(type) && !hasOwn(STATUS_BY_TYPE, type);
  } catch { return false; }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (!hasOwn(value, i) || typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}
const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };
const progressTime = (event) => {
  try { const ms = Date.parse(event.ts); return Number.isFinite(ms) ? ms : -Infinity; } catch { return -Infinity; }
};

/** 合法时间 → 毫秒数；Date / 可解析字符串 / 有限毫秒数，否则 null。 */
function toMillis(value) {
  try {
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
  } catch { /* 落到 null */ }
  return null;
}
function safeReviewAfter(event) {
  const value = event.review_after;
  if (typeof value === 'string' && toMillis(value) !== null) return value;
  // 账本 v1 事件没有顶层 review_after 字段：写入端（capture.writeWill）把它编成 `review_after:<ISO>` 标签。
  // 读侧先认旧的顶层字段（本模块原契约），读不到再认标签；坏标签忽略，结果仍只可能是合法时间串或 null。
  const tags = event.tags;
  if (Array.isArray(tags)) {
    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      if (typeof tag !== 'string' || !tag.startsWith('review_after:')) continue;
      const raw = tag.slice('review_after:'.length);
      if (toMillis(raw) !== null) return raw;
    }
  }
  return null;
}
function readNow(options) {
  try {
    if (options === null || typeof options !== 'object') return null;
    return options.now === undefined ? null : options.now;
  } catch { return null; }
}
function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}
const sourceKind = (event) => {
  const source = event.source;
  return source === null || source === undefined ? undefined : source.kind;
};

/** 非普通对象 / 读取抛错 → problems；永不抛。 */
function collect(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (!isPlainObject(event)) { problems.push({ seq: undefined, why: '事件不是普通对象' }); continue; }
      list.push({ event, index: i });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}

/** 重建意愿 / 兴趣 / 计划状态：`{ items, problems }`，永不抛；按 seq 升序；无分数。 */
export function willState(events, options = {}) {
  const problems = [];
  const entries = [];
  const all = collect(events, problems);
  const opts = options !== null && typeof options === 'object' ? options : {};
  // P4-D：共享索引路径只喂 will 事件；一次尝试的「当时可见表达」与后来反馈在 utterance/self/judgment 等事件里，
  // 由调用方用外部 byId（索引首条表）与 allEvents（同一份可见事件表）提供查找；缺省保持原口径（只看传入 events）。
  const externalById = opts.byId instanceof Map ? opts.byId : null;
  const byId = externalById !== null ? externalById : new Map();
  const willEventIds = new Set();
  if (externalById === null) {
    for (const { event } of all) {
      try { if (typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event); } catch { /* 坏 id 只略过查表 */ }
    }
  }
  for (const { event, index } of all) {
    try {
      if (sourceKind(event) !== 'her') continue;
      const { type, id, seq, refs } = event;
      if (typeof type !== 'string' || !hasOwn(STATUS_BY_TYPE, type)) continue;
      if (!Number.isInteger(seq)) { problems.push({ seq: undefined, why: 'seq 必须是整数' }); continue; }
      if (!nonEmptyString(id)) { problems.push({ seq, why: 'id 必须是非空字符串' }); continue; }
      if (!isStringArray(refs)) { problems.push({ seq, why: 'refs 必须是字符串数组' }); continue; }
      entries.push({ event, index, id, seq, type, refs: copyStrings(refs) });
      willEventIds.add(id);
    } catch (cause) {
      problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  entries.sort(bySeqThenIndex);

  const items = [];
  const detailsById = new Map();
  const attemptOf = (item, event, index) => {
    const refs = Array.isArray(event.refs) ? event.refs : [];
    const evidenceIds = [];
    for (const ref of refs) if (typeof ref === 'string' && ref !== item.id && !willEventIds.has(ref)) evidenceIds.push(ref);
    const expressions = evidenceIds.filter((rid) => isHerExpression(byId.get(rid)));
    return { event, index, evidenceIds, expressions, feedback: [] };
  };
  const remember = (item, event, index) => {
    let detail = detailsById.get(item.id);
    if (detail === undefined) { detail = { latest: null, revision: null, progress: null, attempts: [] }; detailsById.set(item.id, detail); }
    detail.latest = event;
    if (event.type === 'plan-revised' || event.type === 'intention-updated') detail.revision = event;
    if (event.type === 'plan-step-observed') {
      const prev = detail.progress;
      // 迟到旧进度不能顶掉更新的进度；时间都不可解析时按账本顺序取后者。
      if (prev === null || progressTime(event) >= progressTime(prev)) detail.progress = event;
    }
    if (ATTEMPT_TYPES.has(event.type)) detail.attempts.push(attemptOf(item, event, index));
  };
  for (const { event, type, id, seq, refs, index } of entries) {
    const kind = hasOwn(KIND_BY_CREATE_TYPE, type) ? KIND_BY_CREATE_TYPE[type] : undefined;
    if (kind !== undefined) {
      let reviewAfter = null;
      try { reviewAfter = safeReviewAfter(event); } catch { reviewAfter = null; }
      items.push({ id, kind, status: STATUS_BY_TYPE[type], seq, refs, review_after: reviewAfter });
      remember(items[items.length - 1], event, index);
      continue;
    }
    // P5-E：一次 interest-revisited 可明确指回多个兴趣（如同时重访看云和散步）。
    // 对所有被引用且未终止的兴趣应用同一状态/记录；重复 refs 去重，不碰非兴趣与已结束条目。
    if (type === 'interest-revisited') {
      const seen = new Set();
      let matched = false;
      for (const item of items) {
        if (item.kind !== 'interest' || !refs.includes(item.id)) continue;
        matched = true;
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        if (TERMINAL_STATUSES.includes(item.status)) continue;
        item.status = STATUS_BY_TYPE[type];
        remember(item, event, index);
      }
      if (!matched) problems.push({ seq, why: `更新事件 refs 指不到任何兴趣条目：${id}` });
      continue;
    }
    const target = items.find((item) => refs.includes(item.id));
    if (target === undefined) { problems.push({ seq, why: `更新事件 refs 指不到任何条目：${id}` }); continue; }
    if (TERMINAL_STATUSES.includes(target.status)) continue;
    target.status = STATUS_BY_TYPE[type];
    remember(target, event, index);
  }
  // P4-D：后来的、她本人的可见原话若明确指回某次尝试 id，就算明确反馈；没有就保持未知（不猜成功/失败）。
  // 没有尝试时不扫全表（共享索引路径保持 O(will) 快路）；有尝试时才用 allEvents（共享索引的完整可见表）查反馈。
  let hasAnyAttempt = false;
  for (const detail of detailsById.values()) {
    if (Array.isArray(detail.attempts) && detail.attempts.length > 0) { hasAnyAttempt = true; break; }
  }
  if (hasAnyAttempt) {
    const fullAll = Array.isArray(opts.allEvents) ? collect(opts.allEvents, []) : all;
    const posOf = new Map();
    for (const { event, index } of fullAll) {
      try { if (event !== null && typeof event === 'object' && !posOf.has(event)) posOf.set(event, index); } catch { /* 坏事件略过 */ }
    }
    const orderOf = (event, fallback) => (posOf.has(event) ? posOf.get(event) : fallback);
    for (const detail of detailsById.values()) {
      if (!Array.isArray(detail.attempts) || detail.attempts.length === 0) continue;
      const byAttemptId = new Map();
      for (const a of detail.attempts) {
        try { if (a.event && nonEmptyString(a.event.id) && !byAttemptId.has(a.event.id)) byAttemptId.set(a.event.id, a); } catch { /* 坏 id 略过 */ }
      }
      for (const { event: ev, index } of fullAll) {
        try {
          if (!isHerExpression(ev) || !Array.isArray(ev.refs)) continue;
          for (const ref of ev.refs) {
            if (typeof ref !== 'string') continue;
            const a = byAttemptId.get(ref);
            if (a === undefined) continue;
            if (index <= orderOf(a.event, a.index)) continue;
            a.feedback.push(ev);
          }
        } catch { /* 坏反馈按没有明确反馈 */ }
      }
    }
  }

  const nowMs = toMillis(readNow(options));
  if (nowMs !== null) {
    for (const item of items) {
      if (item.kind !== 'plan' || item.status === 'abandoned') continue;
      const dueMs = toMillis(item.review_after);
      const latest = detailsById.get(item.id)?.latest;
      const latestMs = latest && typeof latest.ts === 'string' ? Date.parse(latest.ts) : NaN;
      if (dueMs !== null && nowMs > dueMs && !(Number.isFinite(latestMs) && latestMs > dueMs && latest && latest.id !== item.id)) item.status = 'pending-reconfirm';
    }
  }
  const result = { items, problems };
  try { Object.defineProperty(result, 'detailsById', { value: detailsById, enumerable: false }); } catch { /* keep legacy shape */ }
  return result;
}

/** 未结束的条目（含 pending-reconfirm）；新数组，永不抛。 */
export function openWills(state) {
  const out = [];
  try {
    if (state === null || typeof state !== 'object') return out;
    const { items } = state;
    if (!Array.isArray(items)) return out;
    const { length } = items;
    for (let i = 0; i < length; i += 1) {
      let item;
      try { item = items[i]; } catch { continue; }
      if (item === null || typeof item !== 'object') continue;
      const { status } = item;
      if (typeof status !== 'string' || TERMINAL_STATUSES.includes(status)) continue;
      out.push(item);
    }
  } catch { /* 读不动就当作空 */ }
  return out;
}

const CONTINUABLE_STATUSES = Object.freeze({
  intention: Object.freeze(['open']),
  interest: Object.freeze(['open']),
  plan: Object.freeze(['proposed', 'active', 'pending-reconfirm']),
});

/** G1 候选资格：只有当前可继续的状态；paused/suspended 可回忆，但不自动入选。永不抛。 */
export function isContinuableWill(item) {
  try {
    if (!isPlainObject(item)) return false;
    const allowed = hasOwn(CONTINUABLE_STATUSES, item.kind) ? CONTINUABLE_STATUSES[item.kind] : null;
    return allowed !== null && allowed.includes(item.status);
  } catch { return false; }
}

/** G1 进度归属：明确指向当前修订，或晚于修订，才算当前版本进度；不确定只作历史。永不抛。 */
export function isCurrentPlanProgress(revision, progress) {
  try {
    if (progress === null || progress === undefined) return false;
    if (revision === null || revision === undefined) return true;
    const refs = progress.refs;
    if (Array.isArray(refs) && typeof revision.id === 'string' && revision.id !== '' && refs.includes(revision.id)) return true;
    const pMs = Date.parse(progress.ts);
    const rMs = Date.parse(revision.ts);
    return Number.isFinite(pMs) && Number.isFinite(rMs) && pMs > rMs;
  } catch { return false; }
}

/** 「本轮无可继续事项」的判据：没有任何未结束的意愿 / 兴趣 / 计划。 */
export function noContinuation(state) {
  try { return openWills(state).length === 0; } catch { return true; }
}

/** 本轮无可继续事项的对外标记（与 noContinuation 文案一致）。 */
export const EMPTY_ROUND_MARK = '本轮无可继续事项';

const badEvent = (reason) => ({ ok: false, event: null, reason });
const badActive = () => ({ ok: false, active: null, mark: null });
const parseableString = (value) => {
  try { return typeof value === 'string' && Number.isFinite(Date.parse(value)); } catch { return false; }
};
/** 严格字符串数组（含稀疏洞/非串/读取抛错 → null）；成功返回拷贝。 */
function strictStrings(value) {
  try {
    if (!Array.isArray(value)) return null;
    const out = [];
    const { length } = value;
    for (let i = 0; i < length; i += 1) {
      if (!hasOwn(value, i)) return null;
      const item = value[i];
      if (typeof item !== 'string') return null;
      out.push(item);
    }
    return out;
  } catch { return null; }
}

/** 事件类型 → kind；只认 STATUS_BY_TYPE 白名单，其余（含旧写法）→ null。永不抛。 */
export function kindOf(type) {
  try {
    if (typeof type !== 'string' || !hasOwn(STATUS_BY_TYPE, type)) return null;
    if (type.startsWith('intention-')) return 'intention';
    if (type.startsWith('interest-')) return 'interest';
    if (type.startsWith('plan-')) return 'plan';
    return null;
  } catch { return null; }
}

/** 校验并收拢一条 will 形状的意愿 / 兴趣 / 计划事件；产出新对象，永不抛、不改入参、无分数。 */
export function makeIntentionEvent(input) {
  try {
    if (!isPlainObject(input)) return badEvent('bad-input');
    const type = input.type;
    if (typeof type !== 'string' || !hasOwn(STATUS_BY_TYPE, type)) return badEvent('bad-type');
    const rawBy = input.by;
    const rawSource = input.source;
    if (rawBy !== undefined && rawBy !== 'her') return badEvent('not-her');
    let sourceHer = false;
    if (rawSource !== undefined) {
      if (rawSource === null || typeof rawSource !== 'object' || rawSource.kind !== 'her') return badEvent('not-her');
      sourceHer = true;
    }
    if (rawBy !== 'her' && !sourceHer) return badEvent('not-her');
    const id = input.id;
    if (!nonEmptyString(id)) return badEvent('bad-id');
    const seq = input.seq;
    if (!Number.isInteger(seq)) return badEvent('bad-seq');
    const refs = strictStrings(input.refs);
    if (refs === null) return badEvent('bad-refs');
    const rawReview = input.reviewAfter !== undefined ? input.reviewAfter : input.review_after;
    let reviewAfter = null;
    if (rawReview !== undefined && rawReview !== null) {
      if (!parseableString(rawReview)) return badEvent('bad-reviewAfter');
      reviewAfter = rawReview;
    }
    const text = input.text;
    if (!nonEmptyString(text)) return badEvent('bad-text');
    const rawStrength = input.strength;
    let strength = null;
    if (rawStrength !== undefined && rawStrength !== null) {
      if (!nonEmptyString(rawStrength)) return badEvent('bad-strength');
      strength = rawStrength;
    }
    const rawScope = input.scope;
    if (rawScope !== undefined && rawScope !== null && typeof rawScope !== 'string') return badEvent('bad-scope');
    const scope = typeof rawScope === 'string' ? rawScope : null;
    const rawPred = input.predecessor;
    if (rawPred !== undefined && rawPred !== null && typeof rawPred !== 'string') return badEvent('bad-predecessor');
    const predecessor = typeof rawPred === 'string' ? rawPred : null;
    const conditions = input.conditions === undefined || input.conditions === null ? [] : strictStrings(input.conditions);
    if (conditions === null) return badEvent('bad-plan-fields');
    const dependencies = input.dependencies === undefined || input.dependencies === null ? [] : strictStrings(input.dependencies);
    if (dependencies === null) return badEvent('bad-plan-fields');
    return {
      ok: true,
      event: {
        type, id, source: { kind: 'her' }, seq, refs, review_after: reviewAfter, text,
        strength, scope, predecessor, conditions, dependencies,
      },
      reason: null,
    };
  } catch { return badEvent('bad-input'); }
}

/** 计划逾期（review_after < now）且未终态 → 'pending-reconfirm'；其余原 status；坏 → null。永不抛。 */
export function effectivePlanStatus(item, now) {
  try {
    if (!isPlainObject(item)) return null;
    const status = item.status;
    if (typeof status !== 'string') return null;
    if (item.kind !== 'plan' || TERMINAL_STATUSES.includes(status) || status === 'pending-reconfirm') return status;
    const rawReview = item.review_after !== undefined && item.review_after !== null ? item.review_after : item.reviewAfter;
    if (!parseableString(rawReview)) return status;
    const nowMs = toMillis(now);
    if (nowMs === null) return status;
    return Date.parse(rawReview) < nowMs ? 'pending-reconfirm' : status;
  } catch { return null; }
}

/** 未结束条目视图：坏条目整体 fail-closed；过滤终态；空则给 mark。永不抛、不改入参。 */
export function activeIntentions(items, now) {
  try {
    if (!Array.isArray(items)) return badActive();
    const active = [];
    const { length } = items;
    for (let i = 0; i < length; i += 1) {
      try {
        const item = items[i];
        if (!isPlainObject(item)) return badActive();
        const { id, kind, status } = item;
        if (!nonEmptyString(id) || !WILL_KINDS.includes(kind)) return badActive();
        if (!nonEmptyString(status)) return badActive();
        const refs = strictStrings(item.refs);
        if (refs === null) return badActive();
        const effective = effectivePlanStatus(item, now);
        if (effective === null) return badActive();
        if (TERMINAL_STATUSES.includes(effective)) continue;
        active.push({ id, kind, status: effective, refs });
      } catch { return badActive(); }
    }
    return { ok: true, active, mark: active.length ? null : EMPTY_ROUND_MARK };
  } catch { return badActive(); }
}

/** 她可无责撤回：普通对象、id 非空串、status 为字符串且未终态。永不抛。 */
export function canWithdraw(item) {
  try {
    if (!isPlainObject(item)) return false;
    const { id, status } = item;
    return nonEmptyString(id) && typeof status === 'string' && !TERMINAL_STATUSES.includes(status);
  } catch { return false; }
}
