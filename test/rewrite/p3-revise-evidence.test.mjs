// P3 后续切片：修订新依据链。覆盖 revise 写入 evidence_refs/counterevidence_refs、旧字段兼容、
// effectiveJudgmentOf 新字段、growthindex 增量/重建同口径，以及 material/growth/review 展示区分。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEvents } from '../../src/snapshot.js';
import { observe, writeDiary, writeGrowthReviewOffer, writeNote } from '../../src/capture.js';
import { isPerchError } from '../../src/errors.js';
import { perchRemember } from '../../src/toolnotes.js';
import { effectiveJudgmentOf, effectiveJudgments } from '../../src/growth.js';
import { createGrowthIndex, presentGrowthIndexed } from '../../src/growthindex.js';
import { presentMaterial } from '../../src/l2restpresent.js';
import { reviewCandidates } from '../../src/growthreview.js';
import { presentGrowth } from '../../src/l2wirepresent.js';
import { setVisibleMeta } from '../../src/visibleview.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';

const NOW = () => new Date('2026-12-16T12:00:00.000Z');
const READER = { viewer: 'owner', instanceId: 'i1' };
const fresh = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p3-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  return { file, deps: (extra = {}) => ({ file, now: NOW, reader: READER, ...extra }) };
};
const badArgs = (fn, label) => assert.throws(fn, (error) => isPerchError(error) && error.code === 'E_BAD_ARGUMENT', label);
const why = (r, w) => { assert.equal(r.ok, false); assert.equal(r.why, w); assert.equal(typeof r.message, 'string'); };

test('P3 修订新依据：writeNote 接受并落盘 revise 的 evidence_refs / counterevidence_refs；去重、上限、类型、互斥与必填仍拒', (t) => {
  const { file } = fresh(t);
  const j = writeNote({ file, id: 'j1', kind: 'judgment', body: '我喜欢咖啡', stance: 'adopt', now: NOW });
  const e1 = observe({ file, from: { kind: 'world', person_id: null }, body: '咖啡提神', now: NOW });
  const e2 = observe({ file, from: { kind: 'world', person_id: null }, body: '下午喝茶更清醒', now: NOW });
  const e3 = observe({ file, from: { kind: 'world', person_id: null }, body: '茶也会失眠', now: NOW });
  const rev = writeNote({ file, id: 'r1', kind: 'revise', body: '我更喜欢茶', verdict: 'refined', refs: [j.id],
    evidence_refs: [e1.id, e1.id, e2.id], counterevidence_refs: [e3.id], now: NOW });
  assert.deepEqual(rev.refs, [j.id], 'refs 仍指回判断');
  assert.deepEqual(rev.evidence_refs, [e1.id, e2.id], '新依据去重落盘');
  assert.deepEqual(rev.counterevidence_refs, [e3.id], '新反证落盘');
  assert.ok(rev.tags.includes('refined'), 'verdict 仍是规范 tag');
  const stored = readEvents(file).find((e) => e.id === 'r1');
  assert.deepEqual(stored.evidence_refs, [e1.id, e2.id]);
  assert.deepEqual(stored.counterevidence_refs, [e3.id]);
  const noEvidence = writeNote({ file, id: 'r2', kind: 'revise', body: '回头看仍成立', verdict: 'confirmed', refs: [j.id], now: NOW });
  assert.deepEqual(noEvidence.evidence_refs, []);
  assert.deepEqual(noEvidence.counterevidence_refs, []);
  badArgs(() => writeNote({ file, kind: 'revise', body: '缺 verdict', refs: [j.id], evidence_refs: [e1.id], now: NOW }), 'revise 仍必须带 verdict');
  badArgs(() => writeNote({ file, kind: 'revise', body: '缺 refs', verdict: 'refined', evidence_refs: [e1.id], now: NOW }), 'revise 仍必须带 refs');
  badArgs(() => writeNote({ file, kind: 'revise', body: 'x', verdict: 'refined', refs: [j.id], evidence_refs: 'not-array', now: NOW }), 'evidence_refs 必须数组');
  badArgs(() => writeNote({ file, kind: 'revise', body: 'x', verdict: 'refined', refs: [j.id], evidence_refs: [1], now: NOW }), 'evidence_refs 必须字符串');
  badArgs(() => writeNote({ file, kind: 'revise', body: 'x', verdict: 'refined', refs: [j.id], evidence_refs: [e1.id], counterevidence_refs: [e1.id], now: NOW }), '同一 id 不能两边都放');
  badArgs(() => writeNote({ file, kind: 'revise', body: 'x', verdict: 'refined', refs: [j.id], evidence_refs: Array.from({ length: 21 }, (_, i) => `e${i}`), now: NOW }), 'evidence_refs 去重后超限');
  badArgs(() => writeNote({ file, kind: 'revise', body: 'x', verdict: 'refined', refs: [j.id], counterevidence_refs: Array.from({ length: 21 }, (_, i) => `c${i}`), now: NOW }), 'counterevidence_refs 去重后超限');
  badArgs(() => writeNote({ file, kind: 'refusal', body: '不', evidence_refs: [e1.id], now: NOW }), '其它 kind 仍不接受 evidence_refs');
});

