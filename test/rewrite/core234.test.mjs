// core-234（A3）QQ 入站 onEvent → inboundflow → 账本：只落账、幂等、自回流、不抛、不触模型不回发。全部为合成假号/假事件/临时账本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, createQqInboundHandler } from '../../plugin/index.js';
import { inbound } from '../../src/qqadapter.js';
import { ingestInbound } from '../../src/inboundflow.js';
import { validateEvent } from '../../src/event.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';

const SELF = '100000001', SELF2 = '100000002', OWNER = '900000001', OTHER = '900000002', GROUP = '800000001';
const TIME = 1790000000, ISO = new Date(TIME * 1000).toISOString();
const T = (text) => ({ type: 'text', data: { text } }), AT = (qq) => ({ type: 'at', data: { qq: String(qq) } });
const rawMsg = (o = {}) => ({ post_type: 'message', message_type: 'private', self_id: SELF, user_id: OWNER, message_id: 'm1', time: TIME, message: [T('合成消息')], ...o });
const rawNotice = (o = {}) => ({ post_type: 'notice', self_id: SELF, time: TIME, ...o });
const evOf = (raw) => { const r = inbound(raw); assert.equal(r.ok, true); return r.event; };
function mk(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-c234-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'ledger.jsonl');
  const cfg = { ledgerFile, ownerId: OWNER, ...extra };
  const state = { accountId: SELF, client: null };
  return { dir, ledgerFile, cfg, state, onEvent: createQqInboundHandler(cfg, state) };
}
const all = (file) => readEvents(file);
const chainOk = (file) => openLedger({ file }).verifyChain();

