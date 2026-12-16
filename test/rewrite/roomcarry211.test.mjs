import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { growthTrajectories } from '../../src/growth.js';
import { personOf, relationState } from '../../src/interact.js';
import { blindMetrics, meetsThresholds } from '../../src/blindset.js';
import { compressionGate, keepsOldProfile } from '../../src/driftgate.js';
import { planSwap } from '../../src/roomtx.js';
import { CARRYOVER_VERSION, buildRoomCarryover, roomSwapCarryPlan } from '../../src/roomcarry.js';

const TS = '2026-12-16T10:00:00.000Z';
const OLD = '2026-12-16T09:00:00.000Z';
const ev = (seq, id, type, over = {}) => ({
  id, seq, ts: TS, type, body: `${type} ${id}`, refs: [], tags: [],
  source: { kind: 'her', person_id: null }, audience: { kind: 'owner', id: null }, ...over,
});
const judgment = (seq, id, over = {}) => ev(seq, id, 'judgment', { refs: ['m1'], tags: ['stance:adopted'], ...over });
const P = (pid) => ({ audience: { kind: 'person', id: pid }, source: { kind: 'other', person_id: pid } });
const EVENTS = [
  judgment(1, 'j1'),
  ev(2, 'a1', 'action-observed', { refs: ['j1'] }),
  ev(3, 'o1', 'outcome-observed', { refs: ['j1'] }),
  ev(4, 'r1', 'revision', { refs: ['j1'] }),
  ev(10, 'b1', 'boundary-set', P('p1')),
  ev(11, 'r1x', 'rupture-noted', P('p1')),
  ev(12, 'b2', 'boundary-set', P('p2')),
  ev(13, 'b3', 'boundary-acknowledged', { ...P('p1'), refs: ['b1'] }),
  ev(14, 'x1', 'interaction-observed', P('p1')),
];
const JUDGED = [
  { goldHit: true, criticalGoldHit: true, errorRecall: false, provenanceOk: true, typeConfused: false, evidenceFreeAssertion: false, abstained: true, unauthorized: false },
  { goldHit: true, criticalGoldHit: false, errorRecall: true, provenanceOk: true, typeConfused: false, evidenceFreeAssertion: false, abstained: true, unauthorized: false },
  { goldHit: false, criticalGoldHit: false, errorRecall: false, provenanceOk: true, typeConfused: true, evidenceFreeAssertion: false, abstained: false, unauthorized: true },
];
const RUN = { evidenceTraceability: 1, evidenceFreeAssertions: 0, counterevidenceRetention: 0.95 };
const RUN_BAD = { ...RUN, evidenceTraceability: 0.5, autoReviews: [{ model: 'a', scores: { evidenceTraceability: 1 } }, { model: 'b', scores: { evidenceTraceability: 0.2 } }] };
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
deepFreeze(EVENTS);
const revoked = (target) => { const { proxy, revoke } = Proxy.revocable(target, {}); revoke(); return proxy; };

test('buildRoomCarryover: 非数组 → bad-args；空数组 → 空包；版本常量冻结', () => {
  for (const bad of [null, undefined, 'x', 1, {}, new Map(), revoked([])]) {
    assert.deepEqual(buildRoomCarryover(bad), { ok: false, why: 'bad-args' });
  }
  assert.equal(CARRYOVER_VERSION, 'room-carryover:v1');
  assert.deepEqual(buildRoomCarryover([]), {
    ok: true,
    carryover: { version: 'room-carryover:v1', builtAt: null, growth: { items: [], problems: [] }, relations: [], blind: null, drift: null },
  });
  assert.deepEqual(buildRoomCarryover([judgment(1, 'j1')]).carryover.relations, []);
});

