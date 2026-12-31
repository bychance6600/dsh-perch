// P5-E AC3 全链隔离验证：公开工具写入（perch_remember）+ 普通 DSH 会话采集 → 兴趣回访、意愿尝试、双事项、
// 感受、判断→行动→结果→回看→本人修订范围/反证→换场景读回、重启、撤权、删除；并单独锁首次兴趣形成与反馈写入可达性。
// 合成临时根与合成文本；不读真实数据、不联网、不调模型、不提交。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, presentL2RestPrompt, clearAffectEventsCache, clearReadEventsCache } from '../../plugin/index.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { filterVisible } from '../../src/visibility.js';
import { readerFromHost } from '../../src/authority.js';
import { deletionClosure } from '../../src/affectpresent.js';
import { reviewCandidates } from '../../src/growthreview.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { effectiveJudgmentOf } from '../../src/growth.js';
import { willState } from '../../src/will.js';
import { presentWill } from '../../src/l2wirepresent.js';
import { dshMessageOf, recordDshMessage } from '../../src/dshcapture.js';
import { openLedger } from '../../src/ledger.js';

const HER = 'her-p5e-chain';
const INSTANCE = 'p5e-chain';
const DAY = 86400000;
const SETTINGS = { day: {
  growthReviewMode: 'day', growthReviewDailyLimit: 5, growthReviewMaxItems: 3, growthReviewMaxChars: 2000,
  growthReviewCooldownDays: 1, growthReviewAfterDays: 3, growthReviewFadeDays: 90, growthReviewEveryTurns: 8, growthReviewMaxOffers: 5,
} };
const tick = () => new Promise((resolve) => setTimeout(resolve, 4));
const withNow = (ms, fn) => { const orig = Date.now; Date.now = () => ms; try { return fn(); } finally { Date.now = orig; } };

function mount(root, file) {
  const registered = [];
  const disposers = [];
  const off = () => {};
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { const d = fn(); disposers.push(d); return d; },
    systemPrompt: { section() { return off; }, context() { return off; } },
  };
  apply(ctx, {
    settingsRoot: root, ledgerFile: file, indexFile: join(root, 'idem.jsonl'), workspaceRoot: root,
    instanceId: INSTANCE, ownerId: '1001', budgetOk: true,
    activeConversation: { audience: { kind: 'owner', id: null } }, conversation: { kind: 'owner', id: null },
  });
  const tool = (name) => registered.find((x) => x.name === name);
  const rem = async (args, callId, agentId = HER) => {
    await tick();
    const r = await tool('perch_remember').execute(args, { callId, agent: { id: agentId } });
    await tick();
    return r;
  };
  const recall = async (args, callId) => {
    await tick();
    const r = await tool('perch_recall').execute(args, { callId, agent: { id: HER } });
    await tick();
    return r;
  };
  return { tool, rem, recall, disposers };
}

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'perch-p5e-chain-'));
  mkdirSync(join(root, 'rooms'), { recursive: true });
  mkdirSync(join(root, 'ledger'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1, rows: [{ scope: 'perch-main', sessionId: HER, state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
  }));
  const file = join(root, 'ledger', 'events.jsonl');
  const mounted = mount(root, file);
  t.after(() => {
    try { clearAffectEventsCache(); clearReadEventsCache(file); } catch { /* ignore */ }
    for (const dispose of mounted.disposers.splice(0)) { try { if (typeof dispose === 'function') dispose(); } catch { /* ignore */ } }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  });
  return { root, file, ...mounted };
}

