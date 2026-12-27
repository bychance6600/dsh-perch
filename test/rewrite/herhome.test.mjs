import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join, dirname, basename } from 'node:path';
import { ensureHerWorkspace, ensureTalkSession, ensureHerHome, isHerSession, herWorkspaceDir, herActiveBinding, HER_SCOPE } from '../../src/herhome.js';
import { createRoomStore } from '../../src/roomtx.js'; import { apply } from '../../plugin/index.js';
import { ALLOWED_HOST_TOOLS, PERCH_TOOLS } from '../../src/toolsurface.js';

const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'hh228-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const rootOf = (t) => join(tmp(t), '.dsh-perch');
function hostMock({ ids = [] } = {}) {
  const wsList = [], calls = { createWs: 0, createSession: 0, rename: 0, setTitle: 0 };
  const reg = { async list() { return wsList.slice(); }, async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { calls.createWs += 1; const w = { id: 'w' + calls.createWs, path: dir, title, sessionIds: [...ids], async setTitle(x) { calls.setTitle += 1; w.title = x; } }; wsList.push(w); return w; } };
  let n = 0;
  const sc = { async create({ workspaceId }) { calls.createSession += 1; n += 1; const id = 's-new-' + n; const w = wsList.find((x) => x.id === workspaceId); if (w) w.sessionIds.push(id); return { sessionId: id }; },
    async rename() { calls.rename += 1; } };
  return { calls, reg, sc, wsList };
}
function ask(route) { const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } }; route.handler({ method: 'GET' }, res); return JSON.parse(res.body); }

