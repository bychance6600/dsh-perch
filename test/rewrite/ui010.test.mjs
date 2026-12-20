import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { apply } from '../../plugin/index.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const readBuf = (p) => readFileSync(new URL(p, import.meta.url));
const ASSETS = ['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'wordmark.svg', 'feather.webp'];
const A = '/perch/assets';
const client = read('../../plugin/client.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (d) => ({ ok: true, status: 200, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClass = (el, cls) => find(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const ask = (route, url, method = 'GET') => { const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = Buffer.isBuffer(c) ? c : String(c); } }; route.handler({ method, url }, res); return res; };

test('素材：6 个文件就位；webp 为合法 RIFF/WEBP；wordmark.svg 纯静态图形字标', () => {
  for (const n of ASSETS) assert.ok(readBuf('../../plugin/assets/' + n).length > 0, n + ' 存在且非空');
  for (const n of ['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'feather.webp']) {
    const b = readBuf('../../plugin/assets/' + n);
    assert.equal(b.subarray(0, 4).toString('latin1'), 'RIFF', n + ' RIFF');
    assert.equal(b.subarray(8, 12).toString('latin1'), 'WEBP', n + ' WEBP');
    assert.ok(b.readUInt32LE(4) + 8 <= b.length, n + ' RIFF 长度字段');
  }
  const s = read('../../plugin/assets/wordmark.svg');
  assert.ok(s.startsWith('<svg') && s.includes('xmlns="http://www.w3.org/2000/svg"'), 'SVG 命名空间');
  assert.ok(s.includes('viewBox="0 0 380 100"') && s.includes('#FFF3DC') && s.includes('<path'));
  const rest = s.replace('xmlns="http://www.w3.org/2000/svg"', '');
  assert.ok(!/https?:\/\//i.test(rest), '无外链');
  assert.ok(!/<script/i.test(s) && !/\son[a-z]+\s*=/i.test(s), '无脚本/事件属性');
  assert.ok(!/<foreignObject|<image|<iframe|<object|<embed|<text/i.test(s) && !/\shref\s*=|url\(\s*['"]?[^#)]|@import|@font-face/i.test(s), '无外部引用/不依赖字体');
});

function host() {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn) { const d = fn(); seen.disposers.push(d); return d; } };
  apply(ctx, {});
  return { seen, route: seen.routes.find((r) => r.path === A) };
}
test('路由：GET /perch/assets 6 个完整文件名 → 200 + MIME/cache/nosniff；exact 注册进 effect（34 条，清理）', () => {
  const { seen, route } = host();
  assert.equal(seen.routes.length, 34);
  assert.equal(route.kind, 'exact'); assert.equal(typeof route.handler, 'function');
  for (const n of ASSETS) {
    const res = ask(route, A + '?name=' + encodeURIComponent(n));
    assert.equal(res.statusCode, 200, n);
    assert.equal(res.headers['content-type'], n.endsWith('.svg') ? 'image/svg+xml' : 'image/webp', n + ' MIME');
    assert.equal(res.headers['cache-control'], 'public, max-age=86400');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(Buffer.isBuffer(res.body) && res.body.equals(readBuf('../../plugin/assets/' + n)), n + ' 内容即随包文件');
  }
  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.disposed, 34);
});
test('路由：缺失/未知/旧名/遍历 name → 400 bad-asset；非 GET → 405 Allow GET；异常 → 500 不抛；读失败分支 404', () => {
  const { route } = host();
  for (const u of [A, A + '?name=', A + '?name=unknown', A + '?name=../x', A + '?name=day.webp/../index', A + '?name=%2e%2e%2findex', A + '?name=DAY.WEBP', A + '?name=day', A + '?name=day.webp%00', A + '?name=lake', A + '?name=window.svg', A + '?name=feather.svg', A + '?name=lake.svg', A + '&name=day.webp']) {
    const res = ask(route, u);
    assert.equal(res.statusCode, 400, u);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: 'bad-asset' });
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', null]) {
    const res = ask(route, A + '?name=day.webp', method);
    assert.equal(res.statusCode, 405); assert.equal(res.headers.allow, 'GET'); assert.equal(res.body, undefined);
  }
  const boom = { statusCode: null, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { if (b !== undefined) this.body = String(b); } };
  assert.doesNotThrow(() => route.handler({ method: 'GET', get url() { throw new Error('x'); } }, boom));
  assert.equal(boom.statusCode, 500); assert.equal(JSON.parse(boom.body).reason, 'server-error');
  const idx = read('../../plugin/index.js');
  assert.ok(idx.includes("ASSET_NAMES = new Set(['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'wordmark.svg', 'feather.webp'])"));
  assert.ok(idx.includes("ASSET_TYPES = { webp: 'image/webp', svg: 'image/svg+xml' }"));
  assert.ok(idx.includes("readFileSync(new URL('./assets/' + name, import.meta.url))"));
  assert.ok(idx.includes("'perch: assets route'"));
  assert.match(idx, /catch \{ res\.statusCode = 404; res\.end\(\); return; \}/, '读文件失败 → 404');
});

test('client 静态：createPerchHome 一次创建 / 首页替换 / PerchArt 退出 / HOME_CSS 合入同一 style / 旧 CSS 与星图保留', () => {
  assert.ok(client.includes('function createPerchHome(React,asset) {'));
  assert.ok(client.includes("const PerchHome = createPerchHome(React, file => '/perch/assets?name=' + encodeURIComponent(file));"));
  assert.ok(client.includes("return h(PerchHome, { entry, busy, error, hostWarn, onContinue, setPage, stopText: STOP_TEXT });"));
  assert.ok(!client.includes('PerchArt') && !client.includes('artImg('), '旧 PerchArt 退出');
  assert.ok(client.includes('const HOME_CSS = `') && client.includes('const MAP_CSS = `') && client.includes('const READ_CSS =') && client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'), '同一 style 注入旧 CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS');
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单个 data-perch-ui style');
  assert.ok(client.includes('container:perchhome / size') && client.includes('@container perchhome (max-width:760px)') && client.includes('@container perchhome (max-width:320px)') && client.includes('@container perchhome (min-aspect-ratio:2/1)'));
  for (const s of ['.perch-app.ph-home{', '.perch-app.ph-home .ph-frame{', '.perch-app.ph-home .ph-view{', '.perch-app.ph-home .ph-logo{', '.perch-app.ph-home .ph-main{', '.perch-app.ph-home .ph-date{', '.perch-app.ph-home h1{', '.perch-app.ph-home .ph-action{', '.perch-app.ph-home p[role=alert]{']) assert.ok(client.includes(s), s);
  assert.ok(client.includes('object-position:76% 46%') && client.includes('grid-template-columns:minmax(0,1fr) minmax(0,1.15fr)'), '首页容器查询 + 其他页 CSS 原样');
  assert.ok(!/@font-face|fonts\.googleapis|\.woff/i.test(client), '不下载字体');
  assert.ok(client.includes('milestone: KIND_LABEL.milestone') && client.includes("group('milestone')"), 'milestone 分组');
  assert.ok(client.includes("milestone = n.kind === 'milestone'"));
  assert.ok(client.includes('if (milestone || n.node.ring === true)') && client.includes("ctx.strokeStyle = '#FFDA9E'"), '金环条件与色');
  assert.ok(client.includes('arc(p.sx, p.sy, s + 5') && client.includes('lineWidth = 1.1') && client.includes('globalAlpha = .26'), '金环半径/细描边/低 alpha 光晕');
  assert.ok(client.includes('@media (max-width:600px)') && client.includes('@media (prefers-reduced-motion:reduce)'));
  assert.ok(client.includes('overflow-wrap:anywhere') && client.includes('overflow-x:hidden') && client.includes('height:min(52vh,400px)'));
});

test('星图冻结：既有常量/投影/paint/数量/旋臂/相机原样在（只多金环绘制与 milestone 数据接入）', () => {
  const frozen = ['#071727', '#f6f3eb', '#c2e5dc', '#f3dbb3', '#d4d0e4', '#e9bfbe', '#fff1d8', '#e4f1ec', '#d8e5f6', '#e6dcf5', '#f0dce3', '#d0e9e2', '#f0dfb6', '#cedce5', 'dustPalette', 'starPalette', '.48', '.70', '.87', '.94', 'onArm = nr() < .62', 'Math.floor(rand() * 2)', 'radius * 1.95', '(.1 + radius * .045)', '2166136261', '16777619', 'pitch=.3', 'scale=1.16', '2.35', '1.55', '2.3', '5.2', '5.4', 'decor: true', 'prefers-reduced-motion', 'visibilitychange', "getContext('2d')", 'ResizeObserver'];
  for (const s of frozen) assert.ok(client.includes(s), s);
  const proj = client.slice(client.indexOf('function project(p)'), client.indexOf('function hit(x, y)')), paint = client.slice(client.indexOf('function paint()'), client.indexOf('function resize()'));
  assert.ok(proj.includes('Math.min(.415 * width, .62 * height) * scale / (1 - depth * .19)') && !proj.includes('.44') && !proj.includes('.66'), 'project .415/.62');
  assert.ok(paint.includes('const fov = Math.min(.44 * width, .66 * height) * scale'), 'paint fov .44/.66');
  assert.ok(client.includes("const BG = '#071727'") && client.includes('let rot=0,pitch=.3,orbit=0,scale=1.16'));
  assert.ok(client.includes("dustPalette = ['#f6f3eb', '#c2e5dc', '#f3dbb3', '#d4d0e4', '#e9bfbe']"));
  assert.ok(client.includes("starPalette = ['#fff1d8', '#e4f1ec', '#d8e5f6', '#e6dcf5', '#f0dce3', '#d0e9e2', '#f0dfb6', '#cedce5']"));
  for (const n of ['7600', '8500', '1400']) assert.ok(client.includes('i < ' + n + '; i += 1'), n);
  assert.ok(!client.includes('decor: false'));
});

test('静态：禁词/无 innerHTML/无外链/document.body；CSS 规则根限定 .perch-app（含 @container）', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.doesNotMatch(client, /}[.]perch-/);
  const B = boot(graph());
  const flat = B.css().replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 70, '规则确实被扫描 ' + rules);
});

