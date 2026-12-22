#!/usr/bin/env node
// tools/release-check.mjs —— A9「发版前复跑」检查（零依赖、只读）。
//
// 查什么：
//   1. 零依赖：package.json 的 dependencies / peerDependencies / devDependencies 必须都是 `{}`；运行时可 import 图里只允许相对路径与 node: 内置模块。
//   2. 发布面：package.json 的 files 白名单必须带 plugin / src / cordis.patch.yml，不得再带旧 lib、tools、packages、test、docs 等；main / exports 指向的文件必须在。
//   3. 版本一致：package.json 版本 == CHANGELOG 最近已发布标题；README.md / README.en.md 的 release 徽章彼此一致。徽章版本高于 package.json 版本时记 PENDING（版本号由主人给、bump 未放行），--strict 下 PENDING 也算不过。
//   4. CHANGELOG：顶层 `## 未发布` 有汇总条目。
//   5. 测试数：README.md / README.en.md 快速开始的 `node --test` 条数互相一致；带 --run-tests 时再与实测总数比对，并只允许 Windows 既有符号链接 EPERM 一条红。
//   6. 包内容（带 --pack-json 或 --pack-cmd 时）：校验真实打包器 dry-run 的清单——禁带旧目录/内部文件、必需运行时与资产齐全、从 plugin/index.js 出发的相对 import 闭包全在包里。
//
// 用法（在仓库根目录）：
//   node tools/release-check.mjs
//   node tools/release-check.mjs --run-tests
//   node tools/release-check.mjs --pack-json pack.json --run-tests
//   node tools/release-check.mjs --pack-cmd "pnpm pack --dry-run --json"
//   node tools/release-check.mjs --json --strict
// 生成 pack.json（二选一）：
//   npm pack --dry-run --json > pack.json
//   pnpm pack --dry-run --json > pack.json
// 退出码：0 = 无 FAIL（且非 strict 或有 PENDING 时仍 0）；1 = 有 FAIL（或 --strict 下有 PENDING）；2 = 用法/输入错误。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
function flag(name) { return argv.includes(name); }
function opt(name, dflt = null) { const i = argv.indexOf(name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; }

const repo = path.resolve(opt('--repo', DEFAULT_ROOT));
const runTestsFlag = flag('--run-tests');
const strict = flag('--strict');
const asJson = flag('--json');
const packJsonFile = opt('--pack-json');
const packCmd = opt('--pack-cmd');
const targetVersionOpt = opt('--target-version');

const results = [];
function add(level, id, msg, extra) { results.push({ level, id, msg, ...(extra ? { extra } : {}) }); }
const pass = (id, msg, extra) => add('PASS', id, msg, extra);
const fail = (id, msg, extra) => add('FAIL', id, msg, extra);
const pend = (id, msg, extra) => add('PENDING', id, msg, extra);
const info = (id, msg, extra) => add('INFO', id, msg, extra);

const abs = (rel) => path.join(repo, rel);
const relOf = (p) => path.relative(repo, p).split(path.sep).join('/');
const readText = (rel) => fs.readFileSync(abs(rel), 'utf8');
const isFile = (rel) => { try { return fs.statSync(abs(rel)).isFile(); } catch { return false; } };
const isDir = (rel) => { try { return fs.statSync(abs(rel)).isDirectory(); } catch { return false; } };
const normEntry = (s) => String(s).replace(/^\.\//, '').replace(/\/+$/, '');
const fmt = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : String(n));

if (!isFile('package.json')) { console.error('找不到 package.json：' + repo); process.exit(2); }
const pkgRaw = readText('package.json');
let pkg;
try { pkg = JSON.parse(pkgRaw); } catch (e) { console.error('package.json 不是合法 JSON：' + e.message); process.exit(2); }
const record = { repo: repo.replace(/\\/g, '/'), generatedAt: new Date().toISOString(), package: pkg.name, version: pkg.version, targetVersion: targetVersionOpt || null, results, tests: null, pack: null };

// ───────────────────────── 1. 零依赖 ─────────────────────────
for (const k of ['dependencies', 'peerDependencies', 'devDependencies']) {
  const v = pkg[k];
  const ok = v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0;
  if (ok) pass('deps.' + k, `${k} = {}`);
  else fail('deps.' + k, `${k} 必须是空对象 {}（实际：${JSON.stringify(v)}）`);
}
if (pkg.optionalDependencies && Object.keys(pkg.optionalDependencies).length) fail('deps.optionalDependencies', 'optionalDependencies 非空：' + Object.keys(pkg.optionalDependencies).join('、'));
const bundled = pkg.bundledDependencies || pkg.bundleDependencies;
if (Array.isArray(bundled) ? bundled.length : bundled) fail('deps.bundled', 'bundledDependencies 必须为空');

// ───────────────────────── 2. 发布面（files / 入口） ─────────────────────────
const files = Array.isArray(pkg.files) ? pkg.files.map(normEntry) : [];
if (!files.length) fail('files.list', 'package.json.files 缺失或为空');
const ALLOWED_INSTALL = new Set(['install.ps1', 'tools/setup-ffmpeg.mjs']);
const LEGACY_RE = /^(lib|tools|packages|test|docs|samples|\.github|node_modules)(\/|$)/;
const legacy = files.filter((f) => !ALLOWED_INSTALL.has(f) && LEGACY_RE.test(f));
if (legacy.length) fail('files.legacy', 'files 仍带旧目录/内部目录：' + legacy.join('、'));
else pass('files.legacy', 'files 不含旧 lib / tools / packages / test / docs / samples 等目录（安装入口 install.ps1 / tools/setup-ffmpeg.mjs 除外）');
const REQUIRED_ENTRIES = ['plugin', 'src', 'media', 'cordis.patch.yml', 'README.md', 'README.en.md', 'CHANGELOG.md', 'NOTICE.md', 'LICENSE'];
const missingEntries = REQUIRED_ENTRIES.filter((e) => !files.includes(e));
if (missingEntries.length) fail('files.required', 'files 缺少：' + missingEntries.join('、'));
else pass('files.required', `files 共 ${files.length} 项，必需项齐全（${REQUIRED_ENTRIES.join(' / ')}${files.includes('bin') ? ' / bin' : ''}）`);
if (!files.includes('bin')) info('files.bin', 'files 未列 bin：仓库外 clone 装 ffmpeg 不会随包（AGENTS §15 约定 bin 为可选运行时资产目录）');
for (const e of files) {
  if (e === 'bin') { if (isDir('bin')) info('files.entry.bin', 'bin/ 存在，会随包带上本机 ffmpeg 运行时资产'); continue; }
  if (!fs.existsSync(abs(e))) fail('files.missing.' + e, `files 列了 ${e}，但仓库里没有这个文件/目录`);
}
const exportTargets = [];
if (typeof pkg.main === 'string') exportTargets.push(['main', pkg.main]);
if (pkg.exports && typeof pkg.exports === 'object') {
  for (const [k, v] of Object.entries(pkg.exports)) {
    if (typeof v === 'string') exportTargets.push(['exports.' + k, v]);
    else if (v && typeof v === 'object') for (const [kk, vv] of Object.entries(v)) if (typeof vv === 'string') exportTargets.push([`exports.${k}.${kk}`, vv]);
  }
}
for (const [label, target] of exportTargets) {
  const rel = normEntry(target.replace(/^\.\//, ''));
  if (isFile(rel)) pass('entry.' + label, `${label} → ${target} 存在`); else fail('entry.' + label, `${label} → ${target} 不存在`);
}

// ───────────────────────── 3. 版本一致 + 4. CHANGELOG ─────────────────────────
if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(String(pkg.version))) pass('version.format', `package.json version = ${pkg.version}`);
else fail('version.format', `package.json version 不是合法 semver：${pkg.version}`);

function badgeVersionOf(text) {
  const m = String(text).match(/badge\/release-v([0-9A-Za-z.\-]+?)-[0-9a-fA-F]{3,8}(?:[?#)"']|$)/);
  return m ? m[1].replace(/--/g, '-') : null;
}

const changelog = readText('CHANGELOG.md');
const headings = [...changelog.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => ({ title: m[1].trim(), start: m.index, contentStart: m.index + m[0].length }));
let unreleasedBullets = 0;
if (headings.length && headings[0].title === '未发布') {
  const end = headings.length > 1 ? headings[1].start : changelog.length;
  const body = changelog.slice(headings[0].contentStart, end);
  const bullets = body.split(/\r?\n/).filter((l) => /^\s*[-*]\s+\S/.test(l));
  unreleasedBullets = bullets.length;
  if (bullets.length > 0) pass('changelog.unreleased', `CHANGELOG 顶层「未发布」有汇总：${bullets.length} 条，${body.trim().length} 字符`);
  else fail('changelog.unreleased', 'CHANGELOG 顶层「未发布」存在但没有条目');
} else {
  const h0v = (headings[0] && headings[0].title.match(/^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/) || [])[1];
  const end0 = headings.length > 1 ? headings[1].start : changelog.length;
  const body0 = headings.length ? changelog.slice(headings[0].contentStart, end0) : '';
  const nb = body0.split(/\r?\n/).filter((l) => /^\s*[-*]\s+\S/.test(l)).length;
  const bt = badgeVersionOf(readText('README.md'));
  if (h0v && h0v === pkg.version && bt && pkg.version === bt && nb > 0) pass('changelog.unreleased', '已 bump 到目标版本：CHANGELOG 顶层为版本标题 ' + pkg.version + '，含 ' + nb + ' 条 → 允许');
  else fail('changelog.unreleased', 'CHANGELOG 顶层既不是「## 未发布」也不是当前版本标题：发版前须有未发布汇总，bump 后须为版本标题且有条目');
}
const released = headings.map((h) => ({ ...h, ver: (h.title.match(/^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/) || [])[1] })).filter((h) => h.ver);
if (released.length) {
  if (released[0].ver === pkg.version) pass('version.changelog', `package.json ${pkg.version} == CHANGELOG 最近已发布标题「${released[0].title}」`);
  else fail('version.changelog', `package.json ${pkg.version} ≠ CHANGELOG 最近已发布标题「${released[0].title}」`);
} else fail('version.changelog', 'CHANGELOG 里找不到已发布版本标题');

const badges = {};
for (const f of ['README.md', 'README.en.md']) {
  badges[f] = badgeVersionOf(readText(f));
}
const badgeVals = Object.values(badges).filter(Boolean);
const badgeAgree = badgeVals.length === 2 && badgeVals[0] === badgeVals[1];
if (!badgeAgree) fail('version.badge.agree', `README 两份的 release 徽章不一致/缺失：${JSON.stringify(badges)}`);
else pass('version.badge.agree', `README.md 与 README.en.md 的 release 徽章一致：v${badgeVals[0]}`);
const targetVersion = targetVersionOpt || (badgeAgree ? badgeVals[0] : null);
record.targetVersion = targetVersion;
if (targetVersion) {
  if (badgeAgree && badgeVals[0] !== targetVersion) fail('version.target.badge', `README 徽章 v${badgeVals[0]} ≠ 目标版本 ${targetVersion}`);
  if (pkg.version === targetVersion) pass('version.target', `package.json 已对齐目标版本 ${targetVersion}`);
  else pend('version.target', `package.json 仍是 ${pkg.version}，README 徽章/目标已是 v${targetVersion}：版本号由主人给、bump 未放行；bump 后须把 CHANGELOG「未发布」收成「## ${targetVersion}（日期）」再跑 --strict`);
}

// ───────────────────────── 5. README 测试数 ─────────────────────────
function readmeTotal(text, kind) {
  const re = kind === 'zh' ? /node --test[^\n]*?(\d{3,5})\s*条/ : /node --test[^\n]*?(\d{3,5})\s*total/;
  const m = text.match(re);
  return m ? Number(m[1]) : null;
}
const readmeTotals = { 'README.md': readmeTotal(readText('README.md'), 'zh'), 'README.en.md': readmeTotal(readText('README.en.md'), 'en') };
if (readmeTotals['README.md'] && readmeTotals['README.md'] === readmeTotals['README.en.md']) pass('readme.tests.agree', `README 快速开始两份都写 ${readmeTotals['README.md']} 条`);
else fail('readme.tests.agree', `README 快速开始测试数不一致/未识别：${JSON.stringify(readmeTotals)}`);

// ───────────────────────── 6. 包内容（真实打包器 dry-run 清单） ─────────────────────────
function normalizePack(parsed) {
  let p = null;
  if (Array.isArray(parsed)) p = parsed[0];
  else if (parsed && typeof parsed === 'object') {
    if (Array.isArray(parsed.files) && parsed.filename) p = parsed;
    else { const vals = Object.values(parsed); if (vals.length >= 1 && vals[0] && Array.isArray(vals[0].files)) p = vals[0]; }
  }
  if (!p) return null;
  const entries = p.files.map((f) => (typeof f === 'string' ? { path: f } : { path: f.path, size: typeof f.size === 'number' ? f.size : undefined }));
  const unpacked = typeof p.unpackedSize === 'number' ? p.unpackedSize : null;
  return { name: p.name, version: p.version, filename: p.filename, size: typeof p.size === 'number' ? p.size : null, unpackedSize: unpacked, entryCount: entries.length, entries };
}
function walk(rel, out = []) {
  for (const name of fs.readdirSync(abs(rel), { withFileTypes: true })) {
    const r = rel + '/' + name.name;
    if (name.isDirectory()) walk(r, out); else if (name.isFile()) out.push(r);
  }
  return out;
}
const IMPORT_RE = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
function relativeImports(rel) {
  const text = fs.readFileSync(abs(rel), 'utf8');
  const specs = [...text.matchAll(IMPORT_RE)].map((m) => m[1]);
  return specs;
}

let packData = null;
const packSource = packJsonFile || packCmd;
if (packSource) {
  let raw = '';
  try {
    if (packJsonFile) raw = fs.readFileSync(path.resolve(packJsonFile), 'utf8').replace(/^\uFEFF/, '');
    else {
      const r = spawnSync(packCmd, { cwd: repo, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
      if (r.status !== 0) fail('pack.cmd', `--pack-cmd 退出码 ${r.status}：${String(r.stderr || r.stdout || '').slice(0, 300)}`);
      raw = String(r.stdout || '');
    }
    const parsed = JSON.parse(raw);
    packData = normalizePack(parsed);
    if (!packData) fail('pack.parse', '包里 JSON 形状不认识（既不是 npm 也不是 pnpm pack --dry-run --json）');
  } catch (e) { fail('pack.parse', '读取/解析 pack 清单失败：' + String(e.message || e).slice(0, 300)); }
}
if (!packData) {
  if (!packSource) info('pack.skip', '没给 --pack-json / --pack-cmd：跳过包内容校验（发版前请带真实 dry-run 清单再跑）');
} else {
  const paths = packData.entries.map((e) => e.path);
  const set = new Set(paths);
  if (packData.name !== pkg.name) fail('pack.name', `包名 ${packData.name} ≠ package.json ${pkg.name}`); else pass('pack.name', `包名 ${packData.name}`);
  if (packData.version !== pkg.version) fail('pack.version', `包内版本 ${packData.version} ≠ package.json ${pkg.version}`); else pass('pack.version', `包内版本 ${packData.version}`);
  const dups = paths.filter((p, i) => paths.indexOf(p) !== i);
  if (dups.length) fail('pack.dups', '清单里有重复路径：' + [...new Set(dups)].join('、')); else pass('pack.dups', '清单无重复路径');
  const FORBIDDEN = [
    [/^(lib|tools|packages|test|docs|samples|\.github|node_modules)(\/|$)/, '旧实现/工具链/测试/内部目录'],
    [/^(AGENTS\.md|CLA\.md|CONTRIBUTING\.md|index\.html|screenshots\.json|\.npmignore|\.gitignore|\.gitattributes)$/, '内部/仓库级文件'],
    [/(^|\/)(owner\.json|config\.json|\.dev|\.tmp-plugins\.json|HANDOFF\.md|Thumbs\.db|desktop\.ini)$/, '本机状态/系统文件'],
    [/\.(log|out|err|tgz|tar\.gz|tmp)$/, '日志/打包残留'],
    [/(^|\/)(probe-.*\.mjs|peek-sessions\.mjs|probe-.*\.out\.txt)$/, '本机调试脚本'],
    [/(^|\/)\.DS_Store$/, '系统垃圾文件'],
  ];
  const forbidden = paths.filter((p) => !ALLOWED_INSTALL.has(p) && FORBIDDEN.some(([re]) => re.test(p)));
  if (forbidden.length) fail('pack.forbidden', `包里混入不该发的文件 ${forbidden.length} 个：` + forbidden.slice(0, 20).join('、') + (forbidden.length > 20 ? ' …' : ''));
  else pass('pack.forbidden', '包内无旧 lib/tools/packages/test/docs/内部文档/本地脚本/残留文件');
  const REQUIRED_PACK = ['package.json', 'plugin/index.js', 'plugin/client.js', 'cordis.patch.yml', 'README.md', 'README.en.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE.md'];
  const missingPack = REQUIRED_PACK.filter((p) => !set.has(p));
  if (missingPack.length) fail('pack.required', '包内缺必需文件：' + missingPack.join('、')); else pass('pack.required', '包内必需文件齐全：' + REQUIRED_PACK.join(' / '));
  // 运行时可 import 闭包
  const queue = ['plugin/index.js'];
  const reachable = new Set();
  const external = [];
  const unresolved = [];
  while (queue.length) {
    const cur = queue.shift();
    if (reachable.has(cur)) continue;
    reachable.add(cur);
    if (!set.has(cur)) { unresolved.push(cur + '（不在包里）'); continue; }
    for (const spec of relativeImports(cur)) {
      if (spec.startsWith('node:')) continue;
      if (!spec.startsWith('.')) { external.push({ from: cur, spec }); continue; }
      const target = relOf(path.resolve(path.dirname(abs(cur)), spec));
      if (!isFile(target)) { unresolved.push(`${cur} → ${spec}`); continue; }
      if (!set.has(target)) { unresolved.push(`${target}（不在包里）`); continue; }
      if (!reachable.has(target)) queue.push(target);
    }
  }
  if (external.length) fail('pack.external', '运行时 import 图出现非 node: 外部模块：' + external.slice(0, 8).map((e) => `${e.from} → ${e.spec}`).join('；')); else pass('pack.external', '运行时 import 图只用相对路径与 node: 内置模块（零第三方依赖）');
  if (unresolved.length) fail('pack.closure', '运行时 import 闭包有缺失：' + unresolved.slice(0, 12).join('；')); else pass('pack.closure', `运行时 import 闭包全在包里：${reachable.size} 个模块（含 plugin/index.js）`);
  // 白名单目录的磁盘文件必须全在包里（bin 例外：本机可缺）
  const missingFromPack = [];
  for (const e of files) {
    if (e === 'bin' && !isDir('bin')) continue;
    const disk = isDir(e) ? walk(e) : (isFile(e) ? [e] : []);
    for (const f of disk) if (!set.has(f)) missingFromPack.push(f);
  }
  if (missingFromPack.length) fail('pack.whitelist', `files 白名单里的文件没全进包（${missingFromPack.length}）：` + missingFromPack.slice(0, 15).join('、')); else pass('pack.whitelist', 'files 白名单内的磁盘文件全部进了包');
  // 静态资产：asset 路由白名单里的名字必须都在
  const idxText = readText('plugin/index.js');
  const am = idxText.match(/const ASSET_NAMES = new Set\(\[([^\]]*)\]\)/);
  if (am) {
    const names = [...am[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const missingAssets = names.filter((n) => !set.has('plugin/assets/' + n));
    if (missingAssets.length) fail('pack.assets', 'asset 路由白名单里的文件不在包里：' + missingAssets.join('、'));
    else pass('pack.assets', `plugin/assets 路由白名单 ${names.length} 项全在包里`);
  } else info('pack.assets', '没在 plugin/index.js 里找到 ASSET_NAMES，跳过资产白名单核对');
  // 统计
  const byTop = {};
  for (const p of paths) { const top = p.split('/')[0]; byTop[top] = (byTop[top] || 0) + 1; }
  const diskUnpacked = paths.reduce((s, p) => { try { return s + fs.statSync(abs(p)).size; } catch { return s; } }, 0);
  record.pack = { source: packJsonFile || packCmd, filename: packData.filename, entryCount: packData.entryCount, size: packData.size, unpackedSize: packData.unpackedSize ?? diskUnpacked, unpackedSource: packData.unpackedSize !== null ? 'packer-json' : 'disk-sum', byTop, reachableRuntimeModules: reachable.size };
  pass('pack.summary', `包清单 ${packData.entryCount} 个文件；tarball ${packData.size !== null ? fmt(packData.size) + ' 字节' : '大小未报告（该打包器 JSON 不带 size）'}；解包 ${fmt(packData.unpackedSize ?? diskUnpacked)} 字节（${packData.unpackedSize !== null ? '打包器报告' : '按磁盘求和'}）`, { byTop });
}

// ───────────────────────── 7. 全量测试（可选 --run-tests） ─────────────────────────
if (runTestsFlag) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--test'], { cwd: repo, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 15 * 60 * 1000, windowsHide: true });
  const out = String(r.stdout || '') + (r.stderr || '');
  const wallMs = Date.now() - t0;
  const num = (label) => { const m = out.match(new RegExp('^\\s*ℹ\\s+' + label + '\\s+(\\d+)', 'm')); return m ? Number(m[1]) : null; };
  const totals = { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped'), cancelled: num('cancelled'), todo: num('todo'), exitCode: r.status, wallMs };
  // 解析失败块：spec reporter 的「✖ failing tests:」段，每块以 `test at <file>:<line>:<col>` 开头
  const failures = [];
  const sec = out.indexOf('✖ failing tests:');
  if (sec >= 0) {
    const tail = out.slice(sec);
    const parts = tail.split(/\r?\n(?=test at )/);
    for (const b of parts) {
      const fm = b.match(/^test at (.+?):(\d+):\d+/);
      if (!fm) continue;
      const nm = b.match(/^✖ (.+?)(?:\s+\([^)]*\))?\s*$/m);
      const em = b.match(/^\s+(?:Error|TypeError|AssertionError|RangeError|ReferenceError|SyntaxError):\s*(.+)$/m) || b.match(/^\s{2,}(\S.*)$/m);
      failures.push({ file: fm[1].replace(/\\/g, '/'), line: Number(fm[2]), name: nm ? nm[1].trim() : '(未解析出名字)', error: em ? em[1].trim().slice(0, 300) : '' });
    }
  }
  const knownRed = (f) => process.platform === 'win32' && /EPERM/.test(f.error) && (/软链接|symlink/i.test(f.name) || /(^|\/)test\/qq-channel\.test\.mjs$/.test(f.file));
  const unknown = failures.filter((f) => !knownRed(f));
  const known = failures.filter((f) => knownRed(f));
  record.tests = { ...totals, failures: failures.map((f) => ({ ...f, knownEnvRed: knownRed(f) })) };
  if (totals.tests === null) fail('tests.parse', `没能从 node --test 输出解析汇总（exit=${r.status}）：` + out.slice(-300).replace(/\s+/g, ' '));
  else {
    const sum = (totals.pass || 0) + (totals.fail || 0) + (totals.skipped || 0) + (totals.cancelled || 0) + (totals.todo || 0);
    if (sum !== totals.tests) fail('tests.arithmetic', `测试计数不自洽：tests=${totals.tests}，pass+fail+skipped+cancelled+todo=${sum}`);
    if (unknown.length === 0) pass('tests.red', `全量 node --test：${totals.tests} 条 / ${totals.pass} 过 / ${totals.fail} 红 / ${totals.skipped} skip（${(totals.wallMs / 1000).toFixed(1)}s）；红：${known.length ? known.map((f) => `${f.file}:${f.line} 既有 Windows 符号链接 EPERM`).join('；') : '无'}`);
    else fail('tests.red', `全量 node --test 有 ${unknown.length} 条新增红（总 ${totals.tests} 条 / ${totals.pass} 过 / ${totals.fail} 红 / ${totals.skipped} skip）：` + unknown.slice(0, 6).map((f) => `${f.file}:${f.line} ${f.name} :: ${f.error}`).join(' ｜ '));
    if (known.length) info('tests.knownEnvRed', `已知环境红 ${known.length} 条（Windows 无符号链接权限）：` + known.map((f) => `${f.file}:${f.line} ${f.name}`).join('；'));
    if (readmeTotals['README.md'] && totals.tests === readmeTotals['README.md']) pass('readme.tests.match', `README 写的 ${readmeTotals['README.md']} 条 == 实测 ${totals.tests} 条`);
    else fail('readme.tests.match', `README 写的 ${readmeTotals['README.md']} 条 ≠ 实测 ${totals.tests} 条（或 README 未识别）`);
  }
}

// ───────────────────────── 汇总输出 ─────────────────────────
const count = (lv) => results.filter((r) => r.level === lv).length;
const summary = { pass: count('PASS'), fail: count('FAIL'), pending: count('PENDING'), info: count('INFO') };
record.summary = summary;
record.exitCode = summary.fail > 0 || (strict && summary.pending > 0) ? 1 : 0;

if (asJson) console.log(JSON.stringify(record, null, 2));
else {
  console.log(`A9 发版前复跑检查 · ${record.package}@${record.version}${targetVersion ? ` → 目标 v${targetVersion}` : ''} · ${repo}`);
  for (const r of results) {
    console.log(`[${r.level}] ${r.id}: ${r.msg}`);
    if (r.extra && r.extra.byTop) console.log('       按顶层目录：' + Object.entries(r.extra.byTop).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
  }
  console.log(`—— 合计：PASS ${summary.pass} · FAIL ${summary.fail} · PENDING ${summary.pending} · INFO ${summary.info}${strict ? '（--strict）' : ''}`);
}
process.exit(record.exitCode);
