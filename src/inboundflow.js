/**
 * 集成层 · 主链路入站（core-197）：去重键 / notice 分流 / 入站闸四类 / utterance 记录。
 * 纯函数：零依赖（node:crypto）、不改入参、无模块级可变状态、永不抛；不写盘、不抄 seen。
 */
import { createHash } from 'node:crypto';
import { makeEvent, validateEvent } from './event.js';
import { evaluateGroup, addressedTo, GROUP_ACCESS } from './groupgate.js';
import { groupState } from './groupstate.js';
import { NOTICE_TYPES } from './qqadapter.js';
import { ownerIdsOf } from './ownerids.js';
import { noticeContactRecord } from './contactgate.js';
/** 动作枚举（冻结）：ingestInbound / noticeDecision 的 action 取值。 */
export const INBOUND_ACTIONS = Object.freeze(['wake', 'record', 'record-only', 'notice', 'drop', 'ignore']);
const EPOCH = '1970-01-01T00:00:00.000Z';
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const rd = (o, k) => { try { return o === null || o === undefined ? undefined : o[k]; } catch { return undefined; } };
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
function idText(v) { if (typeof v === 'number' && Number.isFinite(v)) return String(v); return nonEmpty(v) ? v : null; }
const sameId = (a, b) => { const x = idText(a), y = idText(b); return x !== null && y !== null && x === y; };
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
function stableJson(value) {
  const seen = new Set();
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) return '[cycle]';
    seen.add(v); const out = Array.isArray(v) ? v.map(walk) : {};
    if (!Array.isArray(v)) for (const k of Object.keys(v).sort()) { const x = walk(rd(v, k)); if (x !== undefined) out[k] = x; }
    seen.delete(v); return out;
  };
  try { const t = JSON.stringify(walk(value)); return t === undefined ? '' : t; } catch { return ''; }
}
function isoOf(v) {
  try {
    if (typeof v === 'function') v = v();
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (typeof v === 'number' && Number.isFinite(v) && !Number.isNaN(new Date(v).getTime())) return new Date(v).toISOString();
    if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Date.parse(v))) return new Date(Date.parse(v)).toISOString();
  } catch { /* bad time */ }
  return null;
}
const timeOf = (msg, now) => isoOf(rd(msg, 'ts')) ?? isoOf(now) ?? EPOCH;
function scopeOf(scope) {
  if (typeof scope !== 'string') return null;
  const m = /^(group|private):(.+)$/.exec(scope);
  return m && m[2].trim() !== '' ? { type: m[1], id: m[2] } : null;
}
const audienceOf = (scope) => { const s = scopeOf(scope); return s ? { kind: s.type === 'group' ? 'group' : 'person', id: s.id } : { kind: 'public', id: null }; };
function channelAccount(msg, opts) {
  const channel = nonEmpty(rd(opts, 'channel')) ? rd(opts, 'channel') : (nonEmpty(rd(msg, 'channel')) ? rd(msg, 'channel') : 'qq');
  return { channel, accountId: idText(rd(opts, 'accountId')) ?? idText(rd(msg, 'accountId')) };
}
function noticeRawPart(msg) {
  const raw = rd(msg, 'raw');
  if (raw !== undefined && raw !== null) return raw;
  return { noticeType: rd(msg, 'noticeType'), payload: rd(msg, 'payload'), actorId: rd(msg, 'actorId'), targetId: rd(msg, 'targetId'), scope: rd(msg, 'scope'), ts: rd(msg, 'ts'), text: rd(msg, 'text'), notice: rd(msg, 'notice') };
}
/** 消息去重键 `channel|accountId|messageId`；缺 messageId/accountId 或坏输入 → null。两号同消息 → 异键。 */
export function messageDedupeKey(msg, opts = {}) {
  try {
    if (!isObj(msg)) return null;
    const { channel, accountId } = channelAccount(msg, opts), messageId = idText(rd(msg, 'messageId'));
    return !nonEmpty(channel) || accountId === null || messageId === null ? null : `${channel}|${accountId}|${messageId}`;
  } catch { return null; }
}
/** notice 去重键 `channel|accountId|noticeType|sha256(stableJson(raw))`；不含/不依赖顶层 messageId。 */
/** P4-F1：从入站事件 tags（channel:/account:/msg:）取共同业务键要用的原入站身份；缺任一稳定键 → null。 */
export function inboundIdentityOf(record) {
  try {
    if (!isObj(record)) return null;
    const tags = Array.isArray(rd(record, 'tags')) ? rd(record, 'tags').filter((t) => typeof t === 'string') : [];
    const tagVal = (prefix) => { const t = tags.find((x) => x.startsWith(prefix)); return t ? t.slice(prefix.length) : null; };
    const channel = tagVal('channel:'), accountId = tagVal('account:'), messageId = tagVal('msg:');
    if (!nonEmpty(channel) || !nonEmpty(accountId) || !nonEmpty(messageId)) return null;
    return { key: `${channel}|${accountId}|${messageId}`, channel, accountId, messageId, sourceId: typeof rd(record, 'id') === 'string' ? rd(record, 'id') : null };
  } catch { return null; }
}

