import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSegments, inbound, outbound, backoffMs, createQqAdapter, NOTICE_TYPES, QQ_CAPABILITIES, qqCapabilities,
} from '../../src/qqadapter.js';
import { normalizeInbound } from '../../src/adaptercontract.js';
import { groupMessage } from '../../src/groupgate.js';
const revoked = () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; };
const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };
const withThrow = (base, key) => Object.defineProperty({ ...base }, key, { get() { throw new Error('boom'); }, enumerable: true });
const C = (v) => JSON.parse(JSON.stringify(v));
const T = (text) => ({ type: 'text', data: { text } });
const notice = (over) => ({ post_type: 'notice', self_id: 999, time: 10, ...over });

test('parseSegments：按 SEGMENT_MAP 保 data/params，record→audio，未知段 raw 带原段对象', () => {
  const rawUnknown = { type: 'mystery', data: { a: 1 }, params: { p: 2 } };
  const input = deepFreeze([
    T('hi'), { type: 'at', data: { qq: 123 } }, { type: 'reply', data: { id: 7 } },
    { type: 'image', data: { url: 'http://x', file: 'f.png' }, params: { cache: 0 } },
    { type: 'record', data: { file: 'a.amr' } }, { type: 'video', data: { file: 'v.mp4' } },
    { type: 'face', data: { id: 14 } }, { type: 'forward', data: { id: 'f1' } }, { type: 'json', data: { data: '{}' } },
    { type: 'xml', data: { data: '<a/>' } }, { type: 'share', data: { url: 'u', title: 't' } },
    rawUnknown, null, 5, 'x', { type: '' },
  ]);
  const snap = C(input);
  const segs = parseSegments(input);
  assert.deepEqual(segs.slice(0, 3), [{ type: 'text', data: { text: 'hi' } }, { type: 'at', data: { qq: 123 } }, { type: 'reply', data: { id: 7 } }]);
  assert.deepEqual(segs[3], { type: 'image', data: { url: 'http://x', file: 'f.png' }, params: { cache: 0 } });
  assert.deepEqual(segs[4], { type: 'audio', data: { file: 'a.amr' } });
  assert.equal(segs[5].type, 'video');
  assert.equal(segs[6].type, 'face');
  assert.equal(segs[7].type, 'forward');
  assert.equal(segs[8].type, 'json');
  assert.equal(segs[9].type, 'xml');
  assert.equal(segs[10].type, 'share');
  assert.equal(segs[11].type, 'raw');
  assert.equal(segs[11].segment, 'mystery');
  assert.equal(segs[11].raw, rawUnknown);
  assert.deepEqual(segs[11].data, { a: 1 });
  assert.equal(segs.length, 12);
  assert.deepEqual(input, snap);
  assert.equal(parseSegments('[CQ:record,file=a.amr]')[0].type, 'audio');
  assert.deepEqual(parseSegments('[CQ:mystery,a=1]')[0], { type: 'raw', segment: 'mystery', data: { a: '1' }, raw: { type: 'mystery', data: { a: '1' } } });
  for (const bad of [null, undefined, 42, {}, true, revoked()]) assert.deepEqual(parseSegments(bad), []);
  assert.deepEqual(parseSegments([, T('a'), , null]), [{ type: 'text', data: { text: 'a' } }].map((x) => ({ ...x, type: 'text' })));
});

test('parseSegments：CQ 码字符串 → 统一段，未知段 raw', () => {
  assert.deepEqual(parseSegments('看[CQ:at,qq=999]这个&#91;x&#93;&amp;[CQ:reply,id=5][CQ:image,file=s.png]'), [
    { type: 'text', data: { text: '看' } }, { type: 'at', data: { qq: '999' } }, { type: 'text', data: { text: '这个[x]&' } },
    { type: 'reply', data: { id: '5' } }, { type: 'image', data: { file: 's.png' } },
  ]);
  assert.deepEqual(parseSegments('纯文本'), [{ type: 'text', data: { text: '纯文本' } }]);
  assert.deepEqual(parseSegments('[CQ:at,qq=1 未闭合'), [{ type: 'text', data: { text: '[CQ:at,qq=1 未闭合' } }]);
  assert.deepEqual(parseSegments(''), []);
});

