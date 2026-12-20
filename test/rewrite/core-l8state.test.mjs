// L8 形态/换房/常驻接线（wire/l8state）：6 个不可达模块接进真实换房路径（plugin apply → ensureHerHome → ensureTalkSession → store.swap）。
// 只用合成数据 + 临时目录；不触模型/QQ/网络；不改账本本体与既有返回值形状。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { ensureHerWorkspace, ensureTalkSession, herActiveBinding, HER_SCOPE } from '../../src/herhome.js';
import { createRoomStore } from '../../src/roomtx.js';
import { buildRoomCarryover } from '../../src/roomcarry.js';
import { rotationEventsFile, beginRoomRotation, finishRoomRotation, applyProfileCache } from '../../src/roomwire.js';
import { HEAT_TAINT_NOTE, BUDGET } from '../../src/rotation.js';
import { estimateTokens } from '../../src/injectbudget.js';

const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'l8state-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const rootOf = (t) => join(tmp(t), '.dsh-perch');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const readLines = (file) => readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));

function hostMock(prefix = 's') {
  const wsList = []; let n = 0;
  const reg = { async list() { return wsList.slice(); }, async get(id) { return wsList.find((w) => w.id === id) || null; },
    async create(dir, title) { const w = { id: 'w' + (wsList.length + 1), path: dir, title, sessionIds: [], async setTitle(x) { w.title = x; } }; wsList.push(w); return w; } };
  const sc = { async create({ workspaceId }) { n += 1; const id = `${prefix}-new-${n}`; const w = wsList.find((x) => x.id === workspaceId); if (w) w.sessionIds.push(id); return { sessionId: id }; }, async rename() {} };
  return { reg, sc, wsList };
}
async function waitFor(fn, ms = 2000) { for (let i = 0; i < ms / 10 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 10)); return fn(); }
/** 换设备式换房：每次新 host（list 为空 → 新工作区 → forceRebind → 新建会话 → CAS swap）。 */
async function swapOnce(root, rotation, prefix) {
  const h = hostMock(prefix);
  return ensureTalkSession({ workspaceRegistry: h.reg, sessionController: h.sc, root, rotation });
}
const seedOld = (root, id = 's-old', epoch = 4) => createRoomStore({ root }).bind(HER_SCOPE, id, epoch);

/** 合成账本事件（只写测试临时目录）：type/source/audience/ts/body/turn_id/body_hash 齐，能被 readEvents 读出。 */
function ev(seq, over = {}) {
  return { seq, id: 'e' + seq, turn_id: 't' + seq, type: 'utterance', action: 'say', ts: `2026-12-20T10:00:0${seq % 10}.000Z`,
    body: '嗯', body_hash: 'sha256:' + String(seq).padStart(64, '0'), refs: [], tags: [], fidelity: 'original',
    source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, taint: null, taint_refs: [], ...over };
}
function writeLedger(root, events) {
  mkdirSync(join(root, 'ledger'), { recursive: true });
  const file = join(root, 'ledger', 'events.jsonl');
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  return file;
}
const goodRecord = (over = {}) => ({
  inputRefs: ['ev-1', 'ev-2'], compressorModel: 'fixture-model', compressorVersion: '1', taskSetVersion: 'ts-1',
  scores: { evidenceTraceability: 1, unsupportedAssertions: 0, counterEvidenceRetention: 0.95 },
  autoReview: { score: 0.8 }, humanReview: { score: 0.82 }, ...over,
});

