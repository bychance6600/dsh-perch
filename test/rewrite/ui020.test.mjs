import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const hasC = (e, c) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const byC = (el, c) => all(el, (e) => hasC(e, c));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({}).settings;
const NOTES = [{ id: 'n1', ts: '2026-12-16T10:00:00.000Z', refs: ['s1'], qualifies: true }, { id: 'n2', ts: '2026-12-15T10:00:00.000Z', refs: [], qualifies: true }, { id: 'n3', ts: '2026-12-14T10:00:00.000Z', refs: [], qualifies: true }];
const BODIES = { n1: '第一条\n原样', n2: '已经读过的话', n3: '待看的第三条' };
const AUDIT = [{ index: 0, at: '2026-12-16T08:00:00.000Z', filters: { keyword: '你好' }, resultCount: 2 }];
const LINKS = { repo: 'https://github.com/acme/perch', githubIssue: 'https://github.com/acme/perch/issues', qqGroup: 'https://example.test/qq' };
const ABOUT = { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32', arch: 'x64', node: 'v24' }, links: LINKS };
function mk(over = {}, calls = [], o = {}) {
  const read = (o.read || ['n2']).slice(), notes = o.notes || NOTES, audit = JSON.parse(JSON.stringify(AUDIT)), about = o.about === undefined ? ABOUT : o.about;
  const fetchImpl = async (url, opt) => {
    const p = String(url).split('?')[0], c = { url: String(url), path: p, method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined };
    calls.push(c); if (over[p]) return over[p](c);
    if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return J({ ok: true, compatible: true, missing: [] });
    if (p === '/perch/api/settings') return J(c.method === 'POST' ? { ok: true, settings: SETTINGS, hasAccessToken: false } : { ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false });
    if (p === '/perch/api/login/status') return J({ ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } });
    if (p === '/perch/api/qq-status') return J({ ok: true, status: { connected: true } });
    if (p === '/perch/api/assets-status') return J({ ok: true, items: [] });
    if (p === '/perch/api/stickers') return J({ ok: true, items: [], rules: { limit: 300, idleDays: 30 } });
    if (p === '/perch/api/health') return J({ ok: true, items: [], checkedAt: 'T0' });
    if (p === '/perch/api/about') return J({ ok: true, info: about });
    if (p === '/perch/api/owner-notes') return J({ ok: true, notes, read: read.slice() });
    if (p === '/perch/api/owner-notes/read') { const id = c.body && c.body.id; if (!read.includes(id)) read.push(id); return J({ ok: true, read: read.slice() }); }
    if (p === '/perch/api/bodies') { const ids = (new URL('http://x' + c.url).searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => id in BODIES).map((id) => ({ id, body: BODIES[id], truncated: id === 'n1' })), missing: [] }); }
    if (p === '/perch/api/sources') return J({ ok: true, items: [{ id: 's1', ts: 'T1', type: 'utterance', action: 'say', source: { kind: 'chat' } }], missing: [] });
    if (p === '/perch/api/owner-dm/audit') return J({ ok: true, records: audit, total: audit.length });
    if (p === '/perch/api/owner-dm') return J({ ok: true, items: [{ id: 'x1', ts: '2026-12-16T10:00:00.000Z', personRef: '小周', body: '私聊正文原样' }], count: 1, cursor: null });
    if (p === '/perch/api/diagnostic-preview') return J({ ok: true, preview: { fields: [], excluded: ['ledger'], redactedLogs: [], sizeBytes: 10, generatedAt: 'T' } });
    return J({ ok: false, reason: 'x' }, 404);
  };
  return fetchImpl;
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; }, useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type); let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } return out; };
  const settle = async (n = 12) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, css: () => els.map((e) => e.textContent).join('') };
}
async function enter(B, labels) {
  let el = B.render(); await B.settle(); el = B.render();
  for (const label of labels) { const b = btn(el, label); assert.ok(b, label); b.props.onClick(); el = B.render(); await B.settle(); el = B.render(); }
  return el;
}

