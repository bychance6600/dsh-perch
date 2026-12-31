// T-129 · P4-F1：共同业务键 / 稳定分段清单 / 跨进程锁内原子领取（合成入站 + 模拟桥 + 临时账本；不接真实 QQ、不外发、不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger, setLifecycleWriteFence } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import {
  claimDelivery, finishDelivery, deliveryRootIdOf, deliveryRootKeyOf, deliveryBusinessKeyOf,
  deliveryPurposeForResume, deliveryRootStateOf, pairDeliveries, roundVerdict,
} from '../../src/deliverysemantics.js';
import { perchSay } from '../../src/toolsay.js';
import { createQqWaker } from '../../src/qqwake.js';
import { inboundIdentityOf } from '../../src/inboundflow.js';
import { autoReplyDeliveryRecorder } from '../../plugin/index.js';

const NOW = '2026-12-31T10:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const INST = 'inst-f1';
const ACC = '999';
const CH = 'qq';
const IN = 'qq|999|m1';
const TARGET = { kind: 'group', id: 'g0' };
const BIZ = (over = {}) => ({ instanceId: INST, channel: CH, accountId: ACC, inboundKey: IN, purpose: 'reply', target: TARGET, epoch: 1, ...over });
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const KNOWN_FIELDS = new Set(['seq', 'id', 'turn_id', 'type', 'ts', 'recorded_at', 'body', 'body_hash', 'refs', 'tags', 'fidelity', 'source', 'audience', 'inferred', 'taint', 'taint_refs', 'evidence_refs', 'counterevidence_refs', 'prev_hash', 'self_hash', 'action']);
function tmp(t, tag = 'p4f1') { const dir = mkdtempSync(join(tmpdir(), 'perch-' + tag + '-')); t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }); return dir; }
const fileOf = (dir) => join(dir, 'events.jsonl');
const rec = (msg = 'm1', over = {}) => ({ id: 'in:qq:999:' + msg, type: 'utterance', action: 'say', turn_id: 'inbound', ts: NOW, body: '在吗', source: { kind: 'other', person_id: 'u1' }, audience: { kind: 'group', id: 'g0' }, tags: ['inbound', 'channel:qq', 'account:999', 'msg:' + msg], ...over });
function toolDeps(file, over = {}) {
  const dir = join(file, '..'); const indexFile = join(dir, 'idem.jsonl');
  const calls = [];
  const deps = { file, indexFile, toolUseId: 'tu-f1-1', accountId: ACC, now: () => new Date(NOW_MS),
    send: async (p) => { calls.push(p); return { ok: true, confirmed: true }; },
    speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN },
    activeConversation: null, business: BIZ(), ...over };
  return { deps, calls, indexFile };
}
const toolSay = (deps, text = '工具说的') => perchSay({ text, to: 'group', target: 'g0' }, deps);
async function autoReply(file, body = '自动说的', opts = {}, records = [rec()]) {
  const sent = [];
  const w = createQqWaker({
    config: { ownerId: '900000001' }, now: () => NOW_MS, getSessionId: () => 's1',
    getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
    send: async (p) => { sent.push(p); return { status: 'sent' }; },
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: CH, accountId: ACC, ...opts }),
  });
  await w.wakeFromInbound({ records, result: { wake: true } });
  await w.onAssistantMessage({ sessionId: 's1', body });
  await w.onTurnEnd({ sessionId: 's1' });
  return { sent, w };
}

