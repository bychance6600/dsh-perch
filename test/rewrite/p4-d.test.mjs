// T-127 · P4-D：本人认领的改变与一次尝试（合成事件 + 临时账本；不碰真实数据目录）。
// 基线失败点：非本人会话可把自述写成 her 的 intention-created；非本人可替她补一次尝试；
// 一次尝试没有“当时可见/反馈未知”的出处，反向/例外尝试被最新一句盖掉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { herSpeak, observe } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { perchRemember } from '../../src/toolnotes.js';
import { willState, openWills } from '../../src/will.js';
import { presentWill } from '../../src/l2wirepresent.js';
import { buildWakeContextInput, buildSituationText } from '../../src/wakecontext.js';
import { selectWakeContext } from '../../src/ownturn.js';
import { presentL2RestPrompt } from '../../plugin/index.js';

const OWNER = { viewer: 'owner', instanceId: 'd-owner' };
const GUEST = { viewer: 'guest', instanceId: 'd-guest' };
const BASE_MS = Date.parse('2026-12-30T03:00:00.000Z');
const at = (min) => new Date(BASE_MS + min * 60000);
const NOW_MS = Date.parse('2026-12-30T04:00:00.000Z');
const mk = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4d-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return { file: join(dir, 'events.jsonl') };
};
const remember = (file, args, { herSelf = true, viewer = OWNER, toolUseId } = {}) => {
  const id = toolUseId || ('d-' + Math.random().toString(36).slice(2));
  return perchRemember({ ...args }, { file, now: () => at(30), reader: viewer, herSelf, toolUseId: id });
};

test('AC1 自述不自动立项；只有她本人明确认领才写 intention-created/plan-proposed；不从词表推断', (t) => {
  const { file } = mk(t);
  const selfReport = herSpeak({ file, body: '我想更耐心，也打算以后先听完再说', now: () => at(1) });
  const selfNote = remember(file, { text: '我想更耐心，也打算以后先听完再说', kind: 'self', refs: [selfReport.id] }, { toolUseId: 'self-1' });
  assert.equal(selfNote.ok, true);
  assert.deepEqual(willState(readEvents(file)).items, [], '自述不自动成为意愿/计划');
  assert.deepEqual(buildWakeContextInput({ events: readEvents(file), nowMs: NOW_MS }).candidates, [], '自述不自动成为自主候选');
  const ownerUtt = observe({ file, from: { kind: 'owner', person_id: null }, body: '你要更有耐心一点', now: () => at(2) });
  const worldSee = observe({ file, from: { kind: 'world', person_id: null }, body: '窗外有只鸟', now: () => at(2) });
  // 非本人会话不能把她的原话认领成意向；基线旧实现会成功写出一条 her 来源的 intention-created。
  const ownerClaim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [selfReport.id] }, { herSelf: false, toolUseId: 'owner-1' });
  assert.equal(ownerClaim.ok, false, '主人会话不能替她认领');
  assert.equal(ownerClaim.why, 'denied');
  // 收紧（D-2026-12-31-003）：无 refs 的新认领一律拒绝，不能由旧式空 refs / 模型无来源自述代替。
  const bareClaim = remember(file, { text: '我想更耐心', kind: 'intention-created' }, { toolUseId: 'bare-1' });
  assert.equal(bareClaim.ok, false, '无 refs 的 intention-created 必须拒绝');
  assert.equal(bareClaim.why, 'bad-args');
  const barePlan = remember(file, { text: '打算每天先听完再说', kind: 'plan-proposed' }, { toolUseId: 'bare-2' });
  assert.equal(barePlan.ok, false, '无 refs 的 plan-proposed 必须拒绝');
  assert.equal(barePlan.why, 'bad-args');
  const modelBare = remember(file, { text: '我想更耐心', kind: 'intention-created' }, { herSelf: false, toolUseId: 'model-bare' });
  assert.equal(modelBare.ok, false, '模型无来源自述不能成为她的认领');
  // 认领需有她本人的可见来源/本人表达：主人话语、世界见闻（非她表达）都不能代替。
  const ownerRefClaim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [ownerUtt.id] }, { herSelf: true, toolUseId: 'owner-2' });
  assert.equal(ownerRefClaim.ok, false, '只拿主人的话不能当她认领的来源');
  assert.equal(ownerRefClaim.why, 'bad-refs');
  const worldRefClaim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [worldSee.id] }, { herSelf: true, toolUseId: 'world-1' });
  assert.equal(worldRefClaim.ok, false, '非她本人表达的可见事件不能当认领来源');
  assert.equal(worldRefClaim.why, 'bad-refs');
  const ownerPlan = remember(file, { text: '打算每天先听完再说', kind: 'plan-proposed', refs: [ownerUtt.id] }, { herSelf: true, toolUseId: 'owner-3' });
  assert.equal(ownerPlan.ok, false, '计划同样要有她自己的来源');
  assert.equal(ownerPlan.why, 'bad-refs');
  const guestClaim = remember(file, { text: '我想更耐心', kind: 'intention-created' }, { herSelf: false, viewer: GUEST, toolUseId: 'guest-1' });
  assert.equal(guestClaim.ok, false);
  assert.equal(guestClaim.why, 'denied');
  // 拒绝的调用一条都不落账：文字里带“想/打算”也不从词表推断出认领。
  const beforeClaim = readEvents(file);
  assert.deepEqual(beforeClaim.map((e) => e.type), ['utterance', 'think', 'see', 'see']);
  assert.ok(beforeClaim[1].tags.includes('self-statement'), '自述以 self-statement 标签落账，不是意愿事件');
  // 本人明确认领：写 intention-created，来源仍是 her，并可指回自述原话。
  const claim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [selfReport.id] }, { toolUseId: 'claim-1' });
  assert.equal(claim.ok, true);
  const wills = readEvents(file).filter((e) => e.type === 'intention-created');
  assert.equal(wills.length, 1);
  assert.equal(wills[0].source.kind, 'her');
  assert.deepEqual(wills[0].refs, [selfReport.id]);
  const cands = buildWakeContextInput({ events: readEvents(file), nowMs: NOW_MS }).candidates;
  assert.ok(cands.some((c) => c.ref === claim.eventId && c.kind === 'expressed-intention'));
  const claimText = presentWill(readEvents(file), { now: NOW_MS });
  assert.equal(claimText.includes('一次尝试'), false, '只认领目标、还没有可见表现时不算尝试');
  assert.equal(/做过|已完成/.test(claimText), false, '不凭意向断言做过');
});

