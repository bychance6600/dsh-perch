/**
 * 第 4 层 · 补丁 4：情绪呈现（证词 + 时间，不标签）。
 * 在 affectView 之上先按可信 reader 过滤，再输出可见的 then / later / regulation。
 * - 只拼她自己的证词与时间；current 恒 null（当前不推算）；currentLabel 恒 null；
 *   affectTriggersOutreach 恒 false（调度和对外消息不得因情绪记录自动触发）。
 * - 不输出 seq / index / problems / score / mood / duration；不改入参。
 * - 纯函数、永不抛、不碰 fs。
 */
import { affectView } from './affect.js';
import { filterVisible } from './visibility.js';

export const PRESENT_KINDS = Object.freeze(['then', 'later', 'regulation']);
export const CURRENT_LABEL = null;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const readProp = (object, key) => { try { return object[key]; } catch { return undefined; } };

/** reader 合法 = 普通对象 && viewer ∈ owner/guest && instanceId 非空白字符串。 */
function validReader(reader) {
  if (!isPlainObject(reader)) return false;
  const viewer = readProp(reader, 'viewer');
  const instanceId = readProp(reader, 'instanceId');
  return (viewer === 'owner' || viewer === 'guest') && nonEmptyString(instanceId);
}

/** 取 options 的 grants / now（读不动按缺省）；永不抛。 */
function readOptions(options) {
  let grants = [];
  let now = null;
  let deleted = null;
  try {
    if (options !== null && typeof options === 'object') {
      const g = options.grants;
      grants = g === undefined ? [] : g;
      const n = options.now;
      now = n === undefined ? null : n;
      const d = options.deleted;
      deleted = d === undefined ? null : d;
    }
  } catch { grants = []; now = null; deleted = null; }
  return { grants, now, deleted };
}

/** 删除闭包：deleted 事件的 refs 为直接删除集；任一事件的 refs / evidence_refs / counterevidence_refs 命中已删 id
 *  则其 id 也进入闭包（反向依赖传播）；被隐藏的修订事件（revise/revision/judgment-revised）让其被修订目标（refs）
 *  一并失效，避免旧版重新取得现行/行动资格。永不抛。 */
export function deletionClosure(events, seedDeleted) {
  const deleted = new Set();
  try {
    if (seedDeleted !== null && seedDeleted !== undefined && typeof seedDeleted !== 'string' && typeof seedDeleted[Symbol.iterator] === 'function') {
      for (const id of seedDeleted) if (nonEmptyString(id)) deleted.add(id);
    }
    if (!Array.isArray(events)) return deleted;
    const length = events.length;
    for (let i = 0; i < length; i += 1) {
      try {
        const event = events[i];
        if (event === null || typeof event !== 'object' || event.type !== 'deleted') continue;
        const refs = event.refs;
        if (!Array.isArray(refs)) continue;
        for (let j = 0; j < refs.length; j += 1) if (nonEmptyString(refs[j])) deleted.add(refs[j]);
      } catch { /* 坏条目跳过 */ }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < length; i += 1) {
        try {
          const event = events[i];
          if (event === null || typeof event !== 'object') continue;
          const id = event.id;
          // 不可见修订不让旧版重新取得资格：隐藏的 revise 类事件，其被修订目标（refs）一并进入删除闭包。
          if (nonEmptyString(id) && deleted.has(id) && (event.type === 'revise' || event.type === 'revision' || event.type === 'judgment-revised')) {
            const targets = event.refs;
            if (Array.isArray(targets)) {
              for (let j = 0; j < targets.length; j += 1) {
                const target = targets[j];
                if (nonEmptyString(target) && !deleted.has(target)) { deleted.add(target); changed = true; }
              }
            }
          }
          if (!nonEmptyString(id) || deleted.has(id)) continue;
          // 依赖边：refs + evidence_refs + counterevidence_refs，任一命中已删 id 即整条失效并继续向后传播。
          let hit = false;
          for (const field of ['refs', 'evidence_refs', 'counterevidence_refs']) {
            const deps = event[field];
            if (!Array.isArray(deps)) continue;
            for (let j = 0; j < deps.length; j += 1) {
              if (deleted.has(deps[j])) { hit = true; break; }
            }
            if (hit) break;
          }
          if (hit) { deleted.add(id); changed = true; }
        } catch { /* 坏条目跳过 */ }
      }
    }
  } catch { /* 返回已有集合 */ }
  return deleted;
}

const fail = () => ({ ok: false, then: null, later: null, regulation: null, current: null });

/** 与 epochview.currentEpochEvents 同口径，但逐条容错（坏条目/撤销 Proxy 不拖垮整个视图）。永不抛。 */
function currentEpochSlice(events) {
  try {
    let start = -1;
    for (let i = 0; i < events.length; i += 1) {
      try {
        const event = events[i];
        if (event !== null && typeof event === 'object' && !Array.isArray(event) && event.type === 'reset-completed') start = i;
      } catch { /* 坏条目跳过 */ }
    }
    return start < 0 ? events : events.slice(start);
  } catch { return events; }
}

