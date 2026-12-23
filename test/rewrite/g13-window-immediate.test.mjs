// G13：作息窗口支持跨夜与 start===end 全天；设置改完立即生效（不再“次日生效”）。
// 全部合成数据 + 临时账本，不触模型、不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import {
  resolveSchedulePolicy, scheduleDay, shouldWake,
  scheduleWindowContains, scheduleWindowMinutes, scheduleWindowLastMinute,
} from '../../src/scheduler.js';
import { planDay, tickWake, schedulePolicyFromSettings } from '../../src/schedulehost.js';
import { createWakeRuntime, localDayMinute } from '../../src/wakeruntime.js';

const DATE = '2026-12-20', INST = 'g13-inst', TZ = 480;
const BASE = Date.parse('2026-12-20T00:00:00+08:00');
const at = (min) => BASE + min * 60000;
const P = (over = {}) => resolveSchedulePolicy({ window: { start: 1320, end: 480 }, wakesPerDay: 2, minGapMin: 45, ownerActiveWindowMin: 30, eveningSummary: false, ...over });

test('G13 作息窗口：跨夜 start>end、start===end 全天不再回落默认', () => {
  assert.deepEqual(schedulePolicyFromSettings({ day: { windowStart: '22:00', windowEnd: '08:00' } }).window, { start: 1320, end: 480 });
  assert.deepEqual(schedulePolicyFromSettings({ day: { windowStart: '12:00', windowEnd: '12:00' } }).window, { start: 720, end: 720 });
  assert.deepEqual(schedulePolicyFromSettings({ day: { windowStart: '22:00', windowEnd: '00:00' } }).window, { start: 1320, end: 0 });
  assert.deepEqual(schedulePolicyFromSettings({ day: { windowStart: '00:00', windowEnd: '00:00' } }).window, { start: 0, end: 0 });
  assert.deepEqual(resolveSchedulePolicy({ window: { start: 1320, end: 480 } }).window, { start: 1320, end: 480 });

  // 跨夜包含关系
  const wrap = { start: 1320, end: 480 };
  for (const m of [1320, 1380, 1439, 0, 60, 479]) assert.equal(scheduleWindowContains(wrap, m), true, `wrap ${m}`);
  for (const m of [480, 720, 1319]) assert.equal(scheduleWindowContains(wrap, m), false, `wrap ${m}`);
  assert.equal(scheduleWindowMinutes(wrap), 600);
  assert.equal(scheduleWindowLastMinute(wrap), 479);
  assert.equal(scheduleWindowLastMinute({ start: 1320, end: 0 }), 1439);
  // 相等 = 全天
  const all = { start: 720, end: 720 };
  for (const m of [0, 719, 720, 1439]) assert.equal(scheduleWindowContains(all, m), true, `all ${m}`);
  assert.equal(scheduleWindowMinutes(all), 1440);
  assert.equal(scheduleWindowLastMinute(all), 719);
  assert.equal(scheduleWindowMinutes({ start: 480, end: 1380 }), 900);

  // shouldWake 在跨夜窗口两端都可叫醒，白天外面不叫；全天窗口任何分钟都在窗内
  assert.deepEqual(shouldWake({ minute: 1380, scheduled: true }, { window: wrap, wakesPerDay: 2 }), { ok: true, wake: true, why: 'due' });
  assert.deepEqual(shouldWake({ minute: 60, scheduled: true }, { window: wrap, wakesPerDay: 2 }), { ok: true, wake: true, why: 'due' });
  assert.deepEqual(shouldWake({ minute: 720, scheduled: true }, { window: wrap, wakesPerDay: 2 }), { ok: true, wake: false, why: 'outside-window' });
  assert.deepEqual(shouldWake({ minute: 3, scheduled: true }, { window: all, wakesPerDay: 2 }), { ok: true, wake: true, why: 'due' });
});

test('G13 scheduleDay：跨夜/全天窗口槽位落在窗口内、约束不坏、确定性', () => {
  const wrap = { start: 1320, end: 480 };
  for (const seed of ['s1', 's2', 's3']) {
    const r = scheduleDay({ seed, window: wrap, wakesPerDay: 4, minGapMin: 45 });
    assert.equal(r.ok, true);
    assert.equal(r.slots.length, 4);
    assert.deepEqual(r.slots, [...r.slots].sort((a, b) => a - b), '数值升序');
    for (const m of r.slots) assert.ok(m >= 1320 || m < 480, `${seed}:${m} 在跨夜窗口内`);
    assert.deepEqual(scheduleDay({ seed, window: wrap, wakesPerDay: 4, minGapMin: 45 }), r, '确定性');
  }
  const all = scheduleDay({ seed: 's1', window: { start: 720, end: 720 }, wakesPerDay: 4, minGapMin: 45 });
  assert.equal(all.slots.length, 4);
  for (const m of all.slots) assert.ok(m >= 0 && m < 1440);
});

