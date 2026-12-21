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
  '/perch/api/help': () => J({ ok: true, steps: [{ step: 1, title: '看自检红条', detail: '先看哪项红了' }, { step: 2, title: '重启对应渠道', detail: '只短暂影响渠道' }] }), '/perch/api/about': () => J({ ok: true, info: ABOUT }), '/perch/api/lifecycle': (c) => J({ ok: true, action: 'backup', kept: 1, pruned: 0 }),
  '/perch/api/migrate': () => J({ ok: true, ready: false, migrated: false, targetExists: false, badLines: [], unavailableTypes: [], counts: {} }),
  '/perch/api/owner-alias': () => J({ ok: true, aliases: {}, proposals: [], corrections: [] }),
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
  const timers = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, setTimeout: (fn, ms) => { timers.push({ fn, ms, cancelled: false }); return timers.length; }, clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cancelled = true; }, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { hidden: false, head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; }, addEventListener() {}, removeEventListener() {} }, FileReader: class { readAsDataURL() { this.result = 'data:image/png;base64,QQ=='; this.onload(); } } };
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
  const runTimers = async () => { const due = timers.splice(0); for (const t of due) if (!t.cancelled) t.fn(); await settle(); };
  return { render, settle, enterSettings, runTimers, timers, css: () => els.map((e) => e.textContent).join('') };
}

test('静态：禁词/无 innerHTML/无外链/导航入口/仅 schema 驱动/CSS 根限定', () => {
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场', 'innerHTML', 'dangerouslySetInnerHTML', 'http://', 'https://', 'document.body', '自动更新']) assert.ok(!client.includes(bad), bad); assert.doesNotMatch(client, /}[.]perch-/);
  const flat = boot(mkFetch().fetchImpl).css().replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, ''); let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) { rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim(); assert.ok(sel.split(',').every((s) => s.trim().startsWith('.perch-app')), sel); }
  assert.ok(rules > 50 && client.includes('@media (max-width:600px)')); assert.ok(client.includes("page === 'settings'") && client.includes("go('settings','设置')") && client.includes("onDm: () => setPage('dm')") && client.includes("onClick:()=>setPage(key)"));
  for (const k of ['perRoundMax', 'neverProactiveStrangers', 'shortVideoSeconds', 'libraryLimit', 'allowBackup', 'wakesPerDay', 'windowStart']) assert.ok(!client.includes(k), '字段只来自 schema：' + k);
  assert.equal(client.includes('heartbeatEnabled'), false, '无消费者的心跳开关已移除');
});