test('P3 修订新依据：perchRemember 校验可见性/来源/上限；非法或不可见引用仍拒；旧写入兼容', (t) => {
  const { file, deps } = fresh(t);
  const j = writeNote({ file, id: 'j1', kind: 'judgment', body: '先听完再开口', stance: 'hold', now: NOW });
  const seen = observe({ file, from: { kind: 'world', person_id: null }, body: '她后来看到一次争执', now: NOW });
  const own = writeNote({ file, id: 'own-say', kind: 'revision', body: '旧式修订', refs: [j.id], now: NOW });
  const ok = perchRemember({ text: '我改了看法', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: [seen.id, seen.id], counterevidence_refs: [] }, deps());
  assert.deepEqual(ok, { ok: true, written: true, eventId: ok.eventId });
  const ev = readEvents(file).find((e) => e.id === ok.eventId);
  assert.deepEqual(ev.refs, [j.id]);
  assert.deepEqual(ev.evidence_refs, [seen.id], '工具入口也去重落盘');
  assert.deepEqual(ev.counterevidence_refs, []);
  const legacy = perchRemember({ text: '还是原来的看法', kind: 'revise', verdict: 'confirmed', refs: [j.id] }, deps());
  assert.equal(legacy.ok, true);
  const legacyEv = readEvents(file).find((e) => e.id === legacy.eventId);
  assert.deepEqual(legacyEv.evidence_refs, [], '不带新依据时照旧写空数组');
  assert.deepEqual(legacyEv.counterevidence_refs, []);
  const diary = writeDiary({ file, body: '只给自己看的日记', now: NOW });
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: [diary.id] }, deps()), 'bad-refs');
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], counterevidence_refs: ['no-such-id'] }, deps()), 'bad-refs');
  const offer = writeGrowthReviewOffer({ file, key: 'due:j1', refs: [j.id], body: '系统提醒', cardId: 'review-card:2026-12-16:0', day: '2026-12-16', now: NOW });
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: [offer.id] }, deps()), 'bad-refs');
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [own.id], evidence_refs: [seen.id] }, deps()), 'bad-refs', 'refs 只能指回可修订的 her 判断/自述/拒绝/印象');
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: [1] }, deps()), 'bad-args');
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: Array.from({ length: 21 }, (_, i) => `x${i}`) }, deps()), 'bad-args');
  why(perchRemember({ text: '改', kind: 'revise', verdict: 'refined', refs: [j.id], evidence_refs: [seen.id], counterevidence_refs: [seen.id] }, deps()), 'bad-args');
  why(perchRemember({ text: '改', kind: 'revise', refs: [j.id], evidence_refs: [seen.id] }, deps()), 'bad-args');
});

