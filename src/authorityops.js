/** core-208 第 3 层 #10 编排层：署理模式切换/重置前置检查/删除审计调用约束；纯函数、永不抛、不写盘；真实执行归宿主。 */
import { grantProxy, isProxyActive, modeFor } from './writeguard.js';
import { DELETION_SCOPES, planReset } from './identitygate.js';
import { DATA_SCOPES, DELETION_AUDIT_RESULT, makeDeletionAudit, isMinimalAudit } from './deletionmap.js';
export const OPERATOR_MODES = Object.freeze(['personal', 'proxy']);
const SCOPES = Object.freeze([...new Set([...DELETION_SCOPES, ...DATA_SCOPES])]);
const IMPACT = Object.freeze([...DATA_SCOPES]);
const WINDOW = 5 * 60 * 1000;
const nonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isArr = (v) => { try { return Array.isArray(v); } catch { return false; } };
function parseTime(v) {
  try {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (v instanceof Date) { const ms = v.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof v === 'string') { const ms = Date.parse(v); return Number.isFinite(ms) ? ms : null; }
    return null;
  } catch { return null; }
}
const nowValue = (now) => (now === undefined ? Date.now() : parseTime(now));
/** 可信宿主 owner：authenticated===true && viewer==='owner' && instanceId 非空串。永不抛。 */
export function isOwnerHost(host) {
  try {
    if (host === null || typeof host !== 'object') return false;
    let authenticated; let viewer; let instanceId;
    try { ({ authenticated, viewer, instanceId } = host); } catch { return false; }
    return authenticated === true && viewer === 'owner' && nonEmptyString(instanceId);
  } catch { return false; }
}
/** 二次确认：true 或 {confirmed:true, at 合法且 |now-at|<=5min}；坏 → false。永不抛。 */
export function confirmOk(confirm, now) {
  try {
    if (confirm === true) return true;
    if (confirm === null || typeof confirm !== 'object') return false;
    let confirmed; let at;
    try { ({ confirmed, at } = confirm); } catch { return false; }
    if (confirmed !== true) return false;
    const atMs = parseTime(at); if (atMs === null) return false;
    const nowMs = now === undefined ? Date.now() : parseTime(now);
    return nowMs !== null && Math.abs(nowMs - atMs) <= WINDOW;
  } catch { return false; }
}
/** 署理模式切换：owner + 二次确认；personal 退出；proxy 须显式 grantRequest 且生效。永不抛。 */
export function switchMode(input) {
  const fail = (why) => ({ ok: false, why });
  try {
    if (input === null || typeof input !== 'object') return fail('forbidden');
    let host; let target; let confirm; let now; let grantRequest;
    try { ({ host, target, confirm, now, grantRequest } = input); } catch { return fail('bad-args'); }
    if (!isOwnerHost(host)) return fail('forbidden');
    const nowMs = nowValue(now); if (nowMs === null) return fail('bad-args');
    if (typeof target !== 'string' || !OPERATOR_MODES.includes(target)) return fail('bad-args');
    if (!confirmOk(confirm, nowMs)) return fail('not-confirmed');
    if (target === 'personal') return { ok: true, mode: 'personal', grant: null };
    let res = null; try { res = grantProxy(grantRequest, { now: nowMs }); } catch { res = null; }
    if (!res || res.ok !== true) return fail(res && res.reason === 'expired' ? 'expired' : 'invalid-grant');
    if (!isProxyActive(res.grant, { now: nowMs })) return fail('expired');
    return { ok: true, mode: 'proxy', grant: res.grant };
  } catch { return fail('bad-args'); }
}
function scopeList(scope) {
  try {
    if (scope === undefined || scope === null) return [...IMPACT];
    if (typeof scope === 'string') return SCOPES.includes(scope) ? [scope] : null;
    if (!isArr(scope) || scope.length === 0) return null;
    const out = [];
    for (let i = 0; i < scope.length; i += 1) {
      const s = scope[i];
      if (typeof s !== 'string' || !SCOPES.includes(s)) return null;
      if (!out.includes(s)) out.push(s);
    }
    return out;
  } catch { return null; }
}
function proxyActiveIn(state, nowMs) {
  if (state === null || typeof state !== 'object') return false;
  let grant; let mode; let modeForField; let expiresAt;
  try { ({ grant, mode, modeFor: modeForField, expiresAt } = state); } catch { return false; }
  if (grant !== undefined && grant !== null) {
    let m = 'personal'; try { m = modeFor(grant, { now: nowMs }); } catch { m = 'personal'; }
    if (m === 'proxy') return true;
  }
  if (mode === 'proxy' || modeForField === 'proxy') {
    if (expiresAt !== undefined) { const exp = parseTime(expiresAt); if (exp !== null && exp <= nowMs) return false; }
    if (grant !== undefined && grant !== null) return false;
    return true;
  }
  return false;
}
/** 重置前置检查：owner + 二次确认 + 个人模式 + scope 合法；返回影响范围与步骤，不执行。永不抛。 */
export function resetPrecheck(input) {
  const fail = (why, message) => ({ ok: false, why, message });
  try {
    if (input === null || typeof input !== 'object') return fail('forbidden', '需要主人身份');
    let host; let confirm; let now; let scope; let state; let plan;
    try { ({ host, confirm, now, scope, state, plan } = input); } catch { return fail('bad-args', '参数无效'); }
    if (!isOwnerHost(host)) return fail('forbidden', '需要主人身份');
    const nowMs = nowValue(now); if (nowMs === null) return fail('bad-args', '时间无效');
    if (!confirmOk(confirm, nowMs)) return fail('not-confirmed', '需要二次确认');
    if (proxyActiveIn(state, nowMs)) return fail('proxy-active', '当前在署理模式，先回到个人模式');
    const scopes = scopeList(scope); if (scopes === null) return fail('invalid-scope', '范围无效');
    const out = {
      ok: true, allowed: true, scope: scopes, impact: [...IMPACT],
      steps: ['先停调度/渠道/感知', '封存旧数据（rename）', '记录 reset-started', '执行重置（按 scope）', '记录 reset-completed'],
    };
    if (plan !== undefined) {
      let pr = null; try { pr = planReset(plan, { now: nowMs }); } catch { pr = null; }
      out.plan = pr && pr.ok === true ? pr.plan : null;
      out.planReason = pr ? pr.reason : 'bad-input';
    }
    return out;
  } catch { return fail('bad-args', '参数无效'); }
}
function deletedAtOf(at) {
  try {
    if (typeof at === 'string' || typeof at === 'number') return at;
    return at.toISOString();
  } catch { return null; }
}
/** 删除审计调用约束：owner + scopes 合法枚举 + at 合法 + 固定 result；只产三键最小审计，不写盘。永不抛。 */
export function deletionAuditCall(input) {
  const fail = (why) => ({ ok: false, why });
  try {
    if (input === null || typeof input !== 'object') return fail('forbidden');
    let host; let at; let scopes; let result; let index;
    try { ({ host, at, scopes, result, index } = input); } catch { return fail('bad-args'); }
    if (!isOwnerHost(host)) return fail('forbidden');
    if (!isArr(scopes) || scopes.length === 0) return fail('invalid-scope');
    const copied = [];
    try {
      for (let i = 0; i < scopes.length; i += 1) {
        const s = scopes[i];
        if (typeof s !== 'string' || !SCOPES.includes(s)) return fail('invalid-scope');
        copied.push(s);
      }
    } catch { return fail('invalid-scope'); }
    if (parseTime(at) === null) return fail('invalid-at');
    if (result !== DELETION_AUDIT_RESULT) return fail('invalid-audit');
    if (index !== undefined && !(typeof index === 'number' && Number.isInteger(index) && index >= 0)) return fail('bad-args');
    const deletedAt = deletedAtOf(at);
    let audit = null;
    const made = makeDeletionAudit({ deletedAt, scopes: copied });
    if (made && made.ok === true) audit = made.audit;
    else audit = { deletedAt, scopes: copied, result: DELETION_AUDIT_RESULT };
    if (!isMinimalAudit(audit)) return fail('invalid-audit');
    return { ok: true, audit };
  } catch { return fail('bad-args'); }
}
