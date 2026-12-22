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
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => nodes(el, (e) => e.type === 'button' && text(e.props.children) === label)[0] || null;
const navBtn = (el, label) => { const nav = byClass(el, 'pf-nav')[0]; assert.ok(nav, 'pf-nav 存在'); return btn(nav, label); };
const root = (el) => byClass(el, 'perch-app')[0];
const cal = (el) => text(byClass(el, 'rd-cal-date')[0]);
const art = (el) => byClass(el, 'pl-art').map((e) => e.props.src);
const dayBody = (date) => ({ body: '正文 ' + date, epistemic: 'fact', truncated: false, ts: date + 'T01:00:00.000Z' });
const makeToday = (date, over = {}) => ({
  ok: true, state: 'ready', coverage: 'complete',
  range: { date, timeZone: 'UTC', start: date + 'T00:00:00.000Z', end: date + 'T23:59:59.999Z' },
  items: [{ id: 'ev-' + date, ts: date + 'T01:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her' } }],
  ...over,
});

/* 迷你 hooks 运行时：整机加载 client.js 并注册 PerchApp；时钟/事件/定时器都可由测试推进。 */
function rig(opts = {}) {
  let nowMs = opts.now == null ? new Date(2026, 11, 20, 15, 0, 0).getTime() : opts.now;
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
  const states = new Map(), comps = {};
  const fakeReact = { Fragment: Symbol('Fragment'), createElement: h,
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); } };
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      if (el.type.name) comps[el.type.name] = el.type;
      rendered.add(el.type);
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d; const changed = !p || !d || p.d.length !== d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props };
    if (el.type === 'img' && props.ref && typeof props.ref === 'object') { const st = { src: props.src, style: {}, closest: () => null }; props.ref.current = st; props.__img = st; }
    if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const sweep = () => { for (const [t, s] of states) if (!rendered.has(t)) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } };
  const renderRoot = (comp, props) => { rendered = new Set(); const out = node(h(comp, props)); sweep(); return out; };

  const calls = [], todayCalls = [];
  const bodies = opts.bodies || {};
  let todayImpl = opts.todayImpl || ((date) => resJ(makeToday(date)));
  async function defaultFetch(url) {
    const u = new URL('http://x' + url), p = u.pathname;
    calls.push({ path: p, url });
    if (p === '/perch/api/entry') return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return resJ({ ok: true, compatible: true, missing: [], message: '' });
    if (p === '/perch/api/today') { const date = u.searchParams.get('date'); todayCalls.push({ date, tz: u.searchParams.get('tz'), url }); return todayImpl(date, u); }
    if (p === '/perch/api/bodies') {
      if (opts.bodiesFail) return resJ({ ok: false, reason: 'read-failed' }, 500);
      const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean);
      const items = ids.map((id) => { if (bodies[id]) return { id, ...bodies[id] }; const m = /^ev-(\d{4}-\d{2}-\d{2})$/.exec(id); return m ? { id, ...dayBody(m[1]) } : null; }).filter(Boolean);
      return resJ({ ok: true, items, missing: ids.filter((id) => !items.some((it) => it.id === id)) });
    }
    if (p === '/perch/api/overview') return resJ({ ok: true, overview: { events: 0, byAction: {}, noAction: 0, firstTs: null, lastTs: null } });
    if (p === '/perch/api/revisions') return resJ({ ok: true, revisions: [] });
    if (p === '/perch/api/memory-status') return resJ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} });
    if (p === '/perch/api/catalog') return resJ({ ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
    if (p === '/perch/api/graph') return resJ({ ok: true, range: { date: '2026-12-20', timeZone: 'UTC', start: '2026-12-20T00:00:00.000Z', end: '2026-12-21T00:00:00.000Z' }, stats: { totalNodes: 0, totalEdges: 0, byKind: {}, byEdgeKind: {} }, nodes: [], edges: [], truncated: false });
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
    sandbox, doc, win, timers, created, disposers, states, comps, api, calls, todayCalls,
    render: () => renderRoot(main.c, { api }),
    async settle(n = 6) { let out = R.render(); for (let i = 0; i < n; i += 1) { await tick(); out = R.render(); } return out; },
    setNow(y, m, d, hh, mm) { nowMs = new Date(y, m, d, hh, mm, 0).getTime(); },
    tickTimer() { const t = timers.list[timers.list.length - 1]; assert.ok(t, '已有计时器'); t.fn(); },
    fireDoc(name) { for (const fn of [...(docEv.get(name) || [])]) fn(); },
    fireWin(name) { for (const fn of [...(winEv.get(name) || [])]) fn(); },
    disposeStyle() { styleDisposer(); },
    unmount() { rendered = new Set(); sweep(); },
    css: () => created.map((e) => e.textContent).join(''),
  };
  return R;
}
const enterToday = async (R) => { let el = await R.settle(); btn(el, '今天').props.onClick(); return R.settle(); };
const finishArt = (R, el) => { for (const img of byClass(el, 'pl-art')) { if (img.props.onLoad && img.props.ref && img.props.ref.current) img.props.onLoad({ currentTarget: img.props.ref.current }); } return R.render(); };
function cssBlock(css, marker) {
  const i = css.indexOf(marker); assert.ok(i >= 0, '缺少 ' + marker);
  let j = css.indexOf('{', i), depth = 1; const start = j + 1;
  for (j += 1; j < css.length && depth > 0; j += 1) { if (css[j] === '{') depth += 1; else if (css[j] === '}') depth -= 1; }
  return css.slice(start, j - 1);
}