test('真实挂载换房（apply → ensureHerHome → CAS swap）：rotation 两阶段事件 + roomcarry 携带包 + ledgersplit 拆层视图落盘；账本与返回形状不变', async (t) => {
  const root = rootOf(t); await seedOld(root, 's-old', 4);
  const events = [
    ev(1, { body: '今晚月亮很好' }),
    ev(2, { type: 'deleted', action: 'do', body: '', refs: ['e1'], source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null } }),
    ev(3, { body: '嗯', audience: { kind: 'group', id: 'g1' }, source: { kind: 'other', person_id: 'p9' }, turn_id: 't3' }),
  ];
  const ledgerFile = writeLedger(root, events); const before = readFileSync(ledgerFile, 'utf8');
  const rotation = {
    derivedNotes: [{ derived_from: 'e1', extractor_version: 'v1', confidence: 0.7, kind: 'note', text: '合成的派生笔记' }],
    costs: [{ model: 'fixture-model', inputTokens: 10, outputTokens: 5, cacheHitTokens: 2, cost: 0.01, purpose: 'chat' }],
  };
  const h = hostMock('s'); const routes = [];
  const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } },
    on() { return () => {}; }, effect(fn) { return fn(); }, workspaceRegistry: h.reg, sessionController: h.sc };
  apply(ctx, { root, rotation });
  const bound = await waitFor(() => herActiveBinding(root)?.sessionId === 's-new-1' && existsSync(rotationEventsFile(root)));
  assert.equal(bound, true, '挂载期 bootstrap 应完成换房并写出旋转事件');
  assert.deepEqual(createRoomStore({ root }).table().map((x) => [x.sessionId, x.state, x.epoch]), [['s-old', 'retiring', 4], ['s-new-1', 'active', 5]]);
  assert.equal(readFileSync(ledgerFile, 'utf8'), before, '换房不得改账本本体一字节');
  assert.ok(routes.some((r) => r.path === '/perch/api/entry'));
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
  routes.find((r) => r.path === '/perch/api/entry').handler({ method: 'GET' }, res);
  assert.equal(JSON.parse(res.body).mode, 'continue');

  const log = readLines(rotationEventsFile(root));
  const kinds = log.map((x) => x.kind);
  assert.deepEqual(kinds.slice(0, 2), ['rotation-started', 'rotation-completed'], '换房开始/完成两阶段事件');
  for (const e of log.filter((x) => String(x.kind).startsWith('rotation-'))) {
    assert.equal(e.oldSession, 's-old'); assert.equal(e.newSession, 's-new-1'); assert.equal(e.epoch, 5);
    assert.equal(e.trigger, 'session-lost'); assert.equal(e.boundaryBasis, 'unknown');
  }
  assert.equal(log.find((x) => x.kind === 'rotation-started').evaluation, null);
  const completed = log.find((x) => x.kind === 'rotation-completed');
  // rotationpair 的决策摘要随 completed 的 evaluation 落盘：没注入实测/边界 → 无 action；缺三条件 → fail-closed 继续旧会话
  assert.deepEqual(completed.evaluation, {
    action: null, boundary: { boundary: 'unknown', missing: null },
    suggestion: null, failClosed: { action: 'continue-old', canProvision: false },
  });
  const rel = 'rooms/carryover/' + encodeURIComponent('s-new-1') + '.json';
  assert.deepEqual(completed.snapshotRefs, [rel]);
  const carry = readJson(join(root, rel));
  assert.equal(carry.version, 'room-carryover:v1');
  assert.equal(typeof carry.builtAt, 'string');
  assert.deepEqual(carry, buildRoomCarryover(events, { now: carry.builtAt }).carryover, '携带包与 roomcarry 直出一致（成长/关系/盲测/漂移）');
  const rec = log.find((x) => x.kind === 'rotation');
  assert.equal(rec.kind, 'rotation'); assert.equal(rec.reason, 'session-lost'); assert.equal(rec.overLimit, false);

  const raws = readLines(join(root, 'derived', 'room-split', 'raw-turns.jsonl'));
  const r1 = raws.find((x) => x.turn_id === 't1'); const r3 = raws.find((x) => x.turn_id === 't3');
  assert.deepEqual(Object.keys(r1).sort(), ['channel', 'content', 'content_hash', 'scope_id', 'speaker', 'tombstone', 'turn_id', 'ts'].sort());
  assert.equal(r1.tombstone, true); assert.equal(r1.content, null, 'deleted 引用 → raw-turn 墓碑清正文保 hash');
  assert.equal(r1.content_hash, events[0].body_hash); assert.equal(r1.scope_id, 'owner'); assert.equal(r1.speaker, 'her');
  assert.equal(r3.scope_id, 'group:g1'); assert.equal(r3.speaker, 'other:p9'); assert.equal(r3.content, '嗯'); assert.equal(r3.tombstone, false);
  const notes = readLines(join(root, 'derived', 'room-split', 'derived-notes.jsonl'));
  assert.deepEqual(notes, [{ derived_from: 'e1', extractor_version: 'v1', confidence: 0.7, kind: 'note', text: '合成的派生笔记', store: 'outside-ledger', tombstone: false }]);
  const costs = readLines(join(root, 'derived', 'room-split', 'costs.jsonl'));
  assert.deepEqual(costs, [{ kind: 'cost', model: 'fixture-model', inputTokens: 10, outputTokens: 5, cacheHitTokens: 2, cost: 0.01, purpose: 'chat' }]);
  assert.deepEqual(readJson(join(root, 'derived', 'room-split', 'cost-order.json')), { order: ['cache', 'fanout-converge', 'output-limit', 'rotation'] });
});

