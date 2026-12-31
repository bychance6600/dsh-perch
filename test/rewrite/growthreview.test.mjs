// growth-review (growth loop B): four candidate kinds, currentness, cadence/cross-turn, card budget, fade/sort/relevance, offer isolation (B-AC1..7/9/10).
// Real entry via capture.writeGrowthReviewOffer + toolnotes.perchRemember/perchRecall + temp ledger; no model, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeNote, writeGrowthReviewOffer } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { perchRemember, perchRecall } from '../../src/toolnotes.js';
import { search } from '../../src/search.js';
import { presentSelf, presentGrowth } from '../../src/l2wirepresent.js';
import { presentMaterial } from '../../src/l2restpresent.js';
import { selfStatements } from '../../src/selfpage.js';
import { readGrowth, readToday } from '../../src/dayread.js';
import { readOverview, readMemoryStatus, readOverviewSearch, readSources } from '../../src/readquery.js';
import { readCatalog, readGraphSlice } from '../../src/catalogmap.js';
import { readGraphDisplay } from '../../src/graphdisplay.js';
import { readBodies } from '../../src/readbodies.js';
import { runQueryPeriod } from '../../src/queryperiod.js';
import { readDiaries } from '../../src/diaryread.js';
import { affectPresentation } from '../../src/affectpresent.js';
import { filterVisible as visibilityFilter } from '../../src/visibility.js';
import { relevantGrowth } from '../../src/growthloop.js';
import { reviewCandidates, scheduleReview, renderReviewCard, reviewCardTextOf, growthReviewStats, reviewSettingsOf, isOfferEvent, offerHistoryOf, OFFER_TYPE } from '../../src/growthreview.js';
import { writeSettingsStore, readSettingsStore } from '../../src/settingsstore.js';
import { effectiveJudgmentOf, isFaded } from '../../src/growth.js';
import { estimateTokens } from '../../src/injectbudget.js';
import { presentL2RestPrompt, registerL2RestPrompt, apply } from '../../plugin/index.js';

const READER = { viewer: 'owner', instanceId: 'i-1' };
const OWNER_AUD = { kind: 'owner', id: null };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-12-20T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const j = (id, body, ts, extra = {}) => ev({ id, body, ts: ts ?? '2026-01-01T10:00:00Z', tags: ['stance:adopt'], ...extra });

test('B-AC1 candidate pool: four kinds + stable key + dedup', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  const pend = j('j-pend', '我认下要做一件事', '2026-01-10T10:00:00Z');
  const act = ev({ id: 'a1', type: 'action-observed', body: '我照它做了', refs: ['j-pend'], ts: '2026-01-11T10:00:00Z' });
  const ca = j('j-ca', '不迎合别人', '2026-01-02T10:00:00Z');
  const cb = ev({ id: 'j-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'], ts: '2026-01-03T10:00:00Z' });
  const teach = ev({ id: 'o1', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '以后要有自己的想法，别一味迎合', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = ev({ id: 'h1', type: 'utterance', action: 'say', body: '记住了，我会改', ts: '2026-01-19T10:00:05Z' });
  const events = [due, pend, act, ca, cb, teach, ack];
  const cands = reviewCandidates(events, { nowMs });
  const keys = cands.map((c) => c.key);
  assert.ok(keys.includes('due:j-due'), 'due');
  assert.ok(keys.includes('pending:j-pend'), 'pending');
  assert.ok(keys.includes('conflict:j-cb:j-ca'), 'conflict');
  assert.ok(keys.includes('missed:o1'), 'missed');
  assert.equal(new Set(keys).size, keys.length, 'dedup');
  const dueC = cands.find((c) => c.key === 'due:j-due');
  assert.ok(dueC.block.includes('我认下一条旧判断'), 'original text complete');
  assert.ok(dueC.block.includes('还没回头复审过'), 'why now');
  assert.ok(!dueC.block.includes('已确认为') && !dueC.block.includes('判定为') && !dueC.block.includes('应 refined'), 'no preset verdict');
});

test('B-AC1 completeness: conflict both sides carry evidence/counter/uncertainty/new material; pending carries new material', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const evA = ev({ id: 'ev-a', type: 'utterance', body: '他说咖啡提神', ts: '2026-01-01T09:00:00Z' });
  const ca = ev({ id: 'j-ca', body: '不迎合别人', tags: ['stance:adopt', 'uncertainty:有点'], evidence_refs: ['ev-a'], ts: '2026-01-02T10:00:00Z' });
  const cb = ev({ id: 'j-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'], counterevidence_refs: ['ev-a'], ts: '2026-01-03T10:00:00Z' });
  // 双方各自「之后的新材料」（ts 晚于各自 anchor；不是 evidence/counter，也不是矛盾本体）
  const matA = ev({ id: 'mat-a', type: 'utterance', body: '之后关于旧判断的新情况', refs: ['j-ca'], ts: '2026-01-05T10:00:00Z' });
  const matB = ev({ id: 'mat-b', type: 'utterance', body: '之后关于新判断的新情况', refs: ['j-cb'], ts: '2026-01-06T10:00:00Z' });
  const cands = reviewCandidates([evA, ca, cb, matA, matB], { nowMs });
  const conflict = cands.find((c) => c.kind === 'conflict');
  assert.ok(conflict, 'conflict candidate exists');
  assert.ok(conflict.block.includes('j-ca') && conflict.block.includes('j-cb'), 'both sides ids');
  assert.ok(conflict.block.includes('他说咖啡提神'), 'evidence/counter quoted');
  assert.ok(conflict.block.includes('不确定：有点'), 'uncertainty shown');
  assert.ok(conflict.block.includes('之后关于旧判断的新情况'), 'old side new material shown');
  assert.ok(conflict.block.includes('之后关于新判断的新情况'), 'new side new material shown');
  assert.equal(conflict.block.split('要顺着说').length - 1, 1, 'other side not duplicated as new material');
  const pend = j('j-pend', '我认下要做一件事', '2026-01-10T10:00:00Z');
  const act = ev({ id: 'a1', type: 'action-observed', body: '我照它做了', refs: ['j-pend'], ts: '2026-01-11T10:00:00Z' });
  const newRef = ev({ id: 'e-new', type: 'see', action: 'see', body: '后来有新情况', refs: ['j-pend'], ts: '2026-01-12T10:00:00Z' });
  const cands2 = reviewCandidates([pend, act, newRef], { nowMs });
  const pending = cands2.find((c) => c.kind === 'pending');
  assert.ok(pending, 'pending candidate exists');
  assert.ok(pending.block.includes('我照它做了'), 'action shown');
  assert.ok(pending.block.includes('后来有新情况'), 'new material shown');
});

