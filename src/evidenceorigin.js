/**
 * 成长回看证据的同源识别（X2 / T-142 AC2）。
 * - 只沿事件 refs 里的明确来源引用回溯到最早可见出处；绝不按正文措辞合并。
 * - 判断/修订/offer 引用视为「关于」，不作为来源；已删、缺失、不可见、成环的来源不假定独立，也不泄漏正文。
 * - 只读派生：不读时钟、不碰 fs、不改入参；坏输入一律空结果，永不抛。
 * - 索引热路只对当前回看候选引用的少量证据沿 byId 逐跳回溯（每跳 O(1)），不整本扫描。
 */

const OFFER_TYPE = 'growth-review-offer';
const JUDGMENT_LIKE = new Set(['judgment', 'revise', 'revision', 'judgment-revised']);

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const typeOf = (e) => { try { return isObj(e) && typeof e.type === 'string' ? e.type : ''; } catch { return ''; } };
function isOfferEvent(e) { try { return isObj(e) && e.type === OFFER_TYPE && isObj(e.source) && e.source.kind === 'system'; } catch { return false; } }
function isDeletedEvent(e) { try { return isObj(e) && e.type === 'deleted'; } catch { return false; } }
function isJudgmentLike(e) { return JUDGMENT_LIKE.has(typeOf(e)); }
function isQuoteable(e) { return isObj(e) && !isOfferEvent(e) && !isDeletedEvent(e); }

/**
 * 解析一条事件的来源出处（只沿 byId 里可见的事件走）：
 * 返回 { id, originId, status, chain, unresolvedKey }。
 * status：self（无来源引用）/ resolved（走到更早可见出处）/ missing（引用了缺失或不可见来源）/
 * deleted（指向已删事件）/ cycle（来源成环）/ multi（多个不同来源无法唯一确认）。
 * originId 仅在 self/resolved 时非 null。
 * 只看来源集合、不取首项：refs 顺序不影响结果；重复同一 id 去重；判断/修订/offer 引用仍视为「关于」。
 */
export function resolveEvidenceOrigin(byId, id, deleted) {
  const miss = (status, chain, unresolvedKey) => ({ id, originId: null, status, chain, unresolvedKey });
  try {
    if (!(byId instanceof Map) || typeof id !== 'string' || id === '') return miss('missing', [], 'missing:' + String(id));
    const gone = deleted instanceof Set ? deleted : null;
    if (gone !== null && gone.has(id)) return miss('deleted', [id], 'deleted:' + id);
    const start = byId.get(id);
    if (!isObj(start)) return miss('missing', [], 'missing:' + id);
    if (isDeletedEvent(start)) return miss('deleted', [id], 'deleted:' + id);
    if (isOfferEvent(start)) return miss('missing', [], 'missing:' + id);
    const chain = [id];
    const visited = new Set([id]);
    let currentId = id;
    for (let guard = 0; guard < 64; guard += 1) {
      if (gone !== null && gone.has(currentId)) return miss('deleted', chain, 'deleted:' + currentId);
      const cur = byId.get(currentId);
      if (!isObj(cur)) return miss('missing', chain, 'missing:' + currentId);
      const refs = Array.isArray(cur.refs) ? cur.refs : [];
      const sources = [];
      let selfRef = false;
      for (const r of refs) {
        if (typeof r !== 'string' || r === '') continue;
        if (r === currentId || r === id) { selfRef = true; continue; } // 自环不是原始出处
        if (gone !== null && gone.has(r)) { sources.push(r); continue; }
        const target = byId.get(r);
        if (!isObj(target)) { sources.push(r); continue; } // 缺失/不可见也计入来源集合，不能当唯一
        if (isOfferEvent(target) || isJudgmentLike(target)) continue; // 引用判断/修订=关于，不是来源
        if (isDeletedEvent(target)) { sources.push(r); continue; }
        sources.push(r);
      }
      const uniq = [...new Set(sources)];
      if (selfRef) return miss('cycle', chain, 'cycle:' + [...visited].sort().join('|'));
      if (uniq.length === 0) return { id, originId: currentId, status: currentId === id ? 'self' : 'resolved', chain, unresolvedKey: null };
      if (uniq.length > 1) return miss('multi', chain, 'multi:' + id); // 多源无法唯一确认：逐条保守分列，不泄漏来源 id
      const nextId = uniq[0];
      if (visited.has(nextId)) {
        const cycleKey = [...visited].sort().join('|');
        return miss('cycle', chain, 'cycle:' + cycleKey);
      }
      visited.add(nextId);
      chain.push(nextId);
      currentId = nextId;
    }
    return miss('cycle', chain, 'cycle:' + [...visited].sort().join('|'));
  } catch {
    return miss('missing', [], 'missing:' + String(id));
  }
}

