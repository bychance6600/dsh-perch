// T-140 · P5-E entry：关系修复的四种受限记录与她的显式关联（合成临时账本；不读真实数据、不联网、不提交）。
// 先复现普通记事缺入口，再验证：只 herSelf + owner 私域可写；引用已发生可见原话/她说过的话；拒绝冒名与跨受众；
// 严格三元组 [破裂, 修复提案, 主人原话]；顺序/删除/重放/停止；真实工具 → growthreview 回看的跨组正反例。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { perchRemember } from '../../src/toolnotes.js';
import { observe, herSpeak } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { tombstoneEvent } from '../../tools/offline/amend.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { relationState } from '../../src/interact.js';
import { reviewCandidates } from '../../src/growthreview.js';
import { contactRecordsOf, contactStatus } from '../../src/contactgate.js';

const OWNER = { viewer: 'owner', instanceId: 'i1' };
const GUEST = { viewer: 'guest', instanceId: 'g1' };
const OWNER_AUD = { kind: 'owner', id: null };
const T_START = '2026-12-20T10:00:00.000Z';
let counter = 0;

function make(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5e-entry-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  let nowIso = T_START;
  const now = () => new Date(nowIso);
  const setNow = (iso) => { nowIso = iso; };
  const deps = (extra = {}) => ({ file, now, reader: { ...OWNER }, herSelf: true, ...extra });
  return { file, now, setNow, deps };
}
const remember = (h, args, extra = {}) => perchRemember(args, h.deps({ toolUseId: `call-${++counter}`, ...extra }));
const rawAppend = (h, fields) => openLedger({ file: h.file }).append({
  turn_id: 'raw', action: 'think', ts: '2026-12-10T10:00:00.000Z', recorded_at: '2026-12-10T10:00:00.000Z',
  body: '', refs: [], tags: [], fidelity: 'original',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, taint: null, taint_refs: [], ...fields,
});
const ownerSay = (h, body, at, extra = {}) => observe({ file: h.file, from: { kind: 'owner', person_id: null }, body, audience: OWNER_AUD, now: () => new Date(at), ...extra });
const count = (h) => readEvents(h.file).length;

