import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTER_CAPABILITIES, INBOUND_REQUIRED_FIELDS, INBOUND_FIELDS, DELIVERY_STATUSES, PULL_KIND,
  adapterCapabilities, validateOutbound, deliveryResult, pullRequest, normalizeInbound,
} from '../../src/adaptercontract.js';

const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const throwGet = (base, key) => {
  const o = { ...base };
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const noScore = (r) => {
  assert.equal(Object.prototype.hasOwnProperty.call(r, 'score'), false);
  assert.equal(JSON.stringify(r).includes('score'), false);
};

test('常量：冻结且值对', () => {
  assert.deepEqual(ADAPTER_CAPABILITIES, ['text', 'at', 'reply', 'image', 'audio', 'file', 'pull', 'group', 'sticker']);
  assert.deepEqual(INBOUND_REQUIRED_FIELDS, ['channel', 'messageId', 'scope', 'ts', 'sender', 'text']);
  assert.deepEqual(INBOUND_FIELDS, ['channel', 'messageId', 'scope', 'ts', 'sender', 'text', 'refs']);
  assert.deepEqual(DELIVERY_STATUSES, ['sent', 'failed']);
  assert.equal(PULL_KIND, 'pull');
  for (const c of [ADAPTER_CAPABILITIES, INBOUND_REQUIRED_FIELDS, INBOUND_FIELDS, DELIVERY_STATUSES]) {
    assert.equal(Object.isFrozen(c), true);
    assert.throws(() => { 'use strict'; c.push('x'); });
  }
});

test('adapterCapabilities：严格 true 才算有，其余按 false', () => {
  const r = adapterCapabilities({ text: true, at: true });
  assert.deepEqual(r, { ok: true, capabilities: { text: true, at: true, reply: false, image: false, audio: false, file: false, pull: false, group: false, sticker: false } });
  assert.deepEqual(Object.keys(r.capabilities), ADAPTER_CAPABILITIES);
  noScore(r);
  for (const input of [undefined, {}]) {
    const all = adapterCapabilities(input);
    assert.equal(all.ok, true);
    assert.deepEqual(Object.values(all.capabilities), Array(9).fill(false));
    assert.equal(Object.keys(all.capabilities).length, 9);
  }
  assert.equal(ADAPTER_CAPABILITIES.length, 9);
  assert.equal(ADAPTER_CAPABILITIES[8], 'sticker');
  assert.equal(adapterCapabilities({ sticker: true }).capabilities.sticker, true);
  assert.equal(adapterCapabilities().capabilities.sticker, false);
  assert.equal(adapterCapabilities({}).capabilities.sticker, false);
  for (const v of [1, 'true', null, {}, [], Symbol('x'), () => true]) {
    assert.equal(adapterCapabilities({ sticker: v }).capabilities.sticker, false);
  }
  for (const v of [1, 'true', null, {}, [], Symbol('x'), () => true]) {
    assert.equal(adapterCapabilities({ text: v, pull: v }).capabilities.text, false);
    assert.equal(adapterCapabilities({ text: v, pull: v }).capabilities.pull, false);
  }
  const all = adapterCapabilities(Object.fromEntries(ADAPTER_CAPABILITIES.map((k) => [k, true])));
  assert.deepEqual(all.capabilities, Object.fromEntries(ADAPTER_CAPABILITIES.map((k) => [k, true])));
  for (const bad of [[], 'x', 1, null, true, new Date(0), new (class {})()]) {
    assert.deepEqual(adapterCapabilities(bad), { ok: false, capabilities: null });
  }
  const proto = Object.create(null);
  proto.text = true;
  assert.equal(adapterCapabilities(proto).capabilities.text, true);
  const a = adapterCapabilities();
  const b = adapterCapabilities();
  assert.notEqual(a.capabilities, b.capabilities);
  assert.equal(Object.isFrozen(a.capabilities), false);
  noScore(a);
  assert.deepEqual(adapterCapabilities(throwGet({ text: true }, 'text')), { ok: false, capabilities: null });
  assert.deepEqual(adapterCapabilities(revoked()), { ok: false, capabilities: null });
  const frozen = deepFreeze({ text: true });
  assert.equal(adapterCapabilities(frozen).capabilities.text, true);
  assert.deepEqual(frozen, { text: true });
  assert.deepEqual(adapterCapabilities(frozen), adapterCapabilities(frozen));
});

test('validateOutbound：channel/scope 非空串，text 或 segments 至少一项', () => {
  const good = { channel: 'qq', scope: 'qq:1', text: '你好' };
  const g = validateOutbound(good);
  assert.deepEqual(g, { ok: true, valid: true, reasons: [] });
  assert.equal(Object.isFrozen(good), false);
  noScore(g);
  assert.deepEqual(good, { channel: 'qq', scope: 'qq:1', text: '你好' });
  assert.deepEqual(validateOutbound({ ...good, channel: '' }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, channel: '  ' }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, channel: 1 }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ ...good, scope: ' ' }), { ok: true, valid: false, reasons: ['bad-scope'] });
  assert.deepEqual(validateOutbound({ ...good, scope: undefined }), { ok: true, valid: false, reasons: ['bad-scope'] });
  assert.deepEqual(validateOutbound({ ...good, text: '' }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ ...good, text: '   ' }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ ...good, text: undefined }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ ...good, text: null }), { ok: true, valid: false, reasons: ['empty-text'] });
  assert.deepEqual(validateOutbound({ channel: '', scope: ' ', text: '' }), { ok: true, valid: false, reasons: ['bad-channel', 'bad-scope', 'empty-text'] });
  assert.deepEqual(validateOutbound({ channel: '', scope: 'qq:1', text: '你好' }), { ok: true, valid: false, reasons: ['bad-channel'] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', segments: [{ type: 'text', data: { text: 'x' } }] }), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', text: '', segments: [{ type: 'image', url: 'u' }] }), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', text: '你好', segments: [{ type: 'text' }] }), { ok: true, valid: true, reasons: [] });
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', text: '你好', segments: [] }), { ok: true, valid: false, reasons: ['bad-segments'] });
  for (const segments of [[], [{ type: '' }], [{ type: ' ' }], [{ type: 1 }], ['x'], [null], [[]], [{}], 'x', null, 1, {}]) {
    assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', segments }), { ok: true, valid: false, reasons: ['bad-segments'] }, `segments=${JSON.stringify(segments)}`);
  }
  const sparse = [{ type: 'text' }];
  sparse[2] = { type: 'at' };
  assert.deepEqual(validateOutbound({ channel: 'qq', scope: 'qq:1', segments: sparse }), { ok: true, valid: false, reasons: ['bad-segments'] });
  assert.deepEqual(validateOutbound({ channel: '', scope: 'qq:1', segments: [] }), { ok: true, valid: false, reasons: ['bad-channel', 'bad-segments'] });
  for (const bad of [undefined, null, [], 'x', 1, true, revoked()]) {
    assert.deepEqual(validateOutbound(bad), { ok: false, valid: false, reasons: ['bad-input'] });
  }
  assert.deepEqual(validateOutbound(throwGet(good, 'text')), { ok: false, valid: false, reasons: ['bad-input'] });
  assert.deepEqual(validateOutbound(throwGet(good, 'channel')), { ok: false, valid: false, reasons: ['bad-input'] });
  const frozen = deepFreeze({ ...good, segments: [{ type: 'text' }] });
  assert.equal(validateOutbound(frozen).valid, true);
  assert.deepEqual(frozen.segments, [{ type: 'text' }]);
  assert.deepEqual(validateOutbound(frozen), validateOutbound(frozen));
  assert.equal(validateOutbound(good).reasons !== validateOutbound(good).reasons, true);
});

