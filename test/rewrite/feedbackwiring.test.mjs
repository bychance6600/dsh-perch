// 体检接线修复回归：表情库工具真读盘/默认能力键、表情导入大 body、诊断导出默认本地写盘。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, hostSend } from '../../plugin/index.js';
import { saveSticker, loadStickerLibrary } from '../../src/stickerstore.js';
import { createLogger } from '../../src/log.js';
import { readEvents } from '../../src/snapshot.js';

const tmp = (t) => { const d = mkdtempSync(join(tmpdir(), 'perch-fw-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
function makeCtx() {
  const seen = { routes: [], registered: [], disposers: [] };
  const off = () => {};
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return off; } },
    tools: { register(tool) { seen.registered.push(tool); return off; }, guard() { return off; } },
    effect(fn) { const d = fn(); seen.disposers.push(d); return d; },
    systemPrompt: { section() { return off; }, context() { return off; } },
  };
  return { ctx, seen };
}
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
async function call(route, method, url, body, peer = { authenticated: true, viewer: 'owner', instanceId: 'o1' }) {
  const res = freshRes();
  await route.handler({ method, url, body }, res, peer);
  return { s: res.statusCode, j: res.body ? JSON.parse(res.body) : null };
}

test('表情库接线：真实导入的表情经 perch_sticker 可用（默认 stickers 能力），使用后更新 lastUsedAt/usedCount', async (t) => {
  const root = tmp(t); mkdirSync(join(root, 'ledger'), { recursive: true });
  const saved = saveSticker({ root, input: { scope: 'public', mime: 'image/png', label: 'wave', caption: '挥挥手' }, bytes: Buffer.from('synthetic-sticker-bytes'), now: Date.now() });
  assert.equal(saved.ok, true); assert.equal(saved.status, 'added');
  const { ctx, seen } = makeCtx(); const sends = [];
  apply(ctx, {
    settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), indexFile: join(root, 'idem.jsonl'), workspaceRoot: root,
    instanceId: 'i1', activeConversation: { audience: { kind: 'owner', id: null } }, budgetOk: true,
    send: async (p) => { sends.push(p); return { ok: true, confirmed: true }; },
  });
  const tool = seen.registered.find((x) => x.name === 'perch_sticker');
  assert.ok(tool);
  const r = await tool.execute({ name: 'wave' }, { callId: 'st1' });
  assert.deepEqual(r, { ok: true, degraded: 'image', stickerId: saved.sticker.id, outcome: 'delivered' });
  assert.equal(sends.length, 1, '表情真正外发'); assert.deepEqual(sends[0].audience, { kind: 'owner', id: null });
  assert.equal(sends[0].text, '[图片]' + saved.sticker.relPath, 'QQ 走 image 降级，hostSend 解析成图片段');
  const events = readEvents(join(root, 'ledger', 'events.jsonl'));
  assert.deepEqual(events.map((e) => e.type), ['speech-intent', 'delivery-attempt', 'delivery-result']);
  assert.ok(events[0].tags.includes('sticker')); assert.equal(events[0].body, saved.sticker.relPath);
  assert.equal(events[2].body, 'outcome:delivered');
  // hostSend 把纯图片标记（无正文）解析成 OneBot image 段，真正可经 QQ 发出。
  const envs = [];
  const qqState = { accountId: '999', client: { sendEnvelope: async (env) => { envs.push(env); return { ok: true, result: { status: 'sent', messageId: 'm1' } }; } } };
  const hs = await hostSend(qqState, { settingsRoot: root, ownerId: '900000001' }, { audience: { kind: 'owner', id: null }, text: sends[0].text });
  assert.deepEqual(hs, { status: 'sent', messageId: 'm1' });
  assert.deepEqual(envs[0].segments.map((x) => x.type), ['image']);
  assert.equal(envs[0].segments[0].data.file.startsWith('base64://'), true);
  const after = loadStickerLibrary({ root });
  assert.equal(after.length, 1); assert.equal(after[0].usedCount, 1); assert.equal(typeof after[0].lastUsedAt, 'number');
  // 未注入 library 但能力显式关闭 stickers → 不能用
  const { ctx: ctx2, seen: seen2 } = makeCtx();
  apply(ctx2, { settingsRoot: root, ledgerFile: join(root, 'ledger2.jsonl'), workspaceRoot: root, instanceId: 'i2', capabilities: { web: true, files: true, stickers: false }, activeConversation: { audience: { kind: 'owner', id: null } }, budgetOk: true });
  const off = await seen2.registered.find((x) => x.name === 'perch_sticker').execute({ name: 'wave' }, { callId: 'st2' });
  assert.equal(off.ok, false); assert.equal(off.why, 'sticker-unsupported');
});

