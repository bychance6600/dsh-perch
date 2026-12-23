import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPerchError } from '../../src/errors.js';
import { coldStart } from '../../tools/offline/replay.js';

/** 探针路径（唯一常量）：卡里定名 tools/replay-probe-rewrite.mjs；旧同名文件属于旧世界，这里不碰。 */
const PROBE = fileURLToPath(new URL('../../tools/replay-probe-rewrite.mjs', import.meta.url));

/** 临时样本目录，测试结束整体删掉。 */
function sampleDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-replay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 合成事件（只有 seq 是 readEvents 的硬要求，其余字段给得像真事件）。 */
const ev = (seq, ts) => ({
  id: `ev-fixture-${seq}`, seq, ts, turn_id: `t-fixture-${seq}`, type: 'utterance',
  body: `第 ${seq} 条合成事件`, source: { kind: 'her', person_id: null },
});

/** 事件数组 → 一行一条的 JSONL 文本（末尾带换行）。 */
const ledger = (events) => `${events.map((event) => JSON.stringify(event)).join('\n')}\n`;

/** 目录快照：相对路径 + 字节数（含子目录，用来证明「只读」）。 */
function tree(dir) {
  const out = [];
  const walk = (current, prefix) => {
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        out.push([`${rel}/`, 0]);
        walk(full, rel);
      } else {
        out.push([rel, statSync(full).size]);
      }
    }
  };
  walk(dir, '');
  return out;
}

const expectCode = (fn, code) => assert.throws(fn, (error) => {
  assert.ok(isPerchError(error));
  assert.equal(error.code, code);
  return true;
});

/** 跑一次探针子进程；不给 replayDir 时把 PERCH_REPLAY_DIR 从环境里删掉（不是设成空串）。 */
function runProbe({ cwd, replayDir } = {}) {
  const env = { ...process.env };
  if (replayDir === undefined) delete env.PERCH_REPLAY_DIR;
  else env.PERCH_REPLAY_DIR = replayDir;
  return spawnSync(process.execPath, [PROBE], { cwd, env, encoding: 'utf8', timeout: 30000 });
}

test('coldStart：三条事件 + identity.json → 条目数、末条 ts、身份原样', (t) => {
  const dir = sampleDir(t);
  const events = [ev(1, '2026-12-01T01:00:00.000Z'), ev(2, '2026-12-01T02:00:00.000Z'), ev(3, '2026-12-02T16:00:00.000Z')];
  writeFileSync(join(dir, 'events.jsonl'), ledger(events));
  const identity = { sample: 'core-065', owner: 'fixture', note: '合成样本，不含真实数据' };
  writeFileSync(join(dir, 'identity.json'), JSON.stringify(identity));
  assert.deepEqual(coldStart({ dir }), { entries: 3, lastTimestamp: '2026-12-02T16:00:00.000Z', identity });
});

test('coldStart：空账本（没有 events.jsonl）→ 0 / null / {}', (t) => {
  const dir = sampleDir(t);
  assert.deepEqual(coldStart({ dir }), { entries: 0, lastTimestamp: null, identity: {} });
});

test('coldStart：有 events、没有 identity.json → identity 为 {}', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'events.jsonl'), ledger([ev(1, '2026-12-01T01:00:00.000Z')]));
  assert.deepEqual(coldStart({ dir }), { entries: 1, lastTimestamp: '2026-12-01T01:00:00.000Z', identity: {} });
});

test('coldStart：identity.json 不是合法 JSON → E_LEDGER_PARSE', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'identity.json'), '{不是 JSON');
  expectCode(() => coldStart({ dir }), 'E_LEDGER_PARSE');
});

test('coldStart：identity 是数组 → E_LEDGER_PARSE', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'identity.json'), '["core-065"]');
  expectCode(() => coldStart({ dir }), 'E_LEDGER_PARSE');
});

test('coldStart：identity 是数字 → E_LEDGER_PARSE', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'identity.json'), '42');
  expectCode(() => coldStart({ dir }), 'E_LEDGER_PARSE');
});

