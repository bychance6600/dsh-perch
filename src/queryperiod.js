/**
 * 第 2 层 · 查询期只读汇总门面（namesearch + pastcheck 的消费方）。
 * - 查询期语义：调用方显式给 term（她这一轮翻旧事用的词）；没有 term 不猜、不默认。
 * - 只读：不改账本、不改入参、不读时钟（now 由调用方给；读盘入口 queryPeriodFromConfig 才取 Date.now）、不触模型、不联网。
 * - 可见性口径与 perch_recall 一致：可信 reader 由 readerForRequest 取；给了对话 allowedScopes 就按账户受众白名单
 *   （guest 剔掉 owner scope，同 toolnotes.visibleEventsFor），否则 reader+grants/now 走 filterVisible。
 * - 不掺和 perch_recall 的 4 键条目形状：这里的结果由调用方另行附带，不往 items 里塞字段。
 */
import { readEvents } from './snapshot.js';
import { currentEpochEvents } from './epochview.js';
import { filterVisible } from './visibility.js';
import { filterAccessible, readerForRequest, toolScopesForConversation } from './hostaccess.js';
import { nameSearch } from './namesearch.js';
import { conflictFacts, retrievalTrace, claimStance } from './pastcheck.js';
import { envelopeView } from './continuity.js';
import { isPerchError } from './errors.js';

const TEXT_MAX = 2000;
const LINE_MAX = 100;

const isObj = (value) => {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
};

/** 可信 reader：viewer ∈ owner/guest 且 instanceId 是非空字符串（与 visibility.epochOf 同口径）。读不动 → false。 */
function validReader(reader) {
  try {
    if (!isObj(reader)) return false;
    if (reader.viewer !== 'owner' && reader.viewer !== 'guest') return false;
    return typeof reader.instanceId === 'string' && reader.instanceId.trim() !== '';
  } catch { return false; }
}

/** 读 options 的一个键；读不动 / options 不是对象 → 缺省。 */
function opt(options, key, fallback) {
  try {
    if (options === null || typeof options !== 'object') return fallback;
    const value = options[key];
    return value === undefined ? fallback : value;
  } catch { return fallback; }
}