test('B-AC4 scheduleReview: missed lists owner id and disappears after recording; conflict shows both sides', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const teach = ev({ id: 'o-teach', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '以后要有自己的想法，别一味迎合', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = ev({ id: 'h-ack', type: 'utterance', action: 'say', body: '记住了，我会改', ts: '2026-01-19T10:00:05Z' });
  const r1 = scheduleReview([teach, ack], undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(r1.text.includes('o-teach'), 'missed lists owner original id');
  const record = ev({ id: 'j-rec', type: 'judgment', action: 'think', body: '我记下了', refs: ['o-teach'], tags: ['stance:adopt'], ts: '2026-01-19T11:00:00Z', recorded_at: '2026-01-19T11:00:00Z' });
  const r2 = scheduleReview([teach, ack, record], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r2.text.includes('o-teach'), false, 'recorded one no longer listed');
  const ca = j('j-ca', '不迎合别人', '2026-01-01T10:00:00Z');
  const cb = ev({ id: 'j-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'], ts: '2026-01-02T10:00:00Z' });
  const rc = scheduleReview([ca, cb], undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(rc.text.includes('j-ca') && rc.text.includes('j-cb'), 'conflict both sides shown');
  assert.ok(rc.text.includes('不迎合别人') && rc.text.includes('要顺着说'), 'conflict both original texts');
});

test('B-AC2 currentness: confirmed/refined/refuted via effective helper', () => {
  const a = j('j-a', '我喜欢咖啡', '2026-01-01T10:00:00Z');
  const refined = ev({ id: 'r1', type: 'revise', action: 'think', body: '其实我更喜欢茶', refs: ['j-a'], tags: ['refined'], ts: '2026-01-05T10:00:00Z' });
  const b = j('j-b', '我讨厌香菜', '2026-01-02T10:00:00Z');
  const refuted = ev({ id: 'r2', type: 'revise', action: 'think', body: '推翻它', refs: ['j-b'], tags: ['refuted'], ts: '2026-01-06T10:00:00Z' });
  const effA = effectiveJudgmentOf([a, b, refined, refuted], 'j-a');
  assert.equal(effA.current, true);
  assert.equal(effA.verdict, 'refined');
  assert.equal(effA.effectiveBody, '其实我更喜欢茶');
  const effB = effectiveJudgmentOf([a, b, refined, refuted], 'j-b');
  assert.equal(effB.current, false);
  assert.equal(effB.verdict, 'refuted');
  const nowMs2 = Date.parse('2026-01-20T10:00:00Z');
  const text = presentMaterial([a, b, refined, refuted], { now: nowMs2 });
  assert.equal(text.includes('我讨厌香菜'), false, 'refuted excluded from current material');
  assert.equal(text.includes('我更喜欢茶'), true, 'refined uses revised text');
  const talk = ev({ id: 't1', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '你喜欢喝什么', ts: '2026-01-20T10:00:00Z' });
  const rel = relevantGrowth([a, b, refined, refuted, talk], { nowMs: nowMs2 });
  assert.equal(rel.some((x) => x.id === 'j-b'), false, 'refuted not relevant');
  assert.ok(rel.some((x) => x.id === 'j-a'), 'refined still relevant');
});

test('B-AC3 cadence: off no card; day once; revise clears; idempotent', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  const events = [due];
  assert.deepEqual(scheduleReview(events, { day: { growthReviewMode: 'off' } }, { nowMs }), { text: '', offers: [] });
  const r1 = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(r1.text.startsWith('## 成长回看'));
  assert.equal(r1.offers.length, 1);
  assert.equal(r1.offers[0].key, 'due:j-due');
  const offerEv = ev({ id: 'offer:due:j-due:2026-01-20', type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: r1.offers[0].body, refs: ['j-due'], tags: ['growth-review-offer', 'growth-review-offer:due:j-due'], ts: '2026-01-20T09:00:00Z' });
  const r2 = scheduleReview([due, offerEv], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r2.text, '', 'same candidate same day not repeated');
  const fix = ev({ id: 'r-fix', type: 'revise', action: 'think', body: '回头看仍成立', refs: ['j-due'], tags: ['confirmed'], ts: '2026-01-19T10:00:00Z' });
  const r3 = scheduleReview([due, fix], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r3.text, '', 'after revise no longer offered');
});

test('B-AC3 maxOffers: silent after limit', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  const offers = [1, 2].map((i) => ev({ id: 'offer:due:j-due:2026-01-' + (10 + i), type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: 'x', refs: ['j-due'], tags: ['growth-review-offer', 'growth-review-offer:due:j-due'], ts: '2026-01-' + (10 + i) + 'T09:00:00Z' }));
  const hist = offerHistoryOf([due, ...offers], 'due:j-due', 0);
  assert.equal(hist.count, 2);
  const r = scheduleReview([due, ...offers], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r.text, '', 'over maxOffers silent');
});

test('B-AC3 maxOffers reset: new evidence/reference after last offer re-enables reminder', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  const offers = [1, 2].map((i) => ev({ id: 'offer:due:j-due:2026-01-' + (10 + i), type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: 'x', refs: ['j-due'], tags: ['growth-review-offer', 'growth-review-offer:due:j-due'], ts: '2026-01-' + (10 + i) + 'T09:00:00Z' }));
  assert.equal(scheduleReview([due, ...offers], undefined, { nowMs, timeZone: 'UTC' }).text, '', 'already at maxOffers');
  // 新证据/引用（last offer 之后）指向该判断 → 触点后移 → 提醒资格重置。
  const evidence = ev({ id: 'e-new', type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: '关于这条判断的新情况', refs: ['j-due'], ts: '2026-01-19T10:00:00Z' });
  const r = scheduleReview([due, ...offers, evidence], undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(r.text.startsWith('## 成长回看'), 'new evidence re-enables the candidate');
});

test('B-AC4 card: material + open question only, no preset verdict, no auto-write', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  const r = scheduleReview([due], undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(r.text.includes('现在怎么看？'));
  assert.ok(r.text.includes('perch_remember'), 'hint to write herself');
  assert.equal(r.text.includes('你应该'), false);
  assert.equal(r.text.includes('你必须'), false);
  assert.equal(r.text.includes('已确认为'), false);
});

test('B-AC5/B-AC10 budget: drop whole candidate, never truncate; single-over-budget hidden', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const a = j('j-a', '判'.repeat(80), '2026-01-01T10:00:00Z');
  const b = j('j-b', '判'.repeat(80), '2026-01-02T10:00:00Z');
  const c = j('j-c', '判'.repeat(80), '2026-01-03T10:00:00Z');
  const cands = reviewCandidates([a, b, c], { nowMs });
  assert.equal(cands.length, 3);
  const settings = { day: { growthReviewMaxChars: 200, growthReviewMaxItems: 3 } };
  const card = renderReviewCard(cands, settings);
  assert.ok(card.accepted.length >= 1 && card.accepted.length < cands.length, 'reduce candidate count, not truncate');
  assert.ok(Array.from(card.text).length <= 200, 'within budget');
  for (const c2 of card.accepted) assert.ok(card.text.includes(c2.block), 'accepted candidate kept whole');
  const big = j('j-big', '判'.repeat(200), '2026-01-01T10:00:00Z');
  const bigCands = reviewCandidates([big], { nowMs });
  assert.equal(bigCands.length, 1);
  const tinyCard = renderReviewCard(bigCands, settings);
  assert.equal(tinyCard.text, '', 'single candidate over budget -> empty, no offer');
  assert.equal(tinyCard.accepted.length, 0);
});

