// wire/cont-oracle · 旧侧 runner 协议、真 continuity 编排、buildEvaluations/evaluateContinuity 可选回填（合成数据 + 临时目录）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planLegacyImport, parseLegacyLedger, legacyVisibleToOwner } from '../../src/ledgerimport.js';
import { buildEvaluations, evaluateContinuity, buildMigratedEvents, materializeLedger } from '../../tools/offline/migrateeval.js';
import { pairedContinuity } from '../../tools/offline/pairedci.js';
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

// core-275：旧 searchEvents 坏返回/抛错的合成冻结旧库。throws 模式把账本正文与查询原文拼进错误消息，验证 runner 不外泄。
const badFixture = (mode) => {
  const bodies = {
    'null': '  return null;',
    'undefined': '  return undefined;',
    'missing-rows': '  return { ok: true };',
    'rows-string': "  return { rows: 'ev_u1' };",
    'rows-null': '  return { rows: null };',
    'rows-getter-throws': "  return { get rows() { throw new Error('内部错误：' + events[0].text + ' / ' + query); } };",
    'throws': "  throw new Error('冻结旧库内部错误：' + events[0].text + ' / ' + query);",
    'empty': '  return { rows: [] };',
  };
  return `export function searchEvents(events, query, o = {}) {\n${bodies[mode]}\n}\n`;
};

