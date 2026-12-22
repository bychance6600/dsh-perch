import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const client = readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8');
const lines = client.split('\n');
const light = lines.find((l) => l.includes('.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;')) || '';

test('ui-034：light.css 新增后批壳规则只在 .perch-app.ph-late[data-scene] 下生效；旧壳（无 data-scene）不命中', () => {
  assert.ok(light.length > 1000, '找到追加的 light.css 行');
  for (const s of [
    '.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;',
    '.perch-app.ph-late[data-scene] .pl-mast:before{',
    '.perch-app.ph-late[data-scene] .pl-side{',
    '.perch-app.ph-late[data-scene] .pl-brand,',
    '.perch-app.ph-late[data-scene] .pl-brand .pl-bird{',
    '.perch-app.ph-late[data-scene] .pl-mast button:focus-visible',
  ]) assert.ok(light.includes(s), s);
  // 新增 light.css 行里不得再有未限定 data-scene 的旧壳新增规则
  for (const bad of [
    '.perch-app.ph-late .pl-mast{', '.perch-app.ph-late .pl-mast:before{', '.perch-app.ph-late .pl-side{',
    '.perch-app.ph-late .pl-brand,', '.perch-app.ph-late .pl-brand{', '.perch-app.ph-late .pl-brand .pl-bird{',
    '.perch-app.ph-late .pl-mast button:focus-visible',
  ]) assert.ok(!light.includes(bad), '旧壳不应命中/残留：' + bad);
  // 新增规则中的 .pl-mast/.pl-brand/.pl-bird/.pl-side 选择器全部带 [data-scene]（容器查询内的重复规则同样限定）
  const rules = light.split('}').map((x) => x.trim()).filter(Boolean);
  for (const r of rules) {
    const sel = r.slice(r.indexOf('{') + 1);
    for (const m of sel.matchAll(/\.perch-app\.ph-late\s+\.pl-(mast|brand|bird|side)\b/g)) assert.fail('未限定选择器：' + m[0] + ' in ' + r.slice(0, 120));
  }
  for (const s of ['.perch-app.ph-late[data-scene] .pl-mast:before{inset-inline:-28px}', '.perch-app.ph-late[data-scene] .pl-side{max-height:none;overflow:visible;margin-bottom:18px}', '.perch-app.ph-late[data-scene] .pl-brand .pl-bird{width:94px}']) assert.ok(light.includes(s), s);
});

test('ui-034：保留旧后批壳窄屏导航换行（≤700 自然换行；≤430 六列 3+2），未被 data-scene 限定误伤', () => {
  assert.ok(light.includes('.perch-app.ph-late .pl-nav{display:flex;flex-wrap:wrap;overflow:visible;gap:3px 4px;padding:0}'));
  assert.ok(light.includes('.perch-app.ph-late .pl-nav{display:grid;grid-template-columns:repeat(6,1fr)}'));
  assert.ok(light.includes('.perch-app.ph-late .pl-nav button{grid-column:span 2;padding:6px 0}'));
  assert.ok(light.includes('.perch-app.ph-late .pl-nav button:nth-child(n+4){grid-column:span 3}'));
  assert.ok(light.includes('@container perchpage (max-width:430px)'));
  assert.ok(light.includes('@container perchpage (max-width:700px)'));
});

test('ui-034：ui-032 落地后 LateShell 根已挂 data-scene（限定规则正式生效且不放宽）；首批/首页规则不动', () => {
  assert.ok(client.includes('function LateShell(props) {'));
  const late = client.slice(client.indexOf('function LateShell(props) {'), client.indexOf('    return {\n      inject'));
  assert.ok(late.includes("'data-scene': scene") && late.includes("useLight('scene')"), 'ui-032 已在根上挂 data-scene');
  assert.ok(light.includes('.perch-app.ph-late[data-scene] .pl-mast{position:sticky;top:0;z-index:24;') && light.includes('.perch-app.ph-late[data-scene] .pl-brand,') && light.includes('.perch-app.ph-late[data-scene] .pl-brand .pl-wordmark{'), '限定规则仍带 [data-scene]，未放宽回无场景选择器');
  assert.ok(light.includes('.perch-app.ph-first[data-page="today"] .rd-journal{width:min(48cqw,760px)}'));
  assert.ok(light.includes('@container perchpage (max-width:850px)'));
  const flat = light.replace(/@(?:media|container|keyframes)[^{]*\{(?:[^{}]*\{[^{}]*\}\s*)*\}/g, '');
  assert.ok(flat.includes('.perch-app'));
});
