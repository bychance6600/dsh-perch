// A11 refs 贯通：perch_say schema 的 refs 参数 + 插件上下文 refs（exec.agent 会话内流过的账本事件 id）
// → outboundflow.prepareOutbound → outputCheck 对真实外发（主路径/留话）生效；A1/crossAudience 不削弱。
// 全部合成假号/假文本/临时账本；不连 QQ、不触模型、不真发。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { perchSay } from '../../src/toolsay.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { KNOWN_UNCERTAIN_PREFIX } from '../../src/outputcheck.js';
import { CROSS_REFUSAL } from '../../src/crossaudience.js';

const OWNER = '900000001', OTHER_A = '900000002', SELF = '900000009';
const PHONE = '13800138000';
const SECRET = '明天下午三点在咖啡店碰面';
const LEAK = '提醒你：明天下午三点在咖啡店碰面吧';
const off = () => {};
const P = KNOWN_UNCERTAIN_PREFIX;

function tmp(t, tag = 'a11') {
  const dir = mkdtempSync(join(tmpdir(), `a11-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl') };
}
function seed(file, id, body, audience = { kind: 'owner', id: null }, extra = {}) {
  openLedger({ file }).append({ id, turn_id: 'tools', type: 'utterance', ts: new Date(Date.now() - 60000).toISOString(), body, tags: [], source: { kind: 'her', person_id: null }, audience, ...extra });
}
// 与 core235 同款最小挂载：registered 里拿工具；config.send 捕获 → 真实工具→perchSay 路径。
function mount(cfg) {
  const registered = [], calls = [];
  const ctx = { webServer: { register() { return off; } }, tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } }, effect(fn) { return fn(); } };
  const full = { ownerId: OWNER, activeConversation: { audience: { kind: 'group', id: 'focus' } }, send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; }, ...cfg };
  apply(ctx, full);
  const tool = (name) => registered.find((x) => x.name === name);
  assert.ok(tool('perch_say'), 'perch_say 已注册');
  return { tool, calls, cfg: full };
}
const herExec = (callId, agent = { id: 'her-a11-s1' }) => ({ callId, agent });

test('A11-schema：perch_say 可选 refs（字符串数组），注册出来的 parameters 同步带 refs；未改其余键', () => {
  const def = TOOL_DEFINITIONS.find((d) => d.name === 'perch_say');
  assert.equal(def.parameters.properties.refs.type, 'array');
  assert.deepEqual(def.parameters.properties.refs.items, { type: 'string' });
  for (const k of ['text', 'to', 'target', 'channel']) assert.ok(def.parameters.properties[k] !== undefined, k);
  const { dir } = tmp({ after() {} }, 'schema');
  const { tool } = mount({ ledgerFile: join(dir, 'l.jsonl'), indexFile: join(dir, 'i.jsonl'), workspaceRoot: dir });
  const reg = tool('perch_say');
  assert.deepEqual(reg.parameters.properties.refs, { type: 'array', items: { type: 'string' } });
});

test('A11-上下文空：带 exec.agent 的真实调用一律走 outputCheck（无有效 refs → 加不确定前缀，不删原文）；无 agent 的旧口径不变', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'empty');
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null } });
  // 带 agent、上下文里一个事件都没有 → 前缀
  assert.deepEqual(await m.tool('perch_say').execute({ to: 'owner', text: '今天天气不错' }, herExec('e1')), { ok: true, outcome: 'delivered' });
  assert.equal(m.calls[0].text, P + '今天天气不错');
  const evs = readEvents(ledgerFile);
  assert.equal(evs.find((e) => e.id === 'e1:intent').body, P + '今天天气不错');
  // 同一个挂载实例，没有 exec.agent（旧直调/旧单测口径）→ 原文不变，且不用上下文缓存
  assert.deepEqual(await m.tool('perch_say').execute({ to: 'owner', text: '没有上下文的旧调用' }, { callId: 'e2' }), { ok: true, outcome: 'delivered' });
  assert.equal(m.calls[1].text, '没有上下文的旧调用');
  assert.equal(m.calls.length, 2, '两次调用两条，无重复发送');
});

test('A11-上下文来源：perch_recall 命中（可引用）进入上下文 → 之后 perch_say 原样；无命中/坏调用/日记（citable:false）不进入上下文', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'ctx');
  seed(ledgerFile, 'ev-plant', '阳台上的绣球开花了');
  openLedger({ file: ledgerFile }).append({ id: 'ev-diary', turn_id: 'tools', type: 'think', ts: new Date().toISOString(), body: '绣球日记一页', tags: ['diary'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null } });
  // 先发一句：上下文空 → 前缀
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '先说一句' }, herExec('s0'))).outcome, 'delivered');
  assert.equal(m.calls[0].text, P + '先说一句');
  // 失败的调用不污染上下文
  assert.equal((await m.tool('perch_remember').execute({ text: '', kind: 'judgment' }, herExec('bad0'))).ok, false);
  // recall 无命中 → 上下文仍空 → 前缀
  const miss = await m.tool('perch_recall').execute({ query: '绣球', kind: 'refusal' }, herExec('q0'));
  assert.equal(miss.ok, true); assert.equal(miss.items.length, 0);
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '无命中之后' }, herExec('s1'))).outcome, 'delivered');
  assert.equal(m.calls[1].text, P + '无命中之后');
  // kind=diary：citable:false 的召回条目不能当引用出处 → 仍空 → 前缀
  const diary = await m.tool('perch_recall').execute({ query: '绣球', kind: 'diary' }, herExec('q1'));
  assert.equal(diary.ok, true);
  assert.ok(diary.items.length >= 1 && diary.items.every((it) => it.citable === false));
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '只翻到日记' }, herExec('s2'))).outcome, 'delivered');
  assert.equal(m.calls[2].text, P + '只翻到日记');
  // 普通 recall 命中 ev-plant → 进入上下文 → 下一句原样（不再加前缀）
  const hit = await m.tool('perch_recall').execute({ query: '绣球' }, herExec('q2'));
  assert.equal(hit.ok, true);
  assert.ok(hit.items.some((it) => it.id === 'ev-plant'));
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '绣球确实开花了' }, herExec('s3'))).outcome, 'delivered');
  assert.equal(m.calls[3].text, '绣球确实开花了');
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 's3:intent').body, '绣球确实开花了');
  assert.equal(m.calls.length, 4, '四次发送，无重复');
});

test('A11-写入回填：perch_remember 的 eventId 进入上下文；不同会话互不串', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'write');
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null } });
  const A = { id: 'her-a' }, B = { id: 'her-b' };
  // A 写下判断 → eventId 进入 A 的上下文 → A 下一句原样；B 的上下文仍空 → B 前缀
  const wrote = await m.tool('perch_remember').execute({ text: '我觉得阳台该种绣球', kind: 'judgment' }, herExec('w1', A));
  assert.equal(wrote.ok, true); assert.equal(wrote.written, true);
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: 'A 记得刚才写的' }, herExec('sa1', A))).outcome, 'delivered');
  assert.equal(m.calls[0].text, 'A 记得刚才写的');
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: 'B 什么都没有' }, herExec('sb1', B))).outcome, 'delivered');
  assert.equal(m.calls[1].text, P + 'B 什么都没有');
  // exec.agent 只有 session.id 时同样按会话记
  const S = { session: { id: 'her-sess' } };
  assert.equal((await m.tool('perch_remember').execute({ text: '记一笔', kind: 'self', refs: [wrote.eventId] }, herExec('w2', S))).ok, true);
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '会话里的下一句' }, herExec('ss1', S))).outcome, 'delivered');
  assert.equal(m.calls[2].text, '会话里的下一句');
  // 没有 session 的另一会话不受影响（留话自己的 intentId 不回填上下文见下一条用例）
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '陌生会话' }, herExec('sx1', { id: 'her-x' }))).outcome, 'delivered');
  assert.equal(m.calls[3].text, P + '陌生会话');
});

test('A11-显式 args.refs：有效 refs 原样、空/缺失/无效加前缀、坏类型 bad-args 不发送；显式 refs 压过上下文与 config.refs', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'args');
  seed(ledgerFile, 'ev-ref', '她以前读到的证据事件');
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null } });
  const call = (args, callId) => m.tool('perch_say').execute({ to: 'owner', ...args }, herExec(callId));
  // 显式有效 refs（上下文为空）→ 原样
  assert.equal((await call({ text: '引用证据的话', refs: ['ev-ref'] }, 'a1')).outcome, 'delivered');
  assert.equal(m.calls[0].text, '引用证据的话');
  // 显式缺的 refs → 前缀
  assert.equal((await call({ text: '缺引用的话', refs: ['no-such-event'] }, 'a2')).outcome, 'delivered');
  assert.equal(m.calls[1].text, P + '缺引用的话');
  // 显式空 refs → 前缀
  assert.equal((await call({ text: '空引用的话', refs: [] }, 'a3')).outcome, 'delivered');
  assert.equal(m.calls[2].text, P + '空引用的话');
  // 坏类型 → bad-args，不发送、不标 done（含稀疏数组：空槽不是字符串，every 会跳过它）
  const sparse = []; sparse.length = 1;
  for (const [i, bad] of ['ev-ref', [1], [null], {}, 7, sparse].entries()) {
    assert.equal((await call({ text: '坏引用参数' + i, refs: bad }, 'bad' + i)).why, 'bad-args');
  }
  assert.equal(m.calls.length, 3, '坏 refs 一次都没发');
  // 显式 refs 压过 config.refs（config 给有效，但本次显式 []→仍前缀）
  m.cfg.refs = ['ev-ref'];
  assert.equal((await call({ text: '显式空压过配置', refs: [] }, 'a4')).outcome, 'delivered');
  assert.equal(m.calls[3].text, P + '显式空压过配置');
  // 不显式给：config.refs 有效 → 原样
  assert.equal((await call({ text: '配置给的有效引用' }, 'a5')).outcome, 'delivered');
  assert.equal(m.calls[4].text, '配置给的有效引用');
  // 上下文有有效 id 时，显式缺 refs 仍然前缀（无效引用不被上下文豁免）
  await m.tool('perch_recall').execute({ query: '证据事件' }, herExec('q1'));
  assert.equal((await call({ text: '上下文有、我指错', refs: ['no-such'] }, 'a6')).outcome, 'delivered');
  assert.equal(m.calls[5].text, P + '上下文有、我指错');
  // 显式空压过上下文
  assert.equal((await call({ text: '显式空压过上下文', refs: [] }, 'a7')).outcome, 'delivered');
  assert.equal(m.calls[6].text, P + '显式空压过上下文');
  // 不给 refs 时用上下文 → 原样
  assert.equal((await call({ text: '用上下文的引用' }, 'a8')).outcome, 'delivered');
  assert.equal(m.calls[7].text, '用上下文的引用');
  // refs getter 抛错 → bad-args
  const args = { to: 'owner', text: 'getter 抛错' };
  Object.defineProperty(args, 'refs', { get() { throw new Error('boom'); } });
  assert.equal((await m.tool('perch_say').execute(args, herExec('a9'))).why, 'bad-args');
  assert.equal(m.calls.length, 8);
});

test('A11-留话（无 activeConversation）也走 outputCheck：空上下文前缀入账、有上下文原样入账；A1 硬禁与跨人替换仍优先', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'leave');
  seed(ledgerFile, 'ev-owner-fact', '主人上周说过绣球的事');
  seed(ledgerFile, 'ev-private', SECRET, { kind: 'person', id: OTHER_A });
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null }, activeConversation: null });
  // 1) 空上下文 → 留话正文前缀
  const r1 = await m.tool('perch_say').execute({ to: 'owner', text: '留一句没依据的话' }, herExec('l1'));
  assert.equal(r1.queued, true); assert.equal(r1.intentId, 'l1:intent');
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'l1:intent').body, P + '留一句没依据的话');
  assert.equal(m.calls.length, 0, '留话不调 send');
  // 2) recall 命中 → 上下文有有效 id → 留话原样入账
  await m.tool('perch_recall').execute({ query: '绣球' }, herExec('q1'));
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: '留一句有依据的话' }, herExec('l2'))).queued, true);
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'l2:intent').body, '留一句有依据的话');
  // 3) 跨人命中：即使有有效上下文 refs，也先换 CROSS_REFUSAL（不发原文）
  assert.equal((await m.tool('perch_say').execute({ to: 'owner', text: LEAK }, herExec('l3'))).queued, true);
  const l3 = readEvents(ledgerFile).find((e) => e.id === 'l3:intent');
  assert.equal(l3.body, CROSS_REFUSAL);
  assert.ok(!JSON.stringify(l3).includes('咖啡店'));
  // 4) A1 硬禁：有上下文 refs 也拦，不发送、不回显原文、只留脱敏 suppressed
  const r4 = await m.tool('perch_say').execute({ to: 'owner', text: '电话 ' + PHONE, refs: ['ev-owner-fact'] }, herExec('l4'));
  assert.deepEqual(r4, { ok: false, why: 'blocked-outgate', reasons: ['phone'] });
  assert.equal(m.calls.length, 0);
  assert.ok(!JSON.stringify(readEvents(ledgerFile)).includes(PHONE) && !JSON.stringify(r4).includes(PHONE));
  const sup = readEvents(ledgerFile).find((e) => e.id === 'l4:outgate');
  assert.equal(sup.type, 'speech-suppressed'); assert.equal(sup.body, '（已隐去）');
});

test('NOTES 加固：留话（不确定前缀）自己的 intentId 不回填上下文——第二条无新依据的留话仍加不确定前缀；有 recall 依据才原样', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'selfboot');
  seed(ledgerFile, 'ev-owner-fact2', '主人上周说过绣球的事');
  const m = mount({ ledgerFile, indexFile, workspaceRoot: dir, conversation: { kind: 'owner', id: null }, activeConversation: null });
  const r1 = await m.tool('perch_say').execute({ to: 'owner', text: '第一条没依据' }, herExec('u1'));
  assert.equal(r1.queued, true);
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'u1:intent').body, P + '第一条没依据');
  const r2 = await m.tool('perch_say').execute({ to: 'owner', text: '第二条也没依据' }, herExec('u2'));
  assert.equal(r2.queued, true);
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'u2:intent').body, P + '第二条也没依据', '不能拿上一条不确定留话给自己背书');
  await m.tool('perch_recall').execute({ query: '绣球' }, herExec('q1'));
  await m.tool('perch_say').execute({ to: 'owner', text: '第三条有依据' }, herExec('u3'));
  assert.equal(readEvents(ledgerFile).find((e) => e.id === 'u3:intent').body, '第三条有依据');
});

test('A11-直调 perchSay：args.refs > deps.refs > deps.contextRefs；三者都 undefined 维持旧口径（不检）', async (t) => {
  const { dir, ledgerFile, indexFile } = tmp(t, 'direct');
  seed(ledgerFile, 'ev-direct', '直接调用的证据');
  let n = 0;
  const deps = (over = {}) => ({ file: ledgerFile, indexFile, toolUseId: 'd' + (++n), now: () => new Date(), ownerId: OWNER, send: async () => ({ ok: true, confirmed: true }), speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, ...over });
  const intentOf = (id) => readEvents(ledgerFile).find((e) => e.id === id + ':intent');
  // 直调不带 activeConversation → 留话路径（queued、不调 send）；正文照走 outboundflow→outputCheck。
  const queued = async (d, args) => { const r = await perchSay(args, d); assert.equal(r.ok, true); assert.equal(r.queued, true); return intentOf(d.toolUseId).body; };
  // 都给：args.refs 赢
  assert.equal(await queued(deps({ refs: [], contextRefs: [] }), { to: 'owner', text: '一' }), P + '一');
  assert.equal(await queued(deps({ refs: [], contextRefs: [] }), { to: 'owner', text: '二', refs: ['ev-direct'] }), '二');
  // deps.refs 压过 contextRefs
  assert.equal(await queued(deps({ refs: ['ev-direct'], contextRefs: [] }), { to: 'owner', text: '三' }), '三');
  assert.equal(await queued(deps({ refs: [], contextRefs: ['ev-direct'] }), { to: 'owner', text: '四' }), P + '四');
  // contextRefs 单独给：有效原样 / 空前缀
  assert.equal(await queued(deps({ contextRefs: ['ev-direct'] }), { to: 'owner', text: '五' }), '五');
  assert.equal(await queued(deps({ contextRefs: [] }), { to: 'owner', text: '六' }), P + '六');
  // 都没给：旧口径原样
  assert.equal(await queued(deps(), { to: 'owner', text: '七' }), '七');
});