test('静态：FirstShell 接 data-page/data-scene/atmosphere；TodayView 复用 useLight(date) 与 fetchToday/seq；ui-031 pf-brand 外壳保留；ui-032 已落地后批壳不回流首批', () => {
  const first = client.slice(client.indexOf('function FirstShell(props) {'), client.indexOf('const LATE_CSS ='));
  assert.ok(first.includes("const scene = useLight('scene');"));
  assert.ok(first.includes("'data-scene': scene"));
  assert.ok(first.includes("'data-page': props.page === 'today' || props.page === 'map' ? props.page : 'book'"));
  assert.ok(first.includes('atmosphere(props.page, scene)'));
  assert.ok(first.includes("className: 'pf-brand', onClick: () => go('home')"), 'ui-031：pf-brand 是原字标按钮外壳');
  assert.ok(!/pl-home|pl-brand|polish/.test(first), '首批壳不出现后批 pl-home/pl-brand：返回首页由 pf-brand 承担');
  const today = client.slice(client.indexOf('function TodayView(props) {'), client.indexOf('const OV_ACTIONS'));
  assert.ok(today.includes("const todayStr = useLight('date');") && today.includes('const [pinned, pin] = useState(null);') && today.includes('const date = pinned || todayStr;'));
  assert.ok(today.includes('const jump = delta => { const next = moveDay(date, delta); pin(next === todayStr ? null : next); };'));
  assert.ok(!/setDate\(/.test(today) && !/ymd\(new Date\(\)\)/.test(today), '旧的本地日期 state/现读 today 已退出');
  assert.ok(today.includes('api.fetchToday(date, localTz())') && today.includes('if (!alive || seq.current !== mine) return;'));
  assert.ok(today.includes('deniedOf(r)') && today.includes('rdTodayBody(b, it)') && today.includes('rdEvidence(b.epistemic)'));
  assert.ok(today.includes("pinned !== null ? h('button', { type: 'button', className: 'textlink rd-today-back', onClick: () => pin(null) }, '回到今天') : null"));
  const late = client.slice(client.indexOf('function LateShell(props) {'), client.indexOf('return {\n      inject'));
  assert.ok(late.includes("const scene = useLight('scene');") && late.includes("'data-scene': scene") && late.includes('atmosphere(props.page, scene)'), 'ui-032 已落地：LateShell 接共享时钟与湖畔环境光');
  assert.ok(late.includes("className: 'pl-home'") && late.includes("className: 'pl-brand'") && late.includes('wordmark.svg') && !late.includes('pf-brand'), 'ui-032 已落地：LateShell 用正式字标与常显返回首页，首批 pf-brand 不混入');
  assert.ok(!late.includes('栖木') && !late.includes('pl-bird'), '旧内联鸟标与拼接文字已移除');
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单一 data-perch-ui style');
});

test('FirstShell：today/map/book 根 data-page/data-scene 与 atmosphere；湖畔随真实时段；map 无叠加、阅读页用 feather；首页不回归', async () => {
  const R = rig({ now: new Date(2026, 11, 20, 15, 0).getTime() });
  let el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home');
  assert.equal(root(el).props['data-page'], undefined); assert.equal(byClass(el, 'pl-air').length, 0);
  el = await enterToday(R);
  assert.equal(root(el).props.className, 'perch-app ph-first');
  assert.equal(root(el).props['data-page'], 'today'); assert.equal(root(el).props['data-scene'], 'day');
  const air = byClass(el, 'pl-air'); assert.equal(air.length, 1); assert.equal(air[0].props['aria-hidden'], true); assert.equal(byClass(air[0], 'pl-land').length, 1);
  const imgs = byClass(air[0], 'pl-art'); assert.equal(imgs.length, 1); assert.equal(imgs[0].type, 'img'); assert.equal(imgs[0].props.src, '/perch/assets?name=day.webp'); assert.equal(imgs[0].props.alt, '');
  // 真实时段 dawn/day/dusk/lake（今天页，湖畔图跟着换）
  for (const [hh, mm, scene, file] of [[17, 30, 'dusk', 'dusk'], [19, 0, 'lake', 'lake'], [6, 0, 'dawn', 'dawn'], [8, 0, 'day', 'day']]) {
    R.setNow(2026, 11, 21, hh, mm); R.tickTimer(); el = R.render();
    assert.equal(root(el).props['data-scene'], scene, hh + ':' + mm); assert.equal(root(el).props['data-page'], 'today'); assert.equal(art(el)[0], '/perch/assets?name=' + file + '.webp', scene + ' 湖畔原画');
  }
  el = finishArt(R, el); assert.equal(art(el).length, 1, '切景加载完成后只留一张');
  // 进入记忆图谱（map）：根仍有 scene，但不叠湖畔 atmosphere
  navBtn(el, '记忆图谱').props.onClick(); el = await R.settle();
  assert.equal(root(el).props['data-page'], 'map'); assert.equal(root(el).props['data-scene'], 'day'); assert.equal(byClass(el, 'pl-air').length, 0, 'map：atmosphere 返回 null'); assert.equal(art(el).length, 0);
  assert.equal(nodes(el, (e) => e.type === 'img' && e.props.src === '/perch/assets?name=feather.webp').length, 1, 'MapView 自己的 feather 不受影响');
  // 四个阅读页 → book + feather 氛围图
  for (const hook of ['perch-map-overview', 'perch-map-relations', 'perch-map-status', 'perch-map-entities']) {
    if (byClass(el, 'pm-page').length === 0) { navBtn(el, '记忆图谱').props.onClick(); el = await R.settle(); }
    const row = nodes(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(hook))[0];
    assert.ok(row, hook); row.props.onClick(); el = await R.settle();
    assert.equal(root(el).props['data-page'], 'book', hook); assert.equal(root(el).props['data-scene'], 'day', hook);
    assert.equal(byClass(el, 'pl-air').length, 1, hook + ' pl-air'); assert.deepEqual(art(el), ['/perch/assets?name=feather.webp'], hook + ' 阅读页氛围用 feather（与时段无关）');
    assert.equal(byClass(el, 'pf-logo').length, 1, '顶栏仍是原字标 img'); assert.equal(byClass(el, 'pf-brand').length, 1, 'ui-031：字标包在 pf-brand 按钮里'); assert.equal(byClass(el, 'pf-brand')[0].type, 'button');
    navBtn(el, '记忆图谱').props.onClick(); el = await R.settle();
  }
  // 首页不回归：无壳无氛围
  navBtn(el, '首页').props.onClick(); el = await R.settle();
  assert.equal(root(el).props.className, 'perch-app ph-home'); assert.equal(root(el).props['data-page'], undefined); assert.equal(root(el).props['data-scene'], 'day');
  assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pf-head').length, 0);
});

test('TodayView：初始跟随今天；前一天/后一天保留所选日期；手动翻回当天与「回到今天」恢复跟随', async () => {
  const R = rig({ now: new Date(2026, 11, 20, 15, 0).getTime() });
  const tc = () => R.todayCalls.map((c) => c.date);
  let el = await enterToday(R);
  assert.deepEqual(tc(), ['2026-12-20']); assert.ok(R.todayCalls[0].url.includes('date=2026-12-20') && R.todayCalls[0].url.includes('tz=') && R.todayCalls[0].tz);
  assert.equal(root(el).props['data-page'], 'today'); assert.equal(cal(el), '2026年12月20日'); assert.equal(btn(el, '回到今天'), null, '跟随态不显示回到今天');
  assert.ok(text(el).includes('正文 2026-12-20'));
  // 前一天 → 手动历史：保留所选日期
  btn(el, '前一天').props.onClick(); el = await R.settle();
  assert.deepEqual(tc(), ['2026-12-20', '2026-12-19']); assert.equal(cal(el), '2026年12月19日'); assert.ok(btn(el, '回到今天')); assert.ok(text(el).includes('正文 2026-12-19'));
  // 跨午夜：历史查看态不跟随、不重取
  R.setNow(2026, 11, 21, 0, 1); R.tickTimer(); el = await R.settle();
  assert.deepEqual(tc(), ['2026-12-20', '2026-12-19'], '历史态跨午夜保持所选日期不重取'); assert.equal(cal(el), '2026年12月19日'); assert.ok(text(el).includes('正文 2026-12-19'));
  // 后一天 → 12-20（仍是手动历史），再后一天 → 12-21 === 当前 todayStr → 自动恢复跟随（不留 pinned）
  btn(el, '后一天').props.onClick(); el = await R.settle(); assert.equal(cal(el), '2026年12月20日'); assert.ok(btn(el, '回到今天'), '12-20 仍是历史查看');
  btn(el, '后一天').props.onClick(); el = await R.settle();
  assert.deepEqual(tc(), ['2026-12-20', '2026-12-19', '2026-12-20', '2026-12-21']);
  assert.equal(cal(el), '2026年12月21日'); assert.equal(btn(el, '回到今天'), null, '手动翻回当天即恢复跟随');
  assert.ok(text(el).includes('正文 2026-12-21'));
  // 证明确实跟随：跨午夜自动进 12-22
  R.setNow(2026, 11, 22, 0, 5); R.tickTimer(); el = await R.settle();
  assert.equal(tc().at(-1), '2026-12-22'); assert.equal(cal(el), '2026年12月22日'); assert.ok(text(el).includes('正文 2026-12-22'));
  // 「回到今天」：历史 → 回到当前 today 并恢复跟随
  btn(el, '前一天').props.onClick(); el = await R.settle(); assert.equal(cal(el), '2026年12月21日'); assert.ok(btn(el, '回到今天'));
  btn(el, '回到今天').props.onClick(); el = await R.settle();
  assert.equal(cal(el), '2026年12月22日'); assert.equal(btn(el, '回到今天'), null); assert.ok(text(el).includes('正文 2026-12-22'));
  R.setNow(2026, 11, 23, 0, 5); R.tickTimer(); el = await R.settle(); assert.equal(tc().at(-1), '2026-12-23'); assert.equal(cal(el), '2026年12月23日');
  // 手动翻回当天（另一条：前→后）：先把 pinned 置 12-22，再回 12-23 === todayStr
  btn(el, '前一天').props.onClick(); el = await R.settle(); assert.ok(btn(el, '回到今天'));
  btn(el, '后一天').props.onClick(); el = await R.settle(); assert.equal(btn(el, '回到今天'), null);
  R.setNow(2026, 11, 24, 0, 5); R.tickTimer(); el = await R.settle();
  assert.equal(tc().at(-1), '2026-12-24'); assert.equal(cal(el), '2026年12月24日', '翻回当天后随午夜前进');
});

test('跨午夜（跟随态）：23:59→00:01 自动进入新一天并重发 fetchToday(新日期, localTz)；首页切今天复用单一计时器，卸载释放', async () => {
  const R = rig({ now: new Date(2026, 11, 20, 23, 59).getTime() });
  let el = await R.settle();
  assert.equal(R.timers.list.length, 1); assert.equal(R.timers.list[0].ms, 30000); const firstTimer = R.timers.list[0].fn;
  el = await enterToday(R);
  assert.equal(R.timers.list.length, 1, '切到今天不另起计时器'); assert.deepEqual(R.timers.cleared, [], '首页→今天不释放共享计时器'); assert.equal(R.timers.list[0].fn, firstTimer);
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20']);
  assert.equal(root(el).props['data-scene'], 'lake'); assert.equal(cal(el), '2026年12月20日');
  R.setNow(2026, 11, 21, 0, 1); R.tickTimer(); el = await R.settle();
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-21'], '跨午夜自动重取新一天');
  assert.equal(R.todayCalls[1].tz, R.todayCalls[0].tz, '沿用同一 localTz');
  assert.ok(R.todayCalls[1].url.includes('date=2026-12-21') && R.todayCalls[1].url.includes('tz='));
  assert.equal(cal(el), '2026年12月21日'); assert.equal(btn(el, '回到今天'), null);
  assert.ok(text(el).includes('正文 2026-12-21') && !text(el).includes('正文 2026-12-20'));
  assert.equal(root(el).props['data-scene'], 'lake'); assert.equal(art(el)[0], '/perch/assets?name=lake.webp');
  assert.equal(R.timers.list.length, 1, '仍只有一个计时器'); assert.deepEqual(R.timers.cleared, []);
  // hidden 时不更新；恢复可见立即补到新一天（同一共享时钟驱动 scene + date）
  R.doc.hidden = true; R.setNow(2026, 11, 22, 0, 1); R.tickTimer(); el = await R.settle();
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-21'], 'hidden 时 timer 不更新');
  R.doc.hidden = false; R.fireDoc('visibilitychange'); el = await R.settle();
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-21', '2026-12-22'], '恢复可见立即补到新一天');
  assert.equal(cal(el), '2026年12月22日');
  // 最后一个订阅卸载才释放共享计时器
  assert.deepEqual(R.timers.cleared, []);
  R.unmount(); assert.deepEqual(R.timers.cleared, [1], '全部卸载后释放计时器');
});

test('跨午夜（历史态）：保留所选日期不重取；窗外湖畔场景仍随真实时刻切换；回到今天后跟随新一天', async () => {
  const R = rig({ now: new Date(2026, 11, 20, 15, 0).getTime() });
  let el = await enterToday(R);
  btn(el, '前一天').props.onClick(); el = await R.settle();
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-19']);
  assert.equal(root(el).props['data-scene'], 'day'); assert.equal(art(el)[0], '/perch/assets?name=day.webp');
  // 真实时间 17:30 → dusk：历史日期不变，不触发日期重取；光换 dusk
  R.setNow(2026, 11, 20, 17, 30); R.tickTimer(); el = await R.settle();
  assert.equal(root(el).props['data-scene'], 'dusk'); assert.equal(art(el)[0], '/perch/assets?name=dusk.webp');
  assert.equal(cal(el), '2026年12月19日'); assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-19'], '场景变化不重取日期');
  // 跨午夜到 12-21 00:01 → lake；历史仍 12-19、不重取、正文保持
  R.setNow(2026, 11, 21, 0, 1); R.tickTimer(); el = await R.settle();
  assert.equal(root(el).props['data-scene'], 'lake'); assert.equal(art(el)[0], '/perch/assets?name=lake.webp');
  assert.equal(cal(el), '2026年12月19日'); assert.ok(text(el).includes('正文 2026-12-19'));
  assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-19'], '历史态跨午夜不重取');
  // 真实时间次日 06:00 → dawn，历史仍是 12-19
  R.setNow(2026, 11, 21, 6, 0); R.tickTimer(); el = await R.settle();
  assert.equal(root(el).props['data-scene'], 'dawn'); assert.equal(art(el)[0], '/perch/assets?name=dawn.webp');
  assert.equal(cal(el), '2026年12月19日'); assert.deepEqual(R.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-19']);
  // 回到今天 → 新 today 12-21（当前真实日），场景 dawn
  btn(el, '回到今天').props.onClick(); el = await R.settle();
  assert.equal(cal(el), '2026年12月21日'); assert.equal(R.todayCalls.at(-1).date, '2026-12-21');
  assert.ok(text(el).includes('正文 2026-12-21')); assert.equal(root(el).props['data-scene'], 'dawn');
  // 回到今天后继续跟随：下一午夜自动进 12-22
  R.setNow(2026, 11, 22, 0, 5); R.tickTimer(); el = await R.settle();
  assert.equal(cal(el), '2026年12月22日'); assert.equal(R.todayCalls.at(-1).date, '2026-12-22');
});

test('迟到保护：旧日期响应迟到被 seq 丢弃；跨午夜前旧请求迟到不覆盖新一天', async () => {
  // 旧日期迟到
  const p1 = [];
  const A = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), todayImpl: (date) => new Promise((resolve) => p1.push({ date, resolve })) });
  let el = await enterToday(A);
  assert.deepEqual(A.todayCalls.map((c) => c.date), ['2026-12-20']);
  btn(el, '后一天').props.onClick(); el = await A.settle();
  assert.deepEqual(A.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-21']);
  p1[1].resolve(resJ(makeToday('2026-12-21'))); el = await A.settle();
  assert.ok(text(el).includes('正文 2026-12-21'));
  p1[0].resolve(resJ(makeToday('2026-12-20'))); el = await A.settle();
  assert.ok(text(el).includes('正文 2026-12-21') && !text(el).includes('正文 2026-12-20'), '旧日期迟到响应被丢弃');
  assert.equal(cal(el), '2026年12月21日');
  // 跨午夜前请求迟到
  const p2 = [];
  const B = rig({ now: new Date(2026, 11, 20, 23, 59).getTime(), todayImpl: (date) => new Promise((resolve) => p2.push({ date, resolve })) });
  el = await enterToday(B);
  assert.deepEqual(B.todayCalls.map((c) => c.date), ['2026-12-20']);
  B.setNow(2026, 11, 21, 0, 1); B.tickTimer(); el = await B.settle();
  assert.deepEqual(B.todayCalls.map((c) => c.date), ['2026-12-20', '2026-12-21']);
  p2[1].resolve(resJ(makeToday('2026-12-21'))); el = await B.settle();
  assert.ok(text(el).includes('正文 2026-12-21'));
  p2[0].resolve(resJ(makeToday('2026-12-20'))); el = await B.settle();
  assert.ok(text(el).includes('正文 2026-12-21') && !text(el).includes('正文 2026-12-20'), '旧午夜请求迟到不覆盖新一天');
  assert.equal(cal(el), '2026年12月21日'); assert.equal(btn(el, '回到今天'), null);
});

