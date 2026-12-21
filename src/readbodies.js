/** 第 2 层只读查询补卡：按可见 id 批量读正文（截断/字段白名单/epistemic 三级/missing 合流）。永不抛、纯函数、只读、不改入参、不读时钟、无分数键。 */
import { filterVisible } from './visibility.js';
import { isDiary } from './capture.js';

export const READ_BODIES_MAX_IDS = 50;
export const READ_BODIES_DEFAULT_MAXLEN = 2000;
export const EPISTEMIC_KINDS = Object.freeze(['fact', 'relay', 'inference']);

const fail = () => ({ ok: false, items: null, missing: [] });
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const readProp = (o, k) => { try { return o[k]; } catch { return undefined; } };
const readOption = (o, k) => { try { if (o !== null && typeof o === 'object') return o[k]; } catch { /* 坏 options 按缺省 */ } return undefined; };
function isPlainObject(v) { if (v === null || typeof v !== 'object') return false; try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } }
function validReader(reader) {
  if (!isPlainObject(reader)) return false;
  try { const viewer = reader.viewer; const instanceId = reader.instanceId; return (viewer === 'owner' || viewer === 'guest') && nonEmptyString(instanceId); } catch { return false; }
}
/** 浅拷贝普通对象自身可枚举字符串键；非普通对象 / 读取抛错 → null。 */
function shallowCopyPlain(item) {
  try {
    if (!isPlainObject(item)) return null;
    const copy = {}; const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) Object.defineProperty(copy, keys[i], { value: item[keys[i]], enumerable: true, writable: true, configurable: true });
    return copy;
  } catch { return null; }
}
/** refs 只留「字符串且在 visibleIds 里」的项，保序；非数组 → []。 */
function refsVisible(value, visibleIds) {
  const out = []; if (!isArray(value)) return out;
  let length = 0; try { length = value.length; } catch { return out; }
  for (let i = 0; i < length; i += 1) { const ref = readProp(value, i); if (typeof ref === 'string' && visibleIds.has(ref)) out.push(ref); }
  return out;
}

/** 按 id 批量读可见正文：ids 去重保序（trim 非空字符串才收；非串忽略）；>50 整批拒；失败 { ok:false, items:null, missing:[] }。永不抛。 */
export function readBodies(events, ids, reader, options = {}) {
  try {
    if (!validReader(reader) || !isArray(events) || !isArray(ids)) return fail();
    let evLength = 0; try { evLength = events.length; } catch { return fail(); }
    for (let i = 0; i < evLength; i += 1) { try { events[i]; } catch { return fail(); } }
    const wanted = []; const seen = new Set();
    let idsLength = 0; try { idsLength = ids.length; } catch { return fail(); }
    for (let i = 0; i < idsLength; i += 1) {
      let id; try { id = ids[i]; } catch { return fail(); }
      if (typeof id !== 'string' || id.trim() === '' || seen.has(id)) continue;
      seen.add(id); wanted.push(id);
    }
    if (wanted.length > READ_BODIES_MAX_IDS) return fail();
    const maxLenRaw = readOption(options, 'maxLen');
    const maxLen = Number.isInteger(maxLenRaw) && maxLenRaw > 0 ? maxLenRaw : READ_BODIES_DEFAULT_MAXLEN;
    const grants = readOption(options, 'grants'); const now = readOption(options, 'now');
    let visible;
    try { visible = filterVisible(reader, events, { grants: grants === undefined ? [] : grants, now: now === undefined ? null : now }); } catch { return fail(); }
    if (!isArray(visible)) return fail();
    const visibleIds = new Set(); const byId = new Map();
    let vLength = 0; try { vLength = visible.length; } catch { return fail(); }
    for (let i = 0; i < vLength; i += 1) {
      const event = readProp(visible, i); if (!isPlainObject(event)) continue;
      const id = readProp(event, 'id'); if (!nonEmptyString(id)) continue;
      visibleIds.add(id); if (!byId.has(id)) byId.set(id, event);
    }
    const items = []; const missing = [];
    for (let i = 0; i < wanted.length; i += 1) {
      const id = wanted[i]; const event = byId.get(id);
      if (event === undefined) { missing.push(id); continue; }
      const bodyRaw = readProp(event, 'body'); const body = typeof bodyRaw === 'string' ? bodyRaw : '';
      const truncated = body.length > maxLen;
      const ts = readProp(event, 'ts'); const type = readProp(event, 'type'); const action = readProp(event, 'action');
      const source = shallowCopyPlain(readProp(event, 'source'));
      const inferred = readProp(event, 'inferred') === true;
      const epistemic = inferred ? 'inference' : ((source !== null && source.kind === 'other') || type === 'heard') ? 'relay' : 'fact';
      // R1：只多一个只读布尔（isDiary：tags 含 diary + 来源 her + audience owner）；tags 本身不外泄；坏 getter 按 false。
      let diary = false; try { diary = isDiary(event) === true; } catch { diary = false; }
      items.push({ id, body: truncated ? body.slice(0, maxLen) : body, truncated,
        ts: ts === undefined ? null : ts, type: type === undefined ? null : type, action: action === undefined ? null : action,
        source, refs: refsVisible(readProp(event, 'refs'), visibleIds), epistemic, diary });
    }
    return { ok: true, items, missing };
  } catch { return fail(); }
}