test('buildRoomCarryover: growth/relations/blind/drift 与各模块直调一致，now 透传，确定性', () => {
  const opts = deepFreeze({ persons: ['p2', 'p1'], blindJudged: JUDGED, compressRun: RUN, now: TS });
  const out = buildRoomCarryover(EVENTS, opts);
  assert.equal(out.ok, true);
  const c = out.carryover;
  assert.equal(c.version, CARRYOVER_VERSION);
  assert.equal(c.builtAt, TS);
  assert.deepEqual(c.growth, growthTrajectories(EVENTS));
  assert.equal(c.growth.items.length, 1);
  assert.deepEqual(c.growth.items[0].judgment, { id: 'j1', seq: 1, stance: 'adopted', refs: ['m1'] });
  assert.equal(c.growth.items[0].pending, false);
  assert.deepEqual(c.relations, [
    { personId: 'p2', state: relationState(EVENTS, { personId: 'p2' }) },
    { personId: 'p1', state: relationState(EVENTS, { personId: 'p1' }) },
  ]);
  assert.equal(c.relations[0].state.personId, 'p2');
  assert.equal(c.relations[1].state.personId, 'p1');
  const metrics = blindMetrics(JUDGED);
  assert.deepEqual(c.blind, { metrics, verdict: meetsThresholds(metrics) });
  assert.deepEqual(c.blind.verdict, meetsThresholds(metrics));
  assert.deepEqual(c.drift, { gate: compressionGate(RUN), keepsOldProfile: keepsOldProfile(RUN) });
  assert.equal(c.drift.gate.accept, true);
  assert.equal(c.drift.keepsOldProfile, false);
  assert.deepEqual(buildRoomCarryover(EVENTS, { ...opts, now: TS }), out);
  // 坏 run：gate 拒且保留旧画像
  const badRun = buildRoomCarryover(EVENTS, { compressRun: RUN_BAD }).carryover.drift;
  assert.deepEqual(badRun, { gate: compressionGate(RUN_BAD), keepsOldProfile: keepsOldProfile(RUN_BAD) });
  assert.equal(badRun.gate.accept, false);
  assert.equal(badRun.keepsOldProfile, true);
});

test('buildRoomCarryover: persons 缺省由 personOf 去重保序推出；未给 judged/run → null；坏 opts 忽略不抛', () => {
  const c = buildRoomCarryover(EVENTS).carryover;
  const inferred = [];
  for (const e of EVENTS) { const p = personOf(e); if (p && !inferred.includes(p)) inferred.push(p); }
  assert.deepEqual(inferred, ['p1', 'p2']);
  assert.deepEqual(c.relations.map((r) => r.personId), ['p1', 'p2']);
  assert.deepEqual(c.relations, [
    { personId: 'p1', state: relationState(EVENTS, { personId: 'p1' }) },
    { personId: 'p2', state: relationState(EVENTS, { personId: 'p2' }) },
  ]);
  assert.equal(c.blind, null);
  assert.equal(c.drift, null);
  assert.equal(c.builtAt, null);
  for (const weirdPersons of ['p1', [], [1], [' '], revoked(['p1'])]) {
    const w = buildRoomCarryover(EVENTS, { persons: weirdPersons, blindJudged: 'x', compressRun: [1], now: 123 });
    assert.equal(w.ok, true);
    assert.deepEqual(w.carryover.relations.map((r) => r.personId), ['p1', 'p2']);
    assert.equal(w.carryover.blind, null);
    assert.equal(w.carryover.drift, null);
    assert.equal(w.carryover.builtAt, 123);
  }
  const boomOpts = {
    get persons() { throw new Error('boom'); }, get blindJudged() { throw new Error('boom'); },
    get compressRun() { throw new Error('boom'); }, get now() { throw new Error('boom'); },
  };
  const b = buildRoomCarryover(EVENTS, boomOpts);
  assert.equal(b.ok, true);
  assert.deepEqual(b.carryover.relations.map((r) => r.personId), ['p1', 'p2']);
  assert.equal(b.carryover.blind, null);
  assert.equal(b.carryover.drift, null);
  assert.equal(b.carryover.builtAt, null);
  assert.equal(buildRoomCarryover(EVENTS, null).ok, true);
  assert.equal(buildRoomCarryover(EVENTS, 'x').ok, true);
  assert.deepEqual(buildRoomCarryover(EVENTS, { persons: ['p1', 'p1'] }).carryover.relations.map((r) => r.personId), ['p1']);
});

