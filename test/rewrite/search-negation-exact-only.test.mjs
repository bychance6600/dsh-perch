import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../../src/search.js';

const ev = (id, ts, body) => ({ id, ts, type: 'utterance', body, tags: [], refs: [] });

test('core-286：否定回查只让整句原文引用接管，命中否定段的非原文文档不借 exactTop 漏出', () => {
  const events = [
    ev('e1', '2026-12-14T02:00:00.000Z', '今天又想起：你不是助手。'),
    ev('e2', '2026-12-14T02:01:00.000Z', '助手今天很忙'),
    ev('e3', '2026-12-14T02:02:00.000Z', '你不是助手。'),
  ];
  const out = search(events, '你不是助手', { limit: 10 });
  const ids = out.results.map((x) => x.id);
  assert.ok(ids.includes('e1'), '原文引用应命中');
  assert.ok(ids.includes('e3'), '另一条原文引用同样应命中');
  assert.ok(!ids.includes('e2'), '只含否定段的非原文文档不得漏出');
  assert.equal(out.abstained, false);
  assert.deepEqual(out.layersUsed, ['L0']);
});

test('core-286：只有普通含否定词文档时仍保持原有否定过滤/弃答（不回查泄漏）', () => {
  const events = [ev('e2', '2026-12-14T02:01:00.000Z', '助手今天很忙')];
  const out = search(events, '你不是助手', { limit: 10 });
  assert.ok(!out.results.some((x) => x.id === 'e2'));
});
