import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const G = '/perch/api/graph';
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const find = (el, pred) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = find(c, pred); if (r) return r; } return null; } if (pred(el)) return el; return el.props ? find(el.props.children, pred) : null; };
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
function graph(over = {}) {
  return { ok: true, range: { date: '2026-12-15', timeZone: 'UTC' },
    stats: { totalNodes: 5, totalEdges: 4, byKind: { memory: 3, person: 1, entity: 1 }, byEdgeKind: { revision: 1, contradiction: 1, source: 2 } },
    nodes: [
      { id: 'm1', kind: 'memory', ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say' },
      { id: 'm2', kind: 'memory', ts: '2026-12-15T02:00:00.000Z', type: 'heard', action: 'hear' },
      { id: 'm3', kind: 'memory', ts: '2026-12-15T03:00:00.000Z', type: 'reflect', action: 'think' },
      { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: '2026-12-15T04:00:00.000Z' },
      { id: 'entity:im1', ref: 'im1', kind: 'entity', ts: '2026-12-15T05:00:00.000Z', subject: 'p1', body: '印象正文', refs: ['m1'], status: 'stated' },
    ],
    edges: [
      { from: 'person:p1', to: 'm1', kind: 'revision' }, { from: 'm1', to: 'm2', kind: 'source' },
      { from: 'm2', to: 'm3', kind: 'contradiction' }, { from: 'entity:im1', to: 'm1', kind: 'source' },
    ],
    truncated: true, ...over };
}
function fakeFetch(urls, over = {}) {
  return async (url) => {
    urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith(G + '?')) return resJ(over.graph || graph());
    if (url.startsWith('/perch/api/bodies?')) {
      const ids = new URL('http://x' + url).searchParams.get('ids').split(',');
      return resJ({ ok: true, items: ids.map((id) => ({ id, body: '正文-' + id, epistemic: 'fact', truncated: false })), missing: [] });
    }
    return resJ({ ok: false });
  };
}
function boot(opts = {}) {
  let captured = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(src, sandbox);
  const states = new Map(); let cur = null, main = null; const els = []; const docEv = {};
  const doc = {
    hidden: false, head: { appendChild() {} },
    createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; },
    addEventListener(k, f) { (docEv[k] = docEv[k] || []).push(f); },
    removeEventListener(k, f) { docEv[k] = (docEv[k] || []).filter((x) => x !== f); },
  };
  sandbox.document = doc;
  const calls = {};
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (typeof k !== 'string' || k === 'then') return undefined;
      return (...a) => { calls[k] = (calls[k] || 0) + 1; if (k === 'arc') calls.sig = (calls.sig || 0) + a[0] * 1.37 + a[1] * 2.11 + a[2] * 3.7; };
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const ev = {};
  const canvas = {
    className: '', style: {}, width: 0, height: 0,
    getContext(kind) { return kind === '2d' && !opts.noCtx ? ctx : null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 520 }; },
    addEventListener(k, f) { (ev[k] = ev[k] || []).push(f); },
    removeEventListener(k, f) { ev[k] = (ev[k] || []).filter((x) => x !== f); },
    fire(k, e) { for (const f of (ev[k] || []).slice()) f(e); },
  };
  let rafId = 0, clock = 0; const rafQ = new Map();
  sandbox.requestAnimationFrame = (fn) => { const id = (rafId += 1); rafQ.set(id, fn); return id; };
  sandbox.cancelAnimationFrame = (id) => { rafQ.delete(id); };
  sandbox.performance = { now: () => clock };
  sandbox.ResizeObserver = class { constructor(cb) { this.cb = cb; this.ros = true; } observe() {} disconnect() { this.disconnected = true; } };
  sandbox.window.matchMedia = (q) => ({ media: q, matches: !!opts.reduced, addEventListener() {}, removeEventListener() {} });
  const fakeReact = {
    createElement(type, props, ...ch) {
      const out = { ...(props || {}) };
      if (type === 'canvas' && out.ref && typeof out.ref === 'object') out.ref.current = canvas;
      if (ch.length) out.children = ch.length === 1 ? ch[0] : ch;
      return { type, props: out };
    },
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
      active.add(el.type); let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) {
        const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]);
        if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; }
      }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  // Match React unmounts so light and canvas listeners are counted separately.
  const active = new Set();
  const render = (props) => {
    active.clear();
    const out = node({ type: main.c, props });
    for (const [t, s] of states) if (!active.has(t)) {
      for (const p of s.prev) p?.cleanup?.();
      states.delete(t);
    }
    return out;
  };
  const runFrames = (n = 1) => { for (let i = 0; i < n; i += 1) { clock += 16; const q = [...rafQ.values()]; rafQ.clear(); for (const fn of q) fn(clock); } };
  const fire = (k, e) => { for (const f of (docEv[k] || []).slice()) f(e); };
  const css = () => els.map((e) => e.textContent).join('');
  const enterGraph = async () => {
    let el = render({ api }); await tick(); el = render({ api });
    btn(el, '记忆图谱').props.onClick(); el = render({ api }); btn(el, '星图').props.onClick(); el = render({ api });
    for (let i = 0; i < 3; i += 1) await tick();
    return render({ api });
  };
  return { api, render, sandbox, doc, canvas, calls, rafQ, runFrames, fire, css, enterGraph, ev, docEv };
}
test('static: 冻结视觉常量/公式/降级与停帧标记/无外链与 sink/禁词/CSS 根限定', () => {
  const frozen = ['#071727', '#f6f3eb', '#c2e5dc', '#f3dbb3', '#d4d0e4', '#e9bfbe', '#fff1d8', '#e4f1ec', '#d8e5f6', '#e6dcf5', '#f0dce3', '#d0e9e2', '#f0dfb6', '#cedce5',
    'dustPalette', 'starPalette', '7600', '8500', '1400', '.48', '.70', '.87', '.94', 'onArm = nr() < .62', 'Math.floor(rand() * 2)', 'radius * 1.95', '(.1 + radius * .045)',
    '2166136261', '16777619', 'pitch=.3', 'scale=1.16', 'progressOf', 'resize()', 'perch-star-off', '2.35', '1.55', '2.3', '5.2', '5.4',
    'prefers-reduced-motion', 'visibilitychange', "getContext('2d')", 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'decor: true', '这个环境画不了星图，下面是列表'];
  for (const s of frozen) assert.ok(src.includes(s), s);
  const proj = src.slice(src.indexOf('function project(p)'), src.indexOf('function hit(x, y)')), paintSrc = src.slice(src.indexOf('function paint()'), src.indexOf('function resize()')); assert.ok(proj.includes('Math.min(.415 * width, .62 * height) * scale / (1 - depth * .19)') && proj.includes('.415 * width') && proj.includes('.62 * height') && !proj.includes('.44') && !proj.includes('.66'), 'project 用确认稿 .415/.62'); assert.ok(paintSrc.includes('const fov = Math.min(.44 * width, .66 * height) * scale'), 'paint fov 用 .44/.66');
  assert.ok(!src.includes('decor: false'));
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', 'innerHTML', '认识天数', '反思条数', '好感度', '亲密度']) assert.ok(!src.includes(bad), bad);
  const B = boot(); const css = B.css(); assert.doesNotMatch(src, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(css.includes('.perch-app .perch-star{') && css.includes('.perch-app .perch-star-canvas{') && css.includes('.perch-app .perch-star-canvas-off{'));
});
function findHoverSpots(B, n) {
  const spots = [];
  for (let y = 0; y <= 520 && spots.length < n; y += 12) {
    for (let x = 0; x <= 800 && spots.length < n; x += 12) {
      B.canvas.fire('pointermove', { clientX: x, clientY: y, pointerId: 1 });
      if (B.canvas.style.cursor === 'pointer' && spots.every((s) => Math.hypot(s.x - x, s.y - y) > 30)) { spots.push({ x, y }); B.canvas.fire('pointerleave', {}); }
    }
  }
  return spots;
}
test('canvas 冒烟: 星图页绘制、rAF 2 帧、列表回退在下方、悬停出线/移开收起、拖动/滚轮、点击节点开详情', async () => {
  const B = boot(); const urls = []; B.sandbox.fetch = fakeFetch(urls);
  let el = await B.enterGraph();
  assert.ok(B.calls.arc > 7600 && B.calls.fillRect > 0 && B.calls.clearRect > 0, JSON.stringify({ arc: B.calls.arc, fillRect: B.calls.fillRect }));
  assert.equal(B.canvas.width, 800); assert.equal(B.canvas.height, 520); assert.equal(B.canvas.style.width, undefined, '不写内联 style.width');
  assert.ok(text(el).includes('m1') && text(el).includes('personId：未命名人物') && text(el).includes('只显示了部分节点'));
  assert.ok(B.rafQ.size === 1, '自动旋转已排帧');
  const before = B.calls.arc; B.runFrames(2); assert.ok(B.rafQ.size === 1, '2 帧后继续自动旋转'); assert.ok(B.calls.arc > before, '每帧重绘');
  const spots = findHoverSpots(B, 6);
  assert.ok(spots.length >= 4, '找到各节点投影位置 ' + spots.length);
  B.calls.stroke = 0; B.canvas.fire('pointerleave', {}); assert.equal(B.calls.stroke || 0, 0, '移开无连线');
  B.calls.stroke = 0; B.canvas.fire('pointermove', { clientX: spots[0].x, clientY: spots[0].y, pointerId: 1 });
  assert.equal(B.canvas.style.cursor, 'pointer'); assert.ok(B.calls.stroke > 0, '悬停画相关连线');
  B.calls.stroke = 0; B.canvas.fire('pointerleave', {}); assert.equal(B.calls.stroke || 0, 0, '移开收起连线');
  let memId = null;
  for (const s of spots) {
    B.canvas.fire('pointerdown', { button: 0, clientX: s.x, clientY: s.y, pointerId: 1 });
    B.canvas.fire('pointerup', { clientX: s.x, clientY: s.y, pointerId: 1 });
    el = B.render({ api: B.api }); await tick(); await tick(); el = B.render({ api: B.api });
    if (urls.some((u) => u.startsWith('/perch/api/bodies?'))) { memId = urls.find((u) => u.startsWith('/perch/api/bodies?')).split('ids=')[1]; break; }
  }
  assert.ok(memId, '点击到 memory 节点触发 fetchBodies');
  const d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  assert.ok(d.includes('详情') && d.includes('正文-' + memId) && d.includes('id：' + memId), d.slice(0, 120));
  B.calls.clearRect = 0; B.canvas.fire('wheel', { deltaY: -100, preventDefault() {} }); assert.ok(B.calls.clearRect > 0, '滚轮缩放重绘');
  B.calls.clearRect = 0;
  B.canvas.fire('pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 2 });
  B.canvas.fire('pointermove', { clientX: 90, clientY: 50, pointerId: 2 });
  B.runFrames(1); assert.ok(B.calls.clearRect > 0, '拖动后刷新画布');
  B.canvas.fire('pointerup', { clientX: 90, clientY: 50, pointerId: 2 });
  assert.ok(B.rafQ.size >= 1);
});
test('确定性布局：同一输入两次进入星图，首帧绘制一致；增删 memory 不移动已有节点', async () => {
  const A = boot(); A.sandbox.fetch = fakeFetch([]); await A.enterGraph(); const B = boot(); B.sandbox.fetch = fakeFetch([]); await B.enterGraph();
  assert.equal(A.calls.arc, B.calls.arc); assert.equal(A.calls.sig, B.calls.sig);
  const c = {}; vm.runInNewContext(src.slice(src.indexOf('const BG ='), src.indexOf('function GraphView(props)')) + ';globalThis.layout=starLayout;', c);
  const one = c.layout({ nodes: [{ id: 'k1', kind: 'memory', ts: '2026-12-15T01:00:00.000Z' }], edges: [] }).map.get('k1'), two = c.layout({ nodes: [{ id: 'k0', kind: 'memory', ts: '2026-12-15T00:10:00.000Z' }, { id: 'k1', kind: 'memory', ts: '2026-12-15T01:00:00.000Z' }, { id: 'k2', kind: 'memory', ts: '2026-12-15T02:00:00.000Z' }], edges: [] }).map.get('k1');
  assert.deepEqual([one.x, one.y, one.z], [two.x, two.y, two.z]);
});
test('降级: getContext 返回 null 不抛、提示文案出现、列表仍在', async () => {
  const B = boot({ noCtx: true }); const urls = []; B.sandbox.fetch = fakeFetch(urls);
  let el = await B.enterGraph(); el = B.render({ api: B.api });
  const out = text(el);
  assert.ok(out.includes('这个环境画不了星图，下面是列表') && find(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.includes('perch-star-off')), '降级提示与收紧容器');
  for (const s of ['m1', 'personId：未命名人物', 'ref：im1', 'm2 → m3', '连线']) assert.ok(out.includes(s), s);
  assert.equal(B.rafQ.size, 0, '无 2d 上下文时不排帧');
  assert.equal(B.calls.arc || 0, 0);
  assert.ok(find(el, (e) => e.type === 'canvas' && e.props.className.includes('perch-star-canvas-off')));
});
test('reduced-motion 不自动转；visibilitychange 停帧/恢复；日期切换清理 rAF 与监听', async () => {
  const R = boot({ reduced: true }); R.sandbox.fetch = fakeFetch([]);
  await R.enterGraph();
  assert.equal(R.rafQ.size, 0, 'reduced-motion 不排 rAF');
  assert.ok(R.calls.arc > 0, '静态首帧仍绘制');
  const B = boot(); const urls = []; B.sandbox.fetch = fakeFetch(urls);
  let el = await B.enterGraph();
  B.runFrames(1); assert.equal(B.rafQ.size, 1);
  B.doc.hidden = true; B.fire('visibilitychange', {}); assert.equal(B.rafQ.size, 0, '隐藏时取消 rAF');
  const before = B.calls.arc; B.runFrames(2); assert.equal(B.calls.arc, before, '隐藏中不再绘制'); assert.equal(B.rafQ.size, 0);
  B.doc.hidden = false; B.fire('visibilitychange', {}); assert.equal(B.rafQ.size, 1, '恢复可见重新排帧');
  assert.equal((B.docEv.visibilitychange || []).length, 1);
  find(el, (e) => e.type === 'input' && e.props.type === 'range').props.onChange({ target: { value: 42 } }); el = B.render({ api: B.api }); el = B.render({ api: B.api });
  assert.equal(B.rafQ.size, 0, '切日期（依赖变化）清理 rAF');
  assert.equal((B.docEv.visibilitychange || []).length, 0, '移除 visibilitychange');
  assert.equal((B.ev.pointerdown || []).length, 0, '移除 pointer 监听');
  for (let i = 0; i < 3; i += 1) await tick(); el = B.render({ api: B.api });
  assert.ok(text(el).includes('m1'));
});

test('累计星图：同日历史记忆分布到外臂，人物融入中心，装饰有界且不参与命中', () => {
  const c = {};
  vm.runInNewContext(src.slice(src.indexOf('const BG ='), src.indexOf('function starDayNum(s)')) + ';globalThis.layout=starLayout;', c);
  const nodes = Array.from({ length: 260 }, (_, i) => ({ id: 'm-' + i, kind: 'memory', ts: '2026-11-02T12:00:00Z' }));
  for (let i = 0; i < 36; i++) nodes.push({ id: 'person:p-' + i, kind: 'person' });
  const range = { start: '2026-12-15T00:00:00Z', end: '2026-12-16T00:00:00Z' };
  const layout = (items, memory) => c.layout({ nodes: items, range, stats: { byKind: { memory } } });
  const a = layout(nodes, 9743), b = layout(nodes.slice().reverse(), 1000000);
  assert.equal(a.map.size, nodes.length);
  assert.equal(a.edges.length, 0);
  assert.equal(a.dust.length, 17500 + 9743 * 2);
  assert.equal(b.dust.length, 17500 + 10000 * 2);
  assert.ok(a.dust.every((d) => d.decor && !d.id));
  const radius = (m) => Math.hypot(m.x, m.y / .76);
  assert.ok(a.nodes.filter((m) => m.kind === 'memory' && radius(m) > .75).length > 12);
  assert.ok(a.nodes.filter((m) => m.kind === 'person' && radius(m) < .3).length > 20);
  for (const m of a.nodes) {
    const n = b.map.get(m.id);
    assert.deepEqual([n.x, n.y, n.z], [m.x, m.y, m.z]);
  }
  assert.equal(layout([], 9743).dust.length, 17500);
});

test('无引用边也能悬停看人物关联，移开收线，单独绘制连线不读取正文', async () => {
  const mem = Array.from({ length: 12 }, (_, i) => ({ kind: 'memory', id: 'm' + i }));
  const person = { kind: 'person', id: 'person:p1', personId: 'p1' };
  const data = graph({ nodes: [...mem, person], edges: [], personLinks: [
    { from: 'missing', to: person.id }, { from: person.id, to: 'm1' }, { from: 'm1', to: 'm2' },
    ...mem.map((n) => ({ from: n.id, to: person.id })),
  ] });
  const scope = {};
  vm.runInNewContext(src.slice(src.indexOf("    const BG = '#071727'"), src.indexOf('    function starDayNum(s)')) + ';globalThis.layout=starLayout;', scope);
  const layout = scope.layout(data);
  assert.equal(layout.edges.length, mem.length);
  const B = boot({ reduced: true }), urls = [];
  B.sandbox.fetch = fakeFetch(urls, { graph: data });
  await B.enterGraph();
  assert.equal(B.calls.stroke || 0, 0);
  function hover(id, count) {
    const n = layout.map.get(id), y = n.y * Math.cos(.3) - n.z * Math.sin(.3);
    const depth = n.z * Math.cos(.3) + n.y * Math.sin(.3), k = Math.min(.415 * 800, .62 * 520) * 1.16 / (1 - depth * .19);
    B.calls.stroke = 0;
    B.canvas.fire('pointermove', { clientX: 800 * .545 + (n.x * .95 + y * .29) * k, clientY: 520 * .52 + (y * .64 - n.x * .24) * k, pointerId: 1 });
    assert.equal(B.calls.stroke, count, id);
    B.calls.stroke = 0; B.canvas.fire('pointerleave', {}); assert.equal(B.calls.stroke, 0);
  }
  hover(person.id, 6); hover('m1', 1); hover('m11', 1);
  assert.ok(!urls.some((url) => url.includes('/bodies?')));
});

test('鼠标稍停显示可读详情，经过不查正文，移开和 Esc 收起，轻点仍供触屏使用', async () => {
  const B = boot({ reduced: true }), urls = [], timers = new Set();
  B.sandbox.setTimeout = (fn) => { timers.add(fn); return fn; };
  B.sandbox.clearTimeout = (fn) => timers.delete(fn);
  B.sandbox.fetch = fakeFetch(urls, { graph: graph({ nodes: [{ kind: 'memory', id: 'm1', type: 'heard' }], edges: [] }) });
  let el = await B.enterGraph();
  const draw = () => { el = B.render({ api: B.api }); };
  const flush = () => { for (const fn of [...timers]) { timers.delete(fn); fn(); } draw(); };
  const cv = () => find(el, (e) => e.type === 'canvas').props;
  const peek = () => find(el, (e) => e.props?.className === 'star-peek');
  const [spot] = findHoverSpots(B, 1);
  const e = { pointerType: 'mouse', currentTarget: B.canvas, pointerId: 1, button: 0, clientX: spot.x, clientY: spot.y };
  function move() { B.canvas.fire('pointermove', e); cv().onPointerMove(e); }
  move(); cv().onPointerLeave(); flush();
  assert.ok(!peek() && !urls.some((u) => u.includes('/bodies?')));
  move(); flush(); await tick(); draw();
  assert.match(text(peek()), /听到的话.*正文-m1/);
  cv().onPointerLeave(); peek().props.onPointerEnter(); flush(); assert.ok(peek());
  peek().props.onPointerLeave(); draw(); assert.ok(!peek());
  move(); flush(); B.fire('keydown', { key: 'Escape' }); draw(); assert.ok(!peek());
  for (const pointerType of ['mouse', 'touch']) {
    const input = { ...e, pointerType };
    B.canvas.fire('pointerdown', input); cv().onPointerDown(input);
    B.canvas.fire('pointerup', input); cv().onPointerUp(input); draw();
    assert.equal(!!find(el, (v) => v.props?.className === 'star-detail'), pointerType === 'touch');
  }
  assert.equal(timers.size, 0);
});
