/**
 * 第 2 层 · 挂账模块接线（wire/7a）的只读呈现适配：will / hazards / hot / impressions。
 * - 只读派生：不改入参、不写账本、不触模型、不出分；坏输入一律 ''。
 * - 每个 present* 只吃已经按可信 reader 过滤过的 visible 事件；没有数据就回 ''，不造数据。
 * - 与 l2restpresent.L2_REST_SECTIONS 分开列（不改那 6 节的既有清单、名字、order）；
 *   由 plugin/index.js 的 presentL2RestPrompt / registerL2RestPrompt 一并注册成 dynamic context。
 */
import { willState, openWills, isCurrentPlanProgress } from './will.js';
import { hazardsOf, provenanceChain } from './hazards.js';
import { impressions, personNames } from './impression.js';
import { aliasTable } from './indexing.js';
import { selfStatements, boundaries } from './selfpage.js';
import { growthTrajectories, inUnresolvedContradiction, latestReviewOf, isFaded, reviewSettingsOf, effectiveJudgmentOf } from './growth.js';
import { presentRelevantGrowth } from './growthloop.js';
import { presentGrowthReview, scheduleReview, isOfferEvent, isIntegrationOffer, localDayOf } from './growthreview.js';
import { scheduleIntegration } from './integration.js';
import { visibleMetaOf } from './visibleview.js';

