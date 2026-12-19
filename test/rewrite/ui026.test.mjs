import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const defer = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null;
const text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const cls = (e, c) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const byC = (el, c) => all(el, (e) => cls(e, c));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const count = (calls, p) => calls.filter((c) => c.path === p).length;
const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({}).settings, T0 = new Date(2026, 11, 16, 14, 30).getTime();
const mkItems = (patch = {}) => [['panel', '面板'], ['qq', 'QQ 渠道'], ['bilibili', 'B 站'], ['douyin', '抖音'], ['ffmpeg', 'ffmpeg'], ['asr', '语音转写'], ['voiceprint', '声纹']].map(([key, label]) => Object.assign({ key, label, status: 'ok', message: '正常', checkedAt: T0, retryable: false }, patch[key] || {}));
const OK_ITEMS = mkItems(), FAIL_ITEMS = mkItems({ qq: { status: 'fail', message: '桥连接超时', retryable: true } });
const LOGIN_OK = { ok: true, bilibili: { state: 'idle', loggedIn: true }, douyin: { loggedIn: true } }, LOGIN_OFF = { ok: true, bilibili: { loggedIn: false }, douyin: { loggedIn: false } };
const ASSET = (k, ok, detail) => ({ key: k, label: k, available: ok, detail, optional: true });
const ASSETS_OK = { ok: true, items: [ASSET('ffmpeg', true, '随包'), ASSET('asr', true, '可用'), ASSET('voiceprint', true, '可用')] };
const ASSETS_OFF = { ok: true, items: [ASSET('ffmpeg', true, '随包'), ASSET('asr', false, '听不了语音'), ASSET('voiceprint', false, '认不出谁说的')] };
const mk = (over = {}, calls = []) => async (url, opt) => { const c = { url: String(url), path: String(url).split('?')[0], method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined };
  calls.push(c); const p = c.path;
  if (over[p]) return over[p](c);
  if (p === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
  if (p === '/perch/api/host-compat') return J({ ok: true, compatible: true, missing: [] });
  if (p === '/perch/api/settings') return J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false });
  if (p === '/perch/api/health') return J({ ok: true, checkedAt: T0, items: OK_ITEMS });
  if (p === '/perch/api/login/status') return J(LOGIN_OK);
  if (p === '/perch/api/qq-status') return J({ ok: true, status: {} });
  if (p === '/perch/api/assets-status') return J(ASSETS_OK);
  if (p === '/perch/api/stickers') return J({ ok: true, items: [], rules: { limit: 300, idleDays: 30 } });
  if (p === '/perch/api/about') return J({ ok: true, info: { versionLabel: '版本 0.2.0', links: {} } });
  if (p === '/perch/api/help') return J({ ok: true, steps: [] });
  if (p === '/perch/api/diagnostic-preview') return J({ ok: true, preview: { fields: [], excluded: [], redactedLogs: [], sizeBytes: 0 } });
  if (p === '/perch/api/restart') return J({ ok: true, jobId: 'j1', channelId: 'qq', status: 'running', message: '正在重启' });
  if (p === '/perch/api/restart-status') return J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'done', message: '重启好了' } });
  return J({ ok: false, reason: 'not-mocked' }, 404);
};
/* 维护页专用挂载器：假时钟只记录 setTimeout/clearTimeout，advance() 手动触发一次到期回调（等价 fake timers）。 */
function boot(fetchImpl) {
  let captured; const els = [], timers = new Map(); let tid = 0; const s = { lateSet: 0 };
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, setTimeout: (fn, ms) => { timers.set(++tid, { fn, ms }); return tid; }, clearTimeout: (id) => { timers.delete(id); }, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
  const states = new Map(); let cur = null, main = null, rendered = new Set();
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = typeof init === 'function' ? init() : init; return [st.hooks[i], (v) => { if (st.dead) s.lateSet += 1; st.hooks[i] = typeof v === 'function' ? v(st.hooks[i]) : v; }]; },
    useRef(init) { const st = cur, i = st.cursor++; if (!(i in st.hooks)) st.hooks[i] = { current: init }; return st.hooks[i]; }, useEffect(fn, d) { const st = cur; st.pending.push({ i: st.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  const api = (mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } }), main.o.inject().api);
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      rendered.add(el.type); let st = states.get(el.type); if (!st) { st = { hooks: [], prev: [], pending: [], cursor: 0, dead: false }; states.set(el.type, st); }
      cur = st; st.cursor = 0; st.pending = []; const out = el.type(el.props);
      for (const e of st.pending) { const p = st.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); st.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out); }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children); return { type: el.type, props };
  }
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); st.dead = true; states.delete(t); } return out; };
  const settle = async (n = 2) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, css: () => els.map((e) => e.textContent).join(''), lateSet: () => s.lateSet, pending: () => timers.size, advance: async () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } await settle(2); } };
}
async function enterMaint(B) { let el = B.render(); await B.settle(); el = B.render(); btn(el, '设置').props.onClick(); el = B.render(); await B.settle(); el = B.render(); btn(byC(el, 'pl-nav')[0], '04维护与自检').props.onClick(); el = B.render(); await B.settle(); return B.render(); }
const clickNav = (el, label) => { btn(byC(el, 'pl-nav')[0], label).props.onClick(); };
const armed = (el) => { const rc = byC(el, 'lt-recover')[0]; btn(rc, '重启 QQ 渠道').props.onClick(); return byC(el, 'lt-recover')[0]; };

