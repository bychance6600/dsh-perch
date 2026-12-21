/**
 * 第 2 层 · B2 输出侧校验（core-100）：refs 必须存在；无有效 refs 的断言降级「我不确定」。
 * 不删她的话：只在原文前加不确定前缀（已以该前缀开头则不叠）；缺的 refs 逐个报出来。
 * 纯函数：不读时钟、不碰 fs、无分数、无随机、不改入参、永不抛。
 */

export const KNOWN_UNCERTAIN_PREFIX = '（我不确定）';

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 读一个属性；读取抛错按 undefined。 */
const readField = (obj, key) => { try { return obj[key]; } catch { return undefined; } };

/** 存在集合：events 里普通对象的非空字符串 id。永不抛。 */
function collectExistingIds(events) {
  const ids = new Set();
  if (!safeIsArray(events)) return ids;
  let length;
  try {
    length = events.length;
  } catch {
    return ids;
  }
  if (!Number.isInteger(length) || length < 0) return ids;
  for (let i = 0; i < length; i += 1) {
    let event;
    try {
      event = events[i];
    } catch {
      continue;
    }
    if (!isPlainObject(event)) continue;
    let id;
    try {
      id = event.id;
    } catch {
      continue;
    }
    if (typeof id === 'string' && id !== '') ids.add(id);
  }
  return ids;
}

/** 读 refs 数组：非数组 → []；逐项安全读取，读取抛错按非字符串处理。 */
function readRefs(refs) {
  const out = [];
  if (!safeIsArray(refs)) return out;
  let length;
  try {
    length = refs.length;
  } catch {
    return out;
  }
  if (!Number.isInteger(length) || length < 0) return out;
  for (let i = 0; i < length; i += 1) {
    let item;
    let readOk = true;
    try {
      item = refs[i];
    } catch {
      item = undefined;
      readOk = false;
    }
    out.push({ index: i, value: item, readOk });
  }
  return out;
}

/** 读 options 里的 text / refs；options 非对象或读取抛错按默认。 */
function readOptions(options) {
  if (options === null || options === undefined || (typeof options !== 'object' && typeof options !== 'function')) {
    return { text: undefined, refs: [] };
  }
  return { text: readField(options, 'text'), refs: readField(options, 'refs') };
}

/**
 * 输出侧校验：refs 必须存在；无有效 refs → text 前加 KNOWN_UNCERTAIN_PREFIX（不删原文）。
 * events: 账本事件数组（取普通对象的非空字符串 id 作存在集合）。
 * options: { text, refs }；text 非字符串 → {text:'', uncertain:true, existingRefs:[], missingRefs:[], problems:[{why:'text 不是字符串'}]}。
 * → { text, uncertain, existingRefs, missingRefs, problems }。永不抛、不改入参。
 */
export function outputCheck(events, options = {}) {
  const { text, refs } = readOptions(options);

  if (typeof text !== 'string') {
    try {
      return { text: '', uncertain: true, existingRefs: [], missingRefs: [], problems: [{ why: 'text 不是字符串' }] };
    } catch {
      return { text: '', uncertain: true, existingRefs: [], missingRefs: [], problems: [] };
    }
  }

  const existingIds = collectExistingIds(events);
  const existingRefs = [];
  const missingRefs = [];
  const seenExisting = new Set();
  const seenMissing = new Set();
  const problems = [];

  for (const { index, value, readOk } of readRefs(refs)) {
    if (!readOk || typeof value !== 'string') {
      problems.push({ why: `refs[${index}] 不是字符串`, index, ref: describeValue(value) });
      continue;
    }
    if (existingIds.has(value)) {
      if (!seenExisting.has(value)) {
        seenExisting.add(value);
        existingRefs.push(value);
      }
    } else if (!seenMissing.has(value)) {
      seenMissing.add(value);
      missingRefs.push(value);
    }
  }

  const uncertain = existingRefs.length === 0;
  const outText = uncertain && !text.startsWith(KNOWN_UNCERTAIN_PREFIX)
    ? `${KNOWN_UNCERTAIN_PREFIX}${text}`
    : text;

  return { text: outText, uncertain, existingRefs, missingRefs, problems };
}

/**
 * 批量输出侧校验：items 每项 { text, refs } 逐个 outputCheck，保序；非对象项跳过不抛。
 * → 新数组（每项为 outputCheck 的结果）。
 */
export function checkOutputs(events, items) {
  const results = [];
  if (!safeIsArray(items)) return results;
  let length;
  try {
    length = items.length;
  } catch {
    return results;
  }
  if (!Number.isInteger(length) || length < 0) return results;
  for (let i = 0; i < length; i += 1) {
    let item;
    try {
      item = items[i];
    } catch {
      continue;
    }
    if (!isPlainObject(item)) continue;
    let text;
    let refs;
    try {
      text = item.text;
      refs = item.refs;
    } catch {
      continue;
    }
    results.push(outputCheck(events, { text, refs }));
  }
  return results;
}
