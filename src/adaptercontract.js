/**
 * 第 4 层 · 渠道适配器框架纯契约。
 * 只做形状归一与校验：永不抛、不改入参、不读时钟、不碰网络。
 * 真实 WS/HTTP 传输、pull 执行、事件落账归集成层。
 */

const seg = (segment, fields) => Object.freeze({ segment, fields: Object.freeze(fields) });
/** 能力 ↔ OneBot 段 ↔ 字段表（冻结数据表）。 */
export const SEGMENT_MAP = Object.freeze({
  text: seg('text', ['text']), at: seg('at', ['qq']), reply: seg('reply', ['id']),
  image: seg('image', ['file', 'url', 'path']), audio: seg('record', ['file']),
  video: seg('video', ['file', 'url', 'path']), file: seg('file', ['file', 'url', 'path']),
  sticker: seg(null, []), face: seg('face', ['id']), forward: seg('forward', ['id', 'node']),
  json: seg('json', ['data']), xml: seg('xml', ['data']),
  share: seg('share', ['url', 'title', 'content', 'image']),
});
export const ADAPTER_CAPABILITIES = Object.freeze(Object.keys(SEGMENT_MAP));
export const INBOUND_KINDS = Object.freeze(['message', 'notice', 'meta']);
/** 已知 noticeType 枚举（qqadapter.NOTICE_TYPES 共用同一冻结表，单一来源）。 */
export const KNOWN_NOTICE_TYPES = Object.freeze(['recall', 'ban', 'increase', 'decrease', 'admin', 'card', 'friend-add']);
export const INBOUND_REQUIRED_FIELDS = Object.freeze([
  'kind', 'channel', 'messageId', 'ts', 'accountId', 'scope', 'sender', 'text', 'segments',
  'addressedTo', 'mentionedSelf', 'replyTo', 'raw',
]);
export const INBOUND_FIELDS = INBOUND_REQUIRED_FIELDS;
export const DELIVERY_STATUSES = Object.freeze(['sent', 'failed', 'unknown']);
export const DELIVERY_OUTCOMES = Object.freeze({
  sent: 'delivered', failed: 'blocked_by_platform', unknown: 'delivery_unknown',
});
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

/** 已知 notice 的 scope 形状：group:<id> / private:<id>，id 非空。 */
const NOTICE_SCOPE_RE = /^(?:group|private):(.+)$/;
function isNoticeScope(v) {
  if (typeof v !== 'string') return false;
  const m = NOTICE_SCOPE_RE.exec(v);
  return m !== null && m[1].trim() !== '';
}
const isTs = (v) => nonEmpty(v) || finite(v);
const isObj = (v) => v !== null && typeof v === 'object';

/** 能力声明 v2：{receive, send, pull}；坏字段 → ok:false。 */
export function adapterCapabilities(input) {
  if (input !== undefined && !isPlain(input)) return { ok: false, capabilities: null };
  try {
    if (input === undefined) return { ok: true, capabilities: { receive: [], send: [], pull: false } };
    const pick = (v) => {
      if (v === undefined) return [];
      if (!Array.isArray(v)) return null;
      const out = [];
      for (const name of v) if (ADAPTER_CAPABILITIES.includes(name) && !out.includes(name)) out.push(name);
      return out;
    };
    const receive = pick(input.receive), send = pick(input.send);
    const pull = input.pull === undefined ? false : input.pull;
    if (receive === null || send === null || typeof pull !== 'boolean') return { ok: false, capabilities: null };
    return { ok: true, capabilities: { receive, send, pull } };
  } catch {
    return { ok: false, capabilities: null };
  }
}

/** 出站校验：channel/scope 非空串，text 或 segments 至少一项；给了 capabilities 再校验每段能力已声明。 */
export function validateOutbound(input, capabilities) {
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
          if (!(i in segments)) { ok = false; break; }
          const segv = segments[i];
          if (!isPlain(segv) || !nonEmpty(segv.type)) { ok = false; break; }
        }
      }
      if (!ok) reasons.push('bad-segments');
    }
    if (segments === undefined && !nonEmpty(input.text)) reasons.push('empty-text');
    if (reasons.length === 0 && capabilities !== undefined && segments !== undefined) {
      let send = [];
      try { if (isObj(capabilities) && Array.isArray(capabilities.send)) send = capabilities.send; } catch { send = []; }
      for (const segv of segments) if (!send.includes(segv.type)) return { ok: false, why: 'capability-not-sent' };
    }
    return { ok: true, valid: reasons.length === 0, reasons };
  } catch {
    return { ok: false, valid: false, reasons: ['bad-input'] };
  }
}

