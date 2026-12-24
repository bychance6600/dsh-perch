/**
 * 第 8 层 · 运行时换房协调：
 * 从宿主 session 投影读 waterline（contextPressure / sessionStats / turnBoundary / inbox ...），
 * 在每轮结束（drain 后）按 rotationAction 判定是否换房，再走 ensureTalkSession(forceRotate) 完成
 * rooms CAS swap + rotation 事件 + 旧会话归档。永不抛；所有未知/缺信息按不换房处理（fail-closed）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { rotationAction, hysteresisState } from './rotation.js';
import { naturalBoundary, rotationSuggestion } from './rotationpair.js';
import { ensureTalkSession, herActiveBinding } from './herhome.js';

const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isNum = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/** 宿主 projections 返回（sequenced / ok-wrapped / 裸 values）→ values 对象；读不到返回 null。 */
export function extractProjectionValues(result) {
  try {
    if (!isObj(result)) return null;
    if (isObj(result.values)) return result.values;
    if (isObj(result.value) && isObj(result.value.values)) return result.value.values;
    if (isObj(result.projection) && isObj(result.projection.values)) return result.projection.values;
    if (isObj(result.data) && isObj(result.data.values)) return result.data.values;
    if (isObj(result.contextPressure) || isObj(result.sessionStats) || isObj(result.turnBoundary)) return result;
  } catch { /* 坏值 */ }
  return null;
}

/** 投影里的水位、轮数、自然边界与 drain 判定（只读；缺字段不补默认 true）。 */
export function measureProjection(values) {
  const v = isObj(values) ? values : {};
  const cp = isObj(v.contextPressure) ? v.contextPressure : null;
  const contextWindow = cp && isNum(cp.contextWindow) && cp.contextWindow > 0 ? cp.contextWindow : null;
  let pressureTokens = null;
  if (cp) {
    for (const k of ['pressureTokens', 'projectedTokens', 'surfaceTokens', 'sampledSurfaceTokens']) {
      if (isNum(cp[k])) { pressureTokens = cp[k]; break; }
    }
  }
  const ratioOk = contextWindow !== null && pressureTokens !== null;
  const ratio = ratioOk ? Math.min(1, pressureTokens / contextWindow) : null;

  const stats = isObj(v.sessionStats) ? v.sessionStats : null;
  let turns = 0;
  if (stats && isNum(stats.turns)) turns = stats.turns;
  else if (stats && isNum(stats.turnCount)) turns = stats.turnCount;

  const boundary = {};
  const tb = isObj(v.turnBoundary) ? v.turnBoundary : null;
  let openTurn = null;
  if (tb && Object.prototype.hasOwnProperty.call(tb, 'openTurnStartSeq')) {
    openTurn = tb.openTurnStartSeq === null ? false : (tb.openTurnStartSeq === undefined ? null : true);
    if (openTurn !== null) boundary.closing = openTurn === false;
  }
  const uq = isObj(v.userQuestions) ? v.userQuestions : null;
  const questions = uq && isObj(uq.questions) ? uq.questions : null;
  if (questions && Array.isArray(questions.active)) boundary.questionAnswered = questions.active.length === 0;

  const inbox = isObj(v.inbox) ? v.inbox : null;
  const queues = inbox && isObj(inbox.queues) ? inbox.queues : null;
  const claim = inbox && isObj(inbox.claim) ? inbox.claim : null;
  const ap = isObj(v.approvalState) ? v.approvalState : null;
  const queueNextTurn = queues && Array.isArray(queues['next-turn']) ? queues['next-turn'] : null;
  const queueNextStep = queues && Array.isArray(queues['next-step']) ? queues['next-step'] : null;
  const claimPending = claim && Array.isArray(claim.pending) ? claim.pending : null;
  const claimInterrupted = claim && Array.isArray(claim.interrupted) ? claim.interrupted : null;
  const turnOpenKnown = ap && typeof ap.turnOpen === 'boolean' ? ap.turnOpen : null;
  if (queueNextTurn && queueNextStep && claimPending && claimInterrupted && turnOpenKnown !== null) {
    boundary.noPendingActions = queueNextTurn.length === 0 && queueNextStep.length === 0
      && claimPending.length === 0 && claimInterrupted.length === 0 && turnOpenKnown === false;
  }

  // drain：当前轮不在跑才算可换房（轮中一律等 turn/end）；缺投影字段时仅在明确 turnOpen===true 才判未 drain。
  let drained = true;
  if (turnOpenKnown === true) drained = false;
  else if (openTurn === true) drained = false;

  const boundaryVerdict = naturalBoundary(boundary);
  return { ratioOk, ratio, turns, boundary, boundaryVerdict, drained, pressureTokens, contextWindow };
}

