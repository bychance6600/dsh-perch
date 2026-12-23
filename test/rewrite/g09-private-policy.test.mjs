// G09：QQ 私聊分类准入（主人/名单熟人姐妹/半熟人/陌生）、姐妹私聊刹车、醒着时段与低频，以及 QQ 自动回复投递账。
// 全部合成假号/假文本/临时账本，不连 QQ、不触模型、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inbound } from '../../src/qqadapter.js';
import {
  ingestInbound, PRIVATE_SISTER_BRAKE_LIMIT, PRIVATE_SISTER_BRAKE_WINDOW_MS,
  PRIVATE_ACQUAINTANCE_COOLDOWN_MS, PRIVATE_ACQUAINTANCE_DAILY_MAX,
} from '../../src/inboundflow.js';
import { readSettings } from '../../src/settingsschema.js';
import { readEvents } from '../../src/snapshot.js';
import { pairDeliveries } from '../../src/deliverysemantics.js';
import { createQqWaker } from '../../src/qqwake.js';
import { autoReplyDeliveryRecorder, createQqInboundHandler } from '../../plugin/index.js';

const SELF = '100000001', OWNER = '900000001', OTHER = '900000002', SIS = '900000003', GROUP = '800000001';
const TIME = 1790000000;
const NOW = '2026-12-16T10:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const T = (text) => ({ type: 'text', data: { text } });
const rawPrivate = (o = {}) => ({ post_type: 'message', message_type: 'private', self_id: SELF, user_id: OTHER, message_id: 'pm-1', time: TIME, message: [T('合成私聊')], ...o });
const rawGroup = (o = {}) => ({ post_type: 'message', message_type: 'group', self_id: SELF, user_id: OTHER, group_id: GROUP, message_id: 'gm-1', time: TIME, message: [T('合成群聊')], ...o });
const evOf = (raw) => { const r = inbound(raw); assert.equal(r.ok, true); return r.event; };
const deps = (o = {}) => ({ events: [], seen: [], accountId: SELF, ownerId: OWNER, now: NOW, ...o });
const tmpDir = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-g09-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

function sisterRoundEvents(peer, rounds, endMs = NOW_MS) {
  const out = [];
  const n = rounds * 2;
  for (let i = 0; i < n; i += 1) {
    const ts = new Date(endMs - (n - i) * 1000).toISOString();
    if (i % 2 === 0) out.push({ type: 'utterance', audience: { kind: 'person', id: peer }, source: { kind: 'other', person_id: peer }, ts });
    else out.push({ type: 'speech-intent', audience: { kind: 'person', id: peer }, source: { kind: 'her', person_id: null }, tags: ['auto-reply'], ts });
  }
  return out;
}
function historyEvent(peer, ms = NOW_MS - 3600000) {
  return { type: 'utterance', audience: { kind: 'person', id: peer }, source: { kind: 'other', person_id: peer }, ts: new Date(ms).toISOString() };
}
function herReply(peer, ms) {
  return { type: 'speech-intent', audience: { kind: 'person', id: peer }, source: { kind: 'her', person_id: null }, tags: ['auto-reply'], ts: new Date(ms).toISOString() };
}

