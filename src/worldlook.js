/** 集成层 · 看世界只读采集器（B 站只读接口；零依赖：内置 fetch + node:crypto md5 WBI 签名）。
 * 只读：配置了 B 站登录 cookie 时，仅对 B 站 API 请求附带 Cookie；cookie 不进日志/账本/结果。
 * 覆盖 bilibili：home → popular；rank → ranking/v2；search → search/all/v2（WBI 签名，取 video 模块）；video → view；comments → view(aid) + reply(type=1&oid=aid)。
 * 映射为 sourcepolicy.normalizeItem / filterRoamItems 认得的形状：{id,source,url,title,author/uploader,durationSec,desc,cover,extra:{views,likes,bvid,aid}}。
 * 返回 {ok:true, items} 或 {ok:false, why}（why: risk（风控码，交 toollook 标冷却）/ http / timeout / network / bad-response / api-error / empty / bad-args / no-wbi）。
 * 永不抛；不读写盘、不记事件（入账由 toollook → lookintake 统一做）。 */
import { createHash } from 'node:crypto';

export const BILI_API = 'https://api.bilibili.com';
export const BILI_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
export const WORLD_LOOK_TIMEOUT_MS = 8000;
/** 登录 cookie 作为请求头的安全值：非串/空/含换行 → 空串（绝不把脏值拼进 Header）。 */
export function cookieHeaderValue(raw) {
  try {
    if (typeof raw !== 'string') return '';
    const v = raw.trim();
    return v === '' || /[\r\n]/.test(v) ? '' : v;
  } catch { return ''; }
}
const WBI_TTL_MS = 6 * 3600 * 1000;
/** WBI 混淆表（B 站前端公开常量，不是密钥）。 */
export const WBI_MIXIN = Object.freeze([46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52]);
const RISK_CODES = new Set([-352, -412, -509]);
const sharedWbiCache = { mk: '', at: 0 };

