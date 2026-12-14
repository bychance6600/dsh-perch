import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  MANIFEST_FIELDS, ASSET_POLICY, sha256Hex, manifestProblems, verifyAsset,
} from '../../src/vecasset.js';

const ABC_SHA = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const BYTES123_SHA = '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81';

function validManifest(over = {}) {
  return {
    name: 'demo-vectors', source: 'builtin:demo', license: 'MIT', sha256: ABC_SHA,
    bytes: 3, dimension: 8, vocabSize: 100, formatVersion: 1, ...over,
  };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

const has = (list, word) => list.some((item) => item.includes(word));

test('sha256Hex：已知字符串/字节；非法输入 → null；永不抛', () => {
  assert.equal(sha256Hex('abc'), ABC_SHA);
  assert.equal(sha256Hex(new Uint8Array([1, 2, 3])), BYTES123_SHA);
  assert.equal(sha256Hex(Buffer.from('abc')), ABC_SHA);
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('中文'), sha256Hex(Buffer.from('中文', 'utf8')));
  for (const bad of [null, undefined, 123, {}, [], true, new ArrayBuffer(3), new DataView(new ArrayBuffer(3))]) {
    assert.equal(sha256Hex(bad), null);
  }
  assert.equal(sha256Hex(new Proxy(new Uint8Array([1, 2, 3]), {})), null);
  const hex = sha256Hex('abc');
  assert.equal(typeof hex, 'string');
  assert.match(hex, /^[0-9a-f]{64}$/);
});

test('合法 manifest：problems []；verifyAsset(manifest, "abc") → ok true / degraded false / reasons []', () => {
  assert.deepEqual(manifestProblems(validManifest()), []);
  const out = verifyAsset(validManifest(), 'abc');
  assert.deepEqual(out, { ok: true, degraded: false, reasons: [] });
  assert.deepEqual(Object.keys(out), ['ok', 'degraded', 'reasons']);
  assert.deepEqual(verifyAsset(validManifest(), new TextEncoder().encode('abc')), out);
  assert.deepEqual(verifyAsset(validManifest(), Buffer.from('abc')), out);
});

test('sha 不对 → ok false、degraded true、reasons 含哈希项', () => {
  const out = verifyAsset(validManifest({ sha256: '0'.repeat(64) }), 'abc');
  assert.equal(out.ok, false);
  assert.equal(out.degraded, true);
  assert.ok(has(out.reasons, '哈希'), `reasons=${JSON.stringify(out.reasons)}`);
});

test('字节数不对 → reason 含字节数项；内容长度与声明不符也报', () => {
  const declared = verifyAsset(validManifest({ bytes: 4 }), 'abc');
  assert.equal(declared.ok, false);
  assert.equal(declared.degraded, true);
  assert.ok(has(declared.reasons, '字节数'), `reasons=${JSON.stringify(declared.reasons)}`);
  const actual = verifyAsset(validManifest(), 'abcd');
  assert.equal(actual.ok, false);
  assert.equal(actual.degraded, true);
  assert.ok(has(actual.reasons, '哈希'));
  assert.ok(has(actual.reasons, '字节数'));
});

test('manifestProblems：缺字段逐项报一条；非对象 → 固定文案；proto null 算普通对象', () => {
  for (const key of MANIFEST_FIELDS) {
    const m = validManifest();
    delete m[key];
    const problems = manifestProblems(m);
    assert.equal(problems.length, 1, `${key} 缺时 problems=${JSON.stringify(problems)}`);
    assert.ok(problems[0].includes(key), `${key} 缺时 problems=${JSON.stringify(problems)}`);
    assert.equal(verifyAsset(m, 'abc').ok, false);
  }
  for (const bad of [null, undefined, 123, 'x', [], new Date(), () => {}]) {
    assert.deepEqual(manifestProblems(bad), ['manifest 不是普通对象']);
    assert.equal(verifyAsset(bad, 'abc').ok, false);
  }
  const nullProto = Object.assign(Object.create(null), validManifest());
  assert.deepEqual(manifestProblems(nullProto), []);
});

