#!/usr/bin/env node
// tools/test-rewrite.mjs —— 默认测试入口（npm test）：只跑 rewrite 套件 test/rewrite/*.test.mjs。
//
// 为什么自己枚举文件、而不是把 glob / 目录交给 `node --test`：
//   - Windows cmd 不展开 glob；带引号的 glob 交给 Node，各版本 / 各平台行为不一致；
//   - `node --test test/rewrite/` 这种目录形式在 Node 26 + Windows 上有 MODULE_NOT_FOUND / spawn EPERM 的坑。
// 这里 readdir 出直接子级的 *.test.mjs，排序后把明确的相对路径交给 `node --test`（每个文件一个测试子进程）。
// 旧 0.6.x 顶层测试（test/*.test.mjs，含 161 个旧文件）原样留在仓库供参考、不参与 npm test / CI；
// 裸 `node --test` 仍然是全量发现口径（会带上旧测试，含既有 Windows 符号链接 EPERM 环境红）。
//
// 额外参数原样透传给 node（例如 `npm test -- --test-name-pattern=xxx`）。
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const suiteDir = path.join(repoRoot, 'test', 'rewrite');

let names;
try {
  names = readdirSync(suiteDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.test.mjs'))
    .map((e) => e.name)
    .sort();
} catch (err) {
  console.error(`[test-rewrite] 读不到 rewrite 套件目录 ${suiteDir}：${err.message}`);
  process.exit(1);
}
if (names.length === 0) {
  console.error(`[test-rewrite] ${suiteDir} 下没有 *.test.mjs，拒绝把空跑当绿。`);
  process.exit(1);
}

const files = names.map((name) => path.join('test', 'rewrite', name));
const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
  cwd: repoRoot,
  stdio: 'inherit',
  windowsHide: true,
});
if (result.error) {
  console.error(`[test-rewrite] 启动 node --test 失败：${result.error.message}`);
  process.exit(1);
}
if (result.signal) {
  console.error(`[test-rewrite] node --test 被信号终止：${result.signal}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
