// 手动推流：/perch/api/world/push owner-only；按指定源立刻推一屏，不占配额/不写 look-state/不写 wake 事件。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { createRoomStore } from '../../src/roomtx.js';
import { HER_SCOPE } from '../../src/herhome.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';

const SID = 'session-push-1';
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
const UNAUTH = { authenticated: false };

function resOf() {
  return { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
}
const jsonOf = (res) => (res.body ? JSON.parse(res.body) : null);

async function mountPush(t, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'perch-worldpush-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'events.jsonl');
  openLedger({ file }).append({ id: 'seed-1', turn_id: 't0', type: 'utterance', action: 'say', ts: '2026-12-22T04:00:00.000Z', recorded_at: '2026-12-22T04:00:00.000Z', body: '种子', refs: [], tags: [], fidelity: 'summary', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, taint: 'untrusted', taint_refs: [], inferred: false });
  const bound = await createRoomStore({ root }).bind(HER_SCOPE, SID, 1);
  assert.equal(bound.ok, true);
  const pushed = []; const lookCalls = [];
  const agent = { id: SID, status: 'idle', followup(msg) { pushed.push(msg); }, whenIdle() { return Promise.resolve(); } };
  const agents = new Map([[SID, agent]]);
  const disposers = []; const routes = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; }, restrict() { return () => {}; } },
    on() { return () => {}; },
    effect(fn) { const d = fn(); disposers.push(d); return d; },
    get(name) { return name === 'agents' ? agents : undefined; },
  };
  let lookResult = opts.lookResult ?? { ok: true, items: [] };
  const cfg = {
    ledgerFile: file, workspaceRoot: root, instanceId: 'inst-push', capabilities: { web: true },
    settings: { world: { worldEnabled: true, dailyQuota: 0, blacklistKeywords: ['炸'] } },
    createUserMessage: (input) => ({ id: 'm-1', ...input }),
    look: async (req) => { lookCalls.push(req); return lookResult; },
  };
  apply(ctx, cfg);
  t.after(() => { for (const d of disposers) { try { if (typeof d === 'function') d(); } catch { /* ignore */ } } });
  const rt = routes.find((r) => r.path === '/perch/api/world/push');
  assert.ok(rt && rt.kind === 'exact', '世界推流路由已注册');
  const call = async (body, peer = OWNER) => {
    const res = resOf();
    await rt.handler({ method: 'POST', url: '/perch/api/world/push', body }, res, peer);
    return { status: res.statusCode, headers: res.headers, json: jsonOf(res) };
  };
  return { root, file, call, pushed, lookCalls, agent, agents, setLookResult: (r) => { lookResult = r; } };
}

test('手动推流：owner-only，按指定源采集，过滤后写 see 并 followup；不占配额不写 look-state/wake 事件', async (t) => {
  const h = await mountPush(t);
  h.setLookResult({ ok: true, items: [
    { id: 'bv-ok', source: 'bilibili', url: 'https://www.bilibili.com/video/BV1xx', title: '正常标题', author: 'UP', durationSec: 120 },
    { id: 'bv-bl', source: 'bilibili', url: 'https://www.bilibili.com/video/BV2xx', title: '炸了', author: 'UP', durationSec: 120 },
    { id: 'bv-short', source: 'bilibili', url: 'https://www.bilibili.com/video/BV3xx', title: '太短', author: 'UP', durationSec: 10 },
  ] });
  const g = await h.call({ source: 'bilibili' }, GUEST);
  assert.deepEqual([g.status, g.json.reason, g.headers['cache-control']], [403, 'forbidden', 'no-store']);
  const u = await h.call({ source: 'bilibili' }, UNAUTH);
  assert.deepEqual([u.status, u.json.reason], [401, 'unauthenticated']);
  const bad = await h.call({ source: 'weibo' });
  assert.deepEqual([bad.status, bad.json.reason], [400, 'bad-args']);
  const ok = await h.call({ source: 'bilibili' });
  assert.equal(ok.status, 200); assert.deepEqual([ok.json.ok, ok.json.source, ok.json.items, ok.json.pushed], [true, 'bilibili', 1, true]);
  assert.equal(h.lookCalls.length, 1); assert.deepEqual([h.lookCalls[0].source, h.lookCalls[0].what], ['bilibili', 'home']);
  assert.equal(h.pushed.length, 1);
  const msg = h.pushed[0];
  assert.equal(msg.source.kind, 'perch-wake');
  assert.ok(msg.content[0].text.startsWith('这一轮是你自己的。'));
  assert.ok(msg.content[0].text.includes('这一轮从B 站采到的外部素材标题'));
  assert.ok(msg.content[0].text.includes('正常标题') && !msg.content[0].text.includes('炸了') && !msg.content[0].text.includes('太短'));
  const events = readEvents(h.file);
  const sees = events.filter((e) => e.type === 'see');
  assert.equal(sees.length, 1); assert.equal(sees[0].taint, 'untrusted'); assert.ok(sees[0].tags.includes('look'));
  assert.equal(events.some((e) => String(e.type || '').startsWith('wake-')), false, '不写任何叫醒事件');
  assert.equal(events.some((e) => e.source && e.source.kind === 'world' && e.type === 'see'), true);
  // 配额为 0 仍可推（不占次数）；没有写 look-state.json
  assert.equal(sees.length, 1);
});

