// 7.9 · 迁移合成语料生成器覆盖矩阵测试：规模 0/1/10/1e3/1e5、6.2 次版本变体、缺字段、坏行、截断（行/正文）、重复 ID、乱序时间、多语言/Unicode、时区。
// 合成数据 + 临时目录副本；不改判据/阈值/题集（EVAL 只是把五类门槛的评测输入全给 true，数据类仍由真实 plan/apply 算）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateLegacyCorpus, MIGCORPUS_VERSION, MIGCORPUS_SCALES, MIGCORPUS_VARIANTS, LEGACY_62_MINORS, migrationCoverageCases, formatTsInZone, TZ_ZONES } from '../../tools/offline/migcorpus.js';
import { planLegacyImport, applyLegacyImport, convertLegacyEvent, parseLegacyLedger, LEDGER_CONVERTER_VERSION } from '../../src/ledgerimport.js';
import { legacyVariantSupport, compatibilityCheck } from '../../tools/offline/migcompat.js';
import { readEvents } from '../../src/snapshot.js';
import { openLedger } from '../../src/ledger.js';

const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const genCli = fileURLToPath(new URL('../../tools/gen-migcorpus.mjs', import.meta.url));
const matrixCli = fileURLToPath(new URL('../../tools/migcorpus-matrix.mjs', import.meta.url));
const OS = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-migcorpus-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const planOf = (corpus, extra = {}) => planLegacyImport({ rawText: corpus.rawText, evaluations: EVAL, ...extra });
function applyCorpus(t, corpus, extra = {}) {
  const base = tmp(t);
  const root = path.join(base, 'copy'); fs.mkdirSync(root);
  const src = path.join(root, 'legacy.jsonl'); fs.writeFileSync(src, corpus.rawText, 'utf8');
  const target = path.join(root, 'events.jsonl');
  const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL, ...extra });
  return { base, root, src, target, res };
}

test('生成器版本冻结 + 种子/参数确定性：版本常量、覆盖清单、golden digest、摘要公式含版本', () => {
  assert.equal(MIGCORPUS_VERSION, 'migcorpus-v1:2026-12-21');
  assert.deepEqual([...MIGCORPUS_SCALES], [0, 1, 10, 1000, 100000]);
  assert.deepEqual([...LEGACY_62_MINORS], ['6.2.0', '6.2.1', '6.2.3', '6.2.10']);
  for (const v of ['clean', 'missing-fields', 'bad-lines', 'truncated-line', 'truncated-text', 'duplicate-ids', 'out-of-order', 'multilingual', 'timezone']) assert.equal(MIGCORPUS_VARIANTS.includes(v), true, v);
  const a = generateLegacyCorpus({ seed: 1, scale: 10 });
  const b = generateLegacyCorpus({ seed: 1, scale: 10 });
  assert.equal(a.rawText, b.rawText);
  assert.equal(a.digest, b.digest);
  assert.equal(a.digest, 'sha256:a4e16017a5f1efa21080fc4d07bcdab30b1b8b5b1092d474bc7cb90d790fbc06');
  assert.equal(generateLegacyCorpus({ seed: 1, scale: 10, variant: 'multilingual' }).digest, 'sha256:298a00e7faabdcd46a3d8aac16acb67875197e8c5bdfdabf923d5a47082326a6');
  assert.equal(generateLegacyCorpus({ seed: 1, scale: 10, legacyVersion: '6.2.0' }).digest, 'sha256:fbb45b51a67c5c399a6136bc4b1e9b45b56d041056187534f202a48e363856bf');
  // 摘要公式：version 与 seed 都进哈希
  const recomputed = `sha256:${createHash('sha256').update(JSON.stringify({ version: MIGCORPUS_VERSION, seed: 1, scale: 10, legacyVersion: '6.2.1', variant: 'clean', rawText: a.rawText }), 'utf8').digest('hex')}`;
  assert.equal(recomputed, a.digest);
  // 种子真正驱动内容（不是只进摘要）
  const s2 = generateLegacyCorpus({ seed: 2, scale: 10 });
  assert.notEqual(s2.rawText, a.rawText);
  assert.notEqual(s2.digest, a.digest);
  // 非法参数 → 结构化失败不抛
  assert.equal(generateLegacyCorpus({ variant: 'nope' }).ok, false);
  assert.equal(generateLegacyCorpus({ legacyVersion: '6.1.0' }).ok, false);
  assert.equal(generateLegacyCorpus({ scale: -1 }).ok, false);
  // 覆盖清单：5 档规模 + 4 个次版本 + 8 个变体用例
  const cases = migrationCoverageCases();
  assert.equal(cases.length, 5 + 4 + 8);
  for (const scale of MIGCORPUS_SCALES) assert.equal(cases.some((c) => c.variant === 'clean' && c.scale === scale && c.legacyVersion === '6.2.1'), true, String(scale));
  for (const minor of LEGACY_62_MINORS) assert.equal(cases.some((c) => c.legacyVersion === minor), true, minor);
  for (const v of MIGCORPUS_VARIANTS) assert.equal(cases.some((c) => c.variant === v), true, v);
});

