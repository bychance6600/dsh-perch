/**
 * P2 事件关联切片（只读派生，不改账本、不写盘、不新增持久字段）。
 * 对给定可见事件与锚点事件，找同一件事的后续/前情原话。
 * 显式关系优先：refs 双向引用 > episodeMap 同片段 > 同入口/同受众弱线索推断。
 * infer 默认 false：只返回显式/同片段关联。显式 infer:true 时弱线索才在
 * 「同一入口、同一受众、之前发生、时间窗口内、看起来像待办/等结果的事、且只有唯一候选」时成立；
 * 多个候选进入 ambiguous，不硬合并；没有候选进入 unresolved。永不抛、不改入参。
 */
import { episodeMap } from './episode.js';

export const MATTER_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
export const MATTER_LINK_STRENGTHS = Object.freeze({ explicit: 3, episode: 2, inferred: 1 });

const CONTROL_TYPES = new Set(['episode-link', 'episode-split', 'deleted', 'derived', 'derived-invalidated', 'growth-review-offer']);
const UPDATE_RE = /(?:改到|改期|改约|改天|另约|改时间|时间改|推迟|延期|延后|提前|取消|不去了|挪到|换个时间|出来了|出结果|结果出来|有结果了|报告出来|结束了|完成了|办完了|搞定了|通过了|没通过|考完了|检查完了)/;
const WAIT_RE = /(?:等[^，。！？\n]{0,8}(?:结果|报告|通知|消息|回复))|(?:(?:报告|结果|通知)[^，。！？\n]{0,6}(?:出来|下来|回来))/;
const TIME_RE = /(?:今天|明天|后天|大后天|昨天|前天|下周|这周|上周|周末|月底|月初|周[一二三四五六日天]|星期[一二三四五六日天]|礼拜[一二三四五六日天]|\d{1,2}\s*[月号日点]|上午|下午|晚上|早上|\d{4}[-/年]\d{1,2})/;
const ACTION_RE = /(?:复查|复诊|面试|面谈|检查|考试|体检|预约|挂号|会议|开会|约会|聚会|出差|旅行|搬家|答辩|手术|报告|结果|安排|计划|约定|约了|约好|要去|得去|去看|去见|去办)/;
const META_TAGS = new Set(['superseded', 'invalidated', 'instruction', 'withdraw', 'reflect', 'replay', 'diary']);
/** 全局捕获/系统回合使用的常量 turn_id：不是房间/会话标识，不能单独作为可信范围。 */
const GLOBAL_TURN_IDS = new Set(['capture', 'inbound', 'notice', 'system', 'scheduler', 'rotation', 'reflection', 'look', 'hot', 'growth-review', 'auto-reply']);

