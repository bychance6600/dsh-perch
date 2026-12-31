// P3 第二切片：印象 / 自述 / 拒绝的现行性（规范 revise + verdict）与 growth-relevant / 索引池同口径回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import { impressions, impressionsAbout, IMPRESSION_TAG, IMPRESSION_SUBJECT_PREFIX } from '../../src/impression.js';
import { selfStatements, boundaries } from '../../src/selfpage.js';
import { statementAges, ruleGates, revisionHistory } from '../../src/stance.js';
import { relevantGrowth } from '../../src/growthloop.js';
import { createGrowthIndex } from '../../src/growthindex.js';
import { presentImpressions, presentSelf } from '../../src/l2wirepresent.js';

const TS = '2026-12-20T10:00:00.000Z';
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: null };
const imp = (seq, id, over = {}) => ({
  id, seq, type: 'think', ts: TS, body: `印象 ${id}`, refs: ['ev-old'],
  tags: [IMPRESSION_TAG, `${IMPRESSION_SUBJECT_PREFIX}p1`], source: HER, audience: { kind: 'owner', id: null }, ...over,
});
const selfEvt = (seq, id, over = {}) => ({
  id, seq, type: 'think', ts: TS, body: `自述 ${id}`, refs: ['ev-old'],
  tags: ['self-statement'], source: HER, ...over,
});
const refusal = (seq, id, over = {}) => ({
  id, seq, type: 'refusal', ts: TS, body: `拒绝 ${id}`, refs: ['ev-old'], tags: [], source: HER, ...over,
});
const rev = (seq, id, verdict, refs, over = {}) => ({
  id, seq, type: 'revise', ts: TS, body: `修订 ${id}`, refs, tags: verdict ? [verdict] : [], source: HER, ...over,
});

test('印象：confirmed 保留当前 / refined 用修订正文 / refuted 隐藏；旧式 revision 只进历史', () => {
  const events = [
    imp(1, 'i-confirm'), imp(2, 'i-refine'), imp(3, 'i-refute'), imp(4, 'i-plain'), imp(5, 'i-old-type'),
    rev(10, 'r-confirm', 'confirmed', ['i-confirm'], { body: '回头看过仍成立' }),
    rev(11, 'r-refine', 'refined', ['i-refine'], { body: '相处久了发现很细心' }),
    rev(12, 'r-refute', 'refuted', ['i-refute'], { body: '那条不成立了' }),
    { id: 'r-old-type', seq: 13, type: 'revision', ts: TS, body: '旧式改口', refs: ['i-old-type'], tags: ['refined'], source: HER },
  ];
  const snapshot = JSON.stringify(events);
  const out = impressions(events);
  assert.deepEqual(out.problems, []);
  const byId = new Map(out.items.map((i) => [i.id, i]));
  assert.equal(byId.get('i-confirm').status, 'stated');
  assert.equal(byId.get('i-confirm').body, '印象 i-confirm');
  assert.equal(byId.get('i-confirm').revisedBy, 'r-confirm');
  assert.equal(byId.get('i-refine').status, 'stated');
  assert.equal(byId.get('i-refine').body, '相处久了发现很细心');
  assert.equal(byId.get('i-refine').originalBody, '印象 i-refine');
  assert.equal(byId.get('i-refine').revisedBy, 'r-refine');
  assert.equal(byId.get('i-refute').status, 'refuted');
  assert.equal(byId.get('i-refute').body, '印象 i-refute');
  assert.equal(byId.get('i-old-type').status, 'stated');
  assert.equal(byId.get('i-old-type').body, '印象 i-old-type');
  assert.deepEqual(impressionsAbout(events, 'p1').map((i) => i.id), ['i-confirm', 'i-refine', 'i-refute', 'i-plain', 'i-old-type']);
  const shown = presentImpressions(events);
  assert.ok(shown.includes('相处久了发现很细心'));
  assert.ok(!shown.includes('印象 i-refine'), 'refined 的旧正文不再作为当前印象');
  assert.ok(!shown.includes('i-refute'), 'refuted 的印象隐藏');
  assert.ok(shown.includes('印象 i-confirm') && shown.includes('印象 i-plain') && shown.includes('印象 i-old-type'));
  assert.equal(JSON.stringify(events), snapshot, '不删旧事件、不改入参');
  const history = revisionHistory(events);
  assert.ok(history.entries.some((e) => e.toId === 'r-old-type' && e.fromId === 'i-old-type'), '旧式修订仍在历史轨迹');
});

