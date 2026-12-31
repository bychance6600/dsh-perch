// P5-A 结果回看候选：只读派生、新结果判定、一次展示、优先级/预算、删除/坏输入 fail-closed。
// 合成账本，不读真实数据、不联网、不写盘。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewCandidates, scheduleReview, renderReviewCard, OFFER_TYPE } from '../../src/growthreview.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { writeNote } from '../../src/capture.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { presentL2RestPrompt } from '../../plugin/index.js';

const OWNER_AUD = { kind: 'owner', id: null };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-01-10T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
};
const offerEvent = (offer, ts) => ev({
  id: 'offer:' + offer.key + ':' + ts, type: OFFER_TYPE, action: 'think',
  source: { kind: 'system', person_id: null }, body: offer.body,
  refs: offer.refs, tags: ['growth-review-offer', 'growth-review-offer:' + offer.key, 'growth-review-card:' + offer.cardId], ts,
});

test('P5-A AC1/AC3 provenance: current judgment + explicit action/outcome -> one open review candidate with scope and provenance', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-res', body: '先听对方说', tags: ['stance:adopt', 'scope:和主人沟通时'], ts: '2026-01-01T10:00:00Z' });
  const act = ev({ id: 'a-res', type: 'action-observed', body: '我先听完再回应', refs: ['j-res'], ts: '2026-01-02T10:00:00Z' });
  const out = ev({ id: 'o-res', type: 'outcome-observed', body: '对方明显缓下来', refs: ['a-res'], ts: '2026-01-03T10:00:00Z' });
  const cands = reviewCandidates([jd, act, out], { nowMs });
  assert.equal(cands.length, 1, 'only one result-review candidate');
  const c = cands[0];
  assert.equal(c.kind, 'outcome');
  assert.equal(c.label, '结果回看');
  assert.equal(c.key, 'outcome:j-res:o-res');
  assert.deepEqual(c.refs, ['j-res', 'o-res']);
  for (const s of ['先听对方说', '和主人沟通时', '我先听完再回应', '对方明显缓下来', 'j-res', 'o-res', 'a-res', '2026-01-01', '2026-01-03', '现在怎么看']) {
    assert.ok(c.block.includes(s), 'block includes ' + s);
  }
  assert.equal(c.block.includes('应该'), false, 'no should-change verdict');
  assert.equal(c.block.includes('已确认为'), false, 'no preset verdict');
  assert.equal(c.block.includes('应 refined'), false);
  // 纯只读：不改入参，重复调用同口径。
  const frozen = deepFreeze(structuredClone([jd, act, out]));
  const once = reviewCandidates(frozen, { nowMs });
  const twice = reviewCandidates(frozen, { nowMs });
  assert.deepEqual(once, twice);
  assert.deepEqual(once, cands);
});

test('P5-A AC3 scope missing: explicitly un-scoped so she decides whether to generalize', () => {
  const nowMs = Date.parse('2026-01-15T10:00:00Z');
  const jd = ev({ id: 'j-noscope', body: '没写范围的判断', ts: '2026-01-10T10:00:00Z' });
  const out = ev({ id: 'o-noscope', type: 'outcome-observed', body: '这次结果', refs: ['j-noscope'], ts: '2026-01-12T10:00:00Z' });
  const c = reviewCandidates([jd, out], { nowMs }).find((x) => x.kind === 'outcome');
  assert.ok(c);
  assert.ok(c.block.includes('未限定'), 'explicit unscoped');
  assert.ok(c.block.includes('是否推广由她判断'), 'generalization left to her');
  assert.equal(c.block.includes('应该'), false);
  assert.equal(c.block.includes('习惯'), false, 'not promoted to habit');
  assert.equal(c.block.includes('人格'), false, 'not promoted to personality');
});

