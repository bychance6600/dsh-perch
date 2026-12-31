// P5-B 判断适用范围：revise 可带 scope；现行判断/结果回看/成长轨迹/现行判断行用最新有效范围。
// 合成账本，不读真实数据、不联网、不写真实目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { effectiveJudgmentOf } from '../../src/growth.js';
import { reviewCandidates, scheduleReview, OFFER_TYPE } from '../../src/growthreview.js';
import { createGrowthIndex, presentIndexedGrowthSection } from '../../src/growthindex.js';
import { writeNote } from '../../src/capture.js';
import { perchRemember } from '../../src/toolnotes.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';
import { isPerchError } from '../../src/errors.js';
import { presentGrowth } from '../../src/l2wirepresent.js';
import { presentMaterial } from '../../src/l2restpresent.js';
import { presentL2RestPrompt } from '../../plugin/index.js';

const OWNER_AUD = { kind: 'owner', id: null };
const PUB = { kind: 'public', id: null };
const NOW = () => new Date('2026-01-20T10:00:00Z');
const READER = { viewer: 'owner', instanceId: 'p5b-i1' };
const OFF = { day: { growthReviewMode: 'off' } };
let seq = 0;
const ev = (over) => ({
  id: 'e-' + (++seq), seq, ts: '2026-01-10T10:00:00Z', type: 'judgment', action: 'think',
  source: { kind: 'her', person_id: null }, audience: OWNER_AUD, body: '', tags: [], refs: [], ...over,
});
const tmpDir = (t, prefix = 'perch-p5b-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const at = (d) => () => new Date(Date.now() - d * 86400000);
const badWrite = (fn, label) => assert.throws(fn, (error) => isPerchError(error) && error.code === 'E_BAD_ARGUMENT', label);

test('P5-B AC1 capture: revise scope lands as scope tag; empty/non-string/non-revise rejected; no-scope unchanged', (t) => {
  const dir = tmpDir(t); const file = join(dir, 'events.jsonl');
  writeNote({ file, kind: 'judgment', id: 'j-write', body: '原判断', stance: 'adopt', scope: '原范围', refs: [], audience: OWNER_AUD, now: NOW });
  const r = writeNote({ file, kind: 'revise', id: 'r-write', body: '修订后', verdict: 'refined', scope: '新范围', refs: ['j-write'], audience: OWNER_AUD, now: NOW });
  assert.equal(r.type, 'revise');
  assert.ok(r.tags.includes('scope:新范围'), 'scope tag written on revise event');
  assert.ok(r.tags.includes('refined'));
  const before = readEvents(file).length;
  for (const scope of ['', '   ', 123, null, {}, ['x']]) {
    badWrite(() => writeNote({ file, kind: 'revise', body: '坏范围', verdict: 'confirmed', scope, refs: ['j-write'], audience: OWNER_AUD, now: NOW }), 'bad scope ' + String(scope));
  }
  badWrite(() => writeNote({ file, kind: 'revision', body: '旧式带范围', scope: '旧式范围', refs: ['j-write'], audience: OWNER_AUD, now: NOW }), 'old-style revision rejects scope');
  badWrite(() => writeNote({ file, kind: 'judgment-revised', body: '旧式带范围', scope: '旧式范围', refs: ['j-write'], audience: OWNER_AUD, now: NOW }), 'judgment-revised rejects scope');
  assert.equal(readEvents(file).length, before, 'rejected writes leave ledger unchanged');
  // 无 scope 修订保持旧行为：只有 verdict 标签。
  const r2 = writeNote({ file, kind: 'revise', id: 'r-write-2', body: '只确认', verdict: 'confirmed', refs: ['j-write'], audience: OWNER_AUD, now: NOW });
  assert.deepEqual(r2.tags, ['confirmed']);
  // 原始判断的 scope 未被改动，仍可回查。
  const orig = readEvents(file).find((e) => e.id === 'j-write');
  assert.ok(orig.tags.includes('scope:原范围'));
  assert.equal(orig.tags.includes('scope:新范围'), false);
});

test('P5-B AC1 tool entry: revise scope only accepted for judgment targets; rejection does not write', (t) => {
  const dir = tmpDir(t); const file = join(dir, 'events.jsonl');
  const deps = (extra = {}) => ({ file, now: NOW, reader: READER, herSelf: true, ...extra });
  writeNote({ file, kind: 'judgment', id: 'j-tool', body: '目标判断', stance: 'adopt', refs: [], audience: OWNER_AUD, now: NOW });
  writeNote({ file, kind: 'self', id: 's-tool', body: '自述', refs: ['j-tool'], audience: OWNER_AUD, now: NOW });
  writeNote({ file, kind: 'impression', id: 'i-tool', body: '印象', about: '阿梅', refs: ['j-tool'], audience: OWNER_AUD, now: NOW });
  writeNote({ file, kind: 'refusal', id: 'f-tool', body: '不接', audience: OWNER_AUD, now: NOW });
  const ok = perchRemember({ text: '改范围', kind: 'revise', verdict: 'refined', scope: '新范围', refs: ['j-tool'] }, deps({ toolUseId: 'p5b-ok' }));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const written = readEvents(file).find((e) => e.id === 'p5b-ok:result');
  assert.ok(written.tags.includes('scope:新范围'));
  for (const scope of ['', '   ', 123, null, {}]) {
    const r = perchRemember({ text: '坏范围', kind: 'revise', verdict: 'confirmed', scope, refs: ['j-tool'] }, deps({ toolUseId: 'bad-' + String(scope) }));
    assert.equal(r.ok, false, 'bad scope rejected: ' + String(scope));
    assert.equal(r.why, 'bad-args');
  }
  const before = readEvents(file).length;
  for (const [label, target] of [['self', 's-tool'], ['impression', 'i-tool'], ['refusal', 'f-tool']]) {
    const r = perchRemember({ text: '给非判断写范围', kind: 'revise', verdict: 'refined', scope: '乱写的范围', refs: [target] }, deps({ toolUseId: 'p5b-nonj-' + label }));
    assert.equal(r.ok, false, label + ' target with scope rejected');
    assert.equal(r.why, 'bad-refs');
  }
  const mixed = perchRemember({ text: '混合目标', kind: 'revise', verdict: 'refined', scope: '混合', refs: ['j-tool', 'i-tool'] }, deps({ toolUseId: 'p5b-mixed' }));
  assert.equal(mixed.ok, false, 'mixed judgment/non-judgment target with scope rejected');
  const legacy = perchRemember({ text: '旧式带范围', kind: 'revision', scope: '旧式范围', refs: ['j-tool'] }, deps({ toolUseId: 'p5b-legacy' }));
  assert.equal(legacy.ok, false);
  assert.equal(readEvents(file).length, before, 'rejected tool calls do not write');
  // 非 judgment 目标无 scope 的旧修订仍可用。
  const plain = perchRemember({ text: '改印象', kind: 'revise', verdict: 'refined', refs: ['i-tool'] }, deps({ toolUseId: 'p5b-plain-imp' }));
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.equal(readEvents(file).find((e) => e.id === 'p5b-plain-imp:result').tags.includes('scope:'), false);
});

test('P5-B AC2 effectiveJudgmentOf: latest normative scope wins; no-scope inherits; legacy/non-normative ignored; original retained', () => {
  const jd = ev({ id: 'j-eff', body: '原判断', tags: ['stance:adopt', 'scope:原范围'], ts: '2026-01-01T10:00:00Z' });
  const r1 = ev({ id: 'r-eff-1', type: 'revise', body: '第一次修正', refs: ['j-eff'], tags: ['refined', 'scope:较新范围'], ts: '2026-01-02T10:00:00Z' });
  let eff = effectiveJudgmentOf([jd, r1], 'j-eff');
  assert.equal(eff.effectiveScope, '较新范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-1');
  assert.equal(eff.effectiveBody, '第一次修正');
  // 无 scope 的 confirmed 继承最近有效范围，正文仍保留最近 refined。
  const r2 = ev({ id: 'r-eff-2', type: 'revise', body: '只确认', refs: ['j-eff'], tags: ['confirmed'], ts: '2026-01-03T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, r2], 'j-eff');
  assert.equal(eff.verdict, 'confirmed');
  assert.equal(eff.effectiveScope, '较新范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-1');
  assert.equal(eff.effectiveBody, '第一次修正');
  // 旧式 revision / judgment-revised 即使带 scope 标签也不更新现行范围。
  const legacy1 = ev({ id: 'r-eff-legacy', type: 'revision', refs: ['j-eff'], tags: ['scope:旧式范围'], ts: '2026-01-04T10:00:00Z' });
  const legacy2 = ev({ id: 'r-eff-legacy2', type: 'judgment-revised', refs: ['j-eff'], tags: ['scope:更旧范围'], ts: '2026-01-05T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, r2, legacy1, legacy2], 'j-eff');
  assert.equal(eff.effectiveScope, '较新范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-1');
  // 非规范 revise（无 verdict）只带 scope：不更新。
  const noVerdict = ev({ id: 'r-eff-noverdict', type: 'revise', refs: ['j-eff'], tags: ['scope:非规范范围'], ts: '2026-01-06T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, noVerdict], 'j-eff');
  assert.equal(eff.effectiveScope, '较新范围');
  // 更新的规范修订带 scope 覆盖；空/空白 scope 不覆盖，按继承处理。
  const r3 = ev({ id: 'r-eff-3', type: 'revise', body: '再看', refs: ['j-eff'], tags: ['confirmed', 'scope:更窄范围'], ts: '2026-01-07T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, r2, legacy1, r3], 'j-eff');
  assert.equal(eff.effectiveScope, '更窄范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-3');
  const r4 = ev({ id: 'r-eff-4', type: 'revise', body: '新正文4', refs: ['j-eff'], tags: ['refined', 'scope:   '], ts: '2026-01-08T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, r3, r4], 'j-eff');
  assert.equal(eff.effectiveScope, '更窄范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-3');
  assert.equal(eff.effectiveBody, '新正文4');
  // 原始范围仍从原事件可查，event 仍指向原判断。
  assert.equal(eff.event.id, 'j-eff');
  assert.ok(eff.event.tags.includes('scope:原范围'));
  // 无 scope 的原判断：空串 + 无修订来源。
  const jn = ev({ id: 'j-eff-none', body: '没写范围', tags: ['stance:adopt'], ts: '2026-01-01T10:00:00Z' });
  const noScope = effectiveJudgmentOf([jn], 'j-eff-none');
  assert.equal(noScope.effectiveScope, '');
  assert.equal(noScope.effectiveScopeRevisionId, null);
  // refuted 仍算出范围与修订来源，current=false 由现行性处理。
  const r5 = ev({ id: 'r-eff-5', type: 'revise', body: '推翻', refs: ['j-eff'], tags: ['refuted', 'scope:最后一次范围'], ts: '2026-01-09T10:00:00Z' });
  eff = effectiveJudgmentOf([jd, r1, r3, r5], 'j-eff');
  assert.equal(eff.current, false);
  assert.equal(eff.effectiveScope, '最后一次范围');
  assert.equal(eff.effectiveScopeRevisionId, 'r-eff-5');
});

test('P5-B AC2/AC3/AC4 outcome review uses effective scope; single explicit outcome suffices; no auto inference', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-out', body: '原判断', tags: ['stance:adopt', 'scope:原范围'], ts: '2026-01-01T10:00:00Z' });
  const r1 = ev({ id: 'r-out', type: 'revise', body: '修正后判断', refs: ['j-out'], tags: ['refined', 'scope:只在家人面前'], ts: '2026-01-02T10:00:00Z' });
  const act = ev({ id: 'a-out', type: 'action-observed', body: '这样做了', refs: ['j-out'], ts: '2026-01-03T10:00:00Z' });
  const out = ev({ id: 'o-out', type: 'outcome-observed', body: '一次独立结果', refs: ['a-out'], ts: '2026-01-04T10:00:00Z' });
  const cands = reviewCandidates([jd, r1, act, out], { nowMs });
  const oc = cands.filter((c) => c.kind === 'outcome');
  assert.equal(oc.length, 1, 'one explicit outcome forms one result-review candidate, no repetition needed');
  assert.equal(oc[0].key, 'outcome:j-out:o-out');
  assert.ok(oc[0].block.includes('范围：只在家人面前'), 'uses effective scope');
  assert.equal(oc[0].block.includes('范围：原范围'), false, 'old scope not used');
  assert.ok(oc[0].block.includes('修正后判断'));
  assert.ok(oc[0].block.includes('一次独立结果'));
  for (const word of ['深刻', '深刻标记', '人格', '习惯', '应该改变']) assert.equal(oc[0].block.includes(word), false, 'no depth/promotion marker: ' + word);
  // 单条直接指回判断的新 outcome 也足以形成结果回看。
  const direct = ev({ id: 'o-direct', type: 'outcome-observed', body: '直接结果', refs: ['j-out'], ts: '2026-01-05T10:00:00Z' });
  const directCands = reviewCandidates([jd, r1, direct], { nowMs });
  assert.equal(directCands.some((c) => c.kind === 'outcome' && c.key === 'outcome:j-out:o-direct'), true);
  // 无 scope 的判断 + 旧式 scope 标签：保持未限定，不拿旧式范围。
  const jd2 = ev({ id: 'j-noscope', body: '没写范围的判断', tags: ['stance:adopt'], ts: '2026-01-01T10:00:00Z' });
  const legacy = ev({ id: 'r-noscope-legacy', type: 'revision', body: '旧式修订', refs: ['j-noscope'], tags: ['scope:旧式范围'], ts: '2026-01-02T10:00:00Z' });
  const out2 = ev({ id: 'o-noscope', type: 'outcome-observed', body: '结果文本说以后每次都要这样', refs: ['j-noscope'], ts: '2026-01-04T10:00:00Z' });
  const c2 = reviewCandidates([jd2, legacy, out2], { nowMs }).find((c) => c.kind === 'outcome');
  assert.ok(c2);
  assert.ok(c2.block.includes('范围：未限定，是否推广由她判断'));
  assert.equal(c2.block.includes('旧式范围'), false, 'legacy scope not resurrected');
  assert.equal(c2.block.includes('范围：以后每次'), false, 'scope not inferred from result text');
  assert.equal(c2.block.includes('深刻'), false);
  // 最新规范修订去掉/空 scope 也不把旧范围当新范围。
  const jd3 = ev({ id: 'j-emptyrev', body: '原判断3', tags: ['stance:adopt', 'scope:初范围'], ts: '2026-01-01T10:00:00Z' });
  const r3 = ev({ id: 'r-emptyrev', type: 'revise', body: '确认', refs: ['j-emptyrev'], tags: ['confirmed', 'scope:   '], ts: '2026-01-02T10:00:00Z' });
  const out3 = ev({ id: 'o-emptyrev', type: 'outcome-observed', body: '结果3', refs: ['j-emptyrev'], ts: '2026-01-04T10:00:00Z' });
  const c3 = reviewCandidates([jd3, r3, out3], { nowMs }).find((c) => c.kind === 'outcome');
  assert.ok(c3);
  assert.ok(c3.block.includes('范围：初范围'), 'empty scope tag inherits original visible scope');
});

test('P5-B AC3 presentation: effective scope shown in current-judgment line and growth trajectory; no-scope old output unchanged', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const ts = '2026-01-01T10:00:00Z';
  const jd = ev({ id: 'j-pres', body: '原判断', tags: ['stance:adopt', 'scope:原范围'], ts });
  const r1 = ev({ id: 'r-pres', type: 'revise', body: '修正后判断', refs: ['j-pres'], tags: ['refined', 'scope:新范围'], ts: '2026-01-02T10:00:00Z' });
  const act = ev({ id: 'a-pres', type: 'action-observed', body: '做过', refs: ['j-pres'], ts: '2026-01-03T10:00:00Z' });
  const events = [jd, r1, act];
  const material = presentMaterial(events, { now: nowMs, settings: OFF });
  assert.ok(material.includes('修正后判断'));
  assert.ok(material.includes('范围：新范围'), 'current judgment line shows effective scope');
  assert.equal(material.includes('原范围'), false, 'old scope not shown as current');
  const growth = presentGrowth(events, { now: nowMs, settings: OFF });
  assert.ok(growth.includes('判断：「原判断」'));
  assert.ok(growth.includes('范围：新范围'), 'growth trajectory shows effective scope');
  assert.equal(growth.includes('原范围'), false);
  // 无 scope 旧输出逐字不变（不出现 范围：）。
  const jdOld = ev({ id: 'j-pres-old', body: '旧无范围判断', tags: ['stance:adopt'], ts });
  const actOld = ev({ id: 'a-pres-old', type: 'action-observed', body: '做了', refs: ['j-pres-old'], ts: '2026-01-02T10:00:00Z' });
  const mOld = presentMaterial([jdOld], { now: nowMs, settings: OFF });
  assert.equal(mOld, '## 我对别人话的判断\n- 「旧无范围判断」（2026-01-01；采纳了）');
  const gOld = presentGrowth([jdOld, actOld], { now: nowMs, settings: OFF });
  assert.equal(gOld, '## 我的成长轨迹\n- 判断：「旧无范围判断」（2026-01-01，j-pres-old）；做过：「做了」');
  // 一次结果不自动升格：成长轨迹只按现有连线展示，不新增类别。
  assert.equal(growth.includes('人格'), false);
  assert.equal(growth.includes('习惯'), false);
});

test('P5-B AC5 index full/incremental/rebuild parity for effective scope and candidates', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-ix', body: '索引判断', tags: ['stance:adopt', 'scope:原范围'], ts: '2026-01-01T10:00:00Z' });
  const r1 = ev({ id: 'r-ix', type: 'revise', body: '索引修订', refs: ['j-ix'], tags: ['refined', 'scope:索引新范围'], ts: '2026-01-02T10:00:00Z' });
  const r2 = ev({ id: 'r-ix-2', type: 'revise', body: '只确认', refs: ['j-ix'], tags: ['confirmed'], ts: '2026-01-03T10:00:00Z' });
  const legacy = ev({ id: 'r-ix-legacy', type: 'revision', refs: ['j-ix'], tags: ['scope:旧式范围'], ts: '2026-01-04T10:00:00Z' });
  const act = ev({ id: 'a-ix', type: 'action-observed', body: '索引行动', refs: ['j-ix'], ts: '2026-01-05T10:00:00Z' });
  const out = ev({ id: 'o-ix', type: 'outcome-observed', body: '索引结果', refs: ['a-ix'], ts: '2026-01-06T10:00:00Z' });
  const events = [jd, r1, r2, legacy, act, out];
  const effFull = effectiveJudgmentOf(events, 'j-ix');
  assert.equal(effFull.effectiveScope, '索引新范围');
  const full = createGrowthIndex(events);
  assert.deepEqual(full.effectiveJudgmentOf('j-ix'), effFull, 'full index effective scope equals array');
  // 增量：从判断开始逐条 absorb，结果与全量同口径。
  const inc = createGrowthIndex([jd]);
  for (const e of [r1, r2, legacy, act, out]) inc.absorb(e);
  assert.deepEqual(inc.effectiveJudgmentOf('j-ix'), effFull, 'incremental index effective scope equals array');
  const arrCands = reviewCandidates(events, { nowMs });
  const oc = arrCands.find((c) => c.kind === 'outcome');
  assert.ok(oc && oc.block.includes('范围：索引新范围'));
  assert.deepEqual(inc.reviewCandidates({ nowMs }), arrCands, 'incremental candidates equal array');
  assert.deepEqual(full.reviewCandidates({ nowMs }), arrCands, 'full candidates equal array');
  const rebuilt = createGrowthIndex(events);
  assert.deepEqual(rebuilt.reviewCandidates({ nowMs }), arrCands, 'rebuild candidates equal array');
  // 索引版成长轨迹与数组版逐字一致（含有效范围）。
  const arrGrowth = presentGrowth(events, { now: nowMs, settings: OFF });
  const ixGrowth = presentIndexedGrowthSection('growth', rebuilt, { now: nowMs, settings: OFF });
  assert.equal(ixGrowth, arrGrowth);
  assert.ok(ixGrowth.includes('范围：索引新范围'));
});

test('P5-B AC5 real entry: hidden and deleted scope revisions neither leak nor override visible scope', (t) => {
  const dir = tmpDir(t, 'perch-p5b-vis-'); const file = join(dir, 'events.jsonl');
  writeNote({ file, kind: 'judgment', id: 'j-vis', body: '公开判断', stance: 'adopt', scope: '公开范围', refs: [], audience: PUB, now: at(10) });
  writeNote({ file, kind: 'revise', id: 'r-vis', body: '仅主人修订', verdict: 'refined', scope: '仅主人范围', refs: ['j-vis'], audience: OWNER_AUD, now: at(9) });
  writeNote({ file, kind: 'action-observed', id: 'a-vis', body: '公开行动', refs: ['j-vis'], audience: PUB, now: at(8) });
  writeNote({ file, kind: 'outcome-observed', id: 'o-vis', body: '公开结果', refs: ['a-vis'], audience: PUB, now: at(7) });
  const base = { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'p5b-owner' };
  const guestCfg = { ...base, viewer: 'guest', instanceId: 'p5b-guest' };
  const asm = { toolStep: 1 };
  const ownerMat = presentL2RestPrompt('material', base, asm);
  assert.ok(ownerMat.includes('仅主人范围') && ownerMat.includes('仅主人修订'), 'owner sees hidden-from-guest revision');
  assert.equal(ownerMat.includes('公开范围'), false, 'owner uses effective scope, not old');
  const guestMat = presentL2RestPrompt('material', guestCfg, asm);
  assert.equal(guestMat.includes('公开范围'), false, 'hidden revision suppresses stale old version for guest (G0c)');
  assert.equal(guestMat.includes('公开判断'), false, 'guest cannot see old judgment as current');
  assert.equal(guestMat.includes('仅主人范围'), false, 'guest cannot see owner-only scope');
  assert.equal(guestMat.includes('仅主人修订'), false);
  assert.equal(guestMat.includes('r-vis'), false);
  // 结果回看也按各自可见的有效范围，不用隐藏修订的范围。
  const ownerNudge = presentL2RestPrompt('growth-nudge', base, asm);
  assert.ok(ownerNudge.includes('结果回看'));
  assert.ok(ownerNudge.includes('范围：仅主人范围'), 'owner result review uses effective scope');
  const guestNudge = presentL2RestPrompt('growth-nudge', guestCfg, asm);
  assert.equal(guestNudge.includes('结果回看'), false, 'hidden revision does not let stale judgment produce result review for guest');
  assert.equal(guestNudge.includes('公开范围'), false);
  assert.equal(guestNudge.includes('仅主人范围'), false);
  // 删除仅主人修订：删除优先，旧版与已删修订都不回流（fail-closed，不泄漏）。
  openLedger({ file }).append({ turn_id: 't-p5b', ts: new Date().toISOString(), id: 'del-r-vis', type: 'deleted', body: '删除修订', refs: ['r-vis'], source: { kind: 'system', person_id: null }, audience: OWNER_AUD, tags: [] });
  const afterMat = presentL2RestPrompt('material', base, asm);
  assert.equal(afterMat.includes('仅主人范围'), false, 'deleted revision scope not leaked');
  assert.equal(afterMat.includes('仅主人修订'), false, 'deleted revision body not leaked');
  assert.equal(afterMat.includes('公开范围'), false, 'deleted revision does not resurrect stale old scope');
  assert.equal(afterMat.includes('公开判断'), false, 'deleted revision keeps target shielded (fail-closed)');
});

test('P5-B AC5 fail-closed: bad scope tags/events never throw or leak', () => {
  const nowMs = Date.parse('2026-01-20T10:00:00Z');
  const jd = ev({ id: 'j-bad', body: '坏输入判断', tags: ['stance:adopt', 'scope:正常范围'], ts: '2026-01-01T10:00:00Z' });
  const badRev = { id: 'r-bad', type: 'revise', seq: 99, refs: ['j-bad'], body: '坏修订', get tags() { throw new Error('boom'); } };
  assert.doesNotThrow(() => effectiveJudgmentOf([jd, badRev], 'j-bad'));
  const eff = effectiveJudgmentOf([jd, badRev], 'j-bad');
  assert.equal(eff.effectiveScope, '正常范围');
  const rEmpty = ev({ id: 'r-bad-empty', type: 'revise', body: '空范围修订', refs: ['j-bad'], tags: ['confirmed', 'scope:   ', 42, null], ts: '2026-01-02T10:00:00Z' });
  const eff2 = effectiveJudgmentOf([jd, rEmpty], 'j-bad');
  assert.equal(eff2.effectiveScope, '正常范围');
  assert.equal(eff2.effectiveScopeRevisionId, null);
  for (const bad of [null, undefined, 'x', 42, {}, []]) {
    assert.doesNotThrow(() => reviewCandidates(bad, { nowMs }));
    assert.doesNotThrow(() => scheduleReview(bad, undefined, { nowMs, timeZone: 'UTC' }));
  }
  assert.doesNotThrow(() => reviewCandidates([jd, badRev, rEmpty], { nowMs }));
  assert.doesNotThrow(() => presentMaterial([jd, badRev], { now: nowMs, settings: OFF }));
  assert.doesNotThrow(() => presentGrowth([jd, badRev], { now: nowMs, settings: OFF }));
  const leakText = JSON.stringify(reviewCandidates([jd, badRev, rEmpty], { nowMs }));
  assert.equal(leakText.includes('boom'), false);
  const rThrowing = { id: 'r-throw-scope', type: 'revise', seq: 100, refs: ['j-bad'], tags: ['confirmed'], body: 'x', get tags() { throw new Error('BADSCOPE'); } };
  assert.equal(JSON.stringify(reviewCandidates([jd, rThrowing], { nowMs })).includes('BADSCOPE'), false);
});

test('P5-B AC5 real entry hot append: new scope revision updates material and growth immediately', (t) => {
  const dir = tmpDir(t, 'perch-p5b-hot-'); const file = join(dir, 'events.jsonl');
  writeNote({ file, kind: 'judgment', id: 'j-hot', body: '热追加判断', stance: 'adopt', refs: [], audience: PUB, now: at(5) });
  writeNote({ file, kind: 'action-observed', id: 'a-hot', body: '热追加行动', refs: ['j-hot'], audience: PUB, now: at(4) });
  const cfg = { ledgerFile: file, timeZone: 'UTC', viewer: 'owner', instanceId: 'p5b-hot', settings: OFF };
  const asm = { toolStep: 1 };
  const m0 = presentL2RestPrompt('material', cfg, asm);
  assert.ok(m0.includes('热追加判断'));
  assert.equal(m0.includes('范围：'), false, 'no scope before revision');
  const g0 = presentL2RestPrompt('growth', cfg, asm);
  assert.ok(g0.includes('热追加行动'));
  assert.equal(g0.includes('范围：'), false, 'no scope before revision');
  writeNote({ file, kind: 'revise', id: 'r-hot', body: '热追加修订', verdict: 'refined', scope: '后来新范围', refs: ['j-hot'], audience: PUB, now: at(3) });
  const m1 = presentL2RestPrompt('material', cfg, asm);
  assert.ok(m1.includes('热追加修订'), 'refined current body shown after hot append');
  assert.ok(m1.includes('范围：后来新范围'), 'material picks up appended effective scope');
  const g1 = presentL2RestPrompt('growth', cfg, asm);
  assert.ok(g1.includes('范围：后来新范围'), 'growth trajectory picks up appended effective scope');
  assert.ok(g1.includes('热追加修订'), 'trajectory shows the revision');
});
