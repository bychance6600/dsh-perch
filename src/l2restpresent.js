/**
 * 第 2 层 · L2 余下心智模块的只读呈现适配层（core-240 · wire/l2rest）。
 * - 只读派生：不改入参、不写账本、不读时钟、不触模型、不出分；坏输入一律 ''。
 * - 词表适配（lead 裁决，不改 writeNote 的 STANCES、不改 material/absorb 常量）：
 *   writeNote 的 `stance:adopt` → `stance:adopted`；`stance:hold` / `stance:doubt` → `stance:held-with-doubt`；
 *   `stance:reject` → `stance:rejected`；`stance:withdraw` → `stance:withdrawn`；pending 在 writeNote 侧没有来源，不硬造。
 *   适配只作用在事件标签的拷贝视图上，账本原文与 material/absorb 常量都不动。
 * - 每个 present* 只吃已经按可信 reader 过滤过的 visible 事件；没有真实数据就回 ''，不造数据。
 */
import { classifyClaim, narrativeDiversity } from './claims.js';
import { effectiveJudgmentOf, isFaded, reviewSettingsOf } from './growth.js';
import { absorptionState, canBeAbsorbed, ADOPT_TAG } from './absorb.js';
import { materialStatus, judgmentProblems, MATERIAL_STATUSES } from './material.js';
import { activeKnowledge } from './knowledge.js';
import { narrativeReviewState, reviewChecklist } from './narrative.js';
import { relationAudit } from './relation.js';
import { envelopeView } from './continuity.js';
import { visibleMetaOf, indexedEnvelopeText } from './visibleview.js';

const STANCE_PREFIX = 'stance:';
/** writeNote 词表 → material/absorb 词表（单向适配；已是 material 词表的标签原样保留）。 */
export const STANCE_ADAPTER = Object.freeze({
  adopt: 'adopted',
  hold: 'held-with-doubt',
  doubt: 'held-with-doubt',
  reject: 'rejected',
  withdraw: 'withdrawn',
});

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
};

/** 单个事件的标签适配拷贝：只换 `stance:<只有 writeNote 词表才有的值>`；不改入参；读不动原样返回。 */
export function adaptStanceEvent(event) {
  try {
    if (!isPlainObject(event)) return event;
    const tags = event.tags;
    if (!Array.isArray(tags)) return event;
    let changed = false;
    const mapped = [];
    for (let i = 0; i < tags.length; i += 1) {
      const tag = tags[i];
      if (typeof tag === 'string' && tag.startsWith(STANCE_PREFIX)) {
        const raw = tag.slice(STANCE_PREFIX.length);
        const to = MATERIAL_STATUSES.includes(raw) ? raw : STANCE_ADAPTER[raw];
        if (typeof to === 'string' && to !== raw) { mapped.push(STANCE_PREFIX + to); changed = true; continue; }
      }
      mapped.push(tag);
    }
    if (!changed) return event;
    return { ...event, tags: mapped };
  } catch { return event; }
}

/** 批量适配成新数组（元素没变则保持原引用）；非数组原样返回。 */
export function adaptStanceEvents(events) {
  try {
    if (!Array.isArray(events)) return events;
    return events.map((event) => adaptStanceEvent(event));
  } catch { return events; }
}

/** material.materialStatus 的适配读法：writeNote 的 judgment 标签按 STANCE_ADAPTER 读成 material 词表状态。 */
export function adaptedMaterialStatus(event) {
  return materialStatus(adaptStanceEvent(event));
}

/** material.judgmentProblems 的适配读法：按适配后的标签校验 judgment。 */
export function adaptedJudgmentProblems(event) {
  return judgmentProblems(adaptStanceEvent(event));
}

/** absorb.absorptionState 的适配读法：先适配整账本标签，再按 absorb 原口径判吸收。 */
export function adaptedAbsorptionState(events, materialId) {
  return absorptionState(adaptStanceEvents(events), materialId);
}

