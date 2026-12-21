import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseWaiveLines, waiveOptions, projectBadLines, projectSelfRelation, resolveExecutedHead,
  resolveOutTarget, writeSummaryOut, compareLedgers, runLedger, PREREGISTERED_BASELINE_COMMIT, COPIES,
} from '../../tools/migrate-calibrate-owner231.mjs';
import { parseLegacyLedger, planLegacyImport } from '../../src/ledgerimport.js';
// core-273 NOTE 加固：豁免参数校验与分开、脱敏白名单投影、预注册基线 vs 实际执行版本、--out 安全排他写。
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const tool = path.join(repoRoot, 'tools', 'migrate-calibrate-owner231.mjs');
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cal231-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const legacyLine = (id, text) => JSON.stringify({ id, ts: '2026-12-01T10:00:00.000+08:00', type: 'utterance', text });
const runCli = (args) => spawnSync(process.execPath, [tool, ...args], { cwd: repoRoot, encoding: 'utf8', timeout: 30000, windowsHide: true });

test('owner231：豁免行号必须是逗号分隔正整数（与 run 一致），无值/0/负数/小数/科学计数/尾逗号全拒', () => {
  assert.deepEqual(parseWaiveLines(undefined), { ok: true, lines: [] });
  assert.deepEqual(parseWaiveLines('763'), { ok: true, lines: [763] });
  assert.deepEqual(parseWaiveLines('763, 764'), { ok: true, lines: [763, 764] });
  assert.deepEqual(parseWaiveLines('5,5,9'), { ok: true, lines: [5, 9] });
  for (const bad of [true, '', '   ', '0', '00', '-1', '1.5', '763.0', 'abc', '763,', ',763', '763,,764', '1e3', '+763', '0x10', 'NaN', 'Infinity', '99999999999999999999'])
    assert.deepEqual(parseWaiveLines(bad), { ok: false }, `should reject ${JSON.stringify(bad)}`);
});

test('owner231：run 只认 --waive-lines；compare 只认分开的 --waive-a/--waive-b，共享写法报错引导', () => {
  assert.deepEqual(waiveOptions('run', { 'waive-lines': '763' }), { ok: true, lines: [763] });
  assert.deepEqual(waiveOptions('run', {}), { ok: true, lines: [] });
  assert.equal(waiveOptions('run', { 'waive-lines': true }).ok, false);
  assert.equal(waiveOptions('run', { 'waive-lines': 'NaN' }).ok, false);
  assert.equal(waiveOptions('run', { 'waive-a': '1' }).ok, false);
  const shared = waiveOptions('compare', { 'waive-lines': '763' });
  assert.equal(shared.ok, false); assert.match(shared.why, /--waive-a and --waive-b/);
  assert.deepEqual(waiveOptions('compare', { 'waive-a': '1,2', 'waive-b': '3' }), { ok: true, a: [1, 2], b: [3] });
  assert.deepEqual(waiveOptions('compare', {}), { ok: true, a: [], b: [] });
  assert.equal(waiveOptions('compare', { 'waive-a': '0' }).ok, false);
  assert.equal(waiveOptions('compare', { 'waive-a': true }).ok, false);
  assert.equal(waiveOptions('compare', { 'waive-b': 'x' }).ok, false);
  assert.match(waiveOptions('compare', { 'waive-b': '-3' }).why, /--waive-b/);
  assert.equal(waiveOptions('other', {}).ok, false);
});