test('perch_sticker remove=true：真删索引条目与图片文件，不发送也不写账', async (t) => {
  const root = tmp(t); mkdirSync(join(root, 'ledger'), { recursive: true });
  const saved = saveSticker({ root, input: { scope: 'public', mime: 'image/png', label: 'wave' }, bytes: Buffer.from('sticker-to-remove'), now: Date.now() });
  assert.equal(saved.ok, true);
  const abs = join(root, saved.sticker.relPath); assert.equal(existsSync(abs), true);
  const { ctx, seen } = makeCtx(); const sends = [];
  apply(ctx, { settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'i-rm', send: async (p) => { sends.push(p); return { ok: true, confirmed: true }; } });
  const tool = seen.registered.find((x) => x.name === 'perch_sticker');
  assert.ok(tool);
  assert.deepEqual(await tool.execute({ name: 'wave', remove: true }, { callId: 'rm1' }), { ok: true, removed: true, stickerId: saved.sticker.id });
  assert.equal(loadStickerLibrary({ root }).length, 0);
  assert.equal(existsSync(abs), false);
  assert.equal(sends.length, 0);
  assert.deepEqual(await tool.execute({ name: 'wave', remove: true }, { callId: 'rm2' }), { ok: false, why: 'unknown-sticker', message: '没有这个表情' });
});

test('表情导入路由：>64KB 的 base64 JSON 可导入（单路由放宽），非法仍按原规则拒', async (t) => {
  const root = tmp(t);
  const { ctx, seen } = makeCtx();
  apply(ctx, { settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'i1' });
  const route = seen.routes.find((r) => r.path === '/perch/api/stickers/import');
  assert.ok(route);
  const bytes = Buffer.alloc(70 * 1024, 7); // base64 约 93KB，超过旧 64KB 上限、小于 5MB
  const big = { scope: 'group:800000001', mime: 'image/png', label: 'big', bytesBase64: bytes.toString('base64') };
  const ok = await call(route, 'POST', '/perch/api/stickers/import', big);
  assert.equal(ok.s, 200); assert.equal(ok.j.ok, true); assert.equal(ok.j.status, 'added');
  const lib = loadStickerLibrary({ root });
  assert.equal(lib.length, 1); assert.equal(lib[0].label, 'big');
  const bad = await call(route, 'POST', '/perch/api/stickers/import', { ...big, scope: 'nonsense' });
  assert.equal(bad.s, 400); assert.equal(bad.j.why, 'bad-input');
  const tooBig = await call(route, 'POST', '/perch/api/stickers/import', { ...big, bytesBase64: 'A'.repeat(8 * 1024 * 1024) });
  assert.equal(tooBig.s, 413); assert.equal(tooBig.j.reason, 'too-large');
});

