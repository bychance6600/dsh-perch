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
const sec = (el, cls) => find(el, (e) => e.props && e.props.className === cls);
const field = (el, name) => find(el, (e) => /^(input|textarea)$/.test(e.type) && e.props.name === name);
const ABOUT = { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32', arch: 'x64', node: 'v24' }, links: { repo: 'https://github.com/acme/perch', githubIssue: 'https://github.com/acme/perch/issues', qqGroup: 'https://example.test/qq' }, updateMode: 'link-only' };
const PREVIEW = { fields: [{ key: 'version', category: '版本', sizeBytes: 5, present: true }, { key: 'os', category: '系统', sizeBytes: 7, present: true }, { key: 'errorCode', category: '错误码', sizeBytes: 0, present: false }],
  included: ['version', 'os'], excluded: ['accounts', 'credentials', 'body', 'paths', 'ownerDm'], redactedLogs: ['line-1 [隐藏]', 'line-2'], sizeBytes: 2048, generatedAt: '2026-12-16T00:00:00.000Z', previewText: 'version: 0.2.0', pack: { version: '0.2.0' } };

function mkServer(o = {}) {
  const s = { calls: [], over: o.over || {}, about: o.about === undefined ? ABOUT : o.about, preview: o.preview === undefined ? PREVIEW : o.preview };
  s.fetchImpl = async (url, opt) => {
    const u = new URL('http://x' + url), p = u.pathname;
    const c = { url: String(url), path: p, method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined, headers: (opt && opt.headers) || {} };
    s.calls.push(c);
    if (s.over[p]) return s.over[p](c, s, u);
    if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/settings') return J({ ok: true, schema: { groups: [{ id: 'other', label: '其它', fields: [] }] }, settings: {}, hasAccessToken: false });
    if (p === '/perch/api/about') return s.about === 'fail' ? J({ ok: false, reason: 'about-reason' }, 500) : J({ ok: true, info: s.about });
    if (p === '/perch/api/diagnostic-preview') return s.preview === 'fail' ? J({ ok: false, reason: 'preview-reason' }, 400) : J({ ok: true, preview: s.preview });
    if (p === '/perch/api/diagnostic-export') return c.body && c.body.confirm === true ? J({ ok: true, saved: true, sizeBytes: 2048 }) : J({ ok: false, reason: 'not-confirmed' }, 400);
    if (p === '/perch/api/issue-url') return c.body && c.body.title && c.body.body ? J({ ok: true, url: 'https://github.com/acme/perch/issues/new?title=' + encodeURIComponent(c.body.title) }) : J({ ok: false, reason: 'bad-args' }, 400);
    return J({ ok: false, reason: 'x' }, 404);
  };
  return s;
}
function boot(s) {
  let captured; const els = []; const opened = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } }, open(...a) { opened.push(a); } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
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
  const enterAbout = async () => { let el = render(); btn(el, '设置').props.onClick(); el = render(); await settle(); el = render(); btn(el, '关于与反馈').props.onClick(); el = render(); return el; };
  return { render, settle, enterAbout, api, opened: () => opened.length, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：about 分支/设置入口/禁词/根限定/600px/无自动更新/AboutView 只碰四个接口且不拼 pack', () => {
  const B = boot(mkServer()), css = B.css();
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'localStorage', 'http://', 'https://', 'document.body', '检查更新', '立即更新', '自动更新', 'window.open', 'FormData']) assert.ok(!client.includes(bad), bad);
  assert.doesNotMatch(client, /}[.]perch-/);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
  const li = css.indexOf('.perch-about-log{'), logRule = css.slice(li, li + 300);
  assert.ok(css.includes('.perch-app .perch-about-card{') && logRule.includes('white-space:pre-wrap') && /max-height:\d+px;overflow:auto/.test(logRule), '日志 pre-wrap 限高');
  assert.ok(/@media \(max-width:600px\)\{[^}]*perch-about-card/.test(css) && css.includes('.perch-app .perch-about-in{width:100%}'));
  for (const x of ["page === 'about'", "setPage('about')", "h(AboutView", "onAbout: () => setPage('about')", "className: 'perch-btn perch-set-about'", "h('h1', { className: 'perch-title' }, '关于与反馈')", "'版本与链接'", "'诊断包'", "'反馈'"]) assert.ok(client.includes(x), x);
  const body = client.slice(client.indexOf('function AboutView'), client.indexOf('function PerchIcon'));
  assert.ok(body.length > 1000);
  for (const bad of ['innerHTML', 'localStorage', 'window.open', 'pack', 'FormData', 'cookie', 'token']) assert.ok(!body.includes(bad), bad);
  assert.deepEqual([...body.matchAll(/\/perch\/api\/[a-z-]+/g)].map((m) => m[0]).sort(), ['/perch/api/about', '/perch/api/diagnostic-export', '/perch/api/diagnostic-preview', '/perch/api/issue-url']);
  assert.ok(body.includes("postJson('/perch/api/diagnostic-export', { confirm: true })") && body.includes("postJson('/perch/api/issue-url', { title, body })"));
});

