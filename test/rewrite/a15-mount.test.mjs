// A15 挂载层行为（wire/a15-mount）：真实 apply 把 createWakeRuntime 挂进 plugin（60s timer + 既有 disposer 清理）。
// 全部合成数据 + 临时账本/房间绑定 + 假宿主 agent；不连 QQ、不触模型、不联网、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { readEvents } from '../../src/snapshot.js';
import { validateEvent } from '../../src/event.js';
import { createRoomStore } from '../../src/roomtx.js';
import { planDay, claimIdOf } from '../../src/schedulehost.js';
import { resolveSchedulePolicy } from '../../src/scheduler.js';
import { TICK_INTERVAL_MS, createFallbackUserMessage } from '../../src/wakeruntime.js';

const off = () => {};
const SID = 'her-s1', INST = 'inst-a15-mount', DATE = '2026-12-20';
const BASE = Date.parse('2026-12-20T00:00:00+08:00'); // 当地 2026-12-20 00:00
const tmpDir = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-a15-mount-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

/** 假宿主 agent：形状同 DSH（idle / followup / whenIdle）。whenIdle 保持未落定，模拟她还在跑。 */
function fakeAgent() {
  const calls = []; let resolveIdle = null;
  const idle = new Promise((r) => { resolveIdle = r; });
  const agent = {
    status: 'idle', calls,
    followup(message) { calls.push(message); agent.status = 'running'; },
    whenIdle() { return idle; },
    settle() { resolveIdle(); },
  };
  return agent;
}

/** 截住全局 setInterval/clearInterval：记录挂载出的 timer（不真的等 60s），并记下 unref/clear 调用。 */
function fakeIntervals(t) {
  const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
  const byId = new Map(); const cleared = []; const unrefed = []; let nextId = 1;
  globalThis.setInterval = (fn, ms) => {
    const id = nextId++; const handle = { id, ms, fn, unref() { unrefed.push(id); return handle; } };
    byId.set(id, handle); return handle;
  };
  globalThis.clearInterval = (handle) => { const id = handle && typeof handle === 'object' ? handle.id : handle; cleared.push(id); byId.delete(id); };
  t.after(() => { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; });
  return { byId, cleared, unrefed, fire() { for (const h of [...byId.values()]) h.fn(); } };
}

/** 真实 apply 挂载。时钟钉在默认策略当天第 0 槽（config.timeZone=Asia/Shanghai → 偏移 480），rooms 绑定她的会话，ctx.get('agents') 给假 agent。 */
async function mount(t, { withFactory = true, factoryOnCtx = false, offline = false } = {}) {
  const clock = fakeIntervals(t);
  const dir = tmpDir(t), file = join(dir, 'events.jsonl');
  const bound = await createRoomStore({ root: dir }).bind('perch-main', SID, 1);
  assert.equal(bound.ok, true, '合成 rooms 绑定成功');
  const agent = fakeAgent();
  const registered = [], disposers = [], agentQueries = [], resolved = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn, name) { const d = fn(); if (typeof d === 'function') disposers.push({ d, name }); return d; },
    get(name) {
      if (name === 'agents') return { get(id) { agentQueries.push(id); return !offline && id === SID ? agent : null; } };
      if (offline && name === 'sessionController') return { commands: { async resolveAgent(sid) { resolved.push(sid); return agent; } } };
      return undefined;
    },
  };
  const cfg = { ledgerFile: file, instanceId: INST, timeZone: 'Asia/Shanghai' };
  const factory = (input) => ({ id: 'msg-1', role: 'user', ...input });
  if (withFactory && !factoryOnCtx) cfg.createUserMessage = factory;
  if (withFactory && factoryOnCtx) ctx.createUserMessage = factory;
  const realNow = Date.now; const slot0 = planDay({ date: DATE, instanceId: INST, policy: resolveSchedulePolicy() }).slots[0];
  const at = BASE + slot0 * 60000;
  Date.now = () => at;
  t.after(() => { Date.now = realNow; });
  apply(ctx, cfg);
  return {
    dir, file, agent, ctx, cfg, clock, registered, disposers, agentQueries, resolved,
    dispose() { for (const { d } of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } },
  };
}

