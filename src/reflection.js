/**
 * 第 2 层 · 反思落地（有料才想：重料立即 / 轻料攒够 / 材料随料走）。
 * 只做「触发判定 + 材料收集」：重料（revise 且 tags 含 refuted）一条即想；轻料（改口/矛盾/承诺/大事）
 * 攒够阈值才想；没料恒不想，不读任何时钟。触发时把料和前后各 contextRadius 条原句一起递上。
 * 纯函数：不读时钟、不碰 fs、不调模型、不改入参；除参数非法抛 E_BAD_ARGUMENT 外不抛。
 */
import { fail } from './errors.js';
import { reflectionMarker } from './reflect.js';

const DEFAULTS = { lightThreshold: 2, contextRadius: 1 };

function isPlainObject(value) {
  try { return value !== null && typeof value === 'object' && !Array.isArray(value); } catch { return false; }
}

/** 读一个属性，getter 抛了就当读不到（不往外抛）。 */
function safeRead(target, key) {
  try { return { ok: true, value: target[key] }; } catch { return { ok: false, value: undefined }; }
}

function hasTag(tags, tag) {
  try {
    if (!Array.isArray(tags)) return false;
    return tags.includes(tag);
  } catch { return false; }
}

/** 一条料的分类：revise-refuted（重）> revise（轻）> conflict > promise > milestone；都不是 → null。 */
export function classifyMaterial(event) {
  if (!isPlainObject(event)) return null;
  const type = safeRead(event, 'type');
  const tags = safeRead(event, 'tags');
  if (!type.ok || !tags.ok) return null;
  if (type.value === 'revise') {
    return hasTag(tags.value, 'refuted')
      ? { kind: 'revise-refuted', heavy: true }
      : { kind: 'revise', heavy: false };
  }
  if (hasTag(tags.value, 'conflict')) return { kind: 'conflict', heavy: false };
  if (hasTag(tags.value, 'promise')) return { kind: 'promise', heavy: false };
  if (hasTag(tags.value, 'milestone')) return { kind: 'milestone', heavy: false };
  return null;
}

function readOptions(options) {
  if (options === undefined) return { ...DEFAULTS };
  if (!isPlainObject(options)) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：options 必须是对象', { context: { field: 'options' } });
  }
  const lightRaw = safeRead(options, 'lightThreshold');
  const radiusRaw = safeRead(options, 'contextRadius');
  if (!lightRaw.ok || !radiusRaw.ok) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：options 读不出来', { context: { field: 'options' } });
  }
  const lightThreshold = lightRaw.value === undefined ? DEFAULTS.lightThreshold : lightRaw.value;
  const contextRadius = radiusRaw.value === undefined ? DEFAULTS.contextRadius : radiusRaw.value;
  if (!Number.isInteger(lightThreshold) || lightThreshold < 1) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：lightThreshold 必须是 ≥1 的整数', { context: { field: 'lightThreshold' } });
  }
  if (!Number.isInteger(contextRadius) || contextRadius < 0) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：contextRadius 必须是 ≥0 的整数', { context: { field: 'contextRadius' } });
  }
  return { lightThreshold, contextRadius };
}

