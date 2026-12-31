/**
 * 第 2 层 · 她是谁算法①：自我陈述清单 + 边界 + 里程碑（只有清单，不出分）。
 * - 自我陈述：普通对象、来源 her、tags 含 `self-statement`、必须带非空字符串数组 refs；
 *   tags 含 `unsure` → status 'unsure'，否则 'stated'；后面（seq 更大）的 `revise` 的 refs 指回陈述 id
 *   → status 'revised' + revisedBy（多条取 seq 最大的 revise），旧陈述照样留着。
 * - 边界：type 'refusal' 且来源 her、body 非空；里程碑：来源 her 且 tags 含 `milestone`、body 非空。
 * - 不扫句式、不算分、不裁决；纯函数：不读时钟、不碰 fs、不改入参；属性读取抛错只进 problems，永不抛。
 */
import { isDiary } from './capture.js';
export const SELF_TAG = 'self-statement';
export const UNSURE_TAG = 'unsure';
const MILESTONE_TAG = 'milestone';
const VERDICTS = new Set(['confirmed', 'refined', 'refuted']);
function verdictOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (typeof tag === 'string' && VERDICTS.has(tag)) return tag;
  }
  return null;
}

/** 入口排除日记（日记不参与派生）；非数组 / 坏条目按原样交给下游；不改入参、保序、不抛。 */
function withoutDiary(events) {
  try {
    if (!Array.isArray(events)) return events;
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const event = events[i];
      let diary = false; try { diary = isDiary(event); } catch { diary = false; }
      if (!diary) out.push(event);
    }
    return out;
  } catch { return events; }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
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
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}

function safeSeq(event) {
  try { return event.seq; } catch { return undefined; }
}

function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}

/** 只留普通对象条目（稀疏数组 / null / 原始值跳过）；索引读取 getter 抛错 → 记一条 problems，永不抛。 */
function plainEvents(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (isPlainObject(event)) list.push({ event, index: i });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}

/** 读来源 kind；null / 原始值视为没有来源（getter 抛错交给外层 try）。 */
function sourceKind(event) {
  const source = event.source;
  return source === null || source === undefined ? undefined : source.kind;
}