const TS = '2026-12-18T10:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: 'o1' };
const ev = (seq, id, type, over = {}) => ({
  id, seq, ts: TS, type, body: `${type} ${id}`, refs: [], tags: [], source: HER, audience: { kind: 'owner', id: null }, ...over,
});
const BASE = [
  ev(1, 'ev-old', 'see', { source: OWNER, body: '原证据：咖啡提神' }),
  ev(2, 'ce-old', 'see', { source: OWNER, body: '原反证：咖啡伤胃' }),
  ev(3, 'ev-new', 'see', { source: OWNER, body: '新证据：下午喝茶更清醒' }),
  ev(4, 'ce-new', 'see', { source: OWNER, body: '新反证：茶也会失眠' }),
  ev(5, 'j1', 'judgment', { body: '我喜欢咖啡', refs: ['ev-old'], tags: ['stance:adopt'], evidence_refs: ['ev-old'], counterevidence_refs: ['ce-old'] }),
  ev(6, 'r1', 'revise', { body: '我更喜欢茶', refs: ['j1'], tags: ['refined'], evidence_refs: ['ev-new'], counterevidence_refs: ['ce-new'] }),
];

test('P3 修订新依据：effectiveJudgmentOf 保留原依据含义，新增 revision_* 字段；无修订时为空且旧行为不变', () => {
  const eff = effectiveJudgmentOf(BASE, 'j1');
  assert.deepEqual(eff.evidence_refs, ['ev-old'], '原依据仍是原判断的');
  assert.deepEqual(eff.counterevidence_refs, ['ce-old'], '原反证仍是原判断的');
  assert.equal(eff.revisionId, 'r1');
  assert.deepEqual(eff.revision_evidence_refs, ['ev-new']);
  assert.deepEqual(eff.revision_counterevidence_refs, ['ce-new']);
  assert.equal(eff.verdict, 'refined');
  assert.equal(eff.effectiveBody, '我更喜欢茶');
  assert.equal(eff.event.id, 'j1', '旧字段 event 仍是原判断');
  const revEvent = BASE.find((e) => e.id === eff.revisionId);
  assert.ok(revEvent && revEvent.type === 'revise', '可由 revisionId 回查修订事件');
  assert.deepEqual(revEvent.evidence_refs, ['ev-new'], '修订事件自己的新依据可回查');
  const list = effectiveJudgments(BASE).find((x) => x.id === 'j1');
  assert.deepEqual(list.revision_evidence_refs, ['ev-new'], 'effectiveJudgments 同口径');

  const plain = effectiveJudgmentOf([BASE[4]], 'j1');
  assert.equal(plain.verdict, null);
  assert.equal(plain.current, true);
  assert.equal(plain.revisionId, null);
  assert.deepEqual(plain.revision_evidence_refs, []);
  assert.deepEqual(plain.revision_counterevidence_refs, []);
  assert.deepEqual(plain.evidence_refs, ['ev-old']);
  assert.equal(plain.effectiveBody, '我喜欢咖啡');

  const legacy = [...BASE.slice(0, 5), ev(6, 'legacy-rev', 'revision', { body: '旧式改口', refs: ['j1'], evidence_refs: ['ev-new'] })];
  const legacyEff = effectiveJudgmentOf(legacy, 'j1');
  assert.equal(legacyEff.verdict, null);
  assert.equal(legacyEff.current, true);
  assert.equal(legacyEff.revisionId, null, '旧式修订不算规范修订');
  assert.deepEqual(legacyEff.revision_evidence_refs, [], '旧式修订的 evidence 不进 revision_*');
  assert.equal(legacyEff.effectiveBody, '我喜欢咖啡');

  const refinedWithBody = ev(6, 'r-refine', 'revise', { body: '其实我更喜欢茶', refs: ['j1'], tags: ['refined'], evidence_refs: ['ev-new'], counterevidence_refs: ['ce-new'] });
  const latestConfirm = ev(7, 'r-confirm', 'revise', { body: '回头看仍成立', refs: ['j1'], tags: ['confirmed'] });
  const afterConfirm = effectiveJudgmentOf([BASE[4], refinedWithBody, latestConfirm], 'j1');
  assert.equal(afterConfirm.verdict, 'confirmed');
  assert.equal(afterConfirm.effectiveBody, '其实我更喜欢茶', 'confirmed 不回退正文');
  assert.equal(afterConfirm.revisionId, 'r-confirm', 'revisionId 仍指最近规范修订（决定 verdict）');
  assert.deepEqual(afterConfirm.revision_evidence_refs, ['ev-new'], 'confirmed 不带新依据时保留最近 refined 的依据');
  assert.deepEqual(afterConfirm.revision_counterevidence_refs, ['ce-new'], 'confirmed 不带新反证时保留最近 refined 的反证');
  assert.deepEqual(afterConfirm.evidence_refs, ['ev-old'], '不会拿更早修订的依据冒充原依据');

  const confirmWithE2 = ev(8, 'r-confirm-e2', 'revise', { body: '又确认一次', refs: ['j1'], tags: ['confirmed'],
    evidence_refs: ['ev-old', 'ev-new'], counterevidence_refs: ['ce-old', 'ce-new', 'ce-old'] });
  const merged = effectiveJudgmentOf([BASE[4], refinedWithBody, latestConfirm, confirmWithE2], 'j1');
  assert.equal(merged.verdict, 'confirmed');
  assert.equal(merged.effectiveBody, '其实我更喜欢茶', '现行正文仍来自最近 effective refined');
  assert.equal(merged.revisionId, 'r-confirm-e2', 'revisionId 指最近规范修订');
  assert.deepEqual(merged.revision_evidence_refs, ['ev-new', 'ev-old'], 'refined 的 E 在前 + confirmed 的新依据 E2 去重合并');
  assert.deepEqual(merged.revision_counterevidence_refs, ['ce-new', 'ce-old'], '反证同口径合并去重');
  assert.deepEqual(merged.evidence_refs, ['ev-old'], '原判断依据仍不被覆盖');

  const refuted = ev(6, 'r-refute', 'revise', { body: '那条不成立了', refs: ['j1'], tags: ['refuted'], evidence_refs: ['ev-new'], counterevidence_refs: ['ce-new'] });
  const refEff = effectiveJudgmentOf([BASE[4], refuted], 'j1');
  assert.equal(refEff.current, false);
  assert.equal(refEff.revisionId, 'r-refute');
  assert.deepEqual(refEff.revision_evidence_refs, ['ev-new'], 'refuted 修订的新依据也随现行对象可查');
});

