import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClass = (el, cls) => all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const btnIn = (el, cls, label) => btn(byClass(el, cls)[0], label);
const BASE = {
  '/perch/api/entry': { ok: true, mode: 'first', reason: 'no-binding' }, '/perch/api/host-compat': { ok: true, compatible: true, missing: [] },
  '/perch/api/today': { ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-16' }, items: [] },
  '/perch/api/overview': { ok: true, overview: { events: 0, byAction: {}, noAction: 0, firstTs: 'a', lastTs: 'b' } },
  '/perch/api/revisions': { ok: true, revisions: [] }, '/perch/api/memory-status': { ok: true, status: { cold: [], almostSolidified: [], contradictions: [] } },
  '/perch/api/catalog': { ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } },
  '/perch/api/graph': { ok: true, nodes: [], edges: [], stats: { totalNodes: 0, totalEdges: 0, byKind: {}, byEdgeKind: {} }, range: { date: '2026-12-16' }, truncated: false },
  '/perch/api/owner-notes': { ok: true, notes: [], read: [] },
  '/perch/api/settings': { ok: true, schema: { groups: [] }, settings: {}, hasAccessToken: false },
  '/perch/api/login/status': { ok: true, bilibili: {}, douyin: {} }, '/perch/api/qq-status': { ok: true, status: {} }, '/perch/api/assets-status': { ok: true, items: [] }, '/perch/api/stickers': { ok: true, items: [], rules: {} }, '/perch/api/health': { ok: true, items: [], checkedAt: 't' },
};
function mk() {
  return async (url) => { const p = new URL('http://x' + url).pathname; if (p === '/perch/api/bodies' || p === '/perch/api/sources') return J({ ok: true, items: [], missing: [] }); return BASE[p] ? J(BASE[p]) : J({ ok: false, reason: 'x' }, 404); };
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; },
    useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type);
      let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } return out; };
  const settle = async (n = 10) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：FirstShell/LateShell、单 style 注入、容器查询与根限定、星图分支保持原样', () => {
  for (const s of ['function FirstShell(props) {', 'function LateShell(props) {', 'const SHELL_CSS = `', 'const MAP_CSS = `', 'st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;', 'h(FirstShell, { page, setPage }', 'h(LateShell, { page, setPage }', "if (page === 'graph') return h(GraphView, { api, setPage, onBack: () => setPage('map'), onHome: () => setPage('home') });"]) assert.ok(client.includes(s), s);
  for (const s of ["page === 'maintenance'", "setPage('maintenance')", "if (page === 'maintenance') return h(LateShell, { page, setPage }, h(MaintenanceView, {}));"]) assert.ok(client.includes(s), s);
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1);
  const css = boot(mk()).css();
  for (const s of ['container:perchpage / inline-size', '@container perchpage (max-width:820px)', '@container perchpage (max-width:1000px)', '@container perchpage (max-width:700px)', '.perch-app.ph-first{', '.perch-app.ph-first .pf-nav{display:none}', '.perch-app.ph-first .pf-menu{display:inline-flex}', '.perch-app.ph-late{', '.perch-app.ph-late .pl-layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:64px;padding-top:40px}', '.perch-app.ph-late .pl-content{min-width:0;width:100%;max-width:1010px;padding-bottom:48px}', '.perch-app.ph-late .pl-nav button[aria-current=page]{', 'box-shadow:inset 2px 0 var(--lp-mint)', '.perch-app.ph-late .pl-nav button[aria-disabled=true]{opacity:.42;cursor:not-allowed}', '.perch-app.ph-late .pl-side-note{display:none}', '.perch-app.ph-late .pl-nav{display:flex;overflow-x:auto']) assert.ok(css.includes(s), s);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
});

