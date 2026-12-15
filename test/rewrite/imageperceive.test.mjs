import test from 'node:test';
import assert from 'node:assert/strict';
import { contentHash } from '../../src/materialunit.js';
import { IMAGE_PER_INJECTION as INJECT_IMAGE } from '../../src/injectbudget.js';
import {
  SCALE_PARAMS, OCR_TEXT_DENSITY_THRESHOLD, OCR_KINDS, RETENTION_CLASSES, DEFAULT_TTL_HOURS,
  STRIP_META_KEYS, IMAGE_PER_INJECTION, routeOcr, makeImagePerception, retentionClass, shouldEvict, stripImageMeta,
} from '../../src/imageperceive.js';

function deepFreeze(v) { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) deepFreeze(v[k]); Object.freeze(v); } return v; }
function revoked(target = {}) { const r = Proxy.revocable(target, {}); r.revoke(); return r.proxy; }
const protoThrow = new Proxy({}, { getPrototypeOf() { throw new Error('boom'); } });
const getThrow = (target = {}) => new Proxy(target, { get() { throw new Error('boom'); } });
const getterThrow = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error('boom'); } });
function badInputs() {
  const o = { mediaRef: 'img:1', description: 'x', source_trust: 'owner', visibility: 'owner', perceivedAt: '2026-12-15T10:00:00Z', channel: 'qq' };
  return [null, undefined, 'x', 7, true, [], [o], () => {}, new Date(), revoked(), protoThrow, getThrow(o), [, 'x']];
}
const full = (extra = {}) => ({
  mediaRef: 'img:1', description: '一只猫在沙发上', ocrText: '喂猫了', ocrEngineVersion: 'ocr-1',
  ocrRange: { start: 0, end: 4 }, lowConfidenceRegions: [{ x: 1, y: 2, w: 3, h: 4 }], occludedRegions: [],
  scale: { crop: { x: 0, y: 0, w: 10, h: 10 } }, source_trust: 'owner', visibility: 'owner',
  perceivedAt: '2026-12-15T10:00:00Z', channel: 'qq', ...extra,
});
const minimal = (extra = {}) => ({
  mediaRef: 'img:2', description: '一只猫在沙发上', source_trust: 'owner', visibility: 'public',
  perceivedAt: '2026-12-15T10:00:00Z', channel: 'web', ...extra,
});
const okKeys = ['material', 'ok', 'record'];
const recordKeys = Object.keys(makeImagePerception(full()).record).sort();
const badOcr = { useOcr: false, crossCheck: false, reason: 'bad-input' };
const lowOcr = { useOcr: false, crossCheck: false, reason: 'low-text-density' };
const highOcr = { useOcr: true, crossCheck: true, reason: 'high-text-density' };
const kindOcr = { useOcr: true, crossCheck: true, reason: 'image-kind-text' };

test('常量：冻结枚举与数值、IMAGE_PER_INJECTION 与 injectbudget 同源', () => {
  assert.deepEqual(SCALE_PARAMS, { maxSide: 768, version: 1 });
  assert.equal(Object.isFrozen(SCALE_PARAMS), true);
  assert.equal(OCR_TEXT_DENSITY_THRESHOLD, 0.35);
  assert.equal(DEFAULT_TTL_HOURS, 72);
  assert.equal(IMAGE_PER_INJECTION, 1); assert.equal(IMAGE_PER_INJECTION, INJECT_IMAGE);
  for (const [c, list] of [[OCR_KINDS, ['screenshot', 'chat', 'doc']], [RETENTION_CLASSES, ['pin', 'long', 'lru']],
    [STRIP_META_KEYS, ['gps', 'GPS', 'exif', 'EXIF', 'location', 'latitude', 'longitude']]]) {
    assert.deepEqual([...c], list); assert.equal(Object.isFrozen(c), true);
  }
});