test('规模矩阵 0/1/10/1e3/1e5：事件数=非空行数=迁入数，0 拒绝 0 待人工，hash 全匹配；1e5 全量 plan + 抽样转换核对', () => {
  for (const scale of MIGCORPUS_SCALES) {
    const c = generateLegacyCorpus({ seed: 1, scale, variant: 'clean' });
    assert.equal(c.ok, undefined);
    assert.equal(c.events.length, scale, String(scale));
    assert.equal(c.meta.lines, scale, String(scale));
    const nonEmpty = c.rawText.split('\n').filter((l) => l.trim() !== '');
    assert.equal(nonEmpty.length, scale, String(scale));
    if (scale === 0) assert.equal(c.rawText, '');
    const p = planOf(c);
    assert.equal(p.ok, true, `scale=${scale}`);
    assert.equal(p.summary.migrated, scale, `scale=${scale}`);
    assert.equal(p.summary.rejected, 0, `scale=${scale}`);
    assert.equal(p.summary.pendingHuman, 0, `scale=${scale}`);
    assert.equal(p.summary.hashMatches, scale, `scale=${scale}`);
    assert.equal(p.gate.categories['data-integrity'], true, `scale=${scale}`);
    assert.equal(p.gate.pass, true, `scale=${scale}`);
    assert.equal(p.migratedEvents.length, scale, `scale=${scale}`);
    // 抽样/全量：原始行可重建，ts 单调不减（clean）
    const parsed = parseLegacyLedger(c.rawText);
    assert.equal(parsed.events.length, scale); assert.equal(parsed.badLines.length, 0);
    const probes = scale <= 1000 ? [...Array(scale).keys()] : [0, 1, 2, 999, 49999, 50000, 99997, 99998, 99999];
    let prevEpoch = -Infinity;
    for (const i of probes) {
      const raw = JSON.parse(nonEmpty[i]);
      assert.deepEqual(raw, c.events[i]);
      const conv = convertLegacyEvent(raw);
      assert.equal(conv.ok, true, `scale=${scale} i=${i}`);
      assert.equal(conv.event.body, c.events[i].text);
      assert.equal(Buffer.from(conv.event.body, 'utf8').equals(Buffer.from(c.events[i].text, 'utf8')), true);
      assert.deepEqual(conv.event, p.migratedEvents[i], `scale=${scale} i=${i}`);
      const epoch = Date.parse(raw.ts);
      assert.equal(epoch >= prevEpoch, true, `scale=${scale} i=${i} ts 单调`);
      prevEpoch = epoch;
    }
    if (scale === 100000) assert.equal(Buffer.byteLength(c.rawText, 'utf8') > 20_000_000, true, '1e5 语料 >20MB（十进制）');
  }
});

