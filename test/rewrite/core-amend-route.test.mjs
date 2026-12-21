// 主人补录更正（owner-only 路由）：POST /perch/api/owner-amend（core-255）。
// 覆盖：owner + confirm 成功追加 correction、原账本逐字节不动、派生读出更正后内容；
// 未认证 / 非 owner 拒；缺 confirm / 缺 reason / 坏 patch / 试图改 taint 拒；失败一律不写账。
// 只用临时目录 + 合成账本，不触网络/模型/真实数据目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { openLedger } from '../../src/ledger.js';
import { applyCorrections } from '../../src/derive.js';
import { verifyLedger } from '../../src/anchor.js';
import { tombstoneEvent } from '../../src/amend.js';

const PATH = '/perch/api/owner-amend';
const OWNER = { authenticated: true, viewer: 'owner', instanceId: 'o1' };
const GUEST = { authenticated: true, viewer: 'guest', instanceId: 'g1' };
const UNAUTH = { authenticated: false, viewer: 'owner', instanceId: 'x' };

function routesOf(config) {
  const routes = [];
  const ctx = { webServer: { register(r) { routes.push(r); return () => {}; } }, effect(fn) { return fn(); } };
  apply(ctx, config);
  return Object.fromEntries(routes.map((r) => [r.path, r]));
}
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
async function call(route, method, body, peer) {
  const res = freshRes();
  const raw = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  await route.handler({ method, url: PATH, body: raw }, res, peer);
  return { s: res.statusCode, h: res.headers, j: res.body ? JSON.parse(res.body) : null };
}
const post = (route, body, peer = OWNER) => call(route, 'POST', body, peer);
const raw = (file) => readFileSync(file, 'utf8');
const lines = (file) => raw(file).split('\n').filter(Boolean).map((line) => JSON.parse(line));

