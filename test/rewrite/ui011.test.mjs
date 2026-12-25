import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { getSettingsSchema, readSettings } from '../../src/settingsschema.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8'), client = read('../../plugin/client.js');
const SCHEMA = getSettingsSchema(), SETTINGS = readSettings({ day: { windowStart: '09:00' }, speech: { groupWhitelist: ['g1'], groupLevels: { g1: 'quiet' } }, qq: { enabled: true, bridgeUrl: 'wss://bridge', accessToken: 'TOP-SECRET' } }).settings;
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
  '/perch/api/login/bilibili/begin': () => J({ ok: true, state: 'pending', url: 'https://example.test/qr', key: 'KEY-1', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>' }), '/perch/api/login/bilibili/cancel': () => J({ ok: true, state: 'idle' }), '/perch/api/login/douyin/open': () => J({ ok: true, state: 'opened' }),
  '/perch/api/stickers': () => J({ ok: true, items: [{ id: 's1', label: '笑脸', caption: '开心', visibility: 'private', usedCount: 3, mime: 'image/png', addedAt: 1, lastUsedAt: 2, scope: 'owner' }], rules: { limit: 300, idleDays: 30 } }),
  '/perch/api/stickers/import': () => J({ ok: true, status: 'added', sticker: { id: 's2' } }), '/perch/api/stickers/delete': () => J({ ok: true, removed: true }),
  '/perch/api/assets-status': () => J({ ok: true, items: [{ key: 'ffmpeg', label: 'ffmpeg', available: true, detail: '随包' }, { key: 'asr', label: '语音转写', available: false, detail: '听不了语音', effect: '听不了语音', optional: true }, { key: 'voiceprint', label: '声纹', available: false, detail: '认不出谁说的', effect: '认不出谁说的', optional: true }] }),
  '/perch/api/health': () => J({ ok: true, checkedAt: 'T0', items: [{ key: 'panel', label: '面板', status: 'ok', message: '正常', checkedAt: 'T0', retryable: false }, { key: 'qq', label: 'QQ 渠道', status: 'fail', message: '连接断开', checkedAt: 'T0', retryable: true }, { key: 'ffmpeg', label: 'ffmpeg', status: 'unknown', message: '还没检查', checkedAt: 'T0', retryable: false }] }),
  '/perch/api/restart': () => J({ ok: true, jobId: 'j1', channelId: 'qq', status: 'running', startedAt: 1, message: '正在重启' }), '/perch/api/restart-status': () => J({ ok: true, job: { jobId: 'j1', channelId: 'qq', status: 'done', message: '重启好了' } }),
  '/perch/api/help': () => J({ ok: true, steps: [{ step: 1, title: '看自检红条', detail: '先看哪项红了' }, { step: 2, title: '重启对应渠道', detail: '只短暂影响渠道' }] }), '/perch/api/about': () => J({ ok: true, info: ABOUT }), '/perch/api/lifecycle': (c) => J({ ok: true, action: 'backup', kept: 1, pruned: 0 }),
  '/perch/api/migrate': () => J({ ok: true, ready: false, migrated: false, targetExists: false, badLines: [], unavailableTypes: [], counts: {} }),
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
  for (const k of ['qq.tokenConfigured', 'data.allowBackup', 'data.allowReset', 'data.allowDelete', 'assets.ffmpegBundled', 'assets.asrInstalled', 'assets.voiceprintInstalled', 'other.version']) assert.equal(named(el, k), null, '只读/废弃项无输入 ' + k);
  assert.equal(named(el, 'qq.bridgeUrl').props.type, 'text'); assert.equal(named(el, 'qq.bridgeUrl').props.value, 'wss://bridge');
  assert.equal(named(el, 'qq.accessToken').props.type, 'password'); assert.equal(named(el, 'qq.accessToken').props.value, '');
  const perms = cls(el, 'perm').map((e) => text(e)); assert.ok(perms.includes('可改') && perms.includes('固定') && perms.includes('只读'), '行内权限徽标');
  assert.ok(cls(el, 'lt-switch').length > 0 && cls(el, 'perch-set-save').every((b) => cls(b, 'lt-primary').length === 1), '紧凑开关与主保存按钮'); assert.equal(named(el, 'day.windowStart').props.placeholder, 'HH:MM'); assert.equal(named(el, 'day.windowStart').props.value, '09:00');
  const wakes = named(el, 'day.wakesPerDay'); assert.equal(wakes.props.type, 'number'); assert.equal(wakes.props.min, 0); assert.equal(wakes.props.max, 4); assert.equal(wakes.props.value, '4');
  const boolDay = ctl(el, 'day.eveningSummary'); assert.equal(boolDay.type, 'button'); assert.equal(boolDay.props.role, 'switch'); assert.equal(boolDay.props['aria-checked'], 'true'); assert.equal(boolDay.props['aria-label'], '晚间总结');
  assert.equal(named(el, 'speech.groupWhitelist').props.value, 'g1');
  const levelSel = named(el, 'speech.groupLevels.g1'); assert.equal(levelSel.type, 'select'); assert.equal(levelSel.props.value, 'quiet');
  assert.deepEqual(levelSel.props.children.map((o) => o.props.value), ['quiet', 'balanced', 'lively']);
  assert.equal(ctl(el, 'speech.groupRandom').props.role, 'switch'); assert.equal(ctl(el, 'speech.groupRandom').props['aria-checked'], 'false'); assert.equal(ctl(el, 'speech.groupRandom').props['aria-label'], '群里随机搭话');
  const qt = text(section(el, 'qq')); assert.ok(qt.includes('QQ 桥连接状态') && qt.includes('保存后会自动重连'), 'QQ 组提供桥配置编辑并显示连接状态'); assert.equal(ctl(el, 'qq.enabled').props['aria-checked'], 'true'); assert.equal(named(el, 'qq.ownerId').props.value, ''); assert.ok(!text(el).includes('TOP-SECRET') && !B.css().includes('TOP-SECRET'));
  named(el, 'speech.ownerCooldownMin').props.onChange({ target: { value: '20' } }); ctl(el, 'speech.strangerPrivate').props.onClick(); el = B.render();
  ctl(el, 'speech.groupRandom').props.onClick(); el = B.render();
  named(el, 'speech.groupWhitelist').props.onChange({ target: { value: 'g1, g2\n g3' } }); named(el, 'speech.quietStart').props.onChange({ target: { value: '24:00' } });
  el = B.render();
  const sel2 = named(el, 'speech.groupLevels.g2'); assert.equal(sel2.props.value, 'balanced', '未单独设的群显示默认 balanced');
  sel2.props.onChange({ target: { value: 'balanced' } });
  el = B.render(); btn(section(el, 'speech'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let post = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop();
  assert.deepEqual(Object.keys(post.body).sort(), ['speech.acquaintanceEnabled', 'speech.groupDailyLimit', 'speech.groupLevels', 'speech.groupRandom', 'speech.groupWhitelist', 'speech.othersCooldownMin', 'speech.ownerCooldownMin', 'speech.quietEnd', 'speech.quietStart', 'speech.sisterIds', 'speech.strangerPrivate']);
  assert.equal(post.body['speech.ownerCooldownMin'], 20); assert.equal(post.body['speech.strangerPrivate'], true); assert.equal(post.body['speech.groupRandom'], true); assert.equal(post.body['speech.quietStart'], '24:00'); assert.deepEqual(post.body['speech.groupWhitelist'], ['g1', 'g2', 'g3']); assert.deepEqual(post.body['speech.groupLevels'], { g1: 'quiet', g2: 'balanced' }); assert.ok(text(section(el, 'speech')).includes('已保存'));
  // QQ 配置可保存：发 POST（令牌随正文只走请求、不回显），保存后刷新连接状态。
  named(el, 'qq.bridgeUrl').props.onChange({ target: { value: 'wss://bridge2.example/ws' } }); named(el, 'qq.accessToken').props.onChange({ target: { value: 'NEW-TOKEN' } }); el = B.render();
  const qqBtn = btn(section(el, 'qq'), '保存'); assert.ok(qqBtn, 'QQ 组显示保存按钮'); qqBtn.props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const qqPost = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop();
  assert.equal(qqPost.body['qq.bridgeUrl'], 'wss://bridge2.example/ws'); assert.equal(qqPost.body['qq.accessToken'], 'NEW-TOKEN'); assert.equal(qqPost.body['qq.enabled'], true);
  assert.ok(mf.calls.filter((c) => c.url === '/perch/api/qq-status').length >= 2, '保存 QQ 后刷新 QQ 状态');
});

test('保存 400 映射用户文案；读失败通用文案；未配置占位', async () => {
  const bad = { ok: false, why: 'fixed-field', errors: [{ field: 'speech.perRoundMax', why: 'fixed-field' }, { field: 'day.wakesPerDay', why: 'invalid' }] };
  const mf = mkFetch({ '/perch/api/settings': (c) => c.method === 'POST' ? J(bad, false) : J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: false }) }), B = boot(mf.fetchImpl); let el = await B.enterSettings();
  assert.equal(named(el, 'qq.accessToken').props.type, 'password'); assert.equal(named(el, 'qq.accessToken').props.value, ''); btn(section(el, 'day'), '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const dayText = text(section(el, 'day')); assert.ok(dayText.includes('固定项不能改') && dayText.includes('每天最多醒几次：格式或范围不对'), dayText); assert.ok(!dayText.includes('fixed-field') && !dayText.includes('invalid') && !dayText.includes('stack'));
  const el2 = await boot(mkFetch({ '/perch/api/settings': () => J({ ok: false }, false) }).fetchImpl).enterSettings(); assert.ok(text(el2).includes('没读出来，稍后再试')); assert.equal(GROUPS(el2).length, 0);
});

test('登录/QQ/表情/资产/数据/其它 + 设置页不再含自检区', async () => {
  const over = {}, mf = mkFetch(over), B = boot(mf.fetchImpl); let el = await B.enterSettings(); const world = () => section(el, 'world');
  assert.ok(text(world()).includes('B 站：未登录') && text(world()).includes('抖音：未登录') && mf.calls.some((c) => c.url === '/perch/api/login/status'));
  btn(world(), '扫码登录').props.onClick(); el = B.render(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/bilibili/begin' && c.method === 'POST'));
  const link = find(world(), (e) => e.type === 'a' && text(e.props.children) === '打开二维码'); assert.ok(link && link.props.href === 'https://example.test/qr');
  const qr = find(world(), (e) => e.type === 'img' && e.props.className === 'perch-set-qr'); assert.ok(qr && qr.props.src.startsWith('data:image/svg+xml;charset=utf-8,') && decodeURIComponent(qr.props.src.slice('data:image/svg+xml;charset=utf-8,'.length)).includes('<svg'));
  assert.ok(text(world()).includes('B 站：扫码中') && text(world()).includes('key：KEY-1') && !text(world()).includes('TOP-SECRET'));
  btn(world(), '取消').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/bilibili/cancel' && c.method === 'POST')); assert.equal(find(world(), (e) => e.type === 'a' && text(e.props.children) === '打开二维码'), null); assert.equal(find(world(), (e) => e.type === 'img' && e.props.className === 'perch-set-qr'), null, '取消后清掉二维码');
  btn(world(), '抖音用默认浏览器登录').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/login/douyin/open' && c.method === 'POST'));
  const qt = text(section(el, 'qq')); for (const s of ['已连接：是', '桥：否', '账号在线：是', '身份匹配：否', '可发送：是']) assert.ok(qt.includes(s), s);
  const st = text(section(el, 'stickers')); for (const s of ['上限 300 个', '30 天未用淘汰', '笑脸', '开心', '来源：owner', '用过 3 次']) assert.ok(st.includes(s), s);
  btn(section(el, 'stickers'), '删除').props.onClick(); await B.settle(); el = B.render(); assert.ok(mf.calls.some((c) => c.url === '/perch/api/stickers/delete' && c.method === 'POST' && c.body.id === 's1'));
  named(el, 'stickers.file').props.onChange({ target: { files: [{ name: 'a.png', type: 'image/png' }] } }); el = B.render(); named(el, 'stickers.scope').props.onChange({ target: { value: 'public' } }); el = B.render(); named(el, 'stickers.label').props.onChange({ target: { value: '新表情' } }); el = B.render();
  btn(section(el, 'stickers'), '导入').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(mf.calls.find((c) => c.url === '/perch/api/stickers/import' && c.method === 'POST').body, { bytesBase64: 'QQ==', mime: 'image/png', scope: 'public', label: '新表情' });
  const dSec = section(el, 'data'); assert.deepEqual(all(dSec, (e) => e.type === 'button' || e.type === 'a').map((e) => text(e.props.children)), ['现在备份', '主动查阅私聊', '现在换房', '重置她', '完全删除']);
  btn(dSec, '现在备份').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(mf.calls.some((c) => c.url === '/perch/api/lifecycle' && c.method === 'POST' && c.body.action === 'backup'), '备份按钮发 POST');
  assert.ok(text(section(el, 'data')).includes('已备份'), '备份结果显示');
  btn(section(el, 'data'), '主动查阅私聊').props.onClick(); el = B.render(); assert.ok(btn(el, '查看') && text(el).includes('查看记录') && !section(el, 'data'), '切到 dm 页');
  find(find(el, (e) => e.props && e.props.className === 'pl-nav'), (e) => e.type === 'button' && text(e.props.children).includes('设置')).props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const at = text(section(el, 'assets')); for (const s of ['ffmpeg：可用', '随包', '语音转写：不可用', '听不了语音', '声纹：不可用', '认不出谁说的']) assert.ok(at.includes(s), s);
  assert.equal(btn(section(el, 'assets'), '保存'), null, '运行资产全是只读状态，不显示保存按钮');
  const ot = text(section(el, 'other')); assert.ok(ot.includes('版本 0.2.0') && !ot.includes('匿名月活心跳'));
  assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '查看更新').props.href, ABOUT.links.repo); assert.equal(find(section(el, 'other'), (e) => e.type === 'a' && text(e.props.children) === '反馈').props.href, ABOUT.links.githubIssue);
  assert.deepEqual(all(section(el, 'other'), (e) => e.type === 'button' && e.props.role !== 'switch').map((e) => text(e.props.children)), ['保存', '加入清单', '关于与反馈']);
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

test('旧判断复核自动续批：只送绑定会话（她本人）、开始/停止、轮询进度与提示文案', async () => {
  let phase = 'idle';
  const posts = [];
  const reviewOf = (over = {}) => Object.assign({
    available: true, total: 100, processed: 10, remaining: 90, offset: 10, done: false,
    status: 'idle', stopping: false, sessionId: null, batch: 0, startedAt: null, updatedAt: null, message: '',
    sessions: [{ id: 'her-1', title: '跟她说话', updatedAt: 9, running: false }],
  }, over);
  const mf = mkFetch({
    '/perch/api/migrate': (c) => {
      if (c.method === 'POST') {
        posts.push(c.body);
        if (c.body.action === 'legacy-review/start') { phase = 'running'; return J({ ok: true, legacyReview: reviewOf({ status: 'running', sessionId: c.body.sessionId, batch: 1, message: '第 1 批已发出（offset=10），等她处理完…' }) }); }
        if (c.body.action === 'legacy-review/stop') { phase = 'stopped'; return J({ ok: true, legacyReview: reviewOf({ status: 'stopped', sessionId: 'her-1', message: '已停止自动续批。' }) }); }
        return J({ ok: false, reason: 'bad-args' }, false);
      }
      if (phase === 'running') return J({ ok: true, ready: false, migrated: true, targetExists: true, badLines: [], unavailableTypes: [], counts: {}, legacyReview: Object.assign(reviewOf({ status: 'running', processed: 12, remaining: 88, offset: 12, sessionId: 'her-1', batch: 1, message: '第 1 批已发出（offset=10），等她处理完…' }), { sessions: [] }) });
      return J({ ok: true, ready: false, migrated: true, targetExists: true, badLines: [], unavailableTypes: [], counts: {}, legacyReview: reviewOf({ status: phase === 'stopped' ? 'stopped' : 'idle', sessionId: phase === 'stopped' ? 'her-1' : null }) });
    },
  });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings(); const ds = () => section(B.render(), 'data');
  const txt = () => text(ds());
  assert.ok(txt().includes('旧判断复核：已处理 10 / 共 100 条，剩余 90 条，下一批 offset=10。'), txt());
  assert.ok(txt().includes('每轮最多 3 页') && txt().includes('不会自动认领'));
  assert.ok(txt().includes('由她本人') && txt().includes('跟她说话'));
  const sel = named(ds(), 'legacy-review.session');
  assert.ok(sel, '有复核会话下拉框');
  assert.equal(sel.props.value, 'her-1');
  btn(section(el, 'data'), '开始自动续批').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(posts[0], { action: 'legacy-review/start', sessionId: 'her-1' });
  assert.ok(text(section(el, 'data')).includes('第 1 批已发出（offset=10）'));
  assert.ok(btn(section(el, 'data'), '停止自动续批'), '运行中显示停止按钮');
  assert.equal(btn(section(el, 'data'), '开始自动续批'), null, '运行中不显示开始按钮');
  await B.runTimers(); el = B.render();
  assert.ok(mf.calls.some((c) => c.url === '/perch/api/migrate?review=1' && c.method === 'GET'), '轮询走轻量状态查询');
  assert.ok(text(section(el, 'data')).includes('已处理 12 / 共 100 条，剩余 88 条'), '轮询刷新进度');
  assert.equal(named(section(el, 'data'), 'legacy-review.session').props.value, 'her-1', '轻量轮询不丢会话选择');
  btn(section(el, 'data'), '停止自动续批').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.deepEqual(posts.at(-1), { action: 'legacy-review/stop' });
  assert.ok(text(section(el, 'data')).includes('已停止自动续批。'));
  assert.ok(btn(section(el, 'data'), '开始自动续批'), '停止后可再次开始');
});

test('旧判断复核完成后仍显示自动续批按钮并说明已完成', async () => {
  const doneRv = { available: true, total: 2929, processed: 2929, remaining: 0, offset: 2929, done: true, status: 'done', stopping: false, sessionId: 'her-1', batch: 0, startedAt: null, updatedAt: null, message: '旧判断已经全部复核完。', sessions: [{ id: 'her-1', title: '跟她说话', updatedAt: 9, running: false }] };
  const mf = mkFetch({ '/perch/api/migrate': () => J({ ok: true, ready: false, migrated: true, targetExists: true, badLines: [], unavailableTypes: [], counts: {}, legacyReview: doneRv }) });
  const B = boot(mf.fetchImpl); const el = await B.enterSettings();
  const d = section(el, 'data');
  assert.ok(text(d).includes('旧判断复核：共 2929 条，已全部处理完。'));
  assert.ok(btn(d, '开始自动续批'), '完成后仍保留自动续批按钮');
});

test('数据页不提供别名确认 / 记录更正等直接改写入口', async () => {
  const mf = mkFetch();
  const B = boot(mf.fetchImpl);
  await B.enterSettings();
  const d = text(section(B.render(), 'data'));
  for (const s of ['别名确认', '确认别名', '拒绝别名', '刷新别名', '记录更正', '追加更正', '更正缘由']) assert.ok(!d.includes(s), '数据页不应出现「' + s + '」');
  assert.equal(mf.calls.some((c) => /\/perch\/api\/owner-(alias|amend)/.test(c.url)), false, '不请求已撤销的改写接口');
  assert.equal(client.includes('/perch/api/owner-alias') || client.includes('/perch/api/owner-amend'), false, 'client 不含已撤销接口');
  assert.equal(/ownerAliasBlock|ownerAmendBlock/.test(client), false, 'client 不渲染改写口子');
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

test('设置页世界区：手动 B 站/抖音推流按钮立刻发 POST，不占次数文案与失败提示', async () => {
  let reply = { ok: true, items: 4, pushed: true };
  const mf = mkFetch({ '/perch/api/world/push': (c) => J(reply, reply.ok === true) });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings();
  const w = () => section(el, 'world');
  assert.ok(text(w()).includes('手动推流') && text(w()).includes('不占今天看世界次数'));
  btn(w(), 'B 站推流').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  let call = mf.calls.filter((c) => c.url === '/perch/api/world/push').pop();
  assert.deepEqual(call.body, { source: 'bilibili' }); assert.ok(text(w()).includes('已把 4 条B 站内容推给她看'));
  reply = { ok: false, reason: 'busy' };
  btn(w(), '抖音推流').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  call = mf.calls.filter((c) => c.url === '/perch/api/world/push').pop();
  assert.deepEqual(call.body, { source: 'douyin' }); assert.ok(text(w()).includes('她正在忙'));
  reply = { ok: false, reason: 'collect-failed' };
  btn(w(), 'B 站推流').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.ok(text(w()).includes('这次没取到内容'));
});

test('表情库长列表：搜索 + 每页 8 个 + 翻页，不把全部条目一次铺开', async () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: 's' + i, label: '表情' + i, caption: '说明' + i, visibility: 'owner', usedCount: i }));
  const mf = mkFetch({ '/perch/api/stickers': () => J({ ok: true, items, rules: { limit: 300, idleDays: 30 } }) });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings(); let sec = section(el, 'stickers');
  assert.equal(cls(sec, 'perch-set-sticker').length, 8, '第一页只渲染 8 条');
  assert.ok(text(sec).includes('第 1 / 3 页') && text(sec).includes('表情0') && !text(sec).includes('表情8'));
  btn(sec, '下一页').props.onClick(); el = B.render(); sec = section(el, 'stickers');
  assert.equal(cls(sec, 'perch-set-sticker').length, 8);
  assert.ok(text(sec).includes('第 2 / 3 页') && text(sec).includes('表情8') && !text(sec).includes('表情0'));
  named(el, 'stickers.search').props.onChange({ target: { value: '19' } }); el = B.render(); sec = section(el, 'stickers');
  assert.equal(cls(sec, 'perch-set-sticker').length, 1);
  assert.ok(text(sec).includes('表情19') && text(sec).includes('找到 1 / 20 个'));
});