test('AC1 共同业务键：六要素稳定；自动/工具同 reply；异意图同文分开；同键异文停核；缺键不执行；合并入站子集去重', async (t) => {
  const dir = tmp(t), file = fileOf(dir);
  // 缺稳定键 → 不登记、不领取
  for (const bad of [{ inboundKey: null }, { instanceId: '' }, { channel: '' }, { accountId: null }, { target: null }, { purpose: '随便改个名' }, { purpose: 'reply ' }]) {
    const r = claimDelivery({ file, ...BIZ(bad), text: '不该发生' });
    assert.equal(r.ok, false); assert.equal(['missing-key'].includes(r.why), true, JSON.stringify(bad) + ' → ' + r.why);
  }
  assert.equal(readEvents(file).length, 0, '缺键零登记');
  // 同一入站同一 reply：自动回复与工具回复得到同一根（不靠 toolUseId/正文）
  assert.equal(deliveryRootIdOf(BIZ()), deliveryRootIdOf(BIZ({ inboundKeys: ['qq|999|m1', 'qq|999|alias'] })), '别名不改变根');
  assert.notEqual(deliveryRootIdOf(BIZ()), deliveryRootIdOf(BIZ({ purpose: deliveryPurposeForResume('promise-root-1') })), '接回另用 resume:承诺根');
  assert.notEqual(deliveryRootIdOf(BIZ()), deliveryRootIdOf(BIZ({ inboundKey: 'qq|999|m2' })), '不同入站（意图）不合并');
  assert.equal(deliveryBusinessKeyOf(BIZ(), 2, 3) !== null, true); assert.equal(deliveryBusinessKeyOf(BIZ(), 4, 3), null);
  // 合并入站：锁定原入站键集与原 id 集；重复子集不得生成第二个根
  const first = claimDelivery({ file, ...BIZ({ inboundKey: 'qq|999|m1', inboundKeys: ['qq|999|m1', 'qq|999|m2'], sourceIds: ['in:qq:999:m1', 'in:qq:999:m2'] }), text: '合并回复', now: NOW });
  assert.equal(first.ok, true); assert.equal(first.action, 'send');
  const subset = claimDelivery({ file, ...BIZ({ inboundKey: 'qq|999|m2', inboundKeys: ['qq|999|m2'], sourceIds: ['in:qq:999:m2'], target: TARGET }), text: '合并回复', now: NOW });
  assert.equal(subset.ok, false); assert.equal(subset.why, 'duplicate-inbound');
  assert.equal(readEvents(file).filter((e) => e.type === 'speech-intent' && e.tags.includes('dk-root')).length, 1, '只有一个根');
  assert.deepEqual(readEvents(file).filter((e) => e.id.endsWith(':attempt')).length, 1, '只有一个 attempt');
  // 同键异文 → 停核、不再追加
  const conflict = claimDelivery({ file, ...BIZ({ inboundKey: 'qq|999|m1', inboundKeys: ['qq|999|m1', 'qq|999|m2'], sourceIds: ['in:qq:999:m1', 'in:qq:999:m2'] }), text: '改过的正文', now: NOW });
  assert.equal(conflict.ok, false); assert.equal(conflict.why, 'conflict');
  assert.equal(readEvents(file).filter((e) => e.id.endsWith(':attempt')).length, 1, '异文不追加 attempt');
  // 事件只用既有字段；用途/段号以版本化 tags 编码
  const root = readEvents(file).find((e) => e.id.endsWith(':intent'));
  assert.ok(root.tags.includes('dk:v1') && root.tags.includes('dk:purpose:reply') && root.tags.includes('dk:segments:1'));
  for (const e of readEvents(file)) for (const k of Object.keys(e)) assert.equal(KNOWN_FIELDS.has(k), true, '不新增账本字段：' + k);
});

