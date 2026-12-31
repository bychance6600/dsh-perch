// T-130 · P4-F2：分段故障、未知不重发、取消与迟到、重启/回放零调用（模拟桥 + 临时账本；不接真实 QQ、不外发、不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openLedger, setLifecycleWriteFence } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import {
  claimDelivery, finishDelivery, cancelDelivery, deliveryRecoveryReport, deliveryRootStateOf,
  recordLateReceipt, lateReceiptEvents, applyLateReceipt, deliveryRootIdOf, deliveryPurposeForResume, pairDeliveries,
} from '../../src/deliverysemantics.js';
import { resumeProjection } from '../../src/relation.js';
import { perchSay } from '../../src/toolsay.js';
import { createQqWaker } from '../../src/qqwake.js';
import { autoReplyDeliveryRecorder } from '../../plugin/index.js';

const NOW = '2026-12-31T10:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const INST = 'inst-f2';
const ACC = '999';
const CH = 'qq';
const TARGET = { kind: 'group', id: 'g0' };
const BIZ = (over = {}) => ({ instanceId: INST, channel: CH, accountId: ACC, inboundKey: 'qq|999|m1', purpose: 'reply', target: TARGET, epoch: 1, ...over });
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const KNOWN_FIELDS = new Set(['seq', 'id', 'turn_id', 'type', 'ts', 'recorded_at', 'body', 'body_hash', 'refs', 'tags', 'fidelity', 'source', 'audience', 'inferred', 'taint', 'taint_refs', 'evidence_refs', 'counterevidence_refs', 'prev_hash', 'self_hash', 'action']);
const DELIVERY_ONLY_TYPES = new Set(['speech-intent', 'delivery-attempt', 'delivery-result', 'delivery-corrected', 'speech-suppressed', 'reset-completed']);
function tmp(t, tag = 'p4f2') { const dir = mkdtempSync(join(tmpdir(), 'perch-' + tag + '-')); t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }); return dir; }
const fileOf = (dir) => join(dir, 'events.jsonl');
const rec = (msg = 'm1', over = {}) => ({ id: 'in:qq:999:' + msg, type: 'utterance', action: 'say', turn_id: 'inbound', ts: NOW, body: '在吗', source: { kind: 'other', person_id: 'u1' }, audience: { kind: 'group', id: 'g0' }, tags: ['inbound', 'channel:qq', 'account:999', 'msg:' + msg], ...over });
function makeBridge(steps = []) {
  const calls = [];
  const send = async (payload) => {
    calls.push(payload);
    const step = steps[calls.length - 1] === undefined ? { status: 'sent' } : steps[calls.length - 1];
    if (typeof step === 'function') return await step(payload);
    if (step && step.throw) throw new Error('bridge-down');
    return step;
  };
  return { calls, send, n: () => calls.length };
}
function toolDeps(file, bridge, over = {}) {
  const dir = join(file, '..');
  const indexFile = join(dir, 'idem-' + (over.toolUseId || 'tu') + '.jsonl');
  const { toolUseId = 'tu-f2-1', business = BIZ(), ...rest } = over;
  const deps = { file, indexFile, toolUseId, accountId: ACC, now: () => new Date(NOW_MS), send: bridge.send, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 }, groupInput: { ...GIN }, activeConversation: null, business, ...rest };
  return deps;
}
const toolSay = (deps, text = '工具说的') => perchSay({ text, to: 'group', target: 'g0' }, deps);

function makeAuto(file, bridge, extra = {}) {
  const savedRef = extra.savedRef || { value: null };
  const timers = new Map(); let tid = 0;
  const waker = createQqWaker({
    config: { ownerId: '900000001' }, now: () => NOW_MS, getSessionId: () => 's1',
    getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
    send: bridge.send,
    onDelivery: autoReplyDeliveryRecorder(file, () => new Date(NOW_MS), { instanceId: INST, channel: CH, accountId: ACC, ...(extra.recOpts || {}) }),
    savePending: (d) => { savedRef.value = JSON.parse(JSON.stringify(d)); },
    loadPending: () => savedRef.value ? JSON.parse(JSON.stringify(savedRef.value)) : null,
    setTimer: (fn, ms) => { const id = ++tid; timers.set(id, { fn, ms }); return id; },
    clearTimer: (id) => { timers.delete(id); },
  });
  return { waker, bridge, timers, savedRef, runTimers: () => { for (const [id, tm] of [...timers.entries()]) { timers.delete(id); try { tm.fn(); } catch { /* ignore */ } } } };
}
async function autoTurn(a, record, body) {
  await a.waker.wakeFromInbound({ records: [record], result: { wake: true } });
  await a.waker.onAssistantMessage({ sessionId: 's1', body });
  return await a.waker.onTurnEnd({ sessionId: 's1' });
}
function assertKnown(events) { for (const e of events) for (const k of Object.keys(e)) assert.equal(KNOWN_FIELDS.has(k), true, '不新增账本字段：' + k); }
const resetEvent = () => ({ id: 'reset-f2', turn_id: 't-reset', type: 'reset-completed', action: 'do', ts: NOW, body: '重置完成', refs: [], tags: [], fidelity: 'original', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null } });

