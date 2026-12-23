// 显式 root 配置回归：云湄真实 profile 只给 root 时，也要推导出设置根/账本/工作区，迁移状态与旧判断复核才能读到。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply, resolvePluginConfig } from '../../plugin/index.js';
import { pathsFor } from '../../src/home.js';
import { writeNote } from '../../src/capture.js';
import { createRoomStore } from '../../src/roomtx.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-root-config-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const hostCtx = (routes, registered = []) => {
  const disposers = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register(tool) { registered.push(tool); return () => {}; }, guard() { return () => {}; }, restrict() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    on() { return () => {}; },
    get() { return undefined; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  return { ctx, dispose() { for (const d of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } } };
};

test('显式 root/settingsRoot 配置按同一数据根补齐派生路径，不改入参', (t) => {
  const root = tmp(t), p = pathsFor(root);
  for (const cfg of [{ root }, { settingsRoot: root }]) {
    const r = resolvePluginConfig({ get() {} }, cfg);
    assert.equal(r.provision, false);
    assert.equal(r.config.root, p.root);
    assert.equal(r.config.settingsRoot, p.root);
    assert.equal(r.config.ledgerFile, p.events);
    assert.equal(r.config.workspaceRoot, p.workspace);
    assert.equal(r.config.instanceId, 'dsh-perch');
    assert.equal(cfg.ledgerFile, undefined, '不修改调用方传入的配置对象');
  }
  const ledgerOnly = { ledgerFile: path.join(root, 'custom.jsonl') };
  const r2 = resolvePluginConfig({ get() {} }, ledgerOnly);
  assert.equal(r2.config, ledgerOnly, '只给 ledgerFile 的嵌入配置保持原对象旧口径');
  assert.equal(ledgerOnly.settingsRoot, undefined);
  const embedded = { root };
  const r3 = resolvePluginConfig({}, embedded);
  assert.equal(r3.config, embedded, '无 ctx.get 的嵌入调用保持原对象，不自动补账本');
  assert.equal(embedded.ledgerFile, undefined);
});

test('root-only 配置挂载后：设置可读写，迁移状态可读且旧判断复核可用', async (t) => {
  const root = tmp(t), p = pathsFor(root);
  fs.mkdirSync(path.join(root, 'memory'), { recursive: true });
  fs.mkdirSync(path.dirname(p.events), { recursive: true });
  const ids = ['old-a', 'old-b'];
  fs.writeFileSync(path.join(root, 'memory', 'legacy-view.json'), JSON.stringify({
    judgments: ids.map((id, i) => ({ text: '旧判断 ' + id, sourceId: id, since: `2026-11-0${i + 1}T00:00:00.000Z` })),
  }));
  assert.equal((await createRoomStore({ root }).bind('perch-main', 'her-1', 1)).ok, true);

  const routes = [], registered = [];
  const h = hostCtx(routes, registered);
  t.after(() => h.dispose());
  apply(h.ctx, { root });

  const settings = routes.find((r) => r && r.path === '/perch/api/settings');
  assert.ok(settings, 'settings 路由已注册');
  const getRes = resOf();
  await settings.handler({ method: 'GET', url: '/perch/api/settings' }, getRes);
  assert.equal(getRes.statusCode, 200, getRes.body);
  const postRes = resOf();
  await settings.handler({ method: 'POST', url: '/perch/api/settings', body: { 'day.wakesPerDay': 2 } }, postRes);
  assert.equal(postRes.statusCode, 200, postRes.body);
  assert.equal(JSON.parse(fs.readFileSync(p.config, 'utf8')).day.wakesPerDay, 2, '设置写到 root/config.json');

  writeNote({ file: p.events, kind: 'judgment', body: '旧代判 old-a', refs: ['old-a'], stance: 'adopt', now: () => new Date('2026-12-22T01:00:00.000Z') });

  const migrate = routes.find((r) => r && r.path === '/perch/api/migrate');
  assert.ok(migrate, 'migrate 路由已注册');
  const res = resOf();
  await migrate.handler({ method: 'GET', url: '/perch/api/migrate' }, res);
  assert.equal(res.statusCode, 200, res.body);
  const j = JSON.parse(res.body);
  assert.equal(j.ok, true);
  assert.equal(j.legacyReview.available, true, '旧判断复核块可用');
  assert.equal(j.legacyReview.total, 2);
  assert.equal(j.legacyReview.remaining, 2);
  assert.deepEqual(j.legacyReview.sessions.map((s) => s.id), ['her-1'], '旧判断复核列绑定会话');

  const recall = registered.find((x) => x.name === 'perch_recall');
  assert.ok(recall, 'perch_recall 已注册');
  const names = await recall.execute({ kind: 'names' }, { callId: 'root-only-recall-1' });
  assert.equal(names.ok, true, JSON.stringify(names));
  assert.ok(Array.isArray(names.items));
  const legacy = await recall.execute({ kind: 'legacy', category: 'judgment', limit: 10 }, { callId: 'root-only-recall-2' });
  assert.equal(legacy.ok, true, JSON.stringify(legacy));
  assert.equal(legacy.total, 2, '旧判断参考件从 root/memory 读到');
  const hit = await recall.execute({ query: '旧代判', limit: 10 }, { callId: 'root-only-recall-3' });
  assert.equal(hit.ok, true, JSON.stringify(hit));
  assert.ok(hit.items.length > 0, '普通回忆能读到 root/ledger 账本');
});
