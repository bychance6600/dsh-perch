import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { apply, inject } from '../../plugin/index.js';
import { PERCH_TOOLS, ALLOWED_HOST_TOOLS } from '../../src/toolsurface.js';
import { TOOL_DEFINITIONS } from '../../src/tooldefs.js';
import { readEvents } from '../../src/snapshot.js';

function makeCtx(opts = {}) {
  const seen = { routes: [], registered: [], guards: [], restricts: [], order: [], disposers: [], disposed: 0 };
  const off = () => { seen.disposed += 1; };
  const tools = opts.noTools ? undefined : {
    register(tool) { seen.registered.push(tool); seen.order.push('register'); return off; },
    guard(fn) { seen.guards.push(fn); seen.order.push('guard'); return off; },
    restrict(f) { seen.restricts.push(f); seen.order.push('restrict'); if (opts.restrictThrows) throw new Error('no inherited'); return off; },
  };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools,
    effect(fn) { const d = fn(); seen.disposers.push(d); return d; },
  };
  return { ctx, seen };
}

function cfgOf(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-uitools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    ledgerFile: join(dir, 'ledger.jsonl'), indexFile: join(dir, 'idem.jsonl'), workspaceRoot: dir, instanceId: 'i1',
    capabilities: { web: true, files: true, sticker: true }, budgetOk: true, stickerCatalog: ['a'],
    send: async () => ({ ok: true }), pull: async () => ({ ok: true, text: '外部' }),
    readFile: () => '文件', readBytes: () => Buffer.from('x'), hear: async () => ({ ok: true, text: '语音' }),
    ...extra,
  };
}

const toolNamed = (seen, name) => seen.registered.find((tool) => tool.name === name);

test('注册 11 个 perch_* 工具：名字、描述、schema、render', (t) => {
  assert.deepEqual(inject, ['webServer', 'tools', 'systemPrompt', 'workspaceRegistry', 'sessionController']); // core-223 身份文档走系统提示词段；core-229 bootstrap 等两服务就绪
  const { ctx, seen } = makeCtx();
  apply(ctx, cfgOf(t));
  assert.equal(seen.registered.length, 11);
  assert.deepEqual(seen.registered.map((x) => x.name), [...PERCH_TOOLS]);
  assert.deepEqual(TOOL_DEFINITIONS.map((x) => x.name), [...PERCH_TOOLS]);
  assert.ok(Object.isFrozen(TOOL_DEFINITIONS));
  assert.ok(Object.isFrozen(TOOL_DEFINITIONS[0].parameters.properties));
  for (const tool of seen.registered) {
    assert.ok(typeof tool.description === 'string' && tool.description.length > 0);
    assert.equal(tool.parameters.type, 'object');
    assert.equal(tool.parameters.additionalProperties, true);
    assert.equal(typeof tool.parameters.properties, 'object');
    assert.equal(tool.output.schema.type, 'object');
    assert.equal(tool.output.schema.additionalProperties, true);
    assert.equal(typeof tool.output.render, 'function');
    assert.equal(typeof tool.execute, 'function');
    assert.deepEqual(tool.output.render({}, { ok: true, x: 1 }), [{ type: 'text', text: JSON.stringify({ ok: true, x: 1 }) }]);
  }
  const def = Object.fromEntries(TOOL_DEFINITIONS.map((d) => [d.name, d.parameters.properties]));
  for (const [tool, keys] of [
    ['perch_remember', ['text', 'kind', 'refs', 'verdict', 'stance']], ['perch_recall', ['query', 'limit', 'kind', 'since', 'until', 'offset', 'category']],
    ['perch_diary', ['text', 'date']], ['perch_say', ['text', 'to', 'target']], ['perch_sticker', ['name', 'remove', 'collect', 'label']],
    ['perch_reflect', ['text', 'refs']], ['perch_replay', ['text', 'refs']], ['perch_read', ['source_type', 'url', 'path', 'text', 'limit']],
    ['perch_watch', ['url', 'frames', 'max_minutes', 'transcript_only']], ['perch_hear', ['path', 'url', 'max_minutes']],
    ['perch_look', ['source', 'what', 'query', 'id', 'limit']],
  ]) for (const k of keys) assert.ok(def[tool][k] !== undefined, `${tool}.${k}`);
});

test('perch_remember 说明引导她主动落账，不只在嘴上说记住了', () => {
  const def = TOOL_DEFINITIONS.find((d) => d.name === 'perch_remember');
  assert.ok(def.description.includes('当场用这个写下来'));
  assert.ok(def.description.includes('别只回一句记住了就过去'));
  assert.ok(def.description.includes('也主动记下来别等被问'));
  assert.ok(def.description.includes('action-observed'));
  assert.ok(def.description.includes('promise-fulfilled'));
  const kinds = def.parameters.properties.kind.enum;
  for (const k of ['action-observed', 'outcome-observed', 'revision', 'judgment-revised']) assert.ok(kinds.includes(k), `缺少 kind：${k}`);
});