/** 两条合成的普通事件（her 说给 owner）；返回账本路径、初始字节与挂载好的修订路由。 */
function fixture(t, extraConfig = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-amend-route-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const ledger = openLedger({ file });
  const first = ledger.append({ id: 'ev-1', turn_id: 'turn-1', type: 'utterance', ts: '2026-12-20T10:00:00+08:00', body: '原话一', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const second = ledger.append({ id: 'ev-2', turn_id: 'turn-2', type: 'utterance', ts: '2026-12-20T10:01:00+08:00', body: '原话二', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null } });
  const before = raw(file);
  const routes = routesOf({ ledgerFile: file, ...extraConfig });
  const route = routes[PATH];
  assert.ok(route && route.kind === 'exact' && typeof route.handler === 'function', '新路由 exact 注册');
  return { dir, file, before, route, routes, first, second };
}

test('owner + confirm：追加 correction（by owner），原账本逐字节不动，派生读出更正后内容', async (t) => {
  const { dir, file, before, route, first } = fixture(t);
  const patch = { body: '更正后的原话一', tags: ['更正'], fidelity: 'summary' };
  const r = await post(route, { targetSeq: 1, patch, reason: '主人补录', confirm: true });
  assert.equal(r.s, 200);
  assert.equal(r.h['cache-control'], 'no-store');
  assert.equal(r.j.ok, true);
  const c = r.j.correction;
  assert.equal(c.type, 'correction');
  assert.equal(c.seq, 3);
  assert.equal(c.source.kind, 'owner');
  assert.deepEqual(c.refs, [first.id]);
  assert.deepEqual(JSON.parse(c.body), { seq: 1, patch });
  // 只追加：原 2 行逐字节不变，新行在末尾
  const after = raw(file);
  assert.ok(after.startsWith(before), '原事件一个字节都不动');
  assert.equal(after.slice(before.length).trim().split('\n').length, 1, '只多一行');
  assert.deepEqual(JSON.parse(after.slice(before.length).trim()), c);
  // 读侧现役 applyCorrections 已生效：目标读出更正后内容，correction 自身不进派生
  const derived = applyCorrections(lines(file));
  assert.deepEqual(derived.problems, []);
  const target = derived.events.get(1);
  assert.equal(target.type, 'utterance');
  assert.equal(target.body, '更正后的原话一');
  assert.deepEqual(target.tags, ['更正']);
  assert.equal(target.fidelity, 'summary');
  assert.equal(target.source.kind, 'her', 'source 没被改');
  assert.equal(derived.events.get(2).body, '原话二', '别的条目不受影响');
  assert.equal(derived.events.has(3), false, 'correction 自身不进派生表');
  assert.equal(verifyLedger({ ledgerFile: file, anchorFile: join(dir, 'anchor.json') }).ok, true);
});

test('多次更正后写覆盖；amend 白名单内其余字段（refs/tags/inferred/fidelity/action）也放行', async (t) => {
  const { file, route } = fixture(t);
  const wide = { refs: ['ev-2'], tags: ['补录'], inferred: false, fidelity: 'verbatim', action: 'none' };
  const r1 = await post(route, { targetSeq: 2, patch: wide, reason: '补齐元数据', confirm: true });
  assert.equal(r1.s, 200);
  assert.deepEqual(JSON.parse(r1.j.correction.body).patch, wide);
  const r2 = await post(route, { targetSeq: 1, patch: { body: '第一次更正' }, reason: '第一次', confirm: true });
  const r3 = await post(route, { targetSeq: 1, patch: { body: '第二次更正' }, reason: '第二次', confirm: true });
  assert.deepEqual([r2.s, r3.s], [200, 200]);
  const derived = applyCorrections(lines(file));
  assert.deepEqual(derived.problems, []);
  assert.equal(derived.events.get(1).body, '第二次更正', '后写覆盖先写');
  assert.equal(derived.events.get(2).body, '原话二');
  assert.deepEqual(derived.events.get(2).refs, ['ev-2']);
  assert.equal(derived.events.get(2).fidelity, 'verbatim');
});

test('鉴权：未认证 401、非 owner 403；GET 对 owner 405 + Allow: POST；均不写账', async (t) => {
  const { file, before, route } = fixture(t);
  const good = { targetSeq: 1, patch: { body: 'x' }, reason: 'r', confirm: true };
  for (const [who, peer, s, reason] of [['未认证', UNAUTH, 401, 'unauthenticated'], ['未认证空身份', {}, 401, 'unauthenticated'], ['非 owner', GUEST, 403, 'forbidden']]) {
    const r = await post(route, good, peer);
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [s, false, reason], who);
    assert.equal(r.h['cache-control'], 'no-store', who);
    assert.equal(raw(file), before, `${who}：不写账`);
  }
  const noPeer = await post(route, good, undefined); // 宿主没有 peer 时按 config（默认挂载 owner）放行：见下一条不变量测试
  assert.equal(noPeer.s, 200);
  const before2 = raw(file);
  const get = await call(route, 'GET', undefined, OWNER);
  assert.deepEqual([get.s, get.h.allow, get.j.reason], [405, 'POST', 'method-not-allowed']);
  const getGuest = await call(route, 'GET', undefined, GUEST);
  assert.deepEqual([getGuest.s, getGuest.j.reason], [403, 'forbidden']);
  assert.equal(raw(file), before2, '方法不对 / 非 owner 的 GET 不写账');
});

test('未认证不因 config 默认值放行：config.authenticated:false 且无 peer → 401，不写账', async (t) => {
  const { file, before, route } = fixture(t, { authenticated: false });
  const r = await call(route, 'POST', { targetSeq: 1, patch: { body: 'x' }, reason: 'r', confirm: true }, undefined);
  assert.deepEqual([r.s, r.j.reason], [401, 'unauthenticated']);
  assert.equal(raw(file), before);
});

test('confirm 缺失 / 非布尔 true、reason 缺失 / 空白、坏 body：一律 400，不写账', async (t) => {
  const { file, before, route } = fixture(t);
  const base = { targetSeq: 1, patch: { body: 'x' }, reason: 'r', confirm: true };
  const cases = [
    ['坏 JSON 文本', '{bad', 400, 'bad-json'],
    ['空 body', undefined, 400, 'bad-json'],
    ['JSON 数组', '[]', 400, 'bad-args'],
    ['JSON 字符串', '"x"', 400, 'bad-args'],
    ['confirm 缺失', { targetSeq: 1, patch: { body: 'x' }, reason: 'r' }, 400, 'confirm-required'],
    ['confirm false', { ...base, confirm: false }, 400, 'confirm-required'],
    ['confirm 字符串 true', { ...base, confirm: 'true' }, 400, 'confirm-required'],
    ['confirm 1', { ...base, confirm: 1 }, 400, 'confirm-required'],
    ['reason 缺失', { targetSeq: 1, patch: { body: 'x' }, confirm: true }, 400, 'reason-required'],
    ['reason 空串', { ...base, reason: '' }, 400, 'reason-required'],
    ['reason 纯空白', { ...base, reason: '   ' }, 400, 'reason-required'],
    ['reason 非字符串', { ...base, reason: 42 }, 400, 'reason-required'],
  ];
  for (const [name, body, s, reason] of cases) {
    const r = await post(route, body);
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [s, false, reason], name);
    assert.equal(raw(file), before, `${name}：失败不写账`);
  }
});

