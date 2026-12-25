/**
 * 第 2 层 · 记忆图谱·语义层：只读总览 + 复用口径（界面归第 7 层）。
 * - 把账本里已有的口径拼成只读视图：总览 / 她是谁三清单 / 印象 / 认得的人 / 别名 / 改口链；
 * - self / impressions / people / aliases 原样复用 selfpage.js / impression.js / indexing.js，不另算一套；
 * - 不出分（无 score/weight/confidence/rank）、不写盘、不读时钟、不改入参；坏条目 / 撤销 Proxy 永不抛。
 */
import { selfPage, selfStatements, boundaries, milestones } from './selfpage.js';
import { impressions, peopleKnown } from './impression.js';
import { aliasTable } from './indexing.js';
import { isDiary } from './capture.js';

/** 入口排除日记（不参与派生）：保序、不改入参、不抛；坏条目照旧交给下游记 problems。 */
function withoutDiary(events) {
  try {
    if (!Array.isArray(events)) return events;
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      let diary = false;
      try { diary = isDiary(event); } catch { diary = false; }
      if (!diary) out.push(event);
    }
    return out;
  } catch { return events; }
}

/** B3 offer 隔离：growth-review-offer 只是系统提醒状态，不是她的话/判断/证据；图谱总览与计数不得含它。永不抛。 */
function withoutOfferEvents(events) {
  try {
    if (!Array.isArray(events)) return [];
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const e = events[i];
      if (e !== null && typeof e === 'object' && e.type === 'growth-review-offer') continue;
      out.push(e);
    }
    return out;
  } catch { return []; }
}

const ACTIONS = ['say', 'see', 'think', 'do'];

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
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

/** 有效 ts：字符串且 Date.parse 非 NaN → 毫秒数；否则 undefined。 */
function tsMs(ts) {
  if (typeof ts !== 'string') return undefined;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? undefined : ms;
}

/** 子口径调用保护：永不抛；失败记一条 from 问题并返回兜底值。 */
function safeCall(from, fallback, problems, fn) {
  try { return fn(); } catch (cause) {
    problems.push({ from, why: `子口径调用失败：${reasonOf(cause)}` });
    return fallback;
  }
}

/** 把子口径的 problems 逐条带上 from 标记（只收普通对象条目）。 */
function pushFrom(target, from, list) {
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    if (p !== null && typeof p === 'object') target.push({ ...p, from });
  }
}

const emptyOverview = () => ({
  events: 0, firstTs: null, lastTs: null, byAction: { say: 0, see: 0, think: 0, do: 0 }, noAction: 0,
});

/**
 * 总览 + 改口链原料。overview 只统计「普通对象且 seq 为整数」的事件；
 * byAction/noAction 与 events 同一集合；firstTs/lastTs 按 Date.parse 取最小/最大（平局留先出现的）。
 */