test('G09 私聊准入：主人随时必回；名单熟人/姐妹醒着回、静默只落账；彻底陌生不理；显式开关保留', () => {
  const ownerMsg = evOf(rawPrivate({ user_id: OWNER, message_id: 'o1' }));
  const rOw = ingestInbound({ msg: ownerMsg, deps: deps({ awakeNow: () => false }) });
  assert.equal(rOw.action, 'wake'); assert.equal(rOw.why, 'owner-private'); assert.equal(rOw.wake, true);

  const personMsg = evOf(rawPrivate({ user_id: OTHER, message_id: 'p1' }));
  const rQuiet = ingestInbound({ msg: personMsg, deps: deps({ allowedPersons: [OTHER], awakeNow: () => false }) });
  assert.equal(rQuiet.action, 'record'); assert.equal(rQuiet.wake, false); assert.equal(rQuiet.why, 'quiet-hours'); assert.ok(rQuiet.record);
  const rAwake = ingestInbound({ msg: personMsg, deps: deps({ allowedPersons: [OTHER], awakeNow: () => true }) });
  assert.equal(rAwake.action, 'wake'); assert.equal(rAwake.why, 'person-private');

  const sisMsg = evOf(rawPrivate({ user_id: SIS, message_id: 's1' }));
  const rSisQuiet = ingestInbound({ msg: sisMsg, deps: deps({ sisterIds: [SIS], awakeNow: () => false }) });
  assert.equal(rSisQuiet.action, 'record'); assert.equal(rSisQuiet.why, 'quiet-hours'); assert.equal(rSisQuiet.wake, false);
  const rSis = ingestInbound({ msg: sisMsg, deps: deps({ sisterIds: [SIS], awakeNow: () => true }) });
  assert.equal(rSis.action, 'wake'); assert.equal(rSis.why, 'person-private');

  const strangerMsg = evOf(rawPrivate({ user_id: OTHER, message_id: 'u1' }));
  const rStranger = ingestInbound({ msg: strangerMsg, deps: deps({ awakeNow: () => true }) });
  assert.equal(rStranger.action, 'drop'); assert.equal(rStranger.why, 'not-accepted'); assert.equal(rStranger.wake, false); assert.deepEqual(rStranger.events, []);
  const rOpen = ingestInbound({ msg: strangerMsg, deps: deps({ allowStrangerPrivate: true, awakeNow: () => true }) });
  assert.equal(rOpen.action, 'wake'); assert.equal(rOpen.why, 'person-private');
  assert.equal(readSettings({}).settings.speech.strangerPrivate, false, '设置默认不再自动放行陌生私聊');
});

test('G09 姐妹私聊刹车：连续 5 轮（10 条机器人消息）停自动回；静默 30 分钟窗口重置', () => {
  const msg = evOf(rawPrivate({ user_id: SIS, message_id: 'brake-1' }));
  const base = { sisterIds: [SIS], awakeNow: () => true };
  // 4 轮（8 条）还没到上限 → 放行
  const four = ingestInbound({ msg, deps: deps({ ...base, events: sisterRoundEvents(SIS, 4) }) });
  assert.equal(four.action, 'wake');
  assert.equal(PRIVATE_SISTER_BRAKE_LIMIT, 10);
  // 5 轮（10 条）到上限 → 只落账不叫醒
  const fiveEvents = sisterRoundEvents(SIS, 5);
  const five = ingestInbound({ msg, deps: deps({ ...base, events: fiveEvents }) });
  assert.equal(five.action, 'record'); assert.equal(five.wake, false); assert.equal(five.why, 'ai-chain-limit'); assert.ok(five.record);
  // 超过 30 分钟没新消息 → 链重置，可再回
  const stale = sisterRoundEvents(SIS, 5, NOW_MS - PRIVATE_SISTER_BRAKE_WINDOW_MS - 60000);
  const rStale = ingestInbound({ msg, deps: deps({ ...base, events: stale }) });
  assert.equal(rStale.action, 'wake');
});

