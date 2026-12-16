/**
 * 第 9 层 · 继承 6.2 派生视图（core-221）：把 inherited-6.2/derived-6.2 接进新「她是谁」派生。
 * 纯函数：不改入参、不写盘、不读时钟、永不抛；worldbook 整体忽略（只记条数，不进任何 section）；
 * 脏文本（错名「把音量拧小」、云雀/云湄混写、同一个人）逐项计入 filtered 并给 reason，kept 计数如实。
 */
import { isHerJudgment } from './ledgerimport.js';
import { selfPage } from './selfpage.js';
export const INHERITED_VERSION = 'inherited-6.2:v1';
const DIRTY_RULES = Object.freeze([
  [/把音量拧小/, 'wrong-name'],
  [/我叫云雀|我是云雀|云雀是我/, 'name-mixed'],
  [/云雀就是云湄|云湄就是云雀|同一个人/, 'same-person'],
]);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const textOf = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);
/** 脏文本的 reason；不脏（或非字符串）返回 null。core-221 审查：同条同时含云雀+云湄（不用「就是」）或把音量拧小与任一名混写 → mixed-identities。 */
export function inheritedDirtyReason(text) {
  if (typeof text !== 'string') return null;
  const q = text.includes('云雀'), m = text.includes('云湄'), w = text.includes('把音量拧小');
  if ((q && m) || (w && (q || m))) return 'mixed-identities';
  for (const [re, why] of DIRTY_RULES) if (re.test(text)) return why;
  return null;
}
export function isDirtyInheritedText(text) { return inheritedDirtyReason(text) !== null; }
function emptyView() {
  return {
    version: INHERITED_VERSION, source: 'inherited-6.2', judgments: [], selfStatements: [], boundaries: [], impressions: [], notes: [], milestones: [],
    filtered: { beliefs: 0, selfStatements: 0, boundaries: 0, impressions: 0, notes: 0, worldbookIgnored: 0, reasons: { beliefs: [], selfStatements: [], boundaries: [], impressions: [], notes: [] } },
    counts: { judgmentsKept: 0, impressionsKept: 0, impressionsPeople: 0, notesKept: 0, selfKept: 0, worldbookIgnored: 0,
      judgmentsTotal: 0, peopleTotal: 0, impressionsNonEmpty: 0, notesTotal: 0, selfTotal: 0, boundariesTotal: 0 },
  };
}
const arrOf = (v) => (Array.isArray(v) ? v : null);
const valuesOf = (v) => (Array.isArray(v) ? v : isObj(v) ? Object.values(v) : null);
export function buildInheritedView(input) {
  const out = emptyView();
  try {
    const args = isObj(input) ? input : {};
    let model = null;
    try { model = isObj(args.snapshot) && isObj(args.snapshot.model) ? args.snapshot.model : null; } catch { model = null; }
    const drop = (sect, reason, extra) => { out.filtered[sect] += 1; out.filtered.reasons[sect].push({ ...extra, reason }); };
    const fail = (sect, reason) => out.filtered.reasons[sect].push({ index: null, reason });
    const take = (sect, text, extra) => { const why = inheritedDirtyReason(text); if (why !== null) { drop(sect, why, extra); return false; } return true; };
    // core-221 审查 NOTE2：具体来源/文件/坏因（missing:snapshot-6.2.json / bad-json:people-6.2.json）写进 reasons
    const errOf = (key) => (isObj(args.errors) && typeof args.errors[key] === 'string' && args.errors[key] !== '' ? args.errors[key] : args[key] === undefined ? 'missing-input' : 'bad-input');
    // beliefs → judgments
    try {
      const list = model ? arrOf(model.beliefs) : null;
      if (!list) { fail('beliefs', model ? 'bad-input' : errOf('snapshot')); } else {
        out.counts.judgmentsTotal = list.length;
        for (let i = 0; i < list.length; i += 1) {
          try {
            const b = list[i], text = isObj(b) ? textOf(b.text) : null;
            if (text === null) { drop('beliefs', 'invalid-text', { index: i }); continue; }
            if (!take('beliefs', text, { index: i })) continue;
            const item = { text, from: 'beliefs' };
            if (typeof b.status === 'string') item.status = b.status;
            if (typeof b.confidence === 'number' && Number.isFinite(b.confidence)) item.confidence = b.confidence;
            out.judgments.push(item);
          } catch { drop('beliefs', 'bad-item', { index: i }); }
        }
      }
    } catch { fail('beliefs', 'bad-input'); }
    // seed / narrative / persona → selfStatements（不输出 name）
    try {
      if (!model) { fail('selfStatements', errOf('snapshot')); } else {
        const cand = [];
        const seed = textOf(model.seed); if (seed !== null) cand.push({ text: seed, from: 'seed' });
        let narr = null; try { narr = isObj(model.narrative) ? textOf(model.narrative.text) : textOf(model.narrative); } catch { narr = null; }
        if (narr !== null) cand.push({ text: narr, from: 'narrative' });
        let per = null; try { per = typeof model.persona === 'string' ? textOf(model.persona) : isObj(model.persona) ? textOf(model.persona.text) : null; } catch { per = null; }
        if (per !== null) cand.push({ text: per, from: 'persona' });
        out.counts.selfTotal = cand.length;
        for (let i = 0; i < cand.length; i += 1) {
          if (!take('selfStatements', cand[i].text, { index: i, from: cand[i].from })) continue;
          out.selfStatements.push(cand[i]);
        }
      }
    } catch { fail('selfStatements', 'bad-input'); }
    // refusals → boundaries
    try {
      const list = model ? arrOf(model.refusals) : null;
      if (!list) { fail('boundaries', model ? 'bad-input' : errOf('snapshot')); } else {
        out.counts.boundariesTotal = list.length;
        for (let i = 0; i < list.length; i += 1) {
          try {
            const r = list[i], text = isObj(r) ? textOf(r.what) : null;
            if (text === null) { drop('boundaries', 'invalid-text', { index: i }); continue; }
            if (!take('boundaries', text, { index: i })) continue;
            out.boundaries.push({ text, from: 'refusals' });
          } catch { drop('boundaries', 'bad-item', { index: i }); }
        }
      }
    } catch { fail('boundaries', 'bad-input'); }
    // people.people → impressions
    try {
      const list = isObj(args.people) ? valuesOf(args.people.people) : arrOf(args.people);
      if (!list) { fail('impressions', args.people === undefined ? errOf('people') : 'bad-input'); } else {
        out.counts.peopleTotal = list.length;
        for (let i = 0; i < list.length; i += 1) {
          try {
            const p = list[i]; if (!isObj(p)) { drop('impressions', 'bad-item', { index: i }); continue; }
            const text = textOf(p.impression); if (text === null) continue;
            out.counts.impressionsNonEmpty += 1;
            const person = textOf(p.name) || textOf(p.id) || null;
            if (!take('impressions', text, { person })) continue;
            out.impressions.push({ person, text, count: typeof p.impressionCount === 'number' && Number.isFinite(p.impressionCount) ? p.impressionCount : null });
          } catch { drop('impressions', 'bad-item', { index: i }); }
        }
        out.counts.impressionsPeople = new Set(out.impressions.map((x) => x.person).filter((x) => x !== null)).size;
      }
    } catch { fail('impressions', 'bad-input'); }
    // notes.notes → notes
    try {
      const list = isObj(args.notes) ? arrOf(args.notes.notes) : arrOf(args.notes);
      if (!list) { fail('notes', args.notes === undefined ? errOf('notes') : 'bad-input'); } else {
        out.counts.notesTotal = list.length;
        for (let i = 0; i < list.length; i += 1) {
          try {
            const n = list[i], text = isObj(n) ? textOf(n.text) : textOf(n);
            if (text === null) { drop('notes', 'invalid-text', { index: i }); continue; }
            if (!take('notes', text, { index: i })) continue;
            const item = { text };
            if (isObj(n) && n.at !== undefined && n.at !== null) item.at = n.at;
            out.notes.push(item);
          } catch { drop('notes', 'bad-item', { index: i }); }
        }
      }
    } catch { fail('notes', 'bad-input'); }
    // milestones（stage/stageName/day；不含 name）
    try {
      if (model) {
        if (model.stage !== undefined && model.stage !== null) out.milestones.push({ label: 'stage', value: model.stage });
        const stageName = textOf(model.stageName);
        if (stageName !== null && inheritedDirtyReason(stageName) === null) out.milestones.push({ label: 'stageName', value: stageName });
        if (typeof model.day === 'number' && Number.isFinite(model.day)) out.milestones.push({ label: 'day', value: model.day });
      }
    } catch { /* 忽略 */ }
    // worldbook 整体忽略，只记条数
    try {
      let wb = null;
      if (Array.isArray(args.worldbook)) wb = args.worldbook;
      else if (isObj(args.worldbook) && Array.isArray(args.worldbook.entries)) wb = args.worldbook.entries;
      const n = wb ? wb.length : 0;
      out.filtered.worldbookIgnored = n; out.counts.worldbookIgnored = n;
    } catch { /* 忽略 */ }
    out.counts.judgmentsKept = out.judgments.length;
    out.counts.impressionsKept = out.impressions.length;
    out.counts.notesKept = out.notes.length;
    out.counts.selfKept = out.selfStatements.length;
  } catch { /* 永不抛：返回已累积的部分 */ }
  return out;
}
/** 已是视图（有 counts 对象 + judgments 数组）就原样用；否则当原始入参建视图。永不抛。 */
export function asInheritedView(inherited) {
  try { if (isObj(inherited) && isObj(inherited.counts) && Array.isArray(inherited.judgments)) return inherited; } catch { /* 落到重建 */ }
  return buildInheritedView(inherited);
}
/** 新事件派生（selfpage） + 继承视图：judgments 只含 her 的 judgment 事件 + inherited.judgments；impressions/notes 来自继承。永不抛。 */
export function selfPageWithInherited({ events, inherited } = {}) {
  let page = { statements: [], boundaries: [], milestones: [] };
  try { const p = selfPage(events); if (isObj(p)) page = p; } catch { /* 空页 */ }
  const view = asInheritedView(inherited);
  const judgments = [];
  try {
    const evs = Array.isArray(events) ? events : [];
    for (const e of evs) {
      try {
        if (!isHerJudgment(e) || typeof e.body !== 'string' || e.body.trim() === '') continue;
        const item = { text: e.body, from: 'event' };
        if (typeof e.id === 'string') item.id = e.id;
        if (Number.isInteger(e.seq)) item.seq = e.seq;
        judgments.push(item);
      } catch { /* 跳过坏项 */ }
    }
  } catch { /* 跳过 */ }
  judgments.push(...view.judgments);
  return {
    statements: Array.isArray(page.statements) ? page.statements : [], boundaries: Array.isArray(page.boundaries) ? page.boundaries : [],
    milestones: Array.isArray(page.milestones) ? page.milestones : [], judgments,
    impressions: Array.isArray(view.impressions) ? view.impressions : [], notes: Array.isArray(view.notes) ? view.notes : [], inherited: view,
  };
}