function readArmed(root) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, 'rooms', 'rotation-state.json'), 'utf8'));
    if (isObj(j) && typeof j.armed === 'boolean') return j.armed;
  } catch { /* 没换过房/坏文件按默认 armed */ }
  return true;
}

/** 纯决策：基于投影值 + 滞回状态判断这次是否该换。manual 只接受 'owner'；她只能建议（suggest）。 */
export function planRotation({ root, values, manual, failure, suggestion, previousArmed } = {}) {
  const m = measureProjection(values);
  const armed = typeof previousArmed === 'boolean' ? previousArmed : (isStr(root) ? readArmed(root) : true);
  const hyst = m.ratioOk ? hysteresisState({ ratio: m.ratio, previousArmed: armed }) : { ok: false, armed: false };
  const sug = suggestion === undefined ? null : rotationSuggestion(suggestion);
  const herSuggest = !!(sug && sug.ok === true && sug.valid === true);
  const manualKind = manual === 'owner' ? 'owner' : undefined;
  let action;
  if (m.ratioOk) {
    action = rotationAction({
      ratio: m.ratio, turns: m.turns,
      naturalBoundary: m.boundaryVerdict.ok === true && m.boundaryVerdict.boundary === 'natural',
      manual: manualKind, failure: failure === true,
      // 决策用上一次落盘的 armed（回落 <=40% 重新武装；成功换房才在 roomwire 里消耗成 false）。
      hysteresisArmed: armed,
    });
    if (action && action.action === 'none' && herSuggest) action = { ok: true, action: 'suggest', reason: 'her-suggest', drain: true };
  } else if (manualKind === 'owner') action = { ok: true, action: 'rotate', reason: 'manual-owner', drain: true };
  else if (failure === true) action = { ok: true, action: 'rotate', reason: 'failure', drain: true };
  else if (herSuggest) action = { ok: true, action: 'suggest', reason: 'her-suggest', drain: true };
  else action = { ok: false, action: 'none', reason: 'no-pressure', drain: false };
  const shouldRotate = action.ok === true && action.action === 'rotate' && m.drained === true;
  return { ...m, previousArmed: armed, nextArmed: hyst.ok ? hyst.armed : null, hysteresisArmed: hyst.ok ? hyst.armed : null, action, suggestion: sug, shouldRotate };
}

/** turn/end 事件是否终局失败（重试/降级之后仍以 error 收尾）；只认明确的错误结束。 */
export function isTurnFailureEvent(event, projectionValues) {
  try {
    const r = event && isObj(event.data) && isObj(event.data.reason) ? event.data.reason
      : (event && isObj(event.reason) ? event.reason : null);
    if (r && r.kind === 'error') return true;
    const v = isObj(projectionValues) ? projectionValues : null;
    const last = v && isObj(v.turnBoundary) && isObj(v.turnBoundary.lastTurnEnd) ? v.turnBoundary.lastTurnEnd : null;
    if (last && isObj(last.reason) && last.reason.kind === 'error') return true;
  } catch { /* 坏事件按非失败 */ }
  return false;
}

function getSvc(ctx, name) {
  try {
    const g = ctx && typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    if (g !== undefined && g !== null) return g;
  } catch { /* 回落属性 */ }
  try { return ctx ? ctx[name] : undefined; } catch { return undefined; }
}

/**
 * 创建换房协调器（每个插件实例一个；纯内存 + 已有 rooms/rotation 状态文件）。
 * 依赖均可注入，便于测试。
 */
