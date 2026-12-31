// T-105 / spec-ledger-latency@1 性能预算回归（硬门禁，含返工后的全 pass 口径）：
//   - 12k 账本 warm 全 pass ≤300ms、growth 三节 ≤100ms；追加 1 条后首次 pass 同线；冷建索引 ≤1s；
//   - 合成 ≥50,000 条（4× 以上）warm 全 pass ≤500ms 且相对 1×（12k warm 全 pass）≤1.5×；
//     追加 1 条后首次 pass ≤500ms 且相对 1× 追加 ≤1.5×；growth 三节同步 ≤1.5×；
//   - warm 与「追加 1 条后的首次 pass」都不得整本读账本（fs.readFileSync 0 次）；所有 14 节共用增量账本视图。
// 可重复基准脚本：tools/bench-ledger-latency.mjs（同口径；超预算退出非 0，并在真实隔离副本 + 合成账本上跑）。
// 本测试用确定性的同结构合成账本（判断比例 ~25%、时间跨度 ~1–6 天、全为近期判断 → 无 due/offer 写），只写系统临时目录。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { presentL2RestPrompt } from '../../plugin/index.js';
import { clearGrowthIndexCache, growthIndexCacheStats, createGrowthIndex, presentRelevantGrowthIndexed } from '../../src/growthindex.js';
import { presentRelevantGrowth } from '../../src/growthloop.js';
import { integrationStateThemes, integrationThemes, integrationCandidates, renderIntegration, integrationSettingsOf } from '../../src/integration.js';
import { l2OutputCacheStats, resetL2OutputCacheStats } from '../../src/l2outputcache.js';
import { createReadTracker, installReadSpy } from '../../tools/bench-ledger-latency.mjs';

// 观测整本读：readEvents 走 fs.readFileSync；tail 判鲜/新增字节走 readSync（不计入）。
let fullFileReads = 0;
const origReadFileSync = fs.readFileSync;
fs.readFileSync = function spy(...args) { fullFileReads += 1; return origReadFileSync.apply(fs, args); };

const T0 = Date.parse('2026-12-26T04:41:00.000Z');
const SECTIONS = ['knowledge', 'claims', 'material', 'absorb', 'narrative', 'relation', 'will', 'hazards', 'hot', 'impressions', 'self', 'growth', 'growth-nudge', 'growth-relevant'];
const GROWTH = new Set(['growth', 'growth-nudge', 'growth-relevant']);

function synthEvents(n) {
  const out = [];
  // 判断正文像真实账本一样只有一部分与最近话题（query）词面重叠 → 相关匹配命中数约为判断数的一小部分
  // （真实 12k 账本里 2936 条判断命中约 310 条；这里 1/6 的采纳判断叠加话题词，命中比例相近，不是全员命中）。
  const bodies = ['今天天气不错，窗外有风', '看到了路边的树', '不为了迎合别人把自己丢掉，要有自己的想法', '先把自己照顾好', '答应自己的事要做到', '累了就停下来，不硬撑'];
  const query = '今天又在想迎合别人的想法';
  let prev = null;
  for (let i = 0; i < n; i += 1) {
    const seq = i + 1;
    const ts = new Date(T0 - (n - i) * 10000).toISOString(); // 全部在 ~6 天内（12k≈1.4 天；50k≈5.8 天）
    const m = i % 8;
    let type; let body; let source; let tags = []; let audience = { kind: 'owner', id: null };
    if (m === 0) { type = 'judgment'; body = `${bodies[(i >> 3) % 6]}（${i}）`; source = { kind: 'her', person_id: null }; tags = ['stance:adopt']; }
    else if (m === 1) { type = 'judgment'; body = `不认的说法 ${i}：这个我不认`; source = { kind: 'her', person_id: null }; tags = ['stance:reject']; }
    else if (m === 2) { type = 'utterance'; body = i >= n - 12 ? query : `主人说 ${i}`; source = { kind: 'owner', person_id: null }; audience = { kind: 'public', id: null }; }
    else if (m === 3) { type = 'utterance'; body = `她说 ${i}`; source = { kind: 'her', person_id: null }; }
    else if (m === 4) { type = 'refusal'; body = `不接的事 ${i}：迎合别人`; source = { kind: 'her', person_id: null }; }
    else { type = 'see'; body = i >= n - 12 ? query : `看到 ${i}`; source = { kind: 'owner', person_id: null }; audience = { kind: 'public', id: null }; }
    const self = `sha256:${String(seq).padStart(64, '0')}`;
    out.push({
      seq, id: `s-${seq}`, turn_id: 't105-perf', type, ts, recorded_at: ts, body,
      body_hash: `sha256:${'a'.repeat(60)}${String(seq).padStart(4, '0')}`,
      refs: [], tags, fidelity: 'original', source, audience, inferred: false, taint: null, taint_refs: [],
      evidence_refs: [], counterevidence_refs: [], prev_hash: prev, self_hash: self,
    });
    prev = self;
  }
  return out;
}

