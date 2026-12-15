/** 第 8 层 · 账本拆层（raw turn log / derived notes 放账本外）+ 删除语义 tombstone + 成本账本（纯函数：永不抛、只读、不改入参、不读时钟；无 score）。 */

export const RAW_REQUIRED_FIELDS = Object.freeze(['turn_id', 'scope_id', 'speaker', 'channel', 'ts', 'content_hash']);
export const DERIVED_REQUIRED_FIELDS = Object.freeze(['derived_from', 'extractor_version', 'confidence', 'kind']);
export const DERIVED_STORE = 'outside-ledger';
export const COST_REQUIRED_FIELDS = Object.freeze(['model', 'inputTokens', 'outputTokens', 'cacheHitTokens', 'cost', 'purpose']);
export const COST_SAVING_ORDER = Object.freeze(['cache', 'fanout-converge', 'output-limit', 'rotation']);
export const TOMBSTONE_KIND = 'tombstone';

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isNonNegInt = (v) => isNum(v) && Number.isInteger(v) && v >= 0;
const isPlain = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try {
    if (Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
};
const isStrArray = (v) => {
  if (!Array.isArray(v) || v.length === 0) return false;
  for (let i = 0; i < v.length; i++) if (!isStr(v[i])) return false;
  return true;
};
const fail = (key, reason) => ({ ok: false, [key]: null, reason });

export function makeRawTurn(input) {
  try {
    if (!isPlain(input)) return fail('raw', 'bad-input');
    const { turn_id, scope_id, speaker, channel, content_hash, ts, content } = input;
    if (!isStr(turn_id)) return fail('raw', 'bad-turn_id');
    if (!isStr(scope_id)) return fail('raw', 'bad-scope_id');
    if (!isStr(speaker)) return fail('raw', 'bad-speaker');
    if (!isStr(channel)) return fail('raw', 'bad-channel');
    if (!isStr(content_hash)) return fail('raw', 'bad-content_hash');
    if (!isStr(ts) && !isNum(ts)) return fail('raw', 'bad-ts');
    if (content !== undefined && content !== null && typeof content !== 'string') return fail('raw', 'bad-content');
    return {
      ok: true,
      raw: {
        turn_id, scope_id, speaker, channel, ts, content_hash,
        content: typeof content === 'string' ? content : null,
        tombstone: false,
      },
      reason: null,
    };
  } catch { return fail('raw', 'bad-input'); }
}

export function makeDerivedNote(input) {
  try {
    if (!isPlain(input)) return fail('note', 'bad-input');
    const { derived_from, extractor_version, confidence, kind, text } = input;
    let from;
    if (isStr(derived_from)) from = derived_from;
    else if (isStrArray(derived_from)) from = derived_from.slice();
    else return fail('note', 'bad-derived_from');
    if (!isStr(extractor_version)) return fail('note', 'bad-extractor_version');
    if (!isNum(confidence) || confidence < 0 || confidence > 1) return fail('note', 'bad-confidence');
    if (!isStr(kind)) return fail('note', 'bad-kind');
    if (text !== undefined && text !== null && typeof text !== 'string') return fail('note', 'bad-text');
    const noteText = typeof text === 'string' && text.length > 0 ? text : null;
    return {
      ok: true,
      note: { derived_from: from, extractor_version, confidence, kind, text: noteText, store: DERIVED_STORE, tombstone: false },
      reason: null,
    };
  } catch { return fail('note', 'bad-input'); }
}

export function applyTombstone(record) {
  try {
    if (!isPlain(record)) return fail('record', 'bad-input');
    const store = record.store;
    const derivedFrom = record.derived_from;
    if (store === DERIVED_STORE || derivedFrom !== undefined) {
      return { ok: true, record: { ...record, text: null, tombstone: true }, reason: null };
    }
    if (isStr(record.turn_id)) {
      return { ok: true, record: { ...record, content: null, tombstone: true }, reason: null };
    }
    return fail('record', 'bad-record');
  } catch { return fail('record', 'bad-input'); }
}

export function costEntry(input) {
  try {
    if (!isPlain(input)) return fail('entry', 'bad-input');
    const { model, inputTokens, outputTokens, cacheHitTokens, cost, purpose } = input;
    if (!isStr(model)) return fail('entry', 'bad-model');
    if (!isNonNegInt(inputTokens) || !isNonNegInt(outputTokens) || !isNonNegInt(cacheHitTokens)) return fail('entry', 'bad-tokens');
    if (!isNum(cost) || cost < 0) return fail('entry', 'bad-cost');
    if (!isStr(purpose)) return fail('entry', 'bad-purpose');
    return {
      ok: true,
      entry: { kind: 'cost', model, inputTokens, outputTokens, cacheHitTokens, cost, purpose },
      reason: null,
    };
  } catch { return fail('entry', 'bad-input'); }
}

export function savingOrder() {
  return [...COST_SAVING_ORDER];
}