const priv = () => ({
  post_type: 'message', message_type: 'private', user_id: 123, self_id: 999, time: 1700000000, message_id: 77,
  sender: { nickname: '小A', card: '卡' },
  message: [T('你好'), { type: 'at', data: { qq: 999 } }, { type: 'at', data: { qq: 'all' } }, { type: 'reply', data: { id: 55 } }, { type: 'image', data: { file: 'f.png' } }],
});

test('inbound message：统一入站字段、ts 毫秒、addressedTo 不含 all、replyTo、raw 原样、isSelf 回流', () => {
  const raw = deepFreeze(priv());
  const snap = C(raw);
  const r = inbound(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.event, {
    kind: 'message', channel: 'qq', messageId: '77', ts: 1700000000000, accountId: '999', scope: 'private:123',
    sender: { id: '123', name: '小A', card: '卡' }, text: '你好',
    segments: parseSegments(raw.message), addressedTo: ['999'], mentionedSelf: true, replyTo: ['55'], raw, isSelf: false,
  });
  assert.deepEqual(inbound(raw), r);
  assert.deepEqual(raw, snap);
  const other = inbound({ ...priv(), message: [T('hi'), { type: 'at', data: { qq: 'all' } }] }).event;
  assert.deepEqual(other.addressedTo, []);
  assert.equal(other.mentionedSelf, false);
  assert.equal(other.replyTo.length, 0);
  const echo = inbound({ ...priv(), user_id: 999, self_id: 999, message: [T('echo')] }).event;
  assert.equal(echo.isSelf, true);
  assert.equal(echo.scope, 'private:999');
  const grp = inbound({ post_type: 'message', message_type: 'group', group_id: 42, user_id: 123, self_id: 999, time: 1, message_id: 1, message: '看[CQ:at,qq=999]这个[CQ:reply,id=88]', replyIds: [89] }).event;
  assert.equal(grp.scope, 'group:42');
  assert.equal(grp.ts, 1000);
  assert.deepEqual(grp.addressedTo, ['999']);
  assert.equal(grp.mentionedSelf, true);
  assert.deepEqual(grp.replyTo, ['88', '89']);
  assert.equal(grp.isSelf, false);
});

test('统一入站群消息可进 groupMessage：sender 对象转字符串、mentionedSelf 派生', () => {
  const r = inbound({ post_type: 'message', message_type: 'group', group_id: 42, user_id: 123, self_id: 999, time: 1, message_id: 7, message: [{ type: 'at', data: { qq: 999 } }] });
  assert.equal(r.ok, true);
  assert.equal(normalizeInbound(r.event).ok, true);
  const msg = groupMessage(r.event);
  assert.notEqual(msg, null);
  assert.equal(msg.sender, '123');
  assert.deepEqual(msg.addressedTo, ['999']);
  assert.equal(msg.mentionedSelf, true);
  assert.equal(groupMessage({ sender: { id: 123 }, accountId: '123', addressedTo: ['123'] }).mentionedSelf, true);
  assert.equal(groupMessage({ sender: { id: '' } }), null);
});

test('inbound：坏事件拒；meta lifecycle/heartbeat 返回 meta 不入统一入站；request 丢弃', () => {
  assert.deepEqual(inbound({ post_type: 'meta_event', meta_event_type: 'lifecycle' }), { ok: true, meta: true, inbound: null, raw: { post_type: 'meta_event', meta_event_type: 'lifecycle' } });
  assert.equal(inbound({ post_type: 'meta_event', meta_event_type: 'heartbeat' }).inbound, null);
  assert.deepEqual(inbound({ post_type: 'request', request_type: 'friend' }), { ok: true, meta: false, inbound: null });
  assert.deepEqual(inbound({ post_type: 'other' }), { ok: false, why: 'unsupported' });
  for (const bad of [null, undefined, 'str', 42, [], revoked()]) assert.deepEqual(inbound(bad), { ok: false, why: 'bad-event' });
  const base = () => ({ post_type: 'message', message_type: 'private', user_id: 1, self_id: 2, time: 1, message_id: 9, message: [] });
  for (const d of [
    { ...base(), get post_type() { throw new Error('boom'); } }, { ...base(), message_type: 'guild' }, { ...base(), user_id: undefined },
    { ...base(), self_id: null }, { ...base(), user_id: NaN }, { ...base(), time: undefined }, { ...base(), time: '1' },
    { ...base(), message_id: undefined }, { ...base(), message_type: 'group' }, { ...base(), message_type: 'group', group_id: '' },
  ]) assert.deepEqual(inbound(d), { ok: false, why: 'bad-event' });
  const noMsg = inbound({ ...base(), message: undefined }).event;
  assert.deepEqual(noMsg.segments, []);
  assert.equal(noMsg.text, '');
});

