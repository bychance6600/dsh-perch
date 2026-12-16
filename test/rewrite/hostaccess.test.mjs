import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak } from '../../src/capture.js';
import { ownerReviewAccess, eventAccessible, eventScope, filterAccessible, readerForRequest, toolAccessForConversation, toolScopesForConversation } from '../../src/hostaccess.js';
import { perchRecall, perchRemember } from '../../src/toolnotes.js';
const NOW = () => new Date('2026-12-16T12:00:00Z');
const tmp = (t, tag) => { const dir = mkdtempSync(join(tmpdir(), `perch-ha-${tag}-`)); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const R = (viewer, instanceId) => ({ viewer, instanceId, defaultScopes: viewer === 'owner' ? ['public', 'owner'] : ['public'] });
test('readerForRequest：peer 优先/未认证不回落/config 宿主身份/不认页面自报与 grants', () => {
  const cfg = { authenticated: true, viewer: 'owner', instanceId: 'i-cfg', page: { authenticated: true, viewer: 'guest', instanceId: 'evil' } };
  assert.deepEqual(readerForRequest({ authenticated: true, viewer: 'guest', instanceId: 'p1' }, cfg), { reader: R('guest', 'p1') });
  assert.deepEqual(readerForRequest({ principal: { authenticated: true, viewer: 'owner', instanceId: 'p2' } }, cfg), { reader: R('owner', 'p2') });
  assert.equal(readerForRequest({ authenticated: false, viewer: 'owner', instanceId: 'p3' }, cfg), null, 'peer 未认证不回退 config');
  assert.equal(readerForRequest({ principal: { authenticated: false, viewer: 'owner', instanceId: 'p3' } }, cfg), null);
  for (const bad of [{ authenticated: true, viewer: 'owner', instanceId: '  ' }, { authenticated: true, viewer: 'boss', instanceId: 'p4' }, 'owner']) assert.equal(readerForRequest(bad, cfg), null);
  assert.deepEqual(readerForRequest(undefined, { hostContext: { authenticated: true, viewer: 'guest', instanceId: 'h1' } }).reader, R('guest', 'h1'));
  assert.equal(readerForRequest(null, { hostContext: { authenticated: false, viewer: 'owner', instanceId: 'h1' } }), null);
  assert.equal(readerForRequest(null, { authenticated: false, viewer: 'owner', instanceId: 'x' }), null, 'config.authenticated:false → null');
  assert.equal(readerForRequest(null, { authenticated: false, hostContext: { authenticated: true, viewer: 'owner', instanceId: 'i1' } }), null, 'authenticated:false 优先于 hostContext');
  assert.deepEqual(readerForRequest(null, { page: { authenticated: true, viewer: 'guest', instanceId: 'evil' } }).reader, R('owner', 'dsh-perch'));
  assert.equal(readerForRequest(null, { viewer: 'guest', instanceId: 'g1' }).reader.viewer, 'guest');
  assert.deepEqual(readerForRequest(null, { instanceId: 'i9', grants: [{ viewer: 'owner', instanceId: 'i9', scopes: ['person:p1'], purpose: 'x', expiresAt: 9e15 }] }).reader, R('owner', 'i9'));
});
test('readerForRequest：DSH peer 形状 principal.kind（owner/guest/user/未知）且 fail-closed', () => {
  const cfg = { instanceId: 'i-dsh', page: { kind: 'owner', instanceId: 'evil' } };
  assert.deepEqual(readerForRequest({ principal: { kind: 'owner' } }, cfg), { reader: R('owner', 'i-dsh') });
  assert.deepEqual(readerForRequest({ principal: { kind: 'owner' } }), { reader: R('owner', 'dsh-perch') });
  assert.deepEqual(readerForRequest({ principal: { kind: 'owner' }, id: 'x' }, cfg), { reader: R('owner', 'i-dsh') });
  assert.deepEqual(readerForRequest({ principal: { kind: 'owner' } }, { instanceId: '  ' }), { reader: R('owner', 'dsh-perch') });
  assert.deepEqual(readerForRequest({ principal: { kind: 'guest' } }, cfg), { reader: R('guest', 'i-dsh') });
  assert.deepEqual(readerForRequest({ principal: { kind: 'user' } }), { reader: R('guest', 'dsh-perch') });
  for (const bad of [{ principal: { kind: 'other' } }, { principal: {} }, { principal: { kind: '' } }, { principal: { kind: 7 } },
    { principal: { kind: 'owner', authenticated: false } }, { principal: { kind: 'guest', authenticated: false } },
    { principal: { viewer: 'owner' } }, {}, [], 'owner']) {
    assert.equal(readerForRequest(bad, cfg), null, JSON.stringify(bad));
  }
  assert.equal(readerForRequest({ authenticated: false, principal: { kind: 'owner' } }, cfg), null);
  assert.equal(readerForRequest({ principal: { kind: 'owner' }, authenticated: false }, cfg), null);
  assert.equal(readerForRequest({ principal: { kind: 'guest' }, authenticated: false }, cfg), null);
  assert.deepEqual(readerForRequest({ authenticated: true, viewer: 'owner', instanceId: 'i1' }, cfg), { reader: R('owner', 'i1') });
  assert.deepEqual(readerForRequest({ principal: { authenticated: true, viewer: 'guest', instanceId: 'i2' } }, cfg), { reader: R('guest', 'i2') });
  assert.equal(readerForRequest(null, { authenticated: false, instanceId: 'i-dsh' }), null);
  assert.deepEqual(readerForRequest(null, cfg).reader, R('owner', 'i-dsh'));
  assert.deepEqual(readerForRequest(undefined, { hostContext: { authenticated: true, viewer: 'guest', instanceId: 'h1' } }).reader, R('guest', 'h1'));
  assert.deepEqual(readerForRequest(null, { hostContext: { authenticated: true, viewer: 'owner', instanceId: 'h2' } }).reader, R('owner', 'h2'));
});
test('toolScopesForConversation / toolAccessForConversation / filterAccessible', () => {
  assert.deepEqual(toolScopesForConversation(undefined), ['public', 'owner']);
  assert.deepEqual(toolScopesForConversation(null), ['public', 'owner']);
  assert.deepEqual(toolScopesForConversation({ kind: 'owner' }), ['public', 'owner']);
  assert.deepEqual(toolScopesForConversation({ kind: 'person', id: 'p1' }), ['person:p1']);
  assert.deepEqual(toolScopesForConversation({ kind: 'group', id: 'g1' }), ['group:g1']);
  for (const bad of [{}, { kind: 'person' }, { kind: 'person', id: '' }, { kind: 'group', id: '  ' }, { kind: 'public' }, { kind: 'x', id: 'p1' }, 'owner', 5, []]) assert.deepEqual(toolScopesForConversation(bad), [], JSON.stringify(bad));
  assert.deepEqual(toolAccessForConversation({ kind: 'person', id: 'p1' }, { viewer: 'owner', instanceId: 'i1' }), { ok: true, allowedScopes: ['person:p1'], reader: R('owner', 'i1') });
  assert.deepEqual(toolAccessForConversation({ kind: 'bad' }), { ok: false, why: 'no-scope' });
  assert.equal(toolAccessForConversation({ kind: 'group', id: 'g1' }, { viewer: 'owner', instanceId: '' }).ok, false);
  assert.equal(toolAccessForConversation({ kind: 'group', id: 'g1' }, { viewer: 'boss', instanceId: 'i1' }).ok, false);
  const evs = [{ id: 'o', audience: { kind: 'owner' } }, { id: 'pub', audience: { kind: 'public' } }, { id: 'p1', audience: { kind: 'person', id: 'p1' } }, { id: 'p2', audience: { kind: 'person', id: 'p2' } }, { id: 'g1', audience: { kind: 'group', id: 'g1' } }, { id: 'bad', audience: { kind: 'person', id: '' } }, null, 7];
  const ids = (xs) => xs.map((e) => e.id);
  assert.equal(eventScope(evs[2]), 'person:p1'); assert.equal(eventScope(null), null);
  assert.deepEqual(ids(filterAccessible(evs, ['person:p1'])), ['p1']);
  assert.deepEqual(ids(filterAccessible(evs, ['public', 'owner'])), ['o', 'pub']);
  assert.deepEqual(ids(filterAccessible(evs, ['group:g1'])), ['g1']);
  assert.deepEqual(filterAccessible(evs, 'public'), []); assert.deepEqual(filterAccessible(evs, null), []); assert.deepEqual(filterAccessible(evs, []), []); assert.deepEqual(filterAccessible('x', ['public']), []);
  assert.equal(eventAccessible(evs[2], ['person:p1']), true); assert.equal(eventAccessible(evs[3], ['person:p1']), false); assert.equal(eventAccessible(evs[5], ['person:']), false);
});
test('toolnotes allowedScopes：perchRecall 只回本受众；perchRemember 跨受众 ref 拒；缺省旧行为不变', (t) => {
  const file = join(tmp(t, 'notes'), 'events.jsonl');
  const own = herSpeak({ file, body: '湖边主人事件', id: 'ev-o', now: NOW });
  const p1 = herSpeak({ file, body: '湖边私聊事件', id: 'ev-p1', audience: { kind: 'person', id: 'p1' }, now: NOW });
  const g1 = herSpeak({ file, body: '湖边群聊事件', id: 'ev-g1', audience: { kind: 'group', id: 'g1' }, now: NOW });
  const deps = (extra = {}) => ({ file, now: NOW, reader: { viewer: 'owner', instanceId: 'i1' }, ...extra });
  const recallIds = (extra) => { const r = perchRecall({ query: '湖边' }, deps(extra)); assert.equal(r.ok, true); return r.items.map((x) => x.id); };
  assert.deepEqual(recallIds({ allowedScopes: ['person:p1'] }), [p1.id]);
  assert.deepEqual(recallIds({ allowedScopes: ['public', 'owner'] }), [own.id]);
  assert.deepEqual(recallIds({ allowedScopes: ['group:g1'] }), [g1.id]);
  assert.deepEqual(recallIds({ allowedScopes: [] }), [], '空 scope fail-closed');
  assert.deepEqual(recallIds(), [own.id], '无 allowedScopes 时旧 reader 口径');
  assert.equal(perchRemember({ text: '想', kind: 'judgment', refs: [p1.id] }, deps({ allowedScopes: ['person:p1'], toolUseId: 't1' })).ok, true);
  assert.equal(perchRemember({ text: '想', kind: 'judgment', refs: [own.id] }, deps({ allowedScopes: ['person:p1'] })).why, 'bad-refs');
  assert.equal(perchRemember({ text: '想', kind: 'judgment', refs: [p1.id] }, deps()).why, 'bad-refs', '无 allowedScopes：owner 仍看不到 person:*');
});
test('ownerReviewAccess：仅宿主认证 owner；只出 person:* 且筛选正确；查看记录无正文；写不了记录不给查', (t) => {
  const long = `另一句${'字'.repeat(2500)}`;
  const events = [
    { id: 'p1a', ts: '2026-12-16T01:00:00.000Z', type: 'utterance', action: 'say', body: '秘密甲', audience: { kind: 'person', id: 'p1' }, source: { kind: 'user' } },
    { id: 'p1b', ts: '2026-12-16T02:00:00.000Z', type: 'utterance', action: 'say', body: long, audience: { kind: 'person', id: 'p1' }, source: { kind: 'user' } },
    { id: 'p2a', ts: '2026-12-16T01:30:00.000Z', type: 'utterance', action: 'say', body: '秘密乙', audience: { kind: 'person', id: 'p2' }, source: { kind: 'user' } },
    { id: 'own', ts: '2026-12-16T01:15:00.000Z', type: 'utterance', action: 'say', body: '主人事件', audience: { kind: 'owner' }, source: { kind: 'her' } },
    { id: 'grp', ts: '2026-12-16T01:20:00.000Z', type: 'utterance', action: 'say', body: '群事件', audience: { kind: 'group', id: 'g1' }, source: { kind: 'user' } },
    null, { id: 'bad', ts: '2026-12-16T01:00:00.000Z', body: '坏', audience: { kind: 'person', id: '' } },
  ];
  const ownerPeer = { principal: { authenticated: true, viewer: 'owner', instanceId: 'i1' } };
  const now = '2026-12-16T12:00:00.000Z';
  const lines = [];
  const fsOk = { appendFileSync: (file, data) => lines.push({ file, data }) };
  const run = (extra = {}) => ownerReviewAccess({ peer: ownerPeer, events, viewLogFile: 'view-records.jsonl', now, fsImpl: fsOk, ...extra });
  assert.deepEqual(ownerReviewAccess({ peer: { authenticated: true, viewer: 'guest', instanceId: 'i1' }, config: { instanceId: 'i1' }, events, viewLogFile: 'v.jsonl', now, fsImpl: fsOk }), { ok: false, why: 'forbidden' });
  assert.deepEqual(ownerReviewAccess({ config: { authenticated: false }, events, viewLogFile: 'v.jsonl', now, fsImpl: fsOk }), { ok: false, why: 'forbidden' });
  assert.deepEqual(ownerReviewAccess({ config: { authenticated: false, hostContext: { authenticated: true, viewer: 'owner', instanceId: 'i1' } }, events, viewLogFile: 'v.jsonl', now, fsImpl: fsOk }), { ok: false, why: 'forbidden' });
  assert.equal(ownerReviewAccess({ peer: { authenticated: false, viewer: 'owner', instanceId: 'i1' }, config: { viewer: 'owner', instanceId: 'i1' }, events, viewLogFile: 'v.jsonl', now, fsImpl: fsOk }).why, 'forbidden');
  assert.equal(ownerReviewAccess(null).ok, false);
  assert.equal(lines.length, 0, '拒绝时不写查看记录');
  const all = run();
  assert.equal(all.ok, true); assert.equal(all.count, 3);
  assert.deepEqual(all.items.map((x) => x.id), ['p1a', 'p1b', 'p2a'], '只出 person:*，主人/群事件不出');
  assert.deepEqual(Object.keys(all.items[0]).sort(), ['action', 'audience', 'body', 'id', 'source', 'ts', 'type']);
  assert.equal(all.items[1].body, long, '主人专页正文不截断');
  assert.deepEqual(JSON.parse(lines.at(-1).data), { ts: now, viewer: 'owner', filters: {}, count: 3 });
  assert.ok(!lines.at(-1).data.includes('秘密') && !lines.at(-1).data.includes('字'.repeat(10)), '查看记录不记正文');
  run({ now: '2026-12-16T12:00:00+08:00' });
  assert.equal(JSON.parse(lines.at(-1).data).ts, '2026-12-16T04:00:00.000Z', 'ts 规范化为 ISO UTC');
  run({ now: 'not-a-date' });
  assert.match(JSON.parse(lines.at(-1).data).ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, '坏 now 落合法 ISO 默认');
  assert.deepEqual(run({ filters: { from: '2026-12-16T01:30:00.000Z', to: '2026-12-16T02:00:00.000Z' } }).items.map((x) => x.id), ['p1b', 'p2a']);
  assert.deepEqual(run({ filters: { personId: 'p1' } }).items.map((x) => x.id), ['p1a', 'p1b']);
  assert.deepEqual(run({ filters: { keyword: '秘密甲' } }).items.map((x) => x.id), ['p1a']);
  assert.deepEqual(run({ filters: { personId: 'p2', keyword: '秘密' } }).items.map((x) => x.id), ['p2a']);
  assert.deepEqual(run({ filters: { personId: 'p1', from: 1797384600000 } }).items.map((x) => x.id), ['p1b'], 'from 支持毫秒数');
  assert.deepEqual(JSON.parse(lines.at(-1).data).filters, { personId: 'p1', from: 1797384600000 });
  assert.equal(run({ filters: { from: 'not-a-time' } }).ok, false);
  assert.equal(run({ filters: 'x' }).ok, false);
  const before = lines.length;
  assert.deepEqual(run({ fsImpl: { appendFileSync() { throw new Error('disk full'); } } }), { ok: false, why: 'view-log-failed' });
  assert.equal(lines.length, before);
  assert.deepEqual(ownerReviewAccess({ peer: ownerPeer, events, now, fsImpl: fsOk }), { ok: false, why: 'view-log-failed' }, '缺 viewLogFile 不给查');
  assert.deepEqual(ownerReviewAccess({ peer: ownerPeer, events, viewLogFile: '', now, fsImpl: fsOk }), { ok: false, why: 'view-log-failed' });
  const file = join(tmp(t, 'review'), 'view-records.jsonl');
  const real = ownerReviewAccess({ peer: ownerPeer, events, viewLogFile: file, now, filters: { personId: 'p2' } });
  assert.equal(real.ok, true); assert.deepEqual(real.items.map((x) => x.id), ['p2a']);
  const logged = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(logged, [{ ts: now, viewer: 'owner', filters: { personId: 'p2' }, count: 1 }]);
  assert.ok(!readFileSync(file, 'utf8').includes('秘密乙'));
});
test('plugin：读路由第三参 peer 认证；未认证不查账本；toolDeps 不传 grants、allowedScopes 按 conversation', async (t) => {
  const dir = tmp(t, 'plugin'), file = join(dir, 'events.jsonl');
  const own = herSpeak({ file, body: '插件主人事件', id: 'ev-o', now: NOW });
  const p1 = herSpeak({ file, body: '插件私聊事件', id: 'ev-p1', audience: { kind: 'person', id: 'p1' }, now: NOW });
  const boot = (extra = {}) => {
    const seen = { routes: [], tools: [] };
    const ctx = { webServer: { register(r) { seen.routes.push(r); return () => {}; } }, tools: { register(x) { seen.tools.push(x); return () => {}; }, guard() { return () => {}; }, restrict() { return () => {}; } }, effect(fn) { return fn(); } };
    apply(ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, instanceId: 'inst-ha', ...extra });
    const routes = Object.fromEntries(seen.routes.map((r) => [r.path, r]));
    const get = (url, peer) => {
      const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
      routes[url.split('?')[0]].handler({ method: 'GET', url }, res, peer);
      return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null };
    };
    return { get, tool: (name) => seen.tools.find((x) => x.name === name) };
  };
  const h = boot();
  const ownerPeer = { authenticated: true, viewer: 'owner', instanceId: 'inst-ha' };
  const guestPeer = { authenticated: true, viewer: 'guest', instanceId: 'inst-ha' };
  const day = 'date=2026-12-16&tz=UTC';
  const unauth = h.get(`/perch/api/today?${day}`, { authenticated: false, viewer: 'owner', instanceId: 'inst-ha' });
  assert.equal(unauth.status, 200);
  assert.equal(unauth.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(unauth.headers['cache-control'], 'no-store');
  assert.deepEqual(unauth.json, { ok: false, reason: 'unauthenticated' }, 'peer 未认证不回落 config 默认 owner');
  for (const url of [`/perch/api/today?${day}`, '/perch/api/bodies?ids=ev-o', '/perch/api/overview', '/perch/api/revisions', '/perch/api/sources?ids=ev-o',
    '/perch/api/memory-status', '/perch/api/catalog', '/perch/api/catalog-ref?ref=x', `/perch/api/graph?${day}`]) {
    const r = h.get(url, { authenticated: false });
    assert.equal(r.status, 200, url); assert.deepEqual(r.json, { ok: false, reason: 'unauthenticated' }, url);
    assert.ok(!JSON.stringify(r.json).includes('插件'), url);
  }
  const today = h.get(`/perch/api/today?${day}`, ownerPeer);
  assert.equal(today.json.ok, true); assert.ok(today.json.items.some((x) => x.id === own.id));
  assert.ok(!JSON.stringify(today.json).includes('插件私聊事件'));
  const guestToday = h.get(`/perch/api/today?${day}`, guestPeer);
  assert.equal(guestToday.json.ok, true); assert.ok(!guestToday.json.items.some((x) => x.id === own.id), 'guest 默认只见 public');
  const ov = h.get('/perch/api/overview', ownerPeer);
  assert.equal(ov.json.ok, true); assert.equal(ov.json.overview.events, 1);
  assert.equal(h.get('/perch/api/overview').json.ok, true, '缺 peer 时 config 默认宿主集成身份 owner 仍可读（旧测试兼容）');
  const grants = [{ viewer: 'owner', instanceId: 'inst-ha', scopes: ['person:p1'], purpose: 'review', expiresAt: Date.now() + 3600000 }];
  const hGrant = boot({ grants, conversation: undefined });
  const recNoConv = await hGrant.tool('perch_recall').execute({ query: '插件' }, { callId: 'c1' });
  assert.equal(recNoConv.ok, true); assert.deepEqual(recNoConv.items.map((x) => x.id), [own.id], 'grants 不进工具；默认对话只见 public+owner');
  const hPerson = boot({ conversation: { kind: 'person', id: 'p1' } });
  const recP1 = await hPerson.tool('perch_recall').execute({ query: '插件' }, { callId: 'c2' });
  assert.equal(recP1.ok, true); assert.deepEqual(recP1.items.map((x) => x.id), [p1.id], 'person 对话只见该人事件');
  const remP1 = await hPerson.tool('perch_remember').execute({ text: '想', kind: 'judgment', refs: [own.id] }, { callId: 'c3' });
  assert.equal(remP1.ok, false); assert.equal(remP1.why, 'bad-refs');
  const hBadConv = boot({ conversation: { kind: 'group', id: '' } });
  assert.deepEqual((await hBadConv.tool('perch_recall').execute({ query: '插件' }, { callId: 'c4' })).items, [], '坏 conversation → 空 scope fail-closed');
});
