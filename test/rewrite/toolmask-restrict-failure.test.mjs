// 1.2.6 回归：她的 agent 在 tools.restrict({allow}) 抛错（如宿主没有某个可选继承工具）时，
// 不能把“allow 未生效”误判成“不是她”而再 deny 全部 perch_*。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { apply } from '../../plugin/index.js';
import { createRoomStore } from '../../src/roomtx.js';
import { HER_SCOPE } from '../../src/herhome.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';

const off = () => {};

function makeAgent(id, { allowThrows = false, unknownHost = null } = {}) {
  const state = { allows: [], denies: [] };
  const agent = {
    id,
    ctx: {
      tools: {
        restrict(rule) {
          if (Array.isArray(rule.allow)) {
            state.allows.push(rule.allow.slice());
            if (unknownHost && rule.allow.includes(unknownHost)) throw new Error(`tools.restrict() names unknown inherited tool "${unknownHost}"; known inherited tools: read, grep, perch_recall`);
            if (allowThrows) throw new Error('tools.restrict() names unknown inherited tool "optional_host_tool"');
          }
          if (Array.isArray(rule.deny)) state.denies.push(rule.deny.slice());
        },
      },
      systemPrompt: { section() { return off; } },
    },
  };
  return { agent, state };
}

function makeCtx(agents = []) {
  const listeners = {};
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register() { return off; }, guard() { return off; }, restrict() { throw new Error('不该全局 restrict'); } },
    on(name, fn) { listeners[name] = fn; return off; },
    effect(fn) { return fn(); },
    agents: { list() { return agents; } },
  };
  return { ctx, listeners };
}

const rootOf = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-mask-fail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, '.dsh-perch');
};

test('挂载时已在线的她：allow 收窄抛错只告警，不得再 deny perch_*', async (t) => {
  const root = rootOf(t);
  await createRoomStore({ root }).bind(HER_SCOPE, 'her-live', 1);
  const her = makeAgent('her-live', { allowThrows: true });
  const { ctx } = makeCtx([her.agent]);
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
  t.after(() => { console.warn = origWarn; });

  apply(ctx, { root });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(her.state.allows.length, 1, '尝试过 allow 收窄');
  assert.deepEqual(her.state.denies, [], 'allow 抛错不能转成 deny perch_*');
  assert.ok(warns.some((w) => w.includes('restrictAgent') && w.includes('her-live')), '失败原因要留下告警');
});

test('可选宿主工具未注册：从 allow 剔除该宿主工具后重试，仍保留全部 perch_*', async (t) => {
  const root = rootOf(t);
  await createRoomStore({ root }).bind(HER_SCOPE, 'her-optional', 1);
  const her = makeAgent('her-optional', { unknownHost: 'comfy_draw' });
  const { ctx } = makeCtx([her.agent]);
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
  t.after(() => { console.warn = origWarn; });

  apply(ctx, { root });
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(her.state.allows.length, 2, '首次 allow 失败后重试一次');
  assert.equal(her.state.allows[0].includes('comfy_draw'), true);
  assert.equal(her.state.allows[1].includes('comfy_draw'), false, '重试时剔除未知继承工具');
  for (const name of PERCH_TOOLS) assert.ok(her.state.allows[1].includes(name), `重试后 allow 仍含 ${name}`);
  assert.deepEqual(her.state.denies, []);
  assert.deepEqual(warns, [], '成功重试不刷告警');
});

test('启动后 created 的她：allow 收窄抛错不得 deny；别的 agent 仍照常只 deny perch_*', async (t) => {
  const root = rootOf(t);
  await createRoomStore({ root }).bind(HER_SCOPE, 'her-created', 1);
  const { ctx, listeners } = makeCtx([]);
  const origWarn = console.warn;
  console.warn = () => {};
  t.after(() => { console.warn = origWarn; });

  apply(ctx, { root });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(typeof listeners['agent/created'], 'function');

  const her = makeAgent('her-created', { allowThrows: true });
  listeners['agent/created']({ agent: her.agent });
  assert.equal(her.state.allows.length, 1);
  assert.deepEqual(her.state.denies, [], '她自己的 agent 不能被 hide/deny perch_*');

  const other = makeAgent('other-agent');
  listeners['agent/created']({ agent: other.agent });
  assert.deepEqual(other.state.denies, [[...PERCH_TOOLS]], '别的 agent 仍只隐藏 perch_*');
});

