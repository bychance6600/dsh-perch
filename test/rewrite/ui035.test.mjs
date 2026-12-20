import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
const todayStr = ymd(new Date()), startStr = moveDay(todayStr, -43), prevStr = moveDay(todayStr, -1);
const lastGraphDate = (B) => { const g = B.urls.filter((u) => u.startsWith('/perch/api/graph?')).pop(); return g ? new URL('http://x' + g).searchParams.get('date') : null; };
const rangeOf = (el) => find(el, (e) => e.type === 'input' && e.props.type === 'range');
function mkGraph(date, nodes) {
  return { ok: true, range: { date, timeZone: 'Asia/Shanghai', start: date + 'T00:00:00.000Z', end: date + 'T23:59:59.000Z' },
    stats: { totalNodes: 5, totalEdges: 2, byKind: { memory: 3, person: 1, entity: 1, milestone: 0 }, byEdgeKind: { revision: 1, contradiction: 0, source: 1 } },
    nodes: nodes || [
      { id: 'm1', kind: 'memory', ts: date + 'T01:00:00.000Z', type: 'utterance', action: 'say' },
      { id: 'm2', kind: 'memory', ts: date + 'T02:00:00.000Z', type: 'heard', action: 'hear' },
      { id: 'm3', kind: 'memory', ts: date + 'T03:00:00.000Z', type: 'reflect', action: 'think' },
      { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: date + 'T05:00:00.000Z' },
      { id: 'entity:e1', ref: 'e1', kind: 'entity', ts: date + 'T05:00:00.000Z', body: '印象正文', subject: 'p1', refs: ['m1'], status: 'stated' },
    ],
    edges: [{ from: 'm1', to: 'm2', kind: 'source' }, { from: 'm2', to: 'm3', kind: 'revision' }], truncated: true, limits: { nodes: 300, edges: 600 } };
}
function boot(opts = {}) {
  let captured = null, cur = null, main = null, rafId = 0, clock = 0, lastX = null;
  const timers = new Map(), cleared = [], urls = [], els = [], docEv = {}, ev = {}, calls = {}, states = new Map(), active = new Set(), rafQ = new Map();
  const sandbox = { setInterval: (fn, ms) => { const id = (rafId += 1000); timers.set(id, { fn, ms }); return id; }, clearInterval: (id) => { timers.delete(id); cleared.push(id); }, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  const RealDTF = Intl.DateTimeFormat;
  sandbox.Intl = { DateTimeFormat: function (...a) { return a.length ? new RealDTF(...a) : new RealDTF('en-US', { timeZone: 'Asia/Shanghai' }); } };
  vm.runInNewContext(src, sandbox);
  const doc = { hidden: false, head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; }, addEventListener(k, f) { (docEv[k] = docEv[k] || []).push(f); }, removeEventListener(k, f) { docEv[k] = (docEv[k] || []).filter((x) => x !== f); } };
  sandbox.document = doc;
  const ctx = new Proxy({}, { get(t, k) { if (k === 'createRadialGradient') return () => ({ addColorStop() {} }); if (typeof k !== 'string' || k === 'then') return undefined; return (...a) => { calls[k] = (calls[k] || 0) + 1; if (k === 'arc') calls.sig = (calls.sig || 0) + a[0] * 1.37 + a[1] * 2.11 + a[2] * 3.7; }; }, set(t, k, v) { t[k] = v; return true; } });
  const rect = opts.rect || { left: 0, top: 0, width: 800, height: 520 };
  const canvas = { className: '', style: {}, width: 0, height: 0, focused: 0, focus() { canvas.focused += 1; }, getContext(kind) { return kind === '2d' ? ctx : null; }, getBoundingClientRect() { return rect; }, addEventListener(k, f) { (ev[k] = ev[k] || []).push(f); }, removeEventListener(k, f) { ev[k] = (ev[k] || []).filter((x) => x !== f); }, fire(k, e) { for (const f of (ev[k] || []).slice()) f(e); } };
  sandbox.requestAnimationFrame = (fn) => { const id = (rafId += 1); rafQ.set(id, fn); return id; };
  sandbox.cancelAnimationFrame = (id) => { rafQ.delete(id); };
  sandbox.performance = { now: () => clock };
  sandbox.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() {} disconnect() { this.disconnected = true; } };
  sandbox.window.matchMedia = (q) => ({ media: q, matches: !!opts.reduced, addEventListener() {}, removeEventListener() {} });
  sandbox.fetch = async (url) => {
    urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith('/perch/api/graph?')) { const d = new URL('http://x' + url).searchParams.get('date'); return resJ(opts.graph ? opts.graph(d) : mkGraph(d)); }
    if (url.startsWith('/perch/api/bodies?')) { const ids = new URL('http://x' + url).searchParams.get('ids').split(','); return resJ({ ok: true, items: ids.map((id) => ({ id, body: '正文-' + id, epistemic: 'fact', truncated: false })), missing: [] }); }
    return resJ({ ok: false });
  };
  const fakeReact = {
    createElement(type, props, ...ch) {
      const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch;
      if (type === 'canvas' && out.ref && typeof out.ref === 'object') out.ref.current = canvas;
      if (out.ref && typeof out.ref === 'object' && typeof out.className === 'string' && out.className.split(' ').includes('star-detail-x')) { const stub = { focused: 0, focus() { stub.focused += 1; } }; out.ref.current = stub; lastX = stub; }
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
  return { api, render, settle, enterGraph, canvas, calls, rafQ, runFrames, ev, timers, cleared, urls, sandbox, docEv, get lastX() { return lastX; } };
}

test('ui-035 时间轴双端：无隐藏步进按钮；滑杆/请求/aria-valuetext 同一边界；Home/End 后 Tab/Enter 不越界', async () => {
  const B = boot(); let el = await B.enterGraph();
  assert.equal(rangeOf(el).props.min, 0); assert.equal(rangeOf(el).props.max, 43); assert.equal(rangeOf(el).props.value, 43); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(todayStr));
  assert.equal(all(el, (e) => e.type === 'button' && (e.props.className === 'star-sr' || text(e.props.children) === '前一天' || text(e.props.children) === '后一天')).length, 0, '星图不再渲染隐藏的前一天/后一天按钮');
  assert.ok(!src.includes('star-sr'), '冗余隐藏步进按钮样式与 DOM 移除');
  const after = () => { const seq = [], nodes = all(el, (e) => e && e.type), i = nodes.indexOf(rangeOf(el)); for (let k = i + 1; k < nodes.length; k += 1) if (nodes[k].type === 'button' && typeof nodes[k].props.onClick === 'function') seq.push(nodes[k]); return seq; };
  for (const d of after()) { d.props.onClick({ currentTarget: { focus() {} } }); el = B.render(); el = await B.settle(); }
  assert.equal(rangeOf(el).props.value, 43); assert.equal(lastGraphDate(B), todayStr); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(todayStr));
  rangeOf(el).props.onChange({ target: { value: '0' } }); el = B.render(); el = await B.settle();
  assert.equal(rangeOf(el).props.value, 0); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(startStr)); assert.equal(lastGraphDate(B), startStr);
  for (const d of after()) { d.props.onClick({ currentTarget: { focus() {} } }); el = B.render(); el = await B.settle(); }
  assert.equal(rangeOf(el).props.value, 0); assert.equal(lastGraphDate(B), startStr); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(startStr));
  rangeOf(el).props.onChange({ target: { value: '99' } }); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), todayStr); assert.equal(rangeOf(el).props.value, 43); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(todayStr));
  rangeOf(el).props.onChange({ target: { value: '-5' } }); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), startStr); assert.equal(rangeOf(el).props.value, 0); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(startStr));
  for (const u of B.urls.filter((x) => x.startsWith('/perch/api/graph?'))) { const d = new URL('http://x' + u).searchParams.get('date'); assert.ok(d >= startStr && d <= todayStr, '请求日期不出 44 天边界：' + d); }
});

