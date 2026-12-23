// R1：她的日记只读接口（纯函数 readDiaries + 真实路由 /perch/api/diaries）。
// 合成账本 + 临时目录；不写正式数据、不触模型、不联网、不调 GitHub。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { readDiaries, DIARY_READ_DEFAULT_LIMIT, DIARY_READ_MAX_LIMIT, DIARY_READ_DEFAULT_MAXLEN } from '../../src/diaryread.js';
import { herSpeak, observe, writeDiary, startEpisode } from '../../src/capture.js';
import { openLedger } from '../../src/ledger.js';
import { tombstoneEvent } from '../../tools/offline/amend.js';

const OWNER = { viewer: 'owner', instanceId: 'o1' };
const GUEST = { viewer: 'guest', instanceId: 'g1' };
const PEER_OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
const PEER_GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
const PEER_UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'x' };
const PATH = '/perch/api/diaries';
const ISO = (m) => new Date(Date.parse('2026-12-10T01:00:00.000Z') + m * 60000).toISOString();
const diaryEv = (id, m, over = {}) => ({
  seq: 1, id, turn_id: 'capture', type: 'think', action: 'think', ts: ISO(m), recorded_at: ISO(m), body: `diary-${id}`,
  refs: [], tags: ['diary'], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  ...over,
});

function freshRes() { return { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } }; }
function host(config) {
  const routes = [];
  const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, config);
  return Object.fromEntries(routes.map((r) => [r.path, r]));
}
async function call(route, method, peer, url = PATH) {
  const res = freshRes();
  await route.handler({ method, url }, res, peer);
  return { status: res.statusCode, headers: res.headers, json: res.body ? JSON.parse(res.body) : null };
}

test('R1 readDiaries：owner-only、只出 owner 可见的日记、非日记/坏行/墓碑不出现、安全字段白名单', () => {
  const events = [
    diaryEv('d1', 1),
    diaryEv('d2', 2, { body: '第二篇' }),
    diaryEv('plain', 3, { tags: [] }), // 普通 think/her
    diaryEv('owner-say', 4, { type: 'utterance', action: 'say', tags: [] }),
    diaryEv('forged-aud', 5, { audience: { kind: 'public', id: null } }), // tags diary 但 audience 不是 owner
    diaryEv('forged-src', 6, { source: { kind: 'owner', person_id: null } }), // 来源不是她
    diaryEv('person', 7, { audience: { kind: 'person', id: 'p1' } }),
    diaryEv('tomb', 8, { tags: ['diary', 'tombstone'] }),
    diaryEv('deleted-type', 9, { type: 'deleted' }),
    diaryEv('derived', 10, { type: 'derived' }),
    diaryEv('hidden-invalidated', 11),
    diaryEv('bad-ts', 12, { ts: 'not-a-date' }),
    diaryEv('bad-body', 13, { body: 42 }),
    diaryEv('empty-body', 14, { body: '   ' }),
    diaryEv('secret', 15, { tags: ['diary', 'secret:top-secret'] }),
    diaryEv('dup', 0, { ts: ISO(2) }),
    null, 42, 'x',
    { type: 'derived-invalidated', refs: ['hidden-invalidated'], source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, tags: [], ts: ISO(20) },
    { type: 'deleted', refs: ['d2'], source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, tags: [], ts: ISO(21) },
  ];
  const snapshot = JSON.stringify(events);
  const throwing = diaryEv('thrower', 99); Object.defineProperty(throwing, 'tags', { get() { throw new Error('boom'); }, enumerable: true });
  events.push(throwing);
  const r = readDiaries(events, OWNER);
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ['items', 'ok']);
  // d2 被 deleted 引用 → 排除；tomb 标签 / deleted 类型 / derived / 失效 / 坏行排除；d1、secret、dup 保留（ts 倒序：secret 01:15、dup 01:02、d1 01:01）。
  assert.deepEqual(r.items.map((x) => x.id), ['secret', 'dup', 'd1']);
  for (const it of r.items) {
    assert.deepEqual(Object.keys(it), ['id', 'ts', 'body', 'truncated']);
    assert.equal(typeof it.body, 'string'); assert.equal(typeof it.truncated, 'boolean'); assert.equal(typeof it.ts, 'string');
  }
  assert.deepEqual(r.items[0], { id: 'secret', ts: ISO(15), body: 'diary-secret', truncated: false });
  assert.equal(JSON.stringify(r).includes('secret:top'), false, '不泄 tags');
  assert.equal(JSON.stringify(r).includes('"tags"'), false);
  assert.equal(JSON.stringify(events.slice(0, -1)), snapshot, '不改入参');
  // 同 ts：账本后出现的排前（dup 在 d2 同一时刻但 d2 已删；另造一组验证稳定倒序）。
  const tie = readDiaries([diaryEv('a', 5), diaryEv('b', 5), diaryEv('late', 9), diaryEv('early', 1)], OWNER);
  assert.deepEqual(tie.items.map((x) => x.id), ['late', 'b', 'a', 'early']);
  // 空 → []。
  assert.deepEqual(readDiaries([], OWNER), { ok: true, items: [] });
});

