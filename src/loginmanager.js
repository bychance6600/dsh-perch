/** 第 7 层 · 登录状态管理（core-207）：B站扫码/抖音默认浏览器登录的宿主壳；零依赖、注入 transport、cookie 只在闭包/onCookie、永不抛。 */
import { createBiliLogin, createDouyinLogin } from './sourcecollect.js';
const NOT_BILI = () => ({ ok: false, why: 'not-configured', message: '现在不能扫码登录' });
const NOT_DY = () => ({ ok: false, why: 'not-configured', message: '现在不能打开浏览器登录' });
const FAILED = (state) => ({ ok: false, why: 'login-failed', state: state || 'failed', message: '登录没成功，再试一次' });
export function createLoginManager(opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const biliRequest = o.biliRequest, douyinRequest = o.douyinRequest, now = typeof o.now === 'function' ? o.now : undefined;
  const onCookie = typeof o.onCookie === 'function' ? o.onCookie : null;
  let bili = null, biliKey = null, biliTold = false, douyin = null, douyinTold = false;
  const tell = (channel, login, told) => {
    if (told) return true;
    try {
      const c = login && typeof login.cookie === 'function' ? login.cookie() : null;
      if (typeof c === 'string' && c !== '') { if (onCookie) onCookie(channel, c); return true; }
    } catch { /* 回调失败不外抛，cookie 仍留闭包 */ }
    return told;
  };
  async function biliBegin() {
    try {
      if (typeof biliRequest !== 'function') return NOT_BILI();
      try { if (bili && typeof bili.reset === 'function') bili.reset(); } catch { /* ignore */ }
      bili = createBiliLogin({ request: biliRequest, now });
      biliKey = null; biliTold = false;
      const r = await bili.start();
      if (!r || r.ok !== true) { biliKey = null; return FAILED('failed'); }
      biliKey = typeof r.key === 'string' && r.key !== '' ? r.key : null;
      return { ok: true, state: r.state, url: r.url, key: r.key };
    } catch { biliKey = null; return FAILED('failed'); }
  }
  async function biliStatus() {
    try {
      if (!bili) return { ok: true, state: 'idle', loggedIn: false };
      const s0 = bili.status();
      if (!(s0 && s0.loggedIn === true) && biliKey !== null) { try { await bili.poll(biliKey); } catch { /* source 已兜底 */ } }
      const s = bili.status() || {};
      if (s.state !== 'pending' && s.state !== 'scanned') biliKey = null;
      if (s.loggedIn === true) biliTold = tell('bilibili', bili, biliTold); else if (s.state !== 'success') biliTold = false;
      return { ok: true, state: typeof s.state === 'string' ? s.state : 'idle', loggedIn: s.loggedIn === true };
    } catch { return { ...FAILED('failed'), loggedIn: false }; }
  }
  function biliCancel() {
    try { if (bili && typeof bili.reset === 'function') bili.reset(); } catch { /* ignore */ }
    biliKey = null; biliTold = false;
    return { ok: true, state: 'idle' };
  }
  async function douyinOpen() {
    try {
      if (typeof douyinRequest !== 'function') return NOT_DY();
      try { if (douyin && typeof douyin.reset === 'function') douyin.reset(); } catch { /* ignore */ }
      douyin = createDouyinLogin({ request: douyinRequest });
      douyinTold = false;
      const r = await douyin.start();
      if (!r || r.ok !== true) return FAILED('failed');
      return { ok: true, state: r.state };
    } catch { return FAILED('failed'); }
  }
  async function douyinStatus() {
    try {
      if (!douyin) return { ok: true, loggedIn: false };
      let r = null; try { r = await douyin.check(); } catch { /* source 已兜底 */ }
      const s = douyin.status() || {}, loggedIn = !!(r && r.ok === true && s.loggedIn === true);
      douyinTold = loggedIn ? tell('douyin', douyin, douyinTold) : false;
      return { ok: true, loggedIn };
    } catch { return { ...FAILED('failed'), loggedIn: false }; }
  }
  function status() {
    try {
      const bs = bili ? bili.status() || {} : {}, ds = douyin ? douyin.status() || {} : {};
      return { ok: true, bilibili: { state: typeof bs.state === 'string' ? bs.state : 'idle', loggedIn: bs.loggedIn === true }, douyin: { loggedIn: ds.loggedIn === true } };
    } catch { return { ok: true, bilibili: { state: 'failed', loggedIn: false }, douyin: { loggedIn: false } }; }
  }
  const cookieOf = (login) => { try { return login && typeof login.cookie === 'function' ? (login.cookie() || null) : null; } catch { return null; } };
  return { biliBegin, biliCancel, biliStatus, douyinOpen, douyinStatus, status, biliCookie: () => cookieOf(bili), douyinCookie: () => cookieOf(douyin) };
}
