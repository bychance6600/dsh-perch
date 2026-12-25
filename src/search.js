/**
 * 第 2 层 · 翻旧事 · 检索流水线收口（core-084）。
 *
 * 级联（前层命中 ≥1 就不进后层，禁止混合打分）：
 * - 纯指代 → L3；
 * - 否则 L0 词面 → 否定过滤 → 内容去重 → 按 episode 聚合 → 可选 L1 重排；
 * - L0 空 → 标签查 → L2 图 → L4 换词查；
 * - 全空 → 空 results + abstained:true + reason:'no-match'，绝不补足 k 条。
 *
 * 纯函数：不读时钟、不碰 fs、不改入参；结果条目原样保留各层字段（不重写、不新增）。
 * 除 limit 非法抛 E_BAD_ARGUMENT 外永不抛。
 *
 * 接线（core-119，只调既有纯函数，不重写规则）：
 * - options.readScopes 是非空字符串数组时生效：所有分支在出口统一对 results 调
 *   acl.filterReadable（中间层照旧、不因 ACL 跳层；limit 先截断后过滤、不补）；
 *   过滤前非空、过滤后为空 → { results: [], abstained: true, reason: 'acl-filtered', ... }。
 * - options.withTaint === true 时输出额外带 tainted：最终 results 里仍 active 受污染
 *   （taint.taintState(events).active 含其 id）的 id，保序去重；只标不删。
 * - 两项都不生效 → 输出与旧行为一致（不新增字段）。
 */
import { parseQuery, filterNegated, labelMatches } from './query.js';
import { rankL0, EXACT_BONUS } from './recall.js';
import { rerankL1 } from './vector.js';
import { dedupeHits, aggregateByEpisode, episodeMap } from './episode.js';
import { resolveL2 } from './l2.js';
import { isDeixisOnly, resolveL3 } from './l3.js';
import { runL4 } from './l4.js';
import { fail } from './errors.js';
import { filterReadable } from './acl.js';
import { taintState } from './taint.js';
import { isDiary } from './capture.js';

const MAX = Number.MAX_SAFE_INTEGER;

/** Array.isArray 对撤销的 Proxy 会抛错，这里兜成 false。 */
const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };

const describeValue = (value) => { try { return String(value); } catch { return '（无法显示的值）'; } };