test('手动推流：采集失败/全被过滤/她忙/不在线都明确拒绝，不冒充成功', async (t) => {
  const h = await mountPush(t);
  const before = readEvents(h.file).length;
  h.setLookResult({ ok: false, why: 'empty' });
  let r = await h.call({ source: 'douyin' });
  assert.deepEqual([r.status, r.json.reason, r.json.why], [502, 'collect-failed', 'empty']);
  assert.equal(h.pushed.length, 0); assert.equal(readEvents(h.file).length, before);
  h.setLookResult({ ok: true, items: [{ id: 'x', source: 'douyin', url: 'https://www.douyin.com/video/7300000000000000001', title: '炸', durationSec: 120 }] });
  r = await h.call({ source: 'douyin' });
  assert.deepEqual([r.status, r.json.reason], [422, 'no-safe-titles']);
  assert.equal(h.pushed.length, 0); assert.equal(readEvents(h.file).length, before);
  h.setLookResult({ ok: true, items: [{ id: 'ok-dy', source: 'douyin', url: 'https://www.douyin.com/video/7300000000000000002', title: '抖音正常', author: '作者', durationSec: 120 }] });
  h.agent.status = 'running';
  r = await h.call({ source: 'douyin' });
  assert.deepEqual([r.status, r.json.reason], [409, 'busy']);
  assert.equal(h.pushed.length, 0); assert.equal(readEvents(h.file).length, before);
  h.agent.status = 'idle'; h.agents.delete(SID);
  r = await h.call({ source: 'douyin' });
  assert.deepEqual([r.status, r.json.reason], [409, 'no-agent']);
  assert.equal(h.pushed.length, 0); assert.equal(readEvents(h.file).length, before);
});

test('手动推流：同一批列表连续推会轮换，第二次不重复上一批', async (t) => {
  const h = await mountPush(t);
  const list = Array.from({ length: 10 }, (_, i) => ({ id: `bv-${i}`, source: 'bilibili', url: `https://www.bilibili.com/video/BV1xx000000${i}`, title: `第${i + 1}条`, author: 'UP', durationSec: 120 }));
  h.setLookResult({ ok: true, items: list });
  const r1 = await h.call({ source: 'bilibili' });
  const r2 = await h.call({ source: 'bilibili' });
  assert.deepEqual([r1.status, r1.json.ok, r2.status, r2.json.ok], [200, true, 200, true]);
  assert.equal(h.lookCalls[0].limit, 10);
  const t1 = h.pushed[0].content[0].text, t2 = h.pushed[1].content[0].text;
  assert.ok(t1.includes('第1条') && t2.includes('第5条') && !t2.includes('"第1条"'), '第二批轮换到后面条目');
});