const mem = (id, over = {}) => ({ id, kind: 'memory', ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say', ...over });
const MS = { id: 'milestone:first-memory', kind: 'milestone', label: '第一条记忆', quote: '原话', body: '原话', at: '2026-12-15T01:00:00.000Z', refs: ['m1'], milestoneKind: 'first-memory', ring: true };
const graph = (over = {}) => ({ ok: true, range: { date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' }, stats: { totalNodes: 0, totalEdges: 0, byKind: {}, byEdgeKind: {} }, nodes: [], edges: [], truncated: false, ...over });
const STOP = { 'swap-incomplete': '换个地方还没收拾好', 'stale-epoch': '会话状态变了，需要刷新', forbidden: '现在没权限打开', 'no-host-support': '这个宿主不支持打开会话' };

function boot(opt = {}) {
  const o = opt && opt.ok === true ? { g: opt } : opt;
  const entry = o.entry || { ok: true, mode: 'first', reason: 'no-binding' };
  const hostCompat = o.hostCompat || { ok: true, compatible: true, missing: [], message: '' };
  let captured, main = null;
  const strokes = [], styles = [], appended = [], disposers = [], comps = {}, timers = { intervals: [], cleared: [] };
  let nowMs = new Date(2026, 11, 19, o.nowHour == null ? 15 : o.nowHour, 0, 0).getTime();
  let entryCall = 0;
  class FakeDate extends Date { constructor(...a) { if (a.length === 0) super(nowMs); else super(...a); } static now() { return nowMs; } }
  const ctx2d = { strokeStyle: '', fillStyle: '', lineWidth: 1, globalAlpha: 1, createRadialGradient: () => ({ addColorStop() {} }), setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, fill() {}, arc() {}, stroke() { strokes.push(this.strokeStyle + '|' + this.lineWidth + '|' + this.globalAlpha); } };
  const canvas = { style: {}, width: 0, height: 0, getContext: () => ctx2d, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 520 }), addEventListener() {}, removeEventListener() {} };
  const sandbox = {
    window: { __ModuleLoader__: { load(def) { captured = def; } }, matchMedia: (q) => ({ media: q, matches: true, addEventListener() {} }) },
    document: { hidden: false, head: { appendChild(el) { appended.push(el); } }, createElement() { const el = { attrs: {}, textContent: '', removed: false, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }; styles.push(el); return el; }, addEventListener() {}, removeEventListener() {} },
    performance: { now: () => 0 }, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} },
    Date: FakeDate,
    setInterval: (fn, ms) => { timers.intervals.push({ fn, ms }); return timers.intervals.length; },
    clearInterval: (id) => { timers.cleared.push(id); },
  };
  vm.runInNewContext(client, sandbox);
  sandbox.fetch = async (url) => {
    if (url.startsWith('/perch/api/entry')) return resJ(Array.isArray(o.entries) ? o.entries[Math.min(entryCall++, o.entries.length - 1)] : entry);
    if (url.startsWith('/perch/api/host-compat')) return resJ(hostCompat);
    if (url.startsWith('/perch/api/graph?')) return resJ(o.g || graph());
    if (url.startsWith('/perch/api/bodies?')) return resJ({ ok: true, items: [], missing: [] });
    return resJ({ ok: false });
  };
  const states = new Map(); let cur = null, rendered = new Set(), homeProps = null;
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (typeof type === 'function' && type.name) comps[type.name] = type; if (type === 'canvas' && out.ref && typeof out.ref === 'object') out.ref.current = canvas; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn, label) { const d = fn(); disposers.push({ d, label }); return d; }, slots: { inject(n, cb) { return cb(); }, register(x, c) { if (x.name === 'main') main = { o: x, c }; return () => {}; } }, get(name) { return name === 'uiWorkspace' ? { openSession() { return true; } } : undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type); if (el.type.name === 'PerchHome') homeProps = el.props;
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const sweep = () => { for (const [t, s] of states) if (!rendered.has(t)) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } };
  const renderRoot = (el) => { rendered = new Set(); const out = node(el); sweep(); return out; };
  const render = () => renderRoot({ type: main.c, props: { api } });
  const settle = async (n = 4) => { let el = render(); for (let i = 0; i < n; i += 1) { await tick(); el = render(); } return el; };
  const resetHome = () => { const s = states.get(comps.PerchHome); if (s) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(comps.PerchHome); } timers.intervals.length = 0; timers.cleared.length = 0; };
  const renderHome = (props = {}) => { if (!comps.PerchHome) render(); return renderRoot({ type: comps.PerchHome, props: { entry, busy: false, error: '', hostWarn: '', onContinue() {}, setPage() {}, stopText: (homeProps && homeProps.stopText) || STOP, ...props } }); };
  const freshHome = (props = {}) => { if (!comps.PerchHome) render(); resetHome(); return renderHome(props); };
  const enterGraph = async () => {
    let el = render(); await tick(); el = render();
    btn(el, '记忆图谱').props.onClick(); el = render(); btn(el, '星图').props.onClick(); el = render();
    for (let i = 0; i < 3; i += 1) { await tick(); el = render(); }
    return el;
  };
  return { render, settle, enterGraph, renderHome, freshHome, resetHome, strokes, styles, appended, disposers, timers, comps, unmount() { rendered = new Set(); sweep(); }, setNow(h) { nowMs = new Date(2026, 11, 19, h, 0, 0).getTime(); }, css: () => styles.map((e) => e.textContent).join('') };
}

