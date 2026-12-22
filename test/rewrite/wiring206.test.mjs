import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
import { apply } from '../../plugin/index.js';

// core-206：plugin/index.js 后批 12 条 owner-only 路由接线（假 ctx + 真实临时目录/账本 + config 注入）。
const TMP = (t) => { const d = mkdtempSync(path.join(os.tmpdir(), 'w206-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const TAGS = ['leave', 'to:owner', 'no-active-conversation'];
const NOTE = { seq: 1, id: 'n1', type: 'speech-intent', ts: '2026-12-16T01:00:00.000Z', body: 'NOTE_SECRET_BODY', tags: TAGS, source: { kind: 'her' }, audience: { kind: 'owner', id: null }, refs: [] };
const DM1 = { seq: 2, id: 'd1', type: 'utterance', ts: '2026-12-16T02:00:00.000Z', body: 'DM_SECRET_1', source: { kind: 'person' }, audience: { kind: 'person', id: 'p1' }, refs: [] };
const DM2 = { seq: 3, id: 'd2', type: 'utterance', ts: '2026-12-16T03:00:00.000Z', body: 'DM_SECRET_2 hello', source: { kind: 'person' }, audience: { kind: 'person', id: 'p2' }, refs: [] };
const ledger = (dir, events = [NOTE, DM1, DM2]) => { const f = path.join(dir, 'events.jsonl'); writeFileSync(f, events.map((e) => JSON.stringify(e)).join('\n') + '\n'); return f; };
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
const UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'x' };
function host(config = {}) {
  const seen = { routes: [], disposers: [] };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => {}; } }, effect(fn) { const d = fn(); seen.disposers.push(d); return d; } };
  apply(ctx, config);
  return { routes: Object.fromEntries(seen.routes.map((r) => [r.path, r])), seen };
}
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
async function call(route, method, url, body, peer) {
  const res = freshRes();
  const req = { method, url, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) };
  await route.handler(req, res, peer);
  return { s: res.statusCode, h: res.headers, j: res.body ? JSON.parse(res.body) : null };
}

async function callObj(route, method, url, obj) {
  const res = freshRes();
  await route.handler({ method, url, body: obj }, res);
  return { s: res.statusCode, h: res.headers, j: res.body ? JSON.parse(res.body) : null };
}

const NEW = [
  ['/perch/api/owner-notes', 'GET', 'GET'], ['/perch/api/owner-notes/read', 'POST', 'POST'], ['/perch/api/owner-dm', 'GET', 'GET'], ['/perch/api/owner-dm/audit', 'GET, DELETE', 'GET'],
  ['/perch/api/health', 'GET', 'GET'], ['/perch/api/restart', 'POST', 'POST'], ['/perch/api/restart-status', 'GET', 'GET'], ['/perch/api/help', 'GET', 'GET'],
  ['/perch/api/about', 'GET', 'GET'], ['/perch/api/diagnostic-preview', 'GET', 'GET'], ['/perch/api/diagnostic-export', 'POST', 'POST'], ['/perch/api/issue-url', 'POST', 'POST'],
];

test('路由：13→34 exact，后批 12+8 条全部 owner only（401/403）、405+Allow、no-store', async (t) => {
  const dir = TMP(t); const { routes, seen } = host({ ledgerFile: ledger(dir), settingsRoot: dir });
  assert.equal(seen.routes.length, 43);
  for (const [p, allow, good] of NEW) {
    const rt = routes[p];
    assert.ok(rt && rt.kind === 'exact' && typeof rt.handler === 'function', p);
    const a = await call(rt, good, p, good === 'POST' ? {} : undefined, GUEST);
    assert.deepEqual([a.s, a.j.reason, a.h['cache-control']], [403, 'forbidden', 'no-store'], p);
    const b = await call(rt, good, p, good === 'POST' ? {} : undefined, UNAUTH);
    assert.deepEqual([b.s, b.j.reason], [401, 'unauthenticated'], p);
    const bad = allow === 'POST' ? 'GET' : 'POST';
    const c = await call(rt, bad, p, bad === 'POST' ? {} : undefined);
    assert.equal(c.s, 405, p); assert.equal(c.h.allow, allow, p); assert.equal(c.h['cache-control'], 'no-store', p);
  }
  const g = await call(routes['/perch/api/help'], 'GET', '/perch/api/help');
  assert.equal(g.s, 200); assert.equal(g.h['cache-control'], 'no-store'); assert.ok(Array.isArray(g.j.steps) && g.j.steps.length > 0);
  assert.equal((await call(routes['/perch/api/owner-dm/audit'], 'DELETE', '/perch/api/owner-dm/audit', undefined, GUEST)).s, 403);
});