test('F2-AC1 模拟桥逐段故障：登记前后/领取后/受理未回执/结果写失败点中断并重启', async (t) => {
  // (a) 登记前中断：写锁拿不到 → 零登记零调用；重启后新决定只发一次。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    writeFileSync(file + '.lock', JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'foreign-f2' }));
    t.after(() => { try { rmSync(file + '.lock', { force: true }); } catch { /* ignore */ } });
    const r0 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-pre', business: BIZ({ inboundKey: 'qq|999|pre', lockOptions: { timeoutMs: 30, pollMs: 5 } }) }), '登记前中断');
    assert.equal(r0.ok, false); assert.equal(r0.why, 'lock-failed'); assert.equal(bridge.n(), 0); assert.equal(readEvents(file).length, 0);
    rmSync(file + '.lock', { force: true });
    const r1 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-pre-2', business: BIZ({ inboundKey: 'qq|999|pre' }) }), '登记前中断');
    assert.equal(r1.ok, true); assert.equal(r1.outcome, 'delivered'); assert.equal(bridge.n(), 1, '登记前中断后一次新决定只发一次');
    const rep = deliveryRecoveryReport(readEvents(file)); assert.equal(rep.sends, 0); assert.equal(rep.roots.length, 1); assert.deepEqual(rep.roots[0].segments.map((s) => s.outcome), ['delivered']);
  }
  // (b) 登记后中断：只有根，无 attempt；恢复扫描/重放不得自动执行，重新审视后才发一次。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|reg' });
    const reg = claimDelivery({ file, ...parts, text: '只登记', now: NOW, turnId: 't-f2', registerOnly: true });
    assert.equal(reg.ok, true); assert.equal(reg.action, 'registered');
    let evs = readEvents(file); assert.deepEqual(evs.map((e) => e.type), ['speech-intent'], '登记后中断：只有根，没有 attempt');
    assert.equal(bridge.n(), 0);
    // 无重新审视的直接领取/恢复扫描：不得自动执行
    for (let i = 0; i < 2; i += 1) { const noRe = claimDelivery({ file, ...parts, text: '只登记', now: NOW }); assert.equal(noRe.ok, false); assert.equal(noRe.why, 'unattempted'); }
    assert.equal(bridge.n(), 0, '仅登记未尝试不自动执行');
    const scan1 = deliveryRecoveryReport(evs); const scan2 = deliveryRecoveryReport(evs);
    assert.equal(scan1.roots[0].unattempted, true); assert.deepEqual(scan1, scan2); assert.equal(scan1.sends, 0); assert.equal(bridge.n(), 0);
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 0, '恢复扫描不领取');
    // 重启后的新决定（重新审视）发一次并落结果
    const re = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-reg-b', business: parts }), '只登记');
    assert.equal(re.ok, true); assert.equal(re.outcome, 'delivered'); assert.equal(bridge.n(), 1, '重新审视后只发一次');
    const again = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-reg-c', business: parts }), '只登记');
    assert.equal(again.outcome, 'delivered'); assert.equal(bridge.n(), 1, '再次重放不增加调用'); assertKnown(readEvents(file));
  }
  // (c) 领取后中断：attempt 无结果 → unknown；重复恢复零调用；迟到可信回执补一次。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|claim' });
    const c = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, turnId: 't-f2' });
    assert.equal(c.ok, true); assert.equal(c.epoch, 1); assert.equal(bridge.n(), 0, '领取本身不外发');
    for (let i = 0; i < 3; i += 1) { const r = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, reexamine: true }); assert.equal(r.ok, false); assert.equal(r.why, 'already-unknown'); }
    assert.equal(bridge.n(), 0, '无结果 attempt 重复恢复不调用');
    const rep = deliveryRecoveryReport(readEvents(file)); assert.equal(rep.roots[0].segments[0].outcome, 'delivery_unknown'); assert.equal(rep.sends, 0);
    const late = recordLateReceipt({ file, toolUseId: c.segmentBase, status: 'sent', attemptId: c.attemptId, epoch: 1, evidence: 'bridge-receipt-c', now: NOW });
    assert.equal(late.ok, true); assert.equal(late.appended, 1); assert.equal(late.type, 'delivery-result');
    const done = claimDelivery({ file, ...parts, text: '领取后中断', now: NOW, reexamine: true }); assert.equal(done.why, 'already-done'); assert.equal(done.outcome, 'delivered');
    assert.equal(bridge.n(), 0, '迟到校正不是补发'); assertKnown(readEvents(file));
  }
  // (d) 桥受理未回执：留 unknown（不等于已读）；重放不重发；迟到回执只补正一次、重复无效果。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ ok: true }]);
    const parts = BIZ({ inboundKey: 'qq|999|accepted' });
    const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-acc-1', business: parts }), '桥受理未回执');
    assert.equal(r.ok, true); assert.equal(r.outcome, 'delivery_unknown'); assert.equal(bridge.n(), 1, '桥受理但无回执按未知');
    const evs = readEvents(file); assert.equal(pairDeliveries(evs).find((p) => p.status === 'unknown') !== undefined, true);
    const r2 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-acc-2', business: parts }), '桥受理未回执');
    assert.equal(r2.outcome, 'delivery_unknown'); assert.equal(bridge.n(), 1, '重启换工具 id 也不重发');
    const base = deliveryRootIdOf(parts);
    const f1 = recordLateReceipt({ file, toolUseId: base, status: 'sent', attemptId: base + ':attempt', epoch: 1, evidence: 'rcpt-1', now: NOW });
    assert.equal(f1.ok, true); assert.equal(f1.appended, 1); assert.equal(f1.type, 'delivery-corrected');
    const dup = recordLateReceipt({ file, toolUseId: base, status: 'sent', attemptId: base + ':attempt', epoch: 1, evidence: 'rcpt-1', now: NOW });
    assert.equal(dup.ok, true); assert.equal(dup.duplicate, true); assert.equal(dup.appended, 0, '重复回执无效果');
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-corrected').length, 1);
    const r3 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-acc-3', business: parts }), '桥受理未回执');
    assert.equal(r3.outcome, 'delivered'); assert.equal(bridge.n(), 1); assertKnown(readEvents(file));
  }
  // (e) 明确拒绝：记 failed，不自动重试。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'failed', retcode: 1200 }]);
    const parts = BIZ({ inboundKey: 'qq|999|reject' });
    const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-rej-1', business: parts }), '明确拒绝');
    assert.equal(r.ok, true); assert.equal(r.outcome, 'blocked_by_platform'); assert.equal(bridge.n(), 1);
    const evs = readEvents(file); assert.equal(pairDeliveries(evs).find((p) => p.status === 'failed' && p.outcome === 'blocked_by_platform') !== undefined, true);
    const r2 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-rej-2', business: parts }), '明确拒绝');
    assert.equal(r2.outcome, 'blocked_by_platform'); assert.equal(bridge.n(), 1, '明确拒绝不自动重试');
    assertKnown(readEvents(file));
  }
  // (f) 结果写失败点：桥已发但结果没写进去 → 账本留 unknown；恢复不重发；迟到回执补一次。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'sent' }]);
    const parts = BIZ({ inboundKey: 'qq|999|resultfail' });
    const c = claimDelivery({ file, ...parts, text: '结果写失败', now: NOW, turnId: 't-f2' });
    assert.equal(c.ok, true);
    const sent = await bridge.send({ audience: TARGET, text: '结果写失败' }); assert.equal(sent.status, 'sent'); assert.equal(bridge.n(), 1);
    chmodSync(file, 0o444);
    try {
      const fin = finishDelivery({ file, claim: c, status: 'sent', now: NOW });
      assert.equal(fin.ok, false); assert.equal(fin.why, 'record-failed', '结果写失败');
    } finally { try { chmodSync(file, 0o644); } catch { /* ignore */ } }
    assert.equal(readEvents(file).filter((e) => e.id === c.resultId).length, 0, '结果未落账');
    for (let i = 0; i < 2; i += 1) { const r = claimDelivery({ file, ...parts, text: '结果写失败', now: NOW, reexamine: true }); assert.equal(r.why, 'already-unknown'); }
    assert.equal(bridge.n(), 1, '结果写失败后恢复不重发');
    const late = recordLateReceipt({ file, toolUseId: c.segmentBase, status: 'sent', attemptId: c.attemptId, epoch: 1, evidence: 'rcpt-rf', now: NOW });
    assert.equal(late.ok, true); assert.equal(late.appended, 1);
    const done = claimDelivery({ file, ...parts, text: '结果写失败', now: NOW, reexamine: true }); assert.equal(done.why, 'already-done'); assert.equal(done.outcome, 'delivered'); assert.equal(bridge.n(), 1);
    assertKnown(readEvents(file));
  }
  // (g) 首段成功、次段未知、末段未试：调用数 1/1/0；重复恢复不增加；不补发。
  {
    const dir = tmp(t), file = fileOf(dir);
    const parts = BIZ({ inboundKey: 'qq|999|seg3', segments: ['第一段', '第二段', '第三段'] });
    const b1 = makeBridge([{ status: 'sent' }]);
    const r1 = await toolSay(toolDeps(file, b1, { toolUseId: 'tu-seg-1', business: parts }), '第一段');
    assert.equal(r1.outcome, 'delivered'); assert.equal(b1.n(), 1);
    const b2 = makeBridge([{ ok: true }]);
    const r2 = await toolSay(toolDeps(file, b2, { toolUseId: 'tu-seg-2', business: parts }), '第二段');
    assert.equal(r2.outcome, 'delivery_unknown'); assert.equal(b2.n(), 1);
    for (let i = 0; i < 3; i += 1) {
      const r3 = await toolSay(toolDeps(file, makeBridge(), { toolUseId: 'tu-seg-3-' + i, business: parts }), '第三段');
      assert.equal(r3.ok, true); assert.equal(r3.outcome, 'delivery_unknown');
    }
    const evs = readEvents(file);
    assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 2, '末段未试不领取');
    const st = deliveryRootStateOf(evs, deliveryRootIdOf(parts));
    assert.deepEqual(st.segments.map((s) => s.outcome), ['delivered', 'delivery_unknown', null], '逐段保留、未试段冻结');
    const root = evs.find((e) => e.id === deliveryRootIdOf(parts) + ':intent');
    assert.deepEqual(root.refs, [deliveryRootIdOf(parts) + ':s1', deliveryRootIdOf(parts) + ':s2', deliveryRootIdOf(parts) + ':s3'], '不整条重排');
    const rep = deliveryRecoveryReport(evs); assert.deepEqual(rep.roots[0].segments.map((s) => s.outcome), ['delivered', 'delivery_unknown', null]); assert.equal(rep.sends, 0);
    // 迟到补正第二段后，末段仍不得因此被自动补发
    const late = recordLateReceipt({ file, toolUseId: deliveryRootIdOf(parts) + ':s2', status: 'sent', attemptId: deliveryRootIdOf(parts) + ':s2:attempt', epoch: 1, evidence: 'rcpt-seg2', now: NOW });
    assert.equal(late.ok, true); assert.equal(late.appended, 1);
    const after = await toolSay(toolDeps(file, makeBridge(), { toolUseId: 'tu-seg-3-late', business: parts }), '第三段');
    assert.equal(after.ok, true); assert.equal(after.outcome, 'delivery_unknown'); assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 2, '迟到不补发未试段');
    assertKnown(readEvents(file));
  }
});

