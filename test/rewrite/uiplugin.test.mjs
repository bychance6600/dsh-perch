import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { apply, inject } from '../../plugin/index.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
/** rooms 唯一锚：在临时数据根写 rooms.json active 绑定（scope 'perch-main'）。 */
function roomsHost(t, rows = [{ scope: 'perch-main', sessionId: 's1', state: 'active', epoch: 1, updatedAt: new Date().toISOString() }]) {
  const dir = mkdtempSync(join(tmpdir(), 'perch-uipl-')), root = join(dir, '.dsh-perch');
  mkdirSync(join(root, 'rooms'), { recursive: true });
  writeFileSync(join(root, 'rooms', 'rooms.json'), JSON.stringify({ version: 1, rows, inbox: {} }));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return root;
}

function makeHost() {
  const seen = { routes: [], disposers: [] };
  const ctx = {
    webServer: { register(route) { seen.routes.push(route); return () => { seen.disposed = true; }; } },
    effect(fn, label) { const d = fn(); seen.disposers.push({ d, label }); return d; },
  };
  return { ctx, seen };
}

function ask(route, method) {
  const req = method === undefined ? { method: 'GET' } : method === null ? {} : { method };
  const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(chunk) { if (chunk !== undefined) this.body = String(chunk); } };
  route.handler(req, res);
  return res;
}

test('host: one exact route, default auth, first entry', () => {
  assert.ok(inject.includes('webServer'));
  const { ctx, seen } = makeHost();
  apply(ctx, {});
  const route = seen.routes[0];
  assert.equal(seen.routes.length, 44); assert.equal(route.kind, 'exact'); assert.equal(route.path, '/perch/api/entry');
  assert.notEqual(route.auth, 'anonymous'); assert.equal(typeof route.handler, 'function');
  assert.ok(seen.disposers.some((x) => x.label === 'perch: entry route')); // core-229 新增 bootstrap 重试 effect 在前，按 label 找
  const res = ask(route);
  assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(res.headers['cache-control'], 'no-store');
  const j = JSON.parse(res.body);
  assert.equal(j.ok, true); assert.equal(j.mode, 'first'); assert.equal(j.reason, 'no-binding'); assert.equal(j.show, true);
});

test('host: continue with rooms active binding（旧 config.binding 不生效）', (t) => {
  const { ctx, seen } = makeHost();
  apply(ctx, { root: roomsHost(t), binding: { sessionId: 'old', state: 'active', epoch: 1 } });
  const j = JSON.parse(ask(seen.routes[0]).body);
  assert.equal(j.ok, true); assert.equal(j.mode, 'continue'); assert.equal(j.target.sessionId, 's1'); assert.equal(j.target.scope, 'perch-main');
  // 无 rooms 绑定 + 旧 config.binding → 不回落，first
  const { ctx: ctxB, seen: seenB } = makeHost();
  apply(ctxB, { binding: { sessionId: 's1', state: 'active', epoch: 1 } });
  const jB = JSON.parse(ask(seenB.routes[0]).body);
  assert.equal(jB.mode, 'first'); assert.equal(jB.reason, 'no-binding');
});

test('host: stop reasons', (t) => {
  const cases = [
    [{ requestEpoch: 2 }, 'stale-epoch'],
    [{ hostSupportsOpenSession: false }, 'no-host-support'],
    [{ authorized: false }, 'forbidden'],
  ];
  for (const [extra, reason] of cases) {
    const { ctx, seen } = makeHost();
    apply(ctx, { root: roomsHost(t), ...extra });
    const j = JSON.parse(ask(seen.routes[0]).body);
    assert.equal(j.mode, 'stop', reason); assert.equal(j.reason, reason); assert.equal(j.target, null);
  }
});

test('host: non-GET is 405 with Allow GET', () => {
  const { ctx, seen } = makeHost();
  apply(ctx, {});
  for (const method of ['POST', 'PUT', null]) {
    const res = ask(seen.routes[0], method);
    assert.equal(res.statusCode, 405); assert.equal(res.headers.allow, 'GET');
  }
});

test('host: missing webServer, failing register and disposer never throw', () => {
  assert.doesNotThrow(() => apply({}));
  assert.doesNotThrow(() => apply({ webServer: { register() { throw new Error('denied'); } }, effect(fn) { fn(); } }));
  const { ctx, seen } = makeHost();
  apply(ctx, {});
  const entryEff = seen.disposers.find((x) => x.label === 'perch: entry route');
  assert.equal(typeof entryEff.d, 'function');
  assert.doesNotThrow(() => entryEff.d());
  assert.equal(seen.disposed, true);
});

