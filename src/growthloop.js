/**
 * 成长自动补位（只读派生，纯函数，永不抛、不写账本）：
 * - findMissedTeachings：翻最近的主人教导/约定，她当时口头应了，但之后没有落任何成长记录（判断/自述/拒绝/承诺等）→ 待补记清单；
 * - reviewDue：距上次回头复审（反思/改口/旧判断复核）已久，且上次之后又认下了新判断 → 提醒她回头看看；
 * - presentGrowthNudge：把上面两样拼成一节给她的成长待办提示（她自己看，不用向主人汇报）。
 */

import { growthTrajectories } from './growth.js';
import { openItems } from './relation.js';
import { selfStatements, boundaries } from './selfpage.js';
import { impressions } from './impression.js';

const GROWTH_TYPES = new Set([
  'judgment', 'revise', 'refusal', 'promise', 'question', 'relation', 'milestone', 'impression',
  'action-observed', 'outcome-observed', 'revision', 'judgment-revised',
]);
const GROWTH_TAGS = new Set(['self-statement', 'impression', 'promise', 'question', 'relation', 'milestone', 'reflect']);
const REVIEW_TYPES = new Set(['revise', 'revision', 'judgment-revised']);
const CORE_STANCES = new Set(['stance:adopt', 'stance:adopted', 'stance:hold', 'stance:held-with-doubt']);

