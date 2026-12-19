import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const defer = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children).replace('↗', '') === label);
const byClassBtn = (el, cls) => find(el, (e) => e.type === 'button' && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const DENY = '现在不能看这些', BODY = { e1: '秘密正文', e2: '新正文', 'e-old': '迟到正文' };
const ABOUT = { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32' }, links: { repo: 'https://a.test/r', githubIssue: 'https://a.test/i' } };
const BASE = {
  '/perch/api/entry': { ok: true, mode: 'first', reason: 'no-binding' },
  '/perch/api/today': { ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-16' }, items: [{ id: 'e1', ts: 't1' }] },
  '/perch/api/overview': { ok: true, overview: { events: 3, byAction: { say: 3 }, noAction: 0, firstTs: 'a', lastTs: 'b' } },
  '/perch/api/revisions': { ok: true, revisions: [{ id: 'e1', refs: [] }] },
  '/perch/api/memory-status': { ok: true, status: { cold: ['e1'], almostSolidified: [], contradictions: [] } },
  '/perch/api/sources': { ok: true, items: [{ id: 'src-1', ts: 't', type: 'utterance', action: 'say', source: { kind: 'chat' } }], missing: [] },
  '/perch/api/catalog': { ok: true, people: [{ personId: 'p1', lastTs: 't' }], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } },
  '/perch/api/catalog-ref': { ok: true, kind: 'person', id: 'p1', entry: { personId: 'p1' } },
  '/perch/api/graph': { ok: true, nodes: [{ id: 'e1', kind: 'memory', ts: '2026-12-16T01:00:00.000Z', type: 'utterance' }], edges: [], stats: { totalNodes: 1, totalEdges: 0, byKind: { memory: 1 }, byEdgeKind: {} }, range: { date: '2026-12-16' }, truncated: false },
  '/perch/api/owner-notes': { ok: true, notes: [{ id: 'e1', ts: '2026-12-16T01:00:00.000Z', refs: ['src-1'] }], read: [] },
  '/perch/api/owner-notes/read': { ok: true, read: ['e1'] },
  '/perch/api/settings': { ok: true, schema: { groups: [{ id: 'other', label: '其它', fields: [] }] }, settings: {}, hasAccessToken: false },
  '/perch/api/about': { ok: true, info: ABOUT },
  '/perch/api/diagnostic-preview': { ok: true, preview: { fields: [], excluded: [], redactedLogs: [], sizeBytes: 1 } },
  '/perch/api/login/status': { ok: true, bilibili: {}, douyin: {} },
  '/perch/api/qq-status': { ok: true, status: {} },
  '/perch/api/assets-status': { ok: true, items: [] },
  '/perch/api/stickers': { ok: true, items: [], rules: {} },
  '/perch/api/health': { ok: true, items: [], checkedAt: 't' },
};
function mk(over = {}) {
  const s = { over, calls: [] };
  s.fetchImpl = async (url, opt) => {
    const u = new URL('http://x' + url), p = u.pathname;
    s.calls.push({ path: p, url: String(url), method: opt && opt.method ? opt.method : 'GET' });
    if (s.over[p]) return s.over[p]({ path: p, url: String(url) }, s, u);
    if (p === '/perch/api/bodies') {
      const ids = (u.searchParams.get('ids') || '').split(',').filter(Boolean);
      return J({ ok: true, items: ids.map((id) => ({ id, body: BODY[id] || '正文', epistemic: 'fact', ts: 't' })), missing: [] });
    }
    return BASE[p] ? J(BASE[p]) : J({ ok: false, reason: 'x' }, 404);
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
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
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
      let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); st.dead = true; states.delete(t); } return out; };
  const settle = async (n = 10) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, api, css: () => els.map((e) => e.textContent).join('') };
}
async function enter(B, path) {
  let el = B.render();
  for (const label of path) {
    // 图谱入口行是带副标题的复合按钮，按保留的 perch-map-* hook class 点击；其余仍按文案点击。
    (btn(el, label) || byClassBtn(el, label)).props.onClick(); el = B.render();
    if (label === '设置') { await B.settle(); el = B.render(); }
  }
  await B.settle(); return B.render();
}
const VIEWS = [
  ['Today', ['看看今天'], '秘密正文', '/perch/api/today'],
  ['Overview', ['记忆图谱', 'perch-map-overview'], '共 3 条事件', '/perch/api/overview'],
  ['Relations', ['记忆图谱', 'perch-map-relations'], '原先 → 后来', '/perch/api/revisions'],
  ['Status', ['记忆图谱', 'perch-map-status'], '快固化', '/perch/api/memory-status'],
  ['Entities', ['记忆图谱', 'perch-map-entities'], '人物', '/perch/api/catalog'],
  ['Graph', ['记忆图谱', 'perch-map-graph'], '总边', '/perch/api/graph'],
  ['Notes', ['便利贴'], '秘密正文', '/perch/api/owner-notes'],
];
test('静态：deniedOf/无权文案/禁词零/无 localStorage/无 innerHTML/CSS 根限定/各视图含 deniedOf', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'localStorage', 'sessionStorage', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.ok(client.includes('function deniedOf(r)') && client.includes('r.reason === \'unauthenticated\'') && client.includes('r.reason === \'forbidden\'') && client.includes('r.denied === true') && client.includes("'现在不能看这些'"));
  assert.doesNotMatch(client, /}[.]perch-/);
  const flat = boot(mk()).css().replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  for (const name of ['TodayView', 'OverviewView', 'RelationsView', 'MemoryStatusView', 'EntitiesView', 'GraphView', 'NotesView', 'SettingsView', 'AboutView']) {
    const i = client.indexOf('function ' + name + '('); assert.ok(i >= 0, name);
    const end = client.indexOf('\n    function ', i + 10);
    assert.ok(client.slice(i, end < 0 ? client.length : end).includes('deniedOf'), name);
  }
});
test('所有读视图：成功基线可读；初始 401/403 → 无权文案、无旧数据、无内部原因', async () => {
  for (const [name, path, marker, apiPath] of VIEWS) {
    let el = await enter(boot(mk()), path);
    assert.ok(text(el).includes(marker), name + ' 成功基线');
    for (const [st, reason] of [[401, 'unauthenticated'], [403, 'forbidden']]) {
      el = await enter(boot(mk({ [apiPath]: () => J({ ok: false, reason }, st) })), path);
      const t = text(el);
      assert.ok(t.includes(DENY) && !t.includes(marker) && !t.includes(reason) && !t.includes('没读出来'), name + ' ' + reason);
    }
  }
});
test('先成功后 denied：迟到/再请求 denied 清空本地数据（Today/Notes/Entities/Status/Graph）', async () => {
  let s = mk({}), B = boot(s), el = await enter(B, ['看看今天']);
  assert.ok(text(el).includes('秘密正文'));
  s.over['/perch/api/today'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  btn(el, '后一天').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('秘密正文') && !t.includes('forbidden') && !t.includes('没读出来'));
  s = mk({}); B = boot(s); el = await enter(B, ['便利贴']);
  assert.ok(text(el).includes('秘密正文'));
  s.over['/perch/api/sources'] = () => J({ ok: false, reason: 'unauthenticated' }, 401);
  btn(el, '查看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('秘密正文') && !t.includes('unauthenticated') && !t.includes('没读出来'), 'Notes');
  s = mk({}); B = boot(s); el = await enter(B, ['记忆图谱', 'perch-map-entities']);
  assert.ok(text(el).includes('人物'));
  s.over['/perch/api/catalog-ref'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-cat-item perch-cat-person')[0].props.onClick(); el = B.render(); await B.settle(); el = B.render();
  t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('人物') && !t.includes('forbidden'), 'Entities');
  s = mk({}); B = boot(s); el = await enter(B, ['记忆图谱', 'perch-map-status']);
  assert.ok(text(el).includes('秘密正文'));
  s.over['/perch/api/sources'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  btn(el, '看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('秘密正文') && !t.includes('快固化') && !t.includes('forbidden'), 'Status');
  s = mk({}); B = boot(s); el = await enter(B, ['记忆图谱', 'perch-map-graph']);
  assert.ok(text(el).includes('总边'));
  s.over['/perch/api/bodies'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  all(el, (e) => e.type === 'button' && e.props.className === 'perch-graph-item perch-graph-memory')[0].props.onClick(); el = B.render(); await B.settle(); el = B.render();
  t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('总边') && !t.includes('forbidden'), 'Graph');
});
test('Settings/About/Maintenance：成功后子请求 denied 清空；初始 denied 不渲染表单/信息/链接', async () => {
  let s = mk({}), B = boot(s), el = await enter(B, ['设置', '04维护与自检']);
  assert.ok(text(el).includes('维护与自检') && text(el).includes('运行自检') && text(el).includes('重新检查') && !text(el).includes('保存'), '主体为维护页');
  s.over['/perch/api/health'] = () => J({ ok: false, reason: 'unauthenticated' }, 401);
  btn(el, '重新检查').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let t = text(el), mv = find(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes('lt-view'));
  assert.ok(t.includes(DENY) && !t.includes('保存') && !t.includes('重新检查') && !t.includes('unauthenticated') && !t.includes('没读出来'), 'Maintenance 清空');
  assert.ok(mv && all(mv, (e) => e.type === 'button').length === 0 && !t.includes('运行自检'), 'Maintenance denied 主区无按钮/无旧内容');
  s = mk({}); B = boot(s); el = await enter(B, ['设置', '关于与反馈']);
  assert.ok(text(el).includes('版本 0.2.0'));
  s.over['/perch/api/diagnostic-preview'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  btn(el, '预览').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('版本 0.2.0') && !t.includes('预览') && !t.includes('生成反馈链接') && !t.includes('forbidden') && all(el, (e) => e.type === 'a').length === 0, 'About 清空');
  s = mk({ '/perch/api/settings': () => J({ ok: false, reason: 'unauthenticated' }, 401) });
  el = await enter(boot(s), ['设置']); t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('保存') && !t.includes('重新检查') && !t.includes('没读出来') && !t.includes('unauthenticated') && all(el, (e) => e.type === 'input').length === 0, 'Settings 初始 denied');
  s = mk({ '/perch/api/login/status': () => J({ ok: false, reason: 'forbidden' }, 403) });
  el = await enter(boot(s), ['设置']); t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('保存') && !t.includes('B 站') && !t.includes('forbidden'), 'Settings 子块 denied');
  let n = 0;
  s = mk({ '/perch/api/about': () => (n += 1) === 1 ? J(BASE['/perch/api/about']) : J({ ok: false, reason: 'forbidden' }, 403) });
  el = await enter(boot(s), ['设置', '关于与反馈']); t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('版本 0.2.0') && !t.includes('预览') && !t.includes('生成反馈链接') && !t.includes('forbidden') && all(el, (e) => e.type === 'a').length === 0 && all(el, (e) => /^(input|textarea)$/.test(e.type)).length === 0, 'About 初始 denied');
});
test('迟到响应：denied 后旧成功不恢复；过期成功不覆盖新数据', async () => {
  const dOld = defer();
  let s = mk({}), B = boot(s), n = 0;
  s.over['/perch/api/today'] = () => { n += 1; return n === 1 ? dOld.p : J({ ok: false, reason: 'unauthenticated' }, 401); };
  let el = B.render(); btn(el, '看看今天').props.onClick(); el = B.render();
  btn(el, '后一天').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(text(el).includes(DENY));
  dOld.resolve(J({ ok: true, state: 'ready', items: [{ id: 'e1', ts: 't1' }], range: { date: '2026-12-16' } }));
  await B.settle(); el = B.render();
  let t = text(el);
  assert.ok(t.includes(DENY) && !t.includes('秘密正文') && !t.includes('没读出来'), 'denied 后迟到成功被丢弃');
  const d2 = defer();
  s = mk({}); B = boot(s); let k = 0;
  s.over['/perch/api/today'] = () => { k += 1; return k === 1 ? d2.p : J({ ok: true, state: 'ready', items: [{ id: 'e2', ts: 't2' }], range: { date: '2026-12-17' } }); };
  el = B.render(); btn(el, '看看今天').props.onClick(); el = B.render();
  btn(el, '后一天').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(text(el).includes('新正文'));
  d2.resolve(J({ ok: true, state: 'ready', items: [{ id: 'e-old', ts: 't' }], range: { date: '2026-12-16' } }));
  await B.settle(); el = B.render(); t = text(el);
  assert.ok(t.includes('新正文') && !t.includes('迟到正文'), '过期成功不覆盖新状态');
});
test('非 denied 失败：通用失败文案（非无权）；helper 透传 denied 判定', async () => {
  let s = mk({ '/perch/api/today': () => J({ ok: false }, 500) });
  let el = await enter(boot(s), ['看看今天']), t = text(el);
  assert.ok(t.includes('今天的记录没读出来，稍后再试') && !t.includes(DENY));
  s = mk({ '/perch/api/overview': () => J({ ok: false, reason: 'io' }, 500) });
  el = await enter(boot(s), ['记忆图谱', 'perch-map-overview']); t = text(el);
  assert.ok(t.includes('总览读不出来，稍后再试') && !t.includes(DENY) && !t.includes('io'));
  s = mk({}); const B = boot(s);
  for (const [body, denied] of [[{ ok: false, reason: 'forbidden' }, true], [{ ok: false, reason: 'unauthenticated' }, true], [{ ok: false, denied: true }, true], [{ ok: false }, false], [{ ok: false, reason: 'x' }, false], [{ ok: true, overview: {} }, false]]) {
    s.over['/perch/api/overview'] = () => J(body);
    const r = await B.api.fetchOverview();
    assert.equal(!!r.denied, denied, JSON.stringify(body));
    if (denied) assert.equal(JSON.stringify(r), '{"ok":false,"denied":true}');
    else if (body.ok === true) assert.equal(r.ok, true); else assert.equal(JSON.stringify(r), '{"ok":false}');
  }
  const isDenied = async (p) => assert.equal(JSON.stringify(await p), '{"ok":false,"denied":true}');
  s.over['/perch/api/overview'] = () => J({ ok: false, reason: 'forbidden' }, 401);
  await isDenied(B.api.fetchOverview());
  s.over['/perch/api/today'] = () => J({ ok: false, reason: 'unauthenticated' }, 401);
  await isDenied(B.api.fetchToday('2026-12-16', 'UTC'));
  s.over['/perch/api/revisions'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  await isDenied(B.api.fetchRevisions());
  s.over['/perch/api/bodies'] = () => J({ ok: false, reason: 'forbidden' }, 403);
  await isDenied(B.api.fetchBodies(['e1']));
  s.over['/perch/api/owner-notes'] = () => J({ ok: false, reason: 'unauthenticated' }, 401);
  await isDenied(B.api.fetchOwnerNotes());
});
