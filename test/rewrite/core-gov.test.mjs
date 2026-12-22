// 运行治理接线回归（wire-gov）：走 plugin.apply 真实挂载路径。
// 覆盖 lifecycle（running.json/未干净退出）、log（<root>/logs/perch.log）、selfcheck（启动自检只报事实不拦启动）、
// logpolicy（只读校验/呈现，不驱动 log.js）、anchor（启动校验 + 成功才刷新锚点，坏账本只告警不覆盖）、
// perceiveexec（describeFfmpegAsset → 启动日志资产说明）。只用临时目录 + 合成数据；不触模型/QQ/网络；不改路由/ACL/账本 schema。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { apply, startGovernance, stopGovernance } from '../../plugin/index.js';
import { markRunning, markCleanExit } from '../../src/lifecycle.js';
import { openLedger } from '../../src/ledger.js';
import { readAnchor, verifyLedger, writeAnchor } from '../../src/anchor.js';
import { validateEvent } from '../../src/event.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';

const off = () => {};
const NO_FF = { PATH: '', PATHEXT: '' };
// core-242 NOTE 加固：独立写死对外口径，不从生产常量抄预期。
// 工具：挂载注册的是她的 11 个自有工具（perch_*）；CHANGELOG core-048 说的 18 是插件页可放行的宿主工具 + 定时工具集合，两个口径不同。
const EXPECTED_PERCH_TOOLS = [
  'perch_remember', 'perch_reflect', 'perch_replay', 'perch_recall', 'perch_diary',
  'perch_say', 'perch_read', 'perch_watch', 'perch_sticker', 'perch_hear', 'perch_look',
];
// 审计口径的 3 条匿名 / 无 peer 路由：host-compat 与 qq-status 是 getOnly 裸处理，entry 只回 continueEntry 规则（不读账本、不改数据）。
const EXPECTED_ANON_ROUTES = ['/perch/api/host-compat', '/perch/api/qq-status', '/perch/api/entry'];
/** 递归收集一个对象里的所有字符串叶子（解析后的字段值，不是 JSON 文本）。 */
function stringLeaves(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) stringLeaves(item, out);
  else if (value !== null && typeof value === 'object') for (const v of Object.values(value)) stringLeaves(v, out);
  return out;
}
const tmpRoot = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-gov-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** 假宿主 ctx：收集 routes/tools/disposers；apply 真挂载，dispose 真调所有清理函数（含 bootstrap effect 的治理清理）。 */
function harness(t, config) {
  const routes = [];
  const tools = [];
  const disposers = [];
  const ctx = {
    webServer: { register(route) { routes.push(route); return off; } },
    tools: { register(tool) { tools.push(tool); return off; }, guard() { return off; } },
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); return d; },
  };
  apply(ctx, config);
  const dispose = () => { for (const d of disposers.splice(0)) { try { d(); } catch { /* 清理不抛 */ } } };
  t.after(dispose);
  return { ctx, routes, tools, disposers, dispose };
}
const markerPath = (root) => join(root, 'logs', 'running.json');
const logPath = (root) => join(root, 'logs', 'perch.log');
const logLines = (root) => readFileSync(logPath(root), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const govCfg = (root, extra = {}) => ({ root, env: NO_FF, appDir: join(root, 'no-app'), ...extra });
let sampleSeq = 0;
const sample = () => ({
  id: `ev-gov-${(sampleSeq += 1)}`, turn_id: 'turn-gov', type: 'utterance', ts: '2026-12-20T10:00:00+08:00',
  body: '合成的治理测试原话', source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null },
});

test('apply 真挂载：写 running.json 与 perch.log；selfcheck 真写 logs.probe 且三项 ok；logpolicy 只读呈现冲突；路由 34（匿名 3）/ 自有工具 11 独立口径不变；dispose 删标记', (t) => {
  const root = tmpRoot(t);
  const h = harness(t, govCfg(root));
  assert.equal(existsSync(markerPath(root)), true, '启动后 running.json 落盘');
  const marker = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.equal(marker.pid, process.pid);
  assert.ok(Number.isFinite(Date.parse(marker.startedAt)), 'startedAt 可解析');

  const lines = logLines(root);
  // log.js 真实写盘；selfcheck 自己的 logs.probe 行也在
  assert.ok(lines.some((l) => l.component === 'selfcheck' && l.event === 'logs.probe' && l.level === 'info'));
  const sc = lines.find((l) => l.component === 'governance' && l.event === 'start.selfcheck');
  assert.ok(sc, '启动自检结果写进日志');
  assert.equal(sc.level, 'info');
  assert.equal(sc.ctx.ok, true);
  assert.equal(sc.ctx.checks, 'data-dir:ok | config:ok | logs:ok');
  // logpolicy：默认 10MB/5 份/30 天/encrypt:true 被校验并只说只读；log.js 实际 5MB/3 份/不加密如实并列
  const lp = lines.find((l) => l.event === 'start.log-policy');
  assert.ok(lp);
  assert.equal(lp.level, 'info');
  assert.match(lp.msg, /只读不生效/);
  assert.equal(lp.ctx.policyMaxBytes, 10 * 1024 * 1024);
  assert.equal(lp.ctx.policyMaxFiles, 5);
  assert.equal(lp.ctx.policyRetentionDays, 30);
  assert.equal(lp.ctx.policyEncrypt, true);
  assert.equal(lp.ctx.actualMaxBytes, 5 * 1024 * 1024);
  assert.equal(lp.ctx.actualKeep, 3);
  assert.equal(lp.ctx.actualEncrypt, false);
  assert.equal(lp.ctx.policyReasons, 'none');
  // perceiveexec.describeFfmpegAsset → 启动日志：无 ffmpeg 时说看视频用不了
  const asset = lines.find((l) => l.event === 'start.assets');
  assert.ok(asset);
  assert.equal(asset.ctx.ok, false);
  assert.match(asset.msg, /看视频用不了/);
  assert.ok(lines.some((l) => l.event === 'start.ready'));
  // 对外契约不变：42 条路由、其中 3 条匿名 / 无 peer；她的自有工具 11 个（独立清单，不是与生产共享的常量）。
  assert.equal(h.routes.length, 44);
  assert.equal(EXPECTED_ANON_ROUTES.length, 3);
  const registeredPaths = new Set(h.routes.map((r) => r.path));
  for (const p of EXPECTED_ANON_ROUTES) assert.ok(registeredPaths.has(p), `匿名/无 peer 路由 ${p} 仍在注册表里`);
  assert.equal(h.tools.length, 11, '自有工具数独立锁死 11');
  assert.deepEqual(h.tools.map((x) => x.name), EXPECTED_PERCH_TOOLS);
  assert.deepEqual([...PERCH_TOOLS], EXPECTED_PERCH_TOOLS, '生产工具面与独立清单一致');
  assert.equal(h.disposers.length, 46, 'effect 注册数与挂载前口径一致（治理清理挂在既有 bootstrap 清理上）');

  h.dispose();
  assert.equal(existsSync(markerPath(root)), false, '干净退出删掉 running.json');
  assert.equal(stopGovernance({ root: tmpRoot(t) }), true, '标记本来不存在也算成功');
});

