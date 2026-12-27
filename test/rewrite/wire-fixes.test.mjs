// 体检修复回归：干净安装默认数据根、新写入口（印象/关系/承诺问题/里程碑/矛盾）、同 callId 幂等、能力收窄与工具描述。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, resolvePluginConfig } from '../../plugin/index.js';
import { pathsFor } from '../../src/home.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { impressions } from '../../src/impression.js';
import { relationSignals, openItems } from '../../src/relation.js';
import { graphStatus } from '../../src/graphstatus.js';
import { selfPage } from '../../src/selfpage.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { visibleHostTools, DEFAULT_CAPABILITIES, PERCH_TOOLS } from '../../src/toolsurface.js';

const off = () => {};
const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-wirefix-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

function hostCtx({ listeners = {}, restricted = [], registered = [], routes = [] } = {}) {
  const disposers = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return off; } },
    tools: {
      register(tool) { registered.push(tool); return off; },
      guard() { return off; },
      restrict(x) { restricted.push(x); return off; },
    },
    systemPrompt: { section() { return off; }, context() { return off; } },
    on(name, fn) { listeners[name] = fn; return off; },
    get() { return undefined; },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  return { ctx, disposers, dispose() { for (const d of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } } };
}

const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });

test('干净安装（完整接线）：默认根 + provisionHome + 设置 GET 可读 + perch_remember 写进默认账本', async (t) => {
  const root = tmp(t);
  const oldHome = process.env.DSH_PERCH_HOME, oldRoost = process.env.DSH_ROOST_HOME;
  process.env.DSH_PERCH_HOME = root; delete process.env.DSH_ROOST_HOME;
  t.after(() => { if (oldHome === undefined) delete process.env.DSH_PERCH_HOME; else process.env.DSH_PERCH_HOME = oldHome; if (oldRoost === undefined) delete process.env.DSH_ROOST_HOME; else process.env.DSH_ROOST_HOME = oldRoost; });
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  apply(h.ctx, {});
  const paths = pathsFor(root);
  assert.equal(existsSync(paths.config), true, '默认根下 provisionHome 建了 config.json');
  assert.equal(existsSync(paths.ledger), true, '默认根下建了 ledger 目录');
  const settings = routes.find((r) => r && r.path === '/perch/api/settings');
  assert.ok(settings, 'settings 路由已注册');
  const res = resOf();
  await settings.handler({ method: 'GET', url: '/perch/api/settings' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).settings.day.wakesPerDay, 4, '默认设置可读');
  const remember = registered.find((x) => x.name === 'perch_remember');
  assert.ok(remember, 'perch_remember 已注册');
  const r = await remember.execute({ text: '默认根里记一笔', kind: 'promise' }, { callId: 'clean-1' });
  assert.equal(r.ok, true);
  assert.ok(readEvents(paths.events).some((e) => e.id === 'clean-1:result'), '写进默认根账本');
});

test('显式配置保持旧口径：原对象返回、不补路径、不建目录、不 provision', (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  const cfg = { ledgerFile: file };
  const r = resolvePluginConfig({ get() {} }, cfg);
  assert.equal(r.config, cfg, '显式配置原样返回同一对象（后续改 cfg 仍可见）');
  assert.equal(r.provision, false);
  assert.equal(cfg.settingsRoot, undefined);
  assert.equal(existsSync(join(dir, 'config.json')), false);
  assert.equal(resolvePluginConfig({}, {}).root, '', '测试/非宿主空 ctx 不启用默认根');
});

