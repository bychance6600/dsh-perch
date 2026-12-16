/**
 * 第 4 层 · QQ OneBot 11 适配器（OneBot 11 标准子集，纯函数 + 注入 transport）。
 * 永不抛、一律 {ok, why}；凭据不进 status；不联网不写盘不读时钟；不改入参。
 */
import { SEGMENT_MAP } from './adaptercontract.js';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isId = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '');
const isStr = (v) => typeof v === 'string' && v !== '';
const read = (o, k) => { try { return o[k]; } catch { return undefined; } };
const unCq = (s) => String(s).replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&');
const idStr = (v) => (isId(v) ? String(v) : null);
const strOrNull = (v) => (typeof v === 'string' ? v : null);
const REVERSE = {};
for (const [cap, def] of Object.entries(SEGMENT_MAP)) if (def.segment) REVERSE[def.segment] = cap;
export const NOTICE_TYPES = Object.freeze(['recall', 'ban', 'increase', 'decrease', 'admin', 'card', 'friend-add']);
export const QQ_CAPABILITIES = Object.freeze({
  receive: Object.freeze(['text', 'at', 'reply', 'image', 'audio', 'video', 'face', 'forward', 'json', 'xml', 'share', 'sticker']),
  send: Object.freeze(['text', 'at', 'reply', 'image', 'audio', 'video', 'face', 'forward', 'json', 'xml', 'share']),
  pull: false,
});
export function qqCapabilities() {
  return { receive: [...QQ_CAPABILITIES.receive], send: [...QQ_CAPABILITIES.send], pull: false };
}
function normSeg(seg) {
  if (seg === null || typeof seg !== 'object') return null;
  let type; try { type = seg.type; } catch { return null; }
  if (typeof type !== 'string' || type === '') return null;
  let data; try { data = seg.data; } catch { data = undefined; }
  const cap = REVERSE[type];
  if (!cap) return { type: 'raw', segment: type, data, raw: seg };
  const out = { type: cap, data };
  const params = read(seg, 'params');
  if (params !== undefined) out.params = params;
  return out;
}
function outSeg(seg) {
  if (!isObj(seg)) return null;
  try {
    const { type, data } = seg;
    if (type === 'text' && typeof data.text === 'string') return { type: 'text', data: { text: data.text } };
    if (type === 'at' && isId(data.qq)) return { type: 'at', data: { qq: String(data.qq) } };
    if (type === 'reply' && isId(data.id)) return { type: 'reply', data: { id: String(data.id) } };
  } catch {}
  return null;
}
function outUnified(seg) {
  if (!isObj(seg)) return null;
  try {
    const { type, data } = seg;
    const def = SEGMENT_MAP[type];
    if (!def || !def.segment || !isObj(data)) return null;
    const d = {};
    for (const f of def.fields) { const v = data[f]; if (v !== undefined && v !== null) d[f] = v; }
    if (type === 'text') { if (typeof d.text !== 'string') return null; }
    else if (type === 'at') { if (!(isId(d.qq) || d.qq === 'all')) return null; d.qq = String(d.qq); }
    else if (type === 'reply') { if (!isId(d.id)) return null; d.id = String(d.id); }
    else if (type === 'image' || type === 'video' || type === 'file') {
      if (!['file', 'url', 'path'].some((k) => isStr(d[k]))) return null;
    } else if (type === 'audio') { if (!isStr(d.file)) return null; }
    else if (type === 'face') { if (!isId(d.id)) return null; d.id = String(d.id); }
    else if (type === 'forward') {
      if (d.id === undefined && d.node === undefined) return null;
      if (d.id !== undefined) d.id = String(d.id);
    } else if (type === 'json' || type === 'xml') { if (d.data === undefined) return null; }
    else if (type === 'share') { if (!isStr(d.url)) return null; }
    return { type: def.segment, data: d };
  } catch { return null; }
}
function outEnvelope(env) {
  try {
    const accountId = env.accountId, scope = env.scope, segments = env.segments;
    if (!isId(accountId)) return { ok: false, why: 'bad-accountId' };
    const m = typeof scope === 'string' ? /^(group|private):(.+)$/.exec(scope) : null;
    if (!m) return { ok: false, why: 'bad-scope' };
    if (!Array.isArray(segments)) return { ok: false, why: 'bad-segments' };
    if (segments.length === 0) return { ok: false, why: 'empty' };
    const message = [];
    for (let i = 0; i < segments.length; i += 1) {
      if (!(i in segments)) return { ok: false, why: 'bad-content' };
      const mapped = outUnified(segments[i]);
      if (!mapped) return { ok: false, why: 'bad-content' };
      message.push(mapped);
    }
    return m[1] === 'group'
      ? { ok: true, action: 'send_group_msg', params: { group_id: m[2], message } }
      : { ok: true, action: 'send_private_msg', params: { user_id: m[2], message } };
  } catch { return { ok: false, why: 'bad-target' }; }
}
function parseCq(text) {
  const out = [], pushText = (s) => { if (s !== '') out.push({ type: 'text', data: { text: unCq(s) } }); };
  let pos = 0;
  while (pos < text.length) {
    const start = text.indexOf('[CQ:', pos);
    const end = start < 0 ? -1 : text.indexOf(']', start + 4);
    if (end < 0) { pushText(text.slice(pos)); break; }
    pushText(text.slice(pos, start));
    const parts = text.slice(start + 4, end).split(','), params = {};
    for (let i = 1; i < parts.length; i += 1) {
      const eq = parts[i].indexOf('=');
      if (eq > 0) params[parts[i].slice(0, eq)] = unCq(parts[i].slice(eq + 1));
    }
    const t = parts[0];
    if (t === 'text') pushText(params.text ?? '');
    else if (t === '') pushText(text.slice(start, end + 1));
    else {
      const cap = REVERSE[t];
      if (cap) {
        const data = {};
        for (const f of SEGMENT_MAP[cap].fields) if (params[f] !== undefined) data[f] = params[f];
        out.push({ type: cap, data });
      } else out.push({ type: 'raw', segment: t, data: params, raw: { type: t, data: params } });
    }
    pos = end + 1;
  }
  return out;
}
export function parseSegments(message) {
  try {
    if (typeof message === 'string') return parseCq(message);
    if (!Array.isArray(message)) return [];
    const out = [];
    for (let i = 0, n = message.length; i < n; i += 1) {
      let seg; try { seg = message[i]; } catch { continue; }
      const norm = normSeg(seg);
      if (norm) out.push(norm);
    }
    return out;
  } catch { return []; }
}
function noticeInbound(raw) {
  const selfId = read(raw, 'self_id'), time = read(raw, 'time'), nt = read(raw, 'notice_type');
  if (!isId(selfId) || typeof time !== 'number' || !Number.isFinite(time) || time < 0 || !isStr(nt)) return { ok: false, why: 'bad-event' };
  const accountId = String(selfId), ts = Math.round(time * 1000);
  const gid = idStr(read(raw, 'group_id')), uid = idStr(read(raw, 'user_id')), opid = idStr(read(raw, 'operator_id'));
  const gscope = gid ? `group:${gid}` : null, pscope = uid ? `private:${uid}` : null;
  let noticeType = 'unknown', scope = gscope ?? pscope, actorId = opid, targetId = uid, payload = {};
  if (nt === 'group_recall') { noticeType = 'recall'; scope = gscope; payload = { targetMessageId: idStr(read(raw, 'message_id')) }; }
  else if (nt === 'friend_recall') { noticeType = 'recall'; scope = pscope; actorId = uid; payload = { targetMessageId: idStr(read(raw, 'message_id')) }; }
  else if (nt === 'group_ban') {
    noticeType = 'ban'; scope = gscope;
    const dur = read(raw, 'duration');
    payload = { duration: typeof dur === 'number' && Number.isFinite(dur) ? dur : null, lift: dur === 0 };
  } else if (nt === 'group_increase') { noticeType = 'increase'; scope = gscope; payload = { subType: strOrNull(read(raw, 'sub_type')) }; }
  else if (nt === 'group_decrease') { noticeType = 'decrease'; scope = gscope; payload = { subType: strOrNull(read(raw, 'sub_type')) }; }
  else if (nt === 'group_admin') { noticeType = 'admin'; scope = gscope; payload = { subType: strOrNull(read(raw, 'sub_type')) }; }
  else if (nt === 'group_card') {
    noticeType = 'card'; scope = gscope;
    payload = { cardOld: strOrNull(read(raw, 'card_old')), cardNew: strOrNull(read(raw, 'card_new')) };
  } else if (nt === 'friend_add') { noticeType = 'friend-add'; scope = pscope; actorId = null; payload = {}; }
  if (noticeType !== 'unknown' && scope === null) return { ok: false, why: 'bad-event' };
  const isSelf = actorId !== null && actorId === accountId;
  return { ok: true, event: { kind: 'notice', channel: 'qq', accountId, ts, scope, noticeType, actorId, targetId, payload, raw, isSelf } };
}
export function inbound(raw) {
  try {
    if (!isObj(raw)) return { ok: false, why: 'bad-event' };
    let postType; try { postType = raw.post_type; } catch { return { ok: false, why: 'bad-event' }; }
    if (postType === 'meta_event') {
      const met = read(raw, 'meta_event_type');
      if (met === 'lifecycle' || met === 'heartbeat') return { ok: true, meta: true, inbound: null, raw };
      return { ok: false, why: 'unsupported' };
    }
    if (postType === 'request') return { ok: true, meta: false, inbound: null };
    if (postType === 'notice') return noticeInbound(raw);
    if (postType !== 'message') return { ok: false, why: 'unsupported' };
    const messageType = read(raw, 'message_type'), userId = read(raw, 'user_id'), selfId = read(raw, 'self_id');
    const time = read(raw, 'time'), rawMsgId = read(raw, 'message_id');
    if ((messageType !== 'private' && messageType !== 'group') || !isId(userId) || !isId(selfId)) return { ok: false, why: 'bad-event' };
    if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || !isId(rawMsgId)) return { ok: false, why: 'bad-event' };
    let gid = null;
    if (messageType === 'group') { gid = idStr(read(raw, 'group_id')); if (gid === null) return { ok: false, why: 'bad-event' }; }
    const segments = parseSegments(read(raw, 'message'));
    let text = '';
    const addressedTo = [], replyTo = [];
    for (const seg of segments) {
      if (seg.type === 'text' && isObj(seg.data) && typeof read(seg.data, 'text') === 'string') text += read(seg.data, 'text');
      else if (seg.type === 'at' && isObj(seg.data)) {
        const qq = read(seg.data, 'qq');
        if (isId(qq) && String(qq) !== 'all' && !addressedTo.includes(String(qq))) addressedTo.push(String(qq));
      } else if (seg.type === 'reply' && isObj(seg.data)) {
        const id = idStr(read(seg.data, 'id'));
        if (id !== null && !replyTo.includes(id)) replyTo.push(id);
      }
    }
    const rawReply = read(raw, 'replyIds');
    if (Array.isArray(rawReply)) for (const v of rawReply) { const id = idStr(v); if (id !== null && !replyTo.includes(id)) replyTo.push(id); }
    const sid = String(selfId), uid = String(userId), accountId = sid;
    const sender = { id: uid };
    const snd = read(raw, 'sender');
    if (isObj(snd)) {
      const nm = read(snd, 'nickname'), card = read(snd, 'card');
      if (isStr(nm)) sender.name = nm;
      if (isStr(card)) sender.card = card;
    }
    const scope = messageType === 'group' ? `group:${gid}` : `private:${uid}`;
    return {
      ok: true,
      event: {
        kind: 'message', channel: 'qq', messageId: String(rawMsgId), ts: Math.round(time * 1000),
        accountId, scope, sender, text, segments, addressedTo, mentionedSelf: addressedTo.includes(accountId),
        replyTo, raw, isSelf: uid === accountId,
      },
    };
  } catch { return { ok: false, why: 'bad-event' }; }
}
export function outbound(target, content) {
  try {
    if (content === undefined && isObj(target) && ('scope' in target || 'segments' in target || 'accountId' in target)) {
      return outEnvelope(target);
    }
    if (!isObj(target)) return { ok: false, why: 'bad-target' };
    let scene, peerId;
    try { scene = target.scene; peerId = target.peerId; } catch { return { ok: false, why: 'bad-target' }; }
    if ((scene !== 'private' && scene !== 'group') || !isId(peerId)) return { ok: false, why: 'bad-target' };
    let message;
    if (typeof content === 'string') {
      if (content === '') return { ok: false, why: 'empty' };
      message = [{ type: 'text', data: { text: content } }];
    } else if (Array.isArray(content)) {
      if (content.length === 0) return { ok: false, why: 'empty' };
      message = [];
      for (let i = 0; i < content.length; i += 1) {
        const standard = outSeg(content[i]);
        if (!standard) return { ok: false, why: 'bad-content' };
        message.push(standard);
      }
    } else return { ok: false, why: 'bad-content' };
    const pid = String(peerId);
    return scene === 'group'
      ? { ok: true, action: 'send_group_msg', params: { group_id: pid, message } }
      : { ok: true, action: 'send_private_msg', params: { user_id: pid, message } };
  } catch { return { ok: false, why: 'bad-target' }; }
}
export function backoffMs(attempt, opts) {
  const a = typeof attempt === 'number' && Number.isInteger(attempt) && attempt >= 0 ? attempt : 0;
  let base = 1000, max = 60000;
  try {
    if (opts !== null && typeof opts === 'object') {
      try { if (Number.isFinite(opts.base) && opts.base > 0) base = opts.base; } catch {}
      try { if (Number.isFinite(opts.max) && opts.max > 0) max = opts.max; } catch {}
    }
  } catch {}
  return Math.min(max, base * 2 ** a);
}
export function createQqAdapter(options) {
  let call, connect, close, config = {}, accountOnline, identityMatch;
  try {
    if (options !== null && typeof options === 'object') {
      try { call = options.call; } catch {}
      try { connect = options.connect; } catch {}
      try { close = options.close; } catch {}
      try { config = options.config; } catch {}
      try { accountOnline = options.accountOnline; } catch {}
      try { identityMatch = options.identityMatch; } catch {}
    }
  } catch {}
  if (config === null || typeof config !== 'object') config = {};
  const flag = (v) => { try { if (typeof v === 'function') return v() === true; return v === true; } catch { return false; } };
  let running = false, connected = false, lastWhy = null;
  const start = () => {
    let wsUrl;
    try { wsUrl = config.wsUrl; } catch { lastWhy = 'connect-failed'; return { ok: false, why: 'connect-failed' }; }
    if (typeof wsUrl !== 'string' || wsUrl.trim() === '') { lastWhy = 'no-config'; return { ok: false, why: 'no-config' }; }
    running = true;
    if (typeof connect === 'function') {
      try { connect(); } catch { running = false; connected = false; lastWhy = 'connect-failed'; return { ok: false, why: 'connect-failed' }; }
    }
    connected = true; lastWhy = null;
    return { ok: true, why: null };
  };
  const stop = () => {
    if (typeof close === 'function') { try { close(); } catch {} }
    running = false; connected = false; lastWhy = null;
    return { ok: true, why: null };
  };
  const send = (target, content) => {
    try {
      if (!running || !connected) { lastWhy = 'not-connected'; return { ok: false, why: 'not-connected' }; }
      const out = outbound(target, content);
      if (!out.ok) { lastWhy = out.why; return { ok: false, why: out.why }; }
      if (typeof call !== 'function') { lastWhy = 'no-transport'; return { ok: false, why: 'no-transport' }; }
      let res;
      try { res = call(out.action, out.params); } catch { lastWhy = 'send-failed'; return { ok: false, why: 'send-failed' }; }
      let ok = false;
      try { ok = res !== null && typeof res === 'object' && res.status === 'ok'; } catch { ok = false; }
      if (!ok) { lastWhy = 'send-failed'; return { ok: false, why: 'send-failed' }; }
      lastWhy = null;
      return { ok: true, why: null };
    } catch { lastWhy = 'send-failed'; return { ok: false, why: 'send-failed' }; }
  };
  const status = () => {
    const c = running && connected;
    const bridge = c && typeof call === 'function';
    const online = c && flag(accountOnline);
    const match = c && flag(identityMatch);
    return Object.freeze({ connected: c, bridge, accountOnline: online, identityMatch: match, canSend: c && bridge && online && match });
  };
  const reconnectDelay = (attempt) => { try { return backoffMs(attempt); } catch { return 1000; } };
  return { start, stop, send, status, reconnectDelay, capabilities: qqCapabilities };
}