test('P5-A AC1 currentness boundaries: old version / unreferenced / pending / conflict / refuted / faded do not produce result review', () => {
  const nowMs = Date.parse('2026-01-10T10:00:00Z');
  // 修订前的旧 outcome 不算新结果；修订后的才算，且用现行正文。
  const jd = ev({ id: 'j-oldver', body: '旧正文：我喜欢咖啡', tags: ['stance:adopt'], ts: '2026-01-01T10:00:00Z' });
  const oldOut = ev({ id: 'o-oldver-old', type: 'outcome-observed', body: '旧结果：喝完睡不着', refs: ['j-oldver'], ts: '2026-01-02T10:00:00Z' });
  const rev = ev({ id: 'r-oldver', type: 'revise', body: '新正文：下午不喝咖啡', refs: ['j-oldver'], tags: ['refined'], ts: '2026-01-05T10:00:00Z' });
  const before = reviewCandidates([jd, oldOut, rev], { nowMs });
  assert.equal(before.some((c) => c.kind === 'outcome'), false, 'outcome before latest revision is old');
  const newAct = ev({ id: 'a-oldver-new', type: 'action-observed', body: '改成上午喝', refs: ['j-oldver'], ts: '2026-01-06T10:00:00Z' });
  const newOut = ev({ id: 'o-oldver-new', type: 'outcome-observed', body: '下午精神好多了', refs: ['a-oldver-new'], ts: '2026-01-07T10:00:00Z' });
  const after = reviewCandidates([jd, oldOut, rev, newAct, newOut], { nowMs });
  const c = after.find((x) => x.kind === 'outcome');
  assert.ok(c, 'outcome after latest revision is new');
  assert.equal(c.key, 'outcome:j-oldver:o-oldver-new');
  assert.ok(c.block.includes('新正文：下午不喝咖啡'), 'uses current body');
  assert.equal(c.block.includes('旧正文：我喜欢咖啡'), false, 'old body not shown');
  assert.equal(c.block.includes('旧结果：喝完睡不着'), false, 'old result not shown');
  // 未被引用的结果不进候选。
  const jdU = ev({ id: 'j-unref', body: '未被引用的判断', ts: '2026-01-08T10:00:00Z' });
  const unref = ev({ id: 'o-unref', type: 'outcome-observed', body: '没连上的结果', refs: ['someone-else'], ts: '2026-01-09T10:00:00Z' });
  assert.equal(reviewCandidates([jdU, unref], { nowMs }).some((x) => x.kind === 'outcome'), false);
  // 待补后果：只有行动没结果，仍是 pending，不是结果回看。
  const jdP = ev({ id: 'j-pendonly', body: '待补判断', ts: '2026-01-08T10:00:00Z' });
  const actP = ev({ id: 'a-pendonly', type: 'action-observed', body: '做了但没记结果', refs: ['j-pendonly'], ts: '2026-01-09T10:00:00Z' });
  const pCands = reviewCandidates([jdP, actP], { nowMs });
  assert.ok(pCands.some((x) => x.kind === 'pending' && x.key === 'pending:j-pendonly'));
  assert.equal(pCands.some((x) => x.kind === 'outcome'), false);
  // 矛盾覆盖：有矛盾的判断不生成结果回看/到期重复占位。
  const ca = ev({ id: 'j-con-a', body: '不迎合别人', ts: '2026-01-01T10:00:00Z' });
  const cb = ev({ id: 'j-con-b', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-con-a'], ts: '2026-01-02T10:00:00Z' });
  const actCa = ev({ id: 'a-con-a', type: 'action-observed', body: '照不迎合做了', refs: ['j-con-a'], ts: '2026-01-03T10:00:00Z' });
  const outCa = ev({ id: 'o-con-a', type: 'outcome-observed', body: '结果如何', refs: ['j-con-a'], ts: '2026-01-04T10:00:00Z' });
  const conCands = reviewCandidates([ca, cb, actCa, outCa], { nowMs });
  assert.ok(conCands.some((x) => x.kind === 'conflict'));
  assert.equal(conCands.some((x) => x.kind === 'outcome'), false, 'conflict covers judgment');
  // 已推翻判断不生成结果回看。
  const jdR = ev({ id: 'j-refuted', body: '会被推翻', ts: '2026-01-01T10:00:00Z' });
  const refUt = ev({ id: 'r-refuted', type: 'revise', body: '推翻', refs: ['j-refuted'], tags: ['refuted'], ts: '2026-01-02T10:00:00Z' });
  const outR = ev({ id: 'o-refuted', type: 'outcome-observed', body: '之后的结果', refs: ['j-refuted'], ts: '2026-01-03T10:00:00Z' });
  assert.equal(reviewCandidates([jdR, refUt, outR], { nowMs }).some((x) => x.kind === 'outcome'), false);
  // 淡出：90 天未触碰不再出结果回看。
  const jdF = ev({ id: 'j-faded', body: '很旧了', ts: '2026-01-01T10:00:00Z' });
  const outF = ev({ id: 'o-faded', type: 'outcome-observed', body: '很久前的结果', refs: ['j-faded'], ts: '2026-01-02T10:00:00Z' });
  const later = Date.parse('2026-05-01T10:00:00Z');
  assert.equal(reviewCandidates([jdF, outF], { nowMs: later }).some((x) => x.kind === 'outcome'), false);
});

test('P5-A AC1/AC2 dedup + latest independent outcome: repeated refs same id count once; newest distinct outcome forms the key', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-dup', body: '只回看一次', ts: '2026-01-08T10:00:00Z' });
  const act = ev({ id: 'a-dup', type: 'action-observed', body: '照做', refs: ['j-dup'], ts: '2026-01-09T10:00:00Z' });
  const out1 = ev({ id: 'o-dup', type: 'outcome-observed', body: '结果一', refs: ['j-dup', 'a-dup'], ts: '2026-01-10T10:00:00Z' });
  const outDup = ev({ id: 'o-dup', type: 'outcome-observed', body: '结果一被重复转述', refs: ['j-dup'], ts: '2026-01-11T10:00:00Z' });
  const cands = reviewCandidates([jd, act, out1, outDup], { nowMs });
  const oc = cands.filter((c) => c.kind === 'outcome');
  assert.equal(oc.length, 1, 'one candidate per judgment and per outcome id');
  assert.equal(oc[0].key, 'outcome:j-dup:o-dup');
  // 新的独立 outcome 才形成新 key（引用最近一条）。
  const out2 = ev({ id: 'o-dup-2', type: 'outcome-observed', body: '结果二：独立的新结果', refs: ['j-dup'], ts: '2026-01-12T10:00:00Z' });
  const cands2 = reviewCandidates([jd, act, out1, outDup, out2], { nowMs });
  const oc2 = cands2.filter((c) => c.kind === 'outcome');
  assert.equal(oc2.length, 1);
  assert.equal(oc2[0].key, 'outcome:j-dup:o-dup-2');
  assert.ok(oc2[0].block.includes('结果二：独立的新结果'));
  assert.equal(oc2[0].block.includes('结果一被重复转述'), false, 'older result not mixed into latest candidate');
});

test('P5-A AC2 once: offer/refresh/read/new non-outcome evidence does not re-offer same key; new outcome does', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-once', body: '一次展示判断', ts: '2026-01-08T10:00:00Z' });
  const act = ev({ id: 'a-once', type: 'action-observed', body: '照它做了', refs: ['j-once'], ts: '2026-01-09T10:00:00Z' });
  const out = ev({ id: 'o-once', type: 'outcome-observed', body: '后来有结果', refs: ['j-once'], ts: '2026-01-10T10:00:00Z' });
  const r1 = scheduleReview([jd, act, out], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r1.offers.length, 1);
  assert.equal(r1.offers[0].key, 'outcome:j-once:o-once');
  assert.ok(r1.text.includes('结果回看'));
  const offer = offerEvent(r1.offers[0], '2026-01-20T09:00:00Z');
  const events = [jd, act, out, offer];
  // 同日刷新/重复读取不出卡。
  assert.equal(scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' }).text, '');
  // 冷却/次数用尽后，同一 (judgment, 最新 outcome) 仍不再上卡。
  const future = Date.parse('2026-02-10T10:00:00Z');
  assert.equal(scheduleReview(events, undefined, { nowMs: future, timeZone: 'UTC' }).text, '', 'same key never offered twice');
  // 新的一般证据（非 outcome）不增加新证据/不恢复同一 key。
  const note = ev({ id: 'see-once', type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, body: '之后又聊到', refs: ['j-once'], ts: '2026-01-21T10:00:00Z' });
  assert.equal(scheduleReview([...events, note], undefined, { nowMs: future, timeZone: 'UTC' }).text, '', 'non-outcome evidence does not re-enable');
  // 新的独立 outcome 才形成新 key、可再上卡。
  const out2 = ev({ id: 'o-once-2', type: 'outcome-observed', body: '又一个独立结果', refs: ['j-once'], ts: '2026-02-05T10:00:00Z' });
  const r2 = scheduleReview([...events, note, out2], undefined, { nowMs: future, timeZone: 'UTC' });
  assert.equal(r2.offers.length, 1);
  assert.equal(r2.offers[0].key, 'outcome:j-once:o-once-2');
});

test('P5-A AC4 priority + budget: conflict -> pending -> outcome -> due -> missed; same judgment not duplicated; over-budget drops whole', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const cA = ev({ id: 'j-prio-ca', body: '不迎合', ts: '2026-01-01T10:00:00Z' });
  const cB = ev({ id: 'j-prio-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-prio-ca'], ts: '2026-01-02T10:00:00Z' });
  const jP = ev({ id: 'j-prio-pend', body: '待补判断', ts: '2026-01-10T10:00:00Z' });
  const aP = ev({ id: 'a-prio-pend', type: 'action-observed', body: '做了还没结果', refs: ['j-prio-pend'], ts: '2026-01-11T10:00:00Z' });
  const jO = ev({ id: 'j-prio-out', body: '结果回看判断', ts: '2026-01-08T10:00:00Z' });
  const aO = ev({ id: 'a-prio-out', type: 'action-observed', body: '按它做了', refs: ['j-prio-out'], ts: '2026-01-09T10:00:00Z' });
  const oO = ev({ id: 'o-prio-out', type: 'outcome-observed', body: '有了新结果', refs: ['j-prio-out'], ts: '2026-01-10T10:00:00Z' });
  const jD = ev({ id: 'j-prio-due', body: '到期判断', ts: '2026-01-01T10:00:00Z' });
  const teach = ev({ id: 'o-prio-teach', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '以后要有自己的想法', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = ev({ id: 'h-prio-ack', type: 'utterance', action: 'say', body: '记住了', ts: '2026-01-19T10:00:05Z' });
  const events = [cA, cB, jP, aP, jO, aO, oO, jD, teach, ack];
  const cands = reviewCandidates(events, { nowMs });
  const keys = cands.map((c) => c.key);
  assert.deepEqual(keys, ['conflict:j-prio-cb:j-prio-ca', 'pending:j-prio-pend', 'outcome:j-prio-out:o-prio-out', 'due:j-prio-due', 'missed:o-prio-teach'], 'new global priority');
  assert.equal(keys.includes('due:j-prio-out'), false, 'same judgment has no due duplicate');
  assert.equal(new Set(keys).size, keys.length);
  // 预算 2 时保留前两档，整条丢弃 result review，不截断。
  const strict = { day: { growthReviewMaxItems: 2, growthReviewMaxChars: 600 } };
  const card = renderReviewCard(cands, strict);
  assert.deepEqual(card.accepted.map((c) => c.key), ['conflict:j-prio-cb:j-prio-ca', 'pending:j-prio-pend']);
  assert.equal(card.text.includes('outcome:j-prio-out:o-prio-out'), false);
  for (const c of card.accepted) assert.ok(card.text.includes(c.block), 'whole block kept');
  const sr = scheduleReview(events, strict, { nowMs, timeZone: 'UTC' });
  assert.deepEqual(sr.offers.map((o) => o.key), ['conflict:j-prio-cb:j-prio-ca', 'pending:j-prio-pend']);
});

test('P5-A AC5 fail-closed: bad input / missing or invisible evidence / no provenance -> empty or omitted, never throws', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  // 坏输入不抛、返回空/省略。
  for (const bad of [null, undefined, 'x', 42, {}, []]) {
    assert.doesNotThrow(() => reviewCandidates(bad, { nowMs }));
    assert.doesNotThrow(() => scheduleReview(bad, undefined, { nowMs, timeZone: 'UTC' }));
  }
  assert.doesNotThrow(() => reviewCandidates([null, 1, { type: 'judgment' }, { get type() { throw new Error('boom'); } }], { nowMs }));
  assert.doesNotThrow(() => reviewCandidates([], null));
  // 结果事件缺失：不得凭引用的幽灵 id 生成候选。
  const jd = ev({ id: 'j-ghost', body: '幽灵结果判断', ts: '2026-01-08T10:00:00Z' });
  const act = ev({ id: 'a-ghost', type: 'action-observed', body: '做过', refs: ['j-ghost'], ts: '2026-01-09T10:00:00Z' });
  const noOut = reviewCandidates([jd, act], { nowMs });
  assert.equal(noOut.some((c) => c.kind === 'outcome'), false, 'missing outcome does not produce result review');
  assert.ok(noOut.some((c) => c.kind === 'pending'), 'still pending, not fabricated outcome');
  // 结果正文为空/空白（无出处可引）同样省略、不泄露。
  const jd2 = ev({ id: 'j-blank', body: '空白结果判断', ts: '2026-01-08T10:00:00Z' });
  const blankOut = ev({ id: 'o-blank', type: 'outcome-observed', body: '   ', refs: ['j-blank'], ts: '2026-01-11T10:00:00Z' });
  const blankCands = reviewCandidates([jd2, blankOut], { nowMs });
  assert.equal(blankCands.some((c) => c.kind === 'outcome'), false);
  assert.equal(JSON.stringify(blankCands).includes('o-blank'), false, 'no leak of blank outcome');
  // 结果时间缺失/坏值：无法证明晚于修订 → 省略。
  const jdNoTs = ev({ id: 'j-nots', body: '坏时间判断', ts: '2026-01-08T10:00:00Z' });
  const noTsOut = ev({ id: 'o-nots', type: 'outcome-observed', body: 'HIDDEN-BAD-TS', refs: ['j-nots'], ts: 'not-a-date' });
  const noTsCands = reviewCandidates([jdNoTs, noTsOut], { nowMs });
  assert.equal(noTsCands.some((c) => c.kind === 'outcome'), false);
  assert.equal(JSON.stringify(noTsCands).includes('HIDDEN-BAD-TS'), false);
  // 结果只引用不存在的行动：断链不生成候选。
  const act2 = ev({ id: 'a-chain', type: 'action-observed', body: '真实行动', refs: ['j-chain'], ts: '2026-01-09T10:00:00Z' });
  const jd3 = ev({ id: 'j-chain', body: '断链判断', ts: '2026-01-08T10:00:00Z' });
  const brokenOut = ev({ id: 'o-broken', type: 'outcome-observed', body: '断了', refs: ['missing-action'], ts: '2026-01-10T10:00:00Z' });
  assert.equal(reviewCandidates([jd3, act2, brokenOut], { nowMs }).some((c) => c.kind === 'outcome'), false);
  // 判断本身缺失（已删除）：即便结果引用它，也不泄露、不生成。
  const orphanOut = ev({ id: 'o-orphan', type: 'outcome-observed', body: 'ORPHAN-RESULT', refs: ['j-deleted'], ts: '2026-01-10T10:00:00Z' });
  const orphanCands = reviewCandidates([orphanOut], { nowMs });
  assert.equal(orphanCands.some((c) => c.kind === 'outcome'), false);
  assert.equal(JSON.stringify(orphanCands).includes('ORPHAN-RESULT'), false);
  // 未来引用（seq 不满足目标在前）不生成候选。
  const jdFuture = ev({ id: 'j-future', body: '未来判断', ts: '2026-01-08T10:00:00Z' });
  const futureOut = ev({ id: 'o-future', type: 'outcome-observed', body: '更早的结果', refs: ['j-future'], ts: '2026-01-09T10:00:00Z' });
  futureOut.seq = jdFuture.seq - 1;
  assert.equal(reviewCandidates([jdFuture, futureOut], { nowMs }).some((c) => c.kind === 'outcome'), false);
});

