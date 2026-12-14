/**
 * 第 2 层 · 向量资产 manifest + 启动校验哈希（只读策略常量）。
 *
 * - 资产只读、永不写入、运行时不下载；向量只做查询扩展 + 重排，不当主排序器。
 * - 纯函数：不读写文件、不取当前时间、不联网；不改入参；读取属性出错只记问题，永不抛。
 * - 校验失败 = degraded → 调用方只跑词面层（见 verifyAsset 返回的 degraded）。
 */
import { createHash } from 'node:crypto';

export const MANIFEST_FIELDS = Object.freeze([
  'name', 'source', 'license', 'sha256', 'bytes', 'dimension', 'vocabSize', 'formatVersion',
]);

export const ASSET_POLICY = Object.freeze({
  readOnly: true,
  writeAtRuntime: false,
  downloadAtRuntime: false,
  role: 'rerank-and-expand-only',
});

const SHA256_RE = /^[0-9a-f]{64}$/;
const BAD_BYTES = 'bytes 必须是 Uint8Array/Buffer/字符串';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

function readField(manifest, key) {
  try { return { ok: true, value: manifest[key] }; } catch { return { ok: false, value: undefined }; }
}

/** 字符串按 UTF-8 取哈希，Uint8Array / Buffer 按原始字节取哈希；其余 → null；永不抛。 */
export function sha256Hex(bytes) {
  try {
    if (typeof bytes === 'string') return createHash('sha256').update(bytes, 'utf8').digest('hex');
    if (bytes instanceof Uint8Array) return createHash('sha256').update(bytes).digest('hex');
    return null;
  } catch {
    return null;
  }
}

/** manifest 的 8 项必填字段逐项校验，返回问题文案清单（合法 → []）；永不抛、不改入参。 */
export function manifestProblems(manifest) {
  try {
    if (!isPlainObject(manifest)) return ['manifest 不是普通对象'];
    const problems = [];
    for (const key of ['name', 'source', 'license']) {
      const read = readField(manifest, key);
      if (!read.ok) { problems.push(`${key} 读取失败`); continue; }
      if (typeof read.value !== 'string' || read.value.trim() === '') problems.push(`${key} 必须是非空字符串`);
    }
    const sha = readField(manifest, 'sha256');
    if (!sha.ok) problems.push('sha256 读取失败');
    else if (typeof sha.value !== 'string' || !SHA256_RE.test(sha.value)) problems.push('sha256 必须是 64 位小写十六进制');
    for (const key of ['bytes', 'dimension', 'vocabSize']) {
      const read = readField(manifest, key);
      if (!read.ok) { problems.push(`${key} 读取失败`); continue; }
      if (!Number.isInteger(read.value) || read.value <= 0) problems.push(`${key} 必须是正整数`);
    }
    const version = readField(manifest, 'formatVersion');
    if (!version.ok) problems.push('formatVersion 读取失败');
    else if (!Number.isInteger(version.value) || version.value < 1) problems.push('formatVersion 必须是 ≥1 的整数');
    return problems;
  } catch {
    return ['manifest 校验时出错'];
  }
}

/**
 * 校验 manifest 与实际字节：manifest 合法、哈希一致、字节数一致 → { ok:true, degraded:false, reasons:[] }；
 * 否则 ok:false、degraded:true，reasons 列出全部原因（校验失败 → 调用方只跑词面层）。永不抛、不改入参。
 */
export function verifyAsset(manifest, bytes) {
  try {
    const reasons = [...manifestProblems(manifest)];
    const hash = sha256Hex(bytes);
    if (hash === null) {
      reasons.push(BAD_BYTES);
      return { ok: false, degraded: true, reasons };
    }
    const sha = readField(manifest, 'sha256');
    if (sha.ok && typeof sha.value === 'string' && sha.value !== hash) {
      reasons.push('哈希不符：manifest.sha256 与内容不匹配');
    }
    const declaredBytes = readField(manifest, 'bytes');
    let actualBytes = null;
    try {
      actualBytes = typeof bytes === 'string' ? Buffer.byteLength(bytes, 'utf8') : bytes.byteLength;
    } catch {
      actualBytes = null;
    }
    if (declaredBytes.ok && typeof declaredBytes.value === 'number' && actualBytes !== null
      && declaredBytes.value !== actualBytes) {
      reasons.push(`字节数不符：manifest 声明 ${declaredBytes.value}，实际 ${actualBytes}`);
    }
    const ok = reasons.length === 0;
    return { ok, degraded: !ok, reasons };
  } catch {
    return { ok: false, degraded: true, reasons: ['校验时出错'] };
  }
}