test('新写入口：印象/关系/承诺问题/里程碑/矛盾都能被对应派生函数读到', async (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  apply(h.ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001', capabilities: {}, conversation: { kind: 'owner', id: null } });
  openLedger({ file }).append({
    id: 'ev-base', turn_id: 'seed', type: 'utterance', action: 'say', ts: '2026-12-20T10:00:00.000Z',
    body: '小满说自己喜欢咖啡', refs: [], tags: [], fidelity: 'original',
    source: { kind: 'owner', person_id: 'p-xiaoman' }, audience: { kind: 'public', id: null },
  });
  const rem = registered.find((x) => x.name === 'perch_remember');
  assert.ok(rem, 'perch_remember 已注册');
  const call = (args, id) => rem.execute(args, { callId: id });

  const imp = await call({ kind: 'impression', text: '我觉得小满很温柔', about: 'p-xiaoman', refs: ['ev-base'] }, 'k-imp');
  assert.equal(imp.ok, true, JSON.stringify(imp));
  const rel = await call({ kind: 'relation', text: '和小满的关系', about: 'p-xiaoman', scope: '朋友', permit: '可以诉苦', survived: '吵过一次' }, 'k-rel');
  assert.equal(rel.ok, true, JSON.stringify(rel));
  const prom = await call({ kind: 'promise', text: '答应周五陪她看展' }, 'k-prom');
  assert.equal(prom.ok, true);
  const ques = await call({ kind: 'question', text: '她到底喜不喜欢猫' }, 'k-ques');
  assert.equal(ques.ok, true);
  const mile = await call({ kind: 'milestone', text: '今天我第一次写下里程碑' }, 'k-mile');
  assert.equal(mile.ok, true);
  // A4：contradicts=true 至少一条 refs 指向 judgment（旧行为允许指 utterance，已按规格收紧）。
  const jCoffee = await call({ kind: 'judgment', text: '我喜欢咖啡', stance: 'hold' }, 'k-jcoffee');
  assert.equal(jCoffee.ok, true, JSON.stringify(jCoffee));
  const contra = await call({ kind: 'judgment', text: '其实她后来不喜欢咖啡了', contradicts: true, refs: [jCoffee.eventId] }, 'k-contra');
  assert.equal(contra.ok, true, JSON.stringify(contra));

  const events = readEvents(file);
  const impEv = events.find((e) => e.id === imp.eventId);
  assert.equal(impEv.type, 'think');
  assert.equal(impEv.action, 'think');
  assert.deepEqual(impEv.source, { kind: 'her', person_id: 'p-xiaoman' });
  assert.ok(impEv.tags.includes('impression') && impEv.tags.includes('impression:p-xiaoman'));
  assert.equal(impressions(events).items.some((x) => x.subject === 'p-xiaoman' && x.body === '我觉得小满很温柔'), true);
  const sig = relationSignals(events);
  assert.equal(sig.scope.some((x) => x.personId === 'p-xiaoman' && x.value === '朋友'), true);
  assert.equal(sig.permit.some((x) => x.personId === 'p-xiaoman' && x.value === '可以诉苦'), true);
  assert.equal(sig.survived.some((x) => x.personId === 'p-xiaoman' && x.value === '吵过一次'), true);
  const open = openItems(events);
  assert.equal(open.promises.some((x) => x.id === prom.eventId), true);
  assert.equal(open.questions.some((x) => x.id === ques.eventId), true);
  assert.equal(selfPage(events).milestones.some((x) => x.id === mile.eventId), true);
  assert.equal(graphStatus(events).contradictions.some((x) => x.a === jCoffee.eventId && x.b === contra.eventId), true);

  const closedP = await call({ kind: 'promise-fulfilled', text: '兑现了', refs: [prom.eventId] }, 'k-prom-close');
  const closedQ = await call({ kind: 'question-dropped', text: '不再追问', refs: [ques.eventId] }, 'k-ques-close');
  assert.equal(closedP.ok, true);
  assert.equal(closedQ.ok, true);
  const open2 = openItems(readEvents(file));
  assert.equal(open2.promises.some((x) => x.id === prom.eventId), false);
  assert.equal(open2.questions.some((x) => x.id === ques.eventId), false);
});

test('参数与引用校验：新 kind 缺必填参数/坏 refs 拒且不落账', async (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  apply(h.ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, capabilities: {}, conversation: { kind: 'owner', id: null } });
  const rem = registered.find((x) => x.name === 'perch_remember');
  const bad = [
    [{ kind: 'impression', text: 'x' }, 'missing about/refs'],
    [{ kind: 'impression', text: 'x', about: 'p1' }, 'missing refs'],
    [{ kind: 'relation', text: 'x', about: 'p1' }, 'no signals'],
    [{ kind: 'relation', text: 'x', scope: 'a' }, 'missing about'],
    [{ kind: 'promise-fulfilled', text: 'x' }, 'missing refs'],
    [{ kind: 'judgment', text: 'x', contradicts: true }, 'contradicts without refs'],
  ];
  for (const [args, why] of bad) {
    const r = await rem.execute(args, { callId: 'bad-' + why });
    assert.equal(r.ok, false, why);
  }
  assert.equal(existsSync(file), false, '坏参数一次都没建账本');
});

