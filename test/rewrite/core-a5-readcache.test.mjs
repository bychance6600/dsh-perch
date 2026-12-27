// A5（读路径缓存）：eventsOf / ledgerEvents 不再每请求全量 readEvents。
// 全部走 plugin.apply 真实挂载 + 真实路由 handler；临时目录 + 合成账本；不触正式数据/网络/模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, writeFileSync, statSync, utimesSync, unlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, clearReadEventsCache, readEventsCacheStats, READ_EVENTS_CACHE_MAX } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { readEventsFileCacheStats } from '../../src/ledgerread.js';

const DAY = '2026-12-20';
const TODAY = `/perch/api/today?date=${DAY}&tz=UTC`;
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'a5-guest' };
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'a5-owner' };

const evt = (i, over = {}) => ({
  id: `a5-ev-${i}`, turn_id: 'turn-a5', type: 'utterance', action: 'say',
  ts: new Date(Date.parse(`${DAY}T10:00:00.000Z`) + i * 1000).toISOString(),
  body: `合成正文-${i}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...over,
});

const off = () => {};
const tmpDir = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-a5-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** 真实挂载；routes 按 path 索引，disposers 留给用例手动或 t.after 清理。 */
function mount(t, config) {
  const routes = new Map();
  const disposers = [];
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return off; } },
    tools: { register() { return off; }, guard() { return off; } },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  apply(ctx, config);
  const dispose = () => { for (const d of disposers.splice(0).reverse()) { try { d(); } catch { /* 清理不抛 */ } } };
  t.after(dispose);
  return { routes, disposers, dispose };
}

async function call(route, url, peer) {
  const res = {
    statusCode: 0, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c !== undefined) this.body = String(c); },
  };
  await route.handler({ method: 'GET', url }, res, peer);
  let json = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { json = null; }
  return { status: res.statusCode, headers: res.headers, json, raw: res.body };
}

/** 只统计 readEvents 对目标账本的 fs.readFileSync 次数（ledger.js 走 named import，不经此属性）。 */
function spyLedgerReads(t, file) {
  const orig = fs.readFileSync;
  const spy = { reads: 0 };
  fs.readFileSync = function patched(p, ...rest) { if (p === file) spy.reads += 1; return orig.call(this, p, ...rest); };
  t.after(() => { fs.readFileSync = orig; });
  // 自检：patch 确实拦得住 snapshot.readEvents 的读（防计数假绿）；随后归零，不把自检算进用例。
  readEvents(file);
  assert.ok(spy.reads >= 1, 'fs.readFileSync 拦截器生效（自检）');
  spy.reads = 0;
  return spy;
}

const todayIds = (j) => (j && Array.isArray(j.items) ? j.items.map((x) => x.id) : null);

test('① 命中缓存：同一账本重复请求及跨路由共享不重读全量；追加后自动失效；卸载清条目', async (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.append(evt(0));
  ledger.append(evt(1));
  ledger.append(evt(2));
  clearReadEventsCache();
  const spy = spyLedgerReads(t, file);
  const h = mount(t, { ledgerFile: file, settingsRoot: dir, instanceId: 'core-a5' });
  assert.ok(h.routes.has('/perch/api/today'));
  spy.reads = 0; // 挂载期治理/恢复读取不计入请求

  const m0 = readEventsCacheStats().misses, h0 = readEventsCacheStats().hits;
  const r1 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(r1.status, 200); assert.equal(r1.json.ok, true); assert.equal(r1.json.state, 'ready');
  assert.deepEqual(todayIds(r1.json), ['a5-ev-0', 'a5-ev-1', 'a5-ev-2']);
  assert.equal(spy.reads, 1, '首次请求全量读一次');
  assert.equal(readEventsCacheStats().misses, m0 + 1);

  const r2 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(r2.json, r1.json, '命中缓存返回同一份结果');
  assert.equal(spy.reads, 1, '第二次请求不再 readEvents');
  assert.equal(readEventsCacheStats().hits, h0 + 1);

  // 其它走 eventsOf 的只读路由共享同一份缓存（不是各读各的）
  const ov = await call(h.routes.get('/perch/api/overview'), '/perch/api/overview', OWNER);
  assert.equal(ov.status, 200); assert.equal(ov.json.ok, true, 'overview 正常');
  const gr = await call(h.routes.get('/perch/api/graph'), `/perch/api/graph?date=${DAY}&tz=UTC`, OWNER);
  assert.equal(gr.status, 200); assert.equal(gr.json.ok, true, 'graph 正常');
  assert.equal(spy.reads, 1, 'overview/graph 命中同一缓存');
  // 走 ledgerEvents 的 owner 路由同样命中
  const notes = await call(h.routes.get('/perch/api/owner-notes'), '/perch/api/owner-notes', OWNER);
  assert.equal(notes.status, 200); assert.equal(notes.json.ok, true, 'owner-notes 正常');
  const dm = await call(h.routes.get('/perch/api/owner-dm'), '/perch/api/owner-dm', OWNER);
  assert.equal(dm.status, 200); assert.equal(dm.json.ok, true, 'owner-dm 正常');
  assert.equal(spy.reads, 1, 'ledgerEvents 路由命中同一缓存，未重读');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8').trim().split('\n')[0]).id, 'a5-ev-0', '账本原样未改');

  // T-105 v2：追加一条 → 共享读缓存只读新增字节（不整本 fs.readFileSync）并看到新事件；之后再次命中。
  // （v1 时代这里断言追加后整本读一次；现在读取改走 ledgerread 的增量路径，fs.readFileSync 不再增加。）
  const rlBefore = readEventsFileCacheStats();
  const appended = ledger.append(evt(3));
  assert.equal(appended.seq, 4);
  const r3 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(r3.json.ok, true);
  assert.deepEqual(todayIds(r3.json), ['a5-ev-0', 'a5-ev-1', 'a5-ev-2', 'a5-ev-3'], '追加后立即可见');
  assert.equal(spy.reads, 1, '追加走共享账本的增量读，不再整本 fs.readFileSync');
  assert.equal(readEventsFileCacheStats().appendReads, rlBefore.appendReads + 1, '追加只读新增字节 → ledgerread appendReads+1');
  await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(spy.reads, 1, '再次命中不再重读');

  // 卸载清理该文件的条目（不留整份事件在内存）
  h.dispose();
  assert.equal(readEventsCacheStats().size, 0, 'dispose 后该账本缓存条目已清');
});

test('② ACL 不变：同一份缓存对 owner / guest 各自过滤；未认证不读账本也不拿缓存', async (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.append(evt(0, { id: 'a5-owner-0', body: '合成主人私域正文' }));
  ledger.append(evt(1, { id: 'a5-public-1', body: '合成公开正文', source: { kind: 'other', person_id: '900000101' }, audience: { kind: 'public', id: null } }));
  clearReadEventsCache();
  const spy = spyLedgerReads(t, file);
  const h = mount(t, { ledgerFile: file, settingsRoot: dir, instanceId: 'core-a5-acl' });
  spy.reads = 0;

  const g1 = await call(h.routes.get('/perch/api/today'), TODAY, GUEST);
  assert.equal(g1.status, 200); assert.equal(g1.json.ok, true);
  assert.deepEqual(todayIds(g1.json), ['a5-public-1'], 'guest 只看见 public，看不见 owner 事件');
  assert.equal(spy.reads, 1, '首次读入缓存');

  const o1 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(o1.json.ok, true);
  assert.deepEqual(todayIds(o1.json), ['a5-owner-0', 'a5-public-1'], 'owner 可见两者');
  assert.equal(spy.reads, 1, 'owner 复用同一份原始事件缓存（过滤在各自 reader 上做）');

  const g2 = await call(h.routes.get('/perch/api/today'), TODAY, GUEST);
  assert.deepEqual(todayIds(g2.json), ['a5-public-1'], '再次 guest 命中缓存也不越权');
  assert.equal(spy.reads, 1);

  // 未认证 peer：readerForRequest → null → unauthenticated，且不触碰缓存/账本
  const u = await call(h.routes.get('/perch/api/today'), TODAY, { authenticated: false });
  assert.equal(u.json.ok, false); assert.equal(u.json.reason, 'unauthenticated');
  assert.equal(spy.reads, 1, '未认证请求不读账本');

  // 不可见正文不能经其他路由从缓存泄出：guest 读 bodies 被 ACL 拒绝
  const b = await call(h.routes.get('/perch/api/bodies'), '/perch/api/bodies?ids=a5-owner-0', GUEST);
  assert.equal(b.status, 200);
  assert.equal(JSON.stringify(b.json).includes('合成主人私域正文'), false, 'guest 经缓存也看不到 owner 正文');
});

test('③ 同大小整文件替换（mtime/size 不变，末条 hash 变）→ 按 hash 判鲜重读；原对象未被下游改写', async (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  const a = ledger.append(evt(1, { id: 'a5-A1', body: '合成正文-AAAA' }));
  const fixedMtime = new Date('2026-12-20T10:00:00.000Z'); // 整毫秒/整秒，utimes 能精确拨回
  utimesSync(file, fixedMtime, fixedMtime);
  const stA = statSync(file);
  // 在第二个合法账本里生成 B 的哈希链（同长度、不同内容的账本）
  const dirB = tmpDir(t);
  const fileB = join(dirB, 'events.jsonl');
  const ledgerB = openLedger({ file: fileB });
  const b = ledgerB.append(evt(1, { id: 'a5-B1', body: '合成正文-BBBB' }));
  assert.notEqual(b.self_hash, a.self_hash, '同大小不同内容 → 末条 self_hash 不同');
  const rawBreal = readFileSync(fileB, 'utf8');
  assert.equal(Buffer.byteLength(rawBreal), stA.size, '两份账本字节数相同（同长替换前提成立）');

  clearReadEventsCache();
  const spy = spyLedgerReads(t, file);
  const h = mount(t, { ledgerFile: file, settingsRoot: dir, instanceId: 'core-a5-replace' });
  spy.reads = 0;
  const r1 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(todayIds(r1.json), ['a5-A1']);
  assert.equal(spy.reads, 1);

  // 同大小整文件替换 + 把 mtime 拨回旧值：单看 size/mtime 分辨不出，必须靠 tail self_hash
  writeFileSync(file, rawBreal);
  utimesSync(file, fixedMtime, fixedMtime);
  const stB = statSync(file);
  assert.equal(stB.size, stA.size);
  assert.equal(stB.mtimeMs, stA.mtimeMs, 'mtime 已拨回：size/mtime 单独判不出版本变化');
  const r2 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(spy.reads, 2, 'hash 变了 → 重读');
  assert.deepEqual(todayIds(r2.json), ['a5-B1'], '拿到新账本内容，不是旧缓存');
  const r3 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(todayIds(r3.json), ['a5-B1']);
  assert.equal(spy.reads, 2, '新内容随后命中');
  assert.deepEqual(r3.json, r2.json, '重复请求结果深度一致');
});

test('④ 负向：末行半截/坏 JSON 不返回旧缓存（按 readEvents 原口径报错）；清空、删除、重现都失效', async (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.append(evt(0));
  ledger.append(evt(1));
  const full = readFileSync(file, 'utf8');
  clearReadEventsCache();
  const spy = spyLedgerReads(t, file);
  const h = mount(t, { ledgerFile: file, settingsRoot: dir, instanceId: 'core-a5-neg' });
  spy.reads = 0;

  const warm = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(todayIds(warm.json), ['a5-ev-0', 'a5-ev-1']);
  assert.equal(spy.reads, 1);

  // 末行半截（模拟写到一半）：不拿旧缓存顶替成功结果
  writeFileSync(file, full.slice(0, full.length - 12));
  const bad = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(bad.status, 200); assert.equal(bad.json.ok, false); assert.equal(bad.json.reason, 'read-failed');
  assert.equal(JSON.stringify(bad.json).includes('a5-ev-0'), false, '报错响应里没有旧缓存内容');
  assert.equal(spy.reads, 2, '坏尾时真的重新读了一遍');
  const bad2 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(bad2.json.ok, false, '坏账本持续失败（失败没有被缓存成成功）');
  assert.equal(spy.reads, 3);
  // ledgerEvents 路径：读失败 → ownerRoute 500，不拿旧缓存
  const notesBad = await call(h.routes.get('/perch/api/owner-notes'), '/perch/api/owner-notes', OWNER);
  assert.equal(notesBad.status, 500); assert.equal(notesBad.json.ok, false);
  assert.equal(spy.reads, 4);

  // 清空（0 字节合法空账本）：旧的 2 条不再返回
  writeFileSync(file, '');
  const empty = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(empty.json.ok, true); assert.deepEqual(todayIds(empty.json), []);
  const readsAfterEmpty = spy.reads;
  const empty2 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(todayIds(empty2.json), []);
  assert.equal(spy.reads, readsAfterEmpty, '空账本也进缓存（第二次不重读）');

  // 删除文件：按 readEvents 口径「文件不存在 = 空数组」
  unlinkSync(file);
  const gone = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(gone.json.ok, true); assert.deepEqual(todayIds(gone.json), [], '删除后不返回旧缓存');
  const gone2 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(gone2.json.ok, true); assert.deepEqual(todayIds(gone2.json), []);

  // 文件重新出现并追加：缓存不能停在「空」
  const ledger2 = openLedger({ file });
  ledger2.append(evt(9));
  const back = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(back.json.ok, true); assert.deepEqual(todayIds(back.json), ['a5-ev-9'], '重现后看到新内容');
});

test('⑤ 有界 LRU：最多 READ_EVENTS_CACHE_MAX 个账本，超限淘汰最久未用；不同文件不串数据', async (t) => {
  const dir = tmpDir(t);
  clearReadEventsCache();
  const config = { ledgerFile: '', settingsRoot: dir, instanceId: 'core-a5-lru' };
  const files = [];
  for (let i = 0; i < READ_EVENTS_CACHE_MAX + 1; i += 1) {
    const f = join(dir, `l${i}.jsonl`);
    openLedger({ file: f }).append(evt(i, { id: `a5-file${i}` }));
    files.push(f);
  }
  config.ledgerFile = files[0];
  const spy = spyLedgerReads(t, files[0]);
  const h = mount(t, config);
  spy.reads = 0;
  for (let i = 0; i < files.length; i += 1) {
    config.ledgerFile = files[i];
    const r = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
    assert.equal(r.json.ok, true);
    assert.deepEqual(todayIds(r.json), [`a5-file${i}`], `文件 ${i} 返回自己的事件，不串数据`);
    assert.ok(readEventsCacheStats().size <= READ_EVENTS_CACHE_MAX, '缓存条数不超过上限');
  }
  assert.equal(readEventsCacheStats().size, READ_EVENTS_CACHE_MAX, '写满后维持上限');

  // 先访问 files[1]（命中，变成最近使用）→ 之后 files[0]（最早、已淘汰）必须重读
  config.ledgerFile = files[1];
  const hitBefore = readEventsCacheStats().hits;
  await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.equal(readEventsCacheStats().hits, hitBefore + 1, '未淘汰的 files[1] 命中');
  config.ledgerFile = files[0];
  const missesBefore = readEventsCacheStats().misses;
  const r0 = await call(h.routes.get('/perch/api/today'), TODAY, OWNER);
  assert.deepEqual(todayIds(r0.json), ['a5-file0']);
  assert.equal(readEventsCacheStats().misses, missesBefore + 1, '被淘汰的 files[0] 再次访问要重读');
  assert.equal(readEventsCacheStats().size, READ_EVENTS_CACHE_MAX, '重读后仍不超过上限');
});
