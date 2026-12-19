import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const J = (d, ok = true) => ({ ok, status: ok ? 200 : 400, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label), byCls = (el, cls) => find(el, (e) => e.props && e.props.className === cls);
const NOTES = [
  { id: 'note-a', ts: '2026-12-16T10:00:00.000Z', source: { kind: 'system' }, refs: ['src-1'], qualifies: true, tags: ['leave', 'to:owner'] },
  { id: 'note-b', ts: '2026-12-15T10:00:00.000Z', source: null, refs: [], qualifies: true, tags: ['leave'] },
  { id: 'note-c', ts: '2026-12-14T10:00:00.000Z', source: null, refs: [], qualifies: true, tags: ['leave'] },
];
const BODIES = { 'note-a': '第一行\n第二行原样', 'note-b': '读过的留话', 'note-c': '第三条' };
const SRCS = { 'src-1': { id: 'src-1', ts: '2026-12-16T09:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'chat' }, refs: [] } };
function mkServer(o = {}) {
  const s = { notes: o.notes || NOTES, read: o.read || ['note-b'], bodies: o.bodies || BODIES, sources: o.sources || SRCS, over: o.over || {}, calls: [] };
  const fetchImpl = async (url, opt) => {
    const u = new URL('http://x' + url), p = u.pathname, c = { url: String(url), path: p, method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined };
    s.calls.push(c);
    if (s.over[p]) return s.over[p](c, s, u);
    if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/owner-notes') return J({ ok: true, notes: s.notes, read: s.read.slice() });
    if (p === '/perch/api/owner-notes/read') { if (c.body && typeof c.body.id === 'string' && !s.read.includes(c.body.id)) s.read.push(c.body.id); return J({ ok: true, read: s.read.slice() }); }
    if (p === '/perch/api/bodies') { const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => id in s.bodies).map((id) => ({ id, body: s.bodies[id], truncated: false })), missing: ids.filter((id) => !(id in s.bodies)) }); }
    if (p === '/perch/api/sources') { const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => id in s.sources).map((id) => s.sources[id]), missing: [] }); }
    return J({ ok: false, reason: 'x' }, false);
  };
  return { s, fetchImpl };
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null;
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; }, useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => node({ type: main.c, props: { api } }), settle = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };
  const enter = async () => { let el = render(); btn(el, '便利贴').props.onClick(); el = render(); await settle(); return render(); };
  return { render, settle, enter, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：禁词/无 innerHTML/无 localStorage/无计数/导航入口/CSS 根限定/600px', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'localStorage', '未读', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.doesNotMatch(client, /}[.]perch-/);
  assert.ok(client.includes("page === 'notes'") && client.includes("go('notes','便利贴')") && client.includes("onClick:()=>setPage(key)") && client.includes("'便利贴'"));
  assert.ok(client.includes('white-space:pre-wrap') && client.includes('@media (max-width:600px)'));
  const B = boot(mkServer().fetchImpl), css = B.css();
  assert.ok(css.includes('.perch-app .perch-notes-item') && css.includes('.perch-app .perch-notes-body{'));
  assert.ok(/@media \(max-width:600px\)\{[^}]*perch-notes/.test(css));
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
});