function isObj(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

function tagsOf(event) {
  try { return Array.isArray(event.tags) ? event.tags : []; } catch { return []; }
}

function isPerception(event) {
  try {
    if (event.type !== 'see') return false;
    return tagsOf(event).some((t) => t === 'host-see' || t === 'look' || t === 'notice' || (typeof t === 'string' && t.startsWith('notice:')));
  } catch { return false; }
}

function isUsable(event) {
  if (!isObj(event)) return false;
  if (typeof event.id !== 'string' || event.id === '') return false;
  if (!Number.isInteger(event.seq)) return false;
  if (CONTROL_TYPES.has(event.type)) return false;
  if (tagsOf(event).includes('diary')) return false;
  if (isPerception(event)) return false;
  return true;
}

function bodyOf(event) {
  try { return typeof event.body === 'string' ? event.body : ''; } catch { return ''; }
}

function isOwnerConversation(event) {
  try {
    if (event.type !== 'see' && event.type !== 'utterance') return false;
    return isObj(event.source) && event.source.kind === 'owner';
  } catch { return false; }
}

/** 普通主人原话：可用于补读的进展条目；更正标记/指令/反射等元事件不算原话（仍留在账本，按原路径可查）。 */
export function isOwnerUtterance(event) {
  try {
    if (!isOwnerConversation(event)) return false;
    return !tagsOf(event).some((t) => META_TAGS.has(t));
  } catch { return false; }
}

function audienceKey(event) {
  try {
    const a = event.audience;
    if (!isObj(a) || typeof a.kind !== 'string' || a.kind === '') return '';
    const id = a.id === undefined || a.id === null ? '' : String(a.id);
    return `${a.kind}\u0000${id}`;
  } catch { return ''; }
}

function roomTagsOf(event) {
  const out = { channel: '', account: '', session: '', room: '' };
  try {
    for (const t of tagsOf(event)) {
      if (typeof t !== 'string') continue;
      if (t.startsWith('channel:')) out.channel = t.slice(8).trim();
      else if (t.startsWith('account:')) out.account = t.slice(8).trim();
      else if (t.startsWith('session:')) out.session = t.slice(8).trim();
      else if (t.startsWith('room:')) out.room = t.slice(5).trim();
    }
  } catch { /* 坏标签按无 */ }
  return out;
}

/** 入口/会话可辨识键：消息类型、turn_id 与 channel/account/session/room 标签；DSH 捕获与 QQ 入站天然不同。 */
function entryKey(event) {
  try {
    const t = roomTagsOf(event);
    const turn = typeof event.turn_id === 'string' ? event.turn_id.trim() : '';
    const type = typeof event.type === 'string' ? event.type : '';
    return `${type}\u0000${turn}\u0000${t.channel}\u0000${t.account}\u0000${t.session}\u0000${t.room}`;
  } catch { return ''; }
}

/**
 * 可信范围键（受众 + 房间/会话标识）。片段与弱线索只在同键内关联：
 * - channel/account/session/room 标签是可区分的标识；
 * - turn_id 仅在非全局常量时视为标识（旧合成夹具用 turn_id:'t'）；turn_id='capture' 无论来自
 *   真实 DSH 捕获还是本地 observe，都不是房间/会话标识，无标签时返回 null，停片段与弱推断、不猜；
 * - 缺受众同样返回 null。
 * 显式 refs 不受此限（点名的引用可跨入口沿用）。
 */
function roomKey(event) {
  try {
    const aud = audienceKey(event);
    if (aud === '') return null;
    const t = roomTagsOf(event);
    const turn = typeof event.turn_id === 'string' ? event.turn_id.trim() : '';
    const hasTag = t.channel !== '' || t.account !== '' || t.session !== '' || t.room !== '';
    const hasTurn = turn !== '' && !GLOBAL_TURN_IDS.has(turn);
    if (!hasTag && !hasTurn) return null;
    return `${aud}\u0000${entryKey(event)}`;
  } catch { return null; }
}

function looksLikeMatter(body) {
  if (typeof body !== 'string' || body.trim() === '') return false;
  if (WAIT_RE.test(body)) return true;
  return TIME_RE.test(body) && ACTION_RE.test(body);
}

function refsOf(event) {
  try { return Array.isArray(event.refs) ? event.refs : []; } catch { return []; }
}

/**
 * @param {unknown[]} events 已按可见/ACL 与重置边界筛过的事件（不改入参）。
 * @param {{anchorIds?: string[], infer?: boolean, windowMs?: number}} [options]
 *   anchorIds：只返回以这些 id 为锚点的关联；infer 默认 false，只有 infer:true 才做弱线索推断。
 * @returns {{links: {anchorId: string, eventId: string, strength: 'explicit'|'episode'|'inferred'}[],
 *   ambiguous: {eventId: string, candidateIds: string[]}[], unresolved: {eventId: string, reason: string}[]}}
 */
export function associateMatterEvents(events, options = {}) {
  const result = { links: [], ambiguous: [], unresolved: [] };
  try {
    if (!Array.isArray(events)) return result;
    const opts = isObj(options) ? options : {};
    let anchorSet = null;
    if (Array.isArray(opts.anchorIds)) {
      anchorSet = new Set();
      for (const id of opts.anchorIds) if (typeof id === 'string' && id !== '') anchorSet.add(id);
    }
    const infer = opts.infer === true;
    const windowMs = Number.isFinite(opts.windowMs) && opts.windowMs >= 0 ? opts.windowMs : MATTER_WINDOW_MS;

    // 被 deleted 事件引用的旧事件不得经关联路径复活（与 search 的 M7 防护一致）。
    const banned = new Set();
    for (let i = 0; i < events.length; i += 1) {
      try {
        const e = events[i];
        if (isObj(e) && e.type === 'deleted' && Array.isArray(e.refs)) {
          for (const r of e.refs) if (typeof r === 'string' && r !== '') banned.add(r);
        }
      } catch { /* 坏条目不参与禁读集合 */ }
    }

    const list = [];
    for (let i = 0; i < events.length; i += 1) {
      try {
        const e = events[i];
        if (!isUsable(e) || banned.has(e.id)) continue;
        const ts = typeof e.ts === 'string' ? Date.parse(e.ts) : Number.NaN;
        list.push({ e, id: e.id, seq: e.seq, ts, idx: i, episode: null, room: roomKey(e) });
      } catch { /* 跳过读不出来的事件 */ }
    }
    list.sort((a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.idx - b.idx));
    const byId = new Map();
    for (const x of list) if (!byId.has(x.id)) byId.set(x.id, x);

    let bySeq = {};
    try { bySeq = episodeMap(events).bySeq || {}; } catch { bySeq = {}; }
    const episodeMembers = new Map();
    for (const x of list) {
      try {
        const raw = Object.hasOwn(bySeq, String(x.seq)) ? bySeq[String(x.seq)] : undefined;
        const ep = typeof raw === 'string' && raw !== '' ? raw : null;
        x.episode = ep;
        if (ep !== null) {
          let members = episodeMembers.get(ep);
          if (members === undefined) { members = []; episodeMembers.set(ep, members); }
          members.push(x);
        }
      } catch { /* 没片段归属 */ }
    }

    const best = new Map();
    const addLink = (anchorId, eventId, strength) => {
      if (typeof anchorId !== 'string' || typeof eventId !== 'string' || anchorId === eventId) return;
      if (!byId.has(anchorId) || !byId.has(eventId)) return;
      if (anchorSet !== null && !anchorSet.has(anchorId)) return;
      const key = `${anchorId}\u0000${eventId}`;
      const prev = best.get(key);
      if (prev !== undefined && MATTER_LINK_STRENGTHS[prev.strength] >= MATTER_LINK_STRENGTHS[strength]) return;
      best.set(key, { anchorId, eventId, strength });
    };

    // 1) refs 双向显式引用：最优先，且一旦某事件有显式关系就不再对它做弱线索推断。
    const explicitEvents = new Set();
    const explicitAdj = new Map();
    const addAdj = (a, b) => {
      let set = explicitAdj.get(a);
      if (set === undefined) { set = new Set(); explicitAdj.set(a, set); }
      set.add(b);
    };
    for (const x of list) {
      const refs = refsOf(x.e);
      const validRefs = [];
      for (const raw of refs) {
        if (typeof raw !== 'string' || raw === '' || raw === x.id || !byId.has(raw)) continue;
        if (!validRefs.includes(raw)) validRefs.push(raw);
      }
      for (const raw of validRefs) {
        explicitEvents.add(x.id);
        explicitEvents.add(raw);
        addLink(raw, x.id, 'explicit');
        addLink(x.id, raw, 'explicit');
      }
      // 只有单引用事件参与沿链扩展；同时引用两件不同事项的汇总/对照不把两件合并成同一链。
      if (validRefs.length === 1) {
        addAdj(x.id, validRefs[0]);
        addAdj(validRefs[0], x.id);
      }
      if (x.episode !== null) {
        const members = episodeMembers.get(x.episode);
        if (Array.isArray(members) && members.length > 1) explicitEvents.add(x.id);
      }
    }
    // 1b) 显式引用沿链：从锚点沿显式 refs 边可达的事件都属同一明确关联链（只沿点名引用，不猜词面）。
    if (anchorSet !== null) {
      for (const anchorId of anchorSet) {
        if (!byId.has(anchorId)) continue;
        const seenChain = new Set([anchorId]);
        const queue = [anchorId];
        while (queue.length > 0) {
          const cur = queue.shift();
          const next = explicitAdj.get(cur);
          if (next === undefined) continue;
          for (const nb of next) {
            if (seenChain.has(nb)) continue;
            seenChain.add(nb);
            queue.push(nb);
            addLink(anchorId, nb, 'explicit');
          }
        }
      }
    }

    // 2) 同一 episode：只有调用方给了锚点时才展开，避免无锚点时 O(n²)。
    if (anchorSet !== null) {
      for (const members of episodeMembers.values()) {
        if (members.length < 2) continue;
        for (const a of members) {
          if (!anchorSet.has(a.id)) continue;
          if (a.room === null) continue;
          for (const b of members) {
            if (a.id === b.id) continue;
            if (b.room === null || b.room !== a.room) continue;
            addLink(a.id, b.id, 'episode');
          }
        }
      }
    }

    // 3) 弱线索：同受众、窗口内、唯一候选才推断；多候选保留歧义。
    for (const x of list) {
      if (!isOwnerConversation(x.e)) continue;
      if (!UPDATE_RE.test(bodyOf(x.e))) continue;
      if (explicitEvents.has(x.id)) continue;
      if (infer !== true) continue;
      if (!Number.isFinite(x.ts)) { result.unresolved.push({ eventId: x.id, reason: 'bad-ts' }); continue; }
      const ctx = audienceKey(x.e);
      if (ctx === '') { result.unresolved.push({ eventId: x.id, reason: 'no-audience' }); continue; }
      if (x.room === null) { result.unresolved.push({ eventId: x.id, reason: 'no-room' }); continue; }
      const candidates = [];
      const seen = new Set();
      let entryMismatch = false;
      for (const y of list) {
        if (y.id === x.id || seen.has(y.id)) continue;
        if (y.seq >= x.seq) break;
        if (!isOwnerConversation(y.e)) continue;
        if (audienceKey(y.e) !== ctx) continue;
        if (!looksLikeMatter(bodyOf(y.e))) continue;
        if (y.room === null || y.room !== x.room) { entryMismatch = true; continue; }
        if (!Number.isFinite(y.ts)) continue;
        const delta = x.ts - y.ts;
        if (delta < 0 || delta > windowMs) continue;
        seen.add(y.id);
        candidates.push(y.id);
      }
      candidates.sort((a, b) => {
        const sa = byId.get(a).seq;
        const sb = byId.get(b).seq;
        if (sa !== sb) return sa - sb;
        return a < b ? -1 : (a > b ? 1 : 0);
      });
      if (candidates.length === 1) addLink(candidates[0], x.id, 'inferred');
      else if (candidates.length > 1) result.ambiguous.push({ eventId: x.id, candidateIds: candidates });
      else result.unresolved.push({ eventId: x.id, reason: entryMismatch ? 'entry-mismatch' : 'no-candidate' });
    }

    result.links = [...best.values()].sort((a, b) => {
      const ea = byId.get(a.eventId);
      const eb = byId.get(b.eventId);
      const aa = byId.get(a.anchorId);
      const ab = byId.get(b.anchorId);
      if (ea.seq !== eb.seq) return ea.seq - eb.seq;
      if (aa.seq !== ab.seq) return aa.seq - ab.seq;
      if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1;
      if (a.anchorId !== b.anchorId) return a.anchorId < b.anchorId ? -1 : 1;
      return 0;
    });
    const keyOf = (item) => {
      const x = byId.get(item.eventId);
      return x === undefined ? Number.MAX_SAFE_INTEGER : x.seq;
    };
    result.ambiguous.sort((a, b) => keyOf(a) - keyOf(b) || (a.eventId < b.eventId ? -1 : (a.eventId > b.eventId ? 1 : 0)));
    result.unresolved.sort((a, b) => keyOf(a) - keyOf(b) || (a.eventId < b.eventId ? -1 : (a.eventId > b.eventId ? 1 : 0)));
  } catch { /* 坏输入按无关联处理，永不外抛 */ }
  return result;
}