/** 发送结果归一：sent 需 messageId，failed 需 error（retcode 原值保留），unknown 不要 messageId/error。 */
export function deliveryResult(input) {
  if (!isPlain(input)) return { ok: false, result: null, reason: 'bad-input' };
  try {
    const status = input.status;
    if (!DELIVERY_STATUSES.includes(status)) return { ok: false, result: null, reason: 'bad-status' };
    const at = input.at;
    if (at !== undefined && at !== null && typeof at !== 'string' && !finite(at)) return { ok: false, result: null, reason: 'bad-at' };
    const atv = at === undefined ? null : at;
    if (status === 'sent') {
      const messageId = input.messageId;
      if (!nonEmpty(messageId)) return { ok: false, result: null, reason: 'bad-messageId' };
      return { ok: true, result: { status: 'sent', messageId, error: null, at: atv }, reason: null };
    }
    if (status === 'failed') {
      const error = input.error;
      if (!nonEmpty(error) && !isObj(error)) return { ok: false, result: null, reason: 'bad-error' };
      const result = { status: 'failed', messageId: null, error, at: atv };
      const retcode = input.retcode;
      if (retcode !== undefined) result.retcode = retcode;
      return { ok: true, result, reason: null };
    }
    if (input.messageId !== undefined && input.messageId !== null) return { ok: false, result: null, reason: 'bad-messageId' };
    if (input.error !== undefined && input.error !== null) return { ok: false, result: null, reason: 'bad-error' };
    return { ok: true, result: { status: 'unknown', at: atv }, reason: null };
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

/** 按 kind 校验统一入站；先按 Object.keys 逐键读一次建普通对象快照（保序、getter 只触发一次，
 * 非枚举键不复制），校验基于快照并原样返回快照（保留未知字段，不裁剪）。 */
export function normalizeInbound(input) {
  if (!isPlain(input)) return { ok: false, message: null, reason: 'bad-input' };
  try {
    const snap = {};
    // DefineOwnProperty 语义（与 {...input} 一致）：自有可枚举 __proto__ 只当普通数据键，不触发原型 setter。
    for (const k of Object.keys(input)) Object.defineProperty(snap, k, { value: input[k], enumerable: true, writable: true, configurable: true });
    const kind = snap.kind;
    if (!INBOUND_KINDS.includes(kind)) return { ok: false, message: null, reason: 'bad-kind' };
    if (kind === 'meta') return { ok: true, message: snap, reason: null };
    if (!nonEmpty(snap.channel)) return { ok: false, message: null, reason: 'bad-channel' };
    if (!isTs(snap.ts)) return { ok: false, message: null, reason: 'bad-ts' };
    if (!nonEmpty(snap.accountId)) return { ok: false, message: null, reason: 'bad-accountId' };
    const scope = snap.scope;
    let noticeType;
    let knownNotice = false;
    if (kind === 'notice') {
      noticeType = snap.noticeType;
      knownNotice = typeof noticeType === 'string' && KNOWN_NOTICE_TYPES.includes(noticeType);
    }
    if (kind === 'message') {
      if (!nonEmpty(scope)) return { ok: false, message: null, reason: 'bad-scope' };
    } else if (knownNotice) {
      if (!isNoticeScope(scope)) return { ok: false, message: null, reason: 'bad-scope' };
    } else if (scope !== undefined && scope !== null && !nonEmpty(scope)) {
      return { ok: false, message: null, reason: 'bad-scope' };
    }
    if (!isObj(snap.raw)) return { ok: false, message: null, reason: 'bad-raw' };
    if (kind === 'message') {
      if (!nonEmpty(snap.messageId)) return { ok: false, message: null, reason: 'bad-messageId' };
      const sender = snap.sender;
      if (!isObj(sender) || !nonEmpty(sender.id)) return { ok: false, message: null, reason: 'bad-sender' };
      if (typeof snap.text !== 'string') return { ok: false, message: null, reason: 'bad-text' };
      if (!Array.isArray(snap.segments)) return { ok: false, message: null, reason: 'bad-segments' };
      if (!Array.isArray(snap.addressedTo)) return { ok: false, message: null, reason: 'bad-addressedTo' };
      if (typeof snap.mentionedSelf !== 'boolean') return { ok: false, message: null, reason: 'bad-mentionedSelf' };
      const replyTo = snap.replyTo;
      if (replyTo !== null && !Array.isArray(replyTo)) return { ok: false, message: null, reason: 'bad-replyTo' };
      return { ok: true, message: snap, reason: null };
    }
    if (!nonEmpty(noticeType)) return { ok: false, message: null, reason: 'bad-noticeType' };
    const actorId = snap.actorId, targetId = snap.targetId;
    if (actorId !== null && !nonEmpty(actorId)) return { ok: false, message: null, reason: 'bad-actorId' };
    if (targetId !== null && !nonEmpty(targetId)) return { ok: false, message: null, reason: 'bad-targetId' };
    if (!isObj(snap.payload) || Array.isArray(snap.payload)) return { ok: false, message: null, reason: 'bad-payload' };
    return { ok: true, message: snap, reason: null };
  } catch {
    return { ok: false, message: null, reason: 'bad-input' };
  }
}

/** 唯一转换点：适配器投递三态 → 表达五态 outcome；输入 status 字符串或 {status}；其它 → null；永不抛。 */
export function speechOutcomeOfDelivery(input) {
  try {
    const st = typeof input === 'string' ? input : (isObj(input) ? input.status : undefined);
    return typeof st === 'string' && Object.prototype.hasOwnProperty.call(DELIVERY_OUTCOMES, st)
      ? DELIVERY_OUTCOMES[st] : null;
  } catch { return null; }
}