test('重启跟踪：running 多次轮询主按钮禁用；done 显示截断安全文案、停止轮询并同步刷新 health/login/assets 三项', async () => {
  const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/login/status': () => J(LOGIN_OFF), '/perch/api/assets-status': () => J(ASSETS_OFF) };
  let hits = 0; over['/perch/api/restart-status'] = () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: ++hits >= 3 ? 'done' : 'running', message: '重启好了' + 'x'.repeat(250) } });
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  const c = (p) => count(calls, p), base = { h: c('/perch/api/health'), l: c('/perch/api/login/status'), a: c('/perch/api/assets-status') };
  const rc = () => byC(el, 'lt-recover')[0], qb = () => btn(rc(), '重启 QQ 渠道');
  armed(el); el = B.render();
  assert.ok(btn(rc(), '确认重启 QQ 渠道') && btn(rc(), '取消') && c('/perch/api/restart') === 0, '先二次确认，确认前无 POST');
  btn(rc(), '确认重启 QQ 渠道').props.onClick(); el = B.render();
  assert.ok(text(rc()).includes('处理中…') && qb().props.disabled === true, '处理中主按钮禁用');
  await B.settle(); el = B.render();
  assert.equal(c('/perch/api/restart'), 1); assert.deepEqual(calls.find((x) => x.path === '/perch/api/restart').body, { channelId: 'qq' });
  assert.equal(c('/perch/api/restart-status'), 1); assert.equal(calls.find((x) => x.path === '/perch/api/restart-status').url, '/perch/api/restart-status?jobId=j1');
  assert.ok(text(rc()).includes('处理中…') && qb().props.disabled === true && B.pending() === 1, '第 1 次 running 后保持禁用并挂起下一次轮询');
  await B.advance(); el = B.render();
  assert.equal(c('/perch/api/restart-status'), 2); assert.equal(c('/perch/api/restart'), 1, '轮询不重复 POST');
  assert.ok(text(rc()).includes('处理中…') && qb().props.disabled === true && B.pending() === 1, '第 2 次 running 仍在处理中');
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: OK_ITEMS }); over['/perch/api/login/status'] = () => J(LOGIN_OK); over['/perch/api/assets-status'] = () => J(ASSETS_OK);
  await B.advance(); el = B.render();
  const lastStatus = calls.map((x) => x.path).lastIndexOf('/perch/api/restart-status');
  assert.equal(c('/perch/api/restart-status'), 3); assert.equal(hits, 3); assert.equal(B.pending(), 0, 'done 后停止轮询');
  for (const p of ['/perch/api/health', '/perch/api/login/status', '/perch/api/assets-status']) assert.ok(calls.slice(lastStatus + 1).some((x) => x.path === p), 'done 后自动刷新 ' + p);
  assert.deepEqual([c('/perch/api/health'), c('/perch/api/login/status'), c('/perch/api/assets-status')], [base.h + 1, base.l + 1, base.a + 1]);
  const rm = text(byC(rc(), 'lt-restart-msg')[0]);
  assert.ok(rm.startsWith('重启好了') && rm.length === 200 && !text(rc()).includes('处理中…'), '成功文案截 200 且不再处理中');
  assert.equal(byC(el, 'lt-banner').length, 0); assert.equal(text(byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]), '正常');
  assert.ok(text(byC(el, 'lt-check-login')[0]).includes('已登录'));
  assert.deepEqual(byC(byC(el, 'lt-check-assets')[0], 'lt-badge').map(text), ['ffmpeg 可用', 'ASR 可用', '声纹 可用'], '资产旧值被新值替换');
  await B.settle(); el = B.render(); assert.equal(c('/perch/api/restart-status'), 3, '终态后不再轮询');
});