test('rotation 策略/体温层/预算：实测 ratio 接 rotationAction+hysteresisState（状态落盘），selectHeat/selectL0/rebuildVerdict → rotationRecord 数字可对账', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-a', 2);
  const events = [
    ev(1, { body: '第一句' }),
    ev(2, { body: '第二句', taint: 'untrusted', taint_refs: ['e1'] }),
    ev(3, { body: '摘要句', fidelity: 'summary' }),
    ev(4, { body: '晚到句', tags: ['late'] }),
    ev(5, { body: '第五句' }),
    ev(6, { type: 'see', action: 'see', body: '别人说的', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } }),
  ];
  writeLedger(root, events);
  const rotation = {
    ratio: 0.92, boundary: { closing: true, questionAnswered: true, noPendingActions: true },
    l0Items: [{ id: 'p1', kind: 'promise', text: '记住这件事', tokens: 5 }, { id: 'st1', kind: 'style', text: '风格', tokens: 3 }],
    maxHeatTurns: 4,
  };
  const r = await swapOnce(root, rotation, 'a');
  assert.equal(r.ok, true); assert.equal(r.swapped, true); assert.equal(r.sessionId, 'a-new-1');
  const state = readJson(join(root, 'rooms', 'rotation-state.json'));
  assert.deepEqual(state, { armed: false, ratio: 0.92 }, '0.92 ≥ 0.70 → hysteresisState 消耗 armed');
  const log = readLines(rotationEventsFile(root));
  const started = log.find((x) => x.kind === 'rotation-started');
  assert.equal(started.boundaryBasis, 'natural');
  assert.equal(started.trigger, 'session-lost', '0.90–0.95 且滞回 unarmed → rotationAction hold，不是 proactive');
  assert.deepEqual(log.find((x) => x.kind === 'rotation-completed').evaluation, {
    action: { action: 'hold', reason: 'hysteresis-hold', drain: false }, boundary: { boundary: 'natural', missing: [] },
    suggestion: null, failClosed: { action: 'proceed', canProvision: true },
  });
  const rec = log.find((x) => x.kind === 'rotation');
  // 体温层：最后 4 条里 seq2(tainted,3 token)+seq5(3 token) 入选；seq3 是 summary → 1 hole；seq4 late → 1 skippedLate；seq6 非 her utterance 不入
  assert.equal(rec.bodyTurns, 2); assert.equal(rec.holes, 1); assert.equal(rec.l0Tokens, 8); assert.equal(rec.l1Tokens, 6);
  assert.equal(rec.assembledTokens, 14); assert.equal(rec.overLimit, false); assert.equal(rec.reason, 'session-lost');
  assert.equal(rec.assembledTokens <= BUDGET.rebuildMax, true);
  assert.equal(HEAT_TAINT_NOTE.length > 0, true);

  // 人工（主人）强换：manual:'owner' 优先于水位 → rotationAction rotate/manual-owner → trigger/reason 跟着变；状态落盘 armed 仍 true（0.5 在滞回带内保持）
  const root2 = rootOf(t); await seedOld(root2, 'old-b', 2);
  const r2 = await swapOnce(root2, { ratio: 0.5, manual: 'owner', boundary: { closing: false, questionAnswered: true, noPendingActions: false } }, 'b');
  assert.equal(r2.ok, true); assert.equal(r2.swapped, true);
  assert.deepEqual(readJson(join(root2, 'rooms', 'rotation-state.json')), { armed: true, ratio: 0.5 });
  const log2 = readLines(rotationEventsFile(root2));
  assert.equal(log2.find((x) => x.kind === 'rotation-started').trigger, 'manual-owner');
  assert.equal(log2.find((x) => x.kind === 'rotation-started').boundaryBasis, 'not-natural');
  assert.equal(log2.find((x) => x.kind === 'rotation').reason, 'manual-owner');
  assert.deepEqual(log2.find((x) => x.kind === 'rotation-completed').evaluation.action, { action: 'rotate', reason: 'manual-owner', drain: true });

  // 她的建议换房（rotationSuggestion）：refs+reason 齐 → manual her-suggest → trigger her-suggest；缺 refs → 无效建议不触发
  const root3 = rootOf(t); await seedOld(root3, 'old-c', 1);
  const r3 = await swapOnce(root3, { suggestion: { refs: ['ev-1'], reason: '这个话题聊完了' } }, 'c');
  assert.equal(r3.ok, true);
  const log3 = readLines(rotationEventsFile(root3));
  assert.equal(log3.find((x) => x.kind === 'rotation-started').trigger, 'her-suggest');
  assert.deepEqual(log3.find((x) => x.kind === 'rotation-completed').evaluation.suggestion, { valid: true, reason: null });
  const root4 = rootOf(t); await seedOld(root4, 'old-d', 1);
  const r4 = await swapOnce(root4, { suggestion: { refs: [], reason: '没有出处的建议' } }, 'd');
  assert.equal(r4.ok, true);
  const log4 = readLines(rotationEventsFile(root4));
  assert.equal(log4.find((x) => x.kind === 'rotation-started').trigger, 'session-lost');
  assert.deepEqual(log4.find((x) => x.kind === 'rotation-completed').evaluation.suggestion, { valid: false, reason: 'missing-refs' });
});