test('ui-035 回放续播：暂停显示继续回放、从停点续播；播到今日自动停并清 interval，再点从头开始', async () => {
  const B = boot(); let el = await B.enterGraph();
  const play = () => find(byCls(el, 'star-time'), (e) => e.props && e.props.className === 'star-play');
  const step = () => { const [id, t] = [...B.timers.entries()][0]; assert.ok(t, '回放中应有 interval'); t.fn(); el = B.render(); return id; };
  btn(el, '回放成长').props.onClick(); el = B.render(); el = await B.settle();
  assert.equal(play().props.children, '暂停回放'); assert.equal(B.timers.size, 1); assert.equal([...B.timers.values()][0].ms, 900); assert.equal(lastGraphDate(B), startStr);
  step(); el = await B.settle(); step(); el = await B.settle();
  assert.equal(lastGraphDate(B), moveDay(startStr, 2)); assert.equal(rangeOf(el).props.value, 2);
  const tid = [...B.timers.keys()][0];
  btn(el, '暂停回放').props.onClick(); el = B.render();
  assert.equal(play().props.children, '继续回放'); assert.equal(B.timers.size, 0); assert.ok(B.cleared.includes(tid)); assert.equal(lastGraphDate(B), moveDay(startStr, 2));
  el = await B.settle(); assert.equal(lastGraphDate(B), moveDay(startStr, 2), '暂停后不再推进');
  btn(el, '继续回放').props.onClick(); el = B.render();
  assert.equal(play().props.children, '暂停回放'); assert.equal(B.timers.size, 1); el = await B.settle();
  assert.equal(lastGraphDate(B), moveDay(startStr, 2), '续播不跳回起点（停点仍在）');
  step(); el = await B.settle(); assert.equal(lastGraphDate(B), moveDay(startStr, 3), '从停点继续前进一天');
  let guard = 0, tidEnd = null;
  while (B.timers.size && guard < 60) { tidEnd = step(); el = B.render(); el = await B.settle(); guard += 1; }
  assert.ok(guard < 60, '回放到今日应自动停'); assert.equal(lastGraphDate(B), todayStr); assert.equal(rangeOf(el).props.value, 43); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(todayStr));
  assert.equal(play().props.children, '回放成长', '播完自动停显示回放成长（不是继续回放）'); assert.equal(B.timers.size, 0); assert.ok(tidEnd && B.cleared.includes(tidEnd));
  btn(el, '回放成长').props.onClick(); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), startStr, '播完后再点从头'); assert.equal(play().props.children, '暂停回放'); assert.equal(B.timers.size, 1);
  step(); el = await B.settle(); assert.equal(lastGraphDate(B), moveDay(startStr, 1));
  btn(el, '暂停回放').props.onClick(); el = B.render(); assert.equal(play().props.children, '继续回放');
  rangeOf(el).props.onChange({ target: { value: '0' } }); el = B.render(); el = await B.settle();
  assert.equal(play().props.children, '回放成长', '手动拖滑杆停回放并回到初始态'); assert.equal(B.timers.size, 0);
  btn(el, '回放成长').props.onClick(); el = B.render(); el = await B.settle(); assert.equal(lastGraphDate(B), startStr, '拖滑杆后再点回放从头');
});

