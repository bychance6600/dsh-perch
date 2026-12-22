import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPerchError } from '../../src/errors.js';
import { openLedger } from '../../src/ledger.js';
import { DERIVE_VERSION, derive } from '../../src/derive.js';
import { pathsFor } from '../../src/home.js';
import {
  SNAPSHOT_VERSION, snapshotFile, readEvents, buildSnapshot, writeSnapshot, readSnapshot, isSnapshotFresh, loadSnapshot,
} from '../../src/snapshot.js';

function env(t) {
  const root = mkdtempSync(join(tmpdir(), 'perch-snapshot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = pathsFor(root);
  mkdirSync(paths.ledger, { recursive: true });
  return { root, paths, ledgerFile: paths.events, ledger: openLedger({ file: paths.events }) };
}
let counter = 0;
const sample = (overrides = {}) => ({
  id: `ev-${(counter += 1)}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  body: '今天有一点累', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...overrides,
});
const fixed = () => new Date('2026-12-14T08:00:00.000Z');
const later = () => new Date('2026-12-15T01:02:03.000Z');
/** hand 造一条字段完整的事件（纯函数 buildSnapshot 测试用；不写盘）。 */
const ev = (seq, overrides = {}) => ({
  seq, id: `ev-${seq}`, turn_id: 'turn-1', type: 'utterance', ts: '2026-12-14T16:00:00+08:00',
  recorded_at: '2026-12-14T16:00:00+08:00', body: `第 ${seq} 条`, body_hash: 'sha256:kept', refs: [], tags: [],
  fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
  inferred: false, taint: null, taint_refs: [], prev_hash: null, self_hash: `sha256:${seq}`, action: null, ...overrides,
});
const derivedBody = (payload, extra = {}) => JSON.stringify({ kind: 'belief', payload, extractor_version: DERIVE_VERSION, ...extra });
const expectCode = (fn, code) => assert.throws(fn, (error) => {
  assert.ok(isPerchError(error));
  assert.equal(error.code, code);
  return true;
});
const tmpLeftovers = (dir) => readdirSync(dir).filter((name) => name.includes('.tmp-'));

test('buildSnapshot([])：entries 0、lastSeq / lastSelfHash null、projection 空', () => {
  assert.equal(SNAPSHOT_VERSION, 1);
  assert.deepEqual(buildSnapshot([], { now: fixed }), {
    snapshotVersion: 1, createdAt: '2026-12-14T08:00:00.000Z', entries: 0, lastSeq: null, lastSelfHash: null,
    projection: { version: DERIVE_VERSION, live: [], stale: [], problems: [] },
  });
});

test('buildSnapshot(events, { now 固定 })：两次 JSON.stringify 相同，入参不被改', () => {
  const events = [
    ev(1),
    ev(2, { type: 'derived', refs: ['ev-1'], body: derivedBody({ n: 1 }) }),
    ev(3, { type: 'derived', refs: ['ev-1'], body: derivedBody({ n: 2 }, { extractor_version: 0 }) }),
  ];
  const before = JSON.stringify(events);
  const first = buildSnapshot(events, { now: fixed });
  const second = buildSnapshot(events, { now: fixed });
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(JSON.stringify(events), before, '入参一个字节都不改');
  assert.deepEqual([first.entries, first.lastSeq, first.lastSelfHash], [3, 3, 'sha256:3']);
  assert.deepEqual(first.projection, derive(events));
  assert.deepEqual([first.projection.live.length, first.projection.stale.length], [1, 1]);
});

test('writeSnapshot：写在 derived/snapshots/snapshot.json；readSnapshot 读回等于写入对象；无 .tmp-* 残留', (t) => {
  const { root, paths, ledgerFile, ledger } = env(t);
  ledger.append(sample());
  const events = readEvents(ledgerFile);
  assert.equal(events.length, 1);
  const written = writeSnapshot({ root, events, now: fixed });
  const file = snapshotFile(root);
  assert.equal(file, join(root, 'derived', 'snapshots', 'snapshot.json'));
  assert.ok(existsSync(file));
  assert.equal(written.createdAt, '2026-12-14T08:00:00.000Z');
  assert.deepEqual([written.entries, written.lastSeq, written.lastSelfHash], [1, 1, events[0].self_hash]);
  const read = readSnapshot({ root });
  assert.equal(read.ok, true);
  assert.deepEqual(read.snapshot, written);
  assert.deepEqual(readdirSync(paths.snapshots), ['snapshot.json']);
  assert.deepEqual(tmpLeftovers(paths.snapshots), [], '不留 .tmp-* 残留');
});

test('坏快照（非法 JSON / 版本号 99 / 字段不合法 / 缺文件）→ readSnapshot ok:false，不抛', (t) => {
  const { root, paths } = env(t);
  mkdirSync(paths.snapshots, { recursive: true });
  const file = snapshotFile(root);
  writeFileSync(file, '{不是 JSON');
  const badJson = readSnapshot({ root });
  assert.equal(badJson.ok, false);
  assert.ok(typeof badJson.reason === 'string' && badJson.reason.length > 0);
  const snap = buildSnapshot([ev(1)], { now: fixed });
  writeFileSync(file, JSON.stringify({ ...snap, snapshotVersion: 99 }));
  const badVersion = readSnapshot({ root });
  assert.equal(badVersion.ok, false);
  assert.match(badVersion.reason, /版本/);
  for (const tampered of [
    { ...snap, entries: -1 }, { ...snap, lastSeq: '1' }, { ...snap, lastSelfHash: '' },
    { ...snap, projection: null }, { ...snap, createdAt: 42 }, { ...snap, snapshotVersion: '1' },
  ]) {
    writeFileSync(file, JSON.stringify(tampered));
    const result = readSnapshot({ root });
    assert.equal(result.ok, false, `字段不合法必须 ok:false：${JSON.stringify(tampered).slice(0, 80)}`);
    assert.equal(typeof result.reason, 'string');
  }
  rmSync(file);
  const missing = readSnapshot({ root });
  assert.equal(missing.ok, false);
  assert.match(missing.reason, /不存在/);
  assert.equal(readSnapshot({ root: '' }).ok, false, 'root 不合法也永不抛');
});

test('loadSnapshot：账本 2 条 + 快照新鲜 → fresh:true, rebuilt:false，账本字节不变', (t) => {
  const { root, ledgerFile, ledger } = env(t);
  ledger.append(sample());
  const second = ledger.append(sample({ body: '第二条' }));
  const rawBefore = readFileSync(ledgerFile, 'utf8');
  const events = readEvents(ledgerFile);
  writeSnapshot({ root, events, now: fixed });
  const result = loadSnapshot({ root, ledgerFile, now: later });
  assert.equal(result.fresh, true);
  assert.equal(result.rebuilt, false);
  assert.equal(result.snapshot.lastSeq, 2);
  assert.equal(result.snapshot.lastSelfHash, second.self_hash);
  assert.equal(result.snapshot.createdAt, '2026-12-14T08:00:00.000Z', '没重建就不重写 createdAt');
  assert.deepEqual(result.snapshot.projection, derive(events));
  assert.equal(readFileSync(ledgerFile, 'utf8'), rawBefore, '账本一个字节都不动');
});

test('loadSnapshot：账本再 append 一条 → 旧快照过期 → 重算写回 fresh:true, rebuilt:true, lastSeq===3', (t) => {
  const { root, paths, ledgerFile, ledger } = env(t);
  ledger.append(sample());
  ledger.append(sample({ body: '第二条' }));
  writeSnapshot({ root, events: readEvents(ledgerFile), now: fixed });
  assert.equal(loadSnapshot({ root, ledgerFile, now: fixed }).rebuilt, false);
  const third = ledger.append(sample({ body: '第三条' }));
  const result = loadSnapshot({ root, ledgerFile, now: later });
  assert.equal(result.fresh, true);
  assert.equal(result.rebuilt, true);
  assert.deepEqual([result.snapshot.entries, result.snapshot.lastSeq, result.snapshot.lastSelfHash], [3, 3, third.self_hash]);
  assert.equal(result.snapshot.createdAt, '2026-12-15T01:02:03.000Z', '重算后用新的 now');
  assert.deepEqual(result.snapshot.projection, derive(readEvents(ledgerFile)));
  assert.deepEqual(readSnapshot({ root }).snapshot, result.snapshot, '重算结果已写回磁盘');
  assert.deepEqual(tmpLeftovers(paths.snapshots), []);
});

test('loadSnapshot：删掉快照 → rebuilt:true，projection 等于 derive(events)', (t) => {
  const { root, ledgerFile, ledger } = env(t);
  const base = ledger.append(sample());
  ledger.append(sample({
    type: 'derived', body: derivedBody({ x: 1 }), refs: [base.id], source: { kind: 'system', person_id: null },
  }));
  const first = loadSnapshot({ root, ledgerFile, now: fixed });
  assert.deepEqual([first.fresh, first.rebuilt], [true, true], '第一次没有快照 → 重建');
  rmSync(snapshotFile(root));
  assert.equal(readSnapshot({ root }).ok, false);
  const rebuilt = loadSnapshot({ root, ledgerFile, now: later });
  assert.equal(rebuilt.fresh, true);
  assert.equal(rebuilt.rebuilt, true);
  assert.deepEqual(rebuilt.snapshot.projection, derive(readEvents(ledgerFile)));
  assert.deepEqual(rebuilt.snapshot.projection.live.map((item) => item.seq), [2]);
  assert.equal(rebuilt.snapshot.lastSeq, 2);
  assert.deepEqual(readSnapshot({ root }).snapshot, rebuilt.snapshot);
  assert.equal(loadSnapshot({ root, ledgerFile, now: later }).rebuilt, false, '写回之后下一次就新鲜了');
});

test('loadSnapshot：账本读不出来（坏行）→ 抛 E_LEDGER_PARSE，且快照文件没被写', (t) => {
  const { root, ledgerFile, ledger } = env(t);
  ledger.append(sample());
  const raw = readFileSync(ledgerFile, 'utf8');
  writeFileSync(ledgerFile, `${raw}{这不是 JSON\n`);
  const snapFile = snapshotFile(root);
  expectCode(() => loadSnapshot({ root, ledgerFile, now: fixed }), 'E_LEDGER_PARSE');
  assert.equal(existsSync(snapFile), false, '坏账本不许写快照');
  assert.equal(existsSync(pathsFor(root).snapshots), false);
  // 已有快照时也不许被坏账本覆盖（快照字节不动）
  const second = env(t);
  second.ledger.append(sample());
  writeSnapshot({ root: second.root, events: readEvents(second.ledgerFile), now: fixed });
  const snapRaw = readFileSync(snapshotFile(second.root), 'utf8');
  writeFileSync(second.ledgerFile, `${readFileSync(second.ledgerFile, 'utf8')}{坏行\n`);
  expectCode(() => loadSnapshot({ root: second.root, ledgerFile: second.ledgerFile, now: later }), 'E_LEDGER_PARSE');
  assert.equal(readFileSync(snapshotFile(second.root), 'utf8'), snapRaw);
  // 坏行在中间、末行正常：没有快照 → readEvents 抛，不写快照
  const third = env(t);
  third.ledger.append(sample());
  const goodLine = readFileSync(third.ledgerFile, 'utf8');
  writeFileSync(third.ledgerFile, `${goodLine}{坏行\n${goodLine}`);
  expectCode(() => loadSnapshot({ root: third.root, ledgerFile: third.ledgerFile, now: fixed }), 'E_LEDGER_PARSE');
  assert.equal(existsSync(snapshotFile(third.root)), false);
});

test('loadSnapshot：重建写回失败（snapshots 是文件）→ 不抛，返回内存快照并 writeFailed:true', (t) => {
  const { root, paths, ledgerFile, ledger } = env(t);
  const base = ledger.append(sample());
  ledger.append(sample({ type: 'derived', body: derivedBody({ x: 1 }), refs: [base.id], source: { kind: 'system', person_id: null } }));
  const events = readEvents(ledgerFile);
  mkdirSync(paths.derived, { recursive: true });
  writeFileSync(paths.snapshots, '不是目录');
  const result = loadSnapshot({ root, ledgerFile, now: fixed });
  assert.deepEqual([result.fresh, result.rebuilt, result.writeFailed], [true, true, true]);
  assert.deepEqual(result.snapshot, buildSnapshot(events, { now: fixed }));
  assert.equal(readFileSync(paths.snapshots, 'utf8'), '不是目录', '写不进去的原物也不动');
});

test('readEvents：文件不存在 []；跳空行；坏 JSON / 非事件行 → E_LEDGER_PARSE', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-snapshot-ev-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  assert.deepEqual(readEvents(file), []);
  writeFileSync(file, `${JSON.stringify(ev(1))}\n\n${JSON.stringify(ev(2))}\n`);
  assert.deepEqual(readEvents(file), [ev(1), ev(2)]);
  writeFileSync(file, `${JSON.stringify(ev(1))}\n{坏行\n`);
  expectCode(() => readEvents(file), 'E_LEDGER_PARSE');
  writeFileSync(file, `${JSON.stringify(ev(1))}\n123\n`);
  expectCode(() => readEvents(file), 'E_LEDGER_PARSE');
  writeFileSync(file, `${JSON.stringify(ev(1))}\n{"no_seq":true}\n`);
  expectCode(() => readEvents(file), 'E_LEDGER_PARSE');
});

test('isSnapshotFresh：对得上 true；seq / self_hash / 版本任一不同或 null 快照 false', () => {
  const snapshot = { snapshotVersion: 1, lastSeq: 5, lastSelfHash: 'sha256:abc' };
  const tail = { seq: 5, self_hash: 'sha256:abc' };
  assert.equal(isSnapshotFresh(snapshot, tail), true);
  assert.equal(isSnapshotFresh(snapshot, { ...tail, seq: 6 }), false);
  assert.equal(isSnapshotFresh(snapshot, { ...tail, self_hash: 'sha256:def' }), false);
  assert.equal(isSnapshotFresh(null, tail), false);
  assert.equal(isSnapshotFresh(snapshot, null), false);
  assert.equal(isSnapshotFresh({}, tail), false);
  assert.equal(isSnapshotFresh({ ...snapshot, snapshotVersion: 99 }, tail), false, '版本不对的快照直接 false');
  assert.equal(isSnapshotFresh({ lastSeq: 5, lastSelfHash: 'sha256:abc' }, tail), false, '缺 snapshotVersion');
  assert.equal(isSnapshotFresh({ snapshotVersion: 1, lastSeq: 5, lastSelfHash: null }, tail), false);
  assert.equal(isSnapshotFresh({ snapshotVersion: 1, lastSeq: null, lastSelfHash: null }, { seq: 0, self_hash: null }), false,
    '空账本 tail 的 seq 是 0，和 null 严格不等 → 每次回账本重算');
});
