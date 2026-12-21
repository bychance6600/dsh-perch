/**
 * 集成层 · 执行件（core-195）：纯决策、零依赖、永不抛、不改入参。
 * resolveImageInput：三源（workspace/media/授权附件）+ multimodal→read_image→no-image-channel。
 * resolveFfmpeg：DSH_ROOST_FFMPEG（显式只认它不回落）→ 自带 bin/<platform>-<arch>/ffmpeg(.exe) → PATH（PATHEXT）→ no-ffmpeg。
 * speechAssets/describeSpeechAssets/hearVerdict：ASR/声纹可选资产，缺了如实降级。
 * host：workspaceRoot（数据根，工作区 <workspaceRoot>/workspace，同 toolread 口径）、mediaRoot（或 paths.media）、fsImpl、
 * attachments/authorizedAttachmentIds/attachmentAllowed、speechToText、voiceprint/voiceprintAssets。
 */
import fs from 'node:fs'; import path from 'node:path';

const pickFs = (v) => (v && typeof v === 'object' ? v : fs);
/** 路径 realpath：仅 ENOENT/ENOTDIR 从最深的已存在祖先 realpath 再拼回尾巴（同 home.js 口径）；其它错误（EACCES/ELOOP 等）→ null。永不抛。 */
function realPath(f, target) {
  let cur = path.resolve(target);
  const tail = [];
  for (;;) {
    try {
      const rp = typeof f.realpathSync === 'function' ? f.realpathSync(cur) : cur;
      return tail.length === 0 ? rp : path.join(rp, ...tail.reverse());
    } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return null;
      const parent = path.dirname(cur);
      if (parent === cur) return null;
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}
const isWithin = (base, target) => { const rel = path.relative(base, target); return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`)); };
/** target（绝对或相对 base）的真实路径是否落在 base 真实路径之内；坏入参/越界/软链逃逸 → false。永不抛。 */
function insideDir(f, base, target, relAlternates = []) {
  try {
    if (typeof base !== 'string' || base.trim() === '' || typeof target !== 'string' || target.trim() === '') return false;
    const rb = realPath(f, path.resolve(base));
    if (rb === null) return false;
    const cands = path.isAbsolute(target) ? [target] : [path.resolve(base, target), ...relAlternates.map((a) => path.resolve(a, target))];
    for (const c of cands) { const rt = realPath(f, c); if (rt !== null && isWithin(rb, rt)) return true; }
    return false;
  } catch { return false; }
}
const listed = (list, id) => { try { if (Array.isArray(list)) return list.includes(id); if (list && typeof list.has === 'function') return list.has(id) === true; } catch { /* 坏列表当未授权 */ } return false; };
function attachmentAllowed(host, id) {
  try { if (typeof host.attachmentAllowed === 'function' && host.attachmentAllowed(id) === true) return true; } catch { /* 抛当未授权 */ }
  try { const att = host.attachments; if (att && (listed(att.authorizedAttachmentIds, id) || listed(att.authorizedIds, id))) return true; } catch { /* 抛当未授权 */ }
  try { return listed(host.authorizedAttachmentIds, id); } catch { return false; }
}
/**
 * 图片输入兜底链。source：{kind:'workspace',path}|{kind:'media',path}|{kind:'attachment',id}；caps：{multimodal,readImage}。
 * 源不合法/越界/未授权 → {ok:false,why:'source-not-allowed'}；通过后 multimodal → read_image → no-image-channel。永不抛。
 */
export function resolveImageInput(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const source = o.source && typeof o.source === 'object' ? o.source : null;
    if (source === null) return { ok: false, why: 'source-not-allowed' };
    const host = o.host && typeof o.host === 'object' ? o.host : {};
    const kind = source.kind;
    let ok = false;
    if (kind === 'workspace') {
      const f = pickFs(host.fsImpl), root = host.workspaceRoot;
      if (typeof root === 'string' && root.trim() !== '') ok = insideDir(f, path.resolve(root, 'workspace'), source.path, [path.resolve(root)]); // 相对路径兼容工作区/数据根两种写法
    } else if (kind === 'media') {
      const f = pickFs(host.fsImpl);
      let mediaRoot = host.mediaRoot;
      if (typeof mediaRoot !== 'string' || mediaRoot.trim() === '') { try { mediaRoot = host.paths && host.paths.media; } catch { mediaRoot = undefined; } }
      ok = insideDir(f, mediaRoot, source.path);
    } else if (kind === 'attachment') {
      const id = source.id;
      ok = typeof id === 'string' && id.trim() !== '' && attachmentAllowed(host, id);
    }
    if (!ok) return { ok: false, why: 'source-not-allowed' };
    const caps = o.caps && typeof o.caps === 'object' ? o.caps : {};
    if (caps.multimodal === true) return { ok: true, via: 'multimodal', source };
    if (caps.readImage === true) return { ok: true, via: 'read_image', source };
    return { ok: false, why: 'no-image-channel', message: '现在看不了这张图' };
  } catch { return { ok: false, why: 'source-not-allowed' }; }
}

const hasFile = (f, p) => { try { if (typeof p !== 'string' || p === '') return false; const fsObj = f && typeof f.existsSync === 'function' ? f : fs; return typeof fsObj.existsSync === 'function' && fsObj.existsSync(p) === true; } catch { return false; } };
const NO_FFMPEG = Object.freeze({ ok: false, why: 'no-ffmpeg', message: '看视频用不了' });
/**
 * ffmpeg 查找：env.DSH_ROOST_FFMPEG 非空 → 只认它（不存在也不回落）；否则 appDir/bin/<platform>-<arch>/ffmpeg(.exe)；
 * 否则 PATH（windows 按 PATHEXT）命中；全无 → no-ffmpeg。永不抛，不改入参。
 */
export function resolveFfmpeg(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    const f = pickFs(o.fsImpl);
    const env = o.env && typeof o.env === 'object' ? o.env : process.env;
    const platform = typeof o.platform === 'string' && o.platform !== '' ? o.platform : process.platform;
    const arch = typeof o.arch === 'string' && o.arch !== '' ? o.arch : process.arch;
    let explicit;
    try { explicit = env.DSH_ROOST_FFMPEG; } catch { explicit = undefined; }
    if (typeof explicit === 'string' && explicit.trim() !== '') return hasFile(f, explicit) ? { ok: true, path: explicit, source: 'env' } : { ok: false, why: 'no-ffmpeg', source: 'env', message: '看视频用不了' };
    const win = platform === 'win32', P = win ? path.win32 : path.posix, exe = win ? 'ffmpeg.exe' : 'ffmpeg', appDir = o.appDir;
    if (typeof appDir === 'string' && appDir.trim() !== '') {
      const bundled = P.join(appDir, 'bin', `${platform}-${arch}`, exe);
      if (hasFile(f, bundled)) return { ok: true, path: bundled, source: 'bundled' };
    }
    let pathVal = '';
    try { pathVal = typeof env.PATH === 'string' ? env.PATH : typeof env.Path === 'string' ? env.Path : typeof env.path === 'string' ? env.path : ''; } catch { pathVal = ''; }
    let exts = [''];
    if (win) {
      let pe;
      try { pe = env.PATHEXT; } catch { pe = undefined; }
      exts = typeof pe === 'string' && pe.trim() !== '' ? pe.split(';').map((e) => e.trim().toLowerCase()).filter(Boolean) : [];
      if (!exts.includes('.exe')) exts.push('.exe');
    }
    for (const dir of pathVal.split(win ? ';' : ':')) {
      const d = dir.trim().replace(/^"(.*)"$/, '$1');
      if (d === '') continue;
      for (const ext of exts) { const cand = P.join(d, `ffmpeg${ext}`); if (hasFile(f, cand)) return { ok: true, path: cand, source: 'path' }; }
    }
    return { ...NO_FFMPEG };
  } catch { return { ...NO_FFMPEG }; }
}

/** 抽帧参数：{input,output,atSec(≥0 有限数)} → ['-ss', String(atSec), '-i', input, '-frames:v', '1', '-y', output]；坏入参 null。永不抛。 */
export function extractFrameArgs(opts) {
  try {
    if (!opts || typeof opts !== 'object') return null;
    const inp = opts.input, out = opts.output, at = opts.atSec;
    if (typeof inp !== 'string' || inp.trim() === '' || typeof out !== 'string' || out.trim() === '') return null;
    if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
    return ['-ss', String(at), '-i', inp, '-frames:v', '1', '-y', out];
  } catch { return null; }
}
/** 抽帧时间点：≤maxFrames(默认 6)、相邻间隔≥minGapSec(默认 5)、落在 [0,durationSec)；0/坏入参 → []。永不抛。 */
export function framesFor(opts) {
  try {
    if (!opts || typeof opts !== 'object') return [];
    const d = opts.durationSec;
    if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) return [];
    const rawMax = opts.maxFrames === undefined ? 6 : opts.maxFrames;
    const gap = opts.minGapSec === undefined ? 5 : opts.minGapSec;
    if (typeof rawMax !== 'number' || !Number.isFinite(rawMax) || rawMax < 1) return [];
    if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0) return [];
    const max = Math.floor(rawMax);
    const n = Math.min(max, gap > 0 ? Math.max(1, Math.floor(d / gap)) : max);
    const out = [];
    for (let i = 0; i < n; i += 1) out.push((i * d) / n);
    return out;
  } catch { return []; }
}

const asrOk = (host) => { try { return typeof host.speechToText === 'function'; } catch { return false; } };
const vpOk = (host) => { try { return typeof host.voiceprint === 'function' || host.voiceprintAssets === true; } catch { return false; } };
/** ASR/声纹可选资产状态：{asr:{available,effect}, voiceprint:{available,effect}}。缺失如实说明，永不抛。 */
export function speechAssets(opts = {}) {
  let asr = false, vp = false;
  try { const o = opts && typeof opts === 'object' ? opts : {}; asr = asrOk(o.host); vp = vpOk(o.host); } catch { /* 坏 host 视为都缺 */ }
  return {
    asr: { available: asr, effect: asr ? 'ok' : '听不了语音（收到语音/视频里的语音听不了），其它照常' },
    voiceprint: { available: vp, effect: vp ? 'ok' : '认不出谁说的（voiceprint_state 未知），转写仍可用' },
  };
}
/** 安装/设置时告知的两行可选资产说明（含装与不装分别怎样）。永不抛。 */
export function describeSpeechAssets() {
  return '语音转写（可选）：装了能听语音和视频里的语音；不装听不了语音，其它照常。\n声纹（可选）：装了能认出谁在说；不装 voiceprint_state 未知，转写仍可用。';
}
/** 听语音判定：无音频 → ok/no-audio；有音频无 ASR → no-asr；ASR 可用 → ok + voiceprint：无能力 unknown、有能力但缺失/不确定 uncertain，否则原状态。永不抛。 */
export function hearVerdict(opts = {}) {
  try {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (o.hasAudio !== true) return { ok: true, why: 'no-audio' };
    const host = o.host;
    if (!asrOk(host)) return { ok: false, why: 'no-asr', message: '现在听不了语音' };
    if (!vpOk(host)) return { ok: true, voiceprint: 'unknown' };
    let st; try { st = o.voiceprintState; } catch { st = undefined; }
    return { ok: true, voiceprint: st === 'owner' || st === 'other' ? st : 'uncertain' };
  } catch { return { ok: false, why: 'no-asr', message: '现在听不了语音' }; }
}