test('B-AC6 fade: 90-day untouched old judgment out of auto prompt but recallable', (t) => {
  const nowMs = Date.parse('2026-04-01T10:00:00Z');
  const old = j('j-old', '很旧的判断', '2026-01-01T10:00:00Z');
  const recent = j('j-recent', '最近的判断', '2026-03-30T10:00:00Z');
  const events = [old, recent];
  assert.equal(isFaded(events, 'j-old', { nowMs }), true);
  assert.equal(isFaded(events, 'j-recent', { nowMs }), false);
  assert.equal(reviewCandidates(events, { nowMs }).some((c) => c.key === 'due:j-old'), false, 'faded not due candidate');
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  writeNote({ file, kind: 'judgment', body: '很旧的判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date('2026-01-01T10:00:00Z'), id: 'j-old' });
  const recalled = perchRecall({ query: '旧的判断', kind: 'judgment' }, { file, reader: READER, now: () => new Date('2026-04-01T10:00:00Z') });
  assert.equal(recalled.ok, true);
  assert.ok(recalled.items.some((it) => it.id === 'j-old'), 'faded still recallable');
});

test('B-AC6 fade applies to presentGrowth/presentMaterial; fadeDays setting changes it', () => {
  const nowMs = Date.parse('2026-05-01T10:00:00Z');
  const j1 = j('j-old', '旧判断', '2026-01-01T10:00:00Z');
  const act = ev({ id: 'a-old', type: 'action-observed', body: '做过', refs: ['j-old'], ts: '2026-01-02T10:00:00Z' });
  const out = ev({ id: 'o-old', type: 'outcome-observed', body: '后来', refs: ['j-old'], ts: '2026-01-03T10:00:00Z' });
  const j2 = j('j-bare', '另一条旧判断', '2026-01-01T10:00:00Z');
  const events = [j1, act, out, j2];
  assert.equal(isFaded(events, 'j-old', { nowMs }), true, 'with-outcome 90-day old judgment faded');
  assert.equal(isFaded(events, 'j-bare', { nowMs }), true, 'bare old judgment faded');
  const pg = presentGrowth(events, { now: nowMs });
  assert.equal(pg.includes('j-old'), false, 'faded out of presentGrowth');
  assert.equal(pg.includes('j-bare'), false, 'bare faded out of presentGrowth');
  const pm = presentMaterial(events, { now: nowMs });
  assert.equal(pm.includes('旧判断'), false, 'faded out of presentMaterial');
  assert.equal(pm.includes('另一条旧判断'), false, 'bare faded out of presentMaterial');
  // 最近判断仍显示
  const recent = j('j-recent', '最近判断', '2026-04-30T10:00:00Z');
  const actR = ev({ id: 'a-recent', type: 'action-observed', body: '做过', refs: ['j-recent'], ts: '2026-04-30T11:00:00Z' });
  // 固定轨迹的呈现与复盘卡协调：本轮若会出卡则轨迹让位；这里关掉复盘卡，单独验 fade/排序口径。
  const pg2 = presentGrowth([j1, act, out, j2, recent, actR], { now: nowMs, settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(pg2.includes('j-recent'), 'recent judgment still shown');
  // fadeDays 设置改变生效：fadeDays=365 时 90 天旧判断不再淡出
  const pg3 = presentGrowth([j1, act, out], { now: nowMs, settings: { day: { growthReviewMode: 'off', growthReviewFadeDays: 365 } } });
  assert.ok(pg3.includes('j-old'), 'fadeDays setting changes fade behavior');
});

test('B-AC6 relevance: negation polarity + explicit ref priority', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const pos = j('j-pos', '要迎合别人，顺着说', '2026-01-01T10:00:00Z');
  const neg = j('j-neg', '不要迎合别人，要有自己的想法', '2026-01-02T10:00:00Z');
  const talkNeg = ev({ id: 't-neg', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '不要迎合别人', ts: '2026-01-20T10:00:00Z' });
  const relNeg = relevantGrowth([pos, neg, talkNeg], { nowMs });
  assert.ok(relNeg.some((x) => x.id === 'j-neg'), 'negated query hits negated judgment');
  // 运行时入口传 opts.now（不是 nowMs）；纯函数口径两者都认，fade 判定才用对时间。
  const relNegNow = relevantGrowth([pos, neg, talkNeg], { now: nowMs });
  assert.ok(relNegNow.some((x) => x.id === 'j-neg'), 'relevantGrowth 也认 opts.now');
  const explicit = ev({ id: 't-exp', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '随便聊聊', refs: ['j-pos'], ts: '2026-01-20T11:00:00Z' });
  const relExp = relevantGrowth([pos, explicit], { nowMs });
  assert.ok(relExp.length > 0 && relExp[0].id === 'j-pos', 'explicit ref priority');
});

test('B-AC6 sort: presentGrowth prioritizes conflict over recent', () => {
  const jc = j('j-conflict-a', '不迎合', '2026-01-01T10:00:00Z');
  const actCa = ev({ id: 'act-ca', type: 'action-observed', body: '照不迎合做了', refs: ['j-conflict-a'], ts: '2026-01-02T10:00:00Z' });
  const jcb = ev({ id: 'j-conflict-b', body: '顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-conflict-a'], ts: '2026-01-03T10:00:00Z' });
  const actCb = ev({ id: 'act-cb', type: 'action-observed', body: '照顺着说做了', refs: ['j-conflict-b'], ts: '2026-01-04T10:00:00Z' });
  const acts = [];
  for (let i = 0; i < 5; i += 1) {
    const jid = 'j-recent-' + i;
    acts.push(j(jid, '最近的判断' + i, '2026-01-10T10:00:00Z'));
    acts.push(ev({ id: 'a-' + i, type: 'action-observed', body: '做过' + i, refs: [jid], ts: '2026-01-11T10:00:00Z' }));
  }
  const events = [jc, actCa, jcb, actCb, ...acts];
  // 关掉复盘卡，单独验 presentGrowth 自身排序（冲突不被最近活跃挤出）；默认 day 模式下它会先让位给复盘卡（见 F4 协调测试）。
  const text = presentGrowth(events, { now: Date.parse('2026-01-20T10:00:00Z'), settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(text.includes('j-conflict-a') || text.includes('j-conflict-b'), 'conflict not crowded out');
});

test('B-AC9 offer isolation: unique-marker offer stays out of every content path', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-iso-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const MARKER = 'MARKER-OFFER-ISOLATION-7711';
  const now = () => new Date('2026-01-20T10:00:00Z');
  writeNote({ file, kind: 'judgment', body: '一条正常判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now, id: 'j1' });
  const offer = writeGrowthReviewOffer({ file, key: 'due:j1', refs: ['j1'], body: MARKER + ' 系统提醒文本', cardId: 'review-card:2026-01-20:0', day: '2026-01-20', now });
  assert.equal(offer.type, OFFER_TYPE);
  const events = readEvents(file);
  assert.ok(events.some((e) => isOfferEvent(e)), 'offer recorded');
  assert.equal(JSON.stringify(selfStatements(events).statements).includes(MARKER), false);
  assert.equal(presentSelf(events).includes(MARKER), false);
  assert.equal(presentGrowth(events).includes(MARKER), false);
  const rg = readGrowth(events, READER, { grants: [], now: Date.parse('2026-01-20T10:00:00Z') });
  assert.equal(JSON.stringify(rg).includes(MARKER), false);
  const recalled = perchRecall({ query: 'MARKER-OFFER-ISOLATION-7711' }, { file, reader: READER, now });
  assert.equal(recalled.ok, true);
  assert.equal(recalled.items.some((it) => JSON.stringify(it).includes(MARKER)), false, 'recall excludes offer');
  assert.equal(presentMaterial(events).includes(MARKER), false);
  assert.equal(relevantGrowth(events).some((x) => JSON.stringify(x).includes(MARKER)), false);
  assert.equal(perchRemember({ text: '判断', kind: 'judgment', stance: 'adopt', refs: [offer.id] }, { file, reader: READER, now }).why, 'bad-refs');
  assert.equal(perchRemember({ text: '判断', kind: 'judgment', stance: 'adopt', evidence_refs: [offer.id] }, { file, reader: READER, now }).why, 'bad-refs');
  assert.equal(search(events, MARKER, { limit: 10 }).results.some((r) => r.id === offer.id), false);
});

test('B-AC3/B-AC5 real entry: schedule -> write offer -> re-read (idempotent + stats reconcile)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-entry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = () => new Date('2026-01-20T10:00:00Z');
  writeNote({ file, kind: 'judgment', body: '我认下一条旧判断要回头看看', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date('2026-01-01T10:00:00Z'), id: 'j1' });
  let events = readEvents(file);
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const r = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r.offers.length, 1);
  for (const o of r.offers) writeGrowthReviewOffer({ file, key: o.key, refs: o.refs, body: o.body, cardId: o.cardId, day: o.day, now });
  events = readEvents(file);
  const stats = growthReviewStats(events, { nowMs, timeZone: 'UTC', settings: undefined });
  assert.equal(stats.candidates, 1);
  assert.equal(stats.cards, 1);
  assert.ok(stats.chars > 0);
  assert.ok(stats.tokens > 0);
  const r2 = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r2.text, '');
  const stats2 = growthReviewStats(readEvents(file), { nowMs, timeZone: 'UTC', settings: undefined });
  assert.equal(stats2.candidates, 1, 'idempotent no dup offer');
});

test('B-AC5 settings persist + take effect: save off -> no card; save budget -> applied', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-set-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'cfg');
  const w = writeSettingsStore({ root, patch: { day: { growthReviewMode: 'off' } } });
  assert.equal(w.ok, true);
  assert.equal(w.settings.day.growthReviewMode, 'off');
  const r = readSettingsStore({ root });
  assert.equal(r.ok, true);
  assert.equal(r.settings.day.growthReviewMode, 'off', 'saved and read back');
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const due = j('j-due', '我认下一条旧判断', '2026-01-01T10:00:00Z');
  assert.deepEqual(scheduleReview([due], r.settings, { nowMs, timeZone: 'UTC' }), { text: '', offers: [] }, 'off produces no card');
  const w2 = writeSettingsStore({ root, patch: { day: { growthReviewMode: 'day', growthReviewMaxChars: 200 } } });
  assert.equal(w2.ok, true);
  const r2 = readSettingsStore({ root });
  assert.equal(r2.settings.day.growthReviewMaxChars, 200);
  const s2 = scheduleReview([due], r2.settings, { nowMs, timeZone: 'UTC' });
  assert.ok(s2.text.startsWith('## 成长回看'), 'saved settings take effect at runtime');
});

test('reviewSettingsOf: defaults + valid override + bad fallback', () => {
  assert.deepEqual(reviewSettingsOf(undefined), { mode: 'day', everyTurns: 8, dailyLimit: 1, maxChars: 600, afterDays: 7, fadeDays: 90, cooldownDays: 3, maxItems: 2, maxOffers: 2 });
  const s = reviewSettingsOf({ day: { growthReviewMode: 'turn', growthReviewMaxChars: 1000, growthReviewMaxItems: 3, growthReviewDailyLimit: 2 } });
  assert.equal(s.mode, 'turn');
  assert.equal(s.maxChars, 1000);
  assert.equal(s.maxItems, 3);
  assert.equal(s.dailyLimit, 2);
  assert.equal(reviewSettingsOf({ day: { growthReviewMode: 'bogus' } }).mode, 'day', 'bad enum falls back');
});

