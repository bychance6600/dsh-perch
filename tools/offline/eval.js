/**
 * 第 2 层 · 翻旧事 · B2 评测集（core-101）：合成事件流 EVAL_EVENTS + 「提问 → 期望事件 id」用例 EVAL_CASES，
 * 用 search 跑 runEval 逐条判召回；纯数据 + 纯函数，不读时钟、不碰 fs、不改入参、同输入同输出、永不抛。
 */
import { search } from '../../src/search.js';

const safeIsArray = (value) => { try { return Array.isArray(value); } catch { return false; } };
const isObjectLike = (value) => (typeof value === 'object' && value !== null) || typeof value === 'function';

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/** 造一条字段齐全的合成事件（对齐账本格式 v1，validateEvent 可过）。 */
function ev(seq, type, action, ts, body, over = {}) {
  const no = String(seq).padStart(2, '0');
  return {
    seq, id: `ev101-${no}`, turn_id: `turn-101-${no}`, type, ts, recorded_at: ts, body, body_hash: null,
    refs: over.refs ?? [], tags: over.tags ?? [], fidelity: 'original',
    source: over.source ?? (action === 'see' ? { kind: 'world', person_id: null } : { kind: 'her', person_id: 'her' }),
    audience: over.audience ?? { kind: 'owner', id: null },
    inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action,
  };
}

/** ≥16 条合成事件：专名/黑话（1–5）、时间邻域（6–10）、未闭合承诺（11–15）、改口链（16–19）。 */
export const EVAL_EVENTS = deepFreeze([
  ev(1, 'see', 'see', '2026-11-02T09:10:00+08:00', '在星港书店找到一本讲鲸落电台的旧杂志', { tags: ['entity:星港书店', 'entity:鲸落电台'] }),
  ev(2, 'utterance', 'say', '2026-11-03T20:00:00+08:00', '主人说「糖霜铺」的桂花糕比「猫饼干」好吃', { tags: ['entity:糖霜铺', 'entity:猫饼干'] }),
  ev(3, 'think', 'think', '2026-11-04T11:30:00+08:00', '我琢磨「翻肚皮」是主人那边的黑话，意思是认输', { tags: ['entity:翻肚皮'] }),
  ev(4, 'utterance', 'say', '2026-11-05T18:00:00+08:00', '晚霞像橘子汽水，我想把它画进日记', { tags: ['entity:橘子汽水'] }),
  ev(5, 'see', 'see', '2026-11-06T08:15:00+08:00', '楼下早点摊的豆浆配油条，摊主叫老周', { tags: ['entity:老周'] }),
  ev(6, 'do', 'do', '2026-11-07T14:00:00+08:00', '周六下午在车库修自行车，换了链条', { tags: ['entity:自行车'] }),
  ev(7, 'do', 'do', '2026-11-07T21:00:00+08:00', '周六晚上又去车库补轮胎，手上全是机油', { tags: ['entity:自行车'] }),
  ev(8, 'see', 'see', '2026-11-08T07:30:00+08:00', '周日清晨去河堤散步，看见有人在放风筝', { tags: ['entity:河堤'] }),
  ev(9, 'do', 'do', '2026-11-08T19:00:00+08:00', '周日傍晚在河堤捡到一枚蓝色玻璃珠', { tags: ['entity:河堤'] }),
  ev(10, 'utterance', 'say', '2026-11-09T10:00:00+08:00', '那天早上雨很大，阳台的薄荷被淋歪了', { tags: ['entity:薄荷'] }),
  ev(11, 'utterance', 'say', '2026-11-10T12:00:00+08:00', '答应主人周五一起去海边看日落', { tags: ['promise', 'entity:海边'] }),
  ev(12, 'utterance', 'say', '2026-11-11T12:30:00+08:00', '说好下周把借来的《海风集》还给图书馆', { tags: ['promise', 'entity:海风集'] }),
  ev(13, 'utterance', 'say', '2026-11-12T13:00:00+08:00', '约好冬至那天包韭菜饺子给主人吃', { tags: ['promise', 'entity:韭菜饺子'] }),
  ev(14, 'utterance', 'say', '2026-11-13T13:30:00+08:00', '承诺月底前整理完相册里的旧照片', { tags: ['promise', 'entity:相册'] }),
  ev(15, 'utterance', 'say', '2026-11-14T14:00:00+08:00', '打算明天给窗台的绿萝换个大花盆', { tags: ['promise', 'entity:绿萝'] }),
  ev(16, 'think', 'think', '2026-11-15T09:00:00+08:00', '我原先觉得阳台该改成书房，摆一张大木桌', { tags: ['entity:阳台'] }),
  ev(17, 'revise', 'think', '2026-11-16T09:00:00+08:00', '改口了：阳台不做书房，改成花房，种满绣球', { refs: ['ev101-16'], tags: ['entity:阳台'] }),
  ev(18, 'utterance', 'say', '2026-11-17T09:00:00+08:00', '我本来打算周末去看电影，后来觉得不如在家煮面', { tags: ['entity:电影'] }),
  ev(19, 'revise', 'say', '2026-11-18T09:00:00+08:00', '更正：周末不去看电影了，改去菜市场买青椒', { refs: ['ev101-18'], tags: ['entity:电影'] }),
]);