const LINE_MAX = 100;
const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
/** 单行化 + 截断：外部正文里的 \r / \n / \r\n 折成一个空格，免得正文自带换行/Markdown 标题把「- 「…」」列表结构拆开（也是提示注入的多行面）。 */
const clip = (text, max = LINE_MAX) => {
  const flat = text.replace(/\r\n|\r|\n/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** 感知事件（host-see/look/notice/notice:*）：她读文件、搜网页、看视频的感知记录，不是「我知道的事」或别人说的话。 */
const isPerceptionEvent = (event) => {
  try {
    const tags = event && event.tags;
    if (!Array.isArray(tags)) return false;
    return tags.some((t) => t === 'host-see' || t === 'look' || t === 'notice' || (typeof t === 'string' && t.startsWith('notice:')));
  } catch { return false; }
};
const tagsOf = (event) => {
  try { return event && Array.isArray(event.tags) ? event.tags : []; } catch { return []; }
};

/**
 * 引用一条事件的正文：一律经既有注入信封（他人/世界的指令降级为历史摘录、被取代加「已更正」）。
 * core-243 加固：不再回落 event.body。信封抛错 / 非成功 / 空正文 / 事件没有可用的数字 seq → 一律 ''（坏输入一律 ''），
 * 调用方跳过该条；这样拿不到信封的外部指令永远不会以未降级的原文进入提示词。
 */
function quoteOf(visible, event) {
  try {
    if (!isPlainObject(event)) return '';
    const seq = event.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) return '';
    // T-105：共享账本视图带有派生索引时，envelope 命中/更正判定的 O(1) 索引读（与原 envelopeView 同口径）。
    const meta = visibleMetaOf(visible);
    if (meta !== null && meta.index) {
      const text = indexedEnvelopeText(meta.index, event);
      return text === null ? '' : text;
    }
    const view = envelopeView(visible, { seq });
    if (!view || view.ok !== true) return '';
    const env = view.envelope;
    if (!isPlainObject(env) || typeof env.text !== 'string' || env.text === '') return '';
    return env.text;
  } catch { return ''; }
}

function firstBySeq(visible) {
  const byId = new Map();
  for (const event of visible) {
    if (isPlainObject(event) && typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
  }
  return byId;
}

/** 把依据/反证 id 解析成可见原文（跳过缺失/offer/拿不到信封的）；presentMaterial 的「原依据/新依据」复用。永不抛。 */
function evidenceQuotes(visible, byId, ids) {
  try {
    return (Array.isArray(ids) ? ids : []).map((id) => byId.get(id))
      .filter((e) => isPlainObject(e) && e.type !== 'growth-review-offer')
      .map((e) => quoteOf(visible, e)).filter((t) => t !== '');
  } catch { return []; }
}

const KNOWLEDGE_MAX_ITEMS = 5;

/** knowledge.activeKnowledge → 「我知道的事」：只列没被 superseded 的事实，最新在前，有上限。 */
export function presentKnowledge(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const clean = visible.filter((event) => !isPerceptionEvent(event));
    const hasTaggedKnowledge = clean.some((event) => tagsOf(event).includes('knowledge'));
    // 账本里有明确登记的知识（如世界书条目）时，只从这些知识条目里挑，不让日常聊天、刷到的视频和工具输出把名额挤满。
    const pool = hasTaggedKnowledge
      ? clean.filter((event) => {
        const tags = tagsOf(event);
        return tags.includes('knowledge') || tags.includes('superseded');
      })
      : clean;
    const facts = activeKnowledge(pool);
    if (!Array.isArray(facts) || facts.length === 0) return '';
    const byId = firstBySeq(visible);
    const lines = [];
    for (const fact of facts.slice(-KNOWLEDGE_MAX_ITEMS).reverse()) {
      const event = byId.get(fact.id);
      // 找不到可见事件 / 拿不到信封 → 跳过；不回落到 fact.body（那会绕过同一套信封降级）。
      if (!event) continue;
      const text = quoteOf(visible, event);
      if (text === '') continue;
      lines.push(`- 「${clip(text)}」（${dateOf(fact.ts)}）`);
    }
    if (lines.length === 0) return '';
    return ['## 我知道的事', ...lines].join('\n');
  } catch { return ''; }
}

const CLAIMS_MAX_ITEMS = 6;
const CLAIM_KIND_LABEL = Object.freeze({
  state: '字面上说的是当下的状态',
  trait: '字面上说的是自己的性子',
  narrative: '字面上说的是自己一贯如何',
});

/** claims.classifyClaim → 「别人话里的说法」：只按保守词面标类别，不判真伪；只读非 her 来源的可见事件。 */
export function presentClaims(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const lines = [];
    for (let i = visible.length - 1; i >= 0 && lines.length < CLAIMS_MAX_ITEMS; i -= 1) {
      const event = visible[i];
      if (!isPlainObject(event) || typeof event.body !== 'string' || event.body.trim() === '') continue;
      if (isPerceptionEvent(event)) continue;
      const kindOfSource = event.source && typeof event.source === 'object' ? event.source.kind : undefined;
      if (!['owner', 'other', 'world', 'system'].includes(kindOfSource)) continue;
      const { kind } = classifyClaim(event.body);
      if (kind === null || !Object.prototype.hasOwnProperty.call(CLAIM_KIND_LABEL, kind)) continue;
      const text = quoteOf(visible, event);
      if (text === '') continue;
      lines.push(`- 「${clip(text)}」（${dateOf(event.ts)}；${CLAIM_KIND_LABEL[kind]}）`);
    }
    if (lines.length === 0) return '';
    return ['## 别人话里的说法', ...lines].join('\n');
  } catch { return ''; }
}

