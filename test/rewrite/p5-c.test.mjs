// P5-C 兴趣回访与本人认领改变的回看候选：只读派生、来源/开放问题/优先级/去重/索引/删除安全。
// 合成账本 + 临时目录，不读真实数据、不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewCandidates, scheduleReview, renderReviewCard, OFFER_TYPE } from '../../src/growthreview.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { writeWill, herSpeak } from '../../src/capture.js';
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
  source: { kind: 'system', person_id: null }, body: offer.body, refs: offer.refs,
  tags: ['growth-review-offer', 'growth-review-offer:' + offer.key, 'growth-review-card:' + offer.cardId], ts,
});
const OPEN = { day: { growthReviewDailyLimit: 3, growthReviewMaxItems: 3, growthReviewMaxChars: 1800, growthReviewCooldownDays: 1, growthReviewFadeDays: 90, growthReviewAfterDays: 3 } };
const NOW = Date.parse('2026-01-20T10:00:00Z');
const FORBIDDEN = ['坚持', '三分钟热度', '人格', '性格', '习惯', '应该', '成功', '失败'];

test('P5-C AC1/AC3 兴趣来源：开放兴趣 + 本人之后明确指向兴趣的 interest-revisited 才生成；卡面含原句/回访/日期/id/开放问题', () => {
  const nowMs = NOW;
  const i1 = ev({ id: 'i1', type: 'interest-noted', body: '我喜欢看星星', ts: '2026-01-01T10:00:00Z' });
  const r1old = ev({ id: 'r1-old', type: 'interest-revisited', body: '上周又看了星星', refs: ['i1'], ts: '2026-01-05T10:00:00Z' });
  const r1new = ev({ id: 'r1-new', type: 'interest-revisited', body: '今晚又跑去看星星了', refs: ['i1'], ts: '2026-01-10T10:00:00Z' });
  const i2 = ev({ id: 'i2', type: 'interest-noted', body: '只有初始兴趣没有回访', ts: '2026-01-01T10:00:00Z' });
  const i3 = ev({ id: 'i3', type: 'interest-noted', body: '后来暂停的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r3 = ev({ id: 'r3', type: 'interest-revisited', body: '暂停前回访', refs: ['i3'], ts: '2026-01-05T10:00:00Z' });
  const p3 = ev({ id: 'p3', type: 'interest-paused', body: '先暂停', refs: ['i3'], ts: '2026-01-06T10:00:00Z' });
  const i4 = ev({ id: 'i4', type: 'interest-noted', body: '后来结束的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r4 = ev({ id: 'r4', type: 'interest-revisited', body: '结束前回访', refs: ['i4'], ts: '2026-01-05T10:00:00Z' });
  const e4 = ev({ id: 'e4', type: 'interest-ended', body: '不做了', refs: ['i4'], ts: '2026-01-06T10:00:00Z' });
  const i5 = ev({ id: 'i5', type: 'interest-noted', body: '只有推荐曝光的兴趣', ts: '2026-01-01T10:00:00Z' });
  const exp5 = ev({ id: 'exp5', type: 'see', source: { kind: 'owner', person_id: null }, body: '推荐你去看看星星', refs: ['i5'], ts: '2026-01-05T10:00:00Z' });
  const off5 = ev({ id: 'offer-i5', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: '系统 offer 曝光', refs: ['i5'], tags: ['growth-review-offer', 'growth-review-offer:interest-review:i5'], ts: '2026-01-06T10:00:00Z' });
  const i6 = ev({ id: 'i6', type: 'interest-noted', body: '别人替她回访的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r6 = ev({ id: 'r6', type: 'interest-revisited', source: { kind: 'owner', person_id: null }, body: '主人说她又去看了', refs: ['i6'], ts: '2026-01-05T10:00:00Z' });
  const i7 = ev({ id: 'i7', type: 'interest-noted', body: '回访早于创建的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r7 = ev({ id: 'r7', type: 'interest-revisited', body: '未来回访在前', refs: ['i7'], ts: '2026-01-02T10:00:00Z' });
  r7.seq = i7.seq - 1;
  const i8 = ev({ id: 'i8', type: 'interest-noted', body: '回访正文为空的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r8 = ev({ id: 'r8', type: 'interest-revisited', body: '   ', refs: ['i8'], ts: '2026-01-05T10:00:00Z' });
  const i9 = ev({ id: 'i9', type: 'interest-noted', body: '回访指向别处的兴趣', ts: '2026-01-01T10:00:00Z' });
  const r9 = ev({ id: 'r9', type: 'interest-revisited', body: '指向不存在的兴趣', refs: ['i-missing'], ts: '2026-01-05T10:00:00Z' });
  const badRefs = ev({ id: 'i-badrefs', type: 'interest-noted', body: '坏 refs 的兴趣', ts: '2026-01-01T10:00:00Z' });
  const rBad = ev({ id: 'r-bad', type: 'interest-revisited', body: '坏 refs 回访', refs: ['i-badrefs', null], ts: '2026-01-05T10:00:00Z' });
  const events = [i1, r1old, r1new, i2, i3, r3, p3, i4, r4, e4, i5, exp5, off5, i6, r6, i7, r7, i8, r8, i9, r9, badRefs, rBad];
  const frozen = deepFreeze(structuredClone(events));
  const cands = reviewCandidates(frozen, { nowMs });
  const interest = cands.filter((c) => c.kind === 'interest');
  assert.equal(interest.length, 1, 'only open interest with her later explicit revisit');
  const c = interest[0];
  assert.equal(c.key, 'interest-review:i1');
  assert.equal(c.label, '兴趣回看');
  assert.deepEqual(c.refs, ['i1', 'r1-new']);
  for (const s of ['我喜欢看星星', 'i1', '2026-01-01', '今晚又跑去看星星了', 'r1-new', '2026-01-10', '现在还要不要继续', '由你自己判断']) {
    assert.ok(c.block.includes(s), 'block includes ' + s);
  }
  assert.equal(c.block.includes('上周又看了星星'), false, 'older revisit not mixed into latest card');
  for (const w of FORBIDDEN) assert.equal(c.block.includes(w), false, 'interest block avoids ' + w);
  const dump = JSON.stringify(cands);
  for (const leak of ['i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8', 'i9', 'i-badrefs', '只有初始兴趣没有回访', '推荐你去看看星星', '系统 offer 曝光', '主人说她又去看了', '未来回访在前']) {
    assert.equal(dump.includes(leak), false, 'no leak of ' + leak);
  }
  assert.deepEqual(reviewCandidates(frozen, { nowMs }), cands, 'read-only and deterministic');
});

test('P5-C AC2/AC3 改变来源：现行意愿/计划 + 尝试 + 本人明确指回尝试的反馈才生成；无尝试/无反馈/不指回/终态/暂停不生成', () => {
  const nowMs = NOW;
  const c1 = ev({ id: 'c1', type: 'intention-created', body: '我想更耐心', ts: '2026-01-01T10:00:00Z' });
  const u1 = ev({ id: 'u1', type: 'utterance', body: '我先听你说完', ts: '2026-01-02T10:00:00Z' });
  const a1 = ev({ id: 'a1', type: 'intention-updated', body: '这次先听完了', refs: ['c1', 'u1'], ts: '2026-01-03T10:00:00Z' });
  const f1 = ev({ id: 'f1', type: 'utterance', body: '那次你先听我说完，我心里踏实多了', refs: ['a1'], ts: '2026-01-04T10:00:00Z' });
  const p1 = ev({ id: 'p1', type: 'plan-proposed', body: '下次先问你要建议还是先听', ts: '2026-01-01T10:00:00Z' });
  const pu1 = ev({ id: 'pu1', type: 'utterance', body: '先问一句再回应', ts: '2026-01-02T10:00:00Z' });
  const pa1 = ev({ id: 'pa1', type: 'plan-step-observed', body: '这次先问清楚再回应', refs: ['p1', 'pu1'], ts: '2026-01-03T10:00:00Z' });
  const pf1 = ev({ id: 'pf1', type: 'utterance', body: '先问清楚之后顺畅多了', refs: ['pa1'], ts: '2026-01-04T10:00:00Z' });
  const c2 = ev({ id: 'c2', type: 'intention-created', body: '只有目标没有尝试', ts: '2026-01-01T10:00:00Z' });
  const c3 = ev({ id: 'c3', type: 'intention-created', body: '有尝试无反馈', ts: '2026-01-01T10:00:00Z' });
  const u3 = ev({ id: 'u3', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a3 = ev({ id: 'a3', type: 'intention-updated', body: '这次试了', refs: ['c3', 'u3'], ts: '2026-01-03T10:00:00Z' });
  const c4 = ev({ id: 'c4', type: 'intention-created', body: '反馈不指回尝试', ts: '2026-01-01T10:00:00Z' });
  const u4 = ev({ id: 'u4', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a4 = ev({ id: 'a4', type: 'intention-updated', body: '这次试了', refs: ['c4', 'u4'], ts: '2026-01-03T10:00:00Z' });
  const f4 = ev({ id: 'f4', type: 'utterance', body: '只指回目标不算尝试反馈', refs: ['c4'], ts: '2026-01-04T10:00:00Z' });
  const c5 = ev({ id: 'c5', type: 'intention-created', body: '后来撤回的目标', ts: '2026-01-01T10:00:00Z' });
  const u5 = ev({ id: 'u5', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a5 = ev({ id: 'a5', type: 'intention-updated', body: '这次试了', refs: ['c5', 'u5'], ts: '2026-01-03T10:00:00Z' });
  const f5 = ev({ id: 'f5', type: 'utterance', body: '那次做了', refs: ['a5'], ts: '2026-01-04T10:00:00Z' });
  const w5 = ev({ id: 'w5', type: 'intention-withdrawn', body: '先不定了', refs: ['c5'], ts: '2026-01-05T10:00:00Z' });
  const c6 = ev({ id: 'c6', type: 'intention-created', body: '后来暂停的目标', ts: '2026-01-01T10:00:00Z' });
  const u6 = ev({ id: 'u6', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a6 = ev({ id: 'a6', type: 'intention-updated', body: '这次试了', refs: ['c6', 'u6'], ts: '2026-01-03T10:00:00Z' });
  const f6 = ev({ id: 'f6', type: 'utterance', body: '那次做了', refs: ['a6'], ts: '2026-01-04T10:00:00Z' });
  const s6 = ev({ id: 's6', type: 'intention-suspended', body: '先搁着', refs: ['c6'], ts: '2026-01-05T10:00:00Z' });
  const p6 = ev({ id: 'p6', type: 'plan-proposed', body: '后来放弃的计划', ts: '2026-01-01T10:00:00Z' });
  const pu6 = ev({ id: 'pu6', type: 'utterance', body: '试了一步', ts: '2026-01-02T10:00:00Z' });
  const pa6 = ev({ id: 'pa6', type: 'plan-step-observed', body: '这次试了一步', refs: ['p6', 'pu6'], ts: '2026-01-03T10:00:00Z' });
  const pf6 = ev({ id: 'pf6', type: 'utterance', body: '那一步做了', refs: ['pa6'], ts: '2026-01-04T10:00:00Z' });
  const ab6 = ev({ id: 'ab6', type: 'plan-abandoned', body: '算了', refs: ['p6'], ts: '2026-01-05T10:00:00Z' });
  const c7 = ev({ id: 'c7', type: 'intention-created', body: '主人替她反馈', ts: '2026-01-01T10:00:00Z' });
  const u7 = ev({ id: 'u7', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a7 = ev({ id: 'a7', type: 'intention-updated', body: '这次试了', refs: ['c7', 'u7'], ts: '2026-01-03T10:00:00Z' });
  const f7 = ev({ id: 'f7', type: 'see', source: { kind: 'owner', person_id: null }, body: '主人说这次不错', refs: ['a7'], ts: '2026-01-04T10:00:00Z' });
  const c8 = ev({ id: 'c8', type: 'intention-created', body: '旧式更新不算尝试', ts: '2026-01-01T10:00:00Z' });
  const a8 = ev({ id: 'a8', type: 'intention-updated', body: '嘴上说说', refs: ['c8'], ts: '2026-01-03T10:00:00Z' });
  const f8 = ev({ id: 'f8', type: 'utterance', body: '后来提了一句', refs: ['a8'], ts: '2026-01-04T10:00:00Z' });
  const c9 = ev({ id: 'c9', type: 'intention-created', body: 'offer 不能当反馈', ts: '2026-01-01T10:00:00Z' });
  const u9 = ev({ id: 'u9', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const a9 = ev({ id: 'a9', type: 'intention-updated', body: '这次试了', refs: ['c9', 'u9'], ts: '2026-01-03T10:00:00Z' });
  const f9 = ev({ id: 'f9', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: '系统 offer 说反馈', refs: ['a9'], tags: ['growth-review-offer', 'growth-review-offer:change-review:c9:f9'], ts: '2026-01-04T10:00:00Z' });
  const c10 = ev({ id: 'c10', type: 'intention-created', body: '反馈早于尝试', ts: '2026-01-01T10:00:00Z' });
  const u10 = ev({ id: 'u10', type: 'utterance', body: '试了一次', ts: '2026-01-02T10:00:00Z' });
  const f10 = ev({ id: 'f10', type: 'utterance', body: '早了先说的话', refs: ['a10'], ts: '2026-01-03T10:00:00Z' });
  const a10 = ev({ id: 'a10', type: 'intention-updated', body: '这次试了', refs: ['c10', 'u10'], ts: '2026-01-04T10:00:00Z' });
  const events = [
    c1, u1, a1, f1, p1, pu1, pa1, pf1, c2, c3, u3, a3, c4, u4, a4, f4,
    c5, u5, a5, f5, w5, c6, u6, a6, f6, s6, p6, pu6, pa6, pf6, ab6,
    c7, u7, a7, f7, c8, a8, f8, c9, u9, a9, f9, c10, u10, f10, a10,
  ];
  const frozen = deepFreeze(structuredClone(events));
  const cands = reviewCandidates(frozen, { nowMs });
  const change = cands.filter((c) => c.kind === 'change');
  assert.deepEqual(change.map((c) => c.key).sort(), ['change-review:c1:f1', 'change-review:p1:pf1']);
  const byKey = new Map(change.map((c) => [c.key, c]));
  const c1c = byKey.get('change-review:c1:f1');
  assert.equal(c1c.label, '改变回看');
  assert.deepEqual(c1c.refs, ['c1', 'a1', 'f1']);
  for (const s of ['我想更耐心', 'c1', '2026-01-01', '这次先听完了', 'a1', '2026-01-03', '那次你先听我说完，我心里踏实多了', 'f1', '2026-01-04', '由你自己判断']) {
    assert.ok(c1c.block.includes(s), 'change block includes ' + s);
  }
  const p1c = byKey.get('change-review:p1:pf1');
  assert.deepEqual(p1c.refs, ['p1', 'pa1', 'pf1']);
  assert.ok(p1c.block.includes('下次先问你要建议还是先听'));
  for (const w of FORBIDDEN) {
    assert.equal(c1c.block.includes(w), false, 'change block avoids ' + w);
    assert.equal(p1c.block.includes(w), false, 'plan change block avoids ' + w);
  }
  const dump = JSON.stringify(cands);
  for (const leak of ['c2', 'c3', 'c4', 'c5', 'c6', 'p6', 'c7', 'c8', 'c9', 'c10', '只有目标没有尝试', '有尝试无反馈', '只指回目标不算尝试反馈', '后来撤回的目标', '后来暂停的目标', '后来放弃的计划', '主人说这次不错', '嘴上说说', '系统 offer 说反馈', '早了先说的话']) {
    assert.equal(dump.includes(leak), false, 'no leak of ' + leak);
  }
  assert.deepEqual(reviewCandidates(frozen, { nowMs }), cands, 'read-only and deterministic');
});

test('P5-C AC4 优先级：冲突 → 待补 → 结果回看 → 兴趣回看 → 改变回看 → 到期 → 教了没记；预算紧时整条丢弃', () => {
  const nowMs = NOW;
  const cA = ev({ id: 'j-p-ca', body: '不迎合', ts: '2026-01-01T10:00:00Z' });
  const cB = ev({ id: 'j-p-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-p-ca'], ts: '2026-01-02T10:00:00Z' });
  const jP = ev({ id: 'j-p-pend', body: '待补判断', ts: '2026-01-10T10:00:00Z' });
  const aP = ev({ id: 'a-p-pend', type: 'action-observed', body: '做了还没结果', refs: ['j-p-pend'], ts: '2026-01-11T10:00:00Z' });
  const jO = ev({ id: 'j-p-out', body: '结果回看判断', ts: '2026-01-08T10:00:00Z' });
  const aO = ev({ id: 'a-p-out', type: 'action-observed', body: '按它做了', refs: ['j-p-out'], ts: '2026-01-09T10:00:00Z' });
  const oO = ev({ id: 'o-p-out', type: 'outcome-observed', body: '有了新结果', refs: ['j-p-out'], ts: '2026-01-10T10:00:00Z' });
  const iI = ev({ id: 'i-p', type: 'interest-noted', body: '喜欢拼图', ts: '2026-01-01T10:00:00Z' });
  const rI = ev({ id: 'r-p', type: 'interest-revisited', body: '又拼了一晚拼图', refs: ['i-p'], ts: '2026-01-10T10:00:00Z' });
  const cC = ev({ id: 'c-p', type: 'intention-created', body: '想早点睡', ts: '2026-01-01T10:00:00Z' });
  const uC = ev({ id: 'u-p', type: 'utterance', body: '昨晚十一点就关了手机', ts: '2026-01-02T10:00:00Z' });
  const aC = ev({ id: 'a-p', type: 'intention-updated', body: '这次提前睡了', refs: ['c-p', 'u-p'], ts: '2026-01-03T10:00:00Z' });
  const fC = ev({ id: 'f-p', type: 'utterance', body: '早睡之后第二天精神好多了', refs: ['a-p'], ts: '2026-01-04T10:00:00Z' });
  const jD = ev({ id: 'j-p-due', body: '到期判断', ts: '2026-01-01T10:00:00Z' });
  const teach = ev({ id: 'o-p-teach', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, body: '以后要有自己的想法', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = ev({ id: 'h-p-ack', type: 'utterance', action: 'say', body: '记住了', ts: '2026-01-19T10:00:05Z' });
  const events = [cA, cB, jP, aP, jO, aO, oO, iI, rI, cC, uC, aC, fC, jD, teach, ack];
  const cands = reviewCandidates(events, { nowMs });
  assert.deepEqual(cands.map((c) => c.key), [
    'conflict:j-p-cb:j-p-ca', 'pending:j-p-pend', 'outcome:j-p-out:o-p-out',
    'interest-review:i-p', 'change-review:c-p:f-p', 'due:j-p-due', 'missed:o-p-teach',
  ], 'P5-C candidates sit between outcome and due, without displacing existing priorities');
  assert.equal(new Set(cands.map((c) => c.key)).size, cands.length, 'no duplicate keys');
  assert.equal(cands.some((c) => c.key === 'due:j-p-out'), false, 'P5-A same judgment not duplicated');
  const strict = { day: { growthReviewMaxItems: 2, growthReviewMaxChars: 900 } };
  const card = renderReviewCard(cands, strict);
  assert.deepEqual(card.accepted.map((c) => c.key), ['conflict:j-p-cb:j-p-ca', 'pending:j-p-pend']);
  for (const c of card.accepted) assert.ok(card.text.includes(c.block), 'whole block kept');
  const maxItems1 = renderReviewCard(cands, { day: { growthReviewMaxItems: 1, growthReviewMaxChars: 900 } });
  assert.deepEqual(maxItems1.accepted.map((c) => c.key), ['conflict:j-p-cb:j-p-ca'], 'over-budget dropped whole, not truncated');
});

test('P5-C AC4 去重与一次展示：同一兴趣一次；同一最新反馈一次；新反馈新 key；冷却/预算沿用', () => {
  const nowMs = NOW;
  const i1 = ev({ id: 'i-once', type: 'interest-noted', body: '喜欢散步', ts: '2026-01-01T10:00:00Z' });
  const r1 = ev({ id: 'r-once-1', type: 'interest-revisited', body: '第一次主动去散步', refs: ['i-once'], ts: '2026-01-05T10:00:00Z' });
  const r2 = ev({ id: 'r-once-2', type: 'interest-revisited', body: '第二次主动去散步', refs: ['i-once'], ts: '2026-01-10T10:00:00Z' });
  const c1 = ev({ id: 'c-once', type: 'intention-created', body: '想多走动', ts: '2026-01-01T10:00:00Z' });
  const u1 = ev({ id: 'u-once', type: 'utterance', body: '今天走了一圈', ts: '2026-01-02T10:00:00Z' });
  const a1 = ev({ id: 'a-once', type: 'intention-updated', body: '这次走了', refs: ['c-once', 'u-once'], ts: '2026-01-03T10:00:00Z' });
  const f1 = ev({ id: 'f-once-1', type: 'utterance', body: '走完心情松快', refs: ['a-once'], ts: '2026-01-04T10:00:00Z' });
  const f2 = ev({ id: 'f-once-2', type: 'utterance', body: '第二天又走了一圈', refs: ['a-once'], ts: '2026-01-06T10:00:00Z' });
  const events = [i1, r1, r2, c1, u1, a1, f1, f2];
  const cands = reviewCandidates(events, { nowMs });
  const interest = cands.filter((c) => c.kind === 'interest');
  assert.equal(interest.length, 1, 'same interest only one candidate');
  assert.equal(interest[0].key, 'interest-review:i-once');
  assert.ok(interest[0].block.includes('第二次主动去散步'), 'latest revisit used');
  assert.equal(interest[0].block.includes('第一次主动去散步'), false);
  const change = cands.filter((c) => c.kind === 'change');
  assert.equal(change.length, 1, 'same latest feedback only one candidate');
  assert.equal(change[0].key, 'change-review:c-once:f-once-2');
  assert.ok(change[0].block.includes('第二天又走了一圈'));
  assert.equal(change[0].block.includes('走完心情松快'), false, 'older feedback not mixed into latest card');
  const r = scheduleReview(events, OPEN, { nowMs, timeZone: 'UTC' });
  assert.deepEqual(r.offers.map((o) => o.key), ['interest-review:i-once', 'change-review:c-once:f-once-2']);
  assert.ok(r.text.includes('兴趣回看') && r.text.includes('改变回看'));
  const offers = r.offers.map((o) => offerEvent(o, '2026-01-20T09:00:00Z'));
  const withOffers = [...events, ...offers];
  assert.equal(scheduleReview(withOffers, OPEN, { nowMs, timeZone: 'UTC' }).text, '', 'same day no re-offer');
  const r3 = ev({ id: 'r-once-3', type: 'interest-revisited', body: '又一次去散步', refs: ['i-once'], ts: '2026-01-21T10:00:00Z' });
  const future = Date.parse('2026-02-10T10:00:00Z');
  const rerun = scheduleReview([...withOffers, r3], OPEN, { nowMs: future, timeZone: 'UTC' });
  assert.equal(rerun.offers.some((o) => o.key.startsWith('interest-review:')), false, 'same interest never repeats');
  assert.equal(rerun.offers.some((o) => o.key === 'change-review:c-once:f-once-2'), false, 'same latest feedback never repeats');
  const f3 = ev({ id: 'f-once-3', type: 'utterance', body: '后来觉得走完腿有点酸，但还是想走', refs: ['a-once'], ts: '2026-02-05T10:00:00Z' });
  const rerun2 = scheduleReview([...withOffers, r3, f3], OPEN, { nowMs: future, timeZone: 'UTC' });
  assert.deepEqual(rerun2.offers.map((o) => o.key), ['change-review:c-once:f-once-3']);
  assert.ok(rerun2.text.includes('后来觉得走完腿有点酸'));
  assert.deepEqual(createGrowthIndex([...withOffers, r3, f3]).scheduleReview(OPEN, { nowMs: future, timeZone: 'UTC' }), rerun2);
  const late = Date.parse('2026-05-01T10:00:00Z');
  assert.equal(reviewCandidates([i1, r1, c1, u1, a1, f1], { nowMs: late, fadeDays: 30 }).some((c) => c.kind === 'interest' || c.kind === 'change'), false, 'faded self candidates disappear');
});

test('P5-C AC5 索引同口径：数组/索引/增量/重建/乱序一致，候选字段逐字段相同', () => {
  const nowMs = NOW;
  const i1 = ev({ id: 'i-idx', type: 'interest-noted', body: '喜欢看云', ts: '2026-01-01T10:00:00Z' });
  const r1 = ev({ id: 'r-idx', type: 'interest-revisited', body: '今天又看了很久的云', refs: ['i-idx'], ts: '2026-01-09T10:00:00Z' });
  const c1 = ev({ id: 'c-idx', type: 'intention-created', body: '想多抬头看看', ts: '2026-01-01T10:00:00Z' });
  const u1 = ev({ id: 'u-idx', type: 'utterance', body: '今天抬头看了几次', ts: '2026-01-02T10:00:00Z' });
  const a1 = ev({ id: 'a-idx', type: 'intention-updated', body: '这次抬头看了', refs: ['c-idx', 'u-idx'], ts: '2026-01-03T10:00:00Z' });
  const f1 = ev({ id: 'f-idx', type: 'utterance', body: '抬头之后脖子舒服多了', refs: ['a-idx'], ts: '2026-01-04T10:00:00Z' });
  const jD = ev({ id: 'j-idx-due', body: '纯到期判断', ts: '2026-01-01T10:00:00Z' });
  const events = [i1, r1, c1, u1, a1, f1, jD];
  const full = reviewCandidates(events, { nowMs });
  assert.ok(full.some((c) => c.key === 'interest-review:i-idx'));
  assert.ok(full.some((c) => c.key === 'change-review:c-idx:f-idx'));
  const ix = createGrowthIndex(events);
  assert.deepEqual(ix.reviewCandidates({ nowMs }), full, 'indexed candidates equal array');
  assert.deepEqual(ix.scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), scheduleReview(events, OPEN, { nowMs, timeZone: 'UTC' }), 'indexed schedule equal array');
  assert.deepEqual(createGrowthIndex(events).reviewCandidates({ nowMs }), full, 'rebuild equal');
  const inc = createGrowthIndex(events.slice(0, 2));
  assert.deepEqual(inc.reviewCandidates({ nowMs }), reviewCandidates(events.slice(0, 2), { nowMs }));
  for (let k = 2; k < events.length; k += 1) {
    inc.absorb(events[k]);
    assert.deepEqual(inc.reviewCandidates({ nowMs }), reviewCandidates(events.slice(0, k + 1), { nowMs }), 'incremental k=' + k);
    assert.deepEqual(inc.scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), scheduleReview(events.slice(0, k + 1), OPEN, { nowMs, timeZone: 'UTC' }), 'incremental schedule k=' + k);
  }
  const shuffled = [events[5], events[2], events[0], events[6], events[3], events[1], events[4]];
  assert.deepEqual(createGrowthIndex(shuffled).reviewCandidates({ nowMs }), reviewCandidates(shuffled, { nowMs }), 'shuffled parity');
  assert.deepEqual(createGrowthIndex(shuffled).scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), scheduleReview(shuffled, OPEN, { nowMs, timeZone: 'UTC' }), 'shuffled schedule parity');
  const r1s = scheduleReview(events, OPEN, { nowMs, timeZone: 'UTC' });
  const withOffers = [...events, ...r1s.offers.map((o) => offerEvent(o, '2026-01-20T09:00:00Z'))];
  const future = Date.parse('2026-03-01T10:00:00Z');
  const ixOnce = createGrowthIndex(withOffers);
  assert.deepEqual(ixOnce.scheduleReview(OPEN, { nowMs: future, timeZone: 'UTC' }), scheduleReview(withOffers, OPEN, { nowMs: future, timeZone: 'UTC' }));
  assert.equal(ixOnce.scheduleReview(OPEN, { nowMs: future, timeZone: 'UTC' }).offers.some((o) => o.key === 'interest-review:i-idx' || o.key === 'change-review:c-idx:f-idx'), false);
});

test('P5-C AC5 坏输入/不可见/offer/断链 fail-closed：不抛、不泄漏、不编造', () => {
  const nowMs = NOW;
  for (const bad of [null, undefined, 'x', 42, {}, []]) {
    assert.doesNotThrow(() => reviewCandidates(bad, { nowMs }));
    assert.doesNotThrow(() => scheduleReview(bad, undefined, { nowMs, timeZone: 'UTC' }));
  }
  const badGetter = ev({ id: 'i-getter', type: 'interest-noted', body: '坏 getter 兴趣', ts: '2026-01-01T10:00:00Z' });
  Object.defineProperty(badGetter, 'refs', { get() { throw new Error('boom'); }, enumerable: true });
  assert.doesNotThrow(() => reviewCandidates([badGetter, null, 1, { type: 'interest-noted' }], { nowMs }));
  const i = ev({ id: 'i-broken', type: 'interest-noted', body: '断链兴趣', ts: '2026-01-01T10:00:00Z' });
  const orphan = ev({ id: 'r-orphan', type: 'interest-revisited', body: 'ORPHAN-REVISIT-BODY', refs: ['i-missing'], ts: '2026-01-02T10:00:00Z' });
  const c = ev({ id: 'c-broken', type: 'intention-created', body: '断链目标', ts: '2026-01-01T10:00:00Z' });
  const orphanFb = ev({ id: 'f-orphan', type: 'utterance', body: 'ORPHAN-FEEDBACK-BODY', refs: ['a-missing'], ts: '2026-01-02T10:00:00Z' });
  const cands = reviewCandidates([i, orphan, c, orphanFb], { nowMs });
  assert.equal(cands.some((x) => x.kind === 'interest' || x.kind === 'change'), false);
  const dump = JSON.stringify(cands);
  assert.equal(dump.includes('ORPHAN-REVISIT-BODY'), false);
  assert.equal(dump.includes('ORPHAN-FEEDBACK-BODY'), false);
  const i2 = ev({ id: 'i-off', type: 'interest-noted', body: 'offer 注入兴趣', ts: '2026-01-01T10:00:00Z' });
  const off = ev({ id: 'offer-inj', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: 'MARKER-OFFER-SELF-REVIEW', refs: ['i-off'], tags: ['growth-review-offer', 'growth-review-offer:interest-review:i-off'], ts: '2026-01-10T10:00:00Z' });
  const cands2 = reviewCandidates([i2, off], { nowMs });
  assert.equal(cands2.some((x) => x.kind === 'interest' && x.key === 'interest-review:i-off'), false);
  assert.equal(JSON.stringify(cands2).includes('MARKER-OFFER-SELF-REVIEW'), false);
});

test('P5-C AC5 真实入口（growth-nudge）：兴趣与改变都可上卡；删除回访/反馈后不泄漏、不回流；访客看不到 owner 材料', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5c-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const base = Date.now();
  const day = 86400000;
  const f1 = join(dir, 'interest.jsonl');
  writeWill({ file: f1, type: 'interest-noted', body: '我喜欢看星星', id: 'i-real', now: () => new Date(base - 10 * day) });
  writeWill({ file: f1, type: 'interest-revisited', body: '今晚又跑去看星星了', refs: ['i-real'], id: 'r-real', now: () => new Date(base - 8 * day) });
  const cfg1 = { ledgerFile: f1, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const text1 = presentL2RestPrompt('growth-nudge', cfg1);
  assert.ok(text1.includes('兴趣回看'), 'real entry shows interest review: ' + text1);
  assert.ok(text1.includes('我喜欢看星星') && text1.includes('今晚又跑去看星星了'));
  const offers1 = readEvents(f1).filter((e) => e.type === OFFER_TYPE);
  assert.equal(offers1.length, 1);
  assert.ok(offers1[0].tags.includes('growth-review-offer:interest-review:i-real'));
  const guest = presentL2RestPrompt('growth-nudge', { ledgerFile: f1, timeZone: 'UTC', viewer: 'guest', instanceId: 'i-1' });
  assert.equal(guest.includes('兴趣回看') || guest.includes('今晚又跑去看星星了'), false, 'guest no leak');

  const f2 = join(dir, 'interest-del.jsonl');
  writeWill({ file: f2, type: 'interest-noted', body: '删除回访后兴趣仍在', id: 'i-del', now: () => new Date(base - 10 * day) });
  writeWill({ file: f2, type: 'interest-revisited', body: 'DELETED-REVISIT-BODY', refs: ['i-del'], id: 'r-del', now: () => new Date(base - 8 * day) });
  openLedger({ file: f2 }).append({ turn_id: 't-p5c', ts: new Date().toISOString(), id: 'del-r', type: 'deleted', body: '删除回访', refs: ['r-del'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, tags: [] });
  const text2 = presentL2RestPrompt('growth-nudge', { ledgerFile: f2, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' });
  assert.equal(text2.includes('DELETED-REVISIT-BODY'), false, 'deleted revisit body not leaked');
  assert.equal(text2.includes('r-del'), false, 'deleted revisit id not leaked');
  assert.equal(text2.includes('兴趣回看'), false, 'deleted revisit does not generate interest review');

  const f3 = join(dir, 'change.jsonl');
  herSpeak({ file: f3, body: '我想更耐心', id: 'seed-real', now: () => new Date(base - 12 * day) });
  writeWill({ file: f3, type: 'intention-created', body: '我想更耐心', refs: ['seed-real'], id: 'c-real', now: () => new Date(base - 11 * day) });
  herSpeak({ file: f3, body: '我先听你说完', id: 'u-real', now: () => new Date(base - 10 * day) });
  writeWill({ file: f3, type: 'intention-updated', body: '这次先听完了', refs: ['c-real', 'u-real'], id: 'a-real', now: () => new Date(base - 9 * day) });
  herSpeak({ file: f3, body: '那次你先听我说完，我心里踏实多了', refs: ['a-real'], id: 'f-real', now: () => new Date(base - 8 * day) });
  const text3 = presentL2RestPrompt('growth-nudge', { ledgerFile: f3, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' });
  assert.ok(text3.includes('改变回看'), 'real entry shows change review: ' + text3);
  assert.ok(text3.includes('我想更耐心') && text3.includes('这次先听完了') && text3.includes('那次你先听我说完，我心里踏实多了'));
  const offers3 = readEvents(f3).filter((e) => e.type === OFFER_TYPE);
  assert.equal(offers3.length, 1);
  assert.ok(offers3[0].tags.includes('growth-review-offer:change-review:c-real:f-real'));

  const f4 = join(dir, 'change-del.jsonl');
  herSpeak({ file: f4, body: '我想更耐心', id: 'seed-del', now: () => new Date(base - 12 * day) });
  writeWill({ file: f4, type: 'intention-created', body: '删除反馈后目标仍在', refs: ['seed-del'], id: 'c-del', now: () => new Date(base - 11 * day) });
  herSpeak({ file: f4, body: '我先听你说完', id: 'u-del', now: () => new Date(base - 10 * day) });
  writeWill({ file: f4, type: 'intention-updated', body: '这次先听完了', refs: ['c-del', 'u-del'], id: 'a-del', now: () => new Date(base - 9 * day) });
  herSpeak({ file: f4, body: 'DELETED-FEEDBACK-BODY', refs: ['a-del'], id: 'f-del', now: () => new Date(base - 8 * day) });
  openLedger({ file: f4 }).append({ turn_id: 't-p5c', ts: new Date().toISOString(), id: 'del-f', type: 'deleted', body: '删除反馈', refs: ['f-del'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, tags: [] });
  const text4 = presentL2RestPrompt('growth-nudge', { ledgerFile: f4, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' });
  assert.equal(text4.includes('DELETED-FEEDBACK-BODY'), false, 'deleted feedback body not leaked');
  assert.equal(text4.includes('f-del'), false, 'deleted feedback id not leaked');
  assert.equal(text4.includes('改变回看'), false, 'deleted feedback does not generate change review');
});