test('P5-A AC5 index parity: indexed reviewCandidates/scheduleReview match array path for result review and once-only', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-idx', body: '索引同口径判断', tags: ['stance:adopt', 'scope:只在这次'], ts: '2026-01-08T10:00:00Z' });
  const act = ev({ id: 'a-idx', type: 'action-observed', body: '照做', refs: ['j-idx'], ts: '2026-01-09T10:00:00Z' });
  const out = ev({ id: 'o-idx', type: 'outcome-observed', body: '结果出来', refs: ['a-idx'], ts: '2026-01-10T10:00:00Z' });
  const dueJ = ev({ id: 'j-idx-due', body: '纯到期判断', ts: '2026-01-01T10:00:00Z' });
  const events = [jd, act, out, dueJ];
  const full = reviewCandidates(events, { nowMs });
  const ix = createGrowthIndex(events);
  const indexed = ix.reviewCandidates({ nowMs });
  assert.deepEqual(indexed, full, 'indexed candidates equal array candidates');
  assert.ok(full.some((c) => c.key === 'outcome:j-idx:o-idx'));
  assert.equal(full.some((c) => c.key === 'due:j-idx'), false);
  // 重建同口径。
  const ix2 = createGrowthIndex(events);
  assert.deepEqual(ix2.reviewCandidates({ nowMs }), indexed);
  // 调度：索引版同样一次后不再上卡；新独立结果才有新 key。
  const r1 = scheduleReview(events, undefined, { nowMs, timeZone: 'UTC' });
  const ixCard = ix.scheduleReview(undefined, { nowMs, timeZone: 'UTC' });
  assert.deepEqual(ixCard, r1, 'indexed scheduleReview equal array scheduleReview');
  const offers = r1.offers.map((o) => offerEvent(o, '2026-01-20T09:00:00Z'));
  const eventsWithOffers = [...events, ...offers];
  const future = Date.parse('2026-02-10T10:00:00Z');
  const later = scheduleReview(eventsWithOffers, undefined, { nowMs: future, timeZone: 'UTC' });
  assert.equal(later.offers.some((o) => o.key === 'outcome:j-idx:o-idx'), false, 'same outcome key never offered twice');
  const ixOnce = createGrowthIndex(eventsWithOffers);
  assert.equal(ixOnce.scheduleReview(undefined, { nowMs: future, timeZone: 'UTC' }).offers.some((o) => o.key === 'outcome:j-idx:o-idx'), false, 'indexed path also once-only');
  const out2 = ev({ id: 'o-idx-2', type: 'outcome-observed', body: '第二个独立结果', refs: ['j-idx'], ts: '2026-02-05T10:00:00Z' });
  const r2 = scheduleReview([...eventsWithOffers, out2], undefined, { nowMs: future, timeZone: 'UTC' });
  const ix2Card = createGrowthIndex([...eventsWithOffers, out2]).scheduleReview(undefined, { nowMs: future, timeZone: 'UTC' });
  assert.deepEqual(ix2Card, r2);
  assert.ok(ix2Card.offers.some((o) => o.key === 'outcome:j-idx:o-idx-2'));
});

