import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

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
const navBtn = (el, label) => { const nav = byClass(el, 'pf-nav')[0]; assert.ok(nav, 'pf-nav 存在'); return btn(nav, label); };
const featherImgs = (el) => nodes(el, (e) => e.type === 'img' && e.props.src === '/perch/assets?name=feather.webp');

const MAP_LABELS = ['', '首页', '今天', '记忆图谱', '星图', '', '总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象', '进入星图'];
const SCENES = [[6, 'dawn'], [8, 'day'], [17, 'dusk'], [19, 'lake']];
const HOOKS = ['perch-map-overview', 'perch-map-relations', 'perch-map-status', 'perch-map-entities'];

/* 迷你 hooks 运行时：整机加载 client.js 并注册 PerchApp；时钟/定时器/样式都可由测试推进与检查。 */
function rig() {
  let nowMs = new Date(2026, 11, 20, 15, 0, 0).getTime();
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(nowMs); } }
  const docEv = new Map(), winEv = new Map(), created = [], disposers = [], timers = { list: [], cleared: [] };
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
  async function defaultFetch(url) {
    const p = new URL('http://x' + url).pathname;
    if (p === '/perch/api/entry') return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return resJ({ ok: true, compatible: true, missing: [], message: '' });
    if (p === '/perch/api/today') return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-20', timeZone: 'UTC' }, items: [] });
    if (p === '/perch/api/overview') return resJ({ ok: true, overview: { events: 0, byAction: {}, noAction: 0, firstTs: null, lastTs: null } });
    if (p === '/perch/api/revisions') return resJ({ ok: true, revisions: [] });
    if (p === '/perch/api/memory-status') return resJ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} });
    if (p === '/perch/api/catalog') return resJ({ ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
    if (p === '/perch/api/bodies' || p === '/perch/api/sources') return resJ({ ok: true, items: [], missing: [] });
    if (p === '/perch/api/owner-notes') return resJ({ ok: true, notes: [], read: [] });
    return resJ({ ok: false, reason: 'x' }, 404);
  }
  sandbox.fetch = (url, opt) => defaultFetch(String(url), opt);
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
    sandbox, doc, win, timers, created, disposers, states, api,
    render: () => renderRoot(main.c, { api }),
    async settle(n = 6) { let out = R.render(); for (let i = 0; i < n; i += 1) { await tick(); out = R.render(); } return out; },
    setNow(y, m, d, hh, mm = 0) { nowMs = new Date(y, m, d, hh, mm, 0).getTime(); },
    tickTimer() { const t = timers.list[timers.list.length - 1]; assert.ok(t, '已有计时器'); t.fn(); },
    disposeStyle() { styleDisposer(); },
    css: () => created.map((e) => e.textContent).join(''),
  };
  return R;
}
function cssBlock(css, marker) {
  const i = css.indexOf(marker); assert.ok(i >= 0, '缺少 ' + marker);
  let j = css.indexOf('{', i), depth = 1; const start = j + 1;
  for (j += 1; j < css.length && depth > 0; j += 1) { if (css[j] === '{') depth += 1; else if (css[j] === '}') depth -= 1; }
  return css.slice(start, j - 1);
}