test('诊断导出默认写盘：无注入 writeDiagnostic 时写到 <root>/diagnostics 且脱敏；无 root 仍报 io', async (t) => {
  const root = tmp(t);
  const diag = { version: '1.2.3', os: 'win32', arch: 'x64', node: 'v24', errorCodes: ['E1'], logLines: ['token=DIAG_SECRET_VALUE', 'ok'], generatedAt: '2026-12-22T00:00:00.000Z' };
  const { ctx, seen } = makeCtx();
  apply(ctx, { settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'i1', diagnosticInput: diag });
  const route = seen.routes.find((r) => r.path === '/perch/api/diagnostic-export');
  assert.ok(route);
  const no = await call(route, 'POST', '/perch/api/diagnostic-export', { confirm: false });
  assert.equal(no.s, 400); assert.equal(no.j.reason, 'not-confirmed');
  const yes = await call(route, 'POST', '/perch/api/diagnostic-export', { confirm: true });
  assert.equal(yes.s, 200); assert.equal(yes.j.ok, true); assert.equal(yes.j.saved, true); assert.ok(yes.j.sizeBytes > 0);
  const dir = join(root, 'diagnostics');
  assert.equal(existsSync(dir), true);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 1);
  const content = readFileSync(join(dir, files[0]), 'utf8');
  assert.equal(content.includes('DIAG_SECRET_VALUE'), false, '默认写盘内容脱敏');
  assert.equal(JSON.parse(content).version, '1.2.3');

  const { ctx: ctx2, seen: seen2 } = makeCtx();
  apply(ctx2, { diagnosticInput: diag });
  const noRoot = await call(seen2.routes.find((r) => r.path === '/perch/api/diagnostic-export'), 'POST', '/perch/api/diagnostic-export', { confirm: true });
  assert.equal(noRoot.s, 500);
});

test('工具守卫：已收起的 schedule_* 即使 capabilities.schedule=true 也不放行；正常宿主工具按能力放行；perch_watch 在 web 关闭时运行时拒', async (t) => {
  const root = tmp(t); mkdirSync(join(root, 'rooms'), { recursive: true });
  const HER = 'her-fw-guard';
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows: [{ scope: 'perch-main', sessionId: HER, state: 'active', epoch: 1, updatedAt: new Date().toISOString() }] }));
  const mountGuard = (caps) => {
    const seen = { guard: null, tools: [] };
    const off = () => {};
    const ctx = { webServer: { register() { return off; } }, tools: { register(tool) { seen.tools.push(tool); return off; }, guard(fn) { seen.guard = fn; return off; }, restrict() { return off; } }, effect(fn) { return fn(); }, systemPrompt: { section() { return off; }, context() { return off; } } };
    apply(ctx, { settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'ig', capabilities: caps, ownerId: '1001' });
    return seen;
  };
  const on = mountGuard({ web: true, files: true, stickers: true, schedule: true });
  assert.equal(on.guard({ name: 'read', agent: { id: HER } }), undefined);
  assert.equal(on.guard({ name: 'schedule_list', agent: { id: HER } })?.reason, '这个工具现在不能用');
  assert.equal(on.guard({ name: 'schedule_create', agent: { id: HER } })?.reason, '这个工具现在不能用');
  const off = mountGuard({ web: false, files: true, stickers: true });
  assert.equal(off.guard({ name: 'read', agent: { id: HER } }), undefined);
  assert.equal(off.guard({ name: 'web_search', agent: { id: HER } })?.reason, '这个工具现在不能用');
  const watch = off.tools.find((x) => x.name === 'perch_watch');
  assert.ok(watch);
  const r = await watch.execute({ url: 'https://www.bilibili.com/video/BV1xx411c7mD' }, { callId: 'gw1', agent: { id: HER } });
  assert.equal(r.ok, false); assert.equal(r.why, 'capability-off');
});


