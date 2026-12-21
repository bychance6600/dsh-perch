// test/behavior.test.mjs —— 写入端行为识别 + derive 读字段（卡 core-051）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent } from '../lib/schema.js';
import { depthOf } from '../lib/derive.js';

test('behavior 只收系统侧，且只收已知键', () => {
  const sys = validateEvent({ type: 'utterance', text: 'x', behavior: { promise: true, bogus: 1 } }, { source: 'system' });
  assert.deepEqual(sys.behavior, { promise: true });
  const tool = validateEvent({ type: 'utterance', text: 'x', behavior: { promise: true } }, { source: 'tool' });
  assert.equal(tool.behavior, undefined);
  const none = validateEvent({ type: 'utterance', text: 'x' }, { source: 'system' });
  assert.equal(none.behavior, undefined);
});

test('derive 读 behavior.promise，不靠正则：同样文本，有 behavior 与没有结果不同', () => {
  const base = [{ id: 'a', type: 'heard', origin: 'owner', ts: '2026-12-01T00:00:00Z' }];
  const withBehavior = [...base, { id: 'b', type: 'utterance', text: '好', ts: '2026-12-01T00:01:00Z', behavior: { promise: true } }];
  const withoutBehavior = [...base, { id: 'b', type: 'utterance', text: '好', ts: '2026-12-01T00:01:00Z' }];
  assert.ok(depthOf(withBehavior) > depthOf(withoutBehavior), '有 behavior.promise 应更高');
});
