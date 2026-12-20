import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const layoutStart = client.indexOf("    const BG = '#071727'");
const layoutEnd = client.indexOf('    function starDayNum(s) {', layoutStart);
const layout = client.slice(layoutStart, layoutEnd);
const kStart = client.indexOf('    function StarKernel(props) {');
const kEnd = client.indexOf('\n    function GraphView(props) {', kStart);
const kernel = client.slice(kStart, kEnd);
const rStart = client.indexOf('        const cv = cvRef.current, g = view.data;', kStart);
const rEnd = client.indexOf('\n      }, [view.data]);', rStart);
const render = client.slice(rStart, rEnd);
const gStart = kEnd + 1;
const gEnd = client.indexOf('\n    const SET_FAIL', gStart);
const outer = client.slice(gStart, gEnd);
const uistar = readFileSync(new URL('./uistar.test.mjs', import.meta.url), 'utf8');

test('ui-033/022 纯渲染内核冻结：布局块/渲染块基线哈希（布局按累计记忆修订，人物悬停最多六线）', () => {
  assert.ok(layoutStart > 0 && layoutEnd > layoutStart && layout.length === 7687, '布局块切片有效');
  assert.equal(sha(layout), '14b59cb10011a578c5b6cec91aa629ca497acfba98d906eb2a37c7d04295ae8c', '星图布局（配色/旋臂/星点/星尘）块保持基线');
  assert.ok(rStart > kStart && rEnd > rStart && render.length === 11593, '渲染块切片有效');
  assert.equal(sha(render), 'cfd939947c6172bc17da21456c6ed3e03721518bcd8c50066e6a5c1e2cd59495', '渲染块（project/hit/paint/resize/tick/拖动/滚轮/hover）包含人物悬停限线');
  const beforeHoverLimit = render.replace('          let personRays = 0;\n', '')
    .replace("            if (e.kind === 'personLink' && e.b === hot && personRays++ >= 6) continue;\n", '');
  assert.equal(sha(beforeHoverLimit), '277b097eb2ac34bb6dd2e9d39c0890c9b1995ae53a4c216bb688bafe272c6748', '除人物悬停限线外，渲染块与旧基线相同');
  assert.ok(kStart > layoutEnd && kEnd > kStart && kernel.length > 12000 && render.length < kernel.length, '纯内核 = StarKernel 接线 + 原渲染块');
  for (const k of ['function project(p)', 'function hit(x, y)', 'function paint()', 'function resize()', 'function tick(t)', 'function wake()', 'function onDown(e)', 'function onMove(e)', 'function onUp(e)', 'function onWheel(e)', 'requestAnimationFrame', 'devicePixelRatio', 'pitchV', 'rotV', 'drag', 'strokeStyle']) assert.ok(kernel.includes(k), k);
});

