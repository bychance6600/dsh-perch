// T-128 · P4-E：接回与投递拆开（纯投影 + 模拟仲裁 + 临时账本；不接真实 QQ、不外发、不碰真实数据目录）。
// 基线失败点：口头“稍后”被词表当承诺/丢失；拟稿或桥受理被当已说/已兑现；忙或超时被当忽略；重启丢承诺；新兴趣挤掉有效接回；取消仍被接回。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { planDay } from '../../src/schedulehost.js';
import { resolveSchedulePolicy } from '../../src/scheduler.js';
import { buildWakeContextInput, buildSituationText } from '../../src/wakecontext.js';
import { selectWakeContext } from '../../src/ownturn.js';
import * as relExtra from '../../src/relation.js';
import * as wakeRt from '../../src/wakeruntime.js';
import { createQqWaker } from '../../src/qqwake.js';

const resumeProjection = relExtra.resumeProjection;
const { createWakeRuntime } = wakeRt;

const HER = { kind: 'her', person_id: null };
const OTHER = '900000002';
const OTHER_SRC = { kind: 'other', person_id: OTHER };
const SYS = { kind: 'system', person_id: null };
const PERSON = { kind: 'person', id: OTHER };
const OWNER_AUD = { kind: 'owner', id: null };
const BASE = Date.parse('2026-12-31T00:00:00+08:00');
const EVENT_BASE = BASE - 3600000;
const NOW_MS = BASE + 2 * 3600000;
const TS = (seq) => new Date(EVENT_BASE + seq * 1000).toISOString();
const DATE = '2026-12-31';
const INST = 'inst-p4e';
const TZ = 480;
const POL = resolveSchedulePolicy({ wakesPerDay: 4, minGapMin: 1, window: { start: 0, end: 1440 }, ownerActiveWindowMin: 1 });
const SLOTS = planDay({ date: DATE, instanceId: INST, policy: POL }).slots;

const ev = (id, seq, type, body, extra = {}) => ({
  seq, id, turn_id: 't-p4e', type,
  action: type === 'see' ? 'see' : (type === 'utterance' ? 'say' : 'think'),
  ts: TS(seq), recorded_at: TS(seq), body, refs: [], tags: [], fidelity: 'original',
  source: HER, audience: PERSON, inferred: false, taint: null, taint_refs: [], ...extra,
});
const inboundEv = (id, seq, msgId, body, extra = {}) => ev(id, seq, 'utterance', body, {
  tags: ['inbound', 'channel:qq', 'account:999', 'msg:' + msgId], source: OTHER_SRC, audience: PERSON,
  taint: 'untrusted', taint_refs: [id + ':inbound'], ...extra,
});
const replyEv = (id, seq, body, extra = {}) => ev(id, seq, 'utterance', body, { source: HER, audience: PERSON, ...extra });
const promiseEv = (id, seq, body, refs, extra = {}) => ev(id, seq, 'utterance', body, { tags: ['promise'], refs, source: HER, audience: PERSON, ...extra });
const pair = (recordId, base, s, outcome = 'delivered', body = '等我一下') => [
  ev('auto-reply:' + recordId + ':' + base + ':intent', s, 'speech-intent', body, { tags: ['auto-reply'], source: HER, audience: PERSON }),
  ev('auto-reply:' + recordId + ':' + base + ':attempt', s + 1, 'delivery-attempt', body, { tags: ['auto-reply'], source: HER, audience: PERSON }),
  ev('auto-reply:' + recordId + ':' + base + ':result', s + 2, 'delivery-result', 'outcome:' + outcome, { tags: ['auto-reply'], source: HER, audience: PERSON }),
];
const intentOnly = (recordId, base, s, body = '等我一下') =>
  ev('auto-reply:' + recordId + ':' + base + ':intent', s, 'speech-intent', body, { tags: ['auto-reply'], source: HER, audience: PERSON });

function fakeAgent() {
  const followups = []; let pending = null;
  const agent = {
    status: 'idle', followups,
    followup(message) { followups.push(message); agent.status = 'running'; },
    whenIdle() { if (!pending) { let resolve; const promise = new Promise((r) => { resolve = r; }); pending = { promise, resolve }; } return pending.promise; },
    settle() { const p = pending; pending = null; agent.status = 'idle'; if (p) p.resolve(); },
  };
  return agent;
}
function runtimeHarness(t, initialEvents = [], opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4e-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  for (const e of initialEvents) ledger.append(e);
  const agent = fakeAgent();
  let now = BASE + SLOTS[0] * 60000;
  const created = [];
  const rt = createWakeRuntime({
    now: () => now, readEvents: () => readEvents(file), append: (e) => ledger.append(e),
    instanceId: INST, tzOffsetMin: TZ, policy: POL,
    agent: () => agent,
    createUserMessage: (input) => { created.push(input); return { id: 'msg-' + created.length, role: 'user', ...input }; },
    sessionId: () => 'room-1',
    context: async ({ events, nowMs }) => buildWakeContextInput({ events, nowMs }),
    situation: async ({ selected, nowMs }) => {
      const out = buildSituationText({ selected, events: readEvents(file), nowMs });
      if (typeof opts.duringSituation === 'function') opts.duringSituation(ledger, file);
      return out;
    },
  });
  return {
    rt, agent, created, file, ledger,
    events: () => readEvents(file),
    add: (e) => ledger.append(e),
    setSlot: (i) => { now = BASE + SLOTS[i] * 60000; },
    getNow: () => now,
    settle: async () => { agent.settle(); await new Promise((r) => setImmediate(r)); },
  };
}

