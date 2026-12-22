import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe, writeDiary, writeNote } from '../../src/capture.js';
import { tombstoneEvent } from '../../src/amend.js';
import { readEvents } from '../../src/snapshot.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';
import { createRoomStore } from '../../src/roomtx.js';

// 第 7 层端到端联调：真实 plugin/index.js + 假 ctx + 真实临时账本（只走真实路由 handler / 工具 execute）。
const PATHS = ['/perch/api/entry', '/perch/api/host-compat', '/perch/api/today', '/perch/api/bodies', '/perch/api/overview', '/perch/api/revisions',
  '/perch/api/sources', '/perch/api/memory-status', '/perch/api/catalog', '/perch/api/catalog-ref', '/perch/api/graph', '/perch/api/qq-status', '/perch/assets', '/perch/api/settings',
  '/perch/api/owner-notes', '/perch/api/owner-notes/read', '/perch/api/owner-dm', '/perch/api/owner-dm/audit', '/perch/api/owner-amend', '/perch/api/owner-alias', '/perch/api/diaries', '/perch/api/lifecycle', '/perch/api/migrate', '/perch/api/lifecycle/reset/prepare', '/perch/api/lifecycle/reset', '/perch/api/lifecycle/delete/prepare', '/perch/api/lifecycle/delete', '/perch/api/lifecycle/status', '/perch/api/health', '/perch/api/restart', '/perch/api/restart-status',
  '/perch/api/help', '/perch/api/about', '/perch/api/diagnostic-preview', '/perch/api/diagnostic-export', '/perch/api/issue-url',
  '/perch/api/login/status', '/perch/api/login/bilibili/begin', '/perch/api/login/bilibili/cancel', '/perch/api/login/douyin/open',
  '/perch/api/stickers', '/perch/api/stickers/import', '/perch/api/stickers/delete', '/perch/api/assets-status'];
const DAY = '2026-12-16';
const NOW = () => new Date('2026-12-16T04:00:00Z');
const PUB = 'PUBLIC_SAY_BODY_9', PRIV = 'PRIVATE_BODY_9', OBS = 'OBS_BODY_9', REV = 'REVISE_BODY_9', DIARY = 'DIARY_BODY_9';

function tmpDir(t) { const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-uiint-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; }
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
function jsonOf(res) {
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['cache-control'], 'no-store');
  return JSON.parse(res.body);
}

function host(file, dir) {
  const seen = { routes: [], registered: [], guards: [], restricts: [], listeners: {}, disposers: [], disposed: 0 };
  const off = () => { seen.disposed += 1; };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools: { register(tool) { seen.registered.push(tool); return off; }, guard(fn) { seen.guards.push(fn); return off; }, restrict(x) { seen.restricts.push(x); return off; } },
    on(name, fn) { seen.listeners[name] = fn; return off; },
    effect(fn) { const d = fn(); seen.disposers.push(d); return d; },
  };
  apply(ctx, { ledgerFile: file, indexFile: path.join(dir, 'idem.jsonl'), workspaceRoot: dir, instanceId: 'inst-ui', capabilities: { web: true, files: true } });
  const routes = Object.fromEntries(seen.routes.map((r) => [r.path, r]));
  const get = (url) => { const res = freshRes(); routes[url.split('?')[0]].handler({ method: 'GET', url }, res); return jsonOf(res); };
  const tool = (name) => seen.registered.find((x) => x.name === name);
  return { seen, routes, get, tool };
}