test('roomSwapCarryPlan: 成功 → plan 与 planSwap 一致 + carryover；不改入参', () => {
  const rows = deepFreeze([{ scope: 'group:g', sessionId: 's1', state: 'active', epoch: 1, updatedAt: OLD }]);
  const input = deepFreeze({
    rows, scope: 'group:g', fromSessionId: 's1', toSessionId: 's2', epoch: 2, now: TS,
    events: EVENTS, opts: { blindJudged: JUDGED, compressRun: RUN },
  });
  const out = roomSwapCarryPlan(input);
  const plan = planSwap({ rows, scope: 'group:g', fromSessionId: 's1', toSessionId: 's2', epoch: 2, now: TS });
  assert.equal(plan.ok, true);
  assert.equal(out.ok, true);
  assert.deepEqual(out.plan, plan);
  assert.deepEqual(out.plan.steps.map((x) => `${x.op}:${x.state}`), ['retire:retiring', 'provision:provisioning', 'activate:active']);
  assert.equal(out.plan.rows.length, 2);
  assert.deepEqual(out.carryover, buildRoomCarryover(EVENTS, { ...input.opts, now: TS }).carryover);
  assert.equal(out.carryover.builtAt, TS);
  assert.deepEqual(out.carryover.relations.map((r) => r.personId), ['p1', 'p2']);
  assert.equal(out.carryover.blind.metrics.n, JUDGED.length);
});

test('roomSwapCarryPlan: planSwap 失败原样返回无 carryover；events 坏 → carryover-failed 无 plan；坏参不抛', () => {
  const rows = [{ scope: 'group:g', sessionId: 's1', state: 'active', epoch: 1, updatedAt: OLD }];
  const swapIn = (over = {}) => ({
    rows, scope: 'group:g', fromSessionId: 's1', toSessionId: 's2', epoch: 2, now: TS,
    events: EVENTS, opts: { now: 'ignored' }, ...over,
  });
  const cas = roomSwapCarryPlan(swapIn({ fromSessionId: 'zz' }));
  assert.deepEqual(cas, { ok: false, why: 'cas-conflict', active: 's1' });
  assert.equal('carryover' in cas, false);
  assert.equal('plan' in cas, false);
  const stale = roomSwapCarryPlan(swapIn({ epoch: 1 }));
  assert.deepEqual(stale, planSwap({ rows, scope: 'group:g', fromSessionId: 's1', toSessionId: 's2', epoch: 1, now: TS }));
  assert.equal(stale.why, 'stale-epoch');
  for (const badEvents of [null, undefined, 'x', {}, 1]) {
    const r = roomSwapCarryPlan(swapIn({ events: badEvents }));
    assert.deepEqual(r, { ok: false, why: 'carryover-failed' });
    assert.equal('plan' in r, false);
    assert.equal('carryover' in r, false);
  }
  const boomEvents = { ...swapIn(), get events() { throw new Error('boom'); } };
  assert.deepEqual(roomSwapCarryPlan(boomEvents), { ok: false, why: 'carryover-failed' });
  for (const bad of [null, undefined, 'x', 1, [], {}, { rows: 'x', scope: 'group:g', fromSessionId: 's1', toSessionId: 's2', epoch: 2 }]) {
    let r;
    assert.doesNotThrow(() => { r = roomSwapCarryPlan(bad); });
    assert.equal(r.ok, false);
  }
  assert.equal(roomSwapCarryPlan({ ...swapIn(), scope: '' }).why, 'bad-args');
});

test('静态/隔离: 不写盘/不联网/不 spawn/不重算指标，只调既有模块，净增 ≤300', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(here, '../../src/roomcarry.js'), 'utf8');
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['./growth.js', './interact.js', './blindset.js', './driftgate.js', './roomtx.js']);
  for (const bad of ['node:fs', 'node:child_process', 'node:net', 'node:http', 'writeFile', 'spawn', 'fetch(', 'Math.random', 'Date.now', 'new Date', 'setTimeout']) {
    assert.equal(src.includes(bad), false, bad);
  }
  for (const name of ['recallAt5', 'criticalRecallAt5', 'provenanceAccuracy', 'unauthorizedCount', 'evidenceTraceability', 'counterevidenceRetention', 'boundary-set', 'rupture-noted', 'judgment']) {
    assert.equal(src.includes(name), false, name);
  }
  for (const call of ['growthTrajectories(', 'personOf(', 'relationState(', 'blindMetrics(', 'meetsThresholds(', 'compressionGate(', 'keepsOldProfile(', 'planSwap(']) {
    assert.ok(src.includes(call), call);
  }
  assert.ok(/export const CARRYOVER_VERSION = 'room-carryover:v1'/.test(src));
  assert.ok(/export function buildRoomCarryover/.test(src));
  assert.ok(/export function roomSwapCarryPlan/.test(src));
  const count = (s) => s.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length;
  assert.ok(count(src) + count(self) <= 300, `net=${count(src) + count(self)}`);
});
