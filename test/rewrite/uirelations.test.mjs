import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
const R = '/perch/api/revisions', S = '/perch/api/sources', M = '/perch/api/memory-status';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const JSON_TYPE = 'application/json; charset=utf-8';
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const ask = (route, url, method = 'GET') => { const res = freshRes(); route.handler({ method, url }, res); return res; };
const J = (res) => JSON.parse(res.body);
function host(config) {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn) { const d = fn(); seen.disposers.push({ d }); return d; } };
  apply(ctx, config);
  const routes = {}; for (const r of seen.routes) routes[r.path] = r;
  return { seen, routes };
}
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-rel-'));
  const file = path.join(dir, 'events.jsonl');
  const base = { ts: '2026-12-10T01:00:00.000Z', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null }, tags: [] };
  const rows = [
    { ...base, seq: 1, id: 'ev-a', type: 'judgment', action: 'think', body: '原先的说法一', refs: [] },
    { ...base, seq: 2, id: 'ev-b', type: 'utterance', action: 'say', body: '原先的说法二', refs: [] },
    { ...base, seq: 3, id: 'ev-r', type: 'revise', action: 'think', body: '后来改口的说法', refs: ['ev-a', 'ev-b'] },
  ];
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { dir, file };
}
test('host: revisions/sources/memory-status shapes, ids trim/dedupe/missing, no writes, cleanup', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.file, 'utf8');
    const { seen, routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' });
    assert.equal(seen.routes.length, 35);
    for (const p of [R, S, M]) { assert.equal(routes[p].kind, 'exact'); assert.notEqual(routes[p].auth, 'anonymous'); assert.equal(typeof routes[p].handler, 'function'); }
    const rr = ask(routes[R], R);
    assert.equal(rr.statusCode, 200); assert.equal(rr.headers['content-type'], JSON_TYPE); assert.equal(rr.headers['cache-control'], 'no-store');
    const rj = J(rr); assert.equal(rj.ok, true);
    assert.deepEqual(rj.revisions, [{ id: 'ev-r', ts: '2026-12-10T01:00:00.000Z', refs: ['ev-a', 'ev-b'] }]);
    const q = ['ev-a', ' ev-b ', '', 'ev-a', 'ev-gone'].map(encodeURIComponent).join(',');
    const sj = J(ask(routes[S], `${S}?ids=${q}`));
    assert.equal(sj.ok, true);
    assert.deepEqual(sj.items.map((x) => x.id), ['ev-a', 'ev-b']); assert.deepEqual(sj.missing, ['ev-gone']);
    const it = sj.items[0]; assert.equal(it.ts, '2026-12-10T01:00:00.000Z'); assert.equal(it.type, 'judgment'); assert.equal(it.action, 'think'); assert.equal(it.source.kind, 'her');
    const mj = J(ask(routes[M], M)); assert.equal(mj.ok, true);
    for (const k of ['cold', 'almostSolidified', 'contradictions']) { assert.ok(Array.isArray(mj.status[k]), k); assert.equal(typeof mj.summary[k], 'number'); }
    assert.equal(typeof mj.overview, 'object'); assert.equal(readFileSync(f.file, 'utf8'), before);
    for (const x of seen.disposers) x.d();
    assert.equal(seen.disposed, 35);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
test('host: 51 ids bad-request, empty ids ok, missing/corrupt ledger read-failed, 405/500, existing routes', () => {
  const f = fixture();
  try {
    const { routes } = host({ ledgerFile: f.file });
    const tooMany = J(ask(routes[S], `${S}?ids=${Array.from({ length: 51 }, (_, i) => 'ev-' + i).join(',')}`)); assert.equal(tooMany.ok, false); assert.equal(tooMany.reason, 'bad-request');
    const empty = J(ask(routes[S], S)); assert.equal(empty.ok, true); assert.deepEqual(empty.items, []); assert.deepEqual(empty.missing, []);
    const bad = path.join(f.dir, 'bad.jsonl'); writeFileSync(bad, '{broken\n');
    for (const cfg of [{}, { ledgerFile: '' }, { ledgerFile: bad }]) {
      const rs = host(cfg).routes;
      for (const [p, qq] of [[R, ''], [S, '?ids=ev-a'], [M, '']]) {
        const j = J(ask(rs[p], p + qq)); assert.equal(j.ok, false); assert.equal(j.reason, 'read-failed');
      }
    }
    for (const p of [R, S, M]) {
      const r = routes[p];
      const pr = ask(r, p, 'POST'); assert.equal(pr.statusCode, 405); assert.equal(pr.headers.allow, 'GET'); assert.equal(pr.body, undefined);
      const res = freshRes(); r.handler({ method: 'GET', get url() { throw new Error('secret'); } }, res);
      assert.equal(res.statusCode, 500); assert.equal(res.headers['content-type'], JSON_TYPE); assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(res.body, '{"ok":false,"reason":"server-error"}');
    }
    assert.doesNotThrow(() => apply({}));
    assert.equal(J(ask(routes['/perch/api/entry'], '/perch/api/entry')).ok, true);
    const ov = J(ask(routes['/perch/api/overview'], '/perch/api/overview')); assert.equal(ov.ok, true); assert.equal(ov.overview.events, 3);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
function loadClient() {
  const code = read('../../plugin/client.js'); let captured = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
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
      cur = s; s.cursor = 0; s.pending = [];
      const out = el.type(el.props);
      for (const e of s.pending) {
        const p = s.prev[e.i]; const d = e.d; const changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]);
        if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; }
      }
      return node(out);
    }
    const props = { ...el.props };
    if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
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
const MS = { ok: true, status: { cold: [], almostSolidified: [], contradictions: [{ a: 'ev-a', b: 'ev-b' }] }, summary: { cold: 0, almostSolidified: 0, contradictions: 1 }, overview: {} };
const BODIES = { 'ev-a': { id: 'ev-a', body: '原先的正文甲', truncated: false, ts: '2026-12-15T00:00:00.000Z' }, 'ev-b': { id: 'ev-b', body: '原先的正文乙', truncated: false, ts: '2026-12-16T00:00:00.000Z' }, 'ev-r': { id: 'ev-r', body: '后来的正文丙', truncated: false, ts: '2026-12-17T00:00:00.000Z' } };
const srcOf = (id) => ({ id, ts: '2026-12-16T05:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her', channel: 'qq' }, refs: [] });
function fakeFetch(urls, over = {}) {
  return async (url) => { urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url === R) return resJ(over.rev || { ok: true, revisions: [{ id: 'ev-r', ts: '2026-12-17T00:00:00.000Z', refs: ['ev-a', 'ev-b', 'ev-gone'] }] });
    if (url === M) return resJ(over.ms || MS);
    if (url.startsWith('/perch/api/bodies?')) {
      const ids = u(url).searchParams.get('ids').split(',');
      return resJ({ ok: true, items: ids.filter((id) => BODIES[id]).map((id) => BODIES[id]), missing: ids.filter((id) => !BODIES[id]) });
    }
    if (url.startsWith('/perch/api/sources?')) {
      const ids = u(url).searchParams.get('ids').split(',');
      return resJ({ ok: true, items: ids.filter((id) => BODIES[id]).map(srcOf), missing: ids.filter((id) => !BODIES[id]) });
    }
    return resJ({ ok: false });
  };
}
async function enterRelations(api, render, sandbox) {
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api });
  byClassBtn(el, 'perch-map-relations').props.onClick(); el = render({ api });
  await tick(); await tick(); await tick();
  return render({ api });
}
test('client: graph entry has 关系; relations loads revisions/memory-status/bodies/sources and renders 原先/后来/出处/矛盾', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox); const urls = [];
  sandbox.fetch = fakeFetch(urls);
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api });
  const labels = all(el, (e) => e.type === 'button').map((b) => text(b.props.children)); assert.deepEqual(labels, MAP_LABELS);
  byClassBtn(el, 'perch-map-relations').props.onClick(); el = render({ api });
  assert.ok(text(el).includes('正在读…')); await tick(); await tick(); await tick(); el = render({ api });
  assert.ok(urls.includes(R)); assert.ok(urls.includes(M));
  const sj = urls.find((x) => x.startsWith('/perch/api/sources?')); assert.ok(sj);
  const sids = u(sj).searchParams.get('ids').split(',');
  for (const id of ['ev-r', 'ev-a', 'ev-b']) assert.ok(sids.includes(id), id);
  assert.ok(urls.find((x) => x.startsWith('/perch/api/bodies?')));
  let out = text(el);
  for (const s of ['原先 → 后来', '原先', '后来', '原先的正文甲', '原先的正文乙', '后来的正文丙', '矛盾：' + day('2026-12-15T00:00:00.000Z') + ' 与 ' + day('2026-12-16T00:00:00.000Z') + ' 的说法']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('kind=') && !out.includes('ts=') && !out.includes('矛盾 ev-a'), '默认收起出处，不露内部标识/原始 ID');
  const tog = btn(el, '查看改口出处'); assert.ok(tog); assert.equal(tog.props['aria-expanded'], 'false'); assert.ok(!out.includes('出处：来自她'));
  tog.props.onClick(); el = render({ api });
  out = text(el);
  assert.ok(out.includes('出处：来自她 · QQ · ' + day('2026-12-16T05:00:00.000Z')), '展开后出处可读');
  const pair = find(el, (e) => e.props && e.props.className === 'perch-rel-pair'); assert.ok(pair);
  assert.ok(text(find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-a')).includes('原先的正文甲'));
  assert.ok(text(find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-b')).includes('原先的正文乙'));
  assert.ok(!out.includes('ev-gone')); assert.equal(find(el, (e) => e.type === 'input' || e.type === 'textarea'), null);
  for (const bad of ['认识天数', '反思条数', '缺失']) assert.ok(!out.includes(bad), bad);
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
  btn(el, '返回图谱入口').props.onClick(); el = render({ api });
  assert.ok(byClassBtn(el, 'perch-map-overview') && byClassBtn(el, 'perch-map-relations') && byClassBtn(el, 'perch-map-status') && byClassBtn(el, 'perch-map-entities'));
});
test('client: empty vs failure distinct; memory-status failure is failure; late old response discarded', async () => {
  const { captured, sandbox } = loadClient(); const r = renderer(captured, sandbox);
  const u1 = []; sandbox.fetch = fakeFetch(u1, { rev: { ok: true, revisions: [] }, ms: { ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} } });
  let out = text(await enterRelations(r.api, r.render, sandbox));
  assert.ok(out.includes('还没有改口记录')); assert.ok(!out.includes('关系读不出来'));
  assert.ok(!u1.some((x) => x.startsWith('/perch/api/bodies?')) && !u1.some((x) => x.startsWith('/perch/api/sources')));
  const { captured: c2, sandbox: s2 } = loadClient(); const r2 = renderer(c2, s2);
  s2.fetch = fakeFetch([], { rev: { ok: false, reason: 'read-failed' } });
  out = text(await enterRelations(r2.api, r2.render, s2));
  assert.ok(out.includes('关系读不出来，稍后再试')); assert.ok(!out.includes('还没有改口记录'));
  const { captured: c3, sandbox: s3 } = loadClient(); const r3 = renderer(c3, s3);
  s3.fetch = fakeFetch([], { ms: { ok: false, reason: 'read-failed' } });
  out = text(await enterRelations(r3.api, r3.render, s3));
  assert.ok(out.includes('关系读不出来，稍后再试')); assert.ok(!out.includes('还没有改口记录'));
  const { captured: c4, sandbox: s4 } = loadClient(); const r4 = renderer(c4, s4); const pending = []; let n = 0;
  s4.fetch = (url) => {
    if (url === R) { n += 1; return new Promise((resolve) => pending.push((data) => resolve(resJ(data)))); }
    if (url === M) return Promise.resolve(resJ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} }));
    return Promise.resolve(resJ({ ok: true, mode: 'first' }));
  };
  let el = r4.render({ api: r4.api }); await tick(); el = r4.render({ api: r4.api });
  btn(el, '记忆图谱').props.onClick(); el = r4.render({ api: r4.api });
  byClassBtn(el, 'perch-map-relations').props.onClick(); el = r4.render({ api: r4.api });
  assert.equal(pending.length, 1); btn(el, '再试一次').props.onClick(); el = r4.render({ api: r4.api });
  assert.equal(pending.length, 2); pending[1]({ ok: true, revisions: [] }); await tick(); await tick();
  el = r4.render({ api: r4.api }); assert.ok(text(el).includes('还没有改口记录'));
  pending[0]({ ok: true, revisions: [{ id: 'ev-r', ts: 't-r', refs: ['ev-a'] }] }); await tick(); await tick();
  out = text(r4.render({ api: r4.api }));
  assert.ok(out.includes('还没有改口记录')); assert.ok(!out.includes('后来的正文丙'));
});
test('client: fetchSources dedupes, batches 50, empty no request, any bad batch fails; fetchRevisions/fetchMemoryStatus shape', async () => {
  const { captured, sandbox } = loadClient(); const { api } = renderer(captured, sandbox); const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); const ids = u(url).searchParams.get('ids').split(','); return resJ({ ok: true, items: ids.map((id) => ({ id, body: 'b:' + id })), missing: ['gone'] }); };
  const ids = ['d', 'd', ...Array.from({ length: 52 }, (_, i) => 'ev-' + i)];
  const r = await api.fetchSources(ids); assert.equal(r.ok, true); assert.equal(urls.length, 2);
  assert.equal(u(urls[0]).searchParams.get('ids').split(',').length, 50); assert.equal(u(urls[1]).searchParams.get('ids').split(',').length, 3);
  assert.equal(r.items.length, 53); assert.equal(r.missing.length, 0);
  const before = urls.length;
  const e = await api.fetchSources([]); assert.equal(JSON.stringify(e), '{"ok":true,"items":[],"missing":[]}'); assert.equal(urls.length, before);
  assert.equal(JSON.stringify(await api.fetchSources(['', '  ', null])), '{"ok":true,"items":[],"missing":[]}');
  let k = 0; sandbox.fetch = async () => { k += 1; return k === 1 ? resJ({ ok: true, items: [] }) : resJ({ ok: false, reason: 'read-failed' }); };
  assert.equal((await api.fetchSources(Array.from({ length: 51 }, (_, i) => 'id-' + i))).ok, false);
  sandbox.fetch = async () => null; assert.equal((await api.fetchSources(['a'])).ok, false);
  assert.equal((await api.fetchRevisions()).ok, false); assert.equal((await api.fetchMemoryStatus()).ok, false);
  sandbox.fetch = async (url) => resJ(url === R ? { ok: true, revisions: [] } : { ok: true, status: {} });
  assert.equal(JSON.stringify(await api.fetchRevisions()), '{"ok":true,"revisions":[]}'); assert.equal(JSON.stringify(await api.fetchMemoryStatus()), '{"ok":true,"status":{}}');
});
test('static: plain text, no html sink/links/document.body, CSS scoped under .perch-app', () => {
  const { code, captured, sandbox } = loadClient(); const { css } = renderer(captured, sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', 'innerHTML']) assert.ok(!code.includes(bad), bad);
  for (const bad of ['认识天数', '反思条数', '记忆条数']) assert.ok(!code.includes(bad), bad); assert.doesNotMatch(code, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
  assert.ok(css.includes('.perch-app .perch-rel-pair{') && css.includes('.perch-app .perch-rel-side{'));
});
