// M8 · 灰度放量 / 限流 / 停止开关 / 版本级暂停 最小策略测试（合成数据；不接真实宿主）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMigrationControl, rolloutBucket, ROLLOUT_STAGES, VERSION_KINDS, DEFAULT_RATE } from '../../tools/offline/migcontrol.js';
import { compatibilityCheck } from '../../tools/offline/migcompat.js';

const req = (instanceId, over = {}) => ({ instanceId, legacyVersion: '6.2.1', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11, ...over });
const fast = { maxPerMinute: 100000, burst: 1000 };

function findId(pred) {
  for (let i = 0; i < 200000; i += 1) { const id = `inst-${i}`; if (pred(rolloutBucket(id))) return id; }
  throw new Error('no synthetic id matched bucket predicate');
}
const in1 = findId((b) => b < 100);
const in5 = findId((b) => b >= 100 && b < 500);
const in25 = findId((b) => b >= 500 && b < 2500);
const in100 = findId((b) => b >= 2500);

test('分桶：FNV-1a 决定且稳定、范围 0..9999；默认三档常量冻结（1/5/25/100）', () => {
  assert.deepEqual([...ROLLOUT_STAGES], [1, 5, 25, 100]);
  assert.deepEqual([...VERSION_KINDS], ['legacyVersion', 'newVersion', 'converterVersion']);
  for (const id of [in1, in5, in25, in100, 'abc', '', '实例-甲']) {
    const b = rolloutBucket(id);
    assert.equal(Number.isInteger(b), true);
    assert.equal(b >= 0 && b < 10000, true);
    assert.equal(rolloutBucket(id), b);
  }
  assert.notEqual(rolloutBucket('abc'), rolloutBucket('abd'));
  assert.equal(rolloutBucket(null), rolloutBucket(''));
});

test('灰度放量：按台阶 1%→5%→25%→100% 放行，同一实例同侧；最后一档前缺实例键拒；到顶 promote 拒', () => {
  const ctl = createMigrationControl({ rate: fast, now: () => 0 });
  assert.equal(ctl.state().percent, 1);
  // 1%：只有 in1 放行
  assert.equal(ctl.admit(req(in1)).ok, true);
  const out5 = ctl.admit(req(in5));
  assert.deepEqual([out5.ok, out5.why, out5.percent], [false, 'out-of-cohort', 1]);
  assert.equal(ctl.admit(req(in1)).ok, true); // 同实例重复请求仍同侧
  const noKey = ctl.admit(req(undefined));
  assert.deepEqual([noKey.ok, noKey.why], [false, 'missing-key']);
  // 升到 5%
  assert.deepEqual(ctl.promote(), { ok: true, stage: 1, percent: 5 });
  assert.equal(ctl.admit(req(in5)).ok, true);
  assert.equal(ctl.admit(req(in25)).why, 'out-of-cohort');
  // 升到 25%
  assert.deepEqual(ctl.promote(), { ok: true, stage: 2, percent: 25 });
  assert.equal(ctl.admit(req(in25)).ok, true);
  assert.equal(ctl.admit(req(in100)).why, 'out-of-cohort');
  // 升到 100%：所有人放行（缺键也放行）
  assert.deepEqual(ctl.promote(), { ok: true, stage: 3, percent: 100 });
  assert.equal(ctl.admit(req(in100)).ok, true);
  assert.equal(ctl.admit(req(undefined)).ok, true);
  assert.equal(ctl.admit(req(in100)).bucket, rolloutBucket(in100));
  // 到顶
  const top = ctl.promote();
  assert.deepEqual([top.ok, top.why, top.percent], [false, 'at-final-stage', 100]);
  assert.equal(ctl.state().stage, 3);
});

test('停止开关：压下后全部拒写（不扣令牌），显式释放才恢复；快照跨重启仍停', () => {
  let now = 0;
  const ctl = createMigrationControl({ rate: { maxPerMinute: 60, burst: 5 }, now: () => now, state: { stage: 3 } });
  assert.equal(ctl.state().percent, 100);
  assert.equal(ctl.admit(req(in1)).ok, true);
  const tokensBefore = ctl.state().rate.tokens;
  assert.deepEqual(ctl.engageStop('error-budget-burn'), { ok: true, stopped: true, reason: 'error-budget-burn' });
  const denied = ctl.admit(req(in1));
  assert.deepEqual([denied.ok, denied.why, denied.reason], [false, 'stopped', 'error-budget-burn']);
  assert.equal(ctl.state().rate.tokens, tokensBefore, '停止期间拒请求不扣限流令牌');
  // 导出 → 恢复（模拟重启）仍停
  const snap = JSON.parse(JSON.stringify(ctl.exportState()));
  assert.equal(snap.stopped, true);
  const revived = createMigrationControl({ rate: fast, now: () => now + 1000, state: snap });
  assert.equal(revived.admit(req(in1)).why, 'stopped');
  assert.equal(revived.state().stopReason, 'error-budget-burn');
  // 释放后恢复放行
  assert.deepEqual(ctl.releaseStop(), { ok: true, stopped: false });
  now += 1000;
  assert.equal(ctl.admit(req(in1)).ok, true);
  // 带未知字段/空 reason 的 engageStop 兜底 manual
  assert.equal(createMigrationControl({ state: { stage: 3 }, rate: fast }).engageStop('').reason, 'manual');
});

