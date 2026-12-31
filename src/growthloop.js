/**
 * 成长自动补位（只读派生，纯函数，永不抛、不写账本）：
 * - findMissedTeachings：翻最近的主人教导/约定，她当时口头应了，但之后没有落任何成长记录（判断/自述/拒绝/承诺等）→ 待补记清单；
 * - reviewDue：距上次回头复审（反思/改口/旧判断复核）已久，且上次之后又认下了新判断 → 提醒她回头看看；
 * - findContradictions / relevantGrowth：矛盾消解与相关条目；B 阶段复盘卡呈现改走 growthreview.js（perch:growth-nudge 复用入口）。
 */

import { growthTrajectories, revisionRecordOf, revisionVerdictOf, effectiveJudgments, isFaded, reviewSettingsOf } from './growth.js';
import { openItems } from './relation.js';
import { selfStatements, boundaries } from './selfpage.js';
import { impressions } from './impression.js';
import { scrubScaffold } from './scaffold.js';

const GROWTH_TYPES = new Set([
  'judgment', 'revise', 'refusal', 'promise', 'question', 'relation', 'milestone', 'impression',
  'action-observed', 'outcome-observed', 'revision', 'judgment-revised',
]);
const GROWTH_TAGS = new Set(['self-statement', 'impression', 'promise', 'question', 'relation', 'milestone', 'reflect']);
// 核心立场（认下/存疑，进入 relevantGrowth / reviewDue）：写侧 adopt/hold/doubt + 旧账遗留 adopted/held-with-doubt。
// reject/withdraw 是「没接受/收回」，不算当前立场；legacy 词形继续可读。
const CORE_STANCES = new Set(['stance:adopt', 'stance:adopted', 'stance:hold', 'stance:held-with-doubt', 'stance:doubt']);

// 主人在教规矩/立约定/要求记住时的明显说法（保守取词，宁缺毋滥）。
const TEACH_RE = /(记住|记着|别忘了|答应我|约定|以后(?:要|别|不|都|就)|下次(?:要|别|不)|不许|不可以|不要一味|要有|得先|也要学会|给我好好记住|要有礼貌|认真学)/;
// 她当时口头应下的话。
// 只保留明确承诺/表态；「嗯。」「嗯，」「行。」这类弱应答不算口头应下（F4/A5.2 修误报）。
const ACK_RE = /(记住了|记着|记了|记下|明白了|懂了|知道了|答应了|我答应|我会记住|落账|写进账|记到账|刻在账|往后我.{0,12}记|以后我.{0,12}记|认这句|我认这句|认真学就是|我会拒绝)/;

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
/**
 * G3：系统/工具失败回执不得冒充她的旧话与承诺。只认明确回执结构，不按“失败/记下/答应”等词面屏蔽真实表达：
 * ①整条正文都是输出侧工具汇报脚手架（scaffold 判定整条只剩工具汇报，如「工具：…」）；
 * ②正文以工具失败说明为主导：同时出现具体工具名（perch_*）、返回/提示语与工具错误码（bad-args / bad-refs / denied / internal / E_*），
 *   且开头一句就是操作失败陈述（含第一人称失败引导，如“我没能记上这条印象”）或开头一句本身即工具返回/错误说明
 *   （“perch_remember 返回了 bad-args …”/“我调用 perch_remember 时返回了 bad-args …”）。
 * 满足其一才算回执；她正常说话顺带提到工具名或“记下/答应”、或第一人称叙述里引用失败（“我用 perch_remember 想…它却报 bad-args；
 * 我有点难过……”）不算，真实表达不被误过滤。
 */
