/** 集成层 · perch_look 素材入账（core-196）：每屏一条 see 事件，只放有限元信息；untrusted 标牌；受众继承。 */
import { randomUUID } from 'node:crypto';
import { makeEvent, validateEvent } from './event.js';
import { readEvents } from './ledgerread.js';
import { openLedger } from './ledger.js';
export const LOOK_BODY_MAX = 2000;
const str = (v) => (typeof v === 'string' ? v : '');
const oneLine = (v, n) => str(v).replace(/\s+/gu, ' ').trim().slice(0, n);
const AUD = ['owner', 'person', 'group', 'public'];
function isoOf(now) {
  try {
    const raw = typeof now === 'function' ? now() : now;
    if (raw !== undefined && raw !== null) { const d = raw instanceof Date ? raw : new Date(raw); if (!Number.isNaN(d.getTime())) return d.toISOString(); }
  } catch { /* fallback */ }
  try { return new Date().toISOString(); } catch { return '1970-01-01T00:00:00.000Z'; }
}
function audOf(a) { return a && typeof a === 'object' && AUD.includes(a.kind) && (typeof a.id === 'string' || a.id === null) ? { kind: a.kind, id: a.id } : { kind: 'owner', id: null }; }
function summaryOf(items, source, what) {
  const lines = [`[look] source=${oneLine(source, 40) || 'unknown'} what=${oneLine(what, 40) || 'unknown'} n=${items.length}`];
  for (let i = 0; i < items.length; i += 1) {
    let it; try { it = items[i]; } catch { continue; }
    if (!it || typeof it !== 'object') continue;
    let title, author, url, desc, dur;
    try { title = oneLine(it.title, 120); author = oneLine(it.author ?? it.uploader, 60); url = oneLine(it.url, 300); desc = oneLine(it.desc ?? it.description, 200); dur = typeof it.durationSec === 'number' && Number.isFinite(it.durationSec) ? it.durationSec : null; }
    catch { continue; }
    lines.push(`- ${title} | ${author} | ${dur === null ? '-' : dur + 's'} | ${url} | ${desc}`.slice(0, 600));
  }
  let body = lines.join('\n');
  if (body.length > LOOK_BODY_MAX) { body = body.slice(0, LOOK_BODY_MAX - 12) + '\n…(truncated)'; if (body.length > LOOK_BODY_MAX) body = body.slice(0, LOOK_BODY_MAX); }
  return body;
}
/** 一屏 look 结果 → 一条 see 事件（过 validateEvent）；不改入参、永不抛。 */
export function buildLookEvents({ items, source, what, now, audience, taintRefs, toolUseId } = {}) {
  try {
    if (!Array.isArray(items) || items.length === 0) return [];
    const body = summaryOf(items, source, what);
    if (typeof body !== 'string' || body === '') return [];
    const tu = str(toolUseId), id = tu ? `${tu}:look` : `ev-look-${randomUUID()}`, ts = isoOf(now);
    const refs = Array.isArray(taintRefs) ? taintRefs.filter((r) => typeof r === 'string' && r !== '') : [];
    const taint_refs = refs.length > 0 ? [...new Set(refs)] : [`${tu || id}:look-source`];
    const ev = makeEvent({ id, turn_id: 'look', type: 'see', action: 'see', ts, recorded_at: ts, body, refs: [], tags: ['host-see', 'look', 'untrusted'], fidelity: 'summary', source: { kind: 'world', person_id: null }, audience: audOf(audience), taint: 'untrusted', taint_refs, inferred: false }, { now: () => new Date(ts) });
    return validateEvent(ev).ok ? [ev] : [];
  } catch { return []; }
}
/** 读账本 → 追加 see 事件（现账本写口）；坏/写失败 → {ok:false, why:'io'}，不抛。 */
export function ingestLookSeen({ items, source, what, deps, toolUseId } = {}) {
  try {
    if (!Array.isArray(items)) return { ok: false, why: 'io' };
    if (!deps || typeof deps !== 'object') return { ok: false, why: 'io' };
    const file = deps.file;
    if (typeof file !== 'string' || file === '') return { ok: false, why: 'io' };
    try { readEvents(file); } catch { return { ok: false, why: 'io' }; }
    if (items.length === 0) return { ok: true, event: null };
    const tu = typeof toolUseId === 'string' ? toolUseId : (typeof deps.toolUseId === 'string' ? deps.toolUseId : '');
    const events = buildLookEvents({ items, source, what, toolUseId: tu, now: typeof deps.now === 'function' ? deps.now : (deps.now ?? new Date()), audience: deps.audience, taintRefs: deps.taintRefs });
    if (events.length === 0) return { ok: false, why: 'io' };
    try { return { ok: true, event: openLedger({ file }).append(events[0]) }; } catch { return { ok: false, why: 'io' }; }
  } catch { return { ok: false, why: 'io' }; }
}