const LINE_MAX = 100;
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const p = Object.getPrototypeOf(value); return p === Object.prototype || p === null; } catch { return false; }
};
/** 单行化 + 截断：正文里的换行折成空格，避免拆开列表/伪造标题；与 l2restpresent.clip 同口径。 */
const clip = (text, max = LINE_MAX) => {
  const flat = String(text).replace(/\r\n|\r|\n/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const WILL_KIND_LABEL = Object.freeze({ intention: '意愿', interest: '兴趣', plan: '计划' });
const WILL_STATUS_LABEL = Object.freeze({
  open: '还愿意', suspended: '先搁着', proposed: '打算着', active: '在做了', 'pending-reconfirm': '到期了，待重新确认',
});
const WILL_MAX_ITEMS = 12;

/**
 * will.willState → 「我还放在心上的意愿、兴趣和计划」：只列未结束的条目（含到期 pending-reconfirm）；
 * 正文取创建事件 body（经单行化截断）；options.now 合法时按 now 判计划逾期（不读时钟）。
 */
export function presentWill(visible, options = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const now = isPlainObject(options) && options.now !== undefined ? options.now : null;
    // T-105：共享账本视图带派生索引时，只对 will 相关事件（她的 will 类型）做状态归约、byId 直接复用索引首条表，
    // 避免每轮 O(N) 扫全量 / 建全量 Map；输出与原口径逐字一致。
    const meta = visibleMetaOf(visible);
    const ix = meta !== null && meta.index && Array.isArray(meta.index.willEvents) ? meta.index : null;
    const stateOpts = now === null ? {} : { now };
    if (ix) {
      // P4-D：生产索引的 willEvents 只含 will 类型；一次尝试的「当时可见表达」和后续反馈在 utterance/self/judgment 等事件里。
      // 把同一份可见事件表与索引首条 id 表交给 willState 查，不再因为只喂 willEvents 丢掉尝试与反馈。
      stateOpts.allEvents = Array.isArray(ix.events) ? ix.events : visible;
      if (ix.byId instanceof Map) stateOpts.byId = ix.byId;
    }
    const state = willState(ix ? ix.willEvents : visible, stateOpts);
    const items = openWills(state);
    if (!Array.isArray(items) || items.length === 0) return '';
    let byId = ix ? ix.byId : null;
    if (!byId) {
      byId = new Map();
      for (const event of visible) {
        if (isPlainObject(event) && typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
      }
    }
    const lines = [];
    const detailsById = state && state.detailsById instanceof Map ? state.detailsById : null;
    for (const item of items.slice(-WILL_MAX_ITEMS)) {
      const source = byId.get(item.id);
      if (!source || typeof source.body !== 'string') continue;
      const text = source.body.replace(/\r\n|\r|\n/g, ' ').trim();
      if (text === '') continue;
      const detail = detailsById ? detailsById.get(item.id) : null;
      const revision = detail && detail.revision && detail.revision.id !== item.id && typeof detail.revision.body === 'string' ? detail.revision.body.replace(/\r\n|\r|\n/g, ' ').trim() : '';
      const progress = detail && detail.progress && typeof detail.progress.body === 'string' ? detail.progress.body.replace(/\r\n|\r|\n/g, ' ').trim() : '';
      const extra = [];
      if (revision !== '' && revision !== text) extra.push(`现在：「${clip(revision)}」（${dateOf(detail.revision.ts)}）`);
      if (progress !== '') {
        const current = isCurrentPlanProgress(detail.revision, detail.progress);
        extra.push(`${current ? '' : '改前'}进度：「${clip(progress)}」（${dateOf(detail.progress.ts)}）`);
      }
      // P4-D：只把「本人指回目标 + 那次可见表达」的更新当作一次尝试来展示；没有可见表达的旧进度仍按旧口径，不冒充尝试。
      const attempts = detail && Array.isArray(detail.attempts) ? detail.attempts.filter((a) => a && Array.isArray(a.expressions) && a.expressions.length > 0) : [];
      if (attempts.length > 0) {
        const shown = attempts.slice(-3);
        if (attempts.length > shown.length) extra.push(`还有 ${attempts.length - shown.length} 次更早的尝试，原文留在账本`);
        for (const a of shown) {
          const ev = a.event;
          if (!ev || typeof ev.body !== 'string') continue;
          const seen = [];
          for (const eid of a.expressions) {
            const src = byId.get(eid);
            if (src && typeof src.body === 'string' && src.body.trim() !== '') seen.push(`「${clip(src.body)}」（${dateOf(src.ts)}，${eid}）`);
            else seen.push(`（${eid}）`);
          }
          const fb = Array.isArray(a.feedback) && a.feedback.length > 0 ? a.feedback[a.feedback.length - 1] : null;
          const tail = fb && typeof fb.body === 'string' && fb.body.trim() !== ''
            ? `后来：「${clip(fb.body)}」（${dateOf(fb.ts)}，${fb.id}）`
            : '反馈未知';
          extra.push(`一次尝试：「${clip(ev.body)}」（${dateOf(ev.ts)}，${ev.id}）；当时可见：${seen.join('、')}；${tail}`);
        }
      }
      const suffix = extra.length > 0 ? `；${extra.join('；')}` : '';
      const kindLabel = Object.prototype.hasOwnProperty.call(WILL_KIND_LABEL, item.kind) ? WILL_KIND_LABEL[item.kind] : item.kind;
      const statusLabel = Object.prototype.hasOwnProperty.call(WILL_STATUS_LABEL, item.status) ? WILL_STATUS_LABEL[item.status] : item.status;
      lines.push(`- ${kindLabel}·${statusLabel}：「${clip(text)}」（${dateOf(source.ts)}，${item.id}）${suffix}`);
    }
    if (lines.length === 0) return '';
    return ['## 我还放在心上的意愿、兴趣和计划', ...lines].join('\n');
  } catch { return ''; }
}

const HAZARD_MAX_ITEMS = 8;
const HAZARD_LABEL = Object.freeze({
  'owner-old-text': '主人的旧文本', 'diagnosis-term': '诊断术语', 'peer-ai': '同类的自我陈述', 'namesake-bio': '同名者的传记',
  'being-discussed': '被讨论', empathy: '共情类内容', relayed: '转述', 'aggregate-drift': '聚合漂移',
});
const HOP_ID_MAX = 48;
const HOP_PERSON_MAX = 32;

/**
 * hazards.hazardsOf + provenanceChain → 「打过高危标记的话」：只列 visible 里自己带着 `hazard:<id>` 标签的事件
 * （本模块不做文本检测、不猜类别）；每条列出类别、事件 id/日期，以及沿 visible 内 refs 回溯的出处链
 * （speaker / personId / seq；链只含来源元数据，不把任何外部正文拼进提示词）。
 */
export function presentHazards(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const flagged = [];
    for (const event of visible) {
      if (!isPlainObject(event) || typeof event.id !== 'string' || event.id === '') continue;
      const ids = hazardsOf(event);
      if (ids.length === 0) continue;
      flagged.push({ event, ids });
    }
    if (flagged.length === 0) return '';
    const lines = [];
    for (const { event, ids } of flagged.slice(-HAZARD_MAX_ITEMS)) {
      const labels = ids.map((id) => `${Object.prototype.hasOwnProperty.call(HAZARD_LABEL, id) ? HAZARD_LABEL[id] : id}（${id}）`);
      const chain = provenanceChain(visible, event.id).chain;
      const hops = chain.map((node) => {
        const person = typeof node.personId === 'string' && node.personId !== '' ? `/${clip(node.personId, HOP_PERSON_MAX)}` : '';
        return `${node.speaker}${person}@${node.seq}`;
      });
      const origin = hops.length > 0 ? hops.join(' ← ') : '出处不明';
      lines.push(`- 高危：${labels.join('、')}；登记在「${clip(event.id, HOP_ID_MAX)}」（${dateOf(event.ts)}）；出处链：${origin}`);
    }
    if (lines.length === 0) return '';
    return ['## 打过高危标记的话', ...lines].join('\n');
  } catch { return ''; }
}

const HOT_MAX_ITEMS = 4;
const HOT_ENTITY_MAX = 48;

/**
 * hot 记录（plugin/index.js appendHotRecords 写的：type think / action think / source system / tags 含 hot-entity 与 hot-entity:<实体>）
 * → 「入站消息里提到的熟名字」：只列 reader 可见的 hot 记录里最近 4 条；每条给实体名、时间、记录 id，
 * 以及 refs 里除入站消息之外的相关旧事 id（只给线索，不把旧事正文拼进来）。没有记录回 ''；不改入参、不读时钟。
 */
export function presentHot(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const found = [];
    for (const event of visible) {
      if (!isPlainObject(event) || event.type !== 'think' || event.action !== 'think') continue;
      if (!(isPlainObject(event.source) && event.source.kind === 'system')) continue;
      const tags = event.tags;
      if (!Array.isArray(tags) || !tags.includes('hot-entity')) continue;
      let entity = null;
      for (const tag of tags) {
        if (typeof tag === 'string' && tag.startsWith('hot-entity:')) { entity = tag.slice('hot-entity:'.length); break; }
      }
      if (typeof entity !== 'string' || entity.trim() === '') continue;
      const seq = Number.isInteger(event.seq) ? event.seq : 0;
      found.push({ event, entity, seq });
    }
    if (found.length === 0) return '';
    found.sort((a, b) => b.seq - a.seq);
    const lines = [];
    for (const { event, entity } of found.slice(0, HOT_MAX_ITEMS)) {
      const refs = Array.isArray(event.refs) ? event.refs.filter((r) => typeof r === 'string' && r !== '') : [];
      const related = refs.slice(1).map((id) => clip(id, HOP_ID_MAX));
      const tail = related.length > 0 ? `；想起的相关旧事：${related.join('、')}` : '';
      lines.push(`- 刚才的话里提到「${clip(entity, HOT_ENTITY_MAX)}」（${dateOf(event.ts)}，${clip(typeof event.id === 'string' ? event.id : '', HOP_ID_MAX)}）${tail}`);
    }
    if (lines.length === 0) return '';
    return ['## 入站消息里提到的熟名字', ...lines].join('\n');
  } catch { return ''; }
}