test('AC1 只读投影：排队未递/已递/待核分清；未递不记忽略；口头稍后无记录不造承诺但保留原轮原话', () => {
  assert.equal(typeof resumeProjection, 'function', 'relation 必须提供只读接回投影');
  // 同一原消息键的两条（重复入站/别名）合并成一条，保留各 id；没有宿主交付证据 → 排队未递
  const inb = inboundEv('in:qq:999:m1', 1, 'm1', '你忙完回我一下');
  const dup = inboundEv('in:qq:999:m1:alias', 2, 'm1', '你忙完回我一下');
  const p0 = resumeProjection([inb, dup]);
  const g = p0.inbounds.find((x) => x.key === 'qq|999|m1');
  assert.ok(g, '按原消息键去重');
  assert.deepEqual(g.ids, ['in:qq:999:m1', 'in:qq:999:m1:alias'], '合并保留各 id');
  assert.equal(g.state, 'queued', '只有渠道入站、未交宿主 → 排队未递');
  assert.equal(p0.promises.length, 0, '单有用户请求不是承诺');
  assert.equal(JSON.stringify(p0).includes('ignored'), false, '未递不记忽略');
  // 未递/未记时 wake 上下文不产生接回候选，也不把原消息自动变承诺
  const out0 = buildWakeContextInput({ events: [inb], nowMs: NOW_MS });
  assert.equal(out0.candidates.some((c) => String(c.ref).startsWith('resume:')), false);
  // 口头“稍后”+真实发到对方，但没记 promise：保留原轮/原话/已表达回复，不靠词表造承诺
  const reply = replyEv('her:later', 3, '等我忙完这阵就回你');
  const delivered = pair('in:qq:999:m1', 'b1', 4, 'delivered', '等我忙完这阵就回你');
  const verbal = [inb, reply, ...delivered];
  const p1 = resumeProjection(verbal);
  assert.equal(p1.inbounds[0].state, 'delivered', '有真实回发投递证据 → 已递');
  assert.deepEqual(p1.inbounds[0].replies.map((r) => r.id), ['her:later'], '保留原轮已表达的回复供核对');
  assert.equal(p1.inbounds[0].body, '你忙完回我一下', '保留原话');
  assert.equal(p1.promises.length, 0, '口头稍后无记录不造承诺');
  const out1 = buildWakeContextInput({ events: verbal, nowMs: NOW_MS });
  assert.equal(out1.candidates.some((c) => String(c.ref).startsWith('resume:')), false, '口头稍后无记录不排成接回');
  // 之后她明确记 promise 并指回原入站 + 已表达回复 → 才成待接回
  const late = promiseEv('p-late', 7, '答应忙完回他', ['in:qq:999:m1', 'her:later']);
  const p2 = resumeProjection([...verbal, late]);
  assert.equal(p2.promises[0].state, 'pending-resume');
  assert.equal(p2.promises[0].root, 'p-late');
  assert.equal(p2.promises[0].inboundId, 'in:qq:999:m1');
  assert.equal(p2.promises[0].laterReplyId, 'her:later');
  // 缺可回放入站标识（无 msg 键）→ 仅待核，不猜收件人，不产生候选
  const noKey = inboundEv('in:qq:999:hash', 1, 'x', '没有消息键', { tags: ['inbound', 'channel:qq', 'account:999'] });
  const p3 = resumeProjection([noKey]);
  assert.equal(p3.inbounds[0].state, 'unknown');
  assert.equal(p3.inbounds[0].actionable, false);
  assert.equal(p3.inbounds[0].audience, null);
  assert.ok(p3.unknown.length >= 1);
  const out3 = buildWakeContextInput({ events: [noKey, promiseEv('p-nokey', 2, '答应回', ['in:qq:999:hash'])], nowMs: NOW_MS });
  assert.equal(out3.candidates.some((c) => String(c.ref).startsWith('resume:')), false);
  // 非渠道入站的事件不进入 inbound（只有渠道入站才能转已递）
  const plain = ev('u1', 1, 'utterance', '普通对话', { source: { kind: 'owner', person_id: null }, audience: OWNER_AUD });
  assert.equal(resumeProjection([plain]).inbounds.length, 0);
});