test('重启失败：failed 固定安全文案、不泄露响应原文、停止轮询并同步刷新三项', async () => {
  const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/login/status': () => J(LOGIN_OFF), '/perch/api/assets-status': () => J(ASSETS_OFF), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'failed', message: 'bad token C:\\secret\\path' } }) };
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  const c = (p) => count(calls, p), base = { h: c('/perch/api/health'), l: c('/perch/api/login/status'), a: c('/perch/api/assets-status') };
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: OK_ITEMS }); over['/perch/api/login/status'] = () => J(LOGIN_OK); over['/perch/api/assets-status'] = () => J(ASSETS_OK);
  const rc = () => byC(el, 'lt-recover')[0];
  armed(el); el = B.render(); btn(rc(), '确认重启 QQ 渠道').props.onClick(); await B.settle(); el = B.render();
  assert.equal(text(byC(rc(), 'lt-restart-msg')[0]), '重启失败，稍后再试');
  assert.ok(!text(el).includes('bad token') && !text(el).includes('secret') && !text(el).includes('重启好了'));
  assert.equal(c('/perch/api/restart-status'), 1); assert.equal(B.pending(), 0, 'failed 停止轮询');
  assert.deepEqual([c('/perch/api/health'), c('/perch/api/login/status'), c('/perch/api/assets-status')], [base.h + 1, base.l + 1, base.a + 1], 'failed 后也刷新三项');
  assert.equal(byC(el, 'lt-banner').length, 0); assert.equal(text(byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]), '正常'); assert.ok(text(byC(el, 'lt-check-login')[0]).includes('已登录'));
  assert.deepEqual(byC(byC(el, 'lt-check-assets')[0], 'lt-badge').map(text), ['ffmpeg 可用', 'ASR 可用', '声纹 可用']);
});

