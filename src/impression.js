/**
 * 第 2 层 · 印象：认得的人（从账本认）+ 她对某人的印象（只有她自己的话才算）。
 * - 人从账本认：`source.person_id` 与 `audience.kind === 'person'` 的 `audience.id`（只认非空字符串），
 *   去重；lastSeq/lastTs 取最后出现的那条；按 personId 升序（普通字符串比较）。
 * - 印象只认她自己的话：来源 her、tags 含 `impression`，事件是 `think`（新写法）或 `utterance`/`action === 'say'`（旧写法）；
 *   恰有一个 `impression:<personId>` 主体标签；refs 非空字符串数组。
 *   别人说的话带 `impression` 标签也不进清单；改口靠后面 revise 的 refs 指回 id（多条取 seq 最大，同 seq 取后出现，旧印象留着）。
 * - 不出分、不扫句式；没印象 → 空数组；纯函数不改入参；坏条目 / getter / 撤销 Proxy 永不抛。
 */

export const IMPRESSION_TAG = 'impression';
export const IMPRESSION_SUBJECT_PREFIX = 'impression:';
const VERDICTS = new Set(['confirmed', 'refined', 'refuted']);
function verdictOf(tags) {
  if (!Array.isArray(tags)) return null;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (typeof tag === 'string' && VERDICTS.has(tag)) return tag;
  }
  return null;
}

function isPlainObject(value) { if (value === null || typeof value !== 'object') return false; try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; } }
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isStringArray(value) {
  try { if (!Array.isArray(value)) return false; for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false; return true; } catch { return false; }
}
const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };

function reasonOf(cause) {
  try { if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) { const { message } = cause; if (typeof message === 'string' && message !== '') return message; } } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
function safeSeq(event) { try { return event.seq; } catch { return undefined; } }
function bySeqThenIndex(a, b) { if (a.seq !== b.seq) return a.seq < b.seq ? -1 : 1; return a.index - b.index; }

/** 只留普通对象条目（稀疏数组 / null / 原始值跳过）；索引读取 getter 抛错 → 记一条 problems，永不抛。 */
function plainEvents(events, problems) {
  const list = [];
  try {
    if (!Array.isArray(events)) return list;
    const { length } = events;
    for (let i = 0; i < length; i += 1) {
      let event;
      try { event = events[i]; } catch (cause) { problems.push({ seq: undefined, why: `事件属性读取失败：${reasonOf(cause)}` }); continue; }
      if (isPlainObject(event)) list.push({ event, index: i });
    }
  } catch { /* 读不动的账本视图当作空 */ }
  return list;
}