test('routeOcr：高密度/文档类、阈值边界、低密度', () => {
  assert.deepEqual(routeOcr({ textDensity: 0.5, kind: 'photo' }), highOcr);
  assert.deepEqual(routeOcr({ textDensity: 0.2, kind: 'photo' }), lowOcr);
  assert.deepEqual(routeOcr({ textDensity: 0.1, kind: 'chat' }), kindOcr);
  for (const kind of OCR_KINDS) assert.deepEqual(routeOcr({ textDensity: 0, kind }), kindOcr);
  assert.deepEqual(routeOcr({ textDensity: 0.35, kind: 'photo' }), highOcr);
  assert.deepEqual(routeOcr({ textDensity: 0.3499, kind: 'photo' }), lowOcr);
  assert.deepEqual(routeOcr({ textDensity: 1 }), highOcr);
  for (const textDensity of [NaN, Infinity, -Infinity, '0.9', null, undefined, true, {}, []]) {
    assert.deepEqual(routeOcr({ textDensity, kind: 'photo' }), lowOcr);
  }
  for (const kind of ['CHAT', 'video', 'photo', '', null, 1]) assert.deepEqual(routeOcr({ textDensity: 'x', kind }), lowOcr);
  assert.deepEqual(routeOcr({}), lowOcr);
});

test('routeOcr：坏输入不抛 → bad-input；深冻结不改不抛；两次一致；无 score', () => {
  for (const bad of [...badInputs(), getterThrow('kind'), getterThrow('textDensity')]) {
    assert.doesNotThrow(() => routeOcr(bad));
    assert.deepEqual(routeOcr(bad), badOcr);
  }
  const input = deepFreeze({ textDensity: 0.5, kind: 'photo' });
  const snap = JSON.stringify(input);
  const a = routeOcr(input), b = routeOcr(input);
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.equal(JSON.stringify(input), snap); assert.equal('score' in a, false);
  assert.deepEqual(routeOcr(Object.assign(Object.create(null), { kind: 'doc' })), kindOcr);
});

test('makeImagePerception：完整记录字段齐、默认 user_injected/transcript、素材字段正确', () => {
  const r = makeImagePerception(full());
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), okKeys);
  assert.deepEqual(Object.keys(r.record).sort(), recordKeys);
  assert.deepEqual(r.record, {
    mediaRef: 'img:1', description: '一只猫在沙发上', ocrText: '喂猫了', ocrEngineVersion: 'ocr-1',
    ocrRange: { start: 0, end: 4 }, lowConfidenceRegions: [{ x: 1, y: 2, w: 3, h: 4 }], occludedRegions: [],
    scale: { maxSide: 768, version: 1, crop: { x: 0, y: 0, w: 10, h: 10 } }, perceivedAs: 'user_injected',
  });
  const m = r.material;
  assert.equal(m.kind, 'image'); assert.equal(m.fidelity, 'transcript'); assert.equal(m.perceivedAs, 'user_injected');
  assert.equal(m.body, '一只猫在沙发上'); assert.equal(m.text, '喂猫了'); assert.equal(m.mediaRef, 'img:1');
  assert.equal(m.source_trust, 'owner'); assert.equal(m.visibility, 'owner');
  assert.equal(m.perceivedAt, '2026-12-15T10:00:00Z'); assert.equal(m.channel, 'qq');
  assert.equal(m.publishedAt, null); assert.equal(m.originUrl, null); assert.equal(m.id, null); assert.equal(m.looked, null);
  assert.equal(m.contentHash, contentHash('一只猫在沙发上'));
  for (const k of ['source_trust', 'visibility', 'channel', 'extra']) assert.equal(k in r.record, false);
  for (const obj of [r, r.record, r.material]) assert.equal('score' in obj, false);
});

