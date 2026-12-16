import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTER_CAPABILITIES, SEGMENT_MAP, INBOUND_KINDS, KNOWN_NOTICE_TYPES, DELIVERY_STATUSES, DELIVERY_OUTCOMES, PULL_KIND,
  adapterCapabilities, validateOutbound, deliveryResult, pullRequest, normalizeInbound, speechOutcomeOfDelivery,
} from '../../src/adaptercontract.js';

const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const throwGet = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

test('常量与 SEGMENT_MAP：冻结、13 项能力、audio→record、sticker→null', () => {
  assert.deepEqual(ADAPTER_CAPABILITIES, ['text', 'at', 'reply', 'image', 'audio', 'video', 'file', 'sticker', 'face', 'forward', 'json', 'xml', 'share']);
  assert.equal(ADAPTER_CAPABILITIES.length, 13);
  assert.deepEqual(Object.keys(SEGMENT_MAP), ADAPTER_CAPABILITIES);
  assert.deepEqual(SEGMENT_MAP.audio, { segment: 'record', fields: ['file'] });
  assert.deepEqual(SEGMENT_MAP.sticker, { segment: null, fields: [] });
  assert.deepEqual(SEGMENT_MAP.image.fields, ['file', 'url', 'path']);
  assert.deepEqual(SEGMENT_MAP.share.fields, ['url', 'title', 'content', 'image']);
  assert.deepEqual([...INBOUND_KINDS], ['message', 'notice', 'meta']);
  assert.deepEqual([...DELIVERY_STATUSES], ['sent', 'failed', 'unknown']);
  assert.deepEqual({ ...DELIVERY_OUTCOMES }, { sent: 'delivered', failed: 'blocked_by_platform', unknown: 'delivery_unknown' });
  assert.equal(PULL_KIND, 'pull');
  for (const c of [ADAPTER_CAPABILITIES, SEGMENT_MAP, SEGMENT_MAP.text, SEGMENT_MAP.text.fields, INBOUND_KINDS, DELIVERY_STATUSES, DELIVERY_OUTCOMES]) {
    assert.equal(Object.isFrozen(c), true);
    assert.throws(() => { 'use strict'; c.push ? c.push('x') : (c.x = 1); });
  }
});

test('adapterCapabilities：v2 {receive,send,pull}，去重保序只留合法名，坏字段拒', () => {
  assert.deepEqual(adapterCapabilities(), { ok: true, capabilities: { receive: [], send: [], pull: false } });
  const r = adapterCapabilities({ receive: ['text', 'text', 'bogus', 'audio'], send: ['text'], pull: true });
  assert.deepEqual(r, { ok: true, capabilities: { receive: ['text', 'audio'], send: ['text'], pull: true } });
  assert.equal(adapterCapabilities({ pull: 'true' }).ok, false);
  assert.equal(adapterCapabilities({ receive: 'text' }).ok, false);
  assert.equal(adapterCapabilities({ send: {} }).ok, false);
  assert.equal(adapterCapabilities({ pull: false }).capabilities.pull, false);
  for (const bad of [[], 'x', 1, null, true, new Date(0), revoked()]) assert.deepEqual(adapterCapabilities(bad), { ok: false, capabilities: null });
  assert.deepEqual(adapterCapabilities(throwGet({ receive: ['text'] }, 'receive')), { ok: false, capabilities: null });
  assert.equal(adapterCapabilities(deepFreeze({ receive: ['text'] })).capabilities.receive[0], 'text');
  const a = adapterCapabilities(), b = adapterCapabilities();
  assert.notEqual(a.capabilities, b.capabilities);
});

test('validateOutbound：既有校验不变，可选能力校验拒未声明能力', () => {
  const good = { channel: 'qq', scope: 'group:1', text: '你好' };
  assert.deepEqual(validateOutbound(good), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ ...good, channel: '' }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, text: '' }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'group:1', segments: [] }), { ok: true, valid: false, reasons: ['bad-segments'] });
  assert.deepEqual(validateOutbound(null), { ok: false, valid: false, reasons: ['bad-input'] });
  const caps = adapterCapabilities({ send: ['text', 'at', 'reply', 'image', 'audio'] }).capabilities;
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'g:1', segments: [{ type: 'text' }, { type: 'audio' }] }, caps), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'g:1', segments: [{ type: 'file' }] }, caps), { ok: false, why: 'capability-not-sent' });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'g:1', segments: [{ type: 'sticker' }] }, caps), { ok: false, why: 'capability-not-sent' });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'g:1', segments: [{ type: 'sticker' }] }, { send: ['sticker'] }), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'g:1', segments: [{ type: 'file' }] }), { ok: true, valid: true, reasons: [] });
  assert.equal(validateOutbound(throwGet(good, 'text')).ok, false);
});