test('R4 star：有仓库链接才出现 Star，href 为仓库主页（含由 githubIssue 推导）；无链接/非 GitHub 不显示、不联网', async () => {
  const INFO = 'perch-about-card perch-about-info-card';
  const starOf = (el) => all(sec(el, INFO), (e) => e.type === 'a' && text(e).includes('Star'));
  const show = async (info) => {
    const s = mkServer({ about: info }), B = boot(s);
    let el = await B.enterAbout(); await B.settle(); el = B.render();
    const before = s.calls.length; el = B.render();
    assert.equal(s.calls.length, before, '渲染 Star 不发请求');
    assert.ok(!s.calls.some((c) => /api\.github|githubusercontent/.test(c.url)), '不调 GitHub API');
    return { el, s };
  };
  // repo 主页 / 带尾斜杠 / 带子路径 / .git → 统一归一到 owner/repo 主页；target/rel 正确。
  for (const [repo, expect] of [
    ['https://github.com/acme/perch', 'https://github.com/acme/perch'],
    ['https://github.com/acme/perch/', 'https://github.com/acme/perch'],
    ['https://github.com/acme/perch/releases', 'https://github.com/acme/perch'],
    ['https://github.com/acme/perch.git', 'https://github.com/acme/perch'],
  ]) {
    const { el } = await show({ version: '0.2.0', links: { repo } });
    const st = starOf(el);
    assert.equal(st.length, 1, repo);
    assert.equal(text(st[0].props.children), '去 GitHub 给 perch 点个 Star');
    assert.equal(st[0].props.href, expect); assert.equal(st[0].props.target, '_blank'); assert.equal(st[0].props.rel, 'noreferrer');
  }
  // repo 无效/缺失，但 githubIssue 可推导出 github.com/owner/repo → 仍出现 Star 且指向仓库主页。
  for (const links of [
    { githubIssue: 'https://github.com/acme/perch/issues' },
    { repo: 'https://gitlab.com/acme/perch', githubIssue: 'https://github.com/acme/perch/issues/12' },
    { repo: '', githubIssue: 'https://github.com/acme/perch/issues/new?title=x' },
  ]) {
    const { el } = await show({ links });
    const st = starOf(el);
    assert.equal(st.length, 1, JSON.stringify(links));
    assert.equal(st[0].props.href, 'https://github.com/acme/perch');
    assert.equal(st[0].props.target, '_blank'); assert.equal(st[0].props.rel, 'noreferrer');
    assert.equal(all(sec(el, INFO), (e) => e.type === 'a' && text(e).includes('Star')).length, 1, '只出一个 Star 入口');
  }
  // 无 links / 空 links / repo 非 GitHub 且无法推导 / issue 非 GitHub → 不显示 Star（不放假按钮）。
  for (const info of [
    {}, { links: {} }, { links: { repo: 'https://gitlab.com/acme/perch' } }, { links: { repo: 'javascript:alert(1)', githubIssue: 'https://example.test/acme/perch/issues' } },
    { links: { repo: 42, githubIssue: null } }, { links: { repo: 'https://github.com/acme' } }, { links: { githubIssue: 'https://github.com/acme/perch/pulls' } },
  ]) {
    const { el } = await show(info);
    assert.equal(starOf(el).length, 0, JSON.stringify(info));
    assert.ok(!text(el).includes('Star'), JSON.stringify(info));
  }
});

