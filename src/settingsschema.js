/** 集成层 · 设置 schema（core-201）：八组冻结定义、读取归一、全量校验更新；纯函数、永不抛、不吐 secret 明文。 */
import { extraHostToolAllowed } from './toolsurface.js';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/; const WS_URL = /^wss?:\/\/\S+$/; const LEVELS = Object.freeze(['quiet', 'balanced', 'lively']);
const clone = (v) => (Array.isArray(v) ? v.map(clone) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const freezeDeep = (v) => (Array.isArray(v) ? Object.freeze(v.map(freezeDeep)) : isObj(v) ? Object.freeze(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, freezeDeep(x)]))) : v);
const F = (key, label, type, def, opt = {}) => Object.freeze({ key, label, type, default: freezeDeep(def), ...opt });
const G = (id, label, fields) => Object.freeze({ id, label, fields: Object.freeze(fields) });
export const SETTINGS_GROUPS = Object.freeze([
  G('day', '她的一天', [
    F('windowStart', '醒来时段开始', 'hhmm', '08:00'), F('windowEnd', '醒来时段结束', 'hhmm', '23:00'), F('wakesPerDay', '每天最多醒几次', 'int', 4, { min: 0, max: 4 }),
    F('minGapMin', '两次最少间隔', 'int', 45, { min: 1, max: 720 }), F('ownerActiveWindowMin', '主人活动窗', 'int', 30, { min: 1, max: 240 }), F('eveningSummary', '晚间总结', 'bool', true),
    F('growthReviewMode', '成长复盘节奏', 'string', 'day', { enum: ['off', 'day', 'turn'], help: 'off 关闭复盘卡；day 每天最多出一次；turn 每隔若干条新消息再出' }),
    F('growthReviewEveryTurns', 'turn 模式间隔（条）', 'int', 8, { min: 1, max: 50 }),
    F('growthReviewDailyLimit', '每天最多几张复盘卡', 'int', 1, { min: 1, max: 5 }),
    F('growthReviewMaxChars', '每张卡字数上限', 'int', 600, { min: 200, max: 2000 }),
    F('growthReviewAfterDays', '多久复审一次（天）', 'int', 7, { min: 3, max: 30 }),
    F('growthReviewFadeDays', '旧判断淡出天数', 'int', 90, { min: 30, max: 365 }),
    F('growthReviewCooldownDays', '同一条至少隔几天', 'int', 3, { min: 1, max: 30 }),
    F('growthReviewMaxItems', '每张卡最多几条候选', 'int', 2, { min: 1, max: 3 }),
    F('growthReviewMaxOffers', '同一条最多提醒几次', 'int', 2, { min: 1, max: 5 }),
    F('growthIntegrationMode', '经验回看节奏', 'string', 'day', { enum: ['off', 'day', 'turn'], help: 'off 关闭经验与关系回看；day 每天最多一次；turn 每隔若干条新消息再出' }),
    F('growthIntegrationEveryTurns', '回看 turn 模式间隔（条）', 'int', 8, { min: 1, max: 50 }),
    F('growthIntegrationDailyLimit', '每天最多几张回看卡', 'int', 1, { min: 1, max: 5 }),
    F('growthIntegrationMaxChars', '每张回看卡字数上限', 'int', 600, { min: 200, max: 2000 }),
    F('growthIntegrationCooldownDays', '同一条回看至少隔几天', 'int', 3, { min: 1, max: 30 }),
    F('growthIntegrationMaxItems', '每张回看卡最多几条', 'int', 2, { min: 1, max: 3 }),
    F('growthIntegrationMaxOffers', '同一条最多回看几次', 'int', 2, { min: 1, max: 5 }),
  ]),
  G('speech', '说话·群', [
    F('ownerCooldownMin', '主人冷却', 'int', 30, { min: 15, max: 30 }), F('othersCooldownMin', '他人冷却', 'int', 60, { min: 30, max: 120 }), F('groupDailyLimit', '群每天最多几条', 'int', 5, { min: 1, max: 5 }),
    F('quietStart', '静默时段开始', 'hhmm', '23:00'), F('quietEnd', '静默时段结束', 'hhmm', '08:00'), F('strangerPrivate', '陌生人私聊', 'bool', false), F('acquaintanceEnabled', '主动联系熟人', 'bool', false),
    F('groupWhitelist', '群白名单', 'stringList', []), F('groupRandom', '群里随机搭话', 'bool', false, { help: '关：只接点名；开：按每群参与度随机搭话（没单独设置的群默认 balanced）' }), F('groupLevels', '每群参与度', 'map', {}, { enum: LEVELS }), F('sisterIds', '姐妹 QQ 号', 'stringList', []),
    F('perRoundMax', '每轮最多一条', 'int', 1, { min: 1, max: 1, fixed: true }), F('neverProactiveStrangers', '永不主动陌生人', 'bool', true, { fixed: true }),
  ]),
  G('world', '看世界', [
    F('worldEnabled', '上网总闸', 'bool', true), F('windowStart', '上网时段开始', 'hhmm', '08:00'), F('windowEnd', '上网时段结束', 'hhmm', '23:00'), F('dailyQuota', '每天刷几次（合并）', 'int', 6, { min: 0, max: 6 }),
    F('blacklistKeywords', '黑名单关键词', 'stringList', []), F('blacklistUploaders', '黑名单 UP 主', 'stringList', []), F('shortVideoSeconds', '太短筛选（秒）', 'int', 60, { min: 60, max: 60, fixed: true }),
  ]),
  G('qq', 'QQ 渠道', [F('enabled', '启用 QQ 桥', 'bool', false), F('bridgeUrl', '桥 WS 地址', 'string', ''), F('accessToken', '令牌', 'string', '', { secret: true }), F('ownerId', '主人 QQ 号', 'string', ''), F('accountId', '机器人 QQ 号（可选，留空按桥上报）', 'string', ''), F('tokenConfigured', '令牌已配置', 'bool', false, { readOnly: true })]),
  G('stickers', '表情库', [F('libraryLimit', '库上限', 'int', 300, { min: 300, max: 300, fixed: true }), F('idleDays', '闲置淘汰天数', 'int', 30, { min: 30, max: 30, fixed: true })]),
  G('data', '数据', []),
  G('assets', '运行资产', []),
  G('other', '其它', [
    F('extraTools', '额外工具授权', 'toolList', [], { custom: true, help: '装了插件后勾选允许她使用的工具；危险工具不会放行。' }),
    F('updateMode', '更新方式', 'string', 'link-only', { fixed: true }), F('version', '版本', 'string', '', { readOnly: true }),
  ]),
]);
const BY_GROUP = new Map(SETTINGS_GROUPS.map((g) => [g.id, g])); const BY_FULL = new Map(); const BY_BARE = new Map();
for (const g of SETTINGS_GROUPS) for (const f of g.fields) { BY_FULL.set(`${g.id}.${f.key}`, { gid: g.id, field: f }); BY_BARE.set(f.key, [...(BY_BARE.get(f.key) || []), { gid: g.id, field: f }]); }
function validate(f, v) {
  if (f.type === 'int') return Number.isInteger(v) && v >= f.min && v <= f.max ? { ok: true, value: v } : { ok: false };
  if (f.type === 'bool') return typeof v === 'boolean' ? { ok: true, value: v } : { ok: false };
  if (f.type === 'hhmm') return typeof v === 'string' && HHMM.test(v) ? { ok: true, value: v } : { ok: false };
  if (f.type === 'string') {
    if (typeof v !== 'string' || v.length > 256) return { ok: false };
    if (f.key === 'bridgeUrl' && v !== '' && !WS_URL.test(v)) return { ok: false };
    if (Array.isArray(f.enum) && f.enum.length > 0 && !f.enum.includes(v)) return { ok: false };
    return { ok: true, value: v };
  }
  if (f.type === 'stringList') {
    if (!Array.isArray(v) || v.length > 100) return { ok: false };
    const out = [];
    for (const x of v) { if (typeof x !== 'string' || x.length === 0 || x.length > 200 || x.trim() === '') return { ok: false }; if (!out.includes(x)) out.push(x); }
    return { ok: true, value: out };
  }
  if (f.type === 'toolList') {
    if (!Array.isArray(v) || v.length > 100) return { ok: false };
    const out = [];
    for (const x of v) { if (!extraHostToolAllowed(x)) return { ok: false }; if (!out.includes(x)) out.push(x); }
    return { ok: true, value: out };
  }
  if (f.type === 'map') {
    if (!isObj(v)) return { ok: false };
    const keys = Object.keys(v); const out = {};
    if (keys.length > 200) return { ok: false };
    for (const k of keys) {
      const x = v[k];
      if (k.length === 0 || k.length > 100 || ['__proto__', 'constructor', 'prototype'].includes(k)) return { ok: false };
      if (f.enum ? !(typeof x === 'string' && f.enum.includes(x)) : !['string', 'number', 'boolean'].includes(typeof x)) return { ok: false };
      out[k] = x;
    }
    return { ok: true, value: out };
  }
  return { ok: false };
}
function defaults() {
  const out = {};
  for (const g of SETTINGS_GROUPS) { const go = {}; for (const f of g.fields) if (!f.secret) go[f.key] = clone(f.default); out[g.id] = go; }
  out.qq.tokenConfigured = false; out.qq.hasAccessToken = false; return out;
}
/** 默认合并：忽略未知键、坏值回落默认；secret 只给 qq.hasAccessToken（绝不输出明文）。永不抛。 */
export function readSettings(values) {
  try {
    const src = isObj(values) ? values : {}; const out = {}; let hasToken = false;
    for (const g of SETTINGS_GROUPS) {
      const gs = isObj(src[g.id]) ? src[g.id] : {}; const go = {};
      for (const f of g.fields) {
        if (f.secret) { if (g.id === 'qq' && typeof gs[f.key] === 'string' && gs[f.key].trim() !== '') hasToken = true; continue; }
        const r = validate(f, gs[f.key]); go[f.key] = r.ok ? r.value : clone(f.default);
      }
      out[g.id] = go;
    }
    if (isObj(src.qq) && src.qq.hasAccessToken === true) hasToken = true;
    out.qq.tokenConfigured = hasToken; out.qq.hasAccessToken = hasToken;
    return { ok: true, settings: out };
  } catch { return { ok: true, settings: defaults() }; }
}
/** schema 安全副本（深冻结）：secret 字段去掉 default，不给任何令牌值；附 hasAccessToken 占位。 */
export function getSettingsSchema() {
  try {
    const groups = SETTINGS_GROUPS.map((g) => Object.freeze({
      id: g.id, label: g.label,
      fields: Object.freeze(g.fields.map((f) => {
        const o = { key: f.key, label: f.label, type: f.type };
        if (!f.secret) o.default = freezeDeep(clone(f.default));
        if (f.min !== undefined) o.min = f.min;
        if (f.max !== undefined) o.max = f.max;
        if (f.enum) o.enum = Object.freeze([...f.enum]);
        for (const k of ['fixed', 'readOnly', 'secret', 'help', 'custom']) if (f[k] !== undefined) o[k] = f[k];
        return Object.freeze(o);
      })),
    }));
    return Object.freeze({ groups: Object.freeze(groups), hasAccessToken: false });
  } catch { return Object.freeze({ groups: Object.freeze([]), hasAccessToken: false }); }
}
function collect(patch, errors) {
  const items = [];
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (BY_GROUP.has(k)) {
      if (!isObj(v)) { errors.push({ field: k, why: 'invalid' }); continue; }
      for (const fk of Object.keys(v)) { const hit = BY_FULL.get(`${k}.${fk}`); if (hit) items.push({ ...hit, key: `${k}.${fk}`, value: v[fk] }); else errors.push({ field: `${k}.${fk}`, why: 'unknown-field' }); }
      continue;
    }
    const hit = k.includes('.') ? BY_FULL.get(k) : (BY_BARE.get(k)?.length === 1 ? { ...BY_BARE.get(k)[0], key: `${BY_BARE.get(k)[0].gid}.${k}` } : null);
    if (!hit) errors.push({ field: k, why: 'unknown-field' }); else items.push({ ...hit, key: hit.key || k, value: v });
  }
  return items;
}
/** 全量校验后合并：任一错误整体拒（不部分保存）；固定项出现即拒；只读拒；不修改入参；永不抛。 */
export function updateSettings(args) {
  try {
    if (!isObj(args) || !isObj(args.patch)) return { ok: false, why: 'bad-args', errors: [{ field: 'patch', why: 'bad-args' }] };
    const cur = readSettings(isObj(args.current) ? args.current : {}).settings;
    if (args.hasAccessToken === true) cur.qq.hasAccessToken = cur.qq.tokenConfigured = true;
    const errors = []; const items = collect(args.patch, errors); const next = clone(cur); let tokenTouched = false;
    for (const it of items) {
      const f = it.field; const v = it.value;
      if (f.fixed) { errors.push({ field: it.key, why: 'fixed-field' }); continue; }
      if (f.readOnly) { errors.push({ field: it.key, why: 'read-only' }); continue; }
      if (f.secret) { if (typeof v !== 'string' || v.length > 256 || (v !== '' && v.trim() === '')) errors.push({ field: it.key, why: 'invalid' }); else if (v !== '') tokenTouched = true; continue; } // 空串=不变；纯空白=invalid
      const r = validate(f, v); if (!r.ok) { errors.push({ field: it.key, why: 'invalid' }); continue; }
      next[it.gid][f.key] = r.value;
    }
    if (errors.length) return { ok: false, why: errors[0].why, errors };
    const changedKeys = [];
    for (const g of SETTINGS_GROUPS) for (const f of g.fields) {
      if (f.secret || f.readOnly) continue;
      if (JSON.stringify(cur[g.id][f.key]) !== JSON.stringify(next[g.id][f.key])) changedKeys.push(`${g.id}.${f.key}`);
    }
    if (tokenTouched) changedKeys.push('qq.accessToken');
    const hasToken = tokenTouched || cur.qq.hasAccessToken === true;
    next.qq.hasAccessToken = hasToken; next.qq.tokenConfigured = hasToken;
    return { ok: true, settings: next, changedKeys };
  } catch { return { ok: false, why: 'bad-args', errors: [{ field: 'patch', why: 'bad-args' }] }; }
}