test('静态：FirstShell pf-brand 是原字标按钮外壳且不带后批 pl-home；atmosphere 对 map 返回 null、四个阅读页用 feather；ui-032 后批壳已落地', () => {
  const first = client.slice(client.indexOf('function FirstShell(props) {'), client.indexOf('    const LATE_CSS ='));
  assert.ok(first.includes("const scene = useLight('scene');"));
  assert.ok(first.includes("'data-scene': scene") && first.includes("'data-page': props.page === 'today' || props.page === 'map' ? props.page : 'book'"));
  assert.ok(first.includes('atmosphere(props.page, scene)'));
  assert.ok(first.includes("h('button', { type: 'button', 'aria-label': '返回首页', className: 'pf-brand', onClick: () => go('home') },"), 'pf-brand 是原字标的按钮外壳');
  assert.ok(first.includes("h('img', { className: 'pf-logo', src: '/perch/assets?name=' + encodeURIComponent('wordmark.svg'), alt: 'perch' })),"), '沿用 FirstShell 原有字标 img/素材，未替换');
  assert.ok(!/pl-home|pl-brand|polish/.test(first), '不带入 ui-032 的常显返回首页/后批品牌按钮/导航改版');
  const atm = client.slice(client.indexOf('    function atmosphere(page, scene) {'), client.indexOf('    const HOME_CSS ='));
  assert.ok(atm.includes("if (page === 'map') return null;"));
  assert.ok(atm.includes("const isBook = ['overview','relations','status','entities'].includes(page);"));
  assert.ok(atm.includes("const name = isBook ? 'feather' : scene;"));
  assert.ok(atm.includes("className:'pl-air'") && atm.includes("className:'pl-land'") && atm.includes("className:'pl-art'") && atm.includes("'/perch/assets?name='+name+'.webp'"));
  // ui-032 已落地：LateShell 接 data-scene/atmosphere/正式 wordmark/常显返回首页；旧内联鸟标与拼接文字移除，且不混入首批 pf-brand
  const late = client.slice(client.indexOf('function LateShell(props) {'), client.indexOf('    return {\n      inject'));
  assert.ok(late.includes("const scene = useLight('scene');") && late.includes("'data-scene': scene") && late.includes('atmosphere(props.page, scene)'), 'LateShell 接共享时钟与湖畔环境光');
  assert.ok(late.includes("className: 'pl-home'") && late.includes("setPage('home')") && late.includes('/perch/assets?name=wordmark.svg'), 'LateShell 常显返回首页 + 正式 wordmark.svg');
  assert.ok(!late.includes('pl-bird') && !late.includes('栖木') && !late.includes("viewBox: '0 0 64 44'") && !late.includes('cx: 45'), '旧内联鸟标/拼接文字不再出现');
  assert.ok(!late.includes('pf-brand') && !late.includes('pf-logo'), '后批壳不混入首批 pf-brand/pf-logo');
});

test('渲染：首页不受影响、today 仍 data-page=today；pf-brand 点击回首页；图谱入口按钮顺序同步五份 MAP_LABELS', async () => {
  const R = rig();
  let el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home');
  assert.equal(root(el).props['data-page'], undefined); assert.equal(root(el).props['data-scene'], 'day');
  assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pf-head').length, 0); assert.equal(byClass(el, 'pf-brand').length, 0);
  assert.equal(featherImgs(el).length, 0);
  btn(el, '今天').props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-first');
  assert.equal(root(el).props['data-page'], 'today'); assert.equal(root(el).props['data-scene'], 'day');
  assert.equal(byClass(el, 'pl-air').length, 1); assert.equal(byClass(el, 'pl-art')[0].props.src, '/perch/assets?name=day.webp');
  const brand = byClass(el, 'pf-brand'); assert.equal(brand.length, 1); assert.equal(brand[0].type, 'button');
  assert.equal(brand[0].props.type, 'button'); assert.equal(brand[0].props['aria-label'], '返回首页');
  const logo = byClass(brand[0], 'pf-logo'); assert.equal(logo.length, 1); assert.equal(logo[0].type, 'img');
  assert.equal(logo[0].props.src, '/perch/assets?name=wordmark.svg'); assert.equal(logo[0].props.alt, 'perch');
  assert.equal(byClass(el, 'pl-home').length, 0, '首批壳 today 不出现后批 pl-home（返回首页由 pf-brand 承担）');
  brand[0].props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home'); assert.equal(byClass(el, 'pl-air').length, 0);
  btn(el, '记忆图谱').props.onClick(); el = await R.settle();
  assert.equal(root(el).props['data-page'], 'map');
  assert.deepEqual(allBtns(el).map((b) => text(b.props.children)), MAP_LABELS);
  assert.equal(allBtns(el)[0].props.className, 'pf-brand', '首位空文本按钮是 pf-brand 原字标外壳');
  assert.equal(allBtns(el)[5].props.className, 'pf-menu', '第二位空文本按钮是原有折叠菜单按钮');
  for (const f of ['uioverview.test.mjs', 'uirelations.test.mjs', 'uistatus.test.mjs', 'uientities.test.mjs', 'uigraph.test.mjs']) {
    const src = readFileSync(new URL('./' + f, import.meta.url), 'utf8');
    assert.ok(src.includes("const MAP_LABELS = ['', '首页', '今天', '记忆图谱', '星图', '', '总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象', '进入星图'];"), f + ' 的 MAP_LABELS 已按交付 patch 同步');
  }
});

