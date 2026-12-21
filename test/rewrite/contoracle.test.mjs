// wire/cont-oracle · 旧侧 runner 协议、真 continuity 编排、buildEvaluations/evaluateContinuity 可选回填（合成数据 + 临时目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planLegacyImport, parseLegacyLedger } from '../../src/ledgerimport.js';
import { buildEvaluations, evaluateContinuity, buildMigratedEvents, materializeLedger } from '../../src/migrateeval.js';
import { pairedContinuity } from '../../src/pairedci.js';
import { evaluateMigrationGate } from '../../src/migrationgate.js';
import { runContinuityOracle, resolveOldRecallFile } from '../../tools/migrate-calibrate-owner231.mjs';

const oldRunner = fileURLToPath(new URL('../../tools/oracle-runner-old.mjs', import.meta.url));
const NODE = process.execPath;
const cleanEnv = () => { const e = { ...process.env }; delete e.DSH_OLD_RECALL_PATH; delete e.MIG_OLD_RECALL; return e; };
const readJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const LEGACY = [
  { id: 'ev_u1', v: 1, ts: '2026-11-01T01:00:00.000Z', type: 'utterance', source: 'system', text: '春天的小河慢慢流过了石桥旁的柳树', refs: [] },
  { id: 'ev_u2', v: 1, ts: '2026-11-01T02:00:00.000Z', type: 'utterance', source: 'system', text: '夜里的灯塔照着远方归来的木船', refs: [] },
  { id: 'ev_u3', v: 1, ts: '2026-11-01T03:00:00.000Z', type: 'utterance', source: 'system', text: '秋天的银杏叶铺满了长长的石板路', refs: [] },
  { id: 'ev_h1', v: 1, ts: '2026-11-01T04:00:00.000Z', type: 'heard', origin: 'owner', text: '他说明天清早要去后山采蘑菇和竹笋', refs: [] },
  { id: 'ev_h2', v: 1, ts: '2026-11-01T05:00:00.000Z', type: 'heard', origin: 'owner', text: '窗外忽然传来一阵很轻的风铃声', refs: [] },
  { id: 'ev_h3', v: 1, ts: '2026-11-01T06:00:00.000Z', type: 'heard', origin: 'world', text: '院子里的旧木头门吱呀响了一声', refs: [] },
];
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';
// 扮演冻结旧 lib/recall.js：只导出 searchEvents；断言 runner 确实以旧 literal 口径调用，且只读到带 id 的事件。
const FIXTURE = [
  "export function searchEvents(events, query, o = {}) {",
  "  if (o.mode !== 'literal' || o.weigh !== true || o.limit !== 5 || !Array.isArray(o.solidIds) || o.solidIds.length !== 0 || !Number.isFinite(o.now)) throw new Error('bad-options');",
  "  if (events.some((e) => !e.id)) throw new Error('bad-events-not-filtered');",
  "  const rows = events.filter((e) => typeof e.text === 'string' && e.text.includes(query)).map((e) => ({ id: e.id, type: e.type, text: e.text }));",
  "  return { rows: rows.slice(0, o.limit) };",
  "}",
].join('\n');

