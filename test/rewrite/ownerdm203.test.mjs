import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ownerDmReaderOk, readOwnerDm, filtersForAudit } from '../../src/ownerdm.js';
import { AUDIT_RETENTION_DAYS, AUDIT_FIELDS, viewRecordsFile, appendOwnerReadAudit, readOwnerReadAudit, pruneOwnerReadAudit, deleteOwnerReadAudit } from '../../src/readaudit.js';

const R = { viewer: 'owner', instanceId: 'inst-1' };
const NOW = '2026-12-16T10:00:00.000Z';
const NOWMS = Date.parse(NOW);
const DAY = 86400000;
const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'odm-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const E = (id, ts, over = {}) => ({ id, ts, body: 'Body ' + id, type: 'utterance', source: { kind: 'owner', person_id: 'p1' }, audience: { kind: 'person', id: 'p1' }, refs: [], ...over });
const read = (events, extra = {}) => readOwnerDm({ events, reader: R, ...extra });

test('域1：ACL 先行 / 只 person 私聊 / 失效与 diary 排除 / item 形状 / 不改入参', () => {
  const A = E('a', '2026-12-16T08:00:00Z');
  const B = E('b', '2026-12-16T08:30:00Z');
  const D = E('d', '2026-12-16T09:00:00Z');
  const C = E('c', '2026-12-16T09:30:00Z', { audience: { kind: 'person', id: 'p2' }, refs: ['r1', 'r2'] });
  const events = [A, B, D, C,
    E('g', '2026-12-16T09:00:00Z', { audience: { kind: 'group', id: 'g1' } }),
    E('o', '2026-12-16T09:00:00Z', { audience: { kind: 'owner', id: null } }),
    E('pub', '2026-12-16T09:00:00Z', { audience: { kind: 'public', id: null } }),
    E('dy', '2026-12-16T09:00:00Z', { tags: ['diary'], audience: { kind: 'owner', id: null } }),
    E('del', '2026-12-16T10:00:00Z', { type: 'deleted', refs: ['b'] }),
    E('inv', '2026-12-16T10:00:00Z', { type: 'derived-invalidated', refs: ['d'] }),
    null, 'bad', E('nots', 'bad-ts'), E('nobody', '2026-12-16T09:00:00Z', { body: 7 })];
  const snap = JSON.stringify(events);
  for (const bad of [null, undefined, {}, [], 'owner', { viewer: 'guest', instanceId: 'i' }, { viewer: 'owner' }, { viewer: 'owner', instanceId: '' }, { viewer: 'owner', instanceId: '  ' }, { viewer: 'owner', instanceId: 7 }, { get viewer() { throw new Error('x'); } }]) {
    const x = readOwnerDm({ events, reader: bad, filters: { limit: 99 } });
    assert.deepEqual(x, { ok: false, why: 'forbidden' });
    assert.equal('items' in x || 'count' in x, false);
  }
  assert.equal(ownerDmReaderOk(R), true); assert.equal(ownerDmReaderOk({ viewer: 'owner', instanceId: 'i2' }), true);
  assert.equal(ownerDmReaderOk({ viewer: 'guest', instanceId: 'i' }), false); assert.equal(ownerDmReaderOk(null), false);
  const r = read(events);
  assert.equal(r.ok, true); assert.deepEqual(r.items.map((x) => x.id), ['a', 'c']); assert.equal(r.count, 2); assert.equal(r.cursor, null);
  assert.deepEqual(Object.keys(r.items[0]).sort(), ['body', 'id', 'personRef', 'refs', 'source', 'ts']);
  assert.equal(r.items[1].personRef, 'p2'); assert.equal(r.items[1].body, 'Body c');
  assert.notEqual(r.items[1].source, C.source); assert.notEqual(r.items[1].refs, C.refs); assert.deepEqual(r.items[1].refs, ['r1', 'r2']);
  r.items[1].source.kind = 'x'; r.items[1].refs.push('y');
  assert.equal(C.source.kind, 'owner'); assert.deepEqual(C.refs, ['r1', 'r2']);
  assert.equal(JSON.stringify(events), snap, '不改入参');
  assert.deepEqual(readOwnerDm({ events: 'x', reader: R }), { ok: false, why: 'bad-args' });
  assert.deepEqual(readOwnerDm({ events, reader: R, filters: 'x' }), { ok: false, why: 'bad-args' });
  assert.deepEqual(readOwnerDm({ events, reader: R, filters: [] }), { ok: false, why: 'bad-args' });
  assert.deepEqual(readOwnerDm(null), { ok: false, why: 'forbidden' });
  assert.equal(typeof readOwnerDm({ events: [{ get id() { throw new Error('x'); } }], reader: R }).ok, 'boolean');
  assert.equal(typeof readOwnerDm({ get events() { throw new Error('x'); }, reader: R }).ok, 'boolean');
});