test('自述：confirmed 保留当前 / refined 用修订正文 / refuted 隐藏；旧式 judgment-revised 只进历史', () => {
  const events = [
    selfEvt(1, 's-confirm'), selfEvt(2, 's-refine'), selfEvt(3, 's-refute'), selfEvt(4, 's-plain'), selfEvt(5, 's-old-type'),
    rev(10, 'r-confirm', 'confirmed', ['s-confirm'], { body: '回头看过仍成立' }),
    rev(11, 'r-refine', 'refined', ['s-refine'], { body: '我其实不慢热' }),
    rev(12, 'r-refute', 'refuted', ['s-refute'], { body: '收回这句话' }),
    { id: 'r-old-type', seq: 13, type: 'judgment-revised', ts: TS, body: '旧式改口', refs: ['s-old-type'], tags: ['refined'], source: HER },
  ];
  const out = selfStatements(events);
  assert.deepEqual(out.problems, []);
  const byId = new Map(out.statements.map((s) => [s.id, s]));
  assert.equal(byId.get('s-confirm').status, 'stated');
  assert.equal(byId.get('s-confirm').body, '自述 s-confirm');
  assert.equal(byId.get('s-confirm').revisedBy, 'r-confirm');
  assert.equal(byId.get('s-refine').status, 'stated');
  assert.equal(byId.get('s-refine').body, '我其实不慢热');
  assert.equal(byId.get('s-refine').originalBody, '自述 s-refine');
  assert.equal(byId.get('s-refute').status, 'refuted');
  assert.equal(byId.get('s-old-type').status, 'stated');
  assert.equal(byId.get('s-old-type').body, '自述 s-old-type');
  const shown = presentSelf(events);
  assert.ok(shown.includes('我其实不慢热'));
  assert.ok(!shown.includes('自述 s-refine'));
  assert.ok(!shown.includes('s-refute'), 'refuted 的自述隐藏');
  assert.ok(shown.includes('自述 s-confirm') && shown.includes('自述 s-plain') && shown.includes('自述 s-old-type'));
  const ages = statementAges(events, NOW);
  assert.equal(ages.statements.find((s) => s.id === 's-refine').status, 'stated');
  assert.equal(ages.statements.find((s) => s.id === 's-refute').status, 'refuted');
  assert.ok(!('revisedBy' in ages.statements[0]));
  const history = revisionHistory(events);
  const refineEntry = history.entries.find((e) => e.toId === 'r-refine');
  assert.equal(refineEntry.fromBody, '自述 s-refine', '历史轨迹仍拿得到旧原话');
  assert.ok(history.entries.some((e) => e.toId === 'r-old-type'), '旧式修订仍在历史轨迹');
});

test('拒绝：confirmed/refined 仍现行，refuted 隐藏；旧式 revision 不算撤回', () => {
  const events = [
    refusal(1, 'b-confirm'), refusal(2, 'b-refine'), refusal(3, 'b-refute'), refusal(4, 'b-plain'), refusal(5, 'b-old-type'),
    rev(10, 'r-confirm', 'confirmed', ['b-confirm'], { body: '仍不接' }),
    rev(11, 'r-refine', 'refined', ['b-refine'], { body: '偶尔可以晚一点，但不能通宵' }),
    rev(12, 'r-refute', 'refuted', ['b-refute'], { body: '可以了' }),
    { id: 'r-old-type', seq: 13, type: 'revision', ts: TS, body: '旧式撤回', refs: ['b-old-type'], tags: ['refuted'], source: HER },
  ];
  const out = boundaries(events);
  assert.deepEqual(out.problems, []);
  const byId = new Map(out.items.map((b) => [b.id, b]));
  assert.equal(byId.get('b-confirm').body, '拒绝 b-confirm');
  assert.ok(!('status' in byId.get('b-confirm')));
  assert.equal(byId.get('b-refine').body, '偶尔可以晚一点，但不能通宵');
  assert.equal(byId.get('b-refine').originalBody, '拒绝 b-refine');
  assert.equal(byId.get('b-refute').status, 'refuted');
  assert.equal(byId.get('b-old-type').status, undefined, '旧式 revision 不改现行');
  const gates = ruleGates(events).gates.map((g) => g.id);
  assert.deepEqual(gates, ['b-confirm', 'b-refine', 'b-plain', 'b-old-type']);
  const shown = presentSelf(events);
  assert.ok(shown.includes('偶尔可以晚一点，但不能通宵'));
  assert.ok(!shown.includes('拒绝 b-refine'));
  assert.ok(!shown.includes('拒绝 b-refute'), 'refuted 的拒绝隐藏');
  assert.ok(shown.includes('拒绝 b-confirm') && shown.includes('拒绝 b-plain') && shown.includes('拒绝 b-old-type'));
});

