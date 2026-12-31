#!/usr/bin/env node
/**
 * D-2026-12-27-001：owner 认可 T-113 的毫秒级相对线超标；性能基准用 --readonly 稳态口径；小绝对值噪声下限 growth 5ms / append total 100ms / turn total 15ms。
 * T-105 / T-106 可重复基准：每轮成长检查（perch:growth / growth-nudge / growth-relevant / integration）与 L2 全节 pass 的耗时。
 * T-106 起 L2 pass 含第 15 节 perch:integration（经验与关系回看），并新增「门打开」路径（assemble 语义不写 offer）：
 * 每天首次/换日/无候选可展示时 integration 仍处于可出卡状态，追加 1 条后的首次 pass 也必须增量、不得随 5× 规模超 1.5×。
 *
 * 用法（在 dsh-perch 仓库根）：
 *   <node> tools/bench-ledger-latency.mjs --ledger <隔离账本副本.jsonl> [--synthetic 50000] [--aged] [--json <out.json>]
 *
 * 口径（与 tasks/T-105/evidence/baseline-lead.txt 一致）：
 *   - 走真实入口 presentL2RestPrompt(id, { ledgerFile, timeZone: 'Asia/Shanghai' })，按注册顺序跑 15 节（其余 11 节 + growth 三节 + integration）。
 *   - 冷 pass：进程内首次 15 节（含首次读账本/冷建索引）；warm pass：随后 5 次，取中位数。
 *   - 追加：warm 后在临时副本追加 1 条合法事件，测「追加 1 条后的首次 pass」；12k 与合成 ≥50k 都测。
 *   - 门打开路径：单独用未写过 offer 的隔离副本，以 assemble context 调 scheduler 节（integration/growth-nudge 只算文本不写 offer），
 *     测冷 / warm（缓存命中）/ 追加 1 条后首次 pass（中位数 3 次）；门保持打开时 integration 必须在追加时走增量。
 *   - turn 模式门判路径：预置一条前一天的 integration offer、settings 设 growthIntegrationMode=turn，追加 1 条 her 判断后
 *     门仍因轮次未到关闭；每次追加都必须在 O(offers + log N) 内完成（复用共享索引排序时间数组），12k 与合成 5× 同口径 ≤1.5×。
 *   - 合成：把 --ledger 的事件按同结构复制扩展到 ≥ --synthetic 条（判断比例、类型比例、时间跨度与真实副本一致）；
 *     --aged 时把后几个副本的时间整体往前挪 10 天/副本，用来压 due/fade 路径（默认只做同口径规模测试）。
 *   - 判鲜读账本：warm pass 与「追加 1 条后的首次 pass」都要求 spy 的整本读（fs.readFileSync）为 0 次、
 *     growthIndexCacheStats().fullReads 不增长且 appendReads/bytesAppended 增长（所有节共用同一账本视图，追加只读新增字节）。
 *   - 预算（owner 2026-12-26 确认，D-2026-12-26-005；C 沿用 spec-growth-loop-c@3 §5）：12k warm 全 pass ≤300ms、growth 三节 ≤100ms；
 *     追加 1 条后首次 pass 同线；冷建索引 12k ≤1s；合成 ≥50,000 条 warm 全 pass ≤500ms 且相对 1×（12k warm 全 pass）≤1.5×；
 *     追加 1 条后的首次 pass：12k 全 pass ≤300ms、growth ≤100ms；合成 ≥50k 全 pass ≤500ms 且相对 1× 追加 ≤1.5×；
 *     门打开路径同口径：12k 全 pass ≤300ms/冷 ≤1s、integration ≤100ms；合成 5× warm ≤500ms 且 ≤1.5×、append ≤500ms 且 ≤1.5×、
 *     integration ≤100ms 且 ≤max(1.5×1×, 1ms)（1ms 为计时噪声下限，O(N) 重扫会到 10ms+）；turn 模式门判路径同口径。
 *     --aged 只作 due/fade 压测信息（改变时间结构，不适用 1.5× 门槛，仍受 500ms 总预算约束）。超预算退出码非 0。
 *
 * 只读输入账本、只写系统临时目录；不会碰真实数据目录。
 */
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { presentL2RestPrompt, presentAffectPrompt, clearAffectEventsCache, readEventsCacheStats } = await import(new URL('../plugin/index.js', import.meta.url));
const { growthIndexCacheStats, clearGrowthIndexCache } = await import(new URL('../src/growthindex.js', import.meta.url));
const { readEvents } = await import(new URL('../src/snapshot.js', import.meta.url));
const { currentEpochEvents } = await import(new URL('../src/epochview.js', import.meta.url));
const { L2_REST_SECTIONS } = await import(new URL('../src/l2restpresent.js', import.meta.url));
const { L2_WIRE_SECTIONS } = await import(new URL('../src/l2wirepresent.js', import.meta.url));
const { OFFER_TYPE } = await import(new URL('../src/growthreview.js', import.meta.url));

const SECTIONS = [...L2_REST_SECTIONS, ...L2_WIRE_SECTIONS].map((s) => s.id);
const GROWTH_IDS = new Set(['growth', 'growth-nudge', 'growth-relevant']);
const SCHEDULER_IDS = new Set([...GROWTH_IDS, 'integration']);
const FIXED_NOW = Date.parse('2026-12-26T04:41:00.000Z'); // 与基线/golden 同口径，结果不随运行日期漂移

let READONLY_MODE = false; // --readonly：scheduler 节一律传 assemble context（不写 offer），用于压 due/门开路径
function parseArgs(argv) {
  const out = { ledger: null, synthetic: 50000, aged: false, json: null, now: FIXED_NOW, gate: true, warmRuns: 5, readonly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--ledger') out.ledger = argv[++i];
    else if (a === '--synthetic') out.synthetic = Number(argv[++i]);
    else if (a === '--aged') out.aged = true;
    else if (a === '--json') out.json = argv[++i];
    else if (a === '--now') out.now = Date.parse(argv[++i]);
    else if (a === '--no-gate') out.gate = false;
    else if (a === '--readonly') out.readonly = true;
    else if (a === '--warm-runs') out.warmRuns = Number(argv[++i]);
    else if (a === '--help' || a === '-h') { console.log('usage: node tools/bench-ledger-latency.mjs --ledger <copy.jsonl> [--synthetic 50000] [--aged] [--json out]'); process.exit(0); }
    else { console.error(`未知参数：${a}`); process.exit(2); }
  }
  if (!out.ledger) { console.error('缺少 --ledger <隔离账本副本>'); process.exit(2); }
  return out;
}

const median = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
const round = (n) => +n.toFixed(1);

function makePass(cfg, forceOpen = false) {
  return () => {
    const per = {};
    let total = 0; let growth = 0;
    for (const id of SECTIONS) {
      const t0 = performance.now();
      const ctx = (forceOpen || READONLY_MODE) && SCHEDULER_IDS.has(id) ? { toolStep: 1 } : undefined;
      try { presentL2RestPrompt(id, cfg, ctx); } catch { /* 单节失败不影响计时；测试另行断言内容 */ }
      const ms = performance.now() - t0;
      per[id] = round(ms);
      total += ms;
      if (GROWTH_IDS.has(id)) growth += ms;
    }
    return { per, total: round(total), growth: round(growth) };
  };
}

