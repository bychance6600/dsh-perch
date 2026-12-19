import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const defer = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClass = (el, c) => all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const REC0 = { index: 0, at: '2026-12-16T08:00:00.000Z', filters: { keyword: '你好' }, resultCount: 2 };
const REC1 = { index: 1, at: '2026-12-15T08:00:00.000Z', filters: { from: '2026-12-01', person: '小周' }, resultCount: 5 };
const REC2 = { index: 2, at: '2026-12-14T08:00:00.000Z', filters: {}, resultCount: 0 };

function mkServer(o = {}) {
  const s = { audit: (o.audit || []).map((r) => ({ ...r })), over: o.over || {}, calls: [], lateSet: 0 };
  s.fetchImpl = async (url, opt) => {
    const u = new URL('http://x' + url), p = u.pathname;
    const c = { url: String(url), path: p, method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined, headers: (opt && opt.headers) || {} };
    s.calls.push(c);
    if (s.over[p]) return s.over[p](c, s, u);
    if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/settings') return J({ ok: true, schema: { groups: [{ id: 'data', label: '数据', fields: [] }] }, settings: {}, hasAccessToken: false });
    if (p === '/perch/api/catalog') return J({ ok: true, people: [], aliases: { '小周': '小周', '小满': '小满' }, impressions: [], self: { statements: [], boundaries: [], milestones: [] } });
    if (p === '/perch/api/owner-dm') return J({ ok: true, items: [], count: 0, cursor: null });
    if (p === '/perch/api/owner-dm/audit') {
      if (c.method === 'DELETE') {
        const b = c.body || {}; let removed = 0;
        if (b.all === true) { removed = s.audit.length; s.audit = []; }
        else if (Array.isArray(b.indexes)) { const before = s.audit.length; s.audit = s.audit.filter((r) => !b.indexes.includes(r.index)); removed = before - s.audit.length; }
        return J({ ok: true, removed, kept: s.audit.length });
      }
      return J({ ok: true, records: s.audit.slice(), total: s.audit.length });
    }
    return J({ ok: false, reason: 'x' }, 404);
  };
  return s;
}
function boot(s) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = s.fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { if (st.dead) s.lateSet += 1; st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; },
    useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type);
      let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0, dead: false }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); st.dead = true; states.delete(t); } return out; };
  const settle = async (n = 12) => { for (let i = 0; i < n; i += 1) await tick(); };
  const enterDm = async () => { let el = render(); btn(el, '设置').props.onClick(); el = render(); await settle(); el = render(); btn(el, '主动查阅私聊').props.onClick(); el = render(); return el; };
  return { render, settle, enterDm, api, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：禁词/无 innerHTML/localStorage/根限定/600px/dm 分支/无自报输入/无 cookie token', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'localStorage', '未读', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.doesNotMatch(client, /}[.]perch-/);
  const B = boot(mkServer()), css = B.css();
  assert.ok(css.includes('.perch-app .perch-dm-item,') && css.includes('.perch-app .perch-dm-body{') && /@media \(max-width:600px\)\{[^}]*perch-dm-field/.test(css));
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  for (const x of ["page === 'dm'", "setPage('dm')", "h(DmView", "perch-btn perch-dm-query", "记录保留 90 天", "'查看记录'", "'下一页'", "'删除全部'", "'确认删除全部'"]) assert.ok(client.includes(x), x);
  for (const k of ['fetchOwnerDm', 'fetchOwnerDmAudit', 'deleteOwnerDmAudit']) assert.equal(typeof B.api[k], 'function', k);
  assert.ok(!client.includes("setPage('dm')") || client.includes('page === \'dm\''), 'dm 分支与入口成对');
  const body = client.slice(client.indexOf('function DmView'), client.indexOf('function PerchApp')).toLowerCase();
  for (const w of ['purpose', 'expiresat', 'scopes', 'viewer', 'instanceid', "name: 'owner'", 'cookie', 'token']) assert.ok(!body.includes(w), w);
});