test('装配：假 ctx 上 34 条路由 + 工具/监听器，空账本 entry first，disposer 清理计数', (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const { seen, routes, get } = host(file, dir);
  assert.equal(existsSync(file), false, '路由注册阶段不建账本');
  assert.deepEqual(seen.routes.map((r) => r.path), PATHS);
  assert.equal(seen.routes.length, 44);
  for (const r of seen.routes) { assert.equal(r.kind, 'exact'); assert.notEqual(r.auth, 'anonymous'); assert.equal(typeof r.handler, 'function'); }
  const entry = get('/perch/api/entry');
  assert.deepEqual(entry, { ok: true, mode: 'first', show: true, reason: 'no-binding', target: null, openSession: null, stop: null });
  assert.equal(seen.registered.length, 11);
  assert.deepEqual(seen.registered.map((x) => x.name), [...PERCH_TOOLS]);
  assert.equal(seen.guards.length, 1);
  assert.equal(seen.restricts.length, 0); // 2026-12-18 真机 bug：restrict scope 级掩码污染宿主 → 不再调用
  assert.equal(typeof seen.listeners['tools/result'], 'function');
  assert.equal(typeof seen.listeners['agent/created'], 'function');
  assert.equal(typeof seen.listeners['session/event'], 'function', 'DSH 绑定会话消息自动入账监听器');
  assert.equal(seen.disposers.length, 46);
  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.disposed, 59, '44 路由（含 wire/7a owner-alias + R1 diaries + lifecycle + migrate + lifecycle 5 条）+ guard + 11 工具 + tools/result + session/event + agent/created 监听器（ctx.on 的 off 不挂 disposers 数组，但清理计数含它们；core-229 bootstrap 重试 effect 的清理不计入这些 off）');
  assert.equal(existsSync(file), false, '只读路由不写账本');
});

