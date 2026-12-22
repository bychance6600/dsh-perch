/** 第 5 层 · 注入预算与路由（纯函数、只读、永不抛、不读时钟；计量器 v1 为确定性启发式估算）。 */
export const METER_VERSION = 1, TRACE_CHANNELS = Object.freeze(['text', 'image', 'video', 'audio', 'system']), BLOCK_CLASSES = Object.freeze(['owner', 'system', 'own-request', 'memory', 'external']), PRIORITY_ORDER = BLOCK_CLASSES;
export const GLOBAL_TOKEN_LIMIT = 6000, TEXT_PER_ITEM_CHARS = 500, TEXT_PER_ROUND_CHARS = 1000, IMAGE_PER_INJECTION = 1, AUDIO_TOKEN_LIMIT = 1500, EXTERNAL_SOFT_RATIO = 0.4;
export const TRUNCATION_MARK = '……〔中段省略，可下钻〕……', FAILURE_CODES = Object.freeze(['unopenable', 'not-the-content', 'empty', 'unreadable']);

function isPlain(v) {
  try {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
}
const cpLen = (s) => Array.from(s).length, nonEmpty = (s) => typeof s === 'string' && s.trim().length > 0;
function guardTokens(n) {
  if (!Number.isFinite(n) || n > Number.MAX_SAFE_INTEGER) throw new Error('token-overflow');
  return n;
}
// 全角标点：CJK 符号标点段 + 全角形式里的标点段（全角空格属空白，先跳过）。
const isFullPunct = (cp) => (cp >= 0x3000 && cp <= 0x303f) || (cp >= 0xff01 && cp <= 0xff0f)
  || (cp >= 0xff1a && cp <= 0xff20) || (cp >= 0xff3b && cp <= 0xff40) || (cp >= 0xff5b && cp <= 0xff65);

export function estimateTokens(text) {
  if (typeof text !== 'string') return 0;
  let heavy = 0, rest = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    const cp = ch.codePointAt(0);
    if (isFullPunct(cp) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff)) heavy += 1;
    else rest += 1;
  }
  return heavy + Math.ceil(rest / 4);
}

export function truncateText(text, options = {}) {
  if (typeof text !== 'string') return { ok: false, text: '', truncated: false, originalChars: 0 };
  let limit, marker;
  try { const o = isPlain(options) ? options : {}; limit = o.limit; marker = o.marker; } catch { limit = undefined; marker = undefined; }
  if (!(Number.isInteger(limit) && limit > 0)) limit = TEXT_PER_ITEM_CHARS;
  if (typeof marker !== 'string') marker = TRUNCATION_MARK;
  const chars = Array.from(text), originalChars = chars.length;
  if (originalChars <= limit) return { ok: true, text, truncated: false, originalChars };
  const m = Array.from(marker), avail = limit - m.length;
  if (avail <= 0) return { ok: true, text: m.slice(0, limit).join(''), truncated: true, originalChars };
  const head = Math.floor(avail * 0.6), tail = avail - head;
  const out = chars.slice(0, head).join('') + marker + (tail > 0 ? chars.slice(originalChars - tail).join('') : '');
  return { ok: true, text: out, truncated: true, originalChars };
}

export function capabilityCheck(channel, capability) {
  if (!isPlain(capability)) return { ok: false, reason: 'bad-input' };
  let supported;
  try { supported = capability.supported; } catch { return { ok: false, reason: 'bad-input' }; }
  if (supported !== true) return { ok: false, reason: 'no-capability' };
  let available;
  try { available = capability.available; } catch { return { ok: false, reason: 'bad-input' }; }
  if (available !== true) return { ok: false, reason: 'unavailable' };
  return { ok: true, reason: null };
}

export function traceEntry(input) {
  if (!isPlain(input)) return null;
  try {
    const { step, channel, source, route, ms, failure } = input;
    if (!nonEmpty(step) || !TRACE_CHANNELS.includes(channel) || !nonEmpty(source)) return null;
    if (!(route === null || typeof route === 'string')) return null;
    if (!(ms === null || (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0))) return null;
    const f = typeof failure === 'string' && FAILURE_CODES.includes(failure) ? failure : null;
    return { step, channel, source, route, ms, failure: f };
  } catch { return null; }
}

