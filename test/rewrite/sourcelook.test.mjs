import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as P from '../../src/sourcepolicy.js';
import { LOOK_WHY, perchLook } from '../../src/toollook.js';
import { PERCH_TOOLS, promptToolList } from '../../src/toolsurface.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { apply } from '../../plugin/index.js';
const DAY = '2026-12-16', NOW = Date.UTC(2026, 11, 16, 4, 0, 0);
const whyOf = (r) => ({ ok: r.ok, why: r.why });
const mkDeps = (over = {}) => {
  const calls = [];
  const deps = { now: () => NOW, lookState: { day: DAY, used: 0, riskUntil: 0, riskHalved: false }, lookDay: DAY, lookSeen: [], lookBlacklist: { keywords: [], uploaders: [] }, look: async (req) => { calls.push(req); return { ok: true, items: [] }; }, ...over };
  return { deps, calls };
};
test('冻结常量 / floorQuotaAfterRisk / isRoamList', () => {
  assert.deepEqual([...P.SOURCE_NAMES], ['bilibili', 'douyin']); assert.deepEqual([...P.ROAM_LIST_WHATS], ['home', 'rank', 'search', 'hot']);
  assert.deepEqual([...P.ROAM_ACTIONS.bilibili], ['home', 'rank', 'search', 'video', 'comments', 'hot']); assert.deepEqual([...P.ROAM_ACTIONS.douyin], ['home', 'search', 'video', 'comments', 'hot']);
  assert.deepEqual([P.DAILY_ROAM_QUOTA_MAX, P.ROAM_MAX_ITEMS, P.SHORT_VIDEO_SECONDS, P.DETAIL_MAX_DESC_CHARS, P.RISK_COOLDOWN_MS], [6, 10, 60, 200, 1800000]);
  for (const a of [P.SOURCE_NAMES, P.ROAM_LIST_WHATS, P.ROAM_ACTIONS, P.ROAM_ACTIONS.bilibili, P.ROAM_ACTIONS.douyin]) assert.ok(Object.isFrozen(a));
  assert.deepEqual([P.floorQuotaAfterRisk(6), P.floorQuotaAfterRisk(1), P.floorQuotaAfterRisk(0), P.floorQuotaAfterRisk(7), P.floorQuotaAfterRisk(-1)], [3, 1, 0, 3, 3]); assert.equal(P.FLOOR_QUOTA_AFTER_RISK, P.floorQuotaAfterRisk);
  for (const w of ['home', 'rank', 'search', 'hot']) assert.equal(P.isRoamList(w), true);
  for (const w of ['video', 'comments', 'feed', '', null, 7]) assert.equal(P.isRoamList(w), false);
});
test('filterRoamItems：只拦逛列表、关键词、UP 主仅 B 站、太短 <60、坏条目、上限、不暴露原因', () => {
  const bl = { keywords: ['剧透'], uploaders: ['UP坏'] };
  const items = [
    { title: '正常一', desc: '好', author: 'UP好', durationSec: 61, id: '1' }, { title: '有剧透', desc: '', author: 'UP好', durationSec: 90, id: '2' },
    { title: '正常二', desc: '含剧透', author: 'UP好', durationSec: 90, id: '3' }, { title: '正常三', author: 'UP坏', uploader: 'UP坏', durationSec: 90, id: '4' },
    { title: '太短', author: 'UP好', durationSec: 59.9, id: '5' }, { title: '恰60', author: 'UP好', durationSec: 60, id: '6' },
    null, 7, { title: '坏desc', get desc() { throw new Error('x'); } },
  ];
  const r = P.filterRoamItems(items, { blacklist: bl, source: 'bilibili', what: 'home' });
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['1', '6']); assert.equal(r.filtered, 7);
  const dy = P.filterRoamItems(items, { blacklist: bl, source: 'douyin', what: 'home' });
  assert.deepEqual(dy.items.map((x) => x.id), ['1', '4', '6']); assert.equal(dy.filtered, 6);
  for (const what of ['video', 'comments', 'bad', undefined]) {
    const r0 = P.filterRoamItems([items[1], null], { blacklist: bl, source: 'bilibili', what });
    assert.deepEqual([r0.ok, r0.filtered, r0.items.length, r0.items === items], [true, 0, 2, false]);
  }
  const many = Array.from({ length: 15 }, (_, i) => ({ id: String(i), title: 'ok', durationSec: 100 }));
  const capped = P.filterRoamItems(many, { blacklist: bl, source: 'bilibili', what: 'home' });
  assert.deepEqual([capped.items.length, capped.filtered], [10, 0]);
  assert.deepEqual(P.filterRoamItems('x', { what: 'home' }), { ok: false, why: 'bad-input' }); assert.equal(P.filterRoamItems(many, null).items.length, 15);
  const frozen = Object.freeze([Object.freeze({ title: 'ok' }), Object.freeze({ title: '剧透' })]);
  assert.equal(P.filterRoamItems(frozen, { blacklist: bl, what: 'home', source: 'bilibili' }).items.length, 1);
});
test('settleRoam：合并配额、失败不扣、换日重置、quota 0、风控冷却与减半、坏输入', () => {
  let s = { day: DAY, used: 0, riskUntil: 0, riskHalved: false };
  for (let i = 0; i < 3; i += 1) { const r = P.settleRoam(s, { what: 'home', ok: true, day: DAY, now: NOW }); assert.equal(r.allowed, true); s = r.state; }
  for (let i = 0; i < 3; i += 1) { const r = P.settleRoam(s, { what: 'search', ok: true, day: DAY, now: NOW }); assert.equal(r.allowed, true); s = r.state; }
  const seventh = P.settleRoam(s, { what: 'hot', ok: true, day: DAY, now: NOW }); assert.deepEqual([s.used, seventh.allowed, seventh.why], [6, false, 'quota']);
  const base = { day: DAY, used: 5, riskUntil: 0, riskHalved: false };
  const r1 = P.settleRoam(base, { what: 'home', ok: true, day: DAY, now: NOW }); assert.deepEqual([r1.state.used, base.used], [6, 5]);
  const r2 = P.settleRoam({ day: DAY, used: 6, riskUntil: 0, riskHalved: false }, { what: 'video', ok: true, day: DAY, now: NOW }); assert.deepEqual([r2.allowed, r2.state.used], [true, 6]);
  const r3 = P.settleRoam({ day: DAY, used: 5, riskUntil: 0, riskHalved: false }, { what: 'home', ok: false, day: DAY, now: NOW }); assert.deepEqual([r3.allowed, r3.state.used], [true, 5]);
  const r4 = P.settleRoam({ day: '2026-12-15', used: 6, riskUntil: NOW + 999999, riskHalved: true }, { what: 'home', ok: true, day: DAY, now: NOW }); assert.deepEqual(r4.state, { day: DAY, used: 1, riskUntil: 0, riskHalved: false });
  const r5 = P.settleRoam({ day: DAY, used: 0, riskUntil: 0, riskHalved: false }, { what: 'home', ok: true, day: DAY, now: NOW, dailyQuota: 0 }); assert.deepEqual([r5.allowed, r5.why], [false, 'quota']);
  assert.equal(P.settleRoam({ day: DAY, used: 0, riskUntil: 0, riskHalved: true }, { what: 'home', ok: true, day: DAY, now: NOW, dailyQuota: 0 }).allowed, false); assert.equal(P.settleRoam({ day: DAY, used: 6, riskUntil: 0, riskHalved: false }, { what: 'home', ok: true, day: DAY, now: NOW, dailyQuota: 7 }).allowed, false);
  const risk = P.markRisk({ day: DAY, used: 0, riskUntil: 0, riskHalved: false }, { now: NOW }); assert.deepEqual(risk, { day: DAY, used: 0, riskUntil: NOW + P.RISK_COOLDOWN_MS, riskHalved: true });
  assert.equal(P.markRisk({ day: DAY }, { now: 100, cooldownMs: 50 }).riskUntil, 150);
  assert.deepEqual([P.riskVisible(risk, NOW + 1), P.riskVisible(risk, NOW + P.RISK_COOLDOWN_MS), P.riskVisible(null, NOW)], [true, false, false]);
  const cd = P.settleRoam(risk, { what: 'home', ok: true, day: DAY, now: NOW + 1 }); assert.deepEqual([cd.allowed, cd.why], [false, 'risk-cooldown']);
  const after = NOW + P.RISK_COOLDOWN_MS + 1; let cur = risk;
  for (let i = 0; i < 3; i += 1) { const r = P.settleRoam(cur, { what: 'rank', ok: true, day: DAY, now: after }); assert.equal(r.allowed, true); cur = r.state; }
  assert.deepEqual([cur.used, P.settleRoam(cur, { what: 'search', ok: true, day: DAY, now: after }).why], [3, 'quota']);
  const nextDay = P.settleRoam(cur, { what: 'home', ok: true, day: '2026-12-17', now: after }); assert.deepEqual(nextDay.state, { day: '2026-12-17', used: 1, riskUntil: 0, riskHalved: false });
  assert.deepEqual(P.settleRoam(undefined, { what: 'home', ok: true, day: DAY, now: NOW }).state, { day: DAY, used: 1, riskUntil: 0, riskHalved: false });
  for (const bad of [null, 0, 'x', [], { get day() { throw new Error('x'); } }]) {
    assert.doesNotThrow(() => P.settleRoam(bad, { what: 'home', ok: true, day: DAY, now: NOW }));
    for (const fn of [() => P.markRisk(bad, { now: NOW }), () => P.dedupeSeen(bad, bad), () => P.filterRoamItems(bad, bad), () => P.windowAllowed(bad, bad, bad), () => P.normalizeItem(bad, bad)]) assert.doesNotThrow(fn);
  }
});
test('windowAllowed：跨午夜、只拦逛、坏输入', () => {
  const w = { start: 23, end: 8 };
  for (const h of [23, 0, 7]) assert.equal(P.windowAllowed('home', h, w), true);
  for (const h of [8, 12, 22]) assert.equal(P.windowAllowed('search', h, w), false);
  for (const what of ['video', 'comments', 'bad']) assert.equal(P.windowAllowed(what, 12, w), true);
  assert.deepEqual([P.windowAllowed('home', 12, undefined), P.windowAllowed('home', 12, null), P.windowAllowed('home', 12, { start: 9, end: 9 }), P.windowAllowed('home', 12, { start: 'x', end: 3 })], [true, true, true, true]);
  for (const h of [24, -1, 1.5, '5', null]) assert.equal(P.windowAllowed('home', h, { start: 0, end: 23 }), false);
  assert.deepEqual([P.windowAllowed('home', 8, { start: 8, end: 22 }), P.windowAllowed('home', 22, { start: 8, end: 22 }), P.windowAllowed('home', 12, { get start() { throw new Error('x'); }, end: 8 })], [true, false, true]);
});
test('dedupeSeen / normalizeItem：键规范化、去重、字段与截断', () => {
  const a = { id: 'BV1', url: 'https://www.bilibili.com/video/BV1/?utm_source=x' }, b = { id: 'BV2', url: 'https://www.bilibili.com/video/BV2/' };
  const b2 = { id: 'BV9', url: 'https://www.bilibili.com/video/BV2?utm_medium=y' }, c = { id: 'BV3', url: 'https://example.com/x#h' };
  const d = P.dedupeSeen([a, b, b2, c], new Set(['u:https://www.bilibili.com/video/BV1']));
  assert.deepEqual(d.items.map((x) => x.id), ['BV2', 'BV3']); assert.deepEqual([...d.seenIds], ['u:https://www.bilibili.com/video/BV1', 'u:https://www.bilibili.com/video/BV2', 'u:https://example.com/x']);
  const byId = P.dedupeSeen([{ id: 'x' }, { id: 'x' }, { id: 'y' }, null], ['i:x']);
  assert.deepEqual(byId.items.map((x) => x.id), ['y']); assert.deepEqual([...byId.seenIds], ['i:x', 'i:y']); assert.deepEqual(P.dedupeSeen('x', 'y'), { items: [], seenIds: [] });
  const n = P.normalizeItem({ id: 42, url: 'https://WWW.Example.com:443/a/?utm_source=z&b=2&a=1#f', title: '题', uploader: 'UP', durationSec: 75, desc: '字'.repeat(250), cover: 'c', extra: { k: 1 } }, 'bilibili');
  assert.deepEqual([n.id, n.source, n.author, n.title, n.durationSec, n.desc.length, n.cover, n.url], ['42', 'bilibili', 'UP', '题', 75, 200, 'c', 'https://www.example.com/a?a=1&b=2']); assert.deepEqual(n.extra, { k: 1 });
  assert.deepEqual(P.normalizeItem({}, 'douyin'), { id: null, source: 'douyin', url: null, title: '', author: '', durationSec: null, desc: '', cover: null });
  for (const bad of [null, undefined, 'x', 7, [], { get title() { throw new Error('x'); } }]) assert.equal(P.normalizeItem(bad, 'bilibili'), null);
});
test('perchLook：参数校验、坏 deps internal、永不 reject', async () => {
  assert.deepEqual([...LOOK_WHY], ['bad-args', 'quota', 'window', 'risk-cooldown', 'collect-failed', 'internal']); assert.ok(Object.isFrozen(LOOK_WHY));
  const bads = [null, {}, { source: 'bilibili', what: 'feed' }, { source: 'douyin', what: 'rank' }, { source: 'x', what: 'home' }, { source: 'bilibili', what: 'search' }, { source: 'bilibili', what: 'search', query: '  ' }, { source: 'bilibili', what: 'video' }, { source: 'douyin', what: 'comments', id: '' }, { source: 'bilibili', what: 'home', limit: 0 }, { source: 'bilibili', what: 'home', limit: 11 }, { source: 'bilibili', what: 'home', limit: 1.5 }];
  for (const args of bads) assert.deepEqual(whyOf(await perchLook(args, mkDeps().deps)), { ok: false, why: 'bad-args' });
  for (const deps of [null, {}, { look: async () => ({ ok: true }) }, { now: () => NOW }, { look: 'x', now: () => NOW }, { look: async () => ({}), now: 1 }]) assert.deepEqual(whyOf(await perchLook({ source: 'bilibili', what: 'home' }, deps)), { ok: false, why: 'internal' });
  assert.deepEqual(whyOf(await perchLook({ source: 'bilibili', what: 'home' }, mkDeps({ now: () => { throw new Error('x'); } }).deps)), { ok: false, why: 'internal' });
});
test('perchLook：前置 risk → quota → window 顺序与中性文案', async () => {
  const quotaState = { day: DAY, used: 6, riskUntil: 0, riskHalved: false };
  let t = mkDeps({ lookState: quotaState });
  let r = await perchLook({ source: 'bilibili', what: 'home' }, t.deps);
  assert.deepEqual(r, { ok: false, why: 'quota', message: '今天先不看这些了' }); assert.equal(t.calls.length, 0); assert.equal(/配额|黑名单|被过滤|额度/.test(r.message), false);
  t = mkDeps({ lookState: { day: DAY, used: 6, riskUntil: NOW + 1000, riskHalved: true } });
  r = await perchLook({ source: 'douyin', what: 'home' }, t.deps); assert.deepEqual([r.why, r.message, t.calls.length], ['risk-cooldown', '今天看不到', 0]);
  const noon = () => new Date(2026, 11, 16, 12, 0, 0).getTime();
  t = mkDeps({ lookState: quotaState, lookWindow: { start: 23, end: 1 }, now: noon });
  r = await perchLook({ source: 'bilibili', what: 'home' }, t.deps); assert.deepEqual([r.why, t.calls.length], ['quota', 0]);
  t = mkDeps({ lookWindow: { start: 23, end: 1 }, now: noon });
  r = await perchLook({ source: 'bilibili', what: 'search', query: '猫' }, t.deps); assert.deepEqual(r, { ok: false, why: 'window', message: '现在先不逛了' }); assert.equal(t.calls.length, 0);
  t = mkDeps({ lookState: quotaState, lookWindow: { start: 23, end: 1 }, now: noon, look: async () => ({ ok: true, item: { id: 'v1', title: '详情', url: 'https://www.bilibili.com/video/v1' } }) });
  r = await perchLook({ source: 'bilibili', what: 'video', id: 'v1' }, t.deps); assert.deepEqual([r.ok, r.items.length, r.state.used], [true, 1, 6]);
});
test('perchLook：失败不扣、risk 标冷却、成功逛 +1 并过滤去重限额、非逛不扣', async () => {
  const base = { day: DAY, used: 2, riskUntil: 0, riskHalved: false };
  let t = mkDeps({ lookState: base, look: async () => ({ ok: false }) });
  let r = await perchLook({ source: 'bilibili', what: 'home' }, t.deps); assert.deepEqual([r.ok, r.why, r.message, r.state], [false, 'collect-failed', '这次没取到', undefined]);
  t = mkDeps({ lookState: base, look: async () => { throw new Error('net'); } });
  r = await perchLook({ source: 'bilibili', what: 'home' }, t.deps); assert.equal(r.why, 'collect-failed');
  t = mkDeps({ lookState: base, look: async () => ({ ok: false, why: 'risk' }) });
  r = await perchLook({ source: 'douyin', what: 'home' }, t.deps);
  assert.deepEqual(r, { ok: false, why: 'risk-cooldown', message: '今天看不到', state: { day: DAY, used: 2, riskUntil: NOW + P.RISK_COOLDOWN_MS, riskHalved: true } });
  const items = [
    { id: '1', url: 'https://www.bilibili.com/video/BV1', title: '留', author: '好', durationSec: 100 }, { id: '2', url: 'https://www.bilibili.com/video/BV2', title: '剧透', author: '好', durationSec: 100 },
    { id: '3', url: 'https://www.bilibili.com/video/BV3', title: '太短', author: '好', durationSec: 10 }, { id: '4', url: 'https://www.bilibili.com/video/BV4', title: 'UP坏', author: 'UP坏', durationSec: 100 },
    { id: '5', url: 'https://www.bilibili.com/video/BV5', title: '已看', author: '好', durationSec: 100 }, { id: '6', url: 'https://www.bilibili.com/video/BV6', title: '重', author: '好', durationSec: 100 },
    { id: '7', url: 'https://www.bilibili.com/video/BV6/?utm_source=z', title: '重2', author: '好', durationSec: 100 }, { id: '8', url: 'https://www.bilibili.com/video/BV7', title: '限', author: '好', durationSec: 100 },
  ];
  let req = null;
  t = mkDeps({ lookState: base, lookBlacklist: { keywords: ['剧透'], uploaders: ['UP坏'] }, lookSeen: ['u:https://www.bilibili.com/video/BV5'], look: async (x) => { req = x; return { ok: true, items }; } });
  r = await perchLook({ source: 'bilibili', what: 'home', limit: 2 }, t.deps);
  assert.deepEqual(r.items.map((x) => x.id), ['1', '6']); assert.deepEqual([r.ok, r.source, r.what, r.items[0].desc, r.items[0].source, r.state.used, base.used, 'filtered' in r], [true, 'bilibili', 'home', '', 'bilibili', 3, 2, false]);
  assert.ok(r.seenIds.includes('u:https://www.bilibili.com/video/BV1') && r.seenIds.includes('u:https://www.bilibili.com/video/BV6')); assert.equal(r.seenIds.some((k) => k.includes('BV7')), false); assert.deepEqual([req.source, req.what, req.limit], ['bilibili', 'home', 2]);
  t = mkDeps({ lookState: base, lookBlacklist: { keywords: ['剧透'] }, look: async () => ({ ok: true, items: [{ id: 'v', title: '剧透详情', url: 'https://www.bilibili.com/video/v', desc: 'x' }] }) });
  r = await perchLook({ source: 'bilibili', what: 'video', id: 'v' }, t.deps); assert.deepEqual([r.ok, r.items[0].title, r.state.used], [true, '剧透详情', 2]);
  t = mkDeps({ lookState: base, look: async () => ({ ok: true, items: [{ id: 'c1', title: '评' }] }) });
  r = await perchLook({ source: 'douyin', what: 'comments', id: 'v' }, t.deps); assert.deepEqual([r.ok, r.state.used], [true, 2]);
});
test('工具面 11 项含 perch_look 末尾；plugin 注册并可 execute', async (t) => {
  assert.equal(PERCH_TOOLS.length, 11); assert.ok(Object.isFrozen(PERCH_TOOLS)); assert.equal(PERCH_TOOLS[10], 'perch_look'); assert.deepEqual(TOOL_DEFINITIONS.map((d) => d.name), [...PERCH_TOOLS]);
  const def = TOOL_DEFINITIONS.find((d) => d.name === 'perch_look');
  for (const k of ['source', 'what', 'query', 'id', 'limit']) assert.ok(def.parameters.properties[k] !== undefined, k);
  assert.ok(def.description.length > 0 && !/配额|黑名单|次数|过滤/.test(def.description + JSON.stringify(def.parameters))); assert.ok(promptToolList({ capabilities: { web: false, files: false } }).includes('perch_look'));
  const dir = mkdtempSync(join(tmpdir(), 'perch-look-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mkCtx = (reg) => ({ webServer: { register: () => () => {} }, effect(fn) { return fn(); }, tools: { register(tool) { reg.push(tool); return () => {}; }, guard: () => () => {}, restrict: () => () => {} } });
  const reg = []; let calls = 0;
  apply(mkCtx(reg), { ledgerFile: join(dir, 'e1.jsonl'), capabilities: {}, look: async () => { calls += 1; return { ok: true, items: [{ id: 'v' + calls, url: 'https://www.bilibili.com/video/v' + calls, title: 'T', durationSec: 90 }] }; }, lookState: { day: DAY, used: 0, riskUntil: 0, riskHalved: false }, lookDay: DAY, lookSeen: [] });
  assert.equal(reg.length, 11); assert.deepEqual(reg.map((x) => x.name), [...PERCH_TOOLS]);
  const r = await reg.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'look1' }); assert.deepEqual([r.ok, calls, r.items.length, r.state.used], [true, 1, 1, 1]);
  const reg2 = []; apply(mkCtx(reg2), { ledgerFile: join(dir, 'e2.jsonl'), capabilities: {} });
  const r2 = await reg2.find((x) => x.name === 'perch_look').execute({ source: 'douyin', what: 'hot' }, { callId: 'look2' }); assert.deepEqual(whyOf(r2), { ok: false, why: 'collect-failed' });
  const reg3 = []; let req3 = null;
  apply(mkCtx(reg3), { ledgerFile: join(dir, 'e3.jsonl'), capabilities: {}, lookQuota: '6', look: async (x) => { req3 = x; return { ok: true, items: [] }; } });
  const r3 = await reg3.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home' }, { callId: 'look3' });
  assert.deepEqual([r3.ok, r3.state.day, r3.state.used, req3.limit], [true, new Date().toISOString().slice(0, 10), 1, 10]);
  const reg4 = []; let n4 = 0;
  const cfg4 = { ledgerFile: join(dir, 'e4.jsonl'), capabilities: {}, lookState: { day: DAY, used: 0, riskUntil: 0, riskHalved: false }, lookDay: DAY, lookSeen: [], look: async () => { n4 += 1; return { ok: true, items: [{ id: 'a', url: 'https://www.bilibili.com/video/a', durationSec: 60 }, { id: 'b', url: 'https://www.bilibili.com/video/b', durationSec: 60 }] }; } };
  apply(mkCtx(reg4), cfg4); const t4 = reg4.find((x) => x.name === 'perch_look');
  const r4 = await t4.execute({ source: 'bilibili', what: 'home', limit: 1 }, { callId: 'look4' }); const r5 = await t4.execute({ source: 'bilibili', what: 'home', limit: 1 }, { callId: 'look5' });
  assert.deepEqual([r4.items.map((x) => x.id), r4.seenIds, r4.state.used], [['a'], ['u:https://www.bilibili.com/video/a'], 1]); assert.deepEqual([r5.items.map((x) => x.id), r5.state.used, n4], [['b'], 2, 2]);
  const reg5 = []; apply(mkCtx(reg5), cfg4); const iso = await reg5.find((x) => x.name === 'perch_look').execute({ source: 'bilibili', what: 'home', limit: 1 }, { callId: 'look6' });
  assert.deepEqual([iso.state.used, iso.seenIds], [1, ['u:https://www.bilibili.com/video/a']]);
});
