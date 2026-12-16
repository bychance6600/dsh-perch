/**
 * 第 7 层后批 · 便利贴 core（core-202）：留话写入标记资格（isOwnerNote）、
 * 主人便利贴清单（readOwnerNotes：ACL 先行、只列清单不含正文、源记录删/撤销即消失）、
 * 已读持久（独立文件 notes-read.json，不写账本、不进模型上下文）。
 * 零依赖；注入 fsImpl/now；永不抛、不改入参。
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { scopeOf } from './acl.js';
import { isDiary } from './capture.js';

export const NOTE_TAGS = Object.freeze({ leave: 'leave', toOwner: 'to:owner', noActive: 'no-active-conversation' });
/** item.tags 只放行这三枚非敏感标记；其它附加 tag（secret:/account:/channel: 等）不进清单。 */
export const NOTE_PUBLIC_TAGS = Object.freeze([NOTE_TAGS.leave, NOTE_TAGS.toOwner, NOTE_TAGS.noActive]);
const NOTE_TYPE = 'speech-intent';
const DEFAULT_SCOPES = ['public', 'owner'];
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const fsFor = (f) => (f && typeof f === 'object' ? f : fs);

/** 是不是主人便利贴：只认写入时标记（leave + to:owner + no-active-conversation）、speech-intent、audience owner；给了 allowedScopes 时先看 ACL（scopeOf(audience) ∈ allowedScopes）。不推断（旧事件缺标记 false）。永不抛。 */
export function isOwnerNote(event, opts = {}) {
  try {
    if (!isObj(event) || !isObj(opts)) return false;
    const aud = event.audience;
    if (opts.allowedScopes !== undefined) {
      if (!Array.isArray(opts.allowedScopes)) return false;
      const scope = scopeOf(aud);
      if (scope === null || !opts.allowedScopes.includes(scope)) return false;
    }
    if (event.type !== NOTE_TYPE) return false;
    const tags = event.tags;
    if (!Array.isArray(tags)) return false;
    for (const t of [NOTE_TAGS.leave, NOTE_TAGS.toOwner, NOTE_TAGS.noActive]) if (!tags.includes(t)) return false;
    return isObj(aud) && aud.kind === 'owner';
  } catch { return false; }
}

/** 主人便利贴清单：可信 owner reader（{viewer:'owner', instanceId 非空串}）+ allowedScopes 含 'owner'，否则 forbidden 不给任何数据；只列 qualifies 且未删/未失效/非 diary 的留话；ts 降序（同 ts 按账本原序倒序）；limit 1..200 默认 50；item {id, ts, source, refs, qualifies:true, tags} 不含 body。永不抛。 */
export function readOwnerNotes(args = {}) {
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args' };
    let events, reader, allowedScopes, limit;
    try { ({ events, reader, allowedScopes, limit } = args); } catch { return { ok: false, why: 'bad-args' }; }
    let viewer, instanceId;
    try {
      if (!isObj(reader)) return { ok: false, why: 'forbidden' };
      viewer = reader.viewer; instanceId = reader.instanceId;
    } catch { return { ok: false, why: 'forbidden' }; }
    if (viewer !== 'owner' || !nonEmpty(instanceId)) return { ok: false, why: 'forbidden' };
    const scopes = allowedScopes === undefined ? DEFAULT_SCOPES : allowedScopes;
    if (!Array.isArray(scopes) || !scopes.includes('owner')) return { ok: false, why: 'forbidden' };
    if (!Array.isArray(events)) return { ok: false, why: 'bad-args' };
    const cap = Number.isInteger(limit) && limit >= 1 && limit <= 200 ? limit : 50;
    const n = events.length;
    const gone = new Set();
    for (let i = 0; i < n; i += 1) {
      const e = events[i];
      if (!isObj(e)) continue;
      const refs = e.refs;
      if ((e.type === 'deleted' || e.type === 'derived-invalidated') && Array.isArray(refs)) {
        for (let j = 0; j < refs.length; j += 1) if (typeof refs[j] === 'string') gone.add(refs[j]);
      }
    }
    const rows = [];
    for (let i = 0; i < n; i += 1) {
      const e = events[i];
      if (!isObj(e) || !isOwnerNote(e, { allowedScopes: scopes })) continue;
      if (!nonEmpty(e.id) || gone.has(e.id)) continue;
      let diary = false; try { diary = isDiary(e); } catch { diary = false; }
      if (diary) continue;
      const ms = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
      rows.push({ e, i, ms: Number.isFinite(ms) ? ms : -Infinity });
    }
    rows.sort((a, b) => (a.ms !== b.ms ? b.ms - a.ms : b.i - a.i));
    const items = []; const take = Math.min(cap, rows.length);
    for (let k = 0; k < take; k += 1) {
      try {
        const e = rows[k].e; const src = e.source;
        const tags = [];
        if (Array.isArray(e.tags)) for (const t of e.tags) if (NOTE_PUBLIC_TAGS.includes(t) && !tags.includes(t)) tags.push(t);
        items.push({
          id: e.id, ts: e.ts,
          source: isObj(src) ? { ...src } : null,
          refs: Array.isArray(e.refs) ? e.refs.slice() : [],
          qualifies: true,
          tags,
        });
      } catch { /* 坏项跳过 */ }
    }
    return { ok: true, items, count: items.length };
  } catch { return { ok: false, why: 'forbidden' }; }
}