test('residentlife：常驻层按 closeVerdict 剔关闭项、evictResident 分层预算降级 pointer、l2Placeholder 占位 → rooms/residents.json', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-r', 1);
  const pool = [
    { id: 'a1', layer: 'anchor', tokens: 100, text: '绝不改的定锚' },
    { id: 'r1', layer: 'relationship', tokens: 600, text: '关系正文' },
    { id: 'p1', layer: 'promise', tokens: 900, text: '承诺正文' },
    { id: 's1', layer: 'style', tokens: 50, text: '风格引文' },
    { id: 'p2', layer: 'promise', tokens: 10, text: '已解决', status: 'resolved' },
    { id: 'r2', layer: 'relationship', tokens: 10, text: '被替代', status: 'superseded' },
    { id: 'x1', layer: 'unknown-layer', tokens: 5, text: '不认的层' },
  ];
  const r = await swapOnce(root, { residentPool: pool, l0Limit: 800 }, 'r');
  assert.equal(r.ok, true); assert.equal(r.swapped, true);
  const res = readJson(join(root, 'rooms', 'residents.json'));
  assert.deepEqual(res.kept, [{ id: 'a1', layer: 'anchor', tokens: 100, text: '绝不改的定锚' }, { id: 'r1', layer: 'relationship', tokens: 600, text: '关系正文' }]);
  assert.deepEqual(res.evicted, [
    { id: 'p1', layer: 'promise', tokens: 900, reason: 'budget', degradedTo: 'pointer' },
    { id: 's1', layer: 'style', tokens: 50, reason: 'budget', degradedTo: 'pointer' },
  ]);
  for (const e of res.evicted) assert.equal('text' in e, false, '淘汰项降级为指针，不携带正文');
  assert.deepEqual(res.closed, [{ id: 'p2', reason: 'resolved' }, { id: 'r2', reason: 'superseded' }]);
  assert.equal(res.anchorsOverLimit, false); assert.equal(res.silentDrop, false);
  assert.deepEqual(res.placeholder, { text: '有 2 条更早的内容', count: 2 });
  // 第二处换房：anchor 超预算时不被淘汰但显式报 anchorsOverLimit
  const root2 = rootOf(t); await seedOld(root2, 'old-a', 0);
  const r2 = await swapOnce(root2, { residentPool: [{ id: 'a1', layer: 'anchor', tokens: 900, text: '定锚' }, { id: 'r1', layer: 'relationship', tokens: 10, text: '关系' }], l0Limit: 500 }, 'a');
  assert.equal(r2.ok, true);
  const res2 = readJson(join(root2, 'rooms', 'residents.json'));
  assert.equal(res2.anchorsOverLimit, true);
  assert.deepEqual(res2.kept.map((k) => k.id), ['a1']);
  assert.deepEqual(res2.evicted.map((k) => k.id), ['r1']);
});