test('版本级暂停：legacy/new/converter 三个维度精确匹配拒放行；resume 生效；快照保留', () => {
  const ctl = createMigrationControl({ rate: fast, now: () => 0, state: { stage: 3 } });
  assert.equal(ctl.admit(req(in1, { converterVersion: 'legacy-6.2-to-v1:1' })).ok, true);
  assert.deepEqual(ctl.pauseVersion('legacyVersion', '6.2.3'), { ok: true, paused: true, kind: 'legacyVersion', version: '6.2.3' });
  assert.equal(ctl.admit(req(in1, { legacyVersion: '6.2.1' })).ok, true, '未被暂停的 6.2.1 照常放行');
  const a = ctl.admit(req(in1, { legacyVersion: '6.2.3' }));
  assert.deepEqual([a.ok, a.why, a.versionKind, a.version], [false, 'version-paused', 'legacyVersion', '6.2.3']);
  ctl.pauseVersion('newVersion', '1.0.1');
  assert.equal(ctl.admit(req(in1, { newVersion: '1.0.1' })).why, 'version-paused');
  assert.equal(ctl.admit(req(in1, { newVersion: '1.0.0' })).ok, true);
  ctl.pauseVersion('converterVersion', 'legacy-6.2-to-v1:1');
  assert.equal(ctl.admit(req(in1, { converterVersion: 'legacy-6.2-to-v1:1' })).why, 'version-paused');
  assert.equal(ctl.admit(req(in1, { converterVersion: 'legacy-6.2-to-v1:2' })).ok, true);
  // 版本暂停先于兼容判定（先判暂停，便于按版本止血）
  ctl.pauseVersion('legacyVersion', '6.1.0');
  assert.equal(ctl.admit(req(in1, { legacyVersion: '6.1.0' })).why, 'version-paused');
  ctl.resumeVersion('legacyVersion', '6.1.0');
  // 非法入参
  assert.deepEqual(ctl.pauseVersion('osFamily', 'win32'), { ok: false, why: 'bad-version' });
  assert.deepEqual(ctl.pauseVersion('legacyVersion', ''), { ok: false, why: 'bad-version' });
  assert.deepEqual(ctl.resumeVersion('legacyVersion', '6.2.3'), { ok: true, resumed: true, kind: 'legacyVersion', version: '6.2.3' });
  assert.equal(ctl.resumeVersion('legacyVersion', '6.2.3').resumed, false);
  assert.equal(ctl.admit(req(in1, { legacyVersion: '6.2.3' })).ok, true);
  // 快照恢复后暂停仍在
  const snap = JSON.parse(JSON.stringify(ctl.exportState()));
  assert.deepEqual(snap.paused.newVersion, ['1.0.1']);
  const revived = createMigrationControl({ rate: fast, now: () => 5000, state: snap });
  assert.equal(revived.admit(req(in1, { newVersion: '1.0.1' })).why, 'version-paused');
  assert.equal(revived.admit(req(in1, { converterVersion: 'legacy-6.2-to-v1:1' })).why, 'version-paused');
  // 其它拒绝不扣令牌
  const c2 = createMigrationControl({ rate: { maxPerMinute: 60, burst: 1 }, now: () => 0, state: { stage: 3 } });
  c2.pauseVersion('legacyVersion', '6.2.9');
  assert.equal(c2.admit(req(in1, { legacyVersion: '6.2.9' })).why, 'version-paused');
  assert.equal(c2.admit(req(in1, { legacyVersion: '6.1.0' })).why, 'incompatible');
  assert.equal(c2.state().rate.tokens, 1);
  assert.equal(c2.admit(req(in1)).ok, true);
  assert.equal(c2.state().rate.tokens, 0);
});