const IMPRESSION_MAX_ITEMS = 12;
/**
 * impressions.impressions → 「我对人的印象」：只列还没改口的当前印象（最新在前，有上限），
 * 称呼用 visible 里最近见到的群名片/昵称，其次别名表，再不行用人物 id 兜底；正文单行化截断。
 */
export function presentImpressions(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const active = impressions(visible).items.filter((it) => it.status === 'stated');
    if (active.length === 0) return '';
    const named = personNames(visible);
    const names = named.ok ? named.names : null;
    let aliases = {};
    try { aliases = aliasTable(visible).aliases; } catch { aliases = {}; }
    const aliasOf = (subject) => {
      try {
        for (const key of Object.keys(aliases)) if (aliases[key] === subject && key.trim() !== '') return key;
      } catch { /* 用 id 兜底 */ }
      return subject;
    };
    const labelOf = (subject) => {
      try {
        if (names !== null && typeof names[subject] === 'string' && names[subject].trim() !== '') return names[subject];
      } catch { /* 用别名兜底 */ }
      return aliasOf(subject);
    };
    const lines = [];
    for (const it of active.slice(-IMPRESSION_MAX_ITEMS).reverse()) {
      lines.push(`- 对「${clip(labelOf(it.subject), 32)}」：${clip(it.body)}（${dateOf(it.ts)}，${clip(it.id, HOP_ID_MAX)}）`);
    }
    if (lines.length === 0) return '';
    return ['## 我对人的印象', ...lines].join('\n');
  } catch { return ''; }
}