test('同 callId 幂等：perch_remember 连调两次只写一条', async (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  apply(h.ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, capabilities: {}, conversation: { kind: 'owner', id: null } });
  const rem = registered.find((x) => x.name === 'perch_remember');
  const first = await rem.execute({ text: '同一次调用只记一遍', kind: 'promise' }, { callId: 'same-1' });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, undefined);
  const second = await rem.execute({ text: '同一次调用只记一遍', kind: 'promise' }, { callId: 'same-1' });
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.eventId, first.eventId);
  const evs = readEvents(file);
  assert.equal(evs.filter((e) => e.id === 'same-1:result').length, 1, '账本只有一条同 id 事件');
});

test('能力收窄：restrict 只给可见宿主工具 + 自有工具；guard 拒能力关闭的宿主工具、放行非她会话与可见工具', async (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1, rows: [{ scope: 'perch-main', sessionId: 'her-s', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }], inbox: {},
  }));
  const listeners = {}, registered = [], restricted = [], guards = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: {
      register(tool) { registered.push(tool); return off; },
      guard(fn) { guards.push(fn); return off; },
      restrict(x) { restricted.push(x); return off; },
    },
    on(name, fn) { listeners[name] = fn; return off; },
    effect(fn) { const d = fn(); if (typeof d === 'function') t.after(() => { try { d(); } catch { /* */ } }); return d; },
  };
  const caps = { ...DEFAULT_CAPABILITIES, web: false, files: true, draw: false, meme: false, present: false, stickers: false };
  apply(ctx, { ledgerFile: file, workspaceRoot: dir, capabilities: caps });
  assert.equal(listeners['agent/created'] !== undefined, true, '注册了 agent/created 监听');
  listeners['agent/created']({ agent: { id: 'her-s', ctx: { tools: { restrict(x) { restricted.push(x); } }, systemPrompt: { section() { return off; } } } } });
  assert.equal(restricted.length, 1);
  const allow = restricted[0].allow;
  const visible = visibleHostTools({ capabilities: caps });
  for (const name of visible) assert.ok(allow.includes(name), `可见宿主工具 ${name} 在 allow`);
  for (const name of PERCH_TOOLS) assert.ok(allow.includes(name), `自有工具 ${name} 在 allow`);
  for (const offName of ['web_search', 'web_fetch', 'comfy_draw', 'present', 'send_sticker']) {
    assert.equal(allow.includes(offName), false, `能力关闭的 ${offName} 不在 allow`);
  }
  const guard = guards[0];
  assert.equal(typeof guard, 'function');
  assert.deepEqual(guard({ name: 'web_search', agent: { id: 'her-s' } }), { reason: '这个工具现在不能用' });
  assert.equal(guard({ name: 'read', agent: { id: 'her-s' } }), undefined, '可见宿主工具放行');
  assert.equal(guard({ name: 'web_search', agent: { id: 'someone-else' } }), undefined, '非她会话 fail-open');
  assert.equal(guard({ name: 'perch_remember', agent: { id: 'her-s' } }), undefined, '自有工具放行');
});