const MATERIAL_MAX_CORE = 6;
const MATERIAL_MAX_OTHER = 2;
const MATERIAL_STATUS_LABEL = Object.freeze({
  pending: '还没定',
  adopted: '采纳了',
  'held-with-doubt': '先存疑',
  rejected: '没接受',
  withdrawn: '收回了',
});
const CORE_MATERIAL_STATUS = new Set(['adopted', 'held-with-doubt']);

/**
 * material（词表适配后）→ 「我对别人话的判断」：只列合规的 her judgment（带 refs + 恰一个合法 stance）。
 * 先保认下/存疑的立场（最多 6 条最新），再补没接受/收回（最多 2 条），避免日常否掉的碎话把核心价值挤掉。
 */
export function presentMaterial(visible, opts = {}) {
  try {
    if (!Array.isArray(visible)) return '';
    const o = isPlainObject(opts) ? opts : {};
    const nowMs = Number.isFinite(o.now) ? o.now : Date.now();
    const fadeDays = reviewSettingsOf(o.settings).fadeDays;
    // T-105：共享账本视图带派生索引时，现行性与淡出判定走索引的 O(1) 读（与 effectiveJudgmentOf / isFaded 同口径）。
    const meta = visibleMetaOf(visible);
    const ix = meta !== null && meta.index ? meta.index : null;
    const coreNew = [];
    const coreLegacy = [];
    const other = [];
    for (let i = visible.length - 1; i >= 0; i -= 1) {
      if (coreNew.length >= MATERIAL_MAX_CORE && other.length >= MATERIAL_MAX_OTHER) break;
      const event = visible[i];
      if (!isPlainObject(event) || event.type !== 'judgment') continue;
      if (!(event.source && typeof event.source === 'object' && event.source.kind === 'her')) continue;
      // B2：refuted 不再作为现行判断进入默认提示；refined 用修订后的现行表述。
      const eff = ix ? ix.effectiveJudgmentOf(event.id) : effectiveJudgmentOf(visible, event.id);
      if (eff !== null && eff.current === false) continue;
      // B6：淡出的旧判断不进「我对别人话的判断」自动提示（账本不删、perch_recall 仍可查）。
      if (ix ? ix.isFaded(event.id, { nowMs, fadeDays }) : isFaded(visible, event.id, { nowMs, fadeDays })) continue;
      const adapted = adaptStanceEvent(event);
      const status = materialStatus(adapted);
      if (status === null) continue;
      // 她自己认下的价值判断常常不引用某条来源（refs 为空）；这类也是她的立场，不能因缺 refs 就静默丢掉。
      // 其余不合规（model-judgment 缺版本等）仍按 judgmentProblems 跳过。
      if (judgmentProblems(adapted).some((why) => why !== 'judgment 缺输入 refs')) continue;
      const isCore = CORE_MATERIAL_STATUS.has(status);
      const isLegacyReview = Array.isArray(event.tags) && event.tags.some((t) => typeof t === 'string' && t.startsWith('legacy-review'));
      if (isCore) {
        if (coreNew.length + coreLegacy.length >= MATERIAL_MAX_CORE) continue;
      } else if (other.length >= MATERIAL_MAX_OTHER) continue;
      // P3：最近有效 refined 正文经 effectiveBody 生效（confirmed 后仍保留）；无 refined 时仍走 quoteOf 的注入信封（fail-closed）。
      let refinedText = '';
      try {
        if (eff !== null && typeof eff.effectiveBody === 'string'
          && (eff.verdict === 'refined' || eff.effectiveBody !== (eff.event && eff.event.body))) {
          refinedText = clip(eff.effectiveBody);
        }
      } catch { refinedText = ''; }
      const text = refinedText !== '' ? refinedText : quoteOf(visible, event);
      if (text === '') continue;
      // P3：最近规范修订带了新依据/新反证时，明确分开原判断的「原依据/原反证」与修订的「新依据/新反证」；
      // 没有修订依据时不加任何后缀，旧输出逐字不变。
      let basisSuffix = '';
      try {
        const revEvIds = eff !== null && Array.isArray(eff.revision_evidence_refs) ? eff.revision_evidence_refs : [];
        const revCeIds = eff !== null && Array.isArray(eff.revision_counterevidence_refs) ? eff.revision_counterevidence_refs : [];
        if (revEvIds.length > 0 || revCeIds.length > 0) {
          const byId = firstBySeq(visible);
          const origEv = evidenceQuotes(visible, byId, event.evidence_refs);
          const origCe = evidenceQuotes(visible, byId, event.counterevidence_refs);
          const revEv = evidenceQuotes(visible, byId, revEvIds);
          const revCe = evidenceQuotes(visible, byId, revCeIds);
          const bits = [];
          if (origEv.length > 0) bits.push(`原依据：${origEv.map((x) => `「${clip(x)}」`).join('、')}`);
          if (origCe.length > 0) bits.push(`原反证：${origCe.map((x) => `「${clip(x)}」`).join('、')}`);
          if (revEv.length > 0) bits.push(`新依据：${revEv.map((x) => `「${clip(x)}」`).join('、')}`);
          if (revCe.length > 0) bits.push(`新反证：${revCe.map((x) => `「${clip(x)}」`).join('、')}`);
          if (bits.length > 0) basisSuffix = `；${bits.join('；')}`;
        }
      } catch { basisSuffix = ''; }
      // P5-B：存在有效范围时在现行判断行显示；没有 scope 时保持旧输出逐字不变。
      let scopePrefix = '';
      try {
        if (eff !== null && typeof eff.effectiveScope === 'string' && eff.effectiveScope.trim() !== '') scopePrefix = `范围：${clip(eff.effectiveScope)}；`;
      } catch { scopePrefix = ''; }
      const line = `- 「${clip(text)}」（${dateOf(event.ts)}；${scopePrefix}${MATERIAL_STATUS_LABEL[status]}${basisSuffix}）`;
      if (!isCore) other.push(line);
      else if (isLegacyReview) coreLegacy.push(line);
      else coreNew.push(line);
    }
    const core = [...coreNew, ...coreLegacy].slice(0, MATERIAL_MAX_CORE);
    const lines = [...core, ...other];
    if (lines.length === 0) return '';
    return ['## 我对别人话的判断', ...lines].join('\n');
  } catch { return ''; }
}