test('guard 兜底（2026-12-18 真机 bug 后不再调 restrict）：白名单放行、其余拒、perch_* 只认她、disposer 清理', (t) => {
  const { ctx, seen } = makeCtx();
  const cfg = cfgOf(t, { binding: { sessionId: 'old-cfg-s', state: 'active', epoch: 1 } });
  const root = dirname(cfg.ledgerFile);
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows: [{ scope: 'perch-main', sessionId: 'her-s1', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }], inbox: {} }));
  apply(ctx, cfg);
  assert.equal(seen.order.filter((x) => x === 'guard').length, 1);
  // 真机 bug（DSH 0.3.0-rc.4）：tools.restrict 是 scope 级掩码，profile scope 调用会收窄宿主全部 agent → 不再调用
  assert.equal(seen.order.filter((x) => x === 'restrict').length, 0);
  const guard = seen.guards[0];
  // core-228：锚 = execution.agent?.id（rooms active 绑定）；别的会话与拿不到 id 一律放行
  const her = { agent: { id: 'her-s1' } };
  const other = { agent: { id: 'lead-s1' } };
  const noId = {};
  for (const name of ['pwsh', 'subagent', 'subagent_fork', 'run_code', 'workflow', 'send_message', 'list_agents', 'skill', 'plugin_manager', 'create_goal', 'job_list', 'ask_user_question', 'unknown_tool']) {
    const r = guard({ name, ...her });
    assert.ok(r === '这个工具现在不能用' || (r && r.reason), name);
    assert.equal(guard({ name, ...other }), undefined, name + ' other');
    assert.equal(guard({ name, ...noId }), undefined, name + ' noid');
  }
  assert.ok(guard({ name: 'unknown_tool', agent: { id: 'her-s1' }, cwd: 'D:\\perch' }), 'session id 是唯一锚，cwd 不参与判定');
  assert.equal(guard({ name: 'unknown_tool', agent: { id: 'lead-s1' }, cwd: join(root, 'home') }), undefined, '非她 id 即使 cwd 像家也放行');
  assert.equal(guard({ name: 'unknown_tool', agent: { id: 'old-cfg-s' } }), undefined, 'rooms 有 active 绑定时旧 config.binding 失效');
  // 无 id → 非她（fail-open）：cwd 再像家也不收窄
  assert.equal(guard({ name: 'unknown_tool', cwd: join(root, 'home') }), undefined);
  assert.equal(guard({ name: 'unknown_tool', cwd: join(root, 'rooms') }), undefined);
  assert.equal(guard({ name: 'read_image', ...her }), undefined);
  assert.equal(guard({ name: 'read', ...her }), undefined);
  assert.equal(guard({ name: 'web_search', ...her }), undefined);
  assert.equal(guard({ name: 'perch_remember', ...her }), undefined);
  assert.equal(guard({ name: 'perch_sticker', ...her }), undefined);
  // G01：11 个 perch_* 只属于她的绑定会话；非她与拿不到 session id 一律拒绝（fail-closed），不写她的账本。
  for (const name of PERCH_TOOLS) {
    assert.equal(guard({ name, ...her }), undefined, name + ' her');
    const o = guard({ name, ...other });
    assert.ok(o && o.reason, name + ' other must be denied');
    const n = guard({ name, ...noId });
    assert.ok(n && n.reason, name + ' noid must be denied');
  }
  assert.ok(guard({ name: 'perch_remember', agent: { id: 'old-cfg-s' } }), '旧 config.binding 不是她，拒绝');
  assert.equal(guard({ name: 42 }), undefined);
  assert.equal(guard(null), undefined);

  const bad = makeCtx({ restrictThrows: true });
  apply(bad.ctx, cfgOf(t));
  assert.equal(bad.seen.registered.length, 11);
  assert.equal(bad.seen.guards.length, 1);
  for (const d of bad.seen.disposers) if (typeof d === 'function') d();
  assert.equal(bad.seen.disposed, 56, 'R1 diaries + lifecycle + migrate 各多一条路由 disposer');

  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.disposed, 56);
});