test('静态：LATE_CSS 单一 style、全部 .perch-app 根限定、容器查询窄屏、仅新增维护路由与禁词', () => {
  assert.ok(client.includes('const LATE_CSS =') && client.includes('st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;'));
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1);
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'localStorage', '未读', 'window.open', 'http://', 'https://']) assert.ok(!client.includes(bad), bad);
  for (const x of ["page === 'maintenance'", "setPage('maintenance')", 'h(MaintenanceView, {})']) assert.ok(client.includes(x), x);
  const B = boot(mk()); B.render(); const css = B.css();
  for (const s of ['.perch-app.ph-late .lt-head{display:flex', '.perch-app.ph-late .lt-hero{', '.perch-app.ph-late .lt-notes-grid{display:grid', '.perch-app.ph-late .lt-card.lt-gate{', '@container perchpage (max-width:1000px){.perch-app.ph-late .lt-row{grid-template-columns:minmax(0,1fr)', '@container perchpage (max-width:700px){.perch-app.ph-late .lt-head{', '.perch-app.ph-late .lt-notes-grid{grid-template-columns:minmax(0,1fr);gap:14px}', '.perch-app.ph-late .perch-notes-body.lt-note-body{', '.perch-app.ph-late .perch-dm-item{display:grid', '.perch-app.ph-late .lt-linkbtn-off{']) assert.ok(css.includes(s), s);
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  for (const rule of flat.split('}').map((x) => x.trim()).filter(Boolean)) { const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((y) => y.trim().startsWith('.perch-app')), sel); }
});

