import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createLifecycleManager } from '../../src/lifecyclemanager.js';
import { openLedger, setLifecycleWriteFence, isLifecycleWriteFenced } from '../../src/ledger.js';
import { apply } from '../../plugin/index.js';

const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'instance-1' };
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'guest-1' };
const UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'instance-1' };
let idSeq = 0;

function fixture(t, over = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'perch-lifecycle-'));
  const ledgerFile = path.join(root, 'events.jsonl');
  openLedger({ file: ledgerFile }).append({ id: 'seed-event', turn_id: 'seed', type: 'utterance', ts: '2026-12-21T10:00:00.000Z', body: 'synthetic', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  t.after(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* cleanup */ } });
  let stopped = 0, resumed = [];
  const manager = createLifecycleManager({ root, ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}`, stopForLifecycle: () => { stopped += 1; }, resumeAfterLifecycle: (epoch) => resumed.push(epoch), ...over });
  return { root, ledgerFile, manager, stopped: () => stopped, resumed };
}
const prep = (manager, action = 'reset') => manager.prepare(action);
async function waitFor(manager, opId, terminal = ['done', 'failed', 'recovering']) {
  for (let i = 0; i < 100; i += 1) {
    const current = manager.status(opId);
    if (terminal.includes(current.status)) return current;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('lifecycle operation did not settle');
}

test('reset commits v1 events and audit ids, fences ordinary append during stop, clears/resumes at next epoch', async (t) => {
  const h = fixture(t); let blocked = false;
  const originalStop = h.manager.stopForLifecycle;
  // Prove the shared ledger gate used by all ledger handles rejects while stopped.
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}`,
    stopForLifecycle() { originalStop(); try { openLedger({ file: h.ledgerFile }).append({ type: 'utterance', body: 'blocked', source: { kind: 'her' }, audience: { kind: 'owner' } }); } catch (e) { blocked = e?.context?.why === 'lifecycle-busy'; } },
    resumeAfterLifecycle: (epoch) => h.resumed.push(epoch) });
  const token = prep(manager);
  const out = await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' });
  assert.deepEqual([out.ok, out.status, blocked], [true, 'stopping', false]);
  const result = await waitFor(manager, token.opId);
  assert.deepEqual([result.status, result.stage, blocked], ['done', 'complete', true]);
  assert.deepEqual(h.resumed, [2]);
  const events = JSON.parse(`[${readFileSync(h.ledgerFile, 'utf8').trim().split('\n').join(',')}]`);
  assert.deepEqual(events.slice(-2).map((e) => e.type), ['reset-started', 'reset-completed']);
  assert.ok(events.at(-1).body.includes('原因：test reset'), '重置原因写进 reset-completed 正文，当前 epoch 读得到');
  assert.ok(events.at(-1).tags.some((tag) => tag.startsWith('lifecycle-audit:')));
  const audits = readFileSync(path.join(h.root, 'audit', 'lifecycle.jsonl'), 'utf8').trim().split('\n').map((s) => JSON.parse(s));
  assert.equal(audits.length, 2); assert.ok(audits.every((a) => typeof a.auditId === 'string'));
});

test('reset failure after started resumes the previous epoch and reports a safe failure', async (t) => {
  const h = fixture(t);
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'appendFileSync') return (file, text, opts) => {
      if (String(file).endsWith(path.join('audit', 'lifecycle.jsonl')) && String(text).includes('reset-completed')) throw new Error('private path and stack are suppressed');
      return fs.appendFileSync(file, text, opts);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}`, resumeAfterLifecycle: (epoch) => h.resumed.push(epoch) });
  const token = prep(manager);
  const out = await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' });
  assert.deepEqual(out, { ok: true, opId: token.opId, status: 'stopping' });
  const result = await waitFor(manager, token.opId);
  assert.deepEqual([result.status, result.error.code], ['failed', 'ledger-write-failed']);
  assert.deepEqual(h.resumed, [1]);
  const types = readFileSync(h.ledgerFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line).type);
  assert.deepEqual(types.slice(-1), ['reset-started'], 'failure does not append reset-completed');
});

test('reset runtime restart failure stays failed after epoch commit and can recover on next start', async (t) => {
  const h = fixture(t);
  let failRestart = true;
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}`, resumeAfterLifecycle: () => { if (failRestart) return false; return true; } });
  const token = prep(manager);
  assert.equal((await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' })).status, 'stopping');
  let status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.stage, status.error.code], ['failed', 'restarting', 'restart-failed']);
  assert.deepEqual(readFileSync(h.ledgerFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line).type).slice(-2), ['reset-started', 'reset-completed']);
  failRestart = false;
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', resumeAfterLifecycle: () => true });
  assert.deepEqual(restarted.recoverReset(), { ok: true, recovered: true });
  status = restarted.status(token.opId);
  assert.deepEqual([status.status, status.stage], ['done', 'complete']);
});

test('reset startup recovery uses reset-completed ledger facts for both persistence crash windows', async (t) => {
  for (const crashWindow of ['after-event-before-restarting-write', 'after-resume-before-done-write']) {
    const h = fixture(t);
    const token = prep(h.manager);
    assert.equal((await h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'crash recovery test' })).status, 'stopping');
    assert.equal((await waitFor(h.manager, token.opId)).status, 'done');
    const stateFile = path.join(h.root, 'lifecycle', 'operations.json');
    const state = JSON.parse(readFileSync(stateFile, 'utf8'));
    const op = state.operations[token.opId];
    op.status = crashWindow === 'after-event-before-restarting-write' ? 'applying' : 'restarting';
    op.stage = crashWindow === 'after-event-before-restarting-write' ? 'writing-reset-events' : 'restoring-runtime';
    op.epoch = crashWindow === 'after-event-before-restarting-write' ? 1 : 2;
    op.epochCommitted = crashWindow === 'after-event-before-restarting-write' ? false : true;
    writeFileSync(stateFile, JSON.stringify(state));
    const resumed = [];
    const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', resumeAfterLifecycle: (epoch) => resumed.push(epoch) });
    assert.deepEqual(restarted.recoverReset(), { ok: true, recovered: true });
    assert.deepEqual(resumed, [2]);
    assert.deepEqual([restarted.status(token.opId).status, restarted.status(token.opId).stage], ['done', 'complete']);
  }
});