test('F2-AC2 取消与迟到：attempt 前终止/之后只阻断余段/只修一次/冲突待核/旧 epoch 不更新/不复活旧承诺', async (t) => {
  // (a) attempt 前取消：终止，零调用零登记；重复取消无效果。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|cancel0' });
    const base = deliveryRootIdOf(parts);
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).ok, true);
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).duplicate, true);
    const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-cancel-0', business: parts }), '取消前不该发');
    assert.equal(r.ok, false); assert.equal(r.why, 'cancelled'); assert.equal(bridge.n(), 0);
    const evs = readEvents(file); assert.equal(evs.filter((e) => e.type === 'speech-intent').length, 0, '取消在登记前终止'); assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 0);
    assert.equal(evs.length, 1, '重复取消只留一条取消标记'); assertKnown(evs);
  }
  // (a2) 先登记根、attempt 前取消 → 不领取。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|cancel0b' });
    const reg = claimDelivery({ file, ...parts, text: '登记后取消', now: NOW, registerOnly: true });
    assert.equal(reg.ok, true);
    assert.equal(cancelDelivery({ file, rootBase: reg.rootBase, now: NOW }).ok, true);
    for (let i = 0; i < 2; i += 1) { const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-cancel-0b-' + i, business: parts }), '登记后取消'); assert.equal(r.why, 'cancelled'); }
    assert.equal(bridge.n(), 0); assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 0);
  }
  // (b) 首段已成功后取消：只阻断余段。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'sent' }]);
    const parts = BIZ({ inboundKey: 'qq|999|cancel-seg', segments: ['一段', '二段', '三段'] });
    const r1 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-cs-1', business: parts }), '一段');
    assert.equal(r1.outcome, 'delivered'); assert.equal(bridge.n(), 1);
    const base = deliveryRootIdOf(parts); const root = readEvents(file).find((e) => e.id === base + ':intent'); assert.equal(root.id, base + ':intent');
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).ok, true);
    for (let i = 0; i < 2; i += 1) { const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-cs-' + (i + 2), business: parts }), '二段'); assert.equal(r.ok, false); assert.equal(r.why, 'cancelled'); }
    assert.equal(bridge.n(), 1, '取消只阻断余段');
    const evs = readEvents(file); assert.equal(evs.filter((e) => e.type === 'delivery-attempt').length, 1);
    const rep = deliveryRecoveryReport(evs); assert.equal(rep.roots[0].cancelled, true); assert.deepEqual(rep.roots[0].segments.map((s) => s.outcome), ['delivered', null, null]);
  }
  // (c) 取消后迟到成功：只修原记录一次、重复无效果、冲突待核、不补发下一段。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ ok: true }]);
    const parts = BIZ({ inboundKey: 'qq|999|cancel-late', segments: ['原段', '次段'] });
    const rootBase = deliveryRootIdOf(parts);
    const r1 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-cl-1', business: parts }), '原段');
    assert.equal(r1.outcome, 'delivery_unknown'); assert.equal(bridge.n(), 1);
    assert.equal(cancelDelivery({ file, rootBase, now: NOW }).ok, true);
    const late1 = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'sent', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-1', now: NOW });
    assert.equal(late1.ok, true); assert.equal(late1.appended, 1); assert.equal(late1.type, 'delivery-corrected');
    const lateDup = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'sent', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-1', now: NOW });
    assert.equal(lateDup.duplicate, true); assert.equal(lateDup.appended, 0);
    const lateConflict = recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'failed', attemptId: rootBase + ':s1:attempt', epoch: 1, evidence: 'rcpt-cl-2', now: NOW });
    assert.equal(lateConflict.ok, false); assert.equal(lateConflict.why, 'conflict', '矛盾待核');
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-corrected').length, 1, '只修一次');
    // 缺少可信证据 / 尝试号不符 / 缺 attempt 都拒绝
    assert.equal(lateReceiptEvents({ toolUseId: rootBase + ':s1', status: 'sent', events: readEvents(file) }).why, 'untrusted-receipt');
    assert.equal(recordLateReceipt({ file, toolUseId: rootBase + ':s1', status: 'sent', attemptId: 'other:attempt', evidence: 'x', now: NOW }).why, 'attempt-mismatch');
    // 迟到校正不补发下一段
    const next = await toolSay(toolDeps(file, makeBridge(), { toolUseId: 'tu-cl-2', business: parts }), '次段');
    assert.equal(next.why, 'cancelled'); assert.equal(bridge.n(), 1, '取消+迟到都不补发'); assert.equal(readEvents(file).filter((e) => e.type === 'delivery-attempt').length, 1);
    assertKnown(readEvents(file));
  }
  // (c2) attempt 无 result：第一条可信迟到回执写 delivery-result；此后矛盾回执必须 conflict 且不追加 corrected；重复相同无效果。
  {
    const dir = tmp(t), file = fileOf(dir);
    const parts = BIZ({ inboundKey: 'qq|999|late-noresult' });
    const base = deliveryRootIdOf(parts);
    const c = claimDelivery({ file, ...parts, text: '无结果根', now: NOW, turnId: 't-f2' });
    assert.equal(c.ok, true); assert.equal(c.segmentBase, base);
    assert.equal(readEvents(file).filter((e) => e.type === 'delivery-result').length, 0, '领取后无 result');
    const late1 = recordLateReceipt({ file, toolUseId: base, status: 'sent', attemptId: base + ':attempt', epoch: 1, evidence: 'nr-1', now: NOW });
    assert.equal(late1.ok, true); assert.equal(late1.appended, 1); assert.equal(late1.type, 'delivery-result');
    const resEv = readEvents(file).find((e) => e.id === base + ':result');
    assert.equal(Array.isArray(resEv.tags) && resEv.tags.includes('dk:receipt'), true, '迟到写出的 result 带可信回执标记');
    const dup = recordLateReceipt({ file, toolUseId: base, status: 'sent', attemptId: base + ':attempt', epoch: 1, evidence: 'nr-1', now: NOW });
    assert.equal(dup.ok, true); assert.equal(dup.duplicate, true); assert.equal(dup.appended, 0);
    const conflict = recordLateReceipt({ file, toolUseId: base, status: 'failed', attemptId: base + ':attempt', epoch: 1, evidence: 'nr-2', now: NOW });
    assert.equal(conflict.ok, false); assert.equal(conflict.why, 'conflict', '无 result 根首条迟到已用掉唯一补正机会，矛盾待核');
    const evs = readEvents(file);
    assert.equal(evs.filter((e) => e.type === 'delivery-corrected').length, 0, '矛盾不追加 delivery-corrected');
    assert.equal(pairDeliveries(evs).find((p) => p.toolUseId === base).outcome, 'delivered', '原结果保持 delivered，不被翻转');
    assertKnown(evs);
  }
  // (c3) 取消后同序列：无 result → 取消 → 迟到 sent 写 result 一次 → 矛盾 failed 仍 conflict、不追加 corrected、不补发。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|late-cancel-nr', segments: ['原段', '次段'] });
    const base = deliveryRootIdOf(parts);
    const c = claimDelivery({ file, ...parts, text: '原段', now: NOW, turnId: 't-f2' });
    assert.equal(c.ok, true); assert.equal(c.segmentIndex, 1);
    assert.equal(cancelDelivery({ file, rootBase: base, now: NOW }).ok, true);
    const late1 = recordLateReceipt({ file, toolUseId: base + ':s1', status: 'sent', attemptId: base + ':s1:attempt', epoch: 1, evidence: 'cnr-1', now: NOW });
    assert.equal(late1.ok, true); assert.equal(late1.appended, 1); assert.equal(late1.type, 'delivery-result');
    const dup = recordLateReceipt({ file, toolUseId: base + ':s1', status: 'sent', attemptId: base + ':s1:attempt', epoch: 1, evidence: 'cnr-1', now: NOW });
    assert.equal(dup.duplicate, true); assert.equal(dup.appended, 0);
    const conflict = recordLateReceipt({ file, toolUseId: base + ':s1', status: 'failed', attemptId: base + ':s1:attempt', epoch: 1, evidence: 'cnr-2', now: NOW });
    assert.equal(conflict.ok, false); assert.equal(conflict.why, 'conflict');
    const evs = readEvents(file);
    assert.equal(evs.filter((e) => e.type === 'delivery-corrected').length, 0, '取消后矛盾迟到也不追加 corrected');
    assert.equal(pairDeliveries(evs).find((p) => p.toolUseId === base + ':s1').outcome, 'delivered');
    const next = await toolSay(toolDeps(file, makeBridge(), { toolUseId: 'tu-cnr-2', business: parts }), '次段');
    assert.equal(next.why, 'cancelled'); assert.equal(bridge.n(), 0, '取消+迟到不补发');
    assert.equal(''+readEvents(file).filter((e) => e.type === 'delivery-attempt').length, '1');
    assertKnown(readEvents(file));
  }
  // (d) 旧 epoch 不更新当前状态：迟到结果/回执/取消都不落当前 epoch。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge();
    const parts = BIZ({ inboundKey: 'qq|999|epoch' });
    const c1 = claimDelivery({ file, ...parts, text: '旧纪元', now: NOW, turnId: 't-f2' });
    assert.equal(c1.ok, true);
    openLedger({ file }).append(resetEvent());
    const before = readEvents(file).length;
    const fin = finishDelivery({ file, claim: c1, status: 'sent', now: NOW });
    assert.equal(fin.ok, false); assert.equal(fin.why, 'epoch-mismatch');
    const late = recordLateReceipt({ file, toolUseId: c1.segmentBase, status: 'sent', attemptId: c1.attemptId, epoch: 1, evidence: 'old-epoch', now: NOW });
    assert.equal(late.ok, false); assert.equal(late.why, 'epoch-mismatch');
    const late2 = recordLateReceipt({ file, toolUseId: c1.segmentBase, status: 'sent', attemptId: c1.attemptId, evidence: 'old-epoch', now: NOW });
    assert.equal(late2.why, 'epoch-mismatch', '不带 epoch 的旧段 id 也按旧 epoch 拒绝');
    assert.equal(cancelDelivery({ file, rootBase: c1.rootBase, epoch: 1, now: NOW }).why, 'epoch-mismatch');
    assert.equal(readEvents(file).length, before, '旧 epoch 不更新当前状态');
    // 当前 epoch 的新决定独立可达
    const r2 = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-ep-2', business: { ...parts, epoch: undefined } }), '新纪元');
    assert.equal(r2.ok, true); assert.equal(r2.outcome, 'delivered'); assert.equal(bridge.n(), 1);
    const rep = deliveryRecoveryReport(readEvents(file)); assert.equal(rep.roots.some((r) => r.rootBase === c1.rootBase), false, '恢复扫描只算当前 epoch');
  }
  // (e) 取消/迟到成功不复活旧承诺：已放下的承诺仍 dropped，不生成兑现事件。
  {
    const dir = tmp(t), file = fileOf(dir);
    const ledger = openLedger({ file });
    ledger.append({ id: 'in:qq:999:mP', turn_id: 'inbound', type: 'utterance', action: 'say', ts: NOW, body: '晚点回我', refs: [], tags: ['inbound', 'channel:qq', 'account:999', 'msg:mP'], fidelity: 'original', source: { kind: 'other', person_id: 'u1' }, audience: { kind: 'person', id: 'u1' }, inferred: false, taint: null, taint_refs: [] });
    ledger.append({ id: 'p-root-1', turn_id: 't', type: 'utterance', action: 'say', ts: NOW, body: '我晚点回你', refs: ['in:qq:999:mP'], tags: ['promise'], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'person', id: 'u1' }, inferred: false, taint: null, taint_refs: [] });
    ledger.append({ id: 'drop-1', turn_id: 't', type: 'utterance', action: 'say', ts: NOW, body: '算了，不回了', refs: ['p-root-1'], tags: ['promise-dropped'], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'person', id: 'u1' }, inferred: false, taint: null, taint_refs: [] });
    const before = resumeProjection(readEvents(file)).promises.find((p) => p.root === 'p-root-1');
    assert.equal(before.state, 'dropped');
    const parts = BIZ({ inboundKey: 'qq|999|mP', target: { kind: 'person', id: 'u1' } });
    const c = claimDelivery({ file, ...parts, text: '回你', now: NOW, turnId: 't' });
    assert.equal(c.ok, true);
    assert.equal(recordLateReceipt({ file, toolUseId: c.segmentBase, status: 'sent', attemptId: c.attemptId, epoch: 1, evidence: 'rcpt-promise', now: NOW }).ok, true);
    const evs = readEvents(file);
    const after = resumeProjection(evs).promises.find((p) => p.root === 'p-root-1');
    assert.equal(after.state, 'dropped', '迟到成功不复活已取消的承诺');
    assert.equal(evs.some((e) => Array.isArray(e.tags) && e.tags.includes('promise-fulfilled')), false, '模拟成功不兑现真实承诺');
    assertKnown(evs);
  }
});

