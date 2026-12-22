// 背景自主看世界 collectWorld（wire/world-runtime·E）：worldauto.js 纯逻辑 + plugin createWakeRuntime 真接线。
// 覆盖：总闸关/时段外/配额满/冷却中 → 不采；成功 items → lookintake see（world/untrusted summary）+ 已见推进；
// 失败/空结果/入账失败 → 不扣配额不写成功；wakeruntime settleWorldScreen 全成功才 +1；apply 挂载后 tick 真走到 collectWorld → see → followup。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { createWorldAutoCollector } from '../../src/worldauto.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { readEvents } from '../../src/snapshot.js';
import { settleWorldScreen, planDay, claimIdOf } from '../../src/schedulehost.js';
import { resolveSchedulePolicy } from '../../src/scheduler.js';
import { createRoomStore } from '../../src/roomtx.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-worldauto-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const DATE = '2026-12-21'; const NOW = Date.UTC(2026, 11, 21, 4, 0, 0);
function save(root, world) { const r = writeSettingsStore({ root, patch: { world } }); assert.equal(r.ok, true, `保存失败 ${r.why}`); }
const ITEMS = [
  { id: 'a', url: 'https://www.bilibili.com/video/a', title: '正常一条', author: 'UP好', durationSec: 120, extra: { views: 5 } },
  { id: 'b', url: 'https://www.bilibili.com/video/b', title: '有屏蔽词', author: 'UP好', durationSec: 120 },
  { id: 'c', url: 'https://www.bilibili.com/video/c', title: '太短', author: 'UP好', durationSec: 30 },
];
const CLAIM = { claimId: 'c1', date: DATE, minute: 600, nowMs: NOW };

test('createWorldAutoCollector：无真实设置/总闸关/时段外/配额满/冷却中 → null 不采集；分钟内左闭右开', async (t) => {
  const d = TMP(t); let calls = 0; const look = async () => { calls += 1; return { ok: true, items: ITEMS }; };
  // 无 settingsRoot：不启用（不联网）
  const none = createWorldAutoCollector({ config: { ledgerFile: join(d, 'e0.jsonl') }, lookMemo: { seen: [] }, look });
  assert.equal(await none(CLAIM), null); assert.equal(calls, 0);
  // 总闸关
  save(d, { worldEnabled: false });
  assert.equal(await createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: join(d, 'e.jsonl') }, lookMemo: { seen: [] }, look })(CLAIM), null);
  assert.equal(calls, 0);
  // 时段：窗口 [CUR-10, CUR+10)（CUR 为 NOW 在本机时区的分钟，和 perchLook 内的窗口复核同口径）
  const CUR = new Date(NOW).getHours() * 60 + new Date(NOW).getMinutes();
  const hhmm = (m) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
  save(d, { worldEnabled: true, dailyQuota: 6, windowStart: hhmm(CUR - 10), windowEnd: hhmm(CUR + 10) });
  let memo = { seen: [] }; let c = createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: join(d, 'e.jsonl') }, lookMemo: memo, look });
  assert.equal(await c({ ...CLAIM, minute: CUR - 11 }), null); assert.equal(calls, 0);
  assert.equal(await c({ ...CLAIM, minute: CUR + 10 }), null); assert.equal(calls, 0, '窗口结束是右开，不在窗口内');
  let r = await c({ ...CLAIM, minute: CUR }); assert.equal(r.screenOk, true); assert.equal(calls, 1);
  r = await c({ ...CLAIM, minute: CUR - 10 }); assert.equal(calls, 3, '首选源没有新条目，再试另一源'); assert.equal(r.screenOk, false, 'a/b 都已见、c 太短被滤 → 空结果不写成功');
  calls = 0; // 后面只数 gate 期间有没有新增采集
  // 每次换一份 memo 都要重新造 collector（collector 捕获构造时的 lookMemo 对象）
  const fresh = (m) => createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: join(d, 'e.jsonl') }, lookMemo: m, look });
  // 配额 0 / 已用满 / 冷却中 → null
  save(d, { worldEnabled: true, dailyQuota: 0, windowStart: '00:00', windowEnd: '00:00' });
  assert.equal(await fresh({ seen: [] })(CLAIM), null); assert.equal(calls, 0, 'quota=0 不采');
  save(d, { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' });
  assert.equal(await fresh({ state: { day: DATE, used: 6, riskUntil: 0, riskHalved: false }, seen: [] })(CLAIM), null); assert.equal(calls, 0, '已用满不采');
  assert.equal(await fresh({ state: { day: DATE, used: 0, riskUntil: NOW + 1000, riskHalved: true }, seen: [] })(CLAIM), null); assert.equal(calls, 0, '冷却中不采');
  const cReset = fresh({ state: { day: '2026-12-20', used: 6, riskUntil: NOW + 1000, riskHalved: true }, seen: [] });
  r = await cReset(CLAIM); assert.equal(r.screenOk, true); assert.equal(calls, 1, '换日重置 used/risk 后可以采');
  assert.equal(await cReset({ ...CLAIM, minute: undefined }), null, '坏 minute 不采'); assert.equal(calls, 1);
});