// 主人在教规矩/立约定/要求记住时的明显说法（保守取词，宁缺毋滥）。
const TEACH_RE = /(记住|记着|别忘了|答应我|约定|以后(?:要|别|不|都|就)|下次(?:要|别|不)|不许|不可以|不要一味|要有|得先|也要学会|给我好好记住|要有礼貌|认真学)/;
// 她当时口头应下的话。
const ACK_RE = /(记住了|记着|记了|记下|明白了|懂了|知道了|答应了|我答应|我会记住|落账|写进账|记到账|刻在账|往后我.{0,12}记|以后我.{0,12}记|认这句|我认这句|认真学就是|我会拒绝|嗯[。，]|行[。，])/;

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const tagsOf = (e) => { try { return Array.isArray(e.tags) ? e.tags : []; } catch { return []; } };
const str = (v) => (typeof v === 'string' ? v : '');
const clip = (text, max) => {
  const flat = str(text).replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const msOf = (e) => { const t = Date.parse(str(e && e.ts)); return Number.isFinite(t) ? t : NaN; };
/** 实际落账时间：补记（happened_at）会把 ts 写早，看有没有写账要用 recorded_at。 */
const recordedMsOf = (e) => { const r = Date.parse(str(e && e.recorded_at)); return Number.isFinite(r) ? r : msOf(e); };
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const isOwner = (e) => isObj(e) && (e.type === 'utterance' || e.type === 'see') && isObj(e.source) && e.source.kind === 'owner';
const isHerTalk = (e) => isObj(e) && e.type === 'utterance' && isObj(e.source) && e.source.kind === 'her';
const isGrowthRecord = (e) => {
  if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') return false;
  const tags = tagsOf(e);
  if (tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'))) return false;
  if (GROWTH_TYPES.has(e.type)) return true;
  return tags.some((t) => GROWTH_TAGS.has(t));
};

/**
 * 待补记的教导：主人说了一句教导/约定（最近 lookbackDays 天内、非旧账迁移），她在下一条主人消息前口头应了，
 * 但从主人那句话起 ackWindowMin 分钟内没有任何成长记录。返回按时间排序的候选（最多 maxItems 条）。
 */
export function findMissedTeachings(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const lookbackDays = Number.isFinite(o.lookbackDays) && o.lookbackDays > 0 ? o.lookbackDays : 14;
    const ackWindowMin = Number.isFinite(o.ackWindowMin) && o.ackWindowMin > 0 ? o.ackWindowMin : 30;
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 5;
    const sinceMs = nowMs - lookbackDays * 86400000;
    const list = [];
    for (const e of events) {
      if (!isObj(e)) continue;
      const tags = tagsOf(e);
      if (tags.includes('old-account')) continue;
      const t = msOf(e);
      const r = recordedMsOf(e);
      const inTs = Number.isFinite(t) && t >= sinceMs && t <= nowMs;
      const inRecorded = Number.isFinite(r) && r >= sinceMs && r <= nowMs;
      if (!inTs && !inRecorded) continue;
      list.push(e);
    }
    const found = [];
    for (let i = 0; i < list.length && found.length < maxItems; i += 1) {
      const owner = list[i];
      if (!isOwner(owner)) continue;
      const ownerText = clip(owner.body, 500);
      if (ownerText.length < 4 || !TEACH_RE.test(ownerText)) continue;
      if (/[？?]\s*$/.test(ownerText) && !ownerText.includes('记住')) continue;
      // 她在下一条主人消息之前有没有口头应下（最多看 3 条她的发言）。
      let reply = null;
      let herSeen = 0;
      for (let j = i + 1; j < list.length; j += 1) {
        const x = list[j];
        if (isOwner(x)) break;
        if (!isHerTalk(x)) continue;
        herSeen += 1;
        if (ACK_RE.test(str(x.body))) { reply = x; break; }
        if (herSeen >= 3) break;
      }
      if (reply === null) continue;
      const ownerMs = msOf(owner);
      const windowEnd = ownerMs + ackWindowMin * 60000;
      let wrote = false;
      for (const x of list) {
        if (!isGrowthRecord(x)) continue;
        const t = recordedMsOf(x);
        if (t > ownerMs && t <= windowEnd) { wrote = true; break; }
      }
      if (wrote) continue;
      if (typeof owner.id !== 'string' || owner.id === '') continue;
      found.push({
        ownerId: owner.id,
        ownerSeq: Number.isInteger(owner.seq) ? owner.seq : null,
        ownerTs: owner.ts,
        ownerText: clip(owner.body, 120),
        replyId: typeof reply.id === 'string' ? reply.id : null,
        replyText: clip(reply.body, 80),
      });
    }
    return found;
  } catch { return []; }
}

/**
 * 回头复审是否到期：上次复审（反思/改口/旧判断复核）距现在超过 reviewIntervalDays 天，且上次之后又认下了新判断。
 * 返回 {due, latestReviewTs, daysSince, pendingAdopted}；永不抛。
 */
export function reviewDue(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return { due: false, latestReviewTs: null, daysSince: null, pendingAdopted: 0 };
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const intervalDays = Number.isFinite(o.reviewIntervalDays) && o.reviewIntervalDays > 0 ? o.reviewIntervalDays : 7;
    let latestReviewMs = -Infinity;
    let latestReviewTs = null;
    const adopted = [];
    for (const e of events) {
      if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') continue;
      const t = msOf(e);
      if (!Number.isFinite(t)) continue;
      const tags = tagsOf(e);
      const isLegacyReview = tags.some((x) => typeof x === 'string' && x.startsWith('legacy-review'));
      const isReview = tags.includes('reflect') || REVIEW_TYPES.has(e.type) || isLegacyReview;
      if (isReview && t > latestReviewMs) { latestReviewMs = t; latestReviewTs = e.ts; }
      if (e.type === 'judgment' && tags.some((x) => CORE_STANCES.has(x))) adopted.push({ t, ts: e.ts, id: e.id });
    }
    if (!Number.isFinite(latestReviewMs)) {
      // 从没复审过：至少有一条认下的判断放了 intervalDays 天才催，别刚记下就催。
      const oldest = adopted.reduce((min, a) => (min === null || a.t < min ? a.t : min), null);
      const oldEnough = oldest !== null && (nowMs - oldest) >= intervalDays * 86400000;
      return { due: oldEnough, latestReviewTs: null, daysSince: null, pendingAdopted: adopted.length };
    }
    const pendingAdopted = adopted.filter((a) => a.t > latestReviewMs).length;
    const daysSince = Math.floor((nowMs - latestReviewMs) / 86400000);
    const due = pendingAdopted > 0 && (nowMs - latestReviewMs) >= intervalDays * 86400000;
    return { due, latestReviewTs, daysSince, pendingAdopted };
  } catch { return { due: false, latestReviewTs: null, daysSince: null, pendingAdopted: 0 }; }
}

/**
 * 互相矛盾的判断：b 带 `contradicts` 标签且 refs 指向存在的 a；若之后有她的 revise 或 withdraw/reject 判断指回 b，视为已处理。
 * 返回 [{ a, b, aText, bText, aTs, bTs }]，最多 maxItems 条。永不抛。
 */
