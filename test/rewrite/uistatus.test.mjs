import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const M = '/perch/api/memory-status';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const resJ = (data) => ({ ok: true, status: 200, async json() { return data; } });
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
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClassBtn = (el, cls) => find(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const MAP_LABELS = ['', '首页', '今天', '记忆图谱', '星图', '', '总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象', '进入星图'];
const u = (url) => new URL('http://x' + url);
const day = (s) => { const d = new Date(s); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; };
const hhmm = (s) => { const d = new Date(s); const p = (n) => (n < 10 ? '0' : '') + n; return p(d.getHours()) + ':' + p(d.getMinutes()); };
const when = (s) => day(s) + ' ' + hhmm(s);
const MS = { ok: true, status: { cold: ['c1', 'c2'], almostSolidified: ['a1'], contradictions: [{ a: 'x1', b: 'x2' }] }, summary: { cold: 2, almostSolidified: 1, contradictions: 1 }, overview: {} };
const BODIES = {
  c1: { id: 'c1', body: '冷一条', ts: '2026-12-15T00:00:00Z', epistemic: 'fact', truncated: false },
  c2: { id: 'c2', body: '冷二条', ts: '2026-12-14T00:00:00Z', epistemic: 'relay', truncated: true },
  a1: { id: 'a1', body: '快固化一条', ts: '2026-12-13T00:00:00Z', epistemic: 'inference', truncated: false },
  x1: { id: 'x1', body: '矛盾甲', ts: '2026-12-16T00:00:00Z', epistemic: 'fact', truncated: false },
  x2: { id: 'x2', body: '矛盾乙', ts: '2026-12-17T00:00:00Z', epistemic: 'fact', truncated: false },
};
const srcOf = (id) => ({ id, ts: '2026-12-15T00:00:00Z', type: 'utterance', action: 'say', source: { kind: 'her', channel: 'qq' } });
function fakeFetch(urls, over = {}) {
  return async (url) => { urls.push(url);
    if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (url === M) return resJ(over.ms || MS);
    if (url.startsWith('/perch/api/bodies?')) {
      const ids = u(url).searchParams.get('ids').split(',');
      if (over.bodiesFail) return resJ({ ok: false, reason: 'read-failed' });
      const map = over.bodies || BODIES;
      return resJ({ ok: true, items: ids.filter((id) => map[id]).map((id) => map[id]), missing: ids.filter((id) => !map[id]) });
    }
    if (url.startsWith('/perch/api/sources?')) {
      const ids = u(url).searchParams.get('ids').split(',');
      if (over.sourcesFail) return resJ({ ok: false });
      return resJ({ ok: true, items: ids.filter((id) => BODIES[id]).map(over.srcOf || srcOf), missing: [] });
    }
    return resJ({ ok: false });
  };
}
async function enterStatus(api, render) {
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api });
  byClassBtn(el, 'perch-map-status').props.onClick(); el = render({ api });
  await tick(); await tick(); await tick(); await tick();
  return render({ api });
}
test('client: graph entry has 记忆状态; status loads once; renders three groups, counts, ts above body, epistemic, truncated, pair columns; back navigation', async () => {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox); const urls = [];
  sandbox.fetch = fakeFetch(urls);
  let el = render({ api }); await tick(); el = render({ api });
  btn(el, '记忆图谱').props.onClick(); el = render({ api });
  const labels = all(el, (e) => e.type === 'button').map((b) => text(b.props.children));
  assert.deepEqual(labels, MAP_LABELS);
  assert.equal(urls.filter((x) => x === M).length, 0);
  byClassBtn(el, 'perch-map-status').props.onClick(); el = render({ api });
  assert.ok(text(el).includes('正在读…'));
  await tick(); await tick(); await tick(); await tick(); el = render({ api });
  assert.equal(urls.filter((x) => x === M).length, 1);
  const bodyUrl = urls.find((x) => x.startsWith('/perch/api/bodies?')); assert.ok(bodyUrl);
  assert.deepEqual(u(bodyUrl).searchParams.get('ids').split(',').sort(), ['a1', 'c1', 'c2', 'x1', 'x2']);
  const out = text(el);
  for (const s of ['记忆状态', '冷（2）', '快固化（1）', '矛盾（1）', '冷一条', '冷二条', '事实', '转述', '仅显示部分原文']) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('快固化一条') && !out.includes('矛盾甲'), '默认只显示冷组');
  assert.ok(out.includes(when('2026-12-15T00:00:00Z')) && out.includes(when('2026-12-14T00:00:00Z')), '日期自然中文');
  assert.ok(out.indexOf(when('2026-12-15T00:00:00Z')) < out.indexOf('冷一条'));
  assert.ok(!out.includes('2026-12-15T00:00:00Z'), '不露原始时间戳');
  btn(el, '快固化（1）').props.onClick(); el = render({ api });
  let tabOut = text(el);
  assert.ok(tabOut.includes('快固化一条') && tabOut.includes(when('2026-12-13T00:00:00Z')) && tabOut.includes('推测') && !tabOut.includes('冷一条'));
  btn(el, '矛盾（1）').props.onClick(); el = render({ api });
  tabOut = text(el);
  assert.ok(tabOut.includes('矛盾甲') && tabOut.includes('矛盾乙'));
  assert.ok(tabOut.includes('矛盾：' + day('2026-12-16T00:00:00Z') + ' 与 ' + day('2026-12-17T00:00:00Z') + ' 的说法'), '矛盾标题可读');
  assert.ok(tabOut.indexOf(day('2026-12-16T00:00:00Z')) < tabOut.indexOf('矛盾甲'));
  const pair = find(el, (e) => e.props && e.props.className === 'perch-rel-pair'); assert.ok(pair);
  assert.ok(text(find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-a')).includes('矛盾甲'));
  assert.ok(text(find(pair, (e) => e.props && e.props.className === 'perch-rel-side perch-rel-b')).includes('矛盾乙'));
  assert.equal(find(el, (e) => e.type === 'input' || e.type === 'textarea'), null);
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
  btn(el, '返回图谱入口').props.onClick(); el = render({ api });
  assert.ok(byClassBtn(el, 'perch-map-overview') && byClassBtn(el, 'perch-map-relations') && byClassBtn(el, 'perch-map-status') && byClassBtn(el, 'perch-map-entities'));
  byClassBtn(el, 'perch-map-status').props.onClick(); el = render({ api });
  btn(el, '返回首页').props.onClick(); el = render({ api });
  assert.ok(btn(el, '记忆图谱'));
});
test('client: empty group hint; all-empty shows three hints and skips bodies; missing id hidden; pair skipped if a side lacks body; bodies failure distinct', async () => {
  let L = loadClient(); let r = renderer(L.captured, L.sandbox); let urls = [];
  const ms1 = { ok: true, status: { cold: ['c1'], almostSolidified: [], contradictions: [] }, summary: {}, overview: {} };
  L.sandbox.fetch = fakeFetch(urls, { ms: ms1 });
  let el = await enterStatus(r.api, r.render); el = r.render({ api: r.api });
  assert.ok(text(el).includes('冷（1）'));
  btn(el, '快固化（0）').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(find(el, (e) => e.props && e.props.className === 'perch-status-group rd-status-group perch-status-almost-solidified')).includes('这一组没有记录'));
  btn(el, '矛盾（0）').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(find(el, (e) => e.props && e.props.className === 'perch-status-group rd-status-group perch-status-contradictions')).includes('这一组没有记录'));
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  const ms2 = { ok: true, status: { cold: [], almostSolidified: [], contradictions: [] }, summary: { cold: 0, almostSolidified: 0, contradictions: 0 }, overview: {} };
  L.sandbox.fetch = fakeFetch(urls, { ms: ms2 });
  el = await enterStatus(r.api, r.render); el = r.render({ api: r.api });
  assert.equal(all(el, (e) => e.type === 'p' && e.props.className === 'perch-note perch-status-empty').length, 1);
  for (const s of ['冷（0）', '快固化（0）', '矛盾（0）']) assert.ok(text(el).includes(s), s);
  for (const label of ['快固化（0）', '矛盾（0）', '冷（0）']) { btn(el, label).props.onClick(); el = r.render({ api: r.api }); assert.ok(text(el).includes('这一组没有记录'), label); }
  assert.ok(!urls.some((x) => x.startsWith('/perch/api/bodies?')));
  assert.ok(!text(el).includes('记忆状态读不出来'));
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  const ms3 = { ok: true, status: { cold: ['c1', 'c-gone'], almostSolidified: ['a1'], contradictions: [{ a: 'x1', b: 'x-gone' }] }, summary: {}, overview: {} };
  L.sandbox.fetch = fakeFetch(urls, { ms: ms3 });
  el = await enterStatus(r.api, r.render); el = r.render({ api: r.api });
  const out3 = text(el);
  assert.ok(out3.includes('冷一条'));
  for (const bad of ['c-gone', 'x-gone', '缺失']) assert.ok(!out3.includes(bad), bad);
  btn(el, '快固化（1）').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('快固化一条'));
  btn(el, '矛盾（1）').props.onClick(); el = r.render({ api: r.api });
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-rel-pair'), null);
  L = loadClient(); r = renderer(L.captured, L.sandbox); urls = [];
  L.sandbox.fetch = fakeFetch(urls, { ms: ms1, bodiesFail: true });
  el = await enterStatus(r.api, r.render); el = r.render({ api: r.api });
  const out4 = text(el);
  assert.ok(out4.includes('冷（1）') && out4.includes('正文没取到，只看得到分组'));
  assert.ok(!out4.includes('冷一条') && !out4.includes('记忆状态读不出来'));
  btn(el, '快固化（0）').props.onClick(); el = r.render({ api: r.api });
  assert.ok(text(el).includes('这一组没有记录'));
});
test('client: 看出处 calls fetchSources([id]) once, expands kind/ts/type/action rows, collapses, cached re-expand; missing fields dash; source failure text', async () => {
  const L = loadClient(); const { api, render } = renderer(L.captured, L.sandbox); const urls = [];
  const ms = { ok: true, status: { cold: ['c1'], almostSolidified: [], contradictions: [] }, summary: {}, overview: {} };
  L.sandbox.fetch = fakeFetch(urls, { ms });
  let el = await enterStatus(api, render); el = render({ api });
  btn(el, '看出处').props.onClick(); el = render({ api });
  assert.equal(urls.filter((x) => x.startsWith('/perch/api/sources?')).length, 1);
  const su = u(urls.find((x) => x.startsWith('/perch/api/sources?')));
  assert.deepEqual(su.searchParams.get('ids').split(','), ['c1']);
  await tick(); await tick(); el = render({ api });
  let out = text(el);
  for (const s of ['出处：来自她 · QQ · ' + day('2026-12-15T00:00:00Z')]) assert.ok(out.includes(s), s);
  assert.ok(!out.includes('kind=') && !out.includes('ts='), '出处可读，不露内部标识');
  btn(el, '看出处').props.onClick(); el = render({ api });
  assert.ok(!text(el).includes('出处：来自她'));
  assert.ok(btn(el, '看出处'));
  btn(el, '看出处').props.onClick(); el = render({ api });
  assert.ok(text(el).includes('出处：来自她'));
  assert.equal(urls.filter((x) => x.startsWith('/perch/api/sources?')).length, 1);
  const L2 = loadClient(); const r2 = renderer(L2.captured, L2.sandbox); const urls2 = [];
  L2.sandbox.fetch = fakeFetch(urls2, { ms, srcOf: (id) => ({ id }) });
  el = await enterStatus(r2.api, r2.render); el = r2.render({ api: r2.api });
  btn(el, '看出处').props.onClick(); await tick(); await tick();
  el = r2.render({ api: r2.api });
  assert.equal(all(el, (e) => e.props && e.props.className === 'rd-source').length, 0, '没有可读来源就不显示出处块');
  assert.ok(text(el).includes('冷一条'));
  const L3 = loadClient(); const r3 = renderer(L3.captured, L3.sandbox); const urls3 = [];
  L3.sandbox.fetch = fakeFetch(urls3, { ms, sourcesFail: true });
  el = await enterStatus(r3.api, r3.render); el = r3.render({ api: r3.api });
  btn(el, '看出处').props.onClick(); await tick(); await tick();
  el = r3.render({ api: r3.api });
  assert.ok(text(el).includes('出处没取到'));
  assert.ok(text(el).includes('冷一条'));
});
test('client: status failure is distinct from empty; thrown error fails; retry discards late old response', async () => {
  const L = loadClient(); const r = renderer(L.captured, L.sandbox); const urls = [];
  L.sandbox.fetch = fakeFetch(urls, { ms: { ok: false, reason: 'read-failed' } });
  let el = await enterStatus(r.api, r.render); el = r.render({ api: r.api });
  let out = text(el);
  assert.ok(out.includes('记忆状态读不出来，稍后再试'));
  assert.ok(!out.includes('这一组没有记录') && !out.includes('冷（'));
  assert.ok(!urls.some((x) => x.startsWith('/perch/api/bodies?')));
  assert.ok(btn(el, '返回图谱入口') && btn(el, '返回首页'));
  const L2 = loadClient(); const r2 = renderer(L2.captured, L2.sandbox);
  L2.sandbox.fetch = async (url) => { if (url.startsWith('/perch/api/entry')) return resJ({ ok: true, mode: 'first' }); throw new Error('boom'); };
  el = await enterStatus(r2.api, r2.render); el = r2.render({ api: r2.api });
  assert.ok(text(el).includes('记忆状态读不出来，稍后再试'));
  const L3 = loadClient(); const r3 = renderer(L3.captured, L3.sandbox); const pending = []; const urls3 = [];
  L3.sandbox.fetch = (url) => {
    urls3.push(url);
    if (url === M) return new Promise((resolve) => pending.push(resolve));
    return Promise.resolve(resJ({ ok: true, mode: 'first' }));
  };
  el = await enterStatus(r3.api, r3.render);
  assert.equal(pending.length, 1);
  btn(el, '再试一次').props.onClick(); el = r3.render({ api: r3.api });
  assert.equal(pending.length, 2);
  pending[1](resJ({ ok: true, status: { cold: [], almostSolidified: [], contradictions: [] } }));
  await tick(); await tick(); await tick(); el = r3.render({ api: r3.api });
  assert.ok(text(el).includes('这一组没有记录')); assert.ok(text(el).includes('冷（0）'));
  pending[0](resJ({ ok: true, status: { cold: ['c1'], almostSolidified: [], contradictions: [] } }));
  await tick(); await tick(); await tick(); el = r3.render({ api: r3.api });
  out = text(el);
  assert.ok(out.includes('冷（0）') && !out.includes('冷（1）') && !out.includes('正文没取到'));
  assert.ok(!urls3.some((x) => x.startsWith('/perch/api/bodies?')));
});
test('static: scoped CSS under .perch-app, plain text, no html sink/links/document.body, no forbidden wording', () => {
  const { code, captured, sandbox } = loadClient(); const { css } = renderer(captured, sandbox);
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', 'innerHTML']) assert.ok(!code.includes(bad), bad);
  for (const bad of ['认识天数', '反思条数', '好感度', '亲密度', '记忆条数']) assert.ok(!code.includes(bad), bad);
  assert.doesNotMatch(code, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel);
  }
  assert.ok(css.includes('.perch-app .perch-status-group{') && css.includes('.perch-app .perch-status-item{'));
});