test('查询/翻页：筛选参数/无 cursor 写审计/下一页带 cursor 追加/新查询清空/空态/失败', async () => {
  const p1 = { id: 'ev-secret-1', ts: '2026-12-16T10:00:00.000Z', personRef: '小周', body: '第一页\n原样', source: { kind: 'chat' }, refs: ['ev-r1'] };
  const p2 = { id: 'ev-secret-2', ts: '2026-12-15T10:00:00.000Z', personRef: '小满', body: '第二页正文' };
  const s = mkServer({ audit: [REC0], over: { '/perch/api/owner-dm': (c, st, u) => {
    if (u.searchParams.get('cursor') === 'cur-1') return J({ ok: true, items: [p2], count: 3, cursor: null });
    if (u.searchParams.get('keyword') === '别的') return J({ ok: true, items: [{ ...p1, id: 'ev-secret-3', body: '新结果' }], count: 1, cursor: null });
    return J({ ok: true, items: [p1], count: 3, cursor: 'cur-1' });
  } } });
  const B = boot(s); let el = await B.enterDm(); await B.settle(); el = B.render();
  const gets = () => s.calls.filter((c) => c.path === '/perch/api/owner-dm').map((c) => c.url), ag = () => s.calls.filter((c) => c.path === '/perch/api/owner-dm/audit' && c.method === 'GET').length;
  assert.equal(gets().length, 0, '进页面不自动查询（不写审计）');
  let t = text(el);
  assert.ok(t.includes('查看记录') && t.includes('记录保留 90 天') && t.includes('关键词：你好') && t.includes('结果 2 条'));
  assert.equal(all(el, (e) => e.type === 'input').length, 4);
  for (const k of ['from', 'to', 'person', 'keyword']) assert.ok(find(el, (e) => e.type === 'input' && e.props.name === k), k);
  for (const k of ['purpose', 'expiresAt', 'scope', 'scopes', 'viewer', 'instanceId', 'owner']) assert.equal(find(el, (e) => e.type === 'input' && e.props.name === k), null, k);
  find(el, (e) => e.type === 'input' && e.props.name === 'from').props.onChange({ target: { value: '2026-12-01' } }); el = B.render();
  find(el, (e) => e.type === 'input' && e.props.name === 'keyword').props.onChange({ target: { value: ' 你好 世界 ' } }); el = B.render();
  btn(el, '查看').props.onClick(); el = B.render(); assert.ok(text(el).includes('正在读…'));
  await B.settle(); el = B.render(); t = text(el);
  assert.equal(gets()[0], '/perch/api/owner-dm?from=2026-12-01&keyword=' + encodeURIComponent('你好 世界'));
  assert.ok(!gets()[0].includes('cursor') && !gets()[0].includes('limit'));
  assert.ok(t.includes('第一页\n原样') && t.includes('小周') && !t.includes('ev-secret-1') && !t.includes('ev-r1'), '正文原样且不显示 id');
  assert.ok(t.includes('共 3 条，已加载 1 条'));
  const a1 = ag(); assert.equal(a1, 2, '进入页面 + 查询成功各 GET 一次 audit');
  btn(el, '下一页').props.onClick(); el = B.render(); await B.settle(); el = B.render(); t = text(el);
  assert.equal(gets()[1], '/perch/api/owner-dm?from=2026-12-01&keyword=' + encodeURIComponent('你好 世界') + '&cursor=cur-1');
  assert.ok(t.includes('第一页\n原样') && t.includes('第二页正文') && t.includes('已加载 2 条'));
  assert.equal(btn(el, '下一页'), null, 'cursor null 隐藏下一页');
  assert.equal(ag(), a1, '翻页不重复 GET audit（不重复记）');
  find(el, (e) => e.type === 'input' && e.props.name === 'keyword').props.onChange({ target: { value: '别的' } }); el = B.render();
  btn(el, '查看').props.onClick(); el = B.render();
  assert.ok(text(el).includes('正在读…') && !text(el).includes('第一页'), '新查询清空旧结果');
  await B.settle(); el = B.render(); t = text(el);
  assert.ok(t.includes('新结果') && !t.includes('第一页') && !t.includes('第二页') && t.includes('共 1 条，已加载 1 条'));
  assert.equal(btn(el, '下一页'), null); assert.equal(ag(), a1 + 1);
  const B2 = boot(mkServer({ over: { '/perch/api/owner-dm': () => J({ ok: true, items: [], count: 0, cursor: null }) } }));
  let e2 = await B2.enterDm(); await B2.settle(); e2 = B2.render(); btn(e2, '查看').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  assert.ok(text(e2).includes('没找到符合条件的记录') && !text(e2).includes('没读出来') && btn(e2, '下一页') === null);
  const B3 = boot(mkServer({ over: { '/perch/api/owner-dm': () => J({ ok: false, reason: 'audit-failed' }, 500) } }));
  let e3 = await B3.enterDm(); await B3.settle(); e3 = B3.render(); btn(e3, '查看').props.onClick(); e3 = B3.render(); await B3.settle(); e3 = B3.render();
  assert.ok(text(e3).includes('没读出来，稍后再试') && !text(e3).includes('audit-failed'));
});

