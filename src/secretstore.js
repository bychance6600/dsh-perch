/** 集成层 · 本机秘密存储辅助：密钥文件 <root>/keys/secret.key（0600）+ secrets.json（AES-256-GCM）。
 * 只用于宿主本机的 QQ 令牌与登录 cookie 持久化；不输出明文、不写日志、永不抛。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { readSecretsFile, writeSecretsFile, secretsFile } from './ledgerstore.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fsOf = (f) => (f && typeof f === 'object' ? f : fs);
const validKey = (k) => (Buffer.isBuffer(k) && k.length === 32) || (typeof k === 'string' && /^[0-9a-fA-F]{64}$/.test(k));
export const secretKeyFile = (root) => path.join(String(root ?? ''), 'keys', 'secret.key');

/** 读已有 key（不创建）；显式 key 优先。 */
export function loadSecretKey({ root, explicitKey, fsImpl } = {}) {
  try {
    if (validKey(explicitKey)) return explicitKey;
    if (typeof root !== 'string' || root.trim() === '') return undefined;
    const fsi = fsOf(fsImpl);
    const raw = fsi.readFileSync(secretKeyFile(root), 'utf8').trim();
    return validKey(raw) ? raw : undefined;
  } catch { return undefined; }
}

/** 取 key：已有就返回；没有就新建并 0600 落盘（失败回 undefined，绝不落明文秘密）。 */
export function ensureSecretKey({ root, explicitKey, fsImpl } = {}) {
  try {
    const existing = loadSecretKey({ root, explicitKey, fsImpl });
    if (existing !== undefined) return existing;
    if (typeof root !== 'string' || root.trim() === '') return undefined;
    const fsi = fsOf(fsImpl);
    const dir = path.join(root, 'keys');
    const file = secretKeyFile(root);
    fsi.mkdirSync(dir, { recursive: true });
    const key = randomBytes(32).toString('hex');
    try {
      fsi.writeFileSync(file, `${key}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { fsi.chmodSync(file, 0o600); } catch { /* Windows 可忽略 */ }
      return key;
    } catch (e) {
      if (e && e.code === 'EEXIST') { const again = loadSecretKey({ root, fsImpl: fsi }); return again; }
      return undefined;
    }
  } catch { return undefined; }
}

/** 读秘密对象：文件不存在 → {ok:true,data:{}}；坏文件/错 key → secret-locked。 */
export function readSecretObject({ root, key, fsImpl } = {}) {
  try {
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    if (!validKey(key)) return { ok: false, why: 'no-key' };
    const r = readSecretsFile({ file: secretsFile(root), key, fsImpl });
    if (r && r.ok === false) return r.why === 'not-found' ? { ok: true, data: {}, missing: true } : { ok: false, why: 'secret-locked' };
    return { ok: true, data: isObj(r) ? r : {} };
  } catch { return { ok: false, why: 'secret-locked' }; }
}

/** 合并写一个字段到 secrets.json：保留其它字段（accessToken / 登录 cookie）。缺 key → no-key；坏文件 → secret-locked。 */
export function writeSecretField({ root, key, field, value, fsImpl } = {}) {
  try {
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    if (typeof field !== 'string' || field === '') return { ok: false, why: 'bad-args' };
    if (!validKey(key)) return { ok: false, why: 'no-key' };
    const cur = readSecretObject({ root, key, fsImpl });
    if (!cur.ok) return cur;
    const data = { ...cur.data };
    if (value === null || value === undefined || value === '') delete data[field]; else data[field] = value;
    const ws = writeSecretsFile({ file: secretsFile(root), data, key, fsImpl });
    return ws && ws.ok === true ? { ok: true, data } : { ok: false, why: ws && ws.why === 'no-key' ? 'no-key' : 'io' };
  } catch { return { ok: false, why: 'io' }; }
}

/** 读一个字段明文（只在本进程内部使用，绝不进入响应/日志）；缺文件/缺 key/坏文件 → null。 */
export function readSecretField({ root, key, field, fsImpl } = {}) {
  try {
    if (typeof field !== 'string' || field === '') return null;
    const cur = readSecretObject({ root, key, fsImpl });
    if (!cur.ok) return null;
    const v = cur.data[field];
    return typeof v === 'string' && v !== '' ? v : null;
  } catch { return null; }
}