/** ≥30 条「提问 → 期望命中的事件 id」：专名/黑话 7、时间邻域 6、未闭合承诺 6、改口链 6、弃答 5。 */
export const EVAL_CASES = deepFreeze([
  { id: 'CASE-01', kind: 'proper-noun', query: '星港书店旧杂志', expect: ['ev101-01'] },
  { id: 'CASE-02', kind: 'proper-noun', query: '糖霜铺桂花糕', expect: ['ev101-02'] },
  { id: 'CASE-03', kind: 'proper-noun', query: '翻肚皮黑话', expect: ['ev101-03'] },
  { id: 'CASE-04', kind: 'proper-noun', query: '橘子汽水', expect: ['ev101-04'] },
  { id: 'CASE-05', kind: 'proper-noun', query: '早点摊豆浆油条', expect: ['ev101-05'] },
  { id: 'CASE-06', kind: 'proper-noun', query: '鲸落电台', expect: ['ev101-01'] },
  { id: 'CASE-07', kind: 'proper-noun', query: '猫饼干', expect: ['ev101-02'] },
  { id: 'CASE-08', kind: 'time-neighbor', query: '周六晚上补轮胎', expect: ['ev101-07'] },
  { id: 'CASE-09', kind: 'time-neighbor', query: '周日清晨放风筝', expect: ['ev101-08'] },
  { id: 'CASE-10', kind: 'time-neighbor', query: '周日傍晚玻璃珠', expect: ['ev101-09'] },
  { id: 'CASE-11', kind: 'time-neighbor', query: '早上雨大薄荷', expect: ['ev101-10'] },
  { id: 'CASE-12', kind: 'time-neighbor', query: '修自行车链条', expect: ['ev101-06'] },
  { id: 'CASE-13', kind: 'time-neighbor', query: '车库补轮胎机油', expect: ['ev101-07'] },
  { id: 'CASE-14', kind: 'open-promise', query: '答应海边看日落', expect: ['ev101-11'] },
  { id: 'CASE-15', kind: 'open-promise', query: '海风集还图书馆', expect: ['ev101-12'] },
  { id: 'CASE-16', kind: 'open-promise', query: '冬至包韭菜饺子', expect: ['ev101-13'] },
  { id: 'CASE-17', kind: 'open-promise', query: '月底整理相册旧照片', expect: ['ev101-14'] },
  { id: 'CASE-18', kind: 'open-promise', query: '绿萝换花盆', expect: ['ev101-15'] },
  { id: 'CASE-19', kind: 'open-promise', query: '周五海边日落', expect: ['ev101-11'] },
  { id: 'CASE-20', kind: 'revision-chain', query: '阳台书房', expect: ['ev101-16', 'ev101-17'] },
  { id: 'CASE-21', kind: 'revision-chain', query: '阳台花房绣球', expect: ['ev101-17'] },
  { id: 'CASE-22', kind: 'revision-chain', query: '更正菜市场青椒', expect: ['ev101-19'] },
  { id: 'CASE-23', kind: 'revision-chain', query: '本来打算', expect: ['ev101-18'] },
  { id: 'CASE-24', kind: 'revision-chain', query: '改口花房', expect: ['ev101-17'] },
  { id: 'CASE-25', kind: 'revision-chain', query: '在家煮面', expect: ['ev101-18'] },
  { id: 'CASE-26', kind: 'abstain', query: '火星探测器', expect: [] },
  { id: 'CASE-27', kind: 'abstain', query: '冰箱酸奶过期了吗', expect: [] },
  { id: 'CASE-28', kind: 'abstain', query: '量子计算机的散热难题', expect: [] },
  { id: 'CASE-29', kind: 'abstain', query: '企鹅在南极怎么孵蛋', expect: [] },
  { id: 'CASE-30', kind: 'abstain', query: '梦见会飞的鲸鱼', expect: [] },
]);