test('AC2 稳定分段清单与逐段领取：先登记根/段映射，intent→attempt→result；前段未知/失败冻结后段；重放不发送', (t) => {
  const dir = tmp(t), file = fileOf(dir);
  const parts = BIZ({ inboundKey: 'qq|999|seg', target: TARGET });
  const c1 = claimDelivery({ file, ...parts, segments: ['第一段', '第二段', '第三段'], now: NOW, turnId: 't-f1' });
  assert.equal(c1.ok, true); assert.equal(c1.segmentIndex, 1); assert.equal(c1.total, 3);
  let evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.type), ['speech-intent', 'delivery-attempt'], '先登记根再领取首段');
  const root = evs[0]; const rootBase = c1.rootBase;
  assert.equal(root.id, rootBase + ':intent');
  assert.deepEqual(root.refs, [rootBase + ':s1', rootBase + ':s2', rootBase + ':s3'], '根 refs 是稳定分段清单');
  assert.ok(root.tags.includes('dk:segments:3') && root.tags.includes('dk:purpose:reply'));
  assert.ok(evs[1].id === rootBase + ':s1:attempt' && evs[1].refs.includes(root.id));
  assert.ok(evs[1].tags.includes('dk:seg:1/3') && evs[1].tags.includes('dk:root:' + rootBase));
  // 第一段有明确回执 → 第二段可领取
  const f1 = finishDelivery({ file, claim: c1, outcome: 'delivered', now: NOW });
  assert.equal(f1.ok, true); assert.equal(f1.appended, true);
  const f1dup = finishDelivery({ file, claim: c1, outcome: 'blocked_by_platform', now: NOW });
  assert.equal(f1dup.duplicate, true); assert.equal(f1dup.outcome, 'delivered', '重复回执无效果');
  const c2 = claimDelivery({ file, ...parts, segments: ['第一段', '第二段', '第三段'], now: NOW, turnId: 't-f1' });
  assert.equal(c2.ok, true); assert.equal(c2.segmentIndex, 2);
  // 第二段已领取但没有回执 → 按未知；第三段冻结、不领取
  evs = readEvents(file);
  assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 2);
  const c3 = claimDelivery({ file, ...parts, segments: ['第一段', '第二段', '第三段'], now: NOW, turnId: 't-f1' });
  assert.equal(c3.ok, false); assert.equal(c3.why, 'frozen');
  assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 2, '未试段冻结，不追加');
  // 未知段重放不发送；写入 unknown 后仍冻结后段
  const retry = claimDelivery({ file, ...parts, segment: 2, segments: ['第一段', '第二段', '第三段'], now: NOW, turnId: 't-f1' });
  assert.equal(retry.ok, false); assert.equal(retry.why, 'already-unknown'); assert.equal(retry.outcome, 'delivery_unknown');
  const f2 = finishDelivery({ file, claim: c2, status: 'unknown', now: NOW });
  assert.equal(f2.ok, true); assert.equal(f2.outcome, 'delivery_unknown');
  const c4 = claimDelivery({ file, ...parts, segments: ['第一段', '第二段', '第三段'], now: NOW, turnId: 't-f1' });
  assert.equal(c4.ok, false); assert.equal(c4.why, 'frozen');
  // 列表不再增长；根仍是每轮一个表达提交
  const all = readEvents(file);
  assert.equal(all.filter((e) => e.type === 'speech-intent').length, 1, '只登记一个根 intent');
  assert.equal(roundVerdict(all, { turnId: 't-f1' }).count, 1, '根 intent 只算一次表达提交');
  const paired = pairDeliveries(all);
  const p1 = paired.find((p) => p.toolUseId === rootBase + ':s1');
  assert.ok(p1); assert.equal(p1.attempt.id, rootBase + ':s1:attempt'); assert.equal(p1.result.id, rootBase + ':s1:result'); assert.equal(p1.status, 'sent');
  const st = deliveryRootStateOf(all, rootBase);
  assert.equal(st.total, 3); assert.deepEqual(st.segments.map((s) => s.outcome), ['delivered', 'delivery_unknown', null], '部分成功逐段保留，未试段冻结');
  for (const e of all) for (const k of Object.keys(e)) assert.equal(KNOWN_FIELDS.has(k), true, '不新增账本字段：' + k);
});