test('ui-033/022 内核渲染参数逐项断言：相机 pitch/rot 范围、配色、旋臂、星点/星尘密度、缩放范围', () => {
  const frozen = ['#071727', '#f6f3eb', '#c2e5dc', '#f3dbb3', '#d4d0e4', '#e9bfbe', '#fff1d8', '#e4f1ec', '#d8e5f6', '#e6dcf5', '#f0dce3', '#d0e9e2', '#f0dfb6', '#cedce5',
    'dustPalette', 'starPalette', 'eventColors', 'edgeColors', '7600', '8500', '1400', '.48', '.70', '.87', '.94', 'onArm = nr() < .62', 'Math.floor(rand() * 2)', 'radius * 1.95', '(.1 + radius * .045)',
    '2166136261', '16777619', '0x91e10da5', '1664525', '1013904223', '0x6D2B79F5', 'pitch=.3', 'scale=1.16', 'progressOf', 'resize()', '2.35', '1.55', '2.3', '5.2', '5.4',
    'prefers-reduced-motion', 'visibilitychange', "getContext('2d')", 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'decor: true'];
  const core = layout + '\n' + kernel;
  for (const s of frozen) assert.ok(core.includes(s), '冻结参数缺失：' + s);
  // 布局：旋臂/星点分布/密度/配色
  for (const s of [
    "const BG = '#071727'", 'radius * .76', '.14 + radius * .08', 'core ? Math.sqrt(rand()) * .4 : .1 + Math.sqrt(rand()) * 1.16', 'arm ? which * Math.PI - r * 1.95 + noise() * (.1 + .065 * r) : rand() * Math.PI * 2', 'thickness = .13 + .2 * Math.exp(-r * .72)', 'warp = Math.sin(a * 1.15 + r * 1.4) * .085 * r + Math.cos(a * 1.7 - r) * .04', 'arm ? .055 + .03 * r : .21',
    'Math.sin(a) * r * .76 + warp', 'for (let i = 0; i < 7600; i += 1)', 'for (let i = 0; i < 8500; i += 1)', 'for (let i = 0; i < 1400; i += 1)', 'Math.floor(14000 / Math.max(1', 'z: u * r * .62', 'size: .22 + rand() * .48', 'alpha: .16 + rand() * .27', 'glint: rand() > .994', 'glint: rand() > .997', 'glint: rand() > .97',
    "revise: '#edce9b'", "respond: '#a9d4d0'", "reflects: '#c8baf1'", "utterance: '#f3e8d5'", "heard: '#c8e1dc'", "reflect: '#d9d5e4'"]) assert.ok(core.includes(s), '布局参数缺失：' + s);
  // 相机/投影/着色/缩放手感
  for (const s of [
    'let spin = !(mq && mq.matches);', 'let rot=0,pitch=.3,orbit=0,scale=1.16,width=0,height=0,dpr=1,hot=null,drag=null,rotV=0,pitchV=0,pendingRot=0,pendingPitch=0,dragFrame=0,frame=0,last=0,alive=true;',
    'const k = Math.min(.415 * width, .62 * height) * scale / (1 - depth * .19);', 'sx: width * .545 + (x * .95 + y * .29) * k, sy: height * .52 + (y * .64 - x * .24) * k, depth',
    'const fov = Math.min(.44 * width, .66 * height) * scale;', 'core = Math.max(40, Math.min(100, fov * .22))', "gr.addColorStop(0, '#f4e4c44a'); gr.addColorStop(.2, '#cddfd51d'); gr.addColorStop(.65, '#8ab0b70a'); gr.addColorStop(1, '#8ab0b700');",
    'const fastDraw = !!drag || Math.abs(rotV) + Math.abs(pitchV) > .035;', 'size = item.size * Math.max(.65, Math.min(1.5, fov / 360)) * k', 'depth = .72 + (p.depth + 1) * .14', 'const halo = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, size * 4.4);',
    "dpr = Math.min(2, dpr0, Math.sqrt(6000000 / Math.max(1, width * height)));", 'cv.width = Math.round(width * dpr); cv.height = Math.round(height * dpr);',
    'if (spin && !drag) { orbit += dt * .000055; moving = true; }', 'if (!drag && Math.abs(rotV) + Math.abs(pitchV) > .035) { rot += rotV * dt / 1000; pitch = Math.max(-1.1, Math.min(1.1, pitch + pitchV * dt / 1000)); const damp = Math.exp(-dt / 480); rotV *= damp; pitchV *= damp; moving = true; }',
    'pitch = Math.max(-1.1, Math.min(1.1, pitch + pendingPitch));', 'Math.max(-1.5, Math.min(1.5, drag.vx))', 'Math.max(-1.2, Math.min(1.2, drag.vy))', 'if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;', 'let best = null, dist = 20;',
    'function onWheel(e) { if (e.preventDefault) e.preventDefault(); scale = Math.max(.55, Math.min(2.5, scale * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); paint(); }',
    "add(cv, 'pointerdown', onDown)"]) assert.ok(kernel.includes(s), '渲染/相机参数缺失：' + s);
  // 外围缩放控件与内核共用同一范围/倍率；复位恢复初值并清惯性、立即重绘，不改旋转开关
  assert.ok(kernel.includes('scale = Math.max(.55, Math.min(2.5, scale * (step > 0 ? 1.08 : 1 / 1.08)))'), '缩放控件共用滚轮范围 .55–2.5 与 1.08 倍率');
  assert.ok(kernel.includes('ctl.reset = () => { rot = 0; pitch = .3; orbit = 0; scale = 1.16; rotV = 0; pitchV = 0; pendingRot = 0; pendingPitch = 0; paint(); wake(); };'), '复位回初值 rot=0/pitch=.3/orbit=0/scale=1.16、清惯性并立即 paint/wake');
  assert.ok(!/ctl\.reset = [^\n]*spin =/.test(kernel), '复位不改旋转开关（无 spin 赋值）');
  assert.ok(kernel.includes('if (props.hold === true) Promise.resolve().then(') && kernel.includes('ctl.stop();'), '手动停止状态在内核重建后经既有 ctl.stop 应用');
  assert.ok(outer.includes("'aria-label': '放大'") && outer.includes("'aria-label': '缩小'"));
});

