/**
 * 第 5 层 · 来源登录与脱敏（core-191）：B站/抖音登录状态机 + 登录 url 脱敏；
 * 零依赖、永不抛、不碰 fs/时钟/网络（全走注入 transport）。
 * 只读采集器 createCollector 与 WBI 签名/归一链已退役（零现役消费者；看世界走宿主工具 + toolruntime + hostsee，
 * 见 docs/不可达模块清理与补缺审计-2026-12-20.md §5），现役只保留 redactUrl / createBiliLogin / createDouyinLogin。
 */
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