function writeLedger(file, events) {
  writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
}

function measure(pass) {
  const per = {}; let total = 0; let growth = 0;
  for (const id of SECTIONS) {
    const t = performance.now();
    try { presentL2RestPrompt(id, pass.cfg); } catch { /* 计时用途；内容由其它用例断言 */ }
    const ms = performance.now() - t;
    per[id] = ms; total += ms; if (GROWTH.has(id)) growth += ms;
  }
  return { per, total, growth };
}
const median = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };

function appendJudgment(file, events, now, tag = '1') {
  const last = events[events.length - 1];
  const ev = {
    seq: last.seq + 1, id: `s-appended-${tag}`, turn_id: 't105-perf', type: 'judgment',
    ts: new Date(now - 3600000).toISOString(), recorded_at: new Date(now - 3600000).toISOString(),
    // 追加的这条判断与最近 5 条发言（query）没有词面重叠 → 相关节应复用旧结果（增量复用路径；命中新判断的重算路径由
    // growthindex 等价/增量测试与 bench 的匹配型追加覆盖）。
    body: '追加的判断：今天去河边走了走，风很轻。', body_hash: `sha256:${'b'.repeat(64)}`,
    refs: [], tags: ['stance:adopt'], fidelity: 'original', source: { kind: 'her', person_id: null },
    audience: { kind: 'owner', id: null }, inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
    prev_hash: last.self_hash, self_hash: `sha256:${String(tag).padStart(4, '0')}${'c'.repeat(59)}${String(tag).slice(-1)}`,
  };
  appendFileSync(file, `${JSON.stringify(ev)}\n`, 'utf8');
  events.push(ev);
  return ev;
}

/** 追加 1 条 → 首次 pass；做 3 轮取中位数（每轮都是某个状态下的「追加 1 条后首次 pass」），降低单次抖动。 */
function appendAndMeasure(file, events, cfg, prefix) {
  const totals = []; const growths = [];
  for (let i = 1; i <= 5; i += 1) {
    appendJudgment(file, events, T0, `${prefix}${i}`);
    const p = measure({ cfg });
    totals.push(p.total); growths.push(p.growth);
  }
  return { total: median(totals), growth: median(growths) };
}