test('ui-035 旋转状态保持：手动停止后切日/回放切日不自动开始；内核重建后不排帧', async () => {
  const B = boot(); let el = await B.enterGraph();
  btn(el, '停止旋转').props.onClick(); el = B.render();
  assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true'); assert.equal(B.rafQ.size, 0);
  rangeOf(el).props.onChange({ target: { value: '42' } }); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), prevStr); assert.equal(rangeOf(el).props.value, 42); assert.ok(text(byCls(el, 'star-when')).includes(zhDate(prevStr)));
  assert.ok(btn(el, '继续旋转'), '切日后按钮仍是继续旋转'); assert.equal(btn(el, '停止旋转'), null); assert.equal(B.rafQ.size, 0, '内核重建后未自动排帧');
  const arcs = B.calls.arc; B.runFrames(3); assert.equal(B.calls.arc, arcs, '切日后内核保持停止：不重绘'); assert.equal(B.rafQ.size, 0);
  btn(el, '继续旋转').props.onClick(); el = B.render(); assert.equal(B.rafQ.size, 1, '继续旋转恢复排帧'); btn(el, '停止旋转').props.onClick(); el = B.render();
  btn(el, '回放成长').props.onClick(); el = B.render(); el = await B.settle(); assert.equal(lastGraphDate(B), startStr);
  assert.ok(btn(el, '继续旋转')); const arcs2 = B.calls.arc; B.runFrames(3); assert.equal(B.calls.arc, arcs2, '回放切日不自动开盘'); assert.equal(B.rafQ.size, 0);
  const t = [...B.timers.values()][0]; t.fn(); el = B.render(); el = await B.settle(); assert.equal(lastGraphDate(B), moveDay(startStr, 1)); assert.ok(btn(el, '继续旋转')); assert.equal(B.rafQ.size, 0);
  btn(el, '暂停回放').props.onClick(); el = B.render(); assert.equal(B.timers.size, 0);
});