test('重启边界：缺 job/非 200/未知状态/缺 jobId 都安全失败并停止；done 缺省「重启完成」', async () => {
  for (const [name, status] of [['缺 job', () => J({ ok: true })], ['非 200', () => J({ ok: false }, 500)], ['未知状态', () => J({ ok: true, job: { jobId: 'j1', status: 'weird', message: 'bad token' } })]]) {
    const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart-status': status };
    const B = boot(mk(over, calls)); let el = await enterMaint(B);
    const rc = () => byC(el, 'lt-recover')[0];
    armed(el); el = B.render(); btn(rc(), '确认重启 QQ 渠道').props.onClick(); el = B.render();
    const b = [count(calls, '/perch/api/health'), count(calls, '/perch/api/login/status'), count(calls, '/perch/api/assets-status')];
    await B.settle(); el = B.render();
    assert.equal(text(byC(rc(), 'lt-restart-msg')[0]), '重启失败，稍后再试', name);
    assert.ok(!text(el).includes('bad token') && !text(el).includes('weird'), name + ' 不显示原文');
    assert.equal(count(calls, '/perch/api/restart-status'), 1, name); assert.equal(B.pending(), 0, name + ' 停止轮询');
    assert.deepEqual([count(calls, '/perch/api/health'), count(calls, '/perch/api/login/status'), count(calls, '/perch/api/assets-status')], b.map((x) => x + 1), name + ' 刷新三项');
  }
  const c2 = [], o2 = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart': () => J({ ok: true, status: 'running' }) };
  const B2 = boot(mk(o2, c2)); let el = await enterMaint(B2);
  const rc2 = () => byC(el, 'lt-recover')[0];
  armed(el); el = B2.render(); btn(rc2(), '确认重启 QQ 渠道').props.onClick(); el = B2.render();
  const b2 = [count(c2, '/perch/api/health'), count(c2, '/perch/api/login/status'), count(c2, '/perch/api/assets-status')];
  await B2.settle(); el = B2.render();
  assert.equal(text(byC(rc2(), 'lt-restart-msg')[0]), '重启失败，稍后再试'); assert.equal(count(c2, '/perch/api/restart-status'), 0, '缺 jobId 不轮询'); assert.equal(B2.pending(), 0);
  assert.deepEqual([count(c2, '/perch/api/health'), count(c2, '/perch/api/login/status'), count(c2, '/perch/api/assets-status')], b2, 'POST 未确认成功不刷新');
  const c3 = [], o3 = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', status: 'done', message: '' } }) };
  const B3 = boot(mk(o3, c3)); el = await enterMaint(B3);
  const rc3 = () => byC(el, 'lt-recover')[0];
  armed(el); el = B3.render(); btn(rc3(), '确认重启 QQ 渠道').props.onClick(); await B3.settle(); el = B3.render();
  assert.equal(text(byC(rc3(), 'lt-restart-msg')[0]), '重启完成', 'done 缺省文案');
});

test('超时：一直 running 到轮询上限即停、显示超时提示、按钮恢复可重试/再次发起，无残留定时器', async () => {
  const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/login/status': () => J(LOGIN_OFF), '/perch/api/assets-status': () => J(ASSETS_OFF), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'running', message: 'still' } }) };
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  const c = (p) => count(calls, p), rc = () => byC(el, 'lt-recover')[0], qb = () => btn(rc(), '重启 QQ 渠道');
  const base = [c('/perch/api/health'), c('/perch/api/login/status'), c('/perch/api/assets-status')];
  armed(el); el = B.render(); btn(rc(), '确认重启 QQ 渠道').props.onClick(); await B.settle(); el = B.render();
  assert.equal(c('/perch/api/restart-status'), 1); assert.equal(B.pending(), 1); assert.equal(qb().props.disabled, true);
  for (let i = 0; i < 40 && B.pending() > 0; i += 1) { await B.advance(); el = B.render(); }
  assert.equal(c('/perch/api/restart-status'), 21, '到上限（21 次，约 30s）即停止');
  assert.equal(B.pending(), 0, '不再挂新定时器'); el = B.render();
  assert.equal(text(byC(rc(), 'lt-restart-msg')[0]), '重启还在进行中，请稍后重新检查。');
  assert.ok(!text(rc()).includes('处理中…') && !text(rc()).includes('重启完成') && !text(rc()).includes('重启好了'));
  assert.equal(qb().props.disabled, false, '超时后解除处理中，可再次发起');
  assert.deepEqual([c('/perch/api/health'), c('/perch/api/login/status'), c('/perch/api/assets-status')], base, '超时不自动刷新、不假装完成');
  btn(byC(el, 'lt-selfcheck')[0], '重新检查').props.onClick(); await B.settle(); el = B.render();
  assert.deepEqual([c('/perch/api/health'), c('/perch/api/login/status'), c('/perch/api/assets-status')], base.map((x) => x + 1), '超时后重新检查仍同步刷新三项');
  assert.equal(text(byC(rc(), 'lt-restart-msg')[0]), '重启还在进行中，请稍后重新检查。');
  qb().props.onClick(); el = B.render();
  assert.ok(btn(rc(), '确认重启 QQ 渠道') && btn(rc(), '取消'), '可再次发起，仍需二次确认');
  btn(rc(), '取消').props.onClick(); el = B.render(); assert.equal(btn(rc(), '确认重启 QQ 渠道'), null); assert.equal(B.pending(), 0); assert.equal(c('/perch/api/restart-status'), 21);
});

