/**
 * 第 2 层 · 向量资产按需装载（vecasset.verifyAsset 的消费方）：只读、不联网、不写盘、不触模型。
 * - 目录布局：<root>/manifest.json（vecasset.MANIFEST_FIELDS 八项必填，多出的键不参与校验）+ <root>/<file>。
 *   file 可选：manifest.file 是不带路径的单个文件名（缺省 asset.bin）；带路径分隔符 / '.' / '..' 一律拒。
 * - 校验通过 → { ok:true, degraded:false, reasons:[], manifest, bytes, policy }（bytes 是 Buffer，每次新读）。
 * - 任何一步不成立（坏 root / 缺目录 / 缺 manifest / 坏 JSON / manifest 缺字段 / 缺资产 / 哈希或字节不符）→
 *   { ok:false, degraded:true, reasons:[...], policy }，不给 bytes；调用方据此只跑词面层。永不抛。
 * - 这里只负责「资产在不在、完不完整」；把资产变成 embed（rerankL1 / search 的 embed 注入）不在本模块范围内。
 */
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { ASSET_POLICY, manifestProblems, verifyAsset } from './vecasset.js';

export const DEFAULT_ASSET_FILE = 'asset.bin';
const MANIFEST_FILE = 'manifest.json';

function reasonOf(cause) {
  try {
    const message = cause !== null && (typeof cause === 'object' || typeof cause === 'function') ? cause.message : undefined;
    if (typeof message === 'string' && message !== '') return message;
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '不可显示的异常'; }
}

const fail = (reasons) => ({ ok: false, degraded: true, reasons: Array.isArray(reasons) && reasons.length > 0 ? reasons : ['装载失败'], policy: ASSET_POLICY });

/** 单个文件名才认：非空字符串、不带 / 或 \、不是 '.' / '..'、不含 NUL。否则 null。 */
function plainFileName(value) {
  if (typeof value !== 'string' || value === '') return null;
  if (value === '.' || value === '..') return null;
  if (value.includes('/') || value.includes('\\') || value.includes('\0')) return null;
  return value;
}

/**
 * 按需装载并校验向量资产：`loadVectorAsset(root)`。永不抛；失败一律 degraded（只含 ok/degraded/reasons/policy）。
 * 不读时钟、不联网、不写盘；只读 <root>/manifest.json 与它指向的资产文件。
 */
export function loadVectorAsset(root) {
  try {
    if (typeof root !== 'string' || root.trim() === '') return fail(['root 必须是非空字符串路径']);
    const base = path.resolve(root);
    const manifestPath = path.join(base, MANIFEST_FILE);
    let raw;
    try {
      raw = readFileSync(manifestPath, 'utf8');
    } catch (cause) {
      return fail([`manifest.json 读取失败：${reasonOf(cause)}`]);
    }
    let manifest;
    try {
      manifest = JSON.parse(raw);
    } catch {
      return fail(['manifest.json 不是合法 JSON']);
    }
    const formatProblems = manifestProblems(manifest);
    if (formatProblems.length > 0) return fail(formatProblems.slice());

    let file = DEFAULT_ASSET_FILE;
    let declaredFile;
    try {
      declaredFile = manifest.file;
    } catch {
      return fail(['manifest.file 读取失败']);
    }
    if (declaredFile !== undefined) {
      file = plainFileName(declaredFile);
      if (file === null) return fail(['manifest.file 必须是单个文件名（不带路径）']);
    }
    const assetPath = path.join(base, file);
    let bytes;
    try {
      // 只做字符串检查挡不住符号链接：资产真实路径必须仍落在真实根目录内的那个文件名上（逃出 → 降级，不读外部字节）
      const realBase = realpathSync(base);
      let realAsset;
      try { realAsset = realpathSync(assetPath); } catch (cause) { return fail([`资产文件 ${file} 读取失败：${reasonOf(cause)}`]); }
      if (realAsset !== path.join(realBase, file)) return fail(['manifest.file 指向根目录之外（符号链接逃逸）']);
      bytes = readFileSync(realAsset);
    } catch (cause) {
      return fail([`资产文件 ${file} 读取失败：${reasonOf(cause)}`]);
    }
    const verdict = verifyAsset(manifest, bytes);
    if (verdict.ok !== true) return fail(verdict.reasons.slice());
    return { ok: true, degraded: false, reasons: [], manifest, bytes, policy: ASSET_POLICY };
  } catch (cause) {
    return fail([`装载时出错：${reasonOf(cause)}`]);
  }
}
