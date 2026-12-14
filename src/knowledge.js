/**
 * 第 2 层 · 世界书砍后·「我知道的事」：从账本派生的事实清单 + 事实变更（superseded）。
 * - 候选：普通对象、整数 seq、action==='see'、source.kind ∈ owner|other|world|system（不是 her）、
 *   body 非空字符串；id 非空字符串、ts 字符串、refs 字符串数组（否则进 problems）。
 * - supersededBy：后面的（seq 更大）普通对象事件（任意来源），其 tags 含 `superseded` 且 refs 含该事实 id
 *   → 取最早那条（seq 最小）的 id；没被更新 → null。旧事实不删、不出分。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / getter 抛错 / 撤销 Proxy 永不抛。
 */
export const SUPERSEDE_TAG = 'superseded';
const SOURCE_KINDS = Object.freeze(['owner', 'other', 'world', 'system']);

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

const failed = (problems, event, cause) => problems.push({
  seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}`,
});

/** 收集所有普通对象里带 supersede 标记的事件（任意来源）；坏的静默跳过。 */
function collectSuperseders(plain) {
  const superseders = [];
  for (const { event, index } of plain) {
    try {
      const { id, seq, refs, tags } = event;
      if (!Number.isInteger(seq) || !nonEmptyString(id) || !isStringArray(refs)) continue;
      if (!Array.isArray(tags)) continue;
      let marked = false;
      for (let i = 0; i < tags.length; i += 1) {
        if (tags[i] === SUPERSEDE_TAG) { marked = true; break; }
      }
      if (!marked) continue;
      superseders.push({ id, seq, refs: copyStrings(refs), index });
    } catch { /* supersede 事件读不动 → 不参与标记 */ }
  }
  return superseders;
}

/**
 * 我知道的事 `{ facts, problems }`，永不抛：按 seq 升序（同 seq 按输入顺序），
 * facts 每项恰为 `{ id, seq, ts, body, refs, sourceKind, supersededBy }`，无分数。
 */
export function knowledgeFacts(events) {
  const facts = [];
  const problems = [];
  const plain = plainEvents(events, problems);
  for (const { event, index } of plain) {
    try {
      const { id, seq, action, ts, body, refs } = event;
      if (action !== 'see') continue;
      const kind = sourceKind(event);
      if (!SOURCE_KINDS.includes(kind)) continue;
      if (!Number.isInteger(seq)) continue;
      if (!nonEmptyString(body)) continue;
      const why = !nonEmptyString(id) ? 'id 必须是非空字符串'
        : typeof ts !== 'string' ? 'ts 必须是字符串'
          : !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      facts.push({
        id, seq, ts, body, refs: copyStrings(refs), sourceKind: kind, supersededBy: null, index,
      });
    } catch (cause) { failed(problems, event, cause); }
  }
  facts.sort(bySeqThenIndex);
  const superseders = collectSuperseders(plain);
  for (const fact of facts) {
    let best = null;
    for (const superseder of superseders) {
      if (superseder.seq <= fact.seq || !superseder.refs.includes(fact.id)) continue;
      if (best === null || superseder.seq < best.seq
        || (superseder.seq === best.seq && superseder.index < best.index)) best = superseder;
    }
    if (best !== null) fact.supersededBy = best.id;
  }
  return { facts: facts.map(({ index, ...rest }) => rest), problems };
}

/** 未被更新的事实：knowledgeFacts(events).facts 里 supersededBy === null 的子集，不改形状、不另算。 */
export function activeKnowledge(events) {
  return knowledgeFacts(events).facts.filter((fact) => fact.supersededBy === null);
}