// ───────────────── F1–F7 round-1 返工回归 ─────────────────

test('F1 offer isolation counts: overview / memory-status / today / growth / search / catalog / slice / sources / bodies / query-period', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-f1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const MARKER = 'MARKER-OFFER-ALLSURFACES-9042';
  writeNote({ file, kind: 'judgment', body: '一条正常判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date('2026-01-20T09:00:00Z'), id: 'j1' });
  const offer = writeGrowthReviewOffer({ file, key: 'due:j1', refs: ['j1'], body: MARKER + ' 系统提醒文本', cardId: 'review-card:2026-01-20:0', day: '2026-01-20', now: () => new Date('2026-01-20T10:00:00Z') });
  const events = readEvents(file);
  const nowMs = Date.parse('2026-01-20T12:00:00Z');
  assert.equal(events.length, 2);
  // filterVisible 默认不给 offer；只有 review scheduler 显式 includeOffers 才拿得到（B3）。
  assert.equal(visibilityFilter(READER, events, { now: nowMs }).some(isOfferEvent), false);
  assert.equal(visibilityFilter(READER, events, { now: nowMs, includeOffers: true }).filter(isOfferEvent).length, 1);
  // overview / memory-status：events / byAction 只计 judgment（不是 2）。
  const ov = readOverview(events, READER, { now: nowMs });
  assert.equal(ov.ok, true);
  assert.equal(ov.overview.events, 1, 'overview.events 只计 judgment');
  assert.equal(ov.overview.byAction.think, 1, 'overview.byAction.think 只计 judgment');
  const ms = readMemoryStatus(events, READER, { now: nowMs });
  assert.equal(ms.ok, true);
  assert.equal(ms.overview.events, 1, 'memory-status overview.events 只计 judgment');
  assert.equal(ms.overview.byAction.think, 1, 'memory-status overview.byAction.think 只计 judgment');
  assert.equal(JSON.stringify(ms).includes(MARKER), false);
  // today：items 不含 offer 行。
  const today = readToday(events, READER, { date: '2026-01-20', timeZone: 'UTC', now: nowMs });
  assert.equal(today.ok, true);
  assert.deepEqual(today.items.map((x) => x.id), ['j1']);
  assert.equal(JSON.stringify(today).includes(MARKER), false);
  // overview 搜索：搜不到 offer 正文；正常判断仍可搜到。
  const os = readOverviewSearch(events, MARKER, READER, { now: nowMs });
  assert.equal(os.ok, true);
  assert.equal(os.items.length, 0, 'overview search 不命中 offer');
  const os2 = readOverviewSearch(events, '一条正常判断', READER, { now: nowMs });
  assert.equal(os2.ok, true);
  assert.ok(os2.items.some((it) => it.excerpt.includes('一条正常判断')), '正常判断仍可搜到');
  // readGrowth：计数不是只查 marker。
  const rg = readGrowth(events, READER, { grants: [], now: nowMs });
  assert.equal(rg.ok, true);
  assert.equal(rg.events, 1, 'readGrowth.events 只计 judgment');
  assert.equal(rg.byAction.think, 1, 'readGrowth.byAction.think 只计 judgment');
  assert.equal(JSON.stringify(rg).includes(MARKER), false);
  // 目录 / 星图切片 / 星图显示：offer 节点与计数都不出现。
  const cat = readCatalog(events, READER, { now: nowMs });
  assert.equal(cat.ok, true);
  assert.equal(JSON.stringify(cat).includes(MARKER), false);
  const slice = readGraphSlice(events, READER, { date: '2026-01-20', timeZone: 'UTC', now: nowMs });
  assert.equal(slice.ok, true);
  assert.equal(slice.nodes.some((n) => n.id === offer.id), false, 'graph slice 无 offer 节点');
  assert.ok(slice.nodes.some((n) => n.id === 'j1'));
  const disp = readGraphDisplay(events, READER, { date: '2026-01-20', timeZone: 'UTC', now: nowMs });
  assert.equal(disp.ok, true);
  assert.equal(disp.nodes.some((n) => n.id === offer.id), false, 'graph display 无 offer 节点');
  assert.equal(JSON.stringify(disp).includes(MARKER), false);
  // 来源 / 正文 / 查询期（含 allowedScopes 分支）：按 offer id 或 marker 都拿不到。
  const src = readSources(events, [offer.id, 'j1'], READER, { now: nowMs });
  assert.equal(src.ok, true);
  assert.deepEqual(src.missing, [offer.id]);
  assert.deepEqual(src.items.map((x) => x.id), ['j1']);
  const bodies = readBodies(events, [offer.id], READER, { now: nowMs });
  assert.equal(bodies.ok, true);
  assert.equal(bodies.items.length, 0);
  assert.deepEqual(bodies.missing, [offer.id]);
  for (const opts of [{ now: nowMs }, { now: nowMs, allowedScopes: ['public', 'owner'] }]) {
    const qp = runQueryPeriod(events, READER, MARKER, opts);
    assert.equal(qp.ok, true);
    assert.equal(qp.past.matches.some((m) => m.id === offer.id), false, 'query-period past 不含 offer');
    assert.equal(qp.names.hits.some((h) => h.id === offer.id), false, 'query-period names 不含 offer');
  }
  const qpNormal = runQueryPeriod(events, READER, '一条正常判断', { now: nowMs });
  assert.equal(qpNormal.ok, true);
  assert.ok(qpNormal.past.matches.some((m) => m.id === 'j1'), '正常判断仍可被查询期检索');
  // 其余只读面（日记 / 心里话）同样不含 offer。
  const diaries = readDiaries(events, READER, { now: nowMs });
  assert.equal(diaries.ok, true);
  assert.deepEqual(diaries.items, [], 'offer 不进日记清单');
  const affect = affectPresentation(events, READER, { now: nowMs });
  assert.equal(affect.ok, true);
  assert.equal(JSON.stringify(affect).includes(MARKER), false, 'offer 不进心里话呈现');
});

test('F2 legacy evidence/counter refs pointing at offers are ignored on read side', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const MARK_E = 'MARKER-OFFER-EVIDENCE-111';
  const MARK_C = 'MARKER-OFFER-COUNTER-222';
  const offE = ev({ id: 'offer-e', type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: MARK_E, ts: '2026-01-04T10:00:00Z', tags: ['growth-review-offer', 'growth-review-offer:due:j-e'] });
  const offC = ev({ id: 'offer-c', type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: MARK_C, ts: '2026-01-04T10:01:00Z', tags: ['growth-review-offer', 'growth-review-offer:due:j-e'] });
  const j1 = j('j-e', '旧判断原文', '2026-01-01T10:00:00Z', { evidence_refs: ['offer-e'], counterevidence_refs: ['offer-c'] });
  const act = ev({ id: 'a-e', type: 'action-observed', body: '按它做过', refs: ['j-e'], ts: '2026-01-02T10:00:00Z' });
  const out = ev({ id: 'o-e', type: 'outcome-observed', body: '后来有后果', refs: ['j-e'], ts: '2026-01-03T10:00:00Z' });
  const events = [j1, act, out, offE, offC];
  // P5-A 语义变化：有晚于判断的新 outcome 时，结果回看优先于到期回看（同判断不重复占位），key 为 outcome:<judgment>:<outcome>。
  const result = reviewCandidates(events, { nowMs }).find((c) => c.key === 'outcome:j-e:o-e');
  assert.ok(result, 'result-review candidate replaces due');
  assert.equal(reviewCandidates(events, { nowMs }).some((c) => c.key === 'due:j-e'), false, 'no duplicate due placement');
  assert.equal(result.block.includes(MARK_E), false, 'evidence→offer 正文不展示');
  assert.equal(result.block.includes(MARK_C), false, 'counterevidence→offer 正文不展示');
  assert.equal(result.block.includes('依据：'), false, '不把 offer 当依据');
  assert.equal(result.block.includes('反证：'), false, '不把 offer 当反证');
  assert.ok(result.block.includes('旧判断原文'), '原判断仍在');
  const pg = presentGrowth(events, { now: nowMs, settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(pg.includes('旧判断原文'));
  assert.equal(pg.includes(MARK_E), false, 'presentGrowth evidence 不展示 offer');
  assert.equal(pg.includes(MARK_C), false, 'presentGrowth counterevidence 不展示 offer');
  assert.equal(pg.includes('依据：'), false);
  assert.equal(pg.includes('反证：'), false);
  // P5-A 加固：结果回看 block 本身没有依据字段，不能只靠它形成空真；另用 due / pending 候选直接验 evidence/counter refs 指向 offer 的过滤。
  const validEv = ev({ id: 'ev-valid-f2', type: 'utterance', body: '有效依据正文F2', ts: '2026-01-01T09:00:00Z' });
  const jDue2 = j('j-e-due2', '到期判断原文', '2026-01-01T10:00:00Z', { evidence_refs: ['offer-e', 'ev-valid-f2'], counterevidence_refs: ['offer-c'] });
  const due2 = reviewCandidates([...events, validEv, jDue2], { nowMs }).find((c) => c.key === 'due:j-e-due2');
  assert.ok(due2, 'due candidate exists');
  assert.ok(due2.block.includes('依据：') && due2.block.includes('有效依据正文F2'), 'valid evidence still shown');
  assert.equal(due2.block.includes(MARK_E), false, 'due evidence→offer 正文不展示');
  assert.equal(due2.block.includes(MARK_C), false, 'due counterevidence→offer 正文不展示');
  assert.equal(due2.block.includes('反证：'), false, 'due 不把 offer 当反证');
  const jPend2 = j('j-e-pend2', '待补判断原文', '2026-01-10T10:00:00Z', { evidence_refs: ['offer-e', 'ev-valid-f2'], counterevidence_refs: ['offer-c'] });
  const actPend2 = ev({ id: 'a-e-pend2', type: 'action-observed', body: '按它做过', refs: ['j-e-pend2'], ts: '2026-01-11T10:00:00Z' });
  const pend2 = reviewCandidates([...events, validEv, jPend2, actPend2], { nowMs }).find((c) => c.key === 'pending:j-e-pend2');
  assert.ok(pend2, 'pending candidate exists');
  assert.ok(pend2.block.includes('依据：') && pend2.block.includes('有效依据正文F2'), 'pending valid evidence still shown');
  assert.equal(pend2.block.includes(MARK_E), false, 'pending evidence→offer 正文不展示');
  assert.equal(pend2.block.includes(MARK_C), false, 'pending counterevidence→offer 正文不展示');
  assert.equal(pend2.block.includes('反证：'), false, 'pending 不把 offer 当反证');
  // 矛盾两侧同样过滤旧 refs → offer。
  const ca = j('j-ca-x', '不迎合别人', '2026-01-01T10:00:00Z', { evidence_refs: ['offer-e'] });
  const cb = ev({ id: 'j-cb-x', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-ca-x'], counterevidence_refs: ['offer-c'], ts: '2026-01-03T10:00:00Z' });
  const cc = reviewCandidates([ca, cb, offE, offC], { nowMs }).find((c) => c.kind === 'conflict');
  assert.ok(cc);
  assert.equal(cc.block.includes(MARK_E), false);
  assert.equal(cc.block.includes(MARK_C), false);
  assert.equal(cc.block.includes('依据：'), false);
  assert.equal(cc.block.includes('反证：'), false);
});

test('F3 refined currentness in reviewCandidates/card: due/pending use effectiveBody (not pre-revision text)', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const a = j('j-coffee', '我喜欢咖啡', '2026-01-01T10:00:00Z');
  const ref = ev({ id: 'r-coffee', type: 'revise', action: 'think', body: '其实我更喜欢茶', refs: ['j-coffee'], tags: ['refined'], ts: '2026-01-02T10:00:00Z' });
  const cands = reviewCandidates([a, ref], { nowMs });
  assert.equal(cands.length, 1, 'only due (revised, not pending)');
  const due = cands[0];
  assert.equal(due.key, 'due:j-coffee');
  assert.ok(due.block.includes('其实我更喜欢茶'), '现行表述');
  assert.equal(due.block.includes('我喜欢咖啡'), false, '修订前旧文不出现');
  const r = scheduleReview([a, ref], undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(r.text.includes('其实我更喜欢茶'), '卡用现行表述');
  assert.equal(r.text.includes('我喜欢咖啡'), false, '卡不含修订前旧文');
  assert.equal(r.offers[0].body.includes('其实我更喜欢茶'), true);
});

test('F4 same-turn coordination: a judgment on the review card yields in presentGrowth (no duplicate; not lost when card off)', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = j('j-due-dup', '到期判断原文', '2026-01-01T10:00:00Z');
  const act = ev({ id: 'a-dup', type: 'action-observed', body: '按它做过', refs: ['j-due-dup'], ts: '2026-01-02T10:00:00Z' });
  const out = ev({ id: 'o-dup', type: 'outcome-observed', body: '后来有后果', refs: ['j-due-dup'], ts: '2026-01-03T10:00:00Z' });
  const events = [jd, act, out];
  const card = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  assert.ok(card.text.includes('j-due-dup'), 'this turn card shows the judgment');
  const growth = presentGrowth(events, { now: nowMs, timeZone: 'UTC' });
  assert.equal(growth.includes('j-due-dup'), false, '同轮已进卡 → 成长轨迹让位');
  // 卡关掉时轨迹仍展示（不是永久丢）。
  const growthOff = presentGrowth(events, { now: nowMs, timeZone: 'UTC', settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(growthOff.includes('j-due-dup'), '复盘卡关闭时仍可在成长轨迹看到');
});

test('F4 card dedup: conflict covers both judgments (no conflict + due/pending duplicates); growth yields', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const ca = j('j-f4-a', '不迎合别人', '2026-01-01T10:00:00Z');
  const actA = ev({ id: 'a-f4-a', type: 'action-observed', body: '照不迎合做了', refs: ['j-f4-a'], ts: '2026-01-02T10:00:00Z' });
  const cb = ev({ id: 'j-f4-b', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-f4-a'], ts: '2026-01-03T10:00:00Z' });
  const events = [ca, actA, cb];
  const keys = reviewCandidates(events, { nowMs }).map((c) => c.key);
  assert.ok(keys.includes('conflict:j-f4-b:j-f4-a'));
  assert.equal(keys.includes('due:j-f4-a'), false, 'conflict 已覆盖，不重复 due');
  assert.equal(keys.includes('pending:j-f4-a'), false, 'conflict 已覆盖，不重复 pending');
  assert.equal(keys.includes('due:j-f4-b'), false, 'conflict 已覆盖，不重复 due');
  const settings = { day: { growthReviewMaxItems: 2, growthReviewMaxChars: 600 } };
  const card = scheduleReview(events, settings, { nowMs, timeZone: 'UTC' });
  assert.ok(card.text.startsWith('## 成长回看'));
  assert.equal(card.text.split('j-f4-a').length - 1, 1, 'j-f4-a 在卡内只出现一次');
  assert.equal(card.text.split('j-f4-b').length - 1, 1, 'j-f4-b 在卡内只出现一次');
  const growth = presentGrowth(events, { now: nowMs, timeZone: 'UTC', settings });
  assert.equal(growth.includes('j-f4-a'), false, 'same turn growth 不再占位');
  assert.equal(growth.includes('j-f4-b'), false);
});

test('F5 global priority: conflict → pending → result-review → due → missed; budget-1 keeps pending, leftover stays in growth', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jDue = j('j-due-ord', '到期判断原文', '2026-01-01T10:00:00Z');
  const aDue = ev({ id: 'a-due-ord', type: 'action-observed', body: '照它做过', refs: ['j-due-ord'], ts: '2026-01-02T10:00:00Z' });
  const oDue = ev({ id: 'o-due-ord', type: 'outcome-observed', body: '后来有后果', refs: ['j-due-ord'], ts: '2026-01-03T10:00:00Z' });
  const jPend = j('j-pend-ord', '待补后果判断原文', '2026-01-10T10:00:00Z');
  const aPend = ev({ id: 'a-pend-ord', type: 'action-observed', body: '照它做了', refs: ['j-pend-ord'], ts: '2026-01-11T10:00:00Z' });
  const events = [jDue, aDue, oDue, jPend, aPend];
  const cands = reviewCandidates(events, { nowMs });
  const keys = cands.map((c) => c.key);
  // P5-A 语义变化：j-due-ord 已有新结果 o-due-ord → 生成 outcome 候选并取代 due（同判断不重复占位）。
  assert.deepEqual(keys, ['pending:j-pend-ord', 'outcome:j-due-ord:o-due-ord'], 'pending 全局排在结果回看前');
  const strict = { day: { growthReviewMaxItems: 1, growthReviewMaxChars: 260 } };
  const card = renderReviewCard(cands, strict);
  assert.deepEqual(card.accepted.map((c) => c.key), ['pending:j-pend-ord'], '预算 1 条时保留 pending，不先放 due');
  assert.ok(card.text.includes('待补后果'));
  assert.equal(card.text.includes('j-due-ord'), false);
  assert.ok(Array.from(card.text).length <= 260);
  const sr = scheduleReview(events, strict, { nowMs, timeZone: 'UTC' });
  assert.deepEqual(sr.offers.map((o) => o.key), ['pending:j-pend-ord'], 'scheduler 同样先 pending');
  const growth = presentGrowth(events, { now: nowMs, timeZone: 'UTC', settings: strict });
  assert.equal(growth.includes('j-pend-ord'), false, 'pending 在卡上 → 轨迹让位');
  assert.ok(growth.includes('j-due-ord'), 'due 被预算挤出卡后仍在成长轨迹里被看到（B6 不被永久挤出）');
  // 四类全局顺序：conflict 最先，missed 最后（missed 不属 presentGrowth 四档，放最低）。
  const cA = j('j-ord-ca', '不迎合', '2026-01-01T10:00:00Z');
  const cB = ev({ id: 'j-ord-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-ord-ca'], ts: '2026-01-02T10:00:00Z' });
  const teach = ev({ id: 'o-ord', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '以后要有自己的想法', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = ev({ id: 'h-ord', type: 'utterance', action: 'say', body: '记住了，我会改', ts: '2026-01-19T10:00:05Z' });
  const allKeys = reviewCandidates([cA, cB, jDue, aDue, oDue, jPend, aPend, teach, ack], { nowMs }).map((c) => c.key);
  assert.ok(allKeys.indexOf('conflict:j-ord-cb:j-ord-ca') < allKeys.indexOf('pending:j-pend-ord'));
  assert.ok(allKeys.indexOf('pending:j-pend-ord') < allKeys.indexOf('outcome:j-due-ord:o-due-ord'));
  assert.ok(allKeys.indexOf('outcome:j-due-ord:o-due-ord') < allKeys.indexOf('missed:o-ord'));
});

test('F6 cadence: turn threshold (7 no / 8 yes), cooldown (2d no / 3d yes), dailyLimit (1 no 2nd / 2 yes)', () => {
  const DAY = 86400000;
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const offerSynthetic = (key, ts, id) => ev({ id, type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: '旧候选块', refs: [key.slice(4)], tags: ['growth-review-offer', 'growth-review-offer:' + key, 'growth-review-card:review-card:' + ts.slice(0, 10) + ':0'], ts });
  // turn：距上次 offer 后 7 条新非她发言不够 8；第 8 条才可出卡。
  const dueT = j('j-turn', '轮次判断', '2026-01-01T10:00:00Z');
  const prevT = offerSynthetic('due:j-turn', '2026-01-10T10:00:00Z', 'offer:due:j-turn:2026-01-10');
  const sees = (n) => Array.from({ length: n }, (_, i) => ev({ id: 'see-turn-' + i, type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: '随便看看' + i, ts: '2026-01-11T10:00:00Z' }));
  const turnS = { day: { growthReviewMode: 'turn', growthReviewEveryTurns: 8, growthReviewCooldownDays: 3 } };
  assert.equal(scheduleReview([dueT, prevT, ...sees(7)], turnS, { nowMs, timeZone: 'UTC' }).text, '', '7 条新非她发言不够 8 条门槛');
  const r8 = scheduleReview([dueT, prevT, ...sees(8)], turnS, { nowMs, timeZone: 'UTC' });
  assert.ok(r8.text.startsWith('## 成长回看'), '8 条达到 turn 门槛');
  assert.equal(r8.offers[0].key, 'due:j-turn');
  // cooldown：上次 01-18，01-20（2 天）不出；01-21（满 3 天）可出。
  const jCool = j('j-cool', '冷却判断', '2026-01-01T10:00:00Z');
  const prevCool = offerSynthetic('due:j-cool', '2026-01-18T10:00:00Z', 'offer:due:j-cool:2026-01-18');
  const coolS = { day: { growthReviewCooldownDays: 3 } };
  assert.equal(scheduleReview([jCool, prevCool], coolS, { nowMs, timeZone: 'UTC' }).text, '', '2 天冷却中');
  assert.ok(scheduleReview([jCool, prevCool], coolS, { nowMs: nowMs + DAY, timeZone: 'UTC' }).text.startsWith('## 成长回看'), '满 3 天冷却后可再次提醒');
  // dailyLimit：maxItems=1 时第一张只放 d1；当日第二张被 dailyLimit=1 挡住，=2 时放 d2。
  const d1 = j('j-dl1', '日限判断一', '2026-01-01T10:00:00Z');
  const d2 = j('j-dl2', '日限判断二', '2026-01-02T10:00:00Z');
  const one = scheduleReview([d1, d2], { day: { growthReviewMaxItems: 1, growthReviewDailyLimit: 1 } }, { nowMs, timeZone: 'UTC' });
  assert.equal(one.offers.length, 1);
  assert.equal(one.offers[0].key, 'due:j-dl1');
  const o1 = ev({ id: 'offer:' + one.offers[0].key + ':2026-01-20', type: OFFER_TYPE, action: 'think', source: { kind: 'system', person_id: null }, body: one.offers[0].body, refs: one.offers[0].refs, tags: ['growth-review-offer', 'growth-review-offer:' + one.offers[0].key, 'growth-review-card:' + one.offers[0].cardId], ts: '2026-01-20T10:00:00Z' });
  assert.equal(scheduleReview([d1, d2, o1], { day: { growthReviewMaxItems: 1, growthReviewDailyLimit: 1 } }, { nowMs, timeZone: 'UTC' }).text, '', 'dailyLimit=1 当日第二张不出');
  const two = scheduleReview([d1, d2, o1], { day: { growthReviewMaxItems: 1, growthReviewDailyLimit: 2 } }, { nowMs, timeZone: 'UTC' });
  assert.equal(two.offers.length, 1, 'dailyLimit=2 当日第二张可出');
  assert.equal(two.offers[0].key, 'due:j-dl2', '第二张是另一条候选');
});

test('F6 settings saved -> presentL2RestPrompt real entry: off no card/offer, day writes offer, repeat is idempotent', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '真实入口判断要回头看看', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-real' });
  const cfg = { ledgerFile: file, settingsRoot: root, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMode: 'off' } } }).ok, true);
  assert.equal(presentL2RestPrompt('growth-nudge', cfg), '', '保存 off 后真实入口不出卡');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 0, 'off 不写 offer');
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMode: 'day' } } }).ok, true);
  const text = presentL2RestPrompt('growth-nudge', cfg);
  assert.ok(text.startsWith('## 成长回看'), '保存 day 后真实入口出卡');
  assert.ok(text.includes('j-real'));
  let offers = readEvents(file).filter(isOfferEvent);
  assert.equal(offers.length, 1, '真实入口写 1 条 offer');
  assert.deepEqual(offers[0].refs, ['j-real']);
  assert.equal(offers[0].source.kind, 'system');
  assert.equal(presentL2RestPrompt('growth-nudge', cfg), '', '同日再次调用幂等不出第二张');
  offers = readEvents(file).filter(isOfferEvent);
  assert.equal(offers.length, 1, '重复调用不重复写 offer');
});

