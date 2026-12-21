import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
const G = '/perch/api/graph', JSON_TYPE = 'application/json; charset=utf-8';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const ask = (route, url, method = 'GET') => { const res = freshRes(); route.handler({ method, url }, res); return res; }, J = (res) => JSON.parse(res.body);
function host(config) {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn) { const d = fn(); seen.disposers.push({ d }); return d; } };
  apply(ctx, config); const routes = {}; for (const r of seen.routes) routes[r.path] = r;
  return { seen, routes };
}
const HER = { kind: 'her', person_id: null }, PUB = { kind: 'public', id: null };
const ev = (id, seq, over = {}) => ({ seq, id, ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say', body: 'b-' + id, source: HER, audience: PUB, refs: [], tags: [], ...over });
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-graph-')), file = path.join(dir, 'events.jsonl');
  const rows = [
    ev('e1', 1, { ts: '2026-12-15T00:00:00.000Z', refs: ['e2'] }), ev('e2', 2, { ts: '2026-12-15T01:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }),
    ev('im1', 3, { ts: '2026-12-15T02:00:00.000Z', tags: ['impression', 'impression:p1'], refs: ['e1'], body: 'imp' }),
  ];
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { dir, file };
}
test('host: graph 200 shape, date/tz, bad-request/read-failed, 405/500, routes/cleanup', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.file, 'utf8'), { seen, routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' });
    assert.equal(seen.routes.length, 37);
    const r = routes[G]; assert.equal(r.kind, 'exact'); assert.notEqual(r.auth, 'anonymous'); assert.equal(typeof r.handler, 'function');
    const res = ask(r, G + '?date=2026-12-15');
    assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], JSON_TYPE); assert.equal(res.headers['cache-control'], 'no-store');
    const j = J(res);
    assert.equal(j.ok, true); assert.equal(j.range.date, '2026-12-15'); assert.equal(j.range.timeZone, 'UTC'); assert.equal(j.range.start, '2026-12-15T00:00:00.000Z'); assert.equal(j.range.end, '2026-12-16T00:00:00.000Z');
    assert.deepEqual(j.stats, { totalNodes: 5, totalEdges: 2, byKind: { memory: 3, person: 1, entity: 1, milestone: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 2 } });
    assert.equal(j.nodes.length, 5); assert.equal(j.edges.length, 2); assert.equal(j.truncated, false);
    assert.deepEqual(j.limits, { nodes: 300, edges: 600, quotas: { memory: 240, person: 40, entity: 20, milestone: 6 } }); assert.equal(j.listPath, 'list'); assert.equal(j.decorationNotNode, true);
    assert.deepEqual(j.nodes.map((n) => n.kind).sort(), ['entity', 'memory', 'memory', 'memory', 'person']);
    assert.ok(j.edges.every((e) => j.nodes.some((n) => n.id === e.from) && j.nodes.some((n) => n.id === e.to)));
    assert.equal(J(ask(r, G + '?date=2026-12-15&tz=Asia%2FShanghai')).range.timeZone, 'Asia/Shanghai');
    for (const q of ['', '?date=', '?date=%20%20', '?tz=UTC']) assert.deepEqual(J(ask(r, G + q)), { ok: false, reason: 'bad-request' });
    for (const q of ['?date=2026-02-30', '?date=bad', '?date=2026-12-15&tz=Mars%2FOlympus']) assert.deepEqual(J(ask(r, G + q)), { ok: false, reason: 'read-failed' });
    const bad = path.join(f.dir, 'bad.jsonl'); writeFileSync(bad, '{broken\n');
    for (const cfg of [{}, { ledgerFile: '' }, { ledgerFile: bad }]) assert.deepEqual(J(ask(host(cfg).routes[G], G + '?date=2026-12-15')), { ok: false, reason: 'read-failed' });
    const pr = ask(r, G + '?date=2026-12-15', 'POST'); assert.equal(pr.statusCode, 405); assert.equal(pr.headers.allow, 'GET'); assert.equal(pr.body, undefined);
    const boom = freshRes(); r.handler({ method: 'GET', get url() { throw new Error('secret'); } }, boom); assert.equal(boom.statusCode, 500); assert.equal(boom.headers['content-type'], JSON_TYPE); assert.equal(boom.headers['cache-control'], 'no-store'); assert.equal(boom.body, '{"ok":false,"reason":"server-error"}');
    assert.doesNotThrow(() => apply({}));
    assert.equal(J(ask(routes['/perch/api/entry'], '/perch/api/entry')).ok, true); assert.equal(J(ask(routes['/perch/api/overview'], '/perch/api/overview')).ok, true);
    for (const p of ['/perch/api/today', '/perch/api/bodies', '/perch/api/revisions', '/perch/api/sources', '/perch/api/memory-status', '/perch/api/catalog', '/perch/api/catalog-ref']) assert.ok(routes[p], p);
    assert.equal(readFileSync(f.file, 'utf8'), before); for (const x of seen.disposers) x.d(); assert.equal(seen.disposed, 37);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
function loadClient() {
  const code = read('../../plugin/client.js'); let captured = null; const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(code, sandbox); return { code, captured, sandbox };
}
function renderer(captured, sandbox) {
  const states = new Map(); let cur = null; let main = null; const els = [];
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur; const i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur; const i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; },
    useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  sandbox.document = { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } };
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
  return { api, render(props) { return node({ type: main.c, props }); }, get css() { return els.map((e) => e.textContent).join(''); } };
}
const find = (el, pred) => { if (!el || typeof el !== 'object') return null; if (Array.isArray(el)) { for (const c of el) { const r = find(c, pred); if (r) return r; } return null; } if (pred(el)) return el; return el.props ? find(el.props.children, pred) : null; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const text = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children);
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClassBtn = (el, cls) => find(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const MAP_LABELS = ['', '首页', '今天', '记忆图谱', '星图', '', '总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象', '进入星图'];
const u = (url) => new URL('http://x' + url);
function graph(over = {}) {
  return { ok: true, range: { date: '2026-12-15', timeZone: 'UTC', start: '2026-12-15T00:00:00.000Z', end: '2026-12-16T00:00:00.000Z' },
    stats: { totalNodes: 335, totalEdges: 7, byKind: { memory: 300, person: 20, entity: 15 }, byEdgeKind: { revision: 2, contradiction: 3, source: 2 } },
    nodes: [
      { id: 'm1', kind: 'memory', ts: '2026-12-15T01:00:00.000Z', type: 'utterance', action: 'say' },
      { id: 'm2', kind: 'memory', ts: '2026-12-15T02:00:00.000Z', type: 'heard', action: 'hear' },
      { id: 'person:p1', personId: 'p1', kind: 'person', lastTs: '2026-12-15T03:00:00.000Z' },
      { id: 'entity:im1', ref: 'im1', kind: 'entity', ts: '2026-12-15T04:00:00.000Z', subject: 'p1', body: '印象正文', refs: ['m1'], status: 'stated' },
    ],
    edges: [{ from: 'person:p1', to: 'm1', kind: 'revision' }, { from: 'm1', to: 'm2', kind: 'source' }, { from: 'm2', to: 'm1', kind: 'contradiction' }],
    truncated: true, limits: { nodes: 300, edges: 600, quotas: { memory: 240, person: 40, entity: 20 } }, listPath: 'list', decorationNotNode: true, ...over };
}
const ZERO = { totalNodes: 0, totalEdges: 0, byKind: { memory: 0, person: 0, entity: 0 }, byEdgeKind: { revision: 0, contradiction: 0, source: 0 } };
const BODIES = { m1: { id: 'm1', body: '正文一', epistemic: 'relay', truncated: true }, m2: { id: 'm2', body: '正文二', epistemic: 'fact', truncated: false } };
function fakeFetch(urls, over = {}) {
  return async (url) => { urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith(G + '?')) return resJ(over.graph || graph());
    if (url.startsWith('/perch/api/bodies?')) {
      if (over.bodiesFail) return resJ({ ok: false, reason: 'read-failed' });
      const ids = u(url).searchParams.get('ids').split(','), map = over.bodies || BODIES;
      return resJ({ ok: true, items: ids.filter((id) => map[id]).map((id) => map[id]), missing: ids.filter((id) => !map[id]) });
    }
    return resJ({ ok: false });
  };
}
async function enterGraph(api, render) {
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api }); byClassBtn(el, 'perch-map-graph').props.onClick(); el = render({ api });
  for (let i = 0; i < 3; i += 1) await tick();
  return render({ api });
}
const addDay = (s, n) => { const [y, m, d] = s.split('-').map(Number), dt = new Date(y, m - 1, d + n); return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0'); };
test('client: 星图入口, fetchGraph URL(date/tz), stats/list/edges/truncated, 返回入口', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  L.sandbox.fetch = fakeFetch(urls);
  let el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api });
  assert.deepEqual(all(el, (e) => e.type === 'button').map((b) => text(b.props.children)), MAP_LABELS);
  assert.equal(urls.filter((x) => x.startsWith(G + '?')).length, 0);
  byClassBtn(el, 'perch-map-graph').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('正在读…'));
  for (let i = 0; i < 3; i += 1) await tick(); el = r.render({ api: r.api });
  const gUrls = urls.filter((x) => x.startsWith(G + '?')); assert.equal(gUrls.length, 1);
  assert.match(u(gUrls[0]).searchParams.get('date'), /^\d{4}-\d{2}-\d{2}$/); assert.ok(u(gUrls[0]).searchParams.get('tz'));
  assert.equal(urls.filter((x) => x.startsWith('/perch/api/bodies?')).length, 0);
  const out = text(el);
  for (const s of ['星图', '总节点335', '总边7', '记忆300', '人物20', '实体15', '改口2', '矛盾3', '出处2', '只显示了部分节点，下面是稳定的展示选集', 'm1', 'm2', '2026-12-15T01:00:00.000Z', 'utterance', 'say', 'personId：未命名人物', '2026-12-15T03:00:00.000Z', 'ref：im1', 'body：印象正文', 'refs：m1', 'person:p1 → m1', '改口（revision）', 'm1 → m2', '出处（source）', 'm2 → m1', '矛盾（contradiction）']) assert.ok(out.includes(s), s);
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'), null);
  btn(find(el, (e) => e.props && e.props.className === 'star-nav'), '记忆图谱').props.onClick(); el = r.render({ api: r.api });
  assert.deepEqual(all(el, (e) => e.type === 'button').map((b) => text(b.props.children)), MAP_LABELS);
});
test('client: memory 详情 fetchBodies([id]) 并渲染正文/转述/部分原文；person/entity 不调 fetchBodies；取不到不打 missing 数', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  L.sandbox.fetch = fakeFetch(urls);
  let el = await enterGraph(r.api, r.render);
  const bodies = () => urls.filter((x) => x.startsWith('/perch/api/bodies?'));
  const clickNode = (kind) => { const b = find(el, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-' + kind); assert.ok(b, kind); b.props.onClick(); return r.render({ api: r.api }); };
  el = clickNode('memory');
  assert.equal(bodies().length, 1); assert.equal(bodies()[0], '/perch/api/bodies?ids=m1');
  await tick(); await tick(); el = r.render({ api: r.api });
  let d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  for (const s of ['详情', 'id：m1', '正文一', '转述', '仅显示部分原文']) assert.ok(d.includes(s), s);
  el = clickNode('person');
  d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  assert.equal(bodies().length, 1);
  for (const s of ['personId：未命名人物', 'lastTs：2026-12-15T03:00:00.000Z']) assert.ok(d.includes(s), s);
  assert.equal(d.split('personId：未命名人物').length - 1, 1);
  assert.ok(!d.includes('正文一'));
  el = clickNode('entity');
  d = text(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'));
  assert.equal(bodies().length, 1);
  for (const s of ['ref：im1', 'body：印象正文', 'subject：未命名人物', 'refs：m1', 'status：stated']) assert.ok(d.includes(s), s);
  btn(el, '关闭详情').props.onClick(); el = r.render({ api: r.api });
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-graph-detail'), null);
  const L2 = loadClient(); const r2 = renderer(L2.captured, L2.sandbox); const urls2 = [];
  L2.sandbox.fetch = fakeFetch(urls2, { bodies: {} });
  let e2 = await enterGraph(r2.api, r2.render);
  find(e2, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-memory').props.onClick();
  e2 = r2.render({ api: r2.api }); await tick(); await tick(); e2 = r2.render({ api: r2.api });
  const d2 = text(find(e2, (e) => e.props && e.props.className === 'perch-graph-detail'));
  assert.ok(d2.includes('这条记录打不开')); assert.ok(!d2.includes('missing'));
});
test('client: 空态/失败态分开；失败可重试；truncated 才提示', async () => {
  let L = loadClient(), r = renderer(L.captured, L.sandbox), urls = [];
  L.sandbox.fetch = fakeFetch(urls, { graph: graph({ nodes: [], edges: [], truncated: false, stats: ZERO }) });
  let el = await enterGraph(r.api, r.render), out = text(el);
  assert.ok(out.includes('这一天还没有可看的记录')); assert.ok(!out.includes('星图读不出来') && !out.includes('只显示了部分节点'));
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  L.sandbox.fetch = fakeFetch(urls, { graph: { ok: false, reason: 'read-failed' } });
  el = await enterGraph(r.api, r.render); out = text(el);
  assert.ok(out.includes('星图读不出来，稍后再试')); assert.ok(!out.includes('这一天还没有可看的记录') && !out.includes('只显示了部分节点'));
  btn(el, '再试一次').props.onClick(); el = r.render({ api: r.api });
  assert.equal(urls.filter((x) => x.startsWith(G + '?')).length, 2);
});
test('client: 滑杆切日重取，日期请求带对应 date，序号守卫丢弃旧响应', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const pend = [], urls = [];
  L.sandbox.fetch = (url) => {
    urls.push(url);
    if (url.startsWith(G + '?')) return new Promise((resolve) => pend.push((d) => resolve(resJ(d))));
    if (url.startsWith('/perch/api/entry')) return Promise.resolve(resJ({ ok: true, mode: 'first' }));
    return Promise.resolve(resJ({ ok: false }));
  };
  let el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api }); byClassBtn(el, 'perch-map-graph').props.onClick(); el = r.render({ api: r.api });
  assert.equal(pend.length, 1);
  const d1 = u(urls.find((x) => x.startsWith(G + '?'))).searchParams.get('date'), d2 = addDay(d1, -1);
  const range = () => find(el, (e) => e.type === 'input' && e.props.type === 'range');
  range().props.onChange({ target: { value: '42' } }); el = r.render({ api: r.api });
  assert.equal(pend.length, 2); assert.equal(u(urls.filter((x) => x.startsWith(G + '?'))[1]).searchParams.get('date'), d2);
  const g2 = graph({ range: { date: d2, timeZone: 'UTC' }, nodes: [{ id: 'fresh-node', kind: 'memory', ts: 'T2', type: 'utterance', action: 'say' }], edges: [], stats: ZERO, truncated: false });
  pend[1](g2); await tick(); await tick(); el = r.render({ api: r.api });
  const zh2 = d2.slice(0, 4) + '年' + Number(d2.slice(5, 7)) + '月' + Number(d2.slice(8, 10)) + '日';
  assert.ok(text(el).includes('fresh-node') && text(el).includes(zh2)); assert.ok(!text(el).includes('m1'));
  pend[0](graph()); await tick(); await tick(); el = r.render({ api: r.api });
  const out = text(el);
  assert.ok(out.includes('fresh-node') && !out.includes('m1') && !out.includes('person:p1'));
  range().props.onChange({ target: { value: '43' } }); el = r.render({ api: r.api });
  assert.equal(pend.length, 3); assert.equal(u(urls.filter((x) => x.startsWith(G + '?'))[2]).searchParams.get('date'), d1);
});
test('static: 无 innerHTML/外链/document.body；禁词；CSS 根限定', () => {
  const L = loadClient(); const { css } = renderer(L.captured, L.sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', 'innerHTML']) assert.ok(!L.code.includes(bad), bad);
  for (const bad of ['认识天数', '反思条数', '好感度', '亲密度']) assert.ok(!L.code.includes(bad), bad);
  assert.doesNotMatch(L.code, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
  assert.ok(css.includes('.perch-app .perch-graph-item{') && css.includes('.perch-app .perch-graph-detail{'));
});
