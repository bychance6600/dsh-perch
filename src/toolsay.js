/** 第 4 层 · 工具面外发（core-179）：perch_say / perch_sticker 的幂等索引、外发闸、策略与事件。 */
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { openLedger } from './ledger.js'; import { readEvents } from './ledgerread.js';
import { currentEpochEvents } from './epochview.js';
import { computeWriteTaint } from './taintwrite.js';
import { proactiveVerdict, SPEECH_OUTCOMES } from './speechpolicy.js';
import { speechOutcomeOfDelivery } from './adaptercontract.js';
import { contactRecordsOf, canContact } from './contactgate.js';
import { scopeOf } from './acl.js';
import { pickSticker, stickerUsable, stickerUseVerdict } from './stickers.js';
import { roundVerdict, stickerHourlySent, claimDelivery, finishDelivery } from './deliverysemantics.js';
import { classifyOutput, scrubEcho, outboundAudit } from './outgate.js';
import { advanceOutgoing, audienceKeyOf, isCrossAudienceExempt, outboundPoolOf, targetOfAudience } from './outboundwire.js';
import { planDelivery } from './deliveryflow.js';
import { scrubScaffold } from './scaffold.js';
import { KNOWN_UNCERTAIN_PREFIX } from './outputcheck.js';
const F = Object.freeze;
export const SAY_TARGETS = F(['owner', 'person', 'group']);
export const SAY_TOOL_WHY = F(['bad-args', 'bad-refs', 'denied', 'internal', 'no-conversation', 'sticker-unsupported', 'unknown-sticker', 'hourly-limit', 'no-sticker', 'blocked-outgate']);
const OUTGATE_BLOCKED_BODY = '（已隐去）';
const blockedFallback = (original) => ({ blocked: true, action: 'block', reasons: ['internal-error'], text: '', audit: outboundAudit(original, { action: 'block', reasons: ['internal-error'], text: '' }), echo: null });
/**
 * B2：停止检查的接触记录来源。显式 deps.contact 优先（有 records 用 records，否则维持不检查的旧口径）；
 * 缺 contact 且调用方给了 file 时，从当前账本现算停止/恢复记录，避免非 live 注入 send 绕过停止。
 * 缺 file 又缺 contact 维持旧口径，不新增失败。
 */
function contactRecordsFor(deps, evs) {
  if (deps.contact) return Array.isArray(deps.contact.records) ? deps.contact.records : null;
  const file = deps.file;
  if (typeof file !== 'string' || file === '') return null;
  try {
    const list = Array.isArray(evs) ? evs : currentEpochEvents(readEvents(file));
    return contactRecordsOf(list);
  } catch { return null; }
}
/**
 * A1：外发文本统一过输出侧隐私闸（纯函数；block 失败关闭、不回显原文、不改入参）。
 * 顺序：classifyOutput（硬禁 block / 软规则与内部名降级）→ 非 block 走 scrubEcho（只认调用方传入的 fragments）→ outboundAudit(原文, 处理后 verdict)。
 * options.fragments：调用方提供的提示词片段（数组；非数组/坏项由 scrubEcho 自己忽略）；options.used / options.budget 透传 scrubEcho。
 * → { blocked, action, reasons, text(仅非 block 为 outgoing，block 恒 ''), audit:{kind,action,reasons,chars,sample}, echo:{stripped,used}|null }
 */