test('锚：工作台独立于数据根；isHerSession 只认 rooms active 绑定，session id 是唯一判定源', async (t) => {
  const root = rootOf(t), work = herWorkspaceDir(root); assert.equal(work, join(dirname(root), basename(root) + '-workbench')); assert.notEqual(work, root); assert.equal(isHerSession('s1', root), false);
  assert.equal((await createRoomStore({ root }).bind(HER_SCOPE, 's1', 1)).ok, true);
  assert.equal(isHerSession('s1', root), true); assert.equal(isHerSession('s2', root), false); assert.equal(isHerSession('', root), false); assert.equal(isHerSession('s1', null), false);
});
test('bootstrap：建「她的家」工作区（不指向数据根）+「跟她说话」会话 + rooms 绑定；重复幂等；标题对齐', async (t) => {
  const root = rootOf(t), h = hostMock();
  const ws = await ensureHerWorkspace({ workspaceRegistry: h.reg, root }); assert.equal(ws.ok, true); assert.equal(ws.created, true); assert.equal(ws.dir, herWorkspaceDir(root));
  assert.equal(h.wsList[0].path, herWorkspaceDir(root)); assert.equal(h.wsList[0].title, '她的家');
  const r = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root });
  assert.equal(r.ok, true); assert.equal(r.sessionId, 's-new-1'); assert.equal(h.calls.createSession, 1); assert.equal(h.calls.rename, 1);
  assert.deepEqual(herActiveBinding(root), { scope: 'perch-main', sessionId: 's-new-1', state: 'active', epoch: 1 });
  const again = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root }); assert.equal(again.ok, true); assert.equal(again.reused, true); assert.equal(again.sessionId, 's-new-1');
  assert.equal(h.calls.createSession, 1); assert.equal(h.calls.rename, 1); assert.equal(h.calls.createWs, 1);
  h.wsList[0].title = '鱼'; const ws2 = await ensureHerWorkspace({ workspaceRegistry: h.reg, root });
  assert.equal(ws2.created, false); assert.equal(h.calls.setTitle, 1); assert.equal(h.wsList[0].title, '她的家'); assert.equal(h.calls.createWs, 1);
});
test('降级与重试：缺服务返回 why 不抛；create 失败后可重试成功；枚举失败不建', async (t) => {
  const root = rootOf(t); assert.deepEqual(await ensureHerWorkspace({ root }), { ok: false, why: 'no-workspace-registry', dir: herWorkspaceDir(root) });
  assert.equal((await ensureTalkSession({ root })).why, 'no-workspace-registry');
  const h = hostMock(), bad = { ...h.sc, create: async () => { throw new Error('down'); } }; const r1 = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: bad, root });
  assert.equal(r1.ok, false); assert.equal(r1.why, 'session-create-failed');
  const r2 = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root }); assert.equal(r2.ok, true); assert.equal(r2.sessionId, 's-new-1');
  assert.equal((await ensureHerHome({}, {})).why, 'no-root'); assert.equal((await ensureHerHome({}, { root })).why, 'no-workspace-registry');
  for (const list of [async () => { throw new Error('x'); }, async () => 'nope']) {
    let creates = 0; const reg = { list, async create() { creates += 1; return { id: 'w' }; } };
    assert.deepEqual(await ensureHerWorkspace({ workspaceRegistry: reg, root }), { ok: false, why: 'workspace-list-failed', dir: herWorkspaceDir(root) }); assert.equal(creates, 0);
  }
});
test('工作台真实隔离：workbench junction 指向数据根 → workspace-dir-unsafe 不 create；正常兄弟目录可建', async (t) => {
  const root = join(tmp(t), '.dsh-perch'), work = herWorkspaceDir(root); mkdirSync(root, { recursive: true });
  try { symlinkSync(root, work, 'junction'); } catch { return t.skip('本机不能建 junction/symlink'); }
  let creates = 0; const reg = { async list() { return []; }, async create() { creates += 1; return { id: 'w' }; } };
  assert.deepEqual(await ensureHerWorkspace({ workspaceRegistry: reg, root }), { ok: false, why: 'workspace-dir-unsafe', dir: work }); assert.equal(creates, 0);
  const root2 = rootOf(t), ws = await ensureHerWorkspace({ workspaceRegistry: hostMock().reg, root: root2 });
  assert.equal(ws.ok, true); assert.equal(ws.created, true); assert.equal(ws.dir, herWorkspaceDir(root2));
});
test('换设备：新工作区 sessionIds:[] 旧绑定失效 → 新建 + CAS swap（旧行 retiring、epoch 4→5）；含旧 id 才 reused', async (t) => {
  const root = rootOf(t), h = hostMock(); await ensureHerWorkspace({ workspaceRegistry: h.reg, root }); await createRoomStore({ root }).bind(HER_SCOPE, 's-old', 4);
  const r = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root }); assert.equal(r.ok, true); assert.equal(r.sessionId, 's-new-1'); assert.equal(r.swapped, true); assert.equal(h.calls.rename, 1); assert.equal(h.wsList[0].sessionIds.includes('s-old'), false);
  const rows = createRoomStore({ root }).table(); assert.deepEqual(rows.map((x) => [x.sessionId, x.state, x.epoch]), [['s-old', 'retiring', 4], ['s-new-1', 'active', 5]]);
  const h2 = hostMock({ ids: ['s-old'] }), root2 = rootOf(t); await ensureHerWorkspace({ workspaceRegistry: h2.reg, root: root2 }); await createRoomStore({ root: root2 }).bind(HER_SCOPE, 's-old', 2);
  const r2 = await ensureTalkSession({ workspaceRegistry: h2.reg, sessionController: h2.sc, root: root2 });
  assert.equal(r2.ok, true); assert.equal(r2.reused, true); assert.equal(r2.sessionId, 's-old');
  assert.equal(h2.calls.createSession, 0); assert.equal(h2.calls.rename, 0); assert.equal(herActiveBinding(root2).sessionId, 's-old');
  const h3 = hostMock(), root3 = rootOf(t);
  await ensureHerWorkspace({ workspaceRegistry: h3.reg, root: root3 }); await createRoomStore({ root: root3 }).bind(HER_SCOPE, 'old-s', 2);
  const r3 = await ensureTalkSession({ workspaceRegistry: h3.reg, sessionController: { ...h3.sc, async has() { return true; } }, root: root3 }); assert.equal(r3.ok, true); assert.equal(r3.sessionId, 's-new-1'); assert.equal(r3.swapped, true);
});
test('换设备三态：sc.get 抛错 → 保守存活不重建/不 swap；明确不存在再看 ws.sessionIds；空数组 → swapped', async (t) => {
  const root = rootOf(t), h = hostMock(), scNull = { ...h.sc, async get() { return null; } }; assert.equal((await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root })).sessionId, 's-new-1');
  assert.equal((await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: scNull, root })).reused, true); // ws.sessionIds 含它 → 仍存活
  const h2 = hostMock(), root2 = rootOf(t), scNull2 = { ...h2.sc, async get() { return null; } }; await ensureHerWorkspace({ workspaceRegistry: h2.reg, root: root2 }); await createRoomStore({ root: root2 }).bind(HER_SCOPE, 's-old', 4);
  const r4 = await ensureTalkSession({ workspaceRegistry: h2.reg, sessionController: scNull2, root: root2 });
  assert.equal(r4.ok, true); assert.equal(r4.swapped, true); assert.equal(r4.sessionId, 's-new-1'); assert.equal(h2.calls.createSession, 1);
  const rootT = rootOf(t), wsT = { id: 'w1', path: herWorkspaceDir(rootT), title: '她的家', async setTitle() {} }, regT = { async list() { return [wsT]; }, async get() { return wsT; }, async create() { throw new Error('不该 create'); } };
  await createRoomStore({ root: rootT }).bind(HER_SCOPE, 's-1', 1);
  const scT = { async get() { throw new Error('db'); }, async create() { throw new Error('不该 create'); }, async rename() { throw new Error('不该 rename'); } };
  const rt = await ensureTalkSession({ workspaceRegistry: regT, sessionController: scT, root: rootT }); assert.equal(rt.ok, true); assert.equal(rt.reused, true); assert.equal(rt.sessionId, 's-1');
  // 多查询接口汇总：get 抛错 + has 明确 false → 明确不存在 → 第二次挂载 swapped 新建 s2
  const root8 = rootOf(t), ws8 = { id: 'w1', path: herWorkspaceDir(root8), title: '她的家', async setTitle() {} }, reg8 = { async list() { return [ws8]; }, async get() { return ws8; }, async create() { throw new Error('不该 create'); } };
  let n8 = 0; const sc8 = { async get() { throw new Error('db'); }, async has() { return false; }, async create() { n8 += 1; return { sessionId: 's' + n8 }; }, async rename() {} };
  assert.equal((await ensureTalkSession({ workspaceRegistry: reg8, sessionController: sc8, root: root8 })).sessionId, 's1');
  const r8b = await ensureTalkSession({ workspaceRegistry: reg8, sessionController: sc8, root: root8 }); assert.equal(r8b.ok, true); assert.equal(r8b.swapped, true); assert.equal(r8b.sessionId, 's2'); assert.equal(n8, 2);
  const h5 = hostMock(), root5 = rootOf(t), renamed5 = []; await ensureHerWorkspace({ workspaceRegistry: h5.reg, root: root5 }); mkdirSync(join(root5, 'rooms'), { recursive: true });
  writeFileSync(join(root5, 'rooms', 'pending-session.json'), JSON.stringify({ sessionId: 'old-session', workspaceId: 'old-ws', scope: HER_SCOPE }));
  const r5 = await ensureTalkSession({ workspaceRegistry: h5.reg, sessionController: { ...h5.sc, async has() { return true; }, async rename(x) { renamed5.push(x.sessionId); return h5.sc.rename(x); } }, root: root5 });
  assert.equal(r5.ok, true); assert.equal(r5.sessionId, 's-new-1'); assert.deepEqual(renamed5, ['s-new-1']);
});
test('标题操作失败可见可重试：rename 抛错 → rename-failed 且不写绑定；setTitle 抛错 → workspace-title-failed', async (t) => {
  const root = rootOf(t), h = hostMock(); let bad = true;
  const sc = { ...h.sc, async rename(x) { if (bad) throw new Error('no'); return h.sc.rename(x); } };
  const r1 = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: sc, root }); assert.equal(r1.ok, false); assert.equal(r1.why, 'rename-failed'); assert.equal(r1.sessionId, 's-new-1'); assert.equal(herActiveBinding(root), null);
  assert.equal(existsSync(join(root, 'rooms', 'pending-session.json')), true);
  bad = false;
  const r2 = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: sc, root });
  assert.equal(r2.ok, true); assert.equal(r2.sessionId, 's-new-1'); assert.equal(herActiveBinding(root).sessionId, 's-new-1'); assert.equal(h.calls.createSession, 1);
  assert.equal((await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: sc, root })).reused, true);
  const h3 = hostMock(), root3 = rootOf(t); await ensureHerWorkspace({ workspaceRegistry: h3.reg, root: root3 }); mkdirSync(join(root3, 'rooms'), { recursive: true });
  writeFileSync(join(root3, 'rooms', 'pending-session.json'), JSON.stringify({ sessionId: 'dead-p', workspaceId: 'w1', scope: HER_SCOPE }));
  const r3 = await ensureTalkSession({ workspaceRegistry: h3.reg, sessionController: h3.sc, root: root3 });
  assert.equal(r3.ok, true); assert.equal(r3.sessionId, 's-new-1'); assert.equal(herActiveBinding(root3).sessionId, 's-new-1');
  const h2 = hostMock(), root2 = rootOf(t); await ensureHerWorkspace({ workspaceRegistry: h2.reg, root: root2 });
  h2.wsList[0].title = '旧名'; h2.wsList[0].setTitle = async () => { throw new Error('no'); };
  const w1 = await ensureHerWorkspace({ workspaceRegistry: h2.reg, root: root2 });
  assert.equal(w1.ok, false); assert.equal(w1.why, 'workspace-title-failed'); assert.equal(w1.workspaceId, 'w1'); assert.equal(h2.calls.createWs, 1);
  h2.wsList[0].setTitle = async (x) => { h2.wsList[0].title = x; };
  assert.equal((await ensureHerWorkspace({ workspaceRegistry: h2.reg, root: root2 })).ok, true); assert.equal(h2.wsList[0].title, '她的家');
});
test('rename 缺失 → no-session-rename 且不 create', async (t) => {
  const root = rootOf(t), h = hostMock(); const r = await ensureTalkSession({ workspaceRegistry: h.reg, sessionController: { async create() { throw new Error('不该 create'); } }, root });
  assert.equal(r.ok, false); assert.equal(r.why, 'no-session-rename'); assert.equal(h.calls.createSession, 0);
});
test('挂载接线：bootstrap 落盘 → entry 现查 rooms 绑定 → agent/created 对她 allow、对别的 agent 只 deny perch_*', async (t) => {
  const root = rootOf(t), h = hostMock(), routes = [], listeners = {}, restricted = [], denied = [], sect = [];
  const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; }, restrict() { throw new Error('不该全局 restrict'); } },
    on(name, fn) { listeners[name] = fn; return () => {}; }, effect(fn) { return fn(); }, workspaceRegistry: h.reg, sessionController: h.sc };
  apply(ctx, { root });
  const entry = routes.find((x) => x.path === '/perch/api/entry');
  for (let i = 0; i < 200 && !herActiveBinding(root); i += 1) await new Promise((r) => setTimeout(r, 10));
  const j = ask(entry);
  assert.equal(j.mode, 'continue'); assert.equal(j.target.sessionId, 's-new-1'); assert.equal(h.calls.createSession, 1); assert.equal(typeof listeners['agent/created'], 'function');
  listeners['agent/created']({ agent: { id: 's-new-1', ctx: { tools: { restrict(x) { restricted.push(x); } }, systemPrompt: { section(s) { sect.push(s); return () => {}; } } } } });
  assert.deepEqual(restricted, [{ allow: [...ALLOWED_HOST_TOOLS, ...PERCH_TOOLS] }]);
  assert.deepEqual(sect.map((s) => [s.name, s.order, s.text]), [['harness:identity', -1000, '']]);
  listeners['agent/created']({ agent: { id: 'lead-s1', ctx: { tools: { restrict(x) { denied.push(x); } }, systemPrompt: { section() { throw new Error('不该给别的 agent 加 section'); } } } } });
  assert.deepEqual(denied, [{ deny: [...PERCH_TOOLS] }], 'G01：别的 agent 只隐藏 perch_*，不碰宿主工具面');
  listeners['agent/created']({ agent: { id: 's-new-1', ctx: { tools: { restrict() { throw new Error('boom'); } } } } });
  listeners['agent/created']({ agent: { id: 's-new-1' } });
  listeners['agent/created']({ agent: { id: 'lead-no-tools' } });
  assert.equal(restricted.length, 1); assert.equal(denied.length, 1); assert.equal(sect.length, 1);
  const ctx2 = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } }; apply(ctx2, { root, requestEpoch: 99 });
  const j2 = ask(routes.filter((x) => x.path === '/perch/api/entry').at(-1));
  assert.equal(j2.mode, 'stop'); assert.equal(j2.reason, 'stale-epoch'); assert.equal(j2.target, null);
  const routes3 = [], ctx3 = { webServer: { register(route) { routes3.push(route); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx3, { root: rootOf(t), binding: { sessionId: 'cfg-s', state: 'active', epoch: 1 } });
  const j3 = ask(routes3.find((x) => x.path === '/perch/api/entry')); assert.equal(j3.mode, 'first'); assert.equal(j3.reason, 'no-binding');
});
test('挂载时已在线的 agent 也按身份补掩码：她 allow 收窄，别的只 deny perch_*', async (t) => {
  const root = rootOf(t), h = hostMock(), restricted = [], denied = [], sect = [];
  const herAgent = { id: 's-new-1', ctx: { tools: { restrict(x) { restricted.push(x); } }, systemPrompt: { section(s) { sect.push(s); return () => {}; } } } };
  const otherAgent = { id: 'lead-existing', ctx: { tools: { restrict(x) { denied.push(x); } } } };
  const agents = { list() { return [herAgent, otherAgent]; } };
  const ctx = { webServer: { register() { return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } },
    agents, on() { return () => {}; }, effect(fn) { return fn(); }, workspaceRegistry: h.reg, sessionController: h.sc };
  apply(ctx, { root });
  for (let i = 0; i < 200 && !herActiveBinding(root); i += 1) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(restricted, [{ allow: [...ALLOWED_HOST_TOOLS, ...PERCH_TOOLS] }]);
  assert.deepEqual(denied, [{ deny: [...PERCH_TOOLS] }]);
  assert.deepEqual(sect.map((s) => s.name), ['harness:identity']);
});
test('创建期间 agent/created 先挂起，bootstrap 绑定落盘后按 rooms 补 restrict', async (t) => {
  const root = rootOf(t), wsList = [], listeners = {}, restricted = [], sect = [];
  let release; const gate = new Promise((r) => { release = r; });
  const reg = { async list() { await gate; return wsList.slice(); }, async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { const w = { id: 'w1', path: dir, title, sessionIds: [], async setTitle() {} }; wsList.push(w); return w; } };
  const sc = { async create() { return { sessionId: 's-1' }; }, async rename() {} };
  const ctx = { webServer: { register() { return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } },
    on(n, f) { listeners[n] = f; return () => {}; }, effect(fn) { return fn(); }, workspaceRegistry: reg, sessionController: sc };
  apply(ctx, { root });
  listeners['agent/created']({ agent: { id: 's-1', ctx: { tools: { restrict(x) { restricted.push(x); } }, systemPrompt: { section(s) { sect.push(s); return () => {}; } } } } });
  assert.equal(restricted.length, 0);
  release();
  for (let i = 0; i < 200 && !herActiveBinding(root); i += 1) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restricted.length, 1); assert.deepEqual(restricted[0], { allow: [...ALLOWED_HOST_TOOLS, ...PERCH_TOOLS] });
  assert.deepEqual(sect.map((s) => s.name), ['harness:identity']); assert.equal(sect[0].text, '');
});
test('换设备：sc.get 明确不存在且 ws 无 sessionIds → 失效新建 + CAS（不能回到 true）', async (t) => {
  const root = rootOf(t), ws = { id: 'w1', path: herWorkspaceDir(root), title: '她的家', async setTitle() {} };
  const reg = { async list() { return [ws]; }, async get() { return ws; }, async create() { throw new Error('不该 create'); } };
  const sc = { async get() { return null; }, async create() { return { sessionId: 's-new' }; }, async rename() {} };
  await createRoomStore({ root }).bind(HER_SCOPE, 'dead-sess', 3);
  const r = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root });
  assert.equal(r.ok, true); assert.equal(r.swapped, true); assert.equal(r.sessionId, 's-new');
  assert.deepEqual(createRoomStore({ root }).table().map((x) => [x.sessionId, x.state, x.epoch]), [['dead-sess', 'retiring', 3], ['s-new', 'active', 4]]);
});
test('工作台目录不可用：dir 被普通文件占用 → workspace-dir-unusable，不 create 不复用', async (t) => {
  const root = join(tmp(t), '.dsh-perch'), work = herWorkspaceDir(root);
  mkdirSync(root, { recursive: true }); writeFileSync(work, 'x');
  const rec = { id: 'w1', path: work, title: '她的家', async setTitle() {} }; let creates = 0;
  const reg = { async list() { return [rec]; }, async get() { return rec; }, async create() { creates += 1; return rec; } };
  assert.deepEqual(await ensureHerWorkspace({ workspaceRegistry: reg, root }), { ok: false, why: 'workspace-dir-unusable', dir: work }); assert.equal(creates, 0);
});
test('ws 实体（list）作为归属回落源：ws.sessionIds [] + get 抛错 → 第二次不 reused，新建 s2 + swap', async (t) => {
  const root = rootOf(t), ws = { id: 'w1', path: herWorkspaceDir(root), title: '她的家', sessionIds: [], async setTitle() {} };
  const reg = { async list() { return [ws]; }, async get() { throw new Error('get down'); }, async create() { throw new Error('不该 createWs'); } };
  let n = 0; const sc = { async create() { n += 1; return { sessionId: 's' + n }; }, async rename() {} };
  const r1 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root }); assert.equal(r1.ok, true); assert.equal(r1.sessionId, 's1');
  const r2 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root });
  assert.equal(r2.ok, true); assert.equal(r2.reused, undefined); assert.equal(r2.sessionId, 's2'); assert.equal(r2.swapped, true); assert.equal(n, 2);
});
test('r11 新工作区有旧 active 时 create 失败保留 rebind：下次挂载不复用旧绑定，强制新建 new-device + swap', async (t) => {
  const root = rootOf(t); let ws = null, failCreate = true;
  const reg = { async list() { return ws ? [ws] : []; }, async get() { return ws; }, async create(dir, title) { ws = { id: 'w1', path: dir, title, async setTitle() {} }; return ws; } };
  const sc = { async create() { if (failCreate) throw new Error('down'); return { sessionId: 'new-device' }; }, async rename() {} };
  await createRoomStore({ root }).bind(HER_SCOPE, 'old-device', 3);
  const r1 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root }); assert.equal(r1.ok, false); assert.equal(r1.why, 'session-create-failed');
  assert.equal(existsSync(join(root, 'rooms', 'rebind.json')), true); assert.equal(herActiveBinding(root).sessionId, 'old-device');
  failCreate = false;
  const r2 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root }); assert.equal(r2.ok, true); assert.equal(r2.sessionId, 'new-device'); assert.equal(r2.swapped, true);
  assert.deepEqual(createRoomStore({ root }).table().map((x) => [x.sessionId, x.state, x.epoch]), [['old-device', 'retiring', 3], ['new-device', 'active', 4]]);
  assert.equal(existsSync(join(root, 'rooms', 'rebind.json')), false);
});