test('既有功能不回归：EP/系统转写/普通对话原样、partial、empty、失败与 denied、日期按钮与只读', async () => {
  const BODIES = {
    e1: { body: '事实正文', epistemic: 'fact', truncated: true, ts: '2026-12-20T01:00:00.000Z', source: { kind: 'her', channel: 'qq' } },
    e2: { body: '转述正文', epistemic: 'relay', truncated: false, ts: '2026-12-20T02:00:00.000Z', source: { kind: 'world', channel: 'web' } },
    e3: { body: '推测正文', epistemic: 'inference', truncated: false, ts: '2026-12-20T03:00:00.000Z', source: { kind: 'other' } },
    s1: { body: 'wake-opportunity 2026-12-20#0', epistemic: 'fact', truncated: false, ts: '2026-12-20T04:00:00.000Z', source: { kind: 'system', channel: 'sched' } },
    s2: { body: 'sched:夜间整理', epistemic: 'fact', truncated: false, ts: '2026-12-20T05:00:00.000Z', source: { kind: 'system' } },
    z1: { body: 'wake:opportunity: 普通对话原样', epistemic: 'fact', truncated: false, ts: '2026-12-20T06:00:00.000Z', source: { kind: 'her' } },
  };
  const items = ['e1', 'e2', 'e3', 's1', 's2', 'z1'].map((id) => ({ id, ts: BODIES[id].ts }));
  const R = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), bodies: BODIES, todayImpl: (date) => resJ({ ok: true, state: 'ready', coverage: 'partial', range: { date, timeZone: 'UTC' }, items }) });
  let el = await enterToday(R);
  const out = text(el);
  for (const s of ['事实', '转述', '推测', '事实正文', '转述正文', '推测正文', '仅显示部分原文', '记录不完整，可能遗漏', '系统记录', '对话', '看见']) assert.ok(out.includes(s), s);
  assert.ok(out.includes('给了她一次自己开口的时间（第 1 次）'), '系统协议转写');
  assert.ok(out.includes('排好了这一天的安排'));
  assert.ok(out.includes('wake:opportunity: 普通对话原样'), '普通对话不被写成系统记录');
  assert.ok(!out.includes('wake-opportunity 2026-12-20#0') && !out.includes('sched:夜间整理'), '系统协议原文不外露');
  assert.equal(byClass(el, 'rd-log').length, 6);
  const notice = nodes(el, (e) => e.type === 'p' && e.props.role === 'status');
  assert.equal(notice.length, 1); assert.equal(text(notice[0]), '记录不完整，可能遗漏');
  assert.equal(nodes(el, (e) => ['input', 'textarea', 'select'].includes(e.type)).length, 0, '今天页只读');
  for (const label of ['返回首页', '记忆图谱', '前一天', '后一天']) assert.ok(btn(el, label), '按钮 ' + label);
  assert.equal(btn(el, '回到今天'), null);
  // 空态：今天 / 历史日文案
  const E = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), todayImpl: (date) => resJ({ ok: true, state: 'no-visible', coverage: 'complete', range: { date, timeZone: 'UTC', start: 's', end: 'e' }, items: [] }) });
  let ee = await enterToday(E);
  assert.ok(text(byClass(ee, 'rd-empty')[0]).includes('今天没有可看的记录'));
  btn(ee, '前一天').props.onClick(); ee = await E.settle();
  assert.ok(text(byClass(ee, 'rd-empty')[0]).includes('这一天没有可看的记录'));
  assert.ok(btn(ee, '回到今天'), '历史空态仍可回到今天');
  // 失败与 denied 分开
  const F = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), todayImpl: () => resJ({ ok: false, reason: 'read-failed' }, 500) });
  const fe = await enterToday(F);
  assert.ok(text(fe).includes('今天的记录没读出来，稍后再试') && !text(fe).includes('现在不能看这些'));
  for (const [status, reason] of [[401, 'unauthenticated'], [403, 'forbidden']]) {
    const D = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), todayImpl: () => resJ({ ok: false, reason }, status) });
    const de = await enterToday(D);
    assert.ok(text(de).includes('现在不能看这些'), reason); assert.ok(!text(de).includes(reason) && !text(de).includes('事实正文'));
  }
  // bodies 失败 → 通用失败态（不带出旧正文/空态文案）
  const BF = rig({ now: new Date(2026, 11, 20, 15, 0).getTime(), bodiesFail: true });
  const fb = await enterToday(BF);
  assert.ok(text(fb).includes('今天的记录没读出来，稍后再试'));
  assert.ok(!text(fb).includes('正文 2026-12-20') && !text(fb).includes('今天没有可看的记录'));
});

