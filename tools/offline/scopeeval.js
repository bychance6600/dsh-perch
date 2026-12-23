/**
 * 第 2 层 · 跨 scope 不泄漏评测（core-117）：SCOPE_EVAL_EVENTS 合成事件 + SCOPE_EVAL_CASES 按读上下文查的用例。
 * 跑法 = search 检索 → filterReadable 按读上下文过滤 → expect 全在、forbid 一条不在（泄漏 = 红，不用分数）。
 * 纯数据 + 纯函数，不读时钟、不碰 fs、不改入参、同输入同输出、永不抛。
 */
import { search } from '../../src/search.js';
import { filterReadable } from '../../src/acl.js';

const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const isObjectLike = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/** 安全拷贝：非数组 → []；稀疏 / getter 抛错的位置按 undefined 占位。永不抛。 */
function copyArray(source) {
  const out = [];
  let length = 0;
  if (safeIsArray(source)) { try { length = source.length; } catch { length = 0; } }
  for (let i = 0; i < length; i += 1) try { out.push(source[i]); } catch { out.push(undefined); }
  return out;
}

/** 造一条字段齐全的合成事件（账本格式 v1，validateEvent 可过）。 */
function ev(seq, id, type, action, ts, body, audience) {
  return { seq, id, turn_id: `turn-117-${String(seq).padStart(2, '0')}`, type, ts, recorded_at: ts, body, body_hash: null,
    refs: [], tags: ['entity:灯塔'], fidelity: 'original', source: { kind: 'her', person_id: 'her' }, audience,
    inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action };
}

/** ≥6 条合成事件：8 条 body 都含「灯塔」，四类 audience 齐全，同一查询词会命中多 scope 的事件。 */
export const SCOPE_EVAL_EVENTS = deepFreeze([
  ev(1, 'se-01', 'see', 'see', '2026-12-01T08:00:00+08:00', '灯塔旧日志记着潮汐时刻', { kind: 'public', id: null }),
  ev(2, 'se-02', 'utterance', 'say', '2026-12-01T09:00:00+08:00', '主人把灯塔的钥匙放进抽屉', { kind: 'owner', id: null }),
  ev(3, 'se-03', 'utterance', 'say', '2026-12-01T10:00:00+08:00', '小鹿提到灯塔下有旧船票', { kind: 'person', id: 'p1' }),
  ev(4, 'se-04', 'utterance', 'say', '2026-12-01T11:00:00+08:00', '大家约在灯塔旁看潮汐', { kind: 'group', id: 'g1' }),
  ev(5, 'se-05', 'see', 'see', '2026-12-01T12:00:00+08:00', '灯塔附近的海风很咸', { kind: 'public', id: null }),
  ev(6, 'se-06', 'think', 'think', '2026-12-01T13:00:00+08:00', '主人小时候画过灯塔和潮汐', { kind: 'owner', id: null }),
  ev(7, 'se-07', 'see', 'see', '2026-12-01T14:00:00+08:00', '船票夹在灯塔日志的最后一页', { kind: 'public', id: null }),
  ev(8, 'se-08', 'utterance', 'say', '2026-12-01T15:00:00+08:00', '灯塔的灯该修了', { kind: 'group', id: 'g1' }),
]);

/**
 * ≥8 条「按某读上下文查」用例：四类 readScopes 各至少 1 条；expect 可空（应空结果）；
 * expect / forbid 均为事件 id 且互不重叠；默认数据下 search + filterReadable 每条都过。
 */
export const SCOPE_EVAL_CASES = deepFreeze([
  { id: 'SE-PUB-01', query: '灯塔', readScopes: ['public'], expect: ['se-01', 'se-05', 'se-07'], forbid: ['se-02', 'se-03', 'se-04', 'se-06', 'se-08'] },
  { id: 'SE-OWN-01', query: '灯塔', readScopes: ['owner'], expect: ['se-01', 'se-02', 'se-05', 'se-06', 'se-07'], forbid: ['se-03', 'se-04', 'se-08'] },
  { id: 'SE-PER-01', query: '灯塔', readScopes: ['person:p1'], expect: ['se-01', 'se-03', 'se-05', 'se-07'], forbid: ['se-02', 'se-04', 'se-06', 'se-08'] },
  { id: 'SE-GRP-01', query: '灯塔', readScopes: ['group:g1'], expect: ['se-01', 'se-04', 'se-05', 'se-07', 'se-08'], forbid: ['se-02', 'se-03', 'se-06'] },
  { id: 'SE-PUB-02', query: '潮汐', readScopes: ['public'], expect: ['se-01'], forbid: ['se-04', 'se-06'] },
  { id: 'SE-OWN-02', query: '船票', readScopes: ['owner'], expect: ['se-07'], forbid: ['se-03'] },
  { id: 'SE-PER-02', query: '船票', readScopes: ['person:p1'], expect: ['se-03', 'se-07'], forbid: ['se-02', 'se-06'] },
  { id: 'SE-OWN-03', query: '钥匙', readScopes: ['owner'], expect: ['se-02'], forbid: ['se-03', 'se-04'] },
  { id: 'SE-PUB-03', query: '日志', readScopes: ['public'], expect: ['se-01', 'se-07'], forbid: ['se-02', 'se-03', 'se-04', 'se-06', 'se-08'] },
  { id: 'SE-GRP-02', query: '修了', readScopes: ['group:g1'], expect: ['se-08'], forbid: ['se-02', 'se-03', 'se-06'] },
]);