test('渲染：book 四页（overview/relations/status/entities）根 data-page=book + data-scene；atmosphere 只叠一层 feather 浮羽，随四时段换光不换构图', async () => {
  const R = rig();
  let el = await R.settle();
  btn(el, '记忆图谱').props.onClick(); el = await R.settle();
  assert.equal(root(el).props['data-page'], 'map');
  for (const hook of HOOKS) {
    if (byClass(el, 'pm-page').length === 0) { navBtn(el, '记忆图谱').props.onClick(); el = await R.settle(); }
    const row = nodes(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(hook))[0];
    assert.ok(row, hook); row.props.onClick(); el = await R.settle();
    for (const [hh, scene] of SCENES) {
      R.setNow(2026, 11, 21, hh); R.tickTimer(); el = R.render();
      assert.equal(root(el).props['data-page'], 'book', hook);
      assert.equal(root(el).props['data-scene'], scene, hook + ' ' + scene);
      const air = byClass(el, 'pl-air'); assert.equal(air.length, 1, hook + ' ' + scene + ' 单层 pl-air');
      assert.equal(air[0].props['aria-hidden'], true);
      const land = byClass(air[0], 'pl-land'); assert.equal(land.length, 1);
      assert.equal(nodes(el, (e) => e.props && e.props.className === 'pl-land').length, 1);
      const art = byClass(land[0], 'pl-art'); assert.equal(art.length, 1);
      assert.deepEqual({ type: art[0].type, src: art[0].props.src, alt: art[0].props.alt, draggable: art[0].props.draggable }, { type: 'img', src: '/perch/assets?name=feather.webp', alt: '', draggable: false }, hook + ' ' + scene + ' 浮羽原图不随场景替换');
      assert.equal(featherImgs(el).length, 1, hook + ' ' + scene + ' 不重复叠图/不残留 map feather');
    }
  }
  byClass(el, 'pf-brand')[0].props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home'); assert.equal(root(el).props['data-page'], undefined);
  assert.equal(root(el).props['data-scene'], 'lake'); assert.equal(byClass(el, 'pl-air').length, 0);
});

test('渲染：map 根 data-page=map、atmosphere 为 null（无 .pl-air/.pl-land）；MapView 独立 feather 构图保留，随四时段只换光', async () => {
  const R = rig();
  let el = await R.settle();
  btn(el, '记忆图谱').props.onClick(); el = await R.settle();
  assert.equal(root(el).props['data-page'], 'map'); assert.equal(root(el).props['data-scene'], 'day');
  const frame = byClass(el, 'pm-frame'); assert.equal(frame.length, 1);
  const art = byClass(frame[0], 'feather'); assert.equal(art.length, 1);
  assert.equal(art[0].props.className, 'art feather pm-art');
  const index = byClass(frame[0], 'pm-index'); assert.equal(index.length, 1);
  assert.equal(index[0].props.children[0].props.className, 'art feather pm-art', 'feather 仍是 pm-index 首个子节点（几何布局未改）');
  assert.equal(featherImgs(el).length, 1); assert.equal(featherImgs(art[0]).length, 1);
  assert.equal(featherImgs(el)[0].props.alt, ''); assert.equal(featherImgs(el)[0].props.draggable, false);
  assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pl-land').length, 0); assert.equal(byClass(el, 'pl-art').length, 0, 'atmosphere(map) 返回 null，不叠第二层');
  for (const [hh, scene] of SCENES) {
    R.setNow(2026, 11, 21, hh); R.tickTimer(); el = R.render();
    assert.equal(root(el).props.className, 'perch-app ph-first');
    assert.equal(root(el).props['data-page'], 'map'); assert.equal(root(el).props['data-scene'], scene);
    assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pl-land').length, 0); assert.equal(byClass(el, 'pl-art').length, 0);
    assert.equal(nodes(el, (e) => e.type === 'img' && /\.webp$/.test(String(e.props.src))).length, 1, scene + ' 仅 MapView 自己的一张 feather');
    assert.equal(featherImgs(el)[0].props.src, '/perch/assets?name=feather.webp');
    assert.equal(byClass(el, 'pm-frame').length, 1); assert.equal(byClass(el, 'pm-row').length, 4); assert.equal(byClass(el, 'perch-map-graph').length, 1);
  }
});