/** 旧版同款 WBI mixin key：从 nav 的 img_url/sub_url 文件名各取 key，按混淆表拼 32 位。 */
export function mixinKey(imgKey, subKey) {
  const s = `${String(imgKey ?? '')}${String(subKey ?? '')}`;
  let out = '';
  for (const i of WBI_MIXIN) out += s[i] ?? '';
  return out.slice(0, 32);
}
/** WBI 签名 query：按键名排序 → 值去 !'()* → encodeURIComponent → 拼 mk 取 md5 → w_rid。 */
export function signQuery(params, mk, wts = Math.floor(Date.now() / 1000)) {
  const all = { ...(params && typeof params === 'object' ? params : {}), wts };
  const q = Object.keys(all).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(all[k] ?? '').replace(/[!'()*]/g, ''))}`).join('&');
  const w_rid = createHash('md5').update(q + mk).digest('hex');
  return `${q}&w_rid=${w_rid}`;
}
export function stripHtml(s) {
  return String(s ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .trim();
}
/** 时长归一秒数：number 原样；"mm:ss"/"h:mm:ss" 解析；其它 → null。 */
export function parseBiliDuration(v) {
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (typeof v !== 'string') return null;
  const m = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(v.trim());
  if (!m) return null;
  return m[3] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
}
function absPic(p) {
  const s = typeof p === 'string' ? p.trim() : '';
  if (s === '') return null;
  if (s.startsWith('//')) return `https:${s}`;
  return /^https?:\/\//.test(s) ? s : null;
}
function numOrNull(...vals) {
  for (const x of vals) {
    if (typeof x === 'number' && Number.isFinite(x) && x >= 0) return x;
    if (typeof x === 'string' && /^\d+$/.test(x.trim())) return Number(x.trim());
  }
  return null;
}
/** 列表/详情里的一条 B 站视频 → 采集项（normalizeItem 之前）。坏条目 → null。 */
export function mapBiliVideo(v) {
  try {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const stat = v.stat && typeof v.stat === 'object' ? v.stat : {};
    const owner = v.owner && typeof v.owner === 'object' ? v.owner : {};
    const bvid = typeof v.bvid === 'string' && v.bvid !== '' ? v.bvid : null;
    const aid = numOrNull(v.aid) ?? (v.aid === 0 ? 0 : null);
    const id = bvid ?? (aid !== null ? String(aid) : null);
    if (id === null) return null;
    const url = bvid !== null ? `https://www.bilibili.com/video/${bvid}` : (typeof v.arcurl === 'string' && /^https?:\/\//.test(v.arcurl) ? v.arcurl : null);
    const title = stripHtml(v.title).replace(/\s+/g, ' ').trim();
    const author = String(owner.name ?? v.author ?? '').trim();
    const desc = stripHtml(v.desc ?? v.description ?? '').replace(/\s+/g, ' ').trim();
    const views = numOrNull(stat.view, v.play, v.views, v.view);
    const likes = numOrNull(stat.like, v.like, v.likes);
    const durationSec = parseBiliDuration(v.duration);
    const extra = {};
    if (bvid !== null) extra.bvid = bvid;
    if (aid !== null) extra.aid = aid;
    if (views !== null) extra.views = views;
    if (likes !== null) extra.likes = likes;
    if (typeof v.tname === 'string' && v.tname !== '') extra.tname = v.tname;
    return { id, source: 'bilibili', url, title, author, uploader: author, durationSec, desc, cover: absPic(v.pic), views, likes, bvid, aid, extra };
  } catch { return null; }
}
/** 评论一条 → 采集项（url 省略：多条评论不能用同一个视频 URL 当去重键；id 唯一 → 账本按 i: 去重）。 */
export function mapBiliComment(c, aid) {
  try {
    if (c === null || typeof c !== 'object' || Array.isArray(c)) return null;
    const rpid = numOrNull(c.rpid);
    const text = stripHtml(c.content?.message ?? c.text ?? '').replace(/\s+/g, ' ').trim();
    if (rpid === null || text === '') return null;
    const like = numOrNull(c.like) ?? 0;
    const author = String(c.member?.uname ?? c.user ?? '').trim();
    const extra = { kind: 'comment', aid: aid ?? null, rpid };
    if (like > 0) extra.likes = like;
    return { id: `bili-comment:${aid ?? 'x'}:${rpid}`, source: 'bilibili', title: text, author, uploader: author, durationSec: null, desc: '', cover: null, extra };
  } catch { return null; }
}
/** 从 id/链接里认 B 站视频：BV 号（任意位置）或 av123；认不出 → null。 */
export function biliVideoIdOf(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return null;
  const m = /BV[0-9A-Za-z]{10}/.exec(s);
  if (m) return { bvid: m[0] };
  const av = /^av(\d+)$/i.exec(s);
  if (av) return { aid: Number(av[1]) };
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const bv = u.searchParams.get('bvid');
    if (typeof bv === 'string' && /^BV[0-9A-Za-z]{10}$/.test(bv)) return { bvid: bv };
    const a = u.searchParams.get('aid');
    if (typeof a === 'string' && /^\d+$/.test(a)) return { aid: Number(a) };
  } catch { /* 非链接 */ }
  return null;
}

/** 可注入 fetch 的 JSON 请求：HTTP 错/超时/网络错/坏 JSON → {ok:false, why}，永不抛。 */
async function fetchJson(url, { fetchImpl, headers, timeoutMs }) {
  if (typeof fetchImpl !== 'function') return { ok: false, why: 'network' };
  let ctrl = null;
  try { if (typeof AbortController === 'function') ctrl = new AbortController(); } catch { ctrl = null; }
  let timer = null;
  const timeoutP = new Promise((resolve) => { timer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch { /* ignore */ } resolve({ ok: false, why: 'timeout' }); }, timeoutMs); try { timer.unref?.(); } catch { /* ignore */ } });
  const run = (async () => {
    try {
      const res = await fetchImpl(url, { method: 'GET', headers, signal: ctrl ? ctrl.signal : undefined });
      if (!res || typeof res !== 'object') return { ok: false, why: 'bad-response' };
      if (res.ok === false || (typeof res.status === 'number' && res.status >= 400)) return { ok: false, why: 'http' };
      let json;
      if (typeof res.text === 'function') {
        const text = await res.text();
        if (typeof text !== 'string') return { ok: false, why: 'bad-response' };
        try { json = JSON.parse(text); } catch { return { ok: false, why: 'bad-response' }; }
      } else if (typeof res.json === 'function') {
        try { json = await res.json(); } catch { return { ok: false, why: 'bad-response' }; }
      } else if (res.body && typeof res.body === 'string') {
        try { json = JSON.parse(res.body); } catch { return { ok: false, why: 'bad-response' }; }
      } else return { ok: false, why: 'bad-response' };
      if (json === null || typeof json !== 'object') return { ok: false, why: 'bad-response' };
      return { ok: true, json };
    } catch { return { ok: false, why: 'network' }; }
  })();
  try { return await Promise.race([run, timeoutP]); } finally { if (timer) clearTimeout(timer); }
}
function qs(params) {
  return Object.keys(params || {}).filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '').map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`).join('&');
}

/** 创建 B 站只读采集器：opts {fetchImpl, now, timeoutMs, wbiCache, userAgent, cookie|getCookie}。返回 async look(req) → {ok, items|why}。 */
export function createBilibiliCollector(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : globalThis.fetch;
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const timeoutMs = typeof o.timeoutMs === 'number' && o.timeoutMs > 0 ? o.timeoutMs : WORLD_LOOK_TIMEOUT_MS;
  const cache = o.wbiCache && typeof o.wbiCache === 'object' ? o.wbiCache : sharedWbiCache;
  const headers = { 'user-agent': typeof o.userAgent === 'string' && o.userAgent !== '' ? o.userAgent : BILI_UA, referer: 'https://www.bilibili.com/', accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9' };
  const readCookie = () => {
    try { return cookieHeaderValue(typeof o.getCookie === 'function' ? o.getCookie() : o.cookie); } catch { return ''; }
  };
  const headersNow = () => { const ck = readCookie(); return ck === '' ? headers : { ...headers, cookie: ck }; };
  const cookieTag = (ck) => (ck === '' ? '' : createHash('sha256').update(ck).digest('hex').slice(0, 12));

  const getJson = (pathWithQuery) => fetchJson(BILI_API + pathWithQuery, { fetchImpl, headers: headersNow(), timeoutMs });
  async function wbiKey(force) {
    const tag = cookieTag(readCookie());
    if (!force && typeof cache.mk === 'string' && cache.mk.length === 32 && typeof cache.at === 'number' && now() - cache.at < WBI_TTL_MS && (typeof cache.ckTag === 'string' ? cache.ckTag : '') === tag) return cache.mk;
    const r = await getJson('/x/web-interface/nav');
    if (!r.ok) return '';
    const w = r.json?.data?.wbi_img || {};
    const base = (u) => String(u ?? '').split('?')[0].split('/').pop().split('.')[0];
    const mk = mixinKey(base(w.img_url), base(w.sub_url));
    if (mk.length !== 32) return '';
    cache.mk = mk; cache.at = now(); cache.ckTag = tag;
    return mk;
  }
  async function api(path, params, signed = false) {
    let query;
    if (signed) {
      const mk = await wbiKey(false);
      if (mk === '') return { ok: false, why: 'no-wbi' };
      query = signQuery(params, mk, Math.floor(now() / 1000));
    } else query = qs(params);
    const r = await getJson(path + (query ? `?${query}` : ''));
    if (!r.ok) return r;
    if (r.json.code !== 0) return { ok: false, why: RISK_CODES.has(r.json.code) ? 'risk' : 'api-error' };
    return { ok: true, data: r.json.data };
  }
  async function viewOf(id, params) {
    const r = await api('/x/web-interface/view', params ?? { [id.bvid !== undefined ? 'bvid' : 'aid']: id.bvid !== undefined ? id.bvid : id.aid });
    if (!r.ok) return r;
    if (!r.data || typeof r.data !== 'object') return { ok: false, why: 'bad-response' };
    return r;
  }

  return async function lookBilibili(req) {
    try {
      const what = req && typeof req === 'object' ? req.what : undefined;
      const want = Number.isInteger(req?.limit) && req.limit >= 1 && req.limit <= 10 ? req.limit : 10;
      if (what === 'home') {
        const r = await api('/x/web-interface/popular', { ps: Math.min(50, Math.max(want * 2, want)), pn: 1 });
        if (!r.ok) return r;
        if (!Array.isArray(r.data?.list)) return { ok: false, why: 'bad-response' };
        return { ok: true, items: r.data.list.map(mapBiliVideo).filter(Boolean) };
      }
      if (what === 'rank' || what === 'hot') {
        const r = await api('/x/web-interface/ranking/v2', { rid: 0, type: 'all' });
        if (!r.ok) return r;
        if (!Array.isArray(r.data?.list)) return { ok: false, why: 'bad-response' };
        return { ok: true, items: r.data.list.slice(0, Math.max(want * 3, 20)).map(mapBiliVideo).filter(Boolean) };
      }
      if (what === 'search') {
        const kw = String(req?.query ?? '').trim().slice(0, 40);
        if (kw === '') return { ok: false, why: 'bad-args' };
        // 实测 search/type 对未登录请求直接返回 HTTP 412（request was banned）；all/v2 用同一 WBI 签名可正常返回视频模块。
        const params = { keyword: kw, page: 1 };
        let r = await api('/x/web-interface/search/all/v2', params, true);
        if (!r.ok && r.why === 'risk') { // 签名接口 -412 可能是 WBI 过期：刷新密钥重试一次
          const mk = await wbiKey(true);
          if (mk !== '') { const q = signQuery(params, mk, Math.floor(now() / 1000)); const rr = await getJson(`/x/web-interface/search/all/v2?${q}`); r = rr.ok ? (rr.json.code === 0 ? { ok: true, data: rr.json.data } : { ok: false, why: RISK_CODES.has(rr.json.code) ? 'risk' : 'api-error' }) : rr; }
        }
        if (!r.ok) return r;
        const modules = Array.isArray(r.data?.result) ? r.data.result : null;
        if (modules === null) return { ok: false, why: 'bad-response' };
        const videoMod = modules.find((m) => m && m.result_type === 'video' && Array.isArray(m.data));
        const list = videoMod ? videoMod.data : [];
        const items = list.map(mapBiliVideo).filter(Boolean).slice(0, want);
        return items.length > 0 ? { ok: true, items } : { ok: false, why: 'empty' };
      }
      if (what === 'video') {
        const id = biliVideoIdOf(req?.id);
        if (!id) return { ok: false, why: 'bad-args' };
        const r = await viewOf(id);
        if (!r.ok) return r;
        const item = mapBiliVideo(r.data);
        if (!item) return { ok: false, why: 'bad-response' };
        const d = r.data;
        item.desc = String(d.desc ?? '').replace(/\s+/g, ' ').trim();
        item.extra = { ...(item.extra || {}), cid: numOrNull(d.pages?.[0]?.cid, d.cid, d.cid === 0 ? 0 : null), replyCount: numOrNull(d.stat?.reply) };
        return { ok: true, items: [item] };
      }
      if (what === 'comments') {
        const rawId = String(req?.id ?? '').trim();
        let aid = null, bvidOfId = null;
        if (/^\d+$/.test(rawId)) aid = Number(rawId);
        else { const id = biliVideoIdOf(rawId); if (!id) return { ok: false, why: 'bad-args' }; if (id.aid !== undefined) aid = id.aid; else bvidOfId = id.bvid; }
        if (aid === null) {
          const vr = await viewOf({ bvid: bvidOfId });
          if (!vr.ok) return vr;
          aid = numOrNull(vr.data?.aid);
          if (aid === null || aid <= 0) return { ok: false, why: 'bad-response' };
        }
        const r = await api('/x/v2/reply', { type: 1, oid: aid, sort: 2, ps: want, pn: 1 });
        if (!r.ok) return r;
        const replies = r.data?.replies;
        if (!Array.isArray(replies) || replies.length === 0) return { ok: false, why: 'empty' };
        const items = replies.map((c) => mapBiliComment(c, aid)).filter(Boolean).slice(0, want);
        return items.length ? { ok: true, items } : { ok: false, why: 'bad-response' };
      }
      return { ok: false, why: 'bad-args' };
    } catch { return { ok: false, why: 'bad-response' }; }
  };
}

/** 汇总采集入口：按 source 分发（B 站直连；抖音采集器由调用方在 C 项注入 opts.douyin，缺省不冒充）。 */
export function createWorldLook(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const bili = createBilibiliCollector(o);
  const douyin = typeof o.douyin === 'function' ? o.douyin : null;
  return async function look(req) {
    try {
      if (!req || typeof req !== 'object') return { ok: false, why: 'bad-args' };
      if (req.source === 'bilibili') return await bili(req);
      if (req.source === 'douyin') return typeof douyin === 'function' ? await douyin(req) : { ok: false, why: 'not-configured' };
      return { ok: false, why: 'bad-args' };
    } catch { return { ok: false, why: 'bad-response' }; }
  };
}