test('owner231：compare 把 waiveA/waiveB 分别交给 a/b 两本账本，报告记录 {a,b} 与基线/实跑版本', (t) => {
  const dir = tmp(t);
  const copies = { alpha: path.join(dir, 'alpha.jsonl'), beta: path.join(dir, 'beta.jsonl') };
  fs.writeFileSync(copies.alpha, [legacyLine('ev_a1', '同一句甲'), '{bad json SECRET_ALPHA_RAW', legacyLine('ev_a2', '甲独有')].join('\n') + '\n');
  fs.writeFileSync(copies.beta, [legacyLine('ev_a1', '同一句甲'), legacyLine('ev_b2', '乙独有'), '{"id":""}'].join('\n') + '\n');
  const calls = [];
  const plan = (input) => { calls.push(input.waiveLines); return planLegacyImport(input); };
  const rep = compareLedgers('alpha', 'beta', [2, 5], [3], { copies, plan });
  assert.deepEqual(calls, [[2, 5], [3]], 'a 的豁免只随 a 账本，b 的只随 b 账本');
  assert.deepEqual(rep.waiveLines, { a: [2, 5], b: [3] });
  assert.deepEqual([rep.a, rep.b, rep.common, rep.aOnly, rep.bOnly, rep.mismatches], ['alpha', 'beta', 1, 1, 1, 0]);
  assert.equal(rep.prefixMatch, true);
  assert.equal(rep.baselineCommit, PREREGISTERED_BASELINE_COMMIT);
  assert.equal(rep.preregisteredBaseline, PREREGISTERED_BASELINE_COMMIT);
  assert.notEqual(PREREGISTERED_BASELINE_COMMIT, rep.executedHead, '实跑版本不得再硬编码成预注册基线');
  assert.ok(rep.executedHead === null || /^[0-9a-f]{40}$/.test(rep.executedHead));
  assert.ok(!JSON.stringify(rep).includes('SECRET_ALPHA_RAW'), '报告不含坏行正文');
  assert.throws(() => compareLedgers('nope', 'beta', [], [], { copies }), /unknown --a/);
  assert.throws(() => compareLedgers('alpha', 'nope', [], [], { copies }), /unknown --b/);
});

test('owner231：badLines 真实结构只有 {line, why}；投影只放行白名单 line/why，附加正文/预览/未知原因不外泄', () => {
  const parsed = parseLegacyLedger(['{"id":"ev_1","ts":"2026-12-01T10:00:00.000+08:00","type":"utterance","text":"ok"}', '{bad json SECRET_BAD_BODY', '{"id":""}'].join('\n'));
  assert.deepEqual(parsed.badLines, [{ line: 2, why: 'bad-json' }, { line: 3, why: 'bad-id' }]);
  assert.deepEqual(projectBadLines(parsed.badLines), [{ line: 2, why: 'bad-json' }, { line: 3, why: 'bad-id' }]);
  const hostile = [{ line: 4, why: 'bad-json', preview: 'SECRET_PREVIEW', text: 'SECRET_TEXT', id: 'ev_secret' }, { line: 7, why: 'future-evil-why', raw: 'SECRET_RAW' }, { line: 'x', why: 'bad-old' }, null];
  const out = projectBadLines(hostile);
  assert.deepEqual(out, [{ line: 4, why: 'bad-json' }, { line: 7, why: 'other' }, { line: 0, why: 'bad-old' }, { line: 0, why: 'other' }]);
  const s = JSON.stringify(out);
  for (const w of ['SECRET_PREVIEW', 'SECRET_TEXT', 'SECRET_RAW', 'ev_secret', 'future-evil-why', 'preview']) assert.ok(!s.includes(w), 'leak ' + w);
  assert.deepEqual(projectBadLines(null), []);
  // parseLegacyLedger 非字符串的 bad-raw 也仍是白名单形状
  assert.deepEqual(projectBadLines(parseLegacyLedger(42).badLines), [{ line: 0, why: 'bad-raw' }]);
});

test('owner231：selfRelation 只投影两个布尔；真实 evaluate 结构本已只含布尔', () => {
  const hostile = { selfEvidence: true, relationEvidence: 'truthy', classes: { 'self-utterance': { sample: 'SECRET' } }, totals: { source: 9 }, raw: 'SECRET_REL' };
  const out = projectSelfRelation(hostile);
  assert.deepEqual(out, { selfEvidence: true, relationEvidence: false });
  const s = JSON.stringify(out);
  for (const w of ['SECRET', 'classes', 'totals', 'raw']) assert.ok(!s.includes(w));
  assert.deepEqual(projectSelfRelation(null), { selfEvidence: false, relationEvidence: false });
  assert.deepEqual(projectSelfRelation({ selfEvidence: 1, relationEvidence: true }), { selfEvidence: false, relationEvidence: true });
});

