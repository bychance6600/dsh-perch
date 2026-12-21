import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { Readable } from 'node:stream';
import { apply } from '../../plugin/index.js';
import { SETTINGS_GROUPS, getSettingsSchema, readSettings, updateSettings } from '../../src/settingsschema.js';
import { settingsFile, readSettingsStore, writeSettingsStore } from '../../src/settingsstore.js';

const IDS = ['day', 'speech', 'world', 'qq', 'stickers', 'data', 'assets', 'other'];
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-set201-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const routesOf = (cfg) => { const routes = []; const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { fn(); } }; apply(ctx, cfg); return routes; };
const ROUTE = '/perch/api/settings';

test('schema：八组顺序/深冻结/secret 无默认值；readSettings 默认合并、坏值回落、secret 不输出明文', () => {
  assert.deepEqual(SETTINGS_GROUPS.map((g) => g.id), IDS);
  assert.ok(Object.isFrozen(SETTINGS_GROUPS));
  for (const g of SETTINGS_GROUPS) { assert.ok(Object.isFrozen(g) && Object.isFrozen(g.fields)); for (const f of g.fields) assert.ok(Object.isFrozen(f)); }
  const sc = getSettingsSchema();
  assert.equal(sc.hasAccessToken, false); assert.deepEqual(sc.groups.map((g) => g.id), IDS);
  assert.ok(Object.isFrozen(sc) && Object.isFrozen(sc.groups));
  for (const g of sc.groups) { assert.ok(Object.isFrozen(g) && Object.isFrozen(g.fields)); for (const f of g.fields) assert.ok(Object.isFrozen(f)); }
  // QQ 桥配置归宿主 config.qq：设置 schema 不再保留桥地址/令牌死字段。
  assert.deepEqual(sc.groups[3].fields, []);
  assert.equal(sc.groups[3].fields.some((f) => ['bridgeUrl', 'accessToken', 'tokenConfigured'].includes(f.key)), false);
  const s0 = readSettings({}).settings;
  assert.equal(s0.day.windowStart, '08:00'); assert.equal(s0.speech.othersCooldownMin, 60); assert.equal(s0.speech.groupDailyLimit, 5);
  assert.equal(s0.world.shortVideoSeconds, 60); assert.equal(s0.other.updateMode, 'link-only');
  assert.equal(s0.qq.hasAccessToken, false); assert.ok(!('accessToken' in s0.qq));
  const s1 = readSettings({ day: { wakesPerDay: 9, minGapMin: 0 }, speech: { quietStart: '8:00' }, qq: { accessToken: 'READ-SECRET-TOK' } }).settings;
  assert.equal(s1.day.wakesPerDay, 4); assert.equal(s1.day.minGapMin, 45); assert.equal(s1.speech.quietStart, '23:00');
  assert.equal(s1.qq.hasAccessToken, false); assert.equal(s1.qq.tokenConfigured, false);
  assert.ok(!('accessToken' in s1.qq) && !JSON.stringify(s1).includes('READ-SECRET-TOK'));
});
test('updateSettings：合法 patch/changedKeys、固定项整拒、只读、未知、越界、hhmm、坏值、不再接受 QQ 桥字段、不改入参', () => {
  const cur = { day: { wakesPerDay: 4 }, qq: { hasAccessToken: false } }; const cur0 = JSON.stringify(cur);
  const ok = updateSettings({ current: cur, patch: { 'day.wakesPerDay': 2, speech: { strangerPrivate: false }, 'world.blacklistKeywords': ['a', 'a', 'b'], 'speech.groupLevels': { g1: 'lively' } } });
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.day.wakesPerDay, 2); assert.equal(ok.settings.speech.strangerPrivate, false);
  assert.deepEqual(ok.settings.world.blacklistKeywords, ['a', 'b']); assert.deepEqual(ok.settings.speech.groupLevels, { g1: 'lively' });
  for (const k of ['day.wakesPerDay', 'speech.strangerPrivate', 'world.blacklistKeywords', 'speech.groupLevels']) assert.ok(ok.changedKeys.includes(k), k);
  assert.equal(JSON.stringify(cur), cur0, '不修改入参');
  for (const patch of [{ qq: { bridgeUrl: 'ws://x' } }, { qq: { accessToken: 'TOK' } }, { 'qq.tokenConfigured': true }]) {
    const qq = updateSettings({ current: {}, patch }); assert.equal(qq.ok, false); assert.equal(qq.why, 'unknown-field', JSON.stringify(patch));
  }
  const fixed = updateSettings({ current: {}, patch: { perRoundMax: 2, 'speech.neverProactiveStrangers': false, 'world.shortVideoSeconds': 30, 'stickers.libraryLimit': 400, 'other.updateMode': 'auto' } });
  assert.equal(fixed.ok, false); assert.equal(fixed.why, 'fixed-field'); assert.deepEqual(fixed.errors.map((e) => e.why), Array(5).fill('fixed-field'));
  assert.equal(updateSettings({ current: {}, patch: { 'speech.perRoundMax': 1 } }).why, 'fixed-field', '同值也拒');
  const ro = updateSettings({ current: {}, patch: { 'other.version': 'x' } });
  assert.equal(ro.why, 'read-only'); assert.deepEqual(ro.errors.map((e) => e.why), ['read-only']);
  assert.equal(updateSettings({ current: {}, patch: { 'day.nope': 1, bogus: 2 } }).why, 'unknown-field');
  for (const p of [{ 'day.wakesPerDay': 5 }, { 'day.wakesPerDay': -1 }, { 'day.minGapMin': 0 }, { 'world.dailyQuota': 7 }, { 'speech.ownerCooldownMin': 10 }, { 'speech.ownerCooldownMin': 31 }, { 'speech.groupDailyLimit': 6 }, { 'day.windowStart': '8:00' }, { 'day.windowStart': '24:00' }, { 'world.blacklistKeywords': ['a', ''] }, { 'world.blacklistKeywords': ['a', 1] }, { 'speech.groupLevels': { g1: 'loud' } }]) {
    const r = updateSettings({ current: {}, patch: p }); assert.equal(r.ok, false, JSON.stringify(p)); assert.equal(r.why, 'invalid', JSON.stringify(p));
  }
  for (const patch of [null, [], 'x', 1]) assert.equal(updateSettings({ current: {}, patch }).why, 'bad-args');
  const tok = updateSettings({ current: {}, patch: { qq: { accessToken: 'WRITE-SECRET-TOK' } } });
  assert.equal(tok.ok, false); assert.equal(tok.why, 'unknown-field'); assert.ok(!JSON.stringify(tok).includes('WRITE-SECRET-TOK'));
  const mixed = updateSettings({ current: {}, patch: { 'day.wakesPerDay': 2, 'speech.perRoundMax': 2 } });
  assert.equal(mixed.ok, false); assert.equal(mixed.errors.length, 1);
});
test('store：config 0600 原子写无明文、QQ 字段被拒、corrupt/io 永不抛', (t) => {
  const dir = tmp(t); const disk = path.join(dir, 'd');
  assert.equal(settingsFile(disk), path.join(disk, 'config.json'));
  let r = readSettingsStore({ root: disk }); assert.equal(r.ok, true); assert.equal(r.hasAccessToken, false); assert.equal(r.settings.day.wakesPerDay, 4);
  const writes = [];
  const fsi = { readFileSync: fs.readFileSync.bind(fs), writeFileSync(p, d, o) { writes.push({ p, o }); return fs.writeFileSync(p, d, o); }, mkdirSync: fs.mkdirSync.bind(fs), chmodSync: fs.chmodSync.bind(fs), renameSync: fs.renameSync.bind(fs), unlinkSync: fs.unlinkSync.bind(fs) };
  r = writeSettingsStore({ root: disk, fsImpl: fsi, patch: { 'day.wakesPerDay': 2 } });
  assert.equal(r.ok, true); assert.equal(r.hasAccessToken, false); assert.equal(r.settings.day.wakesPerDay, 2);
  const cfgText = fs.readFileSync(settingsFile(disk), 'utf8');
  assert.equal(JSON.parse(cfgText).day.wakesPerDay, 2); assert.equal(JSON.parse(cfgText).qq.bridgeUrl, undefined); assert.equal(JSON.parse(cfgText).qq.accessToken, undefined);
  assert.ok(writes.some((w) => w.p.startsWith(`${settingsFile(disk)}.tmp-`) && w.o.mode === 0o600 && w.o.flag === 'wx'), 'tmp+0600');
  assert.equal(fs.existsSync(path.join(disk, 'secrets.json')), false, '设置不再写 secrets.json');
  for (const patch of [{ 'qq.bridgeUrl': 'ws://bridge' }, { qq: { accessToken: 'STORE-SECRET-TOK' } }]) {
    const rej = writeSettingsStore({ root: disk, patch });
    assert.equal(rej.ok, false); assert.equal(rej.why, 'unknown-field');
    assert.ok(!JSON.stringify(rej).includes('STORE-SECRET-TOK'));
  }
  const cfgAfterReject = fs.readFileSync(settingsFile(disk), 'utf8'); assert.equal(cfgAfterReject, cfgText, '拒绝时不改盘');
  r = readSettingsStore({ root: disk, secretKey: 'b'.repeat(64) }); assert.equal(r.ok, true); assert.equal(r.hasAccessToken, false);
  const d3 = path.join(dir, 'c'); fs.mkdirSync(d3, { recursive: true }); fs.writeFileSync(path.join(d3, 'config.json'), '{broken');
  assert.equal(readSettingsStore({ root: d3 }).why, 'corrupt');
  assert.equal(writeSettingsStore({ root: d3, patch: { 'day.wakesPerDay': 1 } }).why, 'corrupt');
  assert.equal(fs.readFileSync(path.join(d3, 'config.json'), 'utf8'), '{broken');
  const ioFs = { readFileSync: fs.readFileSync.bind(fs), writeFileSync() { throw new Error('disk full'); }, mkdirSync: fs.mkdirSync.bind(fs), chmodSync: fs.chmodSync.bind(fs), renameSync: fs.renameSync.bind(fs), unlinkSync: fs.unlinkSync.bind(fs) };
  const io = writeSettingsStore({ root: path.join(dir, 'io'), fsImpl: ioFs, patch: { 'day.wakesPerDay': 1 } }); assert.equal(io.ok, false); assert.equal(io.why, 'io');
});
test('route：/perch/api/settings exact 第 25 条；GET/POST 身份、校验、限长、错误映射、no-store、QQ 死字段拒绝', async (t) => {
  const dir = tmp(t);
  const routes = routesOf({ settingsRoot: dir }); assert.equal(routes.length, 44);
  const rt = routes.find((r) => r.path === ROUTE); assert.equal(rt.kind, 'exact'); assert.equal(typeof rt.handler, 'function');
  const get = async (r, peer) => { const res = resOf(); await r.handler({ method: 'GET', url: ROUTE }, res, peer); return res; };
  const post = async (r, body, peer) => { const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]); req.method = 'POST'; req.url = ROUTE; const res = resOf(); await r.handler(req, res, peer); return res; };
  const other = async (r, method) => { const res = resOf(); await r.handler({ method, url: ROUTE }, res); return res; };
  const guest = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
  const mem = routesOf({ settings: { qq: { accessToken: 'MEM-SECRET-TOK', bridgeUrl: 'ws://m' }, day: { wakesPerDay: 2 } } }).find((r) => r.path === ROUTE);
  const g0 = await get(mem); assert.equal(g0.statusCode, 200); assert.equal(g0.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(g0.headers['cache-control'], 'no-store');
  const j0 = JSON.parse(g0.body); assert.equal(j0.ok, true); assert.deepEqual(j0.schema.groups.map((g) => g.id), IDS); assert.equal(j0.settings.day.wakesPerDay, 2); assert.equal(j0.hasAccessToken, false);
  assert.ok(!g0.body.includes('MEM-SECRET-TOK'));
  assert.equal((await get(rt, guest)).statusCode, 403); assert.equal(JSON.parse((await get(rt, guest)).body).reason, 'forbidden');
  const unauth = await get(rt, { authenticated: false, viewer: 'owner', instanceId: 'x' }); assert.equal(unauth.statusCode, 401); assert.equal(JSON.parse(unauth.body).reason, 'unauthenticated');
  assert.equal((await get(routesOf({ authenticated: false }).find((r) => r.path === ROUTE))).statusCode, 401);
  const p1 = await post(rt, { 'day.wakesPerDay': 2 });
  assert.equal(p1.statusCode, 200); assert.equal(p1.headers['cache-control'], 'no-store'); const pj = JSON.parse(p1.body);
  assert.equal(pj.ok, true); assert.equal(pj.settings.day.wakesPerDay, 2); assert.equal(pj.hasAccessToken, false);
  const before = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  const fx = await post(rt, { 'speech.perRoundMax': 2 }); assert.equal(fx.statusCode, 400); assert.equal(fx.headers['cache-control'], 'no-store'); assert.equal(JSON.parse(fx.body).why, 'fixed-field'); assert.ok(Array.isArray(JSON.parse(fx.body).errors)); assert.equal(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), before);
  for (const body of [{ 'qq.bridgeUrl': 'ws://x' }, { qq: { accessToken: 'POST-SECRET-TOK' } }]) {
    const r = await post(rt, body); assert.equal(r.statusCode, 400); assert.equal(JSON.parse(r.body).why, 'unknown-field'); assert.ok(!r.body.includes('POST-SECRET-TOK'));
  }
  assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('POST-SECRET-TOK'));
  const bj = await post(rt, '{bad'); assert.equal(bj.statusCode, 400); assert.equal(JSON.parse(bj.body).reason, 'bad-json');
  const big = await post(rt, 'x'.repeat(64 * 1024 + 1)); assert.equal(big.statusCode, 413);
  const put = await other(rt, 'PUT'); assert.equal(put.statusCode, 405); assert.equal(put.headers.allow, 'GET, POST'); assert.equal(put.headers['cache-control'], 'no-store');
  const nost = await post(routesOf({}).find((r) => r.path === ROUTE), { 'day.wakesPerDay': 1 }); assert.equal(nost.statusCode, 400); assert.equal(JSON.parse(nost.body).reason, 'no-store');
  assert.equal((await post(rt, { 'day.wakesPerDay': 1 }, guest)).statusCode, 403);
  assert.equal((await post(rt, { 'day.wakesPerDay': 1 }, { authenticated: false })).statusCode, 401);
});
