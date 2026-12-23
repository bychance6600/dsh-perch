/** 第 8 层 · 换房触发 + 三层预算 + 体温层（纯策略：永不抛、只读、不改入参、不读时钟；无 score）。 */
import { estimateTokens } from './injectbudget.js';

export const WATERMARKS = Object.freeze({ silent: 0.60, prompt: 0.80, proactive: 0.90, force: 0.95 });
export const HYSTERESIS = Object.freeze({ trigger: 0.70, reset: 0.40 });
export const TURN_FALLBACK = 100;
export const BUDGET = Object.freeze({
  l0Max: 1500, l1Max: 4000, l2SingleMax: 2000, l2TotalMax: 6000,
  rebuildMax: 6000, rebuildReduceAt: 3600, heatMinTurns: 2, heatMaxTurns: 4, heatReduceTo: 2,
});
export const HEAT_TAINT_NOTE = '（受外部内容影响时说的话，未必是你的意思）';
export const HEAT_PREFIX = '这是你刚才说的话';
export const L0_PRIORITY = Object.freeze(['promise', 'relationship', 'time-anchor', 'dialogue', 'style']);

const BAD_L0 = () => ({ ok: false, kept: null, dropped: null, tokens: null });
const BAD_HEAT = () => ({ ok: false, lines: null, holes: null, skippedLate: null });
const isPlain = (v) => {
  try {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch { return false; }
};
const isRatio = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
const isNum = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const isInt = (n) => isNum(n) && Number.isInteger(n);

export function hysteresisState(input) {
  try {
    if (input === null || typeof input !== 'object') return { ok: false, armed: false };
    const ratio = input.ratio;
    if (!isRatio(ratio)) return { ok: false, armed: false };
    if (ratio <= HYSTERESIS.reset) return { ok: true, armed: true };
    if (ratio >= HYSTERESIS.trigger) return { ok: true, armed: false };
    return { ok: true, armed: input.previousArmed === true };
  } catch { return { ok: false, armed: false }; }
}

export function rotationAction(input) {
  const bad = () => ({ ok: false, action: 'none', reason: 'bad-input', drain: false });
  try {
    if (input === null || typeof input !== 'object') return bad();
    const ratio = input.ratio, turns = input.turns === undefined ? 0 : input.turns;
    const naturalBoundary = input.naturalBoundary, manual = input.manual, failure = input.failure;
    const hysteresisArmed = input.hysteresisArmed;
    if (!isRatio(ratio)) return bad();
    if (!isNum(turns)) return bad();
    if (manual === 'owner') return { ok: true, action: 'rotate', reason: 'manual-owner', drain: true };
    if (manual === 'her-suggest') return { ok: true, action: 'suggest', reason: 'her-suggest', drain: true };
    if (failure === true) return { ok: true, action: 'rotate', reason: 'failure', drain: true };
    if (turns >= TURN_FALLBACK) return { ok: true, action: 'rotate', reason: 'turn-limit', drain: true };
    if (ratio >= WATERMARKS.force) return { ok: true, action: 'rotate', reason: 'force', drain: true };
    if (ratio >= WATERMARKS.proactive) {
      if (hysteresisArmed === false) return { ok: true, action: 'hold', reason: 'hysteresis-hold', drain: false };
      return naturalBoundary === true
        ? { ok: true, action: 'rotate', reason: 'proactive', drain: true }
        : { ok: true, action: 'defer', reason: 'await-boundary', drain: false };
    }
    if (ratio >= HYSTERESIS.trigger) return { ok: true, action: 'prompt', reason: 'prompt-once', drain: false };
    return { ok: true, action: 'none', reason: 'silent', drain: false };
  } catch { return bad(); }
}

export function selectL0(input) {
  try {
    if (input === null || typeof input !== 'object') return BAD_L0();
    const items = input.items;
    if (!Array.isArray(items)) return BAD_L0();
    const givenLimit = input.limit;
    const limit = typeof givenLimit === 'number' && Number.isFinite(givenLimit) && givenLimit > 0 ? givenLimit : BUDGET.l0Max;
    const rows = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const item = items[i];
        if (!isPlain(item)) continue;
        const rank = L0_PRIORITY.indexOf(item.kind);
        if (rank < 0) continue;
        const text = item.text, given = item.tokens;
        const tk = isNum(given) ? given : estimateTokens(typeof text === 'string' ? text : '');
        rows.push({ rank, i, copy: { ...item }, tk });
      } catch { /* 坏项跳过 */ }
    }
    rows.sort((a, b) => a.rank - b.rank || a.i - b.i);
    const kept = [], dropped = [];
    let tokens = 0;
    for (const row of rows) {
      if (tokens + row.tk <= limit) { kept.push(row.copy); tokens += row.tk; }
      else dropped.push(row.copy);
    }
    return { ok: true, kept, dropped, tokens };
  } catch { return BAD_L0(); }
}