/** 兜底调用：阶段内部意外抛错按空结果处理（永不外抛）。 */
function safeCall(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

/**
 * readScopes 生效条件：非空且每个元素都是字符串的数组。生效时返回浅拷贝副本，
 * 否则（未提供 / 非数组 / 空数组 / 含非字符串 / 读取抛错）返回 null（视为未提供）。永不抛。
 */
function readReadScopes(value) {
  try {
    if (!Array.isArray(value)) return null;
    const { length } = value;
    if (!Number.isInteger(length) || length <= 0) return null;
    const out = [];
    for (let i = 0; i < length; i += 1) {
      const scope = value[i];
      if (typeof scope !== 'string') return null;
      out.push(scope);
    }
    return out;
  } catch { return null; }
}

/** 感知事件（H08，core-199）：带 host-see/look/notice/notice:* 标牌的 see 事件不参与普通检索。 */
export function isPerceptionEvent(e) {
  try {
    return e !== null && typeof e === 'object' && e.type === 'see' && Array.isArray(e.tags)
      && e.tags.some((t) => t === 'host-see' || t === 'look' || t === 'notice' || String(t).startsWith('notice:'));
  } catch { return false; }
}

/** 检索前排除：日记默认排除（includeDiary:true 保留），感知事件恒排除（core-199）；保序、不改入参、不抛；坏条目不进检索。 */
function scopeEvents(events, includeDiary) {
  if (!safeIsArray(events)) return events;
  const out = [];
  let length = 0; try { length = events.length; } catch { return out; }
  for (let i = 0; i < length; i += 1) {
    try {
      const event = events[i];
      if (includeDiary !== true && isDiary(event)) continue;
      if (event !== null && typeof event === 'object' && event.type === 'growth-review-offer') continue; // B3：系统提醒状态不进检索
      if (!isPerceptionEvent(event)) out.push(event);
    } catch { /* 坏条目不进检索 */ }
  }
  return out;
}

/** 读选项：options 非对象按全默认；limit 读取抛错 → E_BAD_ARGUMENT；其余读不出按缺省。 */
function readOptions(options) {
  const defaults = {
    limit: 10, embed: null, expand: null, aliases: null, readScopes: null, withTaint: false, includeDiary: false,
  };
  if (options === null || (typeof options !== 'object' && typeof options !== 'function')) return defaults;
  let rawLimit;
  try {
    rawLimit = options.limit;
  } catch (cause) {
    fail('E_BAD_ARGUMENT', `search：limit 读取失败：${describeValue(cause?.message ?? cause)}`);
  }
  const read = (key) => { try { return options[key]; } catch { return undefined; } };
  const embed = read('embed');
  const expand = read('expand');
  return {
    limit: rawLimit === undefined ? 10 : rawLimit,
    embed: typeof embed === 'function' ? embed : null,
    expand: typeof expand === 'function' ? expand : null,
    aliases: read('aliases'),
    readScopes: readReadScopes(read('readScopes')),
    withTaint: read('withTaint') === true,
    includeDiary: read('includeDiary') === true,
  };
}

/**
 * ACL 判定视图（core-119）：search 的 results 条目是 hit 投影，不带 audience，而
 * acl.filterReadable 读事件上的 audience / source_audiences。按 seq 优先、id 其次把每个 hit
 * 还原成 events 里的原事件（同 core-117 适配器口径），做成等长的轻量视图
 * { __hitIndex, audience | source_audiences }；还原不到就只带索引（无受众 → 不可读；
 * 不采信 hit 自身可能带的 audience / source_audiences，避免假 hit 绕过 ACL）。
 * 只用于判定，不改结果条目、不往结果里加字段。永不抛。
 */
function aclView(events, hits) {
  const bySeq = new Map();
  const byId = new Map();
  if (safeIsArray(events)) {
    let length = 0;
    try { length = events.length; } catch { length = 0; }
    for (let i = 0; i < length; i += 1) {
      try {
        const event = events[i];
        if (event === null || typeof event !== 'object') continue;
        const seq = event.seq;
        if (seq !== undefined && seq !== null && !bySeq.has(seq)) bySeq.set(seq, event);
        const id = event.id;
        if (typeof id === 'string' && !byId.has(id)) byId.set(id, event);
      } catch { /* 坏事件跳过 */ }
    }
  }
  const view = [];
  for (let i = 0; i < hits.length; i += 1) {
    let item = { __hitIndex: i };
    try {
      const hit = hits[i];
      let raw = null;
      if (hit !== null && hit !== undefined && (typeof hit === 'object' || typeof hit === 'function')) {
        const seq = hit.seq;
        const id = hit.id;
        if (seq !== undefined && seq !== null && bySeq.has(seq)) raw = bySeq.get(seq);
        else if (typeof id === 'string' && byId.has(id)) raw = byId.get(id);
      }
      if (raw !== null && raw !== undefined && (typeof raw === 'object' || typeof raw === 'function')) {
        const derived = raw.source_audiences;
        if (derived !== undefined && derived !== null) item.source_audiences = derived;
        else item.audience = raw.audience;
      }
    } catch { item = { __hitIndex: i }; }
    view.push(item);
  }
  return view;
}

/**
 * 精确桶锚点优先（M10 后续，iter3，聚合之后调用）：EXACT_BONUS 把「正文含整段 query」的命中抬到同一档——
 * 整段命中必含 query 的全部 bigram，纯词面分相同；rankL0 与 aggregateByEpisode 在桶内都只剩 ts↓、id↑。
 * 同一句常见短话命中几十条时，正文以整段 query 开头（锚点）的那条更像这句话本身的出处；只在正文中间顺带
 * 提及的同分句如果更新，会把它挤出 top limit。这里只把「无 episode 归属（episode === null）且 score ≥ EXACT_BONUS」
 * 的命中槽位取出来：规范化后以整段 query 开头的一档排前，其余排后；档内保持原序（ts↓ → id↑）。
 * 非 exact 命中、任何 episode 组（及其组内顺序）位置一律不动；分数、字段、条数不动；
 * rankL0 / aggregateByEpisode 的排序契约不动。永不抛。
 */
function exactAnchorOrder(hits, events, query) {
  try {
    if (!safeIsArray(hits) || hits.length < 2) return hits;
    const slots = [];
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      if (hit !== null && typeof hit === 'object' && typeof hit.score === 'number' && hit.score >= EXACT_BONUS && hit.episode === null) slots.push(i);
    }
    if (slots.length < 2) return hits;
    const norm = (text) => (typeof text === 'string' ? text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim() : '');
    const qNorm = norm(query);
    if (qNorm === '') return hits;
    const bySeq = new Map();
    const byId = new Map();
    if (safeIsArray(events)) {
      for (let i = 0; i < events.length; i += 1) {
        try {
          const event = events[i];
          if (event === null || typeof event !== 'object') continue;
          const seq = event.seq;
          if (seq !== undefined && seq !== null && !bySeq.has(seq)) bySeq.set(seq, event);
          const id = event.id;
          if (typeof id === 'string' && !byId.has(id)) byId.set(id, event);
        } catch { /* 坏条目跳过 */ }
      }
    }
    const anchored = (hit) => {
      try {
        let raw = null;
        if (hit.seq !== undefined && hit.seq !== null && bySeq.has(hit.seq)) raw = bySeq.get(hit.seq);
        else if (typeof hit.id === 'string' && byId.has(hit.id)) raw = byId.get(hit.id);
        const body = raw === null || raw === undefined ? undefined : raw.body;
        return norm(body).startsWith(qNorm);
      } catch { return false; }
    };
    const head = [];
    const tail = [];
    for (const slot of slots) (anchored(hits[slot]) ? head : tail).push(slot);
    if (head.length === 0 || tail.length === 0) return hits;
    const order = [...head, ...tail];
    const out = hits.slice();
    for (let k = 0; k < slots.length; k += 1) out[slots[k]] = hits[order[k]];
    return out;
  } catch { return hits; }
}

