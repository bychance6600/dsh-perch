/** 第 5 层 · 采集器网络层（core-209）：B站/抖音传输适配器；零依赖、注入 fetchImpl/browserCall、永不抛；cookie 只进请求头，不进返回值。 */
import { RISK_RETCODES } from './sourcecollect.js';
export const BILI_ENDPOINTS = Object.freeze({
  home: 'https://api.bilibili.com/x/web-interface/homepage/rcmd',
  rank: 'https://api.bilibili.com/x/web-interface/ranking/v2',
  search: 'https://api.bilibili.com/x/web-interface/search/type',
  video: 'https://api.bilibili.com/x/web-interface/view',
  comments: 'https://api.bilibili.com/x/v2/reply',
});
export const DOUYIN_ENDPOINTS = Object.freeze({
  home: 'https://www.douyin.com/aweme/v1/web/tab/feed/',
  search: 'https://www.douyin.com/aweme/v1/web/search/item/',
  video: 'https://www.douyin.com/aweme/v1/web/aweme/detail/',
  comments: 'https://www.douyin.com/aweme/v1/web/comment/list/',
  hot: 'https://www.douyin.com/aweme/v1/web/hot/search/list/',
});
export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
export const RISK_HTTP = Object.freeze([403, 429]);
export const DOUYIN_RISK_STATUS = Object.freeze([8, 2154]);
export const BILI_HEADERS = Object.freeze({ 'User-Agent': UA, Referer: 'https://www.bilibili.com/' });
export const DOUYIN_HEADERS = Object.freeze({ 'User-Agent': UA, Referer: 'https://www.douyin.com/' });
const FAILED = Object.freeze({ ok: false, why: 'failed' });
const RISK = Object.freeze({ ok: false, why: 'risk' });
const NOT_CONFIGURED = Object.freeze({ ok: false, why: 'not-configured' });
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const isId = (v) => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v));
const qs = (pairs) => pairs.filter(([, v]) => v !== undefined && v !== null && v !== '')
  .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
const timeoutOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 15000);

/** 发一次 fetch 并读 JSON：{kind:'ok',json} | {kind:'risk'} | {kind:'failed'}；永不抛；超时用注入的 timeoutMs。 */
async function fetchJson(fetchImpl, url, headers, timeoutMs) {
  let timer = null, ac = null;
  try {
    if (typeof AbortController === 'function') {
      ac = new AbortController();
      timer = setTimeout(() => { try { ac.abort(); } catch { /* ignore */ } }, timeoutMs);
      try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
    }
    const opts = ac ? { headers, signal: ac.signal } : { headers };
    const res = await fetchImpl(url, opts);
    if (!res || typeof res !== 'object' || typeof res.json !== 'function') return { kind: 'failed' };
    if (res.ok === false) return { kind: RISK_HTTP.includes(res.status) ? 'risk' : 'failed' };
    let json;
    try { json = await res.json(); } catch { return { kind: 'failed' }; }
    return { kind: 'ok', json };
  } catch { return { kind: 'failed' }; } finally { if (timer) clearTimeout(timer); }
}

const hasOp = (map, op) => Object.prototype.hasOwnProperty.call(map, op);

function biliUrl(op, params) {
  if (!hasOp(BILI_ENDPOINTS, op)) return null;
  const base = BILI_ENDPOINTS[op];
  const p = obj(params), pairs = [], sig = [];
  for (const k of ['wts', 'w_rid']) if (p[k] !== undefined && p[k] !== null && p[k] !== '') sig.push([k, p[k]]);
  if (op === 'home' || op === 'rank') pairs.push(['page_size', p.page_size]);
  else if (op === 'search') {
    if (typeof p.keyword !== 'string' || p.keyword === '') return null;
    pairs.push(['search_type', 'video'], ['keyword', p.keyword], ['page', p.page === undefined ? 1 : p.page], ['page_size', p.page_size]);
  } else if (op === 'video') {
    if (typeof p.bvid !== 'string' || p.bvid === '') return null;
    pairs.push(['bvid', p.bvid]);
  } else if (op === 'comments') {
    if (typeof p.bvid !== 'string' || p.bvid === '') return null;
    pairs.push(['type', 1], ['oid', p.bvid], ['pn', p.page === undefined ? 1 : p.page], ['ps', p.page_size]);
  }
  const q = qs([...pairs, ...sig]);
  return q ? `${base}?${q}` : base;
}

/** B站响应归一：风险码→RISK；非 0 code/retcode→FAILED；成功→对齐 sourcecollect.normalizeData 的 data 形状。 */
function biliNormalize(op, json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return FAILED;
  if (RISK_RETCODES.includes(json.code) || RISK_RETCODES.includes(json.retcode)) return RISK;
  if (json.code !== undefined && json.code !== null && json.code !== 0) return FAILED;
  if (json.retcode !== undefined && json.retcode !== null && json.retcode !== 0) return FAILED;
  const d = obj(json.data);
  if (op === 'video') {
    if (!json.data || typeof json.data !== 'object' || Array.isArray(json.data)) return FAILED;
    return { ok: true, data: json.data };
  }
  if (op === 'comments') return Array.isArray(d.replies) ? { ok: true, data: { replies: d.replies } } : FAILED;
  const list = Array.isArray(d.list) ? d.list : Array.isArray(d.result) ? d.result : Array.isArray(obj(d.data).list) ? d.data.list : null;
  return list === null ? FAILED : { ok: true, data: { list } };
}

