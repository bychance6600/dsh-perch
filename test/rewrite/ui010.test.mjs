import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { apply } from '../../plugin/index.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const NAMES = ['lake', 'window', 'feather', 'wordmark'];
const A = '/perch/assets';
const client = read('../../plugin/client.js');
const PALETTE = ['#071727', '#081729', '#FFF3DC', '#C1D6E1', '#FFDA9E', '#BCE6DD'];
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (d) => ({ ok: true, status: 200, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const ask = (route, url, method = 'GET') => { const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } }; route.handler({ method, url }, res); return res; };
const svg = (n) => read('../../plugin/assets/' + n + '.svg');

test('素材：四个独立 SVG 合法纯静态（无 script/on*/外链/字体下载），色只用视觉既有色', () => {
  for (const n of NAMES) {
    const s = svg(n);
    assert.ok(s.startsWith('<svg'), n + ' 以 <svg 开头');
    assert.ok(s.includes('xmlns="http://www.w3.org/2000/svg"'), n + ' SVG 命名空间');
    const rest = s.replace('xmlns="http://www.w3.org/2000/svg"', '');
    assert.ok(!/https?:\/\//i.test(rest), n + ' 无外链（xmlns 非外链，已剔除）');
    assert.ok(!/<script/i.test(s) && !/\son[a-z]+\s*=/i.test(s), n + ' 无脚本/事件属性');
    assert.ok(!/<foreignObject|<image|<iframe|<object|<embed/i.test(s) && !/\shref\s*=|url\(\s*['"]?[^#)]|@import|@font-face/i.test(s), n + ' 无外部引用');
    assert.ok(s.includes('preserveAspectRatio'), n);
    for (const c of [...s.matchAll(/#[0-9A-Fa-f]{6}/g)].map((m) => m[0].toUpperCase())) assert.ok(PALETTE.includes(c), n + ' 颜色 ' + c);
  }
  const l = svg('lake'), w = svg('window'), f = svg('feather'), m = svg('wordmark');
  assert.ok(l.includes('viewBox="0 0 640 360"') && l.includes('#FFDA9E') && l.includes('#BCE6DD'));
  assert.ok(w.includes('viewBox="0 0 320 320"') && w.includes('#FFDA9E'));
  assert.ok(f.includes('viewBox="0 0 160 160"') && f.includes('#BCE6DD') && f.includes('#FFF3DC'));
  assert.ok(m.includes('viewBox="0 0 240 64"'));
  assert.match(m, /<text[^>]*>perch<\/text>/, '字标只写 perch');
});

function host() {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn) { const d = fn(); seen.disposers.push(d); return d; } };
  apply(ctx, {});
  return { seen, route: seen.routes.find((r) => r.path === A) };
}
test('路由：GET /perch/assets 四 name → 200 SVG + cache/nosniff；exact 注册进 effect（12 条，清理）', () => {
  const { seen, route } = host();
  assert.equal(seen.routes.length, 12);
  assert.equal(route.kind, 'exact'); assert.equal(typeof route.handler, 'function');
  for (const n of NAMES) {
    const res = ask(route, A + '?name=' + n);
    assert.equal(res.statusCode, 200, n);
    assert.equal(res.headers['content-type'], 'image/svg+xml; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'public, max-age=86400');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.ok(res.body.startsWith('<svg') && res.body.includes('viewBox'), n);
    assert.equal(res.body, svg(n), n + ' 内容即随包文件');
  }
  for (const d of seen.disposers) if (typeof d === 'function') d();
  assert.equal(seen.disposed, 12);
});
test('路由：缺失/未知/遍历 name → 400 bad-asset；非 GET → 405 Allow GET；异常 → 500 不抛；读失败分支 404', () => {
  const { route } = host();
  for (const u of [A, A + '?name=', A + '?name=unknown', A + '?name=../x', A + '?name=lake/../index', A + '?name=%2e%2e%2findex', A + '?name=LAKE', A + '?name=lake.svg']) {
    const res = ask(route, u);
    assert.equal(res.statusCode, 400, u);
    assert.equal(res.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(res.body), { ok: false, reason: 'bad-asset' });
  }
  for (const method of ['POST', 'PUT', 'DELETE', null]) {
    const res = ask(route, A + '?name=lake', method);
    assert.equal(res.statusCode, 405); assert.equal(res.headers.allow, 'GET'); assert.equal(res.body, undefined);
  }
  const boom = { statusCode: null, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { if (b !== undefined) this.body = String(b); } };
  assert.doesNotThrow(() => route.handler({ method: 'GET', get url() { throw new Error('x'); } }, boom));
  assert.equal(boom.statusCode, 500); assert.equal(JSON.parse(boom.body).reason, 'server-error');
  const idx = read('../../plugin/index.js');
  assert.ok(idx.includes("ASSET_NAMES = new Set(['lake', 'window', 'feather', 'wordmark'])"));
  assert.ok(idx.includes("readFileSync(new URL('./assets/' + name + '.svg', import.meta.url))"));
  assert.ok(idx.includes("'perch: assets route'"));
  assert.match(idx, /catch \{ res\.statusCode = 404; res\.end\(\); return; \}/, '读文件失败 → 404');
});

test('client 静态：四素材 img / 字体栈回退 / 金环条件/#FFDA9E / milestone 分组 / 窄屏与 reduced-motion', () => {
  assert.ok(client.includes("const ASSET_BASE = '/perch/assets'"));
  assert.ok(client.includes("ASSET_BASE + '?name=' + name"));
  for (const n of NAMES) assert.ok(client.includes("artImg('" + n + "', '" + n + "')"), n);
  assert.ok(client.includes("alt: ''") && client.includes("'aria-hidden': true"));
  assert.ok(client.includes('"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif'), '标题宋体回退');
  assert.ok(client.includes('"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif'), '正文系统黑体回退');
  assert.ok(!/@font-face|fonts\.googleapis|\.woff/i.test(client), '不下载字体');
  assert.ok(client.includes('milestone: KIND_LABEL.milestone') && client.includes("group('milestone')"), 'milestone 分组');
  assert.ok(client.includes("milestone = n.kind === 'milestone'"));
  assert.ok(client.includes('if (milestone || n.node.ring === true)') && client.includes("ctx.strokeStyle = '#FFDA9E'"), '金环条件与色');
  assert.ok(client.includes('arc(p.sx, p.sy, s + 5') && client.includes('lineWidth = 1.1') && client.includes('globalAlpha = .26'), '金环半径/细描边/低 alpha 光晕');
  assert.ok(client.includes('@media (max-width:600px)') && client.includes('@media (prefers-reduced-motion:reduce)'));
  assert.ok(client.includes('.perch-art-feather{display:none}') && client.includes('.perch-art-feather{animation:none}') && client.includes('animation:perch-float 6s ease-in-out infinite'));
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

test('静态：禁词/无 innerHTML/无外链/document.body；CSS 规则根限定 .perch-app', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.doesNotMatch(client, /}[.]perch-/);
  const B = boot(graph());
  const flat = B.css().replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@media[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 50, '规则确实被扫描');
});

const mem = (id, over = {}) => ({ id, kind: 'memory', ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say', ...over });
const MS = { id: 'milestone:first-memory', kind: 'milestone', label: '第一条记忆', quote: '原话', body: '原话', at: '2026-12-15T01:00:00.000Z', refs: ['m1'], milestoneKind: 'first-memory', ring: true };
const graph = (over = {}) => ({ ok: true, range: { date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' }, stats: { totalNodes: 0, totalEdges: 0, byKind: {}, byEdgeKind: {} }, nodes: [], edges: [], truncated: false, ...over });

function boot(g, reduced = true) {
  let captured;
  const strokes = [], els = [];
  const ctx = { strokeStyle: '', fillStyle: '', lineWidth: 1, globalAlpha: 1, createRadialGradient: () => ({ addColorStop() {} }), setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, fill() {}, arc() {}, stroke() { strokes.push(this.strokeStyle + '|' + this.lineWidth + '|' + this.globalAlpha); } };
  const canvas = { style: {}, width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 520 }), addEventListener() {}, removeEventListener() {} };
  const sandbox = {
    window: { __ModuleLoader__: { load(def) { captured = def; } }, matchMedia: (q) => ({ media: q, matches: reduced, addEventListener() {} }) },
    document: { hidden: false, head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; }, addEventListener() {}, removeEventListener() {} },
    performance: { now: () => 0 }, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, ResizeObserver: class { observe() {} disconnect() {} },
  };
  vm.runInNewContext(client, sandbox);
  sandbox.fetch = async (url) => {
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith('/perch/api/graph?')) return resJ(g);
    if (url.startsWith('/perch/api/bodies?')) return resJ({ ok: true, items: [], missing: [] });
    return resJ({ ok: false });
  };
  const states = new Map(); let cur = null, main = null;
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (type === 'canvas' && out.ref && typeof out.ref === 'object') out.ref.current = canvas; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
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
  const enterGraph = async () => {
    let el = render(); await tick(); el = render();
    btn(el, '记忆图谱').props.onClick(); el = render(); btn(el, '星图').props.onClick(); el = render();
    for (let i = 0; i < 3; i += 1) await tick();
    return render();
  };
  return { render, enterGraph, strokes, css: () => els.map((e) => e.textContent).join('') };
}

test('PerchArt：首页四张装饰 img（alt 空 / aria-hidden / src=/perch/assets?name=lake|window|feather|wordmark）', () => {
  const B = boot(graph()), el = B.render();
  const imgs = all(el, (e) => e.type === 'img');
  assert.deepEqual(imgs.map((e) => e.props.src), NAMES.map((n) => A + '?name=' + n));
  assert.deepEqual(imgs.map((e) => e.props.className), NAMES.map((n) => 'perch-art-' + n));
  for (const im of imgs) { assert.equal(im.props.alt, ''); assert.equal(im.props['aria-hidden'], true); }
  assert.ok(find(el, (e) => e.props && e.props.className === 'perch-art'));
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