test('A15 挂载行为：真实 apply 建 runtime + 60s unref timer；tick 真走到 followup；dispose 后 timer 清掉不再跑', async (t) => {
  const h = await mount(t);
  assert.equal(h.registered.some((x) => x.name === 'perch_say'), true, 'apply 真挂载（工具面注册过）');
  assert.equal(h.clock.byId.size, 1, 'mount 只挂了一个叫醒 timer');
  const [timer] = [...h.clock.byId.values()];
  assert.equal(timer.ms, TICK_INTERVAL_MS); assert.equal(TICK_INTERVAL_MS, 60000);
  assert.deepEqual(h.clock.unrefed, [timer.id], 'timer 已 unref（不吊住进程退出）');
  assert.equal(h.agent.calls.length, 0, '挂载本身不立即叫醒');
  assert.equal(readEvents(h.file).length, 0, '挂载不写账（启动恢复之外无写入）');

  // 到点：timer 回调 → wake.tick()（真实 runtime：tickWake → 领取落账 → 上下文 → 自己的回合 → followup）
  timer.fn();
  await flush();
  const events = readEvents(h.file);
  assert.deepEqual(events.map((e) => e.type), ['wake-opportunity', 'wake-context-selected'], 'tick 经真实 runtime 走完领取 + 上下文');
  for (const e of events) assert.equal(validateEvent(e).ok, true, `非法事件 ${e.id}`);
  assert.equal(events[0].id, claimIdOf(DATE, 0, INST), '实例号/日期/时区都接到运行时');
  assert.deepEqual(events[0].tags, [`date:${DATE}`, 'slot:0', `instance:${INST}`], 'policy 来自默认设置映射，槽 0 命中');
  assert.ok(h.agentQueries.length >= 1 && h.agentQueries.every((id) => id === SID), 'agent 每次现查 her active session');
  assert.equal(h.agent.calls.length, 1, 'followup 只发一次');
  assert.deepEqual(h.agent.calls[0], { id: 'msg-1', role: 'user', content: [{ type: 'text', text: '这一轮是你自己的。' }], source: { kind: 'perch-wake' } },
    'content 走 ownturn 空候选默认句，消息由注入的 createUserMessage 造');
  assert.equal(events.some((e) => /intention-created|nudge/.test(e.type)), false, '不造话题、不催');

  // dispose：既有 disposer 里 clearInterval + wake.stop()
  h.dispose();
  assert.deepEqual(h.clock.cleared, [timer.id], 'dispose clearInterval 了挂载的 timer');
  assert.equal(h.clock.byId.size, 0, 'dispose 后 timer 不再跑');
  const before = JSON.stringify(readEvents(h.file));
  h.clock.fire();   // 活动 timer 表已空：什么都不会再被调
  timer.fn();       // 就算残留回调被误调：runtime 已 stop → skip disposed，不写账、不 followup
  await flush();
  assert.equal(JSON.stringify(readEvents(h.file)), before, 'dispose 后不再写账');
  assert.equal(h.agent.calls.length, 1, 'dispose 后不再 followup');
});

test('A15 挂载行为：宿主没暴露 createUserMessage（rc.4 真机）→ 走同形冻结兜底消息，tick 照常领取并 followup', async (t) => {
  const h = await mount(t, { withFactory: false });
  const [timer] = [...h.clock.byId.values()];
  assert.equal(timer.ms, TICK_INTERVAL_MS);
  assert.doesNotThrow(() => timer.fn(), 'tick 回调不抛');
  await flush();
  const events = readEvents(h.file);
  assert.deepEqual(events.map((e) => e.type), ['wake-opportunity', 'wake-context-selected'], '兜底工厂下领取/上下文照常落账');
  assert.equal(events.some((e) => /wake-outcome/.test(e.type)), false, '等待 whenIdle 落定前不写 outcome');
  assert.equal(h.agent.calls.length, 1, 'followup 只发一次');
  const msg = h.agent.calls[0];
  assert.equal(msg.role, 'user');
  assert.equal(typeof msg.id, 'string'); assert.ok(msg.id.length >= 16, '兜底消息有唯一 id');
  assert.deepEqual(msg.content, [{ type: 'text', text: '这一轮是你自己的。' }]);
  assert.deepEqual(msg.source, { kind: 'perch-wake' });
  assert.equal(Object.isFrozen(msg) && Object.isFrozen(msg.content) && Object.isFrozen(msg.content[0]) && Object.isFrozen(msg.source), true, '兜底消息深冻结同宿主');
  const m2 = createFallbackUserMessage({ content: [{ type: 'text', text: '二' }], source: { kind: 'perch-wake' } });
  assert.notEqual(m2.id, msg.id, '每次新 id');
  assert.equal(createFallbackUserMessage(null), null);
  h.dispose();
  assert.deepEqual(h.clock.cleared, [timer.id]);
});

test('A15 挂载行为：绑定会话不在线 → 定时叫醒经 sessionController.commands.resolveAgent 恢复后再 followup', async (t) => {
  const h = await mount(t, { offline: true });
  const [timer] = [...h.clock.byId.values()];
  timer.fn();
  await flush();
  assert.ok(h.resolved.length >= 1 && h.resolved.every((id) => id === SID), '在线表查不到时调用宿主 resolveAgent 恢复绑定会话');
  assert.equal(h.agent.calls.length, 1, '恢复后的 agent 照常 followup');
  assert.equal(h.agent.calls[0].source.kind, 'perch-wake');
  h.dispose();
});

test('A15 挂载行为：宿主把 createUserMessage 放在 ctx 上也能拿到（显式注入，不是硬造）', async (t) => {
  const h = await mount(t, { withFactory: true, factoryOnCtx: true });
  const [timer] = [...h.clock.byId.values()];
  timer.fn();
  await flush();
  assert.equal(h.agent.calls.length, 1, 'ctx 注入的消息工厂被 runtime 使用');
  assert.equal(h.agent.calls[0].source.kind, 'perch-wake');
  h.dispose();
  assert.deepEqual(h.clock.cleared, [timer.id]);
});