test('T-105 性能预算：12k warm / 追加 1 条 / 合成 50k 规模（全 pass 与追加都须达标，超预算即失败）', { timeout: 180000 }, (t) => {
  const origNow = Date.now;
  Date.now = () => T0; // 与 bench/golden 同口径，结果不随运行日期漂移
  const dir = mkdtempSync(join(tmpdir(), 'perch-t105-latency-'));
  t.after(() => { Date.now = origNow; fs.readFileSync = origReadFileSync; clearGrowthIndexCache(); try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } });

  const N12 = 12000;
  const file12 = join(dir, 'l12.jsonl');
  const events12 = synthEvents(N12);
  writeLedger(file12, events12);
  clearGrowthIndexCache();
  resetL2OutputCacheStats();
  const cfg12 = { ledgerFile: file12, timeZone: 'Asia/Shanghai' };

  // --- 12k：冷 / warm ---
  const growth0 = growthIndexCacheStats();
  const readsBeforeCold = fullFileReads;
  const cold = measure({ cfg: cfg12 });
  const growth1 = growthIndexCacheStats();
  assert.ok(fullFileReads - readsBeforeCold >= 1, '冷启动会整本读账本');
  assert.equal(growth1.fullReads - growth0.fullReads, 1, '冷启动整本读一次建索引');
  assert.ok(cold.growth <= 1000, `冷建索引 12k growth ${cold.growth.toFixed(1)}ms ≤ 1000ms`);
  const readsBeforeWarm = fullFileReads;
  const warm = [];
  for (let i = 0; i < 9; i += 1) warm.push(measure({ cfg: cfg12 }));
  const warmTotal = median(warm.map((p) => p.total));
  const warmGrowth = median(warm.map((p) => p.growth));
  const growth2 = growthIndexCacheStats();
  assert.equal(growth2.fullReads, growth1.fullReads, 'warm 不整本重读/重建成长索引');
  assert.equal(fullFileReads - readsBeforeWarm, 0, 'warm 不整本读账本（仅 tail 判鲜；14 节共用视图）');
  assert.ok(warmTotal <= 300, `12k warm 全 pass ${warmTotal.toFixed(1)}ms ≤ 300ms`);
  assert.ok(warmGrowth <= 100, `12k warm growth 三节 ${warmGrowth.toFixed(1)}ms ≤ 100ms`);
  assert.ok(l2OutputCacheStats().hits >= 9, '与时间无关的 9 节在 warm pass 命中输出缓存');

  // --- 12k 追加 1 条：首次 pass 同线，只读新增字节（所有节都不整本读） ---
  const growth3 = growthIndexCacheStats();
  const readsBeforeAppend = fullFileReads;
  const appendPass = appendAndMeasure(file12, events12, cfg12, 'a');
  const growth4 = growthIndexCacheStats();
  assert.equal(growth4.fullReads, growth3.fullReads, '追加 1 条后成长索引不整本重建');
  assert.ok(growth4.appendReads - growth3.appendReads >= 5, '追加 1 条后成长索引走新增字节增量吸收');
  assert.equal(fullFileReads - readsBeforeAppend, 0, '追加 1 条后首次 pass 不整本读账本（14 节共用增量视图）');
  assert.ok(l2OutputCacheStats().reusedAfterAppend >= 9, '追加 1 条后与时间无关的 9 节按依赖判定复用输出（未重算）');
  assert.ok(appendPass.total <= 300, `追加 1 条后首次 pass ${appendPass.total.toFixed(1)}ms ≤ 300ms`);
  assert.ok(appendPass.growth <= 100, `追加 1 条后首次 pass growth ${appendPass.growth.toFixed(1)}ms ≤ 100ms`);

  // --- 合成 50,000+ 条（≥4×）：warm 全 pass ≤500ms 且相对 1× ≤1.5×；追加后首次 pass 同口径 ---
  const N50 = 50040;
  const file50 = join(dir, 'l50.jsonl');
  const events50 = synthEvents(N50);
  writeLedger(file50, events50);
  clearGrowthIndexCache();
  const cfg50 = { ledgerFile: file50, timeZone: 'Asia/Shanghai' };
  const cold50 = measure({ cfg: cfg50 });
  const readsBeforeWarm50 = fullFileReads;
  const warm50 = [];
  for (let i = 0; i < 9; i += 1) warm50.push(measure({ cfg: cfg50 }));
  assert.equal(fullFileReads - readsBeforeWarm50, 0, '合成 warm pass 不整本读账本');
  const warm50Total = median(warm50.map((p) => p.total));
  const warm50Growth = median(warm50.map((p) => p.growth));
  const fullRatio = warm50Total / warmTotal;
  const growthRatio = warm50Growth / (warmGrowth || 1e-9);
  assert.ok(cold50.total < 120000, '合成冷启动应能完成');
  assert.ok(warm50Total <= 500, `合成 ${N50} 条 warm 全 pass ${warm50Total.toFixed(1)}ms ≤ 500ms`);
  // 注意：本测试会和整套 node --test 并行跑，亚毫秒级中位数受 CPU 争用影响大，所以这里只做宽松 sanity（≤4×），
  // **完整 14 节 warm 的 1.5× 硬门禁在 tools/bench-ledger-latency.mjs**（真实 12k 副本 vs 同结构 61,565 条，5 次中位数、
  // 顺序执行，超线 exit 非 0；见 evidence/bench-final.txt），另行记录在证据里。
  assert.ok(fullRatio <= 4, `合成 ${N50} 条 warm 全 pass ${warm50Total.toFixed(2)}ms 相对 1× ${warmTotal.toFixed(2)}ms = ${fullRatio.toFixed(2)}×（sanity ≤4×；1.5× 硬门禁在 bench）`);
  assert.ok(growthRatio <= 4, `合成 growth 三节 ${warm50Growth.toFixed(2)}ms 相对 1× ${warmGrowth.toFixed(2)}ms = ${growthRatio.toFixed(2)}×（sanity ≤4×；1.5× 硬门禁在 bench）`);

  const readsBeforeAppend50 = fullFileReads;
  const append50 = appendAndMeasure(file50, events50, cfg50, 'b');
  assert.equal(fullFileReads - readsBeforeAppend50, 0, '合成 50k 追加 1 条后首次 pass 不整本读账本');
  const append50Ratio = append50.total / (appendPass.total || 1e-9);
  assert.ok(append50.total <= 500, `合成 ${N50} 条追加 1 条后首次 pass ${append50.total.toFixed(1)}ms ≤ 500ms`);
  // 同上：整套并行时追加后首次 pass 只有 2–7ms 量级，比值仅作 sanity；**1.5× 硬门禁在 bench**（顺序执行、5 次中位数）。
  assert.ok(append50Ratio <= 4, `合成 ${N50} 条追加 1 条后首次 pass ${append50.total.toFixed(2)}ms 相对 1× 追加 ${appendPass.total.toFixed(2)}ms = ${append50Ratio.toFixed(2)}×（sanity ≤4×；1.5× 硬门禁在 bench）`);
  assert.ok(append50.growth <= 100, `合成 ${N50} 条追加 1 条后 growth ${append50.growth.toFixed(1)}ms ≤ 100ms`);

  console.log(`[T-105 latency test] 12k: warm total=${warmTotal.toFixed(1)}ms growth=${warmGrowth.toFixed(1)}ms; append total=${appendPass.total.toFixed(1)}ms growth=${appendPass.growth.toFixed(1)}ms; 50k: warm total=${warm50Total.toFixed(1)}ms growth=${warm50Growth.toFixed(2)}ms (total ${fullRatio.toFixed(2)}× / growth ${growthRatio.toFixed(2)}×); append total=${append50.total.toFixed(1)}ms (${append50Ratio.toFixed(2)}×) growth=${append50.growth.toFixed(1)}ms`);
});

