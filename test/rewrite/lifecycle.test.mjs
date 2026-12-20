import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { createLogger } from '../../src/log.js';
import { detectPreviousRun, markCleanExit, markRunning, reportUnclean } from '../../src/lifecycle.js';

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