test('样式：单一 data-perch-ui style、全部 .perch-app 根限定；today 文字栏/≤850 纵向深罩/左侧深蓝渐淡规则在 LATE_CSS 尾部且不重复；卸载移除', async () => {
  const R = rig({ now: new Date(2026, 11, 20, 15, 0).getTime() });
  let el = await R.settle();
  assert.equal(R.created.length, 1); const st = R.created[0];
  assert.equal(st.attrs['data-perch-ui'], ''); assert.ok(R.css().length > 10000);
  el = await enterToday(R);
  assert.equal(root(el).props['data-page'], 'today'); assert.ok(root(el).props['data-scene']);
  assert.equal(R.created.length, 1, '进入今天页不再建第二个 style');
  const css = R.css();
  assert.ok(client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'));
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单一 data-perch-ui');
  // 关键规则
  const wide = '.perch-app.ph-first[data-page="today"] .rd-journal{width:min(48cqw,760px)}';
  assert.ok(css.includes(wide), 'today 文字栏 min(48cqw,760px)');
  assert.equal(client.split(wide).length, 2, 'today 文字栏规则只出现一次（ui-029 已追加，不重复）');
  // 容器查询在 SHELL_CSS 里也有一份（旧阅读页规则）；这里只看 light.css 尾部那一份
  const light = css.slice(css.indexOf('.perch-app[data-scene]{--air:117 191 201'));
  assert.ok(light.length > 1000 && light.length < css.length, '找到 light.css 尾部');
  const b850 = cssBlock(light, '@container perchpage (max-width:850px){');
  assert.ok(b850.includes('.perch-app.ph-first[data-page="today"] .rd-journal{width:100%}'), '≤850 文字栏占满');
  assert.ok(b850.includes('.perch-app.ph-first[data-page="today"] .pl-land:after,.perch-app.ph-first[data-page="book"] .pl-land:after{background:linear-gradient(#071627ee,#071627c9 33%,#071627da 70%,#071627f5)}'), '≤850 纵向深罩');
  assert.ok(!/linear-gradient\(90deg/.test(b850), '≤850 的 today/book 是纵向罩');
  assert.ok(b850.includes('.perch-app.ph-first[data-page="today"] .pl-art{object-position:76% 50%}'));
  const b1000 = cssBlock(light, '@container perchpage (max-width:1000px){');
  assert.ok(b1000.includes('.perch-app.ph-first[data-page="today"] .rd-journal{width:53cqw}'));
  assert.ok(b1000.includes('.perch-app.ph-first[data-page="today"] .pl-land:after{background:linear-gradient(90deg,#071627fd,#071627e0 42%,#071627be 59%,#07162777 68%,#07162724 78%),linear-gradient(#071627bd,transparent 40%,#07162777)}'));
  const shore = '.perch-app .pl-land:after{background:linear-gradient(90deg,#071627 0%,#071627ee 30%,#071627d2 48%,#071627b9 55%,#0716277a 62%,#07162736 69%,#07162712 78%),linear-gradient(#071627cb,transparent 28%,transparent 66%,#071627ae)}';
  assert.ok(css.includes(shore), '左侧深蓝向右渐淡默认罩');
  assert.ok(css.includes('.perch-app.ph-first[data-page="book"] .pl-land:after{'), 'book 遮罩'); assert.ok(css.includes('.perch-app.ph-first[data-page="map"] .pm-frame .feather img{'), 'map 浮羽滤镜');
  assert.ok(css.includes('.perch-app[data-scene="dawn"]{--air:154 209 205;--glint:255 205 158}') && css.includes('.perch-app[data-scene="lake"]{--air:90 138 185;--glint:122 227 215}'));
  // light.css 追加在 LATE_CSS 尾部（所有旧 CSS 之后）
  const lateEnd = css.indexOf('.perch-app.ph-late .lt-steps{padding-left:20px}}');
  assert.ok(lateEnd >= 0 && lateEnd < css.indexOf('.perch-app[data-scene]{--air:117 191 201') && css.indexOf('.perch-app[data-scene]{--air:117 191 201') < css.indexOf(wide), 'light.css 顺序在 LATE_CSS 尾部');
  // 根限定扫描（去掉 @media/@container/@keyframes 壳）
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 150, '规则扫描数 ' + rules);
  // 卸载清理
  R.disposeStyle(); assert.equal(st.removed, true, '卸载同清理 style');
});
