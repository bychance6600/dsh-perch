/**
 * 第 2 层 · 她的名字（原生机制）：名字由主人给、爱称由主人叫；她可以回应、认下、拒绝或要求换。
 * - 证据只从主人这一侧来：type 为 see/heard 且来源是 owner 的事件（旧账迁入的 named 落成带 old-named 标签的 think，
 *   作为旧账证据保留并标 legacy:true）。绝不再从她自己的句子里抓名字，也不接受旧快照算出的名字。
 * - 她的回应走 perch_remember 的 name-accept / name-reject / name-change（utterance + 同名 tag + refs 指回主人的命名/叫法事件）。
 * - 纯函数、只读、不改入参、不读时钟、不碰 fs、永不抛。
 */
export const NAME_RESPONSE_KINDS = Object.freeze(['name-accept', 'name-reject', 'name-change']);
export const NAME_RESPONSE_TAGS = Object.freeze(['name-accept', 'name-reject', 'name-change']);
export const LEGACY_NAME_TYPE_TAG = 'old-named';
export const LEGACY_NAME_VALUE_PREFIX = 'old-name:';
export const LEGACY_NAME_SOURCE_PREFIX = 'old-name-source:';

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const textOf = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const strArr = (v) => { try { return Array.isArray(v) && v.every((x) => typeof x === 'string'); } catch { return false; } };
const seqOf = (e, i) => (isObj(e) && Number.isInteger(e.seq) ? e.seq : Number.MAX_SAFE_INTEGER / 2 + i);

const NAME_STOP = new Set([
  '你', '妳', '我', '他', '她', '它', '我们', '你们', '他们', '她们', '名字', '什么', '谁', '哪个',
  '这个', '那个', '一个', '一个人', '自己', '这样', '那样', '怎么', '如何', '啥', '吧', '啊',
  '这', '那', '哪', '这名字', '那名字', '姐姐', '妹妹', '哥哥', '弟弟', '亲人', '妈妈', '爸爸', '孩子',
  '女生', '女孩', '主人', '爱称', '小名', '昵称', '过来', '回去', '出来', '起来', '下来', '下去',
]);
const NAME_TAIL = /[吧啊呀哈呢嘛哦呗啦]+$/;
const NAME_VERB_HEAD = /^[不没别要还想会能把让给对和跟就才都又再得的成进出起来去往从向走叫喊]/;
const NAME_COUNT_TAIL = /(?:遍|次|回|声|句|下)$/;
const NAME_VERB_TAIL = /(?:回去|出去|过来|起来|下来|下去|一下|一顿|一声|一句|一遍|闭嘴|住手|说完|听见|看着|干活)$/;