test('AC3 真实自动回复 vs 工具发送共享 reply：工具先发后自动回复零调用；同键改文停；重复入站只处理一次', async (t) => {
  const dir = tmp(t), file = fileOf(dir);
  // 工具发送先登记并发出（模拟桥）
  const h = toolDeps(file, { business: BIZ({ inboundKey: 'qq|999|m1' }), toolUseId: 'tu-tool-1' });
  const rTool = await toolSay(h.deps, '工具先说的');
  assert.equal(rTool.ok, true); assert.equal(rTool.outcome, 'delivered'); assert.equal(h.calls.length, 1);
  const rootBase = deliveryRootIdOf(BIZ({ inboundKey: 'qq|999|m1' }));
  assert.equal(h.calls[0].text, '工具先说的');
  // 同入站同一 reply 的自动回复：同键异文 → 停核，零调用
  const first = await autoReply(file, '自动想说的', {}, [rec('m1')]);
  assert.equal(first.sent.length, 0, '同键异文自动回复不发送');
  assert.equal(readEvents(file).filter((e) => e.type === 'speech-intent').length, 1, '没有第二个根');
  // 新账本：自动回复先发（文本一致），工具回复随后零调用（重启/换 toolUseId 也不重发）
  const dir2 = tmp(t), file2 = fileOf(dir2);
  const a = await autoReply(file2, '同一句话', {}, [rec('m1')]);
  assert.equal(a.sent.length, 1);
  const eventsAfterAuto = readEvents(file2);
  assert.equal(eventsAfterAuto[eventsAfterAuto.length - 1].body, 'outcome:delivered');
  const h2 = toolDeps(file2, { business: BIZ({ inboundKey: 'qq|999|m1' }), toolUseId: 'tu-restarted' });
  const r2 = await toolSay(h2.deps, '同一句话');
  assert.equal(h2.calls.length, 0, '重启换工具 id 不重发');
  assert.equal(r2.ok, true); assert.equal(r2.outcome, 'delivered');
  // 重复入站再走一次自动回复 → 不再发送
  const a2 = await autoReply(file2, '同一句话', {}, [rec('m1')]);
  assert.equal(a2.sent.length, 0, '重复入站只处理一次');
  assert.equal(readEvents(file2).filter((e) => e.type === 'delivery-attempt').length, 1);
  assert.equal(readEvents(file2).filter((e) => e.id.endsWith(':result')).length, 1);
  assert.ok(readEvents(file2).some((e) => e.id.startsWith('dk1:')), '自动回复走共同业务键根 id');
  assert.equal(rootBase.startsWith('dk1:'), true);
});

test('AC3 两执行者同键只发一次；不同意图同文各自可达；接回 resume:承诺根 独立且同键一次', async (t) => {
  const dir = tmp(t), file = fileOf(dir);
  // 两执行者同键（不同 toolUseId）
  const h1 = toolDeps(file, { business: BIZ(), toolUseId: 'tu-a' }); const h2 = toolDeps(file, { business: BIZ(), toolUseId: 'tu-b' });
  const both = await Promise.all([toolSay(h1.deps, '同文同键'), toolSay(h2.deps, '同文同键')]);
  assert.equal(h1.calls.length + h2.calls.length, 1, '两执行者合计一次模拟效果');
  assert.equal(both.every((r) => r.ok === true && r.outcome === 'delivered'), true, '重放返回同一已递结果，不新增效果');
  assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 1);
  // 不同意图（不同入站键）同文不合并，在独立机会分别可达
  const h3 = toolDeps(file, { business: BIZ({ inboundKey: 'qq|999|m2' }), toolUseId: 'tu-c' });
  const r3 = await toolSay(h3.deps, '同文同键');
  assert.equal(h3.calls.length, 1, '不同意图同文不被 24h 正文去重吞掉'); assert.equal(r3.outcome, 'delivered');
  assert.equal(readEvents(file).filter((e) => e.type === 'speech-intent').length, 2);
  // 接回用 resume:承诺根：与 reply 不同根；同 resume 键两次执行只一次
  const resume = BIZ({ purpose: deliveryPurposeForResume('promise-root-1') });
  const cA = claimDelivery({ file, ...resume, text: '接回一句', now: NOW });
  assert.equal(cA.ok, true); assert.equal(cA.purpose, 'resume:promise-root-1');
  assert.notEqual(cA.rootBase, deliveryRootIdOf(BIZ()));
  const cB = claimDelivery({ file, ...resume, text: '接回一句', now: NOW });
  assert.equal(cB.ok, false); assert.equal(cB.why, 'already-unknown', '同 resume 键已领取未回执 → 不重发');
  finishDelivery({ file, claim: cA, outcome: 'delivered', now: NOW });
  const cC = claimDelivery({ file, ...resume, text: '接回一句', now: NOW });
  assert.equal(cC.ok, false); assert.equal(cC.why, 'already-done'); assert.equal(cC.outcome, 'delivered');
  assert.equal(readEvents(file).filter((e) => e.id === cA.rootBase + ':attempt').length, 1);
});