export function findContradictions(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 3;
    const byId = new Map();
    for (const e of events) {
      if (isObj(e) && typeof e.id === 'string' && e.id !== '' && !byId.has(e.id)) byId.set(e.id, e);
    }
    const her = events.filter((e) => isObj(e) && isObj(e.source) && e.source.kind === 'her');
    const resolved = (bId, bSeq) => her.some((e) => {
      const refs = Array.isArray(e.refs) ? e.refs : [];
      if (!refs.includes(bId) || !(typeof e.seq === 'number' && e.seq > bSeq)) return false;
      if (e.type === 'revise') return true;
      const tags = tagsOf(e);
      return e.type === 'judgment' && (tags.includes('stance:withdraw') || tags.includes('stance:reject') || tags.includes('stance:withdrawn') || tags.includes('stance:rejected'));
    });
    const out = [];
    for (const b of her) {
      if (out.length >= maxItems) break;
      const tags = tagsOf(b);
      if (!tags.includes('contradicts')) continue;
      const refs = Array.isArray(b.refs) ? b.refs : [];
      const seqB = typeof b.seq === 'number' ? b.seq : 0;
      for (const aid of refs) {
        const a = byId.get(aid);
        if (!a) continue;
        if (resolved(b.id, seqB)) break;
        out.push({ a: aid, b: b.id, aText: clip(a.body, 90), bText: clip(b.body, 90), aTs: a.ts, bTs: b.ts });
        break;
      }
    }
    return out;
  } catch { return []; }
}

// 相关性用的停用词（常见双字，避免随便一句话都命中）。
const STOP_BIGRAMS = new Set(['什么', '怎么', '没有', '可以', '不是', '就是', '一个', '现在', '刚才', '知道', '觉得', '应该', '这样', '那样', '我们', '你们', '他们', '这个', '那个', '然后', '还是', '所以', '因为', '但是', '如果', '自己', '不是', '一下', '真的', '有点', '已经', '会不会', '是不是']);

function keywordsOf(text) {
  const out = new Set();
  const s = str(text).toLowerCase();
  for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) out.add(m[0]);
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = m[0];
    for (let i = 0; i + 1 < run.length; i += 1) {
      const g = run.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(g)) out.add(g);
    }
  }
  return out;
}

/**
 * 眼下用得上的成长条目：拿最近几条非她的发言当话题，按字面重叠挑她认下的判断/自述/拒绝底线/印象/未了承诺与问题。
 * 返回 [{ label, id, text, ts, score }] 按相关度降序（同分新者优先），最多 maxItems 条。永不抛。
 */
