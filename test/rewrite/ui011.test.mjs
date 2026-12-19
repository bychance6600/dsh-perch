import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8'), client = read('../../plugin/client.js');
const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({ day: { windowStart: '09:00' }, speech: { groupWhitelist: ['g1'], groupLevels: { g1: 'quiet' } }, qq: { bridgeUrl: 'wss://bridge', accessToken: 'TOP-SECRET' } }).settings;
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, ok = true) => ({ ok, status: ok ? 200 : 400, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label), named = (el, name) => find(el, (e) => /^(input|select|textarea)$/.test(e.type) && e.props.name === name);
const ctl = (el, name) => find(el, (e) => /^(input|select|textarea|button)$/.test(e.type) && e.props.name === name);
const cls = (el, c) => all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(c));
const section = (el, gid) => find(el, (e) => e.props && e.props.className === 'perch-set-group perch-set-' + gid), healthSec = (el) => find(el, (e) => e.props && e.props.className === 'perch-set-group perch-set-health');
const GROUPS = (el) => all(el, (e) => e.type === 'section' && /^perch-set-group perch-set-/.test(e.props.className) && e.props.className !== 'perch-set-group perch-set-health');
const ABOUT = { version: '0.2.0', versionLabel: '版本 0.2.0', system: { os: 'win32', arch: 'x64', node: 'v24' }, links: { repo: 'https://github.com/acme/perch', githubIssue: 'https://github.com/acme/perch/issues' }, updateMode: 'link-only' };
const DEF = {
  '/perch/api/settings': (c) => c.method === 'POST' ? J({ ok: true, settings: SETTINGS, hasAccessToken: true }) : J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: true }),
  '/perch/api/login/status': () => J({ ok: true, bilibili: { state: 'idle', loggedIn: false }, douyin: { loggedIn: false } }), '/perch/api/qq-status': () => J({ ok: true, status: { connected: true, bridge: false, accountOnline: true, identityMatch: false, canSend: true } }),
  '/perch/api/login/bilibili/begin': () => J({ ok: true, state: 'pending', url: 'https://example.test/qr', key: 'KEY-1' }), '/perch/api/login/bilibili/cancel': () => J({ ok: true, state: 'idle' }), '/perch/api/login/douyin/open': () => J({ ok: true, state: 'opened' }),
  '/perch/api/stickers': () => J({ ok: true, items: [{ id: 's1', label: '笑脸', caption: '开心', visibility: 'private', usedCount: 3, mime: 'image/png', addedAt: 1, lastUsedAt: 2, scope: 'owner' }], rules: { limit: 300, idleDays: 30 } }),
  '/perch/api/stickers/import': () => J({ ok: true, status: 'added', sticker: { id: 's2' } }), '/perch/api/stickers/delete': () => J({ ok: true, removed: true }),
  '/perch/api/assets-status': () => J({ ok: true, items: [{ key: 'ffmpeg', label: 'ffmpeg', available: true, detail: '随包' }, { key: 'asr', label: '语音转写', available: false, detail: '听不了语音', effect: '听不了语音', optional: true }, { key: 'voiceprint', label: '声纹', available: false, detail: '认不出谁说的', effect: '认不出谁说的', optional: true }] }),
  '/perch/api/health': () => J({ ok: true, checkedAt: 'T0', items: [{ key: 'panel', label: '面板', status: 'ok', message: '正常', checkedAt: 'T0', retryable: false }, { key: 'qq', label: 'QQ 渠道', status: 'fail', message: '连接断开', checkedAt: 'T0', retryable: true }, { key: 'ffmpeg', label: 'ffmpeg', status: 'unknown', message: '还没检查', checkedAt: 'T0', retryable: false }] }),
  '/perch/api/restart': () => J({ ok: true, jobId: 'j1', channelId: 'qq', status: 'running', startedAt: 1, message: '正在重启' }), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'done', message: '重启好了' } }),
  '/perch/api/help': () => J({ ok: true, steps: [{ step: 1, title: '看自检红条', detail: '先看哪项红了' }, { step: 2, title: '重启对应渠道', detail: '只短暂影响渠道' }] }), '/perch/api/about': () => J({ ok: true, info: ABOUT }),
};
function mkFetch(over = {}) {
  const calls = [];
  const fetchImpl = async (url, opt) => {
    const c = { url: String(url), method: opt && opt.method ? opt.method : 'GET', body: opt && typeof opt.body === 'string' ? JSON.parse(opt.body) : undefined }; calls.push(c);
    const path = c.url.split('?')[0]; if (over[path]) return over[path](c);
    if (path === '/perch/api/entry') return J({ ok: true, mode: 'first', reason: 'no-binding' });
    return DEF[path] ? DEF[path](c) : J({ ok: false }, false);
  };
  return { calls, fetchImpl };
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { hidden: false, head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; }, addEventListener() {}, removeEventListener() {} }, FileReader: class { readAsDataURL() { this.result = 'data:image/png;base64,QQ=='; this.onload(); } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl; const states = new Map(); let cur = null, main = null;
  const fakeReact = {
    createElement(type, props, ...ch) { const out = { ...(props || {}) }; if (ch.length) out.children = ch.length === 1 ? ch[0] : ch; return { type, props: out }; },
    useState(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = typeof init === 'function' ? init() : init; return [s.hooks[i], (v) => { s.hooks[i] = typeof v === 'function' ? v(s.hooks[i]) : v; }]; },
    useRef(init) { const s = cur, i = s.cursor++; if (!(i in s.hooks)) s.hooks[i] = { current: init }; return s.hooks[i]; }, useEffect(fn, d) { const s = cur; s.pending.push({ i: s.cursor++, fn, d }); },
  };
  const mod = captured.factory(() => fakeReact);
  mod.apply({ effect(fn) { return fn(); }, slots: { inject(n, cb) { return cb(); }, register(o, c) { if (o.name === 'main') main = { o, c }; return () => {}; } }, get() { return undefined; } });
  const api = main.o.inject().api;
  function node(el) {
    if (el == null || typeof el !== 'object') return el; if (Array.isArray(el)) return el.map(node);
    if (typeof el.type === 'function') {
      let s = states.get(el.type); if (!s) { s = { hooks: [], prev: [], pending: [], cursor: 0 }; states.set(el.type, s); }
      cur = s; s.cursor = 0; s.pending = []; const out = el.type(el.props);
      for (const e of s.pending) { const p = s.prev[e.i], d = e.d, changed = !p || !d || !p.d || d.length !== p.d.length || d.some((x, k) => x !== p.d[k]); if (changed) { if (p && typeof p.cleanup === 'function') p.cleanup(); s.prev[e.i] = { d, cleanup: e.fn() }; } }
      return node(out);
    }
    const props = { ...el.props }; if (props.children !== undefined) props.children = Array.isArray(props.children) ? props.children.map(node) : node(props.children);
    return { type: el.type, props };
  }
  const render = () => node({ type: main.c, props: { api } }), settle = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };
  const enterSettings = async () => { btn(render(), '设置').props.onClick(); render(); await settle(); return render(); };
  return { render, settle, enterSettings, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：禁词/无 innerHTML/无外链/导航入口/仅 schema 驱动/CSS 根限定', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', '备份', '自动更新']) assert.ok(!client.includes(bad), bad); assert.doesNotMatch(client, /}[.]perch-/);
  const flat = boot(mkFetch().fetchImpl).css().replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, ''); let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 50 && client.includes('@media (max-width:600px)')); assert.ok(client.includes("page === 'settings'") && client.includes("go('settings','设置')") && client.includes("onDm: () => setPage('dm')") && client.includes("onClick:()=>setPage(key)"));
  for (const k of ['perRoundMax', 'neverProactiveStrangers', 'shortVideoSeconds', 'libraryLimit', 'allowBackup', 'wakesPerDay', 'windowStart']) assert.ok(!client.includes(k), '字段只来自 schema：' + k);
  assert.ok(client.includes('other.heartbeatEnabled') && client.includes('匿名月活心跳（只含随机安装 ID + 版本号）；默认开启，可关闭'));
});

