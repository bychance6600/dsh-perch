// G25：/perch/api/settings 与 ownerRoute 共用请求体读取，宿主预解析的对象 body 与字符串/流一样可用。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { apply } from '../../plugin/index.js';

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'perch-g25-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const routesOf = (cfg) => { const routes = []; const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { fn(); } }; apply(ctx, cfg); return routes; };
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
const SETTINGS = '/perch/api/settings';

async function postRoute(routes, path, req) {
  const rt = routes.find((r) => r.path === path);
  assert.ok(rt, `缺少路由 ${path}`);
  const res = resOf();
  const actual = req && req.req ? req.req : { method: 'POST', url: path, ...req };
  await rt.handler(actual, res, OWNER);
  return res;
}
const jsonOf = (res) => JSON.parse(res.body);

test('G25：设置接口接受宿主预解析的对象请求体（含 QQ 令牌加密保存）', async (t) => {
  const dir = tmp(t);
  const routes = routesOf({ settingsRoot: dir });
  const p1 = await postRoute(routes, SETTINGS, { body: { 'day.wakesPerDay': 2 } });
  assert.equal(p1.statusCode, 200, p1.body);
  assert.equal(jsonOf(p1).ok, true);
  assert.equal(jsonOf(p1).settings.day.wakesPerDay, 2);
  const cfg1 = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(cfg1.day.wakesPerDay, 2, '对象 body 真正写入设置文件');

  const p2 = await postRoute(routes, SETTINGS, { body: { 'qq.enabled': true, 'qq.bridgeUrl': 'ws://127.0.0.1:3003', 'qq.accessToken': 'G25-SECRET-TOK' } });
  assert.equal(p2.statusCode, 200, p2.body);
  assert.equal(jsonOf(p2).hasAccessToken, true);
  assert.ok(!p2.body.includes('G25-SECRET-TOK'));
  assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('G25-SECRET-TOK'));
  assert.ok(!fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8').includes('G25-SECRET-TOK'));
});

test('G25：对象 body 同样受 64KB 限长与坏值校验约束', async (t) => {
  const dir = tmp(t);
  const routes = routesOf({ settingsRoot: dir });
  const before = fs.existsSync(path.join(dir, 'config.json')) ? fs.readFileSync(path.join(dir, 'config.json'), 'utf8') : null;
  const big = await postRoute(routes, SETTINGS, { body: { 'day.wakesPerDay': 'x'.repeat(64 * 1024) } });
  assert.equal(big.statusCode, 413);
  assert.equal(jsonOf(big).reason, 'too-large');
  const circular = { a: 1 }; circular.self = circular;
  const bad = await postRoute(routes, SETTINGS, { body: circular });
  assert.equal(bad.statusCode, 400);
  assert.equal(jsonOf(bad).reason, 'bad-json');
  const badField = await postRoute(routes, SETTINGS, { body: { 'speech.perRoundMax': 2 } });
  assert.equal(badField.statusCode, 400);
  assert.equal(jsonOf(badField).why, 'fixed-field');
  const after = fs.existsSync(path.join(dir, 'config.json')) ? fs.readFileSync(path.join(dir, 'config.json'), 'utf8') : null;
  assert.equal(after, before, '失败请求不改设置文件');
});

test('G25：字符串、Buffer、流与空体路径保持原口径；ownerRoute 对象 body 也照常可用', async (t) => {
  const dir = tmp(t);
  const routes = routesOf({ settingsRoot: dir });
  const fromStr = await postRoute(routes, SETTINGS, { body: JSON.stringify({ 'day.wakesPerDay': 3 }) });
  assert.equal(fromStr.statusCode, 200, fromStr.body);
  const fromBuf = await postRoute(routes, SETTINGS, { body: Buffer.from(JSON.stringify({ 'day.wakesPerDay': 4 }), 'utf8') });
  assert.equal(fromBuf.statusCode, 200, fromBuf.body);
  const streamReq = Readable.from([Buffer.from(JSON.stringify({ 'day.wakesPerDay': 2 }))]);
  streamReq.method = 'POST'; streamReq.url = SETTINGS;
  const fromStream = await postRoute(routes, SETTINGS, { req: streamReq });
  assert.equal(fromStream.statusCode, 200, fromStream.body);
  assert.equal(jsonOf(fromStream).settings.day.wakesPerDay, 2);
  const empty = await postRoute(routes, SETTINGS, { body: '' });
  assert.equal(empty.statusCode, 400);
  assert.equal(jsonOf(empty).reason, 'bad-json');
  const notes = await postRoute(routes, '/perch/api/owner-notes/read', { body: { id: 'note-g25' } });
  assert.equal(notes.statusCode, 200, notes.body);
  assert.deepEqual(jsonOf(notes).read, ['note-g25']);
});