test('core-229 挂载依赖：inject 声明 workspaceRegistry/sessionController；apply 时服务未就绪 → 就绪后自动重试成功', async (t) => {
  const mod = await import('../../plugin/index.js');
  for (const k of ['workspaceRegistry', 'sessionController']) assert.ok(mod.inject.includes(k), 'inject 应包含 ' + k);
  const root = rootOf(t), h = hostMock(), routes = [];
  let ready = false;
  const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } }, on() { return () => {}; }, effect(fn) { return fn(); },
    get(k) { if (!ready) return undefined; if (k === 'workspaceRegistry') return h.reg; if (k === 'sessionController') return h.sc; return undefined; } };
  apply(ctx, { root });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(herActiveBinding(root), null);
  ready = true;
  for (let i = 0; i < 100 && !herActiveBinding(root); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.ok(herActiveBinding(root), '服务就绪后重试应建成绑定');
  assert.equal(ask(routes.find((x) => x.path === '/perch/api/entry')).mode, 'continue');
});

test('0.4 Workspace 实体：无 path，按 defaultEnvironmentId/mainDirectory 找回既有工作区；created 正确且重启不误换房', async (t) => {
  const root = rootOf(t), work = herWorkspaceDir(root);
  const envs = new Map(); let createWs = 0, createSession = 0; const wsList = [];
  const reg = {
    environments: { mainDirectory(id) { return envs.get(id) || ''; } },
    async list() { return wsList.slice(); },
    async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { createWs += 1; const id = 'w' + createWs, eid = 'env' + createWs; envs.set(eid, dir); const w = { id, title, defaultEnvironmentId: eid, sessionIds: [], async setTitle(x) { w.title = x; } }; wsList.push(w); return w; },
  };
  let n = 0; const sc = {
    async create({ workspaceId }) { createSession += 1; const id = 's' + (++n); const w = wsList.find((x) => x.id === workspaceId); if (w) w.sessionIds.push(id); return { sessionId: id }; },
    async rename() {},
  };
  const first = await ensureHerWorkspace({ workspaceRegistry: reg, root });
  assert.equal(first.ok, true); assert.equal(first.created, true); assert.equal(createWs, 1); assert.equal(first.dir, work);
  assert.equal(Object.prototype.hasOwnProperty.call(first.workspace, 'path'), false, '0.4 实体没有 path');
  const r1 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root });
  assert.equal(r1.ok, true); assert.equal(r1.sessionId, 's1'); assert.equal(createSession, 1);
  const second = await ensureHerWorkspace({ workspaceRegistry: reg, root });
  assert.equal(second.ok, true); assert.equal(second.created, false, '0.4 既有工作区不能误判为新建'); assert.equal(second.workspaceId, 'w1'); assert.equal(createWs, 1);
  const r2 = await ensureTalkSession({ workspaceRegistry: reg, sessionController: sc, root });
  assert.equal(r2.ok, true); assert.equal(r2.reused, true); assert.equal(r2.sessionId, 's1'); assert.equal(createSession, 1);
  assert.equal(herActiveBinding(root).sessionId, 's1');
  wsList[0].title = '鱼'; const third = await ensureHerWorkspace({ workspaceRegistry: reg, root });
  assert.equal(third.created, false); assert.equal(third.workspace.title, '她的家');
});