test('PerchHome 四时段：dawn/day/dusk/lake 原画、问候、夜间 h1 类、日期与字标；首页不渲染旧四图', () => {
  const cases = [[4, 'lake', '夜深了', true], [5, 'lake', '早上好', true], [6, 'dawn', '早上好', false], [7, 'dawn', '早上好', false], [8, 'day', '早上好', false], [9, 'day', '上午好', false], [12, 'day', '中午好', false], [15, 'day', '下午好', false], [17, 'dusk', '下午好', false], [18, 'dusk', '暮色正好', false], [19, 'lake', '夜色正好', true], [21, 'lake', '夜色正好', true]];
  const wk = '日一二三四五六'[new Date(2026, 11, 19).getDay()];
  for (const [h, scene, greeting, night] of cases) {
    const el = boot({ nowHour: h }).freshHome({});
    const roots = all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes('perch-app'));
    assert.equal(roots.length, 1, h + ' 单一 .perch-app 根（组件自带 ph-home，不再外包）'); assert.equal(roots[0].props.className, 'perch-app ph-home');
    const frame = find(el, (e) => e.type === 'section' && e.props.className === 'ph-frame');
    assert.ok(frame && frame.props['aria-label'] === 'perch 首页', 'ph-frame 语义');
    const imgs = all(el, (e) => e.type === 'img');
    assert.deepEqual(imgs.map((e) => e.props.src), [A + '?name=' + scene + '.webp', A + '?name=wordmark.svg'], h + ' 首屏只两图：时段原画 + 字标');
    assert.equal(imgs[0].props.className, 'ph-view'); assert.equal(imgs[0].props.alt, ''); assert.equal(imgs[0].props.draggable, false);
    assert.equal(imgs[1].props.className, 'ph-logo'); assert.equal(imgs[1].props.alt, 'perch');
    const h1 = find(el, (e) => e.type === 'h1');
    assert.equal(text(h1), greeting, h + ' 问候'); assert.equal(h1.props.className, night ? 'ph-night' : '', h + ' 夜间类');
    const date = find(el, (e) => e.props && e.props.className === 'ph-date');
    assert.ok(text(date).includes('12 月 19 日') && text(date).includes('星期' + wk), h + ' 日期');
    assert.equal(find(el, (e) => e.props && e.props.className === 'perch-art'), null, '旧 PerchArt 不在首页');
  }
});

