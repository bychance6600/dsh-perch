// M5 · 旧 `.tmp-migrate-<pid>` 残留清理：applyLegacyImport 入口清同目录陈旧临时文件；
// 只删属主 pid 确认不存活的普通文件——活进程的、本进程的、非普通文件、非该命名的都不碰；清理失败不挡迁移。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { cleanupStaleMigrateTemps, applyLegacyImport } from '../../src/ledgerimport.js';
import { readEvents } from '../../src/snapshot.js';

const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'retrieval', lowerBound: 0 }] } };
const legacy = (id, over = {}) => ({ id, v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: `旧正文-${id}`, refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m5tmp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('cleanupStaleMigrateTemps：只删属主已死的 `*.tmp-migrate-<pid>` 普通文件；活进程/自己/非法 pid/目录/其它命名一律保留', (t) => {
  const dir = tmp(t);
  const deadPids = new Set([424242, 777]);
  const alivePids = new Set([515151]);
  const files = [
    'events.jsonl.tmp-migrate-424242',            // 死 → 删
    'events.jsonl.migration.json.tmp-migrate-777', // 死 → 删
    'other.jsonl.tmp-migrate-777',                // 死 → 删（同目录同命名口径）
    'events.jsonl.tmp-migrate-515151',            // 活 → 留
    `events.jsonl.tmp-migrate-${process.pid}`,    // 自己 → 留
    'events.jsonl.tmp-migrate-0',                 // 非法 pid → 留
    'events.jsonl.tmp-migrate-99999999999999999999', // 超安全整数 → 留
    'events.jsonl.tmp-migrate-abc',               // 非数字 → 留
    'events.jsonl.tmp-migrate-424242.tmp',        // 不是以 pid 结尾 → 留
    'events.jsonl.bak-migrate-2026-12-21T00-00-00-000Z', // 备份 → 留
    'events.jsonl.tmp-rollback-424242',           // rollback 临时名 → 不属本口径 → 留
    'notes.txt',                                  // 无关 → 留
  ];
  for (const f of files) fs.writeFileSync(path.join(dir, f), 'x', 'utf8');
  fs.mkdirSync(path.join(dir, 'weird.tmp-migrate-777')); // 同名目录 → 非普通文件 → 留
  const isPidAlive = (pid) => { if (deadPids.has(pid)) return false; if (alivePids.has(pid)) return true; throw new Error(`unexpected pid ${pid}`); };
  const res = cleanupStaleMigrateTemps(dir, { isPidAlive });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual([...res.removed].sort(), ['events.jsonl.migration.json.tmp-migrate-777', 'events.jsonl.tmp-migrate-424242', 'other.jsonl.tmp-migrate-777']);
  const remain = new Set(fs.readdirSync(dir));
  for (const f of files) assert.equal(remain.has(f), !res.removed.includes(f), f);
  assert.equal(remain.has('weird.tmp-migrate-777'), true, '目录不删');
  assert.equal(fs.statSync(path.join(dir, 'weird.tmp-migrate-777')).isDirectory(), true);
  const whyOf = (name) => res.skipped.find((s) => s.name === name)?.why;
  assert.equal(whyOf(`events.jsonl.tmp-migrate-${process.pid}`), 'self');
  assert.equal(whyOf('events.jsonl.tmp-migrate-515151'), 'owner-alive');
  assert.equal(whyOf('events.jsonl.tmp-migrate-0'), 'bad-pid');
  assert.equal(whyOf('weird.tmp-migrate-777'), 'not-regular-file');
  // 不匹配命名的文件根本不被列入 skipped
  for (const f of ['events.jsonl.tmp-migrate-abc', 'events.jsonl.bak-migrate-2026-12-21T00-00-00-000Z', 'events.jsonl.tmp-rollback-424242', 'notes.txt']) assert.equal(res.skipped.some((s) => s.name === f), false, f);
});

test('cleanupStaleMigrateTemps：判活抛错 → 保守保留；fs 能力缺失/目录不存在/坏参数 → 不抛、返回结构化结果', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'events.jsonl.tmp-migrate-31337'), 'x');
  const res = cleanupStaleMigrateTemps(dir, { isPidAlive: () => { throw new Error('probe-failed'); } });
  assert.equal(res.ok, true);
  assert.deepEqual(res.removed, []);
  assert.equal(res.skipped.find((s) => s.name === 'events.jsonl.tmp-migrate-31337')?.why, 'owner-alive');
  assert.equal(fs.existsSync(path.join(dir, 'events.jsonl.tmp-migrate-31337')), true);
  assert.equal(cleanupStaleMigrateTemps(path.join(dir, 'nope')).ok, false);
  assert.equal(cleanupStaleMigrateTemps(dir, { fsImpl: {} }).ok, false);
  assert.equal(cleanupStaleMigrateTemps('').ok, false);
  assert.doesNotThrow(() => cleanupStaleMigrateTemps(null, { fsImpl: null }));
  // unlink 失败：跳过不抛
  const failing = { ...fs, unlinkSync: () => { throw new Error('EPERM-injected'); } };
  const r2 = cleanupStaleMigrateTemps(dir, { fsImpl: failing, isPidAlive: () => false });
  assert.equal(r2.ok, true);
  assert.deepEqual(r2.removed, []);
  assert.equal(r2.skipped.find((s) => s.name === 'events.jsonl.tmp-migrate-31337')?.why, 'unlink-failed');
});

