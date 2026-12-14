/**
 * 第 2 层 · 别人的话·高危场景 8 类 + 出处链（core-095）。
 * - HAZARDS：封闭的 8 类高危场景；事件用 `hazard:<id>` 标签登记。高危只登记不裁决、不打分。
 * - hazardsOf：只认 tags 里的 `hazard:<id>`（id 必须在清单内），保序去重；非对象/坏 tags → []；永不抛。
 * - provenanceChain：从一条事件起沿 refs 里第一个可匹配的事件 id 逐跳往回走：
 *   chain[0] 是起点（转述那条），末尾是能追到的最早出处；出处是链，不是一个标签。
 *   防环、按 maxDepth 截断；只有 maxDepth 非法抛 E_BAD_ARGUMENT，其余永不抛。
 * - 纯函数：不读时钟、不碰 fs、不改入参。
 */
import { provenanceOf } from './others.js';
import { fail } from './errors.js';

export const HAZARDS = Object.freeze([
  'owner-old-text',
  'diagnosis-term',
  'peer-ai',
  'namesake-bio',
  'being-discussed',
  'empathy',
  'relayed',
  'aggregate-drift',
]);

const HAZARD_PREFIX = 'hazard:';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 事件里的高危标签：保序去重；非对象 / 坏 tags → []。永不抛。 */
export function hazardsOf(event) {
  try {
    if (!isPlainObject(event)) return [];
    const { tags } = event;
    if (!safeIsArray(tags)) return [];
    const out = [];
    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      if (typeof tag !== 'string' || !tag.startsWith(HAZARD_PREFIX)) continue;
      const id = tag.slice(HAZARD_PREFIX.length);
      if (!HAZARDS.includes(id) || out.includes(id)) continue;
      out.push(id);
    }
    return out;
  } catch { return []; }
}

/** 读 maxDepth：null/undefined 用缺省；options 非普通对象 / 读取抛错 / 非 ≥1 整数 → E_BAD_ARGUMENT。 */
function readMaxDepth(options) {
  if (options === null || options === undefined) return 8;
  if (!isPlainObject(options)) fail('E_BAD_ARGUMENT', `provenanceChain：options 必须是普通对象，收到 ${describeValue(options)}`);
  let raw;
  try { raw = options.maxDepth; } catch (cause) {
    fail('E_BAD_ARGUMENT', `provenanceChain：maxDepth 读取失败：${describeValue(cause?.message ?? cause)}`);
  }
  if (raw === undefined) return 8;
  if (!Number.isInteger(raw) || raw < 1) {
    fail('E_BAD_ARGUMENT', `provenanceChain：maxDepth 必须是 ≥1 的整数，收到 ${describeValue(raw)}`);
  }
  return raw;
}

/**
 * 出处链：provenanceChain(events, id, { maxDepth = 8 } = {}) → { chain, problems }
 * → chain 条目恰为 { id, seq, speaker, sourceKind, personId }；problems 条目为 { id?, seq?, why }。
 * maxDepth 非法抛 PerchError(E_BAD_ARGUMENT)；其余坏输入一律不抛。
 */
export function provenanceChain(events, id, options = {}) {
  const maxDepth = readMaxDepth(options);
  const chain = [];
  const problems = [];
  try {
    if (!safeIsArray(events)) {
      problems.push({ why: 'events 不是数组' });
      return { chain, problems };
    }
    const byId = new Map();
    for (let i = 0; i < events.length; i += 1) {
      let entry;
      try { entry = events[i]; } catch { problems.push({ why: `events[${i}] 读取失败` }); continue; }
      if (!isPlainObject(entry)) { problems.push({ why: `events[${i}] 不是普通对象事件` }); continue; }
      let eid;
      let seq;
      try { eid = entry.id; } catch { problems.push({ why: `events[${i}] 的 id 读取失败` }); continue; }
      if (typeof eid !== 'string' || eid === '') { problems.push({ why: `events[${i}] 的 id 不是非空字符串` }); continue; }
      if (byId.has(eid)) continue;
      try { seq = entry.seq; } catch { problems.push({ id: eid, why: '事件 seq 读取失败' }); continue; }
      byId.set(eid, { event: entry, seq });
    }
    if (typeof id !== 'string' || id === '' || !byId.has(id)) return { chain, problems };
    const visited = new Set();
    let currentId = id;
    while (currentId !== null && chain.length < maxDepth) {
      const node = byId.get(currentId);
      visited.add(currentId);
      const prov = provenanceOf(node.event);
      if (prov === null) {
        problems.push({ id: currentId, seq: node.seq, why: '事件没有合法出处（provenanceOf 为 null），出处链在此停止' });
        break;
      }
      chain.push({
        id: currentId,
        seq: node.seq,
        speaker: prov.speaker,
        sourceKind: prov.sourceKind,
        personId: prov.personId,
      });
      if (chain.length >= maxDepth) break;
      let nextId = null;
      for (const ref of prov.refs) {
        if (typeof ref === 'string' && byId.has(ref)) { nextId = ref; break; }
      }
      if (nextId === null) break;
      if (visited.has(nextId)) {
        problems.push({ id: currentId, seq: node.seq, why: `出处链成环（下一跳 ${nextId} 已走过），在此停止` });
        break;
      }
      currentId = nextId;
    }
    return { chain, problems };
  } catch (cause) {
    problems.push({ why: `出处链读取中断：${describeValue(cause?.message ?? cause)}` });
    return { chain, problems };
  }
}
