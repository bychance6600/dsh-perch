// T-105 / spec-ledger-latency@1：成长三节共享增量派生索引（growthindex.js）的语义等价与增量吸收回归。
// 对照物是原数组实现（growth.js / growthloop.js / growthreview.js / l2wirepresent.js）；本文件只验「结果不变 + 增量/失效」。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGrowthIndex, presentGrowthIndexed, presentGrowthReviewIndexed, presentRelevantGrowthIndexed,
} from '../../src/growthindex.js';
import * as G from '../../src/growth.js';
import * as L from '../../src/growthloop.js';
import * as R from '../../src/growthreview.js';
import { presentGrowth } from '../../src/l2wirepresent.js';

const DAY = 86400000;
const T0 = Date.parse('2026-12-26T04:41:00.000Z');

function makeEvent(seq, over = {}) {
  const ts = over.ts ?? new Date(T0 - (300 - seq) * 60000).toISOString();
  return {
    seq,
    id: `ev-${seq}`,
    turn_id: 't-105',
    type: 'judgment',
    ts,
    recorded_at: over.recorded_at ?? ts,
    body: `正文-${seq}`,
    body_hash: `sha256:${'0'.repeat(60)}${String(seq).padStart(4, '0')}`,
    refs: [],
    tags: [],
    fidelity: 'original',
    source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null },
    inferred: false,
    taint: null,
    taint_refs: [],
    evidence_refs: [],
    counterevidence_refs: [],
    prev_hash: null,
    self_hash: `sha256:${'1'.repeat(60)}${String(seq).padStart(4, '0')}`,
    ...over,
  };
}