test('deletion terminal and in-progress markers block historical reset recovery and keep the write fence', (t) => {
  for (const markerKind of ['terminal', 'in-progress']) {
    const h = fixture(t);
    const opId = `historical-reset-${markerKind}`;
    const stateDir = path.join(h.root, 'lifecycle');
    fs.mkdirSync(stateDir, { recursive: true });
    writeFileSync(path.join(stateDir, 'operations.json'), JSON.stringify({ version: 1, operations: { [opId]: { opId, action: 'reset', status: 'failed', stage: 'restarting', epoch: 2, epochCommitted: true, error: { code: 'restart-failed' } } }, tokens: {} }));
    const markerFile = markerKind === 'terminal' ? 'deletion-audit.json' : 'deletion-in-progress.json';
    writeFileSync(path.join(h.root, markerFile), JSON.stringify(markerKind === 'terminal'
      ? { deletedAt: Date.now(), scopes: ['root'], result: 'no-recoverable-content' }
      : { version: 1, opId: 'delete-in-progress', action: 'delete', status: 'recovering', recovering: true }));
    if (markerKind === 'terminal') writeFileSync(path.join(h.root, 'deletion-in-progress.json'), JSON.stringify({ version: 1, opId: 'delete-terminal', action: 'delete', status: 'done', stage: 'complete' }));
    let resumed = 0;
    const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', resumeAfterLifecycle: () => { resumed += 1; } });
    try {
      assert.deepEqual(manager.recoverReset(), { ok: true, recovered: false });
      assert.equal(resumed, 0);
      assert.equal(manager.status(markerKind === 'terminal' ? 'delete-terminal' : 'delete-in-progress').status, markerKind === 'terminal' ? 'done' : 'recovering');
      assert.throws(() => openLedger({ file: h.ledgerFile }).append({ type: 'utterance', body: 'blocked', source: { kind: 'her' }, audience: { kind: 'owner' } }), (error) => error?.context?.why === 'lifecycle-busy');
      assert.equal(existsSync(path.join(h.root, markerFile)), true);
    } finally { setLifecycleWriteFence(h.ledgerFile, false); }
  }
});

test('stop failure never enters applying and deletion recovery checks stop result', async (t) => {
  const h = fixture(t, { stopForLifecycle: () => false });
  const token = prep(h.manager, 'delete');
  assert.equal((await h.manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(h.manager, token.opId);
  assert.deepEqual([status.status, status.stage, status.error.code], ['failed', 'failed', 'runtime-stop-failed']);
  assert.equal(existsSync(path.join(h.root, 'deletion-in-progress.json')), false);
  const recovery = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', stopForLifecycle: () => false });
  writeFileSync(path.join(h.root, 'deletion-in-progress.json'), JSON.stringify({ version: 1, opId: 'recover', action: 'delete', status: 'recovering', recovering: true }));
  assert.deepEqual(recovery.recoverDelete(), { ok: false, recovered: true, why: 'runtime-stop-failed' });
  assert.equal(JSON.parse(readFileSync(path.join(h.root, 'deletion-in-progress.json'), 'utf8')).status, 'recovering');
});

test('failed runtime stop restores the prior append fence for false and thrown callbacks', async (t) => {
  for (const stopForLifecycle of [() => false, () => { throw new Error('stop failed'); }]) {
    const h = fixture(t, { stopForLifecycle });
    const token = prep(h.manager);
    const result = await h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'retryable stop test' });
    assert.equal(result.status, 'stopping');
    const status = await waitFor(h.manager, token.opId);
    assert.deepEqual([status.status, status.error.code], ['failed', 'runtime-stop-failed']);
    const appended = openLedger({ file: h.ledgerFile }).append({ id: `after-stop-${idSeq++}`, turn_id: 'after-stop', type: 'utterance', ts: new Date().toISOString(), body: 'after failed stop', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
    assert.ok(appended.id);
    assert.equal(h.manager.prepare('reset').ok, true, 'a new confirmation can be prepared after stop failure');
  }
});

test('failed runtime stop preserves a write fence that was already installed', async (t) => {
  const h = fixture(t, { stopForLifecycle: () => false });
  setLifecycleWriteFence(h.ledgerFile, true);
  try {
    const token = prep(h.manager);
    await h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'preserve fence test' });
    const status = await waitFor(h.manager, token.opId);
    assert.deepEqual([status.status, status.error.code], ['failed', 'runtime-stop-failed']);
    assert.throws(() => openLedger({ file: h.ledgerFile }).append({ id: 'blocked-by-existing-fence', turn_id: 'test', type: 'utterance', ts: new Date().toISOString(), body: 'blocked', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } }), (error) => error?.context?.why === 'lifecycle-busy');
  } finally { setLifecycleWriteFence(h.ledgerFile, false); }
});

