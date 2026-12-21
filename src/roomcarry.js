/**
 * 第 8 层 · 补丁 2/5/6/7 房间/换房层接线（core-211）：把成长轨迹/关系状态/盲测指标/压缩漂移闸汇聚成换房携带包。
 * 纯函数：不写盘、不联网、不起子进程、不读时钟、不改入参、永不抛；结论只取自对应模块，不推断、不造指标。
 */
import { growthTrajectories } from './growth.js';
import { personOf, relationState } from './interact.js';
import { blindMetrics, meetsThresholds } from './blindset.js';
import { compressionGate, keepsOldProfile } from './driftgate.js';
import { planSwap } from './roomtx.js';

export const CARRYOVER_VERSION = 'room-carryover:v1';
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const isArr = (v) => { try { return Array.isArray(v); } catch { return false; } };
const isObj = (v) => { try { return v !== null && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
function isPlain(v) {
  try {
    if (v === null || typeof v !== 'object') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}
const read = (o, k) => { try { return o[k]; } catch { return undefined; } };

/** opts.persons 非空字符串数组（去重保序）→ 数组；其它 → null（按缺省推出）。 */
function readPersons(o) {
  const raw = read(o, 'persons');
  const out = [];
  const seen = new Set();
  try {
    if (!isArr(raw) || raw.length === 0) return null;
    for (let i = 0; i < raw.length; i += 1) {
      const id = raw[i];
      if (!nonEmpty(id)) return null;
      if (!seen.has(id)) { seen.add(id); out.push(id); }
    }
    return out;
  } catch { return null; }
}
/** 从 events 的 person 事件用 personOf 去重推出 personId（保序）。 */
function personsFromEvents(events) {
  const out = [];
  const seen = new Set();
  try {
    for (let i = 0; i < events.length; i += 1) {
      const id = personOf(events[i]);
      if (nonEmpty(id) && !seen.has(id)) { seen.add(id); out.push(id); }
    }
  } catch { /* 坏账本视图当作空 */ }
  return out;
}

export function buildRoomCarryover(events, opts = {}) {
  try {
    if (!isArr(events)) return { ok: false, why: 'bad-args' };
    const o = isObj(opts) ? opts : {};
    const growth = growthTrajectories(events);
    const persons = readPersons(o);
    const relations = [];
    for (const personId of (persons !== null ? persons : personsFromEvents(events))) {
      relations.push({ personId, state: relationState(events, { personId }) });
    }
    let blind = null;
    const judged = read(o, 'blindJudged');
    if (isArr(judged)) {
      const metrics = blindMetrics(judged);
      blind = { metrics, verdict: meetsThresholds(metrics) };
    }
    let drift = null;
    const run = read(o, 'compressRun');
    if (isPlain(run)) drift = { gate: compressionGate(run), keepsOldProfile: keepsOldProfile(run) };
    const now = read(o, 'now');
    const carryover = {
      version: CARRYOVER_VERSION, builtAt: now ?? null, growth, relations, blind, drift,
    };
    return { ok: true, carryover };
  } catch { return { ok: false, why: 'bad-args' }; }
}

export function roomSwapCarryPlan(input) {
  try {
    if (!isObj(input)) return { ok: false, why: 'bad-args' };
    const now = read(input, 'now');
    const plan = planSwap({
      rows: read(input, 'rows'), scope: read(input, 'scope'), fromSessionId: read(input, 'fromSessionId'),
      toSessionId: read(input, 'toSessionId'), epoch: read(input, 'epoch'), now,
    });
    if (!isObj(plan)) return { ok: false, why: 'bad-args' };
    if (plan.ok !== true) return plan;
    const rawOpts = read(input, 'opts');
    let carryOpts;
    try { carryOpts = { ...(isObj(rawOpts) ? rawOpts : {}), now }; } catch { carryOpts = { now }; }
    const built = buildRoomCarryover(read(input, 'events'), carryOpts);
    if (!isObj(built) || built.ok !== true) return { ok: false, why: 'carryover-failed' };
    return { ok: true, plan, carryover: built.carryover };
  } catch { return { ok: false, why: 'bad-args' }; }
}
