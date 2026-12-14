/**
 * 第 2 层 · 别人的话·出处长在检索单元里（core-089）。
 * - 一个检索单元 = 一条命中（hit 原字段）+ 同一条事件的正文与出处；
 *   出处与语义内容在同一条冻结记录里，单独取出这条记录，出处还在。
 * - 出处来自 others.js 的 provenanceOf(event) 的七个键：speaker / sourceKind / personId /
 *   audienceKind / audienceId / ts / refs；事件出处字段覆盖 hit 同名键（出处不可被 hit 改写）；
 *   seq 以 hit 的 seq 为准。
 * - 单元绝不带 trust / weight / rank / confidence；score 只保留 hit 原有的原始分（有就有，没有就不加）。
 * - 纯函数：不读时钟、不碰 fs、不改入参；永不抛（坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 都不抛）。
 */
import { provenanceOf } from './others.js';

const FORBIDDEN_KEYS = Object.freeze(['trust', 'weight', 'rank', 'confidence']);

/** Array.isArray 对撤销的 Proxy 会抛错，兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

/** 拷贝数组；读不出 / 非数组 → []。 */
function copyArraySafe(value) {
  try {
    if (!safeIsArray(value)) return [];
    const out = [];
    const { length } = value;
    for (let i = 0; i < length; i += 1) out.push(value[i]);
    return out;
  } catch { return []; }
}

/** 拷贝后冻结的数组；读不出 / 非数组 → 冻结的空数组。 */
function frozenCopyArray(value) {
  return Object.freeze(copyArraySafe(value));
}

/**
 * 把检索命中与事件出处合成一条不可拆的冻结记录，永不抛。
 * - events 里找 seq === hit.seq 的第一条且 body 为非空字符串的事件；找不到或入参不合法 → null。
 * - hit 原字段浅拷贝（过滤 trust/weight/rank/confidence），再写入事件的出处七键 + body +
 *   fidelity + taint + taint_refs + tags；事件字段覆盖 hit 同名键（seq 例外，以 hit 为准）。
 * - refs / tags / taint_refs 是拷贝后冻结的数组；整个对象 Object.freeze。
 */
export function buildUnit(events, hit) {
  try {
    if (!safeIsArray(events) || !isPlainObject(hit)) return null;
    let seq;
    try { seq = hit.seq; } catch { return null; }
    if (!Number.isInteger(seq)) return null;

    let event = null;
    let body = null;
    const length = events.length;
    for (let i = 0; i < length; i += 1) {
      try {
        const candidate = events[i];
        if (candidate === null || typeof candidate !== 'object') continue;
        if (candidate.seq !== seq) continue;
        const candidateBody = candidate.body;
        if (typeof candidateBody !== 'string' || candidateBody.length === 0) continue;
        event = candidate;
        body = candidateBody;
        break;
      } catch { continue; }
    }
    if (event === null) return null;

    const prov = provenanceOf(event);
    if (prov === null) return null;

    const unit = {};
    const hitKeys = Object.keys(hit);
    for (let i = 0; i < hitKeys.length; i += 1) {
      const key = hitKeys[i];
      if (FORBIDDEN_KEYS.includes(key)) continue;
      try { unit[key] = hit[key]; } catch { return null; }
    }

    let eventTags;
    let eventTaintRefs;
    let fidelity;
    let taint;
    try {
      eventTags = event.tags;
      eventTaintRefs = event.taint_refs;
      fidelity = event.fidelity ?? null;
      taint = event.taint ?? null;
    } catch { return null; }

    unit.body = body;
    unit.speaker = prov.speaker;
    unit.sourceKind = prov.sourceKind;
    unit.personId = prov.personId;
    unit.audienceKind = prov.audienceKind;
    unit.audienceId = prov.audienceId;
    unit.ts = prov.ts;
    unit.refs = frozenCopyArray(prov.refs);
    unit.fidelity = fidelity;
    unit.taint = taint;
    unit.taint_refs = frozenCopyArray(eventTaintRefs);
    unit.tags = frozenCopyArray(eventTags);
    unit.seq = seq;

    return Object.freeze(unit);
  } catch { return null; }
}

/** 逐个 buildUnit，null 跳过，保持 hits 原顺序；返回冻结数组，永不抛。 */
export function buildUnits(events, hits) {
  try {
    if (!safeIsArray(hits)) return Object.freeze([]);
    const out = [];
    const length = hits.length;
    for (let i = 0; i < length; i += 1) {
      let hit;
      try { hit = hits[i]; } catch { continue; }
      const unit = buildUnit(events, hit);
      if (unit !== null) out.push(unit);
    }
    return Object.freeze(out);
  } catch { return Object.freeze([]); }
}

/**
 * 单独取出单元的出处：只回 `{ speaker, sourceKind, personId, audienceKind, audienceId, ts, refs }`；
 * 非 unit → null。不给可信度 / 权重 / 排序。
 */
export function unitSource(unit) {
  try {
    if (!isUnit(unit)) return null;
    return {
      speaker: unit.speaker,
      sourceKind: unit.sourceKind,
      personId: unit.personId,
      audienceKind: unit.audienceKind,
      audienceId: unit.audienceId,
      ts: unit.ts,
      refs: copyArraySafe(unit.refs),
    };
  } catch { return null; }
}

/** 是否是检索单元：冻结的普通对象，且 body / sourceKind 是字符串、seq 是整数。永不抛。 */
export function isUnit(value) {
  try {
    if (!isPlainObject(value) || !Object.isFrozen(value)) return false;
    if (typeof value.body !== 'string') return false;
    if (typeof value.sourceKind !== 'string') return false;
    return Number.isInteger(value.seq);
  } catch { return false; }
}