/** 小型手工场景：due / pending / conflict（未处理+已处理）/ refined / refuted / legacy-review / missed / 自述 / 承诺 / 问题 / offer / 最近发言。 */
function craftedEvents() {
  const out = [];
  const add = (type, id, offsetMs, body, opts = {}) => {
    const ts = new Date(T0 + offsetMs).toISOString();
    out.push(makeEvent(out.length + 1, { id, type, ts, recorded_at: ts, body, ...opts }));
  };
  add('judgment', 'j-old', -20 * DAY, '我认下一条旧判断：不为了迎合别人把自己丢掉', { tags: ['stance:adopt'] });
  add('judgment', 'j-refine', -15 * DAY, '旧表述：先顾好自己', { tags: ['stance:adopt'] });
  add('revise', 'r-refine', -14 * DAY, '新表述：先顾好自己，再顾别人', { tags: ['refined'], refs: ['j-refine'] });
  add('judgment', 'j-refute', -15 * DAY, '我不需要别人帮忙', { tags: ['stance:adopt'] });
  add('revise', 'r-refute', -14 * DAY, '那条作废', { tags: ['refuted'], refs: ['j-refute'] });
  add('judgment', 'j-pend', -8 * DAY, '累了就停下来，不硬撑', { tags: ['stance:adopt'] });
  add('action-observed', 'a-pend', -7 * DAY, '累了那天我停下来休息。', { refs: ['j-pend'] });
  add('judgment', 'j-linked', -8 * DAY, '答应自己的事要做到', { tags: ['stance:adopt'] });
  add('action-observed', 'a-linked', -7 * DAY, '我按答应的做了。', { refs: ['j-linked'] });
  add('outcome-observed', 'o-linked', -6 * DAY, '做完之后心里踏实。', { refs: ['j-linked', 'a-linked'] });
  add('revise', 'r-linked', -5 * DAY, '确认，照旧', { tags: ['confirmed'], refs: ['j-linked'] });
  add('judgment', 'j-legacy', -20 * DAY, '被旧式复核过的判断', { tags: ['stance:adopt'] });
  add('utterance', 'legacy-review', -10 * DAY, '回头看过，仍然算数', { tags: ['legacy-review:self'], refs: ['j-legacy'] });
  add('judgment', 'j-ca', -8 * DAY, '我什么都可以自己扛', { tags: ['stance:adopt'] });
  add('judgment', 'j-cb', -5 * DAY, '我其实需要别人搭把手', { tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'] });
  add('judgment', 'j-resolved-c', -6 * DAY, '我从不害怕人群', { tags: ['stance:adopt'] });
  add('judgment', 'j-resolved-d', -5 * DAY, '热闹的人群让我心慌', { tags: ['stance:adopt', 'contradicts'], refs: ['j-resolved-c'] });
  add('revise', 'r-resolved', -4 * DAY, '那条作废', { tags: ['refuted'], refs: ['j-resolved-d'] });
  add('see', 'see-early', -16 * DAY, '他说，先顾好自己才有余力', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('see', 'see-old', -9 * DAY, '我最近一直在硬撑，也不想再迎合谁了', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('judgment', 'j1', -9 * DAY, '不为了迎合别人把自己丢掉，要有自己的想法', { tags: ['stance:adopt'], evidence_refs: ['see-early'], refs: ['see-old'] });
  add('judgment', 'j-self', -9 * DAY, '我是个不愿意迎合的人', { tags: ['self-statement', 'stance:adopt'], refs: ['see-old'] });
  add('refusal', 'refusal-1', -3 * DAY, '每天整理清单发给他这件事我不接');
  add('think', 'impression-1', -3 * DAY, '我对他有点佩服', { tags: ['impression'] });
  add('utterance', 'promise-1', -2 * DAY, '答应过周末一起去逛书店', { tags: ['promise'] });
  add('utterance', 'question-1', -2 * DAY, '你那天说的那句话是什么意思', { tags: ['question'] });
  add('utterance', 'teach-1', -5 * DAY, '以后要记得先问自己愿不愿意', { source: { kind: 'owner', person_id: null } });
  add('utterance', 'ack-1', -5 * DAY + 5 * 60000, '记下了');
  add('judgment', 'jwrite', -4 * DAY, '先问自己愿不愿意', { tags: ['stance:adopt'], refs: ['teach-1'] });
  add('growth-review-offer', 'offer-old-a', -4 * DAY, '旧提醒 A', { source: { kind: 'system', person_id: null }, tags: ['growth-review-offer', 'growth-review-offer:due:j-legacy', 'growth-review-card:review-card:2026-12-22:0'], refs: ['j-legacy'] });
  add('growth-review-offer', 'offer-old-b', -3.5 * DAY, '旧提醒 B', { source: { kind: 'system', person_id: null }, tags: ['growth-review-offer', 'growth-review-offer:due:j-legacy', 'growth-review-card:review-card:2026-12-23:1'], refs: ['j-legacy'] });
  add('growth-review-offer', 'offer-today', -2 * 3600000, '今天已经提醒过', { source: { kind: 'system', person_id: null }, tags: ['growth-review-offer', 'growth-review-offer:due:j-old', 'growth-review-card:review-card:2026-12-26:0'], refs: ['j-old'] });
  add('see', 'see-recent', -30 * 60000, '今天又在想迎合别人和自己的想法', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null }, refs: ['j1'] });
  add('see', 'see-recent-2', -20 * 60000, '听他们说先顾好自己', { source: { kind: 'other', person_id: 'x' }, audience: { kind: 'public', id: null } });
  add('see', 'see-recent-3', -10 * 60000, '也别忘了答应过的事', { source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } });
  add('judgment', 'j-end', -6 * DAY, '后来我学会先问自己愿不愿意，再答应别人', { tags: ['stance:adopt'] });
  return out;
}

/** 种子随机事件（JSON 合法形状，覆盖重复 id、乱序 ts、多 refs/evidence/legacy 等）。 */
function randomEvents(seed, n = 90) {
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const out = []; const ids = []; const judgmentIds = [];
  const bodies = ['不为了迎合别人把自己丢掉', '先顾好自己再顾别人', '我喜欢猫', '累了就停下来，不硬撑', '答应自己的事要做到', '慢热的人其实不慢热', '要有自己的想法'];
  for (let i = 0; i < n; i += 1) {
    const seq = i + 1;
    const type = pick(['judgment', 'judgment', 'judgment', 'utterance', 'see', 'revise', 'action-observed', 'outcome-observed', 'refusal', 'think', 'growth-review-offer', 'revision', 'judgment', 'utterance', 'see']);
    const ts = new Date(T0 - Math.floor(rnd() * 50 * DAY)).toISOString();
    const her = rnd() < 0.8;
    const src = her ? { kind: 'her', person_id: null } : pick([{ kind: 'owner', person_id: null }, { kind: 'other', person_id: 'p1' }, { kind: 'world', person_id: null }]);
    const aud = rnd() < 0.75 ? { kind: 'owner', id: null } : { kind: 'public', id: null };
    const id = `r${seed}-${i}`;
    let e;
    if (type === 'judgment') {
      const tags = []; if (rnd() < 0.6) tags.push('stance:adopt'); if (rnd() < 0.15) tags.push('stance:hold');
      if (rnd() < 0.18 && judgmentIds.length) tags.push('contradicts');
      if (rnd() < 0.12) tags.push('legacy-review:self');
      if (rnd() < 0.08) tags.push('self-statement');
      const refs = []; if (rnd() < 0.45 && ids.length) refs.push(pick(ids));
      const evidence = rnd() < 0.25 && ids.length ? [pick(ids)] : [];
      e = makeEvent(seq, { id, type, ts, body: `${pick(bodies)}（${i}）`, source: src, audience: aud, tags, refs, evidence_refs: evidence });
    } else if (type === 'revise' || type === 'revision') {
      const verdict = rnd() < 0.85 ? pick(['confirmed', 'refined', 'refuted']) : null;
      e = makeEvent(seq, { id, type, ts, body: `修订-${i}`, source: src, audience: aud, tags: verdict ? [verdict] : [], refs: judgmentIds.length ? [pick(judgmentIds)] : [] });
    } else if (type === 'action-observed' || type === 'outcome-observed') {
      const refs = judgmentIds.length ? [pick(judgmentIds)] : [];
      if (rnd() < 0.3 && ids.length) refs.push(pick(ids));
      e = makeEvent(seq, { id, type, ts, body: `${type}-${i}`, source: src, audience: aud, refs });
    } else if (type === 'growth-review-offer') {
      const key = pick(['due:' + (judgmentIds[0] || 'x'), 'pending:' + (judgmentIds[1] || 'y'), 'conflict:z:y', 'missed:m1']);
      e = makeEvent(seq, { id, type, ts, body: `提醒-${i}`, source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null }, tags: ['growth-review-offer', `growth-review-offer:${key}`, `growth-review-card:review-card:2026-12-2${i % 9}:${i % 2}`], refs: judgmentIds.length ? [pick(judgmentIds)] : [] });
    } else if (type === 'think') {
      e = makeEvent(seq, { id, type, ts, body: `印象-${i}`, source: src, audience: aud, tags: rnd() < 0.6 ? ['impression'] : [] });
    } else if (type === 'utterance') {
      const tags = []; if (rnd() < 0.2) tags.push('promise'); if (rnd() < 0.15) tags.push('question');
      const body = rnd() < 0.35 ? pick(['以后要有自己的想法，别一味迎合', '先顾好自己才有余力', '答应过的事要记得']) : `发言-${i}`;
      e = makeEvent(seq, { id, type, ts, body, source: src, audience: aud, tags, refs: rnd() < 0.2 && judgmentIds.length ? [pick(judgmentIds)] : [] });
    } else if (type === 'see') {
      const kind = pick(['owner', 'other', 'her']);
      e = makeEvent(seq, { id, type, ts, body: `${pick(bodies)} / 看到-${i}`, source: { kind, person_id: null }, audience: aud, refs: rnd() < 0.15 && judgmentIds.length ? [pick(judgmentIds)] : [] });
    } else if (type === 'refusal') {
      e = makeEvent(seq, { id, type, ts, body: `不接的事-${i}：迎合别人`, source: src, audience: aud });
    } else {
      e = makeEvent(seq, { id, type, ts, body: `其它-${i}`, source: src, audience: aud });
    }
    out.push(e);
    ids.push(id);
    if (type === 'judgment') judgmentIds.push(id);
  }
  return out;
}