test('makeImagePerception：缺省与可选字段规范化、独立拷贝、不改入参', () => {
  const r = makeImagePerception(minimal());
  assert.equal(r.ok, true);
  assert.equal(r.record.ocrText, null); assert.equal(r.record.ocrEngineVersion, null); assert.equal(r.record.ocrRange, null);
  assert.deepEqual(r.record.lowConfidenceRegions, []); assert.deepEqual(r.record.occludedRegions, []);
  assert.deepEqual(r.record.scale, { maxSide: 768, version: 1, crop: null });
  assert.equal(r.record.perceivedAs, 'user_injected');
  assert.equal(r.material.fidelity, 'transcript'); assert.equal(r.material.text, null);
  assert.equal(r.material.perceivedAs, 'user_injected');
  const direct = makeImagePerception(minimal({ perceivedAs: 'direct' }));
  assert.equal(direct.record.perceivedAs, 'direct'); assert.equal(direct.material.perceivedAs, 'direct');
  for (const fidelity of ['original', 'transcript', 'summary', 'inference']) {
    assert.equal(makeImagePerception(minimal({ fidelity })).material.fidelity, fidelity);
  }
  for (const bad of [123, {}, [], undefined]) {
    const out = makeImagePerception(minimal({ ocrText: bad, ocrEngineVersion: bad }));
    assert.equal(out.record.ocrText, null); assert.equal(out.record.ocrEngineVersion, null);
  }
  const empty = makeImagePerception(minimal({ ocrText: '', ocrEngineVersion: '' }));
  assert.equal(empty.record.ocrText, ''); assert.equal(empty.record.ocrEngineVersion, '');
  assert.equal(empty.material.text, null);
  for (const bad of [[], 'x', 123, undefined, null]) {
    const out = makeImagePerception(minimal({ ocrRange: bad, lowConfidenceRegions: bad, occludedRegions: bad }));
    assert.equal(out.record.ocrRange, null);
    assert.deepEqual(out.record.lowConfidenceRegions, []); assert.deepEqual(out.record.occludedRegions, []);
  }
  const input = full({
    lowConfidenceRegions: [{ x: 1 }, 'a', null, [], new Date(), { y: 2 }, undefined],
    occludedRegions: [, { z: 3 }, , { q: 4 }],
    scale: { maxSide: 1024, crop: { x: 1, y: 2, w: 3, h: 4 } },
    publishedAt: '2025-01-02T03:04:05Z', originUrl: 'HTTPS://Example.COM:443/a/b/?utm_source=x&b=2&a=1#frag', id: 'img-id-1',
  });
  const snap = JSON.stringify(input);
  const out = makeImagePerception(input);
  assert.equal(out.ok, true);
  assert.deepEqual(out.record.lowConfidenceRegions, [{ x: 1 }, { y: 2 }]);
  assert.deepEqual(out.record.occludedRegions, [{ z: 3 }, { q: 4 }]);
  assert.deepEqual(out.record.scale, { maxSide: 1024, version: 1, crop: { x: 1, y: 2, w: 3, h: 4 } });
  assert.notEqual(out.record.ocrRange, input.ocrRange); assert.notEqual(out.record.lowConfidenceRegions[0], input.lowConfidenceRegions[0]);
  assert.notEqual(out.record.scale, input.scale); assert.notEqual(out.record.scale.crop, input.scale.crop);
  assert.equal(out.material.publishedAt, '2025-01-02T03:04:05Z');
  assert.equal(out.material.originUrl, 'https://example.com/a/b?a=1&b=2');
  assert.equal(out.material.id, 'img-id-1');
  assert.equal(JSON.stringify(input), snap);
  for (const maxSide of [0, -1, 1.5, NaN, Infinity, '1024', null, true]) {
    assert.equal(makeImagePerception(minimal({ scale: { maxSide } })).record.scale.maxSide, 768);
  }
  assert.deepEqual(makeImagePerception(minimal({ scale: { maxSide: 1, version: 9 } })).record.scale, { maxSide: 1, version: 1, crop: null });
  assert.equal(makeImagePerception(minimal({ scale: { crop: [] } })).record.scale.crop, null);
  for (const scale of [null, [], 'x', 7, undefined]) {
    assert.deepEqual(makeImagePerception(minimal({ scale })).record.scale, { maxSide: 768, version: 1, crop: null });
  }
  assert.equal(makeImagePerception(Object.assign(Object.create(null), minimal())).ok, true);
});

test('makeImagePerception：文字替身/原图 ref 硬约束与素材校验失败 reason', () => {
  for (const description of [undefined, '', '   ', '\n\t', null, 123, {}, []]) {
    assert.deepEqual(makeImagePerception(full({ description })), { ok: false, reason: 'no-standin' });
  }
  for (const mediaRef of [undefined, '', '  ', null, 123, {}, []]) {
    assert.deepEqual(makeImagePerception(full({ mediaRef })), { ok: false, reason: 'no-media' });
  }
  assert.equal(makeImagePerception({}).reason, 'no-standin');
  const both = full(); delete both.description; delete both.mediaRef;
  assert.equal(makeImagePerception(both).reason, 'no-standin');
  for (const bad of ['boss', '', null, 1, undefined]) assert.deepEqual(makeImagePerception(full({ source_trust: bad })), { ok: false, reason: 'bad-trust' });
  for (const bad of ['friends', '', 7, undefined]) assert.deepEqual(makeImagePerception(full({ visibility: bad })), { ok: false, reason: 'bad-visibility' });
  for (const bad of ['not-a-time', '', 1, undefined]) assert.deepEqual(makeImagePerception(full({ perceivedAt: bad })), { ok: false, reason: 'bad-perceivedAt' });
  for (const bad of ['', 7, undefined]) assert.deepEqual(makeImagePerception(full({ channel: bad })), { ok: false, reason: 'bad-channel' });
  for (const bad of ['guess', null, 1, {}]) assert.deepEqual(makeImagePerception(full({ fidelity: bad })), { ok: false, reason: 'bad-fidelity' });
  for (const bad of ['auto', null, '', 1, {}]) assert.deepEqual(makeImagePerception(full({ perceivedAs: bad })), { ok: false, reason: 'bad-perceivedAs' });
  assert.equal(makeImagePerception(full({ publishedAt: 'x' })).reason, 'bad-publishedAt');
  assert.equal(makeImagePerception(full({ originUrl: 'ftp://x' })).reason, 'bad-url');
  const failed = makeImagePerception(full({ description: '' }));
  assert.deepEqual(Object.keys(failed).sort(), ['ok', 'reason']);
  assert.equal(failed.record, undefined); assert.equal(failed.material, undefined);
});

