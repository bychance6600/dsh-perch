/**
 * 第 2 层 · 她是谁渲染契约：把自我陈述渲染成带日期的证词行（不渲染摘要）。
 * 排序：调用方注入 relevance 函数 → 相干度降序，并列 ts 降序 → id 升序；否则 seq 升序（绝不最新优先）。
 * 封顶按 budgetChars 逐行累加（含换行），超出就停，不切半行。
 * 撤回：seq 更大的 her 事件、tags 含 withdraw、refs 含陈述 id → 不进 lines，列进 withdrawn（seq 升序）。
 * 话题门控：被 superseded（显式取代）的旧陈述默认不进 lines；仅当 options.topic 与该陈述 body 有共同 bigram
 *   （visibleStatements 判定）时才出；withdraw 永不渲染（即便 topic 命中）。没有 topic / 非字符串 / 空白按无 topic。
 * 冷启动：过滤（撤回 / 摘要拦截 / 话题门控）后 candidates 为空 → 那句话 + cold true；
 *   否则 cold false（因封顶为空 → text ''、cold false）。
 * 结果无分数 / 无计数；矛盾陈述都留；不改入参、不读时钟、不碰 fs、不调模型；永不抛（budgetChars 非法除外）。
 */
import { selfStatements } from './selfpage.js';
import { statementFade, visibleStatements } from './fade.js';
import { fail } from './errors.js';
import { WITHDRAW_TAG } from './statementtags.js';
export { WITHDRAW_TAG };
const COLD_TEXT = '你还没说过多少关于自己的话。';
const SUMMARY_PATTERN = /你是[^。\n]*的人/;
const UNKNOWN_DATE = '日期不详';

/** 扫出撤回事件里指到的 id 与 seq；坏条目跳过，永不抛。 */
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
        const kind = source === null || source === undefined ? undefined : source.kind;
        if (kind !== 'her') continue;
        const tags = event.tags;
        if (!Array.isArray(tags) || !tags.includes(WITHDRAW_TAG)) continue;
        const refs = event.refs;
        const seq = event.seq;
        if (!Array.isArray(refs) || !Number.isInteger(seq)) continue;
        for (const ref of refs) if (typeof ref === 'string') list.push({ seq, ref });
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 读不动的账本视图当作没有撤回 */ }
  return list;
}

const isWithdrawn = (statement, withdrawals) => withdrawals
  .some((w) => w.ref === statement.id && w.seq > statement.seq);

/** 相干度只由调用方注入；非有限数或调用抛错按 0。 */
function scoreOf(relevance, statement) {
  try {
    const value = relevance(statement);
    return Number.isFinite(value) ? value : 0;
  } catch { return 0; }
}

/** 日期 = ts 字符串前 10 个字符；ts 非字符串 / 太短 → 日期不详。 */
function dateOf(ts) {
  return typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : UNKNOWN_DATE;
}

function lineOf(statement) {
  let line = `- 你说过：「${statement.body}」（${dateOf(statement.ts)}，${statement.id}）`;
  if (statement.status === 'unsure') line += '（当时说没想清楚）';
  else if (statement.status === 'revised') line += `（后来我改了：${statement.revisedBy ?? ''}）`;
  return line;
}

/** fade / visibleStatements 自报的计算失败（problems 里带结构化 failed:true，core-244）。 */
function reportedFailure(problems) {
  return Array.isArray(problems) && problems.some((p) => p !== null && typeof p === 'object' && p.failed === true);
}

/**
 * 话题门控所需的两堆 id：`{ superseded, visible }`；S 为空表示无需门控（返回 { superseded, visible:null }）。
 * 坏输入 → null（无门控，原样渲染）；fade / visibleStatements 自报计算失败（failed:true）→ `{ failed:true, problems }`，
 * 由 renderSelfCore 记进 rendered.problems 并整路不出（渲染侧自报失败不能当成「没有被取代的旧陈述」照常渲染）；永不抛。
 */
function collectGate(events, topic) {
  let superseded;
  let fade;
  try {
    fade = statementFade(events);
  } catch { return null; }
  if (reportedFailure(fade && fade.problems)) {
    return { failed: true, problems: fade.problems.filter((p) => p !== null && typeof p === 'object' && p.failed === true) };
  }
  try {
    const faded = fade !== null && typeof fade === 'object' ? fade.faded : null;
    if (!Array.isArray(faded)) return null;
    superseded = new Set();
    for (let i = 0; i < faded.length; i += 1) {
      let entry;
      try { entry = faded[i]; } catch { continue; }
      if (entry === null || typeof entry !== 'object') continue;
      try {
        if (entry.reason === 'superseded' && typeof entry.id === 'string' && entry.id !== '') superseded.add(entry.id);
      } catch { /* 坏条目跳过 */ }
    }
  } catch { return null; }
  if (superseded.size === 0) return { superseded, visible: null };
  try {
    const vis = visibleStatements(events, { topic });
    if (reportedFailure(vis && vis.problems)) {
      return { failed: true, problems: vis.problems.filter((p) => p !== null && typeof p === 'object' && p.failed === true) };
    }
    const list = vis !== null && typeof vis === 'object' ? vis.visible : null;
    if (!Array.isArray(list)) return null;
    const visible = new Set();
    for (let i = 0; i < list.length; i += 1) {
      let statement;
      try { statement = list[i]; } catch { continue; }
      if (statement === null || typeof statement !== 'object') continue;
      try { if (typeof statement.id === 'string') visible.add(statement.id); } catch { /* 坏条目跳过 */ }
    }
    return { superseded, visible };
  } catch { return null; }
}