// T-134：基准读 spy 必须按目标 ledgerFile 路径分类——账本锁/回收守卫 owner 的 readFileSync 不得误报成账本全文读，
// 目标账本自身的 readFileSync 必须计入整本读。
test('T-134 bench 读 spy：lock / lock.reap 另计不误报，目标账本全文读会报', () => {
  const dir = mkdtempSync(join(tmpdir(), 'perch-t134-spy-'));
  try {
    const ledger = join(dir, 'events.jsonl');
    writeFileSync(ledger, '{"seq":1,"id":"e1"}\n', 'utf8');
    const lock = `${ledger}.lock`;
    const guardDir = `${ledger}.lock.reap`;
    const owner = join(guardDir, 'owner');
    fs.mkdirSync(guardDir, { recursive: true });
    writeFileSync(lock, '{"pid":1,"ts":1,"token":"t"}', 'utf8');
    writeFileSync(owner, '{"pid":1,"ts":1,"token":"t"}', 'utf8');
    writeFileSync(join(guardDir, 'stale-x'), 'stale', 'utf8');
    const other = join(dir, 'other.jsonl');
    writeFileSync(other, '{"seq":1}\n', 'utf8');

    const tracker = createReadTracker([ledger]);
    let ledgerFullReads = 0;
    const uninstall = installReadSpy(tracker, fs, (cls) => { if (cls === 'ledger') ledgerFullReads += 1; });
    try {
      fs.readFileSync(lock, 'utf8');
      fs.readFileSync(owner, 'utf8');
      fs.readFileSync(join(guardDir, 'stale-x'), 'utf8');
      assert.equal(ledgerFullReads, 0, '读 lock / lock.reap 不得计成账本全文读');
      assert.equal(tracker.counters.lockReads, 1, '主锁读单独计数');
      assert.equal(tracker.counters.lockReapReads, 2, 'lock.reap 内 owner 等读取单独计数');
      assert.equal(tracker.counters.ledgerReads, 0, '锁读取不增加账本读计数');
      assert.equal(tracker.classify(lock), 'lock');
      assert.equal(tracker.classify(owner), 'lockReap');
      assert.equal(tracker.classify(other), 'other');

      fs.readFileSync(ledger, 'utf8');
      assert.equal(ledgerFullReads, 1, '读目标账本本身必须计成整本读');
      assert.equal(tracker.counters.ledgerReads, 1, '账本读计数增长');
      assert.equal(tracker.counters.lockReads, 1, '账本正文读不计入锁读');

      fs.readFileSync(other, 'utf8');
      assert.equal(ledgerFullReads, 1, '非目标账本文件不计入账本全文读');
      assert.equal(tracker.counters.otherReads, 1, '其它文件读取单独计数');
    } finally { uninstall(); }
  } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
});