const CONFIGS = [
  { name: 'T0-default', now: T0, tz: 'Asia/Shanghai', settings: undefined },
  { name: 'T0+8d-default', now: T0 + 8 * DAY, tz: 'Asia/Shanghai', settings: undefined },
  { name: 'T0+95d-UTC', now: T0 + 95 * DAY, tz: 'UTC', settings: undefined },
  { name: 'T0-12d', now: T0 - 12 * DAY, tz: 'Asia/Shanghai', settings: undefined },
  { name: 'turn-NY', now: T0, tz: 'America/New_York', settings: { day: { growthReviewMode: 'turn', growthReviewEveryTurns: 2, growthReviewDailyLimit: 2, growthReviewMaxChars: 900, growthReviewAfterDays: 3, growthReviewFadeDays: 30, growthReviewCooldownDays: 1, growthReviewMaxItems: 3, growthReviewMaxOffers: 1 } } },
  { name: 'off-badtz', now: T0, tz: 'Not/AZone', settings: { day: { growthReviewMode: 'off' } } },
];

function assertEquivalent(events, label) {
  const ids = [...new Set(events.filter((e) => e && e.type === 'judgment' && typeof e.id === 'string').map((e) => e.id))];
  const qids = [...new Set([...ids, 'no-such-id', '', ...events.slice(0, 5).map((e) => e && e.id).filter((x) => typeof x === 'string')])];
  const ix = createGrowthIndex(events);
  assert.deepEqual(ix.effectiveJudgments(), G.effectiveJudgments(events), `${label}: effectiveJudgments`);
  assert.deepEqual(ix.growthTrajectories(), G.growthTrajectories(events), `${label}: growthTrajectories`);
  assert.deepEqual(ix.findContradictions(), L.findContradictions(events), `${label}: findContradictions`);
  assert.deepEqual(ix.findContradictions({ maxItems: 1 }), L.findContradictions(events, { maxItems: 1 }), `${label}: findContradictions(1)`);
  for (const id of qids) {
    assert.deepEqual(ix.effectiveJudgmentOf(id), G.effectiveJudgmentOf(events, id), `${label}: effectiveJudgmentOf(${id})`);
    assert.deepEqual(ix.latestReviewOf(id), G.latestReviewOf(events, id), `${label}: latestReviewOf(${id})`);
    assert.deepEqual(ix.lastTouchedAt(id), G.lastTouchedAt(events, id), `${label}: lastTouchedAt(${id})`);
    assert.equal(ix.inUnresolvedContradiction(id), G.inUnresolvedContradiction(events, id), `${label}: inUnresolved(${id})`);
    assert.deepEqual(ix.trajectoryFor(id), G.trajectoryFor(events, id), `${label}: trajectoryFor(${id})`);
  }
  const baseKeys = ['due:j-old', 'pending:j-pend', 'conflict:j-cb:j-ca', 'missed:teach-1', 'due:j-legacy', 'nope'];
  for (const key of baseKeys) {
    assert.deepEqual(ix.offerHistoryOf(key, 0), R.offerHistoryOf(events, key, 0), `${label}: offerHistoryOf(${key})`);
    assert.deepEqual(ix.offerHistoryOf(key, T0 - 5 * DAY), R.offerHistoryOf(events, key, T0 - 5 * DAY), `${label}: offerHistoryOf(${key},after)`);
  }
  for (const c of CONFIGS) {
    for (const id of ids.slice(0, 45)) {
      assert.equal(ix.isFaded(id, { nowMs: c.now, fadeDays: 90 }), G.isFaded(events, id, { nowMs: c.now, fadeDays: 90 }), `${label}/${c.name}: isFaded(${id})`);
    }
    assert.deepEqual(ix.findMissedTeachings({ nowMs: c.now }), L.findMissedTeachings(events, { nowMs: c.now }), `${label}/${c.name}: findMissedTeachings`);
    assert.deepEqual(ix.findMissedTeachings({ nowMs: c.now, lookbackDays: 3 }), L.findMissedTeachings(events, { nowMs: c.now, lookbackDays: 3 }), `${label}/${c.name}: findMissedTeachings(lookback3)`);
    const rs = G.reviewSettingsOf(c.settings);
    assert.deepEqual(ix.relevantGrowth({ nowMs: c.now, settings: c.settings }), L.relevantGrowth(events, { nowMs: c.now, settings: c.settings }), `${label}/${c.name}: relevantGrowth`);
    assert.deepEqual(ix.reviewCandidates({ nowMs: c.now, afterDays: rs.afterDays, fadeDays: rs.fadeDays }), R.reviewCandidates(events, { nowMs: c.now, afterDays: rs.afterDays, fadeDays: rs.fadeDays }), `${label}/${c.name}: reviewCandidates`);
    assert.deepEqual(ix.scheduleReview(c.settings, { nowMs: c.now, timeZone: c.tz }), R.scheduleReview(events, c.settings, { nowMs: c.now, timeZone: c.tz }), `${label}/${c.name}: scheduleReview`);
    const o = { now: c.now, settings: c.settings, timeZone: c.tz };
    assert.equal(presentGrowthIndexed(ix, o), presentGrowth(events, o), `${label}/${c.name}: presentGrowth`);
    assert.deepEqual(presentGrowthReviewIndexed(ix, o), R.presentGrowthReview(events, o), `${label}/${c.name}: presentGrowthReview`);
    assert.equal(presentRelevantGrowthIndexed(ix, o), L.presentRelevantGrowth(events, o), `${label}/${c.name}: presentRelevantGrowth`);
  }
}