test('G09 半熟人：账本有历史但不在名单，只在醒着时段低频回；不主动；静默只落账', () => {
  const msg = evOf(rawPrivate({ user_id: OTHER, message_id: 'h1' }));
  const hist = [historyEvent(OTHER)];
  // 完全没有历史 → 陌生 drop
  assert.equal(ingestInbound({ msg, deps: deps({ awakeNow: () => true }) }).action, 'drop');
  // 醒着、无近期回复 → 低频放行
  const rWake = ingestInbound({ msg, deps: deps({ events: hist, awakeNow: () => true }) });
  assert.equal(rWake.action, 'wake'); assert.equal(rWake.why, 'acquaintance-private');
  // 静默时段 → 只落账
  const rQuiet = ingestInbound({ msg, deps: deps({ events: hist, awakeNow: () => false }) });
  assert.equal(rQuiet.action, 'record'); assert.equal(rQuiet.why, 'quiet-hours'); assert.equal(rQuiet.wake, false);
  // 10 分钟内刚回过 → 只落账
  const cool = ingestInbound({ msg, deps: deps({ events: [...hist, herReply(OTHER, NOW_MS - PRIVATE_ACQUAINTANCE_COOLDOWN_MS + 60000)], awakeNow: () => true }) });
  assert.equal(cool.action, 'record'); assert.equal(cool.why, 'acquaintance-cooldown'); assert.equal(cool.wake, false);
  // 今日已到上限（20 条）→ 只落账
  const dayStart = new Date(NOW_MS); dayStart.setHours(0, 0, 0, 0);
  const many = Array.from({ length: PRIVATE_ACQUAINTANCE_DAILY_MAX }, (_, i) => herReply(OTHER, dayStart.getTime() + 60000 + i * 60000));
  assert.ok(NOW_MS - (dayStart.getTime() + 20 * 60000) > PRIVATE_ACQUAINTANCE_COOLDOWN_MS, '夹具避开 10 分钟冷却');
  const capped = ingestInbound({ msg, deps: deps({ events: [...hist, ...many], awakeNow: () => true }) });
  assert.equal(capped.action, 'record'); assert.equal(capped.why, 'acquaintance-daily-limit'); assert.equal(capped.wake, false);
});

test('G09 群白名单是硬门槛：非白名单群即使主人在群里 @ 她也不回不落账', () => {
  const ownerAt = evOf(rawGroup({ user_id: OWNER, message_id: 'ga-1', message: [{ type: 'at', data: { qq: SELF } }, T('在吗')] }));
  const r = ingestInbound({ msg: ownerAt, deps: deps({ groupPolicy: { access: 'ignore', level: 'balanced' }, groupAccess: {}, roll: 0 }) });
  assert.equal(r.action, 'drop'); assert.equal(r.why, 'not-accepted'); assert.equal(r.wake, false); assert.deepEqual(r.events, []);
});

test('G09 QQ 自动回复写投递账（真实 waker 回调）', async (t) => {
  const dir = tmpDir(t), file = join(dir, 'events.jsonl');
  const sent = [];
  const agent = { status: 'idle', followup() {} };
  const w = createQqWaker({
    config: { ownerId: OWNER },
    now: () => NOW_MS,
    getSessionId: () => 'her-1',
    getAgent: () => agent,
    createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async (payload) => { sent.push(payload); return { status: 'sent' }; },
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW)),
  });
  const rec = { id: 'in:qq:100000001:pm-1', type: 'utterance', action: 'say', body: '你好', source: { kind: 'owner', person_id: OWNER }, audience: { kind: 'person', id: OWNER } };
  await w.wakeFromInbound({ records: [rec], result: { wake: true } });
  await w.onAssistantMessage({ sessionId: 'her-1', body: '我在' });
  await w.onTurnEnd({ sessionId: 'her-1' });
  assert.equal(sent.length, 1);
  const events = readEvents(file);
  const auto = events.filter((e) => Array.isArray(e.tags) && e.tags.includes('auto-reply'));
  assert.deepEqual(auto.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  for (const e of auto) {
    assert.equal(e.turn_id, 'auto-reply');
    assert.deepEqual(e.source, { kind: 'her', person_id: null });
    assert.deepEqual(e.audience, { kind: 'owner', id: null });
    assert.ok(e.id.startsWith('auto-reply:in:qq:100000001:pm-1:'));
  }
  assert.ok(auto[0].id.endsWith(':intent') && auto[1].id.endsWith(':attempt') && auto[2].id.endsWith(':result'));
  assert.equal(auto[2].body, 'outcome:delivered');
  const paired = pairDeliveries(events);
  assert.equal(paired.length, 1); assert.equal(paired[0].outcome, 'delivered');
});