test('owner-notes：清单无 body + 已读持久 notes-read.json，坏 id/坏 JSON/超限/无 root', async (t) => {
  const dir = TMP(t); const file = ledger(dir); const { routes } = host({ ledgerFile: file, settingsRoot: dir });
  const R = routes['/perch/api/owner-notes'], M = routes['/perch/api/owner-notes/read'];
  const g = await call(R, 'GET', '/perch/api/owner-notes');
  assert.equal(g.s, 200); assert.equal(g.j.ok, true); assert.equal(g.j.notes.length, 1); assert.equal(g.j.notes[0].id, 'n1'); assert.equal(g.j.notes[0].body, undefined);
  assert.deepEqual(g.j.read, []); assert.ok(!JSON.stringify(g.j).includes('NOTE_SECRET_BODY')); assert.ok(!JSON.stringify(g.j).includes('DM_SECRET'));
  const m = await call(M, 'POST', '/perch/api/owner-notes/read', { id: 'n1' });
  assert.deepEqual([m.s, m.j], [200, { ok: true, read: ['n1'] }]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'notes-read.json'), 'utf8')).read, ['n1']);
  assert.deepEqual((await call(R, 'GET', '/perch/api/owner-notes')).j.read, ['n1']);
  assert.equal((await call(M, 'POST', '/perch/api/owner-notes/read', { id: '' })).s, 400);
  assert.equal((await call(M, 'POST', '/perch/api/owner-notes/read', '{bad')).s, 400);
  assert.equal((await call(M, 'POST', '/perch/api/owner-notes/read', 'x'.repeat(65537))).s, 413);
  const bare = host({}).routes;
  const gn = await call(bare['/perch/api/owner-notes'], 'GET', '/perch/api/owner-notes');
  assert.deepEqual([gn.s, gn.j.notes, gn.j.read], [200, [], []]);
  assert.deepEqual([(await call(bare['/perch/api/owner-notes/read'], 'POST', '/perch/api/owner-notes/read', { id: 'n1' })).j], [{ ok: false, reason: 'no-store' }]);
});

