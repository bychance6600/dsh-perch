/** 集成层 · 设置落盘（core-201）：<root>/config.json（0600 原子写，只存非 secret）+ <root>/secrets.json（AES-GCM）；永不抛。 */
import fs from 'node:fs'; import path from 'node:path'; import { randomUUID } from 'node:crypto';
import { SETTINGS_GROUPS, readSettings, updateSettings } from './settingsschema.js';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const fsOf = (f) => (f && typeof f === 'object' ? f : fs);
/** config.json 路径。 */
export const settingsFile = (root) => path.join(String(root ?? ''), 'config.json');
/** 读设置：文件不存在 → 全默认；坏 JSON/非对象 → corrupt（不静默覆盖）；缺 key/读 secrets 失败 → secretReadable:false。永不抛。 */
export function readSettingsStore(a = {}) {
  try {
    const { root, fsImpl, secretKey } = isObj(a) ? a : {};
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    const fsi = fsOf(fsImpl); const file = settingsFile(root); let raw = null;
    try { raw = fsi.readFileSync(file, 'utf8'); } catch (e) { if (e?.code !== 'ENOENT') return { ok: false, why: 'io' }; }
    let obj = {};
    if (raw !== null) { try { obj = JSON.parse(raw); } catch { return { ok: false, why: 'corrupt' }; } if (!isObj(obj)) return { ok: false, why: 'corrupt' }; }
    const settings = readSettings(obj).settings;
    return { ok: true, settings, hasAccessToken: false, secretReadable: false };
  } catch { return { ok: false, why: 'corrupt' }; }
}
/** 写设置：先全量校验；QQ 桥配置归宿主 config.qq，不写任何 secret；config.json 原子写 0600。永不抛。 */
export function writeSettingsStore(a = {}) {
  try {
    const { root, patch, fsImpl } = isObj(a) ? a : {};
    if (typeof root !== 'string' || root.trim() === '') return { ok: false, why: 'bad-args' };
    const fsi = fsOf(fsImpl); const cur = readSettingsStore({ root, fsImpl: fsi });
    if (!cur.ok) return { ok: false, why: cur.why };
    const up = updateSettings({ current: cur.settings, patch, hasAccessToken: false });
    if (!up.ok) return up;
    const file = settingsFile(root); let existing = {};
    try { const p = JSON.parse(fsi.readFileSync(file, 'utf8')); if (isObj(p)) existing = p; } catch { existing = {}; }
    const payload = {};
    for (const k of Object.keys(existing)) if (!SETTINGS_GROUPS.some((g) => g.id === k)) payload[k] = existing[k];
    for (const g of SETTINGS_GROUPS) { const src = up.settings[g.id]; const go = {}; for (const f of g.fields) if (!f.secret) go[f.key] = src[f.key]; payload[g.id] = go; }
    const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    try {
      fsi.mkdirSync(path.dirname(file), { recursive: true });
      fsi.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try { fsi.chmodSync(tmp, 0o600); } catch { /* Windows 可忽略 */ }
      fsi.renameSync(tmp, file);
    } catch { try { fsi.unlinkSync(tmp); } catch { /* 忽略 */ } return { ok: false, why: 'io' }; }
    return { ok: true, settings: up.settings, hasAccessToken: false };
  } catch { return { ok: false, why: 'io' }; }
}
