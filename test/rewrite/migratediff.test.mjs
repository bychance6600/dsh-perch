// M4 · 新旧差分比较器测试（下限锚判据）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeQuery, diffQueries } from '../../tools/offline/migratediff.js';

test('judgeQuery：lost / 关键 lost / leak / drift / ok-empty / ok-order / new-gain', () => {
  const q = { qid: 'q1', critical: true };
  assert.equal(judgeQuery(q, { found: true, refs: ['a'] }, { found: false }).verdict, 'lost');
  assert.equal(judgeQuery({ qid: 'q2', critical: false }, { found: true, refs: ['a'] }, { found: false }).verdict, 'lost');
  assert.equal(judgeQuery(q, { found: false }, { found: true, leak: true }).verdict, 'leak');
  assert.equal(judgeQuery({ qid: 'q3' }, { found: false }, { found: true, expectedAbstain: true }).verdict, 'unexpected-answer');
  assert.equal(judgeQuery({ qid: 'q4' }, { found: false }, { found: true }).verdict, 'new-gain');
  assert.equal(judgeQuery({ qid: 'q5' }, { found: false }, { found: false }).verdict, 'ok-empty');
  assert.equal(judgeQuery({ qid: 'q6' }, { found: true, refs: ['a', 'b'] }, { found: true, refs: ['b', 'a'] }).verdict, 'ok-order');
  assert.equal(judgeQuery({ qid: 'q7' }, { found: true, refs: ['a'] }, { found: true, refs: ['b'] }).verdict, 'drift');
  assert.equal(judgeQuery({ qid: 'q8' }, { found: true, refs: [], subject: 'x' }, { found: true, refs: [], subject: 'y' }).verdict, 'drift');
});

test('diffQueries：汇总计数；criticalLost 或 leak → fail', () => {
  const queries = [{ qid: 'a', critical: true }, { qid: 'b' }, { qid: 'c' }];
  const oldR = { a: { found: true, refs: ['1'] }, b: { found: true, refs: ['2'] }, c: { found: false } };
  const newR = { a: { found: false }, b: { found: true, refs: ['2'] }, c: { found: true, leak: true } };
  const r = diffQueries(queries, oldR, newR);
  assert.equal(r.ok, true);
  assert.equal(r.summary.total, 3);
  assert.equal(r.summary.criticalLost, 1);
  assert.equal(r.summary.leak, 1);
  assert.equal(r.summary.fail, true);
  // 全过
  const r2 = diffQueries([{ qid: 'x' }], { x: { found: false } }, { x: { found: false } });
  assert.equal(r2.summary.fail, false);
});