test('owner231：executedHead 取真实 git HEAD；git 不可用/非仓库/异常输出一律 null（不猜）', (t) => {
  const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  assert.equal(resolveExecutedHead({ run: () => ({ status: 0, stdout: sha.toUpperCase() + '\n' }) }), sha);
  assert.equal(resolveExecutedHead({ run: () => ({ status: 1, stdout: sha }) }), null);
  assert.equal(resolveExecutedHead({ run: () => { throw new Error('git missing'); } }), null);
  assert.equal(resolveExecutedHead({ run: () => ({ status: 0, stdout: 'not-a-sha' }) }), null);
  assert.equal(resolveExecutedHead({ run: () => ({ status: 0, stdout: sha + 'extra' }) }), null);
  assert.equal(resolveExecutedHead({ run: () => ({ status: 0, stdout: '' }) }), null);
  const real = resolveExecutedHead();
  assert.ok(real === null || /^[0-9a-f]{40}$/.test(real));
  const g = spawnSync('git', ['-C', repoRoot, 'rev-parse', '--verify', 'HEAD'], { encoding: 'utf8', windowsHide: true });
  if (g.status === 0 && /^[0-9a-f]{40}$/.test(String(g.stdout).trim())) assert.equal(real, String(g.stdout).trim());
  assert.equal(resolveExecutedHead({ repoDir: tmp(t) }), null, '非 git 目录如实 null');
});

test('owner231：--out 排他创建不覆盖已有文件；拒绝输入副本目录/副本文件/正式数据目录/空路径', (t) => {
  const dir = tmp(t), copiesDir = path.join(dir, 'copies'), home = path.join(dir, 'home');
  fs.mkdirSync(copiesDir, { recursive: true }); fs.mkdirSync(home, { recursive: true });
  const copies = { alpha: path.join(copiesDir, 'events.jsonl') };
  fs.writeFileSync(copies.alpha, legacyLine('ev_1', '原始副本正文') + '\n');
  const opts = { copies, home };
  // 正常：写到副本目录之外的新文件
  const out = path.join(dir, 'report.json');
  assert.equal(writeSummaryOut(out, { ok: true, n: 1 }, opts), out);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { ok: true, n: 1 });
  // 已有文件绝不覆盖（flag wx）
  fs.writeFileSync(out, 'KEEP-ME');
  assert.throws(() => writeSummaryOut(out, { ok: false }, opts), (e) => e && e.code === 'EEXIST');
  assert.equal(fs.readFileSync(out, 'utf8'), 'KEEP-ME');
  // 输入副本目录内（绝对路径、相对路径、.. 绕回、副本文件本身）一律拒绝且不落盘
  for (const badOut of [path.join(copiesDir, 'report.json'), path.join(copiesDir, 'sub', 'report.json'), path.join(dir, 'x', '..', 'copies', 'a.json'), path.join(dir, 'copies', '..', 'copies', 'b.json'), copies.alpha]) {
    assert.throws(() => resolveOutTarget(badOut, opts), /input copy directory/, badOut);
    assert.throws(() => writeSummaryOut(badOut, { ok: true }, opts), /input copy directory/, badOut);
  }
  assert.deepEqual(fs.readdirSync(copiesDir), ['events.jsonl']);
  assert.throws(() => resolveOutTarget('report.json', { ...opts, cwd: copiesDir }), /input copy directory/);
  assert.equal(resolveOutTarget('report.json', { ...opts, cwd: dir }), out);
  // 正式数据目录 ~/.dsh-perch* 一律拒绝（含不存在的子目录）
  for (const badOut of [path.join(home, '.dsh-perch', 'report.json'), path.join(home, '.dsh-perch-backup', 'x', 'report.json'), path.join(home, '.dsh-perch-evil', 'r.json')]) {
    assert.throws(() => resolveOutTarget(badOut, opts), /official ~\/\.dsh-perch data/, badOut);
    assert.throws(() => writeSummaryOut(badOut, { ok: true }, opts), /official ~\/\.dsh-perch data/);
  }
  assert.equal(fs.existsSync(path.join(home, '.dsh-perch')), false);
  // 名字相似但不是 .dsh-perch 前缀的目录、或普通文件路径不受影响
  assert.ok(path.isAbsolute(resolveOutTarget(path.join(home, 'notes', 'report.json'), opts)));
  // 空 / 无值 / 非字符串
  for (const bad of ['', '   ', null, undefined, true, 42]) { assert.throws(() => resolveOutTarget(bad, opts), /--out requires a file path/); assert.throws(() => writeSummaryOut(bad, {}, opts), /--out requires a file path/); }
  // 父目录不存在：失败安全（抛 ENOENT，不自动建目录）
  assert.throws(() => writeSummaryOut(path.join(dir, 'missing', 'report.json'), {}, opts), (e) => e && e.code === 'ENOENT');
  assert.equal(fs.existsSync(path.join(dir, 'missing')), false);
  // 未注入 copies 时，默认 COPIES 的目录同样受保护（不写、不读）
  assert.throws(() => resolveOutTarget(path.join(path.dirname(COPIES.yunque), 'x.json'), { home }), /input copy directory/);
  assert.throws(() => resolveOutTarget(path.join(path.dirname(COPIES.yunmei), 'sub', 'x.json'), { home }), /input copy directory/);
  assert.throws(() => resolveOutTarget(COPIES.yunque, { home }), /input copy directory/);
});