const SELF_MAX_ITEMS = 6;
const BOUNDARY_MAX_ITEMS = 4;
/**
 * selfpage.selfStatements / boundaries → 「我说过的自己」：只列还没被改口的自述（最新在前，有上限），
 * 以及她明确说不接的事（refusal）；正文单行化截断。没有数据回 ''。
 */
export function presentSelf(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const { statements } = selfStatements(visible);
    const active = statements.filter((s) => s.status !== 'revised' && s.status !== 'refuted');
    const edge = boundaries(visible).items.filter((b) => b.status !== 'revised' && b.status !== 'refuted');
    const lines = [];
    for (const s of active.slice(-SELF_MAX_ITEMS).reverse()) {
      if (typeof s.body !== 'string' || s.body.trim() === '') continue;
      lines.push(`- 我说过：${clip(s.body)}（${dateOf(s.ts)}，${clip(s.id, HOP_ID_MAX)}）`);
    }
    for (const b of edge.slice(-BOUNDARY_MAX_ITEMS).reverse()) {
      if (typeof b.body !== 'string' || b.body.trim() === '') continue;
      lines.push(`- 我不接的：${clip(b.body)}（${dateOf(b.ts)}，${clip(b.id, HOP_ID_MAX)}）`);
    }
    if (lines.length === 0) return '';
    return ['## 我说过的自己', ...lines].join('\n');
  } catch { return ''; }
}

const GROWTH_MAX_ITEMS = 4;
const VERDICT_LABEL = Object.freeze({ confirmed: '确认', refined: '修正', refuted: '推翻' });
/**
 * growth.growthTrajectories → 「我的成长轨迹」：只列已经连上行动/后果/修订的判断（最新在前，有上限），
 * 每条带判断原文、它连上的行动/后果/修订原文（单行截断），以及判断落盘的依据/反证/不确定（evidence_refs /
 * counterevidence_refs / uncertainty 的真实读取路径）。修订带 verdict（确认/修正/推翻）；旧式修订如实标旧式，不编结论。
 */
