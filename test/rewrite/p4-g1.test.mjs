// T-120 · P4-G1：计划选择连续性（合成事件/临时账本；不碰真实数据目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { readEvents as ledgerReadEvents } from '../../src/ledgerread.js';
import { presentWill } from '../../src/l2wirepresent.js';
import { buildWakeContextInput, buildSituationText } from '../../src/wakecontext.js';
import { selectWakeContext } from '../../src/ownturn.js';
import { presentL2RestPrompt, clearAffectEventsCache } from '../../plugin/index.js';

const HER = { kind: 'her', person_id: null };
const OWNER_SRC = { kind: 'owner', person_id: null };
const OWN_AUD = { kind: 'owner', id: null };
const ev = (id, seq, type, body, extra = {}) => ({
  seq, id, turn_id: 't-g1', type, action: 'think', ts: '2026-12-21T01:00:00.000Z', recorded_at: '2026-12-21T01:00:00.000Z',
  body, refs: [], tags: [], fidelity: 'original', source: HER, audience: OWN_AUD, inferred: false, taint: null, taint_refs: [],
  ...extra,
});
const tmp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-p4g1-'));
  t.after(() => { try { clearAffectEventsCache(join(dir, 'events.jsonl')); } catch { /* ignore */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });
  return dir;
};
const cfgOf = (file) => ({ ledgerFile: file, instanceId: 'g1' });
const add = (ledger, spec) => ledger.append({ turn_id: 't-g1', ts: '2026-12-30T00:00:00.000Z', tags: [], refs: [], audience: OWN_AUD, source: HER, ...spec });