test('八组 schema/控件/固定只读无输入/保存点号全键/secret 只写清空', async () => {
  const mf = mkFetch(), B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.equal(text(find(el, (e) => e.type === 'h1')), '设置'); assert.deepEqual(GROUPS(el).map((s) => text(find(s, (e) => e.type === 'h2'))), SCHEMA.groups.map((g) => g.label));
  for (const k of ['speech.perRoundMax', 'speech.neverProactiveStrangers', 'world.shortVideoSeconds', 'stickers.libraryLimit', 'stickers.idleDays', 'other.updateMode']) assert.equal(named(el, k), null, '固定项无输入 ' + k);
  for (const k of ['qq.tokenConfigured', 'qq.bridgeUrl', 'qq.accessToken', 'data.allowBackup', 'data.allowReset', 'data.allowDelete', 'assets.ffmpegBundled', 'assets.asrInstalled', 'assets.voiceprintInstalled', 'other.version']) assert.equal(named(el, k), null, '只读/废弃项无输入 ' + k);
  const perms = cls(el, 'perm').map((e) => text(e)); assert.ok(perms.includes('可改') && perms.includes('固定') && perms.includes('只读'), '行内权限徽标');
  assert.ok(cls(el, 'lt-switch').length > 0 && cls(el, 'perch-set-save').every((b) => cls(b, 'lt-primary').length === 1), '紧凑开关与主保存按钮'); assert.equal(named(el, 'day.windowStart').props.placeholder, 'HH:MM'); assert.equal(named(el, 'day.windowStart').props.value, '09:00');
  const wakes = named(el, 'day.wakesPerDay'); assert.equal(wakes.props.type, 'number'); assert.equal(wakes.props.min, 0); assert.equal(wakes.props.max, 4); assert.equal(wakes.props.value, '4');
  const boolDay = ctl(el, 'day.eveningSummary'); assert.equal(boolDay.type, 'button'); assert.equal(boolDay.props.role, 'switch'); assert.equal(boolDay.props['aria-checked'], 'true'); assert.equal(boolDay.props['aria-label'], '晚间总结');
  assert.equal(named(el, 'speech.groupLevels').type, 'textarea'); assert.equal(named(el, 'speech.groupLevels').props.value, 'g1:quiet'); assert.equal(named(el, 'speech.groupWhitelist').props.value, 'g1');
  const qt = text(section(el, 'qq')); assert.ok(qt.includes('QQ 桥的地址、令牌与是否启用由宿主插件配置'), 'QQ 桥死字段不再提供编辑，只显示来源说明与连接状态'); assert.ok(!text(el).includes('TOP-SECRET') && !B.css().includes('TOP-SECRET'));
  named(el, 'speech.ownerCooldownMin').props.onChange({ target: { value: '20' } }); ctl(el, 'speech.strangerPrivate').props.onClick(); el = B.render();
  named(el, 'speech.groupWhitelist').props.onChange({ target: { value: 'g1, g2\n g3' } }); named(el, 'speech.groupLevels').props.onChange({ target: { value: 'g1:quiet\ng2:balanced' } }); named(el, 'speech.quietStart').props.onChange({ target: { value: '24:00' } });
  el = B.render(); btn(section(el, 'speech'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let post = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop();
  assert.deepEqual(Object.keys(post.body).sort(), ['speech.acquaintanceEnabled', 'speech.groupDailyLimit', 'speech.groupLevels', 'speech.groupWhitelist', 'speech.othersCooldownMin', 'speech.ownerCooldownMin', 'speech.quietEnd', 'speech.quietStart', 'speech.sisterIds', 'speech.strangerPrivate']);
  assert.equal(post.body['speech.ownerCooldownMin'], 20); assert.equal(post.body['speech.strangerPrivate'], false); assert.equal(post.body['speech.quietStart'], '24:00'); assert.deepEqual(post.body['speech.groupWhitelist'], ['g1', 'g2', 'g3']); assert.deepEqual(post.body['speech.groupLevels'], { g1: 'quiet', g2: 'balanced' }); assert.ok(text(section(el, 'speech')).includes('已保存'));
  assert.equal(btn(section(el, 'qq'), '保存'), null, 'QQ 组无可改项（桥配置归宿主），不显示保存按钮'); assert.equal(named(el, 'qq.bridgeUrl'), null); assert.equal(named(el, 'qq.accessToken'), null);
});

test('保存 400 映射用户文案；读失败通用文案；未配置占位', async () => {
  const bad = { ok: false, why: 'fixed-field', errors: [{ field: 'speech.perRoundMax', why: 'fixed-field' }, { field: 'day.wakesPerDay', why: 'invalid' }] };
  const mf = mkFetch({ '/perch/api/settings': (c) => c.method === 'POST' ? J(bad, false) : J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false }) }), B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.equal(named(el, 'qq.accessToken'), null, 'QQ 桥令牌不由设置页编辑'); btn(section(el, 'day'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const dayText = text(section(el, 'day')); assert.ok(dayText.includes('固定项不能改') && dayText.includes('每天最多醒几次：格式或范围不对'), dayText); assert.ok(!dayText.includes('fixed-field') && !dayText.includes('invalid') && !dayText.includes('stack'));
  const el2 = await boot(mkFetch({ '/perch/api/settings': () => J({ ok: false }, false) }).fetchImpl).enterSettings(); assert.ok(text(el2).includes('没读出来，稍后再试')); assert.equal(GROUPS(el2).length, 0);
});

test('登录/QQ/表情/资产/数据/其它 + 设置页不再含自检区', async () => {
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
  const dSec = section(el, 'data'); assert.deepEqual(all(dSec, (e) => e.type === 'button' || e.type === 'a').map((e) => text(e.props.children)), ['现在备份', '主动查阅私聊', '重置她', '完全删除', '确认别名', '拒绝别名', '刷新别名', '追加更正']);
  btn(dSec, '现在备份').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(mf.calls.some((c) => c.url === '/perch/api/lifecycle' && c.method === 'POST' && c.body.action === 'backup'), '备份按钮发 POST');
  assert.ok(text(section(el, 'data')).includes('已备份'), '备份结果显示');
  btn(section(el, 'data'), '主动查阅私聊').props.onClick(); el = B.render(); assert.ok(btn(el, '查看') && text(el).includes('查看记录') && !section(el, 'data'), '切到 dm 页');
  find(find(el, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('设置')).props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const at = text(section(el, 'assets')); for (const s of ['ffmpeg：可用', '随包', '语音转写：不可用', '听不了语音', '声纹：不可用', '认不出谁说的']) assert.ok(at.includes(s), s);
  assert.equal(btn(section(el, 'assets'), '保存'), null, '运行资产全是只读状态，不显示保存按钮');
  const ot = text(section(el, 'other')); assert.ok(ot.includes('版本 0.2.0') && !ot.includes('匿名月活心跳'));
  assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '查看更新').props.href, ABOUT.links.repo); assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '反馈').props.href, ABOUT.links.githubIssue);
  assert.deepEqual(all(section(el, 'other'), (e) => e.type === 'button' && e.props.role !== 'switch').map((e) => text(e.props.children)), ['关于与反馈']);
  assert.equal(named(el, 'other.heartbeatEnabled'), null, '心跳开关已移除');
  assert.equal(healthSec(el), null, '设置页底部自检区已拆出'); assert.equal(GROUPS(el).length, 8);
  const innerText = text(find(el, (e) => e.props && e.props.className === 'perch-inner'));
  assert.ok(!innerText.includes('自检') && !innerText.includes('重新检查') && !innerText.includes('求助步骤') && !innerText.includes('确认重启'));
  assert.equal(find(el, (e) => e.type === 'button' && ['重新检查', '求助步骤', '确认重启'].includes(text(e.props.children))), null);
  assert.ok(!mf.calls.some((c) => ['/perch/api/health', '/perch/api/restart', '/perch/api/restart-status', '/perch/api/help'].includes(c.url.split('?')[0])), '设置页不拉自检/重启/求助');
  assert.ok(!text(el).includes('评价'));
});

