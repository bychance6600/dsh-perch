/**
 * 第 3 层 · 可见性与变化即清：这条事件/这条边谁能看 + 未授权字段清理 +
 * epoch（viewer + instanceId + 排序后的默认范围）变了就清空、旧 epoch 迟到结果丢弃。
 * - scope 一律走 acl.scopeOf，阅读范围一律走 authority.effectiveScopes / defaultScopesFor（不重写规则、不把 owner 当所有 scope）。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏输入 / 稀疏数组 / getter 抛错 / 撤销 Proxy 永不抛；无分数键。
 */
import { scopeOf } from './acl.js';
import { effectiveScopes, defaultScopesFor } from './authority.js';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

const hasOwn = (object, key) => {
  try { return Object.prototype.hasOwnProperty.call(object, key); } catch { return false; }
};

/** B3 offer 隔离：growth-review-offer 只是系统提醒状态，不是她的话/判断/证据，
 *  除 review scheduler 与成本统计显式要求外，任何 owner 可读的内容面都不得看到它。 */
const OFFER_TYPE = 'growth-review-offer';
function isOfferLike(event) {
  try { return isPlainObject(event) && event.type === OFFER_TYPE; } catch { return false; }
}

/** 从未授权字段清理名单：原始序号 / 内部原因码 / 异常细节 / 别名。 */
const STRIP_KEYS = ['seq', 'reason', 'why', 'problems', 'code', 'stack', 'cause', 'details', 'aliases', 'alias'];

/** 取 options 的 grants / now（读不动按缺省）；永不抛。 */
function readOptions(options) {
  let grants = [];
  let now = null;
  try {
    if (options !== null && typeof options === 'object') {
      const g = options.grants;
      grants = g === undefined ? [] : g;
      const n = options.now;
      now = n === undefined ? null : n;
    }
  } catch { /* 坏 options → 按缺省 */ }
  return { grants, now };
}

/** 阅读者能否看这条事件：scope = scopeOf(event.audience) 在 effectiveScopes 里。永不抛。 */
export function eventVisible(reader, event, options = {}) {
  try {
    let opts;
    try { opts = readOptions(options); } catch { opts = { grants: [], now: null }; }
    const scopes = effectiveScopes(reader, opts.grants, { now: opts.now });
    const scope = scopeOf(event?.audience);
    if (scope === null) return false;
    if (!Array.isArray(scopes)) return false;
    if (scopes.includes(scope)) return true;
    // D-2026-12-26-026（owner 选 A）：主人 DSH 里允许看见主人自己在私聊/群聊里说的原话；不放宽其他人的消息。
    if (reader && reader.viewer === 'owner' && event && event.source && event.source.kind === 'owner') return true;
    return false;
  } catch { return false; }
}

/** 按阅读者过滤事件：新数组、保序、只留可见事件；坏 events → []；不改入参。
 *  B3：默认剔除 growth-review-offer（仅 review scheduler 以 options.includeOffers === true 读取 offer 状态）；永不抛。 */
export function filterVisible(reader, events, options = {}) {
  try {
    if (!Array.isArray(events)) return [];
    let includeOffers = false;
    try { includeOffers = options !== null && typeof options === 'object' && options.includeOffers === true; } catch { includeOffers = false; }
    const out = [];
    const length = events.length;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      if (includeOffers !== true && isOfferLike(event)) continue;
      if (eventVisible(reader, event, options)) out.push(event);
    }
    return out;
  } catch { return []; }
}

/** 把 visibleIds 读成字符串集合；非数组 / 读不动 → 空集。永不抛。 */
function visibleSetOf(visibleIds) {
  const set = new Set();
  try {
    if (!Array.isArray(visibleIds)) return set;
    const length = visibleIds.length;
    for (let i = 0; i < length; i += 1) {
      const id = visibleIds[i];
      if (typeof id === 'string') set.add(id);
    }
  } catch { set.clear(); }
  return set;
}

/** 浅拷贝普通对象本身的可枚举字符串键；读不动 → null。永不抛。 */
function shallowCopyPlain(item) {
  try {
    const copy = {};
    const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const value = item[key];
      Object.defineProperty(copy, key, { value, enumerable: true, writable: true, configurable: true });
    }
    return copy;
  } catch { return null; }
}