test('P3 修订新依据：growthindex 重建与增量同口径，后续修订替换时 revision_* 字段随之更新', () => {
  const full = effectiveJudgmentOf(BASE, 'j1');
  const rebuilt = createGrowthIndex(BASE);
  assert.deepEqual(rebuilt.effectiveJudgmentOf('j1'), full, '重建同口径');
  assert.deepEqual(rebuilt.effectiveJudgments(), effectiveJudgments(BASE));
  const inc = createGrowthIndex([]);
  for (let i = 1; i <= BASE.length; i += 1) {
    inc.absorb(BASE[i - 1]);
    assert.deepEqual(inc.effectiveJudgmentOf('j1'), effectiveJudgmentOf(BASE.slice(0, i), 'j1'), `增量前缀 ${i}`);
  }
  const refinedWithBody = ev(6, 'r-refine', 'revise', { body: '其实我更喜欢茶', refs: ['j1'], tags: ['refined'], evidence_refs: ['ev-new'], counterevidence_refs: ['ce-new'] });
  const latestConfirm = ev(7, 'r-confirm', 'revise', { body: '回头看仍成立', refs: ['j1'], tags: ['confirmed'] });
  const confirmWithE2 = ev(8, 'r-confirm-e2', 'revise', { body: '又确认一次', refs: ['j1'], tags: ['confirmed'], evidence_refs: ['ev-old', 'ev-new'], counterevidence_refs: ['ce-old', 'ce-new'] });
  const scenarios = [
    { label: 'refined带E→confirmed无E', events: [BASE[4], refinedWithBody, latestConfirm],
      evidence: ['ev-new'], counter: ['ce-new'] },
    { label: 'refined带E→confirmed另带E2', events: [BASE[4], refinedWithBody, latestConfirm, confirmWithE2],
      evidence: ['ev-new', 'ev-old'], counter: ['ce-new', 'ce-old'] },
  ];
  for (const sc of scenarios) {
    const expected = effectiveJudgmentOf(sc.events, 'j1');
    assert.equal(expected.effectiveBody, '其实我更喜欢茶', `${sc.label}: 正文来自最近 refined`);
    assert.equal(expected.revisionId, sc.events.at(-1).id, `${sc.label}: revisionId 指最近规范修订`);
    assert.deepEqual(expected.revision_evidence_refs, sc.evidence, `${sc.label}: 新依据合并`);
    assert.deepEqual(expected.revision_counterevidence_refs, sc.counter, `${sc.label}: 新反证合并`);
    assert.deepEqual(createGrowthIndex(sc.events).effectiveJudgmentOf('j1'), expected, `${sc.label}: 重建同口径`);
    const live = createGrowthIndex([]);
    for (let i = 1; i <= sc.events.length; i += 1) {
      live.absorb(sc.events[i - 1]);
      assert.deepEqual(live.effectiveJudgmentOf('j1'), effectiveJudgmentOf(sc.events.slice(0, i), 'j1'), `${sc.label}: 增量前缀 ${i}`);
    }
  }
  const changed = createGrowthIndex([BASE[4], ev(6, 'r-a', 'revise', { body: '先改一次', refs: ['j1'], tags: ['refined'], evidence_refs: ['ev-old'] })]);
  changed.absorb(ev(7, 'r-b', 'revise', { body: '再确认', refs: ['j1'], tags: ['confirmed'], evidence_refs: ['ev-new'], counterevidence_refs: ['ce-new'] }));
  const next = changed.effectiveJudgmentOf('j1');
  assert.equal(next.revisionId, 'r-b');
  assert.deepEqual(next.revision_evidence_refs, ['ev-old', 'ev-new'], '后到修订替换 bestRev 时刷新并保留 refined 新依据');
  assert.deepEqual(next.revision_counterevidence_refs, ['ce-new']);
  assert.deepEqual(next.evidence_refs, ['ev-old'], '原判断依据不变');
});