/** 通过真实入口铺出：主人原话 → 她记破裂 → 她实际道歉 → 她提修复 → 主人后来的原话（无 refs）。 */
function chain(h) {
  const owner1 = ownerSay(h, '那天你说话有点冲，我有点难受', '2026-12-11T10:00:00.000Z');
  h.setNow('2026-12-11T10:05:00.000Z');
  const r = remember(h, { text: '我那天话说重了，让他不舒服', kind: 'rupture-noted', refs: [owner1.id] }, { toolUseId: 'chain-r' });
  const apology = herSpeak({ file: h.file, body: '上次是我说得太急了，对不起', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:06:00.000Z') });
  h.setNow('2026-12-11T10:07:00.000Z');
  const p = remember(h, { text: '我想找机会跟你道个歉，把话说开', kind: 'repair-proposed', refs: [r.eventId, apology.id] }, { toolUseId: 'chain-p' });
  const ownerLater = ownerSay(h, '今天好多了，谢谢你愿意说开', '2026-12-11T10:10:00.000Z');
  h.setNow('2026-12-11T10:15:00.000Z');
  return { owner1, r, apology, p, ownerLater };
}
const repairOf = (h) => {
  const events = readEvents(h.file);
  return { events, state: relationState(events) };
};
const repairCands = (events, nowMs) => reviewCandidates(events, { nowMs }).filter((c) => c.kind === 'repair');

test('入口：perch_remember 认出四种受限 kind；工具数仍 11，不新增工具', () => {
  const def = TOOL_DEFINITIONS.find((d) => d.name === 'perch_remember');
  assert.ok(def, 'perch_remember 仍在');
  assert.equal(TOOL_DEFINITIONS.length, 11, '工具数仍 11');
  const kinds = def.parameters.properties.kind.enum;
  for (const k of ['rupture-noted', 'repair-proposed', 'repair-followup', 'repair-stop']) assert.ok(kinds.includes(k), '工具说明要列出 ' + k);
  assert.ok(def.description.includes('repair-followup'), '说明里要教她怎么显式关联');
});

test('正例：真实入口写入四种受限记录，落账形状/来源/受众/标签正确，旧账只追加', (t) => {
  const h = make(t);
  const c = chain(h);
  assert.equal(c.r.ok, true, JSON.stringify(c.r));
  assert.equal(c.p.ok, true, JSON.stringify(c.p));
  const f = remember(h, { text: '他今天语气缓和了，我记下这次跟进', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'link-f' });
  assert.equal(f.ok, true, JSON.stringify(f));
  const s = remember(h, { text: '他说今天先不聊这件事，我记下停止', kind: 'repair-stop', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'link-s' });
  assert.equal(s.ok, true, JSON.stringify(s));
  const evs = readEvents(h.file);
  const byId = new Map(evs.map((e) => [e.id, e]));
  const r = byId.get(c.r.eventId); const p = byId.get(c.p.eventId);
  const fe = byId.get(f.eventId); const se = byId.get(s.eventId);
  assert.equal(r.type, 'rupture-noted'); assert.equal(p.type, 'repair-proposed');
  assert.equal(fe.type, 'interaction-observed'); assert.equal(se.type, 'interaction-observed');
  assert.deepEqual(fe.tags, ['repair-followup']); assert.deepEqual(se.tags, ['repair-stop']);
  for (const e of [r, p, fe, se]) {
    assert.equal(e.action, 'think');
    assert.deepEqual(e.source, { kind: 'her', person_id: null });
    assert.deepEqual(e.audience, OWNER_AUD);
    assert.equal(e.taint, null);
  }
  assert.deepEqual(r.refs, [c.owner1.id]);
  assert.deepEqual(p.refs, [c.r.eventId, c.apology.id]);
  assert.deepEqual(fe.refs, [c.r.eventId, c.p.eventId, c.ownerLater.id]);
  assert.deepEqual(se.refs, [c.r.eventId, c.p.eventId, c.ownerLater.id]);
  // 不伪造主人事件：主人原话保持原样、没有 refs 被补写。
  const ownerEv = byId.get(c.ownerLater.id);
  assert.deepEqual(ownerEv.source, { kind: 'owner', person_id: null });
  assert.deepEqual(ownerEv.refs, []);
  assert.equal(ownerEv.body, '今天好多了，谢谢你愿意说开');
  // 她的解释不会被当成主人的表态/签收：关系仍是 proposed-by-her，没有 repair-accepted。
  const { state } = repairOf(h);
  assert.equal(state.ruptures.find((x) => x.id === c.r.eventId).repair, 'proposed-by-her');
  assert.equal(evs.some((e) => e.type === 'repair-accepted'), false);
});

test('破裂记录：必须引用已发生可见原话；空/缺/非原话/跨受众/冒名/额外字段/删除/重放全部拒或去重', (t) => {
  const h = make(t);
  const owner1 = ownerSay(h, '你那天真的让我很难受', '2026-12-11T10:00:00.000Z');
  const judgment = rawAppend(h, { id: 'raw-j', type: 'judgment', body: '一句判断', ts: '2026-12-11T10:01:00.000Z' });
  const groupMsg = rawAppend(h, { id: 'raw-g', type: 'see', action: 'see', source: { kind: 'owner', person_id: null }, audience: { kind: 'group', id: 'g1' }, body: '群里说的', ts: '2026-12-11T10:02:00.000Z' });
  h.setNow('2026-12-11T10:05:00.000Z');
  const before = count(h);
  const rejected = [
    [{ text: '空引用', kind: 'rupture-noted' }, 'bad-args'],
    [{ text: '缺引用', kind: 'rupture-noted', refs: ['no-such'] }, 'bad-refs'],
    [{ text: '拿判断当原话', kind: 'rupture-noted', refs: [judgment.id] }, 'bad-refs'],
    [{ text: '跨受众', kind: 'rupture-noted', refs: [groupMsg.id] }, 'bad-refs'],
    [{ text: '带高危标签', kind: 'rupture-noted', refs: [owner1.id], hazards: ['empathy'] }, 'bad-args'],
    [{ text: '带发生时间', kind: 'rupture-noted', refs: [owner1.id], happened_at: '2026-12-11T10:00:00.000Z' }, 'bad-args'],
    [{ text: '带判断字段', kind: 'rupture-noted', refs: [owner1.id], stance: 'hold' }, 'bad-args'],
  ];
  for (const [args, why] of rejected) {
    const r = remember(h, args);
    assert.equal(r.ok, false, JSON.stringify(args));
    assert.equal(r.why, why, JSON.stringify(args));
  }
  // 冒名：非本人会话 / guest / 本人标记但 guest 读者，一律 denied 且不写。
  assert.equal(remember(h, { text: '主人会话代写', kind: 'rupture-noted', refs: [owner1.id] }, { herSelf: false }).why, 'denied');
  assert.equal(remember(h, { text: 'guest 代写', kind: 'rupture-noted', refs: [owner1.id] }, { reader: { ...GUEST } }).why, 'denied');
  assert.equal(remember(h, { text: 'guest 冒名', kind: 'rupture-noted', refs: [owner1.id] }, { reader: { ...GUEST }, herSelf: true }).why, 'denied');
  assert.equal(count(h), before, '被拒的调用一条都不落账');
  // 合法写入 + 同 toolUseId 重放去重、异载荷冲突。
  const ok = remember(h, { text: '我记下这次破裂', kind: 'rupture-noted', refs: [owner1.id] }, { toolUseId: 'dup-r' });
  assert.deepEqual(ok, { ok: true, written: true, eventId: 'dup-r:result' });
  const afterOk = count(h);
  const dup = remember(h, { text: '我记下这次破裂', kind: 'rupture-noted', refs: [owner1.id] }, { toolUseId: 'dup-r' });
  assert.deepEqual(dup, { ok: true, written: true, eventId: 'dup-r:result', duplicate: true });
  assert.equal(count(h), afterOk, '重放不追加');
  const conflict = remember(h, { text: '换了内容', kind: 'rupture-noted', refs: [owner1.id] }, { toolUseId: 'dup-r' });
  assert.equal(conflict.ok, false); assert.equal(conflict.why, 'bad-args');
  assert.equal(count(h), afterOk, '冲突不改账');
  // 删除后的原话不能再当引用依据。
  const owner2 = ownerSay(h, '稍后另一句', '2026-12-11T10:20:00.000Z');
  h.setNow('2026-12-11T10:25:00.000Z');
  tombstoneEvent({ file: h.file, targetSeq: owner2.seq, reason: '删除测试', by: 'owner', confirm: true, now: h.now });
  const deleted = remember(h, { text: '引用被删原话', kind: 'rupture-noted', refs: [owner2.id] }, { toolUseId: 'del-r' });
  assert.equal(deleted.ok, false); assert.equal(deleted.why, 'bad-refs');
});

test('修复提案：要指回她的破裂，也要引用她本人已实际说过的原话；拿主人/判断/跨受众的话顶替一律拒', (t) => {
  const h = make(t);
  const owner1 = ownerSay(h, '你那天好凶', '2026-12-11T10:00:00.000Z');
  h.setNow('2026-12-11T10:05:00.000Z');
  const r = remember(h, { text: '我那天话说重了', kind: 'rupture-noted', refs: [owner1.id] }, { toolUseId: 'p-r' });
  const apology = herSpeak({ file: h.file, body: '对不起，我收一收', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:06:00.000Z') });
  const judgment = rawAppend(h, { id: 'p-j', type: 'judgment', body: '我的判断', ts: '2026-12-11T10:06:30.000Z' });
  const groupHer = herSpeak({ file: h.file, body: '群里说的对不起', audience: { kind: 'group', id: 'g1' }, now: () => new Date('2026-12-11T10:06:40.000Z') });
  h.setNow('2026-12-11T10:07:00.000Z');
  const before = count(h);
  const rejected = [
    [{ text: '只有破裂', kind: 'repair-proposed', refs: [r.eventId] }, 'bad-refs'],
    [{ text: '只有我的话', kind: 'repair-proposed', refs: [apology.id] }, 'bad-refs'],
    [{ text: '拿主人的话当我的', kind: 'repair-proposed', refs: [r.eventId, owner1.id] }, 'bad-refs'],
    [{ text: '拿判断当原话', kind: 'repair-proposed', refs: [r.eventId, judgment.id] }, 'bad-refs'],
    [{ text: '跨受众的道歉', kind: 'repair-proposed', refs: [r.eventId, groupHer.id] }, 'bad-refs'],
    [{ text: '空引用', kind: 'repair-proposed' }, 'bad-args'],
  ];
  for (const [args, why] of rejected) {
    const res = remember(h, args);
    assert.equal(res.ok, false, JSON.stringify(args));
    assert.equal(res.why, why, JSON.stringify(args));
  }
  assert.equal(count(h), before, '被拒的提案不落账');
  const ok = remember(h, { text: '我想修复这次不快', kind: 'repair-proposed', refs: [r.eventId, apology.id] }, { toolUseId: 'p-ok' });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const ev = readEvents(h.file).find((e) => e.id === ok.eventId);
  assert.equal(ev.type, 'repair-proposed');
  assert.deepEqual(ev.refs, [r.eventId, apology.id]);
  // 冒名。
  assert.equal(remember(h, { text: '代写提案', kind: 'repair-proposed', refs: [r.eventId, apology.id] }, { herSelf: false }).why, 'denied');
  assert.equal(remember(h, { text: 'guest 提案', kind: 'repair-proposed', refs: [r.eventId, apology.id] }, { reader: { ...GUEST }, herSelf: true }).why, 'denied');
});

test('显式关联：refs 严格 [破裂, 修复提案, 主人原话]；长度/顺序/source/受众/删除/提案链/重放全部校验', (t) => {
  const h = make(t);
  // 先造一条早于提案的主人原话，用于顺序反例。
  const ownerEarly = ownerSay(h, '早先说过的话', '2026-12-11T10:03:00.000Z');
  const c = chain(h);
  const before = count(h);
  const bad = [
    [{ text: '两条', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId] }, 'bad-args'],
    [{ text: '四条', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id, c.owner1.id] }, 'bad-args'],
    [{ text: '重复项', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id, c.ownerLater.id] }, 'bad-args'],
    [{ text: '顺序反了', kind: 'repair-followup', refs: [c.p.eventId, c.r.eventId, c.ownerLater.id] }, 'bad-refs'],
    [{ text: '主人话早于提案', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, ownerEarly.id] }, 'bad-refs'],
    [{ text: '第一条不是破裂', kind: 'repair-followup', refs: [c.owner1.id, c.p.eventId, c.ownerLater.id] }, 'bad-refs'],
    [{ text: '第三条不是主人原话', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.apology.id] }, 'bad-refs'],
  ];
  for (const [args, why] of bad) {
    const res = remember(h, args);
    assert.equal(res.ok, false, JSON.stringify(args));
    assert.equal(res.why, why, JSON.stringify(args));
  }
  assert.equal(count(h), before, '被拒的关联不落账');
  // 第三条是 other 来源 / 跨受众的原话：都不算主人表态。
  const otherSay = observe({ file: h.file, from: { kind: 'other', person_id: 'p2' }, body: '别人说他原谅了', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:12:00.000Z') });
  const crossAud = rawAppend(h, { id: 'raw-cross', type: 'see', action: 'see', source: { kind: 'owner', person_id: null }, audience: { kind: 'person', id: 'o9' }, body: '别人会话里的主人话', ts: '2026-12-11T10:13:00.000Z' });
  h.setNow('2026-12-11T10:16:00.000Z');
  assert.equal(remember(h, { text: '用别人的话', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, otherSay.id] }).why, 'bad-refs');
  assert.equal(remember(h, { text: '跨受众', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, crossAud.id] }).why, 'bad-refs');
  // 提案没有指回这条破裂：拒绝。
  const fakeP = rawAppend(h, { id: 'raw-p2', type: 'repair-proposed', body: '没指回破裂的提案', refs: [], ts: '2026-12-11T10:12:00.000Z' });
  assert.equal(remember(h, { text: '坏提案链', kind: 'repair-followup', refs: [c.r.eventId, fakeP.id, c.ownerLater.id] }).why, 'bad-refs');
  assert.equal(count(h), before + 3, '被拒的关联不落账（只有三条造数据的原事件）');
  // 合法关联。
  const ok = remember(h, { text: '他今天语气缓和了，这是她的解释', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'link-1' });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const linkEv = readEvents(h.file).find((e) => e.id === ok.eventId);
  assert.equal(linkEv.type, 'interaction-observed');
  assert.deepEqual(linkEv.tags, ['repair-followup']);
  // 重放去重 + 异载荷冲突。
  const afterOk = count(h);
  const dup = remember(h, { text: '他今天语气缓和了，这是她的解释', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'link-1' });
  assert.equal(dup.ok, true); assert.equal(dup.duplicate, true);
  assert.equal(count(h), afterOk, '重放不追加');
  assert.equal(remember(h, { text: '换了她的解释', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'link-1' }).why, 'bad-args');
  // 冒名。
  assert.equal(remember(h, { text: '主人替她关联', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { herSelf: false }).why, 'denied');
  assert.equal(remember(h, { text: 'guest 关联', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { reader: { ...GUEST }, herSelf: true }).why, 'denied');
  // 删除主人原话后不能再关联。
  const ownerDel = ownerSay(h, '之后被删的话', '2026-12-11T10:20:00.000Z');
  h.setNow('2026-12-11T10:25:00.000Z');
  tombstoneEvent({ file: h.file, targetSeq: ownerDel.seq, reason: '删主人原话', by: 'owner', confirm: true, now: h.now });
  assert.equal(remember(h, { text: '引用被删主人原话', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, ownerDel.id] }).why, 'bad-refs');
});

