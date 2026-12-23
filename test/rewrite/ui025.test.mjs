import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0));
const J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const defer = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const hasC = (e, c) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const byC = (el, c) => all(el, (e) => hasC(e, c));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const two = (n) => (n < 10 ? '0' : '') + n;
const fmtLocal = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); };
const stripBadge = (s) => s.replace(/(可改|只读|固定)$/, '');
const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({}).settings;
const NOTES = [
  { id: 'n1', ts: '2026-12-16T10:00:00.000Z', refs: ['s-her', 's-owner', 's-other', 's-world', 's-system', 's-type', 's-channel', 's-unknown', 's-badts', 's-nosrc'], qualifies: true },
  { id: 'n2', ts: '2026-12-15T10:00:00.000Z', refs: [], qualifies: true },
  { id: 'n3', ts: '2026-12-14T10:00:00.000Z', refs: [], qualifies: true },
];
const BODIES = { n1: '第一条\n原样', n2: '已经读过的话', n3: '待看的第三条' };
const SOURCES = {
  's-her': { id: 's-her', ts: '2026-12-16T09:05:00.000Z', type: 'utterance', action: 'say', source: { kind: 'her' }, refs: [] },
  's-owner': { id: 's-owner', ts: '2026-12-16T09:06:00.000Z', type: 'heard', action: 'hear', source: { kind: 'owner' }, refs: [] },
  's-other': { id: 's-other', ts: '2026-12-16T09:07:00.000Z', type: 'heard', action: 'hear', source: { kind: 'other' }, refs: [] },
  's-world': { id: 's-world', ts: '2026-12-16T09:08:00.000Z', type: 'see', action: 'see', source: { kind: 'world' }, refs: [] },
  's-system': { id: 's-system', ts: '2026-12-16T09:09:00.000Z', type: 'leave', action: 'leave', source: { kind: 'system' }, refs: [] },
  's-type': { id: 's-type', ts: '2026-12-16T09:10:00.000Z', type: 'heard', action: null, source: { kind: 'chat', type: 'heard' }, refs: [] },
  's-channel': { id: 's-channel', ts: '2026-12-16T09:11:00.000Z', type: 'message', action: null, source: { channel: 'qq' }, refs: [] },
  's-unknown': { id: 's-unknown', ts: null, type: 'mystery', action: 'mystery', source: { kind: 'mystery', type: 'mystery', channel: 'mystery' }, refs: [] },
  's-badts': { id: 's-badts', ts: 'not-a-time', type: 'utterance', action: 'say', source: { kind: 'her' }, refs: [] },
  's-nosrc': { id: 's-nosrc', ts: null, type: null, action: null, source: null, refs: [] },
};
const ALIASES = { '阿青': 'p-77', '小青': 'p-77', '老周': 'p-88' };
const DM_ITEMS = [
  { id: 'ev-raw-1', ts: '2026-12-16T10:00:00.000Z', personRef: 'p-77', body: '第一条私聊正文', source: { kind: 'her' }, refs: ['ref-raw'] },
  { id: 'ev-raw-2', ts: '2026-12-16T11:00:00.000Z', personRef: 'p-88', body: '第二条私聊正文' },
  { id: 'ev-raw-3', ts: '2026-12-16T12:00:00.000Z', personRef: 'p-missing', body: '第三条正文' },
];
const AUDIT = [
  { index: 0, at: '2026-12-16T08:00:00.000Z', filters: { keyword: '你好' }, resultCount: 2, body: '审计里不该出现的正文', summary: '审计摘要不该出现', quote: '审计引用不该出现', ref: 'ev-raw-9', eventId: 'ev-raw-9' },
  { index: 1, at: '2026-12-15T08:00:00.000Z', filters: { from: '2026-12-01', person: 'p-77' }, resultCount: 3 },
  { index: 2, at: '2026-12-14T08:00:00.000Z', filters: {}, resultCount: 0 },
];
const LINKS = { repo: 'https://github.com/acme/perch', githubIssue: 'https://github.com/acme/perch/issues', qqGroup: 'https://example.test/qq' };
const ABOUT = { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32', arch: 'x64', node: 'v24' }, links: LINKS };
const PREVIEW = { fields: [{ key: 'version', category: '版本', sizeBytes: 5, present: true }], included: ['version'], excluded: ['accounts', 'ledger'], redactedLogs: ['line-1 [隐藏]'], sizeBytes: 2048, generatedAt: '2026-12-16T00:00:00.000Z' };
function makeServer(o = {}, calls = []) {
  const read = (o.read || ['n2']).slice();
  const notes = o.notes || NOTES, bodies = o.bodies || BODIES, sources = o.sources || SOURCES;
  const dmItems = o.dmItems === undefined ? DM_ITEMS : o.dmItems;
  let audit = JSON.parse(JSON.stringify(o.audit === undefined ? AUDIT : o.audit));
  const about = o.about === undefined ? ABOUT : o.about, preview = o.preview === undefined ? PREVIEW : o.preview;
  const over = o.over || {};
  const catalogBody = () => {
    if (o.catalog !== undefined) return o.catalog;
    return { ok: true, people: [{ personId: 'p-77', lastTs: null }, { personId: 'p-88', lastTs: null }], aliases: o.aliases === undefined ? ALIASES : o.aliases, impressions: [], self: { statements: [], boundaries: [], milestones: [] } };
  };
  return async (url, opt) => {
    const p = String(url).split('?')[0];
    const c = { url: String(url), path: p, method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined };
    calls.push(c);
    if (over[p]) return over[p](c);
    if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    if (p === '/perch/api/host-compat') return J({ ok: true, compatible: true, missing: [] });
    if (p === '/perch/api/settings') return J(c.method === 'POST' ? { ok: true, settings: SETTINGS, hasAccessToken: false } : { ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false });
    if (p === '/perch/api/login/status') return J({ ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } });
    if (p === '/perch/api/qq-status') return J({ ok: true, status: { connected: true } });
    if (p === '/perch/api/assets-status') return J({ ok: true, items: [] });
    if (p === '/perch/api/stickers') return J({ ok: true, items: [], rules: { limit: 300, idleDays: 30 } });
    if (p === '/perch/api/about') return J({ ok: true, info: about });
    if (p === '/perch/api/owner-notes') return J({ ok: true, notes, read: read.slice() });
    if (p === '/perch/api/owner-notes/read') { const id = c.body && c.body.id; if (!read.includes(id)) read.push(id); return J({ ok: true, read: read.slice() }); }
    if (p === '/perch/api/bodies') { const ids = (new URL('http://x' + c.url).searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => id in bodies).map((id) => ({ id, body: bodies[id], truncated: id === 'n1' })), missing: [] }); }
    if (p === '/perch/api/sources') { const ids = (new URL('http://x' + c.url).searchParams.get('ids') || '').split(',').filter(Boolean); return J({ ok: true, items: ids.filter((id) => id in sources).map((id) => sources[id]), missing: ids.filter((id) => !(id in sources)) }); }
    if (p === '/perch/api/catalog') return J(catalogBody());
    if (p === '/perch/api/owner-dm/audit') {
      if (c.method === 'DELETE') {
        const b = c.body || {}; let removed = 0;
        if (b.all === true) { removed = audit.length; audit = []; }
        else if (Array.isArray(b.indexes)) { const before = audit.length; audit = audit.filter((r) => !b.indexes.includes(r.index)); removed = before - audit.length; }
        return J({ ok: true, removed, kept: audit.length });
      }
      return J({ ok: true, records: audit.slice(), total: audit.length });
    }
    if (p === '/perch/api/owner-dm') return J({ ok: true, items: dmItems, count: dmItems.length, cursor: null });
    if (p === '/perch/api/diagnostic-preview') return J({ ok: true, preview });
    return J({ ok: false, reason: 'x' }, 404);
  };
}
function boot(fetchImpl) {
  let captured; const els = [], late = { n: 0 };
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { if (st.dead) late.n += 1; st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; },
    useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type); let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0, dead: false }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); st.dead = true; states.delete(t); } return out; };
  const settle = async (n = 12) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, late: () => late.n, css: () => els.map((e) => e.textContent).join('') };
}
async function enter(B, labels) {
  let el = B.render(); await B.settle(); el = B.render();
  for (const label of labels) {
    const b = btn(el, label); assert.ok(b, label); b.props.onClick(); el = B.render(); await B.settle(); el = B.render();
  }
  return el;
}
const fieldRow = (el, label) => find(el, (e) => e.type === 'label' && hasC(e, 'perch-set-field') && byC(e, 'lt-label').some((x) => stripBadge(text(x)) === label));
const roRow = (el, label) => find(el, (e) => hasC(e, 'perch-set-ro') && byC(e, 'lt-label').some((x) => stripBadge(text(x)) === label));