const hasTag = (tags, tag) => Array.isArray(tags) && tags.includes(tag);
const failed = (problems, event, cause) => problems.push({
  seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}`,
});

/** 自我陈述清单 `{ statements, problems }`，永不抛；按 seq 升序；不带任何分数字段。 */
export function selfStatements(events) {
  const statements = [];
  const problems = [];
  const revises = [];
  const normative = [];
  for (const { event, index } of plainEvents(withoutDiary(events), problems)) {
    try {
      const { id, seq, type, ts, body, refs, tags } = event;
      const kind = sourceKind(event);
      if (type === 'revise') {
        if (!Number.isInteger(seq) || !nonEmptyString(id) || !isStringArray(refs)) {
          problems.push({ seq, why: 'revise 事件不完整：需要整数 seq、非空字符串 id 与字符串数组 refs' });
        } else {
          // G3：她自己的陈述只认她本人的改口；别人（如主人）的 revise 不能替她收回自述。
          if (sourceKind(event) !== undefined && sourceKind(event) !== 'her') continue;
          const verdict = verdictOf(tags);
          if (verdict !== null) normative.push({ id, seq, refs: copyStrings(refs), index, verdict, body });
          else revises.push({ id, seq, refs: copyStrings(refs), index });
        }
      }
      if (kind !== 'her' || !hasTag(tags, SELF_TAG)) continue;
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : typeof ts !== 'string' ? 'ts 必须是字符串'
            : !nonEmptyString(body) ? '自我陈述的 body 必须是非空字符串'
              : !isStringArray(refs) || refs.length === 0 ? '自我陈述必须带非空 refs（字符串数组）' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      const status = hasTag(tags, UNSURE_TAG) ? 'unsure' : 'stated';
      statements.push({ id, seq, ts, body, refs: copyStrings(refs), status, index });
    } catch (cause) { failed(problems, event, cause); }
  }
  statements.sort(bySeqThenIndex);
  for (const stmt of statements) {
    // 规范修订（type=revise + verdict）优先：confirmed/refined 保留现行（refined 用修订正文），refuted 隐藏；
    // 旧式无 verdict 的 revise 仍按 compatibility 标 revised；revision/judgment-revised 只进历史轨迹。
    let normBest = null;
    let normRefined = null;
    for (const rev of normative) {
      if (rev.seq <= stmt.seq || !rev.refs.includes(stmt.id)) continue;
      if (normBest === null || rev.seq > normBest.seq || (rev.seq === normBest.seq && rev.index > normBest.index)) normBest = rev;
      if (rev.verdict === 'refined' && nonEmptyString(rev.body)
        && (normRefined === null || rev.seq > normRefined.seq || (rev.seq === normRefined.seq && rev.index > normRefined.index))) normRefined = rev;
    }
    if (normBest !== null) {
      stmt.revisedBy = normBest.id;
      if (normBest.verdict === 'refuted') stmt.status = 'refuted';
      else if (normRefined !== null && normRefined.body !== stmt.body) {
        stmt.originalBody = stmt.body;
        stmt.body = normRefined.body;
      }
      continue;
    }
    let best = null;
    for (const rev of revises) {
      if (rev.seq <= stmt.seq || !rev.refs.includes(stmt.id)) continue;
      if (best === null || rev.seq > best.seq || (rev.seq === best.seq && rev.index > best.index)) best = rev;
    }
    if (best !== null) { stmt.status = 'revised'; stmt.revisedBy = best.id; }
  }
  return { statements: statements.map(({ index, ...rest }) => rest), problems };
}

function buildItems(events, candidate, bodyWhy) {
  const items = [];
  const problems = [];
  for (const { event, index } of plainEvents(withoutDiary(events), problems)) {
    try {
      if (!candidate(event)) continue;
      const { id, seq, ts, body, refs } = event;
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : typeof ts !== 'string' ? 'ts 必须是字符串'
            : !nonEmptyString(body) ? bodyWhy
              : refs !== undefined && !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      items.push({ id, seq, ts, body, refs: refs === undefined ? [] : copyStrings(refs), index });
    } catch (cause) { failed(problems, event, cause); }
  }
  items.sort(bySeqThenIndex);
  return { items: items.map(({ index, ...rest }) => rest), problems };
}

function applyRevisions(items, revisions) {
  for (const item of items) {
    let normBest = null;
    let normRefined = null;
    for (const rev of revisions.normative) {
      if (rev.seq <= item.seq || !rev.refs.includes(item.id)) continue;
      if (normBest === null || rev.seq > normBest.seq || (rev.seq === normBest.seq && rev.index > normBest.index)) normBest = rev;
      if (rev.verdict === 'refined' && nonEmptyString(rev.body)
        && (normRefined === null || rev.seq > normRefined.seq || (rev.seq === normRefined.seq && rev.index > normRefined.index))) normRefined = rev;
    }
    if (normBest !== null) {
      item.revisedBy = normBest.id;
      if (normBest.verdict === 'refuted') item.status = 'refuted';
      else if (normRefined !== null && normRefined.body !== item.body) {
        item.originalBody = item.body;
        item.body = normRefined.body;
      }
      continue;
    }
    let best = null;
    for (const rev of revisions.legacy) {
      if (rev.seq <= item.seq || !rev.refs.includes(item.id)) continue;
      if (best === null || rev.seq > best.seq || (rev.seq === best.seq && rev.index > best.index)) best = rev;
    }
    if (best !== null) { item.status = 'revised'; item.revisedBy = best.id; }
  }
}

/** 边界清单：她拒过的事（type 'refusal' 且来源 her、body 非空），按 seq 升序，永不抛。 */
export function boundaries(events) {
  // 一次扫描同时收 refusal 与 revise（规范 verdict / 旧式无 verdict 兼容）；旧类型 revision/judgment-revised 只进历史轨迹。
  const items = [];
  const problems = [];
  const normative = [];
  const legacy = [];
  for (const { event, index } of plainEvents(withoutDiary(events), problems)) {
    try {
      const type = event.type;
      if (type === 'revise') {
        const { id, seq, body, refs, tags } = event;
        if (!Number.isInteger(seq) || !nonEmptyString(id) || !isStringArray(refs)) {
          problems.push({ seq, why: 'revise 事件不完整：需要整数 seq、非空字符串 id 与字符串数组 refs' });
        } else {
          // G3：她的拒绝/边界只由她本人的改口改变；主人或系统的 revise 不能解除她的拒绝。
          if (sourceKind(event) !== undefined && sourceKind(event) !== 'her') continue;
          const verdict = verdictOf(tags);
          if (verdict !== null) normative.push({ id, seq, refs: copyStrings(refs), index, verdict, body });
          else legacy.push({ id, seq, refs: copyStrings(refs), index });
        }
        continue;
      }
      if (!(type === 'refusal' && sourceKind(event) === 'her')) continue;
      const { id, seq, ts, body, refs } = event;
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : typeof ts !== 'string' ? 'ts 必须是字符串'
            : !nonEmptyString(body) ? 'refusal 的 body 必须是非空字符串'
              : refs !== undefined && !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      items.push({ id, seq, ts, body, refs: refs === undefined ? [] : copyStrings(refs), index });
    } catch (cause) { failed(problems, event, cause); }
  }
  items.sort(bySeqThenIndex);
  applyRevisions(items, { normative, legacy });
  return { items: items.map(({ index, ...rest }) => rest), problems };
}

/** 里程碑清单：来源 her 且 tags 含 `milestone`、body 非空，按 seq 升序，永不抛。 */
export function milestones(events) {
  return buildItems(events, (event) => sourceKind(event) === 'her' && hasTag(event.tags, MILESTONE_TAG),
    'milestone 的 body 必须是非空字符串');
}

/** 她是谁的一页：三个清单，不带任何汇总数字 / 分数 / 计数。 */
export function selfPage(events) {
  const scoped = withoutDiary(events);
  const self = selfStatements(scoped);
  const edge = boundaries(scoped);
  const mark = milestones(scoped);
  return { statements: self.statements, boundaries: edge.items, milestones: mark.items };
}
export async function selfPageFull(input = {}) {
  const { buildHerStoryView } = await import('./inheritedview.js');
  return buildHerStoryView(input);
}
