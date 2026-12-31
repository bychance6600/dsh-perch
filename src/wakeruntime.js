/**
 * 集成层 · 叫醒运行时（A15 / A4 宿主侧余项，2026-12-20）。把 schedulehost 的纯决策串成「一分钟一次」的叫醒生命周期：
 * 领取（tickWake）→ 取世界（注入）→ 逛一屏结算 → 复查（preFollowupRecheck）→ 选上下文（selectContextForClaim，空候选允许）
 * → 她自己的回合（ownturn.buildOwnTurnContent）→ 宿主 agent.followup / whenIdle → wake-outcome（ok / abandoned / timeout）。
 *
 * 依赖全部注入（now / readEvents / append / agent / createUserMessage / collectWorld / worldState / saveWorldState / context / situation）：
 * 本模块不读时钟、不开定时器、不联网、不触模型、不直接 import 任何宿主包，也不自己写账本；只产出要追加的事件交给 append。
 * 宿主接口（DSH 0.3.0-rc.4 源码核实）：ctx.agents.get(sessionId) → agent（status:'idle'|'running'、followup(UserMessage)、whenIdle():Promise<void>）；
 * UserMessage 由宿主提供的 createUserMessage({ content:[{type:'text',text}], source:{kind:'perch-wake'} }) 构造（未提供 → 本 tick 不领取）。
 *
 * 边界口径（记录在案，评审可核查）：
 * - 一次只推一轮：followup 发出后到 whenIdle 落定前不再领取（in-flight）；领取期间 tick 重入直接 skip。
 * - 5 分钟从 followup 成功起算，elapsedMs > WAKE_TIMEOUT_MS 才算超时（沿用已退役 outboundchain.followupTimeout 的严格大于口径）；
 *   超时只追加 wake-outcome timeout（「不等了」，不取消模型、不假装回合已停），迟到的 whenIdle 不再追加任何 outcome；下一轮仍看 agent.status。
 * - whenIdle 在等期内落定 → wake-outcome ok（本轮机会正常结束；空回合/沉默同样是 ok）。whenIdle reject → 不写任何 outcome。
 * - 取世界后复查不过（busy / owner-active / agent 掉了）→ wake-outcome abandoned，不发 followup（已领取仍算一次）。
 * - 任何 append 失败/宿主抛错：不重试、不伪造成功；本轮返回 ok:false，已领取而缺 outcome 的由启动恢复（interruptedClaims）补写。
 * - 逛一屏额度结算复用 settleWorldScreen：全成功才扣 1 次；partial/失败/额度耗尽/采集抛错都不阻断叫醒。
 * - 候选、处境、世界素材全部由调用方注入；缺省 = 空候选 + 无处境 → 内容只有「这一轮是你自己的。」（空回合允许、不造话题、不催）。
 * - 歇一天链路按图纸-第6层（2026-12-16 主人拍板）已删，本模块不读 rest-day 标记。
 */
import { randomUUID } from 'node:crypto';
import { resolveSchedulePolicy } from './scheduler.js';
import {
  tickWake, preFollowupRecheck, selectContextForClaim, wakeOutcomeEvent, timeoutWake,
  settleWorldScreen, ownerActiveMinAgoFromEvents,
} from './schedulehost.js';
import { buildOwnTurnContent } from './ownturn.js';
import { resumeProjection } from './relation.js';

export const TICK_INTERVAL_MS = 60000;
export const WAKE_TIMEOUT_MS = 300000;
export const WAKE_SOURCE_KIND = 'perch-wake';
const TZ_MIN = -720, TZ_MAX = 840;

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isFn = (v) => typeof v === 'function';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const pad2 = (n) => String(n).padStart(2, '0');

