/**
 * 第 4 层 · QQ OneBot 11 适配器（OneBot 11 标准子集，纯函数 + 注入 transport）。
 * 永不抛、一律 {ok, why}；凭据不进 status；不联网不写盘不读时钟；不改入参。
 */
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isId = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '');
const unCq = (s) => String(s).replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&');
function normSeg(seg) {
  if (seg === null || typeof seg !== 'object') return null;
  let type, data;
  try { type = seg.type; data = seg.data; } catch { return null; }
  if (typeof type !== 'string' || type === '') return null;
  const field = (k) => { try { return data && typeof data === 'object' ? data[k] : undefined; } catch { return undefined; } };
  if (type === 'text') { const t = field('text'); return typeof t === 'string' ? { type: 'text', text: t } : null; }
  if (type === 'at') { const q = field('qq'); return isId(q) ? { type: 'at', qq: String(q) } : null; }
  if (type === 'reply') { const id = field('id'); return isId(id) ? { type: 'reply', id: String(id) } : null; }
  return { type: 'raw', typeName: type };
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
function parseCq(text) {
  const out = [], pushText = (s) => { if (s !== '') out.push({ type: 'text', text: unCq(s) }); };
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
    else if (t === 'at') { if (params.qq) out.push({ type: 'at', qq: params.qq }); }
    else if (t === 'reply') { if (params.id) out.push({ type: 'reply', id: params.id }); }
    else if (t !== '') out.push({ type: 'raw', typeName: t });
    else pushText(text.slice(start, end + 1));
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
export function inbound(raw) {
  try {
    if (!isObj(raw)) return { ok: false, why: 'bad-event' };
    let postType, messageType, userId, selfId, groupId = null, message;
    try { postType = raw.post_type; } catch { return { ok: false, why: 'bad-event' }; }
    if (postType !== 'message') return { ok: false, why: 'unsupported' };
    try { messageType = raw.message_type; userId = raw.user_id; selfId = raw.self_id; } catch { return { ok: false, why: 'bad-event' }; }
    if ((messageType !== 'private' && messageType !== 'group') || !isId(userId) || !isId(selfId)) return { ok: false, why: 'bad-event' };
    if (messageType === 'group') {
      try { groupId = raw.group_id; } catch { return { ok: false, why: 'bad-event' }; }
      if (!isId(groupId)) return { ok: false, why: 'bad-event' };
      groupId = String(groupId);
    }
    try { message = raw.message; } catch { return { ok: false, why: 'bad-event' }; }
    const segments = parseSegments(message), mentions = [], replyIds = [];
    let text = '';
    for (const seg of segments) {
      if (seg.type === 'text') text += seg.text;
      else if (seg.type === 'at') mentions.push(seg.qq);
      else if (seg.type === 'reply') replyIds.push(seg.id);
    }
    const sid = String(selfId);
    return { ok: true, event: { kind: 'message', scene: messageType, fromId: String(userId), groupId, selfId: sid,
      text, mentions, mentionedSelf: mentions.includes(sid), replyIds, segments } };
  } catch { return { ok: false, why: 'bad-event' }; }
}
export function outbound(target, content) {
  try {
    if (!isObj(target)) return { ok: false, why: 'bad-target' };
    let scene, peerId;
    try { scene = target.scene; peerId = target.peerId; } catch { return { ok: false, why: 'bad-target' }; }
    if ((scene !== 'private' && scene !== 'group') || !isId(peerId)) return { ok: false, why: 'bad-target' };
    try {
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
    } catch { return { ok: false, why: 'bad-content' }; }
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
  let call, connect, close, config = {};
  try {
    if (options !== null && typeof options === 'object') {
      try { call = options.call; } catch {}
      try { connect = options.connect; } catch {}
      try { close = options.close; } catch {}
      try { config = options.config; } catch {}
    }
  } catch {}
  if (config === null || typeof config !== 'object') config = {};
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
  const status = () => ({ ok: true, why: null, status: { channel: 'qq', running, connected, lastWhy } });
  const reconnectDelay = (attempt) => { try { return backoffMs(attempt); } catch { return 1000; } };
  return { start, stop, send, status, reconnectDelay };
}
