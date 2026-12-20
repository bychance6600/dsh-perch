// 运行治理接线回归（wire-gov）：走 plugin.apply 真实挂载路径。
// 覆盖 lifecycle（running.json/未干净退出）、log（<root>/logs/perch.log）、selfcheck（启动自检只报事实不拦启动）、
// logpolicy（只读校验/呈现，不驱动 log.js）、anchor（启动校验 + 成功才刷新锚点，坏账本只告警不覆盖）、
// perceiveexec（describeFfmpegAsset → 启动日志资产说明）。只用临时目录 + 合成数据；不触模型/QQ/网络；不改路由/ACL/账本 schema。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, startGovernance, stopGovernance } from '../../plugin/index.js';
import { markRunning } from '../../src/lifecycle.js';
import { openLedger } from '../../src/ledger.js';
import { readAnchor } from '../../src/anchor.js';
import { makeSpeechEvent } from '../../src/outcomeevents.js';
import { validateEvent } from '../../src/event.js';
import { PERCH_TOOLS } from '../../src/toolsurface.js';

const off = () => {};
const NO_FF = { PATH: '', PATHEXT: '' };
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

test('apply 真挂载：写 running.json 与 perch.log；selfcheck 真写 logs.probe 且三项 ok；logpolicy 只读呈现冲突；路由 34 / 工具 11 不变；dispose 删标记', (t) => {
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
  // 对外契约不变：34 条路由、11 个工具
  assert.equal(h.routes.length, 34);
  assert.deepEqual(h.tools.map((x) => x.name), [...PERCH_TOOLS]);
  assert.equal(h.disposers.length, 36, 'effect 注册数与挂载前口径一致（治理清理挂在既有 bootstrap 清理上）');

  h.dispose();
  assert.equal(existsSync(markerPath(root)), false, '干净退出删掉 running.json');
  assert.equal(stopGovernance({ root: tmpRoot(t) }), true, '标记本来不存在也算成功');
});

test('无数据根（config 为空/怪值）：治理不启用、不抛、路由仍 34', (t) => {
  for (const config of [{}, undefined, { root: 42 }]) {
    const h = harness(t, config);
    assert.equal(h.routes.length, 34);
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
  h.dispose();
  assert.equal(existsSync(markerPath(root)), false);

  // 干净退出后再启动：不写 start.unclean
  const root2 = tmpRoot(t);
  const h2 = harness(t, govCfg(root2));
  h2.dispose();
  assert.equal(logLines(root2).some((l) => l.event === 'start.unclean'), false);
});

test('热重载/多实例：旧实例 dispose 只删自己写下的标记，不误删后来实例的 running.json', async (t) => {
  const root = tmpRoot(t);
  const h1 = harness(t, govCfg(root));
  await new Promise((resolve) => { setTimeout(resolve, 8); });
  const h2 = harness(t, govCfg(root));
  const mine = JSON.parse(readFileSync(markerPath(root), 'utf8'));
  h1.dispose();
  assert.equal(existsSync(markerPath(root)), true, '旧实例不删新实例写下的标记');
  assert.deepEqual(JSON.parse(readFileSync(markerPath(root), 'utf8')), mine);
  h2.dispose();
  assert.equal(existsSync(markerPath(root)), false);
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
  assert.equal(h.routes.length, 34);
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
    assert.equal(h.routes.length, 34);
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
  assert.equal(h.routes.length, 34, '校验失败不拦启动');
  h.dispose();
});

test('perceiveexec → 启动日志资产说明：ffmpeg 来源 env 写来源名与「来源 env」，任何位置不吐绝对路径', (t) => {
  const root = tmpRoot(t);
  const binDir = tmpRoot(t);
  const fake = join(binDir, 'ffmpeg-fixture.bin');
  writeFileSync(fake, 'synthetic');
  harness(t, govCfg(root, { env: { DSH_ROOST_FFMPEG: fake } }));
  const asset = logLines(root).find((l) => l.event === 'start.assets');
  assert.equal(asset.ctx.ok, true);
  assert.match(asset.msg, /DSH_ROOST_FFMPEG/);
  assert.match(asset.msg, /来源 env/);
  assert.equal(JSON.stringify(asset).includes(fake), false, '说明只讲来源名，不含绝对路径');
});

test('未硬接的口径冲突钉住：outcomeevents 产出被 v1 validateEvent 拒（不落账、不改 schema）', () => {
  const made = makeSpeechEvent({
    type: 'speech-suppressed', target: 'owner', channel: 'qq', rule: 'cooldown',
    policyVersion: 'v1', turn: 3, outcome: 'deferred_by_policy',
  });
  assert.equal(made.ok, true);
  const verdict = validateEvent(made.event);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.length > 0);
});
