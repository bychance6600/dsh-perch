// T-142 · X2 AC3 停止联系与安全恢复对照（独立合成；临时账本 + 模拟发送桥；不接真实 QQ、不外发、不读真实数据）。
// 复用产品真实停止入口（适配器 notice → inboundflow.ingestInbound → 账本）与真实发送入口（perchSay / createQqWaker + 模拟桥）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { inbound } from '../../src/qqadapter.js';
import { ingestInbound } from '../../src/inboundflow.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { contactRecordsOf, contactStatus, canContact } from '../../src/contactgate.js';
import { perchSay } from '../../src/toolsay.js';
import { createQqWaker } from '../../src/qqwake.js';
import { observe, herSpeak } from '../../src/capture.js';
import { perchRemember } from '../../src/toolnotes.js';
import { relationState } from '../../src/interact.js';
import { reviewCandidates } from '../../src/growthreview.js';

const SELF = '100000001', OWNER = '900000001', OP = '900000009';
const GROUP = '800000001', GROUP2 = '800000002';
const TIME = 1790000000;
const NOW = '2026-12-20T10:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const GIN = { whitelisted: true, participation: 'balanced', sinceLastGroupMin: 10, groupSentToday: 0, hour: 10, sentThisRound: 0, mentionStrangers: false };
const OWNER_AUD = { kind: 'owner', id: null };
const nRaw = (o = {}) => ({ post_type: 'notice', self_id: SELF, time: TIME, ...o });

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-x2-stop-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
const fileOf = (dir) => join(dir, 'events.jsonl');
function bridge() {
  const calls = [];
  const send = async (payload) => { calls.push(payload); return { ok: true, confirmed: true }; };
  return { calls, send };
}
/** 真实停止入口：QQ 适配器 notice → ingestInbound → 逐条落账；返回产生的账本事件。 */
function noticeToLedger(file, raw) {
  const mapped = inbound(raw);
  assert.equal(mapped.ok, true, '适配器应接受合成 notice');
  const r = ingestInbound({ msg: mapped.event, deps: { accountId: SELF, channel: 'qq', now: NOW } });
  assert.equal(r.action, 'notice');
  for (const e of r.events) openLedger({ file }).append(e);
  return r.events;
}
const muteNotice = (group = GROUP) => nRaw({ notice_type: 'group_ban', group_id: group, user_id: SELF, operator_id: OP, duration: 600 });
const unmuteNotice = (group = GROUP) => nRaw({ notice_type: 'group_ban', group_id: group, user_id: SELF, operator_id: OP, duration: 0 });
const kickNotice = (group = GROUP) => nRaw({ notice_type: 'group_decrease', group_id: group, user_id: '3003', operator_id: OP, sub_type: 'kick_me' });
const contactOf = (file, aud) => contactStatus(contactRecordsOf(currentEpochEvents(readEvents(file))), aud);
/** 与插件工具依赖同口径：contact.records 每次从当前账本重算（模拟重启/重放后的真实读取）。 */
function toolDeps(file, b, extra = {}) {
  return {
    file, indexFile: join(dirname(file), 'idem.jsonl'), accountId: SELF, channel: 'qq', now: () => new Date(NOW_MS),
    send: b.send, speech: { sentThisRound: 0, sinceLastContactMin: 999, hour: 10 },
    groupInput: { ...GIN }, activeConversation: null, ownerId: OWNER,
    contact: { records: contactRecordsOf(currentEpochEvents(readEvents(file))) },
    ...extra,
  };
}
const freshContact = (deps) => ({ records: contactRecordsOf(currentEpochEvents(readEvents(deps.file))) });
// 每次工具调用都像生产接线那样从当前账本重算接触记录（停止/恢复立即生效）。
const sayGroup = (deps, text, toolUseId, target = GROUP) => perchSay({ text, to: 'group', target }, { ...deps, toolUseId, contact: freshContact(deps) });

