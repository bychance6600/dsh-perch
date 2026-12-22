import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPerchError } from '../../src/errors.js';
import { assertInsideWorkspace, isInsideWorkspace, pathsFor, provisionHome } from '../../src/home.js';

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-home-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const NOW = () => new Date('2026-12-14T06:30:00.000Z');
const ISO = '2026-12-14T06:30:00.000Z';
const DIRS = ['ledger', 'derived', 'index', 'snapshots', 'memory', 'workspace', 'media', 'logs', 'backups'];
const isBadArg = (error) => {
  assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
  assert.equal(error.code, 'E_BAD_ARGUMENT');
  return true;
};
const isIo = (error) => {
  assert.ok(isPerchError(error), `应抛 PerchError，实际 ${error}`);
  assert.equal(error.code, 'E_IO');
  return true;
};

test('pathsFor：各路径按图纸第 15 条拼对、全是绝对路径、对象冻结', (t) => {
  const base = path.join(tmp(t), 'perch');
  const p = pathsFor(base);
  const expected = {
    root: base,
    ledger: path.join(base, 'ledger'),
    events: path.join(base, 'ledger', 'events.jsonl'),
    anchor: path.join(base, 'ledger', 'anchor.json'),
    derived: path.join(base, 'derived'),
    derivedState: path.join(base, 'derived', 'state.json'),
    index: path.join(base, 'derived', 'index'),
    snapshots: path.join(base, 'derived', 'snapshots'),
    config: path.join(base, 'config.json'),
    memory: path.join(base, 'memory'),
    profile: path.join(base, 'memory', 'profile.json'),
    commitments: path.join(base, 'memory', 'commitments.json'),
    workspace: path.join(base, 'workspace'),
    media: path.join(base, 'media'),
    logs: path.join(base, 'logs'),
    backups: path.join(base, 'backups'),
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(p[key], value, key);
    assert.equal(path.isAbsolute(p[key]), true, `${key} 必须是绝对路径`);
  }
  assert.equal(Object.isFrozen(p), true);
  // 相对 root 也 resolve 成绝对路径
  assert.equal(pathsFor(path.relative(process.cwd(), base)).root, path.resolve(base));
});

test('新 root：建出全部目录 + config.json，created 记全（root、9 个目录、config）', (t) => {
  const root = path.join(tmp(t), 'home');
  const result = provisionHome({ root, now: NOW });
  const p = pathsFor(root);

  assert.equal(result.root, p.root);
  assert.deepEqual(result.paths, p);
  assert.deepEqual(result.config, { version: 1, createdAt: ISO });
  assert.deepEqual(JSON.parse(fs.readFileSync(p.config, 'utf8')), { version: 1, createdAt: ISO });

  for (const key of DIRS) {
    assert.equal(fs.statSync(p[key]).isDirectory(), true, `${key} 应是目录`);
  }
  assert.deepEqual(result.created, [p.root, ...DIRS.map((key) => p[key]), p.config]);
});

test('多级新 root（<tmp>/a/b，a 也不存在）：created 仍含 root 与全部 9 个目录 + config，第二次为空', (t) => {
  const root = path.join(tmp(t), 'a', 'b');
  const p = pathsFor(root);
  const first = provisionHome({ root, now: NOW });
  assert.equal(fs.existsSync(root), true);
  assert.deepEqual(first.created, [p.root, ...DIRS.map((key) => p[key]), p.config]);
  for (const key of DIRS) {
    assert.equal(fs.statSync(p[key]).isDirectory(), true, `${key} 应是目录`);
  }
  const second = provisionHome({ root, now: NOW });
  assert.deepEqual(second.created, []);
});

test('不预建空文件冒充记忆：profile / commitments / derivedState / events 都不存在', (t) => {
  const root = path.join(tmp(t), 'home');
  const { paths } = provisionHome({ root, now: NOW });
  for (const key of ['profile', 'commitments', 'derivedState', 'events']) {
    assert.equal(fs.existsSync(paths[key]), false, `${key} 不该被预建`);
  }
  assert.deepEqual(fs.readdirSync(paths.memory), []);
  assert.deepEqual(fs.readdirSync(paths.derived).sort(), ['index', 'snapshots']);
  assert.deepEqual(fs.readdirSync(paths.workspace), []);
});

test('幂等：第二次 created 为空、config 字节不变、不再调用 now()', (t) => {
  const root = path.join(tmp(t), 'home');
  const first = provisionHome({ root, now: NOW });
  const before = fs.readFileSync(first.paths.config);
  let calls = 0;
  const second = provisionHome({
    root,
    now: () => { calls += 1; return new Date('2030-01-01T00:00:00.000Z'); },
  });
  assert.deepEqual(second.created, []);
  assert.deepEqual(fs.readFileSync(second.paths.config), before);
  assert.deepEqual(second.config, { version: 1, createdAt: ISO });
  assert.equal(calls, 0, '已有 config 时不该再调 now()');
});