test('清理：切页卸载清掉定时器、迟到响应不写状态；轮询 denied 清空全部无假成功', async () => {
  const d = defer(), calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart-status': () => d.p };
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  armed(el); el = B.render(); btn(byC(el, 'lt-recover')[0], '确认重启 QQ 渠道').props.onClick(); el = B.render(); await B.settle();
  assert.equal(count(calls, '/perch/api/restart-status'), 1);
  clickNav(el, '01设置'); el = B.render(); await B.settle(); el = B.render();
  assert.equal(text(find(el, (e) => e.type === 'h1')), '设置');
  d.resolve(J({ ok: true, job: { jobId: 'j1', status: 'done', message: '迟到成功' } })); await B.settle(); el = B.render();
  assert.equal(B.lateSet(), 0, '卸载后迟到 done 不 setState'); assert.equal(count(calls, '/perch/api/restart-status'), 1); assert.equal(B.pending(), 0); assert.ok(!text(el).includes('迟到成功'));
  const Bt = boot(mk({ '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', status: 'running' } }) }, []));
  el = await enterMaint(Bt); armed(el); el = Bt.render(); btn(byC(el, 'lt-recover')[0], '确认重启 QQ 渠道').props.onClick(); await Bt.settle(); el = Bt.render();
  assert.equal(Bt.pending(), 1, 'running 挂起下一次定时轮询');
  clickNav(el, '01设置'); el = Bt.render(); assert.equal(Bt.pending(), 0, '切页卸载清掉定时器'); await Bt.settle(); el = Bt.render();
  assert.equal(text(find(el, (e) => e.type === 'h1')), '设置');
  const o5 = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/restart-status': () => J({ ok: false, reason: 'forbidden' }, 403) };
  const B2 = boot(mk(o5)); el = await enterMaint(B2); armed(el); el = B2.render(); btn(byC(el, 'lt-recover')[0], '确认重启 QQ 渠道').props.onClick(); el = B2.render(); await B2.settle(); el = B2.render();
  const t = text(el); assert.ok(t.includes('现在不能看这些') && !t.includes('重启好了') && !t.includes('处理中') && !t.includes('桥连接超时') && all(byC(el, 'lt-view')[0], (e) => e.type === 'button').length === 0, '轮询 denied 清空全部');
  assert.equal(B2.pending(), 0);
});

