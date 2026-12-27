import test from 'node:test';
import assert from 'node:assert/strict';
import { presentGrowth } from '../../src/l2wirepresent.js';

const TS = '2026-12-14T10:00:00+08:00';
function ev(seq, id, type, over = {}) {
  return { id, seq, ts: TS, type, body: `${type} ${id}`, source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, refs: [], tags: [], ...over };
}

test('presentGrowth：消费 judgment 落盘的 evidence/counterevidence/uncertainty，并标出 revise verdict（A1/A2 真实读取路径）', () => {
  const evidence = ev(1, 'e1', 'utterance', { source: { kind: 'owner', person_id: 'o1' }, body: '他说咖啡提神' });
  const counter = ev(2, 'c1', 'utterance', { source: { kind: 'owner', person_id: 'o1' }, body: '她说咖啡伤胃' });
  const j = ev(3, 'j1', 'judgment', { tags: ['stance:adopt', 'uncertainty:有点'], evidence_refs: ['e1'], counterevidence_refs: ['c1'], body: '我喜欢咖啡' });
  const a = ev(4, 'a1', 'action-observed', { refs: ['j1'], body: '我天天喝' });
  const r = ev(5, 'r1', 'revise', { refs: ['j1'], tags: ['refined'], body: '其实我更喜欢茶' });
  // 关掉复盘卡：这里单独验 presentGrowth 的证据/修订呈现；默认 day 模式下本轮会先让位给复盘卡。
  const text = presentGrowth([evidence, counter, j, a, r], { settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(text.startsWith('## 我的成长轨迹\n'));
  assert.ok(text.includes('依据：「他说咖啡提神」'));
  assert.ok(text.includes('反证：「她说咖啡伤胃」'));
  assert.ok(text.includes('不确定：有点'));
  assert.ok(text.includes('改过：「其实我更喜欢茶」（修正）'));
});

test('presentGrowth：旧式修订（无 verdict）如实标旧式，不编结论；无证据不额外输出', () => {
  const j = ev(1, 'j1', 'judgment', { tags: ['stance:adopt'], body: '我喜欢安静' });
  const r = ev(2, 'r1', 'revision', { refs: ['j1'], body: '其实我话不少' });
  const text = presentGrowth([j, r], { settings: { day: { growthReviewMode: 'off' } } });
  assert.ok(text.includes('改过：「其实我话不少」（旧式修订）'));
  assert.equal(text.includes('依据：'), false);
  assert.equal(text.includes('不确定：'), false);
});
