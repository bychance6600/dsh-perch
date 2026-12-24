/** 第 5 层 · 表情媒体库写盘（core-188）：`<root>/media/stickers/<yyyymmdd>/<id>_<source>.<ext>` + index.json 原子索引；零依赖、永不抛。 */
import fs from 'node:fs';
import { join, resolve, dirname, relative, sep, isAbsolute, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { collectSticker, evictStickers, visibilityForScope, useSticker } from './stickers.js';
export const STICKER_BYTES_MAX = 5 * 1024 * 1024;
export const STICKER_INDEX_VERSION = 1;
const pickFs = (v) => (v && typeof v === 'object' ? v : fs);
const BAD = (why = 'bad-input') => ({ ok: false, why });
const outsideError = () => { const e = new Error('outside-media'); e.code = 'outside-media'; return e; };
const isOutside = (e) => !!(e && e.code === 'outside-media');
function canon(f, p) {
  let cur = resolve(p); const tail = [];
  for (;;) {
    try { const rp = typeof f.realpathSync === 'function' ? f.realpathSync(cur) : cur; return join(rp, ...tail); } catch { /* 不存在：向上找已存在祖先 */ }
    const parent = dirname(cur);
    if (parent === cur) return join(cur, ...tail);
    tail.unshift(basename(cur)); cur = parent;
  }
}
/** `<root>/media` 的真实路径：存在须真身就是 `<rootReal>/media`（软链/junction 指向外 → null）；不存在按 `<rootReal>/media` 预拼。 */
function safeMedia(f, root) {
  if (typeof root !== 'string' || root.trim() === '') return null;
  const expected = join(canon(f, root), 'media'); let real = null;
  try { real = f.realpathSync(join(root, 'media')); } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return null; }
  return real === null ? expected : real === expected ? expected : null;
}
/** target 必须词法在 `<root>/media` 下且「最近存在祖先 realpath + 余段」也在 media 真实路径下；否则 null。永不抛。 */
function guardPath(f, root, target) {
  try {
    if (typeof target !== 'string' || target === '') return null;
    const media = safeMedia(f, root); if (media === null) return null;
    if (!resolve(target).startsWith(resolve(root, 'media') + sep)) return null;
    const realT = canon(f, target);
    return realT.startsWith(media + sep) ? { media, target: realT } : null;
  } catch { return null; }
}
/** target 的真实路径必须在 `<root>/media` 内（`..`/软链/junction 逃逸拒）；坏入参 false。永不抛。 */
export function isInsideMedia(root, target, fsImpl) {
  try { return guardPath(pickFs(fsImpl), root, target) !== null; } catch { return false; }
}
/** png/jpg/jpeg/gif/webp → 对应扩展名；未知 → 'bin'。永不抛。 */
export function stickerExt(mimeOrName) {
  try {
    if (typeof mimeOrName !== 'string') return 'bin';
    const s = mimeOrName.toLowerCase();
    if (s.includes('png')) return 'png';
    if (s.includes('jpeg') || s.includes('jpg')) return 'jpg';
    if (s.includes('gif')) return 'gif';
    if (s.includes('webp')) return 'webp';
    return 'bin';
  } catch { return 'bin'; }
}
const cleanSource = (v) => { const s = typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '') : ''; return s.length > 0 ? s : 'qq'; };
const cleanId = (v) => { const s = typeof v === 'string' ? v.replace(/[^A-Za-z0-9_-]/g, '') : ''; return s.length > 0 ? s : 'st_unknown'; };
/** `<id>_<source>.<ext>`：id/source 只留 [A-Za-z0-9_-]（防路径段）；ext 取 mime/ext。永不抛。 */
export function stickerFilename(sticker, source = 'qq') {
  const s = sticker && typeof sticker === 'object' ? sticker : {};
  const ext = stickerExt(typeof s.mime === 'string' ? s.mime : typeof s.ext === 'string' ? s.ext : '');
  return `${cleanId(s.id)}_${cleanSource(source)}.${ext}`;
}
const utcDay = (ms) => { const d = new Date(typeof ms === 'number' && Number.isFinite(ms) ? ms : NaN); if (Number.isNaN(d.getTime())) return '19700101'; const p = (n) => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`; };
/** `<root>/media/stickers/<addedAt 的 UTC yyyymmdd>/<id>_<source>.<ext>`；坏入参 → ''。永不抛。 */
export function mediaPathFor(root, sticker, ext) {
  try {
    if (typeof root !== 'string' || root.trim() === '' || !sticker || typeof sticker !== 'object') return '';
    const e = typeof ext === 'string' && /^[A-Za-z0-9]+$/.test(ext) ? ext : stickerExt(sticker.mime);
    return join(root, 'media', 'stickers', utcDay(sticker.addedAt), `${cleanId(sticker.id)}_${cleanSource(sticker.source)}.${e}`);
  } catch { return ''; }
}
/** 索引路径 `<root>/media/stickers/index.json`；坏 root → ''。永不抛。 */
export function stickerLibPath(root) { return typeof root === 'string' && root !== '' ? join(root, 'media', 'stickers', 'index.json') : ''; }
/** 读索引 → 条目数组；不存在/坏 JSON/坏结构/越界（media 软链或索引软链指外）→ []（不建文件）。永不抛。 */
export function loadStickerLibrary(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl);
    const p = stickerLibPath(o.root); if (!p || !guardPath(f, o.root, p)) return [];
    const j = JSON.parse(f.readFileSync(p, 'utf8')); if (!j || typeof j !== 'object' || !Array.isArray(j.stickers)) return [];
    return j.stickers.filter((s) => s && typeof s === 'object' && !Array.isArray(s));
  } catch { return []; }
}
function writeIndex(f, root, library) {
  const idx = stickerLibPath(root), dir = dirname(idx);
  if (!guardPath(f, root, idx)) throw outsideError(); f.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!guardPath(f, root, dir)) throw outsideError(); const tmp = `${idx}.tmp-${process.pid}-${Date.now()}`; if (!guardPath(f, root, tmp)) throw outsideError();
  try { f.writeFileSync(tmp, JSON.stringify({ version: STICKER_INDEX_VERSION, stickers: library }), { mode: 0o600 }); f.renameSync(tmp, idx); }
  catch (e) { try { f.unlinkSync(tmp); } catch { /* 清理失败忽略 */ } throw e; }
}
function dropEvicted(f, root, evicted) {
  for (const ev of Array.isArray(evicted) ? evicted : []) {
    try {
      const rp = ev && typeof ev.relPath === 'string' ? ev.relPath : ev && typeof ev.path === 'string' ? ev.path : null;
      if (!rp) continue; const abs = isAbsolute(rp) ? rp : resolve(root, rp);
      if (guardPath(f, root, abs)) { try { f.unlinkSync(abs); } catch { /* 已不存在 */ } }
    } catch { /* 坏条目跳过 */ }
  }
}
/** 存一张：sha256 → id；去重；目录 0700/文件 0600 wx；越界拒；淘汰删 media 内文件；索引原子写。永不抛。 */
export function saveSticker(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl), root = o.root;
    if (typeof root !== 'string' || root.trim() === '') return BAD();
    const input = o.input && typeof o.input === 'object' && !Array.isArray(o.input) ? o.input : {};
    const val = (k) => (o[k] !== undefined ? o[k] : input[k]);
    const bytes = o.bytes;
    if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > STICKER_BYTES_MAX) return BAD();
    const rawNow = o.now !== undefined ? o.now : input.now !== undefined ? input.now : Date.now();
    const nowMs = rawNow instanceof Date ? rawNow.getTime() : typeof rawNow === 'number' ? rawNow : NaN;
    if (!Number.isFinite(nowMs)) return BAD();
    const mime = typeof val('mime') === 'string' ? val('mime') : null, channel = typeof val('channel') === 'string' ? val('channel') : null;
    const scope = typeof val('scope') === 'string' ? val('scope') : null, label = typeof val('label') === 'string' ? val('label') : null;
    const caption = typeof val('caption') === 'string' ? val('caption') : '';
    if (visibilityForScope(scope) === 'none') return BAD(); // scope 缺失/未知 → bad-input，不落盘不建索引
    const hex = createHash('sha256').update(bytes).digest('hex'), id = `st_${hex.slice(0, 16)}`;
    const abs = mediaPathFor(root, { id, addedAt: nowMs, mime, source: val('source') }, stickerExt(mime));
    if (!abs || !guardPath(f, root, abs) || !guardPath(f, root, stickerLibPath(root))) return BAD('outside-media');
    const library = loadStickerLibrary({ root, fsImpl: f });
    const dup = library.find((s) => s && s.fingerprint === hex);
    if (dup) return { ok: true, library, status: 'deduped', sticker: dup };
    const relPath = relative(resolve(root), resolve(abs)).split(sep).join('/');
    let existed = false;
    try { f.mkdirSync(dirname(abs), { recursive: true, mode: 0o700 }); f.writeFileSync(abs, bytes, { mode: 0o600, flag: 'wx' }); }
    catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
      let same = false;
      try { same = Buffer.compare(Buffer.from(f.readFileSync(abs)), Buffer.from(bytes)) === 0; } catch { /* 读失败当不同 */ }
      if (!same) return BAD('io');
      existed = true;
    }
    const col = collectSticker(library, { fingerprint: hex, channel, scope, mime, label, caption, relPath }, nowMs, { limit: o.limit, idleDays: o.idleDays });
    if (!col.ok) { if (!existed) { try { f.unlinkSync(abs); } catch { /* 回滚失败忽略 */ } } return BAD(); }
    const enriched = col.library.map((s) => (s && s.fingerprint === hex ? { ...s, caption, relPath } : s));
    dropEvicted(f, root, col.evicted);
    writeIndex(f, root, enriched);
    return { ok: true, library: enriched, status: col.status, sticker: enriched.find((s) => s && s.fingerprint === hex) || col.sticker, evicted: col.evicted || [] };
  } catch (e) { return BAD(isOutside(e) ? 'outside-media' : 'io'); }
}
/** 无 index.json（或索引为空/损坏但目录里有文件）时扫各 `<yyyymmdd>` 目录重建最小条目并写回索引；已有非空索引直接用；越界/软链拒。
 * 现代文件名 `<id>_<source>.<ext>`（id 以 st_ 开头）scope 未知 → none（不可发，失败关闭）；
 * 旧版文件名 `<hex>_qq.<ext>`（无 st_ 前缀、无来源 scope）按旧版全局表情归 public，才会被召回/可发。永不抛。 */
export function rebuildStickerLibrary(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl), root = o.root;
    if (typeof root !== 'string' || root.trim() === '') return { ...BAD(), library: [] };
    const idx = stickerLibPath(root), base = join(root, 'media', 'stickers');
    if (safeMedia(f, root) === null || !guardPath(f, root, idx) || !guardPath(f, root, base)) return { ...BAD('outside-media'), library: [] };
    let has = false; try { f.readFileSync(idx); has = true; } catch { has = false; }
    if (has) {
      const existing = loadStickerLibrary({ root, fsImpl: f });
      if (existing.length > 0) return { ok: true, library: existing };
      // 空索引不再自锁：继续扫目录重建（有旧文件时写回）。
    }
    const out = [], seen = new Set(); let entries = [];
    try { entries = f.readdirSync(base, { withFileTypes: true }); } catch { return { ok: true, library: [] }; }
    for (const d of entries) {
      const dn = typeof d === 'string' ? d : d.name;
      if (!/^\d{8}$/.test(dn) || (typeof d !== 'string' && typeof d.isDirectory === 'function' && !d.isDirectory())) continue;
      let files = []; try { files = f.readdirSync(join(base, dn)); } catch { continue; }
      for (const fn of files) {
        const raw = String(fn);
        const modern = /^(st_[A-Za-z0-9]+)_([A-Za-z0-9_-]+)\.([A-Za-z0-9]+)$/.exec(raw);
        const legacy = modern ? null : /^([A-Za-z0-9]{8,64})_([A-Za-z0-9_-]+)\.(png|jpe?g|gif|webp)$/i.exec(raw);
        if (!modern && !legacy) continue;
        const id = modern ? modern[1] : `st_${legacy[1]}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const ext = (modern ? modern[3] : legacy[3]).toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : null;
        const t = Date.UTC(+dn.slice(0, 4), +dn.slice(4, 6) - 1, +dn.slice(6, 8));
        const scope = modern ? null : 'public';
        out.push({
          id, fingerprint: modern ? modern[1].slice(3) : legacy[1], channel: modern ? null : legacy[2],
          scope, visibility: scope === null ? 'none' : 'public', mime, label: null, caption: '',
          addedAt: Number.isFinite(t) ? t : 0, lastUsedAt: null, usedCount: 0, relPath: `media/stickers/${dn}/${raw}`,
        });
      }
    }
    writeIndex(f, root, out);
    return { ok: true, library: out };
  } catch (e) { return { ...BAD(isOutside(e) ? 'outside-media' : 'io'), library: [] }; }
}
/** 删一张：索引移除条目 + 只删 media 内文件（guardPath 防逃逸）+ 原子写索引；坏参/不存在/越界/io 均不抛。 */
export function removeSticker(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl), root = o.root, id = o.id;
    if (typeof root !== 'string' || root.trim() === '' || typeof id !== 'string' || id.trim() === '') return BAD('bad-args');
    if (!guardPath(f, root, stickerLibPath(root))) return BAD('outside-media');
    const library = loadStickerLibrary({ root, fsImpl: f });
    const hit = library.find((s) => s && s.id === id);
    if (!hit) return BAD('not-found');
    const rp = typeof hit.relPath === 'string' && hit.relPath !== '' ? hit.relPath : typeof hit.path === 'string' && hit.path !== '' ? hit.path : mediaPathFor(root, hit);
    const abs = typeof rp === 'string' && rp !== '' ? (isAbsolute(rp) ? rp : resolve(root, rp)) : '';
    const g = abs ? guardPath(f, root, abs) : null;
    if (!g) return BAD('outside-media');
    const next = library.filter((s) => !(s && s.id === id));
    writeIndex(f, root, next);
    try { f.unlinkSync(g.target); } catch { /* 索引已无条目，文件删不掉不致命 */ }
    return { ok: true, removed: true, library: next };
  } catch (e) { return BAD(isOutside(e) ? 'outside-media' : 'io'); }
}
/** 淘汰（30 天/上限）+ 删 media 内被淘汰文件 + 写索引；越界/软链拒。永不抛。 */
export function pruneStickerLibrary(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl), root = o.root;
    if (typeof root !== 'string' || root.trim() === '') return BAD();
    if (safeMedia(f, root) === null) return BAD('outside-media');
    const now = o.now !== undefined ? o.now : Date.now();
    const ev = evictStickers(loadStickerLibrary({ root, fsImpl: f }), now, { limit: o.limit, idleDays: o.idleDays });
    dropEvicted(f, root, ev.evicted);
    writeIndex(f, root, ev.library);
    return { ok: true, library: ev.library, evicted: ev.evicted };
  } catch (e) { return BAD(isOutside(e) ? 'outside-media' : 'io'); }
}

/** 记录一次使用：lastUsedAt=now、usedCount+1 并原子写回索引（越界/坏参/io 不抛）。 */
export function markStickerUsed(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, f = pickFs(o.fsImpl), root = o.root, id = o.id;
    if (typeof root !== 'string' || root.trim() === '' || typeof id !== 'string' || id.trim() === '') return BAD('bad-args');
    if (!guardPath(f, root, stickerLibPath(root))) return BAD('outside-media');
    const rawNow = o.now !== undefined ? o.now : Date.now();
    const nowMs = rawNow instanceof Date ? rawNow.getTime() : typeof rawNow === 'number' ? rawNow : NaN;
    if (!Number.isFinite(nowMs)) return BAD('bad-args');
    const r = useSticker(loadStickerLibrary({ root, fsImpl: f }), id, nowMs);
    if (!r || r.ok !== true) return BAD(r && typeof r.why === 'string' ? r.why : 'bad-input');
    writeIndex(f, root, r.library);
    return { ok: true, sticker: r.sticker };
  } catch (e) { return BAD(isOutside(e) ? 'outside-media' : 'io'); }
}
