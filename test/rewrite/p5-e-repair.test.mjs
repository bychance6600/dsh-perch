// P5-E AC1 关系修复回看与改变/兴趣回看的边界复现：合成账本，不读真实数据、不联网、不修改旧测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewCandidates, scheduleReview, OFFER_TYPE } from '../../src/growthreview.js';
import { createGrowthIndex, growthViewOf, clearGrowthIndexCache } from '../../src/growthindex.js';
import { readerFromHost } from '../../src/authority.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { tombstoneEvent } from '../../tools/offline/amend.js';
import { deletionClosure } from '../../src/affectpresent.js';
import { presentL2RestPrompt } from '../../plugin/index.js';
import { willState } from '../../src/will.js';

const A = { kind: 'person', id: 'A' };
const B = { kind: 'person', id: 'B' };
const OWNER_AUD = { kind: 'owner', id: null };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-01-10T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const her = (over) => ev(over);
const ownerA = (over) => ev({ source: { kind: 'owner', person_id: 'A' }, audience: A, ...over });
const ownerB = (over) => ev({ source: { kind: 'owner', person_id: 'B' }, audience: B, ...over });
const ownerP = (over) => ev({ source: { kind: 'owner', person_id: 'o1' }, audience: OWNER_AUD, ...over });
const systemA = (over) => ev({ source: { kind: 'system', person_id: null }, audience: A, ...over });
const personHer = (aud, over) => ev({ source: { kind: 'her', person_id: aud.id }, audience: aud, ...over });
const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
};
const offerEvent = (offer, ts) => ev({
  id: 'offer:' + offer.key + ':' + ts, type: OFFER_TYPE, action: 'think',
  source: { kind: 'system', person_id: null }, audience: OWNER_AUD, body: offer.body, refs: offer.refs,
  tags: ['growth-review-offer', 'growth-review-offer:' + offer.key, 'growth-review-card:' + offer.cardId], ts,
});
const OPEN = { day: { growthReviewDailyLimit: 3, growthReviewMaxItems: 3, growthReviewMaxChars: 1800, growthReviewCooldownDays: 1, growthReviewFadeDays: 90, growthReviewAfterDays: 3 } };
const NOW = Date.parse('2026-01-20T10:00:00Z');

const repairs = (events, nowMs = NOW) => reviewCandidates(events, { nowMs }).filter((c) => c.kind === 'repair');
const parity = (events, opts) => {
  const full = reviewCandidates(events, opts);
  const ix = createGrowthIndex(events);
  assert.deepEqual(ix.reviewCandidates(opts), full, 'indexed candidates equal array');
  assert.deepEqual(createGrowthIndex(events).reviewCandidates(opts), full, 'rebuild equal');
  if (events.length > 1) {
    const inc = createGrowthIndex([events[0]]);
    for (let k = 1; k < events.length; k += 1) {
      inc.absorb(events[k]);
      assert.deepEqual(inc.reviewCandidates(opts), reviewCandidates(events.slice(0, k + 1), opts), 'incremental parity k=' + k);
    }
  }
  return full;
};