test('无数据根（config 为空/怪值）：治理不启用、不抛、路由仍 34', (t) => {
  for (const config of [{}, undefined, { root: 42 }]) {
    const h = harness(t, config);
    assert.equal(h.routes.length, 44);
  }
  // 直接调也永不抛
  assert.doesNotThrow(() => { const s = startGovernance(null); assert.equal(s.root, null); assert.equal(stopGovernance(s), true); });
});

test('logpolicy 只读：config.logPolicy 给极小合法阈值也不驱动 log.js 轮转/加密（仍 5MB/3 份/明文单文件），只被校验记录', (t) => {
  const root = tmpRoot(t);
  harness(t, govCfg(root, { logPolicy: { maxBytes: 1, maxFiles: 1, retentionDays: 1, encrypt: true } }));
  const lines = logLines(root);
  assert.ok(lines.length >= 3, '多条日志都写在同一个 perch.log');
  assert.equal(existsSync(join(root, 'logs', 'perch.log.1')), false, 'maxBytes:1 若生效早就轮转了');
  const lp = lines.find((l) => l.event === 'start.log-policy');
  assert.equal(lp.level, 'info');
  assert.equal(lp.ctx.policyMaxBytes, 1);
  assert.equal(lp.ctx.policyMaxFiles, 1);
  assert.equal(lp.ctx.policyRetentionDays, 1);
  assert.equal(lp.ctx.actualMaxBytes, 5 * 1024 * 1024);
  assert.equal(lp.ctx.actualKeep, 3);
  assert.equal(lp.ctx.actualEncrypt, false);
});

test('logpolicy 只读：坏字段按 resolveLogPolicy 回落缺省并列 reasons（warn），不影响日志照写', (t) => {
  const root = tmpRoot(t);
  harness(t, govCfg(root, { logPolicy: { encrypt: false, maxFiles: 0 } }));
  const lp = logLines(root).find((l) => l.event === 'start.log-policy');
  assert.equal(lp.level, 'warn');
  assert.equal(lp.ctx.policyOk, true);
  assert.equal(lp.ctx.ok, false);
  assert.equal(lp.ctx.policyReasons, 'encrypt-off,bad-maxFiles');
  assert.equal(lp.ctx.policyEncrypt, true);
  assert.equal(lp.ctx.policyMaxFiles, 5);
  assert.equal(lp.ctx.actualEncrypt, false);
});

test('上次未干净退出：旧 running.json 经 reportUnclean 写成 warn（E_CRASH / previousPid / startedAt），随后被本次标记覆盖；dispose 删当前标记', (t) => {
  const root = tmpRoot(t);
  markRunning({ root, pid: 424242, now: () => new Date('2026-12-20T00:00:00.000Z') });
  const h = harness(t, govCfg(root));
  const un = logLines(root).find((l) => l.event === 'start.unclean');
  assert.ok(un, '未干净退出写一行 warn');
  assert.equal(un.level, 'warn');
  assert.equal(un.component, 'governance');
  assert.equal(un.code, 'E_CRASH');
  assert.equal(un.ctx.previousPid, 424242);
  assert.equal(un.ctx.startedAt, '2026-12-20T00:00:00.000Z');
  const nowMarker = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.equal(nowMarker.pid, process.pid, '当前标记覆盖旧标记');
  assert.equal(typeof nowMarker.instanceId, 'string');
  h.dispose();
  assert.equal(existsSync(markerPath(root)), false);

  // 干净退出后在同一数据根再启动：只看第二次启动新增的日志，不得再出现 start.unclean。
  const firstRun = logLines(root);
  assert.ok(firstRun.some((l) => l.event === 'start.unclean'), '第一次启动确实报过旧标记不洁');
  const h2 = harness(t, govCfg(root));
  const secondRun = logLines(root).slice(firstRun.length);
  assert.ok(secondRun.length > 0, '第二次启动确实新增了日志');
  assert.ok(secondRun.some((l) => l.event === 'start.ready'), '第二次启动跑完治理就绪步骤');
  assert.equal(secondRun.some((l) => l.event === 'start.unclean'), false, '同根干净退出后再启动不写 start.unclean');
  assert.equal(existsSync(markerPath(root)), true, '第二次启动写下了自己的标记');
  h2.dispose();
  assert.equal(existsSync(markerPath(root)), false, '第二次干净退出也删自己的标记');
});

