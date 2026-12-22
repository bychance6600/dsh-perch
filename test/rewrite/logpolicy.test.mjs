import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOG_POLICY, SECURE_LOG_MODES, LOG_POLICY_REASONS,
  resolveLogPolicy, rotatePlan, retentionVerdict,
} from '../../src/logpolicy.js';

const DEFAULTS = { mode: 0o600, encrypt: true, maxBytes: 10485760, maxFiles: 5, retentionDays: 30 };
const RESOLVED = (policy, reasons) => ({ ok: true, policy, reasons });
const ROTATE_BAD = { ok: false, rotate: false, keepFiles: null, reason: 'bad-input' };
const RET_BAD = { ok: false, expired: false, reason: 'bad-input' };
const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v !== null && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};
const revoked = () => {
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  return proxy;
};

test('logpolicy 常量冻结且值对', () => {
  assert.deepEqual(DEFAULT_LOG_POLICY, DEFAULTS);
  assert.deepEqual([...SECURE_LOG_MODES], [0o600, 0o400]);
  assert.deepEqual([...LOG_POLICY_REASONS], ['bad-mode', 'encrypt-off', 'bad-maxBytes', 'bad-maxFiles', 'bad-retentionDays']);
  assert.equal(Object.isFrozen(DEFAULT_LOG_POLICY), true);
  assert.equal(Object.isFrozen(SECURE_LOG_MODES), true);
  assert.equal(Object.isFrozen(LOG_POLICY_REASONS), true);
  assert.throws(() => { DEFAULT_LOG_POLICY.mode = 0o644; }, TypeError);
  assert.throws(() => { SECURE_LOG_MODES.push(0o644); }, TypeError);
  assert.throws(() => { LOG_POLICY_REASONS.pop(); }, TypeError);
  assert.equal(Object.keys(DEFAULT_LOG_POLICY).length, 5);
});

test('resolveLogPolicy 缺省与合法值', () => {
  const a = resolveLogPolicy();
  const b = resolveLogPolicy({});
  assert.deepEqual(a, RESOLVED(DEFAULTS, []));
  assert.deepEqual(b, RESOLVED(DEFAULTS, []));
  assert.notEqual(a.policy, DEFAULT_LOG_POLICY);
  assert.notEqual(a.policy, b.policy);
  assert.deepEqual(Object.keys(a.policy), ['mode', 'encrypt', 'maxBytes', 'maxFiles', 'retentionDays']);
  for (const mode of [0o600, 0o400]) {
    const r = resolveLogPolicy({ mode });
    assert.deepEqual(r, RESOLVED({ ...DEFAULTS, mode }, []));
  }
  const full = { mode: 0o400, encrypt: true, maxBytes: 1024, maxFiles: 2, retentionDays: 7 };
  assert.deepEqual(resolveLogPolicy(full), RESOLVED({ ...full }, []));
});

test('resolveLogPolicy 坏字段回落缺省并按序全列 reasons', () => {
  const bad = [
    [{ mode: 0o644 }, ['bad-mode'], {}],
    [{ mode: 0o640 }, ['bad-mode'], {}],
    [{ mode: 0o000 }, ['bad-mode'], {}],
    [{ mode: '600' }, ['bad-mode'], {}],
    [{ mode: '0600' }, ['bad-mode'], {}],
    [{ mode: 0o400 }, [], { mode: 0o400 }],
    [{ encrypt: false }, ['encrypt-off'], {}],
    [{ encrypt: 1 }, ['encrypt-off'], {}],
    [{ encrypt: 'true' }, ['encrypt-off'], {}],
    [{ maxBytes: 0 }, ['bad-maxBytes'], {}],
    [{ maxBytes: -1 }, ['bad-maxBytes'], {}],
    [{ maxBytes: 1.5 }, ['bad-maxBytes'], {}],
    [{ maxBytes: NaN }, ['bad-maxBytes'], {}],
    [{ maxBytes: Infinity }, ['bad-maxBytes'], {}],
    [{ maxBytes: '100' }, ['bad-maxBytes'], {}],
    [{ maxBytes: 1 }, [], { maxBytes: 1 }],
    [{ maxFiles: 0 }, ['bad-maxFiles'], {}],
    [{ maxFiles: -1 }, ['bad-maxFiles'], {}],
    [{ maxFiles: 2.5 }, ['bad-maxFiles'], {}],
    [{ maxFiles: '2' }, ['bad-maxFiles'], {}],
    [{ retentionDays: 0 }, ['bad-retentionDays'], {}],
    [{ retentionDays: -1 }, ['bad-retentionDays'], {}],
    [{ retentionDays: 1.5 }, ['bad-retentionDays'], {}],
    [{ retentionDays: '30' }, ['bad-retentionDays'], {}],
    [
      { retentionDays: 1.5, maxFiles: -1, encrypt: false, maxBytes: 0, mode: 0o644 },
      [...LOG_POLICY_REASONS],
      {},
    ],
    [
      { mode: 0o400, encrypt: false, maxBytes: 1024, maxFiles: 0, retentionDays: 7 },
      ['encrypt-off', 'bad-maxFiles'],
      { mode: 0o400, encrypt: true, maxBytes: 1024, maxFiles: 5, retentionDays: 7 },
    ],
  ];
  for (const [input, reasons, over] of bad) {
    const r = resolveLogPolicy(input);
    assert.equal(r.ok, true);
    assert.deepEqual(r.reasons, reasons);
    assert.deepEqual(r.policy, { ...DEFAULTS, ...over });
    assert.equal(r.reasons.some((x) => !LOG_POLICY_REASONS.includes(x)), false);
  }
});

