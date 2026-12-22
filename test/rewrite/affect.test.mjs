import test from 'node:test';
import assert from 'node:assert/strict';
import { AFFECT_TYPES, affectView, hasReportFor } from '../../src/affect.js';

const TS = '2026-12-14T10:00:00.000Z';
const HER = { kind: 'her', person_id: null };
const OWNER = { kind: 'owner', person_id: 'u1' };
const AUD = { kind: 'owner', id: null };
const mk = (type, body, seq, id, refs, over) => ({
  id, seq, ts: TS, type, body, source: HER, audience: AUD, refs, tags: [], ...over,
});
const report = (seq, id, over = {}) => ({ certainty: '比较确定', ...mk('affect-report', '今天有点难过', seq, id, ['e1'], over) });
const revisit = (seq, id, refs, over = {}) => mk('affect-revisited', '回头看其实还好', seq, id, refs, over);
const revise = (seq, id, refs, over = {}) => mk('affect-revised', '我改口了', seq, id, refs, over);
const regulate = (seq, id, refs, over = {}) => mk('regulation-action', '先停一下缓一缓', seq, id, refs, over);
const empty = { then: [], later: [], regulation: [], current: null, problems: [] };
function deepFreeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}
function boom(base, key, message = 'boom') {
  const event = { ...base };
  Object.defineProperty(event, key, { get() { throw new Error(message); }, enumerable: true });
  return event;
}

test('AFFECT_TYPES：四个类型原样且冻结', () => {
  assert.deepEqual([...AFFECT_TYPES], ['affect-report', 'affect-revisited', 'regulation-action', 'affect-revised']);
  assert.ok(Object.isFrozen(AFFECT_TYPES));
  assert.throws(() => { AFFECT_TYPES.push('x'); });
});

test('then：her 的 affect-report → 当时报告，certainty 原样，current 恒 null', () => {
  const out = affectView([report(1, 'a1')]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.then, [{ id: 'a1', seq: 1, ts: TS, body: '今天有点难过', refs: ['e1'], certainty: '比较确定' }]);
  assert.deepEqual(out.later, []);
  assert.deepEqual(out.regulation, []);
  assert.equal(out.current, null);
  assert.deepEqual(Object.keys(out.then[0]).sort(), ['body', 'certainty', 'id', 'refs', 'seq', 'ts']);
  assert.deepEqual(Object.keys(out).sort(), ['current', 'later', 'problems', 'regulation', 'then']);
});

