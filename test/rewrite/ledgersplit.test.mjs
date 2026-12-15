import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RAW_REQUIRED_FIELDS, DERIVED_REQUIRED_FIELDS, DERIVED_STORE, COST_REQUIRED_FIELDS, COST_SAVING_ORDER, TOMBSTONE_KIND,
  makeRawTurn, makeDerivedNote, applyTombstone, costEntry, savingOrder,
} from '../../src/ledgersplit.js';

const RAW_IN = { turn_id: 't1', scope_id: 'qq:1', speaker: 'her', channel: 'qq', ts: '2026-12-15T10:00:00Z', content_hash: 'abc123', content: '你好' };
const NOTE_IN = { derived_from: ['t1'], extractor_version: 'v1', confidence: 0.8, kind: 'summary', text: '摘要' };
const COST_IN = { model: 'gpt', inputTokens: 100, outputTokens: 50, cacheHitTokens: 20, cost: 0.01, purpose: 'reply' };
const clone = (v) => JSON.parse(JSON.stringify(v));
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') { for (const key of Object.keys(value)) deepFreeze(value[key]); Object.freeze(value); }
  return value;
}
function boom(base, key) {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(`${key} 炸了`); }, enumerable: true });
  return atom;
}
function revoked(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
function keysOf(value) {
  const seen = [];
  const walk = (v) => { if (v !== null && typeof v === 'object') for (const key of Object.keys(v)) { seen.push(key); walk(v[key]); } };
  walk(value);
  return seen;
}
const noScore = (value) => !keysOf(value).some((k) => ['score', 'level', 'rank', 'weight'].includes(k));

test('常量值正确且冻结；savingOrder 返回新数组、改返回值不影响常量', () => {
  assert.deepEqual(RAW_REQUIRED_FIELDS, ['turn_id', 'scope_id', 'speaker', 'channel', 'ts', 'content_hash']);
  assert.deepEqual(DERIVED_REQUIRED_FIELDS, ['derived_from', 'extractor_version', 'confidence', 'kind']);
  assert.equal(DERIVED_STORE, 'outside-ledger');
  assert.deepEqual(COST_REQUIRED_FIELDS, ['model', 'inputTokens', 'outputTokens', 'cacheHitTokens', 'cost', 'purpose']);
  assert.deepEqual(COST_SAVING_ORDER, ['cache', 'fanout-converge', 'output-limit', 'rotation']);
  assert.equal(TOMBSTONE_KIND, 'tombstone');
  for (const frozen of [RAW_REQUIRED_FIELDS, DERIVED_REQUIRED_FIELDS, COST_REQUIRED_FIELDS, COST_SAVING_ORDER]) {
    assert.equal(Object.isFrozen(frozen), true);
    assert.throws(() => { frozen.push('x'); });
  }
  const order = savingOrder();
  assert.deepEqual(order, ['cache', 'fanout-converge', 'output-limit', 'rotation']);
  assert.notEqual(order, COST_SAVING_ORDER);
  order.push('x'); order[0] = 'changed';
  assert.deepEqual(COST_SAVING_ORDER, ['cache', 'fanout-converge', 'output-limit', 'rotation']);
  assert.equal(savingOrder().length, 4);
  assert.notEqual(savingOrder(), savingOrder());
});

test('makeRawTurn：必填齐、content 缺省/空串、数字 ts、新对象、不改入参、两次一致、无 derived/score', () => {
  const input = clone(RAW_IN); const before = JSON.stringify(input);
  const out = makeRawTurn(input);
  assert.deepEqual(out, {
    ok: true,
    raw: { turn_id: 't1', scope_id: 'qq:1', speaker: 'her', channel: 'qq', ts: '2026-12-15T10:00:00Z', content_hash: 'abc123', content: '你好', tombstone: false },
    reason: null,
  });
  assert.notEqual(out.raw, input); assert.equal(JSON.stringify(input), before);
  for (const k of DERIVED_REQUIRED_FIELDS) assert.equal(k in out.raw, false);
  assert.deepEqual(Object.keys(out.raw), ['turn_id', 'scope_id', 'speaker', 'channel', 'ts', 'content_hash', 'content', 'tombstone']);
  const noContent = makeRawTurn({ ...RAW_IN, content: undefined });
  assert.equal(noContent.ok, true); assert.equal(noContent.raw.content, null);
  assert.deepEqual(makeRawTurn({ ...RAW_IN, content: null }), { ok: false, raw: null, reason: 'bad-content' });
  assert.equal(makeRawTurn({ ...RAW_IN, content: '' }).raw.content, '');
  for (const ts of [123, 0, -1, 1.5]) assert.equal(makeRawTurn({ ...RAW_IN, ts }).raw.ts, ts);
  assert.deepEqual(makeRawTurn(input), out); assert.notEqual(makeRawTurn(input).raw, out.raw);
  assert.equal(noScore(out), true);
  assert.equal(makeRawTurn(deepFreeze(clone(RAW_IN))).ok, true);
  const extra = makeRawTurn({ ...RAW_IN, derived_from: 't0', confidence: 0.5 });
  assert.equal('derived_from' in extra.raw, false); assert.equal('confidence' in extra.raw, false);
});

test('makeRawTurn：缺/空字段原因码、坏 ts/content、坏输入与 getter/撤销 Proxy 不抛', () => {
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked({})]) {
    assert.deepEqual(makeRawTurn(bad), { ok: false, raw: null, reason: 'bad-input' });
  }
  for (const [k, reason] of [
    ['turn_id', 'bad-turn_id'], ['scope_id', 'bad-scope_id'], ['speaker', 'bad-speaker'],
    ['channel', 'bad-channel'], ['content_hash', 'bad-content_hash'], ['ts', 'bad-ts'],
  ]) {
    for (const v of [undefined, null, '', '   ']) {
      const input = { ...RAW_IN };
      if (v === undefined) delete input[k]; else input[k] = v;
      assert.equal(makeRawTurn(input).reason, reason, `${k}=${String(v)}`);
    }
  }
  for (const turn_id of [1, true, {}, [], new String('t1')]) assert.equal(makeRawTurn({ ...RAW_IN, turn_id }).reason, 'bad-turn_id');
  for (const ts of [NaN, Infinity, -Infinity, {}, [], true, new String('t')]) assert.equal(makeRawTurn({ ...RAW_IN, ts }).reason, 'bad-ts');
  for (const content of [null, 1, {}, [], true, ['x'], new String('你好')]) assert.equal(makeRawTurn({ ...RAW_IN, content }).reason, 'bad-content');
  assert.equal(makeRawTurn({ ...RAW_IN, content: '   ' }).ok, true);
  for (const k of ['turn_id', 'scope_id', 'speaker', 'channel', 'content_hash', 'ts', 'content']) {
    const input = boom(RAW_IN, k);
    assert.doesNotThrow(() => makeRawTurn(input));
    assert.deepEqual(makeRawTurn(input), { ok: false, raw: null, reason: 'bad-input' });
  }
});

