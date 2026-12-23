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
    try { ff = resolveFfmpeg({ env: c.env ?? process.env, platform: process.platform, arch: process.arch, appDir: c.appDir ?? o.appDir ?? '.', fsImpl: o.fsImpl }); } catch { ff = null; }
    const ok = !!(ff && ff.ok === true);
    const ffItem = { key: 'ffmpeg', label: 'ffmpeg', available: ok, detail: ok ? ff.source : '看视频用不了' };
    if (ok && typeof ff.source === 'string' && ff.source !== '') ffItem.source = ff.source;
    let sp = null;
    try { sp = speechAssets({ host: c.host ?? {} }); } catch { sp = null; }
    const speech = speechSnapshot(o.speechService);
    if (speech) {
      const selected = speech.providers.find((p) => p.id === 'sensevoice-local') || speech.providers.find((p) => p.id === speech.selection.providerId) || speech.providers[0] || null;
      const phase = selected && selected.preparation ? selected.preparation.phase : 'unavailable';
      const available = phase === 'ready' || phase === 'standby';
      sp = Object.assign({}, sp, { asr: { available, effect: available ? 'ok' : speechPhaseLabel(phase), phase, installable: !!o.speechService && typeof o.speechService.prepare === 'function', removable: false } });
    }
    const part = (key, fallback) => {
      const a = sp && sp[key] ? sp[key] : null, effect = a && typeof a.effect === 'string' ? a.effect : fallback;
      const item = { key, label: key, available: !!(a && a.available === true), detail: effect, effect, optional: true };
      if (a && typeof a.phase === 'string') item.phase = a.phase;
      if (a && typeof a.installable === 'boolean') item.installable = a.installable;
      if (a && typeof a.removable === 'boolean') item.removable = a.removable;
      return item;
    };
    const voice = part('voiceprint', '宿主没有声纹模型安装能力（转写仍可用）');
    voice.installable = false; voice.removable = false;
    return { ok: true, items: [ffItem, part('asr', '听不了语音（收到语音/视频里的语音听不了），其它照常'), voice] };
  } catch { return { ok: true, items: [] }; }
}

const speechPhaseLabel = (phase) => phase === 'downloading' || phase === 'checking' || phase === 'loading' || phase === 'waking' || phase === 'cancelling'
  ? '语音模型正在准备' : phase === 'failed' ? '语音模型准备失败' : phase === 'unavailable' ? '宿主暂不可用' : '听不了语音（收到语音/视频里的语音听不了），其它照常';

function speechSnapshot(service) {
  try {
    if (!service || typeof service.snapshot !== 'function') return null;
    const value = service.snapshot();
    if (!value || !Array.isArray(value.providers)) return null;
    const providers = value.providers.filter((p) => p && typeof p.id === 'string').map((p) => ({
      id: p.id,
      preparation: p.preparation && typeof p.preparation.phase === 'string' ? { phase: p.preparation.phase } : { phase: 'ready' },
    }));
    const selected = value.selection && typeof value.selection.providerId === 'string' ? value.selection.providerId : '';
    return { providers, selection: { providerId: selected } };
  } catch { return null; }
}

/** Start or cancel the Host-owned SenseVoice preparation. The public API has no installed-model removal operation. */
export async function speechAssetAction(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {}, service = o.speechService;
    if (o.key !== 'asr' || !service || typeof service.snapshot !== 'function') return { ok: false, why: 'unsupported' };
    const snap = speechSnapshot(service);
    if (!snap || snap.providers.length === 0) return { ok: false, why: 'unavailable' };
    const provider = snap.providers.find((p) => p.id === 'sensevoice-local') || snap.providers.find((p) => p.id === snap.selection.providerId) || snap.providers[0];
    if (o.action === 'prepare') {
      if (provider.preparation.phase === 'ready' || provider.preparation.phase === 'standby') return { ok: true, state: 'ready' };
      if (typeof service.prepare !== 'function') return { ok: false, why: 'unsupported' };
      // 宿主 prepare 返回 Promise<void>：必须等到它 resolve 才报 preparing；reject 如实报 prepare-failed（不外泄原因，UI 显示「没开始准备，稍后再试」可重试）。
      try { await service.prepare(provider.id); } catch { return { ok: false, why: 'prepare-failed' }; }
      return { ok: true, state: 'preparing' };
    }
    if (o.action === 'cancel') {
      if (typeof service.cancelPreparation !== 'function') return { ok: false, why: 'unsupported' };
      await service.cancelPreparation(provider.id);
      return { ok: true, state: 'cancelled' };
    }
    return { ok: false, why: 'bad-args' };
  } catch { return { ok: false, why: 'io' }; }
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
    const r = saveSticker({ root: rootOf(c), input, bytes, mime: input.mime, label: input.label, caption: input.caption, channel: 'owner-import', scope: input.scope, source: 'owner', now: o.now, fsImpl: o.fsImpl, limit: o.limit, idleDays: o.idleDays });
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
