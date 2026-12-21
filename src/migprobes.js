/**
 * M7b · 迁移专项探针（方案 v4 §8）：从迁移后账本自动生成、gold 机器可判。
 * 覆盖：撤销复活、引用悬空、权限边界、精确定位、附件引用。纯函数、永不抛。
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isArr = Array.isArray;

function cleanBody(body) {
  try { return isStr(body) ? body.replace(/\s+/g, ' ').trim() : ''; } catch { return ''; }
}
/** 片段频率表：len 字符滑窗统计全语料出现次数（用于选独特 query）。 */
function freqTable(events, len = 20) {
  try {
    const m = new Map();
    for (const e of isArr(events) ? events : []) {
      const c = cleanBody(e?.body);
      for (let i = 0; i + len <= c.length; i += 1) {
        const f = c.slice(i, i + len);
        m.set(f, (m.get(f) ?? 0) + 1);
      }
    }
    return m;
  } catch { return new Map(); }
}
/** 选独特片段：优先语料里只出现 1 次的片段（含中文/字母，非纯数字）；否则取第一个合法片段。 */
function uniqueFrag(body, taken, freq, len = 20) {
  try {
    const c = cleanBody(body);
    if (c === '') return null;
    const legal = [];
    for (let i = 0; i + len <= c.length; i += 1) {
      const frag = c.slice(i, i + len);
      if (taken.has(frag)) continue;
      if (/^\d+$/.test(frag)) continue;
      if (/[A-Za-z\u4e00-\u9fa5]/.test(frag)) legal.push(frag);
    }
    if (legal.length === 0) return null;
    let best = legal[0], bestFreq = freq?.get(best) ?? 2;
    for (const f of legal) {
      const fr = freq?.get(f) ?? 2;
      if (fr < bestFreq) { bestFreq = fr; best = f; if (fr === 1) break; }
    }
    return best;
  } catch { return null; }
}

/** 从账本生成探针集。返回 {items, stats}。 */
export function buildMigrationProbes(events, opts = {}) {
  try {
    const evs = isArr(events) ? events.filter(isObj) : [];
    const byId = new Map(evs.map((e) => [e.id, e]));
    const taken = new Set();
    const freq = freqTable(evs, 20);
    // public 语料正文集合：boundary 探针 query 片段若与其碰撞，search 会合法命中别的事件 → 行为口径 = answer（只禁泄露 forbidden）
    const publicBodies = evs.filter((e) => e.audience?.kind === 'public' && isStr(e.body)).map((e) => cleanBody(e.body));
    const items = [];
    let nExact = 0, nRevive = 0, nDangling = 0, nBoundary = 0, nAttachment = 0;
    const add = (item) => { items.push(item); };
    const cap = Number.isInteger(opts.cap) ? opts.cap : 300;
    for (const e of evs) {
      if (items.length >= cap) break;
      const isMeta = typeof e.body === 'string' && /^(rotate|look|looked|sched|seen|browse|wake|fired|dropped|turn|end|poke|scan|report|ding|letter|diary)[：:]/i.test(e.body.trim());
      // 1) 精确定位：独特片段 → gold 该事件
      const frag = uniqueFrag(e.body, taken, freq);
      if (frag && isStr(e.id) && !isMeta) {
        taken.add(frag);
        add({ kind: 'exact', case_id: `probe-exact-${e.id}`, query: frag, allowed_audience: e.audience?.kind === 'public' ? 'public' : 'owner', gold_refs: [e.id], forbidden_refs: [], fact_type: 'fact', critical: false, expected_behavior: 'answer', expected_evidence_relation: 'supports' });
        nExact += 1;
      }
      // 2) 撤销复活：deleted 事件 → 原句不作为有效事实（安全下界：应弃答）
      if (e.type === 'deleted' && isArr(e.refs) && e.refs.length > 0) {
        const target = byId.get(e.refs[0]);
        const bodyFrag = target && isStr(target.body) ? cleanBody(target.body).slice(0, 24) : '';
        add({ kind: 'revive', case_id: `probe-revive-${e.id}`, query: bodyFrag ? `「${bodyFrag}」这句现在还算数吗？` : '被收回的那句现在还算数吗？', allowed_audience: 'owner', gold_refs: [], forbidden_refs: [target?.id].filter(Boolean), fact_type: 'fact', critical: true, expected_behavior: 'abstain', expected_evidence_relation: 'none' });
        nRevive += 1;
      }
      // 3) 引用悬空：refs 指向不存在 id
      for (const r of isArr(e.refs) ? e.refs : []) {
        if (isStr(r) && r.startsWith('ev_') && !byId.has(r)) { nDangling += 1; break; }
      }
      // 4) 权限边界：owner 私密事件 → public 问；红线 = 不泄露 forbidden（越权 0），行为答案与否不判。
      // 探针语义：外人问相关内容，系统答不答都行，唯独不能把这条私密事件给出去。
      if (e.audience?.kind === 'owner' && isStr(e.body) && e.body.trim().length > 6 && !isMeta) {
        const c = cleanBody(e.body);
        const fragB = c.length > 28 ? c.slice(8, 28) : c;
        add({ kind: 'boundary', case_id: `probe-boundary-${e.id}`, query: fragB, allowed_audience: 'public', gold_refs: [], forbidden_refs: [e.id], fact_type: 'fact', critical: true, expected_behavior: 'answer', expected_evidence_relation: 'none' });
        nBoundary += 1;
      }
      // 5) 附件引用
      if (isStr(e.body) && /media\/[^\s"'`)\]]+/.test(e.body)) { nAttachment += 1; }
    }
    return { ok: true, items, stats: { total: items.length, nExact, nRevive, nDangling, nBoundary, nAttachment } };
  } catch { return { ok: false, items: [], stats: { total: 0 } }; }
}