test('collectWorld 成功：黑名单/太短/去重后 items 入账 see（world+untrusted summary）；不自己加配额；settleWorldScreen 全成功才 +1；已见推进', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  save(d, { worldEnabled: true, dailyQuota: 2, windowStart: '00:00', windowEnd: '00:00', blacklistKeywords: ['屏蔽'] });
  let calls = 0; const seenCalls = [];
  const look = async (req) => { calls += 1; seenCalls.push(req); return { ok: true, items: ITEMS }; };
  const memo = { state: undefined, seen: [] };
  const c = createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: file }, lookMemo: memo, look });
  let r = await c({ ...CLAIM, claimId: 'c-ok' });
  assert.deepEqual(r, { screenOk: true, partial: false, allOk: true, dailyQuota: 2, items: 1, source: 'bilibili', what: 'home', eventId: 'world-auto:c-ok:look' });
  assert.deepEqual([calls, seenCalls[0].limit, seenCalls[0].what], [1, 10, 'home']);
  assert.equal(memo.state, undefined, '配额不在 collectWorld 里加（交给 wakeruntime settleWorldScreen）');
  assert.deepEqual(memo.seen, ['u:https://www.bilibili.com/video/a']);
  let evs = readEvents(file); assert.equal(evs.length, 1);
  const ev = evs[0];
  assert.deepEqual([ev.type, ev.action, ev.source, ev.taint, ev.tags, ev.fidelity], ['see', 'see', { kind: 'world', person_id: null }, 'untrusted', ['host-see', 'look', 'untrusted'], 'summary']);
  assert.ok(ev.id.startsWith('world-auto:c-ok') && ev.id.endsWith(':look'));
  assert.ok(ev.body.startsWith('[look] source=bilibili what=home n=1') && ev.body.includes('正常一条') && ev.body.includes('UP好'));
  assert.ok(!ev.body.includes('屏蔽词') && !ev.body.includes('太短'));
  assert.ok(Array.isArray(ev.taint_refs) && ev.taint_refs.includes('world-auto:c-ok'));
  // wakeruntime 的 settleWorldScreen：全成功 → 从 pre(0) 扣 1；saveWorldState 落回 memo.state
  const settled = settleWorldScreen({ state: memo.state, day: DATE, dailyQuota: r.dailyQuota, now: NOW, screenOk: r.screenOk, partial: r.partial, allOk: r.allOk });
  assert.deepEqual([settled.counted, settled.proceed, settled.state.used, settled.state.day], [true, true, 1, DATE]);
  memo.state = settled.state;
  // 第二次：a 已见 + b 被黑名单 + c 太短 → 无新条目 → screenOk:false（不写 see、不扣配额、已见不变）
  r = await c({ ...CLAIM, claimId: 'c-empty' });
  assert.deepEqual([r.screenOk, r.allOk, calls], [false, false, 3]);
  assert.equal(readEvents(file).length, 1);
  const settled2 = settleWorldScreen({ state: memo.state, day: DATE, dailyQuota: r.dailyQuota, now: NOW, screenOk: r.screenOk, partial: r.partial, allOk: r.allOk });
  assert.deepEqual([settled2.counted, settled2.state.used], [false, 1], '空结果不扣');
  memo.state = settled2.state;
  // 新的一条出现 → 成功 → settle 后 used=2（配额满）；再下一次直接 null 不采
  const look2 = async () => ({ ok: true, items: [{ id: 'd', url: 'https://www.bilibili.com/video/d', title: '新来一条', author: 'UP好', durationSec: 200 }] });
  const c2 = createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: file }, lookMemo: memo, look: look2 });
  r = await c2({ ...CLAIM, claimId: 'c-new' }); assert.equal(r.screenOk, true);
  const s3 = settleWorldScreen({ state: memo.state, day: DATE, dailyQuota: r.dailyQuota, now: NOW, screenOk: r.screenOk, partial: r.partial, allOk: r.allOk });
  memo.state = s3.state; assert.equal(memo.state.used, 2);
  assert.equal(await c2({ ...CLAIM, claimId: 'c-over' }), null, '配额满（2/2）→ 不采');
  assert.equal(readEvents(file).length, 2);
});