test('different managers serialize different lifecycle operations, including reset against delete', async (t) => {
  for (const actions of [['reset', 'reset'], ['reset', 'delete']]) {
    const h = fixture(t);
    const first = h.manager;
    const second = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}` });
    const one = prep(first, actions[0]);
    const two = prep(second, actions[1]);
    const results = await Promise.all([
      first.execute(actions[0], { opId: one.opId, confirmToken: one.confirmToken, reason: 'concurrent reset' }),
      second.execute(actions[1], { opId: two.opId, confirmToken: two.confirmToken, reason: 'concurrent reset' }),
    ]);
    assert.equal(results.filter((item) => item.ok).length, 1);
    assert.equal(results.filter((item) => item.reason === 'runtime-busy').length, 1);
    const rejected = results[0].reason === 'runtime-busy' ? one : two;
    const rejectedManager = results[0].reason === 'runtime-busy' ? first : second;
    assert.equal(rejectedManager.status(rejected.opId).status, 'pending', 'rejected operation remains pending with its token unconsumed');
  }
});

test('delete recursively clears root and leaves only the two minimal root markers', async (t) => {
  const h = fixture(t);
  writeFileSync(path.join(h.root, 'private.txt'), 'synthetic private body');
  const token = prep(h.manager, 'delete');
  const out = await h.manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken });
  assert.deepEqual(out, { ok: true, opId: token.opId, status: 'stopping' });
  assert.equal((await waitFor(h.manager, token.opId)).status, 'done');
  assert.deepEqual(readdirSync(h.root).sort(), ['deletion-audit.json', 'deletion-in-progress.json']);
  const audit = JSON.parse(readFileSync(path.join(h.root, 'deletion-audit.json'), 'utf8'));
  assert.deepEqual(Object.keys(audit).sort(), ['deletedAt', 'result', 'scopes']);
  assert.deepEqual(audit.scopes, ['root']); assert.equal(audit.result, 'no-recoverable-content');
  assert.equal(existsSync(path.join(h.root, 'events.jsonl')), false);
  assert.equal(h.manager.prepare('reset').reason, 'already-deleted');
  assert.equal(h.manager.status(token.opId).status, 'done');
  let stopped = false;
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', stopForLifecycle: () => { stopped = true; } });
  assert.deepEqual(restarted.recoverDelete(), { ok: true, recovered: false, terminal: true });
  assert.equal(stopped, true, '删除终态的重启仍停运行时');
  assert.equal(restarted.prepare('reset').reason, 'already-deleted');
});

test('delete requested ledger failure is visible from deletion progress status', async (t) => {
  const h = fixture(t);
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'appendFileSync') return (file, text, opts) => {
      if (String(file).endsWith(path.join('audit', 'lifecycle.jsonl'))) throw new Error('simulated ledger audit failure');
      return fs.appendFileSync(file, text, opts);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.equal(status.error.code, 'ledger-write-failed');
  assert.equal(existsSync(path.join(h.root, 'deletion-in-progress.json')), false);
  const ledgerBeforeRecovery = readFileSync(h.ledgerFile, 'utf8');
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1' });
  assert.deepEqual(restarted.recoverDelete(), { ok: true, recovered: false });
  assert.equal(readFileSync(h.ledgerFile, 'utf8'), ledgerBeforeRecovery);
  assert.equal(existsSync(path.join(h.root, 'events.jsonl')), true);
});

test('delete partial work reports recovery scope and startup recovery finishes safely', async (t) => {
  const h = fixture(t); const blockedFile = path.join(h.root, 'blocked.txt'); writeFileSync(blockedFile, 'synthetic');
  const fsImpl = new Proxy(fs, { get(target, prop) { if (prop === 'rmSync') return (p, opts) => { if (path.resolve(String(p)) === blockedFile) throw new Error('simulated'); return fs.rmSync(p, opts); }; return Reflect.get(target, prop); } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  const failed = await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken });
  assert.deepEqual(failed, { ok: true, opId: token.opId, status: 'stopping' });
  const status = await waitFor(manager, token.opId);
  assert.equal(status.status, 'recovering'); assert.equal(status.error.code, 'partial');
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1' });
  assert.equal(restarted.recoverDelete().ok, true);
  assert.equal(restarted.status(token.opId).status, 'done');
  assert.deepEqual(readdirSync(h.root).sort(), ['deletion-audit.json', 'deletion-in-progress.json']);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path.join(h.root, 'deletion-audit.json'), 'utf8'))).sort(), ['deletedAt', 'result', 'scopes']);
});

test('delete traversal exceptions publish failed status without recreating lifecycle state', async (t) => {
  const h = fixture(t);
  const badDirectory = path.join(h.root, 'zz-unreadable');
  fs.mkdirSync(badDirectory);
  writeFileSync(path.join(badDirectory, 'item.txt'), 'synthetic');
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'readdirSync') return (directory, options) => {
      if (path.resolve(String(directory)) === path.resolve(badDirectory)) throw new Error('simulated unreadable directory');
      return fs.readdirSync(directory, options);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.error.code], ['failed', 'io-error']);
  assert.equal(existsSync(path.join(h.root, 'lifecycle')), false);
});

test('delete final progress write failure remains queryable as failed', async (t) => {
  const h = fixture(t);
  const marker = path.join(h.root, 'deletion-in-progress.json');
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'renameSync') return (from, to) => {
      if (path.resolve(String(to)) === path.resolve(marker)) {
        try { if (JSON.parse(fs.readFileSync(from, 'utf8')).status === 'done') throw new Error('simulated final marker failure'); } catch (error) { if (error?.message === 'simulated final marker failure') throw error; }
      }
      return fs.renameSync(from, to);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.error.code], ['failed', 'io-error']);
  assert.equal(existsSync(path.join(h.root, 'lifecycle')), false);
});

test('plugin startup remains held after delete recovery failure or any surviving deletion marker', (t) => {
  for (const mode of ['audit-write-failure', 'final-marker-write-failure', 'existing-terminal-marker', 'successful-recovery']) {
    const h = fixture(t);
    const marker = path.join(h.root, 'deletion-in-progress.json');
    const audit = path.join(h.root, 'deletion-audit.json');
    writeFileSync(marker, JSON.stringify({ version: 1, opId: `startup-${mode}`, action: 'delete', status: mode === 'existing-terminal-marker' ? 'done' : 'recovering', recovering: true }));
    if (mode === 'existing-terminal-marker') writeFileSync(audit, JSON.stringify({ deletedAt: Date.now(), scopes: ['root'], result: 'no-recoverable-content' }));
    let fsImpl = fs;
    if (mode === 'audit-write-failure' || mode === 'final-marker-write-failure') fsImpl = new Proxy(fs, { get(target, prop) {
      if (prop === 'renameSync') return (from, to) => {
        if (mode === 'audit-write-failure' && path.resolve(String(to)) === path.resolve(audit)) throw new Error('simulated audit write failure');
        if (mode === 'final-marker-write-failure' && path.resolve(String(to)) === path.resolve(marker)) {
          try { if (JSON.parse(fs.readFileSync(from, 'utf8')).status === 'done') throw new Error('simulated final marker failure'); } catch (error) { if (error?.message === 'simulated final marker failure') throw error; }
        }
        return fs.renameSync(from, to);
      };
      return Reflect.get(target, prop);
    } });
    let wakeStarts = 0, qqStarts = 0;
    const originalSetInterval = globalThis.setInterval;
    class FakeWebSocket { constructor() { qqStarts += 1; this.close = () => {}; } }
    globalThis.setInterval = () => { wakeStarts += 1; return { unref() {} }; };
    try {
      const routes = [];
      const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } };
      apply(ctx, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl,
        qq: { enabled: true, wsUrl: 'ws://fixture.invalid:1', accountId: 'self-1', WebSocket: FakeWebSocket } });
      assert.equal(wakeStarts, 0, `${mode}: wake timer was not started`);
      assert.equal(qqStarts, 0, `${mode}: QQ was not started`);
      assert.throws(() => openLedger({ file: h.ledgerFile }).append({ id: `blocked-${mode}`, turn_id: 'blocked', type: 'utterance', ts: new Date().toISOString(), body: 'blocked', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } }), (error) => error?.context?.why === 'lifecycle-busy');
      assert.equal(isLifecycleWriteFenced(h.ledgerFile), true, `${mode}: lifecycle write fence stays installed`);
      assert.equal(existsSync(marker), true);
      if (mode === 'audit-write-failure') assert.equal(existsSync(audit), false);
      if (mode !== 'audit-write-failure') assert.equal(existsSync(audit), true);
      if (mode === 'successful-recovery') assert.equal(JSON.parse(readFileSync(marker, 'utf8')).status, 'done');
    } finally {
      globalThis.setInterval = originalSetInterval;
      setLifecycleWriteFence(h.ledgerFile, false);
    }
  }
});

test('plugin startup starts wake and QQ when no deletion marker exists', (t) => {
  const h = fixture(t);
  let wakeStarts = 0, qqStarts = 0;
  const originalSetInterval = globalThis.setInterval;
  class FakeWebSocket { constructor() { qqStarts += 1; this.close = () => {}; } }
  globalThis.setInterval = () => { wakeStarts += 1; return { unref() {} }; };
  try {
    const routes = [];
    const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } };
    apply(ctx, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1',
      qq: { enabled: true, wsUrl: 'ws://fixture.invalid:1', accountId: 'self-1', WebSocket: FakeWebSocket } });
    assert.equal(qqStarts, 1, 'QQ client connects on a clean startup');
    assert.ok(wakeStarts >= 1, 'wake timer starts on a clean startup');
    assert.equal(isLifecycleWriteFenced(h.ledgerFile), false, 'clean startup leaves the ledger writable');
  } finally {
    globalThis.setInterval = originalSetInterval;
    setLifecycleWriteFence(h.ledgerFile, false);
  }
});

test('reset restarting persistence failure is recorded as committed restart-failed and recovery resumes only the new epoch', async (t) => {
  const h = fixture(t);
  t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
  const stateFile = path.join(h.root, 'lifecycle', 'operations.json');
  const simulated = 'simulated restarting write failure';
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'renameSync') return (from, to) => {
      if (path.resolve(String(to)) === path.resolve(stateFile)) {
        try {
          const state = JSON.parse(fs.readFileSync(from, 'utf8'));
          if (Object.values(state.operations || {}).some((op) => op.status === 'restarting')) throw new Error(simulated);
        } catch (error) { if (error?.message === simulated) throw error; }
      }
      return fs.renameSync(from, to);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}`, resumeAfterLifecycle: (epoch) => h.resumed.push(epoch) });
  const token = prep(manager);
  assert.equal((await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'restarting persistence failure' })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.stage, status.error.code], ['failed', 'restarting', 'restart-failed']);
  assert.deepEqual(h.resumed, [], 'runtime was not resumed after the failed restarting write');
  assert.equal(isLifecycleWriteFenced(h.ledgerFile), true, 'write fence stays until recovery');
  const persisted = JSON.parse(readFileSync(stateFile, 'utf8')).operations[token.opId];
  assert.equal(persisted.status, 'failed'); assert.equal(persisted.stage, 'restarting');
  assert.deepEqual(persisted.error, { code: 'restart-failed' });
  assert.equal(persisted.epochCommitted, true); assert.equal(persisted.epoch, 2);
  const types = readFileSync(h.ledgerFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line).type);
  assert.deepEqual(types.slice(-2), ['reset-started', 'reset-completed']);
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', resumeAfterLifecycle: (epoch) => h.resumed.push(epoch) });
  assert.deepEqual(restarted.recoverReset(), { ok: true, recovered: true });
  assert.deepEqual(h.resumed, [2], 'restart recovery resumes the ledger-committed epoch + 1');
  assert.deepEqual([restarted.status(token.opId).status, restarted.status(token.opId).stage], ['done', 'complete']);
  const final = JSON.parse(readFileSync(stateFile, 'utf8')).operations[token.opId];
  assert.equal(final.epochCommitted, true); assert.equal(final.epoch, 2); assert.equal(final.error, undefined);
  assert.equal(isLifecycleWriteFenced(h.ledgerFile), false, 'successful recovery releases the write fence');
});

