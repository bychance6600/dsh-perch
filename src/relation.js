/**
 * 第 2 层 · 她是谁算法③：关系三样（范围/许可/扛过）+ 手上的东西（承诺/没回的问题）。
 * relationSignals：只认 her + counts + `scope:`/`permit:`/`survived:` 标签（值 trim 后非空），personId 取
 *   audience.id 或 source.person_id（非字符串 → null）；seq 升序（同 seq 输入顺序、同事件标签顺序）；无分、不去重。
 * openItems：her 的 promise / question，没被后面的（seq 更大）任意来源事件用 refs 指回 + 关闭标签清掉的；seq 升序、无分无计数。
 * relationAudit：{ scope, permit, survived, promises, questions }。
 * 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 只进 problems 或跳过，永不抛。
 */
const COUNTS_TAG = 'counts';
const PROMISE_CLOSE = ['promise-fulfilled', 'promise-dropped'];
const QUESTION_CLOSE = ['question-answered', 'question-dropped'];
const SIGNALS = [['scope', 'scope:'], ['permit', 'permit:'], ['survived', 'survived:']];
const ITEM_KINDS = ['promise', 'question'];

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try { for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false; return true; } catch { return false; }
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
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };
const failed = (problems, event, cause) => problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
const bySeqThenIndex = (a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index);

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

/** 从标签里认出 `scope:` / `permit:` / `survived:` 前缀；值在冒号后（去掉首尾空白）。 */
function signalOf(tag) {
  if (typeof tag !== 'string') return null;
  for (const [kind, prefix] of SIGNALS) if (tag.startsWith(prefix)) return { kind, value: tag.slice(prefix.length).trim() };
  return null;
}

/** 关系三样清单 `{ scope, permit, survived, problems }`，永不抛；按 seq 升序；不带任何分数字段。 */
export function relationSignals(events) {
  const problems = [];
  const collected = { scope: [], permit: [], survived: [] };
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const source = event.source;
      const kind = source === null || source === undefined ? undefined : source.kind;
      if (kind !== 'her') continue;
      const tags = event.tags;
      if (!Array.isArray(tags) || !tags.includes(COUNTS_TAG)) continue;
      const signals = [];
      let badValue = false;
      for (const tag of tags) {
        const signal = signalOf(tag);
        if (signal === null) continue;
        if (signal.value === '') { badValue = true; continue; }
        signals.push(signal);
      }
      if (signals.length === 0 && !badValue) continue;
      const { id, seq } = event;
      if (!Number.isInteger(seq) || !nonEmptyString(id)) {
        problems.push({ seq, why: '关系信号事件不完整：需要整数 seq 与非空字符串 id' });
        continue;
      }
      if (badValue) problems.push({ seq, why: '关系信号标签的值必须非空：scope:/permit:/survived: 冒号后需要 trim 后非空的文本' });
      if (signals.length === 0) continue;
      const audience = event.audience;
      const raw = audience !== null && typeof audience === 'object' && audience.kind === 'person'
        ? audience.id : (source.person_id ?? null);
      const personId = typeof raw === 'string' ? raw : null;
      for (let pos = 0; pos < signals.length; pos += 1) {
        const { kind: which, value } = signals[pos];
        collected[which].push({ id, seq, personId, value, index, pos });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  const out = {};
  for (const [which] of SIGNALS) {
    collected[which].sort((a, b) => bySeqThenIndex(a, b) || (a.pos - b.pos));
    out[which] = collected[which].map(({ index, pos, ...rest }) => rest);
  }
  return { scope: out.scope, permit: out.permit, survived: out.survived, problems };
}

const noteCloser = (map, id, seq) => { const current = map.get(id); if (current === undefined || seq > current) map.set(id, seq); };
const isClosed = (map, item) => { const lastSeq = map.get(item.id); return lastSeq !== undefined && lastSeq > item.seq; };

/** 手上的东西 `{ promises, questions, problems }`，永不抛；按 seq 升序；无分、无计数。 */
export function openItems(events) {
  const problems = [];
  const candidates = { promise: [], question: [] };
  const closers = { promise: new Map(), question: new Map() };
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const tags = event.tags;
      const closesPromise = hasTag(tags, PROMISE_CLOSE[0]) || hasTag(tags, PROMISE_CLOSE[1]);
      const closesQuestion = hasTag(tags, QUESTION_CLOSE[0]) || hasTag(tags, QUESTION_CLOSE[1]);
      if (closesPromise || closesQuestion) {
        const { seq, refs } = event;
        if (!Number.isInteger(seq) || !isStringArray(refs)) {
          problems.push({ seq, why: '关闭标记事件不完整：需要整数 seq 与字符串数组 refs' });
        } else {
          for (const ref of refs) {
            if (closesPromise) noteCloser(closers.promise, ref, seq);
            if (closesQuestion) noteCloser(closers.question, ref, seq);
          }
        }
      }
      if (sourceKind(event) !== 'her') continue;
      for (const which of ITEM_KINDS) {
        if (!hasTag(tags, which)) continue;
        const { id, seq, ts, body, refs } = event;
        const why = !Number.isInteger(seq) ? 'seq 必须是整数'
          : !nonEmptyString(id) ? 'id 必须是非空字符串'
            : typeof ts !== 'string' ? 'ts 必须是字符串'
              : !nonEmptyString(body) ? `${which} 的 body 必须是非空字符串`
                : refs !== undefined && !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
        if (why !== null) { problems.push({ seq, why }); continue; }
        candidates[which].push({ id, seq, ts, body, refs: refs === undefined ? [] : copyStrings(refs), index });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  const keep = (which) => {
    candidates[which].sort(bySeqThenIndex);
    return candidates[which].filter((item) => !isClosed(closers[which], item)).map(({ index, ...rest }) => rest);
  };
  return { promises: keep('promise'), questions: keep('question'), problems };
}

/** 关系一页：三样 + 手上的东西，五个清单，无分、无任何汇总计数。 */
export function relationAudit(events) {
  const signals = relationSignals(events);
  const items = openItems(events);
  return {
    scope: signals.scope, permit: signals.permit, survived: signals.survived,
    promises: items.promises, questions: items.questions,
  };
}