test('已有自定义 config → 原样保留，不覆盖、不改字节，created 不含 config', (t) => {
  const root = path.join(tmp(t), 'home');
  const p = pathsFor(root);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(p.config, '{"x":1}', 'utf8');

  const result = provisionHome({ root, now: NOW });
  assert.equal(fs.readFileSync(p.config, 'utf8'), '{"x":1}');
  assert.deepEqual(result.config, { x: 1 });
  assert.equal(result.created.includes(p.config), false);
  assert.equal(result.created.includes(p.root), false, 'root 本来就在，不算新建');
  for (const key of DIRS) {
    assert.equal(fs.statSync(result.paths[key]).isDirectory(), true, key);
  }
});

test('root 不是非空字符串 → E_BAD_ARGUMENT', () => {
  for (const root of ['', '   ', null, undefined, 42, {}, []]) {
    assert.throws(() => provisionHome({ root, now: NOW }), isBadArg, `root=${String(root)}`);
  }
  assert.throws(() => provisionHome(), isBadArg);
  assert.throws(() => pathsFor(''), isBadArg);
});

test('写失败抛 E_IO：root 被同名文件占着', (t) => {
  const root = path.join(tmp(t), 'home');
  fs.writeFileSync(root, '占位');
  assert.throws(() => provisionHome({ root, now: NOW }), isIo);
});

test('isInsideWorkspace：workspace 自身与内部为 true；.. 逃逸 / 外部绝对 / 兄弟前缀都 false', (t) => {
  const root = path.join(tmp(t), 'home');
  const p = pathsFor(root);

  assert.equal(isInsideWorkspace(root, p.workspace), true);
  assert.equal(isInsideWorkspace(root, path.join(p.workspace, 'a', 'b.txt')), true);
  assert.equal(isInsideWorkspace(root, path.join(p.workspace, '..', 'ledger', 'x')), false);
  assert.equal(isInsideWorkspace(root, path.join(p.workspace, '..')), false);
  assert.equal(isInsideWorkspace(root, path.join(tmp(t), 'outside.txt')), false);
  assert.equal(isInsideWorkspace(root, p.ledger), false);
  assert.equal(isInsideWorkspace(root, p.config), false);
  assert.equal(isInsideWorkspace(root, path.join(root, 'workspace2', 'a')), false);

  // 还没 provision、路径都不存在时也能判
  assert.equal(isInsideWorkspace(root, path.join(p.workspace, 'a.txt')), true);
  // 非字符串参数不算界内，但不抛
  assert.equal(isInsideWorkspace(root, ''), false);
  assert.equal(isInsideWorkspace(root, 42), false);
  assert.equal(isInsideWorkspace('', p.workspace), false);
});

test('assertInsideWorkspace：界内返回 true 不抛；越界抛 E_BAD_ARGUMENT', (t) => {
  const root = path.join(tmp(t), 'home');
  const { paths } = provisionHome({ root, now: NOW });
  assert.equal(assertInsideWorkspace(root, paths.workspace), true);
  assert.equal(assertInsideWorkspace(root, path.join(paths.workspace, 'note.txt')), true);

  const outside = [
    paths.ledger,
    paths.config,
    path.join(paths.workspace, '..', 'config.json'),
    path.join(root, 'workspace2', 'a'),
    path.join(tmp(t), 'elsewhere'),
  ];
  for (const target of outside) {
    assert.throws(() => assertInsideWorkspace(root, target), isBadArg, target);
  }
});

test('软链逃逸（建不了链就跳过）：workspace 里指向 ledger 的链接不算界内', (t) => {
  const root = path.join(tmp(t), 'home');
  const { paths } = provisionHome({ root, now: NOW });
  const link = path.join(paths.workspace, 'escape');
  try {
    fs.symlinkSync(paths.ledger, link, 'dir');
  } catch (error) {
    t.skip(`当前环境建不了软链（${error.code ?? error.message}），跳过该子判据`);
    return;
  }
  assert.equal(isInsideWorkspace(root, link), false, '链接本身解析到 ledger，越界');
  assert.equal(isInsideWorkspace(root, path.join(link, 'events.jsonl')), false, '经链接指向 ledger 下的路径，越界');
  assert.throws(() => assertInsideWorkspace(root, path.join(link, 'events.jsonl')), isBadArg);
});