test('P5-E AC1 跨人恢复：B 的恢复不能解开 A 的可恢复暂停；A 的恢复才行', () => {
  const r = personHer(A, { id: 'r-cross', type: 'rupture-noted', body: '对 A 的破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = personHer(A, { id: 'p-cross', type: 'repair-proposed', body: '对 A 的修复提案', refs: ['r-cross'], ts: '2026-01-02T10:00:00Z' });
  const s = ownerA({ id: 's-cross', type: 'interaction-observed', body: '对 A 的新迹象', refs: ['r-cross'], ts: '2026-01-05T10:00:00Z' });
  const pauseA = ownerA({ id: 'pause-A', type: 'contact-paused', body: 'A 先说停一下', refs: ['r-cross'], ts: '2026-01-06T10:00:00Z' });
  const resumeB = ev({ id: 'resume-B', type: 'contact-resumed', source: { kind: 'system', person_id: null }, audience: B, body: 'B 恢复了', refs: ['r-cross'], ts: '2026-01-07T10:00:00Z' });
  const still = [r, p, s, pauseA, resumeB];
  assert.equal(parity(still, { nowMs: NOW }).some((c) => c.key === 'repair-review:r-cross'), false, 'B 的恢复不能解除 A 的暂停');
  assert.equal(JSON.stringify(reviewCandidates(still, { nowMs: NOW })).includes('s-cross'), false, '暂停未解除时不泄漏新迹象');
  const resumeA = ev({ id: 'resume-A', type: 'contact-resumed', source: { kind: 'system', person_id: null }, audience: A, body: 'A 恢复了', refs: ['r-cross'], ts: '2026-01-08T10:00:00Z' });
  const resumed = [r, p, s, pauseA, resumeA];
  assert.ok(parity(resumed, { nowMs: NOW }).some((c) => c.key === 'repair-review:r-cross'), 'A 的恢复解除 A 的暂停');
});

test('P5-E AC1 硬停沿用 contactgate：block/kicked 后同人恢复也不解除', () => {
  for (const reason of ['block', 'kicked']) {
    const r = personHer(A, { id: 'r-hard-' + reason, type: 'rupture-noted', body: '硬停破裂原句', ts: '2026-01-01T10:00:00Z' });
    const p = personHer(A, { id: 'p-hard-' + reason, type: 'repair-proposed', body: '硬停修复提案', refs: [r.id], ts: '2026-01-02T10:00:00Z' });
    const s = ownerA({ id: 's-hard-' + reason, type: 'interaction-observed', body: '硬停后的新迹象', refs: [r.id], ts: '2026-01-05T10:00:00Z' });
    const stop = systemA({ id: 'stop-hard-' + reason, type: 'contact-stop-requested', body: '硬停', refs: [r.id], tags: ['contact', 'contact:stop', 'reason:' + reason], ts: '2026-01-06T10:00:00Z' });
    const resume = ev({ id: 'resume-hard-' + reason, type: 'contact-resumed', source: { kind: 'system', person_id: null }, audience: A, body: '恢复', refs: [r.id], ts: '2026-01-07T10:00:00Z' });
    const events = [r, p, s, stop, resume];
    assert.equal(parity(events, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, reason + ' 硬停不可被恢复解开');
  }
  // 软停 mute 可被同联系人恢复
  const r = personHer(A, { id: 'r-muted', type: 'rupture-noted', body: '禁言破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = personHer(A, { id: 'p-muted', type: 'repair-proposed', body: '禁言修复提案', refs: [r.id], ts: '2026-01-02T10:00:00Z' });
  const s = ownerA({ id: 's-muted', type: 'interaction-observed', body: '解禁后的新迹象', refs: [r.id], ts: '2026-01-05T10:00:00Z' });
  const stop = systemA({ id: 'stop-muted', type: 'contact-stop-requested', body: '禁言', refs: [r.id], tags: ['contact', 'contact:stop', 'reason:muted'], ts: '2026-01-06T10:00:00Z' });
  const resume = ev({ id: 'resume-muted', type: 'contact-resumed', source: { kind: 'system', person_id: null }, audience: A, body: '解禁', refs: [r.id], ts: '2026-01-07T10:00:00Z' });
  assert.ok(parity([r, p, s, stop, resume], { nowMs: NOW }).some((c) => c.kind === 'repair'), '可恢复的禁言解除后生成');
});

test('P5-E AC1 不同人物迹象不误接：B 的迹象不能作为 A 破裂的新迹象', () => {
  const r = personHer(A, { id: 'r-person', type: 'rupture-noted', body: 'A 的破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = personHer(A, { id: 'p-person', type: 'repair-proposed', body: 'A 的修复提案', refs: ['r-person'], ts: '2026-01-02T10:00:00Z' });
  const sB = ownerB({ id: 's-person-B', type: 'interaction-observed', body: 'B 的迹象原句', refs: ['r-person'], ts: '2026-01-05T10:00:00Z' });
  const wrong = [r, p, sB];
  assert.equal(parity(wrong, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, 'B 的迹象不能接到 A 的破裂');
  assert.equal(JSON.stringify(reviewCandidates(wrong, { nowMs: NOW })).includes('B 的迹象原句'), false);
  const sA = ownerA({ id: 's-person-A', type: 'interaction-observed', body: 'A 的迹象原句', refs: ['r-person'], ts: '2026-01-05T10:00:00Z' });
  const right = [r, p, sA];
  assert.deepEqual(parity(right, { nowMs: NOW }).filter((c) => c.kind === 'repair').map((c) => c.refs), [['r-person', 'p-person', 's-person-A']]);
  // 直接指回提案的 B 迹象同样不接
  const pSignB = ownerB({ id: 's-on-p-B', type: 'utterance', body: 'B 直接回提案', refs: ['p-person'], ts: '2026-01-06T10:00:00Z' });
  assert.equal(parity([r, p, pSignB], { nowMs: NOW }).some((c) => c.kind === 'repair'), false);
});

test('P5-E AC1 以最新本人提案为界：提案更新后旧迹象不再用；新提案之后的新迹象才用', () => {
  const r = personHer(A, { id: 'r-upd', type: 'rupture-noted', body: '更新破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p1 = personHer(A, { id: 'p-upd-1', type: 'repair-proposed', body: '第一次修复提案', refs: ['r-upd'], ts: '2026-01-02T10:00:00Z' });
  const s1 = ownerA({ id: 's-upd-1', type: 'interaction-observed', body: '旧提案后的迹象', refs: ['r-upd'], ts: '2026-01-05T10:00:00Z' });
  const p2 = personHer(A, { id: 'p-upd-2', type: 'repair-proposed', body: '第二次修复提案', refs: ['r-upd'], ts: '2026-01-08T10:00:00Z' });
  const stale = [r, p1, s1, p2];
  assert.equal(parity(stale, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, '最新提案之后没有新迹象时不回用旧迹象');
  assert.equal(JSON.stringify(reviewCandidates(stale, { nowMs: NOW })).includes('旧提案后的迹象'), false);
  const s2 = ownerA({ id: 's-upd-2', type: 'interaction-observed', body: '新提案后的迹象', refs: ['r-upd'], ts: '2026-01-09T10:00:00Z' });
  const fresh = parity([r, p1, s1, p2, s2], { nowMs: NOW }).filter((c) => c.kind === 'repair');
  assert.deepEqual(fresh.map((c) => c.refs), [['r-upd', 'p-upd-2', 's-upd-2']]);
  assert.ok(fresh[0].block.includes('第二次修复提案') && !fresh[0].block.includes('第一次修复提案'));
});

test('P5-E AC1 直接指回提案的拒绝/接受也须停（不只指回破裂）', () => {
  for (const type of ['repair-accepted', 'repair-declined']) {
    const r = personHer(A, { id: 'r-direct-' + type, type: 'rupture-noted', body: '直接回应破裂原句', ts: '2026-01-01T10:00:00Z' });
    const p = personHer(A, { id: 'p-direct-' + type, type: 'repair-proposed', body: '直接回应修复提案', refs: [r.id], ts: '2026-01-02T10:00:00Z' });
    const resp = ownerA({ id: 'resp-direct-' + type, type, body: type === 'repair-accepted' ? '对方接受了提案' : '对方拒绝了提案', refs: [p.id], ts: '2026-01-04T10:00:00Z' });
    const s = ownerA({ id: 's-direct-' + type, type: 'interaction-observed', body: '回应后的新迹象', refs: [r.id], ts: '2026-01-05T10:00:00Z' });
    const events = [r, p, resp, s];
    assert.equal(parity(events, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, type + ' 直接指回提案也停止回看');
  }
  // 指回破裂的接受仍停（旧链保留）
  const r = her({ id: 'r-accept-rupture', type: 'rupture-noted', body: '旧链破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = her({ id: 'p-accept-rupture', type: 'repair-proposed', body: '旧链修复提案', refs: [r.id], ts: '2026-01-02T10:00:00Z' });
  const acc = ownerA({ id: 'acc-rupture', type: 'repair-accepted', body: '接受', refs: [r.id], ts: '2026-01-04T10:00:00Z' });
  const s = ownerA({ id: 's-accept-rupture', type: 'interaction-observed', body: '接受后的新迹象', refs: [r.id], ts: '2026-01-05T10:00:00Z' });
  assert.equal(parity([r, p, acc, s], { nowMs: NOW }).some((c) => c.kind === 'repair'), false);
});

test('P5-E AC1 同一破裂一次：新迹象不重复上卡；数组/索引/增量一致', () => {
  const r = personHer(A, { id: 'r-once-e', type: 'rupture-noted', body: '一次破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = personHer(A, { id: 'p-once-e', type: 'repair-proposed', body: '一次修复提案', refs: [r.id], ts: '2026-01-02T10:00:00Z' });
  const s = ownerA({ id: 's-once-e', type: 'interaction-observed', body: '第一次新迹象', refs: [r.id], ts: '2026-01-05T10:00:00Z' });
  const events = [r, p, s];
  const r1 = scheduleReview(events, OPEN, { nowMs: NOW, timeZone: 'UTC' });
  assert.deepEqual(r1.offers.map((o) => o.key), ['repair-review:r-once-e']);
  assert.deepEqual(createGrowthIndex(events).scheduleReview(OPEN, { nowMs: NOW, timeZone: 'UTC' }), r1);
  const offers = r1.offers.map((o) => offerEvent(o, '2026-01-20T09:00:00Z'));
  const s2 = ownerA({ id: 's-once-e-2', type: 'interaction-observed', body: '第二次新迹象', refs: [r.id], ts: '2026-02-05T10:00:00Z' });
  const future = Date.parse('2026-03-01T10:00:00Z');
  const after = [...events, ...offers, s2];
  const r2 = scheduleReview(after, OPEN, { nowMs: future, timeZone: 'UTC' });
  assert.equal(r2.offers.some((o) => o.key === 'repair-review:r-once-e'), false, '同一破裂一次');
  assert.deepEqual(createGrowthIndex(after).scheduleReview(OPEN, { nowMs: future, timeZone: 'UTC' }), r2);
});

test('P5-E AC1 迟到改变反馈的淡出：以最新反馈时间计淡出，不以旧目标/旧尝试计', () => {
  const c = her({ id: 'c-late', type: 'intention-created', body: '想早点睡', ts: '2026-01-01T10:00:00Z' });
  const u = her({ id: 'u-late', type: 'utterance', body: '昨晚十一点关了手机', ts: '2026-01-02T10:00:00Z' });
  const a = her({ id: 'a-late', type: 'intention-updated', body: '这次提前睡了', refs: ['c-late', 'u-late'], ts: '2026-01-03T10:00:00Z' });
  const f = her({ id: 'f-late', type: 'utterance', body: '迟到反馈：这周确实精神好多了', refs: ['a-late'], ts: '2026-04-01T10:00:00Z' });
  const events = [c, u, a, f];
  const soon = Date.parse('2026-04-10T10:00:00Z');
  const fresh = parity(events, { nowMs: soon, fadeDays: 30 });
  assert.deepEqual(fresh.filter((x) => x.kind === 'change').map((x) => x.key), ['change-review:c-late:f-late'], '迟到反馈落到目标淡出窗内仍应回看');
  const gone = Date.parse('2026-06-01T10:00:00Z');
  assert.equal(parity(events, { nowMs: gone, fadeDays: 30 }).some((x) => x.kind === 'change'), false, '最新反馈也淡出后消失');
});

test('P5-E AC1 多目标回访：willState 重开所有明确引用的非终态兴趣，去重且不改非兴趣/已结束条目', () => {
  const i1 = her({ id: 'i-m1', type: 'interest-noted', body: '喜欢看云', ts: '2026-01-01T10:00:00Z' });
  const i2 = her({ id: 'i-m2', type: 'interest-noted', body: '喜欢散步', ts: '2026-01-01T10:00:00Z' });
  const iEnded = her({ id: 'i-m3', type: 'interest-noted', body: '已经结束的兴趣', ts: '2026-01-01T10:00:00Z' });
  const iEndedEv = her({ id: 'i-m3-end', type: 'interest-ended', body: '这个兴趣不做了', refs: ['i-m3'], ts: '2026-01-02T10:00:00Z' });
  const p1 = her({ id: 'ip-m1', type: 'interest-paused', body: '先少看点云', refs: ['i-m1'], ts: '2026-01-02T10:00:00Z' });
  const p2 = her({ id: 'ip-m2', type: 'interest-paused', body: '先少走点路', refs: ['i-m2'], ts: '2026-01-02T10:00:00Z' });
  const c = her({ id: 'c-mnot', type: 'intention-created', body: '想早点睡', ts: '2026-01-01T10:00:00Z' });
  const cSus = her({ id: 'c-mnot-sus', type: 'intention-suspended', body: '先搁着', refs: ['c-mnot'], ts: '2026-01-02T10:00:00Z' });
  // 重复引用 + 指回非兴趣 + 指回已结束兴趣：两个非终态兴趣都重开，非兴趣和已结束不动。
  const revisit = her({ id: 'ir-multi', type: 'interest-revisited', body: '今天又看云又散步', refs: ['i-m1', 'i-m2', 'i-m1', 'c-mnot', 'i-m3'], ts: '2026-01-05T10:00:00Z' });
  const events = [i1, i2, iEnded, iEndedEv, p1, p2, c, cSus, revisit];
  const state = willState(events, { allEvents: events });
  const byId = new Map(state.items.map((x) => [x.id, x]));
  assert.equal(byId.get('i-m1').status, 'open', '第一个暂停兴趣被重开');
  assert.equal(byId.get('i-m2').status, 'open', '第二个暂停兴趣被重开');
  assert.equal(byId.get('i-m3').status, 'ended', '已结束兴趣不改');
  assert.equal(byId.get('c-mnot').status, 'suspended', '非兴趣条目不改');
  const interest = parity(events, { nowMs: NOW }).filter((x) => x.kind === 'interest');
  assert.deepEqual(interest.map((x) => x.key).sort(), ['interest-review:i-m1', 'interest-review:i-m2'], '双兴趣都重开生成两条，数组/索引/增量一致');
  // 两个都开放时，一次回访指回两个兴趣各出一条。
  const openBoth = [i1, i2, her({ id: 'ir-open-both', type: 'interest-revisited', body: '又看云又散步', refs: ['i-m1', 'i-m2'], ts: '2026-01-06T10:00:00Z' })];
  const interest2 = parity(openBoth, { nowMs: NOW }).filter((x) => x.kind === 'interest');
  assert.deepEqual(interest2.map((x) => x.key).sort(), ['interest-review:i-m1', 'interest-review:i-m2']);
});

test('P5-E AC1 真实 tombstoneEvent + 生产删除投影：原话置空后停止仍生效且不泄露，停止不回流且邻条正常', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p5e2-repair-'));
  t.after(() => { try { clearGrowthIndexCache(); } catch { /* ignore */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const file = join(dir, 'events.jsonl');
  const day = 86400000;
  const base = Date.parse('2026-12-20T10:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const append = (e) => openLedger({ file }).append({
    turn_id: 't-e-repair2', ts: e.ts, id: e.id, type: e.type, action: e.action || 'think',
    body: e.body, refs: e.refs || [], source: e.source, audience: e.audience, tags: e.tags || [],
  });
  const herSrc = { kind: 'her', person_id: null };
  const ownerSrc = { kind: 'owner', person_id: 'o1' };
  const r = append({ id: 'r-del2', type: 'rupture-noted', body: 'REPAIR2-RUPTURE-BODY 破裂原句', source: herSrc, audience: OWNER_AUD, ts: iso(base - 10 * day) });
  append({ id: 'p-del2', type: 'repair-proposed', body: 'REPAIR2-PROPOSAL-BODY 修复提案', refs: [r.id], source: herSrc, audience: OWNER_AUD, ts: iso(base - 8 * day) });
  const o = append({ id: 'o-del2', type: 'utterance', action: 'say', body: 'REPAIR2-OWNER-ORIGINAL 主人原话', source: ownerSrc, audience: OWNER_AUD, ts: iso(base - 6 * day) });
  append({ id: 'stop-del2', type: 'interaction-observed', action: 'think', body: '她记下停止不再跟进', tags: ['repair-stop'], refs: ['r-del2', 'p-del2', 'o-del2'], source: herSrc, audience: OWNER_AUD, ts: iso(base - 5 * day) });
  append({ id: 'direct-del2', type: 'see', action: 'see', body: 'REPAIR2-DIRECT-SIGN 之后的直接迹象', refs: ['r-del2'], source: ownerSrc, audience: OWNER_AUD, ts: iso(base - 4 * day) });
  // 未停邻条正例：另一条破裂没有 repair-stop，删除别人的原话不能连带压掉它。
  const rN = append({ id: 'r-neighbor', type: 'rupture-noted', body: 'REPAIR2-NEIGHBOR-RUPTURE 邻条破裂', source: herSrc, audience: OWNER_AUD, ts: iso(base - 10 * day + 1000) });
  append({ id: 'p-neighbor', type: 'repair-proposed', body: 'REPAIR2-NEIGHBOR-PROPOSAL 邻条提案', refs: [rN.id], source: herSrc, audience: OWNER_AUD, ts: iso(base - 8 * day + 1000) });
  append({ id: 'o-neighbor', type: 'utterance', action: 'say', body: 'REPAIR2-NEIGHBOR-OWNER 邻条主人原话', source: ownerSrc, audience: OWNER_AUD, ts: iso(base - 6 * day + 1000) });
  append({ id: 'direct-neighbor', type: 'see', action: 'see', body: 'REPAIR2-NEIGHBOR-SIGN 邻条直接迹象', refs: [rN.id], source: ownerSrc, audience: OWNER_AUD, ts: iso(base - 4 * day + 1000) });
  const ownerReader = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'i-e-repair2' });
  const guestReader = readerFromHost({ authenticated: true, viewer: 'guest', instanceId: 'i-e-repair2' });
  const repairKeysOf = (eventsOrIx) => {
    const cands = typeof eventsOrIx.reviewCandidates === 'function' ? eventsOrIx.reviewCandidates({ nowMs: base }) : reviewCandidates(eventsOrIx, { nowMs: base });
    return cands.filter((c) => c.kind === 'repair').map((c) => c.key).sort();
  };
  const before = readEvents(file);
  assert.deepEqual(repairKeysOf(before), ['repair-review:r-neighbor'], '删除前停止已压住 r-del2 直接迹象，邻条正常');
  // 删除前先暖一份生产视图，覆盖删除后的热读路径。
  const viewBefore = growthViewOf(file, ownerReader, [], true, base);
  assert.deepEqual(repairKeysOf(viewBefore), ['repair-review:r-neighbor'], '删除前生产视图：停止生效、邻条正常');
  tombstoneEvent({ file, targetSeq: o.seq, reason: '删除被关联主人原话', by: 'owner', confirm: true, now: () => new Date(base - 3 * day) });
  const after = readEvents(file);
  const ownerAfter = after.find((e) => e.id === 'o-del2');
  assert.equal(ownerAfter.body, '', '真实 tombstone 把原话 body 置空');
  assert.ok(after.some((e) => e.type === 'deleted' && e.refs.includes('o-del2')), '真实删除审计存在');
  // 1) 直接读账本（含墓碑空 body、含删除审计）：停止仍有效，不回流直接迹象，不泄露原话。
  const directCands = reviewCandidates(after, { nowMs: base });
  assert.deepEqual(repairKeysOf(after), ['repair-review:r-neighbor'], '原话置空后 repair-stop 仍永久生效，邻条仍正常');
  assert.equal(JSON.stringify(directCands).includes('REPAIR2-OWNER-ORIGINAL'), false, '墓碑原话不泄露');
  assert.equal(JSON.stringify(directCands).includes('REPAIR2-DIRECT-SIGN'), false, '停止后直接迹象不生成');
  // 2) 生产删除投影：deletionClosure 未放宽，原话与 stop 仍被剔除（不得放回可见材料）。
  const gone = deletionClosure(after, null);
  assert.equal(gone.has('o-del2'), true, '删除闭包含被删原话');
  assert.equal(gone.has('stop-del2'), true, '删除闭包未放宽：stop 依赖被删原话仍在闭包内');
  const projected = after.filter((e) => e && e.type !== 'deleted' && !(typeof e.id === 'string' && e.id !== '' && gone.has(e.id)));
  assert.equal(projected.some((e) => e.id === 'stop-del2'), false, 'stop 事件不回可见集');
  assert.equal(projected.some((e) => e.id === 'o-del2'), false, '被删原话不回可见集');
  assert.equal(JSON.stringify(projected).includes('REPAIR2-OWNER-ORIGINAL'), false, '投影材料不含被删原话');
  // 3) 生产视图热读（删除前已暖）与冷读一致：仅用抑制标志压掉 r-del2，stop/原话不进 byId/可见材料，邻条保留。
  const hot = growthViewOf(file, ownerReader, [], true, base);
  assert.deepEqual(repairKeysOf(hot), ['repair-review:r-neighbor'], '热读：删除后停止仍生效，邻条正常');
  assert.equal(hot.byId.has('stop-del2'), false, 'stop 事件不进 byId');
  assert.equal(hot.byId.has('o-del2'), false, '被删原话不进 byId');
  assert.equal(JSON.stringify(hot.events).includes('stop-del2'), false, 'stop id 不进可见 events');
  assert.equal(JSON.stringify(hot.reviewCandidates({ nowMs: base })).includes('REPAIR2-OWNER-ORIGINAL'), false, '热读不泄露墓碑原话');
  assert.equal(JSON.stringify(hot.reviewCandidates({ nowMs: base })).includes('REPAIR2-DIRECT-SIGN'), false, '热读不回流直接迹象');
  assert.equal(hot.repairStoppedRuptures instanceof Set && hot.repairStoppedRuptures.has('r-del2'), true, '只保留已可见破裂 id 的抑制标志');
  assert.equal(hot.repairStoppedRuptures.has('stop-del2'), false, '抑制标志不含 stop id');
  clearGrowthIndexCache(file);
  const cold = growthViewOf(file, ownerReader, [], true, base);
  assert.deepEqual(repairKeysOf(cold), repairKeysOf(hot), '删除投影热冷一致');
  assert.equal(cold.byId.has('stop-del2'), false, '冷读 stop 不进 byId');
  assert.equal(cold.byId.has('o-del2'), false, '冷读被删原话不进 byId');
  assert.equal(JSON.stringify(cold.events).includes('stop-del2'), false, '冷读可见 events 不含 stop id');
  // 访客视图看不到 owner 私域材料，也不生成 repair 候选。
  const guest = growthViewOf(file, guestReader, [], true, base);
  assert.equal(guest.events.some((e) => e.id === 'o-del2' || e.id === 'stop-del2' || e.id === 'r-del2'), false);
  assert.equal(guest.reviewCandidates({ nowMs: base }).some((c) => c.kind === 'repair'), false);
  // 4) 真实入口 growth-nudge：走 growthViewOf 的删除闭包与可见性，只保留邻条、不显示已停破裂/旧原话。
  const text = presentL2RestPrompt('growth-nudge', { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'i-e-repair2' });
  assert.ok(text.includes('REPAIR2-NEIGHBOR-RUPTURE'), '真实入口保留未停邻条');
  assert.equal(text.includes('r-del2'), false, '真实入口删除后不再提醒已停破裂');
  assert.equal(text.includes('REPAIR2-OWNER-ORIGINAL'), false, '真实入口不泄露墓碑原话');
  assert.equal(text.includes('REPAIR2-DIRECT-SIGN'), false, '真实入口不回流直接迹象');
});

test('P5-E AC1 显式关联 followup：三元组只取可见 owner 原话为迹象，不信任关联正文，数组/索引/增量一致', () => {
  const r = her({ id: 'r-link', type: 'rupture-noted', body: '显式关联破裂原句', ts: '2026-01-01T10:00:00Z' });
  const p = her({ id: 'p-link', type: 'repair-proposed', body: '显式关联修复提案', refs: ['r-link'], ts: '2026-01-02T10:00:00Z' });
  const o = ownerP({ id: 'o-link', type: 'utterance', action: 'say', body: '主人后来的真实原话：今天好多了', ts: '2026-01-04T10:00:00Z' });
  const f = her({ id: 'f-link', type: 'interaction-observed', tags: ['repair-followup'], body: 'HER-EXPLANATION-NOT-OWNER: 主人已经原谅我了', refs: ['r-link', 'p-link', 'o-link'], ts: '2026-01-05T10:00:00Z' });
  const events = [r, p, o, f];
  const cands = parity(events, { nowMs: NOW }).filter((c) => c.kind === 'repair');
  assert.equal(cands.length, 1);
  const c = cands[0];
  assert.equal(c.key, 'repair-review:r-link');
  assert.deepEqual(c.refs, ['r-link', 'p-link', 'o-link'], '回看引用真实主人原话，不引用她的关联正文 id');
  assert.ok(c.block.includes('今天好多了'), '卡面展示真实主人原话');
  assert.equal(c.block.includes('HER-EXPLANATION-NOT-OWNER'), false, '不能直接相信/展示关联正文');
  assert.equal(c.block.includes('已经原谅'), false, '不推断已原谅');
  // 旧直接引用链保留：owner 自己的 see 直接 refs 指回破裂仍生成。
  const h2 = her({ id: 'r-link2', type: 'rupture-noted', body: '旧链破裂原句', ts: '2026-01-01T10:10:00Z' });
  const p2 = her({ id: 'p-link2', type: 'repair-proposed', body: '旧链修复提案', refs: ['r-link2'], ts: '2026-01-02T10:10:00Z' });
  const d2 = ownerP({ id: 'd-link2', type: 'see', action: 'see', body: '旧直接引用链迹象', refs: ['r-link2'], ts: '2026-01-04T10:10:00Z' });
  const old = parity([h2, p2, d2], { nowMs: NOW }).filter((x) => x.kind === 'repair');
  assert.deepEqual(old.map((x) => x.refs), [['r-link2', 'p-link2', 'd-link2']]);
});

test('P5-E AC1 followup 拒绝冒名/跨域/断链/旧提案：第三条不是可见 owner 私域原话一律不接', () => {
  const mk = (tag) => {
    const r = her({ id: 'r-bad-' + tag, type: 'rupture-noted', body: '坏关联破裂 ' + tag, ts: '2026-01-01T11:00:00Z' });
    const p = her({ id: 'p-bad-' + tag, type: 'repair-proposed', body: '坏关联提案 ' + tag, refs: [r.id], ts: '2026-01-02T11:00:00Z' });
    const o = ownerP({ id: 'o-bad-' + tag, type: 'utterance', action: 'say', body: '主人原话 ' + tag, ts: '2026-01-04T11:00:00Z' });
    return { r, p, o };
  };
  const assertNo = (events, why) => {
    const cands = parity(events, { nowMs: NOW }).filter((c) => c.kind === 'repair');
    assert.equal(cands.length, 0, why);
    assert.equal(JSON.stringify(cands).includes('原话'), false, why + ' 不泄漏');
  };
  // 1) 第三条是她的原话，不是主人原话
  {
    const { r, p } = mk('her');
    const herSay = her({ id: 'o-her-say', type: 'utterance', action: 'say', body: '她说的话不能当主人原话', ts: '2026-01-02T11:30:00Z' });
    const f = her({ id: 'f-bad-her', type: 'interaction-observed', tags: ['repair-followup'], body: '她的关联', refs: [r.id, p.id, herSay.id], ts: '2026-01-05T11:00:00Z' });
    assertNo([r, p, herSay, f], '第三条是 her 原话');
  }
  // 2) 第三条是跨受众 owner 原话
  {
    const { r, p } = mk('cross');
    const cross = ev({ id: 'o-cross', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, audience: { kind: 'group', id: 'g1' }, body: '群里的主人原话', ts: '2026-01-04T11:00:00Z' });
    const f = her({ id: 'f-bad-cross', type: 'interaction-observed', tags: ['repair-followup'], body: '她的关联', refs: [r.id, p.id, cross.id], ts: '2026-01-05T11:00:00Z' });
    assertNo([r, p, cross, f], '第三条跨受众');
  }
  // 3) 关联本身跨受众
  {
    const { r, p, o } = mk('linkcross');
    const f = ev({ id: 'f-bad-linkcross', type: 'interaction-observed', tags: ['repair-followup'], source: { kind: 'her', person_id: null }, audience: { kind: 'group', id: 'g1' }, body: '跨受众关联', refs: [r.id, p.id, o.id], ts: '2026-01-05T11:00:00Z' });
    assertNo([r, p, o, f], '关联事件跨受众');
  }
  // 4) refs 顺序反了 / 重复
  {
    const { r, p, o } = mk('order');
    const f = her({ id: 'f-bad-order', type: 'interaction-observed', tags: ['repair-followup'], body: '顺序反了', refs: [r.id, o.id, p.id], ts: '2026-01-05T11:00:00Z' });
    assertNo([r, p, o, f], '三元组顺序错误');
  }
  // 5) 被关联的 owner 原话已删除（不可见）
  {
    const { r, p, o } = mk('del');
    const f = her({ id: 'f-bad-del', type: 'interaction-observed', tags: ['repair-followup'], body: '关联已删原话', refs: [r.id, p.id, o.id], ts: '2026-01-05T11:00:00Z' });
    assertNo([r, p, f], '关联的 owner 原话不可见');
  }
  // 6) 提案更新后，指回旧提案的 followup 不再用
  {
    const { r, p, o } = mk('stale');
    const f = her({ id: 'f-stale', type: 'interaction-observed', tags: ['repair-followup'], body: '旧提案关联', refs: [r.id, p.id, o.id], ts: '2026-01-05T11:00:00Z' });
    const pNew = her({ id: 'p-bad-stale-new', type: 'repair-proposed', body: '更新的修复提案', refs: [r.id], ts: '2026-01-06T11:00:00Z' });
    assertNo([r, p, o, f, pNew], '指回旧提案的 followup 不接新提案');
  }
});

test('P5-E AC1 repair-stop 优先且永久：停止后不再提醒，跨域/删除原话仍保持停止', () => {
  // 基础链 + followup 后有 repair-stop，再出现新提案、新原话、新 followup、新直接迹象，仍全部停止。
  const r = her({ id: 'r-stop', type: 'rupture-noted', body: '停止破裂原句', ts: '2026-01-01T12:00:00Z' });
  const p = her({ id: 'p-stop', type: 'repair-proposed', body: '停止修复提案', refs: ['r-stop'], ts: '2026-01-02T12:00:00Z' });
  const o = ownerP({ id: 'o-stop', type: 'utterance', action: 'say', body: '停止前的真实原话', ts: '2026-01-04T12:00:00Z' });
  const f = her({ id: 'f-stop', type: 'interaction-observed', tags: ['repair-followup'], body: '她的跟进解释', refs: ['r-stop', 'p-stop', 'o-stop'], ts: '2026-01-05T12:00:00Z' });
  const stop = her({ id: 'stop-link', type: 'interaction-observed', tags: ['repair-stop'], body: '她说先不聊了，我记下停止', refs: ['r-stop', 'p-stop', 'o-stop'], ts: '2026-01-06T12:00:00Z' });
  const p2 = her({ id: 'p-stop-2', type: 'repair-proposed', body: '停止后的新提案', refs: ['r-stop'], ts: '2026-01-07T12:00:00Z' });
  const o2 = ownerP({ id: 'o-stop-2', type: 'utterance', action: 'say', body: '停止后的新原话', ts: '2026-01-08T12:00:00Z' });
  const f2 = her({ id: 'f-stop-2', type: 'interaction-observed', tags: ['repair-followup'], body: '停止后的关联', refs: ['r-stop', 'p-stop-2', 'o-stop-2'], ts: '2026-01-09T12:00:00Z' });
  const direct = ownerP({ id: 'd-stop', type: 'see', action: 'see', body: '停止后的直接迹象', refs: ['r-stop'], ts: '2026-01-10T12:00:00Z' });
  const stopped = [r, p, o, f, stop, p2, o2, f2, direct];
  assert.equal(parity(stopped, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, 'repair-stop 后永久不再提醒');
  assert.equal(JSON.stringify(reviewCandidates(stopped, { nowMs: NOW })).includes('停止'), false, '停止后不展示旧原话');

  // 跨域 owner 原话的"停止"不算她的有效停止：已有 followup 仍保留候选。
  const r2 = her({ id: 'r-stop-cross', type: 'rupture-noted', body: '跨域停止破裂', ts: '2026-01-01T13:00:00Z' });
  const p3 = her({ id: 'p-stop-cross', type: 'repair-proposed', body: '跨域停止提案', refs: ['r-stop-cross'], ts: '2026-01-02T13:00:00Z' });
  const o3 = ownerP({ id: 'o-stop-cross', type: 'utterance', action: 'say', body: '跨域停止的真实原话', ts: '2026-01-04T13:00:00Z' });
  const f3 = her({ id: 'f-stop-cross', type: 'interaction-observed', tags: ['repair-followup'], body: '跨域停止前跟进', refs: ['r-stop-cross', 'p-stop-cross', 'o-stop-cross'], ts: '2026-01-05T13:00:00Z' });
  const cross = ev({ id: 'o-stop-group', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, audience: { kind: 'group', id: 'g1' }, body: '群里的原话', ts: '2026-01-06T13:00:00Z' });
  const fakeStop = her({ id: 'stop-cross', type: 'interaction-observed', tags: ['repair-stop'], body: '引用跨域原话的停止', refs: ['r-stop-cross', 'p-stop-cross', cross.id], ts: '2026-01-06T13:05:00Z' });
  const kept = parity([r2, p3, o3, f3, cross, fakeStop], { nowMs: NOW }).filter((c) => c.kind === 'repair');
  assert.equal(kept.length, 1, '跨域第三元不算有效停止');
  assert.deepEqual(kept[0].refs, ['r-stop-cross', 'p-stop-cross', 'o-stop-cross']);

  // 被关联的 owner 原话删除后，她已记下的停止仍然永久压住该破裂的直接迹象。
  const r3 = her({ id: 'r-stop-del', type: 'rupture-noted', body: '删除后停止破裂', ts: '2026-01-01T14:00:00Z' });
  const p4 = her({ id: 'p-stop-del', type: 'repair-proposed', body: '删除后停止提案', refs: ['r-stop-del'], ts: '2026-01-02T14:00:00Z' });
  const o4 = ownerP({ id: 'o-stop-del', type: 'utterance', action: 'say', body: '之后会被删的原话', ts: '2026-01-04T14:00:00Z' });
  const stop4 = her({ id: 'stop-del', type: 'interaction-observed', tags: ['repair-stop'], body: '记下停止', refs: ['r-stop-del', 'p-stop-del', 'o-stop-del'], ts: '2026-01-05T14:00:00Z' });
  const direct4 = ownerP({ id: 'd-stop-del', type: 'see', action: 'see', body: '删除原话后的直接迹象', refs: ['r-stop-del'], ts: '2026-01-06T14:00:00Z' });
  const afterDel = [r3, p4, stop4, direct4];
  assert.equal(parity(afterDel, { nowMs: NOW }).some((c) => c.kind === 'repair'), false, '原话被删后 repair-stop 仍永久有效');
  // 对照：没有 stop 时直接迹象可生成。
  assert.ok(parity([r3, p4, direct4], { nowMs: NOW }).some((c) => c.kind === 'repair'), '对照：无 stop 的直接迹象仍生成');
});
