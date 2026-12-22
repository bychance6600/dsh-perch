/**
 * 第 4 层补 · 群状态派生（core-140）：从账本群聊事件纯派生群状态、群名片并入 people。
 * 纯函数：零依赖、不改入参、无分数、不读时钟、不碰 fs、永不抛；只看结构化字段。
 */
const isObject = (v) => v !== null && typeof v === 'object';
function isPlainObject(v) {
  if (!isObject(v)) return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
function rd(obj, key) { try { return obj[key]; } catch { return undefined; } }
const sourceOf = (ev) => { const s = rd(ev, 'source'); return isPlainObject(s) ? s : {}; };
const isHer = (ev) => rd(sourceOf(ev), 'kind') === 'her';
const cmpPersonId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** ts → 毫秒数（有限数字或可解析字符串，只用于排序）；ts 输出只认字符串，非字符串 → null。 */
function tsValue(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
function tsString(v) { return typeof v === 'string' ? v : null; }
function seqValue(ev) { const s = rd(ev, 'seq'); return typeof s === 'number' && Number.isInteger(s) ? s : null; }
/** 群事件筛选：普通对象、audience.kind==='group' 且 String(audience.id)===gid。 */
function isGroupEvent(ev, gid) {
  if (!isPlainObject(ev)) return false;
  const aud = rd(ev, 'audience');
  if (!isPlainObject(aud) || rd(aud, 'kind') !== 'group') return false;
  const id = rd(aud, 'id');
  if (id === undefined || id === null) return false;
  try { return String(id) === gid; } catch { return false; }
}
function pickGroup(events, gid) {
  const out = [];
  for (let i = 0; i < events.length; i += 1) {
    let ev; try { ev = events[i]; } catch { continue; }
    if (isGroupEvent(ev, gid)) out.push(ev);
  }
  return out;
}
/** 时间全序：有有效 ts 的在前按 ts 升序（同值原序）；无有效 ts 的在后按整数 seq 升序（缺 seq 排后，同值/同缺按原序）。 */
function byTime(events) {
  return events
    .map((ev, i) => ({ ev, i, t: tsValue(rd(ev, 'ts')), s: seqValue(ev) }))
    .sort((a, b) => {
      if (a.t !== null || b.t !== null) {
        if (a.t === null) return 1;
        if (b.t === null) return -1;
        return a.t !== b.t ? a.t - b.t : a.i - b.i;
      }
      if (a.s !== null || b.s !== null) {
        if (a.s === null) return 1;
        if (b.s === null) return -1;
        if (a.s !== b.s) return a.s - b.s;
      }
      return a.i - b.i;
    })
    .map((x) => x.ev);
}
/** addressedTo 或 mentions：保序去重非空字符串；坏输入 → []。 */
function addressesOf(ev) {
  try {
    let list = rd(ev, 'addressedTo');
    if (!Array.isArray(list)) { const m = rd(ev, 'mentions'); list = Array.isArray(m) ? m : null; }
    if (list === null) return [];
    const out = [], seen = new Set();
    for (let i = 0; i < list.length; i += 1) {
      const id = list[i];
      if (!isNonEmptyString(id) || seen.has(id)) continue;
      seen.add(id); out.push(id);
    }
    return out;
  } catch { return []; }
}
/** replyIds 首个非空字符串，否则 replyTo 非空字符串；否则 null。 */
function replyToOf(ev) {
  try {
    const ids = rd(ev, 'replyIds');
    if (Array.isArray(ids)) for (let i = 0; i < ids.length; i += 1) { if (isNonEmptyString(ids[i])) return ids[i]; }
    const r = rd(ev, 'replyTo');
    return isNonEmptyString(r) ? r : null;
  } catch { return null; }
}
function senderOf(ev) {
  const src = sourceOf(ev), kind = rd(src, 'kind'), pid = rd(src, 'person_id');
  if (kind === 'her') return 'her';
  if (isNonEmptyString(pid)) return pid;
  return isNonEmptyString(kind) ? kind : null;
}
function speakerOf(ev) {
  const src = sourceOf(ev), kind = rd(src, 'kind'), pid = rd(src, 'person_id');
  if (kind === 'her') return null;
  return isNonEmptyString(pid) ? pid : (isNonEmptyString(kind) ? kind : null);
}
function cmpSpeaker(a, b) {
  const ta = tsValue(a.lastTs), tb = tsValue(b.lastTs);
  if (ta !== null && tb !== null) { if (ta !== tb) return tb - ta; }
  else if (ta !== null) return -1;
  else if (tb !== null) return 1;
  return cmpPersonId(a.personId, b.personId);
}
/**
 * 群状态派生：{ ok, groupId, messages, topic, speakers, lastSpokeAt, aiStreak }。
 * 失败（events 非数组 / groupId 非非空串 / 顶层读抛）→ ok:false，其余字段 null。
 */
const idText = (v) => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return isNonEmptyString(v) ? v : null;
};
function botInfoOf(o) {
  const accountId = idText(rd(o, 'accountId'));
  const sisters = new Set();
  try {
    const si = rd(o, 'sisterIds');
    if (Array.isArray(si) || si instanceof Set) for (const v of si) { const s = idText(v); if (s !== null) sisters.add(s); }
  } catch { /* 忽略坏集合 */ }
  return { accountId, sisters, has: accountId !== null || sisters.size > 0 };
}
function senderIdsOf(ev) {
  const ids = new Set();
  const add = (v) => {
    if (v !== null && typeof v === 'object') { const id = idText(rd(v, 'id')); if (id !== null) ids.add(id); return; }
    const s = idText(v); if (s !== null) ids.add(s);
  };
  add(rd(ev, 'sender')); add(rd(ev, 'senderId')); add(rd(ev, 'fromId')); add(rd(ev, 'userId'));
  const src = sourceOf(ev);
  add(rd(src, 'person_id')); add(rd(src, 'senderId')); add(rd(src, 'userId')); add(rd(src, 'qq'));
  return ids;
}
function isBotEv(ev, info) {
  if (isHer(ev)) return true;
  if (!info.has) return false;
  for (const id of senderIdsOf(ev)) if (id === info.accountId || info.sisters.has(id)) return true;
  return false;
}
function isSisterEv(ev, info) {
  if (info.sisters.size === 0) return false;
  for (const id of senderIdsOf(ev)) if (info.sisters.has(id)) return true;
  return false;
}
export function groupState(events, groupId, opts) {
  const fail = { ok: false, groupId: null, messages: null, topic: null, speakers: null, lastSpokeAt: null, aiStreak: null, aiStreakKind: null, sisters: null };
  try {
    if (!Array.isArray(events) || !isNonEmptyString(groupId)) return fail;
    const gid = String(groupId);
    const o = opts !== null && typeof opts === 'object' ? opts : {};
    let limit = rd(o, 'limit');
    if (!Number.isInteger(limit) || limit <= 0) limit = 50;
    const sorted = byTime(pickGroup(events, gid));
    const messages = sorted.slice(-limit).map((ev) => {
      const id = rd(ev, 'id'), body = rd(ev, 'body');
      return {
        id: typeof id === 'string' ? id : null, ts: tsString(rd(ev, 'ts')),
        sender: senderOf(ev), text: typeof body === 'string' ? body : null,
        addressedTo: addressesOf(ev), replyTo: replyToOf(ev),
      };
    });
    let topic = null;
    for (const ev of sorted) {
      const t = rd(ev, 'topic');
      if (isNonEmptyString(t)) { topic = t; continue; }
      const meta = rd(ev, 'meta');
      if (isPlainObject(meta)) { const mt = rd(meta, 'topic'); if (isNonEmptyString(mt)) topic = mt; }
    }
    const spk = new Map();
    let lastSpokeAt = null;
    for (const ev of sorted) {
      const personId = speakerOf(ev);
      if (personId === null) { if (isHer(ev)) lastSpokeAt = tsString(rd(ev, 'ts')); continue; }
      spk.set(personId, { personId, lastTs: tsString(rd(ev, 'ts')) });
    }
    const speakers = [...spk.values()].sort(cmpSpeaker);
    const info = botInfoOf(o);
    let aiStreak = 0, hasSister = false;
    const seenMsg = new Set();
    for (let i = sorted.length - 1; i >= 0; i -= 1) {
      const ev = sorted[i];
      if (!isBotEv(ev, info)) break;
      const mid = idText(rd(ev, 'messageId')) ?? idText(rd(sourceOf(ev), 'messageId'));
      if (mid !== null) { if (seenMsg.has(mid)) continue; seenMsg.add(mid); }
      aiStreak += 1;
      if (isSisterEv(ev, info)) hasSister = true;
    }
    const aiStreakKind = aiStreak > 0 && hasSister ? 'sisters' : 'others';
    return { ok: true, groupId: gid, messages, topic, speakers, lastSpokeAt, aiStreak, aiStreakKind, sisters: aiStreakKind === 'sisters' };
  } catch { return fail; }
}
/**
 * 群名片派生：{ ok, cards }；只看群事件里的非她发送者（source.person_id 非空串）。
 * nickname/card/role 取最后见到的非空字符串（source 优先，其次 event 顶层）；按 personId 升序。
 */
export function groupCards(events, groupId) {
  const fail = { ok: false, cards: null };
  try {
    if (!Array.isArray(events) || !isNonEmptyString(groupId)) return fail;
    const gid = String(groupId), map = new Map();
    for (const ev of pickGroup(events, gid)) {
      const src = sourceOf(ev);
      if (rd(src, 'kind') === 'her') continue;
      const pid = rd(src, 'person_id');
      if (!isNonEmptyString(pid)) continue;
      const cur = map.get(pid) || { personId: pid, nickname: null, card: null, role: null };
      for (const f of ['nickname', 'card', 'role']) {
        const sv = rd(src, f), v = isNonEmptyString(sv) ? sv : rd(ev, f);
        if (isNonEmptyString(v)) cur[f] = v;
      }
      map.set(pid, cur);
    }
    return { ok: true, cards: [...map.values()].sort((a, b) => cmpPersonId(a.personId, b.personId)) };
  } catch { return fail; }
}
/**
 * 群名片并入 people 副本：{ ok, people }；同 personId 命中 card 时写入 groupCards[groupId]，
 * 否则浅拷贝原样；不改入参；坏项跳过；非数组/groupId 坏/读抛 → ok:false people:null。
 */
export function mergeGroupCards(people, groupId, cards) {
  const fail = { ok: false, people: null };
  try {
    if (!Array.isArray(people) || !Array.isArray(cards) || !isNonEmptyString(groupId)) return fail;
    const gid = String(groupId), byId = new Map();
    for (const c of cards) {
      if (!isPlainObject(c)) continue;
      const pid = rd(c, 'personId');
      if (!isNonEmptyString(pid)) continue;
      const pick = (k) => { const v = rd(c, k); return isNonEmptyString(v) ? v : null; };
      byId.set(pid, { nickname: pick('nickname'), card: pick('card'), role: pick('role') });
    }
    const out = [];
    for (const p of people) {
      if (!isPlainObject(p)) continue;
      const pid = p.personId;
      if (!isNonEmptyString(pid)) continue;
      const copy = { ...p };
      if (byId.has(pid)) {
        const old = p.groupCards;
        const base = isPlainObject(old) ? { ...old } : {};
        const c = byId.get(pid);
        copy.groupCards = { ...base, [gid]: { nickname: c.nickname, card: c.card, role: c.role } };
      }
      out.push(copy);
    }
    return { ok: true, people: out };
  } catch { return fail; }
}
