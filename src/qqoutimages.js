/** QQ 出站图片解析：她回复里独占一行的 `[图片]media/...` 或 `[表情]media/...` → 读字节成 OneBot image 段（base64://，桥在容器里也读得到）。
 * `[表情]` 是旧版就支持的库内/媒体表情路径写法，QQ 无 sticker 段时与 `[图片]` 一样走 image 出站。
 * 路径只允许 <root>/media 之内（realpath 前缀校验，软链接逃逸/越界拒绝）；文件不存在、过大只丢那一行，其余文字照发。
 * 像路径的标记行在隐私闸之前拆出，避免长随机文件名被误判；`[图片]token` 这种非路径的仍留在正文过闸。永不抛。 */
import fs from 'node:fs';
import path from 'node:path';

export const QQ_OUT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const MARKER_RE = /^[ \t]*\[(?:图片|表情)\][ \t]*(.+?)[ \t]*$/;
const looksLikePath = (p) => /[\\/]/.test(p);
const realPath = (p) => { try { return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { return null; } };

/** 拆出独占一行的图片/表情标记行：只认像路径的（含 / 或 \\）；非路径留在正文。返回 {text, markers:[相对路径]}；无标记时 text 原样。 */
export function extractImageMarkerLines(text) {
  try {
    if (typeof text !== 'string') return { text: '', markers: [] };
    if (text === '') return { text, markers: [] };
    const lines = text.split(/\r?\n/);
    const kept = []; const markers = [];
    for (const line of lines) {
      const m = MARKER_RE.exec(line);
      if (m) {
        const p = m[1].trim();
        if (p !== '' && looksLikePath(p)) { markers.push(p); continue; }
      }
      kept.push(line);
    }
    if (markers.length === 0) return { text, markers: [] };
    return { text: kept.join('\n').replace(/^\n+/, '').replace(/\n+$/, ''), markers };
  } catch { return { text: '', markers: [] }; }
}

/** 读一张出站图片：只允许 root/media 内普通文件；成功 → {ok:true, relPath, name, bytes, file:'base64://...'}。 */
export function readOutboundImage(root, rawPath, opts = {}) {
  try {
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'image-missing' };
    const rel = String(rawPath ?? '').trim();
    if (rel === '' || rel.includes('\u0000') || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.startsWith('//') || rel.startsWith('\\\\')) return { ok: false, why: 'image-block' };
    const normRel = rel.replace(/\\/g, '/');
    const segs = normRel.split('/');
    if (segs.some((s) => s === '' || s === '.' || s === '..')) return { ok: false, why: 'image-block' };
    if (segs[0] !== 'media' || segs.length < 2) return { ok: false, why: 'image-block' };
    const rootAbs = path.resolve(root);
    const mediaDir = path.join(rootAbs, 'media');
    const abs = path.resolve(rootAbs, ...segs);
    const lex = path.relative(mediaDir, abs);
    if (lex === '' || lex.startsWith('..') || path.isAbsolute(lex)) return { ok: false, why: 'image-block' };
    const realMedia = realPath(mediaDir);
    if (realMedia === null) return { ok: false, why: 'image-missing' };
    const realFile = realPath(abs);
    if (realFile === null) return { ok: false, why: 'image-missing' };
    const rr = path.relative(realMedia, realFile);
    if (rr === '' || rr.startsWith('..') || path.isAbsolute(rr)) return { ok: false, why: 'image-block' };
    let st;
    try { st = fs.statSync(realFile); } catch { return { ok: false, why: 'image-missing' }; }
    if (!st || st.isFile() !== true) return { ok: false, why: 'image-missing' };
    const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : QQ_OUT_IMAGE_MAX_BYTES;
    if (st.size > maxBytes) return { ok: false, why: 'image-too-large' };
    let bytes;
    try { bytes = fs.readFileSync(realFile); } catch { return { ok: false, why: 'image-unreadable' }; }
    if (!bytes || bytes.length === 0) return { ok: false, why: 'image-missing' };
    if (bytes.length > maxBytes) return { ok: false, why: 'image-too-large' };
    return { ok: true, relPath: normRel, name: path.basename(abs), bytes: bytes.length, file: `base64://${bytes.toString('base64')}` };
  } catch { return { ok: false, why: 'image-unreadable' }; }
}

/** 从出站正文拆标记并读图：返回 {text(剩余正文), images:[{file,...}], issues:[{why}]}；无标记时 text 原样。
 * 可传 opts.roots（如数据根 + 她的工作台）按顺序找同一张图；单个 root 仍兼容。 */
export function prepareOutboundImages(text, opts = {}) {
  try {
    const parsed = extractImageMarkerLines(text);
    if (parsed.markers.length === 0) return { text: parsed.text, images: [], issues: [] };
    const rawRoots = Array.isArray(opts.roots) ? opts.roots : [opts.root];
    const roots = [];
    for (const r of rawRoots) {
      if (typeof r !== 'string' || r.trim() === '') continue;
      const abs = path.resolve(r);
      if (!roots.includes(abs)) roots.push(abs);
    }
    const images = []; const issues = [];
    for (const p of parsed.markers) {
      let r = null;
      for (const root of roots) {
        const cand = readOutboundImage(root, p, { maxBytes: opts.maxBytes });
        if (cand.ok === true) { r = cand; break; }
        if (r === null || cand.why === 'image-block') r = cand;
      }
      if (r && r.ok === true) images.push({ relPath: r.relPath, name: r.name, bytes: r.bytes, file: r.file });
      else issues.push({ why: r && r.why ? r.why : 'image-missing' });
    }
    return { text: parsed.text, images, issues };
  } catch { return { text: typeof text === 'string' ? text : '', images: [], issues: [] }; }
}