test('重新检查：红条按钮与自检卡按钮都并行刷新三项并替换旧值，共享 busy 防连点，失败按规则回退', async () => {
  const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }), '/perch/api/login/status': () => J(LOGIN_OFF), '/perch/api/assets-status': () => J(ASSETS_OFF) };
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  const counts = () => [count(calls, '/perch/api/health'), count(calls, '/perch/api/login/status'), count(calls, '/perch/api/assets-status')];
  let n = counts();
  const dh = defer(), dl = defer(), da = defer();
  over['/perch/api/health'] = () => dh.p; over['/perch/api/login/status'] = () => dl.p; over['/perch/api/assets-status'] = () => da.p;
  btn(byC(el, 'lt-banner')[0], '重新检查').props.onClick(); el = B.render();
  assert.deepEqual(counts(), n.map((x) => x + 1), '红条「重新检查」同时发出三个 GET');
  assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === true), '两个重新检查按钮共享 busy');
  byC(el, 'lt-recheck')[0].props.onClick(); assert.deepEqual(counts(), n.map((x) => x + 1), 'busy 中连点不重复请求');
  dl.resolve(J(LOGIN_OK)); await B.settle(); el = B.render();
  assert.ok(text(byC(el, 'lt-check-login')[0]).includes('已登录')); assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === true), '三项未全返回不解除 busy');
  da.resolve(J(ASSETS_OK)); await B.settle(); el = B.render();
  assert.deepEqual(byC(byC(el, 'lt-check-assets')[0], 'lt-badge').map(text), ['ffmpeg 可用', 'ASR 可用', '声纹 可用']); assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === true));
  dh.resolve(J({ ok: true, checkedAt: T0, items: OK_ITEMS })); await B.settle(); el = B.render();
  assert.equal(byC(el, 'lt-banner').length, 0, '三项到齐后红条消失'); assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === false), '三项都返回才解除共享 busy');
  assert.equal(text(byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]), '正常');
  n = counts();
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: FAIL_ITEMS }); over['/perch/api/login/status'] = () => J(LOGIN_OFF); over['/perch/api/assets-status'] = () => J(ASSETS_OFF);
  btn(byC(el, 'lt-selfcheck')[0], '重新检查').props.onClick(); el = B.render(); assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === true)); await B.settle(); el = B.render();
  assert.deepEqual(counts(), n.map((x) => x + 1), '自检卡「重新检查」同样同时刷新三项');
  const bn = byC(el, 'lt-banner')[0]; assert.ok(bn && cls(bn, 'fail') && bn.props.role === 'alert');
  const qb = byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]; assert.equal(text(qb), '需要处理'); assert.ok(cls(qb, 'lt-badge-fail'));
  const lb = byC(byC(el, 'lt-check-login')[0], 'lt-badge')[0]; assert.equal(text(lb), '尚未登录'); assert.ok(cls(lb, 'lt-badge-warn'));
  assert.deepEqual(byC(byC(el, 'lt-check-assets')[0], 'lt-badge').map(text), ['ffmpeg 可用', 'ASR 未安装（可选）', '声纹 未安装（可选）']);
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: mkItems({ qq: { status: 'fail', message: '桥连接超时', retryable: true }, bilibili: { status: 'warn', message: '登录过期' }, asr: { status: 'unknown', message: '还没检查' }, voiceprint: { status: 'unknown', message: '还没检查' } }) });
  over['/perch/api/login/status'] = () => J({ ok: false }, 500); over['/perch/api/assets-status'] = () => J({ ok: false }, 500);
  btn(byC(el, 'lt-selfcheck')[0], '重新检查').props.onClick(); await B.settle(); el = B.render();
  const lf = byC(byC(el, 'lt-check-login')[0], 'lt-badge')[0]; assert.equal(text(lf), '注意'); assert.ok(cls(lf, 'lt-badge-warn'), '登录读取失败按 health 回退，不假造已登录');
  assert.deepEqual(byC(byC(el, 'lt-check-assets')[0], 'lt-badge').map(text), ['ffmpeg 可用', 'ASR 未知', '声纹 未知']);
  assert.ok(byC(el, 'lt-recheck').every((b) => b.props.disabled === false));
});