test('工具授权清单：候选分页搜索 + 手动加入 + 保存只提交授权清单', async () => {
  const cands = Array.from({ length: 12 }, (_, i) => 'plugin_tool_' + i);
  const mf = mkFetch({ '/perch/api/settings': (c) => c.method === 'POST' ? J({ ok: true, settings: SETTINGS, hasAccessToken: true }) : J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: true, toolCandidates: cands }) });
  const B = boot(mf.fetchImpl); let el = await B.enterSettings(); let ot = section(el, 'other');
  assert.ok(text(ot).includes('允许她使用的额外工具'));
  assert.equal(cls(ot, 'perch-set-tool-row').length, 8, '候选第一页只渲染 8 个');
  assert.ok(text(ot).includes('第 1 / 2 页') && text(ot).includes('plugin_tool_0'));
  btn(ot, '下一页').props.onClick(); el = B.render(); ot = section(el, 'other');
  assert.ok(text(ot).includes('plugin_tool_8') && !text(ot).includes('plugin_tool_0'));
  named(el, 'other.extraTools.search').props.onChange({ target: { value: '11' } }); el = B.render(); ot = section(el, 'other');
  assert.equal(cls(ot, 'perch-set-tool-row').length, 1);
  named(el, 'other.extraTools.plugin_tool_11').props.onChange(); el = B.render(); ot = section(el, 'other');
  assert.ok(text(ot).includes('已授权 1 个'));
  named(el, 'other.extraTools.manual').props.onChange({ target: { value: 'my_manual_tool' } }); el = B.render();
  btn(section(el, 'other'), '加入清单').props.onClick(); el = B.render(); ot = section(el, 'other');
  assert.ok(text(ot).includes('已授权 2 个') && text(ot).includes('my_manual_tool'));
  btn(ot, '保存').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const post = mf.calls.filter((c) => c.url === '/perch/api/settings' && c.method === 'POST').pop();
  assert.deepEqual(post.body, { 'other.extraTools': ['plugin_tool_11', 'my_manual_tool'] });
});

