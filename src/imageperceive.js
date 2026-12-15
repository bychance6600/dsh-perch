/**
 * 第 5 层 · 看图片：文字替身（description 硬约束）+ 可空 OCR、perceived_as、OCR 路由、统一缩放、
 * 分层保留/TTL、EXIF/GPS 剥离；补丁 14 记录原图 ref、缩放/裁剪范围、OCR 引擎版本与文本范围、
 * 低置信/遮挡区域。纯函数、只读、永不抛、不改入参、不读时钟、无 score；实际图像处理归宿主/集成层。
 */
import { makeMaterial, PERCEIVED_AS } from './materialunit.js';
export { IMAGE_PER_INJECTION } from './injectbudget.js';

export const SCALE_PARAMS = Object.freeze({ maxSide: 768, version: 1 });
export const OCR_TEXT_DENSITY_THRESHOLD = 0.35;
export const OCR_KINDS = Object.freeze(['screenshot', 'chat', 'doc']);
export const RETENTION_CLASSES = Object.freeze(['pin', 'long', 'lru']);
export const DEFAULT_TTL_HOURS = 72;
export const STRIP_META_KEYS = Object.freeze(['gps', 'GPS', 'exif', 'EXIF', 'location', 'latitude', 'longitude']);

function isPlain(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}
function nonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
function strOrNull(value) { return typeof value === 'string' ? value : null; }
function plainCopyOrNull(value) { return isPlain(value) ? { ...value } : null; }
function plainObjectCopies(value) {
  const out = [];
  try {
    if (!Array.isArray(value)) return out;
    for (let i = 0; i < value.length; i += 1) {
      try { const item = value[i]; if (isPlain(item)) out.push({ ...item }); } catch { /* 读不出的项跳过 */ }
    }
  } catch { /* 读不出的数组当空 */ }
  return out;
}

/** 高文字密度/截图/聊天/文档 → useOcr + crossCheck；坏输入 bad-input。永不抛。 */
export function routeOcr(input) {
  try {
    if (!isPlain(input)) return { useOcr: false, crossCheck: false, reason: 'bad-input' };
    const { kind, textDensity } = input;
    if (typeof kind === 'string' && OCR_KINDS.includes(kind)) return { useOcr: true, crossCheck: true, reason: 'image-kind-text' };
    if (typeof textDensity === 'number' && Number.isFinite(textDensity) && textDensity >= OCR_TEXT_DENSITY_THRESHOLD) {
      return { useOcr: true, crossCheck: true, reason: 'high-text-density' };
    }
    return { useOcr: false, crossCheck: false, reason: 'low-text-density' };
  } catch { return { useOcr: false, crossCheck: false, reason: 'bad-input' }; }
}

/** 图片感知：文字替身必填 + 可空 OCR；校验并产出 record 与素材。永不抛、不改入参。 */
export function makeImagePerception(input) {
  try {
    if (!isPlain(input)) return { ok: false, reason: 'bad-input' };
    const description = input.description;
    if (!nonEmptyString(description)) return { ok: false, reason: 'no-standin' };
    const mediaRef = input.mediaRef;
    if (!nonEmptyString(mediaRef)) return { ok: false, reason: 'no-media' };

    const ocrText = strOrNull(input.ocrText);
    const ocrEngineVersion = strOrNull(input.ocrEngineVersion);
    const ocrRange = plainCopyOrNull(input.ocrRange);
    const lowConfidenceRegions = plainObjectCopies(input.lowConfidenceRegions);
    const occludedRegions = plainObjectCopies(input.occludedRegions);

    let maxSide = SCALE_PARAMS.maxSide, crop = null;
    if (isPlain(input.scale)) {
      const given = input.scale.maxSide;
      if (Number.isInteger(given) && given > 0) maxSide = given;
      crop = plainCopyOrNull(input.scale.crop);
    }
    const scale = { maxSide, version: SCALE_PARAMS.version, crop };

    const rawPerceivedAs = input.perceivedAs;
    const perceivedAs = rawPerceivedAs === undefined ? 'user_injected' : rawPerceivedAs;
    if (typeof perceivedAs !== 'string' || !PERCEIVED_AS.includes(perceivedAs)) return { ok: false, reason: 'bad-perceivedAs' };
    const fidelity = input.fidelity === undefined ? 'transcript' : input.fidelity;

    const made = makeMaterial({
      kind: 'image', fidelity, body: description, text: ocrText ?? undefined, mediaRef,
      source_trust: input.source_trust, visibility: input.visibility, perceivedAt: input.perceivedAt,
      channel: input.channel, publishedAt: input.publishedAt, originUrl: input.originUrl, id: input.id, perceivedAs,
    });
    if (!made.ok) return { ok: false, reason: made.reason };
    return {
      ok: true,
      record: {
        mediaRef, description, ocrText, ocrEngineVersion, ocrRange,
        lowConfidenceRegions, occludedRegions, scale, perceivedAs,
      },
      material: made.material,
    };
  } catch { return { ok: false, reason: 'bad-input' }; }
}

/** 分层保留：pinned → pin；带人/被引用/主人发 → long；其余 lru；坏输入 lru。永不抛。 */
export function retentionClass(item) {
  try {
    if (!isPlain(item)) return 'lru';
    if (item.pinned === true) return 'pin';
    if (item.hasPeople === true || item.referenced === true || item.fromOwner === true) return 'long';
    return 'lru';
  } catch { return 'lru'; }
}

/** 是否淘汰：pin/long 不淘汰；lru 且 ageHours 有限非负、ttlHours 有限正数（否则 72）、age >= ttl。
 * 不依赖 retentionClass（它吞错回 lru）：四个保留标志任一读抛 → false fail-closed，不淘汰。永不抛。 */
export function shouldEvict(item) {
  try {
    if (!isPlain(item)) return false;
    const { pinned, hasPeople, referenced, fromOwner } = item;
    if (pinned === true) return false;
    if (hasPeople === true || referenced === true || fromOwner === true) return false;
    const ageHours = item.ageHours;
    if (typeof ageHours !== 'number' || !Number.isFinite(ageHours) || ageHours < 0) return false;
    const ttl = item.ttlHours;
    const ttlHours = typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0 ? ttl : DEFAULT_TTL_HOURS;
    return ageHours >= ttlHours;
  } catch { return false; }
}

/** 去 GPS/EXIF 等键：普通对象浅拷贝后删键；非对象/getter 抛 → null；不改入参。永不抛。 */
export function stripImageMeta(meta) {
  try {
    if (!isPlain(meta)) return null;
    const out = { ...meta };
    for (const key of STRIP_META_KEYS) delete out[key];
    return out;
  } catch { return null; }
}