const ABSORB_MAX_CANDIDATES = 12;
const ABSORB_MAX_ITEMS = 4;

/**
 * absorb（词表适配后）→ 「曾经采纳过的别人的话」。
 * 语义（core-243 加固）：这一节是**历史采纳记录**，不是「她当前还认可」。底层 absorb.absorptionState 的既有契约
 * 只认最早的 adopted 证据（by），后续同一材料的 withdraw / reject 不会改变它的 absorbed 判定——本适配层不改底层契约，
 * 所以标题与行文如实写「曾经采纳 / 采纳的记录」，后续改判由 presentMaterial（「我对别人话的判断」）按时间列出。
 * 候选取法（core-243 另修）：只把「被 her 的 stance:adopted judgment 用 refs 指到的外部材料」当候选，
 * 尾部未采纳的外部观测/系统通知不占候选名额，不会把更早被采纳的材料挤出 ABSORB_MAX_CANDIDATES。
 */
export function presentAbsorbed(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const adapted = adaptStanceEvents(visible);
    const adoptedRefs = new Set();
    for (const event of adapted) {
      if (!isPlainObject(event) || event.type !== 'judgment') continue;
      const source = event.source;
      if (!(source && typeof source === 'object' && source.kind === 'her')) continue;
      const tags = event.tags;
      if (!Array.isArray(tags) || !tags.includes(ADOPT_TAG)) continue;
      const refs = event.refs;
      if (!Array.isArray(refs)) continue;
      for (const ref of refs) if (typeof ref === 'string' && ref !== '') adoptedRefs.add(ref);
    }
    if (adoptedRefs.size === 0) return '';
    const lines = [];
    const seen = new Set();
    let probes = 0;
    for (let i = visible.length - 1; i >= 0 && lines.length < ABSORB_MAX_ITEMS && probes < ABSORB_MAX_CANDIDATES; i -= 1) {
      const event = visible[i];
      if (!canBeAbsorbed(event) || seen.has(event.id) || !adoptedRefs.has(event.id)) continue;
      seen.add(event.id);
      probes += 1;
      const state = absorptionState(adapted, event.id); // 仍由底层 absorb 判「是否曾按规则被采纳、by 是谁」
      if (!state || state.status !== 'absorbed' || typeof state.by !== 'string') continue;
      const text = quoteOf(visible, event);
      if (text === '') continue;
      lines.push(`- 「${clip(text)}」（${dateOf(event.ts)}；采纳的记录：${state.by}）`);
    }
    if (lines.length === 0) return '';
    return ['## 曾经采纳过的别人的话（历史记录）', ...lines].join('\n');
  } catch { return ''; }
}