export function noticeDedupeKey(msg, opts = {}) {
  try {
    if (!isObj(msg)) return null;
    const { channel, accountId } = channelAccount(msg, opts);
    const noticeType = nonEmpty(rd(msg, 'noticeType')) ? rd(msg, 'noticeType') : 'unknown';
    if (!nonEmpty(channel) || accountId === null) return null;
    return `${channel}|${accountId}|${noticeType}|${sha256(stableJson(noticeRawPart(msg)))}`;
  } catch { return null; }
}
/** 自己回流：msg.isSelf === true 或 sender.id === accountId（字符串比较）；无 accountId 时只有 isSelf 算。 */
export function selfLoopOf(msg, accountId) {
  try {
    if (!isObj(msg)) return false;
    if (rd(msg, 'isSelf') === true) return true;
    return idText(accountId) !== null && sameId(rd(rd(msg, 'sender'), 'id'), accountId);
  } catch { return false; }
}
/** 入站消息 → 合法 utterance 事件（type utterance / action say / taint untrusted）；坏输入 → null。 */
export function buildUtteranceEvent(input) {
  try {
    const { msg, scope, sourceKind, now, tags, channel: chOpt, accountId: accOpt } = isObj(input) ? input : {};
    if (!isObj(msg)) return null;
    const scText = scope === undefined ? rd(msg, 'scope') : scope;
    if (!scopeOf(scText)) return null;
    const { channel, accountId } = channelAccount(msg, { channel: chOpt, accountId: accOpt }), acc = accountId ?? 'unknown';
    const messageId = idText(rd(msg, 'messageId')), senderId = idText(rd(rd(msg, 'sender'), 'id'));
    const text = rd(msg, 'text'), body = typeof text === 'string' ? text : '', ts = timeOf(msg, now);
    const id = `in:${channel}:${acc}:${messageId ?? sha256(stableJson([ts, senderId, body])).slice(0, 16)}`;
    const kind = sourceKind === 'owner' || sourceKind === 'other' || sourceKind === 'her' ? sourceKind : 'other';
    const tagList = ['inbound', `channel:${channel}`, `account:${acc}`];
    if (messageId !== null) tagList.push(`msg:${messageId}`);
    if (Array.isArray(tags)) for (const t of tags) if (typeof t === 'string' && t !== '' && !tagList.includes(t)) tagList.push(t);
    // core-233（B8）：别的说话人随事件带显示名——sender.name（OneBot nickname 归一后的名字）与 sender.card；
    // 空/缺不写该键；自己回流（her）不带。只进 source，不动其它字段/ACL/路由。
    const source = kind === 'her' ? { kind: 'her', person_id: null } : { kind, person_id: senderId };
    if (kind !== 'her') {
      const sender = rd(msg, 'sender');
      const nickname = rd(sender, 'name'), card = rd(sender, 'card');
      if (nonEmpty(nickname)) source.nickname = nickname;
      if (nonEmpty(card)) source.card = card;
    }
    const ev = makeEvent({
      id, turn_id: 'inbound', type: 'utterance', action: 'say', ts, recorded_at: ts, body, body_hash: body === '' ? sha256('') : null,
      refs: [], tags: tagList, fidelity: 'original', audience: audienceOf(scText), taint: 'untrusted', taint_refs: [`${id}:inbound`], inferred: false,
      source,
    });
    return validateEvent(ev).ok ? ev : null;
  } catch { return null; }
}
/** notice → 合法 see 感知事件（source system / taint untrusted / body ≤200 简短摘要，不含原始长文）。 */
export function buildNoticeEvent(input) {
  try {
    const { msg, now, noticeType, channel, accountId } = isObj(input) ? input : {};
    if (!isObj(msg)) return null;
    const { channel: ch, accountId: accRaw } = channelAccount(msg, { channel, accountId }), acc = accRaw ?? 'unknown';
    const nt = nonEmpty(noticeType) ? noticeType : (nonEmpty(rd(msg, 'noticeType')) ? rd(msg, 'noticeType') : 'unknown');
    const ts = timeOf(msg, now);
    const scope = rd(msg, 'scope');
    const key = noticeDedupeKey(msg, { channel: ch, accountId: acc });
    const id = `notice:${key ?? `${ch}:${acc}:${nt}:${sha256(stableJson(noticeRawPart(msg))).slice(0, 16)}`}`;
    const body = `[notice] ${nt} scope=${typeof scope === 'string' ? scope : 'none'} actor=${idText(rd(msg, 'actorId')) ?? '-'} target=${idText(rd(msg, 'targetId')) ?? '-'}`.slice(0, 200);
    const ev = makeEvent({
      id, turn_id: 'notice', type: 'see', action: 'see', ts, recorded_at: ts, body, refs: [], fidelity: 'summary',
      tags: ['notice', `notice:${nt}`, `channel:${ch}`, `account:${acc}`], source: { kind: 'system', person_id: null },
      audience: audienceOf(scope), taint: 'untrusted', taint_refs: [`${id}:notice`], inferred: false,
    });
    return validateEvent(ev).ok ? ev : null;
  } catch { return null; }
}
/** notice 分流（B02）：不走 message 链、不进 groupgate、不写 utterance、wake 恒 false。 */
export function noticeDecision(msg, opts = {}) {
  try {
    if (!isObj(msg)) return { ok: false, action: 'ignore', wake: false, why: 'bad-input' };
    const { channel, accountId } = channelAccount(msg, opts);
    const noticeType = nonEmpty(rd(msg, 'noticeType')) ? rd(msg, 'noticeType') : 'unknown';
    const base = { ok: true, dedupeKey: noticeDedupeKey(msg, { channel, accountId }), noticeType, wake: false };
    if (!NOTICE_TYPES.includes(noticeType)) return { ...base, action: 'ignore', why: 'unknown-notice', raw: rd(msg, 'raw') ?? rd(msg, 'notice') ?? null };
    const record = buildNoticeEvent({ msg, now: rd(opts, 'now'), noticeType, channel, accountId });
    const out = { ...base, ...(record ? { record } : {}), action: 'notice' }, raw = isObj(rd(msg, 'raw')) ? rd(msg, 'raw') : {};
    if (noticeType === 'friend-add') return { ...out, why: 'friend-add' };
    if (noticeType === 'recall' || noticeType === 'ban') {
      const ids = [rd(msg, 'actorId'), rd(msg, 'operatorId'), rd(raw, 'operator_id'), rd(msg, 'targetId'), rd(msg, 'target'), rd(raw, 'target_id'), rd(raw, 'target'), rd(raw, 'user_id')];
      const selfOp = ids.some((v) => sameId(v, accountId));
      if (selfOp) { out.selfOp = true; out.why = 'self-op'; } else out.why = noticeType;
      if (noticeType === 'recall') { const cur = rd(raw, 'message_id'); out.invalidate = { messageId: cur === undefined ? null : cur }; }
      if (noticeType === 'ban') out.canSend = false;
      return out;
    }
    out.why = noticeType;
    if (noticeType === 'increase' || noticeType === 'decrease') {
      const sub = rd(raw, 'sub_type') ?? rd(rd(msg, 'payload'), 'subType');
      if (rd(raw, 'kick_me') === true || (typeof sub === 'string' && sub.toLowerCase().includes('kick'))) out.hardStop = true;
    }
    return out;
  } catch { return { ok: false, action: 'ignore', wake: false, why: 'bad-input' }; }
}
/** notice 触发的接触停止/恢复 → 合法账本事件（contact-stop-requested / contact-resumed），失败返回 null。 */
function buildNoticeContactEvent(msg, rec, dec, opts = {}) {
  try {
    if (!isObj(msg) || !isObj(rec)) return null;
    const { channel, accountId } = channelAccount(msg, opts);
    const ch = channel, acc = accountId ?? 'unknown';
    const scope = rd(msg, 'scope');
    const sc = scopeOf(scope);
    if (!sc) return null;
    const ts = timeOf(msg, opts.now);
    const baseId = dec && dec.record && typeof dec.record.id === 'string' && dec.record.id !== '' ? dec.record.id : `notice:${ch}:${acc}:${rd(msg, 'noticeType') ?? 'unknown'}`;
    const type = rec.kind === 'stop' ? 'contact-stop-requested' : 'contact-resumed';
    const reason = rec.kind === 'stop' && typeof rec.reason === 'string' ? rec.reason : null;
    const body = `[contact] ${rec.kind} scope=${typeof scope === 'string' ? scope : 'none'} reason=${reason ?? '-'}`.slice(0, 200);
    const tags = ['contact', `contact:${rec.kind}`, `notice:${rd(msg, 'noticeType') ?? 'unknown'}`];
    if (reason !== null) tags.push(`reason:${reason}`);
    const ev = makeEvent({
      id: `${baseId}:contact`, turn_id: 'notice', type, ts, recorded_at: ts, body, refs: [], fidelity: 'summary',
      tags, source: { kind: 'system', person_id: null }, audience: audienceOf(scope), taint: 'untrusted', taint_refs: [`${baseId}:notice`], inferred: false,
    });
    return validateEvent(ev).ok ? ev : null;
  } catch { return null; }
}
function seenHas(seen, key) {
  if (key === null) return false;
  try { if (seen instanceof Set) return seen.has(key); if (Array.isArray(seen)) return seen.includes(key); } catch { /* bad seen */ }
  return false;
}
function listOf(v) {
  try { if (Array.isArray(v)) return v; if (v instanceof Set) return [...v]; } catch { /* bad list */ }
  return [];
}
function idsInclude(list, id) { const s = idText(id); return s !== null && list.some((x) => sameId(x, s)); }
/** G09：私聊准入与自动回复刹车常量。姐妹私聊连续 10 条机器人消息（约 5 轮）刹车；静默 30 分钟后重置。 */
export const PRIVATE_SISTER_BRAKE_LIMIT = 10;
export const PRIVATE_SISTER_BRAKE_WINDOW_MS = 30 * 60 * 1000;
/** G09：半熟人（账本有私聊历史但不在名单）醒着时段低频：同一人 10 分钟最多回一次、每天最多 20 条。 */
export const PRIVATE_ACQUAINTANCE_COOLDOWN_MS = 10 * 60 * 1000;
export const PRIVATE_ACQUAINTANCE_DAILY_MAX = 20;
function nowMsOf(now) {
  try {
    if (typeof now === 'function') now = now();
    if (now instanceof Date) return Number.isFinite(now.getTime()) ? now.getTime() : NaN;
    if (typeof now === 'number' && Number.isFinite(now)) return now;
    if (typeof now === 'string' && now.trim() !== '') return Date.parse(now);
  } catch { /* bad now */ }
  return NaN;
}
function privatePeerId(sc, senderId) { return idText(senderId) ?? idText(rd(sc, 'id')); }
/** 群里刚 @ 过她之后，同一个人紧接着补发的一句话仍算对她说（默认 30 秒内）。 */
const GROUP_ADDRESS_FOLLOWUP_MS = 30 * 1000;
function groupFollowupAfterAddress(events, gid, senderId, curMs) {
  try {
    if (!Array.isArray(events) || senderId === null || !Number.isFinite(curMs)) return false;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (!isObj(ev) || rd(ev, 'type') !== 'utterance') continue;
      const aud = rd(ev, 'audience');
      if (!isObj(aud) || rd(aud, 'kind') !== 'group' || !sameId(rd(aud, 'id'), gid)) continue;
      const src = rd(ev, 'source');
      if (!isObj(src) || rd(src, 'kind') === 'her') continue;
      if (!sameId(rd(src, 'person_id'), senderId)) continue;
      const tags = rd(ev, 'tags');
      if (!Array.isArray(tags) || !tags.includes('addressed:self')) return false;
      const raw = rd(ev, 'ts'), t = typeof raw === 'string' ? Date.parse(raw) : NaN;
      return Number.isFinite(t) && curMs >= t && curMs - t <= GROUP_ADDRESS_FOLLOWUP_MS;
    }
  } catch { /* 坏历史当没有 */ }
  return false;
}
function isPrivateAudience(ev, peer) {
  const aud = rd(ev, 'audience');
  return isObj(aud) && rd(aud, 'kind') === 'person' && peer !== null && sameId(rd(aud, 'id'), peer);
}
function privateHistoryOf(events, peer) {
  if (peer === null) return false;
  for (const ev of events) {
    try {
      if (!isObj(ev) || rd(ev, 'type') !== 'utterance' || !isPrivateAudience(ev, peer)) continue;
      const src = rd(ev, 'source');
      if (isObj(src) && rd(src, 'kind') === 'her') continue;
      return true;
    } catch { /* 单条跳过 */ }
  }
  return false;
}
function privateHerRepliesOf(events, peer) {
  const out = [];
  if (peer === null) return out;
  for (const ev of events) {
    try {
      if (!isObj(ev) || !isPrivateAudience(ev, peer)) continue;
      const type = rd(ev, 'type'), src = rd(ev, 'source');
      if (!isObj(src) || rd(src, 'kind') !== 'her') continue;
      if (type !== 'utterance' && type !== 'speech-intent') continue;
      const tags = Array.isArray(rd(ev, 'tags')) ? rd(ev, 'tags') : [];
      if (type === 'speech-intent' && (tags.includes('suppressed') || tags.includes('deferred') || tags.includes('chosen_silence'))) continue;
      const raw = rd(ev, 'ts'), t = typeof raw === 'string' ? Date.parse(raw) : NaN;
      if (Number.isFinite(t)) out.push(t);
    } catch { /* 单条跳过 */ }
  }
  return out;
}
function privateBotStreak(events, peer, botIds, { nowMs, windowMs, limit }) {
  let streak = 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    try {
      const ev = events[i];
      if (!isObj(ev) || !isPrivateAudience(ev, peer)) continue;
      const type = rd(ev, 'type');
      if (type !== 'utterance' && type !== 'speech-intent') continue;
      const tags = Array.isArray(rd(ev, 'tags')) ? rd(ev, 'tags') : [];
      if (type === 'speech-intent' && (tags.includes('suppressed') || tags.includes('deferred') || tags.includes('chosen_silence'))) continue;
      const src = rd(ev, 'source'), kind = isObj(src) ? rd(src, 'kind') : null, pid = idText(isObj(src) ? rd(src, 'person_id') : null);
      const isHer = kind === 'her';
      const isBot = isHer || (pid !== null && idsInclude(botIds, pid));
      if (!isBot) break;
      const raw = rd(ev, 'ts'), t = typeof raw === 'string' ? Date.parse(raw) : NaN;
      if (Number.isFinite(t) && Number.isFinite(nowMs) && nowMs - t > windowMs) break;
      streak += 1;
      if (streak >= limit) break;
    } catch { /* 单条跳过 */ }
  }
  return streak;
}
/**
 * 入站主流程（B03 四类）：不准接收 → 丢弃不记；可接收不叫醒 → 写 utterance；可接收叫醒 → 写账本+叫醒；
 * 仅维护状态（自己回流 / notice）→ 只记账不叫醒。群状态用本条之前 events 派生。纯函数、永不抛。
 */