test('deliveryResult：sent/failed(retcode 原值)/unknown 三分支', () => {
  assert.deepEqual(deliveryResult({ status: 'sent', messageId: 'm1' }), { ok: true, result: { status: 'sent', messageId: 'm1', error: null, at: null }, reason: null });
  assert.deepEqual(deliveryResult({ status: 'sent' }), { ok: false, result: null, reason: 'bad-messageId' });
  assert.equal(deliveryResult({ status: 'sent', messageId: 'm1', error: 'x' }).result.error, null);
  const failed = deliveryResult({ status: 'failed', error: 'timeout', retcode: 100 });
  assert.deepEqual(failed, { ok: true, result: { status: 'failed', messageId: null, error: 'timeout', at: null, retcode: 100 }, reason: null });
  const objErr = { code: 500 };
  assert.equal(deliveryResult({ status: 'failed', error: objErr }).result.error, objErr);
  assert.equal(Object.prototype.hasOwnProperty.call(deliveryResult({ status: 'failed', error: 'e' }).result, 'retcode'), false);
  assert.deepEqual(deliveryResult({ status: 'failed', error: '' }), { ok: false, result: null, reason: 'bad-error' });
  assert.deepEqual(deliveryResult({ status: 'failed' }), { ok: false, result: null, reason: 'bad-error' });
  assert.deepEqual(deliveryResult({ status: 'unknown' }), { ok: true, result: { status: 'unknown', at: null }, reason: null });
  assert.deepEqual(deliveryResult({ status: 'unknown', at: 1700000000000 }).result, { status: 'unknown', at: 1700000000000 });
  assert.deepEqual(deliveryResult({ status: 'unknown', messageId: 'm1' }), { ok: false, result: null, reason: 'bad-messageId' });
  assert.deepEqual(deliveryResult({ status: 'unknown', error: 'e' }), { ok: false, result: null, reason: 'bad-error' });
  assert.deepEqual(deliveryResult({ status: 'weird' }), { ok: false, result: null, reason: 'bad-status' });
  assert.deepEqual(deliveryResult({ status: 'unknown', at: [] }), { ok: false, result: null, reason: 'bad-at' });
  for (const bad of [undefined, null, [], 'x', 1, revoked()]) assert.deepEqual(deliveryResult(bad), { ok: false, result: null, reason: 'bad-input' });
  assert.deepEqual(deliveryResult(throwGet({ status: 'sent' }, 'status')), { ok: false, result: null, reason: 'bad-input' });
  const input = deepFreeze({ status: 'unknown', at: 1 });
  assert.equal(deliveryResult(input).ok, true);
  assert.equal(JSON.stringify(input), '{"status":"unknown","at":1}');
});