// T-134：growth-relevant 的增量派生（owner 最近发言 tail 5 / 要紧旧话候选与更正表）与数组全量路径逐字一致；
// 追加命中/不命中、记忆提问、superseded 指回、重建后的冷索引都必须同结果。
test('T-134 growth-relevant 增量：追加/更正/记忆提问热冷与数组路径逐字一致', () => {
  const T = Date.parse('2026-12-26T04:41:00.000Z');
  const base = (seq, over = {}) => {
    const ts = over.ts ?? new Date(T - (900 - seq) * 60000).toISOString();
    return {
      seq, id: `r-${seq}`, turn_id: 't134', type: 'utterance', ts, recorded_at: ts, body: `事件 ${seq}`,
      body_hash: `sha256:${'a'.repeat(60)}${String(seq).padStart(4, '0')}`, refs: [], tags: [],
      fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null },
      inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
      prev_hash: null, self_hash: `sha256:${String(seq).padStart(64, '0')}`,
      ...over,
    };
  };
  const events = [
    base(1, { body: '我答应过你，不会反悔，会一直在。' }),
    base(2, { body: '今天路边风很大，树叶都落了。' }),
    base(3, { body: '我叫云雀，名字要记住。' }),
    base(4, { body: '你还记得以前的事吗？', source: { kind: 'owner', person_id: null } }),
  ];
  const ix = createGrowthIndex(events.slice());
  const full = (nowMs) => presentRelevantGrowth(events.slice(), { nowMs });
  const indexed = (nowMs) => presentRelevantGrowthIndexed(ix, { nowMs });
  const check = (label, nowMs = T) => {
    assert.equal(indexed(nowMs), full(nowMs), `${label}：索引路径与数组路径逐字一致`);
  };
  for (const nowMs of [T, T + 3 * 86400000, T + 10 * 86400000]) check('冷建', nowMs);

  let nextSeq = events.length;
  const append = (over) => {
    nextSeq += 1;
    const ev = base(nextSeq, over);
    events.push(ev);
    ix.absorb(ev);
    return ev;
  };
  const judgment = append({ type: 'judgment', body: '先问自己愿不愿意，再答应别人。', tags: ['stance:adopt'], source: { kind: 'her', person_id: null } });
  check('追加普通判断');
  append({ body: '还记得那次约定吗？', source: { kind: 'owner', person_id: null } });
  check('追加主人记忆提问');
  const coreNew = append({ body: '我答应你，以后不反悔，记住这个约定。' });
  check('追加命中要紧旧话的原话');
  append({ type: 'judgment', tags: ['superseded'], refs: [coreNew.id, events[0].id], body: '后来更正', source: { kind: 'system', person_id: null }, audience: { kind: 'owner', id: null } });
  check('追加 superseded 更正指回');
  // 去掉最近一条更正后重建冷索引（等价于重启/缓存丢失后按当前事件冷建）。
  const rebuilt = createGrowthIndex(events.slice());
  for (const nowMs of [T, T + 3 * 86400000]) {
    assert.equal(presentRelevantGrowthIndexed(rebuilt, { nowMs }), full(nowMs), '重建冷索引与数组路径一致');
  }
  assert.ok(judgment.id !== coreNew.id);
});

