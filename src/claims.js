/**
 * 第 2 层 · 别人的话·三种陈述分类 + 形状识别 + 反单一叙事。
 * 只按保守词面规则分类 / 标形状（优先级 narrative > trait > state），强刺激只按标签计数；不判真伪、不出分。
 * 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / getter 抛错 / 撤销 Proxy 永不抛（仅 window 非法抛 E_BAD_ARGUMENT）。
 */
import { SHAPE_MARKERS } from './others.js';
import { selfStatements } from './selfpage.js';
import { fail } from './errors.js';

export const CLAIM_KINDS = Object.freeze(['state', 'trait', 'narrative']);

const NARRATIVE_EXTRA = Object.freeze(['我总是', '我永远']);
// 「我一直」在 SHAPE_MARKERS 里；这里补「我最近/这阵子/这些天一直」覆盖图纸原例「我最近一直在硬撑」。
const NARRATIVE_RECENT = /我(?:最近|这阵子|这些天)?一直/;
const TRAIT_PATTERN = /我(?:其实|可能|大概)?(?:是|就是)[^。！？!?\n]{1,20}的/;
const STATE_PATTERN = /我(?:现在|这会儿|今天)?(?:很|好|有点|太|挺)?(?:累|困|饿|烦|难过|开心|高兴|害怕|生气|紧张|平静|慌|想哭|不舒服)/;
const SUDDEN_MARKERS = Object.freeze(['突然', '忽然', '一下子', '猛然', '忽然间']);
const REFUSAL_MARKERS = Object.freeze(['你不懂', '你教我的', '别说了', '别再说了', '我不想听', '不用你管']);
const STRONG_STIMULUS_TAG = 'strong-stimulus';
const WITHDRAW_TAG = 'withdraw';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

/** tags 是否含某标签；坏 tags / getter 抛错 → false。永不抛。 */
function hasTag(event, tag) {
  try {
    const tags = event.tags;
    if (!Array.isArray(tags)) return false;
    const { length } = tags;
    for (let i = 0; i < length; i += 1) if (tags[i] === tag) return true;
    return false;
  } catch { return false; }
}

/** 分类 `{ kind, markers }`；非字符串 → 空；只分类不判真伪。永不抛。 */
export function classifyClaim(text) {
  try {
    if (typeof text !== 'string') return { kind: null, markers: [] };
    const markers = [];
    if (SHAPE_MARKERS.some((m) => text.includes(m))
      || NARRATIVE_EXTRA.some((m) => text.includes(m))
      || NARRATIVE_RECENT.test(text)) markers.push('narrative');
    if (TRAIT_PATTERN.test(text)) markers.push('trait');
    if (STATE_PATTERN.test(text)) markers.push('state');
    return { kind: markers.length === 0 ? null : markers[0], markers };
  } catch { return { kind: null, markers: [] }; }
}

/** 形状 `{ generalization, sudden, refusal }`；非字符串 → 三 false；只检词面。永不抛。 */
export function claimShape(text) {
  try {
    if (typeof text !== 'string') return { generalization: false, sudden: false, refusal: false };
    return {
      generalization: SHAPE_MARKERS.some((m) => text.includes(m)),
      sudden: SUDDEN_MARKERS.some((m) => text.includes(m)),
      refusal: REFUSAL_MARKERS.some((m) => text.includes(m)),
    };
  } catch { return { generalization: false, sudden: false, refusal: false }; }
}

function readWindow(options) {
  if (options === undefined || options === null) return 10;
  if (typeof options !== 'object' && typeof options !== 'function') return 10;
  let value;
  try { value = options.window; } catch { fail('E_BAD_ARGUMENT', 'window 必须是 ≥1 的整数'); }
  return value === undefined ? 10 : value;
}

/** 目标 seq 之前最后 window 条普通对象事件里 strong-stimulus 恰好 1 条 → true；window 非法抛 E_BAD_ARGUMENT，其余不抛。 */
export function loneStrongStimulus(events, seq, options = {}) {
  const window = readWindow(options);
  if (!Number.isInteger(window) || window < 1) fail('E_BAD_ARGUMENT', 'window 必须是 ≥1 的整数', { context: { window } });
  try {
    if (!Number.isFinite(seq) || !Array.isArray(events)) return false;
    const candidates = [];
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      if (!isPlainObject(event)) continue;
      let s;
      try { s = event.seq; } catch { continue; }
      if (typeof s !== 'number' || !Number.isFinite(s) || !(s < seq)) continue;
      candidates.push({ event, seq: s, index: i });
    }
    candidates.sort((a, b) => (a.seq === b.seq ? a.index - b.index : (a.seq < b.seq ? -1 : 1)));
    let count = 0;
    for (const { event } of candidates.slice(-window)) {
      if (hasTag(event, STRONG_STIMULUS_TAG)) count += 1;
    }
    return count === 1;
  } catch { return false; }
}

/** 扫出撤回事件指到的 `{ seq, ref }`；坏条目跳过，永不抛。 */
function collectWithdrawals(events) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      if (event === null || typeof event !== 'object') continue;
      try {
        const source = event.source;
        if (source === null || typeof source !== 'object' || source.kind !== 'her') continue;
        if (!hasTag(event, WITHDRAW_TAG)) continue;
        const refs = event.refs;
        const s = event.seq;
        if (!Array.isArray(refs) || !Number.isInteger(s)) continue;
        for (let j = 0; j < refs.length; j += 1) {
          if (typeof refs[j] === 'string') list.push({ seq: s, ref: refs[j] });
        }
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 读不动的视图当作没有撤回 */ }
  return list;
}

const isWithdrawn = (statement, withdrawals) => withdrawals
  .some((w) => w.ref === statement.id && w.seq > statement.seq);

/** 反单一叙事 `{ single, hasSupport, descriptions }`：描述 id 按 seq 升序（同 seq 按 id 升序）、唯一提醒、有无 refs。永不抛。 */
export function narrativeDiversity(events) {
  try {
    const { statements } = selfStatements(events);
    const withdrawals = collectWithdrawals(events);
    const described = [];
    for (const statement of statements) {
      if (isWithdrawn(statement, withdrawals)) continue;
      const { kind } = classifyClaim(statement.body);
      if (kind === 'trait' || kind === 'narrative') described.push(statement);
    }
    described.sort((a, b) => (a.seq === b.seq ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : (a.seq < b.seq ? -1 : 1)));
    return {
      single: described.length === 1,
      hasSupport: described.every((s) => Array.isArray(s.refs) && s.refs.length > 0),
      descriptions: described.map((s) => s.id),
    };
  } catch { return { single: false, hasSupport: false, descriptions: [] }; }
}
