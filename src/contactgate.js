/**
 * 第 4 层 · 同意 / 退出 / 修复（core-136，补丁 12）。纯函数：零依赖、不改入参、无分数、永不抛。
 * 停止优先于参与度和调度；block/kicked 硬停不可被 resume 解开；误投递不代写情绪；
 * 配额/对方拒绝/她不愿/冷却分开记；提出修复与接受修复分两态，永不自动和好。
 */

export const STOP_REASONS = Object.freeze(['stop-request', 'block', 'group-leave', 'muted', 'kicked']);
export const HARD_STOPS = Object.freeze(['block', 'kicked']);
export const REPAIR_STATUSES = Object.freeze(['proposed', 'accepted', 'declined', 'unanswered']);
export const CONTACT_MODES = Object.freeze(['passive', 'proactive', 'scheduled']);

const ISSUE_KINDS = Object.freeze(['misdelivery', 'duplicate', 'wrong-mention', 'disturbance']);
const ISSUE_ACTIONS = Object.freeze(['correct', 'apologize', 'stop']);
const BLOCK_CATEGORIES = Object.freeze([
  ['platform-quota', Object.freeze(['quota', 'rate-limit', 'platform'])],
  ['other-refused', Object.freeze(['refused', 'other-declined', 'rejected'])],
  ['she-declined', Object.freeze(['she-unwilling', 'her-declined', 'she-declined'])],
  ['cooldown', Object.freeze(['cooldown'])],
]);

const isObject = (v) => v !== null && typeof v === 'object';
function isPlainObject(v) {
  if (!isObject(v)) return false;
  try { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; } catch { return false; }
}
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
/** 普通对象且自身可读属性不抛错才算有效。 */
function isReadablePlain(v) {
  if (!isPlainObject(v)) return false;
  try { for (const k of Object.keys(v)) void v[k]; return true; } catch { return false; }
}
/** ts → 毫秒数（有限数字 / Date.parse 字符串 / Date）；否则 null（该项跳过）。 */
function tsValue(ts) {
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : null;
  if (typeof ts === 'string') { const n = Date.parse(ts); return Number.isNaN(n) ? null : n; }
  if (!isObject(ts)) return null;
  try { const t = Date.prototype.getTime.call(ts); return Number.isFinite(t) ? t : null; } catch { return null; }
}
const badInput = () => ({ stopped: true, reason: 'bad-input' });

/**
 * 从接触记录算该对象是否已停止：只看 kind∈stop|resume、audience 匹配、ts 可解析的项，
 * 按 ts 升序（同 ts 保原序）fold；坏输入 / 读入参抛错 → 失败关闭 bad-input。永不抛。
 */
export function contactStatus(records, audience) {
  try {
    if (!Array.isArray(records) || !isNonEmptyString(audience)) return badInput();
    const picked = [];
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      if (!isObject(r)) continue;
      const kind = r.kind;
      if (kind !== 'stop' && kind !== 'resume') continue;
      if (r.audience !== audience) continue;
      const t = tsValue(r.ts);
      if (t === null) continue;
      picked.push({ t, i, kind, reason: r.reason, byOther: r.byOther });
    }
    picked.sort((a, b) => (a.t - b.t) || (a.i - b.i));
    let stopped = false, reason = null;
    for (const e of picked) {
      if (e.kind === 'stop') {
        stopped = true;
        if (!HARD_STOPS.includes(reason)) reason = STOP_REASONS.includes(e.reason) ? e.reason : 'stop-request';
      } else if (e.byOther === true && !HARD_STOPS.includes(reason)) {
        stopped = false;
        reason = null;
      }
    }
    return { stopped, reason };
  } catch { return badInput(); }
}

/**
 * passive（含缺省/undefined）→ true（被停仍可被动回应）；proactive / scheduled → 未停才可联系；
 * 其它 mode 或坏 options → false。永不抛。
 */
export function canContact(records, audience, options = {}) {
  try {
    if (!isPlainObject(options)) return false;
    const mode = options.mode === undefined ? 'passive' : options.mode;
    if (!CONTACT_MODES.includes(mode)) return false;
    if (mode === 'passive') return true;
    return !contactStatus(records, audience).stopped;
  } catch { return false; }
}

/**
 * 记录一次投递问题；action 只记她自己的选择（缺 → null），不代写情绪立场。
 * 通过 → { ok: true, record: { kind, channel, audience, action, ts } } 新对象；否则 { ok: false, record: null }。
 */
export function deliveryIssue(input) {
  try {
    if (!isPlainObject(input)) return { ok: false, record: null };
    const kind = input.kind;
    if (!ISSUE_KINDS.includes(kind)) return { ok: false, record: null };
    let action = input.action;
    if (action === undefined) action = null;
    else if (!ISSUE_ACTIONS.includes(action)) return { ok: false, record: null };
    const channel = input.channel, audience = input.audience;
    if (channel !== undefined && !isNonEmptyString(channel)) return { ok: false, record: null };
    if (audience !== undefined && !isNonEmptyString(audience)) return { ok: false, record: null };
    return {
      ok: true,
      record: { kind, channel: channel === undefined ? null : channel, audience: audience === undefined ? null : audience, action, ts: input.ts },
    };
  } catch { return { ok: false, record: null }; }
}