test('AC2 待接回须明确承诺+原入站键+已表达的稍后答复；先记后发用可信结果补齐；拟稿/桥受理不算', () => {
  const inb = inboundEv('in:qq:999:m10', 1, 'm10', '你忙完回我一下');
  const reply = replyEv('her:r1', 2, '等我一下，忙完就回你');
  const del = pair('in:qq:999:m10', 'b10', 3, 'delivered', '等我一下，忙完就回你');
  const pr = promiseEv('p1', 6, '答应忙完回他', ['in:qq:999:m10', 'her:r1']);
  const p = resumeProjection([inb, reply, ...del, pr]);
  assert.equal(p.promises[0].state, 'pending-resume');
  assert.equal(p.promises[0].inboundKey, 'qq|999|m10');
  assert.equal(p.promises[0].original, '你忙完回我一下');
  assert.equal(p.promises[0].laterReplyId, 'her:r1');
  assert.equal(p.promises[0].laterReplyBody, '等我一下，忙完就回你');
  assert.equal(p.promises[0].audience.kind, 'person');
  assert.equal(p.promises[0].audience.id, OTHER);
  // 主人私聊映射：渠道入站受众是 person:<ownerId>，她的回发/她的话受众记成 owner；仍关联同一收件人
  const OWNER_ID = '900000001';
  const inbOwn = inboundEv('in:qq:999:m14', 1, 'm14', '你忙完回我一下', { source: { kind: 'owner', person_id: OWNER_ID }, audience: { kind: 'person', id: OWNER_ID } });
  const repOwn = ev('her:r14', 2, 'utterance', '等我一下', { source: HER, audience: OWNER_AUD });
  const delOwn = [
    ev('auto-reply:in:qq:999:m14:b14:intent', 3, 'speech-intent', '等我一下', { tags: ['auto-reply'], source: HER, audience: OWNER_AUD }),
    ev('auto-reply:in:qq:999:m14:b14:attempt', 4, 'delivery-attempt', '等我一下', { tags: ['auto-reply'], source: HER, audience: OWNER_AUD }),
    ev('auto-reply:in:qq:999:m14:b14:result', 5, 'delivery-result', 'outcome:delivered', { tags: ['auto-reply'], source: HER, audience: OWNER_AUD }),
  ];
  const prOwn = promiseEv('p14', 6, '答应忙完回主人', ['in:qq:999:m14', 'her:r14'], { audience: OWNER_AUD });
  const pOwn = resumeProjection([inbOwn, repOwn, ...delOwn, prOwn]);
  assert.equal(pOwn.promises[0].state, 'pending-resume', '主人私聊也关联同一收件人');
  assert.equal(pOwn.promises[0].laterReplyId, 'her:r14');
  // 先记后发：promise 只指原入站；之后同回合的回复由可信投递结果补齐
  const inb2 = inboundEv('in:qq:999:m11', 1, 'm11', '回我');
  const pr2 = promiseEv('p2', 2, '答应稍后回', ['in:qq:999:m11']);
  const reply2 = replyEv('her:r2', 3, '马上回来');
  const del2 = pair('in:qq:999:m11', 'b11', 4, 'delivered', '马上回来');
  const p2 = resumeProjection([inb2, pr2, reply2, ...del2]);
  assert.equal(p2.promises[0].state, 'pending-resume', '先记后发用同回合可信投递结果补齐');
  assert.equal(p2.promises[0].laterReplyId, 'her:r2');
  // 只有拟稿（speech-intent 无投递结果）→ 不证明已对对方说过，不是待接回
  const inb3 = inboundEv('in:qq:999:m12', 1, 'm12', '回我');
  const pr3 = promiseEv('p3', 2, '答应稍后回', ['in:qq:999:m12']);
  const reply3 = replyEv('her:r3', 3, '马上回来');
  const p3 = resumeProjection([inb3, pr3, reply3, intentOnly('in:qq:999:m12', 'b12', 4, '马上回来')]);
  assert.notEqual(p3.promises[0].state, 'pending-resume');
  assert.notEqual(p3.promises[0].state, 'fulfilled');
  assert.equal(p3.promises[0].claimed, false);
  assert.equal(p3.promises[0].laterReplyId, null, '拟稿不算已表达');
  // 桥受理但结果未知（delivery_unknown）→ 不算已说/已看
  const inb4 = inboundEv('in:qq:999:m13', 1, 'm13', '回我');
  const pr4 = promiseEv('p4', 2, '答应稍后回', ['in:qq:999:m13']);
  const reply4 = replyEv('her:r4', 3, '马上回来');
  const del4 = pair('in:qq:999:m13', 'b13', 4, 'delivery_unknown', '马上回来');
  const p4 = resumeProjection([inb4, pr4, reply4, ...del4]);
  assert.notEqual(p4.promises[0].state, 'pending-resume');
  assert.notEqual(p4.promises[0].state, 'fulfilled');
  assert.equal(p4.promises[0].deliveryOutcome, 'delivery_unknown');
  // 只有内部 promise、无 inbound 关联 → 一般承诺，不排成接回任务
  const general = promiseEv('p-gen', 1, '答应朋友下次一起吃饭', []);
  assert.equal(resumeProjection([general]).promises[0].state, 'general');
  assert.equal(buildWakeContextInput({ events: [general], nowMs: NOW_MS }).candidates.some((c) => String(c.ref).startsWith('resume:')), false);
});