/**
 * 清理未授权字段：非普通对象 → null；浅拷贝后删 seq/reason/why/problems/code/stack/cause/details/aliases/alias；
 * 原 refs 为数组 → 只留「字符串且在 visibleIds 里」（保序拷贝，visibleIds 非数组视为空集）；
 * 原 refs 非数组 → 原样保留；不改入参。永不抛。
 */
export function sanitizeItem(item, visibleIds) {
  try {
    if (!isPlainObject(item)) return null;
    const copy = shallowCopyPlain(item);
    if (copy === null) return null;
    for (let i = 0; i < STRIP_KEYS.length; i += 1) {
      try { delete copy[STRIP_KEYS[i]]; } catch { /* 删不动不抛 */ }
    }
    const refs = copy.refs;
    if (Array.isArray(refs)) {
      const allowed = visibleSetOf(visibleIds);
      const out = [];
      const length = refs.length;
      for (let i = 0; i < length; i += 1) {
        const ref = refs[i];
        if (typeof ref === 'string' && allowed.has(ref)) out.push(ref);
      }
      Object.defineProperty(copy, 'refs', { value: out, enumerable: true, writable: true, configurable: true });
    }
    return copy;
  } catch { return null; }
}

/**
 * 视图 epoch：合法 reader（viewer ∈ owner/guest，instanceId 非空字符串）→
 * `${viewer}:${instanceId}:${defaultScopesFor(viewer) 排序后以 | 连接}`；否则 null。永不抛。
 */
export function epochOf(reader) {
  try {
    if (!isPlainObject(reader)) return null;
    const viewer = reader.viewer;
    const instanceId = reader.instanceId;
    if (viewer !== 'owner' && viewer !== 'guest') return null;
    if (!nonEmptyString(instanceId)) return null;
    const scopes = defaultScopesFor(viewer).slice().sort().join('|');
    return `${viewer}:${instanceId}:${scopes}`;
  } catch { return null; }
}

/** 视图是否要清空：任一不是字符串或两 epoch 不等 → true；相等字符串 → false。永不抛。 */
export function viewCleared(prevEpoch, nextEpoch) {
  try {
    if (typeof prevEpoch !== 'string' || typeof nextEpoch !== 'string') return true;
    return prevEpoch !== nextEpoch;
  } catch { return true; }
}

/** 迟到结果是否可接受：两者都是非空字符串且相等 → true；否则 false。永不抛。 */
export function acceptLate(resultEpoch, currentEpoch) {
  try {
    if (!nonEmptyString(resultEpoch) || !nonEmptyString(currentEpoch)) return false;
    return resultEpoch === currentEpoch;
  } catch { return false; }
}

/**
 * 边的可见性：edge / nodesById 均为普通对象；from、to 两端节点存在且可见；
 * evidenceRefs 缺省或空数组 → 不额外要求；非空字符串数组 → 每个 ref 节点存在且可见；
 * 其余（非数组 / 非字符串项 / 非字符串端点）→ false。永不抛。
 */
export function visibleEdge(edge, nodesById, reader, options = {}) {
  try {
    if (!isPlainObject(edge) || !isPlainObject(nodesById)) return false;
    const from = edge.from;
    const to = edge.to;
    if (typeof from !== 'string' || typeof to !== 'string') return false;
    if (!hasOwn(nodesById, from) || !hasOwn(nodesById, to)) return false;
    if (!eventVisible(reader, nodesById[from], options)) return false;
    if (!eventVisible(reader, nodesById[to], options)) return false;
    const evidenceRefs = edge.evidenceRefs;
    if (evidenceRefs === undefined) return true;
    if (!Array.isArray(evidenceRefs)) return false;
    const length = evidenceRefs.length;
    if (length === 0) return true;
    for (let i = 0; i < length; i += 1) {
      const ref = evidenceRefs[i];
      if (typeof ref !== 'string') return false;
      if (!hasOwn(nodesById, ref)) return false;
      if (!eventVisible(reader, nodesById[ref], options)) return false;
    }
    return true;
  } catch { return false; }
}