test('host: handler errors become 500 without internals', () => {
  const reqBoom = { get method() { throw new Error('secret-boom'); } };
  const resBoom = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.body = String(b); } };
  const { ctx, seen } = makeHost();
  apply(ctx, {});
  assert.doesNotThrow(() => seen.routes[0].handler(reqBoom, resBoom));
  assert.equal(resBoom.statusCode, 500);
  assert.equal(resBoom.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(resBoom.headers['cache-control'], 'no-store');
  assert.equal(resBoom.body, '{"ok":false,"reason":"server-error"}');
  const { ctx: ctx2, seen: seen2 } = makeHost();
  apply(ctx2, { get authorized() { throw new Error('cfg-boom'); } });
  const r2 = ask(seen2.routes[0]);
  assert.equal(r2.statusCode, 500); assert.equal(JSON.parse(r2.body).reason, 'server-error');
});

function loadClient() {
  const code = read('../../plugin/client.js');
  let captured = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(code, sandbox);
  return { code, captured, sandbox };
}

test('client: loader, factory, slots registration and cleanup', () => {
  const { code, captured, sandbox } = loadClient();
  assert.equal(captured.id, 'dsh-perch'); assert.equal(typeof captured.factory, 'function');
  const fakeReact = {
    createElement(type, props, ...children) { const out = { ...(props || {}) }; if (children.length) out.children = children.length === 1 ? children[0] : children; return { type, props: out }; },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}]; },
    useEffect() {},
  };
  const mod = captured.factory((name) => (name === 'react' ? fakeReact : undefined));
  assert.ok(mod.inject.includes('slots')); assert.equal(typeof mod.apply, 'function');
  const appended = [], removed = [], registered = [], disposers = [], offCalls = [], opened = [];
  sandbox.document = {
    head: { appendChild(el) { appended.push(el); } },
    createElement(tag) { return { tag, attrs: {}, textContent: '', setAttribute(k, v) { this.attrs[k] = v; }, remove() { removed.push(this); } }; },
  };
  const ctx = {
    effect(fn, label) { const d = fn(); disposers.push({ d, label }); return d; },
    slots: { inject(name, cb) { return cb(); }, register(opts, comp) { registered.push({ opts, comp }); return () => { offCalls.push(opts.key || opts.id); }; } },
    get(name) { return name === 'uiWorkspace' ? { openSession(id) { opened.push(id); return true; } } : undefined; },
  };
  mod.apply(ctx);
  assert.equal(registered.length, 2);
  const main = registered.find((r) => r.opts.name === 'main');
  const icon = registered.find((r) => r.opts.name === 'sidebar.panellist');
  assert.equal(main.opts.key, 'dsh-perch'); assert.equal(typeof main.comp, 'function');
  assert.equal(icon.opts.id, 'dsh-perch'); assert.equal(icon.opts.label, 'perch'); assert.equal(icon.opts.order, 900); assert.equal(typeof icon.comp, 'function');
  const injected = main.opts.inject();
  assert.equal(typeof injected.api.fetchEntry, 'function'); assert.equal(typeof injected.api.openSession, 'function');
  assert.equal(injected.api.openSession('s1'), true); assert.ok(opened.includes('s1'));
  assert.equal(appended.length, 1); assert.equal(appended[0].attrs['data-perch-ui'], '');
  assert.ok(appended[0].textContent.includes('#081729')); assert.ok(appended[0].textContent.includes('perch-app'));
  for (const bad of ['http://', 'https://', 'document.body', 'localStorage']) assert.ok(!code.includes(bad), bad);
  const styleEff = disposers.find((x) => x.label === 'perch: ui style');
  const slotEff = disposers.find((x) => x.label === 'perch: slots');
  assert.equal(typeof slotEff.d, 'function');
  assert.doesNotThrow(() => slotEff.d()); assert.doesNotThrow(() => styleEff.d());
  assert.equal(offCalls.length, 2); assert.equal(removed.length, 1);
  const el = main.comp({ api: { fetchEntry: async () => ({ ok: true, mode: 'first' }), openSession: () => true } });
  assert.equal(typeof el.type, 'function'); assert.equal(el.type.name, 'PerchHome');
  assert.equal(el.props.busy, false); assert.equal(typeof el.props.setPage, 'function'); assert.equal(typeof el.props.onContinue, 'function');
  assert.equal(el.props.stopText['swap-incomplete'], '换个地方还没收拾好');
  assert.ok(appended[0].textContent.includes('.perch-app.ph-home{'), 'HOME_CSS 合入同一 style');
});

