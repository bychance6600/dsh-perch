// M7 · 统计口径实现测试：Clopper–Pearson 下界/双侧、McNemar 精确检验、配对非劣效下界。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clopperPearsonLower, clopperPearsonInterval, mcnemarExact, pairedNonInferiority } from '../../tools/offline/blindstats.js';
import { clopperPearsonUpper } from '../../tools/offline/blindscore.js';

test('Clopper–Pearson 下界/双侧区间：已知数值与边界', () => {
  // 95/100 双侧 Clopper–Pearson 约 (0.886, 0.978)
  const ci = clopperPearsonInterval(100, 95);
  assert.equal(ci.lower > 0.885 && ci.lower < 0.888, true, String(ci.lower));
  // CP 上界比 Wilson 更保守：95/100 约 0.9836
  assert.equal(ci.upper > 0.983 && ci.upper < 0.984, true, String(ci.upper));
  assert.equal(ci.method, 'clopper-pearson-two-sided');
  const zero = clopperPearsonInterval(10, 0);
  assert.equal(zero.lower, 0);
  assert.equal(Math.abs(zero.upper - 0.3085) < 0.001, true, String(zero.upper));
  const all = clopperPearsonInterval(10, 10);
  assert.equal(Math.abs(all.lower - 0.6915) < 0.001, true, String(all.lower));
  assert.equal(all.upper, 1);
  assert.equal(clopperPearsonLower(10, 0), 0);
  assert.equal(clopperPearsonLower(0, 0), null);
  assert.equal(clopperPearsonLower(10, 11), null);
  assert.equal(clopperPearsonUpper(100, 5) > 0.10 && clopperPearsonUpper(100, 5) < 0.105, true);
});

test('McNemar 精确双侧：b/c 不对称、对称、无不一致对', () => {
  const pairs = [...Array(10)].map(() => ({ old: true, new: false }));
  const r = mcnemarExact(pairs);
  assert.equal(r.b, 10); assert.equal(r.c, 0); assert.equal(r.discordant, 10);
  assert.equal(Math.abs(r.pValue - 2 / 1024) < 1e-12, true, String(r.pValue));
  assert.equal(r.method, 'mcnemar-exact-binomial-two-sided');
  const sym = [...Array(5)].map(() => ({ old: true, new: false })).concat([...Array(5)].map(() => ({ old: false, new: true })));
  assert.equal(mcnemarExact(sym).pValue, 1);
  const one = mcnemarExact([{ old: true, new: false }]);
  assert.equal(one.pValue, 1);
  const none = mcnemarExact([{ old: true, new: true }, { old: false, new: false }]);
  assert.equal(none.discordant, 0); assert.equal(none.pValue, 1);
});

test('配对非劣效（Wald 单侧 95%）：显式 margin、边界、坏参', () => {
  const mk = (b, c, both = 0) => [...Array(b)].map(() => ({ old: true, new: false })).concat([...Array(c)].map(() => ({ old: false, new: true })), [...Array(both)].map(() => ({ old: true, new: true })));
  // b=30,c=10,n=100 → diff=-0.2, se=0.06, lower=-0.29869
  const r = pairedNonInferiority(mk(30, 10, 60), 0.02);
  assert.equal(r.ok, false);
  assert.equal(r.n, 100); assert.equal(r.b, 30); assert.equal(r.c, 10);
  assert.equal(Math.abs(r.diff + 0.2) < 1e-12, true);
  assert.equal(Math.abs(r.se - 0.06) < 1e-12, true);
  assert.equal(Math.abs(r.lowerBound - (-0.2 - 1.6448536269514722 * 0.06)) < 1e-9, true);
  // b=c=1,n=100 → lower ≈ -0.02326：margin 0.02 不过、0.05 过
  assert.equal(pairedNonInferiority(mk(1, 1, 98), 0.02).ok, false);
  assert.equal(pairedNonInferiority(mk(1, 1, 98), 0.05).ok, true);
  // 全一致 → diff 0, se 0, lower 0，margin 0（不劣于）也过
  assert.equal(pairedNonInferiority(mk(0, 0, 300), 0).ok, true);
  assert.equal(pairedNonInferiority(mk(0, 10, 290), 0.02).ok, true);
  assert.equal(pairedNonInferiority([], 0.02).why, 'empty');
  assert.equal(pairedNonInferiority(mk(0, 0, 5)).why, 'bad-margin');
  assert.equal(pairedNonInferiority(mk(0, 0, 5), -0.1).why, 'bad-margin');
});