// T-134 part-2：超大主题簇（>20 条现行判断 → splitOversizedThemeItems）的增量词图缓存必须与原始全量拆分逐字段一致；
// 覆盖：冷建、加入已有词团、df 20→21 退出可连边集合、df 1→2 不成边、推翻触发重建、缓存丢失后重建。
test('T-134 超大主题簇增量拆分：与 integrationThemes 全量路径逐字段一致（含 df20→21 边删除与重建）', () => {
  const T0 = Date.parse('2026-12-26T04:41:00.000Z');
  let seq = 0;
  const mk = (body, over = {}) => {
    seq += 1;
    const ts = new Date(T0 - (500 - seq) * 60000).toISOString();
    return {
      seq, id: `os-${seq}`, turn_id: 't134-os', type: 'judgment', ts, recorded_at: ts, body,
      body_hash: `sha256:${'b'.repeat(60)}${String(seq).padStart(4, '0')}`, refs: [], tags: ['stance:adopt'],
      fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null },
      inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
      prev_hash: null, self_hash: `sha256:${String(seq).padStart(64, 'c')}`, ...over,
    };
  };
  const events = [];
  // 26 条都含「喜欢」（themeTokensOf 连接成一个超大簇）；0..19 共享 alpha/beta/gamma（df=20 → 边）；20..25 共享 delta/epsilon/zeta（df=6）。
  for (let i = 0; i < 26; i += 1) {
    const shared = i < 20 ? 'alpha beta gamma' : 'delta epsilon zeta';
    events.push(mk(`我喜欢 ${shared} 第${i}条`));
  }
  events[20].body = `${events[20].body} omega`;
  const ix = createGrowthIndex(events.slice());
  const assertEqual = (label) => {
    const stThemes = integrationStateThemes(ix);
    const fullThemes = integrationThemes(ix.events, { effs: ix.effList });
    assert.deepEqual(stThemes, fullThemes, `${label}：增量拆分与全量拆分逐字段一致`);
    const stCands = integrationCandidates(ix.events, { effs: ix.effList, themes: stThemes });
    const fullCands = integrationCandidates(ix.events, { effs: ix.effList, themes: fullThemes });
    assert.deepEqual(stCands, fullCands, `${label}：候选 key/refs/block/maxSeq 逐字段一致`);
    const s = integrationSettingsOf(undefined);
    assert.deepEqual(renderIntegration(stCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), renderIntegration(fullCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), `${label}：预算渲染文本/接收项一致`);
  };
  const bigComp = () => [...ix.intState.comps.values()].sort((a, b) => b.members.length - a.members.length)[0];
  assertEqual('冷建（26 条超大簇）');
  const coldComp = bigComp();
  assert.ok(coldComp.members.length > 20 && coldComp._splitCache, '冷建后存在超大簇词图缓存');
  const cache0 = coldComp._splitCache;
  assert.equal(cache0.count, 26);
  const coldThemes = integrationStateThemes(ix);
  assert.equal(coldThemes.length, 2, '冷建拆出 alpha(20) 与 delta(6) 两个子主题');

  // 追加一条同时含 alpha/beta/gamma：df 20→21，alpha 组退出可连边集合（须删除旧边/计数）；新条自己不成团。
  const addAlpha = mk('我喜欢 alpha beta gamma 新来的');
  events.push(addAlpha); ix.absorb(addAlpha);
  assertEqual('追加 df20→21 项');
  assert.ok(bigComp()._splitCache === cache0 && cache0.count === 27, '单条追加走增量词图缓存（未全量重建）');
  assert.equal(integrationStateThemes(ix).length, 1, 'alpha 组团消失，只剩 delta 团');

  // 追加一条含 delta/epsilon/zeta：加入 delta 团（df 6→7）。
  const addDelta = mk('我喜欢 delta epsilon zeta 也加入');
  events.push(addDelta); ix.absorb(addDelta);
  assertEqual('追加加入已有词团');
  assert.ok(bigComp()._splitCache === cache0 && cache0.count === 28, '单条追加仍走增量缓存');
  const deltaTheme = integrationStateThemes(ix).find((t) => t.label === 'delta');
  assert.ok(deltaTheme && deltaTheme.judgments.length === 7, 'delta 团原有 6 条，加入 1 条后为 7 条');

  // df 1→2 的词不成边（omega 原只出现 1 次）。
  const addOmega = mk('我喜欢 delta epsilon zeta omega 新词');
  events.push(addOmega); ix.absorb(addOmega);
  assertEqual('追加 df1→2 词');
  assert.ok(bigComp()._splitCache === cache0 && cache0.count === 29, 'df1→2 仍走增量缓存');

  // 推翻 delta 团一条（改正文/token 变化）→ needsRebuild，缓存按当前事件重建；之后仍与全量一致。
  const refute = mk('我不再喜欢 delta 这场讨论了 theta', { type: 'revise', tags: ['refuted'], refs: [events[20].id] });
  events.push(refute); ix.absorb(refute);
  assertEqual('推翻一条触发重建后');

  // 缓存丢失/重启：按当前事件冷建新索引应与全量一致。
  const rebuilt = createGrowthIndex(events.slice());
  assert.deepEqual(integrationStateThemes(rebuilt), integrationThemes(rebuilt.events, { effs: rebuilt.effList }), '重建冷索引与全量一致');
});

