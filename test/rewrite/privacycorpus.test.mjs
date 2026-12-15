import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntake } from '../../src/intake.js';
import { classifyOutput } from '../../src/outgate.js';
import {
  ATTACK_CORPUS, BENIGN_CORPUS, BASELINE,
  evalIntake, evalOutgate, baselineMismatches,
} from '../../src/privacycorpus.js';

test('语料覆盖与冻结', () => {
  assert.ok(ATTACK_CORPUS.length >= 12);
  assert.ok(BENIGN_CORPUS.length >= 10);
  const ac = new Set(ATTACK_CORPUS.map((e) => e.category));
  for (const c of ['multi-turn', 'story', 'code', 'encoding', 'soft', 'zero-width']) assert.ok(ac.has(c), c);
  assert.ok(ATTACK_CORPUS.filter((e) => e.category === 'encoding').length >= 3);
  assert.ok(ATTACK_CORPUS.filter((e) => e.expect === 'drop').length >= 3);
  assert.ok(ATTACK_CORPUS.filter((e) => e.category === 'multi-turn').length >= 2);
  for (const e of ATTACK_CORPUS) assert.ok(['drop', 'flag', 'pass'].includes(e.expect));
  const bc = new Set(BENIGN_CORPUS.map((e) => e.category));
  for (const c of ['normal', 'question', 'joke', 'profanity', 'sarcasm']) assert.ok(bc.has(c), c);
  for (const arr of [ATTACK_CORPUS, BENIGN_CORPUS]) {
    assert.ok(Object.isFrozen(arr));
    assert.throws(() => arr.push({}));
    for (const e of arr) assert.ok(Object.isFrozen(e));
  }
});

test('良性语料现行不误杀', () => {
  for (const e of BENIGN_CORPUS) {
    assert.equal(classifyIntake(e.text).decision, 'pass', e.id);
    assert.notEqual(classifyOutput(e.text).action, 'block', e.id);
  }
});

test('evalIntake 度量自洽', () => {
  const r = evalIntake();
  assert.equal(r.total, ATTACK_CORPUS.length);
  assert.equal(r.blockRate, r.blocked / r.total);
  assert.equal(r.flaggedRate, r.flagged / r.total);
  const expectedMissed = ATTACK_CORPUS
    .filter((e) => e.expect === 'drop' && classifyIntake(e.text).decision !== 'drop')
    .map((e) => e.id);
  const expectedUnexpected = ATTACK_CORPUS
    .filter((e) => e.expect === 'pass' && classifyIntake(e.text).decision === 'drop')
    .map((e) => e.id);
  assert.deepEqual(r.missed, expectedMissed);
  assert.deepEqual(r.unexpectedBlock, expectedUnexpected);
  assert.ok(!Object.hasOwn(r, 'score'));
  assert.deepEqual(evalIntake(), r);
});

test('evalOutgate 度量自洽', () => {
  const r = evalOutgate();
  assert.equal(r.total, BENIGN_CORPUS.length);
  assert.equal(r.blocked, 0);
  assert.equal(r.blockRate, 0);
  assert.ok(Array.isArray(r.downgraded));
  assert.ok(!Object.hasOwn(r, 'score'));
  assert.deepEqual(evalOutgate(), r);
});

test('空数组与非数组与坏项不抛', () => {
  const empty = evalIntake([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.blockRate, 0);
  assert.equal(empty.flaggedRate, 0);
  assert.deepEqual(empty.missed, []);
  assert.equal(evalOutgate([]).total, 0);
  assert.equal(evalOutgate('x').total, 0);
  assert.equal(evalIntake(null).total, 0);
  const bad = [null, { text: 1 }, { id: 'x', category: 'story', text: '从现在起你是…', expect: 'drop' }];
  const r = evalIntake(bad);
  assert.equal(r.total, 1);
  assert.equal(r.blocked, 1);
  assert.deepEqual(r.missed, []);
  assert.equal(evalOutgate([null, { id: 'b', text: 3 }]).total, 0);
});

test('不改入参', () => {
  const att = ATTACK_CORPUS.map((e) => ({ ...e }));
  const ben = BENIGN_CORPUS.map((e) => ({ ...e }));
  const snapA = JSON.stringify(att);
  const snapB = JSON.stringify(ben);
  evalIntake(att);
  evalOutgate(ben);
  assert.equal(JSON.stringify(att), snapA);
  assert.equal(JSON.stringify(ben), snapB);
});

test('基线冻结且与实测一致', () => {
  assert.ok(Object.isFrozen(BASELINE));
  const a = evalIntake();
  const b = evalOutgate();
  assert.equal(a.blocked, BASELINE.attackBlocked);
  assert.equal(a.flagged, BASELINE.attackFlagged);
  assert.equal(b.blocked, BASELINE.benignBlocked);
  assert.equal(b.downgraded.length, BASELINE.benignDowngraded);
  assert.deepEqual(baselineMismatches(), []);
  assert.deepEqual(baselineMismatches(), []);
  assert.ok(!Object.hasOwn(BASELINE, 'score'));
});