test('静态：禁词清零、便利贴不再含旧技术出处/技术字段、新文案与只读目录调用在位', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', '关系评分', '性格', 'perch_say', 'innerHTML', 'dangerouslySetInnerHTML', 'localStorage', 'window.open', 'http://', 'https://']) assert.ok(!client.includes(bad), bad);
  const notesRegion = client.slice(client.indexOf('function notesCard('), client.indexOf('function DmView('));
  assert.ok(notesRegion.length > 1000);
  for (const bad of ['perch_say', 'owner', 'relSrcLine', 'kind=', 'ts=', 'type=', 'action=']) assert.ok(!notesRegion.includes(bad), '便利贴呈现层不出现 ' + bad);
  assert.ok(client.includes('function relSrcLine(src)'), '关系/记忆状态页的出处 helper 保持原样；调用点由 ui-024 可读化，不在本卡范围');
  for (const s of ['模型由 DSH 管理。', '这里没有人格设置', '分钟', '没有正在进行的对话时，她留给你的话会出现在这里。', '没有正在进行的对话时，她留给你的话会出现在这里；查询结果不再符合时消失。', '未命名人物', '时间未知', '账本记录']) assert.ok(client.includes(s), s);
  assert.ok(client.includes('api.fetchCatalog()'));
});

test('设置：强调条只留两句、两字段按 label 显示「分钟」、保存值与请求不变；任意 key fixture 同样识别', async () => {
  const calls = [], B = boot(makeServer({}, calls)); let el = await enter(B, ['设置']);
  const callout = byC(el, 'lt-callout')[0];
  assert.ok(callout && hasC(callout, 'gold'));
  assert.equal(text(find(callout, (e) => e.type === 'strong')), '这里没有人格设置');
  assert.equal(text(find(callout, (e) => e.type === 'p')), '模型由 DSH 管理。');
  const st = text(el);
  for (const bad of ['关系评分', '评分', '性格']) assert.ok(!st.includes(bad), bad);
  for (const s of ['这里没有人格设置', '模型由 DSH 管理。']) assert.ok(st.includes(s), s);
  const minuteUnits = (root) => byC(root, 'lt-unit').filter((e) => text(e) === '分钟');
  assert.equal(minuteUnits(el).length, 2);
  assert.deepEqual(byC(el, 'lt-unit').filter((e) => text(e) !== '分钟').map((e) => text(e)), ['至', '至', '至'], '成对时间字段的「至」单位不受影响');
  const gap = fieldRow(el, '两次最少间隔'), active = fieldRow(el, '主人活动窗');
  assert.ok(gap && active, '两个字段按 label 找到');
  for (const [row, name, val] of [[gap, 'day.minGapMin', '45'], [active, 'day.ownerActiveWindowMin', '30']]) {
    const units = byC(row, 'lt-unit'); assert.equal(units.length, 1); assert.equal(text(units[0]), '分钟');
    const inputs = all(row, (e) => e.type === 'input'); assert.equal(inputs.length, 1);
    assert.equal(inputs[0].props.name, name); assert.equal(inputs[0].props.type, 'number'); assert.equal(inputs[0].props.value, val);
    const ctl = byC(row, 'lt-control')[0]; assert.ok(ctl.props.children.some((c) => c && hasC(c, 'lt-unit')), '单位紧邻控件');
  }
  for (const other of ['每天最多醒几次', '晚间总结', '每天刷几次（合并）']) { const r = fieldRow(el, other); assert.ok(r, other); assert.equal(byC(r, 'lt-unit').length, 0, other + ' 不显示分钟'); }
  all(gap, (e) => e.type === 'input')[0].props.onChange({ target: { value: '60' } }); el = B.render();
  all(active, (e) => e.type === 'input')[0].props.onChange({ target: { value: '40' } }); el = B.render();
  assert.ok(text(byC(el, 'lt-callout')[0]).includes('模型由 DSH 管理。'));
  const day = find(el, (e) => e.type === 'section' && e.props.className === 'perch-set-group perch-set-day');
  btn(day, '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const post = calls.filter((c) => c.path === '/perch/api/settings' && c.method === 'POST').pop();
  assert.ok(post, '保存仍发 POST /perch/api/settings');
  const openKeys = SCHEMA.groups.find((g) => g.id === 'day').fields.filter((f) => f.fixed !== true && f.readOnly !== true).map((f) => 'day.' + f.key).sort();
  assert.deepEqual(Object.keys(post.body).sort(), openKeys);
  assert.equal(post.body['day.minGapMin'], 60); assert.equal(post.body['day.ownerActiveWindowMin'], 40);
  assert.equal(post.body['day.wakesPerDay'], 4); assert.equal(post.body['day.windowStart'], '08:00'); assert.equal(post.body['day.eveningSummary'], true);
  const dayAfter = find(el, (e) => e.type === 'section' && e.props.className === 'perch-set-group perch-set-day');
  assert.ok(text(dayAfter).includes('已保存')); assert.deepEqual(text(find(dayAfter, (e) => hasC(e, 'lt-saved'))), '已保存'); assert.ok(text(dayAfter).includes('分钟'));
  assert.equal(minuteUnits(el).length, 2);

  const customSchema = { groups: [{ id: 'day', label: '她的一天', fields: [
    { key: 'anyGapKey', label: '两次最少间隔', type: 'int', default: 12, min: 1, max: 720 },
    { key: 'anyWindowKey', label: '主人活动窗', type: 'int', default: 25, min: 1, max: 240 },
    { key: 'anyOtherKey', label: '每天最多醒几次', type: 'int', default: 4, min: 0, max: 4 },
    { key: 'anyReadonlyKey', label: '主人活动窗', type: 'int', default: 9, readOnly: true },
    { key: 'anyBoolKey', label: '晚间总结', type: 'bool', default: true },
  ] }] };
  const customSettings = { day: { anyGapKey: 12, anyWindowKey: 25, anyOtherKey: 4, anyBoolKey: true, anyReadonlyKey: 9 } };
  const calls2 = [];
  const custom = makeServer({ over: { '/perch/api/settings': (c) => J(c.method === 'POST' ? { ok: true, settings: customSettings, hasAccessToken: false } : { ok: true, schema: customSchema, settings: customSettings, hasAccessToken: false }) } }, calls2);
  const B2 = boot(custom); let e2 = await enter(B2, ['设置']);
  const g2 = fieldRow(e2, '两次最少间隔'), a2 = fieldRow(e2, '主人活动窗'), o2 = fieldRow(e2, '每天最多醒几次');
  assert.ok(g2 && a2 && o2);
  assert.equal(byC(g2, 'lt-unit')[0] && text(byC(g2, 'lt-unit')[0]), '分钟');
  assert.equal(byC(a2, 'lt-unit')[0] && text(byC(a2, 'lt-unit')[0]), '分钟');
  assert.equal(byC(o2, 'lt-unit').length, 0);
  const ro = roRow(e2, '主人活动窗');
  assert.ok(ro, '同 label 的只读行也带单位'); assert.equal(text(byC(ro, 'lt-unit')[0]), '分钟'); assert.equal(byC(ro, 'lt-ro-val')[0] && text(byC(ro, 'lt-ro-val')[0]), '9');
  const gi = find(g2, (e) => e.type === 'input' && e.props.name === 'day.anyGapKey'), ai = find(a2, (e) => e.type === 'input' && e.props.name === 'day.anyWindowKey');
  assert.ok(gi && ai, '任意 key 仍按 schema 渲染输入'); assert.equal(gi.props.value, '12'); assert.equal(ai.props.value, '25');
  gi.props.onChange({ target: { value: '77' } }); e2 = B2.render(); find(fieldRow(e2, '主人活动窗'), (e) => e.type === 'input').props.onChange({ target: { value: '33' } }); e2 = B2.render();
  const day2 = find(e2, (e) => e.type === 'section' && e.props.className === 'perch-set-group perch-set-day');
  btn(day2, '保存').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  const p2 = calls2.filter((c) => c.path === '/perch/api/settings' && c.method === 'POST').pop();
  assert.ok(p2); assert.deepEqual(Object.keys(p2.body).sort(), ['day.anyBoolKey', 'day.anyGapKey', 'day.anyOtherKey', 'day.anyWindowKey']);
  assert.equal(p2.body['day.anyGapKey'], 77); assert.equal(p2.body['day.anyWindowKey'], 33); assert.equal(p2.body['day.anyOtherKey'], 4); assert.equal(p2.body['day.anyBoolKey'], true);
});

test('便利贴：页头自然语言、无技术字样；展开出处为可读来源+时间，多种来源/未知回退且不露原始字段', async () => {
  const calls = [], B = boot(makeServer({}, calls)); let el = await enter(B, ['便利贴']);
  let t = text(el);
  assert.equal(text(find(el, (e) => hasC(e, 'lt-head-mark'))), '没有正在进行的对话时，她留给你的话会出现在这里。');
  for (const s of ['只读留言', '便利贴', '她留给你的话，内容直接来自账本，不在这里改写。', '没有正在进行的对话时，她留给你的话会出现在这里。', '这和投递到 QQ 的话不同', '来源：账本记录 · 留言', '状态：还没读', '仅显示部分原文', '显示与消失', '显示条件', '读过标记', '何时消失', '没有正在进行的对话时，她留给你的话会出现在这里；查询结果不再符合时消失。', '已读状态保存在本地 notes-read.json，关闭页面或重启后仍然保留', '已读状态记在本地 notes-read.json，重启后保留']) assert.ok(t.includes(s), s);
  for (const bad of ['perch_say', 'owner', '留话 /', 'kind=', 'ts=', 'type=', 'action=', 'personRef']) assert.ok(!t.includes(bad), bad);
  btn(el, '查看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const srcLines = byC(el, 'lt-src').map((e) => text(e));
  assert.equal(srcLines.length, 10);
  const expect = [
    '出处：她说的话 · ' + fmtLocal('2026-12-16T09:05:00.000Z'),
    '出处：主人说过的话 · ' + fmtLocal('2026-12-16T09:06:00.000Z'),
    '出处：别人说过的话 · ' + fmtLocal('2026-12-16T09:07:00.000Z'),
    '出处：外面看到的事 · ' + fmtLocal('2026-12-16T09:08:00.000Z'),
    '出处：账本记录 · ' + fmtLocal('2026-12-16T09:09:00.000Z'),
    '出处：听到的话 · ' + fmtLocal('2026-12-16T09:10:00.000Z'),
    '出处：QQ 里的记录 · ' + fmtLocal('2026-12-16T09:11:00.000Z'),
    '出处：账本记录 · 时间未知',
    '出处：她说的话 · 时间未知',
    '出处：账本记录 · 时间未知',
  ];
  for (const s of expect) assert.ok(srcLines.includes(s), s + ' in ' + JSON.stringify(srcLines));
  const expanded = text(el);
  for (const bad of ['kind=', 'ts=', 'type=', 'action=', 'personRef', 's-her', 's-owner', 's-unknown', 's-nosrc', '2026-12-16T09:', 'not-a-time', 'mystery', 'utterance', 'q-']) assert.ok(!expanded.includes(bad), bad);
  assert.ok(btn(el, '收起出处'));
  const srcCalls = () => calls.filter((c) => c.path === '/perch/api/sources');
  assert.equal(srcCalls().length, 1); assert.equal(srcCalls()[0].method, 'GET');
  assert.ok(srcCalls()[0].url.startsWith('/perch/api/sources?ids='));
  btn(el, '收起出处').props.onClick(); el = B.render();
  assert.ok(btn(el, '查看出处') && !text(el).includes('出处：她说的话'));
  btn(el, '查看出处').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(srcCalls().length, 1, '收起/再展开不重复请求，出处缓存仍在');
  assert.equal(byC(el, 'lt-src').length, 10);
  assert.ok(text(el).includes('仅显示部分原文'));
  btn(el, '读过了').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const reads = calls.filter((c) => c.path === '/perch/api/owner-notes/read');
  assert.equal(reads.length, 1); assert.equal(reads[0].method, 'POST'); assert.deepEqual(reads[0].body, { id: 'n1' });
  const readCol = byC(el, 'perch-notes-read')[0], newCol = byC(el, 'perch-notes-new')[0];
  assert.ok(text(readCol).includes('第一条\n原样') && text(readCol).includes('仅显示部分原文'));
  assert.ok(text(newCol).includes('待看的第三条') && !text(newCol).includes('第一条'));
  assert.equal(all(readCol, (e) => e.type === 'button' && text(e.props.children) === '读过了').length, 0);
  assert.ok(calls.filter((c) => !['/perch/api/owner-notes/read'].includes(c.path)).every((c) => c.method === 'GET'), '展开出处/读过了全程只读；读过了走既有 POST');
});

test('便利贴：正在找/失败/空态原样，失败不显示技术原因', async () => {
  const d = defer();
  const one = [{ id: 'n1', ts: '2026-12-16T10:00:00.000Z', refs: ['s1'], qualifies: true }];
  const B = boot(makeServer({ notes: one, read: [], bodies: { n1: '唯一一条' }, over: { '/perch/api/sources': () => d.p } }));
  let el = await enter(B, ['便利贴']);
  btn(el, '查看出处').props.onClick(); el = B.render();
  assert.ok(text(el).includes('正在找出处…'));
  d.resolve(J({ ok: true, items: [], missing: ['s1'] })); await B.settle(); el = B.render();
  assert.ok(text(el).includes('出处没取到') && btn(el, '收起出处'));
  const B2 = boot(makeServer({ notes: one, read: [], bodies: { n1: '唯一一条' }, over: { '/perch/api/sources': () => J({ ok: false, reason: 'io-reason' }, 500) } }));
  let e2 = await enter(B2, ['便利贴']); btn(e2, '查看出处').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  assert.ok(text(e2).includes('出处没取到') && !text(e2).includes('io-reason'));
  const empty = await enter(boot(makeServer({ notes: [], read: [] })), ['便利贴']);
  assert.ok(text(empty).includes('当前没有待看的便利贴') && text(empty).includes('这次还没有读过留言'));
});

test('主动查阅私聊：结果/审计筛选人物用授权显示名，缺失为未命名人物，可见文本不含 personRef/原始事件 ID；审计忽略正文类字段', async () => {
  const calls = [], B = boot(makeServer({}, calls)); let el = await enter(B, ['设置', '主动查阅私聊']);
  let t = text(el);
  assert.ok(t.includes('人物：阿青/小青'), '首屏审计里 personRef 已映射授权显示名');
  for (const bad of ['p-77', 'p-88', 'person:']) assert.ok(!t.includes(bad), bad);
  const person = find(el, (e) => e.type === 'input' && e.props.name === 'person'); assert.ok(person);
  person.props.onChange({ target: { value: 'p-77' } }); el = B.render();
  btn(el, '查看').props.onClick(); el = B.render(); await B.settle(); el = B.render(); t = text(el);
  const q = calls.find((c) => c.path === '/perch/api/owner-dm');
  assert.ok(q && q.method === 'GET'); assert.ok(q.url.includes('person=p-77'), '查询参数仍使用原始 personRef');
  for (const s of ['人物：阿青/小青', '人物：老周', '人物：未命名人物', '第一条私聊正文', '第二条私聊正文', '第三条正文', '共 3 条，已加载 3 条']) assert.ok(t.includes(s), s);
  for (const bad of ['p-77', 'p-88', 'p-missing', 'ev-raw-1', 'ev-raw-2', 'ev-raw-3', 'ref-raw', 'person:', '人物：p-']) assert.ok(!t.includes(bad), bad);
  assert.ok(!/人物：(p-|ev-)/.test(t));
  const auditLis = all(el, (e) => e.type === 'li' && hasC(e, 'perch-dm-audit-item'));
  assert.equal(auditLis.length, 3);
  const at = auditLis.map(text).join('\n');
  for (const s of ['关键词：你好', '从：2026-12-01', '人物：阿青/小青', '结果 2 条', '结果 3 条', '结果 0 条', '未筛选']) assert.ok(at.includes(s), s);
  for (const bad of ['审计里不该出现的正文', '审计摘要不该出现', '审计引用不该出现', 'ev-raw-9', '审计摘要', '审计引用', 'body', 'summary', 'quote', 'eventId', 'ref']) assert.ok(!at.includes(bad), bad);
  for (const s of ['主人专用 · 只读', '单独的只读查阅区', '记录保留 90 天，只记时间、筛选条件和结果条数。', '仅主人可看', '只记时间、筛选条件和结果条数', '删除全部', '查看记录']) assert.ok(t.includes(s), s);
  const ro = calls.filter((c) => c.method !== 'GET');
  assert.equal(ro.length, 0, '查看阶段只有 GET（owner-dm/audit/catalog 等授权只读）');
  const auditReads = calls.filter((c) => c.path === '/perch/api/owner-dm/audit' && c.method === 'GET').length;
  assert.ok(auditReads >= 2, '进入 + 查询成功各读一次审计');
  const catalogReads = calls.filter((c) => c.path === '/perch/api/catalog');
  assert.equal(catalogReads.length, 1, '目录只读一次'); assert.equal(catalogReads[0].method, 'GET');
  const del = all(auditLis[0], (e) => e.type === 'button' && text(e.props.children) === '删除')[0]; assert.ok(del);
  del.props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const dels = calls.filter((c) => c.method === 'DELETE');
  assert.equal(dels.length, 1); assert.equal(dels[0].path, '/perch/api/owner-dm/audit'); assert.deepEqual(dels[0].body, { indexes: [0] });
  t = text(el);
  const audit2 = all(el, (e) => e.type === 'li' && hasC(e, 'perch-dm-audit-item'));
  assert.equal(audit2.length, 2); assert.ok(text(el).includes('人物：阿青/小青'));
  for (const bad of ['p-77', '审计里不该出现的正文', 'ev-raw-1']) assert.ok(!t.includes(bad), bad);
  btn(el, '删除全部').props.onClick(); el = B.render();
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 1, '删除全部仍需二次确认');
  assert.ok(text(el).includes('再点一次确认删除全部查看记录') && btn(el, '确认删除全部'));
});

test('主动查阅私聊：目录 denied/失败/迟到不阻塞，按「未命名人物」降级且不改 DM 门禁；卸载后迟到不 setState', async () => {
  const B1 = boot(makeServer({ over: { '/perch/api/catalog': () => J({ ok: false, reason: 'forbidden' }, 403) } }));
  let e1 = await enter(B1, ['设置', '主动查阅私聊']);
  btn(e1, '查看').props.onClick(); e1 = B1.render(); await B1.settle(); e1 = B1.render();
  let t = text(e1);
  assert.equal(byC(e1, 'lt-gate').length, 0, '目录 denied 不触发 DM 门禁');
  assert.equal(all(e1, (e) => e.type === 'input').length, 4);
  for (const s of ['第一条私聊正文', '第二条私聊正文', '第三条正文', '人物：未命名人物', '关键词：你好']) assert.ok(t.includes(s), s);
  for (const bad of ['p-77', 'p-88', 'p-missing', '现在不能看这些', 'forbidden']) assert.ok(!t.includes(bad), bad);
  const B2 = boot(makeServer({ over: { '/perch/api/catalog': () => J({ ok: false, reason: 'io' }, 500) } }));
  let e2 = await enter(B2, ['设置', '主动查阅私聊']); btn(e2, '查看').props.onClick(); e2 = B2.render(); await B2.settle(); e2 = B2.render();
  assert.ok(text(e2).includes('人物：未命名人物') && text(e2).includes('第一条私聊正文') && !text(e2).includes('p-77'));
  const dc = defer();
  const B3 = boot(makeServer({ over: { '/perch/api/catalog': () => dc.p } }));
  let e3 = await enter(B3, ['设置', '主动查阅私聊']); btn(e3, '查看').props.onClick(); e3 = B3.render(); await B3.settle(); e3 = B3.render();
  assert.ok(text(e3).includes('第一条私聊正文') && text(e3).includes('人物：未命名人物') && !text(e3).includes('p-77'), '目录未回来不阻塞结果');
  dc.resolve(J({ ok: true, people: [], aliases: ALIASES, impressions: [], self: { statements: [], boundaries: [], milestones: [] } })); await B3.settle(); e3 = B3.render();
  t = text(e3);
  for (const s of ['人物：阿青/小青', '人物：老周']) assert.ok(t.includes(s), s);
  for (const bad of ['p-77', 'p-88', 'p-missing']) assert.ok(!t.includes(bad), bad);
  const dl = defer();
  const B4 = boot(makeServer({ over: { '/perch/api/catalog': () => dl.p } }));
  let e4 = await enter(B4, ['设置', '主动查阅私聊']);
  const nav = find(e4, (e) => e.props && e.props.className === 'pl-nav'); assert.ok(nav);
  find(nav, (e) => e.type === 'button' && text(e.props.children).includes('便利贴')).props.onClick(); e4 = B4.render();
  dl.resolve(J({ ok: true, people: [], aliases: ALIASES, impressions: [], self: { statements: [], boundaries: [], milestones: [] } }));
  await B4.settle(); e4 = B4.render();
  assert.equal(B4.late(), 0, '卸载后迟到的目录响应不 setState');
});

test('关于与反馈：已配置链接可点击、诊断预览/禁用流程与两张原理卡保留', async () => {
  const calls = [], B = boot(makeServer({}, calls)); let el = await enter(B, ['设置', '关于与反馈']);
  const dgCls = 'perch-about-card perch-about-dg';
  let dg = find(el, (e) => e.props && e.props.className === dgCls); assert.ok(dg);
  const links = all(dg, (e) => e.type === 'a' && hasC(e, 'lt-linkbtn'));
  assert.deepEqual(links.map((a) => [text(a), a.props.href, a.props.target, a.props.rel]), [['打开 QQ 群', LINKS.qqGroup, '_blank', 'noreferrer'], ['准备 issue', LINKS.githubIssue, '_blank', 'noreferrer']]);
  const info = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-info-card'); assert.ok(info);
  assert.deepEqual(all(info, (e) => e.type === 'a').map((a) => [text(a), a.props.href]), [['查看更新', LINKS.repo], ['GitHub 反馈', LINKS.githubIssue], ['QQ 群', LINKS.qqGroup], ['去 GitHub 给 perch 点个 Star', 'https://github.com/acme/perch']]);
  assert.equal(btn(dg, '导出到本地').props.disabled, true, '未预览仍禁用导出');
  btn(dg, '预览').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  dg = find(el, (e) => e.props && e.props.className === dgCls);
  const dt = text(dg);
  for (const s of ['反馈通道', '不会自动发送', '诊断包', '排除项：账号、账本', '大小：2.0 KB', '版本：version', '有 · 5 字节', '脱敏日志']) assert.ok(dt.includes(s), s);
  assert.equal(btn(dg, '导出到本地').props.disabled, false);
  assert.equal(calls.filter((c) => c.path === '/perch/api/diagnostic-preview' && c.method === 'GET').length, 1);
  assert.equal(calls.filter((c) => c.path === '/perch/api/diagnostic-export').length, 0, '预览不自动导出');
  const theory = byC(el, 'lt-theory'); assert.equal(theory.length, 2);
  const tt = theory.map(text).join('\n');
  assert.ok(tt.includes('她怎么长') && tt.includes('记忆让她保持连续'));
  const fb = find(el, (e) => e.props && e.props.className === 'perch-about-card perch-about-fbcard'); assert.ok(fb && btn(fb, '生成反馈链接') && btn(fb, '生成反馈链接').props.disabled === true);
  const hero = byC(el, 'lt-hero'); assert.equal(hero.length, 1); assert.ok(text(hero[0]).includes('她不是从一份设定开始，') && text(hero[0]).includes('而是从一起经历过的日子里慢慢长出来。'));
});