test('红金分级：fail 红条优先且不看 retryable；仅 warn(retryable) 淡金 role=status 非 alert；ok/unknown/读取失败无条；CSS 根限定', async () => {
  const ss = boot(mk()); ss.render(); const css = ss.css();
  for (const s of ['.perch-app.ph-late .lt-banner.warn{border-color:#edce9b4a', '.perch-app.ph-late .lt-banner{display:flex', '#e6a9a04a', '.perch-app.ph-late .lt-badge-warn{color:#eed4a0', '.perch-app.ph-late .lt-badge-fail{color:#f0b8ae', '.perch-app.ph-late .lt-badge-ok{color:#c5e8db', '.perch-app.ph-late .lt-badge-unknown{color:var(--lp-muted)']) assert.ok(css.includes(s), s);
  const mkB = (items) => mk({ '/perch/api/health': () => J({ ok: true, checkedAt: T0, items }) });
  let el = await enterMaint(boot(mkB(FAIL_ITEMS))), bn = byC(el, 'lt-banner');
  assert.equal(bn.length, 1); assert.ok(cls(bn[0], 'fail') && !cls(bn[0], 'warn') && bn[0].props.role === 'alert'); assert.ok(text(bn[0]).includes('QQ 渠道没有连接') && text(bn[0]).includes('桥连接超时') && text(bn[0]).includes('最近一次检查 2026-12-16 14:30'));
  let qb = byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]; assert.equal(text(qb), '需要处理'); assert.ok(cls(qb, 'lt-badge-fail'));
  assert.equal(btn(byC(el, 'lt-recover')[0], '重启 QQ 渠道').props.disabled, false);
  el = await enterMaint(boot(mkB(mkItems({ qq: { status: 'warn', message: '桥响应有点慢', retryable: true } })))); bn = byC(el, 'lt-banner');
  assert.equal(bn.length, 1); assert.ok(cls(bn[0], 'warn') && !cls(bn[0], 'fail') && bn[0].props.role === 'status', '可重试 warn 只出淡金注意条'); assert.equal(all(el, (e) => cls(e, 'lt-banner') && e.props.role === 'alert').length, 0);
  assert.ok(text(bn[0]).includes('QQ 渠道需要注意') && text(bn[0]).includes('桥响应有点慢') && text(bn[0]).includes('最近一次检查'));
  qb = byC(byC(el, 'lt-check-qq')[0], 'lt-badge')[0]; assert.equal(text(qb), '注意'); assert.ok(cls(qb, 'lt-badge-warn'));
  assert.equal(btn(byC(el, 'lt-recover')[0], '重启 QQ 渠道').props.disabled, false, 'warn+retryable 仍按既有逻辑可重启');
  el = await enterMaint(boot(mkB(mkItems({ qq: { status: 'warn', message: '桥响应有点慢', retryable: true }, bilibili: { status: 'fail', message: '采集器掉线' } })))); bn = byC(el, 'lt-banner');
  assert.equal(bn.length, 1); assert.ok(cls(bn[0], 'fail') && bn[0].props.role === 'alert' && !cls(bn[0], 'warn') && text(bn[0]).includes('B 站异常') && text(bn[0]).includes('采集器掉线') && !text(bn[0]).includes('桥响应有点慢'), 'fail 与 warn 并存只出红条');
  assert.equal(all(el, (e) => cls(e, 'lt-banner') && cls(e, 'warn')).length, 0);
  el = await enterMaint(boot(mkB(mkItems({ panel: { status: 'fail', message: '面板异常', retryable: false }, qq: { status: 'fail', message: '桥连接超时', retryable: false }, bilibili: { status: 'warn', message: '登录过期', retryable: true } })))); bn = byC(el, 'lt-banner');
  assert.ok(bn.length === 1 && cls(bn[0], 'fail') && bn[0].props.role === 'alert' && text(bn[0]).includes('QQ 渠道没有连接') && text(bn[0]).includes('桥连接超时') && !text(bn[0]).includes('登录过期'), '多 fail 时 QQ 优先；fail 即使 retryable=false 也红');
  assert.equal(btn(byC(el, 'lt-recover')[0], '重启 QQ 渠道').props.disabled, true, '重启按钮仍只看 retryable && fail/warn');
  for (const [name, o] of [['ok', { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: OK_ITEMS }) }], ['unknown', { '/perch/api/health': () => J({ ok: true, items: [], checkedAt: null }) }], ['读取失败', { '/perch/api/health': () => J({ ok: false }, 500) }]]) { el = await enterMaint(boot(mk(o))); assert.equal(byC(el, 'lt-banner').length, 0, name + ' 无红金条'); }
});

test('文案：B 站/抖音按钮明确为「重启 B 站采集器」「重启抖音采集器」，确认后 POST 对应 channelId 并跟踪 jobId', async () => {
  const items = mkItems({ bilibili: { status: 'warn', message: '登录过期', retryable: true }, douyin: { status: 'warn', message: '需要验证', retryable: true } });
  for (const [key, label, jobId] of [['bilibili', '重启 B 站采集器', 'jb'], ['douyin', '重启抖音采集器', 'jd']]) {
    const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items }), '/perch/api/restart': () => J({ ok: true, jobId, channelId: key, status: 'running' }), '/perch/api/restart-status': () => J({ ok: true, job: { jobId, channelId: key, status: 'done', message: '重启完成' } }) };
    const B = boot(mk(over, calls)); let el = await enterMaint(B); const rc = () => byC(el, 'lt-recover')[0];
    assert.deepEqual(byC(rc(), 'lt-restart-otherbtn').map((b) => text(b.props.children)), ['重启 B 站采集器', '重启抖音采集器']);
    assert.ok(btn(rc(), '重启 QQ 渠道').props.disabled === true && btn(rc(), label).props.disabled === false, 'B站/抖音保留重启能力');
    btn(rc(), label).props.onClick(); el = B.render();
    assert.ok(btn(rc(), '确认' + label) && btn(rc(), '取消') && count(calls, '/perch/api/restart') === 0, '确认按钮对应渠道文案，确认前无 POST');
    btn(rc(), '确认' + label).props.onClick(); el = B.render(); await B.settle(); el = B.render();
    const post = calls.filter((x) => x.path === '/perch/api/restart'); assert.equal(post.length, 1); assert.deepEqual(post[0].body, { channelId: key });
    assert.ok(calls.some((x) => x.url === '/perch/api/restart-status?jobId=' + jobId), '跟踪对应 jobId');
    assert.ok(text(rc()).includes('重启完成') && !text(rc()).includes('处理中…')); assert.equal(B.pending(), 0);
  }
});

