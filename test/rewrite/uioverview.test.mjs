import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe, writeDiary, startEpisode } from '../../src/capture.js';
import { readOverviewSearch } from '../../src/readquery.js';

const O = '/perch/api/overview';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const ask = (route, req) => { const res = freshRes(); route.handler(req || { method: 'GET', url: O }, res); return res; };
const J = (res) => JSON.parse(res.body);

function host(config) {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn, label) { const d = fn(); seen.disposers.push({ d, label }); return d; } };
  apply(ctx, config);
  const routes = {}; for (const r of seen.routes) routes[r.path] = r;
  return { seen, routes };
}
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-ov-'));
  const file = path.join(dir, 'events.jsonl');
  const base = Date.parse('2026-12-10T01:00:00.000Z');
  const at = (m) => () => new Date(base + m * 60000);
  herSpeak({ file, body: '一句话', id: 'ev-s', now: at(0) });
  observe({ file, from: { kind: 'world' }, body: '看见', now: at(1) });
  writeDiary({ file, body: '日记', id: 'ev-t', now: at(2) });
  startEpisode({ file, name: '一段', now: at(3) });
  return { dir, file, base };
}

test('host: overview exact route registered, default auth, ok counts and range', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.file, 'utf8');
    const { seen, routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' });
    assert.equal(seen.routes.length, 37);
    const r = routes[O];
    assert.equal(r.kind, 'exact'); assert.notEqual(r.auth, 'anonymous'); assert.equal(typeof r.handler, 'function');
    const res = ask(r);
    assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(res.headers['cache-control'], 'no-store');
    const j = J(res);
    assert.equal(j.ok, true);
    const o = j.overview;
    assert.equal(o.events, 3, '日记不参与派生（core-183）');
    assert.deepEqual(o.byAction, { say: 1, see: 1, think: 0, do: 1 });
    assert.equal(o.noAction, 0);
    const iso = (m) => new Date(f.base + m * 60000).toISOString();
    assert.equal(o.firstTs, iso(0)); assert.equal(o.lastTs, iso(3));
    assert.equal(readFileSync(f.file, 'utf8'), before);
    for (const x of seen.disposers) x.d();
    assert.equal(seen.disposed, 37);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('host: empty ledger is ok, missing/corrupt ledger is read-failed, 405, 500, cleanup', () => {
  const f = fixture();
  try {
    const emptyFile = path.join(f.dir, 'none.jsonl');
    const e = J(ask(host({ ledgerFile: emptyFile }).routes[O]));
    assert.equal(e.ok, true); assert.equal(e.overview.events, 0); assert.equal(e.overview.firstTs, null); assert.equal(e.overview.lastTs, null);
    assert.deepEqual(e.overview.byAction, { say: 0, see: 0, think: 0, do: 0 }); assert.equal(e.overview.noAction, 0);
    for (const cfg of [{}, { ledgerFile: '' }, { ledgerFile: 42 }]) {
      const r = J(ask(host(cfg).routes[O])); assert.equal(r.ok, false); assert.equal(r.reason, 'read-failed');
    }
    const bad = path.join(f.dir, 'bad.jsonl'); writeFileSync(bad, '{broken\n');
    const b = J(ask(host({ ledgerFile: bad }).routes[O])); assert.equal(b.ok, false); assert.equal(b.reason, 'read-failed');
    const { routes } = host({ ledgerFile: f.file });
    const p = ask(routes[O], { method: 'POST', url: O });
    assert.equal(p.statusCode, 405); assert.equal(p.headers.allow, 'GET'); assert.equal(p.body, undefined);
    const boom = ask(routes[O], { method: 'GET', get url() { throw new Error('secret'); } });
    assert.equal(boom.statusCode, 500); assert.equal(boom.headers['content-type'], 'application/json; charset=utf-8'); assert.equal(boom.headers['cache-control'], 'no-store');
    assert.equal(boom.body, '{"ok":false,"reason":"server-error"}');
    assert.doesNotThrow(() => apply({}));
    assert.doesNotThrow(() => apply({ webServer: { register() { throw new Error('no'); } }, effect(fn) { fn(); } }));
    const { routes: rs } = host({ ledgerFile: f.file });
    const entry = J(ask(rs['/perch/api/entry'])); assert.equal(entry.ok, true); assert.equal(entry.mode, 'first');
    const day = new Date(f.base).toISOString().slice(0, 10);
    const today = J(ask(rs['/perch/api/today'], { method: 'GET', url: `/perch/api/today?date=${day}&tz=UTC` }));
    assert.equal(today.ok, true); assert.equal(today.items.length, 4);
    const bodies = J(ask(rs['/perch/api/bodies'], { method: 'GET', url: '/perch/api/bodies?ids=ev-s' }));
    assert.equal(bodies.ok, true); assert.equal(bodies.items.length, 1);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('host: total overview search reuses the authorized overview route and returns safe snippets', () => {
  const f = fixture();
  try {
    const route = host({ ledgerFile: f.file, instanceId: 'inst-1' }).routes[O];
    const res = ask(route, { method: 'GET', url: O + '?q=' + encodeURIComponent('一句话') });
    assert.equal(res.statusCode, 200); assert.equal(res.headers['cache-control'], 'no-store');
    const j = J(res); assert.equal(j.ok, true); assert.equal(j.items.length, 1);
    assert.match(j.items[0].excerpt, /一句话/); assert.equal(j.items[0].type, 'utterance');
    assert.equal(Object.hasOwn(j.items[0], 'id'), false, '搜索响应不暴露原始事件 ID');
    assert.deepEqual(J(ask(route, { method: 'GET', url: O + '?q=' + encodeURIComponent('日记') })).items, [], '日记不参与总览检索');
    const bad = J(ask(route, { method: 'GET', url: O + '?q=' + 'a'.repeat(61) })); assert.equal(bad.ok, false); assert.equal(bad.reason, 'bad-request');
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('readOverviewSearch: ACL 先行、排除日记、稳定摘录、最多 20 条和坏查询关闭', () => {
  const owner = { viewer: 'owner', instanceId: 'i1' }, guest = { viewer: 'guest', instanceId: 'i1' };
  const events = [
    { id: 'pub', seq: 1, ts: '2026-12-15T00:00:00Z', type: 'utterance', action: 'say', body: 'needle public', source: { kind: 'her' }, audience: { kind: 'public' }, refs: [], tags: [] },
    { id: 'private', seq: 2, ts: '2026-12-15T01:00:00Z', type: 'utterance', action: 'say', body: 'needle private owner', source: { kind: 'her' }, audience: { kind: 'owner' }, refs: [], tags: [] },
    { id: 'diary', seq: 3, ts: '2026-12-15T02:00:00Z', type: 'utterance', action: 'say', body: 'needle diary', source: { kind: 'her' }, audience: { kind: 'owner' }, refs: [], tags: ['diary'] },
  ];
  const before = JSON.stringify(events);
  assert.deepEqual(readOverviewSearch(events, 'needle', guest).items.map((x) => x.excerpt), ['needle public']);
  assert.deepEqual(readOverviewSearch(events, 'needle', owner).items.map((x) => x.excerpt), ['needle private owner', 'needle public']);
  const many = Array.from({ length: 25 }, (_, i) => ({ id: 'm' + i, ts: `2026-12-${String(i + 1).padStart(2, '0')}T00:00:00Z`, body: 'ABC needle', type: 'utterance', audience: { kind: 'public' }, source: { kind: 'her' }, tags: [] }));
  const page = readOverviewSearch(many, 'ａｂｃ needle', guest);
  assert.equal(page.items.length, 20); assert.equal(page.truncated, true); assert.match(page.items[0].excerpt, /^ABC needle/);
  assert.deepEqual(readOverviewSearch(events, '', owner), { ok: false, items: null, truncated: false });
  assert.equal(readOverviewSearch(events, 'x'.repeat(61), owner).ok, false);
  assert.equal(JSON.stringify(events), before, '不修改账本事件');
});

function loadClient() {
  const code = read('../../plugin/client.js'); let captured = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(code, sandbox);
  return { code, captured, sandbox };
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
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClassBtn = (el, cls) => find(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const MAP_LABELS = ['', '首页', '今天', '记忆图谱', '星图', '', '总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象', '进入星图'];

async function enter(api, render) {
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick();
  el = render({ api });
  byClassBtn(el, 'perch-map-overview').props.onClick();
  return render({ api });
}

test('client: graph entry only overview; ok renders events/actions/range; no forbidden wording', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox); const urls = [];
  const ov = { events: 7, firstTs: '2026-12-01T01:02:03.000Z', lastTs: '2026-12-16T04:05:06.000Z', byAction: { say: 1, see: 2, think: 3, do: 1 }, noAction: 2 };
  sandbox.fetch = async (url) => { urls.push(url); if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' }); if (url === O) return resJ({ ok: true, overview: ov }); return resJ({ ok: false }); };
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick();
  el = render({ api });
  const labels = all(el, (e) => e.type === 'button').map((b) => text(b.props.children));
  assert.deepEqual(labels, MAP_LABELS);
  const mapText = text(el);
  for (const w of ['检索']) assert.ok(!mapText.includes(w), w);
  byClassBtn(el, 'perch-map-overview').props.onClick();
  el = render({ api });
  assert.ok(text(el).includes('正在读…'));
  await tick(); await tick();
  el = render({ api });
  assert.equal(urls.filter((x) => x === O).length, 1);
  const out = text(el);
  const day = (s) => { const d = new Date(s); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
  const summary = find(el, (e) => e.props && e.props.className === 'summary rd-ov-summary');
  assert.ok(summary); assert.equal(text(summary), day(ov.firstTs) + ' 至 ' + day(ov.lastTs) + '，共 7 条事件。');
  for (const [k, label, val] of [['say', '说过', '1'], ['see', '看见', '2'], ['think', '想过', '3'], ['do', '做过', '1']]) {
    const fact = find(el, (e) => e.type === 'div' && e.props['data-action'] === k);
    assert.ok(fact, k); assert.equal(text(fact), label + val);
  }
  for (const s of ['另有 2 条记录未计入四类动作。', '只搜索当前有权查看的记录。', '查找记录']) assert.ok(out.includes(s), s);
  for (const bad of ['未分类', 'say', '（say）', '认识天数', '反思条数', '里程碑', '记忆条数']) assert.ok(!out.includes(bad), bad);
  const input = find(el, (e) => e.type === 'input'); assert.ok(input);
  assert.equal(input.props.type, 'search'); assert.equal(input.props.disabled, undefined); assert.equal(input.props.title, undefined);
  assert.equal(find(el, (e) => e.type === 'textarea'), null);
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
});

test('client: missing action keys default 0 and noAction 0 hides 未分类', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  sandbox.fetch = async (url) => url === O ? resJ({ ok: true, overview: { events: 3, firstTs: 'a0', lastTs: 'a1', byAction: { say: 3 }, noAction: 0 } }) : resJ({ ok: true, mode: 'first' });
  let el = await enter(api, render); await tick(); await tick(); el = render({ api });
  for (const k of ['say', 'see', 'think', 'do']) {
    const fact = find(el, (e) => e.type === 'div' && e.props['data-action'] === k);
    assert.ok(fact, k); const b = find(fact, (e) => e.type === 'b');
    assert.ok(b, k); assert.equal(text(b), k === 'say' ? '3' : '0');
  }
  assert.ok(!text(el).includes('未分类') && !text(el).includes('未计入四类动作'));
});

test('client: empty vs failure distinct; late old response discarded by sequence guard', async () => {
  const { captured, sandbox } = loadClient();
  let r = renderer(captured, sandbox);
  let mode = 'empty';
  sandbox.fetch = async (url) => { if (url === O) return mode === 'empty' ? resJ({ ok: true, overview: { events: 0, firstTs: null, lastTs: null, byAction: { say: 0, see: 0, think: 0, do: 0 }, noAction: 0 } }) : url.includes('x') ? null : resJ({ ok: false, reason: 'read-failed' }); return resJ({ ok: true, mode: 'first' }); };
  let el = await enter(r.api, r.render); await tick(); await tick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('还没有可看的记录')); assert.ok(!text(el).includes('总览读不出来')); assert.ok(!text(el).includes('日期范围'));
  mode = 'fail';
  const { captured: c2, sandbox: s2 } = loadClient(); const r2 = renderer(c2, s2);
  s2.fetch = async (url) => url === O ? resJ({ ok: false, reason: 'read-failed' }) : resJ({ ok: true, mode: 'first' });
  el = await enter(r2.api, r2.render); await tick(); await tick(); el = r2.render({ api: r2.api });
  assert.ok(text(el).includes('总览读不出来，稍后再试')); assert.ok(!text(el).includes('还没有可看的记录'));
  const { captured: c3, sandbox: s3 } = loadClient(); const r3 = renderer(c3, s3);
  const pending = [];
  s3.fetch = (url) => { if (url === O) return new Promise((resolve) => pending.push(resolve)); return Promise.resolve(resJ({ ok: true, mode: 'first' })); };
  el = await enter(r3.api, r3.render);
  assert.equal(pending.length, 1);
  btn(el, '再试一次').props.onClick();
  el = r3.render({ api: r3.api });
  assert.equal(pending.length, 2);
  pending[1](resJ({ ok: true, overview: { events: 2, firstTs: 'NEW-FIRST', lastTs: 'NEW-LAST', byAction: { say: 2, see: 0, think: 0, do: 0 }, noAction: 0 } }));
  await tick(); await tick();
  el = r3.render({ api: r3.api });
  assert.ok(text(el).includes('NEW-FIRST'));
  pending[0](resJ({ ok: true, overview: { events: 99, firstTs: 'OLD-FIRST', lastTs: 'OLD-LAST', byAction: { say: 99, see: 0, think: 0, do: 0 }, noAction: 0 } }));
  await tick(); await tick();
  el = r3.render({ api: r3.api });
  assert.ok(text(el).includes('NEW-FIRST')); assert.ok(!text(el).includes('OLD-FIRST')); assert.ok(!text(el).includes('99'));
});

test('client: overview search submits authorized query, shows results/no-match, and clears safely', async () => {
  const { captured, sandbox } = loadClient(); const r = renderer(captured, sandbox); const urls = [];
  sandbox.fetch = async (url) => {
    urls.push(url);
    if (url === O) return resJ({ ok: true, overview: { events: 3, firstTs: '2026-12-10T01:00:00Z', lastTs: '2026-12-10T04:00:00Z', byAction: { say: 1, see: 1, think: 0, do: 1 }, noAction: 0 } });
    if (url.startsWith(O + '?q=')) return resJ(url.includes(encodeURIComponent('找不到')) ? { ok: true, items: [], truncated: false } : { ok: true, items: [{ ts: '2026-12-10T01:00:00Z', type: 'utterance', action: 'say', excerpt: '找到这条记录' }], truncated: false });
    return resJ({ ok: true, mode: 'first' });
  };
  let el = await enter(r.api, r.render); await tick(); await tick(); el = r.render({ api: r.api });
  const input = () => find(el, (x) => x.type === 'input' && x.props.id === 'rd-query');
  input().props.onChange({ target: { value: '旧事' } }); el = r.render({ api: r.api });
  find(el, (x) => x.type === 'form' && x.props.className.includes('rd-search')).props.onSubmit({ preventDefault() {} });
  el = r.render({ api: r.api }); assert.ok(text(el).includes('正在搜索授权可见的记录'));
  await tick(); await tick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('找到 1 条匹配记录') && text(el).includes('找到这条记录') && text(el).includes('发言'));
  assert.ok(urls.some((u) => u === O + '?q=' + encodeURIComponent('旧事')));
  const clear = btn(el, '清除'); clear.props.onClick(); el = r.render({ api: r.api });
  assert.equal(input().props.value, ''); assert.equal(find(el, (x) => x.props && x.props.className === 'rd-search-results'), null);
  input().props.onChange({ target: { value: '找不到' } }); el = r.render({ api: r.api });
  find(el, (x) => x.type === 'form' && x.props.className.includes('rd-search')).props.onSubmit({ preventDefault() {} });
  await tick(); await tick(); el = r.render({ api: r.api }); assert.ok(text(el).includes('没有找到这条记录。'));
});

test('static: scoped CSS, plain text, no forbidden wording', () => {
  const { code, captured, sandbox } = loadClient(); const { css } = renderer(captured, sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!code.includes(bad), bad);
  for (const bad of ['认识天数', '反思条数', '记忆条数']) assert.ok(!code.includes(bad), bad);
  assert.doesNotMatch(code, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
});
