/**
 * 第 2 层 · 注入装配接线（core-155）：filterVisible → effectiveScopes → search → envelopesOf
 * → planBudget → outputCheck 纯函数串联。永不抛、不改入参、不读时钟、无分数。
 */
import { filterVisible } from './visibility.js';
import { effectiveScopes } from './authority.js';
import { search } from './search.js';
import { envelopesOf } from './envelope.js';
import { planBudget } from './injectbudget.js';
import { outputCheck } from './outputcheck.js';
import { isDiary } from './capture.js';

/** E2：外来内容一律数据身份。 */
export const INJECTION_DATA_IDENTITY = 'data';
/** 分类规则（文档）；实现见 hitClass。 */
export const HIT_CLASS_RULES = Object.freeze({
  memorySpeakers: Object.freeze(['her', 'owner']),
  externalSpeaker: 'other',
});

const bad = (reason) => ({ ok: false, reason, text: null, blocks: null, report: null });
const safeIsArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}

/** speaker her/owner → 'memory'；其余与坏输入 → 'external'（低优先级 fail-safe）。永不抛。 */
export function hitClass(envelope) {
  try {
    if (isPlainObject(envelope)) {
      const speaker = envelope.speaker;
      if (speaker === 'her' || speaker === 'owner') return 'memory';
    }
  } catch { /* 读取抛错 → external */ }
  return 'external';
}

/** 只取 search 的 limit/embed/expand/aliases；其余键不透传。 */
function searchOptionsOf(searchIn) {
  const out = {};
  if (!isPlainObject(searchIn)) return out;
  for (const key of ['limit', 'embed', 'expand', 'aliases']) {
    const value = searchIn[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** res.results 中 id 非空字符串的，保序去重。 */
function hitIdsOf(results) {
  const seen = new Set();
  const ids = [];
  for (const hit of results) {
    let id;
    try { id = hit?.id; } catch { continue; }
    if (typeof id === 'string' && id !== '' && !seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return ids;
}

export function buildInjection(input) {
  try {
    if (!isPlainObject(input)) return bad('bad-input');
    const reader = input.reader;
    const events = input.events;
    const query = input.query;
    if (!isPlainObject(reader) || !safeIsArray(events) || typeof query !== 'string') return bad('bad-input');
    const options = isPlainObject(input.options) ? input.options : {};
    const grants = options.grants;
    const now = options.now;
    // ① 先过滤再派生 ② readScopes 由 effectiveScopes 定；search 传 null 避免 acl 合取语义二次误滤（卡 §七 2b）
    const visible = filterVisible(reader, events, { grants, now });
    // core-199：可见计数不含 diary（与 core-183 派生排除一致）。
    let visibleCount = 0;
    for (const e of visible) { try { if (!isDiary(e)) visibleCount += 1; } catch { /* 坏条目不计数 */ } }
    const readScopes = effectiveScopes(reader, grants, { now });
    void readScopes;
    const res = search(visible, query, { ...searchOptionsOf(options.search), readScopes: null, withTaint: true });
    const results = safeIsArray(res.results) ? res.results : [];
    const abstained = res.abstained === true;
    const abstainReason = res.reason ?? null;
    const tainted = res.tainted ?? [];
    if (results.length === 0) {
      return {
        ok: true, text: '', blocks: [],
        report: {
          visibleCount, hitCount: 0, envelopeCount: 0,
          dataIdentity: INJECTION_DATA_IDENTITY, abstained, abstainReason, tainted,
        },
      };
    }
    // ③ 信封 → text 块（按 speaker 分 cls）→ 预算
    const envs = envelopesOf(visible, results);
    const blocks = envs.map((env, i) => ({ id: `env:${i}`, kind: 'text', cls: hitClass(env), text: env.text }));
    const budget = options.budget === undefined || options.budget === null ? {} : options.budget;
    const plan = planBudget(blocks, budget);
    if (!plan || plan.ok !== true) return bad('budget-failed');
    const kept = plan.kept;
    // ④ 原文拼装，不摘要；refs 用 hit 的 event id
    const preText = kept.map((b) => b.text).join('\n\n');
    const checked = outputCheck(visible, { text: preText, refs: hitIdsOf(results) });
    return {
      ok: true, text: checked.text, blocks: kept,
      report: {
        visibleCount, hitCount: results.length, envelopeCount: envs.length,
        keptIds: kept.map((b) => b.id), dropped: plan.dropped, budget: plan.report,
        uncertain: checked.uncertain, missingRefs: checked.missingRefs,
        dataIdentity: INJECTION_DATA_IDENTITY, abstained, abstainReason, tainted,
      },
    };
  } catch {
    return bad('bad-input');
  }
}