test('PerchHome 导航与路由映射：home/today/map/graph/notes/settings 一键一页', () => {
  const calls = [];
  const el = boot().freshHome({ setPage: (k) => calls.push(k) });
  const nav = find(el, (e) => e.type === 'nav' && e.props['aria-label'] === '页面');
  const nb = all(nav, (e) => e.type === 'button');
  assert.deepEqual(nb.map((b) => text(b.props.children)), ['首页', '今天', '记忆图谱', '星图']);
  assert.equal(nb[0].props['aria-current'], 'page'); assert.ok(nb.slice(1).every((b) => b.props['aria-current'] === undefined));
  const tools = find(el, (e) => e.props && e.props.className === 'ph-tools');
  const tb = all(tools, (e) => e.type === 'button');
  assert.deepEqual(tb.map((b) => text(b.props.children)), ['便利贴', '设置']);
  for (const b of [...nb, ...tb]) b.props.onClick();
  assert.deepEqual(calls, ['home', 'today', 'map', 'graph', 'notes', 'settings']);
});

test('PerchHome 主操作：看看今天/继续聊天/busy 禁用/first/stopText/error/hostWarn/无 entry', () => {
  const action = (el) => find(el, (e) => e.type === 'button' && e.props.className === 'ph-action');
  let calls = [], el;
  el = boot().freshHome({ entry: null, setPage: (k) => calls.push(k) });
  assert.ok(text(action(el)).startsWith('看看今天')); action(el).props.onClick(); assert.deepEqual(calls, ['today']);
  assert.equal(find(el, (e) => e.type === 'p' && e.props.role === 'status').props.children, '正在看看…');
  calls = []; el = boot().freshHome({ entry: { ok: true, mode: 'first', reason: 'no-binding' }, setPage: (k) => calls.push(k) });
  assert.ok(text(action(el)).startsWith('看看今天')); action(el).props.onClick(); assert.deepEqual(calls, ['today']);
  assert.equal(text(find(el, (e) => e.type === 'p' && e.props.role === 'status')), '还没有会话');
  let cont = 0, pages = [];
  el = boot().freshHome({ entry: { ok: true, mode: 'continue' }, onContinue: () => { cont += 1; }, setPage: (k) => pages.push(k) });
  assert.ok(text(action(el)).startsWith('继续聊天')); assert.equal(action(el).props.disabled, false);
  action(el).props.onClick(); assert.equal(cont, 1); assert.deepEqual(pages, []);
  assert.equal(find(el, (e) => e.type === 'p' && (e.props.role === 'status' || e.props.role === 'alert')), null, '可用会话不显示提示');
  el = boot().freshHome({ entry: { ok: true, mode: 'continue' }, busy: true });
  assert.equal(action(el).props.disabled, true); assert.ok(text(action(el)).startsWith('正在看看…'));
  el = boot().freshHome({ entry: { ok: true, mode: 'stop', reason: 'swap-incomplete' } });
  assert.equal(text(find(el, (e) => e.type === 'p' && e.props.role === 'status')), '换个地方还没收拾好');
  el = boot().freshHome({ entry: { ok: true, mode: 'stop', reason: 'forbidden' }, error: '现在没法继续，稍后再试' });
  assert.equal(text(find(el, (e) => e.type === 'p' && e.props.role === 'alert')), '现在没法继续，稍后再试', 'error 优先于 stopText');
  el = boot().freshHome({ entry: { ok: true, mode: 'stop', reason: 'other' } });
  assert.equal(text(find(el, (e) => e.type === 'p' && e.props.role === 'status')), '暂时打不开');
  el = boot().freshHome({ entry: { ok: true, mode: 'first', reason: 'no-binding' }, hostWarn: '宿主版本不兼容/缺某能力：工具注册能力' });
  const alerts = all(el, (e) => e.type === 'p' && e.props.role === 'alert');
  assert.equal(alerts.length, 1); assert.equal(text(alerts[0]), '宿主版本不兼容/缺某能力：工具注册能力');
});

