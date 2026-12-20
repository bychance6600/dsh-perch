import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
import { REQUIRED_HOST_APIS, checkHostCompatibility, hostCompatReport } from '../../src/hostcompat.js';

// core-214：engines.dsh 放宽 + about 版本取包版本 + 运行时能力自检（host-compat 横幅）。
const ROOT = new URL('../../', import.meta.url);
const pkg = JSON.parse(readFileSync(new URL('package.json', ROOT), 'utf8'));
const client = readFileSync(new URL('plugin/client.js', ROOT), 'utf8');
const indexSrc = readFileSync(new URL('plugin/index.js', ROOT), 'utf8');
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
function host(config = {}, ctxOk = null) {
  const seen = { routes: [], disposers: [] };
  const ctx = ctxOk || { webServer: { register(r) { seen.routes.push(r); return () => {}; } }, effect(fn) { const d = fn(); seen.disposers.push(d); return d; } };
  apply(ctx, config);
  return { routes: Object.fromEntries(seen.routes.map((r) => [r.path, r])), seen };
}
async function call(route, method, url, peer) {
  const res = freshRes();
  await route.handler({ method, url }, res, peer);
  return { s: res.statusCode, h: res.headers, j: res.body ? JSON.parse(res.body) : null };
}
const healthy = () => ({ webServer: { register() {} }, effect(fn) { return fn(); }, tools: { register() {}, guard() {}, restrict() {} }, on() {} });

test('域1：engines.dsh 放宽无上限；about/diag version 缺省取包版本，config 非空覆盖，读失败留空串', async () => {
  assert.equal(pkg.engines.dsh, '>=0.2.0-rc.1');
  assert.equal(pkg.dsh.compatibility.dsh, '>=0.2.0-rc.1');
  assert.ok(!JSON.stringify([pkg.engines.dsh, pkg.dsh.compatibility.dsh]).includes('<0.3.0'));
  assert.match(indexSrc, /let PLUGIN_VERSION = '';\s*try \{/);
  const h = host({});
  const ab = await call(h.routes['/perch/api/about'], 'GET', '/perch/api/about');
  assert.equal(ab.s, 200); assert.equal(ab.j.info.version, pkg.version);
  assert.ok(ab.j.info.versionLabel.includes(pkg.version));
  const ov = host({ version: '9.9.9' });
  const ab2 = await call(ov.routes['/perch/api/about'], 'GET', '/perch/api/about');
  assert.equal(ab2.j.info.version, '9.9.9'); assert.equal(ab2.j.info.versionLabel, '版本 9.9.9');
  const dg = await call(h.routes['/perch/api/diagnostic-preview'], 'GET', '/perch/api/diagnostic-preview');
  assert.equal(dg.j.ok, true); assert.equal(dg.j.preview.pack.version, pkg.version);
  const dg2 = await call(ov.routes['/perch/api/diagnostic-preview'], 'GET', '/perch/api/diagnostic-preview');
  assert.equal(dg2.j.preview.pack.version, '9.9.9');
});

test('域2：能力自检形状、critical 区分、坏 ctx 不抛', () => {
  assert.ok(Object.isFrozen(REQUIRED_HOST_APIS));
  const apis = REQUIRED_HOST_APIS.map((x) => x.api);
  for (const a of ['webServer.register', 'effect', 'tools.register', 'tools.guard', 'tools.restrict', 'on']) assert.ok(apis.includes(a), a);
  assert.ok(!apis.includes('tools.list')); // core-216：真实宿主工具只有 register/guard/restrict，无 list 仍 ok
  const yes = checkHostCompatibility(healthy());
  assert.deepEqual([yes.ok, yes.missing, yes.message, yes.criticalMissing], [true, [], '', false]);
  const nt = checkHostCompatibility({ webServer: { register() {} }, effect() {}, on() {} });
  assert.equal(nt.ok, false); assert.equal(nt.criticalMissing, false);
  assert.ok(nt.missing.some((m) => m.api === 'tools.register') && !nt.missing.some((m) => m.api === 'tools.list'));
  assert.ok(nt.message.startsWith('宿主版本不兼容/缺某能力：') && nt.message.includes('工具注册能力'));
  const noServer = { ...healthy() }; delete noServer.webServer;
  const ns = checkHostCompatibility(noServer);
  assert.equal(ns.ok, false); assert.equal(ns.criticalMissing, true);
  assert.ok(ns.message.includes('网页服务注册能力'));
  const bad = { get webServer() { throw new Error('boom'); }, get tools() { throw new Error('boom'); } };
  for (const ctx of [null, undefined, 42, 'x', bad]) assert.doesNotThrow(() => checkHostCompatibility(ctx));
  const b = checkHostCompatibility(bad);
  assert.equal(b.ok, false); assert.equal(b.missing.length, REQUIRED_HOST_APIS.length); assert.equal(b.criticalMissing, true);
  const rep = hostCompatReport(bad);
  assert.deepEqual(Object.keys(rep).sort(), ['compatible', 'message', 'missing', 'ok']);
  assert.equal(rep.compatible, false); assert.equal(rep.ok, false);
});

test('域2：apply 缺 webServer 警告不注册；缺 effect 照常 34 路由；GET host-compat 匿名只读/405', async () => {
  const warns = []; const orig = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
  try { assert.doesNotThrow(() => apply({})); assert.doesNotThrow(() => apply(null)); } finally { console.warn = orig; }
  assert.ok(warns.some((w) => w.includes('宿主版本不兼容/缺某能力')));
  const routes = []; const offs = [];
  assert.doesNotThrow(() => apply({ webServer: { register(r) { routes.push(r); return () => {}; } } }, {}));
  assert.equal(routes.length, 35);
  for (const f of offs) assert.doesNotThrow(() => f());
  const full = host({});
  assert.equal(full.seen.routes.length, 35);
  const r = full.routes['/perch/api/host-compat'];
  assert.ok(r && r.kind === 'exact' && typeof r.handler === 'function');
  const g = await call(r, 'GET', '/perch/api/host-compat');
  assert.equal(g.s, 200); assert.equal(g.h['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(g.j).sort(), ['compatible', 'message', 'missing', 'ok']);
  assert.deepEqual([g.j.ok, g.j.compatible], [false, false]);
  assert.ok(g.j.missing.length > 0 && !JSON.stringify(g.j).includes('ctx'));
  const badMethod = await call(r, 'POST', '/perch/api/host-compat');
  assert.equal(badMethod.s, 405); assert.equal(badMethod.h.allow, 'GET');
  const okSeen = { routes: [] }; const okCtx = healthy();
  okCtx.webServer = { register(x) { okSeen.routes.push(x); return () => {}; } };
  apply(okCtx, {});
  const rOk = okSeen.routes.find((x) => x.path === '/perch/api/host-compat');
  const go = await call(rOk, 'GET', '/perch/api/host-compat');
  assert.deepEqual([go.j.ok, go.j.compatible, go.j.missing, go.j.message], [true, true, [], '']);
});

/* client 迷你 hooks 运行时：只渲染 PerchApp 首页，验证横幅开关。 */
function boot(fetchImpl) {
  let captured = null, cur = null, main = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: fetchImpl, document: { head: { appendChild() {} }, createElement() { return { setAttribute() {}, textContent: '', remove() {} }; } } };
  vm.runInNewContext(client, sandbox);
  const states = new Map();
  const React = {
    useRef(init) { const st = cur, i = st.cursor++; return st.hooks[i] ??= { current: init }; },
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useEffect(fn) { const st = cur; st.pending.push({ i: st.cursor++, fn }); },
  };
  captured.factory(() => React).apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = c; return () => {}; } }, get() { return undefined; } });
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i]; if (!p) { st.prev[e.i] = { fn: e.fn }; e.fn(); } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => node({ type: main, props: { api: { fetchEntry: async () => ({ ok: true, mode: 'first', reason: 'no-binding' }) } } });
  return { render };
}
const findAlert = (el) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = findAlert(c); if (r) return r; } return null; } if (el.type === 'p' && el.props && el.props.role === 'alert') return el; return el.props ? findAlert(el.props.children) : null; };
const textOf = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(textOf).join('') : textOf(el.props && el.props.children);
const findCls = (el, cls) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = findCls(c, cls); if (r) return r; } return null; } if (el.props && el.props.className === cls) return el; return el.props ? findCls(el.props.children, cls) : null; };
const tick = () => new Promise((r) => setTimeout(r, 0));

