/**
 * 第 2 层 · 别人的话·署理：来源只答「从哪来」、形状只标词面、感受/猜想进寄存器。
 * - 来源只回答「从哪来」：provenanceOf 只吐七个键（speaker / sourceKind / personId / audienceKind /
 *   audienceId / ts / refs），绝不带 trust / weight / score / rank / confidence 之类的可信度/权重/排序。
 * - 可检测的是形状，不是真伪：shapeOf 只返回总体化词面（SHAPE_MARKERS）里出现过的，按表序去重；不判真假、不打分。
 * - 感受/猜想寄存器：tags 含 feeling / guess 即入寄存器，不需要 refs、也不被判为事实（claimProblems 不报）。
 * - 纯函数：不读时钟、不碰 fs、不改入参；坏事件 / getter 抛错 / 撤销 Proxy 永不抛。
 */
export const SHAPE_MARKERS = Object.freeze(['我一直', '我只是', '我就是', '我从来', '我根本']);
export const REGISTER_TAGS = Object.freeze(['feeling', 'guess']);
const SOURCE_KINDS = Object.freeze(['her', 'owner', 'other', 'world', 'system']);
const NO_PROVENANCE = '没有出处（refs 为空）';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

function copyArray(value) {
  const out = [];
  const { length } = value;
  for (let i = 0; i < length; i += 1) out.push(value[i]);
  return out;
}

function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try {
    for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false;
    return true;
  } catch { return false; }
}

/**
 * 一条事件的出处 `{ speaker, sourceKind, personId, audienceKind, audienceId, ts, refs }`，永不抛；
 * 坏事件（非普通对象 / source 不合法 / 属性读取抛错）→ null。refs 是拷贝（非数组 → []）；ts 原样。
 */
export function provenanceOf(event) {
  try {
    if (!isPlainObject(event)) return null;
    const { source, audience, ts, refs } = event;
    if (!isPlainObject(source)) return null;
    const kind = source.kind;
    if (typeof kind !== 'string' || !SOURCE_KINDS.includes(kind)) return null;
    const personId = source.person_id ?? null;
    let audienceKind = null;
    let audienceId = null;
    if (audience !== null && audience !== undefined) {
      if (!isPlainObject(audience)) return null;
      audienceKind = audience.kind ?? null;
      audienceId = audience.id ?? null;
    }
    const copiedRefs = Array.isArray(refs) ? copyArray(refs) : [];
    return {
      speaker: kind, sourceKind: kind, personId: personId,
      audienceKind, audienceId, ts, refs: copiedRefs,
    };
  } catch { return null; }
}

/** 是否进感受/猜想寄存器：tags 是数组且含 REGISTER_TAGS 里任一标签；非对象/坏 → false。永不抛。 */
export function isFeelingOrGuess(event) {
  try {
    if (!isPlainObject(event)) return false;
    const { tags } = event;
    if (!Array.isArray(tags)) return false;
    for (let i = 0; i < tags.length; i += 1) if (REGISTER_TAGS.includes(tags[i])) return true;
    return false;
  } catch { return false; }
}

/**
 * 她的陈述性话语（source.kind 'her' 且 type 'utterance' 或 action 'say'）缺出处的问题清单，永不抛；
 * 寄存器（feeling/guess）不报；非 her / 非陈述 / 坏条目 → []。
 */
export function claimProblems(event) {
  try {
    if (!isPlainObject(event)) return [];
    const source = event.source;
    if (!isPlainObject(source) || source.kind !== 'her') return [];
    if (!(event.type === 'utterance' || event.action === 'say')) return [];
    if (isFeelingOrGuess(event)) return [];
    const { refs } = event;
    if (!isStringArray(refs) || refs.length === 0) return [NO_PROVENANCE];
    return [];
  } catch { return []; }
}

/** 总体化形状扫描 `{ markers }`（按 SHAPE_MARKERS 顺序去重）；非字符串 → `{ markers: [] }`；只标形状不判真伪。永不抛。 */
export function shapeOf(text) {
  try {
    if (typeof text !== 'string') return { markers: [] };
    const markers = [];
    for (const marker of SHAPE_MARKERS) if (text.includes(marker)) markers.push(marker);
    return { markers };
  } catch { return { markers: [] }; }
}
