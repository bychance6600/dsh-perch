/**
 * M3 · 升级前预检（迁移器方案 v4 §9）：磁盘 3 倍空间预检 + 源账稳定快照复核（TOCTOU）。
 * 纯函数 + fsImpl 注入；永不抛。只在副本迁移执行器（src/ledgerimport.js）里用；不读写正式数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/** 空间预检倍率（方案 v4 §9「磁盘 3 倍空间预检」）。 */
export const SPACE_MULTIPLIER = 3;

/** 需要的最小可用空间（字节）：3 × (源账本字节 + 已存在目标字节)。口径：旧目标备份 + 候选新账 + 正式新账/清单余量；非正/非有限 → null。 */
export function estimateMigrationBytes(sourceBytes, targetBytes = 0) {
  const s = typeof sourceBytes === 'number' && Number.isFinite(sourceBytes) && sourceBytes >= 0 ? Math.ceil(sourceBytes) : null;
  const t = typeof targetBytes === 'number' && Number.isFinite(targetBytes) && targetBytes >= 0 ? Math.ceil(targetBytes) : null;
  if (s === null || t === null) return null;
  return SPACE_MULTIPLIER * (s + t);
}

/** 目标目录（或最近的已存在祖先：新目录还没建时按同一文件系统估）。 */
function existingDirOf(dir, fsImpl) {
  let cur = path.resolve(dir);
  for (;;) {
    try { if (fsImpl.existsSync(cur)) return cur; } catch { return null; }
    const up = path.dirname(cur);
    if (up === cur) return cur;
    cur = up;
  }
}

/**
 * 读已存在目标文件的大小：直接 statSync，不用 existsSync 做前置（避免「先判存在、再读」的 TOCTOU）。
 * - stat 成功：size 必须是有限非负安全整数，否则 {ok:false}（未知/坏值不得按 0）。
 * - 只有明确的 ENOENT 才视为「目标不存在」按 0；此时若 existsSync 仍报存在（或探测本身抛错）＝观测矛盾/竞态 → {ok:false}。
 * - 其余任何错误（EACCES/EIO/EBUSY/ENOTDIR/ELOOP…）或 fs 给不出 statSync → {ok:false}。
 */
function readTargetBytes(f, targetFile) {
  if (typeof f.statSync !== 'function') return { ok: false };
  let st;
  try {
    st = f.statSync(targetFile);
  } catch (cause) {
    if (!cause || cause.code !== 'ENOENT') return { ok: false };
    if (typeof f.existsSync === 'function') {
      let present;
      try { present = f.existsSync(targetFile); } catch { return { ok: false }; }
      if (present !== false) return { ok: false };
    }
    return { ok: true, bytes: 0 };
  }
  const size = st && typeof st.size === 'number' ? st.size : NaN;
  if (!Number.isSafeInteger(size) || size < 0) return { ok: false };
  return { ok: true, bytes: size };
}

/**
 * 3 倍空间预检。返回 {ok, checked, why, requiredBytes, availableBytes}
 * - ok:false（fail-closed，调用方必须中止，不写任何东西）：
 *   - why:'insufficient-space'、checked:true：确实查到了可用空间且不够；
 *   - why:'space-check-failed'：目标大小读不到/不合法（stat 非 ENOENT 失败、ENOENT 与 existsSync 矛盾、size 非有限非负安全整数、fs 缺 statSync）
 *     → 未知不得当 0、不得报够（checked:false，availableBytes:null，requiredBytes 只含已知源账本的下界 3×源字节）；
 *   - why:'preflight-failed'：预检内部未预期异常，同样 fail-closed（checked:false）。
 * - checked:false 且 ok:true：环境给不出 statfs 等「未测但照常继续」的情形，如实标注原因（statfs-unavailable / statfs-failed / statfs-bad / bad-target / bad-size / no-dir）。
 */
export function spacePreflight(input = {}) {
  try {
    const { targetFile, sourceBytes, fsImpl = fs } = input !== null && typeof input === 'object' ? input : {};
    const f = fsImpl && typeof fsImpl === 'object' ? fsImpl : fs;
    const requiredBytes = estimateMigrationBytes(sourceBytes, 0);
    if (typeof targetFile !== 'string' || targetFile === '') return { ok: true, checked: false, why: 'bad-target', requiredBytes, availableBytes: null };
    if (requiredBytes === null) return { ok: true, checked: false, why: 'bad-size', requiredBytes: null, availableBytes: null };
    // 目标大小：直接 stat。只有明确 ENOENT（且 existsSync 不矛盾）才按 0；其余读不到/坏值一律 fail-closed，不报够也不继续探测 statfs。
    const targetSize = readTargetBytes(f, targetFile);
    if (targetSize.ok !== true) return { ok: false, checked: false, why: 'space-check-failed', requiredBytes, availableBytes: null };
    const need = estimateMigrationBytes(sourceBytes, targetSize.bytes);
    if (need === null) return { ok: true, checked: false, why: 'bad-size', requiredBytes: null, availableBytes: null };
    if (typeof f.statfsSync !== 'function') return { ok: true, checked: false, why: 'statfs-unavailable', requiredBytes: need, availableBytes: null };
    const dir = existingDirOf(path.dirname(path.resolve(targetFile)), f);
    if (!dir) return { ok: true, checked: false, why: 'no-dir', requiredBytes: need, availableBytes: null };
    let st;
    try { st = f.statfsSync(dir); } catch { return { ok: true, checked: false, why: 'statfs-failed', requiredBytes: need, availableBytes: null }; }
    const avail = Number(st && (st.bavail ?? st.bfree)) * Number(st && st.bsize);
    if (!Number.isFinite(avail) || avail < 0) return { ok: true, checked: false, why: 'statfs-bad', requiredBytes: need, availableBytes: null };
    const enough = avail >= need;
    return { ok: enough, checked: true, why: enough ? null : 'insufficient-space', requiredBytes: need, availableBytes: avail };
  } catch { return { ok: false, checked: false, why: 'preflight-failed', requiredBytes: null, availableBytes: null }; }
}

/** 字节/字符串快照摘要（'sha256:<hex>'）。 */
export function snapshotDigest(data) {
  try {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.isBuffer(data) ? data : Buffer.from(data);
    return `sha256:${createHash('sha256').update(buf).digest('hex')}`;
  } catch { return null; }
}

/**
 * TOCTOU 源账复核：重新读源文件，与快照时的摘要比对。
 * 返回 {ok:true, why:null, digest} / {ok:false, why:'source-changed'|'source-unreadable', digest?}；永不抛。
 */
export function sourceUnchanged(sourceFile, expectedDigest, fsImpl = fs) {
  try {
    if (typeof sourceFile !== 'string' || sourceFile === '' || typeof expectedDigest !== 'string' || expectedDigest === '') return { ok: false, why: 'source-unreadable', digest: null };
    const again = fsImpl.readFileSync(sourceFile, 'utf8');
    const digest = snapshotDigest(again);
    if (digest === null) return { ok: false, why: 'source-unreadable', digest: null };
    return digest === expectedDigest ? { ok: true, why: null, digest } : { ok: false, why: 'source-changed', digest };
  } catch { return { ok: false, why: 'source-unreadable', digest: null }; }
}
