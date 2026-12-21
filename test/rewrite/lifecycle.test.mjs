import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { spawn } from 'node:child_process';
import { createLogger } from '../../src/log.js';
import { detectPreviousRun, markCleanExit, markRunning, reportUnclean } from '../../src/lifecycle.js';

const LIFECYCLE_URL = new URL('../../src/lifecycle.js', import.meta.url).href;

const tmp = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-life-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
const logsDir = (root) => path.join(root, 'logs');
const markerOf = (root) => path.join(logsDir(root), 'running.json');
const NOW = () => new Date('2026-12-14T06:30:00.000Z');
const isIo = (error) => {
  assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
  assert.equal(error.code, 'E_IO');
  return true;
};

test('markRunning 建 logs 目录并写下可解析的 pid / startedAt / instanceId（每次启动实例 id 唯一）', (t) => {
  const root = path.join(tmp(t), 'deep', 'nested', 'home'); // 顺带验递归建目录
  const written = markRunning({ root, now: NOW, pid: 4321 });
  // core-242：标记多了独立实例身份 instanceId（随机 UUID），pid/startedAt 口径不变。
  assert.match(written.instanceId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.deepEqual({ pid: written.pid, startedAt: written.startedAt }, { pid: 4321, startedAt: '2026-12-14T06:30:00.000Z' });

  const file = markerOf(root);
  assert.equal(fs.existsSync(file), true, '标记文件该真的落盘');
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(record, written, '落盘内容与返回值一致（含 instanceId）');
  assert.equal(record.pid, 4321);
  assert.ok(Number.isFinite(Date.parse(record.startedAt)), 'startedAt 必须能被 Date.parse');

  // 默认 pid 是当前进程；同 pid 同 now 的第二次启动得到不同的 instanceId
  const second = markRunning({ root, now: NOW });
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.pid, process.pid);
  assert.equal(second.startedAt, written.startedAt);
  assert.notEqual(second.instanceId, written.instanceId, '同进程同毫秒的两次启动仍能区分');
});

test('markRunning 写不进去抛 E_IO（不是别的码）', (t) => {
  const root = tmp(t);
  fs.writeFileSync(logsDir(root), 'logs 是个同名文件');
  assert.throws(() => markRunning({ root, now: NOW, pid: 1 }), isIo);
});

test('markCleanExit 删掉标记；本来没有也算成功，重复调用不抛', (t) => {
  const root = tmp(t);
  markRunning({ root, now: NOW, pid: 1 });
  assert.equal(markCleanExit({ root }), true);
  assert.equal(fs.existsSync(markerOf(root)), false);
  assert.equal(markCleanExit({ root }), true, '本来不存在也算成功');
  assert.equal(markCleanExit({ root }), true, '重复调用不抛');

  // 标记位置被一个同名目录占着：force 只忽略「不存在」，删不掉就得抛 E_IO。
  const blocked = tmp(t);
  fs.mkdirSync(markerOf(blocked), { recursive: true });
  assert.throws(() => markCleanExit({ root: blocked }), isIo);
});

test('markCleanExit 带 expect：只删归属匹配的标记；同进程同毫秒（pid+startedAt 相同）靠 instanceId 区分，不误删接管者', (t) => {
  const root = tmp(t);
  // 确定性碰撞：同一 pid、同一冻结时刻，两次 markRunning 的 pid+startedAt 逐字相同。
  const first = markRunning({ root, now: NOW, pid: 4321 });
  const second = markRunning({ root, now: NOW, pid: 4321 });
  assert.equal(first.pid, second.pid);
  assert.equal(first.startedAt, second.startedAt);
  assert.notEqual(first.instanceId, second.instanceId, '实例 id 独立于 pid+startedAt');
  assert.deepEqual(JSON.parse(fs.readFileSync(markerOf(root), 'utf8')), second);

  // 旧实例按自己的 expect 清理：三项对不上 → false，新实例标记原样保留。
  assert.equal(markCleanExit({ root, expect: first }), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(markerOf(root), 'utf8')), second, '旧实例不得删掉新实例的标记');
  // 只伪造 pid+startedAt（缺 instanceId / instanceId 不同）同样删不走。
  assert.equal(markCleanExit({ root, expect: { pid: second.pid, startedAt: second.startedAt, instanceId: 'another-instance' } }), false);
  assert.equal(markCleanExit({ root, expect: { pid: second.pid, startedAt: second.startedAt } }), false);
  assert.equal(fs.existsSync(markerOf(root)), true);

  // 真正的主人清理：删掉，再删一次（不存在）仍算成功。
  assert.equal(markCleanExit({ root, expect: second }), true);
  assert.equal(fs.existsSync(markerOf(root)), false);
  assert.equal(markCleanExit({ root, expect: second }), true, '本来不存在也算干净');

  // 标记内容读不懂：无法判定归属 → 不删，返回 false。
  fs.mkdirSync(logsDir(root), { recursive: true });
  fs.writeFileSync(markerOf(root), '{ 半截', 'utf8');
  assert.equal(markCleanExit({ root, expect: second }), false);
  assert.equal(fs.existsSync(markerOf(root)), true);
  // 锁定文件不残留：成功路径释放锁，别的进程还能立刻拿到。
  fs.rmSync(markerOf(root), { force: true });
  assert.equal(fs.existsSync(`${markerOf(root)}.lock`), false);
  const third = markRunning({ root, now: NOW, pid: 4321 });
  assert.equal(markCleanExit({ root, expect: third }), true);
  assert.equal(fs.existsSync(`${markerOf(root)}.lock`), false, '互斥锁用完即释放');
});

