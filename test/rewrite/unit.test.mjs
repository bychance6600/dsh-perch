import test from 'node:test';
import assert from 'node:assert/strict';

import { buildUnit, buildUnits, unitSource, isUnit } from '../../src/unit.js';

const TS = '2026-12-14T10:00:00.000Z';
const FORBIDDEN = ['trust', 'weight', 'rank', 'confidence'];

function event(over = {}) {
  return {
    seq: 3,
    id: 'e3',
    ts: TS,
    body: '他说过一句话',
    source: { kind: 'owner', person_id: 'p1' },
    audience: { kind: 'owner', id: null },
    refs: ['r1'],
    tags: ['foo'],
    fidelity: 'original',
    taint: null,
    taint_refs: [],
    ...over,
  };
}

function hit(over = {}) {
  return { seq: 3, layer: 'L0', score: 2.5, id: 'e3', ...over };
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

function boom(base, key, message = 'boom') {
  const atom = { ...base };
  Object.defineProperty(atom, key, { get() { throw new Error(message); }, enumerable: true });
  return atom;
}

function revokedProxy(target = {}) {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

function keysOf(value) {
  const seen = [];
  const walk = (v) => {
    if (v !== null && typeof v === 'object') {
      for (const key of Object.keys(v)) { seen.push(key); walk(v[key]); }
    }
  };
  walk(value);
  return seen;
}

test('buildUnit：命中 + 事件出处合成一条冻结记录', () => {
  const unit = buildUnit([event()], hit());
  assert.notEqual(unit, null);
  assert.equal(unit.seq, 3);
  assert.equal(unit.body, '他说过一句话');
  assert.equal(unit.speaker, 'owner');
  assert.equal(unit.sourceKind, 'owner');
  assert.equal(unit.personId, 'p1');
  assert.equal(unit.audienceKind, 'owner');
  assert.equal(unit.audienceId, null);
  assert.equal(unit.ts, TS);
  assert.deepEqual([...unit.refs], ['r1']);
  assert.equal(unit.fidelity, 'original');
  assert.equal(unit.taint, null);
  assert.deepEqual([...unit.taint_refs], []);
  assert.deepEqual([...unit.tags], ['foo']);
  assert.equal(unit.layer, 'L0');
  assert.equal(unit.score, 2.5);
  assert.equal(unit.id, 'e3');
  assert.ok(Object.isFrozen(unit));
  assert.ok(Object.isFrozen(unit.refs));
  assert.ok(Object.isFrozen(unit.tags));
  assert.ok(Object.isFrozen(unit.taint_refs));
  assert.ok(isUnit(unit));
});

test('buildUnit：冲突时事件出处为准；hit 的 layer/score 保留；seq 以 hit 为准', () => {
  const h = hit({ speaker: 'fake', sourceKind: 'system', refs: ['x'], body: '假正文' });
  const unit = buildUnit([event()], h);
  assert.equal(unit.speaker, 'owner');
  assert.equal(unit.sourceKind, 'owner');
  assert.deepEqual([...unit.refs], ['r1']);
  assert.equal(unit.body, '他说过一句话');
  assert.equal(unit.layer, 'L0');
  assert.equal(unit.score, 2.5);
  assert.equal(unit.seq, 3);
  // 同 seq 里 body 为空的第一条不算，取第一条有非空 body 的
  const events = [event({ body: '' }), event({ body: '第二条' })];
  const u2 = buildUnit(events, hit());
  assert.equal(u2.body, '第二条');
});

test('buildUnit：找不到事件 / 入参不合法 → null 不抛', () => {
  assert.equal(buildUnit([event()], hit({ seq: 9 })), null);
  assert.equal(buildUnit([], hit()), null);
  assert.equal(buildUnit({}, hit()), null);
  assert.equal(buildUnit(null, hit()), null);
  assert.equal(buildUnit([event()], null), null);
  assert.equal(buildUnit([event()], undefined), null);
  assert.equal(buildUnit([event()], 'hit'), null);
  assert.equal(buildUnit([event({ body: '' })], hit()), null);
  assert.equal(buildUnit([event({ seq: 3, body: 42 })], hit()), null);
  // 第一条 seq 匹配的事件出处非法 → null（不出伪造出处）
  assert.equal(buildUnit([event({ source: { kind: 'bogus' } })], hit()), null);
});

test('buildUnits：跳过 null、保持顺序、返回冻结数组', () => {
  const events = [event({ seq: 1, body: '一' }), event({ seq: 2, body: '二' }), event({ seq: 3, body: '三' })];
  const hits = [hit({ seq: 3 }), hit({ seq: 99 }), hit({ seq: 1 }), null, hit({ seq: 2 })];
  const units = buildUnits(events, hits);
  assert.ok(Object.isFrozen(units));
  assert.equal(units.length, 3);
  assert.deepEqual(units.map((u) => u.seq), [3, 1, 2]);
  assert.ok(units.every((u) => isUnit(u)));
  assert.equal(buildUnits(events, null).length, 0);
  assert.ok(Object.isFrozen(buildUnits(events, null)));
  assert.ok(Object.isFrozen(buildUnits(null, hits)));
});

test('unitSource：只回出处七键；非 unit → null', () => {
  const unit = buildUnit([event()], hit());
  const source = unitSource(unit);
  assert.deepEqual(Object.keys(source).sort(), ['audienceId', 'audienceKind', 'personId', 'refs', 'sourceKind', 'speaker', 'ts']);
  assert.equal(source.speaker, 'owner');
  assert.equal(source.sourceKind, 'owner');
  assert.equal(source.personId, 'p1');
  assert.equal(source.audienceKind, 'owner');
  assert.equal(source.audienceId, null);
  assert.equal(source.ts, TS);
  assert.deepEqual([...source.refs], ['r1']);
  assert.equal(unitSource(null), null);
  assert.equal(unitSource({}), null);
  // 单独取出后，出处仍完整
  const lone = buildUnit([event()], hit({ seq: 3 }));
  assert.equal(unitSource(lone).sourceKind, 'owner');
  assert.deepEqual([...unitSource(lone).refs], ['r1']);
});

test('isUnit：冻结单元真；未冻结对象 / null 假', () => {
  const unit = buildUnit([event()], hit());
  assert.equal(isUnit(unit), true);
  assert.equal(isUnit({ body: 'x', sourceKind: 'owner', seq: 1 }), false);
  assert.equal(isUnit(Object.freeze({ body: 'x', sourceKind: 'owner', seq: 1 })), true);
  assert.equal(isUnit(null), false);
  assert.equal(isUnit(undefined), false);
  assert.equal(isUnit('unit'), false);
  assert.equal(isUnit(Object.freeze({ body: 1, sourceKind: 'owner', seq: 1 })), false);
  assert.equal(isUnit(Object.freeze({ body: 'x', sourceKind: 1, seq: 1 })), false);
  assert.equal(isUnit(Object.freeze({ body: 'x', sourceKind: 'owner', seq: 1.5 })), false);
});

test('无可信度键：递归扫描无 trust/weight/rank/confidence；score 只留 hit 原有', () => {
  const unit = buildUnit([event()], hit({ trust: 0.9, weight: 1, rank: 2, confidence: 0.7 }));
  for (const key of keysOf(unit)) assert.ok(!FORBIDDEN.includes(key), `不该出现 ${key}`);
  assert.equal(unit.score, 2.5);
  const noScoreHit = { seq: 3, layer: 'L0' };
  const noScoreUnit = buildUnit([event()], noScoreHit);
  assert.equal(Object.hasOwn(noScoreUnit, 'score'), false);
});

test('纯函数：不被改入参（深冻结也不抛）、两次一致', () => {
  const events = deepFreeze([event()]);
  const h = deepFreeze(hit());
  const a = buildUnit(events, h);
  const b = buildUnit(events, h);
  assert.deepEqual({ ...a, refs: [...a.refs], tags: [...a.tags], taint_refs: [...a.taint_refs] },
    { ...b, refs: [...b.refs], tags: [...b.tags], taint_refs: [...b.taint_refs] });
  assert.equal(events[0].body, '他说过一句话');
  assert.equal(h.score, 2.5);
  const units = deepFreeze([hit()]);
  assert.equal(buildUnits(events, units).length, 1);
});

test('坏条目 / 稀疏 / getter 抛错 / 撤销 Proxy 不抛', () => {
  const sparseEvents = [, event()];
  assert.equal(buildUnit(sparseEvents, hit()).seq, 3);
  const sparseHits = [, hit(), ,];
  assert.equal(buildUnits([event()], sparseHits).length, 1);

  const badHit = boom(hit(), 'score');
  assert.doesNotThrow(() => buildUnit([event()], badHit));
  const badEvents = boom({ 0: event(), length: 1 }, '0');
  assert.doesNotThrow(() => buildUnit(badEvents, hit()));

  assert.doesNotThrow(() => buildUnit(revokedProxy(), hit()));
  assert.doesNotThrow(() => buildUnit([event()], revokedProxy(hit())));
  assert.doesNotThrow(() => buildUnits(revokedProxy(), [hit()]));
  assert.doesNotThrow(() => buildUnits([event()], revokedProxy([hit()])));
  assert.doesNotThrow(() => isUnit(revokedProxy()));
  assert.doesNotThrow(() => unitSource(revokedProxy()));

  const badEvent = boom(event(), 'body');
  assert.equal(buildUnit([badEvent], hit()), null);
  assert.equal(buildUnit([event({ tags: revokedProxy(['foo']) })], hit()).tags.length, 0);
});
