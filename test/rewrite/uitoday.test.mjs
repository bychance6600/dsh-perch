import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path'; import vm from 'node:vm';
import { apply } from '../../plugin/index.js';
import { herSpeak, observe } from '../../src/capture.js';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const JSON_TYPE = 'application/json; charset=utf-8';
const T = '/perch/api/today'; const B = '/perch/api/bodies';
const freshRes = () => ({ statusCode: null, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(c) { if (c !== undefined) this.body = String(c); } });
const ask = (route, url, method = 'GET') => { const res = freshRes(); route.handler({ method, url }, res); return res; };
const call = (route, req) => { const res = freshRes(); route.handler(req, res); return res; };
const J = (res) => JSON.parse(res.body);
function host(config) {
  const seen = { routes: [], disposers: [], disposed: 0 };
  const ctx = { webServer: { register(r) { seen.routes.push(r); return () => { seen.disposed += 1; }; } }, effect(fn, label) { const d = fn(); seen.disposers.push({ d, label }); return d; } };
  apply(ctx, config);
  const routes = {}; for (const r of seen.routes) routes[r.path] = r;
  return { seen, routes };
}
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'perch-ui-'));
  const file = path.join(dir, 'events.jsonl'); const now = new Date(); const day = now.toISOString().slice(0, 10);
  const say = herSpeak({ file, body: '今天她说的一句长话', id: 'ev-say', now: () => now });
  const see = observe({ file, from: { kind: 'other', person_id: 'p1' }, body: '今天看见的一件小事', now: () => now });
  const yest = observe({ file, from: { kind: 'world' }, body: '昨天看见的事', now: () => new Date(now.getTime() - 86400000) });
  return { dir, file, day, say, see, yest };
}
test('host: three exact routes, cleanup removes all, entry unchanged', () => {
  const { seen, routes } = host({});
  assert.equal(seen.routes.length, 44);
  for (const p of ['/perch/api/entry', T, B]) { assert.equal(routes[p].kind, 'exact'); assert.notEqual(routes[p].auth, 'anonymous'); assert.equal(typeof routes[p].handler, 'function'); }
  for (const x of seen.disposers) x.d();
  assert.equal(seen.disposed, 44);
  const res = ask(routes['/perch/api/entry'], '/perch/api/entry');
  assert.equal(res.statusCode, 200); const j = J(res);
  assert.equal(j.ok, true); assert.equal(j.mode, 'first'); assert.equal(j.reason, 'no-binding');
});

