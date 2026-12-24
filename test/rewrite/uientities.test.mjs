import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
const C = '/perch/api/catalog', CR = '/perch/api/catalog-ref', JSON_TYPE = 'application/json; charset=utf-8';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const ask = (route, url, method = 'GET') => { const res = freshRes(); route.handler({ method, url }, res); return res; };
const J = (res) => JSON.parse(res.body);
function host(config) {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn) { const d = fn(); seen.disposers.push({ d }); return d; } };
  apply(ctx, config); const routes = {}; for (const r of seen.routes) routes[r.path] = r;
  return { seen, routes };
}
const HER = { kind: 'her', person_id: null }, PUB = { kind: 'public', id: null }, P1 = { kind: 'person', id: 'p1' };
const ev = (id, seq, over = {}) => ({ seq, id, ts: '2026-12-14T00:00:00.000Z', type: 'utterance', action: 'say', body: 'b-' + id, source: HER, audience: PUB, refs: [], tags: [], ...over });
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-ent-')), file = path.join(dir, 'events.jsonl');
  const rows = [
    ev('e1', 1, { ts: '2026-12-13T00:00:00.000Z' }), ev('p1a', 2, { ts: '2026-12-14T01:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }), ev('h1', 3, { ts: '2026-12-14T02:00:00.000Z', audience: P1, source: { kind: 'person', person_id: 'p1' } }),
    ev('im1', 4, { ts: '2026-12-14T03:00:00.000Z', tags: ['impression', 'impression:p1'], refs: ['e1', 'h1'], body: 'imp' }), ev('st1', 5, { ts: '2026-12-14T04:00:00.000Z', tags: ['self-statement'], refs: ['e1'], body: 'stmt' }), ev('b1', 6, { ts: '2026-12-14T05:00:00.000Z', type: 'refusal', body: 'no' }),
    ev('m1', 7, { ts: '2026-12-14T06:00:00.000Z', tags: ['milestone'], body: 'grow' }), ev('al1', 8, { ts: '2026-12-14T07:00:00.000Z', type: 'entity-alias-confirmed', body: JSON.stringify({ alias: 'p1别名', canonical: 'p1' }) }), ev('p1b', 9, { ts: '2026-12-14T08:00:00.000Z', source: { kind: 'her', person_id: 'p1' } }),
  ];
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { dir, file };
}
test('host: catalog/catalog-ref shapes for six kinds, unknown ref, bad-request, read-failed, 405/500, cleanup, existing routes', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.file, 'utf8'), { seen, routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' });
    assert.equal(seen.routes.length, 44);
    for (const p of [C, CR]) { assert.equal(routes[p].kind, 'exact'); assert.notEqual(routes[p].auth, 'anonymous'); assert.equal(typeof routes[p].handler, 'function'); }
    const rr = ask(routes[C], C);
    assert.equal(rr.statusCode, 200); assert.equal(rr.headers['content-type'], JSON_TYPE); assert.equal(rr.headers['cache-control'], 'no-store');
    const cj = J(rr); assert.equal(cj.ok, true); assert.deepEqual(Object.keys(cj).sort(), ['aliases', 'impressions', 'ok', 'people', 'self']);
    assert.deepEqual(cj.people, [{ personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' }]); assert.deepEqual(cj.aliases, { 'p1别名': 'p1' });
    assert.equal(cj.impressions.length, 1); assert.equal(cj.impressions[0].body, 'imp');
    for (const k of ['statements', 'boundaries', 'milestones']) assert.ok(Array.isArray(cj.self[k]), k);
    const ref = (id) => J(ask(routes[CR], CR + '?ref=' + encodeURIComponent(id)));
    assert.deepEqual(ref('p1'), { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' } });
    assert.deepEqual(ref('p1别名'), { ok: true, kind: 'alias', id: 'p1', entry: { alias: 'p1别名', canonical: 'p1' } });
    for (const [id, kind, body] of [['im1', 'impression', 'imp'], ['st1', 'statement', 'stmt'], ['b1', 'boundary', 'no'], ['m1', 'milestone', 'grow']]) {
      const r = ref(' ' + id + ' '); assert.equal(r.ok, true); assert.equal(r.kind, kind); assert.equal(r.id, id); assert.equal(r.entry.body, body);
    }
    // core-279 契约锁定：列表与详情同源同文——readCatalog 的列表项与 resolveCatalogRef 的详情 entry 是同一份 body（不截断不改写）。
    // 前端「收起全文」的去重条件 entry.body === text 依赖它：同一 id 的列表正文与详情正文必须逐字相同。
    let checkedBodies = 0;
    for (const [list, kind] of [[cj.impressions, 'impression'], [cj.self.statements, 'statement'], [cj.self.boundaries, 'boundary'], [cj.self.milestones, 'milestone']]) {
      for (const it of list) {
        const d = ref(it.id);
        assert.equal(d.ok, true, `${kind} ${it.id} 详情可取`); assert.equal(d.kind, kind); assert.equal(d.id, it.id);
        assert.equal(typeof it.body, 'string'); assert.equal(d.entry.body, it.body, `${kind} ${it.id} 列表与详情同文`);
        checkedBodies += 1;
      }
    }
    assert.ok(checkedBodies >= 4, '四类正文条目（印象/陈述/边界/里程碑）都核过列表与详情同文');
    assert.deepEqual(ref('nope'), { ok: false, kind: null, id: null, entry: null });
    for (const q of ['', '?ref=', '?ref=%20%20']) { const j = J(ask(routes[CR], CR + q)); assert.equal(j.ok, false); assert.equal(j.reason, 'bad-request'); }
    const bad = path.join(f.dir, 'bad.jsonl'); writeFileSync(bad, '{broken\n');
    for (const cfg of [{}, { ledgerFile: '' }, { ledgerFile: bad }]) {
      const rs = host(cfg).routes;
      assert.equal(J(ask(rs[C], C)).reason, 'read-failed'); assert.equal(J(ask(rs[CR], CR + '?ref=p1')).reason, 'read-failed');
    }
    for (const p of [C, CR]) {
      const r = routes[p], pr = ask(r, p, 'POST');
      assert.equal(pr.statusCode, 405); assert.equal(pr.headers.allow, 'GET'); assert.equal(pr.body, undefined);
      const res = freshRes(); r.handler({ method: 'GET', get url() { throw new Error('secret'); } }, res);
      assert.equal(res.statusCode, 500); assert.equal(res.headers['content-type'], JSON_TYPE); assert.equal(res.headers['cache-control'], 'no-store'); assert.equal(res.body, '{"ok":false,"reason":"server-error"}');
    }
    assert.doesNotThrow(() => apply({}));
    assert.equal(J(ask(routes['/perch/api/entry'], '/perch/api/entry')).ok, true); assert.equal(J(ask(routes['/perch/api/overview'], '/perch/api/overview')).ok, true);
    assert.equal(readFileSync(f.file, 'utf8'), before); for (const x of seen.disposers) x.d(); assert.equal(seen.disposed, 44);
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
const day = (s) => { const d = new Date(s); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
const hhmm = (s) => { const d = new Date(s); const p = (n) => (n < 10 ? '0' : '') + n; return p(d.getHours()) + ':' + p(d.getMinutes()); };
const when = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) ? day(s) : day(s) + ' ' + hhmm(s);
const CAT = {
  ok: true, people: [{ personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' }, { personId: 'p2', lastTs: null }], aliases: { '老周': 'p1' },
  impressions: [{ id: 'im1', ts: '2026-12-15T00:00:00.000Z', subject: 'p1', body: '印象正文一', refs: ['e1'], status: 'stated' }, { id: 'im2', ts: '2026-12-16T00:00:00.000Z', subject: 'p2', body: '印象正文二', refs: [] }],
  self: { statements: [{ id: 'st1', ts: '2026-12-14T00:00:00.000Z', body: '陈述正文', refs: [] }], boundaries: [{ id: 'b1', ts: '2026-12-13T00:00:00.000Z', body: '边界正文', refs: ['e9'] }], milestones: [{ id: 'm1', ts: '2026-12-14', body: '节点正文', refs: [] }] },
};
function refOf(id) {
  if (id === 'p1') return { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1', lastTs: '2026-12-14T08:00:00.000Z' } };
  if (id === '老周') return { ok: true, kind: 'alias', id: 'p1', entry: { alias: '老周', canonical: 'p1' } };
  for (const [list, kind] of [[CAT.impressions, 'impression'], [CAT.self.statements, 'statement'], [CAT.self.boundaries, 'boundary'], [CAT.self.milestones, 'milestone']]) {
    for (const it of list) if (it.id === id) return { ok: true, kind, id, entry: it };
  }
  return { ok: false, kind: null, id: null, entry: null };
}
function fakeFetch(urls, over = {}) {
  return async (url) => { urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url === C) return resJ(over.catalog || CAT);
    if (url.startsWith(CR + '?')) { if (over.refFail) return resJ(over.refFail); return resJ(over.ref || refOf(u(url).searchParams.get('ref'))); }
    if (url.startsWith('/perch/api/sources')) { const ids = (u(url).searchParams.get('ids') || '').split(',').filter(Boolean); return resJ({ ok: true, items: ids.map((id) => ({ id, ts: '2026-12-15T00:00:00Z', type: 'utterance', action: 'say', source: { kind: 'her', channel: 'qq' } })), missing: [] }); }
    return resJ({ ok: false });
  };
}
async function enterEntities(api, render, ticks = 3) {
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api }); byClassBtn(el, 'perch-map-entities').props.onClick(); el = render({ api });
  for (let i = 0; i < ticks; i += 1) await tick();
  return render({ api });
}
test('client: 图谱入口含实体；加载一次；别名显示名不为 personId；无别名未命名人物；实体/她自己渲染；返回入口', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  L.sandbox.fetch = fakeFetch(urls);
  let el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api });
  assert.deepEqual(all(el, (e) => e.type === 'button').map((b) => text(b.props.children)), MAP_LABELS);
  assert.equal(urls.filter((x) => x === C).length, 0);
  byClassBtn(el, 'perch-map-entities').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('正在读…'));
  await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  assert.equal(urls.filter((x) => x === C).length, 1);
  const out = text(el);
  for (const s of ['人物', '实体', '她自己', '老周', '未命名人物', when('2026-12-14T08:00:00.000Z'), '2026年12月14日', '2026年12月13日', '印象正文一', '印象正文二', '陈述正文', '边界正文', '里程碑', '节点正文', '出处：来自她 · QQ · ' + when('2026-12-15T00:00:00Z')]) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('2026-12-14T08:00:00.000Z'), '不露原始时间戳');
  assert.ok(all(el, (e) => e.type === 'h2').some((h) => text(h.props.children) === '里程碑'));
  assert.ok(!out.includes('p1') && !out.includes('p2'));
  const personBtns = all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person');
  assert.equal(personBtns.length, 2); assert.ok(text(personBtns[0].props.children).includes('老周')); assert.ok(text(personBtns[1].props.children).includes('未命名人物'));
  assert.equal(all(el, (e) => e.props.className === 'perch-note perch-cat-empty').length, 0);
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
  btn(el, '返回图谱入口').props.onClick(); el = r.render({ api: r.api });
  assert.deepEqual(all(el, (e) => e.type === 'button').map((b) => text(b.props.children)), MAP_LABELS);
});
test('client: 点人物/印象/她自己 → fetchCatalogRef 一次；人物列关联印象；别名与失败形状透传', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  L.sandbox.fetch = fakeFetch(urls);
  let el = await enterEntities(r.api, r.render);
  const click = (cls, idx = 0) => { const b = all(el, (e) => e.type === 'button' && e.props.className === cls)[idx]; assert.ok(b, cls); b.props.onClick(); el = r.render({ api: r.api }); };
  const detail = () => text(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'));
  click('perch-cat-item perch-cat-person', 0);
  assert.equal(urls.filter((x) => x.startsWith(CR + '?')).length, 1); assert.equal(urls.find((x) => x.startsWith(CR + '?')), CR + '?ref=p1');
  assert.ok(text(el).includes('正在读…'));
  await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  let d = detail();
  for (const s of ['类型：人物', '人物：老周', '最近出现：' + when('2026-12-14T08:00:00.000Z'), '关联印象', '印象正文一', '出处：来自她 · QQ · ' + when('2026-12-15T00:00:00Z')]) assert.ok(d.includes(s), s);
  assert.ok(!d.includes('2026-12-14T08:00:00.000Z'), '详情时间也自然中文');
  assert.ok(!d.includes('personId') && !d.includes('lastTs') && !d.includes('p1') && !d.includes('（person）') && !d.includes('e1'), '详情不露英文字段名/原始 ID');
  assert.ok(!d.includes('印象正文二') && !d.includes('陈述正文'));
  click('perch-cat-item perch-cat-impression', 0);
  assert.equal(urls.filter((x) => x.startsWith(CR + '?')).length, 2);
  await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  d = detail();
  for (const s of ['类型：印象', '内容：印象正文一', '关于：老周', '时间：' + when('2026-12-15T00:00:00.000Z'), '出处：来自她 · QQ · ' + when('2026-12-15T00:00:00Z'), '状态：原话']) assert.ok(d.includes(s), s);
  assert.ok(!d.includes('subject') && !d.includes('stated') && !d.includes('p1') && !d.includes('e1'), '详情中文字段名/可读出处');
  click('perch-cat-item perch-cat-milestones', 0);
  assert.equal(urls.filter((x) => x.startsWith(CR + '?')).length, 3);
  await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  d = detail();
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-cat-detail').props['aria-label'], '里程碑详情');
  for (const s of ['节点正文', '时间：2026年12月14日']) assert.ok(d.includes(s), s);
  const urls2 = [];
  L.sandbox.fetch = async (url) => { urls2.push(url); if (url.startsWith(CR + '?')) return resJ(refOf(u(url).searchParams.get('ref'))); if (url === C) return resJ(CAT); return resJ({ ok: false }); };
  const a = await r.api.fetchCatalogRef('老周');
  assert.equal(a.ok, true); assert.equal(a.kind, 'alias'); assert.deepEqual(a.entry, { alias: '老周', canonical: 'p1' }); assert.equal(urls2[0], CR + '?ref=' + encodeURIComponent('老周'));
  assert.equal(JSON.stringify(await r.api.fetchCatalogRef('gone')), JSON.stringify({ ok: false, kind: null, id: null, entry: null }));
  L.sandbox.fetch = async () => resJ({ ok: false, reason: 'read-failed' });
  assert.equal(JSON.stringify(await r.api.fetchCatalogRef('x')), JSON.stringify({ ok: false })); assert.equal(JSON.stringify(await r.api.fetchCatalog()), JSON.stringify({ ok: false }));
});
test('client: 旧印象 subject 既不是人物 id 也没有对应人物 → 原样显示称呼，不显示未命名人物', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  const legacyImp = { id: 'im3', ts: '2026-12-17T00:00:00.000Z', subject: '果子', body: '手写印象', refs: [], status: 'stated' };
  L.sandbox.fetch = fakeFetch(urls, { catalog: { ...CAT, impressions: [...CAT.impressions, legacyImp] }, ref: { ok: true, kind: 'impression', id: 'im3', entry: legacyImp } });
  let el = await enterEntities(r.api, r.render);
  const impBtns = all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-impression');
  assert.equal(impBtns.length, 3);
  assert.ok(text(impBtns[2]).includes('果子') && !text(impBtns[2]).includes('未命名人物'));
  impBtns[2].props.onClick(); el = r.render({ api: r.api }); await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  const d = text(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'));
  assert.ok(d.includes('类型：印象') && d.includes('关于：果子') && d.includes('手写印象'), d);
});
test('client: 空目录三区提示；失败态与空分开；ref 打不开且不动列表；重试与序号守卫（目录与详情）', async () => {
  const EMPTY = { ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } };
  let L = loadClient(); let r = renderer(L.captured, L.sandbox); let urls = [];
  L.sandbox.fetch = fakeFetch(urls, { catalog: EMPTY });
  let el = await enterEntities(r.api, r.render); let out = text(el);
  for (const s of ['还没有人物', '还没有印象', '里程碑']) assert.ok(out.includes(s), s);
  assert.equal(all(el, (e) => e.type === 'p' && e.props.className === 'perch-note perch-cat-empty').length, 5);
  assert.equal(out.split('这一组没有记录').length - 1, 3); assert.ok(!out.includes('实体目录读不出来'));
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  L.sandbox.fetch = fakeFetch(urls, { catalog: { ok: false, reason: 'read-failed' } });
  el = await enterEntities(r.api, r.render); out = text(el);
  assert.ok(out.includes('实体目录读不出来，稍后再试')); assert.ok(!out.includes('还没有人物') && !out.includes('这一组没有记录'));
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页') && btn(el, '再试一次'));
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  L.sandbox.fetch = fakeFetch(urls, { refFail: { ok: false, kind: null, id: null, entry: null } });
  el = await enterEntities(r.api, r.render);
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person')[0].props.onClick(); el = r.render({ api: r.api });
  await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  out = text(el);
  assert.ok(out.includes('这条记录打不开')); assert.ok(out.includes('老周') && out.includes('印象正文一') && !out.includes('还没有人物'));
  assert.ok(!out.includes('关联印象') && !out.includes('实体目录读不出来'));
  L = loadClient(); r = renderer(L.captured, L.sandbox);
  const pending = [];
  L.sandbox.fetch = (url) => {
    if (url === C) return new Promise((resolve) => pending.push(resolve));
    if (url.startsWith(CR + '?')) return Promise.resolve(resJ(refOf(u(url).searchParams.get('ref'))));
    return Promise.resolve(resJ({ ok: true, mode: 'first' }));
  };
  el = r.render({ api: r.api }); await tick(); el = r.render({ api: r.api });
  btn(el, '记忆图谱').props.onClick(); el = r.render({ api: r.api }); byClassBtn(el, 'perch-map-entities').props.onClick(); el = r.render({ api: r.api });
  assert.equal(pending.length, 1);
  btn(el, '再试一次').props.onClick(); el = r.render({ api: r.api });
  assert.equal(pending.length, 2);
  pending[1](resJ(EMPTY)); await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('还没有人物'));
  pending[0](resJ(CAT)); await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  out = text(el); assert.ok(out.includes('还没有人物') && !out.includes('老周'));
  L = loadClient(); r = renderer(L.captured, L.sandbox);
  const pendingRef = [];
  L.sandbox.fetch = (url) => {
    if (url === C) return Promise.resolve(resJ(CAT));
    if (url.startsWith(CR + '?')) return new Promise((resolve) => pendingRef.push((d) => resolve(resJ(d))));
    return Promise.resolve(resJ({ ok: true, mode: 'first' }));
  };
  el = await enterEntities(r.api, r.render);
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person')[0].props.onClick(); el = r.render({ api: r.api });
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-impression')[0].props.onClick(); el = r.render({ api: r.api });
  assert.equal(pendingRef.length, 2);
  pendingRef[1](refOf('im1')); await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  pendingRef[0](refOf('p1')); await tick(); await tick(); await tick(); el = r.render({ api: r.api });
  out = text(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'));
  assert.ok(out.includes('类型：印象') && !out.includes('类型：人物'));
});
test('static: scoped CSS, plain text, no html sink/links/document.body, no forbidden wording', () => {
  const L = loadClient(); const { css } = renderer(L.captured, L.sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', 'innerHTML']) assert.ok(!L.code.includes(bad), bad);
  for (const bad of ['认识天数', '反思条数', '好感度', '亲密度']) assert.ok(!L.code.includes(bad), bad);
  assert.doesNotMatch(L.code, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
  assert.ok(css.includes('.perch-app .perch-cat-item{') && css.includes('.perch-app .perch-cat-detail{'));
});

test('实体：按时间分页，详情紧随选中项，翻页关闭且迟到结果不复现，长文可收起', async () => {
  const L = loadClient(), r = renderer(L.captured, L.sandbox);
  const people = Array.from({ length: 18 }, (_, i) => ({ personId: 'hidden-' + i, lastTs: new Date(2026, 10, i + 1, 10).toISOString() }));
  const catalog = { ...CAT, people, aliases: {}, impressions: [] };
  let finish;
  const fetch = fakeFetch([], { catalog });
  L.sandbox.fetch = (url) => url.includes('ref=hidden-17') ? new Promise((resolve) => { finish = resolve; }) : fetch(url);
  let el = await enterEntities(r.api, r.render);
  const persons = () => all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person');
  const turn = (label) => find(el, (e) => e.props && e.props['aria-label'] === label);
  const click = (b) => { b.props.onClick(); el = r.render({ api: r.api }); };
  assert.equal(persons().length, 5);
  assert.ok(text(persons()[0]).includes(when(people[17].lastTs)) && !text(el).includes('hidden-'));
  click(persons()[0]);
  assert.equal(persons()[0].props['aria-expanded'], true);
  assert.ok(text(find(el, (e) => e.type === 'li' && e.props.className === 'perch-cat-row')).includes('正在读'));
  click(turn('下一页人物'));
  // core-279 迟到回写回归（补盲区）：先翻回第一页、再让旧请求迟到返回——此刻原人物行就在眼前，若 dseq 失效机制坏了，
  // 迟到的详情会直接把这一行重新展开。若在第二页等迟到返回后才翻回第一页，turn() 会顺手清掉错误驻留的 detail，反而掩盖回写缺陷。
  click(turn('上一页人物'));
  assert.equal(persons().length, 5);
  assert.ok(text(persons()[0]).includes(when(people[17].lastTs)), '回到第一页，首行仍是原人物');
  assert.equal(persons()[0].props['aria-expanded'], false);
  finish(resJ({ ok: true, kind: 'person', entry: people[17] }));
  await tick(); await tick(); el = r.render({ api: r.api });
  // 迟到响应必须被丢弃：原人物 aria-expanded 仍为 false，行内详情未复现（无「正在读…」/「类型：人物」/「关联印象」）。
  assert.equal(persons().length, 5);
  assert.ok(text(persons()[0]).includes(when(people[17].lastTs)) && !text(persons()[0]).includes(when(people[12].lastTs)));
  assert.equal(persons()[0].props['aria-expanded'], false, '迟到的旧人物详情不得回写（原人物不展开）');
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-cat-detail'), null, '迟到的详情不得复现');
  assert.ok(!text(el).includes('关联印象') && !text(el).includes('类型：人物') && !text(el).includes('正在读…'));
  // 再翻到第二页：正常显示第二页人物（hidden-12 最新），无残留详情；原分页断言继续。
  click(turn('下一页人物'));
  assert.ok(!text(el).includes('关联印象') && text(persons()[0]).includes(when(people[12].lastTs)));
  click(turn('下一页人物')); click(turn('下一页人物'));
  assert.equal(persons().length, 3);
  assert.equal(turn('下一页人物').props.disabled, true);
  click(turn('上一页人物')); assert.equal(persons().length, 5);
  click(byClassBtn(el, 'perch-cat-boundaries'));
  assert.equal(byClassBtn(el, 'perch-cat-boundaries').props['aria-expanded'], true);
  await tick(); await tick(); el = r.render({ api: r.api });
  const prose = find(el, (e) => e.props && e.props.className === 'rd-cat-prose');
  assert.equal(text(prose), '边界正文');
  assert.equal(text(el).split('边界正文').length, 2);
  // core-279 收起全文正向断言：展开成功（详情已到位）时该提示确实出现在本条按钮里；再点收起后消失。
  assert.ok(text(byClassBtn(el, 'perch-cat-boundaries')).includes('收起全文'), '展开时出现「收起全文」提示');
  click(byClassBtn(el, 'perch-cat-boundaries'));
  assert.equal(byClassBtn(el, 'perch-cat-boundaries').props['aria-expanded'], false);
  assert.ok(!text(byClassBtn(el, 'perch-cat-boundaries')).includes('收起全文'), '收起后「收起全文」消失');
  assert.ok(!text(el).includes('收起全文'));
});