export function planBudget(blocks, options = {}) {
  try {
    if (!Array.isArray(blocks)) return { ok: false, kept: null, dropped: null, report: null };
    const len = blocks.length, items = [];
    for (let i = 0; i < len; i++) {
      const block = blocks[i];
      if (!isPlain(block)) continue;
      const copy = { ...block };
      const id = copy.id, kind = copy.kind;
      if (!nonEmpty(id) || !TRACE_CHANNELS.includes(kind)) continue;
      const cls = copy.cls === undefined ? 'external' : copy.cls;
      if (!BLOCK_CLASSES.includes(cls)) continue;
      const given = copy.tokens, explicit = typeof given === 'number' && Number.isFinite(given) && given >= 0;
      const tokens = explicit ? given : estimateTokens(copy.text);
      copy.tokens = tokens;
      items.push({ id, kind, cls, tokens, explicit, copy, text: typeof copy.text === 'string' ? copy.text : undefined, alive: true });
    }
    // 任一读取抛错或 token 累加溢出（超过 MAX_SAFE_INTEGER / 非 finite）→ 整个 fail-closed。
    let allTokens = 0;
    for (const it of items) allTokens = guardTokens(allTokens + it.tokens);
    const ordered = [];
    for (const cls of BLOCK_CLASSES) for (const it of items) if (it.cls === cls) ordered.push(it);
    const droppedList = [], truncated = [], audioSummarized = [], externalTrimmed = [];
    const drop = (it, why) => { it.alive = false; droppedList.push({ id: it.id, why }); };
    const markTruncated = (id) => { if (!truncated.includes(id)) truncated.push(id); };

    // text：单条 ≤500 码点，一轮合计 ≤1000 码点；按优先级、同优先级原序。
    let usedText = 0;
    for (const it of ordered) {
      if (!it.alive || it.kind !== 'text' || typeof it.text !== 'string') continue;
      const rem = TEXT_PER_ROUND_CHARS - usedText;
      if (rem <= 0) { drop(it, 'text-per-round'); continue; }
      let t = it.text, changed = false;
      if (cpLen(t) > TEXT_PER_ITEM_CHARS) { t = truncateText(t, { limit: TEXT_PER_ITEM_CHARS }).text; changed = true; markTruncated(it.id); }
      if (cpLen(t) > rem) { t = truncateText(t, { limit: rem }).text; changed = true; markTruncated(it.id); }
      usedText += cpLen(t);
      if (changed) {
        it.text = t; it.copy.text = t;
        if (!it.explicit) { it.tokens = estimateTokens(t); it.copy.tokens = it.tokens; }
      }
    }
    // image：按优先级只留第一张；audio：>1500 token → 摘要 + 下钻 id。
    let imageSeen = false;
    for (const it of ordered) {
      if (!it.alive || it.kind !== 'image') continue;
      if (imageSeen) drop(it, 'image-over'); else imageSeen = true;
    }
    for (const it of ordered) {
      if (!it.alive || it.kind !== 'audio' || it.tokens <= AUDIO_TOKEN_LIMIT) continue;
      const src = typeof it.text === 'string' ? it.text : '';
      it.copy.text = truncateText(src, { limit: 200 }).text;
      it.copy.summary = true; it.copy.drillRef = it.id; it.copy.tokens = Math.min(it.tokens, 300);
      it.tokens = it.copy.tokens; it.text = it.copy.text;
      markTruncated(it.id); audioSummarized.push(it.id);
    }

    // 外部 40% 软上限：从末尾整块裁外部，其它类别不动。
    let internal = 0, external = 0;
    for (const it of items) {
      if (!it.alive) continue;
      if (it.cls === 'external') external = guardTokens(external + it.tokens); else internal = guardTokens(internal + it.tokens);
    }
    if (external * 5 > (internal + external) * 2) {
      const allowed = Math.floor(internal * 2 / 3);
      for (let k = items.length - 1; k >= 0 && external > allowed; k--) {
        const it = items[k];
        if (!it.alive || it.cls !== 'external') continue;
        it.alive = false; external -= it.tokens;
        droppedList.push({ id: it.id, why: 'external-soft-cap', drillRef: it.id });
        externalTrimmed.push(it.id);
      }
    }
    // 全局 6000：从最低优先级末尾整块丢（external → memory → own-request），owner/system 永不动。
    let total = 0;
    for (const it of items) if (it.alive) total = guardTokens(total + it.tokens);
    let overGlobal = false;
    if (total > GLOBAL_TOKEN_LIMIT) {
      for (const cls of ['external', 'memory', 'own-request']) {
        for (let k = items.length - 1; k >= 0 && total > GLOBAL_TOKEN_LIMIT; k--) {
          const it = items[k];
          if (!it.alive || it.cls !== cls) continue;
          it.alive = false; total -= it.tokens;
          droppedList.push({ id: it.id, why: 'global-cap' });
        }
      }
      if (total > GLOBAL_TOKEN_LIMIT) overGlobal = true;
    }

    // 汇总：kept 按原输入顺序。
    const byChannel = Object.fromEntries(TRACE_CHANNELS.map((c) => [c, 0]));
    const byClass = Object.fromEntries(BLOCK_CLASSES.map((c) => [c, 0]));
    const kept = [];
    let dynamic = 0, externalKept = 0;
    for (const it of items) {
      if (!it.alive) continue;
      it.copy.tokens = it.tokens;
      kept.push(it.copy);
      byChannel[it.kind] += it.tokens; byClass[it.cls] += it.tokens; dynamic = guardTokens(dynamic + it.tokens);
      if (it.cls === 'external') externalKept += it.tokens;
    }
    const copyDropped = () => droppedList.map((d) => ({ ...d }));
    return {
      ok: true, kept, dropped: copyDropped(),
      report: {
        meterVersion: METER_VERSION, dynamic_token_count: dynamic, external_token_count: externalKept,
        external_ratio: dynamic > 0 ? externalKept / dynamic : 0, by_channel: byChannel, by_class: byClass,
        truncated: [...truncated], dropped: copyDropped(), external_trimmed: [...externalTrimmed],
        audio_summarized: [...audioSummarized], over_global: overGlobal,
      },
    };
  } catch { return { ok: false, kept: null, dropped: null, report: null }; }
}
