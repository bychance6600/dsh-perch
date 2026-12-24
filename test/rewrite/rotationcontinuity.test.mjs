// 第 8 层换房记忆接续：携带包写盘 / 渲染 / 消费 + 插件 dynamic context（仅 active 绑定、首轮注入、轮末消费）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { beginRoomRotation, finishRoomRotation, rotationInputsFromRoot } from '../../src/roomwire.js';
import { createRoomStore } from '../../src/roomtx.js';
import { herActiveBinding, herWorkspaceDir, HER_SCOPE } from '../../src/herhome.js';
import { estimateTokens } from '../../src/injectbudget.js';
import { HEAT_PREFIX, HEAT_TAINT_NOTE } from '../../src/rotation.js';
import {
  CONTINUITY_PROMPT_NAME, CONTINUITY_PROMPT_ORDER, CONTINUITY_VERSION, continuityFile,
  markContinuityConsumed, readContinuityPacket, renderContinuity, writeContinuityPacket,
  registerContinuityPrompt,
} from '../../src/rotationprompt.js';

const tmpRoot = (t) => { const d = mkdtempSync(join(tmpdir(), 'rot-cont-')); t.after(() => rmSync(d, { recursive: true, force: true })); return join(d, '.dsh-perch'); };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'));
const waitFor = async (fn, ms = 2000) => { for (let i = 0; i < ms / 10 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 10)); return fn(); };

const samplePacket = () => ({
  version: CONTINUITY_VERSION, sessionId: 'new-1', fromSessionId: 'old-1', epoch: 2,
  createdAt: '2026-12-22T10:00:00.000Z', trigger: 'proactive', consumed: false, consumedAt: null,
  carryover: {
    version: 'room-carryover:v1', builtAt: '2026-12-22T10:00:00.000Z',
    relations: [
      { personId: 'p1', state: { personId: 'p1', paused: true, unresolved: ['r1'], boundaries: [{ id: 'b1', acknowledged: false }, { id: 'b2', acknowledged: true }], ruptures: [], problems: [] } },
    ],
  },
  heat: [
    { id: 'e0', who: 'owner', text: '刚才聊到海边', tainted: false, taintNote: null },
    { id: 'e1', who: 'her', text: '普通的话', tainted: false, taintNote: null },
    { id: 'e2', text: '受影响的话', tainted: true, taintNote: null },
  ],
  l0: [{ kind: 'promise', text: '答应过要早睡' }, { kind: 'style', text: '说话短一点' }],
  residents: { kept: [{ id: 'a1', layer: 'relationship', text: '常驻正文' }], placeholder: { text: '有 2 条更早的内容', count: 2 } },
});