/** 与生产读取同口径：当前 epoch + reader 可见 + 删除闭包；含 offer 时供回看/预算核对。 */
function visibleOf(file, { viewer = 'owner', nowMs = Date.now(), includeOffers = true } = {}) {
  const all = currentEpochEvents(readEvents(file));
  const reader = readerFromHost({ authenticated: true, viewer, instanceId: INSTANCE });
  const vis = filterVisible(reader, all, { grants: [], now: nowMs, includeOffers });
  let closure = new Set();
  try { closure = deletionClosure(all, null); } catch { /* ignore */ }
  return vis.filter((e) => e && e.type !== 'deleted' && !(typeof e.id === 'string' && closure.has(e.id)));
}
function candidatesOf(file, { viewer = 'owner', nowMs = Date.now(), includeOffers = true } = {}) {
  const events = visibleOf(file, { viewer, nowMs, includeOffers });
  return { events, list: reviewCandidates(events, { nowMs, afterDays: 3, fadeDays: 90 }) };
}
function makeDsh(file) {
  let seq = 0;
  const seen = new Set();
  return (role, text) => {
    const time = Date.now();
    const n = ++seq;
    const hostEvent = role === 'owner'
      ? { type: 'user/message', seq: n, time, data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] } }
      : { type: 'assistant/message', seq: n, time, data: { message: { role: 'assistant', content: [{ type: 'text', text }] } } };
    const mapped = dshMessageOf({ id: 'p5e-session-1' }, hostEvent);
    assert.ok(mapped, 'DSH 普通会话消息应可映射：' + role);
    const written = recordDshMessage({ file, message: mapped, seen });
    assert.ok(written, 'DSH 普通会话消息应入账：' + role);
    return written;
  };
}
const cfgOf = (file, extra = {}) => ({ ledgerFile: file, instanceId: INSTANCE, viewer: 'owner', timeZone: 'Asia/Shanghai', settings: SETTINGS, ...extra });
const offerKeysOf = (file) => readEvents(file).filter((e) => e && e.type === 'growth-review-offer').map((e) => {
  const t = Array.isArray(e.tags) ? e.tags.find((x) => typeof x === 'string' && x.startsWith('growth-review-offer:')) : undefined;
  return t ? t.slice('growth-review-offer:'.length) : '';
});

