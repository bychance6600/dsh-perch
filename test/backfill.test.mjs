// test/backfill.test.mjs —— 回填 reclassify 断言（卡 core-051）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent } from '../lib/schema.js';
import { depthOf } from '../lib/derive.js';

test('reclassify 必须带 refs（点回被重分类的原事件）', () => {
  assert.throws(
    () => validateEvent({ type: 'reclassify' }, { source: 'system' }),
    (err) => err.code === 'RECLASSIFY_NEEDS_REF',
  );
});

test('reclassify 带 refs 能写，provenance 合法', () => {
  const ev = validateEvent({ type: 'reclassify', refs: ['ev_X'], provenance: 'observed' }, { source: 'system' });
  assert.equal(ev.type, 'reclassify');
  assert.equal(ev.provenance, 'observed');
});

test('回填把推断升级为观测：depthOf 变高', () => {
  const evs = [
    { id: 'ev_a', type: 'heard', origin: 'owner', ts: '2026-12-01T00:00:00Z' },
    { id: 'ev_b', type: 'utterance', text: '我今天想跟你说一件事', ts: '2026-12-01T00:01:00Z', provenance: 'inferred' },
  ];
  const d0 = depthOf(evs);
  const backfilled = [
    ...evs,
    { id: 'ev_c', type: 'reclassify', refs: ['ev_b'], provenance: 'observed', ts: '2026-12-01T00:02:00Z' },
  ];
  const d1 = depthOf(backfilled);
  assert.ok(d1 > d0, `回填后 ${d1} 应高于回填前 ${d0}`);
});

test('回填只升级：reclassify 想降级成 inferred 不生效', () => {
  const evs = [
    { id: 'a', type: 'utterance', text: '我今天想跟你说一件事', ts: '2026-12-01T00:00:00Z', provenance: 'observed' },
  ];
  const forged = [...evs, { id: 'b', type: 'reclassify', refs: ['a'], provenance: 'inferred', ts: '2026-12-01T00:01:00Z' }];
  assert.ok(depthOf(forged) >= depthOf(evs), '降级不应生效');
});