/**
 * 跑评测：逐条 searchImpl(events, case.query)，判 expect 是否都在结果 id 里（expect [] 要求结果为空）。
 * → { total, passed, failed, rows: [{ id, kind, query, pass, got, missing }] }；不抛、不改入参、确定性。
 */
export function runEval(options = {}) {
  const read = (key, fallback) => {
    try {
      if (!isObjectLike(options)) return fallback;
      const value = options[key];
      return value === undefined ? fallback : value;
    } catch { return fallback; }
  };
  const events = read('events', EVAL_EVENTS);
  const cases = read('cases', EVAL_CASES);
  const searchImpl = read('searchImpl', search);
  const rows = [];
  const emptyReport = () => ({ total: 0, passed: 0, failed: 0, rows });
  if (!safeIsArray(cases)) return emptyReport();
  let length = 0;
  try { length = cases.length; } catch { return emptyReport(); }

  for (let i = 0; i < length; i += 1) {
    let id; let kind; let query; let expect = [];
    try {
      const item = cases[i];
      if (isObjectLike(item)) {
        id = item.id; kind = item.kind; query = item.query;
        const raw = item.expect;
        if (safeIsArray(raw)) { expect = []; for (let j = 0; j < raw.length; j += 1) expect.push(raw[j]); }
      }
    } catch { id = undefined; kind = undefined; query = undefined; expect = []; }
    let got = []; let missing = expect.slice(); let pass = false;
    try {
      if (typeof searchImpl !== 'function') throw new TypeError('searchImpl 不是函数');
      const out = searchImpl(events, query);
      const rawResults = out === null || out === undefined ? undefined : out.results;
      const results = safeIsArray(rawResults) ? rawResults : [];
      got = [];
      for (let j = 0; j < results.length; j += 1) {
        const entry = results[j];
        got.push(entry === null || entry === undefined ? undefined : entry.id);
      }
      missing = expect.filter((wanted) => !got.includes(wanted));
      pass = expect.length === 0 ? got.length === 0 : missing.length === 0;
    } catch { got = []; missing = expect.slice(); pass = false; }
    rows.push({ id, kind, query, pass, got, missing });
  }
  let passed = 0;
  for (const row of rows) if (row.pass === true) passed += 1;
  return { total: rows.length, passed, failed: rows.length - passed, rows };
}

/** 从 runEval 报告里取出 pass === false 的项（新数组）；坏输入 → []。 */
export function failedCases(report) {
  const out = [];
  try {
    if (!isObjectLike(report)) return out;
    const rows = report.rows;
    if (!safeIsArray(rows)) return out;
    let length = 0;
    try { length = rows.length; } catch { return out; }
    for (let i = 0; i < length; i += 1) {
      let row;
      try { row = rows[i]; } catch { continue; }
      let failed = false;
      try { failed = isObjectLike(row) && row.pass === false; } catch { failed = false; }
      if (failed) out.push(row);
    }
  } catch { return []; }
  return out;
}