// T-134 round-2 回归 1：仅追加让全局 df 从 20→21 时，未改成员的子分量 key（成员集合）不变，但标签必须与全量一致
// （alpha 退出可作标签词 → 标签换成 bravo）。
test('T-134 超大主题簇标签失效：df20→21 且成员未变时标签与全量一致（alpha→bravo）', () => {
  const T0 = Date.parse('2026-12-26T04:41:00.000Z');
  let seq = 0;
  const mk = (body, over = {}) => {
    seq += 1;
    const ts = new Date(T0 - (500 - seq) * 60000).toISOString();
    return {
      seq, id: `lb-${seq}`, turn_id: 't134-label', type: 'judgment', ts, recorded_at: ts, body,
      body_hash: `sha256:${'e'.repeat(60)}${String(seq).padStart(4, '0')}`, refs: [], tags: ['stance:adopt'],
      fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null },
      inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
      prev_hash: null, self_hash: `sha256:${String(seq).padStart(64, 'f')}`, ...over,
    };
  };
  const events = [];
  // 5 条共享 alpha/bravo/charlie/delta（4 词 ≥3 → 连边）；15 条只共享 alpha；1 条只共享「喜欢」→ 共 21 条大簇，df(alpha)=20。
  for (let i = 0; i < 5; i += 1) events.push(mk('喜欢 alpha bravo charlie delta'));
  const groupIds = events.map((e) => e.id);
  for (let i = 0; i < 15; i += 1) events.push(mk(`喜欢 alpha u${i}`));
  events.push(mk('喜欢 onlyone'));
  const ix = createGrowthIndex(events.slice());
  const assertEqual = (label) => {
    const stThemes = integrationStateThemes(ix);
    const fullThemes = integrationThemes(ix.events, { effs: ix.effList });
    assert.deepEqual(stThemes, fullThemes, `${label}：themes 与全量一致`);
    const stCands = integrationCandidates(ix.events, { effs: ix.effList, themes: stThemes });
    const fullCands = integrationCandidates(ix.events, { effs: ix.effList, themes: fullThemes });
    assert.deepEqual(stCands, fullCands, `${label}：candidates 与全量一致`);
    const s = integrationSettingsOf(undefined);
    assert.deepEqual(renderIntegration(stCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), renderIntegration(fullCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), `${label}：render 与全量一致`);
  };
  assertEqual('冷建');
  const before = integrationStateThemes(ix);
  const tabAlpha = before.find((t) => t.judgments.some((j) => j.id === groupIds[0]));
  assert.ok(tabAlpha && tabAlpha.label === 'alpha', '初始标签为 alpha');
  const beforeIds = tabAlpha.judgments.map((j) => j.id).join(',');
  // 仅追加一条：df(alpha) 20→21，既有 5 条成员的连边仍在（bravo/charlie/delta 仍 ≥3），成员 key 不变，但标签必须换 bravo。
  const add = mk('喜欢 alpha xyz');
  ix.absorb(add);
  assertEqual('df20→21 仅重标');
  const after = integrationStateThemes(ix);
  const tabAfter = after.find((t) => t.judgments.some((j) => j.id === groupIds[0]));
  assert.ok(tabAfter, '原成员子分量仍在');
  assert.equal(tabAfter.judgments.map((j) => j.id).join(','), beforeIds, '成员 key 未变');
  assert.equal(tabAfter.label, 'bravo', 'alpha 退出可标签词后标签应为 bravo');
});