test('设置里授权额外工具：显示层/执行守卫放行；未授权与危险工具仍拒；保存后撤旧收窄层并生效', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-tool-grant-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await createRoomStore({ root: dir }).bind(HER_SCOPE, 'her-grant', 1);
  const state = { layers: [], allows: [], disposed: 0 };
  const herAgent = {
    id: 'her-grant',
    ctx: {
      tools: {
        restrict(rule) {
          if (!Array.isArray(rule.allow)) return off;
          const layer = new Set(rule.allow);
          state.layers.push(layer); state.allows.push(rule.allow.slice());
          return () => { state.disposed += 1; const i = state.layers.indexOf(layer); if (i >= 0) state.layers.splice(i, 1); };
        },
        getAll() { return [{ name: 'weather_query' }, { name: 'read' }, { name: 'pwsh' }, { name: 'mcp__demo__search' }]; },
      },
      systemPrompt: { section() { return off; } },
    },
  };
  const allowedNow = () => {
    if (state.layers.length === 0) return new Set();
    return state.layers.reduce((acc, set) => (acc === null ? new Set(set) : new Set([...acc].filter((x) => set.has(x)))), null);
  };
  const routes = []; let guardFn = null;
  const ctx = {
    webServer: { register(r) { routes.push(r); return off; } },
    tools: { register() { return off; }, guard(fn) { guardFn = fn; return off; }, restrict() { throw new Error('不该全局 restrict'); }, getAll() { return herAgent.ctx.tools.getAll(); } },
    on() { return off; }, effect(fn) { return fn(); }, agents: { list() { return [herAgent]; } },
  };
  apply(ctx, { root: dir, settingsRoot: dir });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(typeof guardFn, 'function');
  assert.ok(allowedNow().has('perch_recall') && allowedNow().has('read'), '默认 allow 仍有自有工具与内置能力工具');
  assert.equal(allowedNow().has('weather_query'), false, '未授权插件工具默认不在 allow');
  assert.equal(guardFn({ name: 'weather_query', agent: { id: 'her-grant' } }).reason, '这个工具现在不能用');
  assert.equal(guardFn({ name: 'read', agent: { id: 'her-grant' } }), undefined);
  assert.ok(guardFn({ name: 'pwsh', agent: { id: 'her-grant' } }).reason, '危险工具仍拒');

  const rt = routes.find((r) => r.path === '/perch/api/settings');
  assert.ok(rt, 'settings route present');
  const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
  const gres = resOf();
  await rt.handler({ method: 'GET', url: '/perch/api/settings' }, gres);
  const gj = JSON.parse(gres.body);
  assert.equal(gj.ok, true);
  assert.deepEqual([...gj.toolCandidates].sort(), ['mcp__demo__search', 'weather_query'], '候选只列插件/额外工具，不列内置与危险工具');

  const req = Readable.from([Buffer.from(JSON.stringify({ 'other.extraTools': ['weather_query'] }))]);
  req.method = 'POST'; req.url = '/perch/api/settings';
  const pres = resOf();
  await rt.handler(req, pres);
  assert.equal(pres.statusCode, 200, pres.body);
  assert.equal(JSON.parse(pres.body).settings.other.extraTools[0], 'weather_query');
  assert.equal(state.disposed, 1, '旧收窄层必须先撤掉，避免多层 allow 取交集后新工具仍被掩');
  assert.equal(state.layers.length, 1, '只保留新的一层');
  assert.ok(allowedNow().has('weather_query'), '保存后新 allow 包含授权工具');
  assert.equal(guardFn({ name: 'weather_query', agent: { id: 'her-grant' } }), undefined, '守卫放行已授权工具');
  assert.ok(guardFn({ name: 'mcp__demo__search', agent: { id: 'her-grant' } }).reason, '未勾选的另一个插件工具仍拒');
});
