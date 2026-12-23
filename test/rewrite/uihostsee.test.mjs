import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { createRoomStore } from '../../src/roomtx.js';
import { readEvents } from '../../src/snapshot.js';
import { HOST_PERCEIVE_TOOLS, HOST_SEE_MAX_CHARS, hostSeeRecord } from '../../src/hostsee.js';

function dirOf(t) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-hostsee-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const count = (file) => (existsSync(file) ? readEvents(file).length : 0);
const sees = (file) => (existsSync(file) ? readEvents(file).filter((e) => e.type === 'see' && Array.isArray(e.tags) && e.tags.includes('host-see')) : []);
const result = (over = {}) => ({ isError: false, value: '文件内容', ...over });
const rec = (file, name, args, res, extra = {}) => hostSeeRecord(
  { name, callId: 'c1', arguments: args },
  result(res),
  { file, toolUseId: 'c1', now: () => new Date('2026-12-16T00:00:00Z'), ...extra },
);

test('read 成功写 see：字段齐全、body 含前缀与内容、seenId 对上', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  const r = rec(file, 'read', { path: 'a.txt' }, { value: '文件内容' });
  assert.equal(r.ok, true);
  assert.equal(r.truncated, false);
  assert.equal(typeof r.seenId, 'string');
  const all = readEvents(file);
  assert.equal(all.length, 1);
  const e = all[0];
  assert.equal(e.id, r.seenId);
  assert.equal(e.type, 'see');
  assert.equal(e.action, 'see');
  assert.deepEqual(e.source, { kind: 'world', person_id: null });
  assert.equal(e.taint, null);
  assert.deepEqual(e.taint_refs, []);
  assert.deepEqual(e.tags, ['host-see']);
  assert.deepEqual(e.refs, []);
  assert.deepEqual(e.audience, { kind: 'owner', id: null });
  assert.equal(e.body, '[read] {"path":"a.txt"}\n文件内容');
});

test('taint：web_search/web_fetch 恒 untrusted；read_image 看 url；read/glob/grep 为 null', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  for (const name of ['web_search', 'web_fetch']) {
    const r = rec(file, name, { q: 'x' }, { value: ' 外部 ' });
    assert.equal(r.ok, true, name);
    const e = readEvents(file).at(-1);
    assert.equal(e.taint, 'untrusted', name);
    assert.deepEqual(e.taint_refs, ['c1:host-source'], name);
  }
  const imgUrl = rec(file, 'read_image', { url: 'https://example.com/a.png' }, { value: '图' });
  assert.equal(imgUrl.ok, true);
  let e = readEvents(file).at(-1);
  assert.equal(e.taint, 'untrusted');
  assert.deepEqual(e.taint_refs, ['c1:host-source']);
  const imgSpace = rec(file, 'read_image', { url: '  https://example.com/b.png  ' }, { value: '图' });
  assert.equal(imgSpace.ok, true);
  e = readEvents(file).at(-1);
  assert.equal(e.taint, 'untrusted');
  assert.deepEqual(e.taint_refs, ['c1:host-source']);
  const imgPath = rec(file, 'read_image', { path: 'a.png' }, { value: '图' });
  assert.equal(imgPath.ok, true);
  e = readEvents(file).at(-1);
  assert.equal(e.taint, null);
  assert.deepEqual(e.taint_refs, []);
  const imgFile = rec(file, 'read_image', { url: 'file:///a.png' }, { value: '图' });
  assert.equal(imgFile.ok, true);
  e = readEvents(file).at(-1);
  assert.equal(e.taint, null);
  for (const name of ['read', 'glob', 'grep']) {
    assert.equal(rec(file, name, { pattern: 'x' }, { value: '本地' }).ok, true);
    e = readEvents(file).at(-1);
    assert.equal(e.taint, null, name);
    assert.deepEqual(e.taint_refs, [], name);
  }
});

test('isError / 非名单（含 perch_*、pwsh）→ skipped 不写盘', (t) => {
  const dir = dirOf(t);
  const file = join(dir, 'ledger.jsonl');
  const deps = { file, toolUseId: 'c1' };
  const err = hostSeeRecord({ name: 'read', callId: 'c1', arguments: {} }, { isError: true, error: { message: 'x' } }, deps);
  assert.deepEqual(err, { ok: false, why: 'skipped', message: '这次调用没成，不记' });
  for (const name of ['perch_remember', 'perch_read', 'pwsh', 'subagent', 'write', 42, undefined]) {
    const r = hostSeeRecord({ name, callId: 'c2', arguments: {} }, { isError: false, value: 'x' }, deps);
    assert.deepEqual(r, { ok: false, why: 'skipped', message: '这次调用没成，不记' }, String(name));
  }
  assert.equal(count(file), 0);
  assert.equal(sees(file).length, 0);
});