test('PerchHome 定时刷新 + 卸载清理；PerchApp 首页接入 entry 现查并在切页时清定时器', async () => {
  const B = boot({ nowHour: 15 });
  let el = B.freshHome({});
  assert.equal(B.timers.intervals.length, 1); assert.equal(B.timers.intervals[0].ms, 30000);
  assert.equal(text(find(el, (e) => e.type === 'h1')), '下午好');
  B.setNow(21); B.timers.intervals[0].fn(); el = B.renderHome({});
  assert.equal(text(find(el, (e) => e.type === 'h1')), '夜色正好');
  assert.equal(find(el, (e) => e.type === 'img').props.src, A + '?name=lake.webp');
  B.unmount(); assert.deepEqual(B.timers.cleared, [1], '卸载时 clearInterval');
  const A2 = boot({ entry: { ok: true, mode: 'first', reason: 'no-binding' } });
  let tree = await A2.settle();
  assert.ok(text(find(tree, (e) => e.type === 'button' && e.props.className === 'ph-action')).startsWith('看看今天'));
  assert.ok(text(tree).includes('还没有会话'));
  assert.equal(A2.timers.intervals.length, 1);
  btn(tree, '今天').props.onClick(); tree = A2.render(); await tick(); tree = A2.render();
  assert.deepEqual(A2.timers.cleared, [], '首页切到今天复用单一计时器');
  assert.equal(A2.timers.intervals.length, 1);
  A2.unmount(); assert.deepEqual(A2.timers.cleared, [1]);
  assert.equal(find(tree, (e) => e.props && e.props.className === 'ph-frame'), null, '已进入今天页');
});