test('about/links：版本/系统/仅已配置链接/无自动更新按钮/失败通用文案/缺字段安全', async () => {
  const s = mkServer(), B = boot(s), INFO = 'perch-about-card perch-about-info-card';
  let el = await B.enterAbout();
  assert.ok(sec(el, INFO) && text(el).includes('正在读…'), '进页读 about');
  await B.settle(); el = B.render();
  const info = sec(el, INFO), it = text(info);
  assert.ok(it.includes('版本 0.2.0') && it.includes('系统：win32 · x64 · Node v24'), it);
  assert.deepEqual(all(info, (e) => e.type === 'a').map((a) => [text(a.props.children), a.props.href, a.props.target, a.props.rel]), [
    ['查看更新', ABOUT.links.repo, '_blank', 'noreferrer'], ['GitHub 反馈', ABOUT.links.githubIssue, '_blank', 'noreferrer'], ['QQ 群', ABOUT.links.qqGroup, '_blank', 'noreferrer'], ['去 GitHub 给 perch 点个 Star', 'https://github.com/acme/perch', '_blank', 'noreferrer']]);
  for (const lab of ['检查更新', '立即更新', '更新']) assert.equal(btn(el, lab), null, lab);
  assert.ok(!text(el).includes('undefined') && !text(el).includes('link-only'));
  assert.equal(s.calls.filter((c) => c.path === '/perch/api/about').length, 2, '设置页一次 + 关于页一次'); assert.equal(B.opened(), 0);
  const B2 = boot(mkServer({ about: { version: '0.3.0', system: { os: 'linux' }, links: { repo: 'https://github.com/acme/perch' }, updateMode: 'link-only' } }));
  let e2 = await B2.enterAbout(); await B2.settle(); e2 = B2.render();
  const i2 = sec(e2, INFO), it2 = text(i2);
  assert.deepEqual(all(i2, (e) => e.type === 'a').map((a) => text(a.props.children)), ['查看更新', '去 GitHub 给 perch 点个 Star'], '未配置链接不显示；只配 repo 时 Star 仍可达');
  assert.ok(it2.includes('版本 0.3.0') && it2.includes('系统：linux') && !it2.includes('undefined') && !it2.includes('Node'), it2);
  const B3 = boot(mkServer({ about: {} }));
  let e3 = await B3.enterAbout(); await B3.settle(); e3 = B3.render();
  assert.equal(all(e3, (e) => e.type === 'a').length, 0, '空 info 不出空链接'); assert.ok(text(e3).includes('版本未知') && !text(e3).includes('undefined'));
  const B4 = boot(mkServer({ about: 'fail' }));
  let e4 = await B4.enterAbout(); await B4.settle(); e4 = B4.render();
  assert.ok(text(e4).includes('没读出来，稍后再试') && !text(e4).includes('about-reason') && all(sec(e4, INFO), (e) => e.type === 'a').length === 0);
});