test('FirstShell：字标/导航/active/路由，6 页单一 .perch-app 根且不嵌套，星图不包壳', async () => {
  const B = boot(mk()); let el = B.render(); await B.settle(); el = B.render();
  assert.equal(byClass(el, 'ph-home').length, 1); assert.equal(byClass(el, 'ph-first').length, 0, '首页不套首批壳'); assert.equal(byClass(el, 'perch-app')[0].props.className, 'perch-app ph-home');
  find(el, (e) => e.type === 'button' && e.props.className === 'ph-action').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const check = (active, title) => {
    const roots = byClass(el, 'perch-app'); assert.equal(roots.length, 1, '单一 perch-app 根'); assert.equal(roots[0].props.className, 'perch-app ph-first');
    assert.equal(byClass(el, 'perch-inner').length, 1); assert.equal(all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.includes('perch-app') && !e.props.className.includes('perch-app-')).length, 1);
    const logo = byClass(el, 'pf-logo')[0]; assert.equal(logo.type, 'img'); assert.equal(logo.props.src, '/perch/assets?name=wordmark.svg'); assert.equal(logo.props.alt, 'perch');
    const nav = byClass(el, 'pf-nav')[0]; assert.equal(nav.props['aria-label'], '页面'); const bs = all(nav, (e) => e.type === 'button');
    assert.deepEqual(bs.map((b) => text(b.props.children)), ['首页', '今天', '记忆图谱', '星图']);
    assert.deepEqual(bs.map((b) => b.props['aria-current'] || null), ['首页', '今天', '记忆图谱', '星图'].map((l) => l === active ? 'page' : null));
    assert.equal(text(find(el, (e) => e.type === 'h1')), title);
  };
  const nav = (label) => { btn(byClass(el, 'pf-nav')[0], label).props.onClick(); el = B.render(); };
  check('今天', '今天');
  nav('记忆图谱'); await B.settle(); el = B.render(); check('记忆图谱', '记忆图谱');
  for (const [cls, title] of [['perch-map-overview', '总览'], ['perch-map-relations', '关系'], ['perch-map-status', '记忆状态'], ['perch-map-entities', '实体']]) {
    const entry = btnIn(el, 'perch-inner', '进入星图'), row = byClass(el, cls)[0];
    assert.equal(row.type, 'button'); assert.ok(row.props.className.split(' ').includes('perch-entry') && row.props.className.split(' ').includes('pm-row'), cls);
    assert.ok(entry && entry.props.className.split(' ').includes('perch-map-graph'), '图谱入口保留进入星图胶囊');
    row.props.onClick(); el = B.render(); await B.settle(); el = B.render();
    check('记忆图谱', title);
    nav('记忆图谱'); await B.settle(); el = B.render();
  }
  nav('首页'); await B.settle(); el = B.render(); assert.equal(byClass(el, 'ph-home').length, 1); assert.equal(byClass(el, 'pf-head').length, 0, '首页走 PerchHome');
  find(el, (e) => e.type === 'button' && e.props.className === 'ph-action').props.onClick(); el = B.render(); await B.settle(); el = B.render(); check('今天', '今天');
  nav('星图'); await B.settle(); el = B.render();
  const g = byClass(el, 'perch-app'); assert.equal(g.length, 1); assert.equal(g[0].props.className, 'perch-app star-page', '星图走专用 star-page 外围壳'); assert.equal(byClass(el, 'perch-inner').length, 0); assert.equal(byClass(el, 'pf-head').length, 0, '星图不包首批壳');
  btnIn(el, 'star-nav', '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render(); check('记忆图谱', '记忆图谱');
  btnIn(el, 'perch-inner', '进入星图').props.onClick(); el = B.render(); await B.settle(); el = B.render(); assert.equal(byClass(el, 'perch-app')[0].props.className, 'perch-app star-page');
});