/** 读来源 kind；null / 原始值视为没有来源（getter 抛错交给外层 try）。 */
function sourceKind(event) { const { source } = event; return source === null || source === undefined ? undefined : source.kind; }
const hasTag = (tags, tag) => Array.isArray(tags) && tags.includes(tag);
const failed = (problems, event, cause) => problems.push({
  seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}`,
});

/** 一条事件里能认出来的人：source.person_id 与 audience(kind === 'person').id，都只认非空字符串。 */
export function personIdsOf(event) {
  const ids = [];
  const source = event.source;
  if (source !== null && typeof source === 'object') {
    const personId = source.person_id;
    if (nonEmptyString(personId)) ids.push(personId);
  }
  const audience = event.audience;
  if (audience !== null && typeof audience === 'object' && audience.kind === 'person') {
    const id = audience.id;
    if (nonEmptyString(id)) ids.push(id);
  }
  return ids;
}

/**
 * 人物显示名：personId → 显示名（无原型对象）。扫可见事件里非 her 来源的 source.nickname / source.card；
 * 同一人各自保留最后见到的昵称与群名片，显示名取最后非空的 card 优先，否则 nickname；坏条目跳过、永不抛。
 */
export function personNames(events) {
  const fail = { ok: false, names: null };
  try {
    if (!Array.isArray(events)) return fail;
    const map = new Map();
    for (const { event } of plainEvents(events, [])) {
      try {
        const src = event.source;
        if (src === null || typeof src !== 'object' || Array.isArray(src) || src.kind === 'her') continue;
        const pid = src.person_id;
        if (!nonEmptyString(pid)) continue;
        const nickname = src.nickname, card = src.card;
        const hasNick = nonEmptyString(nickname), hasCard = nonEmptyString(card);
        if (!hasNick && !hasCard) continue;
        const cur = map.get(pid) || { nickname: null, card: null };
        if (hasNick) cur.nickname = nickname;
        if (hasCard) cur.card = card;
        map.set(pid, cur);
      } catch { /* 坏条目跳过 */ }
    }
    const names = Object.create(null);
    for (const [pid, cur] of map) {
      const name = cur.card !== null ? cur.card : cur.nickname;
      if (nonEmptyString(name)) names[pid] = name;
    }
    return { ok: true, names };
  } catch { return fail; }
}

/** 人物出现过的所有称呼：personId → Set(trim 后的 nickname/card)，用来把 about 从名字解析回 personId。永不抛。 */
export function personLabels(events) {
  const map = new Map();
  try {
    if (!Array.isArray(events)) return map;
    for (const { event } of plainEvents(events, [])) {
      try {
        const src = event.source;
        if (src === null || typeof src !== 'object' || Array.isArray(src) || src.kind === 'her') continue;
        const pid = src.person_id;
        if (!nonEmptyString(pid)) continue;
        const set = map.get(pid) || new Set();
        for (const raw of [src.nickname, src.card]) {
          if (nonEmptyString(raw)) set.add(raw.trim());
        }
        if (set.size > 0) map.set(pid, set);
      } catch { /* 坏条目跳过 */ }
    }
  } catch { /* 坏账本当空 */ }
  return map;
}

/** 认得的人清单 `{ people: [{ personId, lastSeq, lastTs }], problems }`，永不抛；按 personId 升序；同一人后出现的覆盖前面的（事件流顺序）。 */
export function peopleKnown(events) {
  const problems = [];
  const byPerson = new Map();
  for (const { event } of plainEvents(events, problems)) {
    try {
      const seq = event.seq;
      const ts = event.ts;
      for (const personId of personIdsOf(event)) {
        byPerson.set(personId, { personId, lastSeq: seq, lastTs: ts });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  const people = [...byPerson.values()]
    .sort((a, b) => (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0));
  return { people, problems };
}

/**
 * 印象清单 `{ items: [{ id, seq, ts, subject, body, refs, status, revisedBy? }], problems }`，永不抛；
 * 按 seq 升序；不带任何分数字段；没有印象 → items: []。
 * 修订只认规范 type=revise + verdict（confirmed 保留现行 / refined 用修订正文 / refuted 隐藏）；
 * 旧式无 verdict 的 revise 兼容标 revised；revision/judgment-revised 只进历史轨迹。
 */
export function impressions(events) {
  const items = [];
  const problems = [];
  const revises = [];
  const normative = [];
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const { id, seq, type, ts, body, refs, tags, action } = event;
      if (type === 'revise') {
        if (!Number.isInteger(seq) || !nonEmptyString(id) || !isStringArray(refs)) {
          problems.push({ seq, why: 'revise 事件不完整：需要整数 seq、非空字符串 id 与字符串数组 refs' });
        } else {
          const verdict = verdictOf(tags);
          if (verdict !== null) normative.push({ id, seq, refs: copyStrings(refs), index, verdict, body });
          else revises.push({ id, seq, refs: copyStrings(refs), index });
        }
      }
      const kind = sourceKind(event);
      if (kind !== 'her' || !hasTag(tags, IMPRESSION_TAG)) continue;
      // 新写法是 think（只记想法，不算她说过的话）；旧账里的 utterance/say 印象继续认。
      if (!(type === 'think' || type === 'utterance' || action === 'say')) continue;
      const subjects = [];
      for (let i = 0; i < tags.length; i += 1) {
        const tag = tags[i];
        if (typeof tag === 'string' && tag.startsWith(IMPRESSION_SUBJECT_PREFIX)) subjects.push(tag.slice(IMPRESSION_SUBJECT_PREFIX.length));
      }
      const why = !Number.isInteger(seq) ? 'seq 必须是整数'
        : !nonEmptyString(id) ? 'id 必须是非空字符串'
          : typeof ts !== 'string' ? 'ts 必须是字符串'
            : !nonEmptyString(body) ? '印象的 body 必须是非空字符串'
              : subjects.length !== 1 ? '印象必须恰有一个 impression:<personId> 主体标签'
                : !nonEmptyString(subjects[0]) ? 'impression:<personId> 的 personId 必须非空'
                  : !isStringArray(refs) || refs.length === 0 ? '印象必须带非空 refs（字符串数组，凭什么这么说）' : null;
      if (why !== null) { problems.push({ seq, why }); continue; }
      items.push({ id, seq, ts, subject: subjects[0], body, refs: copyStrings(refs), status: 'stated', index });
    } catch (cause) { failed(problems, event, cause); }
  }
  items.sort(bySeqThenIndex);
  for (const item of items) {
    let normBest = null;
    let normRefined = null;
    for (const rev of normative) {
      if (rev.seq <= item.seq || !rev.refs.includes(item.id)) continue;
      if (normBest === null || rev.seq > normBest.seq || (rev.seq === normBest.seq && rev.index > normBest.index)) normBest = rev;
      if (rev.verdict === 'refined' && nonEmptyString(rev.body)
        && (normRefined === null || rev.seq > normRefined.seq || (rev.seq === normRefined.seq && rev.index > normRefined.index))) normRefined = rev;
    }
    if (normBest !== null) {
      item.revisedBy = normBest.id;
      if (normBest.verdict === 'refuted') item.status = 'refuted';
      else if (normRefined !== null && normRefined.body !== item.body) {
        item.originalBody = item.body;
        item.body = normRefined.body;
      }
      continue;
    }
    let best = null;
    for (const rev of revises) {
      if (rev.seq <= item.seq || !rev.refs.includes(item.id)) continue;
      if (best === null || rev.seq > best.seq || (rev.seq === best.seq && rev.index > best.index)) best = rev;
    }
    if (best !== null) { item.status = 'revised'; item.revisedBy = best.id; }
  }
  return { items: items.map(({ index, ...rest }) => rest), problems };
}

/** 关于某个人的印象：subject 等于 personId 的条目；personId 非字符串 → []。永不抛。 */
export function impressionsAbout(events, personId) {
  if (typeof personId !== 'string') return [];
  return impressions(events).items.filter((item) => item.subject === personId);
}