test('P5-E AC3 全链：普通对话+公开工具 → 兴趣回访/双事项尝试/感受反馈/结果回看/本人修订范围与反证 → 换场景读回、重启、撤权、删除', async (t) => {
  const { root, file, rem, recall } = setup(t);
  const say = makeDsh(file);

  // ---------- A. 普通对话与手工工具写入明确分开；重复曝光/无意愿自述不升格 ----------
  const exposures = [];
  for (let i = 0; i < 5; i += 1) exposures.push(say('owner', '最近画画挺有意思的，你可以试试（第' + (i + 1) + '次看到）'));
  const herCasual = say('her', '看起来挺好玩的');
  assert.deepEqual(exposures.map((e) => e.type), ['see', 'see', 'see', 'see', 'see'], '主人推荐是普通 see 采集');
  assert.ok(exposures.every((e) => e.source.kind === 'owner' && e.audience.kind === 'owner'));
  assert.equal(herCasual.type, 'utterance');
  assert.equal(herCasual.source.kind, 'her');
  assert.deepEqual(herCasual.refs ?? [], [], '普通对话采集不带人工 refs');
  // 无意愿的自述：只写 self-statement（type=think），不自动成为兴趣/意愿
  const selfNote = await rem({ text: '我平时也喜欢涂涂画画', kind: 'self', refs: [herCasual.id] }, 'chain-self');
  assert.equal(selfNote.ok, true);
  const selfEv = readEvents(file).find((e) => e.id === selfNote.eventId);
  assert.equal(selfEv.type, 'think');
  assert.ok(selfEv.tags.includes('self-statement'));
  assert.equal(willState(visibleOf(file, { includeOffers: false })).items.length, 0, '自述与推荐曝光不生成兴趣/意愿');
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'interest' || c.kind === 'change'), false, '重复曝光不升格为兴趣回看');

  // ---------- B. 首次兴趣形成（本人绑定会话，无 refs 也可当场认定） ----------
  const firstInterest = await rem({ text: '我喜欢看画展里的颜色', kind: 'interest-noted' }, 'chain-interest');
  assert.equal(firstInterest.ok, true, '绑定本人会话可初建兴趣');
  const I = firstInterest.eventId;
  const iEv = readEvents(file).find((e) => e.id === I);
  assert.equal(iEv.source.kind, 'her');
  assert.equal(iEv.type, 'interest-noted');
  assert.equal(candidatesOf(file).list.some((c) => c.key === 'interest-review:' + I), false, '只有初始兴趣、没有回访 → 不生成兴趣回看');

  // ---------- C. 兴趣回访：普通对话原话 + 本人显式指回 ----------
  const revisitTalk = say('her', '今晚又去看了画展');
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'interest'), false, '普通对话原话本身不冒充 interest-revisited');
  const revisit = await rem({ text: '今晚又去看画展了，还是喜欢那些颜色', kind: 'interest-revisited', refs: [I, revisitTalk.id] }, 'chain-revisit');
  assert.equal(revisit.ok, true);
  let cands = candidatesOf(file).list;
  const cI = cands.find((c) => c.kind === 'interest');
  assert.ok(cI, '兴趣回访候选应生成');
  assert.equal(cI.key, 'interest-review:' + I);
  assert.deepEqual(cI.refs, [I, revisit.eventId]);
  for (const s of ['我喜欢看画展里的颜色', I, '今晚又去看画展了，还是喜欢那些颜色', revisit.eventId, '由你自己判断']) assert.ok(cI.block.includes(s), '兴趣卡含 ' + s);
  for (const w of ['坚持', '三分钟热度', '人格', '性格', '习惯']) assert.equal(cI.block.includes(w), false, '兴趣回看不评 ' + w);
  const willAfterInterest = willState(visibleOf(file, { includeOffers: false })).items;
  assert.deepEqual(willAfterInterest.map((x) => x.kind), ['interest'], '兴趣不自动变计划/意愿');
  assert.equal(readEvents(file).some((e) => ['plan-proposed', 'intention-created'].includes(e.type)), false);

  // ---------- D. 双事项（意愿 + 计划）与计划进展、意愿尝试 ----------
  const intentTalk = say('her', '我想让自己更有耐心，先听别人把话说完');
  const claim = await rem({ text: '我想更耐心', kind: 'intention-created', refs: [intentTalk.id] }, 'chain-claim');
  assert.equal(claim.ok, true);
  const C = claim.eventId;
  const planTalk = say('her', '我想每天睡前把第二天要做的事记下来');
  const plan = await rem({ text: '每天睡前记下第二天要做的事', kind: 'plan-proposed', refs: [planTalk.id] }, 'chain-plan');
  assert.equal(plan.ok, true);
  const P = plan.eventId;
  const attemptTalk = say('her', '这次我先听你把话说完再回应');
  const attempt = await rem({ text: '这次先听你说完再回应', kind: 'intention-updated', refs: [C, attemptTalk.id] }, 'chain-attempt');
  assert.equal(attempt.ok, true);
  const A1 = attempt.eventId;
  const stepTalk = say('her', '今晚我写下了明早要做的事');
  const step = await rem({ text: '今晚写下了明早要做的三件事', kind: 'plan-step-observed', refs: [P, stepTalk.id] }, 'chain-step');
  assert.equal(step.ok, true);
  const S1 = step.eventId;
  const willVis = visibleOf(file, { includeOffers: false });
  const ws = willState(willVis);
  const itemC = ws.items.find((x) => x.id === C);
  const itemP = ws.items.find((x) => x.id === P);
  assert.ok(itemC && itemC.kind === 'intention' && itemC.status === 'open');
  assert.ok(itemP && itemP.kind === 'plan' && itemP.status === 'active', '计划进展后状态 active');
  const details = ws.detailsById;
  assert.deepEqual(details.get(C).attempts.map((a) => a.event.id), [A1], '意愿只记自己的尝试');
  assert.deepEqual(details.get(P).attempts.map((a) => a.event.id), [S1], '计划只记自己的进展；双事项不串');
  let willText = presentWill(willVis, { now: Date.now() });
  for (const s of ['我想更耐心', '每天睡前记下第二天要做的事', '这次先听你说完再回应', '今晚写下了明早要做的三件事', '反馈未知']) assert.ok(willText.includes(s), 'will 呈现含 ' + s);
  assert.equal(willText.match(/反馈未知/g).length >= 2, true, '两事项都还没有反馈，保持未知');
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'change'), false, '无反馈不生成改变回看');

  // 普通对话里的后来原话带不出反馈（没有指回尝试的 refs）；本人显式 self 记录也不算反馈（type=think 非她的表达）。
  const fbTalk = say('her', '那次先听你说完，我心里踏实多了');
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'change'), false, '普通无 refs 回复不冒充反馈');
  const selfFb = await rem({ text: '那次先听你说完，我心里踏实多了', kind: 'self', refs: [A1] }, 'chain-selffb');
  assert.equal(selfFb.ok, true);
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'change'), false, 'self 自述不算明确反馈');
  // 反馈写入可达路径：本人显式用 affect-report 同时指回尝试与本人当轮可见原话。
  const fb = await rem({ text: '那次先听你说完，我心里踏实多了', kind: 'affect-report', refs: [A1, fbTalk.id] }, 'chain-fbreport');
  assert.equal(fb.ok, true, '显式感受反馈可写');
  const FB = fb.eventId;
  const fbEv = readEvents(file).find((e) => e.id === FB);
  assert.equal(fbEv.type, 'affect-report');
  assert.equal(fbEv.source.kind, 'her');
  assert.ok(fbEv.refs.includes(A1) && fbEv.refs.includes(fbTalk.id));
  cands = candidatesOf(file).list;
  const change = cands.filter((c) => c.kind === 'change');
  assert.deepEqual(change.map((c) => c.key), ['change-review:' + C + ':' + FB], '只给有明确反馈的事项生成改变回看');
  const cC = change[0];
  assert.deepEqual(cC.refs, [C, A1, FB]);
  for (const s of ['我想更耐心', C, '这次先听你说完再回应', A1, '那次先听你说完，我心里踏实多了', FB, '由你自己判断']) assert.ok(cC.block.includes(s), '改变卡含 ' + s);
  for (const w of ['坚持', '三分钟热度', '人格', '性格', '习惯', '应该']) assert.equal(cC.block.includes(w), false, '改变回看不评 ' + w);
  willText = presentWill(visibleOf(file, { includeOffers: false }), { now: Date.now() });
  assert.ok(willText.includes('后来：「那次先听你说完，我心里踏实多了」'), '显式反馈后 will 呈现可见反馈');
  assert.ok(willText.includes('反馈未知'), '另一个事项仍反馈未知，不替它补反馈');

  // ---------- E. 判断 → 行动 → 结果 → 回看（公开只读派生与真实入口） ----------
  const jTalk = say('her', '答应自己的事要做到');
  const jRes = await rem({ text: '答应自己的事要做到', kind: 'judgment', stance: 'adopt', scope: '所有需要坚持的事', refs: [jTalk.id] }, 'chain-judgment');
  assert.equal(jRes.ok, true);
  const J = jRes.eventId;
  const a1Res = await rem({ text: '我按答应的做了', kind: 'action-observed', refs: [J] }, 'chain-act1');
  assert.equal(a1Res.ok, true);
  const A = a1Res.eventId;
  const o1Res = await rem({ text: '做完之后心里踏实', kind: 'outcome-observed', refs: [J, A] }, 'chain-out1');
  assert.equal(o1Res.ok, true);
  const O1 = o1Res.eventId;
  cands = candidatesOf(file).list;
  const out1 = cands.find((c) => c.kind === 'outcome');
  assert.ok(out1, '判断→行动→结果生成结果回看候选');
  assert.equal(out1.key, 'outcome:' + J + ':' + O1);
  for (const s of ['答应自己的事要做到', '范围：所有需要坚持的事', '我按答应的做了', '做完之后心里踏实', '由你判断']) assert.ok(out1.block.includes(s), '结果卡含 ' + s);
  assert.equal(out1.block.includes('应该改'), false, '回看不预设应该改');
  // 此时没有任何自动修订：revise 事件只有后面本人显式写的那条。
  assert.equal(readEvents(file).some((e) => e.type === 'revise'), false, '系统不自动写 revise');
  // 真实入口展示这次回看：结果/兴趣/改变三张卡同一张复盘卡；写入 offer 但不成为证据。
  const cfgOwner = cfgOf(file);
  const cardText = presentL2RestPrompt('growth-nudge', cfgOwner);
  for (const s of ['成长回看', '结果回看', '兴趣回看', '改变回看', '答应自己的事要做到', '范围：所有需要坚持的事']) assert.ok(cardText.includes(s), '复盘卡含 ' + s);
  const keysAfterCard = offerKeysOf(file).sort();
  assert.deepEqual(keysAfterCard, ['change-review:' + C + ':' + FB, 'interest-review:' + I, 'outcome:' + J + ':' + O1].sort(), '每张候选各落一条 offer');
  assert.ok(readEvents(file).filter((e) => e.type === 'growth-review-offer').every((e) => e.source.kind === 'system'), 'offer 来源是 system');
  // 重复曝光不升格：同一天再次展示不重复上卡、不重复写 offer；候选仍由账本只读派生。
  const again = presentL2RestPrompt('growth-nudge', cfgOwner);
  assert.equal(again.includes('结果回看') || again.includes('兴趣回看') || again.includes('改变回看'), false, '同候选不因重复展示再次上卡');
  assert.deepEqual(offerKeysOf(file).sort(), keysAfterCard, '重复展示不新增 offer');
  assert.deepEqual(candidatesOf(file).list.map((c) => c.key).sort(), keysAfterCard.slice().sort(), 'offer 不产生新证据/新候选');
  assert.equal(readEvents(file).filter((e) => e.type === 'revise').length, 0, '回看与 offer 不自动写修订');

  // ---------- F. 本人修订范围与反证 → 换场景读回 ----------
  const exc = say('owner', '上次你替别人拿主意，对方反而不舒服');
  const revRes = await rem({
    text: '这条只算在答应自己的事上，不替别人拿主意', kind: 'revise', verdict: 'refined', scope: '只在答应自己的事上',
    refs: [J], evidence_refs: [O1], counterevidence_refs: [exc.id],
  }, 'chain-revise');
  assert.equal(revRes.ok, true);
  const R = revRes.eventId;
  const visNow = visibleOf(file, { includeOffers: false });
  const eff = effectiveJudgmentOf(visNow, J);
  assert.equal(eff.effectiveScope, '只在答应自己的事上');
  assert.deepEqual(eff.revision_evidence_refs, [O1]);
  assert.deepEqual(eff.revision_counterevidence_refs, [exc.id]);
  assert.ok(readEvents(file).find((e) => e.id === J).tags.includes('scope:所有需要坚持的事'), '原判断旧范围仍可从原事件回查');
  // 换场景：朋友约好的事上又做了一次，并有了新结果；新回看使用本人最新有效范围，不用旧范围。
  const scene2Talk = say('her', '这次是跟朋友约好的事，我又按答应的做了');
  const a2Res = await rem({ text: '跟朋友约好的事我也按答应做了', kind: 'action-observed', refs: [J] }, 'chain-act2');
  assert.equal(a2Res.ok, true);
  const A2 = a2Res.eventId;
  const o2Res = await rem({ text: '朋友说这次很靠谱', kind: 'outcome-observed', refs: [J, A2] }, 'chain-out2');
  assert.equal(o2Res.ok, true);
  const O2 = o2Res.eventId;
  cands = candidatesOf(file).list;
  const outCands = cands.filter((c) => c.kind === 'outcome');
  assert.deepEqual(outCands.map((c) => c.key), ['outcome:' + J + ':' + O2], '新场景新结果只出一个新 key，旧结果不重复上卡');
  const out2 = outCands[0];
  for (const s of ['范围：只在答应自己的事上', '跟朋友约好的事我也按答应做了', '朋友说这次很靠谱', A2, O2]) assert.ok(out2.block.includes(s), '换场景结果卡含 ' + s);
  assert.equal(out2.block.includes('所有需要坚持的事'), false, '新卡不用旧范围');
  assert.equal(out2.block.includes('我按答应的做了'), false, '新卡只引新场景行动，不混旧场景行动');
  assert.equal(cands.some((c) => c.key === 'interest-review:' + I), true, '兴趣回看不受判断修订影响');
  assert.equal(cands.some((c) => c.key === 'change-review:' + C + ':' + FB), true, '改变回看不受判断修订影响');

  // ---------- G. 重启：清缓存 + 重挂载 + 索引重建，与数组同口径 ----------
  const now0 = Date.now();
  const keysBeforeRestart = candidatesOf(file, { nowMs: now0 }).list.map((c) => c.key);
  clearAffectEventsCache();
  clearReadEventsCache(file);
  const m2 = mount(root, file);
  try {
    const afterRestart = candidatesOf(file, { nowMs: now0 }).list;
    assert.deepEqual(afterRestart.map((c) => c.key), keysBeforeRestart, '重启后候选不变');
    const built = createGrowthIndex(visibleOf(file, { nowMs: now0, includeOffers: true }));
    const indexed = built.reviewCandidates({ nowMs: now0, afterDays: 3, fadeDays: 90 });
    assert.deepEqual(indexed.map((c) => c.key), keysBeforeRestart, '索引全量重建与数组候选同口径');
    assert.deepEqual(indexed.map((c) => c.block), afterRestart.map((c) => c.block), '索引块文本与数组逐字一致');

    // 次日：真实入口只补新结果回看，不重发已回看过的兴趣/改变/旧结果。
    const nextDay = now0 + DAY;
    const card2 = withNow(nextDay, () => presentL2RestPrompt('growth-nudge', cfgOwner));
    for (const s of ['结果回看', '范围：只在答应自己的事上', '朋友说这次很靠谱']) assert.ok(card2.includes(s), '次日复盘卡含 ' + s);
    assert.equal(card2.includes('兴趣回看') || card2.includes('改变回看'), false, '已回看过的兴趣/改变不重复上卡');
    const card2Again = withNow(nextDay, () => presentL2RestPrompt('growth-nudge', cfgOwner));
    assert.equal(card2Again.includes('结果回看'), false, '新结果回看也只上卡一次');
    const offersNow = offerKeysOf(file).sort();
    assert.deepEqual(offersNow, ['change-review:' + C + ':' + FB, 'interest-review:' + I, 'outcome:' + J + ':' + O1, 'outcome:' + J + ':' + O2].sort());

    // 再后一天读成长轨迹：本人修订范围/新依据/新反证/改过与结果都可见，旧范围不冒充现行。
    const day2 = now0 + 2 * DAY;
    const growthText = withNow(day2, () => presentL2RestPrompt('growth', cfgOwner));
    for (const s of ['答应自己的事要做到', '范围：只在答应自己的事上', '新反证：「上次你替别人拿主意，对方反而不舒服」', '新依据：「做完之后心里踏实」', '改过：「这条只算在答应自己的事上，不替别人拿主意」（修正）', '朋友说这次很靠谱']) {
      assert.ok(growthText.includes(s), '成长轨迹含 ' + s + '：' + growthText);
    }
    assert.equal(growthText.includes('所有需要坚持的事'), false, '成长轨迹不把旧范围当现行');
    // 换场景读回之二：本人经 perch_recall 查判断，现行性/修订 id/新依据/新反证都在。
    const rec = await m2.recall({ query: '答应自己的事', kind: 'judgment', limit: 10 }, 'chain-recall');
    assert.equal(rec.ok, true);
    const hit = rec.items.find((x) => x.id === J);
    assert.ok(hit, 'recall 命中原判断');
    for (const s of ['已修订', R, exc.id, O1, '答应自己的事要做到']) assert.ok(hit.text.includes(s), 'recall 判断行含 ' + s + '：' + hit.text);
    assert.ok(!/现行：「答应自己的事要做到」/.test(hit.text), '旧判断原文不冒充现行');

    // ---------- H. 撤权：guest 读不到任何候选/呈现 ----------
    const guestCfg = cfgOf(file, { viewer: 'guest', instanceId: 'p5e-guest' });
    const guestOut = withNow(day2, () => ({
      growth: presentL2RestPrompt('growth', guestCfg), nudge: presentL2RestPrompt('growth-nudge', guestCfg),
      material: presentL2RestPrompt('material', guestCfg), will: presentL2RestPrompt('will', guestCfg),
    }));
    const guestDump = Object.values(guestOut).join('\n');
    for (const leak of ['答应自己的事', '只在答应自己的事上', '我喜欢看画展里的颜色', '那次先听你说完，我心里踏实多了', '朋友说这次很靠谱', J, I, C, FB, O2, R]) {
      assert.equal(guestDump.includes(leak), false, '撤权后 guest 看不到 ' + leak);
    }
    assert.equal(guestOut.growth.includes('结果回看') || guestOut.nudge.includes('成长回看') || guestOut.will.includes('意愿'), false, 'guest 无候选/无 will 呈现');
    assert.equal(candidatesOf(file, { viewer: 'guest', nowMs: day2 }).list.length, 0, 'guest 无候选');

    // ---------- I. 删除：系统删除兴趣与反馈后候选消失、不泄漏、不复活 ----------
    openLedger({ file }).append({
      id: 'chain-delete-1', turn_id: 'lifecycle', type: 'deleted', action: 'do',
      ts: new Date().toISOString(), recorded_at: new Date().toISOString(), body: '主人删除', refs: [I, FB], tags: [],
      source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
    });
    cands = candidatesOf(file, { nowMs: day2 }).list;
    assert.deepEqual(cands.map((c) => c.key), ['outcome:' + J + ':' + O2], '删除兴趣与反馈后对应候选消失，只留无关的结果回看');
    const candDump = JSON.stringify(cands);
    for (const leak of ['我喜欢看画展里的颜色', '今晚又去看画展了，还是喜欢那些颜色', '那次先听你说完，我心里踏实多了', I, FB]) {
      assert.equal(candDump.includes(leak), false, '删除后候选不泄漏 ' + leak);
    }
    const willAfterDel = presentWill(visibleOf(file, { nowMs: day2, includeOffers: false }), { now: day2 });
    assert.equal(willAfterDel.includes('我喜欢看画展里的颜色'), false, '删除兴趣后 will 不再呈现');
    assert.ok(willAfterDel.includes('我想更耐心') && willAfterDel.includes('反馈未知'), '删除反馈后改变事项回到反馈未知，不泄漏已删反馈正文');
    const posts = withNow(day2 + DAY, () => ({
      growth: presentL2RestPrompt('growth', cfgOwner), nudge: presentL2RestPrompt('growth-nudge', cfgOwner), material: presentL2RestPrompt('material', cfgOwner),
    }));
    const postDump = Object.values(posts).join('\n');
    for (const leak of ['我喜欢看画展里的颜色', '今晚又去看画展了，还是喜欢那些颜色', '那次先听你说完，我心里踏实多了', I, FB]) {
      assert.equal(postDump.includes(leak), false, '删除后真实入口不泄漏/不回流 ' + leak);
    }
    assert.equal(posts.nudge.includes('兴趣回看') || posts.nudge.includes('改变回看'), false, '删除的兴趣/改变不再上回看卡');
    // 再重启重建一次：删除闭包优先，旧材料不从索引/缓存复活。
    clearAffectEventsCache();
    clearReadEventsCache(file);
    const built2 = createGrowthIndex(visibleOf(file, { nowMs: day2, includeOffers: true }));
    const indexed2 = built2.reviewCandidates({ nowMs: day2, afterDays: 3, fadeDays: 90 });
    assert.deepEqual(indexed2.map((c) => c.key), ['outcome:' + J + ':' + O2], '删除后索引重建同口径、不复活');
    assert.equal(JSON.stringify(indexed2).includes('我喜欢看画展里的颜色'), false);
  } finally {
    for (const dispose of m2.disposers.splice(0)) { try { if (typeof dispose === 'function') dispose(); } catch { /* ignore */ } }
  }
});