test('规模落盘（磁盘副本 apply）：0 条旧账也能原子切换成空新账、1/10/1e3 条逐条落盘并链校验通过', (t) => {
  for (const scale of [0, 1, 10, 1000]) {
    const c = generateLegacyCorpus({ seed: 3, scale, variant: 'clean' });
    const { src, target, res } = applyCorpus(t, c);
    assert.equal(res.ok, true, `scale=${scale} ${JSON.stringify(res)}`);
    assert.equal(res.written, scale, `scale=${scale}`);
    assert.equal(fs.existsSync(target), true, `scale=${scale}`);
    if (scale === 0) assert.equal(fs.statSync(target).size, 0);
    const events = readEvents(target);
    assert.equal(events.length, scale, `scale=${scale}`);
    const chain = openLedger({ file: target }).verifyChain();
    assert.equal(chain.ok, true, `scale=${scale} ${JSON.stringify(chain.problems)}`);
    assert.equal(chain.entries, scale, `scale=${scale}`);
    for (let i = 0; i < events.length; i += 1) { assert.equal(events[i].seq, i + 1); assert.equal(events[i].id, c.events[i].id); }
    assert.equal(fs.readFileSync(src, 'utf8'), c.rawText, '源账只读未动');
    const manifest = JSON.parse(fs.readFileSync(res.manifest, 'utf8'));
    assert.equal(manifest.converterVersion, LEDGER_CONVERTER_VERSION);
    assert.equal(manifest.summary.migrated, scale);
    assert.equal(manifest.records.filter((r) => r.sourceHash === r.targetHash).length, scale);
  }
});

test('6.2 次版本合成变体 6.2.0/6.2.1/6.2.3/6.2.10：兼容矩阵均 migrate，迁移 10/10 字节等价，profile 差异走对应路径', () => {
  for (const legacyVersion of LEGACY_62_MINORS) {
    assert.deepEqual(legacyVariantSupport(legacyVersion), { ok: true, support: 'supported' });
    assert.deepEqual(compatibilityCheck({ legacyVersion, newVersion: '1.0.0', osFamily: OS, osMajor: 11 }).action, 'migrate');
    const c = generateLegacyCorpus({ seed: 1, scale: 10, legacyVersion });
    const p = planOf(c);
    assert.equal(p.summary.migrated, 10, legacyVersion);
    assert.equal(p.summary.hashMatches, 10, legacyVersion);
    assert.equal(p.summary.pendingHuman, 0, legacyVersion);
    assert.equal(p.gate.pass, true, legacyVersion);
    assert.equal(p.summary.lossy.migratedWithLoss, 10, legacyVersion); // 每条旧事件都带 v:1（旧字段丢弃，lossy 记账）
    for (let i = 0; i < c.events.length; i += 1) {
      const old = c.events[i], ev = p.migratedEvents[i], rec = p.records[i];
      assert.equal(ev.body, old.text, legacyVersion);
      if (legacyVersion === '6.2.3') {
        assert.equal('visibility' in old, false);
        assert.equal(ev.audience.kind === 'owner' || ev.audience.kind === 'person', true, `6.2.3 缺 visibility 不得扩为 public：${JSON.stringify(ev.audience)}`);
        assert.equal(ev.audience.kind === 'public', false);
      } else {
        assert.equal('visibility' in old, true);
      }
      if (legacyVersion === '6.2.0') {
        assert.equal(old.day, '2026-11-02'); assert.equal(Number.isInteger(old.stage), true);
        assert.equal(rec.sourceMapping.lossy.includes('field:day'), true); assert.equal(rec.sourceMapping.lossy.includes('field:stage'), true);
      }
      if (legacyVersion === '6.2.10') {
        assert.equal('refs' in old, false); assert.equal('tags' in old, false);
        assert.equal(rec.sourceMapping.lossy.includes('field:flags'), true);
        assert.equal(ev.tags.includes('old-account'), true);
      }
      if (legacyVersion === '6.2.1') {
        assert.equal(rec.sourceMapping.lossy.includes('field:day'), false);
        assert.equal(rec.sourceMapping.lossy.includes('field:flags'), false);
      }
    }
  }
});

