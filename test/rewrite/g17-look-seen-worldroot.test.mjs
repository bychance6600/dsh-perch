// G17：已看列表跨重启持久化（look-state.json {state,seen}，兼容旧裸 state，上限 500）；世界设置支持 root/ledgerFile 数据根回退。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { worldSettingsOf, localDayOf } from '../../src/worldsettings.js';
import { dedupeSeen, LOOK_SEEN_MAX } from '../../src/sourcepolicy.js';
import { readEvents } from '../../src/snapshot.js';
import { planDay, claimIdOf } from '../../src/schedulehost.js';
import { resolveSchedulePolicy } from '../../src/scheduler.js';
import { createRoomStore } from '../../src/roomtx.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-g17-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const off = () => {};
const flush = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };
const U = (id) => `https://www.bilibili.com/video/${id}`;
const ITEM = (id, title = 'T') => ({ id, url: U(id), title, author: 'UP', durationSec: 120 });
function save(root, world) { const r = writeSettingsStore({ root, patch: { world } }); assert.equal(r.ok, true, `保存失败 ${r.why}`); }
function mkCtx(reg) { return { webServer: { register: () => off }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return off; }, guard: () => off, restrict: () => off } }; }
function mountLook(dir, look, extra = {}) {
  const reg = [];
  apply(mkCtx(reg), {
    settingsRoot: dir, ledgerFile: join(dir, 'events.jsonl'), workspaceRoot: dir,
    capabilities: { web: true, files: true }, budgetOk: true, authorized: true, conversation: { kind: 'owner', id: null },
    look, ...extra,
  });
  return reg.find((x) => x.name === 'perch_look');
}