test('owner231：模块可被 import（顶层入口 guard 生效）；CLI 对非法豁免/未知账本在读取副本前安全退出码 2', () => {
  const c1 = runCli(['compare', '--a', 'yunke', '--b', 'yunmei', '--waive-lines', '763']);
  assert.equal(c1.status, 2); assert.match(c1.stderr, /--waive-a and --waive-b/); assert.equal(c1.stdout, ''); assert.ok(!/at .*migrate-calibrate-owner231/.test(c1.stderr), '不打印堆栈');
  const c2 = runCli(['compare', '--a', 'yunque', '--b', 'yunmei', '--waive-a', 'abc']);
  assert.equal(c2.status, 2); assert.match(c2.stderr, /bad --waive-a/);
  const c3 = runCli(['compare', '--a', 'yunque', '--b', 'yunmei', '--waive-b']);
  assert.equal(c3.status, 2); assert.match(c3.stderr, /bad --waive-b/);
  const c4 = runCli(['run', '--ledger', 'yunque', '--role', 'calibrate', '--waive-lines', '0']);
  assert.equal(c4.status, 2); assert.match(c4.stderr, /bad --waive-lines/);
  const c5 = runCli(['run', '--ledger', 'yunque', '--role', 'calibrate', '--waive-b', '3']);
  assert.equal(c5.status, 2); assert.match(c5.stderr, /--waive-lines only/);
  const c6 = runCli(['compare', '--a', 'missing-ledger', '--b', 'yunmei']);
  assert.equal(c6.status, 2); assert.match(c6.stderr, /unknown --a: missing-ledger/);
  const c7 = runCli(['bogus']);
  assert.equal(c7.status, 2); assert.match(c7.stderr, /usage:/);
  for (const c of [c1, c2, c3, c4, c5, c6, c7]) { assert.equal(c.status, 2, String(c.stderr)); assert.ok(!/SECRET/.test(c.stderr + c.stdout)); }
});

