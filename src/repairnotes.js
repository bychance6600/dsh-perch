/**
 * P5-E · 关系修复的受限写入规则（纯检查，不写盘、不改入参、永不抛）。
 * 四种受限 kind：
 *  - rupture-noted：她记下一次破裂，refs 至少一条指到已发生的可见原话（owner/other/her 的 utterance 或 see）；
 *  - repair-proposed：她记下自己的修复表达，refs 至少一条 her 的 rupture-noted + 至少一条她已实际说过的原话（utterance/say）；
 *  - repair-followup / repair-stop：她在主人后来的原话没有 refs 时显式关联，refs 严格 [破裂id, 修复提案id, 主人原话id]；
 *    记账时写成 her 的 interaction-observed，tags 分别是 repair-followup / repair-stop（不改主人原话、不替主人表态）。
 * 所有引用都必须是 owner 私域（audience {kind:'owner',id:null}）里已发生、可见、未删的记录；
 * 停止与读取端/contactgate 同口径：她记过 repair-stop 优先且永久；contactgate.HARD_STOPS（block/kicked，
 * 由 reason:<r> 标签识别）永不因普通恢复解除；其余 contact-stop-requested/contact-paused 只被同联系人更晚的
 * contact-resumed 解除（跨人/跨域不可解）。
 */
import { HARD_STOPS } from './contactgate.js';
import { personOf } from './interact.js';
export const REPAIR_NOTE_KINDS = Object.freeze(['rupture-noted', 'repair-proposed']);
export const REPAIR_LINK_KINDS = Object.freeze(['repair-followup', 'repair-stop']);
export const REPAIR_RESTRICTED_KINDS = Object.freeze([...REPAIR_NOTE_KINDS, ...REPAIR_LINK_KINDS]);
export const REPAIR_STOP_TAG = 'repair-stop';
export const REPAIR_FOLLOWUP_TAG = 'repair-followup';
const OWNER_AUD = Object.freeze({ kind: 'owner', id: null });
const REF_MSG = '指回去的那件事找不到或者不能引用';

const isPlain = (v) => { try { if (v === null || typeof v !== 'object' || Array.isArray(v)) return false; const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; } };
const srcKind = (e) => (isPlain(e) && isPlain(e.source) && typeof e.source.kind === 'string' ? e.source.kind : null);
const hasBody = (e) => typeof e.body === 'string' && e.body.trim() !== '';
const ownerPrivateAudience = (e) => isPlain(e) && isPlain(e.audience) && e.audience.kind === OWNER_AUD.kind && e.audience.id === OWNER_AUD.id;
const seqOk = (e) => Number.isInteger(e.seq);
/** 事件所属联系人的受众标识（audience 优先，缺省回落 source.person_id），与 growthreview.contactKeyOf 同口径。 */
function contactKeyOf(event) {
  try {
    if (!isPlain(event)) return null;
    const aud = event.audience;
    if (isPlain(aud)) {
      if (aud.kind === 'owner') return 'owner';
      if (aud.kind === 'public') return 'public';
      if ((aud.kind === 'person' || aud.kind === 'group') && typeof aud.id === 'string' && aud.id.trim() !== '') return aud.kind + ':' + aud.id;
    }
    const src = event.source;
    if (isPlain(src) && typeof src.person_id === 'string' && src.person_id.trim() !== '') return 'person:' + src.person_id;
  } catch { /* ignore */ }
  return null;
}
/** 两条事件是否属于同一联系人：双方都有人员身份时必须一致；否则按受众标识比较（缺身份 fail-closed）。 */
function sameContact(a, b) {
  try {
    const pa = personOf(a);
    const pb = personOf(b);
    if (pa !== null && pb !== null) return pa === pb;
    const ka = contactKeyOf(a);
    const kb = contactKeyOf(b);
    if (ka === null || kb === null) return ka === kb;
    return ka === kb;
  } catch { return false; }
}
/** 停止事件是否属于 contactgate 的硬停（block/kicked，由 reason: 标签识别；与 growthreview.isHardStopEvent 同口径）。 */
function isHardStopEvent(event) {
  try {
    if (!isPlain(event) || !Array.isArray(event.tags)) return false;
    for (const t of event.tags) {
      if (typeof t === 'string' && t.startsWith('reason:') && HARD_STOPS.includes(t.slice('reason:'.length))) return true;
    }
  } catch { /* ignore */ }
  return false;
}
const occurred = (e, nowMs) => {
  if (!Number.isFinite(nowMs)) return true;
  const t = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
  return Number.isFinite(t) && t <= nowMs;
};
/** 已发生的可见原话：owner/other/her 真说过的 utterance 或 owner/other 看到的 see，正文非空。 */
const spokenOriginal = (e) => isPlain(e) && (e.type === 'utterance' || e.type === 'see')
  && (e.action === 'say' || e.action === 'see') && ['owner', 'other', 'her'].includes(srcKind(e)) && hasBody(e);