test('限流：令牌桶 burst 放行、超出拒并给 retryAfterMs、按注入时钟补充且不超 burst', () => {
  let now = 0;
  const ctl = createMigrationControl({ rate: { maxPerMinute: 60, burst: 2 }, now: () => now, state: { stage: 3 } });
  assert.deepEqual([ctl.state().rate.maxPerMinute, ctl.state().rate.burst, ctl.state().rate.tokens], [60, 2, 2]);
  assert.equal(ctl.admit(req(in1)).ok, true);
  assert.equal(ctl.admit(req(in1)).ok, true);
  const third = ctl.admit(req(in1));
  assert.deepEqual([third.ok, third.why, third.retryAfterMs], [false, 'rate-limited', 1000]);
  assert.equal(ctl.state().rate.tokens, 0);
  now = 500; // 补半个令牌
  const half = ctl.admit(req(in1));
  assert.deepEqual([half.ok, half.why, half.retryAfterMs], [false, 'rate-limited', 500]);
  now = 1000; // 补满 1 个
  assert.equal(ctl.admit(req(in1)).ok, true);
  assert.equal(ctl.admit(req(in1)).why, 'rate-limited');
  now = 999999; // 长时间后最多回满 burst=2
  assert.equal(ctl.state().rate.tokens <= 2, true);
  assert.equal(ctl.admit(req(in1)).ok, true);
  assert.equal(ctl.admit(req(in1)).ok, true);
  assert.equal(ctl.admit(req(in1)).why, 'rate-limited');
  // 时钟回拨不补令牌、不扣负
  const back = createMigrationControl({ rate: { maxPerMinute: 60, burst: 1 }, now: () => now, state: { stage: 3 } });
  assert.equal(back.admit(req(in1)).ok, true);
  now -= 5000;
  assert.equal(back.admit(req(in1)).why, 'rate-limited');
  assert.equal(back.state().rate.tokens >= 0, true);
  assert.equal(typeof DEFAULT_RATE.maxPerMinute, 'number');
});

test('熔断联动 + 兼容闸：开闸时拒放行且不许升档；冷却后自动尝试关闭；不兼容版本先被兼容闸拦', () => {
  let now = 0;
  const ctl = createMigrationControl({ rate: fast, now: () => now, windowSize: 100, errorRate: 0.05, consecutiveFails: 3 });
  ctl.promote(); ctl.promote(); ctl.promote(); // 100%
  assert.equal(ctl.admit(req(in1)).ok, true);
  ctl.record('fail'); ctl.record('fail');
  assert.equal(ctl.state().breaker.open, false);
  assert.equal(ctl.admit(req(in1)).ok, true);
  ctl.record('fail');
  assert.equal(ctl.state().breaker.open, true);
  const blocked = ctl.admit(req(in1));
  assert.deepEqual([blocked.ok, blocked.why], [false, 'circuit-open']);
  // 升档被熔断拒绝（用另一个还在低档的控制器验证）
  const low = createMigrationControl({ rate: fast, now: () => now, consecutiveFails: 2, windowSize: 100 });
  low.record('fail'); low.record('fail');
  assert.deepEqual([low.promote().ok, low.promote().why], [false, 'circuit-open']);
  assert.equal(low.state().stage, 0);
  // 冷却 1 小时后自动 tryClose → 放行
  now += 3600001;
  const after = ctl.admit(req(in1));
  assert.equal(after.ok, true, JSON.stringify(after));
  assert.equal(ctl.state().breaker.open, false);
  // 兼容闸（兼容矩阵口径复用 migcompat.compatibilityCheck，不改判据）
  const c2 = createMigrationControl({ rate: fast, now: () => 0, state: { stage: 3 } });
  const old = c2.admit(req(in1, { legacyVersion: '6.1.0' }));
  assert.deepEqual([old.ok, old.why, old.action], [false, 'incompatible', 'block']);
  assert.equal(old.reason, compatibilityCheck({ legacyVersion: '6.1.0', newVersion: '1.0.0', osFamily: 'win32', osMajor: 11 }).why);
  assert.equal(c2.admit(req(in1, { legacyVersion: '0.8.5' })).why, 'incompatible');
  const oddOs = c2.admit(req(in1, { osFamily: 'freebsd', osMajor: 13 }));
  assert.deepEqual([oddOs.ok, oddOs.why, oddOs.action], [false, 'incompatible', 'needs-review']);
  assert.equal(c2.admit(req(in1, { legacyVersion: undefined })).why, 'incompatible');
  // 永不抛：坏入参有结构化拒绝
  assert.deepEqual(c2.admit(null), { ok: false, allowed: false, why: 'bad-request' });
  assert.deepEqual(c2.admit('x'), { ok: false, allowed: false, why: 'bad-request' });
  assert.equal(typeof c2.record(undefined).open, 'boolean');
  assert.equal(typeof ctl.exportState(), 'object');
});