test('makeImagePerception：坏输入/getter 抛/稀疏/撤销 Proxy 不抛；深冻结不改；两次一致独立', () => {
  const withThrow = (key) => Object.defineProperty(full(), key, { enumerable: true, get() { throw new Error('boom'); } });
  const throwFields = ['mediaRef', 'ocrText', 'scale', 'source_trust', 'visibility', 'perceivedAt', 'channel', 'ocrRange',
    'lowConfidenceRegions', 'occludedRegions', 'fidelity', 'ocrEngineVersion', 'publishedAt', 'originUrl', 'id', 'perceivedAs'];
  for (const bad of [...badInputs(), getterThrow('description'), ...throwFields.map(withThrow)]) {
    assert.doesNotThrow(() => makeImagePerception(bad)); assert.deepEqual(makeImagePerception(bad), { ok: false, reason: 'bad-input' });
  }
  const r1 = makeImagePerception(full({ lowConfidenceRegions: [{ get x() { throw new Error('boom'); } }, { y: 1 }] }));
  assert.equal(r1.ok, true); assert.deepEqual(r1.record.lowConfidenceRegions, [{ y: 1 }]);
  assert.deepEqual(makeImagePerception(full({ occludedRegions: [getThrow({ x: 1 }), 5, { z: 1 }] })).record.occludedRegions, [{ z: 1 }]);
  const frozen = deepFreeze(full({ occludedRegions: [{ a: 1 }], scale: { maxSide: 512, crop: { x: 0, y: 0, w: 1, h: 1 } } }));
  const snap = JSON.stringify(frozen);
  const a = makeImagePerception(frozen), b = makeImagePerception(frozen);
  assert.equal(a.ok, true); assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.record, b.record);
  assert.notEqual(a.material, b.material); assert.notEqual(a.record.scale, b.record.scale);
  assert.notEqual(a.record.ocrRange, b.record.ocrRange); assert.notEqual(a.record.occludedRegions[0], b.record.occludedRegions[0]);
  assert.equal(JSON.stringify(frozen), snap);
  assert.deepEqual(makeImagePerception(deepFreeze(full({ description: '' }))), { ok: false, reason: 'no-standin' });
});

test('retentionClass：pin 优先，long 三类，默认 lru，非严格 true 不算，坏输入 lru', () => {
  assert.equal(retentionClass({ pinned: true }), 'pin');
  assert.equal(retentionClass({ pinned: true, hasPeople: true, referenced: true, fromOwner: true }), 'pin');
  for (const key of ['hasPeople', 'referenced', 'fromOwner']) assert.equal(retentionClass({ [key]: true }), 'long');
  assert.equal(retentionClass({}), 'lru');
  for (const item of [{ pinned: 1 }, { pinned: 'true' }, { hasPeople: 1 }, { referenced: 'true' }, { fromOwner: 1 }]) {
    assert.equal(retentionClass(item), 'lru');
  }
  for (const item of [{ pinned: false, hasPeople: false }, {}, { ageHours: 999 }]) {
    assert.equal(RETENTION_CLASSES.includes(retentionClass(item)), true);
  }
  for (const bad of [...badInputs(), getterThrow('pinned'), getterThrow('hasPeople'), getterThrow('referenced'), getterThrow('fromOwner')]) {
    assert.doesNotThrow(() => retentionClass(bad)); assert.equal(retentionClass(bad), 'lru');
  }
  const frozen = deepFreeze({ pinned: false, referenced: true, ageHours: 1000 });
  assert.equal(retentionClass(frozen), 'long'); assert.equal(retentionClass(frozen), retentionClass(frozen));
});