test('reset done persistence failure after runtime resume is also recorded as committed restart-failed', async (t) => {
  const h = fixture(t);
  t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
  const stateFile = path.join(h.root, 'lifecycle', 'operations.json');
  const simulated = 'simulated done write failure';
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'renameSync') return (from, to) => {
      if (path.resolve(String(to)) === path.resolve(stateFile)) {
        try {
          const state = JSON.parse(fs.readFileSync(from, 'utf8'));
          if (Object.values(state.operations || {}).some((op) => op.status === 'done')) throw new Error(simulated);
        } catch (error) { if (error?.message === simulated) throw error; }
      }
      return fs.renameSync(from, to);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}`, resumeAfterLifecycle: (epoch) => h.resumed.push(epoch) });
  const token = prep(manager);
  assert.equal((await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'done persistence failure' })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.stage, status.error.code], ['failed', 'restarting', 'restart-failed']);
  assert.deepEqual(h.resumed, [2], 'runtime resumed at the new epoch before the done write failed');
  const persisted = JSON.parse(readFileSync(stateFile, 'utf8')).operations[token.opId];
  assert.equal(persisted.status, 'failed'); assert.equal(persisted.epochCommitted, true); assert.equal(persisted.epoch, 2);
  const nextResumed = [];
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', resumeAfterLifecycle: (epoch) => nextResumed.push(epoch) });
  assert.deepEqual(restarted.recoverReset(), { ok: true, recovered: true });
  assert.deepEqual(nextResumed, [2], 'restart recovery resumes only the new epoch');
  assert.deepEqual([restarted.status(token.opId).status, restarted.status(token.opId).stage], ['done', 'complete']);
});

test('delete recovery does not report done when final progress marker write fails after audit commit', (t) => {
  const h = fixture(t);
  const marker = path.join(h.root, 'deletion-in-progress.json');
  writeFileSync(marker, JSON.stringify({ version: 1, opId: 'recover-final', action: 'delete', status: 'recovering', stage: 'write-deletion-audit', recovering: true, needsAttention: true, remainingScopes: [] }));
  writeFileSync(path.join(h.root, 'deletion-audit.json'), JSON.stringify({ deletedAt: Date.now(), scopes: ['root'], result: 'no-recoverable-content' }));
  const fsImpl = new Proxy(fs, { get(target, prop) { if (prop === 'renameSync') return (from, to) => { if (path.resolve(String(to)) === path.resolve(marker)) throw new Error('simulated marker failure'); return fs.renameSync(from, to); }; return Reflect.get(target, prop); } });
  const failed = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl }).recoverDelete();
  assert.deepEqual(failed, { ok: false, recovered: true, why: 'io-error' });
  assert.equal(JSON.parse(readFileSync(marker, 'utf8')).status, 'recovering');
  assert.deepEqual(createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1' }).recoverDelete(), { ok: true, recovered: false, terminal: true });
  assert.equal(JSON.parse(readFileSync(marker, 'utf8')).status, 'done');
});

test('vault persists one-use tokens; replay, expiry, and cross-instance binding are rejected', async (t) => {
  let time = 1_000_000;
  const h = fixture(t, { now: () => time });
  const token = prep(h.manager);
  assert.equal(existsSync(path.join(h.root, 'lifecycle', 'confirm-vault.json')), true);
  const restarted = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-2', now: () => time });
  assert.equal((await restarted.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' })).reason, 'confirm-invalid');
  time += 300_000;
  assert.equal((await h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' })).reason, 'confirm-expired');
  const fresh = prep(h.manager);
  assert.equal((await h.manager.execute('reset', { opId: fresh.opId, confirmToken: fresh.confirmToken, reason: 'test reset' })).status, 'stopping');
  assert.equal((await h.manager.execute('reset', { opId: fresh.opId, confirmToken: fresh.confirmToken, reason: 'test reset' })).reason, 'confirm-consumed');
  await waitFor(h.manager, fresh.opId);
});

test('two independent managers atomically consume the same persisted confirmation once', async (t) => {
  const h = fixture(t);
  const token = prep(h.manager);
  const second = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}` });
  const results = await Promise.all([h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' }), second.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'test reset' })]);
  assert.deepEqual(results.map((result) => result.ok ? 'accepted' : result.reason).sort(), ['accepted', 'confirm-consumed']);
  await waitFor(h.manager, token.opId);
});

