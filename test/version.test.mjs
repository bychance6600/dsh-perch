// test/version.test.mjs —— 版本化框架断言（卡 core-050）
// 守住：版本常量存在、schema 重新导出一致、事件带 v、派生带 deriveVersion。
// 回退版本机制（删 lib/version.js 或去 deriveVersion）→ 这组会红。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_SCHEMA_VERSION, DERIVE_VERSION } from '../lib/version.js';
import { validateEvent, EVENT_SCHEMA_VERSION as SCHEMA_V } from '../lib/schema.js';
import { deriveSelf } from '../lib/derive.js';

test('版本常量是正整数', () => {
  assert.ok(Number.isInteger(EVENT_SCHEMA_VERSION) && EVENT_SCHEMA_VERSION >= 1);
  assert.ok(Number.isInteger(DERIVE_VERSION) && DERIVE_VERSION >= 1);
});

test('schema 重新导出的 EVENT_SCHEMA_VERSION 与 version.js 一致', () => {
  assert.equal(SCHEMA_V, EVENT_SCHEMA_VERSION);
});

test('事件带 v = EVENT_SCHEMA_VERSION', () => {
  const ev = validateEvent({ type: 'meta', text: 'x' }, { source: 'system' });
  assert.equal(ev.v, EVENT_SCHEMA_VERSION);
});

test('deriveSelf 产出带 deriveVersion = DERIVE_VERSION', () => {
  const model = deriveSelf([], { now: Date.now() });
  assert.equal(model.deriveVersion, DERIVE_VERSION);
});