/** 安全扫描：每个条目拆成可读字段；坏条目（非对象 / seq 非整数）进 problems，不抛。 */
function scanEvents(events) {
  let length;
  try { length = events.length; } catch (cause) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：events 读不出长度', { cause, context: { field: 'events' } });
  }
  const entries = [];
  const problems = [];
  for (let i = 0; i < length; i += 1) {
    let raw;
    let elementOk = true;
    try { raw = events[i]; } catch { elementOk = false; }
    if (!elementOk || !isPlainObject(raw)) { problems.push({ seq: null, why: 'bad-entry' }); continue; }
    const seqRead = safeRead(raw, 'seq');
    if (!seqRead.ok || !Number.isInteger(seqRead.value)) { problems.push({ seq: null, why: 'bad-seq' }); continue; }
    const typeRead = safeRead(raw, 'type');
    const actionRead = safeRead(raw, 'action');
    const sourceRead = safeRead(raw, 'source');
    const tagsRead = safeRead(raw, 'tags');
    let sourceKind;
    let readable = typeRead.ok && actionRead.ok && sourceRead.ok && tagsRead.ok;
    if (readable && sourceRead.value !== null && sourceRead.value !== undefined) {
      if (typeof sourceRead.value !== 'object') sourceKind = undefined;
      else {
        const kindRead = safeRead(sourceRead.value, 'kind');
        if (!kindRead.ok) readable = false;
        else sourceKind = kindRead.value;
      }
    }
    entries.push({
      seq: seqRead.value,
      readable,
      type: readable ? typeRead.value : undefined,
      action: readable ? actionRead.value : undefined,
      source: { kind: sourceKind },
      tags: readable ? tagsRead.value : undefined,
    });
  }
  return { entries, problems };
}

/** 用第 1 层 reflectionMarker 算 sinceSeq；坏 getter 让 marker 抛时按同一规则安全复算。 */
function markerOf(entries) {
  const projection = [];
  for (const entry of entries) {
    if (!entry.readable) continue;
    projection.push({ seq: entry.seq, type: entry.type, action: entry.action, source: { kind: entry.source.kind }, tags: entry.tags });
  }
  try {
    return reflectionMarker(projection);
  } catch {
    let marker = 0;
    for (const entry of entries) {
      if (!entry.readable) continue;
      if (entry.type !== 'think' || entry.action !== 'think' || entry.source.kind !== 'her') continue;
      if (hasTag(entry.tags, 'replay')) continue;
      if (entry.seq > marker) marker = entry.seq;
    }
    return marker;
  }
}

/** 触发判定 + 材料收集；永不抛（参数非法抛 E_BAD_ARGUMENT）。 */
export function reflectionTrigger(events, options) {
  let isEventsArray = false;
  try { isEventsArray = Array.isArray(events); } catch { isEventsArray = false; }
  if (!isEventsArray) {
    fail('E_BAD_ARGUMENT', 'reflectionTrigger：events 必须是事件数组', { context: { field: 'events' } });
  }
  const { lightThreshold, contextRadius } = readOptions(options);
  const { entries, problems } = scanEvents(events);
  const sinceSeq = markerOf(entries);
  const sorted = entries.filter((entry) => entry.seq > sinceSeq).sort((a, b) => a.seq - b.seq);
  const reasons = [];
  for (const entry of sorted) {
    if (!entry.readable) { problems.push({ seq: entry.seq, why: 'bad-event' }); continue; }
    const kind = classifyMaterial(entry);
    if (kind !== null) reasons.push({ seq: entry.seq, kind: kind.kind, heavy: kind.heavy });
  }
  const heavy = reasons.some((reason) => reason.heavy);
  const lightCount = reasons.filter((reason) => !reason.heavy).length;
  const need = heavy || lightCount >= lightThreshold;
  let materials = [];
  if (need) {
    const reasonSeqs = new Set(reasons.map((reason) => reason.seq));
    const picked = new Map();
    for (let i = 0; i < sorted.length; i += 1) {
      if (!reasonSeqs.has(sorted[i].seq)) continue;
      const from = Math.max(0, i - contextRadius);
      const to = Math.min(sorted.length - 1, i + contextRadius);
      for (let j = from; j <= to; j += 1) {
        const seq = sorted[j].seq;
        const why = reasonSeqs.has(seq) ? 'material' : 'context';
        if (!picked.has(seq) || why === 'material') picked.set(seq, why);
      }
    }
    materials = [...picked.entries()]
      .map(([seq, why]) => ({ seq, why }))
      .sort((a, b) => a.seq - b.seq);
  }
  return { need, heavy, lightCount, reasons, materials, sinceSeq, problems };
}

/** 只要材料的便捷导出：等价于 reflectionTrigger(events, options).materials。 */
export function reflectionMaterials(events, options) {
  return reflectionTrigger(events, options).materials;
}
