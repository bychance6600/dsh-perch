/**
 * 第 2 层 · 她是谁算法②：定型度三样（只说证据，不出分、不用阈值）。
 * - statementAges(events, now)：复用 selfStatements 口径，ageDays = floor((now - ts) / 一天)；
 *   ts 不能解析 → null、算出来为负 → 0；now 只认 ISO 字符串 / Date / 有限毫秒数，否则 E_BAD_ARGUMENT；
 *   只给 ageDays，不给任何置信分 / 权重。
 * - ruleGates(events)：her 的 refusal 且后面（seq 更大）没有 revise 的 refs 指向它 → refusal-kept；不汇总、无阈值。
 * - revisionHistory(events)：revise 的 refs → 旧自我陈述 body（找不到 null）；按 seq 升序、同 seq 按 refs 顺序；不裁决。
 * 纯函数：不读时钟、不碰 fs、不改入参；除 now 非法外永不抛，属性读取抛错只进 problems。
 */
import { selfStatements } from './selfpage.js';
import { fail } from './errors.js';

const DAY_MS = 86400000;
const VERDICTS = new Set(['confirmed', 'refined', 'refuted']);
const HISTORY_TYPES = new Set(['revise', 'revision', 'judgment-revised']);
function verdictOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (typeof tag === 'string' && VERDICTS.has(tag)) return tag;
  }
  return null;
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
function isStringArray(v) {
  if (!Array.isArray(v)) return false;
  try { for (let i = 0; i < v.length; i += 1) if (typeof v[i] !== 'string') return false; return true; } catch { return false; }
}
function copyStrings(v) { const out = []; for (let i = 0; i < v.length; i += 1) out.push(v[i]); return out; }
function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
function failed(problems, event, cause) {
  let seq; try { seq = event.seq; } catch { seq = undefined; }
  problems.push({ seq, why: `事件属性读取失败：${reasonOf(cause)}` });
}
function bySeqThenIndex(a, b) { return a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index; }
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
function nowMsOf(now) {
  if (now instanceof Date) {
    let ms = NaN;
    try { ms = now.getTime(); } catch { ms = NaN; }
    if (Number.isFinite(ms)) return ms;
  } else if (typeof now === 'number') {
    if (Number.isFinite(now)) return now;
  } else if (typeof now === 'string') {
    const ms = Date.parse(now);
    if (Number.isFinite(ms)) return ms;
  }
  return fail('E_BAD_ARGUMENT', 'now 必须是可解析的 ISO 字符串、Date 或毫秒数');
}

/** 每条自我陈述说了多久 → `{ statements: [{ id, seq, ts, ageDays, status }], problems }`；不出分。 */
export function statementAges(events, now) {
  const nowMs = nowMsOf(now);
  const base = selfStatements(events);
  const statements = base.statements.map(({ id, seq, ts, status }) => {
    const tsMs = Date.parse(ts);
    if (!Number.isFinite(tsMs)) return { id, seq, ts, ageDays: null, status };
    const days = Math.floor((nowMs - tsMs) / DAY_MS);
    return { id, seq, ts, ageDays: days > 0 ? days : 0, status };
  });
  return { statements, problems: [...base.problems] };
}

/** 事件规则闸 → `{ gates: [{ rule, seq, id, personId }], problems }`；只有证据列表，不汇总、无阈值。 */
export function ruleGates(events) {
  const problems = [];
  const revises = [];
  const normative = [];
  const refusals = [];
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const type = event.type;
      if (type === 'revise') {
        const { id, seq, refs, tags } = event;
        if (!Number.isInteger(seq) || !nonEmptyString(id) || !isStringArray(refs)) {
          problems.push({ seq, why: 'revise 事件不完整：需要整数 seq、非空字符串 id 与字符串数组 refs' });
        } else {
          // G3：拒绝闸只认她本人的改口；主人/系统的 revise 不能解除她的拒绝。
          const src = event.source;
          const srcKind = src === null || src === undefined ? undefined : src.kind;
          if (srcKind !== undefined && srcKind !== 'her') continue;
          const verdict = verdictOf(tags);
          if (verdict !== null) normative.push({ id, seq, refs: copyStrings(refs), verdict, index });
          else revises.push({ id, seq, refs: copyStrings(refs), index });
        }
        continue;
      }
      if (type !== 'refusal') continue;
      const source = event.source;
      const kind = source === null || source === undefined ? undefined : source.kind;
      if (kind !== 'her') continue;
      const { id, seq } = event;
      if (!Number.isInteger(seq) || !nonEmptyString(id)) {
        problems.push({ seq, why: 'refusal 事件不完整：需要整数 seq 与非空字符串 id' });
        continue;
      }
      const audience = event.audience;
      const raw = audience !== null && typeof audience === 'object' && audience.kind === 'person'
        ? audience.id : (source.person_id ?? null);
      refusals.push({ id, seq, personId: typeof raw === 'string' ? raw : null, index });
    } catch (cause) { failed(problems, event, cause); }
  }
  const gates = [];
  for (const refusal of refusals) {
    // 规范修订优先：最新 verdict 决定拒绝是否仍现行（refuted 撤回；confirmed/refined 仍守着，refined 正文由自述/边界清单消费）。
    // 没有规范修订时，旧式无 verdict 的 revise 保持兼容的「撤回」语义；revision/judgment-revised 只进历史。
    let normBest = null;
    for (const rev of normative) {
      if (rev.seq <= refusal.seq || !rev.refs.includes(refusal.id)) continue;
      if (normBest === null || rev.seq > normBest.seq || (rev.seq === normBest.seq && rev.index > normBest.index)) normBest = rev;
    }
    let withdrawn;
    if (normBest !== null) withdrawn = normBest.verdict === 'refuted';
    else withdrawn = revises.some((rev) => rev.seq > refusal.seq && rev.refs.includes(refusal.id));
    if (!withdrawn) gates.push({ rule: 'refusal-kept', seq: refusal.seq, id: refusal.id, personId: refusal.personId, index: refusal.index });
  }
  gates.sort(bySeqThenIndex);
  return { gates: gates.map(({ index, ...rest }) => rest), problems };
}

/** 改口记录 → `{ entries: [{ fromId, fromBody, toId, toBody, seq }], problems }`；只列证据，不判谁对。 */
export function revisionHistory(events) {
  const problems = [];
  const lookup = new Map();
  // 历史改口要拿旧说法的原文：refined 现行项的 body 已是修订正文，旧原话放在 originalBody。
  for (const stmt of selfStatements(events).statements) if (!lookup.has(stmt.id)) lookup.set(stmt.id, stmt.originalBody !== undefined ? stmt.originalBody : stmt.body);
  const collected = [];
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      // 历史轨迹保留规范 revise 与旧式 revision / judgment-revised（旧式不参与现行性）。
      if (!HISTORY_TYPES.has(event.type)) continue;
      const { id, seq, body, refs } = event;
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : !nonEmptyString(body) ? 'revise 的 body 必须是非空字符串'
            : !isStringArray(refs) ? 'revise 必须带字符串数组 refs' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      const fromIds = copyStrings(refs);
      for (let pos = 0; pos < fromIds.length; pos += 1) {
        const fromId = fromIds[pos];
        collected.push({
          fromId, fromBody: lookup.has(fromId) ? lookup.get(fromId) : null,
          toId: id, toBody: body, seq, index, pos,
        });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  collected.sort((a, b) => bySeqThenIndex(a, b) || (a.pos - b.pos));
  return { entries: collected.map(({ index, pos, ...rest }) => rest), problems };
}