function scan(events, problems) {
  const byAction = { say: 0, see: 0, think: 0, do: 0 };
  let count = 0;
  let noAction = 0;
  let firstTs = null;
  let lastTs = null;
  let firstMs = Infinity;
  let lastMs = -Infinity;
  const revises = [];
  let length = 0;
  try { length = events.length; } catch (cause) {
    problems.push({ from: 'graph', why: `事件列表读取失败：${reasonOf(cause)}` });
    return { overview: emptyOverview(), revises };
  }
  for (let i = 0; i < length; i += 1) {
    let event;
    try { event = events[i]; } catch (cause) {
      problems.push({ from: 'graph', why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    if (!isPlainObject(event)) continue;
    let seq;
    try { seq = event.seq; } catch (cause) {
      problems.push({ from: 'graph', why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    if (!Number.isInteger(seq)) continue;
    count += 1;
    try {
      const action = event.action;
      if (ACTIONS.includes(action)) byAction[action] += 1;
      else noAction += 1;
    } catch (cause) {
      noAction += 1;
      problems.push({ from: 'graph', seq, why: `事件属性读取失败：${reasonOf(cause)}` });
    }
    try {
      const ts = event.ts;
      const ms = tsMs(ts);
      if (ms !== undefined) {
        if (ms < firstMs) { firstMs = ms; firstTs = ts; }
        if (ms > lastMs) { lastMs = ms; lastTs = ts; }
      }
    } catch (cause) {
      problems.push({ from: 'graph', seq, why: `事件属性读取失败：${reasonOf(cause)}` });
    }
    try {
      if (event.type === 'revise') {
        const id = event.id;
        const refs = event.refs;
        if (typeof id === 'string' && id.trim() !== '' && Array.isArray(refs)) revises.push({ seq, id, refs, index: i });
      }
    } catch (cause) {
      problems.push({ from: 'graph', seq, why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  revises.sort((a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index));
  return { overview: { events: count, firstTs, lastTs, byAction, noAction }, revises };
}

/** revise 的 refs → { from: ref, to: revise.id }：按 seq 升序、refs 数组顺序；非字符串 ref 跳过。 */
function linksOf(revises, problems) {
  const links = [];
  for (const rev of revises) {
    let len = 0;
    try { len = rev.refs.length; } catch (cause) {
      problems.push({ from: 'graph', seq: rev.seq, why: `事件属性读取失败：${reasonOf(cause)}` });
      continue;
    }
    for (let j = 0; j < len; j += 1) {
      let ref;
      try { ref = rev.refs[j]; } catch (cause) {
        problems.push({ from: 'graph', seq: rev.seq, why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      if (typeof ref === 'string') links.push({ from: ref, to: rev.id });
    }
  }
  return links;
}

/**
 * 记忆图谱语义层视图；永不抛、纯函数、只读，不改入参、不碰 fs、不读时钟。
 * self/impressions/people/aliases 原样取既有模块结果；problems 每条带 from 来源标记。
 */
export function graphView(events) {
  let isArr = false;
  try { isArr = Array.isArray(events); } catch { isArr = false; }
  if (!isArr) {
    return {
      overview: emptyOverview(),
      self: { statements: [], boundaries: [], milestones: [] },
      impressions: [],
      people: [],
      aliases: {},
      revisionLinks: [],
      problems: [{ from: 'graph', why: 'events 不是数组' }],
    };
  }
  const problems = [];
  // B3：growth-review-offer 只是系统提醒状态，不是她的话/判断/证据；图谱总览与计数不得含它。
  const scoped = withoutOfferEvents(withoutDiary(events));
  const { overview, revises } = scan(scoped, problems);
  const revisionLinks = linksOf(revises, problems);
  const self = safeCall('self', { statements: [], boundaries: [], milestones: [] }, problems, () => selfPage(scoped));
  // selfPage 只给三个清单、不暴露 problems；这里用同一输入取三个子口径的 problems（纯函数，同值）。
  const selfProblems = [
    ...safeCall('self', [], problems, () => selfStatements(scoped).problems),
    ...safeCall('self', [], problems, () => boundaries(scoped).problems),
    ...safeCall('self', [], problems, () => milestones(scoped).problems),
  ];
  const imp = safeCall('impressions', { items: [], problems: [] }, problems, () => impressions(scoped));
  const ppl = safeCall('people', { people: [], problems: [] }, problems, () => peopleKnown(scoped));
  const ali = safeCall('aliases', { aliases: {}, problems: [] }, problems, () => aliasTable(scoped));
  const merged = [];
  pushFrom(merged, 'self', selfProblems);
  pushFrom(merged, 'impressions', imp.problems);
  pushFrom(merged, 'people', ppl.problems);
  pushFrom(merged, 'aliases', ali.problems);
  return {
    overview,
    self,
    impressions: imp.items,
    people: ppl.people,
    aliases: ali.aliases,
    revisionLinks,
    problems: [...problems, ...merged],
  };
}
