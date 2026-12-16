import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTER_CAPABILITIES, SEGMENT_MAP, INBOUND_KINDS, DELIVERY_STATUSES, DELIVERY_OUTCOMES, PULL_KIND,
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