test('P5-A AC4 real entry: growth-nudge writes result-review offer, replaces due for same judgment, and is once-only', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5a-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '真实入口结果回看判断', stance: 'adopt', scope: '只在和主人沟通时', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-real-res' });
  writeNote({ file, kind: 'action-observed', body: '先听完再回应', refs: ['j-real-res'], audience: OWNER_AUD, now: () => new Date(now - 9 * 86400000), id: 'a-real-res' });
  writeNote({ file, kind: 'outcome-observed', body: '对方明显缓下来', refs: ['j-real-res'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-real-res' });
  const cfg = { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const text = presentL2RestPrompt('growth-nudge', cfg);
  assert.ok(text.includes('结果回看'), 'real entry (indexed path) shows result review');
  assert.ok(text.includes('j-real-res') && text.includes('o-real-res'));
  assert.ok(text.includes('只在和主人沟通时'), 'scope carried through real entry');
  assert.ok(text.includes('先听完再回应') && text.includes('对方明显缓下来'));
  const offers = readEvents(file).filter((e) => e.type === OFFER_TYPE);
  assert.equal(offers.length, 1, 'one offer written');
  assert.ok(offers[0].tags.includes('growth-review-offer:outcome:j-real-res:o-real-res'));
  assert.equal(offers[0].tags.includes('growth-review-offer:due:j-real-res'), false, 'no duplicate due offer for same judgment');
  assert.equal(presentL2RestPrompt('growth-nudge', cfg), '', 'same day refresh does not re-offer');
  assert.equal(readEvents(file).filter((e) => e.type === OFFER_TYPE).length, 1);
});

test('P5-A AC1 hardening: revisionId exists but review anchor unusable -> fail-closed, old outcome not attached to new body', () => {
  const nowMs = Date.parse('2026-01-10T10:00:00Z');
  const jd = ev({ id: 'j-badrev', body: '旧正文：先这样', tags: ['stance:adopt'], ts: '2026-01-01T10:00:00Z' });
  const badRev = ev({ id: 'r-badrev', type: 'revise', body: '坏修订新正文', refs: ['j-badrev'], tags: ['refined'], ts: '2026-01-05T10:00:00Z' });
  badRev.seq = 2.5; // effectiveJudgmentOf 认这条修订（revisionId 存在），latestReviewOf 因非整数 seq 拿不到锚点
  const act = ev({ id: 'a-badrev', type: 'action-observed', body: '按它做过', refs: ['j-badrev'], ts: '2026-01-06T10:00:00Z' });
  const out = ev({ id: 'o-badrev', type: 'outcome-observed', body: 'BADREV-OUTCOME-BODY', refs: ['j-badrev'], ts: '2026-01-07T10:00:00Z' });
  const cands = reviewCandidates([jd, badRev, act, out], { nowMs });
  assert.equal(cands.some((c) => c.kind === 'outcome'), false, 'no result review when revision anchor is unusable');
  assert.equal(JSON.stringify(cands).includes('BADREV-OUTCOME-BODY'), false, 'outcome body not leaked');
  assert.equal(JSON.stringify(cands).includes('o-badrev'), false, 'outcome id not leaked');
  // 对照：同一修订有整数 seq 时应正常生成结果回看，并使用现行正文。
  const goodRev = { ...badRev, seq: 2 };
  const cands2 = reviewCandidates([jd, goodRev, act, out], { nowMs });
  const oc = cands2.find((c) => c.kind === 'outcome');
  assert.ok(oc, 'valid anchor control generates result review');
  assert.equal(oc.key, 'outcome:j-badrev:o-badrev');
  assert.ok(oc.block.includes('坏修订新正文'));
  assert.ok(oc.block.includes('BADREV-OUTCOME-BODY'));
});

test('P5-A AC5 real entry hardening: deleted outcome does not flow back or leak; falls back to pending', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5a-del-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = Date.now();
  writeNote({ file, kind: 'judgment', body: '删除结果后判断仍在', stance: 'adopt', refs: [], audience: OWNER_AUD, now: () => new Date(now - 10 * 86400000), id: 'j-del-res' });
  writeNote({ file, kind: 'action-observed', body: '做过一件事', refs: ['j-del-res'], audience: OWNER_AUD, now: () => new Date(now - 9 * 86400000), id: 'a-del-res' });
  writeNote({ file, kind: 'outcome-observed', body: 'DELETED-OUTCOME-BODY', refs: ['j-del-res', 'a-del-res'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-del-res' });
  const cfg = { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const before = presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 });
  assert.ok(before.includes('结果回看') && before.includes('DELETED-OUTCOME-BODY'), 'before deletion result review appears');
  const l = openLedger({ file });
  l.append({ turn_id: 't-p5a', ts: new Date().toISOString(), id: 'del-out-res', type: 'deleted', body: '删除结果', refs: ['o-del-res'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, tags: [] });
  const after = presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 });
  assert.equal(after.includes('DELETED-OUTCOME-BODY'), false, 'deleted outcome body not leaked');
  assert.equal(after.includes('o-del-res'), false, 'deleted outcome id not leaked');
  assert.equal(after.includes('结果回看'), false, 'deleted outcome does not flow back as result review');
  assert.ok(after.includes('待补后果'), 'visible judgment+action falls back to pending, no fabricated result');
  assert.ok(after.includes('删除结果后判断仍在'), 'judgment still shown via pending');
});

test('P5-A AC5 real entry hardening: guest cannot see owner-only outcome; no leak and no fabricated result', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5a-guest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const now = Date.now();
  const PUB = { kind: 'public', id: null };
  writeNote({ file, kind: 'judgment', body: '访客可见判断', stance: 'adopt', refs: [], audience: PUB, now: () => new Date(now - 10 * 86400000), id: 'j-guest-res' });
  writeNote({ file, kind: 'action-observed', body: '访客可见行动', refs: ['j-guest-res'], audience: PUB, now: () => new Date(now - 9 * 86400000), id: 'a-guest-res' });
  writeNote({ file, kind: 'outcome-observed', body: 'OWNER-ONLY-OUTCOME-BODY', refs: ['j-guest-res', 'a-guest-res'], audience: OWNER_AUD, now: () => new Date(now - 8 * 86400000), id: 'o-guest-res' });
  const owner = presentL2RestPrompt('growth-nudge', { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' }, { toolStep: 1 });
  assert.ok(owner.includes('结果回看') && owner.includes('OWNER-ONLY-OUTCOME-BODY'), 'owner sees result review');
  const guest = presentL2RestPrompt('growth-nudge', { ledgerFile: file, timeZone: 'UTC', viewer: 'guest', instanceId: 'i-1' }, { toolStep: 1 });
  assert.equal(guest.includes('OWNER-ONLY-OUTCOME-BODY'), false, 'guest cannot see owner-only outcome body');
  assert.equal(guest.includes('o-guest-res'), false, 'guest cannot see owner-only outcome id');
  assert.equal(guest.includes('结果回看'), false, 'guest does not get result review from hidden result');
  assert.equal(guest.includes('结果：「'), false, 'guest result not fabricated');
  assert.ok(guest.includes('待补后果'), 'guest sees pending for visible action without visible outcome');
  assert.ok(guest.includes('访客可见判断') && guest.includes('访客可见行动'));
});

test('P5-A AC1/AC2 hardening: offer injection is not result evidence and cannot bridge an outcome chain', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-off-inj', body: 'offer 注入判断', ts: '2026-01-08T10:00:00Z' });
  const act = ev({ id: 'a-off-inj', type: 'action-observed', body: '做过', refs: ['j-off-inj'], ts: '2026-01-09T10:00:00Z' });
  const offerLike = ev({ id: 'offer-inj', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: 'MARKER-OFFER-RESULT-EVIDENCE', refs: ['j-off-inj', 'a-off-inj'], tags: ['growth-review-offer', 'growth-review-offer:outcome:j-off-inj:o-fake'], ts: '2026-01-10T10:00:00Z' });
  const outViaOffer = ev({ id: 'o-via-offer', type: 'outcome-observed', body: '结果只引用 offer', refs: ['offer-inj'], ts: '2026-01-11T10:00:00Z' });
  const cands = reviewCandidates([jd, act, offerLike, outViaOffer], { nowMs });
  assert.ok(cands.some((c) => c.kind === 'pending' && c.key === 'pending:j-off-inj'), 'still pending, not result review');
  assert.equal(cands.some((c) => c.kind === 'outcome'), false, 'offer is not an outcome and cannot bridge one');
  assert.equal(cands.some((c) => c.key.startsWith('outcome:')), false);
  assert.equal(JSON.stringify(cands).includes('MARKER-OFFER-RESULT-EVIDENCE'), false, 'offer body not leaked as evidence');
  assert.equal(JSON.stringify(cands).includes('o-via-offer'), false, 'outcome linked only via offer is ignored');
  // 伪造的同 key offer 不会把结果回看当作新证据；新独立 outcome 才产生新候选。
  const jd2 = ev({ id: 'j-off-once', body: 'offer 不改写证据', ts: '2026-01-08T10:00:00Z' });
  const act2 = ev({ id: 'a-off-once', type: 'action-observed', body: '做过', refs: ['j-off-once'], ts: '2026-01-09T10:00:00Z' });
  const out2 = ev({ id: 'o-off-once', type: 'outcome-observed', body: '真实结果', refs: ['j-off-once'], ts: '2026-01-10T10:00:00Z' });
  const r1 = scheduleReview([jd2, act2, out2], undefined, { nowMs, timeZone: 'UTC' });
  assert.equal(r1.offers[0].key, 'outcome:j-off-once:o-off-once');
  const offerEv = offerEvent(r1.offers[0], '2026-01-20T09:00:00Z');
  const injected = ev({ id: 'offer-injected-extra', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: '再来一条 offer', refs: ['j-off-once'], tags: ['growth-review-offer', 'growth-review-offer:outcome:j-off-once:o-fake'], ts: '2026-01-21T09:00:00Z' });
  const future = Date.parse('2026-03-01T10:00:00Z');
  const r2 = scheduleReview([jd2, act2, out2, offerEv, injected], undefined, { nowMs: future, timeZone: 'UTC' });
  assert.equal(r2.offers.some((o) => o.key === 'outcome:j-off-once:o-off-once'), false, 'offer injection does not re-enable same result');
  assert.equal(r2.offers.some((o) => o.key === 'outcome:j-off-once:o-fake'), false, 'forged offer key is not evidence');
});