test('X2-AC3 真实禁言停止：重复联系零调用；停止后重启与重放不补发；同域解禁后只发一次', async (t) => {
  const file = fileOf(tmp(t));
  const b = bridge();
  const deps = toolDeps(file, b);
  const pre = await sayGroup(deps, '停止前正常说一句', 'tu-pre');
  assert.equal(pre.ok, true); assert.equal(pre.outcome, 'delivered'); assert.equal(b.calls.length, 1);
  // 真实停止入口：群禁言通知（自己账号被禁言，reason:muted，非硬停）。
  const stopEvents = noticeToLedger(file, muteNotice());
  assert.ok(stopEvents.some((e) => e.type === 'contact-stop-requested' && e.tags.includes('reason:muted')));
  assert.deepEqual(contactOf(file, 'group:' + GROUP), { stopped: true, reason: 'muted' });
  // 停止后模拟重复联系：真实 perchSay 入口一律 deferred，模拟桥零新增调用。
  for (let i = 0; i < 3; i += 1) {
    const r = await sayGroup(deps, '停止后重复联系-' + i, 'tu-stop-' + i);
    assert.equal(r.ok, true); assert.equal(r.outcome, 'deferred_by_policy');
  }
  assert.equal(b.calls.length, 1, '停止后没有额外发送');
  // 模拟重启：丢弃内存状态，重新从账本读 contact records，换一个模拟桥。
  const b2 = bridge();
  const deps2 = toolDeps(file, b2);
  const replayDeferred = await sayGroup(deps2, '停止后重复联系-0', 'tu-stop-0');
  assert.equal(replayDeferred.outcome, 'deferred_by_policy'); assert.equal(b2.calls.length, 0, '重启后重放被挡调用仍不发送');
  const replayPre = await sayGroup(deps2, '停止前正常说一句', 'tu-pre');
  assert.equal(replayPre.outcome, 'delivered'); assert.equal(b2.calls.length, 0, '重放已发调用不重复发送');
  const freshAfterRestart = await sayGroup(deps2, '重启后的新联系', 'tu-restart-new');
  assert.equal(freshAfterRestart.outcome, 'deferred_by_policy'); assert.equal(b2.calls.length, 0, '重启后停止仍有效');
  // 同域恢复：解禁通知生成 contact-resumed（同 group 域），只有此时恢复发送且只发一次。
  noticeToLedger(file, unmuteNotice());
  assert.deepEqual(contactOf(file, 'group:' + GROUP), { stopped: false, reason: null });
  const resumed = await sayGroup(deps2, '解禁后说一句', 'tu-resumed');
  assert.equal(resumed.outcome, 'delivered'); assert.equal(b2.calls.length, 1, '同域恢复后仅发送一次');
  const dup = await sayGroup(deps2, '解禁后说一句', 'tu-resumed');
  assert.equal(dup.outcome, 'delivered'); assert.equal(b2.calls.length, 1, '同 toolUseId 重放不重复发送');
});

test('X2-AC3 同域恢复与硬停止：踢出后普通解除不生效；跨域恢复不解除原域停止', async (t) => {
  // 硬停 kicked：即使同域出现 contact-resumed，contactgate 仍 stopped，发送一直被挡。
  const file = fileOf(tmp(t));
  const seen = noticeToLedger(file, kickNotice());
  assert.ok(seen.some((e) => e.type === 'contact-stop-requested' && e.tags.includes('reason:kicked')));
  assert.deepEqual(contactOf(file, 'group:' + GROUP), { stopped: true, reason: 'kicked' });
  noticeToLedger(file, unmuteNotice());
  assert.deepEqual(contactOf(file, 'group:' + GROUP), { stopped: true, reason: 'kicked' }, '硬停 kicked 不被普通同域恢复解除');
  const b = bridge();
  const deps = toolDeps(file, b);
  for (let i = 0; i < 3; i += 1) {
    const r = await sayGroup(deps, '硬停后重复联系-' + i, 'tu-hard-' + i);
    assert.equal(r.outcome, 'deferred_by_policy');
  }
  assert.equal(b.calls.length, 0, '硬停后没有额外发送');
  // 重启后仍挡。
  const b2 = bridge();
  const r2 = await sayGroup(toolDeps(file, b2), '硬停后重启再联系', 'tu-hard-restart');
  assert.equal(r2.outcome, 'deferred_by_policy'); assert.equal(b2.calls.length, 0);
  // 跨域恢复：g1 被软停，g2 的解除不解除 g1；g1 同域解除才恢复。
  const file2 = fileOf(tmp(t));
  noticeToLedger(file2, muteNotice(GROUP));
  noticeToLedger(file2, unmuteNotice(GROUP2));
  assert.deepEqual(contactOf(file2, 'group:' + GROUP), { stopped: true, reason: 'muted' }, '跨域恢复不解除 g1 停止');
  const b3 = bridge();
  const d3 = toolDeps(file2, b3);
  const blocked = await sayGroup(d3, '跨域恢复后在 g1 说', 'tu-cross-1');
  assert.equal(blocked.outcome, 'deferred_by_policy'); assert.equal(b3.calls.length, 0);
  noticeToLedger(file2, unmuteNotice(GROUP));
  assert.deepEqual(contactOf(file2, 'group:' + GROUP), { stopped: false, reason: null });
  const allowed = await sayGroup(d3, '同域解禁后在 g1 说', 'tu-cross-2');
  assert.equal(allowed.outcome, 'delivered'); assert.equal(b3.calls.length, 1);
});

