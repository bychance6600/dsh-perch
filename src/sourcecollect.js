/** 第 5 层 · 来源采集器核心（core-191）：B站/抖音只读采集 + WBI 签名 + 登录状态机；零依赖、永不抛、不碰 fs/时钟/网络（全走注入 transport）。 */
import { createHash } from 'node:crypto';
export const BILI_ACTIONS = Object.freeze(['home', 'rank', 'search', 'video', 'comments']);
export const DOUYIN_ACTIONS = Object.freeze(['home', 'search', 'video', 'comments', 'hot']);
export const COLLECT_MAX_ITEMS = 10;
export const RISK_RETCODES = Object.freeze([-352, -412, 412]);
export const WBI_MIXIN_KEY_ENC_TAB = Object.freeze([
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]);
const S = (v) => (typeof v === 'string' ? v : '');
const STR = (v) => (typeof v === 'string' ? v : (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''));
const NUM = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const CUT = (v) => S(v).slice(0, 200);
const md5 = (s) => createHash('md5').update(s).digest('hex');
/** WBI 重排：imgKey+subKey 按表取 64 位再截前 32；坏输入 → ''。 */
export function mixinKey(imgKey, subKey) {
  try {
    if (typeof imgKey !== 'string' || typeof subKey !== 'string' || imgKey === '' || subKey === '') return '';
    const raw = imgKey + subKey; let out = '';
    for (let i = 0; i < 64; i += 1) { const idx = WBI_MIXIN_KEY_ENC_TAB[i]; if (idx < raw.length) out += raw[idx]; }
    return out.slice(0, 32);
  } catch { return ''; }
}
/** WBI 签名：参数按键排序 + wts，w_rid=md5(query+mixinKey)；返回 {wts,w_rid,query}；坏输入 → null；不改入参。 */
export function wbiSign(params, keys, nowSec) {
  try {
    if (!params || typeof params !== 'object' || Array.isArray(params)) return null;
    if (!keys || typeof keys !== 'object' || typeof nowSec !== 'number' || !Number.isFinite(nowSec)) return null;
    const mixin = mixinKey(keys.imgKey, keys.subKey);
    if (mixin === '') return null;
    const map = new Map();
    for (const k of Object.keys(params)) {
      const v = params[k];
      if (v === undefined || v === null || typeof v === 'object' || typeof v === 'function' || typeof v === 'symbol') continue;
      map.set(k, String(v));
    }
    const wts = Math.floor(nowSec);
    map.set('wts', String(wts));
    const query = [...map.keys()].sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(map.get(k))}`).join('&');
    return { wts, w_rid: md5(query + mixin), query };
  } catch { return null; }
}
/** 登录 url 脱敏：query/hash 中参数名匹配 token/secret/auth/ticket/cookie/access_token 的值换 ***；非串/解析失败 → null。 */
export function redactUrl(u) {
  try {
    if (typeof u !== 'string' || u === '') return null;
    const x = new URL(u), RE = /token|secret|auth|ticket|cookie|access_token/i;
    const mask = (p) => { for (const k of [...p.keys()]) if (RE.test(k)) p.set(k, '***'); };
    mask(x.searchParams);
    if (x.hash.length > 1) { const hp = new URLSearchParams(x.hash.slice(1)); mask(hp); x.hash = '#' + hp.toString(); }
    return x.href;
  } catch { return null; }
}
const biliVideo = (x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return null; const bvid = STR(x.bvid).trim(); if (bvid === '') return null; const owner = x.owner && typeof x.owner === 'object' ? x.owner : {}; return { id: bvid, source: 'bilibili', url: `https://www.bilibili.com/video/${bvid}`, title: CUT(x.title), author: S(owner.name), durationSec: NUM(x.duration), desc: CUT(x.desc), cover: S(x.pic) || null }; };
const biliReply = (x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return null; const rpid = STR(x.rpid).trim(); if (rpid === '') return null; const content = x.content && typeof x.content === 'object' ? x.content : {}, member = x.member && typeof x.member === 'object' ? x.member : {}; return { id: rpid, source: 'bilibili', url: null, title: CUT(content.message), author: S(member.uname), durationSec: null, desc: '', cover: null }; };
const dyItem = (x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return null; const aid = STR(x.aweme_id).trim(); if (aid === '') return null; const author = x.author && typeof x.author === 'object' ? x.author : {}, dur = NUM(x.duration), share = S(x.share_url); return { id: aid, source: 'douyin', url: share || `https://www.douyin.com/video/${aid}`, title: CUT(x.desc), author: S(author.nickname), durationSec: dur === null ? null : dur / 1000, desc: CUT(x.desc), cover: S(x.cover) || null }; };
const dyComment = (x) => { if (!x || typeof x !== 'object' || Array.isArray(x)) return null; const cid = STR(x.cid).trim(); if (cid === '') return null; const user = x.user && typeof x.user === 'object' ? x.user : {}; return { id: cid, source: 'douyin', url: null, title: CUT(x.text), author: S(user.nickname), durationSec: null, desc: '', cover: null }; };
const hitRisk = (data) => !!(data && typeof data === 'object' && (RISK_RETCODES.includes(data.code) || RISK_RETCODES.includes(data.retcode)));
const pickList = (data, key) => (data && typeof data === 'object' && Array.isArray(data[key]) ? data[key] : null);
const mapItems = (arr, fn, limit) => { const out = []; for (let i = 0; i < arr.length && out.length < limit; i += 1) { let it = null; try { it = fn(arr[i]); } catch { it = null; } if (it !== null) out.push(it); } return out; };
function readArgs(args) {
  try {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
    const { source, what, query, id, limit } = args;
    const actions = source === 'bilibili' ? BILI_ACTIONS : source === 'douyin' ? DOUYIN_ACTIONS : null;
    if (!actions || typeof what !== 'string' || !actions.includes(what)) return null;
    if (what === 'search' && !(typeof query === 'string' && query.trim() !== '')) return null;
    if ((what === 'video' || what === 'comments') && !(typeof id === 'string' && id.trim() !== '')) return null;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > COLLECT_MAX_ITEMS)) return null;
    return { source, what, query: typeof query === 'string' ? query : undefined, id: typeof id === 'string' ? id : undefined, limit: limit === undefined ? COLLECT_MAX_ITEMS : limit };
  } catch { return null; }
}
const biliParams = (what, a) => (what === 'home' || what === 'rank' ? { page_size: a.limit } : what === 'search' ? { keyword: a.query, page: 1, page_size: a.limit } : what === 'video' ? { bvid: a.id } : { bvid: a.id, page: 1, page_size: a.limit });
const dyParams = (what, a) => (what === 'home' ? { count: a.limit } : what === 'search' ? { keyword: a.query, count: a.limit } : what === 'video' ? { aweme_id: a.id } : what === 'comments' ? { aweme_id: a.id, count: a.limit } : {});
function normalizeData(source, what, data, limit) {
  try {
    if (!data || typeof data !== 'object') return null;
    if (source === 'bilibili') {
      if (what === 'video') { const it = biliVideo(data); return it === null ? null : [it].slice(0, limit); }
      const arr = pickList(data, what === 'comments' ? 'replies' : 'list');
      return arr === null ? null : mapItems(arr, what === 'comments' ? biliReply : biliVideo, limit);
    }
    if (what === 'video') {
      const raw = data.item !== undefined && data.item !== null ? data.item : data.list;
      if (Array.isArray(raw)) return mapItems(raw, dyItem, limit);
      const it = dyItem(raw); return it === null ? null : [it].slice(0, limit);
    }
    const arr = pickList(data, what === 'comments' ? 'comments' : 'list');
    return arr === null ? null : mapItems(arr, what === 'comments' ? dyComment : dyItem, limit);
  } catch { return null; }
}
const WBI_OPS = Object.freeze(['search', 'comments', 'rank']);
/** 采集器：注入 {bilibili,douyin} transport（request({op,params})，bilibili 可带 keys() 同步/异步）与 now（秒）；look 永不 reject。 */
export function createCollector(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const nowFn = typeof o.now === 'function' ? o.now : () => 0;
  const nowSec = () => { try { const t = nowFn(); return typeof t === 'number' && Number.isFinite(t) ? Math.floor(t) : 0; } catch { return 0; } };
  async function look(args) {
    try {
      const a = readArgs(args);
      if (a === null) return { ok: false, why: 'bad-args' };
      const tr = a.source === 'bilibili' ? o.bilibili : o.douyin;
      if (!tr || typeof tr.request !== 'function') return { ok: false, why: 'failed' };
      let params = a.source === 'bilibili' ? biliParams(a.what, a) : dyParams(a.what, a);
      if (a.source === 'bilibili' && WBI_OPS.includes(a.what) && typeof tr.keys === 'function') {
        try { const keys = await tr.keys(); if (keys && typeof keys === 'object') { const sig = wbiSign(params, keys, nowSec()); if (sig !== null) params = { ...params, wts: sig.wts, w_rid: sig.w_rid }; } } catch { /* 未签继续 */ }
      }
      let res;
      try { res = await tr.request({ op: a.what, params }); } catch { return { ok: false, why: 'failed' }; }
      if (!res || typeof res !== 'object') return { ok: false, why: 'failed' };
      if (res.ok === false && res.why === 'risk') return { ok: false, why: 'risk' };
      if (res.ok !== true) return { ok: false, why: 'failed' };
      if (hitRisk(res.data)) return { ok: false, why: 'risk' };
      const items = normalizeData(a.source, a.what, res.data, a.limit);
      if (items === null) return { ok: false, why: 'failed' };
      return { ok: true, items };
    } catch { return { ok: false, why: 'failed' }; }
  }
  return { look };
}
/** B站扫码登录状态机：cookie 只在 cookie() 返回，不进 status/返回值；离开 success 即清 cookie；request 失败/抛 → failed 不抛。 */
export function createBiliLogin(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const request = o.request;
  let state = 'idle', key = null, cookieVal = null;
  const call = async (op, params) => {
    if (typeof request !== 'function') return null;
    try { return await (params === undefined ? request({ op }) : request({ op, params })); } catch { return null; }
  };
  async function start() {
    cookieVal = null;
    try {
      const r = await call('qr.start');
      if (!r || r.ok !== true || !(typeof r.key === 'string' && r.key !== '') || !(typeof r.url === 'string' && r.url !== '')) { state = 'failed'; key = null; return { ok: false, state: 'failed' }; }
      key = r.key; state = 'pending';
      return { ok: true, key: r.key, url: redactUrl(r.url), state: 'pending' };
    } catch { state = 'failed'; key = null; return { ok: false, state: 'failed' }; }
  }
  async function poll(k) {
    cookieVal = null;
    try {
      const useKey = typeof k === 'string' && k !== '' ? k : (typeof key === 'string' ? key : null);
      if (useKey === null) { state = 'failed'; return { ok: false, state: 'failed' }; }
      const r = await call('qr.poll', { key: useKey });
      if (!r || r.ok !== true) { state = 'failed'; return { ok: false, state: 'failed' }; }
      if (r.state === 'success') {
        if (typeof r.cookie !== 'string' || r.cookie === '') { state = 'failed'; return { ok: false, state: 'failed' }; }
        cookieVal = r.cookie; state = 'success'; key = null; return { ok: true, state: 'success' };
      }
      if (r.state === 'pending' || r.state === 'scanned') { state = r.state; return { ok: true, state: r.state }; }
      if (r.state === 'expired') { state = 'expired'; key = null; return { ok: true, state: 'expired' }; }
      state = 'failed'; return { ok: false, state: 'failed' };
    } catch { state = 'failed'; return { ok: false, state: 'failed' }; }
  }
  const status = () => ({ state, loggedIn: state === 'success' && typeof cookieVal === 'string' && cookieVal !== '' });
  const cookie = () => (typeof cookieVal === 'string' && cookieVal !== '' ? cookieVal : null);
  const reset = () => { state = 'idle'; key = null; cookieVal = null; };
  return { start, poll, status, cookie, reset };
}
/** 抖音浏览器登录状态机：status 只有 {loggedIn}；cookie 只在 cookie()；离开 success 即清 cookie；不暴露 url/token。 */
export function createDouyinLogin(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const request = o.request;
  let state = 'idle', cookieVal = null;
  const call = async (op) => { if (typeof request !== 'function') return null; try { return await request({ op }); } catch { return null; } };
  async function start() {
    cookieVal = null;
    try {
      const r = await call('browser.start');
      if (!r || r.ok !== true) { state = 'failed'; return { ok: false, state: 'failed' }; }
      state = 'pending'; return { ok: true, state: 'pending' };
    } catch { state = 'failed'; return { ok: false, state: 'failed' }; }
  }
  async function check() {
    cookieVal = null;
    try {
      const r = await call('browser.check');
      if (!r || r.ok !== true) { state = 'failed'; return { ok: false, loggedIn: false, state: 'failed' }; }
      if (r.loggedIn === true) {
        if (typeof r.cookie !== 'string' || r.cookie === '') { state = 'failed'; return { ok: false, loggedIn: false, state: 'failed' }; }
        cookieVal = r.cookie; state = 'success'; return { ok: true, loggedIn: true, state: 'success' };
      }
      state = 'pending'; return { ok: true, loggedIn: false, state: 'pending' };
    } catch { state = 'failed'; return { ok: false, loggedIn: false, state: 'failed' }; }
  }
  const status = () => ({ loggedIn: state === 'success' && typeof cookieVal === 'string' && cookieVal !== '' });
  const cookie = () => (typeof cookieVal === 'string' && cookieVal !== '' ? cookieVal : null);
  const reset = () => { state = 'idle'; cookieVal = null; };
  return { start, check, status, cookie, reset };
}