test('热重载/多实例：旧实例 dispose 只删自己写下的标记，不误删后来实例的 running.json（身份靠 instanceId，不靠等待）', (t) => {
  const root = tmpRoot(t);
  const h1 = harness(t, govCfg(root));
  const first = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  const h2 = harness(t, govCfg(root));
  const mine = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.equal(mine.pid, first.pid);
  assert.notEqual(mine.instanceId, first.instanceId, '两次挂载的实例身份不同');
  h1.dispose();
  assert.equal(existsSync(markerPath(root)), true, '旧实例不删新实例写下的标记');
  assert.deepEqual(JSON.parse(readFileSync(markerPath(root), 'utf8')), mine);
  h2.dispose();
  assert.equal(existsSync(markerPath(root)), false);
});

test('确定性碰撞（同进程同一毫秒）：startGovernance 两次启动 pid+startedAt 完全相同，靠 instanceId 区分；旧 stop 不删新标记', (t) => {
  const root = tmpRoot(t);
  const frozen = () => new Date('2026-12-20T10:00:00.000Z');
  const s1 = startGovernance(govCfg(root), { now: frozen });
  const m1 = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  const s2 = startGovernance(govCfg(root), { now: frozen });
  const m2 = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.equal(m1.pid, m2.pid, '同一进程');
  assert.equal(m1.startedAt, m2.startedAt, '同一 startedAt（固定时钟）');
  assert.equal(typeof m1.instanceId, 'string');
  assert.notEqual(m1.instanceId, m2.instanceId, '独立实例 id 打破 pid+startedAt 碰撞');
  assert.equal(stopGovernance(s1), false, '旧实例的 stop 发现归属不符：不删');
  assert.deepEqual(JSON.parse(readFileSync(markerPath(root), 'utf8')), m2, '新实例的标记原封不动');
  assert.equal(stopGovernance(s2), true, '真正的主人 stop 才删');
  assert.equal(existsSync(markerPath(root)), false);
  assert.equal(s1.report.marker.instanceId, m1.instanceId);
  assert.equal(s2.report.marker.instanceId, m2.instanceId);
});

test('并发交错：新实例持续接管写 running.json 时，旧实例持有的 expect 清理不掉最新标记（跨线程真实互斥）', async (t) => {
  const root = tmpRoot(t);
  const oldMarker = markRunning({ root, pid: 4242, now: () => new Date('2026-12-20T00:00:00.000Z') });
  const url = new URL('../../src/lifecycle.js', import.meta.url).href;
  const code = [
    "const { workerData, parentPort } = require('node:worker_threads');",
    '(async () => {',
    '  const life = await import(workerData.url);',
    '  let last = null; let n = 0;',
    '  for (let i = 0; i < workerData.iters; i += 1) {',
    "    if (workerData.role === 'writer') { last = life.markRunning({ root: workerData.root }); }",
    '    else { life.markCleanExit({ root: workerData.root, expect: workerData.expect }); }',
    '    n += 1;',
    '  }',
    '  parentPort.postMessage({ n, last });',
    '})().catch((e) => parentPort.postMessage({ error: String((e && e.stack) || e) }));',
  ].join('\n');
  const run = (role, iters) => new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: { url, root, role, iters, expect: role === 'stopper' ? oldMarker : undefined } });
    let msg = null;
    w.once('message', (m) => { msg = m; });
    w.once('error', reject);
    w.once('exit', (exitCode) => resolve({ exitCode, msg }));
  });
  const [writer, stopper] = await Promise.all([run('writer', 300), run('stopper', 900)]);
  for (const r of [writer, stopper]) {
    assert.equal(r.exitCode, 0);
    assert.equal(r.msg && r.msg.error, undefined, `worker 不应报错：${r.msg && r.msg.error}`);
  }
  assert.equal(writer.msg.n, 300);
  assert.equal(stopper.msg.n, 900);
  // 写者最后一次接管之后，持旧 expect 的清理者无论怎么交错都不该删掉它；running.json 必须仍是最后那个实例的标记。
  const onDisk = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.deepEqual(onDisk, writer.msg.last, '最新标记仍在盘上且属于最后一次接管的实例');
  assert.notEqual(onDisk.instanceId, oldMarker.instanceId);
  assert.equal(markCleanExit({ root, expect: oldMarker }), false, '旧实例再清一次也不动新标记');
  assert.deepEqual(JSON.parse(readFileSync(markerPath(root), 'utf8')), onDisk);
  assert.equal(markCleanExit({ root, expect: onDisk }), true, '最后接管的实例自己可以干净退出');
  assert.equal(existsSync(markerPath(root)), false);
  assert.equal(existsSync(`${markerPath(root)}.lock`), false, '互斥锁已释放，不残留');
});

test('selfcheck 只报事实不拦启动：<root>/config.json 坏 JSON → config:E_CONFIG 写 warn，服务照常挂载、running.json 照写', (t) => {
  const root = tmpRoot(t);
  writeFileSync(join(root, 'config.json'), '{ 坏掉的 JSON');
  const h = harness(t, govCfg(root));
  const sc = logLines(root).find((l) => l.event === 'start.selfcheck');
  assert.ok(sc);
  assert.equal(sc.level, 'warn');
  assert.equal(sc.ctx.ok, false);
  assert.equal(sc.ctx.checks, 'data-dir:ok | config:E_CONFIG | logs:ok');
  assert.equal(existsSync(markerPath(root)), true);
  assert.equal(h.routes.length, 44);
});