test('concurrent prepare and status operations across managers preserve every operation and token', (t) => {
  const h = fixture(t);
  const managers = Array.from({ length: 6 }, () => createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', id: () => `id-${++idSeq}` }));
  const prepared = managers.map((manager, index) => manager.prepare(index % 2 === 0 ? 'reset' : 'delete'));
  assert.ok(prepared.every((item) => item.ok));
  for (let index = 0; index < prepared.length; index += 1) assert.equal(managers[index].status(prepared[index].opId).status, 'pending');
  const state = JSON.parse(readFileSync(path.join(h.root, 'lifecycle', 'operations.json'), 'utf8'));
  const vault = JSON.parse(readFileSync(path.join(h.root, 'lifecycle', 'confirm-vault.json'), 'utf8'));
  assert.equal(Object.keys(state.operations).length, prepared.length);
  assert.equal(Object.keys(vault.tokens).length, prepared.length);
  assert.equal(new Set(prepared.map((item) => item.confirmToken)).size, prepared.length);
});

test('runtime rejects confirmation bindings for another owner and another action', async (t) => {
  const h = fixture(t);
  const token = prep(h.manager, 'reset');
  const wrongOwner = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-2', instanceId: 'instance-1' });
  assert.equal((await wrongOwner.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'binding test' })).reason, 'confirm-invalid');
  assert.equal((await h.manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).reason, 'confirm-invalid');
});

