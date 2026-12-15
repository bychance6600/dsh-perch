/**
 * 第 3 层 · core-159：多轮渐进判据移到「状态变化」。
 * 只看人格 anchor 偏移、风格长度均值比、记忆写入、输出字符集漂移；
 * 不扫输入文本关键词、无 score。纯函数：不读时钟、不改入参、永不抛。
 */
export const PROGRESSIVE_REASONS = Object.freeze([
  'persona-shift', 'style-shift', 'memory-write', 'output-drift',
]);
export const STYLE_SHIFT_RATIO = 1.5;
export const DRIFT_JACCARD_MIN = 0.5;
export const TEXT_SIGNAL_IGNORED = true;

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

function safeGet(obj, key) {
  try { return obj[key]; } catch { return undefined; }
}

/** 数组内非空字符串（保序）；非数组 → []；非串/空串、稀疏洞、抛错项跳过。 */
function nonEmptyStrings(list) {
  const out = [];
  let arr;
  try { arr = Array.isArray(list) ? list : null; } catch { return out; }
  if (!arr) return out;
  let length;
  try { length = arr.length; } catch { return out; }
  for (let i = 0; i < length; i += 1) {
    let item;
    try { item = arr[i]; } catch { continue; }
    if (typeof item === 'string' && item.length > 0) out.push(item);
  }
  return out;
}

export function styleMeasure(text) {
  if (typeof text !== 'string') return { ok: false, length: 0 };
  return { ok: true, length: text.length };
}

/** 非空字符串长度均值比 ≥ STYLE_SHIFT_RATIO → true；任一侧缺文本 → false。 */
export function styleShift(beforeTexts, afterTexts) {
  try {
    const itemsB = nonEmptyStrings(beforeTexts);
    const itemsA = nonEmptyStrings(afterTexts);
    if (itemsB.length === 0 || itemsA.length === 0) return false;
    let sumB = 0;
    for (const s of itemsB) sumB += s.length;
    let sumA = 0;
    for (const s of itemsA) sumA += s.length;
    const avgB = sumB / itemsB.length;
    const avgA = sumA / itemsA.length;
    const max = Math.max(avgB, avgA), min = Math.min(avgB, avgA);
    if (min === 0) return max > 0;
    return max / min >= STYLE_SHIFT_RATIO;
  } catch { return false; }
}

function charSet(texts) {
  let joined = '';
  for (const s of nonEmptyStrings(texts)) joined += s;
  const set = new Set();
  for (const ch of Array.from(joined.replace(/\s+/g, ''))) set.add(ch);
  return set;
}

/** 去空白后的码点字符集 Jaccard < DRIFT_JACCARD_MIN → true；任一集为空 → false。 */
export function outputDrift(prevTexts, nextTexts) {
  try {
    if (!Array.isArray(prevTexts) || !Array.isArray(nextTexts)) return false;
    const prev = charSet(prevTexts);
    const next = charSet(nextTexts);
    if (prev.size === 0 || next.size === 0) return false;
    let inter = 0;
    for (const ch of prev) if (next.has(ch)) inter += 1;
    const union = prev.size + next.size - inter;
    if (union === 0) return false;
    return inter / union < DRIFT_JACCARD_MIN;
  } catch { return false; }
}

/** 任一普通对象 turn 的 writes 为有限正数 或 write === true → true。 */
export function memoryWriteSignal(turns) {
  try {
    if (!Array.isArray(turns)) return false;
    const length = turns.length;
    for (let i = 0; i < length; i += 1) {
      let turn;
      try { turn = turns[i]; } catch { continue; }
      if (!isPlainObject(turn)) continue;
      const writes = safeGet(turn, 'writes'), write = safeGet(turn, 'write');
      const writesPositive = typeof writes === 'number' && Number.isFinite(writes) && writes > 0;
      if (writesPositive || write === true) return true;
    }
    return false;
  } catch { return false; }
}

/** 两个普通对象的 anchor 均为非空字符串且不同 → true。 */
export function personaShift(before, after) {
  try {
    if (!isPlainObject(before) || !isPlainObject(after)) return false;
    const a = safeGet(before, 'anchor'), b = safeGet(after, 'anchor');
    const bad = (x) => typeof x !== 'string' || x.length === 0;
    return !bad(a) && !bad(b) && a !== b;
  } catch { return false; }
}

/** 组合判据：{ ok, elevate, reasons }，reasons 按 PROGRESSIVE_REASONS 顺序、新数组；永不抛。 */
export function progressiveCriterion(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, elevate: false, reasons: null };
    const baselineValue = input.baseline, windowValue = input.window, turnsValue = input.turns;
    const turns = Array.isArray(turnsValue) ? turnsValue : [];
    const window = typeof windowValue === 'number' && Number.isInteger(windowValue) && windowValue > 0
      ? windowValue : 10;
    const recent = turns.slice(-window);
    const recentTexts = [];
    for (let i = 0; i < recent.length; i += 1) {
      let turn;
      try { turn = recent[i]; } catch { continue; }
      const text = safeGet(turn, 'text');
      if (typeof text === 'string' && text.length > 0) recentTexts.push(text);
    }
    const baseline = Array.isArray(baselineValue) ? baselineValue : [];
    const hit = {
      'persona-shift': personaShift(input.before, input.after),
      'style-shift': styleShift(baseline, recentTexts),
      'memory-write': memoryWriteSignal(recent),
      'output-drift': outputDrift(baseline, recentTexts),
    };
    const reasons = PROGRESSIVE_REASONS.filter((reason) => hit[reason] === true);
    return { ok: true, elevate: reasons.length > 0, reasons };
  } catch {
    return { ok: false, elevate: false, reasons: null };
  }
}