test('selfcheck/logs 写不进去：只报事实，apply 与清理都不抛；路由 34 照常注册；不留 running.json', (t) => {
  const root = tmpRoot(t);
  writeFileSync(join(root, 'logs'), 'logs 被同名文件占着');
  const stderrWrite = process.stderr.write;
  const noise = [];
  process.stderr.write = ((chunk) => { noise.push(String(chunk)); return true; });
  try {
    let h;
    assert.doesNotThrow(() => { h = harness(t, govCfg(root)); });
    assert.equal(h.routes.length, 44);
    assert.equal(existsSync(markerPath(root)), false);
    assert.ok(noise.some((s) => s.includes('[log] write failed')), 'log.js 写失败走 softFail，不抛');
    assert.doesNotThrow(() => h.dispose());
  } finally {
    process.stderr.write = stderrWrite;
  }
});

test('anchor 启动校验：无账本不写锚点；有账本校验通过才写 anchor.json（seq/root_hash 匹配账本尾）且账本零改动；再增长则刷新到新尾巴', (t) => {
  const root = tmpRoot(t);
  const ledgerFile = join(root, 'events.jsonl');
  const anchorFile = join(root, 'anchor.json');
  const cfg = govCfg(root, { ledgerFile });
  let h = harness(t, cfg);
  assert.equal(existsSync(anchorFile), false, '没有账本就没有可锚的条目');
  h.dispose();

  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample());
  ledger.append(sample());
  const before = readFileSync(ledgerFile, 'utf8');
  h = harness(t, cfg);
  const anchor = readAnchor({ file: anchorFile });
  assert.equal(anchor.exists, true);
  assert.equal(anchor.format, 1);
  assert.equal(anchor.seq, 2);
  assert.equal(anchor.root_hash, ledger.tail().self_hash);
  assert.equal(readFileSync(ledgerFile, 'utf8'), before, '治理不改账本本体一字节');
  assert.ok(logLines(root).some((l) => l.event === 'start.ledger-anchor' && l.level === 'info' && l.ctx.ok === true));
  h.dispose();

  ledger.append(sample());
  h = harness(t, cfg);
  const grown = readAnchor({ file: anchorFile });
  assert.equal(grown.seq, 3, '再次健康启动刷新锚点到新尾巴');
  assert.equal(grown.root_hash, ledger.tail().self_hash);
  const after = readFileSync(ledgerFile, 'utf8');
  assert.ok(after.startsWith(before), '原有事件行未被改写');
  assert.equal(after.split('\n').filter(Boolean).length, 3);
  h.dispose();
});

test('anchor 校验失败只告警不硬接：账本被截尾 → warn 含 truncated，旧锚点不被覆盖、账本不被修', (t) => {
  const root = tmpRoot(t);
  const ledgerFile = join(root, 'events.jsonl');
  const anchorFile = join(root, 'anchor.json');
  const cfg = govCfg(root, { ledgerFile });
  let h = harness(t, cfg);
  h.dispose();
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample());
  ledger.append(sample());
  ledger.append(sample());
  h = harness(t, cfg);
  h.dispose();
  assert.equal(readAnchor({ file: anchorFile }).seq, 3);

  const lines = readFileSync(ledgerFile, 'utf8').split('\n').filter(Boolean);
  const truncatedText = `${lines.slice(0, 2).join('\n')}\n`;
  writeFileSync(ledgerFile, truncatedText); // 只动测试临时账本：模拟截尾
  const anchorBefore = readFileSync(anchorFile, 'utf8');
  h = harness(t, cfg);
  const warn = logLines(root).filter((l) => l.event === 'start.ledger-anchor' && l.level === 'warn').at(-1);
  assert.ok(warn, '截尾被发现并告警');
  assert.equal(warn.ctx.ok, false);
  assert.match(warn.ctx.problems, /truncated/);
  assert.equal(readFileSync(anchorFile, 'utf8'), anchorBefore, '校验失败不得覆盖旧锚点');
  assert.equal(readFileSync(ledgerFile, 'utf8'), truncatedText, '检测器不修账本');
  assert.equal(h.routes.length, 44, '校验失败不拦启动');
  h.dispose();
});

test('perceiveexec → 启动日志资产说明：ffmpeg 来源 env 写来源名与「来源 env」，解析后字段不含绝对路径（反斜杠与正斜杠两种形式），且不 spawn 子进程', async (t) => {
  const root = tmpRoot(t);
  const binDir = tmpRoot(t);
  const fake = join(binDir, 'ffmpeg-fixture.bin');
  writeFileSync(fake, 'synthetic');
  // 可观测的「未 spawn」断言：把包装器装到 child_process 的 CJS 导出并同步到 ESM named exports，
  // 先自检 ESM 命名空间确实拿到了包装函数（否则拦截是空测），再在整个挂载期间计数。
  const calls = [];
  const names = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
  const orig = {};
  for (const name of names) {
    orig[name] = childProcess[name];
    childProcess[name] = function patched(...args) { calls.push(name); return orig[name].apply(this, args); };
  }
  syncBuiltinESMExports();
  try {
    const esm = await import('node:child_process');
    assert.equal(esm.spawnSync, childProcess.spawnSync, '拦截器已同步到 ESM named export（自检，防空测）');
    assert.equal(esm.spawn, childProcess.spawn);
    assert.equal(esm.execFileSync, childProcess.execFileSync);
    const h = harness(t, govCfg(root, { env: { DSH_ROOST_FFMPEG: fake } }));
    assert.equal(calls.length, 0, '治理挂载期间没有调用任何 child_process 启动子进程（资产探测只查文件）');
    h.dispose();
    assert.equal(calls.length, 0, '卸载清理也不启动子进程');
  } finally {
    for (const name of names) childProcess[name] = orig[name];
    syncBuiltinESMExports();
  }
  const asset = logLines(root).find((l) => l.event === 'start.assets');
  assert.equal(asset.ctx.ok, true);
  assert.match(asset.msg, /DSH_ROOST_FFMPEG/);
  assert.match(asset.msg, /来源 env/);
  // 直接检查解析后的字符串字段（不是 JSON 文本：JSON 会把反斜杠转义，字符串包含检查会漏掉 Windows 绝对路径）。
  const leaves = stringLeaves(asset);
  assert.ok(leaves.length >= 2, 'asset 记录里有 msg 与 ctx 字段');
  const fakeSlash = fake.replace(/\\/g, '/');
  for (const s of leaves) {
    assert.equal(s.includes(fake), false, `解析后字段不得含反斜杠绝对路径：${s}`);
    assert.equal(s.includes(fakeSlash), false, `解析后字段不得含正斜杠绝对路径：${s}`);
  }
  assert.equal(leaves.some((s) => s.includes('ffmpeg-fixture.bin')), false, '说明只讲来源名，不含路径或文件名');
});