test('T-105 索引等价：手工场景（due/pending/conflict/refine/refute/legacy/missed/自述/offer/最近发言）', () => {
  assertEquivalent(craftedEvents(), 'crafted');
});

test('T-105 索引等价：种子随机事件（含重复 id 引用、乱序 ts、多 refs/evidence）', () => {
  for (const seed of [7, 21, 20261226]) assertEquivalent(randomEvents(seed, 84), `random-${seed}`);
});

test('T-105 增量吸收：逐条 absorb 后每一步都与全量/原实现一致（含相关池、轨迹、due、missed、offer）', () => {
  for (const seed of [3, 11]) {
    const all = randomEvents(seed, 76);
    const ix = createGrowthIndex(all.slice(0, 22));
    for (let k = 22; k < all.length; k += 1) {
      ix.absorb(all[k]);
      const prefix = all.slice(0, k + 1);
      if (k % 9 === 0 || k === all.length - 1) {
        assert.deepEqual(ix.effectiveJudgments(), G.effectiveJudgments(prefix), `seed${seed} k=${k}: effectiveJudgments`);
        assert.deepEqual(ix.growthTrajectories(), G.growthTrajectories(prefix), `seed${seed} k=${k}: growthTrajectories`);
        assert.deepEqual(ix.findContradictions(), L.findContradictions(prefix), `seed${seed} k=${k}: contradictions`);
        assert.deepEqual(ix.reviewCandidates({ nowMs: T0 }), R.reviewCandidates(prefix, { nowMs: T0 }), `seed${seed} k=${k}: reviewCandidates`);
        assert.deepEqual(ix.relevantGrowth({ nowMs: T0 }), L.relevantGrowth(prefix, { nowMs: T0 }), `seed${seed} k=${k}: relevantGrowth`);
        assert.deepEqual(ix.findMissedTeachings({ nowMs: T0 }), L.findMissedTeachings(prefix, { nowMs: T0 }), `seed${seed} k=${k}: missed`);
        assert.equal(presentGrowthIndexed(ix, { now: T0 }), presentGrowth(prefix, { now: T0 }), `seed${seed} k=${k}: presentGrowth`);
        assert.deepEqual(presentGrowthReviewIndexed(ix, { now: T0 }), R.presentGrowthReview(prefix, { now: T0 }), `seed${seed} k=${k}: nudge`);
        assert.equal(presentRelevantGrowthIndexed(ix, { now: T0 }), L.presentRelevantGrowth(prefix, { now: T0 }), `seed${seed} k=${k}: relevant`);
      }
    }
    assertEquivalent(all, `absorbed-${seed}`);
  }
});

