// T-105 v2：readEvents 的按账本版本增量读缓存（spec-ledger-latency@2）。
// 所有对话读取路径（continuity / perch_recall / perch_diary / taint 写路等）都经由它，
// 这份测试钉住「warm/追加不整本读、语义不变、失配失效」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync, statSync } from 'node:fs';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readEvents, readEventsFileCacheStats, clearReadEventsFileCache } from '../../src/ledgerread.js';

const line = (seq, id) => JSON.stringify({ seq, id, type: 'think', body: id });
const mk = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-readcache-'));
  t.after(() => { clearReadEventsFileCache(); });
  const file = join(dir, 'events.jsonl');
  writeFileSync(file, `${line(1, 'a')}\n${line(2, 'b')}\n`);
  clearReadEventsFileCache();
  return file;
};

test('readEvents warm 命中：不重读、返回独立数组、改返回值不污染缓存', (t) => {
  const file = mk(t);
  const a = readEvents(file);
  assert.equal(a.length, 2);
  const s1 = readEventsFileCacheStats();
  assert.equal(s1.fullReads, 1);
  const b = readEvents(file);
  assert.deepEqual(b.map((e) => e.id), ['a', 'b']);
  assert.notEqual(a, b, '每次返回独立浅拷贝，防调用方改到共享数组');
  a.push({ seq: 99, id: 'mutated' });
  const c = readEvents(file);
  assert.deepEqual(c.map((e) => e.id), ['a', 'b']);
  const s2 = readEventsFileCacheStats();
  assert.equal(s2.fullReads, 1);
  assert.equal(s2.hits, 2);
});

test('纯追加只读新增字节：新事件立刻可见，旧缓存不被整本重读', (t) => {
  const file = mk(t);
  readEvents(file);
  const before = readEventsFileCacheStats();
  appendFileSync(file, `${line(3, 'c')}\n`);
  const ev = readEvents(file);
  assert.deepEqual(ev.map((e) => e.id), ['a', 'b', 'c']);
  const after = readEventsFileCacheStats();
  assert.equal(after.fullReads, before.fullReads, '追加不应整本重读');
  assert.equal(after.appendReads, before.appendReads + 1);
  assert.equal(after.bytesAppended, before.bytesAppended + Buffer.byteLength(`${line(3, 'c')}\n`));
  // 下一次同版本应直接命中
  readEvents(file);
  assert.equal(readEventsFileCacheStats().hits, after.hits + 1);
});

test('追加坏 JSON / 半行：回落原口径抛 E_LEDGER_PARSE，不返回旧视图', (t) => {
  const file = mk(t);
  readEvents(file);
  appendFileSync(file, '{"seq":3,"id":"broken"\n');
  assert.throws(() => readEvents(file), /E_LEDGER_PARSE|JSON 解析失败/);
  appendFileSync(file, '\n');
  // 补成完整行后仍可读；JSON 坏这一行仍会抛（与原 readEvents 一致）
  assert.throws(() => readEvents(file));
});

test('同大小改写 / 截短 / 重新创建：不是纯追加，整份重读而不是返回旧数组', (t) => {
  const file = mk(t);
  assert.deepEqual(readEvents(file).map((e) => e.id), ['a', 'b']);
  writeFileSync(file, `${line(1, 'a')}\n${line(2, 'z')}\n`); // 同长度替换
  assert.deepEqual(readEvents(file).map((e) => e.id), ['a', 'z']);
  writeFileSync(file, `${line(1, 'q')}\n`); // 截短
  assert.deepEqual(readEvents(file).map((e) => e.id), ['q']);
  try { writeFileSync(file, ''); } catch { /* 忽略 */ }
  assert.deepEqual(readEvents(file), []);
});

test('空账本→首次追加：读得到第一条；不存在的文件返回 [] 且不缓存陈旧内容', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-readcache-'));
  t.after(() => clearReadEventsFileCache());
  const file = join(dir, 'events.jsonl');
  clearReadEventsFileCache();
  assert.deepEqual(readEvents(file), []);
  writeFileSync(file, `${line(1, 'first')}\n`);
  assert.deepEqual(readEvents(file).map((e) => e.id), ['first']);
  clearReadEventsFileCache(file);
  assert.deepEqual(readEvents(file).map((e) => e.id), ['first']);
});

test('冷读期间文件又追加：缓存大小取实际读到的字节数，下一次读不重复事件', (t) => {
  const file = mk(t);
  const orig = fs.readFileSync;
  let armed = true;
  fs.readFileSync = function patched(...args) {
    if (armed && args[0] === file) {
      armed = false;
      appendFileSync(file, `${line(3, 'c')}\n`); // 模拟 stat 之后、整本读之前另一写者追加
      return orig.apply(this, args); // 这次读到的已经是 a,b,c 三行
    }
    return orig.apply(this, args);
  };
  t.after(() => { fs.readFileSync = orig; });
  const first = readEvents(file);
  assert.deepEqual(first.map((e) => e.id), ['a', 'b', 'c']);
  const second = readEvents(file);
  assert.deepEqual(second.map((e) => e.id), ['a', 'b', 'c'], '不能把已读到的 c 再增量一次');
});

test('等长原地改写后变大（同 inode、前缀已变）：旧区间首尾指纹不一致 → 整本重读，不拼旧前缀', (t) => {
  const file = mk(t);
  const oldIds = Array.from({ length: 10 }, (_, i) => `old-${String(i + 1).padStart(2, '0')}`);
  const newIds = oldIds.map((id) => id.replace('old', 'new'));
  writeFileSync(file, oldIds.map((id, i) => line(i + 1, id)).join('\n') + '\n');
  clearReadEventsFileCache();
  assert.deepEqual(readEvents(file).map((e) => e.id), oldIds);
  const inoBefore = statSync(file).ino;
  const sBefore = readEventsFileCacheStats();
  // 截断后等长改写（old-* → new-*，每行字节数相同）再追加两条：
  // 旧实现在「同 inode + 变大 + endedNl」下会走增量，只解析新增字节，得到 old-*,c,d 的陈旧混合；
  // 这里断言的 new-* 才能真正钉住「先核对旧区间指纹」这个守卫。
  writeFileSync(file, newIds.map((id, i) => line(i + 1, id)).join('\n') + `\n${line(11, 'c')}\n${line(12, 'd')}\n`);
  assert.equal(statSync(file).ino, inoBefore, '前提：原地改写保持同 inode');
  assert.deepEqual(readEvents(file).map((e) => e.id), [...newIds, 'c', 'd']);
  const sAfter = readEventsFileCacheStats();
  assert.equal(sAfter.appendReads, sBefore.appendReads, '不是纯追加，不能走 appendReads');
  assert.equal(sAfter.fullReads, sBefore.fullReads + 1, '失配后整本重读');
});
