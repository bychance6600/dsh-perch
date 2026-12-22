/**
 * core-172 第 3 层 #8 日志策略（权限/加密/轮转/保留期）：
 * 纯函数；零依赖；永不抛；不改入参；不读时钟；无 score。
 * 日志是第二个秘密库：不达标字段 fail-closed 回落安全缺省，reasons 列出全部不达标项。
 */
export const DEFAULT_LOG_POLICY = Object.freeze({
  mode: 0o600,
  encrypt: true,
  maxBytes: 10 * 1024 * 1024,
  maxFiles: 5,
  retentionDays: 30,
});
export const SECURE_LOG_MODES = Object.freeze([0o600, 0o400]);
export const LOG_POLICY_REASONS = Object.freeze([
  'bad-mode',
  'encrypt-off',
  'bad-maxBytes',
  'bad-maxFiles',
  'bad-retentionDays',
]);

const isObj = (v) => {
  if (v === null || typeof v !== 'object') return false;
  try {
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch {
    return false;
  }
};
const read = (o, k) => {
  try {
    return o[k];
  } catch {
    return undefined;
  }
};
const isPosInt = (v) => typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v > 0;
const isNonNegFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** 解析日志策略；入参非普通对象（undefined 除外）→ bad-input；否则永不失败，坏字段回落缺省并在 reasons 列出。 */
export function resolveLogPolicy(input) {
  try {
    const src = input === undefined ? {} : input;
    if (!isObj(src)) return { ok: false, policy: null, reasons: ['bad-input'] };
    const d = DEFAULT_LOG_POLICY;
    const reasons = [];

    let mode = d.mode;
    const rawMode = read(src, 'mode');
    if (rawMode !== undefined) {
      if (typeof rawMode === 'number' && SECURE_LOG_MODES.includes(rawMode)) mode = rawMode;
      else reasons.push('bad-mode');
    }

    let encrypt = d.encrypt;
    const rawEncrypt = read(src, 'encrypt');
    if (rawEncrypt !== undefined) {
      if (rawEncrypt === true) encrypt = true;
      else reasons.push('encrypt-off');
    }

    let maxBytes = d.maxBytes;
    const rawMaxBytes = read(src, 'maxBytes');
    if (rawMaxBytes !== undefined) {
      if (isPosInt(rawMaxBytes)) maxBytes = rawMaxBytes;
      else reasons.push('bad-maxBytes');
    }

    let maxFiles = d.maxFiles;
    const rawMaxFiles = read(src, 'maxFiles');
    if (rawMaxFiles !== undefined) {
      if (isPosInt(rawMaxFiles)) maxFiles = rawMaxFiles;
      else reasons.push('bad-maxFiles');
    }

    let retentionDays = d.retentionDays;
    const rawRetentionDays = read(src, 'retentionDays');
    if (rawRetentionDays !== undefined) {
      if (isPosInt(rawRetentionDays)) retentionDays = rawRetentionDays;
      else reasons.push('bad-retentionDays');
    }

    return { ok: true, policy: { mode, encrypt, maxBytes, maxFiles, retentionDays }, reasons };
  } catch {
    return { ok: false, policy: null, reasons: ['bad-input'] };
  }
}

/** 取策略值：resolve 输出形状取其 policy；原对象形态直接解析；解析失败回落安全缺省。 */
function pickPolicy(policy) {
  try {
    let src = policy;
    if (isObj(src)) {
      const inner = read(src, 'policy');
      const reasons = read(src, 'reasons');
      if (isObj(inner) && Array.isArray(reasons)) src = inner;
    }
    const resolved = resolveLogPolicy(src);
    return resolved.ok === true ? resolved.policy : DEFAULT_LOG_POLICY;
  } catch {
    return DEFAULT_LOG_POLICY;
  }
}

/** 轮转判定：size > maxBytes → rotate true；keepFiles 恒为 maxFiles；入参坏 → bad-input。 */
export function rotatePlan(input, policy) {
  const bad = { ok: false, rotate: false, keepFiles: null, reason: 'bad-input' };
  try {
    if (!isObj(input)) return { ...bad };
    const size = read(input, 'size');
    if (!isNonNegFinite(size)) return { ...bad };
    const p = pickPolicy(policy);
    return { ok: true, rotate: size > p.maxBytes, keepFiles: p.maxFiles, reason: null };
  } catch {
    return { ...bad };
  }
}

/** 保留期判定：ageDays > retentionDays → expired true；入参坏 → bad-input。 */
export function retentionVerdict(input, policy) {
  const bad = { ok: false, expired: false, reason: 'bad-input' };
  try {
    if (!isObj(input)) return { ...bad };
    const ageDays = read(input, 'ageDays');
    if (!isNonNegFinite(ageDays)) return { ...bad };
    const p = pickPolicy(policy);
    return { ok: true, expired: ageDays > p.retentionDays, reason: null };
  } catch {
    return { ...bad };
  }
}