test('截断：结果 3000 字 → body 恰 2000、truncated true；参数摘要截 200 不置 truncated', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  const long = rec(file, 'read', { path: 'a' }, { value: 'x'.repeat(3000) });
  assert.equal(long.ok, true);
  assert.equal(long.truncated, true);
  const e = readEvents(file).at(-1);
  assert.equal(e.body.length, HOST_SEE_MAX_CHARS);
  assert.ok(e.body.startsWith('[read] {"path":"a"}\n'));
  const args = { p: 'y'.repeat(500) };
  const r = rec(file, 'glob', args, { value: '短' });
  assert.equal(r.truncated, false);
  const e2 = readEvents(file).at(-1);
  const line1 = e2.body.split('\n')[0];
  assert.equal(line1, '[glob] ' + JSON.stringify(args).slice(0, 200));
  assert.ok(e2.body.endsWith('\n短'));
});

test('结果摘要优先级：value 字符串 > content 文本块拼接 > value 对象稳定 JSON > 空（仅前缀行）', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  rec(file, 'glob', { pattern: '*' }, { value: undefined, content: [{ type: 'text', text: '甲' }, { type: 'image' }, { type: 'text', text: '乙' }] });
  assert.equal(readEvents(file).at(-1).body, '[glob] {"pattern":"*"}\n甲\n乙');
  rec(file, 'grep', { pattern: 'x' }, { value: { b: 2, a: 1 } });
  assert.equal(readEvents(file).at(-1).body, '[grep] {"pattern":"x"}\n{"a":1,"b":2}');
  rec(file, 'read', { path: 'a' }, { value: { a: 1 }, content: [{ type: 'text', text: '文本优先' }, { type: 'text', text: '继续' }] });
  assert.equal(readEvents(file).at(-1).body, '[read] {"path":"a"}\n文本优先\n继续');
  rec(file, 'read', { path: 'a' }, { value: undefined });
  assert.equal(readEvents(file).at(-1).body, '[read] {"path":"a"}\n');
  rec(file, 'read', 'not-object', { value: 'v' });
  assert.equal(readEvents(file).at(-1).body, '[read] {}\nv');
});

test('坏 deps / 缺 deps / 坏账本 → internal 不写；args/result getter 抛 → bad-args；永不抛', (t) => {
  const dir = dirOf(t);
  const file = join(dir, 'ledger.jsonl');
  const exec = { name: 'read', callId: 'c1', arguments: { path: 'a.txt' } };
  const res = result();
  const IT = { ok: false, why: 'internal' };
  const BA = { ok: false, why: 'bad-args', message: '这次调用读不出来' };
  for (const deps of [undefined, null, 'x', {}, { file: '', toolUseId: 'c1' }, { file, toolUseId: '' }, { file, toolUseId: 7 }]) {
    const r = hostSeeRecord(exec, res, deps);
    assert.equal(r.ok, false);
    assert.equal(r.why, IT.why, JSON.stringify(deps));
    assert.equal(typeof r.message, 'string');
  }
  const thrownDeps = { file, toolUseId: 'c1', get now() { throw new Error('boom'); } };
  assert.equal(hostSeeRecord(exec, res, thrownDeps).why, 'internal');
  const thrownFileDeps = { toolUseId: 'c1', get file() { throw new Error('boom'); } };
  assert.equal(hostSeeRecord(exec, res, thrownFileDeps).why, 'internal');
  assert.equal(count(file), 0);

  const badExec = { name: 'read', callId: 'c1', get arguments() { throw new Error('boom'); } };
  assert.deepEqual(hostSeeRecord(badExec, res, { file, toolUseId: 'c1' }), BA);
  const badVal = { get value() { throw new Error('boom'); } };
  assert.deepEqual(hostSeeRecord(exec, badVal, { file, toolUseId: 'c1' }), BA);
  const badUrl = { name: 'read_image', callId: 'c1', arguments: { get url() { throw new Error('boom'); } } };
  assert.deepEqual(hostSeeRecord(badUrl, res, { file, toolUseId: 'c1' }), BA);
  const badIsErr = { get isError() { throw new Error('boom'); } };
  assert.deepEqual(hostSeeRecord(exec, badIsErr, { file, toolUseId: 'c1' }), BA);
  for (const x of [null, undefined]) {
    const r = hostSeeRecord(x, res, { file, toolUseId: 'c1' });
    assert.equal(r.ok, false); assert.equal(r.why, 'skipped');
  }
  assert.equal(count(file), 0);

  const badLedger = join(dir, 'no', 'such', 'ledger.jsonl');
  let r;
  assert.doesNotThrow(() => { r = hostSeeRecord({ ...exec, arguments: { path: 'b' } }, res, { file: badLedger, toolUseId: 'c1' }); });
  assert.equal(r.ok, false);
  assert.equal(r.why, 'internal');
  assert.equal(typeof r.message, 'string');
});