test('anchor 绑定已校验尾：verifyLedger 给出 {seq, root_hash}；writeAnchor({expected}) 在账本被并发追加/同长替换后拒写、旧锚点不动', (t) => {
  const root = tmpRoot(t);
  const ledgerFile = join(root, 'events.jsonl');
  const anchorFile = join(root, 'anchor.json');
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample());
  ledger.append(sample());
  const v2 = verifyLedger({ ledgerFile, anchorFile });
  assert.equal(v2.ok, true);
  assert.deepEqual(v2.tail, { seq: 2, root_hash: ledger.tail().self_hash }, '校验通过时给出绑定过的尾序号与哈希');
  const a2 = writeAnchor({ file: anchorFile, ledgerFile, expected: v2.tail });
  assert.equal(a2.seq, 2);
  assert.equal(readAnchor({ file: anchorFile }).root_hash, v2.tail.root_hash);
  const anchorBefore = readFileSync(anchorFile, 'utf8');

  // 并发追加：校验之后账本多了一条（尾变了）→ 拿旧 expected 刷新必须拒写，锚点仍是 seq 2。
  ledger.append(sample());
  assert.throws(() => writeAnchor({ file: anchorFile, ledgerFile, expected: v2.tail }), (e) => e && e.code === 'E_LEDGER_APPEND');
  assert.equal(readFileSync(anchorFile, 'utf8'), anchorBefore, '尾对不上时旧锚点一字节不动');
  assert.equal(readAnchor({ file: anchorFile }).seq, 2, '没有把未校验的 seq 3 落成锚点');
  // 序号相同、哈希不同：只看 seq 会误放行，必须同时比 root_hash。
  const wrongHash = { seq: 3, root_hash: v2.tail.root_hash }; // seq 对上了（3），哈希是旧的
  assert.throws(() => writeAnchor({ file: anchorFile, ledgerFile, expected: wrongHash }), (e) => e && e.code === 'E_LEDGER_APPEND');
  assert.equal(readFileSync(anchorFile, 'utf8'), anchorBefore, '同序号不同哈希同样拒写，旧锚点不动');
  // 同长整体替换（另一份合法链，条数相同 seq=3 但尾哈希不同）：旧的 v2.tail 与 wrongHash 都拒写；重新校验拿到新尾才允许刷新。
  const altFile = join(root, 'alt-events.jsonl');
  const alt = openLedger({ file: altFile });
  alt.append(sample());
  alt.append(sample());
  alt.append({ ...sample(), body: '合成的治理测试原话（被并发改写）' });
  assert.equal(alt.tail().seq, 3);
  assert.notEqual(alt.tail().self_hash, wrongHash.root_hash);
  writeFileSync(ledgerFile, readFileSync(altFile, 'utf8'));
  assert.throws(() => writeAnchor({ file: anchorFile, ledgerFile, expected: v2.tail }), (e) => e && e.code === 'E_LEDGER_APPEND');
  assert.throws(() => writeAnchor({ file: anchorFile, ledgerFile, expected: wrongHash }), (e) => e && e.code === 'E_LEDGER_APPEND');
  assert.equal(readFileSync(anchorFile, 'utf8'), anchorBefore);
  const v3 = verifyLedger({ ledgerFile, anchorFile });
  assert.equal(v3.ok, true);
  assert.equal(v3.tail.seq, 3);
  assert.notEqual(v3.tail.root_hash, v2.tail.root_hash);
  const a3 = writeAnchor({ file: anchorFile, ledgerFile, expected: v3.tail });
  assert.equal(a3.seq, 3);
  assert.equal(readAnchor({ file: anchorFile }).root_hash, v3.tail.root_hash);
  // expected 形状非法：直接拒（E_BAD_ARGUMENT），不落锚点。
  assert.throws(() => writeAnchor({ file: anchorFile, ledgerFile, expected: { seq: 3 } }), (e) => e && e.code === 'E_BAD_ARGUMENT');
});