test('样式：light.css 尾部 book 压暗/双向遮罩/构图与四时段 --glint、map 浮羽 --feather-filter 随光保留；单一 style、根限定、ui-034 data-scene 限定仍在', async () => {
  const R = rig();
  await R.settle();
  assert.equal(R.created.length, 1);
  const st = R.created[0]; assert.equal(st.attrs['data-perch-ui'], '');
  const css = R.css();
  assert.ok(client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'));
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单一 data-perch-ui');
  const marker = '.perch-app[data-scene]{--air:117 191 201';
  const at = css.indexOf(marker); assert.ok(at > 0);
  assert.ok(css.indexOf('.perch-app.ph-late .lt-steps{padding-left:20px}}') < at, 'light.css 追加在 LATE_CSS 尾部（所有旧 CSS 之后）');
  const light = css.slice(at);
  const glints = { dawn: '255 205 158', day: '226 248 225', dusk: '255 178 113', lake: '122 227 215' };
  const airs = { dawn: '154 209 205', day: '106 196 224', dusk: '207 139 156', lake: '90 138 185' };
  for (const s of ['dawn', 'day', 'dusk', 'lake']) assert.ok(light.includes(`.perch-app[data-scene="${s}"]{--air:${airs[s]};--glint:${glints[s]}}`), s + ' 色光变量');
  assert.ok(light.includes('.perch-app.ph-first[data-page="book"] .pl-art{object-position:72% center}'), '保留羽毛构图（定位 72%）');
  assert.ok(light.includes('.perch-app.ph-first[data-page="book"] .pl-land:before{background:rgb(var(--glint) / .27)}'), '始终压暗：色光 27% 随 --glint');
  assert.ok(light.includes('.perch-app.ph-first[data-page="book"] .pl-land:after{background:linear-gradient(90deg,#071627e6 5%,#071627cf 72%,#07162797),linear-gradient(#07162788,transparent 46%,#071627a0)}'), '双向遮罩：横向+纵向压暗');
  const b850 = cssBlock(light, '@container perchpage (max-width:850px){');
  assert.ok(b850.includes('.perch-app.ph-first[data-page="today"] .pl-land:after,.perch-app.ph-first[data-page="book"] .pl-land:after{background:linear-gradient(#071627ee,#071627c9 33%,#071627da 70%,#071627f5)}'), '≤850 窄屏 book 纵向深罩保留');
  assert.ok(light.includes('.perch-app.ph-first[data-page="map"] .pm-frame .feather img{filter:var(--feather-filter,none);transition:filter var(--airtime)}'));
  const filters = { dawn: 'sepia(.26) brightness(1.09)', day: 'brightness(1.14) saturate(.92)', dusk: 'sepia(.54) saturate(1.15)' };
  for (const s of Object.keys(filters)) assert.ok(light.includes(`.perch-app.ph-first[data-scene="${s}"]{--feather-filter:${filters[s]}}`), s + ' 浮羽滤镜');
  assert.ok(!light.includes('[data-scene="lake"]{--feather-filter'), 'lake 不覆写，回落 var(--feather-filter,none)');
  assert.ok(light.includes('.perch-app[data-scene][data-light="lite"] .pm-frame .feather img{filter:none}'), '轻量模式关滤镜');
  assert.ok(light.includes('.perch-app[data-scene][data-light="lite"] .pl-land:before{display:none}'), '轻量模式去色光叠层');
  for (const s of ['.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;', '.perch-app.ph-late[data-scene] .pl-mast:before{', '.perch-app.ph-late[data-scene] .pl-side{', '.perch-app.ph-late[data-scene] .pl-brand,', '.perch-app.ph-late[data-scene] .pl-brand .pl-bird{', '.perch-app.ph-late[data-scene] .pl-mast button:focus-visible']) assert.ok(light.includes(s), 'ui-034 限定仍在：' + s);
  for (const bad of ['.perch-app.ph-late .pl-mast{', '.perch-app.ph-late .pl-mast:before{', '.perch-app.ph-late .pl-side{', '.perch-app.ph-late .pl-brand,', '.perch-app.ph-late .pl-brand{', '.perch-app.ph-late .pl-brand .pl-bird{', '.perch-app.ph-late .pl-mast button:focus-visible']) assert.ok(!light.includes(bad), '未限定旧壳规则残留：' + bad);
  const flat = light.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 50, '全量规则确实被扫描（含 light.css 尾部）: ' + rules);
  R.disposeStyle(); assert.equal(st.removed, true, '卸载同清理 style');
});
