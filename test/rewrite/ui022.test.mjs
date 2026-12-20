import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const src = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children);
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byCls = (el, cls) => find(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const byId = (el, id) => find(el, (e) => e.props && e.props.id === id);
const byAria = (el, label) => find(el, (e) => e.type === 'button' && e.props['aria-label'] === label);
const two = (n) => (n < 10 ? '0' : '') + n;
const ymd = (d) => d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
const moveDay = (s, n) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? ymd(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)) : ymd(new Date()); };
const zhDate = (s) => Number(s.slice(0, 4)) + '年' + Number(s.slice(5, 7)) + '月' + Number(s.slice(8, 10)) + '日';
const shortZh = (s) => Number(s.slice(5, 7)) + '月' + Number(s.slice(8, 10)) + '日';
function mkGraph(date) {
  return { ok: true, range: { date, timeZone: 'UTC', start: date + 'T00:00:00.000Z', end: date + 'T23:59:59.000Z' },
    stats: { totalNodes: 7, totalEdges: 3, byKind: { memory: 4, person: 1, entity: 1, milestone: 1 }, byEdgeKind: { revision: 1, contradiction: 1, source: 1 } },
    nodes: [
      { id: 'm1', kind: 'memory', ts: date + 'T01:00:00.000Z', type: 'utterance', action: 'say' },
      { id: 'm2', kind: 'memory', ts: date + 'T02:00:00.000Z', type: 'heard', action: 'hear' },
      { id: 'm3', kind: 'memory', ts: date + 'T03:00:00.000Z', type: 'reflect', action: 'think' },
      { id: 'm4', kind: 'memory', ts: date + 'T04:00:00.000Z', type: 'revise', action: 'say' },
      { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: date + 'T05:00:00.000Z' },
      { id: 'entity:e1', ref: 'e1', kind: 'entity', ts: date + 'T05:00:00.000Z', body: '印象正文', subject: 'p1', refs: ['m1'], status: 'stated' },
      { id: 'milestone:first-reflection', kind: 'milestone', label: '第一次反思', at: date + 'T02:00:00.000Z', quote: '反思', milestoneKind: 'first-reflection', ring: true, refs: ['m2'] },
    ],
    edges: [{ from: 'm1', to: 'm2', kind: 'source' }, { from: 'm2', to: 'm3', kind: 'revision' }, { from: 'm3', to: 'm4', kind: 'contradiction' }],
    truncated: true, limits: { nodes: 300, edges: 600 } };
}
function boot(opts = {}) {
  let captured = null, cur = null, main = null, rafId = 0, clock = 0;
  const timers = new Map(), cleared = [], urls = [], els = [], docEv = {}, ev = {}, calls = {}, states = new Map(), active = new Set(), rafQ = new Map();
  const sandbox = { setInterval: (fn, ms) => { const id = (rafId += 1000); timers.set(id, { fn, ms }); return id; }, clearInterval: (id) => { timers.delete(id); cleared.push(id); }, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(src, sandbox);
  const doc = { hidden: false, head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; }, addEventListener(k, f) { (docEv[k] = docEv[k] || []).push(f); }, removeEventListener(k, f) { docEv[k] = (docEv[k] || []).filter((x) => x !== f); } };
  sandbox.document = doc;
  const ctx = new Proxy({}, { get(t, k) { if (k === 'createRadialGradient') return () => ({ addColorStop() {} }); if (typeof k !== 'string' || k === 'then') return undefined; return (...a) => { calls[k] = (calls[k] || 0) + 1; if (k === 'arc') calls.sig = (calls.sig || 0) + a[0] * 1.37 + a[1] * 2.11 + a[2] * 3.7; }; }, set(t, k, v) { t[k] = v; return true; } });
  const rect = opts.rect || { left: 0, top: 0, width: 800, height: 520 };
  const canvas = { className: '', style: {}, width: 0, height: 0, getContext(kind) { return kind === '2d' && !opts.noCtx ? ctx : null; }, getBoundingClientRect() { return rect; }, focus() { canvas.focused = (canvas.focused || 0) + 1; }, addEventListener(k, f) { (ev[k] = ev[k] || []).push(f); }, removeEventListener(k, f) { ev[k] = (ev[k] || []).filter((x) => x !== f); }, fire(k, e) { for (const f of (ev[k] || []).slice()) f(e); } };
  sandbox.requestAnimationFrame = (fn) => { const id = (rafId += 1); rafQ.set(id, fn); return id; };
  sandbox.cancelAnimationFrame = (id) => { rafQ.delete(id); };
  sandbox.performance = { now: () => clock };
  if (opts.dpr != null) sandbox.devicePixelRatio = opts.dpr;
  sandbox.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() { this.disconnected = true; } };
  sandbox.window.matchMedia = (q) => ({ media: q, matches: !!opts.reduced, addEventListener() {}, removeEventListener() {} });
  sandbox.fetch = async (url) => {
    urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith('/perch/api/graph?')) return resJ(mkGraph(new URL('http://x' + url).searchParams.get('date')));
    if (url.startsWith('/perch/api/bodies?')) { const ids = new URL('http://x' + url).searchParams.get('ids').split(','); return resJ({ ok: true, items: ids.map((id) => ({ id, body: '正文-' + id, epistemic: 'fact', truncated: false })), missing: [] }); }
    return resJ({ ok: false });
  };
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
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      active.add(el.type); let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children); return { type: el.type, props };
  }
  const render = (props) => {
    active.clear(); const out = node({ type: main.c, props: props || { api } });
    for (const [t, s] of states) if (!active.has(t)) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); }
    return out;
  };
  const runFrames = (n = 1) => { for (let i = 0; i < n; i += 1) { clock += 16; const q = [...rafQ.values()]; rafQ.clear(); for (const fn of q) fn(clock); } };
  const enterGraph = async () => {
    let el = render(); await tick(); el = render(); btn(el, '记忆图谱').props.onClick(); el = render(); btn(el, '星图').props.onClick(); el = render();
    for (let i = 0; i < 4; i += 1) await tick(); return render();
  };
  const settle = async (n = 4) => { for (let i = 0; i < n; i += 1) await tick(); return render(); };
  return { api, render, settle, enterGraph, canvas, calls, rafQ, runFrames, ev, timers, cleared, urls, sandbox };
}
const lastGraphDate = (B) => { const g = B.urls.filter((u) => u.startsWith('/perch/api/graph?')).pop(); return g ? new URL('http://x' + g).searchParams.get('date') : null; };
const todayStr = ymd(new Date()), startStr = moveDay(todayStr, -43);

