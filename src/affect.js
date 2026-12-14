/**
 * 第 2 层 · 补丁 4：情绪经历与调节（只读三层视图：当时报告 / 后来回看 / 当前不推算）。
 * 情绪记录是她对经历的主观报告：不扫情感词、不判「她实际感到什么」、不打分、不推日级心情
 * 或持续时长、不看时间自动清。then/later/regulation 都只认来源 her（系统分类不写事实）；
 * 非 her 静默忽略；later 指回 then 的 id，找不到 target 进 problems；regulation 的 voluntary
 * 恒 true（空 refs /「暂不处理」合法）；current 恒 null。纯函数：不改入参、不碰 fs、永不抛。
 */
export const AFFECT_TYPES = Object.freeze(['affect-report', 'affect-revisited', 'regulation-action', 'affect-revised']);

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
};
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
const isStringArray = (value) => {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
};
const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };
const reasonOf = (cause) => {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
};
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };
const bySeqThenIndex = (a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index);

/** 只留普通对象；稀疏缝静默跳过；显式坏条目（null / 原始值 / 撤销 Proxy 等）与索引 getter 抛错进 problems，永不抛。 */
function plainEvents(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (isPlainObject(event)) { list.push({ event, index: i }); continue; }
      let present = true;
      try { present = i in events; } catch { present = true; }
      if (!present) continue;
      problems.push({ seq: undefined, why: '事件不是普通对象' });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}

/** 读来源 kind；null / 原始值视为没有来源（getter 抛错交给外层 try）。 */
function sourceKind(event) {
  const source = event.source;
  return source === null || source === undefined ? undefined : source.kind;
}
const failed = (problems, event, cause) => problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });

/** 条目合法性：整数 seq、非空字符串 id、字符串 body、字符串数组 refs；不合法返回原因。 */
function badWhy({ seq, id, body, refs }) {
  return !Number.isInteger(seq) ? 'seq 必须是整数'
    : !nonEmptyString(id) ? 'id 必须是非空字符串'
      : typeof body !== 'string' ? 'body 必须是字符串'
        : !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
}

/** 情绪三层视图 `{ then, later, regulation, current: null, problems }`，永不抛；无分数 / 日级心情 / 持续时长键。 */
export function affectView(events) {
  const then = [];
  const later = [];
  const regulation = [];
  const problems = [];
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const type = event.type;
      if (!AFFECT_TYPES.includes(type)) continue;
      if (sourceKind(event) !== 'her') continue; // 非 her 静默忽略（系统分类不写事实）
      const { id, seq, ts, body, refs, certainty } = event;
      const why = badWhy({ seq, id, body, refs });
      if (why !== null) { problems.push({ seq, why: `${type} 事件不完整：${why}` }); continue; }
      if (type === 'affect-report') {
        then.push({ id, seq, ts: typeof ts === 'string' ? ts : null, body, refs: copyStrings(refs),
          certainty: typeof certainty === 'string' ? certainty : null, index });
      } else if (type === 'regulation-action') {
        regulation.push({ id, seq, body, refs: copyStrings(refs), voluntary: true, index });
      } else {
        later.push({ id, seq, kind: type === 'affect-revisited' ? 'revisited' : 'revised', body, refs: copyStrings(refs), index });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  then.sort(bySeqThenIndex);
  const thenIds = new Set(then.map((item) => item.id));
  const laterOut = [];
  for (const item of later) {
    const target = item.refs.find((ref) => thenIds.has(ref));
    if (target === undefined) { problems.push({ seq: item.seq, why: '后来回看的 refs 没有指向任何有效的 affect-report' }); continue; }
    laterOut.push({ id: item.id, seq: item.seq, kind: item.kind, body: item.body, refs: item.refs, target, index: item.index });
  }
  laterOut.sort(bySeqThenIndex);
  regulation.sort(bySeqThenIndex);
  return {
    then: then.map(({ index, ...rest }) => rest),
    later: laterOut.map(({ index, ...rest }) => rest),
    regulation: regulation.map(({ index, ...rest }) => rest),
    current: null,
    problems,
  };
}

/** 这条经历当时有没有她的报告：存在 her 的 affect-report，其 refs 含 refId → true；永不抛；非字符串 refId → false。 */
export function hasReportFor(events, refId) {
  if (typeof refId !== 'string') return false;
  try {
    const problems = [];
    for (const { event } of plainEvents(events, problems)) {
      try {
        if (event.type !== 'affect-report' || sourceKind(event) !== 'her') continue;
        const { id, seq, body, refs } = event;
        if (badWhy({ seq, id, body, refs }) !== null) continue;
        for (let i = 0; i < refs.length; i += 1) if (refs[i] === refId) return true;
      } catch { /* 坏条目跳过：不算有报告 */ }
    }
  } catch { /* 读不动的账本视图按没有报告 */ }
  return false;
}
