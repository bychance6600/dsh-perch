/**
 * 集成层 · 凭据/权限（core-194）：宿主身份 → 阅读者；对话受众 → 工具可见 scope 白名单；
 * 主人主动查阅私聊专页后端（仅宿主认证 owner，独立查看记录记筛选与条数、不记正文，写不了记录 fail-closed）。
 * 纯函数 + 可注入 fs；永不抛；不认页面自报；不把 config.grants 读进 reader。
 */
import { appendFileSync } from 'node:fs';
import { readerFromHost } from './authority.js';
import { scopeOf } from './acl.js';
const OWNER_SCOPES = Object.freeze(['public', 'owner']);
const nonEmptyStr = (v) => typeof v === 'string' && v.trim() !== '';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isPrivateScope = (s) => typeof s === 'string' && s.startsWith('person:') && s.length > 'person:'.length;
/** 对话受众 → 工具可见 scope 白名单：owner/缺省 → ['public','owner']；person → ['person:<id>']；group → ['group:<id>']；其它坏 → []。
 * A12：传了 viewer 且不是 'owner'（guest/坏值）时剔掉 owner scope——owner 只属于主人读上下文（authority.defaultScopesFor），
 * guest 缺省只见 public；不传 viewer 的旧调用保持原样。永不抛。 */
export function toolScopesForConversation(conversation, viewer) {
  try {
    let ownerAudience = false;
    if (conversation === undefined || conversation === null) ownerAudience = true;
    else if (!isObj(conversation)) return [];
    else if (conversation.kind === 'owner') ownerAudience = true;
    else if (conversation.kind === 'person' || conversation.kind === 'group') {
      const id = conversation.id;
      if (nonEmptyStr(id)) return [`${conversation.kind}:${id}`];
      return [];
    }
    if (!ownerAudience) return [];
    return viewer === undefined || viewer === 'owner' ? [...OWNER_SCOPES] : ['public'];
  } catch { return []; }
}
/** 取 peer 的 {authenticated, viewer, instanceId}（支持直接形态与 {principal:{...}}）；不合格 → null。 */
function identityOf(source) {
  try {
    if (!isObj(source)) return null;
    const target = isObj(source.principal) ? source.principal : source;
    if (target.authenticated !== true) return null;
    const viewer = target.viewer;
    const instanceId = target.instanceId;
    if (viewer !== 'owner' && viewer !== 'guest') return null;
    if (!nonEmptyStr(instanceId)) return null;
    return { authenticated: true, viewer, instanceId };
  } catch { return null; }
}
/**
 * 读请求身份 → {reader} 或 null。peer 优先：给了就只用 peer，未认证 → null 不回退 config。
 * peer 缺省：先判 config.authenticated === false → null（优先于 hostContext）；否则 config.hostContext（若有，
 * 无效 → null）或 config 宿主集成身份（viewer/instanceId，默认 owner/'dsh-perch'）。永不抛。
 */