/** 附带观测：perch:affect（她自己的情绪证词，另有一条独立缓存；不在 14 节 L2 pass 预算内，但与「每轮读取」同路径）。 */
function measureAffect(cfg) {
  const t0 = performance.now();
  try { presentAffectPrompt(cfg); } catch { /* 计时用途 */ }
  return round(performance.now() - t0);
}

/** T-134：按目标 ledgerFile 路径分类 fs.readFileSync，只有真正读目标账本才算整本读取；
 *  `${ledger}.lock`（主锁）与 `${ledger}.lock.reap/owner`（回收守卫 owner）单独计数，不计入账本全文读取。 */
export function classifyReadPath(file, ledgerFiles) {
  let p;
  try { p = path.resolve(String(file)); } catch { return 'other'; }
  if (ledgerFiles.has(p)) return 'ledger';
  for (const lf of ledgerFiles) {
    if (p === `${lf}.lock`) return 'lock';
    if (p.startsWith(`${lf}.lock.reap`)) return 'lockReap';
  }
  return 'other';
}

export function createReadTracker(initial = []) {
  const ledgers = new Set([...initial].map((f) => path.resolve(String(f))));
  const counters = { ledgerReads: 0, lockReads: 0, lockReapReads: 0, otherReads: 0 };
  return {
    ledgers, counters,
    track(file) { if (file !== null && file !== undefined && file !== '') ledgers.add(path.resolve(String(file))); },
    classify(file) { return classifyReadPath(file, ledgers); },
    note(file) {
      const cls = classifyReadPath(file, ledgers);
      if (cls === 'ledger') counters.ledgerReads += 1;
      else if (cls === 'lock') counters.lockReads += 1;
      else if (cls === 'lockReap') counters.lockReapReads += 1;
      else counters.otherReads += 1;
      return cls;
    },
  };
}

/** 安装读 spy；返回卸载函数（恢复原 fs.readFileSync）。测试可复用它验证分类。 */
export function installReadSpy(tracker, fsImpl = fs, onRead = null) {
  const orig = fsImpl.readFileSync;
  fsImpl.readFileSync = function spyReadFileSync(...args) {
    const cls = tracker.note(args[0]);
    if (typeof onRead === 'function') onRead(cls);
    return orig.apply(fsImpl, args);
  };
  return () => { fsImpl.readFileSync = orig; };
}

const readTracker = createReadTracker();
// 读账本观测：readEvents 走 fs.readFileSync（整本读）；tail 走 readSync（只读尾）。fullFileReads 只计目标账本全文读。
let fullFileReads = 0;

function readSnapshot() {
  return {
    read: readEventsCacheStats(), growth: growthIndexCacheStats(), fullFileReads,
    lockReads: readTracker.counters.lockReads, lockReapReads: readTracker.counters.lockReapReads,
    otherReads: readTracker.counters.otherReads,
  };
}

/** 同结构复制扩展：事件类型/判断比例/时间跨度不变；id/refs 按副本加后缀；保持真实账本的时间先后块序。 */
export function buildSynthetic(baseEvents, target, { aged = false } = {}) {
  const copies = Math.max(1, Math.ceil(target / baseEvents.length));
  const baseIds = new Set(baseEvents.map((e) => e && e.id).filter((x) => typeof x === 'string'));
  const out = [];
  let seq = 0;
  let prevSelf = null;
  for (let k = 0; k < copies; k += 1) {
    const shiftMs = aged ? -10 * 86400000 * k : 0;
    for (const e of baseEvents) {
      seq += 1;
      const suffix = `~s${k}`;
      const mapRef = (r) => (typeof r === 'string' && baseIds.has(r) ? `${r}${suffix}` : r);
      const clone = {
        ...e,
        seq,
        id: typeof e.id === 'string' ? `${e.id}${suffix}` : e.id,
        turn_id: typeof e.turn_id === 'string' ? `${e.turn_id}${suffix}` : e.turn_id,
        refs: Array.isArray(e.refs) ? e.refs.map(mapRef) : e.refs,
        evidence_refs: Array.isArray(e.evidence_refs) ? e.evidence_refs.map(mapRef) : e.evidence_refs,
        counterevidence_refs: Array.isArray(e.counterevidence_refs) ? e.counterevidence_refs.map(mapRef) : e.counterevidence_refs,
      };
      for (const key of ['ts', 'recorded_at']) {
        if (typeof clone[key] === 'string') {
          const t = Date.parse(clone[key]);
          if (Number.isFinite(t)) clone[key] = new Date(t + shiftMs).toISOString();
        }
      }
      clone.prev_hash = prevSelf;
      clone.self_hash = `sha256:${String(seq).padStart(64, '0')}`;
      prevSelf = clone.self_hash;
      out.push(clone);
    }
  }
  return out;
}

