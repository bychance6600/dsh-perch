// 换房工具面回归：新会话 agent/created 早于 rooms CAS swap 时不能被先 deny perch_*；换房收尾必须 allow 收窄。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herActiveBinding, herWorkspaceDir, HER_SCOPE } from '../../src/herhome.js';
import { createRoomStore } from '../../src/roomtx.js';
import { ALLOWED_HOST_TOOLS, PERCH_TOOLS } from '../../src/toolsurface.js';

const off = () => {};
const waitFor = async (fn, ms = 2000) => { for (let i = 0; i < ms / 10 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 10)); return fn(); };

function makeAgent(id) {
  const state = { allow: null, deny: new Set(), calls: [], sections: [] };
  const agent = {
    id,
    ctx: {
      tools: {
        restrict(rule) {
          state.calls.push(rule);
          if (Array.isArray(rule.allow)) state.allow = rule.allow.slice();
          if (Array.isArray(rule.deny)) for (const name of rule.deny) state.deny.add(name);
        },
      },
      systemPrompt: { section(def) { state.sections.push(def); return off; } },
    },
  };
  return { agent, state, visible: (all) => (state.allow ? state.allow : all).filter((name) => !state.deny.has(name)) };
}

function hostMock(root, listeners) {
  const wsList = [{
    id: 'w1', path: herWorkspaceDir(root), title: '她的家', sessionIds: ['old-1'],
    async setTitle() {},
  }];
  const archived = [];
  const created = [];
  const reg = {
    async list() { return wsList.slice(); },
    async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { const w = { id: 'w2', path: dir, title, sessionIds: [], async setTitle() {} }; wsList.push(w); return w; },
    async archiveSession(sessionId, options) { archived.push([sessionId, options]); },
  };
  let n = 0;
  const sc = {
    async create({ workspaceId }) {
      n += 1;
      const id = `new-${n}`;
      const w = wsList.find((x) => x.id === workspaceId);
      if (w) w.sessionIds.push(id);
      // 模拟宿主真实时序：会话 create 期间就发出 agent/created，此时 rooms.json 还没有 swap 到新会话。
      const her = makeAgent(id);
      created.push(her);
      if (typeof listeners['agent/created'] === 'function') listeners['agent/created']({ agent: her.agent });
      return { sessionId: id };
    },
    async rename() {},
  };
  return { reg, sc, wsList, archived, created };
}

test('换房：agent/created 早于 rooms swap 时不被 deny，换房收尾后她仍拥有全部 perch_* 工具；其他 agent 照常隐藏', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-rot-tools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, '.dsh-perch');
  await createRoomStore({ root }).bind(HER_SCOPE, 'old-1', 2);
  const listeners = {};
  const h = hostMock(root, listeners);
  // 宿主不暴露 agents 表/resolveAgent（hostAgentOf 返回 null）：只能靠换房窗口挂起的 agent 兜底。
  const routes = [];
  const ctx = {
    webServer: { register(route) { routes.push(route); return off; } },
    tools: { register() { return off; }, guard() { return off; } },
    on(name, fn) { listeners[name] = fn; return off; },
    effect(fn) { return fn(); },
    get(k) { return k === 'workspaceRegistry' ? h.reg : k === 'sessionController' ? h.sc : undefined; },
    workspaceRegistry: h.reg, sessionController: h.sc,
  };
  apply(ctx, { root });
  await new Promise((r) => setTimeout(r, 100)); // 等挂载期 bootstrap 收尾（ready）
  assert.equal(herActiveBinding(root)?.sessionId, 'old-1');

  const rotate = routes.find((r) => r.path === '/perch/api/rotate');
  assert.ok(rotate, '换房接口已注册');
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
  await rotate.handler({ method: 'POST', url: '/perch/api/rotate', body: {} }, res, { authenticated: true, viewer: 'owner', instanceId: 'o1' });
  assert.equal(res.statusCode, 200, res.body);
  const out = JSON.parse(res.body);
  assert.equal(out.ok, true); assert.equal(out.rotated, true); assert.equal(out.sessionId, 'new-1');
  assert.equal(herActiveBinding(root)?.sessionId, 'new-1');

  const her = h.created.find((x) => x.agent.id === 'new-1');
  assert.ok(her, '换房期间创建了她的新 agent');
  assert.equal(her.state.calls.some((c) => Array.isArray(c.deny)), false, '新 her agent 从未被 deny perch_*');
  assert.ok(Array.isArray(her.state.allow), '最终收到 allow 收窄');
  for (const name of [...ALLOWED_HOST_TOOLS, ...PERCH_TOOLS]) assert.ok(her.state.allow.includes(name), `allow 含 ${name}`);
  const visible = her.visible([...ALLOWED_HOST_TOOLS, ...PERCH_TOOLS]);
  for (const name of PERCH_TOOLS) assert.ok(visible.includes(name), `换房后可见 ${name}`);
  assert.deepEqual(her.state.sections.map((s) => s.name), ['harness:identity']);

  // 对照：换房期间创建的别的 agent 在收尾时仍被隐藏 perch_*。
  const lead = makeAgent('lead-during-rotation');
  listeners['agent/created']({ agent: lead.agent });
  assert.ok(lead.state.deny.has('perch_recall') && lead.state.deny.has('perch_remember'), '非她 agent 被 deny perch_*');
  assert.equal(lead.state.allow, null);
  assert.equal(lead.visible([...PERCH_TOOLS]).length, 0);
});