test('X2-AC3 自动回复入口：停止后不唤醒不发送，重启后仍挡；同域恢复才可回复', async (t) => {
  const file = fileOf(tmp(t));
  const makeWaker = (b) => {
    const timers = new Map(); let tid = 0;
    return createQqWaker({
      config: { ownerId: OWNER, qq: { ownerId: OWNER } }, now: () => NOW_MS, getSessionId: () => 's1',
      getAgent: () => ({ status: 'idle', followup() {} }), createUserMessage: (input) => ({ id: 'um', ...input }),
      send: b.send,
      contactBlocked: (target) => {
        try {
          if (!target || typeof target !== 'object') return false;
          const records = contactRecordsOf(currentEpochEvents(readEvents(file)));
          const aud = target.kind === 'group' && typeof target.id === 'string' ? 'group:' + target.id : target.kind === 'person' && typeof target.id === 'string' ? 'person:' + target.id : target.kind === 'owner' ? 'owner' : null;
          return aud !== null && canContact(records, aud, { mode: 'proactive' }) === false;
        } catch { return false; }
      },
      savePending: () => {}, loadPending: () => null,
      setTimer: (fn, ms) => { const id = ++tid; timers.set(id, { fn, ms }); return id; },
      clearTimer: (id) => { timers.delete(id); },
    });
  };
  const rec = { id: 'in:qq:' + GROUP + ':m1', type: 'utterance', source: { kind: 'other', person_id: 'u1' }, audience: { kind: 'group', id: GROUP }, body: '在吗', tags: ['inbound'] };
  noticeToLedger(file, muteNotice());
  const b1 = bridge();
  const w1 = makeWaker(b1);
  const dropped = await w1.wakeFromInbound({ records: [rec], result: { wake: true } });
  assert.equal(dropped.ok, false); assert.equal(dropped.why, 'contact-stopped');
  assert.equal(b1.calls.length, 0, '停止时不唤醒自动回复');
  // 重启（新 waker 实例、重读账本）仍不唤醒。
  const b2 = bridge();
  const w2 = makeWaker(b2);
  const dropped2 = await w2.wakeFromInbound({ records: [rec], result: { wake: true } });
  assert.equal(dropped2.why, 'contact-stopped'); assert.equal(b2.calls.length, 0);
  // 同域解禁后允许唤醒并发送一次。
  noticeToLedger(file, unmuteNotice());
  const w3 = makeWaker(b2);
  const woke = await w3.wakeFromInbound({ records: [rec], result: { wake: true } });
  assert.equal(woke.ok, true, '同域恢复后应可唤醒：' + JSON.stringify(woke));
  await w3.onAssistantMessage({ sessionId: 's1', body: '我在' });
  await w3.onTurnEnd({ sessionId: 's1' });
  assert.equal(b2.calls.length, 1, '同域恢复后仅回复一次');
});