test('client: click re-queries entry and updates view to stop', async () => {
  const { captured, sandbox } = loadClient();
  let main, cur = null, calls = 0; const states = new Map();
  const seq = [
    { ok: true, mode: 'continue', target: { sessionId: 's1' } },
    { ok: true, mode: 'stop', reason: 'swap-incomplete', target: null },
  ];
  const fakeReact = {
    useRef(init) { const st = cur, i = st.cursor++; return st.hooks[i] ??= { current: init }; },
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  sandbox.document = { head: { appendChild() {} }, createElement() { return { setAttribute() {}, remove() {}, textContent: '' }; } };
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = { fetchEntry: async () => seq[calls++], openSession: () => true };
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => node({ type: main.c, props: { api } });
  const find = (el, pred) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = find(c, pred); if (r) return r; } return null; } if (pred(el)) return el; return el.props ? find(el.props.children, pred) : null; };
  const text = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  render(); await tick();
  const b = find(render(), (e) => e.type === 'button' && e.props.className === 'ph-action');
  assert.ok(b && text(b.props.children).startsWith('继续聊天'));
  await b.props.onClick();
  const after = render();
  assert.equal(find(after, (e) => e.type === 'button' && text(e.props.children).includes('继续聊天')), null);
  assert.ok(text(after).includes('现在没法继续，稍后再试'));
  assert.ok(!text(after).includes('换个地方还没收拾好'), 'error 优先于 stopText（home.js hint）');
  assert.equal(calls, 2);
});

test('client: degrades without fetch or workspace', async () => {
  const { captured, sandbox } = loadClient();
  const mod = captured.factory(() => ({ createElement: () => null, useState: (v) => [v, () => {}], useEffect() {} }));
  sandbox.document = { head: { appendChild() {} }, createElement() { return { setAttribute() {}, remove() {} }; } };
  const probe = [];
  mod.apply({
    effect(fn) { return fn(); },
    slots: { inject(name, cb) { cb(); return () => {}; }, register(opts) { if (opts.name === 'main') probe.push(opts); return () => {}; } },
    get() { throw new Error('no workspace'); },
  });
  const api = probe[0].inject().api;
  assert.equal((await api.fetchEntry()).ok, false);
  assert.equal(api.openSession('s1'), false);
});

test('static: palette, fonts, package fields', () => {
  const code = read('../../plugin/client.js');
  for (const c of ['#081729', '#071727', '#FFF3DC', '#C1D6E1', '#FFDA9E', '#BCE6DD']) assert.ok(code.includes(c), c);
  assert.ok(code.includes('"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif'));
  assert.ok(code.includes('"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif'));
  assert.ok(code.includes('letter-spacing:.045em')); assert.ok(code.includes('font-weight:500')); assert.ok(code.includes('line-height:1.78'));
  assert.ok(!code.includes('http://') && !code.includes('https://') && !code.includes('document.body'));
  assert.doesNotMatch(code, /}[.]perch-/, 'selector must be scoped under .perch-app');
  for (const s of ['.perch-app .perch-title{', '.perch-app .perch-date{', '.perch-app .perch-art{', '.perch-app .perch-art img{', '.perch-app .perch-art-lake{', '.perch-app .perch-art-window{', '.perch-app .perch-art-feather{', '.perch-app .perch-art-wordmark{', '.perch-app .perch-note{', '.perch-app .perch-error{', '.perch-app .perch-btn{', '.perch-app .perch-btn:disabled{']) assert.ok(code.includes(s), s);
  const pkg = JSON.parse(read('../../package.json'));
  assert.equal(pkg.main, 'plugin/index.js'); assert.equal(pkg.exports['.'], './plugin/index.js'); assert.equal(pkg.exports['./client'], './plugin/client.js');
  assert.equal(pkg.dsh.client.platform, 'web'); assert.equal(pkg.dsh.client.immediately, true);
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-workspace']);
  assert.deepEqual(pkg.dsh.marketplace, { profiles: ['desktop', 'web'], requiresBuildApproval: false, requiresRestart: true, manualSteps: false });
  assert.ok(pkg.files.includes('plugin')); assert.deepEqual(pkg.dependencies, {});
  assert.ok(read('../../cordis.patch.yml').includes('name: dsh-perch'));
});