test('域1b：filters 边界/两写法/忽略大小写/坏参；cursor 分页与坏 cursor；filtersForAudit', () => {
  const t1 = '2026-12-16T01:00:00Z', t2 = '2026-12-16T02:00:00Z';
  const A = E('a', t1, { body: 'Hello Alpha' });
  const B = E('b', t2, { body: 'beta HELLO', refs: ['r1'] });
  const C = E('c', t2, { body: 'Gamma', audience: { kind: 'person', id: 'p2' } });
  const events = [C, A, B];
  assert.deepEqual(read(events).items.map((x) => x.id), ['a', 'c', 'b'], 'ts 升序同 ts 账本序');
  const ids = (filters, extra) => { const x = read(events, { filters, ...extra }); assert.equal(x.ok, true); return x.items.map((i) => i.id); };
  assert.deepEqual(ids({ from: t2 }), ['c', 'b']); assert.deepEqual(ids({ to: Date.parse(t2) }), ['a', 'c', 'b']);
  assert.deepEqual(ids({ from: t2, to: t2 }), ['c', 'b']); assert.deepEqual(ids({ person: 'p2' }), ['c']); assert.deepEqual(ids({ person: 'person:p2' }), ['c']);
  assert.deepEqual(ids({ keyword: 'hello' }), ['a', 'b']); assert.deepEqual(ids({ keyword: '' }), ['a', 'c', 'b']);
  for (const f of [{ from: 'nope' }, { to: null }, { person: '' }, { person: 'person:' }, { person: 7 }, { keyword: 7 }, { limit: 0 }, { limit: 51 }, { limit: 1.5 }, { limit: '2' }])
    assert.deepEqual(readOwnerDm({ events, reader: R, filters: f }), { ok: false, why: 'bad-filter' });
  assert.deepEqual(readOwnerDm({ events, reader: R, filters: { limit: 3 }, opts: { maxLimit: 2 } }), { ok: false, why: 'bad-filter' });
  assert.equal(readOwnerDm({ events, reader: R, filters: { limit: 2 }, opts: { maxLimit: 2 } }).items.length, 2);
  const p1 = read(events, { filters: { limit: 2 } });
  assert.deepEqual(p1.items.map((x) => x.id), ['a', 'c']); assert.equal(p1.count, 3); assert.equal(typeof p1.cursor, 'string');
  const p2 = read(events, { filters: { limit: 2, cursor: p1.cursor } });
  assert.deepEqual(p2.items.map((x) => x.id), ['b']); assert.equal(p2.count, 3); assert.equal(p2.cursor, null);
  assert.equal(new Set([...p1.items, ...p2.items].map((x) => x.id)).size, 3);
  const end = read(events, { filters: { cursor: Buffer.from(JSON.stringify({ offset: 3 })).toString('base64url') } });
  assert.equal(end.ok, true); assert.deepEqual(end.items, []); assert.equal(end.cursor, null);
  for (const c of ['!!!', 'not-json', Buffer.from('{"offset":-1}').toString('base64url'), Buffer.from('{"offset":1.5}').toString('base64url'), Buffer.from('{"offset":99}').toString('base64url'), 7, ''])
    assert.deepEqual(readOwnerDm({ events, reader: R, filters: { cursor: c } }), { ok: false, why: 'bad-cursor' });
  assert.deepEqual(filtersForAudit({ from: t1, to: new Date(t2), person: 'p2', keyword: 'hi', cursor: 'x', limit: 2, body: 'secret' }), { from: t1, to: '2026-12-16T02:00:00.000Z', person: 'p2', keyword: 'hi' });
  assert.deepEqual(filtersForAudit(null), {}); assert.deepEqual(filtersForAudit('x'), {}); assert.deepEqual(filtersForAudit({ from: 'bad', keyword: 7 }), {});
});