/**
 * 出口统一处理（core-119）：
 * - readScopes 生效：对分支最终 results 调 acl.filterReadable（入口是 aclView 还原后的视图，
 *   返回可读索引映射回原 hit）；滤前非空、滤后为空 → acl-filtered（保留该分支原本的
 *   layersUsed / guesses，不换层重查）；滤后非空 → 用过滤后的 results。
 * - withTaint === true：额外加 tainted = 最终 results 里 taintState(events).active 含其 id 的 id（保序去重）。
 * - fail-closed：filterReadable / aclView 调用异常或返回非数组 → 按滤空（原 results 非空即 acl-filtered）；
 *   taintState 异常按空 tainted；永不抛。不改入参。
 */
function finish(events, branch, readScopes, withTaint) {
  if (readScopes === null && withTaint !== true) return branch;
  let out = branch;
  if (readScopes !== null) {
    const original = safeIsArray(branch?.results) ? branch.results : [];
    let filtered = [];
    try {
      const readable = filterReadable(aclView(events, original), readScopes);
      if (safeIsArray(readable)) {
        for (let i = 0; i < readable.length; i += 1) {
          const entry = readable[i];
          const index = entry !== null && typeof entry === 'object' ? entry.__hitIndex : undefined;
          if (Number.isInteger(index) && index >= 0 && index < original.length) filtered.push(original[index]);
        }
      }
    } catch { filtered = []; } // fail-closed：过滤异常按滤空
    if (original.length > 0 && filtered.length === 0) {
      out = {
        results: [],
        abstained: true,
        reason: 'acl-filtered',
        layersUsed: branch.layersUsed,
        guesses: branch.guesses,
      };
    } else {
      out = { ...branch, results: filtered };
    }
  }
  if (withTaint === true) {
    let tainted = [];
    try {
      const state = taintState(events);
      const active = safeIsArray(state?.active) ? state.active : [];
      const activeSet = new Set();
      for (let i = 0; i < active.length; i += 1) {
        if (typeof active[i] === 'string') activeSet.add(active[i]);
      }
      const seen = new Set();
      const list = [];
      for (const item of out.results) {
        let id;
        try { id = item?.id; } catch { continue; }
        if (typeof id !== 'string' || !activeSet.has(id) || seen.has(id)) continue;
        seen.add(id);
        list.push(id);
      }
      tainted = list;
    } catch { tainted = []; }
    out = { ...out, tainted };
  }
  return out;
}

