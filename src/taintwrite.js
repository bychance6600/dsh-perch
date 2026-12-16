/** 第 2 层 · 公共写入 taint（core-177）：当前 episode 的 see + 本轮 recall 材料 + 引用源的并集；纯函数、永不抛、不改入参。 */
import { taintState } from './taint.js';
export const EPISODE_BOUNDARY_TYPE = 'episode-split';
export const UNTRUSTED = 'untrusted';
function idsOf(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    try { if (typeof value[i] === 'string') out.push(value[i]); } catch { /* 坏元素跳过 */ }
  }
  return out;
}
/** { events, kind, refs?, recallTaintRefs? } → { ok, taint, taint_refs }；永不抛。 */
export function computeWriteTaint(input) {
  try {
    const { events, kind, refs, recallTaintRefs } = input ?? {};
    if (!Array.isArray(events)) return { ok: false, taint: null, taint_refs: [] };
    let active; try { active = new Set(taintState(events).active); } catch { active = new Set(); }
    let from = 0;
    for (let i = 0; i < events.length; i += 1) try { if (events[i]?.type === EPISODE_BOUNDARY_TYPE) from = i + 1; } catch { /* 坏元素跳过 */ }
    const out = []; const seen = new Set();
    const add = (id) => { if (active.has(id) && !seen.has(id)) { seen.add(id); out.push(id); } };
    for (let i = from; i < events.length; i += 1) {
      try { if (events[i]?.type === 'see') add(events[i].id); } catch { /* 坏元素跳过 */ }
    }
    for (const id of idsOf(recallTaintRefs)) add(id);
    if (kind !== 'self') for (const id of idsOf(refs)) add(id);
    return { ok: true, taint: out.length > 0 ? UNTRUSTED : null, taint_refs: out };
  } catch {
    return { ok: false, taint: null, taint_refs: [] };
  }
}
