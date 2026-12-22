import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createLoginManager } from '../../src/loginmanager.js';
import { assetsStatus, speechAssetAction, listStickers, importSticker, deleteSticker, STICKER_RULES } from '../../src/settingsapi.js';
import { removeSticker, loadStickerLibrary } from '../../src/stickerstore.js';
import { apply } from '../../plugin/index.js';
// core-207：设置页数据接口（loginmanager + settingsapi + removeSticker + 8 条 owner 路由）。
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'set207-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const NOW = 1700000000000;
const noLeak = (obj, ...words) => { const s = JSON.stringify(obj); for (const w of words) assert.ok(!s.includes(w), 'leak ' + w); };
const resOf = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
async function call(rt, method, body, peer) {
  const res = resOf(), req = { method, url: rt.path, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) };
  await rt.handler(req, res, peer);
  return { s: res.statusCode, h: res.headers, t: res.body || '', j: res.body ? JSON.parse(res.body) : null };
}
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' }, UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'x' };
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
function host(config = {}, speechService = null) {
  const routes = [], ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { fn(); }, get: (name) => name === 'speechToText' ? speechService : null };
  // 未给根时用临时隔离根，避免 mount 的 clean-install provision 落到真实 ~/.dsh-perch。
  const hasRoot = config && typeof config === 'object' && (config.settingsRoot || config.root || config.ledgerFile || config.workspaceRoot);
  const cfg = hasRoot ? config : { ...config, settingsRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'set207-host-')) };
  apply(ctx, cfg);
  return { routes, m: Object.fromEntries(routes.map((r) => [r.path, r])) };
}
test('loginmanager：缺 transport not-configured；B站脱敏+status poll+cookie 仅闭包/onCookie；抖音；transport 抛', async () => {
  const none = createLoginManager({});
  assert.deepEqual(await none.biliBegin(), { ok: false, why: 'not-configured', message: '现在不能扫码登录' });
  assert.deepEqual(await none.douyinOpen(), { ok: false, why: 'not-configured', message: '现在不能打开浏览器登录' });
  assert.deepEqual(none.status(), { ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } });
  assert.deepEqual([none.biliCookie(), none.douyinCookie(), await none.biliCancel(), await none.biliStatus(), await none.douyinStatus()],
    [null, null, { ok: true, state: 'idle' }, { ok: true, state: 'idle', loggedIn: false }, { ok: true, loggedIn: false }]);
  const cookies = [], q = [{ ok: true, key: 'k1', url: 'https://qr.example/login?token=SECRET_TOKEN&x=1' }, { ok: true, state: 'scanned' }, { ok: true, state: 'success', cookie: 'SESSDATA=COOKIE_SECRET' }], bcalls = [];
  const m = createLoginManager({ biliRequest: async (r) => { bcalls.push(r); return q.shift(); }, onCookie: (ch, c) => { cookies.push([ch, c]); } });
  const b = await m.biliBegin();
  assert.deepEqual(b, { ok: true, state: 'pending', url: 'https://qr.example/login?token=***&x=1', key: 'k1' });
  noLeak(b, 'SECRET_TOKEN', 'COOKIE_SECRET', 'cookie');
  assert.deepEqual(m.status(), { ok: true, bilibili: { state: 'pending', loggedIn: false }, douyin: { loggedIn: false } });
  assert.deepEqual(await m.biliStatus(), { ok: true, state: 'scanned', loggedIn: false });
  const s2 = await m.biliStatus(); assert.deepEqual(s2, { ok: true, state: 'success', loggedIn: true });
  noLeak(await m.biliStatus(), 'SECRET', 'cookie'); noLeak(s2, 'SECRET', 'cookie'); noLeak(m.status(), 'SECRET', 'cookie', 'SESSDATA');
  assert.equal(m.biliCookie(), 'SESSDATA=COOKIE_SECRET'); assert.deepEqual(cookies, [['bilibili', 'SESSDATA=COOKIE_SECRET']]);
  assert.deepEqual(bcalls, [{ op: 'qr.start' }, { op: 'qr.poll', params: { key: 'k1' } }, { op: 'qr.poll', params: { key: 'k1' } }]);
  assert.deepEqual(await m.biliCancel(), { ok: true, state: 'idle' }); assert.equal(m.biliCookie(), null); assert.equal(m.status().bilibili.state, 'idle');
  const dy = [{ ok: true }, { ok: true, loggedIn: false }, { ok: true, loggedIn: true, cookie: 'sessionid=DY_SECRET' }, { ok: true, loggedIn: false }], dcalls = [];
  const d = createLoginManager({ douyinRequest: async (r) => { dcalls.push(r); return dy.shift(); }, onCookie: (ch, c) => cookies.push([ch, c]) });
  assert.deepEqual(await d.douyinOpen(), { ok: true, state: 'pending' });
  assert.deepEqual(await d.douyinStatus(), { ok: true, loggedIn: false });
  const on = await d.douyinStatus(); assert.deepEqual(on, { ok: true, loggedIn: true }); noLeak(on, 'cookie', 'DY_SECRET', 'sessionid');
  assert.equal(d.douyinCookie(), 'sessionid=DY_SECRET'); assert.deepEqual(cookies.at(-1), ['douyin', 'sessionid=DY_SECRET']);
  noLeak(d.status(), 'DY_SECRET', 'cookie', 'sessionid');
  assert.deepEqual(await d.douyinStatus(), { ok: true, loggedIn: false }); assert.equal(d.douyinCookie(), null);
  assert.deepEqual(dcalls.map((x) => x.op), ['browser.start', 'browser.check', 'browser.check', 'browser.check']);
  const bad = createLoginManager({ biliRequest: async () => { throw new Error('RAW_TRANSPORT_SECRET'); }, douyinRequest: async () => { throw new Error('RAW_TRANSPORT_SECRET'); } });
  const bb = await bad.biliBegin(); assert.deepEqual([bb.ok, bb.why, bb.state], [false, 'login-failed', 'failed']); noLeak(bb, 'RAW_TRANSPORT_SECRET');
  const dd = await bad.douyinOpen(); assert.deepEqual([dd.ok, dd.why], [false, 'login-failed']); noLeak(dd, 'RAW_TRANSPORT_SECRET');
  const badPoll = createLoginManager({ biliRequest: async (r) => { if (r.op === 'qr.start') return { ok: true, key: 'k', url: 'https://qr.example/a' }; throw new Error('POLL_RAW'); } });
  await badPoll.biliBegin(); const ps = await badPoll.biliStatus(); assert.deepEqual(ps, { ok: true, state: 'failed', loggedIn: false }); noLeak(ps, 'POLL_RAW');
  const thr = createLoginManager({ biliRequest: async (r) => (r.op === 'qr.start' ? { ok: true, key: 'k', url: 'https://qr.example/a' } : { ok: true, state: 'success', cookie: 'C' }), onCookie: () => { throw new Error('cb'); } });
  await thr.biliBegin(); assert.deepEqual(await thr.biliStatus(), { ok: true, state: 'success', loggedIn: true });
  const saved = createLoginManager({ saved: { bilibili: 'SESSDATA=SAVED', douyin: 'sessionid=SAVED' } });
  assert.deepEqual(saved.status(), { ok: true, bilibili: { state: 'idle', loggedIn: true }, douyin: { loggedIn: true } });
  assert.deepEqual(await saved.biliStatus(), { ok: true, state: 'idle', loggedIn: true });
  assert.deepEqual(await saved.douyinStatus(), { ok: true, loggedIn: true });
  assert.equal(saved.biliCookie(), 'SESSDATA=SAVED'); assert.equal(saved.douyinCookie(), 'sessionid=SAVED');
});
test('stickers：import 严校验/scope、list 无路径、delete 删文件+索引、越界不删、io', (t) => {
  const root = tmp(t), conf = { settingsRoot: root }, base = { mime: 'image/png', label: '猫', caption: '一张', scope: 'owner' };
  assert.deepEqual(STICKER_RULES, { limit: 300, idleDays: 30 });
  const bad = (input, bytesBase64) => importSticker({ config: conf, input, bytesBase64 });
  assert.deepEqual(bad(base, 'not base64!!'), { ok: false, why: 'bad-args' }); assert.deepEqual(bad(base, ''), { ok: false, why: 'bad-args' });
  assert.deepEqual(bad({ ...base, scope: 'nobody' }, 'aGVsbG8='), { ok: false, why: 'bad-input' }); assert.deepEqual(bad({ ...base, scope: undefined }, 'aGVsbG8='), { ok: false, why: 'bad-input' });
  assert.deepEqual(bad('x', 'aGVsbG8='), { ok: false, why: 'bad-args' });
  const r = importSticker({ config: conf, input: base, bytesBase64: 'aGVsbG8=', now: NOW, fsImpl: fs });
  assert.deepEqual([r.ok, r.status, r.sticker.label, r.sticker.scope, r.sticker.visibility], [true, 'added', '猫', 'owner', 'owner']);
  noLeak(r, root, 'relPath', 'path');
  const id = r.sticker.id, idx = JSON.parse(fs.readFileSync(path.join(root, 'media', 'stickers', 'index.json'), 'utf8')).stickers;
  assert.deepEqual([idx.length, idx[0].channel, /_owner\.png$/.test(idx[0].relPath)], [1, 'owner-import', true]);
  const abs = path.join(root, ...idx[0].relPath.split('/')); assert.equal(fs.existsSync(abs), true);
  assert.equal(importSticker({ config: conf, input: base, bytesBase64: 'aGVsbG8=', now: NOW }).status, 'deduped');
  const list = listStickers({ config: conf });
  assert.equal(list.ok, true); assert.equal(list.items.length, 1);
  assert.deepEqual(Object.keys(list.items[0]).sort(), ['addedAt', 'caption', 'id', 'label', 'lastUsedAt', 'mime', 'scope', 'usedCount', 'visibility'].sort());
  assert.deepEqual(list.items[0], { id, label: '猫', caption: '一张', visibility: 'owner', mime: 'image/png', usedCount: 0, addedAt: NOW, lastUsedAt: null, scope: 'owner' });
  noLeak(list, root, 'relPath', 'media');
  assert.deepEqual(deleteSticker({ config: conf, id }), { ok: true, removed: true });
  assert.equal(fs.existsSync(abs), false); assert.equal(loadStickerLibrary({ root }).length, 0);
  assert.deepEqual(deleteSticker({ config: conf, id: 'nope' }), { ok: false, why: 'not-found' }); assert.deepEqual(deleteSticker({ config: conf, id: '' }), { ok: false, why: 'bad-args' });
  assert.deepEqual(removeSticker({ root, id }), { ok: false, why: 'not-found' });
  const root2 = tmp(t); fs.mkdirSync(path.join(root2, 'media', 'stickers'), { recursive: true });
  const outside = path.join(root2, 'outside.txt'); fs.writeFileSync(outside, 'keep');
  const entry = { id: 'st_evil', label: null, caption: '', visibility: 'owner', mime: 'image/png', usedCount: 0, addedAt: 1, lastUsedAt: null, scope: 'owner', relPath: '../outside.txt' };
  fs.writeFileSync(path.join(root2, 'media', 'stickers', 'index.json'), JSON.stringify({ version: 1, stickers: [entry] }));
  assert.deepEqual(removeSticker({ root: root2, id: 'st_evil' }), { ok: false, why: 'outside-media' });
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep'); assert.equal(loadStickerLibrary({ root: root2 }).length, 1);
  const root3 = tmp(t); importSticker({ config: { settingsRoot: root3 }, input: base, bytesBase64: 'd29ybGQ=', now: NOW });
  const ioFs = new Proxy(fs, { get(t, k) { if (k === 'renameSync') return () => { throw new Error('disk'); }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  const idx3 = JSON.parse(fs.readFileSync(path.join(root3, 'media', 'stickers', 'index.json'), 'utf8')).stickers, id3 = idx3[0].id, abs3 = path.join(root3, ...idx3[0].relPath.split('/'));
  assert.deepEqual(removeSticker({ root: root3, id: id3, fsImpl: ioFs }), { ok: false, why: 'io' });
  assert.equal(loadStickerLibrary({ root: root3 }).length, 1, '索引未改'); assert.equal(fs.existsSync(abs3), true, '索引写失败时媒体文件保留');
  const noUnlink = new Proxy(fs, { get(t, k) { if (k === 'unlinkSync') return () => { throw new Error('nope'); }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
  assert.deepEqual(removeSticker({ root: root3, id: id3, fsImpl: noUnlink }), { ok: true, removed: true, library: [] });
  assert.equal(fs.existsSync(abs3), true); assert.equal(loadStickerLibrary({ root: root3 }).length, 0);
});
test('assetsStatus：ffmpeg env/bundled/缺失、detail 无绝对路径；asr/voiceprint optional 与文案', (t) => {
  const dir = tmp(t), item = (r, k) => r.items.find((x) => x.key === k);
  const ff = path.join(dir, 'ffbin'); fs.writeFileSync(ff, 'x'); const a = assetsStatus({ config: { env: { DSH_ROOST_FFMPEG: ff }, host: {} } });
  assert.equal(a.ok, true); assert.equal(a.items.length, 3); assert.deepEqual([item(a, 'ffmpeg').available, item(a, 'ffmpeg').source, item(a, 'ffmpeg').detail], [true, 'env', 'env']); noLeak(a, dir, 'ffbin');
  const asr = item(a, 'asr'), vp = item(a, 'voiceprint');
  assert.equal(asr.available, false); assert.equal(asr.optional, true); assert.ok(asr.effect.includes('听不了语音')); assert.equal(vp.available, false); assert.equal(vp.optional, true); assert.ok(vp.effect.includes('voiceprint_state 未知'));
  const appDir = path.join(dir, 'app'), exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  fs.mkdirSync(path.join(appDir, 'bin', `${process.platform}-${process.arch}`), { recursive: true }); fs.writeFileSync(path.join(appDir, 'bin', `${process.platform}-${process.arch}`, exe), 'x');
  const b = assetsStatus({ config: { env: { PATH: '', PATHEXT: '.EXE' }, appDir, host: { speechToText: () => {}, voiceprint: () => {} } } });
  assert.deepEqual([item(b, 'ffmpeg').available, item(b, 'ffmpeg').source, item(b, 'ffmpeg').detail], [true, 'bundled', 'bundled']);
  noLeak(b, dir); assert.deepEqual([item(b, 'asr').available, item(b, 'asr').effect, item(b, 'voiceprint').available, item(b, 'voiceprint').effect], [true, 'ok', true, 'ok']);
  const c = assetsStatus({ config: { env: { PATH: '', PATHEXT: '.EXE' }, appDir: path.join(dir, 'empty') } });
  assert.deepEqual([item(c, 'ffmpeg').available, item(c, 'ffmpeg').detail, 'source' in item(c, 'ffmpeg')], [false, '看视频用不了', false]); noLeak(c, dir, 'empty'); assert.equal(assetsStatus().ok, true);
});
test('speech assets：宿主快照反映 SenseVoice phase；prepare/cancel 只走宿主公开接口', async () => {
  let phase = 'unprepared'; const calls = [];
  const service = {
    snapshot() { return { selection: { providerId: 'sensevoice-local' }, providers: [{ id: 'sensevoice-local', preparation: { phase } }] }; },
    prepare(id) { calls.push(['prepare', id]); phase = 'downloading'; },
    async cancelPreparation(id) { calls.push(['cancel', id]); phase = 'cancelled'; },
  };
  const before = assetsStatus({ speechService: service }), item = (r, k) => r.items.find((x) => x.key === k);
  assert.deepEqual([item(before, 'asr').available, item(before, 'asr').phase, item(before, 'asr').installable, item(before, 'asr').removable], [false, 'unprepared', true, false]);
  assert.deepEqual(await speechAssetAction({ speechService: service, key: 'asr', action: 'prepare' }), { ok: true, state: 'preparing' });
  const pending = assetsStatus({ speechService: service }); assert.deepEqual([item(pending, 'asr').phase, item(pending, 'asr').detail], ['downloading', '语音模型正在准备']);
  assert.deepEqual(await speechAssetAction({ speechService: service, key: 'asr', action: 'cancel' }), { ok: true, state: 'cancelled' });
  phase = 'ready'; assert.equal(item(assetsStatus({ speechService: service }), 'asr').available, true);
  assert.deepEqual(calls, [['prepare', 'sensevoice-local'], ['cancel', 'sensevoice-local']]);
  assert.deepEqual(await speechAssetAction({ speechService: service, key: 'voiceprint', action: 'prepare' }), { ok: false, why: 'unsupported' });
});
test('speech assets：prepare 异步拒绝报 prepare-failed 且无未处理拒绝；resolve 后才报 preparing；cancel 不变', async (t) => {
  const unhandled = [], onRej = (e) => unhandled.push(e);
  process.on('unhandledRejection', onRej); t.after(() => process.off('unhandledRejection', onRej));
  let phase = 'unprepared', attempts = 0;
  const snap = () => ({ selection: { providerId: 'sensevoice-local' }, providers: [{ id: 'sensevoice-local', preparation: { phase } }] });
  const failing = {
    snapshot: snap,
    prepare(id) { attempts += 1; return Promise.reject(new Error('RAW_SECRET_FAIL ' + id)); },
    async cancelPreparation() { phase = 'cancelled'; },
  };
  const r = await speechAssetAction({ speechService: failing, key: 'asr', action: 'prepare' });
  assert.deepEqual(r, { ok: false, why: 'prepare-failed' });
  assert.ok(!JSON.stringify(r).includes('RAW_SECRET_FAIL'), '拒绝原因不外泄');
  await new Promise((res) => setTimeout(res, 30));
  assert.deepEqual(unhandled, [], '不产生未处理拒绝');
  assert.equal(attempts, 1); assert.equal(phase, 'unprepared');
  // 失败后可重试：同一失败语义，不残留半成功状态
  assert.deepEqual(await speechAssetAction({ speechService: failing, key: 'asr', action: 'prepare' }), { ok: false, why: 'prepare-failed' });
  assert.equal(attempts, 2);
  // 路由层：失败如实 500 + 白名单 why，不崩、不漏
  const rr = await call(host({ settingsRoot: tmp(t) }, failing).m['/perch/api/assets-status'], 'POST', { key: 'asr', action: 'prepare' }, OWNER);
  assert.deepEqual([rr.s, rr.j], [500, { ok: false, why: 'prepare-failed' }]); noLeak(rr.j, 'RAW_SECRET_FAIL');
  // 成功：宿主返回延迟 resolve 的 Promise → 接口必须等它 resolve 之后才 ok preparing
  let release = null, finished = false;
  const slow = {
    snapshot: snap,
    prepare() { return new Promise((res) => { release = () => { phase = 'downloading'; res(); }; }); },
    cancelPreparation: async () => { phase = 'cancelled'; },
  };
  const pending = speechAssetAction({ speechService: slow, key: 'asr', action: 'prepare' });
  pending.then(() => { finished = true; });
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(finished, false, 'prepare 未 resolve 前不得提前返回'); assert.equal(typeof release, 'function');
  release();
  assert.deepEqual(await pending, { ok: true, state: 'preparing' });
  assert.equal(phase, 'downloading');
  await new Promise((res) => setTimeout(res, 10));
  assert.deepEqual(unhandled, []);
  assert.deepEqual(await speechAssetAction({ speechService: slow, key: 'asr', action: 'cancel' }), { ok: true, state: 'cancelled' });
  assert.equal(phase, 'cancelled');
});
const NEW_ROUTES = [
  ['/perch/api/login/status', 'GET', 'GET', 'POST'], ['/perch/api/login/bilibili/begin', 'POST', 'POST', 'GET'],
  ['/perch/api/login/bilibili/cancel', 'POST', 'POST', 'GET'], ['/perch/api/login/douyin/open', 'POST', 'POST', 'GET'],
  ['/perch/api/stickers', 'GET', 'GET', 'POST'], ['/perch/api/stickers/import', 'POST', 'POST', 'GET'],
  ['/perch/api/stickers/delete', 'POST', 'POST', 'GET'], ['/perch/api/world/push', 'POST', 'POST', 'GET'],
];
test('路由：34 条；8 条 owner only 401/403、405+Allow、no-store；登录/表情/资产全链路无凭据无路径', async (t) => {
  const dir = tmp(t), { routes, m } = host({ settingsRoot: dir });
  assert.equal(routes.length, 44);
  for (const [p, allow, good, bad] of NEW_ROUTES) {
    const rt = m[p]; assert.ok(rt && rt.kind === 'exact' && rt.path === p, p);
    const g = await call(rt, good, undefined, GUEST);
    assert.deepEqual([g.s, g.j.reason, g.h['cache-control']], [403, 'forbidden', 'no-store'], p);
    const u = await call(rt, good, undefined, UNAUTH);
    assert.deepEqual([u.s, u.j.reason], [401, 'unauthenticated'], p);
    const w = await call(rt, bad, bad === 'POST' ? {} : undefined);
    assert.deepEqual([w.s, w.h.allow, w.h['cache-control']], [405, allow, 'no-store'], p);
  }
  const hm = host({ settingsRoot: dir, fetchImpl: async () => { throw new Error('offline'); }, douyinBrowserPath: path.join(dir, 'no-such-browser.exe') });
  assert.deepEqual([(await call(hm.m['/perch/api/login/bilibili/begin'], 'POST')).s, (await call(hm.m['/perch/api/login/douyin/open'], 'POST')).s], [500, 500]);
  const calls = [];
  const biliRequest = async (r) => { calls.push(r.op); return r.op === 'qr.start' ? { ok: true, key: 'KEY1', url: 'https://qr.example/login?token=SECRET_TOKEN&x=1' } : { ok: true, state: 'pending' }; };
  const douyinRequest = async (r) => { calls.push(r.op); return { ok: true }; };
  const h = host({ settingsRoot: dir, biliRequest, douyinRequest });
  const begin = await call(h.m['/perch/api/login/bilibili/begin'], 'POST');
  assert.equal(begin.s, 200); assert.deepEqual({ ...begin.j, svg: undefined }, { ok: true, state: 'pending', url: 'https://qr.example/login?token=***&x=1', key: 'KEY1', svg: undefined }); assert.ok(typeof begin.j.svg === 'string' && begin.j.svg.startsWith('<svg'));
  noLeak(begin, 'SECRET_TOKEN', 'cookie');
  const st = await call(h.m['/perch/api/login/status'], 'GET');
  assert.equal(st.s, 200); assert.deepEqual(st.j, { ok: true, bilibili: { state: 'pending', loggedIn: false }, douyin: { loggedIn: false } });
  assert.deepEqual([st.h['cache-control'], /cookie|SECRET_TOKEN|KEY1|qr\.example/.test(st.t)], ['no-store', false]);
  assert.deepEqual((await call(h.m['/perch/api/login/bilibili/cancel'], 'POST')).j, { ok: true, state: 'idle' });
  const open = await call(h.m['/perch/api/login/douyin/open'], 'POST');
  assert.equal(open.s, 200); assert.deepEqual(open.j, { ok: true, state: 'pending' }); noLeak(open, 'url', 'cookie');
  assert.deepEqual(calls, ['qr.start', 'qr.poll', 'browser.start']);
  const cookies2 = [], biliReq2 = async (r) => r.op === 'qr.start' ? { ok: true, key: 'k2', url: 'https://qr.example/login' } : { ok: true, state: 'success', cookie: 'SESSDATA=TEST' };
  const dyReq2 = async (r) => r.op === 'browser.start' ? { ok: true } : { ok: true, loggedIn: true, cookie: 'sessionid=DY_SECRET' };
  const h2 = host({ biliRequest: biliReq2, douyinRequest: dyReq2, onCookie: (ch, c) => cookies2.push([ch, c]) });
  assert.equal((await call(h2.m['/perch/api/login/bilibili/begin'], 'POST')).s, 200);
  const done1 = await call(h2.m['/perch/api/login/status'], 'GET'); assert.equal(done1.s, 200); assert.equal(done1.j.bilibili.loggedIn, true); assert.ok(!/SESSDATA|TEST|cookie/.test(done1.t));
  assert.equal((await call(h2.m['/perch/api/login/douyin/open'], 'POST')).s, 200);
  const done2 = await call(h2.m['/perch/api/login/status'], 'GET'); assert.equal(done2.j.douyin.loggedIn, true); assert.equal(done2.j.bilibili.loggedIn, true); assert.ok(!/sessionid|DY_SECRET|cookie/.test(done2.t));
  assert.deepEqual(cookies2, [['bilibili', 'SESSDATA=TEST'], ['douyin', 'sessionid=DY_SECRET']]);
  const h3 = host({ biliRequest: async () => { throw new Error('SECRET_FAIL'); }, douyinRequest: async () => { throw new Error('SECRET_FAIL'); } });
  assert.deepEqual([(await call(h3.m['/perch/api/login/bilibili/begin'], 'POST')).s, (await call(h3.m['/perch/api/login/douyin/open'], 'POST')).s], [500, 500]);
  const badSt = await call(h3.m['/perch/api/login/status'], 'GET'); assert.deepEqual([badSt.s, badSt.j], [200, { ok: true, bilibili: { state: 'failed', loggedIn: false }, douyin: { loggedIn: false } }]); noLeak(badSt, 'SECRET_FAIL');
  const h4 = host({ loginManager: { status: () => { throw new Error('x'); }, biliStatus: () => { throw new Error('x'); }, douyinStatus: () => { throw new Error('x'); } } });
  const st4 = await call(h4.m['/perch/api/login/status'], 'GET'); assert.deepEqual([st4.s, st4.j], [200, { ok: true, bilibili: { state: 'failed', loggedIn: false }, douyin: { loggedIn: false } }]);
  const P = '/perch/api/stickers', I = '/perch/api/stickers/import', D = '/perch/api/stickers/delete';
  const good = { bytesBase64: 'aGVsbG8=', mime: 'image/png', label: '猫', caption: '一张', scope: 'owner' };
  const imp = await call(h.m[I], 'POST', good);
  assert.equal(imp.s, 200); assert.equal(imp.j.ok, true); assert.equal(imp.j.status, 'added'); assert.equal(imp.j.sticker.label, '猫'); noLeak(imp, dir, 'relPath');
  const ls = await call(h.m[P], 'GET');
  assert.equal(ls.s, 200); assert.deepEqual(ls.j.rules, { limit: 300, idleDays: 30 }); assert.equal(ls.j.items.length, 1);
  assert.deepEqual(Object.keys(ls.j.items[0]).sort(), ['addedAt', 'caption', 'id', 'label', 'lastUsedAt', 'mime', 'scope', 'usedCount', 'visibility'].sort());
  noLeak(ls, dir, 'relPath', 'media', 'path');
  assert.equal((await call(h.m[I], 'POST', { ...good, scope: 'bogus' })).s, 400);
  assert.equal((await call(h.m[I], 'POST', { ...good, bytesBase64: 'not base64!!' })).s, 400);
  assert.equal((await call(h.m[I], 'POST', { ...good, bytesBase64: 'A'.repeat(8 * 1024 * 1024) })).s, 413);
  assert.equal((await call(h.m[D], 'POST', {})).s, 400);
  assert.equal((await call(h.m[D], 'POST', { id: 'nope' })).s, 404);
  assert.deepEqual((await call(h.m[D], 'POST', { id: imp.j.sticker.id })).j, { ok: true, removed: true });
  assert.equal((await call(h.m[P], 'GET')).j.items.length, 0);
  const as = await call(h.m['/perch/api/assets-status'], 'GET');
  assert.equal(as.s, 200); assert.deepEqual(as.j.items.map((x) => x.key), ['ffmpeg', 'asr', 'voiceprint']); noLeak(as, dir);
  let phase = 'unprepared'; const speech = { snapshot: () => ({ selection: { providerId: 'sensevoice-local' }, providers: [{ id: 'sensevoice-local', preparation: { phase } }] }), prepare() { phase = 'downloading'; }, cancelPreparation: async () => { phase = 'cancelled'; } };
  const hs = host({ settingsRoot: dir }, speech), status = await call(hs.m['/perch/api/assets-status'], 'GET');
  assert.deepEqual([status.j.items[1].phase, status.j.items[1].installable, status.j.items[1].removable], ['unprepared', true, false]);
  assert.deepEqual((await call(hs.m['/perch/api/assets-status'], 'GET', undefined, GUEST)).j, { ok: false, reason: 'forbidden' });
  assert.deepEqual((await call(hs.m['/perch/api/assets-status'], 'POST', { key: 'asr', action: 'prepare' }, GUEST)).j, { ok: false, reason: 'forbidden' });
  const prep = await call(hs.m['/perch/api/assets-status'], 'POST', { key: 'asr', action: 'prepare' }, OWNER); assert.deepEqual([prep.s, prep.j], [200, { ok: true, state: 'preparing' }]);
  const cancel = await call(hs.m['/perch/api/assets-status'], 'POST', { key: 'asr', action: 'cancel' }, OWNER); assert.deepEqual([cancel.s, cancel.j], [200, { ok: true, state: 'cancelled' }]);
  const unsupported = await call(hs.m['/perch/api/assets-status'], 'POST', { key: 'voiceprint', action: 'prepare' }, OWNER); assert.deepEqual([unsupported.s, unsupported.j], [409, { ok: false, why: 'unsupported' }]);
  const wrong = await call(hs.m['/perch/api/assets-status'], 'DELETE', undefined, OWNER); assert.deepEqual([wrong.s, wrong.h.allow], [405, 'GET, POST']);
});
