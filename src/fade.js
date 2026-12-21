/**
 * 第 2 层 · 她是谁算法②：陈述淡出当遗忘 + 旧陈述话题门控。
 * - 淡出只由显式事件触发：后面（seq 严格更大）的 her 事件 tags 含 `withdraw` 且 refs 指该 id
 *   → reason 'withdrawn'；否则后面的（任意来源）普通对象事件 tags 含 `superseded` 且 refs 指该 id
 *   → reason 'superseded'；都不满足 → active。不设衰减分、不读时钟。
 * - 旧陈述（faded）默认隐藏；仅当调用方给的 topic 文本与该陈述 body 的 textBigrams 有 ≥1 个相同 bigram
 *   时才可见（「对话真谈到那个话题/那段时间」）。
 * - fadeSummary 只给两类条数（供上层决定冷启动/渲染上限）；不是分、不排名。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏条目/稀疏/getter 抛错/撤销 Proxy 不抛。
 */
import { selfStatements } from './selfpage.js';
import { WITHDRAW_TAG } from './statementtags.js';
import { textBigrams } from './recall.js';

export const SUPERSEDE_TAG = 'superseded';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

/** 扫出后面可用的标记事件：her 的 withdraw、任意来源的 superseded；坏条目跳过，永不抛。 */
function collectMarkers(events) {
  const withdraws = [];
  const supersedes = [];
  try {
    if (!Array.isArray(events)) return { withdraws, supersedes };
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      if (!isPlainObject(event)) continue;
      try {
        const seq = event.seq;
        if (!Number.isInteger(seq)) continue;
        const id = event.id;
        if (!nonEmptyString(id)) continue;
        const tags = event.tags;
        if (!Array.isArray(tags)) continue;
        const wantsWithdraw = tags.includes(WITHDRAW_TAG);
        const wantsSupersede = tags.includes(SUPERSEDE_TAG);
        if (!wantsWithdraw && !wantsSupersede) continue;
        const refs = event.refs;
        if (!Array.isArray(refs)) continue;
        const refCopy = [];
        for (let j = 0; j < refs.length; j += 1) { const ref = refs[j]; if (typeof ref === 'string') refCopy.push(ref); }
        if (wantsWithdraw) {
          const source = event.source;
          const kind = source === null || source === undefined ? undefined : source.kind;
          if (kind === 'her') withdraws.push({ id, seq, refs: refCopy, index: i });
        }
        if (wantsSupersede) supersedes.push({ id, seq, refs: refCopy, index: i });
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 读不动的账本视图当作没有标记事件 */ }
  return { withdraws, supersedes };
}

/** 指回该陈述、seq 严格更大的最早一条（seq 小优先，同 seq 取输入靠前）。 */
function earliest(markers, statement) {
  let best = null;
  for (const marker of markers) {
    if (marker.seq <= statement.seq || !marker.refs.includes(statement.id)) continue;
    if (best === null || marker.seq < best.seq || (marker.seq === best.seq && marker.index < best.index)) best = marker;
  }
  return best;
}

/** 对 statements 逐条分堆：fade 为 null 即 active，否则为 faded 条目。 */
function classify(events, statements) {
  const { withdraws, supersedes } = collectMarkers(events);
  const rows = [];
  for (const statement of statements) {
    let fade = null;
    try {
      const withdrawnBy = earliest(withdraws, statement);
      if (withdrawnBy !== null) fade = { id: statement.id, reason: 'withdrawn', by: withdrawnBy.id };
      else {
        const supersededBy = earliest(supersedes, statement);
        if (supersededBy !== null) fade = { id: statement.id, reason: 'superseded', by: supersededBy.id };
      }
    } catch { fade = null; }
    rows.push({ statement, fade });
  }
  return rows;
}

/** 淡出判定 `{ active:[id...], faded:[{id,reason,by}...], problems }`，永不抛；无分数、无时间。 */
export function statementFade(events) {
  try {
    const base = selfStatements(events);
    const statements = Array.isArray(base.statements) ? base.statements : [];
    const problems = Array.isArray(base.problems) ? base.problems.slice() : [];
    const rows = classify(events, statements);
    const active = [];
    const faded = [];
    for (const { statement, fade } of rows) {
      if (fade === null) active.push(statement.id);
      else faded.push(fade);
    }
    return { active, faded, problems };
  } catch (cause) {
    // core-244 加固：自报计算失败带结构化标识（failed:true + stage），调用方按字段判定，不再依赖 why 的中文文案。
    return { active: [], faded: [], problems: [{ seq: undefined, why: `陈述淡出计算失败：${reasonOf(cause)}`, failed: true, stage: 'fade' }] };
  }
}

function overlapsBody(body, topicBigrams) {
  try {
    for (const bigram of textBigrams(body)) if (topicBigrams.has(bigram)) return true;
    return false;
  } catch { return false; }
}

/**
 * 可见陈述 `{ visible:[statement...], hidden:[id...], problems }`，永不抛：
 * active 恒可见；faded 仅当 topic 非空字符串且与 body 有 ≥1 个相同 bigram 才可见，否则进 hidden。
 * 自 selfStatements 的 statements 顺序（seq 升序），不重排、不生成分数。
 */
export function visibleStatements(events, options = {}) {
  let topic = '';
  try {
    if (options !== null && (typeof options === 'object' || typeof options === 'function')) {
      const raw = options.topic;
      if (typeof raw === 'string') topic = raw;
    }
  } catch { topic = ''; }
  try {
    const base = selfStatements(events);
    const statements = Array.isArray(base.statements) ? base.statements : [];
    const problems = Array.isArray(base.problems) ? base.problems.slice() : [];
    const rows = classify(events, statements);
    const topicBigrams = topic !== '' ? new Set(textBigrams(topic)) : new Set();
    const visible = [];
    const hidden = [];
    for (const { statement, fade } of rows) {
      if (fade === null) { visible.push(statement); continue; }
      if (topicBigrams.size > 0 && overlapsBody(statement.body, topicBigrams)) visible.push(statement);
      else hidden.push(statement.id);
    }
    return { visible, hidden, problems };
  } catch (cause) {
    // core-244 加固：同 statementFade，失败问题带 failed:true / stage:'visibility' 的结构化标识。
    return { visible: [], hidden: [], problems: [{ seq: undefined, why: `陈述可见性计算失败：${reasonOf(cause)}`, failed: true, stage: 'visibility' }] };
  }
}

/** 两类条数 `{ activeCount, fadedCount }`，永不抛；不是分、不排名。 */
export function fadeSummary(events) {
  try {
    const { active, faded } = statementFade(events);
    return { activeCount: active.length, fadedCount: faded.length };
  } catch {
    return { activeCount: 0, fadedCount: 0 };
  }
}