test('normalizeInbound：按 kind 校验 message/notice/meta，原样返回保留未知字段', () => {
  const MSG = { kind: 'message', channel: 'qq', messageId: 'm1', ts: 1700000000000, accountId: '999', scope: 'private:1', sender: { id: '1' }, text: 'hi', segments: [], addressedTo: [], mentionedSelf: false, replyTo: null, raw: { post_type: 'message' } };
  const r = normalizeInbound(MSG);
  assert.deepEqual(r, { ok: true, message: { ...MSG }, reason: null });
  assert.notEqual(r.message, MSG);
  assert.deepEqual(Object.keys(r.message), Object.keys(MSG));
  const extra = normalizeInbound({ ...MSG, extra: { keep: 1 }, isSelf: true });
  assert.deepEqual(extra.message.extra, { keep: 1 });
  assert.equal(extra.message.isSelf, true);
  const missing = [
    ['kind', 'bad-kind'], ['channel', 'bad-channel'], ['messageId', 'bad-messageId'], ['ts', 'bad-ts'], ['accountId', 'bad-accountId'],
    ['scope', 'bad-scope'], ['sender', 'bad-sender'], ['text', 'bad-text'], ['segments', 'bad-segments'],
    ['addressedTo', 'bad-addressedTo'], ['mentionedSelf', 'bad-mentionedSelf'], ['replyTo', 'bad-replyTo'], ['raw', 'bad-raw'],
  ];
  for (const [k, reason] of missing) {
    const o = { ...MSG }; delete o[k];
    assert.deepEqual(normalizeInbound(o), { ok: false, message: null, reason }, k);
  }
  assert.equal(normalizeInbound({ ...MSG, sender: { id: '' } }).reason, 'bad-sender');
  assert.equal(normalizeInbound({ ...MSG, text: 1 }).reason, 'bad-text');
  assert.equal(normalizeInbound({ ...MSG, replyTo: 'x' }).reason, 'bad-replyTo');
  assert.equal(normalizeInbound({ ...MSG, segments: {} }).reason, 'bad-segments');
  assert.equal(normalizeInbound({ ...MSG, ts: NaN }).reason, 'bad-ts');
  assert.equal(normalizeInbound({ ...MSG, raw: null }).reason, 'bad-raw');

  const NOT = { kind: 'notice', channel: 'qq', accountId: '999', ts: 1700000000000, scope: 'group:42', noticeType: 'recall', actorId: '1', targetId: '2', payload: { targetMessageId: 'm1' }, raw: {} };
  assert.equal(normalizeInbound(NOT).ok, true);
  assert.equal(normalizeInbound({ ...NOT, noticeType: 'brand-new' }).ok, true);
  assert.equal(normalizeInbound({ ...NOT, actorId: null, targetId: null }).ok, true);
  for (const k of ['channel', 'accountId', 'ts', 'scope', 'noticeType', 'actorId', 'targetId', 'payload', 'raw']) {
    const o = { ...NOT }; delete o[k];
    assert.equal(normalizeInbound(o).ok, false, k);
  }
  assert.equal(normalizeInbound({ ...NOT, noticeType: '' }).reason, 'bad-noticeType');
  assert.equal(normalizeInbound({ ...NOT, payload: [] }).reason, 'bad-payload');
  assert.equal(normalizeInbound({ kind: 'meta' }).ok, true);
  assert.deepEqual(normalizeInbound({ kind: 'meta', x: 1 }), { ok: true, message: { kind: 'meta', x: 1 }, reason: null });
  assert.deepEqual(normalizeInbound({ ...MSG, kind: 'request' }), { ok: false, message: null, reason: 'bad-kind' });
  assert.deepEqual(normalizeInbound({}), { ok: false, message: null, reason: 'bad-kind' });
  for (const bad of [undefined, null, [], 'x', 1, revoked()]) assert.deepEqual(normalizeInbound(bad), { ok: false, message: null, reason: 'bad-input' });
  assert.deepEqual(normalizeInbound(throwGet(MSG, 'text')), { ok: false, message: null, reason: 'bad-input' });
});

test('normalizeInbound notice scope：已知类型必填 group:/private:，未知类型允许 null/缺省/非空串，raw 原样', () => {
  assert.equal(Object.isFrozen(KNOWN_NOTICE_TYPES), true);
  assert.deepEqual([...KNOWN_NOTICE_TYPES], ['recall', 'ban', 'increase', 'decrease', 'admin', 'card', 'friend-add']);
  const N = { kind: 'notice', channel: 'qq', accountId: '999', ts: 1, scope: 'group:42', noticeType: 'recall', actorId: null, targetId: null, payload: {}, raw: { k: 1 } };
  for (const nt of KNOWN_NOTICE_TYPES) {
    assert.equal(normalizeInbound({ ...N, noticeType: nt }).ok, true, nt);
    assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: 'private:7' }).ok, true, nt);
    assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: undefined }).reason, 'bad-scope', nt);
    assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: null }).reason, 'bad-scope', nt);
    for (const bad of ['', '  ', 'qq:1', 'group:', 'group:  ', 42, {}, ['group:1']]) {
      assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: bad }).reason, 'bad-scope', nt + ' ' + JSON.stringify(bad));
    }
  }
  for (const nt of ['unknown', 'brand-new', 'group_upload']) {
    const r0 = normalizeInbound({ ...N, noticeType: nt, scope: null });
    assert.equal(r0.ok, true, nt);
    assert.equal(r0.message.scope, null);
    assert.equal(r0.message.raw, N.raw);
    const o = { ...N, noticeType: nt }; delete o.scope;
    assert.equal(normalizeInbound(o).ok, true, nt);
    assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: 'group:42' }).ok, true, nt);
    assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: 'custom-any' }).ok, true, nt);
    for (const bad of ['', '  ', 42, {}, true, []]) {
      assert.equal(normalizeInbound({ ...N, noticeType: nt, scope: bad }).reason, 'bad-scope', nt + ' ' + JSON.stringify(bad));
    }
  }
  const raw = { post_type: 'notice', keep: 'yes' };
  const r = normalizeInbound({ kind: 'notice', channel: 'qq', accountId: '999', ts: 1, noticeType: 'brand-new', actorId: null, targetId: null, payload: {}, raw });
  assert.equal(r.ok, true);
  assert.equal(r.message.raw, raw);
  assert.equal(Object.prototype.hasOwnProperty.call(r.message, 'scope'), false);
});