test('运行资产：ASR 准备调用宿主并刷新状态；不伪装卸载；声纹能力缺失时明确说明', async () => {
  let phase = 'unprepared';
  const assetRows = () => [
    { key: 'ffmpeg', label: 'ffmpeg', available: true, detail: '随包' },
    { key: 'asr', label: '语音转写', available: phase === 'ready', phase, installable: true, removable: false, detail: phase === 'ready' ? 'ok' : '听不了语音' },
    { key: 'voiceprint', label: '声纹', available: false, installable: false, removable: false, detail: '认不出谁说的' },
  ];
  const mf = mkFetch({
    '/perch/api/assets-status': (c) => {
      if (c.method === 'POST') { assert.deepEqual(c.body, { key: 'asr', action: 'prepare' }); phase = 'ready'; return J({ ok: true, state: 'preparing' }); }
      return J({ ok: true, items: assetRows() });
    },
  });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.ok(text(section(el, 'assets')).includes('声纹模型安装或移除接口'));
  btn(section(el, 'assets'), '准备 ASR').props.onClick(); el = B.render(); await B.settle(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(text(section(el, 'assets')).includes('语音转写：可用') && text(section(el, 'assets')).includes('ASR 已准备好'));
  assert.ok(!btn(section(el, 'assets'), '移除 ASR'));
  assert.ok(mf.calls.filter((c) => c.url === '/perch/api/assets-status').length >= 2, '动作后刷新资产状态');
});

test('旧版迁移入口：预览坏行、二次确认丢弃、开始迁移、退回旧账本', async () => {
  let phase = 'preview';
  const mf = mkFetch({
    '/perch/api/migrate': (c) => {
      if (c.method === 'POST') {
        if (c.body.action === 'migrate') { phase = 'migrated'; return J({ ok: true, phase: 'verified' }); }
        if (c.body.action === 'rollback') { phase = 'rolled'; return J({ ok: true, phase: 'rollback-done' }); }
        return J({ ok: false, reason: 'bad-args' }, false);
      }
      if (phase === 'migrated') return J({ ok: true, ready: false, migrated: true, targetExists: true, badLines: [], unavailableTypes: [], counts: { migratedOld: 2 }, phase: 'verified', canRollback: true });
      if (phase === 'rolled') return J({ ok: true, ready: true, migrated: false, targetExists: false, badLines: [], unavailableTypes: [], counts: { migratedOld: 2 }, phase: 'rollback-done', canRollback: false });
      return J({ ok: true, ready: false, migrated: false, targetExists: false, badLines: [{ line: 3, why: 'bad-json' }, { line: 4, why: 'bad-id' }], unavailableTypes: [], counts: { migratedOld: 2, badLines: 2 } });
    },
  });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings();
  const d = () => section(B.render(), 'data');
  assert.ok(text(d()).includes('第 3 行') && text(d()).includes('bad-json'));
  btn(d(), '我确认丢弃这些坏行').props.onClick(); el = B.render();
  const confirm = btn(section(el, 'data'), '开始迁移旧版数据');
  assert.ok(confirm, '第一次点击只做确认，第二次才真发迁移');
  confirm.props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const post = mf.calls.find((c) => c.url === '/perch/api/migrate' && c.method === 'POST');
  assert.deepEqual(post.body, { action: 'migrate', discardBadLines: [3, 4] });
  assert.ok(text(section(el, 'data')).includes('旧版数据已经迁到新账本'));
  btn(section(el, 'data'), '退回旧账本').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(mf.calls.some((c) => c.url === '/perch/api/migrate' && c.method === 'POST' && c.body && c.body.action === 'rollback'));
  assert.equal(btn(section(el, 'data'), '退回旧账本'), null, '退回后不再提供退回按钮');
});

test('旧版迁移入口：空数据根显示不用迁移，不显示读取失败与状态阶段', async () => {
  const mf = mkFetch({ '/perch/api/migrate': () => J({ ok: true, emptyLegacy: true, sourceExists: false, ready: false, migrated: false, targetExists: false, badLines: [], unknownTypes: [], counts: {} }) });
  const B = boot(mf.fetchImpl); const el = await B.enterSettings();
  const dt = text(section(el, 'data'));
  assert.ok(dt.includes('没有找到旧版账本，这里不用迁移。'), dt);
  assert.equal(dt.includes('旧版迁移状态没读出来'), false);
  assert.ok(!dt.includes('当前状态：'));
  assert.equal(btn(section(el, 'data'), '开始迁移旧版数据'), null, '空根不显示迁移按钮');
});

test('主人纠正入口：别名带入/确认/拒绝；记录更正二次确认才追加', async () => {
  const aliasPosts = [], amendPosts = [];
  const mf = mkFetch({
    '/perch/api/owner-alias': (c) => {
      if (c.method === 'POST') { aliasPosts.push(c.body); return J({ ok: true, eventId: 'owner-alias:x', seq: 5, status: c.body.op === 'confirm' ? 'confirmed' : 'rejected', usage: c.body.op === 'confirm' ? 'deterministic' : 'unusable' }); }
      return J({ ok: true, aliases: { 阿林: '林檎' }, proposals: [{ id: 'owner-alias:p1', seq: 4, type: 'entity-alias-proposed', refs: ['ev-1', 'ev-2'], body: JSON.stringify({ alias: '阿林', canonical: '林檎' }) }], corrections: [{ id: 'ev-ic-1', seq: 8, refs: ['ev-1'], body: '改回原文' }] });
    },
    '/perch/api/owner-amend': (c) => { amendPosts.push(c.body); return J({ ok: true, correction: { id: 'ev-c', seq: 9, type: 'correction' } }); },
  });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings();
  const d = () => section(B.render(), 'data');
  let txt = text(d());
  assert.ok(txt.includes('别名确认') && txt.includes('阿林 → 林檎') && txt.includes('提案 #4：阿林 → 林檎') && txt.includes('索引纠错 #8：改回原文'));
  btn(d(), '带入表单').props.onClick(); el = B.render();
  assert.equal(named(section(el, 'data'), 'owner-alias.alias').props.value, '阿林');
  assert.equal(named(section(el, 'data'), 'owner-alias.canonical').props.value, '林檎');
  assert.equal(named(section(el, 'data'), 'owner-alias.refs').props.value, 'ev-1, ev-2');
  btn(section(el, 'data'), '拒绝别名').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(aliasPosts[0], { op: 'reject', alias: '阿林', input_refs: ['ev-1', 'ev-2'] });
  assert.ok(text(section(el, 'data')).includes('已拒绝别名'));
  named(section(el, 'data'), 'owner-alias.canonical').props.onChange({ target: { value: '林檎' } }); el = B.render();
  btn(section(el, 'data'), '确认别名').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(aliasPosts[1], { op: 'confirm', alias: '阿林', canonical: '林檎', input_refs: ['ev-1', 'ev-2'] });
  assert.ok(text(section(el, 'data')).includes('已确认别名'));
  // 缺必填不发请求
  named(section(el, 'data'), 'owner-alias.refs').props.onChange({ target: { value: '' } }); el = B.render();
  btn(section(el, 'data'), '确认别名').props.onClick(); el = B.render();
  assert.equal(aliasPosts.length, 2);
  assert.ok(text(section(el, 'data')).includes('要填原文编号'));

  // 记录更正：填表 → 第一次点击只进入确认态，第二次才 POST
  named(section(el, 'data'), 'owner-amend.targetSeq').props.onChange({ target: { value: '1' } }); el = B.render();
  named(section(el, 'data'), 'owner-amend.body').props.onChange({ target: { value: '改后的正文' } }); el = B.render();
  named(section(el, 'data'), 'owner-amend.tags').props.onChange({ target: { value: '补录, 更正' } }); el = B.render();
  named(section(el, 'data'), 'owner-amend.reason').props.onChange({ target: { value: '修正错字' } }); el = B.render();
  btn(section(el, 'data'), '追加更正').props.onClick(); el = B.render();
  assert.equal(amendPosts.length, 0, '第一次点击只确认');
  assert.ok(btn(section(el, 'data'), '再点一次确认更正'));
  btn(section(el, 'data'), '再点一次确认更正').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(amendPosts[0], { targetSeq: 1, patch: { body: '改后的正文', tags: ['补录', '更正'] }, reason: '修正错字', confirm: true });
  assert.ok(text(section(el, 'data')).includes('已追加更正记录（新条目 #9）'));
  // 少缘由不发
  named(section(el, 'data'), 'owner-amend.reason').props.onChange({ target: { value: '' } }); el = B.render();
  btn(section(el, 'data'), '追加更正').props.onClick(); el = B.render();
  assert.equal(amendPosts.length, 1);
  assert.ok(text(section(el, 'data')).includes('请写明更正缘由'));
});


test('重置她与完全删除：范围预览、必填原因/输入确认、二次点击才执行、状态轮询与恢复提示', async () => {
  const calls = [];
  let resetStatus = 'restarting';
  let deleteStatus = 'recovering';
  const over = {
    '/perch/api/lifecycle/reset/prepare': (c) => { calls.push(c); return J({ ok: true, opId: 'op-r1', confirmToken: 'tok-r1', expiresAt: 'T+5m', preview: { action: 'reset', fromEpoch: 1, toEpoch: 2, reasonRequired: true, willClear: ['derived', 'context'], keeps: ['ledger', 'profile', 'conversation'], notifiesRelations: false } }); },
    '/perch/api/lifecycle/reset': (c) => { calls.push(c); return J({ ok: true, opId: 'op-r1', status: 'stopping' }); },
    '/perch/api/lifecycle/delete/prepare': (c) => { calls.push(c); return J({ ok: true, opId: 'op-d1', confirmToken: 'tok-d1', expiresAt: 'T+5m', preview: { action: 'delete', irreversible: true, willDelete: ['<root>/**'], keeps: ['deletion-audit.json'], unverified: ['host-attachments', 'host-sessions', 'archives', 'external-channel-copy'] } }); },
    '/perch/api/lifecycle/delete': (c) => { calls.push(c); return J({ ok: true, opId: 'op-d1', status: 'stopping' }); },
    '/perch/api/lifecycle/status': (c) => { calls.push(c); return c.url.endsWith('op-r1') ? J({ ok: true, status: resetStatus, error: { code: 'restart-failed' } }) : J({ ok: true, status: deleteStatus, error: { code: 'partial' } }); },
  };
  const mf = mkFetch(over), B = boot(mf.fetchImpl); let el = await B.enterSettings(); const ds = () => section(el, 'data');
  const status = () => text(find(cls(ds(), 'perch-set-lifecycle')[0], (e) => e.props.role === 'status'));
  assert.deepEqual(cls(ds(), 'lt-life-badge').map(text), ['保留原始记录', '不可恢复']);
  btn(ds(), '重置她').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(calls.at(-1).url, '/perch/api/lifecycle/reset/prepare');
  assert.ok(text(ds()).includes('当前版本 1 → 新版本 2'), text(ds()));
  assert.deepEqual(cls(ds(), 'lt-life-scope-row').map(text), ['会清掉派生缓存、上下文缓存', '会保留账本、档案、会话。旧内容默认不再可见。', '关系方不会自动通知。']);
  assert.equal(btn(ds(), '确认重置她').props.disabled, true, '未填写原因及勾选范围时不可点');
  assert.equal(named(ds(), 'lifecycle.reason').props.required, true);
  named(ds(), 'lifecycle.reason').props.onChange({ target: { value: '   ' } });
  cls(ds(), 'perch-life-reset-ack')[0].props.onChange({ target: { checked: true } }); el = B.render();
  assert.equal(btn(ds(), '确认重置她').props.disabled, true, '只填空格时不可点');
  cls(ds(), 'perch-life-reset-ack')[0].props.onChange({ target: { checked: false } });
  named(ds(), 'lifecycle.reason').props.onChange({ target: { value: '  想重新开始  ' } }); el = B.render();
  assert.equal(btn(ds(), '确认重置她').props.disabled, true, '未勾选范围时不可点');
  cls(ds(), 'perch-life-reset-ack')[0].props.onChange({ target: { checked: true } }); el = B.render();
  assert.equal(btn(ds(), '确认重置她').props.disabled, false);
  btn(ds(), '确认重置她').props.onClick(); el = B.render(); assert.equal(calls.filter((c) => c.url === '/perch/api/lifecycle/reset').length, 0, '第一次只进入确认态');
  assert.match(status(), /等待确认.*再点一次确认/);
  named(ds(), 'lifecycle.reason').props.onChange({ target: { value: '  想重新开始  ' } }); el = B.render();
  assert.equal(btn(ds(), '再点一次确认重置'), null, '编辑后必须重新进入二次确认态');
  btn(ds(), '确认重置她').props.onClick(); el = B.render();
  btn(ds(), '再点一次确认重置').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const resetPost = calls.find((c) => c.url === '/perch/api/lifecycle/reset');
  assert.deepEqual(resetPost.body, { opId: 'op-r1', confirmToken: 'tok-r1', reason: '想重新开始' });
  assert.match(status(), /正在停下她/);
  assert.equal(btn(ds(), '完全删除').props.disabled, true);
  await B.runTimers(); el = B.render();
  assert.ok(calls.some((c) => c.url.startsWith('/perch/api/lifecycle/status?opId=op-r1')), '轮询状态');
  assert.match(status(), /正在重新启动/);
  resetStatus = 'failed';
  await B.runTimers(); el = B.render();
  assert.match(status(), /没有完成.*运行时没能重新启动/);
  assert.ok(btn(ds(), '重新准备'));
  resetStatus = 'done';
  btn(ds(), '查看状态').props.onClick(); await B.settle(); el = B.render();
  assert.match(status(), /已完成.*已重置/);

  // 完全删除：必须输入确认词 + 二次点击
  btn(ds(), '完全删除').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(calls.at(-1).url, '/perch/api/lifecycle/delete/prepare');
  assert.ok(text(ds()).includes('删掉后不能恢复') && text(ds()).includes('宿主里的附件'), text(ds()));
  assert.equal(btn(ds(), '确认完全删除').props.disabled, true, '未输入确认词时不可点');
  named(ds(), 'lifecycle.deleteAck').props.onChange({ target: { value: '完全删除' } }); el = B.render();
  btn(ds(), '确认完全删除').props.onClick(); el = B.render(); assert.equal(calls.filter((c) => c.url === '/perch/api/lifecycle/delete').length, 0);
  btn(ds(), '再点一次确认删除').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(calls.find((c) => c.url === '/perch/api/lifecycle/delete').body, { opId: 'op-d1', confirmToken: 'tok-d1' });
  await B.runTimers(); el = B.render();
  assert.ok(calls.some((c) => c.url.startsWith('/perch/api/lifecycle/status?opId=op-d1')), '删除状态轮询');
  assert.match(status(), /还需要恢复.*重启 DSH 后会接着清理/);
  assert.ok(btn(ds(), '查看状态'));
  assert.equal(btn(ds(), '重新准备'), null, '尚待恢复时保留原操作的查看入口');
  deleteStatus = 'done';
  btn(ds(), '查看状态').props.onClick(); await B.settle(); el = B.render();
  assert.match(status(), /已完成.*已完全删除/);
});