test('growth-relevant 与索引重建/增量同口径：旧印象/自述/拒绝不再入候选，refined 用现行正文', () => {
  const events = [
    imp(1, 'imp-run', { body: 'alpha 印象原句' }),
    rev(2, 'r-imp-run', 'refined', ['imp-run'], { body: 'alpha 印象修订' }),
    imp(3, 'imp-drop', { body: 'alpha 印象作废' }),
    rev(4, 'r-imp-drop', 'refuted', ['imp-drop'], { body: 'alpha 印象推翻' }),
    selfEvt(5, 'self-run', { body: 'alpha 自述原句' }),
    rev(6, 'r-self-run', 'refined', ['self-run'], { body: 'alpha 自述修订' }),
    selfEvt(7, 'self-drop', { body: 'alpha 自述作废' }),
    rev(8, 'r-self-drop', 'refuted', ['self-drop'], { body: 'alpha 自述推翻' }),
    refusal(9, 'ref-run', { body: 'alpha 拒绝原句' }),
    refusal(10, 'ref-drop', { body: 'alpha 拒绝作废' }),
    rev(11, 'r-ref-run', 'refined', ['ref-run'], { body: 'alpha 拒绝修订' }),
    rev(12, 'r-ref-drop', 'refuted', ['ref-drop'], { body: 'alpha 拒绝推翻' }),
    { id: 'talk-1', seq: 13, type: 'utterance', ts: TS, body: 'alpha 话题', refs: [], tags: [], source: OWNER, audience: { kind: 'owner', id: null } },
  ];
  const snapshot = JSON.stringify(events);
  const opts = { nowMs: NOW, maxItems: 50 };
  const full = relevantGrowth(events, opts);
  const key = (x) => `${x.kind}:${x.id}`;
  const fullKeys = full.map(key);
  assert.ok(fullKeys.includes('impression:imp-run'));
  assert.ok(!fullKeys.includes('impression:imp-drop'), 'refuted 印象不进相关候选');
  assert.ok(fullKeys.includes('self:self-run'), 'refined 自述保留现行条目');
  assert.ok(fullKeys.includes('self:self-drop') === false, 'refuted 自述不进相关候选');
  assert.ok(fullKeys.includes('refusal:ref-run'));
  assert.ok(!fullKeys.includes('refusal:ref-drop'), 'refuted 拒绝不进相关候选');
  assert.ok(full.some((x) => x.id === 'imp-run' && x.text.includes('alpha 印象修订') && !x.text.includes('印象原句')));
  assert.ok(full.some((x) => x.id === 'self-run' && x.text.includes('alpha 自述修订')));
  assert.ok(full.some((x) => x.id === 'ref-run' && x.text.includes('alpha 拒绝修订')));
  assert.ok(!JSON.stringify(full).includes('alpha 印象原句'), '旧印象正文不回灌');
  assert.ok(!JSON.stringify(full).includes('alpha 自述原句'), '旧自述正文不回灌');
  assert.ok(!JSON.stringify(full).includes('alpha 拒绝原句'), '旧拒绝正文不回灌');
  assert.ok(!JSON.stringify(full).includes('alpha 印象作废') && !JSON.stringify(full).includes('alpha 拒绝作废'));
  // 重建索引与全量路径逐字段一致
  const rebuilt = createGrowthIndex(events);
  assert.deepEqual(rebuilt.relevantGrowth(opts), full);
  // 增量：从空索引逐条 absorb，每个前缀都与全量路径 / 重建索引一致
  const inc = createGrowthIndex([]);
  for (let i = 1; i <= events.length; i += 1) {
    inc.absorb(events[i - 1]);
    const prefix = events.slice(0, i);
    const expected = relevantGrowth(prefix, opts);
    assert.deepEqual(inc.relevantGrowth(opts), expected, `incremental prefix ${i}`);
    assert.deepEqual(createGrowthIndex(prefix).relevantGrowth(opts), expected, `rebuild prefix ${i}`);
  }
  // 历史仍在：原事件未删、改口历史仍拿得到旧原话
  assert.equal(JSON.stringify(events), snapshot);
  assert.ok(events.some((e) => e.id === 'imp-run' && e.body === 'alpha 印象原句'));
  assert.ok(events.some((e) => e.id === 'self-run' && e.body === 'alpha 自述原句'));
  assert.ok(events.some((e) => e.id === 'ref-run' && e.body === 'alpha 拒绝原句'));
  assert.ok(revisionHistory(events).entries.some((e) => e.toId === 'r-self-run' && e.fromBody === 'alpha 自述原句'));
});