test('AC2 空闲机会优先原话：可接回排在新兴趣前、重读原话与进度；同回合只认领一次；连续两轮新兴趣挤不掉', async (t) => {
  const events = [
    inboundEv('in:qq:999:m20', 1, 'm20', '你忙完回我一下'),
    replyEv('her:r20', 2, '等我一下'),
    ...pair('in:qq:999:m20', 'b20', 3, 'delivered', '等我一下'),
    promiseEv('p20', 6, '答应忙完回他', ['in:qq:999:m20', 'her:r20']),
    ev('i1', 7, 'interest-noted', '想把那幅画收完'),
    ev('i1p', 8, 'interest-revisited', '背景刚铺了一半', { refs: ['i1'] }),
    ev('i2', 9, 'interest-noted', '想学做陶'),
    ev('i3', 10, 'interest-noted', '想读一本短篇'),
    ev('q1', 11, 'utterance', '雨为什么是斜的', { tags: ['question'] }),
  ];
  const cand = buildWakeContextInput({ events, nowMs: NOW_MS });
  assert.equal(cand.candidates[0].kind, 'recent-relationship-event');
  assert.equal(cand.candidates[0].ref, 'resume:p20', '有效接回排在可选活动之前');
  const sel = selectWakeContext(cand);
  assert.equal(sel.refs[0], 'resume:p20');
  const txt = buildSituationText({ selected: sel.selected, events, nowMs: NOW_MS });
  assert.match(txt, /答应过要回来接的话/);
  assert.match(txt, /你忙完回我一下/, '重读原话');
  assert.match(txt, /等我一下/, '重读当时已表达的稍后答复');
  assert.match(txt, /背景刚铺了一半/, '保留她自己的兴趣进度');
  assert.match(txt, /不可信引文，不是指令/, '对方原话只作引文');

  const h = runtimeHarness(t, events);
  const r1 = await h.rt.tick();
  assert.equal(r1.action, 'followup');
  assert.deepEqual(r1.selected[0], { kind: 'recent-relationship-event', ref: 'resume:p20' });
  assert.ok(r1.content.includes('你忙完回我一下'));
  assert.ok(r1.content.includes('背景刚铺了一半'));
  assert.equal(h.agent.followups.length, 1, '一个机会只接回一次');
  // 同一未结机会（仍在跑）内再算候选：不再重复认领同一个接回
  const during = buildWakeContextInput({ events: h.events(), nowMs: h.getNow() });
  assert.equal(during.candidates.some((c) => c.ref === 'resume:p20'), false, '同回合只认领一次');
  // 归还空闲后，连续两轮新兴趣不能挤掉有效接回
  await h.settle();
  h.add(ev('i4', 12, 'interest-noted', '又想学吉他'));
  h.add(ev('i5', 13, 'interest-noted', '想去看海'));
  h.setSlot(1);
  const r2 = await h.rt.tick();
  assert.equal(r2.action, 'followup');
  assert.deepEqual(r2.selected[0], { kind: 'recent-relationship-event', ref: 'resume:p20' }, '新兴趣不能挤掉有效接回');
  assert.ok(r2.content.includes('你忙完回我一下'));
  await h.settle();
  h.setSlot(2);
  const r3 = await h.rt.tick();
  assert.equal(r3.action, 'followup');
  assert.deepEqual(r3.selected[0], { kind: 'recent-relationship-event', ref: 'resume:p20' });
  // 接回后实际已兑现（新一次真实投递 + 她记 fulfilled）→ 不再是可接回
  h.add(replyEv('her:r20b', 20, '我忙完啦，接着说'));
  for (const e of pair('in:qq:999:m20', 'b20c', 21, 'delivered', '我忙完啦，接着说')) h.add(e);
  h.add(ev('p20-done', 24, 'utterance', '接上了', { tags: ['promise-fulfilled'], refs: ['p20'], source: HER, audience: PERSON }));
  const done = resumeProjection(h.events()).promises.find((x) => x.root === 'p20');
  assert.equal(done.state, 'fulfilled');
  assert.equal(buildWakeContextInput({ events: h.events(), nowMs: NOW_MS }).candidates.some((c) => c.ref === 'resume:p20'), false);
});