test('inbound notice：各型形状 + 未知 noticeType→unknown 保 raw + kick_me 保留 + isSelf', () => {
  assert.deepEqual([...NOTICE_TYPES], ['recall', 'ban', 'increase', 'decrease', 'admin', 'card', 'friend-add']);
  const g = (o) => inbound(notice(o)).event;
  const recall = g({ notice_type: 'group_recall', group_id: 42, user_id: 111, operator_id: 222, message_id: 77 });
  assert.deepEqual([recall.kind, recall.channel, recall.accountId, recall.ts, recall.scope, recall.noticeType, recall.actorId, recall.targetId], ['notice', 'qq', '999', 10000, 'group:42', 'recall', '222', '111']);
  assert.deepEqual(recall.payload, { targetMessageId: '77' });
  assert.equal(recall.isSelf, false);
  const fr = g({ notice_type: 'friend_recall', user_id: 111, message_id: 77 });
  assert.deepEqual([fr.noticeType, fr.scope, fr.actorId, fr.targetId, fr.payload.targetMessageId], ['recall', 'private:111', '111', '111', '77']);
  const ban = g({ notice_type: 'group_ban', group_id: 42, user_id: 111, operator_id: 999, duration: 0 });
  assert.deepEqual([ban.noticeType, ban.actorId, ban.targetId, ban.payload.duration, ban.payload.lift, ban.isSelf], ['ban', '999', '111', 0, true, true]);
  assert.equal(g({ notice_type: 'group_ban', group_id: 42, user_id: 111, operator_id: 222, duration: 600 }).payload.lift, false);
  const inc = g({ notice_type: 'group_increase', group_id: 42, user_id: 111, operator_id: 222, sub_type: 'approve' });
  assert.deepEqual([inc.noticeType, inc.payload.subType, inc.actorId, inc.targetId], ['increase', 'approve', '222', '111']);
  const dec = g({ notice_type: 'group_decrease', group_id: 42, user_id: 999, operator_id: 222, sub_type: 'kick_me' });
  assert.deepEqual([dec.noticeType, dec.payload.subType, dec.actorId, dec.targetId], ['decrease', 'kick_me', '222', '999']);
  const adm = g({ notice_type: 'group_admin', group_id: 42, user_id: 111, sub_type: 'unset' });
  assert.deepEqual([adm.noticeType, adm.targetId, adm.payload.subType], ['admin', '111', 'unset']);
  const card = g({ notice_type: 'group_card', group_id: 42, user_id: 111, card_old: '旧', card_new: '新' });
  assert.deepEqual([card.noticeType, card.targetId, card.payload.cardOld, card.payload.cardNew], ['card', '111', '旧', '新']);
  const fa = g({ notice_type: 'friend_add', user_id: 111 });
  assert.deepEqual([fa.noticeType, fa.scope, fa.actorId, fa.targetId], ['friend-add', 'private:111', null, '111']);
  const rawUnk = notice({ notice_type: 'group_upload', group_id: 42, user_id: 111, file: { id: 'f' } });
  const unk = inbound(rawUnk).event;
  assert.equal(unk.noticeType, 'unknown');
  assert.equal(unk.raw, rawUnk);
  assert.equal(unk.scope, 'group:42');
  assert.deepEqual(inbound(notice({ notice_type: 'group_ban', group_id: 42, duration: 1 })).ok, true);
  assert.deepEqual(inbound(notice({ notice_type: 'group_ban' })), { ok: false, why: 'bad-event' });
});

