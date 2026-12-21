import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 0)), J = (d, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return d; } });
const all = (el, pred, out = []) => { if (!el || typeof el !== 'object') return out; if (Array.isArray(el)) { for (const c of el) all(c, pred, out); return out; } if (pred(el)) out.push(el); if (el.props) all(el.props.children, pred, out); return out; };
const find = (el, pred) => all(el, pred)[0] || null, text = (el) => (el == null ? '' : typeof el !== 'object' ? String(el) : Array.isArray(el) ? el.map(text).join('') : text(el.props && el.props.children));
const btn = (el, label) => find(el, (e) => e.type === 'button' && text(e.props.children) === label);
const byClass = (el, cls) => all(el, (e) => e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const hasCls = (e, cls) => !!(e && e.props && typeof e.props.className === 'string' && e.props.className.split(' ').includes(cls));
const BASE = {
  '/perch/api/entry': { ok: true, mode: 'first', reason: 'no-binding' }, '/perch/api/host-compat': { ok: true, compatible: true, missing: [] },
  '/perch/api/today': { ok: true, state: 'ready', coverage: 'complete', range: { date: '2026-12-16' }, items: [] },
  '/perch/api/overview': { ok: true, overview: { events: 0, byAction: {}, noAction: 0, firstTs: 'a', lastTs: 'b' } },
  '/perch/api/revisions': { ok: true, revisions: [] }, '/perch/api/memory-status': { ok: true, status: { cold: [], almostSolidified: [], contradictions: [] } },
  '/perch/api/catalog': { ok: true, people: [], aliases: {}, impressions: [], self: { statements: [], boundaries: [], milestones: [] } },
  '/perch/api/graph': { ok: true, nodes: [], edges: [], stats: { totalNodes: 0, totalEdges: 0, byKind: {}, byEdgeKind: {} }, range: { date: '2026-12-16' }, truncated: false },
  '/perch/api/owner-notes': { ok: true, notes: [], read: [] },
  '/perch/api/settings': { ok: true, schema: { groups: [] }, settings: {}, hasAccessToken: false },
  '/perch/api/login/status': { ok: true, bilibili: {}, douyin: {} }, '/perch/api/qq-status': { ok: true, status: {} }, '/perch/api/assets-status': { ok: true, items: [] }, '/perch/api/stickers': { ok: true, items: [], rules: {} }, '/perch/api/health': { ok: true, items: [], checkedAt: 't' },
};
function mk() {
  return async (url) => { const p = new URL('http://x' + url).pathname; if (p === '/perch/api/bodies' || p === '/perch/api/sources') return J({ ok: true, items: [], missing: [] }); return BASE[p] ? J(BASE[p]) : J({ ok: false, reason: 'x' }, 404); };
}
function boot(fetchImpl) {
  let captured; const els = [];
  const sandbox = { setInterval: () => 0, clearInterval: () => {}, window: { __ModuleLoader__: { load(def) { captured = def; } } }, document: { head: { appendChild() {} }, createElement() { const el = { setAttribute() {}, textContent: '', remove() {} }; els.push(el); return el; } } };
  vm.runInNewContext(client, sandbox); sandbox.fetch = fetchImpl;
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
  const render = () => { rendered = new Set(); const out = node({ type: main.c, props: { api } }); for (const [t, st] of states) if (!rendered.has(t)) { for (const p of st.prev) if (p && typeof p.cleanup === 'function') p.cleanup(); states.delete(t); } return out; };
  const settle = async (n = 10) => { for (let i = 0; i < n; i += 1) await tick(); };
  return { render, settle, styles: els, css: () => els.map((e) => e.textContent).join('') };
}
async function toMap(B) {
  let el = B.render(); await B.settle(); el = B.render();
  btn(el, '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  return el;
}

// 交互稿 <defs><symbol> 的 path/circle 原样（#book/#chain/#leaf/#people/#go/#stars/#ne）。
const BOOK = 'M12 6c-3-2-6-3-10-3v15q5 0 10 3 5-3 10-3V3q-6 0-10 3v15';
const CHAIN = 'M5 8v1q0 3 4 3h6q4 0 4 3v1M10 5h9v4M5 15v4h9';
const LEAF = 'M4 18C2 7 10 6 22 2c0 12-4 17-17 18M2 22 16 8';
const PEOPLE = 'M1 21a8 7 0 0 1 16 0M16 3a4 4 0 0 1 0 8M18 14a7 7 0 0 1 5 6';
const GO = 'M3 12h18m-6-6 6 6-6 6';
const STARS = 'm4 14 5-9 11 4-5 10zM9 2v6M6 5h6M1 14h6m-3-3v6M15 16v6m-3-3h6m-1-10h6m-3-3v6';
const NE = 'M5 19 19 5M6 5h13v13';
const shape = (svg) => all(svg, (e) => e.type === 'path' || e.type === 'circle').map((e) => e.type === 'path' ? ['path', e.props.d] : ['circle', e.props.cx, e.props.cy, e.props.r]);
const ROWS = [
  ['perch-map-overview', '总览', '记录与时间', [['path', BOOK]]],
  ['perch-map-relations', '关系', '改口与出处', [['circle', 5, 5, 3], ['circle', 19, 19, 3], ['path', CHAIN]]],
  ['perch-map-status', '记忆状态', '冷、快固化与矛盾', [['path', LEAF]]],
  ['perch-map-entities', '实体', '人物、别名与印象', [['circle', 9, 7, 4], ['path', PEOPLE]]],
];
const svgContract = (svg, cls) => {
  assert.equal(svg.type, 'svg'); assert.equal(hasCls(svg, 'pm-ico'), true, cls + ' 带 pm-ico'); assert.equal(hasCls(svg, cls), true, cls);
  assert.equal(svg.props.viewBox, '0 0 24 24'); assert.ok(String(svg.props['aria-hidden']) === 'true', 'aria-hidden（跨 vm realm 的布尔值按字符串核对）');
  assert.equal(svg.props.fill, 'none'); assert.equal(svg.props.stroke, 'currentColor'); assert.equal(svg.props.strokeWidth, 1.35);
  assert.equal(svg.props.strokeLinecap, 'round'); assert.equal(svg.props.strokeLinejoin, 'round');
};

test('MapView：feather 大图（alt=""、真实资源、位于 art）、记忆图谱 h1、四行图标/标题/副标题/箭头/分隔线与旧 hook、进入星图胶囊，无旧返回首页', async () => {
  const B = boot(mk()); const el = await toMap(B);
  const roots = byClass(el, 'perch-app'); assert.equal(roots.length, 1); assert.equal(roots[0].props.className, 'perch-app ph-first');
  const inner = byClass(el, 'perch-inner'); assert.equal(inner.length, 1); assert.equal(inner[0].type, 'section'); assert.ok(hasCls(inner[0], 'pm-page'));
  assert.equal(byClass(el, 'pm-frame').length, 1);
  // 浮羽大图：真实随包素材、装饰图 alt=""，位于 .art.feather 容器内
  const art = byClass(el, 'art').filter((e) => hasCls(e, 'feather')); assert.equal(art.length, 1);
  const artImgs = all(art[0], (e) => e.type === 'img'); assert.equal(artImgs.length, 1);
  assert.equal(artImgs[0].props.src, '/perch/assets?name=feather.webp'); assert.equal(artImgs[0].props.alt, '');
  assert.ok(String(artImgs[0].props.draggable) === 'false', '装饰图不可拖动');
  assert.equal(all(el, (e) => e.type === 'img' && /feather/.test(String(e.props.src))).length, 1, '整页只有这一张 feather');
  // 标题
  const h1s = all(el, (e) => e.type === 'h1'); assert.equal(h1s.length, 1); assert.equal(text(h1s[0]), '记忆图谱');
  const index = byClass(el, 'pm-index'); assert.equal(index.length, 1); assert.equal(all(index[0], (e) => e.type === 'h1').length, 1, 'h1 在 index 内');
  const list = byClass(el, 'pm-list'); assert.equal(list.length, 1);
  const idxKids = index[0].props.children; assert.equal(idxKids.length, 4, 'index = 浮羽 art + h1 + list + cta');
  assert.equal(idxKids[0].props.className, 'art feather pm-art'); assert.equal(idxKids[1].type, 'h1'); assert.equal(text(idxKids[1]), '记忆图谱');
  assert.equal(idxKids[2].props.className, 'list pm-list'); assert.equal(idxKids[3].props.className, 'cta pm-cta perch-map-graph');
  // 四个入口行：button.row.pm-row.perch-entry + 旧 hook
  const rowBtns = all(list[0], (e) => e.type === 'button'); assert.equal(rowBtns.length, 4);
  assert.equal(byClass(el, 'row').length, 4); assert.equal(byClass(el, 'pm-row').length, 4);
  rowBtns.forEach((row, i) => {
    const [hook, title, sub, lead] = ROWS[i];
    for (const c of ['row', 'pm-row', 'perch-entry', hook]) assert.equal(hasCls(row, c), true, hook + ' 带 ' + c);
    assert.equal(typeof row.props.onClick, 'function');
    assert.equal(row.props.type, 'button');
    const kids = row.props.children; assert.equal(kids.length, 4);
    const [leadSvg, titleEl, subEl, goSvg] = kids;
    svgContract(leadSvg, 'pm-ico-main'); assert.deepEqual(shape(leadSvg), lead, title + ' 主图标 path 与交互稿一致');
    assert.equal(titleEl.type, 'span'); assert.ok(hasCls(titleEl, 'pm-title')); assert.equal(text(titleEl), title);
    assert.equal(subEl.type, 'small'); assert.ok(hasCls(subEl, 'pm-sub')); assert.equal(text(subEl), sub);
    svgContract(goSvg, 'pm-go'); assert.deepEqual(shape(goSvg), [['path', GO]], title + ' 右箭头 #go');
    assert.equal(all(row, (e) => e.type === 'svg').length, 2, title + ' 行内至少主图标与箭头两个 svg');
    assert.ok(text(row).indexOf(title) < text(row).indexOf(sub), '主标题在副标题前');
  });
  assert.deepEqual(rowBtns.map((r) => text(r)), ['总览记录与时间', '关系改口与出处', '记忆状态冷、快固化与矛盾', '实体人物、别名与印象']);
  // 进入星图胶囊：button.cta.pm-cta.perch-map-graph + stars/ne
  const cta = byClass(el, 'perch-map-graph'); assert.equal(cta.length, 1); assert.equal(cta[0].type, 'button');
  for (const c of ['cta', 'pm-cta', 'perch-map-graph']) assert.equal(hasCls(cta[0], c), true, c);
  assert.equal(typeof cta[0].props.onClick, 'function'); assert.equal(text(cta[0]), '进入星图');
  const ctaKids = cta[0].props.children; assert.equal(ctaKids.length, 3);
  svgContract(ctaKids[0], 'pm-ico-stars'); assert.deepEqual(shape(ctaKids[0]), [['path', STARS]]);
  assert.equal(text(ctaKids[1]), '进入星图'); assert.ok(hasCls(ctaKids[1], 'pm-cta-label'));
  svgContract(ctaKids[2], 'pm-ico-ne'); assert.deepEqual(shape(ctaKids[2]), [['path', NE]]);
  assert.equal(all(cta[0], (e) => e.type === 'svg').length, 2);
  // 旧版素按钮/说明不再出现
  assert.equal(btn(el, '返回首页'), null, '图谱入口不再渲染旧返回首页按钮');
  assert.equal(byClass(el, 'perch-nav').length, 0); assert.equal(byClass(el, 'perch-btn').length, 0);
  assert.ok(!text(el).includes('挑一处慢慢看'));
  assert.equal(all(el, (e) => e.type === 'button' && hasCls(e, 'perch-entry') && text(e) === '星图').length, 0, '旧「星图」素按钮已被进入星图胶囊取代');
  assert.ok(btn(byClass(el, 'pf-nav')[0], '星图'), '外壳顶部导航的星图仍在');
});

test('MapView 点击：四行分别到总览/关系/记忆状态/实体，进入星图胶囊到星图本体，回壳后可回入口；无旧路由回归', async () => {
  const B = boot(mk()); let el = await toMap(B);
  for (const [hook, title] of ROWS.map((r) => [r[0], r[1]])) {
    const row = byClass(el, hook)[0]; assert.ok(row, hook);
    row.props.onClick(); el = B.render(); await B.settle(); el = B.render();
    assert.equal(text(find(el, (e) => e.type === 'h1')), title, hook + ' → ' + title);
    assert.equal(byClass(el, 'perch-app')[0].props.className, 'perch-app ph-first');
    assert.equal(byClass(el, 'pm-page').length, 0, title + ' 页不带图谱入口 DOM');
    btn(byClass(el, 'pf-nav')[0], '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
    assert.equal(text(find(el, (e) => e.type === 'h1')), '记忆图谱');
    assert.equal(byClass(el, hook).length, 1);
  }
  byClass(el, 'perch-map-graph')[0].props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const g = byClass(el, 'perch-app'); assert.equal(g.length, 1); assert.equal(g[0].props.className, 'perch-app star-page', '进入星图走专用 star-page 外围壳');
  assert.equal(byClass(el, 'pm-page').length, 0); assert.equal(byClass(el, 'pm-cta').length, 0);
  assert.ok(btn(byClass(el, 'star-nav')[0], '记忆图谱'), '星图外围仍可回图谱入口');
  btn(byClass(el, 'star-nav')[0], '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(byClass(el, 'pm-page').length, 1); assert.equal(byClass(el, 'perch-map-graph').length, 1);
  assert.equal(text(find(el, (e) => e.type === 'h1')), '记忆图谱');
  btn(byClass(el, 'pf-nav')[0], '首页').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(byClass(el, 'ph-home').length, 1); assert.equal(byClass(el, 'ph-first').length, 0);
});

test('CSS：MAP_CSS 追加同一 style；feather 宽屏右置/渐变遮罩/#081729、窄屏顶部 band 与列表让位、四列行/分隔线/mint 胶囊；全规则根限定 .perch-app 无全局', async () => {
  for (const s of ['const MAP_CSS = `', 'st.textContent = CSS + HOME_CSS + SHELL_CSS + MAP_CSS + READ_CSS + LATE_CSS;']) assert.ok(client.includes(s), s);
  assert.equal((client.match(/data-perch-ui/g) || []).length, 1, '仍只有一处 data-perch-ui');
  const B = boot(mk()); B.render();
  assert.equal(B.styles.length, 1); const css = B.css(); assert.ok(css.length > 10000);
  const mapSrc = client.slice(client.indexOf('const MAP_CSS ='), client.indexOf('const FIRST_NAV'));
  assert.doesNotMatch(mapSrc, /(^|[^\w-])(html|body)(?=[^\w-]|$)/, 'MAP_CSS 无全局 html/body');
  assert.doesNotMatch(mapSrc, /@font-face|@import|url\(/i, 'MAP_CSS 不引外部资源/字体');
  for (const s of [
    '.perch-app.ph-first:has(.pm-page) .pf-frame{height:100%}',
    '.perch-app.ph-first:has(.pm-page) .pf-main{padding:0;display:flex;flex-direction:column;min-height:0}',
    '.perch-app .pm-page{flex:1 1 0%;min-height:0;padding:0;overflow:visible;container:perpmap / size}',
    // 宽屏：浮羽右置、垂直居中、清晰到透明的 mask、浅底 #081729
    '--artw:min(104cqw,calc(171cqw - (var(--left) + var(--col))*1.7 - 12px),174cqh)',
    'background:#081729',
    '.perch-app .pm-frame .feather img{width:var(--artw);height:auto;right:calc((100cqw - var(--artw)) * .08 - 2cqw);top:51%;transform:translateY(-50%);',
    'mask-image:linear-gradient(transparent,#000 14%,#000 83%,transparent),linear-gradient(90deg,transparent,#000 30%,#000 97%,transparent)',
    'mask-composite:intersect',
    'background:linear-gradient(90deg,#081729 0%,#081729cf calc(var(--left) + var(--col) - 9cqw),transparent calc(var(--left) + var(--col) + 10cqw)),linear-gradient(#08172999,transparent 17%)',
    // 左侧：宋体类标题、栅格列、行高、分隔线
    '--serif:"Noto Serif SC","Source Han Serif SC","Songti SC","SimSun",serif',
    '.perch-app .pm-frame .index{margin-left:var(--left);width:var(--col);padding:clamp(18px,calc(21cqh - var(--head)),138px) 0 clamp(24px,5cqh,82px)}',
    'font-size:clamp(39px,min(4.6cqw,6cqh),74px)',
    'letter-spacing:.045em',
    '.perch-app .pm-frame .list{border-bottom:1px solid #c2d6e63b}',
    'border-top:1px solid #c2d6e63b',
    'grid-template-columns:14% 31% 1fr auto',
    'height:clamp(60px,9.5cqh,106px)',
    'font-size:clamp(17px,1.62cqw,23px)',
    'height:1.45em;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round',
    '.perch-app .pm-frame .row .pm-ico-main{color:#ade8dc}',
    '.perch-app .pm-frame .row .pm-sub{font-family:var(--sans);font-size:clamp(14px,1.35cqw,18px);color:#bdcfdf;letter-spacing:0}',
    '.perch-app .pm-frame .row .pm-go{width:1.15em;transition:transform .18s}',
    '.perch-app .pm-frame .row:hover .pm-go{transform:translateX(4px)}',
    // mint 胶囊
    '--mint:#bce6dd', '--ink:#081729',
    'border-radius:100px;background:var(--mint);color:var(--ink)',
    'height:clamp(48px,6.9cqh,64px);padding:0 1.18em 0 1em;width:clamp(172px,14.6cqw,218px);margin-top:clamp(22px,5.6cqh,74px)',
    '.perch-app .pm-frame .cta .pm-ico-ne{width:1.17em;stroke-width:1.9}',
    // 宽/窄屏容器查询：宽高比、短窗、窄屏 band 上移
    '@container perpmap (min-aspect-ratio: 2/1){.perch-app .pm-frame .index{margin-left:max(var(--left),calc(46cqw - 76cqh))}}',
    '@container perpmap (min-aspect-ratio: 5/2)',
    'linear-gradient(90deg,transparent,#000 30%,#000 87%,transparent)',
    '@container perpmap (max-height:620px){.perch-app .pm-frame .index{padding-top:14px}',
    '@container perpmap (max-width:560px) or ((max-width:700px) and (min-height:640px)) or (max-aspect-ratio: 9/10){',
    '--left:6.5cqw;--col:calc(100% - 2 * var(--left));--artw:min(132cqw,78cqh);--band:clamp(265px,min(71cqw,46cqh),560px);min-height:max(100%,530px)',
    '.perch-app .pm-frame .feather img{width:max(104cqw,var(--artw));height:auto;right:-3%;top:max(calc(var(--band)*.49),calc(var(--head) + max(104cqw,var(--artw)) * .15))',
    'mask-image:linear-gradient(transparent 0%,#000 17%,#000 65%,transparent 96%)',
    'linear-gradient(transparent calc(var(--band)*.69),#081729 var(--band))',
    '.perch-app .pm-frame .index{padding:0 0 26px}',
    'font-size:clamp(30px,7cqw,47px);height:calc(var(--band) - var(--head));padding-top:clamp(16px,calc(var(--band)*.42 - var(--head) - .6em),95px);margin-bottom:0',
    '.perch-app .pm-frame .row{height:clamp(55px,9.6cqh,88px);grid-template-columns:11% 28% 1fr auto}',
    '.perch-app .pm-frame .cta{margin-top:clamp(20px,3.6cqh,46px)}',
    '@container perpmap (max-width:420px){.perch-app .pm-frame .row{font-size:16px;grid-template-columns:12% 29% 1fr auto}',
    '@container perpmap (max-width:310px){.perch-app .pm-frame .row{grid-template-columns:15% 1fr auto;grid-template-rows:auto auto;height:66px}',
    '@media (prefers-reduced-motion:reduce){.perch-app .pm-frame .row .pm-go,.perch-app .pm-frame .cta{transition:none!important}}',
  ]) assert.ok(css.includes(s), s);
  // 追加顺序：旧 CSS → HOME_CSS → SHELL_CSS → MAP_CSS（首页/其它页优先级不被抢）
  assert.ok(css.indexOf('.perch-app.ph-home{') < css.indexOf('.perch-app.ph-late{'));
  assert.ok(css.indexOf('.perch-app.ph-late{') < css.indexOf('.perch-app.ph-first:has(.pm-page)'));
  // 全量规则选择器根限定扫描（含容器查询内部规则，@keyframes 仅允许不动；本案未新增）
  const flat = css.replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '').replace(/@(?:media|container)[^{]*\{/g, '');
  let rules = 0;
  for (const rule of flat.split('}').map((s) => s.trim()).filter(Boolean)) {
    rules += 1; const sel = rule.slice(0, rule.indexOf('{')).trim();
    assert.ok(sel.length > 0, 'rule selector ' + rule.slice(0, 60));
    for (const part of sel.split(',')) {
      const one = part.trim(); assert.ok(one.startsWith('.perch-app'), one);
      assert.ok(!/^(html|body|button|svg|img|\*|:root)\b/.test(one), one);
    }
  }
  assert.ok(rules > 120, '规则确实被扫描 ' + rules);
});

test('FirstShell 整合：记忆图谱 active、单一 ph-first 壳；星图走专用 star-page 壳、不挂环境光/无 feather（源码/runtime 双证）；首页 ph-home 不回归', async () => {
  const B = boot(mk()); let el = B.render(); await B.settle(); el = B.render();
  // 首页：仍是 PerchHome，无壳、无 feather
  assert.equal(byClass(el, 'perch-app')[0].props.className, 'perch-app ph-home');
  assert.equal(byClass(el, 'ph-first').length, 0); assert.equal(byClass(el, 'pf-head').length, 0);
  assert.equal(all(el, (e) => e.type === 'img' && /feather/.test(String(e.props.src))).length, 0, '首页不引入 feather');
  // 图谱入口：FirstShell active 记忆图谱，唯一 .perch-app 根
  btn(el, '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const roots = byClass(el, 'perch-app'); assert.equal(roots.length, 1); assert.equal(roots[0].props.className, 'perch-app ph-first');
  assert.equal(byClass(el, 'ph-home').length, 0);
  const nav = byClass(el, 'pf-nav')[0]; assert.deepEqual(all(nav, (e) => e.type === 'button').map((b) => [text(b), b.props['aria-current'] || null]), [['首页', null], ['今天', null], ['记忆图谱', 'page'], ['星图', null]]);
  assert.equal(all(el, (e) => e.type === 'img' && e.props.src === '/perch/assets?name=feather.webp' && e.props.alt === '').length, 1);
  // 星图：专用 star-page 外壳（不挂环境光/首批 ph-first 壳，不引 feather），内核不含壳
  byClass(el, 'perch-map-graph')[0].props.onClick(); el = B.render(); await B.settle(); el = B.render();
  const g = byClass(el, 'perch-app'); assert.equal(g.length, 1); assert.equal(g[0].props.className, 'perch-app star-page'); assert.ok(!hasCls(g[0], 'ph-first'));
  assert.equal(g[0].props['data-scene'], undefined); assert.equal(g[0].props['data-page'], undefined); assert.equal(byClass(el, 'pf-head').length, 0); assert.equal(byClass(el, 'perch-inner').length, 0);
  assert.equal(byClass(el, 'pl-air').length, 0); assert.equal(byClass(el, 'pm-page').length, 0); assert.equal(byClass(el, 'pm-cta').length, 0); assert.equal(byClass(el, 'pf-nav').length, 0);
  assert.equal(all(el, (e) => e.type === 'img' && /feather/.test(String(e.props.src))).length, 0, '星图页无 feather img');
  const navStar = byClass(el, 'star-nav')[0]; assert.deepEqual(all(navStar, (e) => e.type === 'button').map((b) => [text(b), b.props['aria-current'] || null]), [['首页', null], ['今天', null], ['记忆图谱', null], ['星图', 'page']]);
  const gs = client.indexOf('function StarKernel(props) {'); const kv = client.slice(gs, client.indexOf('\n    function GraphView(props) {', gs));
  assert.ok(kv.length > 10000, '内核切片有效 ' + kv.length);
  assert.ok(!/feather|MAP_CSS|ph-first|pf-head|perch-map-overview|pm-page|pm-cta|useLight|data-scene|pl-air|LightPicture|atmosphere\(/.test(kv), '内核不引用壳/环境光/入口');
  // 返回入口（顶部导航）、再回首页：壳与首页均正常
  btn(byClass(el, 'star-nav')[0], '记忆图谱').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(byClass(el, 'pm-page').length, 1);
  btn(byClass(el, 'pf-nav')[0], '首页').props.onClick(); el = B.render(); await B.settle(); el = B.render();
  assert.equal(byClass(el, 'ph-home').length, 1); assert.equal(byClass(el, 'pf-head').length, 0);
});

test('文案守门：图谱入口新增文案无禁词/外链/innerHTML，图标全部内联（无 <use>/symbol 依赖）', async () => {
  const B = boot(mk()); const el = await toMap(B);
  const copy = text(byClass(el, 'pm-page')[0]);
  for (const s of ['记忆图谱', '总览', '记录与时间', '关系', '改口与出处', '记忆状态', '冷、快固化与矛盾', '实体', '人物、别名与印象', '进入星图']) assert.ok(copy.includes(s), s);
  for (const bad of ['他', '四道门', '三道门', '好感度', '阶段', '瓶颈', '立场']) assert.ok(!copy.includes(bad), bad);
  assert.ok(!text(byClass(el, 'pf-head')[0]).includes('返回首页'));
  for (const bad of ['innerHTML', 'dangerouslySetInnerHTML', 'http://', 'https://', 'document.body']) assert.ok(!client.includes(bad), bad);
  assert.ok(!/<use\b/.test(client), '不依赖 symbol/use');
  // 图谱入口 markup 里没有 use / symbol，所有 svg 都自带 path/circle
  const page = byClass(el, 'pm-page')[0];
  assert.equal(all(page, (e) => e.type === 'use' || e.type === 'symbol' || e.type === 'defs').length, 0);
  assert.equal(all(page, (e) => e.type === 'svg').length, 10, '4 行 × 2 + 胶囊 2');
  for (const svg of all(page, (e) => e.type === 'svg')) assert.ok(all(svg, (e) => e.type === 'path' || e.type === 'circle').length >= 1);
});
