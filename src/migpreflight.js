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
 * 3 倍空间预检。返回 {ok, checked, why, requiredBytes, availableBytes}
 * - ok:false 只在「确实查到了可用空间且不够」时返回（why:'insufficient-space'）→ 调用方必须中止，不写任何东西。
 * - checked:false（环境给不出 statfs / 大小不可算）→ ok:true 照常继续，但如实标注为什么没测（statfs-unavailable / statfs-failed / statfs-bad / bad-target / bad-size / no-dir / preflight-failed）。
 */
export function spacePreflight(input = {}) {
  try {
    const { targetFile, sourceBytes, fsImpl = fs } = input !== null && typeof input === 'object' ? input : {};
    const f = fsImpl && typeof fsImpl === 'object' ? fsImpl : fs;
    const requiredBytes = estimateMigrationBytes(sourceBytes, 0);
    if (typeof targetFile !== 'string' || targetFile === '') return { ok: true, checked: false, why: 'bad-target', requiredBytes, availableBytes: null };
    if (requiredBytes === null) return { ok: true, checked: false, why: 'bad-size', requiredBytes: null, availableBytes: null };
    let targetBytes = 0;
    try {
      const exists = typeof f.existsSync === 'function' && f.existsSync(targetFile) === true;
      if (exists && typeof f.statSync === 'function') { const st = f.statSync(targetFile); targetBytes = st && typeof st.size === 'number' && st.size > 0 ? st.size : 0; }
    } catch { targetBytes = 0; }
    const need = estimateMigrationBytes(sourceBytes, targetBytes);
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
  } catch { return { ok: true, checked: false, why: 'preflight-failed', requiredBytes: null, availableBytes: null }; }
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