test('anchor 校验后并发改写（接线层 TOCTOU）：startGovernance 只在尾仍是校验过的那对时才落锚点；对不上则 warn、旧锚点不动、启动继续', (t) => {
  const root = tmpRoot(t);
  const ledgerFile = join(root, 'events.jsonl');
  const anchorFile = join(root, 'anchor.json');
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample());
  ledger.append(sample());
  const cfg = govCfg(root, { ledgerFile });
  // 先由一次正常启动写下 seq 2 的旧锚点。
  const first = startGovernance(cfg);
  assert.equal(readAnchor({ file: anchorFile }).seq, 2);
  stopGovernance(first);
  const anchorBefore = readFileSync(anchorFile, 'utf8');

  // 模拟「verifyLedger 刚返回 ok」与「writeAnchor 落盘」之间账本被并发追加：注入的 writeAnchor 先追加一条，再调真实实现。
  let raced = false;
  const racingWrite = (args) => {
    if (!raced) {
      raced = true;
      ledger.append(sample()); // 并发写者：账本尾从 seq 2 变成 seq 3
    }
    return writeAnchor(args);
  };
  const s = startGovernance(cfg, { writeAnchor: racingWrite });
  assert.equal(raced, true, '竞态确实发生在校验之后、写锚点之前');
  assert.equal(ledger.tail().seq, 3, '并发追加已落账');
  assert.equal(s.report.ledger.ok, true);
  assert.equal(s.report.ledger.refreshed, false, '尾对不上：本次不刷新锚点');
  const warn = logLines(root).filter((l) => l.event === 'start.ledger-anchor').at(-1);
  assert.equal(warn.level, 'warn', '刷新失败记 warn');
  assert.equal(warn.ctx.ok, false);
  assert.equal(warn.ctx.reason, 'anchor-refresh-failed');
  assert.equal(warn.ctx.entries, 2, '报的是刚校验过的条数（2），不含并发写入的 seq 3');
  for (const s2 of stringLeaves(warn)) {
    assert.equal(s2.includes(root), false, 'warn 不吐账本/锚点路径');
    assert.equal(s2.includes('anchor.json'), false, 'warn 不吐锚点文件名');
  }
  assert.equal(readFileSync(anchorFile, 'utf8'), anchorBefore, '旧锚点（seq 2）原样保留，没有被未校验的 seq 3 覆盖');
  assert.equal(readAnchor({ file: anchorFile }).seq, 2);
  assert.ok(s.report.marker && existsSync(markerPath(root)), '锚点类异常不拦启动：运行标记照写');
  stopGovernance(s);
  // 下一次启动（无并发）才把锚点健康刷新到 seq 3。
  const next = startGovernance(cfg);
  assert.equal(readAnchor({ file: anchorFile }).seq, 3);
  assert.equal(next.report.ledger.refreshed, true);
  stopGovernance(next);
});

test('anchor 刷新失败（writeAnchor 抛错）记 warn 且不吐路径，旧锚点不动，启动继续', (t) => {
  const root = tmpRoot(t);
  const ledgerFile = join(root, 'events.jsonl');
  const anchorFile = join(root, 'no-such-anchor-dir', 'anchor.json'); // 父目录不存在 → writeAnchor 落盘失败（verifyLedger 视无锚点为 ok）
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample());
  const s = startGovernance(govCfg(root, { ledgerFile, anchorFile }));
  assert.equal(s.report.ledger.ok, true);
  assert.equal(s.report.ledger.refreshed, false);
  const warn = logLines(root).filter((l) => l.event === 'start.ledger-anchor').at(-1);
  assert.ok(warn, '锚点刷新失败要留日志');
  assert.equal(warn.level, 'warn', '刷新失败是告警，不是 info');
  assert.equal(warn.ctx.ok, false);
  assert.equal(warn.ctx.reason, 'anchor-refresh-failed');
  assert.match(warn.msg, /锚点刷新失败/);
  const leaves = stringLeaves(warn);
  for (const s2 of leaves) {
    assert.equal(s2.includes('no-such-anchor-dir'), false, 'warn 不吐锚点路径');
    assert.equal(s2.includes(root), false, 'warn 不吐数据根路径');
  }
  assert.equal(existsSync(anchorFile), false, '没有留下新锚点');
  assert.ok(s.report.marker && existsSync(markerPath(root)), '刷新失败不拦启动');
  assert.ok(logLines(root).some((l) => l.event === 'start.ready'));
  assert.equal(stopGovernance(s), true);
});

test('verifyLedger 抛错：report.ledger=null 并记 warn（不吐异常消息/敏感路径），启动不阻断', (t) => {
  const root = tmpRoot(t);
  // 账本就在数据根下（herRootOf 以 ledgerFile 所在目录为根，日志落在 root/logs）；它的绝对路径/文件名就是不该出现在告警里的敏感信息。
  const secret = join(root, 'private-ledger.jsonl');
  const s = startGovernance(govCfg(root, { ledgerFile: secret }), {
    verifyLedger: () => { throw new Error(`EACCES: 打不开 ${secret}`); },
  });
  assert.equal(s.report.ledger, null);
  const warn = logLines(root).filter((l) => l.event === 'start.ledger-anchor').at(-1);
  assert.ok(warn, '校验异常要告警');
  assert.equal(warn.level, 'warn');
  assert.equal(warn.ctx.ok, false);
  assert.equal(warn.ctx.reason, 'verify-failed');
  assert.match(warn.msg, /校验异常/);
  const text = JSON.stringify(warn);
  assert.equal(text.includes(root), false, '不得回显异常里的绝对路径');
  assert.equal(text.includes(root.replace(/\\/g, '/')), false, '也不得回显正斜杠形式');
  assert.equal(text.includes('EACCES'), false, '不得回显异常消息');
  assert.equal(text.includes('private-ledger'), false);
  assert.deepEqual(stringLeaves(warn).filter((s) => /[A-Za-z]:[\\/]/.test(s)), [], 'warn 的字符串字段里没有任何带盘符的路径');
  assert.ok(s.report.marker && existsSync(markerPath(root)), '校验异常不拦启动：运行标记照写');
  assert.ok(logLines(root).some((l) => l.event === 'start.ready'), '治理走完 start.ready');
  assert.equal(stopGovernance(s), true);
});