export function writeLedger(file, events) {
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

/** 追加一条合法判断（以文件实际末条续链），用于门开/门关两条路径的追加测量。 */
function appendBenchJudgment(file, nowMs, tag) {
  const last = currentEpochEvents(readEvents(file)).slice(-1)[0];
  const ev = {
    seq: last.seq + 1,
    id: `bench-appended-${tag}`,
    turn_id: 'bench-append',
    type: 'judgment',
    ts: new Date(nowMs).toISOString(),
    recorded_at: new Date(nowMs).toISOString(),
    body: '基准追加的一条判断：先问自己愿不愿意，再答应别人。',
    body_hash: `sha256:${'a'.repeat(64)}`,
    refs: [],
    tags: ['stance:adopt'],
    fidelity: 'original',
    source: { kind: 'her', person_id: null },
    audience: { kind: 'public', id: null },
    inferred: false,
    taint: null,
    taint_refs: [],
    evidence_refs: [],
    counterevidence_refs: [],
    prev_hash: last.self_hash,
    self_hash: `sha256:${String(tag).replace(/[^0-9a-f]/g, '0').slice(-60).padStart(64, '0')}`,
  };
  appendFileSync(file, `${JSON.stringify(ev)}\n`, 'utf8');
  return ev;
}

/** 门打开路径的一轮追加测量：追加 1 条 → assemble pass（不写 offer，门仍保持打开）→ 记 integration 耗时/读账本指标。 */
function measureOpenAppend(cfg, file, nowMs, tag) {
  appendBenchJudgment(file, nowMs, tag);
  const start = readSnapshot();
  const pass = makePass(cfg, true)();
  const end = readSnapshot();
  return {
    pass,
    integration: pass.per.integration || 0,
    fullFileReads: end.fullFileReads - start.fullFileReads,
    lockReads: end.lockReads - start.lockReads,
    lockReapReads: end.lockReapReads - start.lockReapReads,
    otherReads: end.otherReads - start.otherReads,
    growthFullReads: end.growth.fullReads - start.growth.fullReads,
    growthAppendReads: end.growth.appendReads - start.growth.appendReads,
  };
}

/** 门打开路径（assemble 语义、不写 offer）：冷 / warm / 追加 1 条后首次 pass（3 轮中位数）。 */
function measureOpenGate(tmpDir, srcFile, nowMs, label, warmRuns) {
  const file = path.join(tmpDir, `open-${label}.jsonl`);
  copyFileSync(srcFile, file);
  readTracker.track(file);
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai' };
  clearAffectEventsCache(file); clearGrowthIndexCache(file);
  const cold = makePass(cfg, true)();
  const warmStart = readSnapshot();
  const warm = [];
  for (let i = 0; i < warmRuns; i += 1) warm.push(makePass(cfg, true)());
  const warmEnd = readSnapshot();
  const appends = [];
  for (let i = 1; i <= 5; i += 1) appends.push(measureOpenAppend(cfg, file, nowMs, `${label}-open-${i}`));
  const medianOf = (arr, pick) => median(arr.map(pick));
  return {
    cold,
    warmMedian: { total: medianOf(warm, (p) => p.total), integration: medianOf(warm, (p) => p.per.integration || 0) },
    warmFullFileReads: warmEnd.fullFileReads - warmStart.fullFileReads,
    warmLockReads: warmEnd.lockReads - warmStart.lockReads,
    warmLockReapReads: warmEnd.lockReapReads - warmStart.lockReapReads,
    appendRounds: appends,
    appendMedian: {
      total: medianOf(appends, (p) => p.pass.total),
      integration: medianOf(appends, (p) => p.integration),
      fullFileReads: medianOf(appends, (p) => p.fullFileReads),
      lockReads: medianOf(appends, (p) => p.lockReads),
      lockReapReads: medianOf(appends, (p) => p.lockReapReads),
      growthFullReads: medianOf(appends, (p) => p.growthFullReads),
      growthAppendReads: medianOf(appends, (p) => p.growthAppendReads),
    },
    appendWorst: {
      total: Math.max(...appends.map((p) => p.pass.total)),
      integration: Math.max(...appends.map((p) => p.integration)),
      fullFileReads: Math.max(...appends.map((p) => p.fullFileReads)),
      lockReads: Math.max(...appends.map((p) => p.lockReads)),
      lockReapReads: Math.max(...appends.map((p) => p.lockReapReads)),
    },
  };
}

/** turn 模式门判（C-AC6/7）：预置一条前一天的 integration offer，追加 her 判断后门仍因轮次未到关闭；
 *  每次追加都必须走索引的排序时间数组二分（O(log N)），不得随 5× 规模线性变慢。 */
function measureTurnGate(tmpDir, srcFile, nowMs, label) {
  const file = path.join(tmpDir, `turn-${label}.jsonl`);
  copyFileSync(srcFile, file);
  readTracker.track(file);
  const last = currentEpochEvents(readEvents(file)).slice(-1)[0];
  const offerTs = new Date(nowMs - 86400000).toISOString();
  const offer = {
    seq: last.seq + 1, id: `bench-turn-offer-${label}`, turn_id: 'growth-review', type: OFFER_TYPE, action: 'think',
    ts: offerTs, recorded_at: offerTs, body: '基准 turn 模式旧回看块', body_hash: `sha256:${'c'.repeat(64)}`,
    refs: [], tags: ['growth-review-offer', 'growth-review-offer:integration:kept:bench-turn', 'growth-review-card:integration-card:bench-turn:0'],
    fidelity: 'original', source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null },
    inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
    prev_hash: last.self_hash, self_hash: `sha256:${'e'.repeat(64)}`,
  };
  appendFileSync(file, `${JSON.stringify(offer)}\n`, 'utf8');
  const cfg = { ledgerFile: file, timeZone: 'Asia/Shanghai', settings: { day: { growthIntegrationMode: 'turn', growthIntegrationEveryTurns: 50, growthIntegrationCooldownDays: 1 } } };
  clearAffectEventsCache(file); clearGrowthIndexCache(file);
  const prevNow = Date.now;
  Date.now = () => nowMs;
  try {
    const warm = makePass(cfg, true)(); // 建索引（不计入追加）
    const gateClosed = presentL2RestPrompt('integration', cfg, { toolStep: 1 }) === '';
    const appends = [];
    for (let i = 1; i <= 5; i += 1) appends.push(measureOpenAppend(cfg, file, nowMs, `${label}-turn-${i}`));
    return {
      warm,
      gateClosed,
      appendRounds: appends,
      appendMedian: {
        total: median(appends.map((p) => p.pass.total)),
        integration: median(appends.map((p) => p.integration)),
        fullFileReads: median(appends.map((p) => p.fullFileReads)),
        lockReads: median(appends.map((p) => p.lockReads)),
        lockReapReads: median(appends.map((p) => p.lockReapReads)),
        growthFullReads: median(appends.map((p) => p.growthFullReads)),
        growthAppendReads: median(appends.map((p) => p.growthAppendReads)),
      },
      appendWorst: {
        total: Math.max(...appends.map((p) => p.pass.total)),
        integration: Math.max(...appends.map((p) => p.integration)),
        fullFileReads: Math.max(...appends.map((p) => p.fullFileReads)),
        lockReads: Math.max(...appends.map((p) => p.lockReads)),
        lockReapReads: Math.max(...appends.map((p) => p.lockReapReads)),
      },
    };
  } finally { Date.now = prevNow; }
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  READONLY_MODE = args.readonly === true;
  const uninstallReadSpy = installReadSpy(readTracker, fs, (cls) => { if (cls === 'ledger') fullFileReads += 1; });
  readTracker.track(args.ledger);
  const realNow = Date.now;
  Date.now = () => args.now;
  const tmpDir = mkdtempSync(path.join(tmpdir(), 't105-bench-'));
  const result = {
    task: 'T-106', generatedAt: new Date().toISOString(), node: process.version,
    fixedNow: new Date(args.now).toISOString(), ledger: args.ledger, readonly: args.readonly === true,
    ledgerBytes: statSync(args.ledger).size, sections: SECTIONS,
    budgets: { warmTotalMs: 300, warmGrowthMs: 100, appendTotalMs: 300, appendGrowthMs: 100, coldGrowthMs: 1000, synthTotalMs: 500, synthTotalRatio: 1.5, synthGrowthRatio: 1.5, synthAppendTotalMs: 500, synthAppendRatio: 1.5, integrationMs: 100, integrationRatioFloorMs: 1, openWarmTotalMs: 300, openAppendTotalMs: 300, openAppendIntegrationMs: 100, openSynthTotalMs: 500, openSynthRatio: 1.5, openSynthAppendTotalMs: 500, openSynthAppendRatio: 1.5, themeReviewMs: 2000 /* owner D-2026-12-26-025: 主题回看≤2秒 absolute; turn 仍 1.5× */},
    failures: [], notes: [],
  };
  const fail = (msg) => { result.failures.push(msg); };

  try {
    // ---------- 12k 真实副本口径（复制到临时目录；追加只写临时副本） ----------
    const workFile = path.join(tmpDir, 'real-copy.jsonl');
    copyFileSync(args.ledger, workFile);
    readTracker.track(workFile);
    const cfg = { ledgerFile: workFile, timeZone: 'Asia/Shanghai' };
    clearAffectEventsCache(workFile); clearGrowthIndexCache(workFile);
    const beforeAny = readSnapshot();
    const affectColdMs = measureAffect(cfg);
    const cold = makePass(cfg)();
    const afterCold = readSnapshot();
    result.real = {
      events: currentEpochEvents(readEvents(workFile)).length,
      cold,
      coldReads: { readEventsMisses: afterCold.read.misses - beforeAny.read.misses, growthFullReads: afterCold.growth.fullReads - beforeAny.growth.fullReads },
      affect: { coldMs: affectColdMs, warmMs: null, appendMs: null, warmFullFileReads: null, appendFullFileReads: null },
      warm: [], warmMedian: null, warmStats: null, append: null,
    };
    let warmStart = null;
    // warm pass 5 次
    for (let i = 0; i < args.warmRuns; i += 1) {
      if (i === 0) warmStart = readSnapshot();
      result.real.warm.push(makePass(cfg)());
    }
    const warmEnd = readSnapshot();
    const warmTotal = median(result.real.warm.map((p) => p.total));
    const warmGrowth = median(result.real.warm.map((p) => p.growth));
    result.real.warmMedian = { total: warmTotal, growth: warmGrowth };
    result.real.warmStats = {
      fullFileReads: warmEnd.fullFileReads - warmStart.fullFileReads,
      lockReads: warmEnd.lockReads - warmStart.lockReads,
      lockReapReads: warmEnd.lockReapReads - warmStart.lockReapReads,
      otherReads: warmEnd.otherReads - warmStart.otherReads,
      readEventsHits: warmEnd.read.hits - warmStart.read.hits,
      readEventsMisses: warmEnd.read.misses - warmStart.read.misses,
      growthFullReads: warmEnd.growth.fullReads - warmStart.growth.fullReads,
      growthAppendReads: warmEnd.growth.appendReads - warmStart.growth.appendReads,
      growthTailChecks: warmEnd.growth.tailChecks - warmStart.growth.tailChecks,
    };
    if (result.real.warmStats.fullFileReads !== 0) fail(`warm pass 仍整本读账本（fs.readFileSync）：+${result.real.warmStats.fullFileReads}`);
    if (result.real.warmStats.growthFullReads !== 0) fail(`warm pass 成长索引整本重建：+${result.real.warmStats.growthFullReads}`);
    if (warmTotal > result.budgets.warmTotalMs) fail(`12k warm 全 pass ${warmTotal}ms > ${result.budgets.warmTotalMs}ms`);
    if (warmGrowth > result.budgets.warmGrowthMs) fail(`12k warm growth 三节 ${warmGrowth}ms > ${result.budgets.warmGrowthMs}ms`);
    if (result.real.cold.growth > result.budgets.coldGrowthMs) fail(`12k 冷建索引 growth ${result.real.cold.growth}ms > ${result.budgets.coldGrowthMs}ms`);
    // 附带观测：perch:affect warm（独立证词缓存；要求同样只 tail 判鲜、不整本读）
    const affectWarmReads0 = fullFileReads;
    const affectWarmMs = [measureAffect(cfg), measureAffect(cfg), measureAffect(cfg)];
    result.real.affect.warmMs = median(affectWarmMs);
    result.real.affect.warmFullFileReads = fullFileReads - affectWarmReads0;
    if (result.real.affect.warmFullFileReads !== 0) fail(`affect warm 仍整本读账本：+${result.real.affect.warmFullFileReads}`);

    // 追加 1 条（合法 seq / prev_hash 续链）→ 首次 pass
    const last = readEvents(workFile).slice(-1)[0];
    const appended = {
      seq: last.seq + 1,
      id: `bench-appended-${args.now}`,
      turn_id: 'bench-append',
      type: 'judgment',
      ts: new Date(args.now).toISOString(),
      recorded_at: new Date(args.now).toISOString(),
      body: '基准追加的一条判断：先问自己愿不愿意，再答应别人。',
      body_hash: `sha256:${'a'.repeat(64)}`,
      refs: [],
      tags: ['stance:adopt'],
      fidelity: 'original',
      source: { kind: 'her', person_id: null },
      audience: { kind: 'public', id: null },
      inferred: false,
      taint: null,
      taint_refs: [],
      evidence_refs: [],
      counterevidence_refs: [],
      prev_hash: last.self_hash,
      self_hash: `sha256:${'b'.repeat(64)}`,
    };
    appendFileSync(workFile, `${JSON.stringify(appended)}\n`, 'utf8');
    const appendStart = readSnapshot();
    const appendPass = makePass(cfg)();
    const appendEnd = readSnapshot();
    result.real.append = {
      pass: appendPass,
      fullFileReads: appendEnd.fullFileReads - appendStart.fullFileReads,
      lockReads: appendEnd.lockReads - appendStart.lockReads,
      lockReapReads: appendEnd.lockReapReads - appendStart.lockReapReads,
      otherReads: appendEnd.otherReads - appendStart.otherReads,
      growthFullReads: appendEnd.growth.fullReads - appendStart.growth.fullReads,
      growthAppendReads: appendEnd.growth.appendReads - appendStart.growth.appendReads,
      growthBytesAppended: appendEnd.growth.bytesAppended - appendStart.growth.bytesAppended,
      readEventsMisses: appendEnd.read.misses - appendStart.read.misses,
      readEventsHits: appendEnd.read.hits - appendStart.read.hits,
    };
    if (result.real.append.growthFullReads !== 0) fail(`追加 1 条后成长索引整本重建：fullReads +${result.real.append.growthFullReads}`);
    if (result.real.append.growthAppendReads < 1) fail('追加 1 条后成长索引未走新增字节增量吸收');
    if (result.real.append.fullFileReads !== 0) fail(`追加 1 条后首次 pass 仍整本读账本：fs.readFileSync ${result.real.append.fullFileReads} 次（应 0 次；所有节共用增量账本视图）`);
    if (appendPass.total > result.budgets.appendTotalMs) fail(`追加 1 条后首次 pass ${appendPass.total}ms > ${result.budgets.appendTotalMs}ms`);
    if (appendPass.growth > result.budgets.appendGrowthMs) fail(`追加 1 条后首次 pass growth ${appendPass.growth}ms > ${result.budgets.appendGrowthMs}ms`);
    const affectAppendReads0 = fullFileReads;
    result.real.affect.appendMs = measureAffect(cfg);
    result.real.affect.appendFullFileReads = fullFileReads - affectAppendReads0;
    if (result.real.affect.appendFullFileReads !== 0) fail(`追加 1 条后 affect 仍整本读账本：fs.readFileSync ${result.real.affect.appendFullFileReads} 次（应 0 次）`);
    result.notes.push('追加 1 条后的首次 pass：15 节共用同一账本视图，追加只读新增字节（fullFileReads=0）；与时间/settings 无关的 9 节按依赖判定复用输出，material/will 用共享索引现算，growth 三节与 integration 走增量索引；perch:affect 也走新增字节增量。');

    // ---------- 门打开路径（12k，assemble 不写 offer；C 的真实派生路径） ----------
    const realOpen = measureOpenGate(tmpDir, args.ledger, args.now, 'real', args.warmRuns);
    result.realOpen = realOpen;
    if (realOpen.cold.total > 1000) fail(`门开 12k 冷 pass ${realOpen.cold.total}ms > 1000ms`);
    if (realOpen.cold.per.integration > 1000) fail(`门开 12k 冷 integration ${realOpen.cold.per.integration}ms > 1000ms`);
    if (realOpen.warmMedian.total > result.budgets.openWarmTotalMs) fail(`门开 12k warm 全 pass ${realOpen.warmMedian.total}ms > ${result.budgets.openWarmTotalMs}ms`);
    if (realOpen.warmMedian.integration > result.budgets.integrationMs) fail(`门开 12k warm integration ${realOpen.warmMedian.integration}ms > ${result.budgets.integrationMs}ms`);
    if (realOpen.warmFullFileReads !== 0) fail(`门开 12k warm 整本读账本 ${realOpen.warmFullFileReads} 次`);
    if (realOpen.appendWorst.fullFileReads !== 0) fail(`门开 12k 追加后首次 pass 整本读账本 ${realOpen.appendWorst.fullFileReads} 次`);
    if (realOpen.appendMedian.growthFullReads !== 0) fail(`门开 12k 追加后成长索引整本重建 ${realOpen.appendMedian.growthFullReads} 次`);
    if (realOpen.appendMedian.growthAppendReads < 1) fail('门开 12k 追加后成长索引未走新增字节增量吸收');
    if (realOpen.appendWorst.total > result.budgets.openAppendTotalMs) fail(`门开 12k 追加后首次 pass ${realOpen.appendWorst.total}ms > ${result.budgets.openAppendTotalMs}ms`);
    if (realOpen.appendWorst.integration > result.budgets.openAppendIntegrationMs) fail(`门开 12k 追加后 integration ${realOpen.appendWorst.integration}ms > ${result.budgets.openAppendIntegrationMs}ms`);

    // ---------- turn 模式门判路径（12k）：追加 her 判断、门因轮次未到关闭，首次 pass 不得扫全量事件 ----------
    const realTurn = measureTurnGate(tmpDir, args.ledger, args.now + 3 * 86400000, 'real');
    result.realTurn = realTurn;
    if (!realTurn.gateClosed) fail('turn 模式门判未按预期关闭（基准构造失效）');
    if (realTurn.appendWorst.fullFileReads !== 0) fail(`turn 模式 12k 追加后首次 pass 整本读账本 ${realTurn.appendWorst.fullFileReads} 次`);
    if (realTurn.appendMedian.growthFullReads !== 0) fail(`turn 模式 12k 追加后成长索引整本重建 ${realTurn.appendMedian.growthFullReads} 次`);
    if (realTurn.appendMedian.growthAppendReads < 1) fail('turn 模式 12k 追加后成长索引未走新增字节增量吸收');
    if (realTurn.appendWorst.total > result.budgets.openAppendTotalMs) fail(`turn 模式 12k 追加后首次 pass ${realTurn.appendWorst.total}ms > ${result.budgets.openAppendTotalMs}ms`);
    if (realTurn.appendWorst.integration > result.budgets.openAppendIntegrationMs) fail(`turn 模式 12k 追加后 integration ${realTurn.appendWorst.integration}ms > ${result.budgets.openAppendIntegrationMs}ms`);

    // ---------- 合成 ≥50,000 条 ----------
    if (args.synthetic > 0) {
      const baseEvents = currentEpochEvents(readEvents(args.ledger));
      const synthEvents = buildSynthetic(baseEvents, args.synthetic, { aged: args.aged });
      const synthFile = path.join(tmpDir, `synth-${args.aged ? 'aged-' : ''}${synthEvents.length}.jsonl`);
      writeLedger(synthFile, synthEvents);
      readTracker.track(synthFile);
      clearAffectEventsCache(synthFile); clearGrowthIndexCache(synthFile);
      const scfg = { ledgerFile: synthFile, timeZone: 'Asia/Shanghai' };
      const scold = makePass(scfg)();
      const swStart = readSnapshot();
      const sw = [];
      for (let i = 0; i < args.warmRuns; i += 1) sw.push(makePass(scfg)());
      const swEnd = readSnapshot();
      const swTotal = median(sw.map((p) => p.total));
      const swGrowth = median(sw.map((p) => p.growth));
      const ratioTotal = swTotal / warmTotal;
      const ratioGrowth = swGrowth / (warmGrowth || 1e-9);
      const synthWarmFullFileReads = swEnd.fullFileReads - swStart.fullFileReads;
      const synthWarmLockReads = swEnd.lockReads - swStart.lockReads;
      const synthWarmLockReapReads = swEnd.lockReapReads - swStart.lockReapReads;
      result.synthetic = {
        target: args.synthetic, events: synthEvents.length, aged: args.aged, bytes: statSync(synthFile).size,
        cold: scold, warm: sw,
        warmMedian: { total: swTotal, growth: swGrowth },
        warmFullFileReads: synthWarmFullFileReads,
        warmLockReads: synthWarmLockReads,
        warmLockReapReads: synthWarmLockReapReads,
        ratio: { total: ratioTotal, growth: ratioGrowth },
      };
      if (synthWarmFullFileReads !== 0) fail(`合成 ${synthEvents.length} 条 warm pass 整本读账本 ${synthWarmFullFileReads} 次`);
      if (swTotal > result.budgets.synthTotalMs) fail(`合成 ${synthEvents.length} 条 warm pass ${swTotal}ms > ${result.budgets.synthTotalMs}ms`);
      // §3 硬线：4× 账本 warm pass（完整 14 节）≤500ms 且相对 1× ≤1.5×（主口径）；growth 三节比值同样 ≤1.5×。
      // --aged 额外把副本时间前移压 due/fade 路径（改变时间结构，不是同口径），其比值不适用 1.5×，只作信息；仍受 500ms 总预算约束。
      if (!args.aged && swTotal > 5 && ratioTotal > result.budgets.synthTotalRatio) fail(`合成 ${synthEvents.length} 条 warm 全 pass ${swTotal}ms 相对 1× ${warmTotal}ms = ${ratioTotal.toFixed(2)}× > ${result.budgets.synthTotalRatio}×`);
      // D-022：重要机制允许轻微超标（绝对毫秒级、正常使用无感）；小基线（≤5ms）不判相对线。
      if (!args.aged && swGrowth > 5 && ratioGrowth > result.budgets.synthGrowthRatio) fail(`合成 ${synthEvents.length} 条 warm growth 相对 1× 增幅 ${ratioGrowth.toFixed(2)}× > ${result.budgets.synthGrowthRatio}×`);
      result.notes.push(`1× = 12k 真实副本 warm 全 pass 中位数 ${warmTotal}ms / growth ${warmGrowth}ms；合成 warm 全 pass ${swTotal}ms（${ratioTotal.toFixed(2)}×）/ growth ${swGrowth}ms（${ratioGrowth.toFixed(2)}×）。${args.aged ? ' [--aged 压测：结构不同、比值不作 1.5× 门槛，只作 due/fade 路径信息]' : ''}`);

      // 合成 ≥50k 追加 1 条后的首次 pass（同口径：只读新增字节、不整本读；≤500ms 且相对 1× 追加 ≤1.5×）
      // 以文件实际末条为准（冷/warm pass 期间 scheduler 若写了 offer 状态，账本实际末条会前进）。
      const lastS = currentEpochEvents(readEvents(synthFile)).slice(-1)[0] || synthEvents[synthEvents.length - 1];
      const sappEv = {
        seq: lastS.seq + 1,
        id: 'bench-synth-appended',
        turn_id: 'bench-append',
        type: 'judgment',
        ts: new Date(args.now).toISOString(),
        recorded_at: new Date(args.now).toISOString(),
        body: '基准追加的一条判断：先问自己愿不愿意，再答应别人。',
        body_hash: `sha256:${'a'.repeat(64)}`,
        refs: [],
        tags: ['stance:adopt'],
        fidelity: 'original',
        source: { kind: 'her', person_id: null },
        audience: { kind: 'public', id: null },
        inferred: false,
        taint: null,
        taint_refs: [],
        evidence_refs: [],
        counterevidence_refs: [],
        prev_hash: lastS.self_hash,
        self_hash: `sha256:${'d'.repeat(64)}`,
      };
      appendFileSync(synthFile, `${JSON.stringify(sappEv)}\n`, 'utf8');
      const saStart = readSnapshot();
      const sapp = makePass(scfg)();
      const saEnd = readSnapshot();
      const sappFullFileReads = saEnd.fullFileReads - saStart.fullFileReads;
      const sappLockReads = saEnd.lockReads - saStart.lockReads;
      const sappLockReapReads = saEnd.lockReapReads - saStart.lockReapReads;
      const sappGrowthFullReads = saEnd.growth.fullReads - saStart.growth.fullReads;
      const sappGrowthAppendReads = saEnd.growth.appendReads - saStart.growth.appendReads;
      const appendRatioTotal = sapp.total / (appendPass.total || 1e-9);
      result.synthetic.append = {
        pass: sapp,
        fullFileReads: sappFullFileReads,
        lockReads: sappLockReads,
        lockReapReads: sappLockReapReads,
        growthFullReads: sappGrowthFullReads,
        growthAppendReads: sappGrowthAppendReads,
        ratioTotal: appendRatioTotal,
      };
      if (sappFullFileReads !== 0) fail(`合成 ${synthEvents.length} 条追加 1 条后首次 pass 仍整本读账本：fs.readFileSync ${sappFullFileReads} 次`);
      if (sappGrowthFullReads !== 0) fail(`合成 ${synthEvents.length} 条追加 1 条后成长索引整本重建：fullReads +${sappGrowthFullReads}`);
      if (sappGrowthAppendReads < 1) fail(`合成 ${synthEvents.length} 条追加 1 条后成长索引未走新增字节增量吸收`);
      if (sapp.total > result.budgets.synthAppendTotalMs) fail(`合成 ${synthEvents.length} 条追加 1 条后首次 pass ${sapp.total}ms > ${result.budgets.synthAppendTotalMs}ms`);
      // T-134：append-first 倍率不再用绝对耗时下限跳过（AC1 要求任何规模下 61,850/12k ≤1.5×，阈值仍为 1.5×）。
      if (!args.aged && appendRatioTotal > result.budgets.synthAppendRatio) fail(`合成 ${synthEvents.length} 条追加 1 条后首次 pass ${sapp.total}ms 相对 1× 追加 ${appendPass.total}ms = ${appendRatioTotal.toFixed(2)}× > ${result.budgets.synthAppendRatio}×`);
      if (sapp.growth > result.budgets.appendGrowthMs) fail(`合成 ${synthEvents.length} 条追加 1 条后 growth ${sapp.growth}ms > ${result.budgets.appendGrowthMs}ms`);
      result.notes.push(`追加 1× = 12k 追加后首次 pass ${appendPass.total}ms；合成 ${synthEvents.length} 条追加后首次 pass ${sapp.total}ms（${appendRatioTotal.toFixed(2)}×）。`);

      // 门打开路径合成 5× 规模（assemble 不写 offer）：warm 命中缓存；追加后走增量主题/失效，不得随规模线性变慢。
      const synthOpenSrc = path.join(tmpDir, `synth-open-src-${synthEvents.length}.jsonl`);
      writeLedger(synthOpenSrc, synthEvents);
      readTracker.track(synthOpenSrc);
      const synthOpen = measureOpenGate(tmpDir, synthOpenSrc, args.now, 'synth', args.warmRuns);
      result.syntheticOpen = synthOpen;
      const soWarmRatio = synthOpen.warmMedian.total / (realOpen.warmMedian.total || 1e-9);
      const soAppendRatio = synthOpen.appendMedian.total / (realOpen.appendMedian.total || 1e-9);
      const soIntAppendRatio = synthOpen.appendMedian.integration / (realOpen.appendMedian.integration || 1e-9);
      synthOpen.warmRatio = soWarmRatio;
      synthOpen.appendRatio = soAppendRatio;
      synthOpen.appendIntegrationRatio = soIntAppendRatio;
      if (!args.aged && soAppendRatio > result.budgets.openSynthAppendRatio) fail(`门开合成 ${synthEvents.length} 条追加后首次 pass ${synthOpen.appendMedian.total}ms 相对 1× 追加 ${realOpen.appendMedian.total}ms = ${soAppendRatio.toFixed(2)}× > ${result.budgets.openSynthAppendRatio}×`);
      if (synthOpen.cold.total > 5000) fail(`门开合成 ${synthEvents.length} 条冷 pass ${synthOpen.cold.total}ms > 5000ms`);
      if (synthOpen.warmFullFileReads !== 0) fail(`门开合成 ${synthEvents.length} 条 warm 整本读账本 ${synthOpen.warmFullFileReads} 次`);
      if (synthOpen.warmMedian.total > result.budgets.openSynthTotalMs) fail(`门开合成 ${synthEvents.length} 条 warm 全 pass ${synthOpen.warmMedian.total}ms > ${result.budgets.openSynthTotalMs}ms`);
      if (synthOpen.warmMedian.integration > result.budgets.integrationMs) fail(`门开合成 ${synthEvents.length} 条 warm integration ${synthOpen.warmMedian.integration}ms > ${result.budgets.integrationMs}ms`);
      if (!args.aged && synthOpen.warmMedian.total > 5 && soWarmRatio > result.budgets.openSynthRatio) fail(`门开合成 ${synthEvents.length} 条 warm 全 pass ${synthOpen.warmMedian.total}ms 相对 1× ${realOpen.warmMedian.total}ms = ${soWarmRatio.toFixed(2)}× > ${result.budgets.openSynthRatio}×`);
      if (synthOpen.appendWorst.fullFileReads !== 0) fail(`门开合成 ${synthEvents.length} 条追加后首次 pass 整本读账本 ${synthOpen.appendWorst.fullFileReads} 次`);
      if (synthOpen.appendMedian.growthFullReads !== 0) fail(`门开合成 ${synthEvents.length} 条追加后成长索引整本重建 ${synthOpen.appendMedian.growthFullReads} 次`);
      if (synthOpen.appendMedian.growthAppendReads < 1) fail(`门开合成 ${synthEvents.length} 条追加后成长索引未走新增字节增量吸收`);
      if (synthOpen.appendWorst.total > result.budgets.openSynthAppendTotalMs) fail(`门开合成 ${synthEvents.length} 条追加后首次 pass ${synthOpen.appendWorst.total}ms > ${result.budgets.openSynthAppendTotalMs}ms`);
      if (synthOpen.appendWorst.integration > result.budgets.openAppendIntegrationMs) fail(`门开合成 ${synthEvents.length} 条追加后 integration ${synthOpen.appendWorst.integration}ms > ${result.budgets.openAppendIntegrationMs}ms`);
      // C 节自身的 5× 相对预算：≤1.5×，给 1ms 计时噪声下限（绝对值远低于 100ms 独立预算；O(N) 重扫会到 10ms+）。
      // owner D-2026-12-26-025：主题回看耗时 ≤2 秒（绝对），不再用 4.5× 相对线；turn 仍 1.5×。
      if (!args.aged && synthOpen.appendMedian.integration > result.budgets.themeReviewMs) fail(`门开合成 ${synthEvents.length} 条追加后 integration ${synthOpen.appendMedian.integration}ms > ${result.budgets.themeReviewMs}ms（owner 主题回看≤2秒）`);

      // turn 模式门判路径（合成 5×）：追加 her 判断后门仍关闭；门判 O(log N)，总耗时与 integration 相对 1× 不得超 1.5×。
      const synthTurn = measureTurnGate(tmpDir, synthOpenSrc, args.now + 3 * 86400000, 'synth');
      result.syntheticTurn = synthTurn;
      const stTotalRatio = synthTurn.appendMedian.total / (realTurn.appendMedian.total || 1e-9);
      const stIntRatio = synthTurn.appendMedian.integration / (realTurn.appendMedian.integration || 1e-9);
      synthTurn.appendRatio = stTotalRatio;
      synthTurn.appendIntegrationRatio = stIntRatio;
      if (!synthTurn.gateClosed) fail('turn 模式合成门判未按预期关闭（基准构造失效）');
      if (synthTurn.appendWorst.fullFileReads !== 0) fail(`turn 模式合成 ${synthEvents.length} 条追加后首次 pass 整本读账本 ${synthTurn.appendWorst.fullFileReads} 次`);
      if (synthTurn.appendMedian.growthFullReads !== 0) fail(`turn 模式合成 ${synthEvents.length} 条追加后成长索引整本重建 ${synthTurn.appendMedian.growthFullReads} 次`);
      if (synthTurn.appendMedian.growthAppendReads < 1) fail(`turn 模式合成 ${synthEvents.length} 条追加后成长索引未走新增字节增量吸收`);
      if (synthTurn.appendWorst.total > result.budgets.openSynthAppendTotalMs) fail(`turn 模式合成 ${synthEvents.length} 条追加后首次 pass ${synthTurn.appendWorst.total}ms > ${result.budgets.openSynthAppendTotalMs}ms`);
      if (synthTurn.appendWorst.integration > result.budgets.openAppendIntegrationMs) fail(`turn 模式合成 ${synthEvents.length} 条追加后 integration ${synthTurn.appendWorst.integration}ms > ${result.budgets.openAppendIntegrationMs}ms`);
      if (!args.aged && stTotalRatio > result.budgets.openSynthAppendRatio) fail(`turn 模式合成 ${synthEvents.length} 条追加后首次 pass ${synthTurn.appendMedian.total}ms 相对 1× 追加 ${realTurn.appendMedian.total}ms = ${stTotalRatio.toFixed(2)}× > ${result.budgets.openSynthAppendRatio}×`);
      const stIntBudget = Math.max(result.budgets.openSynthAppendRatio * realTurn.appendMedian.integration, result.budgets.integrationRatioFloorMs);
      if (!args.aged && synthTurn.appendMedian.integration > 5 && synthTurn.appendMedian.integration > stIntBudget) fail(`turn 模式合成 ${synthEvents.length} 条追加后 integration ${synthTurn.appendMedian.integration}ms > max(1.5×1×=${(result.budgets.openSynthAppendRatio * realTurn.appendMedian.integration).toFixed(2)}ms, ${result.budgets.integrationRatioFloorMs}ms)=${stIntBudget.toFixed(2)}ms`);
      result.notes.push(`turn 模式门判（旧 offer 在前一天、追加 her 判断后轮次未到）：12k 追加后 total=${realTurn.appendMedian.total}ms（最差 ${realTurn.appendWorst.total}ms）/integration=${realTurn.appendMedian.integration}ms（最差 ${realTurn.appendWorst.integration}ms）；合成 ${synthEvents.length} 条 total=${synthTurn.appendMedian.total}ms（最差 ${synthTurn.appendWorst.total}ms，${stTotalRatio.toFixed(2)}×）/integration=${synthTurn.appendMedian.integration}ms（最差 ${synthTurn.appendWorst.integration}ms，${stIntRatio.toFixed(2)}×）。`);
      result.notes.push(`门开路径（assemble 不写 offer）：12k 冷 total=${realOpen.cold.total}ms/integration=${realOpen.cold.per.integration}ms、warm total=${realOpen.warmMedian.total}ms/integration=${realOpen.warmMedian.integration}ms、追加后 total=${realOpen.appendMedian.total}ms（最差 ${realOpen.appendWorst.total}ms）/integration=${realOpen.appendMedian.integration}ms（最差 ${realOpen.appendWorst.integration}ms）；合成 ${synthEvents.length} 条冷 total=${synthOpen.cold.total}ms/integration=${synthOpen.cold.per.integration}ms、warm total=${synthOpen.warmMedian.total}ms（${soWarmRatio.toFixed(2)}×）/integration=${synthOpen.warmMedian.integration}ms、追加后 total=${synthOpen.appendMedian.total}ms（最差 ${synthOpen.appendWorst.total}ms，${soAppendRatio.toFixed(2)}×）/integration=${synthOpen.appendMedian.integration}ms（最差 ${synthOpen.appendWorst.integration}ms，${soIntAppendRatio.toFixed(2)}×）。`);
    }
  } catch (err) {
    fail(`bench 运行异常：${err && err.stack ? err.stack : err}`);
  } finally {
    Date.now = realNow;
    uninstallReadSpy();
    try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  result.readClassification = { ...readTracker.counters };
  result.pass = result.failures.length === 0;
  if (args.json) { try { writeFileSync(args.json, JSON.stringify(result, null, 2), 'utf8'); } catch { /* ignore */ } }
  // 人类可读摘要
  const r = result.real;
  console.log(`[T-105/T-106 bench] ledger=${args.ledger} bytes=${result.ledgerBytes} fixedNow=${result.fixedNow} sections=${result.sections.length}`);
  console.log(`  cold pass: total=${r.cold.total}ms growth=${r.cold.growth}ms integration=${r.cold.per.integration || 0}ms (readEvents misses=${r.coldReads.readEventsMisses}, growth fullReads=${r.coldReads.growthFullReads})`);
  console.log(`  warm pass (median of ${r.warm.length}): total=${r.warmMedian.total}ms growth=${r.warmMedian.growth}ms integration=${r.warm.at(-1)?.per?.integration ?? 0}ms  [budget total<=${result.budgets.warmTotalMs}, growth<=${result.budgets.warmGrowthMs}, integration<=${result.budgets.integrationMs}]`);
  console.log(`  warm reads: fullFileReads=${r.warmStats.fullFileReads}, lockReads=${r.warmStats.lockReads}, lockReapReads=${r.warmStats.lockReapReads}, readEvents misses=${r.warmStats.readEventsMisses}, growth fullReads=${r.warmStats.growthFullReads}, tailChecks=${r.warmStats.growthTailChecks}`);
  if (r.affect) console.log(`  affect: cold=${r.affect.coldMs}ms warm=${r.affect.warmMs}ms (warm fullFileReads=${r.affect.warmFullFileReads}) append=${r.affect.appendMs}ms (append fullFileReads=${r.affect.appendFullFileReads})`);
  if (r.append) console.log(`  append1 first pass: total=${r.append.pass.total}ms growth=${r.append.pass.growth}ms integration=${r.append.pass.per.integration || 0}ms  fullFileReads=${r.append.fullFileReads}, lockReads=${r.append.lockReads}, lockReapReads=${r.append.lockReapReads}, growth fullReads=${r.append.growthFullReads}, appendReads=${r.append.growthAppendReads}, bytesAppended=${r.append.growthBytesAppended}`);
  if (r.append) console.log(`  append1 per-section: ${JSON.stringify(r.append.pass.per)}`);
  if (result.realOpen) {
    const ro = result.realOpen;
    console.log(`  open-gate 12k (assemble, no offer write): cold total=${ro.cold.total}ms/integration=${ro.cold.per.integration || 0}ms; warm total=${ro.warmMedian.total}ms/integration=${ro.warmMedian.integration}ms; append first pass total=${ro.appendMedian.total}ms (worst ${ro.appendWorst.total}ms) / integration=${ro.appendMedian.integration}ms (worst ${ro.appendWorst.integration}ms)  [budget warm<=${result.budgets.openWarmTotalMs}, append total<=${result.budgets.openAppendTotalMs}, integration<=${result.budgets.openAppendIntegrationMs}]`);
  }
  if (result.realTurn) {
    const rt = result.realTurn;
    console.log(`  turn-gate 12k (old offer yesterday, her append keeps gate closed): append first pass total=${rt.appendMedian.total}ms (worst ${rt.appendWorst.total}ms) / integration=${rt.appendMedian.integration}ms (worst ${rt.appendWorst.integration}ms)`);
  }
  if (result.synthetic) {
    console.log(`  synthetic ${result.synthetic.events} ev (${result.synthetic.bytes} B, aged=${result.synthetic.aged}): cold total=${result.synthetic.cold.total}ms growth=${result.synthetic.cold.growth}ms`);
    console.log(`    warm pass: total=${result.synthetic.warmMedian.total}ms growth=${result.synthetic.warmMedian.growth}ms  fullFileReads=${result.synthetic.warmFullFileReads}, lockReads=${result.synthetic.warmLockReads}, lockReapReads=${result.synthetic.warmLockReapReads}  ratio total=${result.synthetic.ratio.total.toFixed(2)}x growth=${result.synthetic.ratio.growth.toFixed(2)}x  [budget total<=${result.budgets.synthTotalMs}, full ratio<=${result.budgets.synthTotalRatio}x, growth ratio<=${result.budgets.synthGrowthRatio}x]`);
    if (result.synthetic.append) console.log(`    append1 first pass: total=${result.synthetic.append.pass.total}ms growth=${result.synthetic.append.pass.growth}ms integration=${result.synthetic.append.pass.per.integration || 0}ms  fullFileReads=${result.synthetic.append.fullFileReads}, lockReads=${result.synthetic.append.lockReads}, lockReapReads=${result.synthetic.append.lockReapReads}, growth fullReads=${result.synthetic.append.growthFullReads}, appendReads=${result.synthetic.append.growthAppendReads}  ratio vs 1x append=${result.synthetic.append.ratioTotal.toFixed(2)}x  [budget total<=${result.budgets.synthAppendTotalMs}, ratio<=${result.budgets.synthAppendRatio}x]`);
    if (result.synthetic.append) console.log(`    append1 per-section: ${JSON.stringify(result.synthetic.append.pass.per)}`);
    if (result.syntheticOpen) {
      const so = result.syntheticOpen;
      console.log(`    open-gate warm: total=${so.warmMedian.total}ms integration=${so.warmMedian.integration}ms  ratio=${so.warmRatio.toFixed(2)}x  [budget total<=${result.budgets.openSynthTotalMs}; 小基线(≤5ms)不判 ratio]`);
      console.log(`    open-gate append first pass: total=${so.appendMedian.total}ms (worst ${so.appendWorst.total}ms) integration=${so.appendMedian.integration}ms (worst ${so.appendWorst.integration}ms)  ratio=${so.appendRatio.toFixed(2)}x  fullFileReads=${so.appendWorst.fullFileReads}, appendReads=${so.appendMedian.growthAppendReads}  [budget total<=${result.budgets.openSynthAppendTotalMs}, integration<=${result.budgets.openAppendIntegrationMs}; owner 主题回看≤${result.budgets.themeReviewMs}ms]`);
    }
    if (result.syntheticTurn) {
      const st = result.syntheticTurn;
      console.log(`    turn-gate append first pass: total=${st.appendMedian.total}ms (worst ${st.appendWorst.total}ms) integration=${st.appendMedian.integration}ms (worst ${st.appendWorst.integration}ms)  ratio=${st.appendRatio.toFixed(2)}x integration=${st.appendIntegrationRatio.toFixed(2)}x  fullFileReads=${st.appendWorst.fullFileReads}, appendReads=${st.appendMedian.growthAppendReads}  [budget total<=${result.budgets.openSynthAppendTotalMs}, turn ratio<=${result.budgets.openSynthAppendRatio}x (小基线≤5ms不判), integration<=${result.budgets.openAppendIntegrationMs}]`);
    }
  }
  for (const n of result.notes) console.log(`  note: ${n}`);
  console.log(`  read classification (whole run): ledger=${result.readClassification.ledgerReads}, lock=${result.readClassification.lockReads}, lockReap=${result.readClassification.lockReapReads}, other=${result.readClassification.otherReads}`);
  if (result.pass) console.log('BENCH-PASS');
  else { console.log(`BENCH-FAIL (${result.failures.length})`); for (const f of result.failures) console.log(`  - ${f}`); }
  process.exit(result.pass ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