test('resolveLogPolicy 坏输入', () => {
  for (const input of [null, [], ['x'], '600', 42, true, false, () => {}, new Date(), new Map(), Symbol('s'), 10n]) {
    assert.deepEqual(resolveLogPolicy(input), { ok: false, policy: null, reasons: ['bad-input'] });
  }
  const noProto = Object.create(null);
  noProto.mode = 0o400;
  assert.deepEqual(resolveLogPolicy(noProto), RESOLVED({ ...DEFAULTS, mode: 0o400 }, []));
});

test('resolveLogPolicy 稀疏/getter 抛错/撤销 Proxy/冻结不抛不改入参', () => {
  const sparse = {};
  sparse.mode = undefined;
  sparse.maxBytes = undefined;
  assert.deepEqual(resolveLogPolicy(sparse), RESOLVED(DEFAULTS, []));
  assert.deepEqual(resolveLogPolicy(revoked()), { ok: false, policy: null, reasons: ['bad-input'] });
  const throwing = Object.freeze({
    get mode() { throw new Error('boom'); },
    get encrypt() { throw new Error('boom'); },
    get maxBytes() { throw new Error('boom'); },
    get maxFiles() { throw new Error('boom'); },
    get retentionDays() { throw new Error('boom'); },
  });
  assert.deepEqual(resolveLogPolicy(throwing), RESOLVED(DEFAULTS, []));
  const getterBad = { get encrypt() { return false; }, get maxFiles() { return -1; } };
  assert.deepEqual(resolveLogPolicy(getterBad), RESOLVED(DEFAULTS, ['encrypt-off', 'bad-maxFiles']));

  const input = deepFreeze({ mode: 0o400, encrypt: true, maxBytes: 1024, maxFiles: 2, retentionDays: 7 });
  const snap = JSON.stringify(input);
  const r1 = resolveLogPolicy(input);
  const r2 = resolveLogPolicy(input);
  assert.deepEqual(r1, r2);
  assert.equal(JSON.stringify(input), snap);
  r1.policy.mode = 0o644;
  assert.equal(r2.policy.mode, 0o400);
  assert.equal(DEFAULT_LOG_POLICY.mode, 0o600);
});

test('rotatePlan 阈值/策略形态/不改入参', () => {
  assert.deepEqual(rotatePlan({ size: 10485761 }), { ok: true, rotate: true, keepFiles: 5, reason: null });
  assert.deepEqual(rotatePlan({ size: 10485760 }), { ok: true, rotate: false, keepFiles: 5, reason: null });
  assert.deepEqual(rotatePlan({ size: 0 }), { ok: true, rotate: false, keepFiles: 5, reason: null });
  assert.deepEqual(rotatePlan({ size: 10485761 }, DEFAULT_LOG_POLICY), { ok: true, rotate: true, keepFiles: 5, reason: null });

  const raw = deepFreeze({ maxBytes: 100, maxFiles: 2 });
  assert.deepEqual(rotatePlan({ size: 101 }, raw), { ok: true, rotate: true, keepFiles: 2, reason: null });
  assert.deepEqual(rotatePlan({ size: 100 }, raw), { ok: true, rotate: false, keepFiles: 2, reason: null });
  assert.deepEqual(raw, { maxBytes: 100, maxFiles: 2 });

  const resolved = resolveLogPolicy({ maxBytes: 100, maxFiles: 2 });
  assert.deepEqual(rotatePlan({ size: 101 }, resolved), { ok: true, rotate: true, keepFiles: 2, reason: null });
  assert.deepEqual(rotatePlan({ size: 100 }, resolved), { ok: true, rotate: false, keepFiles: 2, reason: null });

  assert.deepEqual(rotatePlan({ size: 101 }, { maxBytes: 0, maxFiles: 0 }), { ok: true, rotate: false, keepFiles: 5, reason: null });
  assert.deepEqual(rotatePlan({ size: 10485761 }, null), { ok: true, rotate: true, keepFiles: 5, reason: null });
  assert.deepEqual(rotatePlan({ size: 10485761 }, revoked()), { ok: true, rotate: true, keepFiles: 5, reason: null });

  const input = deepFreeze({ size: 5 });
  assert.deepEqual(rotatePlan(input, raw), rotatePlan(input, raw));
  assert.deepEqual(input, { size: 5 });
  assert.equal('score' in rotatePlan(input), false);
});