test('makeDerivedNote：store outside-ledger、derived_from 数组拷贝、text 缺省/null/空→null、confidence 边界、不改入参', () => {
  const input = clone(NOTE_IN); const before = JSON.stringify(input);
  const out = makeDerivedNote(input);
  assert.deepEqual(out, {
    ok: true,
    note: { derived_from: ['t1'], extractor_version: 'v1', confidence: 0.8, kind: 'summary', text: '摘要', store: 'outside-ledger', tombstone: false },
    reason: null,
  });
  assert.notEqual(out.note, input); assert.notEqual(out.note.derived_from, input.derived_from);
  assert.equal(JSON.stringify(input), before); assert.equal(noScore(out), true);
  const copied = makeDerivedNote(input);
  copied.note.derived_from.push('zzz'); assert.deepEqual(input.derived_from, ['t1']);
  assert.equal(makeDerivedNote({ ...NOTE_IN, derived_from: 't0' }).note.derived_from, 't0');
  assert.deepEqual(makeDerivedNote({ ...NOTE_IN, derived_from: ['t1', 't2'] }).note.derived_from, ['t1', 't2']);
  for (const text of [undefined, null, '']) assert.equal(makeDerivedNote({ ...NOTE_IN, text }).note.text, null);
  assert.equal(makeDerivedNote({ ...NOTE_IN, text: '   ' }).note.text, '   ');
  for (const confidence of [0, 1, 0.5]) assert.equal(makeDerivedNote({ ...NOTE_IN, confidence }).note.confidence, confidence);
  assert.deepEqual(Object.keys(out.note), ['derived_from', 'extractor_version', 'confidence', 'kind', 'text', 'store', 'tombstone']);
  assert.deepEqual(makeDerivedNote(input), out); assert.notEqual(makeDerivedNote(input).note, out.note);
  assert.equal(makeDerivedNote(deepFreeze(clone(NOTE_IN))).ok, true);
  for (const k of RAW_REQUIRED_FIELDS) assert.equal(k in out.note, false);
});