test('AC2 尝试须本人指回目标与那次可见表达；无可见表达不算尝试；无真实判断链不写 action/outcome', (t) => {
  const { file } = mk(t);
  const report = herSpeak({ file, body: '我想更耐心', now: () => at(1) });
  const claim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [report.id] }, { toolUseId: 'claim' });
  assert.equal(claim.ok, true);
  const demand = observe({ file, from: { kind: 'owner', person_id: null }, body: '你先听我说完再回', now: () => at(2) });
  // 一次尝试的可见来源必须是她的表现，不能只拿主人的要求当来源（基线旧实现会成功）。
  const ownerOnly = remember(file, { text: '这次我先听', kind: 'intention-updated', refs: [claim.eventId, demand.id] }, { toolUseId: 'owner-only' });
  assert.equal(ownerOnly.ok, false, '只拿主人的要求不算她的可见表现');
  assert.equal(ownerOnly.why, 'bad-refs');
  const listen = herSpeak({ file, body: '我先听你把话说完', now: () => at(3) });
  // 非本人会话不能替她记这次尝试（基线旧实现会成功）。
  const ownerAttempt = remember(file, { text: '这次先听完了', kind: 'intention-updated', refs: [claim.eventId, listen.id] }, { herSelf: false, toolUseId: 'owner-attempt' });
  assert.equal(ownerAttempt.ok, false, '只有本人能记一次尝试');
  assert.equal(ownerAttempt.why, 'denied');
  // 本人指回目标 + 那次可见表达 → 记一次尝试。
  const attempt = remember(file, { text: '这次我先听你说完', kind: 'intention-updated', refs: [claim.eventId, listen.id] }, { toolUseId: 'attempt' });
  assert.equal(attempt.ok, true);
  const events = readEvents(file);
  const state = willState(events);
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].status, 'open');
  const text = presentWill(events, { now: NOW_MS });
  assert.match(text, /我想更耐心/);
  assert.match(text, /一次尝试：「这次我先听你说完」/);
  assert.match(text, new RegExp('当时可见[^；]*「我先听你把话说完」[^；]*' + listen.id));
  assert.match(text, /反馈未知/);
  const sel = selectWakeContext(buildWakeContextInput({ events, nowMs: NOW_MS }));
  assert.ok(sel.refs.includes(claim.eventId));
  const sit = buildSituationText({ selected: sel.selected, events, nowMs: NOW_MS });
  assert.match(sit, /一次尝试：「这次我先听你说完」/);
  assert.match(sit, new RegExp('当时可见[^；]*' + listen.id));
  assert.match(sit, /反馈未知/);
  // 没有真实判断链：不自动写 action/outcome/judgment。
  const types = events.map((e) => e.type);
  for (const bad of ['action-observed', 'outcome-observed', 'judgment']) assert.equal(types.includes(bad), false, bad);
  const fakeAction = remember(file, { text: '照它做过', kind: 'action-observed', refs: [attempt.eventId] }, { toolUseId: 'fake-action' });
  assert.equal(fakeAction.ok, false);
  assert.equal(fakeAction.why, 'bad-refs');
  const fakeOutcome = remember(file, { text: '后来有结果', kind: 'outcome-observed', refs: [attempt.eventId] }, { toolUseId: 'fake-outcome' });
  assert.equal(fakeOutcome.ok, false);
  assert.equal(fakeOutcome.why, 'bad-refs');
  // 旧式只指目标、没有可见表达的更新保持旧契约，但不计为一次尝试（不冒充做过）。
  const legacy = remember(file, { text: '只是嘴上说说', kind: 'intention-updated', refs: [claim.eventId] }, { toolUseId: 'legacy' });
  assert.equal(legacy.ok, true);
  const legacyText = presentWill(readEvents(file), { now: NOW_MS });
  assert.equal(legacyText.includes('一次尝试：「只是嘴上说说」'), false, '无可见表达不算一次尝试');
  assert.match(legacyText, /一次尝试：「这次我先听你说完」/, '有可见表达的尝试仍在');
  // 计划同理用 plan-step-observed 指回目标 + 可见表达。
  const planSeed = herSpeak({ file, body: '下次先问你要建议还是先听', now: () => at(4) });
  const plan = remember(file, { text: '下次先问你要建议还是先听', kind: 'plan-proposed', refs: [planSeed.id] }, { toolUseId: 'plan' });
  assert.equal(plan.ok, true);
  const asked = herSpeak({ file, body: '我先问一句：你想让我听，还是帮你出主意？', now: () => at(5) });
  const step = remember(file, { text: '这次先问清楚再回应', kind: 'plan-step-observed', refs: [plan.eventId, asked.id] }, { toolUseId: 'step' });
  assert.equal(step.ok, true);
  const planText = presentWill(readEvents(file), { now: NOW_MS });
  assert.match(planText, /一次尝试：「这次先问清楚再回应」/);
  assert.match(planText, new RegExp('当时可见[^；]*' + asked.id));
});