// P4-E：同一主体/房间的短临界区仲裁（QQ drain 与 wake.followup 竞争）与急事标记。
// 只覆盖同步的「复验空闲 + 交宿主 followup」；不跨 await 持锁，不强杀正在运行的动作；拿不到锁就停。
const ROOM_TURNS = new Map(); // key -> { owner, depth }
const URGENT_INBOUND = new Map(); // key -> Set<token>
const roomKeyOk = (key) => typeof key === 'string' && key.trim() !== '';
/** 尝试占用某房间的送交临界区；同一 owner 可重入。失败返回 {ok:false}，调用方必须停。 */
export function acquireRoomTurn(key, owner) {
  try {
    if (!roomKeyOk(key) || owner === undefined || owner === null) return { ok: false, why: 'bad-key' };
    const cur = ROOM_TURNS.get(key);
    if (cur !== undefined) {
      if (cur.owner !== owner) return { ok: false, why: 'room-busy' };
      cur.depth += 1;
      return { ok: true, reentrant: true };
    }
    ROOM_TURNS.set(key, { owner, depth: 1 });
    return { ok: true, reentrant: false };
  } catch { return { ok: false, why: 'bad-key' }; }
}
/** 释放房间临界区；owner 不符/未持有不误放别人的锁。 */
export function releaseRoomTurn(key, owner) {
  try {
    if (!roomKeyOk(key)) return { ok: false, why: 'bad-key' };
    const cur = ROOM_TURNS.get(key);
    if (cur === undefined || cur.owner !== owner) return { ok: false, why: 'not-owner' };
    cur.depth -= 1;
    if (cur.depth <= 0) ROOM_TURNS.delete(key);
    return { ok: true };
  } catch { return { ok: false, why: 'bad-key' }; }
}
/** 标记这个房间有未递的新来信（急事优先）；token 让不同 waker 各自清除。 */
export function markInboundUrgent(key, token = 'default') {
  try {
    if (!roomKeyOk(key)) return false;
    let set = URGENT_INBOUND.get(key);
    if (!set) { set = new Set(); URGENT_INBOUND.set(key, set); }
    set.add(token);
    return true;
  } catch { return false; }
}
export function clearInboundUrgent(key, token = 'default') {
  try {
    const set = URGENT_INBOUND.get(key);
    if (!set) return false;
    set.delete(token);
    if (set.size === 0) URGENT_INBOUND.delete(key);
    return true;
  } catch { return false; }
}
export function isInboundUrgent(key) {
  try { const set = URGENT_INBOUND.get(key); return set !== undefined && set.size > 0; } catch { return false; }
}
/** 账本里在领取之后是否又来了渠道入站消息（送交前复验最新来信）。 */
function newInboundAfter(events, claimSeq) {
  try {
    if (!Array.isArray(events) || !Number.isInteger(claimSeq)) return false;
    for (const e of events) {
      try {
        if (!isObj(e) || e.type !== 'utterance' || !Number.isInteger(e.seq) || e.seq <= claimSeq) continue;
        const tags = e.tags;
        if (!Array.isArray(tags) || !tags.includes('inbound')) continue;
        if (e.source && e.source.kind === 'her') continue;
        return true;
      } catch { /* skip */ }
    }
  } catch { /* ignore */ }
  return false;
}

function freezeDeep(value, seen = new WeakSet()) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  if (seen.has(value) || (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal)) return value;
  seen.add(value);
  try { for (const key of Object.keys(value)) freezeDeep(value[key], seen); } catch { /* 忽略 */ }
  try { return Object.freeze(value); } catch { return value; }
}

/** 宿主 UserMessage 同形兜底：DSH 0.3.0-rc.4 的 @deepseek-ai/dsh-llm createUserMessage 只做
 *  structuredClone({...input, id: randomUUID()}) + role:'user' + 深冻结。宿主未在 ctx 暴露工厂时用它，
 *  产出与宿主事件校验所需字段完全一致（id/role/content/source）；永不抛。 */
export function createFallbackUserMessage(input) {
  try {
    if (!isObj(input)) return null;
    return freezeDeep(structuredClone({ ...input, id: randomUUID(), role: 'user' }));
  } catch { return null; }
}

/** 手动推流也走这里交宿主：构造 her 自己的回合消息并 followup（插件不直接调宿主 followup）。永不抛。 */
export function deliverOwnTurnMessage(input) {
  try {
    const o = input && typeof input === 'object' ? input : {};
    const agent = o.agent;
    if (!agent || typeof agent !== 'object' || typeof agent.followup !== 'function' || typeof agent.whenIdle !== 'function') return { ok: false, why: 'no-agent' };
    if (agent.status !== 'idle') return { ok: false, why: 'busy' };
    const text = typeof o.text === 'string' ? o.text : '';
    if (text === '') return { ok: false, why: 'bad-content' };
    const factory = typeof o.createUserMessage === 'function' ? o.createUserMessage : createFallbackUserMessage;
    let message = null;
    try { message = factory({ content: [{ type: 'text', text }], source: { kind: WAKE_SOURCE_KIND } }); } catch { message = null; }
    if (!message) return { ok: false, why: 'create-message' };
    try { agent.followup(message); } catch { return { ok: false, why: 'followup' }; }
    let settled = null;
    try { settled = agent.whenIdle(); } catch { settled = null; }
    if (settled && typeof settled.then === 'function') { try { settled.then(() => undefined, () => undefined); } catch { /* ignore */ } }
    return { ok: true, message };
  } catch { return { ok: false, why: 'internal' }; }
}