test('AC1 长篇→第一章→改短篇：改前不冒充当前，两处装配一致；新进度覆盖；乱序补记仅显式指当前版本才算当前', () => {
  const events = [
    ev('p1', 1, 'plan-proposed', '打算读一本书', { review_after: '2099-01-01T00:00:00.000Z', ts: '2026-11-01T00:00:00.000Z' }),
    ev('p2', 2, 'plan-step-observed', '读完了第一章', { refs: ['p1'], ts: '2026-11-02T00:00:00.000Z' }),
    ev('p3', 3, 'plan-revised', '改成先读短篇', { refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' }),
  ];
  const now = Date.parse('2026-12-14T00:00:00.000Z');
  const selected = [{ kind: 'open-plan', ref: 'p1' }];
  const willText = presentWill(events, { now });
  assert.match(willText, /现在：「改成先读短篇」/);
  assert.ok(willText.includes('改前') && willText.includes('读完了第一章'), '普通装配须把早于修订的进度标成改前：' + willText);
  assert.equal(willText.includes('；进度：「读完了第一章」'), false, '普通装配不得把改前进度当当前进度：' + willText);
  const situation = buildSituationText({ selected, events, nowMs: now });
  assert.match(situation, /现在：「改成先读短篇」/);
  assert.ok(situation.includes('改前') && situation.includes('读完了第一章'), '自主装配须把早于修订的进度标成改前：' + situation);
  assert.equal(situation.includes('；进度：「读完了第一章」'), false, '自主装配不得把改前进度当当前进度：' + situation);
  // 补齐短篇进度后覆盖
  const withNew = [...events, ev('p4', 4, 'plan-step-observed', '读完了短篇第一章', { refs: ['p1'], ts: '2026-12-03T00:00:00.000Z' })];
  const willNew = presentWill(withNew, { now });
  assert.match(willNew, /进度：「读完了短篇第一章」/);
  assert.equal(willNew.includes('改前进度：「读完了短篇第一章」'), false);
  const situationNew = buildSituationText({ selected, events: withNew, nowMs: now });
  assert.match(situationNew, /进度：「读完了短篇第一章」/);
  assert.equal(situationNew.includes('改前进度：「读完了短篇第一章」'), false);
  // 乱序补记：追加时间戳早于修订、且未明确指向当前修订 → 只作改前
  const backfill = [...events, ev('p5', 4, 'plan-step-observed', '补记读完第一章', { refs: ['p1'], ts: '2026-11-20T00:00:00.000Z' })];
  const willBackfill = presentWill(backfill, { now });
  assert.ok(willBackfill.includes('改前') && willBackfill.includes('补记读完第一章'), '乱序旧进度只作历史：' + willBackfill);
  assert.equal(willBackfill.includes('；进度：「补记读完第一章」'), false);
  const situationBackfill = buildSituationText({ selected, events: backfill, nowMs: now });
  assert.ok(situationBackfill.includes('改前') && situationBackfill.includes('补记读完第一章'), '自主装配乱序旧进度只作历史：' + situationBackfill);
  assert.equal(situationBackfill.includes('；进度：「补记读完第一章」'), false);
  // 乱序补记但明确指向当前修订 → 算当前
  const explicit = [...events, ev('p6', 4, 'plan-step-observed', '按短篇目标补记', { refs: ['p1', 'p3'], ts: '2026-11-20T00:00:00.000Z' })];
  const willExplicit = presentWill(explicit, { now });
  assert.match(willExplicit, /；进度：「按短篇目标补记」/, '明确指向当前修订的补记算当前：' + willExplicit);
  assert.equal(willExplicit.includes('改前进度：「按短篇目标补记」'), false);
  const situationExplicit = buildSituationText({ selected, events: explicit, nowMs: now });
  assert.match(situationExplicit, /；进度：「按短篇目标补记」/);
  assert.equal(situationExplicit.includes('改前进度：「按短篇目标补记」'), false);
});

test('AC1 迟到旧进度不覆盖新进度、不冒充当前，也不复活已放弃计划', () => {
  const events = [
    ev('p1', 1, 'plan-proposed', '打算读一本书', { review_after: '2099-01-01T00:00:00.000Z', ts: '2026-11-01T00:00:00.000Z' }),
    ev('p3', 2, 'plan-revised', '改成先读短篇', { refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' }),
    ev('p4', 3, 'plan-step-observed', '读完了短篇第一章', { refs: ['p1'], ts: '2026-12-03T00:00:00.000Z' }),
    ev('p5', 4, 'plan-step-observed', '补记读完第一章', { refs: ['p1'], ts: '2026-11-15T00:00:00.000Z' }),
  ];
  const now = Date.parse('2026-12-14T00:00:00.000Z');
  const willText = presentWill(events, { now });
  assert.match(willText, /进度：「读完了短篇第一章」/, '新进度不能被迟到的旧进度顶掉：' + willText);
  assert.equal(willText.includes('进度：「补记读完第一章」'), false);
  assert.equal(willText.includes('改前进度：「读完了短篇第一章」'), false);
  const situation = buildSituationText({ selected: [{ kind: 'open-plan', ref: 'p1' }], events, nowMs: now });
  assert.match(situation, /进度：「读完了短篇第一章」/);
  assert.equal(situation.includes('进度：「补记读完第一章」'), false);
  assert.equal(situation.includes('改前进度：「读完了短篇第一章」'), false);
  // 放弃后迟到旧进度不复活
  const abandoned = [...events, ev('p6', 5, 'plan-abandoned', '这本书先放下了', { refs: ['p1'], ts: '2026-12-05T00:00:00.000Z' }),
    ev('p7', 6, 'plan-step-observed', '又补记读完第一章', { refs: ['p1'], ts: '2026-12-06T00:00:00.000Z' })];
  assert.equal(buildWakeContextInput({ events: abandoned, nowMs: now }).candidates.some((c) => c.ref === 'p1'), false, '放弃后旧进度不影响资格');
  assert.equal(buildSituationText({ selected: [{ kind: 'open-plan', ref: 'p1' }], events: abandoned, nowMs: now }), undefined, '放弃后旧 selected 不重装');
});

test('AC2 资格：选后放弃、暂停、关问题、删除、迟到旧进度不入选/不重装；明确恢复可重新可选', () => {
  // 先选再放弃
  const plan = ev('p1', 1, 'plan-proposed', '周五去看展', { review_after: '2099-01-01T00:00:00.000Z' });
  assert.ok(buildWakeContextInput({ events: [plan] }).candidates.some((c) => c.ref === 'p1'), '放弃前可选');
  const abandoned = [plan, ev('p2', 2, 'plan-abandoned', '不去了', { refs: ['p1'] })];
  assert.equal(buildWakeContextInput({ events: abandoned }).candidates.some((c) => c.ref === 'p1'), false, '放弃后不入选');
  assert.equal(buildSituationText({ selected: [{ kind: 'open-plan', ref: 'p1' }], events: abandoned }), undefined, '旧 selected 不重装放弃的计划');
  // 兴趣暂停 → 重游
  const paused = [ev('i1', 1, 'interest-noted', '想学做陶'), ev('i2', 2, 'interest-paused', '先不学了', { refs: ['i1'] })];
  assert.equal(buildWakeContextInput({ events: paused }).candidates.some((c) => c.ref === 'i1'), false, '暂停的兴趣不入选');
  assert.equal(buildSituationText({ selected: [{ kind: 'ongoing-interest', ref: 'i1' }], events: paused }), undefined, '暂停的兴趣不重装');
  const revisited = [...paused, ev('i3', 3, 'interest-revisited', '又想学了', { refs: ['i1'] })];
  assert.ok(buildWakeContextInput({ events: revisited }).candidates.some((c) => c.ref === 'i1'), '明确重游后可重新可选');
  assert.match(buildSituationText({ selected: [{ kind: 'ongoing-interest', ref: 'i1' }], events: revisited }), /想学做陶/);
  // 意愿搁置 → 恢复
  const suspended = [ev('n1', 1, 'intention-created', '想学游泳'), ev('n2', 2, 'intention-suspended', '先搁一搁', { refs: ['n1'] })];
  assert.equal(buildWakeContextInput({ events: suspended }).candidates.some((c) => c.ref === 'n1'), false, '搁置的意愿不入选');
  assert.equal(buildSituationText({ selected: [{ kind: 'expressed-intention', ref: 'n1' }], events: suspended }), undefined, '搁置的意愿不重装');
  const resumed = [...suspended, ev('n3', 3, 'intention-resumed', '又想学了', { refs: ['n1'] })];
  assert.ok(buildWakeContextInput({ events: resumed }).candidates.some((c) => c.ref === 'n1'), '明确恢复后可重新可选');
  assert.match(buildSituationText({ selected: [{ kind: 'expressed-intention', ref: 'n1' }], events: resumed }), /想学游泳/);
  // 关问题不入选/不重装
  const closed = [ev('q1', 1, 'utterance', '为什么猫总盯着我', { tags: ['question'] }),
    ev('q2', 2, 'utterance', '想通了', { tags: ['question-answered'], refs: ['q1'] })];
  assert.equal(buildWakeContextInput({ events: closed }).candidates.some((c) => c.ref === 'q1'), false, '已关闭问题不入选');
  assert.equal(buildSituationText({ selected: [{ kind: 'open-question', ref: 'q1' }], events: closed }), undefined, '已关闭问题不重装');
  // 删除不入选/不重装
  const deleted = [ev('q3', 1, 'utterance', '会被删的问题', { tags: ['question'] }), ev('del', 2, 'deleted', '', { refs: ['q3'] })];
  assert.equal(buildWakeContextInput({ events: deleted }).candidates.some((c) => c.ref === 'q3'), false, '删除的问题不入选');
  assert.equal(buildSituationText({ selected: [{ kind: 'open-question', ref: 'q3' }], events: deleted }), undefined, '删除的问题不重装');
});

test('AC3 同版到期只提一次：首轮待确认，后续空轮/无关来信不再推，明确再提可查', () => {
  const plan = ev('p1', 1, 'plan-proposed', '打算读一本书', { review_after: '2026-12-01T00:00:00.000Z', ts: '2026-11-01T00:00:00.000Z' });
  const nowMs = Date.parse('2026-12-14T04:00:00.000Z');
  const round1 = buildWakeContextInput({ events: [plan], nowMs });
  const c1 = round1.candidates.find((c) => c.ref === 'p1');
  assert.ok(c1, '首轮到期计划应可待确认');
  assert.equal(c1.state, 'pending-reconfirm');
  const sel1 = selectWakeContext({ candidates: round1.candidates, recentSelectedRefs: round1.recentSelectedRefs, newExperience: round1.newExperience, explicitContinue: round1.explicitContinue });
  assert.deepEqual(sel1.refs, ['p1'], '首轮待确认应被选中');
  const selected = ev('w1', 2, 'wake-context-selected', 'wake-context-selected claim1', {
    ts: '2026-12-14T02:00:00.000Z', tags: ['candidate:open-plan:p1'], refs: ['claim1', 'p1'],
  });
  const round2 = buildWakeContextInput({ events: [plan, selected], nowMs });
  assert.equal(round2.candidates.some((c) => c.ref === 'p1'), false, '同版已选后的空轮不再推');
  const emptySel = selectWakeContext({ candidates: round2.candidates, recentSelectedRefs: round2.recentSelectedRefs, newExperience: round2.newExperience, explicitContinue: round2.explicitContinue });
  assert.deepEqual(emptySel.refs, []);
  // 无关来信（无根引用）不重推
  const unrelated = ev('u1', 3, 'utterance', '无关的话', { ts: '2026-12-14T02:30:00.000Z', source: OWNER_SRC });
  const round3 = buildWakeContextInput({ events: [plan, selected, unrelated], nowMs });
  assert.equal(round3.candidates.some((c) => c.ref === 'p1'), false, '无关来信不重推');
  // 明确再提（明确引用根）可查
  const explicit = ev('u2', 4, 'utterance', '那个计划现在怎样了', { ts: '2026-12-14T03:00:00.000Z', refs: ['p1'], source: HER });
  const round4 = buildWakeContextInput({ events: [plan, selected, unrelated, explicit], nowMs });
  const c4 = round4.candidates.find((c) => c.ref === 'p1');
  assert.ok(c4, '明确再提后重新可查');
  assert.equal(c4.state, 'pending-reconfirm');
  const sel4 = selectWakeContext({ candidates: round4.candidates, recentSelectedRefs: round4.recentSelectedRefs, newExperience: round4.newExperience, explicitContinue: round4.explicitContinue });
  assert.ok(sel4.refs.includes('p1'), '明确再提时到期计划可再选中');
  // 选择记录时间晚于当前时间（未来记录）不算既有选择：保护既有 wake-context.test 首度提醒断言
  const future = ev('wf', 2, 'wake-context-selected', 'wake-context-selected claim-future', {
    ts: '2026-12-21T01:00:00.000Z', tags: ['candidate:open-plan:p1'], refs: ['claim-f', 'p1'],
  });
  const first = buildWakeContextInput({ events: [plan, future], nowMs });
  const cf = first.candidates.find((c) => c.ref === 'p1');
  assert.ok(cf && cf.state === 'pending-reconfirm', '未来选择记录不应压掉首轮待确认');
});

test('AC1/AC4 真实记事→普通装配与冷读/重启一致；旧账不读真实目录', (t) => {
  const dir = tmp(t);
  const file = join(dir, 'events.jsonl');
  const l = openLedger({ file });
  add(l, { id: 'p1', type: 'plan-proposed', body: '打算读一本书', tags: ['review_after:2099-01-01T00:00:00.000Z'], ts: '2026-11-01T00:00:00.000Z' });
  add(l, { id: 'p2', type: 'plan-step-observed', body: '读完了第一章', refs: ['p1'], ts: '2026-11-02T00:00:00.000Z' });
  add(l, { id: 'p3', type: 'plan-revised', body: '改成先读短篇', refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' });
  const cfg = cfgOf(file);
  const before = presentL2RestPrompt('will', cfg);
  assert.match(before, /现在：「改成先读短篇」/);
  assert.ok(before.includes('改前') && before.includes('读完了第一章'), '真实记账后的普通装配也须区分改前：' + before);
  assert.equal(before.includes('；进度：「读完了第一章」'), false);
  // 热追加新短篇进度
  add(l, { id: 'p4', type: 'plan-step-observed', body: '读完了短篇第一章', refs: ['p1'], ts: '2026-12-03T00:00:00.000Z' });
  const hot = presentL2RestPrompt('will', cfg);
  assert.match(hot, /进度：「读完了短篇第一章」/);
  clearAffectEventsCache(file);
  const cold = presentL2RestPrompt('will', cfg);
  assert.equal(cold, hot, '清缓存冷读与热读一致');
  // 真实重启（新进程/新模块实例冷读同一账本）
  const events = ledgerReadEvents(file);
  const situationHot = buildSituationText({ selected: [{ kind: 'open-plan', ref: 'p1' }], events, nowMs: Date.parse('2026-12-14T00:00:00.000Z') });
  assert.match(situationHot, /进度：「读完了短篇第一章」/);
  const pluginHref = pathToFileURL(fileURLToPath(new URL('../../plugin/index.js', import.meta.url))).href;
  const script = 'import { presentL2RestPrompt, clearAffectEventsCache } from ' + JSON.stringify(pluginHref) + ';'
    + 'const cfg = ' + JSON.stringify(cfg) + ';'
    + 'process.stdout.write(presentL2RestPrompt("will", cfg));';
  const fresh = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  assert.equal(fresh, cold, '重启冷读与热读一致');
});