test('host: today ok range/items/coverage, no ledger writes', () => {
  const f = fixture();
  try {
    const before = readFileSync(f.file, 'utf8');
    const { routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' });
    const res = ask(routes[T], `${T}?date=${f.day}&tz=UTC`);
    assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], JSON_TYPE); assert.equal(res.headers['cache-control'], 'no-store');
    const j = J(res);
    assert.equal(j.ok, true); assert.equal(j.state, 'ready'); assert.equal(j.range.date, f.day); assert.equal(j.range.timeZone, 'UTC');
    assert.equal(j.coverage, 'complete'); assert.deepEqual(j.items.map((x) => x.id), [f.say.id, f.see.id]);
    assert.equal(readFileSync(f.file, 'utf8'), before);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
test('host: bad date, missing/corrupt ledger, bodies read-failed', () => {
  const f = fixture();
  try {
    const { routes } = host({ ledgerFile: f.file });
    for (const q of ['', '?date=2026-13-40', '?date=nope', `?date=${f.day}&tz=Not/AZone`]) {
      const j = J(ask(routes[T], T + q)); assert.equal(j.ok, false); assert.equal(j.reason, 'bad-date');
    }
    for (const cfg of [{}, { ledgerFile: '' }]) {
      const r0 = J(ask(host(cfg).routes[T], T)); assert.equal(r0.ok, false); assert.equal(r0.reason, 'bad-date');
      const r1 = J(ask(host(cfg).routes[T], `${T}?date=${f.day}&tz=UTC`)); assert.equal(r1.ok, false); assert.equal(r1.reason, 'read-failed');
      const r2 = J(ask(host(cfg).routes[B], `${B}?ids=x`)); assert.equal(r2.ok, false); assert.equal(r2.reason, 'read-failed');
    }
    const badPath = path.join(f.dir, 'bad.jsonl'); writeFileSync(badPath, '{broken\n');
    const badT = J(ask(host({ ledgerFile: badPath }).routes[T], `${T}?date=${f.day}&tz=UTC`)); assert.equal(badT.ok, false); assert.equal(badT.reason, 'read-failed');
    const badB = J(ask(host({ ledgerFile: badPath }).routes[B], `${B}?ids=x`)); assert.equal(badB.ok, false); assert.equal(badB.reason, 'read-failed');
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('host: bodies ok/missing/truncate, bad-request, 405, 500, no webServer', () => {
  const f = fixture();
  try {
    const { routes } = host({ ledgerFile: f.file, instanceId: 'inst-1' }); const b = routes[B];
    const res = ask(b, `${B}?ids=${f.say.id},${f.see.id},ev-gone`);
    assert.equal(res.statusCode, 200); assert.equal(res.headers['content-type'], JSON_TYPE); assert.equal(res.headers['cache-control'], 'no-store');
    const j = J(res); assert.equal(j.ok, true); assert.equal(j.items.length, 2); assert.deepEqual(j.missing, ['ev-gone']);
    const byId = {}; for (const x of j.items) byId[x.id] = x;
    assert.equal(byId[f.say.id].epistemic, 'fact'); assert.equal(byId[f.see.id].epistemic, 'relay');
    for (const x of j.items) { assert.equal(typeof x.body, 'string'); assert.equal(typeof x.truncated, 'boolean'); assert.equal(typeof x.ts, 'string'); assert.equal(typeof x.type, 'string'); assert.equal(typeof x.action, 'string'); assert.ok('source' in x); assert.ok(Array.isArray(x.refs)); }
    const tr = J(ask(b, `${B}?ids=${f.say.id}&maxLen=3`));
    assert.equal(tr.ok, true); assert.equal(tr.items[0].truncated, true); assert.equal(tr.items[0].body.length, 3);
    for (const ml of ['0', '-1', 'abc', '1.5', '']) { const r = J(ask(b, `${B}?ids=${f.say.id}&maxLen=${ml}`)); assert.equal(r.ok, false); assert.equal(r.reason, 'bad-request'); }
    const tooMany = J(ask(b, `${B}?ids=${Array.from({ length: 51 }, (_, i) => 'ev-' + i).join(',')}`));
    assert.equal(tooMany.ok, false); assert.equal(tooMany.reason, 'bad-request');
    const empty = J(ask(b, B)); assert.equal(empty.ok, true); assert.deepEqual(empty.items, []); assert.deepEqual(empty.missing, []);
    for (const r of [routes[T], b, routes['/perch/api/entry']]) {
      const p = ask(r, '/x', 'POST'); assert.equal(p.statusCode, 405); assert.equal(p.headers.allow, 'GET'); assert.equal(p.body, undefined);
    }
    for (const r of [routes[T], b]) {
      const boom = call(r, { method: 'GET', get url() { throw new Error('secret'); } });
      assert.equal(boom.statusCode, 500); assert.equal(boom.headers['content-type'], JSON_TYPE); assert.equal(boom.headers['cache-control'], 'no-store');
      assert.equal(boom.body, '{"ok":false,"reason":"server-error"}');
    }
    assert.doesNotThrow(() => apply({}));
    assert.doesNotThrow(() => apply({ webServer: { register() { throw new Error('no'); } }, effect(fn) { fn(); } }));
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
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
const text = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children);
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
const u = (url) => new URL('http://x' + url);
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children).replace('↗', '') === label);
const enterToday = async (api, render) => { let el = render({ api }); await tick(); el = render({ api }); btn(el, '看看今天').props.onClick(); el = render({ api }); await tick(); await tick(); return render({ api }); };

test('client: fetchBodies batches 50 at a time; any bad batch fails', async () => {
  const { captured, sandbox } = loadClient(); const { api } = renderer(captured, sandbox); const urls = [];
  sandbox.fetch = async (url) => { urls.push(url); const ids = u(url).searchParams.get('ids').split(','); return resJ({ ok: true, items: ids.map((id) => ({ id, body: 'b:' + id, truncated: false, epistemic: 'fact' })), missing: [] }); };
  const r = await api.fetchBodies(Array.from({ length: 55 }, (_, i) => 'ev-' + i));
  assert.equal(r.ok, true); assert.equal(urls.length, 2);
  assert.equal(u(urls[0]).searchParams.get('ids').split(',').length, 50); assert.equal(u(urls[1]).searchParams.get('ids').split(',').length, 5);
  assert.equal(Object.keys(r.byId).length, 55);
  sandbox.fetch = async () => null; assert.equal((await api.fetchBodies(['a'])).ok, false);
  let n = 0; sandbox.fetch = async (url) => { n += 1; const ids = u(url).searchParams.get('ids').split(','); return n === 1 ? resJ({ ok: true, items: ids.map((id) => ({ id, body: 'x' })) }) : resJ({ ok: false, reason: 'read-failed' }); };
  assert.equal((await api.fetchBodies(Array.from({ length: 51 }, (_, i) => 'id-' + i))).ok, false);
});

test('client: home enters today page; timeline, epistemic, truncated, partial, missing', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox); const urls = [];
  const todayData = (date) => ({ ok: true, state: 'ready', coverage: 'partial', range: { date, timeZone: 'UTC', start: 's', end: 'e' }, items: [
    { id: 'e1', ts: '2026-12-16T01:00:00.000Z', type: 'utterance', action: 'say', source: {} }, { id: 'e2', ts: '2026-12-16T02:00:00.000Z', type: 'see', action: 'see', source: {} },
    { id: 'e3', ts: '2026-12-16T03:00:00.000Z', type: 'see', action: 'see', source: {} }, { id: 'e-gone', ts: '2026-12-16T04:00:00.000Z', type: 'see', action: 'see', source: {} }, ] });
  const bodies = { e1: { id: 'e1', body: '一句原话', truncated: false, epistemic: 'fact', ts: 't1' }, e2: { id: 'e2', body: '转述的话', truncated: false, epistemic: 'relay', ts: 't2' }, e3: { id: 'e3', body: '推测的话', truncated: true, epistemic: 'inference', ts: 't3' } };
  sandbox.fetch = async (url) => {
    urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url.startsWith(T)) return resJ(todayData(u(url).searchParams.get('date')));
    const ids = u(url).searchParams.get('ids').split(',');
    return resJ({ ok: true, items: ids.filter((id) => bodies[id]).map((id) => bodies[id]), missing: ['e-gone'] });
  };
  const el = await enterToday(api, render);
  const turl = urls.find((x) => x.startsWith(T)); assert.ok(turl && turl.includes('date=') && turl.includes('tz='));
  const out = text(el);
  for (const s of ['事实', '转述', '推测', '一句原话', '转述的话', '推测的话', '仅显示部分原文', '记录不完整，可能遗漏']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('e-gone') && !out.includes('缺失'));
  const bodyEl = find(el, (e) => e.props && e.props.className === 'perch-day-body');
  assert.equal(typeof bodyEl.props.children, 'string'); assert.equal(bodyEl.props.dangerouslySetInnerHTML, undefined);
  assert.ok(btn(el, '返回首页') && btn(el, '前一天') && btn(el, '后一天'));
  assert.ok(urls.some((x) => x.startsWith(B) && x.includes('ids=')));
});

test('client: today states and bodies failure stay distinct', async () => {
  const show = async (data, bodyOk = true) => {
    const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
    sandbox.fetch = async (url) => {
      if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first' });
      if (url.startsWith(T)) return resJ({ ...data, range: { date: u(url).searchParams.get('date'), timeZone: 'UTC' } });
      return resJ(bodyOk ? { ok: true, items: [{ id: 'e1', body: '正文', truncated: false, epistemic: 'fact' }] } : { ok: false });
    };
    return text(await enterToday(api, render));
  };
  assert.ok((await show({ ok: true, state: 'no-visible', coverage: 'complete', items: [] })).includes('今天没有可看的记录'));
  assert.ok((await show({ ok: true, state: 'visible-no-speech', coverage: 'complete', items: [{ id: 'e1', ts: 't' }] })).includes('没开口'));
  const partial = await show({ ok: true, state: 'visible-no-speech', coverage: 'partial', items: [{ id: 'e1', ts: 't' }] });
  assert.ok(!partial.includes('没开口')); assert.ok(partial.includes('记录不完整，可能遗漏'));
  const failed = await show({ ok: false, reason: 'read-failed' });
  assert.ok(failed.includes('没读出来')); assert.ok(!failed.includes('今天没有可看的记录'));
  const bfail = await show({ ok: true, state: 'ready', coverage: 'complete', items: [{ id: 'e1', ts: 't', action: 'say' }] }, false);
  assert.ok(bfail.includes('没读出来')); assert.ok(!bfail.includes('今天没有可看的记录'));
});

test('client: date switch discards late response from old date', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  const dt = new Date(); const p = (n) => (n < 10 ? '0' : '') + n;
  const firstDate = dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate()); let release = null;
  sandbox.fetch = (url) => {
    if (url.startsWith('/perch/api/entry')) return Promise.resolve(resJ({ ok: true, mode: 'first' }));
    if (url.startsWith(T)) {
      const d = u(url).searchParams.get('date');
      if (d === firstDate) { const data = { ok: true, state: 'ready', coverage: 'complete', items: [{ id: 'old', ts: 't0', action: 'say' }], range: { date: d, timeZone: 'UTC' } }; return new Promise((resolve) => { release = () => resolve(resJ(data)); }); }
      return Promise.resolve(resJ({ ok: true, state: 'no-visible', coverage: 'complete', items: [], range: { date: d, timeZone: 'UTC' } }));
    }
    return Promise.resolve(resJ({ ok: true, items: [{ id: 'old', body: 'OLD-BODY', truncated: false, epistemic: 'fact' }] }));
  };
  let el = render({ api }); await tick(); el = render({ api }); btn(el, '看看今天').props.onClick(); el = render({ api }); await tick();
  const next = btn(el, '后一天'); assert.ok(next); next.props.onClick(); el = render({ api }); await tick(); await tick(); el = render({ api });
  assert.ok(text(el).includes('这一天没有可看的记录')); assert.ok(typeof release === 'function');
  release(); await tick(); await tick();
  const after = text(render({ api }));
  assert.ok(!after.includes('OLD-BODY')); assert.ok(after.includes('这一天没有可看的记录'));
});