test('G13 tickWake：跨夜槽位两端都能领取；晚间总结落在跨夜窗口最后一分钟', () => {
  const policy = P({ wakesPerDay: 4, minGapMin: 45 });
  const plan = planDay({ date: DATE, instanceId: INST, policy });
  const night = plan.slots.find((m) => m >= 1320);
  const morning = plan.slots.find((m) => m < 480);
  assert.ok(night !== undefined && morning !== undefined, '跨夜排期应同时含深夜与清晨槽位');
  for (const minute of [night, morning]) {
    const r = tickWake({ date: DATE, minute, nowMs: at(minute), instanceId: INST, events: [], policy });
    assert.equal(r.ok, true);
    assert.equal(r.action, 'claim');
    assert.equal(r.why, 'due');
  }
  const outside = Array.from({ length: 1440 }, (_, i) => i).find((m) => m >= 480 && m < 1320);
  assert.equal(tickWake({ date: DATE, minute: outside, nowMs: at(outside), instanceId: INST, events: [], policy }).why, 'not-scheduled');

  // 找到某个日期排期不含 end-1，验证晚间总结仍在 07:59 触发
  const evenPolicy = P({ wakesPerDay: 1, minGapMin: 720, eveningSummary: true });
  let day = null, planE = null;
  for (let i = 0; i < 60; i += 1) {
    const d = new Date(BASE + i * 86400000).toISOString().slice(0, 10);
    const pl = planDay({ date: d, instanceId: INST, policy: evenPolicy });
    if (!pl.slots.includes(479)) { day = d; planE = pl; break; }
  }
  assert.ok(day !== null && planE !== null);
  const ev = tickWake({ date: day, minute: 479, nowMs: BASE + 479 * 60000, instanceId: INST, events: [], policy: evenPolicy });
  assert.equal(ev.action, 'claim');
  assert.equal(ev.why, 'evening-summary');
});

test('G13 改完立即生效：planDay / tickWake 忽略 changedOn 与 previousPolicy', () => {
  const nowPolicy = P({ window: { start: 480, end: 900 }, wakesPerDay: 1, minGapMin: 45 });
  const oldPolicy = { window: { start: 0, end: 60 }, wakesPerDay: 1, minGapMin: 45, ownerActiveWindowMin: 30, eveningSummary: false };
  const target = planDay({ date: DATE, instanceId: INST, policy: nowPolicy }).slots[0];
  const plan = planDay({ date: DATE, instanceId: INST, policy: nowPolicy, previousPolicy: oldPolicy, changedOn: DATE });
  assert.deepEqual(plan.slots, planDay({ date: DATE, instanceId: INST, policy: nowPolicy }).slots, '当天就用新 policy');
  const r = tickWake({ date: DATE, minute: target, nowMs: at(target), instanceId: INST, events: [], policy: nowPolicy, previousPolicy: oldPolicy, changedOn: DATE });
  assert.equal(r.action, 'claim', '当天新时段到点立即领取，不沿用旧排期');
  assert.equal(r.why, 'due');
});

test('G13 运行中修改作息立即生效：旧窗口外跳过，改 policy 后下一 tick 马上按新窗口叫醒', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-g13-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl'), ledger = openLedger({ file });
  const oldPolicy = P({ window: { start: 0, end: 60 }, wakesPerDay: 2, minGapMin: 45, ownerActiveWindowMin: 30 });
  const newPolicy = P({ window: { start: 480, end: 900 }, wakesPerDay: 2, minGapMin: 45, ownerActiveWindowMin: 30 });
  const target = planDay({ date: DATE, instanceId: INST, policy: newPolicy }).slots[0];
  let currentPolicy = oldPolicy;
  let now = at(target);
  const calls = [];
  const agent = { status: 'idle', followup: (m) => { calls.push(m); agent.status = 'running'; }, whenIdle: () => new Promise(() => {}) };
  const rt = createWakeRuntime({
    now: () => now,
    readEvents: () => readEvents(file),
    append: (e) => ledger.append(e),
    instanceId: INST, tzOffsetMin: TZ,
    policy: () => currentPolicy,
    agent: () => agent,
    createUserMessage: (input) => ({ id: 'um-g13', role: 'user', ...input }),
  });
  const dm = localDayMinute(now, TZ);
  assert.equal(dm.minute, target);
  let r = await rt.tick();
  assert.equal(r.action, 'skip');
  assert.equal(r.why, 'not-scheduled');
  assert.equal(readEvents(file).length, 0);
  // 用户改设置：当前 policy 指向新窗口，同一分钟内下一 tick 立即按新排期领取
  currentPolicy = newPolicy;
  r = await rt.tick();
  assert.equal(r.ok, true);
  assert.equal(r.action, 'followup');
  assert.equal(calls.length, 1);
  const claims = readEvents(file).filter((e) => e.type === 'wake-opportunity');
  assert.equal(claims.length, 1);
  assert.equal(claims[0].ts, new Date(now).toISOString());
  rt.stop();
});