test('PerchApp 宿主不兼容横幅：home 的 hostWarn 走 alert 呈现', async () => {
  const B = boot({ entry: { ok: true, mode: 'first', reason: 'no-binding' }, hostCompat: { ok: true, compatible: false, missing: [{ api: 'tools.register', label: '工具注册能力', critical: false }], message: 'x' } });
  const el = await B.settle();
  const alerts = all(el, (e) => e.type === 'p' && e.props.role === 'alert');
  assert.equal(alerts.length, 1); assert.equal(text(alerts[0]), '宿主版本不兼容/缺某能力：工具注册能力');
  const C = boot({ entry: { ok: true, mode: 'first', reason: 'no-binding' } });
  const tree = await C.settle();
  assert.equal(find(tree, (e) => e.type === 'p' && e.props.role === 'alert'), null);
});

test('样式生命周期：旧 CSS + HOME_CSS 注入单个 data-perch-ui style；容器查询原样；卸载移除', () => {
  const B = boot(); B.render();
  const st = B.styles[0];
  assert.equal(B.styles.length, 1); assert.equal(st.attrs['data-perch-ui'], ''); assert.ok(B.appended.includes(st));
  const css = B.css();
  for (const s of ['.perch-app .perch-title{', '.perch-app .perch-star{', '.perch-app.ph-home{', 'container:perchhome / size', '.perch-app.ph-home .ph-frame{', '.perch-app.ph-home .ph-view{', '.perch-app.ph-home .ph-logo{', '.perch-app.ph-home .ph-main{', '.perch-app.ph-home .ph-date{', '.perch-app.ph-home h1{', '.perch-app.ph-home .ph-action{', '.perch-app.ph-home p[role=alert]{', '@container perchhome (max-width:760px)', '@container perchhome (max-width:320px)', '@container perchhome (min-aspect-ratio:2/1)', 'grid-template-rows:62px 46px;height:108px', 'width:200cqh;left:auto']) assert.ok(css.includes(s), s);
  assert.ok(css.indexOf('.perch-app .perch-title{') < css.indexOf('.perch-app.ph-home{'), '旧 CSS 在前、HOME_CSS 在后');
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  const eff = B.disposers.find((x) => x.label === 'perch: ui style');
  assert.equal(typeof eff.d, 'function'); eff.d(); assert.equal(st.removed, true);
});