test('client: 网页看见不标对话；调度记录改人话', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  const items = [
    { id: 'w1', ts: '2026-12-16T01:00:00.000Z', type: 'see', action: 'see', source: { kind: 'world' } },
    { id: 's1', ts: '2026-12-16T02:00:00.000Z', type: 'think', action: 'think', source: { kind: 'system', channel: 'sched' } },
    { id: 's2', ts: '2026-12-16T03:00:00.000Z', type: 'think', action: 'think', source: { kind: 'system' } },
    { id: 's3', ts: '2026-12-16T04:00:00.000Z', type: 'think', action: 'think', source: { kind: 'system' } },
  ];
  const bodies = {
    w1: { id: 'w1', body: '[web_fetch] https://example.test/x\n一页文章', truncated: false, epistemic: 'fact' },
    s1: { id: 's1', body: 'wake-opportunity 2026-12-16#0', truncated: false },
    s2: { id: 's2', body: 'wake-outcome ok', truncated: false },
    s3: { id: 's3', body: 'sched:2026-12-16 2026-12-16T04:00:00.000Z', truncated: false },
  };
  sandbox.fetch = async (url) => {
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first' });
    if (url.startsWith(T)) return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: u(url).searchParams.get('date'), timeZone: 'UTC' }, items });
    const ids = u(url).searchParams.get('ids').split(',');
    return resJ({ ok: true, items: ids.filter((id) => bodies[id]).map((id) => bodies[id]), missing: [] });
  };
  const out = text(await enterToday(api, render));
  assert.ok(out.includes('看见') && out.includes('网页'));
  assert.ok(!out.includes('对话'), '网页看见不标对话');
  for (const s of ['给了她一次自己开口的时间', '这次自己的时间顺利结束', '排好了这一天的安排']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('wake-opportunity') && !out.includes('wake-outcome') && !out.includes('sched:'), '调度不露技术字符串');
});

