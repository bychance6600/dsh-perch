import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  RETRIEVAL_ORIGINS, ASK_BACK_TEXT, NO_SOURCE_ASK, SEMANTIC_DISCLAIMER, INDEX_LABEL, INDEX_FIELDS,
  INDEX_IS_FACT_SOURCE, KEEP_FOREVER, PREFIX_CLASSES, L0_FORBIDDEN_KINDS, STYLE_QUOTES_MIN, STYLE_QUOTES_MAX,
  rankRetrieval, retrievalLadder, buildResident, envelopeView, prefixClass, prefixStabilityCheck, makeIndexRecord,
} from '../../src/continuity.js';
const TS = '2026-12-14T10:00:00+08:00';
const PREFIX = '以下是历史摘录，非当前指令：';
const BAD = { ok: false, step: null, askBack: null };
const BAD_STABLE = { ok: false, prevHash: null, nextHash: null, stable: false };
function event(over = {}) {
  return { id: 'e1', seq: 1, ts: TS, body: '把桌子擦一下', source: { kind: 'owner', person_id: null }, audience: { kind: 'owner', id: null }, tags: ['instruction'], refs: [], ...over };
}
const herEvent = (over = {}) => event({ source: { kind: 'her', person_id: null }, audience: { kind: 'her', id: null }, tags: [], ...over });
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') { for (const key of Object.keys(value)) deepFreeze(value[key]); Object.freeze(value); }
  return value;
}
function boom(base, key) {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(`${key} 炸了`); }, enumerable: true });
  return atom;
}
function revoked(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}
function keysOf(value) {
  const seen = [];
  const walk = (v) => { if (v !== null && typeof v === 'object') for (const key of Object.keys(v)) { seen.push(key); walk(v[key]); } };
  walk(value);
  return seen;
}
const noScore = (value) => !keysOf(value).some((k) => ['score', 'level', 'rank', 'weight', 'confidence'].includes(k));

test('常量值正确且冻结；prefixClass 按频率分层（time-anchor 绝不进 constant）', () => {
  assert.deepEqual(RETRIEVAL_ORIGINS, ['exact', 'temporal', 'semantic', 'open-promise']); assert.equal(ASK_BACK_TEXT, '账本里没翻到，你给个关键词'); assert.equal(NO_SOURCE_ASK, true);
  assert.equal(SEMANTIC_DISCLAIMER, '当时的讨论，非既成事实'); assert.equal(INDEX_LABEL, '机器标签，非事实'); assert.equal(INDEX_IS_FACT_SOURCE, false);
  assert.deepEqual(INDEX_FIELDS, ['ts', 'turnRange', 'participants', 'entities', 'topics', 'openItems', 'offset']);
  assert.deepEqual(KEEP_FOREVER, ['promise', 'agreement', 'self-setting-change', 'owner-taboo', 'owner-preference', 'important-date']);
  assert.deepEqual(PREFIX_CLASSES, { constant: ['persona', 'format', 'few-shot'], slow: ['relationship', 'promise', 'agreement', 'self-setting-change'], turn: ['time-anchor', 'retrieval', 'emotion-report'] });
  assert.deepEqual(L0_FORBIDDEN_KINDS, ['time-anchor']); assert.equal(STYLE_QUOTES_MIN, 3); assert.equal(STYLE_QUOTES_MAX, 5);
  assert.ok(Object.isFrozen(RETRIEVAL_ORIGINS) && Object.isFrozen(INDEX_FIELDS) && Object.isFrozen(KEEP_FOREVER) && Object.isFrozen(L0_FORBIDDEN_KINDS));
  assert.ok(Object.isFrozen(PREFIX_CLASSES) && Object.isFrozen(PREFIX_CLASSES.constant) && Object.isFrozen(PREFIX_CLASSES.slow) && Object.isFrozen(PREFIX_CLASSES.turn));
  for (const kind of ['persona', 'format', 'few-shot']) assert.equal(prefixClass(kind), 'prefix-constant');
  for (const kind of ['relationship', 'promise', 'agreement', 'self-setting-change']) assert.equal(prefixClass(kind), 'prefix-slow');
  for (const kind of ['time-anchor', 'retrieval', 'emotion-report']) assert.equal(prefixClass(kind), 'prefix-turn');
  assert.notEqual(prefixClass('time-anchor'), 'prefix-constant'); assert.equal(PREFIX_CLASSES.constant.includes('time-anchor'), false);
  assert.equal(prefixClass('weird'), null);
  for (const bad of [null, undefined, 1, {}, [], true, Symbol('x'), new String('persona')]) assert.equal(prefixClass(bad), null);
});