test('缺字段（可选 refs/tags/visibility 缺省）：仍可迁、缺 visibility 默认 owner 不扩 public；缺失必填走坏行/待人工', () => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'missing-fields' });
  for (let i = 1; i < c.events.length; i += 2) { assert.equal('refs' in c.events[i], false); assert.equal('tags' in c.events[i], false); assert.equal('visibility' in c.events[i], false); }
  const p = planOf(c);
  assert.equal(p.summary.migrated, 10); assert.equal(p.summary.pendingHuman, 0); assert.equal(p.summary.hashMatches, 10); assert.equal(p.gate.pass, true);
  for (let i = 1; i < c.events.length; i += 2) {
    const ev = p.migratedEvents[i];
    assert.deepEqual(ev.refs, []);
    assert.equal(ev.audience.kind === 'public', false);
    assert.equal(['owner', 'person'].includes(ev.audience.kind), true);
    assert.equal(ev.tags.includes('old-account'), true);
  }
  // 必填缺失：坏行 3 + 待人工 3（bad-body/bad-ts/unknown-type）→ 不静默迁移
  const bad = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'bad-lines' });
  const pb = planOf(bad);
  assert.deepEqual(bad.meta.badLines.map((b) => [b.line, b.why]), [[11, 'bad-json'], [12, 'bad-old'], [13, 'bad-id']]);
  assert.deepEqual(pb.badLines, bad.meta.badLines);
  assert.deepEqual(pb.rejected, bad.meta.badLines);
  assert.deepEqual(pb.parseErrors, bad.meta.badLines);
  assert.deepEqual(pb.pending.map((x) => [x.sourceId, x.line, x.why]), [['ev_pending_body', 14, 'bad-body'], ['ev_pending_ts', 15, 'bad-ts'], ['ev_pending_type', 16, 'unknown-type']]);
  assert.equal(pb.summary.migrated, 10); assert.equal(pb.summary.pendingHuman, 3);
  assert.equal(pb.gate.pass, false); assert.deepEqual(pb.gate.failedCategories, ['data-integrity']);
  for (const id of ['ev_pending_body', 'ev_pending_ts', 'ev_pending_type', 'line:11', 'line:12', 'line:13']) assert.equal(pb.summary.affectedIds.includes(id), true, id);
  assert.equal(pb.migratedEvents.length, 10);
  assert.equal(pb.migratedEvents.some((e) => typeof e.id === 'string' && e.id.startsWith('ev_pending')), false);
});

test('截断行（写到一半、无换行、切在 emoji 代理对里）：判 bad-json，gate 拦住不写；人工 waive 该行后可迁其余 10 条', (t) => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'truncated-line' });
  assert.equal(c.rawText.endsWith('\n'), false);
  const lines = c.rawText.split('\n');
  assert.equal(lines.length, 11);
  assert.throws(() => JSON.parse(lines[10]));
  const p = planOf(c);
  assert.deepEqual(p.badLines, [{ line: 11, why: 'bad-json' }]);
  assert.equal(p.summary.migrated, 10); assert.equal(p.summary.hashMatches, 10);
  assert.equal(p.gate.pass, false); assert.deepEqual(p.gate.failedCategories, ['data-integrity']);
  assert.equal(p.summary.affectedIds.includes('line:11'), true);
  assert.equal(p.parseErrors[0].why, 'bad-json');
  // 不豁免：apply 被 gate 拦下，目标不存在，源文件字节原样
  const blocked = applyCorpus(t, c);
  assert.deepEqual([blocked.res.ok, blocked.res.why], [false, 'gate-blocked']);
  assert.equal(fs.existsSync(blocked.target), false);
  assert.equal(fs.existsSync(`${blocked.target}.migration.json`), false);
  assert.equal(fs.readFileSync(blocked.src, 'utf8'), c.rawText);
  // 人工豁免截断行（waiveLines: [11]）→ 其余 10 条可迁，源账仍原样（不改原账）
  const waived = applyCorpus(t, c, { waiveLines: [11] });
  assert.equal(waived.res.ok, true, JSON.stringify(waived.res));
  assert.equal(waived.res.written, 10);
  assert.equal(waived.res.summary.waivedCount, 1);
  assert.equal(waived.res.summary.waived[0].line, 11);
  const events = readEvents(waived.target);
  assert.equal(events.length, 10);
  assert.equal(openLedger({ file: waived.target }).verifyChain().ok, true);
  assert.equal(fs.readFileSync(waived.src, 'utf8'), c.rawText);
});