test('设置：页头/强调条/8 组卡片与徽标/紧凑控件/保存仍 POST/无人格评分入口/自检已拆出', async () => {
  const calls = [], B = boot(mk({}, calls)); let el = await enter(B, ['设置']);
  const t = text(el);
  for (const s of ['环境与运行', '8 组 · 可改 / 只读 / 固定', '调整相处的环境。她的记忆、判断与想法在这里不能编辑。', '这里没有人格设置', '模型由 DSH 管理。']) assert.ok(t.includes(s), s);
  const callout = byC(el, 'lt-callout')[0];
  assert.ok(!t.includes('评分') && !t.includes('性格') && text(find(callout, (e) => e.type === 'p')) === '模型由 DSH 管理。', '强调条只保留两句');
  const groups = () => all(el, (e) => e.type === 'section' && /^perch-set-group perch-set-(?!health)/.test(e.props.className));
  assert.deepEqual(groups().map((g) => text(find(g, (e) => e.type === 'h2'))), ['她的一天', '说话·群', '看世界', 'QQ 渠道', '表情库', '数据', '运行资产', '其它']);
  assert.deepEqual(groups().map((g) => text(find(g, (e) => hasC(e, 'lt-group-tag')))), ['01 / DAY', '02 / TALK', '03 / WORLD', '04 / QQ', '05 / STICKERS', '06 / DATA', '07 / RUNTIME', '08 / OTHER']);
  assert.ok(groups().every((g) => byC(g, 'lt-card-top').length === 1 && byC(g, 'lt-card-top')[0].props.children.length === 2), '每组 card-top 标题区 + 组标');
  const perms = byC(el, 'perm').map((e) => text(e)); assert.ok(perms.includes('可改') && perms.includes('只读') && perms.includes('固定'), '权限徽标');
  assert.ok(byC(el, 'lt-switch').length >= 4 && byC(el, 'lt-in').length >= 8 && byC(el, 'lt-time').length >= 2, '开关/紧凑输入/时间输入');
  assert.equal(byC(el, 'perch-set-save').length, 5, '可改组（她的一天/说话·群/看世界/QQ/其它工具授权）显示保存按钮；只读组不显示'); assert.ok(byC(el, 'perch-set-save').every((b) => hasC(b, 'lt-primary')));
  assert.equal(btn(groups().find((g) => /perch-set-assets/.test(g.props.className)), '保存'), null, '运行资产无可改项不显示保存');
  assert.equal(btn(groups().find((g) => /perch-set-data/.test(g.props.className)), '保存'), null, '数据只读入口不显示保存');
  assert.ok(btn(groups().find((g) => /perch-set-qq/.test(g.props.className)), '保存'), 'QQ 渠道配置可在设置页修改并保存');
  const sw = find(groups()[0], (e) => e.type === 'button' && e.props.name === 'day.eveningSummary'); assert.equal(sw.props.role, 'switch'); sw.props.onClick(); el = B.render();
  const posts = () => calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST'); const before = posts().length;
  btn(groups()[0], '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(posts().length, before + 1); assert.equal(posts().pop().body['day.eveningSummary'], false); assert.ok(text(groups()[0]).includes('已保存'));
  assert.equal(all(el, (e) => /^(input|select|textarea|button)$/.test(e.type) && typeof e.props.name === 'string' && /persona|personality|score|stage|bottleneck|stance|affection/i.test(e.props.name)).length, 0, '表单无名格/评分控件');
  assert.equal(groups().length, 8); assert.equal(all(el, (e) => e.type === 'h1').length, 1); assert.equal(btn(el, '返回首页').props.className, 'pl-home', '后批页顶部有返回首页');
  assert.equal(find(el, (e) => e.props && e.props.className === 'perch-set-group perch-set-health'), null, '维护自检已拆出设置页');
  const inner = byC(el, 'perch-inner')[0];
  assert.ok(!text(inner).includes('自检') && !text(inner).includes('重新检查') && !text(inner).includes('求助步骤'), '设置主体不含自检区');
  assert.equal(find(inner, (e) => e.type === 'button' && ['重新检查', '求助步骤', '确认重启'].includes(text(e.props.children))), null);
  assert.ok(!calls.some((c) => ['/perch/api/health', '/perch/api/restart', '/perch/api/restart-status', '/perch/api/help'].includes(c.path)), '设置页不拉自检/重启/求助');
});

test('便利贴：两栏留言卡/读过栏/读过了移入并 POST/查看出处切换/说明齐全/空态', async () => {
  const calls = [], B = boot(mk({}, calls)); let el = await enter(B, ['便利贴']);
  const t = text(el);
  for (const s of ['只读留言', '没有正在进行的对话时，她留给你的话会出现在这里。', '她留给你的话，内容直接来自账本，不在这里改写。', '这和投递到 QQ 的话不同', '这里显示的是没有活跃对话时留下的留言', '来源：账本记录 · 留言', '状态：还没读', '仅显示部分原文', '显示与消失', '显示条件', '读过标记', '何时消失', '已读状态保存在本地 notes-read.json，关闭页面或重启后仍然保留', '已读状态记在本地 notes-read.json，重启后保留']) assert.ok(t.includes(s), s);
  assert.ok(!t.includes('只在这次打开页面期间暂存') && !t.includes('不写硬盘。') && t.includes('不写账本、不写硬盘'), '不再声称读过状态是临时/不落盘的');
  assert.ok(!t.includes('perch_say') && !t.includes('owner') && !t.includes('留话 /') && t.includes('没有正在进行的对话时，她留给你的话会出现在这里；查询结果不再符合时消失。'), '便利贴页面不出现技术字段字样且说明为自然语言');
  const grid = byC(el, 'lt-notes-grid')[0]; assert.ok(grid && all(grid, (e) => e.type === 'section' && hasC(e, 'perch-notes-new')).length === 1 && all(grid, (e) => e.type === 'aside' && hasC(e, 'perch-notes-read')).length === 1, '留言在左、读过栏在右');
  assert.equal(all(el, (e) => e.type === 'button' && text(e.props.children) === '读过了').length, 2);
  assert.ok(text(byC(el, 'perch-notes-read')[0]).includes('已经读过的话') && !text(byC(el, 'perch-notes-read')[0]).includes('第一条'));
  btn(el, '查看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(text(el).includes('出处：她说的话 · 时间未知') && btn(el, '收起出处'), '展开出处为可读来源与时间');
  for (const bad of ['kind=', 'ts=', 'type=', 'action=', 'T1', 'utterance']) assert.ok(!text(el).includes(bad), bad);
  btn(el, '收起出处').props.onClick(); el = B.render(); assert.ok(btn(el, '查看出处') && !text(el).includes('出处：她说的话'));
  btn(el, '读过了').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(calls.some((c) => c.url === '/perch/api/owner-notes/read' && c.method === 'POST' && c.body.id === 'n1'));
  assert.ok(text(byC(el, 'perch-notes-read')[0]).includes('第一条') && all(el, (e) => e.type === 'button' && text(e.props.children) === '读过了').length === 1, '读过移入右栏');
  assert.ok(!text(el).includes('未读'), '守门词');
  const empty = await enter(boot(mk({}, [], { notes: [], read: [] })), ['便利贴']);
  assert.ok(text(empty).includes('当前没有待看的便利贴') && text(empty).includes('这次还没有读过留言'), '空态');
});

test('主动查阅私聊：页头/筛选卡/结果与查看记录表/只读不变/无权门禁不渲染表单', async () => {
  const calls = [], B = boot(mk({}, calls)); let el = await enter(B, ['设置', '主动查阅私聊']);
  let t = text(el);
  for (const s of ['主人专用 · 只读', '主动查阅私聊', '可信宿主权限校验', '单独的只读查阅区', '筛选记录', '执行查询后记录本次查阅元数据，不记录正文。', '查阅结果', '正文不进入记忆', '查看记录', '记录保留 90 天，只记时间、筛选条件和结果条数。', '仅主人可看', '填好条件后点「查看」']) assert.ok(t.includes(s), s);
  assert.equal(all(el, (e) => e.type === 'input').length, 4); for (const k of ['from', 'to', 'person', 'keyword']) assert.ok(find(el, (e) => e.type === 'input' && e.props.name === k), k);
  assert.ok(byC(el, 'lt-dm-field').length === 4 && byC(el, 'lt-dm-act')[0]);
  btn(el, '查看').props.onClick(); el = B.render(); await B.settle(); el = B.render(); t = text(el);
  const reads = calls.filter((c) => c.path === '/perch/api/owner-dm' || c.path === '/perch/api/owner-dm/audit');
  assert.ok(reads.length > 0 && reads.every((c) => c.method === 'GET'), '查询全过程只读：仅 GET 私聊与审计'); assert.ok(calls.find((c) => c.path === '/perch/api/owner-dm').url === '/perch/api/owner-dm');
  const row = byC(el, 'perch-dm-item')[0]; assert.ok(row && hasC(find(row, (e) => e.type === 'p'), 'perch-dm-meta') && byC(row, 'perch-dm-person')[0] && byC(row, 'perch-dm-body')[0], '结果行 时间/人物/正文');
  assert.ok(byC(el, 'lt-dm-thead').length === 1 && byC(el, 'lt-dm-ahead').length === 1 && text(byC(el, 'lt-dm-ahead')[0]).includes('查看时间') && text(byC(el, 'lt-dm-ahead')[0]).includes('筛选条件') && text(byC(el, 'lt-dm-ahead')[0]).includes('结果条数'));
  const rec = find(el, (e) => e.type === 'li' && e.props.className === 'perch-dm-audit-item'); assert.ok(rec && text(rec).includes('关键词：你好') && text(rec).includes('结果 2 条') && btn(rec, '删除'), '查看记录只含时间/筛选/条数');
  assert.ok(t.includes('共 1 条，已加载 1 条') && t.includes('私聊正文原样') && !t.includes('x1'));
  const gEl = await enter(boot(mk({ '/perch/api/owner-dm/audit': () => J({ ok: false, reason: 'forbidden' }, 403) }, [])), ['设置', '主动查阅私聊']);
  const gt = text(gEl); assert.ok(byC(gEl, 'lt-gate').length === 1 && gt.includes('现在不能看这些') && !gt.includes('forbidden') && !gt.includes('筛选记录') && all(gEl, (e) => e.type === 'input').length === 0 && !btn(gEl, '查看'), '无权态走门禁，不渲染筛选与结果');
});

test('关于与反馈：大引文/反馈通道与「不会自动发送」/QQ 与 GitHub 配置显示、未配置禁用/不包含清单/原理卡/草稿表单保留', async () => {
  const calls = [], B = boot(mk({}, calls)); let el = await enter(B, ['设置', '关于与反馈']); await B.settle(); el = B.render();
  const t = text(el);
  for (const s of ['项目说明与反馈', '关于与反馈', '项目现状 · 反馈入口', '她不是从一份设定开始，', '而是从一起经历过的日子里慢慢长出来。', '反馈通道', '不会自动发送', '诊断包由你预览、确认并导出。', '诊断包预览与导出', 'QQ 群', 'GitHub issue', '诊断包明确不包含', '账本、对话正文、登录凭据、私聊内容与查看记录', '她怎么长', '账本保存她经历过的事。派生层整理记忆与出处；权限层决定哪些内容可见', '记忆让她保持连续', '项目现在是什么', '当前：DSH 插件', '方向：独立运行', '版本与链接', '版本 0.2.0', '系统：win32 · x64 · Node v24', '生成反馈链接', '标题和说明都要填', '公开可见']) assert.ok(t.includes(s), s);
  assert.equal(byC(el, 'lt-hero').length, 1); assert.ok(byC(el, 'lt-pills').length === 1 && byC(el, 'lt-pill').length === 3);
  const dg = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-dg'); const dgt = text(dg);
  assert.ok(dgt.includes('反馈通道') && dgt.includes('不会自动发送') && btn(dg, '预览') && btn(dg, '导出到本地').props.disabled === true, '通道默认不可导出');
  const fa = (d) => all(d, (e) => e.type === 'a' && hasC(e, 'lt-linkbtn'));
  assert.deepEqual(fa(dg).map((a) => [text(a), a.props.href, a.props.target, a.props.rel]), [['打开 QQ 群', LINKS.qqGroup, '_blank', 'noreferrer'], ['准备 issue', LINKS.githubIssue, '_blank', 'noreferrer']]);
  const info = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-info-card'); assert.equal(all(info, (e) => e.type === 'a').length, 4, '版本与链接仍由配置驱动，另有 GitHub Star 入口');
  const star = all(info, (e) => e.type === 'a').find((a) => text(a).includes('Star'));
  assert.ok(star && star.props.href === 'https://github.com/acme/perch' && star.props.target === '_blank' && star.props.rel === 'noreferrer');
  assert.ok(!calls.some((c) => /api\.github|githubusercontent/.test(c.url)), 'Star 入口不联网拉取数据');
  btn(dg, '预览').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(calls.some((c) => c.path === '/perch/api/diagnostic-preview' && c.method === 'GET') && !calls.some((c) => c.path === '/perch/api/diagnostic-export'), '预览只读、不自动导出');
  const dg2 = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-dg'); assert.ok(text(dg2).includes('诊断包') && text(dg2).includes('排除项：账本') && text(dg2).includes('先预览') === false && btn(dg2, '导出到本地').props.disabled === false);
  const fb = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-fbcard'); assert.ok(btn(fb, '生成反馈链接').props.disabled === true, '空表单不发请求');
  const nb = await enter(boot(mk({}, [], { about: { version: '0.3.0', versionLabel: '版本 0.3.0', system: { os: 'linux' }, links: {} } })), ['设置', '关于与反馈']);
  const nbt = text(nb), off = byC(nb, 'lt-linkbtn-off');
  assert.ok(off.length === 2 && off.every((b) => b.type === 'button' && b.props.disabled === true) && byC(nb, 'lt-linkbtn').length === 2, '未配置时两入口以禁用态呈现，不伪造链接');
  assert.deepEqual(off.map((b) => text(b)), ['打开 QQ 群 · 未配置', '准备 issue · 未配置']); assert.equal(all(nb, (e) => e.type === 'a').length, 0); assert.ok(nbt.includes('版本 0.3.0') && nbt.includes('不会自动发送'));
});