test('域2：审计只记三字段（无正文）/ at 归一 / 90 天 / 坏行跳过 / prune / delete / io / 原子写', (t) => {
  assert.equal(AUDIT_RETENTION_DAYS, 90); assert.ok(Object.isFrozen(AUDIT_FIELDS)); assert.deepEqual([...AUDIT_FIELDS], ['at', 'filters', 'resultCount']);
  const dir = tmp(t); const file = viewRecordsFile(dir);
  assert.equal(file, join(dir, 'view-records.jsonl'));
  const a0 = appendOwnerReadAudit({ file, at: new Date('2026-12-15T00:00:00Z'), filters: { from: '2026-12-01T00:00:00Z', to: '2026-12-15T00:00:00Z', person: 'p1', keyword: 'kw', body: 'secretbody', refs: ['secretref'], summary: 's' }, resultCount: 3, extra: 'toplevelsecret' });
  assert.equal(a0.ok, true); assert.deepEqual(Object.keys(a0.record).sort(), ['at', 'filters', 'resultCount']);
  const raw0 = readFileSync(file, 'utf8');
  assert.equal(raw0.includes('secretbody') || raw0.includes('secretref') || raw0.includes('toplevelsecret'), false);
  assert.deepEqual(JSON.parse(raw0.trim()), { at: '2026-12-15T00:00:00.000Z', filters: { from: '2026-12-01T00:00:00Z', to: '2026-12-15T00:00:00Z', person: 'p1', keyword: 'kw' }, resultCount: 3 });
  assert.deepEqual(Object.keys(JSON.parse(raw0.trim()).filters).sort(), ['from', 'keyword', 'person', 'to']);
  for (const bad of [null, {}, { file, at: NOW, resultCount: -1 }, { file, at: NOW, resultCount: 1.5 }, { file, at: 'bad', resultCount: 0 }, { file: '', at: NOW, resultCount: 0 }, { file, at: NOW, resultCount: '0' }])
    assert.deepEqual(appendOwnerReadAudit(bad), { ok: false, why: 'bad-args' });
  appendOwnerReadAudit({ file, at: NOWMS - 91 * DAY, filters: {}, resultCount: 0 });
  appendOwnerReadAudit({ file, at: NOWMS - 90 * DAY, filters: 'x', resultCount: 1 });
  appendFileSync(file, 'not json\n');
  appendFileSync(file, JSON.stringify({ at: NOW, filters: {}, resultCount: 2, body: 'leak' }) + '\n');
  const snap = readFileSync(file, 'utf8');
  const rd = readOwnerReadAudit({ file, now: () => NOWMS });
  assert.equal(rd.ok, true); assert.equal(rd.total, rd.records.length); assert.deepEqual(rd.records.map((r) => [r.index, r.resultCount]), [[0, 3], [2, 1]]);
  assert.deepEqual(Object.keys(rd.records[0]).sort(), ['at', 'filters', 'index', 'resultCount']);
  assert.deepEqual(rd.records[1].filters, {});
  assert.equal(readFileSync(file, 'utf8'), snap, 'read 不改文件');
  assert.deepEqual(pruneOwnerReadAudit({ file, now: () => NOWMS }), { ok: true, kept: 2, removed: 3 });
  const after = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(after.map((r) => r.resultCount), [3, 1]);
  assert.equal(after.every((r) => Object.keys(r).sort().join() === 'at,filters,resultCount'), true);
  assert.deepEqual(readOwnerReadAudit({ file, now: NOWMS }).records.map((r) => [r.index, r.resultCount]), [[0, 3], [1, 1]]);
  const ops = []; const spy = { ...fs, writeFileSync(p, ...a) { ops.push(p); return fs.writeFileSync(p, ...a); }, renameSync(a, b) { ops.push(b); return fs.renameSync(a, b); } };
  appendOwnerReadAudit({ file, at: NOW, filters: {}, resultCount: 7 });
  assert.deepEqual(deleteOwnerReadAudit({ file, indexes: [1, 99, -1], now: NOWMS }), { ok: true, removed: 1, kept: 2 });
  assert.deepEqual(readOwnerReadAudit({ file, now: NOWMS }).records.map((r) => r.resultCount), [3, 7]);
  for (const bad of [{ file }, { file, indexes: [] }, { file, indexes: [1.5] }, { file, indexes: '0' }]) assert.deepEqual(deleteOwnerReadAudit(bad), { ok: false, why: 'bad-args' });
  assert.deepEqual(deleteOwnerReadAudit({ file, all: true, fsImpl: spy }), { ok: true, removed: 2, kept: 0 });
  assert.equal(existsSync(file), true); assert.equal(readFileSync(file, 'utf8'), '');
  assert.ok(ops.some((p) => p.startsWith(file + '.tmp-'))); assert.equal(ops.includes(file), true);
  const missing = join(dir, 'nope.jsonl');
  assert.deepEqual(readOwnerReadAudit({ file: missing }), { ok: true, records: [], total: 0 });
  assert.deepEqual(pruneOwnerReadAudit({ file: missing, now: NOWMS }), { ok: true, kept: 0, removed: 0 });
  assert.deepEqual(deleteOwnerReadAudit({ file: missing, all: true }), { ok: true, removed: 0, kept: 0 });
  assert.equal(existsSync(missing), false);
  const badAppend = { ...fs, appendFileSync() { throw new Error('disk full'); } };
  assert.deepEqual(appendOwnerReadAudit({ file: join(dir, 'x.jsonl'), at: NOW, filters: {}, resultCount: 0, fsImpl: badAppend }), { ok: false, why: 'io' });
  const badRead = { ...fs, readFileSync() { throw Object.assign(new Error('x'), { code: 'EACCES' }); } };
  assert.deepEqual(readOwnerReadAudit({ file, fsImpl: badRead }), { ok: false, why: 'io' });
  assert.deepEqual(pruneOwnerReadAudit({ file, now: NOWMS, fsImpl: badRead }), { ok: false, why: 'io' });
  assert.deepEqual(deleteOwnerReadAudit({ file, all: true, fsImpl: badRead }), { ok: false, why: 'io' });
  const wf = join(dir, 'w.jsonl'); appendOwnerReadAudit({ file: wf, at: NOW, filters: {}, resultCount: 1 });
  const orig = readFileSync(wf, 'utf8'); const badWrite = { ...fs, writeFileSync() { throw new Error('x'); } };
  assert.deepEqual(pruneOwnerReadAudit({ file: wf, now: NOWMS, fsImpl: badWrite }), { ok: false, why: 'io' });
  assert.deepEqual(deleteOwnerReadAudit({ file: wf, all: true, fsImpl: badWrite }), { ok: false, why: 'io' });
  assert.equal(readFileSync(wf, 'utf8'), orig);
  if (process.platform !== 'win32') {
    const pd = join(dir, 'perm'); const pf = viewRecordsFile(pd);
    appendOwnerReadAudit({ file: pf, at: NOW, filters: {}, resultCount: 0 });
    assert.equal(statSync(pf).mode & 0o777, 0o600); assert.equal(statSync(pd).mode & 0o777, 0o700);
  }
  for (const n of [null, 'x', 7, { get file() { throw new Error('x'); } }]) {
    for (const fn of [appendOwnerReadAudit, readOwnerReadAudit, pruneOwnerReadAudit, deleteOwnerReadAudit]) assert.equal(fn(n).ok, false);
  }
});