test('ui-028 重启确认失效清理：QQ 确认中检查结果使 QQ 恢复，确认态清除/B站按钮恢复/旧确认不复现', async () => {
  const BOTH = mkItems({ qq: { status: 'fail', message: '桥连接超时（合成）', retryable: true }, bilibili: { status: 'warn', message: '登录即将过期（合成）', retryable: true } });
  const QQ_OK_BILI_WARN = mkItems({ bilibili: { status: 'warn', message: '登录即将过期（合成）', retryable: true } });
  const calls = [], over = { '/perch/api/health': () => J({ ok: true, checkedAt: T0, items: BOTH }) };
  const B = boot(mk(over, calls)); let el = await enterMaint(B);
  const rc = () => byC(el, 'lt-recover')[0];
  const confirmQ = () => btn(rc(), '确认重启 QQ 渠道'), bBtn = () => btn(rc(), '重启 B 站采集器'), qBtn = () => btn(rc(), '重启 QQ 渠道');
  assert.ok(bBtn() && bBtn().props.disabled === false, '初始 B 站采集器可重启');
  qBtn().props.onClick(); el = B.render();
  assert.ok(confirmQ() && bBtn().props.disabled === true, 'QQ 待确认时显示确认框且其它重启按钮禁用');
  // QQ 恢复正常，B 站仍为可重启 warn：此时点重新检查
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: QQ_OK_BILI_WARN });
  const recheck = () => byC(byC(el, 'lt-selfcheck')[0], 'lt-recheck')[0];
  recheck().props.onClick(); await B.settle(); el = B.render();
  assert.equal(confirmQ(), null, '原 QQ 确认框消失'); assert.ok(!text(rc()).includes('确认重启'), '旧确认状态不残留');
  assert.equal(qBtn().props.disabled, true, 'QQ 已恢复不可再点重启');
  assert.ok(bBtn() && bBtn().props.disabled === false, 'B 站采集器按钮必须恢复可点（不再被旧确认 busy 卡住）');
  bBtn().props.onClick(); el = B.render();
  assert.ok(btn(rc(), '确认重启 B 站采集器'), '可立即打开 B 站确认框'); btn(rc(), '取消').props.onClick(); el = B.render();
  // QQ 再次异常：重新检查后不得自动冒出旧确认框
  over['/perch/api/health'] = () => J({ ok: true, checkedAt: T0, items: BOTH });
  recheck().props.onClick(); await B.settle(); el = B.render();
  assert.equal(confirmQ(), null, 'QQ 再次异常不自动复现旧确认'); assert.ok(!text(rc()).includes('确认重启'), '无旧待确认残留');
  assert.equal(qBtn().props.disabled, false, 'QQ 重新异常后重启按钮可点'); assert.equal(bBtn() && bBtn().props.disabled, false, 'B 站仍可点');
  qBtn().props.onClick(); el = B.render();
  assert.ok(confirmQ() && text(rc()).includes('只会短暂影响QQ 渠道，不动账本和设置'), '再次手动点 QQ 才出现新确认');
  assert.equal(count(calls, '/perch/api/restart'), 0, '全程未发重启 POST');
});