test('AC3 明确反馈前留未知；一次成功/失败不固化性格；反向证据与例外保留，不抹旧句', (t) => {
  const { file } = mk(t);
  const claimUtt = herSpeak({ file, body: '我想更耐心', now: () => at(1) });
  const claim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [claimUtt.id] }, { toolUseId: 'claim' });
  const e1 = herSpeak({ file, body: '我先听你说完', now: () => at(2) });
  const a1 = remember(file, { text: '这次先听完了', kind: 'intention-updated', refs: [claim.eventId, e1.id] }, { toolUseId: 'a1' });
  assert.equal(a1.ok, true);
  // 没有明确反馈：展示留未知，不生成性格结论。
  let text = presentWill(readEvents(file), { now: NOW_MS });
  assert.match(text, /反馈未知/);
  for (const w of ['她很耐心', '她就是', '性格', '已经变']) assert.equal(text.includes(w), false, w);
  assert.equal(readEvents(file).some((e) => ['judgment', 'action-observed', 'outcome-observed'].includes(e.type)), false);
  // 后来她本人给出明确反馈（可见原话指回那次尝试）→ 反馈可见，不再未知。
  const fb = herSpeak({ file, body: '那次你先听我说完，我心里踏实多了', refs: [a1.eventId], now: () => at(3) });
  text = presentWill(readEvents(file), { now: NOW_MS });
  assert.ok(text.includes('后来：「那次你先听我说完，我心里踏实多了」'), '明确反馈可见：' + text);
  assert.ok(text.includes(fb.id));
  assert.equal(text.includes('反馈未知'), false);
  assert.equal(text.includes('她很耐心'), false);
  // 反向/例外尝试：另一次没先听（可见），记为另一次尝试；不抹掉第一次，不自动放弃。
  const e2 = herSpeak({ file, body: '这次我急着给建议，没先听', now: () => at(4) });
  const a2 = remember(file, { text: '这次没先听完，下次再试', kind: 'intention-updated', refs: [claim.eventId, e2.id] }, { toolUseId: 'a2' });
  assert.equal(a2.ok, true);
  const events = readEvents(file);
  const state = willState(events);
  assert.equal(state.items[0].status, 'open', '一次失败不自动放弃');
  assert.ok(openWills(state).some((i) => i.id === claim.eventId));
  assert.ok(buildWakeContextInput({ events, nowMs: NOW_MS }).candidates.some((c) => c.ref === claim.eventId), '仍可选');
  text = presentWill(events, { now: NOW_MS });
  assert.match(text, /一次尝试：「这次先听完了」/, '旧尝试保留');
  assert.match(text, /一次尝试：「这次没先听完，下次再试」/, '例外尝试可见');
  assert.ok(text.includes(e2.id));
  assert.match(text, /我想更耐心/, '原句仍在');
  // 撤回：不再作为当前候选/呈现，但旧事件仍在账本（不抹旧句）。
  const wd = remember(file, { text: '先不给自己定这个目标了', kind: 'intention-withdrawn', refs: [claim.eventId] }, { toolUseId: 'wd' });
  assert.equal(wd.ok, true);
  const after = readEvents(file);
  assert.ok(after.some((e) => e.id === claim.eventId && e.body === '我想更耐心'), '原句仍在账本');
  assert.equal(presentWill(after, { now: NOW_MS }).includes('我想更耐心'), false, '撤回后不作为当前呈现');
  assert.equal(buildWakeContextInput({ events: after, nowMs: NOW_MS }).candidates.some((c) => c.ref === claim.eventId), false);
});