test('未知 notice 缺 group/user：scope:null 且 normalizeInbound ok；有 group_id/只有 user_id 的未知与已知缺 scope', () => {
  const raw = notice({ notice_type: 'group_upload' });
  const u = inbound(raw);
  assert.equal(u.ok, true);
  assert.deepEqual([u.event.kind, u.event.noticeType, u.event.scope, u.event.actorId, u.event.targetId], ['notice', 'unknown', null, null, null]);
  assert.equal(u.event.raw, raw);
  const n = normalizeInbound(u.event);
  assert.equal(n.ok, true);
  assert.equal(n.message.noticeType, 'unknown');
  assert.equal(n.message.scope, null);
  assert.equal(n.message.raw, raw);
  for (const nt of ['unknown', 'brand-new']) {
    const r = inbound(notice({ notice_type: nt, user_id: undefined, group_id: undefined }));
    assert.deepEqual([r.ok, r.event.noticeType, r.event.scope, r.event.actorId, r.event.targetId], [true, 'unknown', null, null, null]);
    assert.equal(normalizeInbound(r.event).ok, true);
    assert.equal(normalizeInbound({ ...r.event, scope: 42 }).reason, 'bad-scope');
  }
  const g = inbound(notice({ notice_type: 'group_upload', group_id: 42, user_id: 111 })).event;
  assert.equal(g.scope, 'group:42');
  assert.equal(g.noticeType, 'unknown');
  assert.equal(normalizeInbound(g).ok, true);
  const p = inbound(notice({ notice_type: 'group_upload', user_id: 111 })).event;
  assert.equal(p.scope, 'private:111');
  assert.equal(normalizeInbound(p).ok, true);
  for (const nt of ['group_recall', 'group_ban']) {
    assert.deepEqual(inbound(notice({ notice_type: nt, user_id: 111 })), { ok: false, why: 'bad-event' });
  }
  const known = inbound(notice({ notice_type: 'group_ban', group_id: 42, user_id: 111, duration: 0 })).event;
  const nos = { ...known }; delete nos.scope;
  assert.deepEqual(normalizeInbound(nos), { ok: false, message: null, reason: 'bad-scope' });
});

test('outbound：统一信封 {accountId,scope,segments}→OneBot action；旧 (target,content) 兼容', () => {
  const env = deepFreeze({ accountId: '999', scope: 'group:42', segments: [
    { type: 'text', data: { text: 'hi' } }, { type: 'audio', data: { file: 'a.amr' } }, { type: 'at', data: { qq: 111 } },
    { type: 'reply', data: { id: 5 } }, { type: 'image', data: { file: 'f.png' } },
  ] });
  const snap = C(env);
  assert.deepEqual(outbound(env), { ok: true, action: 'send_group_msg', params: { group_id: '42', message: [
    { type: 'text', data: { text: 'hi' } }, { type: 'record', data: { file: 'a.amr' } }, { type: 'at', data: { qq: '111' } },
    { type: 'reply', data: { id: '5' } }, { type: 'image', data: { file: 'f.png' } },
  ] } });
  assert.deepEqual(env, snap);
  assert.deepEqual(outbound({ accountId: '999', scope: 'private:123', segments: [{ type: 'text', data: { text: 'yo' } }] }),
    { ok: true, action: 'send_private_msg', params: { user_id: '123', message: [{ type: 'text', data: { text: 'yo' } }] } });
  assert.deepEqual(outbound({ scope: 'group:1', segments: [{ type: 'text', data: { text: 'x' } }] }), { ok: false, why: 'bad-accountId' });
  assert.deepEqual(outbound({ accountId: '9', scope: 'qq:1', segments: [{ type: 'text', data: { text: 'x' } }] }), { ok: false, why: 'bad-scope' });
  assert.deepEqual(outbound({ accountId: '9', scope: 'group:1', segments: [] }), { ok: false, why: 'empty' });
  assert.deepEqual(outbound({ accountId: '9', scope: 'group:1' }), { ok: false, why: 'bad-segments' });
  assert.deepEqual(outbound({ accountId: '9', scope: 'group:1', segments: [{ type: 'sticker', data: {} }] }), { ok: false, why: 'bad-content' });
  for (const bad of [null, undefined, 1, 'x', revoked()]) assert.deepEqual(outbound(bad), { ok: false, why: 'bad-target' });
  assert.deepEqual(outbound({ scene: 'group', peerId: 42 }, 'hi'), { ok: true, action: 'send_group_msg', params: { group_id: '42', message: [T('hi')] } });
  assert.deepEqual(outbound({ scene: 'private', peerId: 123 }, '看[CQ:at,qq=999]'), { ok: true, action: 'send_private_msg', params: { user_id: '123', message: [T('看[CQ:at,qq=999]')] } });
  assert.deepEqual(outbound({ scene: 'private', peerId: '1' }, ''), { ok: false, why: 'empty' });
  assert.deepEqual(outbound({ scene: 'other', peerId: '1' }, 'hi'), { ok: false, why: 'bad-target' });
  assert.deepEqual(outbound({ scene: 'private', peerId: '1' }, [{ type: 'face', data: { id: 1 } }]), { ok: false, why: 'bad-content' });
});

