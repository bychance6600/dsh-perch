import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const gvStart = client.indexOf('    function GraphView(props)');
const gvEnd = client.indexOf('\n    function ', gvStart + 20);
const gv = client.slice(gvStart, gvEnd);
const uistar = readFileSync(new URL('./uistar.test.mjs', import.meta.url), 'utf8');

test('ui-033 星图本体冻结：GraphView 整段哈希与 ui-032 基线一致（未改星图视觉算法/渲染参数/相机/配色/星点/旋臂）', () => {
  assert.ok(gvStart > 0 && gvEnd > gvStart && gv.length > 15000);
  const sha = createHash('sha256').update(gv).digest('hex');
  assert.equal(sha, '513f23998ee84f960dc91722f9a89fd0ee88c13a42fe701bf50e8a16dc5a4a2b', 'GraphView 本体不得被本轮 ui-029~033 修改');
  for (const k of ['requestAnimationFrame', 'devicePixelRatio', 'pitchV', 'rotV', 'drag', 'strokeStyle']) assert.ok(gv.includes(k));
});

test('ui-033 星图分支：不附壳、不挂 data-scene/data-page/data-light、不订阅 useLight、无 .pl-air/.pl-land 背景层', () => {
  assert.ok(client.includes("if (page === 'graph') return h(GraphView,"), 'PerchApp graph 分支保持原样直出 GraphView');
  for (const bad of ['useLight', 'data-scene', 'data-page', 'data-light', 'pl-air', 'pl-land', 'pl-art', 'LightPicture', 'atmosphere(', 'perch-app ph-first', 'perch-app ph-late', 'perch-app ph-home']) {
    assert.ok(!gv.includes(bad), 'GraphView 不应出现 ' + bad);
  }
  assert.ok(/className:\s*'perch-app'/.test(gv), 'GraphView 根仍为独立 .perch-app');
});

test('ui-033 面板作用域：新 CSS 无全局/宿主选择器，容器查询在，星图不被光照/后批规则命中', () => {
  // 全局/宿主裸选择器不得出现在样式模块（JS 字符串拼接后的选择器都以 .perch-app 或 @ 开头）
  for (const bad of ['\nbody{', '\nhtml{', '\n:root{', '\n*{', "\n'body{", "\n'button{"]) {
    assert.ok(!client.includes(bad), '不应存在全局样式：' + bad);
  }
  // 简单校验所有样式规则起始前的选择器：去掉 JS 字符串拼接符后，选择器片段必须含 .perch-app 或 @
  const styleStart = client.indexOf('const CSS =');
  const styleEnd = client.indexOf('const STOP_TEXT', styleStart);
  const raw = client.slice(styleStart, styleEnd).replace(/'\s*\+\s*'/g, '').replace(/`/g, '').replace(/'/g, '');
  const sels = [...raw.matchAll(/(?:^|[}\n;])\s*([^{}@\n][^{}\n]*)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.startsWith('@') && !/^(from|to|\d+%)$/.test(s));
  const bad = sels.filter((s) => !s.startsWith('const ') && !s.split(',').every((x) => x.trim().startsWith('.perch-app')));
  assert.deepEqual(bad.slice(0, 8), [], '发现未限定 .perch-app 的选择器');
  for (const q of ['container:perchpage', 'container:perchhome', 'container:perpmap', '@container perchpage', '@container perchhome', '@container perpmap']) assert.ok(client.includes(q), '容器查询存在：' + q);
  const lightLine = client.split('\n').find((l) => l.includes('.perch-app.ph-late[data-scene] .pl-mast{position:sticky')) || '';
  assert.ok(lightLine.length > 1000);
  assert.ok(!/\.pm-page|\.star|\.sky|\.graph|canvas/i.test(lightLine), '光照/后批 light.css 不针对星图元素（ui-031 的 .pm-frame feather 滤镜属图谱入口，不动）');
  assert.ok(!gv.includes('pf-') && !gv.includes('pl-'), 'GraphView 不使用壳/后批类');
});

test('ui-033 uistar 挂载/卸载模拟保持真实清理：活动集合按当前渲染清理旧组件，挂载/卸载后监听计数断言仍在', () => {
  assert.ok(uistar.includes('const active = new Set()'));
  assert.ok(uistar.includes('for (const [t, s] of states) if (!active.has(t))'));
  assert.ok(uistar.includes('p?.cleanup?.()'));
  assert.ok(/listeners|docEv|removeEventListener/.test(uistar));
});