// T-134 round-2 回归 2：gate 关闭期间先 refine 改既有大簇成员（同 token 集、正文版本变化），再追加到另一子分量；
// 拆分缓存必须检测成员正文版本变化并重建对应主题，不得复用旧 body。
test('T-134 超大主题簇正文失效：gate 关闭期 refine 后追加另一子分量，主题 body 与全量一致', () => {
  const T0 = Date.parse('2026-12-26T04:41:00.000Z');
  let seq = 0;
  const mk = (body, over = {}) => {
    seq += 1;
    const ts = new Date(T0 - (500 - seq) * 60000).toISOString();
    return {
      seq, id: `sb-${seq}`, turn_id: 't134-stale', type: 'judgment', ts, recorded_at: ts, body,
      body_hash: `sha256:${'9'.repeat(60)}${String(seq).padStart(4, '0')}`, refs: [], tags: ['stance:adopt'],
      fidelity: 'original', source: { kind: 'her', person_id: null }, audience: { kind: 'public', id: null },
      inferred: false, taint: null, taint_refs: [], evidence_refs: [], counterevidence_refs: [],
      prev_hash: null, self_hash: `sha256:${String(seq).padStart(64, '8')}`, ...over,
    };
  };
  const events = [];
  for (let i = 0; i < 5; i += 1) events.push(mk('like alpha bravo charlie delta'));
  const groupA = events.slice();
  for (let i = 0; i < 5; i += 1) events.push(mk('like echo foxtrot golf hotel'));
  for (let i = 0; i < 12; i += 1) events.push(mk(`like u${i}`));
  const ix = createGrowthIndex(events.slice());
  const assertEqual = (label) => {
    const stThemes = integrationStateThemes(ix);
    const fullThemes = integrationThemes(ix.events, { effs: ix.effList });
    assert.deepEqual(stThemes, fullThemes, `${label}：themes 与全量一致`);
    const stCands = integrationCandidates(ix.events, { effs: ix.effList, themes: stThemes });
    const fullCands = integrationCandidates(ix.events, { effs: ix.effList, themes: fullThemes });
    assert.deepEqual(stCands, fullCands, `${label}：candidates 与全量一致`);
    const s = integrationSettingsOf(undefined);
    assert.deepEqual(renderIntegration(stCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), renderIntegration(fullCands, undefined, { maxChars: s.maxChars, maxItems: s.maxItems }), `${label}：render 与全量一致`);
  };
  assertEqual('冷建（两个子分量）');
  const oldBody = 'like alpha bravo charlie delta';
  const newBody = 'like alpha bravo charlie delta!';
  const before = integrationStateThemes(ix);
  const tabA = before.find((t) => t.judgments.some((j) => j.id === groupA[0].id));
  assert.ok(tabA && tabA.judgments.some((j) => j.text === oldBody), '初始主题含旧正文');
  // 同 token 集 refine：正文只在末尾多一个 '!'（tokens/segWords 不变）→ 不会 needsRebuild，但 comp.fullDirty=true、_contentRev+1。
  const refine = mk(newBody, { type: 'revise', tags: ['refined'], refs: [groupA[0].id] });
  events.push(refine); ix.absorb(refine);
  // 模拟 gate 关闭：此时不调用 integrationStateThemes；再追加到另一子分量（echo 团）。
  const add = mk('like echo foxtrot golf hotel newone');
  events.push(add); ix.absorb(add);
  assertEqual('refine 后追加另一子分量');
  const after = integrationStateThemes(ix);
  const tabA2 = after.find((t) => t.judgments.some((j) => j.id === groupA[0].id));
  assert.ok(tabA2, 'alpha 子分量仍在');
  assert.equal(tabA2.judgments.some((j) => j.id === groupA[0].id && j.text === newBody), true, '主题使用 refine 后新正文');
  assert.equal(tabA2.judgments.filter((j) => j.text === oldBody).length, 4, '只有被 refine 的那条换成新正文，其余 4 条仍是旧正文');
  assert.equal(tabA2.judgments.some((j) => j.id === groupA[0].id && j.text === oldBody), false, '被 refine 成员不得残留 stale 旧正文');
});