test('P5-E 可达性与闸：绑定本人无 refs 初建兴趣成功；普通无 refs 回复不冒充反馈；显式记录反馈可达；未绑定 owner viewer 不能以 her 名义初建兴趣且无落账', async (t) => {
  const { file, rem } = setup(t);
  const say = makeDsh(file);
  const first = await rem({ text: '我喜欢听雨声', kind: 'interest-noted' }, 'reach-first');
  assert.equal(first.ok, true, '绑定本人会话无 refs 可完成首次兴趣形成');
  assert.equal(first.written, true);
  const firstEv = readEvents(file).find((e) => e.id === first.eventId);
  assert.equal(firstEv.source.kind, 'her');
  assert.equal(firstEv.type, 'interest-noted');
  assert.equal(willState(visibleOf(file, { includeOffers: false })).items.length, 1);
  // 普通对话原话没有 refs，不能自己变成回访/反馈。
  say('her', '我也说不清为什么喜欢听雨');
  say('owner', '你喜欢就好');
  assert.equal(willState(visibleOf(file, { includeOffers: false })).items.length, 1, '普通对话不改写 will 状态');
  assert.equal(candidatesOf(file).list.length, 0, '无回访无候选');

  // 显式记录反馈的另一可达路径：intention 尝试 + 本人 judgment 指回尝试。
  const uClaim = say('her', '我想多留一点时间给自己');
  const claim = await rem({ text: '我想多留一点时间给自己', kind: 'intention-created', refs: [uClaim.id] }, 'reach-claim');
  assert.equal(claim.ok, true);
  const uTry = say('her', '这次我留了一小时给自己');
  const attempt = await rem({ text: '这次我留了一小时给自己', kind: 'intention-updated', refs: [claim.eventId, uTry.id] }, 'reach-attempt');
  assert.equal(attempt.ok, true);
  const uFb = say('her', '那次留了一小时，整个人松下来了');
  assert.equal(candidatesOf(file).list.some((c) => c.kind === 'change'), false, '普通无 refs 原话不算反馈');
  const fbJudg = await rem({ text: '那次留了一小时，整个人松下来了', kind: 'judgment', refs: [attempt.eventId] }, 'reach-fbjudg');
  assert.equal(fbJudg.ok, true, '本人显式 judgment 指回尝试可写');
  const changeCands = candidatesOf(file).list.filter((c) => c.kind === 'change');
  assert.deepEqual(changeCands.map((c) => c.key), ['change-review:' + claim.eventId + ':' + fbJudg.eventId], '显式指回尝试的本人表达生成改变回看');
  assert.deepEqual(uFb.refs ?? [], [], '普通对话采集结果不带 refs（没有隐式反馈链接）');

  // 越权闸（entry 负责实现）：未绑定会话不能以 her 名义初建兴趣，且不落账。
  const beforeAll = readEvents(file).length;
  const forge = await rem({ text: '别人替她写的兴趣', kind: 'interest-noted' }, 'reach-forge', 'owner-session-not-her');
  assert.equal(forge.ok, false, '未绑定 owner viewer 的会话不能被当作她本人初建兴趣');
  const afterAll = readEvents(file);
  assert.equal(afterAll.length, beforeAll, '被拒的冒名兴趣不落账');
  assert.equal(afterAll.some((e) => e.body === '别人替她写的兴趣'), false, '账本无冒名兴趣正文');
  assert.equal(willState(visibleOf(file, { includeOffers: false })).items.some((x) => x.kind === 'interest' && x.id !== first.eventId), false, '冒名调用不新增兴趣条目');
});
