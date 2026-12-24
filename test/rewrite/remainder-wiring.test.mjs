// 体检余项接线回归：notice→contactgate 记录落账、晚间总结槽位、换房输入/账本事件、缺设置默认、离线等空闲。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ingestInbound } from '../../src/inboundflow.js';
import { contactRecordsOf, canContact, contactStatus } from '../../src/contactgate.js';
import { tickWake, planDay, wakeSlotId } from '../../src/schedulehost.js';
import { rotationInputsFromRoot, beginRoomRotation, finishRoomRotation, rotationEventsFile } from '../../src/roomwire.js';
import { createRoomStore } from '../../src/roomtx.js';
import { HER_SCOPE } from '../../src/herhome.js';
import { qqInboundPolicy, waitHostReviewIdle, createQqInboundHandler, apply } from '../../plugin/index.js';
import { inbound } from '../../src/qqadapter.js';
import { loadStickerLibrary, saveSticker } from '../../src/stickerstore.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';

const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-rem-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const tsAt = (n) => new Date(Date.UTC(2026, 11, 22, 10, 0, n)).toISOString();
const notice = (over = {}) => ({ kind: 'notice', channel: 'qq', accountId: '1001', ts: tsAt(1), scope: 'group:3003', noticeType: 'ban', actorId: '3003', targetId: '1001', payload: { duration: 60, lift: false }, raw: {}, ...over });

test('notice → contactgate：被禁言写 contact-stop-requested（muted），解禁写 contact-resumed；被踢是硬停 kicked', () => {
  const deps = { events: [], seen: [], accountId: '1001', now: () => new Date(tsAt(1)) };
  const muted = ingestInbound({ msg: notice(), deps });
  assert.equal(muted.action, 'notice');
  assert.equal(muted.contact.kind, 'stop'); assert.equal(muted.contact.reason, 'muted');
  assert.equal(muted.events.length, 2);
  const stopEv = muted.events.find((e) => e.type === 'contact-stop-requested');
  assert.ok(stopEv); assert.ok(stopEv.tags.includes('reason:muted'));
  const recs = contactRecordsOf(muted.events);
  assert.deepEqual(recs.map((r) => [r.kind, r.audience, r.reason]), [['stop', 'group:3003', 'muted']]);
  assert.deepEqual(contactStatus(recs, 'group:3003'), { stopped: true, reason: 'muted' });
  assert.equal(canContact(recs, 'group:3003', { mode: 'proactive' }), false);
  assert.equal(canContact(recs, 'group:3003', { mode: 'passive' }), true);

  const lift = ingestInbound({ msg: notice({ ts: tsAt(2), payload: { duration: 0, lift: true } }), deps });
  assert.equal(lift.contact.kind, 'resume');
  const resumeEv = lift.events.find((e) => e.type === 'contact-resumed');
  assert.ok(resumeEv);
  const all = contactRecordsOf([...muted.events, ...lift.events]);
  assert.deepEqual(contactStatus(all, 'group:3003'), { stopped: false, reason: null });

  const kick = ingestInbound({ msg: notice({ ts: tsAt(3), noticeType: 'decrease', targetId: '2002', payload: { subType: 'kick_me' } }), deps });
  assert.equal(kick.contact.kind, 'stop'); assert.equal(kick.contact.reason, 'kicked');
  const hard = contactRecordsOf([...muted.events, ...lift.events, ...kick.events]);
  assert.equal(canContact(hard, 'group:3003', { mode: 'proactive' }), false);
  // 硬停不会被后续 resume 解开
  assert.equal(contactStatus([...contactRecordsOf(kick.events), { kind: 'resume', audience: 'group:3003', ts: tsAt(9), byOther: true }], 'group:3003').stopped, true);
});

