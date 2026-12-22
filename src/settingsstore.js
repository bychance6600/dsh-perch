/** 集成层 · 设置落盘（core-201）：<root>/config.json（0600 原子写，只存非 secret）+ <root>/secrets.json（AES-GCM）；永不抛。 */
import fs from 'node:fs'; import path from 'node:path'; import { randomUUID } from 'node:crypto';
import { readSecretsFile, writeSecretsFile, secretsFile } from './ledgerstore.js';
import { SETTINGS_GROUPS, readSettings, updateSettings } from './settingsschema.js';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const fsOf = (f) => (f && typeof f === 'object' ? f : fs);
/** config.json 路径。 */
export const settingsFile = (root) => path.join(String(root ?? ''), 'config.json');
function tokenState(root, fsImpl, secretKey) {
  if (secretKey === undefined || secretKey === null || secretKey === '') return { hasAccessToken: false, secretReadable: false };
  const r = readSecretsFile({ file: secretsFile(root), key: secretKey, fsImpl });
  if (r && r.ok === false) return { hasAccessToken: false, secretReadable: r.why === 'not-found' };
  const t = isObj(r) ? r.accessToken : null;
  return { hasAccessToken: typeof t === 'string' && t.trim() !== '', secretReadable: true };
}
/** 旧版迁移后保留的 channels.qq：只在设置 qq 组没写过对应键时作初值（旧令牌不读明文，仍走 secrets.json）。 */
function legacyQqOf(obj) {
  const q = isObj(obj) && isObj(obj.channels) && isObj(obj.channels.qq) ? obj.channels.qq : null;
  if (!q) return null;
  const out = {};
  if (typeof q.enabled === 'boolean') out.enabled = q.enabled;
  if (typeof q.wsUrl === 'string' && /^wss?:\/\/\S+$/.test(q.wsUrl.trim())) out.bridgeUrl = q.wsUrl.trim();
  if (typeof q.ownerId === 'string' || typeof q.ownerId === 'number') {
    const s = String(q.ownerId).trim();
    if (s !== '' && s.length <= 256) out.ownerId = s;
  }
  const rawAcc = typeof q.accountId === 'string' || typeof q.accountId === 'number' ? q.accountId : (typeof q.selfId === 'string' || typeof q.selfId === 'number' ? q.selfId : null);
  if (rawAcc !== null) { const a = String(rawAcc).trim(); if (a !== '' && a.length <= 256) out.accountId = a; }
  return Object.keys(out).length > 0 ? out : null;
}
/** 读设置：文件不存在 → 全默认；坏 JSON/非对象 → corrupt（不静默覆盖）；缺 key/读 secrets 失败 → secretReadable:false。永不抛。 */
export function readSettingsStore(a = {}) {
  try {
    const { root, fsImpl, secretKey } = isObj(a) ? a : {};
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    const fsi = fsOf(fsImpl); const file = settingsFile(root); let raw = null;
    try { raw = fsi.readFileSync(file, 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io' }; }
    let obj = {};
    if (raw !== null) { try { obj = JSON.parse(raw); } catch { return { ok: false, why: 'corrupt' }; } if (!isObj(obj)) return { ok: false, why: 'corrupt' }; }
    const t = tokenState(root, fsi, secretKey); const settings = readSettings(obj).settings;
    const rawQq = isObj(obj.qq) ? obj.qq : null, legacy = legacyQqOf(obj);
    if (legacy) for (const k of Object.keys(legacy)) {
      if (!rawQq || !Object.prototype.hasOwnProperty.call(rawQq, k)) settings.qq[k] = legacy[k];
    }
    settings.qq.hasAccessToken = t.hasAccessToken; settings.qq.tokenConfigured = t.hasAccessToken;
    return { ok: true, settings, hasAccessToken: t.hasAccessToken, secretReadable: t.secretReadable };
  } catch { return { ok: false, why: 'corrupt' }; }
}
function tokenPatchOf(patch) {
  if (Object.prototype.hasOwnProperty.call(patch, 'qq.accessToken')) return { given: true, value: patch['qq.accessToken'] };
  if (Object.prototype.hasOwnProperty.call(patch, 'accessToken')) return { given: true, value: patch.accessToken };
  if (isObj(patch.qq) && Object.prototype.hasOwnProperty.call(patch.qq, 'accessToken')) return { given: true, value: patch.qq.accessToken };
  return { given: false, value: undefined };
}
/** 写设置：先全量校验；accessToken 非空 → 加密写 secrets（缺 key → no-key，不写 config、不落明文）；未给/空串不碰 secrets；config.json 原子写 0600。永不抛。 */
export function writeSettingsStore(a = {}) {
  try {
    const { root, patch, fsImpl, secretKey } = isObj(a) ? a : {};
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    const fsi = fsOf(fsImpl); const cur = readSettingsStore({ root, fsImpl: fsi, secretKey });
    if (!cur.ok) return { ok: false, why: cur.why };
    const up = updateSettings({ current: cur.settings, patch, hasAccessToken: cur.hasAccessToken });
    if (!up.ok) return up;
    let hasAccessToken = up.settings.qq.hasAccessToken === true;
    const tok = tokenPatchOf(patch);
    if (tok.given && typeof tok.value === 'string' && tok.value !== '') {
      if (secretKey === undefined || secretKey === null || secretKey === '') return { ok: false, why: 'no-key' };
      const old = readSecretsFile({ file: secretsFile(root), key: secretKey, fsImpl: fsi });
      if (old && old.ok === false) { if (old.why !== 'not-found') return { ok: false, why: 'secret-locked' }; } else if (!isObj(old)) return { ok: false, why: 'secret-locked' };
      const data = old && old.ok !== false && isObj(old) ? { ...old } : {}; data.accessToken = tok.value;
      const ws = writeSecretsFile({ file: secretsFile(root), data, key: secretKey, fsImpl: fsi });
      if (!ws.ok) return { ok: false, why: ws.why === 'no-key' ? 'no-key' : 'io' };
      hasAccessToken = true;
    }
    const file = settingsFile(root); let existing = {};
    try { const p = JSON.parse(fsi.readFileSync(file, 'utf8')); if (isObj(p)) existing = p; } catch { existing = {}; }
    const payload = {};
    for (const k of Object.keys(existing)) if (!SETTINGS_GROUPS.some((g) => g.id === k)) payload[k] = existing[k];
    // QQ 组：旧 channels.qq 只作读取初值；除非本次写入/已有显式 qq 字段，否则不把旧桥地址实体化进 config.qq。
    const qqTouched = new Set();
    if (isObj(patch)) {
      if (isObj(patch.qq)) for (const k of Object.keys(patch.qq)) qqTouched.add(k);
      for (const k of Object.keys(patch)) if (k.startsWith('qq.')) qqTouched.add(k.slice(3));
    }
    const rawQq = isObj(existing.qq) ? existing.qq : {};
    for (const g of SETTINGS_GROUPS) {
      const src = up.settings[g.id]; const go = {};
      for (const f of g.fields) {
        if (f.secret) continue;
        if (g.id === 'qq' && !(Object.prototype.hasOwnProperty.call(rawQq, f.key) || qqTouched.has(f.key))) continue;
        go[f.key] = src[f.key];
      }
      if (g.id === 'qq' && rawQq.tokenConfigured === true && !('tokenConfigured' in go)) go.tokenConfigured = true;
      payload[g.id] = go;
    }
    const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    try {
      fsi.mkdirSync(path.dirname(file), { recursive: true });
      fsi.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { fsi.chmodSync(tmp, 0o600); } catch { /* Windows 可忽略 */ }
      fsi.renameSync(tmp, file);
    } catch { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } return { ok: false, why: 'io' }; }
    const settings = up.settings;
    settings.qq.hasAccessToken = hasAccessToken; settings.qq.tokenConfigured = hasAccessToken;
    return { ok: true, settings, hasAccessToken };
  } catch { return { ok: false, why: 'io' }; }
}