test('T-105 增量吸收：手工场景从空索引起逐条 absorb 也逐步等价（含 reset 之外的各类事件）', () => {
  const all = craftedEvents();
  const ix = createGrowthIndex([]);
  for (let k = 0; k < all.length; k += 1) {
    ix.absorb(all[k]);
    if ([4, 10, 15, 18, 20, 26, 28, 31, all.length - 1].includes(k)) {
      const prefix = all.slice(0, k + 1);
      assert.deepEqual(ix.effectiveJudgments(), G.effectiveJudgments(prefix), `crafted absorb k=${k}: effs`);
      assert.deepEqual(ix.reviewCandidates({ nowMs: T0 }), R.reviewCandidates(prefix, { nowMs: T0 }), `crafted absorb k=${k}: candidates`);
      assert.deepEqual(ix.relevantGrowth({ nowMs: T0 }), L.relevantGrowth(prefix, { nowMs: T0 }), `crafted absorb k=${k}: relevant`);
      assert.equal(presentGrowthIndexed(ix, { now: T0 }), presentGrowth(prefix, { now: T0 }), `crafted absorb k=${k}: growth`);
      assert.deepEqual(presentGrowthReviewIndexed(ix, { now: T0 }), R.presentGrowthReview(prefix, { now: T0 }), `crafted absorb k=${k}: nudge`);
      assert.deepEqual(ix.findMissedTeachings({ nowMs: T0 }), L.findMissedTeachings(prefix, { nowMs: T0 }), `crafted absorb k=${k}: missed`);
    }
  }
});