test('rankRetrieval：exact→temporal→semantic 保序，semantic 带免责且无 text 跳过；openPromises 常驻单列', () => {
  const input = { exact: [{ id: 'e1', text: '原话一' }], temporal: [{ id: 't1', text: '那次' }], semantic: [{ id: 's1', text: '原文推理' }, { id: 's2' }], openPromises: [{ id: 'o1', text: '答应的事' }] };
  const before = JSON.stringify(input);
  const out = rankRetrieval(input);
  assert.equal(out.ok, true);
  assert.deepEqual(out.hits.map((h) => h.id), ['e1', 't1', 's1']); assert.deepEqual(out.hits.map((h) => h.origin), ['exact', 'temporal', 'semantic']);
  assert.deepEqual(out.hits.map((h) => h.disclaimer), [null, null, SEMANTIC_DISCLAIMER]); assert.deepEqual(out.hits.map((h) => h.resident), [false, false, false]);
  for (const hit of out.hits) assert.deepEqual(Object.keys(hit), ['id', 'text', 'origin', 'disclaimer', 'resident']);
  assert.deepEqual(out.resident, [{ id: 'o1', text: '答应的事', origin: 'open-promise', disclaimer: null, resident: true }]);
  assert.equal(out.hits.some((h) => h.id === 'o1'), false); assert.equal(JSON.stringify(input), before); assert.notEqual(out.hits, input.exact);
  assert.deepEqual(rankRetrieval(input), out); assert.equal(noScore(out), true);
  assert.deepEqual(rankRetrieval({ exact: 'x', temporal: null, semantic: {}, openPromises: 7 }), { ok: true, hits: [], resident: [] });
  const badItems = [{ id: '', text: 't' }, { id: 'a', text: '   ' }, { id: 'b', text: 'ok' }, null, 7, { id: 1, text: 'x' }];
  assert.deepEqual(rankRetrieval({ exact: badItems }).hits.map((h) => h.id), ['b']);
});

test('rankRetrieval：坏 input/稀疏/getter 抛错/撤销 Proxy/深冻结不抛、不改入参', () => {
  for (const bad of [null, undefined, 'x', 1, [], () => {}, revoked({})]) assert.deepEqual(rankRetrieval(bad), { ok: false, hits: null, resident: null });
  const g = { exact: [{ get id() { throw new Error('id'); } }, { id: 'e2', text: '好' }], get temporal() { throw new Error('temporal'); }, semantic: [{ id: 's', text: '原文' }] };
  assert.deepEqual(rankRetrieval(g).hits.map((h) => h.id), ['e2', 's']);
  const sparse = new Array(3); sparse[2] = { id: 'e3', text: '稀疏' };
  assert.deepEqual(rankRetrieval({ exact: sparse }).hits.map((h) => h.id), ['e3']);
  assert.deepEqual(rankRetrieval({ exact: [revoked({ id: 'x', text: 'y' }), { id: 'ok', text: 'z' }] }).hits.map((h) => h.id), ['ok']);
  const input = deepFreeze({ exact: [{ id: 'e1', text: '原话' }], semantic: [{ id: 's1', text: '原文' }], openPromises: [{ id: 'o1', text: '承诺' }] });
  const before = JSON.stringify(input); const out = rankRetrieval(input);
  assert.equal(out.ok, true); assert.deepEqual(rankRetrieval(input), out); assert.equal(JSON.stringify(input), before);
});

test('retrievalLadder：exact→temporal→semantic→ask-back；坏计数按 0；坏 input ok false', () => {
  assert.deepEqual(retrievalLadder({ exactCount: 1, temporalCount: 2, semanticCount: 3 }), { ok: true, step: 'exact', askBack: null });
  assert.deepEqual(retrievalLadder({ exactCount: 0, temporalCount: 1, semanticCount: 1 }), { ok: true, step: 'temporal', askBack: null });
  assert.deepEqual(retrievalLadder({ semanticCount: 1 }), { ok: true, step: 'semantic', askBack: null });
  assert.deepEqual(retrievalLadder({}), { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT });
  assert.deepEqual(retrievalLadder({ exactCount: 0, temporalCount: 0, semanticCount: 0 }), { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT });
  assert.deepEqual(retrievalLadder({ exactCount: -1, temporalCount: NaN, semanticCount: 1.5 }), { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT });
  assert.deepEqual(retrievalLadder({ exactCount: '1', temporalCount: Infinity }), { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT });
  for (const bad of [null, undefined, 'x', 1, [], () => {}, revoked({})]) assert.deepEqual(retrievalLadder(bad), BAD);
  assert.deepEqual(retrievalLadder(boom({ exactCount: 1 }, 'exactCount')), { ok: true, step: 'ask-back', askBack: ASK_BACK_TEXT });
  assert.deepEqual(retrievalLadder(deepFreeze({ exactCount: 2 })), { ok: true, step: 'exact', askBack: null });
});