test('pullRequest 回归：字段归一/坏字段按序拒/坏入参/不改入参', () => {
  const r = pullRequest({ channel: 'qq' });
  assert.deepEqual(r, { ok: true, request: { kind: 'pull', channel: 'qq', scope: null, since: null }, reason: null });
  assert.deepEqual(Object.keys(r.request), ['kind', 'channel', 'scope', 'since']);
  assert.equal(r.request.kind, PULL_KIND);
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 'qq:1', since: '2026-12-15' }), { ok: true, request: { kind: 'pull', channel: 'qq', scope: 'qq:1', since: '2026-12-15' }, reason: null });
  assert.equal(pullRequest({ channel: 'qq', since: 1700000000 }).request.since, 1700000000);
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 'qq:1' }).request, { kind: 'pull', channel: 'qq', scope: 'qq:1', since: null });
  for (const channel of ['', '  ', undefined, null, 1]) assert.deepEqual(pullRequest({ channel }), { ok: false, request: null, reason: 'bad-channel' });
  for (const scope of ['', ' ', null, 0, {}]) assert.deepEqual(pullRequest({ channel: 'qq', scope }), { ok: false, request: null, reason: 'bad-scope' });
  for (const since of [{}, [], null, NaN, Infinity, true]) assert.deepEqual(pullRequest({ channel: 'qq', since }), { ok: false, request: null, reason: 'bad-since' });
  assert.deepEqual(pullRequest({ channel: '', scope: 1, since: {} }), { ok: false, request: null, reason: 'bad-channel' });
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 1, since: {} }), { ok: false, request: null, reason: 'bad-scope' });
  for (const bad of [undefined, null, [], 'x', 1, revoked()]) assert.deepEqual(pullRequest(bad), { ok: false, request: null, reason: 'bad-input' });
  const frozen = deepFreeze({ channel: 'qq', scope: 'qq:1', since: 5 });
  assert.equal(pullRequest(frozen).ok, true);
  assert.deepEqual(frozen, { channel: 'qq', scope: 'qq:1', since: 5 });
  assert.deepEqual(pullRequest(frozen), pullRequest(frozen));
  assert.deepEqual(pullRequest(throwGet({ channel: 'qq' }, 'channel')), { ok: false, request: null, reason: 'bad-input' });
  assert.notEqual(pullRequest({ channel: 'qq' }).request, pullRequest({ channel: 'qq' }).request);
});

test('输入字段单次读取：deliveryResult 的 messageId/error 各读一次；normalizeInbound 不读 kind 无关字段', () => {
  const count = (base, key, val) => { let n = 0; const o = { ...base }; Object.defineProperty(o, key, { enumerable: true, get() { n++; return val; } }); return [o, () => n]; };
  let [o, n] = count({ status: 'sent' }, 'messageId', 'm1');
  Object.defineProperty(o, 'error', { enumerable: true, get() { throw new Error('不该读 error'); } });
  assert.equal(deliveryResult(o).result.messageId, 'm1'); assert.equal(n(), 1);
  [o, n] = count({ status: 'failed' }, 'error', 'timeout');
  Object.defineProperty(o, 'messageId', { enumerable: true, get() { throw new Error('不该读 messageId'); } });
  assert.equal(deliveryResult(o).result.error, 'timeout'); assert.equal(n(), 1);
  const MSG = { kind: 'message', channel: 'qq', messageId: 'm1', ts: 1, accountId: '999', scope: 'private:1', sender: { id: '1' }, text: 'hi', segments: [], addressedTo: [], mentionedSelf: false, replyTo: null, raw: {} };
  Object.defineProperty(MSG, 'noticeType', { enumerable: false, get() { throw new Error('不该读 noticeType'); } });
  assert.equal(normalizeInbound(MSG).ok, true);
  let gn = 0;
  const G = { ...MSG };
  Object.defineProperty(G, 'text', { enumerable: true, get() { gn += 1; return 'hi'; } });
  assert.equal(normalizeInbound(G).ok, true);
  assert.equal(gn, 1, '可枚举 getter 只读一次');
  const pp = { kind: 'meta' };
  Object.defineProperty(pp, '__proto__', { value: { injected: true }, enumerable: true });
  const rp = normalizeInbound(pp);
  assert.equal(rp.ok, true);
  assert.equal(Object.hasOwn(rp.message, '__proto__'), true);
  assert.equal(Object.getPrototypeOf(rp.message), Object.prototype);
  const NOT = { kind: 'notice', channel: 'qq', accountId: '999', ts: 1, scope: 'group:42', noticeType: 'recall', actorId: null, targetId: null, payload: {}, raw: {} };
  for (const k of ['messageId', 'sender', 'text', 'segments', 'addressedTo', 'mentionedSelf', 'replyTo']) {
    Object.defineProperty(NOT, k, { enumerable: false, get() { throw new Error('不该读 ' + k); } });
  }
  assert.equal(normalizeInbound(NOT).ok, true);
});