function groupEntries(byId, entries, deleted) {
  const groups = new Map();
  const order = [];
  for (const ent of entries) {
    let res;
    try { res = resolveEvidenceOrigin(byId, ent.id, deleted); } catch { res = { originId: null, status: 'missing', unresolvedKey: 'missing:' + ent.id }; }
    const key = res.originId !== null ? ('origin:' + res.originId) : ('unresolved:' + (res.unresolvedKey || ('missing:' + ent.id)));
    let g = groups.get(key);
    if (g === undefined) { g = { key, originId: res.originId, status: res.status, entries: [] }; groups.set(key, g); order.push(g); }
    g.entries.push(ent);
  }
  return order;
}

function tokenOf(byId, g, quote) {
  const first = g.entries[0];
  const count = g.entries.length;
  const ids = g.entries.map((e) => e.id);
  if (g.originId !== null) {
    if (count === 1) return '「' + first.text + '」';
    const rootEv = byId.get(g.originId);
    let rootText = null;
    if (isQuoteable(rootEv) && typeof quote === 'function') { try { rootText = quote(rootEv); } catch { rootText = null; } }
    const display = typeof rootText === 'string' && rootText !== '' ? rootText : first.text;
    const idPart = count <= 3 ? ('：' + ids.join('、')) : '';
    return '「' + display + '」（同源×' + count + '，出处 ' + g.originId + idPart + '）';
  }
  const reason = g.status === 'deleted' ? '来源已删除'
    : (g.status === 'cycle' ? '来源循环'
      : (g.status === 'multi' ? '多源待核' : '来源不可核对'));
  if (count === 1) return '「' + first.text + '」（' + reason + '）';
  const idPart = count <= 3 ? ('：' + ids.join('、')) : '';
  return '「' + first.text + '」（同源×' + count + '，' + reason + idPart + '）';
}

/** 把一组证据引用 id 渲染成同源去重/标注后的 token 数组（未被引用的 id 不出现，offer/已删不展示）。永不抛。 */
export function evidenceTokensOf(byId, ids, quote, opts) {
  try {
    if (!(byId instanceof Map) || typeof quote !== 'function' || !Array.isArray(ids)) return [];
    const deleted = isObj(opts) && opts.deleted instanceof Set ? opts.deleted : null;
    const entries = [];
    const seen = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
      if (deleted !== null && deleted.has(id)) continue;
      const e = byId.get(id);
      if (!isQuoteable(e)) continue;
      let text = null;
      try { text = quote(e); } catch { text = null; }
      if (typeof text !== 'string' || text === '') continue;
      seen.add(id);
      entries.push({ id, text });
    }
    if (entries.length === 0) return [];
    return groupEntries(byId, entries, deleted).map((g) => tokenOf(byId, g, quote));
  } catch { return []; }
}

/** 证据行文本：token 以「、」连接；无可用证据时返回 ''。永不抛。 */
export function evidenceTextOf(byId, ids, quote, opts) {
  try { return evidenceTokensOf(byId, ids, quote, opts).join('、'); } catch { return ''; }
}

/** 「之后的新材料」行文本：保持原有「」紧邻格式，同源条目去重/标注。materials 为 [{id,text}]。永不抛。 */
export function materialTextOf(byId, materials, quote, opts) {
  try {
    if (!(byId instanceof Map) || !Array.isArray(materials)) return '';
    const deleted = isObj(opts) && opts.deleted instanceof Set ? opts.deleted : null;
    const entries = [];
    const seen = new Set();
    for (const m of materials) {
      if (!isObj(m) || typeof m.id !== 'string' || m.id === '' || seen.has(m.id)) continue;
      if (typeof m.text !== 'string' || m.text === '') continue;
      if (deleted !== null && deleted.has(m.id)) continue;
      const e = byId.get(m.id);
      if (!isQuoteable(e)) continue;
      seen.add(m.id);
      entries.push({ id: m.id, text: m.text });
    }
    if (entries.length === 0) return '';
    return groupEntries(byId, entries, deleted).map((g) => tokenOf(byId, g, quote)).join('');
  } catch { return ''; }
}

export default { resolveEvidenceOrigin, evidenceTokensOf, evidenceTextOf, materialTextOf };
