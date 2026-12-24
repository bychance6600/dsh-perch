import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { Readable } from 'node:stream';
import { apply } from '../../plugin/index.js';
import { SETTINGS_GROUPS, getSettingsSchema, readSettings, updateSettings } from '../../src/settingsschema.js';
import { settingsFile, readSettingsStore, writeSettingsStore } from '../../src/settingsstore.js';
import { readSecretField } from '../../src/secretstore.js';

const IDS = ['day', 'speech', 'world', 'qq', 'stickers', 'data', 'assets', 'other'];
const KEY = 'a'.repeat(64);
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
  // QQ 渠道可在设置页配置；令牌字段是 secret，schema 不带默认值；tokenConfigured 只读。
  assert.deepEqual(sc.groups[3].fields.map((f) => f.key), ['enabled', 'bridgeUrl', 'accessToken', 'ownerId', 'accountId', 'tokenConfigured']);
  const tokField = sc.groups[3].fields.find((f) => f.key === 'accessToken');
  assert.deepEqual(tokField, { key: 'accessToken', label: '令牌', type: 'string', secret: true });
  assert.equal(sc.groups[3].fields.find((f) => f.key === 'tokenConfigured').readOnly, true);
  const s0 = readSettings({}).settings;
  assert.equal(s0.day.windowStart, '08:00'); assert.equal(s0.speech.othersCooldownMin, 60); assert.equal(s0.speech.groupDailyLimit, 5);
  assert.equal(s0.world.shortVideoSeconds, 60); assert.equal(s0.other.updateMode, 'link-only');
  assert.deepEqual(s0.other.extraTools, []);
  assert.deepEqual([s0.qq.enabled, s0.qq.bridgeUrl, s0.qq.ownerId, s0.qq.accountId], [false, '', '', '']);
  assert.equal(s0.qq.hasAccessToken, false); assert.ok(!('accessToken' in s0.qq));
  const s1 = readSettings({ day: { wakesPerDay: 9, minGapMin: 0 }, speech: { quietStart: '8:00' }, qq: { accessToken: 'READ-SECRET-TOK', bridgeUrl: 'ws://bridge' } }).settings;
  assert.equal(s1.day.wakesPerDay, 4); assert.equal(s1.day.minGapMin, 45); assert.equal(s1.speech.quietStart, '23:00');
  assert.equal(s1.qq.bridgeUrl, 'ws://bridge'); assert.equal(s1.qq.hasAccessToken, true); assert.equal(s1.qq.tokenConfigured, true);
  assert.ok(!('accessToken' in s1.qq) && !JSON.stringify(s1).includes('READ-SECRET-TOK'));
});
test('updateSettings：合法 patch/changedKeys、固定项整拒、只读、未知、越界、hhmm、坏值、QQ 桥字段与令牌、不改入参', () => {
  const cur = { day: { wakesPerDay: 4 }, qq: { hasAccessToken: false } }; const cur0 = JSON.stringify(cur);
  const ok = updateSettings({ current: cur, patch: { 'day.wakesPerDay': 2, speech: { strangerPrivate: true }, 'world.blacklistKeywords': ['a', 'a', 'b'], 'speech.groupLevels': { g1: 'lively' } } });
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.day.wakesPerDay, 2); assert.equal(ok.settings.speech.strangerPrivate, true);
  assert.deepEqual(ok.settings.world.blacklistKeywords, ['a', 'b']); assert.deepEqual(ok.settings.speech.groupLevels, { g1: 'lively' });
  for (const k of ['day.wakesPerDay', 'speech.strangerPrivate', 'world.blacklistKeywords', 'speech.groupLevels']) assert.ok(ok.changedKeys.includes(k), k);
  assert.equal(JSON.stringify(cur), cur0, '不修改入参');
  const qq1 = updateSettings({ current: {}, patch: { 'qq.enabled': true, 'qq.bridgeUrl': 'wss://bridge.example/ws', 'qq.ownerId': '10001' } });
  assert.equal(qq1.ok, true); assert.equal(qq1.settings.qq.enabled, true); assert.equal(qq1.settings.qq.bridgeUrl, 'wss://bridge.example/ws'); assert.equal(qq1.settings.qq.ownerId, '10001');
  for (const k of ['qq.enabled', 'qq.bridgeUrl', 'qq.ownerId']) assert.ok(qq1.changedKeys.includes(k), k);
  for (const patch of [{ qq: { bridgeUrl: 'http://not-ws' } }, { 'qq.bridgeUrl': 'ftp://x' }, { qq: { bridgeUrl: 'ws://bad space' } }]) {
    const q = updateSettings({ current: {}, patch }); assert.equal(q.ok, false, JSON.stringify(patch)); assert.equal(q.why, 'invalid', JSON.stringify(patch));
  }
  const tok = updateSettings({ current: {}, patch: { qq: { accessToken: 'WRITE-SECRET-TOK' } } });
  assert.equal(tok.ok, true); assert.equal(tok.settings.qq.hasAccessToken, true); assert.ok(tok.changedKeys.includes('qq.accessToken'));
  assert.ok(!('accessToken' in tok.settings.qq) && !JSON.stringify(tok).includes('WRITE-SECRET-TOK'));
  const emptyTok = updateSettings({ current: { qq: { hasAccessToken: true } }, patch: { 'qq.accessToken': '' } });
  assert.equal(emptyTok.ok, true); assert.equal(emptyTok.settings.qq.hasAccessToken, true); assert.ok(!emptyTok.changedKeys.includes('qq.accessToken'));
  const ro = updateSettings({ current: {}, patch: { 'qq.tokenConfigured': true } });
  assert.equal(ro.ok, false); assert.equal(ro.why, 'read-only');
  const fixed = updateSettings({ current: {}, patch: { perRoundMax: 2, 'speech.neverProactiveStrangers': false, 'world.shortVideoSeconds': 30, 'stickers.libraryLimit': 400, 'other.updateMode': 'auto' } });
  assert.equal(fixed.ok, false); assert.equal(fixed.why, 'fixed-field'); assert.deepEqual(fixed.errors.map((e) => e.why), Array(5).fill('fixed-field'));
  assert.equal(updateSettings({ current: {}, patch: { 'speech.perRoundMax': 1 } }).why, 'fixed-field', '同值也拒');
  const extras = updateSettings({ current: {}, patch: { 'other.extraTools': ['weather_query', 'weather_query', 'mcp__demo__search'] } });
  assert.equal(extras.ok, true); assert.deepEqual(extras.settings.other.extraTools, ['weather_query', 'mcp__demo__search']);
  for (const bad of [['pwsh'], ['subagent'], ['job_x'], ['schedule_list'], ['read'], ['perch_recall'], ['bad name'], ['x'.repeat(81)], 'weather_query']) {
    const r = updateSettings({ current: {}, patch: { 'other.extraTools': bad } });
    assert.equal(r.ok, false, JSON.stringify(bad)); assert.equal(r.why, 'invalid', JSON.stringify(bad));
  }
  assert.equal(updateSettings({ current: {}, patch: { 'other.version': 'x' } }).why, 'read-only');
  assert.equal(updateSettings({ current: {}, patch: { 'day.nope': 1, bogus: 2 } }).why, 'unknown-field');
  for (const p of [{ 'day.wakesPerDay': 5 }, { 'day.wakesPerDay': -1 }, { 'day.minGapMin': 0 }, { 'world.dailyQuota': 7 }, { 'speech.ownerCooldownMin': 10 }, { 'speech.ownerCooldownMin': 31 }, { 'speech.groupDailyLimit': 6 }, { 'day.windowStart': '8:00' }, { 'day.windowStart': '24:00' }, { 'world.blacklistKeywords': ['a', ''] }, { 'world.blacklistKeywords': ['a', 1] }, { 'speech.groupLevels': { g1: 'loud' } }]) {
    const r = updateSettings({ current: {}, patch: p }); assert.equal(r.ok, false, JSON.stringify(p)); assert.equal(r.why, 'invalid', JSON.stringify(p));
  }
  for (const patch of [null, [], 'x', 1]) assert.equal(updateSettings({ current: {}, patch }).why, 'bad-args');
  const mixed = updateSettings({ current: {}, patch: { 'day.wakesPerDay': 2, 'speech.perRoundMax': 2 } });
  assert.equal(mixed.ok, false); assert.equal(mixed.errors.length, 1);
});
test('store：config 0600 原子写无明文、QQ 令牌加密落 secrets、旧 channels.qq 只作初值、corrupt/io 永不抛', (t) => {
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
  assert.equal(fs.existsSync(path.join(disk, 'secrets.json')), false, '未填令牌时不写 secrets.json');
  // 非秘密 QQ 桥字段可写进 config.qq；令牌单独要求 key。
  r = writeSettingsStore({ root: disk, fsImpl: fsi, secretKey: KEY, patch: { 'qq.enabled': true, 'qq.bridgeUrl': 'ws://127.0.0.1:3001', 'qq.ownerId': '10001' } });
  assert.equal(r.ok, true); assert.equal(r.settings.qq.enabled, true); assert.equal(r.settings.qq.bridgeUrl, 'ws://127.0.0.1:3001'); assert.equal(r.hasAccessToken, false);
  const cfg2 = JSON.parse(fs.readFileSync(settingsFile(disk), 'utf8'));
  assert.deepEqual([cfg2.qq.enabled, cfg2.qq.bridgeUrl, cfg2.qq.ownerId], [true, 'ws://127.0.0.1:3001', '10001']);
  const cfgText2 = fs.readFileSync(settingsFile(disk), 'utf8');
  const noKey = writeSettingsStore({ root: disk, fsImpl: fsi, patch: { qq: { accessToken: 'STORE-SECRET-TOK' } } });
  assert.equal(noKey.ok, false); assert.equal(noKey.why, 'no-key'); assert.ok(!JSON.stringify(noKey).includes('STORE-SECRET-TOK'));
  assert.equal(fs.readFileSync(settingsFile(disk), 'utf8'), cfgText2, '缺 key 拒绝时不改盘');
  const withKey = writeSettingsStore({ root: disk, fsImpl: fsi, secretKey: KEY, patch: { qq: { accessToken: 'STORE-SECRET-TOK' } } });
  assert.equal(withKey.ok, true); assert.equal(withKey.hasAccessToken, true); assert.equal(withKey.settings.qq.tokenConfigured, true);
  assert.ok(!JSON.stringify(withKey).includes('STORE-SECRET-TOK'));
  const cfgText3 = fs.readFileSync(settingsFile(disk), 'utf8'), secText = fs.readFileSync(path.join(disk, 'secrets.json'), 'utf8');
  assert.ok(!cfgText3.includes('STORE-SECRET-TOK') && !secText.includes('STORE-SECRET-TOK'), '明文不落盘');
  assert.equal(JSON.parse(cfgText3).qq.accessToken, undefined);
  const back = readSettingsStore({ root: disk, fsImpl: fsi, secretKey: KEY });
  assert.equal(back.ok, true); assert.equal(back.hasAccessToken, true); assert.equal(back.settings.qq.bridgeUrl, 'ws://127.0.0.1:3001'); assert.ok(!JSON.stringify(back).includes('STORE-SECRET-TOK'));
  assert.equal(readSecretField({ root: disk, key: KEY, field: 'accessToken' }), 'STORE-SECRET-TOK');
  const wrongKey = readSettingsStore({ root: disk, fsImpl: fsi, secretKey: 'b'.repeat(64) });
  assert.equal(wrongKey.ok, true); assert.equal(wrongKey.hasAccessToken, false);
  // 旧 channels.qq：没有显式 qq 字段时作读取初值；旧令牌不读；保存其它组不实体化旧桥地址。
  const legacyDisk = path.join(dir, 'legacy'); fs.mkdirSync(legacyDisk, { recursive: true });
  fs.writeFileSync(path.join(legacyDisk, 'config.json'), JSON.stringify({ day: { wakesPerDay: 3 }, channels: { qq: { enabled: true, wsUrl: 'ws://legacy.example/ws', ownerId: '20002, 20003', accessToken: 'OLD-PLAINTEXT-SECRET' } } }));
  const lr = readSettingsStore({ root: legacyDisk, fsImpl: fsi, secretKey: KEY });
  assert.equal(lr.ok, true); assert.deepEqual([lr.settings.qq.enabled, lr.settings.qq.bridgeUrl, lr.settings.qq.ownerId], [true, 'ws://legacy.example/ws', '20002, 20003']);
  assert.equal(lr.hasAccessToken, false, '旧明文令牌不算已配置');
  const lw = writeSettingsStore({ root: legacyDisk, fsImpl: fsi, secretKey: KEY, patch: { 'day.wakesPerDay': 4 } });
  assert.equal(lw.ok, true); assert.equal(lw.settings.qq.bridgeUrl, 'ws://legacy.example/ws');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(legacyDisk, 'config.json'), 'utf8')).qq, {}, '未改 QQ 组不把旧桥地址抄进 config.qq');
  const lw2 = writeSettingsStore({ root: legacyDisk, fsImpl: fsi, secretKey: KEY, patch: { 'qq.bridgeUrl': 'ws://new.example/ws' } });
  assert.equal(lw2.ok, true); assert.equal(JSON.parse(fs.readFileSync(path.join(legacyDisk, 'config.json'), 'utf8')).qq.bridgeUrl, 'ws://new.example/ws');
  const d3 = path.join(dir, 'c'); fs.mkdirSync(d3, { recursive: true }); fs.writeFileSync(path.join(d3, 'config.json'), '{broken');
  assert.equal(readSettingsStore({ root: d3 }).why, 'corrupt');
  assert.equal(writeSettingsStore({ root: d3, patch: { 'day.wakesPerDay': 1 } }).why, 'corrupt');
  assert.equal(fs.readFileSync(path.join(d3, 'config.json'), 'utf8'), '{broken');
  const ioFs = { readFileSync: fs.readFileSync.bind(fs), writeFileSync() { throw new Error('disk full'); }, mkdirSync: fs.mkdirSync.bind(fs), chmodSync: fs.chmodSync.bind(fs), renameSync: fs.renameSync.bind(fs), unlinkSync: fs.unlinkSync.bind(fs) };
  const io = writeSettingsStore({ root: path.join(dir, 'io'), fsImpl: ioFs, patch: { 'day.wakesPerDay': 1 } }); assert.equal(io.ok, false); assert.equal(io.why, 'io');
});
test('route：/perch/api/settings exact 第 25 条；GET/POST 身份、校验、限长、错误映射、no-store、QQ 令牌加密保存', async (t) => {
  const dir = tmp(t);
  const routes = routesOf({ settingsRoot: dir }); assert.equal(routes.length, 44);
  const rt = routes.find((r) => r.path === ROUTE); assert.equal(rt.kind, 'exact'); assert.equal(typeof rt.handler, 'function');
  const get = async (r, peer) => { const res = resOf(); await r.handler({ method: 'GET', url: ROUTE }, res, peer); return res; };
  const post = async (r, body, peer) => { const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]); req.method = 'POST'; req.url = ROUTE; const res = resOf(); await r.handler(req, res, peer); return res; };
  const other = async (r, method) => { const res = resOf(); await r.handler({ method, url: ROUTE }, res); return res; };
  const guest = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
  const mem = routesOf({ settings: { qq: { accessToken: 'MEM-SECRET-TOK', bridgeUrl: 'ws://m' }, day: { wakesPerDay: 2 } } }).find((r) => r.path === ROUTE);
  const g0 = await get(mem); assert.equal(g0.statusCode, 200); assert.equal(g0.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(g0.headers['cache-control'], 'no-store');
  const j0 = JSON.parse(g0.body); assert.equal(j0.ok, true); assert.deepEqual(j0.schema.groups.map((g) => g.id), IDS); assert.equal(j0.settings.day.wakesPerDay, 2); assert.equal(j0.hasAccessToken, true); assert.equal(j0.settings.qq.bridgeUrl, 'ws://m');
  assert.ok(!g0.body.includes('MEM-SECRET-TOK'));
  assert.equal((await get(rt, guest)).statusCode, 403); assert.equal(JSON.parse((await get(rt, guest)).body).reason, 'forbidden');
  const unauth = await get(rt, { authenticated: false, viewer: 'owner', instanceId: 'x' }); assert.equal(unauth.statusCode, 401); assert.equal(JSON.parse(unauth.body).reason, 'unauthenticated');
  assert.equal((await get(routesOf({ authenticated: false }).find((r) => r.path === ROUTE))).statusCode, 401);
  const p1 = await post(rt, { 'day.wakesPerDay': 2 });
  assert.equal(p1.statusCode, 200); assert.equal(p1.headers['cache-control'], 'no-store'); const pj = JSON.parse(p1.body);
  assert.equal(pj.ok, true); assert.equal(pj.settings.day.wakesPerDay, 2); assert.equal(pj.hasAccessToken, false);
  const before = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  const fx = await post(rt, { 'speech.perRoundMax': 2 }); assert.equal(fx.statusCode, 400); assert.equal(fx.headers['cache-control'], 'no-store'); assert.equal(JSON.parse(fx.body).why, 'fixed-field'); assert.ok(Array.isArray(JSON.parse(fx.body).errors)); assert.equal(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), before);
  const badUrl = await post(rt, { 'qq.bridgeUrl': 'http://x' }); assert.equal(badUrl.statusCode, 400); assert.equal(JSON.parse(badUrl.body).why, 'invalid');
  // QA：QQ 设置保存后真生效；令牌只在加密 secrets.json，响应与 config.json 不回显明文。
  const qq = await post(rt, { 'qq.enabled': true, 'qq.bridgeUrl': 'wss://bridge.example/ws', 'qq.ownerId': '10001', 'qq.accessToken': 'POST-SECRET-TOK' });
  assert.equal(qq.statusCode, 200); const qj = JSON.parse(qq.body);
  assert.equal(qj.ok, true); assert.equal(qj.hasAccessToken, true); assert.equal(qj.settings.qq.enabled, true); assert.equal(qj.settings.qq.bridgeUrl, 'wss://bridge.example/ws'); assert.equal(qj.settings.qq.tokenConfigured, true);
  assert.ok(!qq.body.includes('POST-SECRET-TOK'));
  const cfgText = fs.readFileSync(path.join(dir, 'config.json'), 'utf8'), secText = fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8');
  assert.ok(!cfgText.includes('POST-SECRET-TOK') && !secText.includes('POST-SECRET-TOK'));
  assert.equal(JSON.parse(cfgText).qq.bridgeUrl, 'wss://bridge.example/ws'); assert.equal(JSON.parse(cfgText).qq.accessToken, undefined);
  assert.equal(fs.existsSync(path.join(dir, 'keys', 'secret.key')), true);
  const g1 = JSON.parse((await get(rt)).body); assert.equal(g1.hasAccessToken, true); assert.equal(g1.settings.qq.tokenConfigured, true); assert.ok(!JSON.stringify(g1).includes('POST-SECRET-TOK'));
  const bj = await post(rt, '{bad'); assert.equal(bj.statusCode, 400); assert.equal(JSON.parse(bj.body).reason, 'bad-json');
  const big = await post(rt, 'x'.repeat(64 * 1024 + 1)); assert.equal(big.statusCode, 413);
  const put = await other(rt, 'PUT'); assert.equal(put.statusCode, 405); assert.equal(put.headers.allow, 'GET, POST'); assert.equal(put.headers['cache-control'], 'no-store');
  const nost = await post(routesOf({}).find((r) => r.path === ROUTE), { 'day.wakesPerDay': 1 }); assert.equal(nost.statusCode, 400); assert.equal(JSON.parse(nost.body).reason, 'no-store');
  assert.equal((await post(rt, { 'day.wakesPerDay': 1 }, guest)).statusCode, 403);
  assert.equal((await post(rt, { 'day.wakesPerDay': 1 }, { authenticated: false })).statusCode, 401);
});
