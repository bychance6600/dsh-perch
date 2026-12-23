// A15（A4 宿主侧余项）：真实 settings→调度 policy + 注入式叫醒运行时（领取 → 世界结算 → 复查 → 上下文 → 自己的回合 → followup → whenIdle/5 分钟超时）。
// 全部合成数据 + 临时账本 + 假 agent，不触模型、不联网、不调真实宿主 followup、不改 plugin/index.js。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { makeEvent, validateEvent } from '../../src/event.js';
import { readSettings } from '../../src/settingsschema.js';
import { readSettingsStore, writeSettingsStore } from '../../src/settingsstore.js';
import { DEFAULT_POLICY, resolveSchedulePolicy } from '../../src/scheduler.js';
import { planDay, claimIdOf, schedulePolicyFromSettings, wakeOutcomeEvent, wakeOpportunityEvent, countWakesToday } from '../../src/schedulehost.js';
import {
  createWakeRuntime, localDayMinute, TICK_INTERVAL_MS, WAKE_TIMEOUT_MS, WAKE_SOURCE_KIND,
} from '../../src/wakeruntime.js';

const DATE = '2026-12-20', INST = 'inst-a15', TZ = 480;
const BASE = Date.parse('2026-12-20T00:00:00+08:00'); // 当地 2026-12-20 00:00 = UTC 2026-12-19T16:00
const at = (minute) => BASE + minute * 60000;
const POL = resolveSchedulePolicy();
const PLAN = planDay({ date: DATE, instanceId: INST, policy: POL }).slots;
const SLOT0 = PLAN[0], SLOT1 = PLAN[1], SLOT2 = PLAN[2];
const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const BAD = [null, undefined, 'x', 42, true, [], revoked()];

function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
/** 假宿主 agent：形状同 DSH 0.3.0-rc.4（status / followup / whenIdle）。 */
function fakeAgent() {
  const calls = []; let pending = null;
  const agent = {
    status: 'idle', calls,
    followup(message) { calls.push(message); agent.status = 'running'; },
    whenIdle() { if (!pending) pending = deferred(); return pending.promise; },
    settle() { const p = pending; pending = null; agent.status = 'idle'; if (p) p.resolve(); },
    fail() { const p = pending; pending = null; agent.status = 'idle'; if (p) p.reject(new Error('synthetic')); },
  };
  return agent;
}
const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
const tmpDir = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-a15-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const ownerLine = (tsMs, id = 'owner-1') => makeEvent({
  id, turn_id: 't-owner', type: 'utterance', action: 'say', ts: new Date(tsMs).toISOString(), body: '合成的主人发言', tags: [],
  source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, fidelity: 'original', inferred: false,
}, { now: () => new Date(tsMs) });

