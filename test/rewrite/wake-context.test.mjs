// 叫醒上下文/处境接线：意愿/兴趣/计划、未合上的问题成为候选；选中条目的原文与编号进入处境文本；插件真实传入。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildWakeContextInput, buildSituationText } from '../../src/wakecontext.js';

const ev = (id, seq, type, body, extra = {}) => ({
  seq, id, turn_id: 't', type, action: 'think', ts: '2026-12-21T01:00:00.000Z', recorded_at: '2026-12-21T01:00:00.000Z',
  body, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [],
  ...extra,
});

test('buildWakeContextInput：三愿条目与未合上的问题成候选，已结束/已关闭的不进，recent/newExperience 按叫醒事件算', () => {
  const events = [
    ev('p1', 1, 'plan-proposed', '周五去看展'),
    ev('i1', 2, 'interest-noted', '想学做陶'),
    ev('n1', 3, 'intention-created', '想找主人聊聊'),
    ev('q1', 4, 'thinking-q', '为什么猫总盯着我', { type: 'utterance', action: 'say', tags: ['question'] }),
    ev('q2', 5, 'thinking-q2', '已经想通的问题', { type: 'utterance', action: 'say', tags: ['question'] }),
    ev('qc', 6, 'utterance', '想通了', { type: 'utterance', action: 'say', tags: ['question-answered'], refs: ['q2'] }),
    ev('x1', 7, 'plan-abandoned', '不做了', { refs: ['p1'] }),
    ev('w1', 8, 'wake-context-selected', 'wake-context-selected c1', { tags: ['candidate:open-plan:i1', 'candidate:open-question:q1'] }),
    ev('w2', 9, 'wake-outcome', 'wake-outcome ok', { refs: ['c1'] }),
  ];
  const out = buildWakeContextInput({ events, nowMs: Date.parse('2026-12-21T02:00:00Z') });
  const refs = out.candidates.map((c) => c.kind + ':' + c.ref);
  assert.ok(refs.includes('ongoing-interest:i1') && refs.includes('expressed-intention:n1') && refs.includes('open-question:q1'));
  assert.equal(refs.includes('open-question:q2'), false, '已关闭的问题不进');
  assert.equal(refs.some((x) => x.endsWith(':p1')), false, '已放弃的计划不进');
  assert.deepEqual(out.recentSelectedRefs, ['i1', 'q1']);
  assert.equal(out.newExperience, false, '叫醒事件本身不算新经历');
  const withNew = [...events, ev('s1', 10, 'utterance', '新发生的事', { ts: '2026-12-21T01:30:00.000Z' })];
  assert.equal(buildWakeContextInput({ events: withNew, nowMs: 0 }).newExperience, true);
  assert.deepEqual(buildWakeContextInput({ events: 'bad' }).candidates, []);
});

test('buildSituationText：只念选中条目原文与编号，空/坏项跳过；插件真实传入 context/situation', () => {
  const events = [
    ev('q1', 1, 'utterance', '为什么猫总盯着我', { tags: ['question'] }),
    ev('p1', 2, 'plan-proposed', '周五去看展'),
  ];
  const txt = buildSituationText({ selected: [{ kind: 'open-question', ref: 'q1' }, { kind: 'open-plan', ref: 'p1' }], events });
  assert.ok(txt.includes('还没想明白的问题：为什么猫总盯着我（q1）'));
  assert.ok(txt.includes('计划：周五去看展（p1）'));
  assert.equal(buildSituationText({ selected: [], events }), undefined);
  assert.equal(buildSituationText({ selected: [{ kind: 'open-plan', ref: 'nope' }], events }), undefined);
  assert.equal(buildSituationText(null), undefined);
  const plugin = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  assert.ok(plugin.includes('buildWakeContextInput') && plugin.includes('buildSituationText'));
  assert.ok(plugin.includes('context: async ({ events, nowMs })') && plugin.includes('situation: async ({ selected, world, nowMs })'));
});


test('P1 计划更新：原始目标、修订、进度和到期状态进入聊天与自主回合', () => {
  const events = [
    ev('p1', 1, 'plan-proposed', '打算读一本书', { review_after: '2026-12-01T00:00:00.000Z', ts: '2026-11-01T00:00:00.000Z' }),
    ev('p2', 2, 'plan-step-observed', '读完了第一章', { refs: ['p1'], ts: '2026-11-02T00:00:00.000Z' }),
    ev('p3', 3, 'plan-revised', '改成先读短篇', { refs: ['p1'], ts: '2026-12-02T00:00:00.000Z' }),
    ev('p4', 4, 'plan-step-observed', '读完了短篇第一章', { refs: ['p1'], ts: '2026-12-03T00:00:00.000Z' }),
  ];
  const nowMs = Date.parse('2026-12-14T00:00:00.000Z');
  const candidate = buildWakeContextInput({ events, nowMs }).candidates.find((c) => c.ref === 'p1');
  assert.ok(candidate, '更新后的计划仍可进入自主回合');
  assert.equal(candidate.state, undefined, '到期后有明确更新，不再被旧截止日期标成待确认');
  const text = buildSituationText({ events, selected: [candidate], nowMs });
  assert.match(text, /计划：打算读一本书（p1）/);
  assert.match(text, /现在：「改成先读短篇」/);
  assert.match(text, /进度：「读完了短篇第一章」/);
  const due = [events[0], ev('old', 5, 'wake-context-selected', '已选过', { refs: ['p1'], tags: ['candidate:open-plan:p1'] })];
  const dueCandidate = buildWakeContextInput({ events: due, nowMs }).candidates.find((c) => c.ref === 'p1');
  assert.equal(dueCandidate.state, 'pending-reconfirm');
  assert.match(buildSituationText({ events: due, selected: [dueCandidate], nowMs }), /到期计划（待重新确认）：打算读一本书（p1）/);
});

test('重置前的问题、当前已删除的问题以及选完之后被删除的正文都不进叫醒提示', () => {
  const events = [ev('old', 1, 'utterance', '重置前的合成问题', { tags: ['question'] }),
    ev('reset', 2, 'reset-completed', ''), ev('gone', 3, 'utterance', '删除的合成问题', { tags: ['question'] }),
    ev('keep', 4, 'utterance', '当前合成问题', { tags: ['question'] }), ev('del', 5, 'deleted', '', { refs: ['gone'] })];
  assert.deepEqual(buildWakeContextInput({ events }).candidates.map((x) => x.ref), ['keep']);
  const selected = ['old', 'gone', 'keep'].map((ref) => ({ kind: 'open-question', ref }));
  const text = buildSituationText({ events, selected });
  assert.match(text, /当前合成问题/);
  assert.doesNotMatch(text, /重置前的合成问题|删除的合成问题/);
});