test('① message 入站：owner 私聊 / 群内他人 / 白名单私聊 → 合法 utterance；昵称群名片不落账；缺省不接陌生人与群', (t) => {
  {
    const m = mk(t);
    m.onEvent(evOf(rawMsg({ sender: { nickname: '合成昵称甲', card: '合成名片甲' } })));
    const evs = all(m.ledgerFile);
    assert.equal(evs.length, 1);
    const [e] = evs, id = `in:qq:${SELF}:m1`;
    assert.ok(validateEvent(e).ok);
    assert.equal(e.id, id); assert.equal(e.type, 'utterance'); assert.equal(e.action, 'say'); assert.equal(e.turn_id, 'inbound');
    assert.equal(e.body, '合成消息'); assert.equal(e.ts, ISO); assert.equal(e.recorded_at, ISO); assert.equal(e.fidelity, 'original');
    assert.deepEqual(e.refs, []); assert.equal(e.taint, 'untrusted'); assert.deepEqual(e.taint_refs, [`${id}:inbound`]);
    assert.equal(e.inferred, false);
    assert.deepEqual(e.source, { kind: 'owner', person_id: OWNER });
    assert.deepEqual(e.audience, { kind: 'person', id: OWNER });
    for (const tag of ['inbound', 'channel:qq', `account:${SELF}`, 'msg:m1']) assert.ok(e.tags.includes(tag), tag);
    assert.equal(/合成昵称|合成名片|nickname|displayName|"card"/.test(JSON.stringify(e)), false, '不落昵称/群名片');
    const ch = chainOk(m.ledgerFile); assert.equal(ch.ok, true); assert.equal(ch.entries, 1);
  }
  {
    const m = mk(t, { groupAccess: { [GROUP]: 'mention-only' } });
    const base = { message_type: 'group', group_id: GROUP, user_id: OTHER, sender: { nickname: '合成昵称乙', card: '合成名片乙' } };
    m.onEvent(evOf(rawMsg({ ...base, message_id: 'g-record' })));
    let evs = all(m.ledgerFile);
    assert.equal(evs.length, 1);
    assert.equal(evs[0].id, `in:qq:${SELF}:g-record`);
    assert.deepEqual(evs[0].source, { kind: 'other', person_id: OTHER });
    assert.deepEqual(evs[0].audience, { kind: 'group', id: GROUP });
    assert.equal(evs[0].taint, 'untrusted');
    assert.equal(/合成昵称乙|合成名片乙|nickname|"card"/.test(JSON.stringify(evs[0])), false);
    // @ 自己 → inboundflow 判 wake：仍只落账（不叫模型、不回发）
    m.onEvent(evOf(rawMsg({ ...base, message_id: 'g-at', message: [AT(SELF), T(' 在吗')] })));
    evs = all(m.ledgerFile);
    assert.equal(evs.length, 2); assert.equal(evs[1].id, `in:qq:${SELF}:g-at`); assert.equal(evs[1].source.kind, 'other');
  }
  {
    const m = mk(t);
    m.onEvent(evOf(rawMsg({ message_type: 'group', group_id: GROUP, user_id: OTHER, message_id: 'g-ignored' })));
    assert.equal(existsSync(m.ledgerFile), false, '群缺省 ignore 不写');
    const stranger = mk(t);
    stranger.onEvent(evOf(rawMsg({ user_id: OTHER, message_id: 'p-drop' })));
    assert.equal(existsSync(stranger.ledgerFile), false, '缺省不接陌生人私聊（drop 不写）');
    const a = mk(t, { allowedPersons: [OTHER] });
    a.onEvent(evOf(rawMsg({ user_id: OTHER, message_id: 'p-allow', message: [T('白名单私聊')] })));
    const [ea] = all(a.ledgerFile);
    assert.equal(ea.id, `in:qq:${SELF}:p-allow`); assert.deepEqual(ea.source, { kind: 'other', person_id: OTHER });
    assert.deepEqual(ea.audience, { kind: 'person', id: OTHER }); assert.equal(ea.body, '白名单私聊');
    const s = mk(t, { allowStrangerPrivate: true });
    s.onEvent(evOf(rawMsg({ user_id: OTHER, message_id: 'p-open' })));
    assert.equal(all(s.ledgerFile).length, 1); assert.equal(all(s.ledgerFile)[0].source.kind, 'other');
  }
  {
    const m = mk(t, { groupPolicy: { access: 'active', level: 'lively' } });
    const base = { message_type: 'group', group_id: GROUP, user_id: OTHER };
    m.onEvent(evOf(rawMsg({ ...base, message_id: 'a-record' })));
    m.onEvent(evOf(rawMsg({ ...base, message_id: 'a-wake', message: [AT(SELF), T(' 点名')] })));
    const evs = all(m.ledgerFile);
    assert.deepEqual(evs.map((e) => e.id), [`in:qq:${SELF}:a-record`, `in:qq:${SELF}:a-wake`]);
    assert.equal(evs[1].body, ' 点名');
  }
});