/** B站传输适配器：注入 {fetchImpl, cookie, now, timeoutMs}；cookie 只进 Cookie header；返回 {ok:true,data}|{ok:false,why}。 */
export function createBilibiliTransport(opts) {
  const o = obj(opts);
  const fetchImpl = o.fetchImpl;
  const cookie = typeof o.cookie === 'string' && o.cookie !== '' ? o.cookie : null;
  const timeoutMs = timeoutOf(o.timeoutMs);
  async function request(req) {
    try {
      if (typeof fetchImpl !== 'function') return NOT_CONFIGURED;
      const r = obj(req), op = typeof r.op === 'string' ? r.op : '';
      const url = biliUrl(op, r.params);
      if (url === null) return FAILED;
      const headers = { ...BILI_HEADERS };
      if (cookie !== null) headers.Cookie = cookie;
      const got = await fetchJson(fetchImpl, url, headers, timeoutMs);
      if (got.kind !== 'ok') return got.kind === 'risk' ? RISK : FAILED;
      return biliNormalize(op, got.json);
    } catch { return FAILED; }
  }
  return { request };
}

const pickArr = (...cands) => { for (const c of cands) if (Array.isArray(c)) return c; return null; };

/** 抖音响应归一：status_code 非 0 或 code/retcode 风控→RISK；失败→FAILED；成功→对齐 sourcecollect.normalizeData（list/item/comments）。 */
function douyinNormalize(op, json) {
  if (!hasOp(DOUYIN_ENDPOINTS, op)) return FAILED;
  if (Array.isArray(json)) return op === 'video' ? FAILED : { ok: true, data: op === 'comments' ? { comments: json } : { list: json } };
  if (!json || typeof json !== 'object') return FAILED;
  const status = json.status_code;
  if (typeof status === 'number' && status !== 0) return RISK;
  if (RISK_RETCODES.includes(json.code) || RISK_RETCODES.includes(json.retcode)) return RISK;
  if (json.code !== undefined && json.code !== null && json.code !== 0) return FAILED;
  const d = obj(json.data);
  if (op === 'video') {
    for (const c of [json.item, json.aweme_detail, d.aweme_detail, d.item, d, json.list, json.data]) {
      if (c && typeof c === 'object' && !Array.isArray(c) && isId(c.aweme_id)) return { ok: true, data: { item: c } };
    }
    const arr = pickArr(json.aweme_list, d.aweme_list);
    if (arr && arr.length > 0 && arr[0] && typeof arr[0] === 'object') return { ok: true, data: { item: arr[0] } };
    return FAILED;
  }
  if (op === 'comments') {
    const arr = pickArr(json.comments, d.comments, json.comment_list, d.comment_list);
    return arr === null ? FAILED : { ok: true, data: { comments: arr } };
  }
  const arr = pickArr(json.list, json.aweme_list, d.aweme_list, d.list, obj(d.data).aweme_list, obj(d.data).list, d.data, json.data);
  return arr === null ? FAILED : { ok: true, data: { list: arr } };
}

function douyinUrl(op, params) {
  if (!hasOp(DOUYIN_ENDPOINTS, op)) return null;
  const base = DOUYIN_ENDPOINTS[op];
  const p = obj(params), pairs = [];
  if (op === 'home') pairs.push(['count', p.count]);
  else if (op === 'search') {
    if (typeof p.keyword !== 'string' || p.keyword === '') return null;
    pairs.push(['keyword', p.keyword], ['count', p.count]);
  } else if (op === 'video') {
    if (!isId(p.aweme_id)) return null;
    pairs.push(['aweme_id', p.aweme_id]);
  } else if (op === 'comments') {
    if (!isId(p.aweme_id)) return null;
    pairs.push(['aweme_id', p.aweme_id], ['count', p.count]);
  } else if (op === 'hot' && p.count !== undefined) pairs.push(['count', p.count]);
  const q = qs(pairs);
  return q ? `${base}?${q}` : base;
}

/** 抖音传输适配器：优先注入的 browserCall({op,params})，否则注入 fetchImpl 走 web 接口；两者都缺→not-configured；永不抛。 */
export function createDouyinTransport(opts) {
  const o = obj(opts);
  const fetchImpl = o.fetchImpl, browserCall = o.browserCall, timeoutMs = timeoutOf(o.timeoutMs);
  async function request(req) {
    try {
      const r = obj(req), op = typeof r.op === 'string' ? r.op : '';
      if (!hasOp(DOUYIN_ENDPOINTS, op)) return FAILED;
      if (typeof browserCall === 'function') {
        let res;
        try { res = await browserCall({ op, params: r.params }); } catch { return FAILED; }
        if (!res || typeof res !== 'object') return FAILED;
        if (res.ok === false) return res.why === 'risk' ? RISK : FAILED;
        if (res.ok === true) return douyinNormalize(op, res.data);
        if (res.ok === undefined) return douyinNormalize(op, res);
        return FAILED;
      }
      if (typeof fetchImpl !== 'function') return NOT_CONFIGURED;
      const url = douyinUrl(op, r.params);
      if (url === null) return FAILED;
      const got = await fetchJson(fetchImpl, url, { ...DOUYIN_HEADERS }, timeoutMs);
      if (got.kind !== 'ok') return got.kind === 'risk' ? RISK : FAILED;
      return douyinNormalize(op, got.json);
    } catch { return FAILED; }
  }
  return { request };
}
