/* 第 4 层 · QQ OneBot 11 标准子集 WebSocket 客户端；永不抛、永不 reject；凭据只进连接 url query，不进 status/错误文案。 */
import { inbound, outbound, backoffMs, qqCapabilities } from './qqadapter.js';
import { deliveryResult } from './adaptercontract.js';
export const ALLOWED_ACTIONS = Object.freeze(['send_private_msg', 'send_group_msg', 'send_msg', 'delete_msg', 'get_msg', 'get_forward_msg', 'get_login_info',
  'get_group_info', 'get_group_member_info', 'get_group_list', 'get_friend_list', 'get_image', 'get_record', 'can_send_image', 'can_send_record', 'get_status', 'get_version_info']);
const rd = (o, k) => { try { return o[k]; } catch { return undefined; } };
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const idStr = (v) => ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '') ? String(v) : null);
const ZERO = Object.freeze({ connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false });
export function createOneBotClient(options) {
  const opt = isObj(options) ? options : {};
  const rawWsUrl = rd(opt, 'wsUrl'), rawToken = rd(opt, 'accessToken'), rawExpected = rd(opt, 'expectedAccountId');
  const wsUrl = isStr(rawWsUrl) ? rawWsUrl.trim() : '', accessToken = isStr(rawToken) ? rawToken : '';
  const connUrl = (() => { let u = wsUrl; if (accessToken !== '') { let t = ''; try { t = encodeURIComponent(accessToken); } catch { t = ''; } if (t !== '') u += (u.includes('?') ? '&' : '?') + 'access_token=' + t; } return u; })();
  const secrets = [connUrl, accessToken, wsUrl].filter((x) => x !== '');
  const redact = (v) => { if (typeof v !== 'string' || v === '') return null; let s = v; for (const x of secrets) s = s.split(x).join('***'); return s.length > 500 ? s.slice(0, 500) : s; };
  const rawWS = rd(opt, 'WebSocket'), backoffOpt = rd(opt, 'backoff'), onEvent = rd(opt, 'onEvent'), onStatus = rd(opt, 'onStatus'), onIdentity = rd(opt, 'onIdentity');
  const WS = typeof rawWS === 'function' ? rawWS : rawWS === undefined && typeof globalThis !== 'undefined' && typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null;
  const expected = isStr(rawExpected) ? rawExpected : idStr(rawExpected);
  const nowRaw = rd(opt, 'now'), nowFn = typeof nowRaw === 'function' ? nowRaw : Date.now;
  const timersRaw = rd(opt, 'timers'), timers = isObj(timersRaw) ? timersRaw : {};
  const setRaw = rd(timers, 'setTimeout'), clearRaw = rd(timers, 'clearTimeout');
  const setT = typeof setRaw === 'function' ? (fn, ms) => setRaw.call(timers, fn, ms) : (fn, ms) => setTimeout(fn, ms);
  const clearT = typeof clearRaw === 'function' ? (id) => clearRaw.call(timers, id) : (id) => clearTimeout(id);
  const pos = (k, d) => { const v = rd(opt, k); return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d; };
  const callTimeoutMs = pos('callTimeoutMs', 15000), minSendIntervalMs = pos('minSendIntervalMs', 0);
  let running = false, connected = false, metaSeen = false, identityOk = false, lastId = null, sock = null, retry = 0, reTimer = null, seq = 0, nextAt = -Infinity;
  const pending = new Map(), rateJobs = [];
  const clr = (id) => { if (id != null) { try { clearT(id); } catch {} } };
  const now = () => { try { const t = nowFn(); return typeof t === 'number' && Number.isFinite(t) ? t : Date.now(); } catch { return Date.now(); } };
  const status = () => { try { const bridge = connected && sock !== null, online = connected && metaSeen, match = connected && identityOk; return Object.freeze({ connected, bridge, accountOnline: online, identityMatch: match, canSend: connected && bridge && online && match }); } catch { return ZERO; } };
  const notify = () => { try { if (typeof onStatus === 'function') onStatus(status()); } catch {} };
  // 身份：配了 expectedAccountId 必须严格相等；没配时接受桥在 meta/get_login_info/message 上报的 self_id 并回传（fail-closed 在未见到 id 前保持 false）。
  const checkId = (v) => {
    const s = idStr(v); if (s === null) return false;
    const wasOk = identityOk, wasId = lastId;
    lastId = s;
    identityOk = expected === null || s === expected;
    if (identityOk && (!wasOk || wasId !== s)) { try { if (typeof onIdentity === 'function') onIdentity(s); } catch { /* ignore */ } }
    return identityOk;
  };
  // G10：发送前必须身份已确认且与期望/桥上报账号一致；消息体 accountId 也不能是别的账号。
  const sendIdentityVerdict = (accountId) => {
    if (!connected || sock === null) return { ok: false, why: 'not-connected' };
    if (!metaSeen) return { ok: false, why: 'not-ready' };
    if (expected !== null && !identityOk) return { ok: false, why: 'identity-mismatch' };
    if (expected !== null && lastId !== null && lastId !== expected) return { ok: false, why: 'identity-mismatch' };
    const want = expected ?? lastId;
    const acc = idStr(accountId);
    if (want !== null && acc !== want) return { ok: false, why: 'account-mismatch' };
    if (want === null && !identityOk) return { ok: false, why: 'identity-mismatch' };
    return { ok: true, why: null };
  };
  const scheduleReconnect = () => {
    if (!running || reTimer !== null || sock !== null) return;
    let delay = 1000, t = null;
    try { delay = backoffMs(retry, backoffOpt); } catch {}
    retry += 1;
    try { t = setT(() => { try { reTimer = null; if (running && sock === null) connect(); } catch {} }, delay); if (t && typeof t.unref === 'function') t.unref(); } catch { t = null; }
    reTimer = t === undefined ? null : t;
  };
  const drainPending = (why) => { for (const [, p] of pending) { clr(p.timer); p.resolve({ ok: false, why }); } pending.clear(); };
  const drainRate = () => { while (rateJobs.length > 0) { const j = rateJobs.shift(); clr(j.timer); j.resolve({ ok: false, why: 'closed' }); } };
  const down = (s) => { if (s !== sock) return; sock = null; connected = false; metaSeen = false; identityOk = false; lastId = null; drainPending('closed'); drainRate(); try { if (typeof s.close === 'function') s.close(); } catch {} notify(); scheduleReconnect(); };
  const normalizeResp = (m) => {
    const rawSt = rd(m, 'status'), st = rawSt === 'ok' || rawSt === 'failed' || rawSt === 'async' ? rawSt : 'failed';
    const r = { ok: st === 'ok', status: st, retcode: rd(m, 'retcode'), data: rd(m, 'data') };
    for (const k of ['message', 'wording']) { const v = redact(rd(m, k)); if (v !== null) r[k] = v; }
    return r;
  };
  const handleRaw = (data) => {
    if (typeof data !== 'string') return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!isObj(msg)) return;
    const echo = rd(msg, 'echo');
    const isResp = rd(msg, 'status') !== undefined || rd(msg, 'retcode') !== undefined || rd(msg, 'data') !== undefined;
    if (echo !== undefined && echo !== null && isResp) {
      const p = pending.get(echo); if (!p) return;
      pending.delete(echo); clr(p.timer);
      const r = normalizeResp(msg);
      if (p.action === 'get_login_info' && r.ok && isObj(r.data)) { const uid = rd(r.data, 'user_id'); if (uid !== undefined) { checkId(uid); notify(); } }
      return p.resolve(r);
    }
    const pt = rd(msg, 'post_type');
    if (pt === 'meta_event') {
      const mt = rd(msg, 'meta_event_type');
      if (mt === 'lifecycle' || mt === 'heartbeat') { metaSeen = true; const sid = rd(msg, 'self_id'); if (sid !== undefined && sid !== null) checkId(sid); notify(); }
      return;
    }
    if (pt === 'message' || pt === 'notice') {
      // G10：配了 expectedAccountId 时，错账号的入站 message/notice 不落账、不唤醒；收到匹配事件也可确认身份。
      const sid = idStr(rd(msg, 'self_id'));
      if (sid !== null) { const ok = checkId(sid); notify(); if (!ok) return; }
      else if (expected !== null) return;
      const r = inbound(msg); if (r && r.ok && r.event) { try { if (typeof onEvent === 'function') onEvent(r.event); } catch {} }
    }
  };
  const connect = () => {
    if (sock !== null) return { ok: true, why: null };
    if (typeof WS !== 'function') { scheduleReconnect(); return { ok: false, why: 'connect-failed' }; }
    let s;
    try { s = new WS(connUrl); if (s === null || s === undefined) throw new Error('no-socket'); sock = s; } catch { sock = null; scheduleReconnect(); return { ok: false, why: 'connect-failed' }; }
    const onOpen = () => { try { if (sock !== s) return; connected = true; retry = 0; notify(); } catch {} };
    const onMsg = (ev) => { try { if (sock !== s) return; handleRaw(isObj(ev) && rd(ev, 'data') !== undefined ? rd(ev, 'data') : ev); } catch {} };
    try { s.onopen = onOpen; s.onmessage = onMsg; s.onclose = () => { try { down(s); } catch {} }; s.onerror = () => { try { down(s); } catch {} }; }
    catch { sock = null; try { if (typeof s.close === 'function') s.close(); } catch {} scheduleReconnect(); return { ok: false, why: 'connect-failed' }; }
    return { ok: true, why: null };
  };
  const start = () => {
    try {
      if (wsUrl === '') return { ok: false, why: 'no-config' };
      if (running) return { ok: true, why: null };
      running = true; retry = 0;
      const r = connect(); if (!r.ok) { running = false; clr(reTimer); reTimer = null; }
      notify(); return r;
    } catch { return { ok: false, why: 'internal-error' }; }
  };
  const stop = () => {
    try {
      running = false; connected = false; metaSeen = false; identityOk = false; lastId = null; retry = 0;
      clr(reTimer); reTimer = null;
      const s = sock; sock = null;
      if (s) { try { if (typeof s.close === 'function') s.close(); } catch {} }
      drainPending('closed'); drainRate();
      nextAt = -Infinity; notify();
      return { ok: true, why: null };
    } catch { return { ok: false, why: 'internal-error' }; }
  };
  const call = (action, params) => new Promise((resolve) => {
    try {
      if (typeof action !== 'string' || !ALLOWED_ACTIONS.includes(action)) return resolve({ ok: false, why: 'action-not-allowed' });
      if (!connected || sock === null) return resolve({ ok: false, why: 'not-connected' });
      const echo = `perch-${++seq}`;
      let frame;
      try { frame = JSON.stringify({ action, params: params === undefined ? {} : params, echo }); } catch { return resolve({ ok: false, why: 'bad-params' }); }
      const entry = { resolve, timer: null, action }; pending.set(echo, entry);
      try { entry.timer = setT(() => { if (pending.get(echo) !== entry) return; pending.delete(echo); entry.timer = null; resolve({ ok: false, status: 'timeout', why: 'timeout' }); }, callTimeoutMs); }
      catch { pending.delete(echo); return resolve({ ok: false, why: 'internal-error' }); }
      try { const sendFn = rd(sock, 'send'); if (typeof sendFn !== 'function') throw new Error('no-send'); sendFn.call(sock, frame); }
      catch { pending.delete(echo); clr(entry.timer); return resolve({ ok: false, why: 'send-failed' }); }
    } catch { resolve({ ok: false, why: 'internal-error' }); }
  });
  const deliver = (r) => {
    try {
      if (!isObj(r)) return { ok: false, why: 'send-failed' };
      if (r.status === undefined) return r.why === 'closed' ? deliveryResult({ status: 'unknown', at: new Date(now()).toISOString() }) : { ok: false, why: typeof r.why === 'string' ? r.why : 'send-failed' };
      if (r.status === 'failed') return deliveryResult({ status: 'failed', error: isStr(r.message) ? r.message : isStr(r.wording) ? r.wording : 'failed', retcode: r.retcode, at: new Date(now()).toISOString() });
      if (r.status === 'ok') { const raw = isObj(r.data) ? rd(r.data, 'message_id') : undefined; const mid = (typeof raw === 'number' && Number.isFinite(raw)) || (typeof raw === 'string' && raw.trim() !== '') ? String(raw) : ''; if (mid !== '') return deliveryResult({ status: 'sent', messageId: mid, at: new Date(now()).toISOString() }); }
      return deliveryResult({ status: 'unknown', at: new Date(now()).toISOString() });
    } catch { return { ok: false, why: 'send-failed' }; }
  };
  const sendEnvelope = (envelope) => new Promise((resolve) => {
    try {
      const out = outbound(envelope);
      if (!out || !out.ok) return resolve({ ok: false, why: out && typeof out.why === 'string' ? out.why : 'bad-target' });
      if (!connected || sock === null) return resolve({ ok: false, why: 'not-connected' });
      const envAccountId = rd(envelope, 'accountId');
      const gate = sendIdentityVerdict(envAccountId);
      if (!gate.ok) return resolve({ ok: false, why: gate.why });
      const fire = () => {
        const g = sendIdentityVerdict(envAccountId);
        if (!g.ok) return resolve({ ok: false, why: g.why });
        call(out.action, out.params).then((r) => resolve(deliver(r)), () => resolve({ ok: false, why: 'send-failed' }));
      };
      if (minSendIntervalMs <= 0) { fire(); return; }
      const t = now(), at = Math.max(t, nextAt); nextAt = at + minSendIntervalMs;
      if (at <= t) { fire(); return; }
      const job = { timer: null, resolve };
      try { job.timer = setT(() => { try { const i = rateJobs.indexOf(job); if (i >= 0) rateJobs.splice(i, 1); if (!running || !connected || sock === null) return resolve({ ok: false, why: running ? 'not-connected' : 'closed' }); } catch {} fire(); }, at - t); }
      catch { return resolve({ ok: false, why: 'internal-error' }); }
      rateJobs.push(job);
    } catch { resolve({ ok: false, why: 'send-failed' }); }
  });
  const capabilities = () => { try { return qqCapabilities(); } catch { return { receive: [], send: [], pull: false }; } };
  return { start, stop, call, sendEnvelope, status, capabilities };
}