export function relevantGrowth(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 4;
    const talks = [];
    for (const e of events) {
      if (!isObj(e)) continue;
      if (e.type === 'utterance' && isObj(e.source) && e.source.kind !== 'her') talks.push(e);
      else if (e.type === 'see' && isObj(e.source) && (e.source.kind === 'owner' || e.source.kind === 'other')) talks.push(e);
    }
    const recentTalk = talks.slice(-3).map((e) => str(e.body)).join(' ');
    const queryTokens = keywordsOf(recentTalk);
    if (queryTokens.size === 0) return [];
    const cands = [];
    const add = (label, id, body, ts, seq, kind) => {
      if (typeof id !== 'string' || id === '' || typeof body !== 'string' || body.trim() === '') return;
      const tokens = keywordsOf(body);
      let score = 0;
      for (const q of queryTokens) if (tokens.has(q)) score += 1;
      if (score > 0) cands.push({ label, id, text: clip(body, 100), ts, score, seq: Number.isFinite(seq) ? seq : 0, kind });
    };
    for (const e of events) {
      if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') continue;
      const tags = tagsOf(e);
      if (e.type === 'judgment' && tags.some((t) => CORE_STANCES.has(t))) add('判断', e.id, e.body, e.ts, e.seq, 'judgment');
      else if (e.type === 'refusal') add('不接的', e.id, e.body, e.ts, e.seq, 'refusal');
      else if (e.type === 'think' && tags.includes('impression')) add('印象', e.id, e.body, e.ts, e.seq, 'impression');
    }
    for (const st of selfStatements(events).statements) {
      if (st.status === 'revised') continue;
      add('说过', st.id, st.body, st.ts, st.seq, 'self');
    }
    try {
      const oi = openItems(events);
      for (const p of Array.isArray(oi.promises) ? oi.promises : []) add('答应过的', p.id, p.body, p.ts, p.seq, 'promise');
      for (const q of Array.isArray(oi.questions) ? oi.questions : []) add('没回音的', q.id, q.body, q.ts, q.seq, 'question');
    } catch { /* 未了事读不到就只挑别的 */ }
    cands.sort((a, b) => (b.score - a.score) || (b.seq - a.seq));
    const seen = new Set();
    const out = [];
    for (const c of cands) {
      if (out.length >= maxItems) break;
      const key = `${c.kind}:${c.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out;
  } catch { return []; }
}

/** 眼下用得上的动态提示节：按最近发言挑出相关判断/自述/拒绝/印象/未了事；没命中返回 ''。永不抛。 */
export function presentRelevantGrowth(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const items = relevantGrowth(visible, opts);
    if (items.length === 0) return '';
    const lines = items.map((it) => `- ${it.label}：「${it.text}」（${dateOf(it.ts)}，${it.id}）`);
    return ['## 眼下用得上的（自己认下的话）', ...lines].join('\n');
  } catch { return ''; }
}

/** 拼成给她的成长待办动态提示；没到期没漏账返回 ''。永不抛。 */
export function presentGrowthNudge(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const missed = findMissedTeachings(visible, { ...o, nowMs });
    const review = reviewDue(visible, { ...o, nowMs });
    const conflicts = findContradictions(visible, o);
    if (missed.length === 0 && !review.due && conflicts.length === 0) return '';
    const lines = [];
    if (missed.length > 0) {
      lines.push(`- 下面这些话你当时口头应了，但账本里还没记下。认不认、怎么认由你自己定；该记的就现在用 perch_remember 补记（refs 填括号里主人原话的编号），补完就不用再留着：`);
      for (const m of missed) {
        lines.push(`  - 「${m.ownerText}」（${dateOf(m.ownerTs)}，${m.ownerId}）；你当时回：「${m.replyText}」`);
      }
    }
    if (conflicts.length > 0) {
      lines.push('- 有几对你的判断对不上，自己看看哪边现在还算数，认哪边就用 perch_remember 重新表态或 kind=revise 改口：');
      for (const c of conflicts) {
        lines.push(`  - 旧：「${c.aText}」（${dateOf(c.aTs)}，${c.a}）↔ 新：「${c.bText}」（${dateOf(c.bTs)}，${c.b}）`);
      }
    }
    if (review.due) {
      if (review.latestReviewTs === null) lines.push('- 你认下过一些判断，还没回头复审过；挑一条用 perch_remember 重新表态，或用 kind=revise 改口，别让旧看法一直搁着。');
      else lines.push(`- 上次回头复审是 ${dateOf(review.latestReviewTs)}，之后你又认下了 ${review.pendingAdopted} 条判断；挑一条用 perch_remember 重新表态，或用 kind=revise 改口。`);
      // 复审材料：最近有行动/后果的成长轨迹与还没收尾的承诺/问题一起摆出来。
      try {
        const byId = new Map();
        for (const e of visible) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
        const { items } = growthTrajectories(visible);
        const linked = (Array.isArray(items) ? items : []).slice().reverse().filter((t) => t.actions.length + t.outcomes.length + t.revisions.length > 0).slice(0, 2);
        for (const t of linked) {
          const j = byId.get(t.judgment.id);
          const parts = [`判断「${clip(j && j.body, 70)}」（${t.judgment.id}）`];
          for (const a of t.actions.slice(-1)) { const x = byId.get(a.id); if (x) parts.push(`做过「${clip(x.body, 50)}」`); }
          for (const o2 of t.outcomes.slice(-1)) { const x = byId.get(o2.id); if (x) parts.push(`后来「${clip(x.body, 50)}」`); }
          if (parts.length > 1) lines.push(`  - 回头看看：${parts.join('，')}；现在怎么看？`);
        }
        const oi = openItems(visible);
        const openQ = (Array.isArray(oi.questions) ? oi.questions : []).slice(-2);
        for (const q of openQ) lines.push(`  - 还没回音的问题：「${clip(q.body, 60)}」（${q.id}）；想明白了就用 perch_remember 重新判断或 question-answered / question-dropped 收尾。`);
      } catch { /* 复审材料读不到就只留提醒 */ }
    }
    return ['## 成长待办', ...lines].join('\n');
  } catch { return ''; }
}