test('ui-033/022 内核不接环境光：StarKernel 与外围 star-page 均不挂 data-scene/data-page/data-light、不订阅 useLight、无 .pl-air/.pl-land/.pl-art 背景层', () => {
  for (const bad of ['useLight', 'data-scene', 'data-page', 'data-light', 'pl-air', 'pl-land', 'pl-art', 'LightPicture', 'atmosphere(']) assert.ok(!kernel.includes(bad), '内核不应出现 ' + bad);
  for (const bad of ['useLight', 'data-scene', 'data-page', 'data-light', 'pl-air', 'pl-land', 'pl-art', 'LightPicture', 'atmosphere(']) assert.ok(!outer.includes(bad), '星图外围不应接环境光：' + bad);
  assert.ok(outer.includes("className: 'perch-app star-page'"), '星图外围专用 star-page 根');
  assert.ok(client.includes("if (page === 'graph') return h(GraphView, { api, setPage, onBack: () => setPage('map'), onHome: () => setPage('home') });"), 'graph 分支经 setPage 回调走星图专用外壳与内部路由');
  assert.ok(!client.includes("if (page === 'graph') return h(GraphView, { api, onBack: () => setPage('map'), onHome: () => setPage('home') });"), '旧的不带 setPage 的直出分支已替换');
});

test('ui-033/022 面板作用域：CSS 全 .perch-app 根限定、星图专用容器查询在、星图不被光照/后批规则命中', () => {
  for (const bad of ['\nbody{', '\nhtml{', '\n:root{', '\n*{', "\n'body{", "\n'button{"]) assert.ok(!client.includes(bad), '不应存在全局样式：' + bad);
  const styleStart = client.indexOf('const CSS =');
  const styleEnd = client.indexOf('const STOP_TEXT', styleStart);
  const starStart = client.indexOf('const STAR_CSS = `');
  const starEnd = client.indexOf('`;', starStart);
  const raw = (client.slice(styleStart, styleEnd) + '\n' + client.slice(starStart, starEnd)).replace(/'\s*\+\s*'/g, '').replace(/`/g, '').replace(/'/g, '');
  const sels = [...raw.matchAll(/(?:^|[}\n;])\s*([^{}@\n][^{}\n]*)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.startsWith('@') && !/^(from|to|\d+%)$/.test(s));
  const bad = sels.filter((s) => !s.startsWith('const ') && !s.split(',').every((x) => x.trim().startsWith('.perch-app')));
  assert.deepEqual(bad.slice(0, 8), [], '发现未限定 .perch-app 的选择器');
  for (const q of ['container:perchpage', 'container:perchhome', 'container:perpmap', 'container:perchstar / inline-size', '@container perchstar (max-width:760px)', '@container perchstar (max-width:480px)']) assert.ok(client.includes(q), '容器查询存在：' + q);
  for (const s of ['.perch-app.star-page{', '.perch-app .star-stage .perch-star-canvas{position:absolute;inset:0;display:block;width:100%;height:100%', '.perch-app .star-actions .star-spin-btn{display:none}', '.perch-app .star-menu{display:inline-flex}', '.perch-app .star-top{flex-basis:72px;height:72px;grid-template-columns:1fr auto']) assert.ok(client.includes(s), '星图外围布局规则缺失：' + s);
  const lightLine = client.split('\n').find((l) => l.includes('.perch-app.ph-late[data-scene] .pl-mast{position:sticky')) || '';
  assert.ok(lightLine.length > 1000);
  assert.ok(!/\.pm-page|\.star|\.sky|\.graph|canvas/i.test(lightLine), '光照/后批 light.css 不针对星图元素（ui-031 的 .pm-frame feather 滤镜属图谱入口，不动）');
  assert.ok(!/\.star-page|\.star-/.test(lightLine), '星图专用类不进入光照行');
});

test('ui-033 uistar 挂载/卸载模拟保持真实清理：活动集合按当前渲染清理旧组件，挂载/卸载后监听计数断言仍在', () => {
  assert.ok(uistar.includes('const active = new Set()'));
  assert.ok(uistar.includes('for (const [t, s] of states) if (!active.has(t))'));
  assert.ok(uistar.includes('p?.cleanup?.()'));
  assert.ok(/listeners|docEv|removeEventListener/.test(uistar));
});
