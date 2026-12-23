// G24：账本层按事件 id 只写一次（appendUnique）+ 跨进程增量 id 缓存；接入 QQ 入站与 DSH 捕获。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
import { herSpeak } from '../../src/capture.js';
import { recordDshMessage } from '../../src/dshcapture.js';
import { writePhase, readPhase, STATE_FILE } from '../../src/migrationstate.js';
import { isPerchError } from '../../src/errors.js';

const sample = (id, over = {}) => ({
  id, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-23T10:00:00.000Z', body: `正文-${id}`,
  source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, ...over,
});
function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-g24-'));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略 */ } });
  return dir;
}
const ledgerUrl = pathToFileURL(path.resolve('src/ledger.js')).href;
const pluginUrl = pathToFileURL(path.resolve('plugin/index.js')).href;
const qqadapterUrl = pathToFileURL(path.resolve('src/qqadapter.js')).href;
function runNode(script, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let errText = '';
    child.stderr.on('data', (d) => { errText += d; });
    child.on('error', reject);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 忽略 */ } reject(new Error('worker timeout')); }, timeout);
    child.on('exit', (code) => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`worker exit ${code}: ${errText}`)); });
  });
}

test('appendUnique：同 id 只写一次，第二次返回 null、不耗 seq；不同 id 正常续链；非法 id 拒', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  const a = ledger.appendUnique(sample('ev-a'));
  assert.equal(a.seq, 1);
  assert.equal(ledger.appendUnique(sample('ev-a')), null, '重复 id 返回 null');
  const b = ledger.appendUnique(sample('ev-b'));
  assert.equal(b.seq, 2);
  assert.equal(ledger.appendUnique(sample('ev-b')), null);
  const evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.id), ['ev-a', 'ev-b']);
  assert.deepEqual(evs.map((e) => e.seq), [1, 2]);
  assert.equal(ledger.verifyChain().ok, true);
  for (const bad of [{ ...sample('x'), id: '' }, { ...sample('x'), id: 7 }, { ...sample('x'), id: undefined }, null]) {
    assert.throws(() => ledger.appendUnique(bad), (e) => isPerchError(e) && e.code === 'E_BAD_ARGUMENT');
  }
  assert.equal(readEvents(file).length, 2, '非法入参一个字节都不写');
});

test('appendUnique 增量 id 缓存：跨句柄、普通 append 写入、跨进程写入的 id 都能识别', async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const l1 = openLedger({ file });
  const l2 = openLedger({ file });
  assert.equal(l1.appendUnique(sample('ev-1')).seq, 1);
  assert.equal(l2.appendUnique(sample('ev-1')), null, '另一个句柄识别已存在 id');
  assert.equal(l2.appendUnique(sample('ev-2')).seq, 2);
  assert.equal(l1.appendUnique(sample('ev-2')), null);
  // 普通 append 写入的 id，appendUnique 也要看见（不绕过缓存）
  l1.append(sample('ev-plain'));
  assert.equal(l2.appendUnique(sample('ev-plain')), null);
  // 跨进程写入后再用父进程已有句柄查：从上次字节处增量补读即可发现
  const script = [
    `import { openLedger } from ${JSON.stringify(ledgerUrl)};`,
    'const [file, id] = process.argv.slice(1);',
    'const l = openLedger({ file, lockOptions: { timeoutMs: 30000, pollMs: 5 } });',
    "const ev = l.appendUnique({ id, turn_id: 't', type: 'utterance', ts: '2026-12-23T10:00:00.000Z', body: '子进程', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null } });",
    "if (!ev) process.exit(2);",
  ].join('\n');
  await runNode(script, [file, 'ev-child']);
  assert.equal(l2.appendUnique(sample('ev-child')), null, '别的进程刚写的 id 不能双写');
  assert.deepEqual(readEvents(file).map((e) => e.id), ['ev-1', 'ev-2', 'ev-plain', 'ev-child']);
  assert.equal(openLedger({ file }).verifyChain().ok, true);
});

test('appendUnique：末行半截仍拒写 E_LEDGER_PARSE，不改文件；已有 id 重放不追加', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  ledger.appendUnique(sample('ev-ok'));
  fs.appendFileSync(file, '{"id":"ev-broken","seq":2', 'utf8');
  const broken = fs.readFileSync(file, 'utf8');
  assert.throws(() => ledger.appendUnique(sample('ev-new')), (e) => isPerchError(e) && e.code === 'E_LEDGER_PARSE');
  assert.equal(fs.readFileSync(file, 'utf8'), broken, '拒写时文件一个字节不变');
  assert.equal(openLedger({ file }).verifyChain().ok, false);
  // 已有完整行的 id 重放是幂等 no-op，不往半截尾巴后面写
  assert.equal(ledger.appendUnique(sample('ev-ok')), null);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
});