test('截断正文（孤立代理项/替换符/半句）：不修补不归一化，字节原样迁移且 hash 全匹配、链校验通过', (t) => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'truncated-text' });
  const last = c.events[9].text, repl = c.events[8].text;
  assert.equal(last.codePointAt(last.length - 1), 0xD83D, '末条以孤立高代理项结尾（emoji 被截半）');
  assert.equal(repl.includes('\uFFFD'), true, '另一条带替换符 U+FFFD');
  assert.equal(c.events[0].text.length < generateLegacyCorpus({ seed: 1, scale: 10 }).events[0].text.length, true, '别的截断只截短正文');
  const p = planOf(c);
  assert.equal(p.summary.migrated, 10); assert.equal(p.summary.hashMatches, 10); assert.equal(p.summary.pendingHuman, 0); assert.equal(p.gate.pass, true);
  assert.equal(p.migratedEvents[9].body, last);
  assert.equal(p.migratedEvents[8].body, repl);
  for (let i = 0; i < 10; i += 1) { assert.equal(p.records[i].sourceHash, p.records[i].targetHash); assert.equal(p.migratedEvents[i].body, c.events[i].text); }
  const { target, res } = applyCorpus(t, c);
  assert.equal(res.ok, true, JSON.stringify(res));
  const events = readEvents(target);
  assert.equal(events.length, 10);
  for (let i = 0; i < 10; i += 1) {
    assert.equal(events[i].body, c.events[i].text, `i=${i}`);
    assert.equal(Buffer.from(events[i].body, 'utf8').equals(Buffer.from(c.events[i].text, 'utf8')), true, `i=${i} 字节等价`);
  }
  assert.equal(openLedger({ file: target }).verifyChain().ok, true);
});

test('重复 ID：只认第一条、后续行 duplicate-id 报出来（不静默迁入重复 id），gate 拦；人工 waive 后可迁', (t) => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'duplicate-ids' });
  assert.deepEqual(c.meta.duplicates, [{ line: 11, id: 'ev_000001' }, { line: 12, id: 'ev_000002' }, { line: 13, id: 'ev_000001' }]);
  const expectedBad = [{ line: 11, why: 'duplicate-id' }, { line: 12, why: 'duplicate-id' }, { line: 13, why: 'duplicate-id' }];
  const p = planOf(c);
  assert.deepEqual(p.badLines, expectedBad);
  assert.deepEqual(p.rejected, expectedBad);
  assert.deepEqual(p.parseErrors, expectedBad);
  assert.equal(p.summary.migrated, 10); assert.equal(p.summary.hashMatches, 10); assert.equal(p.summary.pendingHuman, 0);
  for (const line of [11, 12, 13]) assert.equal(p.summary.affectedIds.includes(`line:${line}`), true, String(line));
  assert.equal(p.gate.pass, false); assert.deepEqual(p.gate.failedCategories, ['data-integrity']);
  // 迁入的事件 id 严格唯一，且是首次出现的那 10 条
  assert.deepEqual(p.migratedEvents.map((e) => e.id), c.events.map((e) => e.id));
  assert.equal(new Set(p.migratedEvents.map((e) => e.id)).size, 10);
  assert.equal(p.migratedEvents.some((e) => e.body.includes('重复行')), false);
  // 不豁免：apply 被拦，目标不存在，源账原样
  const blocked = applyCorpus(t, c);
  assert.deepEqual([blocked.res.ok, blocked.res.why], [false, 'gate-blocked']);
  assert.equal(fs.existsSync(blocked.target), false);
  assert.equal(fs.readFileSync(blocked.src, 'utf8'), c.rawText);
  // 人工 waive 重复行 → 迁入 10 条唯一 id、链通过
  const waived = applyCorpus(t, c, { waiveLines: [11, 12, 13] });
  assert.equal(waived.res.ok, true, JSON.stringify(waived.res));
  assert.equal(waived.res.written, 10);
  const events = readEvents(waived.target);
  assert.equal(events.length, 10);
  assert.equal(new Set(events.map((e) => e.id)).size, 10);
  assert.equal(openLedger({ file: waived.target }).verifyChain().ok, true);
});

