// 看世界设置真正生效（wire/world-runtime·A）：<settingsRoot>/config.json 的 world 组 → toolDeps → perch_look/perch_watch/perch_hear。
// 覆盖：worldEnabled=false 三工具全拒且不采集不记账；quota=0 拒；分钟精度时段外拒；黑名单过滤；保存后下一次调用生效；坏 JSON fail-closed；缺省默认值。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { worldSettingsOf, minuteOfHhmm, windowOfWorld, localDayOf, WORLD_SETTINGS_DEFAULTS } from '../../src/worldsettings.js';
import { windowAllowsAt } from '../../src/sourcepolicy.js';
import { writeSettingsStore } from '../../src/settingsstore.js';
import { perchWatch, perchHear } from '../../src/toolread.js';
import { readEvents } from '../../src/snapshot.js';

const TMP = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-worldset-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const hhmm = (min) => `${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
function mkCtx(reg) {
  return { webServer: { register: () => () => {} }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } };
}
function save(root, world) {
  const r = writeSettingsStore({ root, patch: { world } });
  assert.equal(r.ok, true, `保存 world 设置失败：${r.why}`);
}
function mount(t, cfg, extra = {}) {
  const reg = [];
  const calls = { look: 0, pull: 0, hear: 0 };
  const config = {
    capabilities: { web: true, files: true }, budgetOk: true, authorized: true,
    look: async () => { calls.look += 1; return { ok: true, items: [{ id: 'v1', url: 'https://www.bilibili.com/video/v1', title: '正常一条', author: '好UP', durationSec: 120 }] }; },
    pull: async () => { calls.pull += 1; return { ok: true, text: 'x' }; },
    hear: async () => { calls.hear += 1; return { ok: true, text: 'x' }; },
    ...cfg,
  };
  apply(mkCtx(reg), config);
  const tool = (name) => reg.find((x) => x.name === name);
  return { reg, calls, config, tool, ...extra };
}

test('worldSettingsOf：缺 settingsRoot 不启用文件设置；显式 worldEnabled=false 才关；缺省文件→schema 默认；坏 JSON→fail-closed', (t) => {
  const d = TMP(t);
  assert.deepEqual([worldSettingsOf({}).source, worldSettingsOf({}).worldEnabled], ['none', undefined]);
  assert.equal(worldSettingsOf({ worldEnabled: false }).worldEnabled, false);
  assert.equal(worldSettingsOf({ settingsRoot: d }).worldEnabled, true, 'config.json 不存在 → schema 默认 worldEnabled=true');
  const def = worldSettingsOf({ settingsRoot: d });
  assert.deepEqual([def.ok, def.source, def.lookQuota, def.lookWindow, def.lookBlacklist, def.shortVideoSeconds, def.lookDayLocal], [true, 'file', 6, { startMin: 480, endMin: 1380 }, { keywords: [], uploaders: [] }, 60, true]);
  assert.deepEqual({ ...WORLD_SETTINGS_DEFAULTS, blacklistKeywords: [...WORLD_SETTINGS_DEFAULTS.blacklistKeywords], blacklistUploaders: [...WORLD_SETTINGS_DEFAULTS.blacklistUploaders] }, { worldEnabled: true, windowStart: '08:00', windowEnd: '23:00', dailyQuota: 6, blacklistKeywords: [], blacklistUploaders: [], shortVideoSeconds: 60 });
  writeFileSync(join(d, 'config.json'), '{bad json');
  const bad = worldSettingsOf({ settingsRoot: d });
  assert.deepEqual([bad.ok, bad.worldEnabled, bad.lookQuota], [false, false, 0], '坏 JSON fail-closed：总闸关');
  assert.deepEqual(worldSettingsOf({ settings: { world: { worldEnabled: false, dailyQuota: 0, blacklistKeywords: ['剧透'] } } }), { ok: true, source: 'memory', worldEnabled: false, lookQuota: 0, lookWindow: { startMin: 480, endMin: 1380 }, lookBlacklist: { keywords: ['剧透'], uploaders: [] }, shortVideoSeconds: 60, lookDayLocal: true });
  assert.equal(minuteOfHhmm('00:00'), 0); assert.equal(minuteOfHhmm('23:59'), 1439); assert.equal(minuteOfHhmm('24:00'), null); assert.equal(windowOfWorld('x', '08:00'), undefined);
  assert.equal(localDayOf(Date.UTC(2026, 11, 20, 12, 0, 0)).length, 10);
});

test('windowAllowsAt：分钟精度、跨午夜、start===end 全天、只拦逛、坏输入', () => {
  const w = windowOfWorld('08:30', '09:10');
  assert.deepEqual([windowAllowsAt('home', 509, w), windowAllowsAt('home', 510, w), windowAllowsAt('home', 549, w), windowAllowsAt('home', 550, w)], [false, true, true, false]);
  const night = windowOfWorld('23:30', '00:20');
  assert.deepEqual([windowAllowsAt('search', 1409, night), windowAllowsAt('search', 1410, night), windowAllowsAt('search', 19, night), windowAllowsAt('search', 20, night), windowAllowsAt('rank', 60, night)], [false, true, true, false, false]);
  assert.deepEqual([windowAllowsAt('video', 700, w), windowAllowsAt('comments', 700, w), windowAllowsAt('home', 700, undefined), windowAllowsAt('home', 700, { startMin: 1, endMin: 1 }), windowAllowsAt('home', 700, { startMin: 'x', endMin: 3 })], [true, true, true, true, true]);
  for (const m of [1440, -1, 1.5, '5', null]) assert.equal(windowAllowsAt('home', m, w), false);
});

test('perch_look：worldEnabled=false / 坏配置 → 拒且不采集不记账；quota=0 拒；时段外拒', async (t) => {
  const d = TMP(t);
  const file = join(d, 'events.jsonl');
  save(d, { worldEnabled: false });
  let m = mount(t, { settingsRoot: d, ledgerFile: file });
  let r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-off-1' });
  assert.deepEqual([r.ok, r.why], [false, 'world-off']);
  assert.equal(m.calls.look, 0, '总闸关：不采集');
  assert.equal(existsSync(file), false, '总闸关：不记账（账本文件都没建）');
  for (const name of ['perch_watch', 'perch_hear']) {
    const res = await m.tool(name).execute(name === 'perch_watch' ? { url: 'https://www.bilibili.com/video/BV1xx411c7mD' } : { url: 'https://example.invalid/a.wav' }, { callId: 'ws-off-' + name });
    assert.deepEqual([res.ok, res.why], [false, 'denied'], name);
  }
  assert.deepEqual([m.calls.pull, m.calls.hear], [0, 0], '总闸关：pull/hear 都没被调');
  assert.equal(existsSync(file), false);

  // 直接调用执行器同样拒（不依赖 plugin 层）
  const deps = { file, toolUseId: 'ws-direct', capabilities: { web: true, files: true }, workspaceRoot: d, budgetOk: true, authorized: true, worldEnabled: false,
    pull: async () => { m.calls.pull += 1; return { ok: true, text: 'x' }; }, hear: async () => { m.calls.hear += 1; return { ok: true, text: 'x' }; }, readBytes: async () => Buffer.from('x') };
  assert.deepEqual([(await perchWatch({ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }, deps)).why, (await perchHear({ url: 'https://example.com/a.wav' }, deps)).why], ['denied', 'denied']);
  assert.deepEqual([m.calls.pull, m.calls.hear, existsSync(file)], [0, 0, false]);
  let localHeard = 0;
  const localFile = join(d, 'local-events.jsonl');
  const localHear = await perchHear({ path: 'workspace/a.wav' }, { ...deps, file: localFile, hear: async () => { localHeard += 1; return { ok: true, text: '本地音频转写' }; } });
  assert.equal(localHear.ok, true, '本地 workspace 音频不受上网总闸影响');
  assert.equal(localHeard, 1);

  // quota=0：逛列表拒（不采集），点名看详情不算逛不扣仍可看
  save(d, { worldEnabled: true, dailyQuota: 0 });
  m = mount(t, { settingsRoot: d, ledgerFile: file });
  r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-q0-1' });
  assert.deepEqual([r.ok, r.why, m.calls.look, existsSync(file)], [false, 'quota', 0, false]);
  r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'video', id: 'v1' }, { callId: 'ws-q0-2' });
  assert.deepEqual([r.ok, r.items.length, m.calls.look], [true, 1, 1], 'video 详情不算逛：不扣配额');
  assert.equal(readEvents(file).length, 1, '成功的 video 入账 1 条 see');

  // 时段外：窗口设在当前时刻之外（分钟精度）
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  const start = (cur + 120) % 1440, end = (start + 60) % 1440;
  save(d, { worldEnabled: true, dailyQuota: 6, windowStart: hhmm(start), windowEnd: hhmm(end) });
  m = mount(t, { settingsRoot: d, ledgerFile: join(d, 'events2.jsonl') });
  r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-win-1' });
  assert.deepEqual([r.ok, r.why, m.calls.look], [false, 'window', 0]);
  r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'search', query: '猫' }, { callId: 'ws-win-2' });
  assert.deepEqual([r.ok, r.why, m.calls.look], [false, 'window', 0]);

  // 坏 JSON：fail-closed
  writeFileSync(join(d, 'config.json'), '{oops');
  m = mount(t, { settingsRoot: d, ledgerFile: join(d, 'events3.jsonl') });
  r = await m.tool('perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-bad-1' });
  assert.deepEqual([r.ok, r.why, m.calls.look], [false, 'world-off', 0]);
  assert.equal(existsSync(join(d, 'events3.jsonl')), false);
});

test('perch_look：黑名单（关键词/UP 主）+ 太短筛选真正生效；配置保存后下一次调用即生效', async (t) => {
  const d = TMP(t);
  const file = join(d, 'events.jsonl');
  const now = new Date();
  const cur = now.getHours() * 60 + now.getMinutes();
  save(d, { worldEnabled: true, dailyQuota: 6, windowStart: hhmm((cur - 60 + 1440) % 1440), windowEnd: hhmm((cur + 60) % 1440), blacklistKeywords: ['剧透'], blacklistUploaders: ['UP坏'] });
  const items = [
    { id: 'a', url: 'https://www.bilibili.com/video/a', title: '正常一条', author: '好UP', durationSec: 120 },
    { id: 'b', url: 'https://www.bilibili.com/video/b', title: '有剧透', author: '好UP', durationSec: 120 },
    { id: 'c', url: 'https://www.bilibili.com/video/c', title: 'UP坏的作品', author: 'UP坏', durationSec: 120 },
    { id: 'd', url: 'https://www.bilibili.com/video/d', title: '太短', author: '好UP', durationSec: 59 },
    { id: 'e', url: 'https://www.bilibili.com/video/e', title: '也正常', desc: '无问题', author: '好UP', durationSec: 60 },
  ];
  const reg = [];
  const calls = { look: 0 };
  const config = { settingsRoot: d, ledgerFile: file, capabilities: {}, lookState: { day: localDayOf(Date.now()), used: 0, riskUntil: 0, riskHalved: false },
    look: async () => { calls.look += 1; return { ok: true, items }; } };
  apply(mkCtx(reg), config);
  const look = reg.find((x) => x.name === 'perch_look');
  let r = await look.execute({ source: 'bilibili', what: 'home', limit: 10 }, { callId: 'ws-bl-1' });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['a', 'e'], '黑名单关键词/UP 主/太短(<60s) 都被滤掉');
  assert.equal(r.state.used, 1);
  assert.equal(calls.look, 1);
  const evs = readEvents(file);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].type, 'see'); assert.deepEqual(evs[0].source, { kind: 'world', person_id: null });
  assert.equal(evs[0].taint, 'untrusted'); assert.ok(evs[0].tags.includes('host-see') && evs[0].tags.includes('look'));
  assert.ok(!evs[0].body.includes('剧透') && !evs[0].body.includes('UP坏') && evs[0].body.includes('正常一条'));

  // 保存后下一次调用生效：关总闸 → 立即拒，不采集
  save(d, { worldEnabled: false });
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-bl-2' });
  assert.deepEqual([r.ok, r.why, calls.look], [false, 'world-off', 1]);
  // 再打开并把配额改成 0 → 下次立即 quota 拒
  save(d, { worldEnabled: true, dailyQuota: 0 });
  r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-bl-3' });
  assert.deepEqual([r.ok, r.why, calls.look], [false, 'quota', 1]);
  // 再打开配额 + 放开黑名单 → 下一次调用成功且之前被滤的条目出现
  save(d, { worldEnabled: true, dailyQuota: 6, blacklistKeywords: [], blacklistUploaders: [] });
  r = await look.execute({ source: 'bilibili', what: 'home', limit: 10 }, { callId: 'ws-bl-4' });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['b', 'c'], '太短(d)仍按固定 60s 滤；已见 a/e 去重（e 第一轮就见过）；黑名单已放开 → b/c 出现');
  assert.equal(calls.look, 2);
  assert.equal(readEvents(file).length, 2);
  // 已写入的账本只追加、没被删除
  assert.ok(readFileSync(file, 'utf8').trim().split('\n').length >= 2);
});

test('无 settingsRoot 的嵌入调用保持旧口径：注入 lookQuota/lookWindow/lookBlacklist 直通，不受默认时段影响', async (t) => {
  const d = TMP(t);
  const reg = [];
  const calls = [];
  apply(mkCtx(reg), { ledgerFile: join(d, 'e.jsonl'), capabilities: {}, lookQuota: 0, look: async (req) => { calls.push(req); return { ok: true, items: [] }; } });
  const look = reg.find((x) => x.name === 'perch_look');
  let r = await look.execute({ source: 'bilibili', what: 'home' }, { callId: 'ws-none-1' });
  assert.deepEqual([r.ok, r.why, calls.length], [false, 'quota', 0], '显式 lookQuota=0 直通');
  assert.equal(worldSettingsOf({ settings: { world: null } }).source, 'none', 'settings.world 非对象 → 不启用内存世界设置（回落旧口径）');
});