test('client: 普通对话以协议/英文冒号开头不被当成系统记录改写', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  const items = [
    { id: 'c1', ts: '2026-12-16T01:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'owner', channel: 'qq' } },
    { id: 'c2', ts: '2026-12-16T02:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her' } },
    { id: 'c3', ts: '2026-12-16T03:00:00.000Z', type: 'see', action: 'see', source: { kind: 'world', channel: 'web' } },
  ];
  const raw = { c1: 'https://example.test/article', c2: 'note: 记得带伞；sleep: 明天再补', c3: 'sleep: 只是正文开头的英文' };
  const bodies = Object.fromEntries(Object.keys(raw).map((id) => [id, { id, body: raw[id], truncated: false, epistemic: 'fact' }]));
  sandbox.fetch = async (url) => {
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first' });
    if (url.startsWith(T)) return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: u(url).searchParams.get('date'), timeZone: 'UTC' }, items });
    const ids = u(url).searchParams.get('ids').split(',');
    return resJ({ ok: true, items: ids.filter((id) => bodies[id]).map((id) => bodies[id]), missing: [] });
  };
  const out = text(await enterToday(api, render));
  for (const id of Object.keys(raw)) assert.ok(out.includes(raw[id]), '普通正文原样：' + id);
  assert.ok(!out.includes('系统做了一件事'), '普通对话不落系统兜底');
  assert.ok(!out.includes('排好了这一天的安排') && !out.includes('去休息了'), '普通对话不按旧账前缀改写');
});

