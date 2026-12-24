import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateTokens } from '../../src/injectbudget.js';
import {
  WATERMARKS, HYSTERESIS, TURN_FALLBACK, BUDGET, HEAT_TAINT_NOTE, HEAT_PREFIX, L0_PRIORITY,
  hysteresisState, rotationAction, selectL0, selectHeat, rebuildVerdict, rotationRecord,
} from '../../src/rotation.js';

const revoked = () => { const p = Proxy.revocable({}, {}); p.revoke(); return p.proxy; };
const badProxy = () => new Proxy({}, {
  get() { throw new Error('boom'); }, getPrototypeOf() { throw new Error('boom'); }, ownKeys() { throw new Error('boom'); },
});
const throwGet = (key) => {
  const o = {};
  Object.defineProperty(o, key, { get() { throw new Error('boom'); }, enumerable: true });
  return o;
};
const deepFreeze = (o) => {
  if (o && typeof o === 'object') { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const hasScore = (r) => r !== null && typeof r === 'object' && Object.prototype.hasOwnProperty.call(r, 'score');
const clone = (o) => JSON.parse(JSON.stringify(o));
test('常量：取值正确、冻结', () => {
  assert.deepEqual(WATERMARKS, { silent: 0.60, prompt: 0.80, proactive: 0.90, force: 0.95 });
  assert.deepEqual(HYSTERESIS, { trigger: 0.70, reset: 0.40 });
  assert.equal(TURN_FALLBACK, 100);
  assert.deepEqual(BUDGET, {
    l0Max: 1500, l1Max: 4000, l2SingleMax: 2000, l2TotalMax: 6000,
    rebuildMax: 6000, rebuildReduceAt: 3600, heatMinTurns: 2, heatMaxTurns: 4, heatReduceTo: 2,
  });
  assert.equal(HEAT_TAINT_NOTE, '（受外部内容影响时说的话，未必是你的意思）');
  assert.equal(HEAT_PREFIX, '这是你刚才说的话');
  assert.deepEqual(L0_PRIORITY, ['promise', 'relationship', 'time-anchor', 'dialogue', 'style']);
  for (const c of [WATERMARKS, HYSTERESIS, BUDGET, L0_PRIORITY]) assert.ok(Object.isFrozen(c));
  assert.throws(() => { WATERMARKS.silent = 0.1; }, TypeError);
  assert.throws(() => { L0_PRIORITY.push('x'); }, TypeError);
});
test('hysteresisState：70 触发、40 回落才重新武装', () => {
  assert.deepEqual(hysteresisState({ previousArmed: false, ratio: 0.35 }), { ok: true, armed: true });
  assert.deepEqual(hysteresisState({ previousArmed: true, ratio: 0.75 }), { ok: true, armed: false });
  assert.deepEqual(hysteresisState({ previousArmed: true, ratio: 0.5 }), { ok: true, armed: true });
  assert.deepEqual(hysteresisState({ previousArmed: false, ratio: 0.5 }), { ok: true, armed: false });
  assert.deepEqual(hysteresisState({ previousArmed: true, ratio: 0.4 }), { ok: true, armed: true });
  assert.deepEqual(hysteresisState({ previousArmed: false, ratio: 0.7 }), { ok: true, armed: false });
  assert.deepEqual(hysteresisState({ previousArmed: true, ratio: 0.2 }), { ok: true, armed: true });
  for (const bad of [null, undefined, 1, 'x', {}, { ratio: -0.1 }, { ratio: 1.1 }, { ratio: '0.5' }, { ratio: NaN }, { ratio: Infinity }])
    assert.deepEqual(hysteresisState(bad), { ok: false, armed: false });
});
test('rotationAction：四档水位 / 边界 / 滞回 / 优先级顺序', () => {
  const cases = [
    [{ ratio: 0.5 }, { ok: true, action: 'none', reason: 'silent', drain: false }],
    [{ ratio: 0.65 }, { ok: true, action: 'none', reason: 'silent', drain: false }],
    [{ ratio: 0.82 }, { ok: true, action: 'prompt', reason: 'prompt-once', drain: false }],
    [{ ratio: 0.9 }, { ok: true, action: 'defer', reason: 'await-boundary', drain: false }],
    [{ ratio: 0.9, naturalBoundary: true }, { ok: true, action: 'rotate', reason: 'proactive', drain: true }],
    [{ ratio: 0.91, naturalBoundary: false }, { ok: true, action: 'defer', reason: 'await-boundary', drain: false }],
    [{ ratio: 0.96, hysteresisArmed: false }, { ok: true, action: 'rotate', reason: 'force', drain: true }],
    // 裁定：0.90<=ratio<0.95 先看滞回（armed===false → hold，不管 naturalBoundary）。
    [{ ratio: 0.92, hysteresisArmed: false }, { ok: true, action: 'hold', reason: 'hysteresis-hold', drain: false }],
    [{ ratio: 0.92, naturalBoundary: true, hysteresisArmed: false }, { ok: true, action: 'hold', reason: 'hysteresis-hold', drain: false }],
    [{ ratio: 0.75, hysteresisArmed: false }, { ok: true, action: 'prompt', reason: 'prompt-once', drain: false }],
    [{ ratio: 0.75 }, { ok: true, action: 'prompt', reason: 'prompt-once', drain: false }],
    [{ ratio: 0.92, naturalBoundary: true, hysteresisArmed: true }, { ok: true, action: 'rotate', reason: 'proactive', drain: true }],
    [{ ratio: 0.5, manual: 'owner' }, { ok: true, action: 'rotate', reason: 'manual-owner', drain: true }],
    [{ ratio: 0.5, manual: 'her-suggest' }, { ok: true, action: 'suggest', reason: 'her-suggest', drain: true }],
    [{ ratio: 0.5, failure: true }, { ok: true, action: 'rotate', reason: 'failure', drain: true }],
    [{ ratio: 0.5, turns: 100 }, { ok: true, action: 'rotate', reason: 'turn-limit', drain: true }],
    [{ ratio: 0.7 }, { ok: true, action: 'prompt', reason: 'prompt-once', drain: false }],
    [{ ratio: 0.7, hysteresisArmed: false }, { ok: true, action: 'prompt', reason: 'prompt-once', drain: false }],
    [{ ratio: 0.99, failure: true }, { ok: true, action: 'rotate', reason: 'failure', drain: true }],
    [{ ratio: 0.99, turns: 100 }, { ok: true, action: 'rotate', reason: 'turn-limit', drain: true }],
    [{ ratio: 0.99, naturalBoundary: false }, { ok: true, action: 'rotate', reason: 'force', drain: true }],
    [{ ratio: 0.5, manual: 'owner', failure: true, turns: 200 }, { ok: true, action: 'rotate', reason: 'manual-owner', drain: true }],
    [{ ratio: 0.5, manual: 'her-suggest', failure: true }, { ok: true, action: 'suggest', reason: 'her-suggest', drain: true }],
    [{ ratio: 0.5, manual: 'other' }, { ok: true, action: 'none', reason: 'silent', drain: false }],
  ];
  for (const [input, want] of cases) assert.deepEqual(rotationAction(input), want);
  const bad = { ok: false, action: 'none', reason: 'bad-input', drain: false };
  for (const input of [null, undefined, 1, 'x', [], {}, { ratio: -0.1 }, { ratio: 1.1 }, { ratio: 'x' }, { ratio: NaN },
    { ratio: Infinity }, { ratio: 0.5, turns: NaN }, { ratio: 0.5, turns: '3' }, { ratio: 0.5, manual: 'owner', turns: -1 },
    throwGet('ratio'), throwGet('manual')]) assert.deepEqual(rotationAction(input), bad);
});
test('selectL0：优先级优先、整项裁、预算与 token 回落', () => {
  const items = [
    { id: 'p1', kind: 'promise', text: '承诺', tokens: 800 },
    { id: 'r1', kind: 'relationship', text: '关系', tokens: 600 },
    { id: 't1', kind: 'time-anchor', text: '时间', tokens: 300 },
    { id: 's1', kind: 'style', text: '风格', tokens: 200 },
  ];
  const before = clone(items);
  assert.deepEqual(selectL0({ items }), {
    ok: true, kept: [items[0], items[1]], dropped: [items[2], items[3]], tokens: 1400,
  });
  assert.equal(JSON.stringify(items), JSON.stringify(before));
  const small = items.map((it) => ({ ...it, tokens: 100 }));
  const all = selectL0({ items: small });
  assert.equal(all.kept.length, 4);
  assert.equal(all.tokens, 400);
  assert.deepEqual(all.dropped, []);
  assert.deepEqual(selectL0({ items: [...items].reverse() }).kept.map((x) => x.id), ['p1', 'r1']);
  assert.deepEqual(selectL0({ items: [{ id: 'w', kind: 'weird', text: '怪', tokens: 1 }, ...items] }).kept.map((x) => x.id), ['p1', 'r1']);
  assert.deepEqual(selectL0({ items, limit: 1000 }), { ok: true, kept: [items[0], items[3]], dropped: [items[1], items[2]], tokens: 1000 });
  assert.equal(selectL0({ items, limit: 0 }).tokens, 1400);
  assert.equal(selectL0({ items, limit: -5 }).tokens, 1400);
  assert.equal(selectL0({ items, limit: 'x' }).tokens, 1400);
  const est = estimateTokens('hello world');
  assert.deepEqual(selectL0({ items: [{ id: 's', kind: 'style', text: 'hello world' }] }).kept, [{ id: 's', kind: 'style', text: 'hello world' }]);
  assert.equal(selectL0({ items: [{ id: 's', kind: 'style', text: 'hello world' }] }).tokens, est);
  assert.equal(selectL0({ items: [{ id: 's', kind: 'style', text: 'hello world', tokens: -1 }] }).tokens, est);
  assert.equal(selectL0({ items: [{ id: 's', kind: 'style', text: 'hello world', tokens: Infinity }] }).tokens, est);
  assert.equal(selectL0({ items: [{ id: 's', kind: 'style', text: 123 }] }).tokens, 0);
  const sparse = selectL0({ items: [, { id: 'p', kind: 'promise', text: '承诺', tokens: 5 }, throwGet('kind')] });
  assert.equal(sparse.ok, true);
  assert.deepEqual(sparse.kept.map((x) => x.id), ['p']);
  for (const input of [null, undefined, 1, 'x', [], {}, { items: 'x' }, { items: null }, throwGet('items'), revoked(), badProxy()])
    assert.deepEqual(selectL0(input), { ok: false, kept: null, dropped: null, tokens: null });
  const nit = { id: 'p', kind: 'promise', text: '承诺', tokens: 5 };
  const r = selectL0({ items: [nit] });
  assert.notEqual(r.kept[0], nit);
  assert.deepEqual(r.kept[0], nit);
});
test('selectHeat：取末尾窗口、时间升序、空洞与 taint', () => {
  const six = [
    { id: 'a', text: '第一句' }, { id: 'b', text: '第二句', tainted: true },
    { id: 'c', text: '摘要', fidelity: 'summary' }, { id: 'd', text: '' },
    { id: 'e', text: '晚期消息', late: true }, { id: 'f', text: '最后一句' },
  ];
  const before = clone(six);
  // 默认 maxTurns=4：只取末尾 4 条（c,d,e,f）→ 空洞 c,d，late e，入选 f。
  assert.deepEqual(selectHeat({ turns: six }), {
    ok: true, lines: [{ id: 'f', who: null, text: '最后一句', tainted: false, taintNote: null }], holes: 2, skippedLate: 1,
  });
  // 同一批条目取 maxTurns=6 不合法（[2,4]）→ 仍为 4；前四个条目单独喂可验证 a,b 逐字与 taint。
  const four = six.slice(0, 4);
  assert.deepEqual(selectHeat({ turns: four }), {
    ok: true,
    lines: [
      { id: 'a', who: null, text: '第一句', tainted: false, taintNote: null },
      { id: 'b', who: null, text: '第二句', tainted: true, taintNote: HEAT_TAINT_NOTE },
    ],
    holes: 2, skippedLate: 0,
  });
  assert.deepEqual(selectHeat({ turns: six, maxTurns: 2 }), {
    ok: true, lines: [{ id: 'f', who: null, text: '最后一句', tainted: false, taintNote: null }], holes: 0, skippedLate: 1,
  });
  assert.equal(JSON.stringify(six), JSON.stringify(before));
  assert.deepEqual(selectHeat({ turns: six, maxTurns: 1 }).holes, 2);
  assert.deepEqual(selectHeat({ turns: six, maxTurns: 5 }).holes, 2);
  assert.deepEqual(selectHeat({ turns: [...six.slice(0, 2), { id: 'x', text: 'c', fidelity: 'full', late: true, tainted: true }], maxTurns: 3 }).skippedLate, 1);
  const sparse = selectHeat({ turns: [, { id: 7, text: '原文', tainted: 1 }], maxTurns: 2 });
  assert.deepEqual(sparse, { ok: true, lines: [{ id: null, who: null, text: '原文', tainted: false, taintNote: null }], holes: 1, skippedLate: 0 });
  for (const input of [null, undefined, 1, 'x', [], {}, { turns: 'x' }, { turns: null }, throwGet('turns'), revoked(), badProxy()])
    assert.deepEqual(selectHeat(input), { ok: false, lines: null, holes: null, skippedLate: null });
});
test('selectHeat：保留 who，并成对带不切断窗口起点处的两人对话', () => {
  const turns = [
    { id: 'p0', who: 'owner', text: '上一句' },
    { id: 'p1', who: 'her', text: '她问' },
    { id: 'p2', who: 'owner', text: '他答' },
    { id: 'p3', who: 'her', text: '她又说' },
    { id: 'p4', who: 'owner', text: '他又答' },
  ];
  // 默认 maxTurns=4：末尾 4 条从 her 开始，前一条 owner 也一起带上 → 5 条完整对话。
  const r = selectHeat({ turns });
  assert.deepEqual(r.lines.map((l) => [l.who, l.text]), [
    ['owner', '上一句'], ['her', '她问'], ['owner', '他答'], ['her', '她又说'], ['owner', '他又答'],
  ]);
  const r2 = selectHeat({ turns: turns.slice(1, 4), maxTurns: 2 });
  assert.deepEqual(r2.lines.map((l) => l.who), ['her', 'owner', 'her']);
  // L0 优先级：dialogue 排在 style 前。
  const l0 = selectL0({ items: [
    { id: 's', kind: 'style', text: '短句', tokens: 10 },
    { id: 'd', kind: 'dialogue', text: '刚才在聊：他：问／你：答', tokens: 10 },
  ], limit: 10 });
  assert.deepEqual(l0.kept.map((x) => x.id), ['d']);
  assert.deepEqual(l0.dropped.map((x) => x.id), ['s']);
});
test('rebuildVerdict：≤6k 总量、>60% 减体温、l2 计入', () => {
  assert.deepEqual(rebuildVerdict({ l0Tokens: 1500, l1Tokens: 3900 }),
    { ok: true, totalTokens: 5400, withinLimit: true, reduceL1: true, l1TurnsToKeep: 2, reason: null });
  assert.deepEqual(rebuildVerdict({ l0Tokens: 1000, l1Tokens: 2000 }),
    { ok: true, totalTokens: 3000, withinLimit: true, reduceL1: false, l1TurnsToKeep: 4, reason: null });
  assert.deepEqual(rebuildVerdict({ l0Tokens: 2000, l1Tokens: 4100 }),
    { ok: true, totalTokens: 6100, withinLimit: false, reduceL1: true, l1TurnsToKeep: 2, reason: 'over-budget' });
  assert.deepEqual(rebuildVerdict({ l0Tokens: 2000, l1Tokens: 4100, l2Tokens: 500 }),
    { ok: true, totalTokens: 6600, withinLimit: false, reduceL1: true, l1TurnsToKeep: 2, reason: 'over-budget' });
  assert.deepEqual(rebuildVerdict({ l0Tokens: 1000, l1Tokens: 2000, l2Tokens: 600 }),
    { ok: true, totalTokens: 3600, withinLimit: true, reduceL1: false, l1TurnsToKeep: 4, reason: null });
  const bad = { ok: false, totalTokens: null, withinLimit: false, reduceL1: false, l1TurnsToKeep: null, reason: 'bad-input' };
  for (const input of [null, undefined, 1, 'x', [], {}, { l0Tokens: 1 }, { l0Tokens: -1, l1Tokens: 0 }, { l0Tokens: 0, l1Tokens: NaN },
    { l0Tokens: 0, l1Tokens: 0, l2Tokens: -1 }, { l0Tokens: 0, l1Tokens: 0, l2Tokens: 'x' }, { l0Tokens: 0, l1Tokens: 0, l2Tokens: Infinity },
    throwGet('l0Tokens'), revoked(), badProxy()]) assert.deepEqual(rebuildVerdict(input), bad);
});
test('rotationRecord：rotation 事件字段齐、坏原因/坏数字', () => {
  const input = { rotationReason: 'force', assembledTokens: 5700, l0Tokens: 1400, l1Tokens: 3900, bodyTurns: 3, holes: 1, overLimit: true };
  const before = JSON.stringify(input);
  assert.deepEqual(rotationRecord(input), {
    ok: true,
    record: { kind: 'rotation', reason: 'force', assembledTokens: 5700, l0Tokens: 1400, l1Tokens: 3900, bodyTurns: 3, holes: 1, overLimit: true },
    reason: null,
  });
  assert.equal(JSON.stringify(input), before);
  assert.equal(hasScore(rotationRecord(input).record), false);
  const rec = { rotationReason: 'proactive', assembledTokens: 0, l0Tokens: 0, l1Tokens: 0, bodyTurns: 0, holes: 0, overLimit: false };
  assert.deepEqual(rotationRecord(rec).record, {
    kind: 'rotation', reason: 'proactive', assembledTokens: 0, l0Tokens: 0, l1Tokens: 0, bodyTurns: 0, holes: 0, overLimit: false,
  });
  const badReason = { ok: false, record: null, reason: 'bad-reason' };
  for (const input of [{ ...rec, rotationReason: undefined }, { ...rec, rotationReason: '' }, { ...rec, rotationReason: 3 }])
    assert.deepEqual(rotationRecord(input), badReason);
  const badNumber = { ok: false, record: null, reason: 'bad-number' };
  for (const patch of [{ assembledTokens: -1 }, { assembledTokens: NaN }, { l0Tokens: Infinity }, { l1Tokens: '1' }, { bodyTurns: 1.5 },
    { bodyTurns: -1 }, { holes: 0.5 }, { holes: NaN }, { overLimit: 1 }, { overLimit: 'true' }, { overLimit: undefined }])
    assert.deepEqual(rotationRecord({ ...rec, ...patch }), badNumber);
  for (const input of [null, undefined, 1, 'x', [], throwGet('rotationReason'), revoked(), badProxy()])
    assert.deepEqual(rotationRecord(input), { ok: false, record: null, reason: 'bad-input' });
  const throwing = { ...rec };
  Object.defineProperty(throwing, 'assembledTokens', { get() { throw new Error('boom'); } });
  assert.deepEqual(rotationRecord(throwing), { ok: false, record: null, reason: 'bad-input' });
});
test('永不抛：坏输入 / getter 抛错 / 撤销 Proxy / 稀疏 / 深冻结不抛', () => {
  const fns = [hysteresisState, rotationAction, selectL0, selectHeat, rebuildVerdict, rotationRecord];
  const bads = [null, undefined, 0, 1, '', 'x', true, [], () => {}, revoked(), badProxy(),
    throwGet('ratio'), throwGet('items'), throwGet('turns'), throwGet('rotationReason')];
  for (const fn of fns) for (const b of bads) {
    let r;
    assert.doesNotThrow(() => { r = fn(b); });
    assert.equal(r.ok, false);
  }
  const frozen = deepFreeze({
    hysteresisState: { previousArmed: true, ratio: 0.5 },
    rotationAction: { ratio: 0.92, naturalBoundary: true, hysteresisArmed: true },
    selectL0: { items: [{ id: 'p1', kind: 'promise', text: '承诺', tokens: 800 }, { id: 'r1', kind: 'relationship', text: '关系', tokens: 600 }], limit: 1500 },
    selectHeat: { turns: [{ id: 'a', text: '第一句', tainted: true }, { id: 'b', text: '第二句' }], maxTurns: 2 },
    rebuildVerdict: { l0Tokens: 1500, l1Tokens: 3900 },
    rotationRecord: { rotationReason: 'force', assembledTokens: 5700, l0Tokens: 1400, l1Tokens: 3900, bodyTurns: 3, holes: 1, overLimit: true },
  });
  for (const [name, fn] of Object.entries({ hysteresisState, rotationAction, selectL0, selectHeat, rebuildVerdict, rotationRecord })) {
    const input = frozen[name];
    const a = fn(input), b = fn(input);
    assert.deepEqual(a, b);
    assert.equal(a.ok, true);
    assert.equal(hasScore(a), false);
    if (a.record) assert.equal(hasScore(a.record), false);
  }
  assert.deepEqual(selectHeat(frozen.selectHeat), {
    ok: true,
    lines: [{ id: 'a', who: null, text: '第一句', tainted: true, taintNote: HEAT_TAINT_NOTE }, { id: 'b', who: null, text: '第二句', tainted: false, taintNote: null }],
    holes: 0, skippedLate: 0,
  });
});