test('R1 readDiaries：权限/坏参/上限/截断/坏 reader 与坏数组', () => {
  const events = [diaryEv('d1', 1), diaryEv('d2', 2)];
  for (const bad of [null, undefined, {}, { viewer: 'guest', instanceId: 'g1' }, { viewer: 'owner', instanceId: '  ' }, { viewer: 'owner', instanceId: 5 }, 'owner', { viewer: 'owner' }]) {
    assert.deepEqual(readDiaries(events, bad), { ok: false, why: 'forbidden' }, JSON.stringify(bad));
  }
  { const r = Proxy.revocable(OWNER, {}); r.revoke(); assert.deepEqual(readDiaries(events, r.proxy), { ok: false, why: 'forbidden' }); }
  for (const bad of [null, undefined, 'x', 5, {}, { events: [] }]) assert.deepEqual(readDiaries(bad, OWNER), { ok: false, why: 'bad-args' });
  for (const bad of [{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { limit: '5' }, { limit: 201 }, { limit: Infinity }, { maxLen: 0 }, { maxLen: -2 }, { maxLen: '5' }, { maxLen: 1.5 }]) {
    assert.equal(readDiaries(events, OWNER, bad).ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(readDiaries(events, OWNER, { limit: 1 }).items.map((x) => x.id), ['d2']);
  assert.equal(readDiaries(events, OWNER, { limit: DIARY_READ_MAX_LIMIT }).ok, true);
  // 默认最多 100 条；ts 倒序取最新 100。
  const many = Array.from({ length: 105 }, (_, i) => diaryEv('n' + i, i));
  const def = readDiaries(many, OWNER);
  assert.equal(def.ok, true); assert.equal(def.items.length, 100); assert.equal(DIARY_READ_DEFAULT_LIMIT, 100);
  assert.equal(def.items[0].id, 'n104'); assert.equal(def.items[99].id, 'n5');
  assert.equal(readDiaries(many, OWNER, { limit: DIARY_READ_MAX_LIMIT }).items.length, 105);
  // 截断标记 + 只截正文。
  const long = readDiaries([diaryEv('long', 1, { body: '字'.repeat(2100) })], OWNER);
  assert.equal(long.items[0].truncated, true); assert.equal(long.items[0].body.length, DIARY_READ_DEFAULT_MAXLEN);
  assert.equal(long.items[0].truncated, long.items[0].body.length < 2100);
  const short = readDiaries([diaryEv('long', 1, { body: '字'.repeat(2000) })], OWNER);
  assert.equal(short.items[0].truncated, false); assert.equal(short.items[0].body.length, 2000);
  const custom = readDiaries([diaryEv('long', 1, { body: 'abcdefghij' })], OWNER, { maxLen: 4 });
  assert.deepEqual(custom.items[0], { id: 'long', ts: ISO(1), body: 'abcd', truncated: true });
  // 坏 options / 坏 events 永不抛。
  for (const o of [null, 5, 'x']) assert.doesNotThrow(() => readDiaries(events, OWNER, o));
  assert.doesNotThrow(() => readDiaries([{ get id() { throw new Error('x'); }, tags: ['diary'], source: { kind: 'her' }, audience: { kind: 'owner' }, ts: ISO(1), body: 'x' }], OWNER));
});

test('R1 路由：/perch/api/diaries exact、owner-only、倒序安全字段、不写账本、不改派生', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-diaries-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const at = (m) => () => new Date(Date.parse('2026-12-10T01:00:00.000Z') + m * 60000);
  herSpeak({ file, body: '她的一句普通话', id: 'ev-say', now: at(0) });
  observe({ file, from: { kind: 'world' }, body: '她看见的普通事', id: 'ev-see', now: at(1) });
  const d1 = writeDiary({ file, body: '第一篇日记', id: 'ev-d1', now: at(2) });
  const d2 = writeDiary({ file, body: '第二篇日记，带秘密词 SECRET-DIARY', id: 'ev-d2', now: at(3) });
  // 别人私聊（person audience）+ 别的普通 think/her —— 都不应出现在日记清单。
  herSpeak({ file, body: '别人的私聊', id: 'ev-priv', audience: { kind: 'person', id: 'p1' }, now: at(4) });
  openLedger({ file }).append({ id: 'ev-think', turn_id: 'capture', type: 'think', action: 'think', ts: ISO(5), body: '普通想法不是日记', refs: [], tags: [], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const before = readFileSync(file, 'utf8');
  const routes = host({ ledgerFile: file, instanceId: 'inst-1' });
  const route = routes[PATH];
  assert.ok(route && route.kind === 'exact' && route.auth !== 'anonymous' && typeof route.handler === 'function', '新路由 exact 注册且非匿名');
  const r = await call(route, 'GET', PEER_OWNER);
  assert.equal(r.status, 200); assert.equal(r.headers['cache-control'], 'no-store'); assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(Object.keys(r.json).sort(), ['items', 'ok']);
  assert.equal(r.json.ok, true);
  assert.deepEqual(r.json.items, [
    { id: 'ev-d2', ts: d2.ts, body: '第二篇日记，带秘密词 SECRET-DIARY', truncated: false },
    { id: 'ev-d1', ts: d1.ts, body: '第一篇日记', truncated: false },
  ]);
  for (const bad of ['ev-say', 'ev-see', 'ev-priv', 'ev-think', '别人的私聊', '普通想法不是日记', '"tags"', '"source"', '"audience"', '"taint"', '"refs"']) assert.equal(JSON.stringify(r.json).includes(bad), false, bad);
  // 权限：未认证 401；guest 403；错误方法 405 + Allow GET；都不触账本。
  for (const [peer, status, reason] of [[PEER_UNAUTH, 401, 'unauthenticated'], [PEER_GUEST, 403, 'forbidden'], [undefined, 200, null]]) {
    const x = await call(route, 'GET', peer);
    if (status === 200) { assert.equal(x.status, 200); assert.equal(x.json.ok, true); continue; }
    assert.equal(x.status, status, JSON.stringify(peer)); assert.deepEqual(x.json, { ok: false, reason });
  }
  const guestCfg = await call(host({ ledgerFile: file, viewer: 'guest' })[PATH], 'GET', PEER_GUEST);
  assert.equal(guestCfg.status, 403); assert.equal(guestCfg.json.reason, 'forbidden');
  const post = await call(route, 'POST', PEER_OWNER);
  assert.equal(post.status, 405); assert.equal(post.headers.allow, 'GET'); assert.deepEqual(post.json, { ok: false, reason: 'method-not-allowed' });
  // 坏参 400 bad-request。
  for (const q of ['?limit=0', '?limit=-1', '?limit=abc', '?limit=1.5', '?limit=', '?limit=201']) {
    const x = await call(route, 'GET', PEER_OWNER, PATH + q);
    assert.equal(x.status, 400, q); assert.deepEqual(x.json, { ok: false, reason: 'bad-request' });
  }
  const one = await call(route, 'GET', PEER_OWNER, PATH + '?limit=1');
  assert.equal(one.status, 200); assert.deepEqual(one.json.items.map((x) => x.id), ['ev-d2']);
  assert.equal(readFileSync(file, 'utf8'), before, '只读路由一个字节都不写');
  // 派生不受影响：overview 不计日记（普通 say + see 为 2，think 普通想法 1 → events 3，不是 5）。
  const ov = await call(routes['/perch/api/overview'], 'GET', PEER_OWNER);
  assert.equal(ov.status, 200); assert.equal(ov.json.overview.events, 3);
  // 删 / 墓碑后：原日记不再返回（d1 墓碑；原行 body 被清空 + deleted 审计）。
  tombstoneEvent({ file, targetSeq: d1.seq, reason: '合成测试墓碑', by: 'owner', confirm: true });
  const after = await call(route, 'GET', PEER_OWNER);
  assert.equal(after.status, 200); assert.deepEqual(after.json.items.map((x) => x.id), ['ev-d2']);
  assert.ok(!JSON.stringify(after.json).includes('第一篇日记'));
  // 带 deleted 标签的日记也不出现。
  openLedger({ file }).append({ id: 'ev-tagdel', turn_id: 'capture', type: 'think', action: 'think', ts: ISO(9), body: '带标签的删除', refs: [], tags: ['diary', 'deleted'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const after2 = await call(route, 'GET', PEER_OWNER);
  assert.deepEqual(after2.json.items.map((x) => x.id), ['ev-d2']);
  // 无日记 / 空账本 → items:[]；坏账本 / 未配账本 → read-failed 500。
  const emptyPath = join(dir, 'empty.jsonl'); writeFileSync(emptyPath, '');
  for (const f of [join(dir, 'none.jsonl'), emptyPath]) {
    const e = await call(host({ ledgerFile: f })[PATH], 'GET', PEER_OWNER);
    assert.equal(e.status, 200); assert.deepEqual(e.json, { ok: true, items: [] });
  }
  const badPath = join(dir, 'bad.jsonl'); writeFileSync(badPath, '{broken\n');
  const b = await call(host({ ledgerFile: badPath })[PATH], 'GET', PEER_OWNER);
  assert.equal(b.status, 500); assert.deepEqual(b.json, { ok: false, reason: 'read-failed' });
  for (const cfg of [{}, { ledgerFile: '' }]) {
    const x = await call(host(cfg)[PATH], 'GET', PEER_OWNER);
    assert.equal(x.status, 500); assert.deepEqual(x.json, { ok: false, reason: 'read-failed' });
  }
  // 坏 peer：readerForRequest 失败关闭 → 401；坏 url：壳兜底 500 server-error（不回显异常细节）。
  const badPeer = await call(route, 'GET', { authenticated: true, get viewer() { throw new Error('secret'); }, instanceId: 'x' });
  assert.equal(badPeer.status, 401); assert.deepEqual(badPeer.json, { ok: false, reason: 'unauthenticated' });
  const res = freshRes();
  await route.handler({ method: 'GET', get url() { throw new Error('secret'); } }, res, PEER_OWNER);
  assert.equal(res.statusCode, 500); assert.equal(res.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body, '{"ok":false,"reason":"server-error"}');
});
