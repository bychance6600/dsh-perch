import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { PerchError } from '../../src/errors.js';
import { runSelfCheck } from '../../src/selfcheck.js';

const tmp = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-self-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
};
const logsDir = (root) => path.join(root, 'logs');
const byId = (result, id) => result.checks.find((item) => item.id === id);
const oneLine = (why) => {
  assert.equal(typeof why, 'string');
  assert.ok(why.length > 0, '失败项必须给一句 why');
  assert.ok(!why.includes('\n'), 'why 只许一句');
  assert.ok(!why.includes('    at '), 'why 不许吐 stack');
};

test('正常 root：三项全 true、ok 为 true，探针文件删干净，日志真写了一行', (t) => {
  const root = tmp(t);
  const result = runSelfCheck({ root, readConfig: () => ({ window: 'late' }) });

  assert.deepEqual(result.checks.map((item) => item.id), ['data-dir', 'config', 'logs']);
  assert.equal(result.ok, true);
  for (const item of result.checks) {
    assert.equal(item.ok, true, `${item.id} 该通过（why=${item.why}）`);
    assert.equal(item.why, '');
  }

  assert.deepEqual(
    fs.readdirSync(root).filter((name) => name.startsWith('.selfcheck-probe')),
    [],
    '探针文件该删掉',
  );
  const line = JSON.parse(fs.readFileSync(path.join(logsDir(root), 'perch.log'), 'utf8').trimEnd());
  assert.equal(line.component, 'selfcheck');
  assert.equal(line.event, 'logs.probe');
});

test('root 是同名文件：data-dir 单项 false，其余项照跑完（不抛、不短路）', (t) => {
  const root = path.join(tmp(t), 'home');
  fs.writeFileSync(root, 'root 是个同名文件');
  const result = runSelfCheck({ root });

  assert.equal(result.ok, false);
  assert.equal(result.checks.length, 3, '三项都要有结果');
  assert.equal(byId(result, 'data-dir').ok, false);
  oneLine(byId(result, 'data-dir').why);
  assert.equal(byId(result, 'config').ok, true, '目录坏了不该影响配置项');
  assert.equal(byId(result, 'logs').ok, false);
  oneLine(byId(result, 'logs').why);
});

test('config 项：抛 E_CONFIG / 返回非对象 → false 且 why 是码；其它项不受影响', (t) => {
  const root = tmp(t);

  const throwing = runSelfCheck({
    root,
    readConfig: () => { throw new PerchError('E_CONFIG', '配置文件读不出来'); },
  });
  assert.equal(throwing.ok, false);
  assert.equal(byId(throwing, 'config').ok, false);
  assert.equal(byId(throwing, 'config').why, 'E_CONFIG');
  assert.equal(byId(throwing, 'data-dir').ok, true);
  assert.equal(byId(throwing, 'logs').ok, true);

  for (const value of [null, 'not-an-object', 42, []]) {
    const result = runSelfCheck({ root, readConfig: () => value });
    assert.equal(byId(result, 'config').ok, false, `返回 ${JSON.stringify(value)} 该判失败`);
    assert.equal(byId(result, 'config').why, 'E_CONFIG');
    assert.equal(byId(result, 'data-dir').ok, true);
    assert.equal(byId(result, 'logs').ok, true);
  }

  const plain = runSelfCheck({ root, readConfig: () => { throw new Error('底下的实现炸了'); } });
  assert.equal(byId(plain, 'config').why, 'E_INTERNAL', '普通错误按 describeError 报 E_INTERNAL');
  assert.ok(!byId(plain, 'config').why.includes('炸了'), 'why 只要码，不吐 message 与 stack');
});

test('logs 项失败（root/logs 是同名文件）→ false 且不抛', (t) => {
  const root = tmp(t);
  fs.writeFileSync(logsDir(root), 'logs 是个同名文件');
  const result = runSelfCheck({ root });

  assert.equal(result.ok, false);
  assert.equal(byId(result, 'logs').ok, false);
  oneLine(byId(result, 'logs').why);
  assert.equal(byId(result, 'data-dir').ok, true, '日志写不进去不该牵连目录项');
  assert.equal(byId(result, 'config').ok, true);
});

test('runSelfCheck 永不抛：不给参数 / root 是怪值 / readConfig 不是函数', (t) => {
  for (const options of [undefined, {}, { root: 42 }, { root: null, readConfig: null }]) {
    const result = runSelfCheck(options);
    assert.equal(result.checks.length, 3);
    assert.equal(typeof result.ok, 'boolean');
  }
  const result = runSelfCheck({ root: tmp(t) });
  assert.equal(result.ok, true, 'readConfig 默认给空对象，算是能读');
});