/** 单行化 + 截断（正文里的换行不拆列表结构）。 */
const clip = (text, max = LINE_MAX) => {
  const flat = text.replace(/\r\n|\r|\n/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** 与 toolnotes.visibleEventsFor 同口径：allowedScopes 是数组 → 受众白名单（guest 剔 owner）；否则 filterVisible(reader, grants/now)。 */
/** B3：growth-review-offer 只是系统提醒状态，不进查询期内容读取（filterAccessible 分支也不漏）。 */
function withoutOfferEvents(events) {
  try {
    if (!Array.isArray(events)) return [];
    const out = [];
    for (let i = 0; i < events.length; i += 1) {
      const e = events[i];
      if (e !== null && typeof e === 'object' && e.type === 'growth-review-offer') continue;
      out.push(e);
    }
    return out;
  } catch { return []; }
}
function visibleEventsOf(events, reader, options) {
  try {
    const scopes = opt(options, 'allowedScopes', null);
    if (Array.isArray(scopes)) {
      const narrowed = reader.viewer === 'owner' ? scopes : scopes.filter((scope) => scope !== 'owner');
      // filterAccessible 是 hostaccess 的 scope 白名单过滤；B3 offer 隔离在这里再剥一层。
      return withoutOfferEvents(filterAccessible(events, narrowed));
    }
    const grants = opt(options, 'grants', []);
    return withoutOfferEvents(filterVisible(reader, events, { grants: Array.isArray(grants) ? grants : [], now: opt(options, 'now', null) }));
  } catch { return []; }
}

const dateOf = (ts) => (typeof ts === 'string' && ts.length >= 10 ? ts.slice(0, 10) : '日期不详');
const textOf = (value) => { try { return typeof value === 'string' ? value : String(value); } catch { return ''; } };

/**
 * 引用一条命中事件的正文：一律经既有注入信封（他人/世界的指令降级为历史摘录，被取代加「已更正」）。
 * 拿不到信封 / 空正文 / 没有数字 seq → ''（调用方跳过该条），绝不回落到 event.body。
 */
function quoteOf(visible, match) {
  try {
    if (!match || typeof match !== 'object') return '';
    const seq = match.seq;
    if (typeof seq !== 'number' || !Number.isFinite(seq)) return '';
    const view = envelopeView(visible, { seq });
    if (!view || view.ok !== true) return '';
    const env = view.envelope;
    if (!env || typeof env !== 'object' || typeof env.text !== 'string' || env.text === '') return '';
    return env.text;
  } catch { return ''; }
}

/** 这一轮的文字块：只摆数字与原话（原话经注入信封），不成句评价、不给分、不判真伪。 */
function renderText(period, visible) {
  const names = period.names;
  const past = period.past;
  const trace = period.trace;
  const term = clip(period.term, 60);
  const lines = [`## 这一轮翻到的东西（「${term}」）`];
  if (names.mentions > 0) {
    const others = Math.max(0, names.distinctEntities - 1);
    lines.push(`- 名字搜索：账本里提到「${term}」的有 ${names.mentions} 条（这次列出 ${names.hits.length} 条）；这些命中里还出现过 ${others} 个别的名字。`);
  } else {
    lines.push(`- 名字搜索：账本里按字面没有找到提到「${term}」的事。`);
  }
  if (typeof period.intent === 'string' && period.intent !== '') {
    lines.push(`- 搜之前记下的话：「${clip(period.intent)}」`);
  }
  const quotes = [];
  if (Array.isArray(past.matches)) {
    for (const match of past.matches) {
      const quoted = quoteOf(visible, match);
      if (quoted !== '') quotes.push(`  - 「${clip(quoted)}」（${clip(dateOf(match.ts))}，${clip(textOf(match.id))}）`);
    }
  }
  if (quotes.length > 0) {
    lines.push(`- 账本里和「${term}」字面对得上的原话（最新在前，这次摆出 ${quotes.length} 条）：`, ...quotes);
  } else {
    lines.push(`- 账本里这次没有摆出和「${term}」字面对得上的原话。`);
  }
  if (trace.empty) {
    lines.push('- 这一轮按字面查过名字和原话两路，这次没有列出命中；字面没对上不等于没有这件事。');
  } else {
    lines.push('- 这一轮只按字面查了名字和原话两路，没有别的层。');
  }
  const text = lines.join('\n');
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

/**
 * 查询期只读汇总：`runQueryPeriod(events, reader, term, options)`。
 * - reader 非法 → `{ ok:false, why:'denied' }`（不给任何数据）；term 非字符串 / 空白 → `{ ok:false, why:'bad-term' }`；
 *   limit 非法 → `{ ok:false, why:'bad-args' }`；其余内部异常 → `{ ok:false, why:'internal' }`；永不抛。
 * - 成功 → `{ ok:true, term, names, intent, past, trace, stance, text }`：
 *   names 是 nameSearch 的原形状（hits/mentions/distinctEntities/intent/problems）；
 *   past 是 conflictFacts 的原形状（matches[{seq,id,ts,body}] 原样、problems）；trace 是 retrievalTrace 冻结的检索痕迹
 *   （query/term、两路命中的截断后清单、empty/abstained、layersUsed:['name','past']）；stance 是 claimStance 的词面口径
 *   （options.claim 是字符串时给 {absolute,vague}，否则 null；只标词面，不判真伪、不改她的话）；
 *   text 是可直接注入提示词的只读块（空结果也写明这一轮查过，原话一律经注入信封）。
 * - options：`{ intent, claim, limit, nameLimit, pastLimit, allowedScopes, grants, now }`。
 */
export function runQueryPeriod(events, reader, term, options = {}) {
  if (!validReader(reader)) return { ok: false, why: 'denied' };
  if (typeof term !== 'string' || term.trim() === '') return { ok: false, why: 'bad-term' };
  const trimmed = term.trim();
  try {
    const visible = visibleEventsOf(events, reader, options);
    const limit = opt(options, 'limit', undefined);
    const names = nameSearch(visible, trimmed, { limit: opt(options, 'nameLimit', limit), intent: opt(options, 'intent', undefined) });
    const past = conflictFacts(visible, trimmed, { limit: opt(options, 'pastLimit', limit) });
    const claim = opt(options, 'claim', undefined);
    const stance = typeof claim === 'string' ? claimStance(claim) : null;
    const traceResults = [
      ...names.hits.map((hit) => ({ layer: 'name', seq: hit.seq, id: hit.id, ts: hit.ts })),
      ...past.matches.map((match) => ({ layer: 'past', seq: match.seq, id: match.id, ts: match.ts })),
    ];
    const trace = retrievalTrace(trimmed, {
      results: traceResults,
      abstained: traceResults.length === 0,
      reason: null,
      layersUsed: ['name', 'past'],
      guesses: [],
    });
    const period = { ok: true, term: trimmed, names, intent: names.intent, past, trace, stance };
    period.text = renderText(period, visible);
    return period;
  } catch (error) {
    if (isPerchError(error) && error.code === 'E_BAD_ARGUMENT') return { ok: false, why: 'bad-args' };
    return { ok: false, why: 'internal' };
  }
}

/**
 * 现役读上下文入口（与 presentL2RestPrompt 同形）：只读 config.ledgerFile 的账本，先 readerForRequest 取可信 reader，
 * 再按 config.conversation 的受众白名单（guest 剔 owner）过滤；没配置账本 / 身份取不到 / 读盘失败 → null（不抛）。
 * options 的 grants/now 缺省时 grants 用 config.grants（数组才认）、now 用 Date.now()。
 */
export function queryPeriodFromConfig(config, term, options = {}) {
  try {
    if (!isObj(config)) return null;
    const ledgerFile = config.ledgerFile;
    if (typeof ledgerFile !== 'string' || ledgerFile === '') return null;
    const acc = readerForRequest(null, config);
    if (!acc || !acc.reader) return null;
    const events = currentEpochEvents(readEvents(ledgerFile));
    if (!Array.isArray(events)) return null;
    const merged = { ...(options === null || typeof options !== 'object' ? {} : options) };
    merged.allowedScopes = toolScopesForConversation(config.conversation, acc.reader.viewer);
    if (merged.grants === undefined) merged.grants = Array.isArray(config.grants) ? config.grants : [];
    if (merged.now === undefined) merged.now = Date.now();
    return runQueryPeriod(events, acc.reader, term, merged);
  } catch { return null; }
}