test('QQ 默认能力：receive 不含 file、send 不含 file/sticker、pull:false；status 五项冻结 canSend 四者皆过', () => {
  assert.deepEqual(qqCapabilities(), {
    receive: ['text', 'at', 'reply', 'image', 'audio', 'video', 'face', 'forward', 'json', 'xml', 'share', 'sticker'],
    send: ['text', 'at', 'reply', 'image', 'audio', 'video', 'face', 'forward', 'json', 'xml', 'share'],
    pull: false,
  });
  assert.equal(QQ_CAPABILITIES.receive.includes('file'), false);
  assert.equal(QQ_CAPABILITIES.send.includes('file'), false);
  assert.equal(QQ_CAPABILITIES.send.includes('sticker'), false);
  assert.equal(QQ_CAPABILITIES.receive.includes('sticker'), true);
  const calls = [];
  const config = deepFreeze({ wsUrl: 'ws://127.0.0.1:3001', accessToken: 'secret-token' });
  const opts = () => ({ config, connect: () => calls.push('connect'), close: () => calls.push('close'), accountOnline: true, identityMatch: true,
    call: (action, params) => { calls.push([action, params]); return { status: 'ok' }; } });
  const a = createQqAdapter(opts());
  const zero = { connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false };
  assert.deepEqual(a.status(), zero);
  assert.equal(Object.isFrozen(a.status()), true);
  assert.deepEqual(a.capabilities(), qqCapabilities());
  assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
  assert.deepEqual(a.start(), { ok: true, why: null });
  const st = a.status();
  assert.deepEqual(st, { connected: true, bridge: true, accountOnline: true, identityMatch: true, canSend: true });
  assert.deepEqual(Object.keys(st).sort(), ['accountOnline', 'bridge', 'canSend', 'connected', 'identityMatch']);
  assert.equal(JSON.stringify(st).includes('secret'), false);
  assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: true, why: null });
  assert.deepEqual(calls.at(-1), ['send_private_msg', { user_id: '1', message: [T('hi')] }]);
  assert.deepEqual(a.send({ accountId: '999', scope: 'group:42', segments: [{ type: 'text', data: { text: 'yo' } }] }), { ok: true, why: null });
  assert.deepEqual(calls.at(-1), ['send_group_msg', { group_id: '42', message: [T('yo')] }]);
  assert.deepEqual(a.stop(), { ok: true, why: null });
  assert.deepEqual(a.status(), zero);
  const b = createQqAdapter({ ...opts(), accountOnline: false });
  b.start();
  assert.equal(b.status().canSend, false);
  assert.equal(b.status().connected, true);
  assert.equal(b.status().bridge, true);
  const c = createQqAdapter({ ...opts(), identityMatch: () => false });
  c.start();
  assert.equal(c.status().canSend, false);
  const noCall = createQqAdapter({ config: { wsUrl: 'ws://x' }, accountOnline: true, identityMatch: true });
  noCall.start();
  assert.deepEqual(noCall.status(), { connected: true, bridge: false, accountOnline: true, identityMatch: true, canSend: false });
  const d = createQqAdapter();
  assert.deepEqual(d.start(), { ok: false, why: 'no-config' });
  assert.deepEqual(d.status(), zero);
  for (const bad of [null, undefined, 42, 'x', revoked()]) {
    const x = createQqAdapter(bad);
    assert.deepEqual(x.status(), zero);
    assert.deepEqual(x.send(priv(), 'hi'), { ok: false, why: 'not-connected' });
  }
});

