// wire-7b · vecasset 按需装载接线：loadVectorAsset(root) 校验 manifest + 资产字节；缺资产/坏 manifest 优雅降级；
// 绝不联网、绝不写盘。只用合成资产，不触模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ASSET_POLICY, sha256Hex } from '../../src/vecasset.js';
import { loadVectorAsset, DEFAULT_ASSET_FILE } from '../../src/vectorasset.js';

const CONTENT = Buffer.from('synthetic-vector-asset-bytes', 'utf8');

function writeFixture(t, opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-vectorasset-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const content = opts.content === undefined ? CONTENT : opts.content;
  const manifest = opts.manifestReplace || {
    name: 'demo-vectors', source: 'fixture:local', license: 'MIT', sha256: sha256Hex(content),
    bytes: content.length, dimension: 4, vocabSize: 16, formatVersion: 1, ...(opts.manifestOver || {}),
  };
  writeFileSync(join(dir, 'manifest.json'), opts.manifestText === undefined ? JSON.stringify(manifest) : opts.manifestText);
  if (opts.asset !== false) writeFileSync(join(dir, opts.assetFile || DEFAULT_ASSET_FILE), opts.assetBytes || content);
  if (opts.extraFiles) for (const [name, data] of Object.entries(opts.extraFiles)) writeFileSync(join(dir, name), data);
  return { dir, manifest, content };
}

test('loadVectorAsset：合法 manifest + 资产字节 → ok、degraded:false、reasons:[]、原样字节与 manifest', (t) => {
  const { dir, manifest } = writeFixture(t);
  const out = loadVectorAsset(dir);
  assert.equal(out.ok, true);
  assert.equal(out.degraded, false);
  assert.deepEqual(out.reasons, []);
  assert.deepEqual(out.manifest, manifest);
  assert.equal(Buffer.isBuffer(out.bytes), true);
  assert.deepEqual(out.bytes, CONTENT);
  assert.deepEqual(Object.keys(out).sort(), ['bytes', 'degraded', 'manifest', 'ok', 'policy', 'reasons']);
  assert.equal(out.policy, ASSET_POLICY);
  assert.equal(out.policy.readOnly, true);
  assert.equal(out.policy.downloadAtRuntime, false);
  assert.equal(DEFAULT_ASSET_FILE, 'asset.bin');

  const again = loadVectorAsset(dir);
  assert.deepEqual(again, out);
  assert.notEqual(again.bytes, out.bytes, '每次新读一份字节');
});

