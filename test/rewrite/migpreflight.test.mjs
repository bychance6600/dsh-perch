// M3 · 升级前预检：磁盘 3 倍空间预检 + TOCTOU 源账稳定快照复核（applyLegacyImport 接线）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyLegacyImport } from '../../src/ledgerimport.js';
import { readEvents } from '../../src/snapshot.js';
import { SPACE_MULTIPLIER, estimateMigrationBytes, spacePreflight, snapshotDigest, sourceUnchanged } from '../../src/migpreflight.js';

const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const legacyEvent = (id, over = {}) => ({ id, v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: `旧正文-${id}`, refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m3pre-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function setup(t) {
  const base = tmp(t);
  const root = path.join(base, 'copy'); fs.mkdirSync(root);
  const src = path.join(root, 'legacy.jsonl'); const raw = rawOf([legacyEvent('ev_a', { text: '一' }), legacyEvent('ev_b', { text: '二' })]);
  fs.writeFileSync(src, raw, 'utf8');
  const target = path.join(root, 'events.jsonl'); const oldBytes = rawOf([legacyEvent('ev_old', { text: '旧' })]);
  fs.writeFileSync(target, oldBytes, 'utf8');
  return { base, root, src, raw, target, oldBytes };
}

test('空间预检口径：3 ×（源账本字节 + 已存在目标字节）；不足只报 insufficient-space，环境给不出 statfs 如实标 checked:false', (t) => {
  assert.equal(SPACE_MULTIPLIER, 3);
  assert.equal(estimateMigrationBytes(100, 20), 360);
  assert.equal(estimateMigrationBytes(100), 300);
  assert.equal(estimateMigrationBytes(-1, 0), null);
  assert.equal(estimateMigrationBytes(NaN, 0), null);
  const dir = tmp(t);
  const target = path.join(dir, 'events.jsonl'); fs.writeFileSync(target, Buffer.alloc(20), 'utf8');
  const fake = (availBytes) => ({ existsSync: (p) => p === target || p === dir, statSync: () => ({ size: 20 }), statfsSync: () => ({ bsize: 4096, bavail: Math.floor(availBytes / 4096), bfree: Math.floor(availBytes / 4096) }) });
  // 需要 3*(100+20)=360；4096 够
  const enough = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: fake(4096) });
  assert.deepEqual(enough, { ok: true, checked: true, why: null, requiredBytes: 360, availableBytes: 4096 });
  // 0 可用 → 不够，且字段可判
  const tight = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: fake(0) });
  assert.equal(tight.ok, false); assert.equal(tight.checked, true); assert.equal(tight.why, 'insufficient-space');
  assert.equal(tight.requiredBytes, 360); assert.equal(tight.availableBytes, 0);
  // 目标不存在 → 只按源字节 ×3
  const noTarget = spacePreflight({ targetFile: path.join(dir, 'fresh', 'events.jsonl'), sourceBytes: 100, fsImpl: { existsSync: (p) => p === dir, statfsSync: () => ({ bsize: 1000, bavail: 0, bfree: 1 }) } });
  assert.equal(noTarget.ok, false); assert.equal(noTarget.requiredBytes, 300);
  // 无 statfsSync → 跳过但如实标注
  const noStatfs = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: { existsSync: (p) => p === target || p === dir, statSync: () => ({ size: 20 }) } });
  assert.equal(noStatfs.ok, true); assert.equal(noStatfs.checked, false); assert.equal(noStatfs.why, 'statfs-unavailable'); assert.equal(noStatfs.requiredBytes, 360);
  // statfsSync 抛错 → 跳过并标 statfs-failed
  const thrown = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: { ...fake(4096), statfsSync: () => { throw new Error('nope'); } } });
  assert.equal(thrown.ok, true); assert.equal(thrown.checked, false); assert.equal(thrown.why, 'statfs-failed');
  // 参数坏 → 不抛
  assert.equal(spacePreflight(null).ok, true);
  assert.equal(spacePreflight({ targetFile: target, sourceBytes: -5 }).checked, false);
});

test('applyLegacyImport：空间不足 → 在任何写入（备份/临时账/manifest）之前中止，目标与目录原样', (t) => {
  const s = setup(t);
  const tightFs = { ...fs, statfsSync: () => ({ bsize: 4096, bavail: 0, bfree: 0 }) };
  const res = applyLegacyImport({ sourceFile: s.src, targetFile: s.target, copyRoot: s.root, evaluations: EVAL, fsImpl: tightFs });
  assert.equal(res.ok, false); assert.equal(res.why, 'insufficient-space');
  assert.equal(res.requiredBytes, 3 * (Buffer.byteLength(s.raw, 'utf8') + Buffer.byteLength(s.oldBytes, 'utf8')));
  assert.equal(res.availableBytes, 0);
  assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes);
  assert.deepEqual(fs.readdirSync(s.root).sort(), ['events.jsonl', 'legacy.jsonl']);
  // 无目标文件的新目录：同样中止且不建文件
  const fresh = path.join(s.root, 'fresh', 'events.jsonl');
  const r2 = applyLegacyImport({ sourceFile: s.src, targetFile: fresh, copyRoot: s.root, evaluations: EVAL, fsImpl: tightFs });
  assert.equal(r2.ok, false); assert.equal(r2.why, 'insufficient-space');
  assert.equal(fs.existsSync(fresh), false);
  assert.equal(fs.existsSync(path.join(s.root, 'fresh')), false);
});

