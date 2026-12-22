/** 集成层 · 登录默认 transport（B 站扫码 / 抖音浏览器登录）：只做请求与读 cookie，不落日志、不吐凭据明文、永不抛。 */
import { createDouyinTransport } from './worlddouyin.js';
import { BILI_UA } from './worldlook.js';

export const BILI_QR_GENERATE_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate';
export const BILI_QR_POLL_URL = 'https://passport.bilibili.com/x/passport-login/web/qrcode/poll';
export const DOUYIN_LOGIN_URL = 'https://www.douyin.com/';
const BILI_AUTH_NAMES = Object.freeze(['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']);
const DOUYIN_AUTH_NAMES = Object.freeze(['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard']);

function headerCookies(res) {
  try {
    const h = res && res.headers;
    if (!h) return [];
    if (typeof h.getSetCookie === 'function') {
      const arr = h.getSetCookie();
      if (Array.isArray(arr)) return arr.filter((x) => typeof x === 'string' && x !== '');
    }
    const raw = typeof h.get === 'function' ? h.get('set-cookie') : null;
    if (typeof raw !== 'string' || raw === '') return [];
    return raw.split(/,(?=\s*[A-Za-z0-9_\-]+=)/).map((x) => x.trim()).filter(Boolean);
  } catch { return []; }
}
function parseSetCookiePairs(lines) {
  const out = {};
  for (const line of Array.isArray(lines) ? lines : []) {
    const first = String(line).split(';')[0] || '';
    const i = first.indexOf('=');
    if (i <= 0) continue;
    const name = first.slice(0, i).trim();
    const value = first.slice(i + 1).trim();
    if (name !== '' && value !== '') out[name] = value;
  }
  return out;
}
function cookieStringOf(map) {
  return BILI_AUTH_NAMES.map((n) => (typeof map[n] === 'string' && map[n] !== '' ? `${n}=${map[n]}` : '')).filter(Boolean).join('; ');
}
function cookieMapFromLoginUrl(u) {
  const out = {};
  try {
    if (typeof u !== 'string' || u === '') return out;
    const x = new URL(u);
    for (const n of BILI_AUTH_NAMES) {
      const v = x.searchParams.get(n);
      if (typeof v === 'string' && v !== '') out[n] = v;
    }
  } catch { /* 忽略 */ }
  return out;
}
async function fetchJson(fetchImpl, url, headers, timeoutMs) {
  if (typeof fetchImpl !== 'function') return { ok: false, why: 'network' };
  let ctrl = null;
  try { if (typeof AbortController === 'function') ctrl = new AbortController(); } catch { ctrl = null; }
  let timer = null;
  const timeoutP = new Promise((resolve) => {
    timer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch { /* ignore */ } resolve({ ok: false, why: 'timeout' }); }, timeoutMs);
    try { timer.unref?.(); } catch { /* ignore */ }
  });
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
      } else return { ok: false, why: 'bad-response' };
      if (json === null || typeof json !== 'object') return { ok: false, why: 'bad-response' };
      return { ok: true, json, setCookies: headerCookies(res) };
    } catch { return { ok: false, why: 'network' }; }
  })();
  try { return await Promise.race([run, timeoutP]); } finally { if (timer) clearTimeout(timer); }
}

/** B 站官方扫码登录 transport：fetch 可注入（测试）。返回 request({op:'qr.start'|'qr.poll', params})。 */
export function createBiliRequest(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const fetchImpl = Object.prototype.hasOwnProperty.call(o, 'fetchImpl') ? o.fetchImpl : globalThis.fetch;
  const timeoutMs = Number.isFinite(o.timeoutMs) && o.timeoutMs > 0 ? o.timeoutMs : 8000;
  const headers = { 'user-agent': typeof o.userAgent === 'string' && o.userAgent !== '' ? o.userAgent : BILI_UA, referer: 'https://www.bilibili.com/', accept: 'application/json, text/plain, */*', 'accept-language': 'zh-CN,zh;q=0.9' };
  return async function biliRequest(r) {
    try {
      const op = r && typeof r === 'object' ? r.op : '';
      if (op === 'qr.start') {
        const res = await fetchJson(fetchImpl, BILI_QR_GENERATE_URL, headers, timeoutMs);
        if (!res.ok) return { ok: false, why: res.why };
        const d = res.json.data;
        if (res.json.code !== 0 || !d || typeof d !== 'object') return { ok: false, why: 'api-error' };
        if (typeof d.qrcode_key !== 'string' || d.qrcode_key === '' || typeof d.url !== 'string' || d.url === '') return { ok: false, why: 'bad-response' };
        return { ok: true, key: d.qrcode_key, url: d.url };
      }
      if (op === 'qr.poll') {
        const key = r && r.params && typeof r.params.key === 'string' ? r.params.key : '';
        if (key === '') return { ok: false, why: 'bad-args' };
        const res = await fetchJson(fetchImpl, `${BILI_QR_POLL_URL}?qrcode_key=${encodeURIComponent(key)}`, headers, timeoutMs);
        if (!res.ok) return { ok: false, why: res.why };
        const d = res.json.data;
        if (res.json.code !== 0 || !d || typeof d !== 'object') return { ok: false, why: 'api-error' };
        const code = typeof d.code === 'number' ? d.code : NaN;
        if (code === 86101) return { ok: true, state: 'pending' };
        if (code === 86090) return { ok: true, state: 'scanned' };
        if (code === 86038) return { ok: true, state: 'expired' };
        if (code === 0) {
          const fromHeaders = parseSetCookiePairs(res.setCookies);
          const fromUrl = cookieMapFromLoginUrl(d.url);
          const cookie = cookieStringOf({ ...fromUrl, ...fromHeaders });
          if (cookie === '') return { ok: false, why: 'no-cookie' };
          return { ok: true, state: 'success', cookie };
        }
        return { ok: false, why: 'api-error' };
      }
      return { ok: false, why: 'unsupported' };
    } catch { return { ok: false, why: 'failed' }; }
  };
}