function harness(t, extra = {}, agentArg) {
  const dir = tmpDir(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
  const agent = agentArg === undefined ? fakeAgent() : agentArg;
  const created = []; let msgSeq = 0, now = at(SLOT0);
  const deps = {
    now: () => now,
    readEvents: () => readEvents(file),
    append: (e) => ledger.append(e),
    instanceId: INST, tzOffsetMin: TZ, policy: POL,
    agent: () => agent,
    createUserMessage: (input) => { created.push(input); return { id: `msg-${++msgSeq}`, role: 'user', ...input }; },
    ...extra,
  };
  const rt = createWakeRuntime(deps);
  const events = () => readEvents(file);
  return {
    rt, agent, created, events, ledger, file, deps,
    setNow: (v) => { now = v; }, getNow: () => now,
    ofType: (type) => { let out = []; try { out = events().filter((e) => e.type === type); } catch { out = []; } return out; },
    okAll: () => { for (const e of events()) assert.equal(validateEvent(e).ok, true, `非法事件 ${e.id}: ${JSON.stringify(validateEvent(e).problems)}`); },
  };
}

test('A15 设置→调度 policy：只读 day 组；默认/自定义/坏值回落/跨夜与全天窗口保留；不改入参', (t) => {
  assert.deepEqual(schedulePolicyFromSettings({}), resolveSchedulePolicy());
  assert.deepEqual(schedulePolicyFromSettings({}), { window: { start: 480, end: 1380 }, wakesPerDay: 4, minGapMin: 45, ownerActiveWindowMin: 30, eveningSummary: true });
  assert.equal(DEFAULT_POLICY.window.start, 480);
  const day = { windowStart: '06:30', windowEnd: '21:45', wakesPerDay: 2, minGapMin: 30, ownerActiveWindowMin: 15, eveningSummary: false };
  const want = { window: { start: 390, end: 1305 }, wakesPerDay: 2, minGapMin: 30, ownerActiveWindowMin: 15, eveningSummary: false };
  assert.deepEqual(schedulePolicyFromSettings({ day }), want, '原始 day 组');
  const normalized = readSettings({ day }).settings;
  assert.deepEqual(schedulePolicyFromSettings(normalized), want, 'readSettings 归一出参幂等');
  // 真实落盘链路：writeSettingsStore → readSettingsStore().settings → schedulePolicyFromSettings
  const root = tmpDir(t);
  const saved = writeSettingsStore({ root, patch: { 'day.windowStart': '06:30', 'day.windowEnd': '21:45', 'day.wakesPerDay': 2, 'day.minGapMin': 30, 'day.ownerActiveWindowMin': 15, 'day.eveningSummary': false } });
  assert.equal(saved.ok, true);
  const disk = readSettingsStore({ root });
  assert.equal(disk.ok, true);
  assert.deepEqual(schedulePolicyFromSettings(disk.settings), want, '落盘设置读回后映射一致');
  // 没存过 day 的旧 config（只有 speech）→ day 走默认
  const root2 = tmpDir(t);
  assert.equal(writeSettingsStore({ root: root2, patch: { 'speech.acquaintanceEnabled': true } }).ok, true);
  assert.deepEqual(schedulePolicyFromSettings(readSettingsStore({ root: root2 }).settings), resolveSchedulePolicy());
  // world 组同名 windowStart/windowEnd 不参与调度
  assert.deepEqual(schedulePolicyFromSettings({ world: { windowStart: '01:00', windowEnd: '02:00', dailyQuota: 1 } }), resolveSchedulePolicy());
  // 坏 windowStart → readSettings 归一为默认 08:00；windowEnd 22:00 仍合法 → {480,1320}；其余自定义生效
  assert.deepEqual(schedulePolicyFromSettings({ day: { windowStart: 'bad', windowEnd: '22:00', wakesPerDay: 2, minGapMin: 30 } }),
    { window: { start: 480, end: 1320 }, wakesPerDay: 2, minGapMin: 30, ownerActiveWindowMin: 30, eveningSummary: true });
  // G13：end <= start 不再回落默认：22:00–00:00 / 22:00–06:00 跨夜；12:00–12:00 全天
  for (const [a, b, wantWin] of [['22:00', '00:00', { start: 1320, end: 0 }], ['22:00', '06:00', { start: 1320, end: 360 }], ['12:00', '12:00', { start: 720, end: 720 }]]) {
    const p = schedulePolicyFromSettings({ day: { windowStart: a, windowEnd: b, wakesPerDay: 1, minGapMin: 50 } });
    assert.deepEqual(p.window, wantWin, `${a}–${b}`);
    assert.equal(p.wakesPerDay, 1); assert.equal(p.minGapMin, 50);
  }
  // 越界/坏类型整数与布尔 → 各自回落默认（readSettings 归一）
  assert.deepEqual(schedulePolicyFromSettings({ day: { wakesPerDay: 9, minGapMin: 0, ownerActiveWindowMin: 999, eveningSummary: 'yes' } }), resolveSchedulePolicy());
  assert.deepEqual(schedulePolicyFromSettings({ day: { wakesPerDay: 0 } }).wakesPerDay, 0, '0 次合法');
  // 不改入参
  const frozen = Object.freeze({ day: Object.freeze({ ...day }) });
  assert.deepEqual(schedulePolicyFromSettings(frozen), want);
  // 坏入参 → 默认策略，不抛
  for (const bad of BAD) { let p; assert.doesNotThrow(() => { p = schedulePolicyFromSettings(bad); }); assert.deepEqual(p, resolveSchedulePolicy()); }
  // 返回新对象
  const p1 = schedulePolicyFromSettings({});
  p1.window.start = 1; p1.wakesPerDay = 0;
  assert.deepEqual(schedulePolicyFromSettings({}), resolveSchedulePolicy());
});

test('A15 localDayMinute / 常量：时区换算、跨日、边界、坏入参', () => {
  assert.equal(TICK_INTERVAL_MS, 60000); assert.equal(WAKE_TIMEOUT_MS, 300000); assert.equal(WAKE_SOURCE_KIND, 'perch-wake');
  assert.deepEqual(localDayMinute(at(1380), TZ), { date: DATE, minute: 1380 }, '23:00 当地');
  assert.deepEqual(localDayMinute(Date.parse('2026-12-20T16:30:00Z'), TZ), { date: '2026-12-21', minute: 30 }, 'UTC 16:30 → 东八区次日 00:30');
  assert.deepEqual(localDayMinute(Date.parse('2026-12-20T16:00:00Z'), 0), { date: '2026-12-20', minute: 960 });
  assert.deepEqual(localDayMinute(Date.parse('2026-12-20T16:00:00Z'), 330), { date: '2026-12-20', minute: 1290 }, '+05:30');
  assert.deepEqual(localDayMinute(Date.parse('2026-12-21T02:00:00Z'), -300), { date: '2026-12-20', minute: 1260 }, '-05:00');
  for (const bad of [NaN, Infinity, 'x', null, undefined]) assert.equal(localDayMinute(bad, TZ), null);
  for (const tz of [NaN, Infinity, '480', null, undefined, -721, 841]) assert.equal(localDayMinute(at(600), tz), null, String(tz));
  for (const bad of BAD) assert.doesNotThrow(() => localDayMinute(bad, bad));
});

test('A15 d.agent 返回 Promise（会话不在线时自动恢复）→ 解析后照常领取并 followup', async (t) => {
  const agent = fakeAgent();
  const h = harness(t, { agent: async () => { await new Promise((r) => setImmediate(r)); return agent; } });
  const r = await h.rt.tick();
  assert.equal(r.action, 'followup');
  assert.equal(r.ok, true);
  assert.equal(agent.calls.length, 1);
});

test('A15 一次完整叫醒：到点才领；空候选也写合法 wake-context-selected；followup 只发一次；whenIdle 落定写 ok', async (t) => {
  const h = harness(t);
  assert.equal(PLAN.length, 4);
  // 差一分钟 / 非槽分钟 → 不领取、不写、不发
  h.setNow(at(SLOT0 - 1));
  let r = await h.rt.tick();
  assert.equal(r.ok, true); assert.equal(r.action, 'skip'); assert.equal(r.why, 'not-scheduled');
  assert.equal(h.ofType('wake-opportunity').length, 0); assert.equal(h.created.length, 0); assert.equal(h.agent.calls.length, 0);
  // 到点：领取 + 上下文 + followup
  h.setNow(at(SLOT0));
  r = await h.rt.tick();
  assert.equal(r.ok, true); assert.equal(r.action, 'followup'); assert.equal(r.why, undefined);
  assert.equal(r.claimId, claimIdOf(DATE, 0, INST)); assert.equal(r.slotIndex, 0);
  assert.equal(r.content, '这一轮是你自己的。'); assert.deepEqual(r.selected, []); assert.equal(r.roam, null);
  assert.equal(h.created.length, 1); assert.equal(h.agent.calls.length, 1);
  const input = h.created[0];
  assert.deepEqual(Object.keys(input).sort(), ['content', 'source'], '只把 content/source 交给宿主 createUserMessage（id/role 由宿主生）');
  assert.deepEqual(input.content, [{ type: 'text', text: '这一轮是你自己的。' }]);
  assert.deepEqual(input.source, { kind: 'perch-wake' });
  assert.deepEqual(h.agent.calls[0], { id: 'msg-1', role: 'user', ...input });
  assert.deepEqual(h.rt.inFlight(), { claimId: r.claimId, startedAt: at(SLOT0) });
  // 账本：wake-opportunity + wake-context-selected（合法、只追加、不造 intention-created）
  h.okAll();
  const claims = h.ofType('wake-opportunity'), ctxs = h.ofType('wake-context-selected');
  assert.equal(claims.length, 1); assert.equal(claims[0].id, r.claimId);
  assert.deepEqual(claims[0].tags, [`date:${DATE}`, 'slot:0', `instance:${INST}`]);
  assert.equal(ctxs.length, 1); assert.deepEqual(ctxs[0].refs, [r.claimId]); assert.deepEqual(ctxs[0].tags, []);
  assert.equal(ctxs[0].id, `wake-context:${r.claimId}`);
  assert.equal(ctxs[0].body, `wake-context-selected ${r.claimId}`);
  assert.equal(JSON.stringify(h.events()).includes('intention-created'), false);
  assert.equal(h.ofType('wake-outcome').length, 0, 'whenIdle 前没有 outcome');
  const snapshot = JSON.stringify(h.events());
  const claimId0 = r.claimId;
  // 在飞/忙时再 tick：不重复领取、不重复发
  r = await h.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'in-flight');
  assert.equal(h.created.length, 1); assert.equal(h.agent.calls.length, 1);
  assert.equal(JSON.stringify(h.events()), snapshot, 'skip 不写账');
  // whenIdle 落定 → wake-outcome ok（ts 用落定时刻）
  const settledAt = at(SLOT0) + 42000; h.setNow(settledAt);
  h.agent.settle(); await flush();
  h.okAll();
  const oks = h.ofType('wake-outcome');
  assert.equal(oks.length, 1);
  assert.equal(oks[0].id, `${claimId0}:outcome`);
  assert.deepEqual(oks[0].refs, [claimId0]); assert.deepEqual(oks[0].tags, ['outcome:ok']);
  assert.equal(oks[0].body, 'wake-outcome ok'); assert.equal(oks[0].ts, new Date(settledAt).toISOString());
  assert.equal(oks[0].turn_id, 'scheduler'); assert.deepEqual(oks[0].source, { kind: 'system', person_id: null });
  assert.equal(h.rt.inFlight(), null);
  assert.equal(h.created.length, 1, '落定不再发第二条');
  // 同一槽再 tick：已领取
  r = await h.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'already-claimed');
  // 下一槽到点（间隔 ≥ minGapMin，跨过 busy/min-gap）：新一轮照常
  h.setNow(at(SLOT1));
  r = await h.rt.tick();
  assert.equal(r.action, 'followup'); assert.equal(r.slotIndex, 1); assert.equal(r.claimId, claimIdOf(DATE, 1, INST));
  assert.equal(h.created.length, 2); assert.equal(h.agent.calls.length, 2);
  h.okAll();
  assert.equal(countWakesToday(h.events(), { date: DATE, instanceId: INST }), 2);
  h.rt.stop();
});