test('F2-AC3 未知撤出旧 retry 与启动补发；明确拒绝不自动重试；部分成功冻结不重排；回放零调用', async (t) => {
  // (a) QQ 自动回复：桥受理无回执 → unknown；不排旧 retry；重启不补发；新意图仍可达。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'unknown' }, { status: 'sent' }]);
    const a = makeAuto(file, bridge);
    const out = await autoTurn(a, rec('m1'), '未知回复');
    assert.equal(out.ok, false); assert.equal(out.why, 'unknown'); assert.equal(bridge.n(), 1);
    assert.equal([...a.timers.values()].some((tm) => tm.ms > 0 && tm.ms !== 2500 && tm.ms !== 500), false, '不安排旧 retry 退避');
    a.runTimers(); a.runTimers(); assert.equal(bridge.n(), 1, '旧定时器不再调用');
    assert.equal(readEvents(file).some((e) => e.type === 'delivery-result' && e.body === 'outcome:delivery_unknown'), true);
    // 重启（重新创建 waker 并读回持久 pending）：应无待补发内容，flush 不调用
    const b = makeAuto(file, bridge, { savedRef: a.savedRef });
    b.runTimers(); await b.waker.flush(); assert.equal(bridge.n(), 1, '重启启动补发不增加调用');
    // 新入站新意图同文仍可发送
    const fresh = makeBridge([{ status: 'sent' }]);
    const c = makeAuto(file, fresh);
    const okOut = await autoTurn(c, rec('m2'), '新意图');
    assert.equal(okOut.ok, true); assert.equal(fresh.n(), 1, '未知不堵死新意图');
    assertKnown(readEvents(file));
  }
  // (b) 明确拒绝：failed；不排旧 retry、重启不补发。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'failed', retcode: 1200 }]);
    const a = makeAuto(file, bridge);
    const out = await autoTurn(a, rec('m1'), '被拒回复');
    assert.equal(out.ok, false); assert.equal(bridge.n(), 1);
    a.runTimers(); a.runTimers(); assert.equal(bridge.n(), 1, '明确拒绝不自动重试');
    const b = makeAuto(file, bridge, { savedRef: a.savedRef }); b.runTimers(); await b.waker.flush();
    assert.equal(bridge.n(), 1, '明确拒绝重启不补发');
    assert.equal(pairDeliveries(readEvents(file)).some((p) => p.status === 'failed'), true);
  }
  // (c) 部分成功（次段明确失败）→ 未试段冻结，不重排整条；重放/新工具 id 均零调用。
  {
    const dir = tmp(t), file = fileOf(dir);
    const parts = BIZ({ inboundKey: 'qq|999|partial', segments: ['甲', '乙', '丙'] });
    const b1 = makeBridge([{ status: 'sent' }]);
    assert.equal((await toolSay(toolDeps(file, b1, { toolUseId: 'tu-p-1', business: parts }), '甲')).outcome, 'delivered');
    const b2 = makeBridge([{ status: 'failed', retcode: 1200 }]);
    assert.equal((await toolSay(toolDeps(file, b2, { toolUseId: 'tu-p-2', business: parts }), '乙')).outcome, 'blocked_by_platform');
    const b3 = makeBridge();
    for (let i = 0; i < 3; i += 1) { const r = await toolSay(toolDeps(file, b3, { toolUseId: 'tu-p-3-' + i, business: parts }), '丙'); assert.equal(r.outcome, 'delivery_unknown'); }
    assert.equal(b1.n() + b2.n() + b3.n(), 2, '首段成功次段失败末段未试：只调用 1+1+0');
    const evs = readEvents(file); const base = deliveryRootIdOf(parts);
    const st = deliveryRootStateOf(evs, base);
    assert.deepEqual(st.segments.map((s) => s.outcome), ['delivered', 'blocked_by_platform', null]);
    const root = evs.find((e) => e.id === base + ':intent'); assert.deepEqual(root.refs, [base + ':s1', base + ':s2', base + ':s3']);
    assert.deepEqual(evs.filter((e) => e.type === 'delivery-attempt').map((e) => e.id), [base + ':s1:attempt', base + ':s2:attempt'], '不重排整条');
    // 历史回放/恢复扫描：只算状态，新增调用零
    const before = JSON.stringify(readEvents(file));
    const rA = deliveryRecoveryReport(readEvents(file)), rB = deliveryRecoveryReport(readEvents(file));
    assert.deepEqual(rA, rB); assert.equal(rA.sends, 0); assert.equal(JSON.stringify(readEvents(file)), before, '扫描不改账');
    const b4 = makeBridge();
    for (let i = 0; i < 2; i += 1) { const r = await toolSay(toolDeps(file, b4, { toolUseId: 'tu-p-replay-' + i, business: parts }), '甲'); assert.equal(r.ok, true); assert.equal(r.outcome, 'delivery_unknown'); }
    assert.equal(b4.n(), 0, '历史回放新增调用恒零');
  }
  // (d) 自动回复：历史入站重放不再产生调用；未知段重放不增加。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'sent' }]);
    const a = makeAuto(file, bridge);
    assert.equal((await autoTurn(a, rec('m9'), '重放用')).ok, true); assert.equal(bridge.n(), 1);
    const before = JSON.stringify(readEvents(file));
    for (let i = 0; i < 2; i += 1) { const r = await autoTurn(a, rec('m9'), '重放用'); assert.equal(r.ok, false); }
    assert.equal(bridge.n(), 1, '历史回放新增调用恒零'); assert.equal(JSON.stringify(readEvents(file)), before);
  }
});