// core-282 NOTE：执行器失败装配不再由测试手工复刻——直接过生产 runLedger（仅注入合成账本与坏旧库 fixture，不读写真实副本/正式数据）。
const SYN_LEGACY = [
  { id: 'ev_u1', v: 1, ts: '2026-11-01T01:00:00.000Z', type: 'utterance', source: 'system', text: '春天的小河慢慢流过了石桥旁的柳树', refs: [] },
  { id: 'ev_u2', v: 1, ts: '2026-11-01T02:00:00.000Z', type: 'utterance', source: 'system', text: '夜里的灯塔照着远方归来的木船', refs: [] },
  { id: 'ev_u3', v: 1, ts: '2026-11-01T03:00:00.000Z', type: 'utterance', source: 'system', text: '秋天的银杏叶铺满了长长的石板路', refs: [] },
  { id: 'ev_h1', v: 1, ts: '2026-11-01T04:00:00.000Z', type: 'heard', origin: 'owner', text: '他说明天清早要去后山采蘑菇和竹笋', refs: [] },
  { id: 'ev_h2', v: 1, ts: '2026-11-01T05:00:00.000Z', type: 'heard', origin: 'owner', text: '窗外忽然传来一阵很轻的风铃声', refs: [] },
  { id: 'ev_h3', v: 1, ts: '2026-11-01T06:00:00.000Z', type: 'heard', origin: 'world', text: '院子里的旧木头门吱呀响了一声', refs: [] },
];
test('owner231/core-282：生产 runLedger 装配 bad old runner → continuityRun.ok=false(old-runner-failed)、continuity unavailable、gate continuity false 且 pass=false', (t) => {
  const dir = tmp(t);
  const rawText = SYN_LEGACY.map((x) => JSON.stringify(x)).join('\n') + '\n';
  const ledger = path.join(dir, 'synthetic-legacy.jsonl'); fs.writeFileSync(ledger, rawText, 'utf8');
  // 坏旧库：searchEvents 抛错且异常消息夹带正文/查询原文（runner 只应吐安全码，执行器 detail 也只能带安全码）
  const fixture = path.join(dir, 'bad-old-recall.mjs');
  fs.writeFileSync(fixture, "export function searchEvents(events, query) { throw new Error('内部错误：' + events[0].text + ' / ' + query); }\n", 'utf8');
  const report = runLedger({ ledger: 'synth', role: 'calibrate', waiveLines: [], 'old-recall': fixture }, { copies: { synth: ledger } });
  assert.equal(report.ledger, 'synth'); assert.equal(report.role, 'calibrate');
  assert.equal(report.copy.path, ledger); assert.equal(report.copy.eventsParsed, SYN_LEGACY.length); assert.match(report.copy.sha256, /^[0-9A-F]{64}$/);
  assert.equal(report.baselineCommit, PREREGISTERED_BASELINE_COMMIT); assert.equal(report.preregisteredBaseline, PREREGISTERED_BASELINE_COMMIT);
  assert.ok(report.executedHead === null || /^[0-9a-f]{40}$/.test(report.executedHead));
  // 生产装配如实把旧的坏 runner 记成不可用
  assert.equal(report.continuityRun.attempted, true);
  assert.equal(report.continuityRun.ok, false);
  assert.equal(report.continuityRun.why, 'old-runner-failed');
  assert.match(String(report.continuityRun.detail), /old-search-failed/);
  assert.equal(report.evaluations.continuity.unavailable, true);
  assert.equal(report.evaluations.continuity.reason, 'old-runner-failed');
  assert.equal(report.evaluations.continuity.pairedDiffsCount, 0);
  assert.equal('pairedDiffs' in report.evaluations.continuity, false, '报告里不可用时不带 pairedDiffs 数组（只记计数 0）');
  // 门禁不通过：continuity 判否，整体 pass=false、不冒充通过
  assert.equal(report.gate.categories.continuity, false);
  assert.equal(report.gate.pass, false);
  assert.ok(report.gate.failedCategories.includes('continuity'));
  assert.equal(report.checks.gatePass.ok, false); assert.equal(report.ledgerMeetsGatePass, false); assert.equal(report.allPerLedgerChecksOk, false);
  // 脱敏：合成账本正文、查询原文与注入异常原文都不进报告
  const s = JSON.stringify(report);
  for (const w of ['春天的小河', '石桥', '灯塔', '银杏', '风铃', '蘑菇', '内部错误']) assert.ok(!s.includes(w), '报告不得泄漏：' + w);
  // 只读合成账本：内容未变；报告投影字段为白名单形状
  assert.equal(fs.readFileSync(ledger, 'utf8'), rawText);
  assert.deepEqual(report.copy.badLines, []); assert.deepEqual(report.evaluations.selfRelation, { selfEvidence: true, relationEvidence: true });
  assert.deepEqual(Object.keys(report.evaluations.selfRelation).sort(), ['relationEvidence', 'selfEvidence']);
});
