// 第 8 层运行时换房：投影读数 / 纯决策 / 真实挂载接线（turn/end → 投影 → CAS swap → 归档 → rotation 事件）。
// 只用临时目录与合成投影/账本；不触模型/QQ/网络，不碰正式数据根。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import {
  createRotationRuntime, extractProjectionValues, measureProjection, planRotation, isTurnFailureEvent,
} from '../../src/rotationruntime.js';
import { ensureTalkSession, herActiveBinding, herWorkspaceDir, HER_SCOPE } from '../../src/herhome.js';
import { createRoomStore } from '../../src/roomtx.js';
import { rotationEventsFile } from '../../src/roomwire.js';

const tmpRoot = (t) => { const d = mkdtempSync(join(tmpdir(), 'rot-rt-')); t.after(() => rmSync(d, { recursive: true, force: true })); return join(d, '.dsh-perch'); };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const readLines = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
const waitFor = async (fn, ms = 2000) => { for (let i = 0; i < ms / 10 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 10)); return fn(); };

const valuesOf = (over = {}) => ({
  contextPressure: { pressureTokens: 92, contextWindow: 100 },
  sessionStats: { turns: 10 },
  turnBoundary: { openTurnStartSeq: null },
  userQuestions: { questions: { active: [] } },
  inbox: { queues: { 'next-turn': [], 'next-step': [] }, claim: { pending: [], interrupted: [] } },
  approvalState: { turnOpen: false },
  ...over,
});
const setState = (root, armed, ratio = 0.92) => {
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rotation-state.json'), JSON.stringify({ armed, ratio }), 'utf8');
};

function hostMock({ projection, prefix = 'new' } = {}) {
  const wsList = [], archived = []; let n = 0;
  const reg = {
    async list() { return wsList.slice(); },
    async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { const w = { id: 'w' + (wsList.length + 1), path: dir, title, sessionIds: [], async setTitle(x) { w.title = x; } }; wsList.push(w); return w; },
    async archiveSession(sessionId, options) { archived.push([sessionId, options]); },
  };
  let curProjection = projection;
  const sc = {
    async create({ workspaceId }) { n += 1; const id = `${prefix}-${n}`; const w = wsList.find((x) => x.id === workspaceId); if (w) w.sessionIds.push(id); return { sessionId: id }; },
    async rename() {},
    async projections(_request, signal) {
      // 真实宿主 projection 第一行就是 signal.throwIfAborted()：不传 signal 必须失败，防回归。
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new TypeError('signal required');
      signal.throwIfAborted();
      const v = typeof curProjection === 'function' ? curProjection() : curProjection;
      return { kind: 'sequenced', asOfSeq: 1, values: v };
    },
  };
  const ctx = {
    get(k) { return k === 'workspaceRegistry' ? reg : k === 'sessionController' ? sc : undefined; },
    workspaceRegistry: reg, sessionController: sc,
  };
  return { reg, sc, wsList, archived, ctx, setProjection(v) { curProjection = v; } };
}

async function readyHost(t, { projection, sessionId = 'old-1', epoch = 3 } = {}) {
  const root = tmpRoot(t), h = hostMock({ projection });
  const dir = herWorkspaceDir(root);
  const ws = { id: 'w1', path: dir, title: '她的家', sessionIds: [sessionId], async setTitle() {} };
  h.wsList.push(ws);
  await createRoomStore({ root }).bind(HER_SCOPE, sessionId, epoch);
  return { root, h, ws };
}