test('坏 patch：非普通对象、空、taint / taint_refs、不可更正字段、未知字段、混入一律 400，不写账', async (t) => {
  const { file, before, route } = fixture(t);
  const base = { targetSeq: 1, reason: 'r', confirm: true };
  const patches = [
    ['缺 patch', undefined],
    ['patch null', null],
    ['patch 数组', ['body']],
    ['patch 字符串', 'body'],
    ['patch 空对象', {}],
    ['patch taint', { taint: true }],
    ['patch taint false 也拒', { taint: false }],
    ['patch taint_refs', { taint_refs: ['ev-1'] }],
    ['patch taint_refs 空数组也拒', { taint_refs: [] }],
    ['patch source', { source: { kind: 'owner' } }],
    ['patch audience', { audience: { kind: 'public' } }],
    ['patch id', { id: 'ev-x' }],
    ['patch seq', { seq: 9 }],
    ['patch type', { type: 'reflect' }],
    ['patch ts', { ts: '2026-12-20T00:00:00.000Z' }],
    ['patch recorded_at', { recorded_at: '2026-12-20T00:00:00.000Z' }],
    ['patch self_hash', { self_hash: 'sha256:x' }],
    ['patch prev_hash', { prev_hash: 'sha256:x' }],
    ['patch body_hash', { body_hash: 'sha256:x' }],
    ['patch 未知字段', { mood: '开心' }],
    ['patch 合法字段里混 taint', { body: '想顺手改污染标记', taint: false }],
    ['patch 合法字段里混 taint_refs', { body: '想顺手改引用', taint_refs: [] }],
    ['patch 合法字段里混 source', { body: '想顺手改来源', source: { kind: 'system' } }],
    ['patch 原型键 __proto__', JSON.parse('{"__proto__":{"polluted":true}}')],
    ['patch 原型键 constructor', { constructor: 'x' }],
  ];
  for (const [name, patch] of patches) {
    const body = patch === undefined ? { ...base } : { ...base, patch };
    const r = await post(route, body);
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [400, false, 'bad-patch'], name);
    assert.equal(raw(file), before, `${name}：失败不写账`);
  }
  assert.equal({}.polluted, undefined, '没有原型污染');
  assert.equal(raw(file), before, '整组拒绝后账本仍逐字节不变');
});

test('坏 targetSeq / 目标不存在 / 已墓碑：400，不写账', async (t) => {
  const { file, before, route } = fixture(t);
  for (const targetSeq of [0, -1, 1.5, '1', null, undefined, true]) {
    const r = await post(route, { targetSeq, patch: { body: 'x' }, reason: 'r', confirm: true });
    assert.deepEqual([r.s, r.j.ok, r.j.reason], [400, false, 'bad-target'], `targetSeq=${String(targetSeq)}`);
    assert.equal(raw(file), before);
  }
  const missing = await post(route, { targetSeq: 99, patch: { body: 'x' }, reason: 'r', confirm: true });
  assert.deepEqual([missing.s, missing.j.ok, missing.j.reason], [400, false, 'bad-args']);
  assert.equal(raw(file), before, '目标不存在：不写账');
  // 已是墓碑（走现役 amend.tombstoneEvent 的隐私删除）不能再补录更正
  tombstoneEvent({ file, targetSeq: 1, reason: '隐私删除', by: 'owner', confirm: true });
  const tombBefore = raw(file);
  const dead = await post(route, { targetSeq: 1, patch: { body: 'x' }, reason: 'r', confirm: true });
  assert.deepEqual([dead.s, dead.j.ok, dead.j.reason], [400, false, 'bad-args']);
  assert.equal(raw(file), tombBefore, '墓碑目标：不写账');
});

test('缺 ledgerFile：500 no-store，账本文件不因调用新建；失败可归因不抛', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-amend-route-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const routes = routesOf({});
  const r = await post(routes[PATH], { targetSeq: 1, patch: { body: 'x' }, reason: 'r', confirm: true });
  assert.deepEqual([r.s, r.j.ok, r.j.reason], [500, false, 'no-store']);
});
