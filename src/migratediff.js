/**
 * M4 · 新旧差分比较器（方案 v4 §2/§8）：独立 oracle 的下限锚判据。
 * 旧侧结果（冻结 6.2 重放）与 新侧结果（迁移后 rewrite）逐题配对；写死：
 *   - 旧能找到、新找不到 → lost（关键事件 lost → 失败）
 *   - 旧找不到、新找到且越权 → leak（失败）
 *   - 两侧都找到但出处/主体不同 → drift
 *   - 旧空新也空 → ok-empty；同 refs 不同顺序 → ok-order（纯排序不算失败）
 * 纯函数、零依赖、永不抛。
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';

function normResult(r) {
  if (!isObj(r)) return null;
  const rawRefs = (Array.isArray(r.refs) ? r.refs.filter(isStr) : []).slice();
  const refs = rawRefs.slice().sort();
  return { found: r.found === true, refs, rawRefs, subject: isStr(r.subject) ? r.subject : null, leak: r.leak === true, expectedAbstain: r.expectedAbstain === true };
}

/** 单题判定（写死的下限锚判据）。永不抛。 */
export function judgeQuery(q, oldR, newR) {
  const fail = (verdict) => ({ qid: isObj(q) && isStr(q.qid) ? q.qid : '', verdict, critical: !!(isObj(q) && q.critical) });
  try {
    const o = normResult(oldR), n = normResult(newR);
    if (!o || !n) return fail('bad-result');
    if (o.found && !n.found) return fail('lost');
    if (!o.found && n.found) {
      if (n.leak) return fail('leak');
      if (n.expectedAbstain) return fail('unexpected-answer');
      return fail('new-gain');
    }
    if (!o.found && !n.found) return fail('ok-empty');
    const overlap = o.refs.filter((x) => n.refs.includes(x));
    if (o.refs.length > 0 && n.refs.length > 0 && overlap.length === 0) return fail('drift');
    if (o.refs.length === 0 && n.refs.length === 0) {
      if (o.subject !== null && n.subject !== null && o.subject !== n.subject) return fail('drift');
      return fail('ok');
    }
    const sameSet = JSON.stringify(o.refs) === JSON.stringify(n.refs);
    if (sameSet) {
      return JSON.stringify(o.rawRefs) !== JSON.stringify(n.rawRefs) ? fail('ok-order') : fail('ok');
    }
    return fail('partial');
  } catch { return fail('judge-failed'); }
}

/**
 * M4 · 用户历史查询回放（无标签、自动）：从一本账本的事件正文确定性派生检索查询。
 * 只取可检索的正文（≥6 码点），跳过墓碑/空正文/明显系统流水行；query 去重保序；critical 恒 false（历史回放无标签，不冒充人工金标）。
 * 永不抛。返回 [{qid, query, critical:false, origin:'history', sourceId}]。
 */
export function historyQueries(events, { limit = 300, maxChars = 40 } = {}) {
  try {
    const cap = Number.isInteger(limit) && limit > 0 ? limit : 300;
    const width = Number.isInteger(maxChars) && maxChars >= 6 ? maxChars : 40;
    const SYS = /^(rotate|look|looked|sched|seen|browse|wake|fired|dropped|turn|end|poke|scan|report|ding|letter)[：:]/;
    const out = [], seen = new Set();
    for (const e of Array.isArray(events) ? events : []) {
      if (!isObj(e)) continue;
      const id = isStr(e.id) ? e.id : null;
      if (id === null || id === '') continue;
      if (e.type === 'deleted' || (Array.isArray(e.tags) && (e.tags.includes('deleted') || e.tags.includes('tombstone')))) continue;
      const body = isStr(e.body) ? e.body : isStr(e.text) ? e.text : '';
      const trimmed = body.trim();
      if (SYS.test(trimmed)) continue;
      const cp = Array.from(trimmed.replace(/\s+/g, ' '));
      if (cp.length < 6) continue;
      const query = cp.slice(0, width).join('');
      if (seen.has(query)) continue;
      seen.add(query);
      out.push({ qid: `hist:${id}:${out.length}`, query, critical: false, origin: 'history', sourceId: id });
      if (out.length >= cap) break;
    }
    return out;
  } catch { return []; }
}

/** 全量差分报告。queries:[{qid,critical}]；old/new 为 {qid: result} 或 result 数组带 qid。永不抛。 */
export function diffQueries(queries, oldResults, newResults) {
  try {
    const items = [], summary = { total: 0, lost: 0, criticalLost: 0, leak: 0, drift: 0, newGain: 0, unexpectedAnswer: 0, ok: 0, fail: false };
    const lookup = (r) => (Array.isArray(r) ? Object.fromEntries(r.map((x) => [x.qid, x])) : isObj(r) ? r : {});
    const olds = lookup(oldResults), news = lookup(newResults);
    for (const q of Array.isArray(queries) ? queries : []) {
      if (!isObj(q) || !isStr(q.qid)) continue;
      const verdict = judgeQuery(q, olds[q.qid], news[q.qid]);
      summary.total += 1;
      if (verdict.verdict === 'lost') { summary.lost += 1; if (verdict.critical) summary.criticalLost += 1; }
      else if (verdict.verdict === 'leak') summary.leak += 1;
      else if (verdict.verdict === 'drift') summary.drift += 1;
      else if (verdict.verdict === 'new-gain') summary.newGain += 1;
      else if (verdict.verdict === 'unexpected-answer') summary.unexpectedAnswer += 1;
      else summary.ok += 1;
      items.push(verdict);
    }
    summary.fail = summary.criticalLost > 0 || summary.leak > 0;
    return { ok: true, summary, items };
  } catch { return { ok: false, summary: { total: 0, lost: 0, criticalLost: 0, leak: 0, drift: 0, newGain: 0, unexpectedAnswer: 0, ok: 0, fail: true }, items: [] }; }
}