test('makeDerivedNote：坏字段原因码、稀疏数组、getter/撤销 Proxy 不抛', () => {
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked({})]) {
    assert.deepEqual(makeDerivedNote(bad), { ok: false, note: null, reason: 'bad-input' });
  }
  const sparse = new Array(2); sparse[0] = 't1';
  for (const derived_from of [undefined, null, '', '   ', [], [''], ['t1', ''], ['t1', '   '], ['t1', 1], [null], {}, 1, true, sparse]) {
    assert.equal(makeDerivedNote({ ...NOTE_IN, derived_from }).reason, 'bad-derived_from', String(derived_from));
  }
  const rvArr = revoked(['t1']);
  assert.doesNotThrow(() => makeDerivedNote({ ...NOTE_IN, derived_from: rvArr }));
  assert.deepEqual(makeDerivedNote({ ...NOTE_IN, derived_from: rvArr }), { ok: false, note: null, reason: 'bad-input' });
  const arrGetter = ['t1']; Object.defineProperty(arrGetter, 0, { get() { throw new Error('elem'); }, enumerable: true });
  assert.doesNotThrow(() => makeDerivedNote({ ...NOTE_IN, derived_from: arrGetter }));
  assert.equal(makeDerivedNote({ ...NOTE_IN, derived_from: arrGetter }).ok, false);
  for (const extractor_version of [undefined, null, '', '   ', 1, {}]) assert.equal(makeDerivedNote({ ...NOTE_IN, extractor_version }).reason, 'bad-extractor_version');
  for (const confidence of [undefined, null, 1.5, -0.1, '0.8', NaN, Infinity, -Infinity, true]) assert.equal(makeDerivedNote({ ...NOTE_IN, confidence }).reason, 'bad-confidence');
  for (const kind of [undefined, null, '', '   ', 1]) assert.equal(makeDerivedNote({ ...NOTE_IN, kind }).reason, 'bad-kind');
  for (const text of [1, {}, [], true, new String('摘要')]) assert.equal(makeDerivedNote({ ...NOTE_IN, text }).reason, 'bad-text');
  for (const k of ['derived_from', 'extractor_version', 'confidence', 'kind', 'text']) {
    const input = boom(NOTE_IN, k);
    assert.doesNotThrow(() => makeDerivedNote(input));
    assert.deepEqual(makeDerivedNote(input), { ok: false, note: null, reason: 'bad-input' });
  }
});

test('applyTombstone(raw)：content→null、tombstone true、保留其余字段、不改入参、不泄漏 __proto__', () => {
  const raw = makeRawTurn(clone(RAW_IN)).raw; const before = clone(raw);
  const out = applyTombstone(raw);
  assert.equal(out.ok, true); assert.equal(out.reason, null);
  assert.deepEqual(out.record, { ...before, content: null, tombstone: true });
  assert.notEqual(out.record, raw); assert.deepEqual(raw, before);
  assert.equal(out.record.content_hash, 'abc123'); assert.equal(out.record.ts, RAW_IN.ts); assert.equal(out.record.turn_id, 't1');
  assert.equal(out.record.tombstone, true); assert.equal(noScore(out), true);
  const again = applyTombstone(raw); assert.deepEqual(again, out); assert.notEqual(again.record, out.record);
  const extra = applyTombstone({ ...raw, extra: 'keep' }).record;
  assert.equal(extra.extra, 'keep'); assert.equal(extra.content, null);
  assert.equal(applyTombstone(deepFreeze(clone(raw))).ok, true);
  assert.equal(applyTombstone({ turn_id: 't1', content: 'x' }).record.content, null);
  assert.equal(applyTombstone(makeRawTurn({ ...RAW_IN, content: undefined }).raw).record.content, null);
  const polluted = JSON.parse('{"turn_id":"t1","content":"x","__proto__":{"polluted":true}}');
  const clean = applyTombstone(polluted).record;
  assert.equal(Object.getPrototypeOf(clean), Object.prototype); assert.equal(({}).polluted, undefined);
});