test('execute 分派：记住/翻旧事/日记/反思/重演/留话/表情/读/看/听', async (t) => {
  const { ctx, seen } = makeCtx();
  let sends = 0;
  const cfg = cfgOf(t, { send: async () => { sends += 1; return { ok: true }; } });
  apply(ctx, cfg);
  const call = (name, args, callId) => toolNamed(seen, name).execute(args, { callId });
  const r = await call('perch_remember', { text: '想', kind: 'judgment' }, 'c1');
  assert.deepEqual(r, { ok: true, written: true, eventId: 'c1:result' });
  const judgmentId = r.eventId;
  const rec = await call('perch_recall', { query: '想' }, 'c2');
  assert.equal(rec.ok, true); assert.ok(rec.items.length > 0);
  const diary = await call('perch_diary', { text: '日记' }, 'c3');
  assert.equal(diary.ok, true); assert.equal(diary.written, true);
  const ref = await call('perch_reflect', { text: '想', refs: [judgmentId] }, 'c4');
  assert.equal(ref.ok, true);
  const rep = await call('perch_replay', { text: '又想起', refs: [judgmentId] }, 'c5');
  assert.equal(rep.ok, true); assert.equal(rep.written, true);
  const say = await call('perch_say', { text: '留话', to: 'owner' }, 'c6');
  assert.deepEqual(say, { ok: true, queued: true, intentId: 'c6:intent' });
  assert.equal(sends, 0);
  const st = await call('perch_sticker', { name: 'a' }, 'c7');
  assert.deepEqual({ ok: st.ok, why: st.why }, { ok: false, why: 'no-conversation' });
  const rd = await call('perch_read', { text: '看一眼' }, 'c8');
  assert.equal(rd.ok, true); assert.equal(rd.text, '看一眼'); assert.equal(rd.source_type, 'text');
  const url = await call('perch_read', { url: 'https://example.com/x' }, 'c9');
  assert.equal(url.ok, true); assert.equal(url.source_type, 'url');
  const evs = readEvents(cfg.ledgerFile);
  assert.equal(evs.filter((e) => e.type === 'see' && e.taint === 'untrusted').length, 1);
  const watch = await call('perch_watch', {}, 'c10');
  assert.equal(watch.ok, false); assert.equal(watch.why, 'bad-args');
  const hear = await call('perch_hear', { url: 'https://example.com/a.mp3' }, 'c11');
  assert.equal(hear.ok, true); assert.equal(hear.text, '语音');
});

test('能力关运行时拒、缺 callId 不落账本', async (t) => {
  const { ctx, seen } = makeCtx();
  const cfg = cfgOf(t, { capabilities: { web: false, files: false, sticker: false } });
  apply(ctx, cfg);
  const off = await toolNamed(seen, 'perch_read').execute({ url: 'https://example.com/x' }, { callId: 'w1' });
  assert.equal(off.ok, false); assert.equal(off.why, 'capability-off');
  const w = await toolNamed(seen, 'perch_watch').execute({ url: 'https://example.com/x' }, { callId: 'w2' });
  assert.equal(w.ok, false); assert.equal(w.why, 'capability-off');
  const before = readEvents(cfg.ledgerFile).length;
  for (const exec of [undefined, {}, { callId: '' }, { callId: 7 }]) {
    const r = await toolNamed(seen, 'perch_remember').execute({ text: '想', kind: 'judgment' }, exec);
    assert.equal(r.ok, false); assert.equal(r.why, 'internal');
  }
  assert.equal(readEvents(cfg.ledgerFile).length, before);
});

test('缺 send 时留话仍 queued，indexFile 缺省派生', async (t) => {
  const { ctx, seen } = makeCtx();
  apply(ctx, cfgOf(t, { send: undefined, indexFile: undefined }));
  const say = await toolNamed(seen, 'perch_say').execute({ text: '留话', to: 'owner' }, { callId: 's1' });
  assert.deepEqual(say, { ok: true, queued: true, intentId: 's1:intent' });
});

test('guard 安装失败即中止：apply 不抛、不 restrict、不注册，console.warn 可读', () => {
  const seen = { registered: 0, restricts: 0 };
  const ctx = {
    webServer: { register: () => () => {} },
    effect(fn) { return fn(); },
    tools: {
      guard() { throw new Error('guard installation failed'); },
      restrict() { seen.restricts += 1; return () => {}; },
      register() { seen.registered += 1; return () => {}; },
    },
  };
  const orig = console.warn, warns = []; console.warn = (...a) => { warns.push(a.join(' ')); };
  try { assert.doesNotThrow(() => apply(ctx, {})); } finally { console.warn = orig; }
  assert.equal(seen.registered, 0);
  assert.equal(seen.restricts, 0);
  assert.ok(warns.some((w) => w.includes('工具守卫装配失败，工具未注册')));
});

test('无 tools：apply 不抛、路由照常 34 条、清理不崩', (t) => {
  const { ctx, seen } = makeCtx({ noTools: true });
  assert.doesNotThrow(() => apply(ctx, cfgOf(t)));
  assert.equal(seen.routes.length, 44);
  assert.equal(seen.registered.length, 0);
  assert.equal(seen.guards.length, 0);
  assert.equal(seen.restricts.length, 0);
  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.disposed, 44);
});

test('静态：plugin 无 lib 引用、不另写名字数组', () => {
  const src = readFileSync(new URL('../../plugin/index.js', import.meta.url), 'utf8');
  assert.ok(!/from\s+['"][^'"]*lib\//.test(src));
  assert.ok(!/\[\s*['"]perch_/.test(src));
  assert.ok(src.includes('PERCH_TOOLS'));
  assert.ok(TOOL_DEFINITIONS.every((d) => PERCH_TOOLS.includes(d.name)));
});