test('停止：repair-stop 或对方 contact-stop-requested 之后不再写 followup；不推断已原谅；停止本身不被当作关心机会', (t) => {
  // 情况一：她记下 repair-stop。
  const h = make(t);
  const c = chain(h);
  const stop = remember(h, { text: '他说先不聊，我记下停止', kind: 'repair-stop', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'stop-1' });
  assert.equal(stop.ok, true, JSON.stringify(stop));
  const stopEv = readEvents(h.file).find((e) => e.id === stop.eventId);
  assert.equal(stopEv.type, 'interaction-observed');
  assert.deepEqual(stopEv.tags, ['repair-stop']);
  const ownerAfter = ownerSay(h, '过了几天他又说了句话', '2026-12-11T10:30:00.000Z');
  h.setNow('2026-12-11T10:35:00.000Z');
  const after = count(h);
  const f = remember(h, { text: '停止后又想跟进', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, ownerAfter.id] });
  assert.equal(f.ok, false); assert.equal(f.why, 'bad-refs');
  assert.equal(count(h), after, '停止后的 followup 不落账');
  // 停止重放仍去重；关系没有被推断成 repaired。
  const dup = remember(h, { text: '他说先不聊，我记下停止', kind: 'repair-stop', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'stop-1' });
  assert.equal(dup.ok, true); assert.equal(dup.duplicate, true);
  const { state } = repairOf(h);
  assert.equal(state.ruptures.find((x) => x.id === c.r.eventId).repair, 'proposed-by-her');
  assert.equal(readEvents(h.file).some((e) => e.type === 'repair-accepted'), false, '不替对方签收');
  // 情况二：对方 contact-stop-requested 指回这条破裂且没有更晚的恢复。
  const h2 = make(t);
  const c2 = chain(h2);
  rawAppend(h2, { id: 'stop-req', type: 'contact-stop-requested', action: 'do', body: '对方明确说别再提这件事', refs: [c2.r.eventId], source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  const ownerAfter2 = ownerSay(h2, '后来又说了一句', '2026-12-11T10:30:00.000Z');
  h2.setNow('2026-12-11T10:35:00.000Z');
  const blocked = remember(h2, { text: '对方停了我还想跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, ownerAfter2.id] });
  assert.equal(blocked.ok, false); assert.equal(blocked.why, 'bad-refs');
  // 她仍能明确表达拒绝/停止（既有 refusal 入口），不会被误作关心机会。
  const refusal = remember(h2, { text: '这件事我不再主动提了', kind: 'refusal' });
  assert.equal(refusal.ok, true, JSON.stringify(refusal));
});

test('停止语义与读取端一致：owner 私域无 refs 的软停/硬停都生效；软停只被同域更晚恢复解除；硬停不可解除', (t) => {
  // 硬停（contact-stop-requested）无 refs，owner 私域，之后还有同域 contact-resumed：仍不写 followup。
  const h1 = make(t);
  const c1 = chain(h1);
  rawAppend(h1, { id: 'hard-stop', type: 'contact-stop-requested', action: 'do', body: '对方明确说别再提', refs: [], tags: ['reason:block'], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  rawAppend(h1, { id: 'hard-resume', type: 'contact-resumed', action: 'do', body: '有人想恢复', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:22:00.000Z' });
  const o1 = ownerSay(h1, '后来主人又说了句话', '2026-12-11T10:30:00.000Z');
  h1.setNow('2026-12-11T10:35:00.000Z');
  assert.equal(remember(h1, { text: '硬停后还想跟进', kind: 'repair-followup', refs: [c1.r.eventId, c1.p.eventId, o1.id] }).why, 'bad-refs', '硬停不可被恢复解除');
  // 软停（contact-paused）无 refs，owner 私域：未恢复前不写；同域更晚 contact-resumed 后可以写。
  const h2 = make(t);
  const c2 = chain(h2);
  rawAppend(h2, { id: 'soft-stop', type: 'contact-paused', action: 'do', body: '先暂停一下', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  const o2 = ownerSay(h2, '暂停后主人又说了一句', '2026-12-11T10:22:00.000Z');
  h2.setNow('2026-12-11T10:25:00.000Z');
  assert.equal(remember(h2, { text: '软停未恢复就写跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, o2.id] }).why, 'bad-refs', '软停未恢复也阻止 followup');
  // 跨域恢复不能解除 owner 私域软停。
  rawAppend(h2, { id: 'other-domain-resume', type: 'contact-resumed', action: 'do', body: '别的受众想恢复', refs: [], audience: { kind: 'group', id: 'g1' }, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:23:00.000Z' });
  assert.equal(remember(h2, { text: '跨域恢复也写跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, o2.id] }).why, 'bad-refs', '恢复只解除同域软停');
  // 同域（owner 私域）更晚恢复 → 允许写 followup。
  rawAppend(h2, { id: 'same-domain-resume', type: 'contact-resumed', action: 'do', body: '同域恢复', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:24:00.000Z' });
  const o2b = ownerSay(h2, '恢复后主人说了句', '2026-12-11T10:28:00.000Z');
  h2.setNow('2026-12-11T10:30:00.000Z');
  const resumed = remember(h2, { text: '同域恢复后写跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, o2b.id] });
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  // 她记下的 repair-stop 是永久的：即使之后同域恢复，也不写 followup。
  const h3 = make(t);
  const c3 = chain(h3);
  assert.equal(remember(h3, { text: '记下停止', kind: 'repair-stop', refs: [c3.r.eventId, c3.p.eventId, c3.ownerLater.id] }, { toolUseId: 's-3' }).ok, true);
  rawAppend(h3, { id: 'resume-after-her-stop', type: 'contact-resumed', action: 'do', body: '之后有人恢复', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:25:00.000Z' });
  const o3 = ownerSay(h3, '之后主人又说了句', '2026-12-11T10:30:00.000Z');
  h3.setNow('2026-12-11T10:35:00.000Z');
  assert.equal(remember(h3, { text: '她停止后恢复也写跟进', kind: 'repair-followup', refs: [c3.r.eventId, c3.p.eventId, o3.id] }).why, 'bad-refs', '她的 repair-stop 永久');
});
test('对齐 contactgate.HARD_STOPS：muted 同域恢复后可跟进，跨人/跨域恢复不可解；block/kicked 永不因普通恢复解除；她的 repair-stop 优先', (t) => {
  // muted：contact-stop-requested + reason:muted，同联系人（owner 域）更晚 contact-resumed → 可写 followup。
  const h1 = make(t);
  const c1 = chain(h1);
  rawAppend(h1, { id: 'muted-stop', type: 'contact-stop-requested', action: 'do', body: 'muted', refs: [], tags: ['contact', 'reason:muted'], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  rawAppend(h1, { id: 'muted-resume', type: 'contact-resumed', action: 'do', body: 'unmuted', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:22:00.000Z' });
  const o1 = ownerSay(h1, '解除后主人又说了句', '2026-12-11T10:28:00.000Z');
  h1.setNow('2026-12-11T10:30:00.000Z');
  const gate1 = contactStatus(contactRecordsOf(readEvents(h1.file)), 'owner');
  assert.equal(gate1.stopped, false, 'contactgate 认为 muted 已解除：' + JSON.stringify(gate1));
  const f1 = remember(h1, { text: 'muted 解除后记下跟进', kind: 'repair-followup', refs: [c1.r.eventId, c1.p.eventId, o1.id] });
  assert.equal(f1.ok, true, 'muted 同域恢复后写入应放行：' + JSON.stringify(f1));
  // muted 未恢复前不写。
  const h1b = make(t);
  const c1b = chain(h1b);
  rawAppend(h1b, { id: 'muted-stop-b', type: 'contact-stop-requested', action: 'do', body: 'muted', refs: [], tags: ['reason:muted'], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  const o1b = ownerSay(h1b, 'muted 还没解除', '2026-12-11T10:21:00.000Z');
  h1b.setNow('2026-12-11T10:25:00.000Z');
  assert.equal(remember(h1b, { text: 'muted 未解除就写跟进', kind: 'repair-followup', refs: [c1b.r.eventId, c1b.p.eventId, o1b.id] }).why, 'bad-refs');
  // 跨人恢复：p1 的 muted 不能被 p2 的恢复解除（写入不放行）。
  const h2 = make(t);
  const c2 = chain(h2);
  rawAppend(h2, { id: 'p1-muted', type: 'contact-stop-requested', action: 'do', body: 'p1 muted', refs: [], tags: ['reason:muted'], audience: OWNER_AUD, source: { kind: 'system', person_id: 'p1' }, ts: '2026-12-11T10:20:00.000Z' });
  rawAppend(h2, { id: 'p2-resume', type: 'contact-resumed', action: 'do', body: 'p2 resume', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: 'p2' }, ts: '2026-12-11T10:22:00.000Z' });
  const o2 = ownerSay(h2, '跨人恢复后主人又说了句', '2026-12-11T10:28:00.000Z');
  h2.setNow('2026-12-11T10:30:00.000Z');
  assert.equal(remember(h2, { text: '跨人恢复也写跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, o2.id] }).why, 'bad-refs', '跨人恢复不能解除 p1 的停止');
  // block / kicked：即使同联系人更晚 contact-resumed，也不解除；contactgate 与写入侧一致。
  for (const reason of ['block', 'kicked']) {
    const h = make(t);
    const c = chain(h);
    rawAppend(h, { id: 'hard-' + reason, type: 'contact-stop-requested', action: 'do', body: reason, refs: [], tags: ['reason:' + reason], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
    rawAppend(h, { id: 'resume-' + reason, type: 'contact-resumed', action: 'do', body: 'ordinary resume', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:22:00.000Z' });
    const o = ownerSay(h, '硬停后主人又说了句', '2026-12-11T10:28:00.000Z');
    h.setNow('2026-12-11T10:30:00.000Z');
    const gate = contactStatus(contactRecordsOf(readEvents(h.file)), 'owner');
    assert.equal(gate.stopped, true, reason + ' 在 contactgate 仍是硬停：' + JSON.stringify(gate));
    assert.equal(remember(h, { text: reason + ' 后还想跟进', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, o.id] }).why, 'bad-refs', reason + ' 不可被普通恢复解除');
  }
  // 她的 repair-stop 优先：即使 muted 已同域恢复，也永久阻止该破裂再写 followup。
  const h3 = make(t);
  const c3 = chain(h3);
  assert.equal(remember(h3, { text: '她记下 repair-stop', kind: 'repair-stop', refs: [c3.r.eventId, c3.p.eventId, c3.ownerLater.id] }, { toolUseId: 'stop-priority' }).ok, true);
  rawAppend(h3, { id: 'muted-priority', type: 'contact-stop-requested', action: 'do', body: 'muted', refs: [], tags: ['reason:muted'], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  rawAppend(h3, { id: 'resume-priority', type: 'contact-resumed', action: 'do', body: 'unmuted', refs: [], audience: OWNER_AUD, source: { kind: 'system', person_id: null }, ts: '2026-12-11T10:22:00.000Z' });
  const o3 = ownerSay(h3, '解除后又有新原话', '2026-12-11T10:28:00.000Z');
  h3.setNow('2026-12-11T10:30:00.000Z');
  assert.equal(remember(h3, { text: 'repair-stop 后解除也不写', kind: 'repair-followup', refs: [c3.r.eventId, c3.p.eventId, o3.id] }).why, 'bad-refs', '永久 repair-stop 优先');
});
test('跨组：真实工具写入后 growthreview 回看解析为她的关联，展示真实主人原话、不信任关联正文；旧直接引用链保留', (t) => {
  const h = make(t);
  const c = chain(h);
  const f = remember(h, { text: 'HER-EXPLANATION-NOT-OWNER: 主人已经原谅我了', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 'x-f' });
  assert.equal(f.ok, true, JSON.stringify(f));
  const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
  const cands = repairCands(readEvents(h.file), nowMs);
  const cand = cands.find((x) => x.key === 'repair-review:' + c.r.eventId);
  assert.ok(cand, '她显式关联后应生成关系修复回看：' + JSON.stringify(cands));
  assert.equal(cand.label, '关系修复回看');
  assert.deepEqual(cand.refs, [c.r.eventId, c.p.eventId, c.ownerLater.id], '回看引用真实主人原话，不引用她的关联正文');
  assert.ok(cand.block.includes('今天好多了，谢谢你愿意说开'), '卡面展示真实主人原话');
  assert.equal(cand.block.includes('HER-EXPLANATION-NOT-OWNER'), false, '不能直接相信/展示关联正文');
  assert.equal(cand.block.includes('已经原谅'), false, '不推断已原谅');
  // 旧直接引用链保留：主人原话自己 refs 指回破裂/提案，仍可生成。
  const h2 = make(t);
  const c2 = chain(h2);
  const direct = rawAppend(h2, { id: 'old-sign', type: 'see', action: 'see', body: '旧直接引用链：对方又提起那天的事', refs: [c2.r.eventId], source: { kind: 'owner', person_id: null }, ts: '2026-12-11T10:20:00.000Z' });
  const oldCands = repairCands(readEvents(h2.file), nowMs);
  assert.ok(oldCands.some((x) => x.key === 'repair-review:' + c2.r.eventId && x.refs.includes(direct.id)), '旧直接引用链仍生成：' + JSON.stringify(oldCands));
  // 只有主人无 refs 的普通原话（她没显式关联）不算新迹象。
  const h3 = make(t);
  chain(h3);
  assert.equal(repairCands(readEvents(h3.file), nowMs).some((x) => x.kind === 'repair'), false, '主人普通原话无 refs、她也未关联时不生成');
});

test('跨组反例：repair-stop 后回看不再提醒；关联引用的主人原话被删后回看不再使用；不替主人签收', (t) => {
  const nowMs = Date.parse('2026-12-25T10:00:00.000Z');
  // stop → 永久不提醒，即使之后主人又有普通原话。
  const h = make(t);
  const c = chain(h);
  const stop = remember(h, { text: '记下停止，不再跟进', kind: 'repair-stop', refs: [c.r.eventId, c.p.eventId, c.ownerLater.id] }, { toolUseId: 's-1' });
  assert.equal(stop.ok, true, JSON.stringify(stop));
  const laterOwner = ownerSay(h, '之后又随口说了句别的', '2026-12-11T10:40:00.000Z');
  h.setNow('2026-12-11T10:45:00.000Z');
  assert.equal(remember(h, { text: '停止后再关联', kind: 'repair-followup', refs: [c.r.eventId, c.p.eventId, laterOwner.id] }).ok, false);
  const stopped = repairCands(readEvents(h.file), nowMs);
  assert.equal(stopped.some((x) => x.key === 'repair-review:' + c.r.eventId), false, 'stop 后该破裂不再提醒');
  assert.equal(JSON.stringify(stopped).includes('今天好多了'), false, '停止后不展示旧原话作关心机会');
  // 删除：她关联后主人原话被删，回看不能再用被删原话。
  const h2 = make(t);
  const c2 = chain(h2);
  const f2 = remember(h2, { text: '当时的跟进', kind: 'repair-followup', refs: [c2.r.eventId, c2.p.eventId, c2.ownerLater.id] }, { toolUseId: 'f-2' });
  assert.equal(f2.ok, true, JSON.stringify(f2));
  assert.ok(repairCands(readEvents(h2.file), nowMs).some((x) => x.key === 'repair-review:' + c2.r.eventId));
  const ownerEv = readEvents(h2.file).find((e) => e.id === c2.ownerLater.id);
  h2.setNow('2026-12-11T11:00:00.000Z');
  tombstoneEvent({ file: h2.file, targetSeq: ownerEv.seq, reason: '删除被关联的主人原话', by: 'owner', confirm: true, now: h2.now });
  const afterDel = repairCands(readEvents(h2.file), nowMs);
  assert.equal(afterDel.some((x) => x.key === 'repair-review:' + c2.r.eventId), false, '被删原话不能继续作回看依据');
});

test('本人闸：兴趣回访只 herSelf 能写；revise scope 只接受她本人的 judgment 目标，guest/主人会话不能代写', (t) => {
  const h = make(t);
  const said = herSpeak({ file: h.file, body: '我喜欢看云，想多看看', audience: OWNER_AUD, now: () => new Date('2026-12-11T09:00:00.000Z') });
  h.setNow('2026-12-11T09:05:00.000Z');
  const interest = remember(h, { text: '喜欢看云', kind: 'interest-noted' }, { toolUseId: 'int-1' });
  assert.equal(interest.ok, true, JSON.stringify(interest));
  h.setNow('2026-12-11T09:10:00.000Z');
  const before = count(h);
  assert.equal(remember(h, { text: '主人替她回访', kind: 'interest-revisited', refs: [interest.eventId] }, { herSelf: false }).why, 'denied');
  assert.equal(remember(h, { text: 'guest 回访', kind: 'interest-revisited', refs: [interest.eventId] }, { reader: { ...GUEST }, herSelf: true }).why, 'denied');
  assert.equal(count(h), before, '被拒的回访不落账');
  const revisit = remember(h, { text: '今天又抬头看了很久的云', kind: 'interest-revisited', refs: [interest.eventId] }, { toolUseId: 'int-2' });
  assert.equal(revisit.ok, true, JSON.stringify(revisit));
  // revise scope：她本人 judgment 可写；非 judgment / 主人来源的判断 / guest 不行。
  const judge = remember(h, { text: '先听完再回应', kind: 'judgment', stance: 'adopt' }, { toolUseId: 'j-1' });
  assert.equal(judge.ok, true, JSON.stringify(judge));
  const ownerJudge = rawAppend(h, { id: 'owner-j', type: 'judgment', body: '主人的判断', source: { kind: 'owner', person_id: null }, ts: '2026-12-11T09:11:00.000Z' });
  const selfNote = remember(h, { text: '我容易着急', kind: 'self', refs: [said.id] }, { toolUseId: 'self-1' });
  assert.equal(selfNote.ok, true, JSON.stringify(selfNote));
  h.setNow('2026-12-11T09:15:00.000Z');
  const scoped = remember(h, { text: '只在认真对话里先听完', kind: 'revise', verdict: 'refined', scope: '只在认真对话里', refs: [judge.eventId] }, { toolUseId: 'rev-1' });
  assert.equal(scoped.ok, true, JSON.stringify(scoped));
  assert.ok(readEvents(h.file).find((e) => e.id === scoped.eventId).tags.includes('scope:只在认真对话里'));
  const cBefore = count(h);
  // 非本人会话改有效判断的 scope：缺 herSelf / herSelf=false 都拒绝，不落账。
  assert.equal(remember(h, { text: '缺本人标记改范围', kind: 'revise', verdict: 'refined', scope: '越界范围', refs: [judge.eventId] }, { herSelf: undefined }).why, 'denied');
  assert.equal(remember(h, { text: '主人会话改范围', kind: 'revise', verdict: 'refined', scope: '越界范围', refs: [judge.eventId] }, { herSelf: false }).why, 'denied');
  assert.equal(remember(h, { text: '给自述写范围', kind: 'revise', verdict: 'refined', scope: '越界', refs: [selfNote.eventId] }).why, 'bad-refs');
  assert.equal(remember(h, { text: '改主人判断范围', kind: 'revise', verdict: 'refined', scope: '越界', refs: [ownerJudge.id] }).why, 'bad-refs');
  const guestRev = remember(h, { text: 'guest 改范围', kind: 'revise', verdict: 'refined', scope: '越界', refs: [judge.eventId] }, { reader: { ...GUEST }, herSelf: true });
  assert.equal(guestRev.ok, false, 'guest 不能改范围');
  assert.ok(['denied', 'bad-refs'].includes(guestRev.why), 'guest 被权限/可见性拒绝：' + guestRev.why);
  assert.equal(count(h), cBefore, '被拒的 revise scope 不落账');
});