test('applyTombstone(derived)：text→null、保留 derived 字段与 store、不改入参', () => {
  for (const input of [
    { derived_from: 't1', extractor_version: 'v1', confidence: 0.8, kind: 'summary', text: '摘要', store: 'outside-ledger', tombstone: false },
    { derived_from: ['t1', 't2'], extractor_version: 'v1', confidence: 0.5, kind: 'k', text: 'x' },
    { store: 'outside-ledger', turn_id: 't9', text: 'x' },
  ]) {
    const before = clone(input); const out = applyTombstone(input);
    assert.equal(out.ok, true); assert.equal(out.reason, null);
    assert.deepEqual(out.record, { ...before, text: null, tombstone: true });
    assert.notEqual(out.record, input); assert.deepEqual(input, before);
  }
  const note = makeDerivedNote(clone(NOTE_IN)).note; const before = clone(note);
  const out = applyTombstone(note);
  assert.equal(out.record.text, null); assert.equal(out.record.tombstone, true);
  assert.deepEqual(out.record.derived_from, ['t1']); assert.equal(out.record.extractor_version, 'v1');
  assert.equal(out.record.confidence, 0.8); assert.equal(out.record.kind, 'summary'); assert.equal(out.record.store, 'outside-ledger');
  assert.deepEqual(note, before);
  assert.equal(applyTombstone(deepFreeze(clone(note))).ok, true);
  assert.equal(noScore(out), true);
  assert.deepEqual(applyTombstone(note), out); assert.notEqual(applyTombstone(note).record, out.record);
});

test('applyTombstone：无法识别/坏输入/getter/撤销 Proxy 不抛', () => {
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked({})]) {
    assert.deepEqual(applyTombstone(bad), { ok: false, record: null, reason: 'bad-input' });
  }
  for (const r of [{}, { foo: 1 }, { content: 'x' }]) {
    assert.deepEqual(applyTombstone(r), { ok: false, record: null, reason: 'bad-record' });
  }
  const ex = { derived_from: undefined, turn_id: 't1', text: 'summary', content: 'raw' };
  assert.deepEqual(applyTombstone(ex), { ok: true, record: { ...ex, text: null, tombstone: true }, reason: null });
  assert.equal(applyTombstone(ex).record.content, 'raw');
  assert.deepEqual(applyTombstone({ derived_from: undefined }), { ok: true, record: { derived_from: undefined, text: null, tombstone: true }, reason: null });
  assert.deepEqual(applyTombstone({ turn_id: '' }), { ok: true, record: { turn_id: '', content: null, tombstone: true }, reason: null });
  assert.equal(applyTombstone({ turn_id: 1 }).ok, true);
  assert.equal(applyTombstone({ turn_id: undefined, text: 'x' }).record.content, null);
  const raw = makeRawTurn(clone(RAW_IN)).raw;
  for (const k of ['turn_id', 'content', 'store', 'derived_from', 'text']) {
    const rec = boom(raw, k);
    assert.doesNotThrow(() => applyTombstone(rec));
    assert.deepEqual(applyTombstone(rec), { ok: false, record: null, reason: 'bad-input' });
  }
  const note = makeDerivedNote(clone(NOTE_IN)).note;
  for (const k of ['derived_from', 'extractor_version', 'confidence', 'kind', 'text', 'store']) {
    const rec = boom(note, k);
    assert.doesNotThrow(() => applyTombstone(rec));
    assert.deepEqual(applyTombstone(rec), { ok: false, record: null, reason: 'bad-input' });
  }
});