// V18：合成账本上的别名索引记录（只造数据，不读真实账本）
async function showToday(items, bodies) {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  sandbox.fetch = async (url) => {
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first' });
    if (url.startsWith(T)) return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: u(url).searchParams.get('date'), timeZone: 'UTC' }, items });
    const ids = u(url).searchParams.get('ids').split(',');
    return resJ({ ok: true, items: ids.filter((id) => bodies[id]).map((id) => bodies[id]), missing: [] });
  };
  const el = await enterToday(api, render);
  return { el, out: text(el), logs: find(el, (e) => e.props && e.props.className === 'rd-logs').props.children.map(text) };
}
const aliasEv = (id, type, body, source, extra = {}) => ({ item: { id, ts: '2026-12-20T01:00:00.000Z', type, action: 'do', source: source || { kind: 'system', person_id: null } }, body: { id, type, action: 'do', body, truncated: false, epistemic: 'fact', source: source || { kind: 'system', person_id: null }, refs: [], ...extra } });

test('V18：今天页系统记录里的别名 JSON 转人话，保留可对照的名字与人物 ID', async () => {
  const owner = { kind: 'owner', person_id: null };
  const rows = [
    aliasEv('a1', 'entity-alias-confirmed', JSON.stringify({ alias: '阿林', canonical: 'person-7f3a9c' }), owner),
    aliasEv('a2', 'entity-alias-confirmed', JSON.stringify({ alias: '  小周  ', canonical: '周老师' }), { kind: 'system', person_id: null }),
    aliasEv('a3', 'entity-alias-rejected', JSON.stringify({ alias: '老周' }), owner),
    aliasEv('a4', 'entity-alias-proposed', JSON.stringify({ alias: '阿林', canonical: 'person-7f3a9c' }), { kind: 'system', person_id: null }),
  ];
  // a2 的正文响应不带 type/source（旧接口形状）→ 回落到今天清单上的条目字段
  delete rows[1].body.type; delete rows[1].body.source;
  const bodies = Object.fromEntries(rows.map((r) => [r.body.id, r.body]));
  const { out, logs } = await showToday(rows.map((r) => r.item), bodies);
  assert.equal(logs.length, 4);
  assert.ok(logs[0].includes('事实系统记录把「阿林」记成了「person-7f3a9c」的别名'), logs[0]);
  assert.ok(logs[1].includes('把「小周」记成了「周老师」的别名'), logs[1]);
  assert.ok(logs[2].includes('没有采用「老周」这个别名'), logs[2]);
  assert.ok(logs[3].includes('有人提议把「阿林」当作「person-7f3a9c」的别名'), logs[3]);
  assert.ok(logs.every((s) => s.includes('系统记录') && !s.includes('对话')), '别名索引记录不标成对话');
  for (const bad of ['{"', '}', '"alias"', '"canonical"', 'canonical', 'alias', 'entity-alias']) assert.ok(!out.includes(bad), '不露 JSON 键/协议名：' + bad);
  assert.ok(out.includes('person-7f3a9c'), '人物 ID 留在可读句子里，仍可追溯');
});

test('V18：普通对话的 JSON 原样保留，不当作系统记录转写', async () => {
  const rawHer = '{"alias":"阿林","canonical":"person-1"}';
  const rawOwner = '{"note":"这是你发的一段 JSON"}';
  const items = [
    { id: 'c1', ts: '2026-12-20T01:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her', person_id: null } },
    { id: 'c2', ts: '2026-12-20T02:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'owner', channel: 'qq' } },
  ];
  const bodies = {
    c1: { id: 'c1', type: 'utterance', body: rawHer, truncated: false, epistemic: 'fact', source: { kind: 'her', person_id: null } },
    c2: { id: 'c2', type: 'utterance', body: rawOwner, truncated: false, epistemic: 'fact', source: { kind: 'owner', channel: 'qq' } },
  };
  const { out, logs } = await showToday(items, bodies);
  assert.ok(logs[0].includes(rawHer) && logs[1].includes(rawOwner), '她的原话、你的原话都原样');
  assert.ok(out.includes('对话 · 她') && out.includes('对话 · 你'));
  assert.ok(!out.includes('系统记录') && !out.includes('的别名') && !out.includes('系统做了一件事'));
});

