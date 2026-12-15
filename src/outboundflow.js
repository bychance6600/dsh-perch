/**
 * 第 3 层/第 2 层 · 出站链路接线（core-157）：outgate → echo → thirdPerson(只观测)
 * → crossAudience → outputCheck → qqadapter.outbound。纯函数：永不抛、不改入参、不读时钟、无分数。
 */
import { classifyOutput, scrubEcho, SOFT_REFUSAL } from './outgate.js';
import { scanThirdPerson, thirdPersonAudit } from './monologue.js';
import { crossAudienceCheck, CROSS_REFUSAL } from './crossaudience.js';
import { outputCheck } from './outputcheck.js';
import { outbound } from './qqadapter.js';

export const OUTBOUND_STEPS = Object.freeze(['outgate', 'echo', 'thirdPersonObserve', 'crossAudience', 'outputCheck', 'adapter']);
export const THIRD_PERSON_OBSERVE_ONLY = true;
export const OUTBOUND_REFUSAL_BY = Object.freeze(['outgate', 'cross-audience']);

const bad = (reason) => ({ ok: false, reason, text: null, adapter: null, report: null });
const safeIsArray = (v) => { try { return Array.isArray(v); } catch { return false; } };
const isObjLike = (v) => v !== null && (typeof v === 'object' || typeof v === 'function');
function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const readField = (obj, key, fallback) => { try { const v = obj[key]; return v === undefined ? fallback : v; } catch { return fallback; } };

export function prepareOutbound(input) {
  try {
    if (!isPlainObject(input)) return bad('bad-input');
    const text = readField(input, 'text');
    if (typeof text !== 'string') return bad('bad-input');
    if (text === '') return bad('empty-text');
    const target = readField(input, 'target');
    if (!isPlainObject(target)) return bad('bad-target');

    const eventsIn = readField(input, 'events');
    const events = safeIsArray(eventsIn) ? eventsIn : [];
    const refsIn = readField(input, 'refs');
    const refs = safeIsArray(refsIn) ? refsIn : [];
    const audienceIn = readField(input, 'audience');
    const audience = typeof audienceIn === 'string' && audienceIn !== '' ? audienceIn : null;
    const poolIn = readField(input, 'pool');
    const pool = safeIsArray(poolIn) ? poolIn : null;
    const echoIn = readField(input, 'echo');
    const echo = isObjLike(echoIn) ? echoIn : null;
    const metaIn = readField(input, 'thirdPersonMeta');
    const meta = isObjLike(metaIn) ? metaIn : {};

    // ① outgate：pass/downgrade 取 v.text；block 取 replacement（缺失则 SOFT_REFUSAL）
    const v = classifyOutput(text);
    let t = v.action === 'block'
      ? (typeof v.replacement === 'string' && v.replacement !== '' ? v.replacement : SOFT_REFUSAL)
      : v.text;
    let blockedBy = v.action === 'block' ? 'outgate' : null;

    // ② echo：仅非 block 且 echo.fragments 为数组
    let echoReport = null;
    if (v.action !== 'block' && echo !== null) {
      const fragments = readField(echo, 'fragments');
      if (safeIsArray(fragments)) {
        const e = scrubEcho(t, fragments, { used: readField(echo, 'used'), budget: readField(echo, 'budget') });
        t = e.text;
        echoReport = { stripped: e.stripped, used: e.used };
      }
    }

    // ③ thirdPerson：只观测，不改 text、不拦
    const tp = scanThirdPerson(t);
    const audit = thirdPersonAudit(t, meta);
    const thirdPerson = { hitFlags: tp.hitFlags, audit };

    // ④ crossAudience：仅 audience 非空串且 pool 为数组
    let crossAudience = { hit: false, action: 'skipped', reasonCode: null };
    if (audience !== null && pool !== null) {
      const ca = crossAudienceCheck(t, audience, pool);
      if (ca.hit === true) {
        t = typeof ca.publicText === 'string' && ca.publicText !== '' ? ca.publicText : CROSS_REFUSAL;
        blockedBy = blockedBy ?? 'cross-audience';
      }
      crossAudience = { hit: ca.hit, action: ca.action, reasonCode: ca.reasonCode };
    }

    // ⑤ outputCheck：仅 blockedBy 为 null
    let outputCheckReport = null;
    if (blockedBy === null) {
      const oc = outputCheck(events, { text: t, refs });
      t = oc.text;
      outputCheckReport = { uncertain: oc.uncertain, missingRefs: oc.missingRefs };
    }

    // ⑥ adapter：qqadapter.outbound(target, t)
    const ad = outbound(target, t);
    const report = {
      outgate: { action: v.action, reasons: v.reasons.slice() },
      echo: echoReport,
      thirdPerson,
      crossAudience,
      outputCheck: outputCheckReport,
      blockedBy,
      stepsUsed: OUTBOUND_STEPS.slice(),
    };
    if (ad.ok === true) return { ok: true, text: t, adapter: ad, report };
    return { ok: false, reason: 'adapter-failed', text: t, adapter: ad, report };
  } catch {
    return bad('bad-input');
  }
}