test('F4 real entry: presentL2RestPrompt growth + growth-nudge same turn do not duplicate (order-independent)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-real-dup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '真实入口重复判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-real-dup' });
  writeNote({ file, kind: 'action-observed', body: '照它做过', refs: ['j-real-dup'], audience: OWNER_AUD, now: () => new Date(now - 9 * 86400000), id: 'a-real-dup' });
  writeNote({ file, kind: 'outcome-observed', body: '后来有后果', refs: ['j-real-dup'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-real-dup' });
  const cfg = { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const growth = presentL2RestPrompt('growth', cfg);
  const nudge = presentL2RestPrompt('growth-nudge', cfg);
  assert.ok(nudge.includes('j-real-dup'), '本轮复盘卡展示该判断');
  assert.equal(growth.includes('j-real-dup'), false, '同轮 growth 让位（不重复）');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1);
  // 同日第二轮：dailyLimit 1 卡已用掉 → nudge 空；growth 也不再把当日已上卡的 judgment 重复摆出。
  const growth2 = presentL2RestPrompt('growth', cfg);
  const nudge2 = presentL2RestPrompt('growth-nudge', cfg);
  assert.equal(nudge2, '', '同日不再出第二张卡');
  assert.equal(growth2.includes('j-real-dup'), false, '当日已上卡的 judgment 轨迹继续让位');
  // 反序（先 nudge 写 offer，再 growth）：仍不重复。
  const dir2 = mkdtempSync(join(tmpdir(), 'perch-gr-real-dup2-'));
  t.after(() => rmSync(dir2, { recursive: true, force: true }));
  const file2 = join(dir2, 'events.jsonl');
  writeNote({ file: file2, kind: 'judgment', body: '反序重复判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-real-dup2' });
  writeNote({ file: file2, kind: 'action-observed', body: '照它做过', refs: ['j-real-dup2'], audience: OWNER_AUD, now: () => new Date(now - 9 * 86400000), id: 'a-real-dup2' });
  writeNote({ file: file2, kind: 'outcome-observed', body: '后来有后果', refs: ['j-real-dup2'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-real-dup2' });
  const cfg2 = { ledgerFile: file2, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const nudgeFirst = presentL2RestPrompt('growth-nudge', cfg2);
  const growthAfter = presentL2RestPrompt('growth', cfg2);
  assert.ok(nudgeFirst.includes('j-real-dup2'));
  assert.equal(growthAfter.includes('j-real-dup2'), false, '先 nudge 后 growth 也不重复');
});

test('F7 cost source: growthReviewStats.chars/tokens == whole card text (title/bullets/newlines) and budget balance', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-cost-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  writeNote({ file, kind: 'judgment', body: '成本对账判断一', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date('2026-01-01T10:00:00Z'), id: 'jc-1' });
  writeNote({ file, kind: 'judgment', body: '成本对账判断二', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date('2026-01-02T10:00:00Z'), id: 'jc-2' });
  let events = readEvents(file);
  const card = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(card.offers.length, 2, 'default 2 items');
  for (const o of card.offers) writeGrowthReviewOffer({ file, key: o.key, refs: o.refs, body: o.body, cardId: o.cardId, day: o.day, now: () => new Date(nowMs) });
  events = readEvents(file);
  const stats = growthReviewStats(events, { nowMs, timeZone: 'UTC', settings: undefined });
  const whole = Array.from(card.text).length;
  assert.equal(stats.cards, 1);
  assert.equal(stats.candidates, 2);
  assert.equal(stats.chars, whole, 'chars 按整卡文本（含标题 / - / 换行）');
  assert.equal(stats.tokens, estimateTokens(card.text), 'tokens 同源');
  const sumBlocks = card.offers.reduce((n, o) => n + Array.from(o.body).length, 0);
  assert.ok(stats.chars > sumBlocks, '不是只累加候选 block');
  assert.equal(stats.chars, Array.from(reviewCardTextOf(card.offers.map((o) => o.body))).length);
  assert.equal(stats.maxChars, 600);
  assert.equal(stats.dailyLimit, 1);
  assert.equal(stats.budgetChars, 600);
  assert.equal(stats.remainingCards, 0);
  assert.equal(stats.remainingChars, 600 - stats.chars);
  assert.equal(stats.remainingCardChars, 600 - stats.chars);
  // 多卡 / dailyLimit=2：今日余额按总量；单卡余额按最近一张卡。
  const nowMs2 = Date.parse('2026-01-21T10:00:00Z');
  writeGrowthReviewOffer({ file, key: 'due:jc-1', refs: ['jc-1'], body: '第一张卡的一条候选', cardId: 'review-card:2026-01-21:0', day: '2026-01-21', now: () => new Date('2026-01-21T09:00:00Z') });
  writeGrowthReviewOffer({ file, key: 'due:jc-2', refs: ['jc-2'], body: '第二张卡的一条候选', cardId: 'review-card:2026-01-21:1', day: '2026-01-21', now: () => new Date('2026-01-21T09:05:00Z') });
  const evs2 = readEvents(file);
  const stats2 = growthReviewStats(evs2, { nowMs: nowMs2, timeZone: 'UTC', settings: { day: { growthReviewMaxChars: 400, growthReviewDailyLimit: 2 } } });
  const t1 = reviewCardTextOf(['第一张卡的一条候选']);
  const t2 = reviewCardTextOf(['第二张卡的一条候选']);
  assert.equal(stats2.cards, 2);
  assert.equal(stats2.candidates, 2);
  assert.equal(stats2.chars, Array.from(t1).length + Array.from(t2).length);
  assert.equal(stats2.tokens, estimateTokens(t1) + estimateTokens(t2));
  assert.equal(stats2.budgetChars, 800);
  assert.equal(stats2.remainingCards, 0);
  assert.equal(stats2.remainingChars, 800 - stats2.chars);
  assert.equal(stats2.remainingCardChars, 400 - Array.from(t2).length, '单卡剩余按最近一张卡');
});

test('F7 reviewCost route: GET /perch/api/settings returns today cost reconciled with offer ledger + budget fields', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-cost-route-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMaxChars: 500, growthReviewDailyLimit: 2 } } }).ok, true);
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  writeGrowthReviewOffer({ file, key: 'due:jc-r', refs: ['jc-r'], body: '成本行的候选块', cardId: 'review-card:' + day + ':0', day, now: () => now });
  const routes = [];
  const ctx = {
    webServer: { register(r) { routes.push(r); return () => {}; } },
    tools: { register() { return () => {}; }, guard() { return () => {}; } },
    systemPrompt: { section() { return () => {}; }, context() { return () => {}; } },
    on() { return () => {}; }, get() {}, effect(fn) { return fn(); },
  };
  apply(ctx, { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, settingsRoot: root, ownerId: '900000001', capabilities: {}, timeZone: 'UTC' });
  const settingsRoute = routes.find((r) => r && r.path === '/perch/api/settings');
  assert.ok(settingsRoute, 'settings route registered');
  const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k] = v; }, end(c) { this.body = String(c); } };
  await settingsRoute.handler({ method: 'GET', url: '/perch/api/settings' }, res);
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.ok(body.reviewCost, 'GET settings returns reviewCost');
  const expected = growthReviewStats(readEvents(file), { nowMs: Date.now(), timeZone: 'UTC', settings: body.settings });
  assert.equal(body.reviewCost.chars, expected.chars);
  assert.equal(body.reviewCost.chars, Array.from(reviewCardTextOf(['成本行的候选块'])).length, '成本=整卡文本');
  assert.equal(body.reviewCost.cards, 1);
  assert.equal(body.reviewCost.candidates, 1);
  assert.equal(body.reviewCost.maxChars, 500);
  assert.equal(body.reviewCost.dailyLimit, 2);
  assert.equal(body.reviewCost.budgetChars, 1000);
  assert.equal(body.reviewCost.remainingCards, 1);
  assert.equal(body.reviewCost.remainingChars, 1000 - body.reviewCost.chars);
  assert.equal(body.reviewCost.remainingCardChars, 500 - body.reviewCost.chars);
});

