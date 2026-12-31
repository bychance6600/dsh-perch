// P5-D 关系修复回看：只读派生、来源/停止/一次/优先级/索引/删除安全。
// 合成账本 + 临时目录，不读真实数据、不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewCandidates, scheduleReview, renderReviewCard, OFFER_TYPE } from '../../src/growthreview.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { presentL2RestPrompt } from '../../plugin/index.js';

const OWNER_AUD = { kind: 'owner', id: null };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-01-10T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const her = (over) => ev(over);
const owner = (over) => ev({ source: { kind: 'owner', person_id: 'o1' }, ...over });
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

test('P5-D AC1/AC2 来源与停止：仅她已 repair-proposed 且之后有非 her 明确引用新记录才生成；普通聊天/沉默/慢回/时间/offer/未引用/接受/拒绝/暂停/停止不生成', () => {
  const nowMs = NOW;
  const events = [];
  const add = (...xs) => { for (const x of xs) events.push(x); };
  // 生成：sign 指回 rupture
  const r1 = her({ id: 'r1', type: 'rupture-noted', body: '我上次话说重了，让你不舒服', ts: '2026-01-01T10:00:00Z' });
  const p1 = her({ id: 'p1', type: 'repair-proposed', body: '上次是我话说重了，想跟你道个歉', refs: ['r1'], ts: '2026-01-02T10:00:00Z' });
  const s1 = owner({ id: 's1', type: 'interaction-observed', body: '对方说那天确实有点难受', refs: ['r1'], ts: '2026-01-05T10:00:00Z' });
  add(r1, p1, s1);
  // 生成：sign 指回 proposal
  const r2 = her({ id: 'r2', type: 'rupture-noted', body: '第二次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p2 = her({ id: 'p2', type: 'repair-proposed', body: '第二次修复提案原句', refs: ['r2'], ts: '2026-01-02T10:00:00Z' });
  const s2 = owner({ id: 's2', type: 'utterance', body: '对方主动提起那天的事', refs: ['p2'], ts: '2026-01-05T10:00:00Z' });
  add(r2, p2, s2);
  // 不生成：普通聊天无引用
  const r3 = her({ id: 'r3', type: 'rupture-noted', body: '第三次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p3 = her({ id: 'p3', type: 'repair-proposed', body: '第三次修复提案原句', refs: ['r3'], ts: '2026-01-02T10:00:00Z' });
  const s3 = owner({ id: 's3', type: 'utterance', body: '今天天气不错', refs: [], ts: '2026-01-05T10:00:00Z' });
  add(r3, p3, s3);
  // 不生成：正文为空 / 空白
  const r4 = her({ id: 'r4', type: 'rupture-noted', body: '第四次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p4 = her({ id: 'p4', type: 'repair-proposed', body: '第四次修复提案原句', refs: ['r4'], ts: '2026-01-02T10:00:00Z' });
  const s4 = owner({ id: 's4', type: 'interaction-observed', body: '   ', refs: ['r4'], ts: '2026-01-05T10:00:00Z' });
  add(r4, p4, s4);
  // 不生成：只有对方 repair-proposed，没有她本人提案
  const r5 = her({ id: 'r5', type: 'rupture-noted', body: '第五次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const s5 = owner({ id: 's5', type: 'repair-proposed', body: '对方先提修复', refs: ['r5'], ts: '2026-01-02T10:00:00Z' });
  add(r5, s5);
  // 不生成：已 repair-accepted（repaired）
  const r6 = her({ id: 'r6', type: 'rupture-noted', body: '第六次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p6 = her({ id: 'p6', type: 'repair-proposed', body: '第六次修复提案原句', refs: ['r6'], ts: '2026-01-02T10:00:00Z' });
  const a6 = owner({ id: 'a6', type: 'repair-accepted', body: '对方接受了', refs: ['r6'], ts: '2026-01-03T10:00:00Z' });
  const s6 = owner({ id: 's6', type: 'interaction-observed', body: 'REPAIR-ACCEPTED-SIGN', refs: ['r6'], ts: '2026-01-05T10:00:00Z' });
  add(r6, p6, a6, s6);
  // 不生成：repair-declined
  const r7 = her({ id: 'r7', type: 'rupture-noted', body: '第七次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p7 = her({ id: 'p7', type: 'repair-proposed', body: '第七次修复提案原句', refs: ['r7'], ts: '2026-01-02T10:00:00Z' });
  const d7 = owner({ id: 'd7', type: 'repair-declined', body: '对方拒绝了', refs: ['r7'], ts: '2026-01-03T10:00:00Z' });
  const s7 = owner({ id: 's7', type: 'interaction-observed', body: 'REPAIR-DECLINED-SIGN', refs: ['r7'], ts: '2026-01-05T10:00:00Z' });
  add(r7, p7, d7, s7);
  // 不生成：sign 早于 proposal
  const r8 = her({ id: 'r8', type: 'rupture-noted', body: '第八次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const s8 = owner({ id: 's8', type: 'interaction-observed', body: '早于提案的新迹象', refs: ['r8'], ts: '2026-01-03T10:00:00Z' });
  const p8 = her({ id: 'p8', type: 'repair-proposed', body: '第八次修复提案原句', refs: ['r8'], ts: '2026-01-02T10:00:00Z' });
  add(r8, s8, p8);
  // 不生成：她自己的新记录（非 her 来源要求）
  const r20 = her({ id: 'r20', type: 'rupture-noted', body: '第二十次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p20 = her({ id: 'p20', type: 'repair-proposed', body: '第二十次修复提案原句', refs: ['r20'], ts: '2026-01-02T10:00:00Z' });
  const s20 = her({ id: 's20', type: 'utterance', body: 'HER-OWN-SIGN', refs: ['r20'], ts: '2026-01-05T10:00:00Z' });
  add(r20, p20, s20);
  // 不生成：未恢复的 contact-paused
  const r10 = her({ id: 'r10', type: 'rupture-noted', body: '第十次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p10 = her({ id: 'p10', type: 'repair-proposed', body: '第十次修复提案原句', refs: ['r10'], ts: '2026-01-02T10:00:00Z' });
  const s10 = owner({ id: 's10', type: 'interaction-observed', body: 'PAUSED-SIGN', refs: ['r10'], ts: '2026-01-05T10:00:00Z' });
  const pause10 = owner({ id: 'pause10', type: 'contact-paused', body: '先别聊了', refs: ['r10'], ts: '2026-01-06T10:00:00Z' });
  // 不生成：未恢复的 contact-stop-requested
  const r11 = her({ id: 'r11', type: 'rupture-noted', body: '第十一次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p11 = her({ id: 'p11', type: 'repair-proposed', body: '第十一次修复提案原句', refs: ['r11'], ts: '2026-01-02T10:00:00Z' });
  const s11 = owner({ id: 's11', type: 'interaction-observed', body: 'STOPPED-SIGN', refs: ['r11'], ts: '2026-01-05T10:00:00Z' });
  const stop11 = ev({ id: 'stop11', type: 'contact-stop-requested', body: '对方不想聊', refs: ['r11'], source: { kind: 'system', person_id: null }, ts: '2026-01-06T10:00:00Z' });
  // 生成：contact-paused 后已 contact-resumed
  const r12 = her({ id: 'r12', type: 'rupture-noted', body: '第十二次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p12 = her({ id: 'p12', type: 'repair-proposed', body: '第十二次修复提案原句', refs: ['r12'], ts: '2026-01-02T10:00:00Z' });
  const s12 = owner({ id: 's12', type: 'interaction-observed', body: '恢复后的新迹象', refs: ['r12'], ts: '2026-01-05T10:00:00Z' });
  const pause12 = owner({ id: 'pause12', type: 'contact-paused', body: '先停一下', refs: ['r12'], ts: '2026-01-06T10:00:00Z' });
  const resume12 = her({ id: 'resume12', type: 'contact-resumed', body: '可以继续聊了', refs: ['r12'], ts: '2026-01-07T10:00:00Z' });
  add(r12, p12, s12, pause12, resume12);
  // 不生成：offer 不能当新迹象
  const r13 = her({ id: 'r13', type: 'rupture-noted', body: '第十三次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p13 = her({ id: 'p13', type: 'repair-proposed', body: '第十三次修复提案原句', refs: ['r13'], ts: '2026-01-02T10:00:00Z' });
  const off13 = ev({ id: 'off13', type: OFFER_TYPE, body: 'MARKER-OFFER-REPAIR', refs: ['r13'], source: { kind: 'system', person_id: null }, tags: ['growth-review-offer', 'growth-review-offer:repair-review:r13'], ts: '2026-01-05T10:00:00Z' });
  add(r13, p13, off13);
  // 生成：see 类型、other 来源
  const r14 = her({ id: 'r14', type: 'rupture-noted', body: '第十四次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p14 = her({ id: 'p14', type: 'repair-proposed', body: '第十四次修复提案原句', refs: ['r14'], ts: '2026-01-02T10:00:00Z' });
  const s14 = owner({ id: 's14', type: 'see', body: '之后再见到时气氛缓和了些', refs: ['r14'], ts: '2026-01-05T10:00:00Z' });
  add(r14, p14, s14);
  const r15 = her({ id: 'r15', type: 'rupture-noted', body: '第十五次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p15 = her({ id: 'p15', type: 'repair-proposed', body: '第十五次修复提案原句', refs: ['r15'], ts: '2026-01-02T10:00:00Z' });
  const s15 = ev({ id: 's15', type: 'utterance', body: '别的来源说那件事过去了', refs: ['r15'], source: { kind: 'other', person_id: 'x' }, ts: '2026-01-05T10:00:00Z' });
  add(r15, p15, s15);
  // 不生成：非明确关系/对话记录类型（judgment）
  const r16 = her({ id: 'r16', type: 'rupture-noted', body: '第十六次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p16 = her({ id: 'p16', type: 'repair-proposed', body: '第十六次修复提案原句', refs: ['r16'], ts: '2026-01-02T10:00:00Z' });
  const s16 = owner({ id: 's16', type: 'judgment', body: 'JUDGMENT-NOT-SIGN', refs: ['r16'], ts: '2026-01-05T10:00:00Z' });
  add(r16, p16, s16);
  // 生成：owner utterance 明确指回
  const r17 = her({ id: 'r17', type: 'rupture-noted', body: '第十七次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p17 = her({ id: 'p17', type: 'repair-proposed', body: '第十七次修复提案原句', refs: ['r17'], ts: '2026-01-02T10:00:00Z' });
  const s17 = owner({ id: 's17', type: 'utterance', body: '对方说愿意再聊聊', refs: ['r17'], ts: '2026-01-05T10:00:00Z' });
  add(r17, p17, s17);
  // 不生成：断链 refs 指向不存在的破裂
  const orphan = owner({ id: 'orphan', type: 'interaction-observed', body: 'ORPHAN-REPAIR-BODY', refs: ['r-missing'], ts: '2026-01-05T10:00:00Z' });
  // 不生成：坏 refs（含非字符串）
  const r21 = her({ id: 'r21', type: 'rupture-noted', body: '第二十一次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p21 = her({ id: 'p21', type: 'repair-proposed', body: '第二十一次修复提案原句', refs: ['r21'], ts: '2026-01-02T10:00:00Z' });
  const s21 = owner({ id: 's21', type: 'interaction-observed', body: 'BAD-REFS-SIGN', refs: ['r21', null], ts: '2026-01-05T10:00:00Z' });
  add(orphan, r21, p21, s21);

  const frozen = deepFreeze(structuredClone(events));
  const cands = reviewCandidates(frozen, { nowMs });
  const repair = cands.filter((c) => c.kind === 'repair');
  assert.deepEqual(repair.map((c) => c.key), [
    'repair-review:r1', 'repair-review:r2', 'repair-review:r12', 'repair-review:r14', 'repair-review:r15', 'repair-review:r17',
  ], 'only her proposal + later non-her explicit referenced record generates');
  const byKey = new Map(repair.map((c) => [c.key, c]));
  const c1 = byKey.get('repair-review:r1');
  assert.equal(c1.label, '关系修复回看');
  assert.deepEqual(c1.refs, ['r1', 'p1', 's1']);
  for (const s of ['我上次话说重了，让你不舒服', 'r1', '2026-01-01', '上次是我话说重了，想跟你道个歉', 'p1', '2026-01-02', '对方说那天确实有点难受', 's1', '2026-01-05', '再关心', '不要求对方回应或原谅', '不想聊就停']) {
    assert.ok(c1.block.includes(s), 'repair block includes ' + s);
  }
  for (const w of ['已原谅', '已和好']) assert.equal(c1.block.includes(w), false, 'repair block avoids ' + w);
  const dump = JSON.stringify(cands);
  for (const leak of [
    'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r10', 'r11', 'r13', 'r16', 'r20', 'r21',
    '今天天气不错', 'REPAIR-ACCEPTED-SIGN', 'REPAIR-DECLINED-SIGN', 'PAUSED-SIGN', 'STOPPED-SIGN',
    'MARKER-OFFER-REPAIR', 'JUDGMENT-NOT-SIGN', 'HER-OWN-SIGN', 'ORPHAN-REPAIR-BODY', 'BAD-REFS-SIGN',
  ]) assert.equal(dump.includes(leak), false, 'no leak of ' + leak);
  assert.deepEqual(reviewCandidates(frozen, { nowMs }), cands, 'read-only and deterministic');
  // 停止信号单独验证（全局接触状态语义与 relationState.paused 同口径）。
  assert.equal(reviewCandidates([r10, p10, s10, pause10], { nowMs }).some((c) => c.kind === 'repair'), false, 'unrestored contact-paused stops candidate');
  assert.equal(JSON.stringify(reviewCandidates([r10, p10, s10, pause10], { nowMs })).includes('PAUSED-SIGN'), false);
  assert.equal(reviewCandidates([r11, p11, s11, stop11], { nowMs }).some((c) => c.kind === 'repair'), false, 'unrestored contact-stop-requested stops candidate');
  assert.equal(JSON.stringify(reviewCandidates([r11, p11, s11, stop11], { nowMs })).includes('STOPPED-SIGN'), false);
});

test('P5-D AC3 优先级/预算/一次展示/淡出：关系修复排在改变回看之后、到期之前；同一 rupture 只一次，新迹象不绕过', () => {
  const nowMs = NOW;
  const cA = her({ id: 'j-d-ca', body: '不迎合', ts: '2026-01-01T10:00:00Z' });
  const cB = her({ id: 'j-d-cb', body: '要顺着说', tags: ['stance:adopt', 'contradicts'], refs: ['j-d-ca'], ts: '2026-01-02T10:00:00Z' });
  const jP = her({ id: 'j-d-pend', body: '待补判断', ts: '2026-01-10T10:00:00Z' });
  const aP = her({ id: 'a-d-pend', type: 'action-observed', body: '做了还没结果', refs: ['j-d-pend'], ts: '2026-01-11T10:00:00Z' });
  const jO = her({ id: 'j-d-out', body: '结果回看判断', ts: '2026-01-08T10:00:00Z' });
  const aO = her({ id: 'a-d-out', type: 'action-observed', body: '按它做了', refs: ['j-d-out'], ts: '2026-01-09T10:00:00Z' });
  const oO = her({ id: 'o-d-out', type: 'outcome-observed', body: '有了新结果', refs: ['j-d-out'], ts: '2026-01-10T10:00:00Z' });
  const iI = her({ id: 'i-d', type: 'interest-noted', body: '喜欢拼图', ts: '2026-01-01T10:00:00Z' });
  const rI = her({ id: 'r-d', type: 'interest-revisited', body: '又拼了一晚拼图', refs: ['i-d'], ts: '2026-01-10T10:00:00Z' });
  const cC = her({ id: 'c-d', type: 'intention-created', body: '想早点睡', ts: '2026-01-01T10:00:00Z' });
  const uC = her({ id: 'u-d', type: 'utterance', body: '昨晚十一点就关了手机', ts: '2026-01-02T10:00:00Z' });
  const aC = her({ id: 'a-d', type: 'intention-updated', body: '这次提前睡了', refs: ['c-d', 'u-d'], ts: '2026-01-03T10:00:00Z' });
  const fC = her({ id: 'f-d', type: 'utterance', body: '早睡之后第二天精神好多了', refs: ['a-d'], ts: '2026-01-04T10:00:00Z' });
  const rR = her({ id: 'ru-d', type: 'rupture-noted', body: '关系破裂原句', ts: '2026-01-01T10:00:00Z' });
  const pR = her({ id: 'pr-d', type: 'repair-proposed', body: '她的修复提案原句', refs: ['ru-d'], ts: '2026-01-02T10:00:00Z' });
  const sR = owner({ id: 'sg-d', type: 'interaction-observed', body: '之后的新迹象原句', refs: ['ru-d'], ts: '2026-01-05T10:00:00Z' });
  const jD = her({ id: 'j-d-due', body: '到期判断', ts: '2026-01-01T10:00:00Z' });
  const teach = owner({ id: 'o-d-teach', type: 'utterance', action: 'say', body: '以后要有自己的想法', tags: ['inbound'], ts: '2026-01-19T10:00:00Z' });
  const ack = her({ id: 'h-d-ack', type: 'utterance', action: 'say', body: '记住了', ts: '2026-01-19T10:00:05Z' });
  const events = [cA, cB, jP, aP, jO, aO, oO, iI, rI, cC, uC, aC, fC, rR, pR, sR, jD, teach, ack];
  const cands = reviewCandidates(events, { nowMs });
  assert.deepEqual(cands.map((c) => c.key), [
    'conflict:j-d-cb:j-d-ca', 'pending:j-d-pend', 'outcome:j-d-out:o-d-out',
    'interest-review:i-d', 'change-review:c-d:f-d', 'repair-review:ru-d',
    'due:j-d-due', 'missed:o-d-teach',
  ], 'repair sits after change and before due, without displacing old/P5-A/B/C priorities');
  assert.equal(new Set(cands.map((c) => c.key)).size, cands.length, 'no duplicate keys');
  const strict = renderReviewCard(cands, { day: { growthReviewMaxItems: 3, growthReviewMaxChars: 2000 } });
  assert.deepEqual(strict.accepted.map((c) => c.key), [
    'conflict:j-d-cb:j-d-ca', 'pending:j-d-pend', 'outcome:j-d-out:o-d-out',
  ], 'tight maxItems drops lower-priority repair whole rather than displacing higher ones');
  assert.equal(strict.text.includes('repair-review:'), false);
  const tailCands = cands.slice(4);
  const withRepair = renderReviewCard(tailCands, { day: { growthReviewMaxItems: 3, growthReviewMaxChars: 2000 } });
  assert.deepEqual(withRepair.accepted.map((c) => c.key), ['change-review:c-d:f-d', 'repair-review:ru-d', 'due:j-d-due']);
  assert.ok(withRepair.text.includes(withRepair.accepted[1].block), 'repair block kept whole when it fits');

  // 同一 rupture 一次：上卡后新迹象不重复；淡出沿用
  const rOnce = her({ id: 'r-once', type: 'rupture-noted', body: '一次性破裂原句', ts: '2026-01-01T10:00:00Z' });
  const pOnce = her({ id: 'p-once', type: 'repair-proposed', body: '一次性修复提案原句', refs: ['r-once'], ts: '2026-01-02T10:00:00Z' });
  const sOnce = owner({ id: 's-once', type: 'interaction-observed', body: '第一次新迹象', refs: ['r-once'], ts: '2026-01-05T10:00:00Z' });
  const onceEvents = [rOnce, pOnce, sOnce];
  const r = scheduleReview(onceEvents, OPEN, { nowMs, timeZone: 'UTC' });
  assert.deepEqual(r.offers.map((o) => o.key), ['repair-review:r-once']);
  assert.ok(r.text.includes('关系修复回看'));
  const offers = r.offers.map((o) => offerEvent(o, '2026-01-20T09:00:00Z'));
  const withOffers = [...onceEvents, ...offers];
  assert.equal(scheduleReview(withOffers, OPEN, { nowMs, timeZone: 'UTC' }).text, '', 'same day no re-offer');
  const future = Date.parse('2026-03-01T10:00:00Z');
  const sOnce2 = owner({ id: 's-once-2', type: 'interaction-observed', body: '又一个新迹象', refs: ['r-once'], ts: '2026-02-05T10:00:00Z' });
  const rerun = scheduleReview([...withOffers, sOnce2], OPEN, { nowMs: future, timeZone: 'UTC' });
  assert.equal(rerun.offers.some((o) => o.key === 'repair-review:r-once'), false, 'same rupture only once even with new sign');
  const late = Date.parse('2026-05-01T10:00:00Z');
  assert.equal(reviewCandidates([rOnce, pOnce, sOnce], { nowMs: late, fadeDays: 30 }).some((c) => c.kind === 'repair'), false, 'faded repair candidate disappears');
});

test('P5-D AC4 索引同口径：数组/索引/增量/重建/乱序逐字段一致，停止信号也一致', () => {
  const nowMs = NOW;
  const r = her({ id: 'r-idx', type: 'rupture-noted', body: '索引破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = her({ id: 'p-idx', type: 'repair-proposed', body: '索引修复提案原句', refs: ['r-idx'], ts: '2026-01-02T10:00:00Z' });
  const s = owner({ id: 's-idx', type: 'interaction-observed', body: '索引新迹象原句', refs: ['p-idx'], ts: '2026-01-09T10:00:00Z' });
  const jD = her({ id: 'j-idx-due', body: '纯到期判断', ts: '2026-01-01T10:00:00Z' });
  const events = [r, p, s, jD];
  const full = reviewCandidates(events, { nowMs });
  assert.ok(full.some((c) => c.key === 'repair-review:r-idx'));
  const fullSchedule = scheduleReview(events, OPEN, { nowMs, timeZone: 'UTC' });
  const ix = createGrowthIndex(events);
  assert.deepEqual(ix.reviewCandidates({ nowMs }), full, 'indexed candidates equal array');
  assert.deepEqual(ix.scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), fullSchedule, 'indexed schedule equal array');
  assert.deepEqual(createGrowthIndex(events).reviewCandidates({ nowMs }), full, 'rebuild equal');
  const inc = createGrowthIndex(events.slice(0, 2));
  assert.deepEqual(inc.reviewCandidates({ nowMs }), reviewCandidates(events.slice(0, 2), { nowMs }));
  for (let k = 2; k < events.length; k += 1) {
    inc.absorb(events[k]);
    assert.deepEqual(inc.reviewCandidates({ nowMs }), reviewCandidates(events.slice(0, k + 1), { nowMs }), 'incremental k=' + k);
    assert.deepEqual(inc.scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), scheduleReview(events.slice(0, k + 1), OPEN, { nowMs, timeZone: 'UTC' }), 'incremental schedule k=' + k);
  }
  const shuffled = [events[2], events[0], events[3], events[1]];
  assert.deepEqual(createGrowthIndex(shuffled).reviewCandidates({ nowMs }), reviewCandidates(shuffled, { nowMs }), 'shuffled parity');
  assert.deepEqual(createGrowthIndex(shuffled).scheduleReview(OPEN, { nowMs, timeZone: 'UTC' }), scheduleReview(shuffled, OPEN, { nowMs, timeZone: 'UTC' }), 'shuffled schedule parity');
  const stop = ev({ id: 'stop-idx', type: 'contact-stop-requested', body: '停止', refs: ['r-idx'], source: { kind: 'system', person_id: null }, ts: '2026-01-10T10:00:00Z' });
  const stopped = [...events, stop];
  assert.deepEqual(createGrowthIndex(stopped).reviewCandidates({ nowMs }), reviewCandidates(stopped, { nowMs }), 'stop parity');
  assert.equal(reviewCandidates(stopped, { nowMs }).some((c) => c.kind === 'repair'), false);
});

test('P5-D AC4 坏输入/断链/offer/自身记录 fail-closed：不抛、不泄漏、不编造', () => {
  const nowMs = NOW;
  for (const bad of [null, undefined, 'x', 42, {}, []]) {
    assert.doesNotThrow(() => reviewCandidates(bad, { nowMs }));
    assert.doesNotThrow(() => scheduleReview(bad, undefined, { nowMs, timeZone: 'UTC' }));
  }
  const badGetter = her({ id: 'r-getter', type: 'rupture-noted', body: '坏 getter 破裂', ts: '2026-01-01T10:00:00Z' });
  Object.defineProperty(badGetter, 'refs', { get() { throw new Error('boom'); }, enumerable: true });
  assert.doesNotThrow(() => reviewCandidates([badGetter, null, 1, { type: 'rupture-noted' }], { nowMs }));
  const r = her({ id: 'r-broken', type: 'rupture-noted', body: '断链破裂', ts: '2026-01-01T10:00:00Z' });
  const p = her({ id: 'p-broken', type: 'repair-proposed', body: '断链提案', refs: ['r-broken'], ts: '2026-01-02T10:00:00Z' });
  const orphan = owner({ id: 's-orphan', type: 'interaction-observed', body: 'ORPHAN-SIGN-BODY', refs: ['missing-target'], ts: '2026-01-05T10:00:00Z' });
  const cands = reviewCandidates([r, p, orphan], { nowMs });
  assert.equal(cands.some((x) => x.kind === 'repair'), false);
  const dump = JSON.stringify(cands);
  assert.equal(dump.includes('ORPHAN-SIGN-BODY'), false);
  const rOff = her({ id: 'r-off', type: 'rupture-noted', body: 'offer 注入破裂', ts: '2026-01-01T10:00:00Z' });
  const pOff = her({ id: 'p-off', type: 'repair-proposed', body: 'offer 注入提案', refs: ['r-off'], ts: '2026-01-02T10:00:00Z' });
  const off = ev({ id: 'offer-inj', type: OFFER_TYPE, source: { kind: 'system', person_id: null }, body: 'MARKER-OFFER-REPAIR-2', refs: ['r-off'], tags: ['growth-review-offer', 'growth-review-offer:repair-review:r-off'], ts: '2026-01-10T10:00:00Z' });
  const cands2 = reviewCandidates([rOff, pOff, off], { nowMs });
  assert.equal(cands2.some((x) => x.kind === 'repair' && x.key === 'repair-review:r-off'), false);
  assert.equal(JSON.stringify(cands2).includes('MARKER-OFFER-REPAIR-2'), false);
  const rHer = her({ id: 'r-her', type: 'rupture-noted', body: '她自己再说一遍', ts: '2026-01-01T10:00:00Z' });
  const pHer = her({ id: 'p-her', type: 'repair-proposed', body: '她自己的提案', refs: ['r-her'], ts: '2026-01-02T10:00:00Z' });
  const sHer = her({ id: 's-her', type: 'utterance', body: 'HER-OWN-SIGN-2', refs: ['r-her'], ts: '2026-01-05T10:00:00Z' });
  const cands3 = reviewCandidates([rHer, pHer, sHer], { nowMs });
  assert.equal(cands3.some((x) => x.kind === 'repair'), false);
  assert.equal(JSON.stringify(cands3).includes('HER-OWN-SIGN-2'), false);
});

test('P5-D AC5 真实入口（growth-nudge）：可上卡、只写 offer 不写关系事件；删除新迹象/提案后不泄漏、不回流；访客看不到 owner 材料', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5d-'));
  t.after(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const base = Date.now();
  const day = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  const append = (file, e) => openLedger({ file }).append({
    turn_id: 't-p5d', ts: e.ts, id: e.id, type: e.type, body: e.body, refs: e.refs || [],
    source: e.source, audience: e.audience || OWNER_AUD, tags: e.tags || [],
  });
  const f1 = join(dir, 'repair.jsonl');
  append(f1, { id: 'r-real', type: 'rupture-noted', body: 'REAL-RUPTURE-BODY 我上次话说重了', refs: [], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 10 * day) });
  append(f1, { id: 'p-real', type: 'repair-proposed', body: 'REAL-PROPOSAL-BODY 想跟你道个歉', refs: ['r-real'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 8 * day) });
  append(f1, { id: 's-real', type: 'interaction-observed', body: 'REAL-SIGN-BODY 对方说那天确实有点难受', refs: ['r-real'], source: { kind: 'owner', person_id: 'o1' }, audience: OWNER_AUD, ts: iso(base - 6 * day) });
  const cfg1 = { ledgerFile: f1, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' };
  const text1 = presentL2RestPrompt('growth-nudge', cfg1);
  assert.ok(text1.includes('关系修复回看'), 'real entry shows repair review: ' + text1);
  for (const s of ['REAL-RUPTURE-BODY', 'REAL-PROPOSAL-BODY', 'REAL-SIGN-BODY', 'r-real', 'p-real', 's-real']) assert.ok(text1.includes(s), 'real entry includes ' + s);
  const ledger1 = readEvents(f1);
  const offers1 = ledger1.filter((e) => e.type === OFFER_TYPE);
  assert.equal(offers1.length, 1);
  assert.ok(offers1[0].tags.includes('growth-review-offer:repair-review:r-real'));
  const relationAfter = ledger1.filter((e) => ['repair-proposed', 'repair-accepted', 'repair-declined', 'contact-paused', 'contact-stop-requested'].includes(e.type));
  assert.deepEqual(relationAfter.map((e) => e.id), ['p-real'], 'no automatic relationship write, only the original proposal');
  const guest = presentL2RestPrompt('growth-nudge', { ledgerFile: f1, timeZone: 'UTC', viewer: 'guest', instanceId: 'i-1' });
  assert.equal(guest.includes('关系修复回看') || guest.includes('REAL-SIGN-BODY') || guest.includes('REAL-PROPOSAL-BODY'), false, 'guest no leak');

  const f2 = join(dir, 'repair-del-sign.jsonl');
  append(f2, { id: 'r-del', type: 'rupture-noted', body: '删除新迹象后的破裂', refs: [], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 10 * day) });
  append(f2, { id: 'p-del', type: 'repair-proposed', body: '删除新迹象后的提案', refs: ['r-del'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 8 * day) });
  append(f2, { id: 's-del', type: 'interaction-observed', body: 'DELETED-SIGN-BODY', refs: ['r-del'], source: { kind: 'owner', person_id: 'o1' }, audience: OWNER_AUD, ts: iso(base - 6 * day) });
  append(f2, { id: 'del-s', type: 'deleted', body: '删除新迹象', refs: ['s-del'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, ts: iso(base - 5 * day) });
  const text2 = presentL2RestPrompt('growth-nudge', { ledgerFile: f2, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' });
  assert.equal(text2.includes('DELETED-SIGN-BODY'), false, 'deleted sign body not leaked');
  assert.equal(text2.includes('s-del'), false, 'deleted sign id not leaked');
  assert.equal(text2.includes('关系修复回看'), false, 'deleted sign does not generate repair review');

  const f3 = join(dir, 'repair-del-proposal.jsonl');
  append(f3, { id: 'r-del2', type: 'rupture-noted', body: '删除提案后的破裂', refs: [], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 10 * day) });
  append(f3, { id: 'p-del2', type: 'repair-proposed', body: 'DELETED-PROPOSAL-BODY', refs: ['r-del2'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: iso(base - 8 * day) });
  append(f3, { id: 's-del2', type: 'interaction-observed', body: '删除提案后的新迹象', refs: ['r-del2'], source: { kind: 'owner', person_id: 'o1' }, audience: OWNER_AUD, ts: iso(base - 6 * day) });
  append(f3, { id: 'del-p', type: 'deleted', body: '删除提案', refs: ['p-del2'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, ts: iso(base - 5 * day) });
  const text3 = presentL2RestPrompt('growth-nudge', { ledgerFile: f3, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-1' });
  assert.equal(text3.includes('DELETED-PROPOSAL-BODY'), false, 'deleted proposal body not leaked');
  assert.equal(text3.includes('p-del2'), false, 'deleted proposal id not leaked');
  assert.equal(text3.includes('关系修复回看'), false, 'deleted proposal does not generate repair review');
});