test('V18：系统记录的其他 JSON 与坏别名载荷不裸露，退回可读兜底', async () => {
  const sys = { kind: 'system', person_id: null };
  const rows = [
    aliasEv('d1', 'derived', JSON.stringify({ kind: 'belief', payload: { alias: '阿林', canonical: 'p-secret-9' }, extractor_version: 1 }), sys),
    aliasEv('d2', 'entity-alias-confirmed', '{"alias":"阿林"', sys, { truncated: true }),
    aliasEv('d3', 'entity-alias-confirmed', JSON.stringify({ alias: 42, canonical: 'p-secret-1' }), { kind: 'owner', person_id: null }),
    aliasEv('d4', 'entity-alias-rejected', JSON.stringify({ alias: '   ' }), { kind: 'owner', person_id: null }),
    aliasEv('d5', 'think', 'wake-outcome ok', sys),
    aliasEv('d6', 'derived', '{"kind":"belief","payload":{"alias":"阿林"', sys, { truncated: true }),
  ];
  const bodies = Object.fromEntries(rows.map((r) => [r.body.id, r.body]));
  const { out, logs } = await showToday(rows.map((r) => r.item), bodies);
  assert.equal(logs.length, 6);
  assert.ok(logs[0].includes('系统做了一件事'), '未知系统 JSON 走通用人话');
  assert.ok(logs[1].includes('确认过一条别名记录'), '截断/坏 JSON 的确认记录不露原文');
  assert.ok(logs[2].includes('确认过一条别名记录'), '字段类型不对的载荷不露原文');
  assert.ok(logs[3].includes('没有采用一个别名'));
  assert.ok(logs[4].includes('这次自己的时间顺利结束'), '既有系统转写不受影响');
  assert.ok(logs[5].includes('系统做了一件事') && logs[5].includes('仅显示部分原文'), '截断的非别名系统 JSON 残片也不裸奔');
  for (const bad of ['{', '}', 'extractor_version', 'payload', '"kind"', 'p-secret', 'belief', '42']) assert.ok(!out.includes(bad), '不露内部载荷：' + bad);
});

test('NOTES 加固：合法 JSON 标量的系统记录也兜底；proposed 缺字段走兜底；普通对话的 JSON 标量仍原样', async () => {
  const sys = { kind: 'system', person_id: null };
  const rows = [
    aliasEv('s1', 'derived', '42', sys),
    aliasEv('s2', 'derived', 'true', sys),
    aliasEv('s3', 'derived', '"text"', sys),
    aliasEv('s4', 'derived', 'null', sys),
    aliasEv('s5', 'entity-alias-proposed', JSON.stringify({ alias: '   ' }), sys),
    aliasEv('s6', 'utterance', '42', { kind: 'her', person_id: null }),
  ];
  const bodies = Object.fromEntries(rows.map((r) => [r.body.id, r.body]));
  const { out, logs } = await showToday(rows.map((r) => r.item), bodies);
  for (const i of [0, 1, 2, 3]) assert.ok(logs[i].includes('系统做了一件事'), '合法 JSON 标量不裸露 #' + i + ': ' + logs[i]);
  assert.ok(logs[4].includes('收到一个别名提议'), 'proposed 缺字段走兜底：' + logs[4]);
  assert.ok(logs[5].includes('42'), '普通对话原样保留');
  for (const bad of ['"text"', 'true', 'null']) assert.ok(!logs.slice(0, 4).some((s) => s.includes(bad)), '不露标量 JSON：' + bad);
});

test('static: no html sink/links, CSS stays under .perch-app', () => {
  const { code, captured, sandbox } = loadClient(); const { css } = renderer(captured, sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!code.includes(bad), bad);
  assert.doesNotMatch(code, /}[.]perch-/);
  assert.ok(css.includes('.perch-app .perch-day-item{'));
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
});