test('八组 schema/控件/固定只读无输入/保存点号全键/secret 只写清空', async () => {
  const mf = mkFetch(), B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.equal(text(find(el, (e) => e.type === 'h1')), '设置'); assert.deepEqual(GROUPS(el).map((s) => text(find(s, (e) => e.type === 'h2'))), SCHEMA.groups.map((g) => g.label));
  for (const k of ['speech.perRoundMax', 'speech.neverProactiveStrangers', 'world.shortVideoSeconds', 'stickers.libraryLimit', 'stickers.idleDays', 'other.updateMode']) assert.equal(named(el, k), null, '固定项无输入 ' + k);
  for (const k of ['qq.tokenConfigured', 'data.allowBackup', 'data.allowReset', 'data.allowDelete', 'assets.ffmpegBundled', 'assets.asrInstalled', 'assets.voiceprintInstalled', 'other.version']) assert.equal(named(el, k), null, '只读项无输入 ' + k);
  const perms = cls(el, 'perm').map((e) => text(e)); assert.ok(perms.includes('可改') && perms.includes('固定') && perms.includes('只读'), '行内权限徽标');
  assert.ok(cls(el, 'lt-switch').length > 0 && cls(el, 'perch-set-save').every((b) => cls(b, 'lt-primary').length === 1), '紧凑开关与主保存按钮'); assert.equal(named(el, 'day.windowStart').props.placeholder, 'HH:MM'); assert.equal(named(el, 'day.windowStart').props.value, '09:00');
  const wakes = named(el, 'day.wakesPerDay'); assert.equal(wakes.props.type, 'number'); assert.equal(wakes.props.min, 0); assert.equal(wakes.props.max, 4); assert.equal(wakes.props.value, '4');
  const boolDay = ctl(el, 'day.eveningSummary'); assert.equal(boolDay.type, 'button'); assert.equal(boolDay.props.role, 'switch'); assert.equal(boolDay.props['aria-checked'], 'true'); assert.equal(boolDay.props['aria-label'], '晚间总结');
  assert.equal(named(el, 'speech.groupLevels').type, 'textarea'); assert.equal(named(el, 'speech.groupLevels').props.value, 'g1:quiet'); assert.equal(named(el, 'speech.groupWhitelist').props.value, 'g1'); assert.equal(named(el, 'qq.bridgeUrl').props.placeholder, 'wss://…');
  const tok = named(el, 'qq.accessToken'); assert.equal(tok.props.type, 'password'); assert.equal(tok.props.placeholder, '已配置'); assert.equal(tok.props.value, ''); assert.ok(!text(el).includes('TOP-SECRET') && !B.css().includes('TOP-SECRET'));
  named(el, 'speech.ownerCooldownMin').props.onChange({ target: { value: '20' } }); ctl(el, 'speech.strangerPrivate').props.onClick(); el = B.render();
  named(el, 'speech.groupWhitelist').props.onChange({ target: { value: 'g1, g2\n g3' } }); named(el, 'speech.groupLevels').props.onChange({ target: { value: 'g1:quiet\ng2:balanced' } }); named(el, 'speech.quietStart').props.onChange({ target: { value: '24:00' } });
  el = B.render(); btn(section(el, 'speech'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let post = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop();
  assert.deepEqual(Object.keys(post.body).sort(), ['speech.acquaintanceEnabled', 'speech.groupDailyLimit', 'speech.groupLevels', 'speech.groupWhitelist', 'speech.othersCooldownMin', 'speech.ownerCooldownMin', 'speech.quietEnd', 'speech.quietStart', 'speech.sisterIds', 'speech.strangerPrivate']);
  assert.equal(post.body['speech.ownerCooldownMin'], 20); assert.equal(post.body['speech.strangerPrivate'], false); assert.equal(post.body['speech.quietStart'], '24:00'); assert.deepEqual(post.body['speech.groupWhitelist'], ['g1', 'g2', 'g3']); assert.deepEqual(post.body['speech.groupLevels'], { g1: 'quiet', g2: 'balanced' }); assert.ok(text(section(el, 'speech')).includes('已保存'));
  btn(section(el, 'qq'), '保存').props.onClick(); await B.settle(); el = B.render();
  post = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop(); assert.ok(!('qq.accessToken' in post.body), '空串不提交'); assert.equal(post.body['qq.bridgeUrl'], 'wss://bridge');
  const n = mf.calls.length; named(el, 'qq.accessToken').props.onChange({ target: { value: 'NEW-TOKEN' } }); el = B.render(); btn(section(el, 'qq'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  post = mf.calls.slice(n).filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop(); assert.equal(post.body['qq.accessToken'], 'NEW-TOKEN'); assert.equal(named(el, 'qq.accessToken').props.value, '', '保存后清空'); assert.ok(!text(el).includes('NEW-TOKEN'));
});

test('保存 400 映射用户文案；读失败通用文案；未配置占位', async () => {
  const bad = { ok: false, why: 'fixed-field', errors: [{ field: 'speech.perRoundMax', why: 'fixed-field' }, { field: 'day.wakesPerDay', why: 'invalid' }] };
  const mf = mkFetch({ '/perch/api/settings': (c) => c.method === 'POST' ? J(bad, false) : J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false }) }), B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.equal(named(el, 'qq.accessToken').props.placeholder, '未配置'); btn(section(el, 'day'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const dayText = text(section(el, 'day')); assert.ok(dayText.includes('固定项不能改') && dayText.includes('每天最多醒几次：格式或范围不对'), dayText); assert.ok(!dayText.includes('fixed-field') && !dayText.includes('invalid') && !dayText.includes('stack'));
  const el2 = await boot(mkFetch({ '/perch/api/settings': () => J({ ok: false }, false) }).fetchImpl).enterSettings(); assert.ok(text(el2).includes('没读出来，稍后再试')); assert.equal(GROUPS(el2).length, 0);
});

test('登录/QQ/表情/资产/数据/其它 + 自检/重启/求助', async () => {
  const over = {}, mf = mkFetch(over), B = boot(mf.fetchImpl); let el = await B.enterSettings(); const world = () => section(el, 'world');
  assert.ok(text(world()).includes('B 站：未登录') && text(world()).includes('抖音：未登录') && mf.calls.some((c) => c.url === '/perch/api/login/status'));
  btn(world(), '扫码登录').props.onClick(); el = B.render(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/bilibili/begin' && c.method === 'POST'));
  const link = find(world(), (e) => e.type === 'a' && text(e.props.children) === '打开二维码'); assert.ok(link && link.props.href === 'https://example.test/qr'); assert.ok(text(world()).includes('B 站：扫码中') && text(world()).includes('key：KEY-1') && !text(world()).includes('TOP-SECRET'));
  btn(world(), '取消').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/bilibili/cancel' && c.method === 'POST')); assert.equal(find(world(), (e) => e.type === 'a' && text(e.props.children) === '打开二维码'), null);
  btn(world(), '抖音用默认浏览器登录').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/douyin/open' && c.method === 'POST'));
  const qt = text(section(el, 'qq')); for (const s of ['已连接：是', '桥：否', '账号在线：是', '身份匹配：否', '可发送：是']) assert.ok(qt.includes(s), s);
  const st = text(section(el, 'stickers')); for (const s of ['上限 300 个', '30 天未用淘汰', '笑脸', '开心', '可见性：private', '用过 3 次']) assert.ok(st.includes(s), s);
  btn(section(el, 'stickers'), '删除').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/stickers/delete' && c.method === 'POST' && c.body.id === 's1'));
  named(el, 'stickers.file').props.onChange({ target: { files: [{ name: 'a.png', type: 'image/png' }] } }); el = B.render(); named(el, 'stickers.scope').props.onChange({ target: { value: 'public' } }); el = B.render(); named(el, 'stickers.label').props.onChange({ target: { value: '新表情' } }); el = B.render();
  btn(section(el, 'stickers'), '导入').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(mf.calls.find((c) => c.url === '/perch/api/stickers/import' && c.method === 'POST').body, { bytesBase64: 'QQ==', mime: 'image/png', scope: 'public', label: '新表情' });
  const dSec = section(el, 'data'); assert.deepEqual(all(dSec, (e) => e.type === 'button' || e.type === 'a').map((e) => text(e.props.children)), ['保存', '主动查阅私聊']); assert.ok(!all(dSec, (e) => e.type === 'button' || e.type === 'a').some((e) => /备份|导出/.test(text(e.props.children))));
  btn(dSec, '主动查阅私聊').props.onClick(); el = B.render(); assert.ok(btn(el, '查看') && text(el).includes('查看记录') && !section(el, 'data'), '切到 dm 页');
  find(find(el, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('设置')).props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const at = text(section(el, 'assets')); for (const s of ['ffmpeg：可用', '随包', '语音转写：不可用', '听不了语音', '声纹：不可用', '认不出谁说的']) assert.ok(at.includes(s), s);
  const ot = text(section(el, 'other')); assert.ok(ot.includes('版本 0.2.0') && ot.includes('匿名月活心跳（只含随机安装 ID + 版本号）；默认开启，可关闭'));
  assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '查看更新').props.href, ABOUT.links.repo); assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '反馈').props.href, ABOUT.links.githubIssue);
  assert.deepEqual(all(section(el, 'other'), (e) => e.type === 'button' && e.props.role !== 'switch').map((e) => text(e.props.children)), ['保存', '关于与反馈']);
  assert.equal(ctl(section(el, 'other'), 'other.heartbeatEnabled').props.role, 'switch', '心跳是开关而非下拉');
  ctl(el, 'other.heartbeatEnabled').props.onClick(); el = B.render(); btn(section(el, 'other'), '保存').props.onClick(); await B.settle(); el = B.render();
  const hp = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop(); assert.equal(hp.body['other.heartbeatEnabled'], false); assert.ok(!('other.updateMode' in hp.body) && !('other.version' in hp.body));
  let hs = healthSec(el), ht = text(hs); for (const s of ['面板：正常', 'QQ 渠道：异常', '连接断开', '最近检查：T0', '检查时间：T0', 'ffmpeg：未知']) assert.ok(ht.includes(s), s);
  assert.equal(all(hs, (e) => e.type === 'button' && text(e.props.children) === '重启').length, 1, '只有可重试渠道可重启');
  btn(hs, '重启').props.onClick(); el = B.render(); hs = healthSec(el); assert.ok(text(hs).includes('只会短暂影响QQ 渠道，不动账本和设置')); assert.equal(mf.calls.filter((c) => c.url === '/perch/api/restart').length, 0, '先说明，后重启');
  btn(hs, '确认重启').props.onClick(); el = B.render(); assert.ok(text(healthSec(el)).includes('处理中…')); await B.settle(); el = B.render(); hs = healthSec(el);
  const rc = mf.calls.find((c) => c.url === '/perch/api/restart'); assert.ok(rc && rc.method === 'POST' && rc.body.channelId === 'qq'); assert.ok(mf.calls.some((c) => c.url === '/perch/api/restart-status?jobId=j1')); assert.ok(text(hs).includes('重启好了'));
  over['/perch/api/restart'] = () => J({ ok: false, why: 'restart-failed', message: 'Error: C:\\secret\\path' }, false);
  btn(hs, '重启').props.onClick(); el = B.render(); hs = healthSec(el); btn(hs, '确认重启').props.onClick(); await B.settle(); el = B.render(); hs = healthSec(el);
  assert.ok(text(hs).includes('重启失败，稍后再试') && !text(hs).includes('secret') && !text(hs).includes('Error'));
  delete over['/perch/api/restart']; over['/perch/api/restart-status'] = () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'failed', message: 'bad' } });
  btn(hs, '重启').props.onClick(); el = B.render(); hs = healthSec(el); btn(hs, '确认重启').props.onClick(); await B.settle(); el = B.render(); hs = healthSec(el); assert.ok(text(hs).includes('重启失败，稍后再试') && !text(hs).includes('bad'));
  const beforeH = mf.calls.filter((c) => c.url === '/perch/api/health').length;
  btn(hs, '重新检查').props.onClick(); await B.settle(); el = B.render(); hs = healthSec(el); assert.equal(mf.calls.filter((c) => c.url === '/perch/api/health').length, beforeH + 1);
  btn(hs, '求助步骤').props.onClick(); el = B.render(); await B.settle(); el = B.render(); hs = healthSec(el);
  assert.ok(text(hs).includes('看自检红条') && text(hs).includes('先看哪项红了') && text(hs).includes('重启对应渠道')); assert.ok(!text(el).includes('评价'));
});
