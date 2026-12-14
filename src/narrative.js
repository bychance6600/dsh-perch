/**
 * 第 2 层 · 别人的话：叙事层周期性复审（聚合漂移）。
 * 自上次 `narrative-review` 标记事件（普通对象 / 整数 seq / tags 字符串数组含该标签）以来，
 * 她的自我陈述（selfStatements）攒到阈值（默认 20）→ due:true，并列出 trait/narrative 类 id
 * （按 seq 升序、同 id 只一次）。只报「该复审」+ 候选清单：不看单条真伪、不出分、不排名。
 * 纯函数：不改入参、不读时钟、不碰 fs；坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 永不抛。
 */
import { selfStatements } from './selfpage.js';
import { classifyClaim } from './claims.js';

export const REVIEW_TAG = 'narrative-review';
export const DEFAULT_REVIEW_THRESHOLD = 20;

const CHECKLIST = Object.freeze([
  '这些自我陈述是单条说的，还是被很多小话攒出来的',
  '有没有一条能替代全部的故事（单一叙事）',
  '最新的一条是不是对一次糟糕对话的反应',
  '有没有 trait/narrative 类需要按形状（突然/总体化/拒绝输入）复审',
]);

/** 复审清单：4 条，冻结；改它就抛 TypeError。 */
export function reviewChecklist() {
  return CHECKLIST;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

/** tags 必须是字符串数组且含 REVIEW_TAG；坏 tags / getter 抛错 → false。永不抛。 */
function hasReviewTag(tags) {
  try {
    if (!Array.isArray(tags)) return false;
    let hit = false;
    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      if (typeof tag !== 'string') return false;
      if (tag === REVIEW_TAG) hit = true;
    }
    return hit;
  } catch { return false; }
}

/** 复审标记事件里的最大 seq；没有 → null。永不抛。 */
function lastReviewSeqOf(events) {
  let last = null;
  try {
    if (!Array.isArray(events)) return last;
    for (let i = 0; i < events.length; i += 1) {
      let event;
      try { event = events[i]; } catch { continue; }
      if (!isPlainObject(event)) continue;
      try {
        const seq = event.seq;
        if (Number.isInteger(seq) && hasReviewTag(event.tags) && (last === null || seq > last)) last = seq;
      } catch { /* 坏条目的属性读不出来就跳过 */ }
    }
  } catch { /* 读不动的账本视图当作没有标记 */ }
  return last;
}

/** 阈值非正整数 / 读不到 → 默认 20。永不抛。 */
function readThreshold(options) {
  try {
    if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return DEFAULT_REVIEW_THRESHOLD;
    const value = options.threshold;
    return Number.isInteger(value) && value > 0 ? value : DEFAULT_REVIEW_THRESHOLD;
  } catch { return DEFAULT_REVIEW_THRESHOLD; }
}

function emptyState() {
  return {
    lastReviewSeq: null, sinceSeq: 0, total: 0, traitCount: 0, narrativeCount: 0,
    flagged: [], due: false, problems: [],
  };
}

/** 叙事层复审状态 `{ lastReviewSeq, sinceSeq, total, traitCount, narrativeCount, flagged, due, problems }`。永不抛。 */
export function narrativeReviewState(events, options = {}) {
  try {
    const threshold = readThreshold(options);
    const lastReviewSeq = lastReviewSeqOf(events);
    const sinceSeq = lastReviewSeq === null ? 0 : lastReviewSeq;
    const { statements, problems } = selfStatements(events);
    const recent = statements.filter((statement) => lastReviewSeq === null || statement.seq > lastReviewSeq);
    let traitCount = 0;
    let narrativeCount = 0;
    const flagged = [];
    const seen = new Set();
    for (const { id, body } of recent) {
      const { kind } = classifyClaim(body);
      if (kind === 'trait' || kind === 'narrative') {
        if (kind === 'trait') traitCount += 1; else narrativeCount += 1;
        if (!seen.has(id)) { seen.add(id); flagged.push(id); }
      }
    }
    return {
      lastReviewSeq, sinceSeq, total: recent.length, traitCount, narrativeCount, flagged,
      due: recent.length >= threshold,
      problems: problems.map((problem) => ({ ...problem })),
    };
  } catch { return emptyState(); }
}