export function readerForRequest(peer, config) {
  try {
    if (peer !== undefined && peer !== null) {
      if (!isObj(peer)) return null;
      if (peer.authenticated === false) return null; // 显式未认证：不回退 config，也不看 principal.kind
      const id = identityOf(peer);
      if (id !== null) {
        const reader = readerFromHost(id);
        return reader === null ? null : { reader };
      }
      if (peer.authenticated === true && (peer.viewer === 'owner' || peer.viewer === 'guest')) return null;
      const principal = isObj(peer.principal) ? peer.principal : null;
      if (principal === null) return null;
      if (principal.authenticated === false) return null;
      if (principal.viewer === 'owner' || principal.viewer === 'guest') return null;
      // DSH 宿主 peer：principal.kind（token/desktop 登录已由 webServer admission 认证）；未知/空 kind → null
      let viewer = null;
      if (principal.kind === 'owner') viewer = 'owner';
      else if (principal.kind === 'guest' || principal.kind === 'user') viewer = 'guest';
      if (viewer === null) return null;
      let instanceId = 'dsh-perch';
      if (isObj(config) && nonEmptyStr(config.instanceId)) instanceId = config.instanceId;
      const reader = readerFromHost({ authenticated: true, viewer, instanceId });
      return reader === null ? null : { reader };
    }
    let host = { authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' };
    if (isObj(config)) {
      let authenticated; let hc; let viewer; let instanceId;
      try { authenticated = config.authenticated; hc = config.hostContext; } catch { return null; }
      if (authenticated === false) return null;
      if (hc !== undefined && hc !== null) host = hc;
      else {
        try { viewer = config.viewer; instanceId = config.instanceId; } catch { return null; }
        host = { authenticated: true, viewer: viewer === 'guest' ? 'guest' : 'owner', instanceId: nonEmptyStr(instanceId) ? instanceId : 'dsh-perch' };
      }
    }
    const reader = readerFromHost(host);
    return reader === null ? null : { reader };
  } catch { return null; }
}
/** 对话 + 身份 → {ok:true, allowedScopes, reader}；空 scope → {ok:false, why:'no-scope'}；坏身份 → ok:false。
 * A12：allowedScopes 按已验证的 viewer 收窄（guest 缺省不含 owner）。永不抛。 */
export function toolAccessForConversation(conversation, options = {}) {
  try {
    if (toolScopesForConversation(conversation).length === 0) return { ok: false, why: 'no-scope' };
    let viewer = 'owner'; let instanceId = 'dsh-perch';
    if (options !== undefined && options !== null) {
      if (typeof options !== 'object') return { ok: false, why: 'bad-reader' };
      if (options.viewer !== undefined) viewer = options.viewer;
      if (options.instanceId !== undefined) instanceId = options.instanceId;
    }
    const reader = readerFromHost({ authenticated: true, viewer, instanceId });
    if (reader === null) return { ok: false, why: 'bad-reader' };
    return { ok: true, allowedScopes: toolScopesForConversation(conversation, viewer), reader };
  } catch { return { ok: false, why: 'bad-reader' }; }
}
/** 事件受众 → scope（acl.scopeOf）；坏事件 → null。永不抛。 */
export function eventScope(event) {
  try { return isObj(event) ? scopeOf(event.audience) : null; } catch { return null; }
}
/** allowedScopes 读成字符串集合；非数组/读坏 → null。 */
function scopeSetOf(allowedScopes) {
  try {
    if (!Array.isArray(allowedScopes)) return null;
    const set = new Set();
    for (let i = 0; i < allowedScopes.length; i += 1) { const s = allowedScopes[i]; if (typeof s === 'string') set.add(s); }
    return set;
  } catch { return null; }
}
/** 单条事件能否被 allowedScopes 白名单看见；坏 allowedScopes/坏事件 → false。永不抛。 */
export function eventAccessible(event, allowedScopes) {
  try {
    const set = scopeSetOf(allowedScopes);
    if (set === null || set.size === 0) return false;
    const scope = eventScope(event);
    return scope !== null && set.has(scope);
  } catch { return false; }
}
/** 按受众 scope 白名单过滤事件：新数组、保序、坏事件跳过；坏 allowedScopes → []。永不抛。 */
export function filterAccessible(events, allowedScopes) {
  try {
    const set = scopeSetOf(allowedScopes);
    if (set === null || set.size === 0 || !Array.isArray(events)) return [];
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      try {
        const event = events[i];
        const scope = eventScope(event);
        if (scope !== null && set.has(scope)) { out.push(event); continue; }
        // D-2026-12-26-026（owner 选 A）：owner 视图（允许 owner scope）可见主人自己发的原话；guest/其他消息照旧。
        if (set.has('owner') && event && event.source && event.source.kind === 'owner') out.push(event);
      } catch { /* 坏事件跳过 */ }
    }
    return out;
  } catch { return []; }
}
const FILTER_KEYS = ['from', 'to', 'personId', 'keyword'];
function timeMsOf(value) {
  try {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'string' && value.trim() !== '') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
    return null;
  } catch { return null; }
}
function isoOf(now) {
  try {
    let d = null;
    if (typeof now === 'string' && now.trim() !== '') d = new Date(Date.parse(now));
    else if (now instanceof Date) d = now;
    else if (typeof now === 'number' && Number.isFinite(now)) d = new Date(now);
    if (d !== null && Number.isFinite(d.getTime())) return d.toISOString();
  } catch { /* 落默认 */ }
  return new Date().toISOString();
}
/**
 * 主人主动查阅私聊专页后端：仅 peer/config 认证出的 owner（不填 purpose/expiresAt/scope，不读 grants）；
 * 只筛 private（person:*）事件，按 {from,to,personId,keyword} 过滤、保序、不截正文；
 * 向独立 viewLogFile 追加 {ts,viewer,filters,count}（无正文），写失败/缺路径 → {ok:false, why:'view-log-failed'} 且不给 items。
 * 永不抛。
 */