test('owner-dm：ACL、筛选、新查询写审计/翻页不写、审计失败 fail-closed、audit GET/DELETE', async (t) => {
  const dir = TMP(t); const file = ledger(dir); const { routes } = host({ ledgerFile: file, settingsRoot: dir });
  const D = routes['/perch/api/owner-dm'], A = routes['/perch/api/owner-dm/audit'], af = path.join(dir, 'view-records.jsonl');
  const r1 = await call(D, 'GET', '/perch/api/owner-dm');
  assert.equal(r1.s, 200); assert.equal(r1.j.ok, true); assert.equal(r1.j.count, 2); assert.equal(r1.j.items.length, 2); assert.equal(r1.j.cursor, null);
  const lines1 = readFileSync(af, 'utf8').trim().split('\n'); assert.equal(lines1.length, 1);
  const rec = JSON.parse(lines1[0]); assert.deepEqual(Object.keys(rec).sort(), ['at', 'filters', 'resultCount']); assert.equal(rec.resultCount, 2); assert.ok(!readFileSync(af, 'utf8').includes('DM_SECRET'));
  const p1 = await call(D, 'GET', '/perch/api/owner-dm?limit=1');
  assert.equal(p1.s, 200); assert.equal(p1.j.items.length, 1); assert.ok(typeof p1.j.cursor === 'string');
  assert.equal(readFileSync(af, 'utf8').trim().split('\n').length, 2, '新查询写审计');
  const p2 = await call(D, 'GET', `/perch/api/owner-dm?limit=1&cursor=${encodeURIComponent(p1.j.cursor)}`);
  assert.equal(p2.s, 200); assert.equal(p2.j.items[0].id, 'd2'); assert.equal(p2.j.cursor, null);
  assert.equal(readFileSync(af, 'utf8').trim().split('\n').length, 2, '翻页不写审计');
  const f = await call(D, 'GET', '/perch/api/owner-dm?person=p2&keyword=HELLO');
  assert.equal(f.j.count, 1);
  const last = JSON.parse(readFileSync(af, 'utf8').trim().split('\n').at(-1)); assert.deepEqual(last.filters, { person: 'p2', keyword: 'HELLO' }); assert.equal(last.resultCount, 1);
  const bc = await call(D, 'GET', '/perch/api/owner-dm?cursor=***'); assert.deepEqual([bc.s, bc.j], [400, { ok: false, reason: 'bad-cursor' }]);
  const bf = await call(D, 'GET', '/perch/api/owner-dm?limit=999'); assert.deepEqual([bf.s, bf.j], [400, { ok: false, reason: 'bad-filter' }]);
  const badRoot = path.join(dir, 'as-file'); writeFileSync(badRoot, 'x');
  const fb = await call(host({ ledgerFile: file, settingsRoot: badRoot }).routes['/perch/api/owner-dm'], 'GET', '/perch/api/owner-dm');
  assert.deepEqual([fb.s, fb.j], [500, { ok: false, reason: 'audit-failed' }]); assert.equal(fb.j.items, undefined);
  const noRoot = await call(host({ ledgerFile: file }).routes['/perch/api/owner-dm'], 'GET', '/perch/api/owner-dm');
  assert.deepEqual([noRoot.s, noRoot.j], [500, { ok: false, reason: 'audit-failed' }]);
  writeFileSync(af, readFileSync(af, 'utf8') + JSON.stringify({ at: '2020-01-01T00:00:00.000Z', filters: {}, resultCount: 0 }) + '\n');
  const ag = await call(A, 'GET', '/perch/api/owner-dm/audit');
  assert.equal(ag.s, 200); assert.equal(ag.j.total, 3); assert.ok(ag.j.records.every((r) => Object.keys(r).sort().join() === 'at,filters,index,resultCount')); assert.ok(!JSON.stringify(ag.j).includes('DM_SECRET'));
  const dNo = await call(A, 'DELETE', '/perch/api/owner-dm/audit');
  assert.deepEqual([dNo.s, dNo.j.reason], [400, 'bad-args']);
  const d0 = await call(A, 'DELETE', '/perch/api/owner-dm/audit', { indexes: [0] });
  assert.deepEqual([d0.s, d0.j], [200, { ok: true, removed: 1, kept: 3 }]);
  const dAll = await call(A, 'DELETE', '/perch/api/owner-dm/audit', { all: true });
  assert.deepEqual([dAll.s, dAll.j], [200, { ok: true, removed: 3, kept: 0 }]);
  assert.deepEqual((await call(A, 'GET', '/perch/api/owner-dm/audit')).j, { ok: true, records: [], total: 0 });
});