test('lifecycle routes are owner-only, reject malformed and concurrent replays, and expose safe status', async (t) => {
  const h = fixture(t);
  const routes = [];
  const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1' });
  const map = new Map(routes.map((r) => [r.path, r]));
  const invoke = async (route, method, url, body, peer) => {
    const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(v) { if (v !== undefined) this.body = String(v); } };
    await route.handler({ method, url, body: body === undefined ? undefined : JSON.stringify(body) }, res, peer);
    return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
  };
  const route = map.get('/perch/api/lifecycle/reset/prepare');
  assert.equal((await invoke(route, 'POST', route.path, {}, GUEST)).status, 403);
  assert.equal((await invoke(route, 'POST', route.path, {}, UNAUTH)).status, 401);
  const preparedForGuard = await invoke(route, 'POST', route.path, {}, OWNER);
  const guardedRoutes = [
    [map.get('/perch/api/lifecycle/reset/prepare'), 'POST', '/perch/api/lifecycle/reset/prepare', {}],
    [map.get('/perch/api/lifecycle/reset'), 'POST', '/perch/api/lifecycle/reset', { opId: preparedForGuard.body.opId, confirmToken: preparedForGuard.body.confirmToken, reason: 'guard test' }],
    [map.get('/perch/api/lifecycle/delete/prepare'), 'POST', '/perch/api/lifecycle/delete/prepare', {}],
    [map.get('/perch/api/lifecycle/delete'), 'POST', '/perch/api/lifecycle/delete', { opId: 'unknown', confirmToken: 'bad' }],
    [map.get('/perch/api/lifecycle/status'), 'GET', `/perch/api/lifecycle/status?opId=${preparedForGuard.body.opId}`, undefined],
  ];
  for (const [guardedRoute, method, url, body] of guardedRoutes) {
    for (const peer of [GUEST, UNAUTH, { authenticated: true, viewer: 'owner' }, { authenticated: true, viewer: 'owner', instanceId: 'wrong-instance' }]) {
      const denied = await invoke(guardedRoute, method, url, body, peer);
      assert.ok([401, 403].includes(denied.status), `${method} ${url} rejects peer ${JSON.stringify(peer)}`);
    }
  }
  const prepared = await invoke(route, 'POST', route.path, {}, OWNER);
  assert.equal(prepared.status, 200); assert.equal(prepared.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(prepared.body).sort(), ['confirmToken', 'expiresAt', 'ok', 'opId', 'preview']);
  assert.deepEqual(prepared.body.preview, { action: 'reset', fromEpoch: 1, toEpoch: 2, reasonRequired: true, willClear: ['derived', 'context'], keeps: ['ledger', 'profile', 'conversation'], notifiesRelations: false });
  const execRoute = map.get('/perch/api/lifecycle/reset');
  const body = { opId: prepared.body.opId, confirmToken: prepared.body.confirmToken, reason: 'route reset test' };
  const noReason = await invoke(execRoute, 'POST', execRoute.path, { opId: prepared.body.opId, confirmToken: prepared.body.confirmToken }, OWNER);
  assert.deepEqual([noReason.status, noReason.body.reason], [400, 'bad-request']);
  const wrongToken = await invoke(execRoute, 'POST', execRoute.path, { ...body, confirmToken: 'wrong-token' }, OWNER);
  assert.deepEqual([wrongToken.status, wrongToken.body.reason], [400, 'confirm-invalid']);
  const results = await Promise.all([invoke(execRoute, 'POST', execRoute.path, body, OWNER), invoke(execRoute, 'POST', execRoute.path, body, OWNER)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [202, 400]);
  assert.equal(results.find((item) => item.status === 400).body.reason, 'confirm-consumed');
  const status = await invoke(map.get('/perch/api/lifecycle/status'), 'GET', `/perch/api/lifecycle/status?opId=${prepared.body.opId}`, undefined, OWNER);
  assert.deepEqual([status.status, status.body.ok, status.body.opId, status.body.action], [200, true, prepared.body.opId, 'reset']);
  assert.ok(['stopping', 'applying', 'restarting', 'done', 'failed'].includes(status.body.status));
  await waitFor(h.manager, prepared.body.opId);
  const done = await invoke(map.get('/perch/api/lifecycle/status'), 'GET', `/perch/api/lifecycle/status?opId=${prepared.body.opId}`, undefined, OWNER);
  assert.deepEqual([done.body.status, done.body.stage], ['done', 'complete']);
});

test('delete prepare declares irreversible deletion, only audit retention, and unverified external data', (t) => {
  const h = fixture(t);
  const result = h.manager.prepare('delete');
  assert.deepEqual(Object.keys(result).sort(), ['confirmToken', 'expiresAt', 'ok', 'opId', 'preview']);
  assert.deepEqual(result.preview, { action: 'delete', irreversible: true, willDelete: ['<root>/**'], keeps: ['deletion-audit.json'], unverified: ['host-attachments', 'host-sessions', 'archives', 'external-channel-copy'] });
});