test('cleanupStaleMigrateTemps 默认判活（process.kill 注入）：只有 ESRCH 判不存活并删除；EPERM/EIO/EINVAL/无 code/非对象异常一律保守保留', (t) => {
  const dir = tmp(t);
  // core-282 NOTE：候选 PID 动态避开测试进程自身——若进程恰为 4242，自身保护分支会提前跳过，测不到默认判活。
  const cand = process.pid === 4242 ? 4243 : 4242;
  const name = 'events.jsonl.tmp-migrate-' + cand;
  const f = path.join(dir, name);
  let thrown = null;
  t.mock.method(process, 'kill', () => { throw thrown; });
  const cases = [
    ['ESRCH', Object.assign(new Error('no such process'), { code: 'ESRCH' }), true],
    ['EPERM', Object.assign(new Error('operation not permitted'), { code: 'EPERM' }), false],
    ['EIO', Object.assign(new Error('i/o error'), { code: 'EIO' }), false],
    ['EINVAL', Object.assign(new Error('invalid argument'), { code: 'EINVAL' }), false],
    ['无 code 的 Error', new Error('plain'), false],
    ['字符串异常', 'boom', false],
    ['null 异常', null, false],
  ];
  for (const [label, val, shouldRemove] of cases) {
    fs.writeFileSync(f, 'candidate', 'utf8');
    thrown = val;
    // 不传 isPidAlive：走模块默认实现 → process.kill（已被注入）
    const res = cleanupStaleMigrateTemps(dir);
    assert.equal(res.ok, true, label);
    if (shouldRemove) {
      assert.deepEqual(res.removed, [name], label);
      assert.equal(fs.existsSync(f), false, `${label} → 删除`);
    } else {
      assert.deepEqual(res.removed, [], label);
      assert.equal(res.skipped.find((s) => s.name === name)?.why, 'owner-alive', label);
      assert.equal(fs.existsSync(f), true, `${label} → 保留`);
      assert.equal(fs.readFileSync(f, 'utf8'), 'candidate', label);
    }
  }
});

test('cleanupStaleMigrateTemps 只认 lstatSync：fsImpl 只有 statSync 时记 unsupported-fs 不删任何东西；有 lstatSync 时普通文件照删、symlink 不删', (t) => {
  const dir = tmp(t);
  const cand = process.pid === 4242 ? 4243 : 4242; // 同 core-282 NOTE：候选 PID 不得等于测试进程自身
  const plain = 'events.jsonl.tmp-migrate-' + cand;
  const link = 'link.tmp-migrate-' + cand;
  const target = 'target.txt';
  fs.writeFileSync(path.join(dir, target), 'original', 'utf8');
  fs.writeFileSync(path.join(dir, plain), 'candidate', 'utf8');
  fs.writeFileSync(path.join(dir, link), 'symlink-placeholder', 'utf8');
  // fsImpl 注入 symlink 语义（本机 Windows 可能无建真 symlink 权限，EPERM）：lstat 把 link 名报成符号链接；
  // 若错误地回落到 statSync（跟随链接），link 名会被报成普通文件 → 被 unlinkSync 删掉（旧缺陷）。
  const isLink = (p) => path.basename(String(p)) === link;
  const lstatStub = (p) => (isLink(p) ? { isFile: () => false, isSymbolicLink: () => true } : fs.lstatSync(p));
  const statStub = (p) => (isLink(p) ? { isFile: () => true, isSymbolicLink: () => false } : fs.statSync(p));

  // ① fsImpl 只有 statSync、没有 lstatSync：保守跳过，不删任何文件、不调用 unlinkSync
  const unlinkCalls1 = [];
  const statOnly = {
    readdirSync: (...a) => fs.readdirSync(...a),
    statSync: statStub,
    unlinkSync: (...a) => { unlinkCalls1.push(String(a[0])); return fs.unlinkSync(...a); },
  };
  assert.equal(Object.hasOwn(statOnly, 'lstatSync'), false);
  const r1 = cleanupStaleMigrateTemps(dir, { fsImpl: statOnly, isPidAlive: () => false });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.deepEqual(r1.removed, []);
  assert.deepEqual(unlinkCalls1, []);
  assert.equal(r1.skipped.find((s) => s.name === plain)?.why, 'unsupported-fs');
  assert.equal(r1.skipped.find((s) => s.name === link)?.why, 'unsupported-fs');
  assert.deepEqual(fs.readdirSync(dir).sort(), [link, plain, target].sort());
  assert.equal(fs.readFileSync(path.join(dir, target), 'utf8'), 'original');

  // ② 有 lstatSync：普通文件照删；lstat 报为 symlink 的 link 不删、目标文件不动
  const unlinkCalls2 = [];
  const withLstat = { ...fs, lstatSync: lstatStub, unlinkSync: (...a) => { unlinkCalls2.push(path.basename(String(a[0]))); return fs.unlinkSync(...a); } };
  const r2 = cleanupStaleMigrateTemps(dir, { fsImpl: withLstat, isPidAlive: () => false });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.deepEqual(r2.removed, [plain]);
  assert.deepEqual(unlinkCalls2, [plain], 'symlink 不传给 unlinkSync');
  assert.equal(fs.existsSync(path.join(dir, plain)), false);
  assert.equal(fs.existsSync(path.join(dir, link)), true);
  assert.equal(r2.skipped.find((s) => s.name === link)?.why, 'not-regular-file');
  assert.equal(fs.readFileSync(path.join(dir, target), 'utf8'), 'original');
});