/** 渲染核心：在既有 `{ text, lines, cold, withdrawn, problems }` 之外同时产出与 lines 同序的 `entries: [{ id, line }]`。
 *  永不抛，唯一例外是 budgetChars 非法（E_BAD_ARGUMENT）。 */
function renderSelfCore(events, options = {}) {
  let budgetChars = 200;
  let relevance = null;
  let topic = null;
  if (options !== null && (typeof options === 'object' || typeof options === 'function')) {
    try { if (options.budgetChars !== undefined) budgetChars = options.budgetChars; } catch { budgetChars = NaN; }
    try { if (options.relevance !== undefined) relevance = options.relevance; } catch { relevance = null; }
    try { if (options.topic !== undefined) topic = options.topic; } catch { topic = null; }
  }
  if (!Number.isInteger(budgetChars) || budgetChars < 1) {
    fail('E_BAD_ARGUMENT', 'budgetChars 必须是 ≥1 的整数', { context: { budgetChars } });
  }
  if (typeof topic !== 'string' || topic.trim() === '') topic = null;

  const base = selfStatements(events);
  const problems = base.problems.slice();
  const withdrawals = collectWithdrawals(events);
  const gate = collectGate(events, topic);
  const withdrawn = [];
  // core-244：淡出/门控计算自报失败（failed:true）→ 不当成「没有要隐藏的旧陈述」照常渲染，而是带失败标识整路不出。
  // cold 保持 false（这不是「没说过多少自己的话」），text/lines/entries 为空；调用方（selfTestimonyOf）见 failed:true 即 fail-closed。
  if (gate !== null && gate.failed === true) {
    problems.push(...gate.problems);
    for (const statement of base.statements) if (isWithdrawn(statement, withdrawals)) withdrawn.push(statement.id);
    return { text: '', lines: [], entries: [], cold: false, withdrawn, problems };
  }
  const candidates = [];
  for (const statement of base.statements) {
    if (isWithdrawn(statement, withdrawals)) { withdrawn.push(statement.id); continue; }
    if (SUMMARY_PATTERN.test(statement.body)) {
      problems.push({ seq: statement.seq, why: '自我陈述命中摘要句式（你是……的人），只渲染证词不渲染摘要' });
      continue;
    }
    // 被取代的旧陈述默认隐藏；只有 topic 命中（visibleStatements 的 visible 含它）才出。
    if (gate !== null && gate.superseded.has(statement.id)
      && !(gate.visible !== null && gate.visible.has(statement.id))) continue;
    candidates.push(statement);
  }

  if (candidates.length === 0) return { text: COLD_TEXT, lines: [], entries: [], cold: true, withdrawn, problems };

  let ordered = candidates;
  if (typeof relevance === 'function') {
    const scored = candidates.map((statement, order) => ({
      statement, order, score: scoreOf(relevance, statement),
    }));
    scored.sort((a, b) => {
      if (a.score !== b.score) return a.score < b.score ? 1 : -1;
      if (a.statement.ts !== b.statement.ts) return a.statement.ts < b.statement.ts ? 1 : -1;
      if (a.statement.id !== b.statement.id) return a.statement.id < b.statement.id ? -1 : 1;
      return a.order - b.order;
    });
    ordered = scored.map((entry) => entry.statement);
  } else {
    // selfStatements 已按 seq 升序；这里显式再按 seq 升序（稳定排序），绝不按时间倒序。
    ordered = candidates.slice().sort((a, b) => (a.seq === b.seq ? 0 : (a.seq < b.seq ? -1 : 1)));
  }

  const lines = [];
  const entries = [];
  let used = 0;
  for (const statement of ordered) {
    const line = lineOf(statement);
    const cost = lines.length === 0 ? line.length : line.length + 1;
    if (used + cost > budgetChars) break;
    lines.push(line);
    entries.push({ id: statement.id, line });
    used += cost;
  }
  return { text: lines.join('\n'), lines, entries, cold: false, withdrawn, problems };
}

/** 既有公开契约不变：`{ text, lines, cold, withdrawn, problems }` 五个字段（不往里面塞新键）。永不抛，budgetChars 非法除外。 */
export function renderSelfStatements(events, options = {}) {
  const full = renderSelfCore(events, options);
  return { text: full.text, lines: full.lines, cold: full.cold, withdrawn: full.withdrawn, problems: full.problems };
}

/** core-239 结构化证词对应：`entries: [{ id, line }]` 与 lines 同序等长，id 直接来自 statement.id，不从展示文案反解析。
 *  其余字段与 renderSelfStatements 同源同值；永不抛，budgetChars 非法除外。 */
export function renderSelfTestimony(events, options = {}) {
  return renderSelfCore(events, options);
}