test('health/restart/help/about：7 组件、重启身份与状态映射/安全文案、帮助步骤、关于信息', async (t) => {
  const h = host({ healthChecks: { qq: { status: 'fail', message: 'token=SECRET_TOK', checkedAt: '2026-12-16T00:00:00Z' } } }).routes;
  const hj = (await call(h['/perch/api/health'], 'GET', '/perch/api/health')).j;
  assert.equal(hj.ok, true); assert.equal(hj.items.length, 7); assert.equal(hj.items.find((i) => i.key === 'qq').retryable, true); assert.ok(!JSON.stringify(hj).includes('SECRET_TOK'));
  const liveDir = TMP(t), live = await call(host({ appDir: liveDir, env: { PATH: '' } }).routes['/perch/api/health'], 'GET', '/perch/api/health');
  const by = Object.fromEntries(live.j.items.map((i) => [i.key, i]));
  assert.equal(by.panel.status, 'ok'); assert.equal(by.qq.status, 'unknown'); assert.equal(by.bilibili.status, 'unknown'); assert.equal(by.douyin.status, 'unknown'); assert.equal(by.voiceprint.status, 'unknown');
  assert.equal(by.ffmpeg.status, 'fail'); assert.equal(by.asr.status, 'warn'); assert.ok(live.j.items.every((i) => typeof i.checkedAt === 'string' && i.checkedAt !== ''));
  const calls = []; let mode = 'ok';
  const restartFn = async (ch) => { calls.push(ch); return { ok: mode === 'ok' }; };
  const statusFn = () => (mode === 'running' ? { status: 'running' } : 'idle');
  const rr = host({ restartFn, restartStatusFn: statusFn, restartJobs: { j1: { status: 'done', channelId: 'qq', startedAt: 1, message: '完成' } } }).routes;
  const ok = await call(rr['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'qq' });
  assert.equal(ok.s, 200); assert.equal(ok.j.ok, true); assert.equal(ok.j.status, 'running'); assert.match(ok.j.jobId, /^restart:qq:\d+$/); assert.equal(typeof ok.j.message, 'string');
  assert.deepEqual(calls, ['qq']);
  const guest = await call(rr['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'qq' }, GUEST);
  assert.deepEqual([guest.s, guest.j], [403, { ok: false, reason: 'forbidden' }]); assert.deepEqual(calls, ['qq'], 'guest 不调 restartFn');
  assert.equal((await call(rr['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'discord' })).s, 400);
  const liveRestart = await call(host({}).routes['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'qq' });
  assert.equal(liveRestart.s, 200); assert.equal(liveRestart.j.ok, true); assert.equal(liveRestart.j.channelId, 'qq');
  mode = 'running';
  const run = await call(rr['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'qq' });
  assert.deepEqual([run.s, run.j.reason], [409, 'already-running']);
  mode = 'fail';
  const failed = await call(rr['/perch/api/restart'], 'POST', '/perch/api/restart', { channelId: 'qq' });
  assert.deepEqual([failed.s, failed.j], [500, { ok: false, why: 'restart-failed', message: '重启失败，稍后再试' }]);
  const st = rr['/perch/api/restart-status'];
  const j1 = await call(st, 'GET', '/perch/api/restart-status?jobId=j1');
  assert.equal(j1.s, 200); assert.equal(j1.j.ok, true); assert.equal(j1.j.job.status, 'done'); assert.equal(j1.j.job.channelId, 'qq');
  assert.equal((await call(st, 'GET', '/perch/api/restart-status?jobId=nope')).s, 404);
  assert.equal((await call(st, 'GET', '/perch/api/restart-status')).s, 400);
  const help = await call(rr['/perch/api/help'], 'GET', '/perch/api/help');
  assert.equal(help.j.ok, true); assert.ok(help.j.steps.length > 0);
  const ab = await call(host({ version: '1.2.3', links: { repo: 'https://github.com/acme/perch', githubIssue: 'https://github.com/acme/perch', bad: 'javascript:alert(1)' } }).routes['/perch/api/about'], 'GET', '/perch/api/about');
  assert.equal(ab.j.ok, true); assert.equal(ab.j.info.version, '1.2.3'); assert.equal(ab.j.info.links.repo, 'https://github.com/acme/perch'); assert.equal(ab.j.info.links.bad, undefined);
  assert.equal(ab.j.info.updateMode, 'link-only'); assert.ok(ab.j.info.system.os && ab.j.info.system.node);
});

test('body 限长：已解析对象与流式同口径 64KB，超限 413、stringify 失败 400 bad-json', async (t) => {
  const dir = TMP(t); const { routes } = host({ ledgerFile: ledger(dir), settingsRoot: dir });
  const M = routes['/perch/api/owner-notes/read'], A = routes['/perch/api/owner-dm/audit'];
  const big = await callObj(M, 'POST', M.path, { id: 'x'.repeat(65537) });
  assert.deepEqual([big.s, big.j, big.h['cache-control']], [413, { ok: false, reason: 'too-large' }, 'no-store']);
  const atLimit = await callObj(M, 'POST', M.path, { id: 'y'.repeat(65527) }); // {"id":"..."} 恰 65536 字节
  assert.equal(atLimit.s, 200);
  const overLimit = await callObj(M, 'POST', M.path, { id: 'y'.repeat(65528) });
  assert.deepEqual([overLimit.s, overLimit.j], [413, { ok: false, reason: 'too-large' }]);
  const bigDel = await callObj(A, 'DELETE', A.path, { all: true, pad: 'z'.repeat(65537) });
  assert.deepEqual([bigDel.s, bigDel.j], [413, { ok: false, reason: 'too-large' }]);
  const smallDel = await callObj(A, 'DELETE', A.path, { all: true });
  assert.deepEqual([smallDel.s, smallDel.j], [200, { ok: true, removed: 0, kept: 0 }]);
  const cyc = {}; cyc.self = cyc;
  const badJson = await callObj(M, 'POST', M.path, cyc);
  assert.deepEqual([badJson.s, badJson.j], [400, { ok: false, reason: 'bad-json' }]);
});

test('diagnostic/issue：预览白名单、导出须 confirm 且只走注入写、issue 只预填 URL', async () => {
  const diag = { version: '1.2.3', os: 'win32', arch: 'x64', node: 'v24', errorCodes: ['E1'], logLines: ['token=LOG_SECRET', 'hello'], token: 'TOKEN_SECRET', body: 'BODY_SECRET', ownerDm: 'DM_SECRET', viewRecords: 'VR_SECRET', generatedAt: '2026-12-16T00:00:00.000Z' };
  const saved = []; const routes = host({ diagnosticInput: diag, writeDiagnostic: async (c) => { saved.push(c); } }).routes;
  const pr = await call(routes['/perch/api/diagnostic-preview'], 'GET', '/perch/api/diagnostic-preview');
  assert.equal(pr.s, 200); assert.equal(pr.j.ok, true); const ptxt = JSON.stringify(pr.j.preview);
  for (const s of ['TOKEN_SECRET', 'BODY_SECRET', 'DM_SECRET', 'VR_SECRET', 'LOG_SECRET']) assert.ok(!ptxt.includes(s), s);
  assert.deepEqual(Object.keys(pr.j.preview.pack).sort(), ['arch', 'errorCodes', 'generatedAt', 'logLines', 'node', 'os', 'version']);
  assert.ok(pr.j.preview.excluded.includes('ownerDm') && pr.j.preview.excluded.includes('body'));
  assert.equal((await call(host({ version: '9.9' }).routes['/perch/api/diagnostic-preview'], 'GET', '/perch/api/diagnostic-preview')).j.preview.pack.version, '9.9');
  const E = routes['/perch/api/diagnostic-export'];
  const no = await call(E, 'POST', '/perch/api/diagnostic-export', { confirm: false });
  assert.deepEqual([no.s, no.j.reason], [400, 'not-confirmed']); assert.equal(saved.length, 0);
  const yes = await call(E, 'POST', '/perch/api/diagnostic-export', { confirm: true });
  assert.equal(yes.s, 200); assert.deepEqual([yes.j.ok, yes.j.saved], [true, true]); assert.ok(yes.j.sizeBytes > 0); assert.equal(saved.length, 1); assert.ok(!saved[0].includes('SECRET'));
  assert.equal((await call(host({ diagnosticInput: diag }).routes['/perch/api/diagnostic-export'], 'POST', '/perch/api/diagnostic-export', { confirm: true })).s, 500);
  const thrower = host({ diagnosticInput: diag, writeDiagnostic: () => { throw new Error('disk'); } }).routes['/perch/api/diagnostic-export'];
  assert.equal((await call(thrower, 'POST', '/perch/api/diagnostic-export', { confirm: true })).s, 500);
  const ir = host({ links: { repo: 'https://github.com/acme/perch' } }).routes['/perch/api/issue-url'];
  const iu = await call(ir, 'POST', '/perch/api/issue-url', { title: 'Bug', body: '详情', labels: ['bug'] });
  assert.equal(iu.s, 200); assert.ok(iu.j.url.startsWith('https://github.com/acme/perch/issues/new?')); assert.ok(iu.j.url.includes('title=Bug')); assert.ok(iu.j.url.includes('labels=bug'));
  assert.equal((await call(ir, 'POST', '/perch/api/issue-url', { title: '', body: 'x' })).s, 400);
  const defIssue = await call(host({}).routes['/perch/api/issue-url'], 'POST', '/perch/api/issue-url', { title: 't', body: 'b' });
  assert.equal(defIssue.s, 200); assert.ok(defIssue.j.url.startsWith('https://github.com/bychance6600/dsh-perch/issues/new?'));
  const defAbout = await call(host({}).routes['/perch/api/about'], 'GET', '/perch/api/about');
  assert.equal(defAbout.j.info.links.qqGroup, 'https://qm.qq.com/q/6oaKwUtwis'); assert.equal(defAbout.j.info.links.repo, 'https://github.com/bychance6600/dsh-perch'); assert.equal(defAbout.j.info.links.githubIssue, 'https://github.com/bychance6600/dsh-perch/issues');
});