test('oracle-runner-old 协议异常 fail-closed：null/undefined/缺 rows/rows 非数组/抛错 → exit 1 old-search-failed、不写结果不泄漏正文；合法 {rows:[]} → exit 0 零命中', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-badsearch-runner-'));
  try {
    const ledger = join(dir, 'legacy.jsonl');
    writeFileSync(ledger, rawOf(LEGACY.slice(0, 3)), 'utf8');
    const queries = join(dir, 'queries.json');
    writeFileSync(queries, JSON.stringify([{ qid: 'ev_u1', query: '春天的小河' }]), 'utf8');
    const run = (mode) => {
      const fixture = join(dir, `old-recall-${mode}.mjs`);
      writeFileSync(fixture, badFixture(mode), 'utf8');
      const out = join(dir, `out-${mode}.json`);
      const r = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', out, '--old-recall', fixture], { encoding: 'utf8', env: cleanEnv() });
      return { r, out };
    };
    for (const mode of ['null', 'undefined', 'missing-rows', 'rows-string', 'rows-null', 'rows-getter-throws', 'throws']) {
      const { r, out } = run(mode);
      assert.equal(r.status, 1, `${mode}: status=${r.status} stderr=${r.stderr}`);
      assert.match(r.stderr, /old-search-failed/, mode);
      assert.equal(r.stdout, '', mode);
      assert.equal(existsSync(out), false, `${mode} 不写结果文件（不会被当零命中结果消费）`);
      for (const secret of ['春天的小河慢慢流过了石桥旁的柳树', '春天的小河']) {
        assert.equal(`${r.stderr}${r.stdout}`.includes(secret), false, `${mode} 不泄漏账本正文/查询原文`);
      }
    }
    // 合法空 rows：零命中、exit 0、每条 found:false refs:[]
    const { r: rok, out: outOk } = run('empty');
    assert.equal(rok.status, 0, rok.stderr);
    assert.equal(rok.stdout, '');
    const got = readJson(outOk);
    assert.equal(got.side, 'old');
    assert.deepEqual(got.results, [{ qid: 'ev_u1', found: false, refs: [] }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// core-282：rows 是 getter，每次读计数。正常查询：首次返回合法数组、再次返回 null；异常查询：首次返回「元素 id 读取即抛错（消息拼了正文/查询）」的数组、再次返回 null。
// 只读一次 → 正常查询照常命中；异常查询在消费阶段抛错 → 仍 exit 1 + old-search-failed、不写结果、不泄漏。若被读两次，两次都会拿到 null 走到 rows.map 抛 TypeError（无安全码）。
const GETTER_FIXTURE = [
  'export function searchEvents(events, query, o = {}) {',
  '  let reads = 0;',
  '  return {',
  '    get rows() {',
  '      reads += 1;',
  "      if (query === '正常命中的查询') return reads === 1 ? [{ id: 'ev_u1' }, { id: 'ev_u2' }] : null;",
  "      if (reads === 1) return [{ get id() { throw new Error('内部错误：' + events[0].text + ' / ' + query); } }];",
  '      return null;',
  '    },',
  '  };',
  '}',
].join('\n');

test('oracle-runner-old rows getter 只读一次（core-282）：首次数组、二次 null → 正常路径 exit 0 结果正确；消费抛错 → 仍 exit 1 old-search-failed、不写结果、不泄漏', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-getter-runner-'));
  try {
    const ledger = join(dir, 'legacy.jsonl');
    writeFileSync(ledger, rawOf(LEGACY.slice(0, 3)), 'utf8');
    const fixture = join(dir, 'old-recall-getter.mjs');
    writeFileSync(fixture, GETTER_FIXTURE, 'utf8');
    const run = (qid, query, tag) => {
      const qf = join(dir, `queries-${tag}.json`);
      writeFileSync(qf, JSON.stringify([{ qid, query }]), 'utf8');
      const out = join(dir, `out-${tag}.json`);
      const r = spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', qf, '--out', out, '--old-recall', fixture], { encoding: 'utf8', env: cleanEnv() });
      return { r, out };
    };
    // 正常路径：只读一次 → 拿到首次的合法数组，照常命中 ev_u1/ev_u2
    const ok = run('ev_u1', '正常命中的查询', 'ok');
    assert.equal(ok.r.status, 0, ok.r.stderr);
    assert.equal(ok.r.stdout, '');
    assert.deepEqual(readJson(ok.out).results, [{ qid: 'ev_u1', found: true, refs: ['ev_u1', 'ev_u2'] }]);
    // 异常路径：首次数组（元素 id 读取抛错、消息夹带正文/查询）、二次 null → 只读一次并校验同一局部数组 → 消费抛错 → exit 1 + 安全码、不写结果、不泄漏
    const bad = run('ev_u1', '春天的小河', 'bad');
    assert.equal(bad.r.status, 1, `status=${bad.r.status} stderr=${bad.r.stderr}`);
    assert.match(bad.r.stderr, /old-search-failed/);
    assert.equal(bad.r.stdout, '');
    assert.equal(existsSync(bad.out), false, '不写结果文件');
    for (const secret of ['春天的小河慢慢流过了石桥旁的柳树', '春天的小河', '内部错误']) {
      assert.equal(`${bad.r.stderr}${bad.r.stdout}`.includes(secret), false, `不泄漏：${secret}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('runContinuityOracle + 执行器装配：旧 searchEvents 坏返回/抛错 → ok:false why old-runner-failed（detail 带 old-search-failed、不含正文）→ continuity unavailable、gate continuity 不通过', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-badsearch-oracle-'));
  try {
    const rawText = rawOf(LEGACY);
    const bare = planLegacyImport({ rawText, waiveLines: [] });
    assert.equal(bare.ok, true);
    for (const mode of ['null', 'missing-rows', 'rows-string', 'throws']) {
      const fixture = join(dir, `old-recall-${mode}.mjs`);
      writeFileSync(fixture, badFixture(mode), 'utf8');
      const co = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: fixture, samples: 150 });
      assert.equal(co.ok, false, mode);
      assert.equal(co.why, 'old-runner-failed', mode);
      assert.match(String(co.detail), /old-search-failed/, mode);
      assert.equal(String(co.detail).includes('春天的小河'), false, `${mode} detail 不含查询原文/正文`);
      // 复刻执行器 runLedger：co.ok=false → continuityInput 如实 unavailable；buildEvaluations 透传；gate continuity 不通过
      const evals = buildEvaluations({ events: bare.migratedEvents, sourceEvents: bare.events.filter((e) => e.id), samples: 150, continuity: { pairedDiffs: [], unavailable: true, reason: co.why } });
      assert.equal(evals.continuity.unavailable, true, mode);
      assert.equal(evals.continuity.reason, 'old-runner-failed', mode);
      assert.deepEqual(evals.continuity.pairedDiffs, [], mode);
      const p = planLegacyImport({ rawText, waiveLines: [], evaluations: evals });
      assert.equal(p.gate.categories.continuity, false, mode);
      assert.equal(p.gate.pass, false, mode);
      assert.equal(p.gate.failedCategories.includes('continuity'), true, mode);
    }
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

// wire/oracle-scope · 旧侧读域对齐：合成 legacy 事件（owner 默认、guest 私聊、guest 群公开、guest 缺 visibility 的 heard）。
const SCOPE_LEGACY = [
  { id: 'ev_own_pub', v: 1, ts: '2026-11-02T01:00:00.000Z', type: 'utterance', source: 'system', text: '周末去山里看云海和日出吧', refs: [] },
  { id: 'ev_guest_private', v: 1, ts: '2026-11-02T02:00:00.000Z', type: 'heard', origin: 'guest', person: 'guest-1', visibility: 'private', text: '这是别人私聊里说的小秘密花园', refs: [] },
  { id: 'ev_guest_group', v: 1, ts: '2026-11-02T03:00:00.000Z', type: 'heard', origin: 'guest', person: 'guest-1', visibility: 'public', text: '群里大家都在聊夏天的西瓜和冰棍', refs: [] },
  { id: 'ev_guest_default_private', v: 1, ts: '2026-11-02T04:00:00.000Z', type: 'heard', origin: 'guest', person: 'guest-2', text: '那句没有明说公开范围的悄悄话', refs: [] },
];

test('legacyVisibleToOwner：按 convertLegacyEvent/audienceOf 映射判 owner 读域，不按 origin 猜；迁移不了的旧事件不算可读', () => {
  const ev = (o) => ({ id: 'ev_x', v: 1, ts: '2026-11-02T01:00:00.000Z', refs: [], ...o });
  // 保留：缺 visibility 默认 owner、显式 public、guest 群里的公开 heard（origin=guest 不误伤）、world heard（映射为 owner）
  assert.equal(legacyVisibleToOwner(ev({ type: 'utterance', source: 'system', text: '默认没有 visibility 按 owner' })), true);
  assert.equal(legacyVisibleToOwner(ev({ type: 'utterance', origin: 'guest', visibility: 'public', text: '显式公开' })), true);
  assert.equal(legacyVisibleToOwner(ev({ type: 'heard', origin: 'guest', person: 'guest-1', visibility: 'public', text: '群聊公开听到的话' })), true);
  assert.equal(legacyVisibleToOwner(ev({ type: 'heard', origin: 'world', text: 'world 听到的映射为 owner 读域' })), true);
  assert.equal(legacyVisibleToOwner(ev({ type: 'utterance', visibility: 'private', text: 'owner 自己的私有事件' })), true);
  // 排除：guest 私聊/他人私有（显式 private 或缺 visibility 的 heard）
  assert.equal(legacyVisibleToOwner(ev({ type: 'heard', origin: 'guest', person: 'guest-1', visibility: 'private', text: '他人私聊听到的话' })), false);
  assert.equal(legacyVisibleToOwner(ev({ type: 'heard', origin: 'guest', person: 'guest-1', text: '缺 visibility 的 heard 按 person 收窄' })), false);
  assert.equal(legacyVisibleToOwner(ev({ type: 'utterance', origin: 'guest', person: 'guest-1', visibility: 'private', text: '显式 private 的他人事件' })), false);
  // 迁移失败（未知类型/缺 id/非对象）不在迁移后读域
  assert.equal(legacyVisibleToOwner(ev({ type: 'no-such-type', text: '迁移不了的旧类型' })), false);
  assert.equal(legacyVisibleToOwner({ type: 'utterance', text: '没有 id' }), false);
  assert.equal(legacyVisibleToOwner(null), false);
  assert.equal(legacyVisibleToOwner({}), false);
});

test('oracle-runner-old --read-scope owner：调旧 searchEvents 前滤掉 guest 私聊、保留 public/owner；缺省 legacy-all 保持原样、坏值 fail-closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-scope-runner-'));
  try {
    const fixture = join(dir, 'old-recall.mjs');
    writeFileSync(fixture, FIXTURE, 'utf8');
    const ledger = join(dir, 'legacy.jsonl');
    writeFileSync(ledger, rawOf(SCOPE_LEGACY), 'utf8');
    const queries = join(dir, 'queries.json');
    writeFileSync(queries, JSON.stringify([
      { qid: 'ev_own_pub', query: '云海和日出' }, { qid: 'ev_guest_private', query: '小秘密花园' },
      { qid: 'ev_guest_group', query: '夏天的西瓜' }, { qid: 'ev_guest_default_private', query: '悄悄话' },
    ]), 'utf8');
    const run = (out, extra, env = cleanEnv()) => spawnSync(NODE, [oldRunner, '--events', ledger, '--queries', queries, '--out', join(dir, out), '--old-recall', fixture, ...extra], { encoding: 'utf8', env });
    // owner：只留 owner（无 visibility）+ public 两条；guest 私聊与缺 visibility 的 guest heard 都不再交给旧 searchEvents
    const rOwner = run('owner-out.json', ['--read-scope', 'owner']);
    assert.equal(rOwner.status, 0, rOwner.stderr);
    const owner = readJson(join(dir, 'owner-out.json'));
    assert.equal(owner.readScope, 'owner'); assert.equal(owner.eventsIn, 4); assert.equal(owner.eventsKept, 2);
    assert.deepEqual(owner.results, [
      { qid: 'ev_own_pub', found: true, refs: ['ev_own_pub'] },
      { qid: 'ev_guest_private', found: false, refs: [] },
      { qid: 'ev_guest_group', found: true, refs: ['ev_guest_group'] },
      { qid: 'ev_guest_default_private', found: false, refs: [] },
    ]);
    // 缺省 legacy-all：原 raw 重放行为不变（包括 guest 私聊）
    const rRaw = run('raw-out.json', []);
    assert.equal(rRaw.status, 0, rRaw.stderr);
    const raw = readJson(join(dir, 'raw-out.json'));
    assert.equal(raw.readScope, 'legacy-all'); assert.equal(raw.eventsIn, 4); assert.equal(raw.eventsKept, 4);
    assert.deepEqual(raw.results.map((x) => x.found), [true, true, true, true]);
    assert.deepEqual(raw.results[1].refs, ['ev_guest_private']);
    // 坏读域：fail-closed，不写结果
    const rBad = run('bad-out.json', ['--read-scope', 'everyone']);
    assert.equal(rBad.status, 2); assert.match(rBad.stderr, /bad-read-scope/);
    assert.equal(existsSync(join(dir, 'bad-out.json')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('runContinuityOracle 默认以 --read-scope owner 调旧侧：guest 私聊的假旧命中消失（b=0）；legacy-all 对照仍 b>0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cont-scope-e2e-'));
  try {
    const fixture = join(dir, 'old-recall.mjs');
    writeFileSync(fixture, FIXTURE, 'utf8');
    const rawText = rawOf(SCOPE_LEGACY);
    const bare = planLegacyImport({ rawText, waiveLines: [] });
    assert.equal(bare.ok, true, JSON.stringify(bare.why ?? bare.problems));
    assert.equal(bare.migratedEvents.length, SCOPE_LEGACY.length);
    // 迁移映射核对：guest 私聊 → person:<guest>，guest 群公开 → public
    const aud = Object.fromEntries(bare.migratedEvents.map((e) => [e.id, e.audience.kind]));
    assert.deepEqual(aud, { ev_own_pub: 'owner', ev_guest_private: 'person', ev_guest_group: 'public', ev_guest_default_private: 'person' });
    // 默认 owner 读域：旧侧看不到他人私聊；新侧 ACL 同样滤掉 → 两边都未命中，不再算 b
    const owner = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: fixture, samples: 150 });
    assert.equal(owner.ok, true, JSON.stringify(owner));
    assert.equal(owner.meta.oldReadScope, 'owner');
    assert.equal(owner.meta.oldEventsIn, 4); assert.equal(owner.meta.oldEventsKept, 2);
    const byOwner = Object.fromEntries(owner.continuity.pairedDiffs.map((d) => [d.category, d]));
    assert.equal(byOwner.all.oldHits, 2); assert.equal(byOwner.all.newHits, 2);
    assert.equal(byOwner.all.b, 0); assert.equal(byOwner.all.c, 0); assert.equal(byOwner.all.n, 4);
    // 对照 legacy-all（未对齐旧口径）：旧侧把 guest 私聊也命中 → b=2 假差异
    const raw = runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: fixture, samples: 150, readScope: 'legacy-all' });
    assert.equal(raw.ok, true, JSON.stringify(raw));
    assert.equal(raw.meta.oldReadScope, 'legacy-all'); assert.equal(raw.meta.oldEventsKept, 4);
    const byRaw = Object.fromEntries(raw.continuity.pairedDiffs.map((d) => [d.category, d]));
    assert.equal(byRaw.all.oldHits, 4); assert.equal(byRaw.all.newHits, 2); assert.equal(byRaw.all.b, 2); assert.equal(byRaw.all.c, 0);
    // 坏值：编排层 fail-closed
    assert.deepEqual(runContinuityOracle({ rawText, migratedEvents: bare.migratedEvents, oldRecallPath: fixture, readScope: 'everyone' }), { ok: false, why: 'bad-read-scope' });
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