export function ingestInbound(input) {
  try {
    if (!isObj(input)) return { ok: false, action: 'ignore', wake: false, why: 'bad-input', events: [] };
    const { msg, deps } = input, d = isObj(deps) ? deps : {};
    if (!isObj(msg)) return { ok: false, action: 'ignore', wake: false, why: 'bad-input', events: [] };
    const kind = rd(msg, 'kind');
    if (kind === 'meta' || kind === 'request') return { ok: true, action: 'ignore', wake: false, why: 'not-inbound', events: [] };
    const channel = nonEmpty(rd(d, 'channel')) ? rd(d, 'channel') : (nonEmpty(rd(msg, 'channel')) ? rd(msg, 'channel') : 'qq');
    const accountId = idText(rd(d, 'accountId')) ?? idText(rd(msg, 'accountId'));
    const seen = rd(d, 'seen'), now = rd(d, 'now');
    if (kind === 'notice') {
      const dec = noticeDecision(msg, { accountId, channel, now });
      if (!dec.ok) return dec;
      if (seenHas(seen, dec.dedupeKey)) return { ok: true, action: 'drop', wake: false, why: 'duplicate', dedupeKey: dec.dedupeKey, events: [] };
      const events = dec.record ? [dec.record] : [];
      const contact = noticeContactRecord(msg, dec, { accountId, channel });
      if (contact !== null) {
        const ce = buildNoticeContactEvent(msg, contact, dec, { now, channel, accountId });
        if (ce) events.push(ce);
      }
      return { ...dec, ...(contact !== null ? { contact } : {}), events };
    }
    if (kind !== 'message') return { ok: true, action: 'ignore', wake: false, why: 'not-inbound', events: [] };
    const key = messageDedupeKey(msg, { channel, accountId });
    if (seenHas(seen, key)) return { ok: true, action: 'drop', wake: false, why: 'duplicate', dedupeKey: key, events: [] };
    const scope = rd(msg, 'scope'), sc = scopeOf(scope), base = key === null ? {} : { dedupeKey: key };
    if (!sc) return { ok: true, action: 'ignore', wake: false, why: 'bad-scope', ...base, events: [] };
    const events = Array.isArray(rd(d, 'events')) ? rd(d, 'events') : [];
    const ownerIdsRaw = ownerIdsOf(rd(d, 'ownerIds'));
    const ownerId = idText(rd(d, 'ownerId'));
    const ownerIds = ownerIdsRaw.length > 0 ? ownerIdsRaw : (ownerId === null ? [] : ownerIdsOf(ownerId));
    const senderId = idText(rd(rd(msg, 'sender'), 'id'));
    const sisterIds = listOf(rd(d, 'sisterIds') ?? rd(d, 'sisters')), ownIds = listOf(rd(d, 'ownAccountIds'));
    const mkRecord = (sourceKind, extraTags) => buildUtteranceEvent({ msg, scope, sourceKind, now, channel, accountId, tags: extraTags });
    const finish = (action, wake, why, record, extra = {}) => {
      const out = { ok: true, action, wake, why, ...base, ...extra };
      if (record) out.record = record;
      out.events = record ? [record] : [];
      return out;
    };
    if (selfLoopOf(msg, accountId) || idsInclude(ownIds, senderId)) return finish('record-only', false, 'self-loop', mkRecord('her'));
    const sourceKind = senderId !== null && ownerIds.some((x) => sameId(senderId, x)) ? 'owner' : 'other';
    if (sc.type === 'private') {
      if (sourceKind === 'owner') return finish('wake', true, 'owner-private', mkRecord('owner'));
      const allowedPersons = listOf(rd(d, 'allowedPersons'));
      const listedSister = idsInclude(sisterIds, senderId) || idsInclude(sisterIds, sc.id);
      const listedPerson = idsInclude(allowedPersons, senderId) || idsInclude(allowedPersons, sc.id);
      const peer = privatePeerId(sc, senderId);
      const nowMs = nowMsOf(now);
      let awake = true;
      try { const f = rd(d, 'awakeNow'); if (typeof f === 'function') awake = f() !== false; } catch { awake = true; }
      if (listedSister || listedPerson) {
        const rec = mkRecord('other');
        if (listedSister) {
          const rawLimit = rd(d, 'privateSisterBrakeLimit'), rawWin = rd(d, 'privateSisterBrakeWindowMs');
          const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? rawLimit : PRIVATE_SISTER_BRAKE_LIMIT;
          const windowMs = typeof rawWin === 'number' && Number.isFinite(rawWin) && rawWin > 0 ? rawWin : PRIVATE_SISTER_BRAKE_WINDOW_MS;
          const bots = [...sisterIds, ...ownIds, ...(accountId === null ? [] : [accountId])];
          if (privateBotStreak(events, peer, bots, { nowMs, windowMs, limit }) >= limit) return finish('record', false, 'ai-chain-limit', rec);
        }
        if (!awake) return finish('record', false, 'quiet-hours', rec);
        return finish('wake', true, 'person-private', rec);
      }
      if (rd(d, 'allowStrangerPrivate') === true) return finish('wake', true, 'person-private', mkRecord('other'));
      // 半熟人：账本里有这个人的私聊历史，但不在名单里。只在醒着时段低频自动回，不主动联系。
      if (privateHistoryOf(events, peer)) {
        const rec = mkRecord('other');
        if (!awake) return finish('record', false, 'quiet-hours', rec);
        const rawCd = rd(d, 'privateAcquaintanceCooldownMs'), rawMax = rd(d, 'privateAcquaintanceDailyMax');
        const cooldownMs = typeof rawCd === 'number' && Number.isFinite(rawCd) && rawCd >= 0 ? rawCd : PRIVATE_ACQUAINTANCE_COOLDOWN_MS;
        const dailyMax = Number.isInteger(rawMax) && rawMax >= 0 ? rawMax : PRIVATE_ACQUAINTANCE_DAILY_MAX;
        const replies = privateHerRepliesOf(events, peer);
        if (Number.isFinite(nowMs)) {
          const latest = replies.reduce((m, t) => (t <= nowMs && t > m ? t : m), -Infinity);
          if (latest !== -Infinity && nowMs - latest < cooldownMs) return finish('record', false, 'acquaintance-cooldown', rec);
          const dayStart = new Date(nowMs); dayStart.setHours(0, 0, 0, 0);
          const dayStartMs = dayStart.getTime();
          const today = replies.filter((t) => t <= nowMs && t >= dayStartMs).length;
          if (today >= dailyMax) return finish('record', false, 'acquaintance-daily-limit', rec);
        }
        return finish('wake', true, 'acquaintance-private', rec);
      }
      return finish('drop', false, 'not-accepted', null);
    }
    // 群：access 由 groupAccess[gid]（串或 {access,level}）优先，其次 groupPolicy；缺省 access=ignore。
    const gid = sc.id;
    const ga = rd(d, 'groupAccess');
    const per = isObj(ga) ? (rd(ga, gid) !== undefined ? rd(ga, gid) : (nonEmpty(rd(ga, 'access')) || nonEmpty(rd(ga, 'level')) ? ga : undefined)) : undefined;
    const policy = isObj(rd(d, 'groupPolicy')) ? rd(d, 'groupPolicy') : {};
    const pick = (...vs) => vs.find((v) => nonEmpty(v)) ?? null;
    const access = pick(typeof per === 'string' ? per : rd(per, 'access'), rd(policy, 'access')) ?? 'ignore';
    const level = pick(rd(per, 'level'), rd(policy, 'level')) ?? 'balanced';
    if (!GROUP_ACCESS.includes(access) || access === 'ignore') return finish('drop', false, 'not-accepted', null);
    const st = groupState(events, gid, { accountId, sisterIds }), okState = st && st.ok === true, accText = idText(accountId);
    const addresses = addressedTo(msg);
    const mentioned = (accText !== null && addresses.includes(accText)) || rd(msg, 'mentionedSelf') === true;
    const followup = !mentioned && addresses.length === 0 && groupFollowupAfterAddress(events, gid, senderId, Date.parse(timeOf(msg, now)));
    const addressed = mentioned || followup;
    const addressedElsewhere = !addressed && addresses.length > 0;
    const botIds = new Set([accText, ...sisterIds.map(idText), ...ownIds.map(idText)].filter((x) => x !== null));
    const humanAnchor = senderId === null || !botIds.has(senderId);
    const sisterSender = senderId !== null && idsInclude(sisterIds, senderId);
    const ev = evaluateGroup({ access, addressed, addressedElsewhere, aiStreak: okState && typeof st.aiStreak === 'number' ? st.aiStreak : 0, sisters: okState && st.sisters === true, humanAnchor, sisterSender, level, roll: rd(d, 'roll') });
    const recordTags = [];
    if (sisterSender) recordTags.push('sender:sister');
    if (addressed) recordTags.push('addressed:self');
    const rec = mkRecord(sourceKind, recordTags.length > 0 ? recordTags : undefined);
    if (ev.allowed === true && (ev.why === 'addressed' || ev.why === 'participation')) return finish('wake', true, ev.why, rec, { gate: ev });
    if (ev.allowed === false && ev.why === 'group-not-allowed') return finish('drop', false, 'not-accepted', null, { gate: ev });
    return finish('record', false, ev.why, rec, { gate: ev });
  } catch {
    return { ok: false, action: 'ignore', wake: false, why: 'bad-input', events: [] };
  }
}