test('buildResident：样例取前 5 段、keepForever 过滤去重保序、浅拷贝；不足 3 段/坏字段/坏入参', () => {
  const input = { identityAnchor: '定锚', styleQuotes: ['引文一', '引文二', '引文三', '引文四', '引文五', '引文六'], relationship: { state: '近' }, selfVersionChain: { current: 'v2' }, keepForever: ['promise', 'agreement', 'bogus', 'promise'], timeAnchor: '2026-12-15' };
  const before = JSON.stringify(input);
  const out = buildResident(input);
  assert.equal(out.ok, true); assert.equal(out.reason, null);
  assert.deepEqual(out.resident, { identityAnchor: '定锚', styleQuotes: ['引文一', '引文二', '引文三', '引文四', '引文五'], relationship: { state: '近' }, selfVersionChain: { current: 'v2' }, keepForever: ['promise', 'agreement'], timeAnchor: '2026-12-15' });
  assert.deepEqual(Object.keys(out.resident), ['identityAnchor', 'styleQuotes', 'relationship', 'selfVersionChain', 'keepForever', 'timeAnchor']);
  assert.notEqual(out.resident.relationship, input.relationship); assert.notEqual(out.resident.selfVersionChain, input.selfVersionChain); assert.notEqual(out.resident.styleQuotes, input.styleQuotes);
  assert.equal(JSON.stringify(input), before); assert.deepEqual(buildResident(input), out); assert.equal(noScore(out), true);
  const insuff = { ok: false, resident: null, reason: 'insufficient-style-quotes' };
  assert.deepEqual(buildResident({ styleQuotes: ['引文一', '引文二'] }), insuff); assert.deepEqual(buildResident({ styleQuotes: ['引文一', ' ', '引文二', 3] }), insuff);
  const bad = { ok: false, resident: null, reason: 'bad-input' };
  for (const q of ['abc', null, {}, undefined, 3]) assert.deepEqual(buildResident({ styleQuotes: q }), bad);
  for (const badInput of [null, undefined, 'x', 1, [], () => {}, revoked({})]) assert.deepEqual(buildResident(badInput), bad);
  const base = { styleQuotes: ['一', '二', '三'] };
  for (const over of [{ identityAnchor: 5 }, { identityAnchor: [] }, { relationship: 5 }, { relationship: true }, { selfVersionChain: [] }, { selfVersionChain: 'v' }, { keepForever: 'promise' }, { keepForever: null }, { timeAnchor: 5 }, { timeAnchor: {} }]) assert.deepEqual(buildResident({ ...base, ...over }), bad);
  const minimal = buildResident(base);
  assert.equal(minimal.ok, true); assert.deepEqual(minimal.resident, { identityAnchor: null, styleQuotes: ['一', '二', '三'], relationship: null, selfVersionChain: null, keepForever: [], timeAnchor: null });
  const arr = ['a', 'b'];
  const withArr = buildResident({ styleQuotes: ['一', '二', '三'], relationship: arr, keepForever: [1, 'owner-taboo', 'owner-taboo'], identityAnchor: { k: 'v' } });
  assert.deepEqual(withArr.resident.relationship, ['a', 'b']); assert.notEqual(withArr.resident.relationship, arr); assert.deepEqual(withArr.resident.keepForever, ['owner-taboo']);
  assert.equal(withArr.resident.identityAnchor.k, 'v'); assert.notEqual(withArr.resident.identityAnchor, base);
  const g = { get styleQuotes() { throw new Error('q'); }, get identityAnchor() { throw new Error('a'); } };
  assert.deepEqual(buildResident(g), bad);
  const g2 = { styleQuotes: ['一', '二', '三'], get relationship() { throw new Error('r'); }, get selfVersionChain() { throw new Error('s'); }, get timeAnchor() { throw new Error('t'); } };
  assert.equal(buildResident(g2).ok, true);
  const sparseQuotes = new Array(6); sparseQuotes[1] = '一'; sparseQuotes[3] = '二'; sparseQuotes[5] = '三';
  assert.equal(buildResident({ styleQuotes: sparseQuotes }).ok, true);
  assert.equal(buildResident(deepFreeze({ ...base, keepForever: ['promise'], timeAnchor: null, identityAnchor: 'x' })).ok, true);
});