test('A15 选上下文 / 处境：合法候选进 content；催词被拒时不发 followup、不写 outcome', async (t) => {
  const h = harness(t, {
    context: async () => ({ candidates: [{ kind: 'open-plan', ref: 'p1' }, { kind: 'bad', ref: 'x' }, { kind: 'open-question', ref: 'p2' }], recentSelectedRefs: ['p2'] }),
    situation: async ({ selected, claimId }) => { assert.equal(claimId, claimIdOf(DATE, 0, INST)); return `账上还有一件没做完的事（${selected[0].ref}）。`; },
  });
  const r = await h.rt.tick();
  assert.equal(r.action, 'followup');
  assert.deepEqual(r.selected, [{ kind: 'open-plan', ref: 'p1' }]);
  assert.equal(r.content, '这一轮是你自己的。\n账上还有一件没做完的事（p1）。');
  const ctx = h.ofType('wake-context-selected');
  assert.equal(ctx.length, 1);
  assert.deepEqual(ctx[0].refs, [r.claimId, 'p1'], 'claim 在前、候选 ref 在后（p2 在去重窗口内、bad 类被过滤）');
  assert.deepEqual(ctx[0].tags, ['candidate:open-plan:p1']);
  assert.equal(h.created[0].content[0].text, r.content);
  h.okAll();

  // 处境含催词 → buildOwnTurnContent 拒 → 不发、不写额外 outcome
  const h2 = harness(t, { situation: async () => '你该说话了' });
  const r2 = await h2.rt.tick();
  assert.equal(r2.ok, false); assert.equal(r2.action, 'error'); assert.equal(r2.why, 'nudge-not-allowed');
  assert.equal(h2.created.length, 0); assert.equal(h2.agent.calls.length, 0); assert.equal(h2.rt.inFlight(), null);
  assert.equal(h2.ofType('wake-context-selected').length, 1, '上下文已写（与已领取事实一致）');
  assert.equal(h2.ofType('wake-outcome').length, 0, '未自造 outcome');
  h2.okAll();
  h.rt.stop(); h2.rt.stop();
});