test('G17 已看列表落盘：perch_look 重启后不重复已见条目；旧裸 state 文件兼容', async (t) => {
  const dir = TMP(t);
  save(dir, { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00', dailyQuota: 6 });
  const look1 = async () => ({ ok: true, items: [ITEM('a', '第一条')] });
  const r1 = await mountLook(dir, look1).execute({ source: 'bilibili', what: 'home' }, { callId: 'g17-1' });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.deepEqual(r1.items.map((x) => x.id), ['a']);
  const file = join(dir, 'look-state.json');
  let saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([saved.state.used, saved.seen], [1, [`u:${U('a')}`]], 'state 与 seen 同文件落盘');

  // 重新挂载：a 已见不再返回，只返回新 b；used 续 2
  const look2 = async () => ({ ok: true, items: [ITEM('a', '旧'), ITEM('b', '第二条')] });
  const r2 = await mountLook(dir, look2).execute({ source: 'bilibili', what: 'home' }, { callId: 'g17-2' });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(r2.items.map((x) => x.id), ['b'], '重启后已看过的 a 不再出现');
  assert.equal(r2.state.used, 2);
  saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(saved.seen, [`u:${U('a')}`, `u:${U('b')}`]);

  // 旧格式（裸 state 对象）兼容：保留当天 used，seen 按空，再逛累加并升级成新结构
  writeFileSync(file, JSON.stringify({ day: localDayOf(Date.now()), used: 3, riskUntil: 0, riskHalved: false }));
  const r3 = await mountLook(dir, async () => ({ ok: true, items: [ITEM('c')] })).execute({ source: 'bilibili', what: 'home' }, { callId: 'g17-3' });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  assert.equal(r3.state.used, 4, '旧文件的当天配额续用');
  saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([saved.state.used, saved.seen], [4, [`u:${U('c')}`]], '旧格式读取后写成新结构');
});

test('G17 已看上限：持久化只留最近 500 条，去重仍按最近条生效', async (t) => {
  const dir = TMP(t);
  save(dir, { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00', dailyQuota: 6 });
  const seen = Array.from({ length: 600 }, (_, i) => `u:${U('old' + i)}`);
  writeFileSync(join(dir, 'look-state.json'), JSON.stringify({ state: { day: localDayOf(Date.now()), used: 0, riskUntil: 0, riskHalved: false }, seen }));
  const r = await mountLook(dir, async () => ({ ok: true, items: [ITEM('old599', '已见'), ITEM('new1', '新')] })).execute({ source: 'bilibili', what: 'home' }, { callId: 'g17-cap' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.items.map((x) => x.id), ['new1'], '最近第 500 条 still 算已见');
  const saved = JSON.parse(readFileSync(join(dir, 'look-state.json'), 'utf8'));
  assert.equal(saved.seen.length, LOOK_SEEN_MAX);
  assert.equal(saved.seen.length, 500);
  assert.equal(saved.seen[saved.seen.length - 1], `u:${U('new1')}`);
  assert.equal(saved.seen.includes(`u:${U('old0')}`), false, '最老的被裁掉');
  assert.equal(saved.seen.includes(`u:${U('old599')}`), true);
  assert.equal(dedupeSeen([], Array.from({ length: 700 }, (_, i) => `u:${U('x' + i)}`)).seenIds.length, 500, 'dedupeSeen 输出同样封顶');
  assert.equal(r.seenIds.length, 500);
});

test('G17 自动看世界已见也落盘：重启后下一槽不重复采到同一批，只写新条目', async (t) => {
  const dir = TMP(t);
  const file = join(dir, 'events.jsonl');
  const DATE = '2026-12-21';
  const BASE = Date.parse(`${DATE}T00:00:00+08:00`);
  const INST = 'inst-g17';
  const SID = 'her-g17';
  const bound = await createRoomStore({ root: dir }).bind('perch-main', SID, 1);
  assert.equal(bound.ok, true);
  save(dir, { worldEnabled: true, dailyQuota: 6, windowStart: '00:00', windowEnd: '00:00' });
  const slots = planDay({ date: DATE, instanceId: INST, policy: resolveSchedulePolicy() }).slots;
  assert.ok(slots.length >= 2);
  const realNow = Date.now; let nowMs = BASE + slots[0] * 60000; Date.now = () => nowMs;
  t.after(() => { Date.now = realNow; });

  const fakeIntervals = (tt) => {
    const realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
    const byId = new Map(); let nextId = 1;
    globalThis.setInterval = (fn, ms) => { const id = nextId++; const handle = { id, ms, fn, unref() { return handle; } }; byId.set(id, handle); return handle; };
    globalThis.clearInterval = (handle) => { const id = handle && typeof handle === 'object' ? handle.id : handle; byId.delete(id); };
    tt.after(() => { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; });
    return { byId, fire() { for (const h of [...byId.values()]) h.fn(); } };
  };
  const mountAuto = (look) => {
    const clock = fakeIntervals(t);
    let resolveIdle = null; const idleP = new Promise((r) => { resolveIdle = r; });
    const agent = { status: 'idle', followup() { agent.status = 'running'; }, whenIdle() { return idleP; }, settle() { agent.status = 'idle'; resolveIdle(); } };
    const disposers = [];
    const ctx = {
      webServer: { register() { return off; } },
      tools: { register() { return off; }, guard() { return off; }, restrict() { return off; } },
      effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
      get(name) { if (name === 'agents') return { get(id) { return id === SID ? agent : null; } }; return undefined; },
    };
    apply(ctx, { settingsRoot: dir, ledgerFile: file, instanceId: INST, timeZone: 'Asia/Shanghai', createUserMessage: (input) => ({ id: 'm', role: 'user', ...input }), look });
    return { clock, agent, dispose() { for (const d of disposers.splice(0)) { try { d(); } catch { /* ignore */ } } } };
  };

  const m1 = mountAuto(async () => ({ ok: true, items: [ITEM('autoA', '自动一')] }));
  m1.clock.fire(); await flush();
  m1.agent.settle(); await flush();
  m1.dispose();
  const stateFile = join(dir, 'look-state.json');
  assert.equal(existsSync(stateFile), true, '自动看世界也写 look-state.json');
  let saved = JSON.parse(readFileSync(stateFile, 'utf8'));
  assert.ok(saved.seen.includes(`u:${U('autoA')}`), '自动看世界已见已落盘');
  assert.equal(readEvents(file).filter((e) => e.type === 'see').length, 1);

  // 重启（重新 apply）到下一槽：上一轮 autoA 已见不应再写，只写新 autoB
  nowMs = BASE + slots[1] * 60000;
  const m2 = mountAuto(async () => ({ ok: true, items: [ITEM('autoA', '自动一'), ITEM('autoB', '自动二')] }));
  m2.clock.fire(); await flush();
  m2.agent.settle(); await flush();
  m2.dispose();
  const sees = readEvents(file).filter((e) => e.type === 'see');
  assert.equal(sees.length, 2, '第二轮只新增一条 see');
  assert.ok(sees[1].body.includes('自动二') && !sees[1].body.includes('自动一'), '已见 autoA 不重复入账');
  saved = JSON.parse(readFileSync(stateFile, 'utf8'));
  assert.deepEqual(saved.seen.slice(-2), [`u:${U('autoA')}`, `u:${U('autoB')}`]);
});

test('G17 世界设置数据根回退：只给 root / ledgerFile 也能读到 config.json 的 world 组；没有 config.json 保持旧口径', async (t) => {
  const dir = TMP(t);
  // 没有 config.json：保持旧口径 none
  assert.equal(worldSettingsOf({ root: dir }).source, 'none');
  assert.equal(worldSettingsOf({ ledgerFile: join(dir, 'events.jsonl') }).source, 'none');
  // 保存到 dir：root 与 ledgerFile（含 /ledger/ 子目录）都找到同一份
  save(dir, { worldEnabled: false, dailyQuota: 3, windowStart: '01:02', windowEnd: '03:04', blacklistKeywords: ['屏蔽'] });
  const viaRoot = worldSettingsOf({ root: dir });
  const viaLedger = worldSettingsOf({ ledgerFile: join(dir, 'events.jsonl') });
  const viaNested = worldSettingsOf({ ledgerFile: join(dir, 'ledger', 'events.jsonl') });
  for (const w of [viaRoot, viaLedger, viaNested]) {
    assert.deepEqual([w.ok, w.source, w.worldEnabled, w.lookQuota, w.lookWindow, w.lookBlacklist], [true, 'file', false, 3, { startMin: 62, endMin: 184 }, { keywords: ['屏蔽'], uploaders: [] }]);
  }
  // 坏 config.json 在推断根下也 fail-closed
  const bad = TMP(t);
  writeFileSync(join(bad, 'config.json'), '{bad');
  assert.deepEqual([worldSettingsOf({ root: bad }).ok, worldSettingsOf({ root: bad }).worldEnabled, worldSettingsOf({ ledgerFile: join(bad, 'e.jsonl') }).worldEnabled], [false, false, false]);
  // 显式内存 settings.world 优先于推断根（嵌入调用旧口径）
  assert.equal(worldSettingsOf({ root: dir, settings: { world: { worldEnabled: true, dailyQuota: 6 } } }).source, 'memory');

  // toolDeps 接线：只给 ledgerFile（无 settingsRoot）时，world 设置生效；perch_watch 不再因 budgetOk=false 被拒
  const d2 = TMP(t);
  save(d2, { worldEnabled: true, windowStart: '00:00', windowEnd: '00:00', dailyQuota: 6 });
  const reg = []; const calls = { pull: 0 };
  apply(mkCtx(reg), {
    ledgerFile: join(d2, 'events.jsonl'), capabilities: { web: true, files: true },
    pull: async () => { calls.pull += 1; return { ok: true, text: '拉到正文' }; },
  });
  const watch = reg.find((x) => x.name === 'perch_watch');
  const wr = await watch.execute({ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }, { callId: 'g17-watch' });
  assert.equal(wr.ok, true, JSON.stringify(wr));
  assert.equal(calls.pull, 1, 'world 设置回退后 budgetOk 成立，watch 真去拉取');

  // 只给 root 且 config 总闸关 → perch_look 被拒 world-off
  const d3 = TMP(t);
  save(d3, { worldEnabled: false });
  const reg3 = [];
  apply(mkCtx(reg3), { root: d3, capabilities: { web: true, files: true }, look: async () => { throw new Error('不该采集'); } });
  const r3 = await reg3.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'g17-off' });
  assert.deepEqual([r3.ok, r3.why], [false, 'world-off']);
});