export function isToolFailureReceipt(event) {
  try {
    if (!isObj(event) || event.type !== 'utterance' || !isObj(event.source) || event.source.kind !== 'her') return false;
    const body = event.body;
    if (typeof body !== 'string' || body.trim() === '') return false;
    const scanned = scrubScaffold(body);
    if (scanned !== null && typeof scanned === 'object' && scanned.action === 'block') return true;
    const receiptRe = /perch_[a-z][a-z0-9_]*[^。！？；\n]{0,30}(?:返回了|返回|提示是|提示|报错|出错)[^。！？；\n]{0,20}(?:\bbad-args\b|\bbad-refs\b|\bdenied\b|\binternal\b|\bE_[A-Z][A-Z0-9_]+\b)/i;
    if (!receiptRe.test(body)) return false;
    const trimmed = body.trim();
    const firstSentence = trimmed.split(/[。！？\n]/, 1)[0] ?? '';
    // 开头一句本身即工具返回/错误说明（允许“我”作主语，但必须紧跟工具名与返回/错误结构，不是“我用…想…”式叙述）。
    const firstReceiptRe = /^(?:我)?\s*(?:调用了?|用|使用)?\s*`?perch_[a-z][a-z0-9_]*`?\s*(?:时)?\s*(?:返回了|返回|提示是|提示|报错|出错)[^。！？\n]{0,20}(?:\bbad-args\b|\bbad-refs\b|\bdenied\b|\binternal\b|\bE_[A-Z][A-Z0-9_]+\b)/i;
    const firstSentenceHasReceipt = firstReceiptRe.test(firstSentence);
    // 首句即操作失败陈述（允许“我”开头，如“我没能记上这条印象”）；真实叙述“我用…想…却报…”不是失败引导。
    const startsWithFailure = /^(?:我)?\s*[^。！？\n]{0,24}(?:没能|没有|未|无法|不能)[^。！？\n]{0,10}(?:记上|记下|写入|保存|生效|成功|通过|留下|完成)/.test(firstSentence);
    return firstSentenceHasReceipt || startsWithFailure;
  } catch { return false; }
}
const isGrowthRecord = (e) => {
  if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') return false;
  const tags = tagsOf(e);
  if (tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'))) return false;
  if (GROWTH_TYPES.has(e.type)) return true;
  return tags.some((t) => GROWTH_TAGS.has(t));
};

/**
 * 待补记的教导：主人说了一句教导/约定（最近 lookbackDays 天内、非旧账迁移），她在下一条主人消息前口头应了，
 * 但之后没有落任何成长记录。补记按 recorded_at 判断（晚于主人消息即算已补，不受 30 分钟上界限制）。
 */
export function findMissedTeachings(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    // 运行时 presentL2RestPrompt 传的是 opts.now；纯函数测试常传 nowMs。两者都认（缺省 Date.now）。
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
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
        if (isToolFailureReceipt(x)) continue; // G3：工具失败回执不是她口头应下（即使含「记下」等词）
        herSeen += 1;
        if (ACK_RE.test(str(x.body))) { reply = x; break; }
        if (herSeen >= 3) break;
      }
      if (reply === null) continue;
      const ownerMs = msOf(owner);
      const windowEnd = ownerMs + ackWindowMin * 60000;
      const ownerId = typeof owner.id === 'string' && owner.id !== '' ? owner.id : null;
      let wrote = false;
      for (const x of list) {
        if (!isGrowthRecord(x)) continue;
        const t = recordedMsOf(x);
        if (t <= ownerMs) continue;
        // 立即补记（30 分钟窗口内）或事后补记（refs 指回主人原话，不受 30 分钟上界）都算已补。
        const inWindow = t <= windowEnd;
        const refsBack = ownerId !== null && Array.isArray(x.refs) && x.refs.includes(ownerId);
        if (inWindow || refsBack) { wrote = true; break; }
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
 * 回头复审是否到期：上次复审（指向判断的带 verdict revise，或旧账 legacy-review 复核）距现在超过 reviewIntervalDays 天，且上次之后又认下了新判断。
* 返回 {due, latestReviewTs, daysSince, pendingAdopted}；永不抛。
*/
export function reviewDue(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return { due: false, latestReviewTs: null, daysSince: null, pendingAdopted: 0 };
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : Date.now();
    const intervalDays = Number.isFinite(o.reviewIntervalDays) && o.reviewIntervalDays > 0 ? o.reviewIntervalDays : 7;
    // 先收集 judgment id，供「复审记录必须指向 judgment」判定使用；同时按 B2 现行性排除 refuted。
    const judgmentIds = new Set();
    for (const e of events) if (isObj(e) && e.type === 'judgment' && typeof e.id === 'string' && e.id !== '') judgmentIds.add(e.id);
    const refutedIds = new Set(effectiveJudgments(events).filter((x) => x.current === false).map((x) => x.id));
    let latestReviewMs = -Infinity;
    let latestReviewTs = null;
    const adopted = [];
    for (const e of events) {
      if (!isObj(e) || !isObj(e.source) || e.source.kind !== 'her') continue;
      const t = msOf(e);
      if (!Number.isFinite(t)) continue;
      const tags = tagsOf(e);
      const isLegacyReview = tags.some((x) => typeof x === 'string' && x.startsWith('legacy-review'));
      // A2.4/A3.3：上次复审只认规范复审记录（指向 judgment 的带 verdict revise；legacy-review 兼容保留），
      // 不再把任意 reflect 标签或旧式 revision/judgment-revised 当复审。
      const verdict = revisionVerdictOf(e);
      const refs = Array.isArray(e.refs) ? e.refs : [];
      const isReview = isLegacyReview || (verdict !== null && refs.some((r) => judgmentIds.has(r)));
      if (isReview && t > latestReviewMs) { latestReviewMs = t; latestReviewTs = e.ts; }
      if (e.type === 'judgment' && tags.some((x) => CORE_STANCES.has(x)) && !refutedIds.has(e.id)) adopted.push({ t, ts: e.ts, id: e.id });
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
      if (!(typeof e.seq === 'number' && e.seq > bSeq)) return false;
      // A2.4：与 growthTrajectories 共用同一「有修订」判定（revise 带 verdict / revision / judgment-revised 指回 b）。
      if (revisionRecordOf(e, bId) !== null) return true;
      const refs = Array.isArray(e.refs) ? e.refs : [];
      if (!refs.includes(bId)) return false;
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

// 否定标记（B6：否定方向不得与正向同分）。
const NEG_MARKERS = new Set(['不', '别', '勿', '没', '非', '无', '拒', '免', '莫', '休', '否']);
const NEG_WINDOW = 3;
/** 词面分词带极性：CJK 双字按「前面窗口内有没有否定标记」分 pos/neg；拉丁词一律 pos。永不抛。 */
export function polarityTokens(text) {
  const pos = new Set();
  const neg = new Set();
  const s = str(text).toLowerCase();
  for (const m of s.matchAll(/[a-z0-9_]{2,}/g)) pos.add(m[0]);
  for (const m of s.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = m[0];
    const start = m.index;
    for (let i = 0; i + 1 < run.length; i += 1) {
      const g = run.slice(i, i + 2);
      if (STOP_BIGRAMS.has(g)) continue;
      const before = s.slice(Math.max(0, start + i - NEG_WINDOW), start + i);
      let negated = false;
      for (const ch of before) if (NEG_MARKERS.has(ch)) { negated = true; break; }
      if (negated) neg.add(g); else pos.add(g);
    }
  }
  return { pos, neg };
}

/** M2：把恋人/男女朋友等同义类归一，再切词；只用于自动召回，不改原句。 */
export function memoryTokens(text) {
  const s = str(text).replace(/男朋友/g, '男友').replace(/女朋友/g, '女友').replace(/男票/g, '男友').replace(/女票/g, '女友').replace(/恋人/g, '男友 女友');
  return polarityTokens(s);
}

/**
 * 眼下用得上的成长条目（B6）：拿最近 5 条非她发言（含当前轮主人话）当话题，显式引用优先于纯词面，词面按极性重叠
 * （否定只配否定，避免「不要迎合」命中「要迎合」），refuted 不进、faded 不进、refined 用现行表述。
 * 返回 [{ label, id, text, ts, score }] 按相关度降序（同分新者优先），最多 maxItems 条。永不抛。
 */
export function relevantGrowth(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    const maxItems = Number.isInteger(o.maxItems) && o.maxItems > 0 ? o.maxItems : 4;
    // 运行时 presentL2RestPrompt 传的是 opts.now；纯函数测试常传 nowMs。两者都认（缺省 Date.now）。
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const fadeDays = Number.isFinite(o.fadeDays) && o.fadeDays > 0 ? o.fadeDays : reviewSettingsOf(o.settings).fadeDays;
    const talks = [];
    for (const e of events) {
      if (!isObj(e)) continue;
      if (e.type === 'utterance' && isObj(e.source) && e.source.kind !== 'her') talks.push(e);
      else if (e.type === 'see' && isObj(e.source) && (e.source.kind === 'owner' || e.source.kind === 'other')) talks.push(e);
    }
    const recentTalk = talks.slice(-5).map((e) => str(e.body)).join(' ');
    // 显式引用：最近 5 条发言里 refs / evidence_refs 指到的 judgment id（优先于纯词面）。
    const explicitRefs = new Set();
    for (const e of talks.slice(-5)) {
      const refs = [...(Array.isArray(e.refs) ? e.refs : []), ...(Array.isArray(e.evidence_refs) ? e.evidence_refs : [])];
      for (const r of refs) if (typeof r === 'string' && r !== '') explicitRefs.add(r);
    }
    const query = memoryTokens(recentTalk);
    if (query.pos.size === 0 && query.neg.size === 0 && explicitRefs.size === 0) return [];
    const cands = [];
    const add = (label, id, body, ts, seq, kind, bonus = 0) => {
      if (typeof id !== 'string' || id === '' || typeof body !== 'string' || body.trim() === '') return;
      const tokens = memoryTokens(body);
      let hit = 0;
      let total = 0;
      for (const q of query.pos) { total += 1; if (tokens.pos.has(q)) hit += 1; }
      for (const q of query.neg) { total += 1; if (tokens.neg.has(q)) hit += 1; }
      let score = total > 0 ? hit / total : 0;
      if (explicitRefs.has(id)) score += 2;
      if (score > 0 && bonus > 0) score += bonus;
      if (score > 0) cands.push({ label, id, text: clip(body, 100), ts, score, seq: Number.isFinite(seq) ? seq : 0, kind });
    };
    // 现行判断（B2）：refuted 排除、refined 用现行表述；faded 不进自动提示（B6）。
    const effs = effectiveJudgments(events);
    const byId = new Map();
    for (const e of events) if (isObj(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e);
    for (const eff of effs) {
      if (eff.current !== true) continue;
      if (isFaded(events, eff.id, { nowMs, fadeDays })) continue;
      const j = byId.get(eff.id);
      if (!j) continue;
      add('判断', eff.id, eff.effectiveBody, j.ts, j.seq, 'judgment');
    }
    // 现行性（P3）：与 presentImpressions / presentSelf 同口径——被改口/撤回的旧印象、自述、拒绝不再入候选；
    // refined 用修订正文；refuted 隐藏；旧事件仍保留在账本，历史召回不受影响。
    for (const b of boundaries(events).items) {
      if (b.status === 'revised' || b.status === 'refuted') continue;
      add('不接的', b.id, b.body, b.ts, b.seq, 'refusal');
    }
    for (const it of impressions(events).items) {
      if (it.status !== 'stated') continue;
      add('印象', it.id, it.body, it.ts, it.seq, 'impression');
    }
    for (const st of selfStatements(events).statements) {
      if (st.status === 'revised' || st.status === 'refuted') continue;
      add('说过', st.id, st.body, st.ts, st.seq, 'self');
    }
    // M2：她自己的原话（近 2 小时~7 天、词面命中；刚聊过的已在对话上下文里，不再喂回）。
    // 候选池窗口以『最新事件时间』为右界（索引池构建时同样只用 latestTs-7d），两路径一致。
    let latestTs = 0;
    for (const e of events) { if (isObj(e) && typeof e.ts === 'string') { const t = Date.parse(e.ts); if (Number.isFinite(t) && t > latestTs) latestTs = t; } }
    for (const e of events) {
      if (!isObj(e) || e.type !== 'utterance' || !isObj(e.source) || e.source.kind !== 'her') continue;
      if (typeof e.body !== 'string' || e.body.trim() === '') continue;
      if (isToolFailureReceipt(e)) continue; // G3：工具失败回执不当她的旧话/承诺
      const tms = Date.parse(str(e.ts));
      if (!Number.isFinite(tms)) continue;
      if (tms < latestTs - 7 * 86400000) continue;
      const ageH = (nowMs - tms) / 3600000;
      if (!(ageH >= 2 && ageH <= 7 * 24)) continue;
      add('自己说过', e.id, e.body, e.ts, e.seq, 'utterance', 0.3 * Math.exp(-ageH / 24));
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
/**
 * M1：主人最近的话是不是在问「还记得/以前的事」——命中时给 growth-relevant 末尾加一句「先翻账再答」。
 * 只看最近 5 条**主人**发言（other 问不算）；永不抛。
 */
const CUE = '（主人在问从前的事：先用 perch_recall 翻一翻再答，别把眼前没看到说成忘了或没发生；可以按人名、事、日子查；想大范围回看用 perch_recall kind=review。）';
const MEMORY_STRONG_RE = /(?:还记得|是否记得|有没有记得|是不是记得|记不记得|记不得|记不起来|记不起|(?:是不是|是否|有没有).{0,10}忘(?:记|了)|忘记.{0,24}(?:吗|么|嘛|？|\?)|忘了.{0,24}(?:吗|么|嘛|？|\?)|忘没忘|忘了没|(?:能)?想起.{0,24}(?:吗|么|嘛|？|\?)|(?:能)?记起.{0,24}(?:吗|么|嘛|？|\?)|以前的事|从前的事|过去的事|回忆)/;
const MEMORY_WEAK_RE = /记得.{0,24}(?:吗|么|嘛|？|\?)/;
const MEMORY_PAST_RE = /(以前|从前|过去|那次|那回|那天|那时|当初|曾经|第一次|小时候|昨天|昨晚|昨夜|前天|上次|上回|刚才|刚刚|今早|今天早上|生日|名字|约定|答应|说过|发生过|记性|记忆)/;
const MEMORY_REMIND_RE = /(明天|明早|明晚|后天|等会|待会儿?|回头|到时候|出门|带伞|吃药|别忘|不要忘|不能忘|不许忘)/;
function isMemoryQuestionText(text) {
  const t = str(text);
  const remind = MEMORY_REMIND_RE.test(t);
  const past = MEMORY_PAST_RE.test(t);
  if (remind && !past) return false;
  if (MEMORY_STRONG_RE.test(t)) return true;
  return MEMORY_WEAK_RE.test(t);
}
export function memoryQuestionOf(events) {
  try {
    if (!Array.isArray(events)) return false;
    const talks = [];
    for (const e of events) {
      if (!isObj(e)) continue;
      if ((e.type === 'utterance' || e.type === 'see') && isObj(e.source) && e.source.kind === 'owner') talks.push(e);
    }
    return isMemoryQuestionText(talks.slice(-5).map((e) => str(e.body)).join(' '));
  } catch { return false; }
}

/** M3：把她近 14 天里关于关系/承诺/身份/边界的『要紧旧话』按关键词 + 时间衰减选出来（不用翻也带上）。 */
const CORE_CATS = [
  /男朋友|女朋友|恋人|名分|喜欢你|爱你/,
  /不反悔|说到做到|答应|约定|说好|我在呢|不走|不换|认下|我认/,
  /名字|生日|称呼|我叫|云雀|云湄|雀雀/,
  /不接|不点头|不愿意|不给|不换/,
];
/** 从事件提取一条「要紧旧话」候选行；不命中/不是她的有效发言 → null。
 *  T-134：供数组路径与 growthindex 的增量索引共用同一口径（增量只收候选，不再每次全量扫）。 */
export function coreMemoryRowOf(e) {
  try {
    if (!isObj(e) || e.type !== 'utterance' || !isObj(e.source) || e.source.kind !== 'her') return null;
    if (typeof e.body !== 'string' || e.body.trim() === '') return null;
    if (isToolFailureReceipt(e)) return null; // G3：工具失败回执不当她的旧话/承诺
    const t = Date.parse(str(e.ts));
    if (!Number.isFinite(t)) return null;
    let hits = 0; for (const re of CORE_CATS) if (re.test(e.body)) hits += 1;
    if (hits === 0) return null;
    return { e, tMs: t, hits, seq: Number.isFinite(e.seq) ? e.seq : 0 };
  } catch { return null; }
}

/** 把一条事件的 superseded/invalidated 更正标记并入 correctedAt（与 envelope.isCorrected 同口径）。
 *  T-134：增量索引逐条调用；返回 map 是否变化。 */
export function coreMemoryCorrectedUpdate(correctedAt, e) {
  try {
    if (!(correctedAt instanceof Map)) return false;
    if (!isObj(e) || !Number.isInteger(e.seq) || !Array.isArray(e.tags) || !Array.isArray(e.refs)) return false;
    if (!e.tags.includes('superseded') && !e.tags.includes('invalidated')) return false;
    let changed = false;
    for (const ref of e.refs) {
      if (typeof ref !== 'string') continue;
      const prev = correctedAt.get(ref);
      if (prev === undefined || e.seq < prev) { correctedAt.set(ref, e.seq); changed = true; }
    }
    return changed;
  } catch { return false; }
}

/** 由候选行 + 更正表 + nowMs 生成「要紧旧话」输出（数组路径与增量索引共用，保证同输入逐字段一致）。 */
export function coreMemoriesFromRows(rows, correctedAt, nowMs) {
  try {
    if (!Array.isArray(rows)) return [];
    const scored = [];
    for (const r of rows) {
      if (!r || !isObj(r.e)) continue;
      const ageD = (nowMs - r.tMs) / 86400000;
      if (!(ageD >= 0 && ageD <= 14)) continue;
      scored.push({ e: r.e, score: r.hits + 1.2 * Math.exp(-ageD / 7), seq: r.seq });
    }
    scored.sort((a, b) => (b.score - a.score) || (b.seq - a.seq));
    const out = [];
    for (const r of scored) {
      if (out.length >= 4) break;
      if (out.some((x) => x.baseText === r.e.body.slice(0, 100))) continue;
      const corrected = Number.isInteger(r.e.seq) && typeof r.e.id === 'string' && correctedAt instanceof Map && correctedAt.has(r.e.id) && correctedAt.get(r.e.id) > r.e.seq;
      out.push({ label: '历史原话', id: r.e.id, text: clip(r.e.body, 100), ts: r.e.ts, seq: r.seq, kind: 'core', corrected, baseText: r.e.body.slice(0, 100) });
    }
    return out.map(({ baseText, ...rest }) => rest);
  } catch { return []; }
}

export function coreMemoriesOf(events, opts = {}) {
  try {
    if (!Array.isArray(events)) return [];
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    // 后续 superseded/invalidated 标记指回（seq 更大、refs 含该 id）→ 该原话已被更正/失效。
    const correctedAt = new Map();
    const rows = [];
    for (const e of events) {
      coreMemoryCorrectedUpdate(correctedAt, e);
      const row = coreMemoryRowOf(e);
      if (row !== null) rows.push(row);
    }
    return coreMemoriesFromRows(rows, correctedAt, nowMs);
  } catch { return []; }
}

/** 「要紧旧话」是历史原话的摘录，不是当前立场：明确标注当时说过、是否仍适用需核对；被 superseded/invalidated 指回的额外标注。 */
export function coreMemoryLines(core) {
  if (!Array.isArray(core) || core.length === 0) return [];
  const lines = ['## 要紧旧话（历史原话：当时说过，是否仍适用需核对；不用翻也还在的）'];
  for (const c of core) {
    const mark = c.corrected === true ? '（后来有 superseded/invalidated 标记指回，是否仍适用需核对；原文保留）' : '';
    lines.push(`- 历史原话：「${c.text}」（${dateOf(c.ts)}，${c.id}）${mark}`);
  }
  return lines;
}

export function presentRelevantGrowth(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const o = isObj(opts) ? opts : {};
    const nowMs = Number.isFinite(o.nowMs) ? o.nowMs : (Number.isFinite(o.now) ? o.now : Date.now());
    const items = relevantGrowth(visible, opts);
    const memoryQ = memoryQuestionOf(visible);
    const core = coreMemoriesOf(visible, { nowMs });
    const out = [];
    out.push(...coreMemoryLines(core));
    if (items.length > 0) {
      const lines = items.map((it) => `- ${it.label}：「${it.text}」（${dateOf(it.ts)}，${it.id}）`);
      out.push('## 眼下用得上的（自己认下的话）', ...lines, '（如果上面某条正是你此刻判断的依据或反证，写 judgment 时把它的编号填进 evidence_refs / counterevidence_refs；回头确认或改口用 kind=revise + verdict，这次的新依据/新反证也可填进 revise 的 evidence_refs / counterevidence_refs。）');
    }
    if (memoryQ) {
      if (out.length === 0) out.push('## 从前的事');
      out.push(CUE);
    }
    return out.join('\n');
  } catch { return ''; }
}
