import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convertLegacyEvent, planLegacyImport } from '../../src/ledgerimport.js';
import { search } from '../../src/search.js';
import { buildRetrievalSet, evaluateAbstain, evaluateRetrieval, evaluateGeneration, buildEvaluations, absentQueriesFor, evaluateSelfRelation, DEFAULT_ABSTAIN_QUERIES } from '../../tools/offline/migrateeval.js';
const old = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-12-17T00:00:00.000Z', type: 'utterance', source: 'system', text: '正文', refs: [], ...over });
const conv = (over) => convertLegacyEvent(old(over)).event;
test('audienceOf：visibility 优先 + heard 缺省规则 + acl + 公开 heard 在 owner 读域可搜', () => {
  assert.deepEqual(conv({ type: 'heard', origin: 'guest', person: 'p1', visibility: 'public' }).audience, { kind: 'public', id: null });
  assert.deepEqual(conv({ type: 'heard', origin: 'owner', visibility: 'public' }).audience, { kind: 'public', id: null });
  assert.deepEqual(conv({ type: 'heard', origin: 'guest', person: 'p1', visibility: 'private' }).audience, { kind: 'person', id: 'p1' });
  assert.deepEqual(conv({ type: 'heard', origin: 'owner', visibility: 'private' }).audience, { kind: 'owner', id: null });
  assert.deepEqual(conv({ type: 'heard', origin: 'guest', person: 'p1' }).audience, { kind: 'person', id: 'p1' });
  assert.deepEqual(conv({ type: 'heard', origin: 'owner' }).audience, { kind: 'owner', id: null });
  assert.deepEqual(conv({ type: 'heard', origin: 'world' }).audience, { kind: 'owner', id: null });
  assert.deepEqual(conv({ type: 'utterance' }).audience, { kind: 'owner', id: null }); // M1：visibility 缺失 = 冻结 6.2 缺省 owner
  assert.deepEqual(conv({ type: 'utterance', visibility: 'public' }).audience, { kind: 'public', id: null });
  assert.deepEqual(conv({ type: 'utterance', visibility: 'private' }).audience, { kind: 'owner', id: null });
  const pub = conv({ type: 'heard', origin: 'guest', person: 'p1', visibility: 'public' });
  assert.deepEqual(pub.source, { kind: 'other', person_id: 'p1' }); assert.equal(pub.action, 'see'); // source/action 不变
  const raw = [old({ id: 'a', type: 'heard', origin: 'guest', person: 'p1', visibility: 'public' }),
    old({ id: 'b', type: 'heard', origin: 'guest', person: 'p1', visibility: 'private' }),
    old({ id: 'c', type: 'utterance', visibility: 'private' })].map((x) => JSON.stringify(x)).join('\n');
  assert.deepEqual(planLegacyImport({ rawText: raw }).records.map((r) => r.acl), [['public'], ['person:p1'], ['owner']]);
  const pubEv = conv({ id: 'pub', type: 'heard', origin: 'guest', person: 'p1', visibility: 'public', text: '群里公开说的消息大家都听见了' });
  const privEv = conv({ id: 'priv', type: 'heard', origin: 'guest', person: 'p1', visibility: 'private', text: '抽屉里锁着一把旧钥匙没有别人知道' });
  const r = search([pubEv, privEv], '群里公开说的消息', { limit: 5, readScopes: ['owner'] });
  assert.equal(r.results.length, 1); assert.equal(r.results[0].id, 'pub');
  const r2 = search([pubEv, privEv], '抽屉里锁着一把旧钥匙', { limit: 5, readScopes: ['owner'] });
  assert.equal(r2.results.length, 0); assert.equal(r2.abstained, true);
});
test('负查询：语料未出现字符生成 20 条完整码点查询；含 zz/-0 也不碰撞；自定义/回退', () => {
  const evs = [
    { seq: 1, id: 'z1', ts: '2026-12-17T00:00:00.000Z', type: 'think', tags: [], audience: { kind: 'public', id: null }, source: { kind: 'system', person_id: null }, body: '看看 zz-0 链接 https://example.invalid/zz-19 的副本' },
    { seq: 2, id: 'z2', ts: '2026-12-17T00:00:01.000Z', type: 'see', tags: [], audience: { kind: 'public', id: null }, source: { kind: 'system', person_id: null }, body: '群里有人提到 zz-3 和 zz-7 还有 -0 这些片段' },
  ];
  const auto = absentQueriesFor(evs);
  assert.equal(auto.queries.length, 20); assert.deepEqual(auto.gaps, []);
  assert.deepEqual(absentQueriesFor(evs), auto);
  const serial = evs.map((e) => JSON.stringify(e)).join('');
  for (const q of auto.queries) {
    const cps = Array.from(q);
    assert.ok(cps.length >= 2 && cps.length <= 4);
    assert.equal(q.length, cps.length); // 无代理对半残：码点完整
    assert.equal(cps.every((c) => c.codePointAt(0) >= 0xE000 && c.codePointAt(0) <= 0xF8FF && !serial.includes(c)), true);
    const probe = { seq: 1, id: '__probe__', ts: '2000-01-01T00:00:00.000Z', type: 'utterance', tags: [], audience: { kind: 'public', id: null }, source: { kind: 'her', person_id: null }, body: q };
    const pr = search([probe], q, { limit: 5, readScopes: ['owner'] });
    assert.equal(pr.results.length, 1); assert.equal(pr.results[0].id, '__probe__'); // 可查性：真实 search 能返回探针
    const cr = search(evs, q, { limit: 5, readScopes: ['owner'] });
    assert.equal(cr.results.length, 0); assert.equal(cr.abstained, true); // 不存在性：语料 0 命中且 abstained
  }
  assert.equal(new Set(auto.queries).size, 20);
  const ab = evaluateAbstain(evs);
  assert.equal(ab.abstainRate, 1); assert.equal(ab.errorRecallRate, 0); assert.equal(ab.total, 20); assert.equal(ab.abstained, 20);
  assert.equal(evaluateAbstain(evs, ['zz-0']).abstainRate, 0); // 旧默认会撞语料
  assert.equal(evaluateAbstain(evs, ['完全不存在的查询词']).abstainRate, 1); // 自定义生效
  const allPua = Array.from({ length: 6400 }, (_, i) => String.fromCodePoint(0xE000 + i)).join('');
  const fb = absentQueriesFor([{ body: allPua }]);
  assert.deepEqual(fb.queries, DEFAULT_ABSTAIN_QUERIES); assert.ok(fb.gaps.length >= 1);
});
test('absentQueriesFor：字符收集覆盖非 body 字段（tags/refs/audience/source）', () => {
  const hidden = '\uE000', inRef = '\uE001', inAud = '\uE002';
  const corpus = [{ seq: 1, id: 'h1', ts: '2026-12-17T00:00:00.000Z', type: 'see', tags: ['entity:丙丁' + hidden], refs: [inRef], audience: { kind: 'person', id: inAud }, source: { kind: 'other', person_id: hidden }, body: '甲乙丙丁戊己庚辛壬癸' }];
  const r = absentQueriesFor(corpus);
  const all = JSON.stringify(corpus[0]);
  assert.equal(r.queries.length, 20); assert.deepEqual(r.gaps, []);
  for (const q of r.queries) for (const c of q) assert.equal(all.includes(c), false);
  assert.equal(r.queries.some((q) => [...q].some((c) => [hidden, inRef, inAud].includes(c))), false);
});
test('检索集去重与命中：重复 body 只留首个 canonical；同 body 其他 id 也算 hit', () => {
  const mk = (seq, id, body, type = 'see') => ({ seq, id, ts: `2026-12-17T00:00:0${seq}.000Z`, type, tags: [], audience: { kind: 'public', id: null }, source: { kind: 'her', person_id: null }, body });
  const A = '重复正文的完整测试内容甲甲甲甲', B = '另起炉灶乙乙乙乙乙乙乙乙乙乙乙乙';
  const evs = [mk(1, 'a1', A), mk(2, 'dup', A, 'utterance'), mk(3, 'b1', B), mk(4, 'dup2', A, 'judgment')];
  const s = buildRetrievalSet(evs, { samples: 100 });
  assert.deepEqual(s.queries.map((q) => q.id), ['a1', 'b1']);
  assert.deepEqual(buildRetrievalSet(evs, { samples: 2 }).queries.map((q) => q.id), ['a1', 'b1']);
  // search 对同 body 去重后可能返回非 canonical 条目；gold 为重复 id 时靠同 body 判 hit
  const r = evaluateRetrieval(evs, { queries: [{ id: 'dup', query: '重复正文的完整测试内容', critical: false }] }, { limit: 5 });
  assert.equal(r.metrics.recallAt5, 1);
  assert.equal(r.metrics.provenanceAccuracy, 1);
  assert.equal(r.metrics.hitRule, 'gold-id-or-same-body');
  assert.equal(evaluateRetrieval(evs, s, { limit: 5 }).metrics.recallAt5, 1);
  // 不同 body 不算 hit
  assert.equal(evaluateRetrieval(evs, { queries: [{ id: 'b1', query: '重复正文的完整测试内容', critical: false }] }, { limit: 5 }).metrics.recallAt5, 0);
});
test('生成型指标：evaluateGeneration 计算/阈值/空输入；buildEvaluations 回填与未给', () => {
  const mk = (n, over = {}) => Array.from({ length: n }, (_, i) => (i === 0 ? over : {}));
  const g0 = evaluateGeneration(mk(100));
  assert.deepEqual([g0.typeConfusionRate, g0.evidenceFreeAssertionRate, g0.generationMeetsThreshold, g0.n], [0, 0, true, 100]);
  assert.deepEqual(g0.gaps, []);
  const g1 = evaluateGeneration(mk(50, { typeConfused: true }));
  assert.equal(g1.typeConfusionRate, 0.02); assert.equal(g1.generationMeetsThreshold, false); assert.equal(g1.n, 50);
  const g1e = evaluateGeneration(mk(100, { typeConfused: true }));
  assert.equal(g1e.typeConfusionRate, 0.01); assert.equal(g1e.generationMeetsThreshold, true); // 阈值 ≤0.01
  const g2 = evaluateGeneration(mk(2, { evidenceFree: true }));
  assert.equal(g2.evidenceFreeAssertionRate, 0.5); assert.equal(g2.generationMeetsThreshold, false);
  for (const bad of [null, undefined, {}, '', 0, []]) {
    const g = evaluateGeneration(bad);
    assert.equal(g.typeConfusionRate, null); assert.equal(g.evidenceFreeAssertionRate, null);
    assert.equal(g.generationMeetsThreshold, false); assert.equal(g.n, 0);
    assert.ok(g.gaps.includes('生成型指标未测：需要答案评测 judged 样本'));
  }
  const evs = [{ seq: 1, id: 'e1', ts: '2026-12-17T00:00:00.000Z', type: 'see', tags: [], audience: { kind: 'public', id: null }, source: { kind: 'her', person_id: null }, body: '一段足够长的测试正文内容用来检索' }];
  const noGen = buildEvaluations({ events: evs, sourceEvents: [], samples: 5 });
  assert.equal(noGen.retrieval.metrics.typeConfusionRate, null); assert.equal(noGen.retrieval.metrics.evidenceFreeAssertionRate, null);
  assert.equal(noGen.generation, null); assert.equal(noGen.retrieval.generation, null);
  assert.ok(noGen.gaps.some((g) => /未测：typeConfusionRate/.test(g)));
  const withGen = buildEvaluations({ events: evs, sourceEvents: [], samples: 5, generation: [{ typeConfused: false, evidenceFree: false }, {}] });
  assert.equal(withGen.retrieval.metrics.typeConfusionRate, 0); assert.equal(withGen.retrieval.metrics.evidenceFreeAssertionRate, 0);
  assert.equal(withGen.retrieval.generation.generationMeetsThreshold, true); assert.equal(withGen.generation.n, 2);
  assert.deepEqual(withGen.retrieval.verdict, noGen.retrieval.verdict); // 生成型不并入 retrieval 布尔
  assert.equal(withGen.gaps.some((g) => /未测：typeConfusionRate/.test(g)), false);
  const failGen = buildEvaluations({ events: evs, sourceEvents: [], samples: 5, generation: [{ typeConfused: true }, {}] });
  assert.equal(failGen.retrieval.metrics.typeConfusionRate, 0.5); assert.equal(failGen.generation.generationMeetsThreshold, false);
  assert.ok(failGen.gaps.some((g) => /未达：typeConfusionRate/.test(g)));
  const badGen = buildEvaluations({ events: evs, sourceEvents: [], samples: 5, generation: [] });
  assert.equal(badGen.retrieval.metrics.typeConfusionRate, null); assert.equal(badGen.generation.generationMeetsThreshold, false);
  assert.ok(badGen.gaps.some((g) => /生成型指标未测/.test(g)));
});
test('migrate-eval CLI --generation：copyRoot 守卫 exit 3、坏 JSON/坏文件 exit 2、回填且无正文', (t) => {
  const cli = fileURLToPath(new URL('../../tools/migrate-eval.mjs', import.meta.url));
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  const dir = mkdtempSync(join(tmpdir(), 'migrate-eval-gen-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const BODY = '这是一段足够长的旧账正文内容测试';
  const src = join(dir, 'events.legacy-copy.jsonl');
  writeFileSync(src, JSON.stringify(old({ id: 'ev_g1', text: BODY })) + '\n', 'utf8');
  const genFile = join(dir, 'judged.json'), out = join(dir, 'ev.json');
  writeFileSync(genFile, JSON.stringify([{ typeConfused: false, evidenceFree: false }, {}]));
  const ok = run(['--source', src, '--copy-root', dir, '--out', out, '--generation', genFile]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.includes(BODY), false);
  const saved = readFileSync(out, 'utf8');
  assert.equal(saved.includes(BODY), false);
  const j = JSON.parse(saved);
  assert.equal(j.generation.n, 2); assert.equal(j.generation.generationMeetsThreshold, true);
  assert.equal(j.retrieval.metrics.typeConfusionRate, 0); assert.equal(j.retrieval.generation.evidenceFreeAssertionRate, 0);
  const outside = join(tmpdir(), `judged-outside-219-${process.pid}.json`);
  writeFileSync(outside, '[]');
  try { assert.equal(run(['--source', src, '--copy-root', dir, '--out', join(dir, 'x.json'), '--generation', outside]).status, 3); }
  finally { rmSync(outside, { force: true }); }
  writeFileSync(genFile, '{bad json');
  assert.equal(run(['--source', src, '--copy-root', dir, '--out', join(dir, 'x.json'), '--generation', genFile]).status, 2);
  assert.equal(run(['--source', src, '--copy-root', dir, '--out', join(dir, 'x.json'), '--generation', join(dir, 'missing.json')]).status, 2);
  const out2 = join(dir, 'ev2.json');
  assert.equal(run(['--source', src, '--copy-root', dir, '--out', out2]).status, 0);
  assert.equal(JSON.parse(readFileSync(out2, 'utf8')).generation, null);
  assert.equal(run(['--source', src, '--copy-root', dir, '--generation']).status, 2); // 缺值
});
test('core-220 evaluateSelfRelation：heard→see 判定按 source.kind，不受 public audience 影响', () => {
  const src = [
    old({ id: 'h_pub', type: 'heard', origin: 'guest', person: 'p1', visibility: 'public', text: '公开听到的来客消息' }),
    old({ id: 'h_owner', type: 'heard', origin: 'owner', visibility: 'public', text: '公开模式的主人消息' }),
    old({ id: 'h_world', type: 'heard', origin: 'world', visibility: 'public', text: '公开听到的外面消息' }),
  ];
  const evs = src.map(conv);
  for (const e of evs) assert.deepEqual(e.audience, { kind: 'public', id: null });
  assert.deepEqual(evs[0].source, { kind: 'other', person_id: 'p1' });
  assert.deepEqual(evs[1].source, { kind: 'owner', person_id: null });
  assert.deepEqual(evs[2].source, { kind: 'world', person_id: null });
  const sr = evaluateSelfRelation(evs, src);
  assert.equal(sr.counts.classes['heard-guest'].migrated, 1);
  assert.equal(sr.counts.classes['heard-owner'].migrated, 1);
  assert.equal(sr.counts.classes['heard-other'].migrated, 1);
  assert.equal(sr.selfRelation.relationEvidence, true);
  // person_id 空串不算 heard-guest（即使 audience 是 person）；audience 变 person 不影响计数
  const noPerson = evs.map((e, i) => (i === 0 ? { ...e, source: { kind: 'other', person_id: '' }, audience: { kind: 'person', id: 'p1' } } : e));
  assert.equal(evaluateSelfRelation(noPerson, src).counts.classes['heard-guest'].migrated, 0);
  const privGuest = evs.map((e, i) => (i === 0 ? { ...e, audience: { kind: 'person', id: 'p1' } } : e));
  assert.equal(evaluateSelfRelation(privGuest, src).counts.classes['heard-guest'].migrated, 1);
});