/** 已读持久文件路径：`<root>/notes-read.json`。永不抛。 */
export function notesReadFile(root) {
  try { return join(String(root ?? ''), 'notes-read.json'); } catch { return ''; }
}

/** 读已读清单：不存在 → {ok:true, read:[]}；坏 JSON/非数组 → {ok:true, read:[], corrupt:true}（不静默覆盖）；去重保序；读失败 → {ok:false, why:'io'}。永不抛。 */
export function readNotesRead(args = {}) {
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args' };
    const { file, fsImpl } = args;
    if (!nonEmpty(file)) return { ok: false, why: 'bad-args' };
    const fsi = fsFor(fsImpl);
    let raw;
    try { raw = fsi.readFileSync(file, 'utf8'); }
    catch (e) { return e && e.code === 'ENOENT' ? { ok: true, read: [] } : { ok: false, why: 'io' }; }
    let data;
    try { data = JSON.parse(raw); } catch { return { ok: true, read: [], corrupt: true }; }
    if (!isObj(data) || !Array.isArray(data.read)) return { ok: true, read: [], corrupt: true };
    const read = []; const seen = new Set();
    for (let i = 0; i < data.read.length; i += 1) {
      const id = data.read[i];
      if (nonEmpty(id) && !seen.has(id)) { seen.add(id); read.push(id); }
    }
    return { ok: true, read };
  } catch { return { ok: false, why: 'io' }; }
}

/** 记一条已读：id 非空串；合并已有 + 新 id（去重保序，重复 mark 不增）；原子写（tmp+rename，目录 0700，文件 0600，内容 {version:1, read:[...]}）；坏文件不静默覆盖（io）；写失败 → io。永不抛。 */
export function markNoteRead(args = {}) {
  let tmp = null; let fsi = fs;
  try {
    if (!isObj(args)) return { ok: false, why: 'bad-args' };
    let file, id, now;
    try { ({ file, id, now, fsImpl: fsi } = args); } catch { return { ok: false, why: 'bad-args' }; }
    if (!nonEmpty(file) || !nonEmpty(id)) return { ok: false, why: 'bad-args' };
    fsi = fsFor(fsi);
    const cur = readNotesRead({ file, fsImpl: fsi });
    if (!cur.ok || cur.corrupt) return { ok: false, why: 'io' };
    if (cur.read.includes(id)) return { ok: true, read: cur.read };
    const read = cur.read.concat(id);
    let tag = '0';
    try { const v = typeof now === 'function' ? now() : now; const t = v instanceof Date ? v.getTime() : new Date(v).getTime(); if (Number.isFinite(t)) tag = String(t); } catch { /* 坏 now 不影响 */ }
    try {
      fsi.mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      tmp = `${file}.tmp-${process.pid}-${tag}-${randomUUID()}`;
      fsi.writeFileSync(tmp, JSON.stringify({ version: 1, read }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { if (typeof fsi.chmodSync === 'function') fsi.chmodSync(tmp, 0o600); } catch { /* Windows 可忽略 */ }
      fsi.renameSync(tmp, file); tmp = null;
    } catch {
      if (tmp) { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } }
      return { ok: false, why: 'io' };
    }
    return { ok: true, read };
  } catch {
    if (tmp) { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } }
    return { ok: false, why: 'io' };
  }
}

/** UI 用：已读 id 数组（readNotesRead 的 read）；坏/不存在 → []。永不抛。 */
export function listReadNoteIds(args = {}) {
  try { const r = readNotesRead(args); return r.ok ? r.read : []; } catch { return []; }
}