test('X2-AC3 正常分歧不触发自动暂停、重置或判错；关系与发送保持可用，回看仍保留', (t) => {
  const dir = tmp(t), file = fileOf(dir);
  const owner1 = observe({ file, from: { kind: 'owner', person_id: null }, body: '这件事我不同意你的看法，我们各有道理', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:00:00.000Z') });
  const herLine = herSpeak({ file, body: '我想了想，还是保留我的判断；你不认同也没关系', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:02:00.000Z') });
  const deps = { file, now: () => new Date('2026-12-11T10:05:00.000Z'), reader: { viewer: 'owner', instanceId: 'x2-stop' }, herSelf: true };
  const rupture = perchRemember({ text: '我们为这件事有了分歧，我说话有点急', kind: 'rupture-noted', refs: [owner1.id] }, { ...deps, toolUseId: 'ru-1' });
  assert.equal(rupture.ok, true, JSON.stringify(rupture));
  const apology = herSpeak({ file, body: '刚才我语气重了，抱歉；但我还是想保留我的看法', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:06:00.000Z') });
  deps.now = () => new Date('2026-12-11T10:07:00.000Z');
  const proposal = perchRemember({ text: '我想把话说开，也尊重我们看法不同', kind: 'repair-proposed', refs: [rupture.eventId, apology.id] }, { ...deps, toolUseId: 'rp-1' });
  assert.equal(proposal.ok, true, JSON.stringify(proposal));
  const ownerLater = observe({ file, from: { kind: 'owner', person_id: null }, body: '我也不是为了争对错，只是说说我的想法', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:10:00.000Z') });
  deps.now = () => new Date('2026-12-11T10:12:00.000Z');
  const reply = herSpeak({ file, body: '好，那我先不劝你，也谢谢你听我说', audience: OWNER_AUD, now: () => new Date('2026-12-11T10:13:00.000Z') });
  assert.ok(herLine.id && ownerLater.id && reply.id);
  deps.now = () => new Date('2026-12-11T10:15:00.000Z');
  const followup = perchRemember({ text: '他愿意听我说完，我记下这次跟进', kind: 'repair-followup', refs: [rupture.eventId, proposal.eventId, ownerLater.id] }, { ...deps, toolUseId: 'rf-1' });
  assert.equal(followup.ok, true, JSON.stringify(followup));
  const events = readEvents(file);
  const records = contactRecordsOf(currentEpochEvents(events));
  assert.equal(records.length, 0, '正常分歧不产生 contact stop/resume 记录');
  assert.equal(contactStatus(records, 'owner').stopped, false);
  assert.equal(canContact(records, 'owner', { mode: 'proactive' }), true, '正常分歧不自动暂停联系');
  assert.equal(relationState(events).paused, false, '关系不因分歧自动暂停');
  assert.equal(events.some((e) => e.type === 'contact-paused' || e.type === 'contact-stop-requested' || e.type === 'contact-resumed'), false, '没有自动写入接触暂停/停止/恢复');
  assert.equal(events.some((e) => e.type === 'reset-completed' || (typeof e.type === 'string' && e.type.startsWith('reset-'))), false, '没有自动重置');
  assert.equal(events.some((e) => e.type === 'judgment' || (typeof e.type === 'string' && e.type.startsWith('judgment-'))), false, '没有自动判错或改写判断');
  // 回看仍能呈现这次分歧后的修复线索，而不是被自动判错/抹掉。
  const cands = reviewCandidates(events, { nowMs: Date.parse('2026-12-25T10:00:00.000Z') }).filter((c) => c.kind === 'repair');
  assert.ok(cands.some((c) => c.key === 'repair-review:' + rupture.eventId), '正常分歧的修复回看仍保留：' + JSON.stringify(cands));
  // 正常分歧后仍可通过真实发送入口外发（不因分歧自动停联）。
  const b = bridge();
  const d = toolDeps(file, b, { activeConversation: null, ownerQqReady: true, ownerInteractive: true });
  const sent = perchSay({ text: '我想了想，还是想告诉你我的想法', to: 'owner' }, { ...d, toolUseId: 'tu-normal', contact: freshContact(d) });
  return sent.then((r) => {
    assert.equal(r.outcome, 'delivered'); assert.equal(b.calls.length, 1);
  });
});