test('applyLegacyImport：空间够 → 照常成功；manifest 记 sourceDigest；preflight 如实回报', (t) => {
  const s = setup(t);
  const res = applyLegacyImport({ sourceFile: s.src, targetFile: s.target, copyRoot: s.root, evaluations: EVAL });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.written, 2);
  assert.equal(res.preflight.checked, typeof fs.statfsSync === 'function');
  assert.equal(res.preflight.requiredBytes, 3 * (Buffer.byteLength(s.raw, 'utf8') + Buffer.byteLength(s.oldBytes, 'utf8')));
  const manifest = JSON.parse(fs.readFileSync(res.manifest, 'utf8'));
  assert.equal(manifest.sourceDigest, snapshotDigest(s.raw));
  assert.match(manifest.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(readEvents(s.target).length, 2);
  // 源账只读未动
  assert.equal(fs.readFileSync(s.src, 'utf8'), s.raw);
});

test('TOCTOU：快照后、切换前源账被追加 → source-changed，不切换、不留半成品；重试含新事件', (t) => {
  const s = setup(t);
  let injected = false;
  const raceFs = {
    ...fs,
    writeFileSync(p, data, opts) {
      fs.writeFileSync(p, data, opts);
      if (!injected && String(p).endsWith(`.migration.json.tmp-migrate-${process.pid}`)) {
        injected = true;
        fs.appendFileSync(s.src, rawOf([legacyEvent('ev_late', { text: '迁移途中旧进程新写的一条' })]), 'utf8');
      }
    },
  };
  const res = applyLegacyImport({ sourceFile: s.src, targetFile: s.target, copyRoot: s.root, evaluations: EVAL, fsImpl: raceFs });
  assert.equal(injected, true, '源码变更必须发生在写临时 manifest 时（快照之后、切换之前）');
  assert.deepEqual(res, { ok: false, why: 'source-changed' });
  assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes, '目标保持旧内容');
  assert.deepEqual(fs.readdirSync(s.root).filter((n) => n.includes('.tmp-migrate-') || n.endsWith('.migration.json')), [], '无临时/清单残留');
  // 没备份也被清掉：重试（正常 fs）把新事件一并迁入（3 条），证明 source-changed 不是静默丢数据
  const retry = applyLegacyImport({ sourceFile: s.src, targetFile: s.target, copyRoot: s.root, evaluations: EVAL });
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(retry.written, 3);
  const ids = readEvents(s.target).map((e) => e.id);
  assert.deepEqual(ids, ['ev_a', 'ev_b', 'ev_late']);
});

test('TOCTOU：无既有目标时同样中止不落目标；源账在切换前消失 → source-changed', (t) => {
  const s = setup(t);
  const target2 = path.join(s.root, 'fresh-events.jsonl');
  let injected = false;
  const raceFs = {
    ...fs,
    writeFileSync(p, data, opts) {
      fs.writeFileSync(p, data, opts);
      if (!injected && String(p).endsWith(`.migration.json.tmp-migrate-${process.pid}`)) { injected = true; fs.appendFileSync(s.src, rawOf([legacyEvent('ev_late2')]), 'utf8'); }
    },
  };
  const r = applyLegacyImport({ sourceFile: s.src, targetFile: target2, copyRoot: s.root, evaluations: EVAL, fsImpl: raceFs });
  assert.deepEqual(r, { ok: false, why: 'source-changed' });
  assert.equal(fs.existsSync(target2), false);
  assert.equal(fs.existsSync(`${target2}.migration.json`), false);
  // 源账消失
  let gone = false;
  const srcCopy = path.join(s.root, 'legacy-gone.jsonl'); fs.copyFileSync(s.src, srcCopy);
  const vanishFs = {
    ...fs,
    writeFileSync(p, data, opts) {
      fs.writeFileSync(p, data, opts);
      if (!gone && srcCopy && String(p).endsWith(`.migration.json.tmp-migrate-${process.pid}`)) { gone = true; fs.unlinkSync(srcCopy); }
    },
  };
  const r2 = applyLegacyImport({ sourceFile: srcCopy, targetFile: path.join(s.root, 'fresh2.jsonl'), copyRoot: s.root, evaluations: EVAL, fsImpl: vanishFs });
  assert.deepEqual(r2, { ok: false, why: 'source-changed' });
  assert.equal(fs.existsSync(path.join(s.root, 'fresh2.jsonl')), false);
  // sourceUnchanged 单元口径
  assert.equal(sourceUnchanged(s.src, snapshotDigest('x')).why, 'source-changed');
  assert.equal(sourceUnchanged(s.src, snapshotDigest(fs.readFileSync(s.src, 'utf8'))).ok, true);
  assert.equal(sourceUnchanged(path.join(s.root, 'nope.jsonl'), snapshotDigest('x')).why, 'source-unreadable');
  assert.equal(sourceUnchanged('', null).ok, false);
});