test('P3 修订新依据：presentMaterial 区分原依据/新依据，不把修订依据当原判断依据；无修订时输出不变', () => {
  const now = Date.parse('2026-12-20T10:00:00.000Z');
  const text = presentMaterial(BASE, { now });
  assert.ok(text.includes('原依据：「原证据：咖啡提神」'), text);
  assert.ok(text.includes('原反证：「原反证：咖啡伤胃」'), text);
  assert.ok(text.includes('新依据：「新证据：下午喝茶更清醒」'), text);
  assert.ok(text.includes('新反证：「新反证：茶也会失眠」'), text);
  assert.equal(/(?<!新)依据：「新证据/.test(text), false, '新依据不冒充原依据');
  assert.equal(/(?<!新)反证：「新反证/.test(text), false, '新反证不冒充原反证');
  const oldOnly = presentMaterial([BASE[4]], { now });
  assert.ok(oldOnly.includes('「我喜欢咖啡」'));
  assert.equal(oldOnly.includes('依据：'), false, '无修订依据时 presentMaterial 旧输出不新增依据段');
  assert.equal(oldOnly.includes('原依据'), false);
  const ix = createGrowthIndex(BASE);
  const indexed = BASE.slice();
  setVisibleMeta(indexed, { index: ix });
  assert.equal(presentMaterial(indexed, { now }), text, '带共享索引的 presentMaterial 同口径');
  const confirmedAfter = [...BASE, ev(7, 'r-confirm', 'revise', { body: '回头看仍成立', refs: ['j1'], tags: ['confirmed'] })];
  const confirmedText = presentMaterial(confirmedAfter, { now });
  assert.ok(confirmedText.includes('新依据：「新证据：下午喝茶更清醒」'), 'confirmed 不带新依据时仍保留 refined 的新依据');
  assert.ok(confirmedText.includes('新反证：「新反证：茶也会失眠」'), 'confirmed 不带新反证时仍保留 refined 的新反证');
  assert.equal(/(?<!新)依据：「新证据/.test(confirmedText), false, '保留的新依据仍不冒充原依据');
});