test('A15 不领取：busy / owner-active / no-agent / host-unavailable / 坏账本；复查失败写 abandoned 不发 followup', async (t) => {
  // busy：agent.status running → tickWake busy
  const busyAgent = fakeAgent(); busyAgent.status = 'running';
  const hb = harness(t, {}, busyAgent);
  let r = await hb.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'busy');
  assert.equal(hb.events().length, 0); assert.equal(hb.created.length, 0);

  // owner-active：账本里 5 分钟前有 owner 真人 utterance → 不叫
  const ho = harness(t);
  ho.ledger.append(ownerLine(at(SLOT0) - 5 * 60000));
  r = await ho.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'owner-active');
  assert.equal(ho.ofType('wake-opportunity').length, 0); assert.equal(ho.created.length, 0);
  // 同样的账本，主人发言已过窗口（30 分钟前 → 不等号边界：<30 才拦）→ 到点可领
  const ho2 = harness(t);
  ho2.ledger.append(ownerLine(at(SLOT0) - 30 * 60000));
  r = await ho2.rt.tick();
  assert.equal(r.action, 'followup');
  ho2.rt.stop();

  // no-agent / host-unavailable：不领取、不写
  const hn = harness(t, { agent: () => null });
  r = await hn.rt.tick(); assert.equal(r.action, 'skip'); assert.equal(r.why, 'no-agent'); assert.equal(hn.events().length, 0);
  const hh = harness(t, { createUserMessage: undefined });
  r = await hh.rt.tick(); assert.equal(r.action, 'skip'); assert.equal(r.why, 'host-unavailable'); assert.equal(hh.events().length, 0); assert.equal(hh.agent.calls.length, 0);
  // 缺 agent 回调 / 坏时间
  for (const deps of [{}, { now: () => NaN, readEvents: () => [], append() {}, instanceId: INST, tzOffsetMin: TZ, agent: () => fakeAgent(), createUserMessage: () => ({}) },
    { now: () => 0, readEvents: () => [], append() {}, instanceId: '', tzOffsetMin: TZ, agent: () => fakeAgent(), createUserMessage: () => ({}) },
    { now: () => 0, readEvents: () => [], append() {}, instanceId: INST, tzOffsetMin: 9000, agent: () => fakeAgent(), createUserMessage: () => ({}) }]) {
    const rt = createWakeRuntime(deps); r = await rt.tick(); assert.equal(r.ok, false); assert.equal(r.action, 'skip');
  }
  // 账本读失败 → 不领取
  const hr = harness(t, { readEvents: () => { throw new Error('EIO'); } });
  r = await hr.rt.tick(); assert.equal(r.ok, false); assert.equal(r.why, 'events-unavailable'); assert.equal(hr.created.length, 0);

  // 复查 busy：取世界期间 agent 变忙 → abandoned（已领取算一次，不发 followup）
  let hbusy;
  hbusy = harness(t, { collectWorld: async () => { hbusy.agent.status = 'running'; return null; } });
  r = await hbusy.rt.tick();
  assert.equal(r.ok, true); assert.equal(r.action, 'abandoned'); assert.equal(r.why, 'busy'); assert.equal(r.claimId, claimIdOf(DATE, 0, INST));
  assert.equal(hbusy.created.length, 0); assert.equal(hbusy.agent.calls.length, 0); assert.equal(hbusy.rt.inFlight(), null);
  const outs = hbusy.ofType('wake-outcome');
  assert.equal(outs.length, 1); assert.deepEqual(outs[0].tags, ['outcome:abandoned']); assert.deepEqual(outs[0].refs, [r.claimId]);
  assert.equal(outs[0].ts, new Date(at(SLOT0)).toISOString()); hbusy.okAll();
  // 已 abandoned 的槽不重复领取
  hbusy.agent.status = 'idle';
  r = await hbusy.rt.tick(); assert.equal(r.action, 'skip'); assert.equal(r.why, 'already-claimed');

  // 复查 owner-active：取世界期间主人说话（落账）→ abandoned
  const hown = harness(t, { collectWorld: async () => { hown.ledger.append(ownerLine(at(SLOT0))); return null; } });
  r = await hown.rt.tick();
  assert.equal(r.action, 'abandoned'); assert.equal(r.why, 'owner-active'); assert.equal(hown.created.length, 0);
  assert.deepEqual(hown.ofType('wake-outcome')[0].tags, ['outcome:abandoned']); hown.okAll();
  hown.rt.stop(); hb.rt.stop(); ho.rt.stop(); hn.rt.stop(); hh.rt.stop(); hr.rt.stop(); hbusy.rt.stop();
});