test('ui-022 外围 DOM：专用 star-page 外壳/顶栏导航/标题统计/提示/图例/按钮/时间轴/脚注/列表回退与导航行为', async () => {
  const B = boot(); let el = await B.enterGraph();
  const root = byCls(el, 'perch-app'); assert.equal(root.props.className, 'perch-app star-page'); assert.equal(root.props['data-scene'], undefined); assert.equal(root.props['data-page'], undefined); assert.equal(root.props['data-light'], undefined);
  for (const c of ['pl-air', 'pl-land', 'pl-art', 'ph-first', 'pf-head']) assert.equal(byCls(el, c), null, '星图不接环境光/首批壳：' + c);
  const logo = byCls(byCls(el, 'star-brand'), 'star-logo'); assert.equal(logo.type, 'img'); assert.equal(logo.props.src, '/perch/assets?name=wordmark.svg'); assert.equal(logo.props.alt, 'perch');
  const nav = all(byCls(el, 'star-nav'), (e) => e.type === 'button');
  assert.deepEqual(nav.map((b) => [text(b), b.props['aria-current'] || null]), [['首页', null], ['今天', null], ['记忆图谱', null], ['星图', 'page']]);
  assert.equal(text(find(el, (e) => e.type === 'h1')), '星图');
  assert.equal(text(byCls(el, 'star-stats')), '事件 4人物 1实体 1');
  assert.equal(text(byCls(el, 'star-hint')), '悬停看详情和连线，触屏轻点查看');
  assert.equal(text(byCls(el, 'star-key')), '记忆人物实体'); assert.equal(all(el, (e) => e.type === 'i' && /star-dot/.test(e.props.className)).length, 3);
  for (const t of ['读图说明', '停止旋转', '复位', '回放成长']) assert.ok(btn(el, t), t);
  assert.equal(btn(el, '读图说明').props['aria-expanded'], 'false'); assert.equal(btn(el, '读图说明').props['aria-controls'], 'star-help');
  assert.equal(byId(el, 'star-help').props.hidden, true); assert.ok(text(byId(el, 'star-help')).includes('亮星代表记忆、人物或实体'));
  assert.equal(byAria(el, '放大').props.children, '＋'); assert.equal(byAria(el, '缩小').props.children, '−');
  const range = find(el, (e) => e.type === 'input' && e.props.type === 'range'); assert.equal(range.props.min, 0); assert.equal(range.props.max, 43); assert.equal(range.props.value, 43); assert.equal(range.props['aria-label'], '查看日期');
  assert.equal(text(byCls(el, 'star-ends')), shortZh(startStr) + '今天 ' + shortZh(todayStr));
  assert.ok(text(byCls(el, 'star-when')).includes(zhDate(todayStr)) && text(byCls(el, 'star-when')).includes('4 条事件 · 1 个人物'));
  assert.ok(text(el).includes('✧ 第一次反思 · ' + shortZh(todayStr)), '里程碑只用授权节点 label/at');
  assert.ok(text(byCls(el, 'star-foot')).includes('星图最多展示 300 个可读节点。上方统计涵盖截至所选日期的全部可见记录。'));
  assert.equal(btn(el, '结构化列表').props['aria-expanded'], 'false'); assert.equal(byId(el, 'star-list').props.hidden, true);
  const menu = find(el, (e) => e.type === 'button' && e.props.className === 'star-menu'); assert.equal(menu.props['aria-expanded'], 'false'); menu.props.onClick(); el = B.render();
  const menu2 = find(el, (e) => e.type === 'button' && e.props.className === 'star-menu'); assert.equal(menu2.props['aria-expanded'], 'true'); assert.ok(byCls(el, 'star-nav').props.className.includes('star-nav-open')); menu2.props.onClick(); el = B.render();
  btn(byCls(el, 'star-nav'), '记忆图谱').props.onClick(); el = B.render(); assert.equal(byCls(el, 'perch-app').props.className, 'perch-app ph-first'); assert.equal(text(find(el, (e) => e.type === 'h1')), '记忆图谱');
  btn(el, '星图').props.onClick(); el = B.render(); el = await B.settle(); assert.equal(byCls(el, 'perch-app').props.className, 'perch-app star-page');
  byAria(el, '返回首页').props.onClick(); el = B.render(); assert.equal(byCls(el, 'perch-app').props.className, 'perch-app ph-home');
});

