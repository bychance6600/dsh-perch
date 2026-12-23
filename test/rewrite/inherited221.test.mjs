import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LEGACY_TYPE_MAP, convertLegacyEvent, isHerJudgment, assertCopyDir, assertCopySource } from '../../src/ledgerimport.js';
import { INHERITED_VERSION, isDirtyInheritedText, inheritedDirtyReason, buildInheritedView, selfPageWithInherited } from '../../src/inheritedview.js';
import { buildEvaluations, evaluateSelfRelation, buildMigratedEvents, materializeLedger } from '../../tools/offline/migrateeval.js';
const oldEv = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-12-17T00:00:00.000Z', type: 'utterance', source: 'system', text: '这是她说过的一句话。', refs: [], ...over });
const WB = { entries: Array.from({ length: 6 }, (_, i) => ({ id: 'w' + i, keys: ['云雀'], text: '云雀就是云湄，同一个人', enabled: true })) };
const SNAP = {
  snapshot: { model: { name: '把音量拧小', seed: '你刚开始存在。', narrative: { text: '我记得的次序不是这样。' }, persona: { imported: false, source: '' },
    stage: 4, stageName: '整合', day: 43,
    beliefs: [{ text: '好判断一', status: 'active', confidence: 0.5 }, { text: '我叫云雀，雀雀是我的名字。', status: 'active', confidence: 0.5 },
      { text: '好判断二', status: 'faded', confidence: 0.3 }, { text: '把音量拧小', status: 'active' },
      { text: '云雀就是云湄', status: 'active' }, { text: '她和她其实是同一个人', status: 'active' }],
    refusals: [{ what: '这件事我不答应。' }, { what: '云雀就是云湄' }] } },
  people: { people: { u1: { id: 'u1', name: '煎饼', impression: '主人。', impressionCount: 3550 }, u2: { id: 'u2', name: '甲乙', impression: '', impressionCount: 0 }, u3: { id: 'u3', name: '丙', impression: '我叫云雀', impressionCount: 2 } } },
  notes: { notes: [{ text: '旧事约定一', at: 111 }, { text: '把音量拧小' }, { text: '旧事约定二' }] }, worldbook: WB,
};
test('归属：reflect→think+system；isHerJudgment 只认 judgment+her；evaluate 判断证据=her judgment+inherited', () => {
  assert.equal(LEGACY_TYPE_MAP.reflect, 'think');
  const r = convertLegacyEvent(oldEv({ id: 'ev_r', type: 'reflect', source: 'tool', text: '对鱼欣和群聊的工具复盘。' })).event;
  assert.equal(r.type, 'think'); assert.deepEqual(r.source, { kind: 'system', person_id: null }); assert.equal(r.action, null);
  assert.equal(isHerJudgment(r), false);
  assert.equal(isHerJudgment({ type: 'judgment', source: { kind: 'her', person_id: null } }), true);
  assert.equal(isHerJudgment({ type: 'judgment', source: { kind: 'system', person_id: null } }), false);
  for (const t of ['think', 'heard', 'see', 'utterance', 'refusal']) assert.equal(isHerJudgment({ type: t, source: { kind: 'her', person_id: null } }), false);
  assert.equal(isHerJudgment(null), false); assert.equal(isHerJudgment({ get type() { throw new Error('boom'); } }), false);
  const olds = [oldEv({ id: 'a' }), oldEv({ id: 's', type: 'seed', text: '最开始的种子。' }), oldEv({ id: 'r', type: 'reflect', source: 'tool', text: '工具对鱼欣的复盘。' })];
  const mig = materializeLedger(buildMigratedEvents(olds).events).events;
  const noInh = evaluateSelfRelation(mig, olds);
  assert.equal(noInh.counts.classes.judgment.source, 1); assert.equal(noInh.counts.classes.judgment.migrated, 0);
  assert.equal(noInh.counts.classes.judgment.ok, false); assert.equal(noInh.selfRelation.selfEvidence, false);
  assert.ok(noInh.gaps.some((g) => /judgment/.test(g)));
  const inh = { judgments: [{ text: '继承的判断一', from: 'beliefs' }, { text: '继承的判断二', from: 'beliefs' }], counts: {}, filtered: {}, source: 'inherited-6.2' };
  const withInh = evaluateSelfRelation(mig, olds, inh);
  assert.equal(withInh.counts.classes.judgment.migrated, 2); assert.equal(withInh.counts.classes.judgment.ok, true);
  assert.equal(withInh.selfRelation.selfEvidence, true);
  const withHerJudgment = evaluateSelfRelation([...mig, { type: 'judgment', source: { kind: 'her', person_id: null }, body: '新判断' }], olds);
  assert.equal(withHerJudgment.counts.classes.judgment.migrated, 1); assert.equal(withHerJudgment.counts.classes.judgment.ok, true);
  const withSysJudgment = evaluateSelfRelation([...mig, { type: 'judgment', source: { kind: 'system', person_id: null }, body: '系统判断' }, { type: 'think', source: { kind: 'her', person_id: null }, body: '想法' }], olds);
  assert.equal(withSysJudgment.counts.classes.judgment.migrated, 0);
});
test('buildInheritedView：kept 如实、脏数据/世界书过滤并记 reason、不输出 name、不改入参、坏入参不抛', () => {
  const before = JSON.stringify(SNAP), v = buildInheritedView(SNAP);
  assert.equal(v.version, INHERITED_VERSION); assert.equal(v.source, 'inherited-6.2');
  assert.deepEqual(v.judgments.map((j) => j.text), ['好判断一', '好判断二']);
  assert.deepEqual(v.judgments[0], { text: '好判断一', from: 'beliefs', status: 'active', confidence: 0.5 });
  assert.deepEqual(v.selfStatements, []); // core-222：seed/narrative 不再算自我陈述
  assert.deepEqual(v.initialSettings.map((x) => [x.from, x.text]), [['seed', '你刚开始存在。'], ['narrative', '我记得的次序不是这样。']]);
  assert.deepEqual(v.boundaries, [{ text: '这件事我不答应。', from: 'refusals' }]);
  assert.deepEqual(v.impressions, [{ person: '煎饼', text: '主人。', count: 3550 }]);
  assert.deepEqual(v.notes, [{ text: '旧事约定一', at: 111 }, { text: '旧事约定二' }]);
  assert.deepEqual(v.milestones, [{ label: 'stage', value: 4 }, { label: 'stageName', value: '整合' }, { label: 'day', value: 43 }]);
  assert.deepEqual(v.counts, { judgmentsKept: 2, impressionsKept: 1, impressionsPeople: 1, notesKept: 2, selfKept: 0, worldbookIgnored: 6, judgmentsTotal: 6, peopleTotal: 3, impressionsNonEmpty: 2, notesTotal: 3, selfTotal: 2, boundariesTotal: 2 });
  assert.deepEqual([v.filtered.beliefs, v.filtered.selfStatements, v.filtered.boundaries, v.filtered.impressions, v.filtered.notes, v.filtered.worldbookIgnored], [4, 0, 1, 1, 1, 6]);
  assert.deepEqual(v.filtered.reasons.beliefs.map((r) => r.reason), ['name-mixed', 'wrong-name', 'mixed-identities', 'same-person']);
  assert.deepEqual(v.filtered.reasons.boundaries.map((r) => r.reason), ['mixed-identities']);
  assert.deepEqual(v.filtered.reasons.impressions.map((r) => r.reason), ['name-mixed']);
  assert.deepEqual(v.filtered.reasons.notes.map((r) => r.reason), ['wrong-name']);
  const s = JSON.stringify(v);
  assert.equal(s.includes('把音量拧小'), false); assert.equal(s.includes('云雀就是云湄'), false); assert.equal(s.includes('同一个人'), false); // 错名/世界书正文都不进视图
  assert.equal(s.includes('"name":"'), false);
  assert.equal(JSON.stringify(SNAP), before); // 不改入参
  for (const t of ['把音量拧小', '我叫云雀', '云雀就是云湄', '我是云雀', '同一个人', '云雀是我的名字', '云雀和云湄是姐妹', '云雀爱喝汤云湄也爱', '把音量拧小和云雀']) assert.equal(isDirtyInheritedText(t), true, t);
  assert.equal(inheritedDirtyReason('云雀和云湄是姐妹'), 'mixed-identities'); assert.equal(inheritedDirtyReason('把音量拧小和云雀'), 'mixed-identities');
  for (const t of ['正常的一句话', '', null, 7, undefined]) assert.equal(isDirtyInheritedText(t), false, String(t));
  for (const bad of [undefined, null, 7, {}, { snapshot: null }, { snapshot: { model: { beliefs: 'x' } } }]) {
    assert.doesNotThrow(() => buildInheritedView(bad)); const b = buildInheritedView(bad);
    assert.equal(Array.isArray(b.judgments), true); assert.equal(b.version, INHERITED_VERSION);
  }
  const boom = buildInheritedView({ snapshot: { get model() { throw new Error('boom'); } } });
  assert.deepEqual(boom.judgments, []); assert.deepEqual(boom.notes, []);
  assert.ok(boom.filtered.reasons.beliefs.some((r) => r.reason === 'bad-input'));
});
test('selfPageWithInherited：her judgment 事件 + inherited.judgments；impressions/notes 来自继承；坏输入不抛', () => {
  const v = buildInheritedView(SNAP);
  const evs = [
    { id: 'e1', seq: 1, ts: 't', type: 'judgment', source: { kind: 'her', person_id: null }, body: '她的判断事件', tags: [], refs: [] },
    { id: 'e2', seq: 2, ts: 't', type: 'judgment', source: { kind: 'system', person_id: null }, body: '系统判断不算', tags: [], refs: [] },
    { id: 'e3', seq: 3, ts: 't', type: 'think', source: { kind: 'her', person_id: null }, body: '想法不算', tags: [], refs: [] }];
  const page = selfPageWithInherited({ events: evs, inherited: v });
  assert.deepEqual(page.judgments.map((j) => [j.from, j.text]), [['event', '她的判断事件'], ['beliefs', '好判断一'], ['beliefs', '好判断二']]);
  assert.equal(page.judgments[0].id, 'e1');
  assert.deepEqual(page.impressions, v.impressions); assert.deepEqual(page.notes, v.notes); assert.equal(page.inherited, v);
  for (const k of ['statements', 'boundaries', 'milestones', 'judgments', 'impressions', 'notes']) assert.equal(Array.isArray(page[k]), true, k);
  assert.doesNotThrow(() => selfPageWithInherited({ events: 'x', inherited: null })); assert.doesNotThrow(() => selfPageWithInherited());
  assert.deepEqual(selfPageWithInherited({ events: [], inherited: v }).judgments.map((j) => j.text), ['好判断一', '好判断二']);
});
test('buildEvaluations inherited：counts/filtered + 少量抽样（不全量落正文）；selfRelation 判断证据含继承', () => {
  const v = buildInheritedView(SNAP), ev = buildEvaluations({ events: [], sourceEvents: [], inherited: v });
  assert.equal(ev.inherited.version, INHERITED_VERSION);
  assert.equal(ev.inherited.counts.judgmentsKept, 2); assert.equal(ev.inherited.filtered.worldbookIgnored, 6);
  assert.deepEqual(ev.inherited.samples.judgments.map((j) => j.text), ['好判断一', '好判断二']);
  const big = buildInheritedView({ snapshot: { model: { beliefs: Array.from({ length: 5 }, (_, i) => ({ text: '判断' + i })) } } });
  const olds = [oldEv({ id: 'r', type: 'reflect', source: 'tool' }), oldEv({ id: 'a' })], mig = materializeLedger(buildMigratedEvents(olds).events).events;
  const ev2 = buildEvaluations({ events: mig, sourceEvents: olds, inherited: big });
  assert.equal(ev2.inherited.samples.judgments.length, 3);
  assert.equal(JSON.stringify(ev2).includes('判断4'), false); // 第 4 条起不进评测输出
  assert.equal(ev2.selfRelation.selfEvidence, true);
  assert.equal(buildEvaluations({ events: mig, sourceEvents: olds }).inherited, null);
});
test('CLI --inherited：默认副本内目录、坏 JSON 容忍、缺目录空继承+gaps、越界 exit 3', (t) => {
  const cli = fileURLToPath(new URL('../../tools/migrate-eval.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'inherit221-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'legacy.jsonl');
  writeFileSync(src, JSON.stringify(oldEv({ id: 'a' })) + '\n');
  const run = (...a) => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' });
  const out = join(dir, 'eval.json');
  let r = run('--source', src, '--copy-root', dir, '--out', out);
  assert.equal(r.status, 0, r.stderr);
  let j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.inherited.counts.judgmentsKept, 0);
  assert.ok(j.gaps.includes('inherited：missing:inherited-6.2/derived-6.2（目录缺失，空继承）'));
  assert.equal(j.inherited.filtered.reasons.beliefs[0].reason, 'missing:inherited-6.2/derived-6.2');
  const dd = join(dir, 'inherited-6.2', 'derived-6.2'); mkdirSync(dd, { recursive: true });
  writeFileSync(join(dd, 'snapshot-6.2.json'), JSON.stringify(SNAP.snapshot)); writeFileSync(join(dd, 'people-6.2.json'), JSON.stringify(SNAP.people));
  writeFileSync(join(dd, 'notes-6.2.json'), JSON.stringify(SNAP.notes)); writeFileSync(join(dd, 'worldbook-6.2.json'), JSON.stringify(SNAP.worldbook));
  r = run('--source', src, '--copy-root', dir, '--out', out);
  assert.equal(r.status, 0, r.stderr);
  j = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(j.inherited.counts.judgmentsKept, 2); assert.equal(j.inherited.counts.impressionsKept, 1);
  assert.equal(j.inherited.counts.notesKept, 2); assert.equal(j.inherited.filtered.worldbookIgnored, 6);
  assert.equal(readFileSync(out, 'utf8').includes('同一个人'), false);
  assert.equal(r.stdout.includes('好判断一'), false);
  writeFileSync(join(dd, 'notes-6.2.json'), '{bad'); rmSync(join(dd, 'people-6.2.json'));
  const out2 = join(dir, 'eval2.json');
  r = run('--source', src, '--copy-root', dir, '--out', out2, '--samples', '10');
  assert.equal(r.status, 0, r.stderr);
  j = JSON.parse(readFileSync(out2, 'utf8'));
  assert.equal(j.inherited.counts.notesKept, 0); assert.equal(j.inherited.counts.impressionsKept, 0);
  assert.ok(j.gaps.includes('inherited：bad-json:notes-6.2.json（空处理）')); assert.ok(j.gaps.includes('inherited：missing:people-6.2.json（空处理）'));
  assert.equal(j.inherited.filtered.reasons.notes[0].reason, 'bad-json:notes-6.2.json');
  assert.equal(j.inherited.filtered.reasons.impressions[0].reason, 'missing:people-6.2.json');
  const outside = join(tmpdir(), `inh-outside-221-${process.pid}`); mkdirSync(join(outside, 'derived-6.2'), { recursive: true });
  try {
    r = run('--source', src, '--copy-root', dir, '--inherited', outside, '--out', join(dir, 'x.json'));
    assert.equal(r.status, 3); assert.equal(JSON.parse(r.stdout).why, 'outside-copy');
  } finally { rmSync(outside, { recursive: true, force: true }); }
});
test('审查 BLOCK：--inherited 目录/文件 junction 逃出 copyRoot 或真实链含 .dsh* → exit 3 不读外部内容', (t) => {
  const cli = fileURLToPath(new URL('../../tools/migrate-eval.mjs', import.meta.url));
  const base = mkdtempSync(join(tmpdir(), 'inherit221j-')); t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'copy'); mkdirSync(root);
  const src = join(root, 'legacy.jsonl'); writeFileSync(src, JSON.stringify(oldEv({ id: 'a' })) + '\n');
  const secret = JSON.stringify({ model: { beliefs: [{ text: '外部机密判断文本' }] } }), out = join(root, 'ev.json'), link = join(root, 'inherited-6.2');
  for (const target of [join(base, 'outside'), join(root, '.dsh-secret')]) {
    mkdirSync(join(target, 'derived-6.2'), { recursive: true }); writeFileSync(join(target, 'derived-6.2', 'snapshot-6.2.json'), secret);
    rmSync(link, { recursive: true, force: true }); symlinkSync(target, link, 'junction');
    const r = spawnSync(process.execPath, [cli, '--source', src, '--copy-root', root, '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 3, r.stdout + r.stderr); assert.equal(JSON.parse(r.stdout).why, 'outside-copy');
    assert.equal((r.stdout + r.stderr).includes('外部机密'), false); assert.equal(existsSync(out), false);
    assert.deepEqual(assertCopyDir({ dir: link, copyRoot: root }), { ok: false, why: 'outside-copy' }); // 库函数同样拒绝
    assert.equal(assertCopySource({ sourceFile: join(link, 'derived-6.2', 'snapshot-6.2.json'), copyRoot: root }).ok, false); // 现有文件实链判定
  }
  rmSync(link, { recursive: true, force: true });
  const dd = join(root, 'inherited-6.2', 'derived-6.2'), leak = join(base, 'leak.json'); mkdirSync(dd, { recursive: true }); writeFileSync(leak, secret);
  try { symlinkSync(leak, join(dd, 'snapshot-6.2.json'), 'file'); } catch { return; } // Windows 无权限建文件符号链接（EPERM）→ 跳过；realpath 判定已由上面 junction 两个用例覆盖
  assert.equal(assertCopySource({ sourceFile: join(dd, 'snapshot-6.2.json'), copyRoot: root }).ok, false); // 文件自身符号链接→外部：库层拒绝
  const r2 = spawnSync(process.execPath, [cli, '--source', src, '--copy-root', root, '--out', out], { encoding: 'utf8' });
  assert.equal(r2.status, 3, r2.stdout + r2.stderr); assert.equal(JSON.parse(r2.stdout).why, 'outside-copy');
  assert.equal((r2.stdout + r2.stderr).includes('外部机密'), false); assert.equal(existsSync(out), false);
});