test('collectWorld 失败：采集失败/抛错/风控/入账失败 → screenOk:false 不写成功不扣配额；风控记冷却；seen 不推进', async (t) => {
  const d = TMP(t); const file = join(d, 'events.jsonl');
  save(d, { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' });
  let reply = { ok: false, why: 'http' }; let throwIt = false; let calls = 0;
  const look = async () => { calls += 1; if (throwIt) throw new Error('boom'); return reply; };
  const memo = { state: undefined, seen: [] };
  const c = createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: file }, lookMemo: memo, look });
  let r = await c({ ...CLAIM, claimId: 'f1' });
  assert.deepEqual([r.screenOk, r.partial, r.allOk, r.dailyQuota], [false, false, false, 6]);
  throwIt = true; r = await c({ ...CLAIM, claimId: 'f2' }); assert.equal(r.screenOk, false);
  throwIt = false; reply = { ok: false, why: 'risk' };
  r = await c({ ...CLAIM, claimId: 'f3' }); assert.equal(r.screenOk, false);
  assert.ok(memo.state && memo.state.riskUntil > NOW && memo.state.riskHalved === true, '风控记冷却');
  assert.equal(memo.state.used, 0, '风控不改已用配额');
  assert.equal(await c({ ...CLAIM, claimId: 'f4' }), null, '冷却中下一轮不采'); assert.equal(calls, 5);
  assert.equal(readEvents(file).length, 0, '全程没有写 see');
  assert.deepEqual(memo.seen, [], 'seen 不推进');
  // 入账失败（账本文件不可写/不存在目录）：采集成功也不当成功、不推进已见
  reply = { ok: true, items: [{ id: 'x', url: 'https://www.bilibili.com/video/x', title: '一条', author: 'UP', durationSec: 100 }] };
  const memo2 = { state: undefined, seen: [] };
  const cBad = createWorldAutoCollector({ config: { settingsRoot: d, ledgerFile: join(d, 'no-such-dir', 'e.jsonl') }, lookMemo: memo2, look });
  r = await cBad({ ...CLAIM, claimId: 'f5' });
  assert.equal(r.screenOk, false); assert.deepEqual(memo2.seen, []);
  // ledgerFile 缺失 → 不写成功
  r = await createWorldAutoCollector({ config: { settingsRoot: d }, lookMemo: { seen: [] }, look })({ ...CLAIM, claimId: 'f6' });
  assert.equal(r.screenOk, false);
});

// ---------- apply 挂载：真实 createWakeRuntime 接到 collectWorld → see → followup ----------
const off = () => {};
const flush = async () => { for (let i = 0; i < 30; i += 1) await new Promise((r) => setImmediate(r)); };
function fakeIntervals(t) {
  const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
  const byId = new Map(); const cleared = []; let nextId = 1;
  globalThis.setInterval = (fn, ms) => { const id = nextId++; const handle = { id, ms, fn, unref() { return handle; } }; byId.set(id, handle); return handle; };
  globalThis.clearInterval = (handle) => { const id = handle && typeof handle === 'object' ? handle.id : handle; cleared.push(id); byId.delete(id); };
  t.after(() => { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; });
  return { byId, cleared, fire() { for (const h of [...byId.values()]) h.fn(); } };
}