test('A15 5 分钟超时：300000 不算、300001 才记 timeout；只写 timeout 不写 ok；迟到 whenIdle 不再写；忙仍阻塞；下一槽可领', async (t) => {
  const h = harness(t);
  const t0 = at(SLOT0);
  let r = await h.rt.tick();
  assert.equal(r.action, 'followup');
  const claimId = r.claimId;
  // 恰 5 分钟：仍算在飞，无 outcome
  h.setNow(t0 + 300000);
  r = await h.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'in-flight'); assert.equal(r.timeouts, undefined);
  assert.equal(h.ofType('wake-outcome').length, 0); assert.equal(h.rt.inFlight().claimId, claimId);
  // 超过 1ms（当地 10:05 不是排期分钟）：记 timeout；本分钟 tickWake not-scheduled，不领新一轮
  h.setNow(t0 + 300001);
  r = await h.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'not-scheduled'); assert.deepEqual(r.timeouts, [claimId]);
  assert.equal(h.rt.inFlight(), null);
  h.okAll();
  const outs = h.ofType('wake-outcome');
  assert.equal(outs.length, 1); assert.equal(outs[0].id, `${claimId}:outcome`);
  assert.deepEqual(outs[0].tags, ['outcome:timeout']); assert.deepEqual(outs[0].refs, [claimId]);
  assert.equal(outs[0].body, 'wake-outcome timeout'); assert.equal(outs[0].ts, new Date(t0 + 300001).toISOString());
  assert.equal(h.agent.status, 'running', 'runtime 不假装模型已停：agent.status 原样');
  assert.equal(h.created.length, 1, '超时不重发');
  // 迟到 whenIdle：不写 ok，不写第二条 outcome；in-flight 已清
  h.agent.settle(); await flush();
  assert.equal(h.ofType('wake-outcome').length, 1); assert.equal(h.rt.inFlight(), null);
  assert.equal(h.agent.status, 'idle');
  // 超时后轮到下一槽：agent 若又忙（running）→ busy 仍阻塞（不因 timeout 就开新一轮）
  h.setNow(at(SLOT1)); h.agent.status = 'running';
  r = await h.rt.tick(); assert.equal(r.action, 'skip'); assert.equal(r.why, 'busy'); assert.equal(h.created.length, 1);
  // 恢复 idle 后同一槽到点重 tick：新轮照常 followup（tickWake 的 busy 是现读，领取没有因上次 busy 被占掉）
  h.agent.status = 'idle';
  r = await h.rt.tick();
  assert.equal(r.action, 'followup'); assert.equal(r.claimId, claimIdOf(DATE, 1, INST)); assert.equal(r.timeouts, undefined);
  assert.equal(h.created.length, 2); assert.equal(h.ofType('wake-outcome').length, 1, '上一轮 timeout 仍是唯一 outcome');
  // 第二轮同样不落定：到再下一槽（距第二轮 > 5 分钟）→ 本 tick 先记 timeout，再因 agent 仍 running 而 busy skip
  h.agent.status = 'running';
  h.setNow(at(SLOT2));
  r = await h.rt.tick();
  assert.equal(r.action, 'skip'); assert.equal(r.why, 'busy'); assert.deepEqual(r.timeouts, [claimIdOf(DATE, 1, INST)]);
  assert.equal(h.ofType('wake-outcome').length, 2);
  assert.deepEqual(h.ofType('wake-outcome').map((e) => e.tags[0]).sort(), ['outcome:timeout', 'outcome:timeout']);
  h.okAll(); h.rt.stop();
});