test('rotatePlan 坏输入', () => {
  const cases = [
    { size: 'x' }, { size: '5' }, { size: NaN }, { size: -1 }, { size: -0.5 },
    { size: Infinity }, { size: -Infinity }, { size: null }, { size: undefined }, {},
    null, undefined, [], ['5'], 'x', 5, true,
  ];
  for (const input of cases) assert.deepEqual(rotatePlan(input, { maxBytes: 100 }), ROTATE_BAD, String(input));
  assert.deepEqual(rotatePlan(revoked()), ROTATE_BAD);
  const throwing = Object.freeze({ get size() { throw new Error('boom'); } });
  assert.deepEqual(rotatePlan(throwing), ROTATE_BAD);
  const throwingPolicy = Object.freeze({ get maxBytes() { throw new Error('boom'); } });
  assert.deepEqual(rotatePlan({ size: 10485761 }, throwingPolicy), { ok: true, rotate: true, keepFiles: 5, reason: null });
});

test('retentionVerdict 阈值/策略形态/不改入参', () => {
  assert.deepEqual(retentionVerdict({ ageDays: 31 }), { ok: true, expired: true, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 30 }), { ok: true, expired: false, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 0 }), { ok: true, expired: false, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 31 }, DEFAULT_LOG_POLICY), { ok: true, expired: true, reason: null });

  const raw = deepFreeze({ retentionDays: 7 });
  assert.deepEqual(retentionVerdict({ ageDays: 8 }, raw), { ok: true, expired: true, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 7 }, raw), { ok: true, expired: false, reason: null });
  const resolved = resolveLogPolicy({ retentionDays: 7 });
  assert.deepEqual(retentionVerdict({ ageDays: 8 }, resolved), { ok: true, expired: true, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 8 }, { retentionDays: 0 }), { ok: true, expired: false, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 31 }, null), { ok: true, expired: true, reason: null });
  assert.deepEqual(retentionVerdict({ ageDays: 8 }, { retentionDays: 7, reasons: [] }), { ok: true, expired: true, reason: null });

  const input = deepFreeze({ ageDays: 5 });
  assert.deepEqual(retentionVerdict(input, raw), retentionVerdict(input, raw));
  assert.deepEqual(input, { ageDays: 5 });
  assert.equal('score' in retentionVerdict(input), false);
});

test('retentionVerdict 坏输入', () => {
  const cases = [
    { ageDays: '5' }, { ageDays: 'x' }, { ageDays: NaN }, { ageDays: -1 }, { ageDays: -0.5 },
    { ageDays: Infinity }, { ageDays: -Infinity }, { ageDays: null }, { ageDays: undefined }, {},
    null, undefined, [], ['5'], 'x', 5, true,
  ];
  for (const input of cases) assert.deepEqual(retentionVerdict(input, { retentionDays: 7 }), RET_BAD, String(input));
  assert.deepEqual(retentionVerdict(revoked()), RET_BAD);
  const throwing = Object.freeze({ get ageDays() { throw new Error('boom'); } });
  assert.deepEqual(retentionVerdict(throwing), RET_BAD);
  const throwingPolicy = Object.freeze({ get retentionDays() { throw new Error('boom'); } });
  assert.deepEqual(retentionVerdict({ ageDays: 31 }, throwingPolicy), { ok: true, expired: true, reason: null });
});

test('logpolicy 输出形状固定且无 score', () => {
  assert.deepEqual(Object.keys(resolveLogPolicy({})), ['ok', 'policy', 'reasons']);
  assert.deepEqual(Object.keys(resolveLogPolicy({ mode: 0o644 }).policy), ['mode', 'encrypt', 'maxBytes', 'maxFiles', 'retentionDays']);
  assert.deepEqual(Object.keys(rotatePlan({ size: 1 })), ['ok', 'rotate', 'keepFiles', 'reason']);
  assert.deepEqual(Object.keys(retentionVerdict({ ageDays: 1 })), ['ok', 'expired', 'reason']);
  assert.equal('score' in resolveLogPolicy({}), false);
  assert.equal('score' in resolveLogPolicy({ mode: 0o644 }).policy, false);
});
