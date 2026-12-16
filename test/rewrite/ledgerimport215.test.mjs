import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as mod from '../../src/ledgerimport.js';
import { openLedger } from '../../src/ledger.js';
import { readEvents } from '../../src/snapshot.js';
const { LEDGER_CONVERTER_VERSION, LEGACY_TYPE_MAP, convertLegacyEvent, parseLegacyLedger, planLegacyImport, assertCopyTarget, applyLegacyImport, rollbackImport } = mod;
const EVAL = {
  retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true },
  selfRelation: { selfEvidence: true, relationEvidence: true },
  continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] },
};
const ev = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: '原文', refs: [], ...over });
const rawOf = (items) => items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n');
const cli = fileURLToPath(new URL('../../tools/migrate-legacy.mjs', import.meta.url));
test('映射：16 旧类型全映射且冻结；正文原样；source/audience/action/tags/taint；旧派生不搬；坏参 why', () => {
  assert.equal(LEDGER_CONVERTER_VERSION, 'legacy-6.2-to-v1:1');
  assert.deepEqual(LEGACY_TYPE_MAP, {
    utterance: 'utterance', voice: 'utterance', heard: 'see', revise: 'revise', refusal: 'refusal', ask: 'utterance', answer: 'utterance',
    narration: 'utterance', seed: 'utterance', meta: 'think', openq: 'think', absence: 'think', grant_offer: 'utterance', grant: 'utterance', named: 'utterance', reflect: 'judgment',
  });
  assert.equal(Object.isFrozen(LEGACY_TYPE_MAP), true); assert.equal(Object.keys(LEGACY_TYPE_MAP).length, 16);
  const actions = { utterance: 'say', voice: 'say', heard: 'see', revise: null, refusal: null, ask: 'say', answer: 'say', narration: 'say', seed: 'say', meta: 'think', openq: 'think', absence: 'think', grant_offer: 'say', grant: 'say', named: 'say', reflect: null };
  for (const [oldType, newType] of Object.entries(LEGACY_TYPE_MAP)) {
    const r = convertLegacyEvent(ev({ type: oldType, text: '不改写' }));
    assert.equal(r.ok, true); assert.equal(r.event.type, newType, oldType); assert.equal(r.event.body, '不改写'); assert.equal(r.event.turn_id, 'legacy:ev_1');
    assert.equal(r.event.fidelity, 'original'); assert.ok(r.event.tags.includes('old-account')); assert.equal(r.event.action, actions[oldType], oldType);
    for (const k of ['seq', 'body_hash', 'prev_hash', 'self_hash', 'v', 'day', 'stage', 'verdict', 'confidence', 'flags', 'visibility', 'channel', 'person', 'origin', 'influence', 'ask', 'days', 'refuse', 'grant', 'named', 'sessionId']) assert.equal(k in r.event, false, k);
  }
  assert.deepEqual(convertLegacyEvent(ev({ type: 'seed' })).event.source, { kind: 'system', person_id: null });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'meta' })).event.source, { kind: 'system', person_id: null });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'utterance' })).event.source, { kind: 'her', person_id: null });
  assert.deepEqual(convertLegacyEvent(ev()).event.audience, { kind: 'public', id: null });
  assert.deepEqual(convertLegacyEvent(ev({ visibility: 'private' })).event.audience, { kind: 'owner', id: null });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'heard', origin: 'owner' })).event.source, { kind: 'owner', person_id: null });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'heard', origin: 'guest', person: 'p1' })).event.source, { kind: 'other', person_id: 'p1' });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'heard', origin: 'guest', person: 'p1', visibility: 'private' })).event.audience, { kind: 'person', id: 'p1' });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'heard', origin: 'self' })).event.source, { kind: 'world', person_id: null });
  assert.deepEqual(convertLegacyEvent(ev({ type: 'heard' })).event.audience, { kind: 'owner', id: null });
  const tagged = convertLegacyEvent(ev({ tags: ['a', 7], refs: ['r1', 3], influence: 'untrusted' })).event;
  assert.deepEqual(tagged.refs, ['r1']); assert.deepEqual(tagged.tags, ['old-account']); assert.equal(tagged.taint, 'untrusted');
  assert.equal('taint' in convertLegacyEvent(ev()).event, false);
  for (const [input, why] of [[null, 'bad-old'], [[], 'bad-old'], [ev({ id: '' }), 'bad-id'], [ev({ id: 7 }), 'bad-id'], [ev({ ts: '2026-11-02T12:12:27' }), 'bad-ts'], [ev({ ts: 'xZ' }), 'bad-ts'], [ev({ type: 'weird' }), 'unknown-type'], [ev({ text: 5 }), 'bad-body']]) assert.deepEqual(convertLegacyEvent(input), { ok: false, why });
});
test('parse/plan：源计数、坏行、pending/rejected、对账、哈希/权限自动算、五类门槛不造假', () => {
  const raw = rawOf([
    ev({ id: 'a', text: '一' }),
    ev({ id: 'b', type: 'heard', origin: 'guest', person: 'p1', visibility: 'private', text: '二', refs: ['a'] }),
    ev({ id: 'c', type: 'weird', text: '三' }), ev({ id: 'd', ts: '2026-11-02 12:00:00', text: '四' }), ev({ id: 'e', text: 9 }),
    JSON.stringify({ ts: 'x', text: 'no id' }), '{bad json', '', '42',
  ]);
  const parsed = parseLegacyLedger(raw);
  assert.equal(parsed.events.length, 5); assert.equal(parsed.badLines.length, 3);
  assert.deepEqual(parsed.badLines, [{ line: 6, why: 'bad-id' }, { line: 7, why: 'bad-json' }, { line: 9, why: 'bad-old' }]);
  assert.equal(parsed.events.every((e) => typeof e.line === 'number'), true);
  const plan = planLegacyImport({ rawText: raw });
  assert.equal(plan.ok, true); assert.equal(plan.converterVersion, LEDGER_CONVERTER_VERSION); assert.equal(plan.sourceEvents, 8);
  assert.equal(plan.records.length, 5); assert.equal(plan.migratedEvents.length, 2);
  assert.deepEqual(plan.reconciliation.report.totals, { migrated: 2, rejected: 0, tombstoned: 0, pendingHuman: 3 });
  assert.deepEqual(plan.pending.map((x) => [x.sourceId, x.why]), [['c', 'unknown-type'], ['d', 'bad-ts'], ['e', 'bad-body']]);
  assert.deepEqual(plan.rejected.map((x) => [x.line, x.why]), [[6, 'bad-id'], [7, 'bad-json'], [9, 'bad-old']]);
  assert.equal(plan.parseErrors.length, 3);
  assert.equal(plan.records.every((r) => r.converterVersion === LEDGER_CONVERTER_VERSION && r.kind === 'migration-record'), true);
  assert.deepEqual(plan.records.find((r) => r.sourceId === 'b').acl, ['person:p1']);
  assert.deepEqual(plan.records.find((r) => r.sourceId === 'b').sourceMapping.audience, { kind: 'person', id: 'p1' });
  assert.equal(plan.records.find((r) => r.sourceId === 'c').result, 'pending-human');
  assert.deepEqual(plan.gate.categories, { 'data-integrity': false, 'provenance-access': true, retrieval: false, 'self-relation-evidence': false, continuity: false });
  assert.equal(plan.gate.pass, false); assert.equal(plan.gate.reason, 'gate-blocked');
  for (const id of ['c', 'd', 'e', 'line:6', 'line:7', 'line:9']) assert.ok(plan.summary.affectedIds.includes(id), id);
  assert.deepEqual(plan.summary.failedCategories, ['data-integrity', 'retrieval', 'self-relation-evidence', 'continuity']);
  const dangling = planLegacyImport({ rawText: rawOf([ev({ id: 'a', refs: ['nope'] })]) });
  assert.equal(dangling.gate.categories['provenance-access'], false); assert.equal(dangling.gate.categories['data-integrity'], true);
  assert.ok(dangling.summary.failedCategories.includes('provenance-access'));
  const goodRaw = rawOf([ev({ id: 'a' }), ev({ id: 'b', visibility: 'private' }), ev({ id: 'c', type: 'heard', origin: 'guest', person: 'p', visibility: 'private' })]);
  const noEval = planLegacyImport({ rawText: goodRaw });
  assert.equal(noEval.gate.pass, false); assert.equal(noEval.gate.categories.retrieval, false); assert.equal(noEval.gate.categories['self-relation-evidence'], false); assert.equal(noEval.gate.categories.continuity, false);
  assert.deepEqual(noEval.summary.failedCategories, ['retrieval', 'self-relation-evidence', 'continuity']);
  const good = planLegacyImport({ rawText: goodRaw, evaluations: EVAL });
  assert.equal(good.gate.pass, true); assert.equal(good.gate.reason, null);
  assert.deepEqual(good.gate.categories, { 'data-integrity': true, 'provenance-access': true, retrieval: true, 'self-relation-evidence': true, continuity: true });
  assert.equal(good.summary.migrated, 3); assert.equal(good.summary.rejected, 0);
  const badEval = planLegacyImport({ rawText: goodRaw, evaluations: { ...EVAL, retrieval: { retrievalMeetsThreshold: false } } });
  assert.equal(badEval.gate.pass, false); assert.equal(badEval.gate.categories.retrieval, false);
  assert.deepEqual(planLegacyImport({ rawText: 7 }), { ok: false, why: 'bad-args' });
  assert.deepEqual(planLegacyImport(null), { ok: false, why: 'bad-args' });
  assert.equal(parseLegacyLedger(null).events.length, 0);
  assert.doesNotThrow(() => planLegacyImport({ rawText: '{bad' }));
});
test('守卫/写盘/回滚：仅副本、gate 不过不写、备份字节一致、manifest、source 不变、坏 manifest', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'perch215-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'copy'); mkdirSync(root);
  const src = join(root, 'events.legacy.jsonl'), raw = rawOf([ev({ id: 'a', text: '一' }), ev({ id: 'b', text: '二' })]);
  writeFileSync(src, raw);
  const target = join(root, 'ledger', 'events.jsonl'); mkdirSync(dirname(target), { recursive: true });
  const oldBytes = Buffer.from('old-target-bytes\n'); writeFileSync(target, oldBytes);
  assert.deepEqual(assertCopyTarget({ targetFile: target, copyRoot: root }), { ok: true });
  assert.deepEqual(assertCopyTarget({ targetFile: join(root, '..', 'x'), copyRoot: root }), { ok: false, why: 'outside-copy' });
  assert.deepEqual(assertCopyTarget({ targetFile: join(root, 'a', '..', '..', 'x'), copyRoot: root }), { ok: false, why: 'outside-copy' });
  assert.deepEqual(assertCopyTarget({ targetFile: 'C:/Users/by_ch/.dsh-perch/events.jsonl', copyRoot: 'C:/Users/by_ch/.dsh-perch' }), { ok: false, why: 'outside-copy' });
  assert.deepEqual(assertCopyTarget({ targetFile: 'C:/Users/by_ch/.dsh/e.jsonl', copyRoot: 'C:/Users/by_ch/.dsh' }), { ok: false, why: 'outside-copy' });
  assert.deepEqual(assertCopyTarget({ targetFile: join(root, '.dsh', 'e.jsonl'), copyRoot: join(root, '.dsh') }), { ok: false, why: 'outside-copy' });
  assert.deepEqual(assertCopyTarget({ targetFile: join(root, 'x'), copyRoot: '' }), { ok: false, why: 'outside-copy' });
  const blocked = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root });
  assert.equal(blocked.ok, false); assert.equal(blocked.why, 'gate-blocked'); assert.equal(blocked.gate.pass, false);
  assert.deepEqual(readFileSync(target), oldBytes); assert.equal(existsSync(`${target}.migration.json`), false); assert.deepEqual(readdirSync(dirname(target)), ['events.jsonl']);
  const res = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL, now: () => new Date('2026-12-16T15:00:00.000Z') });
  assert.equal(res.ok, true); assert.equal(res.written, 2); assert.equal(readFileSync(src, 'utf8'), raw);
  const events = readEvents(target);
  assert.equal(events.length, 2); assert.deepEqual(events.map((e) => e.seq), [1, 2]);
  assert.equal(events.every((e) => typeof e.self_hash === 'string' && typeof e.body_hash === 'string' && e.prev_hash === (e.seq === 1 ? null : events[e.seq - 2].self_hash)), true);
  assert.equal(openLedger({ file: target }).verifyChain().ok, true);
  assert.ok(res.backup && existsSync(res.backup)); assert.match(basename(res.backup), /^events\.jsonl\.bak-migrate-/); assert.deepEqual(readFileSync(res.backup), oldBytes);
  assert.equal(res.manifest, `${target}.migration.json`);
  const manifest = JSON.parse(readFileSync(res.manifest, 'utf8'));
  assert.equal(manifest.converterVersion, LEDGER_CONVERTER_VERSION); assert.equal(manifest.backup, res.backup); assert.equal(manifest.sourceFile, src);
  assert.equal(manifest.records.length, 2); assert.deepEqual(manifest.summary, res.summary); assert.equal(manifest.gate.pass, true); assert.equal(manifest.reconciliation.ok, true);
  assert.equal(manifest.records.every((r) => r.sourceId && r.targetId && r.sourceHash && r.targetHash && r.result === 'migrated'), true);
  const rb = rollbackImport({ targetFile: target, copyRoot: root });
  assert.equal(rb.ok, true); assert.equal(rb.restored, res.backup); assert.deepEqual(readFileSync(target), oldBytes);
  const t2 = join(root, 'ledger2', 'events.jsonl');
  const res2 = applyLegacyImport({ sourceFile: src, targetFile: t2, copyRoot: root, evaluations: EVAL });
  assert.equal(res2.ok, true); assert.equal(res2.backup, null); assert.equal(readEvents(t2).length, 2);
  assert.deepEqual(rollbackImport({ targetFile: t2, copyRoot: root }), { ok: true, restored: 'removed' });
  assert.equal(existsSync(t2), false);
  assert.deepEqual(rollbackImport({ targetFile: t2, copyRoot: root }), { ok: true, restored: 'absent' });
  writeFileSync(`${t2}.migration.json`, '{bad'); assert.deepEqual(rollbackImport({ targetFile: t2, copyRoot: root }), { ok: false, why: 'bad-manifest' });
  writeFileSync(`${t2}.migration.json`, '{}'); assert.deepEqual(rollbackImport({ targetFile: t2, copyRoot: root }), { ok: false, why: 'bad-manifest' });
  assert.deepEqual(rollbackImport({ targetFile: join(base, 'x'), copyRoot: root }), { ok: false, why: 'outside-copy' });
  const out = applyLegacyImport({ sourceFile: src, targetFile: join(base, 'out.jsonl'), copyRoot: root, evaluations: EVAL });
  assert.deepEqual(out, { ok: false, why: 'outside-copy' }); assert.equal(existsSync(join(base, 'out.jsonl')), false);
  const badMan = join(root, 'm.json'); writeFileSync(badMan, JSON.stringify({ backup: join(base, 'outside.bak') }));
  assert.deepEqual(rollbackImport({ targetFile: t2, manifestFile: badMan, copyRoot: root }), { ok: false, why: 'outside-copy' });
});
test('CLI：默认 dry-run 只读、apply gate-blocked 非 0 不写、apply 通过、rollback、exit 2/3', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'perch215cli-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'copy'); mkdirSync(root);
  const src = join(root, 'legacy.jsonl'); writeFileSync(src, rawOf([ev({ id: 'a', text: '一' })]));
  const target = join(root, 'events.jsonl'), evFile = join(base, 'ev.json'); writeFileSync(evFile, JSON.stringify(EVAL));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  let r = run('--source', src, '--target', target, '--copy-root', root);
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout);
  assert.equal(d.summary.migrated, 1); assert.equal(d.gate.pass, false); assert.equal(d.reconciliation.totals.migrated, 1); assert.equal(d.gate.failedCategories.length, 3); assert.equal(existsSync(target), false);
  r = run('--source', src, '--target', target, '--copy-root', root, '--mode', 'apply');
  assert.notEqual(r.status, 0); assert.equal(existsSync(target), false); assert.equal(JSON.parse(r.stdout).why, 'gate-blocked');
  r = run('--source', src, '--target', target, '--copy-root', root, '--mode', 'apply', '--evaluations', evFile);
  assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).ok, true); assert.equal(existsSync(target), true);
  r = run('--target', target, '--copy-root', root, '--mode', 'rollback');
  assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).restored, 'removed'); assert.equal(existsSync(target), false);
  r = run('--source', src, '--target', join(root, '..', 'evil.jsonl'), '--copy-root', root);
  assert.equal(r.status, 3); assert.ok((r.stdout + r.stderr).includes('outside-copy'));
  r = run('--source', src, '--target', join(root, 'events.jsonl'), '--copy-root', 'C:/Users/by_ch/.dsh-perch');
  assert.equal(r.status, 3); assert.ok((r.stdout + r.stderr).includes('outside-copy'));
  r = run('--bogus', 'x'); assert.equal(r.status, 2);
  r = run('--source', src, '--target', target, '--copy-root', root, '--mode', 'wat'); assert.equal(r.status, 2);
  r = run('--source', src, '--copy-root', root); assert.equal(r.status, 2);
});
test('静态：无联网/子进程/console.log，只用相对或 node: 内置 import；导出齐全', () => {
  const src = readFileSync(new URL('../../src/ledgerimport.js', import.meta.url), 'utf8');
  for (const pat of [/\bfetch\s*\(/, /node:http/, /node:https/, /node:net/, /node:dns/, /child_process/, /\bconsole\.log\b/]) assert.equal(pat.test(src), false, String(pat));
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.equal(imports.every((x) => x.startsWith('./') || x.startsWith('node:')), true); assert.ok(imports.includes('./migrationgate.js'));
  for (const name of ['convertLegacyEvent', 'parseLegacyLedger', 'planLegacyImport', 'assertCopyTarget', 'applyLegacyImport', 'rollbackImport']) assert.equal(typeof mod[name], 'function', name);
  assert.equal(typeof mod.LEGACY_TYPE_MAP, 'object');
});
