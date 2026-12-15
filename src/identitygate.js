/**
 * 第 3 层 · 身份配置 / 重置 / 删除边界（补丁 10）：初始配置只收男/女值并记来源与时刻；她不同自我理解只并列保留
 * （keep-both），不静默改配置；主人纠正只追加带来源回应，不编辑她的自我陈述；重置开新 epoch，旧 epoch 默认不可读、
 * 显式才可读；完全删除须主人校验+二次确认+仅设置页触发+全量 8 项 scope，删后不可恢复，审计不含正文。
 * 纯函数、永不抛、不改入参、无分数键；真实执行归第 7/8 层。
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  try { const proto = Object.getPrototypeOf(value); return proto === Object.prototype || proto === null; } catch { return false; }
}
const nonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';
/** 可解析时间 → 有限毫秒数；数字 / Date / 可解析字符串；否则 null。永不抛。 */
function parseTime(value) {
  try {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) { const ms = value.getTime(); return Number.isFinite(ms) ? ms : null; }
    if (typeof value === 'string') { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; }
    return null;
  } catch { return null; }
}
export const GENDER_VALUES = Object.freeze(['男', '女']);
export const DELETION_SCOPES = Object.freeze(['ledger', 'derived', 'media', 'workspace', 'logs', 'backups', 'keys', 'channels']);
const failConfig = (reason) => ({ ok: false, reason, config: null });
const failReset = (reason) => ({ ok: false, reason, plan: null });
const failDeletion = (reason) => ({ ok: false, reason, scope: null });

/** 初始配置校验：普通对象、name/gender/operator/at 合法 → 新 config 快照；每字段只读一次。永不抛。 */
export function validateInitialConfig(input) {
  try {
    if (!isPlainObject(input)) return failConfig('bad-input');
    let name; let gender; let operator; let at;
    try { ({ name, gender, operator, at } = input); } catch { return failConfig('bad-input'); }
    if (!nonEmptyString(name)) return failConfig('bad-name');
    if (typeof gender !== 'string' || !GENDER_VALUES.includes(gender)) return failConfig('bad-gender');
    if (!nonEmptyString(operator)) return failConfig('bad-operator');
    if (parseTime(at) === null) return failConfig('bad-at');
    return { ok: true, reason: null, config: { name, gender, operator, at } };
  } catch { return failConfig('bad-input'); }
}

/** 身份冲突：两者均为合法性别值且不同 → conflict true；恒定 keep-both；不改配置/证词。永不抛。 */
export function identityConflict(initialGender, statementGender) {
  try {
    const valid = (v) => typeof v === 'string' && GENDER_VALUES.includes(v);
    const conflict = valid(initialGender) && valid(statementGender) && initialGender !== statementGender;
    return { conflict, resolution: 'keep-both' };
  } catch { return { conflict: false, resolution: 'keep-both' }; }
}

/** 主人回应：只追加带来源的回应事件（不编辑她的自我陈述）；text 非空 + at 可解析 → response。永不抛。 */
export function makeOwnerResponse(text, at) {
  try {
    if (!nonEmptyString(text)) return { ok: false, response: null };
    if (parseTime(at) === null) return { ok: false, response: null };
    return { ok: true, response: { source: 'owner', kind: 'owner-response', text, at } };
  } catch { return { ok: false, response: null }; }
}

/** 重置计划：now 可解析 + 主人校验 + 新 epoch/原因/操作者；at 为 now 原样；不删旧历史。永不抛。 */
export function planReset(input, options = {}) {
  try {
    let now = null;
    try {
      if (options !== null && (typeof options === 'object' || typeof options === 'function')) now = options.now;
    } catch { now = null; }
    if (parseTime(now) === null) return failReset('bad-now');
    if (!isPlainObject(input)) return failReset('not-owner');
    let ownerVerified; let newEpoch; let reason; let operator;
    try { ({ ownerVerified, newEpoch, reason, operator } = input); } catch { return failReset('not-owner'); }
    if (ownerVerified !== true) return failReset('not-owner');
    if (!nonEmptyString(newEpoch)) return failReset('bad-epoch');
    if (!nonEmptyString(reason)) return failReset('bad-reason');
    if (!nonEmptyString(operator)) return failReset('bad-operator');
    return { ok: true, reason: null, plan: { newEpoch, reason, operator, at: now } };
  } catch { return failReset('not-owner'); }
}

/** epoch 可读性：同为非空字符串且相等可读；不等仅显式检索（严格 true）可读；坏输入 false。永不抛。 */
export function epochReadable(currentEpoch, eventEpoch, options = {}) {
  try {
    if (!nonEmptyString(currentEpoch) || !nonEmptyString(eventEpoch)) return false;
    if (currentEpoch === eventEpoch) return true;
    let explicit = false;
    try {
      if (options !== null && (typeof options === 'object' || typeof options === 'function')) explicit = options.explicit === true;
    } catch { explicit = false; }
    return explicit;
  } catch { return false; }
}

/** 删除校验：主人 + 二次确认 + 仅设置页触发 + scopes（给则须含全部 8 项且全为字符串；未给/非数组默认全量）。永不抛。 */
export function validateDeletion(input) {
  try {
    if (!isPlainObject(input)) return failDeletion('not-owner');
    let ownerVerified; let confirmed; let trigger; let scopes;
    try { ({ ownerVerified, confirmed, trigger, scopes } = input); } catch { return failDeletion('not-owner'); }
    if (ownerVerified !== true) return failDeletion('not-owner');
    if (confirmed !== true) return failDeletion('needs-confirm');
    if (trigger !== 'owner-settings') return failDeletion('not-allowed-trigger');
    if (Array.isArray(scopes)) {
      let complete = false;
      try {
        const length = scopes.length; const items = [];
        for (let i = 0; i < length; i += 1) {
          const item = scopes[i];
          if (typeof item !== 'string') break;
          items.push(item);
        }
        complete = items.length === length && DELETION_SCOPES.every((s) => items.includes(s));
      } catch { complete = false; }
      if (!complete) return failDeletion('scope-incomplete');
    }
    return { ok: true, reason: null, scope: [...DELETION_SCOPES] };
  } catch { return failDeletion('not-owner'); }
}

/** 最小删除审计：只留 at + 字符串项 scope 拷贝 + result:'irrecoverable'；不含正文/可还原内容。永不抛。 */
export function deletionAudit(scope, at) {
  const out = [];
  try {
    if (Array.isArray(scope)) {
      const length = scope.length;
      for (let i = 0; i < length; i += 1) {
        try { const item = scope[i]; if (typeof item === 'string') out.push(item); } catch { /* 坏项跳过 */ }
      }
    }
  } catch { /* 坏 scope → 空 */ }
  return { at, scope: out, result: 'irrecoverable' };
}

/** 完全删除后不得恢复或重置：恒 false。永不抛。 */
export function canRecoverAfterDeletion() {
  return false;
}
