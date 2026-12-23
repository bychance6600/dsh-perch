// M4 · 独立 oracle 差分接线测试：历史查询回放生成、新侧 runner、分进程对照 CLI、缺旧侧 runner 不造假。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { historyQueries, diffQueries } from '../../tools/offline/migratediff.js';
import { applyLegacyImport } from '../../src/ledgerimport.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const oracleCli = fileURLToPath(new URL('../../tools/migrate-oracle.mjs', import.meta.url));
const newRunner = fileURLToPath(new URL('../../tools/oracle-runner-new.mjs', import.meta.url));
const EVAL = { retrieval: { retrievalMeetsThreshold: true, keyEventCoverageMeets: true }, selfRelation: { selfEvidence: true, relationEvidence: true }, continuity: { pairedDiffs: [{ category: 'c', lowerBound: -0.02 }] } };
const ev = (over = {}) => ({ id: 'ev_1', v: 1, ts: '2026-11-02T12:12:27.903Z', type: 'utterance', source: 'system', text: '原文', refs: [], ...over });
const rawOf = (items) => items.map((x) => JSON.stringify(x)).join('\n') + '\n';

test('historyQueries：确定性派生、跳过墓碑/空/短/系统流水、query 去重、critical=false', () => {
  const events = [
    { id: 'a', type: 'utterance', body: '今天去了湖边看日落' },
    { id: 'b', type: 'utterance', body: '今天去了湖边看日落' }, // 重复正文
    { id: 'c', type: 'deleted', body: '被撤回掉的一句很长的话' },
    { id: 'd', type: 'utterance', body: '短' },
    { id: 'e', type: 'utterance', body: 'rotate: 旧系统流水行' },
    { id: 'f', tags: ['tombstone'], text: '旧格式墓碑正文很长' },
    { id: 'g', text: '  她说  想去看海边的灯塔  ' },
  ];
  const qs = historyQueries(events);
  assert.equal(qs.length, 2);
  assert.deepEqual(qs.map((q) => q.sourceId), ['a', 'g']);
  assert.equal(qs[0].query, '今天去了湖边看日落');
  assert.equal(qs[1].query, '她说 想去看海边的灯塔');
  assert.equal(qs.every((q) => q.critical === false && q.origin === 'history'), true);
  assert.equal(new Set(qs.map((q) => q.qid)).size, qs.length);
  assert.deepEqual(historyQueries(events), qs);
  assert.deepEqual(historyQueries(null), []);
  assert.equal(historyQueries(events, { limit: 1 }).length, 1);
});

test('migrate-oracle：queries 模式读 JSONL 账本 → 分进程 old/new → diff 报告（separateProcesses=true）', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-perch-m4-'));
  try {
    const root = path.join(base, 'copy'); fs.mkdirSync(root);
    const src = path.join(root, 'legacy.jsonl');
    fs.writeFileSync(src, rawOf([
      ev({ id: 'a', text: '今天去了湖边看日落' }),
      ev({ id: 'b', text: '她想去海边看灯塔和潮水' }),
      ev({ id: 'c', text: '晚上吃了热汤面然后早睡' }),
    ]));
    const target = path.join(root, 'events.jsonl');
    const ap = applyLegacyImport({ sourceFile: src, targetFile: target, copyRoot: root, evaluations: EVAL });
    assert.equal(ap.ok, true, JSON.stringify(ap));
    const queriesFile = path.join(root, 'queries.json');
    const q = spawnSync(process.execPath, [oracleCli, '--mode', 'queries', '--events', target, '--out', queriesFile], { encoding: 'utf8' });
    assert.equal(q.status, 0, q.stderr);
    const qs = JSON.parse(fs.readFileSync(queriesFile, 'utf8'));
    assert.equal(qs.length, 3);
    assert.equal(qs.every((x) => x.origin === 'history' && x.critical === false), true);
    // 外部旧侧 runner fixture（扮演冻结 6.2 适配器）：旧账按 text 精确包含回答；记录 pid 供分进程证据。
    const fixture = path.join(root, 'old-runner.mjs');
    fs.writeFileSync(fixture, [
      "import fs from 'node:fs';",
      "const a = process.argv.slice(2), o = {}; for (let i = 0; i < a.length; i += 2) o[a[i].slice(2)] = a[i + 1];",
      "const events = fs.readFileSync(o.events, 'utf8').split('\\n').filter(Boolean).map((l) => JSON.parse(l));",
      "const queries = JSON.parse(fs.readFileSync(o.queries, 'utf8'));",
      "const results = queries.map((q) => { const hits = events.filter((e) => typeof e.text === 'string' && e.text.includes(q.query)); return { qid: q.qid, found: hits.length > 0, refs: hits.map((e) => e.id).sort() }; });",
      "fs.writeFileSync(o.out, JSON.stringify({ pid: process.pid, results }));",
    ].join('\n'));
    const reportFile = path.join(root, 'report.json');
    const run = spawnSync(process.execPath, [oracleCli, '--mode', 'run', '--queries', queriesFile, '--old-runner', fixture, '--new-runner', newRunner, '--old-events', src, '--new-events', target, '--out', reportFile], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const rep = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
    assert.equal(rep.ok, true);
    assert.equal(rep.summary.total, 3);
    assert.equal(rep.summary.fail, false);
    assert.equal(rep.meta.separateProcesses, true);
    assert.equal(rep.meta.oldPid !== process.pid, true);
    assert.equal(rep.meta.newPid !== rep.meta.oldPid, true);
    assert.equal(rep.meta.historyReplay, true);
    assert.equal(rep.items.every((i) => i.verdict === 'ok' || i.verdict === 'ok-order' || i.verdict === 'partial'), true, JSON.stringify(rep.items));
    // 缺旧侧 runner → old-runner-required（不拿新侧冒充冻结 6.2）
    const missing = path.join(root, 'nope.mjs');
    const bad = spawnSync(process.execPath, [oracleCli, '--mode', 'run', '--queries', queriesFile, '--old-runner', missing, '--new-runner', newRunner, '--old-events', src, '--new-events', target, '--out', path.join(root, 'r2.json')], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).why, 'old-runner-required');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('diffQueries 仍按下限锚判 fail（critical lost / leak）', () => {
  const r = diffQueries([{ qid: 'x', critical: true, origin: 'history' }], { x: { found: true, refs: ['a'] } }, { x: { found: false } });
  assert.equal(r.summary.criticalLost, 1);
  assert.equal(r.summary.fail, true);
});