test('eveningSummary 设置生效：开启时窗口最后一分钟给一次晚间总结领取（占额度）；关闭时不领取', () => {
  const date = '2026-12-22', instanceId = 'rem-inst';
  const policy = { window: { start: 480, end: 600 }, wakesPerDay: 1, minGapMin: 45, eveningSummary: true };
  const plan = planDay({ date, instanceId, policy });
  assert.equal(plan.slots.length, 1);
  const minute = 599;
  assert.equal(plan.slots.includes(minute), false, '测试日期排期不含窗口最后一分钟');
  const out = tickWake({ date, minute, nowMs: Date.UTC(2026, 11, 22, 2, 0, 0), instanceId, events: [], policy });
  assert.equal(out.ok, true); assert.equal(out.action, 'claim'); assert.equal(out.why, 'evening-summary');
  assert.equal(out.slotIndex, 1);
  assert.equal(out.claim.id, `wake-opportunity:${date}:1:${instanceId}`);
  assert.equal(tickWake({ date, minute, nowMs: Date.UTC(2026, 11, 22, 2, 0, 0), instanceId, events: [out.claim.event], policy }).why, 'already-claimed');
  const off = tickWake({ date, minute, nowMs: Date.UTC(2026, 11, 22, 2, 0, 0), instanceId, events: [], policy: { ...policy, eveningSummary: false } });
  assert.equal(off.action, 'skip'); assert.equal(off.why, 'not-scheduled');
  assert.equal(tickWake({ date, minute, nowMs: 1, instanceId, events: [], policy: { ...policy, wakesPerDay: 0 } }).why, 'daily-limit');
});

function ev(seq, over = {}) {
  return { seq, id: 'e' + seq, turn_id: 't' + seq, type: 'utterance', action: 'say', ts: `2026-12-22T10:00:0${seq % 10}.000Z`,
    body: '嗯', body_hash: 'sha256:' + String(seq).padStart(64, '0'), refs: [], tags: [], fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, taint: null, taint_refs: [], ...over };
}

test('rotationInputsFromRoot：读上次常驻层/派生笔记/成本/账本承诺与风格；换房事件写入账本', async (t) => {
  const root = tmp(t);
  mkdirSync(join(root, 'ledger'), { recursive: true });
  mkdirSync(join(root, 'rooms'), { recursive: true });
  mkdirSync(join(root, 'derived', 'room-split'), { recursive: true });
  const events = [
    ev(1, { body: '答应过周末去海边', tags: ['promise'] }),
    ev(2, { body: '今天天气不错' }),
    ev(3, { body: '我一般说话短一点' }),
    ev(4, { body: '今晚吃什么', source: { kind: 'owner', person_id: 'u1' } }),
    ev(5, { body: '想吃面' }),
  ];
  const ledgerFile = join(root, 'ledger', 'events.jsonl');
  const led = openLedger({ file: ledgerFile });
  for (const e of events) {
    const { seq, body_hash, ...rest } = e;
    led.append(rest);
  }
  writeFileSync(join(root, 'rooms', 'residents.json'), JSON.stringify({ kept: [
    { id: 'r1', layer: 'relationship', tokens: 12, text: '和主人关系亲近' },
    { id: 'a1', layer: 'anchor', tokens: 10, text: '身份定锚' },
  ] }), 'utf8');
  writeFileSync(join(root, 'derived', 'room-split', 'derived-notes.jsonl'), JSON.stringify({ derived_from: 'e1', extractor_version: 'v1', confidence: 0.7, kind: 'note', text: '旧笔记' }) + '\n', 'utf8');
  writeFileSync(join(root, 'derived', 'room-split', 'costs.jsonl'), JSON.stringify({ kind: 'cost', model: 'm', inputTokens: 1, outputTokens: 1, cacheHitTokens: 0, cost: 0.1, purpose: 'chat' }) + '\n', 'utf8');
  const inp = rotationInputsFromRoot(root, { ledgerFile });
  assert.ok(inp.l0Items.some((x) => x.kind === 'promise' && x.text === '答应过周末去海边'));
  assert.ok(inp.l0Items.some((x) => x.kind === 'relationship' && x.text === '和主人关系亲近'));
  assert.ok(inp.l0Items.some((x) => x.kind === 'style'));
  const dlg = inp.l0Items.find((x) => x.kind === 'dialogue');
  assert.ok(dlg, '生成 dialogue 对话锚点');
  assert.ok(dlg.text.includes('他：今晚吃什么') && dlg.text.includes('你：想吃面'));
  assert.ok(dlg.id && dlg.id.startsWith('dialogue:'));
  assert.ok(inp.residentPool.some((x) => x.id === 'a1' && x.layer === 'anchor'));
  assert.equal(inp.derivedNotes.length, 1); assert.equal(inp.costs.length, 1);

  const store = createRoomStore({ root });
  assert.equal((await store.bind(HER_SCOPE, 'old-r', 1)).ok, true);
  const ctx = beginRoomRotation({ root, rows: store.table(), scope: HER_SCOPE, fromSessionId: 'old-r', toSessionId: 'new-r', epoch: 2, ledgerFile, rotation: { ratio: 0.5, manual: 'owner', l0Items: inp.l0Items, residentPool: inp.residentPool } });
  assert.equal(ctx.ok, true);
  assert.equal(finishRoomRotation(ctx, { ok: true }).success, true);
  const after = readEvents(ledgerFile);
  assert.equal(after.length, events.length + 2, 'started/completed 两阶段写入账本，原事件保留');
  assert.deepEqual(after.slice(-2).map((e) => e.type), ['rotation-started', 'rotation-completed']);
  assert.ok(after.slice(-2).every((e) => e.source.kind === 'system' && e.audience.kind === 'owner'));
  assert.ok(readFileSync(join(root, 'rooms', 'debug', 'new-r.json'), 'utf8').includes('manual-owner'));
  assert.deepEqual(readFileSync(rotationEventsFile(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l).kind), ['rotation-started', 'rotation-completed', 'rotation']);
});

