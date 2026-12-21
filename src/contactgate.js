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