test('profilegate 压缩闸（可注入 profileCompress/profileRollback）：accepted 才替换并保留旧版，硬指标失败不覆盖，回滚回上一有效版', async (t) => {
  const root = rootOf(t); await seedOld(root, 'pre', 1);
  const cacheFile = join(root, 'rooms', 'profile-cache.json');
  const ok1 = await swapOnce(root, { profileCompress: { record: goodRecord(), next: { style: 'v1', notes: ['a'] } } }, 'a');
  assert.equal(ok1.ok, true); assert.equal(ok1.sessionId, 'a-new-1');
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v1', notes: ['a'] }, history: [] });
  const ok2 = await swapOnce(root, { profileCompress: { record: goodRecord(), next: { style: 'v2', notes: ['b'] } } }, 'b');
  assert.equal(ok2.ok, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2', notes: ['b'] }, history: [{ style: 'v1', notes: ['a'] }] });
  // 硬指标失败（evidenceTraceability 0.5 < 1）→ rejected，不覆盖 active/history
  const bad = await swapOnce(root, { profileCompress: { record: goodRecord({ scores: { evidenceTraceability: 0.5, unsupportedAssertions: 0, counterEvidenceRetention: 1 } }), next: { style: 'v3' } } }, 'c');
  assert.equal(bad.ok, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2', notes: ['b'] }, history: [{ style: 'v1', notes: ['a'] }] });
  // 人工拒绝 → rejected，不覆盖
  const rej = await swapOnce(root, { profileCompress: { record: goodRecord({ humanReview: { reject: true, score: 0.5 } }), next: { style: 'v4' } } }, 'd');
  assert.equal(rej.ok, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2', notes: ['b'] }, history: [{ style: 'v1', notes: ['a'] }] });
  // 回滚到 history 末位（v1）
  const rb = await swapOnce(root, { profileRollback: true }, 'e');
  assert.equal(rb.ok, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v1', notes: ['a'] }, history: [] });
  // 没给压缩输入：换房照常，缓存不动
  const plain = await swapOnce(root, undefined, 'f');
  assert.equal(plain.ok, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v1', notes: ['a'] }, history: [] });
  assert.equal(readLines(rotationEventsFile(root)).filter((x) => x.kind === 'rotation-completed').length, 6);
});

test('无注入/坏 rotation/无账本：换房照常成功，空携带包与空常驻快照可重建；坏注入不抛、不改换房结果', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-empty', 3);
  const r = await swapOnce(root, { ratio: 'bad', boundary: null, residentPool: 'bad', carry: 'bad', l0Items: 'bad' }, 'n');
  assert.equal(r.ok, true); assert.equal(r.swapped, true); assert.equal(r.sessionId, 'n-new-1');
  assert.equal(herActiveBinding(root).sessionId, 'n-new-1'); assert.equal(herActiveBinding(root).epoch, 4);
  assert.equal(existsSync(join(root, 'ledger', 'events.jsonl')), false, '换房本身不建账本');
  const carry = readJson(join(root, 'rooms', 'carryover', 'n-new-1.json'));
  assert.deepEqual(carry, buildRoomCarryover([], { now: carry.builtAt }).carryover);
  assert.deepEqual(readJson(join(root, 'rooms', 'residents.json')), {
    kept: [], evicted: [], closed: [], anchorsOverLimit: false, silentDrop: false, placeholder: { text: null, count: 0 },
  });
  assert.equal(readFileSync(join(root, 'derived', 'room-split', 'raw-turns.jsonl'), 'utf8'), '');
  const log = readLines(rotationEventsFile(root));
  assert.deepEqual(log.map((x) => x.kind), ['rotation-started', 'rotation-completed', 'rotation']);
  assert.equal(log[0].boundaryBasis, 'unknown');
  // rotation getter 抛：实测 ratio 读不到 → 按无实测处理（不判水位、不落滞回状态），换房照常完成并仍有 started/completed/record
  const root2 = rootOf(t); await seedOld(root2, 'old-throw', 2);
  const evil = { get ratio() { throw new Error('boom'); } };
  const r2 = await swapOnce(root2, evil, 'x');
  assert.equal(r2.ok, true); assert.equal(r2.swapped, true); assert.equal(herActiveBinding(root2).sessionId, 'x-new-1');
  assert.equal(existsSync(join(root2, 'rooms', 'rotation-state.json')), false);
  assert.deepEqual(readLines(rotationEventsFile(root2)).map((x) => x.kind), ['rotation-started', 'rotation-completed', 'rotation']);
  assert.equal(readLines(rotationEventsFile(root2))[0].trigger, 'session-lost');
});

test('真实挂载的 config.ledgerFile 透传：换房从真实账本路径取体温层/拆层投影（不只认默认 <root>/ledger/events.jsonl）', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-flat', 2);
  const custom = join(tmp(t), 'elsewhere', 'ledger.jsonl');
  mkdirSync(dirname(custom), { recursive: true });
  const events = [ev(1, { id: 'flat-1', turn_id: 'flat-turn', body: '从这里读到的原文' })];
  writeFileSync(custom, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
  const before = readFileSync(custom, 'utf8');
  const h = hostMock('f');
  const ctx = { webServer: { register() { return () => {}; } }, tools: { register() { return () => {}; }, guard() { return () => {}; } },
    on() { return () => {}; }, effect(fn) { return fn(); }, workspaceRegistry: h.reg, sessionController: h.sc };
  apply(ctx, { root, settingsRoot: root, ledgerFile: custom });
  const bound = await waitFor(() => herActiveBinding(root)?.sessionId === 'f-new-1' && existsSync(rotationEventsFile(root)));
  assert.equal(bound, true);
  assert.equal(readFileSync(custom, 'utf8'), before, '读账本做交接不写账本');
  const rec = readLines(rotationEventsFile(root)).find((x) => x.kind === 'rotation');
  assert.equal(rec.bodyTurns, 1); // selectHeat 从真实账本取到 1 条原文
  assert.equal(rec.assembledTokens, 8); // '从这里读到的原文' 8 个汉字 → 8 tokens（estimateTokens）
  const raws = readLines(join(root, 'derived', 'room-split', 'raw-turns.jsonl'));
  assert.equal(raws.length, 1); assert.equal(raws[0].turn_id, 'flat-turn'); assert.equal(raws[0].content, '从这里读到的原文'); assert.equal(raws[0].tombstone, false);
});

// ── core-238 NOTE 加固（wire/harden-237-239）──
test('体温层排除 deleted.refs 墓碑：已删除的自述原文不进体温层/预算/bodyTurns，与 writeSplitViews 的墓碑语义一致', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-del', 1);
  const events = [
    ev(1, { id: 'del-1', turn_id: 't1', body: '已经删掉的自述原文' }),
    ev(2, { type: 'deleted', action: 'do', body: '', refs: ['del-1'], source: { kind: 'system', person_id: null } }),
    ev(3, { id: 'keep-3', turn_id: 't3', body: '留下来的原文' }),
  ];
  writeLedger(root, events);
  const ctx = beginRoomRotation({
    root, rows: createRoomStore({ root }).table(), scope: HER_SCOPE, fromSessionId: 'old-del', toSessionId: 'new-del', epoch: 2,
  });
  assert.equal(ctx.ok, true);
  assert.deepEqual(ctx.heat.lines.map((l) => l.id), ['keep-3'], '墓碑指向的 del-1 不进体温层');
  assert.equal(ctx.heat.lines.some((l) => String(l.text).includes('已经删掉')), false);
  assert.equal(ctx.heat.tokens, estimateTokens('留下来的原文'));
  assert.equal(ctx.record.bodyTurns, 1);
  assert.equal(ctx.record.l1Tokens, ctx.heat.tokens);
  assert.equal(ctx.record.assembledTokens, ctx.record.l0Tokens + ctx.record.l1Tokens);
});

test('store.swap 失败（CAS 冲突）：写 rotation-failed、不写任何完成产物、滞回状态不落盘也不消耗 armed；之后成功换房才落盘', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-cas', 1);
  const roomsFile = join(root, 'rooms', 'rooms.json');
  const original = readFileSync(roomsFile, 'utf8');
  let tampered = false;
  // 在 beginRoomRotation 读 ratio 时模拟另一写者改了绑定：随后 store.swap 以真实 CAS 冲突失败。
  const rotation = {
    get ratio() {
      if (!tampered) {
        tampered = true;
        const j = JSON.parse(readFileSync(roomsFile, 'utf8'));
        j.rows.find((r) => r.state === 'active').sessionId = 'intruder-session';
        writeFileSync(roomsFile, JSON.stringify(j), 'utf8');
      }
      return 0.92;
    },
    boundary: { closing: true, questionAnswered: true, noPendingActions: true },
  };
  const failed = await swapOnce(root, rotation, 'fail');
  assert.equal(failed.ok, false);
  assert.equal(failed.why, 'cas-conflict');
  assert.deepEqual(readLines(rotationEventsFile(root)).map((x) => x.kind), ['rotation-started', 'rotation-failed']);
  assert.equal(existsSync(join(root, 'rooms', 'rotation-state.json')), false, '失败不落滞回状态、不消耗 armed');
  assert.equal(existsSync(join(root, 'rooms', 'carryover', 'fail-new-1.json')), false);
  assert.equal(existsSync(join(root, 'rooms', 'residents.json')), false);
  assert.equal(existsSync(join(root, 'derived', 'room-split')), false);
  assert.equal(existsSync(join(root, 'rooms', 'profile-cache.json')), false);
  assert.equal(createRoomStore({ root }).table().some((r) => r.sessionId === 'fail-new-1'), false, '失败换房未落新绑定');

  // 恢复原绑定后重试：0.50 在滞回带（0.40–0.70）里 hysteresisState 原样保留 previousArmed。
  // 失败那次若消耗了 armed（写成 false），这里会落 {armed:false}；没消耗（仍是默认 true）则落 {armed:true}。
  writeFileSync(roomsFile, original, 'utf8');
  const retry = await swapOnce(root, { ratio: 0.5, boundary: { closing: true, questionAnswered: true, noPendingActions: true } }, 'ok');
  assert.equal(retry.ok, true); assert.equal(retry.swapped, true);
  const log = readLines(rotationEventsFile(root));
  assert.equal(log.some((x) => x.kind === 'rotation-completed'), true);
  assert.deepEqual(readJson(join(root, 'rooms', 'rotation-state.json')), { armed: true, ratio: 0.5 }, '失败那次不消耗 armed，成功换房后才落滞回状态');
  assert.ok(existsSync(join(root, 'rooms', 'carryover', 'ok-new-1.json')));
});

test('画像压缩/回滚写盘失败：不谎报 applied/rolledBack，带 writeFailed 且缓存文件不改', async (t) => {
  const root = rootOf(t);
  mkdirSync(join(root, 'rooms'), { recursive: true });
  const cacheFile = join(root, 'rooms', 'profile-cache.json');
  writeFileSync(cacheFile, JSON.stringify({ active: { style: 'v2' }, history: [{ style: 'v1' }] }), 'utf8');
  const failIo = { writeAtomic: () => false };
  const compressed = applyProfileCache(root, { profileCompress: { record: goodRecord(), next: { style: 'v3' } }, io: failIo });
  assert.equal(compressed.ok, false);
  assert.equal(compressed.applied, false);
  assert.equal(compressed.writeFailed, true);
  assert.equal(compressed.reason, 'profile-cache-write-failed');
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2' }, history: [{ style: 'v1' }] }, '写盘失败时缓存保持原样');
  const rolled = applyProfileCache(root, { profileRollback: true, io: failIo });
  assert.equal(rolled.ok, false);
  assert.equal(rolled.rolledBack, false);
  assert.equal(rolled.writeFailed, true);
  assert.equal(rolled.reason, 'profile-cache-write-failed');
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2' }, history: [{ style: 'v1' }] }, '回滚写失败时缓存保持原样');
  // 正常写盘（不注入）仍照旧成功：压缩 applied:true，回滚 rolledBack:true
  const okc = applyProfileCache(root, { profileCompress: { record: goodRecord(), next: { style: 'v3' } } });
  assert.equal(okc.ok, true); assert.equal(okc.applied, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v3' }, history: [{ style: 'v1' }, { style: 'v2' }] });
  const okr = applyProfileCache(root, { profileRollback: true });
  assert.equal(okr.ok, true); assert.equal(okr.rolledBack, true);
  assert.deepEqual(readJson(cacheFile), { active: { style: 'v2' }, history: [{ style: 'v1' }] });
});

test('派生笔记/成本/节省顺序写盘失败：writeAtomic 返回 false 记入 ctx.warnings，不静默吞掉；换房本身仍成功', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-w', 1);
  const failIo = { writeAtomic: () => false };
  const rotation = {
    io: failIo,
    derivedNotes: [{ derived_from: 'e1', extractor_version: 'v1', confidence: 0.7, kind: 'note', text: '合成的派生笔记' }],
    costs: [{ model: 'fixture-model', inputTokens: 10, outputTokens: 5, cacheHitTokens: 2, cost: 0.01, purpose: 'chat' }],
    profileCompress: { record: goodRecord(), next: { style: 'v9' } },
  };
  const ctx = beginRoomRotation({ root, rows: createRoomStore({ root }).table(), scope: HER_SCOPE, fromSessionId: 'old-w', toSessionId: 'new-w', epoch: 2, rotation });
  assert.equal(ctx.ok, true);
  const fin = finishRoomRotation(ctx, { ok: true });
  assert.equal(fin.ok, true); assert.equal(fin.success, true, '派生产物写失败不改变换房成功结果');
  for (const w of ['split-notes-failed', 'split-costs-failed', 'profile-cache-write-failed']) {
    assert.ok(ctx.warnings.includes(w), `warnings 应含 ${w}，实际 ${JSON.stringify(ctx.warnings)}`);
  }
  const split = join(root, 'derived', 'room-split');
  assert.equal(existsSync(join(split, 'derived-notes.jsonl')), false);
  assert.equal(existsSync(join(split, 'costs.jsonl')), false);
  assert.equal(existsSync(join(split, 'cost-order.json')), false);
  assert.equal(existsSync(join(root, 'rooms', 'profile-cache.json')), false);
  // 没有被注入的其余成功产物照常走真实写盘
  assert.equal(existsSync(join(root, 'rooms', 'residents.json')), true);
  assert.equal(existsSync(join(split, 'raw-turns.jsonl')), true);
  assert.ok(readLines(rotationEventsFile(root)).some((x) => x.kind === 'rotation-completed'));
  assert.equal(readLines(rotationEventsFile(root)).some((x) => x.kind === 'rotation'), true);
});

// ── core-244 NOTE 加固：成本账本与节省顺序两个写入点分别注入失败，独立断言（共用 warning 名也能区分） ──
const costFixture = () => [{ model: 'fixture-model', inputTokens: 10, outputTokens: 5, cacheHitTokens: 2, cost: 0.01, purpose: 'chat' }];
const splitDirOf = (root) => join(root, 'derived', 'room-split');
/** 选择性失败的写盘注入：命中的目标返回 false 不落盘，其余照真实写盘（不写盘会假绿）。 */
const selectiveIo = (attempts, failName) => ({
  writeAtomic(file, text) {
    attempts.push(String(file));
    if (String(file).endsWith(failName)) return false;
    mkdirSync(dirname(String(file)), { recursive: true });
    writeFileSync(String(file), String(text), 'utf8');
    return true;
  },
});

test('写失败独立注入 A：只让 costs.jsonl 写失败 → 仍记 split-costs-failed，同块下一句 cost-order.json 照常落盘', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-cost-a', 1);
  const attempts = [];
  const rotation = {
    // 按目标文件选择性失败：costs.jsonl 返回 false，其余（含 cost-order.json）照常写盘成功。
    io: selectiveIo(attempts, 'costs.jsonl'),
    costs: costFixture(),
  };
  const ctx = beginRoomRotation({ root, rows: createRoomStore({ root }).table(), scope: HER_SCOPE, fromSessionId: 'old-cost-a', toSessionId: 'new-cost-a', epoch: 2, rotation });
  assert.equal(ctx.ok, true);
  const fin = finishRoomRotation(ctx, { ok: true });
  assert.equal(fin.ok, true); assert.equal(fin.success, true, '派生产物写失败不改变换房成功结果');
  assert.equal(ctx.warnings.filter((w) => w === 'split-costs-failed').length, 1, `只有 costs 这一处失败，warning 仍出现：${JSON.stringify(ctx.warnings)}`);
  assert.equal(ctx.warnings.includes('split-notes-failed'), false, '未注入的派生笔记写入点没有报错');
  const split = splitDirOf(root);
  assert.equal(existsSync(join(split, 'costs.jsonl')), false, '被注入失败的 costs.jsonl 没有落盘');
  assert.equal(existsSync(join(split, 'cost-order.json')), true, 'cost-order.json 不受前一句失败影响，照常写盘');
  assert.deepEqual(readJson(join(split, 'cost-order.json')), { order: ['cache', 'fanout-converge', 'output-limit', 'rotation'] });
  assert.ok(attempts.some((f) => f.endsWith('costs.jsonl')), 'costs.jsonl 写入点确实被调用');
  assert.ok(attempts.some((f) => f.endsWith('cost-order.json')), 'cost-order.json 写入点也真的被调用（不是被短路跳过）');
});

test('写失败独立注入 B：只让 cost-order.json 写失败 → costs.jsonl 照常完整落盘，仍记 split-costs-failed', async (t) => {
  const root = rootOf(t); await seedOld(root, 'old-cost-b', 1);
  const attempts = [];
  const rotation = {
    io: selectiveIo(attempts, 'cost-order.json'),
    costs: costFixture(),
  };
  const ctx = beginRoomRotation({ root, rows: createRoomStore({ root }).table(), scope: HER_SCOPE, fromSessionId: 'old-cost-b', toSessionId: 'new-cost-b', epoch: 2, rotation });
  assert.equal(ctx.ok, true);
  const fin = finishRoomRotation(ctx, { ok: true });
  assert.equal(fin.ok, true); assert.equal(fin.success, true);
  assert.equal(ctx.warnings.filter((w) => w === 'split-costs-failed').length, 1, `只有节省顺序这一处失败，warning 仍出现：${JSON.stringify(ctx.warnings)}`);
  assert.equal(ctx.warnings.includes('split-notes-failed'), false);
  const split = splitDirOf(root);
  assert.equal(existsSync(join(split, 'cost-order.json')), false, '被注入失败的 cost-order.json 没有落盘');
  assert.equal(existsSync(join(split, 'costs.jsonl')), true, 'costs.jsonl 在前一句已成功落盘');
  assert.deepEqual(readLines(join(split, 'costs.jsonl')), [{ kind: 'cost', model: 'fixture-model', inputTokens: 10, outputTokens: 5, cacheHitTokens: 2, cost: 0.01, purpose: 'chat' }], '落盘的成本记录完整、未被后面的失败影响');
  assert.ok(attempts.some((f) => f.endsWith('costs.jsonl')), 'costs.jsonl 写入点确实被调用');
  assert.ok(attempts.some((f) => f.endsWith('cost-order.json')), 'cost-order.json 写入点确实被调用并返回失败');
});
