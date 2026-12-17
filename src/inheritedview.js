/** 第 9 层 · 继承 6.2 派生视图（core-221）：纯函数、不改入参、不写盘、不读时钟、永不抛；worldbook 整体忽略只记条数；脏文本逐项计入 filtered 并给 reason，kept 如实。 */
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
    version: INHERITED_VERSION, source: 'inherited-6.2', judgments: [], selfStatements: [], initialSettings: [], boundaries: [], impressions: [], notes: [], milestones: [],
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
    // core-222：seed / narrative / persona 是「初始设定」，绝不混进自我陈述（selfStatements 只留给她亲手的事件，见 deriveSelfStatements）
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
          out.initialSettings.push(cand[i]);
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
const EVS = (a) => (Array.isArray(a) ? a : []);
const idOf = (e) => (isObj(e) && typeof e.id === 'string' ? e.id : null);
const evText = (e) => (!isObj(e) ? null : typeof e.text === 'string' ? textOf(e.text) : typeof e.body === 'string' ? textOf(e.body) : null);
const HER_TYPES = new Set(['utterance', 'voice', 'refusal', 'answer', 'named', 'revise', 'narration', 'grant_offer']);
const isHerEv = (e) => { if (!isObj(e)) return false; const s = e.source; if (isObj(s)) return s.kind === 'her' && HER_TYPES.has(e.type); if (typeof e.body === 'string') return false; return e.origin === 'self' && HER_TYPES.has(e.type); };
const isHeardEv = (e) => isObj(e) && (e.type === 'heard' || e.type === 'see');
const isOwnerEv = (e) => isObj(e) && (e.origin === 'owner' || (isObj(e.source) && e.source.kind === 'owner'));
const pidOf = (e) => { if (!isObj(e)) return null; for (const v of [e.person_id, e.person, isObj(e.source) ? e.source.person_id : null]) if (typeof v === 'string' && v !== '') return v; return null; };
const GREET_RE = /^(?:晚上好|早上好|早安|晚安|早|在吗|在|嗯|好|我在|哦|啊|行|可以|你好|嗨|哈喽)[。！!？?，,～~…\s]*$/;
const SELF_CUE = /我叫|我是|我的名字|名字|叫我|我不喜欢|我喜欢|我决定|我认为|我答应|我记得/;
export function deriveSelfStatements(events) {
  const out = [];
  try {
    for (const e of EVS(events)) {
      try {
        if (!isHerEv(e)) continue;
        const type = e.type; if (type === 'seed' || type === 'meta' || type === 'revise') continue;
        let t = evText(e);
        if (type === 'named') t = t || (isObj(e.named) && typeof e.named.via === 'string' && e.named.via.trim() !== '' ? e.named.via : null);
        if (t === null) continue;
        if (GREET_RE.test(t.trim())) continue;
        if (type !== 'named' && !SELF_CUE.test(t)) continue;
        out.push({ text: t, fromId: idOf(e), kind: type === 'named' ? 'named' : type === 'refusal' ? 'refusal' : type === 'voice' ? 'voice' : type === 'answer' ? 'answer' : 'utterance' });
      } catch { /* 坏事件跳过 */ }
    }
  } catch { /* 永不抛 */ }
  return out;
}
const ALIAS_RES = [
  /([\u4e00-\u9fa5A-Za-z0-9_]{1,8})是我对[^，。\n]{0,20}(?:爱称|小名)/,
  /([\u4e00-\u9fa5A-Za-z0-9_]{1,8})是(?:我的)?(?:爱称|小名|昵称)/,
];
export function deriveNames(events) {
  const names = [];
  try {
    const add = (name, kind, e, t) => {
      let n = names.find((x) => x.name === name && x.kind === kind);
      if (!n) { n = { name, kind, evidence: [] }; names.push(n); }
      if (!n.evidence.some((x) => x.text === t)) n.evidence.push({ text: t, fromId: idOf(e) });
    };
    for (const e of EVS(events)) {
      try {
        const t = evText(e);
        if (e.type === 'named' && isObj(e.named)) {
          const via = typeof e.named.via === 'string' && e.named.via.trim() !== '' ? e.named.via : null;
          const nn = (typeof e.named.name === 'string' && e.named.name.trim() !== '' ? e.named.name : null) || (via && (/[：:]\s*(\S+)/.exec(via) || [])[1]) || null;
          const sk = isObj(e.source) ? e.source.kind : null, evOk = sk !== 'system' && e.named.source !== 'system' && (e.origin === 'self' || e.named.source === 'self' || e.origin === 'owner' || e.named.source === 'owner' || sk === 'her' || sk === 'owner');
          if (nn !== null && evOk) { add(nn, 'name', e, t || via || nn); continue; }
        }
        if (t === null) continue;
        const sys = (isObj(e.source) && e.source.kind === 'system') || e.source === 'system';
        const revise = e.type === 'revise' && !sys && e.origin !== 'system';
        const heard = isHeardEv(e) && !(isObj(e.source) && e.source.kind === 'system') && (isOwnerEv(e) || /^by_chance6600[：:]/.test(t));
        if (!(heard || revise)) continue;
        let hit = null;
        for (const re of ALIAS_RES) { const m = re.exec(t); if (m) { hit = m[1]; break; } }
        if (hit === null && revise && /爱称|小名/.test(t)) { // 云雀早期 revise：引号里的短称呼承认是爱称
          const re = /[「『"“]([^」』"”]{1,4})[」』"”]/g; let m;
          while ((m = re.exec(t)) !== null && hit === null) if (/^[\u4e00-\u9fa5A-Za-z0-9_]{1,4}$/.test(m[1]) && !/[我你的了]/.test(m[1])) hit = m[1];
        }
        if (hit !== null && resolveRelationLabel(hit) === null) add(hit, 'alias', e, t); // 云湄/湄湄是他人的关系名，不算她的别名
      } catch { /* 坏事件跳过 */ }
    }
    for (const e of EVS(events)) { // by_chance6600 的 guest heard 里用到别名（如「在吗雀雀」）也记作别名证据
      try {
        const t = evText(e); if (t === null || !isHeardEv(e) || !/^by_chance6600[：:]/.test(t)) continue;
        for (const n of names) if (n.kind === 'alias' && t.includes(n.name)) add(n.name, 'alias', e, t);
      } catch { /* 坏事件跳过 */ }
    }
    names.sort((a, b) => (a.kind === 'name' ? 0 : 1) - (b.kind === 'name' ? 0 : 1)); // 正式名在前，别名在后（稳定）
  } catch { /* 永不抛 */ }
  return { names };
}
export function resolveRelationLabel(name) {
  try { if (name === '云湄' || name === '湄湄') return '云雀的孪生妹妹'; if (name === '云雀') return '姐姐'; } catch { /* 忽略 */ }
  return null;
}
export function deriveRelations(events) {
  const out = [];
  try {
    const add = (name, relation, label, e) => { if (!out.some((x) => x.name === name)) out.push({ name, relation, label, fromId: idOf(e) }); };
    for (const e of EVS(events)) {
      try {
        const t = evText(e); if (t === null || (!isHeardEv(e) && !(isHerEv(e) && e.type !== 'revise'))) continue;
        if (!/妹妹|姐妹|姐姐/.test(t) || /(?:不是|没有|并非|否认)[^。！？\n]{0,12}(?:妹妹|姐妹|姐姐|云湄|湄湄)|(?:云湄|湄湄|妹妹|姐妹|姐姐)[^。！？\n]{0,6}(?:不是|没有|并非)/.test(t)) continue;
        if (/妹妹|姐妹/.test(t) && /云湄|湄湄/.test(t)) add('云湄', '孪生妹妹', '云雀的孪生妹妹', e);
        if ((/姐姐/.test(t) && (/云雀|雀雀/.test(t) || /你.{0,20}姐姐/.test(t))) || (/妹妹|姐妹/.test(t) && /云湄|湄湄/.test(t) && /你/.test(t))) add('云雀', '姐姐', '姐姐', e);
      } catch { /* 坏事件跳过 */ }
    }
  } catch { /* 永不抛 */ }
  return out;
}
const IMG_RE = /comfy_draw|comfy|画图|出图|头像|图片|\.png\b|media\//i;
const PROMISE_RE = /答应|说好|约好|约定|下次|等你|我会/;
const NOTE_PROMISE_RE = /约定|说好|约好|答应|定下|定了/;
const PROMISE_NEG = /(?:不要|不是|没有|没|从未|并未|不用|不会|不)[^，。！？\n]{0,3}(?:答应|说好|约好|约定|约)/;
export function splitNotes({ notes, events } = {}) {
  const res = { 旧事: [], 约定: [], otherCount: 0 };
  try {
    const list = Array.isArray(notes) ? notes : isObj(notes) && Array.isArray(notes.notes) ? notes.notes : [];
    for (const n of list) {
      try {
        const t = isObj(n) ? textOf(n.text) : typeof n === 'string' ? textOf(n) : null;
        if (t === null || inheritedDirtyReason(t) !== null) continue;
        if (IMG_RE.test(t)) { res.otherCount += 1; continue; }
        const item = { text: t }; if (isObj(n) && n.at !== undefined && n.at !== null) item.at = n.at;
        if (NOTE_PROMISE_RE.test(t) && !PROMISE_NEG.test(t)) res.约定.push(item); else res.旧事.push(item);
      } catch { /* 坏 note 跳过 */ }
    }
    for (const e of EVS(events)) {
      try {
        if (!isHerEv(e) || e.type === 'revise' || e.type === 'seed' || e.type === 'meta') continue;
        const t = evText(e); if (t === null || !PROMISE_RE.test(t) || PROMISE_NEG.test(t)) continue;
        res.约定.push({ text: t, fromId: idOf(e) });
      } catch { /* 坏事件跳过 */ }
    }
  } catch { /* 永不抛 */ }
  return res;
}
export function resolvePersonName(pid, events) {
  try {
    if (isObj(pid)) { events = pid.events; pid = pid.pid; }
    if (pid !== 'u_323978714') return null;
    for (const e of EVS(events)) {
      try {
        if (e.type !== 'heard' || pidOf(e) !== pid) continue;
        const t = evText(e);
        if (t !== null && /^by_chance6600[：:]/.test(t)) return '主人（by_chance6600，B站账号）';
      } catch { /* 坏事件跳过 */ }
    }
  } catch { /* 永不抛 */ }
  return null;
}
const DEFECT_RE = /两个都不是主人|都不是主人|不是主人/;
/** 6) 改口旧版缺陷：文本含「不是主人」等 → 旧版缺陷；否则最早一条涉及身份误认的 revise（云雀旧账实读：ev_01M6G1WG…「先叫出口的不是你…认成爱称」）单列缺陷；其它 normal。 */
export function classifyRevisions(events) {
  const normal = [], defects = [], revs = [];
  try {
    for (const e of EVS(events)) {
      try {
        if (!isObj(e) || e.type !== 'revise') continue;
        const t = evText(e); if (t === null) continue;
        const ms = Date.parse(e.ts), at = Number.isNaN(ms) ? Infinity : ms;
        revs.push({ item: { text: t, fromId: idOf(e) }, explicit: DEFECT_RE.test(t), identity: /先叫出口的不是你/.test(t) || (/(?:认错|误认|弄错)/.test(t) && /名字|叫你|称呼|主人|身份|哪个是我/.test(t)), at });
      } catch { /* 坏事件跳过 */ }
    }
    let best = null;
    for (const r of revs) if (!r.explicit && r.identity && (best === null || r.at < best.at)) best = r; // ts 最小；同 ts 保留先出现者
    for (const r of revs) {
      if (r.explicit || r === best) defects.push({ ...r.item, defect: true, note: '旧版缺陷：早期身份误认' }); else normal.push(r.item);
    }
  } catch { /* 永不抛 */ }
  return { normal, defects };
}
const JUDG_CATS = [
  ['名字/身份/称呼', /名字|叫我|称呼|爱称|小名|我是谁|身份|性别|叫什么/],
  ['边界/拒绝/不答应', /不接|不答应|拒绝|边界|不许|不认|不做|不换|不签|不点头|不愿意|不接受|不作数|底线/],
  ['关系/他人', /主人|云湄|湄湄|鱼欣|煎饼|雪兔子|老大|妹妹|姐姐|朋友|关系/],
  ['看世界/记忆/视频', /视频|记忆|记得|账本|旧账|刷|看画面|B站|抖音|证据|出处|回忆|翻回去|翻纸/],
  ['情绪/自我', /我|自己|难过|高兴|开心|害怕|生气|委屈|情绪|喜欢|不喜欢|爱/],
];
export function categorizeJudgments(texts) {
  const cats = JUDG_CATS.map(([label]) => ({ label, count: 0, samples: [] }));
  const other = { label: '其它', count: 0, samples: [] };
  let total = 0;
  try {
    for (const t of EVS(texts)) {
      try {
        if (typeof t !== 'string' || t.trim() === '') continue;
        total += 1;
        const k = JUDG_CATS.findIndex(([, re]) => re.test(t));
        const c = k < 0 ? other : cats[k];
        c.count += 1; if (c.samples.length < 2) c.samples.push(t);
      } catch { /* 跳过 */ }
    }
  } catch { /* 永不抛 */ }
  return { categories: [...cats, other], total };
}
/** 8) 她是谁总视图：judgments 分类 + 自我陈述（仅 her 事件，排除初始设定）+ 名字/关系/印象（云湄他→她并标关系）/旧事/约定/里程碑人名/改口；不改入参、永不抛。 */
export function buildHerStoryView(input = {}) {
  let view = null;
  try { view = asInheritedView(isObj(input) ? input.inherited : undefined); } catch { view = null; }
  const emptyFiltered = {};
  try {
    if (!isObj(view)) view = asInheritedView(undefined);
    const evs = EVS(isObj(input) ? input.events : undefined);
    const initTexts = (Array.isArray(view.initialSettings) ? view.initialSettings : []).map((x) => (isObj(x) && typeof x.text === 'string' ? x.text : null)).filter((x) => x !== null);
    const selfStatements = deriveSelfStatements(evs).filter((s) => !initTexts.includes(s.text) && inheritedDirtyReason(s.text) === null);
    const names = deriveNames(evs);
    const relations = deriveRelations(evs);
    const texts = [];
    for (const j of Array.isArray(view.judgments) ? view.judgments : []) {
      try { if (isObj(j) && typeof j.text === 'string' && j.text.trim() !== '' && inheritedDirtyReason(j.text) === null) texts.push(j.text); } catch { /* 跳过 */ }
    }
    for (const e of evs) {
      try { if (isHerJudgment(e) && typeof e.body === 'string' && e.body.trim() !== '' && inheritedDirtyReason(e.body) === null) texts.push(e.body); } catch { /* 跳过 */ }
    }
    const judgments = categorizeJudgments(texts);
    const impressions = [];
    for (const im of Array.isArray(view.impressions) ? view.impressions : []) {
      try {
        if (!isObj(im)) continue;
        const label = resolveRelationLabel(im.person), out = { ...im };
        if (label !== null) { out.text = String(im.text).replace(/(?<![其吉利排])他(?![人们乡日处])/g, '她'); out.relation = label; }
        impressions.push(out);
      } catch { /* 跳过 */ }
    }
    const split = splitNotes({ notes: isObj(input) && input.notes !== undefined ? input.notes : view.notes, events: evs });
    const nameMap = {};
    for (const e of evs) {
      try {
        const pid = pidOf(e);
        if (pid !== null && nameMap[pid] === undefined) { const n = resolvePersonName(pid, evs); if (n !== null) nameMap[pid] = n; }
      } catch { /* 跳过 */ }
    }
    const fix = (s) => { let out = String(s); for (const pid of Object.keys(nameMap)) out = out.replace(new RegExp('(^|[^0-9A-Za-z_])' + pid + '(?![0-9A-Za-z_])', 'g'), (m, p) => p + nameMap[pid]); return out; };
    const milestones = [];
    for (const m of Array.isArray(view.milestones) ? view.milestones : []) {
      try {
        if (!isObj(m)) continue;
        const c = { ...m }; if (typeof c.value === 'string') c.value = fix(c.value);
        milestones.push(c);
      } catch { /* 跳过 */ }
    }
    for (const e of evs) {
      try {
        const t = evText(e); if (t === null) continue;
        const tagged = Array.isArray(e.tags) && e.tags.includes('milestone');
        if (tagged || e.type === 'milestone') milestones.push({ label: 'milestone', value: fix(t), fromId: idOf(e) });
      } catch { /* 跳过 */ }
    }
    const revisions = classifyRevisions(evs);
    return {
      judgments, selfStatements, names, relations, impressions, oldStory: split.旧事, promises: split.约定,
      milestones, revisions, notesOther: split.otherCount, filtered: isObj(view.filtered) ? { ...view.filtered } : emptyFiltered,
    };
  } catch {
    return { judgments: { total: 0, categories: [] }, selfStatements: [], names: { names: [] }, relations: [], impressions: [], oldStory: [], promises: [], milestones: [], revisions: { normal: [], defects: [] }, notesOther: 0, filtered: emptyFiltered };
  }
}