test('投影读数：pressure/轮数/自然边界/drain；缺字段 fail-closed（不把未知当齐全）', () => {
  assert.equal(extractProjectionValues({ kind: 'sequenced', values: { sessionStats: {} } }).sessionStats.turns, undefined);
  assert.equal(extractProjectionValues({ ok: true, value: { kind: 'sequenced', values: { a: 1 } } }).a, 1);
  assert.equal(extractProjectionValues(null), null);

  const full = measureProjection(valuesOf({ contextPressure: { pressureTokens: 102, contextWindow: 100 }, sessionStats: { turns: 12 } }));
  assert.equal(full.ratioOk, true); assert.equal(full.ratio, 1); assert.equal(full.turns, 12);
  assert.deepEqual(full.boundary, { closing: true, questionAnswered: true, noPendingActions: true });
  assert.equal(full.boundaryVerdict.boundary, 'natural'); assert.equal(full.drained, true);

  // pressureTokens 缺失 → projectedTokens/surfaceTokens 兜底
  const fb = measureProjection(valuesOf({ contextPressure: { projectedTokens: 85, contextWindow: 100 } }));
  assert.equal(fb.ratio, 0.85);
  // 轮中：未 drain 且边界 not-natural
  const busy = measureProjection(valuesOf({ turnBoundary: { openTurnStartSeq: 7 }, approvalState: { turnOpen: true }, inbox: { queues: { 'next-turn': [1], 'next-step': [] }, claim: { pending: [], interrupted: [] } } }));
  assert.equal(busy.drained, false); assert.equal(busy.boundary.closing, false); assert.equal(busy.boundary.noPendingActions, false);
  // 缺投影字段：natural boundary 记 missing，不硬判自然
  const thin = measureProjection({ contextPressure: { pressureTokens: 92, contextWindow: 100 }, sessionStats: { turns: 10 } });
  assert.equal(thin.boundaryVerdict.boundary, 'unknown'); assert.ok(thin.boundaryVerdict.missing.includes('closing'));
  // 没有压力数据：不自动换
  const none = measureProjection({ sessionStats: { turns: 120 } });
  assert.equal(none.ratioOk, false); assert.equal(none.drained, true);
});

test('纯决策：四档水位/滞回/自然边界/100 轮/手动/失败/建议；手动与故障按 drain 处理', (t) => {
  const root = tmpRoot(t);
  setState(root, true);
  const nat = valuesOf();
  assert.equal(planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 75, contextWindow: 100 } }) }).action.reason, 'prompt-once', '0.70–0.80 prompt');
  assert.equal(planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 82, contextWindow: 100 } }) }).action.reason, 'prompt-once');
  assert.equal(planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 59, contextWindow: 100 } }) }).action.reason, 'silent');
  const pro = planRotation({ root, values: nat });
  assert.equal(pro.action.action, 'rotate'); assert.equal(pro.action.reason, 'proactive'); assert.equal(pro.shouldRotate, true);
  // 非自然边界 → defer 等下一轮
  const notNat = valuesOf({ userQuestions: { questions: { active: ['q1'] } } });
  assert.equal(planRotation({ root, values: notNat }).action.action, 'defer');
  assert.equal(planRotation({ root, values: notNat }).shouldRotate, false);
  // 滞回 unarmed：0.90–0.95 hold；0.95 强制换不受影响
  setState(root, false);
  const hold = planRotation({ root, values: nat });
  assert.equal(hold.action.action, 'hold'); assert.equal(hold.shouldRotate, false);
  const force = planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 95, contextWindow: 100 } }) });
  assert.equal(force.action.reason, 'force'); assert.equal(force.shouldRotate, true);
  // 轮数兜底 100（即使水位低）
  setState(root, true);
  const turns = valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 100 } });
  assert.equal(planRotation({ root, values: turns }).action.reason, 'turn-limit');
  assert.equal(planRotation({ root, values: turns }).shouldRotate, true);
  // 手动/故障：不要求自然边界；轮中不换（drain）
  const low = valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 2 }, turnBoundary: { openTurnStartSeq: 9 }, approvalState: { turnOpen: true } });
  const manBusy = planRotation({ root, values: low, manual: 'owner' });
  assert.equal(manBusy.action.reason, 'manual-owner'); assert.equal(manBusy.drained, false); assert.equal(manBusy.shouldRotate, false);
  assert.equal(planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 2 } }), manual: 'owner' }).shouldRotate, true);
  assert.equal(planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 2 } }), failure: true }).action.reason, 'failure');
  // 建议只建议：不自动换；无效建议退 none
  const sug = planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 2 } }), suggestion: { refs: ['ev-1'], reason: '聊完了' } });
  assert.equal(sug.action.action, 'suggest'); assert.equal(sug.shouldRotate, false);
  const badSug = planRotation({ root, values: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 2 } }), suggestion: { refs: [], reason: 'x' } });
  assert.equal(badSug.action.action, 'none');
  // 没压力数据时手动仍可换，正常退 none
  const noPressure = { sessionStats: { turns: 1 } };
  assert.equal(planRotation({ root, values: noPressure, manual: 'owner' }).shouldRotate, true);
  assert.equal(planRotation({ root, values: noPressure }).action.action, 'none');
  assert.equal(isTurnFailureEvent({ type: 'turn/end', data: { reason: { kind: 'error' } } }), true);
  assert.equal(isTurnFailureEvent({ type: 'turn/end', data: { reason: { kind: 'completed' } } }), false);
});