test('域3 静态：client 调 host-compat；横幅根限定 + 600px；无 innerHTML/禁词/localStorage', () => {
  assert.ok(client.includes('/perch/api/host-compat'));
  assert.ok(client.includes('.perch-app .perch-host-warn{'));
  assert.ok(/@media \(max-width:600px\)\{[^}]*perch-host-warn/.test(client));
  assert.ok(client.includes("hostWarn?h('p',{role:'alert'},hostWarn)"), '首页分支保留 hostWarn alert');
  assert.ok(!/}[.]perch-host-warn/.test(client));
  for (const bad of ['innerHTML', 'dangerouslySetInnerHTML', 'localStorage', 'http://', 'https://', 'document.body', '他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场']) assert.ok(!client.includes(bad), bad);
});

test('域3 动态：compatible:false 顶部横幅（可读+标签）；true/抛错不显示', async () => {
  const mk = (resp) => boot(async (url) => {
    if (url === '/perch/api/entry') return { ok: true, status: 200, json: async () => ({ ok: true, mode: 'first', reason: 'no-binding' }) };
    if (typeof resp === 'function') return resp(url);
    return { ok: true, status: 200, json: async () => resp };
  });
  const warn = { ok: true, compatible: false, message: '宿主版本不兼容/缺某能力：工具注册能力', missing: [{ api: 'tools.register', label: '工具注册能力', critical: false }] };
  const b = mk(warn); let el = b.render(); await tick(); await tick(); el = b.render();
  const banner = findAlert(el);
  assert.ok(banner, 'compatible:false 有横幅'); assert.equal(banner.props.role, 'alert');
  const txt = textOf(banner);
  assert.ok(txt.includes('宿主版本不兼容/缺某能力') && txt.includes('工具注册能力'));
  assert.ok(!txt.includes('ctx') && !txt.includes('stack'));
  for (const resp of [{ ok: true, compatible: true, missing: [], message: '' }, () => { throw new Error('boom'); }]) {
    const x = mk(resp); let e = x.render(); await tick(); await tick(); e = x.render();
    assert.equal(findAlert(e), null);
  }
});