test('then：按 seq 升序；ts 非字符串→null；certainty 缺失/非字符串→null；refs 空数组合法', () => {
  const out = affectView([
    report(5, 'a5', { certainty: 7 }),
    report(2, 'a2', { ts: 123 }),
    report(2, 'a2b', { refs: [] }),
    report(1, 'a1', { certainty: undefined }),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.then.map((t) => t.id), ['a1', 'a2', 'a2b', 'a5']);
  assert.equal(out.then[0].certainty, null);
  assert.equal(out.then[1].ts, null);
  assert.equal(out.then[2].ts, TS);
  assert.equal(out.then[2].certainty, '比较确定');
  assert.deepEqual(out.then[2].refs, []);
  assert.equal(out.then[3].certainty, null);
});

test('later：revisited / revised 指回 then，target 对、kind 对，按 seq 升序；新旧报告并存', () => {
  const out = affectView([
    report(1, 'a1'), revise(4, 'r4', ['a1'], { body: '后来改口了' }),
    revisit(2, 'v2', ['a1']), report(3, 'a3'), revisit(5, 'v5', ['a3']),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.later, [
    { id: 'v2', seq: 2, kind: 'revisited', body: '回头看其实还好', refs: ['a1'], target: 'a1' },
    { id: 'r4', seq: 4, kind: 'revised', body: '后来改口了', refs: ['a1'], target: 'a1' },
    { id: 'v5', seq: 5, kind: 'revisited', body: '回头看其实还好', refs: ['a3'], target: 'a3' },
  ]);
  assert.deepEqual(Object.keys(out.later[0]).sort(), ['body', 'id', 'kind', 'refs', 'seq', 'target']);
  assert.equal(out.then.length, 2, '新报告与旧报告并存');
});

test('later：refs 含多个 then id 时取第一个匹配的；无 target → 进 problems 跳过', () => {
  const out = affectView([
    report(1, 'a1'), report(2, 'a2'),
    revisit(3, 'v3', ['ev-x', 'a2', 'a1']),
    revisit(4, 'v4', ['zzz']), revise(5, 'r5', ['zzz', 'ev-y']),
  ]);
  assert.deepEqual(out.later.map((l) => [l.id, l.target]), [['v3', 'a2']]);
  assert.deepEqual(out.problems.map((p) => p.seq), [4, 5]);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
  assert.equal(out.then.length, 2);
});

test('later：只指向非 her / 坏掉的 affect-report 都不算 target', () => {
  const out = affectView([
    report(1, 'owner', { source: OWNER }), report(2, 'bad', { refs: 'e1' }),
    revisit(3, 'v3', ['owner']), revisit(4, 'v4', ['bad']),
  ]);
  assert.deepEqual(out.later, []);
  assert.deepEqual(out.then, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [2, 3, 4]);
});

test('regulation：her 的 regulation-action → voluntary 恒 true，空 refs / 暂不处理合法，按 seq 升序', () => {
  const out = affectView([
    regulate(3, 'g3', ['a1']),
    regulate(1, 'g1', [], { body: '暂不处理' }),
    regulate(2, 'g2', [], { body: '先暂停一下' }),
  ]);
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.regulation, [
    { id: 'g1', seq: 1, body: '暂不处理', refs: [], voluntary: true },
    { id: 'g2', seq: 2, body: '先暂停一下', refs: [], voluntary: true },
    { id: 'g3', seq: 3, body: '先停一下缓一缓', refs: ['a1'], voluntary: true },
  ]);
  assert.deepEqual(Object.keys(out.regulation[0]).sort(), ['body', 'id', 'refs', 'seq', 'voluntary']);
});

test('非 her 的 affect 事件静默忽略：不进视图也不进 problems', () => {
  const events = [
    report(1, 'o1', { source: OWNER }),
    report(2, 's2', { source: { kind: 'system', person_id: null } }),
    report(3, 'n3', { source: null }), report(4, 'x4', { source: undefined }),
    revisit(5, 'o5', ['a1'], { source: OWNER }),
    revise(6, 's6', ['a1'], { source: { kind: 'system', person_id: null } }),
    regulate(7, 'o7', [], { source: OWNER }),
    regulate(8, 's8', [], { source: { kind: 'system', person_id: null } }),
    { id: 'n9', seq: 9, ts: TS, type: 'utterance', body: '普通的话', refs: ['a1'], source: HER },
  ];
  assert.deepEqual(affectView(events), empty);
});

test('混合情绪两条都留（不裁决），结果无 score / mood / duration 一类键', () => {
  const out = affectView([
    report(1, 'a1', { body: '又安心又失望' }), report(2, 'a2', { body: '说不清楚' }),
    revisit(3, 'v3', ['a1']), regulate(4, 'g4', []),
  ]);
  assert.deepEqual(out.then.map((t) => t.id), ['a1', 'a2']);
  assert.deepEqual(out.then.map((t) => t.body), ['又安心又失望', '说不清楚']);
  const forbidden = /score|mood|duration|daily|intensity/i;
  const seen = [];
  const walk = (value) => {
    if (value === null || typeof value !== 'object') return;
    for (const key of Object.keys(value)) { seen.push(key); walk(value[key]); }
  };
  walk(out);
  assert.ok(seen.length > 0);
  for (const key of seen) assert.ok(!forbidden.test(key), `出现了不允许的键：${key}`);
  assert.equal(out.current, null);
});

test('hasReportFor：her 的 affect-report refs 含 refId → true；否则 false；非字符串 → false', () => {
  const events = [
    report(1, 'a1', { refs: ['e1'] }), report(2, 'a2', { refs: ['e2'] }),
    revisit(3, 'v3', ['e1']), report(4, 'owner', { source: OWNER, refs: ['e3'] }),
    regulate(5, 'g5', ['e4']),
  ];
  assert.equal(hasReportFor(events, 'e1'), true);
  assert.equal(hasReportFor(events, 'e2'), true);
  assert.equal(hasReportFor(events, 'e3'), false);
  assert.equal(hasReportFor(events, 'e4'), false);
  assert.equal(hasReportFor(events, 'nope'), false);
  for (const bad of [null, undefined, 7, {}, ['e1']]) {
    assert.equal(hasReportFor(events, bad), false, `非字符串 refId ${String(bad)} 应为 false`);
  }
  assert.equal(hasReportFor([], 'e1'), false);
  assert.equal(hasReportFor(null, 'e1'), false);
  assert.equal(hasReportFor('x', 'e1'), false);
});

test('hasReportFor：稀疏 / getter 抛错 / 撤销 Proxy / 坏条目都不抛，坏报告不算', () => {
  const events = [
    null,
    boom(report(1, 'a1', { refs: ['e1'] }), 'refs', 'refs 炸了'),
    report(2, 'a2', { refs: 'e1' }),
    report(3, 'a3', { refs: ['e1', 9] }),
  ];
  events[8] = report(8, 'a8', { refs: ['e9'] });
  assert.equal(hasReportFor(events, 'e1'), false);
  assert.equal(hasReportFor(events, 'e9'), true);
  const rev = Proxy.revocable(report(10, 'a10', { refs: ['e1'] }), {});
  rev.revoke();
  assert.doesNotThrow(() => affectView([rev.proxy]));
  assert.equal(hasReportFor([rev.proxy], 'e1'), false);
  assert.equal(hasReportFor([boom(report(11, 'a11', { refs: ['e1'] }), 'source', 'source 炸了')], 'e1'), false);
});

test('坏条目：null、seq 非整数、refs 非数组、body 非字符串、id 空 → problems，不抛', () => {
  const out = affectView([
    null, report(1.5, 'a1'), report(2, 'a2', { refs: 'e1' }), report(3, 'a3', { refs: ['e1', 7] }),
    report(4, 'a4', { body: 42 }), report(5, ''), report(6, 'a6', { seq: '6' }),
    revisit(7, 'v7', null), revise(8, 'r8', ['e1'], { body: null }), regulate(9, 'g9', 'e1'),
  ]);
  assert.deepEqual(out.then, []);
  assert.deepEqual(out.later, []);
  assert.deepEqual(out.regulation, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [undefined, 1.5, 2, 3, 4, 5, '6', 7, 8, 9]);
  for (const p of out.problems) assert.ok(typeof p.why === 'string' && p.why.length > 0);
});

test('稀疏 / 非普通对象 / 非数组输入 → 不抛；稀疏缝静默跳过；null 原型照常认', () => {
  const nullProto = Object.assign(Object.create(null), report(3, 'a3'));
  const mixed = [null, 'x', 42, [], nullProto];
  mixed[9] = report(9, 'a9');
  const out = affectView(mixed);
  assert.deepEqual(out.then.map((t) => t.id), ['a3', 'a9']);
  assert.deepEqual(out.problems.map((p) => p.why), Array(4).fill('事件不是普通对象'));
  assert.deepEqual(affectView(new Array(1)), empty);
  for (const bad of [null, undefined, 'x', 7, {}, new Array(3)]) {
    assert.doesNotThrow(() => affectView(bad));
    assert.doesNotThrow(() => hasReportFor(bad, 'e1'));
  }
  const sparse = [];
  sparse[4] = report(5, 'a5');
  const sp = affectView(sparse);
  assert.deepEqual(sp.then.map((t) => t.id), ['a5']);
  assert.deepEqual(sp.problems, []);
});

test('getter 抛错 → 进 problems 不抛；索引 getter 抛错也进 problems', () => {
  const out = affectView([
    boom(report(1, 'a1'), 'body', 'body 炸了'), boom(report(2, 'a2'), 'refs', 'refs 炸了'),
    boom(report(3, 'a3'), 'source', 'source 炸了'), boom(report(4, 'a4'), 'seq', 'seq 炸了'),
  ]);
  assert.deepEqual(out.then, []);
  assert.deepEqual(out.problems.map((p) => p.seq), [1, 2, 3, undefined]);
  assert.ok(out.problems[0].why.includes('body 炸了'));
  assert.ok(out.problems[1].why.includes('refs 炸了'));
  assert.ok(out.problems[2].why.includes('source 炸了'));
  assert.ok(out.problems[3].why.includes('seq 炸了'));
  const events = [];
  Object.defineProperty(events, '0', { get() { throw new Error('entry getter failed'); } });
  assert.doesNotThrow(() => affectView(events));
  assert.doesNotThrow(() => hasReportFor(events, 'e1'));
  const o = affectView(events);
  assert.equal(o.problems.length, 1);
  assert.ok(o.problems[0].why.includes('entry getter failed'));
});

test('撤销 Proxy：数组本身或元素被撤销都不抛', () => {
  const rev1 = Proxy.revocable([report(1, 'a1')], {});
  rev1.revoke();
  assert.doesNotThrow(() => affectView(rev1.proxy));
  assert.equal(affectView(rev1.proxy).then.length, 0);
  const rev2 = Proxy.revocable(report(2, 'a2'), {});
  rev2.revoke();
  const out = affectView([rev2.proxy]);
  assert.deepEqual(out.then, []);
  assert.equal(out.problems.length, 1);
  assert.doesNotThrow(() => hasReportFor([rev2.proxy], 'e1'));
  assert.equal(hasReportFor([rev2.proxy], 'e1'), false);
});

test('纯函数：深冻结入参不被改；连调两次结果相同；返回的 refs 是拷贝', () => {
  const events = deepFreeze([
    report(1, 'a1'), revisit(2, 'v2', ['a1']), regulate(3, 'g3', []), revise(4, 'r4', ['a1']),
  ]);
  const snapshot = JSON.stringify(events);
  const first = affectView(events);
  assert.deepEqual(first, affectView(events));
  assert.equal(JSON.stringify(events), snapshot);
  assert.equal(hasReportFor(events, 'e1'), true);
  assert.equal(hasReportFor(events, 'e1'), true);
  assert.notEqual(first.then[0].refs, events[0].refs);
  first.then[0].refs.push('mutated');
  first.then[0].body = '改了';
  assert.deepEqual(events[0].refs, ['e1']);
  assert.equal(events[0].body, '今天有点难过');
});