test('数据流：GET owner-notes → 分批≤50 bodies → 正文原样/时间/出处展开；失败/空通用文案', async () => {
  const S = mkServer(), B = boot(S.fetchImpl);
  let el = B.render(); btn(el, '便利贴').props.onClick(); el = B.render();
  assert.ok(text(el).includes('正在读…'));
  await B.settle(); el = B.render();
  const get = S.s.calls.find((c) => c.path === '/perch/api/owner-notes');
  assert.ok(get && get.method === 'GET' && get.url === '/perch/api/owner-notes?limit=50');
  assert.deepEqual(S.s.calls.filter((c) => c.path === '/perch/api/bodies').map((c) => c.url), ['/perch/api/bodies?ids=' + encodeURIComponent('note-a,note-b,note-c')]);
  const t = text(el);
  assert.ok(t.includes('第一行\n第二行原样') && t.includes('读过的留话') && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t));
  assert.ok(!t.includes('note-a') && !t.includes('note-b') && !t.includes('src-1'), '不显示原始 id');
  assert.equal(all(el, (e) => e.type === 'button' && text(e.props.children) === '查看出处').length, 1, '仅 refs 非空有出处');
  assert.ok(!S.s.calls.some((c) => c.method !== 'GET'), '进入只发 GET');
  btn(el, '查看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(btn(el, '收起出处') && /出处：她说的话 · \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text(el)) && !text(el).includes('2026-12-16T09:00'), '展开后显示可读来源与时间且不露原始 ISO');
  btn(el, '收起出处').props.onClick(); el = B.render(); el = B.render();
  assert.ok(btn(el, '查看出处') && !text(el).includes('出处：她说的话'), '收起后隐藏出处，不重新请求');
  btn(el, '查看出处').props.onClick(); el = B.render(); el = B.render();
  const sc = S.s.calls.find((c) => c.path === '/perch/api/sources');
  assert.ok(sc && sc.method === 'GET' && sc.url === '/perch/api/sources?ids=src-1');
  assert.equal(S.s.calls.filter((c) => c.path === '/perch/api/sources').length, 1, '同一出处只取一次');
  const st = text(el);
  assert.ok(/出处：她说的话 · \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(st) && !st.includes('src-1'));
  for (const bad of ['kind=', 'ts=', 'type=', 'action=', 'utterance', 'action=say', '2026-12-16T09:00']) assert.ok(!st.includes(bad), bad);
  el = await boot(mkServer({ notes: [], read: [] }).fetchImpl).enter();
  assert.ok(text(el).includes('当前没有待看的便利贴'));
  el = await boot(mkServer({ over: { '/perch/api/owner-notes': () => J({ ok: false, reason: 'forbidden' }, false) } }).fetchImpl).enter();
  assert.ok(text(el).includes('没读出来，稍后再试') && !text(el).includes('forbidden'));
  el = await boot(mkServer({ over: { '/perch/api/bodies': () => J({ ok: false, reason: 'bad-request' }, false) } }).fetchImpl).enter();
  assert.ok(text(el).includes('没读出来，稍后再试') && !text(el).includes('bad-request'));
  const many = Array.from({ length: 55 }, (_, i) => ({ id: 'n-' + i, ts: '2026-12-16T10:00:00.000Z', refs: [], tags: [] })), bodies = {};
  many.forEach((n, i) => { bodies[n.id] = '正文 ' + i; });
  const M = mkServer({ notes: many, read: [], bodies }), BM = boot(M.fetchImpl); el = await BM.enter();
  const bc = M.s.calls.filter((c) => c.path === '/perch/api/bodies').map((c) => new URL('http://x' + c.url).searchParams.get('ids').split(',').length);
  assert.deepEqual(bc, [50, 5]);
  assert.ok(text(el).includes('正文 54'));
});

test('已读：分区顺序/按钮仅未读/POST 后移区/重开服务端为准/失败通用文案不移区/无计数', async () => {
  const S = mkServer(), B = boot(S.fetchImpl), sec = (el, k) => byCls(el, 'perch-notes-sec perch-notes-' + k);
  let el = await B.enter();
  assert.ok(text(sec(el, 'new')).includes('第一行') && !text(sec(el, 'new')).includes('读过的留话'));
  assert.ok(text(sec(el, 'read')).includes('读过的留话') && !text(sec(el, 'read')).includes('第一行'));
  assert.ok(text(sec(el, 'new')).indexOf('第一行') < text(sec(el, 'new')).indexOf('第三条'), '保持服务端顺序');
  assert.equal(all(sec(el, 'read'), (e) => e.type === 'button').length, 0, '已读区无按钮');
  assert.equal(all(sec(el, 'new'), (e) => e.type === 'button' && text(e.props.children) === '读过了').length, 2);
  assert.ok(!/\d+\s*条/.test(text(el)) && !text(el).includes('未读'));
  btn(sec(el, 'new'), '读过了').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const post = S.s.calls.find((c) => c.path === '/perch/api/owner-notes/read');
  assert.ok(post && post.method === 'POST' && post.body.id === 'note-a' && S.s.calls.filter((c) => c.method === 'POST').length === 1);
  assert.ok(!text(sec(el, 'new')).includes('第一行') && text(sec(el, 'new')).includes('第三条'));
  assert.ok(text(sec(el, 'read')).includes('第一行') && text(sec(el, 'read')).includes('读过的留话') && all(sec(el, 'read'), (e) => e.type === 'button' && text(e.props.children) === '读过了').length === 0);
  const S2 = mkServer({ read: ['note-b', 'note-a'] }), B2 = boot(S2.fetchImpl); el = await B2.enter();
  assert.ok(text(sec(el, 'read')).includes('第一行') && !text(sec(el, 'new')).includes('第一行'));
  assert.ok(S2.s.calls.some((c) => c.path === '/perch/api/owner-notes' && c.method === 'GET'), '重开重新 GET，以服务端 read 为准');
  const S3 = mkServer({ over: { '/perch/api/owner-notes/read': () => J({ ok: false, reason: 'io' }, false) } }), B3 = boot(S3.fetchImpl); el = await B3.enter();
  btn(sec(el, 'new'), '读过了').props.onClick(); el = B3.render(); await B3.settle(); el = B3.render();
  assert.ok(text(el).includes('没标上，稍后再试') && !text(el).includes('io'));
  assert.ok(text(sec(el, 'new')).includes('第一行') && !text(sec(el, 'read')).includes('第一行'), '失败不移区');
});