test('diagnostic：预览字段/排除项/日志 pre-wrap 截断/大小；先预览才可导出；二次确认；取消不发请求；刷新清确认；成功/失败/迟到', async () => {
  const logs = Array.from({ length: 300 }, (_, i) => 'line-' + i + '-' + 'x'.repeat(8));
  const s = mkServer({ preview: { ...PREVIEW, redactedLogs: logs } }), B = boot(s), DG = 'perch-about-card perch-about-dg';
  let el = await B.enterAbout(); await B.settle(); el = B.render();
  const dgSec = () => sec(el, DG), exCount = () => s.calls.filter((c) => c.path === '/perch/api/diagnostic-export').length, pvCount = () => s.calls.filter((c) => c.path === '/perch/api/diagnostic-preview').length;
  assert.equal(btn(el, '导出到本地').props.disabled, true, '未预览不可导出');
  assert.ok(text(el).includes('先预览') && text(dgSec()).includes('诊断包明确不包含') && text(dgSec()).includes('账本、对话正文、登录凭据、私聊内容与查看记录'), '不包含清单齐备'); assert.equal(pvCount(), 0, '进页不自动预览');
  btn(el, '预览').props.onClick(); el = B.render(); assert.ok(text(el).includes('正在看…'));
  await B.settle(); el = B.render(); assert.equal(pvCount(), 1);
  let dt = text(dgSec());
  for (const x of ['大小：2.0 KB', '生成于 2026-12-16T00:00:00.000Z', '版本：version', '系统：os', '错误码：errorCode', '有 · 5 字节', '有 · 7 字节', '无 · 0 字节', '排除项：账号、凭据、正文、路径、私聊内容', '脱敏日志（只显示前 2000 字）', '已截断，只显示前 2000 字']) assert.ok(dt.includes(x), x);
  assert.ok(!dt.includes('accounts') && !dt.includes('ownerDm') && !dt.includes('previewText') && !dt.includes('pack'));
  const pre = find(el, (e) => e.type === 'pre');
  assert.equal(pre.props.className, 'perch-about-log'); assert.equal(text(pre).length, 2000, '日志截断到前 2000 字'); assert.ok(text(pre).startsWith('line-0-'));
  assert.equal(btn(el, '导出到本地').props.disabled, false, '预览后导出可点');
  const afterPreview = s.calls.length;
  btn(el, '导出到本地').props.onClick(); el = B.render();
  assert.ok(text(dgSec()).includes('确认导出') && text(dgSec()).includes('取消') && text(dgSec()).includes('确认后保存到本地，不上传')); assert.equal(exCount(), 0, '点导出只进确认，不发请求');
  btn(el, '取消').props.onClick(); el = B.render();
  assert.equal(exCount(), 0, '取消不发请求'); assert.equal(btn(el, '确认导出'), null); assert.equal(btn(el, '导出到本地').props.disabled, false);
  btn(el, '导出到本地').props.onClick(); el = B.render(); btn(el, '确认导出').props.onClick(); el = B.render(); assert.ok(text(el).includes('正在保存…'));
  await B.settle(); el = B.render();
  const exs = s.calls.filter((c) => c.path === '/perch/api/diagnostic-export');
  assert.equal(exs.length, 1); assert.equal(exs[0].method, 'POST'); assert.deepEqual(exs[0].body, { confirm: true });
  assert.equal(s.calls.length, afterPreview + 1, '导出只发这一次 POST，无其它上传请求');
  dt = text(dgSec());
  assert.ok(dt.includes('已保存') && !dt.includes('saved') && !dt.includes('sizeBytes') && !/[A-Za-z]:\\|\/tmp\/|\/home\//.test(dt), '成功只显示已保存，不显示路径');
  btn(el, '预览').props.onClick(); el = B.render();
  assert.ok(text(el).includes('正在看…') && !text(el).includes('已保存') && !text(dgSec()).includes('确认导出'));
  await B.settle(); el = B.render(); assert.equal(btn(el, '确认导出'), null);
  btn(el, '导出到本地').props.onClick(); el = B.render(); assert.ok(btn(el, '确认导出'));
  btn(el, '预览').props.onClick(); el = B.render();
  assert.ok(!text(el).includes('确认导出') && !text(el).includes('已保存'), '再次预览清掉旧确认态');
  await B.settle(); el = B.render(); assert.equal(exCount(), 1, '刷新预览不发导出');
  assert.ok(text(dgSec()).includes('有 · 5 字节') && !text(dgSec()).includes('确认导出'));
  const s2 = mkServer({ over: { '/perch/api/diagnostic-export': () => J({ ok: false, reason: 'io-reason' }, 500) } }), B2 = boot(s2);
  let e2 = await B2.enterAbout(); await B2.settle(); e2 = B2.render();
  btn(e2, '预览').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  btn(e2, '导出到本地').props.onClick(); e2 = B2.render(); btn(e2, '确认导出').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  const dt2 = text(sec(e2, DG));
  assert.ok(dt2.includes('没保存下来，稍后再试') && !dt2.includes('io-reason') && !dt2.includes('已保存'), '导出失败通用文案');
  const s3 = mkServer({ preview: 'fail' }), B3 = boot(s3);
  let e3 = await B3.enterAbout(); await B3.settle(); e3 = B3.render();
  btn(e3, '预览').props.onClick(); e3 = B3.render(); await B3.settle(); e3 = B3.render();
  const dt3 = text(sec(e3, DG));
  assert.ok(dt3.includes('没读出来，稍后再试') && !dt3.includes('preview-reason') && btn(e3, '导出到本地').props.disabled === true, '预览失败不可导出');
  const d = defer(), s4 = mkServer({ over: { '/perch/api/diagnostic-preview': () => d.p } }), B4 = boot(s4);
  let e4 = await B4.enterAbout(); await B4.settle(); e4 = B4.render();
  btn(e4, '预览').props.onClick(); e4 = B4.render();
  find(find(e4, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('便利贴')).props.onClick(); e4 = B4.render();
  d.resolve(J({ ok: true, preview: PREVIEW })); await B4.settle(); e4 = B4.render();
  assert.equal(s4.lateSet || 0, 0, '卸载后迟到的预览不 setState');
});

test('反馈：必填/只预填链接/公开可见/不自动打开或提交/不拼 pack/400 与网络失败通用文案', async () => {
  const s = mkServer(), B = boot(s), FB = 'perch-about-card perch-about-fbcard';
  let el = await B.enterAbout(); await B.settle(); el = B.render();
  const fbSec = () => sec(el, FB), issueBtn = () => btn(el, '生成反馈链接');
  assert.equal(issueBtn().props.disabled, true, '空输入禁用');
  assert.ok(text(fbSec()).includes('标题和说明都要填') && text(fbSec()).includes('公开可见'));
  field(el, 'title').props.onChange({ target: { value: '   ' } }); el = B.render(); field(el, 'body').props.onChange({ target: { value: '说明文字' } }); el = B.render();
  assert.equal(issueBtn().props.disabled, true, '标题空白仍禁用');
  field(el, 'body').props.onChange({ target: { value: '   ' } }); el = B.render(); field(el, 'title').props.onChange({ target: { value: '打开设置报错' } }); el = B.render();
  assert.equal(issueBtn().props.disabled, true, '说明空白仍禁用');
  field(el, 'body').props.onChange({ target: { value: '说明文字' } }); el = B.render();
  assert.equal(issueBtn().props.disabled, false); assert.equal(s.calls.filter((c) => c.path === '/perch/api/issue-url').length, 0, '填表不发请求');
  issueBtn().props.onClick(); el = B.render(); assert.ok(text(el).includes('正在生成…'));
  await B.settle(); el = B.render();
  const posts = s.calls.filter((c) => c.path === '/perch/api/issue-url');
  assert.equal(posts.length, 1); assert.equal(posts[0].method, 'POST'); assert.deepEqual(posts[0].body, { title: '打开设置报错', body: '说明文字' });
  assert.deepEqual(Object.keys(posts[0].body).sort(), ['body', 'title'], '只发用户文字，不拼诊断包');
  assert.equal(s.calls.filter((c) => c.path === '/perch/api/diagnostic-preview').length, 0, '反馈不自动预览/拼诊断包');
  assert.equal(s.calls.filter((c) => c.path === '/perch/api/diagnostic-export').length, 0); assert.equal(B.opened(), 0, '不自动 window.open');
  const ft = text(fbSec()), as = all(fbSec(), (e) => e.type === 'a');
  assert.equal(as.length, 1); assert.equal(text(as[0].props.children), '打开 GitHub 新建 issue');
  assert.equal(as[0].props.href, 'https://github.com/acme/perch/issues/new?title=' + encodeURIComponent('打开设置报错'));
  assert.equal(as[0].props.target, '_blank'); assert.equal(as[0].props.rel, 'noreferrer');
  assert.ok(ft.includes('公开可见') && ft.includes('在新页面填写并自行提交'));
  assert.equal(s.calls.filter((c) => c.path === '/perch/api/issue-url' && c.method === 'POST').length, 1, '不自动提交');
  field(el, 'title').props.onChange({ target: { value: '改标题' } }); el = B.render(); assert.equal(all(fbSec(), (e) => e.type === 'a').length, 0, '改输入清旧链接');
  for (const over of [{ '/perch/api/issue-url': () => J({ ok: false, reason: 'not-configured' }, 400) }, { '/perch/api/issue-url': () => { throw new Error('net-down'); } }, { '/perch/api/issue-url': () => J({ ok: true, url: '' }) }]) {
    const B2 = boot(mkServer({ over })), e0 = await B2.enterAbout(); let e2 = e0; await B2.settle(); e2 = B2.render();
    field(e2, 'title').props.onChange({ target: { value: 't' } }); e2 = B2.render(); field(e2, 'body').props.onChange({ target: { value: 'b' } }); e2 = B2.render();
    btn(e2, '生成反馈链接').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
    const fb2 = sec(e2, FB), t2 = text(fb2);
    assert.ok(t2.includes('现在不能生成反馈链接') && !t2.includes('not-configured') && !t2.includes('net-down'), '失败通用文案');
    assert.equal(all(fb2, (e) => e.type === 'a').length, 0, '失败不出链接');
  }
});