test('appendUnique：重复 id 跳过时不动 M3 newEventsCount', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const sf = path.join(dir, STATE_FILE);
  for (const phase of ['preparing', 'committing', 'committed']) {
    assert.equal(writePhase(sf, fs, phase, { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0 }).ok, true);
  }
  assert.equal(writePhase(sf, fs, 'verified', { converterVersion: 'legacy-6.2-to-v1:1', newEventsCount: 0, selfCheckPassed: true }).ok, true);
  const ledger = openLedger({ file });
  assert.ok(ledger.appendUnique(sample('ev-m1')));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 1);
  assert.equal(ledger.appendUnique(sample('ev-m1')), null);
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 1, '重复跳过不计数');
  assert.ok(ledger.appendUnique(sample('ev-m2')));
  assert.equal(readPhase(sf, fs).raw.newEventsCount, 2);
  assert.equal(readEvents(file).length, 2);
});

test('DSH 捕获与 herSpeak 去重：不靠内存 seen，重启/新句柄重复投递也只写一条', (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const u = { role: 'owner', body: '主人消息', ts: '2026-12-23T10:00:00.000Z', id: 'ev-dsh-u-fixed' };
  const a = { role: 'her', body: '她的话', ts: '2026-12-23T10:00:01.000Z', id: 'ev-dsh-a-fixed' };
  assert.ok(recordDshMessage({ file, message: u, seen: new Set() }));
  assert.equal(recordDshMessage({ file, message: u, seen: new Set() }), null, '新 seen / 新句柄也识别账本已有 id');
  assert.ok(recordDshMessage({ file, message: a, seen: new Set() }));
  assert.equal(recordDshMessage({ file, message: a, seen: new Set() }), null);
  assert.equal(herSpeak({ file, id: 'ev-her-fixed', body: '她直接说', dedupe: true }).seq, 3);
  assert.equal(herSpeak({ file, id: 'ev-her-fixed', body: '她直接说', dedupe: true }), null);
  const evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.id), ['ev-dsh-u-fixed', 'ev-dsh-a-fixed', 'ev-her-fixed']);
  assert.equal(openLedger({ file }).verifyChain().ok, true);
});

test('跨进程 appendUnique：并发抢同一批 id 只落一份，各自独占 id 都落，链完好', { timeout: 90000 }, async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const script = [
    `import { openLedger } from ${JSON.stringify(ledgerUrl)};`,
    'const [file, worker] = process.argv.slice(1);',
    'const l = openLedger({ file, lockOptions: { timeoutMs: 60000, pollMs: 5 } });',
    'const put = (id) => l.appendUnique({ id, turn_id: "t", type: "utterance", ts: "2026-12-23T10:00:00.000Z", body: "并发-" + id, source: { kind: "owner", person_id: null }, audience: { kind: "owner", id: null } });',
    'for (const id of ["shared-1", "shared-2", "own-" + worker, "shared-1", "own-" + worker]) put(id);',
  ].join('\n');
  await Promise.all([0, 1, 2, 3].map((w) => runNode(script, [file, String(w)], 60000)));
  const evs = readEvents(file);
  const ids = evs.map((e) => e.id);
  const expected = ['shared-1', 'shared-2', 'own-0', 'own-1', 'own-2', 'own-3'];
  assert.equal(evs.length, expected.length, `实际 ${JSON.stringify(ids)}`);
  assert.equal(new Set(ids).size, ids.length, '没有重复 id');
  assert.deepEqual([...ids].sort(), [...expected].sort());
  assert.deepEqual(evs.map((e) => e.seq), Array.from({ length: expected.length }, (_, i) => i + 1));
  const chain = openLedger({ file }).verifyChain();
  assert.equal(chain.ok, true, JSON.stringify(chain.problems));
  assert.equal(openLedger({ file }).appendUnique(sample('shared-1')), null);
});

test('QQ 入站跨进程并发投递同一条消息：账本只落一条', { timeout: 90000 }, async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'events.jsonl');
  const script = [
    `import { createQqInboundHandler } from ${JSON.stringify(pluginUrl)};`,
    `import { inbound } from ${JSON.stringify(qqadapterUrl)};`,
    'const [file] = process.argv.slice(1);',
    'const cfg = { ledgerFile: file, ownerId: "900000001" };',
    'const h = createQqInboundHandler(cfg, { accountId: "100000001", client: null });',
    'const r = inbound({ post_type: "message", message_type: "private", self_id: "100000001", user_id: "900000001", message_id: "race-1", time: 1790000000, message: [{ type: "text", data: { text: "同一条消息" } }] });',
    'if (!r.ok) process.exit(2);',
    'h(r.event);',
    'const t = setInterval(() => {}, 1000);',
    'setTimeout(() => { clearInterval(t); process.exit(0); }, 50);',
  ].join('\n');
  await Promise.all([0, 1].map(() => runNode(script, [file], 60000)));
  const evs = readEvents(file);
  assert.deepEqual(evs.map((e) => e.id), ['in:qq:100000001:race-1']);
  assert.equal(openLedger({ file }).verifyChain().ok, true);
});