// ───────────────── B-AC8 真缺陷修复：DSH 同一步 assemble(toolStep) → refresh(无 toolStep) 双次求值 ─────────────────

test('B-AC8 fix direct: assemble(toolStep) returns the card without writing offer; refresh returns same text and writes 1 offer; next step empty', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-ac8-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '咖啡不是一句喜欢就说得完的（B-AC8 旧判断）', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-ac8' });
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMode: 'day' } } }).ok, true);
  const cfg = { ledgerFile: file, settingsRoot: root, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const assembleCtx = { agent: { id: 'her-ac8' }, session: { id: 'her-ac8' }, scope: {}, modelSelection: {}, toolStep: { id: 'ts-1' } };
  const refreshCtx = { agent: { id: 'her-ac8' }, session: { id: 'her-ac8' }, scope: {}, modelSelection: {} };
  // 第一次（assemble，带 toolStep）：返回卡文本，但绝不写 offer。
  const first = presentL2RestPrompt('growth-nudge', cfg, assembleCtx);
  assert.ok(first.startsWith('## 成长回看'), 'assemble 阶段要返回复盘卡文本');
  assert.ok(first.includes('j-ac8') && first.includes('到期回看'));
  assert.equal(readEvents(file).filter(isOfferEvent).length, 0, 'assemble 阶段不写 offer');
  // 第二次（refresh，无 toolStep）：ledger 仍无本步 offer → 同一张卡；文本定稿后再写 1 条 offer。
  const second = presentL2RestPrompt('growth-nudge', cfg, refreshCtx);
  assert.equal(second, first, 'refresh 必须返回与 assemble 相同的卡');
  let offers = readEvents(file).filter(isOfferEvent);
  assert.equal(offers.length, 1, 'refresh 才写 offer');
  assert.deepEqual(offers[0].refs, ['j-ac8']);
  assert.equal(offers[0].source.kind, 'system');
  // 第三步起（下一 step）：offer 已存在 → 按日预算不再出卡、不重复写 offer。
  assert.equal(presentL2RestPrompt('growth-nudge', cfg, assembleCtx), '', '下一 step assemble 不再出卡');
  assert.equal(presentL2RestPrompt('growth-nudge', cfg, refreshCtx), '', '下一 step refresh 也不出卡');
  offers = readEvents(file).filter(isOfferEvent);
  assert.equal(offers.length, 1, '下一 step 不重复写 offer');
});