test('NOTES 加固：verifyLedger 绑定 verifyChain 实际校验过的末条哈希——同长换尾（校验之后、读尾之前）→ tail null', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'perch-gov-anchor-bind-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ledgerFile = join(root, 'events.jsonl'), anchorFile = join(root, 'anchor.json');
  const ledger = openLedger({ file: ledgerFile });
  ledger.append(sample()); ledger.append(sample());
  const chain = ledger.verifyChain();
  assert.equal(chain.verifiedTail.seq, 2);
  assert.equal(chain.verifiedTail.root_hash, ledger.tail().self_hash);
  assert.deepEqual(Object.keys(chain).sort(), ['entries', 'ok', 'problems'], 'verifyChain 对外返回形状不变（绑定信息不可枚举）');
  const clean = verifyLedger({ ledgerFile, anchorFile });
  assert.deepEqual(clean.tail, { seq: 2, root_hash: chain.verifiedTail.root_hash });

  const altFile = join(root, 'alt.jsonl');
  const alt = openLedger({ file: altFile });
  alt.append(sample());
  alt.append({ ...sample(), body: '合成的同长替换（校验后换掉整份账本）' });
  assert.equal(alt.tail().seq, 2);
  assert.notEqual(alt.tail().self_hash, chain.verifiedTail.root_hash);
  let fired = false;
  const raced = verifyLedger({ ledgerFile, anchorFile, afterChain: () => { fired = true; writeFileSync(ledgerFile, readFileSync(altFile, 'utf8')); } });
  assert.equal(fired, true, '竞态确实发生在链校验完成后、checkAnchor 读尾之前');
  assert.equal(raced.chain.ok, true, '换上的也是条数相同的合法链');
  assert.equal(raced.entries, 2);
  assert.equal(raced.tail, null, '条数相同不等于同一尾：末条哈希不是本次校验过的那条 → 不给绑定尾（调用方据此拒刷锚点）');
  // 之后重新校验才把新尾当绑定尾
  const fresh = verifyLedger({ ledgerFile, anchorFile });
  assert.equal(fresh.ok, true);
  assert.deepEqual(fresh.tail, { seq: 2, root_hash: alt.tail().self_hash });
});

// ── harden-th NOTES 加固：TH-245-05（同步屏障 + 逐次观测）与 TH-245-06（匿名面实测）────────────────────────

test('TH-245-05 同步屏障逐轮观测：writer 每写一次新标记，持旧 expect 的清理者随即尝试一次——60 轮里每次清理都拒绝且盘上始终是完整的最新标记', async (t) => {
  const root = tmpRoot(t);
  const oldMarker = markRunning({ root, pid: 4242, now: () => new Date('2026-12-20T00:00:00.000Z') });
  const url = new URL('../../src/lifecycle.js', import.meta.url).href;
  const iters = 60;
  const sab = new SharedArrayBuffer(8); // arr[0]=written, arr[1]=stopped（Int32 交替屏障）
  const code = [
    "const { workerData, parentPort } = require('node:worker_threads');",
    "const fs = require('node:fs'); const path = require('node:path');",
    '(async () => {',
    '  const life = await import(workerData.url);',
    '  const { sab, iters, root, role } = workerData;',
    "  const arr = new Int32Array(sab); const file = path.join(root, 'logs', 'running.json');",
    '  const written = []; const seen = [];',
    '  const waitUntil = (idx, target) => { for (;;) { const cur = Atomics.load(arr, idx); if (cur >= target) return; const r = Atomics.wait(arr, idx, cur, 10000); if (r === \'timed-out\') throw new Error(\'屏障超时 index=\' + idx + \' cur=\' + cur + \' target=\' + target); } };',
    '  for (let i = 1; i <= iters; i += 1) {',
    "    if (role === 'writer') {",
    '      if (i > 1) waitUntil(1, i - 1); // 等上一轮清理尝试完成，再写新标记（第一轮不用等）',
    '      written.push(life.markRunning({ root }));',
    '      Atomics.store(arr, 0, i); Atomics.notify(arr, 0);',
    '    } else {',
    '      waitUntil(0, i); // 屏障：等 writer 第 i 次接管落盘后才动手清理',
    '      const deleted = life.markCleanExit({ root, expect: workerData.expect });',
    "      if (deleted !== false) throw new Error('第 ' + i + ' 轮旧 expect 居然删掉了标记');",
    "      const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));",
    "      if (typeof onDisk.instanceId !== 'string' || typeof onDisk.pid !== 'number' || typeof onDisk.startedAt !== 'string') throw new Error('第 ' + i + ' 轮盘上不是完整标记');",
    "      if (onDisk.instanceId === workerData.expect.instanceId) throw new Error('第 ' + i + ' 轮盘上仍是旧标记');",
    '      seen.push(onDisk); // 逐次观测：每轮清理尝试之后立刻读盘',
    '      Atomics.store(arr, 1, i); Atomics.notify(arr, 1);',
    '    }',
    '  }',
    '  parentPort.postMessage({ n: iters, written, seen });',
    '})().catch((e) => parentPort.postMessage({ error: String((e && e.stack) || e) }));',
  ].join('\n');
  const run = (role) => new Promise((resolve, reject) => {
    const w = new Worker(code, { eval: true, workerData: { url, root, role, iters, sab, expect: oldMarker } });
    let msg = null;
    w.once('message', (m) => { msg = m; });
    w.once('error', reject);
    w.once('exit', (exitCode) => resolve({ exitCode, msg }));
  });
  const [writer, stopper] = await Promise.all([run('writer'), run('stopper')]);
  for (const r of [writer, stopper]) {
    assert.equal(r.exitCode, 0);
    assert.equal(r.msg && r.msg.error, undefined, `worker 不应报错：${r.msg && r.msg.error}`);
  }
  assert.equal(writer.msg.written.length, iters);
  assert.equal(stopper.msg.seen.length, iters, '60 轮逐次观测都有记录');
  // 逐轮对齐：writer 第 i 次 markRunning 写下的标记，在 stopper 第 i 次用旧 expect 清理之后，盘上原样是它。
  assert.deepEqual(stopper.msg.seen, writer.msg.written, '每一轮清理尝试之后盘上都还是 writer 刚写下的那一个标记');
  assert.equal(new Set(writer.msg.written.map((m) => m.instanceId)).size, iters, '每轮接管都是新实例');
  for (const m of stopper.msg.seen) assert.notEqual(m.instanceId, oldMarker.instanceId, '旧实例标记从未在观测点回魂');
  const onDisk = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  assert.deepEqual(onDisk, writer.msg.written[iters - 1], '终态仍是最后一个 writer 实例的标记');
  assert.equal(markCleanExit({ root, expect: onDisk }), true, '最后接管的实例自己可以干净退出');
  assert.equal(existsSync(markerPath(root)), false);
  assert.equal(existsSync(`${markerPath(root)}.lock`), false, '互斥锁不残留');
  assert.equal(existsSync(`${markerPath(root)}.lock.reap`), false, '回收守卫不残留');
});