test('AC3 效果前零调用：缺键 / 身份不符 / 写锁失败 / 登记失败 / 停止撤权', async (t) => {
  // 缺键
  const d1 = tmp(t), f1 = fileOf(d1);
  const h1 = toolDeps(f1, { business: BIZ({ inboundKey: undefined }), toolUseId: 'tu-missing' });
  const r1 = await toolSay(h1.deps, '不该发出');
  assert.equal(r1.ok, false); assert.equal(r1.why, 'missing-key'); assert.equal(h1.calls.length, 0);
  // 身份不符（业务键账号 vs 调用账号）
  const d2 = tmp(t), f2 = fileOf(d2);
  const h2 = toolDeps(f2, { business: BIZ({ accountId: '888' }), accountId: ACC, toolUseId: 'tu-id' });
  const r2 = await toolSay(h2.deps, '不该发出');
  assert.equal(r2.ok, false); assert.equal(r2.why, 'identity-mismatch'); assert.equal(h2.calls.length, 0);
  // 写锁失败：别人持锁且 pid 活着 → 超时，不发不登记
  const d3 = tmp(t), f3 = fileOf(d3);
  writeFileSync(f3 + '.lock', JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'foreign-lock' }));
  t.after(() => { try { rmSync(f3 + '.lock', { force: true }); } catch { /* ignore */ } });
  const h3 = toolDeps(f3, { business: BIZ({ lockOptions: { timeoutMs: 30, pollMs: 5 } }), toolUseId: 'tu-lock' });
  const r3 = await toolSay(h3.deps, '锁失败不该发出');
  assert.equal(r3.ok, false); assert.equal(r3.why, 'lock-failed'); assert.equal(h3.calls.length, 0);
  assert.equal(readEvents(f3).length, 0, '锁失败零登记');
  // 登记失败（锁可建但账本只读，追加失败）→ 零调用；既有账本不被改
  const d4 = tmp(t), f4 = fileOf(d4);
  openLedger({ file: f4 }).append({ id: 'seed-1', turn_id: 'seed', type: 'speech-intent', action: 'say', ts: NOW, body: 'seed', tags: ['seed'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  chmodSync(f4, 0o444);
  try {
    const h4 = toolDeps(f4, { toolUseId: 'tu-reg', business: BIZ({ inboundKey: 'qq|999|m-reg' }) });
    const r4 = await toolSay(h4.deps, '登记失败不该发出');
    assert.equal(r4.ok, false); assert.equal(r4.why, 'register-failed'); assert.equal(h4.calls.length, 0, '登记失败零调用');
    const directReg = claimDelivery({ file: f4, ...BIZ({ inboundKey: 'qq|999|m-reg' }), text: 'x', now: NOW });
    assert.equal(directReg.ok, false); assert.equal(directReg.why, 'register-failed');
    assert.equal(readEvents(f4).length, 1, '登记失败不留下半条记录');
  } finally { try { chmodSync(f4, 0o644); } catch { /* ignore */ } }
  // 停止/撤权（lifecycle 栅栏）发生在效果前 → 零调用、零登记
  const d5 = tmp(t), f5 = fileOf(d5);
  setLifecycleWriteFence(f5, true);
  try {
    const h5 = toolDeps(f5, { toolUseId: 'tu-stop', business: BIZ() });
    const r5 = await toolSay(h5.deps, '停止后不该发出');
    assert.equal(r5.ok, false); assert.equal(r5.why, 'stopped'); assert.equal(h5.calls.length, 0);
    const c5 = claimDelivery({ file: f5, ...BIZ(), text: 'x', now: NOW });
    assert.equal(c5.ok, false); assert.equal(c5.why, 'stopped');
    assert.equal(existsSync(f5), false, '停止时不建账本');
  } finally { setLifecycleWriteFence(f5, false); }
  // 领取前取消回调（如接触已停止/撤权）在锁内复验 → 零调用
  const d6 = tmp(t), f6 = fileOf(d6);
  let cancels = 0;
  const c6 = claimDelivery({ file: f6, ...BIZ(), text: 'x', now: NOW, isStopped: () => { cancels += 1; return true; } });
  assert.equal(c6.ok, false); assert.equal(c6.why, 'stopped'); assert.equal(cancels, 1);
  assert.equal(readEvents(f6).length, 0);
  // 自动回复领取失败（缺入站键）同样零调用
  const d7 = tmp(t), f7 = fileOf(d7);
  const noKey = rec('m1', { tags: ['inbound', 'channel:qq', 'account:999'] });
  assert.equal(inboundIdentityOf(noKey), null);
  const a7 = await autoReply(f7, '缺键不回复', {}, [noKey]);
  assert.equal(a7.sent.length, 0, '自动回复缺稳定键零调用');
  assert.equal(readEvents(f7).length, 0);
});

// ===== 复审轮 2 回归（reviews/T-129/round-1.md 发现1/2）：gate 拒绝后 sending 清理、token 不泄漏 =====
test('AC3 回归：自动回复 gate 拒绝后 sending 清理，新入站/新意图仍可发送', async (t) => {
  const mk = (file, extra = {}) => {
    const sent = [];
    const { waker: wakerExtra, ...recOpts } = extra;
    const w = createQqWaker({
      config: { ownerId: '900000001' }, now: () => NOW_MS, getSessionId: () => 's1',
      getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
      send: async (p) => { sent.push(p); return { status: 'sent' }; },
      onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: CH, accountId: ACC, ...recOpts }),
      ...(wakerExtra || {}),
    });
    return { w, sent };
  };
  const turn = async (w, record, body) => {
    await w.wakeFromInbound({ records: [record], result: { wake: true } });
    await w.onAssistantMessage({ sessionId: 's1', body });
    return await w.onTurnEnd({ sessionId: 's1' });
  };
  // (a) 重复入站 already-done 拒绝 → flush 不再 in-flight → 新意图同文仍能发送
  const d1 = tmp(t), f1 = fileOf(d1); const a = mk(f1);
  assert.equal((await turn(a.w, rec('m1'), '同文')).ok, true); assert.equal(a.sent.length, 1);
  const dup = await turn(a.w, rec('m1'), '同文');
  assert.equal(dup.ok, false); assert.equal(dup.dropped, true); assert.equal(a.sent.length, 1, '重复入站零调用');
  assert.notEqual((await a.w.flush()).why, 'in-flight', '拒绝后 sending 必须清理');
  assert.equal((await turn(a.w, rec('m2'), '同文')).ok, true, '新意图同文可发送');
  assert.equal(a.sent.length, 2);
  // (b) 同键异文 conflict 拒绝 → flush 不 in-flight → 新入站可发送
  const d2 = tmp(t), f2 = fileOf(d2);
  const h = toolDeps(f2, { business: BIZ({ inboundKey: 'qq|999|m3' }), toolUseId: 'tu-c1' });
  await toolSay(h.deps, '工具版本'); assert.equal(h.calls.length, 1);
  const b = mk(f2);
  const cf = await turn(b.w, rec('m3'), '自动版本');
  assert.equal(cf.ok, false); assert.equal(cf.why, 'conflict'); assert.equal(b.sent.length, 0);
  assert.notEqual((await b.w.flush()).why, 'in-flight', '异文拒绝后 sending 必须清理');
  assert.equal((await turn(b.w, rec('m4'), '新入站')).ok, true); assert.equal(b.sent.length, 1);
  // (c) 缺稳定键 missing-key 拒绝 → 后续有效入站可发送
  const d3 = tmp(t), f3 = fileOf(d3); const c = mk(f3);
  const noKey = rec('m5', { tags: ['inbound', 'channel:qq', 'account:999'] });
  const mk5 = await turn(c.w, noKey, '缺键');
  assert.equal(mk5.ok, false); assert.equal(mk5.why, 'missing-key'); assert.equal(c.sent.length, 0);
  assert.notEqual((await c.w.flush()).why, 'in-flight', '缺键拒绝后 sending 必须清理');
  assert.equal((await turn(c.w, rec('m6'), '有效')).ok, true); assert.equal(c.sent.length, 1);
  // (d) 锁失败 lock-failed 拒绝 → 释放外锁后新入站可发送
  const d4 = tmp(t), f4 = fileOf(d4);
  writeFileSync(f4 + '.lock', JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'foreign' }));
  t.after(() => { try { rmSync(f4 + '.lock', { force: true }); } catch { /* ignore */ } });
  const e = mk(f4, { lockOptions: { timeoutMs: 30, pollMs: 5 } });
  const lk = await turn(e.w, rec('m7'), '锁失败');
  assert.equal(lk.ok, false); assert.equal(lk.why, 'lock-failed'); assert.equal(e.sent.length, 0);
  rmSync(f4 + '.lock', { force: true });
  assert.notEqual((await e.w.flush()).why, 'in-flight', '锁失败拒绝后 sending 必须清理');
  assert.equal((await turn(e.w, rec('m8'), '解锁后')).ok, true); assert.equal(e.sent.length, 1);
  // (e) lifecycle 停止 stopped 拒绝 → 撤销停止后新入站可发送
  const d5 = tmp(t), f5 = fileOf(d5); const g = mk(f5);
  setLifecycleWriteFence(f5, true);
  try {
    const st = await turn(g.w, rec('m9'), '停止中');
    assert.equal(st.ok, false); assert.equal(st.why, 'stopped'); assert.equal(g.sent.length, 0);
    assert.notEqual((await g.w.flush()).why, 'in-flight', '停止拒绝后 sending 必须清理');
  } finally { setLifecycleWriteFence(f5, false); }
  assert.equal((await turn(g.w, rec('m10'), '恢复后')).ok, true); assert.equal(g.sent.length, 1);
});