export function selectHeat(input) {
  try {
    if (input === null || typeof input !== 'object') return BAD_HEAT();
    const turns = input.turns;
    if (!Array.isArray(turns)) return BAD_HEAT();
    const givenMax = input.maxTurns;
    const maxTurns = Number.isInteger(givenMax) && givenMax >= BUDGET.heatMinTurns && givenMax <= BUDGET.heatMaxTurns
      ? givenMax : BUDGET.heatMaxTurns;
    let start = Math.max(0, turns.length - maxTurns);
    // 成对带：窗口起点如果切在两人对话中间（前一条是另一方），把前一条一起带上，别只带其中一半。
    try {
      const first = start < turns.length ? turns[start] : null;
      const prev = start > 0 ? turns[start - 1] : null;
      const whoOk = (v) => isPlain(v) && (v.who === 'her' || v.who === 'owner');
      if (whoOk(first) && whoOk(prev) && first.who !== prev.who) start -= 1;
    } catch { /* 保持原窗口 */ }
    const lines = [];
    let holes = 0, skippedLate = 0;
    for (let i = start; i < turns.length; i++) {
      try {
        const t = turns[i];
        if (!isPlain(t)) { holes++; continue; }
        if (t.late === true) { skippedLate++; continue; }
        const text = t.text;
        if (t.fidelity === 'summary' || typeof text !== 'string' || text.length === 0) { holes++; continue; }
        const id = t.id, tainted = t.tainted === true;
        const who = t.who === 'her' || t.who === 'owner' ? t.who : null;
        lines.push({
          id: typeof id === 'string' ? id : null,
          who,
          text,
          tainted,
          taintNote: tainted ? HEAT_TAINT_NOTE : null,
        });
      } catch { holes++; }
    }
    return { ok: true, lines, holes, skippedLate };
  } catch { return BAD_HEAT(); }
}

export function rebuildVerdict(input) {
  const bad = () => ({ ok: false, totalTokens: null, withinLimit: false, reduceL1: false, l1TurnsToKeep: null, reason: 'bad-input' });
  try {
    if (input === null || typeof input !== 'object') return bad();
    const l0 = input.l0Tokens, l1 = input.l1Tokens;
    const l2 = input.l2Tokens === undefined ? 0 : input.l2Tokens;
    if (!isNum(l0) || !isNum(l1) || !isNum(l2)) return bad();
    const totalTokens = l0 + l1 + l2;
    if (!Number.isFinite(totalTokens)) return bad();
    const withinLimit = totalTokens <= BUDGET.rebuildMax;
    const reduceL1 = totalTokens > BUDGET.rebuildReduceAt;
    return {
      ok: true,
      totalTokens,
      withinLimit,
      reduceL1,
      l1TurnsToKeep: reduceL1 ? BUDGET.heatReduceTo : BUDGET.heatMaxTurns,
      reason: totalTokens > BUDGET.rebuildMax ? 'over-budget' : null,
    };
  } catch { return bad(); }
}

export function rotationRecord(input) {
  const bad = (reason) => ({ ok: false, record: null, reason });
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return bad('bad-input');
    const rotationReason = input.rotationReason;
    if (typeof rotationReason !== 'string' || rotationReason.length === 0) return bad('bad-reason');
    const assembledTokens = input.assembledTokens, l0Tokens = input.l0Tokens, l1Tokens = input.l1Tokens;
    const bodyTurns = input.bodyTurns, holes = input.holes, overLimit = input.overLimit;
    if (!isNum(assembledTokens) || !isNum(l0Tokens) || !isNum(l1Tokens) || !isInt(bodyTurns) || !isInt(holes) || typeof overLimit !== 'boolean') {
      return bad('bad-number');
    }
    return {
      ok: true,
      record: {
        kind: 'rotation', reason: rotationReason, assembledTokens, l0Tokens, l1Tokens, bodyTurns, holes, overLimit,
      },
      reason: null,
    };
  } catch { return bad('bad-input'); }
}