test('coldStart：坏事件行 → E_LEDGER_PARSE', (t) => {
  const badJson = sampleDir(t);
  writeFileSync(join(badJson, 'events.jsonl'), `${JSON.stringify(ev(1, '2026-12-01T01:00:00.000Z'))}\n{坏行\n`);
  expectCode(() => coldStart({ dir: badJson }), 'E_LEDGER_PARSE');
  const noSeq = sampleDir(t);
  writeFileSync(join(noSeq, 'events.jsonl'), `${JSON.stringify({ id: 'ev-no-seq', ts: '2026-12-01T01:00:00.000Z' })}\n`);
  expectCode(() => coldStart({ dir: noSeq }), 'E_LEDGER_PARSE');
});

test('coldStart：dir 不是非空字符串 → E_BAD_ARGUMENT', () => {
  for (const dir of ['', null, undefined, 42]) expectCode(() => coldStart({ dir }), 'E_BAD_ARGUMENT');
  expectCode(() => coldStart(), 'E_BAD_ARGUMENT');
});

test('coldStart 只读：跑完前后文件列表与字节数不变', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'events.jsonl'), ledger([ev(1, '2026-12-01T01:00:00.000Z'), ev(2, '2026-12-01T02:00:00.000Z')]));
  writeFileSync(join(dir, 'identity.json'), JSON.stringify({ sample: 'core-065' }));
  const before = tree(dir);
  coldStart({ dir });
  coldStart({ dir });
  assert.deepEqual(tree(dir), before);
});

test('探针：cwd 里冷恢复，stdout 恰好一个 JSON 行、退出 0、不留文件', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'events.jsonl'), ledger([ev(1, '2026-12-01T01:00:00.000Z'), ev(2, '2026-12-01T03:00:00.000Z')]));
  writeFileSync(join(dir, 'identity.json'), JSON.stringify({ sample: 'core-065', owner: 'fixture' }));
  const before = tree(dir);
  const result = runProbe({ cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.ok(result.stdout.endsWith('\n'), 'stdout 末尾要有换行');
  const lines = result.stdout.split('\n').filter((line) => line !== '');
  assert.equal(lines.length, 1, `stdout 只许一个 JSON 行，实际：${JSON.stringify(result.stdout)}`);
  assert.deepEqual(JSON.parse(lines[0]), {
    entries: 2, lastTimestamp: '2026-12-01T03:00:00.000Z', identity: { sample: 'core-065', owner: 'fixture' },
  });
  assert.deepEqual(tree(dir), before);
});

test('探针：PERCH_REPLAY_DIR 优先于 cwd', (t) => {
  const envDir = sampleDir(t);
  writeFileSync(join(envDir, 'events.jsonl'), ledger([ev(1, '2026-12-02T10:00:00.000Z')]));
  writeFileSync(join(envDir, 'identity.json'), JSON.stringify({ sample: 'from-env' }));
  const cwdDir = sampleDir(t); // 空目录：真按 cwd 读会得到 0 / null / {}
  const result = runProbe({ cwd: cwdDir, replayDir: envDir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    entries: 1, lastTimestamp: '2026-12-02T10:00:00.000Z', identity: { sample: 'from-env' },
  });
  assert.deepEqual(readdirSync(cwdDir), [], '探针不许在 cwd 里建目录或写文件');
});

test('探针：坏账本 → 退出码非 0、stdout 是 { error: E_LEDGER_PARSE }、不吐栈', (t) => {
  const dir = sampleDir(t);
  writeFileSync(join(dir, 'events.jsonl'), '{坏行\n');
  const result = runProbe({ cwd: dir });
  assert.notEqual(result.status, 0);
  assert.ok(result.stdout.endsWith('\n'), 'stdout 末尾要有换行');
  const lines = result.stdout.split('\n').filter((line) => line !== '');
  assert.equal(lines.length, 1, `stdout 只许一个 JSON 行，实际：${JSON.stringify(result.stdout)}`);
  const out = JSON.parse(lines[0]);
  assert.deepEqual(Object.keys(out).sort(), ['error', 'message']);
  assert.equal(out.error, 'E_LEDGER_PARSE');
  assert.equal(typeof out.message, 'string');
  assert.ok(out.message.length > 0);
  assert.ok(!result.stdout.includes('    at '), 'stdout 里不许有异常栈');
  assert.ok(!/PerchError/.test(result.stdout));
  assert.ok(!result.stderr.includes('    at '), 'stderr 里也不许有异常栈');
});
