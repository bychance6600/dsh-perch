import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../../src/${name}`, import.meta.url), 'utf8');
// 只看静态依赖（import/export ... from）；动态 import() 不算静态边。
const staticSpecifiers = (source) => {
  const out = [];
  for (const line of source.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:import|export)\b[^;'\"]*?\bfrom\s*['\"]([^'\"]+)['\"]/);
    if (m) out.push(m[1]);
  }
  return out;
};

test('架构：selfpage/inheritedview 不再形成静态导入循环', () => {
  const selfpage = read('selfpage.js');
  const inherited = read('inheritedview.js');
  const selfpageDeps = staticSpecifiers(selfpage);
  const inheritedDeps = staticSpecifiers(inherited);

  assert.ok(selfpageDeps.includes('./selfview.js'), 'selfpage.js 应 re-export selfview.js');
  assert.ok(!selfpageDeps.includes('./inheritedview.js'), 'selfpage.js 不应静态导入 inheritedview.js');
  assert.ok(inheritedDeps.includes('./selfview.js'), 'inheritedview.js 应从 selfview.js 导入纯派生逻辑');
  assert.ok(!inheritedDeps.includes('./selfpage.js'), 'inheritedview.js 不应再静态导入 selfpage.js');

  const graph = { './selfpage.js': selfpageDeps, './inheritedview.js': inheritedDeps };
  const reaches = (from, target, seen = new Set()) => {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (graph[from] ?? []).some((dep) => reaches(dep, target, seen));
  };
  assert.equal(reaches('./selfpage.js', './inheritedview.js'), false, 'selfpage.js 不应能静态到达 inheritedview.js');
  assert.match(selfpage, /await import\(['\"]\.\/inheritedview\.js['\"]\)/, 'selfPageFull 的动态 import 保持不变');
});