test('缺 config.json 时陌生人私聊保持 fail-closed（不放大权限）；显式 false 仍关', (t) => {
  const root = tmp(t);
  const p1 = qqInboundPolicy({ settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl') });
  assert.equal(p1.allowStrangerPrivate, undefined);
  const root2 = join(root, 'with-file'); mkdirSync(root2, { recursive: true });
  writeFileSync(join(root2, 'config.json'), JSON.stringify({ speech: { strangerPrivate: false } }), 'utf8');
  assert.equal(qqInboundPolicy({ settingsRoot: root2 }).allowStrangerPrivate, false);
});

test('waitHostReviewIdle：会话不在线时经 sessionController.resolveAgent 恢复后再等空闲', async () => {
  let resolved = 0, idle = 0;
  const ctx = { get(k) {
    if (k === 'agents') return { get: () => null };
    if (k === 'sessionController') return { commands: { resolveAgent: async (id) => { resolved += 1; assert.equal(id, 's-off'); return { followup: () => {}, whenIdle: async () => { idle += 1; } }; } } };
    return undefined;
  } };
  const r = await waitHostReviewIdle(ctx, 's-off');
  assert.deepEqual(r, { ok: true });
  assert.equal(resolved, 1); assert.equal(idle, 1);
});

test('入站图片收进表情库（按来源 scope 可见）；已有表情目录挂载时 prune/rebuild 生效', async (t) => {
  const root = tmp(t);
  const ledgerFile = join(root, 'ledger.jsonl');
  const onEvent = createQqInboundHandler({ ledgerFile, settingsRoot: root, ownerId: '1001', fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('synthetic-inbound-image'), headers: { get: () => 'image/png' } }) }, { accountId: '999', client: null });
  const raw = { post_type: 'message', message_type: 'private', self_id: 999, user_id: 1001, message_id: 'img-1', time: 1790000000, message: [{ type: 'image', data: { file: 'a.png', url: 'https://example.invalid/a.png' } }] };
  const ev = inbound(raw); assert.equal(ev.ok, true);
  onEvent(ev.event);
  let lib = [];
  for (let i = 0; i < 100 && lib.length === 0; i += 1) { await new Promise((r) => setImmediate(r)); lib = loadStickerLibrary({ root }); }
  assert.equal(lib.length, 1);
  assert.equal(lib[0].scope, 'private:1001'); assert.equal(lib[0].visibility, 'person:1001'); assert.equal(lib[0].channel, 'qq');
  // 再入站一次同图（同 scope）→ 指纹去重不增条目
  onEvent(ev.event);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(loadStickerLibrary({ root }).length, 1);

  // 旧表情（40 天未动）在挂载时被 prune
  const root2 = tmp(t);
  saveSticker({ root: root2, input: { scope: 'owner', mime: 'image/png', label: 'old', caption: '' }, bytes: Buffer.from('old-sticker'), now: Date.now() - 40 * 24 * 60 * 60 * 1000 });
  assert.equal(loadStickerLibrary({ root: root2 }).length, 1);
  const off = () => {};
  const ctx = { webServer: { register() { return off; } }, tools: { register() { return off; }, guard() { return off; }, restrict() { return off; } }, effect(fn) { return fn(); }, systemPrompt: { section() { return off; }, context() { return off; } } };
  apply(ctx, { settingsRoot: root2, ledgerFile: join(root2, 'ledger', 'events.jsonl'), workspaceRoot: root2, instanceId: 'rem-prune' });
  assert.equal(loadStickerLibrary({ root: root2 }).length, 0);
});
