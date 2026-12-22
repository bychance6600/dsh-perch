/**
 * 第 2 层 · 补丁 2：成长闭环只读轨迹（判断 → 行动 → 后果 → 修订），不出任何成长分。
 * refs 是唯一连线：action/outcome/revision 没连上判断（或它的行动）就不进轨迹。
 * 纯函数：不改入参、不读时钟、不碰 fs；坏条目进 problems，永不抛。
 */

const LINK_TYPES = new Set(['action-observed', 'outcome-observed', 'revision', 'judgment-revised']);
const STANCE_PREFIX = 'stance:';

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
function safeSeq(event) { try { return event.seq; } catch { return undefined; } }
function bySeqThenIndex(a, b) {
  if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1;
  return a.index - b.index;
}
function plainEntries(events, problems) {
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
function readField(object, key) {
  try { return { ok: true, value: object[key] }; } catch (cause) { return { ok: false, why: `事件属性读取失败：${reasonOf(cause)}` }; }
}
/** 读 refs：undefined 当作没连线；非字符串数组 / 读取失败给 why；字符串数组给拷贝。 */
function readRefs(value) {
  if (value === undefined) return { refs: [], why: null };
  let isArray;
  try { isArray = Array.isArray(value); } catch (cause) { return { refs: [], why: `事件属性读取失败：${reasonOf(cause)}` }; }
  if (!isArray) return { refs: [], why: 'refs 必须是字符串数组' };
  const refs = [];
  try {
    const { length } = value;
    for (let i = 0; i < length; i += 1) {
      const item = value[i];
      if (typeof item !== 'string') return { refs, why: 'refs 必须是字符串数组' };
      refs.push(item);
    }
  } catch (cause) { return { refs, why: `事件属性读取失败：${reasonOf(cause)}` }; }
  return { refs, why: null };
}
function stanceOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (typeof tag === 'string' && tag.startsWith(STANCE_PREFIX)) {
      const x = tag.slice(STANCE_PREFIX.length);
      if (x.trim() !== '') return x;
    }
  }
  return null;
}

export function trajectoryFor(events, judgmentId) {
  if (typeof judgmentId !== 'string') return null;
  const problems = [];
  let target = null;
  const actions = [];
  const outcomes = [];
  const revisions = [];
  for (const { event, index } of plainEntries(events, problems)) {
    const typeField = readField(event, 'type');
    if (!typeField.ok) { problems.push({ seq: safeSeq(event), why: typeField.why }); continue; }
    const type = typeField.value;
    if (type === 'judgment') {
      const idField = readField(event, 'id');
      if (!idField.ok) { problems.push({ seq: safeSeq(event), why: idField.why }); continue; }
      if (target !== null || idField.value !== judgmentId) continue;
      const seqField = readField(event, 'seq');
      const pseq = seqField.ok ? seqField.value : safeSeq(event);
      if (!seqField.ok) problems.push({ seq: pseq, why: seqField.why });
      else if (!Number.isInteger(pseq)) problems.push({ seq: pseq, why: 'judgment 的 seq 必须是整数' });
      let stance = null;
      const tagsField = readField(event, 'tags');
      if (!tagsField.ok) problems.push({ seq: pseq, why: tagsField.why });
      else { try { stance = stanceOf(tagsField.value); } catch (cause) { problems.push({ seq: pseq, why: `事件属性读取失败：${reasonOf(cause)}` }); } }
      let refs = [];
      const refsField = readField(event, 'refs');
      if (!refsField.ok) problems.push({ seq: pseq, why: refsField.why });
      else { const read = readRefs(refsField.value); refs = read.refs; if (read.why !== null) problems.push({ seq: pseq, why: read.why }); }
      target = { id: judgmentId, seq: pseq, stance, refs };
      continue;
    }
    if (!LINK_TYPES.has(type)) continue;
    const seqField = readField(event, 'seq');
    if (!seqField.ok) { problems.push({ seq: safeSeq(event), why: seqField.why }); continue; }
    const seq = seqField.value;
    if (!Number.isInteger(seq)) { problems.push({ seq, why: `${type} 的 seq 必须是整数` }); continue; }
    const idField = readField(event, 'id');
    if (!idField.ok) { problems.push({ seq, why: idField.why }); continue; }
    if (!nonEmptyString(idField.value)) { problems.push({ seq, why: `${type} 的 id 必须是非空字符串` }); continue; }
    const refsField = readField(event, 'refs');
    if (!refsField.ok) { problems.push({ seq, why: refsField.why }); continue; }
    const read = readRefs(refsField.value);
    if (read.why !== null) { problems.push({ seq, why: read.why }); continue; }
    if (type === 'action-observed') {
      if (read.refs.includes(judgmentId)) actions.push({ id: idField.value, seq, refs: read.refs, index });
    } else if (type === 'outcome-observed') {
      outcomes.push({ id: idField.value, seq, refs: read.refs, index });
    } else if (read.refs.includes(judgmentId)) {
      revisions.push({ id: idField.value, seq, index });
    }
  }
  if (target === null) return null;
  const actionIds = new Set(actions.map((a) => a.id));
  const linked = outcomes.filter((o) => o.refs.includes(judgmentId) || o.refs.some((r) => actionIds.has(r)));
  actions.sort(bySeqThenIndex);
  linked.sort(bySeqThenIndex);
  revisions.sort(bySeqThenIndex);
  const pair = ({ id, seq }) => ({ id, seq });
  return {
    judgment: target,
    actions: actions.map(pair),
    outcomes: linked.map(pair),
    revisions: revisions.map(pair),
    pending: revisions.length === 0 && linked.length === 0,
    problems,
  };
}

export function growthTrajectories(events) {
  const problems = [];
  const judgments = [];
  for (const { event, index } of plainEntries(events, problems)) {
    const typeField = readField(event, 'type');
    if (!typeField.ok) { problems.push({ seq: safeSeq(event), why: typeField.why }); continue; }
    if (typeField.value !== 'judgment') continue;
    const seqField = readField(event, 'seq');
    if (!seqField.ok) { problems.push({ seq: safeSeq(event), why: seqField.why }); continue; }
    const seq = seqField.value;
    if (!Number.isInteger(seq)) { problems.push({ seq, why: 'judgment 的 seq 必须是整数' }); continue; }
    const idField = readField(event, 'id');
    if (!idField.ok) { problems.push({ seq, why: idField.why }); continue; }
    if (!nonEmptyString(idField.value)) { problems.push({ seq, why: 'judgment 的 id 必须是非空字符串' }); continue; }
    judgments.push({ id: idField.value, seq, index });
  }
  judgments.sort(bySeqThenIndex);
  const items = [];
  const keyOf = (p) => `${String(p.seq)}\u0000${String(p.why)}`;
  const seen = new Set(problems.map(keyOf));
  for (const { id } of judgments) {
    const trajectory = trajectoryFor(events, id);
    if (trajectory === null) continue;
    for (const p of trajectory.problems) {
      const key = keyOf(p);
      if (seen.has(key)) continue;
      seen.add(key);
      problems.push(p);
    }
    items.push(trajectory);
  }
  return { items, problems };
}
