/**
 * 第 2 层 · 补丁 9：写入侧索引责任与纠错。
 * - 提案责任：field ∈ INDEX_FIELDS、source ∈ SOURCE_TYPES、status ∈ INDEX_STATUSES；
 *   必带非空 input_refs（无原文 ref 不得被召回为证据）与 version；model_judgment 还要 model/modelVersion/confidence。
 * - 用途：只有 explicit + confirmed 进确定性检索；其余合法提案只做候选；有 problems 或 rejected → unusable。
 * - 纠错账与别名提案事件：只读、按 seq 升序、不改 raw；坏条目进 problems。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / getter 抛错 / 撤销 Proxy 永不抛。
 */
export const INDEX_FIELDS = Object.freeze(['raw', 'alias', 'label', 'episode']);
export const SOURCE_TYPES = Object.freeze(['explicit', 'rule', 'model_judgment']);
export const INDEX_STATUSES = Object.freeze(['candidate', 'confirmed', 'rejected']);

const CORRECTION_TYPE = 'index-correction';
const ALIAS_TYPES = Object.freeze(['entity-alias-proposed', 'entity-alias-confirmed', 'entity-alias-rejected']);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

function isStringArray(value) {
  try {
    if (!Array.isArray(value)) return false;
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

function isInputRefs(value) {
  try {
    if (!Array.isArray(value) || value.length === 0) return false;
    for (let i = 0; i < value.length; i += 1) if (!nonEmptyString(value[i])) return false;
    return true;
  } catch { return false; }
}

const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };
function safeGet(object, key) { try { return object[key]; } catch { return undefined; } }

function readProposal(proposal) {
  if (!isPlainObject(proposal)) return { problems: ['提案不是普通对象'], values: null };
  const field = safeGet(proposal, 'field');
  const source = safeGet(proposal, 'source');
  const status = safeGet(proposal, 'status');
  const problems = [];
  if (!INDEX_FIELDS.includes(field)) problems.push('field 不合法');
  if (!SOURCE_TYPES.includes(source)) problems.push('source 不合法');
  if (!INDEX_STATUSES.includes(status)) problems.push('status 不合法');
  if (!isInputRefs(safeGet(proposal, 'input_refs'))) problems.push('缺 input_refs');
  if (!nonEmptyString(safeGet(proposal, 'version'))) problems.push('缺 version');
  if (source === 'model_judgment') {
    if (!nonEmptyString(safeGet(proposal, 'model'))) problems.push('缺 model');
    if (!nonEmptyString(safeGet(proposal, 'modelVersion'))) problems.push('缺 modelVersion');
    const confidence = safeGet(proposal, 'confidence');
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      problems.push('confidence 必须是 0 到 1 的有限数');
    }
  }
  return { problems, values: { source, status } };
}

/** 提案责任校验 → string[]；永不抛、不改入参。 */
export function indexProposalProblems(proposal) {
  try { return readProposal(proposal).problems; } catch { return ['提案无法校验']; }
}

/** 提案用途：'deterministic' | 'candidate-only' | 'unusable'；永不抛。 */
export function proposalUsage(proposal) {
  try {
    const { problems, values } = readProposal(proposal);
    if (problems.length > 0 || values === null) return 'unusable';
    if (values.status === 'rejected') return 'unusable';
    if (values.source === 'explicit' && values.status === 'confirmed') return 'deterministic';
    return 'candidate-only';
  } catch { return 'unusable'; }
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

function bySeqThenIndex(a, b) {
  if (a.item.seq !== b.item.seq) return a.item.seq < b.item.seq ? -1 : 1;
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

function collectEvents(events, wanted, withType) {
  const items = [];
  const problems = [];
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const type = event.type;
      if (!wanted.includes(type)) continue;
      const { id, seq, refs, body } = event;
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      const item = withType
        ? { id, seq, type, refs: copyStrings(refs), body }
        : { id, seq, refs: copyStrings(refs), body };
      items.push({ item, index });
    } catch (cause) {
      problems.push({ seq: safeGet(event, 'seq'), why: `事件属性读取失败：${reasonOf(cause)}` });
    }
  }
  items.sort(bySeqThenIndex);
  return { items: items.map(({ item }) => item), problems };
}

/** 纠错账：取 type 'index-correction' 事件（整数 seq、非空 id、字符串数组 refs）按 seq 升序；不改 raw。 */
export function indexCorrections(events) {
  try { return collectEvents(events, [CORRECTION_TYPE], false); }
  catch { return { items: [], problems: [] }; }
}

/** 别名提案事件：entity-alias-proposed/confirmed/rejected 按 seq 升序；不改 raw。 */
export function aliasProposalEvents(events) {
  try { return collectEvents(events, ALIAS_TYPES, true); }
  catch { return { items: [], problems: [] }; }
}
