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
const errWithCode = (code) => { const e = new Error(code); e.code = code; return e; };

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
  // 目标不存在（statSync 明确 ENOENT 且 existsSync 为 false）→ 只按源字节 ×3
  const noTarget = spacePreflight({ targetFile: path.join(dir, 'fresh', 'events.jsonl'), sourceBytes: 100, fsImpl: { existsSync: (p) => p === dir, statSync: () => { throw errWithCode('ENOENT'); }, statfsSync: () => ({ bsize: 1000, bavail: 0, bfree: 1 }) } });
  assert.equal(noTarget.ok, false); assert.equal(noTarget.why, 'insufficient-space'); assert.equal(noTarget.requiredBytes, 300);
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

test('空间预检目标大小：直接 stat，不做 exists 前置；仅明确 ENOENT 且无矛盾才按 0；stat 失败/矛盾/非法 size/缺 statSync 一律 fail-closed', (t) => {
  const dir = tmp(t);
  const target = path.join(dir, 'events.jsonl');
  const cases = [
    ['statSync 抛非 ENOENT（EACCES）', () => { throw errWithCode('EACCES'); }],
    ['statSync 抛 EIO', () => { throw errWithCode('EIO'); }],
    ['statSync 抛 ENOENT 但 existsSync 仍报存在（竞态/观测矛盾）', () => { throw errWithCode('ENOENT'); }],
    ['size 非整数（1.5）', () => ({ size: 1.5 })],
    ['size 负数（-1）', () => ({ size: -1 })],
    ['size NaN', () => ({ size: NaN })],
    ['size Infinity', () => ({ size: Infinity })],
    ['size 缺失', () => ({})],
    ['statSync 返回 null', () => null],
    ['statSync 不是函数', undefined],
  ];
  for (const [label, statOfTarget] of cases) {
    const calls = [];
    const fsImpl = {
      existsSync: (p) => { calls.push(`exists:${path.basename(p)}`); return p === target || p === dir; },
      statfsSync: (p) => { calls.push(`statfs:${path.basename(p)}`); return { bsize: 4096, bavail: 1024 * 1024, bfree: 1024 * 1024 }; },
    };
    if (statOfTarget !== undefined) fsImpl.statSync = (p) => { calls.push(`stat:${path.basename(p)}`); return statOfTarget(p); };
    const r = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl });
    assert.equal(r.ok, false, `${label} → 不得报够`);
    assert.equal(r.why, 'space-check-failed', label);
    assert.equal(r.checked, false, label);
    assert.equal(r.requiredBytes, 300, `${label} → requiredBytes 只报源账本下界`);
    assert.equal(r.availableBytes, null, label);
    if (statOfTarget === undefined) assert.deepEqual(calls, [], `${label} → 缺 statSync 时不调 existsSync/statfsSync`);
    else assert.equal(calls[0], 'stat:events.jsonl', `${label} → 第一步必须是直接 stat，不能先 existsSync`);
    assert.equal(calls.some((c) => c.startsWith('statfs:')), false, `${label} → 目标大小未知时不继续探测可用空间、更不报够`);
  }
  // 真·不存在的路径（statSync ENOENT 且 existsSync 为 false）→ 按 0，不计入目标字节；可用空间足够 → ok:true
  const noTarget = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: {
    statSync: () => { throw errWithCode('ENOENT'); },
    existsSync: (p) => p === dir,
    statfsSync: () => ({ bsize: 4096, bavail: 1024, bfree: 1024 }),
  } });
  assert.deepEqual(noTarget, { ok: true, checked: true, why: null, requiredBytes: 300, availableBytes: 4096 * 1024 });
  // ENOENT 之后 existsSync 探测本身抛错 → 无法确认「确实不存在」→ fail-closed
  const probeThrows = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: {
    statSync: () => { throw errWithCode('ENOENT'); },
    existsSync: () => { throw new Error('probe-boom'); },
    statfsSync: () => ({ bsize: 4096, bavail: 1024, bfree: 1024 }),
  } });
  assert.equal(probeThrows.ok, false); assert.equal(probeThrows.why, 'space-check-failed'); assert.equal(probeThrows.availableBytes, null);
  // 合法 size：0 字节与正整数字节都按实际值计入；成功路径不为取证再调 existsSync(target)
  const seen = [];
  const okFs = (size) => ({
    statSync: (p) => { seen.push(path.basename(p)); return { size }; },
    existsSync: (p) => p === dir,
    statfsSync: () => ({ bsize: 4096, bavail: 1024, bfree: 1024 }),
  });
  const zero = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: okFs(0) });
  assert.equal(zero.ok, true); assert.equal(zero.checked, true); assert.equal(zero.requiredBytes, 300);
  const twenty = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: okFs(20) });
  assert.equal(twenty.ok, true); assert.equal(twenty.requiredBytes, 360);
  assert.deepEqual(seen, ['events.jsonl', 'events.jsonl'], '每次预检直接 statSync 读目标大小一次');
  // 未预期内部异常 → 同样不报够（preflight-failed）
  const boom = spacePreflight({ targetFile: target, sourceBytes: 100, fsImpl: new Proxy({}, { get() { throw new Error('boom'); } }) });
  assert.deepEqual(boom, { ok: false, checked: false, why: 'preflight-failed', requiredBytes: null, availableBytes: null });
});

