import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { apply } from '../../plugin/index.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const readBuf = (p) => readFileSync(new URL(p, import.meta.url));
const client = read('../../plugin/client.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (d) => ({ ok: true, status: 200, async json() { return d; } });
const h = (type, props, ...ch) => ({ type, props: { ...(props || {}), ...(ch.length ? { children: ch.length === 1 ? ch[0] : ch } : {}) } });
const nodes = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) nodes(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) nodes(el.props.children, pred, out); return out; };
const cls = (el, c) => nodes(el, (e) => typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => nodes(el, (e) => e.type === 'button' && text(e.props.children) === label)[0] || null;
const A = '/perch/assets';
const STOP = { 'swap-incomplete': '换个地方还没收拾好', 'stale-epoch': '会话状态变了，需要刷新', forbidden: '现在没权限打开', 'no-host-support': '这个宿主不支持打开会话' };
const HELPER_SRC = client.slice(client.indexOf('    // Shared by the mounted perch views.'), client.indexOf('    const HOME_CSS ='));

/* 迷你 hooks 运行时：helper 模式只加载 client.js 内切出的 light 通用件；整机模式加载 client.js 并注册 PerchApp。 */
function rig(opts = {}) {
  let nowMs = new Date(2026, 11, 20, 15, 0).getTime();
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(nowMs); } }
  const docEv = new Map(), winEv = new Map(), created = [], disposers = [], anims = [], stubs = new Map(), timers = { list: [], cleared: [] };
  const on = (m) => (n, f) => { if (!m.has(n)) m.set(n, new Set()); m.get(n).add(f); };
  const off = (m) => (n, f) => { m.get(n)?.delete(f); };
  const doc = { hidden: false, addEventListener: on(docEv), removeEventListener: off(docEv), head: { appendChild() {} },
    createElement() { const el = { attrs: {}, textContent: '', removed: false, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } }; created.push(el); return el; } };
  const win = { addEventListener: on(winEv), removeEventListener: off(winEv), matchMedia: (q) => ({ media: q, matches: !!opts.reduce && /prefers-reduced-motion/.test(q) }) };
  const sandbox = { Date: FakeDate, document: doc, window: win,
    setInterval(fn, ms) { timers.list.push({ id: timers.list.length + 1, fn, ms }); return timers.list.length; },
    clearInterval(id) { timers.cleared.push(id); } };
  let cur = null, rendered = new Set(), captured = null, main = null, setTotal = 0;
  const states = new Map(), comps = {};
  const fakeReact = { Fragment: Symbol('Fragment'), createElement: h,
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { setTotal += 1; s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); } };
  const stub = (src) => { let st = stubs.get(src); if (st) return st; st = { src, style: {}, closest: (sel) => (opts.lite && sel === '[data-light="lite"]' ? st : null), animate(frames, options) { const a = { frames, options, onfinish: null, cancelled: false, cancel() { this.cancelled = true; } }; anims.push(a); return a; } }; stubs.set(src, st); return st; };
  function node(el) {
    if (el == null || typeof el !== 'object') return el;
    if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      if (el.type.name) comps[el.type.name] = el.type;
      rendered.add(el.type);
      let s = states.get(el.type); if (!s) { s = { hooks: [], calls: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d; const changed = !p || !d || p.d.length !== d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props };
    if (el.type === 'img' && props.ref && typeof props.ref === 'object') { const st = stub(props.src); props.ref.current = st; props.__img = st; }
    if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const sweep = () => { for (const [t, s] of states) if (!rendered.has(t)) { for (const p of s.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } };
  const renderRoot = (comp, props) => { rendered = new Set(); const out = node(h(comp, props)); sweep(); return out; };
  let light = null, api = null, comp = null;
  if (opts.helper) {
    Object.assign(sandbox, { React: fakeReact, h, useState: fakeReact.useState, useEffect: fakeReact.useEffect, useRef: fakeReact.useRef, ymd: (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') });
    vm.runInNewContext(HELPER_SRC + '\n;globalThis.__light = { localLight, useLight, LightPicture, atmosphere };', sandbox);
    light = sandbox.__light;
  } else {
    win.__ModuleLoader__ = { load(def) { captured = def; } };
    sandbox.fetch = async (url) => { if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' }); if (url.startsWith('/perch/api/host-compat')) return resJ({ ok: true, compatible: true, missing: [], message: '' }); return resJ({ ok: false }); };
    vm.runInNewContext(client, sandbox);
    captured.factory(() => fakeReact).apply({ effect(fn, label) { const d = fn(); disposers.push({ d, label }); return d; }, slots: { inject(n, cb) { return cb(); }, register(x, c) { if (x.name === 'main') main = { o: x, c }; return () => {}; } }, get(name) { return name === 'uiWorkspace' ? { openSession() { return true; } } : undefined; } });
    api = main.o.inject().api; comp = main.c;
  }
  return { sandbox, doc, win, timers, created, disposers, anims, stubs, docEv, winEv, states, comps, light, api, comp, renderRoot, unmount: () => { rendered = new Set(); sweep(); },
    tickTimer: () => timers.list[timers.list.length - 1].fn(),
    fire: (target, name) => { for (const fn of [...((target === 'doc' ? docEv : winEv).get(name) || [])]) fn(); },
    advance: (ms) => { nowMs += ms; }, setTime: (hour, minute = 0, day = 20) => { nowMs = new Date(2026, 11, day, hour, minute, 0).getTime(); },
    calls: () => setTotal };
}

test('localLight：四时段与问候边界（本地时刻，含起点不含终点）', () => {
  const R = rig({ helper: true });
  assert.ok(HELPER_SRC.includes('function localLight(now)') && HELPER_SRC.includes('function useLight(part)') && HELPER_SRC.includes('function LightPicture({ url, className })') && HELPER_SRC.includes('function atmosphere(page, scene)'));
  const { localLight } = R.light; assert.equal(typeof localLight, 'function');
  const want = [[0, 0, 'lake', '夜深了'], [4, 59, 'lake', '夜深了'], [5, 0, 'lake', '早上好'], [5, 59, 'lake', '早上好'], [6, 0, 'dawn', '早上好'], [7, 59, 'dawn', '早上好'], [8, 0, 'day', '早上好'], [8, 59, 'day', '早上好'], [9, 0, 'day', '上午好'], [11, 59, 'day', '上午好'], [12, 0, 'day', '中午好'], [13, 59, 'day', '中午好'], [14, 0, 'day', '下午好'], [16, 59, 'day', '下午好'], [17, 0, 'dusk', '下午好'], [17, 59, 'dusk', '下午好'], [18, 0, 'dusk', '暮色正好'], [18, 59, 'dusk', '暮色正好'], [19, 0, 'lake', '夜色正好'], [23, 59, 'lake', '夜色正好']];
  for (const [hr, mi, scene, greeting] of want) {
    const d = new Date(2026, 11, 20, hr, mi, 0), v = localLight(d);
    assert.deepEqual({ scene: v.scene, greeting: v.greeting }, { scene, greeting }, hr + ':' + String(mi).padStart(2, '0'));
    assert.equal(v.date, '2026-12-20'); assert.equal(v.day, '12 月 20 日'); assert.equal(v.week, d.getDay());
  }
  assert.equal(localLight(new Date(2026, 0, 1, 0, 0)).date, '2026-01-01');
});

test('useLight：同页共享一个 30s 计时器、多订阅只在值变时 setState、hidden 跳过、恢复重读、最后一个卸载释放', () => {
  const R = rig({ helper: true });
  const seen = { all: [], scene: [], date: [] };
  const All = () => { seen.all.push(R.light.useLight()); return null; };
  const Scene = () => { seen.scene.push(R.light.useLight('scene')); return null; };
  const DateC = () => { seen.date.push(R.light.useLight('date')); return null; };
  const active = { a: true, b: true, c: true };
  const Root = () => h('div', null, active.a ? h(All) : null, active.b ? h(Scene) : null, active.c ? h(DateC) : null);
  R.renderRoot(Root, {});
  assert.equal(R.timers.list.length, 1); assert.equal(R.timers.list[0].ms, 30000, '三个订阅只起一个 30s 计时器');
  assert.equal(R.docEv.get('visibilitychange').size, 1); assert.equal(R.winEv.get('pageshow').size, 1); assert.equal(R.winEv.get('focus').size, 1);
  assert.equal(R.calls(), 0, '挂载即读无变化不 setState');
  R.advance(10 * 60000); R.tickTimer(); R.renderRoot(Root, {}); assert.equal(R.calls(), 0, '15:00→15:10 同 scene/greeting/date 不 setState');
  R.advance(109 * 60000); R.tickTimer(); assert.equal(R.calls(), 0, '16:59 仍 day，不 setState');
  R.advance(60000); R.tickTimer(); R.renderRoot(Root, {});
  assert.equal(R.calls(), 2, '17:00 只有全量+scene 两个订阅 setState，date 不变');
  assert.equal(seen.all.at(-1).scene, 'dusk'); assert.equal(seen.scene.at(-1), 'dusk'); assert.equal(seen.date.at(-1), '2026-12-20');
  R.doc.hidden = true; R.advance(120 * 60000);
  R.fire('doc', 'visibilitychange'); assert.equal(R.calls(), 2, 'hidden 时 visibilitychange 不读也不更新');
  R.tickTimer(); assert.equal(R.calls(), 2, 'hidden 时 tick 跳过');
  R.doc.hidden = false; R.fire('doc', 'visibilitychange');
  assert.equal(R.calls(), 4, '恢复可见的 visibilitychange 立即重读（全量+scene）');
  R.renderRoot(Root, {}); assert.equal(seen.all.at(-1).scene, 'lake'); assert.equal(seen.all.at(-1).greeting, '夜色正好');
  R.setTime(8, 0, 21); R.fire('win', 'pageshow');
  assert.equal(R.calls(), 7, 'pageshow 重读：跨午夜 date 三个订阅都变');
  R.renderRoot(Root, {}); assert.equal(seen.all.at(-1).date, '2026-12-21'); assert.equal(seen.date.at(-1), '2026-12-21'); assert.equal(seen.date.at(-1), '2026-12-21');
  R.setTime(19, 0, 21); R.fire('win', 'focus');
  assert.equal(R.calls(), 9, 'focus 重读：scene/greeting 变，date 同日不变');
  R.renderRoot(Root, {}); assert.equal(seen.all.at(-1).scene, 'lake'); assert.equal(seen.all.at(-1).date, '2026-12-21');
  R.setTime(0, 5, 22); R.fire('win', 'focus');
  assert.equal(R.calls(), 11, '再跨午夜：全量+date 变，scene 仍 lake 不变');
  R.renderRoot(Root, {}); assert.equal(seen.all.at(-1).date, '2026-12-22'); assert.equal(seen.all.at(-1).greeting, '夜深了');
  active.b = false; R.renderRoot(Root, {}); assert.equal(R.timers.cleared.length, 0, '还有订阅，计时器不释放');
  active.a = false; R.renderRoot(Root, {}); assert.equal(R.timers.cleared.length, 0, '最后一个之外不释放');
  active.c = false; R.renderRoot(Root, {}); assert.deepEqual(R.timers.cleared, [1], '最后一个订阅卸载即刻释放');
  assert.equal(R.docEv.get('visibilitychange').size, 0); assert.equal(R.winEv.get('pageshow').size, 0); assert.equal(R.winEv.get('focus').size, 0);
  R.fire('win', 'focus'); R.tickTimer(); assert.equal(R.calls(), 11, '释放后事件/旧 tick 不再 setState');
  active.a = true; R.renderRoot(Root, {});
  assert.equal(R.timers.list.length, 2); assert.equal(R.timers.list[1].ms, 30000, '重新挂载只起一个新计时器');
  assert.equal(R.docEv.get('visibilitychange').size, 1); assert.equal(R.winEv.get('focus').size, 1); assert.equal(R.winEv.get('pageshow').size, 1);
});

test('LightPicture：首次加载直接显示；切景加载后 1050ms ease-in-out 淡入并收掉旧图；失败保留旧图；首次失败无旧图', () => {
  const R = rig({ helper: true });
  const { LightPicture } = R.light;
  let url = A + '?name=dawn.webp';
  const view = () => cls(R.renderRoot(LightPicture, { url, className: 'ph-view' }), 'ph-view');
  const load = (pic) => pic.props.onLoad({ currentTarget: pic.props.ref.current });
  let pics = view();
  assert.equal(pics.length, 1); assert.equal(pics[0].type, 'img'); assert.equal(pics[0].props.src, url); assert.equal(pics[0].props.alt, ''); assert.equal(pics[0].props.draggable, false); assert.equal(pics[0].props.style.opacity, 1);
  load(pics[0]); pics = view(); assert.equal(pics.length, 1); assert.equal(R.anims.length, 0, '首次加载没有旧图可淡入');
  url = A + '?name=day.webp'; pics = view();
  assert.deepEqual(pics.map((p) => p.props.src), [url, A + '?name=dawn.webp'], '切景：新图在上、已加载旧图垫底');
  assert.equal(pics[0].props.style.opacity, 0); assert.equal(pics[1].props['aria-hidden'], true); assert.equal(pics[1].props.style.zIndex, -3);
  assert.equal(R.anims.length, 0, '新图 onLoad 之前不动画');
  pics[0].props.onLoad({ currentTarget: R.stubs.get(A + '?name=dawn.webp') }); assert.equal(R.anims.length, 0, '过期图的 onLoad 被忽略');
  load(pics[0]);
  assert.equal(R.anims.length, 1); assert.equal(JSON.stringify(R.anims[0].frames), JSON.stringify([{ opacity: 0 }, { opacity: 1 }])); assert.equal(R.anims[0].options.duration, 1050); assert.equal(R.anims[0].options.easing, 'ease-in-out');
  assert.equal(pics[0].props.ref.current.style.opacity, '1');
  pics = view(); assert.deepEqual(pics.map((p) => p.props.src), [url, A + '?name=dawn.webp'], 'finish 前旧图还在');
  R.anims[0].onfinish(); pics = view(); assert.equal(pics.length, 1, '淡入结束只留一张'); assert.equal(pics[0].props.src, url);
  url = A + '?name=lake.webp'; pics = view(); assert.deepEqual(pics.map((p) => p.props.src), [url, A + '?name=day.webp']);
  pics[0].props.onError({ currentTarget: pics[0].props.ref.current }); pics = view();
  assert.equal(pics.length, 2); assert.equal(pics[0].props.style.visibility, 'hidden'); assert.equal(pics[1].props.src, A + '?name=day.webp'); assert.equal(pics[1].props['aria-hidden'], true, '加载失败保留旧图');
  const F = rig({ helper: true }); let u = A + '?name=dusk.webp';
  const fp = () => cls(F.renderRoot(F.light.LightPicture, { url: u, className: 'ph-view' }), 'ph-view');
  let p = fp(); p[0].props.onError({ currentTarget: p[0].props.ref.current }); p = fp();
  assert.equal(p.length, 1, '首次失败没有旧图可垫，退到底层深蓝'); assert.equal(p[0].props.style.visibility, 'hidden'); assert.equal(p[0].props.style.opacity, 1);
});

test('LightPicture：prefers-reduced-motion 与 data-light="lite" 关淡入；卸载 cancel 进行中的动画', () => {
  for (const mode of ['reduce', 'lite']) {
    const R = rig({ helper: true, reduce: mode === 'reduce', lite: mode === 'lite' });
    let url = A + '?name=dawn.webp';
    const view = () => cls(R.renderRoot(R.light.LightPicture, { url, className: 'ph-view' }), 'ph-view');
    let pics = view(); pics[0].props.onLoad({ currentTarget: pics[0].props.ref.current }); view();
    url = A + '?name=day.webp'; pics = view(); assert.equal(pics.length, 2);
    pics[0].props.onLoad({ currentTarget: pics[0].props.ref.current });
    assert.equal(R.anims.length, 0, mode + ' 不播动画'); pics = view();
    assert.equal(pics.length, 1, mode + ' 加载后直接切换'); assert.equal(pics[0].props.src, url);
  }
  const R = rig({ helper: true });
  let url = A + '?name=dawn.webp';
  const view = () => cls(R.renderRoot(R.light.LightPicture, { url, className: 'ph-view' }), 'ph-view');
  let pics = view(); pics[0].props.onLoad({ currentTarget: pics[0].props.ref.current }); view();
  url = A + '?name=day.webp'; pics = view(); pics[0].props.onLoad({ currentTarget: pics[0].props.ref.current });
  assert.equal(R.anims.length, 1); R.unmount(); assert.equal(R.anims[0].cancelled, true, '卸载时 cancel 进行中的动画');
});

test('PerchHome：根 data-scene + ph-view 走 LightPicture（保旧图）；时段/跨午夜问候日期随 useLight 更新；路由、按钮与 alert/status 保留', async () => {
  const R = rig();
  let tree = R.renderRoot(R.comp, { api: R.api });
  for (let i = 0; i < 4; i += 1) { await tick(); tree = R.renderRoot(R.comp, { api: R.api }); }
  const wk20 = '日一二三四五六'[new Date(2026, 11, 20).getDay()], wk21 = '日一二三四五六'[new Date(2026, 11, 21).getDay()];
  assert.equal(cls(tree, 'perch-app')[0].props['data-scene'], 'day'); assert.equal(text(nodes(tree, (e) => e.type === 'h1')[0]), '下午好');
  assert.ok(text(cls(tree, 'ph-date')[0]).includes('12 月 20 日') && text(cls(tree, 'ph-date')[0]).includes('星期' + wk20));
  let views = cls(tree, 'ph-view');
  assert.equal(views.length, 1); assert.equal(views[0].type, 'img'); assert.equal(views[0].props.src, A + '?name=day.webp'); assert.equal(views[0].props.alt, ''); assert.equal(views[0].props.draggable, false);
  views[0].props.onLoad({ currentTarget: views[0].props.ref.current }); tree = R.renderRoot(R.comp, { api: R.api }); views = cls(tree, 'ph-view'); assert.equal(views.length, 1, '首图加载完成后单张');
  R.setTime(17, 0); R.tickTimer(); tree = R.renderRoot(R.comp, { api: R.api });
  assert.equal(cls(tree, 'perch-app')[0].props['data-scene'], 'dusk'); assert.equal(text(nodes(tree, (e) => e.type === 'h1')[0]), '下午好');
  views = cls(tree, 'ph-view'); assert.equal(views.length, 2, '切景保留旧图直到新图加载'); assert.equal(views[0].props.src, A + '?name=dusk.webp'); assert.equal(views[1].props.src, A + '?name=day.webp'); assert.equal(views[1].props['aria-hidden'], true);
  R.setTime(23, 59); R.tickTimer(); tree = R.renderRoot(R.comp, { api: R.api });
  assert.equal(cls(tree, 'perch-app')[0].props['data-scene'], 'lake'); assert.equal(text(nodes(tree, (e) => e.type === 'h1')[0]), '夜色正好');
  R.setTime(0, 1, 21); R.tickTimer(); tree = R.renderRoot(R.comp, { api: R.api });
  assert.equal(cls(tree, 'perch-app')[0].props['data-scene'], 'lake'); assert.equal(text(nodes(tree, (e) => e.type === 'h1')[0]), '夜深了');
  assert.ok(text(cls(tree, 'ph-date')[0]).includes('12 月 21 日') && text(cls(tree, 'ph-date')[0]).includes('星期' + wk21), '跨午夜日期前进一天');
  const PH = R.comps.PerchHome, calls = [];
  let el = R.renderRoot(PH, { entry: null, busy: false, error: '', hostWarn: '宿主版本不兼容', onContinue() {}, setPage(k) { calls.push(k); }, stopText: STOP });
  const byRole = (role) => text(nodes(el, (e) => e.type === 'p' && e.props.role === role)[0]);
  assert.equal(byRole('status'), '正在看看…'); assert.equal(byRole('alert'), '宿主版本不兼容');
  for (const label of ['首页', '今天', '记忆图谱', '星图', '便利贴', '设置']) assert.ok(btn(el, label), '保留首页路由按钮 ' + label);
  btn(el, '记忆图谱').props.onClick(); assert.deepEqual(calls, ['map']); nodes(el, (e) => e.type === 'button' && e.props.className === 'ph-action')[0].props.onClick(); assert.deepEqual(calls, ['map', 'today']);
  let cont = 0;
  el = R.renderRoot(PH, { entry: { ok: true, mode: 'continue' }, busy: false, error: '', hostWarn: '', onContinue() { cont += 1; }, setPage() {}, stopText: STOP });
  let act = nodes(el, (e) => e.type === 'button' && e.props.className === 'ph-action')[0];
  assert.ok(text(act).startsWith('继续聊天')); act.props.onClick(); assert.equal(cont, 1);
  el = R.renderRoot(PH, { entry: { ok: true, mode: 'continue' }, busy: true, error: '', hostWarn: '', onContinue() {}, setPage() {}, stopText: STOP });
  act = nodes(el, (e) => e.type === 'button' && e.props.className === 'ph-action')[0]; assert.equal(act.props.disabled, true); assert.ok(text(act).startsWith('正在看看…'));
  el = R.renderRoot(PH, { entry: { ok: true, mode: 'stop', reason: 'swap-incomplete' }, busy: false, error: '', hostWarn: '', onContinue() {}, setPage() {}, stopText: STOP });
  assert.equal(text(nodes(el, (e) => e.type === 'p' && e.props.role === 'status')[0]), '换个地方还没收拾好');
  el = R.renderRoot(PH, { entry: { ok: true, mode: 'stop', reason: 'forbidden' }, busy: false, error: '现在没法继续，稍后再试', hostWarn: '', onContinue() {}, setPage() {}, stopText: STOP });
  assert.equal(text(nodes(el, (e) => e.type === 'p' && e.props.role === 'alert')[0]), '现在没法继续，稍后再试', 'error 优先走 alert');
});

test('dawn.webp：白名单只追加一项、SHA-256 与资源路由回归（GET/MIME/cache/nosniff/匿名；未知名与非 GET）', () => {
  const buf = readBuf('../../plugin/assets/dawn.webp');
  assert.equal(buf.length, 218222);
  assert.equal(createHash('sha256').update(buf).digest('hex'), '7a7b2ef7726a2427ec003b049c7c59e1a98212d10fb92a326ec256a303bf8748');
  assert.equal(buf.subarray(0, 4).toString('latin1'), 'RIFF'); assert.equal(buf.subarray(8, 12).toString('latin1'), 'WEBP');
  const idx = read('../../plugin/index.js');
  const m = idx.match(/const ASSET_NAMES = new Set\(\[([^\]]+)\]\);/);
  assert.ok(m); assert.deepEqual([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]), ['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'wordmark.svg', 'feather.webp']);
  assert.ok(idx.includes("const ASSET_TYPES = { webp: 'image/webp', svg: 'image/svg+xml' };"));
  const seen = { routes: [], disposers: [] };
  apply({ webServer: { register(r) { seen.routes.push(r); return () => {}; } }, effect(fn) { seen.disposers.push(fn()); return fn; } }, {});
  const route = seen.routes.find((r) => r.path === A); assert.equal(seen.routes.length, 37); assert.equal(route.kind, 'exact');
  const ask = (url, method = 'GET') => { const res = { statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = Buffer.isBuffer(c) ? c : String(c); } }; route.handler({ method, url }, res); return res; };
  for (const n of ['dawn.webp', 'day.webp', 'dusk.webp', 'lake.webp', 'wordmark.svg', 'feather.webp']) {
    const r = ask(A + '?name=' + encodeURIComponent(n));
    assert.equal(r.statusCode, 200, n + ' 匿名 GET 200，口径不变'); assert.equal(r.headers['content-type'], n.endsWith('.svg') ? 'image/svg+xml' : 'image/webp', n + ' MIME');
    assert.equal(r.headers['cache-control'], 'public, max-age=86400'); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.ok(r.body.equals(readBuf('../../plugin/assets/' + n)), n + ' 内容即随包文件');
  }
  for (const u of [A, A + '?name=unknown.webp', A + '?name=Dawn.webp', A + '?name=dawn', A + '?name=../dawn.webp']) assert.equal(ask(u).statusCode, 400, u);
  assert.equal(ask(A + '?name=dawn.webp', 'POST').statusCode, 405); assert.equal(ask(A + '?name=dawn.webp', 'HEAD').headers.allow, 'GET');
});

test('样式：light.css 全量追加在 LATE_CSS 尾部，仍经单一 data-perch-ui style 挂在现有 CSS 之后；全部选择器 .perch-app 根限定；卸载移除', () => {
  const R = rig();
  assert.equal(R.created.length, 1); const st = R.created[0];
  assert.equal(st.attrs['data-perch-ui'], ''); assert.equal(st.textContent.length > 0, true);
  const css = st.textContent;
  for (const s of ['.perch-app[data-scene]{--air:117 191 201;--glint:237 206 155;--airtime:1050ms}', '.perch-app[data-scene="dawn"]{--air:154 209 205;--glint:255 205 158}', '.perch-app[data-scene="day"]{--air:106 196 224;--glint:226 248 225}', '.perch-app[data-scene="dusk"]{--air:207 139 156;--glint:255 178 113}', '.perch-app[data-scene="lake"]{--air:90 138 185;--glint:122 227 215}', '.perch-app[data-light="lite"]{--airtime:0ms}', '.perch-app .pl-land:before{background:rgb(var(--air) / .055);transition:background-color var(--airtime)}', '.perch-app[data-scene][data-light="lite"] .pl-land:before{display:none}', '.perch-app.ph-first .pf-brand:focus-visible', '@container perchpage (max-width:430px){ .perch-app.ph-late .pl-nav{display:grid', '@media (prefers-reduced-motion:reduce){ .perch-app[data-scene]{--airtime:0ms}']) assert.ok(css.includes(s), s);
  assert.equal(client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'), true, '原注入串不变');
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '单一 data-perch-ui style');
  const at = (s) => css.indexOf(s);
  assert.ok(at('.perch-app .perch-title{') < at('.perch-app.ph-home{') && at('.perch-app.ph-home{') < at('.perch-app.ph-first{'), '旧 CSS 在前、HOME/SHELL 顺序不变');
  assert.ok(at('.perch-app.ph-late .lt-steps{padding-left:20px}}') < at('.perch-app[data-scene]{--air:117 191 201') && at('.perch-app[data-scene]{--air:117 191 201') < css.length, 'light.css 追加在 LATE_CSS 尾部（所有现有 CSS 之后）');
  assert.ok(client.includes('.perch-app.ph-home .ph-view{display:block;position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;object-position:76% 46%;pointer-events:none;z-index:-2}'), '首页原裁切/叠加保留');
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 150, '全量规则确实被扫描（含 light.css）: ' + rules);
  const eff = R.disposers.find((x) => x.label === 'perch: ui style'); assert.equal(typeof eff.d, 'function'); eff.d(); assert.equal(st.removed, true, '卸载同清理');
});
