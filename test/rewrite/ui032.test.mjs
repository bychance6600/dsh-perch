import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';

/* ui-032：后批五页环境光（根 data-scene + 湖畔 atmosphere）+ 正式 wordmark.svg（旧内联鸟标/「栖木」移除）+ 常显返回首页 + 导航窄屏裁切。 */
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const h = (type, props, ...ch) => ({ type, props: { ...(props || {}), ...(ch.length ? { children: ch.length === 1 ? ch[0] : ch } : {}) } });
const nodes = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) nodes(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) nodes(el.props.children, pred, out); return out; };
const byClass = (el, c) => nodes(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const allBtns = (el) => nodes(el, (e) => e.type === 'button');
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => allBtns(el).find((b) => text(b.props.children) === label) || null;
const root = (el) => byClass(el, 'perch-app')[0];
function cssBlock(css, marker) {
  const i = css.indexOf(marker); assert.ok(i >= 0, '缺少 ' + marker);
  let j = css.indexOf('{', i), depth = 1; const start = j + 1;
  for (j += 1; j < css.length && depth > 0; j += 1) { if (css[j] === '{') depth += 1; else if (css[j] === '}') depth -= 1; }
  return css.slice(start, j - 1);
}

const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({}).settings;
const LATE = [['settings', '01设置', '设置'], ['notes', '02便利贴', '便利贴'], ['dm', '03主动查阅私聊', '主动查阅私聊'], ['maintenance', '04维护与自检', '维护与自检'], ['about', '05关于与反馈', '关于与反馈']];
const SCENES = [[6, 'dawn'], [8, 'day'], [17, 'dusk'], [19, 'lake']];
const LIGHT_MARK = '.perch-app[data-scene]{--air:117 191 201';

/* 迷你 hooks 运行时：整机加载 client.js 并注册 PerchApp；共享时钟、事件、style 可推进与检查。 */
function rig() {
  let nowMs = new Date(2026, 11, 20, 15, 0, 0).getTime();
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(nowMs); } }
  const docEv = new Map(), winEv = new Map(), created = [], disposers = [], timers = { list: [], cleared: [] }, calls = [];
  const on = (m) => (n, f) => { if (!m.has(n)) m.set(n, new Set()); m.get(n).add(f); };
  const off = (m) => (n, f) => { m.get(n)?.delete(f); };
  const doc = { hidden: false, addEventListener: on(docEv), removeEventListener: off(docEv), head: { appendChild() {} },
    createElement() { const el = { attrs: {}, textContent: '', removed: false, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }; created.push(el); return el; } };
  const win = { addEventListener: on(winEv), removeEventListener: off(winEv), matchMedia: (q) => ({ media: q, matches: false }) };
  const sandbox = { Date: FakeDate, document: doc, window: win,
    setInterval(fn, ms) { timers.list.push({ id: timers.list.length + 1, fn, ms }); return timers.list.length; },
    clearInterval(id) { timers.cleared.push(id); } };
  let cur = null, rendered = new Set(), captured = null, main = null;
  const states = new Map();
  const fakeReact = { Fragment: Symbol('Fragment'), createElement: h,
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); } };
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type);
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d; const changed = !p || !d || p.d.length !== d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props };
    if (el.type === 'img' && props.ref && typeof props.ref === 'object') { props.ref.current = { src: props.src, style: {}, closest: () => null }; }
    if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const sweep = () => { for (const [t, s] of states) if (!rendered.has(t)) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } };
  const renderRoot = (comp, props) => { rendered = new Set(); const out = node(h(comp, props)); sweep(); return out; };

  async function defaultFetch(url, opt) {
    const u = new URL('http://x' + String(url)), p = u.pathname;
    calls.push({ url: String(url), method: opt && opt.method ? opt.method : 'GET' });
    if (p === '/perch/api/entry') return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return resJ({ ok: true, compatible: true, missing: [], message: '' });
    if (p === '/perch/api/today') return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-20', timeZone: 'UTC' }, items: [] });
    if (p === '/perch/api/overview') return resJ({ ok: true, overview: { events: 0, byAction: {}, noAction: 0, firstTs: null, lastTs: null } });
    if (p === '/perch/api/revisions') return resJ({ ok: true, revisions: [] });
    if (p === '/perch/api/memory-status') return resJ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} });
    if (p === '/perch/api/catalog') return resJ({ ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
    if (p === '/perch/api/bodies' || p === '/perch/api/sources') return resJ({ ok: true, items: [], missing: [] });
    if (p === '/perch/api/settings') return resJ({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false });
    if (p === '/perch/api/login/status') return resJ({ ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } });
    if (p === '/perch/api/qq-status') return resJ({ ok: true, status: { connected: true } });
    if (p === '/perch/api/assets-status') return resJ({ ok: true, items: [] });
    if (p === '/perch/api/stickers') return resJ({ ok: true, items: [], rules: { limit: 300, idleDays: 30 } });
    if (p === '/perch/api/health') return resJ({ ok: true, checkedAt: 'T0', items: [{ key: 'qq', label: 'QQ 渠道', status: 'fail', message: '连接断开', checkedAt: 'T0', retryable: true }] });
    if (p === '/perch/api/owner-notes') return resJ({ ok: true, notes: [], read: [] });
    if (p === '/perch/api/owner-dm') return resJ({ ok: true, items: [], count: 0, cursor: null });
    if (p === '/perch/api/owner-dm/audit') return resJ({ ok: true, records: [], total: 0 });
    if (p === '/perch/api/about') return resJ({ ok: true, info: { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32', arch: 'x64', node: 'v24' }, links: {} } });
    return resJ({ ok: false, reason: 'x' }, 404);
  }
  sandbox.fetch = (url, opt) => defaultFetch(url, opt);
  win.__ModuleLoader__ = { load(def) { captured = def; } };
  vm.runInNewContext(client, sandbox);
  const mod = captured.factory(() => fakeReact);
  let styleDisposer = null;
  mod.apply({
    effect(fn, label) { const d = fn(); disposers.push({ d, label }); if (label === 'perch: ui style') styleDisposer = d; return d; },
    slots: { inject(n, cb) { return cb(); }, register(x, c) { if (x.name === 'main') main = { o: x, c }; return () => {}; } },
    get(name) { return name === 'uiWorkspace' ? { openSession() { return true; } } : undefined; },
  });
  const api = main.o.inject().api;
  const R = {
    sandbox, doc, win, timers, created, disposers, states, api, calls, docEv, winEv,
    render: () => renderRoot(main.c, { api }),
    async settle(n = 8) { let out = R.render(); for (let i = 0; i < n; i += 1) { await tick(); out = R.render(); } return out; },
    setNow(y, m, d, hh, mm = 0) { nowMs = new Date(y, m, d, hh, mm, 0).getTime(); },
    tickTimer() { const t = timers.list[timers.list.length - 1]; assert.ok(t, '已有计时器'); t.fn(); },
    disposeStyle() { styleDisposer(); },
    unmount() { rendered = new Set(); sweep(); },
    css: () => created.map((e) => e.textContent).join(''),
  };
  return R;
}
async function enterLate(R, key) {
  let el = R.render();
  if (!byClass(el, 'pl-nav').length) { btn(el, '设置').props.onClick(); el = await R.settle(); }
  const label = LATE.find(([k]) => k === key)[1];
  const nav = byClass(el, 'pl-nav')[0];
  const active = allBtns(nav).find((b) => text(b.props.children) === label);
  if (!active || active.props['aria-current'] !== 'page') { btn(nav, label).props.onClick(); el = await R.settle(); }
  return el;
}

test('环境光：后批五页共用壳根挂 data-scene 与 pl-mast，湖畔 atmosphere 随四时段 dawn/day/dusk/lake 且稳态唯一', async () => {
  const R = rig();
  for (const [key, label, title] of LATE) {
    const el = await enterLate(R, key);
    const roots = byClass(el, 'perch-app'); assert.equal(roots.length, 1); assert.equal(roots[0].props.className, 'perch-app ph-late');
    assert.equal(roots[0].props['data-scene'], 'day', key + ' 根挂 data-scene（useLight scene）');
    assert.equal(text(nodes(el, (e) => e.type === 'h1')[0]), title, key + ' 页面内容到达');
    const mast = byClass(el, 'pl-mast'); assert.equal(mast.length, 1); assert.equal(mast[0].type, 'header', key + ' 五页共用 pl-mast');
    const air = byClass(el, 'pl-air'); assert.equal(air.length, 1, key + ' 单层 pl-air');
    assert.equal(air[0].props['aria-hidden'], true);
    assert.equal(roots[0].props.children[0], air[0], 'atmosphere 是根的首个子节点（在 pl-shell/mast/content 之后作画）');
    const land = byClass(air[0], 'pl-land'); assert.equal(land.length, 1, key + ' pl-land');
    assert.equal(land[0].type, 'div');
    const art = byClass(land[0], 'pl-art'); assert.equal(art.length, 1, key + ' 唯一湖畔图');
    assert.equal(art[0].type, 'img'); assert.equal(art[0].props.src, '/perch/assets?name=day.webp'); assert.equal(art[0].props.alt, ''); assert.equal(art[0].props.draggable, false);
    const shell = byClass(el, 'pl-shell')[0]; assert.equal(byClass(shell, 'pl-air').length, 0, '背景不属于 pl-shell 内容层');
    assert.equal(shell.props.children[0], mast[0], 'pl-mast 是 pl-shell 首子节点，内容在其后');
  }
  let el = await enterLate(R, 'about');
  for (const [hh, scene] of SCENES) {
    R.setNow(2026, 11, 20, hh, 0); R.tickTimer(); el = R.render();
    const roots = byClass(el, 'perch-app');
    assert.equal(roots[0].props['data-scene'], scene, hh + ':00 → ' + scene);
    assert.equal(byClass(el, 'pl-air').length, 1, scene + ' 单层 pl-air'); assert.equal(byClass(el, 'pl-land').length, 1, scene + ' 单层 pl-land');
    const art = byClass(el, 'pl-art'); assert.equal(art.length, 1, scene + ' 单张湖畔图');
    assert.equal(art[0].props.src, '/perch/assets?name=' + scene + '.webp', scene + ' 湖景原画'); assert.equal(art[0].props.alt, ''); assert.equal(art[0].props.draggable, false);
    assert.equal(text(nodes(el, (e) => e.type === 'h1')[0]), '关于与反馈', '换景不换页');
  }
  // 首张加载完成：仍只一张；再换景：新图叠在旧图之上过渡，加载完成后只留新图
  let pic = byClass(el, 'pl-art').filter((x) => typeof x.props.onLoad === 'function')[0];
  assert.equal(pic.props.src, '/perch/assets?name=lake.webp');
  pic.props.onLoad({ currentTarget: pic.props.ref.current }); el = R.render();
  assert.equal(byClass(el, 'pl-art').length, 1, '首张加载完成后仍唯一');
  R.setNow(2026, 11, 20, 8, 0); R.tickTimer(); el = R.render();
  assert.equal(byClass(el, 'pl-air').length, 1); assert.equal(byClass(el, 'pl-land').length, 1);
  const pair = byClass(el, 'pl-art'); assert.equal(pair.length, 2, '换景过渡只留新旧两张');
  assert.equal(pair[0].props.src, '/perch/assets?name=day.webp'); assert.equal(pair[1].props.src, '/perch/assets?name=lake.webp'); assert.equal(pair[1].props['aria-hidden'], true);
  pic = pair[0]; pic.props.onLoad({ currentTarget: pic.props.ref.current }); el = R.render();
  const steady = byClass(el, 'pl-art'); assert.equal(steady.length, 1, '新图加载后旧图撤下'); assert.equal(steady[0].props.src, '/perch/assets?name=day.webp');
});

test('正式字标：pl-brand 为按钮 + img wordmark.svg[alt=perch]；旧内联 .pl-bird SVG 与「栖木」源码/DOM 全无', async () => {
  const late = client.slice(client.indexOf('function LateShell(props) {'), client.indexOf('    return {\n      inject'));
  assert.ok(late.includes("const home = () => props.setPage('home');"), '回首页只走内部 props.setPage');
  assert.equal((late.match(/onClick: home/g) || []).length, 2, 'pl-brand 与 pl-home 都绑同一个内部回首页');
  assert.ok(late.includes("h('img', { className: 'pl-wordmark', src: '/perch/assets?name=wordmark.svg', alt: 'perch' })"), '正式 wordmark.svg（与首页同一资源）');
  assert.ok(client.includes("encodeURIComponent('wordmark.svg')"), '首页/首批同源正式字标仍在');
  assert.ok(!late.includes('栖木') && !client.includes('栖木'), '「栖木」拼接文字不再出现');
  assert.ok(!/className:\s*'pl-bird'/.test(client) && !late.includes('pl-bird'), '旧内联 .pl-bird SVG 源消失（旧 .pl-bird CSS 选择器留在样式串中）');
  for (const s of ["h('svg', { className: 'pl-bird'", "viewBox: '0 0 64 44'", 'cx: 45', 'M7 36c15-2 17-15 28-24', 'M8 40h44', 'M18 32c8-1 13-7 18-14', "h('div', { className: 'pl-brand' }", "'perch', h('small'"]) assert.ok(!client.includes(s), '旧鸟标片段仍在：' + s);
  assert.ok(client.includes('.perch-app.ph-late[data-scene] .pl-brand .pl-bird{display:block;width:clamp(112px,12cqw,160px);height:auto}'), '旧 .pl-bird 选择器仅作为既有 CSS 保留（交付 light.css，不再命中新 DOM）');
  const R = rig(); const el = await enterLate(R, 'settings');
  const mast = byClass(el, 'pl-mast')[0];
  const brand = byClass(mast, 'pl-brand'); assert.equal(brand.length, 1);
  assert.equal(brand[0].type, 'button'); assert.equal(brand[0].props.type, 'button'); assert.equal(brand[0].props['aria-label'], 'perch 首页'); assert.equal(typeof brand[0].props.onClick, 'function');
  const mark = byClass(brand[0], 'pl-wordmark'); assert.equal(mark.length, 1); assert.equal(mark[0].type, 'img');
  assert.equal(mark[0].props.src, '/perch/assets?name=wordmark.svg'); assert.equal(mark[0].props.alt, 'perch');
  assert.equal(byClass(el, 'pl-bird').length, 0, 'DOM 无旧鸟'); assert.equal(byClass(brand[0], 'pl-bird').length, 0);
  assert.equal(nodes(brand[0], (e) => ['svg', 'path', 'circle'].includes(e.type)).length, 0, 'pl-brand 内无内联 SVG/path/circle');
  assert.equal(text(brand[0]), '', 'pl-brand 不再有拼接文字');
  assert.equal(nodes(el, (e) => e.type === 'img' && e.props.src === '/perch/assets?name=wordmark.svg').length, 1, '整页只有一个正式字标 img');
});

test('常显返回首页：五页与待确认态都在 pl-mast；点 pl-home 或 pl-brand 都只走内部 setPage(home) 且不触网', async () => {
  const R = rig();
  for (const [key, label, title] of LATE) {
    let el = await enterLate(R, key);
    const mast = byClass(el, 'pl-mast')[0];
    const homes = byClass(el, 'pl-home'); assert.equal(homes.length, 1, key + ' 唯一返回首页');
    const home = homes[0]; assert.equal(home.type, 'button'); assert.equal(home.props.type, 'button'); assert.equal(home.props.className, 'pl-home'); assert.equal(typeof home.props.onClick, 'function');
    assert.equal(text(home.props.children), '返回首页'); assert.equal(text(home), '返回首页');
    assert.equal(byClass(mast, 'pl-home').length, 1, key + ' 返回首页在 pl-mast 内（常显）');
    assert.equal(byClass(mast, 'pl-brand').length, 1, key + ' 字标同在 pl-mast 内');
    const svg = nodes(home, (e) => e.type === 'svg'); assert.equal(svg.length, 1); assert.equal(svg[0].props['aria-hidden'], true); assert.equal(svg[0].props.stroke, 'currentColor');
    const path = nodes(home, (e) => e.type === 'path'); assert.equal(path.length, 1); assert.equal(path[0].props.d, 'M20 12H4m7-7-7 7 7 7', '左箭头图标');
    if (key === 'maintenance') {
      const restart = btn(el, '重启 QQ 渠道'); assert.ok(restart && typeof restart.props.onClick === 'function', '维护页可点重启');
      restart.props.onClick(); el = await R.settle();
      const panel = byClass(el, 'lt-restart-panel'); assert.equal(panel.length, 1, '出现待确认重启面板'); assert.equal(panel[0].props.role, 'group'); assert.equal(panel[0].props['aria-label'], '确认重启');
      assert.ok(text(panel[0]).includes('确认重启 QQ 渠道') && text(panel[0]).includes('取消'));
      assert.equal(byClass(byClass(el, 'pl-mast')[0], 'pl-home').length, 1, '待确认态下返回首页仍常显');
      assert.equal(byClass(byClass(el, 'pl-mast')[0], 'pl-brand').length, 1);
      assert.equal(text(byClass(el, 'pl-home')[0]), '返回首页');
      btn(el, '取消').props.onClick(); el = R.render(); assert.equal(byClass(el, 'lt-restart-panel').length, 0, '取消后回到常态');
    }
  }
  for (const entry of ['pl-home', 'pl-brand']) {
    let el = await enterLate(R, 'settings');
    const before = R.calls.length;
    const target = entry === 'pl-home' ? byClass(byClass(el, 'pl-mast')[0], 'pl-home')[0] : byClass(byClass(el, 'pl-mast')[0], 'pl-brand')[0];
    assert.ok(target, entry);
    target.props.onClick(); el = await R.settle();
    assert.equal(byClass(el, 'ph-home').length, 1, entry + ' → 首页');
    assert.equal(byClass(el, 'ph-late').length, 0); assert.equal(root(el).props.className, 'perch-app ph-home');
    assert.equal(R.calls.length, before, entry + ' 回首页只走内部路由，不触网');
    assert.ok(!nodes(target, (e) => e.type === 'a').length && !client.includes('window.open'), '无外链跳转');
  }
});

test('样式：pl-mast 吸顶 z-index 24、桌面 90px、≤700 72px；回首页/字标 44px 可聚焦且焦点可见；字标尺寸随容器', async () => {
  const R = rig(); await R.settle();
  const css = R.css();
  const stick = '.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;background:#081729f2;border:0}';
  assert.ok(css.includes(stick), '吸顶规则');
  const baseMast = '.perch-app.ph-late .pl-mast{height:90px;border-bottom:1px solid #ffffff19;display:flex;align-items:center;justify-content:space-between}';
  assert.ok(css.includes(baseMast), '桌面 90px');
  assert.ok(css.indexOf(baseMast) < css.indexOf(stick), '吸顶规则排在旧基础规则之后，不被旧规则覆盖');
  assert.ok(css.includes('.perch-app.ph-late[data-scene] .pl-mast:before{content:"";position:absolute;inset:0 -46px;z-index:-1;'), '吸顶底衬不挡内容');
  assert.ok(css.includes('.perch-app.ph-late .pl-shell{min-height:100%}') && !/\.perch-app\.ph-late \.pl-shell\{[^}]*overflow:\s*hidden/.test(css), '滚动容器内无裁切祖先');
  assert.ok(css.includes('.perch-app.ph-late{--lp-ink:#f4ead9;') && css.includes('overflow:auto;overflow-x:hidden'), '滚动发生在 perch-app.ph-late 根上');
  const b700base = cssBlock(css, '@container perchpage (max-width:700px){.perch-app.ph-late .pl-shell{padding:0 18px 32px}');
  assert.ok(b700base.includes('.perch-app.ph-late .pl-mast{height:72px}'), '≤700 页头 72px（基础容器查询内）');
  assert.ok(css.includes('.perch-app.ph-late[data-scene] .pl-brand,.perch-app.ph-first .pf-brand,.perch-app.ph-late .pl-home{appearance:none;cursor:pointer;background:transparent;border:0;padding:0;min-height:44px;justify-self:start}'), '双入口 button 外观清零 + min-height 44px');
  assert.ok(css.includes('.perch-app.ph-late .pl-home{display:inline-flex;align-items:center;justify-content:center;gap:10px;font:500 14px/1.4 var(--lp-sans);letter-spacing:.05em;color:#fff3dc;white-space:nowrap;border:1px solid rgb(var(--glint) / .38);background:rgb(var(--glint) / .07);border-radius:24px;padding:0 18px;transition:background-color .2s,border-color .2s}'), 'pl-home 胶囊样式');
  assert.ok(css.includes('.perch-app.ph-first .pf-brand:focus-visible,.perch-app.ph-late[data-scene] .pl-mast button:focus-visible{outline:2px solid #bce6dd;outline-offset:3px}'), '键盘焦点可见（pl-brand/pl-home 都在 pl-mast button 内）');
  assert.ok(css.includes('.perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{display:block;width:clamp(112px,12cqw,160px);height:auto}'), '正式字标 img 尺寸');
  assert.ok(css.includes('.perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{width:94px}'), '≤340 字标收窄');
  assert.ok(css.includes('.perch-app.ph-late .pl-home svg{width:20px;height:20px;color:rgb(var(--glint));transition:color var(--airtime)}'), '箭头图标尺寸');
  assert.ok(css.includes('@media (prefers-reduced-motion:reduce){ .perch-app[data-scene]{--airtime:0ms} .perch-app.ph-late .pl-home{transition:none} }'), '减少动效降级保留');
  assert.ok(css.includes('.perch-app[data-light="lite"]{--airtime:0ms}') && css.includes('.perch-app[data-scene][data-light="lite"] .pl-land:before{display:none}'), '轻量模式降级保留');
  // DOM：mast 内顺序 pl-brand → pl-home，都是原生 button 可 Tab 聚焦
  const el = await enterLate(R, 'notes');
  const mast = byClass(el, 'pl-mast')[0];
  const kids = mast.props.children.filter((x) => x && typeof x === 'object');
  assert.equal(kids.length, 2);
  assert.equal(kids[0].type, 'button'); assert.equal(kids[0].props.className, 'pl-brand'); assert.equal(kids[1].type, 'button'); assert.equal(kids[1].props.className, 'pl-home');
  assert.ok(!kids.some((k) => k.props.tabIndex === -1 || k.props.disabled), '两入口不禁用、不退出 Tab 序');
});

test('导航窄屏：五项顺序/名称/aria-current 保留；≤700 flex 换行 overflow visible；≤430 六列上三下二，末项不裁切', async () => {
  const R = rig(); let el = await enterLate(R, 'settings');
  const check = (active) => {
    const navs = byClass(el, 'pl-nav'); assert.equal(navs.length, 1); const nav = navs[0];
    assert.equal(nav.type, 'nav'); assert.equal(nav.props['aria-label'], '页面导航');
    const bs = allBtns(nav);
    assert.deepEqual(bs.map((b) => text(b.props.children)), ['01设置', '02便利贴', '03主动查阅私聊', '04维护与自检', '05关于与反馈'], '五项顺序/名称');
    assert.deepEqual(bs.map((b) => b.props['aria-current'] || null), ['设置', '便利贴', '主动查阅私聊', '维护与自检', '关于与反馈'].map((l) => l === active ? 'page' : null));
    assert.ok(bs.every((b) => b.type === 'button' && b.props.type === 'button' && typeof b.props.onClick === 'function'));
    assert.ok(bs.every((b) => byClass(b, 'pl-num').length === 1), '序号仍在按钮内 .pl-num');
  };
  check('设置');
  for (const [key, label, title] of LATE.slice(1)) { btn(byClass(el, 'pl-nav')[0], label).props.onClick(); el = await R.settle(); check(title); }
  const css = R.css(); const light = css.slice(css.indexOf(LIGHT_MARK));
  const b700 = cssBlock(light, '@container perchpage (max-width:700px){'), b430 = cssBlock(light, '@container perchpage (max-width:430px){');
  assert.ok(b700.includes('.perch-app.ph-late[data-scene] .pl-side{max-height:none;overflow:visible;margin-bottom:18px}'), '≤700 侧栏不再内部滚动裁切');
  assert.ok(b700.includes('.perch-app.ph-late .pl-nav{display:flex;flex-wrap:wrap;overflow:visible;gap:3px 4px;padding:0}'), '≤700 flex 自然换行 + overflow visible');
  assert.ok(b700.includes('.perch-app.ph-late .pl-nav button{min-height:44px;flex:auto;padding:7px 10px;justify-content:center;font-size:13px}'), '≤700 按钮可伸缩、44px');
  assert.ok(b700.includes('.perch-app.ph-late .pl-nav button[aria-current=page]{box-shadow:inset 0 -2px #bce6dd;background:#bce6dd11}'), '≤700 当前页下划线');
  assert.ok(css.includes('.perch-app.ph-late .pl-nav{display:flex;overflow-x:auto;gap:4px;padding:4px 0 10px;scrollbar-width:none}'), '旧基础横向滚动规则仍在（由后追加规则覆盖）');
  assert.ok(css.indexOf('.perch-app.ph-late .pl-nav{display:flex;overflow-x:auto;gap:4px;padding:4px 0 10px;scrollbar-width:none}') < css.indexOf(b700), '覆盖规则在旧基础规则之后生效');
  assert.ok(b430.includes('.perch-app.ph-late .pl-nav{display:grid;grid-template-columns:repeat(6,1fr)}'), '≤430 六列网格');
  assert.ok(b430.includes('.perch-app.ph-late .pl-nav button{grid-column:span 2;padding:6px 0}'), '≤430 前3项各占2列（3×2=6）');
  assert.ok(b430.includes('.perch-app.ph-late .pl-nav button:nth-child(n+4){grid-column:span 3}'), '≤430 后2项各占3列（2×3=6）');
  assert.ok(light.indexOf('@container perchpage (max-width:430px)') > light.indexOf('@container perchpage (max-width:700px)'), '≤430 网格规则在 ≤700 之后覆盖 flex');
  assert.ok(b430.includes('.perch-app.ph-late .pl-nav{display:grid') && !/overflow(-x)?:\s*(hidden|clip|auto|scroll)/.test(b430), '≤430 网格不重置 overflow（沿用 ≤700 的 overflow:visible）');
  assert.ok(!/\.perch-app\.ph-late \.pl-nav\{[^}]*(overflow-x:\s*(hidden|clip)|overflow:\s*hidden)/.test(light), 'light.css 不给 pl-nav 隐藏溢出');
  assert.equal(allBtns(byClass(el, 'pl-nav')[0]).length, 5, '末项「05关于与反馈」仍是第5个按钮');
});

test('壳约束：ui-034 [data-scene] 限定保留、可读性遮罩与两种降级仍在、单一 style/根限定；卸载清理光时钟/监听/style', async () => {
  const R = rig(); await R.settle();
  const css = R.css();
  assert.equal(R.created.length, 1); const st = R.created[0]; assert.equal(st.attrs['data-perch-ui'], '');
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单一 data-perch-ui');
  assert.ok(client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'));
  const light = css.slice(css.indexOf(LIGHT_MARK));
  for (const s of ['.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;', '.perch-app.ph-late[data-scene] .pl-mast:before{', '.perch-app.ph-late[data-scene] .pl-side{', '.perch-app.ph-late[data-scene] .pl-brand,', '.perch-app.ph-late[data-scene] .pl-brand .pl-bird{', '.perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{', '.perch-app.ph-late[data-scene] .pl-mast button:focus-visible']) assert.ok(light.includes(s), 'ui-034 限定仍在：' + s);
  for (const bad of ['.perch-app.ph-late .pl-mast{', '.perch-app.ph-late .pl-mast:before{', '.perch-app.ph-late .pl-side{', '.perch-app.ph-late .pl-brand,', '.perch-app.ph-late .pl-brand{', '.perch-app.ph-late .pl-brand .pl-bird{', '.perch-app.ph-late .pl-brand .pl-wordmark{', '.perch-app.ph-late .pl-mast button:focus-visible']) assert.ok(!light.includes(bad), '未限定旧壳规则残留：' + bad);
  for (const s of [
    '.perch-app.ph-late[data-scene]{scroll-padding-top:104px;--lp-dim:#a2b9c3;--lp-muted:#c6d9d8}',
    '.perch-app.ph-late .pl-land:after{background:linear-gradient(90deg,#081729ce,#081729ef 32%,#081729d6 66%,#0817299e),linear-gradient(0deg,#081729c4,#08172952 58%,#08172977)}',
    '.perch-app.ph-late .pl-land:before{background:rgb(var(--glint) / .13)}',
    '.perch-app.ph-late .pl-art{object-position:76% center}',
    '.perch-app.ph-late .pl-land:before{mask-image:linear-gradient(90deg,transparent 18%,black)}',
    '.perch-app[data-scene][data-light="lite"] .pl-land:before{display:none}',
    '.perch-app[data-scene]{--air:117 191 201;--glint:237 206 155;--airtime:1050ms}',
    '@media (prefers-reduced-motion:reduce){ .perch-app[data-scene]{--airtime:0ms} .perch-app.ph-late .pl-home{transition:none} }',
  ]) assert.ok(light.includes(s), '可读性/降级规则仍在：' + s);
  for (const s of ['--air:154 209 205;--glint:255 205 158', '--air:106 196 224;--glint:226 248 225', '--air:207 139 156;--glint:255 178 113', '--air:90 138 185;--glint:122 227 215']) assert.ok(light.includes(s), '四时段光色：' + s);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 50, '全量规则被扫描: ' + rules);
  assert.equal(R.timers.list.length, 1); assert.equal(R.timers.list[0].ms, 30000, '共享 30 秒光时钟');
  assert.equal(R.docEv.get('visibilitychange').size, 1); assert.equal(R.winEv.get('pageshow').size, 1); assert.equal(R.winEv.get('focus').size, 1);
  await enterLate(R, 'settings');
  assert.equal(R.timers.list.length, 1, '首页→后批页复用同一计时器'); assert.equal(R.timers.cleared.length, 0);
  R.unmount();
  assert.deepEqual(R.timers.cleared, [1], '卸载释放光时钟');
  assert.equal(R.docEv.get('visibilitychange').size, 0); assert.equal(R.winEv.get('pageshow').size, 0); assert.equal(R.winEv.get('focus').size, 0);
  R.disposeStyle(); assert.equal(st.removed, true, '卸载移除唯一 style');
});

test('回归：首页/首批壳不出现后批控件，星图走专用 star-page 外壳且不挂环境光、离开光订阅后释放时钟', async () => {
  const R = rig(); let el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home'); assert.equal(root(el).props['data-scene'], 'day');
  assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pl-home').length, 0); assert.equal(byClass(el, 'pl-brand').length, 0); assert.equal(byClass(el, 'pl-mast').length, 0);
  const homeMark = nodes(el, (e) => e.type === 'img' && e.props.src === '/perch/assets?name=wordmark.svg'); assert.equal(homeMark.length, 1); assert.equal(homeMark[0].props.alt, 'perch');
  btn(el, '今天').props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-first'); assert.equal(root(el).props['data-page'], 'today'); assert.equal(root(el).props['data-scene'], 'day');
  assert.equal(byClass(el, 'pf-brand').length, 1); assert.equal(byClass(el, 'pf-brand')[0].type, 'button'); assert.equal(byClass(el, 'pf-logo')[0].props.src, '/perch/assets?name=wordmark.svg');
  assert.equal(byClass(el, 'pl-brand').length, 0); assert.equal(byClass(el, 'pl-home').length, 0);
  assert.equal(byClass(el, 'pl-air').length, 1); assert.equal(byClass(el, 'pl-art')[0].props.src, '/perch/assets?name=day.webp');
  assert.equal(R.timers.list.length, 1, '首页→今天共享同一计时器');
  btn(el, '星图').props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app star-page', '星图专用外围壳'); assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pl-land').length, 0); assert.equal(byClass(el, 'pl-art').length, 0); assert.equal(byClass(el, 'pl-mast').length, 0); assert.equal(byClass(el, 'pf-head').length, 0); assert.equal(root(el).props['data-scene'], undefined); assert.equal(root(el).props['data-page'], undefined); assert.equal(root(el).props['data-light'], undefined);
  assert.deepEqual(R.timers.cleared, [1], '无光订阅页面释放共享时钟');
  assert.equal(R.docEv.get('visibilitychange').size, 0); assert.equal(R.winEv.get('pageshow').size, 0); assert.equal(R.winEv.get('focus').size, 0);
  assert.ok(client.includes("if (page === 'graph') return h(GraphView, { api, setPage, onBack: () => setPage('map'), onHome: () => setPage('home') });"), '星图分支走专用外壳并保留内部路由回调');
});