test('P3 修订新依据：growthreview 到期卡展示原依据/新依据；presentGrowth 同样区分；索引呈现等价', () => {
  const nowMs = Date.parse('2026-12-20T10:00:00.000Z');
  const opts = { nowMs, afterDays: 1, fadeDays: 30 };
  const cands = reviewCandidates(BASE, opts);
  const due = cands.find((c) => c.kind === 'due' && c.refs.includes('j1'));
  assert.ok(due, 'j1 到期');
  assert.ok(due.block.includes('原依据：「原证据：咖啡提神」'), due.block);
  assert.ok(due.block.includes('原反证：「原反证：咖啡伤胃」'), due.block);
  assert.ok(due.block.includes('新依据：「新证据：下午喝茶更清醒」'), due.block);
  assert.ok(due.block.includes('新反证：「新反证：茶也会失眠」'), due.block);
  assert.equal(/(?<!新)依据：「新证据/.test(due.block), false, '修订依据不被标成原依据');
  const ix = createGrowthIndex(BASE);
  assert.deepEqual(ix.reviewCandidates(opts), cands, '索引 reviewCandidates 同口径');
  const confirmedAfter = [...BASE, ev(7, 'r-confirm', 'revise', { body: '回头看仍成立', refs: ['j1'], tags: ['confirmed'] })];
  const confirmedDue = reviewCandidates(confirmedAfter, opts).find((c) => c.kind === 'due' && c.refs.includes('j1'));
  assert.ok(confirmedDue, 'confirmed 后仍可到期回看');
  assert.ok(confirmedDue.block.includes('新依据：「新证据：下午喝茶更清醒」'), 'confirmed 不带新依据时到期卡仍保留 refined 的新依据');
  assert.deepEqual(createGrowthIndex(confirmedAfter).reviewCandidates(opts), reviewCandidates(confirmedAfter, opts), 'confirmed 场景索引到期卡同口径');
  const growthOpts = { now: nowMs, settings: { day: { growthReviewMode: 'off' } }, timeZone: 'UTC' };
  const growth = presentGrowth(BASE, growthOpts);
  assert.ok(growth.includes('原依据：「原证据：咖啡提神」'), growth);
  assert.ok(growth.includes('新依据：「新证据：下午喝茶更清醒」'), growth);
  assert.equal(presentGrowthIndexed(ix, growthOpts), growth, '索引 presentGrowth 同口径');
  const noRev = presentGrowth([BASE[0], BASE[1], BASE[4]], growthOpts);
  assert.ok(noRev === '' || !noRev.includes('新依据'), '没有规范修订时不出新依据');
  const legacy = [...BASE.slice(0, 5), ev(6, 'r-old', 'revision', { body: '旧式改口', refs: ['j1'], evidence_refs: ['ev-new'] })];
  const legacyDue = reviewCandidates(legacy, opts).find((c) => c.kind === 'due' && c.refs.includes('j1'));
  assert.ok(legacyDue, '旧式修订也进轨迹/到期口径');
  assert.equal(legacyDue.block.includes('原依据'), false, '旧式修订不算规范修订，无新依据时不改标签');
  assert.equal(legacyDue.block.includes('新依据'), false);
  assert.ok(legacyDue.block.includes('依据：「原证据：咖啡提神」'), '旧行为仍用依据标签');
});

test('P3 修订新依据：工具说明更新但工具数量不变，params 仍带 evidence_refs / counterevidence_refs', () => {
  const def = TOOL_DEFINITIONS.find((x) => x.name === 'perch_remember');
  assert.ok(def);
  assert.ok(def.description.includes('改口时这次的新依据/新反证也可以填进 evidence_refs / counterevidence_refs'));
  assert.ok(def.description.includes('不会覆盖原判断的依据'));
  assert.deepEqual(def.parameters.properties.evidence_refs, { type: 'array', items: { type: 'string' } });
  assert.deepEqual(def.parameters.properties.counterevidence_refs, { type: 'array', items: { type: 'string' } });
  assert.equal(TOOL_DEFINITIONS.length, 11, '不新增工具');
});
