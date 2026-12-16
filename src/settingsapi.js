/** 第 7 层 · 设置页数据接口（core-207）：运行资产状态、表情库列表/导入/删除；零依赖、注入 config/fsImpl/now、永不抛。 */
import { resolveFfmpeg, speechAssets } from './executor.js';
import { loadStickerLibrary, saveSticker, removeSticker, STICKER_BYTES_MAX } from './stickerstore.js';
import { visibilityForScope } from './stickers.js';
export const STICKER_RULES = Object.freeze({ limit: 300, idleDays: 30 });
const cfgOf = (c) => (c && typeof c === 'object' && !Array.isArray(c) ? c : {});
const rootOf = (c) => (c.stickersRoot !== undefined && c.stickersRoot !== null ? c.stickersRoot : c.settingsRoot);
const strOrNull = (v) => (typeof v === 'string' && v !== '' ? v : null);
/** 对外表情条目：只回白名单字段，绝不带 relPath/path/fingerprint。 */
function publicSticker(s) {
  const x = s && typeof s === 'object' ? s : {}, num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    id: strOrNull(x.id), label: typeof x.label === 'string' ? x.label : null, caption: typeof x.caption === 'string' ? x.caption : '',
    visibility: typeof x.visibility === 'string' ? x.visibility : visibilityForScope(x.scope), mime: strOrNull(x.mime),
    usedCount: typeof x.usedCount === 'number' && Number.isFinite(x.usedCount) && x.usedCount > 0 ? x.usedCount : 0,
    addedAt: num(x.addedAt), lastUsedAt: num(x.lastUsedAt), scope: strOrNull(x.scope),
  };
}
function decodeBase64(b64) {
  if (typeof b64 !== 'string' || b64 === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1) return null;
  if (b64.includes('=') && b64.length % 4 !== 0) return null;
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const buf = Buffer.from(b64 + pad, 'base64');
  if (buf.length === 0 || buf.toString('base64').replace(/=+$/, '') !== b64.replace(/=+$/, '')) return null;
  return buf;
}
/** 资产状态：ffmpeg 经 resolveFfmpeg（env/bundled/path，不吐绝对路径）；asr/voiceprint 经 speechAssets（可选）。永不抛。 */
export function assetsStatus(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const c = cfgOf(o.config);
    let ff = null;
    try { ff = resolveFfmpeg({ env: c.env ?? process.env, platform: process.platform, arch: process.arch, appDir: c.appDir ?? '.', fsImpl: o.fsImpl }); } catch { ff = null; }
    const ok = !!(ff && ff.ok === true);
    const ffItem = { key: 'ffmpeg', label: 'ffmpeg', available: ok, detail: ok ? ff.source : '看视频用不了' };
    if (ok && typeof ff.source === 'string' && ff.source !== '') ffItem.source = ff.source;
    let sp = null;
    try { sp = speechAssets({ host: c.host ?? {} }); } catch { sp = null; }
    const part = (key, fallback) => {
      const a = sp && sp[key] ? sp[key] : null, effect = a && typeof a.effect === 'string' ? a.effect : fallback;
      return { key, label: key, available: !!(a && a.available === true), detail: effect, effect, optional: true };
    };
    return { ok: true, items: [ffItem, part('asr', '听不了语音（收到语音/视频里的语音听不了），其它照常'), part('voiceprint', '认不出谁说的（voiceprint_state 未知），转写仍可用')] };
  } catch { return { ok: true, items: [] }; }
}
/** 表情清单：条目白名单字段（无 relPath/路径）；失败 io。永不抛。 */
export function listStickers(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, c = cfgOf(o.config);
    const lib = loadStickerLibrary({ root: rootOf(c), fsImpl: o.fsImpl });
    return { ok: true, items: (Array.isArray(lib) ? lib : []).map(publicSticker) };
  } catch { return { ok: false, why: 'io' }; }
}
/** 导入表情：base64 严格校验（非法 bad-args）；scope 必填合法；channel owner-import/source owner；不回 path。永不抛。 */
export function importSticker(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, c = cfgOf(o.config), input = o.input;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, why: 'bad-args' };
    const bytes = decodeBase64(o.bytesBase64);
    if (bytes === null) return { ok: false, why: 'bad-args' };
    if (bytes.length > STICKER_BYTES_MAX) return { ok: false, why: 'bad-input' };
    if (visibilityForScope(input.scope) === 'none') return { ok: false, why: 'bad-input' };
    const r = saveSticker({ root: rootOf(c), input, bytes, mime: input.mime, label: input.label, caption: input.caption, channel: 'owner-import', scope: input.scope, source: 'owner', now: o.now, fsImpl: o.fsImpl });
    if (!r || r.ok !== true) return { ok: false, why: r && typeof r.why === 'string' ? r.why : 'io' };
    return { ok: true, status: r.status, sticker: publicSticker(r.sticker) };
  } catch { return { ok: false, why: 'io' }; }
}
/** 删除表情：removeSticker 结果映射 {ok:true, removed:true} 或透传 why。永不抛。 */
export function deleteSticker(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, c = cfgOf(o.config);
    const r = removeSticker({ root: rootOf(c), id: o.id, fsImpl: o.fsImpl });
    if (r && r.ok === true) return { ok: true, removed: true };
    return { ok: false, why: r && typeof r.why === 'string' ? r.why : 'io' };
  } catch { return { ok: false, why: 'io' }; }
}