/** 本地日期与分钟：nowMs（UTC 毫秒）+ tzOffsetMin（相对 UTC 的分钟，东八区 480）→ { date:'YYYY-MM-DD', minute:0..1439 }；坏入参 → null。永不抛。 */
export function localDayMinute(nowMs, tzOffsetMin) {
  try {
    if (!isNum(nowMs) || !isNum(tzOffsetMin) || tzOffsetMin < TZ_MIN || tzOffsetMin > TZ_MAX) return null;
    const d = new Date(nowMs + tzOffsetMin * 60000);
    const y = d.getUTCFullYear();
    if (!Number.isFinite(y) || y < 1970 || y > 9999) return null;
    return {
      date: `${String(y).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
      minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
    };
  } catch { return null; }
}

/**
 * 创建一个叫醒运行时。deps：
 *   now(): number                              必填，当前 UTC 毫秒（宿主传 Date.now）
 *   readEvents(): Event[] | Promise<Event[]>   必填，读当前账本（抛错 → 本 tick 不领取）
 *   append(event): void | Promise<void>        必填，追加一条事件（抛错 → 该步失败）
 *   instanceId: string                         必填（与启动恢复 interruptedClaims 同一实例号）
 *   tzOffsetMin: number                        必填，本地时区相对 UTC 的分钟（东八区 480）
 *   agent(): AgentLike | null                  必填，每次现取她当前活着的 agent（{ status, followup, whenIdle }）；没有 → skip no-agent
 *   createUserMessage(input): UserMessage      必填，宿主消息工厂；缺失 → skip host-unavailable（不领取）
 *   policy?: object | () => object             可选，调度 policy（缺省 DEFAULT；真实设置用 schedulehost.schedulePolicyFromSettings）；每次 tick 现取，改完立即生效
 *   collectWorld?({claimId,date,minute,nowMs}): Promise<{screenOk?,partial?,allOk?,dailyQuota?}>   可选，取世界/逛一屏
 *   worldState?(): state | Promise<state>      可选，逛一屏额度状态（与 saveWorldState 成对注入）
 *   saveWorldState?(state): void | Promise     可选，保存结算后的额度状态
 *   context?({claimId,date,events,world,nowMs}): Promise<{candidates?,recentSelectedRefs?,newExperience?,explicitContinue?}>  可选，候选上下文
 *   situation?({claimId,date,selected,world,nowMs}): Promise<string|undefined>  可选，本轮处境文本（进 content）
 *
 * 返回 { tick(), stop(), inFlight() }：tick() 每次由宿主定时器/宿主 tick 调用（建议间隔 TICK_INTERVAL_MS），永不抛、Promise resolve。
 */
export function createWakeRuntime(deps = {}) {
  let d = {};
  try { if (isObj(deps)) d = deps; } catch { d = {}; }
  let inFlight = null;   // { claimId, startedAt }
  let ticking = false;
  let disposed = false;

  const nowOf = () => { try { const v = d.now(); return isNum(v) ? v : NaN; } catch { return NaN; } };
  const readEventsSafe = async () => { try { const ev = await d.readEvents(); return Array.isArray(ev) ? ev : null; } catch { return null; } };
  const policyNow = () => { try { const p = isFn(d.policy) ? d.policy() : d.policy; return p; } catch { return undefined; } };

  async function finish(claimId) {
    if (disposed || !inFlight || inFlight.claimId !== claimId) return;
    const now = nowOf();
    if (!Number.isFinite(now)) return; // 时间拿不到：留到下次 tick 再算
    if (now - inFlight.startedAt > WAKE_TIMEOUT_MS) return; // 已超过阈值：让 tick 记 timeout，不写 ok
    const ev = wakeOutcomeEvent({ claimId, outcome: 'ok', ts: now });
    if (!ev) return;
    // 先同步结束在飞状态再写：await 期间并发的 tick 不会再按超时给同一个 claim 写第二条 outcome。
    inFlight = null;
    try { await d.append(ev); } catch { /* 写失败：本轮等待结束，缺的 outcome 由启动恢复补 interrupted */ }
  }

  async function tick() {
    if (disposed) return { ok: true, action: 'skip', why: 'disposed' };
    if (ticking) return { ok: true, action: 'skip', why: 'in-progress' };
    ticking = true;
    const timeouts = [];
    const done = (r) => (timeouts.length ? { ...r, timeouts } : r);
    try {
      const instanceId = d.instanceId, tz = d.tzOffsetMin;
      if (typeof instanceId !== 'string' || instanceId === '' || !isNum(tz) || tz < TZ_MIN || tz > TZ_MAX) return { ok: false, action: 'skip', why: 'bad-args' };
      if (!isFn(d.now) || !isFn(d.readEvents) || !isFn(d.append)) return { ok: false, action: 'skip', why: 'bad-args' };
      const now = nowOf();
      if (!Number.isFinite(now)) return { ok: false, action: 'skip', why: 'bad-now' };

      // 1) 上一轮超时：只记 timeout，不等了；不取消模型、不清 busy。
      if (inFlight && now - inFlight.startedAt > WAKE_TIMEOUT_MS) {
        const old = inFlight, claimId = old.claimId;
        const ev = timeoutWake({ claimId, ts: now });
        if (!ev) return { ok: false, action: 'error', why: 'timeout-event' };
        // 先同步清掉在飞状态再写：await 期间迟到的 whenIdle 回调不再给同一个 claim 写 ok；写失败则恢复，下一 tick 再试。
        inFlight = null;
        try { await d.append(ev); } catch { if (!disposed && !inFlight) inFlight = old; return { ok: false, action: 'error', why: 'append-timeout' }; }
        if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
        timeouts.push(claimId);
      }
      if (inFlight) return done({ ok: true, action: 'skip', why: 'in-flight' });

      // 2) 宿主接口与她的 agent 就绪性（缺消息工厂 / agent 不在线 → 不领取，不浪费今天的次数）。
      if (!isFn(d.agent) || !isFn(d.createUserMessage)) return done({ ok: true, action: 'skip', why: 'host-unavailable' });
      let agent;
      try { agent = d.agent(); if (agent && typeof agent.then === 'function') agent = await agent; } catch { agent = null; }
      if (!agent || typeof agent !== 'object' || !isFn(agent.followup) || !isFn(agent.whenIdle)) return done({ ok: true, action: 'skip', why: 'no-agent' });

      const dm = localDayMinute(now, tz);
      if (!dm) return done({ ok: false, action: 'skip', why: 'bad-now' });
      const { date, minute } = dm;
      const rawPolicy = policyNow();
      const resolved = resolveSchedulePolicy(rawPolicy);

      // 3) 纯决策：tickWake（rest 链路已删，不传 isRestDay；owner 活动由账本现算；busy 来自 agent.status）。
      const events = await readEventsSafe();
      if (!events) return done({ ok: false, action: 'skip', why: 'events-unavailable' });
      const busy = agent.status !== 'idle';
      let decision;
      try {
        decision = tickWake({ date, minute, nowMs: now, instanceId, events, policy: rawPolicy, signals: { busy } });
      } catch { decision = { ok: false, action: 'skip', why: 'bad-input' }; }
      if (!decision || decision.ok !== true) return done({ ok: false, action: 'skip', why: (decision && decision.why) || 'bad-tick' });
      if (decision.action !== 'claim' || !decision.claim) return done({ ok: true, action: 'skip', why: decision.why });
      const claim = decision.claim, claimId = claim.id;
      if (!claim.event || typeof claimId !== 'string' || claimId === '') return done({ ok: false, action: 'error', why: 'bad-claim' });

      // 4) 领取落账（wake-opportunity）；写失败不发 followup。
      try { await d.append(claim.event); } catch { return done({ ok: false, action: 'error', why: 'append-claim' }); }
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });

      // 5) 取世界 + 逛一屏结算（缺省无素材：不采、不扣、不阻断）。采集失败/抛错不扣次。
      let world = null;
      if (isFn(d.collectWorld)) { try { world = await d.collectWorld({ claimId, date, minute, nowMs: now, slotIndex: decision.slotIndex }); } catch { world = null; } }
      let roam = null;
      if (isObj(world) && isFn(d.worldState) && isFn(d.saveWorldState)) {
        try {
          const pre = await d.worldState();
          const settled = settleWorldScreen({ state: pre, day: date, dailyQuota: world.dailyQuota, now, screenOk: world.screenOk === true, partial: world.partial === true, allOk: world.allOk });
          roam = { counted: settled.counted === true, proceed: settled.proceed !== false, state: settled.state };
          try { await d.saveWorldState(settled.state); } catch { /* 额度状态存不下不阻断本轮 */ }
        } catch { roam = null; }
      }
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });

      // 6) 取世界后、followup 前复查：现读时钟、agent.status 与最新账本（owner 真人 utterance < ownerActiveWindowMin → 不叫）。
      const checkedAt = nowOf();
      const checkNow = Number.isFinite(checkedAt) ? checkedAt : now;
      const latest = await readEventsSafe();
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
      if (!latest) {
        // 复查读不到最新账本：不能拿领取前的旧事件冒充复查结果（期间主人可能已发言）→ 不叫醒，按 abandoned 落账
        const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: checkNow });
        if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
        if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
        try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
        return done({ ok: true, action: 'abandoned', why: 'events-unavailable', claimId, roam });
      }
      // S4 BLOCK 修复：取世界后重新取 agent（可能已掉线/切换）；取不到或接口不全按 busy 处理 → 走 abandoned，不向过期 agent 发 followup。
      let agentNow = null;
      try { agentNow = d.agent(); if (agentNow && typeof agentNow.then === 'function') agentNow = await agentNow; } catch { agentNow = null; }
      const agentReady = !!agentNow && typeof agentNow === 'object' && isFn(agentNow.followup) && isFn(agentNow.whenIdle);
      let busyNow = true;
      if (agentReady) { try { busyNow = agentNow.status !== 'idle'; } catch { busyNow = true; } }
      let active = null;
      try { active = ownerActiveMinAgoFromEvents(latest, checkNow); } catch { active = null; }
      const re = preFollowupRecheck({ busy: busyNow, ownerActiveMinAgo: active === null ? undefined : active, ownerActiveWindowMin: resolved.ownerActiveWindowMin });
      if (!re || re.ok !== true || re.proceed !== true) {
        const why = (re && re.why) || 'recheck';
        const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: checkNow });
        if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
        if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
        try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
        return done({ ok: true, action: 'abandoned', why, claimId, roam });
      }

      // 7) 选本轮上下文（缺省空候选 → 仍写合法 wake-context-selected；不造话题、不写 intention-created）。
      let ctxIn = {};
      if (isFn(d.context)) { try { const got = await d.context({ claimId, date, events: latest, world, nowMs: now }); if (isObj(got)) ctxIn = got; } catch { ctxIn = {}; } }
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
      let sel;
      try {
        sel = selectContextForClaim({
          ...ctxIn, claimId, ts: now,
          candidates: Array.isArray(ctxIn.candidates) ? ctxIn.candidates : [],
        });
      } catch { sel = null; }
      if (!sel || sel.ok !== true || !sel.event) return done({ ok: false, action: 'error', why: 'select-context', claimId, roam });
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
      try { await d.append(sel.event); } catch { return done({ ok: false, action: 'error', why: 'append-context', claimId, roam }); }
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });

      // 8) 她自己的回合内容：固定前缀 + 可选事实处境（催词由 buildOwnTurnContent 拒 → 不发）。
      let situation;
      if (isFn(d.situation)) { try { const s = await d.situation({ claimId, date, selected: sel.selected, world, nowMs: now }); if (typeof s === 'string') situation = s; } catch { situation = undefined; } }
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
      const contentRes = buildOwnTurnContent(situation === undefined ? {} : { context: situation });
      if (!contentRes || contentRes.ok !== true || typeof contentRes.content !== 'string') return done({ ok: false, action: 'error', why: (contentRes && contentRes.reason) || 'bad-content', claimId, roam });
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });

      // 8.5) P4-E：送交前复验最新账本——取消/暂缓/待核的接回不送；领取后又有新来信就先让急事。
      let roomKey = null;
      try { const v = isFn(d.sessionId) ? d.sessionId() : null; roomKey = typeof v === 'string' && v.trim() !== '' ? v : null; } catch { roomKey = null; }
      const latest2 = await readEventsSafe();
      if (disposed) return done({ ok: true, action: 'skip', why: 'disposed' });
      if (!latest2) {
        const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: checkNow });
        if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
        try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
        return done({ ok: true, action: 'abandoned', why: 'events-unavailable', claimId, roam });
      }
      let claimSeq = null;
      for (const e of latest2) { try { if (isObj(e) && e.type === 'wake-opportunity' && e.id === claimId && Number.isInteger(e.seq)) claimSeq = e.seq; } catch { /* skip */ } }
      const selectedResume = Array.isArray(sel.selected) ? sel.selected.filter((s) => s && typeof s.ref === 'string' && s.ref.startsWith('resume:')).map((s) => s.ref.slice(7)) : [];
      let resumeStillOpen = true;
      if (selectedResume.length > 0) {
        try {
          const rp = resumeProjection(latest2);
          resumeStillOpen = selectedResume.every((root) => {
            const p = Array.isArray(rp.promises) ? rp.promises.find((x) => x && x.root === root) : null;
            return !!p && (p.state === 'pending-resume' || p.state === 'claimed');
          });
        } catch { resumeStillOpen = false; }
      }
      const urgentBefore = roomKey !== null && isInboundUrgent(roomKey);
      const preStop = (roomKey !== null && newInboundAfter(latest2, claimSeq)) || urgentBefore ? 'urgent-inbound' : (resumeStillOpen ? null : 'resume-not-eligible');
      if (preStop !== null) {
        const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: nowOf() });
        if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
        try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
        return done({ ok: true, action: 'abandoned', why: preStop, claimId, roam });
      }

      // 9) 交宿主：同一房间短临界区内同步复验空闲/急事 → createUserMessage → agent.followup → whenIdle。
      const lockOwner = {};
      let lock = { ok: true };
      if (roomKey !== null) {
        lock = acquireRoomTurn(roomKey, lockOwner);
        if (!lock.ok) {
          const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: nowOf() });
          if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
          try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
          return done({ ok: true, action: 'abandoned', why: 'room-busy', claimId, roam });
        }
      }
      let message = null;
      let settled = null;
      let gateWhy = null;
      let followupAt = now;
      try {
        if (disposed) gateWhy = 'disposed';
        else {
          let statusNow = 'idle';
          try { statusNow = agentNow.status; } catch { statusNow = 'busy'; }
          if (statusNow !== 'idle') gateWhy = 'busy';
          else if (roomKey !== null && isInboundUrgent(roomKey)) gateWhy = 'urgent-inbound';
        }
        if (gateWhy === null) {
          try { message = d.createUserMessage({ content: [{ type: 'text', text: contentRes.content }], source: { kind: WAKE_SOURCE_KIND } }); } catch { message = null; }
          if (!message) gateWhy = 'create-message';
        }
        if (gateWhy === null) {
          try { agentNow.followup(message); } catch { gateWhy = 'followup'; }
        }
        if (gateWhy === null) {
          // S4 BLOCK 修复：超时从 followup 成功那一刻起算（异步取世界的耗时不算进她的 5 分钟）。
          followupAt = nowOf();
          try { settled = agentNow.whenIdle(); } catch { settled = null; }
          inFlight = { claimId, startedAt: Number.isFinite(followupAt) ? followupAt : now };
        }
      } finally {
        if (roomKey !== null) releaseRoomTurn(roomKey, lockOwner);
      }
      if (gateWhy === 'disposed') return done({ ok: true, action: 'skip', why: 'disposed' });
      if (gateWhy === 'create-message' || gateWhy === 'followup') return done({ ok: false, action: 'error', why: gateWhy, claimId, roam });
      if (gateWhy !== null) {
        const ev = wakeOutcomeEvent({ claimId, outcome: 'abandoned', ts: nowOf() });
        if (!ev) return done({ ok: false, action: 'error', why: 'abandoned-event' });
        try { await d.append(ev); } catch { return done({ ok: false, action: 'error', why: 'append-abandoned' }); }
        return done({ ok: true, action: 'abandoned', why: gateWhy, claimId, roam });
      }
      if (settled && isFn(settled.then)) {
        try { settled.then(() => finish(claimId), () => undefined); } catch { /* 收不到结束信号就等超时 */ }
      }
      return done({ ok: true, action: 'followup', claimId, slotIndex: decision.slotIndex, content: contentRes.content, selected: sel.selected, roam });
    } catch {
      return done({ ok: false, action: 'error', why: 'internal' });
    } finally {
      ticking = false;
    }
  }

  return {
    tick,
    stop() { disposed = true; inFlight = null; },
    inFlight() { return inFlight ? { claimId: inFlight.claimId, startedAt: inFlight.startedAt } : null; },
  };
}