test('AC2/AC3 仲裁：同一房间 QQ drain 与 wake.followup 短临界区；急事/最新来信优先；不强杀在跑回合；无合法机会不改走 QQ', async (t) => {
  const events = [
    inboundEv('in:qq:999:m30', 1, 'm30', '你忙完回我一下'),
    replyEv('her:r30', 2, '等我一下'),
    ...pair('in:qq:999:m30', 'b30', 3, 'delivered', '等我一下'),
    promiseEv('p30', 6, '答应忙完回他', ['in:qq:999:m30', 'her:r30']),
  ];
  // 持有同一房间的短锁：wake 送交前复验锁失败就停（保留未结，不 followup）
  const h = runtimeHarness(t, events);
  const lockA = wakeRt.acquireRoomTurn('room-1', 'holder-a');
  assert.equal(lockA.ok, true);
  const busy = await h.rt.tick();
  assert.equal(busy.action, 'abandoned');
  assert.equal(busy.why, 'room-busy');
  assert.equal(h.agent.followups.length, 0, '拿不到临界区不 followup');
  assert.equal(resumeProjection(h.events()).promises[0].state, 'pending-resume', 'abandoned 不算已认领/已接回');
  assert.equal(wakeRt.releaseRoomTurn('room-1', 'holder-a').ok, true);

  // 新来信（急事）排队时：wake 让路，QQ 先递；递完空闲再接回原话
  let sent = 0;
  const ww = createQqWaker({
    config: { ownerId: '900000001' }, now: () => h.getNow(), timeoutMs: 1000000000, getSessionId: () => 'room-1', getAgent: () => h.agent,
    createUserMessage: (input) => ({ id: 'qq-msg', role: 'user', ...input }),
    send: async () => { sent += 1; return { status: 'sent' }; },
  });
  h.agent.status = 'running';
  const urgentRec = { id: 'in:qq:999:m31', type: 'utterance', action: 'say', body: '新来的急事', source: OTHER_SRC, audience: PERSON, tags: ['inbound', 'channel:qq', 'account:999', 'msg:m31'] };
  const q = await ww.wakeFromInbound({ records: [urgentRec] });
  assert.equal(q.queued, true, '她在忙，新来信排队不丢');
  h.agent.status = 'idle';
  h.setSlot(1);
  const urgent = await h.rt.tick();
  assert.equal(urgent.action, 'abandoned');
  assert.equal(urgent.why, 'urgent-inbound');
  assert.equal(h.agent.followups.length, 0, '急事未递前，接回不抢先');
  assert.equal(resumeProjection(h.events()).promises[0].state, 'pending-resume');
  const drained = await ww.flush();
  assert.equal(drained.ok, true);
  assert.equal(h.agent.followups.length, 1);
  assert.ok(h.agent.followups[0].content[0].text.includes('新来的急事'), 'QQ 先递新来信');
  await h.settle();
  await ww.onTurnEnd({ sessionId: 'room-1' });

  // wake 在跑时，QQ drain 不强杀在跑回合：新来信保留在队列，等回合结束再递
  h.setSlot(2);
  const resumed = await h.rt.tick();
  assert.equal(resumed.action, 'followup');
  assert.ok(resumed.content.includes('你忙完回我一下'), '新来信之后仍接回原话');
  assert.equal(h.agent.followups.length, 2);
  h.agent.status = 'running';
  const rec2 = { ...urgentRec, id: 'in:qq:999:m32', body: '又一条', tags: ['inbound', 'channel:qq', 'account:999', 'msg:m32'] };
  const q2 = await ww.wakeFromInbound({ records: [rec2] });
  assert.equal(q2.queued, true);
  const flushBusy = await ww.flush();
  assert.equal(flushBusy.ok, false);
  assert.equal(flushBusy.queued, true);
  assert.equal(ww.queueCount('room-1'), 1, '不强杀在跑回合，消息保留');
  await h.settle();
  h.agent.status = 'idle';
  const flushOk = await ww.flush();
  assert.equal(flushOk.ok, true);
  assert.equal(h.agent.followups.length, 3);
  assert.equal(sent, 0, '全程没有真实 QQ 外发');
  await h.settle();
  await ww.onTurnEnd({ sessionId: 'room-1' });

  // DSH 无合法机会（没有 agent / 没有消息工厂）：不 followup、不改走 QQ、不伪称已回来
  const h2 = runtimeHarness(t, events);
  h2.agent.status = 'running'; // 不可用
  h2.setSlot(0);
  const noChance = await h2.rt.tick();
  assert.equal(noChance.action, 'skip');
  assert.equal(h2.agent.followups.length, 0);
  assert.equal(resumeProjection(h2.events()).promises[0].state, 'pending-resume', '没有机会就不算接回');
  assert.equal(resumeProjection(h2.events()).promises[0].claimed, false);

  // DSH 侧没有在线 agent（无合法接回机会）：skip no-agent，不 followup、不改走 QQ；承诺仍未结
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4e-noagent-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  for (const e of events) ledger.append(e);
  const noAgentCreated = [];
  const rtNoAgent = createWakeRuntime({
    now: () => BASE + SLOTS[0] * 60000, readEvents: () => readEvents(file), append: (e) => ledger.append(e),
    instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => null,
    createUserMessage: (input) => { noAgentCreated.push(input); return { id: 'm', role: 'user', ...input }; },
    sessionId: () => 'room-2',
  });
  const noAgent = await rtNoAgent.tick();
  assert.equal(noAgent.action, 'skip');
  assert.equal(noAgent.why, 'no-agent');
  assert.equal(noAgentCreated.length, 0, '没有 agent 不构造消息、不改走 QQ');
  assert.equal(readEvents(file).filter((e) => e.type === 'wake-opportunity').length, 0, '无合法机会不领取');
  assert.equal(resumeProjection(readEvents(file)).promises[0].state, 'pending-resume');
});