test('G09 QQ 自动回复发送失败也结算 blocked_by_platform，重试各记一对', async (t) => {
  const dir = tmpDir(t), file = join(dir, 'events.jsonl');
  const agent = { status: 'idle', followup() {} };
  const w = createQqWaker({
    config: { ownerId: OWNER },
    now: () => NOW_MS,
    getSessionId: () => 'her-1',
    getAgent: () => agent,
    createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async () => ({ ok: false, why: 'send-failed' }),
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW)),
  });
  const rec = { id: 'in:qq:100000001:pm-2', type: 'utterance', action: 'say', body: '在吗', source: { kind: 'owner', person_id: OWNER }, audience: { kind: 'person', id: OWNER } };
  await w.wakeFromInbound({ records: [rec], result: { wake: true } });
  await w.onAssistantMessage({ sessionId: 'her-1', body: '在' });
  await w.onTurnEnd({ sessionId: 'her-1' });
  const events = readEvents(file);
  const result = events.find((e) => e.type === 'delivery-result' && e.id.startsWith('auto-reply:in:qq:100000001:pm-2:'));
  assert.ok(result);
  assert.equal(result.body, 'outcome:blocked_by_platform');
});

test('G09 自动回复投递账不落未过出站闸的原始秘密', async (t) => {
  const dir = tmpDir(t), file = join(dir, 'events.jsonl');
  const secret = 'sk-' + 'abc123456789';
  const agent = { status: 'idle', followup() {} };
  const w = createQqWaker({
    config: { ownerId: OWNER },
    now: () => NOW_MS,
    getSessionId: () => 'her-1',
    getAgent: () => agent,
    createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async () => ({ ok: false, why: 'outgate-blocked' }),
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW)),
  });
  const rec = { id: 'in:qq:100000001:pm-3', type: 'utterance', action: 'say', body: '在吗', source: { kind: 'owner', person_id: OWNER }, audience: { kind: 'person', id: OWNER } };
  await w.wakeFromInbound({ records: [rec], result: { wake: true } });
  await w.onAssistantMessage({ sessionId: 'her-1', body: `key ${secret}` });
  await w.onTurnEnd({ sessionId: 'her-1' });
  assert.equal(readFileSync(file, 'utf8').includes(secret), false, '账本不落秘密原文');
  const auto = readEvents(file).filter((e) => Array.isArray(e.tags) && e.tags.includes('auto-reply'));
  assert.equal(auto.find((e) => e.type === 'speech-intent').body, '[blocked]');
  assert.equal(auto.find((e) => e.type === 'delivery-result').body, 'outcome:blocked_by_platform');
});

test('G09 plugin 入站接线：默认陌生私聊 drop；姐妹私聊按醒着时段；非白名单群 @ 主人也不落账', (t) => {
  const dir = tmpDir(t);
  const wakes = [];
  const cfg = {
    ledgerFile: join(dir, 'events.jsonl'), ownerId: OWNER,
    settings: { day: { windowStart: '00:00', windowEnd: '23:59' }, speech: { sisterIds: [SIS], groupWhitelist: [], strangerPrivate: false } },
  };
  const state = { accountId: SELF, client: null, awakeNow: () => true, onWake: (info) => wakes.push(info.result && info.result.why) };
  const on = createQqInboundHandler(cfg, state);
  on(evOf(rawPrivate({ user_id: OTHER, message_id: 'plug-stranger' })));
  assert.equal(readEvents(cfg.ledgerFile).length, 0, '默认陌生私聊 drop');
  on(evOf(rawPrivate({ user_id: SIS, message_id: 'plug-sis' })));
  assert.equal(readEvents(cfg.ledgerFile).length, 1);
  assert.deepEqual(wakes, ['person-private']);
  on(evOf(rawGroup({ user_id: OWNER, message_id: 'plug-group', message: [{ type: 'at', data: { qq: SELF } }, T('在吗')] })));
  assert.equal(readEvents(cfg.ledgerFile).length, 1, '非白名单群不落账');
  state.awakeNow = () => false;
  on(evOf(rawPrivate({ user_id: OWNER, message_id: 'plug-owner' })));
  assert.equal(readEvents(cfg.ledgerFile).length, 2, '主人静默时段仍落账并叫醒');
  assert.deepEqual(wakes, ['person-private', 'owner-private']);
});