test('撤权与迟到：seq 丢弃过期响应；401/403 清空 items/audit + 通用无权文案；卸载后不再 setState', async () => {
  const d1 = defer(), d2 = defer();
  const s = mkServer({ audit: [REC0], over: { '/perch/api/owner-dm': (c, st, u) => {
    const q = u.searchParams;
    if (q.get('keyword') === 'a') return d1.p;
    if (q.get('keyword') === 'b') return d2.p;
    return J({ ok: true, items: [{ id: 'ev-x', ts: '2026-12-16T10:00:00.000Z', personRef: 'p', body: '正文块' }], count: 1, cursor: 'c' });
  } } });
  const B = boot(s), kw = (el) => find(el, (e) => e.type === 'input' && e.props.name === 'keyword');
  let el = await B.enterDm(); await B.settle(); el = B.render();
  kw(el).props.onChange({ target: { value: 'a' } }); el = B.render(); btn(el, '查看').props.onClick(); el = B.render();
  kw(el).props.onChange({ target: { value: 'b' } }); el = B.render(); btn(el, '查看').props.onClick(); el = B.render();
  d2.resolve(J({ ok: true, items: [{ id: 'ev-y', ts: '2026-12-16T11:00:00.000Z', personRef: 'p2', body: '后发先至' }], count: 1, cursor: null })); await B.settle(); el = B.render();
  assert.ok(text(el).includes('后发先至'));
  d1.resolve(J({ ok: true, items: [{ id: 'ev-z', ts: '2026-12-16T09:00:00.000Z', personRef: 'p3', body: '迟到旧响应' }], count: 9, cursor: 'old' })); await B.settle(); el = B.render();
  assert.ok(text(el).includes('后发先至') && !text(el).includes('迟到旧响应') && !text(el).includes('已加载 2 条') && btn(el, '下一页') === null, '过期响应丢弃');
  s.over['/perch/api/owner-dm'] = () => J({ ok: false, reason: 'unauthenticated' }, 401);
  btn(el, '查看').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let t = text(el);
  assert.ok(t.includes('现在不能看这些') && !t.includes('后发先至') && !t.includes('结果 1 条') && !t.includes('关键词：你好') && !t.includes('unauthenticated'), '401 清空 items/audit 且不显示内部原因');
  const s4 = mkServer({ audit: [REC0], over: { '/perch/api/owner-dm/audit': () => J({ ok: false, reason: 'forbidden' }, 403) } });
  const B4 = boot(s4); let e4 = await B4.enterDm(); await B4.settle(); e4 = B4.render();
  assert.ok(text(e4).includes('现在不能看这些') && !text(e4).includes('forbidden'), '403 通用无权');
  assert.ok(all(e4, (e) => e.type === 'input').length === 0 && byClass(e4, 'lt-gate').length === 1, '无权态显示门禁，不渲染筛选与记录');
  const s4b = mkServer({ audit: [REC0], over: { '/perch/api/owner-dm': () => J({ ok: false, reason: 'forbidden' }, 403) } });
  const B4b = boot(s4b); let e4b = await B4b.enterDm(); await B4b.settle(); e4b = B4b.render();
  btn(e4b, '查看').props.onClick(); e4b = B4b.render(); await B4b.settle(); e4b = B4b.render();
  assert.ok(text(e4b).includes('现在不能看这些') && !text(e4b).includes('forbidden') && !text(e4b).includes('结果 2 条'), '查询 403 清空结果与记录');
  const da = defer(), s5 = mkServer({ over: { '/perch/api/owner-dm/audit': () => da.p } });
  const B5 = boot(s5); let e5 = await B5.enterDm(); e5 = B5.render();
  find(find(e5, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('便利贴')).props.onClick(); e5 = B5.render();
  da.resolve(J({ ok: true, records: [REC1], total: 1 })); await B5.settle(); e5 = B5.render();
  assert.equal(s5.lateSet, 0, '卸载后迟到 audit 不 setState');
  const dq = defer(), s6 = mkServer({ over: { '/perch/api/owner-dm': () => dq.p } });
  const B6 = boot(s6); let e6 = await B6.enterDm(); await B6.settle(); e6 = B6.render();
  kw(e6).props.onChange({ target: { value: 'k' } }); e6 = B6.render(); btn(e6, '查看').props.onClick(); e6 = B6.render();
  find(find(e6, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('便利贴')).props.onClick(); e6 = B6.render();
  dq.resolve(J({ ok: true, items: [{ id: 'ev-late', ts: '2026-12-16T10:00:00.000Z', personRef: 'p', body: '迟到' }], count: 1, cursor: null })); await B6.settle(); e6 = B6.render();
  assert.equal(s6.lateSet, 0, '卸载后迟到查询不 setState');
});

test('查看记录：只显示时间/筛选/条数（不含正文）；单删/全部二次确认/失败通用文案；audit 失败通用', async () => {
  const s = mkServer({ audit: [REC0, REC1, REC2], over: { '/perch/api/owner-dm': () => J({ ok: true, items: [{ id: 'ev-p', ts: '2026-12-16T10:00:00.000Z', personRef: 'p', body: '私聊正文不该进记录' }], count: 1, cursor: null }) } });
  const B = boot(s); let el = await B.enterDm(); await B.settle(); el = B.render();
  btn(el, '查看').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let t = text(el);
  assert.ok(t.includes('私聊正文不该进记录') && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t) && t.includes('关键词：你好') && t.includes('从：2026-12-01') && t.includes('人物：小周') && t.includes('未筛选'));
  const auditItems = () => all(el, (e) => e.type === 'li' && e.props.className === 'perch-dm-audit-item');
  assert.equal(auditItems().length, 3);
  assert.ok(auditItems().every((li) => !text(li).includes('私聊正文不该进记录')), '查看记录不含正文');
  const delBtns = () => all(el, (e) => e.type === 'button' && text(e.props.children) === '删除');
  assert.equal(delBtns().length, 3);
  delBtns()[0].props.onClick(); el = B.render(); await B.settle(); el = B.render(); t = text(el);
  const dc1 = s.calls.find((c) => c.path === '/perch/api/owner-dm/audit' && c.method === 'DELETE');
  assert.deepEqual(dc1.body, { indexes: [0] }); assert.equal(dc1.headers['Content-Type'], 'application/json');
  assert.ok(t.includes('结果 5 条') && !t.includes('结果 2 条'), '删除后刷新查看记录');
  btn(el, '删除全部').props.onClick(); el = B.render();
  assert.equal(s.calls.filter((c) => c.method === 'DELETE').length, 1, '第一次点仅进入确认');
  assert.ok(text(el).includes('确认删除全部'));
  btn(el, '确认删除全部').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const dc2 = s.calls.filter((c) => c.method === 'DELETE');
  assert.equal(dc2.length, 2); assert.deepEqual(dc2[1].body, { all: true });
  assert.ok(text(el).includes('还没有查看记录') && btn(el, '删除全部') === null);
  const s2 = mkServer({ audit: [REC0], over: { '/perch/api/owner-dm/audit': (c) => c.method === 'DELETE' ? J({ ok: false, reason: 'io' }, 500) : J({ ok: true, records: [REC0], total: 1 }) } });
  const B2 = boot(s2); let e2 = await B2.enterDm(); await B2.settle(); e2 = B2.render();
  btn(e2, '删除').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  assert.ok(text(e2).includes('没读出来，稍后再试') && !text(e2).includes('io') && text(e2).includes('结果 2 条'), '删除失败通用文案且保留记录');
  const B3 = boot(mkServer({ over: { '/perch/api/owner-dm/audit': () => J({ ok: false, reason: 'io' }, 500) } }));
  let e3 = await B3.enterDm(); await B3.settle(); e3 = B3.render();
  assert.ok(text(e3).includes('没读出来，稍后再试') && !text(e3).includes('io'));
});
