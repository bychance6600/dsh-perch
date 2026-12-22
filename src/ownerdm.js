/**
 * 第 7 层后批 · 主动查阅私聊 core（core-203）：ownerDmReaderOk / readOwnerDm（ACL 先行，只 person:* 私聊，
 * 排除 diary/deleted/失效，from/to/person/keyword 过滤，ts 升序同 ts 账本序，cursor 分页）/ filtersForAudit；永不抛、不改入参。
 */
import { scopeOf } from './acl.js';
import { isDiary } from './capture.js';
const isPlain = (v) => { try { if (v === null || typeof v !== 'object') return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
function msOf(v) {
  try {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const m = v instanceof Date ? v.getTime() : typeof v === 'string' && v.trim() !== '' ? Date.parse(v) : NaN;
    return Number.isFinite(m) ? m : null;
  } catch { return null; }
}
function decodeCursor(text) {
  try {
    if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
    const o = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    return isPlain(o) && Number.isInteger(o.offset) && o.offset >= 0 ? o.offset : null;
  } catch { return null; }
}
const encodeCursor = (offset) => Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url');
/** owner 可信宿主 reader：普通对象、viewer==='owner'、instanceId 非空串；否则 false。永不抛。 */
export function ownerDmReaderOk(reader) {
  try { return isPlain(reader) && reader.viewer === 'owner' && nonEmpty(reader.instanceId); } catch { return false; }
}
/** 只留审计筛选字段 {from,to,person,keyword}：缺省省略；from/to 原串或 ISO；坏 filters → {}。永不抛。 */
export function filtersForAudit(filters) {
  try {
    if (!isPlain(filters)) return {};
    const out = {};
    for (const k of ['from', 'to']) {
      const v = filters[k]; const m = v === undefined ? null : msOf(v);
      if (m === null) continue;
      out[k] = typeof v === 'string' ? v : new Date(m).toISOString();
    }
    if (nonEmpty(filters.person)) out.person = filters.person;
    if (typeof filters.keyword === 'string' && filters.keyword !== '') out.keyword = filters.keyword;
    return out;
  } catch { return {}; }
}
/** 主人查私聊：成功 {ok:true, items, count, cursor}；失败 {ok:false, why}（forbidden/bad-args/bad-filter/bad-cursor）。永不抛。 */
export function readOwnerDm(args = {}) {
  try {
    if (!isPlain(args)) return { ok: false, why: 'forbidden' };
    let events, reader, filters, opts;
    try { ({ events, reader, filters, opts } = args); } catch { return { ok: false, why: 'forbidden' }; }
    if (!ownerDmReaderOk(reader)) return { ok: false, why: 'forbidden' };
    if (!Array.isArray(events)) return { ok: false, why: 'bad-args' };
    if (filters !== undefined && filters !== null && !isPlain(filters)) return { ok: false, why: 'bad-args' };
    const f = filters == null ? {} : filters; const o = isPlain(opts) ? opts : {};
    const maxLimit = Number.isInteger(o.maxLimit) && o.maxLimit >= 1 && o.maxLimit <= 50 ? o.maxLimit : 50;
    let limit = Math.min(20, maxLimit);
    if (f.limit !== undefined) { if (!Number.isInteger(f.limit) || f.limit < 1 || f.limit > maxLimit) return { ok: false, why: 'bad-filter' }; limit = f.limit; }
    let fromMs = null; let toBound = null; let personId = null; let keyword = null;
    if (f.from !== undefined) { fromMs = msOf(f.from); if (fromMs === null) return { ok: false, why: 'bad-filter' }; }
    if (f.to !== undefined) { toBound = msOf(f.to); if (toBound === null) return { ok: false, why: 'bad-filter' }; }
    if (f.person !== undefined) {
      if (typeof f.person !== 'string') return { ok: false, why: 'bad-filter' };
      personId = f.person.startsWith('person:') ? f.person.slice(7) : f.person;
      if (!nonEmpty(personId)) return { ok: false, why: 'bad-filter' };
    }
    if (f.keyword !== undefined) { if (typeof f.keyword !== 'string') return { ok: false, why: 'bad-filter' }; keyword = f.keyword === '' ? null : f.keyword.toLowerCase(); }
    let offset = 0;
    if (f.cursor !== undefined && f.cursor !== null) { offset = decodeCursor(f.cursor); if (offset === null) return { ok: false, why: 'bad-cursor' }; }
    const n = events.length; const gone = new Set();
    for (let i = 0; i < n; i += 1) {
      try {
        const e = events[i];
        if (!isPlain(e) || (e.type !== 'deleted' && e.type !== 'derived-invalidated')) continue;
        if (Array.isArray(e.refs)) for (const r of e.refs) if (typeof r === 'string' && r !== '') gone.add(r);
      } catch { /* 坏事件跳过 */ }
    }
    const rows = [];
    for (let i = 0; i < n; i += 1) {
      try {
        const e = events[i];
        if (!isPlain(e) || e.type === 'deleted' || e.type === 'derived-invalidated') continue;
        const aud = e.audience;
        if (scopeOf(aud) === null || aud.kind !== 'person' || !nonEmpty(aud.id)) continue;
        if (!nonEmpty(e.id) || gone.has(e.id) || isDiary(e) || typeof e.body !== 'string') continue;
        const ms = msOf(e.ts); if (ms === null) continue;
        if (fromMs !== null && ms < fromMs) continue;
        if (toBound !== null && ms > toBound) continue;
        if (personId !== null && aud.id !== personId) continue;
        if (keyword !== null && !e.body.toLowerCase().includes(keyword)) continue;
        rows.push({ e, i, ms, personRef: aud.id });
      } catch { /* 坏事件跳过 */ }
    }
    rows.sort((a, b) => (a.ms !== b.ms ? a.ms - b.ms : a.i - b.i));
    const count = rows.length;
    if (offset > count) return { ok: false, why: 'bad-cursor' };
    const items = [];
    for (let k = offset; k < Math.min(offset + limit, count); k += 1) {
      try {
        const { e, personRef } = rows[k]; const src = e.source; const rf = e.refs;
        items.push({ id: e.id, ts: e.ts, personRef, body: e.body, source: isPlain(src) ? { ...src } : null, refs: Array.isArray(rf) ? rf.slice() : [] });
      } catch { /* 坏项跳过 */ }
    }
    const next = offset + items.length;
    return { ok: true, items, count, cursor: next < count ? encodeCursor(next) : null };
  } catch { return { ok: false, why: 'forbidden' }; }
}