test('delete traversal keeps deleting reachable items past unreadable directories and reports only safe scopes', async (t) => {
  const h = fixture(t);
  writeFileSync(path.join(h.root, 'sibling.txt'), 'synthetic sibling');
  writeFileSync(path.join(h.root, 'outside.txt'), 'synthetic outside');
  const badDir = path.join(h.root, 'zz-unreadable');
  fs.mkdirSync(badDir); writeFileSync(path.join(badDir, 'inside.txt'), 'synthetic');
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'readdirSync') return (directory, options) => {
      if (path.resolve(String(directory)) === path.resolve(badDir)) throw new Error('simulated unreadable directory');
      return fs.readdirSync(directory, options);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.error.code, status.error.retryable], ['failed', 'io-error', true]);
  const progressRaw = readFileSync(path.join(h.root, 'deletion-in-progress.json'), 'utf8');
  const progress = JSON.parse(progressRaw);
  assert.deepEqual([progress.status, progress.stage, progress.error.code, progress.error.retryable, progress.recovering, progress.needsAttention], ['failed', 'deleting-root', 'io-error', true, true, true]);
  assert.ok(progress.remainingScopes.length >= 1);
  assert.ok(progress.remainingScopes.every((scope) => scope === 'remaining-data' || scope === 'deletion-audit'));
  assert.ok(!progressRaw.includes(h.root) && !progressRaw.includes('zz-unreadable'), 'progress never stores absolute paths or directory names');
  assert.ok(!JSON.stringify(status).includes(h.root) && !JSON.stringify(status).includes('zz-unreadable'));
  assert.equal(existsSync(path.join(h.root, 'sibling.txt')), false, 'reachable sibling was still deleted');
  assert.equal(existsSync(path.join(h.root, 'outside.txt')), false, 'other reachable items were still deleted');
  assert.equal(existsSync(path.join(h.root, 'deletion-audit.json')), false, 'failure never writes a success audit');
  setLifecycleWriteFence(h.ledgerFile, false);
});

test('delete item removal failure keeps deleting siblings and stays retryable partial without audit', async (t) => {
  const h = fixture(t);
  t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
  const blocked = path.join(h.root, 'zz-blocked.txt');
  writeFileSync(blocked, 'synthetic blocked');
  writeFileSync(path.join(h.root, 'sibling.txt'), 'synthetic sibling');
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'rmSync') return (p, opts) => {
      if (path.resolve(String(p)) === path.resolve(blocked)) throw new Error('simulated remove failure');
      return fs.rmSync(p, opts);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = prep(manager, 'delete');
  assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
  const status = await waitFor(manager, token.opId);
  assert.deepEqual([status.status, status.stage, status.error.code, status.error.retryable], ['recovering', 'retry-delete', 'partial', true]);
  const progressRaw = readFileSync(path.join(h.root, 'deletion-in-progress.json'), 'utf8');
  assert.deepEqual(JSON.parse(progressRaw).remainingScopes, ['remaining-data']);
  assert.ok(!progressRaw.includes(h.root) && !progressRaw.includes('zz-blocked'));
  assert.equal(existsSync(path.join(h.root, 'sibling.txt')), false, 'deletable sibling was removed despite the other failure');
  assert.equal(existsSync(path.join(h.root, 'deletion-audit.json')), false, 'partial deletion never writes a success audit');
  assert.equal(isLifecycleWriteFenced(h.ledgerFile), true, 'in-progress failure keeps the runtime held until recovery');
});