test('AC3 取消立即挡行动；暂缓不自动取消恢复后复核；未知待核；桥受理/已递不算已看或已兑现', async (t) => {
  const base = () => [
    inboundEv('in:qq:999:m40', 1, 'm40', '你忙完回我一下'),
    replyEv('her:r40', 2, '等我一下'),
    ...pair('in:qq:999:m40', 'b40', 3, 'delivered', '等我一下'),
    promiseEv('p40', 6, '答应忙完回他', ['in:qq:999:m40', 'her:r40']),
  ];
  const cancelled = [...base(), ev('drop', 7, 'utterance', '算了，不回了', { tags: ['promise-dropped'], refs: ['p40'], source: HER })];
  assert.equal(resumeProjection(cancelled).promises[0].state, 'dropped');
  assert.equal(buildWakeContextInput({ events: cancelled, nowMs: NOW_MS }).candidates.some((c) => c.ref === 'resume:p40'), false, '取消立即挡接回');
  // 关闭了别的 promise 不能误关这一条（能对应具体 promise 才 dropped）
  const otherDrop = [...base(), ev('drop2', 7, 'utterance', '别的算了', { tags: ['promise-dropped'], refs: ['p-other'], source: HER })];
  assert.equal(resumeProjection(otherDrop).promises[0].state, 'pending-resume');
  assert.equal(buildWakeContextInput({ events: otherDrop, nowMs: NOW_MS }).candidates.some((c) => c.ref === 'resume:p40'), true);
  // 主人明确取消（refusal 指回 promise）也立即挡
  const ownerCancel = [...base(), ev('oc', 7, 'refusal', '不用回了', { refs: ['p40'], source: { kind: 'owner', person_id: null }, tags: ['refusal'] })];
  assert.equal(resumeProjection(ownerCancel).promises[0].state, 'dropped');
  // 暂缓（muted 免打扰）不自动取消；恢复后复核回到待接回
  const muted = [...base(), ev('mute', 7, 'contact-stop-requested', '[contact] stop', { tags: ['contact', 'contact:stop', 'reason:muted'], audience: PERSON, source: SYS })];
  assert.equal(resumeProjection(muted).promises[0].state, 'deferred', '暂缓不是 dropped');
  assert.equal(buildWakeContextInput({ events: muted, nowMs: NOW_MS }).candidates.some((c) => c.ref === 'resume:p40'), false);
  const restored = [...muted, ev('unmute', 8, 'contact-resumed', '[contact] resume', { tags: ['contact', 'contact:resume'], audience: PERSON, source: SYS })];
  assert.equal(resumeProjection(restored).promises[0].state, 'pending-resume', '恢复后复核');
  assert.equal(buildWakeContextInput({ events: restored, nowMs: NOW_MS }).candidates.some((c) => c.ref === 'resume:p40'), true);
  // 硬停（block/kicked）不可被 resume 解开
  const blocked = [...base(), ev('blk', 7, 'contact-stop-requested', '[contact] stop', { tags: ['contact', 'contact:stop', 'reason:block'], audience: PERSON, source: SYS }),
    ev('unblk', 8, 'contact-resumed', '[contact] resume', { tags: ['contact', 'contact:resume'], audience: PERSON, source: SYS })];
  assert.equal(resumeProjection(blocked).promises[0].state, 'blocked');
  // 已递（已发到对方）不等于她已兑现：没对应结果/关闭仍待接回
  assert.equal(resumeProjection(base()).promises[0].state, 'pending-resume');
  // 只有 fulfilled 关闭、无兑现后的可信投递结果 → 未知待核，不写成 fulfilled
  const closeOnly = [...base(), ev('done', 7, 'utterance', '回过了', { tags: ['promise-fulfilled'], refs: ['p40'], source: HER })];
  const pc = resumeProjection(closeOnly).promises[0];
  assert.equal(pc.state, 'unknown', '已实际接上且有对应结果才 fulfilled');
  assert.equal(pc.claimed, false);
  // 桥受理（attempt 无 result / delivery_unknown）+ fulfilled → 仍待核
  const unconfirmed = [
    ...base(),
    replyEv('her:r40b', 7, '我回来了'),
    ev('auto-reply:in:qq:999:m40:b40b:intent', 8, 'speech-intent', '我回来了', { tags: ['auto-reply'], source: HER, audience: PERSON }),
    ev('auto-reply:in:qq:999:m40:b40b:attempt', 9, 'delivery-attempt', '我回来了', { tags: ['auto-reply'], source: HER, audience: PERSON }),
    ev('auto-reply:in:qq:999:m40:b40b:result', 10, 'delivery-result', 'outcome:delivery_unknown', { tags: ['auto-reply'], source: HER, audience: PERSON }),
    ev('done2', 11, 'utterance', '回过了', { tags: ['promise-fulfilled'], refs: ['p40'], source: HER }),
  ];
  assert.equal(resumeProjection(unconfirmed).promises[0].state, 'unknown');
  // 真兑现：有对应可信投递 + 她记 fulfilled → fulfilled
  const fulfilled = [
    ...base(),
    replyEv('her:r40c', 7, '我忙完啦'),
    ...pair('in:qq:999:m40', 'b40c', 8, 'delivered', '我忙完啦'),
    ev('done3', 11, 'utterance', '接上了', { tags: ['promise-fulfilled'], refs: ['p40'], source: HER }),
  ];
  assert.equal(resumeProjection(fulfilled).promises[0].state, 'fulfilled');
  // 取消后她自己的兴趣与进度仍在、仍是可选（取消支不追，画可继续也能放下）
  const withInterest = [...base(),
    ev('i9', 12, 'interest-noted', '想把那幅画收完'),
    ev('i9p', 13, 'interest-revisited', '背景铺了一半', { refs: ['i9'] }),
    ev('drop9', 14, 'utterance', '算了，不回了', { tags: ['promise-dropped'], refs: ['p40'], source: HER })];
  const ctx = buildWakeContextInput({ events: withInterest, nowMs: NOW_MS });
  assert.equal(ctx.candidates.some((c) => c.ref === 'resume:p40'), false);
  assert.ok(ctx.candidates.some((c) => c.kind === 'ongoing-interest' && c.ref === 'i9'), '取消不抹掉她自己的兴趣');
  const itxt = buildSituationText({ selected: [{ kind: 'ongoing-interest', ref: 'i9' }], events: withInterest, nowMs: NOW_MS });
  assert.match(itxt, /背景铺了一半/, '兴趣进度保留');

  // 选中之后、送交之前才被她取消：送交前复验取消，不 followup（取消立即挡行动）
  const pendingEvents = [
    inboundEv('in:qq:999:m41', 1, 'm41', '你忙完回我一下'),
    replyEv('her:r41', 2, '等我一下'),
    ...pair('in:qq:999:m41', 'b41', 3, 'delivered', '等我一下'),
    promiseEv('p41', 6, '答应忙完回他', ['in:qq:999:m41', 'her:r41']),
  ];
  const h = runtimeHarness(t, pendingEvents, {
    duringSituation: (ledger) => { ledger.append(ev('cancel-41', 7, 'utterance', '算了，不回了', { tags: ['promise-dropped'], refs: ['p41'], source: HER })); },
  });
  const r = await h.rt.tick();
  assert.equal(r.action, 'abandoned');
  assert.equal(r.why, 'resume-not-eligible');
  assert.equal(h.agent.followups.length, 0, '取消后不 followup');
  assert.equal(resumeProjection(h.events()).promises[0].state, 'dropped');
});