/** 拦截原因分类：platform-quota / other-refused / she-declined / cooldown 分开记；其余/坏 → null。永不抛。 */
export function blockCategory(input) {
  try {
    let reason;
    if (typeof input === 'string') reason = input;
    else if (isPlainObject(input)) reason = input.reason;
    else return null;
    if (typeof reason !== 'string') return null;
    for (const [category, keys] of BLOCK_CATEGORIES) if (keys.includes(reason)) return category;
    return null;
  } catch { return null; }
}

/**
 * proposal 无效 → null；response 缺省/null → 'proposed'；response 普通对象且 byOther===true 时
 * 按 accepted 判 'accepted'/'declined'，否则 'unanswered'；永不返回 repaired/reconciled。永不抛。
 */
export function repairState(proposal, response) {
  try {
    if (!isReadablePlain(proposal)) return null;
    if (response === undefined || response === null) return 'proposed';
    if (!isPlainObject(response)) return 'unanswered';
    if (response.byOther !== true) return 'unanswered';
    const accepted = response.accepted;
    if (accepted === true) return 'accepted';
    if (accepted === false) return 'declined';
    return 'unanswered';
  } catch { return 'unanswered'; }
}

const CONTACT_AUD = /^(group|private|person):(.+)$/;
function audTextOfScope(scope) {
  try {
    if (typeof scope !== 'string') return null;
    const m = CONTACT_AUD.exec(scope);
    if (!m || m[2].trim() === '') return null;
    return (m[1] === 'group' ? 'group:' : 'person:') + m[2];
  } catch { return null; }
}
function audTextOfAudience(aud) {
  try {
    if (!isObject(aud)) return null;
    if (aud.kind === 'owner') return 'owner';
    if (aud.kind === 'public') return 'public';
    if ((aud.kind === 'person' || aud.kind === 'group') && isNonEmptyString(aud.id)) return aud.kind + ':' + aud.id;
  } catch { /* 坏受众 */ }
  return null;
}
function idOf(v) {
  if (typeof v === 'string' && v.trim() !== '') return v.trim();
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}
/**
 * 适配器 notice → contactgate 记录（集成层落账）：被踢是硬停 kicked；自己在该群被禁言/解禁 → stop muted / resume（byOther）。
 * 其余 notice（撤回/进退群/管理/名片/好友）不产生接触停止记录。坏输入 → null。
 */
export function noticeContactRecord(msg, decision, opts = {}) {
  try {
    if (!isObject(msg) || !isObject(decision)) return null;
    const audience = audTextOfScope(msg.scope);
    if (audience === null) return null;
    const accountId = idOf(msg.accountId) ?? idOf(opts.accountId);
    const targetId = idOf(msg.targetId);
    const ts = msg.ts;
    const nt = typeof decision.noticeType === 'string' ? decision.noticeType : msg.noticeType;
    if (decision.hardStop === true) return { kind: 'stop', audience, ts, reason: 'kicked', byOther: true };
    if (nt === 'ban' && accountId !== null && targetId === accountId) {
      const payload = isObject(msg.payload) ? msg.payload : {};
      const lift = payload.lift === true || payload.duration === 0;
      return lift
        ? { kind: 'resume', audience, ts, reason: null, byOther: true }
        : { kind: 'stop', audience, ts, reason: 'muted', byOther: true };
    }
  } catch { /* 坏 notice */ }
  return null;
}
/**
 * 账本事件 → contactgate records：notice 写入的 contact-stop-requested / contact-resumed，
 * 以及交互事件里的 contact-paused（软停）/ contact-resumed。按事件顺序输出；坏项跳过；永不抛。
 */
export function contactRecordsOf(events) {
  const out = [];
  try {
    if (!Array.isArray(events)) return out;
    for (const e of events) {
      try {
        if (!isObject(e) || Array.isArray(e)) continue;
        const aud = audTextOfAudience(e.audience);
        if (aud === null) continue;
        const type = e.type;
        const byOther = !(isObject(e.source) && e.source.kind === 'her');
        if (type === 'contact-stop-requested' || type === 'contact-paused') {
          let reason = type === 'contact-paused' ? 'stop-request' : 'stop-request';
          if (Array.isArray(e.tags)) {
            for (const t of e.tags) {
              if (typeof t === 'string' && t.startsWith('reason:')) {
                const r = t.slice(7);
                if (STOP_REASONS.includes(r)) reason = r;
              }
            }
          }
          out.push({ kind: 'stop', audience: aud, ts: e.ts, reason, byOther });
        } else if (type === 'contact-resumed') {
          out.push({ kind: 'resume', audience: aud, ts: e.ts, reason: null, byOther });
        }
      } catch { /* 单条跳过 */ }
    }
  } catch { /* 坏列表 */ }
  return out;
}