test('回归补漏：validateOutbound 全量坏字段与多原因、adapterCapabilities 原型/冻结', () => {
  const good = { channel: 'qq', scope: 'group:1', text: '你好' };
  assert.deepEqual(validateOutbound({ ...good, channel: '  ' }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, channel: 1 }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, scope: ' ' }), { ok: true, valid: false, reasons: ['bad-scope'] });
  assert.deepEqual(validateOutbound({ ...good, scope: undefined }), { ok: true, valid: false, reasons: ['bad-scope'] });
  assert.deepEqual(validateOutbound({ ...good, text: '   ' }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ channel: '', scope: ' ', text: '' }), { ok: true, valid: false, reasons: ['bad-channel', 'bad-scope', 'empty-text'] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'group:1', text: '', segments: [{ type: 'image', url: 'u' }] }), { ok: true, valid: true, reasons: [] });
  for (const segments of [[{ type: '' }], [{ type: ' ' }], [{ type: 1 }], ['x'], [null], [[]], [{}], 'x', null, 1, {}]) {
    assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'group:1', segments }), { ok: true, valid: false, reasons: ['bad-segments'] }, `segments=${JSON.stringify(segments)}`);
  }
  const sparse = [{ type: 'text' }]; sparse[2] = { type: 'at' };
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'group:1', segments: sparse }), { ok: true, valid: false, reasons: ['bad-segments'] });
  assert.deepEqual(validateOutbound(throwGet(good, 'channel')), { ok: false, valid: false, reasons: ['bad-input'] });
  const frozen = deepFreeze({ ...good, segments: [{ type: 'text' }] });
  assert.equal(validateOutbound(frozen).valid, true);
  assert.deepEqual(frozen.segments, [{ type: 'text' }]);
  assert.notEqual(validateOutbound(good).reasons, validateOutbound(good).reasons);
  const proto = Object.create(null); proto.receive = ['text'];
  assert.deepEqual(adapterCapabilities(proto).capabilities.receive, ['text']);
  assert.deepEqual(adapterCapabilities(Object.create({ receive: ['text'] })), { ok: false, capabilities: null });
  assert.deepEqual(adapterCapabilities(throwGet({ send: ['text'] }, 'send')), { ok: false, capabilities: null });
  const af = deepFreeze({ receive: ['text'] });
  assert.equal(adapterCapabilities(af).capabilities.receive[0], 'text');
  assert.deepEqual(af, { receive: ['text'] });
});

test('speechOutcomeOfDelivery：唯一三态→五态转换点，永不抛', () => {
  assert.equal(speechOutcomeOfDelivery('sent'), 'delivered');
  assert.equal(speechOutcomeOfDelivery('failed'), 'blocked_by_platform');
  assert.equal(speechOutcomeOfDelivery('unknown'), 'delivery_unknown');
  assert.equal(speechOutcomeOfDelivery({ status: 'sent' }), 'delivered');
  assert.equal(speechOutcomeOfDelivery({ status: 'unknown' }), 'delivery_unknown');
  for (const bad of ['ok', '', null, undefined, {}, [], 1, revoked(), throwGet({ status: 'x' }, 'status')]) assert.equal(speechOutcomeOfDelivery(bad), null);
  assert.deepEqual(pullRequest({ channel: 'qq' }), { ok: true, request: { kind: 'pull', channel: 'qq', scope: null, since: null }, reason: null });
  assert.equal(pullRequest({ channel: '' }).reason, 'bad-channel');
});