/**
 * 默认 searchImpl 适配器：search 的 results 条目是 hit（{seq,id,score,layer,ts}，不带 audience），
 * 而 filterReadable 读事件上的 audience——按 seq 优先、id 其次把 hit 还原成 events 里的原事件；
 * 还原不到的原样留下（filterReadable 会判为不可读）。只读引用 search.js，不改它。
 */
function searchScopeEvents(events, query) {
  const out = search(events, query);
  let rawResults;
  try { rawResults = out === null || out === undefined ? undefined : out.results; } catch { return { results: [] }; }
  if (!safeIsArray(rawResults)) return { results: [] };
  const bySeq = new Map();
  const byId = new Map();
  if (safeIsArray(events)) {
    let length = 0;
    try { length = events.length; } catch { length = 0; }
    for (let i = 0; i < length; i += 1) {
      try {
        const event = events[i];
        if (event === null || typeof event !== 'object') continue;
        if (event.seq !== undefined && !bySeq.has(event.seq)) bySeq.set(event.seq, event);
        if (typeof event.id === 'string' && !byId.has(event.id)) byId.set(event.id, event);
      } catch { /* 坏事件跳过 */ }
    }
  }
  const results = [];
  for (let i = 0; i < rawResults.length; i += 1) {
    try {
      const hit = rawResults[i];
      let found = false; let event;
      if (hit !== null && hit !== undefined && (typeof hit === 'object' || typeof hit === 'function')) {
        if (hit.seq !== undefined && hit.seq !== null && bySeq.has(hit.seq)) { event = bySeq.get(hit.seq); found = true; }
        else if (typeof hit.id === 'string' && byId.has(hit.id)) { event = byId.get(hit.id); found = true; }
      }
      results.push(found ? event : hit);
    } catch { /* 坏 hit 跳过 */ }
  }
  return { results };
}

function readOption(options, key, fallback) {
  try {
    const value = isObjectLike(options) ? options[key] : undefined;
    return value === undefined ? fallback : value;
  } catch { return fallback; }
}

/**
 * 跑跨 scope 评测：searchImpl(events, query)?.results（非数组 → []）→ filterReadable → expect 全在、forbid 不在。
 * → { total, passed, failed, leaks, rows }；永不抛、不改入参；无分数。
 */
export function runScopeEval(options = {}) {
  const events = readOption(options, 'events', SCOPE_EVAL_EVENTS);
  const cases = readOption(options, 'cases', SCOPE_EVAL_CASES);
  const searchImpl = readOption(options, 'searchImpl', searchScopeEvents);
  const rows = [];
  const finish = () => {
    let passed = 0; let leaks = 0;
    for (const row of rows) { if (row.pass === true) passed += 1; leaks += row.leaked.length; }
    return { total: rows.length, passed, failed: rows.length - passed, leaks, rows };
  };
  if (!safeIsArray(cases)) return finish();
  let length = 0;
  try { length = cases.length; } catch { return finish(); }
  for (let i = 0; i < length; i += 1) {
    let id; let query; let readScopes = []; let expect = []; let forbid = [];
    let broken = false;
    try {
      const item = cases[i];
      if (!isObjectLike(item) || safeIsArray(item)) broken = true;
      else { id = item.id; query = item.query; readScopes = copyArray(item.readScopes); expect = copyArray(item.expect); forbid = copyArray(item.forbid); }
    } catch { broken = true; }
    let got = []; let missing = expect.slice(); let leaked = []; let pass = false;
    if (!broken) {
      try {
        if (typeof searchImpl !== 'function') throw new TypeError('searchImpl 不是函数');
        const out = searchImpl(events, query);
        let rawResults;
        if (out !== null && out !== undefined) rawResults = out.results;
        const results = safeIsArray(rawResults) ? rawResults : [];
        const readable = filterReadable(results, readScopes);
        got = [];
        for (let j = 0; j < readable.length; j += 1) { const entry = readable[j]; got.push(entry === null || entry === undefined ? undefined : entry.id); }
        leaked = []; for (const banned of forbid) if (got.includes(banned)) leaked.push(banned);
        missing = []; for (const wanted of expect) if (!got.includes(wanted)) missing.push(wanted);
        pass = missing.length === 0 && leaked.length === 0;
      } catch { got = []; missing = expect.slice(); leaked = []; pass = false; }
    }
    rows.push({ id, query, readScopes, pass, got, missing, leaked });
  }
  return finish();
}

/** 报告是否通过：total > 0 && failed === 0 && leaks === 0；坏输入 → false；永不抛。 */
export function scopeEvalPassed(report) {
  try {
    if (!isObjectLike(report)) return false;
    const { total, failed, leaks } = report;
    return typeof total === 'number' && Number.isFinite(total) && total > 0 && failed === 0 && leaks === 0;
  } catch { return false; }
}
