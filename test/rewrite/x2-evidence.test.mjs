// X2 / T-142 AC2 判断来源与反证复核：成长回看卡同源识别。
// 合成账本、临时目录；不触真实数据、不联网；覆盖数组与索引/重建/增量同口径、真实提示入口与预算。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewCandidates, scheduleReview, presentGrowthReview } from '../../src/growthreview.js';
import { effectiveJudgmentOf } from '../../src/growth.js';
import { resolveEvidenceOrigin } from '../../src/evidenceorigin.js';
import { createGrowthIndex, clearGrowthIndexCache, growthIndexCacheStats } from '../../src/growthindex.js';
import { presentL2RestPrompt, clearAffectEventsCache } from '../../plugin/index.js';
import { readEvents } from '../../src/snapshot.js';
import { currentEpochEvents } from '../../src/epochview.js';
import { filterVisible } from '../../src/visibility.js';
import { readerFromHost } from '../../src/authority.js';
import { readSettings } from '../../src/settingsschema.js';
import { openLedger } from '../../src/ledger.js';
import { relationState } from '../../src/interact.js';

const OWNER_AUD = { kind: 'owner', id: null };
const PUBLIC_AUD = { kind: 'public', id: null };
let seq = 0;
const ev = (over = {}) => ({
  id: 'e' + (++seq), seq, ts: '2026-01-01T10:00:00Z', type: 'see', action: 'see',
  source: { kind: 'other', person_id: 'p1' }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const herJ = (id, body, ts, extra = {}) => ev({
  id, type: 'judgment', action: 'think', source: { kind: 'her', person_id: null },
  body, ts, tags: ['stance:adopt'], ...extra,
});
const countOf = (text, needle) => String(text).split(needle).length - 1;
const NOW = Date.parse('2026-02-01T10:00:00Z');

/** 同源十次转述 + 同源反证三次 + 一条独立新依据（局部修订）。 */
function sameSourceEvents() {
  const orig = ev({ id: 'orig', body: '原始报道标记：睡前刷手机会影响睡眠', ts: '2026-01-01T08:00:00Z' });
  const rets = Array.from({ length: 10 }, (_, i) => ev({
    id: 'ret' + (i + 1), body: '转述标记' + (i + 1) + '：睡前刷手机影响睡眠', refs: ['orig'], ts: '2026-01-01T09:00:00Z',
  }));
  const corig = ev({ id: 'corig', body: '原始反证标记：也有人睡前刷手机睡得着', ts: '2026-01-01T08:30:00Z' });
  const crets = Array.from({ length: 3 }, (_, i) => ev({
    id: 'cret' + (i + 1), body: '反证转述标记' + (i + 1), refs: ['corig'], ts: '2026-01-01T09:30:00Z',
  }));
  const nev = ev({ id: 'nev', body: '新依据标记：下午少刷手机精神更好', ts: '2026-01-05T09:00:00Z' });
  const j = herJ('j-same', '我认下：睡前不该刷手机', '2026-01-02T10:00:00Z', {
    evidence_refs: rets.map((r) => r.id), counterevidence_refs: crets.map((r) => r.id),
  });
  const rev = ev({
    id: 'r1', type: 'revise', action: 'think', source: { kind: 'her', person_id: null },
    body: '修正：睡前少刷手机就好', refs: ['j-same'], tags: ['refined'], evidence_refs: ['nev'], ts: '2026-01-05T10:00:00Z',
  });
  return { events: [orig, ...rets, corig, ...crets, nev, j, rev], orig, rets, corig, crets, nev, j, rev };
}

test('X2-EV1 同一来源十次转述在回看卡只保留原始出处并标注同源；反证同源、原/新依据仍分列', () => {
  const { events, j } = sameSourceEvents();
  const before = JSON.stringify(events);
  const due = reviewCandidates(events, { nowMs: NOW }).find((c) => c.key === 'due:j-same');
  assert.ok(due, '到期回看候选存在');
  assert.ok(due.block.includes('修正：睡前少刷手机就好'), '现行修订正文');
  assert.equal(countOf(due.block, '原始报道标记'), 1, '原始出处只展示一次');
  for (let i = 1; i <= 10; i += 1) {
    assert.equal(due.block.includes('转述标记' + i + '：'), false, '第 ' + i + ' 次转述不重复铺开');
  }
  assert.ok(due.block.includes('（同源×10，出处 orig）'), '十次同源被标注');
  assert.ok(due.block.includes('（同源×3，出处 corig'), '同源反证也被标注且独立成组');
  assert.ok(due.block.includes('原依据：「原始报道标记'), '原依据保留');
  assert.ok(due.block.includes('原反证：「原始反证标记'), '原反证保留');
  assert.ok(due.block.includes('新依据：「新依据标记'), '新依据保留');
  assert.equal(/(?<!新)依据：「新依据标记/.test(due.block), false, '新依据不冒充原依据');
  assert.equal(/(?<!原|新)反证：「原始反证标记/.test(due.block), false, '原反证不丢标签');
  assert.equal(JSON.stringify(events), before, '只读派生，不改入参/不写新事件');
  const eff = effectiveJudgmentOf(events, 'j-same');
  assert.equal(eff.verdict, 'refined', '局部修订语义不变');
  assert.equal(eff.effectiveBody, '修正：睡前少刷手机就好');
  assert.deepEqual(eff.evidence_refs, j.evidence_refs, '原判断依据仍可回查');
});

test('X2-EV2 独立来源即使措辞完全相同也不合并；同源只认明确引用，不靠词面', () => {
  const sameText = '完全相同措辞：睡前不该刷手机';
  const indep = Array.from({ length: 10 }, (_, i) => ev({ id: 'ind' + (i + 1), body: sameText, ts: '2026-01-01T09:00:00Z' }));
  const j = herJ('j-ind', '独立判断', '2026-01-02T10:00:00Z', { evidence_refs: indep.map((e) => e.id) });
  const block = reviewCandidates([...indep, j], { nowMs: NOW }).find((c) => c.key === 'due:j-ind').block;
  assert.equal(countOf(block, sameText), 10, '十份独立来源逐条保留');
  assert.equal(block.includes('同源×'), false, '不按相同措辞标同源');

  const root = ev({ id: 'root', body: '同一原始出处正文', ts: '2026-01-01T08:00:00Z' });
  const a = ev({ id: 'a1', body: '第一种说法', refs: ['root'], ts: '2026-01-01T09:00:00Z' });
  const b = ev({ id: 'a2', body: '第二种说法不同', refs: ['root'], ts: '2026-01-01T09:01:00Z' });
  const j2 = herJ('j-two', '同源两条', '2026-01-02T10:00:00Z', { evidence_refs: ['a1', 'a2'] });
  const block2 = reviewCandidates([root, a, b, j2], { nowMs: NOW }).find((c) => c.key === 'due:j-two').block;
  assert.ok(block2.includes('（同源×2，出处 root：a1、a2）'), '明确指向同一出处才合并并保留成员 id');
  assert.ok(block2.includes('同一原始出处正文'), '展示原始出处正文');
  assert.equal(block2.includes('第一种说法'), false);
  assert.equal(block2.includes('第二种说法不同'), false);
});

test('X2-EV3 缺失、循环、已删来源不泄漏原文、不假定独立', () => {
  const m1 = ev({ id: 'm1', body: '转述甲：来源不在了', refs: ['ghost-source'], ts: '2026-01-01T09:00:00Z' });
  const m2 = ev({ id: 'm2', body: '转述乙：来源也不在了', refs: ['ghost-source'], ts: '2026-01-01T09:01:00Z' });
  const jm = herJ('j-missing', '缺来源判断', '2026-01-02T10:00:00Z', { evidence_refs: ['m1', 'm2'] });
  const blockM = reviewCandidates([m1, m2, jm], { nowMs: NOW }).find((c) => c.key === 'due:j-missing').block;
  assert.ok(blockM.includes('来源不可核对'), '缺失来源被标注');
  assert.ok(blockM.includes('同源×2'), '共同缺失来源不当作两份独立依据');
  assert.ok(blockM.includes('转述甲：来源不在了'));
  assert.equal(blockM.includes('转述乙：来源也不在了'), false);
  assert.equal(blockM.includes('ghost-source'), false, '不泄漏缺失来源编号');

  const c1 = ev({ id: 'c1', body: '循环甲正文', refs: ['c2'], ts: '2026-01-01T09:00:00Z' });
  const c2 = ev({ id: 'c2', body: '循环乙正文', refs: ['c1'], ts: '2026-01-01T09:01:00Z' });
  const jc = herJ('j-cycle', '循环判断', '2026-01-02T10:00:00Z', { evidence_refs: ['c1'] });
  const blockC = reviewCandidates([c1, c2, jc], { nowMs: NOW }).find((c) => c.key === 'due:j-cycle').block;
  assert.ok(blockC.includes('循环甲正文'));
  assert.equal(blockC.includes('循环乙正文'), false);
  assert.ok(blockC.includes('来源循环'), '循环来源不假定独立');

  const origD = ev({ id: 'origD', body: '已删原文标记', ts: '2026-01-01T08:00:00Z' });
  const retD = ev({ id: 'retD', body: '已删转述标记', refs: ['origD'], ts: '2026-01-01T09:00:00Z' });
  const jd = herJ('j-del', '将被删除的判断', '2026-01-02T10:00:00Z', { evidence_refs: ['retD'] });
  const del = ev({ id: 'del1', type: 'deleted', body: '删除标记', refs: ['origD'], ts: '2026-01-03T10:00:00Z' });
  const delText = JSON.stringify(reviewCandidates([origD, retD, jd, del], { nowMs: NOW }));
  assert.equal(delText.includes('已删原文标记'), false, '已删原文不泄漏');
  assert.equal(delText.includes('已删转述标记'), false, '依赖已删原文的转述不泄漏');
  const byId = new Map([['origD', origD], ['retD', retD]]);
  const res = resolveEvidenceOrigin(byId, 'retD', new Set(['origD']));
  assert.equal(res.originId, null);
  assert.equal(res.status, 'deleted');
});

test('X2-EV4 数组、重建与增量索引同口径；索引回看热路不读无关事件', () => {
  const { events } = sameSourceEvents();
  const arr = reviewCandidates(events, { nowMs: NOW });
  const ixFull = createGrowthIndex(events);
  const full = ixFull.reviewCandidates({ nowMs: NOW });
  assert.deepEqual(full, arr, '索引重建与数组逐块一致');
  const split = events.length - 4;
  const ixInc = createGrowthIndex(events.slice(0, split));
  for (const e of events.slice(split)) ixInc.absorb(e);
  assert.deepEqual(ixInc.reviewCandidates({ nowMs: NOW }), arr, '增量吸收与数组一致');

  let reads = 0;
  const unrelated = Array.from({ length: 300 }, (_, i) => {
    const o = ev({ id: 'x' + i, body: '无关事件' + i, ts: '2026-01-01T09:00:00Z' });
    Object.defineProperty(o, 'refs', { enumerable: true, configurable: true, get() { reads += 1; return []; } });
    return o;
  });
  const ixHot = createGrowthIndex([...unrelated, ...events]);
  ixHot.reviewCandidates({ nowMs: NOW }); // 首次求值允许既有惰性派生表建立（material 等）
  reads = 0;
  const hot = ixHot.reviewCandidates({ nowMs: NOW });
  assert.deepEqual(hot, arr, '混入无关事件后输出不变');
  assert.ok(reads <= 20, '索引热路（warm）只沿候选证据链读 refs，不扫无关事件：reads=' + reads);
});

test('X2-EV8 正常分歧不自动改写：矛盾双方各自保留证据，同一原始出处不跨侧合并；账本与关系不变', () => {
  const orig = ev({ id: 'o-shared', body: '共同原始出处', ts: '2026-01-01T08:00:00Z' });
  const rA = ev({ id: 'rA', body: '甲方转述内容', refs: ['o-shared'], ts: '2026-01-01T09:00:00Z' });
  const rB = ev({ id: 'rB', body: '乙方转述内容', refs: ['o-shared'], ts: '2026-01-01T09:01:00Z' });
  const ca = herJ('j-ca', '我倾向于甲', '2026-01-02T10:00:00Z', { evidence_refs: ['rA'] });
  const cb = herJ('j-cb', '我倾向于乙', '2026-01-03T10:00:00Z', { tags: ['stance:adopt', 'contradicts'], refs: ['j-ca'], evidence_refs: ['rB'] });
  const events = [orig, rA, rB, ca, cb];
  const before = JSON.stringify(events);
  const relBefore = JSON.stringify(relationState(events));
  const conflict = reviewCandidates(events, { nowMs: NOW }).find((c) => c.kind === 'conflict');
  assert.ok(conflict, '正常分歧仍作为矛盾呈现，不被同源处理吞掉');
  assert.ok(conflict.block.includes('j-ca') && conflict.block.includes('j-cb'));
  assert.ok(conflict.block.includes('我倾向于甲') && conflict.block.includes('我倾向于乙'));
  assert.equal(countOf(conflict.block, '甲方转述内容'), 1, '甲侧证据保留');
  assert.equal(countOf(conflict.block, '乙方转述内容'), 1, '乙侧证据保留（不因同一原始出处跨侧合并）');
  assert.equal(JSON.stringify(events), before, '回看只读，不自动追加修订/关系事件');
  assert.equal(JSON.stringify(relationState(events)), relBefore, '关系状态不因回看自动改变');
  assert.equal(effectiveJudgmentOf(events, 'j-ca').verdict, null);
  assert.equal(effectiveJudgmentOf(events, 'j-cb').verdict, null);
});

test('X2-EV9 多来源不取首项：refs=[A,B] 与 [A,C] 不误并；顺序无关；重复 id 去重；隐藏来源不泄漏；数组/索引同口径', () => {
  const A = ev({ id: 'A', body: '来源A正文', ts: '2026-01-01T08:00:00Z' });
  const B = ev({ id: 'B', body: '来源B正文', ts: '2026-01-01T08:01:00Z' });
  const C = ev({ id: 'C', body: '来源C正文', ts: '2026-01-01T08:02:00Z' });
  const eAB = ev({ id: 'eAB', body: '转述甲：同引A和B', refs: ['A', 'B'], ts: '2026-01-01T09:00:00Z' });
  const eAC = ev({ id: 'eAC', body: '转述乙：同引A和C', refs: ['A', 'C'], ts: '2026-01-01T09:01:00Z' });
  const eBA = ev({ id: 'eBA', body: '转述丙：同引B和A但顺序相反', refs: ['B', 'A'], ts: '2026-01-01T09:02:00Z' });
  const eHid = ev({ id: 'eHid', body: '转述丁：含看不到的来源', refs: ['A', 'hidden-source-id'], ts: '2026-01-01T09:03:00Z' });
  const dup = ev({ id: 'dup', body: '重复引用同一来源', refs: ['A', 'A'], ts: '2026-01-01T09:04:00Z' });
  const j = herJ('j-multi', '多源判断', '2026-01-02T10:00:00Z', { evidence_refs: ['eAB', 'eAC', 'eBA', 'eHid', 'dup'] });
  const events = [A, B, C, eAB, eAC, eBA, eHid, dup, j];
  const byId = new Map(events.map((e) => [e.id, e]));
  for (const id of ['eAB', 'eAC', 'eBA', 'eHid']) {
    const r = resolveEvidenceOrigin(byId, id);
    assert.equal(r.status, 'multi', id + ' 多来源应为多源待核');
    assert.equal(r.originId, null, id + ' 不得挑首项当出处');
  }
  assert.equal(resolveEvidenceOrigin(byId, 'dup').status, 'resolved', '重复同一 id 去重后可解析');
  assert.equal(resolveEvidenceOrigin(byId, 'dup').originId, 'A');
  const eventsBefore = JSON.stringify(events);
  const cands = reviewCandidates(events, { nowMs: NOW });
  const due = cands.find((c) => c.key === 'due:j-multi');
  assert.ok(due);
  for (const body of ['转述甲：同引A和B', '转述乙：同引A和C', '转述丙：同引B和A但顺序相反', '转述丁：含看不到的来源']) {
    assert.equal(countOf(due.block, body), 1, '保守分列保留：' + body);
  }
  assert.equal(countOf(due.block, '多源待核'), 4, '四条多来源分别标多源待核');
  assert.equal(due.block.includes('（同源×'), false, '多来源不同集合不误并成同源');
  assert.equal(due.block.includes('hidden-source-id'), false, '隐藏来源编号不泄漏');
  assert.equal(due.block.includes('来源A正文'), false, '不把首项 A 当成唯一原始出处');
  assert.ok(due.block.includes('重复引用同一来源'), '重复同一来源仍按同源解析展示');
  assert.equal(JSON.stringify(events), eventsBefore, '只读派生不改入参');
  const indexed = createGrowthIndex(events).reviewCandidates({ nowMs: NOW });
  assert.deepEqual(indexed, cands, '数组与索引同口径');
});

test('X2-EV10 单独自环不被当原始出处：标来源循环、不展示为原始正文；已删/缺失多源也不假定独立', () => {
  const selfEv = ev({ id: 'selfEv', body: '自环事件正文', refs: ['selfEv'], ts: '2026-01-01T09:00:00Z' });
  const j = herJ('j-self', '自环判断', '2026-01-02T10:00:00Z', { evidence_refs: ['selfEv'] });
  const byId = new Map([[selfEv.id, selfEv]]);
  const r = resolveEvidenceOrigin(byId, 'selfEv');
  assert.equal(r.originId, null, '自环不是原始出处');
  assert.equal(r.status, 'cycle');
  const due = reviewCandidates([selfEv, j], { nowMs: NOW }).find((c) => c.key === 'due:j-self');
  assert.ok(due);
  assert.ok(due.block.includes('自环事件正文'));
  assert.ok(due.block.includes('（来源循环）'), '自环来源标来源循环');
  assert.equal(due.block.includes('出处 selfEv'), false, '不把自环标成出处');
  // 多源中含已删/缺失来源：仍标多源待核，不泄漏被删原文
  const A = ev({ id: 'A', body: '来源A正文', ts: '2026-01-01T08:00:00Z' });
  const deletedB = ev({ id: 'B', body: '将被删除的来源B正文', ts: '2026-01-01T08:01:00Z' });
  const eD = ev({ id: 'eD', body: '转述：同引A与被删B', refs: ['A', 'B'], ts: '2026-01-01T09:00:00Z' });
  const jd = herJ('j-delmulti', '含已删来源的多源判断', '2026-01-02T10:00:00Z', { evidence_refs: ['eD'] });
  const del = ev({ id: 'del1', type: 'deleted', body: '删除标记', refs: ['B'], ts: '2026-01-03T10:00:00Z' });
  const byId2 = new Map([['A', A], ['B', deletedB], ['eD', eD]]);
  const rDel = resolveEvidenceOrigin(byId2, 'eD', new Set(['B']));
  assert.equal(rDel.originId, null, '已删来源参与多源时不得挑 A 当唯一出处');
  assert.equal(rDel.status, 'multi', '已删来源参与多源时仍标多源待核');
  const block = (reviewCandidates([A, deletedB, eD, jd, del], { nowMs: NOW }).find((c) => c.key === 'due:j-delmulti') || { block: '' }).block;
  assert.equal(block.includes('将被删除的来源B正文'), false, '已删来源正文不泄漏');
  assert.equal(block.includes('转述：同引A与被删B'), false, '依赖已删来源的转述不展示');
  assert.equal(block.includes('来源A正文'), false, '不把 A 当唯一出处');
});

const REVIEW_SETTINGS = { day: { growthReviewMode: 'day', growthReviewAfterDays: 7, growthReviewFadeDays: 90, growthReviewMaxChars: 600, growthReviewMaxItems: 2, growthReviewDailyLimit: 1 } };

test('X2-EV11 索引直收含 deleted 原始数组、增量追加删除均不回流；未删邻项保留；数组/重建/增量候选与调度同口径', () => {
  const orig = ev({ id: 'orig', body: '已删来源原文标记', ts: '2026-01-01T08:00:00Z' });
  const ret = ev({ id: 'ret', body: '已删来源转述标记', refs: ['orig'], ts: '2026-01-01T09:00:00Z' });
  const jDel = herJ('j-del', '依赖已删来源的判断', '2026-01-02T10:00:00Z', { evidence_refs: ['ret'] });
  const nOrig = ev({ id: 'nOrig', body: '未删邻项原文', ts: '2026-01-01T08:10:00Z' });
  const nRet = ev({ id: 'nRet', body: '未删邻项转述', refs: ['nOrig'], ts: '2026-01-01T09:10:00Z' });
  const jOk = herJ('j-ok', '未删邻项判断', '2026-01-02T10:10:00Z', { evidence_refs: ['nRet'] });
  const del = ev({ id: 'del1', type: 'deleted', body: '删除标记', refs: ['orig'], source: { kind: 'system', person_id: null }, ts: '2026-01-03T10:00:00Z' });
  const raw = [orig, ret, jDel, nOrig, nRet, jOk, del];
  const rawNoDel = raw.slice(0, -1);
  const arrC = reviewCandidates(raw, { nowMs: NOW });
  const arrS = scheduleReview(raw, REVIEW_SETTINGS, { nowMs: NOW, timeZone: 'UTC' });
  const rebuilt = createGrowthIndex(raw);
  const rebuiltC = rebuilt.reviewCandidates({ nowMs: NOW });
  assert.deepEqual(rebuiltC, arrC, '索引重建直收含 deleted 原始数组与数组候选一致');
  assert.deepEqual(rebuilt.scheduleReview(REVIEW_SETTINGS, { nowMs: NOW, timeZone: 'UTC' }), arrS, '索引重建调度与数组一致');
  const inc = createGrowthIndex(rawNoDel);
  assert.ok(inc.reviewCandidates({ nowMs: NOW }).some((c) => c.block.includes('已删来源转述标记')), '删除前索引仍可看到（对照）');
  inc.absorb(del);
  const incC = inc.reviewCandidates({ nowMs: NOW });
  assert.deepEqual(incC, arrC, '增量追加删除与数组候选一致');
  assert.deepEqual(inc.scheduleReview(REVIEW_SETTINGS, { nowMs: NOW, timeZone: 'UTC' }), arrS, '增量追加删除与数组调度一致');
  for (const c of [...arrC, ...rebuiltC, ...incC]) {
    assert.equal(c.block.includes('已删来源转述标记'), false, '已删来源转述不回流');
    assert.equal(c.block.includes('已删来源原文标记'), false, '已删来源原文不回流');
    assert.equal(c.key, 'due:j-ok', '依赖已删来源的判断不进入候选');
  }
  assert.equal(arrS.text.includes('已删来源转述标记'), false, '调度卡不回流已删转述');
  assert.ok(arrS.text.includes('未删邻项转述'), '未删邻项仍在调度卡中');
  // 删除后正常追加：不回显已删项，未删邻项与新增项正常
  const newJ = herJ('j-new', '删除后新增判断', '2026-01-05T10:00:00Z', { evidence_refs: ['nRet'] });
  inc.absorb(newJ);
  const afterInc = inc.reviewCandidates({ nowMs: NOW });
  assert.equal(afterInc.some((c) => c.block.includes('已删来源转述标记')), false);
  assert.ok(afterInc.some((c) => c.key === 'due:j-ok'));
  assert.ok(afterInc.some((c) => c.key === 'due:j-new'));
  assert.deepEqual(afterInc, reviewCandidates([...raw, newJ], { nowMs: NOW }), '删除后正常追加仍与数组一致');
});

test('X2-EV12 删除后正常追加不重建、不重扫无关事件；增量删除重建保留未删邻项', () => {
  const orig = ev({ id: 'p-orig', body: '已删来源原文', ts: '2026-01-01T08:00:00Z' });
  const ret = ev({ id: 'p-ret', body: '已删来源转述', refs: ['p-orig'], ts: '2026-01-01T09:00:00Z' });
  const jDel = herJ('p-jdel', '依赖已删来源', '2026-01-02T10:00:00Z', { evidence_refs: ['p-ret'] });
  const nOrig = ev({ id: 'p-norig', body: '未删邻项原文', ts: '2026-01-01T08:10:00Z' });
  const nRet = ev({ id: 'p-nret', body: '未删邻项转述', refs: ['p-norig'], ts: '2026-01-01T09:10:00Z' });
  const jOk = herJ('p-jok', '未删邻项判断', '2026-01-02T10:10:00Z', { evidence_refs: ['p-nret'] });
  let reads = 0;
  const unrelated = Array.from({ length: 120 }, (_, i) => {
    const o = ev({ id: 'p-x' + i, body: '无关事件' + i, ts: '2026-01-01T09:20:00Z' });
    Object.defineProperty(o, 'refs', { enumerable: true, configurable: true, get() { reads += 1; return []; } });
    return o;
  });
  const base = [orig, ret, jDel, nOrig, nRet, jOk, ...unrelated];
  const ix = createGrowthIndex(base);
  reads = 0;
  const add1 = ev({ id: 'p-add1', body: '第一次正常追加', ts: '2026-01-04T10:00:00Z' });
  ix.absorb(add1);
  assert.equal(reads, 0, '删除后正常追加不重读旧事件 refs');
  assert.equal(ix.appendBase, 0, '正常追加不触发删除重建');
  assert.equal(ix.appendLog.length, 1);
  assert.ok(ix.reviewCandidates({ nowMs: NOW }).some((c) => c.key === 'due:p-jok'));
  // 删除闭包变化才重建，且保留未删邻项、丢弃已删判断
  const del = ev({ id: 'p-del', type: 'deleted', body: '删除标记', refs: ['p-orig'], source: { kind: 'system', person_id: null }, ts: '2026-01-05T10:00:00Z' });
  ix.absorb(del);
  assert.equal(ix.appendBase, 1, '删除触发按原始集合重建并保留缓存失效版本');
  const afterDel = ix.reviewCandidates({ nowMs: NOW });
  assert.equal(afterDel.some((c) => c.key === 'due:p-jdel'), false);
  assert.ok(afterDel.some((c) => c.key === 'due:p-jok'), '未删邻项保留');
  assert.equal(afterDel.some((c) => c.block.includes('已删来源转述')), false);
  // 删除重建后再次正常追加：继续走增量，不重扫旧事件
  reads = 0;
  const add2 = ev({ id: 'p-add2', body: '删除后正常追加', ts: '2026-01-06T10:00:00Z' });
  ix.absorb(add2);
  assert.equal(reads, 0, '删除重建后的正常追加不重读旧事件 refs');
  assert.equal(ix.appendBase, 1, '正常追加不再触发重建');
  assert.equal(ix.appendLog.length, 2, '追加日志保留本次触发事件与后续追加');
  assert.ok(ix.reviewCandidates({ nowMs: NOW }).some((c) => c.key === 'due:p-jok'));
});

test('X2-EV13 删除闭包里的 repair-stop 在数组/索引/调度的修复回看中仍永久抑制，且不展示被删原话/停止/直接迹象', () => {
  const HER = { kind: 'her', person_id: null };
  const OWN = { kind: 'owner', id: null };
  const mkRepair = (prefix, offset) => {
    const r = ev({ id: prefix + '-r', type: 'rupture-noted', action: 'think', source: HER, audience: OWN, body: prefix + ' 破裂原句', ts: new Date(Date.parse('2026-01-01T10:00:00Z') + offset).toISOString() });
    const p = ev({ id: prefix + '-p', type: 'repair-proposed', action: 'think', source: HER, audience: OWN, body: prefix + ' 修复提案', refs: [r.id], ts: new Date(Date.parse('2026-01-01T11:00:00Z') + offset).toISOString() });
    const o = ev({ id: prefix + '-o', type: 'utterance', action: 'say', source: { kind: 'owner', person_id: 'o1' }, audience: OWN, body: prefix + ' 主人原话', ts: new Date(Date.parse('2026-01-01T12:00:00Z') + offset).toISOString() });
    const sign = ev({ id: prefix + '-sign', type: 'see', action: 'see', source: { kind: 'owner', person_id: 'o1' }, audience: OWN, body: prefix + ' 之后的直接迹象', refs: [r.id], ts: new Date(Date.parse('2026-01-02T12:00:00Z') + offset).toISOString() });
    return { r, p, o, sign };
  };
  const a = mkRepair('STOPPED', 0);
  const stop = ev({ id: 'stop-x', type: 'interaction-observed', action: 'think', source: HER, audience: OWN, tags: ['repair-stop'], refs: [a.r.id, a.p.id, a.o.id], body: '她记下停止', ts: '2026-01-02T10:00:00Z' });
  const b = mkRepair('NEIGHBOR', 1000);
  const del = ev({ id: 'del-o', type: 'deleted', body: '删除主人原话', refs: [a.o.id], source: { kind: 'system', person_id: null }, ts: '2026-01-03T10:00:00Z' });
  const raw = [a.r, a.p, a.o, stop, a.sign, b.r, b.p, b.o, b.sign, del];
  const settings = { day: { growthReviewMode: 'day', growthReviewAfterDays: 3, growthReviewFadeDays: 90, growthReviewMaxChars: 900, growthReviewMaxItems: 2, growthReviewDailyLimit: 1 } };
  const now = Date.parse('2026-01-06T10:00:00Z');
  const arr = reviewCandidates(raw, { nowMs: now }).filter((c) => c.kind === 'repair');
  const ix = createGrowthIndex(raw).reviewCandidates({ nowMs: now }).filter((c) => c.kind === 'repair');
  assert.deepEqual(arr.map((c) => c.key), ['repair-review:NEIGHBOR-r']);
  assert.deepEqual(ix, arr, '数组与索引重建修复回看同口径');
  const arrS = scheduleReview(raw, settings, { nowMs: now, timeZone: 'UTC' });
  const ixS = createGrowthIndex(raw).scheduleReview(settings, { nowMs: now, timeZone: 'UTC' });
  assert.deepEqual(ixS, arrS, '调度同口径');
  assert.ok(arrS.text.includes('NEIGHBOR 之后的直接迹象'), '未停邻项仍在调度卡');
  for (const text of [JSON.stringify(arr), JSON.stringify(ix), arrS.text, ixS.text]) {
    assert.equal(text.includes('STOPPED 之后的直接迹象'), false, '已停破裂的直接迹象不回流');
    assert.equal(text.includes('STOPPED 主人原话'), false, '已删主人原话不泄漏');
    assert.equal(text.includes('她记下停止'), false, '停止事件正文不展示');
  }
});

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-x2-evidence-'));
  t.after(() => { clearGrowthIndexCache(); clearAffectEventsCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
}
function appendRaw(file, fields) {
  return openLedger({ file }).append({
    turn_id: 't-x2', action: 'think', ts: '2026-01-01T08:00:00Z', recorded_at: '2026-01-01T08:00:00Z',
    body: '', refs: [], tags: [], fidelity: 'original',
    source: { kind: 'other', person_id: 'p1' }, audience: PUBLIC_AUD, taint: null, taint_refs: [], ...fields,
  });
}
function withNow(now, fn) {
  const orig = Date.now;
  Date.now = () => now;
  try { return fn(); } finally { Date.now = orig; }
}
function entryCfg(file, settings) {
  return { ledgerFile: file, timeZone: 'UTC', settings };
}
const ENTRY_SETTINGS = { day: { growthReviewMode: 'day', growthReviewAfterDays: 7, growthReviewFadeDays: 90, growthReviewMaxChars: 600, growthReviewMaxItems: 2, growthReviewDailyLimit: 1 } };
const OWNER_READER = readerFromHost({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });

test('X2-EV5 真实提示入口与预算：同源十次在 600 字预算内成卡，旧式逐条铺开会超预算', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  const origBody = '原始报道标记：这项研究说睡前刷手机会明显影响睡眠质量';
  appendRaw(file, { id: 'orig', type: 'see', body: origBody, ts: '2026-01-01T08:00:00Z' });
  const longRets = [];
  for (let i = 1; i <= 10; i += 1) {
    const body = '转述标记' + i + '：我听说有一项研究说睡前刷手机会明显影响睡眠质量，而且还会影响第二天的精神状态和专注度，真的很影响，所以大家要注意';
    longRets.push(body);
    appendRaw(file, { id: 'ret' + i, type: 'see', body, refs: ['orig'], ts: '2026-01-01T09:00:00Z' });
  }
  appendRaw(file, { id: 'j1', type: 'judgment', body: '我认下：睡前不该刷手机', tags: ['stance:adopt'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: '2026-01-02T10:00:00Z', evidence_refs: longRets.map((_, i) => 'ret' + (i + 1)) });
  const before = readFileSync(file);
  const text = withNow(NOW, () => presentL2RestPrompt('growth-nudge', entryCfg(file, ENTRY_SETTINGS), { toolStep: 1 }));
  assert.ok(text.includes('成长回看'), '真实入口出卡');
  assert.ok(text.includes('同源×10'), '真实入口标注同源');
  assert.ok(text.includes(origBody), '展示原始出处');
  assert.equal(countOf(text, origBody), 1);
  assert.equal(text.includes('转述标记'), false, '转述不逐条铺开');
  assert.ok(Array.from(text).length <= 600, '整卡不超过 maxChars=600，实际=' + Array.from(text).length);
  const naive = longRets.reduce((n, b) => n + Array.from('「' + b + '」').length, 0);
  assert.ok(naive > 600, '旧式逐条铺开会超出 600 字预算（' + naive + '）');
  assert.deepEqual(readFileSync(file), before, 'assemble 阶段不写账本、不改旧账');
});

test('X2-EV6 真实入口：不可见来源不泄漏原文，可见转述标为来源不可核对', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  appendRaw(file, { id: 'hidden-orig', type: 'see', body: '不可见原文标记', audience: { kind: 'person', id: 'p9' }, ts: '2026-01-01T08:00:00Z' });
  appendRaw(file, { id: 'vis-ret', type: 'see', body: '可见转述标记', refs: ['hidden-orig'], audience: PUBLIC_AUD, ts: '2026-01-01T09:00:00Z' });
  appendRaw(file, { id: 'jv', type: 'judgment', body: '可见判断', tags: ['stance:adopt'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: '2026-01-02T10:00:00Z', evidence_refs: ['vis-ret'] });
  const text = withNow(NOW, () => presentL2RestPrompt('growth-nudge', entryCfg(file, ENTRY_SETTINGS), { toolStep: 1 }));
  assert.ok(text.includes('可见转述标记'), '可见转述仍可看');
  assert.ok(text.includes('来源不可核对'), '不可见来源不假定独立');
  assert.equal(text.includes('不可见原文标记'), false, '不可见原文不泄漏');
  assert.equal(text.includes('p9'), false, '不泄漏不可见受众信息');
});

test('X2-EV7 真实入口：重建、增量与数组同口径（回看卡随追加更新且不整本重读）', (t) => {
  const dir = tmpDir(t);
  const file = join(dir, 'events.jsonl');
  appendRaw(file, { id: 'orig', type: 'see', body: '原始报道标记：睡前刷手机影响睡眠', ts: '2026-01-01T08:00:00Z' });
  for (let i = 1; i <= 3; i += 1) appendRaw(file, { id: 'ret' + i, type: 'see', body: '转述标记' + i, refs: ['orig'], ts: '2026-01-01T09:00:00Z' });
  appendRaw(file, { id: 'j1', type: 'judgment', body: '我认下：睡前不该刷手机', tags: ['stance:adopt'], source: { kind: 'her', person_id: null }, audience: OWNER_AUD, ts: '2026-01-02T10:00:00Z', evidence_refs: Array.from({ length: 10 }, (_, i) => 'ret' + (i + 1)) });
  const cfg = entryCfg(file, ENTRY_SETTINGS);
  const t1 = withNow(NOW, () => presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 }));
  assert.ok(t1.includes('同源×3'), '初始三次同源');
  for (let i = 4; i <= 10; i += 1) appendRaw(file, { id: 'ret' + i, type: 'see', body: '转述标记' + i, refs: ['orig'], ts: '2026-01-01T09:00:00Z' });
  const t2 = withNow(NOW, () => presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 }));
  assert.ok(t2.includes('同源×10'), '追加七次转述后，增量索引按当前可见账本重算为同源×10');
  const st2 = growthIndexCacheStats();
  assert.ok(st2.appendReads >= 1, '追加只读新增字节（增量）');
  clearGrowthIndexCache(); clearAffectEventsCache();
  const t3 = withNow(NOW, () => presentL2RestPrompt('growth-nudge', cfg, { toolStep: 1 }));
  assert.equal(t2, t3, '热索引（增量）与冷重建输出一致');
  const raw = currentEpochEvents(readEvents(file));
  const visible = filterVisible(OWNER_READER, raw, { includeOffers: true, now: NOW });
  const norm = readSettings(ENTRY_SETTINGS);
  const exp = presentGrowthReview(visible, { now: NOW, settings: norm.ok ? norm.settings : undefined, timeZone: 'UTC' });
  assert.equal(t2, exp.text, '真实入口与数组实现逐字一致');
});