test('detectPreviousRun：没有标记 = 干净，有标记 = unclean 带 pid/startedAt，坏 JSON = unreadable，且不删文件', (t) => {
  const root = tmp(t);
  assert.deepEqual(detectPreviousRun({ root }), { unclean: false }, '第一次跑：连 logs 目录都没有');

  markRunning({ root, now: NOW, pid: 991 });
  assert.deepEqual(detectPreviousRun({ root }), {
    unclean: true,
    pid: 991,
    startedAt: '2026-12-14T06:30:00.000Z',
  });

  fs.writeFileSync(markerOf(root), '{ 这不是 JSON ');
  assert.deepEqual(detectPreviousRun({ root }), { unclean: true, reason: 'unreadable' });
  assert.equal(fs.existsSync(markerOf(root)), true, 'detectPreviousRun 不删文件，谁读谁不负责清');
});

test('detectPreviousRun 永不抛：内容不是对象 / 空文件 / 根本身是文件，都只回一个结果对象', (t) => {
  const root = tmp(t);
  fs.mkdirSync(logsDir(root), { recursive: true });
  for (const text of ['42', '"pid:1"', 'null', '[]', '']) {
    fs.writeFileSync(markerOf(root), text);
    assert.deepEqual(detectPreviousRun({ root }), { unclean: true, reason: 'unreadable' }, `内容 ${JSON.stringify(text)}`);
  }

  const asFile = path.join(tmp(t), 'home');
  fs.writeFileSync(asFile, 'root 是个同名文件');
  assert.deepEqual(detectPreviousRun({ root: asFile }), { unclean: false }, '标记根本读不到 = 当没有');
});

test('reportUnclean：干净时不写日志，不干净时写 1 行 warn（E_CRASH / start.unclean）', (t) => {
  const root = tmp(t);
  const calls = [];
  const logger = { warn: (event, input) => { calls.push({ event, input }); return true; } };

  assert.deepEqual(reportUnclean({ root, logger }), { unclean: false });
  assert.equal(calls.length, 0, '干净时一行都不写');

  markRunning({ root, now: NOW, pid: 777 });
  assert.deepEqual(reportUnclean({ root, logger }), { unclean: true, pid: 777, startedAt: '2026-12-14T06:30:00.000Z' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].event, 'start.unclean');
  assert.equal(calls[0].input.code, 'E_CRASH');
  assert.deepEqual(calls[0].input.ctx, { previousPid: 777, startedAt: '2026-12-14T06:30:00.000Z' });

  fs.writeFileSync(markerOf(root), 'half');
  reportUnclean({ root, logger });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].input.ctx, { reason: 'unreadable' });
  assert.equal(calls[1].input.code, 'E_CRASH');
});

test('reportUnclean 接真 logger 时，那行 warn 真的落进 perch.log', (t) => {
  const root = tmp(t);
  markRunning({ root, now: NOW, pid: 555 });
  reportUnclean({ root, logger: createLogger({ root, component: 'lifecycle', now: NOW }) });
  const lines = fs.readFileSync(path.join(logsDir(root), 'perch.log'), 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 1);
  const line = JSON.parse(lines[0]);
  assert.equal(line.level, 'warn');
  assert.equal(line.component, 'lifecycle');
  assert.equal(line.event, 'start.unclean');
  assert.equal(line.code, 'E_CRASH');
  assert.equal(line.ctx.previousPid, 555);
});

// ── harden-th（TH-245-01）：运行标记锁的陈旧回收 / 释放同样走回收守卫（`${lock}.reap` 目录） ──────────────

test('TH-245-01 陈旧锁与陈旧守卫回收：死 pid 的旧锁 + 超龄的残留守卫都能被回收，之后正常建标记、两把锁都不残留', (t) => {
  const root = tmp(t);
  fs.mkdirSync(logsDir(root), { recursive: true });
  const lock = `${markerOf(root)}.lock`;
  const reap = `${lock}.reap`;
  // 别人崩溃留下的旧锁（死 pid）：不变量=旧锁不删掉新锁、守卫残留能自愈。
  fs.writeFileSync(lock, JSON.stringify({ pid: 999999, at: Date.now() - 60_000, token: 'dead-old' }));
  fs.mkdirSync(reap);
  fs.writeFileSync(path.join(reap, 'owner'), JSON.stringify({ pid: 999998, ts: Date.now() - 60_000, token: 'stale-guard' }));
  const written = markRunning({ root, now: NOW, pid: 1234 });
  assert.equal(fs.existsSync(markerOf(root)), true);
  assert.equal(JSON.parse(fs.readFileSync(markerOf(root), 'utf8')).instanceId, written.instanceId);
  assert.equal(fs.existsSync(lock), false, '主锁不残留');
  assert.equal(fs.existsSync(reap), false, '回收守卫不残留');
  assert.equal(markCleanExit({ root, expect: written }), true);
  assert.equal(fs.existsSync(markerOf(root)), false);
});

