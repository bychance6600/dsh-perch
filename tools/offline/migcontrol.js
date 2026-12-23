/**
 * M8 · 灰度放量 / 限流 / 停止开关 / 版本级暂停（迁移器方案 v4 §9「灰度」）。
 * 纯策略、零依赖、注入时钟；不接真实宿主、不发网络、不写盘；永不抛。
 * 与既有 makeRollout（错误预算熔断）组合：admit 依次过 停止开关 → 版本级暂停 → 兼容判定 → 熔断 → 灰度桶 → 限流；
 * 只有前几道闸都放行才扣限流令牌；record 把结果喂给熔断器；放量台阶由操作者/编排器显式 promote（熔断打开时不许升档）。
 */
import { compatibilityCheck, makeRollout } from './migcompat.js';

/** 灰度台阶（百分比，升序；最后一档必须是 100）。 */
export const ROLLOUT_STAGES = Object.freeze([1, 5, 25, 100]);
/** 版本级暂停的三个维度。 */
export const VERSION_KINDS = Object.freeze(['legacyVersion', 'newVersion', 'converterVersion']);
/** 默认限流：令牌桶（容量 burst，每分钟补 maxPerMinute 个）。 */
export const DEFAULT_RATE = Object.freeze({ maxPerMinute: 30, burst: 10 });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPosInt = (v) => Number.isInteger(v) && v > 0;