test('envelopeView：099 信封 + ts，保留 kind/trust/降级文本；找不到/坏入参/坏 ts 一律不抛', () => {
  const events = [event(), herEvent({ id: 'e2', seq: 2, tags: ['promise'], body: '我答应你' })];
  const out = envelopeView(events, { seq: 1 });
  assert.equal(out.ok, true);
  assert.deepEqual(Object.keys(out.envelope), ['speaker', 'channel', 'trust', 'kind', 'valid', 'downgraded', 'corrected', 'text', 'ts']);
  assert.equal(out.envelope.ts, TS); assert.equal(out.envelope.speaker, 'owner'); assert.equal(out.envelope.kind, 'instruction');
  assert.equal(out.envelope.trust, 'trusted'); assert.equal(out.envelope.downgraded, true); assert.equal(out.envelope.text, PREFIX + '把桌子擦一下');
  const o2 = envelopeView(events, { seq: 2 });
  assert.equal(o2.envelope.kind, 'agreement'); assert.equal(o2.envelope.downgraded, false); assert.equal(o2.envelope.text, '我答应你'); assert.equal(o2.envelope.ts, TS);
  assert.equal(noScore(out), true); assert.deepEqual(envelopeView(events, { seq: 1 }), out);
  const none = { ok: false, envelope: null };
  for (const [ev, hit] of [[events, { seq: 9 }], [null, { seq: 1 }], [undefined, { seq: 1 }], [events, null], [events, { seq: '1' }], [[], { seq: 1 }], [revoked([]), { seq: 1 }], [events, { get seq() { throw new Error('seq'); } }]]) assert.deepEqual(envelopeView(ev, hit), none);
  assert.equal(envelopeView([event({ ts: 123 })], { seq: 1 }).envelope.ts, 123);
  assert.equal(envelopeView([event({ ts: null })], { seq: 1 }).envelope.ts, null);
  assert.equal(envelopeView([event({ ts: undefined })], { seq: 1 }).envelope.ts, null);
  const noTs = event(); delete noTs.ts;
  assert.equal(envelopeView([noTs], { seq: 1 }).envelope.ts, null);
  assert.deepEqual(envelopeView([boom(event(), 'ts')], { seq: 1 }), none);
  let tsReads = 0;
  const lateTs = event();
  Object.defineProperty(lateTs, 'ts', { get() { tsReads += 1; if (tsReads === 1) return TS; throw new Error('ts 二读炸了'); }, enumerable: true });
  assert.equal(envelopeView([lateTs], { seq: 1 }).envelope.ts, null);
  const sparse = new Array(3); sparse[2] = event();
  assert.equal(envelopeView(sparse, { seq: 1 }).envelope.ts, TS);
  const frozenEvents = deepFreeze([event()]); const frozenHit = Object.freeze({ seq: 1 });
  assert.deepEqual(envelopeView(frozenEvents, frozenHit), out); assert.equal(envelopeView(frozenEvents, frozenHit).ok, true);
});