test('deliveryResult：sent 需 messageId，failed 需 error，at 归一', () => {
  const sent = deliveryResult({ status: 'sent', messageId: 'm1' });
  assert.deepEqual(sent, { ok: true, result: { status: 'sent', messageId: 'm1', error: null, at: null }, reason: null });
  assert.deepEqual(Object.keys(sent.result), ['status', 'messageId', 'error', 'at']);
  noScore(sent);
  assert.deepEqual(deliveryResult({ status: 'sent' }), { ok: false, result: null, reason: 'bad-messageId' });
  assert.deepEqual(deliveryResult({ status: 'sent', messageId: '' }), { ok: false, result: null, reason: 'bad-messageId' });
  assert.deepEqual(deliveryResult({ status: 'sent', messageId: 'm1', error: 'x' }).result.error, null);
  const failed = deliveryResult({ status: 'failed', error: 'timeout' });
  assert.deepEqual(failed, { ok: true, result: { status: 'failed', messageId: null, error: 'timeout', at: null }, reason: null });
  assert.deepEqual(Object.keys(failed.result), ['status', 'messageId', 'error', 'at']);
  noScore(failed);
  assert.deepEqual(deliveryResult({ status: 'failed' }), { ok: false, result: null, reason: 'bad-error' });
  assert.deepEqual(deliveryResult({ status: 'failed', error: '' }), { ok: false, result: null, reason: 'bad-error' });
  assert.equal(deliveryResult({ status: 'failed', error: 'e', messageId: 'm1' }).result.messageId, null);
  assert.deepEqual(deliveryResult({ status: 'weird' }), { ok: false, result: null, reason: 'bad-status' });
  assert.deepEqual(deliveryResult({}), { ok: false, result: null, reason: 'bad-status' });
  assert.deepEqual(deliveryResult({ status: 'sent', messageId: 'm1', at: 1700000000 }).result.at, 1700000000);
  assert.deepEqual(deliveryResult({ status: 'sent', messageId: 'm1', at: '2026-12-16T00:00:00Z' }).result.at, '2026-12-16T00:00:00Z');
  assert.equal(deliveryResult({ status: 'sent', messageId: 'm1', at: null }).result.at, null);
  for (const at of [[], {}, NaN, Infinity, -Infinity, true, Symbol('t')]) {
    assert.deepEqual(deliveryResult({ status: 'sent', messageId: 'm1', at }), { ok: false, result: null, reason: 'bad-at' });
  }
  assert.deepEqual(deliveryResult({ status: 'failed', error: 'e', at: [] }), { ok: false, result: null, reason: 'bad-at' });
  for (const bad of [undefined, null, [], 'x', 1, revoked()]) {
    assert.deepEqual(deliveryResult(bad), { ok: false, result: null, reason: 'bad-input' });
  }
  const input = { status: 'sent', messageId: 'm1', at: 1 };
  deepFreeze(input);
  const r = deliveryResult(input);
  assert.equal(r.ok, true);
  assert.deepEqual(input, { status: 'sent', messageId: 'm1', at: 1 });
  assert.deepEqual(r, deliveryResult(input));
  assert.deepEqual(deliveryResult(throwGet(input, 'messageId')), { ok: false, result: null, reason: 'bad-input' });
  assert.deepEqual(deliveryResult(throwGet({ status: 'sent' }, 'status')), { ok: false, result: null, reason: 'bad-input' });
});