test('ui-035/ui-036 窄屏旋转图标按钮（缩放组左侧、独立于回放）+ reduced 默认静止 + 拖动停转 + 复位回初值（保留旋转开关/日期）', async () => {
  const star = src.slice(src.indexOf('const STAR_CSS = `'), src.indexOf('`;', src.indexOf('const STAR_CSS = `')));
  assert.ok(star.includes('.perch-app .star-zoom .star-spin-icon{display:none}'));
  const narrow = star.slice(star.indexOf('@container perchstar (max-width:760px){'));
  assert.ok(narrow.includes('.perch-app .star-zoom .star-spin-icon{display:inline-flex}')); assert.ok(narrow.includes('.perch-app .star-actions .star-spin-btn{display:none}'));
  const B = boot(); let el = await B.enterGraph();
  const zoom = byCls(el, 'star-zoom'), kids = zoom.props.children;
  assert.equal(kids.length, 3); assert.equal(kids[0].props.className, 'star-btn star-spin-icon'); assert.equal(kids[0].props['aria-label'], '停止旋转'); assert.equal(kids[0].props['aria-pressed'], 'false');
  assert.equal(kids[1].props['aria-label'], '放大'); assert.equal(kids[2].props['aria-label'], '缩小');
  assert.ok(all(el, (e) => e.props && e.props.className === 'star-key').length === 1); assert.ok(all(el, (e) => e && e.props).indexOf(zoom) > all(el, (e) => e.props && e.props.className === 'star-key').indexOf(byCls(el, 'star-key')), '图例保留左侧，旋转图标在右下缩放组');
  assert.equal(all(byCls(el, 'star-time'), (e) => e.props && e.props.className === 'star-btn star-spin-icon').length, 0, '不与时间轴回放共用按钮');
  byAria(el, '停止旋转').props.onClick(); el = B.render();
  assert.equal(byAria(el, '继续旋转').props['aria-pressed'], 'true'); assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true', '宽屏文字按钮同步'); assert.equal(B.rafQ.size, 0);
  byAria(el, '继续旋转').props.onClick(); el = B.render();
  assert.equal(byAria(el, '停止旋转').props['aria-pressed'], 'false'); assert.ok(B.rafQ.size >= 1);
  const R = boot({ reduced: true }); const re = await R.enterGraph();
  assert.equal(R.rafQ.size, 0); assert.equal(byAria(re, '继续旋转').props['aria-pressed'], 'true'); assert.equal(btn(re, '继续旋转').props['aria-pressed'], 'true');
  // 宽屏手动停转后慢拖（无惯性）停住；复位回初值（rot=0/pitch=.3/orbit=0/scale=1.16）并立即重绘、保留旋转开关与日期
  btn(el, '停止旋转').props.onClick(); el = B.render(); assert.equal(B.rafQ.size, 0);
  B.canvas.fire('pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  B.canvas.fire('pointermove', { clientX: 150, clientY: 130, pointerId: 1 }); B.runFrames(11);
  B.canvas.fire('pointerup', { clientX: 150, clientY: 130, pointerId: 1 }); B.runFrames(1);
  // 停转态复位：立即重绘且相机回初值；旋转开关保持停止（wake 的一次空帧耗完后不再排帧/重绘）
  B.calls.sig = 0; btn(el, '复位').props.onClick(); el = B.render(); const initSig = B.calls.sig; assert.ok(initSig !== 0, '复位立即重绘'); assert.equal(btn(el, '继续旋转').props['aria-pressed'], 'true', '停止态复位保持停止');
  const arcsAfterReset = B.calls.arc; B.runFrames(2); assert.equal(B.rafQ.size, 0, '停止态复位不恢复自动旋转'); B.runFrames(3); assert.equal(B.calls.arc, arcsAfterReset, '停止态复位后不再重绘');
  // 切到昨天后停转态再复位：日期/滑杆/读屏日期保持，相机回初值（签名与初始相机一致），仍停止
  rangeOf(el).props.onChange({ target: { value: '42' } }); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), prevStr); assert.ok(btn(el, '继续旋转'));
  B.calls.sig = 0; btn(el, '复位').props.onClick(); el = B.render(); const daySig = B.calls.sig; assert.ok(daySig !== 0, '切日后复位立即重绘'); assert.ok(Math.abs(daySig - initSig) < 1e-6, '复位后相机回初值（与初始相机签名一致）'); assert.equal(lastGraphDate(B), prevStr); assert.equal(rangeOf(el).props.value, 42); assert.equal(rangeOf(el).props['aria-valuetext'], zhDate(prevStr)); assert.ok(text(byCls(el, 'star-when')).includes(zhDate(prevStr))); assert.ok(btn(el, '继续旋转')); assert.equal(btn(el, '停止旋转'), null);
  B.runFrames(2); assert.equal(B.rafQ.size, 0); assert.ok(btn(el, '继续旋转'));
  // 偏离初值（放大×2 + 拖转视角）后复位：立即重绘，rot/pitch/orbit/scale 全回初值
  byAria(el, '放大').props.onClick(); byAria(el, '放大').props.onClick();
  B.canvas.fire('pointerdown', { button: 0, clientX: 120, clientY: 120, pointerId: 3 });
  B.canvas.fire('pointermove', { clientX: 190, clientY: 150, pointerId: 3 }); B.runFrames(11);
  B.canvas.fire('pointerup', { clientX: 190, clientY: 150, pointerId: 3 }); B.runFrames(1);
  B.calls.sig = 0; byAria(el, '缩小').props.onClick(); assert.notEqual(B.calls.sig, initSig, '放大/拖转后视图偏离初值');
  B.calls.sig = 0; btn(el, '复位').props.onClick(); el = B.render(); assert.ok(B.calls.sig !== 0, '偏离后复位立即重绘'); assert.ok(Math.abs(B.calls.sig - initSig) < 1e-6, '复位恢复 rot=0/pitch=.3/orbit=0/scale=1.16（签名回初值）'); assert.equal(rangeOf(el).props.value, 42); assert.equal(lastGraphDate(B), prevStr); assert.ok(btn(el, '继续旋转'), '复位不改旋转开关（停止态仍停止）');
  B.runFrames(2); assert.equal(B.rafQ.size, 0); assert.ok(btn(el, '继续旋转'));
  // 拖动停转：onMove 令内核 spin=false，React onPointerUp 同步 UI 为继续旋转；切日保持停止；继续旋转恢复排帧
  btn(el, '继续旋转').props.onClick(); el = B.render(); assert.ok(B.rafQ.size >= 1);
  const cvEl = find(el, (e) => e.type === 'canvas');
  B.canvas.fire('pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 2 });
  B.canvas.fire('pointermove', { clientX: 160, clientY: 140, pointerId: 2 }); B.runFrames(11);
  B.canvas.fire('pointerup', { clientX: 160, clientY: 140, pointerId: 2 }); cvEl.props.onPointerUp(); B.runFrames(1); el = B.render();
  assert.ok(btn(el, '继续旋转'), '拖动停转后 UI 显示继续旋转'); assert.equal(B.rafQ.size, 0);
  rangeOf(el).props.onChange({ target: { value: '0' } }); el = B.render(); el = await B.settle();
  assert.equal(lastGraphDate(B), startStr); assert.ok(btn(el, '继续旋转'), '拖动停转后切日仍保持停止'); assert.equal(B.rafQ.size, 0);
  btn(el, '继续旋转').props.onClick(); el = B.render(); assert.ok(B.rafQ.size >= 1, '保持当前视角可单独继续旋转'); assert.ok(btn(el, '停止旋转'));
  // 旋转态复位：立即重绘、保持旋转（仍排帧继续转），不自动停止
  B.calls.sig = 0; btn(el, '复位').props.onClick(); el = B.render(); assert.ok(B.calls.sig !== 0, '旋转态复位立即重绘'); assert.equal(btn(el, '停止旋转').props['aria-pressed'], 'false', '旋转态复位保持旋转'); const arcsSpin = B.calls.arc; B.runFrames(1); assert.ok(B.calls.arc > arcsSpin && B.rafQ.size >= 1, '旋转态复位后继续排帧重绘');
});