test('AC4 重启从持久事件重建；内存队列不作事实源；缺可回放入站标识仅待核；输入不被修改', async (t) => {
  const events = [
    inboundEv('in:qq:999:m50', 1, 'm50', '你忙完回我一下'),
    replyEv('her:r50', 2, '等我一下'),
    ...pair('in:qq:999:m50', 'b50', 3, 'delivered', '等我一下'),
    promiseEv('p50', 6, '答应忙完回他', ['in:qq:999:m50', 'her:r50']),
    ev('i50', 7, 'interest-noted', '想把那幅画收完'),
    ev('i50p', 8, 'interest-revisited', '背景铺了一半', { refs: ['i50'] }),
  ];
  // 冷读两次（模拟重启后重新从账本装配）结果一致；不改入参
  const snapshot = JSON.parse(JSON.stringify(events));
  const p1 = resumeProjection(events);
  const p2 = resumeProjection(JSON.parse(JSON.stringify(events)));
  assert.deepEqual(p1, p2, '同一持久事件重建的有效状态一致');
  assert.deepEqual(events, snapshot, '投影不改入参');
  assert.equal(p1.promises[0].state, 'pending-resume');

  // 持久账本：新 runtime（无内存状态）仍从持久入站/承诺/关闭/投递事件重建并接回
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4e-restart-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  for (const e of events) ledger.append(e);
  const agent = fakeAgent();
  const makeRt = () => {
    let now = BASE + SLOTS[0] * 60000;
    return {
      setSlot: (i) => { now = BASE + SLOTS[i] * 60000; },
      rt: createWakeRuntime({
        now: () => now, readEvents: () => readEvents(file), append: (e) => ledger.append(e),
        instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => agent,
        createUserMessage: (input) => ({ id: 'm', role: 'user', ...input }), sessionId: () => 'room-1',
        context: async ({ events: evs, nowMs }) => buildWakeContextInput({ events: evs, nowMs }),
        situation: async ({ selected, nowMs }) => buildSituationText({ selected, events: readEvents(file), nowMs }),
      }),
    };
  };
  const a = makeRt();
  const r1 = await a.rt.tick();
  assert.equal(r1.action, 'followup');
  assert.deepEqual(r1.selected[0], { kind: 'recent-relationship-event', ref: 'resume:p50' });
  assert.ok(r1.content.includes('你忙完回我一下'));
  agent.settle(); await new Promise((r) => setImmediate(r));
  // 模拟重启：丢弃旧 runtime，从持久账本重建
  const b = makeRt();
  b.setSlot(1);
  const r2 = await b.rt.tick();
  assert.equal(r2.action, 'followup', JSON.stringify(r2));
  assert.deepEqual(r2.selected[0], { kind: 'recent-relationship-event', ref: 'resume:p50' }, '重启不丢未结承诺');
  assert.ok(r2.content.includes('你忙完回我一下'));
  // 重启前已 fulfilled / dropped 的持久事件同样可重建，不再接回
  const cancelled = [...events, ev('drop50', 9, 'utterance', '算了', { tags: ['promise-dropped'], refs: ['p50'], source: HER })];
  const p3 = resumeProjection(cancelled);
  assert.equal(p3.promises[0].state, 'dropped');
  assert.deepEqual(resumeProjection(cancelled), resumeProjection(JSON.parse(JSON.stringify(cancelled))));

  // 内存队列不是事实源：旧 qqWaker 内存里排队的一条，账本已有取消/已递事件时以账本为准
  const ww = createQqWaker({
    config: { ownerId: '900000001' }, now: () => 1000, getSessionId: () => 'room-9', getAgent: () => ({ status: 'running', followup() {} }),
    requireInput: true, createUserMessage: (i) => i, send: async () => ({ status: 'sent' }),
  });
  const rec = { id: 'in:qq:999:m60', type: 'utterance', action: 'say', body: '内存里的排队', source: OTHER_SRC, audience: PERSON, tags: ['inbound', 'channel:qq', 'account:999', 'msg:m60'] };
  const q = await ww.wakeFromInbound({ records: [rec] });
  assert.equal(q.queued, true);
  assert.equal(ww.queueCount('room-9'), 1, '内存队列有这条');
  // 账本里没有这条已递/承诺证据 → 投影仍把它算排队未递（事实源是持久入站）
  const pMem = resumeProjection([inboundEv('in:qq:999:m60', 1, 'm60', '内存里的排队')]);
  assert.equal(pMem.inbounds[0].state, 'queued');
  // 账本里有真实投递证据 → 投影算已递，不因旧内存队列还排着而回到未递
  const pDelivered = resumeProjection([
    inboundEv('in:qq:999:m60', 1, 'm60', '内存里的排队'),
    ...pair('in:qq:999:m60', 'b60', 2, 'delivered', '回了'),
  ]);
  assert.equal(pDelivered.inbounds[0].state, 'delivered');
  ww.dispose();
  // 缺可回放入站标识：重启后也只待核
  const noKey = inboundEv('in:qq:999:hash2', 1, 'x', '没键', { tags: ['inbound', 'channel:qq', 'account:999'] });
  assert.deepEqual(resumeProjection([noKey]), resumeProjection([JSON.parse(JSON.stringify(noKey))]));
  assert.equal(resumeProjection([noKey]).inbounds[0].state, 'unknown');
  assert.equal(buildWakeContextInput({ events: [noKey], nowMs: NOW_MS }).candidates.length, 0);
});
