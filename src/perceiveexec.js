/**
 * 集成层 · 感知执行件（core-212，H15 剩余）：纯计划/策略，零依赖（node:crypto），
 * 永不抛、不改入参、不读写盘、不起进程、不联网。真实执行归宿主集成层。
 */
import { createHash } from 'node:crypto';
import { framesFor } from './executor.js';
const isObj = (v) => v !== null && typeof v === 'object';
const str = (v) => typeof v === 'string';
const nonEmpty = (v) => str(v) && v.trim() !== '';
const bad = () => ({ ok: false, why: 'bad-args' });
/** 图像文字替身：lines 非空字符串按行 join '\n'，按码点截断到 maxChars（不切代理对）。 */
export function ocrAltText(opts = {}) {
  try {
    if (!isObj(opts) || !Array.isArray(opts.lines)) return bad();
    const raw = opts.maxChars === undefined ? 500 : opts.maxChars, max = Number.isInteger(raw) && raw > 0 ? raw : 500, lines = opts.lines, parts = [];
    for (let i = 0; i < lines.length; i += 1) { const s = lines[i]; if (nonEmpty(s)) parts.push(s); }
    const chars = Array.from(parts.join('\n')), truncated = chars.length > max;
    return { ok: true, text: (truncated ? chars.slice(0, max) : chars).join(''), truncated };
  } catch { return bad(); }
}
/** ASR 缺 → 先硬字幕 OCR；都没有 → none。坏输入按缺省 false。 */
export function hardSubtitlePriority(opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    if (o.asrAvailable === true) return { ok: true, mode: 'asr', reason: 'asr' };
    if (o.hasHardSubtitles === true) return { ok: true, mode: 'hard-subtitle-ocr', reason: 'no-asr' };
    return { ok: true, mode: 'none', reason: 'no-asr-no-subtitle' };
  } catch { return { ok: true, mode: 'none', reason: 'no-asr-no-subtitle' }; }
}
/** 关键帧时间点计划：复用 executor.framesFor；坏入参 → 空计划。 */
export function keyframePlan(opts = {}) {
  try {
    if (!isObj(opts)) return { ok: true, frames: [] };
    return { ok: true, frames: framesFor({ durationSec: opts.durationSec, maxFrames: opts.maxFrames, minGapSec: opts.minGapSec }) };
  } catch { return { ok: true, frames: [] }; }
}
/** 缩略图参数计划：抽一帧并缩放，不执行。 */
export function thumbnailPlan(opts = {}) {
  try {
    if (!isObj(opts)) return bad();
    const input = opts.input, output = opts.output, atSec = opts.atSec === undefined ? 0 : opts.atSec, width = opts.width === undefined ? 320 : opts.width;
    if (!nonEmpty(input) || !nonEmpty(output) || typeof atSec !== 'number' || !Number.isFinite(atSec) || atSec < 0) return bad();
    if (!Number.isInteger(width) || width < 1 || width > 4096) return bad();
    return { ok: true, args: ['-ss', String(atSec), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-y', output] };
  } catch { return bad(); }
}
/** 秒 → 'MM:SS' 或 'H:MM:SS'（小数秒向下取整）；坏入参 null。 */
export function timecodeOf(sec) {
  try {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
    const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60, p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
  } catch { return null; }
}
/** 拼图网格计划：行优先排列时间点；超过 cols*rows 截断并标 truncated；坏入参 bad-args。 */
export function collagePlan(opts = {}) {
  try {
    if (!isObj(opts)) return bad();
    const frames = opts.frames, cols = opts.cols, rows = opts.rows;
    if (!Array.isArray(frames) || !Number.isInteger(cols) || cols < 1 || !Number.isInteger(rows) || rows < 1) return bad();
    const ts = [];
    for (let i = 0; i < frames.length; i += 1) { const t = frames[i]; if (typeof t === 'number' && Number.isFinite(t) && t >= 0) ts.push(t); }
    const cap = cols * rows;
    const cells = ts.slice(0, cap).map((t, index) => ({ index, t, row: Math.floor(index / cols), col: index % cols, timecode: timecodeOf(t) }));
    return { ok: true, grid: { cols, rows }, cells, truncated: ts.length > cap };
  } catch { return bad(); }
}
/** GIF 只取第一帧的静态提示；不解析文件。 */
export function gifHint(opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    return o.isGif === true ? { ok: true, gif: true, hint: 'GIF 只取第一帧' } : { ok: true, gif: false, hint: '' };
  } catch { return { ok: true, gif: false, hint: '' }; }
}
/** 转写缓存键：sha256 hex，只含 mediaId/model/version/lang，不含正文/路径；缺必填 → null。 */
export function transcribeCacheKey(opts = {}) {
  try {
    if (!isObj(opts)) return null;
    const mediaId = opts.mediaId, model = opts.model, version = opts.version;
    if (!nonEmpty(mediaId) || !nonEmpty(model) || !nonEmpty(version)) return null;
    const lang = str(opts.lang) ? opts.lang : '';
    return createHash('sha256').update(JSON.stringify([mediaId, model, version, lang])).digest('hex');
  } catch { return null; }
}
/** 内存有界 LRU 转写缓存（默认 200 条），不落盘；命中即提升为最近使用。 */
export function createTranscribeCache(opts = {}) {
  let max = 200;
  try { const o = isObj(opts) ? opts : {}; const m = o.maxEntries; if (Number.isInteger(m) && m >= 1) max = m; } catch { /* 坏 maxEntries 用默认 200 */ }
  const map = new Map();
  return {
    key(o) { return transcribeCacheKey(o); },
    get(k) { try { if (!nonEmpty(k) || !map.has(k)) return undefined; const v = map.get(k); map.delete(k); map.set(k, v); return v; } catch { return undefined; } },
    set(k, v) {
      try {
        if (!nonEmpty(k) || v === undefined) return false;
        if (map.has(k)) map.delete(k);
        map.set(k, v);
        while (map.size > max) map.delete(map.keys().next().value);
        return true;
      } catch { return false; }
    },
    clear() { try { map.clear(); } catch { /* 不会发生 */ } },
  };
}
/** 声纹独立状态：缺模型 → unknown；可用但不可信/缺 speaker → uncertain；匹配且给 speaker → matched。 */
export function voiceprintState(opts = {}) {
  try {
    const o = isObj(opts) ? opts : null;
    if (!o) return { state: 'uncertain', speaker: null };
    if (o.available !== true) return { state: 'unknown', speaker: null };
    const th = o.threshold === undefined ? 0.7 : o.threshold;
    if (typeof th !== 'number' || !Number.isFinite(th)) return { state: 'uncertain', speaker: null };
    const { matched, score, speaker } = o;
    if (matched === true && typeof score === 'number' && Number.isFinite(score) && score >= th && (speaker === 'her' || speaker === 'other')) return { state: 'matched', speaker };
    return { state: 'uncertain', speaker: null };
  } catch { return { state: 'uncertain', speaker: null }; }
}
/** 资产清单校验：四字段非空串 ≤64，sha256 64 位 hex（归一为小写），sizeBytes 非负整数，未知字段丢弃。 */
export function assetManifest(opts = {}) {
  try {
    if (!isObj(opts)) return bad();
    const okStr = (s) => str(s) && s.trim() !== '' && s.length <= 64;
    if (!okStr(opts.name) || !okStr(opts.version) || !okStr(opts.platform) || !okStr(opts.arch)) return bad();
    if (!str(opts.sha256) || !/^[0-9a-fA-F]{64}$/.test(opts.sha256)) return bad();
    if (!Number.isInteger(opts.sizeBytes) || opts.sizeBytes < 0) return bad();
    return { ok: true, manifest: { name: opts.name, version: opts.version, platform: opts.platform, arch: opts.arch, sha256: opts.sha256.toLowerCase(), sizeBytes: opts.sizeBytes } };
  } catch { return bad(); }
}
/** 平台/架构精确匹配；坏入参 false。 */
export function assetCompatible(manifest, host = {}) {
  try {
    if (!isObj(manifest) || !isObj(host)) return false;
    return nonEmpty(manifest.platform) && nonEmpty(manifest.arch) && manifest.platform === host.platform && manifest.arch === host.arch;
  } catch { return false; }
}
const verParts = (v) => (str(v) && /^\d+(\.\d+)*$/.test(v) ? v.split('.').map(Number) : null);
/** 版本比较：数值段按位比较（target > current → true）；相等 false；无法比较且字符串不等 → true；坏入参 → true。 */
export function assetNeedsUpdate(current, target) {
  try {
    if (!nonEmpty(current) || !nonEmpty(target)) return true;
    if (current === target) return false;
    const a = verParts(current), b = verParts(target), n = Math.max(a ? a.length : 0, b ? b.length : 0);
    if (!a || !b) return true;
    for (let i = 0; i < n; i += 1) { const x = a[i] || 0, y = b[i] || 0; if (y > x) return true; if (y < x) return false; }
    return false;
  } catch { return true; }
}
/** 资产决策：compatible && (needsUpdate 或 无 current) → installable；无 current 时 needsUpdate=false。 */
export function assetVerdict(opts = {}) {
  try {
    const o = isObj(opts) ? opts : {};
    const m = o.manifest, host = o.host, current = o.current;
    const compatible = assetCompatible(m, host), hasCurrent = nonEmpty(current);
    const needsUpdate = hasCurrent ? assetNeedsUpdate(current, isObj(m) ? m.version : undefined) : false;
    return { ok: true, compatible, needsUpdate, installable: compatible && (needsUpdate || !hasCurrent) };
  } catch { return { ok: true, compatible: false, needsUpdate: false, installable: false }; }
}
/** ffmpeg 随包运行时资产的许可说明（静态文本）。 */
export const FFMPEG_LICENSE_NOTE = Object.freeze('ffmpeg 随包提供为运行时资产，不是依赖；其许可（LGPL/GPL 取决于构建）与源码获取方式见随包说明；本插件不修改 ffmpeg。');
const NOFF = 'ffmpeg 运行时资产：未找到，看视频用不了。';
/** 设置页「运行资产」用说明：只讲来源名（env/bundled/path），不含绝对路径；找不到 → 看视频用不了。 */
export function describeFfmpegAsset(opts = {}) {
  try {
    const o = isObj(opts) ? opts : {}, r = o.resolved;
    if (!isObj(r) || r.ok !== true || !nonEmpty(r.path)) return NOFF;
    if (r.source === 'env') return 'ffmpeg 运行时资产：由环境变量 DSH_ROOST_FFMPEG 指定（来源 env）。' + FFMPEG_LICENSE_NOTE;
    if (r.source === 'bundled') return 'ffmpeg 运行时资产：随包附带（来源 bundled）。' + FFMPEG_LICENSE_NOTE;
    if (r.source === 'path') return 'ffmpeg 运行时资产：在系统 PATH 中找到（来源 path）。' + FFMPEG_LICENSE_NOTE;
    return NOFF;
  } catch { return NOFF; }
}