test('真实 pid：applyLegacyImport 入口清掉已退出进程的陈旧 tmp（含 manifest 临时名），活进程的保留；本次 apply 正常、无残留', { timeout: 60000 }, async (t) => {
  const root = tmp(t);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([legacy('ev_a'), legacy('ev_b')]), 'utf8');
  const target = path.join(root, 'events.jsonl');
  // 一个已退出的进程（死 pid）
  const deadPid = spawnSync(process.execPath, ['-e', '0']).pid;
  let deadAlive = true; try { process.kill(deadPid, 0); } catch { deadAlive = false; }
  assert.equal(deadAlive, false, `子进程 ${deadPid} 退出后应确认不存活`);
  // 一个仍存活的进程（活 pid）
  const live = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
  t.after(() => { try { live.kill(); } catch { /* 忽略 */ } });
  await new Promise((resolve, reject) => { live.on('spawn', resolve); live.on('error', reject); });
  const livePid = live.pid;
  assert.notEqual(livePid, deadPid);
  const deadLedgerTmp = `${target}.tmp-migrate-${deadPid}`;
  const deadManifestTmp = `${target}.migration.json.tmp-migrate-${deadPid}`;
  const liveTmp = `${target}.tmp-migrate-${livePid}`;
  fs.writeFileSync(deadLedgerTmp, '半截旧候选', 'utf8');
  fs.writeFileSync(deadManifestTmp, '{"半截":true}', 'utf8');
  fs.writeFileSync(liveTmp, '活进程正在写', 'utf8');
  const keep = `${target}.bak-migrate-2026-12-21T00-00-00-000Z`; fs.writeFileSync(keep, '备份', 'utf8');
  const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(fs.existsSync(deadLedgerTmp), false, '死进程临时账本被清');
  assert.equal(fs.existsSync(deadManifestTmp), false, '死进程临时 manifest 被清');
  assert.equal(fs.existsSync(liveTmp), true, '活进程的 tmp 不删');
  assert.equal(fs.readFileSync(liveTmp, 'utf8'), '活进程正在写');
  assert.equal(fs.existsSync(keep), true, '备份不删');
  assert.equal(readEvents(target).length, 2);
  assert.equal(fs.existsSync(`${target}.migration.json`), true);
  // 本次 apply 的临时文件（自己的 pid）不留残余
  const leftovers = fs.readdirSync(root).filter((n) => n.includes('.tmp-migrate-') && n !== path.basename(liveTmp));
  assert.deepEqual(leftovers, []);
});

test('清理失败（readdir 抛错）不挡 apply；清理只发生在副本目录内（outside-copy 直接拒、不列目录不删）', (t) => {
  const root = tmp(t);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, rawOf([legacy('ev_a')]), 'utf8');
  const target = path.join(root, 'events.jsonl');
  const deadTmp = `${target}.tmp-migrate-99999999`; fs.writeFileSync(deadTmp, 'x');
  let readdirCalls = 0;
  const fsImpl = { ...fs, readdirSync: (...a) => { readdirCalls += 1; if (String(a[0]).includes('boom-dir')) throw new Error('injected-readdir'); return fs.readdirSync(...a); } };
  // 正常目录：readdir 被调过一次（清理入口）
  const ok = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL, fsImpl });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(readdirCalls, 1);
  // outside-copy：提前拒绝，不进入清理
  readdirCalls = 0;
  const outside = applyLegacyImport({ sourceFile: src, targetFile: path.join(os.tmpdir(), 'boom-dir.jsonl'), copyRoot: root, evaluations: EVAL, fsImpl });
  assert.deepEqual(outside, { ok: false, why: 'outside-copy' });
  assert.equal(readdirCalls, 0);
  // 清理 readdir 抛错（其余 fs 正常）：apply 继续成功
  const target2 = path.join(root, 'events2.jsonl');
  const fsImpl2 = { ...fs, readdirSync: () => { throw new Error('injected-readdir'); } };
  const ok2 = applyLegacyImport({ sourceFile: src, targetFile: target2, copyRoot: root, evaluations: EVAL, fsImpl: fsImpl2 });
  assert.equal(ok2.ok, true, JSON.stringify(ok2));
  assert.equal(readEvents(target2).length, 1);
});