test('A15 逛一屏结算：全成功只扣 1 次；partial/失败/额度耗尽/抛错都不阻断叫醒；不改入参', async (t) => {
  const baseState = () => ({ day: DATE, used: 0, riskUntil: 0, riskHalved: false });
  const run = async (world, state0 = baseState(), withState = true) => {
    const saved = []; const frozen = Object.freeze({ ...state0 });
    const extra = {
      collectWorld: async () => world, worldState: async () => frozen, saveWorldState: (s) => { saved.push(s); },
      ...(withState ? {} : { worldState: undefined, saveWorldState: undefined }),
    };
    const h = harness(t, extra);
    const r = await h.rt.tick();
    h.okAll();
    return { r, saved, frozen, h };
  };
  // 全成功 → 扣 1、保存新 state、原 state 不变
  let x = await run({ screenOk: true, partial: false, dailyQuota: 6 });
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam.counted, true); assert.equal(x.r.roam.proceed, true);
  assert.equal(x.r.roam.state.used, 1); assert.equal(x.saved.length, 1); assert.equal(x.saved[0].used, 1);
  assert.equal(x.frozen.used, 0, '不改入参 state'); assert.deepEqual(x.frozen, baseState());
  x.h.rt.stop();
  // partial → 不扣，仍叫醒
  x = await run({ screenOk: true, partial: true, dailyQuota: 6 });
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam.counted, false); assert.equal(x.r.roam.state.used, 0); assert.equal(x.saved[0].used, 0);
  x.h.rt.stop();
  // allOk:false → 不扣
  x = await run({ screenOk: true, allOk: false });
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam.counted, false); assert.equal(x.r.roam.state.used, 0);
  x.h.rt.stop();
  // 采集失败 → 不扣
  x = await run({ screenOk: false });
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam.counted, false); assert.equal(x.r.roam.state.used, 0);
  x.h.rt.stop();
  // 额度耗尽（used=6, quota=6）→ 不再扣，仍 proceed:true 叫醒
  x = await run({ screenOk: true, dailyQuota: 6 }, { ...baseState(), used: 6 });
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam.counted, false); assert.equal(x.r.roam.proceed, true); assert.equal(x.r.roam.state.used, 6);
  x.h.rt.stop();
  // 采集抛错 → world=null → 不结算、不扣、仍叫醒
  {
    const h = harness(t, { collectWorld: async () => { throw new Error('EIO'); }, worldState: async () => baseState(), saveWorldState: () => { throw new Error('should not save'); } });
    const r = await h.rt.tick();
    assert.equal(r.action, 'followup'); assert.equal(r.roam, null); h.okAll(); h.rt.stop();
  }
  // 没注入 worldState/saveWorldState → 不结算，仍叫醒
  x = await run({ screenOk: true, dailyQuota: 6 }, baseState(), false);
  assert.equal(x.r.action, 'followup'); assert.equal(x.r.roam, null); assert.equal(x.saved.length, 0);
  x.h.rt.stop();
});

