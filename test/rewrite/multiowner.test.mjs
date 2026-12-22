// 多主人号：解析 / 入站准入 / 回发目标 / 策略与 handler 接线（只用合成 ID、临时账本）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerIdsOf, primaryOwnerIdOf } from '../../src/ownerids.js';
import { ingestInbound } from '../../src/inboundflow.js';
import { qqReplyTargetOf, createQqWaker } from '../../src/qqwake.js';
import { qqInboundPolicy, createQqInboundHandler } from '../../plugin/index.js';
import { inbound } from '../../src/qqadapter.js';
import { readEvents } from '../../src/snapshot.js';

const SELF = '100000001', OWNER = '900000001', OWNER2 = '900000009', OTHER = '900000003';

test('ownerIdsOf：逗号/空白/分号多值、数组/数字、去重保序、坏输入空数组', () => {
  assert.deepEqual(ownerIdsOf('900000001, 900000009'), [OWNER, OWNER2]);
  assert.deepEqual(ownerIdsOf(` ${OWNER}，${OWNER2}；${OWNER} `), [OWNER, OWNER2]);
  assert.deepEqual(ownerIdsOf([OWNER, ' 900000009 ', OWNER]), [OWNER, OWNER2]);
  assert.deepEqual(ownerIdsOf(900000001), [OWNER]);
  assert.deepEqual(ownerIdsOf(''), []);
  assert.deepEqual(ownerIdsOf(null), []);
  assert.deepEqual(ownerIdsOf({ x: 1 }), []);
  assert.equal(primaryOwnerIdOf('900000001, 900000009'), OWNER);
});

test('qqInboundPolicy：多主人号保留完整 ownerIds（显式 qq.ownerId / 设置文件 / ownerIds 优先）', (t) => {
  const p = qqInboundPolicy({ qq: { ownerId: `${OWNER}, ${OWNER2}` }, settings: { speech: { strangerPrivate: false } } });
  assert.equal(p.ownerId, OWNER);
  assert.deepEqual(p.ownerIds, [OWNER, OWNER2]);
  const p2 = qqInboundPolicy({ ownerIds: [OWNER2, OWNER], ownerId: OWNER });
  assert.deepEqual(p2.ownerIds, [OWNER2, OWNER]);
  const root = mkdtempSync(join(tmpdir(), 'perch-own-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const fsImpl = { readFileSync: () => JSON.stringify({ qq: { ownerId: `${OWNER},${OWNER2}` } }) };
  const p3 = qqInboundPolicy({ settingsRoot: root, fsImpl, settings: { speech: { strangerPrivate: false } } });
  assert.deepEqual(p3.ownerIds, [OWNER, OWNER2]);
});

test('ingestInbound：第二个主人号私聊按主人准入（陌生私聊关闭也 wake），来源 owner', () => {
  const msg = { kind: 'message', messageId: 'm1', scope: `private:${OWNER2}`, sender: { id: OWNER2 }, text: '在吗', ts: '2026-12-22T10:00:00.000Z' };
  const deps = { ownerIds: [OWNER, OWNER2], allowStrangerPrivate: false, events: [], accountId: SELF };
  const r = ingestInbound({ msg, deps });
  assert.equal(r.action, 'wake'); assert.equal(r.wake, true); assert.equal(r.why, 'owner-private');
  assert.equal(r.record.source.kind, 'owner'); assert.equal(r.record.source.person_id, OWNER2);
  assert.deepEqual(r.record.audience, { kind: 'person', id: OWNER2 });
  // 只有单个 ownerId 的旧调用方行为不变
  assert.equal(ingestInbound({ msg, deps: { ownerId: OWNER, allowStrangerPrivate: false, events: [] } }).action, 'drop');
  const unknown = ingestInbound({ msg: { ...msg, scope: `private:${OTHER}`, sender: { id: OTHER } }, deps });
  assert.equal(unknown.action, 'drop');
});

test('qqReplyTargetOf / waker：非主号主人私聊回发到实际发消息的号（person:<id>），主号仍走 owner', async () => {
  const cfg = { ownerId: OWNER, ownerIds: [OWNER, OWNER2] };
  const fromSecond = { id: 'in:1', type: 'utterance', action: 'say', body: '你好', source: { kind: 'owner', person_id: OWNER2 }, audience: { kind: 'person', id: OWNER2 } };
  const fromFirst = { id: 'in:2', type: 'utterance', action: 'say', body: '你好', source: { kind: 'owner', person_id: OWNER }, audience: { kind: 'person', id: OWNER } };
  const fromOtherSecond = { id: 'in:3', type: 'utterance', action: 'say', body: '你好', source: { kind: 'other', person_id: OWNER2 }, audience: { kind: 'person', id: OWNER2 } };
  assert.deepEqual(qqReplyTargetOf(fromSecond, cfg), { kind: 'person', id: OWNER2 });
  assert.deepEqual(qqReplyTargetOf(fromFirst, cfg), { kind: 'owner', id: null });
  assert.deepEqual(qqReplyTargetOf(fromOtherSecond, cfg), { kind: 'person', id: OWNER2 });
  assert.deepEqual(qqReplyTargetOf({ ...fromSecond, source: { kind: 'other', person_id: OTHER }, audience: { kind: 'group', id: '800000001' } }, cfg), { kind: 'group', id: '800000001' });

  const sent = [], followups = [];
  const agent = { status: 'idle', followup: (m) => followups.push(m) };
  const w = createQqWaker({
    config: cfg, now: () => 1000, getSessionId: () => 'her-1', getAgent: () => agent,
    createUserMessage: (i) => ({ ...i }), send: async (payload) => { sent.push(payload); return { status: 'sent' }; },
  });
  const r = await w.wakeFromInbound({ records: [fromSecond], result: { wake: true } });
  assert.equal(r.ok, true); assert.deepEqual(r.target, { kind: 'person', id: OWNER2 });
  await w.onAssistantMessage({ sessionId: 'her-1', body: '在的' });
  await w.onTurnEnd({ sessionId: 'her-1' });
  assert.deepEqual(sent[0], { audience: { kind: 'person', id: OWNER2 }, text: '在的' });
});

test('createQqInboundHandler + 多主人号策略：第二主人号私聊落账并触发 onWake', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-own2-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ledgerFile = join(dir, 'ledger.jsonl');
  const woke = [];
  const onEvent = createQqInboundHandler(
    { ledgerFile, qq: { ownerId: `${OWNER}, ${OWNER2}` }, settings: { speech: { strangerPrivate: false } } },
    { accountId: SELF, client: null, onWake: (info) => woke.push(info) },
  );
  const raw = { post_type: 'message', message_type: 'private', self_id: SELF, user_id: Number(OWNER2), message_id: 'second-1', time: 1790000000, message: [{ type: 'text', data: { text: '我用小号找你' } }] };
  const ev = inbound(raw); assert.equal(ev.ok, true);
  onEvent(ev.event);
  const events = readEvents(ledgerFile);
  assert.equal(events.length, 1);
  assert.equal(events[0].source.kind, 'owner'); assert.equal(events[0].source.person_id, OWNER2);
  assert.deepEqual(events[0].audience, { kind: 'person', id: OWNER2 });
  assert.equal(woke.length, 1);
});
