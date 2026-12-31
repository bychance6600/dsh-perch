import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OWN_TURN_PREFIX, OWN_TURN_OPTIONS, NUDGE_PATTERNS, CANDIDATE_KINDS, NO_CANDIDATE_REASONS,
  OWN_TURN_EVENTS, SCHEDULER_MAY_CREATE_INTENTION, OWN_TURN_DELIVERY_TARGET, DEFAULT_MAX_CANDIDATES,
  dedupeAllow, selectWakeContext, buildOwnTurnContent, classifyNoCandidate, makeWakeEvent, ownTurnDelivery,
} from '../../src/ownturn.js';
import { leaveVerdict } from '../../src/speechgate.js';

const revoked = () => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; };
const badProxy = () => new Proxy({}, { get() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, has() { throw new Error('boom'); } });
const throwing = (...keys) => { const o = {}; for (const k of keys) Object.defineProperty(o, k, { get() { throw new Error('boom'); }, enumerable: true }); return o; };
const deepFreeze = (o) => { Object.freeze(o); for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v); return o; };
const BAD = [null, undefined, 'x', 42, true, [], () => {}, revoked(), badProxy(), new Array(4)];
const hasScore = (v) => (v && typeof v === 'object') && ('score' in v || Object.values(v).some(hasScore));
const snap = (v) => JSON.stringify(v);
const KIND_LIST = ['open-plan', 'ongoing-interest', 'open-question', 'recent-relationship-event', 'expressed-intention'];
const BAD_SELECT = { ok: false, selected: null, refs: null, reason: 'bad-input' };
const cands = () => [
  { kind: 'open-plan', ref: 'plan:1' },
  { kind: 'ongoing-interest', ref: 'int:1' },
  { kind: 'open-plan', ref: 'plan:2', state: 'closed' },
  { kind: 'bad', ref: 'x' },
  { kind: 'open-question' },
];