test('B-AC8 fix registered text: registerL2RestPrompt forwards context; assemble→refresh→next step via registered dynamic context', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-ac8-reg-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = Date.now();
  // 绑定 her-ac8 会话（isPerchSessionContext 依据 rooms 的 active 绑定）。
  mkdirSync(join(dir, 'rooms'), { recursive: true });
  writeFileSync(join(dir, 'rooms', 'rooms.json'), JSON.stringify({
    version: 1,
    rows: [{ scope: 'perch-main', sessionId: 'her-ac8', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }],
    inbox: {},
  }));
  writeNote({ file, kind: 'judgment', body: '注册入口也要看到复盘卡（B-AC8 注册回归）', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-ac8-reg' });
  assert.equal(writeSettingsStore({ root: dir, patch: { day: { growthReviewMode: 'day' } } }).ok, true);
  const cfg = { ledgerFile: file, settingsRoot: dir, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const defs = [];
  const ctx = { systemPrompt: { context(def) { defs.push(def); return () => {}; } } };
  const off = registerL2RestPrompt(ctx, cfg);
  assert.equal(typeof off, 'function');
  const def = defs.find((d) => d && d.name === 'perch:growth-nudge');
  assert.ok(def, 'perch:growth-nudge 动态 context 已注册');
  assert.equal(typeof def.text, 'function');
  const assemble = { session: { id: 'her-ac8' }, agent: { id: 'her-ac8' }, scope: {}, modelSelection: {}, toolStep: { id: 'ts-reg' } };
  const refresh = { session: { id: 'her-ac8' }, agent: { id: 'her-ac8' }, scope: {}, modelSelection: {} };
  const first = def.text(assemble);
  assert.ok(first.startsWith('## 成长回看'), '注册 text 的 assemble 阶段返回卡');
  assert.ok(first.includes('j-ac8-reg'));
  assert.equal(readEvents(file).filter(isOfferEvent).length, 0, '注册 text 的 assemble 阶段不写 offer');
  const second = def.text(refresh);
  assert.equal(second, first, '注册 text 的 refresh 返回同一张卡');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1, '注册 text 的 refresh 写 1 条 offer');
  assert.equal(def.text(assemble), '', '下一 step assemble 空卡');
  assert.equal(def.text(refresh), '', '下一 step refresh 空卡');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1, '下一 step 不重复写 offer');
  // 非她会话仍空（context.session 不属绑定）。
  assert.equal(def.text({ session: { id: 'other-session' }, toolStep: { id: 'x' } }), '');
});

