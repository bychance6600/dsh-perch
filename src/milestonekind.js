/**
 * 第 2 层 · 里程碑 kind（core-200）：六类各取最早一条（时间 + 原话/引用）。
 * 不凑数、不推断（不扫正文正则）、不做进度条/不数个数；只从可见、非 diary 事件派生。
 * 纯函数、只读、永不抛、不改入参；selfpage 自标里程碑单列，本模块不混。
 */
import { scopeOf } from './acl.js';
import { isDiary } from './capture.js';
import { pairDeliveries } from './deliverysemantics.js';

export const MILESTONE_KINDS = Object.freeze(['first-memory', 'first-reflection', 'first-promise', 'first-repair', 'first-proactive', 'first-person']);
export const MILESTONE_KIND_LABELS = Object.freeze({
  'first-memory': '第一条记忆', 'first-reflection': '第一次反思', 'first-promise': '第一次承诺',
  'first-repair': '第一次和好', 'first-proactive': '第一次主动开口', 'first-person': '认识第一个人',
});
const isPlain = (v) => { if (v === null || typeof v !== 'object') return false; try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const read = (o, k) => { try { return o[k]; } catch { return undefined; } };
const str = (v) => typeof v === 'string' && v.trim() !== '';
const msOf = (ts) => { if (typeof ts !== 'string') return undefined; const m = Date.parse(ts); return Number.isNaN(m) ? undefined : m; };
const clip = (b) => { const s = typeof b === 'string' ? b : ''; return s.length > 200 ? s.slice(0, 200) : s; };
function tagsOf(e) { const t = read(e, 'tags'); return Array.isArray(t) ? t : []; }
/** 事件里可识别的人：audience.kind==='person' → audience.id；否则 source.kind==='other' → source.person_id；否则 sender.id。 */
function personOf(e) {
  const a = read(e, 'audience');
  if (isPlain(a) && read(a, 'kind') === 'person') { const id = read(a, 'id'); if (str(id)) return id; }
  const s = read(e, 'source');
  if (isPlain(s) && read(s, 'kind') === 'other') { const pid = read(s, 'person_id'); if (str(pid)) return pid; }
  const sender = read(e, 'sender');
  if (isPlain(sender)) { const sid = read(sender, 'id'); if (str(sid)) return sid; }
  return null;
}
/** 六类各取最早一条 → {ok:true, items:[{id:'mk:<kind>', kind, label, at, quote, refs}]}；坏 events → {ok:false, items:[]}。 */
export function deriveMilestoneKinds(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return { ok: false, items: [] };
    let length = 0; try { length = events.length; } catch { return { ok: false, items: [] }; }
    const allowedRaw = read(opts, 'allowedScopes');
    const allowed = Array.isArray(allowedRaw) ? new Set(allowedRaw.filter((s) => typeof s === 'string')) : null;
    const filterRaw = read(opts, 'filter'); const filter = typeof filterRaw === 'function' ? filterRaw : null;
    const names = read(opts, 'names');
    const vis = [];
    for (let i = 0; i < length; i += 1) {
      let e; try { e = events[i]; } catch { continue; }
      if (!isPlain(e)) continue;
      try {
        if (isDiary(e)) continue;
        if (!str(read(e, 'id'))) continue;
        const ts = read(e, 'ts'); const ms = msOf(ts); if (ms === undefined) continue;
        if (allowed !== null) { const sc = scopeOf(read(e, 'audience')); if (sc === null || !allowed.has(sc)) continue; }
        if (filter !== null && !filter(e)) continue;
        vis.push({ e, ms, ts });
      } catch { /* 坏事件跳过 */ }
    }
    const best = {};
    const keep = (kind, v, extra) => { const cur = best[kind]; if (cur === undefined || v.ms < cur.ms) best[kind] = { ...v, ...extra }; };
    for (let i = 0; i < vis.length; i += 1) {
      const v = vis[i]; const e = v.e;
      try {
        const tags = tagsOf(e); const type = read(e, 'type'); const body = read(e, 'body');
        const base = { ms: v.ms, ts: v.ts, body };
        if (type === 'judgment') keep('first-memory', v, base);
        if (tags.includes('reflect')) keep('first-reflection', v, base);
        if (tags.includes('promise') || read(e, 'promise') === true) keep('first-promise', v, base);
        if (type === 'repair-accepted') keep('first-repair', v, base);
        const pid = personOf(e);
        if (pid !== null) keep('first-person', v, { pid });
      } catch { /* 坏事件跳过 */ }
    }
    let proactive = null;
    const list = vis.map((v) => v.e);
    for (const d of pairDeliveries(list)) {
      try {
        if (!isPlain(d) || read(d, 'outcome') !== 'delivered') continue;
        const intent = read(d, 'intent'); const attempt = read(d, 'attempt'); const result = read(d, 'result');
        if (!isPlain(intent) || !isPlain(attempt) || !isPlain(result)) continue;
        if (read(intent, 'turn_id') === 'tools' || tagsOf(intent).includes('reply')) continue;
        const at = read(attempt, 'ts'); const ms = msOf(at); if (ms === undefined) continue;
        const refs = [read(intent, 'id'), read(attempt, 'id'), read(result, 'id')];
        if (!refs.every(str)) continue;
        if (proactive === null || ms < proactive.ms) proactive = { ms, at, quote: clip(read(attempt, 'body')), refs };
      } catch { /* 坏投递跳过 */ }
    }
    const found = [];
    for (const kind of ['first-memory', 'first-reflection', 'first-promise', 'first-repair']) {
      const b = best[kind]; if (b !== undefined) found.push({ kind, ms: b.ms, at: b.ts, quote: clip(b.body), refs: [b.e.id] });
    }
    if (proactive !== null) found.push({ kind: 'first-proactive', ms: proactive.ms, at: proactive.at, quote: proactive.quote, refs: proactive.refs });
    const person = best['first-person'];
    if (person !== undefined) {
      let quote = person.pid;
      if (names !== null && typeof names === 'object') { const n = read(names, person.pid); if (str(n)) quote = n; }
      found.push({ kind: 'first-person', ms: person.ms, at: person.ts, quote, refs: [person.e.id] });
    }
    const rank = (k) => MILESTONE_KINDS.indexOf(k);
    found.sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : rank(a.kind) - rank(b.kind)));
    return { ok: true, items: found.map((x) => ({ id: 'mk:' + x.kind, kind: x.kind, label: MILESTONE_KIND_LABELS[x.kind], at: x.at, quote: x.quote, refs: x.refs })) };
  } catch { return { ok: false, items: [] }; }
}
/** 六类存在项 → 星图节点：{id:'milestone:<kind>', kind:'milestone', label, quote, body, at, refs, milestoneKind, ring:true}。永不抛。 */
export function milestoneKindNodes(events, opts = {}) {
  try {
    const r = deriveMilestoneKinds(events, opts);
    if (r.ok !== true) return [];
    const out = [];
    for (let i = 0; i < r.items.length; i += 1) {
      const it = r.items[i];
      out.push({
        id: 'milestone:' + it.kind, kind: 'milestone', label: it.label, quote: it.quote, body: it.quote,
        at: it.at, refs: it.refs.slice(), milestoneKind: it.kind, ring: true,
      });
    }
    return out;
  } catch { return []; }
}