test('TH-245-06 匿名面实测：显式未认证 peer 下只有 entry/host-compat/qq-status 三条匿名路由仍返回 200 业务体；其余 40 条 API 全部按 unauthenticated 拒绝（不执行）', async (t) => {
  const root = tmpRoot(t);
  const h = harness(t, govCfg(root));
  const paths = h.routes.map((r) => String(r.path));
  assert.equal(new Set(paths).size, paths.length, '注册路由路径唯一');
  for (const r of h.routes) assert.equal(r.kind, 'exact', `${r.path} 必须是 exact 路由`);
  const apiPaths = paths.filter((p) => p.startsWith('/perch/api/'));
  assert.equal(apiPaths.length, 43, '43 条 API 路由 = 3 条匿名 + 40 条非匿名（含 R1 diaries、lifecycle、migrate、world/push、lifecycle 运行时 5 条）');
  assert.deepEqual(paths.filter((p) => !apiPaths.includes(p)), ['/perch/assets'], '唯一不是 API 的注册路由是静态资产路由');
  const nonAnonApi = apiPaths.filter((p) => !EXPECTED_ANON_ROUTES.includes(p));
  assert.equal(nonAnonApi.length, 40);
  // 独立锁死「匿名」清单（不来自生产）：除这三条外没有任何 API 对未认证请求给出业务成功体。
  assert.deepEqual([...EXPECTED_ANON_ROUTES].sort(), ['/perch/api/entry', '/perch/api/host-compat', '/perch/api/qq-status']);

  const callAnon = async (route) => {
    const res = {
      statusCode: 0, headers: {}, body: undefined,
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
      end(c) { if (c !== undefined) this.body = String(c); },
    };
    await route.handler({ method: 'GET', url: route.path }, res, { authenticated: false }); // 显式未认证，不回退 config 的缺省 owner
    let json = null; try { json = res.body ? JSON.parse(res.body) : null; } catch { json = null; }
    return { status: res.statusCode, raw: res.body ?? '', json };
  };
  const answered = [];
  for (const route of h.routes) {
    const res = await callAnon(route);
    const p = String(route.path);
    if (!apiPaths.includes(p)) {
      // 静态资产路由：匿名拿不到资产（无 id → bad-asset）；它不是匿名只读 API。
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { ok: false, reason: 'bad-asset' });
      continue;
    }
    if (EXPECTED_ANON_ROUTES.includes(p)) {
      assert.equal(res.status, 200, `${p} 未认证也 200`);
      assert.ok(res.json && typeof res.json === 'object', `${p} 返回业务 JSON`);
      assert.notEqual(res.json.reason, 'unauthenticated', `${p} 是匿名路由，不能被当未认证拒绝`);
      if (p === '/perch/api/host-compat') assert.deepEqual(Object.keys(res.json).sort(), ['compatible', 'message', 'missing', 'ok']);
      if (p === '/perch/api/qq-status') assert.deepEqual(Object.keys(res.json).sort(), ['ok', 'status']);
      if (p === '/perch/api/entry') { assert.equal(res.json.ok, true); assert.equal(res.json.mode, 'first'); }
      answered.push(p);
      continue;
    }
    // 其余 32 条：全部按未认证拒绝——ownerRoute 壳回 401，reader 路回 200 + {ok:false, reason:'unauthenticated'}（既有形状）。
    assert.equal(res.json && res.json.ok, false, `${p} 未认证不得返回成功体：${res.raw.slice(0, 80)}`);
    assert.equal(res.json && res.json.reason, 'unauthenticated', `${p} 未认证必须被拒为 unauthenticated：${res.raw.slice(0, 80)}`);
    assert.ok(res.status === 401 || res.status === 200, `${p} 未认证状态码口径 401（ownerRoute）或 200+unauthenticated（reader 路）`);
  }
  assert.deepEqual(answered.sort(), [...EXPECTED_ANON_ROUTES].sort(), '实测可匿名访问的 API 恰好三条，不多不少');
  h.dispose();
});