test('pullRequest：{kind:pull, channel, scope, since} 归一', () => {
  const r = pullRequest({ channel: 'qq' });
  assert.deepEqual(r, { ok: true, request: { kind: 'pull', channel: 'qq', scope: null, since: null }, reason: null });
  assert.deepEqual(Object.keys(r.request), ['kind', 'channel', 'scope', 'since']);
  noScore(r);
  assert.equal(r.request.kind, PULL_KIND);
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 'qq:1', since: '2026-12-15' }), { ok: true, request: { kind: 'pull', channel: 'qq', scope: 'qq:1', since: '2026-12-15' }, reason: null });
  assert.deepEqual(pullRequest({ channel: 'qq', since: 1700000000 }).request.since, 1700000000);
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 'qq:1' }).request, { kind: 'pull', channel: 'qq', scope: 'qq:1', since: null });
  for (const channel of ['', '  ', undefined, null, 1]) {
    assert.deepEqual(pullRequest({ channel }), { ok: false, request: null, reason: 'bad-channel' });
  }
  for (const scope of ['', ' ', null, 0, {}]) {
    assert.deepEqual(pullRequest({ channel: 'qq', scope }), { ok: false, request: null, reason: 'bad-scope' });
  }
  for (const since of [{}, [], null, NaN, Infinity, true]) {
    assert.deepEqual(pullRequest({ channel: 'qq', since }), { ok: false, request: null, reason: 'bad-since' });
  }
  assert.deepEqual(pullRequest({ channel: '', scope: 1, since: {} }), { ok: false, request: null, reason: 'bad-channel' });
  assert.deepEqual(pullRequest({ channel: 'qq', scope: 1, since: {} }), { ok: false, request: null, reason: 'bad-scope' });
  for (const bad of [undefined, null, [], 'x', 1, revoked()]) {
    assert.deepEqual(pullRequest(bad), { ok: false, request: null, reason: 'bad-input' });
  }
  const frozen = deepFreeze({ channel: 'qq', scope: 'qq:1', since: 5 });
  assert.equal(pullRequest(frozen).ok, true);
  assert.deepEqual(frozen, { channel: 'qq', scope: 'qq:1', since: 5 });
  assert.deepEqual(pullRequest(frozen), pullRequest(frozen));
  assert.deepEqual(pullRequest(throwGet({ channel: 'qq' }, 'channel')), { ok: false, request: null, reason: 'bad-input' });
});