test('域3：隔离审计不触碰账本 / 文件与返回不含正文 / 删除按 index 对应 / 永不抛', (t) => {
  const dir = tmp(t); const ledger = join(dir, 'events.jsonl');
  const live = JSON.stringify({ id: 'ledger-id', body: 'ledger-secret', ts: NOW }) + '\n'; writeFileSync(ledger, live);
  const file = viewRecordsFile(dir);
  const body = 'privatemessage'; const events = [E('a', NOW, { body }), E('b', NOW, { body: 'second' })];
  const snapEv = JSON.stringify(events);
  const r = read(events);
  assert.equal(r.ok, true); assert.equal(r.items[0].body, body); assert.equal(JSON.stringify(events), snapEv, 'readOwnerDm 不改入参');
  const ap = appendOwnerReadAudit({ file, at: NOW, filters: { person: 'p1', keyword: 'private' }, resultCount: r.count });
  assert.equal(ap.ok, true); assert.equal(JSON.stringify(ap).includes(body), false); assert.equal(readFileSync(file, 'utf8').includes(body), false);
  const rd = readOwnerReadAudit({ file, now: NOWMS }); assert.equal(rd.ok, true); assert.equal(JSON.stringify(rd).includes(body), false);
  assert.equal(JSON.stringify(pruneOwnerReadAudit({ file, now: NOWMS })).includes(body), false);
  const del = deleteOwnerReadAudit({ file, all: true }); assert.deepEqual(del, { ok: true, removed: 1, kept: 0 }); assert.equal(JSON.stringify(del).includes(body), false);
  assert.equal(readFileSync(ledger, 'utf8'), live, '账本不被触碰');
  assert.equal(readFileSync(file, 'utf8'), '');
  for (const n of [null, 'x', 7, {}]) assert.equal(readOwnerDm(n).ok, false);
  assert.equal(readOwnerDm({ events: [], reader: R, filters: null }).ok, true);
  assert.equal(readOwnerDm({ events: [], reader: R }).ok, true);
});