test('manifestProblems：name/source/license 非空字符串；sha 格式；正整数；formatVersion ≥1', () => {
  for (const key of ['name', 'source', 'license']) {
    for (const bad of ['', '   ', 123, null, undefined]) {
      const problems = manifestProblems(validManifest({ [key]: bad }));
      assert.equal(problems.length, 1);
      assert.ok(has(problems, key), `${key}=${String(bad)} problems=${JSON.stringify(problems)}`);
    }
  }
  for (const bad of [ABC_SHA.toUpperCase(), 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), '0x' + ABC_SHA.slice(2), 123, null]) {
    const problems = manifestProblems(validManifest({ sha256: bad }));
    assert.equal(problems.length, 1, `sha256=${String(bad)} problems=${JSON.stringify(problems)}`);
    assert.ok(has(problems, 'sha256'));
    assert.equal(verifyAsset(validManifest({ sha256: bad }), 'abc').ok, false);
  }
  for (const key of ['bytes', 'dimension', 'vocabSize']) {
    for (const bad of [0, -1, 1.5, '3', NaN, null, Infinity]) {
      const problems = manifestProblems(validManifest({ [key]: bad }));
      assert.equal(problems.length, 1, `${key}=${String(bad)} problems=${JSON.stringify(problems)}`);
      assert.ok(has(problems, key));
    }
  }
  for (const bad of [0, -1, 1.5, '1', null]) {
    const problems = manifestProblems(validManifest({ formatVersion: bad }));
    assert.equal(problems.length, 1, `formatVersion=${String(bad)} problems=${JSON.stringify(problems)}`);
    assert.ok(has(problems, 'formatVersion'));
  }
  assert.deepEqual(manifestProblems(validManifest({ formatVersion: 2 })), []);
  const many = manifestProblems({ name: '', sha256: 'x', bytes: 0, formatVersion: 0 });
  assert.equal(many.length, 8, JSON.stringify(many));
});

test('bytes 非法（null/数字/对象等）→ verifyAsset 不抛、ok false、degraded true', () => {
  for (const bad of [null, undefined, 123, {}, [], true, new ArrayBuffer(3)]) {
    const out = verifyAsset(validManifest(), bad);
    assert.equal(out.ok, false);
    assert.equal(out.degraded, true);
    assert.deepEqual(out.reasons, ['bytes 必须是 Uint8Array/Buffer/字符串']);
  }
});

test('MANIFEST_FIELDS / ASSET_POLICY 冻结且取值写死', () => {
  const fields = ['name', 'source', 'license', 'sha256', 'bytes', 'dimension', 'vocabSize', 'formatVersion'];
  assert.deepEqual(MANIFEST_FIELDS, fields);
  assert.equal(MANIFEST_FIELDS.length, 8);
  assert.equal(Object.isFrozen(MANIFEST_FIELDS), true);
  assert.throws(() => { MANIFEST_FIELDS.push('extra'); }, TypeError);
  assert.throws(() => { MANIFEST_FIELDS[0] = 'x'; }, TypeError);
  const policy = { readOnly: true, writeAtRuntime: false, downloadAtRuntime: false, role: 'rerank-and-expand-only' };
  assert.deepEqual(ASSET_POLICY, policy);
  assert.equal(Object.isFrozen(ASSET_POLICY), true);
  assert.throws(() => { ASSET_POLICY.readOnly = false; }, TypeError);
  assert.throws(() => { ASSET_POLICY.downloadAtRuntime = true; }, TypeError);
  assert.throws(() => { ASSET_POLICY.extra = 1; }, TypeError);
});

