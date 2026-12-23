/**
 * DSH 会话消息入账（自动捕获）：把绑定给她的那条 DSH 会话里的真实 owner 消息与她的可见回复，
 * 追加成账本 v1 事件——用户的话走 see/see + source owner（同 observe 口径），她的回复走 herSpeak（utterance/say + source her）。
 * 只读 event，不改宿主事件；不把系统提醒（source.kind !== 'user'）、思考 reasoning、工具调用块写进账本。
 * 幂等：事件 id 由 sessionId + seq + role 决定；seen 里已有则跳过，崩溃后重放不重复。
 */
import { createHash } from 'node:crypto';
import { herSpeak } from './capture.js';
import { openLedger } from './ledger.js';

const SHA = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 24);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function sessionIdOf(session) {
  try {
    if (isObj(session)) {
      if (typeof session.id === 'string' && session.id.trim() !== '') return session.id.trim();
      if (isObj(session.header) && typeof session.header.id === 'string' && session.header.id.trim() !== '') return session.header.id.trim();
    }
  } catch { /* 坏 session 按无 */ }
  return '';
}
function textBlocksOf(content) {
  try {
    if (!Array.isArray(content)) return '';
    const parts = [];
    for (const c of content) {
      if (isObj(c) && c.type === 'text' && typeof c.text === 'string' && c.text.trim() !== '') parts.push(c.text);
    }
    return parts.join('\n').trim();
  } catch { return ''; }
}

/** 纯映射：DSH 的 session/event → {role, body, ts, id, sessionId, seq} 或 null。永不抛。 */
export function dshMessageOf(session, event) {
  try {
    const sid = sessionIdOf(session);
    if (sid === '' || !isObj(event)) return null;
    const seq = Number.isInteger(event.seq) && event.seq >= 0 ? event.seq : null;
    if (seq === null) return null;
    const time = Number.isFinite(event.time) ? new Date(event.time) : new Date();
    if (Number.isNaN(time.getTime())) return null;
    const data = isObj(event.data) ? event.data : {};
    if (event.type === 'user/message') {
      // 只要主人真实发进来的 user 消息；环境注入（ptc-mode / time-context / system 等）一律不算对话。
      const source = isObj(data.source) ? data.source : {};
      if (data.role !== 'user' || source.kind !== 'user') return null;
      const body = textBlocksOf(data.content);
      if (body === '' || body.startsWith('<system-reminder>')) return null;
      return { role: 'owner', body, ts: time.toISOString(), id: `ev-dsh-u-${SHA(`${sid}|${seq}|user`)}`, sessionId: sid, seq };
    }
    if (event.type === 'assistant/message') {
      if (data.interrupted === true) return null;
      const msg = isObj(data.message) ? data.message : {};
      const body = textBlocksOf(msg.content);
      if (body === '') return null;
      return { role: 'her', body, ts: time.toISOString(), id: `ev-dsh-a-${SHA(`${sid}|${seq}|assistant`)}`, sessionId: sid, seq };
    }
    return null;
  } catch { return null; }
}

/** 浏览器/QQ 渠道受众规整：owner | person | group | public；坏值 → null。 */
function cleanAudience(a) {
  if (!isObj(a)) return null;
  if (!['owner', 'person', 'group', 'public'].includes(a.kind)) return null;
  const id = a.id === undefined ? null : a.id;
  if (!(typeof id === 'string' || id === null)) return null;
  return { kind: a.kind, id };
}

/** 把一条已映射的消息写进账本；seen 用于幂等（调用方可预装账本已有 id）。
 *  audience 可选：她经 QQ 群/陌生人回复时传实际受众；缺省或坏值走 owner（原口径）。
 *  late 为旧房迟到消息标记。
 *  返回写入的事件或 null（跳过/重复）。 */
export function recordDshMessage({ file, message, seen, audience, tags, late = false } = {}) {
  try {
    if (typeof file !== 'string' || file === '' || !isObj(message)) return null;
    if (!['owner', 'her'].includes(message.role)) return null;
    if (typeof message.body !== 'string' || message.body.trim() === '') return null;
    if (typeof message.id !== 'string' || message.id === '') return null;
    if (seen && typeof seen.has === 'function' && seen.has(message.id)) return null;
    let written;
    const extraTags = Array.isArray(tags) ? tags.filter((t) => typeof t === 'string' && t !== '') : [];
    if (late === true && !extraTags.includes('late')) extraTags.push('late');
    if (message.role === 'her') {
      const aud = cleanAudience(audience) || { kind: 'owner', id: null };
      written = herSpeak({ file, id: message.id, body: message.body, audience: aud, tags: extraTags, fidelity: 'original', dedupe: true, now: () => new Date(message.ts) });
    } else {
      const ts = message.ts;
      written = openLedger({ file }).appendUnique({
        id: message.id, turn_id: 'capture', type: 'see', action: 'see', ts, recorded_at: ts,
        body: message.body, refs: [], tags: extraTags, fidelity: 'original',
        source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null },
        taint: null, taint_refs: [],
      });
    }
    if (seen && typeof seen.add === 'function') seen.add(message.id);
    return written;
  } catch { return null; }
}