test('T-105 坏输入：非普通对象 / 抛错 getter → degraded 回退原实现，不抛且结果一致', () => {
  const base = craftedEvents().slice(0, 14);
  class Thing {}
  const classy = Object.assign(new Thing(), makeEvent(90, { id: 'classy', type: 'judgment', body: '类实例判断' }));
  const g = makeEvent(91, { id: 'getter', type: 'judgment', body: 'x' });
  Object.defineProperty(g, 'tags', { get() { throw new Error('boom'); }, enumerable: true });
  const events = [...base, classy, g];
  assertEquivalent(events, 'degraded');
  const ix = createGrowthIndex(events);
  assert.equal(ix.degraded, true);
});

test('T-105 坏形状：非整数 seq / 坏 refs 的连线事件 → 轨迹走原实现回退，结果仍一致', () => {
  const j = makeEvent(1, { id: 'j-bad', type: 'judgment', body: '目标判断' });
  const a = makeEvent(2, { id: 'a-bad', type: 'action-observed', body: '行动坏 refs', refs: ['j-bad', null] });
  const o = makeEvent(3, { id: 'o-ok', type: 'outcome-observed', body: '后果', refs: ['j-bad'] });
  const j2 = makeEvent(4, { id: 'j-two', type: 'judgment', body: 'seq 坏', seq: 'two' });
  const events = [j, a, o, j2];
  const ix = createGrowthIndex(events);
  assert.equal(ix.degraded, false);
  assert.equal(ix.trajFallback, true);
  assert.deepEqual(ix.trajectoryFor('j-bad'), G.trajectoryFor(events, 'j-bad'));
  assert.deepEqual(ix.trajectoryFor('j-two'), G.trajectoryFor(events, 'j-two'));
  assert.deepEqual(ix.growthTrajectories(), G.growthTrajectories(events));
  assert.equal(presentGrowthIndexed(ix, { now: T0 }), presentGrowth(events, { now: T0 }));
  assert.deepEqual(ix.reviewCandidates({ nowMs: T0 }), R.reviewCandidates(events, { nowMs: T0 }));
});

test('T-105 同 id 多事件：重复判断 id / 重复 action id（事件顺序与 seq 顺序不一致）都与原实现一致', () => {
  const events = [
    makeEvent(1, { id: 'dup', type: 'judgment', body: '第一条重复 id 判断', tags: ['stance:adopt'] }),
    // 事件顺序里 seq6 的 action 先到、seq3 的后到；原实现 actionSeq 按事件顺序建 Map → 'a1' 记 seq3。
    makeEvent(6, { id: 'a1', type: 'action-observed', body: '行动（seq6）', refs: ['dup'] }),
    makeEvent(3, { id: 'a1', type: 'action-observed', body: '行动（seq3）', refs: ['dup'] }),
    makeEvent(4, { id: 'o1', type: 'outcome-observed', body: '后果（seq4，只经 a1 连）', refs: ['a1'] }),
    makeEvent(2, { id: 'dup', type: 'judgment', body: '第二条重复 id 判断（不该成为现行目标）', tags: ['stance:reject'] }),
    makeEvent(5, { id: 'r1', type: 'revise', body: '修正确认', refs: ['dup'], tags: ['confirmed'] }),
    makeEvent(7, { id: 'r1', type: 'revision', body: '旧式修订（重复 id 后到）', refs: ['dup'] }),
    makeEvent(8, { id: 'see-1', type: 'see', body: '最近在想要不要迎合别人', source: { kind: 'owner', person_id: null }, audience: { kind: 'public', id: null } }),
  ];
  assertEquivalent(events, 'duplicate-ids');
  const ix = createGrowthIndex(events);
  assert.equal(ix.trajectoryFor('dup').outcomes.length, 1, '经 seq3 的 action 连上的后果要算（原实现 Map 覆盖口径）');
  assert.deepEqual(ix.trajectoryFor('dup'), G.trajectoryFor(events, 'dup'));
});