export function presentGrowth(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const { items } = growthTrajectories(visible);
    if (!Array.isArray(items) || items.length === 0) return '';
    const byId = new Map();
    for (const event of visible) {
      if (isPlainObject(event) && typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
    }
    const bodyOf = (id) => {
      const e = byId.get(id);
      // B3/F2：旧/坏数据里 evidence_refs / counterevidence_refs 指向 offer 时，读侧必须忽略（不把 offer 正文当依据）。
      if (e && isOfferEvent(e)) return '';
      return e && typeof e.body === 'string' && e.body.trim() !== '' ? clip(e.body) : '';
    };
    const o = isPlainObject(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : Date.now();
    const rs = reviewSettingsOf(o.settings);
    // B6 排序：冲突 → 待补后果 → 到期回看 → 最近活跃；faded 不进自动提示；同档按已提醒次数少者优先（轮转），再按新者优先。
    const offerCountOf = (judgmentId) => {
      let n = 0;
      for (const e of visible) {
        if (!isPlainObject(e) || e.type !== 'growth-review-offer' || isIntegrationOffer(e)) continue;
        const refs = Array.isArray(e.refs) ? e.refs : [];
        if (refs.includes(judgmentId)) n += 1;
      }
      return n;
    };
    // B4 跨节协调：同一轮若复盘卡会展示某些 judgment（优先级更高的入口），成长轨迹让位，避免同一 judgment 两节重复占位。
    // 与 growth-nudge 用同一 scheduleReview 口径（same events / settings / now / timeZone），预算放不下的仍留在轨迹里（B6 不被挤出）。
    // 另外：当日已经写过 offer 的 judgment 也算「已上卡」——这样不管两节谁先被求值（先 growth 还是先 growth-nudge）都不重复。
    const onReviewCard = new Set();
    try {
      const card = scheduleReview(visible, o.settings, { nowMs, timeZone: o.timeZone });
      for (const offer of Array.isArray(card.offers) ? card.offers : []) {
        for (const ref of Array.isArray(offer.refs) ? offer.refs : []) if (typeof ref === 'string') onReviewCard.add(ref);
      }
      const tz = typeof o.timeZone === 'string' && o.timeZone !== '' ? o.timeZone : 'Asia/Shanghai';
      const today = localDayOf(nowMs, tz);
      for (const e of visible) {
        if (!isOfferEvent(e) || isIntegrationOffer(e)) continue;
        const t = Date.parse(typeof e.ts === 'string' ? e.ts : '');
        if (!Number.isFinite(t) || localDayOf(t, tz) !== today) continue;
        for (const ref of Array.isArray(e.refs) ? e.refs : []) if (typeof ref === 'string') onReviewCard.add(ref);
      }
    } catch { /* 协调失败不阻断成长轨迹 */ }
    const lines = [];
    const ordered = [];
    for (const t of items) {
      const linked = t.actions.length + t.outcomes.length + t.revisions.length;
      if (linked === 0) continue;
      if (onReviewCard.has(t.judgment.id)) continue; // 当轮已由复盘卡占位 → 轨迹让位（不重复）
      const j = byId.get(t.judgment.id);
      const jBody = bodyOf(t.judgment.id);
      if (jBody === '') continue;
      if (isFaded(visible, t.judgment.id, { nowMs, fadeDays: rs.fadeDays })) continue; // B6：淡出的不进成长轨迹自动提示
      let priority = 3; // 最近活跃
      if (inUnresolvedContradiction(visible, t.judgment.id)) priority = 0; // 冲突
      else if (t.pending === true && t.actions.length > 0) priority = 1; // 待补后果
      else {
        const review = latestReviewOf(visible, t.judgment.id);
        const jTs = j && typeof j.ts === 'string' ? Date.parse(j.ts) : NaN;
        const anchor = review !== null && typeof review.ts === 'string' ? Date.parse(review.ts) : jTs;
        if (Number.isFinite(anchor) && nowMs - anchor >= rs.afterDays * 86400000) priority = 2; // 到期回看
      }
      ordered.push({ t, j, jBody, priority, offers: offerCountOf(t.judgment.id), seq: Number.isFinite(t.judgment.seq) ? t.judgment.seq : 0 });
    }
    ordered.sort((a, b) => (a.priority - b.priority) || (a.offers - b.offers) || (b.seq - a.seq));
    for (const entry of ordered) {
      if (lines.length >= GROWTH_MAX_ITEMS) break;
      const t = entry.t;
      const j = entry.j;
      const jBody = entry.jBody;
      const parts = [`判断：「${jBody}」（${dateOf(j && j.ts)}，${clip(t.judgment.id, HOP_ID_MAX)}）`];
      // A1：证据/反证/不确定由 perch:growth 条目消费（真实读取路径），直接读判断事件自己的落盘字段与 tag。
      // P3：最近规范修订自带的 evidence_refs / counterevidence_refs 单列为「新依据 / 新反证」，不混进原判断的「依据 / 反证」。
      const eff = effectiveJudgmentOf(visible, t.judgment.id);
      // P5-B：存在有效范围时显示（最近规范修订的 scope 覆盖原判断）；没有 scope 时不加字段，旧输出不变。
      if (eff && typeof eff.effectiveScope === 'string' && eff.effectiveScope !== '') parts.push(`范围：${clip(eff.effectiveScope)}`);
      const revEvidence = (Array.isArray(eff && eff.revision_evidence_refs) ? eff.revision_evidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const revCounter = (Array.isArray(eff && eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const hasRev = revEvidence.length > 0 || revCounter.length > 0;
      const evidence = (Array.isArray(j && j.evidence_refs) ? j.evidence_refs : []).map(bodyOf).filter((x) => x !== '');
      const counter = (Array.isArray(j && j.counterevidence_refs) ? j.counterevidence_refs : []).map(bodyOf).filter((x) => x !== '');
      if (evidence.length > 0) parts.push(`${hasRev ? '原依据' : '依据'}：${evidence.map((x) => `「${x}」`).join('、')}`);
      if (counter.length > 0) parts.push(`${hasRev ? '原反证' : '反证'}：${counter.map((x) => `「${x}」`).join('、')}`);
      if (revEvidence.length > 0) parts.push(`新依据：${revEvidence.map((x) => `「${x}」`).join('、')}`);
      if (revCounter.length > 0) parts.push(`新反证：${revCounter.map((x) => `「${x}」`).join('、')}`);
      const tags = Array.isArray(j && j.tags) ? j.tags : [];
      const uncertaintyTag = tags.find((t) => typeof t === 'string' && t.startsWith('uncertainty:'));
      if (uncertaintyTag) { const u = uncertaintyTag.slice('uncertainty:'.length); if (u.trim() !== '') parts.push(`不确定：${u}`); }
      const label = (list, name) => {
        const texts = list.map((x) => bodyOf(x.id)).filter((x) => x !== '');
        if (texts.length > 0) parts.push(`${name}：${texts.map((x) => `「${x}」`).join('；')}`);
      };
      label(t.actions, '做过');
      label(t.outcomes, '后来');
      const revTexts = t.revisions.map((r) => {
        const b = bodyOf(r.id);
        if (b === '') return null;
        return typeof r.verdict === 'string' && VERDICT_LABEL[r.verdict] ? `「${b}」（${VERDICT_LABEL[r.verdict]}）` : `「${b}」（旧式修订）`;
      }).filter((x) => x !== null);
      if (revTexts.length > 0) parts.push(`改过：${revTexts.join('；')}`);
      if (parts.length === 1) continue;
      lines.push(`- ${parts.join('；')}`);
    }
    if (lines.length === 0) return '';
    return ['## 我的成长轨迹', ...lines].join('\n');
  } catch { return ''; }
}

/**
 * C：经验整合与关系性 → 「## 经验与关系回看」（perch:integration，order 134）。
 * 数组路径的文本版（与 indexed 版同一 scheduleIntegration 口径）；关闭/无候选回 ''。
 */
export function presentIntegration(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const o = isPlainObject(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : (Number.isFinite(o.nowMs) ? o.nowMs : Date.now());
    return scheduleIntegration(visible, o.settings, { nowMs, timeZone: o.timeZone }).text;
  } catch { return ''; }
}

/** 真正接进运行时（plugin/index.js registerL2RestPrompt）的挂账接线 dynamic context：一节一模块，只读派生。 */
export const L2_WIRE_SECTIONS = Object.freeze([
  Object.freeze({ id: 'will', name: 'perch:will', order: 126, present: presentWill }),
  Object.freeze({ id: 'hazards', name: 'perch:hazards', order: 127, present: presentHazards }),
  Object.freeze({ id: 'hot', name: 'perch:hot', order: 128, present: presentHot }),
  Object.freeze({ id: 'impressions', name: 'perch:impressions', order: 129, present: presentImpressions }),
  Object.freeze({ id: 'self', name: 'perch:self', order: 130, present: presentSelf }),
  Object.freeze({ id: 'growth', name: 'perch:growth', order: 131, present: presentGrowth }),
  Object.freeze({ id: 'growth-nudge', name: 'perch:growth-nudge', order: 132, present: presentGrowthReview }),
  Object.freeze({ id: 'growth-relevant', name: 'perch:growth-relevant', order: 133, present: presentRelevantGrowth }),
  Object.freeze({ id: 'integration', name: 'perch:integration', order: 134, present: presentIntegration }),
]);
