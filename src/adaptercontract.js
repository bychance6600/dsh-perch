/**
 * 第 4 层 · 渠道适配器框架纯契约。
 * 只做形状归一与校验：永不抛、不改入参、不读时钟、不碰网络。
 * 真实 WS/HTTP 传输、pull 执行、事件落账归集成层。
 */

export const ADAPTER_CAPABILITIES = Object.freeze(['text', 'at', 'reply', 'image', 'audio', 'file', 'pull', 'group']);
export const INBOUND_REQUIRED_FIELDS = Object.freeze(['channel', 'messageId', 'scope', 'ts', 'sender', 'text']);
export const INBOUND_FIELDS = Object.freeze(['channel', 'messageId', 'scope', 'ts', 'sender', 'text', 'refs']);
export const DELIVERY_STATUSES = Object.freeze(['sent', 'failed']);
export const PULL_KIND = 'pull';

/** 普通对象：非 null、非数组、原型为 Object.prototype 或 null；撤销的 Proxy 判 false。 */
function isPlain(v) {
  if (v === null || typeof v !== 'object') return false;
  try {
    const p = Object.getPrototypeOf(v);
    return p === Object.prototype || p === null;
  } catch {
    return false;
  }
}

/** 非空串 = 字符串且 trim 后非空。 */
function nonEmpty(v) {
  return typeof v === 'string' && v.trim() !== '';
}

function finite(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 能力声明归一：每项只有严格 true 才算有，其余（含非布尔）按 false。 */
export function adapterCapabilities(input) {
  if (input !== undefined && !isPlain(input)) return { ok: false, capabilities: null };
  try {
    const capabilities = {};
    for (const k of ADAPTER_CAPABILITIES) capabilities[k] = input !== undefined && input[k] === true;
    return { ok: true, capabilities };
  } catch {
    return { ok: false, capabilities: null };
  }
}

/** 出站校验：channel/scope 非空串，且 text 非空 或 segments 为非空 [{type 非空串}]。 */
export function validateOutbound(input) {
  if (!isPlain(input)) return { ok: false, valid: false, reasons: ['bad-input'] };
  try {
    const reasons = [];
    if (!nonEmpty(input.channel)) reasons.push('bad-channel');
    if (!nonEmpty(input.scope)) reasons.push('bad-scope');
    const segments = input.segments;
    if (segments !== undefined) {
      let ok = Array.isArray(segments) && segments.length > 0;
      if (ok) {
        for (let i = 0; i < segments.length; i++) {
          if (!(i in segments) || !isPlain(segments[i]) || !nonEmpty(segments[i].type)) { ok = false; break; }
        }
      }
      if (!ok) reasons.push('bad-segments');
    }
    if (segments === undefined && !nonEmpty(input.text)) reasons.push('empty-text');
    return { ok: true, valid: reasons.length === 0, reasons };
  } catch {
    return { ok: false, valid: false, reasons: ['bad-input'] };
  }
}

/** 发送结果归一：sent 需 messageId，failed 需 error；另一种字段置 null。 */
export function deliveryResult(input) {
  if (!isPlain(input)) return { ok: false, result: null, reason: 'bad-input' };
  try {
    const status = input.status;
    if (!DELIVERY_STATUSES.includes(status)) return { ok: false, result: null, reason: 'bad-status' };
    if (status === 'sent' && !nonEmpty(input.messageId)) return { ok: false, result: null, reason: 'bad-messageId' };
    if (status === 'failed' && !nonEmpty(input.error)) return { ok: false, result: null, reason: 'bad-error' };
    const at = input.at;
    if (at !== undefined && at !== null && typeof at !== 'string' && !finite(at)) return { ok: false, result: null, reason: 'bad-at' };
    const atv = at === undefined ? null : at;
    if (status === 'sent') return { ok: true, result: { status: 'sent', messageId: input.messageId, error: null, at: atv }, reason: null };
    return { ok: true, result: { status: 'failed', messageId: null, error: input.error, at: atv }, reason: null };
  } catch {
    return { ok: false, result: null, reason: 'bad-input' };
  }
}

/** 补拉请求归一：{kind:'pull', channel, scope, since}。 */
export function pullRequest(input) {
  if (!isPlain(input)) return { ok: false, request: null, reason: 'bad-input' };
  try {
    const channel = input.channel;
    if (!nonEmpty(channel)) return { ok: false, request: null, reason: 'bad-channel' };
    const scope = input.scope;
    if (scope !== undefined && !nonEmpty(scope)) return { ok: false, request: null, reason: 'bad-scope' };
    const since = input.since;
    if (since !== undefined && typeof since !== 'string' && !finite(since)) return { ok: false, request: null, reason: 'bad-since' };
    return {
      ok: true,
      request: { kind: PULL_KIND, channel, scope: scope === undefined ? null : scope, since: since === undefined ? null : since },
      reason: null,
    };
  } catch {
    return { ok: false, request: null, reason: 'bad-input' };
  }
}

/** 入站统一消息归一：白名单字段，refs 拷贝。 */
export function normalizeInbound(input) {
  if (!isPlain(input)) return { ok: false, message: null, reason: 'bad-input' };
  try {
    const channel = input.channel;
    if (!nonEmpty(channel)) return { ok: false, message: null, reason: 'bad-channel' };
    const messageId = input.messageId;
    if (!nonEmpty(messageId)) return { ok: false, message: null, reason: 'bad-messageId' };
    const scope = input.scope;
    if (!nonEmpty(scope)) return { ok: false, message: null, reason: 'bad-scope' };
    const sender = input.sender;
    if (!nonEmpty(sender)) return { ok: false, message: null, reason: 'bad-sender' };
    const ts = input.ts;
    if (!nonEmpty(ts) && !finite(ts)) return { ok: false, message: null, reason: 'bad-ts' };
    const text = input.text;
    if (typeof text !== 'string') return { ok: false, message: null, reason: 'bad-text' };
    const refsIn = input.refs;
    const refs = [];
    if (refsIn !== undefined) {
      if (!Array.isArray(refsIn)) return { ok: false, message: null, reason: 'bad-refs' };
      for (let i = 0; i < refsIn.length; i++) {
        if (!(i in refsIn) || typeof refsIn[i] !== 'string') return { ok: false, message: null, reason: 'bad-refs' };
        refs.push(refsIn[i]);
      }
    }
    return {
      ok: true,
      message: { channel, messageId, scope, ts, sender, text, refs },
      reason: null,
    };
  } catch {
    return { ok: false, message: null, reason: 'bad-input' };
  }
}