export function guardOutgoingText(text, options = {}) {
  const original = typeof text === 'string' ? text : '';
  try {
    const v = classifyOutput(text);
    const reasons = Array.isArray(v.reasons) ? v.reasons.filter((r) => typeof r === 'string') : [];
    if (v.action === 'block') return { blocked: true, action: 'block', reasons, text: '', audit: outboundAudit(text, v), echo: null };
    let outgoing = v.text;
    if (typeof outgoing !== 'string') return blockedFallback(original);
    // 第 3 层 scaffold 接线：外发前精确剥除脚手架（DSML 块 / 工具汇报口吻）；括号动作保留。
    // 只有 strip/block 才动文本：pass 保持 outgate 产出的原文，不引入无谓的归一化改写；纯脚手架整条不发、不留原文。
    // outputcheck 的「（我不确定）」是上游给她的话加的合法前缀（toolsay→hostSend 会二次过闸），先摘下、剥完再放回，不当作旁白。
    let uncertainPrefix = '';
    let scaffoldBody = outgoing;
    if (scaffoldBody.startsWith(KNOWN_UNCERTAIN_PREFIX)) { uncertainPrefix = KNOWN_UNCERTAIN_PREFIX; scaffoldBody = scaffoldBody.slice(uncertainPrefix.length); }
    if (scaffoldBody !== '') {
      const scaffold = scrubScaffold(scaffoldBody);
      if (scaffold.action === 'block') {
        // 不往 outgate 的 reasons 词表里加新原因码：block 原样沿用 outgate 判定的 reasons（纯脚手架通常是空），对外 shape 不变。
        return { blocked: true, action: 'block', reasons, text: '', audit: outboundAudit(original, { action: 'block', reasons, text: '' }), echo: null };
      }
      if (scaffold.action === 'strip') {
        if (typeof scaffold.text !== 'string' || scaffold.text.trim() === '') return blockedFallback(original);
        outgoing = uncertainPrefix + scaffold.text;
      }
    }
    let fragments; let used; let budget;
    try {
      const o = options !== null && (typeof options === 'object' || typeof options === 'function') ? options : {};
      fragments = o.fragments; used = o.used; budget = o.budget;
    } catch { return blockedFallback(original); }
    const e = scrubEcho(outgoing, fragments, { used, budget });
    if (!e || typeof e.text !== 'string') return blockedFallback(original);
    outgoing = e.text;
    const echo = { stripped: typeof e.stripped === 'number' ? e.stripped : 0, used: typeof e.used === 'number' ? e.used : 0 };
    // 审计：chars 取原文长度；sample 取降级/回声打码后的 outgoing（outboundAudit 内部会复扫，异常/命中硬禁时 sample 为 ''）。
    const audit = outboundAudit(original, { action: v.action, reasons: v.reasons, text: outgoing });
    return { blocked: false, action: v.action, reasons, text: outgoing, audit, echo };
  } catch {
    let audit;
    try { audit = outboundAudit(original, { action: 'block', reasons: ['internal-error'], text: '' }); } catch { audit = { kind: 'outgate', action: 'block', reasons: ['internal-error'], chars: original.length, sample: '' }; }
    return { blocked: true, action: 'block', reasons: ['internal-error'], text: '', audit, echo: null };
  }
}
/** 脱敏审计回调：可同步/异步；回调异常或坏 observer 不影响外发结果、不把异常抛进发送路径。 */
export function reportOutboundAudit(observer, audit) {
  try {
    if (typeof observer !== 'function') return;
    const r = observer(audit);
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch { /* 审计钩子不阻塞外发 */ }
}
export const STICKER_HOURLY_MAX = 20; export const STICKER_WINDOW_MS = 3600000;
export const DEDUPE_WINDOW_MS = 86400000;
export const SPEECH_STAGES = F({ intent: ':intent', attempt: ':attempt', result: ':result' });
export const IDEM_STATES = F(['processing', 'done']);
const IDEM_KEYS = F(['toolUseId', 'fingerprint', 'state', 'outcome', 'written', 'queued', 'intentId', 'eventId']);
const FP_KEYS = F(['text', 'to', 'target', 'channel', 'name']);
const INT = () => ({ ok: false, why: 'internal', message: '刚才没处理好，等下再试' }); const BAD = () => ({ ok: false, why: 'bad-args', message: '参数不对' });
const str = (v) => typeof v === 'string' && v.length > 0;
export function idemFingerprint(args) {
  try {
    if (args === null || typeof args !== 'object') return '';
    const s = FP_KEYS.map((k) => { const v = args[k]; return v === undefined || v === null ? '' : String(v); }).join('\u0000');
    return createHash('sha256').update(s).digest('hex');
  } catch { return ''; }
}
export function readIdemIndex(indexFile) {
  try {
    const out = [];
    for (const line of readFileSync(indexFile, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line); if (e && typeof e === 'object' && !Array.isArray(e)) out.push(e); } catch { /* 坏行跳过 */ }
    }
    return out;
  } catch { return []; }
}
export function lookupIdem(indexFile, toolUseId, fingerprint) {
  let last = null;
  for (const e of readIdemIndex(indexFile)) if (e && typeof e === 'object' && e.toolUseId === toolUseId) last = e;
  if (!last) return { state: 'none' };
  if (last.fingerprint !== null && last.fingerprint !== fingerprint) return { state: 'conflict' }; // 账本重建条目无 fingerprint：视为匹配
  return IDEM_STATES.includes(last.state) ? { state: last.state, entry: last } : { state: 'conflict' };
}
export function appendIdem(indexFile, entry) {
  try {
    if (!str(indexFile) || entry === null || typeof entry !== 'object') return false;
    const clean = {};
    for (const k of IDEM_KEYS) if (entry[k] !== undefined) clean[k] = entry[k];
    if (!str(clean.toolUseId) || !str(clean.fingerprint) || !IDEM_STATES.includes(clean.state)) return false;
    mkdirSync(dirname(indexFile), { recursive: true });
    appendFileSync(indexFile, `${JSON.stringify(clean)}\n`);
    return true;
  } catch { return false; }
}
let gateQueue = Promise.resolve();
export function withOutboundGate(fn) {
  const run = () => Promise.resolve().then(fn);
  const p = gateQueue.then(run, run);
  gateQueue = p.then(() => {}, () => {});
  return p;
}
function timeMs(deps) {
  const raw = typeof deps.now === 'function' ? deps.now() : new Date();
  const t = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
  if (!Number.isFinite(t)) throw new Error('bad now');
  return t;
}
function appendSpeech(deps, { id, type, body, tags = [], audience }) {
  const events = currentEpochEvents(readEvents(deps.file));
  const c = computeWriteTaint({ events, kind: type, refs: [], recallTaintRefs: deps.recallTaintRefs ?? [] });
  const ts = new Date(timeMs(deps)).toISOString();
  const tagList = Array.isArray(tags) ? tags.slice() : [];
  if (str(deps.accountId) && !tagList.some((t) => typeof t === 'string' && t.startsWith('account:'))) tagList.push(`account:${deps.accountId}`);
  return openLedger({ file: deps.file }).append({
    id, turn_id: str(deps.turnId) ? deps.turnId : 'tools', type, action: 'say', ts, recorded_at: ts, body, refs: [], tags: tagList,
    fidelity: 'original', source: { kind: 'her', person_id: null }, audience,
    taint: c.taint ?? null, taint_refs: c.taint_refs ?? [],
  });
}
const sameAud = (a, b) => !!a && a.kind === b.kind && (a.id ?? null) === (b.id ?? null);
function stickerQuotaCount(deps, nowMs) {
  let evs = Array.isArray(deps.events) ? deps.events : null;
  if (!evs && str(deps.file)) { try { evs = currentEpochEvents(readEvents(deps.file)); } catch { evs = null; } }
  return Array.isArray(evs) ? stickerHourlySent(evs, { nowMs }) : null;
}
const ACCOUNT_EVENT_TYPES = ['speech-intent', 'delivery-attempt', 'delivery-result', 'speech-suppressed'];
const DENIED = () => ({ ok: false, why: 'denied', message: '账号对不上' });
function accountConflict(evs, deps) {
  const want = str(deps.accountId) ? deps.accountId : undefined;
  for (const e of evs) {
    if (!e || typeof e !== 'object' || !ACCOUNT_EVENT_TYPES.includes(e.type)) continue;
    const tags = Array.isArray(e.tags) ? e.tags : [];
    for (const t of tags) {
      if (typeof t === 'string' && t.startsWith('account:') && t.slice(8) !== want) return true;
    }
  }
  return false;
}
function deliveryStatusOf(res) {
  try {
    if (!res || typeof res !== 'object') return 'unknown';
    if (res.selfLoop === true) return 'unknown';
    if (res.status === 'sent' || res.status === 'failed' || res.status === 'unknown') return res.status;
    if (res.ok === false) return 'failed';
    if (res.ok === true) return res.confirmed === true ? 'sent' : 'unknown';
    return 'unknown';
  } catch { return 'unknown'; }
}
function readOutcome(e) {
  const b = typeof e?.body === 'string' ? e.body : '';
  const o = b.startsWith('outcome:') ? b.slice(8) : '';
  return SPEECH_OUTCOMES.includes(o) ? o : 'delivery_unknown';
}
function tokenFns(deps) {
  const tk = deps.token && typeof deps.token === 'object' ? deps.token : {};
  const f = (k) => (typeof tk[k] === 'function' ? tk[k] : null);
  return { acquire: f('acquire'), release: f('release'), consume: f('consume') };
}
const quiet = async (fn) => { if (fn) { try { await fn(); } catch { /* token 钩子不毁已定结果 */ } } };
export async function perchSay(args, deps) {
  try {
    let text, to, target, argCh, argRefs;
    try {
      if (!args || typeof args !== 'object') return BAD();
      text = args.text; to = args.to; target = args.target; argCh = args.channel; argRefs = args.refs;
    } catch { return BAD(); }
    if (!str(text) || text.length > 2000 || !SAY_TARGETS.includes(to)) return BAD();
    if (to !== 'owner' && !str(target)) return BAD();
    if (!deps || typeof deps !== 'object') return INT();
    // A11：refs 贯通——她这次调用自己给的 args.refs > 调用方给的 deps.refs > 插件从上下文收集的 deps.contextRefs。
    // 都没给（undefined）维持 core-235 口径：只走 crossAudience；给了（含空数组）就过 prepareOutbound→outputCheck（无有效 refs 加不确定前缀）。
    let refs;
    try {
      if (argRefs !== undefined) {
        if (!Array.isArray(argRefs)) return BAD();
        // 逐下标检查（every 会跳过稀疏数组的空槽，refs: [,] 必须同样拒）
        for (let i = 0; i < argRefs.length; i++) if (typeof argRefs[i] !== 'string') return BAD();
        refs = argRefs.slice();
      } else if (deps.refs !== undefined) refs = deps.refs;
      else refs = deps.contextRefs;
    } catch { return BAD(); }
    const { file, indexFile, toolUseId, send } = deps;
    if (!str(file) || !str(indexFile) || !str(toolUseId)) return INT();
    const ownerId = deps.ownerId ?? null;
    const aud = to === 'owner' || (to === 'person' && ownerId !== null && target === ownerId) ? { kind: 'owner', id: null } : { kind: to, id: target };
    const f1 = deps.business !== undefined && deps.business !== null ? (typeof deps.business === 'object' && !Array.isArray(deps.business) ? deps.business : {}) : null;
    const ac = deps.activeConversation ?? null;
    // 主人 QQ 通道可用时，没在 QQ 对话轮里也能直接发到主人 QQ；只有通道不可用才落留话。
    const directOwnerQq = aud.kind === 'owner' && ac === null && deps.ownerQqReady === true;
    const leavePath = aud.kind === 'owner' && ac === null && !directOwnerQq;
    if (!leavePath && typeof send !== 'function') return INT();
    if (ac && sameAud(ac.audience, aud)) return { ok: false, why: 'bad-args', message: '现在正在跟对方说话，直接回复就行' };
    const channel = argCh ?? deps.channel ?? 'default';
    const fp = idemFingerprint(args);
    if (!fp) return BAD();
    const intentId = toolUseId + SPEECH_STAGES.intent;
    // block 的脱敏审计事件独立 id（:outgate，不是 :intent）：账本重建幂等索引（idemEntriesFromLedger）不会把被硬禁的调用误当成 deferred done。
    const outgateId = toolUseId + ':outgate';
    const done = (extra) => { if (!appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'done', ...extra })) throw new Error('idem'); };
    const doneRes = (e) => e.queued === true ? { ok: true, queued: true, intentId: e.intentId ?? intentId } : { ok: true, outcome: e.outcome ?? 'delivery_unknown' };
    if (leavePath) {
      const leaveEvs = currentEpochEvents(readEvents(file));
      if (accountConflict(leaveEvs, deps)) return DENIED();
      const look = lookupIdem(indexFile, toolUseId, fp);
      if (look.state === 'conflict') return BAD();
      if (look.state === 'done') return doneRes(look.entry);
      // A1：留话也先过输出侧隐私闸；block 不写 intent/不标 done，只留脱敏的 suppressed 审计记录。
      const guarded = guardOutgoingText(text, { fragments: deps.promptFragments });
      if (guarded.blocked) {
        reportOutboundAudit(deps.onOutboundAudit, guarded.audit);
        if (!leaveEvs.some((e) => e.id === outgateId && e.type === 'speech-suppressed' && Array.isArray(e.tags) && e.tags.includes('outgate'))) {
          appendSpeech(deps, { id: outgateId, type: 'speech-suppressed', body: OUTGATE_BLOCKED_BODY, tags: ['outgate', ...guarded.reasons], audience: aud });
        }
        return { ok: false, why: 'blocked-outgate', reasons: guarded.reasons.slice() };
      }
      // core-235 G1：A1 之后的出站链增量（跨人检测默认生效；调用方给了 refs 时走 outboundflow 全链）。失败关闭不发不落原文。
      let poolNowL = NaN; try { poolNowL = timeMs(deps); } catch { /* 池留空，后面原口径仍会报错 */ }
      const exemptL = isCrossAudienceExempt(aud, deps.sisterIds, ownerId);
      const advL = advanceOutgoing({
        text: guarded.text,
        audienceKey: exemptL ? null : audienceKeyOf(aud, ownerId),
        pool: exemptL ? [] : outboundPoolOf(leaveEvs, { now: poolNowL, ownerId }),
        events: leaveEvs, refs, target: targetOfAudience(aud, ownerId),
      });
      if (advL.ok !== true) { reportOutboundAudit(deps.onOutboundAudit, guarded.audit); return INT(); }
      const outgoing = advL.text;
      reportOutboundAudit(deps.onOutboundAudit, advL.text === guarded.text ? guarded.audit : { ...guarded.audit, sample: advL.text.slice(0, 40) });
      if (look.state === 'none' && !appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'processing' })) throw new Error('idem');
      if (!leaveEvs.some((e) => e.id === intentId && e.type === 'speech-intent')) appendSpeech(deps, { id: intentId, type: 'speech-intent', body: outgoing, tags: ['leave', 'to:owner', 'no-active-conversation'], audience: aud });
      done({ queued: true, intentId });
      return { ok: true, queued: true, intentId };
    }
    return await withOutboundGate(async () => {
      let tk = null; try {
        const evs = currentEpochEvents(readEvents(file));
        if (accountConflict(evs, deps)) return DENIED();
        const look = lookupIdem(indexFile, toolUseId, fp);
        if (look.state === 'conflict') return BAD();
        if (look.state === 'done') return doneRes(look.entry);
        if (look.state === 'processing') {
          const res = evs.find((e) => e.id === toolUseId + SPEECH_STAGES.result);
          if (res) return { ok: true, outcome: readOutcome(res) };
          if (evs.some((e) => e.id === toolUseId + SPEECH_STAGES.attempt)) return { ok: true, outcome: 'delivery_unknown' };
        }
        // A1：真正外发（含 token/contact/speech/group 抑制入账）之前统一过 outgate；block 不发、不占 token、不标 done。
        const guarded = guardOutgoingText(text, { fragments: deps.promptFragments });
        if (guarded.blocked) {
          reportOutboundAudit(deps.onOutboundAudit, guarded.audit);
          if (!evs.some((e) => e.id === outgateId && e.type === 'speech-suppressed' && Array.isArray(e.tags) && e.tags.includes('outgate'))) {
            appendSpeech(deps, { id: outgateId, type: 'speech-suppressed', body: OUTGATE_BLOCKED_BODY, tags: ['outgate', ...guarded.reasons], audience: aud });
          }
          return { ok: false, why: 'blocked-outgate', reasons: guarded.reasons.slice() };
        }
        // core-235 G1：A1 之后的出站链增量（跨人检测默认生效；调用方给了 refs 时走 outboundflow 全链）。失败关闭不发送不占 token。
        let poolNow = NaN; try { poolNow = timeMs(deps); } catch { /* 池留空，后面原口径仍会报错 */ }
        const exempt = isCrossAudienceExempt(aud, deps.sisterIds, ownerId);
        const wire = {
          key: exempt ? null : audienceKeyOf(aud, ownerId),
          target: targetOfAudience(aud, ownerId),
          pool: exempt ? [] : outboundPoolOf(evs, { now: poolNow, ownerId }),
        };
        const adv = advanceOutgoing({ text: guarded.text, audienceKey: wire.key, pool: wire.pool, events: evs, refs, target: wire.target });
        if (adv.ok !== true) { reportOutboundAudit(deps.onOutboundAudit, guarded.audit); return INT(); }
        const outgoing = adv.text;
        reportOutboundAudit(deps.onOutboundAudit, adv.text === guarded.text ? guarded.audit : { ...guarded.audit, sample: adv.text.slice(0, 40) });
        if (!appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'processing' })) throw new Error('idem');
        tk = tokenFns(deps);
        if (tk.acquire && (await tk.acquire()) === false) {
          appendSpeech(deps, { id: intentId, type: 'speech-suppressed', body: outgoing, tags: ['token'], audience: aud });
          done({ outcome: 'deferred_by_policy' });
          return { ok: true, outcome: 'deferred_by_policy' };
        }
        const defer = async (tags) => {
          appendSpeech(deps, { id: intentId, type: 'speech-suppressed', body: outgoing, tags, audience: aud });
          done({ outcome: 'deferred_by_policy' });
          await quiet(tk.release);
          return { ok: true, outcome: 'deferred_by_policy' };
        };
        const contactRecords = contactRecordsFor(deps, evs);
        if (contactRecords !== null && !canContact(contactRecords, scopeOf(aud), { mode: 'proactive' })) return await defer(['contact']);
        const sp = deps.speech ?? {};
        const nowDate = new Date(timeMs(deps));
        const hour = sp.hour ?? nowDate.getHours();
        // G14：静默时段支持分钟；只覆盖 hour 的旧调用仍按整点算。
        const minute = sp.minute ?? (sp.hour !== undefined ? hour * 60 : nowDate.getHours() * 60 + nowDate.getMinutes());
        let round = null; if (str(deps.turnId) && str(file)) { try { const rv = roundVerdict(evs, { turnId: deps.turnId }); if (rv && rv.ok === true) round = rv; } catch { /* 旧口径 */ } }
        if (round && round.allowed !== true) return await defer(['per-round']);
        const sentThisRound = round ? round.count : sp.sentThisRound;
        // core-235 G1：群投递判定只有一条链——deliveryflow.planDelivery（her-say-group 七条，内部即 groupDeliveryVerdict）。
        // 缺省/非对象/数组的 groupInput 没有会话信号：与 groupDeliveryVerdict 对非 plain object 恒返的 { allowed:false, reason:'bad-input' } 等价（不读 policy）。
        // owner 走 planDelivery('own-turn' → ownTurnDelivery → leaveVerdict)；person 目标保持 proactiveVerdict(acquaintance)。
        if (aud.kind === 'group') {
          let gv;
          if (deps.groupInput !== null && typeof deps.groupInput === 'object' && !Array.isArray(deps.groupInput)) {
            const plan = planDelivery({ channel: 'her-say-group', content: outgoing, target: wire.target, delivery: deps.groupInput, policy: deps.groupPolicy, events: evs, refs, audience: wire.key, pool: wire.pool, groupId: aud.id, hour, minute });
            gv = { allowed: plan.allowed === true, reason: plan.allowed === true ? null : plan.reason };
          } else gv = { allowed: false, reason: 'bad-input' };
          if (gv.allowed !== true) return await defer([String(gv.reason ?? 'deferred')]);
        } else if (aud.kind === 'owner') {
          // 主人正在本会话里直接跟她说话时，发到主人 QQ 是应答不是冷启动，不受主动说话冷却限制；其余仍走策略。
          const plan = directOwnerQq && deps.ownerInteractive === true
            ? { allowed: true, reason: null }
            : planDelivery({ channel: 'own-turn', content: outgoing, target: wire.target, sentThisRound, sinceLastOwnerMin: sp.sinceLastContactMin, hour, minute, policy: deps.policy, events: evs, refs, audience: wire.key, pool: wire.pool });
          if (plan.allowed !== true) return await defer([String(plan.reason ?? 'deferred')]);
        } else {
          const verdict = proactiveVerdict({ targetKind: 'acquaintance', sentThisRound, sinceLastContactMin: sp.sinceLastContactMin, groupSentToday: sp.groupSentToday, hour, minute }, deps.policy);
          if (verdict.allowed !== true) return await defer([String(verdict.reason ?? 'deferred')]);
        }
        const nowMs = timeMs(deps);
        if (f1 !== null) {
          // P4-F1：可信适配器给了业务上下文 → 共同业务键 + 锁内原子领取；不靠 toolUseId/正文去重。
          const claimRes = claimDelivery({
            file, instanceId: f1.instanceId, channel: f1.channel ?? channel, accountId: f1.accountId ?? deps.accountId,
            target: aud, inboundKey: f1.inboundKey, inboundKeys: f1.inboundKeys, sourceIds: f1.sourceIds,
            purpose: f1.purpose ?? 'reply', segment: f1.segment, text: outgoing, segments: f1.segments,
            tags: f1.tags, turnId: str(deps.turnId) ? deps.turnId : 'tools', now: nowMs, audience: aud,
            expectedAccountId: str(deps.accountId) ? deps.accountId : undefined,
            isStopped: typeof f1.isStopped === 'function' ? f1.isStopped : undefined, lockOptions: f1.lockOptions,
            // P4-F2：工具调用是一次新的决定，允许重新审视“仅登记未尝试”的根；恢复扫描不得带这个标记。
            reexamine: true,
          });
          if (!claimRes.ok) {
            if (claimRes.why === 'already-done') {
              try { done({ outcome: claimRes.outcome }); } catch { /* 幂等写失败不改变已定结果 */ }
              // 已定结果重放：沿用既有 token 语义（被平台挡住退还，其余消耗一次机会）。
              await quiet(claimRes.outcome === 'blocked_by_platform' ? tk.release : tk.consume);
              return { ok: true, outcome: claimRes.outcome };
            }
            if (claimRes.why === 'already-unknown' || claimRes.why === 'frozen') {
              try { done({ outcome: 'delivery_unknown' }); } catch { /* 幂等写失败不改变未知结论 */ }
              await quiet(tk.consume);
              return { ok: true, outcome: 'delivery_unknown' };
            }
            // 缺键/身份不符/锁失败/登记失败/停止/异文：零调用，归还本次 acquire 的 token，不泄漏也不消耗配额；不标 done 保留重新核对机会。
            await quiet(tk.release);
            return { ok: false, why: claimRes.why, message: '这次没有发出，先停下核对' };
          }
          let res;
          try { res = await send({ channel, to: aud.kind, target: aud.kind === 'owner' ? null : aud.id, audience: aud, text: claimRes.text }); } catch { res = { status: 'unknown' }; }
          const status = deliveryStatusOf(res);
          const outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
          let retcode = null;
          try { if (status === 'failed' && res && typeof res === 'object' && res.retcode !== undefined && res.retcode !== null) retcode = res.retcode; } catch {}
          const fin = finishDelivery({ file, claim: claimRes, status, retcode, now: timeMs(deps), accountId: claimRes.accountId ?? deps.accountId, audience: aud });
          if (!fin.ok) { try { done({ outcome: 'delivery_unknown' }); } catch { /* 结果没记上按未知 */ } await quiet(tk.consume); return { ok: true, outcome: 'delivery_unknown' }; }
          done({ outcome: fin.outcome });
          await quiet(outcome === 'blocked_by_platform' ? tk.release : tk.consume);
          return { ok: true, outcome: fin.outcome };
        }
        const dup = evs.some((e) => e.type === 'speech-intent' && !(Array.isArray(e.tags) && e.tags.includes('sticker')) && e.id !== intentId && e.body === outgoing && sameAud(e.audience, aud) && Date.parse(e.ts) >= nowMs - DEDUPE_WINDOW_MS && Date.parse(e.ts) <= nowMs);
        if (dup) {
          appendSpeech(deps, { id: intentId, type: 'speech-suppressed', body: outgoing, tags: ['duplicate-24h'], audience: aud });
          done({ outcome: 'deferred_by_policy' });
          await quiet(tk.release);
          return { ok: true, outcome: 'deferred_by_policy' };
        }
        if (!evs.some((e) => e.id === intentId && e.type === 'speech-intent')) appendSpeech(deps, { id: intentId, type: 'speech-intent', body: outgoing, tags: [], audience: aud });
        appendSpeech(deps, { id: toolUseId + SPEECH_STAGES.attempt, type: 'delivery-attempt', body: outgoing, tags: [], audience: aud });
        let res;
        try { res = await send({ channel, to: aud.kind, target: aud.kind === 'owner' ? null : aud.id, audience: aud, text: outgoing }); } catch { res = { status: 'unknown' }; }
        const status = deliveryStatusOf(res);
        const outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
        let retcode = null;
        try { if (status === 'failed' && res && typeof res === 'object' && res.retcode !== undefined && res.retcode !== null) retcode = res.retcode; } catch {}
        appendSpeech(deps, { id: toolUseId + SPEECH_STAGES.result, type: 'delivery-result', body: 'outcome:' + outcome, tags: retcode === null ? [] : [`retcode:${retcode}`], audience: aud });
        done({ outcome });
        await quiet(outcome === 'blocked_by_platform' ? tk.release : tk.consume);
        return { ok: true, outcome };
      } catch { await quiet(tk?.release); return INT(); }
    });
  } catch { return INT(); }
}
export async function perchSticker(args, deps) {
  try {
    let name, remove, collect, label;
    try {
      if (!args || typeof args !== 'object') return BAD();
      name = args.name;
      remove = args.remove === true;
      collect = args.collect === true;
      label = args.label;
    } catch { return BAD(); }
    if (!deps || typeof deps !== 'object') return str(name) ? INT() : BAD();
    if (collect && remove) return BAD();
    if (collect) {
      if (label !== undefined && label !== null && typeof label !== 'string') return BAD();
      const lb = typeof label === 'string' ? label.trim() : '';
      if (lb.length > 80) return BAD();
      if (typeof deps.collectSticker !== 'function') return { ok: false, why: 'sticker-unsupported', message: '现在收不了表情' };
      let r;
      try { r = await deps.collectSticker({ label: lb === '' ? null : lb }); } catch { return INT(); }
      if (r && r.ok === true) return r;
      return { ok: false, why: r && typeof r.why === 'string' ? r.why : 'internal', message: r && typeof r.message === 'string' ? r.message : '没收到表情' };
    }
    if (remove) {
      if (!str(name)) return BAD();
      if (!Array.isArray(deps.stickerLibrary)) return { ok: false, why: 'sticker-unsupported', message: '现在删不了表情' };
      const found = deps.stickerLibrary.find((s) => s && typeof s === 'object' && (s.id === name || s.label === name));
      if (!found) return { ok: false, why: 'unknown-sticker', message: '没有这个表情' };
      if (typeof deps.removeSticker !== 'function') return { ok: false, why: 'sticker-unsupported', message: '现在删不了表情' };
      let r;
      try { r = await deps.removeSticker(found.id); } catch { return INT(); }
      if (r && r.ok === true) return { ok: true, removed: true, stickerId: found.id };
      return { ok: false, why: r && typeof r.why === 'string' ? r.why : 'internal', message: '没删成' };
    }
    if (!Array.isArray(deps.stickerLibrary)) {
      if (!str(name)) return BAD();
      const { file, indexFile, toolUseId } = deps;
      if (!str(file) || !str(indexFile) || !str(toolUseId)) return INT();
      const catalog = deps.stickerCatalog;
      if (!Array.isArray(catalog) || !catalog.includes(name)) return { ok: false, why: 'unknown-sticker', message: '没有这个表情', available: Array.isArray(catalog) ? [...catalog] : [] };
      const ac = deps.activeConversation;
      if (!ac || typeof ac !== 'object' || !ac.audience || typeof ac.audience !== 'object') return { ok: false, why: 'no-conversation', message: '没有在聊天，发表情要在回复里' };
      if (deps.channelCaps?.sticker !== true) return { ok: false, why: 'sticker-unsupported', message: '这个渠道发不了表情' };
      const fp = idemFingerprint(args);
      if (!fp) return BAD();
      const aud = ac.audience;
      const intentId = toolUseId + SPEECH_STAGES.intent;
      return await withOutboundGate(async () => {
        try {
          const look = lookupIdem(indexFile, toolUseId, fp);
          if (look.state === 'conflict') return BAD();
          if (look.state === 'done') return { ok: true };
          if (look.state === 'none' && !appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'processing' })) throw new Error('idem');
          const stickerEvs = currentEpochEvents(readEvents(file));
          if (!stickerEvs.some((e) => e.id === intentId && e.type === 'speech-intent')) {
            const stickerContact = contactRecordsFor(deps, stickerEvs);
            if (stickerContact !== null && !canContact(stickerContact, scopeOf(aud), { mode: 'proactive' })) return { ok: true, outcome: 'deferred_by_policy' };
            const nowMs = timeMs(deps), sentCount = stickerQuotaCount(deps, nowMs);
            const count = sentCount !== null ? sentCount : currentEpochEvents(readEvents(file)).filter((e) => e.type === 'speech-intent' && Array.isArray(e.tags) && e.tags.includes('sticker') && ((t) => t <= nowMs && t > nowMs - STICKER_WINDOW_MS)(Date.parse(e.ts))).length;
            if (count >= STICKER_HOURLY_MAX) return { ok: false, why: 'hourly-limit', message: '这个小时发表情太多了' };
            appendSpeech(deps, { id: intentId, type: 'speech-intent', body: name, tags: ['sticker'], audience: aud });
          }
          if (!appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'done', eventId: intentId })) throw new Error('idem');
          return { ok: true };
        } catch { return INT(); }
      });
    }
    // 库模式（deps.stickerLibrary 为数组）：可见范围先判 → 渠道能力 → 幂等/contact/20h 与旧路径一致
    if (name !== undefined && name !== null && typeof name !== 'string') return BAD();
    const { file, indexFile, toolUseId } = deps;
    if (!str(file) || !str(indexFile) || !str(toolUseId)) return INT();
    const ac = deps.activeConversation;
    const aud = ac && typeof ac === 'object' && ac.audience && typeof ac.audience === 'object' ? ac.audience : null;
    if (!aud) return { ok: false, why: 'no-conversation', message: '没有在聊天，发表情要在回复里' };
    const ownerIdStr = deps.ownerId === null || deps.ownerId === undefined ? '' : String(deps.ownerId).trim();
    let scope = str(deps.stickerScope) ? deps.stickerScope : null;
    if (scope === null) {
      if (aud.kind === 'owner') scope = ownerIdStr !== '' ? 'private:' + ownerIdStr : 'private:owner';
      else if ((aud.kind === 'group' || aud.kind === 'person') && aud.id !== null && aud.id !== undefined && String(aud.id) !== '') scope = `${aud.kind === 'group' ? 'group' : 'private'}:${aud.id}`;
    }
    if (scope === null) return { ok: false, why: 'no-conversation', message: '没有在聊天，发表情要在回复里' };
    // 表情发送不按来源/群限制：库里的任何一张都可以在当前对话发。
    const library = deps.stickerLibrary;
    const usable = (s) => stickerUsable(s, scope);
    let sticker;
    if (str(name)) {
      const found = library.find((s) => s && typeof s === 'object' && (s.id === name || s.label === name));
      if (!found) {
        const available = library.filter((s) => s && typeof s === 'object' && usable(s)).map((s) => (str(s.label) ? s.label : s.id));
        return { ok: false, why: 'unknown-sticker', message: '没有这个表情', available };
      }
      if (!usable(found)) return { ok: false, why: 'denied', message: '这张表情现在用不了' };
      sticker = found;
    } else {
      const picked = pickSticker(library, { targetScope: scope });
      if (!picked.ok) return INT();
      if (!picked.sticker) return { ok: false, why: 'no-sticker', message: '现在没有能发的表情' };
      sticker = library.find((s) => s && typeof s === 'object' && s.id === picked.sticker.id) || picked.sticker;
    }
    if (!str(sticker.id)) return INT();
    const verdict = stickerUseVerdict(sticker, deps.channelCaps);
    if (verdict === 'unsupported') return { ok: false, why: 'sticker-unsupported', message: '这个渠道发不了表情' };
    const degraded = verdict === 'image';
    const imagePath = degraded ? (str(sticker.relPath) ? sticker.relPath : str(sticker.path) ? sticker.path : null) : null;
    if (degraded && imagePath === null) return { ok: false, why: 'sticker-unsupported', message: '这个渠道发不了表情' };
    if (degraded && typeof deps.send !== 'function') return INT();
    const body = degraded ? imagePath : sticker.id;
    const tags = degraded ? ['sticker', 'image-fallback'] : ['sticker'];
    const baseRes = degraded ? { ok: true, degraded: 'image', stickerId: sticker.id } : { ok: true };
    const doneRes = (entry) => degraded ? { ...baseRes, outcome: entry && typeof entry.outcome === 'string' ? entry.outcome : 'delivery_unknown' } : baseRes;
    const fp = idemFingerprint(args);
    if (!fp) return BAD();
    const intentId = toolUseId + SPEECH_STAGES.intent;
    return await withOutboundGate(async () => {
      try {
        const look = lookupIdem(indexFile, toolUseId, fp);
        if (look.state === 'conflict') return BAD();
        if (look.state === 'done') return doneRes(look.entry);
        if (look.state === 'none' && !appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'processing' })) throw new Error('idem');
        const evs = currentEpochEvents(readEvents(file));
        if (degraded && look.state === 'processing') {
          const resEv = evs.find((e) => e.id === toolUseId + SPEECH_STAGES.result);
          if (resEv) return { ...baseRes, outcome: readOutcome(resEv) };
          if (evs.some((e) => e.id === toolUseId + SPEECH_STAGES.attempt)) return { ...baseRes, outcome: 'delivery_unknown' };
        }
        let wrote = false;
        if (!evs.some((e) => e.id === intentId && e.type === 'speech-intent')) {
          const libraryContact = contactRecordsFor(deps, evs);
          if (libraryContact !== null && !canContact(libraryContact, scopeOf(aud), { mode: 'proactive' })) return { ok: true, outcome: 'deferred_by_policy' };
          const nowMs = timeMs(deps), sentCount = stickerQuotaCount(deps, nowMs);
          const count = sentCount !== null ? sentCount : evs.filter((e) => e.type === 'speech-intent' && Array.isArray(e.tags) && e.tags.includes('sticker') && ((t) => t <= nowMs && t > nowMs - STICKER_WINDOW_MS)(Date.parse(e.ts))).length;
          if (count >= STICKER_HOURLY_MAX) return { ok: false, why: 'hourly-limit', message: '这个小时发表情太多了' };
          appendSpeech(deps, { id: intentId, type: 'speech-intent', body, tags, audience: aud });
          wrote = true;
        }
        if (!degraded) {
          if (!appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'done', eventId: intentId })) throw new Error('idem');
          if (wrote && typeof deps.onStickerUsed === 'function') {
            try { const r = deps.onStickerUsed(sticker.id); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* 钩子错误不影响结果 */ }
          }
          return baseRes;
        }
        // G04：image 降级真正外发（QQ 发图片段；文本是出站图片标记，由 hostSend 解析成 OneBot image）。
        appendSpeech(deps, { id: toolUseId + SPEECH_STAGES.attempt, type: 'delivery-attempt', body: '[图片]' + body, tags: ['sticker'], audience: aud });
        let res;
        try { res = await deps.send({ channel: deps.channel ?? 'default', to: aud.kind, target: aud.kind === 'owner' ? null : aud.id, audience: aud, text: '[图片]' + body }); } catch { res = { status: 'unknown' }; }
        const status = deliveryStatusOf(res);
        const outcome = speechOutcomeOfDelivery(status) ?? 'delivery_unknown';
        let retcode = null;
        try { if (status === 'failed' && res && typeof res === 'object' && res.retcode !== undefined && res.retcode !== null) retcode = res.retcode; } catch {}
        appendSpeech(deps, { id: toolUseId + SPEECH_STAGES.result, type: 'delivery-result', body: 'outcome:' + outcome, tags: retcode === null ? [] : [`retcode:${retcode}`], audience: aud });
        if (!appendIdem(indexFile, { toolUseId, fingerprint: fp, state: 'done', eventId: intentId, outcome })) throw new Error('idem');
        if (wrote && typeof deps.onStickerUsed === 'function') {
          try { const r = deps.onStickerUsed(sticker.id); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch { /* 钩子错误不影响结果 */ }
        }
        return { ...baseRes, outcome };
      } catch { return INT(); }
    });
  } catch { return INT(); }
}