test('shouldEvict：pin/long 不淘汰，lru 按 TTL（默认 72）、坏输入 false', () => {
  const no = (item) => assert.equal(shouldEvict(item), false);
  const yes = (item) => assert.equal(shouldEvict(item), true);
  for (const item of [{ pinned: true, ageHours: 9999 }, { hasPeople: true, ageHours: 9999 }, { referenced: true, ageHours: 9999 },
    { fromOwner: true, ageHours: 9999 }, { ageHours: 10 }, { ageHours: 71.999 }, { ageHours: 100, ttlHours: 200 },
    { ageHours: 0 }, { ageHours: -1 }, {}, { hasPeople: true, ageHours: 80, ttlHours: 1 }]) no(item);
  for (const item of [{ ageHours: 80, ttlHours: 72 }, { ageHours: 80 }, { ageHours: 72 }, { ageHours: 80, ttlHours: 0 },
    { ageHours: 80, ttlHours: -5 }, { ageHours: 80, ttlHours: NaN }, { ageHours: 80, ttlHours: Infinity },
    { ageHours: 80, ttlHours: '72' }, { ageHours: 5, ttlHours: 5 }]) yes(item);
  for (const ageHours of [-Infinity, Infinity, NaN, '80', null, undefined, {}]) no({ ageHours, ttlHours: 1 });
  for (const bad of [...badInputs(), getterThrow('ageHours'), getterThrow('ttlHours'), getterThrow('pinned')]) {
    assert.doesNotThrow(() => shouldEvict(bad)); assert.equal(shouldEvict(bad), false);
  }
  for (const key of ['pinned', 'hasPeople', 'referenced', 'fromOwner']) {
    const item = Object.defineProperty({ ageHours: 80, ttlHours: 1 }, key, { enumerable: true, get() { throw new Error('boom'); } });
    assert.equal(shouldEvict(item), false);
  }
  const frozen = deepFreeze({ ageHours: 80, ttlHours: 72 });
  assert.equal(shouldEvict(frozen), true); assert.equal(shouldEvict(frozen), shouldEvict(frozen));
  assert.equal(typeof shouldEvict({ ageHours: 80 }), 'boolean');
});

test('stripImageMeta：去 GPS/EXIF/location 等键，浅拷贝不改入参；坏输入/getter 抛 → null', () => {
  const input = { a: 1, gps: '1,2', EXIF: { x: 1 }, location: 'x', b: 2 };
  const snap = JSON.stringify(input);
  const out = stripImageMeta(input);
  assert.deepEqual(out, { a: 1, b: 2 }); assert.notEqual(out, input); assert.equal(JSON.stringify(input), snap);
  assert.equal('gps' in input, true); assert.equal('EXIF' in input, true); assert.equal('location' in input, true);
  const all = { keep: 1 };
  for (const key of STRIP_META_KEYS) all[key] = 'secret';
  assert.deepEqual(stripImageMeta(all), { keep: 1 });
  assert.deepEqual(Object.keys(stripImageMeta({ keep: 1, GPS: 1, exif: 1, latitude: 1, longitude: 1 })), ['keep']);
  assert.deepEqual(stripImageMeta({ Gps: 1, gps: 2 }), { Gps: 1 });
  const nested = { deep: { x: 1 } };
  assert.equal(stripImageMeta({ nested, gps: 1 }).nested, nested);
  const nullProto = Object.create(null); nullProto.a = 1; nullProto.gps = 2;
  assert.deepEqual(stripImageMeta(nullProto), { a: 1 });
  for (const bad of [null, undefined, 'x', 7, true, [], [1], () => {}, new Date(), revoked(), protoThrow,
    getThrow({ a: 1 }), getterThrow('gps'), getterThrow('a')]) {
    assert.doesNotThrow(() => stripImageMeta(bad)); assert.equal(stripImageMeta(bad), null);
  }
  const frozen = deepFreeze({ a: 1, gps: '1,2', exif: { x: 1 } });
  const r1 = stripImageMeta(frozen), r2 = stripImageMeta(frozen);
  assert.deepEqual(r1, { a: 1 }); assert.deepEqual(r1, r2); assert.notEqual(r1, r2);
  assert.equal('score' in r1, false);
});
