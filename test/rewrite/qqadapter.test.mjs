import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSegments, inbound, outbound, backoffMs, createQqAdapter } from '../../src/qqadapter.js';
const revoked = () => { const { proxy, revoke } = Proxy.revocable({}, {}); revoke(); return proxy; };
const throwing = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const copy = (v) => JSON.parse(JSON.stringify(v));
const priv = { post_type: 'message', message_type: 'private', user_id: 123, self_id: 999, message: [{ type: 'text', data: { text: '你好' } }, { type: 'at', data: { qq: '999' } }] };
test('parseSegments：段数组归一、数字 id 转串、raw 不吐 data、不改入参', () => {
  const input = deepFreeze([
    { type: 'text', data: { text: 'hi' } },
    { type: 'at', data: { qq: 123 } },
    { type: 'reply', data: { id: 7 } },
    { type: 'image', data: { url: 'http://secret', file: 'secret.png' } },
  ]);
  const snap = copy(input);
  const segs = parseSegments(input);
  assert.deepEqual(segs, [
    { type: 'text', text: 'hi' }, { type: 'at', qq: '123' }, { type: 'reply', id: '7' }, { type: 'raw', typeName: 'image' },
  ]);
  assert.equal(JSON.stringify(segs).includes('secret'), false);
  assert.deepEqual(input, snap);
});
test('parseSegments：CQ 码字符串 → text/at/reply/raw 并基本反转义', () => {
  const segs = parseSegments('看[CQ:at,qq=999]这个&#91;x&#93;&amp;[CQ:reply,id=5][CQ:image,file=s.png]');
  assert.deepEqual(segs, [
    { type: 'text', text: '看' }, { type: 'at', qq: '999' }, { type: 'text', text: '这个[x]&' },
    { type: 'reply', id: '5' }, { type: 'raw', typeName: 'image' },
  ]);
  assert.deepEqual(parseSegments('纯文本'), [{ type: 'text', text: '纯文本' }]);
  assert.deepEqual(parseSegments('[CQ:at,qq=1]'), [{ type: 'at', qq: '1' }]);
  assert.deepEqual(parseSegments('[CQ:at,qq=1 未闭合'), [{ type: 'text', text: '[CQ:at,qq=1 未闭合' }]);
  assert.deepEqual(parseSegments(''), []);
});
test('parseSegments：坏输入/稀疏/getter 抛/撤销 Proxy 不抛，返回 [] 或跳过坏段', () => {
  for (const bad of [null, undefined, 42, {}, true, Symbol('s'), revoked(), () => {}]) assert.deepEqual(parseSegments(bad), []);
  const sparse = [, { type: 'text', data: { text: 'a' } }, , null, 5, 'x', { type: '' }, { type: 'text', data: { text: 1 } }, { type: 'at' }];
  assert.deepEqual(parseSegments(sparse), [{ type: 'text', text: 'a' }]);
  const throwingData = { type: 'text', get data() { throw new Error('boom'); } };
  const badSegs = [throwing('type'), throwingData, { get type() { return 'at'; }, data: throwing('qq') }, { type: 'image', data: throwing('url') }];
  assert.deepEqual(parseSegments(badSegs), [{ type: 'raw', typeName: 'image' }]);
  assert.deepEqual(parseSegments([revoked()]), []);
});
test('inbound：私聊归一、@ 认自己、self_id 不在 → false、CQ 字符串、群聊', () => {
  const raw = deepFreeze(copy(priv));
  const snap = copy(raw);
  const r = inbound(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.event, {
    kind: 'message', scene: 'private', fromId: '123', groupId: null, selfId: '999', text: '你好',
    mentions: ['999'], mentionedSelf: true, replyIds: [],
    segments: [{ type: 'text', text: '你好' }, { type: 'at', qq: '999' }],
  });
  assert.deepEqual(inbound(raw), r);
  assert.deepEqual(raw, snap);
  assert.equal('why' in r, false);

  const group = { post_type: 'message', message_type: 'group', group_id: 42, user_id: '321', self_id: 999, message: '看[CQ:at,qq=999]这个[CQ:reply,id=88]' };
  const g = inbound(group);
  assert.equal(g.ok, true);
  assert.equal(g.event.scene, 'group');
  assert.equal(g.event.groupId, '42');
  assert.equal(g.event.fromId, '321');
  assert.equal(g.event.text, '看这个');
  assert.deepEqual(g.event.mentions, ['999']);
  assert.equal(g.event.mentionedSelf, true);
  assert.deepEqual(g.event.replyIds, ['88']);
  assert.equal('replyToSelf' in g.event, false);

  const other = inbound({ ...group, message: '看[CQ:at,qq=111]这个' });
  assert.equal(other.ok, true);
  assert.equal(other.event.mentionedSelf, false);
  assert.deepEqual(other.event.mentions, ['111']);
});
test('inbound：非 message → unsupported；缺字段/坏类型/坏输入 → bad-event 不抛', () => {
  assert.deepEqual(inbound({ post_type: 'notice' }), { ok: false, why: 'unsupported' });
  assert.deepEqual(inbound({ post_type: 'meta_event', message_type: 'private' }), { ok: false, why: 'unsupported' });
  for (const bad of [null, undefined, 'str', 42, [], revoked(), throwing('post_type')]) assert.deepEqual(inbound(bad), { ok: false, why: 'bad-event' });
  const base = () => ({ post_type: 'message', message_type: 'private', user_id: 1, self_id: 2, message: [] });
  const drops = [
    { ...base(), message_type: 'guild' },
    { ...base(), get message_type() { throw new Error('boom'); } },
    { ...base(), user_id: undefined },
    { ...base(), user_id: {} },
    { ...base(), self_id: null },
    { ...base(), user_id: NaN },
    { ...base(), message_type: 'group' },
    { ...base(), message_type: 'group', group_id: '' },
  ];
  for (const d of drops) assert.deepEqual(inbound(d), { ok: false, why: 'bad-event' });

  const noMsg = inbound({ post_type: 'message', message_type: 'private', user_id: 1, self_id: 2 });
  assert.equal(noMsg.ok, true);
  assert.deepEqual(noMsg.event.segments, []);
  const weird = { post_type: 'message', message_type: 'private', user_id: 1, self_id: 2, message: revoked() };
  assert.deepEqual(inbound(weird).event.segments, []);
  assert.deepEqual(inbound({ post_type: 'message', message_type: 'private', user_id: 1, self_id: 2, message: [throwing('type')] }).event.segments, []);

});
test('outbound：群/私发动作与参数、content 段数组、字符串不解析 CQ、不改入参', () => {
  const g = outbound(deepFreeze({ scene: 'group', peerId: '42' }), 'hi');
  assert.deepEqual(g, { ok: true, action: 'send_group_msg', params: { group_id: '42', message: [{ type: 'text', text: 'hi' }] } });
  const p = outbound({ scene: 'private', peerId: 123 }, '看[CQ:at,qq=999]');
  assert.deepEqual(p, { ok: true, action: 'send_private_msg', params: { user_id: '123', message: [{ type: 'text', text: '看[CQ:at,qq=999]' }] } });

  const target = deepFreeze({ scene: 'group', peerId: 42 });
  const content = deepFreeze([{ type: 'text', data: { text: 'hi ' } }, { type: 'at', data: { qq: 999 } }, { type: 'reply', data: { id: '5' } }]);
  const ts = copy(target), cs = copy(content);
  const r = outbound(target, content);
  assert.deepEqual(r, { ok: true, action: 'send_group_msg', params: { group_id: '42', message: [{ type: 'text', text: 'hi ' }, { type: 'at', qq: '999' }, { type: 'reply', id: '5' }] } });
  assert.deepEqual(outbound(target, content), r);
  assert.deepEqual(target, ts);
  assert.deepEqual(content, cs);
  r.params.message.push({ type: 'text', text: 'x' });
  assert.equal(content.length, 3);
});
test('outbound：empty / bad-target / bad-content 与坏输入不抛', () => {
  const t = { scene: 'private', peerId: '1' };
  assert.deepEqual(outbound(t, ''), { ok: false, why: 'empty' });
  assert.deepEqual(outbound(t, []), { ok: false, why: 'empty' });
  for (const bad of [null, undefined, 1, true, revoked()]) assert.deepEqual(outbound(bad, 'hi'), { ok: false, why: 'bad-target' });
  for (const bad of [{ scene: 'other', peerId: '1' }, { scene: 'group' }, { scene: 'group', peerId: '' }, { scene: 'group', peerId: NaN }, throwing('scene'), { scene: 'group', get peerId() { throw new Error('boom'); } }]) {
    assert.deepEqual(outbound(bad, 'hi'), { ok: false, why: 'bad-target' });
  }
  for (const bad of [null, undefined, 42, {}, [null], { type: 'text' }, revoked()]) assert.deepEqual(outbound(t, bad), { ok: false, why: 'bad-content' });
  assert.deepEqual(outbound(t, [{ type: 'image', data: { url: 'secret' } }]), { ok: false, why: 'bad-content' });
  assert.deepEqual(outbound(t, [{ type: 'text', data: { text: 'hi' } }, { type: 'face', data: { id: 1 } }]), { ok: false, why: 'bad-content' });
  const ok = outbound(t, [{ type: 'text', data: { text: 'hi' } }, { type: 'at', data: { qq: 1 } }]);
  assert.deepEqual(ok, { ok: true, action: 'send_private_msg', params: { user_id: '1', message: [{ type: 'text', text: 'hi' }, { type: 'at', qq: '1' }] } });
});
test('backoffMs：指数退避、默认与非法值', () => {
  assert.equal(backoffMs(0), 1000);
  assert.equal(backoffMs(1), 2000);
  assert.equal(backoffMs(5), 32000);
  assert.equal(backoffMs(10), 60000);
  assert.equal(backoffMs(999), 60000);
  assert.equal(backoffMs(Number.MAX_SAFE_INTEGER), 60000);
  for (const bad of ['x', null, undefined, -1, 1.5, {}, NaN, Infinity, 0n]) assert.equal(backoffMs(bad), 1000);
  assert.equal(backoffMs(2, { base: 500, max: 3000 }), 2000);
  assert.equal(backoffMs(3, { base: 500, max: 3000 }), 3000);
  assert.equal(backoffMs(1, { base: 0 }), 2000);
  assert.equal(backoffMs(1, { base: -5 }), 2000);
  assert.equal(backoffMs(10, { max: 0 }), 60000);
  assert.equal(backoffMs(10, { max: -1 }), 60000);
  assert.equal(backoffMs(0, null), 1000);
  assert.equal(backoffMs(0, { base: 'x', max: 'y' }), 1000);
  assert.equal(backoffMs(0, throwing('base', 'max')), 1000);
  assert.equal(backoffMs(0), 1000);
});
test('createQqAdapter：start/send/status/stop 正常路径，status 白名单无凭据', () => {
  const calls = [];
  const config = deepFreeze({ wsUrl: 'ws://127.0.0.1:3001', accessToken: 'secret-token' });
  const opts = deepFreeze({ config, connect: () => calls.push('connect'), close: () => calls.push('close'), call: (action, params) => { calls.push([action, params]); return { status: 'ok' }; } });
  const a = createQqAdapter(opts);
  const snap = copy(config);
  assert.deepEqual(a.status(), { ok: true, why: null, status: { channel: 'qq', running: false, connected: false, lastWhy: null } });
  assert.deepEqual(a.status(), a.status());
  assert.deepEqual(Object.keys(a).sort(), ['reconnectDelay', 'send', 'start', 'status', 'stop']);
  assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
  assert.deepEqual(a.start(), { ok: true, why: null });
  const st = a.status();
  assert.deepEqual(st, { ok: true, why: null, status: { channel: 'qq', running: true, connected: true, lastWhy: null } });
  assert.deepEqual(Object.keys(st.status).sort(), ['channel', 'connected', 'lastWhy', 'running']);
  assert.equal(JSON.stringify(st).includes('secret'), false);
  assert.equal(JSON.stringify(st).includes('ws://'), false);
  assert.equal(JSON.stringify(st).includes('accessToken'), false);
  assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: true, why: null });
  assert.deepEqual(calls, ['connect', ['send_private_msg', { user_id: '1', message: [{ type: 'text', text: 'hi' }] }]]);
  a.send({ scene: 'group', peerId: 42 }, [{ type: 'text', data: { text: 'yo' } }, { type: 'at', data: { qq: 7 } }]);
  assert.deepEqual(calls.at(-1), ['send_group_msg', { group_id: '42', message: [{ type: 'text', text: 'yo' }, { type: 'at', qq: '7' }] }]);
  assert.deepEqual(a.stop(), { ok: true, why: null });
  assert.deepEqual(calls.at(-1), 'close');
  assert.deepEqual(a.status().status, { channel: 'qq', running: false, connected: false, lastWhy: null });
  assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
  assert.equal(a.status().status.lastWhy, 'not-connected');
  assert.deepEqual([0, 1, 99, 'x'].map((x) => a.reconnectDelay(x)), [1000, 2000, 60000, 1000]);

  assert.deepEqual(config, snap);
});
test('createQqAdapter：失败原因如实、永不抛、坏输入/撤销 Proxy/getter 抛不抛', () => {
  for (const config of [undefined, {}, { wsUrl: '' }, { wsUrl: '   ' }, { wsUrl: 42 }, null]) {
    const a = createQqAdapter({ config });
    assert.deepEqual(a.start(), { ok: false, why: 'no-config' });
    assert.equal(a.status().status.running, false);
    assert.equal(a.status().status.lastWhy, 'no-config');
  }
  const a1 = createQqAdapter({ config: throwing('wsUrl') });
  assert.deepEqual(a1.start(), { ok: false, why: 'connect-failed' });
  assert.equal(a1.status().status.lastWhy, 'connect-failed');

  let closeCalled = 0;
  const a2 = createQqAdapter({ config: { wsUrl: 'ws://x' }, connect: () => { throw new Error('no'); }, close: () => { closeCalled += 1; throw new Error('no'); }, call: () => ({ status: 'ok' }) });
  assert.deepEqual(a2.start(), { ok: false, why: 'connect-failed' });
  assert.deepEqual(a2.status().status, { channel: 'qq', running: false, connected: false, lastWhy: 'connect-failed' });
  assert.deepEqual(a2.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });
  assert.deepEqual(a2.stop(), { ok: true, why: null });
  assert.equal(closeCalled, 1);
  assert.deepEqual(a2.status().status, { channel: 'qq', running: false, connected: false, lastWhy: null });

  assert.deepEqual(createQqAdapter({ config: { wsUrl: 'ws://x' } }).start(), { ok: true, why: null });
  const a3 = createQqAdapter({ config: { wsUrl: 'ws://x' } });
  a3.start();
  assert.deepEqual(a3.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'no-transport' });

  let throwIt = true;
  const a4 = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => { if (throwIt) throw new Error('x'); return { status: 'failed' }; } });
  a4.start();
  assert.deepEqual(a4.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  throwIt = false;
  assert.deepEqual(a4.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  const a5 = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => { throw new Error('boom'); } });
  a5.start();
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  for (const res of [null, undefined, { status: 'async' }, { status: 'ok_but' }, revoked()]) {
    const a = createQqAdapter({ config: { wsUrl: 'ws://x' }, call: () => res });
    a.start();
    assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'send-failed' });
  }
  assert.deepEqual(a5.send({ scene: 'bad' }, 'hi'), { ok: false, why: 'bad-target' });
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, ''), { ok: false, why: 'empty' });
  assert.deepEqual(a5.send({ scene: 'private', peerId: '1' }, [{ type: 'image', data: {} }]), { ok: false, why: 'bad-content' });

  for (const bad of [null, undefined, 42, 'x', revoked(), throwing('call', 'config', 'connect', 'close')]) {
    const a = createQqAdapter(bad);
    assert.equal(a.status().status.channel, 'qq');
    assert.deepEqual(a.stop(), { ok: true, why: null }); assert.deepEqual(a.send({ scene: 'private', peerId: '1' }, 'hi'), { ok: false, why: 'not-connected' });

    assert.equal(a.reconnectDelay(0), 1000);
  }
  const d = createQqAdapter();
  assert.deepEqual(d.start(), { ok: false, why: 'no-config' });
  assert.deepEqual(d.status(), { ok: true, why: null, status: { channel: 'qq', running: false, connected: false, lastWhy: 'no-config' } });
  assert.equal(JSON.stringify(d.status()).includes('score'), false);
});
