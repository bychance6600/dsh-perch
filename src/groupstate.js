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

/** ts → 毫秒数（有限数字或可解析字符串）；ts → 字符串（字符串原样，有限数字转字符串）。 */
function tsValue(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}
function tsString(v) {
  if (typeof v === 'string') return v;
  return typeof v === 'number' && Number.isFinite(v) ? String(v) : null;
}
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

/** 时间排序：双方 ts 可解析 → ts 升序；双方均不可解析且有整数 seq → seq 升序；否则保持原序（稳定）。 */
function byTime(events) {
  return events
    .map((ev, i) => ({ ev, i, t: tsValue(rd(ev, 'ts')), s: seqValue(ev) }))
    .sort((a, b) => {
      if (a.t !== null && b.t !== null) return a.t !== b.t ? a.t - b.t : a.i - b.i;
      if (a.t === null && b.t === null && a.s !== null && b.s !== null && a.s !== b.s) return a.s - b.s;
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
export function groupState(events, groupId, opts) {
  const fail = { ok: false, groupId: null, messages: null, topic: null, speakers: null, lastSpokeAt: null, aiStreak: null };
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
    let aiStreak = 0;
    for (let i = sorted.length - 1; i >= 0 && isHer(sorted[i]); i -= 1) aiStreak += 1;
    return { ok: true, groupId: gid, messages, topic, speakers, lastSpokeAt, aiStreak };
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
      const pid = rd(p, 'personId');
      if (!isNonEmptyString(pid)) continue;
      let copy;
      try { copy = { ...p }; } catch { continue; }
      if (byId.has(pid)) {
        const old = rd(p, 'groupCards');
        let base = {};
        if (isPlainObject(old)) { try { base = { ...old }; } catch { base = {}; } }
        const c = byId.get(pid);
        copy.groupCards = { ...base, [gid]: { nickname: c.nickname, card: c.card, role: c.role } };
      }
      out.push(copy);
    }
    return { ok: true, people: out };
  } catch { return fail; }
}
