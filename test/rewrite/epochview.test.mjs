import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger } from '../../src/ledger.js';
import { currentEpoch, currentEpochEvents, historyEpochEvents, epochEntries, readEventsFor } from '../../src/epochview.js';
import { apply } from '../../plugin/index.js';

const ev = (id, type, body, ts) => ({
  id, turn_id: 't', type, action: type === 'reset-completed' ? 'do' : 'say', ts, body, refs: [], tags: [],
  fidelity: 'original', source: type === 'reset-completed' ? { kind: 'owner', person_id: null } : { kind: 'her', person_id: null },
  audience: { kind: 'owner', id: null },
});
const mk = (t) => mkdtempSync(join(tmpdir(), 'perch-epoch-'));
const NO = async (t) => rmSync(t, { recursive: true, force: true });

test('epochview 纯函数：默认只看当前 epoch（最新 reset-completed 起）；owner 历史带 epoch 标记且不改原对象', () => {
  const events = [
    ev('e1', 'utterance', '旧一', '2026-12-20T01:00:00.000Z'),
    ev('r1', 'reset-completed', '重置 1', '2026-12-20T02:00:00.000Z'),
    ev('e2', 'utterance', '旧二', '2026-12-20T03:00:00.000Z'),
    ev('r2', 'reset-completed', '重置 2', '2026-12-20T04:00:00.000Z'),
    ev('e3', 'utterance', '新三', '2026-12-20T05:00:00.000Z'),
  ];
  const before = JSON.stringify(events);
  assert.equal(currentEpoch(events), 3);
  assert.deepEqual(currentEpochEvents(events).map((e) => e.id), ['r2', 'e3']);
  const history = historyEpochEvents(events);
  assert.deepEqual(history.map((e) => [e.id, e.epoch]), [['e1', 1], ['r1', 2], ['e2', 2], ['r2', 3], ['e3', 3]]);
  assert.equal(JSON.stringify(events), before, '原事件不夹带 epoch 字段');
  assert.deepEqual(historyEpochEvents(history), history, '不会给已标 epoch 的对象再加一层');
  assert.equal(JSON.stringify(epochEntries(events).entries[1].event), JSON.stringify(events[1]));
  const plain = [ev('a', 'utterance', '一', '2026-12-20T01:00:00.000Z')];
  assert.equal(currentEpochEvents(plain), plain, '无重置时原样返回');
  assert.deepEqual(historyEpochEvents(plain).map((e) => e.epoch), [1]);
  assert.deepEqual(historyEpochEvents(null), []);
});

test('读侧入口与插件路由：默认当前 epoch；owner includeHistory 才见旧 epoch 且带 epoch；guest 带参也看不到', async (t) => {
  const dir = mk(t); t.after(() => NO(dir));
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.append(ev('ev-old', 'utterance', '旧事正文', '2026-12-20T01:00:00.000Z'));
  ledger.append(ev('ev-reset', 'reset-completed', '重置完成', '2026-12-20T02:00:00.000Z'));
  ledger.append(ev('ev-new', 'utterance', '新事正文', '2026-12-20T03:00:00.000Z'));
  assert.deepEqual(readEventsFor(file).map((e) => e.id), ['ev-reset', 'ev-new']);
  assert.deepEqual(readEventsFor(file, true).map((e) => [e.id, e.epoch]), [['ev-old', 1], ['ev-reset', 2], ['ev-new', 2]]);

  const routes = [], disposers = [];
  const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; }, get() { return undefined; } };
  const cfg = { ledgerFile: file, settingsRoot: dir, ownerId: 'owner-1', instanceId: 'i1', capabilities: {} };
  apply(ctx, cfg);
  const route = routes.find((r) => r.path === '/perch/api/bodies');
  assert.ok(route);
  const call = async (url, peer) => {
    const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
    await route.handler({ method: 'GET', url }, res, peer);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  };
  const owner = { authenticated: true, viewer: 'owner', instanceId: 'i1' };
  const guest = { authenticated: true, viewer: 'guest', instanceId: 'i1' };
  const cur = await call('/perch/api/bodies?ids=ev-old,ev-new', owner);
  assert.equal(cur.status, 200);
  assert.equal(cur.json.items.some((i) => i.id === 'ev-old'), false, '默认读不到旧 epoch');
  assert.equal(cur.json.items.some((i) => i.id === 'ev-new' || i.id === 'ev-reset'), true, '当前 epoch 可读');
  const hist = await call('/perch/api/bodies?ids=ev-old,ev-new&includeHistory=1', owner);
  assert.equal(hist.status, 200);
  assert.equal(hist.json.items.some((i) => i.id === 'ev-old'), true, 'owner 显式 includeHistory 可读旧 epoch');
  const guestHist = await call('/perch/api/bodies?ids=ev-old&includeHistory=1', guest);
  assert.equal(guestHist.json.items.some((i) => i.id === 'ev-old'), false, 'guest 不能借 includeHistory 看旧 epoch');
  for (const d of disposers) { try { d(); } catch { /* 清理 */ } }
});