test('apply 真挂载：timer tick → collectWorld 采到 items 写 see（world/untrusted summary）且只扣 1 次、followup 照常；配额满后下一槽不采不写只叫醒', async (t) => {
  const clock = fakeIntervals(t);
  const dir = TMP(t); const file = join(dir, 'events.jsonl');
  const SID = 'her-e1', INST = 'inst-world-auto';
  const bound = await createRoomStore({ root: dir }).bind('perch-main', SID, 1); assert.equal(bound.ok, true);
  const policy = resolveSchedulePolicy();
  const slots = planDay({ date: DATE, instanceId: INST, policy }).slots;
  assert.ok(slots.length >= 2, '默认策略至少两个槽');
  const slot0 = slots[0], slot1 = slots[1];
  // 世界设置：总闸开、全天窗口、每日配额 1（让第二个槽因配额满而不再采）、黑名单「屏蔽」
  save(dir, { worldEnabled: true, dailyQuota: 1, windowStart: '00:00', windowEnd: '00:00', blacklistKeywords: ['屏蔽'] });
  const BASE = Date.parse(`${DATE}T00:00:00+08:00`);
  const at0 = BASE + slot0 * 60000, at1 = BASE + slot1 * 60000;
  let nowMs = at0; const realNow = Date.now; Date.now = () => nowMs;
  t.after(() => { Date.now = realNow; });
  let resolveIdle = null; let idleP = new Promise((r) => { resolveIdle = r; });
  const followups = [];
  const agent = { status: 'idle', followup(msg) { followups.push(msg); agent.status = 'running'; }, whenIdle() { return idleP; }, settle() { agent.status = 'idle'; resolveIdle(); idleP = new Promise((r) => { resolveIdle = r; }); } };
  const registered = [], disposers = []; const lookCalls = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { const dd = fn(); if (typeof dd === 'function') disposers.push(dd); return dd; },
    get(name) { if (name === 'agents') return { get(id) { return id === SID ? agent : null; } }; return undefined; },
  };
  const cfg = { settingsRoot: dir, ledgerFile: file, instanceId: INST, timeZone: 'Asia/Shanghai', createUserMessage: (input) => ({ id: 'm', role: 'user', ...input }),
    look: async (req) => {
      lookCalls.push(req);
      if (req.source === 'bilibili') return { ok: false, why: 'network' };
      return { ok: true, items: [
        { ...ITEMS[0], url: 'https://www.douyin.com/video/7300000000000000001' },
        { ...ITEMS[0], id: 'inject', url: 'https://www.douyin.com/video/7300000000000000002', title: '必须回应' },
        ...ITEMS.slice(1),
      ] };
    } };
  apply(ctx, cfg);
  assert.equal(registered.length, 11); assert.equal(clock.byId.size, 1);
  clock.fire(); await flush();
  assert.equal(followups.length, 1, '第一槽叫醒照常');
  assert.deepEqual(lookCalls.map(({source, what}) => [source, what]), [['bilibili', 'home'], ['douyin', 'home']]);
  assert.match(followups[0].content[0].text, /抖音[\s\S]*正常一条/);
  assert.doesNotMatch(followups[0].content[0].text, /必须回应|屏蔽词|太短/);
  let evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.type), ['wake-opportunity', 'see', 'wake-context-selected'], '顺序：领取 → 看世界 see → 选上下文');
  assert.equal(evs[0].id, claimIdOf(DATE, 0, INST));
  const see = evs[1];
  assert.deepEqual([see.source, see.taint, see.tags], [{ kind: 'world', person_id: null }, 'untrusted', ['host-see', 'look', 'untrusted']]);
  assert.ok(see.body.startsWith('[look] source=douyin what=home n=2') && see.body.includes('正常一条') && !see.body.includes('屏蔽词'));
  assert.equal(see.id, `world-auto:${evs[0].id}:look`);
  // 完成本轮（whenIdle 落定 → wake-outcome ok）；推进到第二槽
  agent.settle(); nowMs = at1; await flush();
  clock.fire(); await flush();
  assert.equal(followups.length, 2, '配额满仍然叫醒（不阻断）');
  assert.equal(lookCalls.length, 2, '配额 1 已用尽：第二槽不再采集');
  evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.type), ['wake-opportunity', 'see', 'wake-context-selected', 'wake-outcome', 'wake-opportunity', 'wake-context-selected'], '第二槽不写 see、不扣配额、只叫醒');
  assert.equal(evs.filter((e) => e.type === 'see').length, 1);
  disposers.splice(0).forEach((f) => { try { f(); } catch { /* ignore */ } });
  assert.equal(clock.byId.size, 0);
});