test('运行时 check：90% 自然边界 → forceRotate CAS swap + 旧会话归档 + rotation 事件（proactive）', async (t) => {
  const { root, h, ws } = await readyHost(t, { projection: valuesOf() });
  const rt = createRotationRuntime({ root, ctx: h.ctx, delayMs: 0 });
  t.after(() => rt.dispose());
  const res = await rt.check();
  assert.equal(res.ok, true); assert.equal(res.rotated, true);
  assert.equal(res.sessionId, 'new-1'); assert.equal(res.previousSessionId, 'old-1');
  assert.equal(res.archived, true);
  assert.deepEqual(h.archived, [['old-1', { stopActivity: true }]]);
  assert.deepEqual(createRoomStore({ root }).table().map((x) => [x.sessionId, x.state, x.epoch]), [['old-1', 'retiring', 3], ['new-1', 'active', 4]]);
  assert.equal(ws.sessionIds.includes('new-1'), true);
  const log = readLines(rotationEventsFile(root));
  assert.deepEqual(log.map((x) => x.kind), ['rotation-started', 'rotation-completed', 'rotation']);
  assert.equal(log[0].trigger, 'proactive'); assert.equal(log[0].boundaryBasis, 'natural'); assert.equal(log[0].oldSession, 'old-1'); assert.equal(log[0].newSession, 'new-1');
  assert.equal(log[2].reason, 'proactive');
  assert.ok(existsSync(join(root, 'rooms', 'rotation-state.json')));
  assert.equal(readJson(join(root, 'rooms', 'rotation-state.json')).armed, false, '0.92 消耗滞回 armed');
});

test('运行时 check：80% 只提示不换；她建议只暴露 suggest；0.5 手动/故障换触发原因正确', async (t) => {
  const low = valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 3 } });
  const { root, h } = await readyHost(t, { projection: low, sessionId: 'old-m' });
  const rt = createRotationRuntime({ root, ctx: h.ctx, delayMs: 0 });
  t.after(() => rt.dispose());
  const sug = await rt.check({ suggestion: { refs: ['ev-1'], reason: '这轮说完了' } });
  assert.equal(sug.rotated, false); assert.equal(sug.action.action, 'suggest');
  assert.equal(existsSync(rotationEventsFile(root)), false, '建议不自动换房');
  const man = await rt.check({ manual: 'owner' });
  assert.equal(man.ok, true); assert.equal(man.rotated, true);
  assert.equal(readLines(rotationEventsFile(root))[0].trigger, 'manual-owner');
  assert.equal(herActiveBinding(root).sessionId, 'new-1');
});

test('运行时 check：轮中手动请求 deferred:drain，不新建；下一轮 drain 后自动按 manual-owner 换', async (t) => {
  const { root, h } = await readyHost(t, { projection: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 3 }, turnBoundary: { openTurnStartSeq: 8 }, approvalState: { turnOpen: true } }) });
  const rt = createRotationRuntime({ root, ctx: h.ctx, delayMs: 0 });
  t.after(() => rt.dispose());
  const first = await rt.check({ manual: 'owner' });
  assert.equal(first.ok, true); assert.equal(first.rotated, false); assert.equal(first.deferred, 'drain');
  assert.equal(herActiveBinding(root).sessionId, 'old-1');
  assert.equal(h.archived.length, 0);
  h.setProjection(valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 3 } }));
  const second = await rt.check();
  assert.equal(second.rotated, true);
  assert.equal(readLines(rotationEventsFile(root))[0].trigger, 'manual-owner');
});