/** 稳定的灰度分桶：FNV-1a(32) 对实例键取 0..9999；同一键在同一百分比下永远同侧（放量可复现、不会来回抖）。 */
export function rolloutBucket(key) {
  try {
    const s = typeof key === 'string' ? key : String(key ?? '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return (h >>> 0) % 10000;
  } catch { return 0; }
}

/**
 * 创建灰度控制器。opts:
 * { stages?: number[], now?: () => number|Date, rate?: {maxPerMinute, burst}, windowSize?, errorRate?, consecutiveFails?,
 *   state?: exportState() 的返回值（恢复 stopped/stopReason/stage/paused） }
 */
export function createMigrationControl(opts = {}) {
  const o = isObj(opts) ? opts : {};
  const stages = Array.isArray(o.stages) && o.stages.length > 0 && o.stages.every((p) => typeof p === 'number' && p > 0 && p <= 100) && o.stages.every((p, i) => i === 0 || p > o.stages[i - 1]) && o.stages[o.stages.length - 1] === 100
    ? Object.freeze([...o.stages]) : ROLLOUT_STAGES;
  const rateCfg = isObj(o.rate) ? o.rate : {};
  const rate = Object.freeze({
    maxPerMinute: typeof rateCfg.maxPerMinute === 'number' && Number.isFinite(rateCfg.maxPerMinute) && rateCfg.maxPerMinute > 0 ? rateCfg.maxPerMinute : DEFAULT_RATE.maxPerMinute,
    burst: isPosInt(rateCfg.burst) ? rateCfg.burst : DEFAULT_RATE.burst,
  });
  const clock = typeof o.now === 'function' ? o.now : () => Date.now();
  const msNow = () => {
    try {
      const raw = clock();
      const t = raw instanceof Date ? raw.getTime() : Number(raw);
      return Number.isFinite(t) ? t : Date.now();
    } catch { return Date.now(); }
  };
  const breakerOpts = { now: msNow };
  for (const k of ['windowSize', 'errorRate', 'consecutiveFails']) if (o[k] !== undefined) breakerOpts[k] = o[k];
  const breaker = makeRollout(isObj(o.breaker) ? { ...breakerOpts, ...o.breaker } : breakerOpts);
  let stopped = false, stopReason = null, stage = 0;
  const paused = { legacyVersion: new Set(), newVersion: new Set(), converterVersion: new Set() };
  const restored = isObj(o.state) ? o.state : null;
  if (restored) {
    if (restored.stopped === true) { stopped = true; stopReason = typeof restored.stopReason === 'string' ? restored.stopReason : 'restored'; }
    if (Number.isInteger(restored.stage) && restored.stage >= 0 && restored.stage < stages.length) stage = restored.stage;
    const rp = isObj(restored.paused) ? restored.paused : {};
    for (const kind of VERSION_KINDS) if (Array.isArray(rp[kind])) for (const v of rp[kind]) if (typeof v === 'string' && v !== '') paused[kind].add(v);
  }
  let tokens = rate.burst, lastRefill = null;

  const refill = (nowMs) => {
    if (lastRefill === null) { lastRefill = nowMs; return; }
    if (nowMs > lastRefill) {
      tokens = Math.min(rate.burst, tokens + ((nowMs - lastRefill) * rate.maxPerMinute) / 60000);
      lastRefill = nowMs;
    }
  };
  const deny = (why, extra = {}) => ({ ok: false, allowed: false, why, ...extra });
  const state = () => {
    try {
      const p = {};
      for (const kind of VERSION_KINDS) p[kind] = [...paused[kind]].sort();
      return {
        stopped, stopReason, stage, percent: stages[stage], stages: [...stages],
        paused: p, breaker: breaker.state(),
        rate: { maxPerMinute: rate.maxPerMinute, burst: rate.burst, tokens: Math.round(tokens * 1000) / 1000 },
      };
    } catch { return { stopped: true, stopReason: 'state-failed', stage, percent: stages[stage], paused: {}, breaker: null, rate: null }; }
  };

  /** 是否放行这个实例的这次迁移。永不抛；拒绝带稳定 why。 */
  const admit = (req) => {
    try {
      if (!isObj(req)) return deny('bad-request');
      if (stopped) return deny('stopped', { reason: stopReason });
      for (const kind of VERSION_KINDS) if (typeof req[kind] === 'string' && paused[kind].has(req[kind])) return deny('version-paused', { versionKind: kind, version: req[kind] });
      const compat = compatibilityCheck({ legacyVersion: req.legacyVersion, newVersion: req.newVersion, osFamily: req.osFamily, osMajor: req.osMajor });
      if (!compat.ok) return deny('incompatible', { action: compat.action, reason: compat.why });
      const nowMs = msNow();
      breaker.tryClose(nowMs);
      if (breaker.state().open) return deny('circuit-open');
      const percent = stages[stage];
      const key = typeof req.instanceId === 'string' && req.instanceId !== '' ? req.instanceId : null;
      let bucket = null;
      if (key === null) { if (percent < 100) return deny('missing-key', { percent }); }
      else { bucket = rolloutBucket(key); if (percent < 100 && bucket >= percent * 100) return deny('out-of-cohort', { percent, bucket }); }
      refill(nowMs);
      if (tokens < 1) {
        const perMs = rate.maxPerMinute / 60000;
        return deny('rate-limited', { retryAfterMs: Math.ceil((1 - tokens) / perMs), percent, bucket });
      }
      tokens -= 1;
      return { ok: true, allowed: true, why: null, stage, percent, bucket };
    } catch { return deny('control-failed'); }
  };

  /** 记一次迁移结果给熔断器（'ok'/'fail'/boolean）。 */
  const record = (outcome) => {
    try { return breaker.record(outcome === true || outcome === 'ok' ? 'ok' : 'fail'); } catch { return breaker.state(); }
  };
  /** 升一档灰度；熔断打开时拒绝；到顶后拒绝。状态/暂停/限流不受影响。 */
  const promote = () => {
    try {
      if (stage >= stages.length - 1) return { ok: false, why: 'at-final-stage', stage, percent: stages[stage] };
      if (breaker.state().open) return { ok: false, why: 'circuit-open', stage, percent: stages[stage] };
      stage += 1;
      return { ok: true, stage, percent: stages[stage] };
    } catch { return { ok: false, why: 'control-failed' }; }
  };
  /** 停止开关：压下去就拦所有迁移（直到显式 releaseStop）。 */
  const engageStop = (reason) => { stopped = true; stopReason = typeof reason === 'string' && reason !== '' ? reason : 'manual'; return { ok: true, stopped: true, reason: stopReason }; };
  const releaseStop = () => { stopped = false; stopReason = null; return { ok: true, stopped: false }; };
  /** 版本级暂停：kind ∈ VERSION_KINDS；精确匹配该版本字符串。 */
  const pauseVersion = (kind, version) => {
    if (!VERSION_KINDS.includes(kind) || typeof version !== 'string' || version.trim() === '') return { ok: false, why: 'bad-version' };
    paused[kind].add(version);
    return { ok: true, paused: true, kind, version };
  };
  const resumeVersion = (kind, version) => {
    if (!VERSION_KINDS.includes(kind) || typeof version !== 'string' || version === '') return { ok: false, why: 'bad-version' };
    const existed = paused[kind].delete(version);
    return { ok: true, resumed: existed, kind, version };
  };
  /** 可落盘/跨重启恢复的控制面快照（不含令牌桶与熔断窗口：重启后从满桶/空窗口重新计，如实）。 */
  const exportState = () => {
    const p = {};
    for (const kind of VERSION_KINDS) p[kind] = [...paused[kind]].sort();
    return { version: 'migcontrol-v1', stopped, stopReason, stage, paused: p };
  };

  return Object.freeze({ thresholds: { stages: [...stages], rate }, admit, record, promote, engageStop, releaseStop, pauseVersion, resumeVersion, state, exportState });
}
