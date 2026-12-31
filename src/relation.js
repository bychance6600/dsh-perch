/**
 * 第 2 层 · 她是谁算法③：关系三样（范围/许可/扛过）+ 手上的东西（承诺/没回的问题）。
 * relationSignals：只认 her + counts + `scope:`/`permit:`/`survived:` 标签（值 trim 后非空），personId 取
 *   audience.id 或 source.person_id（非字符串 → null）；seq 升序（同 seq 输入顺序、同事件标签顺序）；无分、不去重。
 * openItems：her 的 promise / question，没被后面的（seq 更大）任意来源事件用 refs 指回 + 关闭标签清掉的；seq 升序、无分无计数。
 * relationAudit：{ scope, permit, survived, promises, questions }。
 * 纯函数：不读时钟、不碰 fs、不改入参；坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 只进 problems 或跳过，永不抛。
 */
import { contactRecordsOf, contactStatus } from './contactgate.js';
const COUNTS_TAG = 'counts';
const PROMISE_CLOSE = ['promise-fulfilled', 'promise-dropped'];
const QUESTION_CLOSE = ['question-answered', 'question-dropped'];
const SIGNALS = [['scope', 'scope:'], ['permit', 'permit:'], ['survived', 'survived:']];
const ITEM_KINDS = ['promise', 'question'];

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
function isStringArray(value) {
  if (!Array.isArray(value)) return false;
  try { for (let i = 0; i < value.length; i += 1) if (typeof value[i] !== 'string') return false; return true; } catch { return false; }
}
const copyStrings = (value) => { const out = []; for (let i = 0; i < value.length; i += 1) out.push(value[i]); return out; };
function reasonOf(cause) {
  try {
    if (cause !== null && (typeof cause === 'object' || typeof cause === 'function')) {
      const { message } = cause;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch { /* 落到下面兜底 */ }
  try { return String(cause); } catch { return '（无法显示的异常）'; }
}
const safeSeq = (event) => { try { return event.seq; } catch { return undefined; } };
const failed = (problems, event, cause) => problems.push({ seq: safeSeq(event), why: `事件属性读取失败：${reasonOf(cause)}` });
const bySeqThenIndex = (a, b) => (a.seq !== b.seq ? (a.seq < b.seq ? -1 : 1) : a.index - b.index);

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
function sourceKind(event) {
  const source = event.source;
  return source === null || source === undefined ? undefined : source.kind;
}
const hasTag = (tags, tag) => Array.isArray(tags) && tags.includes(tag);

/** 从标签里认出 `scope:` / `permit:` / `survived:` 前缀；值在冒号后（去掉首尾空白）。 */
function signalOf(tag) {
  if (typeof tag !== 'string') return null;
  for (const [kind, prefix] of SIGNALS) if (tag.startsWith(prefix)) return { kind, value: tag.slice(prefix.length).trim() };
  return null;
}

/** 关系三样清单 `{ scope, permit, survived, problems }`，永不抛；按 seq 升序；不带任何分数字段。 */
export function relationSignals(events) {
  const problems = [];
  const collected = { scope: [], permit: [], survived: [] };
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const source = event.source;
      const kind = source === null || source === undefined ? undefined : source.kind;
      if (kind !== 'her') continue;
      const tags = event.tags;
      if (!Array.isArray(tags) || !tags.includes(COUNTS_TAG)) continue;
      const signals = [];
      let badValue = false;
      for (const tag of tags) {
        const signal = signalOf(tag);
        if (signal === null) continue;
        if (signal.value === '') { badValue = true; continue; }
        signals.push(signal);
      }
      if (signals.length === 0 && !badValue) continue;
      const { id, seq } = event;
      if (!Number.isInteger(seq) || !nonEmptyString(id)) {
        problems.push({ seq, why: '关系信号事件不完整：需要整数 seq 与非空字符串 id' });
        continue;
      }
      if (badValue) problems.push({ seq, why: '关系信号标签的值必须非空：scope:/permit:/survived: 冒号后需要 trim 后非空的文本' });
      if (signals.length === 0) continue;
      const audience = event.audience;
      const raw = audience !== null && typeof audience === 'object' && audience.kind === 'person'
        ? audience.id : (source.person_id ?? null);
      const personId = typeof raw === 'string' ? raw : null;
      for (let pos = 0; pos < signals.length; pos += 1) {
        const { kind: which, value } = signals[pos];
        collected[which].push({ id, seq, personId, value, index, pos });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  const out = {};
  for (const [which] of SIGNALS) {
    collected[which].sort((a, b) => bySeqThenIndex(a, b) || (a.pos - b.pos));
    out[which] = collected[which].map(({ index, pos, ...rest }) => rest);
  }
  return { scope: out.scope, permit: out.permit, survived: out.survived, problems };
}

const noteCloser = (map, id, seq) => { const current = map.get(id); if (current === undefined || seq > current) map.set(id, seq); };
const isClosed = (map, item) => { const lastSeq = map.get(item.id); return lastSeq !== undefined && lastSeq > item.seq; };

/** 手上的东西 `{ promises, questions, problems }`，永不抛；按 seq 升序；无分、无计数。 */
export function openItems(events) {
  const problems = [];
  const candidates = { promise: [], question: [] };
  const closers = { promise: new Map(), question: new Map() };
  for (const { event, index } of plainEvents(events, problems)) {
    try {
      const tags = event.tags;
      const closesPromise = hasTag(tags, PROMISE_CLOSE[0]) || hasTag(tags, PROMISE_CLOSE[1]);
      const closesQuestion = hasTag(tags, QUESTION_CLOSE[0]) || hasTag(tags, QUESTION_CLOSE[1]);
      if (closesPromise || closesQuestion) {
        const { seq, refs } = event;
        if (!Number.isInteger(seq) || !isStringArray(refs)) {
          problems.push({ seq, why: '关闭标记事件不完整：需要整数 seq 与字符串数组 refs' });
        } else {
          for (const ref of refs) {
            if (closesPromise) noteCloser(closers.promise, ref, seq);
            if (closesQuestion) noteCloser(closers.question, ref, seq);
          }
        }
      }
      if (sourceKind(event) !== 'her') continue;
      for (const which of ITEM_KINDS) {
        if (!hasTag(tags, which)) continue;
        const { id, seq, ts, body, refs } = event;
        const why = !Number.isInteger(seq) ? 'seq 必须是整数'
          : !nonEmptyString(id) ? 'id 必须是非空字符串'
            : typeof ts !== 'string' ? 'ts 必须是字符串'
              : !nonEmptyString(body) ? `${which} 的 body 必须是非空字符串`
                : refs !== undefined && !isStringArray(refs) ? 'refs 必须是字符串数组' : null;
        if (why !== null) { problems.push({ seq, why }); continue; }
        candidates[which].push({ id, seq, ts, body, refs: refs === undefined ? [] : copyStrings(refs), index });
      }
    } catch (cause) { failed(problems, event, cause); }
  }
  const keep = (which) => {
    candidates[which].sort(bySeqThenIndex);
    return candidates[which].filter((item) => !isClosed(closers[which], item)).map(({ index, ...rest }) => rest);
  };
  return { promises: keep('promise'), questions: keep('question'), problems };
}

/** 关系一页：三样 + 手上的东西，五个清单，无分、无任何汇总计数。 */
export function relationAudit(events) {
  const signals = relationSignals(events);
  const items = openItems(events);
  return {
    scope: signals.scope, permit: signals.permit, survived: signals.survived,
    promises: items.promises, questions: items.questions,
  };
}

// ---------------------------------------------------------------------------
// P4-E：接回与投递拆开（只读投影，永不抛、不改入参、无分数、不靠词表造承诺）。
//
// 状态口径（与 backlog/2026-12-30-p4-design.md §6 对应）：
// - 入站：queued=排队未递（只有渠道入站，没有交给宿主/认领的证据）；delivered=已递（有真实交付/回应证据）；
//   unknown=待核（缺可回放入站标识或受众，不猜收件人）。忙/超时不会留下 delivered 证据，所以不会被写成她忽略。
// - 承诺：pending-resume=待接回（她明确记 promise，refs 关联原入站与确已表达的稍后答复；先记后发用同回合可信结果补齐）；
//   claimed=已认领接回但未结；fulfilled=已实际接上且有对应可信投递结果；dropped=明确取消/放下；
//   deferred=免打扰等暂缓（不自动取消，恢复后复核）；blocked=硬停；unknown=未知挂待核（含多入站/缺键/兑现无投递）；
//   general=没有原入站的普通承诺（不排成联系任务）；internal=有原入站但没有任何已表达回复证据。
// - 桥受理/拟稿/已发到对方都不等于对方已看，也不等于承诺已兑现；只有 delivered 投递结果 + 承诺关闭才算 fulfilled。
// - 接回认领证据来自 wake-context-selected 的 candidate:recent-relationship-event:resume:<promiseRoot>；
//   对应 wake-outcome abandoned 的认领不算（送交前没真正 followup）。同回合只认领一次由读侧按当前未结认领判断。
// - 缺可回放入站标识（无 channel/account/msg 键）或受众不成立时只进 unknown，不给行动资格、不猜收件人。
// ---------------------------------------------------------------------------
const RESUME_REF_PREFIX = 'resume:';
const DELIVERY_TYPES = new Set(['speech-intent', 'delivery-attempt', 'delivery-result', 'delivery-corrected']);
const PROMISE_CLOSE_EVENTS = new Set(['promise-fulfilled', 'promise-dropped']);

function tagsArray(event) {
  try { const t = event.tags; return Array.isArray(t) ? t : []; } catch { return []; }
}
function hasTagOf(tags, tag) { try { return tags.includes(tag); } catch { return false; } }
function tagValueOf(tags, prefix) {
  try {
    for (const t of tags) if (typeof t === 'string' && t.startsWith(prefix)) {
      const rest = t.slice(prefix.length);
      if (rest !== '') return rest;
    }
  } catch { /* 坏 tags */ }
  return null;
}
function auditAudience(a) {
  try {
    if (!isPlainObject(a)) return null;
    if (a.kind === 'owner') return { kind: 'owner', id: null };
    if ((a.kind === 'person' || a.kind === 'group') && nonEmptyString(a.id)) return { kind: a.kind, id: a.id.trim() };
    if (a.kind === 'public') return { kind: 'public', id: null };
  } catch { /* 坏受众 */ }
  return null;
}
function auditAudienceText(a) {
  if (a === null || a === undefined) return null;
  if (a.kind === 'owner') return 'owner';
  if (a.kind === 'public') return 'public';
  if ((a.kind === 'person' || a.kind === 'group') && nonEmptyString(a.id)) return a.kind + ':' + a.id;
  return null;
}
// 主人私聊：渠道入站的受众是 person:<ownerId>，而她的回发目标/她自己的话受众记成 owner；两者视为同一收件人。
function audienceMatchesGroup(aud, g) {
  const a = auditAudienceText(aud), b = auditAudienceText(g && g.audience);
  if (a === null || b === null) return false;
  if (a === b) return true;
  if (g.sourceKind === 'owner' && ((a === 'owner' && b.startsWith('person:')) || (b === 'owner' && a.startsWith('person:')))) return true;
  return false;
}
function refsArray(event) {
  try { return isStringArray(event.refs) ? copyStrings(event.refs) : []; } catch { return []; }
}
function seqOf(event) { try { return Number.isInteger(event.seq) ? event.seq : null; } catch { return null; } }
function pairKeyOf(id) {
  return typeof id === 'string' ? id.replace(/:(intent|attempt|result|corrected(?::\d+)?)$/, '') : null;
}
function outcomeOfBody(body) {
  if (typeof body !== 'string' || !body.startsWith('outcome:')) return null;
  const v = body.slice(8);
  return v === '' ? null : v;
}

/** P4-E 只读投影：从账本事件重建入站/承诺的接回状态。纯函数、永不抛、不改入参。 */
export function resumeProjection(events) {
  const problems = [];
  const unknown = [];
  try {
    const sorted = plainEvents(events, problems).slice().sort(bySeqThenIndex);
    const list = sorted.map((x) => x.event);
    const byId = new Map();
    for (const e of list) { try { if (typeof e.id === 'string' && e.id !== '' && !byId.has(e.id)) byId.set(e.id, e); } catch { /* skip */ } }
    const addUnknown = (kind, id, why) => { unknown.push({ kind, id: typeof id === 'string' ? id : null, why }); };

    // 1) 渠道入站：按原消息键去重，合并保留各 id；缺键/受众不成立只待核，不猜收件人。
    const inboundGroups = [];
    const byKey = new Map();
    const inboundByRef = new Map();
    for (const e of list) {
      try {
        if (e.type !== 'utterance') continue;
        const tags = tagsArray(e);
        if (!hasTagOf(tags, 'inbound')) continue;
        if (sourceKind(e) === 'her') continue;
        const channel = tagValueOf(tags, 'channel:');
        const account = tagValueOf(tags, 'account:');
        const msg = tagValueOf(tags, 'msg:');
        const key = channel !== null && account !== null && msg !== null ? `${channel}|${account}|${msg}` : null;
        const id = typeof e.id === 'string' && e.id !== '' ? e.id : null;
        const aud = auditAudience(e.audience);
        const audienceOk = aud !== null && aud.kind !== 'public';
        const seq = seqOf(e);
        let group = key !== null && audienceOk ? byKey.get(key) : undefined;
        if (group === undefined) {
          group = {
            key: key !== null && audienceOk ? key : null, ids: [], recordId: id, body: typeof e.body === 'string' ? e.body : '',
            audience: key !== null && audienceOk ? aud : null, source: e.source ?? null, firstSeq: seq, ts: typeof e.ts === 'string' ? e.ts : null,
            sourceKind: sourceKind(e) ?? null,
            delivered: false, deliveredBy: [], replies: [], state: 'queued', actionable: key !== null && audienceOk,
            reasons: [], internal: { pairs: new Map(), allEvents: [] },
          };
          inboundGroups.push(group);
          if (key !== null && audienceOk) byKey.set(key, group);
          if (id === null || key === null || !audienceOk) {
            group.state = 'unknown';
            const why = id === null ? 'missing-record-id' : (key === null ? 'missing-message-key' : 'missing-valid-audience');
            group.reasons.push(why);
            addUnknown('inbound', id, why);
          }
        }
        if (id !== null && !group.ids.includes(id)) group.ids.push(id);
        if (id !== null && !inboundByRef.has(id)) inboundByRef.set(id, group);
      } catch (cause) { failed(problems, e, cause); }
    }
    for (const g of inboundGroups) {
      try { if (g.key !== null && !inboundByRef.has(g.key)) inboundByRef.set(g.key, g); } catch { /* skip */ }
    }

    // 2) 投递/回应证据：只把「真正交付到宿主/对方」的证据算已递；auto-reply 投递事件按原 recordId 关联。
    const inboundOfEvent = (e) => {
      try {
        const rid = typeof e.id === 'string' ? e.id : '';
        if (!rid.startsWith('auto-reply:')) return null;
        let best = null;
        for (const g of inboundGroups) {
          for (const id of g.ids) {
            if (typeof id === 'string' && id !== '' && rid.startsWith('auto-reply:' + id + ':') && (best === null || id.length > best.id.length)) best = { g, id };
          }
        }
        return best;
      } catch { return null; }
    };
    const markDelivered = (g, by) => {
      try { if (!g.deliveredBy.includes(by)) g.deliveredBy.push(by); g.delivered = true; } catch { /* skip */ }
    };
    for (const e of list) {
      try {
        const tags = tagsArray(e);
        const marker = tagValueOf(tags, 'inbound-delivered:');
        if (marker !== null) {
          const g = inboundByRef.get(marker);
          if (g) markDelivered(g, typeof e.id === 'string' ? e.id : marker);
        }
        // 任何人/她的事件显式指回原入站（记事、承诺、选择等）都证明这条入站已被看到。
        for (const r of refsArray(e)) {
          const g = inboundByRef.get(r);
          if (g) markDelivered(g, typeof e.id === 'string' ? e.id : r);
        }
        if (!DELIVERY_TYPES.has(e.type)) continue;
        const hit = inboundOfEvent(e);
        if (!hit) continue;
        markDelivered(hit.g, typeof e.id === 'string' ? e.id : 'delivery');
        const pairKey = pairKeyOf(e.id);
        if (pairKey === null) continue;
        let pair = hit.g.internal.pairs.get(pairKey);
        if (!pair) { pair = { pairKey, intent: null, attempt: null, result: null, corrected: [], firstSeq: null }; hit.g.internal.pairs.set(pairKey, pair); }
        const seq = seqOf(e);
        if (pair.firstSeq === null || (seq !== null && seq < pair.firstSeq)) pair.firstSeq = seq;
        if (e.type === 'speech-intent') { if (pair.intent === null) pair.intent = e; }
        else if (e.type === 'delivery-attempt') { if (pair.attempt === null) pair.attempt = e; }
        else if (e.type === 'delivery-result') { if (pair.result === null) pair.result = e; }
        else if (e.type === 'delivery-corrected') pair.corrected.push(e);
      } catch (cause) { failed(problems, e, cause); }
    }
    // 3) 为每条入站整理回复对（outcome 只认最终可信结果；attempt 无 result 按 delivery_unknown）。
    const herUtterances = list.filter((e) => { try { return e.type === 'utterance' && sourceKind(e) === 'her' && typeof e.body === 'string'; } catch { return false; } });
    const findUtteranceFor = (body, g, nearSeq) => {
      try {
        let best = null, bestDist = Infinity;
        for (const u of herUtterances) {
          if (u.body !== body || !audienceMatchesGroup(u.audience, g)) continue;
          const d = nearSeq !== null && seqOf(u) !== null ? Math.abs(seqOf(u) - nearSeq) : Infinity;
          if (best === null || d < bestDist) { best = u; bestDist = d; }
        }
        return best;
      } catch { return null; }
    };
    for (const g of inboundGroups) {
      try {
        const pairs = [];
        for (const p of g.internal.pairs.values()) {
          let outcome = null;
          if (p.corrected.length > 0) outcome = outcomeOfBody(p.corrected[p.corrected.length - 1].body);
          if (outcome === null && p.result !== null) outcome = outcomeOfBody(p.result.body);
          if (outcome === null && p.attempt !== null) outcome = 'delivery_unknown';
          const replyBody = p.intent !== null && typeof p.intent.body === 'string' ? p.intent.body : (p.attempt !== null && typeof p.attempt.body === 'string' ? p.attempt.body : '');
          const utt = replyBody !== '' ? findUtteranceFor(replyBody, g, p.firstSeq) : null;
          pairs.push({ base: p.pairKey, seq: p.firstSeq, body: replyBody, outcome: outcome === null ? 'delivery_unknown' : outcome, delivered: outcome === 'delivered', utteranceId: utt ? utt.id : null, intentId: p.intent ? p.intent.id : null });
        }
        pairs.sort((a, b) => ((a.seq ?? 0) - (b.seq ?? 0)));
        g.replies = pairs.map((p) => ({ id: p.utteranceId !== null ? p.utteranceId : (p.intentId || p.base), body: p.body, seq: p.seq, outcome: p.outcome, delivered: p.delivered }));
        if (g.state !== 'unknown') g.state = g.delivered ? 'delivered' : 'queued';
      } catch { /* skip */ }
    }

    // 4) 她的明确承诺：先按原入站键 + promise 根关联，再核对“已表达稍后答复”和关闭/取消/暂缓。
    const contactRecords = contactRecordsOf(list);
    const promises = [];
    for (const e of list) {
      try {
        if (sourceKind(e) !== 'her' || e.type !== 'utterance' || !hasTagOf(tagsArray(e), 'promise')) continue;
        const root = typeof e.id === 'string' && e.id !== '' ? e.id : null;
        if (root === null) { addUnknown('promise', null, 'missing-promise-id'); continue; }
        const refs = refsArray(e);
        const seq = seqOf(e);
        const groups = [];
        for (const r of refs) { const g = inboundByRef.get(r); if (g && !groups.includes(g)) groups.push(g); }
        const item = {
          root, body: typeof e.body === 'string' ? e.body : '', seq, ts: typeof e.ts === 'string' ? e.ts : null,
          audience: null, inboundKey: null, inboundId: null, inboundIds: [], original: null,
          laterReplyId: null, laterReplyBody: null, deliveryOutcome: null,
          state: 'general', claimed: false, claimIds: [], closedBy: null, reason: null,
        };
        if (groups.length === 0) {
          // 一般承诺可在相关处境回看，不都排成联系任务。
          promises.push(item);
          continue;
        }
        if (groups.length > 1) {
          item.state = 'unknown'; item.reason = 'multiple-inbounds';
          addUnknown('promise', root, 'multiple-inbounds');
          promises.push(item);
          continue;
        }
        const g = groups[0];
        item.audience = g.audience; item.inboundKey = g.key; item.inboundId = g.ids[0] ?? null; item.inboundIds = g.ids.slice(); item.original = g.body;
        if (g.key === null || !g.actionable || g.state === 'unknown') {
          item.state = 'unknown'; item.reason = 'inbound-not-replayable';
          addUnknown('promise', root, 'inbound-not-replayable');
          promises.push(item);
          continue;
        }
        // 关闭/取消：必须指回这个 promise 根才生效。
        const closures = [];
        for (const c of list) {
          try {
            const cs = seqOf(c);
            if (cs === null || seq === null || cs <= seq) continue;
            const ct = tagsArray(c);
            if (!refsArray(c).includes(root)) continue;
            const isClose = PROMISE_CLOSE_EVENTS.has(c.type) || hasTagOf(ct, 'promise-fulfilled') || hasTagOf(ct, 'promise-dropped');
            const isRefusal = c.type === 'refusal' || hasTagOf(ct, 'refusal');
            if (isClose || isRefusal) closures.push({ e: c, dropped: hasTagOf(ct, 'promise-dropped') || isRefusal, fulfilled: hasTagOf(ct, 'promise-fulfilled') });
          } catch { /* skip */ }
        }
        const droppedBy = closures.find((c) => c.dropped && !c.fulfilled);
        const fulfilledBy = closures.find((c) => c.fulfilled);
        if (droppedBy && fulfilledBy) { item.state = 'unknown'; item.reason = 'conflicting-closures'; addUnknown('promise', root, 'conflicting-closures'); promises.push(item); continue; }
        if (droppedBy) { item.state = 'dropped'; item.closedBy = droppedBy.e.id ?? null; promises.push(item); continue; }

        // 已表达的稍后答复：优先 refs 指回的她的回复；其次同回合（先记后发）可信投递；再次记录前的最后已投递回复。
        const deliveredPairs = g.replies.filter((p) => p.delivered);
        let later = null;
        for (const r of refs) {
          if (r === root) continue;
          const u = byId.get(r);
          if (!u || u.type !== 'utterance' || sourceKind(u) !== 'her' || typeof u.body !== 'string') continue;
          if (!audienceMatchesGroup(u.audience, g)) continue;
          const hit = deliveredPairs.find((p) => p.id === u.id || p.body === u.body);
          if (hit) { later = { id: u.id, body: u.body, outcome: hit.outcome }; break; }
        }
        if (later === null && deliveredPairs.length > 0) {
          const after = deliveredPairs.filter((p) => p.seq !== null && seq !== null && p.seq > seq);
          const pick = after.length > 0 ? after[0] : deliveredPairs[deliveredPairs.length - 1];
          later = { id: pick.id, body: pick.body, outcome: pick.outcome };
        }
        if (later !== null) {
          item.laterReplyId = later.id; item.laterReplyBody = later.body; item.deliveryOutcome = later.outcome;
        } else {
          const lastPair = g.replies.length > 0 ? g.replies[g.replies.length - 1] : null;
          item.deliveryOutcome = lastPair ? lastPair.outcome : null;
          const hasRefReply = refs.some((r) => { const u = byId.get(r); return u && u.type === 'utterance' && sourceKind(u) === 'her' && u.id !== root; });
          item.state = 'unknown'; item.reason = lastPair !== null || hasRefReply ? 'reply-not-confirmed' : 'no-expressed-reply';
          addUnknown('promise', root, item.reason);
          promises.push(item);
          continue;
        }

        // 兑现：必须对应这个 promise 根、并且承诺之后确有一次可信 delivered 投递（桥受理/已递不算已看或兑现）。
        if (fulfilledBy) {
          const deliveredAfter = deliveredPairs.some((p) => p.seq !== null && seq !== null && p.seq > seq);
          if (deliveredAfter) { item.state = 'fulfilled'; item.closedBy = fulfilledBy.e.id ?? null; }
          else { item.state = 'unknown'; item.reason = 'fulfilled-without-delivered'; addUnknown('promise', root, 'fulfilled-without-delivered'); }
          promises.push(item);
          continue;
        }

        // 暂缓/硬停：按当前接触状态（muted 免打扰暂缓不自动取消；block/kicked 硬停不可被 resume 解开）。
        const audText = auditAudienceText(g.audience);
        const cs = audText === null ? null : contactStatus(contactRecords, audText);
        if (cs && cs.stopped === true) {
          item.state = cs.reason === 'muted' ? 'deferred' : 'blocked';
          item.reason = cs.reason ?? 'stopped';
          promises.push(item);
          continue;
        }

        // 接回认领：wake-context-selected 的 resume 候选；对应 outcome 为 abandoned 的认领不算。
        const claimIds = [];
        for (const c of list) {
          try {
            if (c.type !== 'wake-context-selected') continue;
            const ct = tagsArray(c);
            const hit = ct.some((t) => typeof t === 'string' && (t === 'candidate:recent-relationship-event:' + RESUME_REF_PREFIX + root || t === 'candidate:resume:' + root || t === 'candidate:resume-promise:' + root));
            if (!hit) continue;
            const claimId = refsArray(c)[0];
            if (typeof claimId !== 'string' || claimId === '') continue;
            let outcome = null;
            for (const o of list) {
              if (o.type !== 'wake-outcome' || !refsArray(o).includes(claimId)) continue;
              const ot = tagsArray(o);
              const tag = ot.find((t) => typeof t === 'string' && t.startsWith('outcome:'));
              if (typeof tag === 'string') outcome = tag.slice(8);
            }
            if (outcome === 'abandoned') continue;
            if (!claimIds.includes(claimId)) claimIds.push(claimId);
          } catch { /* skip */ }
        }
        if (claimIds.length > 0) { item.claimed = true; item.claimIds = claimIds; item.state = 'claimed'; }
        else item.state = 'pending-resume';
        promises.push(item);
      } catch (cause) { failed(problems, e, cause); }
    }

    return {
      inbounds: inboundGroups.map((g) => ({
        key: g.key, ids: g.ids.slice(), recordId: g.recordId, recordIds: g.ids.slice(), body: g.body, audience: g.audience,
        source: g.source, firstSeq: g.firstSeq, ts: g.ts, state: g.state, actionable: g.actionable,
        delivered: g.delivered, deliveredBy: g.deliveredBy.slice(), replies: g.replies.map((r) => ({ ...r })), reasons: g.reasons.slice(),
      })),
      promises,
      unknown,
      problems,
    };
  } catch {
    return { inbounds: [], promises: [], unknown: [{ kind: 'projection', id: null, why: 'bad-input' }], problems };
  }
}