test('ui-035 里程碑时区：按查询时区转日、纯日期不变、按实际时刻取最新、非法/空隐藏', async () => {
  const c = {}; vm.runInNewContext(src.slice(src.indexOf('    function two(n) {'), src.indexOf('    function localTz() {')) + src.slice(src.indexOf('    function starDayOf(s, tz) {'), src.indexOf('    function starReduced() {')) + ';globalThis.starShort=starShort;globalThis.starAt=starAt;globalThis.starDayOf=starDayOf;', c);
  assert.equal(c.starShort('2026-12-19T16:30:00Z', 'Asia/Shanghai'), '12月20日');
  assert.equal(c.starShort('2026-12-19T16:30:00Z', 'UTC'), '12月19日');
  assert.equal(c.starShort('2026-12-19', 'Asia/Shanghai'), '12月19日'); assert.equal(c.starShort('2026-12-19', 'America/Los_Angeles'), '12月19日');
  assert.equal(c.starShort('not-a-date', 'Asia/Shanghai'), ''); assert.equal(c.starShort('2026-13-40', 'Asia/Shanghai'), ''); assert.equal(c.starShort(null, 'Asia/Shanghai'), '');
  assert.ok(c.starAt('2026-12-19T16:30:00Z', 'Asia/Shanghai').t > c.starAt('2026-12-20T00:10:00+08:00', 'Asia/Shanghai').t);
  const withMs = (ms) => (d) => mkGraph(d, [{ id: 'm1', kind: 'memory', ts: d + 'T01:00:00.000Z', type: 'utterance', action: 'say' }].concat(ms));
  // 跨日 + 实际时刻排序：'偏晚' 的 UTC 日期是昨天但上海是今天 07:00，实际晚于 '偏早'（上海今天 06:00，UTC 昨天 22:00）
  const ms1 = [{ id: 'ms:y', kind: 'milestone', label: '偏早', at: todayStr + 'T06:00:00+08:00' }, { id: 'ms:x', kind: 'milestone', label: '偏晚', at: prevStr + 'T23:00:00Z' }, { id: 'ms:f', kind: 'milestone', label: '未来', at: '2099-01-01T00:00:00Z' }, { id: 'ms:bad', kind: 'milestone', label: '坏', at: 'not-a-date' }];
  let B = boot({ graph: withMs(ms1) }); let el = await B.enterGraph();
  assert.equal(text(byCls(el, 'star-milestone')), '✧ 偏晚 · ' + shortZh(todayStr));
  // 纯日期保持原日；比昨天的带时区时间戳更晚（截至所选日最新一条）
  const ms2 = [{ id: 'ms:p', kind: 'milestone', label: '纯日', at: todayStr }, { id: 'ms:o', kind: 'milestone', label: '旧', at: prevStr + 'T23:00:00+08:00' }];
  B = boot({ graph: withMs(ms2) }); el = await B.enterGraph();
  assert.equal(text(byCls(el, 'star-milestone')), '✧ 纯日 · ' + shortZh(todayStr));
  // 昨天的纯日期仍是昨天（不因时区变前一天/后一天），且比同日更早时刻的带时区时间戳新
  const ms3 = [{ id: 'ms:p0', kind: 'milestone', label: '昨日纯日', at: prevStr }, { id: 'ms:o2', kind: 'milestone', label: '更早', at: prevStr + 'T00:10:00+08:00' }];
  B = boot({ graph: withMs(ms3) }); el = await B.enterGraph();
  assert.equal(text(byCls(el, 'star-milestone')), '✧ 昨日纯日 · ' + shortZh(prevStr));
  // 只剩非法或空：隐藏
  B = boot({ graph: withMs([{ id: 'ms:bad2', kind: 'milestone', label: '坏', at: 'not-a-date' }]) }); el = await B.enterGraph();
  assert.equal(byCls(el, 'star-milestone'), null);
});