test('TH-245-01 并发：6 个子进程各 12 轮同时 markRunning / markCleanExit 同一个 root —— 不超时、不误删别人的新锁，结束后锁与守卫都不残留', async (t) => {
  const root = tmp(t);
  const code = [
    `import { markRunning, markCleanExit } from ${JSON.stringify(LIFECYCLE_URL)};`,
    'const root = process.env.LC_ROOT;',
    'const rounds = Number(process.env.LC_ROUNDS);',
    'const startAt = Number(process.env.LC_START || 0);',
    'while (Date.now() < startAt) { /* 墙钟对齐：同一时刻冲锁 */ }',
    'for (let i = 0; i < rounds; i += 1) {',
    '  const mine = markRunning({ root });',
    '  markCleanExit({ root, expect: mine });',
    '}',
  ].join('\n');
  const workers = 6;
  const rounds = 12;
  const startAt = Date.now() + 500;
  const jobs = Array.from({ length: workers }, (_, i) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      env: { ...process.env, LC_ROOT: root, LC_ROUNDS: String(rounds), LC_START: String(startAt) },
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let err = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { err += chunk; });
    t.after(() => { if (child.exitCode === null) { try { child.kill(); } catch { /* 已退出 */ } } });
    child.on('close', (exitCode, signal) => resolve({ i, exitCode, signal, err }));
  }));
  const results = await Promise.all(jobs);
  for (const r of results) assert.equal(r.exitCode, 0, `子进程 ${r.i} 失败：${r.err}`);
  const lock = `${markerOf(root)}.lock`;
  assert.equal(fs.existsSync(lock), false, '运行标记互斥锁不残留');
  assert.equal(fs.existsSync(`${lock}.reap`), false, '回收守卫不残留');
  const marker = markerOf(root);
  if (fs.existsSync(marker)) {
    // 并发交错下最后可能留下某个实例的标记（它还没来得及退出）：必须是完整、可解析的一份，不能是半截。
    const rec = JSON.parse(fs.readFileSync(marker, 'utf8'));
    assert.equal(typeof rec.instanceId, 'string');
    assert.equal(typeof rec.pid, 'number');
    assert.ok(Number.isFinite(Date.parse(rec.startedAt)));
  }
  assert.equal(fs.existsSync(`${marker}.lock.tmp`), false);
});

test('补审 core-278：拿不到回收守卫（owner 写不进）→ 立即按 ELOCKTIMEOUT 失败，不反复回收/继续获取，不建标记', (t) => {
  const root = tmp(t);
  fs.mkdirSync(logsDir(root), { recursive: true });
  const lock = `${markerOf(root)}.lock`;
  const reap = `${lock}.reap`;
  const owner = path.join(reap, 'owner');
  const staleRaw = JSON.stringify({ pid: 999999, at: Date.now() - 60_000, token: 'dead-old' });
  fs.writeFileSync(lock, staleRaw);
  const realWriteFileSync = fs.writeFileSync;
  let guardOwnerWrites = 0;
  fs.writeFileSync = function (p, ...rest) {
    if (path.resolve(String(p)) === path.resolve(owner)) {
      guardOwnerWrites += 1;
      const e = new Error('ENOSPC: 合成守卫 owner 写不进');
      e.code = 'ENOSPC';
      throw e;
    }
    return realWriteFileSync.call(fs, p, ...rest);
  };
  const t0 = Date.now();
  let caught = null;
  try {
    markRunning({ root, now: NOW, pid: 1234 });
  } catch (error) {
    caught = error;
  } finally {
    fs.writeFileSync = realWriteFileSync;
  }
  const elapsed = Date.now() - t0;
  assert.ok(caught !== null && isPerchError(caught), `应抛 PerchError，实际 ${caught}`);
  assert.equal(caught.code, 'E_IO');
  assert.equal(caught.cause?.code, 'ELOCKTIMEOUT', '守卫拿不到必须走统一锁超时');
  assert.equal(guardOwnerWrites, 1, '拿不到守卫不得继续回收/重试获取');
  assert.ok(elapsed < 1000, `应在拿不到守卫时立即失败，实际 ${elapsed}ms`);
  assert.equal(fs.existsSync(markerOf(root)), false, '不得继续建标记');
  assert.equal(fs.readFileSync(lock, 'utf8'), staleRaw, '守卫没拿到，旧锁不得被删');
  assert.equal(fs.existsSync(reap), false, '自己建的空守卫目录应清掉，不残留');
});