test('oracle-runner-old：--old-recall/环境变量均可，输出 {pid, results:[{qid,found,refs}]} 分进程；缺冻结库 fail-closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-runner-'));
  try {
    const fixture = join(dir, 'old-recall.mjs');
    writeFileSync(fixture, FIXTURE, 'utf8');
    // 账本含：正常行、无 id 行（旧 store.readEvents 会跳过）、坏 JSON 行（跳过）
    const ledger = join(dir, 'legacy.jsonl');
    writeFileSync(ledger, rawOf(LEGACY.slice(0, 3)) + '{"ts":"2026-11-01T00:00:00.000Z","type":"meta","text":"dropped: 没有 id 的旧行"}\nnot-json\n', 'utf8');
    const queries = join(dir, 'queries.json');
    writeFileSync(queries, JSON.stringify([
      { qid: 'ev_u1', query: '春天的小河', critical: true }, { qid: 'ev_u2', query: '完全不存在的查询', critical: false }, { qid: 'ev_u3', query: '秋天的银杏叶', critical: true },
    ]), 'utf8');
    const out = join(dir, 'old-out.json');
    const r = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', out, '--old-recall', fixture], { encoding: 'utf8', env: cleanEnv() });
    assert.equal(r.status, 0, r.stderr);
    const got = readJson(out);
    assert.equal(got.side, 'old'); assert.equal(Number.isInteger(got.pid), true); assert.notEqual(got.pid, process.pid);
    assert.deepEqual(got.results, [
      { qid: 'ev_u1', found: true, refs: ['ev_u1'] },
      { qid: 'ev_u2', found: false, refs: [] },
      { qid: 'ev_u3', found: true, refs: ['ev_u3'] },
    ]);
    // 环境变量指定冻结库（不带 --old-recall）
    const out2 = join(dir, 'old-out2.json');
    const r2 = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', out2], { encoding: 'utf8', env: { ...cleanEnv(), DSH_OLD_RECALL_PATH: fixture } });
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(readJson(out2).results, got.results);
    // 指向目录（lib 的上一级）也认
    const libDir = join(dir, 'frozen', 'lib'); mkdirSync(libDir, { recursive: true });
    writeFileSync(join(libDir, 'recall.js'), FIXTURE, 'utf8');
    const out3 = join(dir, 'old-out3.json');
    const r3 = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', out3, '--old-recall', join(dir, 'frozen')], { encoding: 'utf8', env: cleanEnv() });
    assert.equal(r3.status, 0, r3.stderr);
    assert.equal(readJson(out3).results.length, 3);
    // 缺冻结库：fail-closed、exit 2、不写结果
    const missing = join(dir, 'missing-out.json');
    const rm = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', missing, '--old-recall', join(dir, 'no-such-recall.js')], { encoding: 'utf8', env: cleanEnv() });
    assert.equal(rm.status, 2); assert.match(rm.stderr, /old-recall-not-found/);
    assert.equal(existsSync(missing), false); // 没写出结果文件
    // 缺 searchEvents 导出：exit 2
    const badMod = join(dir, 'bad-recall.mjs'); writeFileSync(badMod, 'export const nope = 1;\n', 'utf8');
    const rb = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', join(dir, 'bad-out.json'), '--old-recall', badMod], { encoding: 'utf8', env: cleanEnv() });
    assert.equal(rb.status, 2); assert.match(rb.stderr, /old-recall-bad-module/);
    assert.equal(resolveOldRecallFile(join(dir, 'frozen'), dir), join(dir, 'frozen', 'lib', 'recall.js'));
    assert.equal(resolveOldRecallFile(join(dir, 'none'), dir), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('runContinuityOracle → buildEvaluations({continuity})：真配对结果回填，新旧分进程；不传仍 unavailable；失败如实 unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-e2e-'));
  try {
    const fixture = join(dir, 'old-recall.mjs');
    writeFileSync(fixture, FIXTURE, 'utf8');
    const rawText = rawOf(LEGACY);
    const bare = planLegacyImport({ rawText, waiveLines: [] });
    assert.equal(bare.ok, true, JSON.stringify(bare.why ?? bare.problems));
    assert.equal(bare.migratedEvents.length, LEGACY.length);
    const res = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: fixture, samples: 150 });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(res.meta.separateProcesses, true);
    assert.notEqual(res.meta.oldPid, process.pid); assert.notEqual(res.meta.newPid, process.pid); assert.notEqual(res.meta.oldPid, res.meta.newPid);
    const cont = res.continuity;
    assert.equal(cont.unavailable, false);
    assert.equal(res.meta.queryCount, 6); assert.equal(cont.n, 6);
    assert.deepEqual(cont.pairedDiffs.map((d) => d.category), ['all', 'critical', 'non-critical']);
    const by = Object.fromEntries(cont.pairedDiffs.map((d) => [d.category, d]));
    assert.equal(by.all.oldHits, 6); assert.equal(by.all.newHits, 6); assert.equal(by.all.b, 0); assert.equal(by.all.c, 0);
    assert.equal(by.critical.n, 3); assert.equal(by['non-critical'].n, 3);
    assert.equal(by.all.lowerBound, 0);
    // 真结果传入 buildEvaluations：continuity 回填、unavailable false、gaps 不再写「旧 6.2 不可运行」
    const ev = buildEvaluations({ events: bare.migratedEvents, sourceEvents: bare.events.filter((e) => e.id), samples: 10, continuity: cont });
    assert.equal(ev.continuity.unavailable, false);
    assert.equal(ev.continuity.pairedDiffs.length, 3);
    assert.equal(ev.continuity.pairedDiffs[0].category, 'all');
    assert.equal(ev.gaps.some((g) => /continuity/.test(g)), false);
    assert.equal(ev.continuity.pairedDiffs[0].lowerBound >= -0.02, true);
    // 不传 continuity：保持旧 unavailable（既有测试同口径）
    const legacy = buildEvaluations({ events: bare.migratedEvents, sourceEvents: bare.events.filter((e) => e.id), samples: 10 });
    assert.deepEqual(legacy.continuity, { pairedDiffs: [], unavailable: true, reason: 'old-6.2-system-not-runnable-in-copy' });
    assert.ok(legacy.gaps.some((g) => /旧系统 6.2/.test(g)));
    // 冻结旧库找不到：runContinuityOracle 失败；执行器会把它记成 unavailable（此处直接验证 evaluateContinuity 保留原因）
    const miss = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: join(dir, 'nope.mjs') });
    assert.equal(miss.ok, false); assert.equal(miss.why, 'old-recall-not-found');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('evaluateContinuity(可选入参)：undefined 旧行为；真结果透传且 gate 真判；不可用/坏入参 fail-closed，永不抛', () => {
  const legacy = evaluateContinuity();
  assert.deepEqual(legacy.continuity, { pairedDiffs: [], unavailable: true, reason: 'old-6.2-system-not-runnable-in-copy' });
  assert.equal(legacy.gaps.length, 1);
  const bad = evaluateContinuity({});
  assert.equal(bad.continuity.unavailable, true); assert.equal(bad.continuity.reason, 'continuity-input-unusable'); assert.deepEqual(bad.continuity.pairedDiffs, []);
  const preserved = evaluateContinuity({ pairedDiffs: [], unavailable: true, reason: 'old-recall-not-found' });
  assert.equal(preserved.continuity.reason, 'old-recall-not-found'); assert.equal(preserved.continuity.unavailable, true);
  assert.match(preserved.gaps[0], /old-recall-not-found/);
  const nullRes = evaluateContinuity(null);
  assert.equal(nullRes.continuity.unavailable, true); assert.equal(nullRes.continuity.reason, 'continuity-input-unusable');
  // 真结果：100 题旧失新得 → lowerBound 1；gate continuity true（其余项由 gate 单独判）
  const queries = Array.from({ length: 100 }, (_, i) => ({ qid: 'q' + i, critical: i < 60 }));
  const oldResults = queries.map((q) => ({ qid: q.qid, found: false, refs: [] }));
  const newResults = queries.map((q) => ({ qid: q.qid, found: true, refs: [q.qid] }));
  const cont = pairedContinuity({ queries, oldResults, newResults });
  const filled = evaluateContinuity(cont);
  assert.equal(filled.continuity.unavailable, false);
  assert.equal(filled.continuity.pairedDiffs.length, 3);
  assert.deepEqual(filled.gaps, []);
  const gate = evaluateMigrationGate({ records: [], data: { sourceEvents: 0, migratedEvents: 0, hashMatches: 0, hashTotal: 0 }, access: { privacyViolations: 0, provenanceErrors: 0 },
    retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: filled.continuity });
  assert.equal(gate.categories.continuity, true); assert.equal(gate.pass, true);
  // 真结果不达标：gate continuity false（判据 −0.02 仍由 gate 执掌）
  const q71 = Array.from({ length: 71 }, (_, i) => ({ qid: 'r' + i, critical: true }));
  const contBad = pairedContinuity({ queries: q71, oldResults: q71.map((q, i) => ({ qid: q.qid, refs: i === 70 ? [] : [q.qid] })), newResults: q71.map((q, i) => ({ qid: q.qid, refs: i < 69 ? [q.qid] : [] })) });
  const badGate = evaluateMigrationGate({ records: [], data: { sourceEvents: 0, migratedEvents: 0, hashMatches: 0, hashTotal: 0 }, access: { privacyViolations: 0, provenanceErrors: 0 },
    retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: evaluateContinuity(contBad).continuity });
  assert.equal(badGate.categories.continuity, false);
  // 既有合成迁移 buildMigratedEvents/materializeLedger 路径也能挂 continuity 选项
  const built = buildMigratedEvents(LEGACY); const mat = materializeLedger(built.events);
  assert.equal(built.ok, true); assert.equal(mat.ok, true);
  const ev = buildEvaluations({ events: mat.events, sourceEvents: LEGACY, samples: 10, continuity: cont });
  assert.equal(ev.continuity.unavailable, false); assert.equal(ev.continuity.pairedDiffs.length, 3);
  assert.equal(ev.gaps.some((g) => /旧系统 6.2/.test(g)), false);
});