test('T-105 乱序追加（低 seq 事件晚到）：增量索引仍与「按当前数组顺序重算」的原实现一致', () => {
  const all = randomEvents(33, 50);
  const late = all[5];
  const without = all.filter((_, i) => i !== 5);
  const arr = without.concat([late]); // 事件顺序变了（seq 不单调）
  const ix = createGrowthIndex(without);
  ix.absorb(late);
  assert.deepEqual(ix.effectiveJudgments(), G.effectiveJudgments(arr), 'effs');
  assert.deepEqual(ix.growthTrajectories(), G.growthTrajectories(arr), 'trajectories');
  assert.deepEqual(ix.findContradictions(), L.findContradictions(arr), 'contradictions');
  assert.deepEqual(ix.reviewCandidates({ nowMs: T0 }), R.reviewCandidates(arr, { nowMs: T0 }), 'candidates');
  assert.deepEqual(ix.relevantGrowth({ nowMs: T0 }), L.relevantGrowth(arr, { nowMs: T0 }), 'relevant');
  assert.deepEqual(ix.findMissedTeachings({ nowMs: T0 }), L.findMissedTeachings(arr, { nowMs: T0 }), 'missed');
  assert.equal(presentGrowthIndexed(ix, { now: T0 }), presentGrowth(arr, { now: T0 }), 'presentGrowth');
  assert.deepEqual(presentGrowthReviewIndexed(ix, { now: T0 }), R.presentGrowthReview(arr, { now: T0 }), 'nudge');
});

test('T-105 空账本 / 空数组：索引与原实现都回空且不抛', () => {
  const ix = createGrowthIndex([]);
  assert.deepEqual(ix.effectiveJudgments(), []);
  assert.deepEqual(ix.growthTrajectories(), { items: [], problems: [] });
  assert.deepEqual(ix.findContradictions(), []);
  assert.deepEqual(ix.reviewCandidates({ nowMs: T0 }), []);
  assert.deepEqual(ix.scheduleReview(undefined, { nowMs: T0, timeZone: 'UTC' }), { text: '', offers: [] });
  assert.equal(presentGrowthIndexed(ix, { now: T0 }), '');
  assert.equal(presentRelevantGrowthIndexed(ix, { now: T0 }), '');
  assert.deepEqual(presentGrowthReviewIndexed(ix, { now: T0 }), { text: '', offers: [] });
});