test('嵌套 getter 读异常 → bad-args 不写账；循环引用降级为空摘要仍写 see', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  const deps = { file, toolUseId: 'c1' };
  const maybe = (over) => ({ isError: false, value: 'x', ...over });
  const boom = (k) => ({ get [k]() { throw new Error('boom'); } });
  const cases = [
    [{ name: 'read', arguments: {} }, maybe({ value: boom('text') })],
    [{ name: 'glob', arguments: {} }, maybe({ value: undefined, content: [boom('type')] })],
    [{ name: 'read', arguments: boom('nested') }, maybe({})],
    [{ name: 'read', arguments: {} }, maybe({ value: [boom('a')] })],
  ];
  for (const [exec, res] of cases) assert.deepEqual(hostSeeRecord(exec, res, deps), { ok: false, why: 'bad-args', message: '这次调用读不出来' });
  assert.equal(existsSync(file), false);
  assert.equal(count(file), 0);
  const cyc = {}; cyc.self = cyc;
  assert.equal(hostSeeRecord({ name: 'read', arguments: {} }, { isError: false, value: cyc }, deps).ok, true);
  assert.equal(readEvents(file).at(-1).body, '[read] {}\n');
});

test('deps.recallTaintRefs 透传不抛、事件照常写；参数摘要键序稳定', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  assert.equal(rec(file, 'read', { path: 'a' }, { value: 'v' }, { recallTaintRefs: ['ev-x'] }).ok, true);
  assert.equal(readEvents(file).at(-1).body, '[read] {"path":"a"}\nv');
  assert.equal(rec(file, 'glob', { z: 1, a: 2 }, { value: 'w' }).ok, true);
  assert.equal(readEvents(file).at(-1).body, '[glob] {"a":2,"z":1}\nw');
});

function makeCtx(opts = {}) {
  const seen = { routes: [], registered: [], guards: [], restricts: [], order: [], disposers: [], disposed: 0, listeners: {}, onOff: 0 };
  const off = () => { seen.disposed += 1; };
  const offOn = () => { seen.onOff += 1; };
  const tools = opts.noTools ? undefined : {
    register(tool) { seen.registered.push(tool); seen.order.push('register'); return off; },
    guard(fn) { seen.guards.push(fn); seen.order.push('guard'); return off; },
    restrict() { seen.order.push('restrict'); return off; },
  };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools,
    effect(fn) { const d = fn(); seen.disposers.push(d); return d; },
  };
  if (!opts.noOn) ctx.on = (name, fn) => { seen.listeners[name] = fn; return offOn; };
  return { ctx, seen };
}

test('plugin 接线：tools/result 监听器存在，read 成功入账，perch_read/isError/缺 callId 不写，disposer 清理', async (t) => {
  const root = dirOf(t), file = join(root, 'ledger.jsonl');
  await createRoomStore({ root }).bind('perch-main', 'her-session-1', 1);
  const { ctx, seen } = makeCtx();
  apply(ctx, { ledgerFile: file });
  assert.equal(typeof seen.listeners['tools/result'], 'function');
  assert.equal(seen.registered.length, 11);
  assert.equal(seen.routes.length, 44);
  // 2026-12-18 真机 bug：restrict 是 scope 级掩码会污染宿主 → 不再调用
  assert.equal(seen.order.includes('restrict'), false);
  assert.ok(seen.order.includes('guard'));
  const fire = seen.listeners['tools/result'];
  const her = (exec) => ({ ...exec, agent: { id: 'her-session-1' } });
  fire({ name: 'read', callId: 'c0', arguments: { path: 'no-session' } }, result({ value: '无会话不记' }));
  fire({ name: 'read', callId: 'c0b', arguments: {}, agent: { id: 'other' } }, result({ value: '别会话不记' }));
  assert.equal(sees(file).length, 0, '缺会话 id 或非她的会话 fail-closed');
  fire(her({ name: 'read', callId: 'c1', arguments: { path: 'a.txt' } }), result({ value: '内容' }));
  let all = sees(file);
  assert.equal(all.length, 1);
  assert.equal(all[0].body, '[read] {"path":"a.txt"}\n内容');
  assert.equal(all[0].source.kind, 'world');
  fire(her({ name: 'perch_read', callId: 'c2', arguments: {} }), result({ value: '不记' }));
  fire(her({ name: 'read', callId: 'c3', arguments: {} }), { isError: true, error: { message: 'x' } });
  fire(her({ name: 'read', callId: '', arguments: {} }), result({ value: '不记' }));
  fire({ name: 'read', arguments: {}, agent: { id: 'her-session-1' }, get callId() { throw new Error('boom'); } }, result({ value: '不记' }));
  assert.equal(sees(file).length, 1);
  fire(her({ name: 'web_search', callId: 'c4', arguments: { q: 'x' } }), result({ value: '外' }));
  all = sees(file);
  assert.equal(all.length, 2);
  assert.equal(all[1].taint, 'untrusted');
  assert.deepEqual(all[1].taint_refs, ['c4:host-source']);
  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.onOff, 4, 'tools/result + session/event + agent/created + agent/pre-step');
  assert.equal(seen.disposed, 44 + 1 + 11);
});