test('B-AC8 fix direct no-context: 直接调用 presentL2RestPrompt（无 context）保持原语义，立即返回卡并写 offer', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-ac8-direct-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '无 context 直接调用仍要出卡（B-AC8 direct）', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-ac8-direct' });
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMode: 'day' } } }).ok, true);
  const cfg = { ledgerFile: file, settingsRoot: root, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const text = presentL2RestPrompt('growth-nudge', cfg);
  assert.ok(text.startsWith('## 成长回看'));
  assert.ok(text.includes('j-ac8-direct'));
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1, '无 context 直接调用仍写 offer');
  assert.equal(presentL2RestPrompt('growth-nudge', cfg), '', '同日再次直接调用不再出卡');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1);
});

test('B-AC8 fix full prompt: growth+nudge assemble then growth+nudge refresh → admitted text is the card, growth yields both passes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gr-ac8-full-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const root = join(dir, 'cfg');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '完整提示双次求值也要看到复盘卡', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-ac8-full' });
  writeNote({ file, kind: 'action-observed', body: '照它做过', refs: ['j-ac8-full'], audience: OWNER_AUD, now: () => new Date(now - 9 * 86400000), id: 'a-ac8-full' });
  writeNote({ file, kind: 'outcome-observed', body: '后来有后果', refs: ['j-ac8-full'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-ac8-full' });
  assert.equal(writeSettingsStore({ root, patch: { day: { growthReviewMode: 'day' } } }).ok, true);
  const cfg = { ledgerFile: file, settingsRoot: root, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const assembleCtx = { agent: { id: 'her-ac8' }, session: { id: 'her-ac8' }, scope: {}, modelSelection: {}, toolStep: { id: 'ts-full' } };
  const refreshCtx = { agent: { id: 'her-ac8' }, session: { id: 'her-ac8' }, scope: {}, modelSelection: {} };
  // assemble：先 growth 再 nudge（与注册 order 131/132 一致）。
  const g1 = presentL2RestPrompt('growth', cfg, assembleCtx);
  const n1 = presentL2RestPrompt('growth-nudge', cfg, assembleCtx);
  assert.ok(n1.startsWith('## 成长回看') && n1.includes('j-ac8-full'), 'assemble 的 nudge 有复盘卡');
  assert.equal(g1.includes('j-ac8-full'), false, 'assemble 的 growth 让位（不重复）');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 0, 'assemble 不写 offer');
  // refresh：再求值一次；文本必须与 assemble 相同，之后才写 offer。
  const g2 = presentL2RestPrompt('growth', cfg, refreshCtx);
  const n2 = presentL2RestPrompt('growth-nudge', cfg, refreshCtx);
  assert.equal(g2, g1, 'refresh 的 growth 文本与 assemble 相同');
  assert.equal(n2, n1, 'refresh 的 nudge 文本与 assemble 相同（准入的提示有卡）');
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1, 'refresh 后恰 1 条 offer');
  // 下一 step：offer 已存在 → 当日预算用掉，nudge 空；growth 仍让位给当日已上卡的 judgment。
  assert.equal(presentL2RestPrompt('growth-nudge', cfg, assembleCtx), '');
  assert.equal(presentL2RestPrompt('growth-nudge', cfg, refreshCtx), '');
  assert.equal(presentL2RestPrompt('growth', cfg, assembleCtx).includes('j-ac8-full'), false);
  assert.equal(readEvents(file).filter(isOfferEvent).length, 1);
});

test('P3 现行正文：refined B 后 confirmed / 旧式修订仍展示 B，不回落原文 A', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const a = ev({ id: 'j-p3', body: '原文 A：我喜欢咖啡', ts: '2026-01-01T10:00:00Z', tags: ['stance:adopt'] });
  const refined = ev({ id: 'r-p3-refine', type: 'revise', body: '修订 B：我更喜欢茶', refs: ['j-p3'], tags: ['refined'], ts: '2026-01-05T10:00:00Z' });
  const confirmed = ev({ id: 'r-p3-confirm', type: 'revise', body: '回头看仍成立', refs: ['j-p3'], tags: ['confirmed'], ts: '2026-01-06T10:00:00Z' });
  const legacy = ev({ id: 'r-p3-legacy', type: 'revision', body: '旧式修订', refs: ['j-p3'], ts: '2026-01-07T10:00:00Z' });
  for (const events of [[a, refined], [a, refined, confirmed], [a, refined, confirmed, legacy]]) {
    const text = presentMaterial(events, { now: nowMs });
    assert.ok(text.includes('修订 B：我更喜欢茶'), '现行正文用 B');
    assert.equal(text.includes('原文 A：我喜欢咖啡'), false, '不回落原文 A');
  }
  const eff = effectiveJudgmentOf([a, refined, confirmed, legacy], 'j-p3');
  assert.equal(eff.verdict, 'confirmed');
  assert.equal(eff.effectiveBody, '修订 B：我更喜欢茶');
});