test('诊断默认取本地日志尾部：预览和确认导出只带白名单技术事件', async (t) => {
  const root = tmp(t), { ctx, seen } = makeCtx();
  t.after(() => { for (const d of seen.disposers) if (typeof d === 'function') d(); });
  apply(ctx, { settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), workspaceRoot: root, instanceId: 'fixture' });
  const file = join(root, 'logs', 'perch.log'), ts = '2026-12-22T10:10:10.000Z';
  const row = (event, extra = {}) => JSON.stringify({ ts, level: 'warn', component: 'governance', event, ...extra });
  writeFileSync(`${file}.1`, [row('start.unclean', { code: 'E_CRASH', msg: 'FIXTURE_CHAT_TEXT', ctx: { note: 'FIXTURE_PRIVATE_CONTEXT' } }), ''].join('\n'));
  // 超出窗口的旧行、畸形行、未知事件、尾端未完整提交的行都不能进入结果。
  writeFileSync(file, [row('start.assets'), 'x'.repeat(33 * 1024), 'bad json', row('fixture.unknown'), ''].join('\n'));
  const log = createLogger({ root, component: 'governance', now: () => new Date(ts) });
  log.warn('start.ledger-anchor', { code: 'E_IO', msg: 'FIXTURE_ABSOLUTE_PATH C:\\sample\\file', ctx: { title: 'FIXTURE_PRIVATE_CONTEXT' } });
  const { appendFileSync } = await import('node:fs');
  appendFileSync(file, row('start.ready'));
  const preview = seen.routes.find((r) => r.path === '/perch/api/diagnostic-preview');
  const get = await call(preview, 'GET', preview.path);
  assert.equal(get.s, 200);
  const pack = get.j.preview.pack;
  assert.deepEqual(pack.logLines, [`${ts} warn governance start.unclean E_CRASH`, `${ts} warn governance start.ledger-anchor E_IO`]);
  assert.deepEqual(pack.errorCodes, ['E_CRASH', 'E_IO']);
  assert.doesNotMatch(JSON.stringify(get.j), /FIXTURE_|fixture\.unknown|start\.ready|start\.assets/);
  const route = seen.routes.find((r) => r.path === '/perch/api/diagnostic-export');
  assert.equal((await call(route, 'POST', route.path, { confirm: false })).s, 400);
  assert.equal(existsSync(join(root, 'diagnostics')), false);
  assert.equal((await call(route, 'POST', route.path, { confirm: true })).s, 200);
  const dir = join(root, 'diagnostics');
  const saved = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), 'utf8'));
  assert.deepEqual(saved.logLines, pack.logLines);
  assert.deepEqual(saved.errorCodes, pack.errorCodes);
  assert.doesNotMatch(JSON.stringify(saved), /FIXTURE_/);
});

test('旧版表情文件 + 空索引：真实挂载启动重建后 perch_sticker 走 image 降级发出', async (t) => {
  const root = tmp(t);
  mkdirSync(join(root, 'ledger'), { recursive: true });
  const d = new Date();
  const day = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  mkdirSync(join(root, 'media', 'stickers', day), { recursive: true });
  writeFileSync(join(root, 'media', 'stickers', 'index.json'), JSON.stringify({ version: 1, stickers: [] }));
  writeFileSync(join(root, 'media', 'stickers', day, '86bc088c5b44fcb7_qq.gif'), 'GIF89a');
  const { ctx, seen } = makeCtx(); const sends = [];
  apply(ctx, {
    settingsRoot: root, ledgerFile: join(root, 'ledger', 'events.jsonl'), indexFile: join(root, 'idem.jsonl'), workspaceRoot: root,
    instanceId: 'i-old', activeConversation: { audience: { kind: 'owner', id: null } }, budgetOk: true,
    send: async (p) => { sends.push(p); return { ok: true, confirmed: true }; },
  });
  const tool = seen.registered.find((x) => x.name === 'perch_sticker');
  const r = await tool.execute({}, { callId: 'old1' });
  assert.deepEqual(r, { ok: true, degraded: 'image', stickerId: 'st_86bc088c5b44fcb7', outcome: 'delivered' });
  assert.equal(sends.length, 1);
  assert.equal(sends[0].text, `[图片]media/stickers/${day}/86bc088c5b44fcb7_qq.gif`);
});