test('ui-035/ui-036 长详情：独立固定标题行（标题+×）与只滚正文分离、不遮正文/滚动条、移焦 ×、Esc/还焦、z12>z8', async () => {
  const star = src.slice(src.indexOf('const STAR_CSS = `'), src.indexOf('`;', src.indexOf('const STAR_CSS = `')));
  const zi = (cls) => Number(new RegExp('\\.perch-app \\.' + cls + '\\{[^}]*z-index:(\\d+)').exec(star)[1]);
  assert.ok(zi('star-detail') >= 12 && zi('star-detail') > zi('star-list'));
  assert.ok(/\.perch-app \.star-detail\{[^}]*max-height:82%;overflow:hidden/.test(star)); assert.ok(!/\.perch-app \.star-detail\{[^}]*overflow:auto/.test(star));
  assert.ok(star.includes('display:flex;flex-direction:column;max-height:82%;overflow:hidden'));
  assert.ok(star.includes('.perch-app .star-detail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:0 0 auto;margin:0 0 12px}'), '独立标题行 flex 行');
  assert.ok(star.includes('.perch-app .star-detail-title{') && !star.includes('.perch-app .star-detail .perch-graph-h{'), '标题样式独立（旧详情 .perch-graph-h 规则移除）');
  assert.ok(star.includes('.perch-app .star-detail-scroll{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;min-height:0;padding-right:2px;scrollbar-gutter:stable}'), '只滚正文、为滚动条留位');
  assert.ok(/\.perch-app \.star-detail-x\{appearance:none;flex:0 0 auto;width:32px;height:32px;/.test(star) && !/\.perch-app \.star-detail-x\{[^}]*position:absolute/.test(star), '× 随独立标题行布局，不再 absolute 盖在正文/滚动条上');
  assert.ok(star.includes('.perch-app .star-detail-x:focus-visible{outline:2px solid #ffe1af;outline-offset:2px}'));
  const B = boot(); let el = await B.enterGraph();
  btn(el, '结构化列表').props.onClick(); el = B.render();
  const opener = { focused: 0, focus() { opener.focused += 1; } };
  const item = () => find(byId(el, 'star-list'), (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-memory');
  item().props.onClick({ currentTarget: opener }); el = B.render();
  assert.ok(B.lastX && B.lastX.focused >= 1, '打开详情后焦点移入浮层内的 ×');
  el = await B.settle();
  const layer = byCls(el, 'star-detail'), x = byAria(el, '关闭详情');
  const head = byCls(el, 'star-detail-head'), scroll = byCls(el, 'star-detail-scroll'), title = byCls(el, 'star-detail-title');
  assert.ok(layer && layer.props.role === 'dialog'); assert.ok(x && x.props.type === 'button' && x.props.className.split(' ').includes('star-detail-x') && text(x) === '×');
  assert.ok(head && title && text(title) === '详情');
  assert.ok(layer.props.children.length === 2 && layer.props.children[0] === head && layer.props.children[1] === scroll, 'aside 仅两个直接子级：独立标题行 head + 滚动正文区 scroll');
  assert.ok(head.props.children[0] === title && head.props.children[1] === x && text(head) === '详情×', '标题与 × 同在固定标题行 head 内（× 为 head 第二个子级）');
  assert.equal(all(scroll, (e) => e.props && typeof e.props.className === 'string' && /star-detail-x|star-detail-head|star-detail-title/.test(e.props.className)).length, 0, '滚动区内不含标题行/×/标题');
  assert.equal(all(scroll, (e) => e.type === 'h2').length, 0, 'graphDetail 不再自带 h2，标题由外层统一生成');
  assert.equal(all(scroll, (e) => e.props && e.props.className === 'perch-graph-detail').length, 1, '正文（含底部关闭按钮）只在滚动区内');
  assert.equal(all(head, (e) => e.type === 'button').length, 1, 'head 内只有一个按钮（×）');
  assert.ok(text(layer).includes('正文-m1') && text(layer).includes('id：m1')); assert.ok(btn(el, '关闭详情'), '底部关闭按钮保留');
  assert.equal(find(scroll, (e) => e.type === 'button' && text(e.props.children) === '关闭详情') !== null, true, '底部关闭按钮在滚动正文区内（随正文滚到末尾）');
  assert.equal(B.docEv.keydown.length, 1, '打开时挂 keydown Esc 监听');
  byCls(el, 'star-detail').props.onKeyDown({ key: 'Escape' }); el = B.render();
  assert.equal(byCls(el, 'star-detail'), null, 'Esc 关闭详情'); assert.equal(opener.focused, 1, '关闭后焦点返回原列表项'); assert.equal(B.docEv.keydown.length, 0, '关闭后移除 keydown 监听');
  item().props.onClick({ currentTarget: opener }); el = B.render(); assert.ok(B.lastX && B.lastX.focused >= 1); el = await B.settle();
  assert.ok(byCls(el, 'star-detail')); assert.equal(B.docEv.keydown.length, 1);
  B.docEv.keydown[0]({ key: 'Escape' }); el = B.render();
  assert.equal(byCls(el, 'star-detail'), null); assert.equal(opener.focused, 2, 'document keydown Esc 同样关闭并还焦列表项');
  // 画布点选打开：关闭后焦点回 canvas
  let pt = null; for (let y = 0; y <= 520 && !pt; y += 8) for (let x = 0; x <= 800 && !pt; x += 8) { B.canvas.fire('pointermove', { clientX: x, clientY: y, pointerId: 1 }); if (B.canvas.style.cursor === 'pointer') pt = { x, y }; }
  assert.ok(pt, '找到画布命中点');
  B.canvas.fire('pointerdown', { button: 0, clientX: pt.x, clientY: pt.y, pointerId: 1 }); B.canvas.fire('pointerup', { clientX: pt.x, clientY: pt.y, pointerId: 1 });
  el = B.render(); assert.ok(B.lastX && B.lastX.focused >= 1, '画布点选打开也移焦 ×'); el = await B.settle(); assert.ok(byCls(el, 'star-detail'), '画布点选打开详情');
  B.docEv.keydown[0]({ key: 'Escape' }); el = B.render();
  assert.equal(byCls(el, 'star-detail'), null); assert.ok(B.canvas.focused >= 1, '画布点选打开，关闭后焦点返回 canvas');
});

test('ui-035 三句文案精确替换（提示/读图说明/脚注），旧文案不再出现', async () => {
  const B = boot(); const el = await B.enterGraph();
  assert.equal(text(byCls(el, 'star-hint')), '点开记忆星，可查看有权限阅读的原文');
  assert.equal(text(byId(el, 'star-help')), '亮星代表记忆、人物或实体。点开亮星可查看详情。把鼠标移到记忆星上，可查看相关连线。拖动旋转，用加减按钮或滚轮缩放。背景星尘仅作装饰。');
  assert.equal(text(byCls(el, 'star-foot-note')), '星图最多展示 300 个可读节点。上方统计涵盖截至所选日期的全部可见记录。');
  for (const old of ['没有原文', '每个微光点对应一条账本事件', '形成星尘密度']) assert.ok(!src.includes(old), '旧文案移除：' + old);
});

test('ui-035 累计记忆布局与冻结渲染基线（布局 7687 字符 / 渲染 11593 字符；渲染块从 const cv 到 cleanup）', () => {
  const sha = (x) => createHash('sha256').update(x).digest('hex');
  const l0 = src.indexOf("    const BG = '#071727'"), l1 = src.indexOf('    function starDayNum(s) {', l0);
  const r0 = src.indexOf('        const cv = cvRef.current, g = view.data;'), r1 = src.indexOf('\n      }, [view.data]);', r0);
  assert.equal(src.slice(l0, l1).length, 7687); assert.equal(sha(src.slice(l0, l1)), '14b59cb10011a578c5b6cec91aa629ca497acfba98d906eb2a37c7d04295ae8c');
  assert.equal(src.slice(r0, r1).length, 11593); assert.equal(sha(src.slice(r0, r1)), 'cfd939947c6172bc17da21456c6ed3e03721518bcd8c50066e6a5c1e2cd59495');
});