const NARRATIVE_MAX_FLAGGED = 6;

/** narrative.narrativeReviewState → 「回头看看说过的话」：只在到期（due）时出，附 reviewChecklist 与 claims.narrativeDiversity。 */
export function presentNarrative(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const state = narrativeReviewState(visible);
    if (!state || state.due !== true) return '';
    const lines = [`攒了 ${state.total} 条自我陈述，还没有回头复审过。`];
    if (Array.isArray(state.flagged) && state.flagged.length > 0) {
      const byId = firstBySeq(visible);
      lines.push('字面上像在讲自己的性子或一贯如何的：');
      let shown = 0;
      for (const id of state.flagged) {
        if (shown >= NARRATIVE_MAX_FLAGGED) break;
        const event = byId.get(id);
        if (!event || typeof event.body !== 'string' || event.body === '') continue;
        lines.push(`- 「${clip(event.body)}」（${dateOf(event.ts)}，${id}）`);
        shown += 1;
      }
    }
    const diversity = narrativeDiversity(visible);
    const count = Array.isArray(diversity.descriptions) ? diversity.descriptions.length : 0;
    if (count > 0) {
      lines.push(diversity.single
        ? `讲自己是什么样的人或一贯如何的说法有 ${count} 条，眼下只有这一种。`
        : `讲自己是什么样的人或一贯如何的说法有 ${count} 条，不止一种。`);
    }
    lines.push('可以想想：');
    for (const item of reviewChecklist()) lines.push(`- ${item}`);
    return ['## 回头看看说过的话', ...lines].join('\n');
  } catch { return ''; }
}

