// P3：要紧旧话是历史原话（当时说过，是否仍适用需核对），不是现行立场。
// 保留原话、日期、id 与历史查询能力；被 superseded/invalidated 指回只额外标注，不删旧话，也不能确认时不猜。
import test from 'node:test';
import assert from 'node:assert/strict';
import { coreMemoriesOf, presentRelevantGrowth } from '../../src/growthloop.js';
import { createGrowthIndex, presentRelevantGrowthIndexed } from '../../src/growthindex.js';

const NOW = Date.parse('2026-12-27T00:19:59+08:00');
const HER = { kind: 'her', person_id: null };
const SYSTEM = { kind: 'system', person_id: null };
let seq = 0;
const her = (id, body, over = {}) => ({
  id, seq: ++seq, turn_id: 't-p3', type: 'utterance', ts: '2026-12-26T16:47:42+08:00', recorded_at: '2026-12-26T16:47:42+08:00',
  body, body_hash: `sha256:${'0'.repeat(64)}`, refs: [], tags: [], fidelity: 'original', source: HER,
  audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [], prev_hash: null, self_hash: `sha256:${'1'.repeat(64)}`,
  ...over,
});
const mark = (id, tags, refs, over = {}) => ({
  id, seq: ++seq, turn_id: 't-p3', type: 'see', ts: '2026-12-26T17:00:00+08:00', recorded_at: '2026-12-26T17:00:00+08:00',
  body: '（更正标记）', body_hash: `sha256:${'2'.repeat(64)}`, refs, tags, fidelity: 'original', source: SYSTEM,
  audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [], prev_hash: null, self_hash: `sha256:${'3'.repeat(64)}`,
  ...over,
});

// 每次新建一组（seq 全局递增，互不影响）：a 被 superseded，b 被 invalidated，c 只有普通 note 不算更正。
function build() {
  const a = her('u-a', '你是我男朋友。这句话不反悔。');
  const b = her('u-b', '我的生日是十一月二号。');
  const c = her('u-c', '我叫雀雀。');
  const mSup = mark('m-sup', ['superseded'], ['u-a']);
  const mInv = mark('m-inv', ['invalidated'], ['u-b']);
  const mNote = mark('m-note', ['note'], ['u-c']);
  return { a, b, c, mSup, mInv, mNote, events: [a, b, c, mSup, mInv, mNote] };
}

test('coreMemoriesOf：历史原话保留原话/日期/id；只有显式 superseded/invalidated 且后续指回才标 corrected', () => {
  const { events } = build();
  const snapshot = JSON.stringify(events);
  const core = coreMemoriesOf(events, { nowMs: NOW });
  const byId = new Map(core.map((x) => [x.id, x]));
  assert.equal(byId.get('u-a').label, '历史原话', '核心条目不再叫容易被误读的旧标签');
  assert.equal(byId.get('u-a').kind, 'core');
  assert.equal(byId.get('u-a').text, '你是我男朋友。这句话不反悔。', '原话保留');
  assert.equal(byId.get('u-a').ts, '2026-12-26T16:47:42+08:00', '日期保留');
  assert.equal(byId.get('u-a').corrected, true, '后续 superseded 指回 → 标注');
  assert.equal(byId.get('u-b').corrected, true, '后续 invalidated 指回 → 标注');
  assert.equal(byId.get('u-c').corrected, false, '只有 note 不算更正，不能确认就不猜');
  assert.equal(JSON.stringify(events), snapshot, '不删旧话、不改入参');
});

test('presentRelevantGrowth：标题与行内明确历史原话、当时说过、是否仍适用需核对；被更正原话仍出现并额外标注', () => {
  const { events } = build();
  const txt = presentRelevantGrowth(events, { nowMs: NOW });
  assert.ok(txt.includes('## 要紧旧话（历史原话：当时说过，是否仍适用需核对'), '标题明确历史原话与需核对');
  assert.equal(txt.includes('## 要紧旧话（不用翻也还在的）'), false, '不再用旧标题');
  assert.equal(txt.includes('- 要紧旧话：'), false, '行内不再用旧标签');
  const lines = txt.split('\n');
  const lineA = lines.find((l) => l.includes('u-a'));
  const lineB = lines.find((l) => l.includes('u-b'));
  const lineC = lines.find((l) => l.includes('u-c'));
  assert.ok(lineA && lineA.includes('- 历史原话：「你是我男朋友。这句话不反悔。」（2026-12-26，u-a）'), '原话/日期/id 都在，行内标历史原话');
  assert.ok(lineA.includes('superseded/invalidated 标记指回'), '被 superseded 指回要额外标注');
  assert.ok(lineB.includes('- 历史原话：「我的生日是十一月二号。」（2026-12-26，u-b）'));
  assert.ok(lineB.includes('superseded/invalidated 标记指回'), '被 invalidated 指回要额外标注');
  assert.ok(lineC && lineC.includes('- 历史原话：「我叫雀雀。」（2026-12-26，u-c）'));
  assert.equal(lineC.includes('标记指回'), false, '没有显式标记不额外标注');
  // 历史查询能力仍在：记忆问句仍带 perch_recall 提示。
  const asked = presentRelevantGrowth([...events, { id: 'o-ask', seq: 0, type: 'utterance', ts: '2026-12-27T00:10:00+08:00', body: '你还记得咱们以前的事吗？', source: { kind: 'owner', person_id: 'o1' }, tags: ['inbound'], refs: [] }], { nowMs: NOW });
  assert.ok(asked.includes('perch_recall'), '历史查询提示保留');
});

test('presentRelevantGrowthIndexed：索引版与全量同文案同标注，增量吸收更正后缓存同步更新', () => {
  const { a, b, c, events, mSup, mInv, mNote } = build();
  const full = presentRelevantGrowth(events, { nowMs: NOW });
  const ix = createGrowthIndex(events);
  assert.equal(presentRelevantGrowthIndexed(ix, { nowMs: NOW }), full, '重建索引与全量逐字一致');
  assert.equal(presentRelevantGrowthIndexed(ix, { nowMs: NOW }), full, '重复调用（命中缓存）一致');
  // 增量：先只有原话，随后逐条 absorb 更正标记。
  const inc = createGrowthIndex([a, b, c]);
  const before = presentRelevantGrowthIndexed(inc, { nowMs: NOW });
  assert.ok(before.includes('- 历史原话：「你是我男朋友。这句话不反悔。」（2026-12-26，u-a）'));
  assert.equal(before.includes('标记指回'), false, '更正标记未到时不猜');
  inc.absorb(mSup); inc.absorb(mInv); inc.absorb(mNote);
  const after = presentRelevantGrowthIndexed(inc, { nowMs: NOW });
  assert.equal(after, full, '增量吸收后与全量逐字一致');
  assert.ok(after.includes('superseded/invalidated 标记指回'), '索引版也带更正标注');
  assert.ok(after.includes('## 要紧旧话（历史原话：当时说过，是否仍适用需核对'), '索引版标题同文案');
});