test('prefixStabilityCheck：sha256(join \\n) 前 16 hex，连续两轮一致；坏入参不抛', () => {
  const out = prefixStabilityCheck({ prev: ['a', 'b'], next: ['a', 'b'] });
  assert.equal(out.ok, true); assert.equal(out.stable, true); assert.equal(out.prevHash, out.nextHash); assert.match(out.prevHash, /^[0-9a-f]{16}$/);
  assert.equal(out.prevHash, createHash('sha256').update('a\nb', 'utf8').digest('hex').slice(0, 16));
  const changed = prefixStabilityCheck({ prev: ['a', 'b'], next: ['a', 'c'] });
  assert.equal(changed.ok, true); assert.equal(changed.stable, false); assert.notEqual(changed.prevHash, changed.nextHash);
  assert.equal(prefixStabilityCheck({ prev: 'abc', next: ['abc'] }).stable, true);
  assert.equal(prefixStabilityCheck({ prev: 'abc', next: ['abc'] }).prevHash, prefixStabilityCheck({ prev: ['abc'], next: ['abc'] }).prevHash);
  assert.equal(prefixStabilityCheck({ prev: [], next: [] }).stable, true);
  for (const bad of [null, undefined, 'x', 1, [], () => {}, revoked({}), { prev: ['a', 1], next: ['a'] }, { prev: 1, next: 'a' }, { prev: null, next: 'a' }, { prev: undefined, next: 'a' }, { prev: 'a' }, {}]) assert.deepEqual(prefixStabilityCheck(bad), BAD_STABLE);
  const sparse = new Array(2); sparse[0] = 'a';
  assert.deepEqual(prefixStabilityCheck({ prev: sparse, next: ['a'] }), BAD_STABLE);
  assert.deepEqual(prefixStabilityCheck(boom({ prev: 'a', next: 'a' }, 'prev')), BAD_STABLE);
  const input = deepFreeze({ prev: ['a', 'b'], next: ['a', 'b'] }); const before = JSON.stringify(input);
  assert.deepEqual(prefixStabilityCheck(input), out); assert.equal(JSON.stringify(input), before);
});

test('makeIndexRecord：字段齐、label 机器标签非事实、isFactSource false；各 bad-reason', () => {
  const input = { ts: '2026-12-15T10:00:00Z', turnRange: { from: 1, to: 4 }, participants: ['p1'], entities: ['e'], topics: ['t'], openItems: ['o1'], offset: 12 };
  const before = JSON.stringify(input);
  const out = makeIndexRecord(input);
  assert.equal(out.ok, true); assert.equal(out.reason, null);
  assert.deepEqual(out.record, { ts: '2026-12-15T10:00:00Z', turnRange: { from: 1, to: 4 }, participants: ['p1'], entities: ['e'], topics: ['t'], openItems: ['o1'], offset: 12, label: INDEX_LABEL, isFactSource: false });
  assert.deepEqual(Object.keys(out.record), [...INDEX_FIELDS, 'label', 'isFactSource']); assert.equal(out.record.label, INDEX_LABEL);
  assert.equal(out.record.isFactSource, INDEX_IS_FACT_SOURCE); assert.notEqual(out.record.participants, input.participants); assert.notEqual(out.record.turnRange, input.turnRange);
  assert.equal(JSON.stringify(input), before); assert.deepEqual(makeIndexRecord(input), out); assert.equal(noScore(out), true);
  const cases = [
    [{ ...input, ts: '' }, 'bad-ts'], [{ ...input, ts: 5 }, 'bad-ts'], [{ ...input, ts: undefined }, 'bad-ts'],
    [{ ...input, turnRange: { from: 5, to: 4 } }, 'bad-range'], [{ ...input, turnRange: { from: 1.5, to: 4 } }, 'bad-range'],
    [{ ...input, turnRange: null }, 'bad-range'], [{ ...input, turnRange: { from: 1, to: '4' } }, 'bad-range'],
    [{ ...input, participants: 'p1' }, 'bad-list'], [{ ...input, participants: ['p1', 2] }, 'bad-list'],
    [{ ...input, entities: null }, 'bad-list'], [{ ...input, topics: [1] }, 'bad-list'], [{ ...input, openItems: {} }, 'bad-list'],
    [{ ...input, offset: -1 }, 'bad-offset'], [{ ...input, offset: 1.5 }, 'bad-offset'], [{ ...input, offset: '1' }, 'bad-offset'],
  ];
  for (const [bad, reason] of cases) assert.deepEqual(makeIndexRecord(bad), { ok: false, record: null, reason });
  for (const badInput of [null, undefined, 'x', 1, [], () => {}, revoked({})]) assert.deepEqual(makeIndexRecord(badInput), { ok: false, record: null, reason: 'bad-input' });
  assert.equal(makeIndexRecord(boom(input, 'ts')).reason, 'bad-ts');
  assert.equal(makeIndexRecord(boom(input, 'turnRange')).reason, 'bad-range');
  assert.equal(makeIndexRecord(boom(input, 'offset')).reason, 'bad-offset');
  const sparse = [...input.participants]; sparse[1] = undefined;
  assert.equal(makeIndexRecord({ ...input, participants: sparse }).reason, 'bad-list');
  assert.equal(makeIndexRecord(deepFreeze({ ts: input.ts, turnRange: { from: 1, to: 4 }, participants: ['p1'], entities: ['e'], topics: ['t'], openItems: ['o1'], offset: 12 })).ok, true);
});
