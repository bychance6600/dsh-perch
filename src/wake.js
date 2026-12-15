/**
 * 第 6 层 · 叫醒（core-152）。纯函数：零依赖、不读时钟、不改入参、无分数、永不抛。
 * perch-wake 消息构造 / followup 描述 / context 行渲染 / 超时判定 / 副作用核对清单。
 * 处境进 wake 消息 content（F4），不进 system prompt；系统不催；空回合允许；5 分钟超时。
 */
export const WAKE_SOURCE_KIND = 'perch-wake';
export const WAKE_TIMEOUT_MS = 300000;
export const EMPTY_TURN_ALLOWED = true;
export const HIDE_TRIGGER_NEEDED = false;
export const WAKE_SIDE_EFFECT_CHECKS = Object.freeze(['persist', 'busy', 'turn-end', 'interrupt', 'ui-broadcast']);
export const NUDGE_PATTERNS = Object.freeze(['你该说话了', '必须说话', '快说点什么', '必须开口']);
export const OWN_TURN_LINE = '这一轮是你自己的。';
export const SITUATION_PLACEMENT = 'content';

const msgBad = () => ({ ok: false, call: null, reason: 'bad-message' });
const timeoutBad = () => ({ ok: false, timedOut: false, timeoutMs: null });

function isPlainObject(v) {
  try {
    if (v === null || typeof v !== 'object') return false;
    if (Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  } catch { return false; }
}

function readProp(o, key) {
  try { return { ok: true, value: o[key] }; } catch { return { ok: false, value: undefined }; }
}

/** 普通对象且 source.kind === 'perch-wake' → true；坏 → false。永不抛。 */
export function isWakeSource(source) {
  if (!isPlainObject(source)) return false;
  const r = readProp(source, 'kind');
  return r.ok && r.value === WAKE_SOURCE_KIND;
}

/** 构造叫醒 user 消息；situation 进 content；含禁催词 → nudge-not-allowed。永不抛。 */
export function buildWakeMessage(input = {}) {
  try {
    if (!isPlainObject(input)) return { ok: false, message: null, reason: 'bad-input' };
    const r = readProp(input, 'situation');
    if (!r.ok) return { ok: false, message: null, reason: 'bad-situation' };
    const raw = r.value;
    let situation = '';
    if (raw !== undefined && raw !== null && raw !== '') {
      if (typeof raw !== 'string') return { ok: false, message: null, reason: 'bad-situation' };
      for (const p of NUDGE_PATTERNS) {
        if (raw.includes(p)) return { ok: false, message: null, reason: 'nudge-not-allowed' };
      }
      situation = raw;
    }
    const content = OWN_TURN_LINE + (situation !== '' ? '\n' + situation : '');
    return {
      ok: true,
      message: {
        role: 'user',
        content,
        source: { kind: WAKE_SOURCE_KIND },
        display: 'context',
        timeoutMs: WAKE_TIMEOUT_MS,
        emptyTurnAllowed: EMPTY_TURN_ALLOWED,
        situationPlacement: SITUATION_PLACEMENT,
      },
      reason: null,
    };
  } catch { return { ok: false, message: null, reason: 'bad-input' }; }
}

/** agent.followup(createUserMessage(...)) 的描述对象，不调用任何东西。永不抛。 */
export function followupCall(message) {
  try {
    if (!isPlainObject(message)) return msgBad();
    const role = readProp(message, 'role');
    const content = readProp(message, 'content');
    const source = readProp(message, 'source');
    if (!role.ok || !content.ok || !source.ok) return msgBad();
    if (role.value !== 'user') return msgBad();
    if (typeof content.value !== 'string' || content.value.length === 0) return msgBad();
    if (!isWakeSource(source.value)) return msgBad();
    return {
      ok: true,
      call: {
        method: 'agent.followup',
        via: 'createUserMessage',
        message: { role: 'user', content: content.value, source: { kind: WAKE_SOURCE_KIND } },
      },
      reason: null,
    };
  } catch { return msgBad(); }
}

/** user 来源的 user 消息 → user-bubble；非 user 来源 → context-line（不需 hideTrigger）。永不抛。 */
export function renderRow(input) {
  try {
    if (!isPlainObject(input)) return 'context-line';
    const role = readProp(input, 'role');
    const sourceKind = readProp(input, 'sourceKind');
    if (role.ok && role.value === 'user' && sourceKind.ok && sourceKind.value === 'user') return 'user-bubble';
    return 'context-line';
  } catch { return 'context-line'; }
}

/** 5 分钟超时判定；坏入参 → ok:false；options.timeoutMs 有限正数否则 WAKE_TIMEOUT_MS。永不抛。 */
export function wakeTimeoutVerdict(elapsedMs, options = {}) {
  try {
    if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) return timeoutBad();
    let timeoutMs = WAKE_TIMEOUT_MS;
    if (isPlainObject(options)) {
      const r = readProp(options, 'timeoutMs');
      if (r.ok && typeof r.value === 'number' && Number.isFinite(r.value) && r.value > 0) timeoutMs = r.value;
    }
    return { ok: true, timedOut: elapsedMs >= timeoutMs, timeoutMs };
  } catch { return timeoutBad(); }
}