test('ui-022 读图说明开合 / 停止旋转暂停内核 / 继续旋转 / 缩放加减共用范围 / 复位', async () => {
  const B = boot(); let el = await B.enterGraph(); const baseSig = B.calls.sig;
  btn(el, '读图说明').props.onClick(); el = B.render(); assert.equal(btn(el, '读图说明').props['aria-expanded'], 'true'); assert.equal(byId(el, 'star-help').props.hidden, false);
  btn(el, '读图说明').props.onClick(); el = B.render(); assert.equal(btn(el, '读图说明').props['aria-expanded'], 'false'); assert.equal(byId(el, 'star-help').props.hidden, true);
  assert.equal(B.rafQ.size, 1, '自动旋转排帧'); assert.equal(btn(el, '停止旋转').props['aria-pressed'], 'false');
  btn(el, '停止旋转').props.onClick(); el = B.render(); assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true'); assert.equal(B.rafQ.size, 0, '停止旋转取消内核帧');
  const arcs = B.calls.arc; B.runFrames(3); assert.equal(B.calls.arc, arcs, '停止后不再重绘');
  btn(el, '继续旋转').props.onClick(); el = B.render(); assert.equal(btn(el, '停止旋转').props['aria-pressed'], 'false'); assert.ok(B.rafQ.size >= 1, '继续旋转恢复排帧'); B.runFrames(1); assert.ok(B.calls.arc > arcs, '恢复后自动旋转重绘');
  btn(el, '停止旋转').props.onClick(); el = B.render();
  B.calls.sig = 0; byAria(el, '放大').props.onClick(); const plus1 = B.calls.sig; assert.notEqual(plus1, 0); assert.notEqual(plus1, baseSig, '放大改变投影');
  for (let i = 0; i < 40; i += 1) byAria(el, '放大').props.onClick(); B.calls.sig = 0; byAria(el, '放大').props.onClick(); const maxSig = B.calls.sig; B.calls.sig = 0; byAria(el, '放大').props.onClick(); assert.equal(B.calls.sig, maxSig, '放大上限 2.5：继续点不再改变画面');
  for (let i = 0; i < 80; i += 1) byAria(el, '缩小').props.onClick(); B.calls.sig = 0; byAria(el, '缩小').props.onClick(); const minSig = B.calls.sig; B.calls.sig = 0; byAria(el, '缩小').props.onClick(); assert.equal(B.calls.sig, minSig, '缩放下限 .55：继续点不再改变画面');
  B.calls.sig = 0; btn(el, '复位').props.onClick(); el = B.render(); assert.ok(Math.abs(B.calls.sig - baseSig) < 1e-6, '复位回初始相机与缩放（画面签名回到首帧）'); assert.ok(B.calls.arc > 0, '复位立即重绘');
  assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true', '复位保留手动停止状态'); B.runFrames(2); assert.equal(B.rafQ.size, 0, '停止态复位不恢复自动旋转'); const still = B.calls.arc; B.runFrames(3); assert.equal(B.calls.arc, still, '停止态复位后不再重绘');
});