test('applyLegacyImport：预检读目标失败（stat 抛错/竞态 ENOENT/非整数 size）→ 在任何写入前拒迁，目标与目录原样', (t) => {
  const variants = [
    ['stat 抛 EACCES', () => { throw errWithCode('EACCES'); }],
    ['existsSync 报存在但 stat 抛 ENOENT（竞态）', () => { throw errWithCode('ENOENT'); }],
    ['size 非整数', () => ({ size: 1.5 })],
  ];
  for (const [label, statOfTarget] of variants) {
    const s = setup(t);
    let targetStatCalls = 0, statfsCalls = 0;
    const fsImpl = {
      ...fs,
      existsSync: (p) => (p === s.target ? true : fs.existsSync(p)),
      statSync: (p) => { if (p === s.target) { targetStatCalls += 1; return statOfTarget(); } return fs.statSync(p); },
      statfsSync: () => { statfsCalls += 1; return { bsize: 4096, bavail: 1024 * 1024, bfree: 1024 * 1024 }; },
    };
    const res = applyLegacyImport({ sourceFile: s.src, targetFile: s.target, copyRoot: s.root, evaluations: EVAL, fsImpl });
    assert.deepEqual(res, { ok: false, why: 'space-check-failed', requiredBytes: 3 * Buffer.byteLength(s.raw, 'utf8'), availableBytes: null }, label);
    assert.equal(targetStatCalls, 1, `${label} → 预检确实读了目标大小且直接 stat`);
    assert.equal(statfsCalls, 0, `${label} → 大小未知时不查可用空间、不报够`);
    assert.equal(fs.readFileSync(s.target, 'utf8'), s.oldBytes, `${label} → 目标一字节未动`);
    assert.equal(fs.readFileSync(s.src, 'utf8'), s.raw, `${label} → 源账只读未动`);
    assert.deepEqual(fs.readdirSync(s.root).sort(), ['events.jsonl', 'legacy.jsonl'], `${label} → 无备份/临时账/清单残留`);
  }
});

test('目标确实不存在（ENOENT 且 existsSync=false）→ 按 0 计，预检通过，apply 正常迁入新目标', (t) => {
  const s = setup(t);
  const fresh = path.join(s.root, 'fresh-events.jsonl');
  let statCalls = 0, statfsCalls = 0;
  const fsImpl = {
    ...fs,
    statSync: (p) => { if (p === fresh) { statCalls += 1; throw errWithCode('ENOENT'); } return fs.statSync(p); },
    statfsSync: () => { statfsCalls += 1; return { bsize: 4096, bavail: 1024 * 1024, bfree: 1024 * 1024 }; },
  };
  const pre = spacePreflight({ targetFile: fresh, sourceBytes: Buffer.byteLength(s.raw, 'utf8'), fsImpl });
  assert.deepEqual(pre, { ok: true, checked: true, why: null, requiredBytes: 3 * Buffer.byteLength(s.raw, 'utf8'), availableBytes: 4096 * 1024 * 1024 });
  const res = applyLegacyImport({ sourceFile: s.src, targetFile: fresh, copyRoot: s.root, evaluations: EVAL, fsImpl });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.written, 2);
  assert.equal(res.backup, null);
  assert.equal(res.preflight.checked, true);
  assert.equal(res.preflight.why, null);
  assert.equal(res.preflight.requiredBytes, 3 * Buffer.byteLength(s.raw, 'utf8'), '目标不存在按 0，不含目标字节');
  assert.equal(statCalls, 2, '预检直调一次 + apply 内预检一次');
  assert.equal(statfsCalls, 2);
  assert.equal(fs.existsSync(fresh), true);
  assert.deepEqual(readEvents(fresh).map((e) => e.id), ['ev_a', 'ev_b']);
  const manifest = JSON.parse(fs.readFileSync(res.manifest, 'utf8'));
  assert.equal(manifest.backup, null);
  assert.deepEqual(fs.readdirSync(s.root).sort(), ['events.jsonl', 'fresh-events.jsonl', 'fresh-events.jsonl.migration.json', 'legacy.jsonl']);
});