test('costEntry：字段齐、边界值、新对象、不改入参、两次一致、无 score', () => {
  const input = clone(COST_IN); const before = JSON.stringify(input);
  const out = costEntry(input);
  assert.deepEqual(out, {
    ok: true,
    entry: { kind: 'cost', model: 'gpt', inputTokens: 100, outputTokens: 50, cacheHitTokens: 20, cost: 0.01, purpose: 'reply' },
    reason: null,
  });
  assert.notEqual(out.entry, input); assert.equal(JSON.stringify(input), before);
  assert.deepEqual(Object.keys(out.entry), ['kind', 'model', 'inputTokens', 'outputTokens', 'cacheHitTokens', 'cost', 'purpose']);
  const zero = costEntry({ model: 'm', inputTokens: 0, outputTokens: 0, cacheHitTokens: 0, cost: 0, purpose: 'p' });
  assert.equal(zero.ok, true);
  assert.equal(costEntry({ ...COST_IN, cost: 1 }).ok, true);
  assert.deepEqual(costEntry(input), out); assert.notEqual(costEntry(input).entry, out.entry);
  assert.equal(costEntry(deepFreeze(clone(COST_IN))).ok, true);
  assert.equal(noScore(out), true);
});

test('costEntry：坏字段原因码、getter/撤销 Proxy 不抛', () => {
  for (const bad of [null, undefined, 'x', 1, true, [], () => {}, new Date(), revoked({})]) {
    assert.deepEqual(costEntry(bad), { ok: false, entry: null, reason: 'bad-input' });
  }
  for (const model of [undefined, null, '', '   ', 1, {}]) assert.equal(costEntry({ ...COST_IN, model }).reason, 'bad-model');
  for (const field of ['inputTokens', 'outputTokens', 'cacheHitTokens']) {
    for (const v of [-1, -5, 0.5, '100', null, undefined, NaN, Infinity, -Infinity, true]) {
      assert.equal(costEntry({ ...COST_IN, [field]: v }).reason, 'bad-tokens', `${field}=${String(v)}`);
    }
  }
  for (const cost of [undefined, null, -0.01, -1, '0.01', NaN, Infinity, -Infinity, true]) assert.equal(costEntry({ ...COST_IN, cost }).reason, 'bad-cost');
  for (const purpose of [undefined, null, '', '   ', 1, []]) assert.equal(costEntry({ ...COST_IN, purpose }).reason, 'bad-purpose');
  for (const k of COST_REQUIRED_FIELDS) {
    const input = boom(COST_IN, k);
    assert.doesNotThrow(() => costEntry(input));
    assert.deepEqual(costEntry(input), { ok: false, entry: null, reason: 'bad-input' });
  }
});

test('总扫：坏输入全函数不抛、结果形状稳定、返回对象互不共享', () => {
  const bads = [null, undefined, 'x', 1, true, [], () => {}, Symbol('s'), new Date(), revoked({}), revoked([])];
  for (const bad of bads) {
    assert.doesNotThrow(() => makeRawTurn(bad));
    assert.doesNotThrow(() => makeDerivedNote(bad));
    assert.doesNotThrow(() => applyTombstone(bad));
    assert.doesNotThrow(() => costEntry(bad));
    assert.equal(makeRawTurn(bad).ok, false); assert.equal(makeDerivedNote(bad).ok, false);
    assert.equal(applyTombstone(bad).ok, false); assert.equal(costEntry(bad).ok, false);
  }
  assert.deepEqual(keysOf([makeRawTurn(RAW_IN), makeDerivedNote(NOTE_IN), applyTombstone(makeRawTurn(RAW_IN).raw), costEntry(COST_IN)]).filter((k) => ['score', 'level', 'rank', 'weight'].includes(k)), []);
  const a = makeRawTurn(RAW_IN), b = makeRawTurn(RAW_IN);
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.raw, b.raw);
});