test('P3 现行性：refined B 后 confirmed/旧式修订不回退；refuted 不可用；重建/增量同源', () => {
  const A = '原文 A：我喜欢咖啡';
  const B = '修订 B：我更喜欢茶';
  const j1 = (seq) => makeEvent(seq, { id: 'p3-j1', type: 'judgment', body: A, tags: ['stance:adopt'] });
  const refine = (seq) => makeEvent(seq, { id: 'p3-refine', type: 'revise', body: B, tags: ['refined'], refs: ['p3-j1'] });
  const confirmed = (seq) => makeEvent(seq, { id: 'p3-confirm', type: 'revise', body: '回头看仍成立', tags: ['confirmed'], refs: ['p3-j1'] });
  const legacy = (seq) => makeEvent(seq, { id: 'p3-legacy', type: 'revision', body: '旧式修订', refs: ['p3-j1'] });
  const legacyJr = (seq) => makeEvent(seq, { id: 'p3-legacy-jr', type: 'judgment-revised', body: '旧式复核', refs: ['p3-j1'] });
  const refuted = (seq) => makeEvent(seq, { id: 'p3-refuted', type: 'revise', body: '作废', tags: ['refuted'], refs: ['p3-j1'] });

  const cases = [
    { label: 'A→refined B→confirmed', events: [j1(1), refine(2), confirmed(3)], verdict: 'confirmed', current: true, body: B, revisions: 2 },
    { label: 'A→confirmed（无 refined）', events: [j1(1), confirmed(2)], verdict: 'confirmed', current: true, body: A, revisions: 1 },
    { label: 'A→refined B→旧式 revision/judgment-revised', events: [j1(1), refine(2), legacy(3), legacyJr(4)], verdict: 'refined', current: true, body: B, revisions: 3 },
    { label: 'A→旧式 revision（无 refined）', events: [j1(1), legacy(2)], verdict: null, current: true, body: A, revisions: 1 },
    { label: 'A→refuted', events: [j1(1), refuted(2)], verdict: 'refuted', current: false, body: A, revisions: 1 },
  ];
  for (const c of cases) {
    const full = G.effectiveJudgmentOf(c.events, 'p3-j1');
    assert.ok(full !== null, `${c.label}: full 结果存在`);
    assert.equal(full.verdict, c.verdict, `${c.label}: verdict`);
    assert.equal(full.current, c.current, `${c.label}: current`);
    assert.equal(full.effectiveBody, c.body, `${c.label}: effectiveBody`);
    assert.equal(full.event.body, A, `${c.label}: 原判断正文保留`);
    const fullTraj = G.trajectoryFor(c.events, 'p3-j1');
    assert.equal(fullTraj.revisions.length, c.revisions, `${c.label}: 所有修订都在轨迹里`);

    const rebuilt = createGrowthIndex(c.events);
    assert.deepEqual(rebuilt.effectiveJudgmentOf('p3-j1'), full, `${c.label}: 重建 effectiveJudgmentOf`);
    assert.deepEqual(rebuilt.effectiveJudgments(), G.effectiveJudgments(c.events), `${c.label}: 重建全量现行列表`);
    assert.deepEqual(rebuilt.trajectoryFor('p3-j1'), fullTraj, `${c.label}: 重建轨迹`);
    assert.deepEqual(rebuilt.growthTrajectories(), G.growthTrajectories(c.events), `${c.label}: 重建全部轨迹`);

    const incremental = createGrowthIndex([]);
    for (const e of c.events) incremental.absorb(e);
    assert.deepEqual(incremental.effectiveJudgmentOf('p3-j1'), full, `${c.label}: 增量 effectiveJudgmentOf`);
    assert.deepEqual(incremental.effectiveJudgments(), G.effectiveJudgments(c.events), `${c.label}: 增量全量现行列表`);
    assert.deepEqual(incremental.trajectoryFor('p3-j1'), fullTraj, `${c.label}: 增量轨迹`);
    assert.deepEqual(incremental.growthTrajectories(), G.growthTrajectories(c.events), `${c.label}: 增量全部轨迹`);
  }

  // 乱序追加：先到 confirmed（seq 3），后补 refined（seq 2）——正文仍取 refined B，与顺序输入一致。
  const outOfOrder = createGrowthIndex([j1(1), confirmed(3)]);
  assert.equal(outOfOrder.effectiveJudgmentOf('p3-j1').effectiveBody, A, '补 refined 前用原文');
  outOfOrder.absorb(refine(2));
  const ordered = G.effectiveJudgmentOf([j1(1), refine(2), confirmed(3)], 'p3-j1');
  assert.deepEqual(outOfOrder.effectiveJudgmentOf('p3-j1'), ordered, '乱序追加后与顺序输入对拍');
  assert.equal(outOfOrder.effectiveJudgmentOf('p3-j1').effectiveBody, B, '乱序追加后正文仍是 B');
  assert.deepEqual(outOfOrder.effectiveJudgments(), G.effectiveJudgments([j1(1), refine(2), confirmed(3)]), '乱序追加后现行列表对拍');

  // refuted 不出现在默认现行材料里；原判断与全部修订仍可查。
  const refutedEvents = [j1(1), refuted(2)];
  assert.equal(G.effectiveJudgments(refutedEvents).filter((e) => e.current === true).length, 0, 'refuted 没有现行项');
  assert.deepEqual(createGrowthIndex(refutedEvents).trajectoryFor('p3-j1'), G.trajectoryFor(refutedEvents, 'p3-j1'));
});