test('乱序时间：ts 按行严格递减也按到达行序迁移（不按时间重排、不丢不乱），seq=行序', (t) => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'out-of-order' });
  const epochs = c.events.map((e) => Date.parse(e.ts));
  for (let i = 1; i < epochs.length; i += 1) assert.equal(epochs[i] < epochs[i - 1], true, `i=${i} 应严格递减`);
  const p = planOf(c);
  assert.equal(p.gate.pass, true);
  assert.deepEqual(p.migratedEvents.map((e) => e.id), c.events.map((e) => e.id));
  for (let i = 0; i < c.events.length; i += 1) assert.equal(p.migratedEvents[i].ts, c.events[i].ts, `i=${i}`);
  const { target, res } = applyCorpus(t, c);
  assert.equal(res.ok, true, JSON.stringify(res));
  const events = readEvents(target);
  assert.equal(events.length, 10);
  for (let i = 0; i < events.length; i += 1) { assert.equal(events[i].seq, i + 1); assert.equal(events[i].id, c.events[i].id); assert.equal(events[i].ts, c.events[i].ts); }
  assert.equal(Date.parse(events[0].ts) > Date.parse(events[9].ts), true, '落盘后仍是到达行序（第一条时间最新）');
  assert.equal(openLedger({ file: target }).verifyChain().ok, true);
  const manifest = JSON.parse(fs.readFileSync(res.manifest, 'utf8'));
  assert.deepEqual(manifest.records.map((r) => r.sourceId), c.events.map((e) => e.id));
});

test('多语言/Unicode：9 类文字与特殊字符齐全；迁移与落盘后正文严格相等、字节等价、hash 全匹配', (t) => {
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'multilingual' });
  const all = c.events.map((e) => e.text).join('\n');
  for (const needle of ['湖边看了日落', 'The lantern', 'パン屋', '하늘이', 'تذكرت المفتاح', 'המפתח', 'बारिश', '👩‍👩‍👧‍👦📸', 'e\u0301 vs é', '𠀀𠀁', '\\反斜杠\n换行\t制表', '\u200b\u200d\uFEFF']) assert.equal(all.includes(needle), true, JSON.stringify(needle));
  const p = planOf(c);
  assert.equal(p.summary.migrated, 10); assert.equal(p.summary.hashMatches, 10); assert.equal(p.summary.pendingHuman, 0); assert.equal(p.gate.pass, true);
  for (let i = 0; i < 10; i += 1) {
    assert.equal(p.migratedEvents[i].body, c.events[i].text);
    assert.equal(Buffer.from(p.migratedEvents[i].body, 'utf8').equals(Buffer.from(c.events[i].text, 'utf8')), true, `i=${i}`);
  }
  const { target, res } = applyCorpus(t, c);
  assert.equal(res.ok, true, JSON.stringify(res));
  const events = readEvents(target);
  assert.equal(events.length, 10);
  for (let i = 0; i < 10; i += 1) {
    assert.equal(events[i].body, c.events[i].text, `i=${i}`);
    assert.equal(Buffer.from(events[i].body, 'utf8').equals(Buffer.from(c.events[i].text, 'utf8')), true, `i=${i} 落盘字节等价`);
  }
  const manifest = JSON.parse(fs.readFileSync(res.manifest, 'utf8'));
  assert.equal(manifest.records.every((r) => r.sourceHash === r.targetHash), true);
  assert.equal(openLedger({ file: target }).verifyChain().ok, true);
  assert.equal(p.migratedEvents.length, 10);
});

test('时区：Z/+08:00/-05:00/+05:30/…/+05:45 十种偏移；ts 原串保留、瞬时递增、Date.parse 往返同一毫秒；落盘不改写 ts', (t) => {
  assert.equal(TZ_ZONES.length, 10);
  for (const zone of TZ_ZONES) { const ms = Date.UTC(2026, 10, 2, 12, 0, 0, 123); assert.equal(Date.parse(formatTsInZone(ms, zone)), ms, zone); }
  const c = generateLegacyCorpus({ seed: 1, scale: 10, variant: 'timezone' });
  const zonesSeen = c.events.map((e) => { const m = /(Z|[+-]\d{2}:\d{2})$/.exec(e.ts); return m ? m[1] : null; });
  for (const zone of TZ_ZONES) assert.equal(zonesSeen.includes(zone), true, zone);
  assert.equal(zonesSeen.includes('Z'), true);
  assert.equal(zonesSeen.some((z) => z !== 'Z'), true);
  const epochs = c.events.map((e) => Date.parse(e.ts));
  for (let i = 0; i < epochs.length; i += 1) { assert.equal(Number.isFinite(epochs[i]), true); if (i > 0) assert.equal(epochs[i] > epochs[i - 1], true, `i=${i} 瞬时递增`); }
  const p = planOf(c);
  assert.equal(p.gate.pass, true); assert.equal(p.summary.migrated, 10); assert.equal(p.summary.hashMatches, 10);
  for (let i = 0; i < 10; i += 1) { assert.equal(p.migratedEvents[i].ts, c.events[i].ts, `i=${i}`); assert.equal(Date.parse(p.migratedEvents[i].ts), epochs[i]); }
  const { target, res } = applyCorpus(t, c);
  assert.equal(res.ok, true, JSON.stringify(res));
  const events = readEvents(target);
  for (let i = 0; i < 10; i += 1) { assert.equal(events[i].ts, c.events[i].ts, `i=${i} 落盘保留原偏移串`); assert.equal(Date.parse(events[i].ts), epochs[i]); }
  assert.equal(openLedger({ file: target }).verifyChain().ok, true);
});