test('plugin：ctx.on 缺失不抛、工具仍注册 11；ctx.tools 缺失 → 无监听器不抛', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  const a = makeCtx({ noOn: true });
  assert.doesNotThrow(() => apply(a.ctx, { ledgerFile: file }));
  assert.equal(a.seen.registered.length, 11);
  assert.equal(a.seen.routes.length, 44);
  assert.equal(a.seen.disposed, 0);
  for (const d of a.seen.disposers) if (typeof d === 'function') d();
  assert.equal(a.seen.disposed, 44 + 11 + 1);
  const b = makeCtx({ noTools: true });
  assert.doesNotThrow(() => apply(b.ctx, { ledgerFile: file }));
  assert.equal(b.seen.listeners['tools/result'], undefined);
  assert.equal(b.seen.routes.length, 44);
  assert.equal(b.seen.registered.length, 0);
});

test('静态：HOST_PERCEIVE_TOOLS 冻结 6 项不含 perch_*；plugin/hostsee 无 lib 引用', () => {
  assert.ok(Object.isFrozen(HOST_PERCEIVE_TOOLS));
  assert.equal(HOST_PERCEIVE_TOOLS.length, 6);
  assert.deepEqual([...HOST_PERCEIVE_TOOLS], ['read', 'glob', 'grep', 'web_search', 'web_fetch', 'read_image']);
  assert.ok(HOST_PERCEIVE_TOOLS.every((n) => !n.startsWith('perch_')));
  assert.equal(HOST_SEE_MAX_CHARS, 2000);
  const plugin = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  const hostsee = readFileSync(new URL('../../src/hostsee.js', import.meta.url), 'utf8');
  for (const src of [plugin, hostsee]) assert.ok(!/from\s+['"][^'"]*lib\//.test(src));
  assert.ok(plugin.includes("ctx.on('tools/result'"));
  assert.ok(plugin.includes('hostSeeRecord'));
  assert.ok(hostsee.includes('capture.js'));
});


test('G15：hostSeeRecord 接受注入受众，坏受众回落 owner', (t) => {
  const file = join(dirOf(t), 'ledger.jsonl');
  let r = rec(file, 'read', { path: 'a.txt' }, { value: '群内容' }, { audience: { kind: 'group', id: ' g1 ' } });
  assert.equal(r.ok, true);
  assert.deepEqual(sees(file).at(-1).audience, { kind: 'group', id: 'g1' });
  const file2 = join(dirOf(t), 'ledger2.jsonl');
  r = rec(file2, 'read', { path: 'a.txt' }, { value: '私聊内容' }, { audience: { kind: 'person', id: 'p1' } });
  assert.equal(r.ok, true);
  assert.deepEqual(sees(file2).at(-1).audience, { kind: 'person', id: 'p1' });
  const file3 = join(dirOf(t), 'ledger3.jsonl');
  r = rec(file3, 'read', { path: 'a.txt' }, { value: '坏受众' }, { audience: { kind: 'group', id: '' } });
  assert.equal(r.ok, true);
  assert.deepEqual(sees(file3).at(-1).audience, { kind: 'owner', id: null });
});

test('G15：plugin tools/result 写 host-see 时沿用当前群受众', async (t) => {
  const root = dirOf(t), file = join(root, 'ledger.jsonl');
  await createRoomStore({ root }).bind('perch-main', 'her-session-1', 1);
  const { ctx, seen } = makeCtx();
  apply(ctx, { ledgerFile: file, activeConversation: { audience: { kind: 'group', id: 'g1' } } });
  const fire = seen.listeners['tools/result'];
  fire({ name: 'read', callId: 'g1', arguments: { path: 'a.txt' }, agent: { id: 'her-session-1' } }, { isError: false, value: '群里的文件' });
  const all = sees(file);
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].audience, { kind: 'group', id: 'g1' });
  for (const d of seen.disposers) if (typeof d === 'function') d();
});