test('F2-AC4 隔离与共享效果检查：接回/主动选择同闸；模拟成功不写记忆不供 P5；生产仍唯一 hostSend；无新增字段', async (t) => {
  // (a) 回复 / 接回 / 主动选择 共用 claimDelivery：停止、撤权、取消、旧 epoch 同样在效果前零调用。
  {
    const purposes = ['reply', deliveryPurposeForResume('promise-root-1'), 'proactive:choice-1'];
    for (let i = 0; i < purposes.length; i += 1) {
      const dir = tmp(t), file = fileOf(dir);
      const purpose = purposes[i], key = 'qq|999|purpose-' + i;
      const parts = BIZ({ inboundKey: key, purpose });
      // 停止（lifecycle 栅栏）
      setLifecycleWriteFence(file, true);
      try { const rs = await toolSay(toolDeps(file, makeBridge(), { toolUseId: 'tu-stop-' + i, business: parts }), '停止'); assert.equal(rs.ok, false); assert.equal(rs.why, 'stopped'); }
      finally { setLifecycleWriteFence(file, false); }
      assert.equal(readEvents(file).length, 0, '停止零登记零调用');
      // 撤权/停止回调（锁内复验）
      const br0 = makeBridge();
      const rr = await toolSay(toolDeps(file, br0, { toolUseId: 'tu-rev-' + i, business: { ...parts, isStopped: () => true } }), '撤权');
      assert.equal(rr.ok, false); assert.equal(rr.why, 'stopped'); assert.equal(br0.n(), 0); assert.equal(readEvents(file).length, 0);
      // 正常只发一次，且根按用途独立
      const br = makeBridge();
      const ok = await toolSay(toolDeps(file, br, { toolUseId: 'tu-ok-' + i, business: parts }), '正常');
      assert.equal(ok.ok, true); assert.equal(ok.outcome, 'delivered'); assert.equal(br.n(), 1);
      assert.equal(readEvents(file).some((e) => e.id === deliveryRootIdOf(parts) + ':intent'), true);
      // 取消后同键再执行零调用
      assert.equal(cancelDelivery({ file, rootBase: deliveryRootIdOf(parts), now: NOW }).ok, true);
      const br2 = makeBridge();
      const rc = await toolSay(toolDeps(file, br2, { toolUseId: 'tu-cancel-' + i, business: parts }), '正常');
      assert.equal(rc.ok, true); assert.equal(rc.outcome, 'delivered', '已完成的段结果仍可读'); assert.equal(br2.n(), 0, '取消后同键再执行零调用');
    }
    assert.notEqual(deliveryRootIdOf(BIZ({ purpose: deliveryPurposeForResume('promise-root-1') })), deliveryRootIdOf(BIZ({ purpose: 'proactive:choice-1' })));
  }
  // (a2) QQ 自动回复同样在领取锁内复验停止/撤权：被拒零调用零登记，不排旧 retry。
  {
    const dir = tmp(t), file = fileOf(dir);
    const br = makeBridge();
    const a = makeAuto(file, br, { recOpts: { isStopped: () => true } });
    const out = await autoTurn(a, rec('m1'), '撤权不回复');
    assert.equal(out.ok, false); assert.equal(out.why, 'stopped'); assert.equal(br.n(), 0); assert.equal(readEvents(file).length, 0);
    a.runTimers(); a.runTimers(); assert.equal(br.n(), 0);
  }
  // (b) 模拟成功只写投递事件：不写真实记忆/承诺/成长经历，字段与事件类型不越界。
  {
    const dir = tmp(t), file = fileOf(dir), bridge = makeBridge([{ status: 'sent' }]);
    const r = await toolSay(toolDeps(file, bridge, { toolUseId: 'tu-iso-1', business: BIZ({ inboundKey: 'qq|999|iso' }) }), '模拟成功');
    assert.equal(r.outcome, 'delivered');
    const evs = readEvents(file);
    for (const e of evs) assert.equal(DELIVERY_ONLY_TYPES.has(e.type), true, '只写投递事件：' + e.type);
    assert.equal(resumeProjection(evs).promises.length, 0, '不生成/不兑现承诺');
    for (const e of evs) for (const tg of Array.isArray(e.tags) ? e.tags : []) assert.equal(['promise', 'milestone', 'self-statement', 'impression'].includes(tg), false, '不带成长/记忆标签：' + tg);
    assertKnown(evs);
  }
  // (c) 生产接线仍唯一 hostSend（qqwake 的 send 依赖由插件接到 hostSend；无第二外发通道）。
  {
    const pluginSrc = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
    assert.equal(pluginSrc.includes('send: async (payload) => hostSend(qqState, runtimeConfig, payload)'), true, '自动回复仍经 hostSend');
    const qqSrc = readFileSync(new URL('../../src/qqwake.js', import.meta.url), 'utf8');
    assert.equal(qqSrc.includes('await d.send('), true, 'qqwake 只经注入的 send 发送');
  }
});
