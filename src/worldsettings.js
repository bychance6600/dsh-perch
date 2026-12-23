/** 集成层 · 世界设置适配（看世界总闸/时段/配额/黑名单）：真实安装每次调用现读 <settingsRoot>/config.json 的 world 组。
 * 读取规则：
 *   - settingsRoot 给了 → readSettingsStore 读 <root>/config.json；文件不存在 → schema 默认；坏 JSON/读失败 → fail-closed（worldEnabled=false，不采集不记账）。
 *   - 没给 settingsRoot 但有 settings.world → 按 readSettings 归一化（测试/嵌入调用）。
 *   - 都没有 → 不启用文件设置（source:'none'）：只有显式 c.worldEnabled === false 才关总闸；配额/时段/黑名单沿用调用方注入（兼容既有嵌入调用）。
 * 永不抛；只读；不缓存（保存后下一次调用即生效）。 */
import fs from 'node:fs';
import path from 'node:path';
import { readSettingsStore, settingsFile } from './settingsstore.js';
import { readSettings } from './settingsschema.js';

export const WORLD_SETTINGS_DEFAULTS = Object.freeze({
  worldEnabled: true, windowStart: '08:00', windowEnd: '23:00', dailyQuota: 6,
  blacklistKeywords: Object.freeze([]), blacklistUploaders: Object.freeze([]), shortVideoSeconds: 60,
});

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** 'HH:MM' → 当天分钟 0..1439；坏值 → null。 */
export function minuteOfHhmm(v) {
  const m = HHMM.exec(typeof v === 'string' ? v : '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/** hh:mm 起止 → {startMin,endMin}（分钟精度）；坏值 → undefined。 */
export function windowOfWorld(windowStart, windowEnd) {
  const startMin = minuteOfHhmm(windowStart), endMin = minuteOfHhmm(windowEnd);
  if (startMin === null || endMin === null) return undefined;
  return { startMin, endMin };
}
function fromWorld(w, source) {
  const lookWindow = windowOfWorld(w.windowStart, w.windowEnd);
  return {
    ok: true, source, worldEnabled: w.worldEnabled === true,
    lookQuota: w.dailyQuota, lookWindow,
    lookBlacklist: { keywords: [...w.blacklistKeywords], uploaders: [...w.blacklistUploaders] },
    shortVideoSeconds: w.shortVideoSeconds, lookDayLocal: true,
  };
}
const FAIL_CLOSED = Object.freeze({ ok: false, source: 'file', worldEnabled: false, lookQuota: 0, lookWindow: undefined, lookBlacklist: Object.freeze({ keywords: Object.freeze([]), uploaders: Object.freeze([]) }), shortVideoSeconds: 60, lookDayLocal: true });
const NO_SETTINGS = Object.freeze({ ok: true, source: 'none', worldEnabled: undefined, lookQuota: undefined, lookWindow: undefined, lookBlacklist: undefined, shortVideoSeconds: undefined, lookDayLocal: false });

/** 数据根：优先 settingsRoot → root → ledgerFile 所在目录（名为 ledger 时取上一级）。坏值/空 → null。 */
export function worldDataRootOf(c) {
  try {
    const cfg = c !== null && typeof c === 'object' && !Array.isArray(c) ? c : {};
    if (typeof cfg.settingsRoot === 'string' && cfg.settingsRoot.trim() !== '') return path.resolve(cfg.settingsRoot.trim());
    if (typeof cfg.root === 'string' && cfg.root.trim() !== '') return path.resolve(cfg.root.trim());
    if (typeof cfg.ledgerFile === 'string' && cfg.ledgerFile.trim() !== '') {
      const dir = path.dirname(path.resolve(cfg.ledgerFile.trim()));
      return path.basename(dir) === 'ledger' ? path.dirname(dir) : dir;
    }
  } catch { /* 忽略 */ }
  return null;
}
function hasSettingsFile(root, fsImpl) {
  try {
    const fsi = fsImpl && typeof fsImpl === 'object' ? fsImpl : fs;
    const file = settingsFile(root);
    if (typeof fsi.existsSync === 'function') return fsi.existsSync(file) === true;
    if (typeof fsi.readFileSync === 'function') { try { fsi.readFileSync(file, 'utf8'); return true; } catch { return false; } }
    return false;
  } catch { return false; }
}
/** 读世界设置（每次现读）。返回 {ok, source:'file'|'memory'|'none', worldEnabled(bool|undefined), lookQuota, lookWindow, lookBlacklist, shortVideoSeconds, lookDayLocal}。永不抛。
 * 查找顺序：显式 settingsRoot（缺 config.json → schema 默认）→ 内存 settings.world → 从 root/ledgerFile 推断的数据根（仅当那里真有 config.json 才读；没有 → 保持旧口径 none）。 */
export function worldSettingsOf(c) {
  try {
    const cfg = c !== null && typeof c === 'object' && !Array.isArray(c) ? c : {};
    const explicitRoot = typeof cfg.settingsRoot === 'string' && cfg.settingsRoot.trim() !== '' ? cfg.settingsRoot.trim() : null;
    if (explicitRoot !== null) {
      let r;
      try { r = readSettingsStore({ root: explicitRoot, fsImpl: cfg.fsImpl }); } catch { return { ...FAIL_CLOSED, why: 'corrupt' }; }
      if (!r || r.ok !== true) return { ...FAIL_CLOSED, why: (r && r.why) || 'corrupt' };
      const w = r.settings && r.settings.world ? r.settings.world : readSettings({}).settings.world;
      return fromWorld(w, 'file');
    }
    if (cfg.settings !== null && typeof cfg.settings === 'object' && !Array.isArray(cfg.settings) && cfg.settings.world !== null && typeof cfg.settings.world === 'object' && !Array.isArray(cfg.settings.world)) {
      const w = readSettings({ world: cfg.settings.world }).settings.world;
      return fromWorld(w, 'memory');
    }
    const inferredRoot = worldDataRootOf(cfg);
    if (inferredRoot !== null && hasSettingsFile(inferredRoot, cfg.fsImpl)) {
      let r;
      try { r = readSettingsStore({ root: inferredRoot, fsImpl: cfg.fsImpl }); } catch { return { ...FAIL_CLOSED, why: 'corrupt' }; }
      if (!r || r.ok !== true) return { ...FAIL_CLOSED, why: (r && r.why) || 'corrupt' };
      const w = r.settings && r.settings.world ? r.settings.world : readSettings({}).settings.world;
      return fromWorld(w, 'file');
    }
    if (cfg.worldEnabled === false) return { ...NO_SETTINGS, worldEnabled: false };
    if (cfg.worldEnabled === true) return { ...NO_SETTINGS, worldEnabled: true };
    return { ...NO_SETTINGS };
  } catch { return { ...FAIL_CLOSED, why: 'corrupt' }; }
}

/** 给定时区偏移（相对 UTC 的分钟，如东八区 480）下的日期 YYYY-MM-DD；坏值回落本地日期。 */
export function dayAtOffset(nowMs, offsetMin) {
  try {
    if (typeof offsetMin !== 'number' || !Number.isFinite(offsetMin) || offsetMin < -720 || offsetMin > 840) return localDayOf(nowMs);
    const ms = (typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()) + offsetMin * 60000;
    return new Date(ms).toISOString().slice(0, 10);
  } catch { return ''; }
}
/** 本地日期 YYYY-MM-DD（世界额度按本地日切）。 */
export function localDayOf(nowMs) {
  try {
    const d = new Date(typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now());
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  } catch { return ''; }
}