test('② notice 入站：合法 notice → see 摘要事件（只落账一次）；未知 notice 忽略不写', (t) => {
  const G = { kind: 'group', id: GROUP }, P = { kind: 'person', id: OTHER };
  const cases = [
    { raw: rawNotice({ notice_type: 'friend_add', user_id: OTHER }), nt: 'friend-add', aud: P, body: `[notice] friend-add scope=private:${OTHER} actor=- target=${OTHER}` },
    { raw: rawNotice({ notice_type: 'group_recall', group_id: GROUP, user_id: OTHER, operator_id: OTHER, message_id: 'r1' }), nt: 'recall', aud: G, body: `[notice] recall scope=group:${GROUP} actor=${OTHER} target=${OTHER}` },
    { raw: rawNotice({ notice_type: 'group_increase', group_id: GROUP, user_id: OTHER, operator_id: OWNER, sub_type: 'approve' }), nt: 'increase', aud: G, body: `[notice] increase scope=group:${GROUP} actor=${OWNER} target=${OTHER}` },
    { raw: rawNotice({ notice_type: 'group_ban', group_id: GROUP, user_id: OTHER, operator_id: OWNER, duration: 60 }), nt: 'ban', aud: G, body: `[notice] ban scope=group:${GROUP} actor=${OWNER} target=${OTHER}` },
  ];
  for (const c of cases) {
    const m = mk(t);
    m.onEvent(evOf(c.raw)); m.onEvent(evOf(c.raw));
    const evs = all(m.ledgerFile);
    assert.equal(evs.length, 1, c.nt);
    const [e] = evs;
    assert.ok(validateEvent(e).ok);
    assert.equal(e.type, 'see'); assert.equal(e.action, 'see'); assert.equal(e.turn_id, 'notice'); assert.equal(e.fidelity, 'summary');
    assert.equal(e.taint, 'untrusted'); assert.deepEqual(e.source, { kind: 'system', person_id: null });
    assert.deepEqual(e.audience, c.aud); assert.equal(e.body, c.body); assert.ok(e.body.length <= 200);
    assert.equal(e.id.startsWith(`notice:qq|${SELF}|${c.nt}|`), true);
    assert.deepEqual(e.taint_refs, [`${e.id}:notice`]);
    for (const tag of ['notice', `notice:${c.nt}`, 'channel:qq', `account:${SELF}`]) assert.ok(e.tags.includes(tag), tag);
    for (const tag of ['inbound', 'utterance']) assert.equal(e.tags.includes(tag), false);
    assert.equal(JSON.stringify(e).includes('"utterance"'), false);
    assert.equal(chainOk(m.ledgerFile).ok, true);
  }
  const unknown = [
    evOf(rawNotice({ notice_type: 'group_essence', group_id: GROUP, user_id: OTHER })),
    { ...evOf(rawNotice({ notice_type: 'group_admin', group_id: GROUP, user_id: OTHER, sub_type: 'set' })), noticeType: 'no-such-notice' },
  ];
  for (const e of unknown) {
    const m = mk(t);
    assert.doesNotThrow(() => m.onEvent(e));
    assert.equal(existsSync(m.ledgerFile), false, '未知 notice 不写');
  }
});

test('③ 幂等：重复投递/新实例/交替实例不重复落账；同 messageId 不同账号按 inboundflow 键各一条', (t) => {
  const m = mk(t), e1 = evOf(rawMsg({ message_id: 'dup-1' }));
  m.onEvent(e1); m.onEvent(e1); m.onEvent(evOf(rawMsg({ message_id: 'dup-1' })));
  assert.equal(all(m.ledgerFile).length, 1);
  // 重启/重载：新 handler 实例从账本已有 id 恢复幂等
  const onB = createQqInboundHandler(m.cfg, { accountId: SELF, client: null });
  assert.doesNotThrow(() => onB(e1));
  onB(evOf(rawMsg({ message_id: 'dup-2' })));
  assert.deepEqual(all(m.ledgerFile).map((x) => x.id), [`in:qq:${SELF}:dup-1`, `in:qq:${SELF}:dup-2`]);
  // 两实例交替：A 的缓存落后于 B 的写入，靠账本 tail 判鲜自动重读，不重复
  assert.doesNotThrow(() => m.onEvent(evOf(rawMsg({ message_id: 'dup-2' }))));
  m.onEvent(evOf(rawMsg({ message_id: 'dup-3' })));
  onB(evOf(rawMsg({ message_id: 'dup-2' }))); onB(evOf(rawMsg({ message_id: 'dup-3' })));
  assert.deepEqual(all(m.ledgerFile).map((x) => x.id), [`in:qq:${SELF}:dup-1`, `in:qq:${SELF}:dup-2`, `in:qq:${SELF}:dup-3`]);
  // notice：同实例重投 + 新实例重投 → 仍 1 条 see
  onB(evOf(rawNotice({ notice_type: 'friend_add', user_id: OTHER })));
  onB(evOf(rawNotice({ notice_type: 'friend_add', user_id: OTHER })));
  assert.equal(all(m.ledgerFile).length, 4);
  const m2 = mk(t), fr = evOf(rawNotice({ notice_type: 'friend_add', user_id: OTHER }));
  m2.onEvent(fr); m2.onEvent(fr);
  assert.equal(all(m2.ledgerFile).length, 1); assert.equal(all(m2.ledgerFile)[0].type, 'see');
  // 同 messageId 不同账号：id 不同 → 各落一条；同账号重投（即使改了文）不写
  const x = mk(t, { allowStrangerPrivate: true });
  x.onEvent(evOf(rawMsg({ self_id: SELF, user_id: OTHER, message_id: 'same-id' })));
  x.onEvent(evOf(rawMsg({ self_id: SELF2, user_id: OTHER, message_id: 'same-id' })));
  x.onEvent(evOf(rawMsg({ self_id: SELF, user_id: OTHER, message_id: 'same-id' })));
  assert.deepEqual(all(x.ledgerFile).map((e) => e.id), [`in:qq:${SELF}:same-id`, `in:qq:${SELF2}:same-id`]);
  x.onEvent(evOf(rawMsg({ self_id: SELF, user_id: OTHER, message_id: 'same-id', message: [T('改了内容的重投')] })));
  assert.equal(all(x.ledgerFile).length, 2); assert.equal(all(x.ledgerFile)[0].body, '合成消息');
  const ch = chainOk(x.ledgerFile); assert.equal(ch.ok, true); assert.equal(ch.entries, 2);
  assert.equal(chainOk(m.ledgerFile).ok, true);
});

