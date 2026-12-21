// R1 界面：TodayView 的日记标识、只读「她的日记」页（空/有数据/失败/拒绝/截断）、入口与返回。
// 假客户端宿主 + 合成模型（不联网、不读正式数据）；真实 plugin/client.js 走 vm 加载。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const T = '/perch/api/today', B = '/perch/api/bodies', D = '/perch/api/diaries';
const tick = () => new Promise((r) => setTimeout(r, 0));
const resJ = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return data; } });
const u = (url) => new URL('http://x' + url);

function loadClient() {
  let captured = null;
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, fetch: undefined, document: undefined };
  vm.runInNewContext(code, sandbox);
  return { captured, sandbox };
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
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children);
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children).replace('↗', '') === label);
const byCls = (el, cls) => all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));

const TODAY_ITEMS = [
  { id: 'd1', ts: '2026-12-21T01:00:00.000Z', type: 'think', action: 'think', source: { kind: 'her', person_id: null } },
  { id: 'n1', ts: '2026-12-21T02:00:00.000Z', type: 'think', action: 'think', source: { kind: 'her', person_id: null } },
  { id: 'n2', ts: '2026-12-21T03:00:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her', person_id: null } },
];
const TODAY_BODIES = {
  d1: { id: 'd1', body: '今天写下的一篇日记。\n第二行也原样。', truncated: false, epistemic: 'fact', ts: '2026-12-21T01:00:00.000Z', source: { kind: 'her' }, diary: true },
  n1: { id: 'n1', body: '普通想法，不是日记。', truncated: false, epistemic: 'fact', ts: '2026-12-21T02:00:00.000Z', source: { kind: 'her' }, diary: false },
  n2: { id: 'n2', body: '普通说的一句话。', truncated: true, epistemic: 'fact', ts: '2026-12-21T03:00:00.000Z', source: { kind: 'her' } }, // 旧接口无 diary 字段 → 按普通对话
};
function mk(st, over = {}) {
  const calls = [];
  const fetchImpl = async (url, opt = {}) => {
    const p = String(url).split('?')[0];
    calls.push({ url: String(url), path: p, method: opt.method || 'GET', cache: opt.cache });
    if (over[p]) return over[p](url, opt, calls);
    if (p === '/perch/api/entry') return resJ({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return resJ({ ok: true, compatible: true, missing: [] });
    if (p === T) return resJ({ ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-21', timeZone: 'UTC' }, items: st.items || TODAY_ITEMS });
    if (p === B) { const ids = (u(url).searchParams.get('ids') || '').split(',').filter(Boolean); const src = st.bodies || TODAY_BODIES; return resJ({ ok: true, items: ids.filter((id) => id in src).map((id) => src[id]), missing: [] }); }
    if (p === D) return st.diaries === 'throw' ? Promise.reject(new Error('net-down')) : resJ(st.diaries === undefined ? { ok: true, items: [] } : st.diaries, st.diaryStatus || 200);
    return resJ({ ok: false, reason: 'x' }, 404);
  };
  return { calls, fetchImpl };
}
async function boot(st, over) {
  const { captured, sandbox } = loadClient(); const { api, render } = renderer(captured, sandbox);
  const m = mk(st, over); sandbox.fetch = m.fetchImpl;
  return { api, render, calls: m.calls };
}
async function enterToday(B) {
  let el = B.render({ api: B.api }); await tick(); el = B.render({ api: B.api });
  btn(el, '看看今天').props.onClick(); el = B.render({ api: B.api }); await tick(); await tick(); return B.render({ api: B.api });
}
async function enterDiary(st, over) {
  const B = await boot(st, over);
  let el = await enterToday(B);
  const entry = btn(el, '她的日记');
  assert.ok(entry, '今天页顶部有「她的日记」入口');
  assert.ok(entry.props.className.split(' ').includes('perch-diary-btn'));
  entry.props.onClick(); el = B.render({ api: B.api });
  const busy = text(el);
  await tick(); await tick(); el = B.render({ api: B.api });
  return { ...B, el, busy };
}

test('R1 TodayView：b.diary===true 标「日记 · 她」且正文照常只读；普通 think/她 与旧接口无字段仍是「对话 · 她」', async () => {
  const B = await boot({});
  const el = await enterToday(B);
  const logs = byCls(el, 'rd-log').map(text);
  assert.equal(logs.length, 3);
  assert.ok(logs[0].includes('日记 · 她'), logs[0]); assert.ok(!logs[0].includes('对话 · 她'), logs[0]);
  assert.ok(logs[0].includes('今天写下的一篇日记。\n第二行也原样。'), '日记正文原样只读显示');
  assert.ok(logs[1].includes('对话 · 她') && !logs[1].includes('日记 · 她'), logs[1]);
  assert.ok(logs[2].includes('对话 · 她') && !logs[2].includes('日记 · 她'), logs[2]);
  assert.ok(logs[1].includes('普通想法，不是日记。') && logs[2].includes('普通说的一句话。'));
  assert.ok(logs[2].includes('仅显示部分原文'));
  const bodyEls = all(el, (e) => e.props && e.props.className === 'perch-day-body');
  assert.ok(bodyEls.length === 3 && bodyEls.every((e) => typeof e.props.children === 'string' && e.props.dangerouslySetInnerHTML === undefined), '正文作为文本节点渲染');
  assert.ok(B.calls.some((c) => c.path === D) === false, '今天页不额外拉日记接口');
});

test('R1 DiaryView：加载/有数据（服务端已倒序、截断提示、只用 /perch/api/diaries 安全字段）/空态', async () => {
  const deferred = (() => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; })();
  const B = await boot({}, { [D]: () => deferred.p });
  let el = await enterToday(B);
  btn(el, '她的日记').props.onClick(); el = B.render({ api: B.api });
  assert.equal(text(el), text(el)); assert.ok(byCls(el, 'rd-diary-page').length === 1);
  assert.ok(text(el).includes('正在翻她的日记…'), '加载态'); assert.ok(btn(el, '返回首页') && btn(el, '返回图谱入口'), '日记页可回首页/图谱入口');
  deferred.resolve(resJ({ ok: true, items: [
    { id: 'd2', ts: '2026-12-21T10:00:00.000Z', body: '第二篇正文，带 xss 字样 <script>alert(1)</script>', truncated: false, tags: ['diary', 'secret:LEAK'], taint: 'untrusted', refs: ['ev-x'], source: { kind: 'her' }, secret: 'LEAK' },
    { id: 'd1', ts: '2026-12-20T10:00:00.000Z', body: '第一篇正文（只显示前半）', truncated: true },
    null, { id: 5, body: '非字符串 id 跳过' }, { id: 'no-body' },
  ] }));
  await tick(); await tick(); el = B.render({ api: B.api });
  const dCalls = B.calls.filter((c) => c.path === D);
  assert.equal(dCalls.length, 1); assert.equal(dCalls[0].method, 'GET'); assert.equal(dCalls[0].cache, 'no-store');
  assert.ok(!B.calls.some((c) => c.path === B && c.url !== dCalls[0].url && false));
  const nodes = byCls(el, 'rd-diary');
  assert.equal(nodes.length, 2, '坏条目跳过，剩两条');
  const t0 = text(nodes[0]), t1 = text(nodes[1]);
  assert.ok(t0.includes('第二篇正文，带 xss 字样 <script>alert(1)</script>') && t0.includes('日记 · 她') && !t0.includes('仅显示部分原文'), t0);
  assert.ok(t0.includes('2026年12月21日'), t0);
  assert.ok(t1.includes('第一篇正文（只显示前半）') && t1.includes('仅显示部分原文') && t1.includes('日记 · 她'), t1);
  assert.ok(t1.includes('2026年12月20日'), t1);
  const out = text(el);
  assert.ok(out.indexOf('第二篇正文') < out.indexOf('第一篇正文'), '保持服务端 ts 倒序');
  for (const bad of ['secret:LEAK', 'LEAK', 'untrusted', 'ev-x', '"tags"']) assert.ok(!out.includes(bad), bad);
  const h1 = all(el, (e) => e.type === 'h1').map(text); assert.ok(h1.includes('她的日记'));
  // 空态
  const E = await enterDiary({ diaries: { ok: true, items: [] } });
  assert.ok(text(E.el).includes('还没有日记')); assert.ok(!text(E.el).includes('她的日记没读出来'));
  assert.ok(!text(E.el).includes('正在翻她的日记'));
});

test('R1 DiaryView：拒绝（401/403/forbidden）与失败（500/坏 JSON/网络异常）分开，通用文案不泄技术原因', async () => {
  for (const st of [
    { diaries: { ok: false, reason: 'read-failed' }, diaryStatus: 500 },
    { diaries: { ok: false, reason: 'forbidden-secret-detail' } },
    { diaries: { ok: true, items: 'not-array' } },
    { diaries: 'throw' },
    { diaries: null },
  ]) {
    const { el } = await enterDiary(st);
    const t = text(el);
    assert.ok(t.includes('她的日记没读出来，稍后再试'), JSON.stringify(st.stage || st.diaries));
    assert.ok(!t.includes('还没有日记') && !t.includes('read-failed') && !t.includes('net-down') && !t.includes('not-array'));
  }
  for (const st of [{ diaries: { ok: false, reason: 'forbidden' }, diaryStatus: 403 }, { diaries: { ok: false, reason: 'unauthenticated' }, diaryStatus: 401 }]) {
    const { el } = await enterDiary(st);
    const t = text(el);
    assert.ok(t.includes('现在不能看这些'), t); assert.ok(!t.includes('还没有日记') && !t.includes('她的日记没读出来'));
    assert.equal(byCls(el, 'rd-diary').length, 0);
  }
});

test('R1 导航：今天顶部入口 → 她的日记；返回图谱入口 → 记忆图谱 → 返回首页；日记页返回首页；不破坏原有按钮', async () => {
  const { api, render } = await boot({ diaries: { ok: true, items: [{ id: 'd1', ts: '2026-12-20T10:00:00.000Z', body: '导航测试日记', truncated: false }] } });
  let el = await enterToday({ api, render });
  for (const label of ['返回首页', '记忆图谱', '她的日记']) assert.ok(btn(el, label), label);
  btn(el, '她的日记').props.onClick(); el = render({ api }); await tick(); await tick(); el = render({ api });
  assert.ok(text(el).includes('导航测试日记') && text(el).includes('日记 · 她'));
  // 回图谱入口
  btn(el, '返回图谱入口').props.onClick(); el = render({ api }); await tick(); el = render({ api });
  assert.ok(all(el, (e) => e.type === 'h1').some((h) => text(h) === '记忆图谱'));
  // FirstShell 品牌按钮返回首页（aria-label 返回首页）
  const home = find(el, (e) => e.type === 'button' && e.props && e.props['aria-label'] === '返回首页');
  assert.ok(home); home.props.onClick(); el = render({ api }); await tick(); el = render({ api });
  assert.ok(btn(el, '看看今天') && btn(el, '记忆图谱'), '回到首页');
  // 再从今天进日记，用日记页的「返回首页」回首页
  el = await enterToday({ api, render });
  btn(el, '她的日记').props.onClick(); el = render({ api }); await tick(); await tick(); el = render({ api });
  const homeLink = find(el, (e) => e.type === 'button' && text(e.props.children) === '返回首页');
  assert.ok(homeLink && homeLink.props.className === 'rd-home-link');
  homeLink.props.onClick(); el = render({ api }); await tick(); el = render({ api });
  assert.ok(btn(el, '看看今天') && btn(el, '记忆图谱'), '回到首页');
});

test('R1 静态：只走只读接口 /perch/api/diaries；不引入写接口/外链/HTML sink', () => {
  for (const bad of ['dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!code.includes(bad), bad);
  assert.ok(code.includes("page === 'diary'") && code.includes('h(DiaryView') && code.includes("'/perch/api/diaries'"));
  const body = code.slice(code.indexOf('function DiaryView'), code.indexOf('const OV_ACTIONS'));
  assert.ok(body.includes('/perch/api/diaries') === false, 'DiaryView 自身不直接拼 URL，只调 api.fetchDiaries');
  assert.deepEqual([...body.matchAll(/postJson|DELETE|PATCH|PUT/g)].map((m) => m[0]), [], '只读页不写账本');
});

test('R1 真机回归：当天只有日记/think 没有 say（visible-no-speech）时，今天页仍显示日记条目与「日记 · 她」标签，不显示没开口空态', async () => {
  const item = { id: 'd1', ts: '2026-12-21T12:00:00.000Z', type: 'think', action: 'think', source: { kind: 'her', person_id: null } };
  const body = { id: 'd1', body: '2026年12月21日。今天是我们搬到新版里的第一天。', truncated: false, epistemic: 'fact', ts: '2026-12-21T12:00:00.000Z', source: { kind: 'her' }, diary: true };
  const B = await boot({ items: [item], bodies: { d1: body } }, {
    [T]: () => resJ({ ok: true, state: 'visible-no-speech', coverage: 'complete', range: { date: '2026-12-21', timeZone: 'UTC' }, items: [item] }),
  });
  const el = await enterToday(B);
  const txt = text(el);
  assert.ok(!txt.includes('有活动，但她没开口'), '有日记时不得显示没开口空态');
  const logs = byCls(el, 'rd-log').map(text);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('日记 · 她'), logs[0]);
  assert.ok(logs[0].includes('今天是我们搬到新版里的第一天'), logs[0]);
  assert.ok(btn(el, '她的日记'), '今天页仍保留「她的日记」入口');
});