test('loadVectorAsset：manifest.file 可指定根目录内的单个文件名；多出的键不影响八项校验', (t) => {
  const { dir } = writeFixture(t, { manifestOver: { file: 'weights.bin', note: 'synthetic' }, assetFile: 'weights.bin' });
  const out = loadVectorAsset(dir);
  assert.equal(out.ok, true);
  assert.equal(out.manifest.file, 'weights.bin');
  assert.deepEqual(out.bytes, CONTENT);

  const { dir: d2 } = writeFixture(t, { manifestOver: { file: '../escape.bin' } });
  for (const name of ['../escape.bin', '..', '.', 'sub/asset.bin', 'sub\\asset.bin', '', 'a.bin\0']) {
    writeFileSync(join(d2, 'manifest.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(d2, 'manifest.json'), 'utf8')), file: name }));
    const bad = loadVectorAsset(d2);
    assert.equal(bad.ok, false, `file=${JSON.stringify(name)}`);
    assert.equal(bad.degraded, true);
    assert.equal(bad.bytes, undefined);
    assert.ok(bad.reasons[0].includes('manifest.file'), JSON.stringify(bad.reasons));
  }
  // 单个文件名合法（子目录不算单个文件名）：'sub/asset.bin' 已经在上面被拒。
});

test('loadVectorAsset：坏 root / 缺 manifest / 坏 JSON / manifest JSON 不是对象 → 降级不抛，不给 bytes', (t) => {
  for (const bad of [null, undefined, 42, {}, [], true, '', '   ']) {
    let out;
    assert.doesNotThrow(() => { out = loadVectorAsset(bad); });
    assert.equal(out.ok, false);
    assert.equal(out.degraded, true);
    assert.ok(out.reasons.length > 0);
    assert.equal(out.bytes, undefined);
    assert.equal(out.manifest, undefined);
    assert.equal(out.policy, ASSET_POLICY);
  }
  const empty = mkdtempSync(join(tmpdir(), 'perch-vectorasset-empty-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const missingManifest = loadVectorAsset(empty);
  assert.equal(missingManifest.ok, false);
  assert.ok(missingManifest.reasons[0].includes('manifest.json'));
  assert.equal(loadVectorAsset(join(empty, 'no-such-dir')).ok, false);

  const { dir: badJson } = writeFixture(t, { manifestText: '{ not json' });
  const bj = loadVectorAsset(badJson);
  assert.equal(bj.ok, false);
  assert.equal(bj.degraded, true);
  assert.ok(bj.reasons[0].includes('JSON'));

  for (const text of ['[]', '"str"', '123', 'null']) {
    const { dir } = writeFixture(t, { manifestText: text });
    const out = loadVectorAsset(dir);
    assert.equal(out.ok, false, text);
    assert.ok(out.reasons.includes('manifest 不是普通对象'), JSON.stringify(out.reasons));
  }
});

test('loadVectorAsset：manifest 缺字段/非法字段沿用 vecasset.manifestProblems 的问题清单', (t) => {
  const { manifest } = writeFixture(t);
  for (const key of ['name', 'source', 'license', 'sha256', 'bytes', 'dimension', 'vocabSize', 'formatVersion']) {
    const broken = { ...manifest };
    delete broken[key];
    const { dir } = writeFixture(t, { manifestReplace: broken });
    const out = loadVectorAsset(dir);
    assert.equal(out.ok, false, key);
    assert.equal(out.degraded, true);
    assert.equal(out.bytes, undefined);
    assert.equal(out.reasons.length, 1, JSON.stringify(out.reasons));
    assert.ok(out.reasons[0].includes(key), JSON.stringify(out.reasons));
  }
  const { dir: upper } = writeFixture(t, { manifestOver: { sha256: manifest.sha256.toUpperCase() } });
  const up = loadVectorAsset(upper);
  assert.equal(up.ok, false);
  assert.ok(up.reasons.some((r) => r.includes('sha256')), JSON.stringify(up.reasons));
});

test('loadVectorAsset：缺资产文件 / 哈希不符 / 字节数不符 → degraded，原因来自 verifyAsset', (t) => {
  const missing = writeFixture(t, { asset: false });
  const m = loadVectorAsset(missing.dir);
  assert.equal(m.ok, false);
  assert.equal(m.degraded, true);
  assert.ok(m.reasons[0].includes('资产文件 asset.bin'), JSON.stringify(m.reasons));
  assert.equal(m.bytes, undefined);

  const { dir: customMissing } = writeFixture(t, { manifestOver: { file: 'weights.bin' } });
  const cm = loadVectorAsset(customMissing);
  assert.equal(cm.ok, false);
  assert.ok(cm.reasons[0].includes('weights.bin'), JSON.stringify(cm.reasons));

  const { dir: tampered } = writeFixture(t, { assetBytes: Buffer.from('other-bytes-same-length!!!!!!', 'utf8') });
  const tp = loadVectorAsset(tampered);
  assert.equal(tp.ok, false);
  assert.equal(tp.degraded, true);
  assert.ok(tp.reasons.some((r) => r.includes('哈希')), JSON.stringify(tp.reasons));
  assert.ok(tp.reasons.some((r) => r.includes('字节数')), JSON.stringify(tp.reasons));

  const { manifest: base } = writeFixture(t);
  const { dir: wrongBytes } = writeFixture(t, { manifestOver: { bytes: base.bytes + 1 } });
  const wb = loadVectorAsset(wrongBytes);
  assert.equal(wb.ok, false);
  assert.ok(wb.reasons.some((r) => r.includes('字节数')), JSON.stringify(wb.reasons));

  const { dir: wrongSha } = writeFixture(t, { manifestOver: { sha256: '0'.repeat(64) } });
  const ws = loadVectorAsset(wrongSha);
  assert.equal(ws.ok, false);
  assert.ok(ws.reasons.some((r) => r.includes('哈希')), JSON.stringify(ws.reasons));
});

test('loadVectorAsset：只读——不改 manifest/资产字节、不新建文件、不删文件；改返回的 bytes 不影响磁盘', (t) => {
  const { dir, manifest } = writeFixture(t, { extraFiles: { 'keep.txt': 'untouched' } });
  const manifestBefore = readFileSync(join(dir, 'manifest.json'));
  const assetBefore = readFileSync(join(dir, 'asset.bin'));
  const namesBefore = readdirSync(dir).sort();
  const out = loadVectorAsset(dir);
  assert.equal(out.ok, true);
  out.bytes[0] = 0x00;
  out.manifest.name = 'mutated-in-memory';
  assert.deepEqual(readFileSync(join(dir, 'manifest.json')), manifestBefore);
  assert.deepEqual(readFileSync(join(dir, 'asset.bin')), assetBefore);
  assert.deepEqual(readdirSync(dir).sort(), namesBefore);
  assert.equal(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).name, manifest.name);
  const fresh = loadVectorAsset(dir);
  assert.deepEqual(fresh.manifest, manifest);
  assert.deepEqual(fresh.bytes, CONTENT);
  mkdirSync(join(dir, 'sub'), { recursive: true });
  assert.equal(readdirSync(dir).includes('sub'), true);
});

test('loadVectorAsset 源码：只 import node:fs / node:path / vecasset，无网络、无写盘、无时钟、无随机', () => {
  const source = readFileSync(new URL('../../src/vectorasset.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['node:fs', 'node:path', './vecasset.js']);
  assert.equal(/\brequire\s*\(/.test(source), false);
  for (const token of [/\bfetch\s*\(/, /node:http/, /node:https/, /node:net/, /node:dgram/, /XMLHttpRequest/, /WebSocket/, /writeFile/, /appendFile/, /createWriteStream/, /mkdir/, /rename/, /unlink/, /\brmSync\b/, /\bDate\b/, /\bperformance\b/, /Math\.random/, /setTimeout\s*\(/, /setInterval\s*\(/, /process\./, /node:child_process/]) {
    assert.equal(token.test(source), false, `源码不应出现 ${token}`);
  }
  assert.equal(typeof loadVectorAsset, 'function');
});
