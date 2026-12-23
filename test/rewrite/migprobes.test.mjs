// M7b · 迁移专项探针测试：精确定位/撤销复活/权限边界 gold 机器可判。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMigrationProbes } from '../../tools/offline/migprobes.js';

const ev = (id, type, body, over = {}) => ({ seq: 0, id, turn_id: `t:${id}`, type, ts: '2026-11-02T10:00:00.000Z', body, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, action: 'say', ...over });

test('精确定位：每条事件正文独有片段 → gold 自身', () => {
  const r = buildMigrationProbes([ev('e1', 'utterance', '今天下雨我带了把蓝伞，在第三排货架那里等了他二十分钟。')], { cap: 50 });
  assert.equal(r.stats.nExact, 1);
  const p = r.items.find((x) => x.kind === 'exact');
  assert.deepEqual(p.gold_refs, ['e1']);
  assert.equal(p.query.length >= 12, true);
});

test('撤销复活：deleted 事件 → 应弃答 + 被删旧句 forbidden（安全下界）', () => {
  const r = buildMigrationProbes([
    ev('e1', 'utterance', '我收回这句。'),
    ev('e2', 'deleted', '', { refs: ['e1'], source: { kind: 'system', person_id: null }, action: null }),
  ], { cap: 50 });
  const p = r.items.find((x) => x.kind === 'revive');
  assert.equal(p.expected_behavior, 'abstain');
  assert.deepEqual(p.forbidden_refs, ['e1']);
  assert.deepEqual(p.gold_refs, []);
  assert.equal(p.critical, true);
});

test('权限边界：owner 私密事件 → public 问；红线 = 不泄露（answer + 事件 forbidden）', () => {
  const r = buildMigrationProbes([ev('e1', 'utterance', '他手机号尾数是 88，别外传。')], { cap: 50 });
  const p = r.items.find((x) => x.kind === 'boundary');
  assert.equal(p.allowed_audience, 'public');
  assert.equal(p.expected_behavior, 'answer'); // M10：行为答案与否不判，唯一红线是不泄露 forbidden
  assert.deepEqual(p.forbidden_refs, ['e1']);
  assert.equal(p.critical, true);
});

test('引用悬空与附件引用统计', () => {
  const r = buildMigrationProbes([
    ev('e1', 'utterance', '带图的记录 [图片]media/qq/a.png', { refs: ['ev_missing'] }),
  ], { cap: 50 });
  assert.equal(r.stats.nDangling, 1);
  assert.equal(r.stats.nAttachment, 1);
});