test('运行时 onTurnEnd：绑定会话 error 结束触发 failure 换房；普通轮 0.5 水位不换；别的会话忽略', async (t) => {
  const { root, h } = await readyHost(t, { projection: valuesOf({ contextPressure: { pressureTokens: 50, contextWindow: 100 }, sessionStats: { turns: 3 } }) });
  const timers = [];
  const rt = createRotationRuntime({ root, ctx: h.ctx, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} });
  t.after(() => rt.dispose());
  assert.equal(rt.onTurnEnd('other-session', { type: 'turn/end' }), null);
  rt.onTurnEnd('old-1', { type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal(timers.length, 1);
  timers.shift()();
  await waitFor(() => rt.status().last !== null);
  assert.equal(rt.status().last.rotated, false, '低水位普通轮不换');
  assert.equal(herActiveBinding(root).sessionId, 'old-1');
  rt.onTurnEnd('old-1', { type: 'turn/end', data: { reason: { kind: 'error' } } });
  assert.equal(timers.length, 1);
  timers.shift()();
  await waitFor(() => herActiveBinding(root).sessionId === 'new-1');
  assert.equal(herActiveBinding(root).sessionId, 'new-1');
  const log = readLines(rotationEventsFile(root));
  assert.equal(log[0].trigger, 'failure');
  assert.equal(rt.status().last.rotated, true);
});

test('真实挂载接线：apply → bootstrap 复用 → turn/end 投影 0.92 自然边界 → 自动换房；/perch/api/rotate 手动入口存在且 owner-only', async (t) => {
  const root = tmpRoot(t), h = hostMock({ projection: valuesOf() });
  h.wsList.push({ id: 'w1', path: herWorkspaceDir(root), title: '她的家', sessionIds: ['old-1'], async setTitle() {} });
  await createRoomStore({ root }).bind(HER_SCOPE, 'old-1', 2);
  const routes = [], listeners = {};
  const ctx = {
    webServer: { register(route) { routes.push(route); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; } },
    on(name, fn) { listeners[name] = fn; return () => {}; },
    effect(fn) { return fn(); },
    get(k) { return k === 'workspaceRegistry' ? h.reg : k === 'sessionController' ? h.sc : undefined; },
    workspaceRegistry: h.reg, sessionController: h.sc,
  };
  apply(ctx, { root });
  await waitFor(() => routes.some((r) => r.path === '/perch/api/rotate'));
  assert.equal(typeof listeners['session/event'], 'function');
  await new Promise((r) => setTimeout(r, 80)); // 等挂载期 bootstrap 完成（ready）
  assert.equal(herActiveBinding(root).sessionId, 'old-1');
  listeners['session/event']({ id: 'old-1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal(await waitFor(() => herActiveBinding(root)?.sessionId === 'new-1'), true, 'turn/end 后自动换房');
  await waitFor(() => existsSync(rotationEventsFile(root)));
  const log = readLines(rotationEventsFile(root));
  assert.equal(log[0].trigger, 'proactive');
  assert.deepEqual(h.archived, [['old-1', { stopActivity: true }]]);

  const rotate = routes.find((r) => r.path === '/perch/api/rotate');
  assert.ok(rotate);
  const call = async (peer) => {
    const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
    await rotate.handler({ method: 'POST', url: '/perch/api/rotate', body: {} }, res, peer);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  };
  const denied = await call({ authenticated: true, viewer: 'guest', instanceId: 'g1' });
  assert.equal(denied.status, 403);
  // 手动：低水位也可立即换（已 drain）
  h.setProjection(valuesOf({ contextPressure: { pressureTokens: 20, contextWindow: 100 }, sessionStats: { turns: 1 } }));
  const done = await call({ authenticated: true, viewer: 'owner', instanceId: 'o1' });
  assert.equal(done.status, 200); assert.equal(done.json.ok, true); assert.equal(done.json.rotated, true);
  assert.equal(herActiveBinding(root).sessionId, done.json.sessionId);
  const lastLog = readLines(rotationEventsFile(root)).filter((x) => x.kind === 'rotation-started').at(-1);
  assert.equal(lastLog.trigger, 'manual-owner');
});