export function ownerReviewAccess(args) {
  try {
    if (!isObj(args)) return { ok: false, why: 'forbidden' };
    let peer; let config; let events; let filters; let viewLogFile; let now; let fsImpl; let readVisible;
    try {
      ({ peer, config, events, filters, viewLogFile, now, fsImpl, readVisible } = args);
    } catch { return { ok: false, why: 'forbidden' }; }
    const acc = readerForRequest(peer, config);
    if (acc === null || acc.reader.viewer !== 'owner') return { ok: false, why: 'forbidden' };
    if (!nonEmptyStr(viewLogFile)) return { ok: false, why: 'view-log-failed' };
    const f = {};
    if (filters !== undefined && filters !== null) {
      if (!isObj(filters)) return { ok: false, why: 'bad-filter' };
      for (let i = 0; i < FILTER_KEYS.length; i += 1) {
        const key = FILTER_KEYS[i];
        let value;
        try { value = filters[key]; } catch { return { ok: false, why: 'bad-filter' }; }
        if (value !== undefined) f[key] = value;
      }
    }
    let fromMs = null; let toMs = null; let personId; let keyword;
    if (Object.prototype.hasOwnProperty.call(f, 'from')) { fromMs = timeMsOf(f.from); if (fromMs === null) return { ok: false, why: 'bad-filter' }; }
    if (Object.prototype.hasOwnProperty.call(f, 'to')) { toMs = timeMsOf(f.to); if (toMs === null) return { ok: false, why: 'bad-filter' }; }
    if (Object.prototype.hasOwnProperty.call(f, 'personId')) { if (!nonEmptyStr(f.personId)) return { ok: false, why: 'bad-filter' }; personId = f.personId; }
    if (Object.prototype.hasOwnProperty.call(f, 'keyword')) { if (typeof f.keyword !== 'string') return { ok: false, why: 'bad-filter' }; keyword = f.keyword; }
    let list = events;
    if (!Array.isArray(list) && typeof readVisible === 'function') { try { list = readVisible(); } catch { list = null; } }
    if (!Array.isArray(list)) list = [];
    const items = [];
    for (let i = 0; i < list.length; i += 1) {
      try {
        const e = list[i];
        if (!isObj(e)) continue;
        const scope = eventScope(e);
        if (!isPrivateScope(scope)) continue;
        if (personId !== undefined) {
          const aud = e.audience;
          if (!isObj(aud) || aud.kind !== 'person' || aud.id !== personId) continue;
        }
        if (fromMs !== null || toMs !== null) {
          const ms = timeMsOf(e.ts);
          if (ms === null) continue;
          if (fromMs !== null && ms < fromMs) continue;
          if (toMs !== null && ms > toMs) continue;
        }
        if (keyword !== undefined) {
          const body = e.body;
          if (typeof body !== 'string' || !body.includes(keyword)) continue;
        }
        items.push({ id: e.id, ts: e.ts, type: e.type, action: e.action, body: e.body, audience: e.audience, source: e.source });
      } catch { /* 坏事件跳过 */ }
    }
    const entry = { ts: isoOf(now), viewer: 'owner', filters: f, count: items.length };
    try {
      const data = `${JSON.stringify(entry)}\n`;
      if (fsImpl && typeof fsImpl.appendFileSync === 'function') fsImpl.appendFileSync(viewLogFile, data, 'utf8');
      else appendFileSync(viewLogFile, data, 'utf8');
    } catch { return { ok: false, why: 'view-log-failed' }; }
    return { ok: true, items, count: items.length };
  } catch { return { ok: false, why: 'internal' }; }
}