test('normalizeInbound：统一字段、refs 拷贝、坏字段按序拒', () => {
  const base = { channel: 'qq', messageId: 'm1', scope: 'qq:1', ts: '2026-12-16T00:00:00Z', sender: 'p1', text: '你好', refs: ['e1'] };
  const r = normalizeInbound(base);
  assert.deepEqual(r, { ok: true, message: { ...base }, reason: null });
  assert.deepEqual(Object.keys(r.message), INBOUND_FIELDS);
  assert.notEqual(r.message.refs, base.refs);
  noScore(r);
  assert.deepEqual(base, { channel: 'qq', messageId: 'm1', scope: 'qq:1', ts: '2026-12-16T00:00:00Z', sender: 'p1', text: '你好', refs: ['e1'] });
  const noRefs = normalizeInbound({ ...base, refs: undefined });
  assert.deepEqual(noRefs.message.refs, []);
  const emptyText = normalizeInbound({ ...base, text: '', refs: undefined });
  assert.equal(emptyText.ok, true);
  assert.equal(emptyText.message.text, '');
  const numTs = normalizeInbound({ ...base, ts: 1700000000 });
  assert.equal(numTs.ok, true);
  assert.equal(numTs.message.ts, 1700000000);
  const extra = normalizeInbound({ ...base, extra: 'drop', score: 1 });
  assert.deepEqual(Object.keys(extra.message), INBOUND_FIELDS);
  assert.equal(Object.prototype.hasOwnProperty.call(extra.message, 'extra'), false);
  assert.equal(JSON.stringify(extra).includes('score'), false);
  assert.deepEqual(extra.message.refs, ['e1']);
  const badCases = [
    [{ ...base, channel: '' }, 'bad-channel'],
    [{ ...base, messageId: '' }, 'bad-messageId'],
    [{ ...base, messageId: 1 }, 'bad-messageId'],
    [{ ...base, scope: ' ' }, 'bad-scope'],
    [(({ sender, ...o }) => o)(base), 'bad-sender'],
    [{ ...base, sender: '  ' }, 'bad-sender'],
    [{ ...base, ts: null }, 'bad-ts'],
    [{ ...base, ts: '' }, 'bad-ts'],
    [{ ...base, ts: NaN }, 'bad-ts'],
    [{ ...base, ts: Infinity }, 'bad-ts'],
    [{ ...base, ts: {} }, 'bad-ts'],
    [{ ...base, text: 1 }, 'bad-text'],
    [{ ...base, text: null }, 'bad-text'],
    [{ ...base, text: undefined }, 'bad-text'],
    [{ ...base, refs: 'e1' }, 'bad-refs'],
    [{ ...base, refs: {} }, 'bad-refs'],
    [{ ...base, refs: null }, 'bad-refs'],
    [{ ...base, refs: ['e1', 2] }, 'bad-refs'],
    [{ ...base, refs: [null] }, 'bad-refs'],
  ];
  for (const [input, reason] of badCases) {
    assert.deepEqual(normalizeInbound(input), { ok: false, message: null, reason }, reason);
  }
  const sparse = ['e1'];
  sparse[2] = 'e3';
  assert.deepEqual(normalizeInbound({ ...base, refs: sparse }), { ok: false, message: null, reason: 'bad-refs' });
  assert.deepEqual(normalizeInbound({ ...base, refs: [] }).message.refs, []);
  assert.equal(normalizeInbound({ ...base, channel: '', sender: '' }).reason, 'bad-channel');
  for (const bad of [undefined, null, [], 'x', 1, true, revoked()]) {
    assert.deepEqual(normalizeInbound(bad), { ok: false, message: null, reason: 'bad-input' });
  }
  assert.deepEqual(normalizeInbound(throwGet(base, 'sender')), { ok: false, message: null, reason: 'bad-input' });
  assert.deepEqual(normalizeInbound(throwGet(base, 'refs')), { ok: false, message: null, reason: 'bad-input' });
  assert.deepEqual(normalizeInbound(throwGet(base, 'channel')), { ok: false, message: null, reason: 'bad-input' });
  const frozen = deepFreeze({ ...base, refs: ['e1', 'e2'] });
  const f1 = normalizeInbound(frozen);
  const f2 = normalizeInbound(frozen);
  assert.equal(f1.ok, true);
  assert.deepEqual(f1, f2);
  assert.notEqual(f1.message, f2.message);
  assert.notEqual(f1.message.refs, f2.message.refs);
  assert.deepEqual(frozen.refs, ['e1', 'e2']);
});

test('输入字段单次读取：deliveryResult 的 messageId/error、normalizeInbound 的 refs', () => {
  const count = (base, key, val) => { let n = 0; const o = { ...base }; Object.defineProperty(o, key, { enumerable: true, get() { n++; return val; } }); return [o, () => n]; };
  let [o, n] = count({ status: 'sent' }, 'messageId', 'm1');
  Object.defineProperty(o, 'error', { enumerable: true, get() { throw new Error('不该读 error'); } });
  assert.equal(deliveryResult(o).result.messageId, 'm1'); assert.equal(n(), 1);
  [o, n] = count({ status: 'failed' }, 'error', 'timeout');
  Object.defineProperty(o, 'messageId', { enumerable: true, get() { throw new Error('不该读 messageId'); } });
  assert.equal(deliveryResult(o).result.error, 'timeout'); assert.equal(n(), 1);
  [o, n] = count({ channel: 'qq', messageId: 'm', scope: 'qq:1', ts: 1, sender: 'p', text: 't' }, 'refs', ['e1']);
  assert.deepEqual(normalizeInbound(o).message.refs, ['e1']); assert.equal(n(), 1);
});