test('AC3 回归：perch_say F1 领取失败/重放按既有 token 语义归还或消耗，不泄漏', async (t) => {
  const tokenSpy = () => { const s = { acq: 0, rel: 0, con: 0 }; return { s, token: { acquire: () => { s.acq += 1; return true; }, release: () => { s.rel += 1; }, consume: () => { s.con += 1; } } }; };
  const noLeak = (s, tag) => assert.equal(s.acq, s.rel + s.con, tag + '：acquire 必须被 release/consume 结清');
  // 缺键：零调用、release
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    const h = toolDeps(f, { business: BIZ({ inboundKey: undefined }), toolUseId: 'tu-tok-missing', token });
    const r = await toolSay(h.deps, '缺键');
    assert.equal(r.ok, false); assert.equal(r.why, 'missing-key'); assert.equal(h.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 1, con: 0 }); noLeak(s, '缺键');
  }
  // 身份不符：零调用、release
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    const h = toolDeps(f, { business: BIZ({ accountId: '888' }), toolUseId: 'tu-tok-id', token });
    const r = await toolSay(h.deps, '身份不符');
    assert.equal(r.ok, false); assert.equal(r.why, 'identity-mismatch'); assert.equal(h.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 1, con: 0 }); noLeak(s, '身份不符');
  }
  // 停止：零调用、release
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    setLifecycleWriteFence(f, true);
    try {
      const h = toolDeps(f, { business: BIZ(), toolUseId: 'tu-tok-stop', token });
      const r = await toolSay(h.deps, '停止');
      assert.equal(r.ok, false); assert.equal(r.why, 'stopped'); assert.equal(h.calls.length, 0);
      assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 1, con: 0 }); noLeak(s, '停止');
    } finally { setLifecycleWriteFence(f, false); }
  }
  // 锁失败：零调用、release
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    writeFileSync(f + '.lock', JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'foreign' }));
    t.after(() => { try { rmSync(f + '.lock', { force: true }); } catch { /* ignore */ } });
    const h = toolDeps(f, { business: BIZ({ lockOptions: { timeoutMs: 30, pollMs: 5 } }), toolUseId: 'tu-tok-lock', token });
    const r = await toolSay(h.deps, '锁失败');
    assert.equal(r.ok, false); assert.equal(r.why, 'lock-failed'); assert.equal(h.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 1, con: 0 }); noLeak(s, '锁失败');
    rmSync(f + '.lock', { force: true });
    // 同执行者后续成功：正常 consume
    const r2 = await toolSay(h.deps, '锁失败');
    assert.equal(r2.ok, true); assert.equal(r2.outcome, 'delivered'); assert.equal(h.calls.length, 1);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 2, rel: 1, con: 1 }); noLeak(s, '成功');
  }
  // 登记失败：零调用、release
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    openLedger({ file: f }).append({ id: 'seed-tok', turn_id: 'seed', type: 'speech-intent', action: 'say', ts: NOW, body: 'seed', tags: ['seed'], source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
    chmodSync(f, 0o444);
    try {
      const h = toolDeps(f, { business: BIZ({ inboundKey: 'qq|999|m-reg-tok' }), toolUseId: 'tu-tok-reg', token });
      const r = await toolSay(h.deps, '登记失败');
      assert.equal(r.ok, false); assert.equal(r.why, 'register-failed'); assert.equal(h.calls.length, 0);
      assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 1, con: 0 }); noLeak(s, '登记失败');
    } finally { try { chmodSync(f, 0o644); } catch { /* ignore */ } }
  }
  // 同键异文 conflict：零调用、release；已递重放 already-done：consume（沿用既有语义）
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    const first = toolDeps(f, { business: BIZ({ inboundKey: 'qq|999|m-tok' }), toolUseId: 'tu-tok-1', token });
    const r1 = await toolSay(first.deps, '第一版');
    assert.equal(r1.outcome, 'delivered'); assert.equal(first.calls.length, 1);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 0, con: 1 }); noLeak(s, '首次发送');
    const conflict = toolDeps(f, { business: BIZ({ inboundKey: 'qq|999|m-tok' }), toolUseId: 'tu-tok-2', token });
    const r2 = await toolSay(conflict.deps, '改文');
    assert.equal(r2.ok, false); assert.equal(r2.why, 'conflict'); assert.equal(conflict.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 2, rel: 1, con: 1 }); noLeak(s, '异文');
    const replay = toolDeps(f, { business: BIZ({ inboundKey: 'qq|999|m-tok' }), toolUseId: 'tu-tok-3', token });
    const r3 = await toolSay(replay.deps, '第一版');
    assert.equal(r3.ok, true); assert.equal(r3.outcome, 'delivered'); assert.equal(replay.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 3, rel: 1, con: 2 }); noLeak(s, '已递重放');
  }
  // 已领取未回执（already-unknown）：零调用、consume（与既有 unknown 结算一致）
  {
    const d = tmp(t), f = fileOf(d), { s, token } = tokenSpy();
    const biz = BIZ({ inboundKey: 'qq|999|m-unk' });
    const claimed = claimDelivery({ file: f, ...biz, text: '未知', now: NOW });
    assert.equal(claimed.ok, true);
    const h = toolDeps(f, { business: biz, toolUseId: 'tu-tok-unk', token });
    const r = await toolSay(h.deps, '未知');
    assert.equal(r.ok, true); assert.equal(r.outcome, 'delivery_unknown'); assert.equal(h.calls.length, 0);
    assert.deepEqual({ acq: s.acq, rel: s.rel, con: s.con }, { acq: 1, rel: 0, con: 1 }); noLeak(s, '未知重放');
  }
});
