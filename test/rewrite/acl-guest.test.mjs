// A12 · ACL guest 观察（隐私优先）：guest 缺省 conversation 时不得读到 owner 事件。
// 走真实挂载入口 apply → tools.register('perch_recall'/'perch_remember').execute（假 ctx + 临时账本 + 合成事件）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../../plugin/index.js';
import { herSpeak } from '../../src/capture.js';
import { perchRecall, perchRemember } from '../../src/toolnotes.js';
import { toolAccessForConversation, toolScopesForConversation } from '../../src/hostaccess.js';

const FIXED = () => new Date('2026-12-20T10:00:00.000Z');
const off = () => {};
const OWNER = { kind: 'owner', id: null };
const PUBLIC = { kind: 'public', id: null };

function mount(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-acl-guest-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'events.jsonl');
  const ownerEv = herSpeak({ file, body: '湖边主人私密口令', id: 'ev-owner', audience: OWNER, now: FIXED });
  const pubEv = herSpeak({ file, body: '湖边公开口令', id: 'ev-public', audience: PUBLIC, now: FIXED });
  const registered = [];
  const ctx = {
    webServer: { register() { return off; } },
    tools: { register(tool) { registered.push(tool); return off; }, guard() { return off; }, restrict() { return off; } },
    effect(fn) { return fn(); },
  };
  const config = { ledgerFile: file, indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, ...extra };
  apply(ctx, config);
  const tool = (name) => {
    const def = registered.find((x) => x.name === name);
    assert.ok(def, `apply 应注册 ${name}`);
    return def;
  };
  const call = (name, args, callId = 'c-1') => tool(name).execute(args, { callId });
  return { dir, file, config, ownerEv, pubEv, call };
}

test('复现：guest + 缺省 conversation，真实 perch_recall 不得吐出 owner 事件，只回 public', async (t) => {
  const h = mount(t, { viewer: 'guest' });
  const r = await h.call('perch_recall', { query: '湖边口令', limit: 20 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), [h.pubEv.id], 'guest 缺省只应看到 public；owner 事件不可见');
  assert.ok(!JSON.stringify(r).includes('私密口令'), 'owner 正文不得出现在返回里');
});

test('复现：guest 显式 owner 对话同样不得越权读 owner 事件', async (t) => {
  const h = mount(t, { viewer: 'guest', conversation: { kind: 'owner' } });
  const r = await h.call('perch_recall', { query: '湖边口令', limit: 20 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), [h.pubEv.id]);
});

test('复现：guest 不能用 owner 事件当 refs 写判断（perch_remember 引用校验同走可见集）', async (t) => {
  const h = mount(t, { viewer: 'guest' });
  const r = await h.call('perch_remember', { text: '想', kind: 'judgment', refs: [h.ownerEv.id] });
  assert.equal(r.ok, false);
  assert.equal(r.why, 'bad-refs');
});

test('复现：toolnotes 的 allowedScopes 分支不得绕过 guest reader（纵深防御）', (t) => {
  const h = mount(t, { viewer: 'guest' });
  const r = perchRecall({ query: '湖边口令', limit: 20 }, {
    file: h.file, now: FIXED, reader: { viewer: 'guest', instanceId: 'i1' }, allowedScopes: ['public', 'owner'], toolUseId: 'c-2',
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), [h.pubEv.id]);
});

test('未认证 config（authenticated:false）回落 guest reader：缺省 conversation 同样只见 public', async (t) => {
  const h = mount(t, { authenticated: false });
  const r = await h.call('perch_recall', { query: '湖边口令', limit: 20 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.items.map((x) => x.id), [h.pubEv.id]);
});

test('owner 自己不受影响：缺省 conversation 仍可读 public+owner；guest 仍只见 public', async (t) => {
  const hOwner = mount(t, { viewer: 'owner' });
  const ro = await hOwner.call('perch_recall', { query: '湖边口令', limit: 20 });
  assert.equal(ro.ok, true);
  assert.deepEqual(new Set(ro.items.map((x) => x.id)), new Set([hOwner.ownerEv.id, hOwner.pubEv.id]));
  const hGuest = mount(t, { viewer: 'guest' });
  const rg = await hGuest.call('perch_recall', { query: '湖边口令', limit: 20 });
  assert.deepEqual(new Set(rg.items.map((x) => x.id)), new Set([hGuest.pubEv.id]));
});

test('hostaccess：toolScopesForConversation/toolAccessForConversation 按 viewer 收窄，owner 口径不变', () => {
  assert.deepEqual(toolScopesForConversation(undefined), ['public', 'owner'], '旧调用不传 viewer 保持原样');
  assert.deepEqual(toolScopesForConversation(undefined, 'owner'), ['public', 'owner']);
  assert.deepEqual(toolScopesForConversation({ kind: 'owner' }, 'guest'), ['public']);
  assert.deepEqual(toolScopesForConversation(undefined, 'guest'), ['public']);
  assert.deepEqual(toolScopesForConversation({ kind: 'person', id: 'p1' }, 'guest'), ['person:p1'], '非 owner 对话的既有白名单口径不变');
  assert.deepEqual(toolScopesForConversation({ kind: 'group', id: 'g1' }, 'guest'), ['group:g1']);
  const acc = toolAccessForConversation(undefined, { viewer: 'guest', instanceId: 'i1' });
  assert.equal(acc.ok, true);
  assert.deepEqual(acc.allowedScopes, ['public']);
  assert.equal(acc.reader.viewer, 'guest');
  const own = toolAccessForConversation(undefined, { viewer: 'owner', instanceId: 'i1' });
  assert.deepEqual(own.allowedScopes, ['public', 'owner']);
});