test('星图金环动态：只对 milestone / ring:true 节点画两笔 #FFDA9E（细描边+光晕），普通节点不画', async () => {
  const B = boot(graph({ nodes: [mem('m1'), { id: 'entity:e1', kind: 'entity', ref: 'e1', ts: '2026-12-15T02:00:00.000Z' }, mem('m2', { ring: true }), MS] }));
  await B.enterGraph();
  assert.equal(B.strokes.length, 4, JSON.stringify(B.strokes.slice(0, 8)));
  assert.ok(B.strokes.every((s) => s.startsWith('#FFDA9E|')), JSON.stringify(B.strokes));
  assert.deepEqual([...new Set(B.strokes)], ['#FFDA9E|5|0.26', '#FFDA9E|1.1|1']);
  const C = boot(graph({ nodes: [mem('m1'), { id: 'entity:e1', kind: 'entity', ref: 'e1', ts: '2026-12-15T02:00:00.000Z' }] }));
  await C.enterGraph();
  assert.equal(C.strokes.length, 0, '普通节点不画金环');
});

test('星图列表与详情：milestone 单独分组，点击开详情显示 label/quote/at（不调 bodies）', async () => {
  const B = boot(graph({ nodes: [mem('m1'), MS] }));
  let el = await B.enterGraph();
  const out = text(el);
  assert.ok(out.includes('里程碑') && out.includes('第一条记忆'));
  const mb = find(el, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-milestone');
  assert.ok(mb, 'milestone 列表项存在');
  mb.props.onClick(); el = B.render();
  const d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  for (const s of ['详情', 'label：第一条记忆', 'quote：原话', 'at：2026-12-15T01:00:00.000Z']) assert.ok(d.includes(s), s);
});

test('starLayout：milestone 接入既有非 memory 布局；不移动已有节点、不加星尘、星尘序列不变', () => {
  const c = {};
  vm.runInNewContext(client.slice(client.indexOf('const BG ='), client.indexOf('function GraphView(props)')) + ';globalThis.layout=starLayout;', c);
  const base = { range: { start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T01:00:00.000Z' }, edges: [], nodes: [mem('m1'), { id: 'person:p1', kind: 'person', personId: 'p1', lastTs: '2026-12-15T03:00:00.000Z' }, { id: 'entity:e1', kind: 'entity', ref: 'e1', ts: '2026-12-15T04:00:00.000Z' }] };
  const a = c.layout(base), b = c.layout({ ...base, nodes: [...base.nodes, MS] });
  const mL = b.map.get(MS.id);
  assert.ok(mL && Number.isFinite(mL.x) && Number.isFinite(mL.y) && Number.isFinite(mL.z), 'milestone 有坐标');
  for (const id of ['m1', 'person:p1', 'entity:e1']) { const p = a.map.get(id), q = b.map.get(id); assert.deepEqual([p.x, p.y, p.z], [q.x, q.y, q.z], id); }
  assert.equal(b.nodes.length, a.nodes.length + 1);
  assert.equal(b.dust.length, a.dust.length, '星尘数量不变');
  const sig = (d) => [d.x, d.y, d.z, d.size, d.alpha, d.color];
  assert.deepEqual(b.dust.map(sig), a.dust.map(sig), '星尘序列不变');
});