const RELATION_SIGNAL_LIMIT = 3;
const RELATION_ITEM_LIMIT = 4;
const RELATION_LABEL = Object.freeze({ scope: '范围', permit: '许可', survived: '扛过' });

/** relation.relationAudit → 「关系里的三样和手上的东西」：只列账本里真实带着对应标签的信号 / 未收尾的承诺与问题。 */
export function presentRelation(visible) {
  try {
    if (!Array.isArray(visible)) return '';
    const audit = relationAudit(visible);
    if (!audit) return '';
    const byId = firstBySeq(visible);
    const lines = [];
    for (const key of ['scope', 'permit', 'survived']) {
      const list = Array.isArray(audit[key]) ? audit[key] : [];
      for (const item of list.slice(-RELATION_SIGNAL_LIMIT).reverse()) {
        if (!item || typeof item.value !== 'string' || item.value === '') continue;
        const event = byId.get(item.id);
        lines.push(`- ${RELATION_LABEL[key]}：${clip(item.value)}（${dateOf(event ? event.ts : undefined)}，${item.id}）`);
      }
    }
    for (const [key, label] of [['promises', '答应过、还没收尾的'], ['questions', '问过、还没回音的']]) {
      const list = Array.isArray(audit[key]) ? audit[key] : [];
      for (const item of list.slice(-RELATION_ITEM_LIMIT).reverse()) {
        if (!item || typeof item.body !== 'string' || item.body === '') continue;
        lines.push(`- ${label}：「${clip(item.body)}」（${dateOf(item.ts)}，${item.id}）`);
      }
    }
    if (lines.length === 0) return '';
    const openItemsCount = ['promises', 'questions'].reduce((sum, key) => sum + (Array.isArray(audit[key]) ? audit[key].length : 0), 0);
    if (openItemsCount > 0) lines.push('- 还挂着的事想收尾，用 perch_remember 的 promise-fulfilled / promise-dropped / question-answered / question-dropped，refs 填上面的编号。');
    return ['## 关系里的三样和手上的东西', ...lines].join('\n');
  } catch { return ''; }
}

/** 真正接进运行时（plugin/index.js registerL2RestPrompt）的 dynamic context 清单：一节一模块，只读派生。 */
export const L2_REST_SECTIONS = Object.freeze([
  Object.freeze({ id: 'knowledge', name: 'perch:l2-knowledge', order: 120, present: presentKnowledge }),
  Object.freeze({ id: 'claims', name: 'perch:l2-claims', order: 121, present: presentClaims }),
  Object.freeze({ id: 'material', name: 'perch:l2-material', order: 122, present: presentMaterial }),
  Object.freeze({ id: 'absorb', name: 'perch:l2-absorb', order: 123, present: presentAbsorbed }),
  Object.freeze({ id: 'narrative', name: 'perch:l2-narrative', order: 124, present: presentNarrative }),
  Object.freeze({ id: 'relation', name: 'perch:l2-relation', order: 125, present: presentRelation }),
]);