test('ui-022 成长时间轴：滑杆按授权 date 重取、回放成长/暂停回放、900ms 步进与清理', async () => {
  const B = boot(); let el = await B.enterGraph(); const range = () => find(el, (e) => e.type === 'input' && e.props.type === 'range');
  range().props.onChange({ target: { value: '0' } }); el = B.render(); el = await B.settle(); assert.equal(lastGraphDate(B), startStr, '滑到左端请求 start date'); assert.equal(range().props.value, 0); assert.ok(text(byCls(el, 'star-when')).includes(zhDate(startStr)));
  btn(el, '回放成长').props.onClick(); el = B.render(); el = await B.settle(); assert.equal(text(btn(byCls(el, 'star-time'), '暂停回放')), '暂停回放'); assert.equal(B.timers.size, 1); const [tid, t] = [...B.timers.entries()][0]; assert.equal(t.ms, 900); assert.equal(lastGraphDate(B), startStr);
  t.fn(); el = B.render(); el = await B.settle(); assert.equal(lastGraphDate(B), moveDay(startStr, 1), '回放按日推进时间切片'); assert.equal(range().props.value, 1); assert.equal(B.timers.size, 1, '推进时定时器保持一个');
  btn(el, '暂停回放').props.onClick(); el = B.render(); assert.equal(btn(el, '继续回放').props.children, '继续回放'); assert.equal(B.timers.size, 0); assert.ok(B.cleared.includes(tid), '暂停清理 interval'); assert.equal(lastGraphDate(B), moveDay(startStr, 1), '暂停后不再推进');
});

