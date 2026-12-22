/** QQ 入站图片 → 宿主多模态图片块接线：取 OneBot image 段 URL、公网校验、限时/限大小下载、嗅探格式，再交给宿主附件服务保存。
 * 不自己造图片协议：保存出的 attachment ref 直接作为宿主 ImageBlock（{type:'image', attachment:ref}）进入 UserMessage.content。
 * 零依赖、永不抛；缺 fetch / 附件服务 / 模型支持由调用方降级为文字提示。 */
import { checkPullUrl } from './pullguard.js';

export const QQ_IMAGE_MAX = 4;
export const QQ_IMAGE_BYTES_MAX = 5 * 1024 * 1024;
export const QQ_IMAGE_TIMEOUT_MS = 8000;

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };

/** 从 QQ 入站事件提取图片 URL（url 优先，其次 http(s) 的 file）；去重保序；坏输入 → []。永不抛。 */
export function qqImageUrlsOf(event) {
  try {
    const segs = Array.isArray(event?.segments) ? event.segments : [];
    const out = [];
    for (const sg of segs) {
      if (!isObj(sg) || sg.type !== 'image' || !isObj(sg.data)) continue;
      const url = typeof sg.data.url === 'string' ? sg.data.url.trim() : '';
      const file = typeof sg.data.file === 'string' ? sg.data.file.trim() : '';
      const pick = /^https?:\/\//i.test(url) ? url : (/^https?:\/\//i.test(file) ? file : '');
      if (pick !== '' && !out.includes(pick)) out.push(pick);
    }
    return out;
  } catch { return []; }
}

/** 按文件魔数嗅探宿主支持的图片格式（PNG/JPEG/GIF/WebP）；不是 → null。永不抛。 */
export function sniffImageMediaType(bytes) {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length < 4) return null;
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 6 && (bytes.subarray(0, 6).toString('latin1') === 'GIF87a' || bytes.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'image/gif';
    if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
  } catch { return null; }
}

function extOf(mediaType) {
  return mediaType === 'image/png' ? 'png' : mediaType === 'image/webp' ? 'webp' : mediaType === 'image/gif' ? 'gif' : 'jpg';
}
function nameOf(url, index, mediaType) {
  try {
    const seg = String(new URL(url).pathname.split('/').pop() || '').slice(0, 80);
    if (/^[A-Za-z0-9._-]+$/.test(seg) && /\.(png|jpe?g|webp|gif)$/i.test(seg)) return seg;
  } catch { /* 用默认名 */ }
  return `qq-image-${index}.${extOf(mediaType)}`;
}

async function fetchImageBytes(url, opts) {
  const o = isObj(opts) ? opts : {};
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : null;
  if (!fetchImpl) return null;
  if (!checkPullUrl(url).ok) return null;
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : QQ_IMAGE_TIMEOUT_MS;
  const maxBytes = Number.isFinite(o.maxBytes) && o.maxBytes > 0 ? o.maxBytes : QQ_IMAGE_BYTES_MAX;
  let ctrl = null; try { if (typeof AbortController === 'function') ctrl = new AbortController(); } catch { ctrl = null; }
  let timer = null;
  const work = (async () => {
    const res = await fetchImpl(url, { method: 'GET', signal: ctrl ? ctrl.signal : undefined });
    if (!res || typeof res !== 'object' || res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return null;
    try {
      const len = res.headers && typeof res.headers.get === 'function' ? Number(res.headers.get('content-length')) : NaN;
      if (Number.isFinite(len) && len > maxBytes) return null;
    } catch { /* 忽略头读取失败 */ }
    if (typeof res.arrayBuffer === 'function') {
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 0 && buf.length <= maxBytes ? buf : null;
    }
    return null;
  })();
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => { try { ctrl?.abort(); } catch { /* 忽略 */ } resolve(null); }, timeoutMs);
    try { timer.unref?.(); } catch { /* 忽略 */ }
  });
  try { return await Promise.race([work, timeout]); }
  catch { return null; }
  finally { if (timer !== null) clearTimeout(timer); }
}

/** 下载 QQ 图片并交给宿主保存 → 图片块数组（最多 maxImages 张，默认 4）。
 * opts: {urls, fetchImpl, saveImage(image)->ref|null, maxImages?, maxBytes?, timeoutMs?}
 * 返回 { ok:boolean, why?, total, attempted, saved, failed, skipped, blocks:[{type:'image',attachment}] }；永不抛。 */
export async function prepareQqImageBlocks(input = {}) {
  const o = isObj(input) ? input : {};
  const urls = Array.isArray(o.urls) ? o.urls.filter((u) => typeof u === 'string' && u !== '') : [];
  const maxImages = Number.isInteger(o.maxImages) && o.maxImages > 0 ? Math.min(o.maxImages, QQ_IMAGE_MAX) : QQ_IMAGE_MAX;
  const saveImage = typeof o.saveImage === 'function' ? o.saveImage : null;
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : null;
  const base = { total: urls.length, attempted: 0, saved: 0, failed: 0, skipped: Math.max(0, urls.length - maxImages), blocks: [] };
  if (urls.length === 0) return { ok: true, ...base };
  if (!fetchImpl || !saveImage) return { ok: false, why: fetchImpl ? 'no-image-channel' : 'no-fetch', ...base };
  const attempted = Math.min(urls.length, maxImages);
  base.attempted = attempted;
  for (let i = 0; i < attempted; i += 1) {
    try {
      const bytes = await fetchImageBytes(urls[i], { fetchImpl, maxBytes: o.maxBytes, timeoutMs: o.timeoutMs });
      if (!bytes) { base.failed += 1; continue; }
      const mediaType = sniffImageMediaType(bytes);
      if (!mediaType) { base.failed += 1; continue; }
      const ref = await saveImage({ bytes, mediaType, name: nameOf(urls[i], i + 1, mediaType) });
      if (!isObj(ref) || typeof ref.attachmentId !== 'string' || ref.attachmentId === '') { base.failed += 1; continue; }
      base.blocks.push({ type: 'image', attachment: ref });
      base.saved += 1;
    } catch { base.failed += 1; }
  }
  return base.saved > 0 ? { ok: true, ...base } : { ok: false, why: 'image-failed', ...base };
}