test('④ 自回流：isSelf / sender.id===accountId → record-only 落账 source her；不调 client/模型', (t) => {
  const selfRaw = rawMsg({ user_id: SELF, message_id: 'self-a' });
  const cases = [
    ['isSelf=true（adapter：user_id=self_id）', selfRaw, {}],
    ['isSelf=true 且 sender.id 不是账号', rawMsg({ user_id: OTHER, message_id: 'self-b' }), { isSelf: true }],
    ['isSelf=false 但 sender.id===accountId', selfRaw, { isSelf: false }],
  ];
  for (const [label, raw, patch] of cases) {
    const m = mk(t), calls = [];
    m.state.client = { send: () => calls.push('send'), sendEnvelope: () => calls.push('sendEnvelope'), status: () => ({}) };
    const e = { ...evOf(raw), ...patch };
    assert.doesNotThrow(() => m.onEvent(e));
    const evs = all(m.ledgerFile);
    assert.equal(evs.length, 1, label);
    assert.equal(evs[0].type, 'utterance'); assert.equal(evs[0].action, 'say');
    assert.deepEqual(evs[0].source, { kind: 'her', person_id: null }, label);
    assert.equal(evs[0].id, `in:qq:${SELF}:${raw.message_id}`); assert.equal(evs[0].taint, 'untrusted');
    assert.equal(evs[0].audience.kind, 'person');
    assert.deepEqual(calls, [], '不调 client 发送/模型');
    // 既有 inboundflow 判定就是 record-only/her（不自创口径）
    const r = ingestInbound({ msg: e, deps: { channel: 'qq', accountId: SELF, ownerId: OWNER, events: [] } });
    assert.equal(r.action, 'record-only'); assert.equal(r.wake, false); assert.equal(r.record.source.kind, 'her');
  }
});