test('ui-022 结构化列表回退：默认收起可展开；节点/人物/实体/关系/出处/统计完整；列表打开详情、关闭后焦点回列表项', async () => {
  const B = boot(); let el = await B.enterGraph(); const list = () => byId(el, 'star-list'); assert.equal(list().props.hidden, true); assert.equal(all(list(), (e) => e.type === 'button').length, 7, '4 memory + 1 person + 1 entity + 1 milestone');
  btn(el, '结构化列表').props.onClick(); el = B.render(); assert.equal(btn(el, '收起列表').props['aria-expanded'], 'true'); assert.equal(list().props.hidden, false);
  const out = text(list());
  for (const s of ['只显示了部分节点，下面是稳定的展示选集', '总节点7', '总边3', '记忆4', '人物1', '实体1', '改口1', '矛盾1', '出处1', '连 线'.replace(' ', ''), 'm1 → m2', '出处（source）', 'm2 → m3', '改口（revision）', 'm3 → m4', '矛盾（contradiction）', 'id：m1', 'id：m2', 'id：m3', 'id：m4', 'personId：未命名人物', 'ref：e1', 'body：印象正文', 'label：第一次反思']) assert.ok(out.includes(s), '列表缺少：' + s);
  const opener = { focus() { opener.focused = (opener.focused || 0) + 1; } };
  find(list(), (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-memory').props.onClick({ currentTarget: opener }); el = B.render(); el = await B.settle();
  let d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail')); for (const s of ['详情', 'id：m1', '正文-m1', '事实']) assert.ok(d.includes(s), s); assert.ok(B.urls.includes('/perch/api/bodies?ids=m1'));
  btn(el, '关闭详情').props.onClick(); el = B.render(); assert.equal(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'), null); assert.equal(opener.focused, 1, '关闭详情焦点回列表项'); assert.equal(btn(el, '收起列表').props['aria-expanded'], 'true', '关闭详情保留列表开合状态');
  const n = B.urls.filter((u) => u.startsWith('/perch/api/bodies?')).length; find(list(), (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-person').props.onClick(); el = B.render(); d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  assert.ok(d.includes('personId：未命名人物') && d.includes('lastTs：' + todayStr)); assert.equal(B.urls.filter((u) => u.startsWith('/perch/api/bodies?')).length, n, '人物详情不取正文');
});

test('ui-022 点选准确性：悬停命中与鼠标点选 m2/m3 各自命中正确节点，空白处不误开详情', async () => {
  const B = boot(); let el = await B.enterGraph(); const date = todayStr, g = mkGraph(date), c = {};
  vm.runInNewContext(src.slice(src.indexOf("    const BG = '#071727'"), src.indexOf('    function starDayNum(s)')) + ';globalThis.layout=starLayout;', c); const map = c.layout(g).map;
  const project = (p) => { const W = 800, H = 520, rot = 0, pitch = .3, orbit = 0, scale = 1.16; const ox = p.x * Math.cos(orbit) - p.y * Math.sin(orbit), oy = p.x * Math.sin(orbit) + p.y * Math.cos(orbit); const x = ox * Math.cos(rot) + p.z * Math.sin(rot), z = p.z * Math.cos(rot) - ox * Math.sin(rot), y = oy * Math.cos(pitch) - z * Math.sin(pitch), depth = z * Math.cos(pitch) + oy * Math.sin(pitch); const k = Math.min(.415 * W, .62 * H) * scale / (1 - depth * .19); return { x: W * .545 + (x * .95 + y * .29) * k, y: H * .52 + (y * .64 - x * .24) * k }; };
  const p2 = project(map.get('m2')), p3 = project(map.get('m3')); assert.ok(Math.hypot(p2.x - p3.x, p2.y - p3.y) > 40, '两节点投影分离可区分');
  const click = async (pt) => { B.canvas.fire('pointermove', { clientX: pt.x, clientY: pt.y, pointerId: 1 }); assert.equal(B.canvas.style.cursor, 'pointer', '悬停命中节点出 pointer'); B.canvas.fire('pointerdown', { button: 0, clientX: pt.x, clientY: pt.y, pointerId: 1 }); B.canvas.fire('pointerup', { clientX: pt.x, clientY: pt.y, pointerId: 1 }); el = B.render(); el = await B.settle(); return text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail')); };
  let d = await click(p2); assert.ok(d.includes('id：m2') && d.includes('正文-m2') && !d.includes('id：m3'), '点 m2 投影点命中 m2：' + d.slice(0, 80)); assert.equal(B.urls.filter((u) => u.startsWith('/perch/api/bodies?')).pop(), '/perch/api/bodies?ids=m2');
  btn(el, '关闭详情').props.onClick(); el = B.render(); assert.equal(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'), null);
  B.canvas.fire('pointerdown', { button: 0, clientX: 2, clientY: 2, pointerId: 2 }); B.canvas.fire('pointerup', { clientX: 2, clientY: 2, pointerId: 2 }); el = B.render(); el = await B.settle(); assert.equal(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'), null, '空白处不误开详情');
  d = await click(p3); assert.ok(d.includes('id：m3') && d.includes('正文-m3') && !d.includes('id：m2'), '点 m3 投影点命中 m3：' + d.slice(0, 80)); assert.equal(B.urls.filter((u) => u.startsWith('/perch/api/bodies?')).pop(), '/perch/api/bodies?ids=m3');
});

test('ui-022 窄屏画布：稳定后 CSS/backing 比例（390 内容宽、dpr 封顶 2）、高分辨率封顶公式、reduced-motion 初次静止、窄屏无溢出规则', async () => {
  const cssW = 390 * (1 - 2 * .055), cssH = 560;
  const N = boot({ rect: { left: 0, top: 0, width: cssW, height: cssH }, dpr: 3, reduced: true }); let el = await N.enterGraph();
  assert.equal(N.rafQ.size, 0, 'reduced-motion 初次进入静止'); assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true'); assert.ok(N.calls.arc > 0, '静止仍画首帧');
  btn(el, '继续旋转').props.onClick(); el = N.render(); assert.equal(N.rafQ.size, 1, '用户主动继续旋转后开始排帧'); assert.ok(btn(el, '停止旋转'));
  btn(el, '复位').props.onClick(); el = N.render(); assert.equal(btn(el, '停止旋转').props['aria-pressed'], 'false', '复位不改旋转开关（仍在旋转）'); N.runFrames(1); assert.equal(N.rafQ.size, 1, '复位后继续旋转仍排帧');
  assert.ok(Math.abs(cssW - 347.1) < 1e-9); assert.equal(N.canvas.width, Math.round(cssW * 2)); assert.equal(N.canvas.height, Math.round(cssH * 2)); assert.ok(Math.abs(N.canvas.width / N.canvas.height - cssW / cssH) < .002, 'backing 宽高比与 CSS 盒一致');
  assert.equal(N.sandbox.document.body, undefined);
  const H = boot({ rect: { left: 0, top: 0, width: 1600, height: 1200 }, dpr: 2, reduced: true }); await H.enterGraph();
  const cap = Math.min(2, 2, Math.sqrt(6000000 / (1600 * 1200))); assert.ok(cap < 2 && cap > 1.7); assert.equal(H.canvas.width, Math.round(1600 * cap)); assert.equal(H.canvas.height, Math.round(1200 * cap)); assert.ok(H.canvas.width * H.canvas.height <= 6000000 + 2000, 'backing 总像素受 6000000 上限约束');
  const star = src.slice(src.indexOf('const STAR_CSS = `'), src.indexOf('`;', src.indexOf('const STAR_CSS = `')));
  for (const s of ['container:perchstar / inline-size', 'overflow:hidden', '.perch-app .star-stage .perch-star-canvas{position:absolute;inset:0;display:block;width:100%;height:100%', '@container perchstar (max-width:760px){', '@container perchstar (max-width:480px){', '.perch-app .star-nav{display:none}', '.perch-app .star-menu{display:inline-flex}', '.perch-app .star-actions .star-spin-btn{display:none}', '.perch-app .star-top{flex-basis:72px;height:72px;grid-template-columns:1fr auto;padding:0 5.5cqw}', '.perch-app .star-hint{top:74px;left:0;right:auto;transform:none;max-width:82%;white-space:normal', 'left:5.5cqw;right:5.5cqw']) assert.ok(star.includes(s), '窄屏规则缺失：' + s);
  assert.ok(!/(?:^|[;{])width:\s*(?:3[5-9]\d|[4-9]\d\d|\d{4,})px/.test(star), '星图外围无超过内容宽的固定像素宽（弹层用 min(…, %/cqw)）');
});

test('ui-022 层叠回归：详情浮层 z-index 高于列表/说明/控件，展开列表后详情及关闭按钮仍渲染', async () => {
  const star = src.slice(src.indexOf('const STAR_CSS = `'), src.indexOf('`;', src.indexOf('const STAR_CSS = `')));
  const zi = (cls) => Number(new RegExp('\\.perch-app \\.' + cls + '\\{[^}]*z-index:(\\d+)').exec(star)[1]);
  const listZ = zi('star-list'), detailZ = zi('star-detail');
  assert.ok(detailZ >= 12 && detailZ > listZ, '详情层级必须高于列表：detail=' + detailZ + ', list=' + listZ);
  assert.ok(detailZ > zi('star-help') && detailZ > zi('star-actions'), '详情也要高于读图说明与控件');
  const B = boot(); let el = await B.enterGraph(); btn(el, '结构化列表').props.onClick(); el = B.render(); assert.equal(byId(el, 'star-list').props.hidden, false);
  find(byId(el, 'star-list'), (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-memory').props.onClick({ currentTarget: { focus() {} } }); el = B.render(); el = await B.settle();
  const layer = byCls(el, 'star-detail'), list = byId(el, 'star-list');
  assert.ok(layer && text(layer).includes('关闭详情') && text(layer).includes('id：m1'), '展开列表时详情浮层与关闭按钮已渲染');
  assert.equal(all(list, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes('star-detail')).length, 0, '详情不是列表子级');
  assert.equal(all(byCls(el, 'star-main'), (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes('star-detail')).length, 1, '详情与列表同处 .star-main 层叠上下文，由 z-index 决定在上');
});

test('ui-022 Canvas 降级：!starOk 自动展开结构化列表、提示类与样式对齐且列表可见', async () => {
  const B = boot({ noCtx: true }); let el = await B.enterGraph(); el = B.render();
  assert.equal(B.rafQ.size, 0); assert.equal(B.calls.arc || 0, 0);
  const note = byCls(el, 'star-note'); assert.ok(note && note.props.className.split(' ').includes('perch-note')); assert.equal(text(note), '这个环境画不了星图，下面是列表');
  assert.ok(byCls(el, 'star-stage').props.className.includes('perch-star-off'));
  const list = byId(el, 'star-list'); assert.equal(list.props.hidden, false, '降级时结构化列表自动展开'); assert.ok(list.props.className.split(' ').includes('star-list-degrade'));
  assert.equal(btn(el, '结构化列表'), null); assert.equal(btn(el, '收起列表'), null, '降级时列表常开，不显示会误导的开合按钮');
  const out = text(list); for (const s of ['m1', 'personId：未命名人物', 'ref：e1', 'm1 → m2', '出处（source）']) assert.ok(out.includes(s), s);
  for (const s of ['.perch-app .star-stage.perch-star-off .star-note{position:static', '.perch-app .star-stage.perch-star-off .star-hint,.perch-app .star-stage.perch-star-off .star-key{display:none}', '.perch-app .star-list-degrade{position:static', 'flex:1 1 0%;min-height:0;margin:10px 0 8px']) assert.ok(src.includes(s), '降级可见性规则缺失：' + s);
});

test('ui-022 容器/侧栏变化：外层 ResizeObserver 调内核 resize 边界，窄屏 backing 随 CSS 尺寸重算（不改冻结渲染块）', async () => {
  assert.ok(src.includes('ctl.resize = () => resize();'), '内核边界暴露 resize（位于冻结渲染块之前）');
  assert.ok(src.includes("new ResizeObserver(() => { try { if (ctlRef.current && typeof ctlRef.current.resize === 'function') ctlRef.current.resize(); }"), '外层监听星图容器并调用内核 resize');
  const a = src.indexOf('          ctl.resize = () => resize();');
  const b = src.indexOf('        const cv = cvRef.current, g = view.data;');
  assert.ok(a > 0 && b > a, 'resize 接线只在冻结渲染块前，冻结块仍从 const cv 原样开始');
});