test('携带包读写/消费/渲染：含时间锚、L0、常驻、体温层 taint、关系近况；consumed 后返回空，预算内裁剪', (t) => {
  const root = tmpRoot(t);
  const packet = samplePacket();
  assert.equal(writeContinuityPacket(root, packet), true);
  const file = continuityFile(root, 'new-1');
  assert.equal(existsSync(file), true);
  assert.deepEqual(readContinuityPacket(root, 'new-1'), packet);
  assert.equal(readContinuityPacket(root, 'other'), null);

  const text = renderContinuity(packet);
  assert.ok(text.includes('## 换房带来的记忆'));
  assert.ok(text.includes('时间锚') && text.includes('2026-12-22T10:00:00.000Z'));
  assert.ok(text.includes('[promise] 答应过要早睡') && text.includes('[style] 说话短一点'));
  assert.ok(text.includes('- 常驻正文') && text.includes('（有 2 条更早的内容）'));
  assert.ok(text.includes(HEAT_PREFIX) && text.includes('他：「刚才聊到海边」') && text.includes('你：「普通的话」'));
  assert.ok(text.includes('- 「受影响的话」 ' + HEAT_TAINT_NOTE), '旧包/手工包 taint 仍兼容渲染');
  assert.equal(text.includes('你：「普通的话」 ' + HEAT_TAINT_NOTE), false);
  assert.equal(text.includes('「普通的话」 ' + HEAT_TAINT_NOTE), false, '未受污染的话不带 taint 标注');
  assert.ok(text.includes('和 p1 的联系暂时停着'));
  assert.ok(text.includes('裂痕（r1）'));
  assert.ok(text.includes('边界还没被确认（b1）'));
  assert.equal(text.includes('b2'), false, '已确认边界不渲染');

  // 消费：只改 consumed/consumedAt，消费后渲染为空；重复消费返回 false。
  assert.equal(markContinuityConsumed(root, 'new-1', { now: '2026-12-22T10:01:00.000Z' }), true);
  const consumed = readContinuityPacket(root, 'new-1');
  assert.equal(consumed.consumed, true); assert.equal(consumed.consumedAt, '2026-12-22T10:01:00.000Z');
  assert.equal(consumed.heat.length, 3);
  assert.equal(renderContinuity(consumed), '');
  assert.equal(markContinuityConsumed(root, 'new-1'), false);
  assert.equal(renderContinuity(null), '');
  assert.equal(renderContinuity({ ...packet, consumed: true }), '');
  assert.equal(writeContinuityPacket(root, null), false);
  assert.equal(markContinuityConsumed('', 'new-1'), false);

  // 预算：大量内容时按行裁剪、不超预算并标明省略，永不抛。
  const huge = { ...packet, heat: Array.from({ length: 30 }, (_, i) => ({ id: 'h' + i, text: '很长的一句话'.repeat(12), tainted: false, taintNote: null })) };
  const cut = renderContinuity(huge, { maxTokens: 160 });
  assert.ok(estimateTokens(cut) <= 160, '渲染文本在预算内');
  assert.ok(cut.includes('没放进预算') && cut.includes('时间锚'));
  assert.equal(renderContinuity({ ...packet, heat: [], l0: [], residents: null, carryover: null }).includes('你刚才说过的话'), false);

  // 无宿主 context 服务不抛。
  assert.equal(registerContinuityPrompt({}, { root }, {}), null);
  assert.equal(registerContinuityPrompt({ systemPrompt: { context() { throw new Error('boom'); } } }, { root }, {}), null);
});

function eventOf(seq, over = {}) {
  return {
    seq, id: 'e' + seq, turn_id: 't' + seq, type: 'utterance', action: 'say', ts: `2026-12-22T10:00:0${seq % 10}.000Z`,
    body: '嗯', body_hash: 'sha256:' + String(seq).padStart(64, '0'), refs: [], tags: [], fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, taint: null, taint_refs: [], ...over,
  };
}