/** 她已实际说过的表达：her 的 utterance/say，正文非空。 */
const herSpoken = (e) => isPlain(e) && e.type === 'utterance' && e.action === 'say' && srcKind(e) === 'her' && hasBody(e);
const herRupture = (e) => isPlain(e) && e.type === 'rupture-noted' && srcKind(e) === 'her' && ownerPrivateAudience(e) && hasBody(e) && seqOk(e);
const herProposal = (e) => isPlain(e) && e.type === 'repair-proposed' && srcKind(e) === 'her' && ownerPrivateAudience(e) && hasBody(e) && seqOk(e);
const ownerUtterance = (e) => isPlain(e) && (e.type === 'utterance' || e.type === 'see')
  && (e.action === 'say' || e.action === 'see') && srcKind(e) === 'owner' && ownerPrivateAudience(e) && hasBody(e) && seqOk(e);

function mapVisible(visible) {
  const byId = new Map();
  try { for (const e of visible) if (isPlain(e) && typeof e.id === 'string' && !byId.has(e.id)) byId.set(e.id, e); } catch { /* ignore */ }
  return byId;
}
function commonRefs(refs, byId, nowMs) {
  const events = [];
  for (const id of refs) {
    const e = byId.get(id);
    if (e === undefined) return { err: { ok: false, message: REF_MSG } };
    if (!ownerPrivateAudience(e)) return { err: { ok: false, message: '只能引用 owner 私域里的可见记录，不能跨受众' } };
    if (!occurred(e, nowMs)) return { err: { ok: false, message: '只能引用已经发生的可见记录' } };
    events.push(e);
  }
  return { events };
}

/** rupture-noted / repair-proposed 的引用规则。返回 {ok:true} 或 {ok:false, message}。 */
export function repairNoteRule(kind, refs, visible, nowMs) {
  const byId = mapVisible(visible);
  const common = commonRefs(refs, byId, nowMs);
  if (common.err) return common.err;
  const events = common.events;
  if (kind === 'rupture-noted') {
    if (refs.length === 0 || !events.some(spokenOriginal)) return { ok: false, message: '记录破裂要引用已经发生的可见原话' };
    return { ok: true };
  }
  // repair-proposed：要指回她记下的破裂，也要指回她本人已经实际说过的修复表达。
  if (!events.some(herRupture)) return { ok: false, message: '修复提案要指回一条她本人记下的破裂（rupture-noted）' };
  if (!events.some(herSpoken)) return { ok: false, message: '修复提案要引用她本人已经实际说过的原话，不能拿别人的话代替' };
  return { ok: true };
}

/** repair-followup / repair-stop 的严格三元组规则：refs = [破裂id, 修复提案id, 主人原话id]。 */
export function repairLinkRule(kind, refs, visible, nowMs) {
  if (!Array.isArray(refs) || refs.length !== 3 || new Set(refs).size !== 3) {
    return { ok: false, message: 'refs 必须严格是 [破裂, 修复提案, 主人原话] 三条' };
  }
  const byId = mapVisible(visible);
  const common = commonRefs(refs, byId, nowMs);
  if (common.err) return common.err;
  const [r, p, o] = common.events;
  if (!herRupture(r)) return { ok: false, message: '第一条 refs 必须是她本人记下的破裂（rupture-noted）' };
  if (!herProposal(p)) return { ok: false, message: '第二条 refs 必须是她本人的修复提案（repair-proposed）' };
  if (!ownerUtterance(o)) return { ok: false, message: '第三条 refs 必须是主人本人的原话，不能拿她的解释或别人来冒充' };
  if (!(r.seq < p.seq && p.seq < o.seq)) return { ok: false, message: '顺序应是 破裂 → 修复提案 → 主人后来的原话' };
  if (!Array.isArray(p.refs) || !p.refs.includes(r.id)) return { ok: false, message: '修复提案必须指回这条破裂' };
  if (kind === 'repair-followup') {
    // 她已经明确记下停止：永久不再写 followup。
    const stoppedByHer = (() => {
      try {
        return visible.some((e) => isPlain(e) && e.type === 'interaction-observed' && srcKind(e) === 'her'
          && Array.isArray(e.tags) && e.tags.includes(REPAIR_STOP_TAG)
          && Array.isArray(e.refs) && e.refs[0] === r.id);
      } catch { return true; }
    })();
    if (stoppedByHer) return { ok: false, message: '这段关系已经记下停止，不再写跟进' };
    // 与读取端/contactgate 一致：停止无 refs 也生效；
    // contactgate.HARD_STOPS（block/kicked）永不因普通恢复解除；
    // 其余 contact-stop-requested / contact-paused（如 muted）只被同一联系人更晚的 contact-resumed 解除。
    const stopActive = (() => {
      try {
        for (const s of visible) {
          if (!isPlain(s) || (s.type !== 'contact-stop-requested' && s.type !== 'contact-paused')) continue;
          if (!seqOk(s)) continue;
          if (isHardStopEvent(s)) return true; // 硬停：不可被普通恢复解除
          const resumed = visible.some((e) => isPlain(e) && e.type === 'contact-resumed' && seqOk(e) && e.seq > s.seq && sameContact(e, s));
          if (!resumed) return true;
        }
        return false;
      } catch { return true; }
    })();
    if (stopActive) return { ok: false, message: '对方已经停下，不再写跟进' };
  }
  return { ok: true };
}

export const REPAIR_REF_MSG = REF_MSG;