test('⑤ onEvent 永不抛：坏 event/坏 config/坏账本/不可写路径/append 拒写；好事件之后照常', (t) => {
  const m = mk(t);
  const badEvents = [undefined, null, 0, 'x', true, [], () => {}, {}, { kind: 'meta' }, { kind: 'request' }, { kind: 'message' },
    { kind: 'message', scope: 'bad-scope', accountId: SELF, sender: { id: OWNER } }, { kind: 'notice' },
    Object.defineProperty({ kind: 'message' }, 'scope', { get() { throw new Error('boom'); } }),
    new Proxy({}, { get() { throw new Error('boom'); } })];
  for (const bad of badEvents) assert.doesNotThrow(() => m.onEvent(bad));
  assert.equal(existsSync(m.ledgerFile), false, '坏事件不落账');
  const good = evOf(rawMsg());
  const throwing = {}; Object.defineProperty(throwing, 'ledgerFile', { get() { throw new Error('boom'); } });
  const throwing2 = { ledgerFile: m.ledgerFile }; Object.defineProperty(throwing2, 'ownerId', { get() { throw new Error('boom'); } });
  for (const cfg of [undefined, null, 0, 'x', [], {}, { qq: 'bad' }, { ledgerFile: '' }, { ledgerFile: 123 }, throwing, throwing2, new Proxy({}, { get() { throw new Error('boom'); } })]) {
    const on = createQqInboundHandler(cfg, m.state);
    assert.doesNotThrow(() => on(good));
  }
  assert.equal(existsSync(m.ledgerFile), false, '坏 config 不落账');
  const missing = mk(t, { ledgerFile: join(m.dir, 'no-such-dir', 'events.jsonl') });
  assert.doesNotThrow(() => missing.onEvent(good));
  assert.equal(existsSync(missing.ledgerFile), false, '账本目录不存在 → append 抛被吞，不建文件');
  const asDir = mk(t, { ledgerFile: m.dir });
  assert.doesNotThrow(() => asDir.onEvent(good), 'ledgerFile 指向目录不抛');
  for (const badText of ['{"seq":1,"self_hash":"x"', 'not json at all\n', '{"seq":1}\n']) {
    const b = mk(t); writeFileSync(b.ledgerFile, badText, 'utf8');
    assert.doesNotThrow(() => b.onEvent(good));
    assert.equal(readFileSync(b.ledgerFile, 'utf8'), badText, '坏账本原样不动');
  }
  // 合法首条之后账本末行损坏：新事件 append 被拒（partial），原样保留、不抛
  const p = mk(t); p.onEvent(evOf(rawMsg({ message_id: 'ok-1' })));
  const broken = readFileSync(p.ledgerFile, 'utf8') + '{"id":"half';
  writeFileSync(p.ledgerFile, broken, 'utf8');
  assert.doesNotThrow(() => p.onEvent(evOf(rawMsg({ message_id: 'ok-2' }))));
  assert.equal(readFileSync(p.ledgerFile, 'utf8'), broken);
  assert.doesNotThrow(() => m.onEvent(good));
  assert.equal(all(m.ledgerFile).length, 1, '好事件在坏 input 后照常落账');
});