test('FirstShell 窄屏菜单：aria-expanded/pf-open 开合，点导航后收起并切页；容器查询隐藏宽屏导航', async () => {
  const B = boot(mk()); let el = B.render(); await B.settle(); el = B.render();
  find(el, (e) => e.type === 'button' && e.props.className === 'ph-action').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const menu = () => byClass(el, 'pf-menu')[0], navCls = () => byClass(el, 'pf-nav')[0].props.className;
  assert.equal(menu().props['aria-label'], '打开导航'); assert.equal(menu().props['aria-expanded'], 'false'); assert.equal(navCls(), 'pf-nav'); assert.equal(all(menu(), (e) => e.type === 'path').length, 1);
  menu().props.onClick(); el = B.render(); assert.equal(menu().props['aria-expanded'], 'true'); assert.equal(navCls(), 'pf-nav pf-open');
  menu().props.onClick(); el = B.render(); assert.equal(menu().props['aria-expanded'], 'false'); assert.equal(navCls(), 'pf-nav');
  menu().props.onClick(); el = B.render(); assert.equal(navCls(), 'pf-nav pf-open');
  btn(byClass(el, 'pf-nav')[0], '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(text(find(el, (e) => e.type === 'h1')), '记忆图谱'); assert.equal(menu().props['aria-expanded'], 'false'); assert.equal(navCls(), 'pf-nav');
});

test('LateShell：mast/左栏 01–05/激活/切换/维护可点/只读说明/单根', async () => {
  const B = boot(mk()); let el = B.render(); await B.settle(); el = B.render();
  btn(el, '设置').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const check = (active, title) => {
    const roots = byClass(el, 'perch-app'); assert.equal(roots.length, 1); assert.equal(roots[0].props.className, 'perch-app ph-late'); assert.equal(byClass(el, 'perch-inner').length, 1);
    assert.ok(['dawn', 'day', 'dusk', 'lake'].includes(roots[0].props['data-scene']), '后批根挂 data-scene');
    assert.equal(byClass(el, 'pl-mast').length, 1);
    const mast = byClass(el, 'pl-mast')[0];
    const brand = byClass(mast, 'pl-brand'); assert.equal(brand.length, 1); assert.equal(brand[0].type, 'button'); assert.equal(brand[0].props.type, 'button'); assert.equal(brand[0].props['aria-label'], 'perch 首页'); assert.equal(typeof brand[0].props.onClick, 'function');
    const mark = byClass(brand[0], 'pl-wordmark'); assert.equal(mark.length, 1); assert.equal(mark[0].type, 'img'); assert.equal(mark[0].props.src, '/perch/assets?name=wordmark.svg'); assert.equal(mark[0].props.alt, 'perch');
    assert.equal(byClass(el, 'pl-bird').length, 0, '旧内联鸟标不再渲染'); assert.equal(all(brand[0], (e) => e.type === 'svg' || e.type === 'path' || e.type === 'circle').length, 0); assert.ok(!text(brand[0]).includes('栖木') && !text(brand[0]).includes('perch'), '品牌按钮无拼接文字');
    const home = byClass(mast, 'pl-home'); assert.equal(home.length, 1); assert.equal(home[0].type, 'button'); assert.equal(home[0].props.type, 'button'); assert.equal(text(home[0]), '返回首页');
    const air = byClass(el, 'pl-air'); assert.equal(air.length, 1); const art = byClass(air[0], 'pl-art'); assert.equal(art.length, 1); assert.equal(art[0].props.src, '/perch/assets?name=' + roots[0].props['data-scene'] + '.webp');
    const bs = all(byClass(el, 'pl-nav')[0], (e) => e.type === 'button');
    assert.deepEqual(bs.map((b) => text(b.props.children)), ['01设置', '02便利贴', '03主动查阅私聊', '04维护与自检', '05关于与反馈']);
    assert.deepEqual(bs.map((b) => b.props['aria-current'] || null), ['设置', '便利贴', '主动查阅私聊', '维护与自检', '关于与反馈'].map((l) => l === active ? 'page' : null));
    assert.equal(bs[3].props.disabled, undefined); assert.equal(bs[3].props['aria-disabled'], undefined); assert.equal(typeof bs[3].props.onClick, 'function', '维护与自检可点');
    assert.ok(bs.every((b) => typeof b.props.onClick === 'function'));
    const note = byClass(el, 'pl-side-note')[0]; assert.ok(text(note).includes('她的东西只读') && text(note).includes('这里只呈现状态与已发生的记录'));
    assert.equal(text(find(el, (e) => e.type === 'h1')), title);
  };
  const pick = async (label) => { btn(byClass(el, 'pl-nav')[0], label).props.onClick(); el = B.render(); await B.settle(); el = B.render(); };
  check('设置', '设置');
  await pick('04维护与自检'); check('维护与自检', '维护与自检');
  await pick('02便利贴'); check('便利贴', '便利贴');
  await pick('03主动查阅私聊'); check('主动查阅私聊', '主动查阅私聊');
  await pick('05关于与反馈'); check('关于与反馈', '关于与反馈');
  await pick('01设置'); check('设置', '设置');
});

test('五页都能通过常显按钮与字标回家', async () => {
  const B = boot(mk());
  for (const label of ['01设置','02便利贴','03主动查阅私聊','04维护与自检','05关于与反馈']) {
    for (const cls of ['pl-home','pl-brand']) {
      btn(B.render(), '设置').props.onClick();
      btn(B.render(), label).props.onClick();
      const page = B.render();
      assert.equal(text(byClass(page,'pl-home')[0]), '返回首页');
      const entry = byClass(page,cls)[0]; assert.ok(entry && typeof entry.props.onClick === 'function', label + ' ' + cls);
      entry.props.onClick();
      assert.equal(byClass(B.render(),'ph-home').length,1);
    }
  }
});
