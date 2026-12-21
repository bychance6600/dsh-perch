/**
 * 第 2 层只读查询补卡（R1）：她的日记清单（只读、不改账本、不参与派生）。
 * owner-only：reader 必须是可信 owner（viewer === 'owner' 且 instanceId 非空）；
 * 先过 filterVisible（不另造 ACL），再只留 isDiary 且未 deleted / tombstone / derived-invalidated 的原文；
 * ts 倒序（同 ts 按账本原序倒序），默认最多 100 条、上限 200 条；跳过坏行（缺 id/坏 ts/坏 body/坏 getter）；
 * 返回只含安全字段 { ok:true, items:[{id,ts,body,truncated}] }，不泄 tags / taint / refs / source / secret。
 * 纯函数：永不抛、只读、不读时钟、不改入参；空账本或无日记 → items:[]。
 */
import { filterVisible } from './visibility.js';
import { isDiary } from './capture.js';

export const DIARY_READ_DEFAULT_LIMIT = 100;
export const DIARY_READ_MAX_LIMIT = 200;
export const DIARY_READ_DEFAULT_MAXLEN = 2000;

const fail = (why) => ({ ok: false, why });
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
function isPlainObject(v) { if (v === null || typeof v !== 'object') return false; try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } }
function isArray(v) { try { return Array.isArray(v); } catch { return false; } }
const readProp = (o, k) => { try { return o[k]; } catch { return undefined; } };
function readOption(o, k) { try { if (o !== null && typeof o === 'object') return o[k]; } catch { /* 坏 options 按缺省 */ } return undefined; }

/** 她的日记：owner-only，按 ts 倒序；失败 { ok:false, why:'forbidden'|'bad-args' }。永不抛。 */
export function readDiaries(events, reader, options = {}) {
  try {
    if (!isPlainObject(reader)) return fail('forbidden');
    if (readProp(reader, 'viewer') !== 'owner' || !nonEmptyString(readProp(reader, 'instanceId'))) return fail('forbidden');
    if (!isArray(events)) return fail('bad-args');
    let length = 0; try { length = events.length; } catch { return fail('bad-args'); }
    const limitRaw = readOption(options, 'limit');
    const limit = limitRaw === undefined ? DIARY_READ_DEFAULT_LIMIT : limitRaw;
    if (!Number.isInteger(limit) || limit < 1 || limit > DIARY_READ_MAX_LIMIT) return fail('bad-args');
    const maxLenRaw = readOption(options, 'maxLen');
    const maxLen = maxLenRaw === undefined ? DIARY_READ_DEFAULT_MAXLEN : maxLenRaw;
    if (!Number.isInteger(maxLen) || maxLen < 1) return fail('bad-args');
    const grantsRaw = readOption(options, 'grants'); const grants = grantsRaw === undefined ? [] : grantsRaw;
    const nowRaw = readOption(options, 'now'); const now = nowRaw === undefined ? null : nowRaw;
    for (let i = 0; i < length; i += 1) { try { events[i]; } catch { return fail('bad-args'); } }
    let visible;
    try { visible = filterVisible(reader, events, { grants, now }); } catch { return fail('bad-args'); }
    if (!isArray(visible)) return fail('bad-args');
    // 删除 / 墓碑 / 失效：审计事件 refs 指向的原事件不再返回（只读视图，不改账本）。
    const gone = new Set();
    for (let i = 0; i < length; i += 1) {
      try {
        const e = events[i]; if (!isPlainObject(e)) continue;
        const t = readProp(e, 'type');
        if (t !== 'deleted' && t !== 'derived-invalidated') continue;
        const refs = readProp(e, 'refs'); if (!isArray(refs)) continue;
        for (let j = 0; j < refs.length; j += 1) { const r = readProp(refs, j); if (typeof r === 'string') gone.add(r); }
      } catch { /* 坏行跳过 */ }
    }
    const rows = []; const seenIds = new Set();
    let vlen = 0; try { vlen = visible.length; } catch { return fail('bad-args'); }
    for (let i = 0; i < vlen; i += 1) {
      let e; try { e = visible[i]; } catch { continue; }
      try {
        if (!isPlainObject(e)) continue;
        const type = readProp(e, 'type');
        if (type === 'deleted' || type === 'tombstone' || type === 'derived-invalidated' || type === 'derived') continue;
        if (!isDiary(e)) continue;
        const tags = readProp(e, 'tags');
        if (isArray(tags) && (tags.includes('deleted') || tags.includes('tombstone'))) continue;
        const id = readProp(e, 'id'); const ts = readProp(e, 'ts'); const body = readProp(e, 'body');
        if (!nonEmptyString(id) || seenIds.has(id)) continue;
        if (gone.has(id)) continue;
        if (typeof ts !== 'string' || typeof body !== 'string' || body.trim() === '') continue;
        const ms = Date.parse(ts); if (!Number.isFinite(ms)) continue;
        seenIds.add(id);
        rows.push({ id, ts, body, ms, i });
      } catch { /* 坏行跳过 */ }
    }
    rows.sort((a, b) => (a.ms !== b.ms ? b.ms - a.ms : b.i - a.i));
    const items = [];
    for (let k = 0; k < rows.length && items.length < limit; k += 1) {
      const r = rows[k]; const truncated = r.body.length > maxLen;
      items.push({ id: r.id, ts: r.ts, body: truncated ? r.body.slice(0, maxLen) : r.body, truncated });
    }
    return { ok: true, items };
  } catch { return fail('bad-args'); }
}