test('⑥⑦ 接线：apply → FakeWS 推 OneBot 帧 → 账本落账（message/自回流/群 wake/notice），零发送零工具调用；qq 关不建 client', (t) => {
  class FakeWS {
    static inst = [];
    constructor(url) { this.url = url; this.sent = []; this.closed = 0; FakeWS.inst.push(this); }
    send(s) { this.sent.push(s); }
    close() { this.closed += 1; }
    emit(kind, arg) { const h = this['on' + kind]; if (h) h(kind === 'message' ? { data: JSON.stringify(arg) } : undefined); }
  }
  const timers = { setTimeout() { return 1; }, clearTimeout() {} };
  const routes = [], disposers = [], registered = []; let toolExecuted = 0;
  const tools = {
    register(tool) { registered.push({ ...tool, execute: (...a) => { toolExecuted += 1; return tool.execute(...a); } }); return () => {}; },
    guard() { return () => {}; }, restrict() { return () => {}; },
  };
  const ctx = {
    webServer: { register(route) { routes.push(route); return () => {}; } }, tools,
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  FakeWS.inst = [];
  const dir = mkdtempSync(join(tmpdir(), 'perch-c234-host-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = { ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, instanceId: 'c234', ownerId: OWNER,
    groupAccess: { [GROUP]: 'mention-only' }, qq: { enabled: true, wsUrl: 'ws://bridge.test:1', accessToken: 'tok-synthetic', accountId: SELF, WebSocket: FakeWS, timers } };
  assert.doesNotThrow(() => apply(ctx, cfg));
  assert.equal(FakeWS.inst.length, 1, 'enabled → 建了 client');
  const ws = FakeWS.inst[0]; ws.emit('open');
  ws.emit('message', rawMsg({ sender: { nickname: '合成昵称', card: '合成名片' } }));
  ws.emit('message', rawMsg({ message_id: 'wire-self', user_id: SELF }));
  ws.emit('message', rawMsg({ message_type: 'group', group_id: GROUP, user_id: OTHER, message_id: 'wire-g', message: [AT(SELF), T(' 群里点名')] }));
  ws.emit('message', rawNotice({ notice_type: 'friend_add', user_id: OTHER }));
  ws.emit('message', rawNotice({ notice_type: 'group_recall', group_id: GROUP, user_id: OTHER, operator_id: OTHER, message_id: 'wire-r' }));
  ws.emit('message', rawMsg({ message_id: 'wire-stranger', user_id: OTHER }));
  const evs = all(cfg.ledgerFile);
  assert.deepEqual(evs.map((e) => [e.type, e.source.kind, e.action]), [
    ['utterance', 'owner', 'say'], ['utterance', 'her', 'say'], ['utterance', 'other', 'say'], ['see', 'system', 'see'], ['see', 'system', 'see'],
  ]);
  assert.equal(evs[2].audience.kind, 'group'); assert.equal(evs[2].body, ' 群里点名');
  assert.equal(evs[3].body, `[notice] friend-add scope=private:${OTHER} actor=- target=${OTHER}`);
  assert.equal(evs[4].tags.includes('notice:recall'), true);
  assert.equal(ws.sent.length, 0, '不自动回发（QQ 一个帧也没发）');
  assert.equal(toolExecuted, 0, '不触模型/工具');
  // 接线源码证据：createOneBotClient 实参包含 onEvent
  const src = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  assert.match(src, /createOneBotClient\(\{[^}]*\bonEvent\b[^}]*\}\)/);
  assert.ok(registered.length >= 11, '工具已登记但未被调用');
  // 坏帧不炸 client：状态仍可用、之后正常消息继续落账
  for (const bad of ['{bad json', JSON.stringify({ post_type: 'nonsense' }), JSON.stringify({ post_type: 'message' })]) assert.doesNotThrow(() => ws.onmessage({ data: bad }));
  assert.equal(all(cfg.ledgerFile).length, 5, '坏帧不落账也不炸');
  const route = routes.find((r) => r.path === '/perch/api/qq-status');
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(c) { this.body = String(c); } };
  assert.doesNotThrow(() => route.handler({ method: 'GET' }, res));
  const status = JSON.parse(res.body); assert.equal(status.ok, true); assert.equal(status.status.connected, true);
  ws.emit('message', rawMsg({ message_id: 'wire-after-bad' }));
  assert.equal(all(cfg.ledgerFile).length, 6, 'onEvent/坏帧后 client 仍能收消息');
  for (const d of [...disposers].reverse()) { try { d(); } catch { /* 清理不抛 */ } }
  assert.ok(ws.closed >= 1, 'stop 关闭连接');
  // qqConfig 关闭（enabled 非 true / wsUrl 空白）：不建 client、不建账本
  let made = 0;
  class SpyWS { constructor() { made += 1; } close() {} }
  for (const qq of [{ enabled: false, wsUrl: 'ws://bridge.test:1', accountId: SELF, WebSocket: SpyWS, timers }, { enabled: true, wsUrl: '   ', accountId: SELF, WebSocket: SpyWS, timers }]) {
    const ledgerFile = join(dir, `off-${made}.jsonl`);
    const ctx2 = { webServer: { register() { return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } }, effect(fn) { return fn(); } };
    assert.doesNotThrow(() => apply(ctx2, { ledgerFile, ownerId: OWNER, qq }));
    assert.equal(existsSync(ledgerFile), false);
  }
  assert.equal(made, 0, 'qq 关不 new WebSocket');
});

test('⑧ 范围守卫：依赖三字段仍空；outgate 仍由 toolsay 引用（本卡不动外发）', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) assert.deepEqual(pkg[k], {}, k);
  assert.equal(readFileSync(new URL('../../src/toolsay.js', import.meta.url), 'utf8').includes("from './outgate.js'"), true);
});