test('B5 今日复盘成本只读行：显示今日已用与预算余额，并与 offer 对账字段一致；关闭时显示已关闭', async () => {
  const rc = { ok: true, today: '2026-12-26', cards: 1, candidates: 2, chars: 329, tokens: 210, lastOfferTs: '2026-12-26T09:00:00Z', mode: 'day', maxChars: 600, dailyLimit: 2, budgetChars: 1200, remainingCards: 1, remainingChars: 871, remainingCardChars: 271 };
  const mf = mkFetch({ '/perch/api/settings': () => J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: true, reviewCost: rc }) });
  const B = boot(mf.fetchImpl); const el = await B.enterSettings();
  const row = find(el, (e) => e.props && e.props.className === 'lt-row perch-set-ro' && text(e).includes('今日复盘成本'));
  assert.ok(row, 'day 组有今日复盘成本只读行');
  const t = text(row);
  for (const part of ['已用 329 字', '估算 210 token', '1 张卡 / 2 条候选', '预算 600 字', '今日剩余 1 张卡 / 871 字', '单卡还可写 271 字']) assert.ok(t.includes(part), '成本行缺：' + part + ' :: ' + t);
  assert.equal(cls(row, 'perch-set-ro').length, 1, '只读样式');
  // 关闭态：显示已关闭 · 已用 0。
  const mf2 = mkFetch({ '/perch/api/settings': () => J({ ok: true, schema: SCHEMA, settings: SETTINGS, hasAccessToken: true, reviewCost: { ...rc, mode: 'off', cards: 0, candidates: 0, chars: 0, tokens: 0 } }) });
  const el2 = await boot(mf2.fetchImpl).enterSettings();
  const row2 = find(el2, (e) => e.props && e.props.className === 'lt-row perch-set-ro' && text(e).includes('今日复盘成本'));
  assert.ok(row2 && text(row2).includes('已关闭 · 已用 0'), '关闭时显示关闭 / 已用 0');
});