const badInput = () => ({ results: [], abstained: true, reason: 'bad-input', layersUsed: [], guesses: [] });

/**
 * 检索入口：search(events, query, { limit = 10, embed = null, expand = null, aliases = null,
 *   readScopes = null, withTaint = false, includeDiary = false })
 * → { results, abstained, reason, layersUsed, guesses }（withTaint 生效时多一个 tainted）。
 * includeDiary 缺省 false：检索前排除 isDiary 事件（日记不参与普通召回）；true 才保留（kind='diary' 用）。
 * 感知事件（isPerceptionEvent）恒排除（core-199）。
 */
export function search(events, query, options = {}) {
  const { limit, embed, expand, aliases, readScopes, withTaint, includeDiary } = readOptions(options);
  // M7：撤销复活防护——被 deleted 审计引用的旧事件（ev_ 目标）不作为有效事实召回；deleted 审计事件自身照常可命中。
  const done = (evs, obj, s, t) => {
    if (!(obj && Array.isArray(obj.results))) return finish(evs, obj, s, t);
    const banned = new Set();
    if (Array.isArray(evs)) for (const e of evs) { try { if (e && e.type === 'deleted' && Array.isArray(e.refs)) for (const r of e.refs) if (typeof r === 'string' && r !== '') banned.add(r); } catch { /* 忽略 */ } }
    return finish(evs, { ...obj, results: obj.results.filter((r) => !(r && typeof r === 'object' && banned.has(r.id))) }, s, t);
  };

  if (!Number.isInteger(limit) || limit < 0) {
    fail('E_BAD_ARGUMENT', `search：limit 必须是 ≥0 的整数，收到 ${describeValue(limit)}`);
  }
  if (!safeIsArray(events) || typeof query !== 'string') {
    return done(events, badInput(), readScopes, withTaint);
  }
  // core-183：检索默认排除日记（includeDiary:true 保留）；core-199：感知事件恒排除；各层、ACL 视图、taint 统一看 scoped。
  const scoped = scopeEvents(events, includeDiary);

  const parsed = parseQuery(query, { aliases });
  const attempts = [];

  // L3 优先：纯指代查询（零内容词）不走词面/标签/图/换词。
  if (isDeixisOnly(query)) {
    const r3 = resolveL3(scoped, query, { limit });
    return done(events, {
      results: safeIsArray(r3?.results) ? r3.results : [],
      abstained: r3?.abstained === true,
      reason: r3?.reason ?? null,
      layersUsed: ['L3'],
      guesses: [],
    }, readScopes, withTaint);
  }

  // L0 级联：词面命中 → 否定过滤 → 去重 → 按 episode 聚合 → 可选 L1 重排。
  // 否定标记在句首且整句都是否定片段时，拆否定后 positive 为空——这仍是带内容的查询，要进 L0 做原文回查；
  // 无否定标记、positive 为空的查询（空串 / 纯空白 / 纯标点）照旧不进 L0。
  if (parsed.positive !== '' || parsed.negated !== '') {
    attempts.push('L0');
    let hits = safeCall(() => rankL0(scoped, parsed.positive, { limit: MAX, exactQuery: query }).results, []);
    if (!safeIsArray(hits)) hits = [];
    // 否定句原文回查：拆否定后 positive 可能只剩 1 字（「你＋不是＋助手」）或被整段挖空（「不是…」在句首），
    // 单字 bigram 与多字文档永不相交、空 positive 无从匹配，positive 的 L0 误空。此时拿原始 query（含否定词）再查一次；
    // 只有整段原文命中（score ≥ EXACT_BONUS）才接管，按 M10 同义处理（原文引用时否定词是原文的一部分，exactTop 跳过否定过滤）。
    // 非精确命中不采用，已有非空结果路径与非原文引用的否定语义都不变。
    if (hits.length === 0 && parsed.negated !== '') {
      const rawHits = safeCall(() => rankL0(scoped, query, { limit: MAX, exactQuery: query }).results, []);
      if (safeIsArray(rawHits) && rawHits.length > 0 && typeof rawHits[0]?.score === 'number' && rawHits[0].score >= EXACT_BONUS) {
        // core-286：只有整句原文引用（score >= EXACT_BONUS）接管；rawHits 里的非精确尾命中不得借 exactTop 跳过否定过滤。
        hits = rawHits.filter((h) => h && typeof h.score === 'number' && h.score >= EXACT_BONUS);
      }
    }
    // M10：整段 query 精确命中（score ≥ EXACT_BONUS）→ 跳过否定过滤：原文引用时否定词是原文的一部分，不是检索意图。
    const exactTop = hits.length > 0 && typeof hits[0]?.score === 'number' && hits[0].score >= EXACT_BONUS;
    hits = exactTop ? hits : safeCall(() => filterNegated(scoped, hits, parsed.negated), []);
    hits = safeCall(() => dedupeHits(scoped, hits), hits);
    const map = safeCall(() => episodeMap(scoped).bySeq, {});
    const agg = safeCall(
      () => aggregateByEpisode({ events: scoped, hits, bySeq: map, limit: MAX }).results,
      hits,
    );
    const aggList = safeIsArray(agg) ? agg : [];
    // M10 后续：聚合之后让「以整段 query 开头」的孤立精确命中优先（档内保持原序），只重排、不改分。
    const candidates = safeCall(() => exactAnchorOrder(aggList, scoped, query), aggList);
    let ordered = candidates;
    let l1Used = false;
    if (typeof embed === 'function') {
      const rr = safeCall(
        () => rerankL1({ events: scoped, hits: candidates, query: parsed.positive, embed }),
        null,
      );
      if (rr !== null && rr.degraded === false && safeIsArray(rr.results)) {
        ordered = rr.results;
        l1Used = candidates.length > 0;
      } else {
        ordered = candidates;
      }
    }
    if (l1Used) attempts.push('L1');
    const top = safeIsArray(ordered) ? ordered.slice(0, limit) : [];
    if (top.length > 0) {
      return done(scoped, {
        results: top,
        abstained: false,
        reason: null,
        layersUsed: l1Used ? ['L0', 'L1'] : ['L0'],
        guesses: [],
      }, readScopes, withTaint);
    }
  }

  // 标签：有请求标签才试。
  const labels = parsed.labels;
  if (labels.emotion.length > 0 || labels.scene.length > 0) {
    attempts.push('label');
    const lm = safeCall(() => labelMatches(scoped, labels), null);
    const lmResults = safeIsArray(lm?.results) ? lm.results : [];
    const top = safeCall(() => filterNegated(scoped, lmResults, parsed.negated), []).slice(0, limit);
    if (top.length > 0) {
      return done(scoped,
        { results: top, abstained: false, reason: null, layersUsed: ['label'], guesses: [] },
        readScopes, withTaint);
    }
  }

  const fallbackQuery = parsed.positive || query;

  // L2 图。
  attempts.push('L2');
  const r2 = safeCall(() => resolveL2({ events: scoped, query: fallbackQuery, limit: MAX }), null);
  const r2Results = safeIsArray(r2?.results) ? r2.results : [];
  const top2 = safeCall(() => filterNegated(scoped, r2Results, parsed.negated), []).slice(0, limit);
  if (top2.length > 0) {
    return done(scoped,
      { results: top2, abstained: false, reason: null, layersUsed: ['L2'], guesses: [] },
      readScopes, withTaint);
  }

  // L4 换词查：仅在调用方注入 expand 时试；guesses 只回传、不进 results。
  let guesses = [];
  if (typeof expand === 'function') {
    attempts.push('L4');
    const r4 = safeCall(() => runL4({ events: scoped, query: fallbackQuery, expand, limit }), null);
    guesses = safeIsArray(r4?.guesses) ? r4.guesses : [];
    const r4Results = safeIsArray(r4?.results) ? r4.results : [];
    const top4 = safeCall(() => filterNegated(scoped, r4Results, parsed.negated), []).slice(0, limit);
    if (top4.length > 0) {
      return done(scoped,
        { results: top4, abstained: false, reason: null, layersUsed: ['L4'], guesses },
        readScopes, withTaint);
    }
  }

  return done(scoped,
    { results: [], abstained: true, reason: 'no-match', layersUsed: attempts, guesses },
    readScopes, withTaint);
}
