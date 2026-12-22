import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { withLedgerLock, releaseAllLocks } from '../../src/storelock.js'; import { pathsFor } from '../../src/home.js'; import { openLedger } from '../../src/ledger.js'; import { lookupIdem } from '../../src/toolsay.js';
import { appendEventHardened, sealSecrets, openSecrets, writeSecretsFile, readSecretsFile, secretsFile, idemEntriesFromLedger, rebuildIdemIndex, backupRoll, fullDelete, repairLedger } from '../../src/ledgerstore.js';
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-ls-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; }; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const EV = { seq: null, id: 'ev-1', turn_id: 't1', type: 'utterance', ts: '2026-12-16T08:00:00+08:00', recorded_at: '2026-12-16T08:00:00+08:00', body: 'hi', body_hash: null, refs: [], tags: [], fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: null, action: null };
const ev = (o = {}) => ({ ...EV, ...o }); const K1 = Buffer.alloc(32, 1); const K2 = Buffer.alloc(32, 2); const HEX = K1.toString('hex');
test('锁：同进程串行/重入/嵌套 A→B→A/迟到 promise 不命中重入/跨进程 busy/清死锁/只删自己 token/抛错释放/卸载', async (t) => {
  const dir = tmp(t); const lf = path.join(dir, 'e.lock'); const order = []; let active = 0; let max = 0;
  const p1 = withLedgerLock(lf, async () => { active += 1; max = Math.max(max, active); order.push('a+'); await wait(30); order.push('a-'); active -= 1; return 'A'; });
  const p2 = withLedgerLock(lf, async () => { active += 1; max = Math.max(max, active); order.push('b+'); active -= 1; return 'B'; });
  assert.deepEqual(await Promise.all([p1, p2]), [{ ok: true, value: 'A' }, { ok: true, value: 'B' }]); assert.deepEqual([max, order], [1, ['a+', 'a-', 'b+']]); assert.equal(fs.existsSync(lf), false);
  let wx = 0; const fsi = { ...fs, openSync: (...a) => { if (a[1] === 'wx') wx += 1; return fs.openSync(...a); } };
  const rr = await withLedgerLock(lf, async () => (await withLedgerLock(lf, () => 'in', { fsImpl: fsi })).value, { fsImpl: fsi }); assert.deepEqual(rr, { ok: true, value: 'in' }); assert.deepEqual([wx, fs.existsSync(lf)], [1, false]);
  const la = path.join(dir, 'a.lock'), lb = path.join(dir, 'b.lock'); const rn = await withLedgerLock(la, () => withLedgerLock(lb, () => withLedgerLock(la, () => 7, { timeoutMs: 20, pollMs: 1 })));
  assert.deepEqual(rn.value.value, { ok: true, value: 7 });
  let wx2 = 0, saw = false, late; const fsi2 = { ...fs, openSync: (...a) => { if (a[1] === 'wx') wx2 += 1; return fs.openSync(...a); } };
  const rl = await withLedgerLock(lf, () => { late = wait(15).then(() => withLedgerLock(lf, () => { saw = fs.existsSync(lf); return 'late'; }, { fsImpl: fsi2 })); return 'outer'; }, { fsImpl: fsi2 });
  assert.deepEqual([rl.ok, (await late).value, wx2, saw], [true, 'late', 2, true]); assert.equal((await withLedgerLock(lf, () => 1, null)).ok, true);
  const live = JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'other' }); fs.writeFileSync(lf, live);
  assert.deepEqual(await withLedgerLock(lf, () => 'x', { timeoutMs: 40, pollMs: 10 }), { ok: false, why: 'busy' }); assert.equal(fs.readFileSync(lf, 'utf8'), live); fs.unlinkSync(lf);
  fs.writeFileSync(lf, JSON.stringify({ pid: process.pid, ts: Date.now() - 100000, token: 'old' }));
  assert.deepEqual(await withLedgerLock(lf, () => 'stale', { staleMs: 1000 }), { ok: true, value: 'stale' }); assert.equal(fs.existsSync(lf), false);
  fs.writeFileSync(lf, JSON.stringify({ pid: 999999, ts: Date.now(), token: 'dead' })); assert.deepEqual(await withLedgerLock(lf, () => 7, { isPidAlive: () => false }), { ok: true, value: 7 });
  assert.equal((await withLedgerLock(lf, () => { fs.writeFileSync(lf, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'hijack' })); return 1; })).ok, true);
  assert.match(fs.readFileSync(lf, 'utf8'), /hijack/); fs.unlinkSync(lf);
  const re = await withLedgerLock(lf, () => { throw new Error('boom'); }); assert.deepEqual([re.ok, re.why, re.error.message], [false, 'io', 'boom']); assert.equal(fs.existsSync(lf), false);
  assert.deepEqual(await withLedgerLock('', () => 1), { ok: false, why: 'bad-args' });
  let started; const gate = new Promise((r) => { started = r; }); const ph = withLedgerLock(lf, async () => { started(); await wait(20); return 'held'; });
  await gate; assert.equal(fs.existsSync(lf), true); releaseAllLocks(); assert.equal(fs.existsSync(lf), false); assert.deepEqual(await ph, { ok: true, value: 'held' });
});
test('坏入参永不抛：null/非对象入口', async () => {
  for (const f of [sealSecrets, openSecrets]) assert.equal(f(null), null);
  for (const f of [writeSecretsFile, readSecretsFile, rebuildIdemIndex, backupRoll, fullDelete, repairLedger]) assert.equal(f(null).why, 'bad-args');
  assert.equal((await appendEventHardened(null)).why, 'bad-args'); assert.equal((await withLedgerLock(null, () => 1)).why, 'bad-args'); assert.equal(idemEntriesFromLedger(null).length, 0);
});
test('账本：正常 append / 半行坏 JSON ledger-corrupt 字节不变 / 缺字段 bad-args / 锁占 busy', async (t) => {
  const dir = tmp(t); const file = path.join(dir, 'events.jsonl'); const r = await appendEventHardened({ file, event: ev() });
  assert.equal(r.ok, true); assert.equal(r.event.seq, 1); assert.equal(openLedger({ file }).verifyChain().ok, true); assert.match(fs.readFileSync(file, 'utf8'), /ev-1/); assert.equal(fs.existsSync(`${file}.lock`), false);
  for (const bad of [`${fs.readFileSync(file, 'utf8')}{"id":`, `${fs.readFileSync(file, 'utf8')}not-json\n`]) {
    fs.writeFileSync(file, bad); const before = fs.readFileSync(file); assert.deepEqual(await appendEventHardened({ file, event: ev({ id: 'ev-2' }) }), { ok: false, why: 'ledger-corrupt' }); assert.deepEqual(fs.readFileSync(file), before);
  }
  const f2 = path.join(dir, 'b.jsonl'); assert.equal((await appendEventHardened({ file: f2, event: ev({ body: undefined }) })).why, 'bad-args'); assert.equal(fs.existsSync(f2), false);
  fs.writeFileSync(f2, ''); fs.writeFileSync(`${f2}.lock`, JSON.stringify({ pid: process.pid, ts: Date.now(), token: 'o' })); assert.equal((await appendEventHardened({ file: f2, event: ev(), timeoutMs: 30, pollMs: 10 })).why, 'busy'); fs.unlinkSync(`${f2}.lock`);
});
test('secrets：AES-GCM 往返/密文不含明文/错 key/0600/无 key 不写/not-found', (t) => {
  const dir = tmp(t); const data = { token: 'tok-super-secret-xyz', cookie: 'a=b' }; const blob = sealSecrets({ data, key: K1 }); const hexBlob = sealSecrets({ data, key: HEX });
  assert.deepEqual(openSecrets({ blob, key: K1 }), data); assert.deepEqual(openSecrets({ blob: hexBlob, key: HEX }), data); assert.equal(JSON.stringify(blob).includes('tok-super-secret'), false);
  assert.equal(openSecrets({ blob, key: K2 }), null); assert.equal(openSecrets({ blob: { ...blob, data: 'AAAA' }, key: K1 }), null);
  const file = secretsFile(dir); assert.equal(file, path.join(dir, 'secrets.json')); assert.deepEqual(writeSecretsFile({ file, data: {}, key: '' }), { ok: false, why: 'no-key' }); assert.equal(fs.existsSync(file), false);
  assert.deepEqual(writeSecretsFile({ file, data, key: K1 }), { ok: true, file }); assert.equal(fs.readFileSync(file, 'utf8').includes('tok-super-secret'), false);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readSecretsFile({ file, key: K1 }), data); assert.equal(readSecretsFile({ file, key: K2 }).why, 'bad-secret'); assert.equal(readSecretsFile({ file: path.join(dir, 'nope.json'), key: K1 }).why, 'not-found');
});
test('幂等索引：账本条目/重建以账本为准保指纹/坏行丢/写失败不拦/lookup 兼容 null', (t) => {
  const events = [
    { id: 'tu1:intent', type: 'speech-intent', body: 'hi' }, { id: 'tu2:attempt', type: 'delivery-attempt', body: 'hi' },
    { id: 'tu3:result', type: 'delivery-result', body: 'outcome:sent' }, { id: 'a:b:result', type: 'delivery-result', body: 'outcome:blocked' }, { id: 'tu4:intent', type: 'speech-suppressed', body: 'hi' },
  ];
  const ents = Object.fromEntries(idemEntriesFromLedger(events).map((e) => [e.toolUseId, e]));
  assert.deepEqual([ents.tu1.state, ents.tu2.state, ents.tu2.outcome], ['processing', 'processing', undefined]); assert.deepEqual([ents.tu3.state, ents.tu3.outcome], ['done', 'sent']);
  assert.deepEqual([ents['a:b'].state, ents['a:b'].outcome, ents['a:b'].eventId], ['done', 'blocked', 'a:b:result']); assert.deepEqual([ents.tu4.state, ents.tu4.outcome], ['done', 'deferred_by_policy']); assert.ok(Object.values(ents).every((e) => e.fingerprint === null));
  const dir = tmp(t); const ledgerFile = path.join(dir, 'events.jsonl'); const indexFile = path.join(dir, 'events.jsonl.idem.jsonl'); const L = openLedger({ file: ledgerFile });
  for (const [i, e] of [{ id: 'tu1:intent', type: 'speech-intent', body: 'hi' }, { id: 'tu5:result', type: 'delivery-result', body: 'outcome:sent' }, { id: 'tu6:intent', type: 'speech-intent', body: 'yo' }].entries()) {
    L.append({ ...EV, id: e.id, type: e.type, body: e.body, ts: `2026-12-16T08:0${i}:00+08:00`, recorded_at: `2026-12-16T08:0${i}:00+08:00` });
  }
  fs.writeFileSync(indexFile, [JSON.stringify({ toolUseId: 'tu1', fingerprint: 'fp1', state: 'done', outcome: 'x' }), JSON.stringify({ toolUseId: 'tu5', fingerprint: 'fp5', state: 'processing' }), JSON.stringify({ toolUseId: 'gone', fingerprint: 'fpg', state: 'done' }), 'not-json', ''].join('\n'));
  const rr = rebuildIdemIndex({ indexFile, ledgerFile }); assert.deepEqual([rr.ok, rr.count], [true, 3]);
  const m = Object.fromEntries(fs.readFileSync(indexFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).map((e) => [e.toolUseId, e]));
  assert.deepEqual(Object.keys(m).sort(), ['tu1', 'tu5', 'tu6']); assert.deepEqual([m.tu1.fingerprint, m.tu1.outcome, m.tu5.fingerprint, m.tu5.state, m.tu6.fingerprint], ['fp1', undefined, 'fp5', 'done', null]);
  assert.deepEqual([lookupIdem(indexFile, 'tu6', 'any-fp').state, lookupIdem(indexFile, 'tu1', 'fp1').state, lookupIdem(indexFile, 'tu1', 'wrong').state], ['processing', 'processing', 'conflict']);
  const before = fs.readFileSync(indexFile, 'utf8'); const badFsi = { ...fs, renameSync: () => { throw new Error('rename'); } };
  assert.equal(rebuildIdemIndex({ indexFile, ledgerFile, fsImpl: badFsi }).writeFailed, true); assert.equal(fs.readFileSync(indexFile, 'utf8'), before);
  fs.appendFileSync(ledgerFile, '{"half":'); assert.deepEqual(rebuildIdemIndex({ indexFile, ledgerFile }), { ok: false, why: 'ledger-corrupt' }); assert.equal(fs.readFileSync(indexFile, 'utf8'), before);
});
test('备份/删除/修复：backupRoll 轮转同毫秒补零不含 secrets；fullDelete 门/范围/unverified/不删 root 外；repairLedger 新链段不改旧账本', (t) => {
  const dir = tmp(t); const root = path.join(dir, 'home'); const paths = pathsFor(root);
  fs.mkdirSync(paths.ledger, { recursive: true }); fs.writeFileSync(paths.events, 'line1\n'); fs.writeFileSync(secretsFile(root), '{"v":1}');
  const b1 = backupRoll({ root, now: () => new Date('2026-12-16T01:00:00Z'), keep: 2 }); backupRoll({ root, now: () => new Date('2026-12-16T02:00:00Z'), keep: 2 }); const b3 = backupRoll({ root, now: () => new Date('2026-12-16T03:00:00Z'), keep: 2 });
  assert.deepEqual([b3.ok, b3.backups.length, b3.pruned.length, b3.pruned[0]], [true, 2, 1, b1.backup]); assert.equal(fs.readFileSync(path.join(b3.backup, 'events.jsonl'), 'utf8'), 'line1\n'); assert.deepEqual(fs.readdirSync(b3.backup), ['events.jsonl']);
  const sroot = path.join(dir, 'same'); const sp = pathsFor(sroot); fs.mkdirSync(sp.ledger, { recursive: true }); fs.writeFileSync(sp.events, 'line1\n'); let br;
  for (let i = 0; i < 11; i += 1) { br = backupRoll({ root: sroot, now: () => new Date('2026-12-16T01:00:00Z'), keep: 2 }); assert.equal(br.ok, true); }
  assert.deepEqual([fs.existsSync(br.backup), br.backups.length, br.pruned.length], [true, 2, 1]);
  assert.deepEqual(fullDelete({ root, stopped: false }), { ok: false, why: 'not-stopped' }); assert.equal(fs.existsSync(paths.events), true);
  fs.mkdirSync(paths.workspace, { recursive: true }); fs.writeFileSync(path.join(paths.workspace, 'f.txt'), 'x'); fs.mkdirSync(paths.media, { recursive: true }); fs.writeFileSync(path.join(paths.media, 'm.bin'), 'x');
  fs.mkdirSync(path.join(root, 'audit'), { recursive: true }); fs.writeFileSync(path.join(root, 'audit', 'a.jsonl'), 'x'); fs.writeFileSync(path.join(root, 'view-records.jsonl'), 'x'); fs.writeFileSync(path.join(root, 'install-id'), 'x'); fs.writeFileSync(path.join(root, 'monthly-active.jsonl'), 'x');
  fs.mkdirSync(path.join(root, 'keys')); fs.writeFileSync(path.join(root, 'keys', 'k'), 'x'); const outSide = path.join(dir, 'keep.txt'); fs.writeFileSync(outSide, 'keep');
  const del = fullDelete({ root, stopped: true }); assert.equal(del.ok, true); assert.deepEqual(del.unverified, ['host-attachments', 'host-sessions', 'archives']);
  for (const p of [paths.events, paths.workspace, paths.media, path.join(root, 'audit'), path.join(root, 'view-records.jsonl'), path.join(root, 'install-id'), path.join(root, 'monthly-active.jsonl'), secretsFile(root), path.join(root, 'keys')]) assert.equal(fs.existsSync(p), false, p);
  assert.equal(fs.readFileSync(outSide, 'utf8'), 'keep'); fs.mkdirSync(paths.ledger, { recursive: true }); fs.writeFileSync(paths.events, 'x');
  const io = fullDelete({ root, stopped: true, fsImpl: { ...fs, rmSync: () => { throw new Error('rm'); } } }); assert.deepEqual([io.ok, io.why, io.partial], [false, 'io', true]);
  const ledger = paths.events; fs.writeFileSync(ledger, ''); const good = openLedger({ file: ledger }).append({ ...EV }); fs.appendFileSync(ledger, '{"half":'); const before = fs.readFileSync(ledger);
  const rep = repairLedger({ file: ledger, reason: 'half-line', now: () => new Date('2026-12-16T04:00:00Z') }); assert.equal(rep.ok, true);
  const head = JSON.parse(fs.readFileSync(rep.segmentPath, 'utf8').split('\n')[0]); assert.deepEqual([head.type, head.reason, head.links_to, head.at, head.source_file], ['chain-repair', 'half-line', good.self_hash, '2026-12-16T04:00:00.000Z', ledger]);
  const audit = JSON.parse(fs.readFileSync(rep.auditPath, 'utf8')); assert.deepEqual([audit.reason, audit.old_head, audit.new_segment, audit.repaired_by, audit.source_file], ['half-line', good.self_hash, rep.segmentPath, 'store', ledger]);
  assert.deepEqual(fs.readFileSync(ledger), before); assert.equal(repairLedger({ file: ledger, reason: '' }).why, 'bad-args'); assert.equal(repairLedger({ file: ledger, reason: 'x', fsImpl: { ...fs, writeFileSync: () => { throw new Error('w'); } } }).why, 'io');
});