test('perch_watch 描述如实：抽画面故事板 + 字幕/转写，frames 控格数，transcript_only 只听', () => {
  const d = TOOL_DEFINITIONS.find((x) => x.name === 'perch_watch');
  assert.ok(d.description.includes('故事板'));
  assert.ok(d.description.includes('格号') && d.description.includes('时间码'));
  assert.ok(d.description.includes('frames'));
  assert.ok(d.description.includes('transcript_only'));
  assert.ok(d.description.includes('抖音'));
  assert.equal(/关键格/.test(d.description), false, '还没做关键格单图放大，描述不冒充');
});

test('生命周期路由：owner-only；备份现在真写 backups/；重置/删除走独立生命周期运行时路由', async (t) => {
  const dir = tmp(t), file = pathsFor(dir).events;
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  apply(h.ctx, { settingsRoot: dir, ledgerFile: file, workspaceRoot: dir, capabilities: {} });
  mkdirSync(join(dir, 'ledger'), { recursive: true });
  const route = routes.find((r) => r && r.path === '/perch/api/lifecycle');
  assert.ok(route, 'lifecycle 路由已注册');
  openLedger({ file }).append({ id: 'ev-b1', turn_id: 't', type: 'utterance', action: 'say', ts: '2026-12-20T10:00:00.000Z', body: '备份测试', refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const call = async (method, body, peer) => {
    const res = resOf();
    const req = method === 'POST' ? { method, url: '/perch/api/lifecycle', body } : { method, url: '/perch/api/lifecycle' };
    await route.handler(req, res, peer);
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const unauth = await call('POST', { action: 'backup' }, { authenticated: false });
  assert.equal(unauth.status, 401);
  const guest = await call('POST', { action: 'backup' }, { authenticated: true, viewer: 'guest', instanceId: 'g' });
  assert.equal(guest.status, 403);
  const g = await call('GET');
  assert.equal(g.status, 200);
  assert.deepEqual(g.json.actions, { backup: true, reset: false, delete: false }, '旧入口不再谎报能做重置/删除');
  const b = await call('POST', { action: 'backup' });
  assert.equal(b.status, 200);
  assert.equal(b.json.ok, true);
  const { readdirSync } = await import('node:fs');
  const backups = readdirSync(join(dir, 'backups'));
  assert.equal(backups.length, 1, '真写了 1 份备份');
  assert.ok(existsSync(join(dir, 'backups', backups[0], 'events.jsonl')), '备份含账本副本');
  for (const action of ['reset', 'delete']) {
    const r = await call('POST', { action });
    assert.equal(r.status, 400);
    assert.equal(r.json.reason, 'bad-args');
  }
  const bad = await call('POST', { action: 'nope' });
  assert.equal(bad.status, 400);
});

test('settings.speech 真生效：改 ownerCooldownMin 影响 perch_say 判定（无需重启）', async (t) => {
  const dir = tmp(t), file = join(dir, 'events.jsonl');
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, speech: { ownerCooldownMin: 30 } }));
  const routes = [], registered = [];
  const h = hostCtx({ routes, registered });
  t.after(() => h.dispose());
  const calls = [];
  apply(h.ctx, {
    settingsRoot: dir, ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ownerId: '900000001',
    capabilities: {}, conversation: { kind: 'owner', id: null }, activeConversation: { audience: { kind: 'group', id: 'focus' } }, speech: { sinceLastContactMin: 20, hour: 12 },
    send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; },
  });
  const say = registered.find((x) => x.name === 'perch_say');
  const r1 = await say.execute({ to: 'owner', text: '冷却里说一句' }, { callId: 'sp-1' });
  assert.deepEqual(r1, { ok: true, outcome: 'deferred_by_policy' }, '30 分钟冷却下 20 分钟未联系 → 被策略挡');
  assert.equal(calls.length, 0);
  writeFileSync(join(dir, 'config.json'), JSON.stringify({ version: 1, speech: { ownerCooldownMin: 15 } }));
  const r2 = await say.execute({ to: 'owner', text: '放宽后说一句' }, { callId: 'sp-2' });
  assert.deepEqual(r2, { ok: true, outcome: 'delivered' }, '改成 15 后同样条件放行');
  assert.equal(calls.length, 1);
});