test('backoffMs：指数退避、默认与非法值（含坏 opts 回退默认）', () => {
  assert.deepEqual([0, 1, 5, 10, 999, Number.MAX_SAFE_INTEGER].map((x) => backoffMs(x)), [1000, 2000, 32000, 60000, 60000, 60000]);
  for (const bad of ['x', null, undefined, -1, 1.5, {}, NaN, Infinity, 0n]) assert.equal(backoffMs(bad), 1000);
  assert.equal(backoffMs(2, { base: 500, max: 3000 }), 2000);
  assert.equal(backoffMs(3, { base: 500, max: 3000 }), 3000);
  assert.equal(backoffMs(1, { base: 0 }), 2000);
  assert.equal(backoffMs(1, { base: -5 }), 2000);
  assert.equal(backoffMs(10, { max: 0 }), 60000);
  assert.equal(backoffMs(10, { max: -1 }), 60000);
  for (const o of [null, { base: 'x', max: 'y' }, withThrow({}, 'base'), withThrow({}, 'max'), undefined]) assert.equal(backoffMs(0, o), 1000);
});

test('createQqAdapter 回归：connect-failed/no-config/no-transport/send-failed 与坏入参永不抛', () => {
  const zero = { connected: false, bridge: false, accountOnline: false, identityMatch: false, canSend: false };
  for (const config of [undefined, {}, { wsUrl: '' }, { wsUrl: '   ' }, { wsUrl: 42 }, null]) {
    const a = createQqAdapter({ config });
    assert.deepEqual(a.start(), { ok: false, why: 'no-config' });
    assert.deepEqual(a.status(), zero);
  }
  const a1 = createQqAdapter({ config: { get wsUrl() { throw new Error('boom'); } } });
  assert.deepEqual(a1.start(), { ok: false, why: 'connect-failed' });
  let closeCalled = 0;
  const a2 = createQqAdapter({ config: { wsUrl: 'ws://x' }, connect: () => { throw new Error('no'); }, close: () => { closeCalled += 1; throw new Error('no'); }, call: () => ({ status: 'ok' }) });
  assert.deepEqual(a2.start(), { ok: false, why: 'connect-failed' });
  assert.deepEqual(a2.status(), zero);
  assert.deepEqual(a2.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
  assert.deepEqual(a2.stop(), { ok: true, why: null });
  assert.equal(closeCalled, 1);
  assert.deepEqual(a2.status(), zero);
  const a3 = createQqAdapter({ config: { wsUrl: 'ws://x' } });
  assert.deepEqual(a3.start(), { ok: true, why: null });
  assert.deepEqual(a3.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'no-transport' });
  assert.deepEqual(a3.status(), { connected: true, bridge: false, accountOnline: false, identityMatch: false, canSend: false });
  const a4 = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => { throw new Error('x'); } });
  a4.start();
  assert.deepEqual(a4.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  for (const res of [null, undefined, { status: 'failed' }, { status: 'async' }, { status: 'ok_but' }, revoked()]) {
    const a = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => res });
    a.start();
    assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  }
  const a5 = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => ({ status: 'ok' }) });
  a5.start();
  assert.deepEqual(a5.send({ scene: 'bad' }, 'hi'), { ok: false, why: 'bad-target' });
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, ''), { ok: false, why: 'empty' });
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, [T('hi'), null]), { ok: false, why: 'bad-content' });
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: true, why: null });
  for (const bad of [null, undefined, 42, 'x', revoked(), withThrow({}, 'call'), withThrow({}, 'config'), withThrow({}, 'connect'), withThrow({}, 'close')]) {
    const a = createQqAdapter(bad);
    assert.deepEqual(a.status(), zero);
    assert.deepEqual(a.stop(), { ok: true, why: null });
    assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
    assert.equal(a.reconnectDelay(0), 1000);
  }
  assert.deepEqual([0, 1, 99, 'x'].map((x) => a5.reconnectDelay(x)), [1000, 2000, 60000, 1000]);
});