test('roomwire 换房成功写 rooms/continuity/<sid>.json（含体温层 taint/L0/常驻），失败不写', async (t) => {
  const root = tmpRoot(t);
  mkdirSync(join(root, 'ledger'), { recursive: true });
  const events = [
    eventOf(1, { body: '普通的话' }),
    eventOf(2, { body: '受影响的话', taint: 'untrusted', taint_refs: ['x:inbound'] }),
    eventOf(3, { body: '他问的那句', source: { kind: 'owner', person_id: 'u1' }, taint: 'untrusted', taint_refs: ['e3:inbound'] }),
  ];
  writeFileSync(join(root, 'ledger', 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  const store = createRoomStore({ root });
  assert.equal((await store.bind(HER_SCOPE, 'old-1', 1)).ok, true);
  const rotation = {
    ratio: 0.5, manual: 'owner', boundary: { closing: false, questionAnswered: true, noPendingActions: false },
    l0Items: [{ kind: 'promise', text: '答应过要早睡' }, { kind: 'style', text: '说话短一点' }],
    residentPool: [{ id: 'a1', layer: 'relationship', tokens: 50, text: '常驻正文' }],
  };
  const ctx = beginRoomRotation({ root, rows: store.table(), scope: HER_SCOPE, fromSessionId: 'old-1', toSessionId: 'new-1', epoch: 2, rotation });
  assert.equal(ctx.ok, true);
  assert.equal(finishRoomRotation(ctx, { ok: true }).success, true);
  const file = join(root, 'rooms', 'continuity', 'new-1.json');
  assert.equal(existsSync(file), true);
  const packet = readJson(file);
  assert.equal(packet.version, CONTINUITY_VERSION);
  assert.equal(packet.sessionId, 'new-1'); assert.equal(packet.fromSessionId, 'old-1'); assert.equal(packet.epoch, 2);
  assert.equal(packet.trigger, 'manual-owner'); assert.equal(packet.consumed, false);
  assert.deepEqual(packet.heat.map((h) => [h.who, h.text, h.tainted, h.taintNote !== null]), [
    ['her', '普通的话', false, false], ['her', '受影响的话', false, false], ['owner', '他问的那句', false, false],
  ]);
  const rendered = renderContinuity(packet);
  assert.ok(rendered.includes('你：「普通的话」') && rendered.includes('他：「他问的那句」'));
  assert.equal(rendered.includes(HEAT_TAINT_NOTE), false, '换会话携带包不逐条附 taint 提示');
  assert.deepEqual(packet.l0, [{ kind: 'promise', text: '答应过要早睡' }, { kind: 'style', text: '说话短一点' }]);
  assert.deepEqual(packet.residents.kept, [{ id: 'a1', layer: 'relationship', text: '常驻正文' }]);
  assert.equal(packet.carryover.version, 'room-carryover:v1');

  // swap 失败：不写携带包（独立临时根）
  const root2 = tmpRoot(t);
  const store2 = createRoomStore({ root: root2 });
  assert.equal((await store2.bind(HER_SCOPE, 'old-2', 1)).ok, true);
  const bad = beginRoomRotation({ root: root2, rows: store2.table(), scope: HER_SCOPE, fromSessionId: 'old-2', toSessionId: 'new-fail', epoch: 2, rotation });
  assert.equal(finishRoomRotation(bad, { ok: false, why: 'swap-failed' }).success, false);
  assert.equal(existsSync(join(root2, 'rooms', 'continuity', 'new-fail.json')), false);
});

function hostMock({ projection }) {
  const wsList = [], archived = []; let n = 0;
  const reg = {
    async list() { return wsList.slice(); },
    async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { const w = { id: 'w' + (wsList.length + 1), path: dir, title, sessionIds: [], async setTitle(x) { w.title = x; } }; wsList.push(w); return w; },
    async archiveSession(sessionId, options) { archived.push([sessionId, options]); },
  };
  const sc = {
    async create({ workspaceId }) { n += 1; const id = `new-${n}`; const w = wsList.find((x) => x.id === workspaceId); if (w) w.sessionIds.push(id); return { sessionId: id }; },
    async rename() {},
    async projections(_request, signal) { if (!signal || typeof signal.throwIfAborted !== 'function') throw new TypeError('signal required'); signal.throwIfAborted(); return { kind: 'sequenced', asOfSeq: 1, values: projection }; },
  };
  const ctx = { get(k) { return k === 'workspaceRegistry' ? reg : k === 'sessionController' ? sc : undefined; }, workspaceRegistry: reg, sessionController: sc };
  return { reg, sc, wsList, archived, ctx };
}

test('插件接线 perch:continuity：只有 active 绑定会话、未 consumed 才输出；新会话轮末消费后清空', async (t) => {
  const root = tmpRoot(t);
  mkdirSync(join(root, 'ledger'), { recursive: true });
  writeFileSync(join(root, 'ledger', 'events.jsonl'), JSON.stringify(eventOf(1, { body: '今晚月亮很好' })) + '\n', 'utf8');
  const h = hostMock({ projection: {
    contextPressure: { pressureTokens: 92, contextWindow: 100 }, sessionStats: { turns: 10 },
    turnBoundary: { openTurnStartSeq: null }, userQuestions: { questions: { active: [] } },
    inbox: { queues: { 'next-turn': [], 'next-step': [] }, claim: { pending: [], interrupted: [] } }, approvalState: { turnOpen: false },
  } });
  h.wsList.push({ id: 'w1', path: herWorkspaceDir(root), title: '她的家', sessionIds: ['old-1'], async setTitle() {} });
  await createRoomStore({ root }).bind(HER_SCOPE, 'old-1', 2);
  const routes = [], listeners = {}, contexts = [];
  const ctx = {
    webServer: { register(route) { routes.push(route); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; } },
    on(name, fn) { listeners[name] = fn; return () => {}; },
    effect(fn) { return fn(); },
    get(k) { return k === 'workspaceRegistry' ? h.reg : k === 'sessionController' ? h.sc : undefined; },
    workspaceRegistry: h.reg, sessionController: h.sc,
    systemPrompt: { section() { return () => {}; }, context(def) { contexts.push(def); return () => {}; } },
  };
  apply(ctx, { root });
  const def = contexts.find((c) => c.name === CONTINUITY_PROMPT_NAME);
  assert.ok(def, 'apply 注册 perch:continuity dynamic context');
  assert.equal(def.order, CONTINUITY_PROMPT_ORDER);
  assert.equal(def.interpolate, false); assert.equal(def.required, true);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(def.text({ session: { id: 'old-1' } }), '', '换房前无携带包');

  listeners['session/event']({ id: 'old-1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal(await waitFor(() => herActiveBinding(root)?.sessionId === 'new-1'), true);
  const packetFile = join(root, 'rooms', 'continuity', 'new-1.json');
  assert.equal(existsSync(packetFile), true);
  assert.equal(readJson(packetFile).consumed, false);
  const text = def.text({ session: { id: 'new-1' } });
  assert.ok(text.includes('今晚月亮很好'));
  assert.ok(text.includes(HEAT_PREFIX));
  assert.equal(def.text({ session: { id: 'old-1' } }), '', '旧会话不是 active 绑定，不再注入');
  assert.equal(def.text({ session: { id: 'other-session' } }), '');

  // 新会话普通轮结束 → 消费携带包；下一轮 context 返回空。
  listeners['session/event']({ id: 'new-1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
  assert.equal(readJson(packetFile).consumed, true);
  assert.equal(def.text({ session: { id: 'new-1' } }), '');
});


test('换房不携带重置前、被删除或已兑现的内容；生成后再删除会停用旧包', async (t) => {
  const root = tmpRoot(t), file = join(root, 'ledger', 'events.jsonl');
  mkdirSync(join(root, 'ledger'), { recursive: true });
  const events = [eventOf(1, { body: '重置前的合成承诺', tags: ['promise'] }),
    eventOf(2, { type: 'reset-completed', body: '' }),
    eventOf(3, { body: '已兑现的合成承诺', tags: ['promise'] }),
    eventOf(4, { body: '已经做完', tags: ['promise-fulfilled'], refs: ['e3'] }),
    eventOf(5, { body: '被删除的合成正文' }),
    eventOf(6, { type: 'deleted', refs: ['e5'], body: '' }),
    eventOf(7, { body: '当前可携带的合成正文' })];
  const writeLedger = () => writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  writeLedger();
  const store = createRoomStore({ root });
  await store.bind(HER_SCOPE, 'old-1', 1);
  writeFileSync(join(root, 'rooms', 'residents.json'), JSON.stringify({ kept: [1, 3, 5, 7].map((n) => ({ id: 'e' + n, layer: n === 7 ? 'style' : 'promise', text: events[n - 1].body, tokens: 20 })) }));
  const rotation = rotationInputsFromRoot(root, { ledgerFile: file });
  assert.deepEqual(rotation.residentPool.map((e) => e.id), ['e7']);
  const started = beginRoomRotation({ root, rows: store.table(), scope: HER_SCOPE, fromSessionId: 'old-1', toSessionId: 'new-1', epoch: 2, rotation });
  assert.equal(finishRoomRotation(started, { ok: true }).success, true);
  let def;
  registerContinuityPrompt({ systemPrompt: { context(d) { def = d; } } }, { root, ledgerFile: file });
  const context = { session: { id: 'new-1' } };
  assert.match(def.text(context), /当前可携带的合成正文/);
  assert.doesNotMatch(def.text(context), /重置前的合成承诺|被删除的合成正文|已兑现的合成承诺/);
  events.push(eventOf(8, { type: 'deleted', refs: ['e7'], body: '' }));
  writeLedger();
  assert.equal(def.text(context), '');
});