test('CLI：gen-migcorpus 落合成语料（两次逐字节一致、摘要与库一致、坏参退出 2）；migcorpus-matrix 全清单跑真实 plan', (t) => {
  const dir = tmp(t);
  const out1 = path.join(dir, 'c1.jsonl'), out2 = path.join(dir, 'c2.jsonl');
  const args = ['--seed', '1', '--scale', '10', '--variant', 'multilingual', '--legacy-version', '6.2.1'];
  const r1 = spawnSync(process.execPath, [genCli, ...args, '--out', out1], { encoding: 'utf8' });
  const r2 = spawnSync(process.execPath, [genCli, ...args, '--out', out2], { encoding: 'utf8' });
  assert.equal(r1.status, 0, r1.stderr); assert.equal(r2.status, 0, r2.stderr);
  const s1 = JSON.parse(r1.stdout);
  assert.equal(s1.ok, true); assert.equal(s1.generatorVersion, MIGCORPUS_VERSION);
  assert.equal(s1.digest, generateLegacyCorpus({ seed: 1, scale: 10, variant: 'multilingual' }).digest);
  assert.equal(fs.readFileSync(out1, 'utf8'), fs.readFileSync(out2, 'utf8'));
  assert.equal(fs.readFileSync(out1, 'utf8'), generateLegacyCorpus({ seed: 1, scale: 10, variant: 'multilingual' }).rawText);
  assert.equal(spawnSync(process.execPath, [genCli, '--variant', 'nope'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [genCli, '--scale', 'x'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [genCli, '--bogus', '1'], { encoding: 'utf8' }).status, 2);
  // 矩阵 CLI
  const m = spawnSync(process.execPath, [matrixCli, '--seed', '1'], { encoding: 'utf8' });
  assert.equal(m.status, 0, m.stderr);
  const mj = JSON.parse(m.stdout);
  assert.equal(mj.ok, true); assert.equal(mj.generatorVersion, MIGCORPUS_VERSION);
  assert.equal(mj.cases, migrationCoverageCases().length);
  assert.equal(mj.rows.length, migrationCoverageCases().length);
  for (const row of mj.rows) {
    assert.equal(row.planOk, true, row.label);
    if (row.variant === 'clean' || row.variant === 'missing-fields' || row.variant === 'truncated-text' || row.variant === 'out-of-order' || row.variant === 'multilingual' || row.variant === 'timezone') {
      assert.equal(row.migrated, row.scale, row.label); assert.equal(row.hashMatches, row.scale, row.label); assert.equal(row.dataIntegrity, true, row.label);
    }
    if (row.variant === 'bad-lines') { assert.equal(row.migrated, 10); assert.equal(row.pendingHuman, 3); assert.equal(row.dataIntegrity, false); }
    if (row.variant === 'truncated-line') { assert.equal(row.migrated, 10); assert.equal(row.dataIntegrity, false); }
    if (row.variant === 'duplicate-ids') { assert.equal(row.migrated, 10); assert.equal(row.dataIntegrity, false); }
  }
  assert.equal(spawnSync(process.execPath, [matrixCli, '--bogus'], { encoding: 'utf8' }).status, 2);
});