function cookieHeaderFromList(list) {
  const parts = [];
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.name !== 'string' || c.name === '' || typeof c.value !== 'string') continue;
    if (!DOUYIN_AUTH_NAMES.includes(c.name)) continue;
    const domain = typeof c.domain === 'string' ? c.domain.toLowerCase() : '';
    if (!domain.includes('douyin.com')) continue;
    if (typeof c.expires === 'number' && Number.isFinite(c.expires) && c.expires > 0 && c.expires * 1000 < Date.now()) continue;
    parts.push(`${c.name}=${c.value}`);
  }
  return parts.join('; ');
}
function hasDouyinSession(list) {
  for (const c of Array.isArray(list) ? list : []) {
    if (!c || typeof c.name !== 'string' || typeof c.value !== 'string' || c.value === '') continue;
    if (DOUYIN_AUTH_NAMES.includes(c.name)) return true;
  }
  return false;
}

/** 抖音登录 transport：用本机 Edge/Chromium + 数据根 douyin-profile 打开可见窗口，由用户登录；check 用 CDP 读 cookie（不打印值）。 */
export function createDouyinRequest(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const profileDir = typeof o.profileDir === 'string' ? o.profileDir : '';
  const factory = typeof o.transportFactory === 'function' ? o.transportFactory : createDouyinTransport;
  const loginUrl = typeof o.loginUrl === 'string' && o.loginUrl !== '' ? o.loginUrl : DOUYIN_LOGIN_URL;
  let transport = null;
  const close = async () => { const t = transport; transport = null; if (t && typeof t.close === 'function') { try { await t.close(); } catch { /* ignore */ } } };
  return async function douyinRequest(r) {
    try {
      const op = r && typeof r === 'object' ? r.op : '';
      if (op === 'browser.start') {
        await close();
        if (profileDir === '') return { ok: false, why: 'no-profile-dir' };
        const t = factory({
          profileDir,
          browserPath: typeof o.browserPath === 'string' ? o.browserPath : '',
          platform: o.platform,
          headless: o.headless === true,
          startTimeoutMs: o.startTimeoutMs,
          debugPort: o.debugPort,
        });
        if (!t || typeof t.start !== 'function') return { ok: false, why: 'no-transport' };
        transport = t;
        let st; try { st = await t.start(); } catch { st = null; }
        if (!st || st.ok !== true) { await close(); return { ok: false, why: (st && st.why) || 'browser-failed' }; }
        if (typeof t.navigate === 'function') {
          let nav; try { nav = await t.navigate(loginUrl); } catch { nav = null; }
          if (!nav || nav.ok === false) { await close(); return { ok: false, why: 'navigate-failed' }; }
        }
        return { ok: true };
      }
      if (op === 'browser.check') {
        if (!transport) return { ok: true, loggedIn: false };
        let list = [];
        if (typeof transport.cookies === 'function') {
          let r2; try { r2 = await transport.cookies(); } catch { r2 = null; }
          if (r2 && r2.ok === true && Array.isArray(r2.cookies)) list = r2.cookies;
          else if (r2 && r2.ok !== true) return { ok: false, why: r2.why || 'cookies-failed' };
        } else if (typeof transport.evaluate === 'function') {
          let ev; try { ev = await transport.evaluate('document.cookie'); } catch { ev = null; }
          if (ev && ev.ok === true && typeof ev.value === 'string' && ev.value !== '') {
            list = ev.value.split(';').map((p) => { const i = p.indexOf('='); return i > 0 ? { name: p.slice(0, i).trim(), value: p.slice(i + 1).trim(), domain: 'www.douyin.com' } : null; }).filter(Boolean);
          }
        }
        if (!hasDouyinSession(list)) return { ok: true, loggedIn: false };
        const cookie = cookieHeaderFromList(list);
        if (cookie === '') return { ok: true, loggedIn: false };
        // 不在这里关浏览器：设置页打开/刷新状态时浏览器可能还在让用户登录，立刻关闭会一闪就没了。
        // 旧窗口在下次 browser.start 时统一 close()。
        return { ok: true, loggedIn: true, cookie };
      }
      return { ok: false, why: 'unsupported' };
    } catch { return { ok: false, why: 'failed' }; }
  };
}