/** 可见事件的非空字符串 id 集合。 */
function visibleIdSet(visible) {
  const set = new Set();
  for (let i = 0; i < visible.length; i += 1) {
    const event = visible[i];
    if (!isPlainObject(event)) continue;
    const id = readProp(event, 'id');
    if (nonEmptyString(id)) set.add(id);
  }
  return set;
}

/** refs 只留「字符串且在可见 id 集合里」的项，保序。 */
function keepRefs(refs, ids) {
  const out = [];
  if (!Array.isArray(refs)) return out;
  try {
    const length = refs.length;
    for (let i = 0; i < length; i += 1) {
      const ref = refs[i];
      if (typeof ref === 'string' && ids.has(ref)) out.push(ref);
    }
  } catch { return []; }
  return out;
}

/**
 * 情绪呈现 `{ ok, then, later, regulation, current }`，失败时除 ok 外全 null，永不抛。
 * 先 filterVisible 再过 affectView，再按输出白名单重出（去 seq/index，refs 只留可见 id）。
 */
export function affectPresentation(events, reader, options = {}) {
  try {
    if (!validReader(reader)) return fail();
    try {
      if (!Array.isArray(events)) return fail();
      const length = events.length;
      for (let i = 0; i < length; i += 1) events[i];
    } catch { return fail(); }
    const { grants, now, deleted } = readOptions(options);
    // 先定当前 epoch 与删除闭包（先于类型裁剪与授权过滤），再过滤可见性。
    let kept;
    try {
      const current = currentEpochSlice(events);
      if (!Array.isArray(current)) return fail();
      const gone = deletionClosure(current, deleted);
      kept = [];
      for (let i = 0; i < current.length; i += 1) {
        const event = current[i];
        let drop = false;
        try {
          if (event !== null && typeof event === 'object') {
            if (event.type === 'deleted') drop = true;
            else if (nonEmptyString(event.id) && gone.has(event.id)) drop = true;
          }
        } catch { /* 属性读不动的坏条目交给 filterVisible 按不可见处理 */ }
        if (!drop) kept.push(event);
      }
    } catch { return fail(); }
    let visible;
    try { visible = filterVisible(reader, kept, { grants, now }); } catch { return fail(); }
    if (!Array.isArray(visible)) return fail();
    const view = affectView(visible);
    if (!isPlainObject(view)) return fail();
    const rawThen = view.then; const rawLater = view.later; const rawRegulation = view.regulation;
    if (!Array.isArray(rawThen) || !Array.isArray(rawLater) || !Array.isArray(rawRegulation)) return fail();
    const ids = visibleIdSet(visible);
    const then = [];
    for (let i = 0; i < rawThen.length; i += 1) {
      const item = rawThen[i];
      then.push({
        id: item.id,
        body: item.body,
        ts: typeof item.ts === 'string' ? item.ts : null,
        certainty: typeof item.certainty === 'string' ? item.certainty : null,
        refs: keepRefs(item.refs, ids),
      });
    }
    const later = [];
    for (let i = 0; i < rawLater.length; i += 1) {
      const item = rawLater[i];
      later.push({
        id: item.id,
        kind: item.kind,
        body: item.body,
        ts: typeof item.ts === 'string' ? item.ts : null,
        target: typeof item.target === 'string' && ids.has(item.target) ? item.target : null,
        refs: keepRefs(item.refs, ids),
      });
    }
    const regulation = [];
    for (let i = 0; i < rawRegulation.length; i += 1) {
      const item = rawRegulation[i];
      regulation.push({
        id: item.id,
        body: item.body,
        voluntary: true,
        refs: keepRefs(item.refs, ids),
      });
    }
    return { ok: true, then, later, regulation, current: null };
  } catch { return fail(); }
}

/**
 * 只拼证词与时间：body 非空字符串；ts 非空字符串 → `body（ts）`；无 ts → `body`。
 * 不追加任何标签或推断；坏输入 → `{ ok:false, text:null }`；永不抛。
 */
export function presentLine(item) {
  try {
    if (!isPlainObject(item)) return { ok: false, text: null };
    const body = item.body;
    if (!nonEmptyString(body)) return { ok: false, text: null };
    const ts = item.ts;
    if (ts === undefined || ts === null) return { ok: true, text: body };
    if (typeof ts !== 'string') return { ok: false, text: null };
    if (nonEmptyString(ts)) return { ok: true, text: `${body}（${ts}）` };
    return { ok: true, text: body };
  } catch { return { ok: false, text: null }; }
}

/** 当前状态标签恒 null（当前不推算 / 不渲染为当前状态）；永不抛。 */
export function currentLabel(presentation) {
  return CURRENT_LABEL;
}

/** 情绪记录不得自动触发调度或对外消息；恒 false；永不抛。 */
export function affectTriggersOutreach(affectRecord) {
  return false;
}