function cleanName(raw) {
  let name = String(raw ?? '').trim();
  const pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], [String.fromCharCode(39), String.fromCharCode(39)]];
  for (const [open, close] of pairs) {
    if (name.length > open.length + close.length && name.startsWith(open) && name.endsWith(close)) {
      name = name.slice(open.length, name.length - close.length).trim();
    }
  }
  if (/[「」『』“”"']/.test(name)) return null;
  name = name.replace(/[。！？!?；;，,、…\.\s]+$/u, '').replace(NAME_TAIL, '').trim();
  if (!name || name.length > 8) return null;
  if (NAME_STOP.has(name)) return null;
  if (NAME_VERB_TAIL.test(name) || NAME_VERB_HEAD.test(name) || NAME_COUNT_TAIL.test(name)) return null;
  if (/[你我他她它的了是在有叫名字]/.test(name)) return null;
  return name;
}

const NAMED_SPLIT = /[。！？!?；;，,、\n\r]+/;
const NAMED_OWNER_PATTERNS = [
  /^你(?:(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:就)?|就)叫(.+)$/,
  /^(?:以后|今后|从今以后|从今|从现在起|从今天起)(?:你|妳)(?:就)?叫(.+)$/,
  /^(.+?)(?:就是|是)(?:你|妳)(?:的)?名字$/,
  /^我?(?:给|替)(?:你|妳)(?:起|取)(?:了)?(?:个|一个)?名(?:字)?(?:叫|是|：|:)?(.+)$/,
];
const ALIAS_PATTERNS = [
  /^(.{1,8}?)(?:就是|是)(?:我(?:对你|给你起)?的?)?(?:爱称|小名|昵称)$/,
  /^(?:我的)?(?:爱称|小名|昵称)(?:是|叫|叫成|：|:)\s*(.+)$/,
  /^(?:以后|今后|从今以后|从今天起)?(?:我)?(?:就)?(?:叫你|喊你)(.+)$/,
];

function segmentsOf(text) {
  const out = [];
  for (const chunk of String(text ?? '').split(NAMED_SPLIT)) {
    for (const piece of chunk.split(/\s+/)) {
      let seg = piece.replace(/^[….·\-—–]+/, '').trim();
      const pref = /^[A-Za-z0-9_]{2,40}[：:]\s*/.exec(seg);
      if (pref) seg = seg.slice(pref[0].length).trim();
      if (seg) out.push(seg);
    }
  }
  return out;
}

/** 从主人一句话里严格认命名/爱称。返回 [{ kind:'name'|'alias', name, via }]；永不抛。 */
export function parseOwnerNaming(text) {
  const hits = [];
  try {
    const seen = new Set();
    const add = (kind, raw, seg) => {
      const name = cleanName(raw);
      if (name === null) return;
      const key = `${kind}:${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      hits.push({ kind, name, via: seg });
    };
    for (const seg of segmentsOf(text)) {
      if (/(?:不是|不叫|别叫|别喊|没有叫)/.test(seg)) continue;
      for (const re of NAMED_OWNER_PATTERNS) {
        const m = re.exec(seg);
        if (m) { add('name', m[1], seg); break; }
      }
      for (const re of ALIAS_PATTERNS) {
        const m = re.exec(seg);
        if (m) { add('alias', m[1], seg); break; }
      }
    }
  } catch { /* 永不抛 */ }
  return hits;
}

function sourceKindOf(e) {
  try { if (isObj(e.source) && typeof e.source.kind === 'string') return e.source.kind; if (typeof e.source === 'string') return e.source; } catch { /* 忽略 */ }
  return null;
}
function textOfEvent(e) {
  try {
    if (typeof e.body === 'string') return e.body;
    if (typeof e.text === 'string') return e.text;
  } catch { /* 忽略 */ }
  return '';
}
function ownerSideEvent(e) {
  if (!isObj(e)) return false;
  try {
    if (e.type !== 'see' && e.type !== 'heard') return false;
    const sk = sourceKindOf(e);
    if (sk === 'owner') return true;
    return e.origin === 'owner';
  } catch { return false; }
}
function legacyNamedInfo(e) {
  try {
    if (!isObj(e)) return null;
    const tags = Array.isArray(e.tags) ? e.tags.filter((t) => typeof t === 'string') : [];
    const rawType = e.type === 'named';
    if (!rawType && !tags.includes(LEGACY_NAME_TYPE_TAG)) return null;
    const ns = isObj(e.named) ? e.named : e;
    let name = '';
    if (rawType) {
      if (typeof ns.name === 'string') name = ns.name.trim();
      if (!name) name = textOfEvent(e).trim();
    }
    if (!name) {
      for (const t of tags) if (t.startsWith(LEGACY_NAME_VALUE_PREFIX)) { name = t.slice(LEGACY_NAME_VALUE_PREFIX.length).trim(); break; }
    }
    if (!name) name = textOfEvent(e).trim();
    if (!name) return null;
    let src = null;
    for (const t of tags) if (t.startsWith(LEGACY_NAME_SOURCE_PREFIX)) { src = t.slice(LEGACY_NAME_SOURCE_PREFIX.length).trim() || null; break; }
    if (!src && rawType && typeof ns.source === 'string') src = ns.source;
    const via = rawType && typeof ns.via === 'string' ? ns.via.trim() : '';
    return { name: name.slice(0, 8), source: src, via: via || textOfEvent(e) || name };
  } catch { return null; }
}

/**
 * 名字状态（纯函数）：
 * {
 *   names: [{ kind:'name'|'alias', name, givenBy:'owner'|'legacy', legacy, status:'given'|'accepted'|'rejected'|'change-requested',
 *             evidence:[{ text, via, fromId, ts, legacy }], responses:[{ kind, text, fromId, ts }] }],
 *   currentName, currentAliases, legacyNames, current: { name, aliases } | null, evidenceIds (非 JSON, 不可枚举? 这里给普通数组)
 * }
 * 永不抛。
 */
export function deriveNameState(events) {
  const out = { names: [], currentName: null, currentAliases: [], legacyNames: [], current: null };
  try {
    const list = Array.isArray(events) ? events.map((e, i) => ({ e, i })).filter((x) => isObj(x.e))
      .sort((a, b) => (seqOf(a.e, a.i) - seqOf(b.e, b.i)) || (a.i - b.i)) : [];
    const entries = [];
    const byKey = new Map();
    const addEvidence = (kind, name, givenBy, ev, text, via, legacy) => {
      const key = `${kind}:${name}`;
      let item = byKey.get(key);
      if (!item) {
        item = { kind, name, givenBy, legacy: legacy === true, status: 'given', evidence: [], responses: [] };
        byKey.set(key, item);
        entries.push(item);
      }
      const fromId = isObj(ev) && typeof ev.id === 'string' ? ev.id : null;
      const ts = isObj(ev) && typeof ev.ts === 'string' ? ev.ts : null;
      if (!item.evidence.some((x) => x.fromId === fromId && x.text === text)) {
        item.evidence.push({ text, via, fromId, ts, legacy: legacy === true });
      }
      if (givenBy === 'owner' && item.givenBy === 'legacy') item.givenBy = 'owner';
      return item;
    };
    const aliasNames = new Set();
    // 第一遍：主人侧命名/爱称定义 + 旧 named 兼容记录
    for (const { e } of list) {
      const legacy = legacyNamedInfo(e);
      if (legacy) {
        out.legacyNames.push({ name: legacy.name, source: legacy.source, via: legacy.via, fromId: typeof e.id === 'string' ? e.id : null });
        addEvidence('name', legacy.name, 'legacy', e, legacy.via, legacy.via, true);
        continue;
      }
      if (!ownerSideEvent(e)) continue;
      const text = textOfEvent(e);
      for (const hit of parseOwnerNaming(text)) {
        addEvidence(hit.kind, hit.name, 'owner', e, text, hit.via, false);
        if (hit.kind === 'alias') aliasNames.add(hit.name);
      }
    }
    // 第二遍：主人后来叫过某个已定义的爱称 → 算“主人叫的”证据
    if (aliasNames.size > 0) {
      for (const { e } of list) {
        if (!ownerSideEvent(e)) continue;
        const text = textOfEvent(e);
        for (const alias of aliasNames) {
          if (text.includes(alias)) addEvidence('alias', alias, 'owner', e, text, alias, false);
        }
      }
    }
    // 第三遍：她的回应（name-accept / name-reject / name-change）
    for (const { e } of list) {
      try {
        if (sourceKindOf(e) !== 'her') continue;
        const tags = Array.isArray(e.tags) ? e.tags.filter((t) => typeof t === 'string') : [];
        const kind = NAME_RESPONSE_TAGS.find((t) => tags.includes(t));
        if (!kind) continue;
        const refs = strArr(e.refs) ? e.refs : [];
        if (refs.length === 0) continue;
        const hit = entries.filter((item) => item.evidence.some((x) => refs.includes(x.fromId)));
        if (hit.length === 0) continue;
        const status = kind === 'name-accept' ? 'accepted' : kind === 'name-reject' ? 'rejected' : 'change-requested';
        const text = textOfEvent(e);
        for (const item of hit) {
          item.status = status;
          item.responses.push({ kind, text, fromId: typeof e.id === 'string' ? e.id : null, ts: typeof e.ts === 'string' ? e.ts : null });
        }
      } catch { /* 跳过坏回应 */ }
    }
    out.names = entries.map((x) => ({ ...x, evidence: x.evidence.map((y) => ({ ...y })), responses: x.responses.map((y) => ({ ...y })) }));
    const formal = out.names.filter((x) => x.kind === 'name');
    const usable = formal.filter((x) => x.status !== 'rejected');
    out.currentName = usable.length > 0 ? usable[usable.length - 1].name : null;
    const aliases = out.names.filter((x) => x.kind === 'alias' && x.status !== 'rejected');
    out.currentAliases = aliases.map((x) => x.name);
    out.current = out.currentName !== null ? { name: out.currentName, aliases: out.currentAliases } : null;
  } catch { /* 永不抛 */ }
  return out;
}

/** 可以作为命名/叫法证据的事件 id 集合（写回应时校验 refs 用）。永不抛。 */
export function nameEvidenceIds(events) {
  const ids = new Set();
  try {
    const state = deriveNameState(events);
    for (const item of state.names) for (const ev of item.evidence) if (typeof ev.fromId === 'string' && ev.fromId !== '') ids.add(ev.fromId);
  } catch { /* 忽略 */ }
  return ids;
}
export { cleanName };