test('A15 并发/顺序边界：tick 重入 in-progress；stop 后不写 ok 不再 tick；whenIdle reject 不写 outcome；写失败不伪造成功', async (t) => {
  // 重入：collectWorld 挂起期间第二次 tick → in-progress
  {
    const gate = deferred();
    const h = harness(t, { collectWorld: async () => { await gate.promise; return null; } });
    const p1 = h.rt.tick();
    const r2 = await h.rt.tick();
    assert.equal(r2.action, 'skip'); assert.equal(r2.why, 'in-progress');
    gate.resolve();
    const r1 = await p1;
    assert.equal(r1.action, 'followup'); assert.equal(h.created.length, 1);
    h.rt.stop();
  }
  // stop：清 in-flight，迟到的 whenIdle 不写 ok；之后 tick → disposed
  {
    const h = harness(t);
    const r = await h.rt.tick(); assert.equal(r.action, 'followup');
    h.rt.stop();
    assert.equal(h.rt.inFlight(), null);
    h.agent.settle(); await flush();
    assert.equal(h.ofType('wake-outcome').length, 0, 'stop 后不写 ok');
    const r2 = await h.rt.tick(); assert.equal(r2.action, 'skip'); assert.equal(r2.why, 'disposed'); assert.equal(h.created.length, 1);
  }
  // whenIdle reject → 不写 outcome，in-flight 保持到超时或 stop
  {
    const h = harness(t);
    await h.rt.tick();
    h.agent.fail(); await flush();
    assert.equal(h.ofType('wake-outcome').length, 0);
    assert.notEqual(h.rt.inFlight(), null); h.rt.stop();
  }
  // claim 写失败 → error，不发 followup、不写 outcome、不占槽
  {
    const h = harness(t, { append: () => { throw new Error('EIO'); } });
    const r = await h.rt.tick();
    assert.equal(r.ok, false); assert.equal(r.action, 'error'); assert.equal(r.why, 'append-claim');
    assert.equal(h.created.length, 0); assert.equal(h.agent.calls.length, 0); assert.equal(h.rt.inFlight(), null);
  }
  // 先写 claim 后写 context 失败 → error，不 followup；账上只有 claim
  {
    const dir = tmpDir(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file }); let k = 0;
    const rt = createWakeRuntime({ now: () => at(SLOT0), readEvents: () => readEvents(file), append: (e) => { k += 1; if (k === 2) throw new Error('EIO'); return ledger.append(e); },
      instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => fakeAgent(), createUserMessage: () => ({ id: 'm', role: 'user' }) });
    const r = await rt.tick();
    assert.equal(r.ok, false); assert.equal(r.why, 'append-context');
    const evs = readEvents(file);
    assert.equal(evs.filter((e) => e.type === 'wake-opportunity').length, 1);
    assert.equal(evs.filter((e) => e.type === 'wake-context-selected').length, 0);
    assert.equal(evs.filter((e) => e.type === 'wake-outcome').length, 0);
    rt.stop();
  }
  // followup 抛错 → error，不伪造 ok、in-flight 不设
  {
    const h = harness(t); const real = h.agent.followup; h.agent.followup = () => { throw new Error('host down'); };
    const r = await h.rt.tick();
    assert.equal(r.ok, false); assert.equal(r.action, 'error'); assert.equal(r.why, 'followup');
    assert.equal(h.rt.inFlight(), null); assert.equal(h.ofType('wake-outcome').length, 0);
    h.agent.followup = real; h.rt.stop();
  }
  // 已有 outcome 的 claim 不会被再次写：tickWake 的 already-claimed 先行
  {
    const h = harness(t);
    const c = wakeOpportunityEvent({ date: DATE, index: 0, instanceId: INST, ts: at(SLOT0) });
    h.ledger.append(c); h.ledger.append(wakeOutcomeEvent({ claimId: c.id, outcome: 'interrupted', ts: at(SLOT0) }));
    const r = await h.rt.tick();
    assert.equal(r.action, 'skip'); assert.equal(r.why, 'already-claimed'); assert.equal(h.created.length, 0);
  }
  // 竞态 1：finish 写 ok 挂起时（异步 append），并发 tick 不会给同一个 claim 再写 timeout；最终只有 ok
  {
    const dir = tmpDir(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
    const agent = fakeAgent(), gate = deferred(); let now = at(SLOT0), gated = false;
    const rt = createWakeRuntime({ now: () => now, readEvents: () => readEvents(file), append: async (e) => { if (e.type === 'wake-outcome' && e.tags[0] === 'outcome:ok') { gated = true; await gate.promise; } return ledger.append(e); },
      instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => agent, createUserMessage: (i) => ({ id: 'm', role: 'user', ...i }) });
    let r = await rt.tick(); assert.equal(r.action, 'followup');
    agent.settle(); await flush();
    assert.equal(gated, true); assert.equal(rt.inFlight(), null, 'finish 先同步结束在飞状态再写');
    now = at(SLOT0) + 300001;
    r = await rt.tick();
    assert.equal(r.timeouts, undefined, '同一个 claim 不再写 timeout');
    assert.equal(readEvents(file).filter((e) => e.type === 'wake-outcome').length, 0);
    gate.resolve(); await flush();
    const outs = readEvents(file).filter((e) => e.type === 'wake-outcome');
    assert.equal(outs.length, 1); assert.deepEqual(outs[0].tags, ['outcome:ok']);
    rt.stop();
  }
  // 竞态 2：sweep 写 timeout 挂起时（异步 append）whenIdle 落定 → 不写 ok；落账后只有 timeout
  {
    const dir = tmpDir(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
    const agent = fakeAgent(), gate = deferred(); let now = at(SLOT0), gated = false;
    const rt = createWakeRuntime({ now: () => now, readEvents: () => readEvents(file), append: async (e) => { if (e.type === 'wake-outcome' && e.tags[0] === 'outcome:timeout') { gated = true; await gate.promise; } return ledger.append(e); },
      instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => agent, createUserMessage: (i) => ({ id: 'm', role: 'user', ...i }) });
    let r = await rt.tick(); assert.equal(r.action, 'followup');
    now = at(SLOT0) + 300001;
    const pendingTick = rt.tick(); // 进入 sweep：清 inFlight 后挂在 append(timeout)
    await flush();
    assert.equal(gated, true); assert.equal(rt.inFlight(), null);
    agent.settle(); await flush();
    assert.equal(readEvents(file).filter((e) => e.type === 'wake-outcome').length, 0, 'timeout 未落账，也没有补写 ok');
    gate.resolve();
    r = await pendingTick;
    assert.deepEqual(r.timeouts, [claimIdOf(DATE, 0, INST)]);
    const outs = readEvents(file).filter((e) => e.type === 'wake-outcome');
    assert.equal(outs.length, 1); assert.deepEqual(outs[0].tags, ['outcome:timeout']);
    rt.stop();
  }
});

test('NOTES 加固：复查读不到最新账本 → abandoned 不发 followup；取世界期间 agent 掉线 → abandoned', async (t) => {
  // (a) 复查读失败：不能回退到领取前的旧事件继续叫醒
  {
    let calls = 0;
    const h = harness(t, { readEvents: () => { calls += 1; if (calls === 2) throw new Error('EIO'); return readEvents(h.file); } });
    const r = await h.rt.tick();
    assert.equal(r.action, 'abandoned'); assert.equal(r.why, 'events-unavailable');
    assert.equal(h.agent.calls.length, 0, '不向 agent 发 followup'); assert.equal(h.created.length, 0);
    const outs = h.ofType('wake-outcome');
    assert.equal(outs.length, 1); assert.deepEqual(outs[0].tags, ['outcome:abandoned']);
    h.okAll(); h.rt.stop();
  }
  // (b) 取世界期间 agent 掉线/切换：重新取 agentNow 缺失 → 按 busy 走 abandoned
  {
    const h = harness(t);
    let current = h.agent;
    const h2 = harness(t, { agent: () => current, collectWorld: async () => { current = null; return null; } }, h.agent);
    const r = await h2.rt.tick();
    assert.equal(r.action, 'abandoned'); assert.equal(h2.agent.calls.length, 0);
    assert.equal(h2.created.length, 0);
    const outs = h2.ofType('wake-outcome');
    assert.equal(outs.length, 1); assert.deepEqual(outs[0].tags, ['outcome:abandoned']);
    h2.rt.stop(); h.rt.stop();
  }
});

test('NOTES 加固：stop() 发生在异步阶段 → 迟到的 append 不再写账、不发 followup、in-flight 不复活', async (t) => {
  // stop 发生在复查读账本挂起期间：随后不写 context、不发 followup
  {
    let calls = 0; const gate = deferred(); let snapshot = null;
    const h = harness(t, { readEvents: async () => { calls += 1; if (calls === 2) { snapshot = readEvents(h.file); await gate.promise; return snapshot; } return readEvents(h.file); } });
    const p = h.rt.tick();
    await flush();
    assert.equal(calls, 2, '已挂起在复查读账本');
    h.rt.stop();
    gate.resolve();
    const r = await p;
    assert.equal(r.action, 'skip'); assert.equal(r.why, 'disposed');
    assert.equal(h.agent.calls.length, 0);
    assert.equal(h.ofType('wake-opportunity').length, 1);
    assert.equal(h.ofType('wake-context-selected').length, 0, 'stop 后不写 context');
    assert.equal(h.ofType('wake-outcome').length, 0, 'stop 后不写 outcome');
    assert.equal(h.rt.inFlight(), null);
  }
  // stop 发生在上下文挂起期间：不写 wake-context-selected
  {
    const gate = deferred();
    const h = harness(t, { context: async () => { await gate.promise; return {}; } });
    const p = h.rt.tick();
    await flush();
    h.rt.stop();
    gate.resolve();
    const r = await p;
    assert.equal(r.why, 'disposed');
    assert.equal(h.ofType('wake-context-selected').length, 0);
    assert.equal(h.agent.calls.length, 0);
  }
  // 超时 append 挂起期间 stop 且写失败：in-flight 不得复活
  {
    const dir = tmpDir(t), file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
    const agent = fakeAgent(), gate = deferred(); let now = at(SLOT0), gated = false;
    const rt = createWakeRuntime({ now: () => now, readEvents: () => readEvents(file), append: async (e) => { if (e.type === 'wake-outcome' && e.tags[0] === 'outcome:timeout') { gated = true; await gate.promise; throw new Error('EIO'); } return ledger.append(e); },
      instanceId: INST, tzOffsetMin: TZ, policy: POL, agent: () => agent, createUserMessage: (i) => ({ id: 'm', role: 'user', ...i }) });
    let r = await rt.tick(); assert.equal(r.action, 'followup');
    now = at(SLOT0) + 300001;
    const pending = rt.tick();
    await flush();
    assert.equal(gated, true);
    rt.stop();
    gate.resolve();
    r = await pending;
    assert.equal(r.ok, false); assert.equal(r.why, 'append-timeout');
    assert.equal(rt.inFlight(), null, 'stop 之后 append 失败不得把 in-flight 放回来');
  }
});