test('端到端：today/overview/bodies/revisions/sources/memory-status/catalog/catalog-ref/graph 跨模块数据流 + 私聊隔离', (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const h = host(file, dir);
  // 固定 2026-12-16T04:00Z 写：owner 可见 say / observe / revise / diary + person 私聊。
  const say = herSpeak({ file, body: PUB, id: 'ev-say', now: NOW });
  const obs = observe({ file, from: { kind: 'world' }, body: OBS, now: NOW });
  herSpeak({ file, body: PRIV, id: 'ev-p1', audience: { kind: 'person', id: 'p1' }, now: NOW });
  const rev = writeNote({ file, kind: 'revise', body: REV, refs: [say.id], verdict: 'refined', id: 'ev-rev', now: NOW });
  const diary = writeDiary({ file, body: DIARY, id: 'ev-diary', now: NOW });
  assert.equal(readEvents(file).length, 5);

  // today（UTC 本地日）：只含 owner 可见事件；私聊不出现、不泄漏正文。
  const today = h.get(`/perch/api/today?date=${DAY}&tz=UTC`);
  assert.equal(today.ok, true); assert.equal(today.state, 'ready'); assert.equal(today.coverage, 'complete');
  assert.equal(today.range.date, DAY); assert.equal(today.range.timeZone, 'UTC');
  const todayIds = today.items.map((x) => x.id);
  assert.deepEqual(todayIds, [say.id, obs.id, rev.id, diary.id], '今天页按 ts 升序含 4 条 owner 可见事件（含日记；实测口径）');
  assert.ok(!todayIds.includes('ev-p1'));
  assert.ok(!JSON.stringify(today).includes(PRIV), '今天页不得泄漏私聊正文');
  assert.equal(today.items.find((x) => x.id === rev.id).action, 'think');

  // overview：events = owner 可见且非日记数（3），私聊不计；core-183 起日记不参与派生。
  const ov = h.get('/perch/api/overview');
  assert.equal(ov.ok, true); assert.equal(ov.overview.events, 3);
  assert.deepEqual(ov.overview.byAction, { say: 1, see: 1, think: 1, do: 0 });
  assert.equal(ov.overview.noAction, 0);
  assert.equal(ov.overview.firstTs, '2026-12-16T04:00:00.000Z');

  // bodies：私聊 id → missing；diary 是 owner audience → 实测返回正文（readBodies 不做 diary 过滤）。
  const b1 = h.get(`/perch/api/bodies?ids=${say.id},ev-p1,${diary.id},ev-gone`);
  assert.equal(b1.ok, true);
  assert.deepEqual(b1.items.map((x) => x.id), [say.id, diary.id]);
  assert.deepEqual(b1.missing, ['ev-p1', 'ev-gone']);
  assert.equal(b1.items[0].body, PUB);
  assert.equal(b1.items[1].body, DIARY, '日记对 owner 可见（现实现）');
  assert.ok(!JSON.stringify(b1).includes(PRIV), 'bodies 不得泄漏私聊正文');

  // revisions 含 revise；sources items/missing 正确（不可见与不存在合流进 missing）。
  const rv = h.get('/perch/api/revisions');
  assert.equal(rv.ok, true); assert.deepEqual(rv.revisions, [{ id: rev.id, ts: '2026-12-16T04:00:00.000Z', refs: [say.id] }]);
  const src = h.get(`/perch/api/sources?ids=${say.id},ev-p1,${rev.id},ev-gone`);
  assert.equal(src.ok, true);
  assert.deepEqual(src.items.map((x) => x.id), [say.id, rev.id]);
  assert.deepEqual(src.missing, ['ev-p1', 'ev-gone']);
  assert.deepEqual(src.items.map((x) => x.type), ['utterance', 'revise']);
  assert.ok(!JSON.stringify(src).includes(PRIV));

  const mem = h.get('/perch/api/memory-status');
  assert.equal(mem.ok, true);
  assert.deepEqual(Object.keys(mem.status).sort(), ['almostSolidified', 'cold', 'contradictions']);
  assert.deepEqual(mem.summary, { cold: 0, almostSolidified: 0, contradictions: 0 });
  assert.equal(mem.overview.events, 3);

  const cat = h.get('/perch/api/catalog');
  assert.equal(cat.ok, true);
  assert.deepEqual(cat, { ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
  assert.deepEqual(h.get('/perch/api/catalog-ref?ref=missing'), { ok: false, kind: null, id: null, entry: null });
  assert.deepEqual(h.get('/perch/api/catalog-ref'), { ok: false, reason: 'bad-request' });

  // graph：当日切片 ok、memory 节点只来自可见且非日记事件，含当日条目，不含私聊/日记节点/正文。
  const g = h.get(`/perch/api/graph?date=${DAY}&tz=UTC`);
  assert.equal(g.ok, true);
  assert.equal(g.range.date, DAY); assert.equal(g.range.timeZone, 'UTC');
  const memIds = g.nodes.filter((n) => n.kind === 'memory').map((n) => n.id).sort();
  assert.deepEqual(memIds, [say.id, obs.id, rev.id].sort());
  assert.ok(!g.nodes.some((n) => n.id === diary.id), '星图切片不含日记');
  assert.equal(g.stats.byKind.memory, 3);
  assert.ok(g.nodes.some((n) => n.id === say.id && n.kind === 'memory' && n.ts === '2026-12-16T04:00:00.000Z'));
  assert.ok(!g.nodes.some((n) => n.id === 'ev-p1'));
  assert.ok(!JSON.stringify(g).includes(PRIV));
  assert.ok(g.edges.some((e) => e.kind === 'revision' && e.from === say.id && e.to === rev.id));
  assert.ok(g.edges.some((e) => e.kind === 'source' && e.from === say.id && e.to === rev.id));
  assert.equal(g.truncated, false);
  // 路由只读：这一串查询前后账本字节数不变。
  const before = readFileSync(file, 'utf8');
  h.get('/perch/api/overview'); h.get(`/perch/api/today?date=${DAY}&tz=UTC`); h.get(`/perch/api/bodies?ids=${say.id}`);
  assert.equal(readFileSync(file, 'utf8'), before, 'GET 路由不写账本');
});

test('工具 execute：perch_remember / perch_read(text) / perch_diary 真实写账，overview 逐一 +1', async (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const h = host(file, dir);
  herSpeak({ file, body: PUB, id: 'ev-say', now: NOW });
  const base = h.get('/perch/api/overview').overview.events;
  assert.equal(base, 1);

  const rem = await h.tool('perch_remember').execute({ text: 'REMEMBER_BODY_9', kind: 'judgment' }, { callId: 'c-rem' });
  assert.deepEqual(rem, { ok: true, written: true, eventId: 'c-rem:result' });
  assert.equal(h.get('/perch/api/overview').overview.events, base + 1);
  const remEv = readEvents(file).find((e) => e.id === 'c-rem:result');
  assert.equal(remEv.type, 'judgment'); assert.equal(remEv.body, 'REMEMBER_BODY_9');

  const rd = await h.tool('perch_read').execute({ text: 'READ_TEXT_BODY_9' }, { callId: 'c-read' });
  assert.equal(rd.ok, true); assert.equal(rd.source_type, 'text'); assert.equal(rd.text, 'READ_TEXT_BODY_9');
  assert.equal(h.get('/perch/api/overview').overview.events, base + 2);
  const rdEv = readEvents(file).find((e) => e.id === rd.seenId);
  assert.equal(rdEv.type, 'see'); assert.equal(rdEv.body, 'READ_TEXT_BODY_9'); assert.equal(rdEv.audience.kind, 'owner');

  const td = await h.tool('perch_diary').execute({ text: 'TOOL_DIARY_BODY_9' }, { callId: 'c-diary' });
  assert.deepEqual(td, { ok: true, written: true, eventId: 'c-diary:result' });
  assert.equal(h.get('/perch/api/overview').overview.events, base + 2, '日记不计入派生 overview');
  const dEv = readEvents(file).find((e) => e.id === 'c-diary:result');
  assert.equal(dEv.type, 'think'); assert.deepEqual(dEv.tags, ['diary']); assert.equal(dEv.audience.kind, 'owner');
  const dDay = dEv.ts.slice(0, 10);
  const today = h.get(`/perch/api/today?date=${dDay}&tz=UTC`);
  assert.equal(today.ok, true);
  // 现实现：日记（owner 可见的 think）会计入今天页，readToday 不做 diary 过滤。
  assert.ok(today.items.some((x) => x.id === 'c-diary:result'), '实测：工具写日记后今天页含该条目');
});

test('删除：amend.tombstoneEvent 后 overview 仍计目标且审计可见，bodies 该 id 不返回原正文', (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const h = host(file, dir);
  const say = herSpeak({ file, body: PUB, id: 'ev-say', now: NOW });
  const obs = observe({ file, from: { kind: 'world' }, body: OBS, now: NOW });
  const targetSeq = readEvents(file).find((e) => e.id === obs.id).seq;
  const before = h.get('/perch/api/overview').overview;
  assert.equal(before.events, 2);

  const tb = tombstoneEvent({ file, targetSeq, reason: 'privacy', by: 'owner', confirm: true, now: NOW });
  assert.equal(tb.targetSeq, targetSeq);
  assert.equal(tb.audit.type, 'deleted'); assert.deepEqual(tb.audit.refs, [obs.id]);
  const rows = readEvents(file);
  const gone = rows.find((e) => e.id === obs.id);
  assert.equal(gone.body, '', '墓碑：目标行正文已清空');
  assert.equal(typeof gone.body_hash, 'string'); assert.ok(gone.body_hash.length > 0, 'body_hash 保留');

  // 实测：墓碑行仍在账本且 seq 完整 → overview 照计；追加的 deleted 审计是 owner 可见事件 → events +1、noAction +1。
  const after = h.get('/perch/api/overview');
  assert.equal(after.ok, true);
  assert.equal(after.overview.events, before.events + 1);
  assert.equal(after.overview.noAction, 1);
  assert.equal(after.overview.byAction.see, before.byAction.see);
  assert.ok(!JSON.stringify(after).includes(OBS));

  // bodies：该 id 仍是可见条目 → 不在 missing，但 body 为空串（不含原正文）。
  const b = h.get(`/perch/api/bodies?ids=${obs.id},${say.id}`);
  assert.equal(b.ok, true);
  assert.deepEqual(b.missing, []);
  assert.deepEqual(b.items.map((x) => x.id), [obs.id, say.id]);
  assert.equal(b.items[0].body, '');
  assert.equal(b.items[1].body, PUB);
  assert.ok(!JSON.stringify(b).includes(OBS), '删除后任何路由不得再返回原正文');
  const tg = h.get(`/perch/api/today?date=${DAY}&tz=UTC`);
  assert.ok(!JSON.stringify(tg).includes(OBS));
});

test('批读限：bodies ids 50 个 → ok:true；51 个 → {ok:false, reason:bad-request}', (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const h = host(file, dir);
  herSpeak({ file, body: PUB, id: 'ev-say', now: NOW });
  const ids50 = Array.from({ length: 50 }, (_, i) => `x-${i}`);
  const r50 = h.get(`/perch/api/bodies?ids=${ids50.join(',')}`);
  assert.equal(r50.ok, true); assert.ok(Array.isArray(r50.items)); assert.equal(r50.missing.length, 50);
  const r51 = h.get(`/perch/api/bodies?ids=${[...ids50, 'x-50'].join(',')}`);
  assert.deepEqual(r51, { ok: false, reason: 'bad-request' });
  const r50real = h.get(`/perch/api/bodies?ids=${[...ids50.slice(1), 'ev-say'].join(',')}`);
  assert.equal(r50real.ok, true); assert.equal(r50real.items.length, 1); assert.equal(r50real.items[0].id, 'ev-say');
});

test('宿主感知：ctx.on 收集的 tools/result 监听器收到 read 成功结果 → 写 see，overview +1', async (t) => {
  const dir = tmpDir(t), file = path.join(dir, 'events.jsonl');
  const h = host(file, dir);
  await createRoomStore({ root: dir }).bind('perch-main', 'her-session-1', 1);
  herSpeak({ file, body: PUB, id: 'ev-say', now: NOW });
  const fire = h.seen.listeners['tools/result'];
  assert.equal(typeof fire, 'function');
  const before = h.get('/perch/api/overview').overview;
  fire({ name: 'read', callId: 'host-r0', arguments: { path: 'a.txt' } }, { isError: false, value: 'NO_SESSION' });
  fire({ name: 'read', callId: 'host-r0b', arguments: { path: 'a.txt' }, agent: { id: 'other-session' } }, { isError: false, value: 'OTHER_SESSION' });
  assert.equal(h.get('/perch/api/overview').overview.events, before.events, '缺会话 id 或非她的会话不记');
  fire({ name: 'read', callId: 'host-r1', arguments: { path: 'a.txt' }, agent: { id: 'her-session-1' } }, { isError: false, value: 'HOST_CONTENT_9' });
  const after = h.get('/perch/api/overview').overview;
  assert.equal(after.events, before.events + 1);
  assert.equal(after.byAction.see, before.byAction.see + 1);
  const seenEv = readEvents(file).at(-1);
  assert.equal(seenEv.type, 'see'); assert.equal(seenEv.source.kind, 'world');
  assert.deepEqual(seenEv.tags, ['host-see']); assert.equal(seenEv.audience.kind, 'owner');
  assert.ok(seenEv.body.includes('HOST_CONTENT_9'));
  // 失败结果 / perch_* 不额外入账。
  fire({ name: 'read', callId: 'host-r2', arguments: {} }, { isError: true, error: { message: 'x' } });
  fire({ name: 'perch_read', callId: 'host-r3', arguments: {} }, { isError: false, value: 'NO' });
  assert.equal(h.get('/perch/api/overview').overview.events, after.events);
  assert.equal(readEvents(file).length, after.events);
});
