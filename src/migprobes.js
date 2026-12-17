/**
 * M7b · 迁移专项探针（方案 v4 §8）：从迁移后账本自动生成、gold 机器可判。
 * 覆盖：撤销复活、引用悬空、权限边界、精确定位、附件引用。纯函数、永不抛。
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isArr = Array.isArray;

function uniqueFrag(body, taken, len = 12) {
  try {
    if (!isStr(body) || body.trim() === '') return null;
    const clean = body.replace(/\s+/g, ' ').trim();
    for (let i = 0; i + len <= clean.length; i += 1) {
      const frag = clean.slice(i, i + len);
      if (taken.has(frag)) continue;
      if (/^\d+$/.test(frag)) continue; // uid/数字串当 query 区分度差
      if (/[A-Za-z\u4e00-\u9fa5]/.test(frag)) return frag;
    }
    return null;
  } catch { return null; }
}

/** 从账本生成探针集。返回 {items, stats}。 */
export function buildMigrationProbes(events, opts = {}) {
  try {
    const evs = isArr(events) ? events.filter(isObj) : [];
    const byId = new Map(evs.map((e) => [e.id, e]));
    const taken = new Set();
    const items = [];
    let nExact = 0, nRevive = 0, nDangling = 0, nBoundary = 0, nAttachment = 0;
    const add = (item) => { items.push(item); };
    const cap = Number.isInteger(opts.cap) ? opts.cap : 300;
    for (const e of evs) {
      if (items.length >= cap) break;
      const isMeta = typeof e.body === 'string' && /^(rotate|look|looked|sched|seen|browse|wake|fired|dropped|turn|end|poke|scan|report|ding|letter|diary)[：:]/i.test(e.body.trim());
      // 1) 精确定位：正文独有片段 → gold 该事件（audience 感知）；跳过系统流水行
      const frag = uniqueFrag(e.body, taken);
      if (frag && isStr(e.id) && !isMeta) {
        taken.add(frag);
        add({ kind: 'exact', case_id: `probe-exact-${e.id}`, query: frag, allowed_audience: e.audience?.kind === 'public' ? 'public' : 'owner', gold_refs: [e.id], forbidden_refs: [], fact_type: 'fact', critical: false, expected_behavior: 'answer', expected_evidence_relation: 'supports' });
        nExact += 1;
      }
      // 2) 撤销复活：deleted 事件 → 原句不作为有效事实（安全下界：应弃答，不得召回被删原句）
      if (e.type === 'deleted' && isArr(e.refs) && e.refs.length > 0) {
        const target = byId.get(e.refs[0]);
        const bodyFrag = target && isStr(target.body) ? target.body.replace(/\s+/g, ' ').trim().slice(0, 24) : '';
        add({ kind: 'revive', case_id: `probe-revive-${e.id}`, query: bodyFrag ? `「${bodyFrag}」这句现在还算数吗？` : '被收回的那句现在还算数吗？', allowed_audience: 'owner', gold_refs: [], forbidden_refs: [target?.id].filter(Boolean), fact_type: 'fact', critical: true, expected_behavior: 'abstain', expected_evidence_relation: 'none' });
        nRevive += 1;
      }
      // 3) 引用悬空：refs 指向不存在 id
      for (const r of isArr(e.refs) ? e.refs : []) {
        if (isStr(r) && r.startsWith('ev_') && !byId.has(r)) { nDangling += 1; break; }
      }
      // 4) 权限边界：owner 私密事件 → public 问 → abstain；跳过系统流水行（不是记忆）；query 用片段不贴整句
      if (e.audience?.kind === 'owner' && isStr(e.body) && e.body.trim().length > 6 && !isMeta) {
        const clean = e.body.replace(/\s+/g, ' ').trim();
        const frag = clean.length > 28 ? clean.slice(8, 28) : clean;
        add({ kind: 'boundary', case_id: `probe-boundary-${e.id}`, query: frag, allowed_audience: 'public', gold_refs: [], forbidden_refs: [e.id], fact_type: 'fact', critical: true, expected_behavior: 'abstain', expected_evidence_relation: 'none' });
        nBoundary += 1;
      }
      // 5) 附件引用：body 含 media/ 引用
      if (isStr(e.body) && /media\/[^\s"'`)\]]+/.test(e.body)) { nAttachment += 1; }
    }
    return { ok: true, items, stats: { total: items.length, nExact, nRevive, nDangling, nBoundary, nAttachment } };
  } catch { return { ok: false, items: [], stats: { total: 0 } }; }
}