test('无时钟 / 无文件系统 / 无网络：源码只 import node:crypto，不引用这些能力', () => {
  const source = readFileSync(new URL('../../src/vecasset.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['node:crypto']);
  assert.equal(/\brequire\s*\(/.test(source), false);
  for (const token of [/node:fs/, /\bDate\b/, /\bperformance\b/, /\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /\bprocess\b/, /Math\.random/, /\bsetTimeout\s*\(/, /\bsetInterval\s*\(/, /\bfs\b/]) {
    assert.equal(token.test(source), false, `源码不应出现 ${token}`);
  }
});

test('深冻结入参不抛、两次调用一致、不改入参', () => {
  const manifest = deepFreeze(validManifest());
  const before = JSON.stringify(manifest);
  const first = verifyAsset(manifest, 'abc');
  const second = verifyAsset(manifest, 'abc');
  assert.deepEqual(first, { ok: true, degraded: false, reasons: [] });
  assert.deepEqual(second, first);
  assert.equal(JSON.stringify(manifest), before);
  const bad = deepFreeze(validManifest({ sha256: '0'.repeat(64), bytes: 4 }));
  const badBefore = JSON.stringify(bad);
  assert.deepEqual(verifyAsset(bad, 'abc'), verifyAsset(bad, 'abc'));
  assert.equal(verifyAsset(bad, 'abc').ok, false);
  assert.equal(JSON.stringify(bad), badBefore);
});

test('getter 抛错 / 撤销 Proxy：manifestProblems 与 verifyAsset 都不抛', () => {
  const hostile = validManifest();
  Object.defineProperty(hostile, 'name', { enumerable: true, get() { throw new Error('boom'); } });
  Object.defineProperty(hostile, 'sha256', { enumerable: true, get() { throw new Error('boom'); } });
  const problems = manifestProblems(hostile);
  assert.ok(has(problems, 'name'));
  assert.ok(has(problems, 'sha256'));
  const out = verifyAsset(hostile, 'abc');
  assert.equal(out.ok, false);
  assert.equal(out.degraded, true);
  assert.ok(Array.isArray(out.reasons));

  const { proxy, revoke } = Proxy.revocable(validManifest(), {});
  revoke();
  assert.deepEqual(manifestProblems(proxy), ['manifest 不是普通对象']);
  const revoked = verifyAsset(proxy, 'abc');
  assert.equal(revoked.ok, false);
  assert.equal(revoked.degraded, true);
  assert.deepEqual(revoked.reasons, ['manifest 不是普通对象']);

  const weird = { ...validManifest(), get bytes() { throw new Error('boom'); } };
  const weirdOut = verifyAsset(weird, 'abc');
  assert.equal(weirdOut.ok, false);
  assert.ok(weirdOut.reasons.includes('bytes 读取失败'));
  const trap = new Proxy(validManifest(), { getPrototypeOf() { throw new Error('boom'); } });
  assert.deepEqual(manifestProblems(trap), ['manifest 不是普通对象']);
  assert.equal(verifyAsset(trap, 'abc').ok, false);
});

test('单次读取不 fail-open：有状态 getter / byteLength 抛错 → ok false、degraded true、reasons 非空、不抛', () => {
  // 外部 manifestProblems 读到第一次（正常），verifyAsset 里的那次读取抛错 → 记读取失败，不得 ok:true。
  let reads = 0;
  const stateful = validManifest();
  Object.defineProperty(stateful, 'sha256', {
    enumerable: true,
    get() { reads += 1; if (reads === 1) return ABC_SHA; throw new Error('boom'); },
  });
  assert.deepEqual(manifestProblems(stateful), []);
  const out = verifyAsset(stateful, 'abc');
  assert.equal(reads, 2);
  assert.equal(out.ok, false);
  assert.equal(out.degraded, true);
  assert.deepEqual(out.reasons, ['sha256 读取失败']);

  // 同一次 verifyAsset 内每个字段只读一次。
  let calls = 0;
  const single = validManifest();
  Object.defineProperty(single, 'sha256', { enumerable: true, get() { calls += 1; return ABC_SHA; } });
  assert.equal(verifyAsset(single, 'abc').ok, true);
  assert.equal(calls, 1);

  // bytes.byteLength 抛错 → 进 reasons，不得 ok:true。
  class HostileBytes extends Uint8Array {
    get byteLength() { throw new Error('boom'); }
  }
  const hostile = verifyAsset(validManifest(), new HostileBytes([97, 98, 99]));
  assert.equal(hostile.ok, false);
  assert.equal(hostile.degraded, true);
  assert.ok(hostile.reasons.includes('字节数读取失败：无法得到 bytes 的字节长度'), JSON.stringify(hostile.reasons));
  assert.doesNotThrow(() => verifyAsset(validManifest(), new HostileBytes([1])));
});

test('manifest 字段格式非法时不重复追加「不符」项', () => {
  const badSha = verifyAsset(validManifest({ sha256: ABC_SHA.toUpperCase() }), 'abc');
  assert.deepEqual(badSha.reasons, ['sha256 必须是 64 位小写十六进制']);
  assert.equal(badSha.ok, false);
  const badBytes = verifyAsset(validManifest({ bytes: 0 }), 'abc');
  assert.deepEqual(badBytes.reasons, ['bytes 必须是正整数']);
  const strBytes = verifyAsset(validManifest({ bytes: '3' }), 'abc');
  assert.deepEqual(strBytes.reasons, ['bytes 必须是正整数']);
  assert.equal(strBytes.ok, false);
});