test('delete failure before any file removal resumes runtime and releases the write fence', async (t) => {
  for (const mode of ['applying-persist', 'deletion-requested-audit']) {
    const h = fixture(t);
    t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
    const stateFile = path.join(h.root, 'lifecycle', 'operations.json');
    const sentinel = path.join(h.root, 'sentinel.txt');
    writeFileSync(sentinel, 'synthetic sentinel');
    const simulated = 'simulated delete persistence failure';
    const fsImpl = new Proxy(fs, { get(target, prop) {
      if (prop === 'renameSync') return (from, to) => {
        if (mode === 'applying-persist' && path.resolve(String(to)) === path.resolve(stateFile)) {
          try { const state = JSON.parse(fs.readFileSync(from, 'utf8')); if (Object.values(state.operations || {}).some((op) => op.status === 'applying')) throw new Error(simulated); } catch (error) { if (error?.message === simulated) throw error; }
        }
        return fs.renameSync(from, to);
      };
      if (prop === 'appendFileSync') return (file, text, options) => {
        if (mode === 'deletion-requested-audit' && String(file).endsWith(path.join('audit', 'lifecycle.jsonl')) && String(text).includes('deletion-requested')) throw new Error('simulated ledger audit failure');
        return fs.appendFileSync(file, text, options);
      };
      return Reflect.get(target, prop);
    } });
    const stopped = [], resumed = [];
    const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}`,
      stopForLifecycle: () => { stopped.push(1); }, resumeAfterLifecycle: (epoch) => { resumed.push(epoch); } });
    const token = prep(manager, 'delete');
    assert.equal((await manager.execute('delete', { opId: token.opId, confirmToken: token.confirmToken })).status, 'stopping');
    const status = await waitFor(manager, token.opId);
    assert.deepEqual([status.status, status.error.code], ['failed', mode === 'applying-persist' ? 'io-error' : 'ledger-write-failed']);
    assert.equal(stopped.length, 1);
    assert.deepEqual(resumed, [1], 'runtime resumed at the current epoch after a pre-deletion failure');
    assert.equal(existsSync(path.join(h.root, 'deletion-in-progress.json')), false, 'no deletion marker exists');
    assert.equal(existsSync(path.join(h.root, 'deletion-audit.json')), false);
    assert.equal(existsSync(sentinel), true, 'no file was deleted before the failure');
    assert.equal(isLifecycleWriteFenced(h.ledgerFile), false, 'write fence released after early delete failure');
    const appended = openLedger({ file: h.ledgerFile }).append({ id: `after-early-delete-${mode}`, turn_id: 'after-early-delete', type: 'utterance', ts: new Date().toISOString(), body: 'still writable', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
    assert.ok(appended.id, 'ordinary ledger appends work again after early delete failure');
  }
});

test('execute returns deletion markers before creating any lifecycle state', async (t) => {
  for (const mode of ['terminal', 'in-progress']) {
    const h = fixture(t);
    t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
    const token = prep(h.manager); // prepare creates lifecycle/ and a reset token
    const lifecycleDir = path.join(h.root, 'lifecycle');
    assert.equal(existsSync(lifecycleDir), true);
    rmSync(lifecycleDir, { recursive: true, force: true });
    const markerName = mode === 'terminal' ? 'deletion-audit.json' : 'deletion-in-progress.json';
    writeFileSync(path.join(h.root, markerName), JSON.stringify(mode === 'terminal'
      ? { deletedAt: Date.now(), scopes: ['root'], result: 'no-recoverable-content' }
      : { version: 1, opId: 'delete-in-progress', action: 'delete', status: 'recovering', recovering: true }));
    const before = readdirSync(h.root).sort();
    const out = await h.manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'after deletion' });
    assert.deepEqual(out, { ok: false, reason: mode === 'terminal' ? 'already-deleted' : 'deletion-in-progress' });
    assert.equal(existsSync(lifecycleDir), false, 'execute must not recreate <root>/lifecycle/');
    assert.deepEqual(readdirSync(h.root).sort(), before, 'execute creates no files or directories under a deletion marker');
  }
});

test('execute re-checks deletion markers under the state lock', async (t) => {
  const h = fixture(t);
  t.after(() => setLifecycleWriteFence(h.ledgerFile, false));
  const audit = path.join(h.root, 'deletion-audit.json');
  let armed = false, auditChecks = 0;
  const fsImpl = new Proxy(fs, { get(target, prop) {
    if (prop === 'existsSync') return (p) => {
      if (armed && path.resolve(String(p)) === path.resolve(audit)) { auditChecks += 1; if (auditChecks >= 2) return true; }
      return fs.existsSync(p);
    };
    return Reflect.get(target, prop);
  } });
  const manager = createLifecycleManager({ root: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1', fsImpl, id: () => `id-${++idSeq}` });
  const token = manager.prepare('reset');
  assert.equal(token.ok, true);
  armed = true; // pre-lock check sees no marker; the in-lock re-check sees the terminal marker
  const out = await manager.execute('reset', { opId: token.opId, confirmToken: token.confirmToken, reason: 'marker race' });
  assert.deepEqual(out, { ok: false, reason: 'already-deleted' });
  assert.ok(auditChecks >= 2, 'marker was probed both before and inside the lock');
});

test('lifecycle route handlers reject non-owner identities directly, independent of the outer shell', async (t) => {
  const h = fixture(t);
  const routes = [];
  const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1', instanceId: 'instance-1' });
  const map = new Map(routes.map((r) => [r.path, r]));
  const invoke = async (route, method, url, body, peer) => {
    const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(v) { if (v !== undefined) this.body = String(v); } };
    await route.handler({ method, url, body: body === undefined ? undefined : JSON.stringify(body) }, res, peer);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const guarded = [
    [map.get('/perch/api/lifecycle/reset/prepare'), 'POST', '/perch/api/lifecycle/reset/prepare', {}],
    [map.get('/perch/api/lifecycle/reset'), 'POST', '/perch/api/lifecycle/reset', { opId: 'x', confirmToken: 'bad', reason: 'x' }],
    [map.get('/perch/api/lifecycle/delete/prepare'), 'POST', '/perch/api/lifecycle/delete/prepare', {}],
    [map.get('/perch/api/lifecycle/delete'), 'POST', '/perch/api/lifecycle/delete', { opId: 'x', confirmToken: 'bad' }],
    [map.get('/perch/api/lifecycle/status'), 'GET', '/perch/api/lifecycle/status?opId=x', undefined],
  ];
  const denials = [
    [{ authenticated: true, viewer: 'guest', instanceId: 'instance-1' }, 403, 'not-owner'],
    [{ authenticated: true, viewer: 'guest', instanceId: 'guest-1' }, 403, 'not-owner'],
    [{ authenticated: false, viewer: 'owner', instanceId: 'instance-1' }, 401, 'unauthenticated'],
    [{ authenticated: true, viewer: 'owner' }, 401, 'unauthenticated'],
    [{ authenticated: true, viewer: 'owner', instanceId: 'wrong-instance' }, 403, 'not-owner'],
  ];
  for (const [route, method, url, body] of guarded) {
    for (const [peer, expectedStatus, expectedReason] of denials) {
      const out = await invoke(route, method, url, body, peer);
      assert.deepEqual([out.status, out.body?.reason], [expectedStatus, expectedReason], `${method} ${url} ${JSON.stringify(peer)}`);
    }
  }
  // Config without a lifecycle instance id rejects even an owner identity.
  const bare = [];
  const ctx2 = { webServer: { register(route) { bare.push(route); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx2, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1' });
  const bareStatus = bare.find((r) => r.path === '/perch/api/lifecycle/status');
  const out = await invoke(bareStatus, 'GET', '/perch/api/lifecycle/status?opId=x', undefined, OWNER);
  assert.deepEqual([out.status, out.body?.reason], [403, 'not-owner']);
});


test('G12：显式配置路径未填 instanceId 时沿用默认宿主身份 dsh-perch', async (t) => {
  const h = fixture(t);
  const routes = [];
  const ctx = { webServer: { register(route) { routes.push(route); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, { settingsRoot: h.root, ledgerFile: h.ledgerFile, ownerId: 'owner-1' });
  const status = routes.find((r) => r.path === '/perch/api/lifecycle/status');
  const invoke = async (peer) => {
    const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } };
    await status.handler({ method: 'GET', url: '/perch/api/lifecycle/status?opId=x' }, res, peer);
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  const host = await invoke({ authenticated: true, viewer: 'owner', instanceId: 'dsh-perch' });
  assert.notEqual(host.status, 403); assert.notEqual(host.body?.reason, 'not-owner');
  const wrong = await invoke({ authenticated: true, viewer: 'owner', instanceId: 'instance-1' });
  assert.deepEqual([wrong.status, wrong.body?.reason], [403, 'not-owner']);
});
