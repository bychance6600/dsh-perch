/**
 * 第 2 层 · 补丁 1：材料判断过程（judgment 事件校验 + stance 轴 + 旧判断历史）。
 * - 五个显式状态从 tag `stance:<status>` 读：pending / adopted / held-with-doubt / rejected / withdrawn；
 * - judgment 必须带非空字符串数组 refs，且 tags 里恰有一个合法 stance；
 * - tags 含 `model-judgment` 的模型判断必须同时有非空 `model:<name>` 与 `model-version:<ver>`；
 * - 只校验合规与否，不判材料真伪、不出分、不删旧判断；纯函数：不改入参、不读时钟、不碰 fs，永不抛。
 */
export const MATERIAL_STATUSES = Object.freeze([
  'pending', 'adopted', 'held-with-doubt', 'rejected', 'withdrawn',
]);
export const STANCE_PREFIX = 'stance:';
export const MODEL_TAG = 'model-judgment';
const MODEL_PREFIX = 'model:';
const VERSION_PREFIX = 'model-version:';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const isArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

/** 字符串数组 → 拷贝；非数组 / 含非字符串 / 读不动 → null。needNonEmpty 时空数组也算不合格。 */
function stringList(value, needNonEmpty) {
  if (!isArray(value)) return null;
  try {
    const { length } = value;
    if (needNonEmpty && length === 0) return null;
    const out = [];
    for (let i = 0; i < length; i += 1) {
      const item = value[i];
      if (typeof item !== 'string') return null;
      out.push(item);
    }
    return out;
  } catch { return null; }
}

/** 读 tags 成独立拷贝；非数组 / 读不动 → null。 */
function readTags(event) {
  let tags;
  try { tags = event.tags; } catch { return null; }
  if (!isArray(tags)) return null;
  try {
    const { length } = tags;
    const out = [];
    for (let i = 0; i < length; i += 1) out.push(tags[i]);
    return out;
  } catch { return null; }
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

function safeSeq(event) {
  try { return event.seq; } catch { return undefined; }
}

/** judgment 事件的合规问题清单（字符串数组，只报不给结论），永不抛。非 judgment / 非普通对象 → []。 */
export function judgmentProblems(event) {
  const problems = [];
  try {
    if (!isPlainObject(event) || event.type !== 'judgment') return problems;
    let refs;
    try { refs = event.refs; } catch { refs = undefined; }
    if (stringList(refs, true) === null) problems.push('judgment 缺输入 refs');
    const tags = readTags(event);
    if (tags === null) {
      problems.push('judgment 缺或错 stance');
      return problems;
    }
    const stances = tags.filter((t) => typeof t === 'string' && t.startsWith(STANCE_PREFIX));
    const status = stances.length === 1 ? stances[0].slice(STANCE_PREFIX.length) : null;
    if (status === null || !MATERIAL_STATUSES.includes(status)) problems.push('judgment 缺或错 stance');
    if (tags.includes(MODEL_TAG)) {
      if (!tags.some((t) => typeof t === 'string' && t.startsWith(MODEL_PREFIX) && nonEmptyString(t.slice(MODEL_PREFIX.length)))) {
        problems.push('模型判断缺 model');
      }
      if (!tags.some((t) => typeof t === 'string' && t.startsWith(VERSION_PREFIX) && nonEmptyString(t.slice(VERSION_PREFIX.length)))) {
        problems.push('模型判断缺 model-version');
      }
    }
    return problems;
  } catch { return problems; }
}

/** 纯读：tags 里第一个合法 `stance:<status>` 的 status；没有 / 坏 → null。永不抛。 */
export function materialStatus(event) {
  try {
    if (!isPlainObject(event)) return null;
    const tags = readTags(event);
    if (tags === null) return null;
    for (const tag of tags) {
      if (typeof tag !== 'string' || !tag.startsWith(STANCE_PREFIX)) continue;
      const status = tag.slice(STANCE_PREFIX.length);
      if (MATERIAL_STATUSES.includes(status)) return status;
    }
    return null;
  } catch { return null; }
}

function seqKey(seq) {
  return typeof seq === 'number' && Number.isFinite(seq) ? seq : Infinity;
}

/** 旧判断历史：扫 refs 含 refId 的 judgment，按 seq 升序（同 seq 保持输入顺序），永不抛。 */
export function judgmentHistory(events, refId) {
  const entries = [];
  const problems = [];
  if (typeof refId !== 'string') return { entries, problems };
  try {
    if (!isArray(events)) return { entries, problems };
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) {
        problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      if (!isPlainObject(event)) continue;
      try {
        if (event.type !== 'judgment') continue;
      } catch (cause) {
        problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      let refs;
      try { refs = event.refs; } catch (cause) {
        problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      const list = stringList(refs, false);
      if (list === null || !list.includes(refId)) continue;
      let id;
      let seq;
      try { id = event.id; seq = event.seq; } catch (cause) {
        problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
        continue;
      }
      entries.push({
        entry: { id, seq, stance: materialStatus(event), problems: judgmentProblems(event) },
        key: seqKey(seq), index: i,
      });
    }
  } catch { /* 读不动的账本视图当作已收集到的部分 */ }
  entries.sort((a, b) => (a.key !== b.key ? (a.key < b.key ? -1 : 1) : a.index - b.index));
  return { entries: entries.map(({ entry }) => entry), problems };
}