test('常量：冻结、值、禁催/五类/四态/三事件/F5 目标', () => {
  assert.equal(OWN_TURN_PREFIX, '这一轮是你自己的。');
  assert.deepEqual([...OWN_TURN_OPTIONS], ['her_say', 'her_recall', 'write_reflect', 'look', 'nothing']);
  assert.deepEqual([...NUDGE_PATTERNS], ['你该说话了', '必须说话', '快说点什么', '必须开口', '必须完成', '必须回应']);
  assert.deepEqual([...CANDIDATE_KINDS], KIND_LIST);
  assert.deepEqual([...NO_CANDIDATE_REASONS], ['no-current-intention', 'not-suitable', 'scheduler-not-triggered', 'technical-failure']);
  assert.deepEqual([...OWN_TURN_EVENTS], ['wake-opportunity', 'wake-context-selected', 'wake-outcome']);
  assert.equal(SCHEDULER_MAY_CREATE_INTENTION, false);
  assert.equal(OWN_TURN_DELIVERY_TARGET, 'owner-qq-private');
  assert.equal(DEFAULT_MAX_CANDIDATES, 3);
  for (const a of [OWN_TURN_OPTIONS, NUDGE_PATTERNS, CANDIDATE_KINDS, NO_CANDIDATE_REASONS, OWN_TURN_EVENTS]) assert.ok(Object.isFrozen(a));
});
test('dedupeAllow：去重窗口 + two 例外 + 坏输入', () => {
  assert.equal(dedupeAllow({ ref: 'plan:1', recentSelectedRefs: ['plan:1'] }), false);
  assert.equal(dedupeAllow({ ref: 'plan:1', recentSelectedRefs: ['plan:1'], newExperience: true }), true);
  assert.equal(dedupeAllow({ ref: 'plan:1', recentSelectedRefs: ['plan:1'], explicitContinue: true }), true);
  assert.equal(dedupeAllow({ ref: 'plan:2', recentSelectedRefs: ['plan:1'] }), true);
  assert.equal(dedupeAllow({ ref: 'plan:1', recentSelectedRefs: 'plan:1' }), true);
  assert.equal(dedupeAllow({ ref: 'plan:1', recentSelectedRefs: ['plan:1'], newExperience: 'true', explicitContinue: 1 }), false);
  for (const bad of [...BAD, {}, { ref: '' }, { ref: 5 }, { ref: null }]) {
    assert.doesNotThrow(() => dedupeAllow(bad));
    assert.equal(dedupeAllow(bad), false);
  }
  assert.equal(dedupeAllow(throwing('ref')), false);
  const tRef = throwing('recentSelectedRefs'); tRef.ref = 'plan:1';
  assert.equal(dedupeAllow(tRef), true);
  const tNew = throwing('newExperience', 'recentSelectedRefs'); tNew.ref = 'plan:1';
  assert.equal(dedupeAllow(tNew), true);
  const src = deepFreeze({ ref: 'plan:1', recentSelectedRefs: ['plan:1'], newExperience: false });
  assert.equal(dedupeAllow(src), false);
  assert.equal(snap(src), '{"ref":"plan:1","recentSelectedRefs":["plan:1"],"newExperience":false}');
});
test('selectWakeContext：候选过滤/去重窗口四态/上限/空回合', () => {
  const r = selectWakeContext({ candidates: cands() });
  assert.deepEqual(r, {
    ok: true,
    selected: [{ kind: 'open-plan', ref: 'plan:1' }, { kind: 'ongoing-interest', ref: 'int:1' }],
    refs: ['plan:1', 'int:1'], reason: 'candidates',
  });
  assert.deepEqual(selectWakeContext({ candidates: [] }), { ok: true, selected: [], refs: [], reason: 'no-candidate' });
  const dedup = selectWakeContext({ candidates: cands(), recentSelectedRefs: ['plan:1'] });
  assert.deepEqual(dedup.selected, [{ kind: 'ongoing-interest', ref: 'int:1' }]);
  assert.deepEqual(dedup.refs, ['int:1']);
  assert.equal(dedup.reason, 'candidates');
  assert.deepEqual(selectWakeContext({ candidates: cands(), recentSelectedRefs: ['plan:1'], newExperience: true }).refs, ['plan:1', 'int:1']);
  assert.deepEqual(selectWakeContext({ candidates: [{ kind: 'open-plan', ref: 'plan:9', state: 'pending-reconfirm' }], recentSelectedRefs: ['plan:9'] }).refs, ['plan:9'], '待重新确认的计划不被历史去重跳过');
  assert.deepEqual(selectWakeContext({ candidates: cands(), recentSelectedRefs: ['plan:1'], explicitContinue: true }).refs, ['plan:1', 'int:1']);
  assert.deepEqual(selectWakeContext({ candidates: cands(), maxCandidates: 1 }).refs, ['plan:1']);
  const allKinds = KIND_LIST.map((kind, i) => ({ kind, ref: 'r' + i }));
  assert.equal(selectWakeContext({ candidates: allKinds }).selected.length, 3);
  assert.equal(selectWakeContext({ candidates: allKinds, maxCandidates: 5 }).selected.length, 5);
  for (const bad of [0, -1, 1.5, '2', null, NaN, Infinity, undefined]) {
    assert.equal(selectWakeContext({ candidates: allKinds, maxCandidates: bad }).selected.length, 3);
  }
  const closed = selectWakeContext({ candidates: [
    { kind: 'open-plan', ref: 'p', state: 'closed' }, null, 3, 'x', { kind: 'open-question' }, { kind: 'open-plan', ref: '' }, { kind: 'open-plan', ref: 7 },
  ] });
  assert.deepEqual(closed, { ok: true, selected: [], refs: [], reason: 'no-candidate' });
  assert.equal(selectWakeContext({ candidates: [{ kind: 'open-plan', ref: 'p', state: 'open' }, { kind: 'open-plan', ref: 'q', state: 'paused' }] }).selected.length, 2);
  const sparse = new Array(3); sparse[1] = { kind: 'open-plan', ref: 'p' };
  assert.deepEqual(selectWakeContext({ candidates: sparse }).refs, ['p']);
  for (const c of [undefined, null, 'x', {}, 3]) assert.deepEqual(selectWakeContext({ candidates: c }), BAD_SELECT);
  for (const bad of BAD) {
    assert.doesNotThrow(() => selectWakeContext(bad));
    assert.deepEqual(selectWakeContext(bad), BAD_SELECT);
  }
  assert.deepEqual(selectWakeContext(throwing('candidates')), BAD_SELECT);
  assert.deepEqual(selectWakeContext(throwing('maxCandidates', 'candidates', 'recentSelectedRefs')).ok, false);
  const src = [{ kind: 'open-plan', ref: 'p1' }];
  const out = selectWakeContext({ candidates: src });
  assert.notEqual(out.selected, src);
  assert.notEqual(out.selected[0], src[0]);
  src[0].ref = 'mutated'; src.push({ kind: 'open-plan', ref: 'p2' });
  assert.deepEqual(out.refs, ['p1']);
  const frozen = selectWakeContext(deepFreeze({ candidates: deepFreeze(cands()), recentSelectedRefs: deepFreeze(['plan:1']) }));
  assert.deepEqual(frozen.refs, ['int:1']);
  const a = selectWakeContext({ candidates: cands() }); const b = selectWakeContext({ candidates: cands() });
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.selected, b.selected);
});
test('buildOwnTurnContent：只给 prefix + 事实、禁催', () => {
  const r = buildOwnTurnContent({ context: '可选：旧事 plan:1' });
  assert.deepEqual(r, { ok: true, content: OWN_TURN_PREFIX + '\n可选：旧事 plan:1', reason: null });
  for (const empty of [{}, { context: undefined }, { context: null }, { context: '' }]) {
    assert.deepEqual(buildOwnTurnContent(empty), { ok: true, content: OWN_TURN_PREFIX, reason: null });
  }
  for (const nudge of ['你该说话了', '必须说话', '快说点什么', '必须开口', '必须完成', '必须回应']) {
    assert.deepEqual(buildOwnTurnContent({ context: '可选：' + nudge }), { ok: false, content: null, reason: 'nudge-not-allowed' });
  }
  for (const bad of [123, true, [], {}]) {
    assert.deepEqual(buildOwnTurnContent({ context: bad }), { ok: false, content: null, reason: 'bad-context' });
  }
  for (const bad of BAD.filter((x) => x !== undefined)) {
    assert.deepEqual(buildOwnTurnContent(bad), { ok: false, content: null, reason: 'bad-input' });
  }
  const frozenIn = deepFreeze({ context: '可选：旧事 plan:1' });
  const frozen = buildOwnTurnContent(frozenIn);
  assert.equal(frozen.ok, true);
  assert.equal(snap(frozenIn), '{"context":"可选：旧事 plan:1"}');
  assert.equal(frozen.content.includes('必须完成'), false);
  assert.equal(frozen.content.includes('必须回应'), false);
  assert.deepEqual(buildOwnTurnContent(throwing('context')), { ok: false, content: null, reason: 'bad-input' });
  const a = buildOwnTurnContent({ context: 'x' }); const b = buildOwnTurnContent({ context: 'x' });
  assert.deepEqual(a, b); assert.notEqual(a, b);
});
test('classifyNoCandidate：四态 + 固定顺序 + 坏输入', () => {
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: true, suitable: true, technicalFailed: true }), 'technical-failure');
  assert.equal(classifyNoCandidate({ schedulerTriggered: false, technicalFailed: true }), 'technical-failure');
  assert.equal(classifyNoCandidate({ schedulerTriggered: false }), 'scheduler-not-triggered');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: false }), 'no-current-intention');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: false, suitable: false }), 'no-current-intention');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: true, suitable: false }), 'not-suitable');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: true, suitable: true }), null);
  assert.equal(classifyNoCandidate({ schedulerTriggered: 'true', hasCandidates: true, suitable: true }), 'scheduler-not-triggered');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: 'true', suitable: true }), 'no-current-intention');
  assert.equal(classifyNoCandidate({ schedulerTriggered: true, hasCandidates: true, suitable: 'true' }), 'not-suitable');
  assert.equal(classifyNoCandidate({}), 'scheduler-not-triggered');
  assert.equal(classifyNoCandidate(deepFreeze({ schedulerTriggered: true, hasCandidates: true, suitable: false })), 'not-suitable');
  for (const bad of BAD) {
    assert.doesNotThrow(() => classifyNoCandidate(bad));
    assert.equal(classifyNoCandidate(bad), 'technical-failure');
  }
  const tH = throwing('hasCandidates'); tH.schedulerTriggered = true;
  const tS = throwing('suitable'); tS.schedulerTriggered = true; tS.hasCandidates = true;
  for (const x of [throwing('technicalFailed'), throwing('schedulerTriggered'), tH, tS]) {
    assert.equal(classifyNoCandidate(x), 'technical-failure');
  }
});
test('makeWakeEvent：三事件、拒 intention-created、refs 拷贝与归一', () => {
  const refs = ['plan:1'];
  const r = makeWakeEvent({ type: 'wake-opportunity', triggerReason: 'schedule', candidateRefs: refs, outcome: null, deliveryStatus: null });
  assert.deepEqual(r, {
    ok: true,
    event: { kind: 'wake-event', type: 'wake-opportunity', triggerReason: 'schedule', candidateRefs: ['plan:1'], outcome: null, deliveryStatus: null },
    reason: null,
  });
  assert.notEqual(r.event.candidateRefs, refs);
  refs.push('x');
  assert.deepEqual(r.event.candidateRefs, ['plan:1']);
  for (const type of ['wake-context-selected', 'wake-outcome']) {
    assert.equal(makeWakeEvent({ type, triggerReason: 'schedule' }).ok, true);
  }
  for (const type of ['intention-created', 'x', '', 123, null, undefined]) {
    assert.deepEqual(makeWakeEvent({ type, triggerReason: 'schedule' }), { ok: false, event: null, reason: 'bad-type' });
  }
  for (const tr of ['', 123, null, undefined]) {
    assert.deepEqual(makeWakeEvent({ type: 'wake-opportunity', triggerReason: tr }), { ok: false, event: null, reason: 'bad-trigger' });
  }
  const e = makeWakeEvent({ type: 'wake-outcome', triggerReason: 'schedule', candidateRefs: ['plan:1', 5, null, {}, 'int:1'], outcome: 'empty', deliveryStatus: 'delivered' });
  assert.deepEqual(e.event.candidateRefs, ['plan:1', 'int:1']);
  assert.equal(e.event.outcome, 'empty');
  assert.equal(e.event.deliveryStatus, 'delivered');
  assert.deepEqual(
    makeWakeEvent({ type: 'wake-outcome', triggerReason: 'schedule', candidateRefs: 'x', outcome: 123, deliveryStatus: 7 }).event,
    { kind: 'wake-event', type: 'wake-outcome', triggerReason: 'schedule', candidateRefs: [], outcome: null, deliveryStatus: null },
  );
  for (const bad of BAD) assert.deepEqual(makeWakeEvent(bad), { ok: false, event: null, reason: 'bad-input' });
  assert.doesNotThrow(() => makeWakeEvent({ type: 'wake-outcome', triggerReason: 'schedule', candidateRefs: throwing('0'), outcome: throwing('x') }));
  const frozenIn = deepFreeze({ type: 'wake-opportunity', triggerReason: 'schedule', candidateRefs: ['plan:1'], outcome: null, deliveryStatus: null });
  const a = makeWakeEvent(frozenIn); const b = makeWakeEvent(frozenIn);
  assert.deepEqual(a, b); assert.notEqual(a, b);
  assert.notEqual(a.event, b.event); assert.notEqual(a.event.candidateRefs, b.event.candidateRefs);
  assert.equal(snap(frozenIn), '{"type":"wake-opportunity","triggerReason":"schedule","candidateRefs":["plan:1"],"outcome":null,"deliveryStatus":null}');
  assert.equal(hasScore(a), false);
});
test('ownTurnDelivery：F5 投递判定（同 her_say/leaveVerdict）', () => {
  const base = { directText: '在吗', sentThisRound: 0, sinceLastOwnerMin: 30, hour: 10 };
  assert.deepEqual(ownTurnDelivery(base), { ok: true, allowed: true, reason: null });
  assert.deepEqual(ownTurnDelivery({ ...base, sinceLastOwnerMin: 5 }), { ok: true, allowed: false, reason: 'cooldown' });
  assert.deepEqual(ownTurnDelivery({ ...base, sentThisRound: 1 }), { ok: true, allowed: false, reason: 'per-round' });
  assert.deepEqual(ownTurnDelivery({ ...base, hour: 2 }), { ok: true, allowed: true, reason: null });
  for (const t of ['', 123, null, undefined]) {
    assert.deepEqual(ownTurnDelivery({ ...base, directText: t }), { ok: false, allowed: false, reason: 'no-text' });
  }
  assert.deepEqual(ownTurnDelivery({ directText: '在吗' }), { ok: true, allowed: true, reason: null });
  assert.deepEqual(ownTurnDelivery({ ...base, sinceLastOwnerMin: 20 }, { ownerCooldownMin: 30 }), { ok: true, allowed: false, reason: 'cooldown' });
  assert.deepEqual(ownTurnDelivery({ ...base, sinceLastOwnerMin: 30 }, { ownerCooldownMin: 30 }), { ok: true, allowed: true, reason: null });
  const cases = [
    [base, undefined],
    [{ ...base, sinceLastOwnerMin: 5 }, undefined],
    [{ ...base, sentThisRound: 1 }, undefined],
    [{ ...base, hour: 2 }, undefined],
    [{ ...base, hour: 2 }, { ownerExempt: false }],
    [{ ...base, sinceLastOwnerMin: 20 }, { ownerCooldownMin: 30 }],
  ];
  for (const [inp, policy] of cases) {
    const v = leaveVerdict({ sentThisRound: inp.sentThisRound, sinceLastContactMin: inp.sinceLastOwnerMin, hour: inp.hour }, policy);
    assert.deepEqual(ownTurnDelivery(inp, policy), { ok: true, allowed: v.allowed, reason: v.reason });
  }
  for (const bad of BAD) assert.deepEqual(ownTurnDelivery(bad), { ok: false, allowed: false, reason: 'bad-input' });
  assert.deepEqual(ownTurnDelivery(throwing('directText')), { ok: false, allowed: false, reason: 'bad-input' });
  assert.doesNotThrow(() => ownTurnDelivery(base, badProxy()));
  assert.doesNotThrow(() => ownTurnDelivery(throwing('sentThisRound', 'sinceLastOwnerMin', 'hour')));
  const frozenIn = deepFreeze({ ...base });
  const a = ownTurnDelivery(frozenIn); const b = ownTurnDelivery(frozenIn);
  assert.deepEqual(a, b); assert.notEqual(a, b);
  assert.equal(hasScore(a), false);
});
test('永不抛：坏输入/稀疏/getter 抛错/撤销 Proxy 扫一遍；不改入参；无 score', () => {
  const keys = ['kind', 'ref', 'state', 'candidates', 'maxCandidates', 'context', 'type', 'triggerReason', 'candidateRefs', 'outcome', 'deliveryStatus', 'directText', 'sentThisRound', 'sinceLastOwnerMin', 'hour', 'recentSelectedRefs', 'newExperience', 'explicitContinue', 'schedulerTriggered', 'hasCandidates', 'suitable', 'technicalFailed'];
  const inputs = [...BAD, throwing(...keys)];
  for (const x of inputs) {
    assert.doesNotThrow(() => dedupeAllow(x));
    assert.doesNotThrow(() => selectWakeContext(x));
    assert.doesNotThrow(() => buildOwnTurnContent(x));
    assert.doesNotThrow(() => classifyNoCandidate(x));
    assert.doesNotThrow(() => makeWakeEvent(x));
    assert.doesNotThrow(() => ownTurnDelivery(x));
    assert.doesNotThrow(() => ownTurnDelivery(x, x));
  }
  const sparse = new Array(4);
  assert.deepEqual(selectWakeContext({ candidates: sparse }), { ok: true, selected: [], refs: [], reason: 'no-candidate' });
  const src = deepFreeze({
    candidates: [{ kind: 'open-plan', ref: 'p1' }], recentSelectedRefs: [], maxCandidates: 2, context: '可选：p1',
    type: 'wake-context-selected', triggerReason: 'schedule', candidateRefs: ['p1'], outcome: null, deliveryStatus: null,
    directText: '在吗', sentThisRound: 0, sinceLastOwnerMin: 30, hour: 10,
    schedulerTriggered: true, hasCandidates: true, suitable: true,
  });
  const before = snap(src);
  selectWakeContext(src); buildOwnTurnContent(src); classifyNoCandidate(src); makeWakeEvent(src); ownTurnDelivery(src);
  assert.equal(snap(src), before);
  assert.equal(hasScore(selectWakeContext({ candidates: [] })), false);
  assert.equal(hasScore(makeWakeEvent({ type: 'wake-outcome', triggerReason: 's' })), false);
});


test('G14：ownTurnDelivery 透传 minute 到静默判断', () => {
  const base = { directText: '在吗', sentThisRound: 0, sinceLastOwnerMin: 30, hour: 22 };
  const policy = { ownerExempt: false, quietStartMin: 22 * 60 + 30, quietEndMin: 7 * 60 + 30 };
  assert.deepEqual(ownTurnDelivery({ ...base, minute: 22 * 60 + 29 }, policy), { ok: true, allowed: true, reason: null });
  assert.deepEqual(ownTurnDelivery({ ...base, minute: 22 * 60 + 30 }, policy), { ok: true, allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(ownTurnDelivery({ ...base, hour: 23, minute: 7 * 60 + 29 }, policy), { ok: true, allowed: false, reason: 'quiet-hours' });
  assert.deepEqual(ownTurnDelivery({ ...base, hour: 23, minute: 7 * 60 + 30 }, policy), { ok: true, allowed: true, reason: null });
});