export function createRotationRuntime(opts = {}) {
  const root = isStr(opts.root) ? path.resolve(opts.root) : '';
  const ledgerFile = isStr(opts.ledgerFile) ? opts.ledgerFile : undefined;
  const ctx = opts.ctx || null;
  const ensure = typeof opts.ensure === 'function' ? opts.ensure : ensureTalkSession;
  const activeOf = typeof opts.activeOf === 'function' ? opts.activeOf : herActiveBinding;
  const delayMs = isNum(opts.delayMs) ? opts.delayMs : 60;
  const retryDelayMs = isNum(opts.retryDelayMs) ? opts.retryDelayMs : 250;
  const maxDrainRetries = Number.isInteger(opts.maxDrainRetries) && opts.maxDrainRetries >= 0 ? opts.maxDrainRetries : 2;
  const setTimer = typeof opts.setTimer === 'function' ? opts.setTimer : ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = typeof opts.clearTimer === 'function' ? opts.clearTimer : ((id) => clearTimeout(id));
  const shouldArchive = opts.archive !== false;

  let chain = Promise.resolve();
  let timer = null;
  let timerFailure = false;
  let timerAttempts = 0;
  let pending = null;
  let disposed = false;
  let last = null;

  const readValues = async (sessionId) => {
    try {
      const sc = getSvc(ctx, 'sessionController');
      if (!sc || typeof sc.projections !== 'function') return null;
      // 宿主 sessionController.projections(request, signal) 会立刻 signal.throwIfAborted()，不传 signal 会变成永远读不到投影。
      const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(5000) : new AbortController().signal;
      const res = await sc.projections({ sessionId }, signal);
      return extractProjectionValues(res);
    } catch { return null; }
  };

  const summarize = (plan, extra = {}) => ({
    action: plan && plan.action ? { action: plan.action.action, reason: plan.action.reason, drain: plan.action.drain === true } : null,
    ratio: plan && plan.ratioOk ? plan.ratio : null,
    turns: plan ? plan.turns : 0,
    boundary: plan ? { boundary: plan.boundaryVerdict.boundary, missing: plan.boundaryVerdict.missing } : null,
    ...extra,
  });

  const checkOnce = async (request = {}) => {
    if (disposed) return { ok: false, rotated: false, why: 'disposed' };
    if (root === '') return { ok: false, rotated: false, why: 'no-root' };
    if (typeof opts.ready === 'function') {
      try { if (opts.ready() !== true) return { ok: false, rotated: false, why: 'not-ready' }; } catch { /* 当未就绪 */ return { ok: false, rotated: false, why: 'not-ready' }; }
    }
    const active = activeOf(root);
    if (!active || !isStr(active.sessionId)) return { ok: false, rotated: false, why: 'no-binding' };
    if (request.sessionId !== undefined && request.sessionId !== active.sessionId) return { ok: true, rotated: false, why: 'session-changed', sessionId: active.sessionId };

    const manual = request.manual === 'owner' || pending?.manual === 'owner' ? 'owner' : undefined;
    const failure = request.failure === true || pending?.failure === true;
    const suggestion = request.suggestion !== undefined ? request.suggestion : pending?.suggestion;

    const values = await readValues(active.sessionId);
    const plan = planRotation({ root, values, manual, failure, suggestion });
    // 回落 <=40%：重新武装滞回（只恢复 armed=true，不提前消耗；消耗只在 roomwire 换房成功时落盘）。
    if (plan.ratioOk && plan.previousArmed === false && plan.nextArmed === true) {
      try {
        const file = path.join(root, 'rooms', 'rotation-state.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
        fs.writeFileSync(tmp, JSON.stringify({ armed: true, ratio: plan.ratio }), 'utf8');
        fs.renameSync(tmp, file);
      } catch { /* 状态写失败下次再试，不挡判定 */ }
    }
    const head = summarize(plan, { sessionId: active.sessionId, previousSessionId: null });

    if (!plan.shouldRotate) {
      if ((manual === 'owner' || failure === true) && plan.drained !== true) {
        pending = { manual, failure, suggestion };
        last = { ok: true, rotated: false, deferred: 'drain', ...head };
        return last;
      }
      last = { ok: true, rotated: false, ...head };
      return last;
    }

    const wr = getSvc(ctx, 'workspaceRegistry');
    const sc = getSvc(ctx, 'sessionController');
    if (!wr || !sc || typeof sc.create !== 'function' || typeof sc.rename !== 'function') {
      last = { ok: false, rotated: false, why: 'no-host-services', ...head };
      return last;
    }
    let extra = {};
    try {
      const rawExtra = typeof opts.rotationExtra === 'function' ? await opts.rotationExtra() : opts.rotationExtra;
      if (isObj(rawExtra)) extra = rawExtra;
    } catch { extra = {}; }
    const rotation = { ...extra, boundary: plan.boundary, turns: plan.turns };
    if (plan.ratioOk) rotation.ratio = plan.ratio;
    if (manual === 'owner') rotation.manual = 'owner';
    else if (failure === true) rotation.failure = true;
    if (suggestion !== undefined) rotation.suggestion = suggestion;

    let out;
    try { if (typeof opts.onRotateStart === 'function') await opts.onRotateStart({ previousSessionId: active.sessionId }); } catch { /* 换房开始钩子失败不挡换房 */ }
    let rotateInfo = { ok: false, sessionId: null, previousSessionId: active.sessionId };
    try {
      try {
        out = await ensure({ workspaceRegistry: wr, sessionController: sc, root, forceRotate: true, rotation, ...(ledgerFile ? { ledgerFile } : {}) });
      } catch { out = { ok: false, why: 'rotation-failed' }; }
      if (!(out && out.ok === true && out.swapped === true)) {
        if (manual === 'owner' || failure === true) pending = null;
        rotateInfo = { ...rotateInfo, sessionId: out && typeof out.sessionId === 'string' ? out.sessionId : null };
        last = { ok: false, rotated: false, why: (out && out.why) || 'rotation-failed', ...head };
        return last;
      }
      pending = null;
      rotateInfo = { ...rotateInfo, ok: true, sessionId: out.sessionId };

      let archived = false;
      let archiveWhy = null;
      if (shouldArchive) {
        try {
          if (typeof wr.archiveSession === 'function') {
            await wr.archiveSession(active.sessionId, { stopActivity: true });
            archived = true;
          } else archiveWhy = 'no-archive-api';
        } catch { archiveWhy = 'archive-failed'; }
      } else archiveWhy = 'disabled';

      try {
        if (typeof opts.onRotated === 'function') await opts.onRotated({ sessionId: out.sessionId, previousSessionId: active.sessionId, reason: plan.action ? plan.action.reason : null });
      } catch { /* 换房后回调失败不影响换房结果 */ }
      last = {
        ok: true, rotated: true, ...head,
        sessionId: out.sessionId, previousSessionId: active.sessionId, workspaceId: out.workspaceId,
        archived, ...(archiveWhy !== undefined ? { archiveWhy } : {}),
      };
      return last;
    } finally {
      try { if (typeof opts.onRotateEnd === 'function') await opts.onRotateEnd(rotateInfo); } catch { /* 换房收尾钩子失败不影响换房结果 */ }
    }
  };

  const check = (request = {}) => {
    // 串行化：同一时刻只允许一次判定/换房；后续请求等前一个结束再看最新绑定。
    const run = chain.then(() => checkOnce(request), () => checkOnce(request));
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  const schedule = (sessionId, failure, delay) => {
    if (disposed || root === '') return null;
    try {
      const a = activeOf(root);
      if (!a || a.sessionId !== sessionId) return null;
    } catch { return null; }
    if (failure === true) timerFailure = true;
    if (timer !== null) return timer;
    timerAttempts = 0;
    timer = setTimer(() => {
      timer = null;
      const failed = timerFailure; timerFailure = false;
      void check({ sessionId, failure: failed }).then((res) => {
        if (disposed || !res) return;
        if (res.deferred === 'drain' && timerAttempts < maxDrainRetries) {
          timerAttempts += 1;
          timer = setTimer(() => {
            timer = null;
            const againFail = timerFailure; timerFailure = false;
            void check({ failure: againFail });
          }, retryDelayMs);
        }
      }).catch(() => {});
    }, delay);
    return timer;
  };

  const onTurnEnd = (sessionId, event) => {
    try {
      if (!isStr(sessionId)) return null;
      const failure = isTurnFailureEvent(event);
      return schedule(sessionId, failure, delayMs);
    } catch { return null; }
  };

  const dispose = () => {
    disposed = true;
    try { if (timer !== null) { clearTimer(timer); timer = null; } } catch { /* 清理不抛 */ }
  };

  return {
    check,
    rotateNow: () => check({ manual: 'owner' }),
    onTurnEnd,
    dispose,
    status: () => ({ binding: root === '' ? null : activeOf(root), last, pending: pending ? { manual: pending.manual, failure: pending.failure === true } : null }),
  };
}