test('AC2 生产入口 presentL2RestPrompt("will") 走共享索引时仍能看到一次尝试与反馈', (t) => {
  const { file } = mk(t);
  const report = herSpeak({ file, body: '我想更耐心', now: () => at(1) });
  const claim = remember(file, { text: '我想更耐心', kind: 'intention-created', refs: [report.id] }, { toolUseId: 'prod-claim' });
  const listen = herSpeak({ file, body: '我先听你把话说完', now: () => at(2) });
  const attempt = remember(file, { text: '这次先听你说完再回应', kind: 'intention-updated', refs: [claim.eventId, listen.id] }, { toolUseId: 'prod-attempt' });
  assert.equal(attempt.ok, true);
  const cfg = { ledgerFile: file, instanceId: 'p4d-prod' };
  let text = presentL2RestPrompt('will', cfg);
  assert.match(text, /一次尝试：「这次先听你说完再回应」/, '生产索引路径也要保留一次尝试：' + text);
  assert.match(text, new RegExp('当时可见[^；]*「我先听你把话说完」[^；]*' + listen.id), '生产索引路径也要带回当时可见表达');
  assert.match(text, /反馈未知/);
  const fb = herSpeak({ file, body: '那次你先听我说完，我心里踏实多了', refs: [attempt.eventId], now: () => at(3) });
  text = presentL2RestPrompt('will', cfg);
  assert.ok(text.includes('后来：「那次你先听我说完，我心里踏实多了」'), '生产入口能看到明确反馈：' + text);
  assert.ok(text.includes(fb.id));
  assert.equal(text.includes('反馈未知'), false);
});

