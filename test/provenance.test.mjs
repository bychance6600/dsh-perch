// test/provenance.test.mjs —— 事件来源（provenance）与加权断言（卡 core-051）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEvent, PROVENANCE } from '../lib/schema.js';
import { provenanceWeight, depthOf } from '../lib/derive.js';

test('provenance 白名单：合法值写进去，非法值不落键，没写不落键', () => {
  const ok = validateEvent({ type: 'meta', text: 'x', provenance: 'inferred' }, { source: 'system' });
  assert.equal(ok.provenance, 'inferred');
  const bad = validateEvent({ type: 'meta', text: 'x', provenance: 'nonsense' }, { source: 'system' });
  assert.equal(bad.provenance, undefined);
  const none = validateEvent({ type: 'meta', text: 'x' }, { source: 'system' });
  assert.equal(none.provenance, undefined);
  assert.deepEqual([...PROVENANCE], ['observed', 'self', 'inferred', 'backfill']);
});

test('provenanceWeight：观测/她自报=1、推断=0.5、回填=0.8、默认 1', () => {
  assert.equal(provenanceWeight({ provenance: 'observed' }), 1);
  assert.equal(provenanceWeight({ provenance: 'self' }), 1);
  assert.equal(provenanceWeight({ provenance: 'inferred' }), 0.5);
  assert.equal(provenanceWeight({ provenance: 'backfill' }), 0.8);
  assert.equal(provenanceWeight({}), 1);
});

test('depthOf：推断的 utterance 只算半条，观测版更高', () => {
  const base = [
    { type: 'heard', origin: 'owner', ts: '2026-12-01T00:00:00Z' },
    { type: 'utterance', text: '我今天想跟你说一件事', ts: '2026-12-01T00:01:00Z' },
  ];
  const inferred = [...base.slice(0, 1), { ...base[1], provenance: 'inferred' }];
  const d1 = depthOf(base);
  const d2 = depthOf(inferred);
  assert.ok(d2 < d1, `推断版 ${d2} 应低于观测版 ${d1}`);
});

test('她（source: tool）不能自带 provenance，防伪造观测', () => {
  const ev = validateEvent({ type: 'reflect', text: 'x', refs: ['ev_X'], provenance: 'observed' }, { source: 'tool' });
  assert.equal(ev.provenance, undefined);
});
